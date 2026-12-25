import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import admin from 'firebase-admin';
import { getFirestore } from 'firebase-admin/firestore';
import QRCode from 'qrcode';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load Firebase Web config + named Firestore Enterprise DB ID
const configPath = path.join(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));

const adminApp = admin.apps.length
  ? admin.app()
  : admin.initializeApp({ projectId: firebaseConfig.projectId });
const adminDb = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);

const app = express();
app.use(express.json({ limit: '512kb' }));

const ALLOWED_BLYNK_SERVERS = new Set([
  'blr1.blynk.cloud',
  'blynk.cloud',
  'sgp1.blynk.cloud',
  'fra1.blynk.cloud',
  'lon1.blynk.cloud',
  'ny3.blynk.cloud'
]);
const PIN_RE = /^V\d{1,3}$/i;

function normalizePin(pin) {
  let p = String(pin || '').trim().toUpperCase();
  if (!p) return '';
  if (/^\d{1,3}$/.test(p)) p = `V${p}`;
  return PIN_RE.test(p) ? p : '';
}

function nowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function evaluateValve(ph, tds, qcStatus, bottlingLocked) {
  const reasons = [];
  if (qcStatus === 'REJECTED' || qcStatus === 'HOLD' || bottlingLocked) {
    reasons.push(`QC lock active (${qcStatus})`);
  }
  if (typeof ph !== 'number' || Number.isNaN(ph) || ph < 3.8 || ph > 8.0) {
    reasons.push(ph === null || ph === undefined ? 'pH missing' : `pH ${ph} outside safe range (3.8–8.0)`);
  }
  if (typeof tds !== 'number' || Number.isNaN(tds) || tds < 0 || tds > 2500) {
    reasons.push(tds === null || tds === undefined ? 'TDS missing' : `TDS ${tds} ppm exceeds safe limit (≤ 2500)`);
  }
  const pumpOn = typeof tds === 'number' && !Number.isNaN(tds) && tds > 2500;
  return {
    dilutionPumpOn: pumpOn,
    valveUnlocked: reasons.length === 0,
    lockReasons: reasons
  };
}

// Verify Firebase ID Token (never decode without signature verification)
async function requireAuth(req, res, next) {
  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Sign in with Google required.' });
  }
  const idToken = authHeader.slice(7).trim();
  try {
    const decoded = await admin.auth().verifyIdToken(idToken);
    req.user = decoded;
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired sign-in token.' });
  }
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'banana2bio-seller-hub' });
});

// QR Code PNG generator (used for printable bottle stickers)
app.get('/api/qr', async (req, res) => {
  const text = String(req.query.text || '').trim();
  if (!text || text.length > 500 || !/^https?:\/\//i.test(text)) {
    return res.status(400).json({ error: 'Valid http(s) URL required.' });
  }
  try {
    const png = await QRCode.toBuffer(text, { type: 'png', width: 260, margin: 1, color: { dark: '#1B4332', light: '#FFFFFF' } });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(png);
  } catch {
    res.status(500).json({ error: 'QR generation failed.' });
  }
});

// Public approved batch lookup for zero-install Farmer QR Scan View (?batch=<ID>&owner=<UID>)
app.get('/api/public/batch/:batchId', async (req, res) => {
  const batchId = String(req.params.batchId || '').trim().toUpperCase();
  const ownerId = String(req.query.owner || '').trim();
  if (!batchId || batchId.length > 64 || !ownerId || ownerId.length > 128) {
    return res.status(400).json({ error: 'Valid batch ID and seller owner parameter are required.' });
  }
  try {
    const snap = await adminDb
      .collection('batchStates')
      .where('batchId', '==', batchId)
      .where('ownerId', '==', ownerId)
      .where('isPublicApproved', '==', true)
      .limit(1)
      .get();
    if (snap.empty) {
      return res.status(404).json({ error: 'Batch not found or not yet APPROVED for farmer distribution.' });
    }
    const d = snap.docs[0].data();
    return res.json({
      batchId: d.batchId,
      sampleId: d.sampleId,
      qcStatus: d.qcStatus,
      latestPh: d.latestPh ?? null,
      latestTds: d.latestTds ?? null,
      bottlingDate: d.bottlingDate || '',
      updatedAt: d.updatedAt || ''
    });
  } catch {
    return res.status(500).json({ error: 'Failed to load batch verification.' });
  }
});

// Server-owned Blynk Cloud config (never returns raw token!)
app.get('/api/blynk/config', requireAuth, async (req, res) => {
  try {
    const doc = await adminDb.collection('blynkConfigs').doc(req.user.uid).get();
    if (!doc.exists) {
      return res.json({
        server: 'blr1.blynk.cloud',
        phPin: 'V0',
        tdsPin: 'V1',
        relayPin: '',
        sampleId: 'SAMPLE_01',
        deviceId: 'BLYNK-ESP32',
        hasToken: false
      });
    }
    const d = doc.data();
    return res.json({
      server: d.server || 'blr1.blynk.cloud',
      phPin: d.phPin || 'V0',
      tdsPin: d.tdsPin || 'V1',
      relayPin: d.relayPin || '',
      sampleId: d.sampleId || 'SAMPLE_01',
      deviceId: d.deviceId || 'BLYNK-ESP32',
      hasToken: Boolean(d.token)
    });
  } catch {
    return res.status(500).json({ error: 'Unable to read Blynk settings.' });
  }
});

