import {
  collection,
  addDoc,
  setDoc,
  getDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  doc,
  query,
  where,
  onSnapshot
} from 'firebase/firestore';
import {
  db,
  auth,
  onAuthStateChanged,
  signOut,
  signInSeller,
  authFetch,
  handleFirestoreError,
  OperationType
} from './firebase.js';
import {
  RECIPES,
  QC_SAFE_TAGS,
  QC_REJECT_TAGS,
  DEFAULT_CONSUMABLES,
  BOTTLE_LITRES,
  recipeOf,
  fmtQty,
  calcDayNum,
  evaluateRelays,
  tdsBatchStatusInfo,
  phTargetInfo,
  calculateDilution,
  calculateDilutionWater,
  getFarmerTdsNotification,
  batchAudioScript,
  answerSellerQuestion
} from './domain.js';

const urlParams = new URLSearchParams(window.location.search);
const publicBatchParam = urlParams.get('batch');

const state = {
  user: null,
  authReady: false,
  authWarning: '',
  tab: 'overview',
  adminMode: false,
  scaleSid: 'SAMPLE_01',
  scaleL: 100,
  customL: 25,
  toast: null,
  procurement: [],
  consumables: [],
  drums: [],
  dailyTasks: [],
  readings: [],
  batchStates: {},
  bottlingRuns: [],
  disposals: [],
  orders: [],
  labAssays: [],
  blynkCfg: { server: 'blr1.blynk.cloud', phPin: 'V0', tdsPin: 'V1', relayPin: '', sampleId: 'SAMPLE_01', deviceId: 'BLYNK-ESP32', hasToken: false },
  blynkMsg: '',
  tdsTestVal: '',
  tdsTestSid: 'SAMPLE_01',
  tdsNotifLang: 'en-IN',
  dilVolL: 100,
  dilWaterTds: 0,
  alertsOpen: true,
  aiOpen: false,
  aiLang: 'en-IN',
  aiMessages: [
    { role: 'assistant', text: 'Hello! I am your Banana2Bio Seller Assistant. Ask about submerged aqueous fermentation, jaggery, wood ash, Kahm yeast vs mold, NPK honesty, Batch M1–3..M9–10, QC locks, or Blynk ESP32.' }
  ],
  listening: false,
  qrSelectedSid: 'SAMPLE_01',
  confirmKey: '',
  farmerBatch: null,
  farmerError: '',
  farmerLang: 'en-IN',
  farmerCrop: 'Banana',
  farmerSoil: 'Neutral (pH 6.0–7.5)',
  farmerMode: 'Foliar Spray',
  farmerTankL: 15
};

let unsubs = [];
let toastTimer = null;
let rec = null;
let silenceTimer = null;
let committedSpeech = '';

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}
function nowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
function tdsStatusInfo(tds, sampleId = 'SAMPLE_01') {
  return tdsBatchStatusInfo(tds, sampleId);
}
function tdsBadge(tds, sampleId = 'SAMPLE_01') {
  const info = tdsBatchStatusInfo(tds, sampleId);
  return `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap ${info.cls}">${info.label}</span>`;
}
function phBadge(ph, sampleId = 'SAMPLE_01') {
  const info = phTargetInfo(ph, sampleId);
  return `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap ${info.cls}">${info.label}</span>`;
}
function tdsMeterBar(tds, sampleId = 'SAMPLE_01') {
  const info = tdsBatchStatusInfo(tds, sampleId);
  const minPct = Math.max(0, Math.min(100, (info.min / 3000) * 100));
  const widthPct = Math.max(2, Math.min(100 - minPct, ((info.max - info.min) / 3000) * 100));
  const valTxt = tds === null || tds === undefined || tds === '' ? '—' : `${Number(tds)} ppm`;
  return `<div class="space-y-1">
    <div class="relative h-2.5 rounded-full bg-[#EDF4EB] overflow-hidden border border-[#DCE8D8]">
      <div class="absolute top-0 bottom-0 bg-emerald-200/80" style="left:${minPct.toFixed(1)}%;width:${widthPct.toFixed(1)}%" title="Target ${info.min}–${info.max} ppm"></div>
      <div class="relative h-full ${info.barCls} rounded-full transition-all opacity-90" style="width:${info.pct}%"></div>
      <div class="absolute top-0 bottom-0 w-0.5 bg-red-700" style="left:83.3%" title="2500 ppm safety limit"></div>
    </div>
    <div class="flex justify-between text-[10px] text-[#5B7562] tabular-nums">
      <span>0</span><span class="text-emerald-800 font-semibold">Target ${info.min}–${info.max}</span><span>2500 limit</span><span>${valTxt}</span>
    </div>
  </div>`;
}
function renderSemiGauge({ value, min, max, targetMin, targetMax, dangerZones = [], unit = '', title = '', accent = '#15803D', targetLabel = '' }) {
  const cx = 90;
  const cy = 86;
  const r = 64;
  const pt = (val) => {
    const t = Math.max(0, Math.min(1, (val - min) / (max - min)));
    const a = Math.PI * (1 - t);
    return [cx + r * Math.cos(a), cy - r * Math.sin(a)];
  };
  const arcD = (v1, v2) => {
    const lo = Math.max(min, Math.min(max, v1));
    const hi = Math.max(min, Math.min(max, v2));
    if (hi <= lo) return '';
    const [x1, y1] = pt(lo);
    const [x2, y2] = pt(hi);
    return `M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  };
  const hasVal = value !== null && value !== undefined && value !== '' && !Number.isNaN(Number(value));
  const numVal = hasVal ? Number(value) : null;
  const needleLen = r - 12;
  let needleSvg = '';
  if (hasVal) {
    const t = Math.max(0, Math.min(1, (numVal - min) / (max - min)));
    const a = Math.PI * (1 - t);
    const nx = cx + needleLen * Math.cos(a);
    const ny = cy - needleLen * Math.sin(a);
    needleSvg = `<line x1="${cx}" y1="${cy}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" stroke="#123524" stroke-width="2.5" stroke-linecap="round" />`;
  }
  const activeArc = hasVal ? `<path d="${arcD(min, numVal)}" fill="none" stroke="${accent}" stroke-width="11" stroke-linecap="round" />` : '';
  const dangerSvg = dangerZones.map(([a, b]) => `<path d="${arcD(a, b)}" fill="none" stroke="#EF4444" stroke-width="14" stroke-opacity="0.28" />`).join('');
  const dispVal = hasVal ? (Number.isInteger(numVal) ? String(numVal) : numVal.toFixed(1)) : '—';

  return `<div class="rounded-xl bg-white border border-[#E2ECE0] p-2 flex flex-col items-center">
    <div class="text-[11px] font-bold text-[#334E3A] tracking-wide">${esc(title)}</div>
    <svg viewBox="0 0 180 104" class="w-full max-w-[175px] h-auto" role="img" aria-label="${esc(title)} gauge: ${esc(dispVal)} ${esc(unit)}">
      <path d="${arcD(min, max)}" fill="none" stroke="#E7EFE4" stroke-width="14" stroke-linecap="round" />
      ${dangerSvg}
      <path d="${arcD(targetMin, targetMax)}" fill="none" stroke="#16A34A" stroke-width="14" stroke-opacity="0.32" />
      ${activeArc}
      ${needleSvg}
      <circle cx="${cx}" cy="${cy}" r="4.5" fill="${hasVal ? '#123524' : '#94A396'}" />
      <text x="${cx}" y="${cy - 18}" text-anchor="middle" fill="#123524" font-size="22" font-weight="800" font-variant-numeric="tabular-nums">${esc(dispVal)}</text>
      <text x="${cx}" y="${cy - 5}" text-anchor="middle" fill="#5B7562" font-size="10" font-weight="700">${esc(unit)}</text>
      <text x="20" y="101" text-anchor="middle" fill="#5B7562" font-size="9" font-weight="600">${min}</text>
      <text x="${cx}" y="101" text-anchor="middle" fill="#15803D" font-size="9" font-weight="700">${esc(targetLabel)}</text>
      <text x="160" y="101" text-anchor="middle" fill="#5B7562" font-size="9" font-weight="600">${max}</text>
    </svg>
  </div>`;
}
function tdsGauge(tds, sampleId = 'SAMPLE_01') {
  const info = tdsBatchStatusInfo(tds, sampleId);
  const accentMap = { ok: '#16A34A', below: '#0284C7', above: '#D97706', critical: '#DC2626', none: '#94A3B8' };
  return renderSemiGauge({
    value: tds,
    min: 0,
    max: 3000,
    targetMin: info.min,
    targetMax: info.max,
    dangerZones: [[2500, 3000]],
    unit: 'ppm',
    title: 'TDS Level',
    accent: accentMap[info.key] || '#16A34A',
    targetLabel: `Target ${info.min}–${info.max}`
  });
}
function phGauge(ph, sampleId = 'SAMPLE_01') {
  const r = recipeOf(sampleId);
  const info = phTargetInfo(ph, sampleId);
  const accentMap = { ok: '#16A34A', below: '#0284C7', above: '#D97706', critical: '#DC2626', none: '#94A3B8' };
  return renderSemiGauge({
    value: ph,
    min: 0,
    max: 14,
    targetMin: r.phMin,
    targetMax: r.phMax,
    dangerZones: [[0, 3.8], [8.0, 14]],
    unit: 'pH',
    title: 'pH Level',
    accent: accentMap[info.key] || '#16A34A',
    targetLabel: `Target ${r.phMin}–${r.phMax}`
  });
}
function drumDilutionParams(sampleId) {
  const active = state.drums.find((d) => d.sampleId === sampleId && (d.status === 'FERMENTING' || d.status === 'READY_TO_STRAIN'));
  if (active) {
    return {
      volumeL: Number(active.volumeL) || 100,
      waterTds: Number(active.baselineWaterTds) || 0,
      fromDrum: active.drumId || ''
    };
  }
  return { volumeL: Number(state.dilVolL) || 100, waterTds: Math.max(0, Number(state.dilWaterTds) || 0), fromDrum: '' };
}
function renderDilutionBox(sampleId, tdsVal, volumeL, waterTds, fromDrum = '') {
  const d = calculateDilutionWater(sampleId, tdsVal, volumeL, waterTds);
  const srcNote = fromDrum ? ` (from ${esc(fromDrum)})` : '';
  if (d.status === 'none' || d.status === 'invalid') return '';
  if (d.status === 'on_target') {
    return `<div class="rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 text-[11px] text-emerald-900 font-semibold">💧 No water needed — already inside target <b>${d.targetMin}–${d.targetMax} ppm</b>.</div>`;
  }
  if (d.status === 'below') {
    return `<div class="rounded-lg bg-sky-50 border border-sky-200 px-2.5 py-1.5 text-[11px] text-sky-900 font-semibold">💧 Do not add water — already below target <b>${d.targetMin}–${d.targetMax} ppm</b>.</div>`;
  }
  if (d.status === 'water_too_high') {
    return `<div class="rounded-lg bg-red-50 border border-red-200 px-2.5 py-1.5 text-[11px] text-red-900 font-semibold">⚠️ Water TDS (${d.waterTds} ppm) is ≥ target max (${d.targetMax} ppm) — use cleaner/lower-TDS water (e.g. RO or rainwater).</div>`;
  }
  const rangeStr = d.addMaxL !== null ? `${d.addMinL}–${d.addMaxL} L` : `at least ${d.addMinL} L`;
  return `<div class="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-2 text-[11px] text-amber-950 space-y-0.5">
    <div class="font-extrabold">💧 Add ${rangeStr} of clean water (${d.waterTds} ppm) to ${d.volumeL} L${srcNote}</div>
    ${d.addMidL !== null ? `<div>Best midpoint target: <b>+${d.addMidL} L</b> → hits ~<b>${d.targetMid} ppm</b> (total batch <b>${d.finalMidL} L</b>). Add gradually, stir &amp; re-check TDS.</div>` : `<div>Minimum to enter target range: <b>+${d.addMinL} L</b>. Add gradually, stir &amp; re-check TDS.</div>`}
  </div>`;
}
function renderNotifCard(sampleId, tdsVal, phVal = null, lang = 'en-IN', showActions = true, volumeL = 100, waterTds = 0) {
  const n = getFarmerTdsNotification(sampleId, tdsVal, phVal, lang, volumeL, waterTds);
  const waHref = `https://wa.me/?text=${encodeURIComponent(n.shareText)}`;
  return `<div class="rounded-xl border p-3 text-xs space-y-1.5 ${n.cls}">
    <div class="font-extrabold">${esc(n.title)}</div>
    <p>${esc(n.msgCore)} <b>${esc(n.action)}</b></p>
    <p class="opacity-90">${esc(n.tip)}${n.phWarn ? ' ' + esc(n.phWarn) : ''}</p>
    <div class="text-[11px] opacity-75">${esc(n.honesty)}</div>
    ${showActions ? `<div class="flex flex-wrap gap-2 pt-1">
      <button type="button" data-copy-msg="${esc(n.shareText)}" class="px-2.5 py-1 rounded-lg bg-white border border-current/25 text-[11px] font-bold hover:opacity-85">📋 ${lang === 'te-IN' ? 'కాపీ' : 'Copy Message'}</button>
      <a href="${waHref}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 rounded-lg bg-emerald-700 text-white text-[11px] font-bold hover:bg-emerald-800">📲 ${lang === 'te-IN' ? 'WhatsApp లో పంపండి' : 'Send on WhatsApp'}</a>
    </div>` : ''}
  </div>`;
}
function addDaysISO(baseIso, days) {
  const d = new Date(`${String(baseIso || todayISO()).slice(0, 10)}T00:00:00`);
  d.setDate(d.getDate() + Number(days || 0));
  return d.toISOString().slice(0, 10);
}
function showToast(msg, type = 'ok') {
  state.toast = { msg, type };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { state.toast = null; render(); }, 4500);
  render();
}
function showAuthFallback(err) {
  const code = err?.code || '';
  if (
    window.self !== window.top ||
    ['auth/popup-blocked', 'auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/unauthorized-domain'].includes(code)
  ) {
    state.authWarning = 'popup';
  } else {
    showToast(err?.message || 'Sign-in failed.', 'err');
  }
  render();
}
async function ensureSignedIn() {
  if (state.user) return state.user;
  try {
    const u = await signInSeller();
    state.authWarning = '';
    return u;
  } catch (err) {
    showAuthFallback(err);
    throw err;
  }
}

function clearListeners() {
  unsubs.forEach((fn) => { try { fn(); } catch {} });
  unsubs = [];
}

