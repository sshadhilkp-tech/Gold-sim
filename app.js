/* Rewind Charts app (UI). Original code. Uses engine.js only. */
(function () {
  'use strict';
  var E = window.RW;
  var $ = function (s, e) { return (e || document).querySelector(s); };
  var $$ = function (s, e) { return Array.prototype.slice.call((e || document).querySelectorAll(s)); };
  var KEY = 'rewind.charts.v1';
  var TFS = [['M1', 1], ['M5', 5], ['M15', 15], ['M30', 30], ['H1', 60], ['H4', 240], ['D1', 1440]];
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var SPEEDS = [1, 2, 5, 10, 30, 60, 120];

  /* ---------- state ---------- */
  var DEF = {
    s: { theme: 'light', symbol: 'XAUUSD.m', desc: 'GOLD vs US Dollar', spread: 0.22, speed: 10, tf: 5, lots: 0.02, contract: 100, ema: false,
      bt: { fast: 9, slow: 21, atrN: 14, slMult: 1.5, rr: 2, lots: 0.1, scope: 'full' } },
    a: { balance: 10000, nextId: 1, pos: [], pend: [], deals: [] }
  };
  var P = clone(DEF);
  try { var sv = JSON.parse(localStorage.getItem(KEY)); if (sv) { P.s = Object.assign({}, DEF.s, sv.s, { bt: Object.assign({}, DEF.s.bt, (sv.s || {}).bt) }); P.a = Object.assign({}, DEF.a, sv.a); } } catch (e) { }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(P)); } catch (e) { } }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  var dataInfo = { kind: 'sample', note: 'Synthetic sample data (seeded random walk). These are NOT real XAUUSD prices.' };
  var M1 = E.genM1(40, 7, Date.UTC(2026, 10, 2) / 1000, 3480);
  function idxAtOrAfter(t) { var lo = 0, hi = M1.length - 1; while (lo < hi) { var m = (lo + hi) >> 1; if (M1[m].t < t) lo = m + 1; else hi = m; } return lo; }
  var R = new E.Replay(M1, P.s.tf, idxAtOrAfter(Date.UTC(2026, 11, 14, 14) / 1000));
  var view = { bw: 16, off: 7 }, cross = { on: false, active: false, x: 0, y: 0 };
  var playing = false, timer = null, acc = 0, dirty = true, bt = null, histSeg = 'deals', tab = 'chart';

  /* ---------- helpers ---------- */
  function f2(x) { return (Math.round(x * 100) / 100).toFixed(2); }
  function money(x) { var s = Math.abs(x).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); return (x < 0 ? '-' : '') + s; }
  function p2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtT(t) { var d = new Date(t * 1000); return p2(d.getUTCDate()) + ' ' + MON[d.getUTCMonth()] + ' ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()); }
  function fmtDT(t) { var d = new Date(t * 1000); return d.getUTCFullYear() + '.' + p2(d.getUTCMonth() + 1) + '.' + p2(d.getUTCDate()) + ' ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()); }
  function tfName(m) { for (var i = 0; i < TFS.length; i++) if (TFS[i][1] === m) return TFS[i][0]; return 'M' + m; }
  function bid() { return R.now().c; }
  function ask() { return E.round2(R.now().c + P.s.spread); }
  function toast(msg) { var t = $('#toast'); t.textContent = msg; t.style.display = 'block'; clearTimeout(toast.k); toast.k = setTimeout(function () { t.style.display = 'none'; }, 2600); }
  function sheet(title, html, mount) {
    $('#shT').textContent = title; $('#shB').innerHTML = html;
    $('#sheet').classList.add('on'); $('#sheetbg').classList.add('on');
    if (mount) mount($('#shB'));
  }
  function closeSheet() { $('#sheet').classList.remove('on'); $('#sheetbg').classList.remove('on'); }
  $('#shX').onclick = closeSheet; $('#sheetbg').onclick = closeSheet;

  function applyTheme() {
    var th = P.s.theme === 'auto' ? (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : P.s.theme;
    document.documentElement.setAttribute('data-theme', th);
    var m = document.querySelector('meta[name=theme-color]'); if (m) m.content = th === 'dark' ? '#000000' : '#ffffff';
    css = null; dirty = true;
  }

  /* ---------- tabs ---------- */
  function showTab(t) {
    tab = t;
    $$('.screen').forEach(function (s) { s.classList.toggle('on', s.id === 'scr-' + t); });
    $$('#tabbar button').forEach(function (b) { b.classList.toggle('on', b.dataset.t === t); });
    renderTab(); dirty = true;
  }
  $$('#tabbar button').forEach(function (b) { b.onclick = function () { showTab(b.dataset.t); }; });
  function renderTab() {
    if (tab === 'quotes') renderQuotes(); else if (tab === 'trade') renderTrade(); else if (tab === 'history') renderHistory(); else if (tab === 'settings') renderSettings();
  }

  /* ---------- chart ---------- */
  var cv = $('#cv'), ctx = cv.getContext('2d'), css = null, W = 0, H = 0, emaCache = null;
  function C() {
    if (!css) { var s = getComputedStyle(document.documentElement); css = {}; ['bg', 'ink', 'line', 'bull', 'bear', 'ask', 'bid', 'bidtxt', 'bidsub', 'pend', 'sellc', 'cross', 'muted'].forEach(function (k) { css[k] = s.getPropertyValue('--' + k).trim(); }); }
    return css;
  }
  function resize() {
    var r = cv.getBoundingClientRect(), d = window.devicePixelRatio || 1;
    W = r.width; H = r.height; cv.width = Math.round(W * d); cv.height = Math.round(H * d); ctx.setTransform(d, 0, 0, d, 0, 0); dirty = true;
  }
  window.addEventListener('resize', resize);
  var FONT = '-apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue",Roboto,Arial,sans-serif';
  var AXW = 76, TIMEH = 28;

  function countdown() {
    var t = R.now().t, rem = E.bucket(t, R.tf) + R.tf * 60 - (t + 60); if (rem < 0) rem = 0;
    var h = Math.floor(rem / 3600), m = Math.floor(rem % 3600 / 60), s = rem % 60;
    return (h ? h + ':' + p2(m) : p2(m)) + ':' + p2(s);
  }
  function niceTimeStep(minBars) {
    var need = minBars * R.tf, L = [5, 10, 15, 30, 60, 120, 240, 360, 720, 1440, 2880, 10080, 20160, 43200];
    for (var i = 0; i < L.length; i++) if (L[i] >= need) return L[i]; return 43200;
  }
  function emaSeries() {
    var n = R.agg.length, last = R.agg[n - 1];
    var key = R.tf + ':' + n + ':' + last.c + ':' + P.s.bt.fast + ':' + P.s.bt.slow;
    if (!emaCache || emaCache.key !== key) {
      var cl = R.agg.map(function (b) { return b.c; });
      emaCache = { key: key, f: E.ema(cl, P.s.bt.fast), s: E.ema(cl, P.s.bt.slow) };
    }
    return emaCache;
  }
  function tag(x, y, w, h, bg, fg, text, border, font) {
    ctx.fillStyle = bg; ctx.fillRect(x, y, w, h);
    if (border) { ctx.strokeStyle = border; ctx.lineWidth = 1; ctx.strokeRect(x + .5, y + .5, w - 1, h - 1); }
    ctx.fillStyle = fg; ctx.font = font || ('13.5px ' + FONT); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(text, x + 5, y + h / 2 + .5);
  }
  function draw() {
    dirty = false; if (!W) return;
    var c = C(), A = R.agg, n = A.length, plotW = W - AXW, plotH = H - TIMEH, bw = view.bw;
    ctx.fillStyle = c.bg; ctx.fillRect(0, 0, W, H);
    var xOf = function (i) { return plotW - (n - 1 - i + view.off + .5) * bw; };
    var iMin = Math.max(0, Math.floor(n - 1 + view.off + .5 - plotW / bw) - 1), iMax = Math.min(n - 1, Math.ceil(n - 1 + view.off + .5) + 1);
    var hi = -Infinity, lo = Infinity;
    for (var i = iMin; i <= iMax; i++) { if (xOf(i) < -bw || xOf(i) > plotW + bw) continue; if (A[i].h > hi) hi = A[i].h; if (A[i].l < lo) lo = A[i].l; }
    if (!isFinite(hi)) { hi = bid() + 1; lo = bid() - 1; }
    var span0 = hi - lo || 1, lv = [bid(), ask()];
    P.a.pend.forEach(function (o) { lv.push(o.price); }); P.a.pos.forEach(function (o) { lv.push(o.entry); });
    lv.forEach(function (v) { if (v > hi && v - hi < span0 * 1.5) hi = v; if (v < lo && lo - v < span0 * 1.5) lo = v; });
    var pad = (hi - lo) * 0.08 || 0.5; hi += pad; lo -= pad;
    var yOf = function (p) { return plotH - (p - lo) / (hi - lo) * plotH; };
    var pOf = function (y) { return lo + (plotH - y) / plotH * (hi - lo); };
    view._yOf = yOf; view._pOf = pOf;
    var bd = bid(), ak = ask(), yA = Math.round(yOf(ak)) + .5, yB = Math.round(yOf(bd)) + .5;
    var bTop = yB - 13, bH = 46, aH = 24, aTop = Math.min(yA - 12, bTop - aH);
    // axis ticks
    var step = Math.max(0.05, Math.round((hi - lo) / (plotH / 40) / 0.05) * 0.05);
    ctx.font = '12.5px ' + FONT; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.strokeStyle = c.line; ctx.lineWidth = 1;
    for (var pv = Math.ceil(lo / step) * step; pv < hi; pv += step) {
      var yy = Math.round(yOf(pv)) + .5; if (yy < 6 || yy > plotH - 34) continue; if (yy > aTop - 8 && yy < bTop + bH + 8) continue;
      ctx.beginPath(); ctx.moveTo(plotW, yy); ctx.lineTo(plotW + 5, yy); ctx.stroke();
      ctx.fillStyle = c.ink; ctx.fillText(f2(pv).split('').join('\u200A'), plotW + 12, yy + .5);
    }
    // candles
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, plotW, plotH); ctx.clip();
    var body = Math.max(1, Math.round(bw * 0.62));
    for (i = iMin; i <= iMax; i++) {
      var b = A[i], x = Math.round(xOf(i)), up = b.c >= b.o, col = up ? c.bull : c.bear;
      ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x + .5, yOf(b.h)); ctx.lineTo(x + .5, yOf(b.l)); ctx.stroke();
      var yt = yOf(Math.max(b.o, b.c)), yb = yOf(Math.min(b.o, b.c));
      ctx.fillRect(Math.round(x - body / 2), Math.round(yt), body, Math.max(1, Math.round(yb - yt)));
    }
    if (P.s.ema) {
      var es = emaSeries();
      [[es.f, '#e0a020'], [es.s, '#8a4fd0']].forEach(function (pr) {
        ctx.strokeStyle = pr[1]; ctx.lineWidth = 1.4; ctx.beginPath(); var st = false;
        for (var k = iMin; k <= iMax; k++) { var X = xOf(k), Y = yOf(pr[0][k]); if (!st) { ctx.moveTo(X, Y); st = true; } else ctx.lineTo(X, Y); }
        ctx.stroke();
      });
    }
    // order / position lines
    var tags = [];
    function oline(price, color, label, dash) {
      var y = Math.round(yOf(price)) + .5; if (y < -20 || y > plotH + 20) return;
      ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.setLineDash(dash || [6, 4]); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(plotW, y); ctx.stroke(); ctx.setLineDash([]);
      if (label) { ctx.fillStyle = color; ctx.font = '15px ' + FONT; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillText(label, 10, y - 6); }
      tags.push({ y: y, price: price, color: color });
    }
    P.a.pend.forEach(function (o) {
      var col = o.side === 'buy' ? c.pend : c.sellc; oline(o.price, col, o.type.toUpperCase() + ' ' + o.lots.toFixed(2));
      if (o.sl) oline(o.sl, c.sellc, 'SL'); if (o.tp) oline(o.tp, c.pend, 'TP');
    });
    P.a.pos.forEach(function (o) {
      var col = o.side === 'buy' ? c.pend : c.sellc; oline(o.entry, col, o.side.toUpperCase() + ' ' + o.lots.toFixed(2) + '  ' + (fl(o) >= 0 ? '+' : '') + f2(fl(o)));
      if (o.sl) oline(o.sl, c.sellc, 'SL'); if (o.tp) oline(o.tp, c.pend, 'TP');
    });
    // ask + bid
    ctx.setLineDash([3, 3]); ctx.lineWidth = 1;
    ctx.strokeStyle = c.ask; ctx.beginPath(); ctx.moveTo(0, yA); ctx.lineTo(plotW, yA); ctx.stroke();
    ctx.strokeStyle = c.bid; ctx.beginPath(); ctx.moveTo(0, yB); ctx.lineTo(plotW, yB); ctx.stroke(); ctx.setLineDash([]);
    ctx.restore();
    // order price tags on axis
    tags.forEach(function (t) { tag(plotW + 3, t.y - 11, AXW - 4, 22, c.bg, t.color, f2(t.price), t.color); });
    // ask / bid labels (stacked like the reference)
    tag(plotW + 3, aTop, AXW - 4, aH, c.ask, '#fff', f2(ak));
    ctx.fillStyle = c.bid; ctx.fillRect(plotW + 3, bTop, AXW - 4, bH);
    ctx.fillStyle = c.bidtxt; ctx.font = '13.5px ' + FONT; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(f2(bd), plotW + 8, bTop + 14);
    ctx.fillStyle = c.bidsub; ctx.fillText(countdown(), plotW + 8, bTop + 33);
    // time axis
    var stepMin = niceTimeStep(Math.ceil(96 / bw)), sec = stepMin * 60;
    ctx.fillStyle = c.ink; ctx.font = '12.5px ' + FONT; ctx.textBaseline = 'middle'; ctx.strokeStyle = c.line;
    var lastLabelX = -1e9;
    for (i = iMin; i <= iMax; i++) {
      if (A[i].t % sec !== 0) continue; var tx = Math.round(xOf(i)); if (tx < 4 || tx > plotW - 20 || tx - lastLabelX < 80) continue;
      ctx.beginPath(); ctx.moveTo(tx + .5, plotH); ctx.lineTo(tx + .5, plotH + 6); ctx.stroke();
      ctx.textAlign = 'left'; ctx.fillText(fmtT(A[i].t), tx + 8, plotH + 15); lastLabelX = tx;
    }
    // frame
    ctx.strokeStyle = c.line; ctx.lineWidth = 1; ctx.strokeRect(.5, .5, plotW, plotH);
    // header text (exact wording from reference)
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left'; ctx.fillStyle = c.ink;
    ctx.font = '600 15px ' + FONT; var sym = P.s.symbol; ctx.fillText(sym, 10, 23);
    var sw = ctx.measureText(sym).width; ctx.font = '11px ' + FONT; ctx.fillText('\u25BE', 10 + sw + 7, 22);
    ctx.font = '15px ' + FONT; ctx.fillText(tfName(R.tf), 10 + sw + 25, 23);
    ctx.fillText(P.s.desc, 10, 44);
    // crosshair
    if (cross.on || cross.active) {
      var cx = Math.max(0, Math.min(plotW, cross.x)), cy = Math.max(0, Math.min(plotH, cross.y));
      ctx.strokeStyle = c.cross; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(Math.round(cx) + .5, 0); ctx.lineTo(Math.round(cx) + .5, plotH); ctx.moveTo(0, Math.round(cy) + .5); ctx.lineTo(plotW, Math.round(cy) + .5); ctx.stroke(); ctx.setLineDash([]);
      tag(plotW + 3, cy - 11, AXW - 4, 22, c.bg, c.ink, f2(pOf(cy)), c.cross);
      var bi = Math.round(n - 1 + view.off + .5 - (plotW - cx) / bw - .5);
      if (bi >= 0 && bi < n) {
        var q = A[bi], txt = fmtT(q.t) + '  O ' + f2(q.o) + '  H ' + f2(q.h) + '  L ' + f2(q.l) + '  C ' + f2(q.c);
        ctx.font = '12.5px ' + FONT; ctx.fillStyle = c.ink; ctx.textBaseline = 'alphabetic'; ctx.fillText(txt, 10, 64);
      }
    }
  }
  function loop() { if (dirty) draw(); requestAnimationFrame(loop); }

  // pointer handling: drag = pan, pinch / wheel = zoom, long-press or crosshair button = crosshair
  var ptrs = {}, g = null;
  function dist() { var k = Object.keys(ptrs); if (k.length < 2) return 0; var a = ptrs[k[0]], b = ptrs[k[1]]; return Math.hypot(a.x - b.x, a.y - b.y); }
  function clampView() { view.bw = Math.max(3, Math.min(48, view.bw)); var empty = Math.max(4, ((W - AXW) / view.bw) * 0.7); view.off = Math.max(-(R.agg.length - 5), Math.min(empty, view.off)); }
  cv.addEventListener('pointerdown', function (e) {
    cv.setPointerCapture(e.pointerId); var r = cv.getBoundingClientRect(); ptrs[e.pointerId] = { x: e.clientX - r.left, y: e.clientY - r.top };
    var k = Object.keys(ptrs).length;
    g = { x0: ptrs[e.pointerId].x, off0: view.off, bw0: view.bw, d0: dist(), moved: false };
    clearTimeout(cv._lp);
    if (k === 1) cv._lp = setTimeout(function () { if (!g.moved) { cross.active = true; cross.x = ptrs[e.pointerId].x; cross.y = ptrs[e.pointerId].y; dirty = true; } }, 380);
    if (cross.on) { cross.x = ptrs[e.pointerId].x; cross.y = ptrs[e.pointerId].y; dirty = true; }
  });
  cv.addEventListener('pointermove', function (e) {
    if (!ptrs[e.pointerId]) return; var r = cv.getBoundingClientRect(); ptrs[e.pointerId] = { x: e.clientX - r.left, y: e.clientY - r.top };
    var k = Object.keys(ptrs).length;
    if (k >= 2 && g.d0) { g.moved = true; view.bw = g.bw0 * dist() / g.d0; clampView(); dirty = true; return; }
    if (cross.on || cross.active) { cross.x = ptrs[e.pointerId].x; cross.y = ptrs[e.pointerId].y; dirty = true; return; }
    var dx = ptrs[e.pointerId].x - g.x0; if (Math.abs(dx) > 5) g.moved = true;
    if (g.moved) { view.off = g.off0 - dx / view.bw; clampView(); dirty = true; }
  });
  function up(e) { delete ptrs[e.pointerId]; clearTimeout(cv._lp); if (!Object.keys(ptrs).length) { cross.active = false; dirty = true; } else g = { x0: 0, off0: view.off, bw0: view.bw, d0: 0, moved: true }; }
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', function (e) { e.preventDefault(); view.bw *= e.deltaY < 0 ? 1.1 : 0.9; clampView(); dirty = true; }, { passive: false });

  /* ---------- toolbar / replay ---------- */
  function setTf(m) { P.s.tf = m; R.setTf(m); emaCache = null; $('#tfBtn').textContent = tfName(m); save(); dirty = true; }
  $('#tfBtn').onclick = function () {
    sheet('Timeframe', TFS.map(function (t) { return '<div class="opt' + (t[1] === R.tf ? ' on' : '') + '" data-m="' + t[1] + '">' + t[0] + '<span>' + (t[1] === R.tf ? '\u2713' : '') + '</span></div>'; }).join(''), function (b) {
      $$('.opt', b).forEach(function (o) { o.onclick = function () { setTf(+o.dataset.m); closeSheet(); }; });
    });
  };
  $('#btnCross').onclick = function () { cross.on = !cross.on; this.classList.toggle('on', cross.on); if (cross.on) { cross.x = (W - AXW) / 2; cross.y = (H - TIMEH) / 2; } dirty = true; };
  $('#btnInd').onclick = function () { P.s.ema = !P.s.ema; this.classList.toggle('on', P.s.ema); save(); dirty = true; toast(P.s.ema ? 'EMA ' + P.s.bt.fast + ' / ' + P.s.bt.slow + ' on' : 'Indicators off'); };
  $('#btnObj').onclick = function () { showTab('trade'); };
  $('#btnTrade').onclick = function () { orderSheet(); };
  $('#btnReplay').onclick = function () { $('#rbar').classList.toggle('hide'); };
  $('#btnMore').onclick = function () {
    sheet('More', '<div class="opt" id="m1">New order<span>\u203A</span></div><div class="opt" id="m2">Go to date\u2026<span>\u203A</span></div><div class="opt" id="m3">Run backtest<span>\u203A</span></div><div class="opt" id="m4">Jump to latest candle<span>\u203A</span></div>', function (b) {
      $('#m1', b).onclick = function () { closeSheet(); orderSheet(); };
      $('#m2', b).onclick = function () { closeSheet(); gotoSheet(); };
      $('#m3', b).onclick = function () { closeSheet(); histSeg = 'bt'; showTab('history'); };
      $('#m4', b).onclick = function () { closeSheet(); view.off = 7; dirty = true; };
    });
  };
  function gotoSheet() {
    var cur = fmtDT(R.now().t).replace(/\./g, '-').replace(' ', 'T');
    sheet('Replay from date (UTC)', '<div class="form"><label>Date and time</label><input id="gdt" type="datetime-local" value="' + cur + '"><div class="msg">First data: ' + fmtDT(M1[0].t) + ' \u2022 Last: ' + fmtDT(M1[M1.length - 1].t) + '</div><button class="btn" id="gdo" style="width:100%">Go</button></div>', function (b) {
      $('#gdo', b).onclick = function () { var v = $('#gdt', b).value; var t = Date.parse(v + ':00Z') / 1000; if (isNaN(t)) return; stopPlay(); R.setCursor(idxAtOrAfter(t)); view.off = 7; closeSheet(); afterStep(); };
    });
  }
  function seekToTime(t) { stopPlay(); R.setCursor(idxAtOrAfter(t)); view.off = 7; showTab('chart'); afterStep(); }

  function setPlaying(on) {
    playing = on; $('#rPlay').innerHTML = on ? '<svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l13-7.5z"/></svg>';
    clearInterval(timer); if (on) { acc = 0; timer = setInterval(function () { acc += P.s.speed / 10; var n = Math.floor(acc); acc -= n; for (var i = 0; i < n; i++) if (!stepOnce()) { setPlaying(false); toast('End of data'); break; } }, 100); }
  }
  function stopPlay() { if (playing) setPlaying(false); }
  $('#rPlay').onclick = function () { setPlaying(!playing); };
  $('#rStep').onclick = function () { stopPlay(); if (!stepOnce()) toast('End of data'); };
  $('#rStart').onclick = function () { stopPlay(); R.setCursor(Math.max(0, R.cursor - 1440)); view.off = 7; afterStep(); toast('Back 1 day'); };
  $('#rSpd').onclick = function () { var i = SPEEDS.indexOf(P.s.speed); P.s.speed = SPEEDS[(i + 1) % SPEEDS.length]; this.textContent = P.s.speed + '\u00D7'; save(); };
  $('#rSpd').textContent = P.s.speed + '\u00D7';

  /* ---------- trading engine glue ---------- */
  function fl(o) { return E.pnl(o, o.side === 'buy' ? bid() : ask(), P.s.contract); }
  function equity() { return P.a.balance + P.a.pos.reduce(function (s, o) { return s + fl(o); }, 0); }
  function stepOnce() {
    var b = R.step(); if (!b) return false;
    var sp = P.s.spread, changed = false;
    // pending fills first (no same-bar exit check: conservative)
    var filled = [];
    P.a.pend = P.a.pend.filter(function (o) {
      var px = E.pendingFill(o, b, sp); if (px === null) return true;
      P.a.pos.push({ id: o.id, side: o.side, lots: o.lots, entry: E.round2(px), sl: o.sl, tp: o.tp, openT: b.t, fresh: true }); filled.push(o); changed = true; return false;
    });
    P.a.pos = P.a.pos.filter(function (o) {
      if (o.fresh) { delete o.fresh; return true; }
      var x = E.checkExit(o, b, sp); if (!x) return true;
      closeDeal(o, x.px, x.why, b.t); changed = true; return false;
    });
    if (filled.length) toast(filled[0].type.toUpperCase() + ' filled'); 
    if (changed) save();
    afterStep(); return true;
  }
  function closeDeal(o, px, why, t) {
    var pl = E.round2(E.pnl(o, px, P.s.contract)), risk = o.sl ? Math.abs(o.entry - o.sl) : 0;
    P.a.balance = E.round2(P.a.balance + pl);
    P.a.deals.unshift({ id: o.id, side: o.side, lots: o.lots, entry: o.entry, exit: E.round2(px), sl: o.sl, tp: o.tp, openT: o.openT, closeT: t, why: why, pnl: pl, r: risk ? E.round2((px - o.entry) * (o.side === 'buy' ? 1 : -1) / risk) : 0 });
    if (why !== 'manual') toast(why + ' hit: ' + (pl >= 0 ? '+' : '') + f2(pl) + ' USD');
  }
  function afterStep() { dirty = true; if (tab !== 'chart') renderTab(); }

  /* order validation + placement */
  function validate(o) {
    if (!(o.lots >= 0.01 && o.lots <= 100)) return 'Volume must be 0.01 \u2013 100.00';
    var ref = o.type === 'market' ? (o.side === 'buy' ? ask() : bid()) : o.price;
    if (o.type !== 'market') {
      if (!(o.price > 0)) return 'Enter a price';
      if (o.type === 'buy limit' && !(o.price < ask())) return 'Buy limit must be below ' + f2(ask());
      if (o.type === 'buy stop' && !(o.price > ask())) return 'Buy stop must be above ' + f2(ask());
      if (o.type === 'sell limit' && !(o.price > bid())) return 'Sell limit must be above ' + f2(bid());
      if (o.type === 'sell stop' && !(o.price < bid())) return 'Sell stop must be below ' + f2(bid());
    }
    var c = E.calcOrder({ side: o.side, entry: ref, sl: o.sl, tp: o.tp, lots: o.lots, contract: P.s.contract });
    if (!c.valid) return o.side === 'buy' ? 'Buy: SL must be below and TP above the entry price' : 'Sell: SL must be above and TP below the entry price';
    return '';
  }
  function place(o) {
    var err = validate(o); if (err) return err;
    var id = P.a.nextId++;
    if (o.type === 'market') P.a.pos.push({ id: id, side: o.side, lots: o.lots, entry: o.side === 'buy' ? ask() : bid(), sl: o.sl || 0, tp: o.tp || 0, openT: R.now().t });
    else P.a.pend.push({ id: id, type: o.type, side: o.side, price: o.price, lots: o.lots, sl: o.sl || 0, tp: o.tp || 0 });
    save(); afterStep(); return '';
  }
  function orderSheet() {
    var st = { type: 'market', side: 'buy' };
    sheet('New order', '<div class="form">' +
      '<label>Type</label><select id="oType"><option value="market">Market execution</option><option value="buy limit">Buy Limit</option><option value="sell limit">Sell Limit</option><option value="buy stop">Buy Stop</option><option value="sell stop">Sell Stop</option></select>' +
      '<div id="oSideW"><label>Side</label><div class="seg" style="margin:0"><button data-sd="buy" class="on">Buy</button><button data-sd="sell">Sell</button></div></div>' +
      '<div id="oPriceW" class="hide"><label>Price</label><input id="oPrice" type="number" step="0.01" inputmode="decimal"></div>' +
      '<div class="row2"><div><label>Volume (lots)</label><input id="oLots" type="number" step="0.01" min="0.01" value="' + P.s.lots + '" inputmode="decimal"></div><div><label>Risk % \u2192 lots</label><input id="oRisk" type="number" step="0.1" placeholder="e.g. 1" inputmode="decimal"></div></div>' +
      '<div class="row2"><div><label>Stop loss</label><input id="oSL" type="number" step="0.01" inputmode="decimal"></div><div><label>Take profit</label><input id="oTP" type="number" step="0.01" inputmode="decimal"></div></div>' +
      '<div style="margin:10px 0 0;display:flex;gap:8px"><button class="chip" id="oAtr">Auto SL/TP (ATR \u00D7 ' + P.s.bt.slMult + ', ' + P.s.bt.rr + 'R)</button></div>' +
      '<div class="msg" id="oCalc"></div><div class="msg err" id="oErr"></div>' +
      '<button class="btn" id="oGo" style="width:100%;margin-top:6px">Place order</button></div>', function (b) {
        var g = function (id) { return $('#' + id, b); }, num = function (id) { var v = parseFloat(g(id).value); return isNaN(v) ? 0 : v; };
        function side() { return st.type === 'market' ? st.side : (st.type.indexOf('buy') === 0 ? 'buy' : 'sell'); }
        function entryRef() { return st.type === 'market' ? (side() === 'buy' ? ask() : bid()) : num('oPrice'); }
        function calc() {
          var c = E.calcOrder({ side: side(), entry: entryRef(), sl: num('oSL'), tp: num('oTP'), lots: num('oLots'), contract: P.s.contract });
          g('oCalc').textContent = (c.risk !== null ? 'Risk ' + money(c.risk) + ' USD' : 'No SL') + '  \u2022  ' + (c.reward !== null ? 'Reward ' + money(c.reward) + ' USD' : 'No TP') + (c.rr ? '  \u2022  R:R 1:' + c.rr.toFixed(2) : '');
          var o = { type: st.type, side: side(), lots: num('oLots'), price: num('oPrice'), sl: num('oSL'), tp: num('oTP') };
          g('oErr').textContent = (num('oLots') ? validate(o) : '');
        }
        function setType(t) {
          st.type = t; g('oSideW').classList.toggle('hide', t !== 'market'); g('oPriceW').classList.toggle('hide', t === 'market');
          var d = { 'buy limit': bid() - 5, 'sell limit': bid() + 5, 'buy stop': ask() + 5, 'sell stop': bid() - 5 }[t]; if (d) g('oPrice').value = f2(d); calc();
        }
        g('oType').onchange = function () { setType(this.value); };
        $$('[data-sd]', b).forEach(function (x) { x.onclick = function () { st.side = x.dataset.sd; $$('[data-sd]', b).forEach(function (y) { y.classList.toggle('on', y === x); }); calc(); }; });
        ['oPrice', 'oLots', 'oSL', 'oTP'].forEach(function (id) { g(id).oninput = calc; });
        g('oRisk').oninput = function () { var r = num('oRisk'), sl = num('oSL'); if (r > 0 && sl) { g('oLots').value = E.lotsForRisk(equity(), r, entryRef(), sl, P.s.contract).toFixed(2); calc(); } else if (r > 0) g('oErr').textContent = 'Set a stop loss first to size by risk'; };
        g('oSL').addEventListener('input', function () { if (num('oRisk')) g('oRisk').oninput(); });
        g('oAtr').onclick = function () {
          var at = E.atr(R.agg, P.s.bt.atrN), a = at[at.length - 1], lv = E.atrLevels(side(), entryRef(), a, P.s.bt.slMult, P.s.bt.rr);
          g('oSL').value = f2(lv.sl); g('oTP').value = f2(lv.tp); calc();
        };
        g('oGo').onclick = function () {
          var o = { type: st.type, side: side(), lots: num('oLots'), price: num('oPrice'), sl: num('oSL'), tp: num('oTP') };
          var err = place(o); if (err) { g('oErr').textContent = err; return; }
          P.s.lots = o.lots; save(); closeSheet(); toast(o.type === 'market' ? o.side.toUpperCase() + ' ' + o.lots.toFixed(2) + ' @ ' + f2(o.side === 'buy' ? ask() : bid()) : o.type.toUpperCase() + ' placed');
        };
        calc();
      });
  }
  function modifySheet(o) {
    sheet('Modify #' + o.id, '<div class="form"><div class="row2"><div><label>Stop loss</label><input id="mSL" type="number" step="0.01" value="' + (o.sl || '') + '"></div><div><label>Take profit</label><input id="mTP" type="number" step="0.01" value="' + (o.tp || '') + '"></div></div><div class="msg err" id="mErr"></div><button class="btn" id="mGo" style="width:100%">Save</button></div>', function (b) {
      $('#mGo', b).onclick = function () {
        var sl = parseFloat($('#mSL', b).value) || 0, tp = parseFloat($('#mTP', b).value) || 0;
        var c = E.calcOrder({ side: o.side, entry: o.entry !== undefined ? o.entry : o.price, sl: sl, tp: tp, lots: o.lots, contract: P.s.contract });
        if (!c.valid) { $('#mErr', b).textContent = 'SL/TP are on the wrong side of the entry price'; return; }
        o.sl = sl; o.tp = tp; save(); closeSheet(); afterStep(); dirty = true;
      };
    });
  }

  /* ---------- screens ---------- */
  function renderQuotes() {
    var dd = R.tf === 1440 ? R.cur : (function () { var a = E.aggregate(M1.slice(Math.max(0, R.cursor - 1440), R.cursor + 1), 1440); return a[a.length - 1]; })();
    var d = bid() - dd.o, cls = d >= 0 ? 'up' : 'dn';
    $('#quotesBody').innerHTML = '<div class="qrow" id="q1"><div class="l"><div class="s">' + P.s.symbol + '</div><div class="d">' + fmtT(R.now().t + 60) + ' \u2022 ' + P.s.desc + '</div><div class="d">H: ' + f2(dd.h) + '  L: ' + f2(dd.l) + '  ' + (d >= 0 ? '+' : '') + f2(d) + '</div></div><div class="p"><b class="' + cls + '">' + f2(bid()) + '</b><b class="' + cls + '">' + f2(ask()) + '</b></div></div>' +
      '<div class="note">Replay clock (UTC). ' + dataInfo.note + '</div>';
    $('#q1').onclick = function () { showTab('chart'); };
  }
  function renderTrade() {
    var eq = equity(), flo = eq - P.a.balance, h = '<div class="sec">Account (simulated)</div>' +
      kv('Balance', money(P.a.balance)) + kv('Equity', money(eq)) + kv('Floating P/L', '<span class="' + (flo >= 0 ? 'up' : 'dn') + '">' + (flo >= 0 ? '+' : '') + money(flo) + '</span>') +
      '<div class="sec">Positions (' + P.a.pos.length + ')</div>';
    if (!P.a.pos.length) h += '<div class="msg">No open positions</div>';
    P.a.pos.forEach(function (o) {
      var v = fl(o); h += '<div class="pos"><div class="t"><span>' + P.s.symbol + ', <span class="' + (o.side === 'buy' ? 'up' : 'dn') + '">' + o.side + ' ' + o.lots.toFixed(2) + '</span></span><span class="' + (v >= 0 ? 'up' : 'dn') + '">' + (v >= 0 ? '+' : '') + f2(v) + '</span></div>' +
        '<div class="u"><span>' + f2(o.entry) + ' \u2192 ' + f2(o.side === 'buy' ? bid() : ask()) + '</span><span>SL ' + (o.sl ? f2(o.sl) : '\u2014') + '  TP ' + (o.tp ? f2(o.tp) : '\u2014') + '</span></div>' +
        '<div class="a"><button class="chip" data-close="' + o.id + '">Close</button><button class="chip" data-mod="' + o.id + '">Modify</button></div></div>';
    });
    h += '<div class="sec">Pending orders (' + P.a.pend.length + ')</div>'; if (!P.a.pend.length) h += '<div class="msg">No pending orders</div>';
    P.a.pend.forEach(function (o) {
      h += '<div class="pos"><div class="t"><span>' + P.s.symbol + ', ' + o.type + ' ' + o.lots.toFixed(2) + '</span><span>' + f2(o.price) + '</span></div><div class="u"><span>SL ' + (o.sl ? f2(o.sl) : '\u2014') + '  TP ' + (o.tp ? f2(o.tp) : '\u2014') + '</span></div>' +
        '<div class="a"><button class="chip" data-cancel="' + o.id + '">Cancel</button><button class="chip" data-modp="' + o.id + '">Modify</button></div></div>';
    });
    var el = $('#tradeBody'); el.innerHTML = h;
    $$('[data-close]', el).forEach(function (b) { b.onclick = function () { var o = P.a.pos.filter(function (x) { return x.id == b.dataset.close; })[0]; P.a.pos = P.a.pos.filter(function (x) { return x !== o; }); closeDeal(o, o.side === 'buy' ? bid() : ask(), 'manual', R.now().t); save(); afterStep(); renderTrade(); }; });
    $$('[data-cancel]', el).forEach(function (b) { b.onclick = function () { P.a.pend = P.a.pend.filter(function (x) { return x.id != b.dataset.cancel; }); save(); dirty = true; renderTrade(); }; });
    $$('[data-mod]', el).forEach(function (b) { b.onclick = function () { modifySheet(P.a.pos.filter(function (x) { return x.id == b.dataset.mod; })[0]); }; });
    $$('[data-modp]', el).forEach(function (b) { b.onclick = function () { modifySheet(P.a.pend.filter(function (x) { return x.id == b.dataset.modp; })[0]); }; });
  }
  $('#tNew').onclick = function () { orderSheet(); };
  function kv(a, b) { return '<div class="kv"><span>' + a + '</span><b>' + b + '</b></div>'; }
  function statsGrid(s) {
    return '<div class="grid2">' + kv('Net profit', '<span class="' + (s.net >= 0 ? 'up' : 'dn') + '">' + (s.net >= 0 ? '+' : '') + money(s.net) + '</span>') + kv('Trades', s.trades) + kv('Win rate', s.winRate.toFixed(1) + '%') + kv('Profit factor', isFinite(s.profitFactor) ? s.profitFactor.toFixed(2) : '\u221E') + kv('Max DD', s.maxDDPct.toFixed(1) + '%') + kv('Avg R', s.avgR.toFixed(2)) + kv('Gross profit', money(s.grossProfit)) + kv('Gross loss', '-' + money(s.grossLoss)) + '</div>';
  }
  function dealRow(d, i, attr) {
    return '<div class="pos" ' + attr + '="' + i + '"><div class="t"><span class="' + (d.side === 'buy' ? 'up' : 'dn') + '">' + d.side.toUpperCase() + ' ' + d.lots.toFixed(2) + '</span><span class="' + (d.pnl >= 0 ? 'up' : 'dn') + '">' + (d.pnl >= 0 ? '+' : '') + f2(d.pnl) + '</span></div><div class="u"><span>' + f2(d.entry) + ' \u2192 ' + f2(d.exit) + ' (' + d.why + (d.r ? ', ' + (d.r > 0 ? '+' : '') + d.r + 'R' : '') + ')</span><span>' + fmtT(d.closeT !== undefined ? d.closeT : d.exitT) + '</span></div></div>';
  }
  function renderHistory() {
    $$('#histSeg button').forEach(function (b) { b.classList.toggle('on', b.dataset.s === histSeg); });
    var el = $('#histBody'), h = '';
    if (histSeg === 'deals') {
      var s = E.stats(P.a.deals.slice().reverse().map(function (d) { return { pnl: d.pnl, r: d.r }; }), 10000);
      h += '<div class="sec">Manual / replay trades</div>' + (P.a.deals.length ? statsGrid(s) : '<div class="msg">No closed trades yet. Place a trade on the chart and run the replay.</div>');
      h += P.a.deals.slice(0, 100).map(function (d, i) { return dealRow(d, i, 'data-d'); }).join('');
      el.innerHTML = h;
    } else {
      var p = P.s.bt;
      h += '<div class="form"><div class="row2"><div><label>Fast EMA</label><input id="bFast" type="number" value="' + p.fast + '"></div><div><label>Slow EMA</label><input id="bSlow" type="number" value="' + p.slow + '"></div></div>' +
        '<div class="row2"><div><label>ATR stop \u00D7</label><input id="bSl" type="number" step="0.1" value="' + p.slMult + '"></div><div><label>Reward : Risk</label><input id="bRr" type="number" step="0.1" value="' + p.rr + '"></div></div>' +
        '<div class="row2"><div><label>Lots</label><input id="bLots" type="number" step="0.01" value="' + p.lots + '"></div><div><label>Data range</label><select id="bScope"><option value="full">All data</option><option value="replay">Up to replay position</option></select></div></div>' +
        '<div class="msg">Timeframe: ' + tfName(R.tf) + ' \u2022 EMA cross, entry next bar open, spread ' + P.s.spread + '. If SL and TP are inside one bar, SL is assumed first.</div>' +
        '<button class="btn" id="bRun" style="width:100%">Run backtest</button></div>';
      if (bt) {
        h += '<div class="sec">Result \u2022 ' + bt.tfName + ' \u2022 ' + bt.bars + ' bars</div>' + statsGrid(bt.stats) + '<canvas class="eq" id="eqc"></canvas><div class="sec">Trades (tap to review on chart)</div>' +
          bt.trades.slice(-100).reverse().map(function (d, i) { return dealRow(d, bt.trades.length - 1 - i, 'data-bt'); }).join('');
      }
      el.innerHTML = h; $('#bScope').value = p.scope;
      $('#bRun').onclick = runBacktest;
      if (bt) drawEq($('#eqc'), bt.stats.curve);
      $$('[data-bt]', el).forEach(function (r) { r.onclick = function () { seekToTime(bt.trades[+r.dataset.bt].entryT); }; });
    }
    $$('[data-d]', el).forEach(function (r) { r.onclick = function () { seekToTime(P.a.deals[+r.dataset.d].openT); }; });
  }
  $$('#histSeg button').forEach(function (b) { b.onclick = function () { histSeg = b.dataset.s; renderHistory(); }; });
  function runBacktest() {
    var p = P.s.bt; p.fast = +$('#bFast').value || 9; p.slow = +$('#bSlow').value || 21; p.slMult = +$('#bSl').value || 1.5; p.rr = +$('#bRr').value || 2; p.lots = +$('#bLots').value || 0.1; p.scope = $('#bScope').value;
    if (p.fast >= p.slow) { toast('Fast EMA must be smaller than slow EMA'); return; }
    var bars = p.scope === 'replay' ? E.aggregate(M1.slice(0, R.cursor + 1), R.tf) : E.aggregate(M1, R.tf);
    var res = E.backtest(bars, { fast: p.fast, slow: p.slow, atrN: p.atrN, slMult: p.slMult, rr: p.rr, lots: p.lots, balance: 10000, spread: P.s.spread, contract: P.s.contract });
    bt = { stats: res.stats, trades: res.trades, tfName: tfName(R.tf), bars: bars.length }; emaCache = null; save(); renderHistory();
    if (!res.trades.length) toast('No trades produced. Try a longer data range or a smaller timeframe.');
  }
  function drawEq(c, curve) {
    var r = c.getBoundingClientRect(), d = window.devicePixelRatio || 1; c.width = r.width * d; c.height = r.height * d; var x = c.getContext('2d'); x.setTransform(d, 0, 0, d, 0, 0);
    var mn = Math.min.apply(null, curve), mx = Math.max.apply(null, curve); if (mx === mn) mx = mn + 1;
    x.strokeStyle = C().pend; x.lineWidth = 2; x.beginPath();
    curve.forEach(function (v, i) { var X = 8 + i / Math.max(1, curve.length - 1) * (r.width - 16), Y = r.height - 8 - (v - mn) / (mx - mn) * (r.height - 16); if (i) x.lineTo(X, Y); else x.moveTo(X, Y); }); x.stroke();
  }
  function renderSettings() {
    var s = P.s, el = $('#setBody');
    el.innerHTML = '<div class="sec">Appearance</div><div class="seg"><button data-th="light">Light</button><button data-th="dark">Dark</button><button data-th="auto">Auto</button></div>' +
      '<div class="sec">Chart</div><div class="form"><div class="row2"><div><label>Symbol label</label><input id="sSym" value="' + s.symbol + '"></div><div><label>Spread (USD)</label><input id="sSpr" type="number" step="0.01" value="' + s.spread + '"></div></div>' +
      '<div class="row2"><div><label>Contract size (oz / lot)</label><input id="sCt" type="number" value="' + s.contract + '"></div><div><label>Start balance</label><input id="sBal" type="number" value="' + P.a.balance + '"></div></div></div>' +
      '<div class="sec">Data</div><div class="msg">' + dataInfo.note + '<br>' + M1.length + ' M1 bars \u2022 ' + fmtDT(M1[0].t) + ' \u2192 ' + fmtDT(M1[M1.length - 1].t) + ' UTC</div>' +
      '<div class="form"><button class="btn gray" id="sCsv" style="width:100%">Import M1 CSV (time,open,high,low,close)</button><div style="height:8px"></div><button class="btn gray" id="sGen" style="width:100%">Use sample data</button><div style="height:8px"></div><button class="btn red" id="sReset" style="width:100%">Reset account &amp; history</button></div>' +
      '<div class="sec">About</div><div class="note">Rewind Charts \u2014 private build. Chart look follows the user\'s own MT5 screenshots. Not affiliated with or endorsed by MetaQuotes. Contains no MetaQuotes code, logos or assets. No third-party libraries are used. Not for publication or redistribution without a licence/brand review. This is a simulator; results are not trading advice.</div>';
    $$('[data-th]', el).forEach(function (b) { b.classList.toggle('on', b.dataset.th === s.theme); b.onclick = function () { s.theme = b.dataset.th; save(); applyTheme(); renderSettings(); }; });
    $('#sSym').onchange = function () { s.symbol = this.value.trim() || 'XAUUSD.m'; save(); dirty = true; };
    $('#sSpr').onchange = function () { s.spread = Math.max(0, +this.value || 0); save(); dirty = true; };
    $('#sCt').onchange = function () { s.contract = Math.max(1, +this.value || 100); save(); };
    $('#sBal').onchange = function () { if (!P.a.pos.length && !P.a.pend.length) { P.a.balance = Math.max(1, +this.value || 10000); save(); } else { this.value = P.a.balance; toast('Close open trades before changing the balance'); } };
    $('#sCsv').onclick = function () { $('#csvIn').click(); };
    $('#sGen').onclick = function () { useData(E.genM1(40, 7, Date.UTC(2026, 10, 2) / 1000, 3480), { kind: 'sample', note: DEF_NOTE }, Date.UTC(2026, 11, 14, 14) / 1000); };
    $('#sReset').onclick = function () { P.a = clone(DEF.a); bt = null; save(); afterStep(); toast('Account reset'); renderSettings(); };
  }
  var DEF_NOTE = 'Synthetic sample data (seeded random walk). These are NOT real XAUUSD prices.';

  /* ---------- CSV import ---------- */
  function parseTime(s) {
    s = String(s).trim(); if (/^\d+(\.\d+)?$/.test(s)) { var n = +s; return n > 1e11 ? Math.floor(n / 1000) : Math.floor(n); }
    var m = s.match(/^(\d{4})[.\-\/](\d{2})[.\-\/](\d{2})[ T]?(\d{2})?:?(\d{2})?:?(\d{2})?/); if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)) / 1000;
    var t = Date.parse(s); return isNaN(t) ? NaN : Math.floor(t / 1000);
  }
  function parseCsv(txt) {
    var rows = txt.split(/\r?\n/), out = [];
    rows.forEach(function (ln) {
      ln = ln.trim(); if (!ln) return; var c = ln.split(/[,;\t]/).map(function (x) { return x.trim(); });
      if (c.length >= 6 && /^\d{4}[.\-]\d{2}[.\-]\d{2}$/.test(c[0]) && /^\d{2}:\d{2}/.test(c[1])) c = [c[0] + ' ' + c[1]].concat(c.slice(2)); // MT5 export: date, time, O, H, L, C
      if (c.length < 5) return; var t = parseTime(c[0]), o = +c[1], h = +c[2], l = +c[3], cl = +c[4];
      if (isNaN(t) || isNaN(o) || isNaN(h) || isNaN(l) || isNaN(cl)) return; out.push({ t: t, o: o, h: Math.max(h, o, cl), l: Math.min(l, o, cl), c: cl });
    });
    out.sort(function (a, b) { return a.t - b.t; }); return out.filter(function (b, i) { return i === 0 || b.t !== out[i - 1].t; });
  }
  function useData(m1, info, startT) {
    stopPlay(); M1 = m1; dataInfo = info; P.a.pos = []; P.a.pend = []; bt = null;
    R = new E.Replay(M1, P.s.tf, Math.min(M1.length - 1, Math.max(0, idxAtOrAfter(startT || M1[Math.floor(M1.length * .3)].t)))); emaCache = null; view.off = 7; save(); afterStep(); renderTab(); toast('Data loaded: ' + M1.length + ' bars');
  }
  $('#csvIn').onchange = function () {
    var f = this.files[0]; if (!f) return; var rd = new FileReader();
    rd.onload = function () {
      var rows = parseCsv(String(rd.result)); this.value = '';
      if (rows.length < 500) { toast('Need at least 500 valid rows (time,open,high,low,close). Found ' + rows.length); return; }
      var gaps = rows.slice(1).map(function (b, i) { return b.t - rows[i].t; }).sort(function (a, b) { return a - b; }), med = gaps[gaps.length >> 1];
      useData(rows, { kind: 'csv', note: 'Imported file: ' + f.name + ' (' + rows.length + ' bars, median spacing ' + med + 's' + (med > 60 ? ' \u2014 coarser than M1, so replay steps are coarser and lower timeframes are not meaningful' : '') + '). Check the provider\'s licence terms before commercial use.' });
    }.bind(this); rd.readAsText(f);
  };

  /* ---------- init ---------- */
  $('#tfBtn').textContent = tfName(R.tf); $('#btnInd').classList.toggle('on', P.s.ema);
  applyTheme(); resize(); requestAnimationFrame(function () { resize(); loop(); }); setInterval(function () { dirty = true; }, 1000);
  window.__rw = { E: E, P: function () { return P; }, R: function () { return R; }, M1: function () { return M1; }, view: view, stepOnce: stepOnce, place: place, setTf: setTf, showTab: showTab, runBacktest: runBacktest, bid: bid, ask: ask, setPlaying: setPlaying, parseCsv: parseCsv, equity: equity, state: function () { return { bt: bt, playing: playing }; } };
})();
