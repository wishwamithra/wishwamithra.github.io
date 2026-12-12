/* Greenhouse Connect — simulation, automation and persistence engine.
   All data is simulated in the browser. No network, no backend. */
(function () {
  'use strict';

  const GC = (window.GC = window.GC || {});
  const STORAGE_KEY = 'greenhouse-connect.demo.v1';
  const SCHEMA = 3;

  /* ---------- Static definitions ---------- */
  const LOCATIONS = ['Intake End', 'Center', 'Exhaust End'];
  const METRICS = {
    temp:     { key: 'temp', label: 'Temperature', short: 'Temperature', unit: '°F', dec: 1, low: 60, high: 85, critLow: 50, critHigh: 95, icon: 'thermometer', step: 0.5, min: 30, max: 120 },
    humidity: { key: 'humidity', label: 'Humidity', short: 'Humidity', unit: '%', dec: 0, low: 50, high: 85, critLow: 40, critHigh: 92, icon: 'droplets', step: 1, min: 0, max: 100 },
    light:    { key: 'light', label: 'Light intensity', short: 'Light', unit: 'lx', dec: 0, low: 10000, critLow: 5000, icon: 'sun', step: 500, min: 0, max: 120000 }
  };
  const BATTERY = { low: 20, critical: 10 };
  const DEVICES = [
    { id: 'fans', name: 'Ventilation fans', icon: 'fan', detail: '3 × 48″ exhaust fans' },
    { id: 'heaters', name: 'Heaters', icon: 'flame', detail: '2 × 250k BTU unit heaters' },
    { id: 'misting', name: 'Misting system', icon: 'cloud-drizzle', detail: 'High-pressure fog line' },
    { id: 'irrigation', name: 'Irrigation sprinklers', icon: 'shower-head', detail: 'Overhead boom · Zones A–C' },
    { id: 'lights', name: 'Grow lights', icon: 'lamp-ceiling', detail: '48 × 1000 W HPS fixtures' },
    { id: 'shades', name: 'Motorized shades', icon: 'blinds', detail: '50% shade cloth', onWord: 'Deployed', offWord: 'Retracted' }
  ];
  const SOURCES = [
    { id: 'max', label: 'Maximum reading' },
    { id: 'min', label: 'Minimum reading' },
    { id: 'avg', label: 'Greenhouse average' },
    { id: '0', label: 'Intake End' },
    { id: '1', label: 'Center' },
    { id: '2', label: 'Exhaust End' }
  ];
  const INTERVALS = { realtime: 120000, fast: 10000 };

  /* How each device moves conditions at [intake, center, exhaust] */
  const EFFECT = {
    fans:       { temp: [-1.5, -3, -4.5], humidity: [-3, -4, -5] },
    heaters:    { temp: [4.5, 4, 3.5], humidity: [-3, -3, -3] },
    misting:    { temp: [-1.5, -2, -2.5], humidity: [9, 10, 11] },
    irrigation: { temp: [-0.5, -0.5, -0.5], humidity: [3, 3, 3] },
    lights:     { temp: [0.6, 0.6, 0.6] },
    shades:     { temp: [-1.5, -2, -2.5] }
  };
  const SCENARIOS = {
    overheat:   { label: 'Overheating', desc: 'Afternoon heat load builds toward the exhaust end.', icon: 'thermometer' },
    humidity:   { label: 'Excessive humidity', desc: 'Moisture rises after watering with poor air exchange.', icon: 'droplets' },
    lowLight:   { label: 'Low light', desc: 'Heavy overcast cuts natural light by ~80%.', icon: 'cloud' },
    cold:       { label: 'Cold snap', desc: 'Outside temperature drops sharply overnight.', icon: 'snowflake' },
    lowBattery: { label: 'Low battery', desc: 'Center sensor battery drops to 12%.', icon: 'battery-low' },
    disconnect: { label: 'Sensor disconnection', desc: 'Exhaust End sensor stops reporting.', icon: 'unplug' },
    gateway:    { label: 'Gateway outage', desc: 'The wireless gateway loses its uplink.', icon: 'wifi-off' }
  };
  const LIGHTS_BOOST = 5000;

  const PRESETS = [
    { name: 'Greenhouse 1', crop: 'Vine tomatoes', dims: { w: 30, l: 144, h: 12 },
      temp: [76.2, 82.4, 88.1], humidity: [74, 68, 62], light: [22100, 24500, 26900], battery: [94, 92, 87], rssi: [-58, -66, -73], on: { fans: true } },
    { name: 'Greenhouse 2', crop: 'Butterhead lettuce', dims: { w: 24, l: 96, h: 10 },
      temp: [72.0, 76.2, 80.4], humidity: [76, 80, 84], light: [16000, 18200, 20100], battery: [91, 87, 93], rssi: [-55, -62, -69], on: {} },
    { name: 'Greenhouse 3', crop: 'Cut roses', dims: { w: 28, l: 120, h: 14 },
      temp: [74.0, 79.8, 84.0], humidity: [65, 61, 57], light: [26000, 28400, 31000], battery: [96, 94, 18], rssi: [-60, -64, -77], on: {} }
  ];

  /* ---------- Utilities ---------- */
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const uid = () => Math.random().toString(36).slice(2, 9);
  const avg = a => a.reduce((s, v) => s + v, 0) / a.length;
  const minutesOf = hhmm => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
  function gauss() { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  function seeded(seed) { // mulberry32
    let a = seed >>> 0;
    return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  /* Natural daylight 0..1 from local clock: sunrise 6:00, sunset 20:00 */
  function daylight(date) {
    const h = date.getHours() + date.getMinutes() / 60;
    if (h <= 6 || h >= 20) return 0;
    return Math.pow(Math.sin(Math.PI * (h - 6) / 14), 1.25);
  }
  const isDaytime = d => daylight(d) > 0.35;

  /* ---------- Default automation ---------- */
  function defaultRules() {
    return [
      { id: uid(), name: 'Ventilation cooling', enabled: true, metric: 'temp', source: 'max', op: 'above', trigger: 85, release: 82, device: 'fans', action: 'on', window: null },
      { id: uid(), name: 'Ventilate on high humidity', enabled: true, metric: 'humidity', source: 'max', op: 'above', trigger: 88, release: 80, device: 'fans', action: 'on', window: null },
      { id: uid(), name: 'Frost protection heating', enabled: true, metric: 'temp', source: 'min', op: 'below', trigger: 55, release: 58, device: 'heaters', action: 'on', window: null },
      { id: uid(), name: 'Misting on dry air', enabled: true, metric: 'humidity', source: 'avg', op: 'below', trigger: 52, release: 60, device: 'misting', action: 'on', window: null },
      { id: uid(), name: 'Supplemental lighting', enabled: true, metric: 'light', source: 'avg', op: 'below', trigger: 8000, release: 14000, device: 'lights', action: 'on', window: { start: '06:00', end: '20:00' } },
      { id: uid(), name: 'Shade on intense sun', enabled: true, metric: 'light', source: 'max', op: 'above', trigger: 45000, release: 35000, device: 'shades', action: 'on', window: null }
    ];
  }
  function defaultSchedules() {
    return [
      { id: uid(), device: 'irrigation', days: [0, 1, 2, 3, 4, 5, 6], start: '06:00', stop: '06:15', enabled: true },
      { id: uid(), device: 'irrigation', days: [1, 3, 5], start: '17:30', stop: '17:40', enabled: true },
      { id: uid(), device: 'lights', days: [1, 2, 3, 4, 5], start: '04:30', stop: '06:30', enabled: false }
    ];
  }

  function effectSum(on, metric, k) {
    let s = 0;
    for (const id in EFFECT) if (on[id] && EFFECT[id][metric]) s += EFFECT[id][metric][k];
    return s;
  }

  function createGreenhouse(p, i, now) {
    const equipment = {};
    DEVICES.forEach(d => { equipment[d.id] = { on: !!p.on[d.id], override: false, since: now - (20 + i * 7) * 60000, by: null }; });
    const natural = { temp: [], humidity: [] };
    for (let k = 0; k < 3; k++) {
      natural.temp[k] = p.temp[k] - effectSum(p.on, 'temp', k);
      natural.humidity[k] = p.humidity[k] - effectSum(p.on, 'humidity', k);
    }
    const nodes = LOCATIONS.map((loc, k) => ({
      id: `GC-${i + 1}${k + 1}${String(40 + k * 13 + i * 3).padStart(2, '0')}`,
      loc, connected: true, battery: p.battery[k], baseBattery: p.battery[k], rssi: p.rssi[k], lastSeen: now,
      r: { temp: p.temp[k], humidity: p.humidity[k], light: Math.round(p.light[k] * daylight(new Date(now))) }
    }));
    return {
      id: 'gh' + (i + 1), name: p.name, crop: p.crop, dims: p.dims,
      natural, lightBase: p.light.slice(), nodes, equipment,
      rules: defaultRules(), schedules: defaultSchedules(),
      scenarios: {}, gateway: true, lastReport: now,
      ruleState: {}, alertSince: {}, log: []
    };
  }

  function freshState() {
    const now = Date.now();
    const s = { schema: SCHEMA, selected: 0, speed: 'fast', created: now, greenhouses: PRESETS.map((p, i) => createGreenhouse(p, i, now)) };
    s.greenhouses.forEach(gh => {
      evaluate(gh, new Date(now), { silent: true });
      computeAlerts(gh, now, { silent: true });
      // Seed a believable recent history in the activity log
      if (gh.equipment.fans.on) addLog(gh, 'auto', `Ventilation fans turned ON automatically. Maximum temperature ${fmt(gh.nodes[2].r.temp - 0.6, 'temp')} rose above 85°F (rule "Ventilation cooling").`, now - 18 * 60000);
      addLog(gh, 'system', 'Gateway connected. 3 of 3 sensor nodes reporting every 2 minutes.', now - 3 * 3600000);
    });
    return s;
  }

  /* ---------- Formatting ---------- */
  function fmtNum(v, metric) {
    if (v == null || Number.isNaN(v)) return '—';
    const m = METRICS[metric];
    return m.dec ? v.toFixed(m.dec) : Math.round(v).toLocaleString('en-US');
  }
  function fmt(v, metric) {
    if (v == null) return '—';
    const m = METRICS[metric];
    return fmtNum(v, metric) + (m.unit === 'lx' ? ' lx' : m.unit);
  }
  const fmtTime = t => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  function fmtHHMM(hhmm) {
    const [h, m] = hhmm.split(':').map(Number);
    const d = new Date(2000, 0, 1, h, m);
    return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }

  /* ---------- Readings helpers ---------- */
  const nodeOnline = (gh, n) => gh.gateway && n.connected;
  function values(gh, metric) { return gh.nodes.map(n => (nodeOnline(gh, n) ? n.r[metric] : null)); }
  function aggregate(gh, metric, source) {
    const v = values(gh, metric);
    const live = v.filter(x => x != null);
    if (source === 'max') return live.length ? Math.max(...live) : null;
    if (source === 'min') return live.length ? Math.min(...live) : null;
    if (source === 'avg') return live.length ? avg(live) : null;
    return v[Number(source)];
  }
  /* For display, stale values still show (greyed) when the gateway is down */
  function displayValues(gh, metric) { return gh.nodes.map(n => (n.connected ? n.r[metric] : null)); }

  function status(metric, v) {
    if (v == null) return 'offline';
    const m = METRICS[metric];
    if (metric === 'light') return 'normal';
    if ((m.critHigh != null && v > m.critHigh) || (m.critLow != null && v < m.critLow)) return 'critical';
    if ((m.high != null && v > m.high) || (m.low != null && v < m.low)) return 'warning';
    return 'normal';
  }
  function lightStatus(v, date) {
    if (v == null) return 'offline';
    if (!isDaytime(date)) return 'normal';
    if (v < METRICS.light.critLow) return 'critical';
    if (v < METRICS.light.low) return 'warning';
    return 'normal';
  }
  function batteryStatus(b) { return b < BATTERY.critical ? 'critical' : b < BATTERY.low ? 'warning' : 'normal'; }

  /* ---------- Simulation step (one gateway report) ---------- */
  function targets(gh, date) {
    const on = {}; DEVICES.forEach(d => (on[d.id] = gh.equipment[d.id].on));
    const sc = gh.scenarios;
    const out = { temp: [], humidity: [], light: [] };
    const day = daylight(date);
    for (let k = 0; k < 3; k++) {
      let t = gh.natural.temp[k] + effectSum(on, 'temp', k);
      let h = gh.natural.humidity[k] + effectSum(on, 'humidity', k);
      if (sc.overheat) t += [4.5, 6.5, 8][k];
      if (sc.cold) t -= [24, 22, 20][k];
      if (sc.humidity) h += [10, 13, 15][k];
      let l = gh.lightBase[k] * day * (sc.lowLight ? 0.22 : 1) * (on.shades ? 0.55 : 1) + (on.lights ? LIGHTS_BOOST : 0);
      out.temp[k] = t; out.humidity[k] = clamp(h, 15, 99); out.light[k] = Math.max(0, l);
    }
    return out;
  }

  function report(gh, now, opts = {}) {
    const date = new Date(now);
    const sc = gh.scenarios;
    gh.gateway = !sc.gateway;
    gh.nodes.forEach((n, k) => {
      n.connected = !(sc.disconnect && k === 2);
      n.battery = sc.lowBattery && k === 1 ? 12 : n.baseBattery;
    });
    if (!gh.gateway) { computeAlerts(gh, now, opts); return; }
    const tg = targets(gh, date);
    const pull = opts.jump ? 0.7 : 0.5;
    gh.nodes.forEach((n, k) => {
      if (!n.connected) return;
      n.r.temp = n.r.temp + (tg.temp[k] - n.r.temp) * pull + gauss() * 0.12;
      n.r.humidity = clamp(n.r.humidity + (tg.humidity[k] - n.r.humidity) * pull + gauss() * 0.35, 15, 99);
      n.r.light = Math.max(0, n.r.light + (tg.light[k] - n.r.light) * (opts.jump ? 0.85 : 0.6) + gauss() * tg.light[k] * 0.012);
      n.rssi = clamp(Math.round(n.rssi + gauss() * 0.8), -85, -48);
      n.lastSeen = now;
    });
    gh.lastReport = now;
    evaluate(gh, date, opts);
    computeAlerts(gh, now, opts);
  }

  /* ---------- Automation engine ---------- */
  function inWindow(win, date) {
    if (!win) return true;
    const m = date.getHours() * 60 + date.getMinutes();
    const s = minutesOf(win.start), e = minutesOf(win.end);
    return s <= e ? m >= s && m < e : m >= s || m < e;
  }
  function scheduleActive(s, date) {
    const m = date.getHours() * 60 + date.getMinutes();
    const a = minutesOf(s.start), b = minutesOf(s.stop);
    const today = date.getDay(), yesterday = (today + 6) % 7;
    if (a <= b) return s.days.includes(today) && m >= a && m < b;
    return (s.days.includes(today) && m >= a) || (s.days.includes(yesterday) && m < b);
  }
  function nextRun(s, date) {
    const a = minutesOf(s.start);
    for (let d = 0; d < 8; d++) {
      const day = new Date(date.getFullYear(), date.getMonth(), date.getDate() + d, Math.floor(a / 60), a % 60);
      if (day > date && s.days.includes(day.getDay())) return day;
    }
    return null;
  }
  const crosses = (op, v, threshold) => (op === 'above' ? v > threshold : v < threshold);
  const releases = (op, v, threshold) => (op === 'above' ? v < threshold : v > threshold);

  function describeSource(rule) {
    const m = METRICS[rule.metric].label.toLowerCase();
    if (rule.source === 'max') return `Maximum ${m}`;
    if (rule.source === 'min') return `Minimum ${m}`;
    if (rule.source === 'avg') return `Average ${m}`;
    return `${LOCATIONS[Number(rule.source)]} ${m}`;
  }

  function evaluate(gh, date, opts = {}) {
    const now = date.getTime();
    const votes = {}; DEVICES.forEach(d => (votes[d.id] = { rules: [], schedules: [], hold: false }));
    gh.rules.forEach(rule => {
      const st = (gh.ruleState[rule.id] = gh.ruleState[rule.id] || { engaged: false, value: null, status: 'idle' });
      if (!rule.enabled) { st.engaged = false; st.status = 'disabled'; return; }
      if (!gh.gateway) { st.status = 'holding'; votes[rule.device].hold = true; return; }
      const v = aggregate(gh, rule.metric, rule.source);
      st.value = v;
      if (v == null) { st.status = 'nodata'; votes[rule.device].hold = true; return; }
      if (!inWindow(rule.window, date)) { st.engaged = false; st.status = 'outside'; votes[rule.device].rules.push({ rule, engaged: false }); return; }
      if (!st.engaged && crosses(rule.op, v, rule.trigger)) st.engaged = true;
      else if (st.engaged && releases(rule.op, v, rule.release)) st.engaged = false;
      st.status = st.engaged ? 'engaged' : 'idle';
      votes[rule.device].rules.push({ rule, engaged: st.engaged });
    });
    gh.schedules.forEach(s => {
      if (!s.enabled) return;
      votes[s.device].schedules.push({ s, active: scheduleActive(s, date) });
    });

    DEVICES.forEach(d => {
      const eq = gh.equipment[d.id], v = votes[d.id];
      const hasAuto = v.rules.length || v.schedules.length || v.hold;
      eq.automated = !!hasAuto;
      if (eq.override || !hasAuto) { if (!hasAuto) eq.by = null; return; }
      let state = null, by = null, reason = '';
      const engaged = v.rules.filter(x => x.engaged);
      const activeSched = v.schedules.find(x => x.active);
      if (engaged.length) {
        const pick = engaged.find(x => x.rule.action === 'on') || engaged[0];
        const st = gh.ruleState[pick.rule.id];
        state = pick.rule.action === 'on';
        by = { type: 'rule', id: pick.rule.id, name: pick.rule.name };
        reason = `${describeSource(pick.rule)} ${fmt(st.value, pick.rule.metric)} is ${pick.rule.op} ${fmt(pick.rule.trigger, pick.rule.metric)} (rule "${pick.rule.name}")`;
      } else if (v.hold) {
        eq.by = { type: 'hold' };
        return;
      } else if (activeSched) {
        state = true;
        by = { type: 'schedule', id: activeSched.s.id };
        reason = `scheduled run ${fmtHHMM(activeSched.s.start)}–${fmtHHMM(activeSched.s.stop)}`;
      } else if (v.rules.length) {
        const first = v.rules[0].rule;
        const st = gh.ruleState[first.id];
        state = first.action !== 'on';
        by = { type: 'rule', id: first.id, name: first.name, released: true };
        reason = st.status === 'outside'
          ? `rule "${first.name}" is outside its active hours`
          : `${describeSource(first)} ${fmt(st.value, first.metric)} is ${first.op === 'above' ? 'below' : 'above'} ${fmt(first.release, first.metric)} (rule "${first.name}")`;
      } else {
        state = false;
        by = { type: 'schedule', id: v.schedules[0].s.id, idle: true };
        reason = 'scheduled run ended';
      }
      eq.by = by;
      if (eq.on !== state) {
        eq.on = state; eq.since = now;
        if (!opts.silent) {
          const word = state ? (d.onWord || 'ON').toUpperCase() : (d.offWord || 'OFF').toUpperCase();
          addLog(gh, by.type === 'schedule' ? 'schedule' : 'auto', `${d.name} turned ${word} automatically. ${reason.charAt(0).toUpperCase() + reason.slice(1)}.`, now);
        }
      }
    });
  }

  /* ---------- Alerts ---------- */
  function computeAlerts(gh, now, opts = {}) {
    const date = new Date(now);
    const list = [];
    if (!gh.gateway) {
      list.push({ key: 'gateway', sev: 'critical', icon: 'wifi-off', title: 'Gateway offline', detail: `No reports since ${fmtTime(gh.lastReport)}. Automation is holding the last known equipment states.` });
    }
    gh.nodes.forEach((n, k) => {
      const where = n.loc;
      if (!n.connected) {
        list.push({ key: `n${k}-offline`, sev: 'critical', icon: 'unplug', loc: k, title: `${where} sensor disconnected`, detail: `Node ${n.id} last reported at ${fmtTime(n.lastSeen)}. Readings and rules using this location are suspended.` });
        return;
      }
      if (gh.gateway) {
        const t = n.r.temp, h = n.r.humidity, l = n.r.light;
        const ts = status('temp', t);
        if (ts !== 'normal') list.push({ key: `n${k}-temp`, sev: ts, icon: 'thermometer', loc: k, title: `${t > METRICS.temp.high ? 'High' : 'Low'} temperature at ${where}`, detail: `${fmt(t, 'temp')} — ${t > METRICS.temp.high ? `above the ${METRICS.temp.high}°F limit` : `below the ${METRICS.temp.low}°F limit`}.` });
        const hs = status('humidity', h);
        if (hs !== 'normal') list.push({ key: `n${k}-hum`, sev: hs, icon: 'droplets', loc: k, title: `${h > METRICS.humidity.high ? 'High' : 'Low'} humidity at ${where}`, detail: `${fmt(h, 'humidity')} relative humidity — target range ${METRICS.humidity.low}–${METRICS.humidity.high}%.` });
        const ls = lightStatus(l, date);
        if (ls !== 'normal') list.push({ key: `n${k}-light`, sev: 'warning', icon: 'cloud', loc: k, title: `Low light at ${where}`, detail: `${fmt(l, 'light')} during daylight hours — below ${METRICS.light.low.toLocaleString('en-US')} lx.` });
      }
      const bs = batteryStatus(n.battery);
      if (bs !== 'normal') list.push({ key: `n${k}-bat`, sev: bs, icon: 'battery-low', loc: k, title: `Low battery at ${where}`, detail: `Node ${n.id} battery at ${n.battery}%. Replace the battery soon to avoid data gaps.` });
    });
    const keep = {};
    list.forEach(a => {
      keep[a.key] = gh.alertSince[a.key] || now;
      if (!gh.alertSince[a.key] && !opts.silent) addLog(gh, a.sev === 'critical' ? 'critical' : 'alert', `${a.title}. ${a.detail}`, now);
      a.since = keep[a.key];
    });
    Object.keys(gh.alertSince).forEach(k => { if (!keep[k] && !opts.silent) { const name = k === 'gateway' ? 'Gateway connection restored' : null; if (name) addLog(gh, 'resolved', name + '.', now); } });
    gh.alertSince = keep;
    const order = { critical: 0, warning: 1, info: 2 };
    gh.alerts = list.sort((a, b) => order[a.sev] - order[b.sev] || b.since - a.since);
    return gh.alerts;
  }

  function addLog(gh, type, text, t) {
    gh.log.unshift({ id: uid(), type, text, t: t || Date.now() });
    if (gh.log.length > 60) gh.log.length = 60;
  }

  /* ---------- Generated history (seeded, natural day/night) ---------- */
  const historyCache = {};
  function history(gh, ghIndex, metric, range) {
    const key = `${gh.id}|${metric}|${range}`;
    const now = Date.now();
    const STEP = 30 * 60000, N = 30 * 48;
    const end = Math.floor(now / STEP) * STEP;
    if (!historyCache[key] || historyCache[key].end !== end) {
      const full = LOCATIONS.map((_, k) => generate(gh, ghIndex, metric, k, end, STEP, N));
      const bucket = range === '24h' ? 1 : range === '7d' ? 2 : 4;
      const count = range === '24h' ? 48 : range === '7d' ? 7 * 48 : 30 * 48;
      const series = full.map(arr => {
        const slice = arr.slice(arr.length - count - 1);
        const out = [];
        for (let i = slice.length - 1; i >= 0; i -= bucket) {
          const grp = slice.slice(Math.max(0, i - bucket + 1), i + 1);
          out.unshift({ t: grp[grp.length - 1].t, v: avg(grp.map(p => p.v)) });
        }
        return out;
      });
      historyCache[key] = { end, series };
    }
    // Last point always reflects the live reading
    return historyCache[key].series.map((s, k) => {
      const copy = s.slice();
      const live = gh.nodes[k].connected ? gh.nodes[k].r[metric] : null;
      copy.push({ t: now, v: live });
      return copy;
    });
  }

  function generate(gh, ghIndex, metric, k, end, STEP, N) {
    const rnd = seeded(1000 * (ghIndex + 1) + 37 * k + (metric === 'temp' ? 1 : metric === 'humidity' ? 2 : 3));
    const wx = seeded(500 + ghIndex * 11); // weather shared by all nodes of a house
    const days = 32, weather = [], cloud = [];
    let w = 0;
    for (let d = 0; d < days; d++) { w = w * 0.6 + (wx() - 0.5) * 5; weather.push(w); cloud.push(0.35 + wx() * 0.65); }
    cloud[days - 1] = 1;
    const cur = gh.nodes[k].r[metric];
    const startT = end - N * STEP;
    const pts = [];
    const amp = [5, 7, 9][k];
    const gradient = [0, 0.5, 1][k];
    for (let i = 0; i <= N; i++) {
      const t = startT + i * STEP;
      const date = new Date(t);
      const hour = date.getHours() + date.getMinutes() / 60;
      const dayIdx = days - 1 - Math.floor((end - t) / 86400000);
      const di = clamp(dayIdx, 0, days - 1);
      const sun = daylight(date);
      let v;
      if (metric === 'light') {
        v = gh.lightBase[k] * sun * cloud[di] * (0.92 + rnd() * 0.16);
      } else {
        const diurnal = Math.cos(2 * Math.PI * (hour - 15) / 24);
        if (metric === 'temp') v = 70 + weather[di] + amp * diurnal + gradient * 6 * sun + (rnd() - 0.5) * 0.8;
        else v = 72 - weather[di] * 1.4 - (amp * 1.6) * diurnal - gradient * 8 * sun + (rnd() - 0.5) * 2.5;
      }
      pts.push({ t, v });
    }
    if (metric !== 'light' && cur != null) {
      // Anchor: blend the last 10 hours so the series ends at the current reading
      const last = pts[pts.length - 1].v, delta = cur - last, span = 20;
      for (let j = 0; j < pts.length; j++) {
        const fromEnd = pts.length - 1 - j;
        const wgt = fromEnd >= span ? 0.35 : 0.35 + 0.65 * (1 - fromEnd / span);
        pts[j].v += delta * wgt;
      }
    }
    if (metric === 'humidity') pts.forEach(p => (p.v = clamp(p.v, 25, 99)));
    return pts;
  }

  /* ---------- Persistence ---------- */
  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const s = JSON.parse(raw);
        if (s && s.schema === SCHEMA && Array.isArray(s.greenhouses) && s.greenhouses.length === 3) {
          const now = Date.now();
          s.greenhouses.forEach(gh => { evaluate(gh, new Date(now), { silent: true }); computeAlerts(gh, now, { silent: true }); });
          return s;
        }
      }
    } catch (e) { /* corrupted storage: start fresh */ }
    return freshState();
  }
  function save(state) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state, (k, v) => (k === 'alerts' ? undefined : v))); } catch (e) { /* storage full or disabled */ }
  }
  function reset() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignore */ }
    Object.keys(historyCache).forEach(k => delete historyCache[k]);
    return freshState();
  }

  Object.assign(GC, {
    LOCATIONS, METRICS, BATTERY, DEVICES, SOURCES, SCENARIOS, INTERVALS,
    clamp, uid, avg, fmt, fmtNum, fmtTime, fmtHHMM, daylight, isDaytime,
    values, displayValues, aggregate, status, lightStatus, batteryStatus, nodeOnline,
    report, evaluate, computeAlerts, addLog, scheduleActive, nextRun, inWindow, describeSource,
    history, load, save, reset, defaultRules
  });
})();
