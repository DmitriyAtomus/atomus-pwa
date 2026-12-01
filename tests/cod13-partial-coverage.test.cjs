// COD-13 (v2.46.327): частичное покрытие готовыми единицами со склада —
// «Со склада 1 из 3, осталось 2», а не «Позиция закрыта».
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function ui() {
  const window = {};
  const context = { window, localStorage: { getItem: () => null }, document: { querySelector: () => null, getElementById: () => null },
    URLSearchParams, console, apiGet: async () => ({ items: [], contracts: [] }) };
  const code = fs.readFileSync(path.join(__dirname, '../supply-what.js'), 'utf8')
    .replace(/\}\)\(\);\s*$/, 'window.qa={st,productCard,summaryOf,unitsCoverageText};})();');
  vm.runInNewContext(code, context);
  window.qa.st.container = { innerHTML: '', querySelector: () => null };
  return window.qa;
}

function unitRow(qty, fromStock) {
  return { id: 'ci:900', contract_id: 21, contract_item_id: 900, contract_number: '20АГ/10.26', name: 'Насос циркуляционный',
    qty, unit: 'шт.', status: fromStock >= qty ? 'stock' : 'to_buy', allocated_source: 'warehouse_units',
    warehouse_units_qty: fromStock, production_allocated_qty: fromStock, warehouse_units_left: qty - fromStock,
    children: [], warnings: [], data_errors: [] };
}

test('текст покрытия: 0, 1 и 3 из 3', () => {
  const h = ui();
  assert.equal(h.unitsCoverageText(0, 3), 'Со склада 0 из 3');
  assert.equal(h.unitsCoverageText(1, 3), 'Со склада 1 из 3, осталось 2');
  assert.equal(h.unitsCoverageText(3, 3), 'Со склада 3 из 3, позиция закрыта');
  assert.equal(h.unitsCoverageText(5, 3), 'Со склада 3 из 3, позиция закрыта');
});

test('карточка 1 из 3 не пишет «закрыта» и показывает остаток', () => {
  const html = ui().productCard(unitRow(3, 1), false);
  assert.match(html, /Со склада 1 из 3, осталось 2/);
  assert.match(html, /К закупке: 2 шт\.</);
  assert.ok(!/закрыт/i.test(html), html);
});

test('полное покрытие пишет «позиция закрыта», нулевое — 0 из 3', () => {
  const h = ui();
  assert.match(h.productCard(unitRow(3, 3), false), /Со склада 3 из 3, позиция закрыта/);
  assert.match(h.productCard(unitRow(3, 3), false), /Закупать не нужно/);
  assert.match(h.productCard(unitRow(3, 0), false), /Со склада 0 из 3/);
  assert.match(h.productCard(unitRow(3, 0), false), /К закупке: 3 шт\.</);
});
