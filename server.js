'use strict';

var http = require('http');
var path = require('path');

var riskLib = require('./lib/risk');
var sysinfo = require('./lib/sysinfo');
var httpUtils = require('./lib/http-utils');
var runner = require('./lib/runner');
var policy = require('./lib/policy');
var pcActions = require('./lib/pc-actions');

var VALID_MODES = runner.VALID_MODES;

/**
 * Creates a configured standalone Antigravity Deck HTTP/SSE server instance.
 * @param {object} [options]
 */
function createDeckServer(options) {
  var opts = options || {};
  var rootDir = opts.rootDir || __dirname;
  var publicDir = path.join(rootDir, 'public');
  var configPath = opts.configPath || path.join(rootDir, 'config.json');
  var config = opts.config || httpUtils.loadJsonFile(configPath);
  var handlePcAction = pcActions.createPcActionHandler(function () { return config; }, rootDir);

  var state = {
    mode: VALID_MODES[config.defaultMode] ? config.defaultMode : 'GUARD',
    pendingApprovals: new Map(),
    sessionAllowRules: Object.create(null),
    activityFeed: [],
    runs: new Map(),
    sseClients: new Set(),
    activeProcs: new Map(),
    latestStats: sysinfo.getSystemStats()
  };

  function pushActivity(entry) {
    var item = Object.assign({
      id: httpUtils.createId('evt'),
      ts: Date.now()
    }, entry);
    state.activityFeed.unshift(item);
    if (state.activityFeed.length > 80) {
      state.activityFeed.length = 80;
    }
    broadcast('activity', item);
    return item;
  }

  function broadcast(eventName, payload) {
    var dataStr = 'event: ' + eventName + '\ndata: ' + JSON.stringify(payload) + '\n\n';
    state.sseClients.forEach(function (clientRes) {
      try {
        clientRes.write(dataStr);
      } catch (e) {
        state.sseClients.delete(clientRes);
      }
    });
  }

  function serializePending() {
    var list = [];
    state.pendingApprovals.forEach(function (item) {
      list.push(item.publicView);
    });
    return list;
  }

  function serializeRuns() {
    var list = [];
    state.runs.forEach(function (run) {
      list.push({
        id: run.id,
        label: run.label,
        workspaceName: run.workspaceName,
        conversationId: run.conversationId || '',
        status: run.status,
        startedAt: run.startedAt,
        endedAt: run.endedAt,
        exitCode: run.exitCode,
        lines: run.lines.slice(-80)
      });
    });
    list.sort(function (a, b) { return b.startedAt - a.startedAt; });
    return list.slice(0, 12);
  }

  function getSnapshot() {
    return {
      mode: state.mode,
      pendingApprovals: serializePending(),
      sessionAllowRules: Object.keys(state.sessionAllowRules),
      activityFeed: state.activityFeed.slice(0, 40),
      runs: serializeRuns(),
      stats: state.latestStats,
      workspaces: config.workspaces || [],
      macros: config.macros || [],
      pinRequired: Boolean(config.pin)
    };
  }

  function resolveApproval(id, resolution) {
    var entry = state.pendingApprovals.get(id);
    if (!entry) return false;
    state.pendingApprovals.delete(id);
    if (entry.timer) clearTimeout(entry.timer);

    if (resolution.allowSession && resolution.decision === 'allow' && entry.publicView.risk !== 'HIGH') {
      state.sessionAllowRules[entry.publicView.ruleKey] = true;
    }

    pushActivity({
      kind: 'decision',
      decision: resolution.decision,
      title: entry.publicView.title,
      detail: entry.publicView.detail,
      risk: entry.publicView.risk,
      reason: resolution.reason || ''
    });

    broadcast('approval_resolved', {
      id: id,
      decision: resolution.decision,
      reason: resolution.reason || '',
      sessionAllowRules: Object.keys(state.sessionAllowRules)
    });

    entry.resolve({
      decision: resolution.decision,
      reason: resolution.reason || ''
    });
    return true;
  }

  function resolveAllPending(decision, reason) {
    var ids = Array.from(state.pendingApprovals.keys());
    for (var i = 0; i < ids.length; i++) {
      resolveApproval(ids[i], { decision: decision, reason: reason });
    }
  }

  function isPinValid(req, parsedUrl) {
    if (!config.pin) return true;
    var headerPin = req.headers['x-deck-pin'];
    var queryPin = parsedUrl.searchParams.get('pin');
    var candidate = String(headerPin || queryPin || '');
    return candidate === String(config.pin);
  }

  function handleHookRequest(req, res) {
    if (!opts.allowNonLoopbackHooks && !httpUtils.isLoopbackAddress(req.socket.remoteAddress)) {
      httpUtils.sendJson(res, 403, { error: 'Hook endpoint accepts loopback requests only' });
      return;
    }

    httpUtils.readJsonBody(req).then(function (payload) {
      var eventName = String(payload.hookEventName || 'PreToolUse');

      if (eventName !== 'PreToolUse') {
        pushActivity(policy.summarizeLifecycleEvent(payload));
        httpUtils.sendJson(res, 200, {});
        return;
      }

      var classified = riskLib.classifyToolCall(payload);
      var immediate = policy.evaluateImmediatePolicy(state.mode, state.sessionAllowRules, classified);
      if (immediate) {
        pushActivity({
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
        resolveApproval(approvalId, {
          decision: config.timeoutFallbackDecision || 'ask',
          reason: 'iPhone Deck approval timed out; falling back to local prompt.'
        });
      }, timeoutMs);

      req.on('close', function () {
        if (!resolved && state.pendingApprovals.has(approvalId)) {
          state.pendingApprovals.delete(approvalId);
          clearTimeout(entry.timer);
          resolved = true;
          broadcast('approval_resolved', { id: approvalId, decision: 'cancelled' });
        }
      });

      state.pendingApprovals.set(approvalId, entry);
      broadcast('approval_requested', publicView);
    }).catch(function (err) {
      httpUtils.sendJson(res, 400, { error: err.message });
    });
  }

  function startAgyRun(body) {
    var resolvedInput = runner.resolveRunInput(config, rootDir, body);
    if (resolvedInput.error) return resolvedInput;

    var runId = httpUtils.createId('run');
    var runRecord = {
      id: runId,
      label: resolvedInput.label,
      workspaceName: resolvedInput.workspaceName,
      conversationId: resolvedInput.conversationId || '',
      cwd: resolvedInput.cwd,
      status: 'running',
      startedAt: Date.now(),
      endedAt: null,
      exitCode: null,
      lines: ['> [' + resolvedInput.workspaceName + '] (' + resolvedInput.agyMode + ') ' + resolvedInput.promptText]
    };
    state.runs.set(runId, runRecord);
    if (state.runs.size > 20) {
      var oldestKey = state.runs.keys().next().value;
      if (oldestKey && !state.activeProcs.has(oldestKey)) {
        state.runs.delete(oldestKey);
      }
    }

    pushActivity({
      kind: 'run_started',
      title: 'Run: ' + resolvedInput.label,
      detail: resolvedInput.workspaceName + ' • ' + resolvedInput.agyMode,
      risk: 'LOW'
    });
    broadcast('run_updated', {
      id: runRecord.id,
      label: runRecord.label,
      workspaceName: runRecord.workspaceName,
      status: runRecord.status,
      startedAt: runRecord.startedAt,
      lines: runRecord.lines.slice(-40)
    });

    function appendLine(text) {
      if (!text) return;
      runRecord.lines.push(text);
      if (runRecord.lines.length > 150) {
        runRecord.lines = runRecord.lines.slice(-150);
      }
      broadcast('run_line', { id: runId, line: text });
    }

    var proc = runner.spawnAgyProcess({
      agyExecutable: config.agyExecutable || 'agy',
      promptText: resolvedInput.promptText,
      agyMode: resolvedInput.agyMode,
      conversationId: resolvedInput.conversationId,
      model: resolvedInput.model,
      effort: resolvedInput.effort,
      cwd: resolvedInput.cwd,
      spawnRunner: opts.spawnRunner,
      onLine: appendLine,
      onMeta: function (meta) {
        if (meta && meta.conversationId && !runRecord.conversationId) {
          runRecord.conversationId = meta.conversationId;
        }
      },
      onError: function () {
        state.activeProcs.delete(runId);
        runRecord.status = 'failed';
        runRecord.endedAt = Date.now();
        broadcast('run_updated', {
          id: runRecord.id,
          label: runRecord.label,
          workspaceName: runRecord.workspaceName,
          status: runRecord.status,
          startedAt: runRecord.startedAt,
          endedAt: runRecord.endedAt,
          exitCode: runRecord.exitCode,
          lines: runRecord.lines.slice(-40)
        });
      },
      onClose: function (code) {
        state.activeProcs.delete(runId);
        if (runRecord.status === 'running') {
          runRecord.status = code === 0 ? 'completed' : 'failed';
        }
        runRecord.exitCode = code;
        runRecord.endedAt = Date.now();
        pushActivity({
          kind: 'run_finished',
          title: (runRecord.status === 'completed' ? 'Done: ' : 'Ended: ') + runRecord.label,
          detail: 'exit=' + String(code),
          risk: code === 0 ? 'LOW' : 'MEDIUM'
        });
        broadcast('run_updated', {
          id: runRecord.id,
          label: runRecord.label,
          workspaceName: runRecord.workspaceName,
          status: runRecord.status,
          startedAt: runRecord.startedAt,
          endedAt: runRecord.endedAt,
          exitCode: runRecord.exitCode,
          lines: runRecord.lines.slice(-40)
        });
      }
    });

    if (!proc) {
      runRecord.status = 'failed';
      runRecord.endedAt = Date.now();
      broadcast('run_updated', runRecord);
      return { run: runRecord };
    }

    state.activeProcs.set(runId, proc);
    return { run: runRecord };
  }

  function cancelRun(runId) {
    var proc = state.activeProcs.get(runId);
    var runRecord = state.runs.get(runId);
    if (!runRecord) return false;
    runRecord.status = 'cancelled';
    runner.killProcessTree(proc);
    return true;
  }

  var server = http.createServer(function (req, res) {
    var parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    var pathname = parsedUrl.pathname || '/';
    var method = (req.method || 'GET').toUpperCase();

    if (pathname === '/api/health' && method === 'GET') {
      httpUtils.sendJson(res, 200, { ok: true, mode: state.mode, pinRequired: Boolean(config.pin) });
      return;
    }

    if (pathname === '/api/hook' && method === 'POST') {
      handleHookRequest(req, res);
      return;
    }

    if (pathname.indexOf('/api/') === 0) {
      if (pathname === '/api/auth/verify' && method === 'POST') {
        httpUtils.readJsonBody(req).then(function (body) {
          var ok = !config.pin || String(body.pin || '') === String(config.pin);
          httpUtils.sendJson(res, ok ? 200 : 401, { ok: ok });
        }).catch(function (err) {
          httpUtils.sendJson(res, 400, { error: err.message });
        });
        return;
      }

      if (!isPinValid(req, parsedUrl)) {
        httpUtils.sendJson(res, 401, { error: 'Invalid or missing Deck PIN' });
        return;
      }

      if (pathname === '/api/state' && method === 'GET') {
        state.latestStats = sysinfo.getSystemStats();
        httpUtils.sendJson(res, 200, getSnapshot());
        return;
      }

      if (pathname === '/api/events' && method === 'GET') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'Connection': 'keep-alive',
          'X-Accel-Buffering': 'no'
        });
        res.write('event: snapshot\ndata: ' + JSON.stringify(getSnapshot()) + '\n\n');
        state.sseClients.add(res);
        req.on('close', function () {
          state.sseClients.delete(res);
        });
        return;
      }

      if (pathname === '/api/mode' && method === 'POST') {
        httpUtils.readJsonBody(req).then(function (body) {
          var nextMode = String(body.mode || '').toUpperCase();
          if (!VALID_MODES[nextMode]) {
            httpUtils.sendJson(res, 400, { error: 'Invalid mode' });
            return;
          }
          state.mode = nextMode;
          if (nextMode === 'LOCKED') {
            resolveAllPending('deny', 'Blocked: Kill Switch activated from iPhone Deck.');
          } else if (nextMode === 'AUTO') {
            resolveAllPending('allow', 'Allowed: Switched to AUTO mode from iPhone Deck.');
          }
          pushActivity({
            kind: 'mode',
            title: 'Mode -> ' + nextMode,
            detail: nextMode === 'LOCKED' ? 'Kill Switch Active' : 'Policy updated',
            risk: nextMode === 'LOCKED' ? 'HIGH' : 'LOW'
          });
          broadcast('mode_changed', { mode: state.mode });
          httpUtils.sendJson(res, 200, { ok: true, mode: state.mode });
        }).catch(function (err) {
          httpUtils.sendJson(res, 400, { error: err.message });
        });
        return;
      }

      var decideMatch = pathname.match(/^\/api\/approvals\/([^/]+)\/decide$/);
      if (decideMatch && method === 'POST') {
        var approvalId = decideMatch[1];
        httpUtils.readJsonBody(req).then(function (body) {
          var decision = String(body.decision || '').toLowerCase();
          if (decision !== 'allow' && decision !== 'deny') {
            httpUtils.sendJson(res, 400, { error: 'decision must be allow or deny' });
            return;
          }
          var ok = resolveApproval(approvalId, {
            decision: decision,
            allowSession: Boolean(body.allowSession),
            reason: body.reason ? String(body.reason) : (decision === 'deny' ? 'Denied from iPhone Deck' : '')
          });
          if (!ok) {
            httpUtils.sendJson(res, 404, { error: 'Approval request not found or already resolved' });
            return;
          }
          httpUtils.sendJson(res, 200, { ok: true });
        }).catch(function (err) {
          httpUtils.sendJson(res, 400, { error: err.message });
        });
        return;
      }

      if (pathname === '/api/rules/clear' && method === 'POST') {
        state.sessionAllowRules = Object.create(null);
        broadcast('rules_cleared', { sessionAllowRules: [] });
        pushActivity({
          kind: 'rules',
          title: 'Cleared Session Rules',
          detail: 'All temporary allow rules reset',
          risk: 'LOW'
        });
        httpUtils.sendJson(res, 200, { ok: true, sessionAllowRules: [] });
        return;
      }

      if (pathname === '/api/run' && method === 'POST') {
        httpUtils.readJsonBody(req).then(function (body) {
          var result = startAgyRun(body);
          if (result.error) {
            httpUtils.sendJson(res, result.status || 400, { error: result.error });
            return;
          }
          httpUtils.sendJson(res, 200, { ok: true, run: result.run });
        }).catch(function (err) {
          httpUtils.sendJson(res, 400, { error: err.message });
        });
        return;
      }

      var cancelMatch = pathname.match(/^\/api\/runs\/([^/]+)\/cancel$/);
      if (cancelMatch && method === 'POST') {
        var ok = cancelRun(cancelMatch[1]);
        httpUtils.sendJson(res, ok ? 200 : 404, { ok: ok });
        return;
      }

      if (pathname === '/api/pc/action' && method === 'POST') {
        httpUtils.readJsonBody(req).then(function (body) {
          return handlePcAction(body.action, body.params).then(function (data) {
            httpUtils.sendJson(res, 200, { ok: true, data: data });
          });
        }).catch(function (err) {
          httpUtils.sendJson(res, 400, { error: err.message });
        });
        return;
      }

      httpUtils.sendJson(res, 404, { error: 'Unknown API endpoint' });
      return;
    }

    if (method === 'GET') {
      httpUtils.serveStaticFile(res, publicDir, pathname);
      return;
    }

    res.writeHead(405);
    res.end('Method Not Allowed');
  });

  var statsTimer = setInterval(function () {
    state.latestStats = sysinfo.getSystemStats();
    broadcast('stats', state.latestStats);
  }, opts.statsIntervalMs || 3000);
  if (statsTimer.unref) statsTimer.unref();

  var heartbeatTimer = setInterval(function () {
    state.sseClients.forEach(function (clientRes) {
      try {
        clientRes.write(': ping\n\n');
      } catch (e) {
        state.sseClients.delete(clientRes);
      }
    });
  }, opts.heartbeatIntervalMs || 15000);
  if (heartbeatTimer.unref) heartbeatTimer.unref();

  function close() {
    clearInterval(statsTimer);
    clearInterval(heartbeatTimer);
    resolveAllPending(config.timeoutFallbackDecision || 'ask', 'Deck server shutting down');
    state.activeProcs.forEach(function (proc, runId) {
      cancelRun(runId);
    });
    state.sseClients.forEach(function (clientRes) {
      try { clientRes.end(); } catch (e) {}
    });
    state.sseClients.clear();
    return new Promise(function (resolve) {
      server.close(function () { resolve(); });
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
    });
  }

  return {
    server: server,
    state: state,
    config: config,
    close: close
  };
}

if (require.main === module) {
  var deck = createDeckServer();
  var port = Number(process.env.PORT) || Number(deck.config.port) || 3847;
  var host = process.env.HOST || deck.config.host || '0.0.0.0';
  deck.server.listen(port, host, function () {
    var ips = sysinfo.getLocalIPv4List();
    console.log('====================================================');
    console.log(' Antigravity Command & Approval Deck Server READY');
    console.log('====================================================');
    console.log(' Local hook endpoint : http://127.0.0.1:' + port + '/api/hook');
    console.log(' Deck PIN            : ' + (deck.config.pin || '(disabled)'));
    console.log(' Default Mode        : ' + deck.state.mode);
    console.log('');
    console.log(' Open on iPhone 6 Safari:');
    for (var i = 0; i < ips.length; i++) {
      console.log('   -> http://' + ips[i].address + ':' + port + '  (' + ips[i].iface + ')');
    }
    console.log('   -> USB (iproxy): http://127.0.0.1:' + port);
    console.log('====================================================');
  });

  process.on('SIGINT', function () {
    deck.close().then(function () { process.exit(0); });
  });
}

module.exports = {
  createDeckServer: createDeckServer,
  formatAgyStreamLine: runner.formatAgyStreamLine
};
