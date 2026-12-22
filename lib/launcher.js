'use strict';

var fs = require('fs');
var path = require('path');
var childProcess = require('child_process');

var focusLib = require('./focus');

function findFirstExisting(paths) {
  for (var i = 0; i < paths.length; i++) {
    if (paths[i]) {
      try {
        if (fs.existsSync(paths[i])) return paths[i];
      } catch (e) {}
    }
  }
  return null;
}

function findChromeExecutable() {
  if (process.platform === 'win32') {
    var localAppData = process.env.LOCALAPPDATA || '';
    var programFiles = process.env.PROGRAMFILES || 'C:\\Program Files';
    var programFilesX86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    return findFirstExisting([
      path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      localAppData ? path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') : ''
    ]);
  }
  if (process.platform === 'linux') {
    return findFirstExisting([
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/snap/bin/chromium'
    ]);
  }
  if (process.platform === 'darwin') {
    return findFirstExisting(['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']);
  }
  return null;
}

function findCocCocExecutable() {
  if (process.platform === 'win32') {
    var localAppData = process.env.LOCALAPPDATA || '';
    var programFiles = process.env.PROGRAMFILES || 'C:\\Program Files';
    var programFilesX86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    return findFirstExisting([
      path.join(programFiles, 'CocCoc', 'Browser', 'Application', 'browser.exe'),
      path.join(programFilesX86, 'CocCoc', 'Browser', 'Application', 'browser.exe'),
      localAppData ? path.join(localAppData, 'CocCoc', 'Browser', 'Application', 'browser.exe') : ''
    ]);
  }
  if (process.platform === 'darwin') {
    return findFirstExisting(['/Applications/CocCoc.app/Contents/MacOS/CocCoc']);
  }
  if (process.platform === 'linux') {
    return findFirstExisting(['/usr/bin/coccoc-browser', '/usr/bin/coccoc-browser-stable']);
  }
  return null;
}

function findVSCodeExecutable() {
  if (process.platform === 'win32') {
    var localAppData = process.env.LOCALAPPDATA || '';
    var programFiles = process.env.PROGRAMFILES || 'C:\\Program Files';
    return findFirstExisting([
      localAppData ? path.join(localAppData, 'Programs', 'Microsoft VS Code', 'Code.exe') : '',
      path.join(programFiles, 'Microsoft VS Code', 'Code.exe')
    ]);
  }
  if (process.platform === 'linux') {
    return findFirstExisting(['/usr/bin/code', '/snap/bin/code']);
  }
  if (process.platform === 'darwin') {
    return findFirstExisting(['/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code']);
  }
  return null;
}

function findDiscordTarget() {
  if (process.platform === 'win32') {
    var localAppData = process.env.LOCALAPPDATA || '';
    if (localAppData) {
      var updateExe = path.join(localAppData, 'Discord', 'Update.exe');
      try {
        if (fs.existsSync(updateExe)) {
          return { exe: updateExe, args: ['--processStart', 'Discord.exe'] };
        }
      } catch (e) {}
    }
    return { protocolUrl: 'discord://' };
  }
  if (process.platform === 'linux') {
    var linuxExe = findFirstExisting([
      '/usr/bin/discord',
      '/snap/bin/discord',
      '/var/lib/flatpak/exports/bin/com.discordapp.Discord'
    ]);
    if (linuxExe) return { exe: linuxExe, args: [] };
    return { fallbackUrl: 'https://discord.com/app' };
  }
  if (process.platform === 'darwin') {
    return { exe: 'open', args: ['-a', 'Discord'] };
  }
  return { fallbackUrl: 'https://discord.com/app' };
}

function getProcessNamesForApp(appKey, customTarget) {
  var key = String(appKey || '').toLowerCase().trim();
  if (key === 'chrome') return ['chrome'];
  if (key === 'coccoc') return ['browser'];
  if (key === 'discord') return ['Discord'];
  if (key === 'vscode') return ['Code'];
  if (key === 'terminal') return ['WindowsTerminal', 'powershell', 'pwsh'];
  if (customTarget) {
    var base = path.basename(String(customTarget).trim()).replace(/\.exe$/i, '');
    if (base) return [base];
  }
  return [];
}

