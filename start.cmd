@echo off
rem Course Tutor launcher: installs or updates dependencies and rebuilds the UI when needed, then starts the local server and opens your browser.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is required: https://nodejs.org & pause & exit /b 1)
node scripts\stale.js deps && (echo Installing dependencies... & call npm install --no-fund --no-audit || (pause & exit /b 1))
node scripts\stale.js build && (echo Building the interface... & call npm run build || (pause & exit /b 1))
node --env-file-if-exists=.env server/index.js --open
pause
