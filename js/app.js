/* Greenhouse Connect — dashboard UI controller. */
(function () {
  'use strict';
  const G = window.GC;
  const $ = id => document.getElementById(id);
  const qsa = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = (n, c) => window.icon(n, c);
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  const SERIES = [
    { name: 'Intake End', color: '#2563EB', dash: '' },
    { name: 'Center', color: '#7C3AED', dash: '8 5' },
    { name: 'Exhaust End', color: '#EA580C', dash: '2.5 4' }
  ];
  const METRIC_ORDER = ['temp', 'humidity', 'light'];
  const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const SEV_LABEL = { normal: 'Normal', warning: 'Warning', critical: 'Critical', offline: 'Offline' };
  const SEV_ICON = { normal: 'circle-check', warning: 'triangle-alert', critical: 'octagon-alert', offline: 'unplug' };

  let S = G.load();
  const ui = { metric: null, range: '24h', hidden: [false, false, false], chart: null, tab: 'active', nextAt: 0, equipFor: null, editRule: null, editSched: null };
  const gh = () => S.greenhouses[S.selected];
  const interval = () => G.INTERVALS[S.speed] || G.INTERVALS.fast;
  const deviceDef = id => G.DEVICES.find(d => d.id === id);

  /* ---------- Small helpers ---------- */
  function hydrate(root = document) { qsa('[data-icon]', root).forEach(el => { el.innerHTML = ic(el.dataset.icon); el.classList.add('ic-wrap'); el.removeAttribute('data-icon'); }); }
  function setHTML(el, html) { if (el._html !== html) { el.innerHTML = html; el._html = html; } }
  function rel(t) {
    const d = Date.now() - t;
    if (d < 45000) return 'just now';
    if (d < 3600000) return `${Math.round(d / 60000)} min ago`;
    const a = new Date(t), n = new Date();
    if (a.toDateString() === n.toDateString()) return G.fmtTime(t);
    return a.toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  }
  function dur(t) {
    const m = Math.max(1, Math.round((Date.now() - t) / 60000));
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    return `${h} h ${m % 60 ? (m % 60) + ' min' : ''}`.trim();
  }
  function worst(list) {
    const rank = { critical: 3, warning: 2, offline: 1, normal: 0 };
    return list.reduce((w, s) => (rank[s] > rank[w] ? s : w), 'normal');
  }
  const unitOf = m => (G.METRICS[m].unit === 'lx' ? 'lx' : G.METRICS[m].unit);
  function persist() { G.save(S); }

  /* =========================================================
     Header: greenhouse switcher, gateway, alerts bell
     ========================================================= */
  function renderTabs() {
    const html = S.greenhouses.map((g, i) => {
      const crit = g.alerts.filter(a => a.sev === 'critical').length, n = g.alerts.length;
      const badge = n ? `<span class="gh-badge ${crit ? 'is-critical' : 'is-warning'}" aria-label="${n} alert${n > 1 ? 's' : ''}">${n}</span>` : '';
      return `<button type="button" class="gh-tab" data-gh="${i}" aria-pressed="${i === S.selected}"><span class="long">${esc(g.name)}</span><span class="short">House ${i + 1}</span>${badge}</button>`;
    }).join('');
    setHTML($('ghTabs'), html);
    const total = S.greenhouses.reduce((s, g) => s + g.alerts.length, 0);
    const bc = $('bellCount');
    bc.hidden = !total; bc.textContent = total;
    $('bellBtn').setAttribute('aria-label', total ? `Alerts: ${total} active across all greenhouses` : 'Alerts: none active');
    const nc = $('navAlertCount');
    nc.hidden = !gh().alerts.length; nc.textContent = gh().alerts.length;
    const g = gh();
    setHTML($('gatewayStatus'), g.gateway
      ? `<span class="pulse ok" aria-hidden="true"></span><span class="hide-sm">Gateway</span> online`
      : `<span class="pulse bad" aria-hidden="true"></span><span class="hide-sm">Gateway</span> offline`);
    $('gatewayStatus').className = 'gw-status ' + (g.gateway ? 'is-ok' : 'is-bad');
  }

  function renderHead() {
    const g = gh();
    $('ghEyebrow').textContent = g.crop;
    $('ghTitle').textContent = g.name;
    const online = g.nodes.filter(n => G.nodeOnline(g, n)).length;
    setHTML($('ghMeta'), `<span>${g.dims.l} × ${g.dims.w} ft</span><span>${g.dims.h} ft eave height</span><span>${online} of 3 sensors reporting</span>`);
    renderReportChip();
  }
  function renderReportChip() {
    const g = gh();
    const left = Math.max(0, Math.ceil((ui.nextAt - Date.now()) / 1000));
    const mm = Math.floor(left / 60), ss = String(left % 60).padStart(2, '0');
    const html = g.gateway
      ? `<span data-ic="clock">${ic('clock')}</span><span>Last report <strong>${rel(g.lastReport)}</strong></span><span class="sep" aria-hidden="true"></span><span>Next in <strong class="num">${mm}:${ss}</strong></span>${S.speed === 'fast' ? '<span class="speed-tag" title="Accelerated for the demo. Real hardware reports every 2 minutes.">Accelerated</span>' : ''}`
      : `<span>${ic('wifi-off')}</span><span>No data since <strong>${G.fmtTime(g.lastReport)}</strong></span>`;
    setHTML($('reportChip'), html);
    $('reportChip').classList.toggle('is-bad', !g.gateway);
  }

  /* =========================================================
     Insight banner — average vs. hot spot
     ========================================================= */
  function renderInsight() {
    const g = gh(), m = G.METRICS.temp;
    const vals = G.values(g, 'temp'), live = vals.filter(v => v != null);
    let html = '';
    if (!g.gateway) {
      html = `<div class="insight is-critical">${ic('wifi-off')}<div><strong>Gateway offline.</strong> Readings shown are the last values received at ${G.fmtTime(g.lastReport)}. Automation is holding equipment in its last known state until the connection returns.</div></div>`;
    } else if (live.length) {
      const a = G.avg(live), mx = Math.max(...live), k = vals.indexOf(mx);
      if (mx > m.high && a <= m.high) {
        const fans = g.equipment.fans;
        const by = fans.by && fans.by.type === 'rule' ? g.rules.find(r => r.id === fans.by.id) : null;
        const why = fans.on && by && by.source === 'max'
          ? ` Ventilation is running because the rule "${esc(by.name)}" watches the <strong>maximum</strong> reading, not the average.`
          : fans.on ? ' Ventilation fans are running.' : ' Ventilation fans are currently off.';
        html = `<div class="insight is-warning">${ic('triangle-alert')}<div><strong>The average hides a hot spot.</strong> Greenhouse average is ${G.fmt(a, 'temp')}, which looks acceptable, but the <strong>${G.LOCATIONS[k]}</strong> is at <strong>${G.fmt(mx, 'temp')}</strong>, ${(mx - m.high).toFixed(1)}°F over the ${m.high}°F limit.${why}</div></div>`;
      }
    }
    setHTML($('insight'), html);
  }

  /* =========================================================
     KPI widgets
     ========================================================= */
  function swatch(k) { return `<svg class="swatch" viewBox="0 0 22 6" aria-hidden="true"><line x1="1" x2="21" y1="3" y2="3" stroke="${SERIES[k].color}" stroke-width="2.6" stroke-linecap="round" stroke-dasharray="${SERIES[k].dash || 'none'}"/></svg>`; }

  function renderKPIs() {
    const g = gh(), now = new Date(), stale = !g.gateway;
    const cards = METRIC_ORDER.map(mk => {
      const m = G.METRICS[mk];
      const vals = G.displayValues(g, mk);
      const live = vals.filter(v => v != null);
      const sts = vals.map(v => (mk === 'light' ? G.lightStatus(v, now) : G.status(mk, v)));
      const sev = stale ? 'offline' : worst(sts.filter(s => s !== 'offline').concat(vals.includes(null) ? ['warning'] : []));
      const a = live.length ? G.avg(live) : null;
      const open = ui.metric === mk;
      const rows = vals.map((v, k) => {
        const st = sts[k];
        return `<li class="kv sev-${st}"><span class="kv-loc">${swatch(k)}${G.LOCATIONS[k]}</span><span class="kv-val">${v == null ? '<em>Offline</em>' : G.fmt(v, mk)}${st !== 'normal' ? `<span class="kv-flag" title="${SEV_LABEL[st]}">${ic(SEV_ICON[st])}<span class="sr-only">${SEV_LABEL[st]}</span></span>` : ''}</span></li>`;
      }).join('');
      const target = mk === 'light' ? (G.isDaytime(now) ? `Daytime minimum ${m.low.toLocaleString('en-US')} lx` : 'Outside daylight hours') : `Target ${m.low}–${m.high}${m.unit}`;
      const chip = sev === 'normal' ? '' : `<span class="chip chip-${sev}">${ic(SEV_ICON[sev])}${stale ? 'Stale' : SEV_LABEL[sev]}</span>`;
      const big = a == null ? '—' : G.fmtNum(a, mk);
      return `<article class="kpi kpi-click sev-${sev} ${open ? 'is-open' : ''} ${stale ? 'is-stale' : ''}" data-metric="${mk}">
        <div class="kpi-head"><span class="metric-ic mi-${mk}">${ic(m.icon)}</span><h3>${m.label}</h3>${chip}</div>
        <div class="kpi-value"><span class="num">${big}</span><span class="kpi-unit">${unitOf(mk)}</span></div>
        <p class="kpi-sub">Greenhouse average${live.length < 3 && !stale ? ` · ${live.length} of 3 sensors` : ''}</p>
        <ul class="kv-list" aria-label="${m.label} by location">${rows}</ul>
        <div class="kpi-foot"><span class="muted">${target}</span>
          <button type="button" class="kpi-link" data-fkey="hist-${mk}" data-metric-btn="${mk}" aria-expanded="${open}" aria-controls="history">${open ? 'Hide history' : 'View history'}${ic(open ? 'chevron-down' : 'chevron-right')}</button></div>
      </article>`;
    });
    // Battery
    const bats = g.nodes.map(n => n.battery), low = Math.min(...bats), bk = bats.indexOf(low);
    const bsev = worst(bats.map(G.batteryStatus));
    const batRows = g.nodes.map((n, k) => {
      const st = G.batteryStatus(n.battery);
      return `<li class="kv sev-${st}"><span class="kv-loc">${swatch(k)}${n.loc}</span><span class="kv-val"><span class="bar" aria-hidden="true"><span style="width:${n.battery}%"></span></span>${n.battery}%${st !== 'normal' ? `<span class="kv-flag">${ic(SEV_ICON[st])}<span class="sr-only">${SEV_LABEL[st]}</span></span>` : ''}</span></li>`;
    }).join('');
    const batIcon = low < 10 ? 'battery-warning' : low < 20 ? 'battery-low' : low < 60 ? 'battery-medium' : 'battery-full';
    cards.push(`<article class="kpi sev-${bsev}">
      <div class="kpi-head"><span class="metric-ic mi-battery">${ic(batIcon)}</span><h3>Sensor battery</h3>${bsev !== 'normal' ? `<span class="chip chip-${bsev}">${ic(SEV_ICON[bsev])}${bsev === 'critical' ? 'Replace now' : 'Low'}</span>` : ''}</div>
      <div class="kpi-value"><span class="num">${low}</span><span class="kpi-unit">%</span></div>
      <p class="kpi-sub">Lowest level · ${g.nodes[bk].loc}</p>
      <ul class="kv-list" aria-label="Battery by location">${batRows}</ul>
      <div class="kpi-foot"><span class="muted">Replace below ${G.BATTERY.low}% · ~14 months typical life</span></div>
    </article>`);
    setHTML($('kpis'), cards.join(''));
  }

  /* =========================================================
     History panel (one at a time, collapsed by default)
     ========================================================= */
  function openHistory(mk, focusPanel) {
    ui.metric = ui.metric === mk ? null : mk;
    renderKPIs();
    renderHistory(true);
    if (ui.metric && focusPanel !== false) {
      const card = $('historyCard');
      setTimeout(() => {
        const r = card.getBoundingClientRect();
        if (r.top < 70 || r.bottom > window.innerHeight) card.scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'nearest' });
      }, 60);
    }
  }
  function closeHistory() {
    const mk = ui.metric;
    if (!mk) return;
    ui.metric = null;
    renderKPIs();
    renderHistory(true);
    const b = document.querySelector(`[data-metric-btn="${mk}"]`);
    if (b) b.focus();
  }

  function renderHistory(structural) {
    const wrap = $('history'), mk = ui.metric;
    wrap.classList.toggle('is-open', !!mk);
    wrap.setAttribute('aria-hidden', String(!mk));
    if ('inert' in wrap) wrap.inert = !mk;
    if (!mk) return;
    const g = gh(), m = G.METRICS[mk];
    $('historyIcon').innerHTML = ic(m.icon);
    $('historyIcon').className = 'metric-ic mi-' + mk;
    $('historyTitle').textContent = `${m.label} history`;
    $('historySub').textContent = `${g.name} · three sensor locations · simulated readings`;
    qsa('#rangeSeg [data-range]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.range === ui.range)));
    setHTML($('legend'), SERIES.map((s, k) => `<button type="button" class="legend-item" data-series="${k}" aria-pressed="${!ui.hidden[k]}">${swatch(k)}<span>${s.name}</span>${ic(ui.hidden[k] ? 'eye-off' : 'eye')}</button>`).join(''));

    const data = G.history(g, S.selected, mk, ui.range);
    const thresholds = mk === 'temp'
      ? [{ v: m.high, label: `High limit ${m.high}°F` }, { v: m.low, label: `Low limit ${m.low}°F`, kind: 'cool' }]
      : mk === 'humidity' ? [{ v: m.high, label: `High ${m.high}%` }, { v: m.low, label: `Low ${m.low}%`, kind: 'cool' }]
        : [{ v: m.low, label: `Daytime minimum ${(m.low / 1000)}k lx`, kind: 'cool' }];
    const opts = {
      label: `${m.label} for ${g.name} over the last ${ui.range === '24h' ? '24 hours' : ui.range === '7d' ? '7 days' : '30 days'}, three sensor locations`,
      series: SERIES.map((s, k) => ({ name: s.name, color: s.color, dash: s.dash, data: data[k], hidden: ui.hidden[k] })),
      thresholds, night: ui.range !== '30d', floor: mk === 'temp' ? null : 0,
      yFormat: v => (mk === 'light' ? (v >= 1000 ? Math.round(v / 1000) + 'k' : Math.round(v)) : Math.round(v) + (mk === 'temp' ? '°' : '%')),
      vFormat: v => G.fmt(v, mk)
    };
    if (!ui.chart) ui.chart = new window.GCChart.LineChart($('chart'), opts);
    else ui.chart.update(opts);

    // Statistics
    const rows = data.map((arr, k) => {
      const v = arr.map(p => p.v).filter(x => x != null);
      const cur = arr[arr.length - 1].v;
      return { k, min: Math.min(...v), max: Math.max(...v), avg: G.avg(v), cur };
    });
    const vis = rows.filter(r => !ui.hidden[r.k]);
    const all = vis.length ? { min: Math.min(...vis.map(r => r.min)), max: Math.max(...vis.map(r => r.max)), avg: G.avg(vis.map(r => r.avg)) } : null;
    const head = `<div class="stat-tiles">${all ? `
      <div class="stat"><span>Minimum</span><strong>${G.fmt(all.min, mk)}</strong></div>
      <div class="stat"><span>Average</span><strong>${G.fmt(all.avg, mk)}</strong></div>
      <div class="stat"><span>Maximum</span><strong>${G.fmt(all.max, mk)}</strong></div>` : '<p class="muted">All series hidden. Choose a location above to show it.</p>'}</div>`;
    const table = `<div class="table-wrap"><table class="stats-table"><caption class="sr-only">${m.label} statistics by location</caption>
      <thead><tr><th scope="col">Location</th><th scope="col">Min</th><th scope="col">Average</th><th scope="col">Max</th><th scope="col">Now</th></tr></thead>
      <tbody>${rows.map(r => `<tr class="${ui.hidden[r.k] ? 'is-hidden' : ''}"><th scope="row">${swatch(r.k)}${SERIES[r.k].name}</th><td>${G.fmt(r.min, mk)}</td><td>${G.fmt(r.avg, mk)}</td><td>${G.fmt(r.max, mk)}</td><td>${r.cur == null ? 'Offline' : G.fmt(r.cur, mk)}</td></tr>`).join('')}</tbody></table></div>`;
    setHTML($('stats'), head + table);
  }

  /* =========================================================
     Greenhouse diagram (top view)
     ========================================================= */
  function heatColor(t) {
    const stops = [[60, [219, 234, 254]], [72, [224, 242, 233]], [80, [240, 247, 214]], [85, [254, 239, 199]], [90, [254, 215, 170]], [97, [254, 202, 202]]];
    if (t == null) return 'rgb(241,243,240)';
    if (t <= stops[0][0]) return `rgb(${stops[0][1]})`;
    for (let i = 1; i < stops.length; i++) {
      if (t <= stops[i][0]) {
        const [a, ca] = stops[i - 1], [b, cb] = stops[i], f = (t - a) / (b - a);
        return `rgb(${ca.map((c, j) => Math.round(c + (cb[j] - c) * f)).join(',')})`;
      }
    }
    return `rgb(${stops[stops.length - 1][1]})`;
  }
  function renderDiagram() {
    const g = gh(), box = $('diagram');
    const narrow = box.clientWidth < 620;
    const W = narrow ? 640 : 1000, H = narrow ? 300 : 300;
    const x0 = 64, x1 = W - 70, y0 = 52, y1 = H - 52, mid = (y0 + y1) / 2;
    const fansOn = g.equipment.fans.on, online = g.gateway;
    const temps = G.displayValues(g, 'temp');
    const px = [0.1, 0.5, 0.9].map(f => x0 + (x1 - x0) * f);
    const bays = Math.round(g.dims.l / 12);
    let bayLines = '';
    for (let i = 1; i < bays; i++) { const bx = x0 + (x1 - x0) * i / bays; bayLines += `<line x1="${bx}" x2="${bx}" y1="${y0 + 3}" y2="${y1 - 3}"/>`; }
    const slats = Array.from({ length: 9 }, (_, i) => { const y = y0 + 14 + i * ((y1 - y0 - 28) / 8); return `<line x1="${x0 - 24}" x2="${x0 - 6}" y1="${y - 4}" y2="${y + 4}"/>`; }).join('');
    const fanYs = [y0 + (y1 - y0) * 0.2, mid, y0 + (y1 - y0) * 0.8];
    const fanSvg = fanYs.map(fy => `<g class="fan-unit" transform="translate(${x1 + 34} ${fy})"><circle r="21" class="fan-ring"/><g class="fan-blades ${fansOn ? 'spin' : ''}"><path d="M0-3C-3-15 5-18 7-15 9-11 4-6 0-3ZM3 1.5C15-1 17 7 14 9 11 11 6 6 3 1.5ZM-3 1.5C-6 13-14 12-15 9-16 5-8 2-3 1.5Z"/><circle r="3"/></g></g>`).join('');
    const flowYs = [y0 + (y1 - y0) * 0.24, mid, y0 + (y1 - y0) * 0.76];
    const flows = flowYs.map(fy => `<line class="flow ${fansOn && online ? 'is-on' : ''}" x1="${x0 + 18}" x2="${x1 - 18}" y1="${fy}" y2="${fy}" marker-end="url(#arrow)"/>`).join('');
    const markers = g.nodes.map((n, k) => {
      const st = !n.connected ? 'offline' : !online ? 'stale' : worst([G.status('temp', n.r.temp), G.status('humidity', n.r.humidity)]);
      return `<g class="node node-${st}" transform="translate(${px[k]} ${mid})"><circle class="node-halo" r="${narrow ? 36 : 30}"/><circle class="node-dot" r="${narrow ? 23 : 19}" stroke="${SERIES[k].color}"/><text y="${narrow ? 8.5 : 7}" text-anchor="middle">${k + 1}</text></g>`;
    }).join('');
    const svg = `<svg class="gh-svg ${narrow ? 'is-narrow' : ''}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Top view of ${esc(g.name)}: air enters at the intake end on the left and is drawn by exhaust fans on the right. Sensor 1 Intake End ${G.fmt(temps[0], 'temp')}, sensor 2 Center ${G.fmt(temps[1], 'temp')}, sensor 3 Exhaust End ${G.fmt(temps[2], 'temp')}.">
      <defs>
        <linearGradient id="heat" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stop-color="${heatColor(temps[0])}"/><stop offset="0.1" stop-color="${heatColor(temps[0])}"/>
          <stop offset="0.5" stop-color="${heatColor(temps[1])}"/><stop offset="0.9" stop-color="${heatColor(temps[2])}"/><stop offset="1" stop-color="${heatColor(temps[2])}"/>
        </linearGradient>
        <marker id="arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1L8 5L1 9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></marker>
      </defs>
      <rect class="house-shadow" x="${x0}" y="${y0 + 4}" width="${x1 - x0}" height="${y1 - y0}" rx="10"/>
      <rect class="house" x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" rx="10" fill="url(#heat)"/>
      <g class="bays">${bayLines}</g>
      <line class="ridge" x1="${x0 + 8}" x2="${x1 - 8}" y1="${mid}" y2="${mid}"/>
      <g class="louvers">${slats}</g>
      <g class="flows">${flows}</g>
      ${fanSvg}
      ${markers}
      <g class="dims">
        <line x1="${x0}" x2="${x1}" y1="${y1 + 24}" y2="${y1 + 24}"/><line x1="${x0}" x2="${x0}" y1="${y1 + 18}" y2="${y1 + 30}"/><line x1="${x1}" x2="${x1}" y1="${y1 + 18}" y2="${y1 + 30}"/>
        <rect x="${(x0 + x1) / 2 - 34}" y="${y1 + 13}" width="68" height="22" rx="4" class="dim-bg"/><text x="${(x0 + x1) / 2}" y="${y1 + 29}" text-anchor="middle">${g.dims.l} ft</text>
        <text x="${x0 - 15}" y="${y0 - 14}" text-anchor="start" class="wall-label">INTAKE</text>
        <text x="${x1 + 55}" y="${y0 - 14}" text-anchor="end" class="wall-label">EXHAUST FANS</text>
        <text x="${(x0 + x1) / 2}" y="${y0 - 14}" text-anchor="middle" class="flow-label">${fansOn && online ? 'Airflow →' : 'Fans off · passive airflow'}</text>
      </g>
    </svg>`;
    const calls = g.nodes.map((n, k) => {
      const off = !n.connected;
      const ts = off ? 'offline' : G.status('temp', n.r.temp), hs = off ? 'offline' : G.status('humidity', n.r.humidity), bs = G.batteryStatus(n.battery);
      const bars = n.rssi > -60 ? 4 : n.rssi > -68 ? 3 : n.rssi > -76 ? 2 : 1;
      return `<div class="callout ${off ? 'is-off' : ''} ${!online ? 'is-stale' : ''}">
        <div class="callout-head"><span class="node-num" style="--c:${SERIES[k].color}">${k + 1}</span><span class="callout-loc">${n.loc}</span></div>
        ${off ? `<p class="callout-off">${ic('unplug')}Disconnected<br><span class="muted">Last seen ${G.fmtTime(n.lastSeen)}</span></p>` : `
        <div class="callout-temp sev-${ts}">${G.fmt(n.r.temp, 'temp')}</div>
        <dl class="callout-dl">
          <div class="sev-${hs}"><dt>${ic('droplets')}<span class="sr-only">Humidity</span></dt><dd>${G.fmt(n.r.humidity, 'humidity')}</dd></div>
          <div><dt>${ic('sun')}<span class="sr-only">Light</span></dt><dd>${G.fmt(n.r.light, 'light')}</dd></div>
          <div class="sev-${bs}"><dt>${ic(bs === 'normal' ? 'battery-full' : 'battery-low')}<span class="sr-only">Battery</span></dt><dd>${n.battery}%</dd></div>
          <div><dt>${ic('signal')}<span class="sr-only">Signal</span></dt><dd><span class="sig sig-${bars}" aria-label="Signal ${bars} of 4"><i></i><i></i><i></i><i></i></span></dd></div>
        </dl>`}
        <p class="callout-id">${n.id}</p>
      </div>`;
    }).join('');
    setHTML(box, svg + `<div class="callouts">${calls}</div>`);
    setHTML($('diagramSub'), `Top view · ${g.dims.l} × ${g.dims.w} ft · air drawn from intake to exhaust`);
  }

  /* =========================================================
     Alerts & activity log
     ========================================================= */
  const LOG_ICON = { auto: 'bot', schedule: 'calendar-clock', manual: 'hand', alert: 'triangle-alert', critical: 'octagon-alert', resolved: 'circle-check', system: 'radio-tower', sim: 'flask-conical', rule: 'workflow' };
  function renderAlerts() {
    const g = gh(), list = g.alerts;
    $('activeCount').textContent = list.length;
    $('activeCount').className = 'tab-count' + (list.some(a => a.sev === 'critical') ? ' is-critical' : list.length ? ' is-warning' : '');
    $('alertsSub').textContent = list.length ? `${list.length} active in ${g.name}` : `No active alerts in ${g.name}`;
    const active = list.length ? `<ul class="alert-list">${list.map(a => `
      <li class="alert-item sev-${a.sev}">
        <span class="alert-ic">${ic(a.icon)}</span>
        <div class="alert-body"><div class="alert-title"><strong>${esc(a.title)}</strong><span class="chip chip-${a.sev}">${SEV_LABEL[a.sev]}</span></div><p>${esc(a.detail)}</p><p class="muted">Active for ${dur(a.since)}${a.loc != null ? ` · Sensor ${a.loc + 1}` : ''}</p></div>
      </li>`).join('')}</ul>`
      : `<div class="empty">${ic('circle-check')}<div><strong>All clear</strong><p class="muted">Every sensor is reporting and all readings are within their limits.</p></div></div>`;
    setHTML($('panelActive'), active);
    const log = g.log.slice(0, 30);
    setHTML($('panelLog'), log.length ? `<ol class="log-list">${log.map(e => `<li class="log-item log-${e.type}"><span class="log-ic">${ic(LOG_ICON[e.type] || 'info')}</span><div><p>${esc(e.text)}</p><time class="muted" datetime="${new Date(e.t).toISOString()}">${rel(e.t)}</time></div></li>`).join('')}</ol>` : `<div class="empty">${ic('history')}<div><strong>No activity yet</strong></div></div>`);
    qsa('[role="tab"]', $('alerts')).forEach(t => { const on = (t.id === 'tabActive') === (ui.tab === 'active'); t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; });
    $('panelActive').hidden = ui.tab !== 'active';
    $('panelLog').hidden = ui.tab === 'active';
  }

  /* =========================================================
     Equipment
     ========================================================= */
  function buildEquipment() {
    ui.equipFor = S.selected;
    $('equipGrid').innerHTML = G.DEVICES.map(d => `
      <article class="equip" data-device="${d.id}">
        <div class="equip-top">
          <span class="equip-ic ${d.id === 'fans' ? 'is-fan' : ''}">${ic(d.icon)}</span>
          <div class="equip-name"><h3 id="eq-${d.id}">${d.name}</h3><p class="muted">${d.detail}</p></div>
          <button type="button" class="switch" role="switch" aria-checked="false" aria-labelledby="eq-${d.id}" data-toggle="${d.id}"><span class="thumb"></span></button>
        </div>
        <div class="equip-state"><span class="state-pill"></span><span class="equip-since muted"></span></div>
        <div class="equip-mode"></div>
      </article>`).join('');
  }
  function modeHTML(g, d, eq) {
    if (eq.override) return { cls: 'mode-override', html: `${ic('hand')}<span><strong>Manual override</strong> · automation paused</span><button type="button" class="link-btn" data-resume="${d.id}">Resume automatic</button>` };
    if (!eq.automated || !eq.by) return { cls: 'mode-manual', html: `${ic('power')}<span>Manual control · no rule or schedule assigned</span>` };
    if (eq.by.type === 'hold') return { cls: 'mode-hold', html: `${ic('triangle-alert')}<span><strong>Holding last state</strong> · waiting for sensor data</span>` };
    if (eq.by.type === 'rule') {
      const r = g.rules.find(x => x.id === eq.by.id);
      return { cls: 'mode-auto', html: `${ic('bot')}<span><strong>Automatic</strong> · ${eq.by.released ? 'standby on' : 'rule'} "${esc(r ? r.name : eq.by.name)}"</span>` };
    }
    const s = g.schedules.find(x => x.id === eq.by.id);
    return { cls: 'mode-auto', html: `${ic('calendar-clock')}<span><strong>Automatic</strong> · ${eq.by.idle ? 'schedule' : 'scheduled run'} ${s ? `${G.fmtHHMM(s.start)}–${G.fmtHHMM(s.stop)}` : ''}</span>` };
  }
  function renderEquipment() {
    if (ui.equipFor !== S.selected) buildEquipment();
    const g = gh();
    G.DEVICES.forEach(d => {
      const eq = g.equipment[d.id];
      const card = document.querySelector(`.equip[data-device="${d.id}"]`);
      card.classList.toggle('is-on', eq.on);
      card.querySelector('.switch').setAttribute('aria-checked', String(eq.on));
      const pill = card.querySelector('.state-pill');
      pill.className = 'state-pill ' + (eq.on ? 'is-on' : 'is-off');
      pill.textContent = eq.on ? (d.onWord ? `ON · ${d.onWord}` : 'ON') : (d.offWord ? `OFF · ${d.offWord}` : 'OFF');
      card.querySelector('.equip-since').textContent = `since ${G.fmtTime(eq.since)}`;
      const md = modeHTML(g, d, eq), mEl = card.querySelector('.equip-mode');
      mEl.className = 'equip-mode ' + md.cls;
      setHTML(mEl, md.html);
      card.querySelector('.equip-ic').classList.toggle('spin-on', d.id === 'fans' && eq.on);
    });
  }
  function toggleDevice(id) {
    const g = gh(), d = deviceDef(id), eq = g.equipment[id];
    eq.on = !eq.on; eq.since = Date.now();
    const word = eq.on ? 'ON' : 'OFF';
    if (eq.automated) {
      eq.override = true;
      G.addLog(g, 'manual', `${d.name} turned ${word} manually. Manual override is active, so automation is paused for this device.`);
      toast(`${d.name} turned ${word}. Automation paused for this device.`, 'override');
    } else {
      G.addLog(g, 'manual', `${d.name} turned ${word} manually.`);
      toast(`${d.name} turned ${word}.`);
    }
    persist(); renderAll();
  }
  function resumeDevice(id) {
    const g = gh(), d = deviceDef(id);
    g.equipment[id].override = false;
    G.addLog(g, 'manual', `Automatic control resumed for ${d.name}.`);
    G.evaluate(g, new Date());
    G.computeAlerts(g, Date.now());
    toast(`Automatic control resumed for ${d.name}.`, 'success');
    persist(); renderAll();
  }

  /* =========================================================
     Automation rules list
     ========================================================= */
  function ruleSentence(r) {
    const d = deviceDef(r.device), m = r.metric;
    const act = r.action === 'on' ? (d.onWord ? `ON (${d.onWord.toLowerCase()})` : 'ON') : (d.offWord ? `OFF (${d.offWord.toLowerCase()})` : 'OFF');
    const back = r.action === 'on' ? 'OFF' : 'ON';
    return `When <b>${G.describeSource(r)}</b> ${r.op === 'above' ? 'rises above' : 'falls below'} <b>${G.fmt(r.trigger, m)}</b>, turn <b>${d.name} ${act}</b>. Turn ${back} again ${r.op === 'above' ? 'below' : 'above'} <b>${G.fmt(r.release, m)}</b>.`;
  }
  function bandHTML(r, st) {
    if (!r.enabled || !st || st.value == null) return '';
    const v = st.value, a = Math.min(r.trigger, r.release), b = Math.max(r.trigger, r.release);
    const span = Math.max(b - a, r.metric === 'light' ? 2000 : 2);
    const lo = Math.min(a - span * 1.2, v - span * 0.3), hi = Math.max(b + span * 1.2, v + span * 0.3);
    const pos = x => ((x - lo) / (hi - lo)) * 100;
    const onSide = r.op === 'above' ? `left:${pos(r.trigger)}%;right:0` : `left:0;right:${100 - pos(r.trigger)}%`;
    return `<div class="band" aria-hidden="true">
      <div class="band-track"><span class="band-on" style="${onSide}"></span><span class="band-dead" style="left:${pos(a)}%;width:${pos(b) - pos(a)}%"></span>
      <span class="band-tick ${r.release < r.trigger ? 'lab-l' : 'lab-r'}" style="left:${pos(r.release)}%"><em>${G.fmt(r.release, r.metric)}</em></span><span class="band-tick is-trigger ${r.trigger < r.release ? 'lab-l' : 'lab-r'}" style="left:${pos(r.trigger)}%"><em>${G.fmt(r.trigger, r.metric)}</em></span>
      <span class="band-val ${st.engaged ? 'is-engaged' : ''}" style="left:${Math.max(0, Math.min(100, pos(v)))}%"><b>${G.fmt(v, r.metric)}</b></span></div>
      <div class="band-key"><span><i class="k-dead"></i>Hysteresis band</span><span><i class="k-on"></i>${r.action === 'on' ? 'ON' : 'OFF'} zone</span></div>
    </div>`;
  }
  function ruleStatus(g, r) {
    const st = g.ruleState[r.id] || {}, d = deviceDef(r.device), eq = g.equipment[r.device];
    if (!r.enabled) return { cls: 'chip-muted', text: 'Disabled', icon: 'circle-pause' };
    if (eq.override) return { cls: 'chip-override', text: 'Paused · manual override', icon: 'hand' };
    switch (st.status) {
      case 'engaged': return { cls: 'chip-active', text: `Triggered · ${d.name.split(' ')[d.name.split(' ').length - 1]} ${r.action === 'on' ? 'ON' : 'OFF'}`, icon: 'zap' };
      case 'nodata': return { cls: 'chip-warning', text: 'No sensor data · holding', icon: 'unplug' };
      case 'holding': return { cls: 'chip-warning', text: 'Gateway offline · holding', icon: 'wifi-off' };
      case 'outside': return { cls: 'chip-muted', text: 'Outside active hours', icon: 'clock' };
      default: return { cls: 'chip-muted', text: 'Standby', icon: 'clock' };
    }
  }
  function renderRules() {
    const g = gh();
    if (!g.rules.length) {
      setHTML($('rulesList'), `<div class="empty empty-lg">${ic('workflow')}<div><strong>No automation rules</strong><p class="muted">Create a rule to switch equipment from sensor readings.</p><button type="button" class="btn btn-primary btn-sm" data-add-rule>${ic('plus')}New rule</button></div></div>`);
      return;
    }
    setHTML($('rulesList'), g.rules.map(r => {
      const st = g.ruleState[r.id], s = ruleStatus(g, r), d = deviceDef(r.device);
      return `<div class="row rule ${r.enabled ? '' : 'is-disabled'}">
        <button type="button" class="switch switch-sm" role="switch" aria-checked="${r.enabled}" aria-label="Enable rule ${esc(r.name)}" data-rule-toggle="${r.id}" data-fkey="rt-${r.id}"><span class="thumb"></span></button>
        <span class="row-ic mi-${r.metric}">${ic(d.icon)}</span>
        <div class="row-main">
          <div class="row-title"><h3>${esc(r.name)}</h3><span class="chip ${s.cls}">${ic(s.icon)}${s.text}</span>${r.window ? `<span class="chip chip-outline">${ic('clock')}${G.fmtHHMM(r.window.start)}–${G.fmtHHMM(r.window.end)}</span>` : ''}</div>
          <p class="row-text">${ruleSentence(r)}</p>
          ${bandHTML(r, st)}
        </div>
        <div class="row-actions">
          <button type="button" class="icon-btn" aria-label="Edit rule ${esc(r.name)}" data-rule-edit="${r.id}" data-fkey="re-${r.id}">${ic('pencil')}</button>
          <button type="button" class="icon-btn icon-danger" aria-label="Delete rule ${esc(r.name)}" data-rule-del="${r.id}" data-fkey="rd-${r.id}">${ic('trash-2')}</button>
        </div>
      </div>`;
    }).join(''));
  }

  /* =========================================================
     Schedules list
     ========================================================= */
  function schedDuration(s) {
    let m = (parseInt(s.stop) * 60 + +s.stop.slice(3)) - (parseInt(s.start) * 60 + +s.start.slice(3));
    if (m <= 0) m += 1440;
    return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ' ' + (m % 60) + ' min' : ''}` : `${m} min`;
  }
  function nextText(s) {
    const n = G.nextRun(s, new Date());
    if (!n) return 'No upcoming run';
    const today = new Date(), tom = new Date(); tom.setDate(today.getDate() + 1);
    const day = n.toDateString() === today.toDateString() ? 'Today' : n.toDateString() === tom.toDateString() ? 'Tomorrow' : DAY_NAMES[n.getDay()];
    return `Next run ${day}, ${G.fmtTime(n)}`;
  }
  function daysText(days) {
    const k = days.slice().sort().join(',');
    if (k === '0,1,2,3,4,5,6') return 'Every day';
    if (k === '1,2,3,4,5') return 'Weekdays';
    if (k === '0,6') return 'Weekends';
    return days.slice().sort().map(d => DAY_NAMES[d].slice(0, 3)).join(', ');
  }
  function renderSchedules() {
    const g = gh(), now = new Date();
    if (!g.schedules.length) {
      setHTML($('schedList'), `<div class="empty empty-lg">${ic('calendar-clock')}<div><strong>No schedules</strong><p class="muted">Add a timed run for irrigation, lighting or any other equipment.</p><button type="button" class="btn btn-primary btn-sm" data-add-sched>${ic('plus')}New schedule</button></div></div>`);
      return;
    }
    setHTML($('schedList'), g.schedules.map(s => {
      const d = deviceDef(s.device), running = s.enabled && G.scheduleActive(s, now);
      const eq = g.equipment[s.device];
      const chip = !s.enabled ? `<span class="chip chip-muted">${ic('circle-pause')}Disabled</span>`
        : running ? (eq.override ? `<span class="chip chip-override">${ic('hand')}Paused · manual override</span>` : `<span class="chip chip-active">${ic('zap')}Running now</span>`)
          : `<span class="chip chip-muted">${ic('clock')}${nextText(s)}</span>`;
      return `<div class="row sched ${s.enabled ? '' : 'is-disabled'}">
        <button type="button" class="switch switch-sm" role="switch" aria-checked="${s.enabled}" aria-label="Enable ${d.name} schedule ${G.fmtHHMM(s.start)} to ${G.fmtHHMM(s.stop)}" data-sched-toggle="${s.id}" data-fkey="st-${s.id}"><span class="thumb"></span></button>
        <span class="row-ic">${ic(d.icon)}</span>
        <div class="row-main">
          <div class="row-title"><h3>${d.name}</h3>${chip}</div>
          <p class="row-text"><b>${G.fmtHHMM(s.start)} – ${G.fmtHHMM(s.stop)}</b> · ${schedDuration(s)} · ${daysText(s.days)}</p>
          <div class="days" aria-label="Days: ${s.days.slice().sort().map(x => DAY_NAMES[x]).join(', ')}">${DAY_LETTERS.map((l, i) => `<span class="${s.days.includes(i) ? 'on' : ''}" aria-hidden="true">${l}</span>`).join('')}</div>
        </div>
        <div class="row-actions">
          <button type="button" class="icon-btn" aria-label="Edit ${d.name} schedule" data-sched-edit="${s.id}" data-fkey="se-${s.id}">${ic('pencil')}</button>
          <button type="button" class="icon-btn icon-danger" aria-label="Delete ${d.name} schedule" data-sched-del="${s.id}" data-fkey="sd-${s.id}">${ic('trash-2')}</button>
        </div>
      </div>`;
    }).join(''));
  }

  /* =========================================================
     Render orchestration (focus-preserving)
     ========================================================= */
  function renderAll() {
    const fk = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.fkey : null;
    renderTabs(); renderHead(); renderInsight(); renderKPIs(); renderHistory(); renderDiagram();
    renderAlerts(); renderEquipment(); renderRules(); renderSchedules(); renderSim();
    if (fk && (!document.activeElement || document.activeElement === document.body)) {
      const el = document.querySelector(`[data-fkey="${fk}"]`);
      if (el) el.focus({ preventScroll: true });
    }
  }

  /* =========================================================
     Simulation loop
     ========================================================= */
  function tick() {
    const now = Date.now();
    if (now >= ui.nextAt) {
      S.greenhouses.forEach(g => G.report(g, now));
      ui.nextAt = now + interval();
      persist();
      renderAll();
    } else {
      renderReportChip();
    }
  }
  function reportNow(jump) {
    const now = Date.now();
    G.report(gh(), now, { jump });
    ui.nextAt = now + interval();
    persist(); renderAll();
  }

  /* =========================================================
     Simulation console
     ========================================================= */
  function renderSim() {
    const g = gh();
    $('simSub').textContent = `Applies to ${g.name} only. Each greenhouse runs independently.`;
    setHTML($('simList'), Object.entries(G.SCENARIOS).map(([k, sc]) => `
      <div class="sim-item ${g.scenarios[k] ? 'is-on' : ''}">
        <span class="sim-ic">${ic(sc.icon)}</span>
        <div><strong id="sc-${k}">${sc.label}</strong><p class="muted">${sc.desc}</p></div>
        <button type="button" class="switch switch-sm" role="switch" aria-checked="${!!g.scenarios[k]}" aria-labelledby="sc-${k}" data-scenario="${k}" data-fkey="sc-${k}"><span class="thumb"></span></button>
      </div>`).join(''));
    qsa('#speedSeg [data-speed]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.speed === S.speed)));
    const active = Object.values(g.scenarios).filter(Boolean).length;
    qsa('.btn-sim').forEach(b => b.classList.toggle('has-active', active > 0));
  }
  function toggleScenario(k) {
    const g = gh();
    g.scenarios[k] = !g.scenarios[k];
    G.addLog(g, 'sim', `Simulation: "${G.SCENARIOS[k].label}" scenario ${g.scenarios[k] ? 'started' : 'ended'}.`);
    toast(`${G.SCENARIOS[k].label} ${g.scenarios[k] ? 'started' : 'ended'} in ${g.name}. Watch the readings, alerts and equipment respond.`, 'sim');
    reportNow(true);
  }
  function openSim() {
    const p = $('simPanel');
    if (p.open) { p.querySelector('button, [href]').focus(); return; }
    p.show();
    requestAnimationFrame(() => p.classList.add('is-open'));
    $('simClose').focus();
  }
  function closeSim() {
    const p = $('simPanel');
    p.classList.remove('is-open');
    setTimeout(() => p.close(), reduceMotion.matches ? 0 : 200);
    const b = document.querySelector('.btn-sim'); if (b) b.focus();
  }

  /* =========================================================
     Toasts
     ========================================================= */
  function toast(msg, kind = 'info') {
    const box = $('toasts');
    const icons = { info: 'info', success: 'circle-check', override: 'hand', sim: 'flask-conical', danger: 'trash-2' };
    const t = document.createElement('div');
    t.className = 'toast toast-' + kind;
    t.setAttribute('role', 'status');
    t.innerHTML = `${ic(icons[kind] || 'info')}<span>${esc(msg)}</span><button type="button" class="icon-btn icon-btn-sm" aria-label="Dismiss notification">${ic('x')}</button>`;
    box.appendChild(t);
    while (box.children.length > 2) box.firstChild.remove();
    const kill = () => { t.classList.add('is-leaving'); setTimeout(() => t.remove(), 180); };
    t.querySelector('button').onclick = kill;
    setTimeout(kill, 5200);
  }

  /* =========================================================
     Confirm dialog
     ========================================================= */
  function confirmBox(title, msg, okText, onOk) {
    const d = $('confirmDialog');
    $('confirmTitle').textContent = title;
    $('confirmMsg').textContent = msg;
    $('confirmOk').textContent = okText;
    const opener = document.activeElement;
    const done = ok => { d.close(); if (ok) onOk(); else if (opener && opener.isConnected) opener.focus(); };
    $('confirmOk').onclick = () => done(true);
    $('confirmCancel').onclick = () => done(false);
    d.oncancel = e => { e.preventDefault(); done(false); };
    d.showModal();
    $('confirmCancel').focus();
  }

  /* =========================================================
     Rule editor
     ========================================================= */
  const RULE_DEFAULTS = { temp: { op: 'above', trigger: 85, release: 82 }, humidity: { op: 'above', trigger: 85, release: 78 }, light: { op: 'below', trigger: 8000, release: 14000 } };
  let draftMetric = 'temp';
  function fillSelects() {
    $('rSource').innerHTML = G.SOURCES.map(s => `<option value="${s.id}">${s.label}</option>`).join('');
    const devOpts = G.DEVICES.map(d => `<option value="${d.id}">${d.name}</option>`).join('');
    $('rDevice').innerHTML = devOpts; $('sDevice').innerHTML = devOpts;
    $('sDays').innerHTML = DAY_NAMES.map((n, i) => `<label class="day-pick"><input type="checkbox" value="${i}"><span aria-hidden="true">${n.slice(0, 3)}</span><span class="sr-only">${n}</span></label>`).join('');
  }
  function setMetric(mk, applyDefaults) {
    draftMetric = mk;
    qsa('#rMetric [data-metric]').forEach(b => { const on = b.dataset.metric === mk; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; });
    const m = G.METRICS[mk];
    qsa('#ruleForm [data-unit]').forEach(u => (u.textContent = unitOf(mk)));
    ['rTrigger', 'rRelease'].forEach(id => { const el = $(id); el.step = m.step; el.min = m.min; el.max = m.max; });
    if (applyDefaults) { const d = RULE_DEFAULTS[mk]; $('rOp').value = d.op; $('rTrigger').value = d.trigger; $('rRelease').value = d.release; }
    rulePreview();
  }
  function readRule() {
    return {
      name: $('rName').value.trim(), metric: draftMetric, source: $('rSource').value, device: $('rDevice').value, action: $('rAction').value,
      op: $('rOp').value, trigger: parseFloat($('rTrigger').value), release: parseFloat($('rRelease').value),
      window: $('rWindowOn').checked ? { start: $('rWinStart').value || '06:00', end: $('rWinEnd').value || '20:00' } : null,
      enabled: $('rEnabled').checked
    };
  }
  function ruleErrors(r) {
    const e = {}, m = G.METRICS[r.metric];
    if (!r.name) e.name = 'Give the rule a name.';
    if (!Number.isFinite(r.trigger) || !Number.isFinite(r.release)) e.release = 'Enter both thresholds.';
    else if (r.trigger < m.min || r.trigger > m.max || r.release < m.min || r.release > m.max) e.release = `Thresholds must be between ${m.min.toLocaleString('en-US')} and ${m.max.toLocaleString('en-US')}${unitOf(r.metric) === 'lx' ? ' lx' : unitOf(r.metric)}.`;
    else if (r.op === 'above' && r.release >= r.trigger) e.release = `The return threshold must be lower than ${G.fmt(r.trigger, r.metric)} so the equipment doesn't switch rapidly.`;
    else if (r.op === 'below' && r.release <= r.trigger) e.release = `The return threshold must be higher than ${G.fmt(r.trigger, r.metric)} so the equipment doesn't switch rapidly.`;
    return e;
  }
  function rulePreview() {
    const r = readRule();
    const back = r.action === 'on' ? 'OFF' : 'ON';
    $('rReleaseLabel').textContent = `Turn ${back} again when reading ${r.op === 'above' ? 'falls below' : 'rises above'}`;
    const gap = Number.isFinite(r.trigger) && Number.isFinite(r.release) ? Math.abs(r.trigger - r.release) : null;
    $('rReleaseHelp').textContent = gap != null ? `Hysteresis band: ${G.fmt(gap, r.metric).replace(/^/, '')} between the on and off points prevents rapid cycling.` : 'Set a separate off point to prevent rapid cycling.';
    const e = ruleErrors(r);
    $('rPreview').innerHTML = !e.release && r.name !== undefined
      ? `${ic('workflow')}<p>${ruleSentence(Object.assign({}, r, { name: r.name || 'New rule' }))}${r.window ? ` Active ${G.fmtHHMM(r.window.start)}–${G.fmtHHMM(r.window.end)} only.` : ''}</p>`
      : `${ic('info')}<p>${e.release ? 'Adjust the thresholds above to preview this rule.' : 'Complete the thresholds to preview this rule.'}</p>`;
  }
  function showErr(id, msg) { const el = $(id); el.hidden = !msg; el.textContent = msg || ''; const input = id === 'rNameErr' ? $('rName') : $('rRelease'); input.setAttribute('aria-invalid', msg ? 'true' : 'false'); if (msg) input.setAttribute('aria-errormessage', id); }
  function openRule(id) {
    const g = gh(), r = id ? g.rules.find(x => x.id === id) : null;
    ui.editRule = r ? r.id : null;
    $('ruleDialogTitle').textContent = r ? 'Edit automation rule' : 'New automation rule';
    $('ruleDialogSub').textContent = `${g.name} · rules run on every sensor report`;
    $('rName').value = r ? r.name : '';
    $('rSource').value = r ? r.source : 'max';
    $('rDevice').value = r ? r.device : 'fans';
    $('rAction').value = r ? r.action : 'on';
    $('rEnabled').checked = r ? r.enabled : true;
    $('rWindowOn').checked = !!(r && r.window);
    $('rWindow').hidden = !(r && r.window);
    $('rWinStart').value = r && r.window ? r.window.start : '06:00';
    $('rWinEnd').value = r && r.window ? r.window.end : '20:00';
    setMetric(r ? r.metric : 'temp', !r);
    if (r) { $('rOp').value = r.op; $('rTrigger').value = r.trigger; $('rRelease').value = r.release; }
    $('rDelete').hidden = !r;
    showErr('rNameErr', ''); showErr('rReleaseErr', '');
    rulePreview();
    $('ruleDialog').showModal();
    $('rName').focus();
  }
  function saveRule(e) {
    e.preventDefault();
    const g = gh(), r = readRule(), err = ruleErrors(r);
    showErr('rNameErr', err.name); showErr('rReleaseErr', err.release);
    if (err.name || err.release) { (err.name ? $('rName') : $('rRelease')).focus(); return; }
    if (ui.editRule) {
      const i = g.rules.findIndex(x => x.id === ui.editRule);
      g.rules[i] = Object.assign({ id: ui.editRule }, r);
      delete g.ruleState[ui.editRule];
      G.addLog(g, 'rule', `Rule "${r.name}" updated.`);
    } else {
      const id = G.uid();
      g.rules.push(Object.assign({ id }, r));
      G.addLog(g, 'rule', `Rule "${r.name}" created.`);
    }
    $('ruleDialog').close();
    G.evaluate(g, new Date());
    persist(); renderAll();
    toast(`Rule "${r.name}" saved and evaluated against current readings.`, 'success');
  }
  function deleteRule(id) {
    const g = gh(), r = g.rules.find(x => x.id === id);
    if (!r) return;
    confirmBox('Delete rule?', `"${r.name}" will stop controlling ${deviceDef(r.device).name}. This can't be undone.`, 'Delete rule', () => {
      g.rules = g.rules.filter(x => x.id !== id);
      delete g.ruleState[id];
      G.addLog(g, 'rule', `Rule "${r.name}" deleted.`);
      if ($('ruleDialog').open) $('ruleDialog').close();
      G.evaluate(g, new Date());
      persist(); renderAll();
      toast(`Rule "${r.name}" deleted.`, 'danger');
      $('addRule').focus();
    });
  }

  /* =========================================================
     Schedule editor
     ========================================================= */
  function readSched() {
    return { device: $('sDevice').value, days: qsa('#sDays input:checked').map(i => +i.value), start: $('sStart').value, stop: $('sStop').value, enabled: $('sEnabled').checked };
  }
  function schedPreview() {
    const s = readSched(), d = deviceDef(s.device);
    $('sPreview').innerHTML = s.days.length && s.start && s.stop && s.start !== s.stop
      ? `${ic('calendar-clock')}<p><b>${d.name}</b> turn ON at <b>${G.fmtHHMM(s.start)}</b> and OFF at <b>${G.fmtHHMM(s.stop)}</b> (${schedDuration(s)}), ${daysText(s.days).toLowerCase()}.</p>`
      : `${ic('info')}<p>Choose days and a start and stop time.</p>`;
  }
  function openSched(id) {
    const g = gh(), s = id ? g.schedules.find(x => x.id === id) : null;
    ui.editSched = s ? s.id : null;
    $('schedDialogTitle').textContent = s ? 'Edit schedule' : 'New schedule';
    $('schedDialogSub').textContent = `${g.name} · uses this device's local time`;
    $('sDevice').value = s ? s.device : 'irrigation';
    qsa('#sDays input').forEach(i => (i.checked = s ? s.days.includes(+i.value) : true));
    $('sStart').value = s ? s.start : '07:00';
    $('sStop').value = s ? s.stop : '07:15';
    $('sEnabled').checked = s ? s.enabled : true;
    $('sDelete').hidden = !s;
    ['sDaysErr', 'sTimeErr'].forEach(x => ($(x).hidden = true));
    schedPreview();
    $('schedDialog').showModal();
    $('sDevice').focus();
  }
  function saveSched(e) {
    e.preventDefault();
    const g = gh(), s = readSched();
    const dErr = !s.days.length ? 'Pick at least one day.' : '';
    const tErr = !s.start || !s.stop ? 'Enter a start and stop time.' : s.start === s.stop ? 'Stop time must be different from the start time.' : '';
    $('sDaysErr').hidden = !dErr; $('sDaysErr').textContent = dErr;
    $('sTimeErr').hidden = !tErr; $('sTimeErr').textContent = tErr;
    if (dErr || tErr) { (dErr ? qsa('#sDays input')[0] : $('sStart')).focus(); return; }
    const d = deviceDef(s.device);
    if (ui.editSched) { const i = g.schedules.findIndex(x => x.id === ui.editSched); g.schedules[i] = Object.assign({ id: ui.editSched }, s); G.addLog(g, 'schedule', `${d.name} schedule updated (${G.fmtHHMM(s.start)}–${G.fmtHHMM(s.stop)}, ${daysText(s.days).toLowerCase()}).`); }
    else { g.schedules.push(Object.assign({ id: G.uid() }, s)); G.addLog(g, 'schedule', `${d.name} schedule created (${G.fmtHHMM(s.start)}–${G.fmtHHMM(s.stop)}, ${daysText(s.days).toLowerCase()}).`); }
    $('schedDialog').close();
    G.evaluate(g, new Date());
    persist(); renderAll();
    toast(`${d.name} schedule saved.`, 'success');
  }
  function deleteSched(id) {
    const g = gh(), s = g.schedules.find(x => x.id === id);
    if (!s) return;
    const d = deviceDef(s.device);
    confirmBox('Delete schedule?', `The ${d.name} schedule (${G.fmtHHMM(s.start)}–${G.fmtHHMM(s.stop)}, ${daysText(s.days).toLowerCase()}) will be removed.`, 'Delete schedule', () => {
      g.schedules = g.schedules.filter(x => x.id !== id);
      G.addLog(g, 'schedule', `${d.name} schedule deleted.`);
      if ($('schedDialog').open) $('schedDialog').close();
      G.evaluate(g, new Date());
      persist(); renderAll();
      toast(`${d.name} schedule deleted.`, 'danger');
      $('addSched').focus();
    });
  }

  /* =========================================================
     Events
     ========================================================= */
  function radioKeys(group, attr, onPick) {
    group.addEventListener('keydown', e => {
      const items = qsa(`[${attr}]`, group), i = items.indexOf(document.activeElement);
      if (i < 0) return;
      let n = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') n = (i + 1) % items.length;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') n = (i - 1 + items.length) % items.length;
      if (n != null) { e.preventDefault(); items[n].focus(); onPick(items[n]); }
    });
  }

  function bind() {
    document.addEventListener('click', e => {
      const t = e.target.closest('button, a, .kpi-click');
      if (!t) return;
      const d = t.dataset;
      if (d.gh != null) { S.selected = +d.gh; ui.chart && ui.chart.hide(); persist(); renderAll(); return; }
      if (d.metricBtn) { e.stopPropagation(); openHistory(d.metricBtn); return; }
      if (t.classList.contains('kpi-click') && !e.target.closest('button')) { openHistory(t.dataset.metric); return; }
      if (d.series != null) { const k = +d.series; ui.hidden[k] = !ui.hidden[k]; renderHistory(); qsa('[data-series]')[k].focus(); return; }
      if (d.range) { ui.range = d.range; renderHistory(); return; }
      if (d.toggle) { toggleDevice(d.toggle); return; }
      if (d.resume) { resumeDevice(d.resume); return; }
      if (d.ruleToggle) { const g = gh(), r = g.rules.find(x => x.id === d.ruleToggle); r.enabled = !r.enabled; G.addLog(g, 'rule', `Rule "${r.name}" ${r.enabled ? 'enabled' : 'disabled'}.`); G.evaluate(g, new Date()); persist(); renderAll(); toast(`Rule "${r.name}" ${r.enabled ? 'enabled' : 'disabled'}.`, r.enabled ? 'success' : 'info'); return; }
      if (d.ruleEdit) { openRule(d.ruleEdit); return; }
      if (d.ruleDel) { deleteRule(d.ruleDel); return; }
      if (d.schedToggle) { const g = gh(), s = g.schedules.find(x => x.id === d.schedToggle); s.enabled = !s.enabled; G.addLog(g, 'schedule', `${deviceDef(s.device).name} schedule ${s.enabled ? 'enabled' : 'disabled'}.`); G.evaluate(g, new Date()); persist(); renderAll(); return; }
      if (d.schedEdit) { openSched(d.schedEdit); return; }
      if (d.schedDel) { deleteSched(d.schedDel); return; }
      if (d.addRule != null) { openRule(null); return; }
      if (d.addSched != null) { openSched(null); return; }
      if (d.scenario) { toggleScenario(d.scenario); return; }
      if (d.speed) { S.speed = d.speed; ui.nextAt = Date.now() + interval(); persist(); renderSim(); renderReportChip(); toast(d.speed === 'fast' ? 'Accelerated: a report every 10 seconds.' : 'Real time: a report every 2 minutes, like the hardware.'); return; }
      if (d.openSim != null) { openSim(); return; }
      if (d.reset != null) {
        confirmBox('Reset the demo?', 'All three greenhouses return to their starting readings, equipment, rules and schedules. Your saved changes on this device will be cleared.', 'Reset demo', () => {
          S = G.reset(); ui.metric = null; ui.hidden = [false, false, false]; ui.equipFor = null; ui.nextAt = Date.now() + interval();
          persist(); renderAll(); toast('Demo reset to its starting scenario.', 'success');
        });
        return;
      }
      if (d.close != null) { t.closest('dialog').close(); return; }
    });

    $('closeHistory').addEventListener('click', closeHistory);
    $('addRule').addEventListener('click', () => openRule(null));
    $('addSched').addEventListener('click', () => openSched(null));
    $('bellBtn').addEventListener('click', () => {
      ui.tab = 'active'; renderAlerts();
      $('alerts').scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'start' });
      $('tabActive').focus({ preventScroll: true });
    });
    // Alerts tabs
    const tabs = [$('tabActive'), $('tabLog')];
    tabs.forEach((t, i) => {
      t.addEventListener('click', () => { ui.tab = i ? 'log' : 'active'; renderAlerts(); });
      t.addEventListener('keydown', e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); const n = tabs[1 - i]; ui.tab = n === tabs[1] ? 'log' : 'active'; renderAlerts(); n.focus(); } });
    });
    radioKeys($('rangeSeg'), 'data-range', b => { ui.range = b.dataset.range; renderHistory(); });
    radioKeys($('speedSeg'), 'data-speed', b => b.click());
    radioKeys($('rMetric'), 'data-metric', b => setMetric(b.dataset.metric, !ui.editRule));
    $('rMetric').addEventListener('click', e => { const b = e.target.closest('[data-metric]'); if (b) setMetric(b.dataset.metric, true); });
    ['rName', 'rSource', 'rDevice', 'rAction', 'rOp', 'rTrigger', 'rRelease', 'rWinStart', 'rWinEnd', 'rEnabled'].forEach(id => $(id).addEventListener('input', rulePreview));
    $('rWindowOn').addEventListener('change', () => { $('rWindow').hidden = !$('rWindowOn').checked; rulePreview(); });
    $('ruleForm').addEventListener('submit', saveRule);
    $('rDelete').addEventListener('click', () => deleteRule(ui.editRule));
    $('schedForm').addEventListener('submit', saveSched);
    $('schedForm').addEventListener('input', schedPreview);
    $('sDelete').addEventListener('click', () => deleteSched(ui.editSched));
    qsa('[data-days]').forEach(b => b.addEventListener('click', () => { const set = b.dataset.days.split(',').map(Number); qsa('#sDays input').forEach(i => (i.checked = set.includes(+i.value))); schedPreview(); }));
    // Return focus to the opener when a modal closes
    ['ruleDialog', 'schedDialog'].forEach(id => {
      const dlg = $(id);
      dlg.addEventListener('close', () => { if (dlg._opener && dlg._opener.isConnected) dlg._opener.focus(); });
      dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
    });
    document.addEventListener('focusin', e => { ['ruleDialog', 'schedDialog'].forEach(id => { const dlg = $(id); if (!dlg.open && !dlg.contains(e.target)) dlg._opener = e.target; }); });
    // Simulation console
    $('simClose').addEventListener('click', closeSim);
    $('simReport').addEventListener('click', () => { reportNow(false); toast('Report received from all sensors.'); });
    $('simClear').addEventListener('click', () => { const g = gh(); if (!Object.values(g.scenarios).some(Boolean)) return; g.scenarios = {}; G.addLog(g, 'sim', 'Simulation: all scenarios cleared.'); toast(`All scenarios cleared in ${g.name}.`, 'sim'); reportNow(true); });
    $('simPanel').addEventListener('cancel', e => { e.preventDefault(); closeSim(); });
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if ($('simPanel').open && !document.querySelector('dialog.modal[open]')) { closeSim(); return; }
      if (ui.metric && !document.querySelector('dialog[open]') && document.activeElement !== $('chart')) closeHistory();
    });
    // Sidebar scroll-spy
    const links = qsa('#sideNav a');
    const spy = new IntersectionObserver(entries => {
      entries.forEach(en => { if (en.isIntersecting) links.forEach(a => a.toggleAttribute('aria-current', a.dataset.nav === en.target.id)); });
    }, { rootMargin: '-35% 0px -60% 0px' });
    ['overview', 'alerts', 'equipment', 'automation', 'schedules'].forEach(id => spy.observe($(id)));
    // Diagram adapts to its own width
    let lastNarrow = null;
    new ResizeObserver(() => { const n = $('diagram').clientWidth < 620; if (n !== lastNarrow) { lastNarrow = n; $('diagram')._html = null; renderDiagram(); } }).observe($('diagram'));
    // Topbar elevation once content scrolls under it
    const sentinel = document.createElement('div'); sentinel.style.cssText = 'position:absolute;top:0;height:1px;width:1px'; document.body.prepend(sentinel);
    new IntersectionObserver(([en]) => $('topbar').classList.toggle('is-scrolled', !en.isIntersecting)).observe(sentinel);
  }

  /* ---------- Boot ---------- */
  function boot() {
    hydrate();
    fillSelects();
    bind();
    ui.nextAt = Date.now() + interval();
    renderAll();
    setInterval(tick, 1000);
    window.__gc = { state: () => S, ui, reportNow, G }; // exposed for automated testing
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
