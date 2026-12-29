// v2.46.351: «Что закупить → УТМ» — группировка комплектов, раскрытие состава, режим комплекта, сводный заказ.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const swCode = fs.readFileSync(path.join(ROOT, 'supply-what.js'), 'utf8');
const app4Code = fs.readFileSync(path.join(ROOT, 'app-4.js'), 'utf8');

function loadWtb(utmKits) {
  const ctx = {
    window: {},
    document: { querySelector: () => null, getElementById: () => null },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    console,
    setTimeout, clearTimeout,
    URLSearchParams,
  };
  ctx.window = ctx;
  vm.runInNewContext(swCode, ctx);
  const u = ctx.__wtbUtm;
  u.st.tree = {
    items: [],
    contracts: [{ contract_id: 28, number: '28АГ/12.26', contractor_name: 'ООО Заказчик-А' }],
    utm_kits: utmKits || [],
    utm_supplier: { id: 152, name: 'УТМ', email: 'utm@example.com' },
  };
  return u;
}

const SAMPLE_KITS = [
  {
    kit_key: 'utm:10:aisi304:28',
    mfg_item_id: 10,
    designation: 'AG-10.000.000СБ',
    name: 'НВП 202 LUN',
    product_name: 'НВП 202 LUN (AISI)',
    steel: 'AISI 304',
    destination_type: 'contract',
    contract_id: 28,
    contract_number: '28АГ/12.26',
    primary_contract_item_id: 281,
    contract_item_ids: [281],
    destination_label: '28АГ Заказчик-А',
    supplier_id: 152,
    supplier_name: 'УТМ',
    kits_count: 2,
    parts_count: 2,
    full_kit_pieces: 6,
    missing_only_pieces: 5,
    has_partial_stock: true,
    dxf_count: 2,
    pdf_count: 2,
    parts: [
      { part_id: 1001, component_id: 101, designation: 'AG-10.001.001', name: 'Панель боковая', qty_per_kit: 1, need_qty: 2, stock_qty: 1, in_transit_qty: 0, to_buy_qty: 1, full_kit_qty: 2, missing_qty: 1, thickness_mm: 1.5, material: 'AISI 304' },
      { part_id: 1002, component_id: 102, designation: 'AG-10.001.002', name: 'Крышка', qty_per_kit: 2, need_qty: 4, stock_qty: 0, in_transit_qty: 0, to_buy_qty: 4, full_kit_qty: 4, missing_qty: 4, thickness_mm: 1.5, material: 'AISI 304' },
    ],
  },
  {
    kit_key: 'utm:6:black:stock',
    mfg_item_id: 6,
    designation: 'AG-06.000.000СБ',
    name: 'ПВ-УФО-1',
    product_name: 'ПВ-УФО-1',
    steel: 'Черная сталь',
    destination_type: 'stock',
    contract_id: null,
    contract_number: '',
    primary_contract_item_id: null,
    contract_item_ids: [],
    destination_label: 'Склад',
    supplier_id: 152,
    supplier_name: 'УТМ',
    kits_count: 5,
    parts_count: 1,
    full_kit_pieces: 5,
    missing_only_pieces: 5,
    has_partial_stock: false,
    dxf_count: 1,
    pdf_count: 1,
    parts: [
      { part_id: 6001, component_id: 103, designation: 'AG-06.001.001', name: 'Корпус ПВ-УФО', qty_per_kit: 1, need_qty: 5, stock_qty: 0, in_transit_qty: 0, to_buy_qty: 5, full_kit_qty: 5, missing_qty: 5, thickness_mm: 1.5, material: 'Черная сталь' },
    ],
  },
];

test('isUtmGroup распознаёт УТМ и не цепляет других поставщиков', () => {
  const u = loadWtb(SAMPLE_KITS);
  assert.equal(u.isUtmGroup({ id: 152, name: 'УТМ' }), true);
  assert.equal(u.isUtmGroup({ id: 152, name: 'ООО «УТМ»' }), true);
  assert.equal(u.isUtmGroup({ id: 10, name: 'БИС' }), false);
  assert.equal(u.isUtmGroup({ id: null, name: 'УТМ' }), false);
});

