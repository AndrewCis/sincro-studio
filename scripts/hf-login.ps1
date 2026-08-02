$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$hfHome = Join-Path $repoRoot "workers\local-asr\.cache\huggingface"
$hfCli = Join-Path $repoRoot ".venv\Scripts\hf.exe"

if (-not (Test-Path -LiteralPath $hfCli)) {
    throw "No se encontro el CLI de Hugging Face en $hfCli. Ejecuta primero scripts\setup-local-worker.ps1."
}

New-Item -ItemType Directory -Force -Path $hfHome | Out-Null
$env:HF_HOME = $hfHome

Write-Host "Inicio de sesion privado para SincroStudio" -ForegroundColor Cyan
Write-Host "Pega aqui tu token READ de Hugging Face. No lo pegues en el chat de Codex."
Write-Host "Cuando pregunte si deseas guardarlo como credencial de Git, responde n."
Write-Host ""

& $hfCli auth login
if ($LASTEXITCODE -ne 0) {
    throw "Hugging Face no pudo autenticar el token."
}

Write-Host ""
Write-Host "Autenticacion completada. Regresa a Codex y escribe: listo." -ForegroundColor Green
Read-Host "Presiona Enter para cerrar esta ventana"
