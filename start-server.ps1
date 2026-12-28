$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

function Fail([string]$Message) {
  Write-Host $Message
  exit 1
}

function Refresh-Path {
  $machine = [Environment]::GetEnvironmentVariable("Path", "Machine")
  $user = [Environment]::GetEnvironmentVariable("Path", "User")
  $extra = @(
    "$env:ProgramFiles\Git\cmd",
    "$env:ProgramFiles\nodejs",
    "${env:ProgramFiles(x86)}\Git\cmd",
    "$env:LocalAppData\Programs\Git\cmd",
    "$env:LocalAppData\Microsoft\WinGet\Links"
  ) -join ";"
  $env:Path = "$machine;$user;$extra"
}

function Node-Ok {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    return $false
  }
  try {
    $major = [int](node -p "process.versions.node.split('.')[0]")
    return $major -ge 22
  } catch {
    return $false
  }
}

Refresh-Path

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Write-Host "Git non trovato. Installo Git con winget..."
  winget install -e --id Git.Git --accept-source-agreements --accept-package-agreements --silent
}

if (-not (Node-Ok)) {
  Write-Host "Node.js 22 non trovato. Installo Node.js 22 con winget..."
  winget install -e --id OpenJS.NodeJS.22 --accept-source-agreements --accept-package-agreements --silent
}

Refresh-Path

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Fail "Git non è disponibile dopo l'installazione.`nInstalla Git da https://git-scm.com/downloads e riesegui questo script.`nPer autenticarti su GitHub, Git Credential Manager apre il browser al primo clone."
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Fail "Node.js 22 o successivo non è disponibile dopo l'installazione.`nInstalla Node.js 22 da https://nodejs.org/ e riesegui questo script."
}

$nodeMajor = [int](node -p "process.versions.node.split('.')[0]")
if ($nodeMajor -lt 22) {
  $nodeVersion = node -v
  Fail "Trovato Node.js $nodeVersion, ma Sakso richiede Node.js 22 o successivo.`nInstalla Node.js 22 da https://nodejs.org/ e riesegui questo script."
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