function attachListeners(user) {
  clearListeners();
  const bind = (colName, assign) => {
    const q = query(collection(db, colName), where('ownerId', '==', user.uid));
    const u = onSnapshot(
      q,
      (snap) => {
        const arr = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        assign(arr);
        render();
      },
      (err) => {
        console.error(err);
        handleFirestoreError(err, OperationType.LIST, colName);
      }
    );
    unsubs.push(u);
  };
  bind('procurement', (a) => { state.procurement = a.sort((x, y) => String(y.date).localeCompare(String(x.date))); });
  bind('consumables', (a) => { state.consumables = a.sort((x, y) => String(x.itemName).localeCompare(String(y.itemName))); });
  bind('drums', (a) => { state.drums = a.sort((x, y) => String(y.startDate).localeCompare(String(x.startDate))); });
  bind('dailyTasks', (a) => { state.dailyTasks = a.sort((x, y) => String(y.taskDate).localeCompare(String(x.taskDate))); });
  bind('readings', (a) => { state.readings = a.sort((x, y) => String(y.recordedAt).localeCompare(String(x.recordedAt))); });
  bind('batchStates', (a) => {
    const map = {};
    a.forEach((x) => { map[x.sampleId] = x; });
    state.batchStates = map;
  });
  bind('bottlingRuns', (a) => { state.bottlingRuns = a.sort((x, y) => String(y.bottlingDate).localeCompare(String(x.bottlingDate))); });
  bind('disposals', (a) => { state.disposals = a.sort((x, y) => String(y.disposalDate).localeCompare(String(x.disposalDate))); });
  bind('orders', (a) => { state.orders = a.sort((x, y) => String(y.orderDate).localeCompare(String(x.orderDate))); });
  bind('labAssays', (a) => { state.labAssays = a.sort((x, y) => String(y.createdAt || '').localeCompare(String(x.createdAt || ''))); });

  loadBlynkConfig();
}

async function loadBlynkConfig() {
  if (!state.user) return;
  try {
    const cfg = await authFetch('/api/blynk/config', { method: 'GET' });
    state.blynkCfg = cfg;
    render();
  } catch (err) {
    console.warn('Blynk config fetch:', err.message);
  }
}

function downloadCsv(filename, rows) {
  if (!rows.length) return showToast('Nothing to export yet.', 'err');
  const cols = Object.keys(rows[0]).filter((k) => k !== 'ownerId');
  const csv = [cols.join(',')].concat(
    rows.map((r) => cols.map((c) => `"${String(r[c] ?? '').replace(/"/g, '""')}"`).join(','))
  ).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
}

function calcInventory() {
  const sizes = [['500 mL', 'b500', 0.5], ['1 L', 'b1', 1.0], ['5 L', 'b5', 5.0]];
  const rows = [];
  for (const r of RECIPES) {
    for (const [label, key, lEach] of sizes) {
      const made = state.bottlingRuns.filter((b) => b.sampleId === r.id).reduce((a, b) => a + (Number(b[key]) || 0), 0);
      const sold = state.orders.filter((o) => o.sampleId === r.id && o.bottleSize === label).reduce((a, o) => a + (Number(o.quantity) || 0), 0);
      const inStock = Math.max(0, made - sold);
      rows.push({ sampleId: r.id, short: r.short, size: label, made, sold, inStock, stockL: inStock * lEach });
    }
  }
  return rows;
}

function getStockMapConsumables() {
  const m = {};
  DEFAULT_CONSUMABLES.forEach((c) => { m[c.itemName] = { ...c }; });
  state.consumables.forEach((c) => { m[c.itemName] = { ...c }; });
  return Object.values(m);
}

function calcKpis() {
  const procCost = state.procurement.reduce((a, r) => a + (Number(r.costInr) || 0), 0);
  const runCost = state.bottlingRuns.reduce((a, r) => a + (Number(r.costInr) || 0), 0);
  const spent = procCost > 0 ? procCost : runCost;
  const loss = state.disposals.reduce((a, r) => a + (Number(r.costLossInr) || 0), 0);
  const rev = state.orders.reduce((a, r) => a + (Number(r.totalInr) || 0), 0);
  const pending = state.orders.filter((o) => o.paymentStatus === 'Pending').reduce((a, r) => a + (Number(r.totalInr) || 0), 0);
  const bottledL = state.bottlingRuns.reduce((a, r) => a + (Number(r.strainedL) || 0), 0);
  const soldL = state.orders.reduce((a, r) => a + (Number(r.litres) || 0), 0);
  const profit = rev - spent - loss;
  const activeDrums = state.drums.filter((d) => d.status === 'FERMENTING' || d.status === 'READY_TO_STRAIN');
  const doneToday = new Set(state.dailyTasks.filter((t) => t.taskDate === todayISO()).map((t) => t.drumId));
  const tasksDue = activeDrums.filter((d) => d.status === 'FERMENTING' && !doneToday.has(d.drumId)).length;
  const rejectedCnt = Object.values(state.batchStates).filter((b) => b.qcStatus === 'REJECTED').length;
  const consList = getStockMapConsumables();
  const lowItems = consList.filter((c) => Number(c.quantity) <= Number(c.lowThreshold));
  const inv = calcInventory();
  const bottlesStock = inv.reduce((a, r) => a + r.inStock, 0);
  const litresStock = inv.reduce((a, r) => a + r.stockL, 0);
  const soon = addDaysISO(todayISO(), 15);
  const aging = state.bottlingRuns.filter((b) => b.bestBeforeDate && b.bestBeforeDate <= soon).length;
  const liveEsp = state.readings.filter((r) => r.source === 'ESP32').length;
  return {
    spent, loss, rev, pending, profit, bottledL, soldL,
    costPerL: bottledL > 0 ? spent / bottledL : null,
    marginPerL: soldL > 0 ? profit / soldL : null,
    activeDrums: activeDrums.length,
    tasksDue,
    rejectedCnt,
    lowItems,
    bottlesStock,
    litresStock,
    aging,
    liveEsp
  };
}

function speakText(text, lang) {
  if (!('speechSynthesis' in window)) return showToast('Audio playback not supported in this browser.', 'err');
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang || 'en-IN';
  const voices = window.speechSynthesis.getVoices();
  const match = voices.find((v) => v.lang.toLowerCase().startsWith(u.lang.toLowerCase().slice(0, 2)));
  if (match) u.voice = match;
  u.rate = 0.96;
  window.speechSynthesis.speak(u);
}

function kpiCard(title, val, sub, borderCls = 'border-t-emerald-700') {
  return `<div class="rounded-2xl bg-white border border-[#DCE8D8] border-t-4 ${borderCls} p-4 shadow-sm">
    <div class="text-xs font-semibold text-[#4F6B57]">${title}</div>
    <div class="text-2xl font-extrabold text-[#123524] mt-1 tabular-nums">${val}</div>
    <div class="text-xs text-[#5B7562] mt-0.5">${sub}</div>
  </div>`;
}

// ============================================================
// PUBLIC ZERO-INSTALL FARMER QR SCAN & DILUTION VIEW (?batch=)
// ============================================================
async function initFarmerView(batchId) {
  try {
    const owner = urlParams.get('owner') || '';
    const qs = owner ? `?owner=${encodeURIComponent(owner)}` : '';
    const resp = await fetch(`/api/public/batch/${encodeURIComponent(batchId)}${qs}`);
    const data = await resp.json();
    if (!resp.ok) {
      state.farmerError = data.error || 'Batch verification unavailable.';
    } else {
      state.farmerBatch = data;
    }
  } catch {
    state.farmerError = 'Could not reach batch verification service.';
  }
  render();
}

