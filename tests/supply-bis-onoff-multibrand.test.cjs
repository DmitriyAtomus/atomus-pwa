// v2.46.345: пикер БИС — только On/Off, загрузка нескольких прайсов, бейджи и фильтры марок.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '../supply-what.js'), 'utf8');

function ui() {
  const window = {};
  const context = { window, localStorage: { getItem: () => null, removeItem() {} }, document: { querySelector: () => null, getElementById: () => null, activeElement: null }, URLSearchParams, console, setTimeout, clearTimeout };
  const code = src.replace(/\}\)\(\);\s*$/, 'window.qa={st,bisState,bisUploadHtml,bisPickerResults,bisPicker,supplierCard,renderSuppliers,supplierGroups};})();');
  vm.runInNewContext(code, context);
  return window.qa;
}
const plain = x => JSON.parse(JSON.stringify(x));
const brands = [
  { brand: 'ROYAL CLIMA', on_off: 83, total: 205, uploaded_at: '2026-12-28 06:00:00' },
  { brand: 'XIGMA', on_off: 21, total: 38, uploaded_at: '2026-12-28 06:00:00' },
  { brand: 'MITSUDAI', on_off: 10, total: 16, uploaded_at: '2026-12-28 06:00:00' },
];
const item = (id, brand, model, price, category = 'classic_onoff') => ({ id, brand, model, price, category, unit_form: 'wall', btu: 12, power_kw: 3.5, in_stock: null, nc_kit: 'НС-' + (9000000 + id), nc_odu: 'НС-' + (9100000 + id), nc_idu: 'НС-' + (9200000 + id) });

test('в окне выбора нет вкладок типа системы и слова «Инверторные»', () => {
  assert.doesNotMatch(src, /data-bis-cat=/);
  assert.doesNotMatch(src, /Инверторные/);
  assert.doesNotMatch(src, /bis-tabs/);
  const h = ui(), b = h.bisState();
  b.open = 's33|r1';
  b.data = { items: [item(1, 'XIGMA', 'XG-SKY35RHA', 19000)], count: 1, price_total: 21, unit_forms: { wall: 1 }, brands, brand_counts: { XIGMA: 1 }, updated_at: '2026-12-28 06:00:00' };
  const html = h.bisPickerResults({ id: 's33|r1', name: 'Наружный блок 12' });
  assert.doesNotMatch(html, /Инвертор/);
  assert.match(html, /Только On\/Off/);
});

test('input загрузки прайса принимает несколько .xlsx', () => {
  const h = ui();
  const html = h.bisUploadHtml({ key: 's33', id: 33 });
  assert.match(html, /<input type="file" accept="\.xlsx" multiple hidden data-bis-file="s33"/);
  assert.doesNotMatch(html, /bis-brand-badge/, 'пока марки не загружены — бейджей нет');
});

test('бейджи загруженных марок: марка, число On/Off и дата', () => {
  const h = ui();
  h.bisState().brands.s33 = brands;
  const html = h.bisUploadHtml({ key: 's33', id: 33 });
  const badges = [...html.matchAll(/<span class="bis-brand-badge"[^>]*>([^<]*)<\/span>/g)].map(m => m[1]);
  assert.deepEqual(plain(badges), ['ROYAL CLIMA · 83 мод. (28.12.2026)', 'XIGMA · 21 мод. (28.12.2026)', 'MITSUDAI · 10 мод. (28.12.2026)']);
  assert.ok(html.indexOf('data-bis-upload') < html.indexOf('bis-brand-badges'), 'бейджи рядом с кнопкой загрузки');
});

test('фильтры марок «Все / Xigma / Mitsudai / Royal Clima» и колонка марки', () => {
  const h = ui(), b = h.bisState();
  b.data = { items: [item(1, 'XIGMA', 'XG-SKY35RHA', 19000), item(2, 'MITSUDAI', 'MD-SNE12AI', 20500), item(3, 'ROYAL CLIMA', 'RC-GL35HN', 23800)],
    count: 3, price_total: 114, unit_forms: { wall: 3 }, brands, brand_counts: { XIGMA: 1, MITSUDAI: 1, 'ROYAL CLIMA': 1 } };
  let html = h.bisPickerResults({ id: 's33|r1', name: 'Наружный блок 12' });
  const buttons = [...html.matchAll(/data-bis-brand="([^"]*)"[^>]*>([^<]*) <small>/g)].map(m => [m[1], m[2]]);
  assert.deepEqual(plain(buttons), [['', 'Все'], ['ROYAL CLIMA', 'Royal Clima'], ['XIGMA', 'Xigma'], ['MITSUDAI', 'Mitsudai']]);
  assert.match(html, /data-bis-brand="" aria-pressed="true"/);
  assert.deepEqual([...html.matchAll(/<span class="bis-brand-tag">([^<]*)<\/span>/g)].map(m => m[1]), ['XIGMA', 'MITSUDAI', 'ROYAL CLIMA']);
  b.brand = 'MITSUDAI';
  html = h.bisPickerResults({ id: 's33|r1', name: 'Наружный блок 12' });
  assert.match(html, /data-bis-brand="MITSUDAI" aria-pressed="true"/);
});

test('одна загруженная марка — кнопки марок не нужны', () => {
  const h = ui();
  h.bisState().data = { items: [item(1, 'XIGMA', 'XG-SKY35RHA', 19000)], count: 1, price_total: 21, unit_forms: { wall: 1 }, brands: [brands[1]], brand_counts: { XIGMA: 1 } };
  assert.doesNotMatch(h.bisPickerResults({ id: 's33|r1', name: 'Наружный блок 12' }), /bis-brands/);
});

test('версия v2.46.361', () => {
  assert.equal(JSON.parse(fs.readFileSync(path.join(__dirname, '../version.json'), 'utf8')).version, 'v2.46.361');
  assert.match(fs.readFileSync(path.join(__dirname, '../app-3.js'), 'utf8'), /const HELP_CHANGELOG = \[\s*\{version:'v2\.46\.361',date:'30\.12\.2026'/);
});
