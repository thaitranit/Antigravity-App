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
      if (obj.event === 'init' && obj.init && obj.init.cwd) {
        return '[init] ' + obj.init.cwd;
      }
      if (obj.event === 'result' && obj.result) {
        return obj.result.response ? String(obj.result.response).trim() : ('[done] ' + String(obj.result.status || 'DONE'));
      }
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

/**
 * Creates a stateful NDJSON formatter for `agy --output-format stream-json`
 * that buffers token deltas into readable lines, summarizes tool/result events,
 * and reports conversation metadata via `onMeta`.
 */
function createAgyStreamFormatter(onLine, onMeta) {
  var textBuffers = Object.create(null);
  var seenActiveTools = Object.create(null);
  var emittedResponse = false;

  function emit(line) {
    if (!line || !onLine) return;
    onLine(line);
  }

  function flushStepBuffer(stepKey) {
    var buf = textBuffers[stepKey];
    if (!buf) return;
    var trimmed = buf.replace(/\r/g, '');
    if (trimmed.trim()) {
      var lines = trimmed.split('\n');
      for (var i = 0; i < lines.length; i++) {
        if (lines[i].trim()) {
          emittedResponse = true;
          emit(lines[i]);
        }
      }
    }
    delete textBuffers[stepKey];
  }

  function pushLine(rawLine) {
    var trimmed = String(rawLine || '').trim();
    if (!trimmed) return;

    var obj;
    try {
      obj = JSON.parse(trimmed);
    } catch (e) {
      emit(trimmed);
      return;
    }

    if (!obj || typeof obj !== 'object' || !obj.event) {
      var fallback = formatAgyStreamLine(trimmed);
      if (fallback) emit(fallback);
      return;
    }

    if (obj.event === 'init') {
      if (obj.conversation_id && onMeta) {
        onMeta({ conversationId: String(obj.conversation_id) });
      }
      if (obj.init && obj.init.cwd) {
        emit('[ready] ' + obj.init.cwd);
      }
      return;
    }

    if (obj.event === 'step_update' && obj.step_update) {
      var su = obj.step_update;
      var stepKey = String(su.step_index !== undefined ? su.step_index : '0');
      var stepType = su.step_type || '';

      if (stepType === 'user_input' || stepType === 'thinking') {
        return;
      }

      if (stepType === 'agent_response') {
        if (typeof su.text_delta === 'string' && su.text_delta.length > 0) {
          textBuffers[stepKey] = (textBuffers[stepKey] || '') + su.text_delta;
          var parts = textBuffers[stepKey].split(/\r?\n/);
          textBuffers[stepKey] = parts.pop() || '';
          for (var i = 0; i < parts.length; i++) {
            if (parts[i].trim()) {
              emittedResponse = true;
              emit(parts[i]);
            }
          }
        }
        if (su.state === 'DONE') {
          flushStepBuffer(stepKey);
        }
        return;
      }

      if (stepType === 'tool') {
        var toolName = su.tool_name || (su.tool_info && su.tool_info.name) || 'tool';
        if (su.state === 'ACTIVE' && !seenActiveTools[stepKey]) {
          seenActiveTools[stepKey] = true;
          var params = (su.tool_info && su.tool_info.parameters) || {};
          var preview = params.CommandLine || params.Path || params.path || params.DirectoryPath || params.SearchPath || params.query || '';
          emit('[tool: ' + toolName + ']' + (preview ? ' ' + String(preview).slice(0, 140) : ''));
        } else if (su.state === 'ERROR') {
          var errMsg = (su.tool_info && su.tool_info.error && su.tool_info.error.message) || 'Tool failed';
          var firstLine = String(errMsg).split(/\r?\n/)[0].slice(0, 180);
          emit('[tool error: ' + toolName + '] ' + firstLine);
        }
        return;
      }

      return;
    }

    if (obj.event === 'result' && obj.result) {
      var keys = Object.keys(textBuffers);
      for (var k = 0; k < keys.length; k++) {
        flushStepBuffer(keys[k]);
      }

      var resObj = obj.result;
      if (resObj.conversation_id && onMeta) {
        onMeta({ conversationId: String(resObj.conversation_id) });
      }
      if (!emittedResponse && typeof resObj.response === 'string' && resObj.response.trim()) {
        var respLines = resObj.response.split(/\r?\n/);
        for (var r = 0; r < respLines.length; r++) {
          if (respLines[r].trim()) emit(respLines[r]);
        }
      }

      if (Array.isArray(resObj.denied_actions) && resObj.denied_actions.length > 0) {
        var deniedNames = [];
        for (var d = 0; d < resObj.denied_actions.length; d++) {
          var da = resObj.denied_actions[d];
          deniedNames.push((da && (da.display_name || da.action)) || 'tool');
        }
        emit('[blocked] Cần chọn mode "auto" để chạy tool trong headless mode (' + deniedNames.join(', ') + ')');
      }

      var dur = typeof resObj.duration_seconds === 'number' ? (' (' + resObj.duration_seconds.toFixed(1) + 's)') : '';
      emit('[done] ' + String(resObj.status || 'SUCCESS') + dur);
    }
  }

  function flush() {
    var keys = Object.keys(textBuffers);
    for (var i = 0; i < keys.length; i++) {
      flushStepBuffer(keys[i]);
    }
  }

  return {
    pushLine: pushLine,
    flush: flush
  };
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
    agyMode: agyMode,
    conversationId: body.conversationId ? String(body.conversationId).trim() : '',
    model: body.model ? String(body.model).trim() : '',
    effort: body.effort ? String(body.effort).trim() : ''
  };
}

