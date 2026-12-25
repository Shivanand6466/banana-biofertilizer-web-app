export const RECIPES = [
  {
    id: 'SAMPLE_01',
    short: 'Batch M1–3',
    name: 'Batch M1–3 – Establishment / Vegetative',
    stage: 'Months 1–3',
    tdsMin: 600,
    tdsMax: 800,
    phMin: 6.2,
    phMax: 6.8,
    profile: 'N- & K-leaning leaf batch, low soluble P — pair with basal P at planting.',
    baseMl: 500,
    ings: [
      ['Banana leaves', 75, 'g'],
      ['Banana pseudostem', 25, 'g'],
      ['Drumstick (moringa) leaves', 15, 'g'],
      ['Jaggery', 10, 'g'],
      ['Water', null, 'mL']
    ]
  },
  {
    id: 'SAMPLE_02',
    short: 'Batch M4–6',
    name: 'Batch M4–6 – Mid Growth & Preflowering',
    stage: 'Months 4–6',
    tdsMin: 900,
    tdsMax: 1200,
    phMin: 6.2,
    phMax: 6.8,
    profile: 'Balanced N + K bud batch (leaves, pseudostem & flower buds).',
    baseMl: 500,
    ings: [
      ['Banana leaves', 50, 'g'],
      ['Banana pseudostem', 50, 'g'],
      ['Banana flower buds', 10, 'g'],
      ['Jaggery', 10, 'g'],
      ['Water', null, 'mL']
    ]
  },
  {
    id: 'SAMPLE_03',
    short: 'Batch M7–8',
    name: 'Batch M7–8 – Shooting / Flowering',
    stage: 'Months 7–8',
    tdsMin: 1200,
    tdsMax: 1400,
    phMin: 6.2,
    phMax: 6.8,
    profile: 'High-K + Ca boost (pseudostem, bunch stalks & wood ash; 0 N from ash, raises pH).',
    baseMl: 500,
    ings: [
      ['Banana pseudostem', 80, 'g'],
      ['Banana bunch stalks', 30, 'g'],
      ['Measured wood ash', 5, 'g'],
      ['Jaggery', 10, 'g'],
      ['Water', null, 'mL']
    ]
  },
  {
    id: 'SAMPLE_04',
    short: 'Batch M9–10',
    name: 'Batch M9–10 – Fruit / Bunch Filling',
    stage: 'Months 9–10',
    tdsMin: 1400,
    tdsMax: 1600,
    phMin: 6.2,
    phMax: 6.8,
    profile: 'Potassium-dominant finishing feed (pseudostem & banana peels).',
    baseMl: 500,
    ings: [
      ['Banana pseudostem', 75, 'g'],
      ['Banana peels', 40, 'g'],
      ['Jaggery', 10, 'g'],
      ['Water', null, 'mL']
    ]
  }
];

export const QC_SAFE_TAGS = [
  'Sweet/Yeasty (Days 1–4)',
  'Tangy/Pickled/LAB (Days 5–10)',
  'Earthy/Mature (Days 11–15)',
  'Thin White Kahm Film (Skimmed & Submerged)'
];

export const QC_REJECT_TAGS = [
  'Rotten Egg / Sulfur',
  'Sharp Ammonia',
  'Sewage / Butyric',
  'Fuzzy Colored Mold (Green/Black/Blue)'
];

export const DEFAULT_CONSUMABLES = [
  { itemName: 'Jaggery', category: 'Raw Material', quantity: 0, unit: 'kg', lowThreshold: 5, unitCostInr: 55 },
  { itemName: 'Clean Wood Ash', category: 'Raw Material', quantity: 0, unit: 'kg', lowThreshold: 1, unitCostInr: 0 },
  { itemName: 'Bottles (500 mL)', category: 'Packaging', quantity: 0, unit: 'pcs', lowThreshold: 20, unitCostInr: 10 },
  { itemName: 'Bottles (1 L)', category: 'Packaging', quantity: 0, unit: 'pcs', lowThreshold: 20, unitCostInr: 14 },
  { itemName: 'Cans (5 L)', category: 'Packaging', quantity: 0, unit: 'pcs', lowThreshold: 10, unitCostInr: 45 },
  { itemName: 'Caps & Seals', category: 'Packaging', quantity: 0, unit: 'pcs', lowThreshold: 30, unitCostInr: 3 },
  { itemName: 'QR Sticker Labels', category: 'Packaging', quantity: 0, unit: 'pcs', lowThreshold: 30, unitCostInr: 2 }
];

