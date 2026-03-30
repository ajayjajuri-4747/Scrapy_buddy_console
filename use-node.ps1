# Run this at the start of a terminal session if npm/node are not recognized:
#   . .\use-node.ps1   (from scrapy_buddy folder)
#   . .\scrapy_buddy\use-node.ps1   (from project root)
# Prefers local Node.js in Scrapy_buddy/nodejs if present, else Program Files.
$localNode = Join-Path $PSScriptRoot "nodejs"
if (Test-Path (Join-Path $localNode "node.exe")) {
  $env:Path = "$localNode;" + $env:Path
  Write-Host "Using local Node.js: $localNode"
} else {
  $env:Path = "C:\Program Files\nodejs;" + $env:Path
}
Write-Host "Node/npm added to PATH for this session. node=$(node -v) npm=$(npm -v)"
