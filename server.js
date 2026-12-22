'use strict';

var http = require('http');
var fs = require('fs');
var path = require('path');

var sysinfo = require('./lib/sysinfo');
var httpUtils = require('./lib/http-utils');
var launcher = require('./lib/launcher');

var VALID_TYPES = { url: true, app: true, cmd: true, system: true, folder: true };
var VALID_COLORS = { blue: true, red: true, indigo: true, green: true, amber: true, purple: true, cyan: true, rose: true };
var VALID_ICONS = {
  chrome: true, coccoc: true, youtube: true, discord: true, globe: true, app: true,
  music: true, code: true, terminal: true, chat: true, play: true,
  folder: true, lock: true, clock: true, power: true
};
var VALID_SYSTEM_ACTIONS = { lock: true, shutdown_30: true, shutdown_60: true, shutdown_cancel: true };

function normalizePages(config) {
  if (!config || typeof config !== 'object') return [];
  if (Array.isArray(config.pages) && config.pages.length > 0) {
    for (var i = 0; i < config.pages.length; i++) {
      if (!config.pages[i].id) config.pages[i].id = httpUtils.createId('page');
      if (!config.pages[i].name) config.pages[i].name = 'Trang ' + String(i + 1);
      if (!Array.isArray(config.pages[i].buttons)) config.pages[i].buttons = [];
    }
    return config.pages;
  }
  var legacyButtons = Array.isArray(config.buttons) ? config.buttons : [];
  config.pages = [{ id: 'home', name: 'Home', buttons: legacyButtons }];
  delete config.buttons;
  return config.pages;
}

function sanitizeButtonInput(body) {
  var label = String((body && body.label) || '').trim();
  if (!label) {
    return { error: 'Tên nút không được để trống' };
  }
  var type = String((body && body.type) || 'url').toLowerCase().trim();
  if (!VALID_TYPES[type]) {
    return { error: 'Loại nút không hợp lệ (hỗ trợ url, app, cmd, system, folder)' };
  }

  var defaultIcon = type === 'url' ? 'globe' : (type === 'folder' ? 'folder' : (type === 'system' ? 'power' : 'app'));
  var color = VALID_COLORS[body.color] ? body.color : (type === 'folder' ? 'amber' : 'blue');
  var icon = VALID_ICONS[body.icon] ? body.icon : defaultIcon;
  var sub = String(body.sub || '').trim().slice(0, 40);

  var btn = {
    id: body.id ? String(body.id).trim() : httpUtils.createId('btn'),
    label: label.slice(0, 28),
    sub: sub,
    icon: icon,
    color: color,
    type: type
  };

  if (type === 'url') {
    var url = String(body.url || body.target || '').trim();
    if (!/^https?:\/\//i.test(url) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
      return { error: 'URL phải bắt đầu bằng https:// hoặc http://' };
    }
    btn.url = url;
    btn.browser = String(body.browser || 'chrome').trim();
    if (!btn.sub) {
      try {
        btn.sub = new URL(url).hostname.replace(/^www\./i, '');
      } catch (e) {
        btn.sub = 'Website';
      }
    }
  } else if (type === 'app') {
    var appPreset = String(body.app || '').toLowerCase().trim();
    var targetPath = String(body.target || '').trim();
    if (!appPreset && !targetPath) {
      return { error: 'Cần chọn ứng dụng hoặc nhập đường dẫn .exe' };
    }
    if (appPreset) btn.app = appPreset;
    if (targetPath) btn.target = targetPath;
    if (Array.isArray(body.args) && body.args.length) {
      btn.args = body.args.map(String);
    }
    if (!btn.sub) btn.sub = 'Ứng dụng';
  } else if (type === 'cmd') {
    var command = String(body.command || body.target || '').trim();
    if (!command) {
      return { error: 'Lệnh không được để trống' };
    }
    btn.command = command;
    if (!btn.sub) btn.sub = 'Lệnh nhanh';
  } else if (type === 'system') {
    var action = String(body.action || body.target || '').toLowerCase().trim();
    if (!VALID_SYSTEM_ACTIONS[action]) {
      return { error: 'Lệnh hệ thống không hợp lệ' };
    }
    btn.action = action;
    if (!btn.sub) btn.sub = 'Hệ thống';
  } else if (type === 'folder') {
    var targetPageId = String(body.targetPageId || body.target || '').trim();
    if (!targetPageId) {
      return { error: 'Cần chọn trang đích cho thư mục' };
    }
    btn.targetPageId = targetPageId;
    if (!btn.sub) btn.sub = 'Mở thư mục';
  }

  return { button: btn };
}