export const BOTTLE_LITRES = { '500 mL': 0.5, '1 L': 1.0, '5 L': 5.0 };

export function recipeOf(sid) {
  return RECIPES.find((r) => r.id === sid) || RECIPES[0];
}

export function fmtQty(qty, unit, factor) {
  if (qty === null) return 'Fill to target drum level';
  const v = qty * factor;
  if (unit === 'g' && v >= 1000) return `${(v / 1000).toFixed(2)} kg`;
  return `${v.toFixed(1)} ${unit}`;
}

export function calcDayNum(startDateStr) {
  if (!startDateStr) return 1;
  const start = new Date(`${String(startDateStr).slice(0, 10)}T00:00:00`);
  const diff = Math.floor((Date.now() - start.getTime()) / 86400000) + 1;
  return Math.max(1, diff);
}

export function evaluateRelays(stateObj) {
  const q = stateObj || {};
  const status = q.qcStatus || 'PENDING';
  const locked = Boolean(q.bottlingLocked) || status === 'REJECTED' || status === 'HOLD';
  const ph = typeof q.latestPh === 'number' ? q.latestPh : null;
  const tds = typeof q.latestTds === 'number' ? q.latestTds : null;
  const pumpOn = tds !== null && tds > 2500;
  const reasons = [];
  if (locked) reasons.push(`QC lock (${status})`);
  if (ph === null || ph < 3.8 || ph > 8.0) reasons.push(ph === null ? 'pH missing' : `pH ${ph} out of 3.8–8.0`);
  if (tds === null || tds < 0 || tds > 2500) reasons.push(tds === null ? 'TDS missing' : `TDS ${tds} > 2500 ppm`);
  return { pumpOn, unlocked: reasons.length === 0, reasons };
}

export function tdsBatchStatusInfo(tdsVal, sampleId = 'SAMPLE_01') {
  const r = recipeOf(sampleId);
  if (tdsVal === null || tdsVal === undefined || tdsVal === '' || Number.isNaN(Number(tdsVal))) {
    return { key: 'none', label: 'NO READING', detail: `Target ${r.tdsMin}–${r.tdsMax} ppm · Sync ESP32 or enter a TDS reading`, cls: 'bg-[#EEF3EC] text-[#5B7562]', barCls: 'bg-[#CBD8C7]', pct: 0, min: r.tdsMin, max: r.tdsMax };
  }
  const v = Number(tdsVal);
  const pct = Math.max(0, Math.min(100, Math.round((v / 3000) * 100)));
  if (v < 0 || v > 2500) {
    return { key: 'critical', label: '⛔ ABOVE SAFE LIMIT', detail: `${v} ppm exceeds 2500 ppm safety limit (target ${r.tdsMin}–${r.tdsMax} ppm) — HOLD & Dilution Pump ON`, cls: 'bg-red-100 text-red-800 border border-red-200', barCls: 'bg-red-600', pct, min: r.tdsMin, max: r.tdsMax };
  }
  if (v > r.tdsMax) {
    return { key: 'above', label: `🟡 ABOVE TARGET (> ${r.tdsMax})`, detail: `${v} ppm is above ${r.short} target (${r.tdsMin}–${r.tdsMax} ppm) — dilute to bring inside interval`, cls: 'bg-amber-100 text-amber-900 border border-amber-200', barCls: 'bg-amber-500', pct, min: r.tdsMin, max: r.tdsMax };
  }
  if (v < r.tdsMin) {
    return { key: 'below', label: `🔵 BELOW TARGET (< ${r.tdsMin})`, detail: `${v} ppm is below ${r.short} target (${r.tdsMin}–${r.tdsMax} ppm) — continue fermentation or check concentration`, cls: 'bg-sky-100 text-sky-900 border border-sky-200', barCls: 'bg-sky-500', pct, min: r.tdsMin, max: r.tdsMax };
  }
  return { key: 'ok', label: `✅ ON TARGET (${r.tdsMin}–${r.tdsMax})`, detail: `${v} ppm is right inside ${r.short} target (${r.tdsMin}–${r.tdsMax} ppm)`, cls: 'bg-emerald-100 text-emerald-800 border border-emerald-200', barCls: 'bg-emerald-600', pct, min: r.tdsMin, max: r.tdsMax };
}

