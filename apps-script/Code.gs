/**
 * Pending Release Staging - الباك إند (نسخة سريعة)
 *
 * - زرار Minutes (Tampermonkey) بيبعت هنا (doPost) توتات Pending Release (AMB) بمحتوياتها والبيكرز.
 *   وقت الرفع بنجهّز كل حاجة مرة واحدة: الأسماء والشيفتات من شيت الحضور،
 *   وتاريخ الاكسس/الميسنج/الدامج من شيت [WH] Daily CPO EG (للباركودات الجديدة بس).
 * - الموقع بيطلب (doGet action=all) لقطة واحدة فيها كل حاجة، ومحفوظة في الكاش علشان ترجع في ثانية.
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
const PS_COLS = ['tote', 'tote_base', 'ds_code', 'ds_name', 'source_wh', 'dropzone', 'picking_zone', 'job_nr', 'picker', 'picked_at',
  'dropped_by', 'dropped_at', 'age_hours', 'qty', 'target_shipped_at', 'suggested', 'sku_count'];
const CPO_COLS = ['barcode', 'date', 'tote', 'src', 'ds', 'missing', 'damage', 'excess'];

// ---------- مفتاح الدخول (اختياري) ----------
function key_() { return PropertiesService.getScriptProperties().getProperty('ACCESS_KEY') || ''; }
function checkKey_(k) { const real = key_(); return !real || String(k || '') === real; }

let CALLBACK_ = '';
function out_(text) {
  if (CALLBACK_) return ContentService.createTextOutput(CALLBACK_ + '(' + text + ');').setMimeType(ContentService.MimeType.JAVASCRIPT);
  return ContentService.createTextOutput(text).setMimeType(ContentService.MimeType.JSON);
}
const json_ = o => out_(JSON.stringify(o));

// ---------- الكتابة (من زرار Minutes) ----------
function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'bad json' }); }
  if (!checkWrite_(body.key)) return json_({ ok: false, error: 'wrong key' });

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return json_({ ok: false, error: 'فيه رفعة شغالة دلوقتي' });
  try {
    const ss = SpreadsheetApp.openById(CFG.DATA_ID);
    const totes = body.totes || [], items = body.items || [], pickers = body.pickers || [];
    const psTotes = body.psTotes || [], psItems = body.psItems || [];
    const meta = { pushed_at: body.pushedAt || new Date().toISOString(), pushed_by: body.pushedBy || '', totes: totes.length, items: items.length };

    writeTab_(ss, 'Totes', TOTE_COLS, totes);
    writeTab_(ss, 'Items', ITEM_COLS, items);
    writeTab_(ss, 'Pickers', PICK_COLS, pickers);
    writeTab_(ss, 'PS_Totes', PS_COLS, psTotes);
    writeTab_(ss, 'PS_Items', ITEM_COLS, psItems);
    writeTab_(ss, 'Meta', ['key', 'value'], Object.keys(meta).map(k => ({ key: k, value: meta[k] })));

    const cpo = cpoFor_(ss, [...new Set(items.concat(psItems).map(i => String(i.barcode || '')).filter(Boolean))]);
    putSnapshot_(buildSnapshot_(meta, totes, items, pickers, cpo, psTotes, psItems));
    return json_({ ok: true, totes: totes.length, ps: psTotes.length, items: items.length + psItems.length });
  } finally { lock.releaseLock(); }
}

function writeTab_(ss, name, cols, rows) {
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  sh.clearContents();
  const values = [cols].concat(rows.map(r => cols.map(c => r[c] == null ? '' : String(r[c]))));
  sh.getRange(1, 1, values.length, cols.length).setNumberFormat('@').setValues(values);
}
function readTab_(ss, name) {
  const sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  const v = sh.getDataRange().getDisplayValues();
  const h = v[0];
  return v.slice(1).map(r => Object.fromEntries(h.map((c, i) => [c, r[i]])));
}

// ---------- اللقطة (كل حاجة الموقع محتاجها) ----------
const uid_ = u => String(u || '').split('@')[0].toUpperCase();

function buildSnapshot_(meta, totes, items, pickers, cpo, psTotes, psItems) {
  psTotes = psTotes || []; psItems = psItems || [];
  const att = attendance_();
  const people = {};
  const addP = u => { const id = uid_(u); if (id && !(id in people)) people[id] = att[id] || null; };
  totes.forEach(t => addP(t.staged_by));
  pickers.forEach(p => addP(p.picker));
  psTotes.forEach(t => { addP(t.picker); addP(t.dropped_by); });
  return { meta: meta, totes: totes, items: items, pickers: pickers, ps: psTotes, psItems: psItems, cpo: compactCpo_(cpo), people: people };
}

// لكل باركود: كل تواريخ الاكسس + عدد كل نوع + آخر 10 مرات بالتفصيل
// r = [التاريخ, النوع E/M/D, الكمية, التوت, الدارك ستور]
function compactCpo_(cpo) {
  const ts = d => { const m = String(d).match(/^(\d+)\/(\d+)\/(\d+)/); return m ? +m[3] * 10000 + +m[1] * 100 + +m[2] : 0; };
  const out = {};
  Object.keys(cpo).forEach(b => {
    const list = cpo[b].slice().sort((a, c) => ts(c.date) - ts(a.date));
    const n = { e: 0, m: 0, d: 0 }, x = [];
    list.forEach(r => { if (r.excess) { n.e++; x.push(r.date + (r.excess > 1 ? ' (' + r.excess + ')' : '')); } else if (r.missing) n.m++; else n.d++; });
    out[b] = { n: n, x: x, r: list.slice(0, 10).map(r => [r.date, r.excess ? 'E' : r.missing ? 'M' : 'D', r.excess || r.missing || r.damage, r.tote, r.ds]) };
  });
  return out;
}

function putSnapshot_(snap) {
  const blob = Utilities.gzip(Utilities.newBlob(JSON.stringify(snap), 'application/json'));
  const b64 = Utilities.base64Encode(blob.getBytes());
  const size = 90000, parts = {};
  const n = Math.ceil(b64.length / size);
  for (let i = 0; i < n; i++) parts['snap_' + i] = b64.slice(i * size, (i + 1) * size);
  parts['snap_n'] = String(n);
  CacheService.getScriptCache().putAll(parts, 21600);
}
function getSnapshotText_() {
  const c = CacheService.getScriptCache();
  const n = Number(c.get('snap_n') || 0);
  if (!n) return null;
  const keys = Array.from({ length: n }, (_, i) => 'snap_' + i);
  const got = c.getAll(keys);
  if (keys.some(k => !got[k])) return null;
  const bytes = Utilities.base64Decode(keys.map(k => got[k]).join(''));
  return Utilities.ungzip(Utilities.newBlob(bytes, 'application/x-gzip')).getDataAsString();
}
function rebuildSnapshot_() {
  const ss = SpreadsheetApp.openById(CFG.DATA_ID);
  const meta = {}; readTab_(ss, 'Meta').forEach(r => meta[r.key] = r.value);
  const items = readTab_(ss, 'Items');
  const psItems = readTab_(ss, 'PS_Items');
  const want = new Set(items.concat(psItems).map(i => i.barcode));
  const cpo = {};
  readTab_(ss, 'CPO').forEach(r => {
    if (!want.has(r.barcode)) return;
    (cpo[r.barcode] = cpo[r.barcode] || []).push({ date: r.date, tote: r.tote, src: r.src, ds: r.ds,
      missing: Number(r.missing) || 0, damage: Number(r.damage) || 0, excess: Number(r.excess) || 0 });
  });
  const snap = buildSnapshot_(meta, readTab_(ss, 'Totes'), items, readTab_(ss, 'Pickers'), cpo, readTab_(ss, 'PS_Totes'), psItems);
  putSnapshot_(snap);
  return JSON.stringify(snap);
}

// ---------- القراية (من الموقع) ----------
function doGet(e) {
  const p = (e && e.parameter) || {};
  CALLBACK_ = /^[A-Za-z_$][\w$]{0,40}$/.test(p.callback || '') ? p.callback : '';
  if (p.action === 'ping') return json_({ ok: true, locked: !!prop_('ACCESS_KEY') });
  if (!checkKey_(p.key)) return json_({ ok: false, error: 'wrong key' });
  try {
    if (p.action === 'all') {
      const text = getSnapshotText_() || rebuildSnapshot_();
      return out_('{"ok":true,"snap":' + text + '}');
    }
    if (p.action === 'barcode') {
      const b = String(p.id || '').trim();
      const c = compactCpo_(cpoFor_(SpreadsheetApp.openById(CFG.DATA_ID), [b]));
      return json_({ ok: true, barcode: b, cpo: c[b] || null });
    }
    return json_({ ok: true, locked: !!prop_('ACCESS_KEY') });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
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
    if (id) out[id] = { name: r[1], supplier: r[7], team: r[9], shift: r[10] };
  });
  cache.put('att', JSON.stringify(out), 3600);
  return out;
}

// ---------- شيت الـ CPO ----------
// النتايج بتتحفظ في تاب CPO. شيت الـ CPO بيتضافله صفوف جديدة تحت كل يوم، فبنقرا الصفوف الجديدة بس
// للأصناف اللي بنتابعها، وبندور في الشيت كله على الأصناف الجديدة بس. لو الشيت قصر (اتعمل من الأول) بنبدأ من الصفر.
function cpoFor_(ss, barcodes) {
  const props = PropertiesService.getScriptProperties();
  const src = SpreadsheetApp.openById(CFG.CPO_ID).getSheetByName(CFG.CPO_TAB);
  const last = src.getLastRow();
  const cpoTab = ss.getSheetByName('CPO') || ss.insertSheet('CPO');
  const chkTab = ss.getSheetByName('CPO_checked') || ss.insertSheet('CPO_checked');
  let done = Number(props.getProperty('cpo_last_row') || 0);

  if (last < done || cpoTab.getLastRow() < 1 || chkTab.getLastRow() < 1) {
    cpoTab.clearContents(); chkTab.clearContents();
    cpoTab.getRange(1, 1, 1, CPO_COLS.length).setValues([CPO_COLS]);
    chkTab.getRange(1, 1).setValue('barcode');
    done = 1;
  }
  const checked = new Set(chkTab.getLastRow() > 1 ? chkTab.getRange(2, 1, chkTab.getLastRow() - 1, 1).getDisplayValues().map(r => r[0]) : []);
  const fresh = [...new Set(barcodes.filter(b => b && !checked.has(b)))];
  const add = [];

  // 1) الصفوف الجديدة في شيت الـ CPO، للأصناف اللي بنتابعها
  if (last > done && checked.size && done > 1) {
    const n = last - done;
    const col = src.getRange(done + 1, 8, n, 1).getDisplayValues();
    const hits = [];
    for (let i = 0; i < n; i++) if (checked.has(col[i][0])) hits.push(done + 1 + i);
    add.push(...fetchRows_(src, hits));
  }
  // 2) الأصناف الجديدة: ندور عليها في الشيت كله
  if (fresh.length && last > 1) {
    const want = new Set(fresh);
    const col = src.getRange(2, 8, last - 1, 1).getDisplayValues();
    const hits = [];
    for (let i = 0; i < col.length; i++) if (want.has(col[i][0])) hits.push(2 + i);
    add.push(...fetchRows_(src, hits));
    chkTab.getRange(chkTab.getLastRow() + 1, 1, fresh.length, 1).setNumberFormat('@').setValues(fresh.map(b => [b]));
  }
  if (add.length) cpoTab.getRange(cpoTab.getLastRow() + 1, 1, add.length, CPO_COLS.length).setNumberFormat('@').setValues(add);
  props.setProperty('cpo_last_row', String(last));

  const want = new Set(barcodes);
  const out = {};
  readTab_(ss, 'CPO').forEach(r => {
    if (!want.has(r.barcode)) return;
    (out[r.barcode] = out[r.barcode] || []).push({
      date: r.date, tote: r.tote, src: r.src, ds: r.ds,
      missing: Number(r.missing) || 0, damage: Number(r.damage) || 0, excess: Number(r.excess) || 0,
    });
  });
  return out;
}

// بيقرا صفوف معينة من شيت الـ CPO (A:N) بأقل عدد قرايات
function fetchRows_(src, rows) {
  if (!rows.length) return [];
  let vals;
  if (rows.length <= 25) {
    vals = rows.map(r => src.getRange(r, 1, 1, 14).getDisplayValues()[0]);
  } else {
    const lo = rows[0], hi = rows[rows.length - 1];
    const block = src.getRange(lo, 1, hi - lo + 1, 14).getDisplayValues();
    vals = rows.map(r => block[r - lo]);
  }
  return vals.map(v => [v[7], v[2], v[1], v[4], v[5], Number(v[11]) || 0, Number(v[12]) || 0, Number(v[13]) || 0].map(String));
}

// شغّلها من المحرر لو عايز تبني اللقطة من الشيت من غير رفع جديد
function rebuildNow() {
  const ss = SpreadsheetApp.openById(CFG.DATA_ID);
  cpoFor_(ss, [...new Set(readTab_(ss, 'Items').map(i => i.barcode).filter(Boolean))]);
  Logger.log(rebuildSnapshot_().length + ' chars');
}

function testAccess() {
  Logger.log('DATA: ' + SpreadsheetApp.openById(CFG.DATA_ID).getName());
  Logger.log('Attendance rows: ' + Object.keys(attendance_()).length);
  Logger.log('CPO powdered sugar: ' + JSON.stringify(cpoFor_(SpreadsheetApp.openById(CFG.DATA_ID), ['6224007367513'])));
}
