// v2.46.351: группировка деталей гибки УТМ по корпусам в карточке заказа.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
global.document = global.document || {};
const sc = require('../supply-chain.js');
const scOrderChainHtml = global.scOrderChainHtml;

function makeOrd591() {
  return {
    id: 591,
    order_label: 'ORD-591',
    kind: 'mfg',
    status: 'draft',
    supplier_name: 'УТМ',
    dest_type: 'stock',
    items: Array.from({ length: 19 }, (_, i) => ({
      id: 916 + i,
      item_name: 'Деталь #' + (i + 1),
      qty: 1,
      unit: 'шт',
      dest_type: 'stock',
    })),
    mfg_housings: {
      source: 'snapshot',
      doc_number: 'З-031',
      mfg_order_id: 31,
      summary: {
        housings_count: 4,
        kits_count: 11,
        parts_positions_count: 28,
        expected_pieces: 126,
        actual_pieces: 126,
        received_pieces: 0,
        source_rows_count: 19,
        other_count: 0,
        other_pieces: 0,
        has_shortage: false,
        has_excess: false,
        all_complete: true,
      },
      housings: [
        {
          item_id: 22, short_code: 'AG-06', designation: 'AG-06.000.000СБ',
          name: 'ПВУ УФО 620×250', kits_count: 5, material: 'Черная сталь',
          dest_type: 'stock', dest_contract_id: null, dest_contract_number: '',
          destination_label: 'Склад', status: 'complete', parts_count: 2,
          expected_pieces: 10, actual_pieces: 10, received_pieces: 0,
          shortage_pieces: 0, missing_parts_count: 0,
          shared_parts_count: 0, shared_with_codes: [],
          order_item_ids: [916, 917], exclusive_order_item_ids: [916, 917], shared_order_item_ids: [],
          parts: [
            { part_id: 117, designation: 'AG-06.000.001', name: 'Корпус', thickness_mm: 0.8, thickness_label: '0,8 мм', thickness_source: 'dxf', qty_per_kit: 1, expected_qty: 5, actual_qty: 5, received_qty: 0, shortage_qty: 0, status: 'ok', is_shared: false, shared_with: [] },
            { part_id: 118, designation: 'AG-06.000.002', name: 'Кожух', thickness_mm: 0.8, thickness_label: '0,8 мм', thickness_source: 'field', qty_per_kit: 1, expected_qty: 5, actual_qty: 5, received_qty: 0, shortage_qty: 0, status: 'ok', is_shared: false, shared_with: [] },
          ],
        },
        {
          item_id: 21, short_code: 'AG-05', designation: 'AG-05.000.000СБ',
          name: 'Блок УФО 1100×250', kits_count: 1, material: 'Черная сталь',
          dest_type: 'stock', destination_label: 'Склад', status: 'complete', parts_count: 2,
          expected_pieces: 2, actual_pieces: 2, received_pieces: 0,
          shortage_pieces: 0, missing_parts_count: 0,
          shared_parts_count: 0, shared_with_codes: [],
          order_item_ids: [918, 919], exclusive_order_item_ids: [918, 919], shared_order_item_ids: [],
          parts: [
            { part_id: 115, designation: 'AG-05.000.001', name: 'Кожух', thickness_mm: 1, thickness_label: '1 мм', thickness_source: 'field', qty_per_kit: 1, expected_qty: 1, actual_qty: 1, received_qty: 0, shortage_qty: 0, status: 'ok', is_shared: false, shared_with: [] },
            { part_id: 116, designation: 'AG-05.000.003', name: 'Крышка', thickness_mm: 1, thickness_label: '1 мм', thickness_source: 'field', qty_per_kit: 1, expected_qty: 1, actual_qty: 1, received_qty: 0, shortage_qty: 0, status: 'ok', is_shared: false, shared_with: [] },
          ],
        },
        {
          item_id: 4, short_code: 'AG-10', designation: 'AG-10.000.000СБ',
          name: 'LUN J 3.6 6.5 202 Блок нагревателя', kits_count: 3, material: 'Черная сталь',
          dest_type: 'stock', destination_label: 'Склад', status: 'complete', parts_count: 12,
          expected_pieces: 66, actual_pieces: 66, received_pieces: 0,
          shortage_pieces: 0, missing_parts_count: 0,
          shared_parts_count: 9, shared_with_codes: ['AG-15'],
          order_item_ids: [920, 930], exclusive_order_item_ids: [920], shared_order_item_ids: [930],
          parts: [
            { part_id: 25, designation: 'AG-10.002.004', name: 'Прижим', thickness_mm: 0.8, thickness_label: '0,8 мм', thickness_source: 'field', qty_per_kit: 9, expected_qty: 27, actual_qty: 27, received_qty: 0, shortage_qty: 0, status: 'ok', is_shared: true, shared_with: ['AG-15'] },
          ],
        },
        {
          item_id: 5, short_code: 'AG-15', designation: 'AG-15.000.000СБ',
          name: 'LUN J 3.6 6.9 203 Блок нагревателя', kits_count: 2, material: 'Черная сталь',
          dest_type: 'stock', destination_label: 'Склад', status: 'complete', parts_count: 12,
          expected_pieces: 48, actual_pieces: 48, received_pieces: 0,
          shortage_pieces: 0, missing_parts_count: 0,
          shared_parts_count: 9, shared_with_codes: ['AG-10'],
          order_item_ids: [930, 932], exclusive_order_item_ids: [932], shared_order_item_ids: [930],
          parts: [
            { part_id: 34, designation: 'AG-10.002.004', name: 'Прижим', thickness_mm: 0.8, thickness_label: '0,8 мм', thickness_source: 'field', qty_per_kit: 11, expected_qty: 22, actual_qty: 22, received_qty: 0, shortage_qty: 0, status: 'ok', is_shared: true, shared_with: ['AG-10'] },
          ],
        },
      ],
      other_items: [],
      notes: [
        { kind: 'thickness_from_dxf', text: 'AG-06.000.001 (Корпус): толщина листа не заполнена в карточке, определена по имени DXF (0,8 мм)' },
        { kind: 'non_metal_excluded', text: 'AG-05.000.002 (Стекло 130х300х2) не входит в металлический комплект AG-05' },
      ],
    },
  };
}

