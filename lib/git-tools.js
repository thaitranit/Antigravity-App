'use strict';

var fs = require('fs');
var path = require('path');
var childProcess = require('child_process');

function runGit(cwd, args) {
  return new Promise(function (resolve, reject) {
    childProcess.execFile('git', args, {
      cwd: cwd,
      timeout: 10000,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true
    }, function (err, stdout, stderr) {
      if (err) {
        reject(new Error((stderr || err.message || 'git failed').trim()));
        return;
      }
      resolve(String(stdout || ''));
    });
  });
}

function resolveWorkspaceCwd(config, rootDir, workspaceId) {
  var workspaces = (config && config.workspaces) || [];
  if (workspaceId) {
    for (var i = 0; i < workspaces.length; i++) {
      if (workspaces[i].id === workspaceId) return workspaces[i].path;
    }
  }
  if (workspaces.length > 0) return workspaces[0].path;
  return rootDir;
}

function safeResolveRepoPath(cwd, relPath) {
  var clean = String(relPath || '').trim();
  if (!clean) throw new Error('filePath is required');
  var root = path.resolve(cwd);
  var target = path.resolve(root, clean);
  if (target !== root && target.indexOf(root + path.sep) !== 0) {
    throw new Error('Path escapes workspace root');
  }
  return { root: root, target: target, rel: path.relative(root, target) };
}

function parseGitStatusPorcelain(text) {
  var lines = String(text || '').split(/\r?\n/);
  var files = [];
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    if (!line || line.length < 4) continue;
    var xy = line.slice(0, 2);
    var filePath = line.slice(3).trim();
    if (filePath.indexOf(' -> ') >= 0) {
      filePath = filePath.split(' -> ').pop().trim();
    }
    if (filePath.charAt(0) === '"' && filePath.charAt(filePath.length - 1) === '"') {
      filePath = filePath.slice(1, -1);
    }
    files.push({
      xy: xy,
      staged: xy.charAt(0) !== ' ' && xy.charAt(0) !== '?',
      untracked: xy === '??',
      path: filePath
    });
  }
  return files;
}

function getGitSummary(cwd) {
  return runGit(cwd, ['rev-parse', '--is-inside-work-tree']).then(function () {
    return Promise.all([
      runGit(cwd, ['branch', '--show-current']).catch(function () { return ''; }),
      runGit(cwd, ['status', '--porcelain=v1', '-uall'])
    ]).then(function (results) {
      return {
        isGit: true,
        cwd: cwd,
        branch: results[0].trim() || '(detached)',
        files: parseGitStatusPorcelain(results[1])
      };
    });
  }).catch(function () {
    return {
      isGit: false,
      cwd: cwd,
      branch: '',
      files: []
    };
  });
}

function getFileDiff(cwd, relPath) {
  var resolved;
  try {
    resolved = safeResolveRepoPath(cwd, relPath);
  } catch (err) {
    return Promise.reject(err);
  }

  return runGit(cwd, ['status', '--porcelain=v1', '--', resolved.rel]).then(function (statusOut) {
    var isUntracked = statusOut.indexOf('?? ') === 0;
    if (isUntracked) {
      try {
        var content = fs.readFileSync(resolved.target, 'utf8');
        var previewLines = content.slice(0, 16000).split(/\r?\n/).map(function (l) {
          return '+' + l;
        });
        return {
          path: resolved.rel,
          untracked: true,
          diff: '--- /dev/null\n+++ b/' + resolved.rel + '\n' + previewLines.join('\n')
        };
      } catch (readErr) {
        return { path: resolved.rel, untracked: true, diff: '(Cannot preview file: ' + readErr.message + ')' };
      }
    }

    return Promise.all([
      runGit(cwd, ['diff', '--', resolved.rel]).catch(function () { return ''; }),
      runGit(cwd, ['diff', '--cached', '--', resolved.rel]).catch(function () { return ''; })
    ]).then(function (diffs) {
      var combined = [diffs[0], diffs[1]].filter(Boolean).join('\n');
      return {
        path: resolved.rel,
        untracked: false,
        diff: combined || '(No textual diff or file already staged with no diff)'
      };
    });
  });
}

function acceptChanges(cwd, opts) {
  var options = opts || {};
  var stagePromise;
  if (options.filePath) {
    var resolved;
    try {
      resolved = safeResolveRepoPath(cwd, options.filePath);
    } catch (err) {
      return Promise.reject(err);
    }
    stagePromise = runGit(cwd, ['add', '--', resolved.rel]);
  } else {
    stagePromise = runGit(cwd, ['add', '-A']);
  }

  return stagePromise.then(function () {
    var msg = String(options.commitMessage || '').trim();
    if (!msg) {
      return { ok: true, staged: true, committed: false };
    }
    return runGit(cwd, ['commit', '-m', msg]).then(function (out) {
      return { ok: true, staged: true, committed: true, output: out.trim() };
    });
  });
}

function rejectChanges(cwd, opts) {
  var options = opts || {};
  if (!options.filePath) {
    return Promise.reject(new Error('filePath is required to revert changes safely'));
  }
  var resolved;
  try {
    resolved = safeResolveRepoPath(cwd, options.filePath);
  } catch (err) {
    return Promise.reject(err);
  }

  return runGit(cwd, ['status', '--porcelain=v1', '--', resolved.rel]).then(function (statusOut) {
    if (statusOut.indexOf('?? ') === 0) {
      if (fs.existsSync(resolved.target)) {
        fs.unlinkSync(resolved.target);
      }
      return { ok: true, reverted: true, removedUntracked: true };
    }
    return runGit(cwd, ['restore', '--staged', '--worktree', '--', resolved.rel]).catch(function () {
      return runGit(cwd, ['checkout', '--', resolved.rel]);
    }).then(function () {
      return { ok: true, reverted: true };
    });
  });
}

module.exports = {
  resolveWorkspaceCwd: resolveWorkspaceCwd,
  parseGitStatusPorcelain: parseGitStatusPorcelain,
  getGitSummary: getGitSummary,
  getFileDiff: getFileDiff,
  acceptChanges: acceptChanges,
  rejectChanges: rejectChanges
};