export function phTargetInfo(phVal, sampleId = 'SAMPLE_01') {
  const r = recipeOf(sampleId);
  if (phVal === null || phVal === undefined || phVal === '' || Number.isNaN(Number(phVal))) {
    return { key: 'none', label: `Target pH ${r.phMin}–${r.phMax}`, cls: 'bg-[#EEF3EC] text-[#5B7562]' };
  }
  const p = Number(phVal);
  if (p < 3.8 || p > 8.0) {
    return { key: 'critical', label: `⛔ pH ${p} (Unsafe)`, cls: 'bg-red-100 text-red-800 border border-red-200' };
  }
  if (p < r.phMin) {
    return { key: 'below', label: `pH ${p} (< ${r.phMin})`, cls: 'bg-sky-100 text-sky-900 border border-sky-200' };
  }
  if (p > r.phMax) {
    return { key: 'above', label: `pH ${p} (> ${r.phMax})`, cls: 'bg-amber-100 text-amber-900 border border-amber-200' };
  }
  return { key: 'ok', label: `✅ pH ${p} On Target`, cls: 'bg-emerald-100 text-emerald-800 border border-emerald-200' };
}

export function calculateDilution(sampleId, crop, soilType, tankLiters, mode, tdsVal) {
  const r = recipeOf(sampleId);
  const baseFoliar = { Banana: 15, Paddy: 12, Vegetables: 10, Chilli: 10, Pulses: 8 }[crop] || 10;
  const baseDrench = { Banana: 30, Paddy: 25, Vegetables: 20, Chilli: 20, Pulses: 15 }[crop] || 20;
  let mlPerL = mode === 'Soil Drench' ? baseDrench : baseFoliar;
  const warnings = [];
  if (typeof tdsVal === 'number' && tdsVal > r.tdsMax) {
    mlPerL = Math.round(mlPerL * 0.75 * 10) / 10;
    warnings.push(`TDS (${tdsVal} ppm) is above ${r.short} target (${r.tdsMin}–${r.tdsMax} ppm) — dose reduced by 25% to prevent leaf burn.`);
  } else if (typeof tdsVal === 'number' && tdsVal < r.tdsMin) {
    warnings.push(`TDS (${tdsVal} ppm) is below ${r.short} target (${r.tdsMin}–${r.tdsMax} ppm) — batch may be weaker/dilute.`);
  }
  if (sampleId === 'SAMPLE_03' && soilType === 'Alkaline (pH > 7.5)') {
    warnings.push('Avoid high-ash Batch M7–8 on alkaline soils (pH > 7.5) — extra alkalinity locks out Fe, Zn & P.');
  }
  if (sampleId === 'SAMPLE_01') {
    warnings.push('Batch M1–3 is low in soluble P — pair with basal phosphorus at planting.');
  }
  warnings.push('Apply foliar sprays early morning (6–9 AM) or late evening (after 4:30 PM). Avoid midday sun and open blossoms.');
  return {
    mlPerL,
    totalMl: Math.round(mlPerL * tankLiters),
    warnings
  };
}

// Mass-balance dilution helper: C1*V1 + Cw*Vw = Ctarget*(V1 + Vw)
// => Vw = V1 * (C1 - Ctarget) / (Ctarget - Cw)
export function calculateDilutionWater(sampleId, currentTds, volumeL = 100, waterTds = 0) {
  const r = recipeOf(sampleId);
  const v1 = Math.max(0, Number(volumeL) || 0);
  const cw = Math.max(0, Number(waterTds) || 0);
  const hasTds = currentTds !== null && currentTds !== undefined && currentTds !== '' && !Number.isNaN(Number(currentTds));
  const c1 = hasTds ? Number(currentTds) : null;
  const cMid = Math.round((r.tdsMin + r.tdsMax) / 2);

  if (c1 === null || v1 <= 0) {
    return { status: 'none', targetMin: r.tdsMin, targetMax: r.tdsMax, targetMid: cMid, volumeL: v1, waterTds: cw };
  }
  if (c1 < 0) {
    return { status: 'invalid', targetMin: r.tdsMin, targetMax: r.tdsMax, targetMid: cMid, volumeL: v1, waterTds: cw };
  }
  if (c1 < r.tdsMin) {
    return { status: 'below', addMinL: 0, addMidL: 0, addMaxL: 0, targetMin: r.tdsMin, targetMax: r.tdsMax, targetMid: cMid, volumeL: v1, waterTds: cw };
  }
  if (c1 <= r.tdsMax) {
    return { status: 'on_target', addMinL: 0, addMidL: 0, addMaxL: 0, targetMin: r.tdsMin, targetMax: r.tdsMax, targetMid: cMid, volumeL: v1, waterTds: cw };
  }
  if (cw >= r.tdsMax) {
    return { status: 'water_too_high', targetMin: r.tdsMin, targetMax: r.tdsMax, targetMid: cMid, volumeL: v1, waterTds: cw };
  }

  const round1 = (x) => Math.round(Math.max(0, x) * 10) / 10;
  const addMinL = round1((v1 * (c1 - r.tdsMax)) / (r.tdsMax - cw));
  const addMidL = cw < cMid ? round1((v1 * (c1 - cMid)) / (cMid - cw)) : null;
  const addMaxL = cw < r.tdsMin ? round1((v1 * (c1 - r.tdsMin)) / (r.tdsMin - cw)) : null;
  const finalMidL = addMidL !== null ? round1(v1 + addMidL) : round1(v1 + addMinL);

  return {
    status: 'dilute',
    addMinL,
    addMidL,
    addMaxL,
    finalMidL,
    targetMin: r.tdsMin,
    targetMax: r.tdsMax,
    targetMid: cMid,
    volumeL: v1,
    waterTds: cw
  };
}