app.post('/api/blynk/config', requireAuth, async (req, res) => {
  const { server, phPin, tdsPin, relayPin, sampleId, deviceId, token } = req.body || {};
  const cleanServer = String(server || 'blr1.blynk.cloud').trim().toLowerCase();
  if (!ALLOWED_BLYNK_SERVERS.has(cleanServer)) {
    return res.status(400).json({ error: 'Unsupported Blynk server region.' });
  }
  const cleanPh = normalizePin(phPin) || 'V0';
  const cleanTds = normalizePin(tdsPin) || 'V1';
  const cleanRelay = String(relayPin || '').trim() ? normalizePin(relayPin) : '';
  const cleanSample = ['SAMPLE_01', 'SAMPLE_02', 'SAMPLE_03', 'SAMPLE_04'].includes(sampleId) ? sampleId : 'SAMPLE_01';
  const cleanDevice = String(deviceId || 'BLYNK-ESP32').trim().slice(0, 60);

  try {
    const ref = adminDb.collection('blynkConfigs').doc(req.user.uid);
    const existing = await ref.get();
    const prevToken = existing.exists ? (existing.data().token || '') : '';
    const nextToken = String(token || '').trim() ? String(token).trim().slice(0, 160) : prevToken;

    await ref.set({
      ownerId: req.user.uid,
      server: cleanServer,
      phPin: cleanPh,
      tdsPin: cleanTds,
      relayPin: cleanRelay,
      sampleId: cleanSample,
      deviceId: cleanDevice,
      token: nextToken,
      updatedAt: nowIso()
    });
    return res.json({
      ok: true,
      server: cleanServer,
      phPin: cleanPh,
      tdsPin: cleanTds,
      relayPin: cleanRelay,
      sampleId: cleanSample,
      deviceId: cleanDevice,
      hasToken: Boolean(nextToken)
    });
  } catch {
    return res.status(500).json({ error: 'Failed to save Blynk configuration.' });
  }
});

// Check if ESP32 is online in Blynk Cloud
app.post('/api/blynk/check', requireAuth, async (req, res) => {
  try {
    const doc = await adminDb.collection('blynkConfigs').doc(req.user.uid).get();
    if (!doc.exists || !doc.data().token) {
      return res.status(400).json({ ok: false, message: 'Save your Blynk Auth Token first.' });
    }
    const { server, token } = doc.data();
    if (!ALLOWED_BLYNK_SERVERS.has(server)) {
      return res.status(400).json({ ok: false, message: 'Invalid Blynk server configured.' });
    }
    const url = `https://${server}/external/api/isHardwareConnected?token=${encodeURIComponent(token)}`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(7000) });
    if (resp.status === 400) {
      return res.json({ ok: false, online: false, message: 'Blynk rejected the token (HTTP 400). Check Auth Token and server region.' });
    }
    if (!resp.ok) {
      return res.json({ ok: false, online: false, message: `Blynk returned HTTP ${resp.status}.` });
    }
    const body = (await resp.text()).trim().toLowerCase();
    const online = body === 'true';
    return res.json({
      ok: true,
      online,
      message: online
        ? `Blynk Cloud connected — your ESP32 is ONLINE on ${server}!`
        : `Token accepted on ${server}, but ESP32 hardware is currently OFFLINE in Blynk.`
    });
  } catch (err) {
    return res.json({ ok: false, online: false, message: `Could not reach Blynk Cloud (${err.name || 'network error'}).` });
  }
});

