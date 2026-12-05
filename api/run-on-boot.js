/**
 * run-on-boot.js - keeping TVL-EAS running without a terminal window.
 * ===========================================================================
 *
 *     cd api
 *     node run-on-boot.js --install     set it up
 *     node run-on-boot.js --status      is it set up, and is it running
 *     node run-on-boot.js --remove      print how to undo it
 *
 * ---------------------------------------------------------------------------
 * THE PROBLEM THIS SOLVES
 * ---------------------------------------------------------------------------
 *
 * `npm start` in Terminal 3 runs the system for exactly as long as that
 * window is open. Close it, log out, reboot, or let Windows install an
 * update overnight, and the system is gone - and it is gone silently. The
 * first anybody knows is a colleague saying the site does not load, and
 * the first thing they will assume is that the system is unreliable.
 *
 * Two parts fix it:
 *
 *   run-eas.cmd      starts the server, and if it ever exits, waits ten
 *                    seconds and starts it again. Everything it prints
 *                    goes to eas.log, since there is no window to print
 *                    to.
 *
 *   a Windows task   runs run-eas.cmd when the machine boots, before
 *                    anybody logs in.
 *
 * This writes the first part. The second part is one command that YOU run,
 * as Administrator, because a program that quietly installs a boot task on
 * somebody's machine is not a thing this should do - the same line
 * backup.js --install draws.
 *
 * ---------------------------------------------------------------------------
 * WHY A .cmd LOOP AND NOT A SERVICE WRAPPER
 * ---------------------------------------------------------------------------
 *
 * The usual answer is a package - nssm, pm2, node-windows. Any of them
 * would be a sixth dependency on a project that has five, installed on a
 * machine where it then has to be kept up to date, for a job that a nine
 * line batch file does. The loop restarts on a crash, which is the only
 * thing a wrapper would be doing here that matters.
 *
 * What it deliberately does NOT do is stop after a number of failures. A
 * server that cannot reach the database restarts every ten seconds and
 * fills eas.log with the reason, which is noisy and correct: the machine
 * is trying, and the log says exactly what is wrong. Giving up quietly
 * after five tries is how an outage lasts until Monday.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const HERE = __dirname;
const CMD = path.join(HERE, 'run-eas.cmd');
const LOG = path.join(HERE, 'eas.log');
const TASK = 'TVL-EAS';
const NODE = process.execPath;

const PORT = Number(process.env.PORT || 3000);

const argv = process.argv.slice(2);
const flag = (name) => argv.indexOf(name) !== -1;


function sh(file, args) {
  try {
    return String(execFileSync(file, args,
      { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch (e) {
    return '';
  }
}


/**
 * The launcher.
 *
 * CRLF, because a batch file with Unix line endings can read `goto loop`
 * as a label that does not exist and exit immediately, which would look
 * exactly like the server refusing to start.
 *
 * The `cd /d` is not optional: a scheduled task starts in
 * C:\Windows\System32, where there is no .env to read, no node_modules,
 * and no server.js. Without it the task runs, fails, and restarts forever.
 */
function launcher() {
  return [
    '@echo off',
    'rem  Written by run-on-boot.js. Safe to delete and regenerate.',
    'rem  Starts TVL-EAS and restarts it if it ever stops.',
    '',
    'cd /d "' + HERE + '"',
    '',
    ':loop',
    'echo [%date% %time%] starting TVL-EAS >> "' + LOG + '"',
    '"' + NODE + '" server.js >> "' + LOG + '" 2>&1',
    'echo [%date% %time%] stopped with code %errorlevel% - ' +
      'restarting in 10 seconds >> "' + LOG + '"',
    'timeout /t 10 /nobreak > nul',
    'goto loop',
    ''
  ].join('\r\n');
}


function install() {
  fs.writeFileSync(CMD, launcher());

  console.log('');
  console.log('  ============================================================');
  console.log('   RUNNING TVL-EAS WITHOUT A TERMINAL - ONE STEP LEFT');
  console.log('  ============================================================');
  console.log('');
  console.log('  Written for you:');
  console.log('    ' + CMD);
  console.log('');
  console.log('  It starts the server, and restarts it ten seconds after');
  console.log('  any crash. Everything it would have printed goes to');
  console.log('    ' + LOG);
  console.log('');
  console.log('  ------------------------------------------------------------');
  console.log('  NOW CREATE THE TASK. Open a Command Prompt as');
  console.log('  Administrator - Windows key, type cmd, right-click');
  console.log('  Command Prompt, Run as administrator - and paste this one');
  console.log('  line:');
  console.log('');
  console.log('    schtasks /create /tn "' + TASK + '" /sc onstart' +
              ' /ru SYSTEM /rl highest /tr "' + CMD + '" /f');
  console.log('');
  console.log('  ------------------------------------------------------------');
  console.log('');
  console.log('  WHAT THAT LINE MEANS, word by word, because it runs as');
  console.log('  SYSTEM and you should know why:');
  console.log('');
  console.log('    /sc onstart    when the machine boots, not when you log');
  console.log('                   in. The system is then up whenever the PC');
  console.log('                   is up, even after an overnight update');
  console.log('                   reboot that nobody was there for.');
  console.log('');
  console.log('    /ru SYSTEM     as the machine rather than as you. This is');
  console.log('                   the part that makes "before anybody logs');
  console.log('                   in" possible without Windows storing your');
  console.log('                   password. It also means no window ever');
  console.log('                   appears, which is why eas.log exists.');
  console.log('');
  console.log('    /f             replace the task if it is already there,');
  console.log('                   so running this twice is harmless.');
  console.log('');
  console.log('  Then start it now rather than waiting for a reboot:');
  console.log('');
  console.log('    schtasks /run /tn "' + TASK + '"');
  console.log('');
  console.log('  AND STOP TERMINAL 3 FIRST, or two copies will fight over');
  console.log('  port ' + PORT + ' and the second one will exit on');
  console.log('  EADDRINUSE. Ctrl+C in Terminal 3, then the line above.');
  console.log('');
  console.log('  To check it worked:');
  console.log('');
  console.log('    node deploy-check.js');
  console.log('');
}