test('v2.46.351: orderChainHtml для УТМ рендерит карточки корпусов вместо плоского .sc-oc-items', () => {
  const html = scOrderChainHtml(makeOrd591());
  assert.doesNotMatch(html, /class="sc-oc-items"/);
  assert.match(html, /class="sc-mfg-wrap"/);
  assert.match(html, /4 корпуса · 11 комплектов · 126 деталей/);
  assert.match(html, /Куда: <b>Склад<\/b>/);
  assert.match(html, /✓ всё назначено/);
  assert.match(html, /Развернуть все/);
  assert.match(html, /Свернуть все/);
  assert.match(html, /✓ Полный комплект/);
  // Общие детали и поясняющая строка
  assert.match(html, /общая с AG-15/);
  assert.match(html, /общая с AG-10/);
  assert.match(html, /9 общих деталей сложены с <b>AG-10<\/b> в исходном списке заказа/);
  assert.match(html, /для 2 комплектов AG-15/);
  // Толщина по DXF и сноска по стеклу
  assert.match(html, /по DXF/);
  assert.match(html, /AG-05\.000\.002/);
  // Прочее и строка Итого
  assert.match(html, /Прочее \/ вне комплекта/);
  assert.match(html, /Нет позиций/);
  assert.match(html, /Итого: 10 шт\. AG-06 \+ 2 шт\. AG-05 \+ 66 шт\. AG-10 \+ 48 шт\. AG-15/);
  assert.match(html, /126 шт\./);
  // Смена Куда на весь корпус
  assert.match(html, /scMfgOpenHousingDest\(591,5[,)]/);
});

test('v2.46.351: недостача, излишки и неоднозначность отображаются корректно', () => {
  const o = makeOrd591();
  o.mfg_housings.source = 'catalog_fallback';
  o.mfg_housings.housings[0].status = 'shortage';
  o.mfg_housings.housings[0].shortage_pieces = 2;
  o.mfg_housings.housings[0].parts[0].status = 'shortage';
  o.mfg_housings.housings[0].parts[0].actual_qty = 3;
  o.mfg_housings.housings[0].parts[0].shortage_qty = 2;
  o.mfg_housings.other_items = [
    { order_item_id: 999, designation: 'AG-10.002.004', name: 'Прижим', qty: 4, reason: 'ambiguous', reason_label: 'Неоднозначно (AG-10 / AG-15)', dest_type: 'stock', dest_contract_number: '' },
  ];
  o.mfg_housings.summary.other_count = 1;
  o.mfg_housings.summary.other_pieces = 4;

  const html = scOrderChainHtml(o);
  assert.match(html, /по каталогу/);
  assert.match(html, /Недостача −2 шт\./);
  assert.match(html, /3 \/ 5 шт\./);
  assert.match(html, /Неоднозначно \(AG-10 \/ AG-15\)/);
  assert.match(html, /\+ 4 шт\. прочее/);
});

test('v2.46.351: обычный (не УТМ) заказ остаётся плоским .sc-oc-items без изменений', () => {
  const html = scOrderChainHtml({
    id: 600,
    order_label: 'ORD-600',
    kind: 'goods',
    status: 'draft',
    dest_type: 'stock',
    items: [{ id: 1, item_name: 'ТЭН 3 кВт', qty: 4, unit: 'шт', dest_type: 'stock' }],
  });
  assert.match(html, /class="sc-oc-items"/);
  assert.doesNotMatch(html, /class="sc-mfg-wrap"/);
});

test('v2.46.351: версия согласована во всех файлах фронта и sw.js цел', () => {
  const vj = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8'));
  assert.equal(vj.version, 'v2.46.355');
  assert.equal(vj.date, '29.12.2026');
  assert.match(fs.readFileSync(path.join(ROOT, 'app-1.js'), 'utf8'), /APP_VERSION = "v2.46.355"/);
  assert.match(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8'), /atomus-v2\.46\.355/);
  assert.match(fs.readFileSync(path.join(ROOT, 'app-3.js'), 'utf8'), /version:'v2\.46\.355'/);
});
