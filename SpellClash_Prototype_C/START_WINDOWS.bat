@echo off
cd /d "%~dp0"
echo Starting SpellClash at http://localhost:3000
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install Node.js 18 or newer, then try again.
  pause
  exit /b 1
)
start "" http://localhost:3000
node server.js
pause
