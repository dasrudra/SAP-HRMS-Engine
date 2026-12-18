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
rem --------------------------------------------------------------------------
rem  AND WHY IT CHECKS BEFORE IT BREAKS ANYTHING
rem
rem  An earlier version stopped the task and killed node, and only THEN
rem  found out whether it was allowed to start one again. Run from a window
rem  that is not Administrator - the VS Code terminal - that turned
rem  "nothing happens" into "the server is down and this script cannot
rem  bring it back". A restart that can fail halfway has to do its asking
rem  first, so step 1 answers both questions that can stop step 4 and
rem  nothing is touched until both come back yes.
rem --------------------------------------------------------------------------
rem  AND WHY IT WAITS FOR THE SCHEDULER TO LET GO
rem
rem  THIS IS THE ONE THAT WASTED A MORNING, AND IT IS WORTH READING.
rem
rem  The task is declared MultipleInstancesPolicy IgnoreNew, which is right:
rem  two servers fighting over one port is worse than one. But it means
rem  that while Task Scheduler still thinks an instance is Running, an
rem  on-demand start is SILENTLY DISCARDED.
rem
rem  And schtasks /run reports success anyway. It succeeded in ASKING.
rem
rem  So the sequence end / kill / run, with a three second pause in it, is
rem  a race against Task Scheduler's own teardown. Win it and the server
rem  comes back. Lose it and /run is ignored, nothing starts, eas.log gains
rem  not one line - no "starting TVL-EAS", no "stopped with code", nothing
rem  to read - and the task is left marked Running for ever, so every
rem  restart after that loses the same race in the same silence.
rem
rem  That is the whole of "it worked yesterday and this morning it did
rem  not". It was never the code and never the network.
rem
rem  Two things fix it. The script now WAITS for the task to stop saying
rem  Running before it asks for a start - and if the task will not play at
rem  all, it starts run-eas.cmd directly, so nobody is ever left with a
rem  dead server because of a scheduler state machine.
rem ==========================================================================

rem  Work from the folder this file is in, whatever directory it was called
rem  from, so the full path above behaves the same as .\restart-eas.cmd here.
pushd "%~dp0"

set "PORT=3000"
set "TASK=TVL-EAS"
set "LOG=%~dp0eas.log"
set "RUNNER=%~dp0run-eas.cmd"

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

rem --- 2. stop it, and wait until the scheduler agrees it has stopped -------
echo   [2/5] stopping the scheduled task
schtasks /end /tn "%TASK%" >nul 2>&1

rem  Any run-eas.cmd the /end did not take with it. Killed BEFORE the port
rem  is freed, because its whole job is to notice node has gone and start
rem  another one - free the port first and it would simply refill it.
powershell -NoProfile -Command "$ps=Get-CimInstance Win32_Process -Filter 'Name=''cmd.exe'''; foreach($p in $ps){ if($p.CommandLine -and $p.CommandLine -match 'run-eas'){ Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue } }" >nul 2>&1

rem  Now wait for Task Scheduler itself. Get-ScheduledTask returns a State
rem  enum - Ready, Running, Disabled - which is the same word on every
rem  Windows, unlike the schtasks /query text, which is translated.
rem  SILENT WHEN THERE IS NOTHING TO SAY. The usual case is that the
rem  scheduler has already let go by the time this runs, and a line
rem  reporting that it says Ready is one more thing to read on a screen
rem  somebody is scanning for the one line that matters. It speaks only
rem  when it actually has to wait, and when the wait did not work.
set /a SETTLE=0

:settle
set "TSTATE="
for /f "usebackq delims=" %%s in (`powershell -NoProfile -Command "try{[string](Get-ScheduledTask -TaskName '%TASK%').State}catch{'Unknown'}"`) do set "TSTATE=%%s"
if /i not "!TSTATE!"=="Running" goto settled
if !SETTLE!==0 echo         waiting for the scheduler to let go
set /a SETTLE+=1
if !SETTLE! GEQ 15 goto settled
ping -n 3 127.0.0.1 >nul
goto settle

