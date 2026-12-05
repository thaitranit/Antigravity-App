'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var http = require('http');
var fs = require('fs');
var os = require('os');
var path = require('path');
var EventEmitter = require('events').EventEmitter;
var childProcess = require('child_process');

var relayLib = require('../relay-server');
var agentLib = require('../agent');

function httpRequestJson(port, method, reqPath, body, headers) {
  return new Promise(function (resolve, reject) {
    var bodyStr = body !== undefined && body !== null ? JSON.stringify(body) : null;
    var reqHeaders = Object.assign({}, headers || {});
    if (bodyStr !== null) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(bodyStr);
    }
    var req = http.request({
      hostname: '127.0.0.1',
      port: port,
      path: reqPath,
      method: method,
      headers: reqHeaders
    }, function (res) {
      var chunks = [];
      res.on('data', function (c) { chunks.push(c); });
      res.on('end', function () {
        var text = Buffer.concat(chunks).toString('utf8');
        var json = null;
        try { json = JSON.parse(text); } catch (e) {}
        resolve({ status: res.statusCode, text: text, json: json });
      });
    });
    req.on('error', reject);
    if (bodyStr !== null) req.write(bodyStr);
    req.end();
  });
}

function waitUntil(fn, timeoutMs) {
  var deadline = Date.now() + (timeoutMs || 2000);
  return new Promise(function (resolve, reject) {
    function check() {
      Promise.resolve(fn()).then(function (val) {
        if (val) {
          resolve(val);
          return;
        }
        if (Date.now() > deadline) {
          reject(new Error('Condition timed out'));
          return;
        }
        setTimeout(check, 25);
      }).catch(reject);
    }
    check();
  });
}

