// COD-14 (v2.46.328): таймер этапа — исполнителю, «Мой день» по умолчанию
// отмечает исполнителя этапа/работы, а не «Я».
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app1 = fs.readFileSync(path.join(__dirname, '..', 'app-1.js'), 'utf8');
function slice(from, to) {
  const a = app1.indexOf(from), b = app1.indexOf(to, a + 1);
  assert.ok(a >= 0 && b > a, 'нет фрагмента ' + from);
  return app1.slice(a, b);
}

function modalCtx(myday, workStages, workAssigned) {
  const code = slice('function _mdsAssignedFor(stageTypeId) {', 'function _renderMyDayModal(inner) {');
  const ctx = { _myday: myday, _mds: { stageId: null, performers: [], workStages, touched: false, workAssigned } };
  vm.runInNewContext(code + '\nthis.apply = _mdsApplyDefaultPerformer; this.get = () => _mds;', ctx);
  return ctx;
}

const stages = [{ id: 79, stage_type_id: 3, name: 'Сварка', assignee_id: 7, assignee_name: 'Шевелев М.И.', is_done: 0 },
                { id: 80, stage_type_id: 60, name: 'Зачистка', assignee_id: null, is_done: 0 }];

test('мастер: по умолчанию отмечен исполнитель этапа, не «Я»', () => {
  const c = modalCtx({ employee: { id: 5, name: 'Иванов А.А.' }, can_manage_others: true }, stages, null);
  c.get().stageId = 3; c.apply();
  assert.deepEqual(Array.from(c.get().performers), [7]);
  assert.equal(c.get().assigned.source, 'stage');
});

test('без исполнителя этапа — ответственный за работу; без него — «Я»', () => {
  const c = modalCtx({ employee: { id: 5 }, can_manage_others: true }, stages, { employee_id: 9, name: 'Петров', source: 'work' });
  c.get().stageId = 60; c.apply();
  assert.deepEqual(Array.from(c.get().performers), [9]);
  const d = modalCtx({ employee: { id: 5 }, can_manage_others: true }, stages, null);
  d.get().stageId = 60; d.apply();
  assert.deepEqual(Array.from(d.get().performers), [5]);
});

test('не мастер: чужого исполнителя не отмечаем и «Я» тоже — пусть выберет', () => {
  const c = modalCtx({ employee: { id: 11 }, can_manage_others: false }, stages, null);
  c.get().stageId = 3; c.apply();
  assert.deepEqual(Array.from(c.get().performers), []);
});

test('ручной выбор «Кто делает» не перетирается сменой этапа', () => {
  const c = modalCtx({ employee: { id: 5 }, can_manage_others: true }, stages, null);
  c.get().performers = [5]; c.get().touched = true; c.get().stageId = 3; c.apply();
  assert.deepEqual(Array.from(c.get().performers), [5]);
});

async function runStageStart(responses, confirmAnswer) {
  const code = slice('function _pwdStartedToast(d) {', 'async function pwdStageStopDone(');
  const calls = [], toasts = [];
  const ctx = {
    window: { _pwdStagesCache: { items: [] } }, state: {}, calls, toasts,
    apiPost: async (url, body) => { calls.push(JSON.parse(JSON.stringify(body))); return responses.shift(); },
    confirm: () => confirmAnswer, showToast: (t, k) => toasts.push([t, k]),
    _pwdStagesRefreshCard: () => {}, _pwdStageEarlyConfirm: () => true, _pwdStagesByPos: () => ({}),
    _pwdIsPackingStage: () => false, hasPermission: () => false,
  };
  vm.runInNewContext(code + '\nthis.run = pwdStageStart;', ctx);
  await ctx.run(124, 3);
  return { calls: JSON.parse(JSON.stringify(calls)), toasts: JSON.parse(JSON.stringify(toasts)) };
}

test('pwdStageStart: тост называет, на кого пошли часы', async () => {
  const r = await runStageStart([{ ok: true, status: 200, data: { performers: [{ id: 7, name: 'Шевелев М.И.' }], source: 'stage' } }], true);
  assert.deepEqual(r.calls, [{ stage_id: 3 }]);
  assert.match(r.toasts[0][0], /на Шевелев М\.И\./);
});

test('pwdStageStart: чужой этап без прав — спрашиваем; отказ — ничего не стартуем', async () => {
  const busy = { ok: false, status: 409, data: { error: 'performer_choice_required', message: 'Этап назначен на Шевелев М.И.' } };
  const no = await runStageStart([busy], false);
  assert.equal(no.calls.length, 1);
  assert.equal(no.toasts.length, 0);
  const yes = await runStageStart([busy, { ok: true, status: 200, data: { performers: [{ id: 11, name: 'Петров' }], source: 'self' } }], true);
  assert.deepEqual(yes.calls[1], { stage_id: 3, as_self: true });
  assert.equal(yes.toasts[0][0], 'Часики пошли ⏱');
});

test('«Я работаю над этим» и «Продолжить» явно стартуют на себя', () => {
  assert.match(app1, /stageId \? \{ stage_id: stageId, as_self: true \} : \{ as_self: true \}/);
  assert.match(app1, /JSON\.stringify\(stageId \? \{ stage_id: stageId, as_self: true \} : \{ as_self: true \}\)/);
});

test('правка записи журнала отправляет сотрудника и этап только при изменении', () => {
  const save = slice('async function saveEditedPwdSession(', 'async function cancelEditPwdSession(');
  assert.match(save, /body\.employee_id = parseInt\(empEl\.value, 10\)/);
  assert.match(save, /body\.stage_id = stgEl\.value \? parseInt\(stgEl\.value, 10\) : null/);
  assert.match(app1, /data-employee-id="' \+ \(s\.employee_id \|\| ''\) \+ '" data-stage-id="'/);
});
