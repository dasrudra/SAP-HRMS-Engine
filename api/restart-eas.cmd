@echo off
setlocal enabledelayedexpansion
rem ==========================================================================
rem  restart-eas.cmd - restart TVL-EAS so it picks up new code, and SAY
rem  whether it worked.
rem
rem      double-click it, or from a terminal:   restart-eas.cmd
rem
rem  Run it as Administrator. schtasks will not touch a SYSTEM task otherwise.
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
rem ==========================================================================

set "PORT=3000"
set "TASK=TVL-EAS"

echo.
echo   Restarting %TASK%
echo.

rem --- 1. stop the task -----------------------------------------------------
echo   [1/4] stopping the scheduled task
schtasks /end /tn "%TASK%" >nul 2>&1

rem --- 2. kill whatever still holds the port --------------------------------
rem  This is the step the two-line version was missing.
echo   [2/4] freeing port %PORT%
set "KILLED=0"
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:"TCP .*:%PORT% .*LISTENING"') do (
  echo         stopping process %%p
  taskkill /f /pid %%p >nul 2>&1
  set /a KILLED+=1
)
if "!KILLED!"=="0" echo         nothing was holding it

rem  A moment for Windows to release the socket.
ping -n 4 127.0.0.1 >nul

rem --- 3. start it again ----------------------------------------------------
echo   [3/4] starting the task
schtasks /run /tn "%TASK%" >nul 2>&1
if errorlevel 1 (
  echo.
  echo   schtasks could not start "%TASK%".
  echo.
  echo   Either this window is not Administrator, or the task is not
  echo   installed. To check:    schtasks /query /tn "%TASK%"
  echo   To install it:          node run-on-boot.js --install
  echo.
  exit /b 1
)

rem --- 4. prove it ----------------------------------------------------------
rem  An UNAUTHENTICATED call to a route that needs a token answers 401 when
rem  the route is there and 404 when it is not. So one request, with no
rem  credentials in it, separates "running the new code" from "running the
rem  old code" - which is the whole question.
echo   [4/4] waiting for it to answer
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
  exit /b 0
)
if "%CODE%"=="404" (
  echo   Running, but STILL THE OLD CODE.
  echo.
  echo   /api/leave/boot answered 404, so this server has no leave routes.
  echo   The process restarted, which means api\server.js on disk is an
  echo   older copy - replace it, then run this again.
  echo.
  exit /b 1
)
if "%CODE%"=="" (
  echo   It did not answer within 40 seconds.
  echo.
  echo   The end of api\eas.log says why. If it repeats "stopped with code"
  echo   every ten seconds, node is failing at startup - the reason is on
  echo   the lines just above each of those.
  echo.
  exit /b 1
)
echo   It answered %CODE%, which was not expected.
echo.
echo   503 means the server is up and PostgreSQL is not.
echo   Anything else: the end of api\eas.log.
echo.
exit /b 1
