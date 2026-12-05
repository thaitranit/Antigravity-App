'use strict';

var http = require('http');
var https = require('https');
var os = require('os');
var fs = require('fs');
var path = require('path');

var riskLib = require('./lib/risk');
var sysinfo = require('./lib/sysinfo');
var httpUtils = require('./lib/http-utils');
var runner = require('./lib/runner');
var policy = require('./lib/policy');
var pcActions = require('./lib/pc-actions');

var VALID_MODES = runner.VALID_MODES;

function sanitizeMachineId(raw) {
  var cleaned = String(raw || '').toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || 'pc-local';
}

function loadAgentConfig(rootDir, configPath) {
  var defaultPath = path.join(rootDir, 'config.json');
  var baseCfg = fs.existsSync(defaultPath) ? httpUtils.loadJsonFile(defaultPath, {}) : {};
  var agentCfg = (configPath && fs.existsSync(configPath)) ? httpUtils.loadJsonFile(configPath, {}) : {};
  var merged = Object.assign({
    localHookPort: 3847,
    localHookHost: '127.0.0.1',
    relayUrl: 'http://127.0.0.1:3847',
    relaySecret: '',
    machineId: sanitizeMachineId(os.hostname()),
    machineName: os.hostname(),
    defaultMode: 'GUARD',
    approvalTimeoutMs: 110000,
    timeoutFallbackDecision: 'ask',
    agyExecutable: 'agy',
    heartbeatIntervalMs: 5000,
    workspaces: [],
    macros: []
  }, baseCfg, agentCfg);

  if (process.env.RELAY_URL) merged.relayUrl = process.env.RELAY_URL;
  if (process.env.RELAY_SECRET !== undefined) merged.relaySecret = process.env.RELAY_SECRET;
  if (process.env.MACHINE_ID) merged.machineId = sanitizeMachineId(process.env.MACHINE_ID);
  if (process.env.MACHINE_NAME) merged.machineName = process.env.MACHINE_NAME;
  if (process.env.LOCAL_HOOK_PORT) merged.localHookPort = Number(process.env.LOCAL_HOOK_PORT);
  if (process.env.AGY_EXECUTABLE) merged.agyExecutable = process.env.AGY_EXECUTABLE;

  merged.relayUrl = String(merged.relayUrl || '').replace(/\/+$/, '');
  return merged;
}

function relayHttpRequest(baseUrl, secret, method, reqPath, bodyObj, timeoutMs) {
  return new Promise(function (resolve, reject) {
    var target = new URL(baseUrl + reqPath);
    var isHttps = target.protocol === 'https:';
    var client = isHttps ? https : http;
    var payloadStr = bodyObj !== undefined && bodyObj !== null ? JSON.stringify(bodyObj) : null;
    var headers = {};
    if (secret) headers['x-relay-secret'] = secret;
    if (payloadStr !== null) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payloadStr);
    }

    var req = client.request({
      hostname: target.hostname,
      port: target.port || (isHttps ? 443 : 80),
      path: target.pathname + target.search,
      method: method,
      headers: headers
    }, function (res) {
      var chunks = [];
      res.on('data', function (c) { chunks.push(c); });
      res.on('end', function () {
        var text = Buffer.concat(chunks).toString('utf8');
        var json = null;
        try { json = JSON.parse(text); } catch (e) {}
        resolve({ status: res.statusCode, json: json, text: text });
      });
    });

    req.setTimeout(timeoutMs || 5000, function () {
      req.destroy(new Error('Relay HTTP timeout'));
    });
    req.on('error', reject);
    if (payloadStr !== null) req.write(payloadStr);
    req.end();
  });
}

/**
 * Creates a Local Agent daemon that runs on a Windows/Mac/Linux PC, connects
 * outbound to the 24/7 Cloud Relay, handles local `deck_hook.js` requests, and
 * spawns `agy -p` locally in configured workspaces.
 * @param {object} [options]
 */