:settled
if /i "!TSTATE!"=="Running" echo         it STILL says Running - the start below will probably be ignored

rem --- 3. kill whatever still holds the port --------------------------------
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

rem  And take yesterday's wiring report away before anything starts, so
rem  that if one is there afterwards it was written by THIS start. See
rem  :wiring at the bottom of this file for why that matters.
del /f /q "%~dp0wiring-report.txt" >nul 2>&1

rem --- 4. start it again ----------------------------------------------------
echo   [4/5] starting the task
schtasks /run /tn "%TASK%" >nul 2>&1
if errorlevel 1 (
  echo         schtasks refused outright - trying it directly instead
  goto direct
)

rem --- 5. prove it ----------------------------------------------------------
rem  An UNAUTHENTICATED call to a route that needs a token answers 401 when
rem  the route is there and 404 when it is not. So one request, with no
rem  credentials in it, separates "running the new code" from "running the
rem  old code" - which is the whole question.
echo   [5/5] waiting for it to answer
call :probe 20

if "!CODE!"=="401" goto good
if "!CODE!"=="404" goto oldcode
if "!CODE!"=="503" goto nodb
if defined CODE goto odd

rem  Nothing. Almost always the discarded on-demand start described at the
rem  top. Rather than hand back a dead server and an explanation, start the
rem  launcher directly and check again.
echo.
echo   The task did not bring it up. Starting it directly instead.
goto direct


rem --------------------------------------------------------------------------
:direct
rem  run-eas.cmd without Task Scheduler in the way. Hidden, detached, and it
rem  survives this window closing - the same loop the task would have run,
rem  so it still restarts node after a crash and still writes to eas.log.
rem
rem  What it does NOT do is come back after a reboot. That is the task's
rem  job, and the message below says so rather than leaving a machine that
rem  looks fine until the next power cut.
rem --------------------------------------------------------------------------
if not exist "%RUNNER%" (
  echo.
  echo   run-eas.cmd is missing, so there is nothing to start directly.
  echo   Write it again with:   node run-on-boot.js --install
  echo.
  popd
  exit /b 1
)
powershell -NoProfile -Command "Start-Process -FilePath '%RUNNER%' -WindowStyle Hidden" >nul 2>&1
call :probe 12

if "!CODE!"=="401" goto gooddirect
if "!CODE!"=="404" goto oldcode
if "!CODE!"=="503" goto nodb
if defined CODE goto odd
goto dead


rem --------------------------------------------------------------------------
rem  The success message is one line. What a 401 from an unauthenticated
rem  call means is worth knowing once and is in the header of this file;
rem  printing the explanation on every restart for the rest of the year
rem  buries the word that is actually being looked for.
:good
echo.
echo   Running, and it has the leave routes.
call :wiring
echo.
popd
exit /b 0

:gooddirect
echo.
echo   Running, and it has the leave routes - but NOT under the task.
echo.
echo   The scheduled task would not start it, so it was started directly.
echo   The server is up now and will restart itself if it crashes, but it
echo   will NOT come back on its own after a reboot until the task is
echo   working again.
echo.
echo   To repair the task, in this window:
echo       node run-on-boot.js --install
echo   then paste the schtasks line it prints, then run this file again.
echo.
popd
exit /b 0

:oldcode
echo.
echo   Running, but STILL THE OLD CODE.
echo.
echo   /api/leave/boot answered 404, so this server has no leave routes.
echo   The process restarted, which means api\server.js on disk is an
echo   older copy - replace it, then run this again.
echo.
popd
exit /b 1

:nodb
echo.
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

:odd
echo.
echo   It answered !CODE!, which was not expected.
echo.
call :tail
echo.
popd
exit /b 1

