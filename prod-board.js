/* v2.46.340: «Производство → Главная» — доска во всю ширину.
   Вызывается из renderProductionDashboard (app-1.js). Все действия карточек — прежние
   обработчики: openProductionWorkDetail, openMyDayStart, changeProductionWorkStatus,
   sqTogglePin, pkbCardDragStart / pkbColDrop, openNewAssembly. */

const PPB_COLS = [
  { key: 'queue',       title: 'В очереди',       cls: 'c-queue',   fr: 1.2 },
  { key: 'in_progress', title: 'В работе',        cls: 'c-active',  fr: 1.4 },
  { key: 'review',      title: 'На проверке',     cls: 'c-review',  fr: 0.95 },
  { key: 'packing',     title: 'Упаковка',        cls: 'c-packing', fr: 0.95 },
  { key: 'done',        title: 'Готово · 7 дней', cls: 'c-done',    fr: 0.95 },
];
const PPB_WORK_TYPES = { reconfiguration: 'Перекомплектация', repair: 'Ремонт', commissioning: 'Пусконаладка',
  installation: 'Монтаж', diagnostics: 'Диагностика', design: 'Проектирование', maintenance: 'ТО', other: 'Прочее' };

let _ppbContract = null;          // null — все, 'stock' — на склад, иначе contract_id
let _ppbPanelOpen = false;
let _ppbMenuOpen = false;
const _ppbOpenSeries = new Set(); // раскрытые серии
const _ppbOpenCols = new Set();   // пустые колонки, раскрытые вручную

// ---------- чистые функции (покрыты tests/prod-board.test.cjs) ----------

