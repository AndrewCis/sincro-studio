[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$repositoryRoot = Split-Path -Parent $PSScriptRoot
$sourcePath = Join-Path $PSScriptRoot "windows-launcher.cs"
$outputPath = Join-Path $repositoryRoot "Sincro Studio.exe"
$iconPath = Join-Path $repositoryRoot "assets\sincro-studio.ico"

if (-not (Test-Path -LiteralPath $iconPath)) {
    throw "No se encontró el icono de Sincro Studio en assets\sincro-studio.ico."
}

if (Test-Path -LiteralPath $outputPath) {
    Remove-Item -LiteralPath $outputPath -Force
}

$compiler = New-Object Microsoft.CSharp.CSharpCodeProvider
$compilerParameters = New-Object System.CodeDom.Compiler.CompilerParameters
$compilerParameters.GenerateExecutable = $true
$compilerParameters.GenerateInMemory = $false
$compilerParameters.OutputAssembly = $outputPath
$compilerParameters.CompilerOptions = "/target:winexe /win32icon:`"$iconPath`""
[void]$compilerParameters.ReferencedAssemblies.Add("System.dll")
[void]$compilerParameters.ReferencedAssemblies.Add("System.Core.dll")
[void]$compilerParameters.ReferencedAssemblies.Add("System.Windows.Forms.dll")

$compilerResult = $compiler.CompileAssemblyFromFile($compilerParameters, $sourcePath)
if ($compilerResult.Errors.HasErrors) {
    $messages = $compilerResult.Errors |
        ForEach-Object { "$($_.FileName):$($_.Line): $($_.ErrorText)" }
    throw "No se pudo compilar el lanzador:`n$($messages -join "`n")"
}

$executable = Get-Item -LiteralPath $outputPath
Write-Output "Ejecutable creado: $($executable.FullName)"
Write-Output "Tamaño: $($executable.Length) bytes"
