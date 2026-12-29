// v2.46.351: панель авто- и ручного сопоставления строк счёта со строками заказа (цены с НДС, без дублей).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const sc = require('../supply-chain.js');

test('v2.46.351: бейдж НДС корректно отражает все 3 режима', () => {
  assert.match(sc.scVatBadgeText({ mode: 'on_top', rate: 22 }), /НДС 22%.*пересчитан/i);
  assert.match(sc.scVatBadgeText({ mode: 'included', rate: 20 }), /В т.ч. НДС 20%/i);
  assert.equal(sc.scVatBadgeText({ mode: 'no_vat', rate: 0 }), 'Без НДС');
});

test('v2.46.351: scInvMatchHtml рендерит блок ручного сопоставления и сводку автосопоставленных', () => {
  const data = {
    vat: { mode: 'on_top', factor: 1.22, rate: 22 },
    order_items: [
      { id: 907, item_id: 1, item_name: 'ЕН-1700 Электрический нагреватель', qty: 3, unit: 'шт.', price: 9619.14 },
      { id: 911, item_id: 2, item_name: 'RCV-500 LUX', qty: 3, unit: 'шт.', price: null },
      { id: 912, item_id: 3, item_name: 'Блок питания MeanWell DR-60-24', qty: 2, unit: 'шт.', price: null },
    ],
    lines: [
      {
        idx: 0, name: 'EH-1700 Электрический нагреватель (Новый)', qty: 3, unit: 'шт',
        price: 7884.54, price_with_vat: 9619.14, sum_with_vat: 28857.42,
        added: true, match_status: 'auto', matched_order_item_id: 907,
      },
      {
        idx: 1, name: 'RCV-500 LUX Установка приточная ROYAL Clima', qty: 4, unit: 'шт',
        price: 54986.25, price_with_vat: 67083.23, sum_with_vat: 268332.90,
        suggested_price_with_vat: 67083.23, added: false, match_status: 'pending',
        suggested_order_item_id: 911, suggested_action: 'match',
        reason: 'Другое количество (в счёте 4, в заказе 3)',
      },
      {
        idx: 2, name: 'Доставка до терминала ТК', qty: 1, unit: 'усл',
        price: 1500, price_with_vat: 1830, sum_with_vat: 1830,
        suggested_price_with_vat: 1830, added: false, match_status: 'pending',
        suggested_order_item_id: null, suggested_action: 'add_new',
        reason: 'Дополнительная позиция (доставка / упаковка)',
      },
    ],
  };

  const html = sc.scInvMatchHtml(590, data, true);
  assert.match(html, /id="sc-invlines-590"/);
  assert.match(html, /НДС 22% пересчитан/);
  assert.match(html, /Сопоставлено: 1/);
  assert.match(html, /Нужно проверить: 2/);
  // Для RCV-500 по умолчанию выбран oi:911
  assert.match(html, /<option value="oi:911" selected>/);
  assert.match(html, /Другое количество \(в счёте 4, в заказе 3\)/);
  // Для доставки по умолчанию выбран add_new
  assert.match(html, /<option value="add_new" selected>/);
  assert.match(html, /Применить сопоставление/);
  // Сводка уже сопоставленных строк + кнопка перепривязки
  assert.match(html, /Сопоставленные строки счёта \(1\)/);
  assert.match(html, /scInvMatchRemap\(590,0\)/);
});

test('v2.46.351: scBuildInvMatchLines собирает match / add_new / skip без дублей', () => {
  const payload = sc.scBuildInvMatchLines([
    { idx: 1, selection: 'oi:911', price: '67083.23', force: false },
    { idx: 2, selection: 'add_new', price: '1830', cat_item_id: null, force: false },
    { idx: 3, selection: 'skip', price: '100', force: false },
    { idx: 0, selection: 'oi:912', price: '2500', force: true },
  ]);
  assert.deepEqual(payload, [
    { idx: 1, action: 'match', order_item_id: 911, price: 67083.23 },
    { idx: 2, action: 'add_new', create: true, price: 1830 },
    { idx: 3, action: 'skip' },
    { idx: 0, action: 'match', order_item_id: 912, price: 2500, force: true },
  ]);
});

test('v2.46.351: версия согласована во всех файлах фронта', () => {
  const vj = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8'));
  assert.equal(vj.version, 'v2.46.354');
  assert.equal(vj.date, '29.12.2026');
  assert.match(fs.readFileSync(path.join(ROOT, 'app-1.js'), 'utf8'), /APP_VERSION = "v2.46.354"/);
  assert.match(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8'), /atomus-v2.46.354/);
  assert.match(fs.readFileSync(path.join(ROOT, 'app-3.js'), 'utf8'), /version:'v2.46.354'/);
});
