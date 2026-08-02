param(
  [Parameter(Mandatory = $true)]
  [UInt64]$PluginWindowHandle,
  [Parameter(Mandatory = $true)]
  [int]$ResolveProcessId
)

$ErrorActionPreference = "Stop"

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class SincroResolveWindowOwner
{
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW", SetLastError = true)]
    public static extern IntPtr SetWindowLongPtr(IntPtr window, int index, IntPtr value);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW", SetLastError = true)]
    public static extern IntPtr GetWindowLongPtr(IntPtr window, int index);
}
"@

$resolveProcess = Get-Process -Id $ResolveProcessId -ErrorAction SilentlyContinue
if (-not $resolveProcess -or $resolveProcess.ProcessName -ne "Resolve") {
  $resolveProcess = Get-Process -Name "Resolve" -ErrorAction SilentlyContinue |
    Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } |
    Select-Object -First 1
}
if (-not $resolveProcess) {
  throw "No se encontró la ventana principal de DaVinci Resolve."
}

$resolveProcess.Refresh()
$resolveWindowHandle = $resolveProcess.MainWindowHandle
if ($resolveWindowHandle -eq [IntPtr]::Zero) {
  throw "DaVinci Resolve no tiene una ventana principal disponible."
}

$pluginHandle = [IntPtr]::new([Int64]$PluginWindowHandle)
$ownerIndex = -8 # GWLP_HWNDPARENT: owner for a top-level window.
[void][SincroResolveWindowOwner]::SetWindowLongPtr($pluginHandle, $ownerIndex, $resolveWindowHandle)
$actualOwner = [SincroResolveWindowOwner]::GetWindowLongPtr($pluginHandle, $ownerIndex)
if ($actualOwner -ne $resolveWindowHandle) {
  throw "Windows rechazó la asociación del panel con Resolve."
}