function buildAgyArgs(opts) {
  var args = ['-p', opts.promptText, '--output-format', 'stream-json'];
  if (opts.agyMode === 'auto') {
    args.push('--dangerously-skip-permissions');
  } else if (opts.agyMode) {
    args.push('--mode', opts.agyMode);
  }
  if (opts.conversationId) {
    args.push('--conversation', opts.conversationId);
  }
  if (opts.model) {
    args.push('--model', opts.model);
  }
  if (opts.effort) {
    args.push('--effort', opts.effort);
  }
  return args;
}

function parseConversationsOutput(stdoutText) {
  var lines = String(stdoutText || '').split(/\r?\n/);
  var items = [];
  var lineRe = /^([0-9a-f]{8}-[0-9a-f-]{27})\s+(\S+\s+\S+)\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})\s+(\S+)\s+(.*)$/i;
  for (var i = 0; i < lines.length; i++) {
    var m = lines[i].trim().match(lineRe);
    if (m) {
      items.push({
        id: m[1],
        size: m[2],
        modified: m[3],
        status: m[4],
        title: (m[5] || '(untitled)').trim()
      });
    }
  }
  items.reverse();
  return items.slice(0, 25);
}

function listConversations(agyExecutable) {
  var exe = agyExecutable || 'agy';
  return new Promise(function (resolve, reject) {
    childProcess.execFile(exe, ['conversations', 'list', '--sort', 'age', '--limit', '0'], {
      timeout: 8000,
      windowsHide: true
    }, function (err, stdout, stderr) {
      if (err) {
        reject(new Error(stderr || err.message));
        return;
      }
      resolve(parseConversationsOutput(stdout));
    });
  });
}

function parseModelsOutput(stdoutText) {
  var lines = String(stdoutText || '').split(/\r?\n/);
  var models = [];
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (!line || line.indexOf('Fetching') === 0) continue;
    var parts = line.split(/\t+/);
    if (parts.length >= 2) {
      models.push({ id: parts[0].trim(), label: parts.slice(1).join(' ').trim() });
    } else {
      var spaceIdx = line.indexOf(' ');
      if (spaceIdx > 0) {
        models.push({ id: line.slice(0, spaceIdx).trim(), label: line.slice(spaceIdx + 1).trim() });
      }
    }
  }
  return models;
}

function listModels(agyExecutable) {
  var exe = agyExecutable || 'agy';
  return new Promise(function (resolve, reject) {
    childProcess.execFile(exe, ['models'], {
      timeout: 10000,
      windowsHide: true
    }, function (err, stdout, stderr) {
      if (err) {
        reject(new Error(stderr || err.message));
        return;
      }
      resolve(parseModelsOutput(stdout));
    });
  });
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
  var args = buildAgyArgs(opts);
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
  var formatter = createAgyStreamFormatter(opts.onLine, opts.onMeta);

  if (proc.stdout) {
    proc.stdout.on('data', function (chunk) {
      stdoutBuf += chunk.toString('utf8');
      var parts = stdoutBuf.split(/\r?\n/);
      stdoutBuf = parts.pop() || '';
      for (var k = 0; k < parts.length; k++) {
        formatter.pushLine(parts[k]);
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
      formatter.pushLine(stdoutBuf);
    }
    formatter.flush();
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
  createAgyStreamFormatter: createAgyStreamFormatter,
  buildAgyArgs: buildAgyArgs,
  resolveRunInput: resolveRunInput,
  parseConversationsOutput: parseConversationsOutput,
  listConversations: listConversations,
  parseModelsOutput: parseModelsOutput,
  listModels: listModels,
  killProcessTree: killProcessTree,
  spawnAgyProcess: spawnAgyProcess
};
