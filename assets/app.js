(() => {
'use strict';
const CFG = window.PWA_CONFIG;
const DEMO = new URLSearchParams(location.search).has('demo');
const RAW = CFG.rawBase || `https://raw.githubusercontent.com/${CFG.owner}/${CFG.repo}/${CFG.branch}`;
const API = CFG.apiBase || `https://api.github.com/repos/${CFG.owner}/${CFG.repo}/contents`;
const STEP = CFG.intervalMin * 60e3, DAY = 864e5, TZ = 7 * 36e5;
const $ = id => document.getElementById(id);

const UNITS = {
  bar: { name: 'bar',     k: 1,       d: 2 },
  mpa: { name: 'MPa',     k: 0.1,     d: 3 },
  kg:  { name: 'kg/cm²',  k: 1.01972, d: 2 },
  psi: { name: 'psi',     k: 14.5038, d: 1 },
  m:   { name: 'เมตรน้ำ', k: 10.1972, d: 1 }
};
const STATUS = {
  OK:    { cls: 'ok',    icon: '✓', name: 'ปกติ',            title: 'แรงดันปกติ' },
  LOW:   { cls: 'low',   icon: '↓', name: 'ต่ำ',             title: 'แรงดันต่ำกว่าเกณฑ์' },
  HIGH:  { cls: 'high',  icon: '↑', name: 'สูง',             title: 'แรงดันสูงกว่าเกณฑ์' },
  FAULT: { cls: 'fault', icon: '!', name: 'เซนเซอร์ผิดปกติ', title: 'เซนเซอร์ผิดปกติ' }
};

// ---------- เวลาไทย (UTC+7 เสมอ ไม่ขึ้นกับเครื่องที่เปิดดู) ----------
const fmt = o => new Intl.DateTimeFormat('th-TH-u-ca-buddhist', { timeZone: 'Asia/Bangkok', ...o });
const F = {
  date: fmt({ day: 'numeric', month: 'short', year: 'numeric' }),
  dm: fmt({ day: 'numeric', month: 'short' }),
  my: fmt({ month: 'short', year: 'numeric' }),
  month: fmt({ month: 'long', year: 'numeric' }),
  clock: fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
};
const iso = t => new Date(t + TZ).toISOString();
const dayOf = t => iso(t).slice(0, 10);
const hm = t => iso(t).slice(11, 16);
const startOf = day => Date.parse(day + 'T00:00:00+07:00');
const today = () => dayOf(Date.now());
const addDays = (day, n) => dayOf(startOf(day) + n * DAY);
const dateTime = t => `${F.date.format(t)} ${hm(t)} น.`;

// ---------- สถานะหน้า ----------
const store = { get(k) { try { return localStorage.getItem('pwa16517.' + k); } catch { return null; } },
                set(k, v) { try { localStorage.setItem('pwa16517.' + k, v); } catch {} } };
let unit = UNITS[store.get('unit')] ? store.get('unit') : 'bar';
let range = { key: 'today', from: today(), to: today() };
let group = 'hour', shown = 100;
let rows = [], failed = [], latest = null, bins = [], loadId = 0, loading = false;
const val = bar => (bar * UNITS[unit].k).toFixed(UNITS[unit].d);

// ---------- โหลดข้อมูล ----------
function parse(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const c = line.trim().split(',');
    if (c.length !== 8 || !STATUS[c[7]]) continue;
    const t = Date.parse(`${c[0]}T${c[1]}+07:00`);
    if (!Number.isFinite(t)) continue;
    const n = i => c[i] === '' || !Number.isFinite(+c[i]) ? null : +c[i];
    const r = { t, avg: n(2), min: n(3), max: n(4), v: n(5), rssi: n(6), s: c[7] };
    if (r.s !== 'FAULT' && (r.avg === null || r.min === null || r.max === null)) continue;
    out.push(r);
  }
  return out.sort((a, b) => a.t - b.t);
}

function demoDay(day) {
  const out = [], base = startOf(day), end = Math.min(base + DAY, Date.now() - STEP);
  const noise = n => { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x); };
  for (let t = base; t <= end && t < base + DAY; t += STEP) {
    const i = t / STEP, h = (t - base) / 36e5, d = Math.floor((base + TZ) / DAY);
    if (d % 9 === 4 && h >= 13 && h < 15) continue;
    if (d % 11 === 6 && h >= 9 && h < 9.5) { out.push({ t, avg: null, min: null, max: null, v: 0.02, rssi: -61, s: 'FAULT' }); continue; }
    const use = 1.5 * Math.exp(-((h - 7) ** 2) / 3) + 1.3 * Math.exp(-((h - 18.5) ** 2) / 5);
    let avg = 3.6 + 0.25 * Math.sin(d / 29) - use + (noise(i) - 0.5) * 0.18;
    if (d % 13 === 2 && h > 17.5 && h < 19) avg -= 1.6;
    avg = Math.max(0.1, avg);
    const r = x => Math.round(x * 1000) / 1000;
    out.push({ t, avg: r(avg), min: r(Math.max(0, avg - 0.05 - noise(i + 5) * 0.2)), max: r(avg + 0.05 + noise(i + 9) * 0.2),
               v: r(0.5 + avg / 3), rssi: -58 - Math.round(noise(i + 3) * 8), s: avg < CFG.lowBar ? 'LOW' : avg > CFG.highBar ? 'HIGH' : 'OK' });
  }
  return out;
}

