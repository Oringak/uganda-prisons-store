@echo off
title UPS Market — Desktop Admin Center
set "ADMIN_URL=https://uganda-prisons-store.netlify.app/admin"

if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
  start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" --app=%ADMIN_URL% --window-size=1400,900
  exit /b
)
if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" (
  start "" "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" --app=%ADMIN_URL% --window-size=1400,900
  exit /b
)
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" (
  start "" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" --app=%ADMIN_URL% --window-size=1400,900
  exit /b
)
if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" (
  start "" "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" --app=%ADMIN_URL% --window-size=1400,900
  exit /b
)
start "" %ADMIN_URL%
