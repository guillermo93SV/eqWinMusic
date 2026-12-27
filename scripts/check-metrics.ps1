<#
.SYNOPSIS
    Displays live GitHub release downloads (exact installer count), stars, 14-day traffic views, and top referrers for eqWinMusic.
#>
param(
    [string]$Repo = "guillermo93SV/eqWinMusic"
)

$ErrorActionPreference = "Stop"

Write-Host "`n=== eqWinMusic Live GitHub Metrics ($Repo) ===" -ForegroundColor Yellow

$repoInfo = gh api "repos/$Repo" | ConvertFrom-Json
Write-Host ("Stars: {0}  |  Forks: {1}  |  Watchers: {2}  |  Open Issues: {3}" -f `
    $repoInfo.stargazers_count, $repoInfo.forks_count, $repoInfo.subscribers_count, $repoInfo.open_issues_count)

Write-Host "`n--- Release Downloads (exact installers vs metadata) ---" -ForegroundColor Cyan
$releases = gh api "repos/$Repo/releases" | ConvertFrom-Json
$totalInstallers = 0
foreach ($rel in $releases) {
    Write-Host "Release $($rel.tag_name):" -ForegroundColor White
    foreach ($asset in $rel.assets) {
        $isInstaller = $asset.name -match '\.(msi|exe)$'
        if ($isInstaller) { $totalInstallers += [int]$asset.download_count }
        $tag = if ($isInstaller) { "[INSTALLER]" } else { "[meta]     " }
        Write-Host ("  {0} {1,-38} : {2}" -f $tag, $asset.name, $asset.download_count)
    }
}
Write-Host "Total real installer downloads: $totalInstallers" -ForegroundColor Green

Write-Host "`n--- 14-Day Traffic & Top Referrers ---" -ForegroundColor Cyan
$views = gh api "repos/$Repo/traffic/views" | ConvertFrom-Json
$clones = gh api "repos/$Repo/traffic/clones" | ConvertFrom-Json
Write-Host ("Views (14d):  {0} total ({1} unique visitors)" -f $views.count, $views.uniques)
Write-Host ("Clones (14d): {0} total ({1} unique cloners)" -f $clones.count, $clones.uniques)

$refs = gh api "repos/$Repo/traffic/popular/referrers" | ConvertFrom-Json
if ($refs.Count -gt 0) {
    Write-Host "Top Referrers:"
    foreach ($r in $refs) {
        Write-Host ("  - {0,-28} : {1} views ({2} unique)" -f $r.referrer, $r.count, $r.uniques)
    }
} else {
    Write-Host "Top Referrers: (none yet)"
}
Write-Host ""