function createLocalAgent(options) {
  var opts = options || {};
  var rootDir = opts.rootDir || __dirname;
  var configPath = opts.configPath || path.join(rootDir, 'agent.config.json');
  var config = Object.assign({}, loadAgentConfig(rootDir, configPath), opts.config || {});
  config.relayUrl = String(config.relayUrl || '').replace(/\/+$/, '');

  var state = {
    mode: VALID_MODES[config.defaultMode] ? config.defaultMode : 'GUARD',
    sessionAllowRules: Object.create(null),
    pendingApprovals: new Map(),
    activeProcs: new Map(),
    relayConnected: false,
    stopped: false
  };

  var streamReq = null;
  var streamRes = null;
  var reconnectTimer = null;
  var heartbeatTimer = null;
  var lastStreamDataAt = 0;
  var backoffMs = 500;
  var handlePcAction = pcActions.createPcActionHandler(function () { return config; }, rootDir);

  function applySessionRulesArray(list) {
    var next = Object.create(null);
    if (Array.isArray(list)) {
      for (var i = 0; i < list.length; i++) {
        next[String(list[i])] = true;
      }
    }
    state.sessionAllowRules = next;
  }

  function resolveLocalApproval(id, resolution) {
    var entry = state.pendingApprovals.get(id);
    if (!entry) return false;
    state.pendingApprovals.delete(id);
    if (entry.timer) clearTimeout(entry.timer);
    if (Array.isArray(resolution.sessionAllowRules)) {
      applySessionRulesArray(resolution.sessionAllowRules);
    } else if (resolution.allowSession && resolution.decision === 'allow' && entry.publicView.risk !== 'HIGH') {
      state.sessionAllowRules[entry.publicView.ruleKey] = true;
    }
    entry.resolve({
      decision: resolution.decision,
      reason: resolution.reason || ''
    });
    return true;
  }

  function resolveAllLocalPending(decision, reason) {
    var ids = Array.from(state.pendingApprovals.keys());
    for (var i = 0; i < ids.length; i++) {
      resolveLocalApproval(ids[i], { decision: decision, reason: reason });
    }
  }

  function postActivity(entry) {
    relayHttpRequest(config.relayUrl, config.relaySecret, 'POST', '/api/agent/activity', {
      machineId: config.machineId,
      entry: entry
    }, 3000).catch(function () {});
  }

  function handleLocalRunStart(cmd) {
    var runId = cmd.runId || httpUtils.createId('run');
    var resolved = runner.resolveRunInput(config, rootDir, {
      workspaceId: cmd.workspaceId,
      macroId: cmd.macroId,
      prompt: cmd.prompt,
      mode: cmd.mode,
      conversationId: cmd.conversationId,
      model: cmd.model,
      effort: cmd.effort
    });
    if (resolved.error) {
      relayHttpRequest(config.relayUrl, config.relaySecret, 'POST', '/api/agent/run-event', {
        machineId: config.machineId,
        eventType: 'run_updated',
        run: {
          id: runId,
          label: cmd.label || 'Run Error',
          workspaceName: cmd.workspaceName || 'Unknown',
          status: 'failed',
          startedAt: Date.now(),
          endedAt: Date.now(),
          exitCode: 1,
          lines: ['[agent error] ' + resolved.error]
        }
      }, 4000).catch(function () {});
      return;
    }

    var runRecord = {
      id: runId,
      label: resolved.label,
      workspaceName: resolved.workspaceName,
      conversationId: resolved.conversationId || '',
      status: 'running',
      startedAt: Date.now(),
      endedAt: null,
      exitCode: null,
      lines: ['> [' + config.machineName + ' / ' + resolved.workspaceName + '] (' + resolved.agyMode + ') ' + resolved.promptText]
    };

    function sendLine(line) {
      if (!line) return;
      runRecord.lines.push(line);
      if (runRecord.lines.length > 150) runRecord.lines = runRecord.lines.slice(-150);
      relayHttpRequest(config.relayUrl, config.relaySecret, 'POST', '/api/agent/run-event', {
        machineId: config.machineId,
        eventType: 'run_line',
        id: runId,
        line: line
      }, 4000).catch(function () {});
    }

    function sendUpdated(activity) {
      relayHttpRequest(config.relayUrl, config.relaySecret, 'POST', '/api/agent/run-event', {
        machineId: config.machineId,
        eventType: 'run_updated',
        run: {
          id: runRecord.id,
          label: runRecord.label,
          workspaceName: runRecord.workspaceName,
          conversationId: runRecord.conversationId || '',
          status: runRecord.status,
          startedAt: runRecord.startedAt,
          endedAt: runRecord.endedAt,
          exitCode: runRecord.exitCode,
          lines: runRecord.lines.slice(-80)
        },
        activity: activity || null
      }, 4000).catch(function () {});
    }

    var proc = runner.spawnAgyProcess({
      agyExecutable: config.agyExecutable || 'agy',
      promptText: resolved.promptText,
      agyMode: resolved.agyMode,
      conversationId: resolved.conversationId,
      model: resolved.model,
      effort: resolved.effort,
      cwd: resolved.cwd,
      spawnRunner: opts.spawnRunner,
      onLine: sendLine,
      onMeta: function (meta) {
        if (meta && meta.conversationId && !runRecord.conversationId) {
          runRecord.conversationId = meta.conversationId;
          sendUpdated();
        }
      },
      onError: function () {
        state.activeProcs.delete(runId);
        runRecord.status = 'failed';
        runRecord.endedAt = Date.now();
        sendUpdated();
      },
      onClose: function (code) {
        state.activeProcs.delete(runId);
        if (runRecord.status === 'running') {
          runRecord.status = code === 0 ? 'completed' : 'failed';
        }
        runRecord.exitCode = code;
        runRecord.endedAt = Date.now();
        sendUpdated({
          kind: 'run_finished',
          title: (runRecord.status === 'completed' ? 'Done: ' : 'Ended: ') + runRecord.label,
          detail: 'exit=' + String(code),
          risk: code === 0 ? 'LOW' : 'MEDIUM'
        });
      }
    });

    if (!proc) {
      runRecord.status = 'failed';
      runRecord.endedAt = Date.now();
      sendUpdated();
      return;
    }

    state.activeProcs.set(runId, proc);
  }

  function handleRelayEvent(eventName, dataText) {
    var payload;
    try {
      payload = JSON.parse(dataText || '{}');
    } catch (e) {
      return;
    }

    if (eventName === 'sync') {
      if (VALID_MODES[payload.mode]) state.mode = payload.mode;
      if (Array.isArray(payload.sessionAllowRules)) {
        applySessionRulesArray(payload.sessionAllowRules);
      }
      return;
    }

    if (eventName === 'mode_set') {
      if (VALID_MODES[payload.mode]) {
        state.mode = payload.mode;
        if (state.mode === 'LOCKED') {
          resolveAllLocalPending('deny', 'Blocked: Kill Switch activated from iPhone Deck.');
        } else if (state.mode === 'AUTO') {
          resolveAllLocalPending('allow', 'Allowed: Switched to AUTO mode from iPhone Deck.');
        }
      }
      return;
    }

    if (eventName === 'rules_clear') {
      state.sessionAllowRules = Object.create(null);
      return;
    }

    if (eventName === 'approval_decision') {
      resolveLocalApproval(payload.id, payload);
      return;
    }

    if (eventName === 'run_start') {
      handleLocalRunStart(payload);
      return;
    }

    if (eventName === 'run_cancel') {
      var proc = state.activeProcs.get(payload.runId);
      if (proc) {
        runner.killProcessTree(proc);
      }
      return;
    }

    if (eventName === 'rpc_request' && payload.rpcId) {
      Promise.resolve().then(function () {
        return handlePcAction(payload.action, payload.params);
      }).then(function (data) {
        return relayHttpRequest(config.relayUrl, config.relaySecret, 'POST', '/api/agent/rpc-response', {
          machineId: config.machineId,
          rpcId: payload.rpcId,
          ok: true,
          data: data
        }, 10000);
      }).catch(function (err) {
        return relayHttpRequest(config.relayUrl, config.relaySecret, 'POST', '/api/agent/rpc-response', {
          machineId: config.machineId,
          rpcId: payload.rpcId,
          ok: false,
          error: err.message || 'PC action failed'
        }, 5000);
      }).catch(function () {});
    }
  }

  function registerWithRelay() {
    return relayHttpRequest(config.relayUrl, config.relaySecret, 'POST', '/api/agent/register', {
      machineId: config.machineId,
      machineName: config.machineName,
      defaultMode: state.mode,
      workspaces: config.workspaces || [],
      macros: config.macros || [],
      stats: sysinfo.getSystemStats(),
      pendingApprovalIds: Array.from(state.pendingApprovals.keys())
    }, 5000).then(function (res) {
      if (res.status === 200 && res.json) {
        if (VALID_MODES[res.json.mode]) state.mode = res.json.mode;
        if (Array.isArray(res.json.sessionAllowRules)) {
          applySessionRulesArray(res.json.sessionAllowRules);
        }
      }
    });
  }

  function scheduleReconnect() {
    if (state.stopped || reconnectTimer) return;
    var delay = backoffMs;
    backoffMs = Math.min(5000, backoffMs * 2);
    reconnectTimer = setTimeout(function () {
      reconnectTimer = null;
      connectToRelay();
    }, delay);
  }

  function connectToRelay() {
    if (state.stopped || !config.relayUrl) return;

    registerWithRelay().catch(function () {}).finally(function () {
      if (state.stopped) return;
      var streamPath = '/api/agent/stream?machineId=' + encodeURIComponent(config.machineId) +
        '&machineName=' + encodeURIComponent(config.machineName);
      if (config.relaySecret) {
        streamPath += '&secret=' + encodeURIComponent(config.relaySecret);
      }

      var target;
      try {
        target = new URL(config.relayUrl + streamPath);
      } catch (e) {
        scheduleReconnect();
        return;
      }

      var isHttps = target.protocol === 'https:';
      var client = isHttps ? https : http;
      var headers = { 'Accept': 'text/event-stream' };
      if (config.relaySecret) headers['x-relay-secret'] = config.relaySecret;

      var req = client.request({
        hostname: target.hostname,
        port: target.port || (isHttps ? 443 : 80),
        path: target.pathname + target.search,
        method: 'GET',
        headers: headers
      }, function (res) {
        if (res.statusCode !== 200) {
          state.relayConnected = false;
          res.resume();
          scheduleReconnect();
          return;
        }
        state.relayConnected = true;
        backoffMs = 500;
        lastStreamDataAt = Date.now();
        streamRes = res;

        var buffer = '';
        var currentEvent = 'message';
        var currentData = [];
        var closed = false;

        function onStreamClosed() {
          if (closed) return;
          closed = true;
          if (streamRes === res) streamRes = null;
          if (streamReq === req) streamReq = null;
          state.relayConnected = false;
          scheduleReconnect();
        }

        res.on('data', function (chunk) {
          lastStreamDataAt = Date.now();
          buffer += chunk.toString('utf8');
          var lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || '';
          for (var i = 0; i < lines.length; i++) {
            var line = lines[i];
            if (line === '') {
              if (currentData.length > 0) {
                handleRelayEvent(currentEvent, currentData.join('\n'));
              }
              currentEvent = 'message';
              currentData = [];
            } else if (line.indexOf(':') === 0) {
              // SSE comment ping
            } else if (line.indexOf('event:') === 0) {
              currentEvent = line.slice(6).trim();
            } else if (line.indexOf('data:') === 0) {
              currentData.push(line.slice(5).trim());
            }
          }
        });

        res.on('end', onStreamClosed);
        res.on('close', onStreamClosed);
        res.on('error', onStreamClosed);
      });

      req.on('error', function () {
        if (streamReq === req) streamReq = null;
        state.relayConnected = false;
        scheduleReconnect();
      });

      streamReq = req;
      req.end();
    });
  }

  function handleHookRequest(req, res) {
    if (!opts.allowNonLoopbackHooks && !httpUtils.isLoopbackAddress(req.socket.remoteAddress)) {
      httpUtils.sendJson(res, 403, { error: 'Hook endpoint accepts loopback requests only' });
      return;
    }

    httpUtils.readJsonBody(req).then(function (payload) {
      var eventName = String(payload.hookEventName || 'PreToolUse');

      if (eventName !== 'PreToolUse') {
        postActivity(policy.summarizeLifecycleEvent(payload));
        httpUtils.sendJson(res, 200, {});
        return;
      }

      var classified = riskLib.classifyToolCall(payload);
      var immediate = policy.evaluateImmediatePolicy(state.mode, state.sessionAllowRules, classified);
      if (immediate) {
        postActivity({
          kind: 'decision',
          decision: immediate.decision,
          title: classified.title,
          detail: classified.detail,
          risk: classified.risk,
          reason: immediate.activityReason
        });
        var hookOut = { decision: immediate.decision };
        if (immediate.reason) hookOut.reason = immediate.reason;
        httpUtils.sendJson(res, 200, hookOut);
        return;
      }

      var approvalId = httpUtils.createId('apr');
      var timeoutMs = Number(config.approvalTimeoutMs) || 110000;
      var now = Date.now();
      var publicView = {
        id: approvalId,
        createdAt: now,
        expiresAt: now + timeoutMs,
        timeoutMs: timeoutMs,
        toolName: classified.toolName,
        risk: classified.risk,
        title: classified.title,
        detail: classified.detail,
        ruleKey: classified.ruleKey,
        bypassSandbox: classified.bypassSandbox,
        cwd: String(payload.cwd || ''),
        lastUserInput: String(payload.lastUserInput || '').slice(0, 140),
        conversationId: String(payload.conversationId || '')
      };

      var resolved = false;
      var entry = {
        publicView: publicView,
        timer: null,
        resolve: function (result) {
          if (resolved) return;
          resolved = true;
          if (!res.writableEnded) {
            httpUtils.sendJson(res, 200, result);
          }
        }
      };

      entry.timer = setTimeout(function () {
        resolveLocalApproval(approvalId, {
          decision: config.timeoutFallbackDecision || 'ask',
          reason: 'iPhone Deck approval timed out; falling back to local prompt.'
        });
      }, timeoutMs);

      req.on('close', function () {
        if (!resolved && state.pendingApprovals.has(approvalId)) {
          state.pendingApprovals.delete(approvalId);
          clearTimeout(entry.timer);
          resolved = true;
          relayHttpRequest(config.relayUrl, config.relaySecret, 'POST', '/api/agent/approval-cancelled', {
            machineId: config.machineId,
            id: approvalId
          }, 2000).catch(function () {});
        }
      });

      state.pendingApprovals.set(approvalId, entry);

      relayHttpRequest(config.relayUrl, config.relaySecret, 'POST', '/api/agent/approval', {
        machineId: config.machineId,
        machineName: config.machineName,
        approval: publicView
      }, 3000).then(function (relayRes) {
        if (relayRes.status === 200 && relayRes.json && relayRes.json.immediateDecision) {
          resolveLocalApproval(approvalId, relayRes.json.immediateDecision);
        } else if (relayRes.status !== 200) {
          resolveLocalApproval(approvalId, {
            decision: config.timeoutFallbackDecision || 'ask',
            reason: 'Cloud Relay returned error; falling back to local prompt.'
          });
        }
      }).catch(function () {
        resolveLocalApproval(approvalId, {
          decision: config.timeoutFallbackDecision || 'ask',
          reason: 'Cloud Relay unreachable; falling back to local prompt.'
        });
      });
    }).catch(function (err) {
      httpUtils.sendJson(res, 400, { error: err.message });
    });
  }

  var localServer = http.createServer(function (req, res) {
    var parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    var pathname = parsedUrl.pathname || '/';
    var method = (req.method || 'GET').toUpperCase();

    if (pathname === '/api/health' && method === 'GET') {
      httpUtils.sendJson(res, 200, {
        ok: true,
        agent: true,
        machineId: config.machineId,
        machineName: config.machineName,
        relayConnected: state.relayConnected,
        mode: state.mode
      });
      return;
    }

    if (pathname === '/api/hook' && method === 'POST') {
      handleHookRequest(req, res);
      return;
    }

    httpUtils.sendJson(res, 404, { error: 'Not found on Local Agent' });
  });

  function start() {
    return new Promise(function (resolve) {
      localServer.listen(config.localHookPort, config.localHookHost, function () {
        connectToRelay();
        heartbeatTimer = setInterval(function () {
          if (state.stopped) return;
          if (state.relayConnected && lastStreamDataAt > 0 && (Date.now() - lastStreamDataAt) > 45000) {
            state.relayConnected = false;
            if (streamRes) {
              try { streamRes.destroy(); } catch (e) {}
              streamRes = null;
            }
            if (streamReq) {
              try { streamReq.destroy(); } catch (e2) {}
              streamReq = null;
            }
            scheduleReconnect();
          }
          relayHttpRequest(config.relayUrl, config.relaySecret, 'POST', '/api/agent/heartbeat', {
            machineId: config.machineId,
            machineName: config.machineName,
            stats: sysinfo.getSystemStats()
          }, 3000).catch(function () {});
        }, config.heartbeatIntervalMs || 5000);
        if (heartbeatTimer.unref) heartbeatTimer.unref();
        resolve(localServer.address());
      });
    });
  }

  function close() {
    state.stopped = true;
    clearInterval(heartbeatTimer);
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (streamRes) {
      try { streamRes.destroy(); } catch (e) {}
      streamRes = null;
    }
    if (streamReq) {
      try { streamReq.destroy(); } catch (e2) {}
      streamReq = null;
    }
    resolveAllLocalPending(config.timeoutFallbackDecision || 'ask', 'Local agent shutting down');
    state.activeProcs.forEach(function (proc) {
      runner.killProcessTree(proc);
    });
    state.activeProcs.clear();
    return new Promise(function (resolve) {
      localServer.close(function () { resolve(); });
      if (typeof localServer.closeAllConnections === 'function') {
        localServer.closeAllConnections();
      }
    });
  }

  return {
    server: localServer,
    state: state,
    config: config,
    start: start,
    close: close
  };
}

if (require.main === module) {
  var agent = createLocalAgent();
  agent.start().then(function (addr) {
    console.log('====================================================');
    console.log(' Antigravity Deck Local PC Agent READY');
    console.log('====================================================');
    console.log(' Machine ID   : ' + agent.config.machineId);
    console.log(' Machine Name : ' + agent.config.machineName);
    console.log(' Local Hook   : http://' + addr.address + ':' + addr.port + '/api/hook');
    console.log(' Relay Target : ' + agent.config.relayUrl);
    console.log('====================================================');
  });

  process.on('SIGINT', function () {
    agent.close().then(function () { process.exit(0); });
  });
}

module.exports = {
  createLocalAgent: createLocalAgent,
  sanitizeMachineId: sanitizeMachineId
};
