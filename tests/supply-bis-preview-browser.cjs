/* v2.46.348: превью заявки БИС — каталог On/Off для «Наружный блок N». Сервер в памяти, данные ORD-593 и прайса БИС из разбора. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const data = '/workspace/tseh/bis_catalog_t34';
const price = JSON.parse(fs.readFileSync(path.join(data, 'api_supply_bis-price.json'), 'utf8'));
const preview593 = JSON.parse(fs.readFileSync(path.join(data, 'api_supply-orders_593_preview.json'), 'utf8'));
const oldCatalog = JSON.parse(fs.readFileSync(path.join(data, 'price_items_33.json'), 'utf8'));

const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.join(root, p === '/' ? 'index.html' : p);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

function letterLine(it) {
  if (!it.bis_price_item_id) return null;
  const outdoor = /^\s*наружный\s+блок\s*\d+/i.test(it.item_name);
  if (outdoor) return [it.odu_code + (it.nc_odu ? ' (' + it.nc_odu + ')' : ''), 'шт.'];
  return ['Сплит-система ' + it.supplier_item_name, 'компл.'];
}

(async () => {
  await new Promise(r => server.listen(8322, '127.0.0.1', r));
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU', serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const patches = [];
  const orders = { 593: JSON.parse(JSON.stringify(preview593)) };
  // чужой поставщик с той же строкой — старый каталог
  orders[700] = { ...JSON.parse(JSON.stringify(preview593)), items: JSON.parse(JSON.stringify(preview593.items)).map(i => ({ ...i, id: i.id + 1000 })), id: 700, order_label: 'ORD-700', supplier_id: 5, supplier_name: 'ООО ТД Электрика', supplier_email: 'zakaz@electrika.ru' };
  const byId = Object.fromEntries(price.items.map(x => [x.id, x]));
  function previewOf(o) {
    const items = o.items.map(it => { const l = letterLine(it); return { ...it, bis_title: l ? l[0] : '', bis_unit: l ? l[1] : '' }; });
    const lines = items.map((it, i) => '  ' + (i + 1) + '. ' + (it.bis_title || it.supplier_item_name || it.item_name) + ' — ' + it.qty + ' ' + (it.bis_unit || it.item_unit));
    return { ...o, items, preview: { ...o.preview, body: 'Список позиций:\n' + lines.join('\n') + '\n' } };
  }
  await page.route('**/api/**', async route => {
    const req = route.request();
    const url = new URL(req.url());
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    let m;
    if (url.pathname === '/api/supply/bis-price') {
      const btu = url.searchParams.get('btu'), brand = url.searchParams.get('brand') || '', form = url.searchParams.get('unit_form') || '';
      const base = price.items.filter(x => (!btu || x.btu === Number(btu)));
      const counts = {}; base.forEach(x => counts[x.brand] = (counts[x.brand] || 0) + 1);
      let items = base.filter(x => !brand || x.brand === brand);
      const forms = {}; items.forEach(x => forms[x.unit_form] = (forms[x.unit_form] || 0) + 1);
      items = items.filter(x => !form || x.unit_form === form);
      return json({ ...price, items, count: items.length, brand_counts: counts, unit_forms: forms });
    }
    if ((m = url.pathname.match(/^\/api\/supply-orders\/(\d+)\/preview$/))) return json(previewOf(orders[m[1]]));
    if ((m = url.pathname.match(/^\/api\/supply-orders\/items\/(\d+)$/)) && req.method() === 'PATCH') {
      const body = req.postDataJSON(); patches.push({ id: Number(m[1]), body });
      for (const o of Object.values(orders)) for (const it of o.items) if (it.id === Number(m[1])) {
        if (body.bis_price_item_id) {
          const p = byId[body.bis_price_item_id];
          Object.assign(it, { bis_price_item_id: p.id, supplier_item_name: p.brand + ' ' + p.model, nc_kit: p.nc_kit, nc_odu: p.nc_odu, nc_idu: p.nc_idu, odu_code: p.odu_code, idu_code: p.idu_code });
        } else if ('supplier_name' in body) { it.supplier_item_name = body.supplier_name; it.bis_price_item_id = null; }
      }
      return json({ ok: true });
    }
    if (/\/api\/suppliers\/\d+\/price-items$/.test(url.pathname)) return json(oldCatalog);
    return json({ ok: true, items: [], orders: [] });
  });
  await page.goto('http://127.0.0.1:8322/index.html');
  await page.waitForFunction(() => typeof openExistingShoppingDraft === 'function' && typeof apiGet === 'function');
  await page.evaluate(() => { localStorage.setItem(TOKEN_KEY, 'test'); });
  await page.evaluate(() => { window.__rm = []; const orig = Element.prototype.remove; Element.prototype.remove = function () { if (this.id === 'order-preview-modal') window.__rm.push(new Error().stack); return orig.call(this); }; }); console.log('RENDER', await page.evaluate(d => { try { _renderOrderPreviewModal(d); return 'ok ' + !!document.getElementById('order-preview-modal'); } catch (e) { return 'ERR ' + e.message; } }, previewOf(orders[593])));
  await page.waitForTimeout(1500); console.log('RM', await page.evaluate(() => window.__rm)); console.log('OVERLAYS', await page.evaluate(() => [...document.querySelectorAll('.modal-overlay')].map(m => m.id + ':' + getComputedStyle(m).display)), 'TOASTS', await page.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.innerText))); await page.locator('#order-preview-modal').waitFor();
  const body0 = await page.locator('#op-body').inputValue();
  console.log('initial letter:\n' + body0.split('\n').filter(l => /^\s+\d\./.test(l)).join('\n'));

  // строка «Наружный блок 12» (id 945)
  const btn = id => page.locator('button[onclick="openOpAliasPicker(' + id + ')"]');
  await btn(945).click();
  await page.locator('.op-bis-modal .bis-table').waitFor();
  const head = await page.locator('.op-bis-modal .bis-head>b').innerText();
  console.log(head);
  assert.match(head, /Наружный блок 12.*12 BTU/);
  const brands = await page.locator('.op-bis-modal .bis-brands button').allInnerTexts();
  console.log('brands', brands);
  const cats = await page.locator('.op-bis-modal .op-bis-cats button').allInnerTexts();
  console.log('cats', cats);
  const rows = await page.locator('.op-bis-modal tr[data-op-bis-row]').evaluateAll(trs => trs.map(tr => ({ id: tr.dataset.opBisRow, cat: tr.dataset.category, odu: tr.querySelector('td[data-label="Наружный блок"] b').innerText, price: tr.querySelector('td[data-label="Цена компл."]').innerText })));
  console.log('rows', rows.length, rows.slice(0, 4));
  assert.ok(rows.length > 0);
  assert.ok(rows.every(r => /onoff$/.test(r.cat)), 'только On/Off');
  const expect12 = price.items.filter(x => x.btu === 12);
  assert.equal(rows.length, expect12.length);
  const nums = rows.map(r => Number(r.price.replace(/[^\d,]/g, '').replace(',', '.')));
  assert.deepEqual(nums, [...nums].sort((a, b) => a - b), 'сначала дешевле');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.screenshot({ path: '/workspace/bis-preview-348/preview_bis_modal_1280.png' });

  // фильтр марки
  await page.locator('.op-bis-modal [data-op-bis-brand="XIGMA"]').click();
  await page.waitForFunction(() => [...document.querySelectorAll('.op-bis-modal tr[data-op-bis-row] .bis-brand-tag')].every(t => t.innerText === 'XIGMA'));
  await page.locator('.op-bis-modal [data-op-bis-brand=""]').click();
  await page.waitForFunction(n => document.querySelectorAll('.op-bis-modal tr[data-op-bis-row]').length === n, expect12.length);
  // тип: полупром
  await page.locator('.op-bis-modal .op-bis-cats button', { hasText: 'Полупром' }).click();
  const semi = await page.locator('.op-bis-modal tr[data-op-bis-row]').evaluateAll(trs => trs.map(t => t.dataset.category));
  assert.ok(semi.length && semi.every(c => c === 'semiprom_onoff'));
  await page.locator('.op-bis-modal .op-bis-cats button', { hasText: 'Все On/Off' }).click();

  // выбор самой дешёвой
  const pick = byId[rows[0].id];
  await page.locator('.op-bis-modal [data-op-bis-choose="' + rows[0].id + '"]').click();
  await page.locator('.op-bis-modal').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelector('[data-op-alias-id="945"]').value.includes('ODU') || document.querySelector('[data-op-alias-id="945"]').value.length > 0);
  const field = await page.locator('[data-op-alias-id="945"]').inputValue();
  const body1 = await page.locator('#op-body').inputValue();
  const rowText = await page.locator('#op-items-wrap').innerText();
  console.log('field:', field);
  console.log('letter:\n' + body1);
  console.log('patches:', JSON.stringify(patches));
  const want = pick.odu_code + ' (' + pick.nc_odu + ')';
  assert.equal(field, want);
  assert.ok(body1.includes(want + ' — 2 шт.'), 'письмо с ODU и шт.');
  assert.ok(!/компл\./.test(body1));
  assert.deepEqual(patches, [{ id: 945, body: { bis_price_item_id: pick.id } }]);
  assert.ok(rowText.includes(want));

  // «Наружный блок 9» — старое ошибочное название пришло с сервера как есть (сервер его больше не подставляет; здесь проверяем автофильтр 9)
  await btn(944).click();
  await page.locator('.op-bis-modal .bis-table').waitFor();
  assert.match(await page.locator('.op-bis-modal .bis-head>b').innerText(), /9 BTU/);
  const b9 = await page.locator('.op-bis-modal tr[data-op-bis-row]').evaluateAll(trs => trs.map(t => t.dataset.opBisRow));
  assert.equal(b9.length, price.items.filter(x => x.btu === 9).length);
  await page.locator('.op-bis-modal .modal-close').click();

  // не-ODU строка? у ORD-593 все строки наружные. Другой поставщик — старый каталог
  await page.evaluate(() => { const m = document.getElementById('order-preview-modal'); if (m) m.remove(); });
  await page.evaluate(d => _renderOrderPreviewModal(d), previewOf(orders[700]));


  await btn(1945).click();
  await page.locator('#op-alias-picker-modal').waitFor();
  assert.equal(await page.locator('.op-bis-modal').count(), 0, 'для другого поставщика — прежний каталог');
  console.log('other supplier catalog:', (await page.locator('#op-alias-picker-modal h3').innerText()));
  console.log('page errors:', errors);
  assert.deepEqual(errors, []);
  await browser.close();
  server.close();
})().catch(e => { console.error(e); process.exit(1); });
