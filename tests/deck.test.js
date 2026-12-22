'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var http = require('http');
var fs = require('fs');
var path = require('path');
var EventEmitter = require('events').EventEmitter;

var launcher = require('../lib/launcher');
var serverLib = require('../server');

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

function createFakeSpawn(calls) {
  return function (cmd, args, opts) {
    calls.push({ cmd: cmd, args: args, opts: opts });
    var proc = new EventEmitter();
    proc.pid = 4242;
    proc.unref = function () {};
    return proc;
  };
}

test('launcher opens Chrome, YouTube URL, Discord, VS Code, system actions, and folder', async function () {
  var calls = [];
  var spawnRunner = createFakeSpawn(calls);

  var rChrome = await launcher.executeButton({ type: 'app', app: 'chrome' }, { spawnRunner: spawnRunner });
  assert.equal(rChrome.ok, true);

  var rYt = await launcher.executeButton({
    type: 'url',
    url: 'https://www.youtube.com',
    browser: 'coccoc'
  }, { spawnRunner: spawnRunner, skipPostFocus: true });
  assert.equal(rYt.ok, true);
  assert.ok(calls[1].args.indexOf('https://www.youtube.com') >= 0);
  if (launcher.findCocCocExecutable()) {
    assert.ok(/browser\.exe/i.test(calls[1].cmd));
    assert.equal(calls[1].opts.windowsHide, false);
  }

  // When an app is already open, focusRunner brings it forward without duplicate spawn
  var focusCalls = [];
  var callsBeforeFocus = calls.length;
  var rFocused = await launcher.executeButton({ type: 'app', app: 'chrome' }, {
    spawnRunner: spawnRunner,
    focusRunner: function (names) {
      focusCalls.push(names);
      return { focused: true, info: 'FOCUSED:chrome:100' };
    }
  });
  assert.equal(rFocused.ok, true);
  assert.equal(rFocused.action, 'focus');
  assert.deepEqual(focusCalls[0], ['chrome']);
  assert.equal(calls.length, callsBeforeFocus);

  // When a website tab is already open in Coc Coc, tabFocusRunner switches to it without opening a new tab
  var focusLib = require('../lib/focus');
  assert.ok(focusLib.extractTabKeywords('https://www.youtube.com', 'YouTube').indexOf('youtube') >= 0);
  assert.ok(focusLib.extractTabKeywords('https://mail.google.com', 'Gmail').indexOf('google') < 0);

  var tabCalls = [];
  var callsBeforeTab = calls.length;
  var rTabFocused = await launcher.executeButton({
    type: 'url',
    label: 'YouTube',
    url: 'https://www.youtube.com',
    browser: 'coccoc'
  }, {
    spawnRunner: spawnRunner,
    tabFocusRunner: function (procs, keys) {
      tabCalls.push({ procs: procs, keys: keys });
      return { focused: true, info: 'TAB_FOCUSED:YouTube' };
    }
  });
  assert.equal(rTabFocused.ok, true);
  assert.equal(rTabFocused.action, 'focus_tab');
  assert.deepEqual(tabCalls[0].procs, ['browser']);
  assert.ok(tabCalls[0].keys.indexOf('youtube') >= 0);
  assert.equal(calls.length, callsBeforeTab);

  var rDiscord = await launcher.executeButton({ type: 'app', app: 'discord' }, { spawnRunner: spawnRunner });
  assert.equal(rDiscord.ok, true);

  var rLock = await launcher.executeButton({ type: 'system', action: 'lock' }, { spawnRunner: spawnRunner });
  assert.equal(rLock.ok, true);
  assert.equal(rLock.action, 'system');

  var rShutdown = await launcher.executeButton({ type: 'system', action: 'shutdown_30' }, { spawnRunner: spawnRunner });
  assert.equal(rShutdown.ok, true);

  var rFolder = await launcher.executeButton({ type: 'folder', targetPageId: 'work' }, { spawnRunner: spawnRunner });
  assert.equal(rFolder.ok, true);
  assert.equal(rFolder.action, 'folder');
  assert.equal(rFolder.targetPageId, 'work');

  await assert.rejects(
    launcher.executeButton({ type: 'url', url: 'not-a-valid-url' }, { spawnRunner: spawnRunner }),
    /URL không hợp lệ/
  );
});

