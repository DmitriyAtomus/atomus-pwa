const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '../app-3.js'), 'utf8');
function slice(from, to) {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a);
  assert.ok(a >= 0 && b > a, from);
  return src.slice(a, b);
}
const ctx = { escapeHtml: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), console };
vm.createContext(ctx);
vm.runInContext(slice('function _opFmtQty(', 'function _opBuildItemsHTML(') + '\n' +
  slice('function _wtbMergedCardRow(', 'function renderSupplyOrderDetail('), ctx);

const line = (id, qty, ci, shield, contract, extra = {}) => ({
  id, item_id: 21135, item_name: 'CHINT авт.выкл. NXB-63S 1P 16A', item_unit: 'шт.', qty,
  supplier_item_name: '', comment: 'wtb:ci=' + ci + ' · ' + shield, dest_contract_number: contract,
  received_qty: 0, price: null, ...extra,
});

test('одинаковые строки одного компонента и единицы схлопываются, разбивка по договорам', () => {
  const items = [
    line(1, 1, 208, 'ЩУ 001.009', '28АГ/12.26'),
    line(2, 4, 212, 'ЩУ 003.001', '28АГ/12.26'),
    line(3, 1, 237, 'ЩУ-004.008.1', '28АГ/12.26'),
    { id: 4, item_id: 54617, item_name: 'NC1-1210', item_unit: 'шт.', qty: 5, comment: 'wtb:ci=202 · ЩУ 001.003', dest_contract_number: '28АГ/12.26' },
    { id: 5, item_id: 54617, item_name: 'NC1-1210', item_unit: 'шт.', qty: 3, comment: 'wtb:ci=208 · ЩУ 001.009', dest_contract_number: '28АГ/12.26' },
    { id: 6, item_id: 54617, item_name: 'NC1-1210', item_unit: 'м', qty: 2, comment: 'wtb:ci=212 · ЩУ 003.001', dest_contract_number: '28АГ/12.26' },
  ];
  const groups = ctx._opGroupWtbItems(items);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].parts.reduce((a, p) => a + p.qty, 0), 6);
  assert.deepEqual(Array.from(groups[0].parts, p => ctx._opWtbPartLabel(p)),
    ['28АГ · ЩУ 001.009', '28АГ · ЩУ 003.001', '28АГ · ЩУ-004.008.1']);
  assert.equal(groups[1].parts.length, 2);
  assert.equal(groups[2].parts.length, 1);
});

test('разное название у поставщика и строки не из «Что закупить» не схлопываются', () => {
  const groups = ctx._opGroupWtbItems([
    line(1, 1, 1, 'A', '24АГ/11.26'),
    line(2, 1, 2, 'B', '24АГ/11.26', { supplier_item_name: 'Другое' }),
    { id: 3, item_id: 21135, item_name: 'X', item_unit: 'шт.', qty: 1, comment: '' },
    { id: 4, item_id: 21135, item_name: 'X', item_unit: 'шт.', qty: 1, comment: '' },
  ]);
  assert.equal(groups.length, 4);
});

test('карточка: сумма, разбивка и пометка о разных ценах', () => {
  const parts = [
    line(1, 5, 202, 'ЩУ 001.003', '28АГ/12.26', { price: 100, amount: 500 }),
    line(2, 3, 208, 'ЩУ 001.009', '28АГ/12.26', { price: 110, amount: 330 }),
    line(3, 2, 244, 'ЩУ-001.010.1', '24АГ/11.26', { price: 110, amount: 220, received_qty: 1 }),
  ];
  const html = ctx._wtbMergedCardRow({ id: 617, status: 'invoice_requested' }, parts, { isDraft: false, canEdit: false, canManage: true });
  assert.match(html, /запрошено 10 шт\./);
  assert.match(html, /28АГ · ЩУ 001\.003 — 5/);
  assert.match(html, /24АГ · ЩУ-001\.010\.1 — 2 \(принято 1\)/);
  assert.match(html, /цены различаются/);
  assert.match(html, /data-alloc-open="1"/);
  assert.doesNotMatch(html, /data-alloc-open="3"/);
});

test('форма заказа строит схлопнутые строки', () => {
  assert.match(src, /_opGroupWtbItems\(items\)\.forEach\(\(grp, idx\)/);
  assert.match(src, /data-op-alias-ids/);
});
