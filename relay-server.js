'use strict';

var http = require('http');
var fs = require('fs');
var path = require('path');

var httpUtils = require('./lib/http-utils');
var runner = require('./lib/runner');
var policy = require('./lib/policy');

var VALID_MODES = runner.VALID_MODES;

function loadRelayConfig(configPath) {
  var fileCfg = {};
  if (configPath && fs.existsSync(configPath)) {
    fileCfg = httpUtils.loadJsonFile(configPath, {});
  }
  return Object.assign({
    port: 3847,
    host: '0.0.0.0',
    pin: '2026',
    relaySecret: '',
    defaultMode: 'GUARD',
    approvalTimeoutMs: 110000,
    agentOfflineTimeoutMs: 20000,
    stateFile: ''
  }, fileCfg);
}

/**
 * Creates the 24/7 Cloud Relay HTTP/SSE Server that bridges iPhone 6 Deck clients
 * with multiple Local Agents (e.g. Home PC and Company PC).
 * @param {object} [options]
 */
function createRelayServer(options) {
  var opts = options || {};
  var rootDir = opts.rootDir || __dirname;
  var publicDir = path.join(rootDir, 'public');
  var configPath = opts.configPath || path.join(rootDir, 'relay.config.json');
  var config = Object.assign({}, loadRelayConfig(configPath), opts.config || {});

  if (process.env.DECK_PIN !== undefined) config.pin = process.env.DECK_PIN;
  if (process.env.RELAY_SECRET !== undefined) config.relaySecret = process.env.RELAY_SECRET;
  if (process.env.RELAY_STATE_FILE !== undefined) config.stateFile = process.env.RELAY_STATE_FILE;

  var state = {
    machines: new Map(),
    pendingApprovals: new Map(),
    pendingRpc: new Map(),
    sseClients: new Set()
  };

  var persistTimer = null;

  function loadPersistedState() {
    if (!config.stateFile || !fs.existsSync(config.stateFile)) return;
    try {
      var saved = JSON.parse(fs.readFileSync(config.stateFile, 'utf8'));
      var savedMachines = Array.isArray(saved.machines) ? saved.machines : [];
      for (var i = 0; i < savedMachines.length; i++) {
        var m = savedMachines[i];
        if (!m || !m.id) continue;
        var rulesMap = Object.create(null);
        var rulesList = Array.isArray(m.sessionAllowRules) ? m.sessionAllowRules : [];
        for (var r = 0; r < rulesList.length; r++) {
          rulesMap[rulesList[r]] = true;
        }
        var runsMap = new Map();
        var savedRuns = Array.isArray(m.runs) ? m.runs : [];
        for (var k = 0; k < savedRuns.length; k++) {
          var runObj = savedRuns[k];
          if (runObj && runObj.id) {
            if (runObj.status === 'running') runObj.status = 'failed';
            runsMap.set(runObj.id, runObj);
          }
        }
        state.machines.set(m.id, {
          id: m.id,
          name: m.name || m.id,
          online: false,
          lastSeen: m.lastSeen || 0,
          mode: VALID_MODES[m.mode] ? m.mode : 'GUARD',
          sessionAllowRules: rulesMap,
          workspaces: Array.isArray(m.workspaces) ? m.workspaces : [],
          macros: Array.isArray(m.macros) ? m.macros : [],
          stats: m.stats || null,
          activityFeed: Array.isArray(m.activityFeed) ? m.activityFeed.slice(0, 80) : [],
          runs: runsMap,
          agentStream: null,
          pendingQueue: []
        });
      }
    } catch (e) {
      // Ignore corrupt persistence file on startup
    }
  }

  function flushPersist() {
    if (!config.stateFile) return;
    try {
      var dir = path.dirname(config.stateFile);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      var list = [];
      state.machines.forEach(function (m) {
        list.push({
          id: m.id,
          name: m.name,
          lastSeen: m.lastSeen,
          mode: m.mode,
          sessionAllowRules: Object.keys(m.sessionAllowRules),
          workspaces: m.workspaces,
          macros: m.macros,
          stats: m.stats,
          activityFeed: m.activityFeed.slice(0, 40),
          runs: serializeRuns(m)
        });
      });
      fs.writeFileSync(config.stateFile, JSON.stringify({ machines: list }, null, 2), 'utf8');
    } catch (e) {
      // Ignore persistence write failures
    }
  }

  function schedulePersist() {
    if (!config.stateFile) return;
    if (persistTimer) return;
    persistTimer = setTimeout(function () {
      persistTimer = null;
      flushPersist();
    }, 500);
  }

  loadPersistedState();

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

  function sendToAgent(machine, eventName, payload) {
    if (!machine) return false;
    var frame = 'event: ' + eventName + '\ndata: ' + JSON.stringify(payload) + '\n\n';
    if (machine.agentStream && !machine.agentStream.writableEnded) {
      try {
        machine.agentStream.write(frame);
        return true;
      } catch (e) {
        machine.agentStream = null;
      }
    }
    if (eventName === 'approval_decision' || eventName === 'mode_set' || eventName === 'rules_clear') {
      machine.pendingQueue.push({ eventName: eventName, payload: payload });
      if (machine.pendingQueue.length > 50) {
        machine.pendingQueue.shift();
      }
    }
    return false;
  }

  function flushAgentQueue(machine) {
    if (!machine || !machine.pendingQueue.length) return;
    var items = machine.pendingQueue.slice();
    machine.pendingQueue = [];
    for (var i = 0; i < items.length; i++) {
      sendToAgent(machine, items[i].eventName, items[i].payload);
    }
  }

  function serializeMachines() {
    var list = [];
    state.machines.forEach(function (m) {
      list.push({
        id: m.id,
        name: m.name,
        online: m.online,
        lastSeen: m.lastSeen,
        mode: m.mode,
        stats: m.stats
      });
    });
    list.sort(function (a, b) {
      if (a.online !== b.online) return a.online ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return list;
  }

  function serializeRuns(machine) {
    var list = [];
    machine.runs.forEach(function (run) {
      list.push({
        id: run.id,
        machineId: machine.id,
        label: run.label,
        workspaceName: run.workspaceName,
        conversationId: run.conversationId || '',
        status: run.status,
        startedAt: run.startedAt,
        endedAt: run.endedAt,
        exitCode: run.exitCode,
        lines: (run.lines || []).slice(-80)
      });
    });
    list.sort(function (a, b) { return b.startedAt - a.startedAt; });
    return list.slice(0, 12);
  }

  function callAgentRpc(machine, action, params, timeoutMs) {
    if (!machine) return Promise.reject(new Error('Chưa có PC nào kết nối Relay'));
    if (!machine.online) return Promise.reject(new Error('Máy "' + machine.name + '" đang offline'));
    var rpcId = httpUtils.createId('rpc');
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        if (state.pendingRpc.has(rpcId)) {
          state.pendingRpc.delete(rpcId);
          reject(new Error('PC Agent phản hồi quá lâu (timeout)'));
        }
      }, timeoutMs || 15000);

      state.pendingRpc.set(rpcId, {
        timer: timer,
        resolve: resolve,
        reject: reject
      });

      var delivered = sendToAgent(machine, 'rpc_request', {
        rpcId: rpcId,
        action: action,
        params: params || {}
      });
      if (!delivered) {
        clearTimeout(timer);
        state.pendingRpc.delete(rpcId);
        reject(new Error('Mất kết nối stream tới PC Agent'));
      }
    });
  }

  function serializePending() {
    var list = [];
    state.pendingApprovals.forEach(function (entry) {
      list.push(entry.publicView);
    });
    return list;
  }

  function pickMachine(requestedId) {
    if (requestedId && state.machines.has(requestedId)) {
      return state.machines.get(requestedId);
    }
    var list = serializeMachines();
    if (list.length > 0) {
      return state.machines.get(list[0].id);
    }
    return null;
  }

  function getSnapshot(requestedMachineId) {
    var machine = pickMachine(requestedMachineId);
    return {
      relayMode: true,
      machines: serializeMachines(),
      activeMachineId: machine ? machine.id : null,
      mode: machine ? machine.mode : (VALID_MODES[config.defaultMode] ? config.defaultMode : 'GUARD'),
      pendingApprovals: serializePending(),
      sessionAllowRules: machine ? Object.keys(machine.sessionAllowRules) : [],
      activityFeed: machine ? machine.activityFeed.slice(0, 40) : [],
      runs: machine ? serializeRuns(machine) : [],
      stats: machine ? machine.stats : null,
      workspaces: machine ? machine.workspaces : [],
      macros: machine ? machine.macros : [],
      pinRequired: Boolean(config.pin)
    };
  }

  function pushActivity(machine, entry) {
    if (!machine) return null;
    var item = Object.assign({
      id: httpUtils.createId('evt'),
      ts: Date.now(),
      machineId: machine.id
    }, entry);
    machine.activityFeed.unshift(item);
    if (machine.activityFeed.length > 80) {
      machine.activityFeed.length = 80;
    }
    broadcast('activity', item);
    schedulePersist();
    return item;
  }

  function getOrCreateMachine(machineId, payload) {
    var id = String(machineId || '').trim();
    if (!id) return null;
    var existing = state.machines.get(id);
    if (!existing) {
      var defMode = (payload && VALID_MODES[payload.defaultMode]) ? payload.defaultMode : (VALID_MODES[config.defaultMode] ? config.defaultMode : 'GUARD');
      existing = {
        id: id,
        name: String((payload && payload.machineName) || id),
        online: true,
        lastSeen: Date.now(),
        mode: defMode,
        sessionAllowRules: Object.create(null),
        workspaces: [],
        macros: [],
        stats: null,
        activityFeed: [],
        runs: new Map(),
        agentStream: null,
        pendingQueue: []
      };
      state.machines.set(id, existing);
    }
    return existing;
  }

  function resolveApproval(id, resolution) {
    var entry = state.pendingApprovals.get(id);
    if (!entry) return false;
    state.pendingApprovals.delete(id);
    if (entry.timer) clearTimeout(entry.timer);

    var machine = state.machines.get(entry.machineId);
    if (machine && resolution.allowSession && resolution.decision === 'allow' && entry.publicView.risk !== 'HIGH') {
      machine.sessionAllowRules[entry.publicView.ruleKey] = true;
    }

    var rulesList = machine ? Object.keys(machine.sessionAllowRules) : [];
    if (machine) {
      pushActivity(machine, {
        kind: 'decision',
        decision: resolution.decision,
        title: entry.publicView.title,
        detail: entry.publicView.detail,
        risk: entry.publicView.risk,
        reason: resolution.reason || ''
      });
      sendToAgent(machine, 'approval_decision', {
        id: id,
        decision: resolution.decision,
        allowSession: Boolean(resolution.allowSession),
        reason: resolution.reason || '',
        sessionAllowRules: rulesList
      });
    }

    broadcast('approval_resolved', {
      id: id,
      machineId: entry.machineId,
      decision: resolution.decision,
      reason: resolution.reason || '',
      sessionAllowRules: rulesList
    });
    schedulePersist();
    return true;
  }

  function resolvePendingForMachine(machineId, decision, reason) {
    var ids = [];
    state.pendingApprovals.forEach(function (entry, id) {
      if (entry.machineId === machineId) ids.push(id);
    });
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

  function isAgentAuthorized(req, parsedUrl) {
    if (!config.relaySecret) return true;
    var headerSecret = req.headers['x-relay-secret'];
    var querySecret = parsedUrl.searchParams.get('secret');
    var candidate = String(headerSecret || querySecret || '');
    return candidate === String(config.relaySecret);
  }

  function handleAgentRoutes(req, res, pathname, parsedUrl, method) {
    if (!isAgentAuthorized(req, parsedUrl)) {
      httpUtils.sendJson(res, 401, { error: 'Invalid or missing relay secret' });
      return true;
    }

    if (pathname === '/api/agent/stream' && method === 'GET') {
      var streamMachineId = String(parsedUrl.searchParams.get('machineId') || '').trim();
      if (!streamMachineId) {
        httpUtils.sendJson(res, 400, { error: 'machineId is required' });
        return true;
      }
      var machine = getOrCreateMachine(streamMachineId, {
        machineName: parsedUrl.searchParams.get('machineName') || streamMachineId
      });
      if (machine.agentStream && machine.agentStream !== res) {
        try { machine.agentStream.end(); } catch (e) {}
      }
      machine.agentStream = res;
      machine.online = true;
      machine.lastSeen = Date.now();

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
      res.write('event: sync\ndata: ' + JSON.stringify({
        mode: machine.mode,
        sessionAllowRules: Object.keys(machine.sessionAllowRules)
      }) + '\n\n');
      flushAgentQueue(machine);
      broadcast('machines_updated', { machines: serializeMachines() });

      req.on('close', function () {
        if (machine.agentStream === res) {
          machine.agentStream = null;
          machine.online = false;
          broadcast('machines_updated', { machines: serializeMachines() });
        }
      });
      return true;
    }

    if (pathname === '/api/agent/register' && method === 'POST') {
      httpUtils.readJsonBody(req, 512 * 1024).then(function (body) {
        var machine = getOrCreateMachine(body.machineId, body);
        if (!machine) {
          httpUtils.sendJson(res, 400, { error: 'machineId is required' });
          return;
        }
        if (body.machineName) machine.name = String(body.machineName);
        if (Array.isArray(body.workspaces)) machine.workspaces = body.workspaces;
        if (Array.isArray(body.macros)) machine.macros = body.macros;
        if (body.stats) machine.stats = body.stats;
        machine.online = true;
        machine.lastSeen = Date.now();

        // Clear any orphaned pending approvals from a previous agent crash/restart
        var activeIds = Object.create(null);
        if (Array.isArray(body.pendingApprovalIds)) {
          for (var i = 0; i < body.pendingApprovalIds.length; i++) {
            activeIds[String(body.pendingApprovalIds[i])] = true;
          }
        }
        state.pendingApprovals.forEach(function (entry, aprId) {
          if (entry.machineId === machine.id && !activeIds[aprId]) {
            state.pendingApprovals.delete(aprId);
            if (entry.timer) clearTimeout(entry.timer);
            broadcast('approval_resolved', { id: aprId, machineId: machine.id, decision: 'cancelled' });
          }
        });

        broadcast('machines_updated', { machines: serializeMachines() });
        schedulePersist();
        httpUtils.sendJson(res, 200, {
          ok: true,
          mode: machine.mode,
          sessionAllowRules: Object.keys(machine.sessionAllowRules)
        });
      }).catch(function (err) {
        httpUtils.sendJson(res, 400, { error: err.message });
      });
      return true;
    }

    if (pathname === '/api/agent/heartbeat' && method === 'POST') {
      httpUtils.readJsonBody(req).then(function (body) {
        var machine = getOrCreateMachine(body.machineId, body);
        if (!machine) {
          httpUtils.sendJson(res, 400, { error: 'machineId is required' });
          return;
        }
        var wasOnline = machine.online;
        machine.online = true;
        machine.lastSeen = Date.now();
        if (body.stats) {
          machine.stats = body.stats;
          broadcast('stats', Object.assign({ machineId: machine.id }, body.stats));
        }
        if (Array.isArray(body.workspaces)) machine.workspaces = body.workspaces;
        if (Array.isArray(body.macros)) machine.macros = body.macros;
        if (!wasOnline) {
          broadcast('machines_updated', { machines: serializeMachines() });
        }
        httpUtils.sendJson(res, 200, { ok: true, mode: machine.mode });
      }).catch(function (err) {
        httpUtils.sendJson(res, 400, { error: err.message });
      });
      return true;
    }

    if (pathname === '/api/agent/activity' && method === 'POST') {
      httpUtils.readJsonBody(req).then(function (body) {
        var machine = state.machines.get(String(body.machineId || ''));
        if (!machine) {
          httpUtils.sendJson(res, 404, { error: 'Unknown machine' });
          return;
        }
        machine.lastSeen = Date.now();
        if (body.entry && typeof body.entry === 'object') {
          pushActivity(machine, body.entry);
        }
        httpUtils.sendJson(res, 200, { ok: true });
      }).catch(function (err) {
        httpUtils.sendJson(res, 400, { error: err.message });
      });
      return true;
    }

    if (pathname === '/api/agent/approval' && method === 'POST') {
      httpUtils.readJsonBody(req).then(function (body) {
        var machine = getOrCreateMachine(body.machineId, body);
        var apr = body.approval;
        if (!machine || !apr || !apr.id) {
          httpUtils.sendJson(res, 400, { error: 'machineId and approval are required' });
          return;
        }
        machine.lastSeen = Date.now();

        var immediate = policy.evaluateImmediatePolicy(machine.mode, machine.sessionAllowRules, apr);
        if (immediate) {
          pushActivity(machine, {
            kind: 'decision',
            decision: immediate.decision,
            title: apr.title,
            detail: apr.detail,
            risk: apr.risk,
            reason: immediate.activityReason
          });
          httpUtils.sendJson(res, 200, {
            immediateDecision: {
              decision: immediate.decision,
              reason: immediate.reason || ''
            }
          });
          return;
        }

        var timeoutMs = Number(apr.timeoutMs) || Number(config.approvalTimeoutMs) || 110000;
        var now = Date.now();
        var publicView = Object.assign({}, apr, {
          machineId: machine.id,
          machineName: machine.name,
          createdAt: apr.createdAt || now,
          expiresAt: apr.expiresAt || (now + timeoutMs),
          timeoutMs: timeoutMs
        });

        var entry = {
          id: publicView.id,
          machineId: machine.id,
          machineName: machine.name,
          publicView: publicView,
          timer: setTimeout(function () {
            resolveApproval(publicView.id, {
              decision: config.timeoutFallbackDecision || 'ask',
              reason: 'iPhone Deck approval timed out; falling back to local prompt.'
            });
          }, timeoutMs + 2000)
        };

        state.pendingApprovals.set(publicView.id, entry);
        broadcast('approval_requested', publicView);
        httpUtils.sendJson(res, 200, { queued: true, id: publicView.id });
      }).catch(function (err) {
        httpUtils.sendJson(res, 400, { error: err.message });
      });
      return true;
    }

    if (pathname === '/api/agent/approval-cancelled' && method === 'POST') {
      httpUtils.readJsonBody(req).then(function (body) {
        var aprId = String(body.id || '');
        var entry = state.pendingApprovals.get(aprId);
        if (entry) {
          state.pendingApprovals.delete(aprId);
          if (entry.timer) clearTimeout(entry.timer);
          broadcast('approval_resolved', {
            id: aprId,
            machineId: entry.machineId,
            decision: 'cancelled'
          });
        }
        httpUtils.sendJson(res, 200, { ok: true });
      }).catch(function (err) {
        httpUtils.sendJson(res, 400, { error: err.message });
      });
      return true;
    }

    if (pathname === '/api/agent/run-event' && method === 'POST') {
      httpUtils.readJsonBody(req, 512 * 1024).then(function (body) {
        var machine = state.machines.get(String(body.machineId || ''));
        if (!machine) {
          httpUtils.sendJson(res, 404, { error: 'Unknown machine' });
          return;
        }
        machine.lastSeen = Date.now();

        if (body.eventType === 'run_updated' && body.run && body.run.id) {
          var run = Object.assign({ machineId: machine.id }, body.run);
          var existing = machine.runs.get(run.id);
          if (existing && Array.isArray(existing.lines) && (!run.lines || run.lines.length < existing.lines.length)) {
            run.lines = existing.lines.slice(-80);
          }
          machine.runs.set(run.id, run);
          if (machine.runs.size > 20) {
            var oldestKey = machine.runs.keys().next().value;
            if (oldestKey) machine.runs.delete(oldestKey);
          }
          broadcast('run_updated', run);
          schedulePersist();
        } else if (body.eventType === 'run_line' && body.id && body.line) {
          var targetRun = machine.runs.get(body.id);
          if (targetRun) {
            targetRun.lines = targetRun.lines || [];
            targetRun.lines.push(body.line);
            if (targetRun.lines.length > 150) {
              targetRun.lines = targetRun.lines.slice(-150);
            }
          }
          broadcast('run_line', {
            id: body.id,
            machineId: machine.id,
            line: body.line
          });
        }

        if (body.activity && typeof body.activity === 'object') {
          pushActivity(machine, body.activity);
        }
        httpUtils.sendJson(res, 200, { ok: true });
      }).catch(function (err) {
        httpUtils.sendJson(res, 400, { error: err.message });
      });
      return true;
    }

    if (pathname === '/api/agent/rpc-response' && method === 'POST') {
      httpUtils.readJsonBody(req, 8 * 1024 * 1024).then(function (body) {
        var entry = state.pendingRpc.get(String(body.rpcId || ''));
        if (entry) {
          state.pendingRpc.delete(body.rpcId);
          clearTimeout(entry.timer);
          if (body.ok) {
            entry.resolve(body.data);
          } else {
            entry.reject(new Error(body.error || 'PC action failed'));
          }
        }
        httpUtils.sendJson(res, 200, { ok: true });
      }).catch(function (err) {
        httpUtils.sendJson(res, 400, { error: err.message });
      });
      return true;
    }

    return false;
  }

  var server = http.createServer(function (req, res) {
    var parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    var pathname = parsedUrl.pathname || '/';
    var method = (req.method || 'GET').toUpperCase();

    if (pathname === '/api/health' && method === 'GET') {
      httpUtils.sendJson(res, 200, {
        ok: true,
        relayMode: true,
        machinesCount: state.machines.size,
        pinRequired: Boolean(config.pin)
      });
      return;
    }

    if (pathname.indexOf('/api/agent/') === 0) {
      if (!handleAgentRoutes(req, res, pathname, parsedUrl, method)) {
        httpUtils.sendJson(res, 404, { error: 'Unknown agent endpoint' });
      }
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
        var reqMachineId = parsedUrl.searchParams.get('machineId');
        httpUtils.sendJson(res, 200, getSnapshot(reqMachineId));
        return;
      }

      if (pathname === '/api/events' && method === 'GET') {
        var sseMachineId = parsedUrl.searchParams.get('machineId');
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'Connection': 'keep-alive',
          'X-Accel-Buffering': 'no'
        });
        res.write('event: snapshot\ndata: ' + JSON.stringify(getSnapshot(sseMachineId)) + '\n\n');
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
          var machine = pickMachine(body.machineId);
          if (!machine) {
            httpUtils.sendJson(res, 404, { error: 'No PC connected yet' });
            return;
          }
          machine.mode = nextMode;
          if (nextMode === 'LOCKED') {
            resolvePendingForMachine(machine.id, 'deny', 'Blocked: Kill Switch activated from iPhone Deck.');
          } else if (nextMode === 'AUTO') {
            resolvePendingForMachine(machine.id, 'allow', 'Allowed: Switched to AUTO mode from iPhone Deck.');
          }
          pushActivity(machine, {
            kind: 'mode',
            title: 'Mode -> ' + nextMode,
            detail: nextMode === 'LOCKED' ? 'Kill Switch Active' : 'Policy updated',
            risk: nextMode === 'LOCKED' ? 'HIGH' : 'LOW'
          });
          sendToAgent(machine, 'mode_set', { mode: nextMode });
          broadcast('mode_changed', { machineId: machine.id, mode: machine.mode });
          broadcast('machines_updated', { machines: serializeMachines() });
          schedulePersist();
          httpUtils.sendJson(res, 200, { ok: true, machineId: machine.id, mode: machine.mode });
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
        httpUtils.readJsonBody(req).then(function (body) {
          var machine = pickMachine(body.machineId);
          if (!machine) {
            httpUtils.sendJson(res, 404, { error: 'No PC connected yet' });
            return;
          }
          machine.sessionAllowRules = Object.create(null);
          sendToAgent(machine, 'rules_clear', {});
          broadcast('rules_cleared', { machineId: machine.id, sessionAllowRules: [] });
          pushActivity(machine, {
            kind: 'rules',
            title: 'Cleared Session Rules',
            detail: 'All temporary allow rules reset',
            risk: 'LOW'
          });
          schedulePersist();
          httpUtils.sendJson(res, 200, { ok: true, machineId: machine.id, sessionAllowRules: [] });
        }).catch(function (err) {
          httpUtils.sendJson(res, 400, { error: err.message });
        });
        return;
      }

      if (pathname === '/api/run' && method === 'POST') {
        httpUtils.readJsonBody(req).then(function (body) {
          var machine = pickMachine(body.machineId);
          if (!machine) {
            httpUtils.sendJson(res, 404, { error: 'Chưa có PC nào kết nối với Relay' });
            return;
          }
          if (!machine.online) {
            httpUtils.sendJson(res, 409, { error: 'Máy "' + machine.name + '" đang offline' });
            return;
          }
          var resolvedInput = runner.resolveRunInput({
            workspaces: machine.workspaces,
            macros: machine.macros
          }, '.', body);
          if (resolvedInput.error) {
            httpUtils.sendJson(res, resolvedInput.status || 400, { error: resolvedInput.error });
            return;
          }

          var runId = httpUtils.createId('run');
          var runRecord = {
            id: runId,
            machineId: machine.id,
            label: resolvedInput.label,
            workspaceName: resolvedInput.workspaceName,
            conversationId: resolvedInput.conversationId || '',
            status: 'running',
            startedAt: Date.now(),
            endedAt: null,
            exitCode: null,
            lines: ['> [' + machine.name + ' / ' + resolvedInput.workspaceName + '] (' + resolvedInput.agyMode + ') ' + resolvedInput.promptText]
          };
          machine.runs.set(runId, runRecord);
          if (machine.runs.size > 20) {
            var oldestKey = machine.runs.keys().next().value;
            if (oldestKey) machine.runs.delete(oldestKey);
          }

          pushActivity(machine, {
            kind: 'run_started',
            title: 'Run: ' + resolvedInput.label,
            detail: resolvedInput.workspaceName + ' • ' + resolvedInput.agyMode,
            risk: 'LOW'
          });
          broadcast('run_updated', runRecord);

          var delivered = sendToAgent(machine, 'run_start', {
            runId: runId,
            workspaceId: body.workspaceId || '',
            macroId: body.macroId || '',
            prompt: resolvedInput.promptText,
            label: resolvedInput.label,
            workspaceName: resolvedInput.workspaceName,
            mode: resolvedInput.agyMode,
            conversationId: resolvedInput.conversationId || '',
            model: resolvedInput.model || '',
            effort: resolvedInput.effort || ''
          });
          if (!delivered) {
            runRecord.status = 'failed';
            runRecord.endedAt = Date.now();
            runRecord.lines.push('[relay error] Mất kết nối tới PC Agent');
            broadcast('run_updated', runRecord);
            httpUtils.sendJson(res, 502, { error: 'Mất kết nối stream tới PC Agent' });
            return;
          }

          schedulePersist();
          httpUtils.sendJson(res, 200, { ok: true, run: runRecord });
        }).catch(function (err) {
          httpUtils.sendJson(res, 400, { error: err.message });
        });
        return;
      }

      var cancelMatch = pathname.match(/^\/api\/runs\/([^/]+)\/cancel$/);
      if (cancelMatch && method === 'POST') {
        var targetRunId = cancelMatch[1];
        httpUtils.readJsonBody(req).then(function (body) {
          var targetMachine = null;
          var targetRun = null;
          if (body && body.machineId && state.machines.has(body.machineId)) {
            var candidate = state.machines.get(body.machineId);
            if (candidate.runs.has(targetRunId)) {
              targetMachine = candidate;
              targetRun = candidate.runs.get(targetRunId);
            }
          } else {
            state.machines.forEach(function (m) {
              if (!targetRun && m.runs.has(targetRunId)) {
                targetMachine = m;
                targetRun = m.runs.get(targetRunId);
              }
            });
          }
          if (!targetMachine || !targetRun) {
            httpUtils.sendJson(res, 404, { error: 'Run not found' });
            return;
          }
          targetRun.status = 'cancelled';
          sendToAgent(targetMachine, 'run_cancel', { runId: targetRunId });
          broadcast('run_updated', targetRun);
          httpUtils.sendJson(res, 200, { ok: true });
        }).catch(function (err) {
          httpUtils.sendJson(res, 400, { error: err.message });
        });
        return;
      }

      if (pathname === '/api/pc/action' && method === 'POST') {
        httpUtils.readJsonBody(req).then(function (body) {
          var machine = pickMachine(body.machineId);
          return callAgentRpc(machine, body.action, body.params, 15000).then(function (data) {
            httpUtils.sendJson(res, 200, { ok: true, data: data });
          });
        }).catch(function (err) {
          httpUtils.sendJson(res, 502, { error: err.message });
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

  var offlineTimer = setInterval(function () {
    var now = Date.now();
    var timeoutMs = Number(config.agentOfflineTimeoutMs) || 20000;
    var changed = false;
    state.machines.forEach(function (m) {
      if (m.online && !m.agentStream && (now - m.lastSeen) > timeoutMs) {
        m.online = false;
        changed = true;
      }
    });
    if (changed) {
      broadcast('machines_updated', { machines: serializeMachines() });
    }
  }, opts.offlineCheckMs || 5000);

  if (offlineTimer.unref) offlineTimer.unref();

  var heartbeatTimer = setInterval(function () {
    state.sseClients.forEach(function (clientRes) {
      try {
        clientRes.write(': ping\n\n');
      } catch (e) {
        state.sseClients.delete(clientRes);
      }
    });
    state.machines.forEach(function (m) {
      if (m.agentStream && !m.agentStream.writableEnded) {
        try {
          m.agentStream.write(': ping\n\n');
        } catch (e2) {
          m.agentStream = null;
        }
      }
    });
  }, opts.heartbeatIntervalMs || 15000);
  if (heartbeatTimer.unref) heartbeatTimer.unref();

  function close() {
    clearInterval(offlineTimer);
    clearInterval(heartbeatTimer);
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
      flushPersist();
    }
    state.pendingApprovals.forEach(function (entry) {
      if (entry.timer) clearTimeout(entry.timer);
    });
    state.pendingApprovals.clear();
    state.pendingRpc.forEach(function (entry) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.reject(new Error('Relay server shutting down'));
    });
    state.pendingRpc.clear();
    state.sseClients.forEach(function (clientRes) {
      try { clientRes.end(); } catch (e) {}
    });
    state.sseClients.clear();
    state.machines.forEach(function (m) {
      if (m.agentStream) {
        try { m.agentStream.end(); } catch (e2) {}
        m.agentStream = null;
      }
    });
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
  var relay = createRelayServer();
  var port = Number(process.env.PORT) || Number(relay.config.port) || 3847;
  var host = process.env.HOST || relay.config.host || '0.0.0.0';
  relay.server.listen(port, host, function () {
    console.log('====================================================');
    console.log(' Antigravity Deck 24/7 Cloud Relay Server READY');
    console.log('====================================================');
    console.log(' Listening on   : http://' + host + ':' + port);
    console.log(' Deck PIN       : ' + (relay.config.pin || '(disabled)'));
    console.log(' Relay Secret   : ' + (relay.config.relaySecret ? '(configured)' : '(open / disabled)'));
    console.log('====================================================');
  });

  process.on('SIGINT', function () {
    relay.close().then(function () { process.exit(0); });
  });
}

module.exports = {
  createRelayServer: createRelayServer
};