function renderFarmerView() {
  const b = state.farmerBatch;
  const r = b ? recipeOf(b.sampleId) : RECIPES[0];
  const calc = calculateDilution(r.id, state.farmerCrop, state.farmerSoil, state.farmerTankL, state.farmerMode, b?.latestTds);
  const script = batchAudioScript(r.id, state.farmerLang);
  const isTe = state.farmerLang === 'te-IN';

  return `<div class="min-h-screen bg-[#F4F8F2] p-4 max-w-xl mx-auto space-y-4">
    <div class="rounded-2xl p-5 text-white shadow-md" style="background:linear-gradient(135deg,#123D24,#2E7D32);">
      <div class="flex justify-between items-start gap-2">
        <div>
          <div class="text-xs uppercase tracking-wider font-bold opacity-85">Banana2Bio Verified Batch</div>
          <h1 class="text-xl font-extrabold mt-0.5">${isTe ? 'రైతు బ్యాచ్ ధృవీకరణ' : 'Farmer Verification View'}</h1>
          <div class="text-xs opacity-90 mt-1">Batch ID: <b>${esc(publicBatchParam)}</b></div>
        </div>
        <select id="farmerLangSel" class="text-xs font-bold rounded-lg px-2 py-1 text-[#123524] bg-white">
          <option value="en-IN" ${state.farmerLang === 'en-IN' ? 'selected' : ''}>English</option>
          <option value="te-IN" ${state.farmerLang === 'te-IN' ? 'selected' : ''}>తెలుగు</option>
        </select>
      </div>
    </div>

    ${state.farmerError ? `<div class="rounded-2xl bg-red-50 border border-red-200 p-4 text-sm text-red-800 font-semibold">${esc(state.farmerError)}</div>` : ''}
    ${b ? `<div class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm space-y-3">
      <div class="flex items-center justify-between flex-wrap gap-2">
        <div class="text-base font-extrabold text-[#123524]">${r.short} — ${r.stage}</div>
        <span class="px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">✅ APPROVED</span>
      </div>
      <div class="grid grid-cols-3 gap-2 text-center text-xs">
        <div class="rounded-xl bg-[#F4F8F2] p-2.5"><div class="text-[#5B7562]">pH</div><div class="text-base font-extrabold">${b.latestPh ?? '—'}</div></div>
        <div class="rounded-xl bg-[#F4F8F2] p-2.5"><div class="text-[#5B7562]">TDS</div><div class="text-base font-extrabold">${b.latestTds ?? '—'} ppm</div></div>
        <div class="rounded-xl bg-[#F4F8F2] p-2.5"><div class="text-[#5B7562]">Bottled</div><div class="text-xs font-bold mt-1">${esc(b.bottlingDate || '—')}</div></div>
      </div>
      ${renderNotifCard(r.id, b.latestTds, b.latestPh, state.farmerLang, false)}
      <p class="text-xs text-[#334E3A]"><b>${isTe ? 'ఖనిజ వివరాలు' : 'Primary Profile'}:</b> ${esc(r.profile)}</p>
      <button id="farmerPlayBtn" class="w-full py-2.5 rounded-xl bg-emerald-700 text-white text-sm font-bold">
        🔊 ${isTe ? 'ఆడియో సూచనలు వినండి (తెలుగు)' : 'Play Audio Guide (English)'}
      </button>
    </div>

    <div class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm space-y-3">
      <h2 class="text-sm font-extrabold text-[#123524]">🧮 ${isTe ? 'స్మార్ట్ మోతాదు కాలిక్యులేటర్' : 'Smart Dilution & Dosage Calculator'}</h2>
      <div class="grid grid-cols-2 gap-2.5 text-xs">
        <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">${isTe ? 'పంట' : 'Crop'}</span>
          <select id="fCrop" class="w-full px-2.5 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]">
            ${['Banana', 'Paddy', 'Vegetables', 'Chilli', 'Pulses'].map((c) => `<option ${state.farmerCrop === c ? 'selected' : ''}>${c}</option>`).join('')}
          </select>
        </label>
        <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">${isTe ? 'పద్ధతి' : 'Application'}</span>
          <select id="fMode" class="w-full px-2.5 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]">
            ${['Foliar Spray', 'Soil Drench'].map((m) => `<option ${state.farmerMode === m ? 'selected' : ''}>${m}</option>`).join('')}
          </select>
        </label>
        <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">${isTe ? 'నేల రకం' : 'Soil Type'}</span>
          <select id="fSoil" class="w-full px-2.5 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]">
            ${['Neutral (pH 6.0–7.5)', 'Alkaline (pH > 7.5)', 'Acidic (pH < 5.5)'].map((s) => `<option ${state.farmerSoil === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
        </label>
        <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">${isTe ? 'ట్యాంక్ పరిమాణం (L)' : 'Tank Volume (L)'}</span>
          <input id="fTank" type="number" min="1" max="1000" value="${state.farmerTankL}" class="w-full px-2.5 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
        </label>
      </div>
      <div class="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-center">
        <div class="text-xs text-emerald-800 font-semibold">${esc(state.farmerMode)} for ${esc(state.farmerCrop)}</div>
        <div class="text-2xl font-extrabold text-emerald-900 mt-0.5">${calc.mlPerL} mL / L &nbsp;→&nbsp; ${calc.totalMl} mL total</div>
        <div class="text-xs text-emerald-800">for ${state.farmerTankL} L tank</div>
      </div>
      <ul class="space-y-1.5 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-3">
        ${calc.warnings.map((w) => `<li>⚠️ ${esc(w)}</li>`).join('')}
      </ul>
      <p class="text-xs text-[#5B7562]">${esc(script)}</p>
    </div>` : ''}
    <div class="text-center"><a href="/" class="text-xs font-semibold text-emerald-800 underline">Seller Hub Home</a></div>
  </div>`;
}

// ============================================================
// SELLER HUB VIEWS
// ============================================================
function getActionAlerts(k) {
  const alerts = [];
  if (k.liveEsp === 0) alerts.push(['bg-sky-50 border-sky-200 text-sky-900', '📡 <b>Blynk / ESP32:</b> No live reading synced yet. Open <b>Sensors &amp; Blynk</b> to connect your existing Blynk device.']);
  RECIPES.forEach((r) => {
    const bs = state.batchStates[r.id];
    if (bs && bs.latestTds !== null && bs.latestTds !== undefined) {
      const dp = drumDilutionParams(r.id);
      const n = getFarmerTdsNotification(r.id, bs.latestTds, bs.latestPh, 'en-IN', dp.volumeL, dp.waterTds);
      if (n.level === 'critical') alerts.push(['bg-red-50 border-red-200 text-red-900', `<b>${esc(n.title)}:</b> ${esc(n.action)}`]);
      else if (n.level === 'warn') alerts.push(['bg-amber-50 border-amber-200 text-amber-900', `<b>${esc(n.title)}:</b> ${esc(n.action)}`]);
      else if (n.level === 'below') alerts.push(['bg-sky-50 border-sky-200 text-sky-900', `<b>${esc(n.title)}:</b> ${esc(n.action)}`]);
    }
  });
  if (k.tasksDue > 0) alerts.push(['bg-amber-50 border-amber-200 text-amber-900', `✅ <b>Daily Tasks Due:</b> ${k.tasksDue} active drum(s) need today's stir/submerge check.`]);
  if (k.rejectedCnt > 0) alerts.push(['bg-red-50 border-red-200 text-red-900', `⛔ <b>Safety Lock Active:</b> ${k.rejectedCnt} batch(es) are <b>REJECTED</b> — bottling is locked.`]);
  if (k.lowItems.length > 0 && state.user) alerts.push(['bg-amber-50 border-amber-200 text-amber-900', `📦 <b>Low Stock (${k.lowItems.length}):</b> ${esc(k.lowItems.slice(0, 4).map((i) => i.itemName).join(', '))}.`]);
  if (k.aging > 0) alerts.push(['bg-amber-50 border-amber-200 text-amber-900', `⏳ <b>Shelf-Life Alert:</b> ${k.aging} bottled batch(es) reach best-before within 15 days.`]);
  if (k.pending > 0) alerts.push(['bg-sky-50 border-sky-200 text-sky-900', `💰 <b>Pending Payments:</b> ₹${k.pending.toFixed(2)} awaiting buyer payment.`]);
  return alerts;
}

function renderAlertsPopup(alerts, k) {
  if (!state.alertsOpen || alerts.length === 0) return '';
  return `
    <div id="alertsBackdrop" class="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] flex items-center justify-center p-4 no-print">
      <div class="bg-white w-full max-w-lg rounded-2xl border border-[#DCE8D8] shadow-2xl overflow-hidden flex flex-col max-h-[80vh]" role="dialog" aria-modal="true" aria-label="Action Alerts Today">
        <div class="flex items-center justify-between px-4 py-3 text-white" style="background:linear-gradient(135deg,#123D24,#2E7D32);">
          <div class="flex items-center gap-2 text-sm font-extrabold">
            <span>🔔 Action Alerts Today</span>
            <span class="px-2 py-0.5 rounded-full bg-white/20 text-xs font-bold">${alerts.length}</span>
          </div>
          <button type="button" id="alertsCloseBtn" class="text-white/90 hover:text-white text-base font-bold leading-none px-1" aria-label="Close alerts">✕</button>
        </div>
        <div class="p-4 space-y-2 overflow-y-auto flex-1">
          ${alerts.map(([cls, html]) => `<div class="rounded-xl border px-3.5 py-2.5 text-xs ${cls}">${html}</div>`).join('')}
        </div>
        <div class="px-4 py-3 bg-[#F8FBF7] border-t border-[#DCE8D8] flex flex-wrap items-center justify-end gap-2">
          ${k.liveEsp === 0 ? `<button type="button" id="alertsGoBlynk" class="px-3.5 py-1.5 rounded-xl border border-emerald-700 text-emerald-800 text-xs font-bold hover:bg-emerald-50">📡 Open Sensors &amp; Blynk</button>` : ''}
          <button type="button" id="alertsOkBtn" class="px-4 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold">Got it</button>
        </div>
      </div>
    </div>
  `;
}

function renderOverview() {
  const k = calcKpis();
  const stages = [
    ['1', 'Waste Sourcing', 'Procurement & ₹/kg', 'procurement'],
    ['2', 'Drum Scaling', '50 / 100 / 200 L', 'drums'],
    ['3', 'Fermenting', '12–15 d Submerged', 'drums'],
    ['4', 'QC & Safety Lock', 'GPIO 18 Interlock', 'qc'],
    ['5', 'Bottling & QR', 'Yield & Stickers', 'sales'],
    ['6', 'Sales & Profit', 'Orders & ₹/L Ledger', 'sales']
  ];
  const alerts = getActionAlerts(k);

  return `
    <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
      ${kpiCard('🛢️ Active Drums', k.activeDrums, k.tasksDue ? `${k.tasksDue} stir due today` : 'All tasks logged', 'border-t-emerald-700')}
      <button type="button" data-open-alerts="1" class="text-left rounded-2xl bg-white border border-[#DCE8D8] border-t-4 ${alerts.length ? 'border-t-amber-600' : 'border-t-emerald-700'} p-3.5 shadow-sm hover:bg-[#F8FBF7] transition">
        <div class="text-[11px] uppercase tracking-wide font-bold text-[#5B7562]">🔔 Action Alerts</div>
        <div class="text-xl sm:text-2xl font-extrabold text-[#123524] mt-0.5 tabular-nums">${alerts.length}</div>
        <div class="text-[11px] text-[#4F6B57] mt-0.5">${alerts.length ? 'Click to view popup' : 'All clear today'}</div>
      </button>
      ${kpiCard('🍾 Bottles Ready', k.bottlesStock, `${k.litresStock.toFixed(1)} L sellable`, 'border-t-teal-700')}
      ${kpiCard('💰 Cost / Margin', k.costPerL !== null ? `₹${k.costPerL.toFixed(0)}/L` : '—', k.marginPerL !== null ? `Margin ₹${k.marginPerL.toFixed(0)}/L` : `Net ₹${k.profit.toFixed(0)}`, 'border-t-amber-700')}
      ${kpiCard('🧾 Revenue', `₹${k.rev.toFixed(0)}`, `Pending ₹${k.pending.toFixed(0)}`, 'border-t-emerald-800')}
    </div>

    <section class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm">
      <h2 class="text-sm font-extrabold text-[#123524] mb-3">🔁 6-Stage Seller Production Pipeline (click any step)</h2>
      <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        ${stages.map(([n, t, d, tab]) => `
          <button data-goto="${tab}" class="text-left rounded-xl border border-[#DCE8D8] bg-[#F8FBF7] hover:border-emerald-600 hover:bg-emerald-50/60 p-3 transition">
            <span class="inline-flex w-6 h-6 items-center justify-center rounded-full bg-emerald-700 text-white text-xs font-extrabold">${n}</span>
            <div class="text-xs font-bold text-[#123524] mt-1.5">${t}</div>
            <div class="text-xs text-[#5B7562]">${d}</div>
          </button>
        `).join('')}
      </div>
    </section>

    <section class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm">
      <div class="flex justify-between items-center flex-wrap gap-2 mb-3">
        <h2 class="text-sm font-extrabold text-[#123524]">🧪 Live Batch Status &amp; Bottling Safety Locks</h2>
        <span class="text-xs text-[#5B7562]">Target pH 6.2–6.8 · Crop Stage (Months 1–10) ≠ Fermentation (12–15 days)</span>
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        ${RECIPES.map((r) => {
          const s = state.batchStates[r.id] || {};
          const rel = evaluateRelays(s);
          const dp = drumDilutionParams(r.id);
          return `<div class="rounded-2xl border border-[#DCE8D8] bg-[#F8FBF7] p-3.5 border-l-4 ${rel.unlocked ? 'border-l-emerald-600' : 'border-l-red-600'} space-y-2.5">
            <div class="flex justify-between items-center flex-wrap gap-2">
              <div class="text-sm font-extrabold text-[#123524]">${r.short} <span class="text-xs font-normal text-[#5B7562]">(${r.stage})</span></div>
              <span class="text-xs font-bold px-2.5 py-0.5 rounded-full ${rel.unlocked ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}">
                ${rel.unlocked ? '🟢 READY TO BOTTLE' : '🔴 LOCKED'}
              </span>
            </div>
            <div class="grid grid-cols-2 gap-2">
              ${tdsGauge(s.latestTds, r.id)}
              ${phGauge(s.latestPh, r.id)}
            </div>
            <div class="flex flex-wrap items-center gap-2 text-xs text-[#4F6B57]">
              ${tdsBadge(s.latestTds, r.id)}
              ${phBadge(s.latestPh, r.id)}
              <span>QC: <b class="text-[#123524]">${esc(s.qcStatus || 'PENDING')}</b></span>
              <span>Pump: <b class="${rel.pumpOn ? 'text-sky-700' : 'text-[#5B7562]'}">${rel.pumpOn ? 'ON' : 'OFF'}</b></span>
            </div>
            ${renderDilutionBox(r.id, s.latestTds, dp.volumeL, dp.waterTds, dp.fromDrum)}
          </div>`;
        }).join('')}
      </div>
    </section>
  `;
}

function barRow(label, val, maxVal, colorCls, overrideTxt) {
  const pct = Math.min(100, Math.round((Math.max(0, val) / maxVal) * 100));
  return `<div>
    <div class="flex justify-between text-xs mb-1"><span class="text-[#334E3A] font-medium">${label}</span><b class="tabular-nums">${overrideTxt ?? '₹' + val.toFixed(2)}</b></div>
    <div class="h-3 rounded-full bg-[#EDF4EB] overflow-hidden border border-[#DCE8D8]">
      <div class="h-full ${colorCls} rounded-full" style="width:${pct}%"></div>
    </div>
  </div>`;
}

function renderProcurement() {
  const k = calcKpis();
  const maxBar = Math.max(100, k.spent, k.loss, k.rev, Math.abs(k.profit));
  const cons = getStockMapConsumables();
  return `
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
      ${kpiCard('Total Spent', `₹${k.spent.toFixed(2)}`, `Rejected loss ₹${k.loss.toFixed(2)}`, 'border-t-amber-700')}
      ${kpiCard('Total Revenue', `₹${k.rev.toFixed(2)}`, `Pending ₹${k.pending.toFixed(2)}`, 'border-t-emerald-700')}
      ${kpiCard('Net Profit / Loss', `₹${k.profit.toFixed(2)}`, k.profit >= 0 ? 'Positive margin' : 'Loss recorded', k.profit >= 0 ? 'border-t-teal-700' : 'border-t-red-600')}
      ${kpiCard('Making Cost (₹/L)', k.costPerL !== null ? `₹${k.costPerL.toFixed(2)}/L` : '—', `${k.bottledL.toFixed(1)} L bottled`, 'border-t-emerald-800')}
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <section class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm">
        <h2 class="text-sm font-extrabold text-[#123524] mb-3">🚜 Log Raw Waste / Material Purchase</h2>
        <form id="procForm" class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Farm / Supplier Name</span>
            <input name="supplier" required placeholder="e.g. Ravi Banana Farm" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Distance from Unit (km)</span>
            <div class="flex rounded-xl border border-[#DCE8D8] bg-[#F8FBF7] overflow-hidden">
              <input name="distanceKm" type="number" min="0" step="1" value="8" class="w-full px-3 py-2 bg-transparent outline-none tabular-nums" />
              <span class="px-3 py-2 border-l border-[#DCE8D8] bg-[#EDF4EB] font-bold text-[#334E3A]">km</span>
            </div>
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Material</span>
            <select name="material" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]">
              <option>Banana leaves</option><option>Banana pseudostem</option><option>Banana bunch stalks</option>
              <option>Banana peels</option><option>Drumstick (moringa) leaves</option><option>Jaggery</option>
              <option>Clean wood ash</option><option>Empty bottles / caps / QR</option><option>Labour / Electricity</option>
            </select>
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Weight / Quantity</span>
            <div class="flex rounded-xl border border-[#DCE8D8] bg-[#F8FBF7] overflow-hidden">
              <input name="quantity" type="number" min="0.1" step="0.1" value="25" class="w-full px-3 py-2 bg-transparent outline-none tabular-nums" />
              <select name="unit" class="px-2.5 py-2 border-l border-[#DCE8D8] bg-[#EDF4EB] font-bold text-[#334E3A] outline-none">
                <option value="kg" selected>kg</option><option value="pcs">pcs</option><option value="L">L</option>
              </select>
            </div>
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Total Cost Paid (₹)</span>
            <div class="flex rounded-xl border border-[#DCE8D8] bg-[#F8FBF7] overflow-hidden">
              <span class="px-3 py-2 border-r border-[#DCE8D8] bg-[#EDF4EB] font-bold text-[#334E3A]">₹</span>
              <input name="costInr" type="number" min="0" step="1" value="0" class="w-full px-3 py-2 bg-transparent outline-none tabular-nums" />
            </div>
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Linked Batch ID (optional)</span>
            <input name="batchId" placeholder="e.g. M1-3-001" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
          </label>
          <button type="submit" class="sm:col-span-2 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold">➕ Save Procurement Entry</button>
        </form>
      </section>

      <section class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm">
        <h2 class="text-sm font-extrabold text-[#123524] mb-3">💹 Profit Snapshot (₹)</h2>
        <div class="space-y-3 mt-2">
          ${barRow('Total Spent', k.spent, maxBar, 'bg-amber-700')}
          ${barRow('Rejected Loss', k.loss, maxBar, 'bg-red-600')}
          ${barRow('Total Revenue', k.rev, maxBar, 'bg-emerald-600')}
          ${barRow('Net Profit', k.profit, maxBar, 'bg-teal-700', `₹${k.profit.toFixed(2)}`)}
        </div>
        <p class="text-xs text-[#5B7562] mt-4">Local benchmark: banana waste within 5–25 km costs ₹0–₹0.50/kg vs. ₹2–₹9/kg interstate for ~85–90% water weight.</p>
      </section>
    </div>

    <section class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm overflow-x-auto">
      <div class="flex justify-between items-center mb-2 gap-2">
        <h2 class="text-sm font-extrabold text-[#123524]">Procurement Log (${state.procurement.length})</h2>
        <button id="expProcCsv" class="text-xs px-3 py-1.5 rounded-lg border border-[#DCE8D8] bg-[#F8FBF7] font-semibold">⬇️ Export CSV</button>
      </div>
      ${state.procurement.length ? `<table class="w-full text-xs text-left">
        <thead class="text-[#4F6B57] border-b border-[#DCE8D8]">
          <tr><th class="py-2 pr-3">Date</th><th class="pr-3">Supplier</th><th class="pr-3">Distance (km)</th><th class="pr-3">Material</th><th class="pr-3">Weight / Qty</th><th class="pr-3">Cost (₹)</th><th></th></tr>
        </thead>
        <tbody>${state.procurement.map((p) => `<tr class="border-b border-[#EDF4EB]">
          <td class="py-2 pr-3">${esc(p.date)}</td><td class="pr-3">${esc(p.supplier)}</td>
          <td class="pr-3 font-semibold tabular-nums">${p.distanceKm} km${p.distanceKm > 25 ? ' ⚠️' : ''}</td>
          <td class="pr-3">${esc(p.material)}</td>
          <td class="pr-3 font-semibold tabular-nums">${p.quantity} ${esc(p.unit)}</td>
          <td class="pr-3 font-bold tabular-nums">₹${Number(p.costInr).toFixed(2)}</td>
          <td><button data-del-col="procurement" data-del-id="${p.id}" class="text-red-700 hover:underline font-semibold">Delete</button></td>
        </tr>`).join('')}</tbody></table>` : '<p class="text-xs text-[#5B7562]">No procurement entries yet. Log your first entry above.</p>'}
    </section>

    <section class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm">
      <h2 class="text-sm font-extrabold text-[#123524] mb-3">📦 Consumables &amp; Packaging Stock</h2>
      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
        ${cons.map((c) => {
          const isLow = Number(c.quantity) <= Number(c.lowThreshold);
          return `<form class="consForm rounded-xl border ${isLow ? 'border-amber-300 bg-amber-50/50' : 'border-[#DCE8D8] bg-[#F8FBF7]'} p-3 space-y-2" data-name="${esc(c.itemName)}" data-cat="${esc(c.category)}" data-unit="${esc(c.unit)}">
            <div class="flex justify-between font-bold"><span>${esc(c.itemName)}</span><span class="${isLow ? 'text-red-700' : 'text-emerald-700'}">${isLow ? 'LOW' : 'OK'}</span></div>
            <div class="grid grid-cols-2 gap-2">
              <label class="space-y-0.5"><span class="text-[#5B7562]">Stock (${esc(c.unit)})</span>
                <input name="qty" type="number" min="0" step="1" value="${c.quantity}" class="w-full px-2 py-1.5 rounded-lg border border-[#DCE8D8] bg-white" />
              </label>
              <label class="space-y-0.5"><span class="text-[#5B7562]">Alert At</span>
                <input name="low" type="number" min="0" step="1" value="${c.lowThreshold}" class="w-full px-2 py-1.5 rounded-lg border border-[#DCE8D8] bg-white" />
              </label>
            </div>
            <button type="submit" class="w-full py-1.5 rounded-lg bg-emerald-700 text-white font-semibold">💾 Save Stock</button>
          </form>`;
        }).join('')}
      </div>
    </section>
  `;
}

function renderDrums() {
  const r = recipeOf(state.scaleSid);
  const vol = state.scaleL === 0 ? state.customL : state.scaleL;
  const factor = (vol * 1000) / r.baseMl;
  const active = state.drums.filter((d) => d.status === 'FERMENTING' || d.status === 'READY_TO_STRAIN');
  return `
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <section class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm space-y-3">
        <h2 class="text-sm font-extrabold text-[#123524]">⚖️ Drum Scaling Calculator (50 L / 100 L / 200 L)</h2>
        <div class="flex flex-wrap gap-2 text-xs">
          <select id="scaleSidSel" class="flex-1 min-w-[170px] px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]">
            ${RECIPES.map((x) => `<option value="${x.id}" ${x.id === state.scaleSid ? 'selected' : ''}>${x.short} (${x.stage})</option>`).join('')}
          </select>
          ${[50, 100, 200, 0].map((v) => `<button data-scale="${v}" class="px-3 py-2 rounded-xl border font-bold ${state.scaleL === v ? 'bg-emerald-700 text-white border-emerald-700' : 'border-[#DCE8D8] bg-[#F8FBF7]'}">${v > 0 ? v + ' L' : 'Custom'}</button>`).join('')}
        </div>
        ${state.scaleL === 0 ? `<label class="block text-xs space-y-1"><span class="font-semibold text-[#4F6B57]">Custom Volume (L)</span><input id="customLInput" type="number" min="1" max="5000" value="${state.customL}" class="w-40 px-3 py-1.5 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" /></label>` : ''}
        <div class="text-xs text-[#4F6B57] bg-[#F4F8F2] border border-[#DCE8D8] rounded-xl p-2.5">${esc(r.profile)} · <b>Crop Stage:</b> ${r.stage} ≠ <b>Fermentation:</b> 12–15 days</div>
        <table class="w-full text-xs text-left">
          <thead class="border-b border-[#DCE8D8] text-[#4F6B57]"><tr><th class="py-1.5">Ingredient</th><th>500 mL Base</th><th>${vol} L Drum</th></tr></thead>
          <tbody>${r.ings.map(([n, q, u]) => `<tr class="border-b border-[#EDF4EB]"><td class="py-1.5">${n}</td><td>${q === null ? 'To 500 mL' : q + ' ' + u}</td><td class="font-bold">${fmtQty(q, u, factor)}</td></tr>`).join('')}</tbody>
        </table>
      </section>

      <section class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm space-y-3">
        <h2 class="text-sm font-extrabold text-[#123524]">🛢️ Start Production Drum</h2>
        <form id="drumForm" class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Drum ID</span>
            <input name="drumId" required pattern="[A-Za-z0-9_-]{1,40}" title="Letters, numbers, _ or - only" placeholder="e.g. DRUM-01" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Batch ID (for QC &amp; QR)</span>
            <input name="batchId" required pattern="[A-Za-z0-9_-]{1,64}" title="Letters, numbers, _ or - only" placeholder="e.g. M1-3-001" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Baseline Water TDS (ppm)</span>
            <input name="baselineWaterTds" type="number" min="0" step="10" placeholder="Before adding waste" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Target Fermentation (days)</span>
            <input name="targetDays" type="number" min="7" max="30" value="14" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
          </label>
          <button type="submit" class="sm:col-span-2 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold">🚀 Start ${vol} L ${r.short} Drum</button>
        </form>
      </section>
    </div>

    <section class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm space-y-3">
      <h2 class="text-sm font-extrabold text-[#123524]">🛢️ Production Drums (${state.drums.length})</h2>
      ${state.drums.length ? state.drums.map((d) => {
        const dayN = calcDayNum(d.startDate);
        const pct = Math.min(100, Math.round((dayN / Math.max(1, d.targetDays || 14)) * 100));
        const isTerminal = d.status === 'BOTTLED' || d.status === 'REJECTED';
        return `<div class="rounded-xl border border-[#DCE8D8] bg-[#F8FBF7] p-3 text-xs space-y-2">
          <div class="flex justify-between flex-wrap gap-2 items-center">
            <b>${esc(d.drumId)} · ${esc(d.batchId)} (${recipeOf(d.sampleId).short}, ${d.volumeL} L)</b>
            <div class="flex items-center gap-2">
              <span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">Day ${dayN}/${d.targetDays}</span>
              <select data-drum-status="${d.id}" ${isTerminal ? 'disabled title="Terminal status locked"' : ''} class="px-2 py-1 rounded-lg border border-[#DCE8D8] bg-white font-semibold disabled:opacity-60">
                ${['FERMENTING', 'READY_TO_STRAIN', 'BOTTLED', 'REJECTED'].map((st) => `<option ${d.status === st ? 'selected' : ''}>${st}</option>`).join('')}
              </select>
              ${isTerminal ? '<span class="text-[11px] text-[#5B7562] font-semibold">Locked</span>' : `<button data-del-col="drums" data-del-id="${d.id}" class="text-red-700 hover:underline font-semibold">Delete</button>`}
            </div>
          </div>
          <div class="h-2 rounded-full bg-[#DCE8D8] overflow-hidden"><div class="h-full bg-emerald-600" style="width:${pct}%"></div></div>
        </div>`;
      }).join('') : '<p class="text-xs text-[#5B7562]">No production drums started yet.</p>'}
    </section>

    <section class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm space-y-3">
      <h2 class="text-sm font-extrabold text-[#123524]">✅ Daily Submerged-Fermentation Task Checklist (${active.length} active)</h2>
      ${active.length ? active.map((d) => {
        const prev = state.dailyTasks.find((t) => t.drumId === d.drumId && t.taskDate === todayISO()) || {};
        return `<form class="taskForm rounded-xl border border-[#DCE8D8] bg-[#F8FBF7] p-3 text-xs space-y-2" data-drum="${esc(d.drumId)}">
          <div class="font-bold">${esc(d.drumId)} · ${esc(d.batchId)} — ${prev.taskDate ? '✅ Logged Today' : '⏳ Due Today'}</div>
          <div class="flex flex-wrap gap-4">
            <label><input type="checkbox" name="stirred" ${prev.stirred ? 'checked' : ''} class="accent-emerald-700"/> Stirred once</label>
            <label><input type="checkbox" name="solidsSubmerged" ${prev.solidsSubmerged ? 'checked' : ''} class="accent-emerald-700"/> Solids kept submerged</label>
            <label><input type="checkbox" name="kahmSkimmed" ${prev.kahmSkimmed ? 'checked' : ''} class="accent-emerald-700"/> Kahm film skimmed</label>
            <label><input type="checkbox" name="ventChecked" ${prev.ventChecked ? 'checked' : ''} class="accent-emerald-700"/> Vent / airlock checked</label>
          </div>
          <input name="note" value="${esc(prev.note || '')}" placeholder="Operator note (optional)" class="w-full sm:w-96 px-2.5 py-1.5 rounded-lg border border-[#DCE8D8] bg-white" />
          <button type="submit" class="px-3 py-1.5 rounded-lg bg-emerald-700 text-white font-semibold">💾 Save Today's Check</button>
        </form>`;
      }).join('') : '<p class="text-xs text-[#5B7562]">Start a drum above to log daily checks.</p>'}
    </section>
  `;
}

function renderQc() {
  return `
    <section class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm space-y-3">
      <h2 class="text-sm font-extrabold text-[#123524]">📊 Structured QC Tags &amp; Auto-Reject Safety Lock (GPIO 18)</h2>
      <p class="text-xs text-[#4F6B57]">Selecting <b>ANY Auto-Reject Tag</b> immediately sets <b>qc_status = REJECTED</b> and <b>locks bottling even if pH looks normal</b>. Only <b>APPROVED</b> batches unlock printable QR Bottle Stickers.</p>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        ${RECIPES.map((r) => {
          const s = state.batchStates[r.id] || { qcStatus: 'PENDING', batchId: `${r.id}-001` };
          const rel = evaluateRelays(s);
          return `<form class="qcForm rounded-xl border border-[#DCE8D8] bg-[#F8FBF7] p-3.5 text-xs space-y-2.5" data-sid="${r.id}">
            <div class="flex justify-between items-center flex-wrap gap-2">
              <b class="text-sm text-[#123524]">${r.short}</b>
              <span class="px-2.5 py-0.5 rounded-full font-bold ${rel.unlocked ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}">${rel.unlocked ? '🟢 READY TO BOTTLE' : '🔴 LOCKED'}</span>
            </div>
            <label class="block space-y-1"><span class="font-semibold text-[#4F6B57]">Active Batch ID</span>
              <input name="batchId" value="${esc(s.batchId || r.id + '-001')}" required pattern="[A-Za-z0-9_-]{1,64}" title="Letters, numbers, _ or - only" class="w-full px-2.5 py-1.5 rounded-lg border border-[#DCE8D8] bg-white" />
            </label>
            <div class="grid grid-cols-2 gap-2">
              <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Measured pH</span>
                <input name="ph" type="number" step="0.01" min="0" max="14" value="${s.latestPh ?? ''}" placeholder="e.g. 4.50" class="w-full px-2.5 py-1.5 rounded-lg border border-[#DCE8D8] bg-white" />
              </label>
              <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Measured TDS (ppm)</span>
                <input name="tds" type="number" step="1" min="0" max="20000" value="${s.latestTds ?? ''}" placeholder="e.g. 750" class="w-full px-2.5 py-1.5 rounded-lg border border-[#DCE8D8] bg-white" />
              </label>
            </div>
            <label class="block space-y-1"><span class="font-semibold text-[#4F6B57]">QC Odour / Surface Film Tag</span>
              <select name="tag" class="w-full px-2.5 py-1.5 rounded-lg border border-[#DCE8D8] bg-white">
                <option value="">-- Select Tag --</option>
                <optgroup label="Safe / Active">${QC_SAFE_TAGS.map((t) => `<option value="SAFE:${t}">${t}</option>`).join('')}</optgroup>
                <optgroup label="Auto-Reject (Locks Bottling!)">${QC_REJECT_TAGS.map((t) => `<option value="REJ:${t}">${t}</option>`).join('')}</optgroup>
              </select>
            </label>
            <div class="flex flex-wrap items-center gap-2 text-[#4F6B57]">
              <span>Status: <b>${esc(s.qcStatus || 'PENDING')}</b></span>
              ${phBadge(s.latestPh, r.id)}
              ${tdsBadge(s.latestTds, r.id)}
              <span>Pump: <b>${rel.pumpOn ? 'ON' : 'OFF'}</b></span>
              ${s.qcReason ? `<span>· ${esc(s.qcReason)}</span>` : ''}
            </div>
            ${tdsMeterBar(s.latestTds, r.id)}
            ${(() => { const dp = drumDilutionParams(r.id); return renderDilutionBox(r.id, s.latestTds, dp.volumeL, dp.waterTds, dp.fromDrum); })()}
            <div class="flex flex-wrap gap-2">
              <button type="submit" class="px-3 py-1.5 rounded-lg bg-emerald-700 text-white font-semibold">💾 Save Reading &amp; Lock</button>
              <button type="button" data-approve-sid="${r.id}" ${s.qcStatus === 'REJECTED' ? 'disabled' : ''} class="px-3 py-1.5 rounded-lg border border-emerald-700 text-emerald-800 font-semibold disabled:opacity-40">✅ Mark APPROVED</button>
              <button type="button" data-reset-qc="${r.id}" class="px-3 py-1.5 rounded-lg border border-[#DCE8D8] bg-white text-[#4F6B57] font-semibold">Reset Batch</button>
            </div>
          </form>`;
        }).join('')}
      </div>
    </section>

    <section class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm overflow-x-auto">
      <h2 class="text-sm font-extrabold text-[#123524] mb-2">Recent Sensor &amp; QC Log (${state.readings.length})</h2>
      ${state.readings.length ? `<table class="w-full text-xs text-left">
        <thead class="text-[#4F6B57] border-b border-[#DCE8D8]"><tr><th class="py-1.5 pr-3">Time</th><th class="pr-3">Batch</th><th class="pr-3">Source</th><th class="pr-3">pH</th><th class="pr-3">TDS (ppm)</th><th class="pr-3">Batch Target Check</th><th>QC Tag</th></tr></thead>
        <tbody>${state.readings.slice(0, 20).map((rd) => `<tr class="border-b border-[#EDF4EB]">
          <td class="py-1.5 pr-3">${esc(String(rd.recordedAt || '').replace('T', ' ').slice(0, 16))}</td>
          <td class="pr-3">${recipeOf(rd.sampleId).short}</td>
          <td class="pr-3 font-bold">${esc(rd.source)}</td>
          <td class="pr-3 tabular-nums">${rd.ph ?? '—'}</td>
          <td class="pr-3 tabular-nums">${rd.tds ?? '—'}</td>
          <td class="pr-3">${tdsBadge(rd.tds, rd.sampleId)}</td>
          <td>${esc(rd.qcTag || '')}</td>
        </tr>`).join('')}</tbody></table>` : '<p class="text-xs text-[#5B7562]">No sensor or QC readings recorded yet.</p>'}
    </section>
  `;
}

function renderSales() {
  const inv = calcInventory();
  const qrRecipe = recipeOf(state.qrSelectedSid);
  const qrState = state.batchStates[state.qrSelectedSid] || {};
  const ownerQs = state.user ? `&owner=${encodeURIComponent(state.user.uid)}` : '';
  const qrUrl = `${window.location.origin}/?batch=${encodeURIComponent(qrState.batchId || state.qrSelectedSid + '-001')}${ownerQs}`;
  const isApproved = qrState.qcStatus === 'APPROVED' && !qrState.bottlingLocked;

  return `
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <section class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm">
        <h2 class="text-sm font-extrabold text-[#123524] mb-3">🍾 Log Straining &amp; Bottling Yield</h2>
        <form id="bottleForm" class="grid grid-cols-2 gap-3 text-xs">
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Batch Type</span>
            <select name="sampleId" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]">
              ${RECIPES.map((r) => `<option value="${r.id}">${r.short}</option>`).join('')}
            </select>
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Batch ID</span>
            <input name="batchId" required placeholder="e.g. M1-3-001" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Drum Liquid (L)</span>
            <input name="drumVolumeL" type="number" min="1" step="1" value="100" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Direct Batch Cost (₹)</span>
            <input name="costInr" type="number" min="0" step="10" value="0" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">500 mL Bottles Filled</span>
            <input name="b500" type="number" min="0" value="0" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">1 L Bottles Filled</span>
            <input name="b1" type="number" min="0" value="0" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">5 L Cans Filled</span>
            <input name="b5" type="number" min="0" value="0" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
          </label>
          <div class="flex items-end"><button type="submit" class="w-full py-2 rounded-xl bg-emerald-700 text-white font-bold">🍾 Record Yield</button></div>
        </form>
      </section>

      <section class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm">
        <h2 class="text-sm font-extrabold text-[#123524] mb-3">🧾 Record Buyer Order &amp; Sale</h2>
        <form id="orderForm" class="grid grid-cols-2 gap-3 text-xs">
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Buyer / Farmer Name</span>
            <input name="buyerName" required placeholder="e.g. Srinivas Rao" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Village</span>
            <input name="village" placeholder="e.g. Tekkali" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Batch Type</span>
            <select name="sampleId" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]">
              ${RECIPES.map((r) => `<option value="${r.id}">${r.short}</option>`).join('')}
            </select>
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Bottle Size</span>
            <select name="bottleSize" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]">
              <option>500 mL</option><option selected>1 L</option><option>5 L</option>
            </select>
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Quantity (bottles)</span>
            <input name="quantity" type="number" min="1" value="1" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Price / Bottle (₹)</span>
            <input name="unitPriceInr" type="number" min="0" step="5" value="0" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Payment Status</span>
            <select name="paymentStatus" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]">
              <option>Paid</option><option>Pending</option>
            </select>
          </label>
          <div class="flex items-end"><button type="submit" class="w-full py-2 rounded-xl bg-emerald-700 text-white font-bold">🧾 Save Order</button></div>
        </form>
      </section>
    </div>

    <section class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm overflow-x-auto">
      <div class="flex justify-between items-center mb-2 gap-2">
        <h2 class="text-sm font-extrabold text-[#123524]">📦 Live Bottle Inventory &amp; Orders</h2>
        <button id="expSalesCsv" class="text-xs px-3 py-1.5 rounded-lg border border-[#DCE8D8] bg-[#F8FBF7] font-semibold">⬇️ Export Sales CSV</button>
      </div>
      <table class="w-full text-xs text-left mb-4">
        <thead class="text-[#4F6B57] border-b border-[#DCE8D8]"><tr><th class="py-1.5">Batch</th><th>Size</th><th>Bottled</th><th>Sold</th><th>In Stock</th><th>Stock (L)</th></tr></thead>
        <tbody>${inv.filter((r) => r.made > 0 || r.sold > 0).map((r) => `<tr class="border-b border-[#EDF4EB]"><td class="py-1.5">${r.short}</td><td>${r.size}</td><td>${r.made}</td><td>${r.sold}</td><td class="font-bold">${r.inStock}</td><td>${r.stockL.toFixed(1)}</td></tr>`).join('') || '<tr><td colspan="6" class="py-2 text-[#5B7562]">No bottled stock recorded yet.</td></tr>'}</tbody>
      </table>
      ${state.orders.length ? `<table class="w-full text-xs text-left">
        <thead class="text-[#4F6B57] border-b border-[#DCE8D8]"><tr><th class="py-1.5 pr-3">Date</th><th class="pr-3">Buyer</th><th class="pr-3">Batch</th><th class="pr-3">Qty</th><th class="pr-3">Total</th><th class="pr-3">Status</th><th></th></tr></thead>
        <tbody>${state.orders.map((o) => `<tr class="border-b border-[#EDF4EB]">
          <td class="py-1.5 pr-3">${esc(o.orderDate)}</td><td class="pr-3">${esc(o.buyerName)}</td>
          <td class="pr-3">${recipeOf(o.sampleId).short} (${o.bottleSize})</td><td class="pr-3">${o.quantity}</td>
          <td class="pr-3 font-bold tabular-nums">₹${Number(o.totalInr).toFixed(2)}</td>
          <td class="pr-3">${o.paymentStatus === 'Pending' ? `<button data-pay-id="${o.id}" class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold">Pending · Mark Paid</button>` : '<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">Paid</span>'}</td>
          <td><button data-del-col="orders" data-del-id="${o.id}" class="text-red-700 hover:underline font-semibold">Delete</button></td>
        </tr>`).join('')}</tbody></table>` : ''}
    </section>

    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <section class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm">
        <h2 class="text-sm font-extrabold text-[#123524] mb-3">⛔ Rejected-Batch Disposal &amp; Loss Log</h2>
        <form id="dispForm" class="grid grid-cols-2 gap-2.5 text-xs">
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Batch Type</span>
            <select name="sampleId" class="w-full px-2.5 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]">${RECIPES.map((r) => `<option value="${r.id}">${r.short}</option>`).join('')}</select>
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Rejected Batch ID</span>
            <input name="batchId" required placeholder="e.g. M7-8-002" class="w-full px-2.5 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Reason</span>
            <select name="reason" class="w-full px-2.5 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]">${QC_REJECT_TAGS.map((t) => `<option>${t}</option>`).join('')}<option>Out-of-range pH / TDS</option></select>
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Cost Loss (₹)</span>
            <input name="costLossInr" type="number" min="0" step="10" value="0" class="w-full px-2.5 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
          </label>
          <button type="submit" class="col-span-2 py-2 rounded-xl bg-red-700 text-white font-bold">⛔ Log Safe Disposal</button>
        </form>
      </section>

      <section class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm space-y-3">
        <div class="flex justify-between items-center gap-2">
          <h2 class="text-sm font-extrabold text-[#123524]">🏷️ Bottle QR Sticker Card</h2>
          <select id="qrSidSel" class="text-xs px-2.5 py-1.5 rounded-lg border border-[#DCE8D8] bg-[#F8FBF7]">
            ${RECIPES.map((r) => `<option value="${r.id}" ${r.id === state.qrSelectedSid ? 'selected' : ''}>${r.short}</option>`).join('')}
          </select>
        </div>
        ${isApproved ? `<div class="flex items-center gap-4 rounded-xl border-2 border-emerald-700 bg-[#F8FBF7] p-3">
          <img src="/api/qr?text=${encodeURIComponent(qrUrl)}" alt="Batch QR" class="w-28 h-28 rounded-lg border border-[#DCE8D8] bg-white p-1" />
          <div class="text-xs space-y-1 min-w-0">
            <div class="font-extrabold text-sm text-[#123524]">${qrRecipe.short} · ${esc(qrState.batchId)}</div>
            <div>Stage: <b>${qrRecipe.stage}</b></div>
            <div>pH: <b>${qrState.latestPh ?? '—'}</b> · TDS: <b>${qrState.latestTds ?? '—'} ppm</b></div>
            <div class="text-emerald-800 font-bold">✅ APPROVED FOR BOTTLE</div>
            <a href="${esc(qrUrl)}" target="_blank" class="text-emerald-700 underline font-semibold block truncate">Open Farmer QR View →</a>
          </div>
        </div>` : `<div class="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">🔒 QR Bottle Sticker unlocks only once <b>${qrRecipe.short}</b> is marked <b>APPROVED</b> in <b>QC &amp; Safety Lock</b>.</div>`}
      </section>
    </div>
  `;
}

function renderBlynk() {
  const c = state.blynkCfg;
  return `
    <section class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm space-y-3">
      <div class="flex justify-between items-center flex-wrap gap-2">
        <div>
          <h2 class="text-base font-extrabold text-[#123524]">📡 Connect Your Existing Blynk IoT ESP32</h2>
          <p class="text-xs text-[#4F6B57]">Pull real pH &amp; TDS readings straight from Blynk Cloud — no need to re-flash your ESP32! Tokens are stored safely on the server and never shown back.</p>
        </div>
        <span class="text-xs font-bold px-3 py-1 rounded-full ${c.hasToken ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}">${c.hasToken ? '✅ TOKEN SAVED' : '⚠️ TOKEN NEEDED'}</span>
      </div>
      <form id="blynkForm" class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Blynk Server Region</span>
          <select name="server" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]">
            ${['blr1.blynk.cloud', 'blynk.cloud', 'sgp1.blynk.cloud', 'fra1.blynk.cloud', 'lon1.blynk.cloud', 'ny3.blynk.cloud'].map((s) => `<option ${c.server === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
        </label>
        <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Target Batch</span>
          <select name="sampleId" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]">
            ${RECIPES.map((r) => `<option value="${r.id}" ${c.sampleId === r.id ? 'selected' : ''}>${r.short} (${r.id})</option>`).join('')}
          </select>
        </label>
        <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Device Label</span>
          <input name="deviceId" value="${esc(c.deviceId || 'BLYNK-ESP32')}" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
        </label>
        <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">pH Virtual Pin</span>
          <input name="phPin" value="${esc(c.phPin || 'V0')}" placeholder="V0" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
        </label>
        <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">TDS Virtual Pin</span>
          <input name="tdsPin" value="${esc(c.tdsPin || 'V1')}" placeholder="V1" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
        </label>
        <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Relay Pin (optional)</span>
          <input name="relayPin" value="${esc(c.relayPin || '')}" placeholder="e.g. V2" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
        </label>
        <label class="sm:col-span-3 space-y-1"><span class="font-semibold text-[#4F6B57]">Blynk Auth Token (masked — blank keeps existing saved token)</span>
          <input name="token" type="password" placeholder="Paste your Blynk Auth Token here" class="w-full px-3 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7]" />
        </label>
        <button type="submit" class="sm:col-span-3 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold">💾 Save Blynk Settings</button>
      </form>
      <div class="flex flex-wrap items-center gap-2.5 pt-2">
        <button id="blynkCheckBtn" class="px-4 py-2 rounded-xl border border-[#DCE8D8] bg-[#F8FBF7] text-xs font-bold">📡 Check Blynk Connection</button>
        <button id="blynkSyncBtn" class="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold">🔄 Sync Live Reading Now</button>
        <label class="text-xs flex items-center gap-1.5 text-[#334E3A]"><input id="pushRelayChk" type="checkbox" class="accent-emerald-700" /> Push Valve Lock (0/1) to Relay Pin</label>
      </div>
      ${state.blynkMsg ? `<div class="rounded-xl bg-[#F4F8F2] border border-[#DCE8D8] px-3.5 py-2.5 text-xs font-semibold text-[#123524]">${esc(state.blynkMsg)}</div>` : ''}
    </section>

    <section class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm space-y-3 mt-4">
      <div class="flex justify-between items-center flex-wrap gap-2">
        <div>
          <h2 class="text-base font-extrabold text-[#123524]">🔔 Batch TDS Interval Checker &amp; Farmer Notifications</h2>
          <p class="text-xs text-[#4F6B57]"><b>M1–3:</b> 600–800 ppm · <b>M4–6:</b> 900–1200 ppm · <b>M7–8:</b> 1200–1400 ppm · <b>M9–10:</b> 1400–1600 ppm · <b>Target pH:</b> 6.2–6.8 · Safety lock above 2500 ppm.</p>
        </div>
        <select id="tdsNotifLangSel" class="text-xs font-bold rounded-lg px-2.5 py-1.5 border border-[#DCE8D8] bg-[#F8FBF7] text-[#123524]">
          <option value="en-IN" ${state.tdsNotifLang === 'en-IN' ? 'selected' : ''}>English</option>
          <option value="te-IN" ${state.tdsNotifLang === 'te-IN' ? 'selected' : ''}>తెలుగు</option>
        </select>
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        ${RECIPES.map((r) => {
          const s = state.batchStates[r.id] || {};
          const dp = drumDilutionParams(r.id);
          return `<div class="rounded-xl border border-[#DCE8D8] bg-[#F8FBF7] p-3 text-xs space-y-2">
            <div class="flex justify-between items-center gap-2 flex-wrap">
              <b class="text-[#123524]">${r.short} <span class="text-[#5B7562] font-normal">(${r.tdsMin}–${r.tdsMax} ppm)</span></b>
              ${tdsBadge(s.latestTds, r.id)}
            </div>
            <div class="flex flex-wrap items-center gap-2 text-[#4F6B57]">
              <span>Latest: <b class="text-[#123524] tabular-nums">${s.latestTds !== undefined && s.latestTds !== null ? s.latestTds + ' ppm' : '—'}</b></span>
              ${phBadge(s.latestPh, r.id)}
              ${s.lastSource ? `<span>· <b>${esc(s.lastSource)}</b></span>` : ''}
            </div>
            ${tdsMeterBar(s.latestTds, r.id)}
            ${renderDilutionBox(r.id, s.latestTds, dp.volumeL, dp.waterTds, dp.fromDrum)}
            ${renderNotifCard(r.id, s.latestTds, s.latestPh, state.tdsNotifLang, true, dp.volumeL, dp.waterTds)}
          </div>`;
        }).join('')}
      </div>
      <div class="rounded-xl border border-[#DCE8D8] bg-[#F4F8F2] p-3.5 text-xs space-y-2.5">
        <div class="font-extrabold text-[#123524]">💧 Water Dilution Calculator (How Much Water to Add)</div>
        <div class="flex flex-wrap items-center gap-3">
          <label class="flex items-center gap-1.5 font-semibold text-[#123524]">Batch:
            <select id="tdsTestSidSel" class="px-2.5 py-1.5 rounded-lg border border-[#DCE8D8] bg-white text-xs font-semibold">
              ${RECIPES.map((r) => `<option value="${r.id}" ${state.tdsTestSid === r.id ? 'selected' : ''}>${r.short} (${r.tdsMin}–${r.tdsMax})</option>`).join('')}
            </select>
          </label>
          <label class="flex items-center gap-1.5 font-semibold text-[#123524]">Current TDS:
            <span class="inline-flex items-stretch rounded-lg border border-[#DCE8D8] bg-white overflow-hidden">
              <input id="tdsTestInput" type="number" step="1" min="0" max="20000" value="${esc(state.tdsTestVal)}" placeholder="e.g. 1200" class="w-24 px-2 py-1.5 text-xs outline-none tabular-nums" />
              <span class="px-2 py-1.5 bg-[#EDF4EB] border-l border-[#DCE8D8] text-[#4F6B57] font-bold">ppm</span>
            </span>
          </label>
          <label class="flex items-center gap-1.5 font-semibold text-[#123524]">Liquid Vol:
            <span class="inline-flex items-stretch rounded-lg border border-[#DCE8D8] bg-white overflow-hidden">
              <input id="dilVolInput" type="number" step="1" min="1" max="10000" value="${esc(state.dilVolL)}" class="w-20 px-2 py-1.5 text-xs outline-none tabular-nums" />
              <span class="px-2 py-1.5 bg-[#EDF4EB] border-l border-[#DCE8D8] text-[#4F6B57] font-bold">L</span>
            </span>
          </label>
          <label class="flex items-center gap-1.5 font-semibold text-[#123524]">Water TDS:
            <span class="inline-flex items-stretch rounded-lg border border-[#DCE8D8] bg-white overflow-hidden">
              <input id="dilWaterTdsInput" type="number" step="1" min="0" max="5000" value="${esc(state.dilWaterTds)}" class="w-20 px-2 py-1.5 text-xs outline-none tabular-nums" />
              <span class="px-2 py-1.5 bg-[#EDF4EB] border-l border-[#DCE8D8] text-[#4F6B57] font-bold">ppm</span>
            </span>
          </label>
          <span id="tdsTestBadge">${tdsBadge(state.tdsTestVal, state.tdsTestSid)}</span>
        </div>
        <div id="tdsTestBar">${tdsMeterBar(state.tdsTestVal, state.tdsTestSid)}</div>
        <div id="tdsTestDilution">${renderDilutionBox(state.tdsTestSid, state.tdsTestVal, state.dilVolL, state.dilWaterTds)}</div>
        <div id="tdsTestNotif">${renderNotifCard(state.tdsTestSid, state.tdsTestVal, null, state.tdsNotifLang, true, state.dilVolL, state.dilWaterTds)}</div>
      </div>
    </section>
  `;
}

function renderAdmin() {
  return `
    <div class="space-y-4">
      <section class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm space-y-2 text-xs">
        <h2 class="text-base font-extrabold text-[#123524]">ℹ️ Project Overview (Admin / Academic View)</h2>
        <p><b>Banana2Bio IoT</b> — IoT-Enabled Decentralized Banana Bio-Fertilizer &amp; Quality Platform (Team Quad Core, AITAM).</p>
        <p><b>Process:</b> Submerged aqueous fermentation (NOT osmosis or dry osmotic sap extraction) for 12–15 days, kept separate from target crop stage (Months 1–10).</p>
        <p><b>Honesty Guardrails:</b> Profiles are N/K-leaning with low soluble P until verified by Lab Ion Assay (never output 19-19-19). Machine learning training stays locked until ≥20 real batches and ≥200 real sensor readings are collected.</p>
      </section>
      <section class="rounded-2xl bg-white border border-[#DCE8D8] p-4 shadow-sm space-y-3">
        <h2 class="text-sm font-extrabold text-[#123524]">🧫 Lab Ion Verification (Default: Pending Lab Assay)</h2>
        <form id="assayForm" class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Batch Type</span>
            <select name="sampleId" class="w-full px-2.5 py-1.5 rounded-lg border border-[#DCE8D8] bg-[#F8FBF7]">${RECIPES.map((r) => `<option value="${r.id}">${r.short}</option>`).join('')}</select>
          </label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">N (mg/L)</span><input name="nitrateAmmoniumN" type="number" min="0" max="100000" step="0.1" class="w-full px-2.5 py-1.5 rounded-lg border border-[#DCE8D8] bg-[#F8FBF7]" /></label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Soluble P (mg/L)</span><input name="solubleP" type="number" min="0" max="100000" step="0.1" class="w-full px-2.5 py-1.5 rounded-lg border border-[#DCE8D8] bg-[#F8FBF7]" /></label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">K+ (mg/L)</span><input name="potassiumK" type="number" min="0" max="100000" step="0.1" class="w-full px-2.5 py-1.5 rounded-lg border border-[#DCE8D8] bg-[#F8FBF7]" /></label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Na+ (mg/L)</span><input name="sodiumNa" type="number" min="0" max="100000" step="0.1" class="w-full px-2.5 py-1.5 rounded-lg border border-[#DCE8D8] bg-[#F8FBF7]" /></label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Cl− (mg/L)</span><input name="chlorideCl" type="number" min="0" max="100000" step="0.1" class="w-full px-2.5 py-1.5 rounded-lg border border-[#DCE8D8] bg-[#F8FBF7]" /></label>
          <label class="space-y-1"><span class="font-semibold text-[#4F6B57]">Lab Name</span><input name="labName" placeholder="Accredited lab" class="w-full px-2.5 py-1.5 rounded-lg border border-[#DCE8D8] bg-[#F8FBF7]" /></label>
          <div class="flex items-end"><button type="submit" class="w-full py-1.5 rounded-lg bg-emerald-700 text-white font-bold">Save Assay</button></div>
        </form>
        ${state.labAssays.length ? `<table class="w-full text-xs text-left"><thead class="border-b border-[#DCE8D8]"><tr><th class="py-1">Batch</th><th>N</th><th>P</th><th>K+</th><th>Na+</th><th>Cl−</th><th>Lab</th></tr></thead><tbody>${state.labAssays.map((a) => `<tr class="border-b border-[#EDF4EB]"><td class="py-1">${recipeOf(a.sampleId).short}</td><td>${a.nitrateAmmoniumN ?? '—'}</td><td>${a.solubleP ?? '—'}</td><td>${a.potassiumK ?? '—'}</td><td>${a.sodiumNa ?? '—'}</td><td>${a.chlorideCl ?? '—'}</td><td>${esc(a.labName || '')}</td></tr>`).join('')}</tbody></table>` : '<p class="text-xs text-[#5B7562]">Pending Lab Assay — no verified ion assays entered yet.</p>'}
      </section>
    </div>
  `;
}

function renderAiPopup() {
  return `
    <div class="fixed bottom-4 right-4 z-50 no-print">
      ${state.aiOpen ? `<div class="hub-bg w-[340px] sm:w-[370px] rounded-2xl border border-emerald-700/30 shadow-2xl overflow-hidden mb-2 flex flex-col max-h-[500px]">
        <div class="flex items-center justify-between px-4 py-2.5 text-white" style="background:linear-gradient(135deg,#123D24,#2E7D32);">
          <div class="text-xs font-extrabold">✨ Banana2Bio AI &amp; Voice</div>
          <div class="flex items-center gap-2">
            <select id="aiLangSel" class="text-[11px] font-bold rounded px-1.5 py-0.5 text-[#123524] bg-white">
              <option value="en-IN" ${state.aiLang === 'en-IN' ? 'selected' : ''}>EN</option>
              <option value="te-IN" ${state.aiLang === 'te-IN' ? 'selected' : ''}>తెలుగు</option>
            </select>
            <button id="aiCloseBtn" class="text-white/90 font-bold text-sm">✕</button>
          </div>
        </div>
        <div id="aiMsgs" class="p-3 space-y-2 overflow-y-auto flex-1 text-xs">
          ${state.aiMessages.map((m) => `<div class="${m.role === 'user' ? 'bg-emerald-700 text-white ml-8' : 'bg-white text-[#143322] border border-[#DCE8D8] mr-6'} rounded-xl px-3 py-2 shadow-sm">${esc(m.text)}</div>`).join('')}
        </div>
        <form id="aiForm" class="p-2 bg-white border-t border-[#DCE8D8] flex items-center gap-1.5">
          <button type="button" id="aiMicBtn" class="px-2.5 py-1.5 rounded-lg text-xs font-bold ${state.listening ? 'bg-red-600 text-white' : 'bg-emerald-100 text-emerald-900'}">${state.listening ? '⏹ Stop' : '🎤'}</button>
          <input id="aiInput" placeholder="${state.aiLang === 'te-IN' ? 'ఇక్కడ అడగండి...' : 'Ask about batches, fermentation...'}" class="flex-1 text-xs px-2.5 py-1.5 rounded-lg border border-[#DCE8D8] outline-none" />
          <button type="submit" class="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold">➤</button>
        </form>
      </div>` : ''}
      <div class="flex justify-end">
        <button id="aiFabBtn" class="w-13 h-13 w-12 h-12 rounded-full bg-emerald-700 hover:bg-emerald-800 text-white text-xl shadow-lg flex items-center justify-center border-2 border-white">✨</button>
      </div>
    </div>
  `;
}

function sendAiPrompt(text) {
  const q = String(text || '').trim();
  if (!q) return;
  state.aiMessages.push({ role: 'user', text: q });
  const ans = answerSellerQuestion(q, state.batchStates, state.aiLang);
  state.aiMessages.push({ role: 'assistant', text: ans });
  render();
  const box = document.getElementById('aiMsgs');
  if (box) box.scrollTop = box.scrollHeight;
  speakText(ans, state.aiLang);
}

function stopContinuousMic(submitNow) {
  clearTimeout(silenceTimer);
  silenceTimer = null;
  state.listening = false;
  try { rec?.stop(); } catch {}
  rec = null;
  if (submitNow) {
    const inp = document.getElementById('aiInput');
    const txt = (inp?.value || committedSpeech).trim();
    committedSpeech = '';
    if (txt) sendAiPrompt(txt);
    else render();
  } else {
    render();
  }
}

function startContinuousMic() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return showToast('Speech recognition is supported in Chrome or Edge.', 'err');
  committedSpeech = '';
  state.listening = true;
  render();

  const instance = new SR();
  instance.lang = state.aiLang;
  instance.continuous = true;
  instance.interimResults = true;
  rec = instance;

  const bumpSilence = () => {
    clearTimeout(silenceTimer);
    silenceTimer = setTimeout(() => {
      if (state.listening) stopContinuousMic(true);
    }, 4000);
  };

  instance.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const tr = e.results[i][0].transcript;
      if (e.results[i].isFinal) committedSpeech += tr + ' ';
      else interim += tr;
    }
    const inp = document.getElementById('aiInput');
    if (inp) inp.value = (committedSpeech + interim).trim();
    bumpSilence();
  };
  instance.onerror = (e) => {
    if (e.error === 'no-speech') return;
    stopContinuousMic(false);
    showToast(`Mic error: ${e.error}`, 'err');
  };
  instance.onend = () => {
    if (state.listening) {
      try { instance.start(); } catch {}
    }
  };
  try { instance.start(); } catch {}
}

