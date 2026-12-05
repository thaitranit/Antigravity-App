param(
  [string]$RelayUrl = "",
  [string]$MachineId = "",
  [string]$MachineName = "",
  [string]$Secret = ""
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

if ($RelayUrl) { $env:RELAY_URL = $RelayUrl }
if ($MachineId) { $env:MACHINE_ID = $MachineId }
if ($MachineName) { $env:MACHINE_NAME = $MachineName }
if ($Secret) { $env:RELAY_SECRET = $Secret }

if (-not (Test-Path (Join-Path $PSScriptRoot "agent.config.json")) -and -not $env:RELAY_URL) {
  Write-Host "Chưa có agent.config.json hoặc -RelayUrl. Đang dùng mặc định http://127.0.0.1:3847" -ForegroundColor Yellow
}

Write-Host "Starting Antigravity Deck Local PC Agent..." -ForegroundColor Cyan
node agent.js
