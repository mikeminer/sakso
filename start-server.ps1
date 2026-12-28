$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

function Fail([string]$Message) {
  Write-Host $Message
  exit 1
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Fail "Node.js 22 o successivo non è installato.`nScaricalo da https://nodejs.org/"
}

$nodeMajor = [int](node -p "process.versions.node.split('.')[0]")
if ($nodeMajor -lt 22) {
  $nodeVersion = node -v
  Fail "Trovato Node.js $nodeVersion, ma Sakso richiede Node.js 22 o successivo.`nScaricalo da https://nodejs.org/"
}

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Fail "Git non è installato.`nScaricalo da https://git-scm.com/downloads"
}

if (Test-Path "package-lock.json") {
  npm ci
} else {
  npm install
}
if ($LASTEXITCODE -ne 0) {
  exit $LASTEXITCODE
}

npm run serve
exit $LASTEXITCODE
