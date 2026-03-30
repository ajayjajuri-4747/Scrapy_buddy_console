# One-click start: use local Node if present, then run backend + dashboard.
# Usage: .\start.ps1   (from the Scrapy_buddy folder)

$nodejs = Join-Path $PSScriptRoot "nodejs"
if (Test-Path (Join-Path $nodejs "node.exe")) {
  $env:Path = "$nodejs;$env:Path"
  Write-Host "Using Node from: $nodejs"
}

Set-Location $PSScriptRoot

# First time only: install dependencies (safe to run every time; npm install is quick if already done)
if (-not (Test-Path "backend\node_modules")) {
  Write-Host "First run: installing backend dependencies..."
  npm install --prefix backend
}
if (-not (Test-Path "dashboard\node_modules")) {
  Write-Host "First run: installing dashboard dependencies..."
  npm install --prefix dashboard
}
if (-not (Test-Path "node_modules")) {
  Write-Host "Installing root script runner..."
  npm install
}

Write-Host "Building backend and starting both servers..."
npm run start
