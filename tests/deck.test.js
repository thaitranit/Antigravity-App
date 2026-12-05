'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var http = require('http');
var fs = require('fs');
var path = require('path');
var EventEmitter = require('events').EventEmitter;
var childProcess = require('child_process');

var riskLib = require('../lib/risk');
var serverLib = require('../server');

function httpRequestJson(port, method, reqPath, body, headers) {
  return new Promise(function (resolve, reject) {
    var bodyStr = body ? JSON.stringify(body) : null;
    var reqHeaders = Object.assign({}, headers || {});
    if (bodyStr) {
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
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

function createTestConfig(overrides) {
  return Object.assign({
    port: 0,
    host: '127.0.0.1',
    pin: '9988',
    defaultMode: 'GUARD',
    approvalTimeoutMs: 5000,
    timeoutFallbackDecision: 'ask',
    agyExecutable: 'agy',
    workspaces: [
      { id: 'ws1', name: 'Test WS', path: path.resolve(__dirname, '..') }
    ],
    macros: [
      { id: 'm1', label: 'Status', sub: 'Check', color: 'blue', type: 'agy', mode: 'plan', prompt: 'Check status' }
    ]
  }, overrides || {});
}

test('risk classifier categorizes HIGH, MEDIUM, and LOW tool calls', function () {
  var highRm = riskLib.classifyToolCall({
    toolCall: { name: 'run_command', args: { CommandLine: 'rm -rf ./dist' } }
  });
  assert.equal(highRm.risk, 'HIGH');

  var highBypass = riskLib.classifyToolCall({
    toolCall: { name: 'run_command', args: { CommandLine: 'npm test', BypassSandbox: true } }
  });
  assert.equal(highBypass.risk, 'HIGH');
  assert.equal(highBypass.bypassSandbox, true);

  var medGit = riskLib.classifyToolCall({
    toolCall: { name: 'run_command', args: { CommandLine: 'git status' } }
  });
  assert.equal(medGit.risk, 'MEDIUM');
  assert.equal(medGit.ruleKey, 'run_command:git');

  var lowRead = riskLib.classifyToolCall({
    toolCall: { name: 'read_file', args: { Path: 'C:/test/a.txt' } }
  });
  assert.equal(lowRead.risk, 'LOW');

  var highLinuxSsh = riskLib.classifyToolCall({
    toolCall: { name: 'write_file', args: { Path: '/home/user/.ssh/authorized_keys' } }
  });
  assert.equal(highLinuxSsh.risk, 'HIGH');
});

test('server enforces PIN auth and handles full approval + session rule + kill switch flow', async function () {
  var deck = serverLib.createDeckServer({
    config: createTestConfig(),
    statsIntervalMs: 60000,
    heartbeatIntervalMs: 60000
  });

  await new Promise(function (resolve) { deck.server.listen(0, '127.0.0.1', resolve); });
  var port = deck.server.address().port;
  var authHeader = { 'x-deck-pin': '9988' };

  try {
    // 1. Auth checks
    var unauth = await httpRequestJson(port, 'GET', '/api/state', null);
    assert.equal(unauth.status, 401);

    var badPin = await httpRequestJson(port, 'POST', '/api/auth/verify', { pin: '0000' });
    assert.equal(badPin.status, 401);

    var goodPin = await httpRequestJson(port, 'POST', '/api/auth/verify', { pin: '9988' });
    assert.equal(goodPin.status, 200);
    assert.equal(goodPin.json.ok, true);

    // 2. LOW risk auto-allows in GUARD mode
    var lowHook = await httpRequestJson(port, 'POST', '/api/hook', {
      hookEventName: 'PreToolUse',
      toolCall: { name: 'read_file', args: { Path: 'foo.txt' } }
    });
    assert.equal(lowHook.status, 200);
    assert.equal(lowHook.json.decision, 'allow');

    // 3. MEDIUM risk waits for iPhone decision and records session rule
    var hookPromise = httpRequestJson(port, 'POST', '/api/hook', {
      hookEventName: 'PreToolUse',
      cwd: 'C:\\repo',
      lastUserInput: 'run tests',
      toolCall: { name: 'run_command', args: { CommandLine: 'npm test' } }
    });

    await new Promise(function (r) { setTimeout(r, 40); });
    var stateRes = await httpRequestJson(port, 'GET', '/api/state', null, authHeader);
    assert.equal(stateRes.status, 200);
    assert.equal(stateRes.json.pendingApprovals.length, 1);
    var approvalId = stateRes.json.pendingApprovals[0].id;
    assert.equal(stateRes.json.pendingApprovals[0].ruleKey, 'run_command:npm');

    var decideRes = await httpRequestJson(port, 'POST', '/api/approvals/' + approvalId + '/decide', {
      decision: 'allow',
      allowSession: true
    }, authHeader);
    assert.equal(decideRes.status, 200);

    var hookOutcome = await hookPromise;
    assert.equal(hookOutcome.status, 200);
    assert.equal(hookOutcome.json.decision, 'allow');

    // 4. Subsequent npm command uses session rule automatically
    var secondNpm = await httpRequestJson(port, 'POST', '/api/hook', {
      hookEventName: 'PreToolUse',
      toolCall: { name: 'run_command', args: { CommandLine: 'npm run lint' } }
    });
    assert.equal(secondNpm.json.decision, 'allow');

    // 5. Clear session rules
    var clearRes = await httpRequestJson(port, 'POST', '/api/rules/clear', {}, authHeader);
    assert.equal(clearRes.status, 200);
    assert.deepEqual(clearRes.json.sessionAllowRules, []);

    // 6. Kill Switch (LOCKED) denies pending and new PreToolUse immediately
    var pendingPromise = httpRequestJson(port, 'POST', '/api/hook', {
      hookEventName: 'PreToolUse',
      toolCall: { name: 'write_file', args: { Path: 'C:\\repo\\a.txt' } }
    });
    await new Promise(function (r) { setTimeout(r, 40); });

    var lockRes = await httpRequestJson(port, 'POST', '/api/mode', { mode: 'LOCKED' }, authHeader);
    assert.equal(lockRes.status, 200);
    assert.equal(lockRes.json.mode, 'LOCKED');

    var pendingOutcome = await pendingPromise;
    assert.equal(pendingOutcome.json.decision, 'deny');

    var blockedRes = await httpRequestJson(port, 'POST', '/api/hook', {
      hookEventName: 'PreToolUse',
      toolCall: { name: 'run_command', args: { CommandLine: 'echo hi' } }
    });
    assert.equal(blockedRes.json.decision, 'deny');
  } finally {
    await deck.close();
  }
});

test('approval timeout falls back safely to ask decision', async function () {
  var deck = serverLib.createDeckServer({
    config: createTestConfig({ approvalTimeoutMs: 80, timeoutFallbackDecision: 'ask' }),
    statsIntervalMs: 60000,
    heartbeatIntervalMs: 60000
  });
  await new Promise(function (resolve) { deck.server.listen(0, '127.0.0.1', resolve); });
  var port = deck.server.address().port;

  try {
    var hookRes = await httpRequestJson(port, 'POST', '/api/hook', {
      hookEventName: 'PreToolUse',
      toolCall: { name: 'run_command', args: { CommandLine: 'echo slow' } }
    });
    assert.equal(hookRes.status, 200);
    assert.equal(hookRes.json.decision, 'ask');
  } finally {
    await deck.close();
  }
});

test('deck_hook.js handles live decision and offline fail-safe fast', async function () {
  var hookScript = path.resolve(__dirname, '..', 'plugin', 'antigravity-deck-plugin', 'hooks', 'deck_hook.js');

  // 1. Offline fail-safe test
  var offlineStart = Date.now();
  var offlineOut = await new Promise(function (resolve, reject) {
    var child = childProcess.spawn(process.execPath, [hookScript], {
      env: Object.assign({}, process.env, {
        ANTIGRAVITY_DECK_URL: 'http://127.0.0.1:59997/api/hook',
        ANTIGRAVITY_DECK_CONNECT_MS: '400'
      }),
      stdio: ['pipe', 'pipe', 'pipe']
    });
    var stdout = '';
    child.stdout.on('data', function (d) { stdout += d.toString('utf8'); });
    child.on('error', reject);
    child.on('close', function (code) { resolve({ code: code, stdout: stdout }); });
    child.stdin.end(JSON.stringify({
      hookEventName: 'PreToolUse',
      toolCall: { name: 'run_command', args: { CommandLine: 'git status' } }
    }));
  });
  var elapsed = Date.now() - offlineStart;
  assert.equal(offlineOut.code, 0);
  assert.ok(elapsed < 2000, 'Offline fallback took too long: ' + elapsed + 'ms');
  assert.equal(JSON.parse(offlineOut.stdout).decision, 'ask');

  // 2. Live decision via spawned hook script
  var deck = serverLib.createDeckServer({
    config: createTestConfig(),
    statsIntervalMs: 60000,
    heartbeatIntervalMs: 60000
  });
  await new Promise(function (resolve) { deck.server.listen(0, '127.0.0.1', resolve); });
  var port = deck.server.address().port;

  try {
    var hookPromise = new Promise(function (resolve, reject) {
      var child = childProcess.spawn(process.execPath, [hookScript], {
        env: Object.assign({}, process.env, {
          ANTIGRAVITY_DECK_URL: 'http://127.0.0.1:' + port + '/api/hook'
        }),
        stdio: ['pipe', 'pipe', 'pipe']
      });
      var stdout = '';
      child.stdout.on('data', function (d) { stdout += d.toString('utf8'); });
      child.on('error', reject);
      child.on('close', function (code) { resolve({ code: code, stdout: stdout }); });
      child.stdin.end(JSON.stringify({
        hookEventName: 'PreToolUse',
        toolCall: { name: 'run_command', args: { CommandLine: 'git diff' } }
      }));
    });

    await new Promise(function (r) { setTimeout(r, 60); });
    var stateRes = await httpRequestJson(port, 'GET', '/api/state', null, { 'x-deck-pin': '9988' });
    assert.equal(stateRes.json.pendingApprovals.length, 1);
    var id = stateRes.json.pendingApprovals[0].id;

    await httpRequestJson(port, 'POST', '/api/approvals/' + id + '/decide', {
      decision: 'deny',
      reason: 'Blocked in E2E test'
    }, { 'x-deck-pin': '9988' });

    var hookDone = await hookPromise;
    assert.equal(hookDone.code, 0);
    var parsed = JSON.parse(hookDone.stdout);
    assert.equal(parsed.decision, 'deny');
    assert.equal(parsed.reason, 'Blocked in E2E test');
  } finally {
    await deck.close();
  }
});

test('macro runner streams NDJSON output and updates run status', async function () {
  var fakeProc = new EventEmitter();
  fakeProc.stdout = new EventEmitter();
  fakeProc.stderr = new EventEmitter();
  fakeProc.pid = 999999;

  var deck = serverLib.createDeckServer({
    config: createTestConfig(),
    statsIntervalMs: 60000,
    heartbeatIntervalMs: 60000,
    spawnRunner: function () { return fakeProc; }
  });
  await new Promise(function (resolve) { deck.server.listen(0, '127.0.0.1', resolve); });
  var port = deck.server.address().port;

  try {
    var runRes = await httpRequestJson(port, 'POST', '/api/run', {
      macroId: 'm1',
      workspaceId: 'ws1'
    }, { 'x-deck-pin': '9988' });
    assert.equal(runRes.status, 200);
    assert.equal(runRes.json.run.status, 'running');

    fakeProc.stdout.emit('data', Buffer.from('{"text":"Working on workspace..."}\n'));
    fakeProc.emit('close', 0);

    var stateRes = await httpRequestJson(port, 'GET', '/api/state', null, { 'x-deck-pin': '9988' });
    var latestRun = stateRes.json.runs[0];
    assert.equal(latestRun.status, 'completed');
    assert.ok(latestRun.lines.some(function (l) { return l.indexOf('Working on workspace...') >= 0; }));
  } finally {
    await deck.close();
  }
});

test('static assets serve cleanly and app.js remains iOS 12 ES5-compatible', async function () {
  var deck = serverLib.createDeckServer({
    config: createTestConfig(),
    statsIntervalMs: 60000,
    heartbeatIntervalMs: 60000
  });
  await new Promise(function (resolve) { deck.server.listen(0, '127.0.0.1', resolve); });
  var port = deck.server.address().port;

  try {
    var paths = ['/', '/style.css', '/app.js', '/manifest.json', '/icon.svg', '/icon-180.png'];
    for (var i = 0; i < paths.length; i++) {
      var res = await httpRequestJson(port, 'GET', paths[i], null);
      assert.equal(res.status, 200, 'Expected 200 for ' + paths[i]);
    }
  } finally {
    await deck.close();
  }

  var appJs = fs.readFileSync(path.resolve(__dirname, '..', 'public', 'app.js'), 'utf8');
  var forbidden = [/\bconst\s+/, /\blet\s+/, /=>/, /\?\./, /\?\?/, /`/, /\bclass\s+/];
  for (var j = 0; j < forbidden.length; j++) {
    assert.equal(forbidden[j].test(appJs), false, 'Found non-ES5 pattern in public/app.js: ' + forbidden[j]);
  }
});

test('runner formats agy stream-json step updates cleanly and maps auto mode to skip-permissions', function () {
  var runner = require('../lib/runner');
  assert.deepEqual(
    runner.buildAgyArgs({ promptText: 'hi', agyMode: 'auto' }),
    ['-p', 'hi', '--output-format', 'stream-json', '--dangerously-skip-permissions']
  );
  assert.deepEqual(
    runner.buildAgyArgs({ promptText: 'hi', agyMode: 'plan' }),
    ['-p', 'hi', '--output-format', 'stream-json', '--mode', 'plan']
  );

  var out = [];
  var fmt = runner.createAgyStreamFormatter(function (line) { out.push(line); });
  fmt.pushLine(JSON.stringify({ event: 'init', init: { cwd: 'C:\\repo' } }));
  fmt.pushLine(JSON.stringify({ event: 'step_update', step_update: { step_index: 0, state: 'DONE', step_type: 'user_input' } }));
  fmt.pushLine(JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Hello ' } }));
  fmt.pushLine(JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: 'world!\n' } }));
  fmt.pushLine(JSON.stringify({ event: 'step_update', step_update: { step_index: 2, state: 'ACTIVE', step_type: 'tool', tool_name: 'run_command', tool_info: { parameters: { CommandLine: 'git status' } } } }));
  fmt.pushLine(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'Hello world!\n', duration_seconds: 1.5, denied_actions: [] } }));
  fmt.flush();

  assert.equal(out[0], '[ready] C:\\repo');
  assert.equal(out[1], 'Hello world!');
  assert.equal(out[2], '[tool: run_command] git status');
  assert.equal(out[3], '[done] SUCCESS (1.5s)');
});

test('runner parses conversations, models, and captures conversationId metadata', function () {
  var runner = require('../lib/runner');
  assert.deepEqual(
    runner.buildAgyArgs({
      promptText: 'next',
      agyMode: 'auto',
      conversationId: 'conv-123',
      model: 'gemini-4-neon-high',
      effort: 'high'
    }),
    [
      '-p', 'next', '--output-format', 'stream-json',
      '--dangerously-skip-permissions',
      '--conversation', 'conv-123',
      '--model', 'gemini-4-neon-high',
      '--effort', 'high'
    ]
  );

  var convOut = [
    'Saved conversations: 2',
    'ID                                    SIZE      MODIFIED          STATUS  TITLE',
    '899ac129-2244-4d8a-8998-ab289f08f0f2  2.7 MB    2026-11-29 21:48  idle    First Chat',
    '29130c98-5dd0-4689-a81e-76e4da7011e7  2.5 MB    2026-12-05 23:36  idle    Second Chat'
  ].join('\n');
  var convs = runner.parseConversationsOutput(convOut);
  assert.equal(convs.length, 2);
  assert.equal(convs[0].id, '29130c98-5dd0-4689-a81e-76e4da7011e7');
  assert.equal(convs[0].title, 'Second Chat');

  var models = runner.parseModelsOutput('Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\n');
  assert.equal(models.length, 1);
  assert.equal(models[0].id, 'gemini-4-neon-high');

  var metaSeen = null;
  var fmt = runner.createAgyStreamFormatter(function () {}, function (meta) { metaSeen = meta; });
  fmt.pushLine(JSON.stringify({ event: 'init', conversation_id: 'uuid-abc', init: { cwd: '.' } }));
  assert.equal(metaSeen.conversationId, 'uuid-abc');
});

test('git-tools inspects diffs, accepts/commits, rejects changes, and blocks path traversal', async function () {
  var os = require('os');
  var gitTools = require('../lib/git-tools');
  var tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-git-test-'));

  try {
    childProcess.execFileSync('git', ['init'], { cwd: tmpDir, windowsHide: true });
    childProcess.execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: tmpDir, windowsHide: true });
    childProcess.execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpDir, windowsHide: true });
    childProcess.execFileSync('git', ['config', 'user.name', 'Test'], { cwd: tmpDir, windowsHide: true });

    fs.writeFileSync(path.join(tmpDir, 'a.txt'), 'line1\n', 'utf8');
    childProcess.execFileSync('git', ['add', 'a.txt'], { cwd: tmpDir, windowsHide: true });
    childProcess.execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpDir, windowsHide: true });

    // Modify tracked file and add untracked file
    fs.writeFileSync(path.join(tmpDir, 'a.txt'), 'line1\nline2\n', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'b.txt'), 'hello\n', 'utf8');

    var summary = await gitTools.getGitSummary(tmpDir);
    assert.equal(summary.isGit, true);
    assert.equal(summary.files.length, 2);

    var diffA = await gitTools.getFileDiff(tmpDir, 'a.txt');
    assert.ok(diffA.diff.indexOf('+line2') >= 0);

    var diffB = await gitTools.getFileDiff(tmpDir, 'b.txt');
    assert.equal(diffB.untracked, true);
    assert.ok(diffB.diff.indexOf('+hello') >= 0);

    await assert.rejects(gitTools.getFileDiff(tmpDir, '../outside.txt'), /escapes workspace root/);

    await gitTools.rejectChanges(tmpDir, { filePath: 'a.txt' });
    assert.equal(fs.readFileSync(path.join(tmpDir, 'a.txt'), 'utf8'), 'line1\n');

    await gitTools.acceptChanges(tmpDir, { filePath: 'b.txt', commitMessage: 'add b' });
    var cleanSummary = await gitTools.getGitSummary(tmpDir);
    assert.equal(cleanSummary.files.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
