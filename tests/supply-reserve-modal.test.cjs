// v2.46.342: модалка «Резерв под изделие» — сортировка, фильтры, поиск, пересчёт, payload.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
function ui() {
  const window = {};
  const context = { window, localStorage: { getItem: () => null }, document: { querySelector: () => null, getElementById: () => null }, URLSearchParams, console };
  const code = fs.readFileSync(path.join(__dirname, '../supply-what.js'), 'utf8').replace(/\}\)\(\);\s*$/,
    'window.qa={reserveRowsFromPreview,reserveSorted,reserveVisible,reserveAfter,reserveSummary,reservePayload,rsvRowHtml,reserveModalHtml,rsvSet:(v)=>{rsv=v;}};})();');
  vm.runInNewContext(code, context);
  return window.qa;
}
const names = ['Корпус металлический ЩМП-2-1 36, 500×400×150', 'Выключатель автоматический CHINT NXB-63S 1P C32 4,5 кА',
  'Модульный автоматический выключатель NXB-63S 1P C20 4.5kA', 'Программируемый контроллер C-pro 3 OEM EPB9OR, открытая плата',
  'Панель оператора GL070E 7"', 'Блок питания на DIN-рейку Faraday U 12W/12–24V', 'Реле промежуточное', 'Клемма 2,5',
  'Шина нулевая', 'Кабель-канал 40х40', 'Наконечник НШВИ', 'Лампа сигнальная', 'Кнопка пуск', 'Переключатель',
  'Датчик влажности OPTIMUS, 0–100%', 'Датчик NTC TMF 1,5 м'];
const spec = [[3, 5], [3, 9], [6, 10], [3, 3], [3, 7], [3, 11], [2, 4], [10, 50], [1, 3], [2, 6], [20, 100], [2, 5], [1, 2], [1, 4], [3, 8], [6, 24]];
function fixture() {
  const items = [{ component_id: 100, name: 'Контактор CHINT NC1-1210, 12 А, катушка 230 В AC, 1NO', unit: 'шт.', qty: 4, available: 4, need: 6, free: 4 }];
  names.forEach((n, i) => { const [need, free] = spec[i]; items.push({ component_id: 101 + i, name: n, unit: 'шт.', qty: need, available: need, need, free }); });
  const row = { contract_id: 23, contract_item_id: 300, contract_number: '28АГ/12.26', name: 'Щит управления ЩУ 001.003', qty: 3, unit: 'шт.', children: [] };
  return { preview: { items }, row };
}
const plain = (x) => JSON.parse(JSON.stringify(x));

