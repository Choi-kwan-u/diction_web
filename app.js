(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var big = $('big'), live = $('live'), ring = $('ring'), stage = $('stage'), log = $('log');
  var mic = $('mic'), lang = $('lang'), soundBtn = $('sound'), typeBox = $('type'), msg = $('msg');
  var cv = $('fx'), ctx = cv.getContext('2d');
  var COLORS = ['#ff3d8b', '#35e0ff', '#ffd23f'];
  var calm = window.matchMedia('(prefers-reduced-motion:reduce)').matches;

  var RECENT_MAX = 30;                 // 화면 아래 "최근 문장"에 보여 줄 개수
  var COMBO_GAP_MS = 2000;             // 이 시간 안에 다음 단어가 오면 콤보 유지
  var STORE_KEY = 'diction_said_v1';   // 전체 기록 저장 키 (이 브라우저에만 저장)
  var SOUND_KEY = 'diction_sound_v1';  // 소리 켜짐/꺼짐 저장 키

  var shown = 0, lastTok = '', chars = 0, combo = 0, lastT = 0, colorIdx = 0, stamps = [];

  // ================= 전체 기록 (지금까지 말한 것) =================
  var said = [];
  try { said = JSON.parse(localStorage.getItem(STORE_KEY)) || []; } catch (_) { said = []; }
  if (!Array.isArray(said)) said = [];

  function saveSaid() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(said)); } catch (_) { /* 저장 못 해도 화면은 동작 */ }
  }
  function countChars(text) { return Array.from(text.replace(/\s+/g, '')).length; }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function stamp(t) {
    var d = new Date(t);
    return pad(d.getMonth() + 1) + '/' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function addRecent(text) {
    var li = document.createElement('li');
    li.textContent = text;
    log.insertBefore(li, log.firstChild);
    while (log.children.length > RECENT_MAX) log.removeChild(log.lastChild);
  }
  function refreshCount() { $('allCount').textContent = said.length; }
  function remember(text) {
    said.push({ t: Date.now(), text: text });
    saveSaid();
    addRecent(text);
    refreshCount();
  }
  function renderAll() {
    var list = $('allList');
    list.textContent = '';
    var total = 0;
    said.forEach(function (s) {
      total += countChars(s.text);
      var li = document.createElement('li');
      var tm = document.createElement('time');
      tm.textContent = stamp(s.t);
      tm.dateTime = new Date(s.t).toISOString();
      var p = document.createElement('span');
      p.textContent = s.text;
      li.appendChild(tm); li.appendChild(p);
      list.appendChild(li);
    });
    $('allSummary').textContent = '문장 ' + said.length + '개 · 글자 ' + total + '자';
    list.scrollTop = list.scrollHeight;
  }

  // 저장돼 있던 기록을 최근 문장에 복원
  said.slice(-RECENT_MAX).forEach(function (s) { addRecent(s.text); });
  refreshCount();

  var dlg = $('all'), clearBtn = $('clearAll'), copyBtn = $('copyAll');
  function disarm() { clearBtn.classList.remove('armed'); clearBtn.textContent = '전체 지우기'; }
  $('openAll').addEventListener('click', function () {
    disarm(); copyBtn.textContent = '전체 복사';
    renderAll();
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    $('allList').scrollTop = $('allList').scrollHeight;
  });
  $('closeAll').addEventListener('click', function () {
    if (dlg.close) dlg.close(); else dlg.removeAttribute('open');
  });
  dlg.addEventListener('click', function (e) { if (e.target === dlg && dlg.close) dlg.close(); });
  copyBtn.addEventListener('click', function () {
    var text = said.map(function (s) { return s.text; }).join('\n');
    if (!text) { copyBtn.textContent = '복사할 문장이 없습니다'; return; }
    navigator.clipboard.writeText(text).then(
      function () { copyBtn.textContent = '복사했습니다'; },
      function () { copyBtn.textContent = '복사하지 못했습니다'; }
    );
  });
  clearBtn.addEventListener('click', function () {
    if (!clearBtn.classList.contains('armed')) {   // 두 번 눌러야 지워짐
      clearBtn.classList.add('armed');
      clearBtn.textContent = '한 번 더 누르면 모두 삭제';
      return;
    }
    said = []; saveSaid();
    log.textContent = '';
    refreshCount(); renderAll(); disarm();
  });

  // ================= 효과음 (빠빱) =================
  // 파일 없이 Web Audio로 합성한다. 콤보가 이어질수록 5음 음계를 따라 음이 올라간다.
  var SCALE = [523.25, 587.33, 659.25, 783.99, 880.00, 1046.50, 1174.66, 1318.51];
  var AC = window.AudioContext || window.webkitAudioContext;
  var actx = null, soundOn = true;
  try { soundOn = localStorage.getItem(SOUND_KEY) !== 'off'; } catch (_) { /* 기본값 유지 */ }

  function showSound() {
    soundBtn.setAttribute('aria-pressed', soundOn ? 'true' : 'false');
    soundBtn.textContent = soundOn ? '소리 켜짐' : '소리 꺼짐';
  }
  function wakeAudio() {                         // 브라우저 정책상 클릭·키 입력 안에서만 켤 수 있다
    if (!AC || !soundOn) return;
    try {
      if (!actx) actx = new AC();
      if (actx.state === 'suspended') actx.resume();
    } catch (_) { actx = null; }
  }
  function note(freq, at, dur, vol) {
    var o = actx.createOscillator(), g = actx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(freq, at);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g); g.connect(actx.destination);
    o.start(at); o.stop(at + dur + 0.02);
  }
  function blip(step) {
    if (!soundOn || !actx || actx.state !== 'running') return;
    var f = SCALE[step % SCALE.length], t = actx.currentTime;
    note(f, t, 0.07, 0.16);                      // 빠
    note(f * 1.5, t + 0.065, 0.11, 0.13);        // 빱 (5도 위)
  }
  if (!AC) { soundBtn.hidden = true; }
  showSound();
  soundBtn.addEventListener('click', function () {
    soundOn = !soundOn;
    try { localStorage.setItem(SOUND_KEY, soundOn ? 'on' : 'off'); } catch (_) { /* 저장 못 해도 동작 */ }
    showSound();
    wakeAudio();
    if (soundOn) blip(0);                        // 켰을 때 한 번 들려줌
  });

  // ================= 텍스트 → 이펙트 =================
  // 인식 결과가 들어오는 유일한 입구. 다른 인식기(예: 음소 서버)를 붙일 때도 이 함수만 부르면 된다.
  function feed(text, isFinal) {
    text = (text || '').trim();
    var toks = text ? text.split(/\s+/) : [];
    if (toks.length > shown) {
      for (var i = shown; i < toks.length; i++) {
        var n = Array.from(toks[i]).length;
        chars += n;
        stamps.push({ t: performance.now(), n: n });
        queue.push(toks[i]);
      }
      lastTok = toks[toks.length - 1];
      $('chars').textContent = chars;
      drain();
    } else if (toks.length && toks.length === shown && toks[toks.length - 1] !== lastTok) {
      retext(toks[toks.length - 1]);            // 인식기가 마지막 단어를 고친 경우
    }
    shown = toks.length;
    live.textContent = isFinal ? '' : text;
    if (isFinal) {
      if (text) remember(text);
      shown = 0; lastTok = '';
    }
  }
  function paint(tok) {
    big.classList.remove('idle');
    big.textContent = '';
    Array.from(tok).forEach(function (ch, i) {
      var s = document.createElement('span');
      s.textContent = ch;
      s.style.animationDelay = (i * 35) + 'ms';
      big.appendChild(s);
    });
  }
  // 인식기가 여러 단어를 한꺼번에 주면("너를 위해") 마지막 단어만 보이므로, 줄을 세워 하나씩 띄운다.
  var queue = [], draining = false;
  function drain() {
    if (draining) return;
    draining = true;
    (function next() {
      if (!queue.length) { draining = false; return; }
      hit(queue.shift());
      setTimeout(next, Math.max(70, Math.min(170, 700 / (queue.length + 1))));
    })();
  }
  function hit(tok) {
    var now = performance.now();
    combo = (now - lastT < COMBO_GAP_MS) ? combo + 1 : 1;
    lastT = now;
    var n = Array.from(tok).length;
    var c = COLORS[colorIdx++ % COLORS.length];
    if (!calm && !big.classList.contains('idle')) {   // 이전 단어는 위로 날아가며 사라짐
      var g = document.createElement('div');
      g.className = 'ghost';
      g.textContent = big.textContent;
      g.style.setProperty('--c', big.style.getPropertyValue('--c'));
      stage.appendChild(g);
      g.addEventListener('animationend', function () { g.remove(); });
    }
    big.style.setProperty('--c', c);
    paint(tok);
    ring.style.setProperty('--c', c);
    ring.classList.remove('pulse'); void ring.offsetWidth; ring.classList.add('pulse');
    burst(c, Math.min(14 + n * 5, 60));
    blip(combo - 1);
    var cb = $('combo');
    cb.textContent = combo;
    cb.classList.remove('bump'); void cb.offsetWidth; cb.classList.add('bump');
  }
  function retext(tok) {
    chars += Array.from(tok).length - Array.from(lastTok).length;
    $('chars').textContent = chars;
    if (queue.length) queue[queue.length - 1] = tok;   // 아직 안 띄운 단어면 줄에서 바꿔 둔다
    else big.textContent = tok;                 // 고쳐진 글자는 이펙트 없이 교체
    lastTok = tok;
  }
  setInterval(function () {
    var now = performance.now();
    stamps = stamps.filter(function (s) { return now - s.t < 4000; });
    var sum = stamps.reduce(function (a, s) { return a + s.n; }, 0);
    $('speed').textContent = (sum / 4).toFixed(1);
    if (combo && now - lastT >= COMBO_GAP_MS) { combo = 0; $('combo').textContent = 0; }
  }, 250);

  // ================= 파티클 =================
  var parts = [], running = false;
  function size() {
    var r = stage.getBoundingClientRect(), d = window.devicePixelRatio || 1;
    cv.width = r.width * d; cv.height = r.height * d;
    ctx.setTransform(d, 0, 0, d, 0, 0);
  }
  size();
  window.addEventListener('resize', size);
  function burst(color, count) {
    if (calm) return;
    var r = stage.getBoundingClientRect(), x = r.width / 2, y = r.height * 0.45;
    for (var i = 0; i < count; i++) {
      var a = Math.random() * Math.PI * 2, v = 3 + Math.random() * 9;
      parts.push({
        x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 2, life: 1,
        s: 3 + Math.random() * 6, c: Math.random() < 0.75 ? color : '#f4efff', rot: Math.random() * 6
      });
    }
    if (!running) { running = true; requestAnimationFrame(tick); }
  }
  function tick() {
    var r = stage.getBoundingClientRect();
    ctx.clearRect(0, 0, r.width, r.height);
    parts = parts.filter(function (p) { return p.life > 0; });
    parts.forEach(function (p) {
      p.x += p.vx; p.y += p.vy; p.vy += 0.28; p.vx *= 0.985; p.life -= 0.022; p.rot += 0.2;
      ctx.save();
      ctx.globalAlpha = Math.max(p.life, 0);
      ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.fillStyle = p.c;
      ctx.fillRect(-p.s / 2, -p.s / 2, p.s, p.s);
      ctx.restore();
    });
    if (parts.length) requestAnimationFrame(tick);
    else { running = false; ctx.clearRect(0, 0, r.width, r.height); }
  }

  // ================= 직접 입력 =================
  var enterWaiting = false;
  function submitTyped() { feed(typeBox.value, true); typeBox.value = ''; }
  typeBox.addEventListener('input', function () { feed(typeBox.value, false); });
  typeBox.addEventListener('keydown', function (e) {
    wakeAudio();
    if (e.key !== 'Enter' && e.keyCode !== 13) return;
    if (e.isComposing) { enterWaiting = true; return; }   // 한글 조합 중 Enter: 조합이 끝나면 확정
    submitTyped();
  });
  typeBox.addEventListener('compositionend', function () {
    if (!enterWaiting) return;
    enterWaiting = false;
    setTimeout(submitTyped, 0);
  });

  // ================= 마이크 (브라우저 내장 음성 인식) =================
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var rec = null, listening = false, wantOn = false;

  function setMic(on) {
    listening = on;
    mic.classList.toggle('on', on);
    mic.textContent = on ? '듣는 중 · 끄기' : '마이크 켜기';
  }

  if (!SR) {
    mic.textContent = '마이크 사용 불가';
    lang.hidden = true;
    msg.textContent = '이 브라우저에서는 음성 인식을 쓸 수 없습니다. 크롬이나 엣지에서 열거나 아래 입력칸을 써 보세요.';
    return;
  }

  rec = new SR();
  rec.continuous = true;
  rec.interimResults = true;
  rec.onresult = function (e) {
    var interim = '';
    for (var i = e.resultIndex; i < e.results.length; i++) {
      var t = e.results[i][0].transcript;
      if (e.results[i].isFinal) feed(t, true); else interim += t;
    }
    if (interim) feed(interim, false);
  };
  rec.onstart = function () { setMic(true); msg.textContent = ''; };
  rec.onerror = function (e) {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
      wantOn = false;
      msg.textContent = '마이크 권한이 막혀 있습니다. 주소창의 마이크 설정에서 허용하거나, 아래 입력칸을 써 보세요.';
    } else if (e.error === 'audio-capture') {
      wantOn = false;
      msg.textContent = '마이크를 찾지 못했습니다. 연결 상태를 확인해 주세요.';
    } else if (e.error === 'network') {
      wantOn = false;
      msg.textContent = '음성 인식 서버에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.';
    }
  };
  rec.onend = function () {
    if (wantOn) {                               // 브라우저가 중간에 끊으면 다시 시작
      try { rec.lang = lang.value; rec.start(); return; } catch (_) { /* 아래에서 꺼짐 처리 */ }
    }
    setMic(false);
  };
  lang.addEventListener('change', function () { if (listening) rec.stop(); });  // onend에서 새 언어로 재시작
  mic.addEventListener('click', function () {
    msg.textContent = '';
    wakeAudio();
    if (listening) { wantOn = false; rec.stop(); return; }
    wantOn = true;
    rec.lang = lang.value;
    try { rec.start(); } catch (_) { /* 이미 시작된 경우 */ }
  });

  mic.disabled = false;
  setMic(false);
})();
