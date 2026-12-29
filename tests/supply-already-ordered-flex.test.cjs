// v2.46.351: «Уже заказали → Выбрать счёт поставщика» — ручное сопоставление и пустой счёт.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '../supply-what.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../supply-what.css'), 'utf8');
const picker = src.slice(src.indexOf('function openInvoicePicker('), src.indexOf('async function startRecorded('));
const recorded = src.slice(src.indexOf('async function startRecorded('), src.indexOf('// ===== v2.46.334'));

test('пикер получает позиции договора', () => {
  assert.match(src, /function openInvoicePicker\(box, currentId, onPick, needLines\)/);
  assert.match(recorded, /openInvoicePicker\(box, invoice && invoice\.id, setInvoice, lines\)/);
});

test('ручное сопоставление: свободные строки счёта, выбор позиции договора и количество', () => {
  assert.match(picker, /data\.free_items/);
  assert.match(picker, /Свободные позиции счёта — сопоставьте вручную/);
  assert.match(picker, /data-free-check=/);
  assert.match(picker, /data-free-target=/);
  assert.match(picker, /data-free-qty=/);
  assert.match(picker, /invoice\.flexManual/);
  assert.match(css, /\.wtb-flex-manual/);
});

test('пустой счёт: не блокируется, форма количества и цены', () => {
  assert.match(picker, /В счёте ещё нет строк — добавим выбранные позиции прямо в этот счёт при привязке/);
  assert.match(picker, /data-create-qty=/);
  assert.match(picker, /data-create-price=/);
  assert.match(picker, /invoice\.flexCreate/);
  assert.match(css, /\.wtb-flex-create/);
});

test('форма «Уже заказали» отправляет ручное сопоставление и create_items', () => {
  assert.match(recorded, /payload\.invoice_line_id = Number\(manual\.invoice_line_id\); payload\.manual_match = true;/);
  assert.match(recorded, /create_items: invoice && invoice\.flexCreate/);
});

test('версия v2.46.353', () => {
  assert.equal(JSON.parse(fs.readFileSync(path.join(__dirname, '../version.json'), 'utf8')).version, 'v2.46.353');
  assert.match(fs.readFileSync(path.join(__dirname, '../sw.js'), 'utf8'), /atomus-v2\.46\.353/);
  assert.match(fs.readFileSync(path.join(__dirname, '../app-1.js'), 'utf8'), /APP_VERSION = "v2\.46\.353"/);
});
