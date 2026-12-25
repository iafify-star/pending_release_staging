// ==UserScript==
// @name         Minutes - ارفع توتات الاستيدج للموقع
// @namespace    noon-minutes-pending-release-staging
// @version      1.5
// @description  زرار في Minutes بيسحب توتات Pending Release Staging (الـ AMB بس) من DC Universe، ويجيب محتوياتها والصور والبيكرز من Minutes، ويرفعها للموقع
// @match        https://minutes-central-warehouse.noon.team/*
// @grant        GM_xmlhttpRequest
// @connect      grocery-tools.noon.team
// @connect      script.google.com
// @connect      script.googleusercontent.com
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // ===== الإعدادات =====
  const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbxKevjP1BO8nDjs64kW7t--98bJ-w2l-62SVq_CaexYtozimXPWwDK05v4i6sA4vTlMZQ/exec'; // لينك الـ Web app (آخره /exec)
  const ACCESS_KEY = '';      // اختياري: لو حطيت WRITE_KEY في Script Properties، اكتب نفس القيمة هنا
  const SITE_URL = 'https://pending-release-staging.iafify.workers.dev';      // لينك الموقع على Cloudflare (اختياري، علشان زرار "افتح الموقع")
  const WAREHOUSES = ['CAIID01', 'CAIID02'];
  const REPORT_WAREHOUSES = ['CAIID01', 'CAIID02', 'CAIID03', 'CAIID04', 'CAIID05', 'CAIID06', 'CAIID07'];
  const LOCATION_FILTER = /^EG-AMB/i; // الـ AMB بس
  const REPORT_API = 'https://grocery-tools.noon.team/_svc/ipks-team/report/transfers/aging_reports/pending_release_staging';
  const LOOKBACK_DAYS = 7;
  const API = '/_svc/mx-instant-api-cwm/web-tool/';

  const post = (p, b) => fetch(API + p, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b)
  }).then(r => { if (!r.ok) throw new Error(p + ' ' + r.status); return r.json(); });
  const ymd = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const base = t => String(t || '').trim().toUpperCase().replace(/_V\d+$/, '');

  const JOBS_CACHE = {};
  async function pool(list, n, fn) {
    const out = []; let i = 0;
    await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const k = i++; out[k] = await fn(list[k], k); } }));
    return out;
  }

  const gmJson = url => new Promise((ok, no) => GM_xmlhttpRequest({
    method: 'GET', url, timeout: 120000,
    onload: r => { try { ok(JSON.parse(r.responseText)); } catch (e) { no(new Error('مقدرتش أقرا ريبورت DC Universe. افتح grocery-tools.noon.team واعمل لوجين')); } },
    onerror: () => no(new Error('مقدرتش أوصل لـ DC Universe')), ontimeout: () => no(new Error('DC Universe اتأخر'))
  }));

  // توتات Pending Release Staging من DC Universe (كله، وبعدين نفلتر الـ AMB)
  async function pendingRelease(say) {
    const rows = [];
    await Promise.all(REPORT_WAREHOUSES.map(async wh => {
      for (let page = 1; page < 100; page++) {
        const j = await gmJson(REPORT_API + '?' + new URLSearchParams({ source_warehouse: wh, limit: 2000, page }));
        const r = (j.data && j.data.rows) || [];
        rows.push(...r);
        say(`ريبورت Pending Release: ${rows.length} سطر`);
        if (r.length < 2000) break;
      }
    }));
    const byTote = {};
    rows.filter(r => LOCATION_FILTER.test(r.staging_location || '')).forEach(r => {
      const t = byTote[r.containerBarcode] || (byTote[r.containerBarcode] = {
        tote: r.containerBarcode, staging_location: r.staging_location, ds_name: r.destination_darkstore,
        source_wh: r.source_warehouse_code, target_shipped_at: r.target_shipped_at,
        request_creation_date: r.request_creation_date, ageing_hours: r.ageing_hours, orders: new Set()
      });
      t.orders.add(r.order_nr);
      if ((r.ageing_hours || 0) > (t.ageing_hours || 0)) t.ageing_hours = r.ageing_hours;
    });
    return byTote;
  }

  async function collect(say) {
    const today = new Date();
    // Pending Staging (لسه ماتعملهاش Stage) من Minutes، بتتسحب مع بعض
    const psP = post('pending-staging-view', {
      dataDateFrom: ymd(addDays(today, -LOOKBACK_DAYS)), dataDateTo: ymd(today),
      warehouses: WAREHOUSES, numberOfRows: 5000, offset: 0
    }).then(j => j.data || []).catch(() => []);
    const pending = await pendingRelease(say);
    const wanted = Object.keys(pending);
    say(`لقيت ${wanted.length} توت AMB. بجيب لوكيشنات الاستيدج من Minutes…`);
    const sv = await post('staging-view', {
      dataDateFrom: ymd(addDays(today, -LOOKBACK_DAYS)), dataDateTo: ymd(today),
      warehouses: REPORT_WAREHOUSES, numberOfRows: 1000, offset: 0
    });
    const wantedLocs = new Set(Object.values(pending).map(t => t.staging_location));
    const locs = (sv.data || []).filter(l => wantedLocs.has(l.staging_location))
      .map(l => ({ loc: l.staging_location, ds: l.dst_darkstore_partner_code, dsName: l.dst_darkstore_name }));

    const contents = {};
    let done = 0;
    await pool(locs, 16, async l => {
      for (let off = 0; ; off += 200) {
        const j = await post('staging-location-view', { stagingLocation: l.loc, darkstore: l.ds, numberOfRows: 200, offset: off }).catch(() => ({ data: [] }));
        const rows = j.data || [];
        rows.forEach(x => { if (pending[x.container_barcode]) contents[x.container_barcode] = Object.assign({ _loc: l }, x); });
        if (rows.length < 200) break;
      }
      say(`محتويات: ${++done}/${locs.length} لوكيشن`);
    });

    const dsByLoc = {}; locs.forEach(l => dsByLoc[l.loc] = l.ds);
    const totes = [], items = [];
    Object.values(pending).forEach(p => {
      const x = contents[p.tote] || {};
      totes.push({
        tote: p.tote, tote_base: base(p.tote), staging_location: p.staging_location,
        ds_code: (x._loc && x._loc.ds) || dsByLoc[p.staging_location] || '', ds_name: p.ds_name,
        source_wh: p.source_wh, orders: [...p.orders].join(', '),
        target_shipped_at: p.target_shipped_at, request_creation_date: p.request_creation_date,
        sku_count: x.sku_count == null ? '' : x.sku_count, qty: x.qty == null ? '' : x.qty,
        shipment_cutoff: x.shipment_cutoff || p.target_shipped_at || '',
        staged_at: x.staged_at || '', staged_by: x.staged_by || '', age_hours: p.ageing_hours,
        has_contents: x.container_barcode ? 'yes' : 'no'
      });
      (x.container_contents || []).forEach(i => items.push({
        tote: p.tote, sku: i.sku, title: i.title, barcode: i.pbarcode_canonical,
        qty: i.qty, image_key: (i.image_keys || [])[0] || ''
      }));
    });

    // البيكرز: جوبات البيك في أيام الـ staging (واليوم اللي قبله)
    const days = new Set();
    totes.forEach(t => { const d = new Date(t.staged_at || t.shipment_cutoff || today); days.add(ymd(d)); days.add(ymd(addDays(d, -1))); });
    const psRows = await psP;
    psRows.forEach(x => { const d = new Date(x.dropped_at || today); days.add(ymd(d)); days.add(ymd(addDays(d, -1))); });
    const dayList = [...days].sort();
    const jobs = [];
    let dd = 0;
    const todayStr = ymd(today), yday = ymd(addDays(today, -1));
    await Promise.all(dayList.map(async d => {
      let list = JOBS_CACHE[d];
      if (!list) {
        const j = await post('picking-jobs-view', { dataDateFrom: d, dataDateTo: d, warehouses: WAREHOUSES, numberOfRows: 10000, offset: 0 }).catch(() => ({ data: [] }));
        list = j.data || [];
        if (d !== todayStr && d !== yday) JOBS_CACHE[d] = list; // الأيام القديمة مش بتتغير
      }
      jobs.push(...list);
      say(`جوبات البيك: ${++dd}/${dayList.length} أيام`);
    }));
    const byTote = {};
    jobs.forEach(j => (j.totes || []).forEach(x => { const b = base(x.tote_code); (byTote[b] = byTote[b] || []).push(j); }));
    const pickers = [];
    totes.forEach(t => {
      const end = new Date(t.staged_at || t.shipment_cutoff || today).getTime();
      const seen = new Set();
      (byTote[t.tote_base] || []).filter(j => {
        const c = new Date(j.created_at).getTime();
        return c <= end + 600e3 && c >= end - 36 * 3600e3 &&
          (j.destination_wareouse === t.ds_code || (j.destination_list || []).includes(t.ds_code));
      }).forEach(j => {
        if (seen.has(j.picking_job_nr)) return; seen.add(j.picking_job_nr);
        pickers.push({
          tote: t.tote, picker: j.picker, zone: j.zone, job_nr: j.picking_job_nr, picking_type: j.picking_type,
          picked_qty: j.picked_items_qty, job_created_at: j.created_at, job_closed_at: j.job_close_time
        });
      });
    });

    // Pending Staging
    const jobByNr = {}; jobs.forEach(j => jobByNr[j.picking_job_nr] = j);
    const psTotes = [], psItems = [];
    psRows.forEach(x => {
      const tote = x.tote_version_code || x.tote_code;
      const j = jobByNr[x.picking_job_nr] || {};
      psTotes.push({
        tote, tote_base: base(tote), ds_code: x.destination_darkstore_partner_code, ds_name: x.destination_darkstore_name,
        source_wh: x.source_warehouse_partner_code, dropzone: x.current_dropzone_location || '', picking_zone: x.picking_zone || '',
        job_nr: x.picking_job_nr || '', picker: j.picker || '', picked_at: j.created_at || '', dropped_by: x.dropped_by || '',
        dropped_at: x.dropped_at || '', age_hours: x.age_hours, qty: x.qty, target_shipped_at: x.target_shipped_at || x.min_target_shipped_at || '',
        suggested: (x.suggested_staging_locations || []).join(', '), sku_count: (x.container_contents || []).length
      });
      (x.container_contents || []).forEach(i => psItems.push({
        tote, sku: i.sku, title: i.title, barcode: i.pbarcode_canonical, qty: i.qty, image_key: (i.image_keys || [])[0] || ''
      }));
    });
    return { totes, items, pickers, psTotes, psItems };
  }

  function send(payload) {
    return new Promise((ok, no) => GM_xmlhttpRequest({
      method: 'POST', url: APPS_SCRIPT_URL, data: JSON.stringify(payload),
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, timeout: 300000,
      onload: r => { try { ok(JSON.parse(r.responseText)); } catch (e) { no(new Error('رد غريب من الـ Apps Script')); } },
      onerror: () => no(new Error('مقدرتش أوصل للـ Apps Script')), ontimeout: () => no(new Error('الـ Apps Script اتأخر'))
    }));
  }

  // ===== الواجهة =====
  const LS_EVERY = 'prs_push_every_min';
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;bottom:20px;left:20px;z-index:99999;display:flex;flex-direction:column;gap:6px;align-items:flex-start;direction:rtl;font:600 13px system-ui';
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;gap:6px;align-items:center';
  const btn = document.createElement('button');
  btn.textContent = '⬆️ ارفع توتات الاستيدج';
  btn.style.cssText = 'background:#FEEE00;color:#111;border:0;border-radius:22px;padding:9px 15px;box-shadow:0 3px 12px rgba(0,0,0,.25);cursor:pointer;font:inherit';
  const sel = document.createElement('select');
  sel.title = 'رفع تلقائي';
  sel.style.cssText = 'border-radius:14px;padding:6px 8px;border:1px solid #ccc;background:#fff;font:inherit;box-shadow:0 3px 12px rgba(0,0,0,.15)';
  sel.innerHTML = '<option value="0">تلقائي: مقفول</option><option value="5">كل 5د</option><option value="10">كل 10د</option><option value="20">كل 20د</option><option value="custom">مدة تانية…</option>';
  row.append(btn, sel);
  const msg = document.createElement('div');
  msg.style.cssText = 'background:#111;color:#fff;border-radius:8px;padding:6px 10px;display:none;max-width:340px';
  const nxt = document.createElement('div');
  nxt.style.cssText = 'background:#fff;color:#333;border-radius:8px;padding:3px 8px;font-size:12px;display:none;box-shadow:0 2px 8px rgba(0,0,0,.15)';
  box.append(row, msg, nxt);
  if (SITE_URL) {
    const a = document.createElement('a'); a.href = SITE_URL; a.target = '_blank'; a.textContent = '🔎 افتح الموقع';
    a.style.cssText = 'background:#1F4E78;color:#fff;border-radius:22px;padding:7px 13px;text-decoration:none';
    box.append(a);
  }
  document.body.appendChild(box);
  const say = t => { msg.style.display = 'block'; msg.textContent = t; };

  let running = false;
  async function run() {
    if (running) return;
    if (!APPS_SCRIPT_URL) { say('حط APPS_SCRIPT_URL في أول السكريبت'); return; }
    running = true; btn.disabled = true;
    let tk = null;
    try {
      const data = await collect(say);
      const t0 = Date.now();
      tk = setInterval(() => say(`برفع ${data.totes.length} توت و ${data.items.length} صنف… ${Math.round((Date.now() - t0) / 1000)} ث`), 1000);
      const r = await send(Object.assign({ key: ACCESS_KEY, pushedAt: new Date().toISOString(), pushedBy: 'Minutes' }, data));
      const t = new Date(); const hh = String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0');
      clearInterval(tk);
      say(r.ok ? `✅ اترفع ${r.totes} توت + ${r.ps || 0} Pending Staging و ${r.items} صنف (${hh}) · ${Math.round((Date.now() - t0) / 1000)} ث` : '❌ ' + (r.error || 'حصل خطأ'));
    } catch (e) { clearInterval(tk); say('❌ ' + e.message); }
    running = false; btn.disabled = false;
  }
  btn.onclick = run;

  // ===== الرفع التلقائي =====
  let timer = null, nextAt = 0;
  function setEvery(min) {
    try { localStorage.setItem(LS_EVERY, String(min)); } catch (e) {}
    if ([...sel.options].some(o => o.value === String(min))) sel.value = String(min);
    else {
      let o = sel.querySelector('option[data-c]');
      if (!o) { o = document.createElement('option'); o.dataset.c = '1'; sel.insertBefore(o, sel.lastElementChild); }
      o.value = String(min); o.textContent = `كل ${min}د`; sel.value = String(min);
    }
    clearInterval(timer); timer = null; nextAt = 0;
    if (min > 0) { nextAt = Date.now() + min * 60000; timer = setInterval(() => { nextAt = Date.now() + min * 60000; run(); }, min * 60000); }
  }
  setInterval(() => {
    if (!nextAt) { nxt.style.display = 'none'; return; }
    const s = Math.max(0, Math.round((nextAt - Date.now()) / 1000));
    nxt.style.display = 'block';
    nxt.textContent = `الرفع الجاي بعد ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }, 1000);
  sel.onchange = () => {
    let v = sel.value;
    if (v === 'custom') {
      const n = parseInt(prompt('كل كام دقيقة؟', localStorage.getItem(LS_EVERY) || '5'), 10);
      if (!(n > 0)) { setEvery(Number(localStorage.getItem(LS_EVERY) || 0)); return; }
      v = n;
    }
    setEvery(Number(v));
    if (Number(v) > 0) run();
  };
  let saved = 5; try { const x = localStorage.getItem(LS_EVERY); if (x !== null) saved = Number(x); } catch (e) {}
  setEvery(saved);
})();
