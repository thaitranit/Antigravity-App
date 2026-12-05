'use strict';

var path = require('path');
var childProcess = require('child_process');

var VALID_MODES = { GUARD: true, STRICT: true, AUTO: true, LOCKED: true };
var VALID_AGY_MODES = { 'plan': true, 'accept-edits': true, 'auto': true };

function formatAgyStreamLine(line) {
  var trimmed = String(line || '').trim();
  if (!trimmed) return null;
  try {
    var obj = JSON.parse(trimmed);
    if (obj && typeof obj === 'object') {
      if (typeof obj.text === 'string') return obj.text;
      if (typeof obj.delta === 'string') return obj.delta;
      if (typeof obj.message === 'string') return obj.message;
      if (typeof obj.result === 'string') return obj.result;
      if (obj.type && obj.content) {
        return '[' + obj.type + '] ' + (typeof obj.content === 'string' ? obj.content : JSON.stringify(obj.content));
      }
      if (obj.type) {
        return '[' + obj.type + '] ' + JSON.stringify(obj).slice(0, 240);
      }
    }
  } catch (e) {
    // Not JSON; return plain line below.
  }
  return trimmed;
}

function resolveRunInput(config, rootDir, body) {
  var workspaces = (config && config.workspaces) || [];
  var ws = null;
  for (var i = 0; i < workspaces.length; i++) {
    if (workspaces[i].id === body.workspaceId) {
      ws = workspaces[i];
      break;
    }
  }
  if (!ws && workspaces.length > 0) {
    ws = workspaces[0];
  }
  var cwd = ws ? ws.path : rootDir;
  var workspaceName = ws ? ws.name : path.basename(cwd);

  var promptText = '';
  var label = 'Custom Prompt';
  var agyMode = VALID_AGY_MODES[body.mode] ? body.mode : 'plan';

  if (body.macroId) {
    var macros = (config && config.macros) || [];
    var found = null;
    for (var j = 0; j < macros.length; j++) {
      if (macros[j].id === body.macroId) {
        found = macros[j];
        break;
      }
    }
    if (!found) {
      return { error: 'Unknown macroId: ' + String(body.macroId), status: 404 };
    }
    promptText = found.prompt;
    label = found.label;
    if (VALID_AGY_MODES[found.mode]) agyMode = found.mode;
  } else {
    promptText = String(body.prompt || '').trim();
    if (!promptText) {
      return { error: 'Prompt cannot be empty', status: 400 };
    }
    label = promptText.slice(0, 36);
  }

  return {
    cwd: cwd,
    workspaceName: workspaceName,
    promptText: promptText,
    label: label,
    agyMode: agyMode
  };
}

function killProcessTree(proc) {
  if (!proc) return;
  if (process.platform === 'win32' && proc.pid) {
    try {
      childProcess.spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true
      });
      return;
    } catch (e) {
      // Fallback to direct kill below
    }
  }
  try { proc.kill('SIGTERM'); } catch (e2) {}
}

/**
 * Spawns `agy -p` and streams parsed lines & completion via callbacks.
 */
function spawnAgyProcess(opts) {
  var exe = opts.agyExecutable || 'agy';
  var args = ['-p', opts.promptText, '--output-format', 'stream-json', '--mode', opts.agyMode];
  var spawnFn = opts.spawnRunner || childProcess.spawn;

  var proc;
  try {
    proc = spawnFn(exe, args, {
      cwd: opts.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });
  } catch (spawnErr) {
    if (opts.onLine) opts.onLine('[spawn error] ' + spawnErr.message);
    if (opts.onError) opts.onError(spawnErr);
    return null;
  }

  var stdoutBuf = '';
  var stderrBuf = '';

  if (proc.stdout) {
    proc.stdout.on('data', function (chunk) {
      stdoutBuf += chunk.toString('utf8');
      var parts = stdoutBuf.split(/\r?\n/);
      stdoutBuf = parts.pop() || '';
      for (var k = 0; k < parts.length; k++) {
        var formatted = formatAgyStreamLine(parts[k]);
        if (formatted && opts.onLine) opts.onLine(formatted);
      }
    });
  }

  if (proc.stderr) {
    proc.stderr.on('data', function (chunk) {
      stderrBuf += chunk.toString('utf8');
      var parts = stderrBuf.split(/\r?\n/);
      stderrBuf = parts.pop() || '';
      for (var k = 0; k < parts.length; k++) {
        var line = parts[k].trim();
        if (line && opts.onLine) opts.onLine('[stderr] ' + line);
      }
    });
  }

  proc.on('error', function (err) {
    if (opts.onLine) opts.onLine('[error] ' + err.message);
    if (opts.onError) opts.onError(err);
  });

  proc.on('close', function (code) {
    if (stdoutBuf.trim()) {
      var tail = formatAgyStreamLine(stdoutBuf);
      if (tail && opts.onLine) opts.onLine(tail);
    }
    if (stderrBuf.trim() && opts.onLine) {
      opts.onLine('[stderr] ' + stderrBuf.trim());
    }
    if (opts.onClose) opts.onClose(code);
  });

  return proc;
}

module.exports = {
  VALID_MODES: VALID_MODES,
  VALID_AGY_MODES: VALID_AGY_MODES,
  formatAgyStreamLine: formatAgyStreamLine,
  resolveRunInput: resolveRunInput,
  killProcessTree: killProcessTree,
  spawnAgyProcess: spawnAgyProcess
};
