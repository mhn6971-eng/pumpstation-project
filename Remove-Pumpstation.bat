@echo off
setlocal EnableExtensions
chcp 65001 >nul
echo Pumpstation Remove
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Remove-Pumpstation.ps1"
set "REMOVE_EXIT=%ERRORLEVEL%"
echo.
if not "%REMOVE_EXIT%"=="0" (
  echo Remove did not complete. Persistent data was not intentionally deleted.
) else (
  echo Press Enter to close this window.
)
set /p "REMOVE_WAIT="
exit /b %REMOVE_EXIT%
