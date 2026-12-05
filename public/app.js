(function () {
  'use strict';

  /* Strict ES5 frontend for iOS 12 Safari (iPhone 6) compatibility */

  var state = {
    pin: '',
    soundEnabled: false,
    relayMode: false,
    machines: [],
    selectedMachineId: '',
    mode: 'GUARD',
    pendingApprovals: [],
    sessionAllowRules: [],
    activityFeed: [],
    runs: [],
    workspaces: [],
    macros: [],
    stats: null,
    activeTab: 'deck',
    eventSource: null,
    pollTimer: null,
    countdownTimer: null,
    audioCtx: null,
    pomoSeconds: 25 * 60,
    pomoRunning: false,
    pomoTimer: null,
    lastAlertedApprovalId: ''
  };

  try {
    state.pin = window.localStorage.getItem('agy_deck_pin') || '';
    state.selectedMachineId = window.localStorage.getItem('agy_deck_machine') || '';
  } catch (e) {
    state.pin = '';
    state.selectedMachineId = '';
  }

  function el(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatTime(ts) {
    var d = new Date(ts);
    var hh = ('0' + d.getHours()).slice(-2);
    var mm = ('0' + d.getMinutes()).slice(-2);
    var ss = ('0' + d.getSeconds()).slice(-2);
    return hh + ':' + mm + ':' + ss;
  }

  function apiRequest(method, path, body, cb) {
    var xhr = new XMLHttpRequest();
    xhr.open(method, path, true);
    xhr.setRequestHeader('Content-Type', 'application/json');
    if (state.pin) {
      xhr.setRequestHeader('x-deck-pin', state.pin);
    }
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      var parsed = null;
      try {
        parsed = JSON.parse(xhr.responseText || '{}');
      } catch (e) {
        parsed = { error: 'Invalid server response' };
      }
      if (xhr.status === 401) {
        showPinScreen('PIN không đúng hoặc đã thay đổi');
      }
      if (cb) cb(xhr.status, parsed);
    };
    xhr.send(body ? JSON.stringify(body) : null);
  }

  function showDeckError(msg) {
    var box = el('deck-error');
    if (!msg) {
      box.className = 'deck-error hidden';
      box.innerHTML = '';
      return;
    }
    box.innerHTML = escapeHtml(msg);
    box.className = 'deck-error';
  }

  function findMachineById(id) {
    for (var i = 0; i < state.machines.length; i++) {
      if (state.machines[i].id === id) return state.machines[i];
    }
    return null;
  }

  function isCurrentMachineEvent(payload) {
    if (!state.relayMode) return true;
    if (payload && payload.machineId) {
      return payload.machineId === state.selectedMachineId;
    }
    return true;
  }

  /* Web Audio Alert (unlocked on first user tap on iOS 12) */
  function unlockAudio() {
    var AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!state.audioCtx) {
      try {
        state.audioCtx = new AudioCtx();
      } catch (e) {
        return;
      }
    }
    if (state.audioCtx && state.audioCtx.state === 'suspended') {
      try {
        state.audioCtx.resume();
      } catch (e2) {}
    }
  }

  function playAlertTone(isUrgent) {
    if (!state.soundEnabled) return;
    unlockAudio();
    if (!state.audioCtx) return;
    try {
      var now = state.audioCtx.currentTime;
      var osc = state.audioCtx.createOscillator();
      var gain = state.audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(isUrgent ? 880 : 660, now);
      osc.frequency.setValueAtTime(isUrgent ? 1100 : 880, now + 0.1);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
      osc.connect(gain);
      gain.connect(state.audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.26);
    } catch (e) {}
  }

  function updateSoundButton() {
    var btn = el('btn-sound');
    if (state.soundEnabled) {
      btn.className = 'sound-pill active';
      btn.innerHTML = 'Sound ON';
    } else {
      btn.className = 'sound-pill';
      btn.innerHTML = 'Mute';
    }
  }

  /* PIN Screen */
  var pinBuffer = '';

  function renderPinDots() {
    var out = '';
    for (var i = 0; i < pinBuffer.length; i++) {
      out += '•';
    }
    el('pin-dots').innerHTML = out || '----';
  }

  function showPinScreen(errText) {
    pinBuffer = '';
    renderPinDots();
    el('pin-error').innerHTML = escapeHtml(errText || '');
    el('pin-screen').className = 'overlay-screen';
  }

  function hidePinScreen() {
    el('pin-screen').className = 'overlay-screen hidden';
    el('pin-error').innerHTML = '';
  }

  function submitPin() {
    apiRequest('POST', '/api/auth/verify', { pin: pinBuffer }, function (status, data) {
      if (status === 200 && data && data.ok) {
        state.pin = pinBuffer;
        try {
          window.localStorage.setItem('agy_deck_pin', state.pin);
        } catch (e) {}
        hidePinScreen();
        startRealtime();
      } else {
        el('pin-error').innerHTML = 'Mã PIN sai, thử lại';
        pinBuffer = '';
        renderPinDots();
      }
    });
  }

  function bindPinPad() {
    var pad = el('pin-pad');
    pad.addEventListener('click', function (evt) {
      var target = evt.target;
      if (!target || !target.getAttribute) return;
      var key = target.getAttribute('data-key');
      if (!key) return;
      unlockAudio();
      if (key === 'clear') {
        pinBuffer = '';
        renderPinDots();
        return;
      }
      if (key === 'ok') {
        submitPin();
        return;
      }
      if (pinBuffer.length < 8) {
        pinBuffer += key;
        renderPinDots();
        if (pinBuffer.length === 4) {
          submitPin();
        }
      }
    });
  }

  /* Rendering */
  function setConnectionStatus(connected) {
    el('conn-dot').className = connected ? 'conn-dot conn-on' : 'conn-dot conn-off';
  }

  function renderMachines() {
    var row = el('machine-row');
    if (!state.relayMode) {
      row.className = 'machine-row hidden';
      return;
    }
    row.className = 'machine-row';
    var sel = el('machine-select');
    var pill = el('machine-status-pill');

    if (!state.machines.length) {
      sel.innerHTML = '<option value="">Chưa có PC nào kết nối Relay</option>';
      pill.className = 'machine-pill offline';
      pill.innerHTML = 'NO PC';
      return;
    }

    var html = '';
    for (var i = 0; i < state.machines.length; i++) {
      var m = state.machines[i];
      var tag = m.online ? 'ONLINE' : 'OFFLINE';
      html += '<option value="' + escapeHtml(m.id) + '">' + escapeHtml(m.name) + ' (' + tag + ')</option>';
    }
    sel.innerHTML = html;
    if (state.selectedMachineId) {
      sel.value = state.selectedMachineId;
    }

    var active = findMachineById(state.selectedMachineId);
    if (active && active.online) {
      pill.className = 'machine-pill online';
      pill.innerHTML = 'ONLINE';
    } else {
      pill.className = 'machine-pill offline';
      pill.innerHTML = 'OFFLINE';
    }
  }

  function renderMode() {
    var buttons = el('mode-strip').getElementsByTagName('button');
    for (var i = 0; i < buttons.length; i++) {
      var btn = buttons[i];
      var m = btn.getAttribute('data-mode');
      var base = 'mode-btn' + (m === 'LOCKED' ? ' mode-kill' : '');
      btn.className = (m === state.mode) ? (base + ' active') : base;
    }
  }

  function renderStats() {
    var active = state.relayMode ? findMachineById(state.selectedMachineId) : null;
    if (!state.stats) {
      el('pc-host').innerHTML = escapeHtml(active ? active.name : (state.relayMode ? 'Relay 24/7' : 'Windows'));
      el('stat-cpu').innerHTML = 'CPU --%';
      el('stat-ram').innerHTML = 'RAM --%';
      return;
    }
    el('pc-host').innerHTML = escapeHtml((active && active.name) || state.stats.hostname || 'Windows');
    el('stat-cpu').innerHTML = 'CPU ' + String(state.stats.cpuPercent) + '%';
    el('stat-ram').innerHTML = 'RAM ' + String(state.stats.memPercent) + '%';
  }

  function renderWorkspaces() {
    var sel = el('ws-select');
    var prev = sel.value;
    if (!state.workspaces.length) {
      sel.innerHTML = '<option value="">(Mặc định)</option>';
      return;
    }
    var html = '';
    for (var i = 0; i < state.workspaces.length; i++) {
      var ws = state.workspaces[i];
      html += '<option value="' + escapeHtml(ws.id) + '">' + escapeHtml(ws.name) + '</option>';
    }
    sel.innerHTML = html;
    if (prev) sel.value = prev;
  }

  function renderMacros() {
    if (state.relayMode && !state.machines.length) {
      el('macro-grid').innerHTML = '<div class="empty-msg">Chạy <code>node agent.js</code> trên PC Nhà hoặc PC Công Ty để hiện workspace và macro tại đây.</div>';
      return;
    }
    var html = '';
    for (var i = 0; i < state.macros.length; i++) {
      var m = state.macros[i];
      var colorClass = 'color-' + (m.color || 'blue');
      html += '<div class="macro-wrap">' +
        '<button type="button" class="macro-tile ' + escapeHtml(colorClass) + '" data-macro="' + escapeHtml(m.id) + '">' +
        '<span class="macro-label">' + escapeHtml(m.label) + '</span>' +
        '<span class="macro-sub">' + escapeHtml(m.sub || '') + '</span>' +
        '</button>' +
        '</div>';
    }
    el('macro-grid').innerHTML = html;
  }

  function renderRuns() {
    var container = el('runs-list');
    if (!state.runs.length) {
      container.innerHTML = '<div class="empty-msg">Chưa có lệnh Antigravity nào chạy từ Deck.</div>';
      el('live-badge').className = 'nav-badge hidden';
      return;
    }
    var runningCount = 0;
    var html = '';
    for (var i = 0; i < state.runs.length; i++) {
      var r = state.runs[i];
      if (r.status === 'running') runningCount++;
      var statusCls = 'status-' + (r.status || 'running');
      var linesText = (r.lines || []).join('\n');
      html += '<div class="run-card">' +
        '<div class="run-head">' +
        '<span class="run-status ' + escapeHtml(statusCls) + '">' + escapeHtml(r.status) + '</span>' +
        '<div class="run-title">' + escapeHtml(r.label) + '</div>' +
        '<div class="run-meta">' + escapeHtml(r.workspaceName) + ' • ' + formatTime(r.startedAt) + '</div>' +
        '</div>' +
        '<pre class="run-log">' + escapeHtml(linesText) + '</pre>' +
        (r.status === 'running'
          ? '<button type="button" class="btn-cancel-run" data-cancel-run="' + escapeHtml(r.id) + '">Cancel Run</button>'
          : '') +
        '</div>';
    }
    container.innerHTML = html;
    if (runningCount > 0) {
      el('live-badge').innerHTML = String(runningCount);
      el('live-badge').className = 'nav-badge';
    } else {
      el('live-badge').className = 'nav-badge hidden';
    }
  }

  function renderActivity() {
    var container = el('activity-list');
    if (!state.activityFeed.length) {
      container.innerHTML = '<div class="empty-msg">Chưa có sự kiện hook nào.</div>';
      return;
    }
    var html = '';
    for (var i = 0; i < state.activityFeed.length; i++) {
      var evt = state.activityFeed[i];
      html += '<div class="act-card">' +
        '<div class="act-top">' +
        '<span class="act-time">' + formatTime(evt.ts) + '</span>' +
        '<span class="act-title">' + escapeHtml(evt.title) + '</span>' +
        '</div>' +
        (evt.detail ? '<div class="act-detail">' + escapeHtml(evt.detail) + '</div>' : '') +
        '</div>';
    }
    container.innerHTML = html;
  }

  function renderRules() {
    var container = el('rules-list');
    if (!state.sessionAllowRules.length) {
      container.innerHTML = '<div class="empty-msg">Chưa có rule cho phép tạm thời nào.</div>';
      return;
    }
    var html = '';
    for (var i = 0; i < state.sessionAllowRules.length; i++) {
      html += '<span class="rule-chip">' + escapeHtml(state.sessionAllowRules[i]) + '</span>';
    }
    container.innerHTML = html;
  }

  function renderApprovalModal() {
    var queue = state.pendingApprovals;
    var modal = el('approval-modal');
    var banner = el('pending-banner');
    var shell = el('app-shell');

    if (!queue.length) {
      modal.className = 'approval-modal hidden';
      banner.className = 'pending-banner hidden';
      shell.className = 'app-shell';
      if (state.countdownTimer) {
        clearInterval(state.countdownTimer);
        state.countdownTimer = null;
      }
      return;
    }

    var item = queue[0];
    if (state.lastAlertedApprovalId !== item.id) {
      state.lastAlertedApprovalId = item.id;
      playAlertTone(item.risk === 'HIGH');
    }

    banner.className = 'pending-banner';
    shell.className = 'app-shell has-banner';
    var machinePrefix = item.machineName ? ('[' + item.machineName + '] ') : '';
    el('pending-banner-text').innerHTML = 'Chờ duyệt (' + String(queue.length) + '): ' + escapeHtml(machinePrefix + item.toolName);

    var riskCls = 'badge badge-' + String(item.risk || 'MEDIUM').toLowerCase();
    el('apr-risk').className = riskCls;
    el('apr-risk').innerHTML = escapeHtml(item.risk);

    var machBadge = el('apr-machine');
    if (item.machineName) {
      machBadge.className = 'apr-machine';
      machBadge.innerHTML = escapeHtml(item.machineName);
    } else {
      machBadge.className = 'apr-machine hidden';
      machBadge.innerHTML = '';
    }

    el('apr-tool').innerHTML = escapeHtml(item.toolName);
    el('apr-queue').innerHTML = queue.length > 1 ? ('1 / ' + String(queue.length)) : '';
    el('apr-title').innerHTML = escapeHtml(item.title);
    el('apr-meta').innerHTML = escapeHtml((item.cwd || '') + (item.lastUserInput ? ' • "' + item.lastUserInput + '"' : ''));
    el('apr-detail').innerHTML = escapeHtml(item.detail);

    var allowSimBtn = el('btn-allow-session');
    if (item.risk === 'HIGH') {
      allowSimBtn.className = 'btn-sub hidden';
    } else {
      allowSimBtn.className = 'btn-sub';
      allowSimBtn.innerHTML = 'Allow Similar: ' + escapeHtml(item.ruleKey);
    }

    modal.className = 'approval-modal';

    if (state.countdownTimer) clearInterval(state.countdownTimer);
    function updateCountdown() {
      var remaining = Math.max(0, item.expiresAt - Date.now());
      var pct = item.timeoutMs > 0 ? Math.round((remaining / item.timeoutMs) * 100) : 0;
      el('apr-timer-bar').style.width = String(Math.max(0, Math.min(100, pct))) + '%';
      el('apr-timer-text').innerHTML = 'Tự chuyển về máy tính sau ' + String(Math.ceil(remaining / 1000)) + 's';
    }
    updateCountdown();
    state.countdownTimer = setInterval(updateCountdown, 500);
  }

  function applySnapshot(snap) {
    state.relayMode = Boolean(snap.relayMode);
    state.machines = snap.machines || [];
    if (state.relayMode) {
      if (state.selectedMachineId && findMachineById(state.selectedMachineId)) {
        // Keep current user selection when it still exists
      } else {
        state.selectedMachineId = snap.activeMachineId || (state.machines[0] ? state.machines[0].id : '');
      }
      if (snap.activeMachineId && state.selectedMachineId && snap.activeMachineId !== state.selectedMachineId) {
        fetchState();
        return;
      }
    }

    state.mode = snap.mode || 'GUARD';
    state.pendingApprovals = snap.pendingApprovals || [];
    state.sessionAllowRules = snap.sessionAllowRules || [];
    state.activityFeed = snap.activityFeed || [];
    state.runs = snap.runs || [];
    state.workspaces = snap.workspaces || [];
    state.macros = snap.macros || [];
    state.stats = snap.stats || null;

    renderMachines();
    renderMode();
    renderStats();
    renderWorkspaces();
    renderMacros();
    renderRuns();
    renderActivity();
    renderRules();
    renderApprovalModal();
  }

  /* SSE & Polling Fallback */
  function startRealtime() {
    if (state.eventSource) {
      try { state.eventSource.close(); } catch (e) {}
      state.eventSource = null;
    }
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }

    var params = [];
    if (state.pin) params.push('pin=' + encodeURIComponent(state.pin));
    if (state.selectedMachineId) params.push('machineId=' + encodeURIComponent(state.selectedMachineId));
    var sseUrl = '/api/events' + (params.length ? ('?' + params.join('&')) : '');

    if (window.EventSource) {
      var es = new EventSource(sseUrl);
      state.eventSource = es;

      es.onopen = function () {
        setConnectionStatus(true);
      };
      es.onerror = function () {
        setConnectionStatus(false);
      };

      es.addEventListener('snapshot', function (evt) {
        setConnectionStatus(true);
        applySnapshot(JSON.parse(evt.data));
      });

      es.addEventListener('machines_updated', function (evt) {
        var data = JSON.parse(evt.data);
        var prevHadNone = !state.machines.length;
        state.machines = data.machines || [];
        if (prevHadNone && state.machines.length) {
          state.selectedMachineId = state.machines[0].id;
          fetchState();
          return;
        }
        renderMachines();
      });

      es.addEventListener('stats', function (evt) {
        var msg = JSON.parse(evt.data);
        if (!isCurrentMachineEvent(msg)) return;
        state.stats = msg;
        renderStats();
      });

      es.addEventListener('mode_changed', function (evt) {
        var msg = JSON.parse(evt.data);
        if (!isCurrentMachineEvent(msg)) return;
        state.mode = msg.mode;
        renderMode();
      });

      es.addEventListener('approval_requested', function (evt) {
        var apr = JSON.parse(evt.data);
        var exists = false;
        for (var i = 0; i < state.pendingApprovals.length; i++) {
          if (state.pendingApprovals[i].id === apr.id) exists = true;
        }
        if (!exists) state.pendingApprovals.push(apr);
        renderApprovalModal();
      });

      es.addEventListener('approval_resolved', function (evt) {
        var info = JSON.parse(evt.data);
        var next = [];
        for (var i = 0; i < state.pendingApprovals.length; i++) {
          if (state.pendingApprovals[i].id !== info.id) {
            next.push(state.pendingApprovals[i]);
          }
        }
        state.pendingApprovals = next;
        if (info.sessionAllowRules && isCurrentMachineEvent(info)) {
          state.sessionAllowRules = info.sessionAllowRules;
          renderRules();
        }
        renderApprovalModal();
      });

      es.addEventListener('rules_cleared', function (evt) {
        var msg = JSON.parse(evt.data || '{}');
        if (!isCurrentMachineEvent(msg)) return;
        state.sessionAllowRules = [];
        renderRules();
      });

      es.addEventListener('activity', function (evt) {
        var item = JSON.parse(evt.data);
        if (!isCurrentMachineEvent(item)) return;
        state.activityFeed.unshift(item);
        if (state.activityFeed.length > 80) state.activityFeed.length = 80;
        renderActivity();
      });

      es.addEventListener('run_updated', function (evt) {
        var updated = JSON.parse(evt.data);
        if (!isCurrentMachineEvent(updated)) return;
        var replaced = false;
        for (var i = 0; i < state.runs.length; i++) {
          if (state.runs[i].id === updated.id) {
            state.runs[i] = updated;
            replaced = true;
            break;
          }
        }
        if (!replaced) state.runs.unshift(updated);
        renderRuns();
      });

      es.addEventListener('run_line', function (evt) {
        var msg = JSON.parse(evt.data);
        if (!isCurrentMachineEvent(msg)) return;
        for (var i = 0; i < state.runs.length; i++) {
          if (state.runs[i].id === msg.id) {
            state.runs[i].lines.push(msg.line);
            renderRuns();
            break;
          }
        }
      });
    }

    /* Safety polling in case iOS 12 pauses background SSE */
    fetchState();
    state.pollTimer = setInterval(fetchState, 6000);
  }

  function fetchState() {
    var path = '/api/state' + (state.selectedMachineId ? ('?machineId=' + encodeURIComponent(state.selectedMachineId)) : '');
    apiRequest('GET', path, null, function (status, data) {
      if (status === 200) {
        setConnectionStatus(true);
        applySnapshot(data);
      } else {
        setConnectionStatus(false);
      }
    });
  }

  /* Actions */
  function decideCurrent(decision, allowSession, reason) {
    if (!state.pendingApprovals.length) return;
    var current = state.pendingApprovals[0];
    apiRequest('POST', '/api/approvals/' + encodeURIComponent(current.id) + '/decide', {
      decision: decision,
      allowSession: Boolean(allowSession),
      reason: reason || ''
    }, function (status) {
      if (status === 200 || status === 404) {
        state.pendingApprovals.shift();
        renderApprovalModal();
      }
    });
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    var panels = ['deck', 'live', 'rules'];
    for (var i = 0; i < panels.length; i++) {
      var name = panels[i];
      el('tab-' + name).className = (name === tabName) ? 'tab-panel active' : 'tab-panel';
    }
    var navBtns = document.getElementsByClassName('nav-btn');
    for (var j = 0; j < navBtns.length; j++) {
      var btn = navBtns[j];
      var t = btn.getAttribute('data-tab');
      btn.className = (t === tabName) ? 'nav-btn active' : 'nav-btn';
    }
  }

  function formatPomo(sec) {
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return ('0' + m).slice(-2) + ':' + ('0' + s).slice(-2);
  }

  function bindEvents() {
    el('machine-select').addEventListener('change', function () {
      state.selectedMachineId = el('machine-select').value;
      try {
        window.localStorage.setItem('agy_deck_machine', state.selectedMachineId);
      } catch (e) {}
      showDeckError('');
      fetchState();
    });

    el('mode-strip').addEventListener('click', function (evt) {
      var btn = evt.target;
      if (!btn || !btn.getAttribute) return;
      var mode = btn.getAttribute('data-mode');
      if (!mode) return;
      unlockAudio();
      apiRequest('POST', '/api/mode', {
        mode: mode,
        machineId: state.selectedMachineId || undefined
      }, function (status, data) {
        if (status === 200 && data && data.mode) {
          state.mode = data.mode;
          renderMode();
        }
      });
    });

    el('btn-sound').addEventListener('click', function () {
      state.soundEnabled = !state.soundEnabled;
      updateSoundButton();
      if (state.soundEnabled) {
        playAlertTone(false);
      }
    });

    el('btn-allow').addEventListener('click', function () {
      unlockAudio();
      decideCurrent('allow', false, '');
    });

    el('btn-deny').addEventListener('click', function () {
      unlockAudio();
      decideCurrent('deny', false, 'Denied from iPhone Deck');
    });

    el('btn-allow-session').addEventListener('click', function () {
      unlockAudio();
      decideCurrent('allow', true, '');
    });

    el('btn-deny-safe').addEventListener('click', function () {
      unlockAudio();
      decideCurrent('deny', false, 'Denied from iPhone Deck: Please use a safer or read-only approach.');
    });

    el('btn-open-approval').addEventListener('click', function () {
      renderApprovalModal();
    });

    el('macro-grid').addEventListener('click', function (evt) {
      var node = evt.target;
      while (node && node !== el('macro-grid')) {
        if (node.getAttribute && node.getAttribute('data-macro')) {
          var macroId = node.getAttribute('data-macro');
          unlockAudio();
          showDeckError('');
          apiRequest('POST', '/api/run', {
            machineId: state.selectedMachineId || undefined,
            macroId: macroId,
            workspaceId: el('ws-select').value
          }, function (status, data) {
            if (status === 200) {
              switchTab('live');
            } else if (data && data.error) {
              showDeckError(data.error);
            }
          });
          return;
        }
        node = node.parentNode;
      }
    });

    el('btn-run-prompt').addEventListener('click', function () {
      var prompt = String(el('prompt-input').value || '').trim();
      if (!prompt) return;
      unlockAudio();
      showDeckError('');
      apiRequest('POST', '/api/run', {
        machineId: state.selectedMachineId || undefined,
        prompt: prompt,
        workspaceId: el('ws-select').value,
        mode: el('agy-mode-select').value
      }, function (status, data) {
        if (status === 200) {
          el('prompt-input').value = '';
          switchTab('live');
        } else if (data && data.error) {
          showDeckError(data.error);
        }
      });
    });

    el('runs-list').addEventListener('click', function (evt) {
      var target = evt.target;
      if (!target || !target.getAttribute) return;
      var runId = target.getAttribute('data-cancel-run');
      if (runId) {
        apiRequest('POST', '/api/runs/' + encodeURIComponent(runId) + '/cancel', {
          machineId: state.selectedMachineId || undefined
        });
      }
    });

    el('btn-refresh').addEventListener('click', fetchState);

    el('btn-clear-rules').addEventListener('click', function () {
      apiRequest('POST', '/api/rules/clear', {
        machineId: state.selectedMachineId || undefined
      });
    });

    el('btn-test-beep').addEventListener('click', function () {
      state.soundEnabled = true;
      updateSoundButton();
      playAlertTone(true);
    });

    el('btn-logout-pin').addEventListener('click', function () {
      state.pin = '';
      try { window.localStorage.removeItem('agy_deck_pin'); } catch (e) {}
      showPinScreen('');
    });

    var navBtns = document.getElementsByClassName('nav-btn');
    for (var i = 0; i < navBtns.length; i++) {
      navBtns[i].addEventListener('click', function (evt) {
        var node = evt.currentTarget;
        var tab = node.getAttribute('data-tab');
        if (tab) switchTab(tab);
      });
    }

    el('btn-pomo-toggle').addEventListener('click', function () {
      if (state.pomoRunning) {
        clearInterval(state.pomoTimer);
        state.pomoRunning = false;
        el('btn-pomo-toggle').innerHTML = 'Resume';
      } else {
        state.pomoRunning = true;
        el('btn-pomo-toggle').innerHTML = 'Pause';
        state.pomoTimer = setInterval(function () {
          if (state.pomoSeconds > 0) {
            state.pomoSeconds--;
            el('pomo-display').innerHTML = formatPomo(state.pomoSeconds);
          } else {
            clearInterval(state.pomoTimer);
            state.pomoRunning = false;
            el('btn-pomo-toggle').innerHTML = 'Start 25m';
            playAlertTone(true);
          }
        }, 1000);
      }
    });

    el('btn-pomo-reset').addEventListener('click', function () {
      if (state.pomoTimer) clearInterval(state.pomoTimer);
      state.pomoRunning = false;
      state.pomoSeconds = 25 * 60;
      el('pomo-display').innerHTML = formatPomo(state.pomoSeconds);
      el('btn-pomo-toggle').innerHTML = 'Start 25m';
    });
  }

  /* Bootstrap */
  bindPinPad();
  bindEvents();
  updateSoundButton();

  apiRequest('GET', '/api/health', null, function (status, info) {
    if (status === 200 && info && info.pinRequired && !state.pin) {
      showPinScreen('');
      return;
    }
    if (status === 200 && info && info.pinRequired && state.pin) {
      apiRequest('POST', '/api/auth/verify', { pin: state.pin }, function (vStatus, vData) {
        if (vStatus === 200 && vData && vData.ok) {
          startRealtime();
        } else {
          showPinScreen('');
        }
      });
      return;
    }
    startRealtime();
  });
})();
