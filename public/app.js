(function () {
  'use strict';

  /* Strict ES5 frontend for iOS 12 Safari (iPhone 6) Stream Deck PWA */

  var ICONS = {
    chrome: '<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="20" fill="#4285F4"/><path d="M24 4A20 20 0 0 1 41.3 14H24a10 10 0 0 0-8.66 5L6.68 14A20 20 0 0 1 24 4z" fill="#EA4335"/><path d="M6.68 14l8.66 15A10 10 0 0 0 24 34l-8.66 9.3A20 20 0 0 1 6.68 14z" fill="#34A853"/><path d="M41.3 14A20 20 0 0 1 15.34 43.3L24 34a10 10 0 0 0 8.66-15H41.3z" fill="#FBBC05"/><circle cx="24" cy="24" r="9.5" fill="#ffffff"/><circle cx="24" cy="24" r="7" fill="#4285F4"/></svg>',
    coccoc: '<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="20" fill="#16a34a"/><circle cx="24" cy="24" r="13" fill="#4ade80"/><circle cx="24" cy="24" r="7" fill="#ffffff"/><circle cx="28" cy="20" r="2.5" fill="#16a34a"/></svg>',
    youtube: '<svg viewBox="0 0 48 48"><rect x="4" y="10" width="40" height="28" rx="8" ry="8" fill="#FF0000"/><polygon points="20,17 33,24 20,31" fill="#ffffff"/></svg>',
    discord: '<svg viewBox="0 0 48 48"><rect x="4" y="6" width="40" height="36" rx="10" ry="10" fill="#5865F2"/><path d="M33.5 16.5c-2-.9-4.1-1.5-6.3-1.9-.3.5-.6 1.2-.8 1.7-2.4-.3-4.8-.3-7.1 0-.2-.5-.5-1.2-.8-1.7-2.2.4-4.3 1-6.3 1.9-4 5.9-5.1 11.7-4.5 17.4 2.7 2 5.3 3.2 7.8 4 .6-.9 1.2-1.8 1.7-2.8-.9-.3-1.8-.8-2.6-1.3.2-.2.4-.3.6-.5 5 2.3 10.5 2.3 15.5 0 .2.2.4.3.6.5-.8.5-1.7 1-2.6 1.3.5 1 1.1 1.9 1.7 2.8 2.5-.8 5.1-2 7.8-4 .7-6.6-1.2-12.3-4.7-17.4zM19.2 29.5c-1.5 0-2.8-1.4-2.8-3.1s1.2-3.1 2.8-3.1c1.6 0 2.8 1.4 2.8 3.1 0 1.7-1.2 3.1-2.8 3.1zm9.6 0c-1.5 0-2.8-1.4-2.8-3.1s1.2-3.1 2.8-3.1c1.6 0 2.8 1.4 2.8 3.1 0 1.7-1.2 3.1-2.8 3.1z" fill="#ffffff"/></svg>',
    globe: '<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="18" fill="none" stroke="#60a5fa" stroke-width="3"/><ellipse cx="24" cy="24" rx="9" ry="18" fill="none" stroke="#60a5fa" stroke-width="2.5"/><line x1="6" y1="24" x2="42" y2="24" stroke="#60a5fa" stroke-width="2.5"/><line x1="9" y1="15" x2="39" y2="15" stroke="#60a5fa" stroke-width="2"/><line x1="9" y1="33" x2="39" y2="33" stroke="#60a5fa" stroke-width="2"/></svg>',
    app: '<svg viewBox="0 0 48 48"><rect x="7" y="7" width="15" height="15" rx="4" fill="#38bdf8"/><rect x="26" y="7" width="15" height="15" rx="4" fill="#818cf8"/><rect x="7" y="26" width="15" height="15" rx="4" fill="#34d399"/><rect x="26" y="26" width="15" height="15" rx="4" fill="#fbbf24"/></svg>',
    music: '<svg viewBox="0 0 48 48"><path d="M18 35V12l20-4v23" fill="none" stroke="#34d399" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="13" cy="36" r="5" fill="#34d399"/><circle cx="33" cy="32" r="5" fill="#34d399"/></svg>',
    chat: '<svg viewBox="0 0 48 48"><path d="M8 10h32a4 4 0 0 1 4 4v18a4 4 0 0 1-4 4H20l-9 6v-6H8a4 4 0 0 1-4-4V14a4 4 0 0 1 4-4z" fill="#38bdf8"/><circle cx="17" cy="23" r="2.5" fill="#090c12"/><circle cx="24" cy="23" r="2.5" fill="#090c12"/><circle cx="31" cy="23" r="2.5" fill="#090c12"/></svg>',
    play: '<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="19" fill="#f43f5e"/><polygon points="19,15 35,24 19,33" fill="#ffffff"/></svg>',
    code: '<svg viewBox="0 0 48 48"><polyline points="17,15 8,24 17,33" fill="none" stroke="#a78bfa" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><polyline points="31,15 40,24 31,33" fill="none" stroke="#a78bfa" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><line x1="27" y1="11" x2="21" y2="37" stroke="#60a5fa" stroke-width="3.5" stroke-linecap="round"/></svg>',
    terminal: '<svg viewBox="0 0 48 48"><rect x="5" y="9" width="38" height="30" rx="6" fill="#1e293b" stroke="#22c55e" stroke-width="3"/><polyline points="13,19 20,25 13,31" fill="none" stroke="#22c55e" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/><line x1="23" y1="31" x2="34" y2="31" stroke="#22c55e" stroke-width="3.5" stroke-linecap="round"/></svg>',
    folder: '<svg viewBox="0 0 48 48"><path d="M6 13a4 4 0 0 1 4-4h10l4 5h14a4 4 0 0 1 4 4v17a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4V13z" fill="#f59e0b"/><path d="M6 19h36v16a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4V19z" fill="#fbbf24"/></svg>',
    lock: '<svg viewBox="0 0 48 48"><rect x="10" y="21" width="28" height="20" rx="4" fill="#f59e0b"/><path d="M16 21v-5a8 8 0 0 1 16 0v5" fill="none" stroke="#fde68a" stroke-width="4" stroke-linecap="round"/><circle cx="24" cy="31" r="3" fill="#090c12"/></svg>',
    clock: '<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="18" fill="none" stroke="#fb7185" stroke-width="3.5"/><polyline points="24,13 24,24 32,28" fill="none" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    power: '<svg viewBox="0 0 48 48"><path d="M16 13a14 14 0 1 0 16 0" fill="none" stroke="#34d399" stroke-width="4" stroke-linecap="round"/><line x1="24" y1="8" x2="24" y2="23" stroke="#34d399" stroke-width="4" stroke-linecap="round"/></svg>'
  };

  var WEEKDAYS_VI = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];

  var state = {
    pin: '',
    title: 'STREAM DECK',
    pages: [],
    activePageId: '',
    prevPageId: '',
    stats: null,
    editMode: false,
    clockOpen: false,
    idleSeconds: 0,
    lastActivityAt: Date.now(),
    pomoTotalSec: 25 * 60,
    pomoRemainingSec: 25 * 60,
    pomoRunning: false,
    pomoTimer: null,
    eventSource: null,
    pollTimer: null,
    toastTimer: null,
    audioCtx: null
  };

  try {
    state.pin = window.localStorage.getItem('stream_deck_pin') || '';
    state.activePageId = window.localStorage.getItem('stream_deck_page') || '';
    state.idleSeconds = Number(window.localStorage.getItem('stream_deck_idle') || '0') || 0;
  } catch (e) {
    state.pin = '';
    state.activePageId = '';
    state.idleSeconds = 0;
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

  function pad2(n) {
    return ('0' + String(n)).slice(-2);
  }

  function markActivity() {
    state.lastActivityAt = Date.now();
  }

  function playTone(freqStart, freqEnd, durSec) {
    var AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!state.audioCtx) {
      try { state.audioCtx = new AudioCtx(); } catch (e) { return; }
    }
    if (state.audioCtx && state.audioCtx.state === 'suspended') {
      try { state.audioCtx.resume(); } catch (e2) {}
    }
    try {
      var now = state.audioCtx.currentTime;
      var osc = state.audioCtx.createOscillator();
      var gain = state.audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freqStart, now);
      osc.frequency.exponentialRampToValueAtTime(freqEnd, now + durSec);
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + durSec + 0.01);
      osc.connect(gain);
      gain.connect(state.audioCtx.destination);
      osc.start(now);
      osc.stop(now + durSec + 0.02);
    } catch (e3) {}
  }

  function playClickSound() {
    playTone(520, 180, 0.05);
  }

  function playChimeSound() {
    playTone(660, 880, 0.25);
    setTimeout(function () { playTone(880, 1174, 0.3); }, 280);
  }

  function showToast(msg, isErr) {
    var box = el('toast');
    if (state.toastTimer) clearTimeout(state.toastTimer);
    box.innerHTML = escapeHtml(msg);
    box.className = isErr ? 'toast err' : 'toast';
    state.toastTimer = setTimeout(function () {
      box.className = 'toast hidden';
    }, 1800);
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
        parsed = { error: 'Phản hồi server không hợp lệ' };
      }
      if (xhr.status === 401) {
        showPinScreen('PIN không đúng');
      }
      if (cb) cb(xhr.status, parsed);
    };
    xhr.send(body ? JSON.stringify(body) : null);
  }

  /* Page Helpers */
  function getPageById(id) {
    for (var i = 0; i < state.pages.length; i++) {
      if (state.pages[i].id === id) return state.pages[i];
    }
    return null;
  }

  function getActivePage() {
    var found = getPageById(state.activePageId);
    if (found) return found;
    if (state.pages.length > 0) {
      state.activePageId = state.pages[0].id;
      return state.pages[0];
    }
    return { id: 'home', name: 'Home', buttons: [] };
  }

  function selectPage(pageId, fromFolder) {
    var target = getPageById(pageId);
    if (!target) return;
    if (fromFolder && state.activePageId && state.activePageId !== pageId) {
      state.prevPageId = state.activePageId;
    } else if (!fromFolder) {
      state.prevPageId = '';
    }
    state.activePageId = target.id;
    try { window.localStorage.setItem('stream_deck_page', state.activePageId); } catch (e) {}
    renderPagesDock();
    renderButtons();
  }

  function stepPage(delta) {
    if (state.pages.length < 2) return;
    var idx = 0;
    for (var i = 0; i < state.pages.length; i++) {
      if (state.pages[i].id === state.activePageId) {
        idx = i;
        break;
      }
    }
    var nextIdx = idx + delta;
    if (nextIdx >= 0 && nextIdx < state.pages.length) {
      selectPage(state.pages[nextIdx].id, false);
    }
  }

  /* PIN Screen */
  var pinBuffer = '';

  function renderPinDots() {
    var out = '';
    for (var i = 0; i < pinBuffer.length; i++) out += '•';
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
        try { window.localStorage.setItem('stream_deck_pin', state.pin); } catch (e) {}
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
    el('pin-pad').addEventListener('click', function (evt) {
      var target = evt.target;
      if (!target || !target.getAttribute) return;
      var key = target.getAttribute('data-key');
      if (!key) return;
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
        if (pinBuffer.length === 4) submitPin();
      }
    });
  }

  /* Clock & Pomodoro */
  function formatPomo(sec) {
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return pad2(m) + ':' + pad2(s);
  }

  function renderClockTick() {
    var now = new Date();
    var hm = pad2(now.getHours()) + ':' + pad2(now.getMinutes());
    var sec = pad2(now.getSeconds());
    var dateStr = WEEKDAYS_VI[now.getDay()] + ', ' + pad2(now.getDate()) + '/' + pad2(now.getMonth() + 1) + '/' + String(now.getFullYear());

    el('btn-mini-clock').innerHTML = hm;
    el('clock-hm').innerHTML = hm;
    el('clock-sec').innerHTML = sec;
    el('clock-date').innerHTML = dateStr;

    if (!state.clockOpen && state.idleSeconds > 0 && el('add-modal').className.indexOf('hidden') >= 0 && el('page-modal').className.indexOf('hidden') >= 0) {
      if ((Date.now() - state.lastActivityAt) >= state.idleSeconds * 1000) {
        openDeskClock();
      }
    }
  }

  function renderPomodoro() {
    var formatted = formatPomo(state.pomoRemainingSec);
    el('pomo-big-time').innerHTML = formatted;
    var pct = state.pomoTotalSec > 0 ? Math.round((state.pomoRemainingSec / state.pomoTotalSec) * 100) : 0;
    el('pomo-progress-bar').style.width = String(Math.max(0, Math.min(100, pct))) + '%';

    var pill = el('pomo-status-pill');
    var mini = el('btn-mini-pomo');
    var startBtn = el('btn-pomo-start');

    if (state.pomoRunning) {
      pill.className = 'pomo-badge running';
      pill.innerHTML = 'Đang chạy';
      startBtn.innerHTML = 'Tạm dừng';
      mini.innerHTML = formatted;
      mini.className = 'mini-pomo-pill';
    } else {
      pill.className = 'pomo-badge';
      pill.innerHTML = state.pomoRemainingSec < state.pomoTotalSec ? 'Tạm dừng' : 'Sẵn sàng';
      startBtn.innerHTML = state.pomoRemainingSec < state.pomoTotalSec ? 'Tiếp tục' : 'Bắt đầu';
      if (state.pomoRemainingSec < state.pomoTotalSec && state.pomoRemainingSec > 0) {
        mini.innerHTML = formatted;
        mini.className = 'mini-pomo-pill';
      } else {
        mini.className = 'mini-pomo-pill hidden';
      }
    }
  }

  function togglePomodoro() {
    playClickSound();
    if (state.pomoRunning) {
      clearInterval(state.pomoTimer);
      state.pomoTimer = null;
      state.pomoRunning = false;
      renderPomodoro();
      return;
    }
    if (state.pomoRemainingSec <= 0) {
      state.pomoRemainingSec = state.pomoTotalSec;
    }
    state.pomoRunning = true;
    renderPomodoro();
    state.pomoTimer = setInterval(function () {
      if (state.pomoRemainingSec > 0) {
        state.pomoRemainingSec--;
        renderPomodoro();
      }
      if (state.pomoRemainingSec <= 0) {
        clearInterval(state.pomoTimer);
        state.pomoTimer = null;
        state.pomoRunning = false;
        renderPomodoro();
        playChimeSound();
        showToast('Hết giờ Pomodoro!', false);
      }
    }, 1000);
  }

  function setPomodoroMinutes(mins) {
    if (state.pomoTimer) {
      clearInterval(state.pomoTimer);
      state.pomoTimer = null;
    }
    state.pomoRunning = false;
    state.pomoTotalSec = mins * 60;
    state.pomoRemainingSec = state.pomoTotalSec;
    var btns = el('pomo-presets').getElementsByTagName('button');
    for (var i = 0; i < btns.length; i++) {
      var m = Number(btns[i].getAttribute('data-mins'));
      btns[i].className = (m === mins) ? 'preset-btn active' : 'preset-btn';
    }
    renderPomodoro();
  }

  function openDeskClock() {
    state.clockOpen = true;
    el('desk-clock-view').className = 'desk-clock-view';
    renderClockTick();
    renderStats();
    renderPomodoro();
  }

  function closeDeskClock() {
    state.clockOpen = false;
    markActivity();
    el('desk-clock-view').className = 'desk-clock-view hidden';
  }

  /* Rendering */
  function setConnectionStatus(connected) {
    el('conn-dot').className = connected ? 'conn-dot conn-on' : 'conn-dot conn-off';
  }

  function renderStats() {
    if (!state.stats) return;
    var cpu = Number(state.stats.cpuPercent) || 0;
    var ram = Number(state.stats.memPercent) || 0;
    el('stat-cpu').innerHTML = 'CPU ' + String(cpu) + '%';
    el('stat-ram').innerHTML = 'RAM ' + String(ram) + '%';

    el('clock-cpu-val').innerHTML = String(cpu) + '%';
    el('clock-cpu-bar').style.width = String(Math.min(100, Math.max(0, cpu))) + '%';

    var ramDetail = String(ram) + '%';
    if (state.stats.usedMemMb && state.stats.totalMemMb) {
      var usedGb = (state.stats.usedMemMb / 1024).toFixed(1);
      var totalGb = (state.stats.totalMemMb / 1024).toFixed(1);
      ramDetail = usedGb + '/' + totalGb + ' GB (' + String(ram) + '%)';
    }
    el('clock-ram-val').innerHTML = ramDetail;
    el('clock-ram-bar').style.width = String(Math.min(100, Math.max(0, ram))) + '%';
  }

  function renderPagesDock() {
    var strip = el('pages-strip');
    var active = getActivePage();
    var html = '';
    for (var i = 0; i < state.pages.length; i++) {
      var p = state.pages[i];
      var cls = (p.id === active.id) ? 'page-tab active' : 'page-tab';
      var showDel = state.editMode && state.pages.length > 1;
      html += '<div class="page-tab-wrap">' +
        '<button type="button" class="' + cls + '" data-page-id="' + escapeHtml(p.id) + '">' + escapeHtml(p.name) + '</button>' +
        (showDel ? '<button type="button" class="page-del-x" data-del-page-id="' + escapeHtml(p.id) + '">&times;</button>' : '') +
        '</div>';
    }
    strip.innerHTML = html;
  }

  function renderButtons() {
    el('deck-title').innerHTML = escapeHtml(state.title || 'STREAM DECK');
    var page = getActivePage();
    var buttons = page.buttons || [];

    var backRow = el('folder-back-row');
    if (state.prevPageId && getPageById(state.prevPageId) && state.prevPageId !== page.id) {
      var prevPage = getPageById(state.prevPageId);
      el('btn-folder-back').innerHTML = '&larr; Quay lại ' + escapeHtml(prevPage.name);
      backRow.className = 'folder-back-row';
    } else {
      backRow.className = 'folder-back-row hidden';
    }

    var grid = el('deck-grid');
    if (!buttons.length) {
      grid.innerHTML = '<div class="empty-state">Trang <strong>' + escapeHtml(page.name) + '</strong> chưa có nút nào. Bấm <strong>+ Nút</strong> ở góc trên để thêm.</div>';
      return;
    }

    var html = '';
    for (var i = 0; i < buttons.length; i++) {
      var b = buttons[i];
      var colorCls = 'color-' + (b.color || 'blue');
      var svgHtml = ICONS[b.icon] || ICONS.app;
      html += '<div class="key-slot">' +
        (state.editMode ? '<button type="button" class="key-delete-btn" data-delete-id="' + escapeHtml(b.id) + '">&times;</button>' : '') +
        '<button type="button" class="deck-key ' + escapeHtml(colorCls) + '" data-trigger-id="' + escapeHtml(b.id) + '">' +
        '<span class="key-icon">' + svgHtml + '</span>' +
        '<span class="key-label">' + escapeHtml(b.label) + '</span>' +
        (b.sub ? '<span class="key-sub">' + escapeHtml(b.sub) + '</span>' : '') +
        '</button>' +
        '</div>';
    }
    grid.innerHTML = html;
  }

  function applySnapshot(snap) {
    if (snap.title) state.title = snap.title;
    if (Array.isArray(snap.pages) && snap.pages.length) {
      state.pages = snap.pages;
    } else if (Array.isArray(snap.buttons)) {
      state.pages = [{ id: 'home', name: 'Home', buttons: snap.buttons }];
    }
    state.stats = snap.stats || null;
    renderStats();
    renderPagesDock();
    renderButtons();
  }

  function fetchState() {
    apiRequest('GET', '/api/state', null, function (status, data) {
      if (status === 200) {
        setConnectionStatus(true);
        applySnapshot(data);
      } else {
        setConnectionStatus(false);
      }
    });
  }

  function startRealtime() {
    if (state.eventSource) {
      try { state.eventSource.close(); } catch (e) {}
      state.eventSource = null;
    }
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }

    var sseUrl = '/api/events' + (state.pin ? ('?pin=' + encodeURIComponent(state.pin)) : '');
    if (window.EventSource) {
      var es = new EventSource(sseUrl);
      state.eventSource = es;

      es.onopen = function () { setConnectionStatus(true); };
      es.onerror = function () { setConnectionStatus(false); };

      es.addEventListener('snapshot', function (evt) {
        setConnectionStatus(true);
        applySnapshot(JSON.parse(evt.data));
      });

      es.addEventListener('stats', function (evt) {
        state.stats = JSON.parse(evt.data);
        renderStats();
      });

      es.addEventListener('pages_updated', function (evt) {
        var data = JSON.parse(evt.data);
        if (Array.isArray(data.pages)) {
          state.pages = data.pages;
          renderPagesDock();
          renderButtons();
        }
      });
    }

    fetchState();
    state.pollTimer = setInterval(fetchState, 8000);
  }

  /* Add Button Modal */
  function populateFolderPageOptions() {
    var sel = el('inp-folder-page');
    var active = getActivePage();
    var html = '';
    for (var i = 0; i < state.pages.length; i++) {
      var p = state.pages[i];
      if (p.id === active.id && state.pages.length > 1) continue;
      html += '<option value="' + escapeHtml(p.id) + '">' + escapeHtml(p.name) + '</option>';
    }
    if (!html && state.pages.length) {
      html = '<option value="' + escapeHtml(state.pages[0].id) + '">' + escapeHtml(state.pages[0].name) + '</option>';
    }
    sel.innerHTML = html;
  }

  function updateModalTypeFields() {
    var t = el('inp-type').value;
    var grpText = el('grp-target-text');
    var grpBrowser = el('grp-target-browser');
    var grpFolder = el('grp-target-folder');
    var grpSys = el('grp-target-system');
    var lbl = el('lbl-target');
    var inp = el('inp-target');

    grpText.className = 'form-group hidden';
    grpBrowser.className = 'form-group hidden';
    grpFolder.className = 'form-group hidden';
    grpSys.className = 'form-group hidden';

    if (t === 'folder') {
      grpFolder.className = 'form-group';
      populateFolderPageOptions();
      el('inp-icon').value = 'folder';
      el('inp-color').value = 'amber';
    } else if (t === 'system') {
      grpSys.className = 'form-group';
      el('inp-icon').value = 'power';
      el('inp-color').value = 'rose';
    } else {
      grpText.className = 'form-group';
      if (t === 'url') {
        grpBrowser.className = 'form-group';
        lbl.innerHTML = 'Địa chỉ trang web (URL)';
        inp.placeholder = 'https://www.facebook.com';
      } else if (t === 'app') {
        lbl.innerHTML = 'Đường dẫn file .exe hoặc tên app';
        inp.placeholder = 'C:\\Program Files\\...\\app.exe';
      } else {
        lbl.innerHTML = 'Câu lệnh chạy trên PC';
        inp.placeholder = 'calc.exe';
      }
    }
  }

  function openAddModal() {
    markActivity();
    var page = getActivePage();
    el('modal-page-name').innerHTML = escapeHtml(page.name);
    el('inp-label').value = '';
    el('inp-type').value = 'url';
    el('inp-target').value = '';
    el('inp-icon').value = 'globe';
    el('inp-color').value = 'blue';
    el('modal-error').className = 'modal-error hidden';
    updateModalTypeFields();
    el('add-modal').className = 'modal-backdrop';
  }

  function closeAddModal() {
    el('add-modal').className = 'modal-backdrop hidden';
  }

  function openPageModal() {
    markActivity();
    el('inp-page-name').value = '';
    el('page-modal-error').className = 'modal-error hidden';
    el('page-modal').className = 'modal-backdrop';
  }

  function closePageModal() {
    el('page-modal').className = 'modal-backdrop hidden';
  }

  function findButtonInActivePage(btnId) {
    var list = getActivePage().buttons || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === btnId) return list[i];
    }
    return null;
  }

  function bindSwipeNavigation() {
    var stage = el('deck-stage');
    var startX = 0;
    var startY = 0;
    stage.addEventListener('touchstart', function (evt) {
      markActivity();
      if (!evt.touches || evt.touches.length !== 1) return;
      startX = evt.touches[0].clientX;
      startY = evt.touches[0].clientY;
    });
    stage.addEventListener('touchend', function (evt) {
      if (!evt.changedTouches || evt.changedTouches.length !== 1) return;
      var dx = evt.changedTouches[0].clientX - startX;
      var dy = evt.changedTouches[0].clientY - startY;
      if (Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        if (dx < 0) stepPage(1);
        else stepPage(-1);
      }
    });
  }

  function bindEvents() {
    document.addEventListener('click', markActivity);

    el('btn-open-clock').addEventListener('click', openDeskClock);
    el('btn-mini-clock').addEventListener('click', openDeskClock);
    el('btn-mini-pomo').addEventListener('click', openDeskClock);
    el('btn-exit-clock').addEventListener('click', closeDeskClock);

    el('idle-clock-select').value = String(state.idleSeconds);
    el('idle-clock-select').addEventListener('change', function () {
      state.idleSeconds = Number(el('idle-clock-select').value) || 0;
      try { window.localStorage.setItem('stream_deck_idle', String(state.idleSeconds)); } catch (e) {}
      markActivity();
    });

    el('btn-pomo-start').addEventListener('click', togglePomodoro);
    el('btn-pomo-reset').addEventListener('click', function () {
      playClickSound();
      setPomodoroMinutes(Math.round(state.pomoTotalSec / 60) || 25);
    });
    el('pomo-presets').addEventListener('click', function (evt) {
      var btn = evt.target;
      if (!btn || !btn.getAttribute) return;
      var mins = Number(btn.getAttribute('data-mins'));
      if (mins > 0) {
        playClickSound();
        setPomodoroMinutes(mins);
      }
    });

    el('btn-edit-mode').addEventListener('click', function () {
      state.editMode = !state.editMode;
      var btn = el('btn-edit-mode');
      btn.className = state.editMode ? 'hdr-btn active' : 'hdr-btn';
      btn.innerHTML = state.editMode ? 'Xong' : 'Sửa';
      renderPagesDock();
      renderButtons();
    });

    el('btn-open-add').addEventListener('click', openAddModal);
    el('btn-close-modal').addEventListener('click', closeAddModal);
    el('btn-cancel-add').addEventListener('click', closeAddModal);
    el('inp-type').addEventListener('change', updateModalTypeFields);

    el('btn-add-page').addEventListener('click', openPageModal);
    el('btn-close-page-modal').addEventListener('click', closePageModal);
    el('btn-cancel-page').addEventListener('click', closePageModal);

    el('btn-folder-back').addEventListener('click', function () {
      if (state.prevPageId) {
        selectPage(state.prevPageId, false);
      }
    });

    el('btn-save-page').addEventListener('click', function () {
      var name = String(el('inp-page-name').value || '').trim();
      apiRequest('POST', '/api/pages', { name: name }, function (status, data) {
        if (status === 200 && data && data.ok) {
          state.pages = data.pages || state.pages;
          closePageModal();
          if (data.page && data.page.id) {
            selectPage(data.page.id, false);
          } else {
            renderPagesDock();
          }
          showToast('Đã tạo trang "' + name + '"', false);
        } else {
          var errBox = el('page-modal-error');
          errBox.innerHTML = escapeHtml((data && data.error) || 'Không thể tạo trang');
          errBox.className = 'modal-error';
        }
      });
    });

    el('pages-strip').addEventListener('click', function (evt) {
      var node = evt.target;
      while (node && node !== el('pages-strip')) {
        if (node.getAttribute && node.getAttribute('data-del-page-id')) {
          var delPid = node.getAttribute('data-del-page-id');
          if (!window.confirm('Xóa trang này và toàn bộ nút bên trong?')) return;
          apiRequest('DELETE', '/api/pages/' + encodeURIComponent(delPid), null, function (st, res) {
            if (st === 200 && res && res.pages) {
              state.pages = res.pages;
              renderPagesDock();
              renderButtons();
              showToast('Đã xóa trang', false);
            } else {
              showToast((res && res.error) || 'Không thể xóa trang', true);
            }
          });
          return;
        }
        if (node.getAttribute && node.getAttribute('data-page-id')) {
          playClickSound();
          selectPage(node.getAttribute('data-page-id'), false);
          return;
        }
        node = node.parentNode;
      }
    });

    el('btn-save-add').addEventListener('click', function () {
      var page = getActivePage();
      var label = String(el('inp-label').value || '').trim();
      var type = el('inp-type').value;
      var icon = el('inp-icon').value;
      var color = el('inp-color').value;

      var payload = {
        pageId: page.id,
        label: label,
        type: type,
        icon: icon,
        color: color
      };
      if (type === 'url') {
        payload.url = String(el('inp-target').value || '').trim();
        payload.browser = el('inp-browser').value;
      } else if (type === 'app') {
        payload.target = String(el('inp-target').value || '').trim();
      } else if (type === 'folder') {
        payload.targetPageId = el('inp-folder-page').value;
      } else if (type === 'system') {
        payload.action = el('inp-system-action').value;
      } else {
        payload.command = String(el('inp-target').value || '').trim();
      }

      apiRequest('POST', '/api/buttons', payload, function (status, data) {
        if (status === 200 && data && data.ok) {
          state.pages = data.pages || state.pages;
          renderPagesDock();
          renderButtons();
          closeAddModal();
          showToast('Đã thêm nút "' + label + '"', false);
        } else {
          var errBox = el('modal-error');
          errBox.innerHTML = escapeHtml((data && data.error) || 'Không thể lưu nút');
          errBox.className = 'modal-error';
        }
      });
    });

    el('deck-grid').addEventListener('click', function (evt) {
      var node = evt.target;
      while (node && node !== el('deck-grid')) {
        if (node.getAttribute && node.getAttribute('data-delete-id')) {
          var delId = node.getAttribute('data-delete-id');
          if (!window.confirm('Xóa nút này khỏi Stream Deck?')) return;
          apiRequest('DELETE', '/api/buttons/' + encodeURIComponent(delId), null, function (st, res) {
            if (st === 200 && res && res.pages) {
              state.pages = res.pages;
              renderButtons();
              showToast('Đã xóa nút', false);
            }
          });
          return;
        }
        if (node.getAttribute && node.getAttribute('data-trigger-id')) {
          if (state.editMode) return;
          var btnId = node.getAttribute('data-trigger-id');
          var tileEl = node;
          playClickSound();
          if (tileEl.className.indexOf('pressed') < 0) {
            tileEl.className += ' pressed';
          }
          setTimeout(function () {
            tileEl.className = tileEl.className.replace(/\s*pressed/g, '');
          }, 240);

          var localBtn = findButtonInActivePage(btnId);
          if (localBtn && localBtn.type === 'folder' && localBtn.targetPageId) {
            selectPage(localBtn.targetPageId, true);
            return;
          }

          apiRequest('POST', '/api/trigger/' + encodeURIComponent(btnId), {}, function (st, res) {
            if (st === 200 && res && res.button) {
              showToast('Đã chạy: ' + res.button.label, false);
            } else {
              showToast((res && res.error) || 'Lỗi khi chạy nút', true);
            }
          });
          return;
        }
        node = node.parentNode;
      }
    });

    bindSwipeNavigation();
  }

  /* Bootstrap */
  bindPinPad();
  bindEvents();
  renderClockTick();
  renderPomodoro();
  setInterval(renderClockTick, 1000);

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
