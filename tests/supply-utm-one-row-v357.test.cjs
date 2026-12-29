// v2.46.357: одна строка на корпус УТМ, разбивка по договорам, заказ по назначениям.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ROOT = path.resolve(__dirname, '..');
const swCode = fs.readFileSync(path.join(ROOT, 'supply-what.js'), 'utf8');

function loadWtb() {
  const ctx = { window: {}, document: { querySelector: () => null, getElementById: () => null },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, console, setTimeout, clearTimeout, URLSearchParams };
  ctx.window = ctx;
  vm.runInNewContext(swCode, ctx);
  return ctx.__wtbUtm;
}
const part = (id, qpk, kits) => ({ part_id: id, component_id: id, designation: 'AG-38.000.00' + id, name: 'Деталь', qty_per_kit: qpk,
  need_qty: qpk * kits, stock_qty: 0, in_transit_qty: 0, to_buy_qty: qpk * kits, full_kit_qty: qpk * kits, missing_qty: qpk * kits });
const KIT = {
  kit_key: 'utm:40:aisi304', mfg_item_id: 40, designation: 'AG-38.000.000СБ', name: 'КОРПУС_УДФ-1', product_name: 'КОРПУС_УДФ-1',
  steel: 'AISI 304', destination_type: 'contract', contract_id: 22, destination_label: '27АГ — 2, 28АГ — 6', kits_count: 8,
  parts_count: 1, full_kit_pieces: 16, missing_only_pieces: 16, has_partial_stock: false, dxf_count: 1, pdf_count: 1,
  parts: [part(1, 2, 8)],
  destinations: [
    { destination_type: 'contract', contract_id: 22, contract_number: '27АГ/12.26', destination_label: '27АГ КОСТРОМСКОЙ СЫРЗАВОД ООО', kits_count: 2, primary_contract_item_id: 186, contract_item_ids: [186, 192], parts: [part(1, 2, 2)] },
    { destination_type: 'contract', contract_id: 23, contract_number: '28АГ/12.26', destination_label: '28АГ ГРИНВУД ООО', kits_count: 6, primary_contract_item_id: 213, contract_item_ids: [213], parts: [part(1, 2, 6)] },
  ],
};

test('строка корпуса показывает название из mfg и разбивку по договорам', () => {
  const u = loadWtb();
  const html = u.utmTable(null, [KIT]);
  assert.match(html, /AG-38\.000\.000СБ КОРПУС_УДФ-1/);
  assert.match(html, /27АГ КОСТРОМСКОЙ СЫРЗАВОД ООО — 2/);
  assert.match(html, /28АГ ГРИНВУД ООО — 6/);
  assert.match(html, /8&nbsp;компл\./);
  assert.equal((html.match(/data-utm-order-one=/g) || []).length, 1);
});

test('заказ строки с двумя договорами делится на комплекты по договорам', () => {
  const u = loadWtb();
  const p = u.buildUtmOrderPayload([KIT]);
  assert.equal(p.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(p.map(x => [x.contract_id, x.contract_item_id, x.kits_count, x.positions[0].qty]))), [[22, 186, 2, 4], [23, 213, 6, 12]]);
});

test('название строки не дублирует обозначение и сохраняет полезный текст', () => {
  const u = loadWtb();
  const title = (extra) => {
    const k = Object.assign({}, KIT, extra);
    const html = u.utmTable(null, [k]);
    const m = html.match(/<div class="utm-name"[^>]*>([^<]*)<\/div>/);
    assert.ok(m);
    return m[1];
  };
  assert.equal(title({ designation: 'AG-19.000.000СБ', name: 'AG-19.000.005C BS-TEF027M ED Блок нагревателя' }),
    'AG-19.000.000СБ BS-TEF027M ED Блок нагревателя');
  assert.equal(title({ designation: 'AG-19.000.000СБ', name: 'AG-19.000.000СБ AG-19.000.005C Блок нагревателя NG' }),
    'AG-19.000.000СБ Блок нагревателя NG');
  assert.equal(title({ designation: 'AG-05.000.000СБ', name: 'Каталожное имя', display_name: 'Блок УФО 1100×250' }),
    'AG-05.000.000СБ Блок УФО 1100×250');
  assert.equal(title({ designation: '', name: 'AG-29.000.00СБ Бак 250л' }), 'AG-29.000.00СБ Бак 250л');
  assert.equal(title({ designation: 'AG-38.000.000СБ', name: 'КОРПУС_УДФ-1' }), 'AG-38.000.000СБ КОРПУС_УДФ-1');
});

test('чип единственного назначения имеет тот же формат, что и несколько', () => {
  const u = loadWtb();
  const single = Object.assign({}, KIT, { kits_count: 6, destinations: [KIT.destinations[1]] });
  assert.match(u.utmTable(null, [single]), /28АГ ГРИНВУД ООО — 6<\/span>/);
  const legacy = Object.assign({}, KIT, { destinations: undefined, destination_label: '28АГ ГРИНВУД ООО', kits_count: 3 });
  assert.match(u.utmTable(null, [legacy]), /28АГ ГРИНВУД ООО — 3<\/span>/);
});
