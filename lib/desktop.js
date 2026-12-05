'use strict';

var fs = require('fs');
var os = require('os');
var path = require('path');
var childProcess = require('child_process');

var NAMED_KEYS = {
  ENTER: { win: '{ENTER}', linux: 'Return' },
  ESC: { win: '{ESC}', linux: 'Escape' },
  TAB: { win: '{TAB}', linux: 'Tab' },
  CTRL_ENTER: { win: '^{ENTER}', linux: 'ctrl+Return' },
  ALT_ENTER: { win: '%{ENTER}', linux: 'alt+Return' },
  CTRL_S: { win: '^s', linux: 'ctrl+s' },
  CTRL_C: { win: '^c', linux: 'ctrl+c' },
  UP: { win: '{UP}', linux: 'Up' },
  DOWN: { win: '{DOWN}', linux: 'Down' },
  PGUP: { win: '{PGUP}', linux: 'Prior' },
  PGDN: { win: '{PGDN}', linux: 'Next' }
};

function runPowerShell(psScript, timeoutMs) {
  return new Promise(function (resolve, reject) {
    childProcess.execFile('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-STA',
      '-Command',
      psScript
    ], {
      timeout: timeoutMs || 10000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true
    }, function (err, stdout, stderr) {
      if (err) {
        var msg = String(stderr || err.message || 'PowerShell error').trim();
        if (msg.indexOf('ScriptContainedMaliciousContent') >= 0) {
          msg = 'Windows Defender (AMSI) đang chặn PowerShell chụp màn hình / điều khiển chuột phím trên máy Windows này.';
        }
        reject(new Error(msg));
        return;
      }
      resolve(String(stdout || '').trim());
    });
  });
}

function runLinuxCmd(cmd, args, timeoutMs) {
  return new Promise(function (resolve, reject) {
    childProcess.execFile(cmd, args, {
      timeout: timeoutMs || 8000,
      maxBuffer: 8 * 1024 * 1024
    }, function (err, stdout, stderr) {
      if (err) {
        reject(new Error((stderr || err.message || (cmd + ' failed')).trim()));
        return;
      }
      resolve(String(stdout || '').trim());
    });
  });
}

function captureScreen(opts) {
  var maxWidth = Math.min(1280, Math.max(320, Number((opts && opts.maxWidth) || 960)));
  var quality = Math.min(90, Math.max(30, Number((opts && opts.quality) || 58)));

  if (process.platform === 'win32') {
    var tmpJpg = path.join(os.tmpdir(), 'agy-deck-' + Date.now() + '-' + Math.floor(Math.random() * 10000) + '.jpg');
    var safePath = tmpJpg.replace(/'/g, "''");
    var ps = [
      'Add-Type -AssemblyName System.Windows.Forms,System.Drawing',
      '$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds',
      '$bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height)',
      '$g = [System.Drawing.Graphics]::FromImage($bmp)',
      '$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)',
      '$g.Dispose()',
      '$tw = [Math]::Min(' + maxWidth + ', $b.Width)',
      '$th = [int]([Math]::Round($b.Height * ($tw / [double]$b.Width)))',
      '$scaled = New-Object System.Drawing.Bitmap($tw, $th)',
      '$sg = [System.Drawing.Graphics]::FromImage($scaled)',
      '$sg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic',
      '$sg.DrawImage($bmp, 0, 0, $tw, $th)',
      '$sg.Dispose()',
      '$bmp.Dispose()',
      '$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" } | Select-Object -First 1',
      '$ep = New-Object System.Drawing.Imaging.EncoderParameters(1)',
      '$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]' + quality + ')',
      '$scaled.Save(\'' + safePath + '\', $codec, $ep)',
      '$scaled.Dispose()',
      'Write-Output ("$tw,$th," + $b.Width + "," + $b.Height)'
    ].join('; ');

    return runPowerShell(ps, 12000).then(function (dims) {
      var parts = dims.split(',');
      var buf = fs.readFileSync(tmpJpg);
      try { fs.unlinkSync(tmpJpg); } catch (e) {}
      return {
        width: Number(parts[0]) || maxWidth,
        height: Number(parts[1]) || 0,
        screenWidth: Number(parts[2]) || 0,
        screenHeight: Number(parts[3]) || 0,
        mime: 'image/jpeg',
        base64: buf.toString('base64')
      };
    }).catch(function (err) {
      try { fs.unlinkSync(tmpJpg); } catch (e) {}
      throw err;
    });
  }

  if (process.platform === 'linux') {
    var tmpFile = path.join(os.tmpdir(), 'agy-deck-screen-' + Date.now() + '.png');
    function readAndCleanup() {
      var buf = fs.readFileSync(tmpFile);
      try { fs.unlinkSync(tmpFile); } catch (e) {}
      return {
        width: 0,
        height: 0,
        screenWidth: 0,
        screenHeight: 0,
        mime: 'image/png',
        base64: buf.toString('base64')
      };
    }

    return runLinuxCmd('scrot', ['-o', tmpFile], 6000)
      .catch(function () { return runLinuxCmd('import', ['-window', 'root', tmpFile], 6000); })
      .catch(function () { return runLinuxCmd('gnome-screenshot', ['-f', tmpFile], 6000); })
      .then(readAndCleanup)
      .catch(function () {
        try { fs.unlinkSync(tmpFile); } catch (e) {}
        throw new Error('Ubuntu cần cài scrot hoặc imagemagick để chụp màn hình: sudo apt install -y scrot xdotool');
      });
  }

  return Promise.reject(new Error('Screen capture not supported on platform: ' + process.platform));
}

function clickScreen(rx, ry) {
  var nx = Math.max(0, Math.min(1, Number(rx) || 0));
  var ny = Math.max(0, Math.min(1, Number(ry) || 0));

  if (process.platform === 'win32') {
    var ps = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '$sig = \'[DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y); [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);\'',
      '$m = Add-Type -MemberDefinition $sig -Name WinMouse -Namespace DeckUtil -PassThru',
      '$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds',
      '$x = $b.X + [int]([Math]::Round(' + nx + ' * ($b.Width - 1)))',
      '$y = $b.Y + [int]([Math]::Round(' + ny + ' * ($b.Height - 1)))',
      '$m::SetCursorPos($x, $y) | Out-Null',
      '$m::mouse_event(2, 0, 0, 0, 0)',
      'Start-Sleep -Milliseconds 35',
      '$m::mouse_event(4, 0, 0, 0, 0)',
      'Write-Output ("$x,$y")'
    ].join('; ');

    return runPowerShell(ps, 8000).then(function (txt) {
      var parts = txt.split(',');
      return { ok: true, x: Number(parts[0]) || 0, y: Number(parts[1]) || 0 };
    });
  }

  if (process.platform === 'linux') {
    return runLinuxCmd('xdotool', ['getdisplaygeometry'], 4000).then(function (geom) {
      var parts = geom.trim().split(/\s+/);
      var w = Number(parts[0]) || 1920;
      var h = Number(parts[1]) || 1080;
      var x = Math.round(nx * (w - 1));
      var y = Math.round(ny * (h - 1));
      return runLinuxCmd('xdotool', ['mousemove', String(x), String(y), 'click', '1'], 4000).then(function () {
        return { ok: true, x: x, y: y };
      });
    }).catch(function () {
      throw new Error('Ubuntu cần cài xdotool để click từ xa: sudo apt install -y xdotool');
    });
  }

  return Promise.reject(new Error('Click not supported on platform: ' + process.platform));
}

