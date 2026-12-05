# Start Antigravity Command & Approval Deck Server
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

Write-Host "Starting Antigravity Deck on Windows..." -ForegroundColor Cyan
Write-Host "Tip: If iPhone 6 cannot connect over Wi-Fi, allow TCP port 3847 in Windows Firewall (Run as Admin):" -ForegroundColor Yellow
Write-Host '  New-NetFirewallRule -DisplayName "Antigravity Deck 3847" -Direction Inbound -LocalPort 3847 -Protocol TCP -Action Allow' -ForegroundColor Gray
Write-Host ""

node server.js
