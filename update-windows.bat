@echo off
setlocal EnableExtensions
pushd "%~dp0" >nul 2>&1
chcp 65001 >nul
set "PUMPSTATION_ERROR_LOG=%TEMP%\Pumpstation-update-error.log"
set "PUMPSTATION_STDERR_LOG=%TEMP%\Pumpstation-update-stderr.tmp"
echo Previous uncollected PowerShell error output will be preserved in the same diagnostic log.
if exist "%PUMPSTATION_STDERR_LOG%" del /q "%PUMPSTATION_STDERR_LOG%" >nul 2>&1
echo Pumpstation In-Place Updater (target version is read from pumpstation-v1.2\package.json - check README-UPDATE-FA.txt first line)
echo Updates the existing installation while preserving your database, reports, PINs, settings, and backups.
echo.
if not exist "update-windows.ps1" (
  echo ========================================
  echo ERROR: update-windows.ps1 was not found next to update-windows.bat.
  echo You probably opened update-windows.bat directly inside the ZIP file without extracting.
  echo Right-click the ZIP file, click "Extract All...", open the extracted folder, and run update-windows.bat again.
  echo.
  echo Press Enter to close this window.
  set /p "PUMPSTATION_WAIT="
  popd >nul 2>&1
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\update-windows.ps1" 2>"%PUMPSTATION_STDERR_LOG%"
set "PUMPSTATION_EXIT=%ERRORLEVEL%"
if not "%PUMPSTATION_EXIT%"=="0" (
  if exist "%PUMPSTATION_STDERR_LOG%" (
    echo --- PowerShell Error Details ---
    type "%PUMPSTATION_STDERR_LOG%"
    type "%PUMPSTATION_STDERR_LOG%" >> "%PUMPSTATION_ERROR_LOG%"
    echo --------------------------------
  )
  echo.
  echo ========================================
  echo UPDATE FAILED - exit code %PUMPSTATION_EXIT%
  echo Diagnostic log: %PUMPSTATION_ERROR_LOG%
  echo Your existing database and backups were preserved. Review the diagnostic log before retrying.
  echo Press Enter to close this window.
  set /p "PUMPSTATION_WAIT="
) else (
  if exist "%PUMPSTATION_STDERR_LOG%" del /q "%PUMPSTATION_STDERR_LOG%" >nul 2>&1
  echo.
  echo ========================================
  echo UPDATE COMPLETE - v1.4.58
  echo Desktop shortcut: Pumpstation
  echo All database records, reports, PINs, and settings were preserved.
  echo Press Enter to close this window.
  set /p "PUMPSTATION_WAIT="
)
popd >nul 2>&1
exit /b %PUMPSTATION_EXIT%
