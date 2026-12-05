'use strict';

var http = require('http');

function readStdin() {
  return new Promise(function (resolve) {
    var chunks = [];
    process.stdin.on('data', function (chunk) {
      chunks.push(chunk);
    });
    process.stdin.on('end', function () {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    process.stdin.on('error', function () {
      resolve('');
    });
  });
}

function writeAndExit(obj) {
  process.stdout.write(JSON.stringify(obj));
  process.exit(0);
}

function fallbackResponse(eventName, reason) {
  if (eventName === 'PreToolUse') {
    return {
      decision: 'ask',
      reason: reason || 'Antigravity Deck offline; falling back to local prompt.'
    };
  }
  return {};
}

function postToDeck(deckUrl, payloadText, connectTimeoutMs, responseTimeoutMs) {
  return new Promise(function (resolve, reject) {
    var parsed = new URL(deckUrl);
    var bodyBuf = Buffer.from(payloadText, 'utf8');
    var connected = false;

    var req = http.request({
      hostname: parsed.hostname || '127.0.0.1',
      port: Number(parsed.port) || 3847,
      path: (parsed.pathname || '/api/hook') + (parsed.search || ''),
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': bodyBuf.length
      }
    }, function (res) {
      var chunks = [];
      res.on('data', function (c) { chunks.push(c); });
      res.on('end', function () {
        clearTimeout(respTimer);
        var text = Buffer.concat(chunks).toString('utf8');
        try {
          resolve(JSON.parse(text));
        } catch (err) {
          reject(new Error('Invalid JSON from Deck server'));
        }
      });
    });

    var connTimer = setTimeout(function () {
      if (!connected) {
        req.destroy(new Error('Deck connect timeout'));
      }
    }, connectTimeoutMs);

    var respTimer = setTimeout(function () {
      req.destroy(new Error('Deck response timeout'));
    }, responseTimeoutMs);

    req.on('socket', function (socket) {
      socket.on('connect', function () {
        connected = true;
        clearTimeout(connTimer);
      });
    });

    req.on('error', function (err) {
      clearTimeout(connTimer);
      clearTimeout(respTimer);
      reject(err);
    });

    req.write(bodyBuf);
    req.end();
  });
}

function main() {
  var deckUrl = process.env.ANTIGRAVITY_DECK_URL || 'http://127.0.0.1:3847/api/hook';
  var connectTimeoutMs = Number(process.env.ANTIGRAVITY_DECK_CONNECT_MS) || 800;
  var responseTimeoutMs = Number(process.env.ANTIGRAVITY_DECK_WAIT_MS) || 115000;

  readStdin().then(function (raw) {
    var trimmed = String(raw || '').trim();
    if (!trimmed) {
      writeAndExit({});
      return;
    }

    var payload;
    try {
      payload = JSON.parse(trimmed);
    } catch (e) {
      writeAndExit({});
      return;
    }

    var eventName = String(payload.hookEventName || '');
    var waitMs = eventName === 'PreToolUse' ? responseTimeoutMs : 3000;

    postToDeck(deckUrl, trimmed, connectTimeoutMs, waitMs).then(function (decisionObj) {
      if (eventName === 'PreToolUse' && (!decisionObj || !decisionObj.decision)) {
        writeAndExit(fallbackResponse(eventName, 'Invalid decision from Deck'));
        return;
      }
      writeAndExit(decisionObj || {});
    }).catch(function () {
      writeAndExit(fallbackResponse(eventName, 'Antigravity Deck server unreachable; using local prompt.'));
    });
  });
}

if (require.main === module) {
  main();
}

module.exports = {
  fallbackResponse: fallbackResponse,
  postToDeck: postToDeck
};
