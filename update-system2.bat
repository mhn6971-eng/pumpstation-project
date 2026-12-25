@echo off
setlocal EnableExtensions
pushd "%~dp0" >nul 2>&1
chcp 65001 >nul
echo Pumpstation System 2 Updater v1.4.58 (legacy folder install on drive D)
echo Finds the existing app folder, backs up .data, updates, migrates and relaunches.
echo.
if not exist "update-system2.ps1" (
  echo ========================================
  echo ERROR: update-system2.ps1 was not found next to update-system2.bat.
  echo You probably opened the .bat inside the ZIP without extracting.
  echo Right-click the ZIP, click "Extract All...", open the extracted folder, and run update-system2.bat.
  echo.
  echo Press Enter to close this window.
  set /p "PUMPSTATION_WAIT="
  popd >nul 2>&1
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\update-system2.ps1"
set "PUMPSTATION_EXIT=%ERRORLEVEL%"
echo.
echo ========================================
if not "%PUMPSTATION_EXIT%"=="0" (
  echo UPDATE FAILED - exit code %PUMPSTATION_EXIT%
  echo Your database was NOT modified before the backup step. Review the messages above / log in TEMP.
  echo Press Enter to close this window.
  set /p "PUMPSTATION_WAIT="
) else (
  echo UPDATE COMPLETE - v1.4.58
  echo Open http://localhost:3000 and check Admin version is 1.4.58.
  echo Press Enter to close this window.
  set /p "PUMPSTATION_WAIT="
)
popd >nul 2>&1
exit /b %PUMPSTATION_EXIT%
