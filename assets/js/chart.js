/* Greenhouse Connect — lightweight responsive SVG line chart (no dependencies). */
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';

  function niceStep(span, target) {
    const raw = span / target, pow = Math.pow(10, Math.floor(Math.log10(raw))), n = raw / pow;
    return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * pow;
  }
  /* Monotone cubic path (Fritsch–Carlson): smooth without overshooting the data */
  function monotonePath(pts) {
    const n = pts.length;
    if (n < 2) return '';
    if (n === 2) return `M${pts[0][0]},${pts[0][1]}L${pts[1][0]},${pts[1][1]}`;
    const dx = [], dy = [], m = [], t = [];
    for (let i = 0; i < n - 1; i++) { dx[i] = pts[i + 1][0] - pts[i][0]; dy[i] = pts[i + 1][1] - pts[i][1]; m[i] = dy[i] / (dx[i] || 1); }
    t[0] = m[0]; t[n - 1] = m[n - 2];
    for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i]);
    let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
    for (let i = 0; i < n - 1; i++) {
      const h = dx[i] / 3;
      d += `C${(pts[i][0] + h).toFixed(1)},${(pts[i][1] + h * t[i]).toFixed(1)} ${(pts[i + 1][0] - h).toFixed(1)},${(pts[i + 1][1] - h * t[i + 1]).toFixed(1)} ${pts[i + 1][0].toFixed(1)},${pts[i + 1][1].toFixed(1)}`;
    }
    return d;
  }
  function el(name, attrs, parent) {
    const e = document.createElementNS(NS, name);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }

  class LineChart {
    constructor(container, opts) {
      this.c = container;
      this.opts = opts;
      this.idx = null;
      this.c.classList.add('lc');
      this.c.innerHTML = '';
      this.svg = el('svg', { class: 'lc-svg', role: 'img' }, this.c);
      this.tip = document.createElement('div');
      this.tip.className = 'lc-tip';
      this.tip.hidden = true;
      this.c.appendChild(this.tip);
      this.live = document.createElement('div');
      this.live.className = 'sr-only';
      this.live.setAttribute('aria-live', 'polite');
      this.c.appendChild(this.live);
      this.c.tabIndex = 0;
      this.c.setAttribute('role', 'group');
      this.c.setAttribute('aria-roledescription', 'interactive chart');

      this.onMove = e => this.pointer(e);
      this.svg.addEventListener('pointermove', this.onMove);
      this.svg.addEventListener('pointerdown', this.onMove);
      this.svg.addEventListener('pointerleave', () => { if (document.activeElement !== this.c) this.hide(); });
      this.c.addEventListener('keydown', e => this.key(e));
      this.c.addEventListener('focus', () => { if (this.idx == null && this.c.matches(':focus-visible')) this.show(this.n - 1, true); });
      this.c.addEventListener('blur', () => this.hide());
      this.ro = new ResizeObserver(() => this.draw());
      this.ro.observe(this.c);
    }
    update(opts) { this.opts = Object.assign({}, this.opts, opts); this.draw(); if (this.idx != null) this.show(Math.min(this.idx, this.n - 1)); }
    destroy() { this.ro.disconnect(); }

    draw() {
      const o = this.opts, W = Math.max(280, this.c.clientWidth);
      const H = W < 560 ? 240 : 300;
      const M = { l: W < 560 ? 40 : 52, r: 14, t: 14, b: 30 };
      this.W = W; this.H = H; this.M = M;
      const svg = this.svg;
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      svg.setAttribute('width', W);
      svg.setAttribute('height', H);
      svg.setAttribute('aria-label', o.label);
      while (svg.firstChild) svg.removeChild(svg.firstChild);

      const series = o.series, ref = series[0].data;
      this.n = ref.length;
      const t0 = ref[0].t, t1 = ref[ref.length - 1].t;
      const visible = series.filter(s => !s.hidden);
      let lo = Infinity, hi = -Infinity;
      visible.forEach(s => s.data.forEach(p => { if (p.v != null) { lo = Math.min(lo, p.v); hi = Math.max(hi, p.v); } }));
      if (!isFinite(lo)) { lo = 0; hi = 1; }
      (o.thresholds || []).forEach(th => { const span = Math.max(1, hi - lo); if (th.v > lo - span * 0.35 && th.v < hi + span * 0.35) { lo = Math.min(lo, th.v); hi = Math.max(hi, th.v); } });
      if (o.floor != null) lo = Math.max(o.floor, lo);
      const pad = (hi - lo) * 0.1 || 1;
      lo -= pad; hi += pad;
      if (o.floor != null) lo = Math.max(o.floor, lo);
      const step = niceStep(hi - lo, H < 260 ? 4 : 5);
      lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
      const pw = W - M.l - M.r, ph = H - M.t - M.b;
      const x = t => M.l + ((t - t0) / (t1 - t0)) * pw;
      const y = v => M.t + ph - ((v - lo) / (hi - lo)) * ph;
      this.x = x; this.y = y;

      // Night shading (20:00–06:00) gives day/night context
      if (o.night) {
        const g = el('g', { class: 'lc-night' }, svg);
        const d = new Date(t0); d.setHours(20, 0, 0, 0); if (d.getTime() > t0) d.setTime(d.getTime() - 86400000);
        for (let s = d.getTime(); s < t1; s += 86400000) {
          const a = Math.max(s, t0), b = Math.min(s + 10 * 3600000, t1);
          if (b > a) el('rect', { x: x(a), y: M.t, width: x(b) - x(a), height: ph }, g);
        }
      }
      // Grid + y labels
      const grid = el('g', { class: 'lc-grid' }, svg);
      for (let v = lo; v <= hi + 1e-9; v += step) {
        el('line', { x1: M.l, x2: W - M.r, y1: y(v), y2: y(v) }, grid);
        const tx = el('text', { x: M.l - 8, y: y(v) + 4, 'text-anchor': 'end' }, grid);
        tx.textContent = o.yFormat(v);
      }
      // X labels
      const xt = el('g', { class: 'lc-x' }, svg);
      const ticks = this.xTicks(t0, t1, W);
      ticks.forEach(t => {
        el('line', { x1: x(t), x2: x(t), y1: M.t + ph, y2: M.t + ph + 4 }, xt);
        const tx = el('text', { x: x(t), y: H - 8, 'text-anchor': 'middle' }, xt);
        tx.textContent = this.xLabel(t);
      });
      // Thresholds
      (o.thresholds || []).forEach(th => {
        if (th.v < lo || th.v > hi) return;
        const g = el('g', { class: 'lc-th lc-th-' + (th.kind || 'warn') }, svg);
        el('line', { x1: M.l, x2: W - M.r, y1: y(th.v), y2: y(th.v) }, g);
        const tx = el('text', { x: W - M.r - 4, y: y(th.v) - 5, 'text-anchor': 'end' }, g);
        tx.textContent = th.label;
      });
      // Series
      const lines = el('g', { class: 'lc-lines' }, svg);
      series.forEach((s, k) => {
        if (s.hidden) return;
        const segs = []; let cur = [];
        s.data.forEach(p => { if (p.v == null) { if (cur.length) segs.push(cur); cur = []; } else cur.push([x(p.t), y(p.v)]); });
        if (cur.length) segs.push(cur);
        segs.forEach(sg => el('path', { d: monotonePath(sg), class: 'lc-line', stroke: s.color, 'stroke-dasharray': s.dash || 'none' }, lines));
        const last = s.data[s.data.length - 1];
        if (last.v != null) el('circle', { cx: x(last.t), cy: y(last.v), r: 3.5, fill: s.color, class: 'lc-end' }, lines);
      });
      // Crosshair layer
      this.cross = el('g', { class: 'lc-cross', visibility: 'hidden' }, svg);
      this.crossLine = el('line', { y1: M.t, y2: M.t + ph }, this.cross);
      this.dots = series.map(s => el('circle', { r: 4.5, fill: s.color, class: 'lc-dot' }, this.cross));
      el('rect', { x: M.l, y: M.t, width: pw, height: ph, fill: 'transparent', class: 'lc-hit' }, svg);
    }

    xTicks(t0, t1, W) {
      const span = t1 - t0, out = [];
      const day = 86400000;
      if (span <= day * 1.1) {
        const every = W < 560 ? 6 : 4;
        const d = new Date(t0); d.setMinutes(0, 0, 0); d.setHours(Math.ceil(d.getHours() / every) * every);
        for (let t = d.getTime(); t <= t1; t += every * 3600000) if (t >= t0) out.push(t);
        this.mode = 'h';
      } else {
        const everyDays = span <= day * 8 ? (W < 560 ? 2 : 1) : (W < 560 ? 10 : 5);
        const d = new Date(t0); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + 1);
        for (let t = d.getTime(), i = 0; t <= t1; t += day, i++) if (i % everyDays === 0) out.push(t);
        this.mode = span <= day * 8 ? 'w' : 'm';
      }
      return out;
    }
    xLabel(t) {
      const d = new Date(t);
      if (this.mode === 'h') return d.toLocaleTimeString('en-US', { hour: 'numeric' });
      if (this.mode === 'w') return d.toLocaleDateString('en-US', { weekday: 'short' });
      return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    }
    tipTime(t) {
      const d = new Date(t);
      const now = Date.now();
      if (now - t < 60000) return 'Now';
      return d.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    }

    pointer(e) {
      const r = this.svg.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * this.W;
      const ref = this.opts.series[0].data;
      const t0 = ref[0].t, t1 = ref[ref.length - 1].t;
      const t = t0 + ((px - this.M.l) / (this.W - this.M.l - this.M.r)) * (t1 - t0);
      let best = 0, bd = Infinity;
      ref.forEach((p, i) => { const d = Math.abs(p.t - t); if (d < bd) { bd = d; best = i; } });
      this.show(best);
    }
    key(e) {
      const map = { ArrowLeft: -1, ArrowRight: 1, PageDown: -10, PageUp: 10 };
      if (e.key in map) { e.preventDefault(); this.show(Math.max(0, Math.min(this.n - 1, (this.idx ?? this.n - 1) + map[e.key])), true); }
      else if (e.key === 'Home') { e.preventDefault(); this.show(0, true); }
      else if (e.key === 'End') { e.preventDefault(); this.show(this.n - 1, true); }
      else if (e.key === 'Escape' && this.idx != null) { this.hide(); }
    }
    show(i, announce) {
      if (i == null || !this.opts) return;
      this.idx = i;
      const o = this.opts, t = o.series[0].data[i].t, cx = this.x(t);
      this.cross.setAttribute('visibility', 'visible');
      this.crossLine.setAttribute('x1', cx); this.crossLine.setAttribute('x2', cx);
      let rows = '';
      o.series.forEach((s, k) => {
        const p = s.data[i];
        const dot = this.dots[k];
        if (s.hidden || p.v == null) { dot.setAttribute('visibility', 'hidden'); }
        else { dot.setAttribute('visibility', 'visible'); dot.setAttribute('cx', cx); dot.setAttribute('cy', this.y(p.v)); }
        if (!s.hidden) rows += `<div class="lc-row"><span class="lc-key"><i style="--c:${s.color}" class="lc-swatch lc-sw-${k}"></i>${s.name}</span><strong>${p.v == null ? 'No data' : o.vFormat(p.v)}</strong></div>`;
      });
      this.tip.innerHTML = `<div class="lc-time">${this.tipTime(t)}</div>${rows}`;
      this.tip.hidden = false;
      const tw = this.tip.offsetWidth, cw = this.c.clientWidth;
      let left = cx + 14;
      if (left + tw > cw - 4) left = cx - tw - 14;
      this.tip.style.left = Math.max(4, left) + 'px';
      if (announce) this.live.textContent = `${this.tipTime(t)}. ` + o.series.filter(s => !s.hidden).map(s => `${s.name} ${s.data[i].v == null ? 'no data' : o.vFormat(s.data[i].v)}`).join(', ');
    }
    hide() { this.idx = null; this.cross && this.cross.setAttribute('visibility', 'hidden'); this.tip.hidden = true; }
  }

  window.GCChart = { LineChart };
})();
