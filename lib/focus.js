'use strict';

var childProcess = require('child_process');

function sanitizeProcessNames(names) {
  var list = Array.isArray(names) ? names : [names];
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var clean = String(list[i] || '').replace(/\.exe$/i, '').replace(/[^a-zA-Z0-9._-]/g, '');
    if (clean && out.indexOf(clean) < 0) out.push(clean);
  }
  return out;
}

function extractTabKeywords(url, label, explicitMatch) {
  var keys = [];
  function addKey(val) {
    var s = String(val || '').trim().toLowerCase();
    if (s.length >= 2 && keys.indexOf(s) < 0) keys.push(s);
  }

  if (explicitMatch) addKey(explicitMatch);
  if (label) addKey(label);

  try {
    var host = new URL(String(url || '')).hostname.toLowerCase().replace(/^www\./, '');
    if (host) {
      addKey(host);
      var parts = host.split('.');
      if (parts.length === 2) {
        var rootName = parts[0];
        if (rootName && rootName.length >= 3) addKey(rootName);
      } else if (parts.length >= 3) {
        var second = parts[parts.length - 2];
        var sub = parts[0];
        if (sub && ['m', 'web', 'app', 'chat', 'mail', 'www'].indexOf(sub) < 0 && sub.length >= 3) {
          addKey(sub);
        }
        if (second && ['co', 'com', 'org', 'net', 'google'].indexOf(second) < 0 && second.length >= 3) {
          addKey(second);
        }
      }
    }
  } catch (e) {}

  return keys;
}

var WIN32_FOCUS_SIG = '\'[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd); [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);\'';

/**
 * Restores (if minimized) and brings an already-running application window
 * to the foreground on Windows or Linux.
 * @param {string|string[]} processNames
 * @param {object} [options]
 */
function focusAppWindow(processNames, options) {
  var opts = options || {};
  if (typeof opts.focusRunner === 'function') {
    return Promise.resolve(opts.focusRunner(processNames));
  }

  var names = sanitizeProcessNames(processNames);
  if (!names.length) return Promise.resolve({ focused: false });

  if (process.platform === 'win32') {
    var quotedNames = names.map(function (n) { return "'" + n + "'"; }).join(',');
    var psLines = [
      '$targets = @(' + quotedNames + ')',
      '$procs = Get-Process -Name $targets -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Sort-Object { $_.MainWindowTitle.Length } -Descending',
      'if (-not $procs) { Write-Output "NOT_FOUND"; exit 0 }',
      '$p = $procs | Select-Object -First 1',
      '$sig = ' + WIN32_FOCUS_SIG,
      '$w = Add-Type -MemberDefinition $sig -Name DeckWinFocus -Namespace StreamDeck -PassThru',
      '$h = $p.MainWindowHandle',
      'if ($w::IsIconic($h)) { $w::ShowWindowAsync($h, 9) | Out-Null } else { $w::ShowWindowAsync($h, 5) | Out-Null }',
      '$w::SwitchToThisWindow($h, $true)',
      '$ws = New-Object -ComObject WScript.Shell',
      '$ws.AppActivate($p.Id) | Out-Null',
      '$w::SetForegroundWindow($h) | Out-Null',
      'Write-Output ("FOCUSED:" + $p.ProcessName + ":" + $p.Id)'
    ];

    return new Promise(function (resolve) {
      childProcess.execFile('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        psLines.join('\n')
      ], {
        timeout: 4500,
        windowsHide: true
      }, function (err, stdout) {
        if (err) {
          resolve({ focused: false, error: err.message });
          return;
        }
        var out = String(stdout || '').trim();
        if (out.indexOf('FOCUSED:') === 0) {
          resolve({ focused: true, info: out });
        } else {
          resolve({ focused: false });
        }
      });
    });
  }

  if (process.platform === 'linux') {
    return new Promise(function (resolve) {
      childProcess.execFile('wmctrl', ['-a', names[0]], { timeout: 2500 }, function (err) {
        resolve({ focused: !err });
      });
    });
  }

  return Promise.resolve({ focused: false });
}

/**
 * Searches open tabs across running browser windows (Coc Coc / Chrome) via
 * Windows UI Automation. If a tab matching any keyword is found, activates
 * that tab and brings the browser window to the foreground.
 * @param {string|string[]} browserProcessNames
 * @param {string[]} keywords
 * @param {object} [options]
 */
