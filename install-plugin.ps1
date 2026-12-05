# Install and validate the Antigravity Deck lifecycle hook plugin
$ErrorActionPreference = "Stop"
$pluginDir = Join-Path $PSScriptRoot "plugin\antigravity-deck-plugin"

Write-Host "Validating plugin..." -ForegroundColor Cyan
agy plugin validate $pluginDir --strict
if ($LASTEXITCODE -ne 0) {
  throw "Plugin validation failed!"
}

Write-Host "Installing plugin into Antigravity..." -ForegroundColor Cyan
agy plugin install $pluginDir
if ($LASTEXITCODE -ne 0) {
  throw "Plugin install failed!"
}

Write-Host "Done! Restart or open a new agy session to activate the Deck hooks." -ForegroundColor Green