export function getFarmerTdsNotification(sampleId, tdsVal, phVal = null, lang = 'en-IN', volumeL = 100, waterTds = 0) {
  const r = recipeOf(sampleId);
  const isTe = lang === 'te-IN';
  const hasTds = tdsVal !== null && tdsVal !== undefined && tdsVal !== '' && !Number.isNaN(Number(tdsVal));
  const tds = hasTds ? Number(tdsVal) : null;
  const hasPh = phVal !== null && phVal !== undefined && phVal !== '' && !Number.isNaN(Number(phVal));
  const ph = hasPh ? Number(phVal) : null;
  const rangeTxt = `${r.tdsMin}–${r.tdsMax} ppm`;
  const phRangeTxt = `${r.phMin}–${r.phMax}`;
  const dil = calculateDilutionWater(r.id, tds, volumeL, waterTds);

  const waterMsgEn = (() => {
    if (dil.status === 'dilute') {
      const rangeStr = dil.addMaxL !== null ? `${dil.addMinL}–${dil.addMaxL} L` : `at least ${dil.addMinL} L`;
      const midStr = dil.addMidL !== null ? ` (~${dil.addMidL} L to hit ${dil.targetMid} ppm; final volume ~${dil.finalMidL} L)` : '';
      return `Add ${rangeStr} of water (${dil.waterTds} ppm) to ${dil.volumeL} L liquid${midStr}, stir, and re-check TDS.`;
    }
    if (dil.status === 'water_too_high') {
      return `Dilution water TDS (${dil.waterTds} ppm) is already ≥ target max (${dil.targetMax} ppm) — use cleaner/lower-TDS water.`;
    }
    return '';
  })();

  const waterMsgTe = (() => {
    if (dil.status === 'dilute') {
      const rangeStr = dil.addMaxL !== null ? `${dil.addMinL}–${dil.addMaxL} L` : `కనీసం ${dil.addMinL} L`;
      const midStr = dil.addMidL !== null ? ` (${dil.targetMid} ppm కోసం ~${dil.addMidL} L; మొత్తం ~${dil.finalMidL} L)` : '';
      return `${dil.volumeL} L ద్రవానికి ${rangeStr} నీరు (${dil.waterTds} ppm) కలపండి${midStr}, బాగా కలిపి మళ్లీ TDS చెక్ చేయండి.`;
    }
    if (dil.status === 'water_too_high') {
      return `మీరు వాడే నీటి TDS (${dil.waterTds} ppm) లక్ష్యం (${dil.targetMax} ppm) కంటే ఎక్కువ — తక్కువ TDS ఉన్న శుభ్రమైన నీరు వాడండి.`;
    }
    return '';
  })();

  const batchTipEn = {
    SAMPLE_01: 'Batch M1–3 is an N/K-leaning leaf batch with low soluble P — pair with basal phosphorus at planting.',
    SAMPLE_02: 'Batch M4–6 is suited for mid growth & preflowering (Months 4–6) with leaves, pseudostem & flower buds.',
    SAMPLE_03: 'Batch M7–8 contains wood ash (K + Ca boost, 0 N, raises pH) — avoid on alkaline soils (pH > 7.5).',
    SAMPLE_04: 'Batch M9–10 is a potassium-leaning finishing feed for fruit/bunch filling (Months 9–10).'
  }[r.id] || r.profile;

  const batchTipTe = {
    SAMPLE_01: 'బ్యాచ్ M1–3 లో P తక్కువగా ఉంటుంది — నాటే సమయంలో బేసల్ భాస్వరం (P) తో కలిపి వాడండి.',
    SAMPLE_02: 'బ్యాచ్ M4–6 మధ్యస్థ పెరుగుదల & పూత ముందు దశ (4–6 నెలలు) కోసం ఆకులు, కాండం & పూత మొగ్గల ఎరువు.',
    SAMPLE_03: 'బ్యాచ్ M7–8 లో కర్ర బూడిద (K + Ca, 0 N) ఉంటుంది — క్షార నేలల్లో (pH > 7.5) వాడవద్దు.',
    SAMPLE_04: 'బ్యాచ్ M9–10 గెలలు నిండే దశ (9–10 నెలలు) కోసం పొటాషియం ఆధారిత ఎరువు.'
  }[r.id] || r.profile;

  let phNoteEn = '';
  let phNoteTe = '';
  if (ph !== null) {
    if (ph < 3.8 || ph > 8.0) {
      phNoteEn = ` pH Alert: ${ph} is outside safe lock bounds (3.8–8.0) — hold until checked.`;
      phNoteTe = ` pH హెచ్చరిక: ${ph} సురక్షిత పరిధి (3.8–8.0) బయట ఉంది — తనిఖీ చేసే వరకు ఆపండి.`;
    } else if (ph < r.phMin) {
      phNoteEn = ` pH Note: ${ph} is below target ${phRangeTxt} (slightly acidic — common during active fermentation; check dilution before spraying).`;
      phNoteTe = ` pH గమనిక: ${ph} లక్ష్య పరిధి ${phRangeTxt} కంటే తక్కువగా ఉంది (కిణ్వ ప్రక్రియలో సాధారణం — స్ప్రే ముందు నీటితో సరిగ్గా కలపండి).`;
    } else if (ph > r.phMax) {
      phNoteEn = ` pH Note: ${ph} is above target ${phRangeTxt} (more alkaline — monitor closely before application).`;
      phNoteTe = ` pH గమనిక: ${ph} లక్ష్య పరిధి ${phRangeTxt} కంటే ఎక్కువగా ఉంది (క్షార స్వభావం — వాడే ముందు తనిఖీ చేయండి).`;
    } else {
      phNoteEn = ` pH ${ph} is on target (${phRangeTxt}).`;
      phNoteTe = ` pH ${ph} లక్ష్య పరిధి (${phRangeTxt}) లో ఉంది.`;
    }
  }

  let level = 'none';
  let title = isTe ? `⏳ ${r.short}: TDS రీడింగ్ కోసం వేచి ఉంది (${rangeTxt})` : `⏳ ${r.short}: Waiting for TDS Reading (Target ${rangeTxt})`;
  let action = isTe
    ? `లక్ష్య పరిధి ${rangeTxt}, pH ${phRangeTxt}. ముందుగా ESP32 సింక్ చేయండి లేదా TDS నమోదు చేయండి.`
    : `Target is ${rangeTxt} and pH ${phRangeTxt}. Sync your ESP32 or enter a TDS reading.`;
  let cls = 'bg-[#F4F8F2] border-[#DCE8D8] text-[#334E3A]';
  let msgCore = isTe ? 'ఇంకా TDS విలువ నమోదు కాలేదు.' : 'No TDS value recorded yet for this batch.';

  if (tds !== null && (tds < 0 || tds > 2500)) {
    level = 'critical';
    cls = 'bg-red-50 border-red-200 text-red-900';
    title = isTe
      ? `⛔ హెచ్చరిక: TDS సురక్షిత పరిమితి దాటింది (${tds} ppm > 2500 ppm)`
      : `⛔ Hold Alert: TDS Above Safe Limit (${tds} ppm > 2500 ppm)`;
    msgCore = isTe
      ? `${r.short} లక్ష్యం ${rangeTxt} — కానీ ఇప్పుడు ${tds} ppm ఉంది (> 2500 ppm).`
      : `${r.short} target is ${rangeTxt}, but TDS is ${tds} ppm (> 2500 ppm safety limit).`;
    action = isTe
      ? `ఇప్పుడు వాడవద్దు. ${waterMsgTe || `శుభ్రమైన నీటితో పల్చగా చేసి ${rangeTxt} లోకి తీసుకురండి.`}`
      : `DO NOT apply yet. ${waterMsgEn || `Dilute with clean water until TDS returns into ${rangeTxt}.`}`;
  } else if (tds !== null && tds > r.tdsMax) {
    level = 'warn';
    cls = 'bg-amber-50 border-amber-200 text-amber-900';
    title = isTe
      ? `🟡 గమనిక: ${r.short} లక్ష్యం కంటే ఎక్కువ TDS (${tds} > ${r.tdsMax} ppm)`
      : `🟡 Above Batch Target: ${r.short} TDS ${tds} ppm (Target ${rangeTxt})`;
    msgCore = isTe
      ? `${r.short} లక్ష్య పరిధి ${rangeTxt}, కానీ ఇప్పుడు ${tds} ppm ఉంది.`
      : `${r.short} target is ${rangeTxt}, so ${tds} ppm is stronger than recommended for this stage.`;
    action = isTe
      ? `${waterMsgTe || `శుభ్రమైన నీరు కలిపి ${rangeTxt} లోకి తీసుకురండి.`} ఉదయం (6–9 AM) / సాయంత్రం (4:30 PM తర్వాత) వాడండి.`
      : `${waterMsgEn || `Dilute with clean water into ${rangeTxt}.`} Apply early morning (6–9 AM) or after 4:30 PM.`;
  } else if (tds !== null && tds < r.tdsMin) {
    level = 'below';
    cls = 'bg-sky-50 border-sky-200 text-sky-900';
    title = isTe
      ? `🔵 తక్కువ TDS: ${r.short} లక్ష్యం కంటే తక్కువ (${tds} < ${r.tdsMin} ppm)`
      : `🔵 Below Batch Target: ${r.short} TDS ${tds} ppm (Target ${rangeTxt})`;
    msgCore = isTe
      ? `${r.short} లక్ష్య పరిధి ${rangeTxt}, కానీ ఇప్పుడు ${tds} ppm మాత్రమే ఉంది.`
      : `${r.short} target is ${rangeTxt}, so ${tds} ppm is currently more dilute than target.`;
    action = isTe
      ? 'అదనపు నీరు కలపవద్దు. ఇంకొన్ని రోజులు కిణ్వ ప్రక్రియ కొనసాగించి మళ్లీ TDS కొలవండి.'
      : 'Do NOT add water. Allow more fermentation time (days 12–15) or check ingredient ratio, then re-test TDS.';
  } else if (tds !== null) {
    level = 'ok';
    cls = 'bg-emerald-50 border-emerald-200 text-emerald-900';
    title = isTe
      ? `✅ లక్ష్య పరిధిలో ఉంది: ${r.short} TDS ${tds} ppm (${rangeTxt})`
      : `✅ On Target: ${r.short} TDS ${tds} ppm (Target ${rangeTxt})`;
    msgCore = isTe
      ? `${r.short} కోసం TDS ${tds} ppm సరిగ్గా ${rangeTxt} లో ఉంది.`
      : `${r.short} TDS (${tds} ppm) is right inside the target ${rangeTxt} interval.`;
    action = isTe
      ? 'అదనపు డ్రమ్ నీరు అవసరం లేదు. కాలిక్యులేటర్‌లో చూపిన సాధారణ మోతాదును ఉదయం (6–9 AM) లేదా సాయంత్రం (4:30 PM తర్వాత) వాడండి.'
      : 'No drum dilution water needed. Use the standard Farmer Calculator dose early morning (6–9 AM) or after 4:30 PM.';
  }

  const tip = isTe ? batchTipTe : batchTipEn;
  const note = isTe ? phNoteTe : phNoteEn;
  const body = `${msgCore} ${action} ${tip}${note}`;
  const honesty = isTe
    ? '(TDS మొత్తం లవణాలు మాత్రమే చూపుతుంది — ఖచ్చితమైన NPK% కాదు.)'
    : '(TDS tracks total dissolved ions/salts — not exact NPK%.)';
  const shareText = `Banana2Bio ${r.short} Notification:\n${title}\n${body}\n${honesty}`;

  return { level, title, msgCore, action, tip, phWarn: note.trim(), honesty, cls, shareText };
}