test('cloud relay bridges multiple PC agents, isolates modes/rules, and runs remote macros', async function () {
  var tmpStateFile = path.join(os.tmpdir(), 'agy-relay-test-' + Date.now() + '.json');

  var relay = relayLib.createRelayServer({
    config: {
      port: 0,
      host: '127.0.0.1',
      pin: '2026',
      relaySecret: 'test-secret',
      approvalTimeoutMs: 5000,
      stateFile: tmpStateFile
    },
    heartbeatIntervalMs: 60000,
    offlineCheckMs: 60000
  });

  await new Promise(function (resolve) { relay.server.listen(0, '127.0.0.1', resolve); });
  var relayPort = relay.server.address().port;
  var relayUrl = 'http://127.0.0.1:' + relayPort;
  var authHeader = { 'x-deck-pin': '2026' };

  var fakeProc = new EventEmitter();
  fakeProc.stdout = new EventEmitter();
  fakeProc.stderr = new EventEmitter();
  fakeProc.pid = 888888;

  var homeAgent = agentLib.createLocalAgent({
    config: {
      localHookPort: 0,
      localHookHost: '127.0.0.1',
      relayUrl: relayUrl,
      relaySecret: 'test-secret',
      machineId: 'pc-nha',
      machineName: 'PC Nhà',
      heartbeatIntervalMs: 60000,
      workspaces: [{ id: 'ws-home', name: 'Home Repo', path: path.resolve(__dirname, '..') }],
      macros: [{ id: 'm-home', label: 'Home Check', mode: 'plan', prompt: 'Check home repo' }]
    }
  });

  var workAgent = agentLib.createLocalAgent({
    config: {
      localHookPort: 0,
      localHookHost: '127.0.0.1',
      relayUrl: relayUrl,
      relaySecret: 'test-secret',
      machineId: 'pc-cong-ty',
      machineName: 'PC Công Ty',
      heartbeatIntervalMs: 60000,
      workspaces: [{ id: 'ws-work', name: 'Work App', path: path.resolve(__dirname, '..') }],
      macros: [{ id: 'm-work', label: 'Work Build', mode: 'accept-edits', prompt: 'Run work build' }]
    },
    spawnRunner: function () { return fakeProc; }
  });

  var homeAddr = await homeAgent.start();
  var workAddr = await workAgent.start();

  try {
    // Wait until both agents have active SSE streams
    await waitUntil(function () {
      return homeAgent.state.relayConnected && workAgent.state.relayConnected;
    });

    var stateHome = await httpRequestJson(relayPort, 'GET', '/api/state?machineId=pc-nha', null, authHeader);
    assert.equal(stateHome.status, 200);
    assert.equal(stateHome.json.relayMode, true);
    assert.equal(stateHome.json.machines.length, 2);
    assert.equal(stateHome.json.workspaces[0].name, 'Home Repo');

    var stateWork = await httpRequestJson(relayPort, 'GET', '/api/state?machineId=pc-cong-ty', null, authHeader);
    assert.equal(stateWork.status, 200);
    assert.equal(stateWork.json.workspaces[0].name, 'Work App');

    // 1. E2E PreToolUse through deck_hook.js -> homeAgent -> Relay -> iPhone decide -> homeAgent -> deck_hook.js
    var hookScript = path.resolve(__dirname, '..', 'plugin', 'antigravity-deck-plugin', 'hooks', 'deck_hook.js');
    var hookPromise = new Promise(function (resolve, reject) {
      var child = childProcess.spawn(process.execPath, [hookScript], {
        env: Object.assign({}, process.env, {
          ANTIGRAVITY_DECK_URL: 'http://127.0.0.1:' + homeAddr.port + '/api/hook'
        }),
        stdio: ['pipe', 'pipe', 'pipe']
      });
      var stdout = '';
      child.stdout.on('data', function (d) { stdout += d.toString('utf8'); });
      child.on('error', reject);
      child.on('close', function (code) { resolve({ code: code, stdout: stdout }); });
      child.stdin.end(JSON.stringify({
        hookEventName: 'PreToolUse',
        cwd: 'C:\\HomeRepo',
        toolCall: { name: 'run_command', args: { CommandLine: 'npm test' } }
      }));
    });

    var apr = await waitUntil(async function () {
      var res = await httpRequestJson(relayPort, 'GET', '/api/state?machineId=pc-nha', null, authHeader);
      return res.json.pendingApprovals.length > 0 ? res.json.pendingApprovals[0] : null;
    });
    assert.equal(apr.machineId, 'pc-nha');
    assert.equal(apr.machineName, 'PC Nhà');

    var decideRes = await httpRequestJson(relayPort, 'POST', '/api/approvals/' + apr.id + '/decide', {
      decision: 'allow',
      allowSession: true
    }, authHeader);
    assert.equal(decideRes.status, 200);

    var hookDone = await hookPromise;
    assert.equal(hookDone.code, 0);
    assert.equal(JSON.parse(hookDone.stdout).decision, 'allow');

    // Session rule applies on pc-nha, NOT on pc-cong-ty
    var homeNpm = await httpRequestJson(homeAddr.port, 'POST', '/api/hook', {
      hookEventName: 'PreToolUse',
      toolCall: { name: 'run_command', args: { CommandLine: 'npm run build' } }
    });
    assert.equal(homeNpm.json.decision, 'allow');

    var workNpmPromise = httpRequestJson(workAddr.port, 'POST', '/api/hook', {
      hookEventName: 'PreToolUse',
      toolCall: { name: 'run_command', args: { CommandLine: 'npm run build' } }
    });
    var workApr = await waitUntil(async function () {
      var res = await httpRequestJson(relayPort, 'GET', '/api/state?machineId=pc-cong-ty', null, authHeader);
      return res.json.pendingApprovals.length > 0 ? res.json.pendingApprovals[0] : null;
    });
    assert.equal(workApr.machineId, 'pc-cong-ty');

    // 2. Kill switch LOCKED on pc-nha does not lock pc-cong-ty
    await httpRequestJson(relayPort, 'POST', '/api/mode', { machineId: 'pc-nha', mode: 'LOCKED' }, authHeader);
    await waitUntil(function () { return homeAgent.state.mode === 'LOCKED'; });
    assert.equal(workAgent.state.mode, 'GUARD');

    await httpRequestJson(relayPort, 'POST', '/api/approvals/' + workApr.id + '/decide', { decision: 'allow' }, authHeader);
    var workNpmRes = await workNpmPromise;
    assert.equal(workNpmRes.json.decision, 'allow');

    // 3. Remote macro run on pc-cong-ty streams output back to Relay
    var runRes = await httpRequestJson(relayPort, 'POST', '/api/run', {
      machineId: 'pc-cong-ty',
      macroId: 'm-work',
      workspaceId: 'ws-work'
    }, authHeader);
    assert.equal(runRes.status, 200);
    assert.equal(runRes.json.run.status, 'running');

    await new Promise(function (r) { setTimeout(r, 60); });
    fakeProc.stdout.emit('data', Buffer.from('{"event":"init","conversation_id":"conv-xyz-1","init":{"cwd":"."}}\n'));
    fakeProc.stdout.emit('data', Buffer.from('{"text":"Building Work App..."}\n'));
    fakeProc.emit('close', 0);

    var finalWorkState = await waitUntil(async function () {
      var res = await httpRequestJson(relayPort, 'GET', '/api/state?machineId=pc-cong-ty', null, authHeader);
      var r = res.json.runs[0];
      return (r && r.status === 'completed') ? r : null;
    });
    assert.equal(finalWorkState.conversationId, 'conv-xyz-1');
    assert.ok(finalWorkState.lines.some(function (l) { return l.indexOf('Building Work App...') >= 0; }));

    // 3b. E2E Relay RPC action (git.status on pc-cong-ty)
    var rpcRes = await httpRequestJson(relayPort, 'POST', '/api/pc/action', {
      machineId: 'pc-cong-ty',
      action: 'git.status',
      params: { workspaceId: 'ws-work' }
    }, authHeader);
    assert.equal(rpcRes.status, 200);
    assert.equal(rpcRes.json.ok, true);
    assert.equal(typeof rpcRes.json.data.isGit, 'boolean');

    // 4. Offline machine rejects remote /api/run cleanly with 409
    await workAgent.close();
    await waitUntil(async function () {
      var res = await httpRequestJson(relayPort, 'GET', '/api/state?machineId=pc-cong-ty', null, authHeader);
      var m = res.json.machines.find(function (x) { return x.id === 'pc-cong-ty'; });
      return m && !m.online;
    });
    var offlineRun = await httpRequestJson(relayPort, 'POST', '/api/run', {
      machineId: 'pc-cong-ty',
      prompt: 'test offline'
    }, authHeader);
    assert.equal(offlineRun.status, 409);
  } finally {
    await homeAgent.close();
    await workAgent.close().catch(function () {});
    await relay.close();
  }

  // 5. Verify persisted state reloads on new relay instance
  var reloadedRelay = relayLib.createRelayServer({
    config: {
      port: 0,
      host: '127.0.0.1',
      pin: '2026',
      stateFile: tmpStateFile
    },
    heartbeatIntervalMs: 60000,
    offlineCheckMs: 60000
  });
  try {
    assert.equal(reloadedRelay.state.machines.has('pc-nha'), true);
    assert.equal(reloadedRelay.state.machines.get('pc-nha').mode, 'LOCKED');
    assert.equal(reloadedRelay.state.machines.has('pc-cong-ty'), true);
  } finally {
    await reloadedRelay.close();
    try { fs.unlinkSync(tmpStateFile); } catch (e) {}
  }
});

test('local agent falls back immediately to ask when relay is unreachable', async function () {
  var agent = agentLib.createLocalAgent({
    config: {
      localHookPort: 0,
      localHookHost: '127.0.0.1',
      relayUrl: 'http://127.0.0.1:59998',
      machineId: 'pc-offline-test',
      machineName: 'PC Offline Test',
      heartbeatIntervalMs: 60000
    }
  });
  var addr = await agent.start();
  try {
    var start = Date.now();
    var res = await httpRequestJson(addr.port, 'POST', '/api/hook', {
      hookEventName: 'PreToolUse',
      toolCall: { name: 'run_command', args: { CommandLine: 'git status' } }
    });
    var elapsed = Date.now() - start;
    assert.equal(res.status, 200);
    assert.equal(res.json.decision, 'ask');
    assert.ok(elapsed < 3500, 'Expected fast fallback, got ' + elapsed + 'ms');
  } finally {
    await agent.close();
  }
});
