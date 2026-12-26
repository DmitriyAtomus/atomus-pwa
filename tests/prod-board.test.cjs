// v2.46.341: «Производство → Главная» — серии, секции очереди, сворачивание пустых колонок, фильтры.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
globalThis.plural = (n, one, few, many) => {
  const a = n % 10, b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 10 || b >= 20) ? few : many;
};
globalThis.formatPkbDate = s => s.slice(8, 10) + '.' + s.slice(5, 7);
const pb = require('../prod-board.js');

const miss = (id, name, deficit = 1) => ({ component_id: id, component_name: name, deficit, unit: 'шт.', is_critical: true });
const work = (id, o = {}) => ({ id, model_id: 1, model_name: 'Форсунка', status: 'queue', qty: 1, contract_id: null, has_bom: true, missing_components: [], ...o });

test('одинаковые работы модели и договора — одна серия, каждая работа внутри доступна', () => {
  const groups = pb.ppbGroupSeries([1, 2, 3, 4, 5, 6].map(i => work(i)));
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].works.map(w => w.id), [1, 2, 3, 4, 5, 6]);
});

test('серия не смешивает договор, комплектность, дефицит, количество, исполнение и закреплённые', () => {
  const base = work(1);
  const other = [work(2, { contract_id: 27 }), work(3, { model_id: 2 }), work(4, { missing_components: [miss(5, 'Клапан')] }),
    work(5, { missing_components: [miss(5, 'Клапан', 2)] }), work(6, { qty: 2 }), work(7, { bom_configuration: { total_power_kw: 20 } }),
    work(8, { queue_pin: 1 }), work(9, { model_id: null, work_type: 'repair', description: 'Ремонт А' }), work(10, { model_id: null, work_type: 'repair', description: 'Ремонт Б' })];
  assert.equal(pb.ppbGroupSeries([base, ...other]).length, 10);
});

test('очередь: сначала готовые к запуску, затем ждут детали; порядок умной очереди сохранён', () => {
  const wait = o => ({ missing_components: [miss(1, 'Клапан')], is_blocked: true, ...o });
  const works = [work(1, wait({ model_id: 7 })), work(2), work(3, wait({ model_id: 8 })), work(4, { model_id: 5 })];
  const sec = pb.ppbQueueSections(works, [3, 1, 4, 2]);
  assert.deepEqual(sec.map(s => [s.key, s.count]), [['ready', 2], ['wait', 2]]);
  assert.deepEqual(sec.map(s => s.groups.map(g => g.works[0].id)), [[4, 2], [3, 1]]);
  assert.deepEqual(pb.ppbQueueSections([works[0]], []).map(s => s.key), ['wait']);
});

test('пустые колонки сворачиваются в 56px, непустые и раскрытые вручную — полные', () => {
  const layout = pb.ppbLayout({ queue: 60, in_progress: 3, review: 1, packing: 0, done: 2 }, new Set(), true);
  assert.deepEqual(layout.filter(c => c.strip).map(c => c.key), ['packing', 'done']);
  assert.equal(pb.ppbTemplate(layout), 'minmax(56px,1.2fr) minmax(56px,1.4fr) minmax(56px,0.95fr) minmax(56px,0fr) minmax(56px,0fr)');
  assert.equal(pb.ppbLayout({ queue: 1, packing: 1 }, new Set(), true).find(c => c.key === 'packing').strip, false);
  assert.equal(pb.ppbLayout({ queue: 1, packing: 0 }, new Set(['packing']), true).find(c => c.key === 'packing').strip, false);
  assert.equal(pb.ppbLayout({ queue: 1, done: 0 }, new Set(), false).find(c => c.key === 'done').strip, false);
  assert.equal(pb.ppbLayout({}, new Set(), true).filter(c => !c.strip).length, 1, 'все пусто — одна колонка остаётся');
});

