// v2.46.351: редизайн экрана «Снабжение → Заказы» — вкладки стадий, счётчики, чипы назначения, контекстные действия.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const app3Code = fs.readFileSync(path.join(ROOT, 'app-3.js'), 'utf8');
const idxHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

function extractFn(src, signature) {
  const start = src.indexOf(signature);
  assert.ok(start >= 0, 'Не найдено: ' + signature);
  let i = src.indexOf('{', start);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error('Unbalanced braces for ' + signature);
}

function loadOrdersHelpers() {
  const fns = [
    extractFn(app3Code, 'function _supOrdNormalizeTab('),
    extractFn(app3Code, 'function _supOrdTabCount('),
    extractFn(app3Code, 'function _supOrdDestInfo('),
    extractFn(app3Code, 'function _supOrdShortPerson('),
    extractFn(app3Code, 'function _supOrdItemsPreview('),
    extractFn(app3Code, 'function _supOrdStageMeta('),
    extractFn(app3Code, 'function _supOrdParseTs('),
    extractFn(app3Code, 'function _supOrdFilterByPeriod('),
    extractFn(app3Code, 'function _supOrdSortList('),
    extractFn(app3Code, 'function _supOrdDateField('),
    extractFn(app3Code, 'function _supOrdCardDate('),
    extractFn(app3Code, 'function _supOrdDate('),
  ].join('\n');

  const ctx = {
    state: { supplyOrdFilter: 'open', supplyOrdPeriod: 'all', supplyOrdSort: 'newest', supplyOrdDest: 'all' },
    Date, Math, Number, String, Array, Set, Object, isNaN,
  };
  vm.createContext(ctx);
  vm.runInContext(fns, ctx);
  return ctx;
}

test('index.html содержит компактную шапку, 7 вкладок стадий и панель инструментов Заказов', () => {
  assert.match(idxHtml, /class="so-head"/);
  assert.match(idxHtml, /id="sup-ord-summary-pill"/);
  assert.match(idxHtml, /data-sup-ord="open"/);
  assert.match(idxHtml, /data-sup-ord="draft"/);
  assert.match(idxHtml, /data-sup-ord="invoice_requested"/);
  assert.match(idxHtml, /data-sup-ord="approval_group"/);
  assert.match(idxHtml, /data-sup-ord="paid_group"/);
  assert.match(idxHtml, /data-sup-ord="partial"/);
  assert.match(idxHtml, /data-sup-ord="done_group"/);
  assert.match(idxHtml, /id="sup-ord-dest-chips"/);
  assert.match(idxHtml, /id="sup-ord-period"/);
  assert.match(idxHtml, /id="sup-ord-sel-ind"/);
});

test('нормализация вкладок и подсчёт счётчиков покрывают все реальные статусы', () => {
  const h = loadOrdersHelpers();
  assert.equal(h._supOrdNormalizeTab('sent'), 'invoice_requested');
  assert.equal(h._supOrdNormalizeTab('awaiting_invoice'), 'invoice_requested');
  assert.equal(h._supOrdNormalizeTab('invoice_received'), 'approval_group');
  assert.equal(h._supOrdNormalizeTab('approval'), 'approval_group');
  assert.equal(h._supOrdNormalizeTab('to_pay'), 'approval_group');
  assert.equal(h._supOrdNormalizeTab('paid'), 'paid_group');
  assert.equal(h._supOrdNormalizeTab('shipping'), 'paid_group');
  assert.equal(h._supOrdNormalizeTab('partial'), 'partial');
  assert.equal(h._supOrdNormalizeTab('received'), 'done_group');
  assert.equal(h._supOrdNormalizeTab('closed'), 'done_group');
  assert.equal(h._supOrdNormalizeTab('cancelled'), 'done_group');

  const counts = {
    open: 95, draft: 11, invoice_requested: 8,
    invoice_received: 1, approval: 1, to_pay: 2,
    paid: 60, shipping: 7, partial: 5,
    received: 120, closed: 30, cancelled: 4,
  };
  assert.equal(h._supOrdTabCount(counts, 'open'), 95);
  assert.equal(h._supOrdTabCount(counts, 'draft'), 11);
  assert.equal(h._supOrdTabCount(counts, 'invoice_requested'), 8);
  assert.equal(h._supOrdTabCount(counts, 'approval_group'), 4);
  assert.equal(h._supOrdTabCount(counts, 'paid_group'), 67);
  assert.equal(h._supOrdTabCount(counts, 'partial'), 5);
  assert.equal(h._supOrdTabCount(counts, 'done_group'), 154);
});

test('назначение (договор / Склад), превью позиций и инициалы автора', () => {
  const h = loadOrdersHelpers();
  const d1 = h._supOrdDestInfo({ contract_number: '28АГ Гринвуд', dest_type: 'contract' });
  assert.equal(d1.kind, 'contract');
  assert.equal(d1.code, '28АГ');
  assert.equal(d1.sub, 'Гринвуд');

  const d2 = h._supOrdDestInfo({ dest_type: 'stock' });
  assert.equal(d2.kind, 'stock');
  assert.equal(d2.label, 'Склад');

  assert.equal(h._supOrdShortPerson('Иванов Алексей Александрович'), 'Иванов А.А.');
  const prev = h._supOrdItemsPreview({
    invoice_items: [{ name: 'ВО 600×300', qty: 1 }, { name: 'Каплеуловитель', qty: 2 }],
  });
  assert.equal(prev, 'ВО 600×300 ×1, Каплеуловитель ×2');
});

test('стадии и сортировка заказов работают корректно', () => {
  const h = loadOrdersHelpers();
  assert.equal(h._supOrdStageMeta({ status: 'draft' }).cls, 'draft');
  assert.equal(h._supOrdStageMeta({ status: 'invoice_requested' }).cls, 'req');
  assert.equal(h._supOrdStageMeta({ status: 'to_pay' }).cls, 'appr');
  assert.equal(h._supOrdStageMeta({ status: 'paid' }).cls, 'paid');
  assert.equal(h._supOrdStageMeta({ status: 'partial' }).cls, 'part');

  const sample = [
    { id: 1, supplier_name: 'Веста', total_amount: 11780, created_at: '2026-12-25 10:00:00' },
    { id: 2, supplier_name: 'Аиркрафтер', total_amount: 38263, created_at: '2026-12-28 10:00:00' },
  ];
  h.state.supplyOrdSort = 'amount';
  assert.equal(h._supOrdSortList(sample)[0].id, 2);
  h.state.supplyOrdSort = 'supplier';
  assert.equal(h._supOrdSortList(sample)[0].supplier_name, 'Аиркрафтер');
});
