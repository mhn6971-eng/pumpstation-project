@echo off
setlocal EnableExtensions
chcp 65001 >nul
echo Pumpstation launcher repair
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Repair-Pumpstation-Launcher.ps1"
set "REPAIR_EXIT=%ERRORLEVEL%"
echo.
if not "%REPAIR_EXIT%"=="0" (
  echo Repair did not complete. No operational data was intentionally changed.
) else (
  echo Launcher repaired. Use the existing Pumpstation desktop shortcut.
)
echo Press Enter to close this window.
set /p "REPAIR_WAIT="
exit /b %REPAIR_EXIT%
