/* Rewind Charts engine: data, aggregation, replay, orders, backtest.
   Pure logic, no DOM. Original code, no third-party dependencies. */
(function (root) {
  'use strict';
  var TF = { M1: 1, M5: 5, M15: 15, M30: 30, H1: 60, H4: 240, D1: 1440 };
  var CONTRACT = 100; // XAUUSD: 1.00 lot = 100 oz, so $1 move = $100 per lot

  function rng(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      var t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gauss(r) { var u = 1 - r(), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

  /* SYNTHETIC sample data (not real market prices). Weekdays only, 24h, M1 bars. */
  function genM1(days, seed, startSec, startPrice) {
    var r = rng(seed), out = [], p = startPrice || 3500, t = startSec, made = 0, vol = 0.22;
    while (made < days) {
      var d = new Date(t * 1000).getUTCDay();
      if (d === 0 || d === 6) { t += 86400 - (t % 86400); continue; }
      for (var m = 0; m < 1440; m++, t += 60) {
        vol = Math.max(0.08, Math.min(0.7, vol + (r() - 0.5) * 0.02));
        var drift = Math.sin(t / 40000) * 0.01;
        var o = p, c = o + drift + gauss(r) * vol;
        var h = Math.max(o, c) + Math.abs(gauss(r)) * vol * 0.5;
        var l = Math.min(o, c) - Math.abs(gauss(r)) * vol * 0.5;
        out.push({ t: t, o: round2(o), h: round2(h), l: round2(l), c: round2(c) });
        p = c;
      }
      made++;
    }
    return out;
  }
  function round2(x) { return Math.round(x * 100) / 100; }

  function bucket(t, tf) { var s = tf * 60; return Math.floor(t / s) * s; }
  function aggregate(m1, tf) {
    if (tf === 1) return m1.map(function (b) { return { t: b.t, o: b.o, h: b.h, l: b.l, c: b.c }; });
    var out = [], cur = null;
    for (var i = 0; i < m1.length; i++) { cur = addTo(out, cur, m1[i], tf); }
    return out;
  }
  /* Adds one M1 bar into an aggregated array (used for incremental replay). */
  function addTo(out, cur, b, tf) {
    var k = bucket(b.t, tf);
    if (cur && cur.t === k) {
      if (b.h > cur.h) cur.h = b.h;
      if (b.l < cur.l) cur.l = b.l;
      cur.c = b.c;
    } else {
      cur = { t: k, o: b.o, h: b.h, l: b.l, c: b.c };
      out.push(cur);
    }
    return cur;
  }

  function ema(vals, n) {
    var k = 2 / (n + 1), out = new Array(vals.length), e = vals[0];
    for (var i = 0; i < vals.length; i++) { e = i === 0 ? vals[0] : vals[i] * k + e * (1 - k); out[i] = e; }
    return out;
  }
  function atr(bars, n) {
    var out = new Array(bars.length), a = 0;
    for (var i = 0; i < bars.length; i++) {
      var pc = i ? bars[i - 1].c : bars[i].o;
      var tr = Math.max(bars[i].h - bars[i].l, Math.abs(bars[i].h - pc), Math.abs(bars[i].l - pc));
      a = i < n ? (a * i + tr) / (i + 1) : (a * (n - 1) + tr) / n;
      out[i] = a;
    }
    return out;
  }

  /* ---- Replay: future candles are never exposed ---- */
  function Replay(m1, tf, cursor) {
    this.m1 = m1; this.tf = tf; this.setCursor(cursor);
  }
  Replay.prototype.rebuild = function () {
    this.agg = []; this.cur = null;
    for (var i = 0; i <= this.cursor; i++) this.cur = addTo(this.agg, this.cur, this.m1[i], this.tf);
  };
  Replay.prototype.setCursor = function (c) {
    this.cursor = Math.max(0, Math.min(this.m1.length - 1, c)); this.rebuild();
  };
  Replay.prototype.setTf = function (tf) { this.tf = tf; this.rebuild(); };
  Replay.prototype.atEnd = function () { return this.cursor >= this.m1.length - 1; };
  Replay.prototype.step = function () {
    if (this.atEnd()) return null;
    this.cursor++;
    var b = this.m1[this.cursor];
    this.cur = addTo(this.agg, this.cur, b, this.tf);
    return b;
  };
  Replay.prototype.now = function () { return this.m1[this.cursor]; };

  /* ---- Orders ---- */
  function calcOrder(o) {
    var dir = o.side === 'buy' ? 1 : -1, ct = o.contract || CONTRACT;
    var slDist = o.sl ? (o.entry - o.sl) * dir : null;
    var tpDist = o.tp ? (o.tp - o.entry) * dir : null;
    var valid = (slDist === null || slDist > 0) && (tpDist === null || tpDist > 0);
    return {
      valid: valid,
      slDist: slDist, tpDist: tpDist,
      risk: slDist === null ? null : slDist * o.lots * ct,
      reward: tpDist === null ? null : tpDist * o.lots * ct,
      rr: slDist && tpDist ? tpDist / slDist : null
    };
  }
  function lotsForRisk(balance, riskPct, entry, sl, contract) {
    var d = Math.abs(entry - sl); if (!d) return 0;
    var lots = (balance * riskPct / 100) / (d * (contract || CONTRACT));
    return Math.max(0.01, Math.floor(lots * 100) / 100);
  }
  function atrLevels(side, entry, atrVal, slMult, rr) {
    var dir = side === 'buy' ? 1 : -1, risk = atrVal * slMult;
    return { sl: round2(entry - dir * risk), tp: round2(entry + dir * risk * rr) };
  }
  /* Check an open position against one bar. Bid = bar prices, ask = bid + spread.
     Returns exit price or null. SL wins if SL and TP are both inside one bar. */
  function checkExit(pos, bar, spread) {
    if (pos.side === 'buy') {
      if (pos.sl && bar.l <= pos.sl) return { px: pos.sl, why: 'SL' };
      if (pos.tp && bar.h >= pos.tp) return { px: pos.tp, why: 'TP' };
    } else {
      if (pos.sl && bar.h + spread >= pos.sl) return { px: pos.sl, why: 'SL' };
      if (pos.tp && bar.l + spread <= pos.tp) return { px: pos.tp, why: 'TP' };
    }
    return null;
  }
  /* Pending orders. Bid = bar prices, ask = bid + spread. Gap-aware: if the bar opens past the level, fill at the open. */
  function pendingFill(o, bar, spread) {
    var px = o.price;
    switch (o.type) {
      case 'buy limit': return bar.l + spread <= px ? Math.min(px, bar.o + spread) : null;
      case 'buy stop': return bar.h + spread >= px ? Math.max(px, bar.o + spread) : null;
      case 'sell limit': return bar.h >= px ? Math.max(px, bar.o) : null;
      case 'sell stop': return bar.l <= px ? Math.min(px, bar.o) : null;
    }
    return null;
  }
  function pnl(pos, exitPx, ct) { return (exitPx - pos.entry) * (pos.side === 'buy' ? 1 : -1) * pos.lots * (ct || CONTRACT); }

  /* ---- Backtest: EMA cross, ATR stop, fixed R:R. Signals use only bars <= i. ---- */
  function backtest(bars, p) {
    p = Object.assign({ fast: 9, slow: 21, atrN: 14, slMult: 1.5, rr: 2, lots: 0.1, balance: 10000, spread: 0.2, contract: CONTRACT }, p || {});
    var closes = bars.map(function (b) { return b.c; });
    var ef = ema(closes, p.fast), es = ema(closes, p.slow), at = atr(bars, p.atrN);
    var trades = [], i = p.slow + 1;
    while (i < bars.length - 1) {
      var up = ef[i - 1] <= es[i - 1] && ef[i] > es[i], dn = ef[i - 1] >= es[i - 1] && ef[i] < es[i];
      if (!up && !dn) { i++; continue; }
      var side = up ? 'buy' : 'sell', eb = bars[i + 1];
      var entry = side === 'buy' ? eb.o + p.spread : eb.o;
      var lv = atrLevels(side, entry, at[i], p.slMult, p.rr);
      var pos = { side: side, entry: round2(entry), sl: lv.sl, tp: lv.tp, lots: p.lots };
      var risk = Math.abs(pos.entry - pos.sl), exit = null, j = i + 1;
      for (; j < bars.length; j++) { exit = checkExit(pos, bars[j], p.spread); if (exit) break; }
      if (!exit) { j = bars.length - 1; exit = { px: side === 'buy' ? bars[j].c : bars[j].c + p.spread, why: 'END' }; }
      var dir = side === 'buy' ? 1 : -1;
      trades.push({
        side: side, entryT: eb.t, exitT: bars[j].t, entry: pos.entry, exit: round2(exit.px), sl: pos.sl, tp: pos.tp,
        lots: p.lots, why: exit.why, pnl: round2(pnl(pos, exit.px, p.contract)), r: round2((exit.px - pos.entry) * dir / risk)
      });
      i = j + 1;
    }
    return { params: p, trades: trades, stats: stats(trades, p.balance) };
  }
  function stats(trades, balance) {
    var n = trades.length, w = 0, gp = 0, gl = 0, rs = 0, eq = balance, peak = balance, dd = 0, ddp = 0, curve = [balance];
    trades.forEach(function (t) {
      if (t.pnl > 0) { w++; gp += t.pnl; } else gl += -t.pnl;
      rs += t.r; eq += t.pnl; curve.push(eq);
      if (eq > peak) peak = eq;
      if (peak - eq > dd) { dd = peak - eq; ddp = dd / peak * 100; }
    });
    return {
      trades: n, wins: w, losses: n - w, winRate: n ? w / n * 100 : 0, net: round2(gp - gl),
      grossProfit: round2(gp), grossLoss: round2(gl), profitFactor: gl ? round2(gp / gl) : (gp ? Infinity : 0),
      maxDD: round2(dd), maxDDPct: round2(ddp), avgR: n ? round2(rs / n) : 0, endBalance: round2(eq), curve: curve
    };
  }

  var API = { TF: TF, CONTRACT: CONTRACT, genM1: genM1, aggregate: aggregate, addTo: addTo, bucket: bucket, ema: ema, atr: atr,
    Replay: Replay, calcOrder: calcOrder, lotsForRisk: lotsForRisk, atrLevels: atrLevels, checkExit: checkExit, pendingFill: pendingFill, pnl: pnl,
    backtest: backtest, stats: stats, round2: round2 };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.RW = API;
})(typeof window !== 'undefined' ? window : globalThis);
