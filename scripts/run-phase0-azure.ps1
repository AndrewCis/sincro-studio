param(
    [Parameter(Mandatory = $true)]
    [ValidateScript({ Test-Path -LiteralPath $_ -PathType Leaf })]
    [string]$SourcePath,

    [int]$Track = 0,
    [int]$DurationSeconds = 600,
    [ValidateRange(20, 80)]
    [int]$CharactersPerLine = 42,
    [string]$OutputDirectory = "artifacts\kakao-10m-both"
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
$python = Join-Path $repoRoot ".venv\Scripts\python.exe"
$hfHome = Join-Path $repoRoot "workers\local-asr\.cache\huggingface"
$bundledNodeDirectory = "C:\Users\juani\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin"
$bundledPnpm = "C:\Users\juani\.cache\codex-runtimes\codex-primary-runtime\dependencies\bin\fallback\pnpm.cmd"

if (-not (Test-Path -LiteralPath $python)) {
    throw "No se encontro el worker local. Ejecuta scripts\setup-local-worker.ps1."
}
if (-not (Test-Path -LiteralPath $bundledPnpm)) {
    throw "No se encontro pnpm en el runtime de Codex."
}

Write-Host "Benchmark privado Azure + local de SincroStudio" -ForegroundColor Cyan
Write-Host "Las credenciales se mantendran solo en esta ventana y no se escribiran a disco."
Write-Host "No pegues ninguna credencial en el chat de Codex."
Write-Host ""

$region = Read-Host "Region de Azure Speech (por ejemplo, eastus)"
$speechKeySecure = Read-Host "Clave de Azure Speech" -AsSecureString
$containerSasSecure = Read-Host "URL SAS del contenedor Blob (create/write/read/delete)" -AsSecureString
$rateText = Read-Host "Tarifa configurada en USD por hora de audio [1.00]"
$rate = if ([string]::IsNullOrWhiteSpace($rateText)) { 1.0 } else { [double]::Parse($rateText, [Globalization.CultureInfo]::InvariantCulture) }

$speechCredential = New-Object System.Management.Automation.PSCredential("speech", $speechKeySecure)
$sasCredential = New-Object System.Management.Automation.PSCredential("sas", $containerSasSecure)

try {
    $env:AZURE_SPEECH_REGION = $region
    $env:AZURE_SPEECH_KEY = $speechCredential.GetNetworkCredential().Password
    $env:AZURE_SPEECH_CONTAINER_SAS_URL = $sasCredential.GetNetworkCredential().Password
    $env:SINCRO_PYTHON = $python
    $env:HF_HOME = $hfHome
    $env:PATH = $bundledNodeDirectory + ";" + $env:PATH

    Set-Location -LiteralPath $repoRoot
    & $bundledPnpm benchmark -- $SourcePath --track $Track --duration $DurationSeconds --chars $CharactersPerLine --providers "azure,local" --azure-rate $rate --output $OutputDirectory
    if ($LASTEXITCODE -ne 0) {
        throw "El benchmark termino con codigo $LASTEXITCODE."
    }

    Write-Host ""
    Write-Host "Benchmark Azure + local completado: $(Resolve-Path -LiteralPath $OutputDirectory)" -ForegroundColor Green
}
finally {
    Remove-Item Env:AZURE_SPEECH_KEY -ErrorAction SilentlyContinue
    Remove-Item Env:AZURE_SPEECH_CONTAINER_SAS_URL -ErrorAction SilentlyContinue
    Remove-Item Env:AZURE_SPEECH_REGION -ErrorAction SilentlyContinue
}

Read-Host "Presiona Enter para cerrar esta ventana"
