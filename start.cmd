@echo off
rem Course Tutor launcher: installs on first run, builds the UI if needed, starts the local server and opens your browser.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is required: https://nodejs.org & pause & exit /b 1)
if not exist node_modules (
  echo Installing dependencies...
  call npm install --no-fund --no-audit || (pause & exit /b 1)
)
if not exist web\dist\index.html (
  echo Building the interface...
  call npm run build || (pause & exit /b 1)
)
node --env-file-if-exists=.env server/index.js --open
pause
