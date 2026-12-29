const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'app-3.js'), 'utf8');
const app1 = fs.readFileSync(path.join(__dirname, '..', 'app-1.js'), 'utf8');

function section(src, from, to) {
  const a = src.indexOf(from), b = src.indexOf(to, a);
  assert.notEqual(a, -1, from);
  assert.notEqual(b, -1, to);
  return src.slice(a, b);
}

function setup(api) {
  const elements = {};
  const timers = new Map();
  let tid = 0;
  const calls = [];
  const state = {
    _mailConvs: [
      { peer: 'a@example.test', channel: 'email', from_name: 'Иван', preview: 'Обычная почта' },
      { peer: 'max:1', channel: 'max', from_name: 'Мария', preview: 'Обычный MAX' },
    ],
  };
  let html = '';
  const list = {
    writes: 0,
    get innerHTML() { return html; },
    set innerHTML(v) {
      html = v; this.writes++;
      elements['mail-conv-content'] = { innerHTML: '', parentNode: list };
      elements['mail-conv-search'] = { value: state._mailSearch || '', focus() {} };
      elements['mail-conv-search-clear'] = { hidden: true };
    },
  };
  elements['mail-conv-list'] = list;
  const context = {
    state,
    document: { getElementById: id => elements[id] || null },
    setTimeout(fn) { timers.set(++tid, fn); return tid; },
    clearTimeout(id) { timers.delete(id); },
    async apiGet(url) { calls.push(url); return api ? api(url) : { conversations: [] }; },
    _mailAvaCls() { return 'c0'; },
    _mailInitials() { return 'И'; },
  };
  vm.createContext(context);
  const code =
    app1.slice(app1.indexOf('function escapeHtml('), app1.indexOf('}', app1.indexOf('function escapeHtml(')) + 1) +
    section(source, '// v2.46.358: поиск по диалогам Почты и MAX', '// v2.45.930: новое письмо') +
    section(source, 'function _mailChanIcon(', '// v2.45.803:') +
    section(source, 'function _mailPrettyText(body)', 'function _mailSplitBody(body)');
  vm.runInContext(code, context);
  const flush = async () => {
    const jobs = [...timers.values()];
    timers.clear();
    jobs.forEach(fn => fn());
    await new Promise(resolve => setImmediate(resolve));
  };
  return { context, state, elements, list, timers, calls, flush,
    content: () => elements['mail-conv-content'].innerHTML };
}

const found = [
  { peer: 'a@example.test', channel: 'email', from_name: 'Иван',
    search_match: { field: 'body', parts: [
      { text: '…подтвердите ', match: false }, { text: 'ДОСТАВКУ', match: true }] } },
  { peer: 'max:1', channel: 'max', from_name: 'Мария',
    search_match: { field: 'body', parts: [{ text: 'доставка MAX', match: true }] } },
];

test('поиск с задержкой, вкладки, подсветка и возврат к обычному списку', async () => {
  const t = setup(() => ({ conversations: found }));
  t.context._mailRenderList();
  const input = t.elements['mail-conv-search'];
  assert.match(t.list.innerHTML, /mail-conv-search/);
  assert.match(t.list.innerHTML, /Написать письмо/);

  t.context._mailSearchInput('д');
  t.context._mailSearchInput('доста');
  t.context._mailSearchInput('достав');
  assert.equal(t.calls.length, 0);
  assert.equal(t.timers.size, 1);
  await t.flush();
  assert.equal(t.calls.length, 1);
  let params = new URL(t.calls[0], 'http://localhost').searchParams;
  assert.equal(params.get('q'), 'достав');
  assert.equal(params.get('channel'), 'all');
  assert.match(t.content(), /<mark class="mm-hit">ДОСТАВКУ<\/mark>/);
  assert.match(t.content(), /Мария/);

  t.context._mailSetFilter('max');
  await new Promise(resolve => setImmediate(resolve));
  params = new URL(t.calls[1], 'http://localhost').searchParams;
  assert.equal(params.get('channel'), 'max');
  assert.doesNotMatch(t.content(), /Иван/);
  assert.match(t.content(), /Мария/);

  t.context._mailRenderList();
  assert.equal(t.elements['mail-conv-search'], input);
  assert.equal(t.list.writes, 1);
  assert.equal(input.value, 'достав');

  t.context._mailSearchClear();
  assert.equal(t.timers.size, 0);
  assert.match(t.content(), /Обычный MAX/);
  t.context._mailSetFilter('all');
  assert.match(t.content(), /Обычная почта/);
  assert.match(t.content(), /Обычный MAX/);
});

test('устаревший ответ не заменяет новый поиск или очищенный список', async () => {
  const pending = [];
  const t = setup(url => new Promise(resolve => pending.push({ url, resolve })));
  t.context._mailRenderList();
  t.context._mailSearchInput('первый');
  await t.flush();
  t.context._mailSearchInput('второй');
  await t.flush();
  pending[1].resolve({ conversations: [found[1]] });
  await new Promise(resolve => setImmediate(resolve));
  pending[0].resolve({ conversations: [found[0]] });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(t.content(), /Мария/);
  assert.doesNotMatch(t.content(), /Иван/);

  t.context._mailSearchInput('третий');
  await t.flush();
  t.context._mailSearchClear();
  pending[2].resolve({ conversations: [found[0]] });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(t.content(), /Обычная почта/);
  assert.doesNotMatch(t.content(), /mm-search-snippet/);
});

test('фрагменты поиска и декодированное письмо выводятся безопасно', () => {
  const t = setup();
  t.state._mailSearch = 'script';
  const snippet = t.context._mailSearchSnippet({ search_match: {
    field: 'body', parts: [{ text: '<script>alert(1)<\/script><img src=x onerror=alert(2)>', match: true }]
  } });
  assert.doesNotMatch(snippet, /<script|<img/);
  assert.match(snippet, /&lt;script&gt;/);

  const body = t.context._mailBodyHtml('<img src=x onerror=alert(1)> https://example.test/"onmouseover="alert(1)');
  assert.doesNotMatch(body, /<img|href="https:\/\/example\.test\/"onmouseover/);
  assert.match(body, /&lt;img/);
  assert.equal((body.match(/<a /g) || []).length, 1);
  const anchor = body.match(/<a [^>]*>/)[0];
  assert.equal((anchor.match(/"/g) || []).length, 6);
});

test('подсветка имени не зависит от регистра кириллицы', () => {
  const t = setup();
  t.state._mailSearch = 'ИВАН';
  assert.equal(t.context._mailHighlight('<Иван> иван'), '&lt;<mark class="mm-hit">Иван</mark>&gt; <mark class="mm-hit">иван</mark>');
});