test('server supports multi-page CRUD, folders, button triggers across pages, and optional PIN', async function () {
  var calls = [];
  var deck = serverLib.createDeckServer({
    config: {
      port: 0,
      host: '127.0.0.1',
      title: 'TEST DECK',
      pin: '1234',
      pages: [
        {
          id: 'home',
          name: 'Home',
          buttons: [
            { id: 'chrome', label: 'Chrome', icon: 'chrome', color: 'blue', type: 'app', app: 'chrome' },
            { id: 'youtube', label: 'YouTube', icon: 'youtube', color: 'red', type: 'url', url: 'https://www.youtube.com', browser: 'chrome' }
          ]
        },
        {
          id: 'work',
          name: 'Work',
          buttons: [
            { id: 'github', label: 'GitHub', icon: 'code', color: 'purple', type: 'url', url: 'https://github.com', browser: 'chrome' }
          ]
        }
      ]
    },
    persistConfig: false,
    spawnRunner: createFakeSpawn(calls),
    statsIntervalMs: 60000,
    heartbeatIntervalMs: 60000
  });

  await new Promise(function (resolve) { deck.server.listen(0, '127.0.0.1', resolve); });
  var port = deck.server.address().port;
  var authHeader = { 'x-deck-pin': '1234' };

  try {
    var unauth = await httpRequestJson(port, 'GET', '/api/state', null);
    assert.equal(unauth.status, 401);

    var goodPin = await httpRequestJson(port, 'POST', '/api/auth/verify', { pin: '1234' });
    assert.equal(goodPin.status, 200);
    assert.equal(goodPin.json.ok, true);

    var stateRes = await httpRequestJson(port, 'GET', '/api/state', null, authHeader);
    assert.equal(stateRes.status, 200);
    assert.equal(stateRes.json.pages.length, 2);

    // Trigger a button on page 2 ("work")
    var trigWork = await httpRequestJson(port, 'POST', '/api/trigger/github', {}, authHeader);
    assert.equal(trigWork.status, 200);
    assert.equal(trigWork.json.ok, true);
    assert.equal(calls.length, 1);

    // Create a 3rd page
    var addPageRes = await httpRequestJson(port, 'POST', '/api/pages', { name: 'Media' }, authHeader);
    assert.equal(addPageRes.status, 200);
    assert.equal(addPageRes.json.pages.length, 3);
    var mediaPageId = addPageRes.json.page.id;

    // Add a folder button on Home pointing to Media
    var addFolderRes = await httpRequestJson(port, 'POST', '/api/buttons', {
      pageId: 'home',
      label: 'Media',
      type: 'folder',
      targetPageId: mediaPageId,
      icon: 'folder',
      color: 'amber'
    }, authHeader);
    assert.equal(addFolderRes.status, 200);
    assert.equal(addFolderRes.json.buttons.length, 3);
    var folderBtnId = addFolderRes.json.button.id;

    // Delete the folder button
    var delBtnRes = await httpRequestJson(port, 'DELETE', '/api/buttons/' + encodeURIComponent(folderBtnId), null, authHeader);
    assert.equal(delBtnRes.status, 200);
    assert.equal(delBtnRes.json.buttons.length, 2);

    // Delete the Media page
    var delPageRes = await httpRequestJson(port, 'DELETE', '/api/pages/' + encodeURIComponent(mediaPageId), null, authHeader);
    assert.equal(delPageRes.status, 200);
    assert.equal(delPageRes.json.pages.length, 2);
  } finally {
    await deck.close();
  }
});

test('normalizePages migrates legacy flat buttons config cleanly', function () {
  var legacy = {
    buttons: [{ id: 'chrome', label: 'Chrome', type: 'app', app: 'chrome' }]
  };
  var pages = serverLib.normalizePages(legacy);
  assert.equal(pages.length, 1);
  assert.equal(pages[0].id, 'home');
  assert.equal(pages[0].buttons.length, 1);
});

test('static assets serve cleanly and public/app.js stays iOS 12 ES5-compatible', async function () {
  var deck = serverLib.createDeckServer({
    config: { port: 0, host: '127.0.0.1', pin: '', pages: [{ id: 'home', name: 'Home', buttons: [] }] },
    persistConfig: false,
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