function getProcessNamesForBrowser(browserKey) {
  var key = String(browserKey || '').toLowerCase().trim();
  if (key === 'coccoc') return ['browser'];
  if (key === 'chrome') return ['chrome'];
  return ['browser', 'chrome', 'msedge'];
}

function schedulePostFocus(processNames, delayMs, opts) {
  if (!processNames || !processNames.length) return;
  if (opts && opts.skipPostFocus) return;
  if (opts && opts.spawnRunner && !opts.focusRunner) return;
  var t = setTimeout(function () {
    focusLib.focusAppWindow(processNames, opts).catch(function () {});
  }, delayMs || 300);
  if (t.unref) t.unref();
}

function spawnDetached(spawnFn, cmd, args, opts) {
  return new Promise(function (resolve, reject) {
    var settled = false;
    var proc;
    try {
      proc = spawnFn(cmd, args || [], Object.assign({
        detached: true,
        stdio: 'ignore',
        windowsHide: false
      }, opts || {}));
    } catch (err) {
      reject(err);
      return;
    }

    if (!proc) {
      resolve({ ok: true });
      return;
    }

    proc.on('error', function (err) {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    if (typeof proc.unref === 'function') {
      proc.unref();
    }

    setTimeout(function () {
      if (!settled) {
        settled = true;
        resolve({ ok: true, pid: proc.pid || null });
      }
    }, 60);
  });
}

function launchUrlFresh(safeUrl, browserKey, focusTargets, spawnFn, opts) {
  if (browserKey === 'coccoc') {
    var coccocExe = findCocCocExecutable();
    if (coccocExe) {
      return spawnDetached(spawnFn, coccocExe, [safeUrl], { windowsHide: false }).then(function (res) {
        schedulePostFocus(focusTargets, 260, opts);
        return res;
      });
    }
  }

  if (browserKey === 'chrome') {
    var chromeExe = findChromeExecutable();
    if (chromeExe) {
      return spawnDetached(spawnFn, chromeExe, [safeUrl], { windowsHide: false }).then(function (res) {
        schedulePostFocus(focusTargets, 260, opts);
        return res;
      });
    }
  }

  if (process.platform === 'win32') {
    return spawnDetached(spawnFn, 'cmd.exe', ['/c', 'start', '', safeUrl], { windowsHide: true }).then(function (res) {
      schedulePostFocus(focusTargets, 320, opts);
      return res;
    });
  }
  if (process.platform === 'darwin') {
    return spawnDetached(spawnFn, 'open', [safeUrl]);
  }
  return spawnDetached(spawnFn, 'xdg-open', [safeUrl]);
}

function openUrlInBrowser(url, preferredBrowser, spawnFn, opts, buttonMeta) {
  var safeUrl = String(url || '').trim();
  if (!/^https?:\/\//i.test(safeUrl) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(safeUrl)) {
    return Promise.reject(new Error('URL không hợp lệ (cần bắt đầu bằng https:// hoặc http://)'));
  }

  var browserKey = String(preferredBrowser || '').toLowerCase().trim();
  var focusTargets = getProcessNamesForBrowser(browserKey);
  var allowTabFocus = !(opts && opts.disableFocus) && /^https?:\/\//i.test(safeUrl);

  if (allowTabFocus && focusTargets.length > 0 && (!opts || !opts.spawnRunner || opts.tabFocusRunner)) {
    var keywords = focusLib.extractTabKeywords(
      safeUrl,
      buttonMeta && buttonMeta.label,
      buttonMeta && buttonMeta.matchTitle
    );
    if (keywords.length > 0) {
      return focusLib.focusBrowserTab(focusTargets, keywords, opts).then(function (tabRes) {
        if (tabRes && tabRes.focused) {
          return { ok: true, focused: true, info: tabRes.info || '' };
        }
        return launchUrlFresh(safeUrl, browserKey, focusTargets, spawnFn, opts);
      });
    }
  }

  return launchUrlFresh(safeUrl, browserKey, focusTargets, spawnFn, opts);
}

function launchFreshApp(appKey, customTarget, customArgs, spawnFn, opts) {
  var key = String(appKey || '').toLowerCase().trim();

  if (key === 'chrome') {
    var chromeExe = findChromeExecutable();
    if (chromeExe) {
      return spawnDetached(spawnFn, chromeExe, customArgs || [], { windowsHide: false });
    }
    if (process.platform === 'win32') {
      return spawnDetached(spawnFn, 'cmd.exe', ['/c', 'start', '', 'chrome'], { windowsHide: true });
    }
    if (process.platform === 'darwin') {
      return spawnDetached(spawnFn, 'open', ['-a', 'Google Chrome']);
    }
    return spawnDetached(spawnFn, 'google-chrome', []);
  }

  if (key === 'coccoc') {
    var coccocExe = findCocCocExecutable();
    if (coccocExe) {
      return spawnDetached(spawnFn, coccocExe, customArgs || [], { windowsHide: false });
    }
    if (process.platform === 'win32') {
      return spawnDetached(spawnFn, 'cmd.exe', ['/c', 'start', '', 'browser'], { windowsHide: true });
    }
    return Promise.reject(new Error('Không tìm thấy trình duyệt Cốc Cốc trên máy'));
  }

  if (key === 'discord') {
    var target = findDiscordTarget();
    if (target.exe) {
      return spawnDetached(spawnFn, target.exe, target.args, { windowsHide: false });
    }
    if (target.protocolUrl) {
      return openUrlInBrowser(target.protocolUrl, '', spawnFn, opts);
    }
    return openUrlInBrowser(target.fallbackUrl || 'https://discord.com/app', 'chrome', spawnFn, opts);
  }

  if (key === 'vscode') {
    var codeExe = findVSCodeExecutable();
    if (codeExe) {
      return spawnDetached(spawnFn, codeExe, customArgs || [], { windowsHide: false });
    }
    if (process.platform === 'win32') {
      return spawnDetached(spawnFn, 'cmd.exe', ['/c', 'start', '', 'code'], { windowsHide: true });
    }
    return spawnDetached(spawnFn, 'code', []);
  }

  if (key === 'terminal') {
    if (process.platform === 'win32') {
      return spawnDetached(spawnFn, 'cmd.exe', ['/c', 'start', 'powershell.exe'], { windowsHide: true });
    }
    if (process.platform === 'darwin') {
      return spawnDetached(spawnFn, 'open', ['-a', 'Terminal']);
    }
    return spawnDetached(spawnFn, 'x-terminal-emulator', []);
  }

  var targetPath = String(customTarget || '').trim();
  if (!targetPath) {
    return Promise.reject(new Error('Thiếu đường dẫn ứng dụng (target)'));
  }

  if (process.platform === 'win32' && (!customArgs || !customArgs.length)) {
    return spawnDetached(spawnFn, 'cmd.exe', ['/c', 'start', '', targetPath], { windowsHide: true });
  }
  return spawnDetached(spawnFn, targetPath, Array.isArray(customArgs) ? customArgs : [], { windowsHide: false });
}

function launchAppPreset(appKey, customTarget, customArgs, spawnFn, opts) {
  var processNames = getProcessNamesForApp(appKey, customTarget);
  var allowFocus = !(opts && opts.disableFocus);

  if (allowFocus && processNames.length > 0 && (!opts || !opts.spawnRunner || opts.focusRunner)) {
    return focusLib.focusAppWindow(processNames, opts).then(function (focusRes) {
      if (focusRes && focusRes.focused) {
        return { ok: true, focused: true, info: focusRes.info || '' };
      }
      return launchFreshApp(appKey, customTarget, customArgs, spawnFn, opts).then(function (spawnRes) {
        schedulePostFocus(processNames, 500, opts);
        return spawnRes;
      });
    });
  }

  return launchFreshApp(appKey, customTarget, customArgs, spawnFn, opts);
}

function executeSystemAction(actionKey, spawnFn) {
  var key = String(actionKey || '').toLowerCase().trim();

  if (key === 'lock') {
    if (process.platform === 'win32') {
      return spawnDetached(spawnFn, 'rundll32.exe', ['user32.dll,LockWorkStation'], { windowsHide: true });
    }
    if (process.platform === 'linux') {
      return spawnDetached(spawnFn, 'loginctl', ['lock-session']);
    }
    return Promise.reject(new Error('Lock chưa hỗ trợ hệ điều hành này'));
  }

  if (key === 'shutdown_30' || key === 'shutdown_60') {
    var seconds = key === 'shutdown_30' ? 1800 : 3600;
    var mins = key === 'shutdown_30' ? '+30' : '+60';
    if (process.platform === 'win32') {
      return spawnDetached(spawnFn, 'shutdown.exe', ['/s', '/t', String(seconds)], { windowsHide: true });
    }
    return spawnDetached(spawnFn, 'shutdown', ['-h', mins]);
  }

  if (key === 'shutdown_cancel') {
    if (process.platform === 'win32') {
      return spawnDetached(spawnFn, 'shutdown.exe', ['/a'], { windowsHide: true });
    }
    return spawnDetached(spawnFn, 'shutdown', ['-c']);
  }

  return Promise.reject(new Error('Không hỗ trợ lệnh hệ thống: ' + key));
}

/**
 * Executes a Stream Deck button action (`url`, `app`, `cmd`, `system`, `folder`).
 * @param {object} button
 * @param {object} [options]
 */
function executeButton(button, options) {
  var opts = options || {};
  var spawnFn = opts.spawnRunner || childProcess.spawn;
  if (!button || typeof button !== 'object') {
    return Promise.reject(new Error('Invalid button definition'));
  }

  var type = String(button.type || 'url').toLowerCase();

  if (type === 'folder') {
    return Promise.resolve({ ok: true, action: 'folder', targetPageId: button.targetPageId || '' });
  }

  if (type === 'url') {
    return openUrlInBrowser(button.url || button.target, button.browser || 'chrome', spawnFn, opts, button).then(function (info) {
      return Object.assign({ ok: true, action: info && info.focused ? 'focus_tab' : 'url', target: button.url || button.target }, info);
    });
  }

  if (type === 'app') {
    return launchAppPreset(button.app || '', button.target || '', button.args || [], spawnFn, opts).then(function (info) {
      return Object.assign({ ok: true, action: info && info.focused ? 'focus' : 'app', target: button.app || button.target }, info);
    });
  }

  if (type === 'system') {
    return executeSystemAction(button.action || button.target, spawnFn).then(function (info) {
      return Object.assign({ ok: true, action: 'system', target: button.action || button.target }, info);
    });
  }

  if (type === 'cmd') {
    var cmdStr = String(button.command || button.target || '').trim();
    if (!cmdStr) {
      return Promise.reject(new Error('Lệnh không được để trống'));
    }
    if (process.platform === 'win32') {
      return spawnDetached(spawnFn, 'cmd.exe', ['/c', cmdStr], { windowsHide: true }).then(function (info) {
        return Object.assign({ ok: true, action: 'cmd', target: cmdStr }, info);
      });
    }
    return spawnDetached(spawnFn, '/bin/sh', ['-c', cmdStr]).then(function (info) {
      return Object.assign({ ok: true, action: 'cmd', target: cmdStr }, info);
    });
  }

  return Promise.reject(new Error('Không hỗ trợ loại nút: ' + type));
}

module.exports = {
  findChromeExecutable: findChromeExecutable,
  findCocCocExecutable: findCocCocExecutable,
  findVSCodeExecutable: findVSCodeExecutable,
  findDiscordTarget: findDiscordTarget,
  executeButton: executeButton
};