export function batchAudioScript(sampleId, lang) {
  const r = recipeOf(sampleId);
  if (lang === 'te-IN') {
    if (sampleId === 'SAMPLE_03') {
      return `${r.short} (లక్ష్యం ${r.tdsMin}–${r.tdsMax} ppm, pH ${r.phMin}–${r.phMax}): నీటిలో మునిగి ఉండే కిణ్వ ప్రక్రియ ద్వారా తయారైంది. ఆకులపై పిచికారీకి లీటరు నీటికి 10 నుండి 15 మి.లీ. కలపండి. పిహెచ్ 7.5 కంటే ఎక్కువ ఉన్న క్షార నేలల్లో వాడవద్దు. ఉదయం 6–9 లేదా సాయంత్రం 4:30 తర్వాత మాత్రమే స్ప్రే చేయండి.`;
    }
    if (sampleId === 'SAMPLE_01') {
      return `${r.short} (లక్ష్యం ${r.tdsMin}–${r.tdsMax} ppm, pH ${r.phMin}–${r.phMax}): నాటే సమయంలో బేసల్ భాస్వరం (P) తో కలిపి వాడండి. ఆకులపై స్ప్రేకు లీటరు నీటికి 10 నుండి 15 మి.లీ. కలపండి. ఉదయం 6–9 లేదా సాయంత్రం 4:30 తర్వాత స్ప్రే చేయండి.`;
    }
    return `${r.short} (లక్ష్యం ${r.tdsMin}–${r.tdsMax} ppm, pH ${r.phMin}–${r.phMax}): ప్రయోగాత్మక అరటి వ్యర్థాల ద్రవ ఎరువు. ఆకులపై స్ప్రేకు లీటరు నీటికి 10 నుండి 15 మి.లీ., మట్టిలో పోయడానికి 20 నుండి 30 మి.లీ. కలపండి. మధ్యాహ్నం ఎండలో స్ప్రే చేయవద్దు.`;
  }
  if (sampleId === 'SAMPLE_03') {
    return `${r.short} (${r.stage}; target ${r.tdsMin} to ${r.tdsMax} ppm, pH ${r.phMin} to ${r.phMax}). Prepared by submerged aqueous fermentation. Mix 10 to 15 mL per liter for foliar spray or 20 to 30 mL for soil drench. Avoid using on alkaline soils above pH 7.5. Spray early morning 6 to 9 AM or after 4:30 PM.`;
  }
  if (sampleId === 'SAMPLE_01') {
    return `${r.short} (${r.stage}; target ${r.tdsMin} to ${r.tdsMax} ppm, pH ${r.phMin} to ${r.phMax}). N and K leaning with low soluble P — pair with basal phosphorus at planting. Mix 10 to 15 mL per liter for foliar spray or 20 to 30 mL for soil drench. Spray early morning 6 to 9 AM or after 4:30 PM.`;
  }
  return `${r.short} (${r.stage}; target ${r.tdsMin} to ${r.tdsMax} ppm, pH ${r.phMin} to ${r.phMax}). Prepared by submerged aqueous fermentation. Mix 10 to 15 mL per liter for foliar spray or 20 to 30 mL for soil drench. Strain cleanly and spray only early morning 6 to 9 AM or after 4:30 PM.`;
}

