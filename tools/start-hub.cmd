@echo off
rem ==========================================================================
rem  start-hub.cmd - serve the saved hub from this machine.
rem
rem      double-click it, or from a terminal:   start-hub.cmd
rem
rem  No Administrator needed. This serves files on a high port; it does not
rem  install anything and it does not touch Windows settings.
rem ==========================================================================

rem  Work from the folder this file is in, whatever directory it was
rem  called from, so a double-click and a typed path behave the same.
pushd "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo.
  echo   NODE IS NOT INSTALLED ON THIS COMPUTER.
  echo.
  echo   This server needs it. Install the LTS build from nodejs.org,
  echo   accept every default, close this window and open it again.
  echo.
  echo   If you cannot install anything on this machine, see the section
  echo   "If Node cannot be installed" in the instructions.
  echo.
  popd
  pause
  exit /b 1
)

node hub-server.js
popd
pause