/**
 * Creates a lightweight multi-page Stream Deck HTTP/SSE server for iPhone 6 + PC.
 * @param {object} [options]
 */
function createDeckServer(options) {
  var opts = options || {};
  var rootDir = opts.rootDir || __dirname;
  var publicDir = path.join(rootDir, 'public');
  var configPath = opts.configPath || path.join(rootDir, 'config.json');
  var persistConfig = opts.persistConfig !== undefined ? Boolean(opts.persistConfig) : !opts.config;
  var config = opts.config || httpUtils.loadJsonFile(configPath);
  normalizePages(config);

  var state = {
    sseClients: new Set(),
    latestStats: sysinfo.getSystemStats(),
    history: []
  };

  function saveConfig() {
    if (!persistConfig) return;
    try {
      fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    } catch (e) {
      // Ignore write failures
    }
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

  function countAllButtons() {
    var total = 0;
    for (var i = 0; i < config.pages.length; i++) {
      total += (config.pages[i].buttons || []).length;
    }
    return total;
  }

  function findPageById(pageId) {
    for (var i = 0; i < config.pages.length; i++) {
      if (config.pages[i].id === pageId) return config.pages[i];
    }
    return null;
  }

  function findButtonById(buttonId) {
    for (var i = 0; i < config.pages.length; i++) {
      var list = config.pages[i].buttons || [];
      for (var j = 0; j < list.length; j++) {
        if (list[j].id === buttonId) {
          return { page: config.pages[i], button: list[j], index: j };
        }
      }
    }
    return null;
  }

  function getSnapshot() {
    var firstPageButtons = config.pages.length ? config.pages[0].buttons : [];
    return {
      title: config.title || 'STREAM DECK',
      pages: config.pages,
      buttons: firstPageButtons,
      stats: state.latestStats,
      history: state.history.slice(0, 10),
      pinRequired: Boolean(config.pin)
    };
  }

  function isPinValid(req, parsedUrl) {
    if (!config.pin) return true;
    var headerPin = req.headers['x-deck-pin'];
    var queryPin = parsedUrl.searchParams.get('pin');
    var candidate = String(headerPin || queryPin || '');
    return candidate === String(config.pin);
  }

  var server = http.createServer(function (req, res) {
    var parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    var pathname = parsedUrl.pathname || '/';
    var method = (req.method || 'GET').toUpperCase();

    if (pathname === '/api/health' && method === 'GET') {
      httpUtils.sendJson(res, 200, {
        ok: true,
        title: config.title || 'STREAM DECK',
        pagesCount: config.pages.length,
        buttonsCount: countAllButtons(),
        pinRequired: Boolean(config.pin)
      });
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

      var triggerMatch = pathname.match(/^\/api\/trigger\/([^/]+)$/);
      if (triggerMatch && method === 'POST') {
        var buttonId = decodeURIComponent(triggerMatch[1]);
        var found = findButtonById(buttonId);
        if (!found) {
          httpUtils.sendJson(res, 404, { error: 'Không tìm thấy nút: ' + buttonId });
          return;
        }
        var button = found.button;
        launcher.executeButton(button, { spawnRunner: opts.spawnRunner }).then(function (result) {
          var entry = {
            id: button.id,
            label: button.label,
            pageId: found.page.id,
            ts: Date.now(),
            ok: true
          };
          state.history.unshift(entry);
          if (state.history.length > 20) state.history.length = 20;
          broadcast('triggered', entry);
          httpUtils.sendJson(res, 200, { ok: true, button: button, result: result });
        }).catch(function (err) {
          httpUtils.sendJson(res, 500, { error: err.message || 'Không thể thực hiện hành động' });
        });
        return;
      }

      if (pathname === '/api/pages' && method === 'POST') {
        httpUtils.readJsonBody(req).then(function (body) {
          var name = String((body && body.name) || '').trim().slice(0, 20);
          if (!name) {
            httpUtils.sendJson(res, 400, { error: 'Tên trang không được để trống' });
            return;
          }
          var existingPage = body.id ? findPageById(String(body.id)) : null;
          var page;
          if (existingPage) {
            existingPage.name = name;
            page = existingPage;
          } else {
            page = {
              id: httpUtils.createId('page'),
              name: name,
              buttons: []
            };
            config.pages.push(page);
          }
          saveConfig();
          broadcast('pages_updated', { pages: config.pages });
          httpUtils.sendJson(res, 200, { ok: true, page: page, pages: config.pages });
        }).catch(function (err) {
          httpUtils.sendJson(res, 400, { error: err.message });
        });
        return;
      }

      var delPageMatch = pathname.match(/^\/api\/pages\/([^/]+)$/);
      if (delPageMatch && method === 'DELETE') {
        var delPageId = decodeURIComponent(delPageMatch[1]);
        if (config.pages.length <= 1) {
          httpUtils.sendJson(res, 400, { error: 'Phải giữ lại ít nhất 1 trang' });
          return;
        }
        var nextPages = [];
        var pageRemoved = false;
        for (var p = 0; p < config.pages.length; p++) {
          if (config.pages[p].id === delPageId) {
            pageRemoved = true;
          } else {
            nextPages.push(config.pages[p]);
          }
        }
        if (!pageRemoved) {
          httpUtils.sendJson(res, 404, { error: 'Không tìm thấy trang để xóa' });
          return;
        }
        config.pages = nextPages;
        saveConfig();
        broadcast('pages_updated', { pages: config.pages });
        httpUtils.sendJson(res, 200, { ok: true, pages: config.pages });
        return;
      }

      if (pathname === '/api/buttons' && method === 'POST') {
        httpUtils.readJsonBody(req).then(function (body) {
          var validated = sanitizeButtonInput(body);
          if (validated.error) {
            httpUtils.sendJson(res, 400, { error: validated.error });
            return;
          }
          var targetPage = (body.pageId && findPageById(String(body.pageId))) || config.pages[0];
          var existingIdx = -1;
          for (var i = 0; i < targetPage.buttons.length; i++) {
            if (targetPage.buttons[i].id === validated.button.id) {
              existingIdx = i;
              break;
            }
          }
          if (existingIdx >= 0) {
            targetPage.buttons[existingIdx] = validated.button;
          } else {
            targetPage.buttons.push(validated.button);
          }
          saveConfig();
          broadcast('pages_updated', { pages: config.pages });
          httpUtils.sendJson(res, 200, {
            ok: true,
            pageId: targetPage.id,
            button: validated.button,
            buttons: targetPage.buttons,
            pages: config.pages
          });
        }).catch(function (err) {
          httpUtils.sendJson(res, 400, { error: err.message });
        });
        return;
      }

      var delMatch = pathname.match(/^\/api\/buttons\/([^/]+)$/);
      if (delMatch && method === 'DELETE') {
        var targetId = decodeURIComponent(delMatch[1]);
        var located = findButtonById(targetId);
        if (!located) {
          httpUtils.sendJson(res, 404, { error: 'Không tìm thấy nút để xóa' });
          return;
        }
        located.page.buttons.splice(located.index, 1);
        saveConfig();
        broadcast('pages_updated', { pages: config.pages });
        httpUtils.sendJson(res, 200, {
          ok: true,
          pageId: located.page.id,
          buttons: located.page.buttons,
          pages: config.pages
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
    console.log(' Stream Deck Server READY (Pages & Desk Clock)');
    console.log('====================================================');
    console.log(' Pages loaded   : ' + deck.config.pages.length);
    console.log(' Deck PIN       : ' + (deck.config.pin || '(off - 1 tap open)'));
    console.log('');
    console.log(' Open on iPhone 6 Safari (same Wi-Fi):');
    for (var i = 0; i < ips.length; i++) {
      console.log('   -> http://' + ips[i].address + ':' + port + '  (' + ips[i].iface + ')');
    }
    console.log('   -> Local PC   : http://127.0.0.1:' + port);
    console.log('====================================================');
  });

  process.on('SIGINT', function () {
    deck.close().then(function () { process.exit(0); });
  });
}

module.exports = {
  createDeckServer: createDeckServer,
  sanitizeButtonInput: sanitizeButtonInput,
  normalizePages: normalizePages
};
