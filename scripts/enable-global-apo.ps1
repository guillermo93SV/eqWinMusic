#Requires -RunAsAdministrator
param(
    [string]$DeviceGuid = ""
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$srcDll = Join-Path $repoRoot "native\build\eqwin-apo\eqwin_apo.dll"
$srcCtl = Join-Path $repoRoot "native\build\eqwin-apo-ctl\eqwin_apo_ctl.exe"
$installDir = "C:\Program Files\eqWinMusic"
$dstDll = Join-Path $installDir "eqwin_apo.dll"
$dstCtl = Join-Path $installDir "eqwin_apo_ctl.exe"

if (-not (Test-Path $srcDll)) {
    throw "No se encontro $srcDll. Compila native/ primero con CMake."
}
if (-not (Test-Path $srcCtl)) {
    throw "No se encontro $srcCtl. Compila native/ primero con CMake."
}

New-Item -ItemType Directory -Path $installDir -Force | Out-Null

# Detener Audiosrv brevemente si la DLL previa ya estaba cargada
$wasLoaded = Test-Path $dstDll
if ($wasLoaded) {
    Stop-Service Audiosrv -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 500
}

Copy-Item -Path $srcDll -Destination $dstDll -Force
Copy-Item -Path $srcCtl -Destination $dstCtl -Force

# Asegurar permisos de lectura/ejecucion para LOCAL SERVICE (audiodg.exe)
icacls $installDir /grant "NT AUTHORITY\LOCAL SERVICE:(OI)(CI)RX" /T | Out-Null

# Asegurar que Audiosrv este activo para que eqwin_apo_ctl pueda enumerar endpoints
Start-Service Audiosrv -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 800

$argsList = @("install", "--dll", $dstDll)
if ($DeviceGuid -ne "") {
    $argsList += @("--device", $DeviceGuid)
}

Write-Host "Instalando eqWinMusic EFX/GFX APO desde $dstDll ..." -ForegroundColor Cyan
& $dstCtl @argsList
if ($LASTEXITCODE -ne 0) {
    throw "eqwin_apo_ctl fallo con codigo $LASTEXITCODE"
}

Write-Host "`nEstado actual:" -ForegroundColor Green
& $dstCtl status
