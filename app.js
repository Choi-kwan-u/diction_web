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
    soundBtn.classList.toggle('off', !soundOn);
    soundBtn.textContent = soundOn ? '효과음 끄기' : '효과음 켜기';   // 버튼 글자 = 누르면 일어날 일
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
    if (!sc.on && combo && now - lastT >= COMBO_GAP_MS) { combo = 0; $('combo').textContent = 0; }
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

  // ================= 발표 연습 (대본 채점 + 시간) =================
  // 대본을 넣고 읽으면 단어마다 맞음/다르게 들림/놓침을 표시하고, 첫 단어부터 마지막 단어까지 시간을 잰다.
  var SCRIPT_KEY = 'diction_script_v1';   // 마지막으로 쓴 대본 저장 키
  var PAUSE_MS = 2000;                    // 이보다 길게 말이 끊기면 "긴 멈춤"으로 센다
  var sc = { on: false };
  var stopMic = function () {};           // 마이크 구역에서 실제 함수로 바뀐다
  var scBox = $('script'), scWords = $('scriptWords'), scInfo = $('scriptInfo'), scResult = $('result');
  var scDlg = $('scriptDlg'), scText = $('scriptText'), scGoal = $('scriptGoal'), timerEl = $('timer');

  function norm(w) { return w.toLowerCase().replace(/[^a-z0-9À-ɏ가-힣]/g, ''); }
  function trimPunct(w) { return w.replace(/^[^A-Za-z0-9À-ɏ가-힣]+|[^A-Za-z0-9À-ɏ가-힣]+$/g, ''); }
  function dist(a, b) {                   // 편집 거리
    var prev = [], cur, i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur = [i];
      for (j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[b.length];
  }
  function near(a, b) {                   // 철자가 거의 같은 단어 (work / walk 등)
    var m = Math.min(a.length, b.length);
    return m >= 4 && dist(a, b) <= (m >= 8 ? 2 : 1);
  }
  function fmtTime(ms) {
    var s = Math.max(ms, 0) / 1000, m = Math.floor(s / 60), r = (s - m * 60).toFixed(1);
    return m + ':' + (r.length < 4 ? '0' + r : r);
  }

  function parseScript(text) {
    scWords.textContent = '';
    var words = [];
    (text.match(/\S+/g) || []).forEach(function (chunk, ci) {
      if (ci) scWords.appendChild(document.createTextNode(' '));
      (chunk.match(/[^-–—\/]+[-–—\/]*|[-–—\/]+/g) || []).forEach(function (part) {   // well-known → well- / known
        var n = norm(part);
        if (!n) { scWords.appendChild(document.createTextNode(part)); return; }
        var el = document.createElement('span');
        el.className = 'w';
        el.textContent = part;
        el.dataset.i = words.length;
        scWords.appendChild(el);
        words.push({ n: n, el: el, raw: trimPunct(part) });
      });
    });
    return words;
  }

  // 채점 상태: p = 다음에 읽을 단어 위치, st[i] = 'hit' | 'near' | 'miss', heard[i] = 다르게 들린 말
  function cloneState(s) {
    return { p: s.p, st: s.st.slice(), heard: s.heard.slice(), tail: s.tail.slice() };
  }
  function take(s, j, status, heard) {
    var gap = j - s.p, k;
    for (k = 0; k < gap; k++) {
      if (gap === s.tail.length) { s.st[s.p + k] = 'near'; s.heard[s.p + k] = s.tail[k]; }   // 건너뛴 만큼 다른 말을 했으면 "다르게 들림"
      else s.st[s.p + k] = 'miss';
    }
    s.st[j] = status;
    if (status === 'near') s.heard[j] = trimPunct(heard);
    s.p = j + 1;
    s.tail = [];
  }
  function resync(s) {                    // 여러 단어를 건너뛴 경우: 방금 말한 세 단어가 연달아 맞는 곳에서 이어 간다
    var W = sc.words, t = s.tail.slice(-3);
    for (var j = s.p; j + 2 < W.length && j < s.p + 120; j++) {
      if (W[j].n === t[0] && W[j + 1].n === t[1] && W[j + 2].n === t[2]) {
        s.tail = [];
        take(s, j, 'hit'); take(s, j + 1, 'hit'); take(s, j + 2, 'hit');
        return;
      }
    }
  }
  function advance(s, text) {
    var W = sc.words;
    (text.match(/\S+/g) || []).forEach(function (w) {
      var n = norm(w), j, found = -1;
      if (!n) return;
      var end = Math.min(W.length, s.p + (n.length <= 3 ? 2 : 8) + 1);   // 짧은 단어는 멀리 건너뛰지 않는다
      for (j = s.p; j < end; j++) if (W[j].n === n) { found = j; break; }
      if (found >= 0) { take(s, found, 'hit'); return; }
      for (j = s.p; j < Math.min(W.length, s.p + 3); j++) if (near(n, W[j].n)) { found = j; break; }
      if (found >= 0) { take(s, found, 'near', w); return; }
      s.tail.push(n);                     // 대본에 없는 말
      if (s.tail.length >= 3) resync(s);
    });
  }
  function show(s) {
    sc.view = s;
    var W = sc.words, now = performance.now(), fresh = 0, i;
    for (i = 0; i < W.length; i++) {
      var st = s.st[i] || '';
      W[i].el.className = 'w' + (st ? ' ' + st : '') + (i === s.p && !sc.done ? ' cur' : '');
      W[i].el.title = st === 'near' ? '이렇게 들림: ' + s.heard[i] : '';
    }
    for (i = sc.fxUpTo + 1; i < s.p; i++) {        // 새로 지나간 단어만 이펙트 (중간 결과가 바뀌어도 다시 안 터짐)
      if (s.st[i] !== 'hit') continue;
      fresh++;
      var n = Array.from(W[i].raw).length;
      chars += n;
      stamps.push({ t: now, n: n });
    }
    sc.fxUpTo = Math.max(sc.fxUpTo, s.p - 1);
    var run = 0;
    for (i = s.p - 1; i >= 0 && s.st[i] === 'hit'; i--) run++;
    $('combo').textContent = run;                  // 발표 연습의 콤보 = 연속으로 맞은 단어 수
    if (fresh) {
      $('chars').textContent = chars;
      burst(COLORS[colorIdx++ % COLORS.length], Math.min(8 + fresh * 6, 40));
      blip(Math.max(run - 1, 0));
    }
    if (s.p >= W.length) { if (!sc.endAt) sc.endAt = now; } else sc.endAt = 0;
    var el = W[Math.min(s.p, W.length - 1)].el;
    scWords.scrollTop = el.offsetTop - scWords.clientHeight / 2;
  }
  function scriptFeed(text, isFinal) {
    if (sc.done) return;
    text = (text || '').trim();
    var now = performance.now();
    if (text && text !== sc.lastText) {
      if (!sc.t0) { sc.t0 = now; scInfo.textContent = '끝까지 읽으면 자동으로 끝납니다.'; }
      else if (now - sc.lastEvt >= PAUSE_MS) { sc.pauses++; sc.longest = Math.max(sc.longest, now - sc.lastEvt); }
      sc.lastEvt = now;
    }
    sc.lastText = isFinal ? '' : text;
    if (isFinal) {
      advance(sc.base, text);
      show(sc.base);
      if (text) remember(text);
      if (sc.base.p >= sc.words.length) finish(sc.endAt || now);
    } else {
      var tmp = cloneState(sc.base);
      advance(tmp, text);
      show(tmp);
    }
  }

  function startScript(text, goalSec) {
    clearInterval(sc.timer);
    sc = {
      on: true, done: false, text: text, goal: goalSec, words: [],
      base: { p: 0, st: [], heard: [], tail: [] },
      t0: 0, lastEvt: 0, lastText: '', pauses: 0, longest: 0, endAt: 0, fxUpTo: -1, timer: null
    };
    sc.words = parseScript(text);
    queue.length = 0; shown = 0; lastTok = ''; live.textContent = '';
    stage.classList.add('script-on');
    scBox.hidden = false;
    scResult.hidden = true; scResult.textContent = '';
    $('scriptEnd').hidden = false;
    $('timerStat').hidden = false;
    timerEl.textContent = '0:00.0';
    scInfo.textContent = '말하기 시작하면 시간이 흐릅니다.';
    show(sc.base);
    var want = /[가-힣]/.test(text) ? 'ko-KR' : 'en-US';   // 대본 글자에 맞춰 인식 언어를 고른다
    if (lang.value !== want) { lang.value = want; lang.dispatchEvent(new Event('change')); }
    sc.timer = setInterval(function () {
      if (sc.t0 && !sc.done) timerEl.textContent = fmtTime(performance.now() - sc.t0);
    }, 100);
    if (!mic.disabled && !mic.classList.contains('on')) mic.click();
    startRecording();
  }
  function exitScript() {
    dropRecording();
    clearInterval(sc.timer);
    sc = { on: false };
    stage.classList.remove('script-on');
    scBox.hidden = true;
    $('timerStat').hidden = true;
    combo = 0; $('combo').textContent = 0;
  }
  function addStat(dl, label, value, hint) {
    var d = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = label; dd.textContent = value;
    d.appendChild(dt); d.appendChild(dd);
    if (hint) { var sm = document.createElement('small'); sm.textContent = hint; d.appendChild(sm); }
    dl.appendChild(d);
  }
  function addList(label, items) {
    if (!items.length) return;
    var p = document.createElement('p'), b = document.createElement('b');
    b.textContent = label + ' ' + items.length + '개';
    p.appendChild(b);
    p.appendChild(document.createTextNode(' ' + items.slice(0, 80).join(', ') + (items.length > 80 ? ' …' : '')));
    scResult.appendChild(p);
  }
  function finish(endT) {
    sc.done = true;
    clearInterval(sc.timer);
    stopMic();
    var W = sc.words, s = sc.base, hit = 0, nearList = [], miss = [], left = 0;
    for (var i = 0; i < W.length; i++) {
      if (s.st[i] === 'hit') hit++;
      else if (s.st[i] === 'near') nearList.push(W[i].raw + ' → ' + s.heard[i]);
      else if (i < s.p) miss.push(W[i].raw);
      else left++;
    }
    show(s);
    var ms = Math.max(endT - sc.t0, 0), min = ms / 60000, spoken = hit + nearList.length;
    timerEl.textContent = fmtTime(ms);
    $('scriptEnd').hidden = true;
    scInfo.textContent = '끝났습니다.';
    scResult.textContent = '';
    var dl = document.createElement('dl');
    addStat(dl, '걸린 시간', fmtTime(ms), goalText(ms));
    addStat(dl, '분당 단어', min > 0 ? Math.round(spoken / min) : 0, '영어 발표는 보통 130~160');
    addStat(dl, '맞은 단어', hit + ' / ' + W.length, Math.round(hit / W.length * 100) + '%');
    addStat(dl, '긴 멈춤', sc.pauses + '번', sc.pauses ? '가장 길게 ' + (sc.longest / 1000).toFixed(1) + '초' : '2초 넘게 끊긴 횟수');
    scResult.appendChild(dl);
    addList('다르게 들린 단어', nearList);
    addList('놓친 단어', miss);
    if (left) {
      var p = document.createElement('p');
      p.textContent = '끝까지 읽지 못하고 남은 단어 ' + left + '개';
      scResult.appendChild(p);
    }
    addAgain();
    scResult.hidden = false;
    if (local.rec && local.rec.state !== 'inactive') scoreLocally();
  }
  function goalText(ms) {
    if (!sc.goal) return '';
    var d = Math.round(ms / 1000 - sc.goal);
    return d === 0 ? '목표와 같음' : '목표보다 ' + Math.abs(d) + '초 ' + (d > 0 ? '김' : '짧음');
  }
  function addAgain() {
    var again = document.createElement('button');
    again.type = 'button'; again.className = 'solid-btn'; again.textContent = '다시 하기';
    again.addEventListener('click', function () { wakeAudio(); startScript(sc.text, sc.goal); });
    scResult.appendChild(again);
  }

  // ================= 로컬 음소 채점 =================
  // local/server.py로 페이지를 열었을 때만 켜진다. 발표 연습 동안 녹음해 두었다가, 끝나면 이 PC의 서버에 보내
  // 음소(소리) 단위 점수와 단어별 시각을 받는다. 서버가 없으면(GitHub Pages 등) 위의 브라우저 인식 결과만 쓴다.
  var local = { ok: false, rec: null, stream: null, chunks: [], pcm: null };
  fetch('api/health').then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
    local.ok = !!(j && j.ok);
    if (local.ok) $('scriptLocal').hidden = false;
  }, function () { /* 서버 없음 */ });

  function stopTracks() {
    if (local.stream) local.stream.getTracks().forEach(function (t) { t.stop(); });
    local.stream = null;
  }
  function dropRecording() {
    if (local.rec && local.rec.state !== 'inactive') { local.rec.onstop = null; local.rec.stop(); }
    local.rec = null; local.chunks = [];
    stopTracks();
  }
  function startRecording() {
    dropRecording();
    if (!local.ok || !navigator.mediaDevices || !window.MediaRecorder) return;
    var mine = sc;
    navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } }).then(function (stream) {
      local.stream = stream;
      if (sc !== mine || sc.done) { stopTracks(); return; }
      local.chunks = [];
      local.rec = new MediaRecorder(stream);
      local.rec.ondataavailable = function (e) { if (e.data.size) local.chunks.push(e.data); };
      local.rec.start();
    }, function () { scInfo.textContent = '녹음을 시작하지 못해 음소 채점 없이 진행합니다.'; });
  }
  function skipList(run) {                          // 읽지 않은 부분은 음소 채점에서 뺀다
    var s = run.base, W = run.words, skip = [], got = 0, i, j, k;
    for (i = 0; i < W.length; i++) if (s.st[i] === 'hit' || s.st[i] === 'near') got++;
    if (got < 3) return skip;                       // 브라우저 인식이 거의 안 됐으면 믿지 않고 전부 채점
    i = 0;
    while (i < W.length) {
      if (i >= s.p) { skip.push(i++); continue; }   // 끝까지 못 간 뒷부분
      if (s.st[i] !== 'miss') { i++; continue; }
      j = i;
      while (j < s.p && s.st[j] === 'miss') j++;
      if (j - i >= 3) for (k = i; k < j; k++) skip.push(k);   // 세 단어 넘게 연달아 놓친 곳 = 건너뛴 곳
      i = j;
    }
    return skip;
  }
  function scoreLocally() {
    var mine = sc, rec = local.rec, note = document.createElement('p');
    note.textContent = '음소 채점 중…';
    scResult.insertBefore(note, scResult.firstChild);
    rec.onstop = function () {
      var blob = new Blob(local.chunks, { type: rec.mimeType });
      local.rec = null; local.chunks = [];
      stopTracks();
      blob.arrayBuffer().then(function (buf) {
        var ac = new AC({ sampleRate: 16000 });     // 16kHz로 풀어서 받는다
        return ac.decodeAudioData(buf).then(function (ab) { ac.close(); return ab; });
      }).then(function (ab) {
        var n = ab.length, f = new Float32Array(n), pcm = new Int16Array(n), c, ch, i;
        for (c = 0; c < ab.numberOfChannels; c++) {
          ch = ab.getChannelData(c);
          for (i = 0; i < n; i++) f[i] += ch[i] / ab.numberOfChannels;
        }
        for (i = 0; i < n; i++) pcm[i] = Math.max(-1, Math.min(1, f[i])) * 32767;
        local.pcm = f;
        var meta = new TextEncoder().encode(JSON.stringify({
          words: mine.words.map(function (w) { return w.raw; }), skip: skipList(mine)
        }));
        return fetch('api/score', { method: 'POST', body: new Blob([new Uint32Array([meta.length]), meta, pcm]) });
      }).then(function (r) { return r.json(); }).then(function (out) {
        if (sc !== mine) return;
        if (out.error) throw new Error(out.error);
        showLocal(out.words);
      }).catch(function (e) {
        if (sc === mine) note.textContent = '음소 채점을 하지 못했습니다 (' + e.message + '). 아래는 브라우저 인식 결과입니다.';
      });
    };
    rec.stop();
  }
  function grade(x, good, ok) { return x >= good ? 'good' : x >= ok ? 'ok' : 'bad'; }
  function showLocal(R) {
    var W = sc.words, scored = [], spoken = 0, i;
    for (i = 0; i < W.length; i++) {
      var r = R[i], el = W[i].el;
      if (!r.skipped) spoken++;
      if (r.phones) {
        scored.push(r);
        el.className = 'w p-' + grade(r.score, 0.6, 0.35);
        el.title = Math.round(r.score * 100) + '점 · 누르면 자세히';
      } else {
        el.className = 'w ' + (r.oov ? 'p-oov' : 'p-skip');
        el.title = r.oov ? '사전에 없는 단어라 채점하지 않음' : '읽지 않음';
      }
    }
    if (!scored.length) throw new Error('채점된 단어가 없습니다');
    sc.local = R;
    var ms = (scored[scored.length - 1].end - scored[0].start) * 1000, min = ms / 60000;
    var pauses = 0, longest = 0, sum = 0, sounds = {}, redo = [];
    scored.forEach(function (r, k) {
      sum += r.score;
      var prev = scored[k - 1], gap = prev && prev.i === r.i - 1 ? r.start - prev.end : 0;
      if (gap >= 1) { pauses++; longest = Math.max(longest, gap); }
      var worst = r.phones[0];
      r.phones.forEach(function (p) {
        var a = sounds[p.p] || (sounds[p.p] = { n: 0, low: 0, heard: {} });
        a.n++;
        if (p.score < 0.5) { a.low++; if (p.heard) a.heard[p.heard] = (a.heard[p.heard] || 0) + 1; }
        if (p.score < worst.score) worst = p;
      });
      if (r.score < 0.6) redo.push({ s: r.score, t: W[r.i].raw + ' (' + worst.p + (worst.heard ? '→' + worst.heard : '') + ')' });
    });
    redo.sort(function (a, b) { return a.s - b.s; });
    var weak = Object.keys(sounds).filter(function (k) { return sounds[k].low >= 2; })
      .sort(function (a, b) { return sounds[b].low / sounds[b].n - sounds[a].low / sounds[a].n || sounds[b].low - sounds[a].low; })
      .slice(0, 8).map(function (k) {
        var a = sounds[k], top = Object.keys(a.heard).sort(function (x, y) { return a.heard[y] - a.heard[x]; })[0];
        return k + ' ' + a.low + '/' + a.n + '번' + (top ? ' (' + top + '처럼 들림)' : '');
      });
    timerEl.textContent = fmtTime(ms);
    scInfo.textContent = '끝났습니다. 단어를 누르면 소리별 점수를 볼 수 있습니다.';
    scResult.textContent = '';
    var dl = document.createElement('dl');
    addStat(dl, '걸린 시간', fmtTime(ms), goalText(ms));
    addStat(dl, '분당 단어', min > 0 ? Math.round(spoken / min) : 0, '영어 발표는 보통 130~160');
    addStat(dl, '발음 점수', Math.round(sum / scored.length * 100) + '점', '단어 ' + scored.length + '개 채점');
    addStat(dl, '긴 멈춤', pauses + '번', pauses ? '가장 길게 ' + longest.toFixed(1) + '초' : '1초 넘게 끊긴 횟수');
    scResult.appendChild(dl);
    var detail = document.createElement('div');
    detail.id = 'wordDetail';
    scResult.appendChild(detail);
    addList('다시 연습할 단어', redo.map(function (x) { return x.t; }));
    addList('약한 소리', weak);
    var skipped = W.length - spoken, oov = spoken - scored.length;
    if (skipped || oov) {
      var p = document.createElement('p');
      p.textContent = (skipped ? '읽지 않은 단어 ' + skipped + '개. ' : '') + (oov ? '사전에 없어 채점하지 않은 단어 ' + oov + '개(숫자·이름 등).' : '');
      scResult.appendChild(p);
    }
    addAgain();
  }
  function playMine(r) {                            // 내 녹음에서 그 단어 부분만 재생
    if (!AC || !local.pcm) return;
    try { if (!actx) actx = new AC(); if (actx.state === 'suspended') actx.resume(); } catch (_) { return; }
    var a = Math.max(0, Math.round((r.start - 0.15) * 16000)), b = Math.min(local.pcm.length, Math.round((r.end + 0.2) * 16000));
    if (b <= a) return;
    var buf = actx.createBuffer(1, b - a, 16000), src = actx.createBufferSource();
    buf.copyToChannel(local.pcm.subarray(a, b), 0);
    src.buffer = buf; src.connect(actx.destination); src.start();
  }
  function sayStandard(word) {                      // 브라우저 내장 음성으로 표준 발음
    if (!window.speechSynthesis) return;
    speechSynthesis.cancel();
    var u = new SpeechSynthesisUtterance(word);
    u.lang = 'en-US'; u.rate = 0.9;
    speechSynthesis.speak(u);
  }
  scWords.addEventListener('click', function (e) {
    var el = e.target.closest ? e.target.closest('.w') : null, detail = $('wordDetail');
    if (!el || !sc.done || !sc.local || !detail) return;
    var r = sc.local[+el.dataset.i], word = sc.words[r.i].raw;
    if (!r.phones) return;
    detail.textContent = '';
    var b = document.createElement('b');
    b.textContent = word + ' ' + Math.round(r.score * 100) + '점';
    detail.appendChild(b);
    r.phones.forEach(function (p) {
      var s = document.createElement('span');
      s.className = 'ph p-' + grade(p.score, 0.5, 0.15);
      s.textContent = p.p + ' ' + Math.round(p.score * 100) + (p.heard ? ' (' + p.heard + '로 들림)' : '');
      detail.appendChild(s);
    });
    [['내 발음', function () { playMine(r); }], ['표준 발음', function () { sayStandard(word); }]].forEach(function (x) {
      var btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'ghost-btn'; btn.textContent = x[0];
      btn.addEventListener('click', x[1]);
      detail.appendChild(btn);
    });
    playMine(r);
  });

  $('scriptBtn').addEventListener('click', function () {
    if (!scText.value) { try { scText.value = localStorage.getItem(SCRIPT_KEY) || ''; } catch (_) { /* 빈칸으로 시작 */ } }
    $('scriptMsg').textContent = '';
    if (scDlg.showModal) scDlg.showModal(); else scDlg.setAttribute('open', '');
  });
  function closeScriptDlg() { if (scDlg.close) scDlg.close(); else scDlg.removeAttribute('open'); }
  $('scriptCancel').addEventListener('click', closeScriptDlg);
  $('scriptStart').addEventListener('click', function () {
    var text = scText.value.trim();
    if (!/[A-Za-z0-9À-ɏ가-힣]/.test(text)) { $('scriptMsg').textContent = '대본을 먼저 넣어 주세요.'; return; }
    try { localStorage.setItem(SCRIPT_KEY, text); } catch (_) { /* 저장 못 해도 동작 */ }
    var goalMin = parseFloat(scGoal.value);
    closeScriptDlg();
    wakeAudio();
    startScript(text, goalMin > 0 ? goalMin * 60 : 0);
  });
  $('scriptEnd').addEventListener('click', function () {
    var recording = local.rec && local.rec.state !== 'inactive';
    if (!sc.t0 && !recording) { exitScript(); return; }   // 한마디도 안 했고 녹음도 없으면 그냥 나간다
    if (!sc.t0) sc.t0 = sc.lastEvt = performance.now();   // 브라우저 인식은 안 됐지만 녹음은 있는 경우
    if (sc.view) sc.base = sc.view;                 // 아직 확정 안 된 중간 결과까지 반영
    finish(sc.lastEvt);                             // 마지막으로 말이 들린 때까지를 잰다
  });
  $('scriptExit').addEventListener('click', exitScript);

  function route(text, isFinal) {                   // 입력이 갈 곳: 발표 연습 중이면 채점, 아니면 이펙트
    if (sc.on) scriptFeed(text, isFinal); else feed(text, isFinal);
  }

  // ================= 직접 입력 =================
  var enterWaiting = false;
  function submitTyped() { route(typeBox.value, true); typeBox.value = ''; }
  typeBox.addEventListener('input', function () { route(typeBox.value, false); });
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
      if (e.results[i].isFinal) route(t, true); else interim += t;
    }
    if (interim) route(interim, false);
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

  stopMic = function () { wantOn = false; if (listening) rec.stop(); };

  mic.disabled = false;
  setMic(false);
})();