function render() {
  const root = document.getElementById('root');
  if (publicBatchParam) {
    root.innerHTML = renderFarmerView();
    const fl = document.getElementById('farmerLangSel');
    if (fl) fl.onchange = () => { state.farmerLang = fl.value; render(); };
    const fp = document.getElementById('farmerPlayBtn');
    if (fp) fp.onclick = () => speakText(batchAudioScript(state.farmerBatch?.sampleId || 'SAMPLE_01', state.farmerLang), state.farmerLang);
    const fc = document.getElementById('fCrop'); if (fc) fc.onchange = () => { state.farmerCrop = fc.value; render(); };
    const fm = document.getElementById('fMode'); if (fm) fm.onchange = () => { state.farmerMode = fm.value; render(); };
    const fs = document.getElementById('fSoil'); if (fs) fs.onchange = () => { state.farmerSoil = fs.value; render(); };
    const ft = document.getElementById('fTank'); if (ft) ft.onchange = () => { state.farmerTankL = Math.max(1, Number(ft.value) || 15); render(); };
    return;
  }

  const tabs = [
    ['overview', '🏭 Overview'],
    ['procurement', '🌾 Procurement & ₹/L'],
    ['drums', '🛢️ Drums & Tasks'],
    ['qc', '📊 QC & Lock'],
    ['sales', '🍾 Bottling & Sales'],
    ['blynk', '📡 Sensors & Blynk']
  ];
  if (state.adminMode) tabs.push(['admin', 'ℹ️ Admin / Academic']);
  else if (state.tab === 'admin') state.tab = 'overview';

  const body =
    state.tab === 'overview' ? renderOverview() :
    state.tab === 'procurement' ? renderProcurement() :
    state.tab === 'drums' ? renderDrums() :
    state.tab === 'qc' ? renderQc() :
    state.tab === 'sales' ? renderSales() :
    state.tab === 'blynk' ? renderBlynk() :
    renderAdmin();

  const headerKpis = calcKpis();
  const headerAlerts = getActionAlerts(headerKpis);

  root.innerHTML = `
    <div class="max-w-7xl mx-auto p-3 sm:p-5 space-y-4">
      <header class="rounded-2xl p-4 sm:p-5 text-white shadow-md" style="background:linear-gradient(135deg,#123D24 0%,#1F6030 55%,#347C3D 100%);">
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <span class="inline-block text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-white/15 border border-white/25 mb-1">
              Seller-Only Production Control Room
            </span>
            <h1 class="text-xl sm:text-2xl font-extrabold tracking-tight">🌿 Banana2Bio Seller Hub</h1>
            <p class="text-xs sm:text-sm opacity-90 mt-0.5">End-to-end submerged aqueous fermentation — Team Quad Core · AITAM</p>
          </div>
          <div class="flex flex-wrap items-center gap-2 text-xs">
            <button type="button" data-open-alerts="1" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border font-bold ${headerAlerts.length ? 'bg-amber-400/20 border-amber-200/60 text-white hover:bg-amber-400/30' : 'bg-white/10 border-white/25 text-white hover:bg-white/20'}">
              <span>🔔 Alerts</span>
              <span class="px-1.5 py-0.5 rounded-full bg-white/20 text-[11px] tabular-nums">${headerAlerts.length}</span>
            </button>
            ${state.user
              ? `<span class="px-3 py-1.5 rounded-xl bg-white/15 border border-white/25 font-semibold">👤 ${esc(state.user.email || state.user.displayName)}</span>
                 <button id="signOutBtn" class="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/25 font-bold">Sign out</button>`
              : `<button id="signInBtn" class="px-3.5 py-1.5 rounded-xl bg-white text-[#123D24] font-extrabold shadow-sm">Sign in with Google</button>`}
            <label class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 border border-white/25 cursor-pointer font-semibold">
              <input id="adminToggle" type="checkbox" ${state.adminMode ? 'checked' : ''} class="accent-emerald-400" /> Admin
            </label>
          </div>
        </div>
        <nav class="flex gap-1.5 overflow-x-auto whitespace-nowrap mt-4 pb-1">
          ${tabs.map(([id, label]) => `<button data-tab="${id}" class="px-3.5 py-2 rounded-xl text-xs font-bold transition ${state.tab === id ? 'bg-white text-[#123D24] shadow-sm' : 'bg-white/10 text-white hover:bg-white/20'}">${label}</button>`).join('')}
        </nav>
      </header>

      ${state.authWarning === 'popup' ? `<div class="rounded-xl bg-amber-50 border border-amber-300 px-4 py-3 text-xs text-amber-900 flex items-center justify-between flex-wrap gap-2">
        <span>Popup sign-in was blocked in this preview window. Open in a full browser tab to sign in and save data.</span>
        <a href="${esc(window.location.href)}" target="_blank" rel="noopener noreferrer" class="px-3 py-1.5 rounded-lg bg-amber-700 text-white font-bold">Open in Browser to Sign In</a>
      </div>` : ''}

      ${state.toast ? `<div class="rounded-xl border px-4 py-2.5 text-xs font-bold ${state.toast.type === 'err' ? 'bg-red-50 border-red-200 text-red-800' : 'bg-emerald-50 border-emerald-200 text-emerald-900'}">${esc(state.toast.msg)}</div>` : ''}

      ${!state.user ? `<div class="rounded-xl bg-white border border-[#DCE8D8] px-4 py-2.5 text-xs text-[#334E3A]">
        Explore every page freely. <b>Sign in with Google</b> (automatically prompted when you save your first record) to persist your real seller logs, Blynk connection, and approved bottle QR stickers.
      </div>` : ''}

      <main class="space-y-4 min-w-0">${body}</main>
    </div>
    ${renderAlertsPopup(headerAlerts, headerKpis)}
    ${renderAiPopup()}
  `;

  bindEvents();
}

