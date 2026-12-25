@echo off
setlocal EnableExtensions
chcp 65001 >nul
echo Pumpstation Local LAN HTTPS Setup
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Enable-LAN-HTTPS.ps1"
set "HTTPS_EXIT=%ERRORLEVEL%"
echo.
if not "%HTTPS_EXIT%"=="0" (
  echo LAN HTTPS setup did not complete. Check the messages above.
) else (
  echo LAN HTTPS setup finished.
)
echo Press Enter to close this window.
set /p "HTTPS_WAIT="
exit /b %HTTPS_EXIT%
