#Requires -RunAsAdministrator
param(
    [string]$DeviceGuid = ""
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$ctl = "C:\Program Files\eqWinMusic\eqwin_apo_ctl.exe"
if (-not (Test-Path $ctl)) {
    $ctl = Join-Path $repoRoot "native\build\eqwin-apo-ctl\eqwin_apo_ctl.exe"
}

$argsList = @("uninstall")
if ($DeviceGuid -ne "") {
    $argsList += @("--device", $DeviceGuid)
}

Write-Host "Desinstalando eqWinMusic APO y restaurando FxProperties originales..." -ForegroundColor Yellow
& $ctl @argsList
if ($LASTEXITCODE -ne 0) {
    throw "eqwin_apo_ctl uninstall fallo con codigo $LASTEXITCODE"
}

Write-Host "`nEstado actual:" -ForegroundColor Green
& $ctl status
