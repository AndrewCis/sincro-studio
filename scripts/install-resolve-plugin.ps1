<#
  Instala el plugin de Sincro Studio en DaVinci Resolve.

  Sirve para las dos vidas del proyecto, y por eso el lanzador es un parámetro aparte:

  - **Desde el repositorio**, sin argumentos: la raíz es la carpeta de encima de `scripts\` y el
    lanzador es el `Sincro Studio.exe` que hay en ella.
  - **Desde la aplicación instalada**, donde esa suposición es falsa: los archivos viven en
    `<instalación>\resources\` y el ejecutable está un nivel más arriba, en `<instalación>\`. La
    aplicación pasa entonces `-RepositoryRoot <resources>` y `-Launcher <su propio ejecutable>`.

  Sin `-Launcher`, una instalación real habría escrito un `engine.json` apuntando a un ejecutable
  que no existe, y el plugin habría pedido abrir Sincro Studio a mano para siempre.
#>
param(
  [string]$RepositoryRoot = (Split-Path -Parent $PSScriptRoot),
  [string]$Launcher = ""
)

$ErrorActionPreference = "Stop"

$sourceRoot = Join-Path $RepositoryRoot "plugins\resolve"
# La lista es explícita a propósito, y por eso hay que acordarse de ella al añadir un módulo: si
# falta uno que `main.js` requiere, el plugin no da un error a medias —muere al cargar y el menú de
# Resolve abre una ventana vacía o nada—. Una lista fija aquí ya mordió dos veces: `nle-placement.cjs`
# entró el 16 de agosto de 2026 y `nle-drt.cjs` estuvo a punto de faltar el 18 —el plugin instalado
# habría reventado en el require—. Por eso ahora se copia TODO `plugins/shared`.
$sharedNames = Get-ChildItem -LiteralPath (Join-Path $RepositoryRoot "plugins\shared") -Filter *.cjs | ForEach-Object { $_.Name }
$sdkBinary = "C:\ProgramData\Blackmagic Design\DaVinci Resolve\Support\Developer\Workflow Integrations\Examples\SamplePlugin\WorkflowIntegration.node"
$pluginRoot = "C:\ProgramData\Blackmagic Design\DaVinci Resolve\Support\Workflow Integration Plugins\com.sincrostudio.resolve"
$sharedTarget = Join-Path $pluginRoot "shared"

if (-not (Test-Path -LiteralPath $sourceRoot -PathType Container)) {
  throw "No se encontró el plugin de Resolve en $sourceRoot"
}
if (-not (Test-Path -LiteralPath $sdkBinary -PathType Leaf)) {
  throw "No se encontró WorkflowIntegration.node del SDK oficial de Resolve."
}

New-Item -ItemType Directory -Path $pluginRoot -Force | Out-Null
New-Item -ItemType Directory -Path $sharedTarget -Force | Out-Null

$files = @("manifest.xml", "package.json", "main.js", "preload.js", "index.html", "renderer.js", "styles.css")
foreach ($file in $files) {
  Copy-Item -LiteralPath (Join-Path $sourceRoot $file) -Destination (Join-Path $pluginRoot $file) -Force
}
foreach ($shared in $sharedNames) {
  Copy-Item -LiteralPath (Join-Path $RepositoryRoot "plugins\shared\$shared") -Destination (Join-Path $sharedTarget $shared) -Force
}

# Y se BORRA lo que ya no existe en el repositorio.
#
# Copiar sin podar deja módulos zombis en la instalación: el 19 de agosto de 2026 se retiró
# `nle-rotulos.cjs` —insertaba rótulos con ripple y movía el montaje del usuario— y el archivo se
# quedó igualmente en ProgramData después de reinstalar. Nadie lo llamaba ya, pero un `require` de
# una versión anterior lo habría encontrado ahí, vivo. Lo que se retira del código tiene que
# desaparecer también de la máquina.
foreach ($sobrante in Get-ChildItem -LiteralPath $sharedTarget -Filter *.cjs) {
  if ($sharedNames -notcontains $sobrante.Name) {
    Remove-Item -LiteralPath $sobrante.FullName -Force
    Write-Host "Retirado de la instalación: shared\$($sobrante.Name)"
  }
}

# Dónde está el motor, para que el plugin pueda arrancarlo solo.
#
# El plugin vive en ProgramData y no tiene forma de adivinar dónde quedó Sincro Studio, así que lo
# apunta quien sí lo sabe: este instalador. Sin este archivo el plugin no arranca nada y pide abrir
# la aplicación, que es el comportamiento anterior; no se inventa una ruta.
$launcher = if ($Launcher -ne "") { $Launcher } else { Join-Path $RepositoryRoot "Sincro Studio.exe" }
if (Test-Path -LiteralPath $launcher -PathType Leaf) {
  # **UTF-8 SIN BOM, y a mano.** `Set-Content -Encoding utf8` de Windows PowerShell 5.1 escribe el
  # BOM, y `JSON.parse` del plugin lanza con esos tres bytes delante: el autoarranque del motor
  # estuvo roto días por esto, en silencio. `WriteAllText` con un UTF8Encoding($false) no lo pone.
  $json = @{ launcher = $launcher } | ConvertTo-Json
  [System.IO.File]::WriteAllText(
    (Join-Path $pluginRoot "engine.json"),
    $json,
    (New-Object System.Text.UTF8Encoding($false))
  )
  Write-Output "Motor apuntado en: $launcher"
} else {
  Write-Warning "No se encontró '$launcher'. El plugin pedirá abrir Sincro Studio a mano. Ejecuta 'pnpm build' y vuelve a instalar."
}

# Una instalación anterior dejó archivos que ya no forman parte del plugin. Se quitan porque Resolve
# carga la carpeta entera y un `main.js` viejo conviviendo con el nuevo no da un error: da un plugin
# que se comporta como la versión que ya no existe.
foreach ($obsoleto in @("attach-to-resolve.ps1")) {
  $ruta = Join-Path $pluginRoot $obsoleto
  if (Test-Path -LiteralPath $ruta) { Remove-Item -LiteralPath $ruta -Force }
}
$sdkTarget = Join-Path $pluginRoot "WorkflowIntegration.node"
$copySdkBinary = -not (Test-Path -LiteralPath $sdkTarget -PathType Leaf)
if (-not $copySdkBinary) {
  $sourceHash = (Get-FileHash -LiteralPath $sdkBinary -Algorithm SHA256).Hash
  $targetHash = (Get-FileHash -LiteralPath $sdkTarget -Algorithm SHA256).Hash
  $copySdkBinary = $sourceHash -ne $targetHash
}
if ($copySdkBinary) {
  Copy-Item -LiteralPath $sdkBinary -Destination $sdkTarget -Force
}

Write-Output "Sincro Studio instalado para DaVinci Resolve en:"
Write-Output $pluginRoot
Write-Output "Reinicia Resolve y abre Workspace > Workflow Integrations > Sincro Studio."
