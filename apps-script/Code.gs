/**
 * Pending Release Staging - الباك إند
 *
 * - زرار Minutes (Tampermonkey) بيبعت هنا (doPost) كل توتات الاستيدج بمحتوياتها والبيكرز.
 * - الموقع بيقرا من هنا (doGet): التوتات، محتويات توت، الاسم والشيفت من شيت الحضور،
 *   وتاريخ الاكسس/الميسنج/الدامج لكل صنف من شيت [WH] Daily CPO EG.
 *
 * التسطيب: شوف README.md في الريبو.
 */

const CFG = {
  DATA_ID: '1myABjbWMSPvq_bAP95ThWzWrBu-Yp6bYViVhYFsL5xY',        // Pending Release Staging - DATA
  ATTENDANCE_ID: '1oLGVefNw3iUSF05o7LJpwkW0LpRmBWCwLuSgEgkPYj8',  // Attendance – CAIID01 Warehouse
  ATTENDANCE_TAB: 'Daily Attendance',
  CPO_ID: '1v7iTcS4nE9mxWheZB7Iv-G2zLSGuyfEvripv_oImV4A',         // [WH] Daily CPO EG
  CPO_TAB: 'Missing',
};

const TOTE_COLS = ['tote', 'tote_base', 'staging_location', 'ds_code', 'ds_name', 'source_wh', 'orders',
  'target_shipped_at', 'request_creation_date', 'sku_count', 'qty', 'shipment_cutoff', 'staged_at', 'staged_by',
  'age_hours', 'has_contents'];
const ITEM_COLS = ['tote', 'sku', 'title', 'barcode', 'qty', 'image_key'];
const PICK_COLS = ['tote', 'picker', 'zone', 'job_nr', 'picking_type', 'picked_qty', 'job_created_at', 'job_closed_at'];

// ---------- مفتاح الدخول (اختياري) ----------
// الـ Web app متاح لإيميلات noon بس، فده كفاية. لو عايز حماية زيادة، ضيف ACCESS_KEY في Script Properties.
function key_() { return PropertiesService.getScriptProperties().getProperty('ACCESS_KEY') || ''; }
function checkKey_(k) { const real = key_(); return !real || String(k || '') === real; }

let CALLBACK_ = '';
function json_(o) {
  // JSONP: لما الموقع يبعت callback، نرجّع JavaScript علشان يشتغل مع صلاحية "Anyone within noon"
  if (CALLBACK_) {
    return ContentService.createTextOutput(CALLBACK_ + '(' + JSON.stringify(o) + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// ---------- الكتابة (من زرار Minutes) ----------
function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'bad json' }); }
  if (!checkKey_(body.key)) return json_({ ok: false, error: 'wrong key' });

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = SpreadsheetApp.openById(CFG.DATA_ID);
    writeTab_(ss, 'Totes', TOTE_COLS, body.totes || []);
    writeTab_(ss, 'Items', ITEM_COLS, body.items || []);
    writeTab_(ss, 'Pickers', PICK_COLS, body.pickers || []);
    const meta = [['pushed_at', body.pushedAt || new Date().toISOString()],
                  ['pushed_by', body.pushedBy || ''],
                  ['totes', (body.totes || []).length],
                  ['items', (body.items || []).length]];
    writeTab_(ss, 'Meta', ['key', 'value'], meta.map(r => ({ key: r[0], value: r[1] })));
    CacheService.getScriptCache().remove('data');
  } finally { lock.releaseLock(); }
  return json_({ ok: true, totes: (body.totes || []).length, items: (body.items || []).length });
}

function writeTab_(ss, name, cols, rows) {
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  sh.clearContents();
  const values = [cols].concat(rows.map(r => cols.map(c => r[c] == null ? '' : r[c])));
  sh.getRange(1, 1, values.length, cols.length).setNumberFormat('@').setValues(values);
}

function readTab_(ss, name) {
  const sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  const v = sh.getDataRange().getDisplayValues();
  const h = v[0];
  return v.slice(1).map(r => Object.fromEntries(h.map((c, i) => [c, r[i]])));
}

