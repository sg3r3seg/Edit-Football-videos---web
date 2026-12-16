/* Football Edit Maker - סטודיו בדפדפן
 * הכול רץ אצל המשתמש: פענוח שיר, זיהוי ביט ודרופ, רינדור לקנבס והקלטה ל-mp4/webm.
 * שום קובץ לא נשלח לשרת.
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var HOP_SEC = 0.01;

  var state = { clips: [], songFile: null, audio: null, an: null, dropT: 0, segs: null, info: null,
                busy: false, cancel: false, ac: null, resultUrl: null };

  // ---------- עזרים ----------
  function fmt(s) { return (Math.round(s * 10) / 10).toFixed(1) + 's'; }
  function status(msg, kind) {
    var el = $('status'); el.textContent = msg; el.dataset.kind = kind || '';
  }
  function getAC() {
    if (!state.ac) {
      var AC = window.AudioContext || window.webkitAudioContext;
      state.ac = new AC();
    }
    return state.ac;
  }

  // ---------- קליפים ----------
  function addClips(files) {
    Array.prototype.forEach.call(files, function (f) {
      if (state.clips.length >= 8) { status('אפשר עד 8 קליפים.', 'warn'); return; }
      var v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.preload = 'auto'; v.crossOrigin = 'anonymous';
      var url = URL.createObjectURL(f);
      var item = { file: f, el: v, url: url, ok: null, dur: 0, w: 0, h: 0 };
      state.clips.push(item);
      v.onloadedmetadata = function () {
        item.ok = true; item.dur = v.duration; item.w = v.videoWidth; item.h = v.videoHeight;
        renderClipList(); onInputsChanged();
      };
      v.onerror = function () { item.ok = false; renderClipList(); onInputsChanged(); };
      v.src = url;
    });
    renderClipList();
  }
  function renderClipList() {
    var ul = $('clipList'); ul.innerHTML = '';
    state.clips.forEach(function (c, i) {
      var li = document.createElement('li');
      var name = document.createElement('span'); name.className = 'nm'; name.textContent = c.file.name;
      var meta = document.createElement('span'); meta.className = 'mt';
      meta.textContent = c.ok === null ? 'טוען...' : c.ok ? (fmt(c.dur) + ' · ' + c.w + '×' + c.h) : 'הדפדפן לא מצליח לפענח את הקובץ';
      if (c.ok === false) li.className = 'bad';
      var rm = document.createElement('button'); rm.type = 'button'; rm.className = 'rm';
      rm.setAttribute('aria-label', 'הסר את ' + c.file.name); rm.textContent = '×';
      rm.onclick = function () { URL.revokeObjectURL(c.url); state.clips.splice(i, 1); renderClipList(); onInputsChanged(); };
      li.appendChild(name); li.appendChild(meta); li.appendChild(rm); ul.appendChild(li);
    });
  }
  function goodClips() { return state.clips.filter(function (c) { return c.ok; }); }

  // ---------- אפשרויות ----------
  function readOpts() {
    return {
      len: parseFloat($('optLen').value),
      q: $('optQ').value,
      flash: $('fxFlash').checked, zoom: $('fxZoom').checked, shake: $('fxShake').checked,
      slow: $('fxSlow').checked, color: $('fxColor').checked, fill: $('optFill').checked,
      name: $('optName').value.trim()
    };
  }

  function onInputsChanged() {
    var ready = goodClips().length >= 2 && !!state.songFile;
    $('analyzeBtn').disabled = !ready || state.busy;
    $('hint').textContent = ready ? '' : (goodClips().length < 2 ? 'צריך לפחות 2 קליפים תקינים.' : 'חסר שיר.');
    if (state.an) { replan(); }
  }

  // ---------- ניתוח שיר ----------
  function analyzeBuffer(buf) {
    var sr = buf.sampleRate, n = buf.length, ch = buf.numberOfChannels;
    var mono = new Float32Array(n);
    for (var c = 0; c < ch; c++) { var d = buf.getChannelData(c); for (var i = 0; i < n; i++) mono[i] += d[i] / ch; }
    var hop = Math.round(sr * HOP_SEC), win = hop * 2;
    var frames = Math.floor((n - win) / hop);
    var rms = new Float32Array(frames);
    for (var f = 0; f < frames; f++) {
      var s = 0, o = f * hop;
      for (var j = 0; j < win; j++) { var v = mono[o + j]; s += v * v; }
      rms[f] = Math.sqrt(s / win);
    }
    var dur = buf.duration;
    // עוצמת התחלה (novelty) על לוג האנרגיה
    var nov = new Float32Array(frames), prev = 0;
    for (var k = 0; k < frames; k++) {
      var l = Math.log(1 + 100 * rms[k]);
      nov[k] = Math.max(0, l - prev); prev = l;
    }
    var N = Math.min(frames, 12000);
    var sm = new Float32Array(N);
    for (var q = 0; q < N; q++) sm[q] = (nov[Math.max(0, q - 1)] + nov[q] + nov[Math.min(N - 1, q + 1)]) / 3;
    function at(arr, x, len) {
      if (x < 0 || x >= len - 1) return 0;
      var i0 = Math.floor(x), fr = x - i0; return arr[i0] * (1 - fr) + arr[i0 + 1] * fr;
    }
    function lagScore(p) {
      var t = 0; for (var i = 0; i + p < N - 1; i++) t += sm[i] * at(sm, i + p, N); return t;
    }
    var bestBpm = 120, bestScore = -1;
    for (var bpm = 70; bpm <= 180; bpm += 0.25) {
      var p = 60 / bpm / HOP_SEC;
      var prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.6, 2));
      var sc = (lagScore(p) + 0.5 * lagScore(2 * p)) * prior;
      if (sc > bestScore) { bestScore = sc; bestBpm = bpm; }
    }
    var pf = 60 / bestBpm / HOP_SEC; // תקופה בפריימים
    var bestPhase = 0, bestPS = -1;
    for (var ph = 0; ph < pf; ph += 0.5) {
      var tot = 0; for (var x = ph; x < N - 1; x += pf) tot += at(sm, x, N);
      if (tot > bestPS) { bestPS = tot; bestPhase = ph; }
    }
    var P = pf * HOP_SEC;
    var t0 = (bestPhase + 1.5) * HOP_SEC;
    while (t0 - P >= 0) t0 -= P;
    // דרופ: קפיצת האנרגיה החזקה ביותר (1.5 שניות אחרי מול 1.5 שניות לפני)
    var w = Math.round(1.5 / HOP_SEC), cs = new Float64Array(frames + 1);
    for (var m = 0; m < frames; m++) cs[m + 1] = cs[m] + rms[m];
    function mean(a, b) { a = Math.max(a, 0); b = Math.min(b, frames); return (cs[b] - cs[a]) / Math.max(1, b - a); }
    var lo = Math.round(3 / HOP_SEC), hi = Math.max(lo + 1, frames - Math.round(4 / HOP_SEC));
    var bi = lo, bv = -1e9, avg = cs[frames] / frames;
    for (var u = lo; u < hi; u++) { var sc2 = mean(u, u + w) - mean(u - w, u); if (sc2 > bv) { bv = sc2; bi = u; } }
    var drop = bi * HOP_SEC + HOP_SEC;
    var nd = Math.round((drop - t0) / P);
    drop = t0 + nd * P;
    return { bpm: Math.round(60 / P * 10) / 10, P: P, t0: t0, drop: drop, dur: dur,
             env: rms, conf: bv / (avg + 1e-9) };
  }

  // ---------- תכנון ----------
  function replan() {
    var an = state.an; if (!an) return;
    var o = readOpts(), clips = goodClips();
    if (clips.length < 2) { state.segs = null; drawTimeline(); return; }
    var P = an.P, bt = function (k) { return an.t0 + k * P; };
    var nd = Math.round((state.dropT - an.t0) / P);
    var ns = Math.max(0, nd - 8);
    var start = bt(ns), end = Math.min(start + o.len, an.dur - 0.05);
    var cuts = [], k;
    for (k = ns; k < nd; k += 2) cuts.push({ tt: bt(k), drop: false });
    for (k = Math.max(nd, ns); bt(k) < end - 0.15; k++) cuts.push({ tt: bt(k), drop: k === nd });
    if (!cuts.length) { state.segs = null; status('אי אפשר לתכנן קטעים מהנקודה הזאת. אפשר להזיז את הדרופ.', 'warn'); drawTimeline(); return; }
    var segs = [], dropIdx = -1;
    cuts.forEach(function (c, i) {
      var t0 = c.tt - start, t1 = (i + 1 < cuts.length ? cuts[i + 1].tt : end) - start;
      if (c.drop) dropIdx = i;
      segs.push({ t0: t0, t1: t1, drop: c.drop, slow: false, flash: false, rate: 1 });
    });
    segs.forEach(function (s, i) {
      if (o.slow && i + 1 < segs.length && segs[i + 1].drop && (s.t1 - s.t0) >= 0.6) { s.slow = true; s.rate = 0.5; }
      if (s.drop || (dropIdx >= 0 && i > dropIdx && (i - dropIdx) % 4 === 0)) s.flash = true;
    });
    var cursor = clips.map(function (_, i) { return 0.15 * i; }), repeats = 0;
    segs.forEach(function (s, i) {
      var ci = i % clips.length, need = (s.t1 - s.t0) * s.rate, c = clips[ci];
      if (cursor[ci] + need > c.dur - 0.05) { cursor[ci] = 0; repeats++; }
      s.clip = ci; s.src = cursor[ci]; cursor[ci] += need + 0.35;
    });
    state.segs = segs;
    state.info = { start: start, end: end, total: end - start, repeats: repeats, clips: clips };
    $('stBpm').textContent = an.bpm;
    $('stDrop').textContent = fmt(bt(nd));
    $('stCuts').textContent = segs.length;
    $('stLen').textContent = fmt(end - start);
    $('stRep').textContent = repeats ? ('חוזר על קטעים ' + repeats + ' פעמים (הקליפים קצרים)') : 'בלי חזרות';
    $('dropRange').value = bt(nd);
    drawTimeline();
  }

  function drawTimeline() {
    var cv = $('stl'), an = state.an; if (!an) return;
    var r = cv.getBoundingClientRect(), d = window.devicePixelRatio || 1;
    var W = cv.width = Math.max(300, r.width * d), H = cv.height = Math.max(60, r.height * d);
    var ctx = cv.getContext('2d'); ctx.clearRect(0, 0, W, H);
    var dur = an.dur, X = function (t) { return t / dur * W; };
    var info = state.info;
    if (info) { ctx.fillStyle = 'rgba(198,255,61,.12)'; ctx.fillRect(X(info.start), 0, X(info.end) - X(info.start), H); }
    // צורת גל
    var env = an.env, max = 0, i;
    for (i = 0; i < env.length; i++) if (env[i] > max) max = env[i];
    for (var px = 0; px < W; px += 2) {
      var a = Math.floor(px / W * env.length), b = Math.max(a + 1, Math.floor((px + 2) / W * env.length)), m = 0;
      for (i = a; i < b && i < env.length; i++) if (env[i] > m) m = env[i];
      var h = Math.max(1, m / (max || 1) * H * 0.8), inWin = info && px / W * dur >= info.start && px / W * dur <= info.end;
      ctx.fillStyle = inWin ? '#c6ff3d' : '#2b5a3a';
      ctx.fillRect(px, (H - h) / 2, 1.5, h);
    }
    // חיתוכים
    if (info && state.segs) {
      ctx.fillStyle = '#ffffff';
      state.segs.forEach(function (s) { ctx.fillRect(X(info.start + s.t0) - 0.5, 0, 1, 12 * d); });
    }
    // דרופ
    var dt = parseFloat($('dropRange').value) || an.drop;
    ctx.fillStyle = '#fff'; ctx.fillRect(X(dt) - 2, 0, 4, H);
    ctx.font = (12 * d) + 'px sans-serif'; ctx.fillText('DROP', Math.min(W - 50 * d, X(dt) + 6), 24 * d);
  }

  // ---------- רינדור ----------
  function pickMime() {
    if (!window.MediaRecorder) return null;
    var c = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1', 'video/mp4',
             'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    for (var i = 0; i < c.length; i++) if (MediaRecorder.isTypeSupported(c[i])) return c[i];
    return '';
  }
  function waitSeek(el, t) {
    return new Promise(function (res) {
      if (Math.abs(el.currentTime - t) < 0.02 && el.readyState >= 2) return res();
      var done = false, fin = function () { if (!done) { done = true; el.removeEventListener('seeked', fin); res(); } };
      el.addEventListener('seeked', fin); setTimeout(fin, 2500);
      try { el.currentTime = t; } catch (e) { fin(); }
    });
  }
  function drawCover(ctx, el, tw, th) {
    var vw = el.videoWidth, vh = el.videoHeight; if (!vw || !vh) return;
    var sc = Math.max(tw / vw, th / vh), dw = vw * sc, dh = vh * sc;
    ctx.drawImage(el, (tw - dw) / 2, (th - dh) / 2, dw, dh);
  }

  async function render() {
    if (state.busy || !state.segs) return;
    var mime = pickMime();
    if (mime === null) { status('הדפדפן לא תומך בהקלטת וידאו (MediaRecorder). נסה Chrome, Edge או Safari עדכני.', 'err'); return; }
    var o = readOpts(), segs = state.segs, info = state.info, clips = info.clips, an = state.an;
    state.busy = true; state.cancel = false; setBusy(true);
    $('resultBox').hidden = true;
    var W = o.q === '1080' ? 1080 : 720, H = Math.round(W * 16 / 9);
    var cv = $('stage'); cv.width = W; cv.height = H; var ctx = cv.getContext('2d');
    var bg = document.createElement('canvas'); bg.width = 72; bg.height = 128; var bctx = bg.getContext('2d');
    var hasFilter = 'filter' in ctx;
    var rec, chunks = [], src, ac = getAC(), total = info.total;
    try {
      await ac.resume();
      status('מכין את הקליפים...', '');
      var first = {};
      segs.forEach(function (s) { if (first[s.clip] === undefined) first[s.clip] = s; });
      for (var ci in first) { clips[ci].el.pause(); await waitSeek(clips[ci].el, first[ci].src); }

      var dest = ac.createMediaStreamDestination(), gain = ac.createGain();
      src = ac.createBufferSource(); src.buffer = state.audio; src.connect(gain); gain.connect(dest);
      var stream = cv.captureStream(30);
      dest.stream.getAudioTracks().forEach(function (t) { stream.addTrack(t); });
      var opts = { videoBitsPerSecond: W === 1080 ? 10e6 : 6e6, audioBitsPerSecond: 192000 };
      if (mime) opts.mimeType = mime;
      rec = new MediaRecorder(stream, opts);
      rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
      var stopped = new Promise(function (res) { rec.onstop = res; });

      var startAt = ac.currentTime + 0.25, cur = -1, prevEl = null;
      gain.gain.setValueAtTime(1, startAt);
      gain.gain.setValueAtTime(1, startAt + Math.max(0, total - 1));
      gain.gain.linearRampToValueAtTime(0, startAt + total);
      rec.start(250);
      src.start(startAt, info.start, total);
      status('מרנדר בזמן אמת... חשוב להשאיר את הלשונית פתוחה ולא להחליף אפליקציה.', '');

      function enter(i) {
        var s = segs[i], el = clips[s.clip].el;
        if (prevEl && prevEl !== el) prevEl.pause();
        el.playbackRate = s.rate; var p = el.play(); if (p && p.catch) p.catch(function () {});
        prevEl = el;
        if (i + 1 < segs.length) {
          var n = segs[i + 1], ne = clips[n.clip].el;
          if (ne !== el) { ne.pause(); try { ne.currentTime = n.src; } catch (e) {} }
        }
      }

      function draw(t, idx) {
        var s = segs[idx], el = clips[s.clip].el, dt = t - s.t0;
        var z = o.zoom ? 1 + (s.drop ? 0.16 : 0.10) * Math.exp(-dt * 10) : 1;
        var sx = 0, sy = 0;
        if (o.shake && s.drop) { var a = 14 * (W / 1080) * Math.exp(-dt * 7) * Math.sin(dt * 80); sx = a; sy = a * 0.6; }
        ctx.save(); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
        ctx.translate(W / 2 + sx, H / 2 + sy); ctx.scale(z, z); ctx.translate(-W / 2, -H / 2);
        if (o.color && hasFilter) ctx.filter = 'contrast(1.1) saturate(1.25)';
        var vw = el.videoWidth, vh = el.videoHeight;
        if (vw && vh) {
          if (vw / vh >= 0.75 && !o.fill) {
            bctx.imageSmoothingEnabled = true; drawCover(bctx, el, bg.width, bg.height);
            ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(bg, 0, 0, W, H);
            var fh = W * vh / vw; ctx.drawImage(el, 0, (H - fh) / 2, W, fh);
          } else drawCover(ctx, el, W, H);
        }
        if (hasFilter) ctx.filter = 'none';
        ctx.restore();
        if (o.color) {
          var g = ctx.createRadialGradient(W / 2, H / 2, H * 0.25, W / 2, H / 2, H * 0.7);
          g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.55)');
          ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        }
        if (o.flash && s.flash && dt < 0.1) {
          ctx.fillStyle = 'rgba(255,255,255,' + (0.9 * (1 - dt / 0.1)).toFixed(3) + ')'; ctx.fillRect(0, 0, W, H);
        }
        if (o.name) {
          ctx.font = '800 ' + Math.round(H * 0.04) + 'px Rubik, Heebo, sans-serif';
          ctx.textAlign = 'center'; ctx.lineJoin = 'round'; ctx.lineWidth = Math.round(H * 0.004);
          ctx.strokeStyle = '#000'; ctx.fillStyle = '#fff';
          ctx.strokeText(o.name, W / 2, H * 0.86); ctx.fillText(o.name, W / 2, H * 0.86);
        }
      }

      await new Promise(function (resolve) {
        function tick() {
          if (state.cancel) return resolve();
          var t = ac.currentTime - startAt;
          if (t >= total) return resolve();
          var idx = 0; if (t >= 0) { idx = cur < 0 ? 0 : cur; while (idx + 1 < segs.length && t >= segs[idx + 1].t0) idx++; }
          if (t >= 0 && idx !== cur) { cur = idx; enter(idx); }
          draw(Math.max(0, t), idx);
          var pr = Math.max(0, Math.min(1, t / total));
          $('bar').style.width = (pr * 100) + '%'; $('barTxt').textContent = Math.round(pr * 100) + '%';
          requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      });
      clips.forEach(function (c) { c.el.pause(); });
      try { src.stop(); } catch (e) {}
      await new Promise(function (r) { setTimeout(r, 200); });
      if (rec.state !== 'inactive') rec.stop();
      await stopped;
      if (state.cancel) { status('הרינדור בוטל.', 'warn'); }
      else {
        var type = (mime || 'video/webm').split(';')[0];
        var blob = new Blob(chunks, { type: type });
        if (state.resultUrl) URL.revokeObjectURL(state.resultUrl);
        state.resultUrl = URL.createObjectURL(blob);
        var ext = type.indexOf('mp4') >= 0 ? 'mp4' : 'webm';
        var v = $('result'); v.src = state.resultUrl;
        var dl = $('download'); dl.href = state.resultUrl; dl.download = 'football-edit.' + ext;
        $('resultMeta').textContent = fmt(total) + ' · ' + W + '×' + H + ' · ' + ext.toUpperCase() + ' · ' + (blob.size / 1048576).toFixed(1) + 'MB';
        $('webmNote').hidden = ext === 'mp4';
        $('resultBox').hidden = false;
        status('האדיט מוכן.', 'ok');
        $('resultBox').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    } catch (err) {
      console.error(err);
      status('משהו השתבש ברינדור: ' + (err && err.message ? err.message : err), 'err');
      try { if (rec && rec.state !== 'inactive') rec.stop(); } catch (e) {}
      try { if (src) src.stop(); } catch (e) {}
    } finally {
      state.busy = false; setBusy(false);
      $('bar').style.width = '0'; $('barTxt').textContent = '';
    }
  }

  function setBusy(b) {
    ['analyzeBtn', 'renderBtn', 'dropRange', 'optLen', 'optQ', 'clips', 'song'].forEach(function (id) { $(id).disabled = b; });
    $('cancelBtn').hidden = !b;
    if (!b) onInputsChangedLight();
  }
  function onInputsChangedLight() {
    var ready = goodClips().length >= 2 && !!state.songFile;
    $('analyzeBtn').disabled = !ready;
  }

  // ---------- חיבור ----------
  async function analyze() {
    if (state.busy) return;
    state.busy = true; setBusy(true);
    try {
      status('מפענח את השיר...', '');
      var ac = getAC(); await ac.resume();
      var ab = await state.songFile.arrayBuffer();
      state.audio = await new Promise(function (res, rej) { ac.decodeAudioData(ab, res, rej); });
      status('מנתח ביטים ודרופ...', '');
      await new Promise(function (r) { setTimeout(r, 30); });
      state.an = analyzeBuffer(state.audio);
      state.dropT = state.an.drop;
      var dr = $('dropRange'); dr.min = 0; dr.max = state.an.dur; dr.step = 0.01; dr.value = state.an.drop;
      $('analysis').hidden = false;
      state.busy = false; setBusy(false);
      replan();
      status('הניתוח מוכן. אם הדרופ לא במקום הנכון, הזז אותו על הציר ואז לחץ "צור אדיט".', 'ok');
      $('analysis').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (e) {
      console.error(e);
      status('לא הצלחתי לפענח את השיר. נסה mp3, m4a או wav.', 'err');
    } finally { state.busy = false; setBusy(false); }
  }

  function init() {
    if (!$('studio')) return;
    var cin = $('clips'), sin = $('song');
    cin.addEventListener('change', function () { addClips(cin.files); cin.value = ''; });
    sin.addEventListener('change', function () {
      state.songFile = sin.files[0] || null; state.an = null; state.audio = null; state.segs = null;
      $('analysis').hidden = true;
      $('songName').textContent = state.songFile ? state.songFile.name : 'לא נבחר שיר';
      onInputsChanged();
    });
    ['dropzone', 'songzone'].forEach(function (id) {
      var z = $(id);
      ['dragover', 'dragenter'].forEach(function (ev) { z.addEventListener(ev, function (e) { e.preventDefault(); z.classList.add('over'); }); });
      ['dragleave', 'drop'].forEach(function (ev) { z.addEventListener(ev, function (e) { e.preventDefault(); z.classList.remove('over'); }); });
    });
    $('dropzone').addEventListener('drop', function (e) {
      addClips(Array.prototype.filter.call(e.dataTransfer.files, function (f) { return /^video\//.test(f.type) || /\.(mp4|mov|webm|m4v)$/i.test(f.name); }));
    });
    $('songzone').addEventListener('drop', function (e) {
      var f = e.dataTransfer.files[0]; if (!f) return;
      state.songFile = f; state.an = null; $('analysis').hidden = true;
      $('songName').textContent = f.name; onInputsChanged();
    });
    $('analyzeBtn').addEventListener('click', analyze);
    $('renderBtn').addEventListener('click', render);
    $('cancelBtn').addEventListener('click', function () { state.cancel = true; });
    ['optLen', 'fxFlash', 'fxZoom', 'fxShake', 'fxSlow', 'fxColor', 'optFill'].forEach(function (id) {
      $(id).addEventListener('change', function () { if (state.an) replan(); });
    });
    $('dropRange').addEventListener('input', function () { state.dropT = parseFloat(this.value); replan(); });
    $('stl').addEventListener('click', function (e) {
      if (!state.an || state.busy) return;
      var r = this.getBoundingClientRect(), x = (e.clientX - r.left) / r.width;
      state.dropT = Math.max(0, Math.min(1, x)) * state.an.dur; replan();
    });
    window.addEventListener('resize', drawTimeline);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden && state.busy) status('הלשונית ברקע. הרינדור רץ בזמן אמת וייתכן שיתקע, כדאי לחזור אליה.', 'warn');
    });
    onInputsChanged();
    // לבדיקות
    window.__studio = state;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