test('строки: частичная сверху, максимум по умолчанию, все отмечены', () => {
  const h = ui(), { preview, row } = fixture();
  const rows = h.reserveRowsFromPreview(preview, row, null);
  assert.equal(rows.length, 17);
  const sorted = h.reserveSorted(rows);
  assert.equal(sorted[0].component_id, 100);
  assert.equal(sorted[0].partial, true);
  assert.equal(sorted.filter(r => r.partial).length, 1);
  assert.ok(rows.every(r => r.checked));
  assert.equal(sorted[0].qty, 4);
  assert.equal(sorted[0].max, 4);
  const zero = rows.find(r => r.component_id === 104);
  assert.deepEqual(plain(h.reserveAfter(zero)), { free: 3, after: 0, zero: true, badge: 'zero' });
  assert.equal(h.reserveAfter(sorted[0]).badge, 'short');
  const html = h.rsvRowHtml(sorted[0]);
  assert.match(html, /На складе не хватает 2 шт\. — они останутся в «Что закупить»/);
  assert.match(html, /rsv-badge-short">4 → 0</);
  assert.match(h.rsvRowHtml(zero), /3 → 0 \(под ноль\)/);
});

test('фильтры и поиск', () => {
  const h = ui(), { preview, row } = fixture();
  const rows = h.reserveRowsFromPreview(preview, row, null);
  assert.equal(h.reserveVisible(rows, 'all', '').length, 17);
  assert.equal(h.reserveVisible(rows, 'full', '').length, 16);
  assert.equal(h.reserveVisible(rows, 'partial', '').length, 1);
  assert.equal(h.reserveVisible(rows, 'partial', '')[0].component_id, 100);
  assert.equal(h.reserveVisible(rows, 'all', 'датчик').length, 2);
  assert.equal(h.reserveVisible(rows, 'full', 'КОНТАКТОР').length, 0);
  assert.equal(h.reserveVisible(rows, 'all', 'контактор').length, 1);
});

test('пересчёт «Свободно → после» при изменении количества и снятии галочки', () => {
  const h = ui(), { preview, row } = fixture();
  const rows = h.reserveRowsFromPreview(preview, row, null);
  const korpus = rows.find(r => r.component_id === 101); // нужно 3, свободно 5
  assert.deepEqual(plain(h.reserveAfter(korpus)), { free: 5, after: 2, zero: false, badge: '' });
  korpus.qty = 1;
  assert.equal(h.reserveAfter(korpus).after, 4);
  korpus.checked = false;
  assert.deepEqual(plain(h.reserveAfter(korpus)), { free: 5, after: 5, zero: false, badge: '' });
  korpus.checked = true; korpus.qty = 5 > korpus.max ? korpus.max : 5;
  const ctrl = rows.find(r => r.component_id === 104);
  ctrl.qty = 2;
  assert.deepEqual(plain(h.reserveAfter(ctrl)), { free: 3, after: 1, zero: false, badge: '' });
  const part = rows.find(r => r.component_id === 100);
  part.qty = 3;
  assert.deepEqual(plain(h.reserveAfter(part)), { free: 4, after: 1, zero: false, badge: '' });
});

test('подвал: выбрано, единицы, что останется в «Что закупить»', () => {
  const h = ui(), { preview, row } = fixture();
  const rows = h.reserveRowsFromPreview(preview, row, null);
  let s = h.reserveSummary(rows);
  assert.equal(s.selected, 17);
  assert.equal(s.units, 73);
  assert.equal(s.main, 'Выбрано: 17 из 17 позиций · 73 ед. в резерв');
  assert.equal(s.leftText, 'После резерва к закупке останется 1 позиция (Контактор CHINT NC1-1210, 12 А, катушка 230 В AC, 1NO — 2 шт.)');
  rows.find(r => r.component_id === 101).checked = false; // нужно 3
  s = h.reserveSummary(rows);
  assert.equal(s.selected, 16);
  assert.equal(s.units, 70);
  assert.equal(s.leftPositions, 2);
  assert.equal(s.leftText, 'После резерва к закупке останется 2 позиции (5 шт.)');
  rows.forEach(r => { r.checked = false; });
  s = h.reserveSummary(rows);
  assert.equal(s.selected, 0);
});

test('payload: только отмеченные с qty > 0 и введённым количеством', () => {
  const h = ui(), { preview, row } = fixture();
  const rows = h.reserveRowsFromPreview(preview, row, null);
  rows.find(r => r.component_id === 101).qty = 2;
  rows.find(r => r.component_id === 102).checked = false;
  rows.find(r => r.component_id === 103).qty = 0;
  const p = plain(h.reservePayload({ dry_run: true, contract_id: 23, contract_item_id: 300 }, rows));
  assert.equal(p.dry_run, false);
  assert.equal(p.items.length, 15);
  assert.deepEqual(p.items.find(i => i.component_id === 101), { component_id: 101, qty: 2 });
  assert.ok(!p.items.some(i => i.component_id === 102 || i.component_id === 103));
  assert.deepEqual(p.items.find(i => i.component_id === 100), { component_id: 100, qty: 4 });
});

test('шапка: договор, серия, число позиций; старый бэкенд без need/free', () => {
  const h = ui(), { preview, row } = fixture();
  const rows = h.reserveRowsFromPreview(preview, row, null);
  h.rsvSet({ rows });
  const html = h.reserveModalHtml(row, preview);
  assert.match(html, /Резерв под изделие <span class="rsv-contract">28АГ\/12\.26<\/span>/);
  assert.match(html, /Серия × 3 шт\./);
  assert.match(html, /17 позиций со склада/);
  assert.match(html, /data-confirm-reserve/);
  const old = h.reserveRowsFromPreview({ items: [{ component_id: 5, name: 'Блок', qty: 2, unit: 'шт.' }] },
    { children: [{ component_id: 5, remaining_need: 4, stock_free: 2 }] }, null);
  assert.equal(old[0].need, 4);
  assert.equal(old[0].partial, true);
  assert.equal(old[0].qty, 2);
});

test('версия совмещённого выпуска', () => {
  assert.equal(JSON.parse(fs.readFileSync(path.join(__dirname, '../version.json'), 'utf8')).version, 'v2.46.348');
});
