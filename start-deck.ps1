# Start Local Stream Deck Server (iPhone 6 -> Windows PC)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

Write-Host "Starting Stream Deck on Windows..." -ForegroundColor Cyan
Write-Host "Neu iPhone 6 khong vao duoc qua Wi-Fi, mo PowerShell (Run as Admin) va chay:" -ForegroundColor Yellow
Write-Host '  New-NetFirewallRule -DisplayName "Stream Deck 3847" -Direction Inbound -LocalPort 3847 -Protocol TCP -Action Allow' -ForegroundColor Gray
Write-Host ""

node server.js