// ---------- القراية (من الموقع) ----------
function doGet(e) {
  const p = (e && e.parameter) || {};
  CALLBACK_ = /^[A-Za-z_$][\w$]{0,40}$/.test(p.callback || '') ? p.callback : '';
  if (!checkKey_(p.key)) return json_({ ok: false, error: 'wrong key' });
  try {
    if (p.action === 'list') return json_({ ok: true, meta: meta_(), totes: readTab_(SpreadsheetApp.openById(CFG.DATA_ID), 'Totes') });
    if (p.action === 'tote') return json_(Object.assign({ ok: true }, tote_(p.id)));
    if (p.action === 'barcode') return json_({ ok: true, barcode: p.id, cpo: cpo_([String(p.id || '').trim()])[String(p.id || '').trim()] || [] });
    return json_({ ok: true, meta: meta_() });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

function data_() {
  const ss = SpreadsheetApp.openById(CFG.DATA_ID);
  return { totes: readTab_(ss, 'Totes'), items: readTab_(ss, 'Items'), pickers: readTab_(ss, 'Pickers') };
}
function meta_() {
  const m = {};
  readTab_(SpreadsheetApp.openById(CFG.DATA_ID), 'Meta').forEach(r => m[r.key] = r.value);
  return m;
}

const base_ = t => String(t || '').trim().toUpperCase().replace(/_V\d+$/, '');
const uid_ = u => String(u || '').split('@')[0].toUpperCase();

function tote_(id) {
  const b = base_(id);
  const d = data_();
  const tote = d.totes.find(t => t.tote_base === b || String(t.tote).toUpperCase() === String(id).toUpperCase());
  if (!tote) return { found: false, meta: meta_() };
  const items = d.items.filter(i => i.tote === tote.tote);
  const pickers = d.pickers.filter(p => p.tote === tote.tote);
  const att = attendance_();
  const who = u => Object.assign({ id: uid_(u) }, att[uid_(u)] || {});
  const cpo = cpo_(items.map(i => i.barcode).filter(Boolean));
  return {
    found: true, meta: meta_(),
    tote: Object.assign({}, tote, { staged_by_info: who(tote.staged_by) }),
    items: items.map(i => Object.assign({}, i, { cpo: cpo[i.barcode] || [] })),
    pickers: pickers.map(p => Object.assign({}, p, { picker_info: who(p.picker) })),
  };
}

// ---------- شيت الحضور ----------
function attendance_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('att');
  if (hit) return JSON.parse(hit);
  const sh = SpreadsheetApp.openById(CFG.ATTENDANCE_ID).getSheetByName(CFG.ATTENDANCE_TAB);
  const v = sh.getRange(6, 4, Math.max(sh.getLastRow() - 5, 1), 11).getDisplayValues(); // D:N
  const out = {};
  v.forEach(r => {
    const id = String(r[0]).trim().toUpperCase();
    if (id) out[id] = { name: r[1], job: r[6], supplier: r[7], team: r[9], shift: r[10] };
  });
  cache.put('att', JSON.stringify(out), 3600);
  return out;
}

// ---------- شيت الـ CPO ----------
function cpo_(barcodes) {
  const out = {};
  const want = new Set(barcodes.filter(Boolean));
  if (!want.size) return out;
  const sh = SpreadsheetApp.openById(CFG.CPO_ID).getSheetByName(CFG.CPO_TAB);
  const last = sh.getLastRow();
  const col = sh.getRange(2, 8, last - 1, 1).getDisplayValues(); // H = pbarcode_canonical
  const hits = [];
  for (let i = 0; i < col.length; i++) if (want.has(col[i][0])) hits.push(i + 2);
  let rows;
  if (hits.length > 80) {
    const all = sh.getRange(2, 1, last - 1, 14).getDisplayValues();
    rows = hits.map(r => all[r - 2]);
  } else {
    rows = hits.map(r => sh.getRange(r, 1, 1, 14).getDisplayValues()[0]);
  }
  rows.forEach(v => {
    (out[v[7]] = out[v[7]] || []).push({
      date: v[2], tote: v[1], src: v[4], ds: v[5],
      missing: Number(v[11]) || 0, damage: Number(v[12]) || 0, excess: Number(v[13]) || 0,
    });
  });
  return out;
}

// شغّلها مرة واحدة من المحرر علشان توافق على الصلاحيات وتتأكد إن الشيتات بتفتح
function testAccess() {
  Logger.log('DATA: ' + SpreadsheetApp.openById(CFG.DATA_ID).getName());
  Logger.log('Attendance rows: ' + Object.keys(attendance_()).length);
  Logger.log('CPO powdered sugar: ' + JSON.stringify(cpo_(['6224007367513'])));
  Logger.log('ACCESS_KEY: ' + (key_() ? 'set' : 'not set (noon login only)'));
}