test('utmTable рендерит комплекты с маркой стали, назначением, DXF/PDF и раскрытием состава', () => {
  const u = loadWtb(SAMPLE_KITS);
  u.st.utm.open['utm:10:aisi304:28'] = true;
  const html = u.utmTable({ id: 152, name: 'УТМ', rows: [] }, SAMPLE_KITS);
  assert.match(html, /УТМ · корпуса целыми комплектами/);
  assert.match(html, /AG-10\.000\.000СБ/);
  assert.match(html, /utm-name/);
  assert.match(html, /utm-steel aisi">AISI 304/);
  assert.match(html, /utm-steel black">Черная сталь/);
  assert.match(html, /28АГ Заказчик-А/);
  assert.match(html, /Склад/);
  assert.match(html, /Есть на складе/);
  assert.match(html, /DXF ✓/);
  assert.match(html, /PDF ✓/);
  // Раскрытый состав комплекта
  assert.match(html, /utm-parts/);
  assert.match(html, /Целый комплект/);
  assert.match(html, /Только недостающее/);
  assert.match(html, /AG-10.001.001/);
  assert.match(html, /Панель боковая/);
  assert.match(html, /6&nbsp;дет./);
});

test('переключение режима full / missing меняет количество в payload и таблице', () => {
  const u = loadWtb(SAMPLE_KITS);
  u.st.utm.mode = 'full';
  let p = u.buildUtmOrderPayload([SAMPLE_KITS[0]]);
  assert.equal(p[0].positions[0].qty, 2);
  assert.equal(p[0].positions[1].qty, 4);
  assert.equal(p[0].contract_id, 28);
  assert.equal(p[0].contract_item_id, 281);

  u.st.utm.mode = 'missing';
  p = u.buildUtmOrderPayload([SAMPLE_KITS[0]]);
  assert.equal(p[0].positions[0].qty, 1);
  assert.equal(p[0].positions[1].qty, 4);
  const html = u.utmTable(null, [SAMPLE_KITS[0]]);
  assert.match(html, /5&nbsp;дет./);
});

test('выбор нескольких комплектов формирует верхнюю панель сводного заказа и проверяет марку стали', () => {
  const u = loadWtb(SAMPLE_KITS);
  // 1) Смешанные стали (AISI 304 + Черная сталь) -> предупреждение и disabled
  u.st.utm.sel['utm:10:aisi304:28'] = 1;
  u.st.utm.sel['utm:6:black:stock'] = 1;
  const warnBar = u.utmBulkBarHtml(SAMPLE_KITS);
  assert.match(warnBar, /utm-bulkbar warn/);
  assert.match(warnBar, /разные стали/);
  assert.match(warnBar, /disabled/);
  const foot = u.utmFootHtml(SAMPLE_KITS);
  assert.match(foot, /2 комплекта/);
  assert.match(foot, /всего 7&nbsp;компл./);

  // 2) Одна сталь (2 комплекта AISI 304) -> активная кнопка сводного заказа
  const sameSteelKits = [
    SAMPLE_KITS[0],
    Object.assign({}, SAMPLE_KITS[1], { kit_key: 'utm:16:aisi304:28', steel: 'AISI 304', kits_count: 1 }),
  ];
  u.st.utm.sel = { 'utm:10:aisi304:28': 1, 'utm:16:aisi304:28': 1 };
  const okBar = u.utmBulkBarHtml(sameSteelKits);
  assert.ok(!okBar.includes('warn'));
  assert.match(okBar, /Одна сталь/);
  assert.match(okBar, /Оформить выбранные \(3 компл\. · AISI 304\)/);
  assert.ok(!okBar.includes('disabled'));

  const payload = u.buildUtmOrderPayload(SAMPLE_KITS);
  assert.equal(payload.length, 2);
  assert.equal(payload[0].material, 'AISI 304');
  assert.equal(payload[1].material, 'Черная сталь');
  assert.equal(payload[1].destination_type, 'stock');
  assert.equal(payload[1].contract_id, null);
});

test('app-4.js содержит предзаполнение штатной формы и сводный заказ УТМ', () => {
  assert.ok(app4Code.includes('window.openUtmOrderFromWtb'));
  assert.ok(app4Code.includes('/api/mfg/orders/consolidated'));
  assert.ok(app4Code.includes('/api/mfg/orders/consolidated/preview'));
  assert.ok(app4Code.includes('contract_item_id: ctx.contract_item_id'));
});

test('версия v2.46.357 согласована во всех файлах фронта', () => {
  const vj = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8'));
  assert.equal(vj.version, 'v2.46.357');
  assert.equal(vj.date, '29.12.2026');
  assert.match(fs.readFileSync(path.join(ROOT, 'app-1.js'), 'utf8'), /APP_VERSION = "v2.46.357"/);
  assert.match(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8'), /atomus-v2.46.357/);
  assert.match(fs.readFileSync(path.join(ROOT, 'app-3.js'), 'utf8'), /version:'v2.46.357'/);
});
