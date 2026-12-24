/* NODE_PATH=/workspace/pw-tools/node_modules node tests/supply-order-email-browser.cjs
 * v2.46.335: письмо поставщику после сводного заказа и из карточки заказа.
 * Сервер и почта — в памяти страницы, писем не отправляется. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
const {openStand, root} = require('./supply-suppliers-fixture.cjs');
const source = fs.readFileSync(path.join(root, 'app-3.js'), 'utf8');
const out = process.env.WTB_EMAIL_OUTPUT || '/workspace/wtb-order-email';
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b);
}
const cardCode = [
  section('async function openExistingShoppingDraft(orderId)', '// «Сформировать заказ»'),
  section('let _opCurrentDraft = null;', 'async function _opFillAliasDatalist'),
  section('function _opBuildItemsHTML(items)', '// v2.45.238: дебаунс'),
  section('async function submitOrderPreview(orderId)', '// ===== Функции для работы с готовыми заказами'),
  section('async function sendSupplyOrderByEmail(orderId)', '// v2.44.35: bulk-выбор'),
  section('function renderSupplyOrderDetail(o)', 'async function openAddOrderItem'),
].join('\n');

const TAG = '[wtb-request-1000000008:9410379a-44b7-49f0-9bac-be054b602380:2ee281a8bc682e895d695f5cf4155af21275136d6e8a9c35255f4523af3f9780]';

async function installCard(page) {
  await page.evaluate(() => {
    window.API_BASE = ''; window.TOKEN_KEY = 'fixture-token';
    window.state = Object.assign(window.state || {}, {user: {roles: ['director']}, currentSupplyOrderId: 563});
    window.cache = window.cache || {};
    window.escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    window.canManageSupply = () => true; window.dupOrderPill = () => ''; window.supOrdDup = () => null;
    window._opFillAliasDatalist = () => {};
    window.loadSupplyOrders = () => {}; window.loadSupplyShopping = () => {};
    window.mailCalls = [];
    window.order563 = {id: 563, order_label: 'ORD-563', status: 'invoice_requested', status_label: 'Запрос счёта',
      supplier_id: 9, supplier_name: 'ООО Вектор', supplier_email: 'Goncharova.i@vplus33.ru', contract_number: '', dest_contract_numbers: ['27АГ/12.26'],
      comment: 'Сводный заказ из «Что закупить» · договор: 27АГ/12.26. Письмо поставщику из CRM автоматически не отправлялось. ' + TAGV,
      items_count: 2, items: [
        {id: 1, item_name: 'Автоматическая система управления ЩУ-001.006.2', item_unit: 'шт.', qty: 1, comment: 'wtb:ci=193 · Автоматическая система управления ЩУ-001.006.2'},
        {id: 2, item_name: 'Клемма проходная WAGO 2002-1201', item_unit: 'шт.', qty: 4, comment: 'wtb:ci=194 · ЩУ Ш1'}]};
    window.preview563 = Object.assign({}, window.order563, {preview: {to: 'Goncharova.i@vplus33.ru',
      subject: '[Заявка ORD-563] Запрос счёта · договор №27АГ/12.26',
      body: 'Уважаемый ООО Вектор!\n\nНаправляем Вам заявку № ORD-563 на поставку комплектующих (2 позиций).\n\nСписок позиций:\n  1. Автоматическая система управления ЩУ-001.006.2 — 1 шт.\n  2. Клемма проходная WAGO 2002-1201 (арт. 2002-1201) — 4 шт.'}});
    const origPost = window.apiPost;
    window.fetch = async (url, options = {}) => {
      const u = String(url); mailCalls.push({url: u, method: options.method || 'GET', body: options.body});
      const m = u.match(/\/api\/supply-orders\/(\d+)\/preview$/);
      if (m) {
        const id = Number(m[1]);
        if (id === 563) return {ok: true, json: async () => preview563};
        const created = (fake.orders || []).find(o => o.id === id) || {};
        const sup = fake.suppliers.find(s => s.id === created.supplier_id) || {};
        const contracts = [...new Set((created.items || []).map(it => (fake.contracts.find(c => c.contract_id === it.contract_id) || {}).number).filter(Boolean))];
        const lines = (created.items || []).map((it, i) => {
          const row = fake.rows.find(r => r.contract_item_id === it.contract_item_id);
          const c = it.component_id && row ? row.children.find(x => x.component_id === it.component_id) : row;
          return '  ' + (i + 1) + '. ' + (c ? c.name : 'Позиция') + (c && c.sku ? ' (арт. ' + c.sku + ')' : '') + ' — ' + it.qty + ' ' + (c ? c.unit : 'шт.');
        });
        return {ok: true, json: async () => ({id, order_label: 'ORD-' + id, supplier_email: sup.email || '', items_count: lines.length,
          items: (created.items || []).map((it, i) => ({id: i + 1, item_name: 'Позиция ' + (i + 1), item_unit: 'шт.', qty: it.qty})),
          preview: {to: sup.email || '', subject: '[Заявка ORD-' + id + '] Запрос счёта' + (contracts.length ? ' · ' + (contracts.length > 1 ? 'договоры №' : 'договор №') + contracts.join(', №') : ''),
            body: 'Список позиций:\n' + lines.join('\n')}})};
      }
      if (/\/send-email$/.test(u)) return {ok: true, json: async () => ({success: true, message: 'Отправлено (тест)'})};
      throw new Error('Unexpected fetch ' + u);
    };
    window.loadSupplyOrderDetail = async () => {
      // после отправки сервер сохраняет subject_used и убирает фразу
      order563 = Object.assign({}, order563, {subject_used: 'тема', to_email: 'x', comment: order563.comment.replace(' Письмо поставщику из CRM автоматически не отправлялось.', '')});
      renderSupplyOrderDetail(order563);
    };
  });
}

(async () => {
  const browser = await chromium.launch({headless: true});
  try {
    // 1. «По поставщикам» → сводный заказ → сразу форма письма
    const {page, errors} = await openStand(browser, {icons: true});
    await page.evaluate(tag => { window.TAGV = tag; }, TAG);
    await installCard(page);
    await page.addScriptTag({content: cardCode});
    await page.evaluate(() => { fake.suppliers.find(s => s.id === 5).email = 'zakaz@electrika.ru'; });
    await page.locator('[data-wtb-view="suppliers"]').click();
    await page.locator('.wsp-root').waitFor();
    const card = page.locator('[data-wsp-group="s5"]');
    await card.locator('[data-wsp-expand]').click();
    await card.locator('tbody tr', {hasText: 'Клемма'}).locator('input').check();
    await card.locator('tbody tr', {hasText: 'Реле'}).locator('input').check();
    await card.locator('.wsp-head [data-wsp-order]').click();
    await page.locator('[data-wsp-create]').click();
    await page.locator('#order-preview-modal').waitFor();
    assert.equal(await page.locator('#wtb-order-modal').count(), 0, 'окно «заказ создан» закрыто, поверх — форма письма');
    const createdId = await page.evaluate(() => fake.orders[0].id);
    assert.equal(await page.locator('#op-to').inputValue(), 'zakaz@electrika.ru');
    const subject = await page.locator('#op-subject').inputValue();
    assert.match(subject, new RegExp('ORD-' + createdId));
    assert.match(subject, /Запрос счёта/);
    assert.match(subject, /27АГ\/12\.26/);
    const bodyText = await page.locator('#op-body').inputValue();
    assert.match(bodyText, /Клемма проходная WAGO 2002-1201/);
    assert.match(bodyText, /Реле промежуточное/);
    assert.equal(await page.evaluate(() => mailCalls.filter(c => c.method === 'POST').length), 0, 'без автоотправки');
    await page.screenshot({path: path.join(out, 'preview_after_consolidated_order.png')});
    await page.locator('#order-preview-modal').getByRole('button', {name: 'Отмена', exact: true}).click();
    assert.equal(await page.evaluate(() => mailCalls.filter(c => c.method === 'POST').length), 0);
    assert.equal(await page.evaluate(() => fake.orders.length), 1, 'заказ остаётся созданным');

    // 2. Карточка старого ORD-563
    await page.evaluate(() => {
      document.querySelector('.screen').innerHTML = '<main id="sup-ord-detail" style="max-width:980px;margin:20px auto;padding:16px"></main>';
      renderSupplyOrderDetail(order563);
    });
    const detail = page.locator('#sup-ord-detail');
    const text = await detail.innerText();
    assert.doesNotMatch(text, /wtb-request/);
    assert.doesNotMatch(text, /wtb:ci=/);
    assert.match(text, /Автоматическая система управления ЩУ-001\.006\.2/);
    assert.match(text, /автоматически не отправлялось/);
    const btn = detail.locator('.ord-mail-btn');
    assert.equal(await btn.count(), 1);
    assert.match(await btn.innerText(), /Отправить письмо \/ Запросить счёт/);
    const supplierTitle = detail.locator('.detail-block-title', {hasText: 'Поставщик'}).first();
    assert.equal(await supplierTitle.locator('.ord-mail-btn').count(), 1, 'кнопка в блоке «Поставщик»');
    assert.equal(await supplierTitle.getByRole('button', {name: 'Переписка'}).count(), 1);
    await page.screenshot({path: path.join(out, 'preview_order_card_button.png')});
    await page.evaluate(() => { state.currentSupplyOrderId = 563; });
    await btn.click();
    await page.locator('#order-preview-modal').waitFor();
    assert.equal(await page.locator('#op-to').inputValue(), 'Goncharova.i@vplus33.ru');
    assert.match(await page.locator('#op-subject').inputValue(), /ORD-563.*27АГ\/12\.26/);
    assert.match(await page.locator('#op-body').inputValue(), /Клемма проходная WAGO 2002-1201/);
    assert.equal(await page.evaluate(() => mailCalls.filter(c => c.method === 'POST').length), 0);
    await page.waitForTimeout(300);
    await page.screenshot({path: path.join(out, 'preview_order_email_modal.png')});
    await page.locator('#op-send-btn').click();
    await page.waitForFunction(() => !document.getElementById('order-preview-modal'));
    const posts = await page.evaluate(() => mailCalls.filter(c => c.method === 'POST'));
    assert.equal(posts.length, 1);
    assert.match(posts[0].url, /\/api\/supply-orders\/563\/send-email$/);
    const after = await detail.innerText();
    assert.doesNotMatch(after, /автоматически не отправлялось/);
    assert.doesNotMatch(after, /wtb-request/);
    assert.match(await detail.locator('.ord-mail-btn').innerText(), /ещё раз/);
    assert.deepEqual(errors, []);
    console.log('PASS: consolidated order opens prefilled standard email form without sending; ORD-563 card clean, button in supplier block, prefilled form, phrase gone after send.');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