test('фильтры: готовы к сборке, ждут детали, договор, на склад', () => {
  const works = [work(1), work(2, { missing_components: [miss(1, 'Клапан')] }), work(3, { status: 'in_progress', is_blocked: true, contract_id: 27 }),
    work(4, { status: 'review', contract_id: 27 }), work(5, { kit_status: 'missing' }), work(6, { has_bom: false })];
  const ids = f => works.filter(f).map(w => w.id);
  assert.deepEqual(ids(pb.ppbIsReady), [1, 6]);
  assert.deepEqual(ids(pb.ppbIsWaiting), [2, 3, 5]);
  assert.deepEqual(ids(w => pb.ppbMatchContract(w, 27)), [3, 4]);
  assert.deepEqual(ids(w => pb.ppbMatchContract(w, 'stock')), [1, 2, 5, 6]);
  assert.equal(ids(w => pb.ppbMatchContract(w, null)).length, 6);
});

test('чипы договоров строятся из работ, «На склад» последним', () => {
  const works = [work(1), work(2), work(3), work(4, { contract_id: 25, contract_number: '25ТД/10.26' }),
    work(5, { contract_id: 28, contract_number: '№ 28АГ/12.26' }), work(6, { contract_id: 28, contract_number: '№ 28АГ/12.26' })];
  assert.deepEqual(pb.ppbContractChips(works).map(c => c.label), ['28АГ/12.26', '25ТД/10.26', 'На склад']);
});

test('причина называет детали, количество и поставщика', () => {
  const one = work(1, { status: 'in_progress', is_blocked: true, missing_components: [miss(1, '(1N) AG-02.001.001 Крышка ГИБКА')],
    missing_preview: [{ name: '(1N) AG-02.001.001 Крышка ГИБКА', qty: 1, unit: 'шт.', supplier: 'УТМ' }] });
  const text = (w, s) => { const r = pb.ppbReason(w, s); return r.head + r.text; };
  assert.equal(text(one), 'Не хватает 1 детали: (1N) AG-02.001.001 Крышка ГИБКА · 1 шт. (УТМ)');
  const six = work(2, { missing_components: [1, 2, 3, 4, 5, 6].map(i => miss(i, 'Деталь ' + i)) });
  assert.equal(text(six, true), 'Нет 6 деталей: Деталь 1, Деталь 2, Деталь 3…', 'без missing_preview (старый бэкенд) тоже работает');
  assert.match(text(work(3, { missing_components: Array.from({ length: 21 }, (_, i) => miss(i, 'Д')) })), /^Нет 21 детали:/);
});

test('зелёная плашка только когда наличие подтверждено', () => {
  assert.match(pb.ppbReason(work(1)).head, /Все комплектующие в наличии на складе/);
  assert.match(pb.ppbReason(work(1, { assembly_built: true })).head, /Полный комплект деталей выдан со склада/);
  assert.equal(pb.ppbReason(work(1, { has_bom: false })).cls, 'none');
  assert.equal(pb.ppbReason(work(1, { kit_status: 'missing' })).cls, 'bad');
  const r = pb.ppbReason(work(1, { status: 'review', progress: 100, finished_at: '2026-12-22 10:00:00' }));
  assert.equal(r.head + r.text, '✓ Сборка 100% · ждёт приёмку с 22.12');
});

test('плашка отгрузки берёт самую просроченную или ближайшую', () => {
  const c = (id, number, days_to_deadline) => ({ id, number, days_to_deadline });
  assert.deepEqual(pb.ppbShipment([c(1, '28АГ/12.26', 5), c(2, '25ТД/10.26', -1), c(3, 'X', null)]), { id: 2, late: true, text: 'Отгрузка 25ТД/10.26 · просрочка 1 дн.' });
  assert.equal(pb.ppbShipment([c(1, '28АГ/12.26', 5)]).late, false);
  assert.equal(pb.ppbShipment([]), null);
});

test('файлы подключены, версия v2.46.341 одна и та же везде', () => {
  assert.match(read('index.html'), /href="\/prod-board\.css"/);
  assert.match(read('index.html'), /src="\/prod-board\.js"/);
  assert.match(read('sw.js'), /'\/prod-board\.js',\n\s*'\/prod-board\.css'/);
  const v = JSON.parse(read('version.json'));
  assert.deepEqual([v.version, v.date], ['v2.46.341', '26.12.2026']);
  assert.match(read('app-1.js'), /const APP_VERSION = "v2\.46\.341"/);
  assert.match(read('sw.js'), /atomus-v2\.46\.341/);
  assert.match(read('app-3.js'), /const HELP_CHANGELOG = \[\s*\{version:'v2\.46\.341',date:'26\.12\.2026'/);
});