const mem = new Map();          // วันที่ -> rows (เฉพาะวันที่ผ่านไปแล้ว)
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pathOf = day => `/${day.slice(0, 4)}/${day.slice(5, 7)}/${day}.csv`;
// วันที่มีข้อมูลถึงช่วงสุดท้ายของวันแล้วจะไม่เปลี่ยนอีก จึงเก็บไว้ในเบราว์เซอร์ได้
const isComplete = (day, r) => r.length > 0 && day < addDays(today(), -1) && r[r.length - 1].t >= startOf(day) + DAY - STEP;

// กราฟและค่าล่าสุดใช้ผลเดียวกัน ไม่เรียก API ซ้ำภายใน 1 นาที
let recent = { day: '', at: 0, job: null };
function fetchDay(day) {
  if (DEMO) return Promise.resolve(demoDay(day));
  if (day !== today()) return requestDay(day);
  if (recent.day !== day || Date.now() - recent.at > 60e3) {
    const job = requestDay(day);
    recent = { day, at: Date.now(), job };
    job.catch(() => { if (recent.job === job) recent.at = 0; });
  }
  return recent.job;
}

async function requestDay(day) {
  if (mem.has(day)) return mem.get(day);
  const url = RAW + pathOf(day), isToday = day === today();

  if (isToday) {                // API ใหม่กว่า raw (raw มีแคช 5 นาที) ถ้าโควตาหมดจึงใช้ raw
    try {
      const r = await fetch(`${API}${pathOf(day)}?ref=${CFG.branch}`, { headers: { Accept: 'application/vnd.github.raw+json' }, cache: 'no-cache' });
      if (r.ok) return parse(await r.text());
      if (r.status === 404) return [];
    } catch {}
  }

  const box = 'caches' in window ? await caches.open('pwa16517-days').catch(() => null) : null;
  if (box && !isToday) {
    const hit = await box.match(url);
    if (hit) { const p = parse(await hit.text()); mem.set(day, p); return p; }
  }
  for (let i = 0; ; i++) {
    let res = null;
    try { res = await fetch(url); } catch {}
    if (res && res.status === 404) return [];
    if (res && res.ok) {
      const text = await res.text(), p = parse(text);
      if (isComplete(day, p)) { mem.set(day, p); if (box) box.put(url, new Response(text)).catch(() => {}); }
      return p;
    }
    if (i === 2) throw new Error(res ? 'HTTP ' + res.status : 'network');
    await sleep(800 * 2 ** i);
  }
}

async function loadDays(days, onProgress) {
  const got = new Map(), bad = [];
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(10, days.length) }, async () => {
    while (next < days.length) {
      const day = days[next++];
      try { got.set(day, await fetchDay(day)); } catch { bad.push(day); }
      onProgress(++done);
    }
  }));
  return { rows: days.flatMap(d => got.get(d) || []), bad: bad.sort() };
}

async function load() {
  const id = ++loadId, days = [];
  loading = true;
  for (let d = range.from; d <= range.to; d = addDays(d, 1)) days.push(d);
  $('history').classList.add('loading'); $('stats').classList.add('loading');
  buttons();
  const res = await loadDays(days, n => {
    if (id === loadId && days.length > 31) $('rangeText').textContent = `กำลังโหลด ${n}/${days.length} วัน`;
  });
  if (id !== loadId) return;    // ผู้ใช้เปลี่ยนช่วงเวลาระหว่างโหลด
  rows = res.rows; failed = res.bad; loading = false;
  $('history').classList.remove('loading'); $('stats').classList.remove('loading');
  $('loadBar').hidden = !failed.length;
  $('loadMsg').textContent = failed.length ? `โหลดข้อมูลไม่สำเร็จ ${failed.length} วัน ตัวเลขด้านล่างจึงยังไม่ครบ` : '';
  renderRange();
}

async function loadLatest() {
  let bad = false;
  latest = null;
  for (const d of [today(), addDays(today(), -1)]) {
    try { const r = await fetchDay(d); if (r.length) { latest = r[r.length - 1]; break; } } catch { bad = true; }
  }
  renderNow(bad);
}

