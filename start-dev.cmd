@echo off
setlocal
cd /d "%~dp0"
title Digital Twin Construction Site
echo Starting local services: backend 3001 + frontend 5301 ...
echo The login page will open automatically in your browser.
echo Keep this window open while using. Close it or press Ctrl+C to stop.
echo.
node server\dev-all.js
if errorlevel 1 (
  echo.
  echo Startup failed. Please check the messages above.
  pause
)