function bindEvents() {
  document.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { state.tab = b.dataset.tab; render(); }; });
  document.querySelectorAll('[data-goto]').forEach((b) => { b.onclick = () => { state.tab = b.dataset.goto; render(); }; });
  document.querySelectorAll('[data-open-alerts]').forEach((b) => {
    b.onclick = () => {
      if (getActionAlerts(calcKpis()).length === 0) return showToast('All clear — no action alerts today!');
      state.alertsOpen = true;
      render();
    };
  });
  const closeAlerts = () => { state.alertsOpen = false; render(); };
  const acb = document.getElementById('alertsCloseBtn');
  if (acb) acb.onclick = closeAlerts;
  const aob = document.getElementById('alertsOkBtn');
  if (aob) aob.onclick = closeAlerts;
  const abg = document.getElementById('alertsBackdrop');
  if (abg) abg.onclick = (e) => { if (e.target === abg) closeAlerts(); };
  const agb = document.getElementById('alertsGoBlynk');
  if (agb) agb.onclick = () => { state.alertsOpen = false; state.tab = 'blynk'; render(); };

  const at = document.getElementById('adminToggle');
  if (at) at.onchange = () => { state.adminMode = at.checked; render(); };
  const si = document.getElementById('signInBtn');
  if (si) si.onclick = () => ensureSignedIn().catch(() => {});
  const so = document.getElementById('signOutBtn');
  if (so) so.onclick = () => signOut(auth).catch(() => {});

  // Delete buttons with inline 2-click confirm (no window.confirm!)
  document.querySelectorAll('[data-del-col]').forEach((b) => {
    b.onclick = async () => {
      const col = b.dataset.delCol;
      const id = b.dataset.delId;
      const key = `${col}:${id}`;
      if (state.confirmKey !== key) {
        state.confirmKey = key;
        b.textContent = 'Confirm?';
        setTimeout(() => { if (state.confirmKey === key) { state.confirmKey = ''; render(); } }, 3500);
        return;
      }
      state.confirmKey = '';
      try {
        await ensureSignedIn();
        await deleteDoc(doc(db, col, id));
        showToast('Entry deleted.');
      } catch (err) {
        showToast(err.message || 'Delete failed.', 'err');
      }
    };
  });

  // Procurement form
  const pf = document.getElementById('procForm');
  if (pf) pf.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const u = await ensureSignedIn();
      const fd = new FormData(pf);
      const supplier = String(fd.get('supplier') || '').trim();
      if (!supplier) return showToast('Enter a supplier name.', 'err');
      const dist = Number(fd.get('distanceKm')) || 0;
      await addDoc(collection(db, 'procurement'), {
        ownerId: u.uid,
        date: todayISO(),
        supplier,
        distanceKm: dist,
        material: String(fd.get('material')),
        quantity: Number(fd.get('quantity')) || 0,
        unit: String(fd.get('unit') || 'kg'),
        costInr: Number(fd.get('costInr')) || 0,
        batchId: String(fd.get('batchId') || '').trim().toUpperCase(),
        createdAt: nowIso()
      });
      showToast(dist > 25 ? 'Saved! Note: distance > 25 km may raise transport cost toward ₹2–₹9/kg.' : 'Procurement entry saved.');
    } catch (err) { showToast(err.message || 'Could not save procurement entry.', 'err'); }
  };

  const expP = document.getElementById('expProcCsv');
  if (expP) expP.onclick = () => downloadCsv('banana2bio_procurement.csv', state.procurement);
  const expS = document.getElementById('expSalesCsv');
  if (expS) expS.onclick = () => downloadCsv('banana2bio_sales.csv', state.orders);

  // Consumables forms
  document.querySelectorAll('.consForm').forEach((f) => {
    f.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const u = await ensureSignedIn();
        const fd = new FormData(f);
        const name = f.dataset.name;
        const docId = `${u.uid}_${name.replace(/[^a-zA-Z0-9]+/g, '_')}`;
        await setDoc(doc(db, 'consumables', docId), {
          ownerId: u.uid,
          itemName: name,
          category: f.dataset.cat,
          quantity: Math.max(0, Number(fd.get('qty')) || 0),
          unit: f.dataset.unit,
          lowThreshold: Math.max(0, Number(fd.get('low')) || 0),
          updatedAt: nowIso()
        }, { merge: true });
        showToast(`Updated ${name} stock.`);
      } catch (err) { showToast(err.message, 'err'); }
    };
  });

  // Drum scaling & creation
  const ssel = document.getElementById('scaleSidSel');
  if (ssel) ssel.onchange = () => { state.scaleSid = ssel.value; render(); };
  document.querySelectorAll('[data-scale]').forEach((b) => { b.onclick = () => { state.scaleL = Number(b.dataset.scale); render(); }; });
  const cl = document.getElementById('customLInput');
  if (cl) cl.onchange = () => { state.customL = Math.max(1, Number(cl.value) || 25); render(); };

  const df = document.getElementById('drumForm');
  if (df) df.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const u = await ensureSignedIn();
      const fd = new FormData(df);
      const vol = state.scaleL === 0 ? state.customL : state.scaleL;
      const did = String(fd.get('drumId')).trim().toUpperCase();
      const bid = String(fd.get('batchId')).trim().toUpperCase();
      const baselineWaterTds = fd.get('baselineWaterTds') ? Number(fd.get('baselineWaterTds')) : 0;
      const prev = state.batchStates[state.scaleSid] || {};
      if (!/^[A-Z0-9_-]{1,40}$/.test(did) || !/^[A-Z0-9_-]{1,64}$/.test(bid)) {
        return showToast('Drum ID and Batch ID must use only letters, numbers, _ or -.', 'err');
      }
      if (vol <= 0 || vol > 10000) {
        return showToast('Drum volume must be between 1 and 10,000 L.', 'err');
      }
      if (baselineWaterTds < 0 || baselineWaterTds > 20000) {
        return showToast('Baseline water TDS must be between 0 and 20,000 ppm.', 'err');
      }
      if ((prev.qcStatus === 'REJECTED' || prev.qcStatus === 'HOLD') && bid === prev.batchId) {
        return showToast(`Use a NEW Batch ID — previous batch ${prev.batchId} is ${prev.qcStatus}.`, 'err');
      }
      await addDoc(collection(db, 'drums'), {
        ownerId: u.uid,
        drumId: did,
        batchId: bid,
        sampleId: state.scaleSid,
        volumeL: vol,
        baselineWaterTds,
        startDate: todayISO(),
        targetDays: Math.floor(Number(fd.get('targetDays')) || 14),
        status: 'FERMENTING',
        notes: '',
        createdAt: nowIso()
      });
      await setDoc(doc(db, 'batchStates', `${u.uid}_${state.scaleSid}`), {
        ownerId: u.uid,
        sampleId: state.scaleSid,
        batchId: bid,
        qcStatus: 'PENDING',
        bottlingLocked: true,
        qcReason: '',
        latestPh: null,
        latestTds: null,
        lastSource: 'manual',
        bottlingDate: '',
        isPublicApproved: false,
        updatedAt: nowIso()
      }, { merge: true });
      showToast(`Started ${vol} L drum (${bid}).`);
    } catch (err) { showToast(err.message, 'err'); }
  };

  document.querySelectorAll('[data-drum-status]').forEach((sel) => {
    sel.onchange = async () => {
      try {
        await ensureSignedIn();
        await updateDoc(doc(db, 'drums', sel.dataset.drumStatus), { status: sel.value });
        showToast(`Drum status updated to ${sel.value}.`);
      } catch (err) { showToast(err.message, 'err'); }
    };
  });

  // Daily tasks
  document.querySelectorAll('.taskForm').forEach((f) => {
    f.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const u = await ensureSignedIn();
        const fd = new FormData(f);
        const did = f.dataset.drum;
        await setDoc(doc(db, 'dailyTasks', `${u.uid}_${did}_${todayISO()}`), {
          ownerId: u.uid,
          drumId: did,
          taskDate: todayISO(),
          stirred: Boolean(fd.get('stirred')),
          solidsSubmerged: Boolean(fd.get('solidsSubmerged')),
          kahmSkimmed: Boolean(fd.get('kahmSkimmed')),
          ventChecked: Boolean(fd.get('ventChecked')),
          note: String(fd.get('note') || '').trim(),
          updatedAt: nowIso()
        });
        showToast(`Saved daily check for ${did}.`);
      } catch (err) { showToast(err.message, 'err'); }
    };
  });

  // QC Forms & Safety Locks
  document.querySelectorAll('.qcForm').forEach((f) => {
    f.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const u = await ensureSignedIn();
        const sid = f.dataset.sid;
        const fd = new FormData(f);
        const prev = state.batchStates[sid] || {};
        const ph = fd.get('ph') !== '' ? Number(fd.get('ph')) : (prev.latestPh ?? null);
        const tds = fd.get('tds') !== '' ? Number(fd.get('tds')) : (prev.latestTds ?? null);
        const tag = String(fd.get('tag') || '');
        const bid = String(fd.get('batchId') || prev.batchId || `${sid}-001`).trim().toUpperCase();
        if (!/^[A-Z0-9_-]{1,64}$/.test(bid)) {
          return showToast('Batch ID must use only letters, numbers, _ or -.', 'err');
        }

        let qcStatus = prev.qcStatus || 'PENDING';
        let qcReason = prev.qcReason || '';
        let bottlingLocked = Boolean(prev.bottlingLocked);
        let qcResult = 'SAFE_ACTIVE';

        const outOfBounds = (ph !== null && (ph < 3.8 || ph > 8.0)) || (tds !== null && (tds < 0 || tds > 2500));
        const hasBothSafe = ph !== null && tds !== null && !outOfBounds;
        if (tag.startsWith('REJ:')) {
          qcStatus = 'REJECTED';
          qcReason = tag.slice(4);
          bottlingLocked = true;
          qcResult = 'REJECTED';
        } else if (outOfBounds && qcStatus !== 'REJECTED') {
          qcStatus = 'HOLD';
          qcReason = 'pH/TDS outside safe range (3.8–8.0 / ≤ 2500 ppm)';
          bottlingLocked = true;
          qcResult = 'HOLD';
        } else if (tag.startsWith('SAFE:') && qcStatus === 'HOLD' && !hasBothSafe) {
          return showToast('Enter BOTH safe pH (3.8–8.0) and safe TDS (0–2500 ppm) readings to clear HOLD.', 'err');
        } else if (tag.startsWith('SAFE:') && qcStatus !== 'REJECTED') {
          qcStatus = 'SAFE_ACTIVE';
          qcReason = tag.slice(5);
          bottlingLocked = false;
        } else if (qcStatus === 'REJECTED') {
          if (bid !== prev.batchId) {
            return showToast(`Previous batch ${prev.batchId} is REJECTED — click Reset Batch to start a fresh batch ID.`, 'err');
          }
          qcResult = 'REJECTED';
        } else if (qcStatus === 'HOLD') {
          qcResult = 'HOLD';
        }

        const batch = writeBatch(db);
        if (tag.startsWith('REJ:')) {
          const tombRef = doc(db, 'rejectedBatches', `${u.uid}_${bid}`);
          const tombSnap = await getDoc(tombRef);
          if (!tombSnap.exists()) {
            batch.set(tombRef, {
              ownerId: u.uid, batchId: bid, sampleId: sid, reason: qcReason, createdAt: nowIso()
            });
          }
        }
        const readingRef = doc(collection(db, 'readings'));
        batch.set(readingRef, {
          ownerId: u.uid, sampleId: sid, batchId: bid, ph, tds,
          source: 'manual', qcTag: tag ? tag.slice(tag.indexOf(':') + 1) : 'Manual reading',
          qcResult, recordedAt: nowIso()
        });
        batch.set(doc(db, 'batchStates', `${u.uid}_${sid}`), {
          ownerId: u.uid, sampleId: sid, batchId: bid, qcStatus, bottlingLocked, qcReason,
          latestPh: ph, latestTds: tds, lastSource: 'manual',
          bottlingDate: prev.bottlingDate || '',
          isPublicApproved: qcStatus === 'APPROVED' && !bottlingLocked,
          updatedAt: nowIso()
        }, { merge: true });
        await batch.commit();
        showToast(
          qcStatus === 'REJECTED'
            ? `⛔ Auto-Reject triggered: ${bid} is permanently REJECTED & LOCKED.`
            : qcStatus === 'HOLD'
            ? `⚠️ Reading outside safe bounds — ${bid} placed on HOLD (LOCKED).`
            : `Saved reading for ${bid}.`
        );
      } catch (err) { showToast(err.message, 'err'); }
    };
  });

  document.querySelectorAll('[data-approve-sid]').forEach((b) => {
    b.onclick = async () => {
      try {
        const u = await ensureSignedIn();
        const sid = b.dataset.approveSid;
        const prev = state.batchStates[sid] || {};
        if (prev.qcStatus === 'REJECTED') return showToast('Cannot approve a REJECTED batch.', 'err');
        const rel = evaluateRelays({ ...prev, qcStatus: 'SAFE_ACTIVE', bottlingLocked: false });
        if (!rel.unlocked) {
          return showToast(`Cannot approve yet — ${rel.reasons.join('; ')}.`, 'err');
        }
        await setDoc(doc(db, 'batchStates', `${u.uid}_${sid}`), {
          ownerId: u.uid, sampleId: sid, batchId: prev.batchId || `${sid}-001`,
          qcStatus: 'APPROVED', bottlingLocked: false, bottlingDate: todayISO(),
          isPublicApproved: true, updatedAt: nowIso()
        }, { merge: true });
        showToast(`✅ ${recipeOf(sid).short} marked APPROVED — QR sticker unlocked!`);
      } catch (err) { showToast(err.message, 'err'); }
    };
  });

  document.querySelectorAll('[data-reset-qc]').forEach((b) => {
    b.onclick = async () => {
      try {
        const u = await ensureSignedIn();
        const sid = b.dataset.resetQc;
        const prev = state.batchStates[sid] || {};
        const leavingLocked = prev.qcStatus === 'REJECTED' || prev.qcStatus === 'HOLD';
        const suffix = `${new Date().getHours().toString().padStart(2, '0')}${new Date().getMinutes().toString().padStart(2, '0')}`;
        const nextBatchId = leavingLocked
          ? `${String(prev.batchId || sid).slice(0, 50)}-N${suffix}`
          : (prev.batchId || `${sid}-001`);
        await setDoc(doc(db, 'batchStates', `${u.uid}_${sid}`), {
          ownerId: u.uid, sampleId: sid, batchId: nextBatchId,
          qcStatus: 'PENDING', bottlingLocked: true, qcReason: '',
          latestPh: leavingLocked ? null : (prev.latestPh ?? null),
          latestTds: leavingLocked ? null : (prev.latestTds ?? null),
          lastSource: 'manual', bottlingDate: '',
          isPublicApproved: false, updatedAt: nowIso()
        }, { merge: true });
        showToast(leavingLocked ? `Started fresh batch ${nextBatchId} (PENDING — locked until safe pH & TDS are logged).` : `Reset ${recipeOf(sid).short} to PENDING (locked until safe readings are logged).`);
      } catch (err) { showToast(err.message, 'err'); }
    };
  });

  // Bottling run (with hard QC/batchId lock!)
  const bf = document.getElementById('bottleForm');
  if (bf) bf.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const u = await ensureSignedIn();
      const fd = new FormData(bf);
      const sid = String(fd.get('sampleId'));
      const bid = String(fd.get('batchId')).trim().toUpperCase();
      const bs = state.batchStates[sid];
      if (!bs) {
        return showToast(`Log a safe QC reading for ${recipeOf(sid).short} first before bottling.`, 'err');
      }
      if (bs.batchId !== bid) {
        return showToast(`Batch ID mismatch: active unlocked batch for ${recipeOf(sid).short} is ${bs.batchId}.`, 'err');
      }
      if (bs.qcStatus !== 'SAFE_ACTIVE' && bs.qcStatus !== 'APPROVED') {
        return showToast(`⛔ Bottling BLOCKED — ${recipeOf(sid).short} is ${bs.qcStatus || 'LOCKED'}.`, 'err');
      }
      if (bs.bottlingLocked) {
        return showToast(`⛔ Bottling BLOCKED — ${bid} safety lock is active.`, 'err');
      }
      if (bs.latestPh === null || bs.latestPh === undefined || bs.latestTds === null || bs.latestTds === undefined) {
        return showToast(`⛔ Bottling BLOCKED — record both pH and TDS readings for ${bid} first.`, 'err');
      }
      if (bs.latestPh < 3.8 || bs.latestPh > 8.0 || bs.latestTds < 0 || bs.latestTds > 2500) {
        return showToast(`⛔ Bottling BLOCKED — ${bid} pH/TDS is outside safe range.`, 'err');
      }
      const b500 = Math.max(0, Math.floor(Number(fd.get('b500')) || 0));
      const b1 = Math.max(0, Math.floor(Number(fd.get('b1')) || 0));
      const b5 = Math.max(0, Math.floor(Number(fd.get('b5')) || 0));
      const strainedL = Math.round((b500 * 0.5 + b1 * 1.0 + b5 * 5.0) * 100) / 100;
      const drumL = Number(fd.get('drumVolumeL')) || 100;
      if (strainedL <= 0) return showToast('Enter at least 1 bottled unit.', 'err');
      if (strainedL > drumL * 1.05) return showToast(`Bottled volume (${strainedL} L) exceeds drum volume (${drumL} L).`, 'err');
      const lossPct = Math.round((Math.max(0, drumL - strainedL) / drumL) * 1000) / 10;

      await addDoc(collection(db, 'bottlingRuns'), {
        ownerId: u.uid, bottlingDate: todayISO(), batchId: bid,
        sampleId: sid, drumVolumeL: drumL, strainedL, lossPct, b500, b1, b5,
        bestBeforeDate: addDaysISO(todayISO(), 90), costInr: Number(fd.get('costInr')) || 0, createdAt: nowIso()
      });
      await setDoc(doc(db, 'batchStates', `${u.uid}_${sid}`), {
        ownerId: u.uid, sampleId: sid, batchId: bid,
        qcStatus: bs.qcStatus, bottlingLocked: false,
        bottlingDate: todayISO(), updatedAt: nowIso()
      }, { merge: true });
      showToast(`Bottled ${strainedL} L (filtration loss: ${lossPct}%).`);
    } catch (err) { showToast(err.message, 'err'); }
  };

  // Buyer order (with oversell guard!)
  const of = document.getElementById('orderForm');
  if (of) of.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const u = await ensureSignedIn();
      const fd = new FormData(of);
      const sid = String(fd.get('sampleId'));
      const size = String(fd.get('bottleSize'));
      const qty = Math.max(1, Math.floor(Number(fd.get('quantity')) || 1));
      const price = Math.max(0, Number(fd.get('unitPriceInr')) || 0);
      const invRow = calcInventory().find((r) => r.sampleId === sid && r.size === size);
      if (invRow && invRow.made > 0 && qty > invRow.inStock) {
        return showToast(`Oversell blocked: only ${invRow.inStock} × ${size} in stock for ${recipeOf(sid).short}.`, 'err');
      }
      await addDoc(collection(db, 'orders'), {
        ownerId: u.uid, orderDate: todayISO(), buyerName: String(fd.get('buyerName')).trim(),
        village: String(fd.get('village') || '').trim(), crop: 'Banana', sampleId: sid,
        batchId: state.batchStates[sid]?.batchId || '', bottleSize: size, quantity: qty,
        litres: qty * (BOTTLE_LITRES[size] || 1), unitPriceInr: price, totalInr: qty * price,
        paymentStatus: String(fd.get('paymentStatus')), paymentMode: 'UPI', createdAt: nowIso()
      });
      showToast(`Saved order — ₹${(qty * price).toFixed(2)}.`);
    } catch (err) { showToast(err.message, 'err'); }
  };

  document.querySelectorAll('[data-pay-id]').forEach((b) => {
    b.onclick = async () => {
      try {
        await ensureSignedIn();
        await updateDoc(doc(db, 'orders', b.dataset.payId), { paymentStatus: 'Paid' });
        showToast('Marked Paid.');
      } catch (err) { showToast(err.message, 'err'); }
    };
  });

  // Disposals
  const dsf = document.getElementById('dispForm');
  if (dsf) dsf.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const u = await ensureSignedIn();
      const fd = new FormData(dsf);
      await addDoc(collection(db, 'disposals'), {
        ownerId: u.uid, disposalDate: todayISO(), sampleId: String(fd.get('sampleId')),
        batchId: String(fd.get('batchId')).trim().toUpperCase(), reason: String(fd.get('reason')),
        litresLost: 0, costLossInr: Number(fd.get('costLossInr')) || 0, method: 'Composted safely', createdAt: nowIso()
      });
      showToast('Rejected disposal logged.');
    } catch (err) { showToast(err.message, 'err'); }
  };

  const qrSel = document.getElementById('qrSidSel');
  if (qrSel) qrSel.onchange = () => { state.qrSelectedSid = qrSel.value; render(); };

  // Blynk form & actions (server-owned token)
  const blf = document.getElementById('blynkForm');
  if (blf) blf.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const fd = new FormData(blf);
      const res = await authFetch('/api/blynk/config', {
        method: 'POST',
        body: JSON.stringify({
          server: fd.get('server'), sampleId: fd.get('sampleId'), deviceId: fd.get('deviceId'),
          phPin: fd.get('phPin'), tdsPin: fd.get('tdsPin'), relayPin: fd.get('relayPin'), token: fd.get('token')
        })
      });
      state.blynkCfg = res;
      state.blynkMsg = 'Saved Blynk settings securely! Now click Check Blynk Connection or Sync Live Reading Now.';
      render();
    } catch (err) { showToast(err.message, 'err'); }
  };

  const bck = document.getElementById('blynkCheckBtn');
  if (bck) bck.onclick = async () => {
    try {
      const res = await authFetch('/api/blynk/check', { method: 'POST', body: '{}' });
      state.blynkMsg = res.message;
      render();
    } catch (err) { state.blynkMsg = err.message; render(); }
  };

  const bsy = document.getElementById('blynkSyncBtn');
  if (bsy) bsy.onclick = async () => {
    try {
      const pushRelay = Boolean(document.getElementById('pushRelayChk')?.checked);
      const res = await authFetch('/api/blynk/sync', { method: 'POST', body: JSON.stringify({ pushRelay }) });
      state.blynkMsg = res.message;
      render();
    } catch (err) { state.blynkMsg = err.message; render(); }
  };

  const bindCopyBtns = () => {
    document.querySelectorAll('[data-copy-msg]').forEach((btn) => {
      btn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(btn.dataset.copyMsg || '');
          showToast('Farmer notification copied — paste into SMS or WhatsApp.');
        } catch {
          showToast('Copy failed — long-press or select the text to copy.', 'err');
        }
      };
    });
  };
  bindCopyBtns();

  const tnl = document.getElementById('tdsNotifLangSel');
  if (tnl) tnl.onchange = () => { state.tdsNotifLang = tnl.value; render(); };

  const tts = document.getElementById('tdsTestSidSel');
  if (tts) tts.onchange = () => { state.tdsTestSid = tts.value; render(); };

  const refreshTdsTest = () => {
    const badgeEl = document.getElementById('tdsTestBadge');
    const barEl = document.getElementById('tdsTestBar');
    const dilEl = document.getElementById('tdsTestDilution');
    const notifEl = document.getElementById('tdsTestNotif');
    if (badgeEl) badgeEl.innerHTML = tdsBadge(state.tdsTestVal, state.tdsTestSid);
    if (barEl) barEl.innerHTML = tdsMeterBar(state.tdsTestVal, state.tdsTestSid);
    if (dilEl) dilEl.innerHTML = renderDilutionBox(state.tdsTestSid, state.tdsTestVal, state.dilVolL, state.dilWaterTds);
    if (notifEl) notifEl.innerHTML = renderNotifCard(state.tdsTestSid, state.tdsTestVal, null, state.tdsNotifLang, true, state.dilVolL, state.dilWaterTds);
    bindCopyBtns();
  };
  const tti = document.getElementById('tdsTestInput');
  if (tti) tti.oninput = () => { state.tdsTestVal = tti.value; refreshTdsTest(); };
  const dvi = document.getElementById('dilVolInput');
  if (dvi) dvi.oninput = () => { state.dilVolL = Number(dvi.value) || 0; refreshTdsTest(); };
  const dwi = document.getElementById('dilWaterTdsInput');
  if (dwi) dwi.oninput = () => { state.dilWaterTds = Math.max(0, Number(dwi.value) || 0); refreshTdsTest(); };

  // Lab Ion Assay form
  const af = document.getElementById('assayForm');
  if (af) af.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const u = await ensureSignedIn();
      const fd = new FormData(af);
      const numOrNull = (k) => (fd.get(k) !== '' && fd.get(k) !== null ? Number(fd.get(k)) : null);
      const nitrateAmmoniumN = numOrNull('nitrateAmmoniumN');
      const solubleP = numOrNull('solubleP');
      const potassiumK = numOrNull('potassiumK');
      const sodiumNa = numOrNull('sodiumNa');
      const chlorideCl = numOrNull('chlorideCl');
      const labName = String(fd.get('labName') || '').trim();
      const hasIon = [nitrateAmmoniumN, solubleP, potassiumK, sodiumNa, chlorideCl].some((v) => v !== null && !Number.isNaN(v));
      const status = labName && hasIon ? 'Verified Assay' : 'Pending Lab Assay';
      await addDoc(collection(db, 'labAssays'), {
        ownerId: u.uid, sampleId: String(fd.get('sampleId')), status,
        nitrateAmmoniumN, solubleP, potassiumK, sodiumNa, chlorideCl,
        labName, assayDate: todayISO(), createdAt: nowIso()
      });
      showToast(status === 'Verified Assay' ? 'Verified Lab Ion Assay recorded.' : 'Saved as Pending Lab Assay (enter lab name and at least one ion reading to verify).');
    } catch (err) { showToast(err.message, 'err'); }
  };

  // Floating AI & Voice popup
  const fab = document.getElementById('aiFabBtn');
  if (fab) fab.onclick = () => { state.aiOpen = !state.aiOpen; render(); };
  const acl = document.getElementById('aiCloseBtn');
  if (acl) acl.onclick = () => { stopContinuousMic(false); state.aiOpen = false; render(); };
  const al = document.getElementById('aiLangSel');
  if (al) al.onchange = () => { state.aiLang = al.value; render(); };
  const am = document.getElementById('aiMicBtn');
  if (am) am.onclick = () => { if (state.listening) stopContinuousMic(true); else startContinuousMic(); };
  const aif = document.getElementById('aiForm');
  if (aif) aif.onsubmit = (e) => {
    e.preventDefault();
    if (state.listening) return stopContinuousMic(true);
    const inp = document.getElementById('aiInput');
    sendAiPrompt(inp?.value || '');
  };
}

// Boot
if (publicBatchParam) {
  initFarmerView(publicBatchParam);
} else {
  render();
  onAuthStateChanged(auth, (user) => {
    state.user = user;
    state.authReady = true;
    if (user) {
      state.authWarning = '';
      attachListeners(user);
    } else {
      clearListeners();
      state.procurement = [];
      state.consumables = [];
      state.drums = [];
      state.dailyTasks = [];
      state.readings = [];
      state.batchStates = {};
      state.bottlingRuns = [];
      state.disposals = [];
      state.orders = [];
      state.labAssays = [];
    }
    render();
  });
}