// Комплектность: 'wait' — чего-то не хватает, 'ready' — всё есть, 'unknown' — состав не проверить
function ppbKit(w) {
  if ((w.missing_components || []).length || w.is_blocked) return 'wait';
  if (w.kit_status === 'missing' || w.kit_status === 'partial') return 'wait';
  if (w.assembly_built || w.has_bom || w.kit_status === 'ready') return 'ready';
  return 'unknown';
}
function ppbIsWaiting(w) {
  return (w.status === 'queue' || w.status === 'in_progress' || w.status === 'packing') && ppbKit(w) === 'wait';
}
// «Готовы к сборке» — ещё не начаты и ничего не держит
function ppbIsReady(w) { return w.status === 'queue' && ppbKit(w) !== 'wait'; }
function ppbMatchContract(w, contract) {
  if (contract == null) return true;
  return contract === 'stock' ? !w.contract_id : Number(w.contract_id) === Number(contract);
}
function ppbContractNo(w) { return String(w.contract_number || '').replace(/^[№#\s]+/, '').trim(); }
function ppbContractChips(works) {
  const map = new Map();
  works.forEach(w => {
    const id = w.contract_id || 'stock';
    if (!map.has(id)) map.set(id, { id: id, label: w.contract_id ? (ppbContractNo(w) || 'Договор #' + w.contract_id) : 'На склад', count: 0 });
    map.get(id).count++;
  });
  return Array.from(map.values()).sort((a, b) =>
    (a.id === 'stock') - (b.id === 'stock') || b.count - a.count || a.label.localeCompare(b.label, 'ru'));
}
// Одна серия = одна модель, договор, исполнение и одинаковый дефицит: карточка не должна обобщать разное
function ppbSeriesKey(w) {
  const miss = (w.missing_components || []).map(m => (m.component_id || m.component_name) + ':' + m.deficit).sort().join(',');
  return [w.model_id || ('d:' + (w.description || w.id)), w.model_extra || '', w.contract_id || 0, w.work_type || 'assembly',
    w.qty || 1, JSON.stringify(w.bom_configuration || null), ppbKit(w), w.kit_status || '', miss,
    Number(w.queue_pin || 0) > 0 ? 'pin' : ''].join('|');
}
function ppbGroupSeries(works) {
  const map = new Map();
  works.forEach(w => {
    const key = ppbSeriesKey(w);
    if (!map.has(key)) map.set(key, { key: key, works: [] });
    map.get(key).works.push(w);
  });
  return Array.from(map.values());
}
// Порядок внутри секций задаёт умная очередь (order: id работ по местам)
function ppbQueueSections(works, order) {
  const pos = new Map((order || []).map((id, i) => [id, i]));
  const sorted = works.slice().sort((a, b) => (pos.has(a.id) ? pos.get(a.id) : 1e9) - (pos.has(b.id) ? pos.get(b.id) : 1e9));
  const ready = sorted.filter(w => ppbKit(w) !== 'wait'), wait = sorted.filter(w => ppbKit(w) === 'wait');
  return [
    { key: 'ready', title: 'Готовы к запуску (комплект есть)', count: ready.length, groups: ppbGroupSeries(ready) },
    { key: 'wait', title: 'Ждут детали (схлопнуты по сериям)', count: wait.length, groups: ppbGroupSeries(wait) },
  ].filter(s => s.count);
}
// Пустые колонки — полоса 56px. Хотя бы одна колонка всегда полная.
function ppbLayout(counts, open, doneCollapsed) {
  const cols = PPB_COLS.map(c => ({ key: c.key, fr: c.fr,
    strip: c.key === 'done' ? !!doneCollapsed : (!counts[c.key] && !(open && open.has(c.key))) }));
  if (cols.every(c => c.strip)) cols[0].strip = false;
  return cols;
}
function ppbTemplate(cols) {
  return cols.map(c => 'minmax(56px,' + (c.strip ? 0 : c.fr) + 'fr)').join(' ');
}
function ppbQty(n) {
  const v = Number(n);
  return !isFinite(v) ? '' : String(Math.round(v * 100) / 100).replace('.', ',');
}
function ppbMissingItems(w) {
  if ((w.missing_preview || []).length) return w.missing_preview;
  return (w.missing_components || []).slice(0, 3).map(m => ({ name: m.component_name || m.name || '', qty: m.deficit, unit: m.unit, supplier: '' }));
}
// Причина: {cls, head, text}. Для серии количество на одну работу не пишем — оно вводит в заблуждение.
function ppbReason(w, isSeries) {
  const total = (w.missing_components || []).length || (w.missing_preview || []).length;
  if (w.status === 'done') return null;
  if (w.status === 'review') {
    return { cls: 'ok', head: '✓ Сборка ' + (w.progress || 0) + '%', text: ' · ждёт приёмку' + (w.finished_at ? ' с ' + formatPkbDate(w.finished_at) : '') };
  }
  if (total) {
    const items = ppbMissingItems(w).map(m => m.name +
      (!isSeries && m.qty != null ? ' · ' + ppbQty(m.qty) + ' ' + (m.unit || 'шт.') : '') + (m.supplier ? ' (' + m.supplier + ')' : ''));
    const head = (total === 1 ? 'Не хватает 1 детали:' : 'Нет ' + total + ' ' + plural(total, 'детали', 'деталей', 'деталей') + ':');
    return { cls: w.partial_started ? 'warn' : 'bad', head: (w.partial_started ? 'Начата частично. ' : '') + head,
      text: ' ' + items.join(', ') + (total > items.length ? '…' : '') };
  }
  if (w.is_blocked) return { cls: 'bad', head: 'Не хватает комплектующих', text: '' };
  if (w.kit_status === 'missing') return { cls: 'bad', head: 'Нет деталей', text: ' — отмечено вручную' };
  if (w.kit_status === 'partial') return { cls: 'bad', head: 'Комплект частично', text: ' — отмечено вручную' };
  if (w.assembly_built) return { cls: 'ok', head: '✓ Полный комплект деталей выдан со склада', text: '' };
  if (w.has_bom) return { cls: 'ok', head: '✓ Все комплектующие в наличии на складе', text: '' };
  if (w.kit_status === 'ready') return { cls: 'ok', head: '✓ Комплект собран', text: ' — отмечено вручную' };
  if (w.work_type && w.work_type !== 'assembly') return null;
  return { cls: 'none', head: 'Состав не заполнен', text: ' — наличие деталей не проверить' };
}
function ppbShipment(list) {
  const dated = (list || []).filter(c => c.days_to_deadline != null).sort((a, b) => a.days_to_deadline - b.days_to_deadline);
  const c = dated[0];
  if (!c) return null;
  const n = Number(c.days_to_deadline);
  return { id: c.id, late: n <= 0, text: 'Отгрузка ' + String(c.number || '—').replace(/^[№#\s]+/, '') + ' · ' +
    (n < 0 ? 'просрочка ' + (-n) + ' дн.' : n === 0 ? 'сегодня' : 'через ' + n + ' дн.') };
}

// ---------- карточка ----------
// escapeHtml не трогает кавычки, а в атрибутах они нужны экранированными
function _ppbA(s) { return escapeHtml(s).replace(/"/g, '&quot;'); }
function _ppbTitle(w) {
  const t = (w.model_name || (w.work_type && w.work_type !== 'assembly'
    ? (w.description || PPB_WORK_TYPES[w.work_type] || 'Работа') : 'Модель #' + (w.model_id || '?'))) +
    (w.model_extra ? ' ' + w.model_extra : '');
  // «30 кВт» и «№ 30» не рвём между строками
  return t.replace(/(\d) (?=(кВт|шт|мм|м|В|А|л)(?![а-яёa-z]))/gi, '$1\u00a0').replace(/№ (?=\d)/g, '№\u00a0');
}
function _ppbPerson(w) {
  const name = w.assignee_short_name;
  if (!name) return '<span class="ppb-noone">Без исполнителя</span>';
  return '<span class="ppb-person" title="' + _ppbA(w.assignee_full_name || name) + '"><i class="ppb-av pkb-wl-avatar ac-' + ((w.assignee_id || 0) % 8) + '">' +
    escapeHtml(getInitials(name)) + '</i><span>' + escapeHtml(name) + '</span></span>';
}
function _ppbAge(w) {
  const from = w.status === 'queue' ? w.created_at : (w.started_at || w.created_at);
  if (!from) return '';
  const n = pkbDaysSince(from);
  return '<span class="ppb-tag" title="' + (w.status === 'queue' ? 'В очереди с ' : 'В работе с ') + _ppbA(formatPkbDate(from)) + '">' + (n ? n + ' дн.' : 'сегодня') + '</span>';
}
function _ppbDeadline(w) {
  if (w.status === 'done' || !w.deadline_at) return '';
  if (w.is_overdue) return '<span class="ppb-tag late">Просрочка −' + pkbOverdueDays(w.deadline_at) + ' дн.</span>';
  return '<span class="ppb-tag" title="Срок">до ' + escapeHtml(formatPkbDate(w.deadline_at)) + '</span>';
}
function _ppbReasonHtml(w, isSeries) {
  const r = ppbReason(w, isSeries);
  if (!r) return '';
  const full = (w.missing_components || []).map(m => '• ' + (m.component_name || m.name || '') + ' — ' + ppbQty(m.deficit) + ' ' + (m.unit || 'шт.')).join('\n');
  return '<div class="ppb-reason ' + r.cls + '"' + (full ? ' title="' + _ppbA(full) + '"' : '') + '><b>' + escapeHtml(r.head) + '</b>' + escapeHtml(r.text) + '</div>';
}
function _ppbBtn(label, onclick, cls, title) {
  return '<button type="button" class="ppb-btn ' + (cls || '') + '" onclick="event.stopPropagation();' + onclick + '"' +
    (title ? ' title="' + _ppbA(title) + '" aria-label="' + _ppbA(title) + '"' : '') + '>' + label + '</button>';
}
function _ppbActions(w) {
  const details = _ppbBtn('Детали ▸', 'openProductionWorkDetail(' + w.id + ')');
  const start = 'openMyDayStart(' + w.id + ')';
  if (w.status === 'queue') {
    return ppbKit(w) === 'wait'
      ? _ppbBtn('▶', start, 'mini', 'Начать без полного комплекта') + details
      : _ppbBtn('▶ Начать', start, 'primary');
  }
  if (w.status === 'in_progress') return _ppbBtn('▶ Продолжить', start, 'primary');
  if (w.status === 'review') {
    return hasPermission('production.manage')
      ? _ppbBtn('✓ Принять', "changeProductionWorkStatus(" + w.id + ",'done')", 'green', 'Принять работу и перевести в «Готово»') : details;
  }
  if (w.status === 'packing') {
    return _ppbBtn('▶ Начать', start, 'primary') +
      (hasPermission('production.manage') ? _ppbBtn('✓ Упаковано', "changeProductionWorkStatus(" + w.id + ",'done')", 'green') : '');
  }
  return details;
}
function _ppbDrag(w, canDrag) {
  return canDrag ? ' draggable="true" ondragstart="event.stopPropagation();pkbCardDragStart(event,' + w.id + ",'" + w.status + "')\"" +
    ' ondragend="event.stopPropagation();ppbDragEnd(event)"' : '';
}
function _ppbPin(w) {
  if (w.status !== 'queue') return '';
  const on = Number(w.queue_pin || 0) > 0;
  return '<button type="button" class="ppb-pin' + (on ? ' on' : '') + '" title="' + (on ? 'Открепить' : 'Закрепить наверху очереди') +
    '" onclick="event.stopPropagation();sqTogglePin(' + w.id + ',' + (on ? 0 : 1) + ')">📌</button>';
}
function _ppbCard(group, ctx) {
  const works = group.works, n = works.length, series = n > 1;
  // Из серии берём первую, по которой ещё не идёт таймер
  const w = works.find(x => !(ctx.info[x.id] || {}).busyBy) || works[0];
  const info = ctx.info[w.id] || {}, qty = Number(w.qty || 1), kit = ppbKit(w);
  const tone = w.status === 'review' ? 'amber' : w.status === 'done' ? 'green'
    : kit === 'wait' ? (w.partial_started ? 'amber' : 'red') : kit === 'ready' ? 'green' : 'grey';
  const open = series && _ppbOpenSeries.has(group.key);
  const no = ppbContractNo(w), hours = parseFloat(w.session_hours || 0);
  const wait = works.filter(x => (ctx.info[x.id] || {}).busyBy);
  let h = '<article class="pkb-wc ppb-card t-' + tone + (series ? ' is-series' : '') + (open ? ' is-open' : '') + '" data-work-id="' + w.id + '" data-work-status="' + _ppbA(w.status) + '"' +
    (series ? ' data-series="' + _ppbA(group.key) + '"' : '') + _ppbDrag(w, ctx.canDrag) +
    ' onclick="' + (series ? 'ppbToggleSeries(this)' : 'openProductionWorkDetail(' + w.id + ')') + '"' +
    (series && ctx.canDrag ? ' title="Перетаскивание берёт из серии 1 работу"' : '') + '>';
  h += '<div class="ppb-top">';
  h += '<span class="ppb-tag' + (w.contract_id ? ' contract' : '') + '">' + escapeHtml(w.contract_id ? (no || 'Договор') : 'На склад') + (!series && w.label ? ' · ' + escapeHtml(w.label) : '') + '</span>';
  if (series) h += '<span class="ppb-tag series">Серия × ' + n + '</span>';
  else if (qty > 1) h += '<span class="ppb-tag series">× ' + qty + ' шт.</span>';
  if (w.work_type && w.work_type !== 'assembly') h += '<span class="ppb-tag">' + escapeHtml(PPB_WORK_TYPES[w.work_type] || w.work_type) + '</span>';
  h += _ppbAge(w) + _ppbDeadline(w);
  h += '<span class="ppb-top-r">' + (series ? '' : _ppbPin(w)) + (series && new Set(works.map(x => x.assignee_id || 0)).size > 1
    ? '<span class="ppb-noone">Разные исполнители</span>' : _ppbPerson(w)) + '</span></div>';
  h += '<div class="ppb-title">' + escapeHtml(_ppbTitle(w)) + (qty > 1 ? '\u00a0× ' + qty : '') + '</div>';
  if (w.contractor_name) h += '<div class="ppb-sub">' + escapeHtml(w.contractor_name) + '</div>';
  h += _ppbReasonHtml(w, series);
  if (wait.length) h += '<div class="ppb-busy">⏱ Уже идёт таймер: ' + escapeHtml(Array.from(new Set(wait.flatMap(x => ctx.info[x.id].busyBy))).join(', ')) + '</div>';
  h += '<div class="ppb-foot">';
  if (w.status === 'in_progress' || w.status === 'packing') {
    const p = Math.max(0, Math.min(100, Number(w.progress || 0)));
    h += '<div class="ppb-prog"><div><span>Прогресс: ' + p + '%' + ((w.comment || '').trim() ? ' <i class="ti ti-message-circle" title="Есть комментарий"></i>' : '') + '</span><span title="Часы по журналу участия">' + formatHours(hours) +
      ' ч</span></div><div class="ppb-track"><i style="width:' + p + '%"></i></div></div>';
  } else if (series) {
    const label = n + ' ' + plural(n, 'работа', 'работы', 'работ') + (qty > 1 ? ' · ' + n * qty + ' шт.' : '');
    h += '<button type="button" class="ppb-note ppb-link" data-series-btn data-label="' + label + '" aria-expanded="' + open + '" title="Показать каждую работу серии" onclick="event.stopPropagation();ppbToggleSeries(this)">' + label + (open ? ' ▾' : ' ▸') + '</button>';
  } else {
    const est = _pkbWorkHours(w, ctx.defHrs);
    h += '<div class="ppb-note"' + (info.why ? ' title="' + _ppbA(info.why) + '"' : '') + '>' +
      (w.status === 'queue' ? '№ ' + (info.place || '—') + ' в очереди · ~' + formatHours(est) + ' ч' : hours > 0 ? formatHours(hours) + ' ч по журналу' : '') + '</div>';
  }
  h += '<div class="ppb-acts">';
  if (series) {
    h += kit === 'wait' ? _ppbBtn('Детали ▸', 'ppbToggleSeries(this)') : _ppbBtn('▶ Начать', 'openMyDayStart(' + w.id + ')', 'primary', 'Взять в работу одну из серии');
  } else h += _ppbActions(w);
  h += '</div></div>';
  if (series) {
    h += '<div class="ppb-series" onclick="event.stopPropagation()">' + works.map((x, i) => {
      const xi = ctx.info[x.id] || {};
      return '<div class="ppb-srow" data-series-work="' + x.id + '"' + _ppbDrag(x, ctx.canDrag) + ' onclick="openProductionWorkDetail(' + x.id + ')"' + (xi.why ? ' title="' + _ppbA(xi.why) + '"' : '') + '>' +
        '<span class="ppb-srow-t"><b>' + (i + 1) + '.</b> ' + escapeHtml(x.label || 'Работа #' + x.id) +
        '<small>' + escapeHtml(xi.busyBy ? 'идёт: ' + xi.busyBy.join(', ') : (x.assignee_short_name || 'без исполнителя')) + '</small></span>' + _ppbDeadline(x) + _ppbPin(x) +
        _ppbBtn('▶', 'openMyDayStart(' + x.id + ')', 'mini', 'Начать эту работу') + _ppbBtn('Открыть', 'openProductionWorkDetail(' + x.id + ')', 'small') + '</div>';
    }).join('') + '</div>';
  }
  return h + '</article>';
}

// ---------- полосы над доской ----------
function _ppbFilterBar(active, ctx) {
  const type = _pkbFilter && _pkbFilter.type;
  const chip = (label, on, onclick, cls) => '<button type="button" class="ppb-chip ' + (cls || '') + (on ? ' on' : '') + '" aria-pressed="' + !!on + '" onclick="' + onclick + '">' + label + '</button>';
  let h = '<div class="ppb-bar ppb-bar1"><div class="ppb-chips">';
  h += chip('Все работы · ' + active.length, !_pkbFilter && _ppbContract == null, 'ppbShowAll()', 'all');
  h += chip('Готовы к сборке · ' + active.filter(ppbIsReady).length, type === 'ready', "pkbSetFilter('ready')", 'ok');
  h += chip('Ждут детали · ' + active.filter(ppbIsWaiting).length, type === 'waiting', "pkbSetFilter('waiting')", 'bad');
  if (type === 'overdue' || type === 'blocked') h += chip((type === 'overdue' ? 'Просроченные' : 'Нет критичных деталей') + ' ✕', true, 'pkbResetFilter()', 'bad');
  h += '<span class="ppb-sep"></span>';
  ppbContractChips(active).forEach(c => {
    h += chip(escapeHtml(c.label), _ppbContract === c.id, 'ppbSetContract(' + (c.id === 'stock' ? "'stock'" : c.id) + ')', 'ctr');
  });
  h += '</div><div class="ppb-bar-r"><span class="ppb-seg" role="group" aria-label="Вид">' +
    [['board', 'Доска'], ['table', 'Таблица']].map(v => '<button type="button" data-ppb-view="' + v[0] + '" class="' + (ctx.view === v[0] ? 'on' : '') + '" aria-pressed="' + (ctx.view === v[0]) + '" onclick="ppbSetView(\'' + v[0] + '\')">' + v[1] + '</button>').join('') + '</span>';
  if (hasPermission('production.create')) h += '<button type="button" class="ppb-new" onclick="openNewAssembly()">+ Новая работа</button>';
  const item = (icon, label, onclick) => '<button type="button" onclick="ppbToggleMenu(false);' + onclick + '"><i class="ti ' + icon + '"></i>' + label + '</button>';
  h += '<span class="ppb-menu-wrap"><button type="button" class="ppb-more" title="Ещё" aria-label="Ещё" aria-expanded="' + _ppbMenuOpen + '" onclick="event.stopPropagation();ppbToggleMenu()">⋯</button><div class="ppb-menu' + (_ppbMenuOpen ? ' open' : '') + '" id="ppb-menu">' +
    item('ti-chart-bar', 'Аналитика', "selectSidebarItem('summary')") +
    (hasPermission('production.manage') ? item('ti-sparkles', 'AI-анализ', 'openAiInsightModal()') : '') +
    item('ti-users-group', 'Батч-помощь', 'openHelperBatchModal()') +
    (state.user && (state.user.roles || []).indexOf('director') >= 0 ? item('ti-cloud-download', 'Синхронизировать с договорами', 'syncProductionWorksFromContracts()') : '') +
    item('ti-archive', 'Архив собранного', 'openProdArchive()') +
    item('ti-history', 'Вернуть старый вид', 'ppbOldView()') +
    '<small>обновлено ' + escapeHtml(formatPkbDateTime(ctx.fetchedAt)) + '</small></div></span>';
  return h + '</div></div>';
}
function _ppbTeamBar(workload, active, kpi) {
  const workers = ((workload && workload.workers) || []).slice().sort((a, b) => (b.works_count || 0) - (a.works_count || 0));
  let h = '<div class="ppb-bar ppb-bar2"><div class="ppb-team">' + (workers.length ? '<b class="ppb-team-l">Цех:</b>' : '');
  workers.forEach(p => {
    const name = p.short_name || p.full_name || ('Сотрудник #' + p.employee_id), n = p.works_count || 0;
    const on = _pkbFilter && _pkbFilter.type === 'assignee' && _pkbFilter.id === p.employee_id;
    const go = 'pkbSetFilter(\'assignee\',' + p.employee_id + ',' + JSON.stringify(name) + ')';
    const tasks = (p.works || []).map(x => '• ' + (x.title || 'Работа #' + x.id) + (x.role === 'help' ? ' (помощь)' : '')).join('\n');
    h += '<span class="ppb-worker' + (on ? ' on' : '') + '" data-employee-id="' + p.employee_id + '" role="button" tabindex="0" onclick="' + _ppbA(go) + '" onkeydown="if(event.target===this&&event.key===\'Enter\')this.click()" title="' +
      _ppbA(name + ' — показать только его работы' + (tasks ? '\n' + tasks : '')) + '"><i class="ppb-av pkb-wl-avatar ac-' + ((p.employee_id || 0) % 8) + '">' + escapeHtml(getInitials(name)) + '</i><b>' + escapeHtml(name) + '</b>' +
      (n ? '<span class="' + (p.status === 'overloaded' ? 'over' : '') + '">· ' + n + ' в работе' + (p.status === 'overloaded' ? ' · перегруз' : '') + '</span>' : '<span class="free">· свободен</span>');
    if (p.helping_now_work_id) {
      const t = p.helping_started_at ? _formatHelpingDuration(p.helping_started_at) : '';
      h += '<span class="pkb-wl-now-badge" data-started-at="' + _ppbA(p.helping_started_at || '') + '" data-label="СЕЙЧАС" title="Открыть текущую работу" onclick="event.stopPropagation();openProductionWorkDetail(' + p.helping_now_work_id + ')">СЕЙЧАС' + (t ? ' · ' + t : '') + '</span>' +
        '<button type="button" class="pkb-wl-stop-btn" title="Остановить помощь (часы запишутся в журнал)" onclick="event.stopPropagation();_stopHelperFromWorkload(' + p.employee_id + ',' + p.helping_now_work_id + ')"><i class="ti ti-player-stop"></i></button>';
    }
    h += '</span>';
  });
  h += '</div><div class="ppb-bar-r"><span id="ppb-ship"></span><span class="ppb-panel-wrap"><button type="button" class="ppb-tasks" id="ppb-tasks-btn" aria-expanded="' + _ppbPanelOpen + '" aria-controls="ppb-panel" onclick="event.stopPropagation();ppbTogglePanel()">Задачи <span id="ppb-tasks-n"></span> <i>' + (_ppbPanelOpen ? '▾' : '▸') + '</i></button>';
  // Панель наполняет прежний _fillPkbRail: те же id, что у правого сайдбара старого вида
  const over = active.filter(w => w.is_overdue).length;
  h += '<aside class="ppb-panel' + (_ppbPanelOpen ? ' open' : '') + '" id="ppb-panel" aria-label="Задачи и отгрузки"><button type="button" class="ppb-panel-x" aria-label="Закрыть" onclick="ppbTogglePanel(false)">✕</button>' +
    '<h4>Мои задачи</h4><div id="pkb-rail-tasks"><div class="pkb-rail-row muted">Загружаем…</div></div>' +
    '<h4>Отгрузки</h4><div id="pkb-rail-ship"><div class="pkb-rail-row muted">Загружаем…</div></div>' +
    '<h4>Требует внимания</h4>' + (over ? '<div class="pkb-rail-row" onclick="ppbTogglePanel(false);pkbSetFilter(\'overdue\')"><span class="pkb-rail-dot" style="background:#EF4444"></span><span><b>' + over + '</b> ' + plural(over, 'работа просрочена', 'работы просрочены', 'работ просрочено') + '</span></div>' : '') +
    '<div id="pkb-rail-gaps"></div><div id="pkb-rail-mnt"></div>' +
    '<div class="pkb-rail-row" onclick="selectSection(\'supply\');selectSidebarItem(\'supply-shopping\')"><span class="pkb-rail-dot" style="background:#F59E0B"></span><span>Что закупить →</span></div>' +
    '<div class="ppb-week">За неделю завершено: <b>' + (kpi.week_done || 0) + (kpi.week_plan ? ' из ' + kpi.week_plan : '') + '</b></div></aside></span></div></div>';
  return h;
}
// Зовётся в конце _fillPkbRail, когда отгрузки и задачи уже в кэше
function ppbFillBar() {
  const n = document.getElementById('ppb-tasks-n'), ship = document.getElementById('ppb-ship');
  if (n && cache.myTasks) n.textContent = '(' + ((cache.myTasks.tasks || []).length) + ')';
  if (ship) {
    const s = ppbShipment(cache.upcomingShipments && cache.upcomingShipments.contracts);
    ship.innerHTML = s ? '<button type="button" class="ppb-ship' + (s.late ? ' late' : '') + '" onclick="openContractDetail(' + s.id + ')">' + escapeHtml(s.text) + '</button>' : '';
  }
}

// ---------- таблица ----------
function _ppbTable(works, ctx) {
  if (!works.length) return '<div class="ppb-empty">Работ по этому фильтру нет</div>';
  const st = {}; PPB_COLS.forEach(c => { st[c.key] = c.title; });
  return '<div class="ppb-table-wrap"><table class="ppb-table"><thead><tr><th>Изделие</th><th>Договор</th><th>Статус</th><th>Комплект</th><th>Исполнитель</th><th>Прогресс</th><th>Срок</th><th></th></tr></thead><tbody>' +
    works.map(w => '<tr data-work-id="' + w.id + '" onclick="openProductionWorkDetail(' + w.id + ')"><td><b>' + escapeHtml(_ppbTitle(w)) + (Number(w.qty) > 1 ? ' × ' + w.qty : '') + '</b>' + (w.label ? '<small>' + escapeHtml(w.label) + '</small>' : '') + '</td><td>' +
      escapeHtml(w.contract_id ? ppbContractNo(w) : 'На склад') + (w.contractor_name ? '<small>' + escapeHtml(w.contractor_name) + '</small>' : '') + '</td><td><span class="ppb-st ' + w.status + '">' + st[w.status] + '</span>' + _ppbAge(w) + '</td><td class="ppb-td-kit">' + _ppbReasonHtml(w, false) + '</td><td>' + _ppbPerson(w) + '</td><td class="ppb-num">' +
      (w.progress || 0) + '%<small>' + formatHours(w.session_hours || 0) + ' ч</small></td><td>' + (_ppbDeadline(w) || '—') + '</td><td><div class="ppb-acts">' + _ppbActions(w) + '</div></td></tr>').join('') + '</tbody></table></div>';
}

// ---------- доска ----------
function _ppbBoard(byCol, ctx, workload) {
  const counts = {}; PPB_COLS.forEach(c => { counts[c.key] = byCol[c.key].length; });
  const cols = ppbLayout(counts, _ppbOpenCols, pkbDoneCollapsed);
  let h = '<div class="pkb-col-tabs">' + PPB_COLS.map(c => '<button class="pkb-col-tab' + (pkbMobileCol === c.key ? ' active' : '') + '" onclick="pkbSwitchMobileColumn(\'' + c.key + '\')">' + c.title + '<span class="pkb-col-tab-count">' + counts[c.key] + '</span></button>').join('') + '</div>';
  h += '<div class="pkb-board ppb-board" id="ppb-board" style="--ppb-cols:' + ppbTemplate(cols) + '">';
  PPB_COLS.forEach((c, i) => {
    const items = byCol[c.key], strip = cols[i].strip;
    const drop = ctx.canDrag ? ' ondragenter="ppbDragOver(event)" ondragover="ppbDragOver(event)" ondragleave="pkbColDragLeave(event)" ondrop="pkbColDrop(event,\'' + c.key + '\')"' : '';
    const sum = c.key === 'queue' ? items.reduce((s, w) => s + _pkbWorkHours(w, ctx.defHrs), 0) : items.reduce((s, w) => s + parseFloat(w.session_hours || 0), 0);
    h += '<section class="pkb-col ppb-col ' + c.cls + (pkbMobileCol === c.key ? ' active' : '') + (strip ? ' is-strip' : '') + '" data-pkb-col="' + c.key + '"' + drop + '>';
    h += '<button type="button" class="ppb-strip" title="Развернуть «' + c.title + '»" onclick="ppbToggleCol(\'' + c.key + '\')"><i class="ppb-dot"></i><b>' + items.length + '</b><span>' + c.title + '</span></button>';
    h += '<div class="ppb-full"><header class="ppb-head"><i class="ppb-dot"></i><h3>' + c.title + '</h3><b>' + items.length + '</b><span class="ppb-sum" title="' + (c.key === 'queue' ? 'Расчётные часы' : 'Часы по журналу') + '">' + (sum > 0 ? 'Σ ' + (c.key === 'queue' ? '~' : '') + formatHours(sum) + ' ч' : '') + '</span>' +
      (c.key === 'done' || !items.length ? '<button type="button" class="ppb-fold" title="Свернуть колонку" aria-label="Свернуть колонку" onclick="ppbToggleCol(\'' + c.key + '\')">✕</button>' : '') + '</header><div class="ppb-body">';
    if (!items.length) h += '<div class="ppb-empty">' + escapeHtml(pkbEmptyText(c.key)) + '</div>';
    else if (c.key === 'queue') {
      ppbQueueSections(items, ctx.order).forEach(s => {
        h += '<div class="ppb-sec ' + s.key + '"><span>' + s.title + '</span><b>' + s.count + '</b></div>' + s.groups.map(g => _ppbCard(g, ctx)).join('');
      });
    } else h += items.map(w => _ppbCard({ key: 'w' + w.id, works: [w] }, ctx)).join('');
    h += '</div></div></section>';
  });
  return h + '</div>';
}

function renderProdBoard(o) {
  const el = o.container, d = o.data, all = o.active;
  if (_ppbContract != null && !all.some(w => ppbMatchContract(w, _ppbContract))) _ppbContract = null;
  const byCol = {};
  PPB_COLS.forEach(c => { byCol[c.key] = (o.byCol[c.key] || []).filter(w => ppbMatchContract(w, _ppbContract)); });
  // Места и причины — из прежней «умной очереди»; считаем по всей очереди, чтобы фильтр не менял номера
  const info = {}, order = [];
  _smartQueueData(o.queue, d.works || [], o.defHrs, d.workload || {}).entries.forEach(e => {
    order.push(e.w.id);
    info[e.w.id] = { busyBy: e.busyBy, why: (e.reasons || []).join('\n').replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#039;/g, "'").replace(/&amp;/g, '&') };
  });
  // Номер на карточке = место в той же последовательности, что видна на доске
  ppbQueueSections(o.queue, order).flatMap(s => s.groups.flatMap(g => g.works)).forEach((w, i) => { info[w.id].place = i + 1; });
  let view = 'board';
  try { if (localStorage.getItem('ppbView') === 'table') view = 'table'; } catch (e) {}
  const ctx = { defHrs: o.defHrs, canDrag: hasPermission('production.manage'), info: info, order: order, view: view, fetchedAt: o.fetchedAt };
  const scroll = {};
  el.querySelectorAll('.ppb-col').forEach(c => { scroll[c.dataset.pkbCol] = c.querySelector('.ppb-body').scrollTop; });
  el.classList.add('pkb-v2', 'ppb-on');
  el.innerHTML = _ppbFilterBar(all, ctx) + _ppbTeamBar(d.workload, all, d.kpi || {}) + '<div id="pkb-myday"></div>' +
    (view === 'table' ? _ppbTable(['in_progress', 'review', 'packing'].flatMap(k => byCol[k]).concat(ppbQueueSections(byCol.queue, order).flatMap(s => s.groups.flatMap(g => g.works))), ctx) : _ppbBoard(byCol, ctx, d.workload)) +
    renderProdArchiveInline(d.archive || {});
  el.querySelectorAll('.ppb-col').forEach(c => { if (scroll[c.dataset.pkbCol]) c.querySelector('.ppb-body').scrollTop = scroll[c.dataset.pkbCol]; });
  ppbFillBar();
  _fillPkbRail();
  _renderResumeBanner();
  loadMyDayStrip();
}

// ---------- действия ----------
function _ppbRender() { if (cache.productionKanban) renderProductionDashboard(cache.productionKanban); }
function ppbShowAll() { _pkbFilter = null; _ppbContract = null; _ppbRender(); }
function ppbSetContract(id) { _ppbContract = _ppbContract === id ? null : id; _ppbRender(); }
function ppbSetView(v) { try { localStorage.setItem('ppbView', v); } catch (e) {} _ppbRender(); }
function ppbOldView() { _pkbFilter = null; _ppbContract = null; togglePkbV2(); }
function ppbToggleSeries(node) {
  const card = node.closest('.ppb-card'), key = card.dataset.series, open = !_ppbOpenSeries.has(key);
  if (open) _ppbOpenSeries.add(key); else _ppbOpenSeries.delete(key);
  card.classList.toggle('is-open', open);
  const btn = card.querySelector('[data-series-btn]');
  btn.setAttribute('aria-expanded', open);
  btn.textContent = btn.dataset.label + (open ? ' ▾' : ' ▸');
}
function ppbToggleCol(key) {
  if (key === 'done') { pkbToggleDoneColumn(); return; }
  if (_ppbOpenCols.has(key)) _ppbOpenCols.delete(key); else _ppbOpenCols.add(key);
  _ppbRender();
}
function ppbTogglePanel(force) {
  _ppbPanelOpen = force == null ? !_ppbPanelOpen : !!force;
  const p = document.getElementById('ppb-panel'), b = document.getElementById('ppb-tasks-btn');
  if (p) p.classList.toggle('open', _ppbPanelOpen);
  if (b) { b.setAttribute('aria-expanded', _ppbPanelOpen); b.querySelector('i').textContent = _ppbPanelOpen ? '▾' : '▸'; }
  if (_ppbPanelOpen) ppbToggleMenu(false);
}
function ppbToggleMenu(force) {
  _ppbMenuOpen = force == null ? !_ppbMenuOpen : !!force;
  const m = document.getElementById('ppb-menu');
  if (m) { m.classList.toggle('open', _ppbMenuOpen); m.previousElementSibling.setAttribute('aria-expanded', _ppbMenuOpen); }
  if (_ppbMenuOpen) ppbTogglePanel(false);
}
// Перетаскивание: свёрнутая колонка раскрывается под курсором и держится до конца перетаскивания
function _ppbSyncTemplate() {
  const board = document.getElementById('ppb-board');
  if (!board) return;
  board.style.setProperty('--ppb-cols', ppbTemplate(PPB_COLS.map(c => ({ fr: c.fr,
    strip: board.querySelector('[data-pkb-col="' + c.key + '"]').classList.contains('is-strip') }))));
}
function ppbDragOver(ev) {
  pkbColDragOver(ev);
  const col = ev.currentTarget;
  if (!pkbDrag || !col.classList.contains('is-strip')) return;
  col.classList.remove('is-strip');
  col.classList.add('is-drag-open');
  _ppbSyncTemplate();
}
function ppbDragEnd(ev) {
  pkbCardDragEnd(ev);
  document.querySelectorAll('.ppb-col.is-drag-open').forEach(c => { c.classList.remove('is-drag-open'); c.classList.add('is-strip'); });
  _ppbSyncTemplate();
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', e => {
    if (_ppbPanelOpen && !e.target.closest('.ppb-panel-wrap')) ppbTogglePanel(false);
    if (_ppbMenuOpen && !e.target.closest('.ppb-menu-wrap')) ppbToggleMenu(false);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && (_ppbPanelOpen || _ppbMenuOpen)) { ppbTogglePanel(false); ppbToggleMenu(false); }
  });
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { PPB_COLS, ppbKit, ppbIsWaiting, ppbIsReady, ppbMatchContract, ppbContractChips, ppbSeriesKey, ppbGroupSeries,
    ppbQueueSections, ppbLayout, ppbTemplate, ppbReason, ppbShipment };
}
