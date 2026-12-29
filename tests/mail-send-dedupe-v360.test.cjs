const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const source = fs.readFileSync(path.join(__dirname, '..', 'app-3.js'), 'utf8');
function section(from, to) {
  const a = source.indexOf(from), b = source.indexOf(to, a + from.length);
  assert.notEqual(a, -1, from);
  assert.notEqual(b, -1, to);
  return source.slice(a, b);
}

function setup(api) {
  const elements = {};
  const listeners = {};
  const calls = [];
  const toasts = [];
  let confirmAnswer = false;
  function el(id) {
    return {
      id, value: '', disabled: false, innerHTML: '', style: {}, attrs: {},
      setAttribute(k, v) { this.attrs[k] = v; },
      appendChild(child) { elements[child.id] = child; child.parentElement = this; },
      remove() { delete elements[this.id]; },
    };
  }
  for (const id of ['mail-thread-pane', 'mail-reply-text', 'mail-reply-send', 'mail-compose-modal',
    'mail-compose-to', 'mail-compose-subject', 'mail-compose-body', 'mail-compose-send',
    'supplier-mail-modal', 'sm-to', 'sm-subject', 'sm-body', 'sm-send']) elements[id] = el(id);
  elements['mail-reply-text'].parentElement = elements['mail-thread-pane'];
  elements['mail-reply-text'].value = 'Ответ';
  for (const prefix of ['mail-compose-', 'sm-']) {
    elements[prefix + 'to'].value = 'supplier@example.test';
    elements[prefix + 'subject'].value = 'Тема';
    elements[prefix + 'body'].value = 'Письмо';
  }
  const state = { _mailPeer: 'supplier@example.test' };
  const context = {
    state,
    window: { crypto: webcrypto, confirm() { return confirmAnswer; } },
    document: {
      getElementById: id => elements[id] || null,
      createElement: () => el(''),
      addEventListener: (name, fn) => { listeners[name] = fn; },
    },
    Uint8Array,
    showToast: (m, type) => toasts.push({ m, type }),
    async openMailThread() {},
    async loadMailMessenger() {},
    apiPost(path, body) {
      calls.push({ path, body: JSON.parse(JSON.stringify(body)) });
      return api ? api(path, body) : Promise.resolve({ ok: true, status: 200, data: { ok: true } });
    },
  };
  vm.createContext(context);
  vm.runInContext(
    section('// v2.46.360: одна отправка сообщения', '// v2.45.696:') +
    section('async function sendNewMail()', 'function _mailInitials(n)') +
    section('async function sendSupplierMail()', '// v2.45.427:'), context);

  function key(id, opts = {}) {
    const e = { key: 'Enter', target: elements[id] || { id }, prevented: false, stopped: false,
      preventDefault() { this.prevented = true; },
      stopImmediatePropagation() { this.stopped = true; }, ...opts };
    listeners.keydown(e);
    return e;
  }
  return { context, state, elements, calls, toasts, key,
    confirm(v) { confirmAnswer = v; } };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
const success = { ok: true, status: 200, data: { ok: true } };

for (const peer of ['supplier@example.test', 'max:101', 'maxs:102']) {
  test('ответ в ' + peer + ': блокировка повторных нажатий и индикатор', async () => {
    const d = deferred();
    const t = setup(() => d.promise);
    t.state._mailPeer = peer;
    const first = t.context.sendMailReply();
    await t.context.sendMailReply();
    await t.context.sendMailReply();
    assert.equal(t.calls.length, 1);
    assert.equal(t.elements['mail-reply-send'].disabled, true);
    assert.equal(t.elements['mail-reply-text'].disabled, true);
    assert.equal(t.elements['mail-reply-sending'].textContent, 'Отправляется…');
    assert.equal(t.key('mail-reply-text').prevented, true);
    assert.equal(t.key('mail-reply-text', { ctrlKey: true }).prevented, true);
    assert.equal(t.key('mail-reply-text', { metaKey: true }).prevented, true);
    assert.ok(t.calls[0].body.client_request_id.length >= 8);
    d.resolve(success);
    await first;
    assert.equal(t.elements['mail-reply-send'].disabled, false);
    assert.equal(t.elements['mail-reply-text'].value, '');
    assert.equal(t.elements['mail-reply-sending'], undefined);
    assert.equal(t.key('mail-reply-text').prevented, false);

    t.elements['mail-reply-text'].value = 'Ответ';
    await t.context.sendMailReply();
    assert.equal(t.calls.length, 2);
    assert.notEqual(t.calls[0].body.client_request_id, t.calls[1].body.client_request_id);
  });
}

test('после сетевой ошибки нет автоматического повтора, ручной повтор использует тот же ключ', async () => {
  let n = 0;
  const t = setup(async () => {
    if (++n === 1) throw new Error('network');
    return success;
  });
  await t.context.sendMailReply();
  await new Promise(r => setImmediate(r));
  assert.equal(t.calls.length, 1);
  assert.equal(t.elements['mail-reply-text'].value, 'Ответ');
  assert.equal(t.elements['mail-reply-send'].disabled, false);
  await t.context.sendMailReply();
  assert.equal(t.calls.length, 2);
  assert.equal(t.calls[0].body.client_request_id, t.calls[1].body.client_request_id);
});

test('перерисовка диалога сохраняет блокировку, завершение не очищает другой диалог', async () => {
  const d = deferred();
  const t = setup(() => d.promise);
  const p = t.context.sendMailReply();
  t.elements['mail-reply-send'].disabled = false;
  t.context._mailSyncReplySending(t.state._mailPeer);
  assert.equal(t.elements['mail-reply-send'].disabled, true);

  t.state._mailPeer = 'other@example.test';
  t.elements['mail-reply-text'] = { ...t.elements['mail-reply-text'], value: 'Другой черновик', disabled: false };
  d.resolve(success);
  await p;
  assert.equal(t.elements['mail-reply-text'].value, 'Другой черновик');
});

for (const [name, fn, button, textarea] of [
  ['Написать письмо', 'sendNewMail', 'mail-compose-send', 'mail-compose-body'],
  ['письмо поставщику', 'sendSupplierMail', 'sm-send', 'sm-body'],
]) {
  test(name + ': двойная отправка заблокирована', async () => {
    const d = deferred();
    const t = setup(() => d.promise);
    const p = t.context[fn]();
    await t.context[fn]();
    assert.equal(t.calls.length, 1);
    assert.equal(t.elements[button].disabled, true);
    assert.match(t.elements[button].innerHTML, /Отправляется…/);
    assert.equal(t.key(textarea, { ctrlKey: true }).prevented, true);
    assert.equal(t.calls[0].path, '/api/mail/compose');
    assert.ok(t.calls[0].body.client_request_id);
    d.resolve(success);
    await p;
  });
}

test('после отказа сервера новый запрос отправляется только с подтверждением', async () => {
  let n = 0;
  const t = setup(async () => ++n === 1
    ? { ok: false, status: 502, data: { ok: false, message: 'Ошибка' } }
    : success);
  await t.context.sendMailReply();
  await t.context.sendMailReply();
  assert.equal(t.calls.length, 1);
  t.confirm(true);
  await t.context.sendMailReply();
  assert.equal(t.calls.length, 2);
  assert.notEqual(t.calls[0].body.client_request_id, t.calls[1].body.client_request_id);
});