function sendKey(keyName) {
  var mapping = NAMED_KEYS[String(keyName || '').toUpperCase()];
  if (!mapping) {
    return Promise.reject(new Error('Unsupported key shortcut: ' + String(keyName)));
  }

  if (process.platform === 'win32') {
    var ps = 'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait(\'' + mapping.win + '\')';
    return runPowerShell(ps, 5000).then(function () { return { ok: true }; });
  }

  if (process.platform === 'linux') {
    return runLinuxCmd('xdotool', ['key', mapping.linux], 4000)
      .then(function () { return { ok: true }; })
      .catch(function () {
        throw new Error('Ubuntu cần cài xdotool để gửi phím: sudo apt install -y xdotool');
      });
  }

  return Promise.reject(new Error('Key input not supported on platform: ' + process.platform));
}

function sendText(text, pressEnter) {
  var str = String(text || '');
  if (!str) return Promise.reject(new Error('Text cannot be empty'));

  if (process.platform === 'win32') {
    var tmpTxt = path.join(os.tmpdir(), 'agy-deck-txt-' + Date.now() + '-' + Math.floor(Math.random() * 10000) + '.txt');
    fs.writeFileSync(tmpTxt, str, 'utf8');
    var safePath = tmpTxt.replace(/'/g, "''");
    var psParts = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '$t = [System.IO.File]::ReadAllText(\'' + safePath + '\', [System.Text.Encoding]::UTF8)',
      '[System.Windows.Forms.Clipboard]::SetText($t)',
      'Start-Sleep -Milliseconds 40',
      '[System.Windows.Forms.SendKeys]::SendWait("^v")'
    ];
    if (pressEnter) {
      psParts.push('Start-Sleep -Milliseconds 40', '[System.Windows.Forms.SendKeys]::SendWait("{ENTER}")');
    }
    return runPowerShell(psParts.join('; '), 6000).then(function () {
      try { fs.unlinkSync(tmpTxt); } catch (e) {}
      return { ok: true };
    }).catch(function (err) {
      try { fs.unlinkSync(tmpTxt); } catch (e) {}
      throw err;
    });
  }

  if (process.platform === 'linux') {
    return runLinuxCmd('xdotool', ['type', '--clearmodifiers', '--', str], 5000).then(function () {
      if (pressEnter) {
        return runLinuxCmd('xdotool', ['key', 'Return'], 3000);
      }
    }).then(function () { return { ok: true }; }).catch(function () {
      throw new Error('Ubuntu cần cài xdotool để gõ văn bản: sudo apt install -y xdotool');
    });
  }

  return Promise.reject(new Error('Text input not supported on platform: ' + process.platform));
}

module.exports = {
  NAMED_KEYS: NAMED_KEYS,
  captureScreen: captureScreen,
  clickScreen: clickScreen,
  sendKey: sendKey,
  sendText: sendText
};
