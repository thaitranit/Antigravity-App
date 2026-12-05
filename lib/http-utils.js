'use strict';

var fs = require('fs');
var path = require('path');
var crypto = require('crypto');

var MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function isLoopbackAddress(remoteAddr) {
  if (!remoteAddr) return false;
  return remoteAddr === '127.0.0.1' ||
    remoteAddr === '::1' ||
    remoteAddr === '::ffff:127.0.0.1';
}

function loadJsonFile(filePath, fallbackValue) {
  try {
    var raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (arguments.length >= 2) return fallbackValue;
    throw err;
  }
}

function readJsonBody(req, maxBytes) {
  var limit = maxBytes || 256 * 1024;
  return new Promise(function (resolve, reject) {
    var chunks = [];
    var total = 0;
    var rejected = false;
    req.on('data', function (chunk) {
      if (rejected) return;
      total += chunk.length;
      if (total > limit) {
        rejected = true;
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', function () {
      if (rejected) return;
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      var text = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(JSON.parse(text));
      } catch (err) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', function (err) {
      if (!rejected) reject(err);
    });
  });
}

function sendJson(res, statusCode, data) {
  var body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function createId(prefix) {
  return prefix + '_' + crypto.randomBytes(6).toString('hex');
}

function serveStaticFile(res, publicDir, pathname) {
  var relPath = pathname === '/' ? '/index.html' : pathname;
  var safeRel = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  var fullPath = path.join(publicDir, safeRel);
  if (fullPath.indexOf(publicDir) !== 0) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(fullPath, function (err, content) {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    var ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(content);
  });
}

module.exports = {
  MIME_TYPES: MIME_TYPES,
  isLoopbackAddress: isLoopbackAddress,
  loadJsonFile: loadJsonFile,
  readJsonBody: readJsonBody,
  sendJson: sendJson,
  createId: createId,
  serveStaticFile: serveStaticFile
};