function status() {
  console.log('');
  if (process.platform !== 'win32') {
    console.log('  This is ' + process.platform + ', not Windows, so there');
    console.log('  is no task to look at. On Windows this reports whether');
    console.log('  the task exists, whether it is enabled, and when it last');
    console.log('  ran.');
    console.log('');
    console.log('  The launcher it would write:');
    console.log('');
    launcher().split('\r\n').forEach(function (l) {
      console.log('    ' + l);
    });
    console.log('');
    return 0;
  }

  const task = sh('schtasks', ['/query', '/tn', TASK, '/v', '/fo', 'list']);
  if (!/\S/.test(task)) {
    console.log('  There is no ' + TASK + ' task.');
    console.log('');
    console.log('  So the system runs only while a terminal is open. To');
    console.log('  change that:');
    console.log('');
    console.log('    node run-on-boot.js --install');
    console.log('');
    return 1;
  }

  const field = function (name) {
    const m = task.match(new RegExp('^\\s*' + name + ':\\s*(.+)$', 'mi'));
    return m ? m[1].trim() : '?';
  };

  console.log('  Task          ' + TASK);
  console.log('  Status        ' + field('Status'));
  console.log('  Scheduled     ' + field('Schedule Type'));
  console.log('  Runs as       ' + field('Run As User'));
  console.log('  Last run      ' + field('Last Run Time') +
              '   result ' + field('Last Result'));
  console.log('  Runs          ' + field('Task To Run'));
  console.log('');

  if (fs.existsSync(LOG)) {
    const size = fs.statSync(LOG).size;
    console.log('  eas.log       ' + Math.round(size / 1024) + ' KB');
    console.log('                ' + LOG);
    console.log('');
    console.log('  The last few lines of it:');
    const lines = fs.readFileSync(LOG, 'utf8').trim().split(/\r?\n/);
    lines.slice(-8).forEach(function (l) {
      console.log('    ' + l.slice(0, 100));
    });
  } else {
    console.log('  eas.log does not exist yet, so the task has never run.');
    console.log('  Start it without waiting for a reboot:');
    console.log('');
    console.log('    schtasks /run /tn "' + TASK + '"');
  }
  console.log('');
  return 0;
}


function remove() {
  console.log('');
  console.log('  TO TAKE IT BACK OFF. In a Command Prompt opened as');
  console.log('  Administrator:');
  console.log('');
  console.log('    schtasks /end    /tn "' + TASK + '"');
  console.log('    schtasks /delete /tn "' + TASK + '" /f');
  console.log('');
  console.log('  The first line stops it now; without it the running copy');
  console.log('  keeps the port until the next reboot and `npm start` in a');
  console.log('  terminal fails on EADDRINUSE with nothing visible to');
  console.log('  blame.');
  console.log('');
  console.log('  run-eas.cmd and eas.log are then just files. Delete them');
  console.log('  or leave them, nothing reads them.');
  console.log('');
  return 0;
}


/*
  EXPORTED SO THE LAUNCHER CAN BE TESTED BY WHAT IT PRODUCES.

  deploy-test.js used to read this file as text and look for the lines it
  expected, which caught less than it looked like: the comment above about
  `goto loop` meant the check for a restart loop matched a sentence rather
  than the batch file, and could not fail for the reason in its own name.
  Calling launcher() and reading the result cannot be fooled that way.

  Hence the require.main guard too. Without it, requiring this file would
  run the CLI below - status(), then process.exit - and take the suite with
  it.
*/
module.exports = { launcher, CMD, LOG, TASK, NODE };


if (require.main === module) {
  if (flag('--install')) {
    install();
    process.exit(0);
  }
  if (flag('--remove')) {
    process.exit(remove());
  }
  if (flag('--status') || !argv.length) {
    process.exit(status());
  }

  console.log('');
  console.log('  node run-on-boot.js --install    set it up');
  console.log('  node run-on-boot.js --status     is it set up, and running');
  console.log('  node run-on-boot.js --remove     how to undo it');
  console.log('');
  process.exit(0);
}
