# Guarda un token de Hugging Face para el CLI `hf` del entorno de desarrollo.
#
# Desde D-099 los workers de transcripcion y traduccion NO leen este token: se lanzan sin red y
# cargan los modelos del disco. La aplicacion descarga con el token de Configuracion -> Modelos,
# que vive en el Administrador de credenciales. Este script solo sirve para usar `hf` a mano.
#
# Tiene que ser un token de LECTURA. El inicio de sesion con el navegador deja un token de sesion
# (hf_oauth_...) que caduca a los 30 dias y, vencido, Hugging Face lo rechaza incluso para los
# modelos publicos: fue lo que tumbo los cinco modelos el 26 de noviembre de 2026.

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
Write-Host "Pega un token de LECTURA (hf_...) creado en huggingface.co/settings/tokens."
Write-Host "No uses el inicio de sesion con el navegador: da un token que caduca a los 30 dias."
Write-Host "No lo pegues en el chat de ningun asistente."
Write-Host "Cuando pregunte si deseas guardarlo como credencial de Git, responde n."
Write-Host ""

& $hfCli auth login
if ($LASTEXITCODE -ne 0) {
    throw "Hugging Face no pudo autenticar el token."
}

Write-Host ""
Write-Host "Autenticacion completada. Regresa al asistente y escribe: listo." -ForegroundColor Green
Read-Host "Presiona Enter para cerrar esta ventana"