// ---------- แรงดันล่าสุด ----------
const NS = 'http://www.w3.org/2000/svg';
function el(name, attrs, text) {
  const e = document.createElementNS(NS, name);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text !== undefined) e.textContent = text;
  return e;
}
function html(name, cls, text) {
  const e = document.createElement(name);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function drawGauge(bar, dim) {
  const g = $('gauge'), cx = 160, cy = 160, R = 125, full = CFG.fullScaleBar;
  const pt = (b, r) => { const a = Math.PI * (1 - Math.min(Math.max(b / full, 0), 1)); return [cx + r * Math.cos(a), cy - r * Math.sin(a)]; };
  const arc = (a, b, r) => { const p = pt(a, r), q = pt(b, r); return `M${p[0]} ${p[1]}A${r} ${r} 0 0 1 ${q[0]} ${q[1]}`; };
  g.replaceChildren(el('path', { d: arc(0, full, R), fill: 'none', stroke: 'var(--track)', 'stroke-width': 20, 'stroke-linecap': 'round' }));
  if (bar !== null && bar > 0) g.append(el('path', { d: arc(0, bar, R), fill: 'none', stroke: dim ? 'var(--off)' : 'var(--series)', 'stroke-width': 20, 'stroke-linecap': 'round' }));
  for (const b of [CFG.lowBar, CFG.highBar]) {        // ขีดเกณฑ์ต่ำ/สูง
    const p = pt(b, R - 15), q = pt(b, R + 15);
    g.append(el('line', { x1: p[0], y1: p[1], x2: q[0], y2: q[1], stroke: 'var(--orange)', 'stroke-width': 3 }));
  }
  const u = UNITS[unit], tick = x => String(+(x * u.k).toFixed(unit === 'mpa' ? 1 : 0));
  g.append(el('text', { x: cx - R, y: cy + 27, 'text-anchor': 'middle', fill: 'var(--muted)', 'font-size': 14 }, tick(0)),
           el('text', { x: cx + R, y: cy + 27, 'text-anchor': 'middle', fill: 'var(--muted)', 'font-size': 14 }, tick(full)));
  g.setAttribute('aria-label', bar === null ? 'ไม่มีค่าแรงดัน' : `แรงดัน ${val(bar)} ${u.name} เส้นสีส้มคือเกณฑ์ต่ำและสูง`);
}

let live = null, lastBad = false;      // ค่าสดล่าสุดจาก MQTT
const LIVE_TIMEOUT = 10e3;            // ไม่มีค่าสดเกิน 10 วินาที กลับไปใช้ค่าจาก GitHub
const setText = (e, v) => { if (e.textContent !== v) e.textContent = v; };

function renderNow(bad = lastBad) {
  lastBad = bad;
  const isLive = !!live && Date.now() - live.at < LIVE_TIMEOUT;
  const r = isLive ? live : latest, end = r && !isLive ? r.t + STEP : 0;
  const ageMin = end ? Math.max(0, Math.round((Date.now() - end) / 60e3)) : 0;
  const stale = !!r && ageMin > CFG.staleMinutes, has = !!r && r.avg !== null;
  $('liveBadge').hidden = !isLive;
  $('nowValue').textContent = has ? val(r.avg) : '--';
  $('nowUnit').textContent = UNITS[unit].name;
  document.querySelector('.reading').classList.toggle('old', stale);
  drawGauge(has ? r.avg : null, stale);
  $('nowNote').textContent = isLive ? `ค่าสด ${iso(live.at).slice(11, 19)} น.` : r ? `ค่าเฉลี่ย ${CFG.intervalMin} นาที ถึง ${dateTime(end)}` : bad ? 'เชื่อมต่อ GitHub ไม่ได้' : 'ไม่มีข้อมูลในวันนี้และเมื่อวาน';

  let cls, icon, title, sub;
  if (!r) [cls, icon, title, sub] = bad ? ['none', '?', 'โหลดข้อมูลไม่สำเร็จ', 'ตรวจอินเทอร์เน็ต ระบบจะลองใหม่ให้เอง'] : ['none', '?', 'ยังไม่มีข้อมูลล่าสุด', 'เมื่อ ESP32 ส่งข้อมูลชุดแรก ค่าจะแสดงที่นี่'];
  else if (stale) [cls, icon, title, sub] = ['stale', '!', 'ขาดการติดต่อ', `ไม่มีข้อมูลใหม่มา ${ageMin >= 120 ? Math.floor(ageMin / 60) + ' ชั่วโมง' : ageMin + ' นาที'} ค่าที่แสดงเป็นค่าเดิม`];
  else {
    const s = STATUS[r.s]; [cls, icon, title] = [s.cls, s.icon, s.title];
    sub = r.s === 'FAULT' ? `อ่านไฟได้ ${r.v} V ตรวจสายและไฟเลี้ยงเซนเซอร์` : isLive ? 'รับค่าจากเครื่องวัดทุก 1 วินาที' : `ช่วงล่าสุด ${val(r.min)} ถึง ${val(r.max)} ${UNITS[unit].name}`;
  }
  const box = $('nowStatus');
  box.className = 'status ' + cls;
  setText(box.querySelector('i'), icon);
  setText(box.querySelector('b'), title);
  setText(box.querySelector('span'), sub);

  $('units').replaceChildren(...Object.keys(UNITS).filter(k => k !== unit).map(k => {
    const u = UNITS[k], d = html('div'), dd = html('dd', '', has ? (r.avg * u.k).toFixed(u.d) : '--');
    dd.append(html('small', '', u.name));
    d.append(html('dt', '', { bar: 'บาร์', mpa: 'เมกะปาสคาล', kg: 'กก./ตร.ซม.', psi: 'ปอนด์/ตร.นิ้ว', m: 'ความสูงน้ำ' }[k]), dd);
    return d;
  }));
}

// ---------- ค่าสด: ตัวรับ MQTT 3.1.1 ขนาดเล็กผ่าน WebSocket (รับอย่างเดียว QoS 0) ----------
function connectLive() {
  const enc = new TextEncoder(), dec = new TextDecoder();
  const str = s => { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
  const packet = (type, body) => new Uint8Array([type, body.length, ...body]);   // ทุกแพ็กเก็ตที่ส่งสั้นกว่า 128 ไบต์
  let buf = new Uint8Array(0), ping, seen = Date.now();
  const ws = new WebSocket(CFG.live.url, ['mqtt']);
  ws.binaryType = 'arraybuffer';

  ws.onopen = () => {
    const id = 'web-' + Math.random().toString(36).slice(2, 12);
    ws.send(packet(0x10, [...str('MQTT'), 4, 2, 0, 60, ...str(id)]));
    ping = setInterval(() => {
      if (Date.now() - seen > 75e3) ws.close();                 // เซิร์ฟเวอร์เงียบ ให้ต่อใหม่
      else if (ws.readyState === 1) ws.send(new Uint8Array([0xC0, 0]));
    }, 30e3);
  };
  ws.onmessage = e => {
    seen = Date.now();
    const add = new Uint8Array(e.data), all = new Uint8Array(buf.length + add.length);
    all.set(buf); all.set(add, buf.length); buf = all;
    for (;;) {                                                  // แพ็กเก็ตอาจมาไม่ครบหรือมาติดกัน
      let len = 0, i = 1, mul = 1, byte = 128;
      while (byte & 128) {
        if (i >= buf.length) return;
        if (i > 4) { ws.close(); return; }
        byte = buf[i++]; len += (byte & 127) * mul; mul *= 128;
      }
      if (len > 4096) { ws.close(); return; }
      if (buf.length < i + len) return;
      const head = buf[0], body = buf.subarray(i, i + len);
      buf = buf.slice(i + len);
      if (head >> 4 === 2) {
        if (body[1] !== 0) { ws.close(); return; }
        ws.send(packet(0x82, [0, 1, ...str(CFG.live.topic), 0]));
      } else if (head >> 4 === 3 && !(head & 1)) {              // ข้ามค่าที่เซิร์ฟเวอร์เก็บค้างไว้ (retained)
        const n = body[0] << 8 | body[1];
        if (dec.decode(body.subarray(2, 2 + n)) === CFG.live.topic) onLive(dec.decode(body.subarray(2 + n)));
      }
    }
  };
  ws.onclose = () => { clearInterval(ping); setTimeout(connectLive, 5000 + Math.random() * 5000); };
}
function onLive(text) {
  let m;
  try { m = JSON.parse(text); } catch { return; }
  if (!m || !Object.hasOwn(STATUS, m.s) || !Number.isFinite(m.v)) return;
  if (m.s === 'FAULT' ? m.bar !== null : !(Number.isFinite(m.bar) && m.bar >= 0 && m.bar <= CFG.fullScaleBar * 1.2)) return;
  live = { at: Date.now(), avg: m.bar, v: m.v, s: m.s };
  renderNow();
}

// ---------- สรุปค่า ----------
function summarize(list) {
  const s = { n: list.length, good: 0, sum: 0, min: null, max: null, LOW: 0, HIGH: 0, FAULT: 0, OK: 0 };
  for (const r of list) {
    s[r.s]++;
    if (r.avg === null) continue;
    s.good++; s.sum += r.avg;
    if (!s.min || r.min < s.min.min) s.min = r;
    if (!s.max || r.max > s.max.max) s.max = r;
  }
  s.avg = s.good ? s.sum / s.good : null;
  return s;
}

function renderRange() {
  const a = F.date.format(startOf(range.from)), b = F.date.format(startOf(range.to));
  $('rangeText').textContent = a === b ? a : `${a} ถึง ${b}`;
  const s = summarize(rows), u = UNITS[unit].name;
  const end = Math.min(startOf(range.to) + DAY, Math.floor(Date.now() / STEP) * STEP);
  const expect = rows.length ? Math.max(rows.length, Math.round((end - rows[0].t) / STEP)) : 0;
  const tile = (name, value, small, note, alt) => {
    const t = html('div', 'tile' + (alt ? ' alt' : '')), v = html('b', '', value);
    if (small) v.append(html('small', '', small));
    t.append(html('span', '', name), v, html('span', '', note));
    return t;
  };
  const hours = n => { const h = n * CFG.intervalMin / 60; return h >= 10 ? h.toFixed(0) : String(+h.toFixed(1)); };
  $('tiles').replaceChildren(
    tile('ค่าเฉลี่ย', s.good ? val(s.avg) : '--', u, 'ทั้งช่วงที่เลือก'),
    tile('ต่ำสุด', s.min ? val(s.min.min) : '--', u, s.min ? dateTime(s.min.t) : 'ไม่มีข้อมูล'),
    tile('สูงสุด', s.max ? val(s.max.max) : '--', u, s.max ? dateTime(s.max.t) : 'ไม่มีข้อมูล'),
    tile('นอกเกณฑ์', hours(s.LOW + s.HIGH), 'ชั่วโมง', `ต่ำ ${hours(s.LOW)} / สูง ${hours(s.HIGH)}`, true),
    tile('ความครบของข้อมูล', expect ? (Math.floor(s.good / expect * 1000) / 10).toFixed(1) : '--', '%', `${s.good.toLocaleString('th-TH')} จาก ${expect.toLocaleString('th-TH')} ช่วงเวลา`)
  );
  $('empty').hidden = rows.length > 0;
  $('chart').hidden = !rows.length;
  document.querySelector('.legend').hidden = !rows.length;
  if (!rows.length) {
    const e = $('empty'), msg = failed.length ? 'โหลดข้อมูลไม่สำเร็จ' : 'ไม่มีข้อมูลในช่วงเวลานี้';
    e.replaceChildren(html('b', '', msg));
    if (!failed.length && !DEMO) {
      e.append('ลองเลือกช่วงอื่น หรือ ');
      const link = html('a', '', 'ดูหน้าตัวอย่างด้วยข้อมูลจำลอง'); link.href = '?demo=1';
      e.append(link);
    }
  } else drawChart();
  renderTable();
  buttons();
}
function buttons() { $('dlRaw').disabled = $('dlStats').disabled = loading || !rows.length; }

// ---------- กราฟ ----------
const BIN_MIN = [5, 10, 15, 20, 30, 60, 120, 180, 360, 720, 1440];
let plot = null;
function drawChart() {
  const box = $('chart'), W = box.clientWidth, H = box.clientHeight;
  if (!W) return;
  const L = 48, R = 12, T = 16, B = 28, pw = W - L - R, ph = H - T - B, k = UNITS[unit].k;
  const t0 = startOf(range.from), t1 = startOf(range.to) + DAY;
  const size = (BIN_MIN.find(m => m >= CFG.intervalMin && (t1 - t0) / (m * 60e3) <= Math.max(120, pw / 2.5)) || 1440) * 60e3;

  const map = new Map();
  for (const r of rows) {
    const i = Math.floor((r.t - t0) / size);
    let b = map.get(i);
    if (!b) map.set(i, b = { i, t: t0 + i * size, n: 0, sum: 0, min: Infinity, max: -Infinity, fault: 0 });
    if (r.avg === null) { b.fault++; continue; }
    b.n++; b.sum += r.avg; b.min = Math.min(b.min, r.min); b.max = Math.max(b.max, r.max);
  }
  bins = [...map.values()].sort((a, b) => a.i - b.i);
  const good = bins.filter(b => b.n);
  const top = Math.max(CFG.lowBar * 1.5, ...good.map(b => b.max)) * k * 1.08;
  const raw = top / 5, mag = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 2.5, 5, 10].find(m => m * mag >= raw) * mag;
  const yMax = Math.ceil(top / st) * st;
  const x = t => L + (t - t0) / (t1 - t0) * pw, y = v => T + ph - v * k / yMax * ph, mid = b => x(b.t + size / 2);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' });

  const dec = Math.max(0, -Math.floor(Math.log10(st) + 1e-9)) + (st / 10 ** Math.floor(Math.log10(st) + 1e-9) === 2.5 ? 1 : 0);
  for (let v = 0; v <= yMax + st / 2; v += st) {
    const yy = T + ph - v / yMax * ph;
    svg.append(el('line', { x1: L, x2: W - R, y1: yy, y2: yy, stroke: 'var(--grid)' }),
               el('text', { x: L - 8, y: yy + 4, 'text-anchor': 'end' }, v.toFixed(dec)));
  }
  const days = Math.round((t1 - t0) / DAY), maxTicks = Math.max(3, Math.floor(pw / 85));
  const label = (t, s) => svg.append(el('text', { x: Math.min(x(t), W - R - 14), y: H - 8, 'text-anchor': t === t0 ? 'start' : 'middle' }, s));
  if (days <= 2) {
    const h = [1, 2, 3, 4, 6, 12, 24].find(h => days * 24 / h <= maxTicks) || 24;
    for (let t = t0; t < t1; t += h * 36e5) label(t, hm(t));
  } else if (days <= 92) {
    const n = Math.ceil(days / maxTicks);
    for (let t = t0; t < t1 - n * DAY * 0.4; t += n * DAY) label(t, F.dm.format(t));
  } else {
    const list = [];
    let [yy, mm] = range.from.split('-').map(Number);
    if (!range.from.endsWith('-01')) mm++;
    for (;; mm++) {
      const t = startOf(`${yy + Math.floor((mm - 1) / 12)}-${String((mm - 1) % 12 + 1).padStart(2, '0')}-01`);
      if (t >= t1) break;
      list.push(t);
    }
    const n = Math.ceil(list.length / maxTicks);
    list.forEach((t, i) => { if (i % n === 0) label(t, F.my.format(t)); });
  }

  // แบ่งเส้นเมื่อข้อมูลขาดหาย ไม่ลากเส้นข้าม
  const runs = [];
  for (const b of good) {
    const last = runs[runs.length - 1];
    if (last && last[last.length - 1].i === b.i - 1) last.push(b); else runs.push([b]);
  }
  for (const run of runs) if (run.length > 1) {
    svg.append(el('path', { d: 'M' + run.map(b => `${mid(b)} ${y(b.max)}`).join('L') + 'L' + [...run].reverse().map(b => `${mid(b)} ${y(b.min)}`).join('L') + 'Z', fill: 'var(--series)', opacity: 0.16 }));
  }
  for (const [v, name] of [[CFG.lowBar, 'เกณฑ์ต่ำ'], [CFG.highBar, 'เกณฑ์สูง']]) if (v * k <= yMax) {
    svg.append(el('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: 'var(--muted)', 'stroke-width': 1.5, 'stroke-dasharray': '6 4' }),
               el('text', { x: W - R, y: y(v) - 6, 'text-anchor': 'end' }, `${name} ${val(v)}`));
  }
  for (const run of runs) svg.append(run.length > 1
    ? el('path', { d: 'M' + run.map(b => `${mid(b)} ${y(b.sum / b.n)}`).join('L'), fill: 'none', stroke: 'var(--series)', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' })
    : el('circle', { cx: mid(run[0]), cy: y(run[0].sum / run[0].n), r: 4, fill: 'var(--series)' }));

  const cross = el('g', { visibility: 'hidden' });
  const cl = el('line', { y1: T, y2: T + ph, stroke: 'var(--muted)' }), dot = el('circle', { r: 5, fill: 'var(--series)', stroke: 'var(--card)', 'stroke-width': 2 });
  cross.append(cl, dot); svg.append(cross);
  const tip = html('div', 'tip'); tip.hidden = true;
  box.replaceChildren(svg, tip);
  const m = size / 60e3;
  $('binText').textContent = `1 จุด = ${m < 60 ? m + ' นาที' : m < 1440 ? m / 60 + ' ชั่วโมง' : '1 วัน'} (${UNITS[unit].name})`;
  plot = { cross, cl, dot, tip, mid, y, W, size, at: -1 };
}

function showAt(i) {
  if (!plot || !bins.length) return;
  i = Math.max(0, Math.min(bins.length - 1, i)); plot.at = i;
  const b = bins[i], xx = plot.mid(b), ok = b.n > 0, u = UNITS[unit].name;
  plot.cross.setAttribute('visibility', 'visible');
  plot.cl.setAttribute('x1', xx); plot.cl.setAttribute('x2', xx);
  plot.dot.setAttribute('visibility', ok ? 'inherit' : 'hidden');
  if (ok) { plot.dot.setAttribute('cx', xx); plot.dot.setAttribute('cy', plot.y(b.sum / b.n)); }
  const when = plot.size >= DAY ? F.date.format(b.t) : `${F.date.format(b.t)} ${hm(b.t)}-${hm(b.t + plot.size)} น.`;
  plot.tip.replaceChildren(html('div', 'muted', when));
  if (ok) plot.tip.append(html('b', '', `${val(b.sum / b.n)} ${u}`), html('div', '', `ต่ำสุด ${val(b.min)} / สูงสุด ${val(b.max)}`));
  if (b.fault) plot.tip.append(html('div', '', `เซนเซอร์ผิดปกติ ${b.fault * CFG.intervalMin} นาที`));
  plot.tip.hidden = false;
  const w = plot.tip.offsetWidth;
  plot.tip.style.left = (xx + 14 + w > plot.W ? Math.max(0, xx - w - 14) : xx + 14) + 'px';
  plot.tip.style.top = '18px';
}
function hideTip() { if (plot) { plot.cross.setAttribute('visibility', 'hidden'); plot.tip.hidden = true; } }
$('chart').addEventListener('pointermove', e => {
  if (!plot || !bins.length) return;
  const px = e.clientX - $('chart').getBoundingClientRect().left;
  let lo = 0, hi = bins.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (plot.mid(bins[m]) < px) lo = m + 1; else hi = m; }
  if (lo > 0 && px - plot.mid(bins[lo - 1]) < plot.mid(bins[lo]) - px) lo--;
  showAt(lo);
});
$('chart').addEventListener('pointerleave', hideTip);
$('chart').addEventListener('blur', hideTip);
$('chart').addEventListener('focus', () => { if ($('chart').matches(':focus-visible')) showAt(bins.length - 1); });
$('chart').addEventListener('keydown', e => {
  const step = { ArrowLeft: -1, ArrowRight: 1, PageUp: -12, PageDown: 12 }[e.key];
  if (step) { e.preventDefault(); showAt(plot.at + step); }
});

// ---------- ตารางสถิติ ----------
const GROUPS = {
  hour:  { name: 'ชั่วโมง', key: t => iso(t).slice(0, 13), label: t => `${F.date.format(t)} ${hm(t).slice(0, 2)}:00 น.` },
  day:   { name: 'วันที่',  key: t => iso(t).slice(0, 10), label: t => F.date.format(t) },
  month: { name: 'เดือน',   key: t => iso(t).slice(0, 7),  label: t => F.month.format(t) },
  year:  { name: 'ปี',      key: t => iso(t).slice(0, 4),  label: t => `พ.ศ. ${+iso(t).slice(0, 4) + 543}` }
};
function grouped() {
  const g = GROUPS[group], map = new Map();
  for (const r of rows) { const k = g.key(r.t); if (!map.has(k)) map.set(k, []); map.get(k).push(r); }
  return [...map].reverse().map(([key, list]) => ({ key, t: list[0].t, ...summarize(list) }));
}
function renderTable() {
  const g = GROUPS[group], u = UNITS[unit].name, list = grouped(), mins = n => (n * CFG.intervalMin).toLocaleString('th-TH');
  $('thead').replaceChildren(...[g.name, `เฉลี่ย (${u})`, `ต่ำสุด (${u})`, `สูงสุด (${u})`, 'แรงดันต่ำ (นาที)', 'แรงดันสูง (นาที)', 'เซนเซอร์ผิดปกติ (นาที)', 'จำนวนข้อมูล'].map(h => { const th = html('th', '', h); th.scope = 'col'; return th; }));
  const when = r => group === 'hour' ? hm(r.t) : group === 'day' ? hm(r.t) + ' น.' : `${F.dm.format(r.t)} ${hm(r.t)} น.`;
  const cell = (v, r) => { const td = html('td', '', v); if (r) td.append(html('small', '', when(r))); return td; };
  const count = n => html('td', n ? 'flag' : 'muted', n ? mins(n) : '0');
  $('tbody').replaceChildren(...list.slice(0, shown).map(s => {
    const tr = html('tr');
    tr.append(html('td', '', g.label(s.t)), html('td', '', s.good ? val(s.avg) : '--'), cell(s.min ? val(s.min.min) : '--', s.min), cell(s.max ? val(s.max.max) : '--', s.max),
              count(s.LOW), count(s.HIGH), count(s.FAULT), html('td', '', s.n.toLocaleString('th-TH')));
    return tr;
  }));
  if (!list.length) { const tr = html('tr'), td = html('td', 'muted', 'ไม่มีข้อมูลในช่วงเวลานี้'); td.colSpan = 8; tr.append(td); $('tbody').append(tr); }
  $('more').hidden = list.length <= shown;
  $('more').textContent = `แสดงเพิ่ม (เหลืออีก ${(list.length - shown).toLocaleString('th-TH')} แถว)`;
}

// ---------- ดาวน์โหลด CSV ----------
function save(name, lines) {
  const blob = new Blob(['\ufeff' + lines.map(l => l.join(',')).join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });  // BOM ให้ Excel อ่านภาษาไทยได้
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${DEMO ? 'DEMO_' : ''}${name}_${range.from}_${range.to}${failed.length ? '_ไม่ครบ' : ''}.csv`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const num = bar => bar === null ? '' : (bar * UNITS[unit].k).toFixed(UNITS[unit].d + 1);
$('dlRaw').addEventListener('click', () => {
  const u = UNITS[unit].name;
  save('PWA16517_pressure', [['วันที่ (ค.ศ.)', 'เวลา', 'ปี พ.ศ.', `เฉลี่ย (${u})`, `ต่ำสุด (${u})`, `สูงสุด (${u})`, 'ไฟเซนเซอร์ (V)', 'สัญญาณ WiFi (dBm)', 'สถานะ'],
    ...rows.map(r => { const s = iso(r.t); return [s.slice(0, 10), s.slice(11, 19), +s.slice(0, 4) + 543, num(r.avg), num(r.min), num(r.max), r.v ?? '', r.rssi ?? '', STATUS[r.s].name]; })]);
});
$('dlStats').addEventListener('click', () => {
  const u = UNITS[unit].name, at = r => r ? `${iso(r.t).slice(0, 10)} ${hm(r.t)}` : '';
  save('PWA16517_stats_' + group, [[`${GROUPS[group].name} (ค.ศ.)`, `เฉลี่ย (${u})`, `ต่ำสุด (${u})`, 'เวลาที่ต่ำสุด', `สูงสุด (${u})`, 'เวลาที่สูงสุด', 'แรงดันต่ำ (นาที)', 'แรงดันสูง (นาที)', 'เซนเซอร์ผิดปกติ (นาที)', 'จำนวนข้อมูล'],
    ...grouped().reverse().map(s => [group === 'hour' ? s.key.replace('T', ' ') + ':00' : s.key, num(s.avg), num(s.min && s.min.min), at(s.min), num(s.max && s.max.max), at(s.max),
      s.LOW * CFG.intervalMin, s.HIGH * CFG.intervalMin, s.FAULT * CFG.intervalMin, s.n])]);
});

// ---------- ปุ่มควบคุม ----------
const press = (box, attr, v) => document.querySelectorAll(`${box} [data-${attr}]`).forEach(b => b.setAttribute('aria-pressed', b.dataset[attr] === v));
function setGroup(g) { group = g; shown = 100; press('#group', 'g', g); }
function rangeOf(key) {
  const t = today(), start = DEMO ? addDays(t, -400) : CFG.startDate;
  let from = { today: t, 7: addDays(t, -6), 30: addDays(t, -29), month: t.slice(0, 8) + '01', year: t.slice(0, 5) + '01-01', all: start }[key];
  if ((key === 'year' || key === 'all') && from < start) from = start;   // ไม่ต้องโหลดวันก่อนติดตั้ง
  return { key, from: from > t ? t : from, to: t };
}
function setRange(r) {
  range = r;
  press('#presets', 'r', r.key);
  $('from').value = r.from; $('to').value = r.to;
  const n = Math.round((startOf(r.to) - startOf(r.from)) / DAY) + 1;
  setGroup(n <= 2 ? 'hour' : n <= 92 ? 'day' : 'month');
  load();
}
$('presets').addEventListener('click', e => { const k = e.target.dataset.r; if (k) setRange(rangeOf(k)); });
$('custom').addEventListener('submit', e => {
  e.preventDefault();
  let a = $('from').value, b = $('to').value;
  if (a > b) [a, b] = [b, a];
  if (b > today()) b = today();
  if (a > b) a = b;
  setRange({ key: 'custom', from: a, to: b });
});
$('group').addEventListener('click', e => { const g = e.target.dataset.g; if (g) { setGroup(g); renderTable(); } });
$('more').addEventListener('click', () => { shown += 300; renderTable(); });
$('retry').addEventListener('click', load);
$('unit').value = unit;
$('unit').addEventListener('change', e => { unit = e.target.value; store.set('unit', unit); renderNow(); if (!loading) renderRange(); });

function setLook() {
  const size = store.get('size') || '1', c = store.get('contrast') || '';
  document.documentElement.style.setProperty('--fs', size);
  if (c) document.documentElement.dataset.contrast = c; else delete document.documentElement.dataset.contrast;
  press('.tools', 'size', size); press('.tools', 'contrast', c);
}
document.querySelector('.tools').addEventListener('click', e => {
  const d = e.target.dataset;
  if (d.size) store.set('size', d.size); else if (d.contrast !== undefined) store.set('contrast', d.contrast); else return;
  setLook(); if (rows.length) drawChart();
});

const tick = () => { $('clock').textContent = `${F.clock.format(Date.now())} ${iso(Date.now()).slice(11, 19)} น.`; };
let timer; addEventListener('resize', () => { clearTimeout(timer); timer = setTimeout(() => { if (rows.length) drawChart(); }, 120); });

$('station').textContent = CFG.stationName;
$('repoLink').href = `https://github.com/${CFG.owner}/${CFG.repo}`;
$('demoBar').hidden = !DEMO;
setLook(); tick(); setInterval(tick, 1000);
loadLatest(); setRange(rangeOf('today'));

// รีเฟรชเฉพาะตอนที่เปิดหน้านี้อยู่ เพื่อประหยัดโควตา GitHub
let last = Date.now();
async function refresh() {
  if (document.hidden || loading || Date.now() - last < CFG.refreshSeconds * 1000) return;
  last = Date.now();
  if (range.key !== 'custom' && range.to !== today()) { loadLatest(); setRange(rangeOf(range.key)); return; }  // ข้ามวัน
  await loadLatest();
  if (range.to === today() && !loading) load();
}
setInterval(refresh, 10e3);
if (CFG.live && !DEMO) {
  connectLive();
  setInterval(() => { if (live && Date.now() - live.at >= LIVE_TIMEOUT) { live = null; renderNow(); } }, 2000);
}
document.addEventListener('visibilitychange', refresh);
})();
