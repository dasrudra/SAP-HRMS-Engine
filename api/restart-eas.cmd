@echo off
setlocal enabledelayedexpansion
rem ==========================================================================
rem  restart-eas.cmd - restart TVL-EAS so it picks up new code, and SAY
rem  whether it worked.
rem
rem  Run it as Administrator, from anywhere:
rem
rem      E:\Projects\SAP-HRMS-Engine\api\restart-eas.cmd
rem
rem --------------------------------------------------------------------------
rem  WHY THIS EXISTS INSTEAD OF TWO schtasks LINES
rem
rem  The task runs run-eas.cmd, which runs node as a CHILD process.
rem
rem      schtasks /end  kills run-eas.cmd. It does NOT reliably kill the
rem                     node underneath it.
rem
rem  So the old server keeps holding the port with the old code in it. The
rem  new node started by /run dies at once on EADDRINUSE, run-eas.cmd waits
rem  ten seconds and tries again, and it goes round for ever - while the
rem  stale server answers every request. New code never appears, and
rem  nothing anywhere says why.
rem
rem  "schtasks /end then /run" was the advice for three rounds and could not
rem  have worked once. This kills what is actually on the port, then starts
rem  the task, then CHECKS - because an instruction that cannot report its
rem  own failure is how three rounds get wasted.
rem --------------------------------------------------------------------------
rem  AND WHY IT CHECKS BEFORE IT BREAKS ANYTHING
rem
rem  The first version stopped the task and killed node, and only THEN found
rem  out whether it was allowed to start one again. Run from a window that
rem  is not Administrator - the VS Code terminal, for instance - that turned
rem  "nothing happens" into "the server is down and this script cannot bring
rem  it back". Which is exactly what it did, on a day when the machine was
rem  being reached from another plant.
rem
rem  A restart that can fail halfway has to do its asking first. Step 1 now
rem  answers both questions that can stop step 4, and nothing is stopped,
rem  killed or started until both come back yes.
rem ==========================================================================

rem  Work from the folder this file is in, whatever directory it was called
rem  from, so the full path above behaves the same as .\restart-eas.cmd here.
pushd "%~dp0"

set "PORT=3000"
set "TASK=TVL-EAS"
set "LOG=%~dp0eas.log"

echo.
echo   Restarting %TASK%
echo.

rem --- 1. ask before breaking ----------------------------------------------
echo   [1/5] checking this window can do it

rem  Two tests, because one of them can be wrong. net session needs the
rem  Server service, which is normally running and occasionally is not;
rem  fltmc needs elevation and is on every modern Windows. Either one
rem  answering yes is enough.
set "ADMIN=0"
net session >nul 2>&1
if not errorlevel 1 set "ADMIN=1"
if "!ADMIN!"=="0" (
  fltmc >nul 2>&1
  if not errorlevel 1 set "ADMIN=1"
)

if "!ADMIN!"=="0" (
  echo.
  echo   THIS WINDOW IS NOT ADMINISTRATOR. Nothing was touched, so if the
  echo   server was running a moment ago it is still running.
  echo.
  echo   Open PowerShell as Administrator:
  echo     press the Windows key, type   powershell
  echo     right-click "Windows PowerShell", choose "Run as administrator"
  echo.
  echo   Then run this file again:
  echo     %~f0
  echo.
  echo   The VS Code terminal is not Administrator. Do not use it for this.
  echo.
  popd
  exit /b 1
)

schtasks /query /tn "%TASK%" >nul 2>&1
if errorlevel 1 (
  echo.
  echo   THE SCHEDULED TASK "%TASK%" IS NOT INSTALLED. Nothing was touched.
  echo.
  echo   Install it from this folder with:
  echo     node run-on-boot.js --install
  echo.
  popd
  exit /b 1
)

echo         Administrator, and the task is installed

rem --- 2. stop the task -----------------------------------------------------
echo   [2/5] stopping the scheduled task
schtasks /end /tn "%TASK%" >nul 2>&1

