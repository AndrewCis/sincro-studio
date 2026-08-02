param(
  [string]$RepositoryRoot = (Split-Path -Parent $PSScriptRoot),
  [string]$Destination = (Join-Path (Split-Path -Parent $PSScriptRoot) "artifacts\plugins\com.sincrostudio.premiere")
)

$sourceRoot = Join-Path $RepositoryRoot "plugins\premiere"
if (-not (Test-Path -LiteralPath $sourceRoot -PathType Container)) {
  throw "No se encontró el plugin de Premiere en $sourceRoot"
}

$resolvedRepository = [System.IO.Path]::GetFullPath($RepositoryRoot)
$resolvedSource = [System.IO.Path]::GetFullPath($sourceRoot)
$resolvedDestination = [System.IO.Path]::GetFullPath($Destination)
if (-not $resolvedSource.StartsWith($resolvedRepository, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "La fuente del plugin debe estar dentro del repositorio."
}

New-Item -ItemType Directory -Path $resolvedDestination -Force | Out-Null
$files = @("manifest.json", "index.html", "index.js", "styles.css")
foreach ($file in $files) {
  Copy-Item -LiteralPath (Join-Path $resolvedSource $file) -Destination (Join-Path $resolvedDestination $file) -Force
}

Write-Output "Plugin de Premiere preparado en:"
Write-Output $resolvedDestination
Write-Output "Cárgalo con UXP Developer Tool 2.2+ en Premiere Pro 25.6 o posterior."
