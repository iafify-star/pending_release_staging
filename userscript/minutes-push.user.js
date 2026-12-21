// ==UserScript==
// @name         Minutes - ارفع توتات الاستيدج للموقع
// @namespace    noon-minutes-pending-release-staging
// @version      1.0
// @description  زرار في Minutes بيلم كل توتات الاستيدج بمحتوياتها والصور والبيكرز ويرفعها لموقع Pending Release Staging
// @match        https://minutes-central-warehouse.noon.team/*
// @grant        GM_xmlhttpRequest
// @connect      script.google.com
// @connect      script.googleusercontent.com
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // ===== الإعدادات =====
  const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbxKevjP1BO8nDjs64kW7t--98bJ-w2l-62SVq_CaexYtozimXPWwDK05v4i6sA4vTlMZQ/exec'; // لينك الـ Web app (آخره /exec)
  const ACCESS_KEY = '';      // اختياري: لو حطيت ACCESS_KEY في Script Properties
  const SITE_URL = 'https://pending-release-staging.iafify.workers.dev';      // لينك الموقع على Cloudflare (اختياري، علشان زرار "افتح الموقع")
  const WAREHOUSES = ['CAIID01', 'CAIID02'];
  const LOOKBACK_DAYS = 7;
  const API = '/_svc/mx-instant-api-cwm/web-tool/';

  const post = (p, b) => fetch(API + p, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b)
  }).then(r => { if (!r.ok) throw new Error(p + ' ' + r.status); return r.json(); });
  const ymd = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const base = t => String(t || '').trim().toUpperCase().replace(/_V\d+$/, '');

  async function pool(list, n, fn) {
    const out = []; let i = 0;
    await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const k = i++; out[k] = await fn(list[k], k); } }));
    return out;
  }

  async function collect(say) {
    const today = new Date();
    say('بجيب لوكيشنات الاستيدج…');
    const sv = await post('staging-view', {
      dataDateFrom: ymd(addDays(today, -LOOKBACK_DAYS)), dataDateTo: ymd(today),
      warehouses: WAREHOUSES, numberOfRows: 500, offset: 0
    });
    const locs = (sv.data || []).map(l => ({ loc: l.staging_location, ds: l.dst_darkstore_partner_code, dsName: l.dst_darkstore_name }));

    const totes = [], items = [];
    let done = 0;
    await pool(locs, 6, async l => {
      for (let off = 0; ; off += 200) {
        const j = await post('staging-location-view', { stagingLocation: l.loc, darkstore: l.ds, numberOfRows: 200, offset: off });
        const rows = j.data || [];
        rows.forEach(x => {
          totes.push({
            tote: x.container_barcode, tote_base: base(x.container_barcode), staging_location: l.loc,
            ds_code: l.ds, ds_name: l.dsName, source_wh: x.src_partner_warehouse_code,
            sku_count: x.sku_count, qty: x.qty, shipment_cutoff: x.shipment_cutoff,
            staged_at: x.staged_at, staged_by: x.staged_by, age_hours: x.age_hours
          });
          (x.container_contents || []).forEach(i => items.push({
            tote: x.container_barcode, sku: i.sku, title: i.title, barcode: i.pbarcode_canonical,
            qty: i.qty, image_key: (i.image_keys || [])[0] || ''
          }));
        });
        if (rows.length < 200) break;
      }
      say(`لوكيشنات: ${++done}/${locs.length} · توتات: ${totes.length}`);
    });

    // البيكرز: جوبات البيك في أيام الـ staging (واليوم اللي قبله)
    const days = new Set();
    totes.forEach(t => { const d = new Date(t.staged_at || t.shipment_cutoff || today); days.add(ymd(d)); days.add(ymd(addDays(d, -1))); });
    const dayList = [...days].sort();
    const jobs = [];
    let dd = 0;
    await pool(dayList, 3, async d => {
      const j = await post('picking-jobs-view', { dataDateFrom: d, dataDateTo: d, warehouses: WAREHOUSES, numberOfRows: 10000, offset: 0 }).catch(() => ({ data: [] }));
      jobs.push(...(j.data || []));
      say(`جوبات البيك: ${++dd}/${dayList.length} أيام`);
    });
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
    return { totes, items, pickers };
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
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;bottom:20px;left:20px;z-index:99999;display:flex;flex-direction:column;gap:6px;align-items:flex-start;direction:rtl;font:600 13px system-ui';
  const btn = document.createElement('button');
  btn.textContent = '⬆️ ارفع توتات الاستيدج';
  btn.style.cssText = 'background:#FEEE00;color:#111;border:0;border-radius:22px;padding:9px 15px;box-shadow:0 3px 12px rgba(0,0,0,.25);cursor:pointer;font:inherit';
  const msg = document.createElement('div');
  msg.style.cssText = 'background:#111;color:#fff;border-radius:8px;padding:6px 10px;display:none;max-width:320px';
  box.append(btn, msg);
  if (SITE_URL) {
    const a = document.createElement('a'); a.href = SITE_URL; a.target = '_blank'; a.textContent = '🔎 افتح الموقع';
    a.style.cssText = 'background:#1F4E78;color:#fff;border-radius:22px;padding:7px 13px;text-decoration:none';
    box.append(a);
  }
  document.body.appendChild(box);
  const say = t => { msg.style.display = 'block'; msg.textContent = t; };

  btn.onclick = async () => {
    if (!APPS_SCRIPT_URL) { say('حط APPS_SCRIPT_URL في أول السكريبت'); return; }
    btn.disabled = true;
    try {
      const data = await collect(say);
      say(`برفع ${data.totes.length} توت و ${data.items.length} صنف…`);
      const r = await send(Object.assign({ key: ACCESS_KEY, pushedAt: new Date().toISOString(), pushedBy: 'Minutes' }, data));
      say(r.ok ? `✅ اترفع ${r.totes} توت و ${r.items} صنف` : '❌ ' + (r.error || 'حصل خطأ'));
    } catch (e) { say('❌ ' + e.message); }
    btn.disabled = false;
  };
})();
