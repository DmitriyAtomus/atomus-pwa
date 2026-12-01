// COD-13 (v2.46.326): корпус работы без дефицита и покупная позиция, закрытая
// готовой единицей со склада (а не «выделено в производство»).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const app1 = fs.readFileSync(path.join(__dirname, '..', 'app-1.js'), 'utf8');
const what = fs.readFileSync(path.join(__dirname, '..', 'supply-what.js'), 'utf8');

function bodyLine(w) {
  const code = app1.slice(app1.indexOf('function renderPkbMfgBodyLine(w) {'),
                          app1.indexOf('function renderPkbBomReadyBlock(w) {'));
  const ctx = {
    escapeHtml: (v) => String(v == null ? '' : v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'),
    plural: (n, a, b, c) => (n % 10 === 1 && n % 100 !== 11 ? a : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c)),
  };
  vm.runInNewContext(`${code}\nthis.out = renderPkbMfgBodyLine(${JSON.stringify(w)});`, ctx);
  return ctx.out;
}

test('корпус из базы показывается в карточке работы без дефицита', () => {
  const html = bodyLine({ mfg_body: [{ item_id: 77, item_designation: 'AG-15.000.000СБ', item_name: 'Блок нагревателя',
    matched_count: 12, parts_count: 12, parts: [{ part_id: 1, qty: 1 }] }] });
  assert.match(html, /Корпус AG-15\.000\.000СБ/);
  assert.match(html, /12 из 12 деталей/);
  assert.match(html, /openMfgFromProduction\(77,/);
  assert.equal(bodyLine({ mfg_body: [] }), '');
});

test('готовый блок работы дописывает строку корпуса', () => {
  const ready = app1.slice(app1.indexOf('function renderPkbBomReadyBlock(w) {'), app1.indexOf('function renderPkbBomBlock(w) {'));
  assert.match(ready, /renderPkbMfgBodyLine\(w\)/);
});

test('покупная позиция со склада не подписана как производство', () => {
  assert.match(what, /row\.allocated_source === 'warehouse_units'/);
  assert.match(what, /готовыми единицами модели\. Это складской остаток, не производство\./);
  assert.match(what, /fromUnits \? unitsLeftText\(row\)/);
  assert.ok(!what.includes('Закрыто готовой единицей со склада'));
});
