@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"

where git >nul 2>&1
if errorlevel 1 (
  echo Git non trovato. Installo Git con winget...
  winget install -e --id Git.Git --accept-source-agreements --accept-package-agreements --silent
)

set "NEED_NODE=1"
where node >nul 2>&1
if not errorlevel 1 (
  for /f "usebackq delims=" %%V in (`node -p "process.versions.node.split('.')[0]"`) do set "NODE_MAJOR=%%V"
  if defined NODE_MAJOR if %NODE_MAJOR% GEQ 22 set "NEED_NODE=0"
)
if "%NEED_NODE%"=="1" (
  echo Node.js 22 non trovato. Installo Node.js 22 con winget...
  winget install -e --id OpenJS.NodeJS.22 --accept-source-agreements --accept-package-agreements --silent
)

set "PATH=%PATH%;%ProgramFiles%\Git\cmd;%ProgramFiles%\nodejs;%ProgramFiles(x86)%\Git\cmd;%LocalAppData%\Programs\Git\cmd;%LocalAppData%\Microsoft\WinGet\Links"

where git >nul 2>&1
if errorlevel 1 (
  echo Git non è disponibile dopo l'installazione.
  echo Installa Git da https://git-scm.com/downloads e riesegui questo script.
  echo Per autenticarti su GitHub, Git Credential Manager apre il browser al primo clone.
  exit /b 1
)

where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 22 o successivo non è disponibile dopo l'installazione.
  echo Installa Node.js 22 da https://nodejs.org/ e riesegui questo script.
  exit /b 1
)

for /f "usebackq delims=" %%V in (`node -p "process.versions.node.split('.')[0]"`) do set "NODE_MAJOR=%%V"
if not defined NODE_MAJOR (
  echo Impossibile leggere la versione di Node.js.
  exit /b 1
)
if %NODE_MAJOR% LSS 22 (
  echo Trovato Node.js precedente alla 22, ma Sakso richiede Node.js 22 o successivo.
  echo Installa Node.js 22 da https://nodejs.org/ e riesegui questo script.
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