// Pull live pH & TDS virtual pins from Blynk Cloud -> persist in Firestore + optional relay push
app.post('/api/blynk/sync', requireAuth, async (req, res) => {
  const pushRelay = Boolean(req.body && req.body.pushRelay);
  try {
    const doc = await adminDb.collection('blynkConfigs').doc(req.user.uid).get();
    if (!doc.exists || !doc.data().token) {
      return res.status(400).json({ ok: false, message: 'Save your Blynk Auth Token first.' });
    }
    const { server, token, phPin, tdsPin, relayPin, sampleId, deviceId } = doc.data();
    if (!ALLOWED_BLYNK_SERVERS.has(server)) {
      return res.status(400).json({ ok: false, message: 'Invalid Blynk server configured.' });
    }
    const pins = [phPin, tdsPin].filter(Boolean);
    const url = `https://${server}/external/api/get?token=${encodeURIComponent(token)}&${pins.join('&')}`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(7000) });
    if (resp.status === 400) {
      return res.json({ ok: false, message: 'Blynk rejected the request (HTTP 400). Check Auth Token, server, and virtual pins.' });
    }
    if (!resp.ok) {
      return res.json({ ok: false, message: `Blynk returned HTTP ${resp.status}.` });
    }

    const data = await resp.json();
    const parsePin = (val) => {
      const v = Array.isArray(val) ? val[0] : val;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };
    const rawPh = phPin ? parsePin(data[phPin]) : null;
    const rawTds = tdsPin ? parsePin(data[tdsPin]) : null;
    const ph = rawPh !== null && rawPh >= 0 && rawPh <= 14 ? Number(rawPh.toFixed(2)) : null;
    const tds = rawTds !== null && rawTds >= 0 && rawTds <= 20000 ? Math.round(rawTds) : null;

    if (ph === null && tds === null) {
      return res.json({ ok: false, message: `No valid pH/TDS readings found on ${pins.join(', ')}. Make sure your ESP32 writes numeric values to those pins.` });
    }

    const ts = nowIso();
    const batchDocId = `${req.user.uid}_${sampleId}`;
    const batchRef = adminDb.collection('batchStates').doc(batchDocId);
    const batchSnap = await batchRef.get();
    const rawPrev = batchSnap.exists ? batchSnap.data() : {};
    const prev = (!rawPrev.ownerId || rawPrev.ownerId === req.user.uid) ? rawPrev : {};
    const prevQcStatus = prev.qcStatus || 'PENDING';
    const nextPh = ph ?? prev.latestPh ?? null;
    const nextTds = tds ?? prev.latestTds ?? null;
    const prevLocked = Boolean(prev.bottlingLocked) || prevQcStatus === 'REJECTED' || prevQcStatus === 'HOLD';
    const evalRes = evaluateValve(nextPh, nextTds, prevQcStatus, prevLocked);
    const outOfBounds = (nextPh !== null && (nextPh < 3.8 || nextPh > 8.0)) || (nextTds !== null && (nextTds < 0 || nextTds > 2500));
    const nextQcStatus = prevQcStatus === 'REJECTED'
      ? 'REJECTED'
      : (outOfBounds ? 'HOLD' : prevQcStatus);
    const nextLocked = nextQcStatus === 'REJECTED' || nextQcStatus === 'HOLD' || Boolean(prev.bottlingLocked);
    const nextPublicApproved = nextQcStatus === 'APPROVED' && !nextLocked && evalRes.valveUnlocked;

    await adminDb.collection('readings').add({
      ownerId: req.user.uid,
      sampleId,
      batchId: prev.batchId || `${sampleId}-LIVE`,
      ph,
      tds,
      source: 'ESP32',
      qcTag: `Synced from Blynk (${deviceId || 'BLYNK-ESP32'})`,
      qcResult: nextQcStatus === 'REJECTED' ? 'REJECTED' : (nextQcStatus === 'HOLD' ? 'HOLD' : 'SAFE_ACTIVE'),
      recordedAt: ts
    });

    await batchRef.set({
      ownerId: req.user.uid,
      sampleId,
      batchId: prev.batchId || `${sampleId}-LIVE`,
      qcStatus: nextQcStatus,
      bottlingLocked: nextLocked,
      qcReason: outOfBounds && prevQcStatus !== 'REJECTED' ? evalRes.lockReasons.join('; ') : (prev.qcReason || ''),
      latestPh: nextPh,
      latestTds: nextTds,
      lastSource: 'ESP32',
      bottlingDate: prev.bottlingDate || '',
      isPublicApproved: nextPublicApproved,
      updatedAt: ts
    }, { merge: true });

    let relayNote = '';
    if (pushRelay && relayPin) {
      const rVal = evalRes.valveUnlocked ? '1' : '0';
      const uUrl = `https://${server}/external/api/update?token=${encodeURIComponent(token)}&${relayPin}=${rVal}`;
      const uResp = await fetch(uUrl, { signal: AbortSignal.timeout(5000) });
      relayNote = uResp.ok ? ` · Pushed ${relayPin}=${rVal}` : ` · Relay push HTTP ${uResp.status}`;
    }

    return res.json({
      ok: true,
      ph,
      tds,
      sampleId,
      valveUnlocked: evalRes.valveUnlocked,
      dilutionPumpOn: evalRes.dilutionPumpOn,
      message: `Synced real ESP32 reading from Blynk → ${sampleId}: pH=${ph ?? '—'}, TDS=${tds ?? '—'} ppm${relayNote}`
    });
  } catch (err) {
    return res.json({ ok: false, message: `Blynk sync error: ${err.message || 'network failure'}` });
  }
});

// Serve Vite-built static frontend
const distDir = path.join(__dirname, 'dist');
app.use(express.static(distDir));
app.get('*', (_req, res) => {
  res.sendFile(path.join(distDir, 'index.html'));
});

const port = Number(process.env.PORT || 8080);
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
app.listen(port, host, () => {
  console.log(`Banana2Bio Seller Hub listening on http://localhost:${port}`);
});