function focusBrowserTab(browserProcessNames, keywords, options) {
  var opts = options || {};
  if (typeof opts.tabFocusRunner === 'function') {
    return Promise.resolve(opts.tabFocusRunner(browserProcessNames, keywords));
  }

  var names = sanitizeProcessNames(browserProcessNames);
  var cleanKeys = (Array.isArray(keywords) ? keywords : []).map(function (k) {
    return String(k || '').trim().toLowerCase();
  }).filter(Boolean);

  if (!names.length || !cleanKeys.length) {
    return Promise.resolve({ focused: false });
  }

  if (process.platform === 'win32') {
    var quotedNames = names.map(function (n) { return "'" + n + "'"; }).join(',');
    var quotedKeys = cleanKeys.map(function (k) {
      return "'" + k.replace(/'/g, "''") + "'";
    }).join(',');

    var psLines = [
      '$targets = @(' + quotedNames + ')',
      '$keys = @(' + quotedKeys + ')',
      '$procs = Get-Process -Name $targets -ErrorAction SilentlyContinue',
      'if (-not $procs) { Write-Output "NOT_FOUND"; exit 0 }',
      '$pidSet = @{}',
      'foreach ($pr in $procs) { $pidSet[$pr.Id] = $true }',
      'Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes',
      '$sig = ' + WIN32_FOCUS_SIG,
      '$w = Add-Type -MemberDefinition $sig -Name DeckWinFocus -Namespace StreamDeck -PassThru',
      'function Activate-Win([IntPtr]$hwnd, [int]$procId) {',
      '  if ($w::IsIconic($hwnd)) { $w::ShowWindowAsync($hwnd, 9) | Out-Null } else { $w::ShowWindowAsync($hwnd, 5) | Out-Null }',
      '  $w::SwitchToThisWindow($hwnd, $true)',
      '  $ws = New-Object -ComObject WScript.Shell',
      '  $ws.AppActivate($procId) | Out-Null',
      '  $w::SetForegroundWindow($hwnd) | Out-Null',
      '}',
      'function Match-Title([string]$title) {',
      '  if (-not $title) { return $false }',
      '  $low = $title.ToLowerInvariant()',
      '  foreach ($k in $keys) { if ($low.Contains($k)) { return $true } }',
      '  return $false',
      '}',
      'function Find-TabItem($el, [int]$depth) {',
      '  if ($null -eq $el -or $depth -gt 14) { return $null }',
      '  $ct = $el.Current.ControlType',
      '  if ($ct -eq [System.Windows.Automation.ControlType]::Document) { return $null }',
      '  if ($ct -eq [System.Windows.Automation.ControlType]::TabItem) {',
      '    if (Match-Title $el.Current.Name) { return $el }',
      '    return $null',
      '  }',
      '  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker',
      '  $child = $walker.GetFirstChild($el)',
      '  while ($null -ne $child) {',
      '    $hit = Find-TabItem $child ($depth + 1)',
      '    if ($null -ne $hit) { return $hit }',
      '    $child = $walker.GetNextSibling($child)',
      '  }',
      '  return $null',
      '}',
      '$root = [System.Windows.Automation.AutomationElement]::RootElement',
      '$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker',
      '$win = $walker.GetFirstChild($root)',
      'while ($null -ne $win) {',
      '  $wpid = $win.Current.ProcessId',
      '  if ($pidSet.ContainsKey($wpid)) {',
      '    $hwnd = [IntPtr]$win.Current.NativeWindowHandle',
      '    if ($hwnd -ne [IntPtr]::Zero) {',
      '      if (Match-Title $win.Current.Name) {',
      '        Activate-Win $hwnd $wpid',
      '        Write-Output ("TAB_FOCUSED:" + $win.Current.Name)',
      '        exit 0',
      '      }',
      '      $wasMin = $w::IsIconic($hwnd)',
      '      if ($wasMin) { $w::ShowWindowAsync($hwnd, 9) | Out-Null; Start-Sleep -Milliseconds 120 }',
      '      $tab = Find-TabItem $win 0',
      '      if ($null -ne $tab) {',
      '        $selPat = $null',
      '        if ($tab.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$selPat)) {',
      '          $selPat.Select()',
      '        } else {',
      '          $invPat = $null',
      '          if ($tab.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$invPat)) { $invPat.Invoke() }',
      '        }',
      '        Activate-Win $hwnd $wpid',
      '        Write-Output ("TAB_FOCUSED:" + $tab.Current.Name)',
      '        exit 0',
      '      }',
      '      if ($wasMin) { $w::ShowWindowAsync($hwnd, 6) | Out-Null }',
      '    }',
      '  }',
      '  $win = $walker.GetNextSibling($win)',
      '}',
      'Write-Output "NOT_FOUND"'
    ];

    return new Promise(function (resolve) {
      childProcess.execFile('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        psLines.join('\n')
      ], {
        timeout: 6000,
        windowsHide: true
      }, function (err, stdout) {
        if (err) {
          resolve({ focused: false, error: err.message });
          return;
        }
        var out = String(stdout || '').trim();
        if (out.indexOf('TAB_FOCUSED:') === 0) {
          resolve({ focused: true, info: out });
        } else {
          resolve({ focused: false });
        }
      });
    });
  }

  return Promise.resolve({ focused: false });
}

module.exports = {
  sanitizeProcessNames: sanitizeProcessNames,
  extractTabKeywords: extractTabKeywords,
  focusAppWindow: focusAppWindow,
  focusBrowserTab: focusBrowserTab
};
