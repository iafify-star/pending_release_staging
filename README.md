# Pending Release Staging

موقع بسيط تكتب فيه رقم التوت يطلعلك اللي جواه بالصور والكميات والباركود، والبيكر وشيفته، واللي عمل Stage، وإمتى كل صنف ظهر اكسس أو ميسنج أو دامج.

## الأجزاء

| الجزء | المكان | بيعمل إيه |
|---|---|---|
| زرار Minutes | `userscript/minutes-push.user.js` | سكريبت Tampermonkey بيلم كل توتات الاستيدج بمحتوياتها والبيكرز ويرفعها |
| الباك إند | `apps-script/Code.gs` | Apps Script بيخزن الداتا في شيت "Pending Release Staging - DATA"، ويجيب الاسم والشيفت من شيت الحضور، وتاريخ الاكسس من شيت [WH] Daily CPO EG |
| الموقع | `site/index.html` | صفحة واحدة بتقرا من الـ Apps Script |

## التسطيب

1. **Apps Script:** افتح script.google.com > New project > الصق `apps-script/Code.gs`.
   - Project Settings > Script Properties > ضيف `ACCESS_KEY` بأي كلمة سر.
   - شغّل الفانكشن `testAccess` مرة ووافق على الصلاحيات.
   - Deploy > New deployment > Web app > Execute as: **Me** > Who has access: **Anyone within noon** (أو Anyone) > انسخ اللينك (آخره `/exec`).
2. **Tampermonkey:** Create a new script > الصق `userscript/minutes-push.user.js` > حط `APPS_SCRIPT_URL` و `ACCESS_KEY` (و`SITE_URL` لو عايز زرار يفتح الموقع).
3. في Minutes دوس **⬆️ ارفع توتات الاستيدج**.
4. افتح الموقع > ⚙️ الإعدادات > حط لينك الـ Apps Script والمفتاح > دور على التوت.

## الاستضافة

الريبو فيه `wrangler.jsonc` بيقول لـ Cloudflare Workers يعرض فولدر `site` كموقع ثابت.

> اللينك والمفتاح مش متخزنين في الريبو. كل واحد بيحطهم في الإعدادات على جهازه.

## كلمات السر (اختياري)

الـ Web app متاح لأي حد (Anyone)، فلو عايز تحمي الداتا ضيف في Project Settings > Script Properties:

| الاسم | بيعمل إيه |
|---|---|
| `ACCESS_KEY` | الـ PIN اللي الموقع بيطلبه أول مرة على أي جهاز |
| `WRITE_KEY` | كلمة سر الرفع. اكتب نفس القيمة في `ACCESS_KEY` في أول سطور سكريبت Tampermonkey |