rem --- 3. kill whatever still holds the port --------------------------------
rem  This is the step the two-line version was missing.
echo   [3/5] freeing port %PORT%
set "KILLED=0"
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:"TCP .*:%PORT% .*LISTENING"') do (
  echo         stopping process %%p
  taskkill /f /pid %%p >nul 2>&1
  set /a KILLED+=1
)
if "!KILLED!"=="0" echo         nothing was holding it

rem  A moment for Windows to release the socket.
ping -n 4 127.0.0.1 >nul

rem --- 4. start it again ----------------------------------------------------
echo   [4/5] starting the task
schtasks /run /tn "%TASK%" >nul 2>&1
if errorlevel 1 (
  echo.
  echo   schtasks refused to start "%TASK%", even though step 1 passed.
  echo.
  echo   Start the server by hand in this window, which also shows any
  echo   error as it happens:
  echo       node server.js
  echo.
  popd
  exit /b 1
)

rem --- 5. prove it ----------------------------------------------------------
rem  An UNAUTHENTICATED call to a route that needs a token answers 401 when
rem  the route is there and 404 when it is not. So one request, with no
rem  credentials in it, separates "running the new code" from "running the
rem  old code" - which is the whole question.
echo   [5/5] waiting for it to answer
rem  A plain label loop rather than nested for/if with delayed expansion:
rem  fewer places for cmd's parsing rules to bite, and it reads top to
rem  bottom. 0 means nothing answered yet, so keep waiting.
set "CODE="
set /a TRIES=0

:wait
set /a TRIES+=1
ping -n 3 127.0.0.1 >nul
for /f "usebackq delims=" %%c in (`powershell -NoProfile -Command "try{(Invoke-WebRequest -Uri 'http://localhost:%PORT%/api/leave/boot' -UseBasicParsing -TimeoutSec 4).StatusCode}catch{if($_.Exception.Response){[int]$_.Exception.Response.StatusCode}else{0}}"`) do set "CODE=%%c"
if "%CODE%"=="0" set "CODE="
if not defined CODE if %TRIES% LSS 20 goto wait

echo.
if "%CODE%"=="401" (
  echo   Running, and it has the leave routes.
  echo.
  echo   401 from /api/leave/boot with no token is the right answer: the
  echo   route is there and it refused an unauthenticated caller.
  echo.
  popd
  exit /b 0
)
if "%CODE%"=="404" (
  echo   Running, but STILL THE OLD CODE.
  echo.
  echo   /api/leave/boot answered 404, so this server has no leave routes.
  echo   The process restarted, which means api\server.js on disk is an
  echo   older copy - replace it, then run this again.
  echo.
  popd
  exit /b 1
)
if "%CODE%"=="503" (
  echo   The server is up and PostgreSQL is not.
  echo.
  echo   Find the service and start it, in this window:
  echo       Get-Service *postgres*
  echo       Start-Service postgresql-x64-18
  echo.
  echo   Then run this file again.
  echo.
  popd
  exit /b 1
)
if "%CODE%"=="" (
  echo   It did not answer within 40 seconds.
  echo.
  call :tail
  echo.
  echo   If that repeats "stopped with code" every ten seconds, node is
  echo   failing at startup, and the reason is on the lines above each one.
  echo.
  echo   To watch it fail live, in this window:
  echo       schtasks /end /tn "%TASK%"
  echo       node server.js
  echo   Ctrl+C stops it. Fix what it prints, then run this file again.
  echo.
  popd
  exit /b 1
)
echo   It answered %CODE%, which was not expected.
echo.
call :tail
echo.
popd
exit /b 1

rem --------------------------------------------------------------------------
rem  The end of the log, printed here rather than pointed at. Being told
rem  where the answer is, on a machine you are about to walk away from, is
rem  not the same as being given it.
rem --------------------------------------------------------------------------
:tail
if not exist "%LOG%" (
  echo   There is no api\eas.log yet, so the task never reached node.
  goto :eof
)
echo   ---- the last 25 lines of api\eas.log ---------------------------------
powershell -NoProfile -Command "Get-Content -LiteralPath '%LOG%' -Tail 25"
echo   -----------------------------------------------------------------------
goto :eof
