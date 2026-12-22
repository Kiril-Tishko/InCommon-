@echo off
REM Opens the English words finder with help from the AI on this PC (Ollama or LM Studio).
REM Without the AI, just double-click EnglishWords.html instead.
REM Needs Node.js (https://nodejs.org). Close this window to stop it.
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get the LTS version from https://nodejs.org and run this again.
  pause
  exit /b 1
)
call npm install --no-audit --no-fund
if errorlevel 1 (
  pause
  exit /b 1
)
call npm run words
pause
