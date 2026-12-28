@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 22 o successivo non è installato.
  echo Scaricalo da https://nodejs.org/
  exit /b 1
)

for /f "usebackq delims=" %%V in (`node -p "process.versions.node.split('.')[0]"`) do set "NODE_MAJOR=%%V"
if not defined NODE_MAJOR (
  echo Impossibile leggere la versione di Node.js.
  echo Scarica Node.js 22 o successivo da https://nodejs.org/
  exit /b 1
)
if %NODE_MAJOR% LSS 22 (
  echo Trovato Node.js precedente alla 22, ma Sakso richiede Node.js 22 o successivo.
  echo Scaricalo da https://nodejs.org/
  exit /b 1
)

where git >nul 2>&1
if errorlevel 1 (
  echo Git non è installato.
  echo Scaricalo da https://git-scm.com/downloads
  exit /b 1
)

if exist package-lock.json (
  call npm ci
) else (
  call npm install
)
if errorlevel 1 exit /b 1

call npm run serve
exit /b %ERRORLEVEL%