// Grounded AI reply engine (strict submerged aqueous fermentation & anti-hallucination rules)
export function answerSellerQuestion(question, batchStates, lang = 'en-IN') {
  const q = String(question || '').toLowerCase().trim();
  if (!q) return 'Ask me about submerged aqueous fermentation, jaggery, wood ash, Kahm yeast vs mold, NPK honesty, Batch M1–3..M9–10, target TDS intervals, QC locks, or Blynk ESP32 setup.';

  if (q.includes('బెల్లం')) {
    return 'బెల్లం (10 గ్రా/500 మి.లీ. | 2 kg/100 L): నీటిలో మునిగి ఉండే కిణ్వ ప్రక్రియ (సబ్‌మెర్జ్‌డ్ ఆక్వియస్ ఫెర్మెంటేషన్ — ఆస్మాసిస్ కాదు) లో LAB బ్యాక్టీరియాకు కార్బన్ ఇంధనం. ఇది NPK మూలం కాదు.';
  }
  if (q.includes('బూడిద')) {
    return 'కర్ర బూడిద (బ్యాచ్ M7–8 లో 1 kg/100 L): K మరియు Ca ఇస్తుంది, నత్రజని సున్నా (0 N), మరియు పిహెచ్ పెంచుతుంది. క్షార నేలల్లో (> pH 7.5) వాడవద్దు.';
  }
  if (q.includes('jaggery')) {
    return 'Jaggery (2 kg per 100 L) is microbial carbon fuel for Lactic Acid Bacteria (LAB) in submerged aqueous fermentation (NOT osmosis). It dissolves in water alongside fully submerged banana waste and supports organic acid production. It is NOT an NPK source.';
  }
  if (/(osmosis|osmotic|submerged|aqueous|ferment)/.test(q)) {
    return 'Banana2Bio uses submerged aqueous fermentation — NOT osmosis or dry sap extraction. Chopped banana residues stay fully submerged in water with dissolved jaggery for 12–15 days (separate from target crop stage Months 1–10).';
  }
  if (/(wood ash|\bash\b)/.test(q)) {
    return 'Measured wood ash (1 kg per 100 L in Batch M7–8) supplies K and Ca with zero N (0 N) and raises pH. Avoid using Batch M7–8 on alkaline soils (pH > 7.5).';
  }
  if (/(kahm|white layer|white film|surface|mold|mould|fungus)/.test(q)) {
    return 'Thin White Kahm Film is a flat dryish yeast film (Safe/Active tag) — skim it off and keep solids submerged. Fuzzy Colored Mold (green/black/blue) is raised and fuzzy — it triggers Auto-Reject and locks bottling even if pH looks normal.';
  }
  if (/(npk|19-19-19|bag ratio|phosphorus|lab assay)/.test(q)) {
    return 'Honesty rule: Never claim 19-19-19 or exact NPK% from pH, TDS, or days alone. Profiles are reported as N/K-leaning with low soluble P until verified by a Lab Ion Assay (N, P, K+, Na+, Cl- in mg/L).';
  }
  if (/(tds|\bec\b|salt|salinity|interval|target|range)/.test(q)) {
    return 'Batch TDS targets (target pH 6.2–6.8 for all): M1–3: 600–800 ppm | M4–6: 900–1200 ppm | M7–8: 1200–1400 ppm | M9–10: 1400–1600 ppm. Safety lock triggers above 2500 ppm. TDS tracks total dissolved ions/salts — NOT individual N, P, or K.';
  }
  if (/(blynk|esp32|gpio|relay|valve|pump)/.test(q)) {
    return 'Connect your working Blynk ESP32 in Sensors & Blynk (server blr1.blynk.cloud, pins V0 pH / V1 TDS / optional V2 relay, masked Auth Token stored safely on the server). GPIO 18 bottling valve stays LOCKED unless pH, TDS, and QC all pass.';
  }
  if (/(spray|foliar|drench|morning|evening|timing)/.test(q)) {
    return 'Spray early morning (6:00–9:00 AM) or late evening (after 4:30 PM). Avoid midday sun and open blossoms. Strain cleanly before filling the sprayer.';
  }
  if (/(cost|village|interstate|transport|₹|price)/.test(q)) {
    return 'Decentralized local village units source banana waste within 5–25 km at ₹0–₹0.50/kg, whereas interstate transport adds ₹2–₹9/kg for ~85–90% water weight.';
  }
  if (/(compare|all batches|status|overview|summary)/.test(q)) {
    return RECIPES.map((r) => {
      const s = batchStates[r.id] || {};
      const ph = s.latestPh ?? '—';
      const tds = s.latestTds !== undefined && s.latestTds !== null ? `${s.latestTds} ppm` : '—';
      return `${r.short} (target ${r.tdsMin}–${r.tdsMax} ppm, pH ${r.phMin}–${r.phMax}): pH ${ph}, TDS ${tds}, QC ${s.qcStatus || 'PENDING'}${s.bottlingLocked ? ' (LOCKED)' : ''}`;
    }).join(' | ');
  }
  for (const r of RECIPES) {
    const key = r.short.toLowerCase().replace('–', '-');
    if (q.includes(key) || q.includes(key.replace('batch ', '')) || q.includes(r.id.toLowerCase())) {
      const s = batchStates[r.id] || {};
      return `${r.name} (Target Crop Stage: ${r.stage}; Fermentation: 12–15 days; Target TDS: ${r.tdsMin}–${r.tdsMax} ppm; Target pH: ${r.phMin}–${r.phMax}). Profile: ${r.profile} Latest stored: pH ${s.latestPh ?? 'no data'}, TDS ${s.latestTds ?? 'no data'} ppm, QC ${s.qcStatus || 'PENDING'}.`;
    }
  }
  if (lang === 'te-IN') {
    return 'ఆ ప్రశ్నకు నా వద్ద ధృవీకరించిన సమాచారం లేదు కాబట్టి ఊహించి చెప్పలేను. బెల్లం, కర్ర బూడిద, బ్యాచ్ M1–3..M9–10, TDS లక్ష్యాలు, స్ప్రే సమయం లేదా బ్లింక్ గురించి అడగండి.';
  }
  return 'I do not have verified data for that exact question, so I will not guess or fabricate numbers. Ask about submerged aqueous fermentation, jaggery, wood ash, Kahm yeast vs mold, NPK honesty, Batch M1–3..M9–10, target TDS intervals, QC locks, spray timing, or Blynk ESP32.';
}
