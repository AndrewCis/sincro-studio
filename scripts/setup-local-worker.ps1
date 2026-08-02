param(
  [string]$Python = "python",
  [string]$Venv = ".venv",
  [string]$TorchIndexUrl = "https://download.pytorch.org/whl/cu130"
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
$venvPath = Join-Path $repoRoot $Venv
$requirements = Join-Path $repoRoot "workers\local-asr\requirements.txt"

& $Python -m venv $venvPath
if ($LASTEXITCODE -ne 0) { throw "No se pudo crear el entorno virtual." }
$venvPython = Join-Path $venvPath "Scripts\python.exe"
& $venvPython -m pip install --upgrade pip
if ($LASTEXITCODE -ne 0) { throw "No se pudo actualizar pip." }
& $venvPython -m pip install --requirement $requirements
if ($LASTEXITCODE -ne 0) { throw "No se pudieron instalar las dependencias del worker." }
& $venvPython -m pip install --force-reinstall --no-deps torch==2.10.0 torchaudio==2.10.0 --index-url $TorchIndexUrl
if ($LASTEXITCODE -ne 0) { throw "No se pudo instalar PyTorch con CUDA desde $TorchIndexUrl." }
& $venvPython -c "import torch; assert torch.cuda.is_available(), 'PyTorch no puede usar CUDA'; print(torch.__version__, torch.cuda.get_device_name(0))"
if ($LASTEXITCODE -ne 0) { throw "PyTorch quedó instalado pero CUDA no está disponible." }

Write-Host "Worker instalado. Define SINCRO_PYTHON=$venvPython"
Write-Host "Antes del benchmark acepta el acceso a CohereLabs/cohere-transcribe-03-2026 y define HF_TOKEN."