:dead
echo.
echo   It did not come up, by the task or directly.
echo.
call :tail
echo.
echo   If that ends with "stopped with code" every ten seconds, node is
echo   failing at startup, and the reason is on the lines above each one.
echo   If it ends with ordinary traffic and no "starting TVL-EAS" line,
echo   run-eas.cmd never ran at all.
echo.
echo   To watch it fail live, in this window:
echo       node server.js
echo   Ctrl+C stops it. Fix what it prints, then run this file again.
echo.
popd
exit /b 1


rem --------------------------------------------------------------------------
rem  Ask the server, every three seconds, up to %1 times. Sets CODE, or
rem  leaves it undefined if nothing ever answered. 0 from the probe means
rem  the connection was refused, which is not an answer.
rem --------------------------------------------------------------------------
:probe
set "CODE="
set /a TRIES=0
:probeloop
set /a TRIES+=1
ping -n 3 127.0.0.1 >nul
for /f "usebackq delims=" %%c in (`powershell -NoProfile -Command "try{(Invoke-WebRequest -Uri 'http://localhost:%PORT%/api/leave/boot' -UseBasicParsing -TimeoutSec 4).StatusCode}catch{if($_.Exception.Response){[int]$_.Exception.Response.StatusCode}else{0}}"`) do set "CODE=%%c"
if "!CODE!"=="0" set "CODE="
if defined CODE goto :eof
if !TRIES! LSS %1 goto probeloop
goto :eof

rem --------------------------------------------------------------------------
rem  The end of the log, printed here rather than pointed at. Being told
rem  where the answer is, on a machine you are about to walk away from, is
rem  not the same as being given it.
rem --------------------------------------------------------------------------
rem ---------------------------------------------------------------------------
rem  :wiring - did the server complain about itself on the way up
rem ---------------------------------------------------------------------------
rem  server.js checks, before it serves anything, that every function its
rem  routes call is actually exported by the module they call it on. When one
rem  is missing it prints the name, the file it loaded, and when that file
rem  was last written - and writes the same thing to wiring-report.txt.
rem
rem  It is shown HERE because nobody reads a log file at the moment they are
rem  standing at a prompt wondering why one feature is broken. A diagnostic
rem  nobody sees is not a diagnostic.
rem
rem  IT IS READ FROM THAT FILE AND NOT FROM eas.log, AND THAT IS THE WHOLE
rem  POINT. The first version searched the last 400 lines of eas.log for the
rem  banner. eas.log is appended to and never emptied, so the lines it found
rem  could be from any start at all - and it then said, flatly, "Those lines
rem  are from this start."
rem
rem  It did exactly that: the file had been replaced, the server started
rem  perfectly clean, and the restart still showed the banner from two days
rem  earlier, timestamps and all, sending somebody to fix a thing that was
rem  already fixed. Crying wolf about a fault that is gone is worse than
rem  saying nothing, because the next real one is not believed either.
rem
rem  server.js deletes that file at the top of every start, and step 4 above
rem  deletes it too before the task is told to run. So the file being there
rem  means this server, on this start, found a problem. Nothing to go stale,
rem  and no window to guess at.
rem
rem  Nothing is printed when there is nothing wrong.
rem ---------------------------------------------------------------------------
:wiring
set "REPORT=%~dp0wiring-report.txt"
if not exist "%REPORT%" exit /b 0
echo.
rem  Through PowerShell rather than for /f, which silently drops the blank
rem  lines that make the banner readable and chokes on a path with a ! in it.
powershell -NoProfile -Command ^
  "Get-Content -LiteralPath '%REPORT%' | ForEach-Object { '  ' + $_ }"
echo.
echo   That is from this start. Until it is fixed, the screens that use
echo   those functions fail with a message about something else.
exit /b 0

:tail
if not exist "%LOG%" (
  echo   There is no api\eas.log yet, so the task never reached node.
  goto :eof
)
echo   ---- the last 25 lines of api\eas.log ---------------------------------
powershell -NoProfile -Command "Get-Content -LiteralPath '%LOG%' -Tail 25"
echo   -----------------------------------------------------------------------
goto :eof
