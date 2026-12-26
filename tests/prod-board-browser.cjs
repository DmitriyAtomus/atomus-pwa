/* NODE_PATH=/workspace/pw-tools/node_modules node tests/prod-board-browser.cjs
 * PPB_SHOTS=<папка> — сохранить скриншоты. Открывает настоящее приложение (index.html и все скрипты)
 * с подменой /api/*; ничего не отправляет на сервер. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.join(__dirname, '..');
const O = 'http://127.0.0.1:8340';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const ago = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 19).replace('T', ' ');
const day = n => ago(-n).slice(0, 10);

function data() {
  let id = 100;
  const works = [];
  const part = (cid, name, deficit, supplier) => ({ component_id: cid, component_name: name, deficit, unit: 'шт.', is_critical: true, supplier });
  const add = (n, o, missing = []) => { for (let i = 0; i < n; i++) works.push({ id: id++, status: 'queue', qty: 1, model_extra: '', contract_id: null, contract_number: '', contractor_name: '',
    work_type: 'assembly', has_bom: true, bom_total: 12, is_blocked: missing.length > 0, missing_components: missing,
    missing_preview: missing.slice(0, 3).map(m => ({ component_id: m.component_id, name: m.component_name, qty: m.deficit, unit: m.unit, supplier: m.supplier })),
    progress: 0, session_hours: 0, created_at: ago(12), queue_pin: 0, co_assignee_ids: [], ...o }); };
  const c27 = { contract_id: 27, contract_number: '27АГ/12.26', contractor_name: 'Кострома' };
  const c28 = { contract_id: 28, contract_number: '28АГ/12.26', contractor_name: 'Гринвуд' };
  const c25 = { contract_id: 25, contract_number: '25ТД/10.26', contractor_name: 'Рубахина Инга Михайловна' };
  const node = [part(1, 'Корпус AG-28.000.000СБ', 1, 'УТМ'), part(2, 'Термоманометр ТМТБ', 2, 'Росма'), part(3, 'Фильтр сетчатый Ду32', 1, 'Комплект АЙС'), part(4, 'Клапан 065Z0403R', 1, 'Комплект АЙС'), part(5, 'Привод AMB-162R', 1, 'Комплект АЙС'), part(6, 'Хомут 1 1/4"', 4, 'Веста')];
  const lid = [part(9, '(1N) AG-02.001.001 Крышка ГИБКА', 1, 'УТМ')];
  add(6, { model_id: 1, model_name: 'Форсунка двухфазная (в сборе с кронштейном)' });
  add(5, { model_id: 2, model_name: 'Щит управления ЩУ 001.004', ...c28 });
  add(3, { model_id: 3, model_name: 'Донагреватель ДН-6', ...c27 });
  add(2, { model_id: 4, model_name: 'Узел регулирования охлаждения HNR-Atom №30, 30 кВт', ...c27 }, node);
  add(2, { model_id: 5, model_name: 'Узел регулирования нагрева HPR-Atom №30, 20 кВт', ...c27 }, node.slice().reverse());
  add(1, { model_id: 6, model_name: 'НВП BS-TEF027M ED AISI', deadline_at: day(9), assignee_id: 2, assignee_short_name: 'Шевелев М.', ...c28 }, [part(11, '(1,5) AG-16.002.003 Упор кронштейна', 2, 'УТМ'), part(12, 'Наружный блок 24', 1, 'БИС')]);
  add(20, { model_id: 7, model_name: 'Фланец блока НВП BS-TEF 027', ...c28 }, [part(13, '(1) AG-12.000.02 Уголок ГИБКА', 2, 'УТМ')]);
  add(21, { model_id: 8, model_name: 'Балка монтажная AG-24' }, [part(14, 'AG-24.000.001 Балка ГИБКА', 1, 'УТМ')]);
  const fan = { model_id: 9, model_name: 'BS-TEF027M ED (Воздухоохладитель, не-NG)', status: 'in_progress', started_at: ago(106), created_at: ago(120), progress: 50 };
  add(1, { ...fan, label: '№1', session_hours: 4 }, lid);
  add(1, { ...fan, label: '№2', session_hours: 3.5, assignee_id: 2, assignee_short_name: 'Шевелев М.' }, lid);
  add(1, { model_id: 10, model_name: 'ЩУ 001.003 (Щит управления камерой созревания)', qty: 2, status: 'in_progress', started_at: ago(51), progress: 20, session_hours: 26.3, assignee_id: 1, assignee_short_name: 'Иванов А.А.', assembly_built: true });
  add(1, { model_id: 11, model_name: 'ЩУ 001.009', status: 'review', started_at: ago(9), finished_at: ago(4), progress: 100, session_hours: 24.3, assignee_id: 1, assignee_short_name: 'Иванов А.А.', deadline_at: day(-1), is_overdue: true, has_bom: false, ...c25 });
  const workers = [{ employee_id: 1, short_name: 'Иванов А.А.', works_count: 2, main_count: 2, status: 'normal', works: [] }, { employee_id: 2, short_name: 'Шевелев М.', works_count: 1, main_count: 1, status: 'normal', works: [] }, { employee_id: 3, short_name: 'Подкорытов С.А.', works_count: 0, status: 'undersized', works: [] }];
  return { works, workers };
}

async function open(browser, size, { roles = ['director'], permissions = [], storage = {} } = {}) {
  const context = await browser.newContext({ viewport: size, locale: 'ru-RU', timezoneId: 'Asia/Yekaterinburg', serviceWorkers: 'block' });
  const page = await context.newPage(), errors = [], calls = [], d = data();
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', x => x.accept());
  await page.addInitScript(s => { localStorage.setItem('atomus_token', 'test'); Object.entries(s).forEach(([k, v]) => localStorage.getItem(k) == null && localStorage.setItem(k, v)); }, storage);
  await page.route(O + '/**', async r => {
    const u = new URL(r.request().url()), m = r.request().method();
    if (u.pathname.startsWith('/api/')) {
      let body = null; try { body = r.request().postDataJSON(); } catch (e) {}
      calls.push({ m, p: u.pathname, body });
      const patch = u.pathname.match(/^\/api\/production\/works\/(\d+)(\/status)?$/);
      if (patch && m === 'PATCH') { Object.assign(d.works.find(w => w.id === +patch[1]), body); return r.fulfill({ json: { ok: true } }); }
      if (patch && m === 'GET') return r.fulfill({ json: { ...d.works.find(w => w.id === +patch[1]), sessions: [], helpers: [] } });
      const map = {
        '/api/me': { id: 1, chat_id: 1, name: 'Дмитрий', full_name: 'Подкорытов Дмитрий', roles, permissions },
        '/api/production/works': { works: d.works }, '/api/production/kpi': { queue: 60, in_progress: { count: 3, assignees: 2 }, review: 1, packing: 0, overdue: 1, blocked: 48, week_done: 4, week_plan: 7 },
        '/api/production/workload': { workers: d.workers, norm_hours: 40, default_hours_per_work: 16 },
        '/api/production/archive': { items: [], summary: {} }, '/api/production/my-day': { employee: { id: 1, short_name: 'Иванов А.А.' }, rows: [], day_total_minutes: 0 },
        '/api/home/upcoming-shipments': { contracts: [{ id: 28, number: '28АГ/12.26', contractor_name: 'Гринвуд', delivery_date: day(5), days_to_deadline: 5 }, { id: 25, number: '25ТД/10.26', contractor_name: 'Рубахина Инга Михайловна', delivery_date: day(-1), days_to_deadline: -1 }] },
        '/api/home/my-tasks': { tasks: ['Согласовать чертёж корпуса AG-28', 'Проверить ЩУ 001.009 перед отгрузкой', 'Заказать клапаны Danfoss у Комплект АЙС', 'Уточнить дату монтажа в Костроме', 'Собрать замеры для камеры созревания'].map((title, i) => ({ id: i + 1, title })) },
        '/api/production/day-gaps': { people: [] }, '/api/installations': { installations: [] }, '/api/production/my-unfinished': { work: null },
      };
      return r.fulfill({ json: map[u.pathname] || {} });
    }
    const f = path.join(root, u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname));
    if (!f.startsWith(root) || !fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
    return r.fulfill({ body: fs.readFileSync(f), contentType: TYPES[path.extname(f)] || 'application/octet-stream' });
  });
  await page.goto(O + '/');
  await page.waitForFunction(() => typeof state !== 'undefined' && state.user && typeof renderProdBoard === 'function');
  await page.evaluate(() => { selectSection('production'); selectSidebarItem('dashboard'); });
  await page.locator('#dashboard-content .pkb-board').first().waitFor({ state: 'attached' });
  return { page, errors, calls, d, context };
}

// Текст карточек, чипов и кнопок не вылезает за свои рамки, карточки не пересекаются
const overflow = page => page.evaluate(() => {
  const bad = [], vis = e => e.getClientRects().length;
  document.querySelectorAll('.ppb-card,.ppb-chip,.ppb-btn,.ppb-tag,.ppb-reason,.ppb-worker,.ppb-head,.ppb-foot,.ppb-top').forEach(e => { if (vis(e) && e.scrollWidth > e.clientWidth + 2) bad.push(e.className + ': ' + e.textContent.slice(0, 50)); });
  document.querySelectorAll('.ppb-body').forEach(b => { const c = [...b.children].filter(vis); c.forEach((e, i) => { if (i && e.getBoundingClientRect().top < c[i - 1].getBoundingClientRect().bottom - 1) bad.push('пересечение: ' + e.textContent.slice(0, 40)); }); });
  if (document.documentElement.scrollWidth > innerWidth + 1) bad.push('горизонтальная прокрутка ' + document.documentElement.scrollWidth);
  return bad;
});

(async () => {
  const browser = await chromium.launch({ headless: true });
  const shots = process.env.PPB_SHOTS;
  const shot = async (page, name) => { if (shots) { await page.mouse.move(0, 0); await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, name) }); } };
  try {
    const { page, errors, calls, d } = await open(browser, { width: 1440, height: 900 });
    const $ = (s, o) => page.locator(s, o), col = k => $('[data-pkb-col="' + k + '"]');
    const chip = t => $('.ppb-chip', { hasText: t });
    const count = k => col(k).locator('.ppb-card').count();
    const width = async k => { await page.waitForTimeout(300); return (await col(k).boundingBox()).width; };
    await page.waitForFunction(() => document.getElementById('ppb-tasks-n').textContent === '(5)');

    // Полосы
    assert.equal(await chip('Все работы').innerText(), 'Все работы · 64');
    assert.equal(await chip('Готовы к сборке').innerText(), 'Готовы к сборке · 14');
    assert.equal(await chip('Ждут детали').innerText(), 'Ждут детали · 48');
    assert.deepEqual(await $('.ppb-chip.ctr').allInnerTexts(), ['28АГ/12.26', '27АГ/12.26', '25ТД/10.26', 'На склад']);
    assert.equal(await $('.ppb-ship').innerText(), 'Отгрузка 25ТД/10.26 · просрочка 1 дн.');
    assert.match((await $('.ppb-worker').allInnerTexts()).join('|').replace(/\s+/g, ' '), /Иванов А\.А\. ?· 2 в работе.*Шевелев М\. ?· 1 в работе.*Подкорытов С\.А\. ?· свободен/);

    // Колонки
    assert.equal(Math.round(await width('packing')), 56);
    assert.ok(await width('in_progress') > await width('queue') && await width('queue') > await width('review'));
    assert.deepEqual(await col('queue').locator('.ppb-sec').allInnerTexts().then(x => x.map(s => s.replace(/\s+/g, ' ').toUpperCase())), ['ГОТОВЫ К ЗАПУСКУ (КОМПЛЕКТ ЕСТЬ) 14', 'ЖДУТ ДЕТАЛИ (СХЛОПНУТЫ ПО СЕРИЯМ) 46']);
    assert.match(await col('in_progress').innerText(), /Не хватает 1 детали: \(1N\) AG-02\.001\.001 Крышка ГИБКА · 1 шт\. \(УТМ\)/);
    assert.equal(await count('queue'), 8);
    assert.deepEqual(await overflow(page), []);
    await shot(page, 'preview_prod_board_desktop.png');

    // Фильтры
    await chip('Готовы к сборке').click();
    assert.deepEqual([await count('queue'), await count('in_progress')], [3, 0]);
    assert.equal(Math.round(await width('in_progress')), 56, 'пустая после фильтра колонка свёрнута');
    await chip('Ждут детали').click();
    assert.deepEqual([await count('queue'), await count('in_progress'), await count('review')], [5, 2, 0]);
    await chip('27АГ/12.26').click();
    assert.deepEqual([await count('queue'), await count('in_progress')], [2, 0], 'фильтры складываются');
    await chip('Все работы').click();
    await chip('25ТД/10.26').click();
    assert.deepEqual([await count('queue'), await count('review')], [0, 1]);
    await chip('Все работы').click();
    await $('.ppb-worker', { hasText: 'Шевелев' }).click();
    assert.deepEqual([await count('queue'), await count('in_progress')], [1, 1]);
    await $('.ppb-worker', { hasText: 'Шевелев' }).click();
    assert.equal(await count('queue'), 8);

    // Серия: раскрытие и доступ к каждой работе
    const series = col('queue').locator('.ppb-card', { hasText: 'Форсунка' });
    await series.locator('.ppb-title').click();
    assert.equal(await series.locator('.ppb-srow:visible').count(), 6);
    await series.locator('.ppb-srow').nth(3).getByText('Открыть').click();
    await page.waitForFunction(() => document.querySelector('#pkb-detail-modal .pwd-hero'));
    assert.ok(calls.some(c => c.p === '/api/production/works/103'));
    await page.evaluate(() => closeProductionWorkDetail());

    // Панель задач
    const w0 = await width('in_progress');
    await $('#ppb-tasks-btn').click();
    assert.equal(await $('#ppb-panel').isVisible(), true);
    assert.match(await $('#pkb-rail-tasks').innerText(), /Собрать замеры для камеры созревания/);
    assert.equal(await width('in_progress'), w0, 'панель не съедает ширину доски');
    assert.deepEqual(await overflow(page), []);
    await shot(page, 'preview_prod_board_tasks_open.png');
    await page.keyboard.press('Escape');
    assert.equal(await $('#ppb-panel').isVisible(), false);
    await $('#ppb-tasks-btn').click(); await $('.ppb-head').first().click();
    assert.equal(await $('#ppb-panel').isVisible(), false, 'клик мимо закрывает');
    await series.locator('[data-series-btn]').click();
    assert.equal(await series.locator('.ppb-srow:visible').count(), 0);

    // Кнопки зовут прежние обработчики
    await page.evaluate(() => { window.hit = []; ['openMyDayStart', 'changeProductionWorkStatus', 'openNewAssembly', 'openProductionWorkDetail'].forEach(n => { window['_' + n] = window[n]; window[n] = (...a) => hit.push([n, ...a]); }); });
    await series.getByText('▶ Начать').click();
    await col('in_progress').getByText('▶ Продолжить').first().click();
    await col('review').getByText('✓ Принять').click();
    await $('.ppb-new').click();
    await col('review').locator('.ppb-title').click();
    const inWork = d.works.filter(w => w.status === 'in_progress').map(w => w.id), rev = d.works.find(w => w.status === 'review').id;
    const hit = await page.evaluate(() => hit);
    assert.deepEqual(hit.map(h => h[0]), ['openMyDayStart', 'openMyDayStart', 'changeProductionWorkStatus', 'openNewAssembly', 'openProductionWorkDetail']);
    assert.equal(hit[0][1], 100); assert.ok(inWork.includes(hit[1][1])); assert.deepEqual(hit[2].slice(1), [rev, 'done']);
    await page.evaluate(() => ['openMyDayStart', 'changeProductionWorkStatus', 'openNewAssembly', 'openProductionWorkDetail'].forEach(n => { window[n] = window['_' + n]; }));

    // Перетаскивание: свёрнутая «Упаковка» раскрывается под карточкой
    const drag = async (from, drop) => {
      const a = await from.boundingBox(), b = await col('packing').boundingBox();
      await page.mouse.move(a.x + 60, a.y + 50); await page.mouse.down();
      await page.mouse.move(a.x + 80, a.y + 60, { steps: 3 });
      await page.mouse.move(b.x + 28, b.y + 120, { steps: 8 }); await page.mouse.move(b.x + 30, b.y + 124, { steps: 3 }); await page.waitForTimeout(350);
      const wide = (await col('packing').boundingBox()).width;
      await page.mouse.move(b.x + 26, b.y + 130, { steps: 3 });
      if (!drop) await page.mouse.move(a.x + 60, 20, { steps: 5 });
      await page.mouse.up(); await page.waitForTimeout(350);
      return wide;
    };
    assert.ok(await drag(col('review').locator('.ppb-card'), false) > 150);
    assert.equal(Math.round(await width('packing')), 56, 'передумали — колонка снова полоса');
    assert.ok(!calls.some(c => c.m === 'PATCH'));
    assert.ok(await drag(col('review').locator('.ppb-card'), true) > 150);
    assert.deepEqual(calls.filter(c => c.m === 'PATCH').map(c => [c.p, c.body]), [['/api/production/works/' + rev + '/status', { status: 'packing' }]]);
    await col('packing').locator('.ppb-card').waitFor();
    assert.ok(await width('packing') > 150); assert.equal(Math.round(await width('review')), 56);

    // Ручное раскрытие, таблица, меню, старый вид
    await col('done').locator('.ppb-strip').click();
    assert.ok(await width('done') > 150);
    await col('done').locator('.ppb-fold').click();
    await $('[data-ppb-view="table"]').click();
    assert.equal(await $('.ppb-table tbody tr').count(), 64);
    assert.deepEqual(await overflow(page), []);
    await shot(page, 'preview_prod_board_table.png');
    await $('[data-ppb-view="board"]').click();
    await $('.ppb-more').click();
    assert.match(await $('#ppb-menu').innerText(), /Аналитика[\s\S]*AI-анализ[\s\S]*Батч-помощь[\s\S]*Синхронизировать[\s\S]*Архив/);
    await $('#ppb-menu').getByText('Вернуть старый вид').click();
    await $('.pkb-kpi-grid').waitFor();
    assert.equal(await $('.ppb-bar').count(), 0); assert.ok(await $('.pkb-rail').count());
    await page.getByText('Включить новый').click();
    await $('.ppb-bar1').waitFor();
    assert.deepEqual(errors, []);

    // Узкие экраны и права
    for (const size of [{ width: 1180, height: 800 }, { width: 390, height: 844 }]) {
      const s = await open(browser, size);
      await s.page.waitForFunction(() => document.getElementById('ppb-tasks-n').textContent === '(5)');
      assert.deepEqual(await overflow(s.page), [], size.width + 'px');
      if (size.width < 980) { await s.page.locator('.pkb-col-tab', { hasText: 'В работе' }).click(); assert.equal(await s.page.locator('.ppb-card:visible').count(), 3); }
      await shot(s.page, 'preview_prod_board_' + size.width + '.png');
      assert.deepEqual(s.errors, []); await s.context.close();
    }
    const m = await open(browser, { width: 1440, height: 900 }, { roles: ['assembler'], permissions: ['production.view'] });
    assert.equal(await m.page.locator('.ppb-new').count(), 0);
    assert.equal(await m.page.locator('.ppb-card[draggable="true"]').count(), 0);
    assert.equal(await m.page.getByText('✓ Принять').count(), 0);
    assert.deepEqual(m.errors, []);
    console.log('prod-board-browser: OK');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
