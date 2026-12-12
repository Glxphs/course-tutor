@echo off
rem Course Tutor (installed copy): starts the local server with the bundled Node.js and opens your browser.
title Course Tutor
cd /d "%~dp0"
if not defined COURSE_TUTOR_DATA set "COURSE_TUTOR_DATA=%LOCALAPPDATA%\Course Tutor\data"
echo Course Tutor is starting. Keep this window open while you study; close it to quit.
echo Your courses are stored in "%COURSE_TUTOR_DATA%".
echo.
"%~dp0node\node.exe" --env-file-if-exists="%LOCALAPPDATA%\Course Tutor\.env" server\index.js --open
if errorlevel 1 pause
