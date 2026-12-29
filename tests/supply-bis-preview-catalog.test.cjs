// v2.46.348: каталог БИС On/Off в превью заявки для строк «Наружный блок N».
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ROOT = path.join(__dirname, '..');
const app3 = fs.readFileSync(path.join(ROOT, 'app-3.js'), 'utf8');

function load() {
  const start = app3.indexOf('function _opOutdoorBtu(name)');
  const end = app3.indexOf('function _opIsBisSupplier(draft)');
  const end2 = app3.indexOf('\n}', app3.indexOf('function _opBisOutdoorItem(orderItemId)'));
  const ctx = { _opCurrentDraft: null };
  vm.createContext(ctx);
  vm.runInContext(app3.slice(start, end2 + 2) + '\nthis.btu=_opOutdoorBtu;this.bis=_opIsBisSupplier;this.item=_opBisOutdoorItem;', ctx);
  return ctx;
}

test('мощность определяется по «Наружный блок N», как в «Что закупить»', () => {
  const c = load();
  assert.equal(c.btu('Наружный блок 60'), 60);
  assert.equal(c.btu('Наружный блок 9'), 9);
  assert.equal(c.btu('Наружный блок'), null);
  assert.equal(c.btu('Вентилятор ZPW 2000'), null);
});

test('БИС определяется по supplier_id 33 / названию, «БИС Вентиляция» — нет', () => {
  const c = load();
  assert.equal(c.bis({ supplier_id: 33, supplier_name: 'Компания БИС кондиционеры' }), true);
  assert.equal(c.bis({ supplier_id: 51, supplier_name: 'ООО Компания БИС Вентиляция' }), false);
  assert.equal(c.bis({ supplier_id: 5, supplier_name: 'ООО ТД Электрика' }), false);
});

test('кнопка каталога для БИС + «Наружный блок N» ведёт в подборку bis-price', () => {
  assert.match(app3, /async function openOpAliasPicker\(orderItemId\) \{\s*\/\/ v2\.46\.348[\s\S]*?if \(_opBisOutdoorItem\(orderItemId\)\) return openOpBisPicker\(orderItemId\);\s*return openOpAliasPickerLegacy\(orderItemId\);/);
  assert.match(app3, /\/api\/supply\/bis-price\?' \+ new URLSearchParams/);
  assert.match(app3, /JSON\.stringify\(\{ bis_price_item_id: Number\(priceItemId\) \}\)/);
  assert.match(app3, /\/onoff\$\/\.test/, 'инверторные отфильтрованы');
});

test('в превью для наружного блока единица берётся из bis_unit («шт.»)', () => {
  assert.match(app3, /it\.bis_title \? \(it\.bis_unit \|\| 'компл\.'\)/);
});

test('«Что закупить»: выбранная модель показывается как наружный блок в шт.', () => {
  const w = fs.readFileSync(path.join(ROOT, 'supply-what.js'), 'utf8');
  assert.match(w, /if \(m\.odu_code\) return/);
  assert.match(w, /bisFullName\(model\) \+ ' — ' \+ fmt\(total\) \+ ' шт\.'/);
});

test('версия v2.46.356', () => {
  assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8')).version, 'v2.46.356');
});
