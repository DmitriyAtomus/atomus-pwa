/* Что закупить v2 (этап 2). Отключение: localStorage.supplyWhatV1 = "0" */
(function () {
  'use strict';
  var LS = 'supplyWhatV1';
  var _esc = (typeof escapeHtml === 'function')
    ? function (s) { return escapeHtml(s); }
    : function (s) {
        return String(s == null ? '' : s)
          .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
      };
  var st = {
    container: null,
    landing: null,
    tree: null,
    view: 'landing',
    contractId: null,
    q: '',
    includeDrafts: false,
    selected: {},
    open: {},
    inactive: null,
    componentFilter: 'all',
    loadSeq: 0,
    refreshSeq: 0,
    shippingTimer: null,
    // «По поставщикам»: переживает переключение вида и фоновое обновление
    sup: { contractId: '', q: '', open: {}, found: {}, sel: {}, details: false, sort: 'size' },
    // v2.46.346: «УТМ — корпуса целыми комплектами»
    utm: { sel: {}, open: {}, mode: 'full', q: '' },
    // Справочник поставщиков (/api/suppliers) — только ради email в строке поставщика.
    supplierDir: null, supplierDirLoading: false, supplierDirFailed: false
  };

  // Поставщик, назначенный вручную в «Что закупить», хранится в БД CRM
  // (POST /api/supply/what-to-buy/supplier) и приходит с сервера как supplier_manual.
  // Старый браузерный костыль больше не используется — чистим его ключ.
  try { localStorage.removeItem('wtb-sup-override'); } catch (e) {}
  function fmt(n) {
    var x = Number(n || 0);
    if (!isFinite(x)) return '0';
    var s = (Math.round(x * 1000) / 1000).toString();
    if (s.indexOf('.') >= 0) s = s.replace(/\.?0+$/, '');
    return s;
  }
  function unit(u) { return _esc(u || 'шт.'); }
  function statusClass(s) {
    if (s === 'to_buy') return 'st-buy';
    if (s === 'in_transit') return 'st-wait';
    if (s === 'data_error' || s === 'inactive_bom' || s === 'empty_bom') return 'st-err';
    if (s === 'in_stock_not_reserved') return 'st-mark';
    return 'st-ok';
  }
  function statusLabel(s) {
    return ({
      to_buy: 'Докупить',
      in_transit: 'В пути',
      data_error: 'Ошибка данных',
      empty_bom: 'Пустой состав',
      inactive_bom: 'Неактивный BOM',
      in_stock_not_reserved: 'На складе, не зарезервировано',
      reserved: 'Зарезервировано',
      covered: 'Закупка не требуется'
    })[s] || s || '';
  }
  function orderStatusRu(s) {
    return ({
      draft: 'Черновик',
      invoice_requested: 'Счёт запрошен',
      sent: 'Заказан',
      awaiting_invoice: 'Счёт запрошен',
      invoice_received: 'Счёт получен',
      approval: 'На согласовании',
      to_pay: 'К оплате',
      paid: 'Оплачен',
      shipping: 'Едет',
      partial: 'Частично',
      received: 'Получен',
      closed: 'Закрыт',
      cancelled: 'Отменён'
    })[s] || s || '';
  }

  async function wtbGet(params) {
    var q = new URLSearchParams();
    Object.keys(params || {}).forEach(function (k) {
      if (params[k] !== undefined && params[k] !== null && params[k] !== '') q.set(k, params[k]);
    });
    var path = '/api/supply/what-to-buy' + (q.toString() ? '?' + q : '');
    if (typeof apiGet === 'function') return await apiGet(path);
    var token = (typeof TOKEN_KEY !== 'undefined' && localStorage.getItem(TOKEN_KEY)) || localStorage.getItem('token') || '';
    var base = (typeof API_BASE !== 'undefined' ? API_BASE : '');
    var r = await fetch(base + path, { headers: { Authorization: 'Bearer ' + token } });
    if (!r.ok) {
      var err = new Error('HTTP ' + r.status);
      err.status = r.status;
      throw err;
    }
    return r.json();
  }


  function warnTone(code) {
    if (code === 'in_stock_not_reserved') return 'stock';
    if (code === 'stale_inventory') return 'wait';
    return 'err';
  }
  function renderWarns(list) {
    if (!list || !list.length) return '';
    return '<div class="wtb-warns">' + list.map(function (w) {
      var extra = '';
      if (w.active_duplicate) {
        extra = ' <span class="wtb-dup">активный дубль #' + w.active_duplicate.component_id +
          (w.active_duplicate.sku ? ' · ' + _esc(w.active_duplicate.sku) : '') + '</span>';
      }
      return '<div class="wtb-warn ' + warnTone(w.code) + '"><b>' + _esc(w.title || statusLabel(w.code)) + '</b>' +
        _esc(w.text || '') + extra + '</div>';
    }).join('') + '</div>';
  }
  function withoutInventory(list) {
    return (list || []).filter(function (w) { return w.code !== 'stale_inventory'; });
  }
  function inventorySummary(card) {
    var s = card && card.inventory_summary;
    if (!s || !s.count) return '';
    var id = 'inv:' + (card.contract_id || 'x');
    var open = !!st.open[id];
    var items = (s.items || []).map(function (it) {
      var when = it.last_at
        ? ('последняя ' + String(it.last_at).slice(0, 10) + (it.days != null ? ' (' + it.days + ' дн.)' : ''))
        : 'инвентаризации не было';
      return '<div class="wtb-min-row"><div><b>' + _esc(it.name || ('#' + it.component_id)) + '</b>' +
        (it.sku ? '<div class="s">' + _esc(it.sku) + '</div>' : '') +
        (it.product ? '<div class="s">' + _esc(it.product) + '</div>' : '') +
        '</div><div class="s">' + _esc(when) + '</div></div>';
    }).join('');
    return '<div class="wtb-report wtb-invsum' + (open ? ' open' : '') + '" data-wtb-open="' + id + '">' +
      '<div class="rh"><div><b>Инвентаризация</b><div class="meta2">' +
      _esc(s.text || (s.count + ' позиций без инвентаризации >' + (s.stale_days || 60) + ' дн.')) +
      '</div></div><span class="wtb-pill wait">' + s.count + '</span></div>' +
      '<div class="rb">' + items + '</div></div>';
  }
  function linkMethodRu(m) {
    return ({
      explicit: 'явная связь',
      name_normalized: 'по имени',
      name_alnum: 'по имени без знаков',
      article: 'по артикулу',
      fuzzy: 'похожее имя'
    })[m] || (m || 'не связана');
  }
  function suggestionInScope(s) {
    if (!st.contractId) return true;
    if (s.dest_contract_id && Number(s.dest_contract_id) === Number(st.contractId)) return true;
    var rows = (st.landing && st.landing.in_transit) || [];
    return rows.some(function (o) {
      if (o.order_id !== s.order_id && o.order_label !== s.order_label) return false;
      return Number(o.dest_contract_id) === Number(st.contractId);
    });
  }
  function linkSuggestionsBlock(data) {
    var list = ((data && data.link_suggestions) || []).filter(suggestionInScope);
    if (!list.length) return '';
    var html = '<div class="wtb-sug" data-wtb-sugs><h3>Предлагаемые связи заказ → склад · ' + list.length + '</h3>' +
      '<div class="lead" style="color:var(--wtb-muted);font-size:13px;margin-bottom:8px;">Однозначные совпадения можно проставить скриптом на копии БД. В живую базу скрипт сам ничего не пишет.</div>';
    list.forEach(function (s) {
      var cands = (s.candidates || []).map(function (c) {
        return 'компонент ' + c.component_id + ' «' + _esc(c.name || '') + '»' +
          (c.sku ? ' · ' + _esc(c.sku) : '') +
          (c.method ? ' (' + linkMethodRu(c.method) + ')' : '');
      }).join('; ');
      html += '<div class="row"><b>' + _esc(s.order_label || ('ORD-' + s.order_id)) + '</b> · ' +
        _esc(s.item_name || '') +
        (s.auto_component_id ? ' → компонент ' + s.auto_component_id + ' (' + linkMethodRu(s.method) + '), стоит проставить явную связь' : '') +
        (cands && !s.auto_component_id ? ' · варианты: ' + cands : '') +
        '</div>';
    });
    return html + '</div>';
  }

  function isDisabled() { return localStorage.getItem(LS) === '0'; }

  window.wtbTryLoad = async function (container) {
    if (isDisabled()) return false;
    if (!container) return false;
    // v2.46.331: повторный вызов (фоновое автообновление /api/changes раз в 30 с,
    // loadSupplyShopping() после действий) не должен выкидывать на «Выберите договор»:
    // если экран уже открыт в этом же контейнере — тихо обновляем текущий вид,
    // сохраняя договор/вкладку, раскрытые изделия, отметки и прокрутку.
    if (st.container === container && st.view && st.view !== 'landing' && container.querySelector('.wtb-root')) {
      try { await refreshCurrent(); return true; } catch (e) {
        // сеть моргнула в фоне: свод с отметками остаётся на экране до следующей попытки
        if (st.view === 'suppliers' && container.querySelector('.wsp-root')) return true;
        /* иначе — штатная загрузка ниже */
      }
    }
    try {
      st.container = container;
      st.componentFilter = 'all';
      st.view = 'landing';
      st.contractId = null;
      container.innerHTML = '<div class="loading-block">Считаем, что нужно закупить…</div>';
      st.landing = await wtbGet();
      render();
      return true;
    } catch (e) {
      var msg = String((e && (e.message || e.detail || e.error)) || e || '');
      var code = e && (e.status || e.statusCode || e.code);
      if (code === 404 || /404|not found|what-to-buy/i.test(msg)) return false;
      container.innerHTML = '<div class="empty-block"><i class="ti ti-alert-triangle"></i>Ошибка: ' + _esc(msg) +
        ' <button type="button" class="wtb-legacy" onclick="localStorage.setItem(\'supplyWhatV1\',\'0\');loadSupplyShopping()">Старый список</button></div>';
      return true;
    }
  };

  async function openContract(id, itemId) {
    st.contractId = id; st.view = 'contract'; st.q = ''; st.componentFilter = 'all';
    var seq = ++st.loadSeq;
    st.container.innerHTML = '<div class="loading-block">Загружаем изделия договора…</div>';
    var tree = await wtbGet({ contract_id: id });
    if (seq !== st.loadSeq) return;
    st.tree = tree;
    if (itemId) st.open['ci:' + itemId] = true;
    render();
  }

  async function setView(view) {
    var seq = ++st.loadSeq, before = { view: st.view, contractId: st.contractId };
    var busy = st.container && st.container.querySelector('.wtb-root');
    if (busy && busy.classList) busy.classList.add('wtb-loading');
    st.view = view; st.q = ''; st.componentFilter = 'all';
    try { await loadView(view); } catch (e) {
      if (seq !== st.loadSeq) return;
      st.view = before.view; st.contractId = before.contractId; // прежний экран остаётся рабочим
      if (busy && busy.classList) busy.classList.remove('wtb-loading');
      throw e;
    }
    if (seq === st.loadSeq) render();
  }
  async function loadView(view) {
    if (view === 'landing') {
      st.contractId = null; st.landing = await wtbGet();
    } else if (view === 'list' || view === 'products' || view === 'suppliers' || view === 'utm') {
      st.contractId = null;
      st.tree = await wtbGet({ view: 'products' });
    } else if (view === 'in_transit') {
      st.landing = await wtbGet({ view: 'in_transit', include_drafts: st.includeDrafts ? '1' : '' });
    } else if (view === 'inactive_bom') {
      st.inactive = await wtbGet({ view: 'inactive_bom' });
    } else if (st.contractId) {
      st.tree = await wtbGet({ contract_id: st.contractId });
    }
  }

  function setSub(text) {
    var sub = document.querySelector('[data-screen="supply-shopping"] .page-subtitle');
    if (sub) sub.textContent = text;
  }
  function setCounter(n) {
    var el = document.getElementById('sup-shop-counter');
    if (el) el.textContent = n;
  }

  function toolbar(active, controls) {
    var main = [['landing', 'По договорам'], ['suppliers', 'По поставщикам']];
    var more = [['utm', 'УТМ · корпуса'], ['list', 'Общая закупка'], ['products', 'Все изделия'], ['in_transit', 'Заказы в пути'], ['inactive_bom', 'Ошибки состава']];
    function button(b) {
      var on = b[0] === active || b[0] === 'landing' && active === 'contract';
      return '<button type="button" class="' + (on ? 'on' : '') + '" data-wtb-view="' + b[0] + '" aria-pressed="' + on + '">' + b[1] + '</button>';
    }
    return '<div class="wtb-toolbar"><div class="wtb-seg">' + main.map(button).join('') + '</div>' +
      '<details class="wtb-more"><summary>Ещё</summary><div class="wtb-more-menu">' + more.map(button).join('') + '</div></details>' +
      (controls ? controls + '<!--badges--></div>' : '<input class="wtb-search" type="search" aria-label="Поиск по изделиям и комплектующим" placeholder="Изделие или комплектующее…" value="' + _esc(st.q) + '" data-wtb-search></div>');
  }

  function matchQ(text) {
    if (!st.q) return true;
    return String(text || '').toLowerCase().indexOf(st.q.toLowerCase()) >= 0;
  }

  function cardTone(c) {
    if ((c.data_errors || 0) > 0) return 'mid';
    if ((c.to_buy_qty || 0) > 0) return 'need';
    return 'oktop';
  }

  function renderLanding() {
    var data = st.landing || {}, cards = (data.contracts || []).filter(function (c) { return matchQ(c.number + ' ' + c.contractor_name); });
    setCounter(cards.reduce(function (n, c) { return n + Number((c.summary || {}).to_buy_lines || 0); }, 0));
    setSub('Договор → изделия → комплектующие. Склад, размещённые заказы и недостающее количество.');
    var html = '<div class="wtb-root wtb-v311">' + toolbar('landing') + '<div class="wtb-h2">Выберите договор · ' + cards.length + '</div><div class="wtb-lcards">';
    cards.forEach(function (c) {
      var s = c.summary || {};
      html += '<button type="button" class="wtb-lcard ' + cardTone(c) + '" data-wtb-contract="' + c.contract_id + '"><div class="num">' +
        _esc(c.number) + '</div><div class="who">' + _esc(c.contractor_name || '') + '</div><div class="wtb-card-count">' + Number(c.items_count || 0) + ' изделий / позиций договора</div><div class="rowm">' +
        '<div class="m ok"><b>' + Number(s.stock_lines || 0) + '</b>на складе, поз.</div><div class="m wait"><b>' + Number(s.in_transit_lines || 0) +
        '</b>в пути, поз.</div><div class="m buy' + (Number(s.to_buy_lines || 0) ? '' : ' wtb-zero') + '"><b>' + Number(s.to_buy_lines || 0) + '</b>купить, поз.</div></div>' +
        (s.production_allocated_products ? '<div class="wtb-card-count">Уже в работе / готово: ' + Number(s.production_allocated_products) + ' изделий</div>' : '') +
        (c.data_errors ? '<div class="wtb-card-issue"><i class="ti ti-alert-triangle"></i> Проверить состав: ' + c.data_errors + '</div>' : '') +
        '<div class="wtb-card-open">Открыть изделия <i class="ti ti-arrow-right"></i></div></button>';
    });
    if (!cards.length) html += '<div class="wtb-empty">Нет договоров в производстве</div>';
    html += '</div>';
    var shipped = (data.shipped_contracts || []).filter(function (c) { return matchQ(c.number + ' ' + (c.contractor_name || '')); });
    if (shipped.length) {
      html += '<details class="wtb-diagnostics"><summary>Недавно отправленные договоры</summary><div class="wtb-minbox">' +
        shipped.map(function (c) {
          return '<button type="button" class="wtb-link" data-wtb-contract="' + Number(c.contract_id) + '">' +
            _esc(c.number) + (c.shipped_date ? ' · ' + _esc(invoiceDate(c.shipped_date)) : '') + '</button>';
        }).join('') + '</div></details>';
    }
    html += '<details class="wtb-diagnostics"><summary>Пополнение склада · минимальные остатки</summary><div class="wtb-minbox">';
    (((data.min_stock || {}).items) || []).filter(function (m) { return matchQ(m.name); }).forEach(function (m) {
      html += '<div class="wtb-min-row"><b>' + _esc(m.name) + '</b><span>Докупить ' + fmt(m.gap) + ' ' + unit(m.unit) + '</span></div>';
    });
    html += '</div></details><details class="wtb-diagnostics"><summary>Проверить связи заказов со складом</summary>' + linkSuggestionsBlock(data) + '</details>';
    return html + '<button type="button" class="wtb-legacy" data-wtb-legacy>Прежний вид</button></div>';
  }

  function readinessBar(row) {
    var pct = row.readiness_pct || 0;
    var err = (row.data_errors || []).length;
    if (err && !(row.children || []).length) {
      return '<div class="wtb-bar-wrap"><div class="wtb-bar empty"></div><div class="wtb-bar-lbl">Нет состава</div></div>';
    }
    var buy = 0, wait = 0, ok = 0, tot = 0;
    (row.children || []).forEach(function (ch) {
      var n = Number(ch.need || 0) || 1;
      tot += n;
      buy += Number(ch.to_buy || 0);
      wait += Number(ch.in_transit_allocated || 0);
      ok += Number(ch.stock_allocated || 0);
    });
    if (!tot) {
      return '<div class="wtb-bar-wrap"><div class="wtb-bar"><i class="s" style="width:' + pct + '%"></i></div>' +
        '<div class="wtb-bar-lbl">Готовность ' + pct + '%</div></div>';
    }
    return '<div class="wtb-bar-wrap"><div class="wtb-bar">' +
      '<i class="s" style="width:' + (100 * ok / tot) + '%"></i>' +
      '<i class="o" style="width:' + (100 * wait / tot) + '%"></i></div>' +
      '<div class="wtb-bar-lbl">Готовность ' + pct + '% · склад ' + fmt(ok) + ' · в пути ' + fmt(wait) +
      (buy ? ' · докупить ' + fmt(buy) : '') + '</div></div>';
  }

  function shareChips(ch) {
    return (ch.share || []).map(function (s) {
      return '<span class="wtb-share">ещё нужно: ' + _esc(s.contract_number || ('#' + s.contract_id)) +
        (s.product ? ' / ' + _esc(s.product) : '') + ' ×' + fmt(s.qty) + '</span>';
    }).join('');
  }


  function toOrder(obj) {
    if (!obj) return 0;
    if (obj.to_order != null) return Number(obj.to_order) || 0;
    return Number(obj.to_buy != null ? obj.to_buy : obj.to_buy_qty) || 0;
  }
  function lineKey(row, ch) {
    if (ch && ch.component_id) return 'ci:' + row.contract_item_id + ':c:' + ch.component_id;
    return 'ci:' + row.contract_item_id;
  }
  function orderableLine(row, ch) {
    var l = orderableLineBase(row, ch);
    var src = ch || row;
    l.supplier_manual = !l.body_bundle && !!(src && src.supplier_manual);
    return l;
  }
  function orderableLineBase(row, ch) {
    if (ch) {
      return {
        key: lineKey(row, ch),
        contract_id: row.contract_id,
        contract_item_id: row.contract_item_id,
        component_id: ch.component_id || null,
        name: ch.name,
        product_name: row.name,
        position_no: row.position_no,
        qty: toOrder(ch),
        unit: ch.unit || row.unit,
        invoiceUnit: ch.invoice_unit,
        supplier_id: ch.body_bundle ? (ch.body_bundle.supplier_id || null) : (ch.supplier_id || row.supplier_id || null),
        supplier_name: ch.body_bundle ? ch.body_bundle.supplier_name : (ch.supplier_name || row.supplier_name || ''),
        body_bundle: ch.body_bundle || null,
        qty_to_buy: Number(ch.to_buy) || 0,
        contract_number: row.contract_number,
        drafts: ch.drafts || []
      };
    }
    return {
      key: lineKey(row, null),
      contract_id: row.contract_id,
      contract_item_id: row.contract_item_id,
      component_id: null,
      direct_purchase: row.supply_kind === 'sale_product' || row.supply_kind === 'free_text',
      name: row.name,
      product_name: row.name,
      position_no: row.position_no,
      qty: toOrder(row),
      unit: row.unit,
      invoiceUnit: row.invoice_unit,
      supplier_id: row.supplier_id || null,
      supplier_name: row.supplier_name || '',
      contract_number: row.contract_number,
      drafts: row.drafts || []
    };
  }
  function draftChips(list) {
    return (list || []).map(function (d) {
      return '<span class="wtb-pill wait" title="Черновик, поставщику не отправлен">черновик ' +
        _esc(d.order_label || ('ORD-' + d.order_id)) + '</span>';
    }).join('');
  }
  function collectOrderable(items) {
    var out = [];
    (items || []).forEach(function (row) {
      if (row.children && row.children.length) {
        row.children.forEach(function (ch) {
          if (toOrder(ch) > 0) out.push(orderableLine(row, ch));
        });
      } else if (toOrder(row) > 0) {
        out.push(orderableLine(row, null));
      }
    });
    return out;
  }
  function overrideOf(raw) {
    if (raw == null || raw === '') return {};
    if (typeof raw === 'number' || typeof raw === 'string') return { supplier_id: Number(raw) };
    return raw;
  }
  function linePayload(l, supplierOverride) {
    var ov = overrideOf(supplierOverride);
    var o = {
      key: l.key,
      contract_id: l.contract_id,
      contract_item_id: l.contract_item_id,
      component_id: l.component_id,
      qty: l.qty
    };
    var sid = ov.supplier_id || l.supplier_id;
    if (sid) o.supplier_id = sid;
    if (ov.supplier_alias) o.supplier_alias = ov.supplier_alias;
    if (l.bis) Object.assign(o, l.bis);      // v2.46.341: модель сплит-системы
    return o;
  }

  function supplierChip(line, editable) {
    var name = line.supplier_name || (line.supplier_id ? 'Поставщик #' + line.supplier_id : '');
    if (!editable) return name ? '<span class="wtb-supchip ro" title="' + _esc(name) + '">' + _esc(name) + '</span>' : '<span class="wtb-muted">—</span>';
    if (!name) return '<button type="button" class="wtb-supchip empty" data-wtb-sup-line="' + _esc(line.key) + '"><i class="ti ti-plus"></i>Выбрать</button>';
    return '<button type="button" class="wtb-supchip' + (line.supplier_manual ? ' manual' : '') + '" data-wtb-sup-line="' + _esc(line.key) +
      '" title="' + _esc(name) + (line.supplier_manual ? ' · назначен вручную' : '') + ' — сменить"><span class="nm">' + _esc(name) +
      '</span><i class="ti ti-pencil"></i></button>';
  }
  function assignSupplier(lines, onSaved) {
    if (!lines || !lines.length) return;
    var ids = Array.from(new Set(lines.map(function (l) { return l.supplier_id ? Number(l.supplier_id) : 0; })));
    var n = lines.length;
    wtbModal('');
    openSupplierPicker({
      title: n > 1 ? 'Назначить поставщика · ' + n + ' поз.' : 'Выбрать поставщика',
      lead: n > 1 ? 'Выбранный поставщик будет назначен сразу на ' + n + ' отмеченных позиций.' : 'Позиция: ' + (lines[0].name || ''),
      currentId: ids.length === 1 && ids[0] ? ids[0] : null,
      backLabel: 'Отмена',
      onBack: closeWtbModal,
      onSave: async function (rec) {
        var res;
        try {
          res = successfulPost(await apiPost('/api/supply/what-to-buy/supplier', {
            supplier_id: Number(rec.id),
            items: lines.map(function (l) { return { key: l.key, contract_item_id: l.contract_item_id, component_id: l.component_id || null }; })
          }));
        } catch (e) {
          if (typeof showToast === 'function') showToast('Поставщик не сохранён: ' + ((e && e.message) || 'сервер недоступен'), 'error');
          throw e;
        }
        closeWtbModal();
        if (onSaved) onSaved();
        try { await refreshCurrent(); } catch (e) { var sn = scrollSnapshot(); render(); restoreScroll(sn); }
        var cnt = (res && res.updated) || n;
        if (typeof showToast === 'function') showToast('Поставщик «' + ((res && res.supplier_name) || rec.name || '') + '» сохранён: ' + cnt + ' поз.', 'success');
      }
    });
  }
  function childRow(row, ch, inBundle) {
    var line = orderableLine(row, ch), can = toOrder(ch) > 0, manual = recordedLine(row, ch);
    var box = !inBundle && can ? '<input type="checkbox" aria-label="Выбрать ' + _esc(ch.name) + '" data-wtb-line="' + _esc(line.key) + '"' + (st.selected[line.key] ? ' checked' : '') + '>' : '';
    var action = '';
    if (!inBundle && can) action += '<button type="button" class="wtb-order-btn" data-wtb-order-one="' + _esc(line.key) + '">Заказать</button>';
    if (!inBundle && manual) action += '<button type="button" class="wtb-order-btn wtb-manual-btn" data-wtb-record-one="' + _esc(line.key) + '">Уже заказали</button>';
    if (!row.historical && (Number(ch.in_transit_allocated) > 0 || Number(ch.arrival_pending_qty) > 0) && !ch.inactive) {
      action += '<button type="button" class="wtb-small-btn" data-wtb-arrival="' + row.contract_item_id +
        '" data-component="' + ch.component_id + '"><i class="ti ti-package-import"></i> Пришло</button>';
    }
    (ch.arrivals || []).forEach(function (arrival) {
      action += '<button type="button" class="wtb-small-btn" data-wtb-arrival-file="' + Number(arrival.invoice_id) +
        '">УПД №' + _esc(arrival.document_number || arrival.invoice_id) + ' · ' + fmt(arrival.qty) + ' ' + unit(ch.unit) + '</button>';
    });
    if (Number(ch.stock_available_to_reserve) > 0) action += '<button type="button" class="wtb-small-btn" data-wtb-reserve="' + row.contract_item_id + '" data-component="' + ch.component_id + '">Зарезервировать под этот заказ</button>';
    if (childLinkable(row, ch)) action += linkBtn('data-wtb-link-stock="' + Number(ch.component_id) + '" data-item="' + Number(row.contract_item_id) + '" data-name="' + _esc(ch.name || '') + '" data-sku="' + _esc(ch.sku || '') + '"', true);
    var warn = (ch.warnings || []).filter(function (w) { return w.code !== 'stale_inventory' && w.code !== 'in_stock_not_reserved'; });
    var stockQty = ch.stock_on_hand == null ? ch.stock_allocated : ch.stock_on_hand;
    var stockBits = [];
    if (ch.stock_free != null) stockBits.push('Свободно: ' + fmt(ch.stock_free));
    stockBits.push('Резерв: ' + fmt(ch.reserved_qty));
    if (Number(ch.stock_available_to_reserve) > 0) stockBits.push('Доступно: ' + fmt(ch.stock_available_to_reserve));
    var u = unit(ch.unit);
    var needStock = '<div class="wtb-ns"><div class="wtb-ns-row"><span class="k">Нужно</span><b>' + fmt(ch.need) + '&nbsp;' + u + '</b></div>' +
      '<div class="wtb-ns-row"><span class="k">Склад</span><b class="' + (Number(stockQty) > 0 ? 'ok' : 'zero') + '">' + fmt(stockQty) + '&nbsp;' + u + '</b></div>' +
      '<div class="wtb-ns-sub">' + stockBits.join(' · ') + '</div></div>';
    return '<tr><td class="wtb-td-check">' + box + '</td><td class="nm" data-label="Комплектующее">' + _esc(ch.name || '—') +
      (ch.sku ? '<small>' + _esc(ch.sku) + '</small>' : '') + (ch.qty_required != null ? '<small>На изделие: ' + fmt(ch.qty_required) + ' ' + unit(ch.unit) + '</small>' : '') +
      (warn.length ? '<span class="wtb-inline-issue" title="' + _esc(warn.map(function (w) { return w.text || w.title; }).join('\n')) + '"><i class="ti ti-alert-triangle"></i> Проверить состав</span>' : '') +
      (Number(ch.issued_qty) && Number(ch.remaining_need) > 0 ? '<small>Выдано в работу ' + fmt(ch.issued_qty) + ' ' + unit(ch.unit) + '</small>' : '') +
      '</td><td class="wtb-ns-cell" data-label="Нужно / склад">' + needStock +
      '</td><td data-label="В пути" class="wtb-num-wait">' + fmt(ch.in_transit_allocated) + '</td><td data-label="Купить" class="' + (ch.to_buy > 0 ? 'wtb-num-buy' : '') + '">' + fmt(ch.to_order != null ? ch.to_order : ch.to_buy) +
      '</td><td class="wtb-sup-cell" data-label="Поставщик">' + supplierChip(line, !inBundle && can) +
      '</td><td class="wtb-actions-cell" data-label="Состояние"><span class="wtb-line-state ' + statusClass(ch.status) + '">' + _esc(lineStatus(row, ch)) + '</span><div class="wtb-line-actions">' + action + draftChips(ch.drafts) + '</div></td></tr>';
  }

  function productionStatus(row) {
    if (row.supply_kind === 'purchase_only' || row.supply_kind === 'sale_product') {
      return '<div class="wtb-production wtb-production-muted">Покупное изделие</div>';
    }
    if (!row.production) {
      return row.supply_kind === 'assembly' || row.supply_kind === 'assembly_mod'
        ? '<div class="wtb-production wtb-production-muted">Нет данных производства</div>' : '';
    }
    var p = row.production;
    var labels = { queued: 'В очереди', running: 'В работе', stopped: 'Стоп', assembled: 'Собрано' };
    var label = labels[p.state];
    if (!label) return '';
    var percent = p.progress == null ? null : Math.max(0, Math.min(100, Number(p.progress) || 0));
    return '<div class="wtb-production wtb-production-' + _esc(p.state) + '">' +
      '<div class="wtb-production-head"><span class="wtb-production-badge">' + _esc(label) + '</span>' +
      (percent === null ? '' : '<b>' + percent + '%</b>') + '</div>' +
      (p.stage && p.state !== 'assembled' ? '<strong>' + _esc(p.stage) + '</strong>' : '') +
      (percent === null ? '' : '<progress aria-label="Готовность производства" max="100" value="' + percent + '"></progress>') +
      (p.comment ? '<div class="wtb-production-comment">' + _esc(p.comment) + '</div>' : '') +
      (p.state === 'stopped' && !p.comment ? '<div class="wtb-production-comment">Причина остановки не указана</div>' : '') +
      (p.expected_date ? '<div class="wtb-production-comment">Ожидаемая поставка · ' + _esc(invoiceDate(p.expected_date)) + '</div>' : '') +
      '</div>';
  }

  function shippingStatus(card) {
    var sent = card.status === 'shipped';
    var date = String((sent ? card.shipped_date : card.delivery_date) || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return '<div class="wtb-shipping"><span>Отправка заказчику</span><b>' +
        (sent ? 'Отправлено · дата не указана' : 'Дата не назначена') + '</b></div>';
    }
    var planned = new Date(date + 'T00:00:00Z');
    if (Number.isNaN(planned.valueOf()) || planned.toISOString().slice(0, 10) !== date) return '';
    var now = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Yekaterinburg', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    var days = Math.round((planned - new Date(now + 'T00:00:00Z')) / 86400000);
    var quantity = Math.abs(days);
    var word = { one: 'день', few: 'дня', many: 'дней' }[new Intl.PluralRules('ru').select(quantity)] || 'дней';
    var label = sent ? 'Отправлено' : days === 0 ? 'Сегодня' : (days < 0 ? 'Просрочено на ' : 'Осталось ') + quantity + ' ' + word;
    return '<div class="wtb-shipping' + (!sent && days < 0 ? ' late' : '') + '"><span>Отправка заказчику</span><b>' +
      _esc(planned.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })) +
      '</b><strong>' + label + '</strong></div>';
  }

  function refreshShippingClock() {
    if (st.shippingTimer != null) clearTimeout(st.shippingTimer);
    st.shippingTimer = null;
    if (!st.contractId) return;
    var shipping = st.container && st.container.querySelector('.wtb-shipping');
    var card = st.tree && st.tree.contract;
    if (!shipping || !shipping.isConnected || !card || card.status === 'shipped') return;
    var next = shippingStatus(card);
    if (next && shipping.outerHTML !== next) shipping.outerHTML = next;
    st.shippingTimer = setTimeout(refreshShippingClock, 60000);
  }

  // v2.46.327 (COD-13): частичное покрытие — «Со склада 1 из 3, осталось 2», а не «закрыта»
  function unitsCoverageText(covered, qty) {
    var q = Number(qty) || 0, c = Math.min(Number(covered) || 0, q);
    if (c <= 1e-9) return 'Со склада 0 из ' + fmt(q);
    if (c + 1e-9 >= q) return 'Со склада ' + fmt(c) + ' из ' + fmt(q) + ', позиция закрыта';
    return 'Со склада ' + fmt(c) + ' из ' + fmt(q) + ', осталось ' + fmt(q - c);
  }

  function unitsLeftText(row) {
    var q = Number(row.qty) || 0, c = Math.min(Number(row.warehouse_units_qty || row.production_allocated_qty) || 0, q);
    return c + 1e-9 >= q ? 'Закупать не нужно.' : 'К закупке: ' + fmt(q - c) + ' ' + unit(row.unit);
  }

  function productCard(row, withContract) {
    var id = row.id || ('ci:' + row.contract_item_id), open = Object.prototype.hasOwnProperty.call(st.open, id) ? !!st.open[id] : false;
    var summary = row.summary || summaryOf([row]), normal = collectOrderable([row]), manual = manualLines([row]);
    var checked = normal.length && normal.every(function (l) { return st.selected[l.key]; });
    var pills = '<span class="wtb-pill ok">Склад ' + summary.stock_lines + ' поз.</span><span class="wtb-pill wait">В пути ' + summary.in_transit_lines + ' поз.</span><span class="wtb-pill ' + (summary.to_buy_lines > 0 ? 'buy' : 'none') + '">Купить ' + summary.to_buy_lines + ' поз.</span>';
    var warnings = withoutInventory(row.warnings).filter(function (w) { return w.code !== 'in_stock_not_reserved'; });
    var pending = (row.children || []).filter(function (c) { return Number(c.stock_available_to_reserve) > 0; });
    var body = '';
    // v2.46.326 (COD-13): у покупной модели «сборка» — готовая единица на складе, не производство
    var fromUnits = row.allocated_source === 'warehouse_units';
    if (fromUnits) body += '<div class="wtb-production-note">' + _esc(unitsCoverageText(row.warehouse_units_qty || row.production_allocated_qty, row.qty)) + ' — готовыми единицами модели. Это складской остаток, не производство.</div>';
    else if (row.production_allocated_qty > 0) body += '<div class="wtb-production-note">Изделий уже выделено в производство / готово: ' + fmt(row.production_allocated_qty) + ' ' + unit(row.unit) + '. Комплектующие ниже рассчитаны на оставшийся объём.</div>';
    body += '<div class="wtb-bom-source"><span>Состав из производственной номенклатуры</span><span>' + positionText((row.children || []).length) + '</span></div>';
    if (pending.length) body += '<div class="wtb-reserve-summary"><div><b>На складе есть ' + positionText(pending.length) + ' без резерва</b><small>Резерв выделяет комплектующие со склада под это изделие.</small></div><button type="button" class="wtb-small-btn" data-wtb-reserve="' + row.contract_item_id + '">Зарезервировать всё</button></div>';
    if ((row.children || []).length || (row.bom_nodes || []).length) body += productComponents(row);
    else body += '<div class="wtb-direct-state">' + ((row.data_errors || []).length ? 'Состав изделия не заполнен. Требуется проверка номенклатуры.' : row.historical ? 'Отправлено заказчику' : fromUnits ? unitsLeftText(row) : row.production_allocated_qty >= row.qty ? 'Изделие уже выделено под договор.' : 'Покупная позиция договора · ' + fmt(row.direct_need || row.qty) + ' ' + unit(row.unit)) + '</div>';
    if (warnings.length) body += '<details class="wtb-diagnostics"><summary>Проверить состав · ' + warnings.length + '</summary>' + renderWarns(warnings) + '</details>';
    return '<section class="wtb-card ' + statusClass(row.status) + (open ? ' open' : '') + '" data-wtb-open="' + _esc(id) + '"><div class="wtb-ch">' +
      '<div class="wtb-pos">' + (normal.length ? '<label class="wtb-check"><input type="checkbox" aria-label="Выбрать комплектующие изделия" data-wtb-line-group="' + _esc(id) + '"' + (checked ? ' checked' : '') + '></label>' : _esc(row.position_no || '')) + '</div>' +
      '<button type="button" class="wtb-heading-toggle" aria-expanded="' + open + '"><span class="name">' + _esc(productName(row)) + '</span>' + contractOriginalNameHtml(row) + '<span class="meta2">' + fmt(row.qty) + ' ' + unit(row.unit) +
      (withContract ? ' · договор ' + _esc(row.contract_number) : '') + ' · ' + positionText((row.children || []).length) + ' в составе</span><span class="wtb-pills">' + pills + '</span></button>' +
      productionStatus(row) + '<div class="wtb-cstat">' +
      (normal.length ? '<button type="button" class="wtb-order-btn" data-wtb-order-group="' + _esc(id) + '">Заказать</button>' : '') +
      (manual.length ? '<button type="button" class="wtb-order-btn wtb-manual-btn" data-wtb-record-group="' + _esc(id) + '">Уже заказали</button>' : '') +
      (directNeedsBuy(row) ? linkBtn('data-wtb-link-stock="0" data-direct data-item="' + Number(row.contract_item_id) + '" data-name="' + _esc(row.name || '') + '"', false) +
        '<button type="button" class="wtb-order-btn wtb-arrived-btn" data-wtb-arrived-mark="' + Number(row.contract_item_id) + '"><i class="ti ti-package-import"></i> Пришло</button>' : '') +
      ((row.data_errors || []).length ? '<span class="wtb-pill err">Проверить состав · ' + row.data_errors.length + '</span>' : '') + '<span class="wtb-tog">▾</span></div></div><div class="wtb-bodyc">' + body + '</div></section>';
  }

  function filterItems(items) {
    return (items || []).filter(function (row) {
      if (matchQ([row.name, row.contract_number, row.model_article, row.model_display_name || ''].join(' '))) return true;
      return (row.children || []).some(function (c) { return matchQ(c.name + ' ' + (c.sku || '')); });
    });
  }

  function renderContractOrProducts(view) {
    var payload = st.tree || {}, card = st.contractId && payload.contract, all = payload.items || [];
    var items = filterItems(all).filter(function (r) { return st.componentFilter === 'all' || (r.children && r.children.length ? visibleChildren(r).length : lineMatchesFilter(r)); });
    var summary = summaryOf(all);
    setCounter(summary.to_buy_lines);
    setSub(card ? 'Договор → изделие → комплектующие. Состав берётся из производственной номенклатуры.' : 'Изделия всех договоров и их комплектующие.');
    var number = card ? String(card.number || '').trim() : '';
    var title = /^договор(?:\s|$)/i.test(number) ? number : ('Договор ' + number).trim();
    var head = card ? '<button type="button" class="wtb-back" data-wtb-view="landing">← Все договоры</button><div class="wtb-contract-heading"><div><h2>' + _esc(title) +
      '</h2><span>' + _esc(card.contractor_name || '') + '</span></div>' + shippingStatus(card) + '</div>' : '<div class="wtb-h2">Все изделия</div>';
    var html = '<div class="wtb-root wtb-v311">' + toolbar(card ? 'contract' : view) + head + summaryCards(summary) +
      '<div class="wtb-products-caption"><b>Изделия / позиции договора · ' + all.length + '</b><span>' + positionText(summary.lines) + ' в составе</span>' +
      (st.componentFilter !== 'all' ? '<button type="button" class="wtb-link" data-wtb-filter="all">Показать весь состав</button>' : '') + '</div><div class="wtb-tree">';
    items.forEach(function (row) { html += productCard(row, !card); });
    if (!items.length) html += '<div class="wtb-empty">Нет позиций с выбранным состоянием</div>';
    html += '</div>' + orderBar(all);
    if (card) html += '<details class="wtb-diagnostics"><summary>Инвентаризация и качество данных</summary>' + inventorySummary(card) + '</details>';
    return html + '</div>';
  }

  // ===== v2.46.333: «По поставщикам» — свод к закупке по всем договорам =====
  // Источник — один запрос ?view=products (все активные договоры сразу). Отметки
  // хранятся по исходным строкам ci:<изделие>:c:<комплектующее>, а не по сводной:
  // если фоном пришла новая потребность, она не попадёт в заказ незаметно.
  function supItems() {
    return ((st.tree && st.tree.items) || []).filter(function (row) {
      return !row.historical && (!st.sup.contractId || Number(row.contract_id) === Number(st.sup.contractId));
    });
  }
  function supContracts() {
    return ((st.tree && st.tree.contracts) || (st.landing && st.landing.contracts) || []);
  }
  function contractFull(number) {
    return String(number || '').replace(/^\s*договор\s*/i, '').replace(/^\s*№\s*/, '').trim() || 'Без номера';
  }
  // «27АГ/12.26» → «27АГ»; если так совпали два договора — оставляем полный номер.
  function contractShortMap(rows) {
    var seen = {}, out = {};
    rows.forEach(function (row) { seen[row.contract_id] = contractFull(row.contract_number); });
    var count = {};
    Object.keys(seen).forEach(function (id) { var s = seen[id].split('/')[0].trim(); count[s] = (count[s] || 0) + 1; });
    Object.keys(seen).forEach(function (id) { var s = seen[id].split('/')[0].trim(); out[id] = s && count[s] === 1 ? s : seen[id]; });
    return out;
  }
  function productShort(row) {
    return productName(row).replace(/^щит управления\s+(?=[ЩШ]У)/i, '').replace(/^щит управления\s+/i, 'ЩУ ');
  }
  function sumByUnit(list) {
    var units = {};
    list.forEach(function (x) { var u = x.unit || 'шт.'; units[u] = (units[u] || 0) + Number(x.qty || 0); });
    return Object.keys(units).map(function (u) { return fmt(units[u]) + ' ' + u; }).join(' + ');
  }
  function supplierGroups() {
    var rows = supItems(), shorts = contractShortMap((st.tree && st.tree.items) || []), groups = {};
    rows.forEach(function (row) {
      (row.children && row.children.length ? row.children : [null]).forEach(function (c) {
        var buy = Number(c ? c.to_buy : row.to_buy_qty) || 0;
        if (buy <= 0 || (c && c.inactive)) return;
        var line = orderableLine(row, c), bundle = line.body_bundle;
        var sid = Number(line.supplier_id) || 0, gkey = sid ? 's' + sid : 'none';
        var group = groups[gkey] || (groups[gkey] = { key: gkey, id: sid || null, name: sid ? (line.supplier_name || 'Поставщик #' + sid) : 'Без поставщика', byKey: {}, rows: [] });
        // Корпус, как и в договоре, закупается целиком, а не отдельными деталями.
        var rkey = bundle ? 'body:' + bundle.id : c && c.component_id ? 'c:' + c.component_id + ':' + (line.unit || '') : 'item:' + row.contract_item_id;
        var out = group.byKey[rkey];
        if (!out) {
          out = group.byKey[rkey] = { id: gkey + '|' + rkey, bundle: bundle || null, unit: bundle ? 'дет.' : (line.unit || 'шт.'),
            name: bundle ? 'Корпус ' + (bundle.designation || bundle.name) : (line.name || '—'), sku: bundle ? '' : String((c ? c.sku : row.model_article) || ''),
            buy: 0, need: 0, stock: 0, transit: 0, sources: [], locked: !!bundle && !sid };
          group.rows.push(out);
        }
        out.buy += buy;
        out.need += Number(c ? c.need : row.direct_need || row.qty) || 0;
        out.stock += Number(c ? c.stock_allocated : row.stock_qty) || 0;
        out.transit += Number(c ? c.in_transit_allocated : row.in_transit_qty) || 0;
        out.sources.push({ key: line.key, row: row, child: c, line: line, buy: buy, unit: line.unit || 'шт.',
          contract: shorts[row.contract_id], product: productShort(row) });
      });
    });
    var q = st.sup.q.trim().toLowerCase();
    var list = Object.keys(groups).map(function (k) { return groups[k]; }).filter(function (g) {
      if (q && g.name.toLowerCase().indexOf(q) < 0) {
        g.rows = g.rows.filter(function (r) { return (r.name + ' ' + r.sku).toLowerCase().indexOf(q) >= 0; });
        g.byRow = true;
      }
      g.rows.sort(function (a, b) { return a.name.localeCompare(b.name, 'ru'); });
      return g.rows.length;
    });
    var alpha = function (a, b) { return a.name.localeCompare(b.name, 'ru', { sensitivity: 'base' }); };
    var qty = function (g) { return g.rows.reduce(function (n, r) { return n + (Number(r.buy) || 0); }, 0); };
    // «Сначала крупные» — по числу позиций к закупке, при равенстве по количеству, затем по алфавиту.
    list.sort(st.sup.sort === 'alpha' ? alpha : function (a, b) {
      return (b.rows.length - a.rows.length) || (qty(b) - qty(a)) || alpha(a, b);
    });
    return { groups: list.filter(function (g) { return g.id; }), none: list.filter(function (g) { return !g.id; })[0] || null };
  }
  function pickedSources(row) {
    return row.locked ? [] : row.sources.filter(function (s) { return st.sup.sel[s.key]; });
  }
  function pickedRows(group) {
    return group.rows.map(function (row) { return { row: row, sources: pickedSources(row) }; })
      .filter(function (p) { return p.sources.length; });
  }
  function pickedTotal(picked) {
    return sumByUnit(picked.flatMap(function (p) { return p.sources.map(function (s) { return { unit: p.row.unit, qty: s.buy }; }); }));
  }
  // Теги «27АГ · ЩУ Ш1 — 74 шт.»: одна таблетка на изделие договора.
  function sourceTags(sources, unitName) {
    var tags = {}, order = [], labels = {};
    sources.forEach(function (s) {
      var id = s.row.contract_item_id;
      if (!tags[id]) { tags[id] = { s: s, qty: 0 }; order.push(id); var l = s.contract + ' · ' + s.product; labels[l] = (labels[l] || 0) + 1; }
      tags[id].qty += s.buy;
    });
    return order.map(function (id) {
      var t = tags[id], label = t.s.contract + ' · ' + t.s.product;
      if (labels[label] > 1) label += ' (поз. ' + (t.s.row.position_no || t.s.row.contract_item_id) + ')';
      return { label: label, qty: fmt(t.qty) + ' ' + (unitName || t.s.unit), row: t.s.row };
    });
  }
  // «27АГ/12.26 · Ш1 + Ш2»
  function originText(rows) {
    var contracts = {}, order = [];
    rows.forEach(function (r) { r.sources.forEach(function (s) {
      var id = s.row.contract_id;
      if (!contracts[id]) { contracts[id] = { number: contractFull(s.row.contract_number), products: [] }; order.push(id); }
      var name = s.product.replace(/^[ЩШ]У\s+/i, '');
      if (contracts[id].products.indexOf(name) < 0) contracts[id].products.push(name);
    }); });
    return order.map(function (id) { return contracts[id].number + ' · ' + contracts[id].products.join(' + '); }).join('; ');
  }
  function supOpen(group) {
    // Найденные детали показываем сразу, даже если карточка была свёрнута до поиска.
    return group.byRow ? st.sup.found[group.key] !== false : !!st.sup.open[group.key];
  }
  function setSupOpen(key, value) { st.sup.open[key] = value; st.sup.found[key] = value; }
  function supLinkCell(row) {
    if (row.bundle || !row.sources.length) return '';
    var first = row.sources[0], ch = first.child;
    var choices = row.sources.map(function (s) { return { contract_item_id: s.row.contract_item_id, name: s.product, contract_number: s.row.contract_number }; });
    var attrs;
    if (ch && ch.component_id) {
      attrs = 'data-wtb-link-stock="' + Number(ch.component_id) + '" data-aggregate data-name="' + _esc(ch.name || row.name || '') + '" data-sku="' + _esc(ch.sku || '') + '"';
    } else if (!ch && isDirectPurchase(first.row)) {
      return '<span class="wsp-linkcell">' + linkBtn('data-wtb-link-stock="0" data-direct data-item="' + Number(first.row.contract_item_id) + '" data-name="' + _esc(first.row.name || '') + '"', true) +
        '<button type="button" class="wtb-linkstock-btn wtb-arrived-btn" data-wtb-arrived-mark="' + Number(first.row.contract_item_id) + '"><i class="ti ti-package-import"></i> Пришло</button></span>';
    } else return '';
    return '<span class="wsp-linkcell">' + linkBtn(attrs + ' data-sources="' + _esc(JSON.stringify(choices)) + '"', true) + '</span>';
  }
  function supplierRow(row, none) {
    var picked = pickedSources(row).length, all = picked === row.sources.length && picked > 0;
    var drafts = {};
    row.sources.forEach(function (s) { (s.line.drafts || []).forEach(function (d) { drafts[d.order_id || d.order_label] = d; }); });
    var last = none
      ? '<td data-label="Поставщик">' + (row.locked
          ? '<span class="wsp-muted">УТМ не найден в справочнике поставщиков</span>'
          : '<button type="button" class="wtb-supchip empty" data-wsp-assign-row="' + _esc(row.id) + '"><i class="ti ti-plus"></i>Выбрать</button>') + '</td>'
      : '<td data-label="Статус"><span class="wsp-state">Нужно купить</span>' + draftChips(Object.keys(drafts).map(function (k) { return drafts[k]; })) + '</td>';
    return '<tr' + (picked ? ' class="on"' : '') + '><td class="wsp-check"><input type="checkbox" aria-label="Выбрать ' + _esc(row.name) + '" data-wsp-row="' + _esc(row.id) + '"' +
      (all ? ' checked' : '') + (picked && !all ? ' data-part="1"' : '') + (row.locked ? ' disabled' : '') + '></td>' +
      '<td class="wsp-name" data-label="Комплектующее"><b>' + _esc(row.name) + '</b>' + (row.sku ? '<small>Арт.: ' + _esc(row.sku) + '</small>' : '') +
        (row.bundle ? '<small>Заказывается целиком · ' + positionText(row.sources.length) + ' в составе</small>' : '') + supLinkCell(row) + '</td>' +
      '<td class="wsp-buy" data-label="Купить"><b>' + fmt(row.buy) + '&nbsp;' + unit(row.unit) + '</b></td>' +
      '<td class="wsp-need" data-label="Склад / В пути"><span>Нужно: ' + fmt(row.need) + '&nbsp;' + unit(row.unit) + '</span>' +
        '<small title="Выделено под эти изделия"><span>На складе:&nbsp;' + fmt(row.stock) + '</span> · <span>В пути:&nbsp;' + fmt(row.transit) + '</span></small></td>' +
      '<td class="wsp-from" data-label="Куда идёт"><div>' + sourceTags(row.sources, row.bundle && row.unit).map(function (t) {
        return '<span class="wsp-tag" title="Договор ' + _esc(contractFull(t.row.contract_number)) + ' · ' + _esc(productName(t.row)) + '">' + _esc(t.label) + ' — <b>' + _esc(t.qty).replace(/ /g, '&nbsp;') + '</b></span>';
      }).join('') + '</div></td>' + last + '</tr>';
  }
  function supplierTable(group) {
    var none = !group.id, free = group.rows.filter(function (r) { return !r.locked; });
    var total = free.reduce(function (n, r) { return n + r.sources.length; }, 0);
    var on = free.reduce(function (n, r) { return n + pickedSources(r).length; }, 0);
    return '<div class="wsp-scroll"><table class="wsp-table"><thead><tr><th class="wsp-check"><input type="checkbox" aria-label="Выбрать всё: ' + _esc(group.name) + '" title="Выбрать всё" data-wsp-all="' + group.key + '"' +
      (total && on === total ? ' checked' : '') + (on && on < total ? ' data-part="1"' : '') + (total ? '' : ' disabled') + '></th><th>Комплектующее</th><th>Купить</th><th>Склад / В пути</th><th>Куда идёт</th><th>' +
      (none ? 'Поставщик' : 'Статус') + '</th></tr></thead><tbody>' + group.rows.map(function (r) { return supplierRow(r, none); }).join('') + '</tbody></table></div>';
  }
  // ===== v2.46.341: конкретная сплит-система из прайса БИС для общей карточки «Наружный блок N» =====
  // В заказ и письмо уходит выбранная модель, а привязка строки остаётся к общей карточке:
  // закупка по договору закрывается, расчёт изделия не меняется.
  // v2.46.345: в пикере только On/Off (классические и полупром On/Off), вкладок типа системы больше нет.
  var BIS_CATS = [['classic_onoff', 'On/Off'], ['semiprom_onoff', 'Полупром On/Off']];
  var BIS_BRAND_LABELS = { 'XIGMA': 'Xigma', 'MITSUDAI': 'Mitsudai', 'ROYAL CLIMA': 'Royal Clima' };
  var BIS_FORMS = [['wall', 'Настенная'], ['floor_ceil', 'Нап.-потолочная'], ['cassette', 'Кассетная'], ['column', 'Колонная'], ['duct', 'Канальная']];
  var BIS_MANUAL = [['supplier_item_name', 'Модель', 'Например: XIGMA XG-TXE35RHA'], ['nc_kit', 'НС комплекта', 'НС-1496870'], ['nc_odu', 'НС наружного (ODU)', 'НС-1481137'], ['nc_idu', 'НС внутреннего (IDU)', 'НС-1481136'], ['price', 'Цена компл., ₽', 'Например: 30000']];
  function bisState() {
    return st.sup.bis || (st.sup.bis = { picks: {}, open: '', cat: '', form: '', brand: '', q: '', manual: null, data: null, error: '', seq: 0, uploading: '', note: {}, brands: {}, brandsSeq: {} });
  }
  function rub(n) { return Number(n).toLocaleString('ru-RU', { maximumFractionDigits: 2 }).replace(/ /g, '\u00a0') + '\u00a0₽'; }
  function outdoorBtu(row) {
    var m = !row.bundle && /^\s*(?:общий\s+)?наружный\s+блок\s*(?:№\s*|нб\s*-?\s*)?(7|9|12|18|24|30|36|48|60)(?!\d|[.,]\d)/i.exec(row.name || '');
    return m ? Number(m[1]) : null;
  }
  function isBisGroup(group) {
    if (!group.id) return false;
    var email = (st.supplierDir && st.supplierDir[Number(group.id)]) || '';
    return Number(group.id) === 33 || /(^|[^а-яё])бис([^а-яё]|$)/i.test(group.name) || /breez/i.test(group.name + ' ' + email) || group.rows.some(outdoorBtu);
  }
  function bisPick(row) { return outdoorBtu(row) ? bisState().picks[row.id] || null : null; }
  function bisCodes(m) {
    return [['Компл.', m.nc_kit], ['ODU', m.nc_odu], ['IDU', m.nc_idu]].filter(function (x) { return x[1]; })
      .map(function (x) { return x[0] + ': ' + x[1]; }).join(' · ');
  }
  function bisLabel(list, key) { return (list.filter(function (x) { return x[0] === key; })[0] || ['', ''])[1]; }
  function bisFullName(m) {
    // v2.46.348: «Наружный блок N» — заказывается наружный блок: код ODU и его НС
    if (m.odu_code) return m.nc_odu && m.odu_code.indexOf(m.nc_odu) < 0 ? m.odu_code + ' (' + m.nc_odu + ')' : m.odu_code;
    if (m.nc_odu) return m.supplier_item_name + (m.supplier_item_name.indexOf(m.nc_odu) < 0 ? ' (' + m.nc_odu + ')' : '');
    var name = m.supplier_item_name;
    if (!/^(сплит|наружн|внутренн|кондиц)/i.test(name)) name = 'Сплит-система ' + name;
    return m.nc_kit && name.indexOf(m.nc_kit) < 0 ? name + ' (' + m.nc_kit + ')' : name;
  }
  // Поля строки для сервера. Для модели из прайса он сам берёт название и коды по id.
  function bisLine(row, line) {
    var m = bisPick(row);
    if (!m) return line;
    var bis = {};
    ['supplier_item_name', 'nc_kit', 'nc_odu', 'nc_idu', 'odu_code', 'idu_code', 'bis_price_item_id'].forEach(function (k) { if (m[k]) bis[k] = m[k]; });
    if (m.price != null) bis.unit_price = m.price;
    return Object.assign({}, line, { bis: bis });
  }
  function bisEstimate(picked) {
    var sum = 0, sets = 0, rest = [], unpriced = 0, bare = [];
    picked.forEach(function (p) {
      var qty = p.sources.reduce(function (n, s) { return n + s.buy; }, 0), m = bisPick(p.row);
      if (outdoorBtu(p.row)) sets += qty; else rest.push({ unit: p.row.unit, qty: qty });
      if (m && m.price != null) sum += qty * m.price;
      else if (m) unpriced += 1;
      if (outdoorBtu(p.row) && !m) bare.push(p.row.name);
    });
    return { sum: sum, sets: sets, rest: rest, unpriced: unpriced, bare: bare };
  }
  function bisBrandLabel(brand) {
    var b = String(brand || '');
    return BIS_BRAND_LABELS[b.toUpperCase()] || b.charAt(0).toUpperCase() + b.slice(1).toLowerCase();
  }
  function bisDate(value) {
    if (!value) return '';
    var d = new Date(String(value).replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(value) ? '' : 'Z'));
    return isNaN(d) ? '' : d.toLocaleDateString('ru-RU');
  }
  function bisBrandButtons(d) {
    var b = bisState(), counts = d.brand_counts || {}, brands = (d.brands || []).map(function (x) { return x.brand; });
    Object.keys(counts).forEach(function (x) { if (brands.indexOf(x) < 0) brands.push(x); });
    if (brands.length < 2 && !b.brand) return '';
    var total = Object.keys(counts).reduce(function (n, k) { return n + counts[k]; }, 0);
    var btn = function (key, label, n) {
      var on = (b.brand || '') === key;
      return '<button type="button" class="' + (on ? 'on' : '') + '" data-bis-brand="' + _esc(key) + '" aria-pressed="' + on + '"' + (n || on ? '' : ' disabled') + '>' + _esc(label) + ' <small>' + n + '</small></button>';
    };
    return '<div class="bis-brands" role="group" aria-label="Марка">' + btn('', 'Все', total) +
      brands.map(function (x) { return btn(x, bisBrandLabel(x), counts[x] || 0); }).join('') + '</div>';
  }
  function bisPickerResults(row) {
    var b = bisState(), d = b.data;
    if (b.error) return '<div class="bis-empty bad">' + _esc(b.error) + ' <button type="button" class="wtb-link" data-bis-retry>Повторить</button></div>';
    if (!d) return '<div class="bis-empty">Загружаем прайс…</div>';
    if (!d.price_total) return '<div class="bis-empty">Прайс ещё не загружен. Нажмите «Загрузить / обновить прайс БИС (.xlsx)» вверху карточки или введите модель вручную.</div>';
    var chosen = bisPick(row), date = bisDate(d.updated_at);
    var html = '<div class="bis-filters">' + bisBrandButtons(d) + '<div class="bis-chips" role="group" aria-label="Тип внутреннего блока">' + BIS_FORMS.map(function (f) {
      var n = (d.unit_forms || {})[f[0]] || 0;
      return '<button type="button" class="' + (b.form === f[0] ? 'on' : '') + '" data-bis-form="' + f[0] + '" aria-pressed="' + (b.form === f[0]) + '"' + (n ? '' : ' disabled') + '>' + f[1] + '</button>';
    }).join('') + '</div><span class="bis-only-onoff">Только On/Off</span></div>';
    if (!d.items.length) return html + '<div class="bis-empty">Подходящих моделей нет. Измените поиск, марку или введите модель вручную.</div>';
    html += '<div class="bis-list"><table class="bis-table"><thead><tr><th class="bis-brand-col">Марка</th><th>Модель и 3 НС-кода (комплект / ODU / IDU)</th><th>Тип блока</th><th>Мощность</th><th>Наличие</th><th class="r">Цена компл.</th><th class="r">Выбор</th></tr></thead><tbody>' +
      d.items.map(function (m) {
        var on = !!chosen && chosen.bis_price_item_id === m.id;
        var stock = m.in_stock === 1 ? '<span class="bis-stock ok">' + _esc(m.stock_note || 'В наличии') + '</span>'
          : m.in_stock === 0 ? '<span class="bis-stock wait">' + _esc(m.stock_note || 'Под заказ') + '</span>'
          : '<span class="bis-stock" title="В прайсе БИС нет остатков">Уточнить</span>';
        return '<tr class="' + (on ? 'on' : '') + '"><td class="bis-brand-col" data-label="Марка"><span class="bis-brand-tag">' + _esc(m.brand) + '</span></td>' +
          '<td data-label="Модель"><b>' + _esc(m.model.toLowerCase().indexOf(m.brand.toLowerCase()) === 0 ? m.model : m.brand + ' ' + m.model) + '</b><small>' + _esc(bisCodes(m)) + '</small></td>' +
          '<td data-label="Тип блока">' + _esc(bisLabel(BIS_FORMS, m.unit_form)) + (m.category === 'semiprom_onoff' ? '<small>полупром On/Off</small>' : '') + '</td><td data-label="Мощность">' + (m.power_kw ? Number(m.power_kw).toLocaleString('ru-RU', { minimumFractionDigits: 2 }) + '&nbsp;кВт' : '—') + '</td>' +
          '<td data-label="Наличие">' + stock + '</td><td class="r" data-label="Цена компл."><b>' + (m.price != null ? rub(m.price) : '—') + '</b></td>' +
          '<td class="r"><button type="button" class="btn btn-small ' + (on ? 'btn-primary' : 'btn-secondary') + '" data-bis-choose="' + Number(m.id) + '" aria-pressed="' + on + '">' + (on ? '✓ Выбрано' : 'Выбрать') + '</button></td></tr>';
      }).join('') + '</tbody></table></div>';
    return html + '<div class="bis-meta">Показано: ' + d.items.length + (d.count > d.items.length ? ' из ' + d.count : '') + ' · On/Off в прайсе ' + d.price_total + (date ? ' · обновлён ' + date : '') + '</div>';

  }
  function bisPicker(row) {
    var b = bisState(), btu = outdoorBtu(row);
    var html = '<div class="bis-panel" data-bis-panel="' + _esc(row.id) + '"><div class="bis-head"><b>Окно выбора из прайса БИС для «' + _esc(row.name) + '» (авто-фильтр: ' + btu + ' BTU · On/Off всех марок, сначала дешевле)</b>' +
      '<input type="search" class="wtb-search" aria-label="Поиск по прайсу БИС" placeholder="Поиск: Xigma, Mitsudai, Royal, НС-код..." value="' + _esc(b.q) + '" data-bis-q></div>' +
      '<div data-bis-results>' + bisPickerResults(row) + '</div>';
    if (!b.manual) html += '<button type="button" class="wtb-link bis-manual-open" data-bis-manual>Ввести вручную</button>';
    else html += '<div class="bis-manual"><b>Модель вручную</b><div class="bis-fields">' + BIS_MANUAL.map(function (f) {
      return '<label>' + f[1] + '<input type="text" data-bis-f="' + f[0] + '" placeholder="' + f[2] + '" value="' + _esc(b.manual[f[0]] || '') + '"' + (f[0] === 'price' ? ' inputmode="decimal"' : '') + '></label>';
    }).join('') + '</div><div class="bis-manual-f"><span class="bis-error" role="alert" data-bis-error></span><button type="button" class="btn btn-secondary btn-small" data-bis-manual>Отмена</button><button type="button" class="btn btn-primary btn-small" data-bis-manual-save>Сохранить модель</button></div></div>';
    return html + '</div>';
  }
  function bisRow(row) {
    var btu = outdoorBtu(row), b = bisState(), m = bisPick(row), open = btu && b.open === row.id;
    var picked = pickedSources(row).length, all = picked === row.sources.length && picked > 0;
    var tags = sourceTags(row.sources, row.bundle && row.unit).map(function (t) {
      return '<span class="wsp-tag" title="Договор ' + _esc(contractFull(t.row.contract_number)) + ' · ' + _esc(productName(t.row)) + '">' + _esc(t.label) + ' — <b>' + _esc(t.qty).replace(/ /g, '&nbsp;') + '</b></span>';
    }).join('');
    var drafts = {};
    row.sources.forEach(function (s) { (s.line.drafts || []).forEach(function (d) { drafts[d.order_id || d.order_label] = d; }); });
    var chips = draftChips(Object.keys(drafts).map(function (k) { return drafts[k]; }));
    var kind = m && [bisLabel(BIS_FORMS, m.unit_form), bisLabel(BIS_CATS, m.category)].filter(Boolean).join(' · ');
    var model = !btu ? '<div class="wsp-from"><div>' + tags + '</div></div>'
      : m ? '<b>' + _esc(m.supplier_item_name) + '</b>' + (kind ? ' <span class="wsp-muted">(' + _esc(kind) + ')</span>' : '') + '<small>' + _esc(bisCodes(m) || 'НС-коды не указаны') + '</small>' +
        '<button type="button" class="wtb-link bis-clear" data-bis-clear="' + _esc(row.id) + '">Сбросить модель</button>'
      : '<span class="wsp-muted">Модель не выбрана</span>';
    return '<tr class="' + (picked ? 'on' : '') + (open ? ' bis-opened' : '') + '"><td class="wsp-check"><input type="checkbox" aria-label="Выбрать ' + _esc(row.name) + '" data-wsp-row="' + _esc(row.id) + '"' +
      (all ? ' checked' : '') + (picked && !all ? ' data-part="1"' : '') + (row.locked ? ' disabled' : '') + '></td>' +
      '<td class="wsp-name" data-label="Комплектующее"><b>' + _esc(row.name) + '</b>' + (row.sku ? '<small>Арт.: ' + _esc(row.sku) + '</small>' : '') +
        (row.bundle ? '<small>Заказывается целиком · ' + positionText(row.sources.length) + ' в составе</small>' : '') + (btu ? '<div class="wsp-from"><div>' + tags + '</div></div>' : '') + chips + supLinkCell(row) + '</td>' +
      '<td class="wsp-buy" data-label="Купить"><b>' + fmt(row.buy) + '&nbsp;' + unit(row.unit) + '</b><small>Нужно: ' + fmt(row.need) + '</small><small>Склад: ' + fmt(row.stock) + ' · В пути: ' + fmt(row.transit) + '</small></td>' +
      '<td class="bis-model" data-label="' + (btu ? 'Модель' : 'Куда идёт') + '">' + model + '</td>' +
      '<td class="bis-act">' + (btu ? '<button type="button" class="btn btn-small ' + (open ? 'btn-primary' : 'btn-secondary') + '" data-bis-open="' + _esc(row.id) + '" aria-expanded="' + !!open + '">' + (open ? '▲ Закрыть прайс' : 'Выбрать из прайса') + '</button>'
        : '<span class="wsp-muted">' + (row.sku ? 'Фикс. артикул' : '') + '</span>') + '</td>' +
      '<td class="bis-sum r" data-label="Ориентир">' + (m && m.price != null ? '<b>' + rub(row.buy * m.price) + '</b><small>' + fmt(row.buy) + ' × ' + rub(m.price) + '</small>' : '<span class="wsp-muted">—</span>') + '</td></tr>' +
      (open ? '<tr class="bis-panel-row"><td colspan="6">' + bisPicker(row) + '</td></tr>' : '');
  }
  function bisTable(group) {
    var free = group.rows.filter(function (r) { return !r.locked; });
    var total = free.reduce(function (n, r) { return n + r.sources.length; }, 0), on = free.reduce(function (n, r) { return n + pickedSources(r).length; }, 0);
    var units = group.rows.filter(outdoorBtu).sort(function (a, b) { return outdoorBtu(a) - outdoorBtu(b); }), rest = group.rows.filter(function (r) { return !outdoorBtu(r); });
    var part = function (title, rows) { return rows.length ? '<tr class="bis-part"><td colspan="6">' + title + '</td></tr>' + rows.map(bisRow).join('') : ''; };
    return '<div class="wsp-scroll"><table class="wsp-table bis-main"><thead><tr><th class="wsp-check"><input type="checkbox" aria-label="Выбрать всё: ' + _esc(group.name) + '" title="Выбрать всё" data-wsp-all="' + group.key + '"' +
      (total && on === total ? ' checked' : '') + (on && on < total ? ' data-part="1"' : '') + (total ? '' : ' disabled') + '></th><th>Комплектующее</th><th>Купить</th><th>Модель / куда идёт</th><th></th><th class="r">Ориентир</th></tr></thead><tbody>' +
      part((rest.length ? '1. ' : '') + 'Наружные блоки / сплит-системы (в составе — общие, при заказе выбирается модель из прайса БИС)', units) +
      part((units.length ? '2. Вентиляция и прочее (в том же сводном заказе)' : 'Вентиляция и прочее'), rest) + '</tbody></table></div>';
  }
  function bisUploadHtml(group) {
    var b = bisState(), busy = b.uploading === group.key, brands = b.brands[group.key];
    var badges = Array.isArray(brands) && brands.length ? '<span class="bis-brand-badges" aria-label="Загруженные прайсы по маркам">' + brands.map(function (x) {
      var date = bisDate(x.uploaded_at);
      return '<span class="bis-brand-badge" title="' + _esc(x.brand) + ': доступно моделей On/Off — ' + (x.on_off || 0) + (date ? ', прайс загружен ' + date : '') + '">' +
        _esc(x.brand) + ' · ' + (x.on_off || 0) + ' мод.' + (date ? ' (' + date + ')' : '') + '</span>';
    }).join('') + '</span>' : '';
    return '<button type="button" class="btn btn-secondary btn-small" data-bis-upload="' + group.key + '"' + (busy ? ' disabled' : '') + '>' + (busy ? 'Загружаем прайс…' : 'Загрузить / обновить прайс БИС (.xlsx)') + '</button>' +
      badges + '<input type="file" accept=".xlsx" multiple hidden data-bis-file="' + group.key + '" aria-label="Файлы прайса БИС (можно выбрать несколько)">';
  }
  async function bisLoadBrands(group, force) {
    var b = bisState();
    if (!group || (!force && b.brands[group.key] !== undefined)) return;
    b.brands[group.key] = b.brands[group.key] || null;
    var seq = b.brandsSeq[group.key] = (b.brandsSeq[group.key] || 0) + 1;
    try {
      var data = await apiGet('/api/supply/bis-price?' + new URLSearchParams({ supplier_id: Number(group.id) }));
      if (seq !== b.brandsSeq[group.key]) return;
      b.brands[group.key] = (data && data.brands) || [];
    } catch (e) {
      if (seq !== b.brandsSeq[group.key]) return;
      b.brands[group.key] = [];
    }
    renderKeepScroll();
  }

  function bisFootText(group, picked) {
    var e = bisEstimate(picked), n = picked.length, inside = [];
    if (e.sets) inside.push(fmt(e.sets) + ' сплит-систем');
    if (e.rest.length) inside.push(sumByUnit(e.rest) + ' вентиляции и прочего');
    return 'Отмечено позиций: <b>' + n + '</b> из ' + group.rows.length + (inside.length ? ' <span class="wsp-foot-note">(' + _esc(inside.join(' + ')) + ')</span>' : '') +
      (e.sum ? ' · Ориентир по прайсу: <b class="bis-total">' + rub(e.sum) + '</b>' : '') +
      (n && e.bare.length ? '<small class="bis-warn">Модель не выбрана: ' + _esc(e.bare.join(', ')) + '</small>' : '');
  }
  function bisOpenRow() {
    var id = bisState().open, group = id && supGroup(id.split('|')[0]);
    return group ? group.rows.filter(function (r) { return r.id === id; })[0] || null : null;
  }
  function bisDraw() {
    var row = bisOpenRow(), box = st.container && st.container.querySelector('[data-bis-results]');
    if (row && box) box.innerHTML = bisPickerResults(row);
  }
  // keep: пользователь сам нажал вкладку — не уводим его на другую
  async function bisLoad(keep) {
    var b = bisState(), row = bisOpenRow(), seq = ++b.seq;
    if (!row) return;
    var url = '/api/supply/bis-price?' + new URLSearchParams({ supplier_id: Number(row.id.slice(1).split('|')[0]), btu: outdoorBtu(row), brand: b.brand || '', unit_form: b.form, q: b.q.trim() });
    var data = null, error = '';
    try { data = await apiGet(url); } catch (e) { error = 'Прайс не открылся: ' + ((e && e.message) || 'нет связи') + '.'; }
    if (seq !== b.seq) return;
    if (data && !data.items.length && data.price_total && b.form && !keep) {
      b.form = ''; return bisLoad(true);          // в этом типе блока пусто — показываем все On/Off
    }
    if (data && Array.isArray(data.brands)) b.brands['s' + Number(row.id.slice(1).split('|')[0])] = data.brands;
    b.data = data; b.error = error;
    bisDraw();
  }
  function bisSetPick(row, model) {
    var b = bisState();
    b.picks[row.id] = model; b.open = ''; b.manual = null;
    supSelect([row], true);            // выбранная модель сразу попадает в заказ
  }
  function handleBisClick(e) {
    var el = e.target.closest('[data-bis-open],[data-bis-clear],[data-bis-brand],[data-bis-form],[data-bis-choose],[data-bis-manual],[data-bis-manual-save],[data-bis-retry],[data-bis-upload]');
    if (!el) return !!e.target.closest('[data-bis-panel],[data-bis-file]');
    var b = bisState(), row = bisOpenRow();
    if (el.hasAttribute('data-bis-upload')) { st.container.querySelector('[data-bis-file="' + el.getAttribute('data-bis-upload') + '"]').click(); return true; }
    if (el.hasAttribute('data-bis-open')) {
      var id = el.getAttribute('data-bis-open'), opening = b.open !== id;
      b.open = opening ? id : ''; b.q = ''; b.manual = null; b.data = null; b.error = '';
      if (opening) { var was = b.picks[id] || {}; b.brand = ''; b.form = was.unit_form || 'wall'; }
      renderKeepScroll();
      if (opening) bisLoad();
    } else if (el.hasAttribute('data-bis-clear')) { delete b.picks[el.getAttribute('data-bis-clear')]; renderKeepScroll(); }
    else if (el.hasAttribute('data-bis-brand')) { b.brand = el.getAttribute('data-bis-brand') || ''; bisDraw(); bisLoad(true); }
    else if (el.hasAttribute('data-bis-form')) { b.form = el.getAttribute('data-bis-form'); bisDraw(); bisLoad(true); }
    else if (el.hasAttribute('data-bis-retry')) { b.error = ''; b.data = null; bisDraw(); bisLoad(true); }
    else if (el.hasAttribute('data-bis-manual')) { b.manual = b.manual ? null : {}; renderKeepScroll(); }
    else if (row && el.hasAttribute('data-bis-choose')) {
      var item = ((b.data || {}).items || []).filter(function (m) { return m.id === Number(el.getAttribute('data-bis-choose')); })[0];
      if (item) bisSetPick(row, { bis_price_item_id: item.id, supplier_item_name: item.model.toLowerCase().indexOf(item.brand.toLowerCase()) === 0 ? item.model : item.brand + ' ' + item.model,
        nc_kit: item.nc_kit, nc_odu: item.nc_odu, nc_idu: item.nc_idu, odu_code: item.odu_code, idu_code: item.idu_code, price: item.price, category: item.category, unit_form: item.unit_form });
    } else if (row && el.hasAttribute('data-bis-manual-save')) {
      var f = b.manual || {}, model = { supplier_item_name: String(f.supplier_item_name || '').trim(), price: null }, error = '';
      if (!model.supplier_item_name) error = 'Укажите модель';
      ['nc_kit', 'nc_odu', 'nc_idu'].forEach(function (k) {
        var raw = String(f[k] || '').trim(), code = /^(?:[HН][CС])?[\s-]*(\d{6,8})$/i.exec(raw);
        if (raw && !code) error = error || 'НС-код должен выглядеть как НС-1496870';
        model[k] = code ? 'НС-' + code[1] : null;
      });
      var price = String(f.price || '').replace(/[\s\u00a0₽]/g, '').replace(',', '.');
      if (price && !(Number(price) >= 0)) error = error || 'Цена должна быть числом';
      else if (price) model.price = Number(price);
      if (error) st.container.querySelector('[data-bis-error]').textContent = error;
      else bisSetPick(row, model);
    }
    return true;
  }
  async function bisUpload(key, files) {
    var b = bisState(), group = supGroup(key);
    if (!group || !files.length || b.uploading) return;
    b.uploading = key; b.note[key] = ''; renderKeepScroll();
    var data = null, error = '';
    var form = new FormData();
    form.append('supplier_id', String(group.id));
    // один файл — поле file (как раньше), несколько — files: сервер обновляет каждую марку отдельно
    files.forEach(function (f) { form.append(files.length > 1 ? 'files' : 'file', f, f.name); });
    try {
      var token = (typeof TOKEN_KEY !== 'undefined' && localStorage.getItem(TOKEN_KEY)) || '';
      var resp = await fetch((typeof API_BASE !== 'undefined' ? API_BASE : '') + '/api/supply/bis-price/upload', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: form });
      data = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !data.ok) throw new Error(data.message || 'ошибка сервера ' + resp.status);
    } catch (e) { error = (e && e.message) || 'не загружен'; }
    b.uploading = '';
    if (data && data.ok) {
      if (Array.isArray(data.brand_summary)) b.brands[key] = data.brand_summary;
      var parts = (data.files && data.files.length ? data.files : [data]).map(function (f) {
        return (f.brand || Object.keys(f.brands || {}).join(', ')) + ' — ' + (f.on_off != null ? f.on_off : (Number(f.imported) || 0) + (Number(f.updated) || 0)) + ' мод. On/Off';
      });
      var bad = (data.errors || []).map(function (x) { return x.file + ': ' + x.message; });
      b.note[key] = 'Прайс обновлён: ' + parts.join('; ') + (bad.length ? '. Не загружено — ' + bad.join('; ') : '');
      if (typeof showToast === 'function') showToast(b.note[key], bad.length ? 'error' : 'success');
    } else if (typeof showToast === 'function') showToast('Не загружено — ' + files.map(function (f) { return f.name; }).join(', ') + ': ' + error, 'error');
    renderKeepScroll();
    if (!(data && Array.isArray(data.brand_summary))) bisLoadBrands(group, true);
    if (b.open) bisLoad();
  }

  function bindBis(root) {
    var timer;
    root.addEventListener('input', function (e) {
      var b = bisState(), field = e.target.getAttribute('data-bis-f');
      if (field) { (b.manual || (b.manual = {}))[field] = e.target.value; return; }
      if (!e.target.hasAttribute('data-bis-q')) return;
      b.q = e.target.value || '';
      clearTimeout(timer); timer = setTimeout(function () { bisLoad(); }, 250);
    });
    root.addEventListener('change', function (e) {
      var key = e.target.getAttribute('data-bis-file');
      if (key) { var files = Array.from(e.target.files || []); e.target.value = ''; bisUpload(key, files); }
    });
  }
  function ensureSupplierDir() {
    if (st.supplierDir || st.supplierDirLoading || st.supplierDirFailed) return;
    st.supplierDirLoading = true;
    Promise.resolve().then(function () {
      if (typeof apiGet === 'function') return apiGet('/api/suppliers');
      var token = (typeof TOKEN_KEY !== 'undefined' && localStorage.getItem(TOKEN_KEY)) || localStorage.getItem('token') || '';
      var base = (typeof API_BASE !== 'undefined' ? API_BASE : '');
      return fetch(base + '/api/suppliers', { headers: { Authorization: 'Bearer ' + token } }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
    }).then(function (data) {
      var map = {};
      ((data && (data.suppliers || data.items)) || []).forEach(function (x) { if (x && x.id != null) map[Number(x.id)] = String(x.email || '').trim(); });
      st.supplierDir = map;
    }).catch(function () { st.supplierDirFailed = true; }).then(function () {
      st.supplierDirLoading = false;
      if (st.view === 'suppliers' && st.container && st.container.querySelector('.wsp-root')) renderKeepScroll();
    });
  }
  function supplierEmailHtml(group) {
    if (!group.id || !st.supplierDir) return '';
    var email = st.supplierDir[Number(group.id)] || '';
    return email
      ? '<span class="wsp-mail" title="' + _esc(email) + '">' + _esc(email) + '</span>'
      : '<span class="wsp-mail none" title="У поставщика не указан email — запрос счёта письмом отправить не получится">Нет email</span>';
  }
  function groupContracts(group) {
    var seen = {}, out = [];
    group.rows.forEach(function (r) { r.sources.forEach(function (s) {
      var label = s.contract || contractFull(s.row.contract_number);
      if (!seen[label]) { seen[label] = 1; out.push(label); }
    }); });
    return out;
  }
  function contractChips(group) {
    var list = groupContracts(group);
    return '<span class="wsp-contracts">' + list.map(function (c) { return '<span class="wsp-contract" title="Договор ' + _esc(c) + '">' + _esc(c) + '</span>'; }).join('') + '</span>';
  }
  function buySummary(group) {
    return '<span class="wsp-buytotal"><b>' + group.rows.length + ' поз.</b><span class="wsp-buyqty"> · ' + _esc(sumByUnit(group.rows.map(function (r) { return { unit: r.unit, qty: r.buy }; }))) + '</span></span>';
  }

  // ===== v2.46.347: «УТМ · корпуса целыми комплектами» =====
  function isUtmGroup(group) {
    if (!group || !group.id) return false;
    var n = String(group.name || '').toLowerCase().replace(/ё/g, 'е');
    return /(^|[^а-яa-z0-9])утм($|[^а-яa-z0-9])/.test(n);
  }
  function utmSteelClass(steel) {
    var s = String(steel || '').toLowerCase();
    if (s.indexOf('aisi') >= 0 || s.indexOf('нерж') >= 0) return 'aisi';
    if (s.indexOf('оцинк') >= 0) return 'galv';
    return 'black';
  }
  function utmKitsAll() {
    return (st.tree && Array.isArray(st.tree.utm_kits)) ? st.tree.utm_kits : [];
  }
  function utmKitsFiltered(contractId, query) {
    var q = String(query || '').trim().toLowerCase();
    return utmKitsAll().filter(function (k) {
      if (contractId && Number(k.contract_id) !== Number(contractId)) return false;
      if (!q) return true;
      var hay = [k.designation, k.name, k.product_name, k.steel, k.destination_label, k.contract_number].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function utmPlural(n, one, two, five) {
    var x = Math.abs(Number(n) || 0), m10 = x % 10, m100 = x % 100;
    if (m10 === 1 && m100 !== 11) return x + ' ' + one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return x + ' ' + two;
    return x + ' ' + five;
  }
  function utmKitCountText(n) {
    return utmPlural(n, 'комплект', 'комплекта', 'комплектов');
  }
  function utmKitPieces(kit) {
    return st.utm.mode === 'missing'
      ? Number(kit.missing_only_pieces != null ? kit.missing_only_pieces : kit.full_kit_pieces) || 0
      : Number(kit.full_kit_pieces) || 0;
  }
  function utmPickedKits(kits) {
    return (kits || []).filter(function (k) { return !!st.utm.sel[k.kit_key]; });
  }
  function utmUniqueSteels(kits) {
    var seen = {}, list = [];
    (kits || []).forEach(function (k) {
      var s = String(k.steel || 'Черная сталь').trim() || 'Черная сталь';
      var key = s.toLowerCase();
      if (!seen[key]) { seen[key] = 1; list.push(s); }
    });
    return list;
  }
  function utmKitTitle(k) {
    // v2.46.357: название со сборочного чертежа или корпуса (mfg), не из позиции договора.
    var des = String(k.designation || '').trim();
    var nm = String(k.display_name || k.name || '').trim();
    if (des && nm) {
      var rest = nm;
      var lead = /^(?:AG|АГ|AГ|АG)-\d+(?:[.\-][A-Za-zА-Яа-яЁё0-9]+)*/i;
      while (rest) {
        if (rest.toLowerCase().indexOf(des.toLowerCase()) === 0 &&
            (rest.length === des.length || /[\s,:;]/.test(rest.charAt(des.length)))) {
          rest = rest.slice(des.length);
        } else {
          var m = rest.match(lead);
          if (!m) break;
          var after = rest.slice(m[0].length);
          if (after && !/^[\s,:;]/.test(after)) break;
          rest = after;
        }
        rest = rest.replace(/^[\s,:;—–-]+/, '');
      }
      return rest ? des + ' ' + rest : des;
    }
    return nm || des || ('Корпус ' + des);
  }
  function utmDestinationsHtml(k) {
    var dests = Array.isArray(k.destinations) ? k.destinations : [];
    if (!dests.length) return utmDestChipHtml(k);
    return dests.map(function (d) {
      var stock = d.destination_type === 'stock' || !d.contract_id;
      var lbl = stock ? 'Склад' : (d.destination_label || d.contract_number || 'Договор');
      var qty = d.kits_count || (dests.length === 1 ? k.kits_count : 0) || 1;
      return '<span class="utm-dest-chip' + (stock ? ' stock' : '') + '">' + _esc(lbl + ' — ' + fmt(qty)) + '</span>';
    }).join(' ');
  }
  function utmDestChipHtml(k) {
    var isStock = (k.destination_type === 'stock') || (!k.contract_id && String(k.destination_label || '').toLowerCase() === 'склад');
    if (isStock) return '<span class="utm-dest-chip stock">Склад</span>';
    var lbl = k.destination_label || k.contract_number || 'Договор';
    return '<span class="utm-dest-chip">' + _esc(lbl + ' — ' + fmt(k.kits_count || 1)) + '</span>';
  }
  function buildUtmOrderPayload(kits) {
    var mode = st.utm.mode === 'missing' ? 'missing' : 'full';
    // v2.46.357: строка корпуса с несколькими назначениями уходит в заказ отдельным
    // комплектом на каждый договор/склад, чтобы строки сохранили wtb:ci и dest_contract.
    var expanded = [];
    (kits || []).forEach(function (k) {
      var dests = Array.isArray(k.destinations) ? k.destinations : [];
      if (dests.length < 2) { expanded.push(k); return; }
      dests.forEach(function (d) {
        expanded.push(Object.assign({}, k, {
          parts: d.parts || [],
          kits_count: d.kits_count,
          destination_type: d.destination_type,
          contract_id: d.contract_id,
          contract_number: d.contract_number,
          destination_label: d.destination_label,
          contract_item_ids: d.contract_item_ids || [],
          primary_contract_item_id: d.primary_contract_item_id || null
        }));
      });
    });
    return expanded.map(function (k) {
      var positions = (k.parts || []).map(function (p) {
        var qty = mode === 'missing' ? Number(p.missing_qty || 0) : Number(p.full_kit_qty || 0);
        return {
          part_id: p.part_id,
          component_id: p.component_id,
          designation: p.designation || '',
          name: p.name || '',
          qty: qty,
          qty_per_kit: Number(p.qty_per_kit || 1),
          thickness_mm: p.thickness_mm,
          material: k.steel || ''
        };
      }).filter(function (p) { return p.part_id && p.qty > 0; });
      return {
        kit_key: k.kit_key,
        item_id: Number(k.mfg_item_id),
        designation: k.designation || '',
        name: k.name || '',
        product_name: k.product_name || '',
        kits_count: Number(k.kits_count || 1),
        material: k.steel || 'Черная сталь',
        destination_type: k.destination_type || (k.contract_id ? 'contract' : 'stock'),
        contract_id: k.contract_id || null,
        contract_item_id: k.primary_contract_item_id || ((k.contract_item_ids || [])[0] || null),
        destination_label: k.destination_label || 'Склад',
        dxf_count: Number(k.dxf_count || 0),
        pdf_count: Number(k.pdf_count || 0),
        mode: mode,
        positions: positions
      };
    });
  }
  function utmPartsSubtable(kit) {
    var mode = st.utm.mode === 'missing' ? 'missing' : 'full';
    var parts = kit.parts || [];
    var partsCount = Number(kit.parts_count || parts.length);
    var fullPcs = Number(kit.full_kit_pieces || 0);
    var missPcs = Number(kit.missing_only_pieces != null ? kit.missing_only_pieces : fullPcs);
    var inStockCount = parts.filter(function (p) {
      return Number(p.missing_qty || 0) <= 0 && Number(p.need_qty || 0) > 0;
    }).length;
    var rows = parts.map(function (p) {
      var needQty = Number(p.need_qty || 0);
      var stockQty = Number(p.stock_qty || 0);
      var transitQty = Number(p.in_transit_qty || 0);
      var missQty = Number(p.missing_qty != null ? p.missing_qty : Math.max(0, needQty - stockQty));
      var okStock = missQty <= 0 && needQty > 0;
      var thick = (p.thickness_mm != null && p.thickness_mm !== '' && !isNaN(Number(p.thickness_mm))) ? Number(p.thickness_mm).toFixed(1).replace('.', ',') : '—';
      var op = p.operation || p.bend_type || '';
      return '<div class="utm-pt r">' +
        '<span class="utm-pt-desig">' + _esc(p.designation || '—') + '</span>' +
        '<span class="utm-pt-name">' + _esc(p.name || '') + (op ? ' <span class="utm-pt-op">' + _esc(op) + '</span>' : '') + '</span>' +
        '<span class="n">' + _esc(thick) + '</span>' +
        '<span class="n">' + fmt(p.qty_per_kit || 1) + '</span>' +
        '<span class="n">' + fmt(needQty) + '</span>' +
        '<span class="n">' + (stockQty > 0 ? fmt(stockQty) : '—') + '</span>' +
        '<span class="n">' + (transitQty > 0 ? fmt(transitQty) : '—') + '</span>' +
        '<span class="utm-pt-st"><span class="utm-st ' + (okStock ? 'ok' : 'buy') + '">' + (okStock ? 'есть на складе' : 'докупить') + '</span></span>' +
      '</div>';
    }).join('');
    var footLeft = 'На складе <b>' + fmt(inStockCount) + ' из ' + fmt(partsCount) + '</b> деталей' +
      (missPcs > 0 ? ' · докупить <b>' + fmt(missPcs) + '&nbsp;шт.</b>' : ' · всё есть на складе');
    var footRight = 'DXF ' + fmt(kit.dxf_count || 0) + ' · PDF ' + fmt(kit.pdf_count || 0) + ' · ведомость XLS';
    return '<div class="utm-parts" data-utm-parts="' + _esc(kit.kit_key) + '">' +
      '<div class="utm-phead">' +
        '<span><b>Состав комплекта</b> · ' + _esc(utmPlural(partsCount, 'деталь', 'детали', 'деталей')) + ' · целый комплект ' + fmt(fullPcs) + '&nbsp;шт. на ' + fmt(kit.kits_count || 1) + '&nbsp;компл.</span>' +
        '<span class="utm-phead-sp"></span>' +
        '<span class="utm-phead-lbl">Заказывать:</span>' +
        '<div class="utm-seg" role="group" aria-label="Режим заказа">' +
          '<button type="button" class="utm-seg-btn' + (mode !== 'missing' ? ' on' : '') + '" data-utm-mode="full">Целый комплект · ' + fmt(fullPcs) + '&nbsp;шт.</button>' +
          '<button type="button" class="utm-seg-btn' + (mode === 'missing' ? ' on' : '') + '" data-utm-mode="missing">Только недостающее · ' + fmt(missPcs) + '&nbsp;шт.</button>' +
        '</div>' +
      '</div>' +
      '<div class="utm-pt h">' +
        '<span>Обозначение</span><span>Деталь</span><span class="n">Лист</span><span class="n">В компл.</span><span class="n">Нужно</span><span class="n">Склад</span><span class="n">В пути</span><span>Статус</span>' +
      '</div>' +
      rows +
      '<div class="utm-pfoot"><span>' + footLeft + '</span><span>' + _esc(footRight) + '</span></div>' +
    '</div>';
  }
  function utmBulkBarHtml(kits) {
    var picked = utmPickedKits(kits);
    if (!picked.length) return '';
    var totalKits = picked.reduce(function (n, k) { return n + Number(k.kits_count || 0); }, 0);
    var steels = utmUniqueSteels(picked);
    var mixed = steels.length > 1;
    var singleSteel = steels[0] || 'Черная сталь';
    var hint = mixed
      ? 'Выбраны разные стали (<b>' + _esc(steels.join(', ')) + '</b>): в УТМ разные стали не смешиваются — оставьте одну марку стали.'
      : 'Одна сталь — <b>' + _esc(singleSteel) + '</b>: один сводный заказ в УТМ, а не отдельный заказ на каждый корпус.';
    var btnLabel = mixed
      ? 'Оформить выбранные (' + picked.length + ')'
      : 'Оформить выбранные (' + fmt(totalKits) + ' компл. · ' + singleSteel + ')';
    return '<div class="utm-bulkbar' + (mixed ? ' warn' : '') + '" data-utm-bulkbar="1">' +
      '<div class="utm-bulk-cnt">Выбрано ' + _esc(utmPlural(picked.length, 'корпус', 'корпуса', 'корпусов')) + ' · ' + fmt(totalKits) + '&nbsp;компл.</div>' +
      '<div class="utm-bulk-hint">' + hint + '</div>' +
      '<div class="utm-bulk-sp"></div>' +
      '<button type="button" class="utm-btn link" data-utm-clear-sel="1">Снять выбор</button>' +
      '<button type="button" class="utm-btn primary" data-utm-order-selected="1"' + (mixed ? ' disabled title="В сводном заказе УТМ должна быть одна марка стали"' : '') + '>' + _esc(btnLabel) + '</button>' +
    '</div>';
  }
  function utmTable(group, kits) {
    var picked = utmPickedKits(kits), allOn = kits.length > 0 && picked.length === kits.length, partOn = picked.length > 0 && picked.length < kits.length;
    var looseRows = (group && group.rows ? group.rows : []).filter(function (r) { return !r.bundle; });
    var contracts = [];
    kits.forEach(function (k) {
      var cn = k.contract_number || (k.destination_type === 'stock' ? 'Склад' : '');
      if (cn && contracts.indexOf(cn) < 0) contracts.push(cn);
    });
    var html = '<div class="utm-block">';
    html += '<div class="utm-bhead">' +
      '<div class="utm-bhead-main">' +
        '<div class="utm-bhead-row">' +
          '<b class="utm-bhead-title">УТМ · корпуса целыми комплектами</b>' +
          '<span class="utm-pill blue">' + _esc(utmKitCountText(kits.length)) + '</span>' +
        '</div>' +
        '<div class="utm-bhead-sub">Одна строка на корпус и марку стали, договоры — в колонке «Куда и сколько» — разные стали не смешиваются</div>' +
      '</div>' +
      '<div class="utm-bhead-right">' +
        '<span class="utm-sup-chip">Поставщик: <b>УТМ</b></span>' +
        (contracts.length === 1 ? '<span class="utm-sup-chip">' + _esc(contracts[0]) + '</span>' : '') +
      '</div>' +
    '</div>';
    html += utmBulkBarHtml(kits);
    html += '<div class="utm-thead utm-grid">' +
      '<label class="utm-cb-wrap"><input type="checkbox" aria-label="Выбрать все комплекты УТМ" data-utm-all="1"' + (allOn ? ' checked' : '') + (partOn ? ' data-part="1"' : '') + '></label>' +
      '<span>Корпус</span>' +
      '<span>Куда и сколько</span>' +
      '<span>Файлы</span>' +
      '<span class="r">Состав / заказ</span>' +
    '</div>';
    html += '<div class="utm-rows">';
    html += kits.map(function (k) {
      var on = !!st.utm.sel[k.kit_key], exp = !!st.utm.open[k.kit_key];
      var pcs = utmKitPieces(k);
      var title = utmKitTitle(k);
      var partsCount = Number(k.parts_count || (k.parts || []).length || 0);
      var rowHtml = '<div class="utm-row utm-grid' + (on ? ' sel' : '') + (exp ? ' open' : '') + '" data-utm-kit-row="' + _esc(k.kit_key) + '">' +
        '<label class="utm-cb-wrap"><input type="checkbox" aria-label="Выбрать ' + _esc(title) + '" data-utm-kit="' + _esc(k.kit_key) + '"' + (on ? ' checked' : '') + '></label>' +
        '<div class="utm-col-kit">' +
          '<div class="utm-name" title="' + _esc(title) + '">' + _esc(title) + '</div>' +
          '<div class="utm-meta">' +
            (k.designation ? '<span class="utm-code">' + _esc(k.designation) + '</span>' : '') +
            '<span class="utm-steel ' + utmSteelClass(k.steel) + '">' + _esc(k.steel || 'Черная сталь') + '</span>' +
            (k.has_partial_stock ? '<span class="utm-stock-chip"><i></i>Есть на складе</span>' : '') +
          '</div>' +
        '</div>' +
        '<div class="utm-col-dest">' +
          '<div class="utm-qty">' + fmt(k.kits_count || 1) + '&nbsp;компл. <span class="d">· ' + fmt(pcs) + '&nbsp;дет.</span></div>' +
          '<div class="utm-dest">' + utmDestinationsHtml(k) + '</div>' +
        '</div>' +
        '<div class="utm-files">' +
          '<span class="utm-f ' + (k.dxf_count ? 'dxf' : 'miss') + '">DXF ' + (k.dxf_count ? '✓' : '—') + '</span>' +
          '<span class="utm-f ' + (k.pdf_count ? 'pdf' : 'miss') + '">PDF ' + (k.pdf_count ? '✓' : '—') + '</span>' +
        '</div>' +
        '<div class="utm-acts">' +
          '<button type="button" class="utm-exp-btn' + (exp ? ' open' : '') + '" data-utm-expand="' + _esc(k.kit_key) + '" aria-expanded="' + exp + '">' +
            (exp ? '▾ ' : '▸ ') + fmt(partsCount) + ' дет.</button>' +
          '<button type="button" class="utm-order-btn" data-utm-order-one="' + _esc(k.kit_key) + '">Оформить</button>' +
        '</div>' +
      '</div>';
      if (exp) rowHtml += utmPartsSubtable(k);
      return rowHtml;
    }).join('');
    html += '</div>';
    if (looseRows.length) {
      html += '<details class="utm-loose"><summary>Штучные детали вне комплекта — ' + looseRows.length + ' поз.</summary>' +
        supplierTable(Object.assign({}, group, { rows: looseRows })) + '</details>';
    }
    html += '</div>';
    return html;
  }
  function utmFootHtml(kits) {
    var totalKits = (kits || []).reduce(function (n, k) { return n + Number(k.kits_count || 0); }, 0);
    return '<div class="utm-tfoot">' +
      '<span>' + _esc(utmKitCountText((kits || []).length)) + ' · всего ' + fmt(totalKits) + '&nbsp;компл.</span>' +
      '<span>Корпус заказывается целиком, детали раскрываются по клику</span>' +
    '</div>';
  }
  function launchUtmOrder(kits, group) {
    if (!kits || !kits.length) return;
    var payload = buildUtmOrderPayload(kits);
    var sup = (st.tree && st.tree.utm_supplier) || (group && group.id ? { id: group.id, name: group.name } : null);
    if (typeof window.openUtmOrderFromWtb === 'function') {
      window.openUtmOrderFromWtb(payload, sup, function () {
        kits.forEach(function (k) { delete st.utm.sel[k.kit_key]; });
        refreshCurrent().catch(actionError);
      });
    } else if (typeof showToast === 'function') {
      showToast('Форма «Изготовление корпусов» недоступна на этой странице', 'error');
    }
  }
  function handleUtmClick(e) {
    var exp = e.target.closest('[data-utm-expand]');
    if (exp) {
      var k = exp.getAttribute('data-utm-expand');
      st.utm.open[k] = !st.utm.open[k];
      renderKeepScroll();
      return true;
    }
    var modeBtn = e.target.closest('[data-utm-mode]');
    if (modeBtn && modeBtn.tagName !== 'INPUT') {
      st.utm.mode = modeBtn.getAttribute('data-utm-mode') === 'missing' ? 'missing' : 'full';
      renderKeepScroll();
      return true;
    }
    var clearBtn = e.target.closest('[data-utm-clear-sel]');
    if (clearBtn) {
      st.utm.sel = {};
      renderKeepScroll();
      return true;
    }
    var one = e.target.closest('[data-utm-order-one]');
    if (one) {
      var ok = one.getAttribute('data-utm-order-one');
      var kit = utmKitsAll().filter(function (x) { return x.kit_key === ok; })[0];
      if (kit) launchUtmOrder([kit], null);
      return true;
    }
    var selBtn = e.target.closest('[data-utm-order-selected]');
    if (selBtn) {
      if (selBtn.disabled) return true;
      var kits = utmKitsFiltered(st.view === 'suppliers' ? st.sup.contractId : '', st.view === 'suppliers' ? st.sup.q : st.utm.q);
      var picked = utmPickedKits(kits);
      var steels = utmUniqueSteels(picked);
      if (steels.length > 1) {
        if (typeof showToast === 'function') showToast('В сводном заказе УТМ должна быть одна марка стали', 'error');
        return true;
      }
      if (picked.length) launchUtmOrder(picked, null);
      return true;
    }
    return false;
  }
  function handleUtmChange(e) {
    var el = e.target;
    if (el.hasAttribute('data-utm-mode')) {
      st.utm.mode = el.getAttribute('data-utm-mode') === 'missing' ? 'missing' : 'full';
      renderKeepScroll();
      return true;
    }
    if (el.hasAttribute('data-utm-all')) {
      var kits = utmKitsFiltered(st.view === 'suppliers' ? st.sup.contractId : '', st.view === 'suppliers' ? st.sup.q : st.utm.q);
      kits.forEach(function (k) { if (el.checked) st.utm.sel[k.kit_key] = 1; else delete st.utm.sel[k.kit_key]; });
      renderKeepScroll();
      return true;
    }
    if (el.hasAttribute('data-utm-kit')) {
      var key = el.getAttribute('data-utm-kit');
      if (el.checked) st.utm.sel[key] = 1; else delete st.utm.sel[key];
      renderKeepScroll();
      return true;
    }
    return false;
  }
  function renderUtmView() {
    ensureSupplierDir();
    var kits = utmKitsFiltered('', st.utm.q);
    setCounter(kits.length);
    setSub('Заказ корпусов на УТМ целыми комплектами по договорам и под склад');
    var bar = toolbar('utm', '<input class="wtb-search wsp-search" type="search" aria-label="Поиск комплектов УТМ" placeholder="Корпус, сталь, договор…" value="' + _esc(st.utm.q) + '" data-utm-search>');
    var html = '<div class="wtb-root wsp-root utm-view">' + bar;
    if (!kits.length) {
      html += '<div class="wtb-empty">' + (st.utm.q ? 'По запросу «' + _esc(st.utm.q) + '» комплектов УТМ не найдено' : 'Все корпуса есть на складе или уже заказаны') + '</div>';
    } else {
      html += '<section class="wsp-card utm open" data-wsp-group="utm">' + utmTable(null, kits) + utmFootHtml(kits) + '</section>';
    }
    return html + '</div>';
  }

  function supplierCard(group) {
    var open = supOpen(group), picked = pickedRows(group), n = picked.length, origin = originText(group.rows), bis = isBisGroup(group);
    var utmKits = isUtmGroup(group) ? utmKitsFiltered(st.sup.contractId, st.sup.q) : [];
    var utm = utmKits.length > 0;
    var buyHtml = utm
      ? '<span class="wsp-buytotal"><b>' + _esc(utmKitCountText(utmKits.length)) + '</b><span class="wsp-buyqty"> · ' + fmt(utmKits.reduce(function (s, k) { return s + Number(k.kits_count || 0); }, 0)) + ' корп.</span></span>'
      : buySummary(group);
    var html = '<section class="wsp-card' + (bis ? ' bis' : '') + (utm ? ' utm' : '') + (open ? ' open' : '') + '" data-wsp-group="' + group.key + '"><div class="wsp-head" data-wsp-toggle="' + group.key + '">' +
      '<div class="wsp-c-name"><button type="button" class="wsp-title" aria-expanded="' + open + '" data-wsp-title="' + group.key + '"><span class="wsp-arrow" aria-hidden="true">' + (open ? '▼' : '▶') + '</span><span class="wsp-name-text" title="' + _esc(group.name) + '">' + _esc(group.name) + '</span></button>' +
      supplierEmailHtml(group) + '</div>' +
      '<div class="wsp-c-contracts" data-label="Договоры">' + contractChips(group) + '</div>' +
      '<div class="wsp-c-buy" data-label="К закупке" title="' + _esc(origin) + '">' + buyHtml + '<span class="wsp-sr"> к закупке</span></div>' +
      '<div class="wsp-actions">' + (open && bis ? bisUploadHtml(group) : '') + '<button type="button" class="btn btn-small wsp-toggle-btn' + (open ? ' on' : ' btn-secondary') + '" data-wsp-expand="' + group.key + '" aria-expanded="' + open + '">' + (open ? 'Свернуть' : 'Раскрыть') + '</button></div></div>';
    if (open && bis) bisLoadBrands(group);
    if (open) {
      if (utm) {
        html += utmTable(group, utmKits) + utmFootHtml(utmKits);
      } else {
        html += (bis && bisState().note[group.key] ? '<div class="bis-note" role="status">' + _esc(bisState().note[group.key]) + '</div>' : '') + (bis ? bisTable(group) : supplierTable(group)) + '<div class="wsp-foot"><div class="wsp-foot-text">' + (bis ? bisFootText(group, picked) : 'Отмечено позиций: <b>' + n + '</b> из ' + group.rows.length +
          (n ? ' <span class="wsp-foot-note">(' + _esc(pickedTotal(picked)) + ') — 1 общий заказ поставщику «' + _esc(group.name) + '»</span>' : '')) + '</div><div class="wsp-actions">' +
          '<button type="button" class="btn btn-secondary btn-small" data-wsp-letter="' + group.key + '"><i class="ti ti-mail"></i> Текст письма</button>' +
          '<button type="button" class="btn btn-secondary btn-small" data-wsp-recorded="' + group.key + '"' + (n ? '' : ' disabled') + '>Отметить «Уже заказали»</button>' +
          '<button type="button" class="btn btn-primary btn-small" data-wsp-order="' + group.key + '"' + (n ? '' : ' disabled') + '>Сформировать ' + (bis ? 'единый ' : '') + 'заказ и письмо (' + n + ')</button></div></div>';
      }
    }
    return html + '</section>';
  }
  function noSupplierCard(group) {
    var open = supOpen(group), n = pickedRows(group).length;
    var names = group.rows.slice(0, 3).map(function (r) { return r.name; }).join(', ') + (group.rows.length > 3 ? ' и ещё ' + (group.rows.length - 3) : '');
    return '<section class="wsp-card none' + (open ? ' open' : '') + '" data-wsp-group="none"><div class="wsp-head" data-wsp-toggle="none">' +
      '<div class="wsp-c-name"><button type="button" class="wsp-title" aria-expanded="' + open + '" data-wsp-title="none"><span class="wsp-arrow" aria-hidden="true">' + (open ? '▼' : '▶') + '</span><span class="wsp-name-text">Без поставщика</span></button>' +
      '<span class="wsp-mail preview" title="' + _esc(names) + '">' + _esc(names) + '</span></div>' +
      '<div class="wsp-c-contracts" data-label="Договоры">' + contractChips(group) + '</div>' +
      '<div class="wsp-c-buy" data-label="К закупке"><span class="wsp-badge orange">' + positionText(group.rows.length) + ' не распределен' + (/позиция$/.test(positionText(group.rows.length)) ? 'а' : 'ы') + '</span></div>' +
      '<div class="wsp-actions">' +
      '<button type="button" class="btn btn-secondary btn-small wsp-assign" ' + (open ? 'data-wsp-assign' + (n ? '' : ' disabled') : 'data-wsp-expand="none"') + '>' +
      '<i class="ti ti-building-store"></i> Назначить поставщика' + (open && n ? ' (' + n + ')' : '') + '</button></div></div>' + (open ? supplierTable(group) : '') + '</section>';
  }
  function supToolbar() {
    var contracts = supContracts();
    if (st.sup.contractId && !contracts.some(function (c) { return Number(c.contract_id) === Number(st.sup.contractId); })) st.sup.contractId = '';
    return toolbar('suppliers', '<select class="wsp-select" aria-label="Договор" data-wsp-contract><option value="">Договор: Все активные (' + contracts.length + ')</option>' +
      contracts.map(function (c) {
        return '<option value="' + Number(c.contract_id) + '"' + (Number(c.contract_id) === Number(st.sup.contractId) ? ' selected' : '') + '>Договор: ' + _esc(contractFull(c.number)) + (c.contractor_name ? ' · ' + _esc(c.contractor_name) : '') + '</option>';
      }).join('') + '</select><div class="wsp-sort" role="group" aria-label="Сортировка поставщиков">' +
      [['size', 'Сначала крупные'], ['alpha', 'По алфавиту']].map(function (o) {
        var on = (st.sup.sort === 'alpha' ? 'alpha' : 'size') === o[0];
        return '<button type="button" class="' + (on ? 'on' : '') + '" data-wsp-sort="' + o[0] + '" aria-pressed="' + on + '">' + o[1] + '</button>';
      }).join('') + '</div>' +
      '<input class="wtb-search wsp-search" type="search" aria-label="Поиск по поставщику или детали" placeholder="Поиск по поставщику или детали..." value="' + _esc(st.sup.q) + '" data-wsp-search>');
  }
  function renderSuppliers() {
    ensureSupplierDir();
    var bar = supToolbar(), data = supplierGroups();
    var none = data.none ? data.none.rows.length : 0;
    setCounter(data.groups.reduce(function (n, g) { return n + g.rows.length; }, none));
    setSub('Свод всех комплектующих к закупке, сгруппированный по поставщикам — для заказа одним письмом');
    var html = '<div class="wtb-root wtb-v311 wsp-root">' + bar.replace('<!--badges-->', '<span class="wsp-counts"><span class="wsp-badge count">Поставщиков: ' + data.groups.length + '</span>' +
      '<button type="button" class="wsp-badge orange count" data-wsp-none' + (none ? '' : ' disabled') + '>Без поставщика: ' + none + '</button></span>');
    if (data.groups.length || none) html += '<div class="wsp-list"><div class="wsp-cols" aria-hidden="true"><div>Поставщик</div><div>Договоры</div><div>К закупке</div><div class="r">Действия</div></div>' +
      data.groups.map(supplierCard).join('') + (data.none ? noSupplierCard(data.none) : '') + '</div>';
    if (!data.groups.length && !none) html += '<div class="wtb-empty">' + (st.sup.q ? 'По запросу «' + _esc(st.sup.q) + '» ничего не найдено' : 'Всё есть на складе или уже заказано') + '</div>';
    return html + '</div>';
  }
  function supGroup(key) {
    var data = supplierGroups();
    return key === 'none' ? data.none : data.groups.filter(function (g) { return g.key === key; })[0];
  }
  function renderKeepScroll() {
    var snaps = scrollSnapshot();
    render(); restoreScroll(snaps);
  }
  function supSelect(rows, on) {
    rows.forEach(function (r) { if (!r.locked) r.sources.forEach(function (s) { if (on) st.sup.sel[s.key] = 1; else delete st.sup.sel[s.key]; }); });
    renderKeepScroll();
  }
  function supUnselect(lines) { lines.forEach(function (l) { delete st.sup.sel[l.key]; }); }
  function handleSupplierClick(e) {
    if (handleUtmClick(e)) return true;
    if (handleBisClick(e)) return true;
    var sortBtn = e.target.closest('[data-wsp-sort]');
    if (sortBtn) { st.sup.sort = sortBtn.getAttribute('data-wsp-sort') === 'alpha' ? 'alpha' : 'size'; renderKeepScroll(); return true; }
    var b = e.target.closest('[data-wsp-expand],[data-wsp-letter],[data-wsp-order],[data-wsp-recorded],[data-wsp-assign],[data-wsp-assign-row],[data-wsp-none]');
    if (!b) {
      var head = e.target.closest('[data-wsp-toggle]');
      if (!head || e.target.closest('.wsp-actions')) return false;
      var key = head.getAttribute('data-wsp-toggle'), current = supGroup(key);
      if (current) { setSupOpen(key, !supOpen(current)); renderKeepScroll(); }
      return true;
    }
    if (b.hasAttribute('data-wsp-none')) {
      setSupOpen('none', true); renderKeepScroll();
      var block = st.container.querySelector('[data-wsp-group="none"]');
      if (block) block.scrollIntoView({ block: 'start', behavior: 'smooth' });
      return true;
    }
    if (b.hasAttribute('data-wsp-expand')) {
      // Кнопка «Раскрыть / Свернуть» переключает состояние; клик по строке обрабатывается отдельно — двойного переключения нет.
      var ekey = b.getAttribute('data-wsp-expand'), egroup = supGroup(ekey);
      if (ekey === 'none' && egroup && !supOpen(egroup)) setSupOpen('none', true);
      else if (egroup) setSupOpen(ekey, !supOpen(egroup));
      renderKeepScroll(); return true;
    }
    if (b.hasAttribute('data-wsp-assign') || b.hasAttribute('data-wsp-assign-row')) {
      var none = supGroup('none'), id = b.getAttribute('data-wsp-assign-row');
      if (!none) return true;
      var sources = b.hasAttribute('data-wsp-assign-row')
        ? (none.rows.filter(function (r) { return r.id === id; })[0] || { sources: [] }).sources
        : pickedRows(none).flatMap(function (p) { return p.sources; });
      var lines = sources.map(function (s) { return s.line; });
      assignSupplier(lines, function () { supUnselect(lines); });
      return true;
    }
    var group = supGroup(b.getAttribute('data-wsp-letter') || b.getAttribute('data-wsp-order') || b.getAttribute('data-wsp-recorded'));
    if (!group) return true;
    var picked = pickedRows(group);
    if (b.hasAttribute('data-wsp-letter')) {
      openLetter(group.name, picked.length ? picked : group.rows.map(function (r) { return { row: r, sources: r.sources }; }), !picked.length);
    } else if (b.hasAttribute('data-wsp-order')) startSupplierOrder(group, picked).catch(actionError);
    else {
      var recorded = picked.flatMap(function (p) { return p.sources.map(function (s) { var l = recordedLine(s.row, s.child); return l && bisLine(p.row, l); }).filter(Boolean); });
      if (recorded.length) startRecorded(recorded, function () { supUnselect(recorded); }).catch(actionError);
    }
    return true;
  }
  function bindSuppliers(root) {
    bindBis(root);
    root.querySelectorAll('[data-part]').forEach(function (el) { el.indeterminate = true; });
    root.addEventListener('change', function (e) {
      if (handleUtmChange(e)) return;
      var el = e.target;
      if (el.hasAttribute('data-wsp-contract')) { st.sup.contractId = el.value; renderKeepScroll(); return; }
      if (el.hasAttribute('data-wsp-all')) { var g = supGroup(el.getAttribute('data-wsp-all')); if (g) supSelect(g.rows, el.checked); return; }
      if (!el.hasAttribute('data-wsp-row')) return;
      var id = el.getAttribute('data-wsp-row'), group = supGroup(id.split('|')[0]);
      if (group) supSelect(group.rows.filter(function (r) { return r.id === id; }), el.checked);
    });
    root.querySelector('[data-wsp-search]').addEventListener('input', function (e) { st.sup.q = e.target.value || ''; st.sup.found = {}; renderKeepScroll(); });
  }
  // Перерисовка заменяет разметку целиком — возвращаем курсор в поиск и фокус клавиатуры.
  function focusSnapshot() {
    var el = document.activeElement;
    if (!el || !st.container || !st.container.contains || !st.container.contains(el)) return null;
    var search = el.hasAttribute('data-wsp-search') || el.hasAttribute('data-bis-q') || el.hasAttribute('data-bis-f'), keyboard = false;
    try { keyboard = el.matches(':focus-visible'); } catch (e) {}
    if (!search && !keyboard) return null;
    var attr = ['data-wsp-search', 'data-bis-q', 'data-bis-f', 'data-bis-open', 'data-wsp-contract', 'data-wsp-row', 'data-wsp-all', 'data-wsp-title', 'data-wtb-view'].filter(function (a) { return el.hasAttribute(a); })[0];
    return attr ? { attr: attr, value: el.getAttribute(attr), from: search ? el.selectionStart : null, to: search ? el.selectionEnd : null } : null;
  }
  function restoreFocus(snap) {
    if (!snap) return;
    var el = Array.from(st.container.querySelectorAll('[' + snap.attr + ']')).filter(function (x) { return x.getAttribute(snap.attr) === snap.value; })[0];
    if (!el) return;
    el.focus({ preventScroll: true });
    if (snap.from != null) el.setSelectionRange(snap.from, snap.to);
  }

  function letterText(picked, details) {
    var lines = picked.map(function (p, i) {
      var model = bisPick(p.row);
      var parts = p.row.bundle ? p.sources.map(function (s) { return { name: s.line.name, qty: s.buy, unit: s.unit }; }) : null;
      var total = p.sources.reduce(function (n, s) { return n + s.buy; }, 0);
      var text = (i + 1) + '. ' + (model ? bisFullName(model) + ' — ' + fmt(total) + ' шт.' : p.row.name + (p.row.sku ? ', арт. ' + p.row.sku : '') + (parts ? ':' : ' — ' + fmt(total) + ' ' + p.row.unit));
      if (parts) {
        var merged = {};
        parts.forEach(function (x) { var k = x.name + '|' + x.unit; (merged[k] = merged[k] || { name: x.name, unit: x.unit, qty: 0 }).qty += x.qty; });
        Object.keys(merged).forEach(function (k) { text += '\n   – ' + merged[k].name + ' — ' + fmt(merged[k].qty) + ' ' + merged[k].unit; });
      }
      if (details) sourceTags(p.sources, p.row.bundle && p.row.unit).forEach(function (t) { text += '\n   · ' + t.label + ' — ' + t.qty; });
      return text;
    });
    return 'Здравствуйте!\n\nПросим выставить счёт на следующие позиции:\n\n' + lines.join('\n') +
      '\n\nПожалуйста, укажите в ответе цены, наличие и срок поставки.\n\nС уважением,\nАтомус Групп';
  }
  function openLetter(supplier, picked, everything) {
    var box = wtbModal('<div class="wtb-modal-h"><h3>Текст письма / запрос счёта</h3><button type="button" class="modal-close" data-wtb-close aria-label="Закрыть"><i class="ti ti-x"></i></button></div>' +
      '<div class="wtb-modal-lead">' + _esc(supplier) + ' · ' + positionText(picked.length) + ' (' + _esc(pickedTotal(picked)) + ')' +
      (everything ? '. Ничего не отмечено — в письмо вошли все позиции поставщика.' : '') + '</div>' +
      '<div class="wtb-modal-b"><label class="wtb-paid-field"><input type="checkbox" data-letter-details' + (st.sup.details ? ' checked' : '') + '>Показать разбивку по договорам и изделиям</label>' +
      '<textarea class="wsp-letter" aria-label="Текст письма" data-letter-text></textarea></div>' +
      '<div class="wtb-modal-f"><button type="button" class="btn btn-secondary" data-wtb-close>Закрыть</button><button type="button" class="btn btn-primary" data-letter-copy>Копировать текст</button></div>');
    modalCloseButtons(box);
    var area = box.querySelector('[data-letter-text]'), details = box.querySelector('[data-letter-details]'), copy = box.querySelector('[data-letter-copy]'), timer;
    function fill() { area.value = letterText(picked, details.checked); }
    details.onchange = function () { st.sup.details = details.checked; fill(); };
    fill();
    copy.onclick = async function () {
      var ok = false;
      try { await navigator.clipboard.writeText(area.value); ok = true; } catch (e) {
        area.focus(); area.select();
        try { ok = document.execCommand('copy'); } catch (e2) {}
      }
      clearTimeout(timer);
      copy.textContent = ok ? 'Скопировано!' : 'Нажмите Ctrl+C';
      timer = setTimeout(function () { copy.textContent = 'Копировать текст'; }, 2000);
    };
  }

  async function startSupplierOrder(group, picked) {
    var skipped = [];
    var rows = picked.map(function (p) {
      var sources = p.sources.filter(function (s) { return s.line.qty > 0; });
      var left = p.sources.reduce(function (n, s) { return n + s.buy; }, 0), qty = sources.reduce(function (n, s) { return n + s.line.qty; }, 0);
      if (left - qty > 1e-6) skipped.push(p.row.name + ' — ' + fmt(left - qty) + ' ' + p.row.unit);
      // в заказ идёт остаток без черновиков, поэтому и таблетки показывают его же
      return { row: p.row, qty: qty, sources: sources.map(function (s) { return Object.assign({}, s, { buy: s.line.qty }); }) };
    }).filter(function (p) { return p.sources.length; });
    var lines = rows.flatMap(function (p) { return p.sources.map(function (s) { return bisLine(p.row, s.line); }); });
    var bis = isBisGroup(group), estimate = bisEstimate(rows);
    if (!lines.length) throw new Error('Все отмеченные позиции уже лежат в черновиках заказов. Оформите их из раздела «Заказы».');
    var payload = lines.map(function (l) { return linePayload(l, { supplier_id: group.id }); });
    var encoded, requestId;
    var box = wtbModal('<div class="wtb-modal-h"><h3>Заказ поставщику «' + _esc(group.name) + '»</h3><button type="button" class="modal-close" data-wtb-close aria-label="Закрыть"><i class="ti ti-x"></i></button></div>' +
      '<div class="wtb-modal-lead">1 общий заказ в разделе «Заказы»: ' + positionText(rows.length) + ' (' + _esc(pickedTotal(rows)) + ') с привязкой к ' + _esc(originText(rows)) +
      '. После создания позиции перейдут в «Заказано / В пути». Письмо поставщику автоматически не отправляется.</div><div class="wtb-modal-b">' +
      '<div class="wsp-order-lines">' + rows.map(function (p) {
        var model = bisPick(p.row);
        return '<div class="wsp-order-line"><div><b>' + _esc(model ? bisFullName(model) : p.row.name) + '</b>' + (model ? '<small>' + _esc(p.row.name) + ' · ' + _esc(bisCodes(model)) + '</small>' : p.row.sku ? '<small>Арт.: ' + _esc(p.row.sku) + '</small>' : '') + '<div class="wsp-from"><div>' +
          sourceTags(p.sources, p.row.bundle && p.row.unit).map(function (t) { return '<span class="wsp-tag">' + _esc(t.label) + ' — <b>' + _esc(t.qty) + '</b></span>'; }).join('') +
          '</div></div></div><strong>' + fmt(p.qty) + '&nbsp;' + (model ? 'компл.' : unit(p.row.unit)) + '</strong></div>';
      }).join('') + '</div>' +
      (estimate.sum ? '<div class="bis-modal-sum">Ориентир по прайсу: <b>' + rub(estimate.sum) + '</b></div>' : '') +
      (estimate.bare.length ? '<div class="wsp-note">Модель не выбрана: ' + _esc(estimate.bare.join(', ')) + '. В письме останется общее название.</div>' : '') +
      (skipped.length ? '<div class="wsp-note">Уже в черновиках, в этот заказ не войдёт: ' + _esc(skipped.join('; ')) + '</div>' : '') +
      '<label class="wtb-field wsp-date">Ожидаемая поставка · необязательно<input type="date" data-wsp-date></label>' +
      '<div data-wsp-existing></div><div class="wtb-action-error" role="alert" data-wsp-error hidden></div></div>' +
      '<div class="wtb-modal-f"><button type="button" class="btn btn-secondary" data-wtb-close>Отмена</button><button type="button" class="btn btn-primary" data-wsp-create disabled>Проверяем…</button></div>');
    modalCloseButtons(box);
    var create = box.querySelector('[data-wsp-create]'), error = box.querySelector('[data-wsp-error]');
    function fail(e) { error.hidden = false; error.textContent = (e && e.message) || String(e); }
    try {
      var preview = successfulPost(await apiPost('/api/supply/what-to-buy/ordered', { dry_run: true, mode: 'order', supplier_id: group.id, items: payload }));
      if (!box.isConnected) return;
      var existing = preview.existing_orders || [];
      if (existing.length) box.querySelector('[data-wsp-existing]').innerHTML = '<div class="wsp-note">По этим позициям у поставщика уже есть: ' +
        existing.map(function (o) { return _esc(o.order_label || 'ORD-' + o.id) + ' (' + _esc(orderStatusRu(o.status)) + ')'; }).join(', ') + '. Будет создан отдельный заказ на оставшееся количество.</div>';
      create.textContent = 'Создать заказ';
      if (preview.can_create) create.disabled = false;
      else fail('Поставщик недоступен для заказа');
    } catch (e) { create.textContent = 'Создать заказ'; fail(e); return; }
    create.onclick = async function () {
      if (create.disabled) return;
      create.disabled = true; create.textContent = 'Создаём…'; error.hidden = true;
      var body = { dry_run: false, mode: 'order', supplier_id: group.id, create_separate: true, expected_date: box.querySelector('[data-wsp-date]').value || null, items: payload };
      var next = JSON.stringify(body);
      if (next !== encoded) { encoded = next; requestId = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'wtb-' + Date.now() + '-' + Math.random().toString(36).slice(2); }
      body.request_id = requestId;
      var order;
      try { order = successfulPost(await apiPost('/api/supply/what-to-buy/ordered', body)).order; } catch (e) {
        create.disabled = false; create.textContent = 'Повторить'; fail(e); return;
      }
      supUnselect(lines);
      // v2.46.335: сразу открываем стандартную форму письма поставщику
      // (та же, что у обычного заказа). Письмо уходит только по кнопке «Отправить».
      if (typeof openExistingShoppingDraft === 'function' || typeof window.openExistingShoppingDraft === 'function') {
        var openMail = typeof openExistingShoppingDraft === 'function' ? openExistingShoppingDraft : window.openExistingShoppingDraft;
        var opened = false;
        try { opened = await openMail(order.id); } catch (e) { opened = false; }
        if (opened) {
          if (box.isConnected) closeWtbModal();
          if (typeof showToast === 'function') showToast('Заказ ' + (order.order_label || 'ORD-' + order.id) + ' создан. Проверьте письмо поставщику и нажмите «Отправить».', 'success');
          try { await refreshCurrent(); } catch (e) { renderKeepScroll(); }
          return;
        }
      }
      rows.forEach(function (p) { delete bisState().picks[p.row.id]; });
      // БИС: сразу показываем письмо — модели и НС-коды подставил сервер. Отправляет его человек.
      var shown = bis && box.isConnected && typeof openExistingShoppingDraft === 'function' && await openExistingShoppingDraft(order.id);
      if (shown) {
        if (box.isConnected) closeWtbModal();
        if (typeof showToast === 'function') showToast('Заказ ' + order.order_label + ' создан. Письмо поставщику ещё не отправлено', 'success');
      } else if (box.isConnected) {
        box.querySelector('.wtb-modal').innerHTML = '<div class="wtb-modal-h"><h3>Заказ ' + _esc(order.order_label) + ' создан</h3><button type="button" class="modal-close" data-wtb-close aria-label="Закрыть"><i class="ti ti-x"></i></button></div>' +
          '<div class="wtb-modal-lead">' + _esc(group.name) + ' · ' + positionText(rows.length) + ' (' + _esc(pickedTotal(rows)) + '). Позиции учтены как «Заказано / В пути» по каждому изделию. Поставщику ничего не отправлено.</div>' +
          '<div class="wtb-modal-f"><button type="button" class="btn btn-secondary" data-wtb-close>Закрыть</button><button type="button" class="btn btn-secondary" data-wsp-after-letter>Текст письма</button>' +
          '<button type="button" class="btn btn-primary" data-wsp-open-order>Открыть заказ</button></div>';
        modalCloseButtons(box);
        box.querySelector('[data-wsp-after-letter]').onclick = function () { openLetter(group.name, rows, false); };
        box.querySelector('[data-wsp-open-order]').onclick = function () { openOrderCard(order.id); };
      }
      try { await refreshCurrent(); } catch (e) { renderKeepScroll(); actionError(new Error('Заказ создан, но список не обновился. Нажмите «Обновить».')); }
    };
  }

  function renderList() {
    var groups = aggregatePurchases((st.tree || {}).items), owners = {};
    groups.forEach(function (g) { g.manual.forEach(function (l) { owners[l.contract_id] = true; }); });
    setCounter(groups.length); setSub('Общая закупка по всем договорам. У каждого комплектующего видны договор и изделие.');
    var html = '<div class="wtb-root wtb-v311">' + toolbar('list') + '<div class="wtb-products-caption"><b>Общая закупка · ' + positionText(groups.length) + '</b><span>Договоров: ' + Object.keys(owners).length + '</span></div>';
    if (!groups.length) return html + '<div class="wtb-empty">По всем договорам всё есть на складе или уже заказано</div></div>';
    html += '<div class="wtb-general-list">';
    groups.forEach(function (g) {
      var destinations = {};
      g.refs.filter(function (ref) { return ref.buy > 0; }).forEach(function (ref) { var key = ref.row.contract_item_id, dest = destinations[key] || (destinations[key] = { row: ref.row, line: ref.line, buy: 0 }); dest.buy += g.bundle ? 1 : ref.buy; });
      var links = Object.keys(destinations).map(function (key) { var ref = destinations[key]; return '<button type="button" class="wtb-destination" data-wtb-destination="' + ref.row.contract_id + ':' + ref.row.contract_item_id + '">' + _esc(ref.row.contract_number) + ' → ' + _esc(productName(ref.row)) + ' · ' + fmt(ref.buy) + ' ' + unit(g.bundle ? 'поз.' : ref.line.unit) + '</button>'; }).join('');
      html += '<article class="wtb-general-row"><div class="wtb-general-info"><b>' + _esc(g.name) + '</b><div class="wtb-destinations">' + links + '</div><details class="wtb-general-detail"><summary>Склад, поставки и потребность</summary><div class="wtb-general-facts">Нужно: ' + fmt(g.need) + ' ' + unit(g.unit) + ' · На складе: ' + fmt(g.stock) + ' ' + unit(g.unit) + ' · В пути: ' + fmt(g.incoming) + ' ' + unit(g.unit) + '</div></details></div><div class="wtb-general-buy"><small>Купить</small><b>' + fmt(g.buy) + '</b><small>' + unit(g.unit) + '</small></div><div class="wtb-general-actions">' +
        (g.orderable.length ? '<button type="button" class="wtb-order-btn" data-wtb-order-aggregate="' + _esc(g.key) + '">' + (g.bundle ? 'Заказать корпус' : 'Заказать') + '</button>' : '') +
        '<button type="button" class="wtb-order-btn wtb-manual-btn" data-wtb-record-aggregate="' + _esc(g.key) + '">Уже заказали</button></div></article>';
    });
    return html + '</div></div>';
  }

  function transitRows() {
    var rows = (st.landing && st.landing.in_transit) || [];
    if (st.contractId) {
      rows = rows.filter(function (o) {
        if (Number(o.dest_contract_id) === Number(st.contractId)) return true;
        // если у заказа нет своего dest — показываем по распределению на этот договор
        if (o.dest_contract_id == null || o.dest_contract_id === '') {
          return (o.destinations || []).some(function (d) { return Number(d.contract_id) === Number(st.contractId); });
        }
        return false;
      });
    }
    return rows.filter(function (o) {
      return matchQ([o.order_label, o.item_name, o.supplier_name, o.dest_contract_number,
        o.component_id, (o.link_suggestions || []).map(function (s) { return s.name; }).join(' ')].join(' '));
    });
  }
  function renderTransit() {
    var rows = transitRows();
    setCounter(rows.length);
    var scope = '';
    if (st.contractId && st.tree && st.tree.contract) scope = ' Договор ' + (st.tree.contract.number || '') + '.';
    setSub('Заказы, отправленные поставщику или оплаченные, но ещё не полностью принятые. Черновики скрыты.' + scope);
    var html = '<div class="wtb-root">' + toolbar('in_transit');
    if (st.contractId && st.tree && st.tree.contract) {
      html += '<button type="button" class="wtb-back" data-wtb-view="contract">← К договору ' +
        _esc(st.tree.contract.number || '') + '</button>';
    }
    html += '<label class="wtb-hint" style="display:flex;gap:8px;align-items:center;margin-bottom:10px;">' +
      '<input type="checkbox" data-wtb-drafts' + (st.includeDrafts ? ' checked' : '') + '> Показать черновики</label>';
    html += linkSuggestionsBlock(st.landing);
    if (!rows.length) html += '<div class="wtb-empty">' +
      (st.contractId ? 'Нет заказов в пути по этому договору' : 'Нет заказов в пути') + '</div>';
    rows.forEach(function (o) {
      var dest = o.dest_contract_number || ((o.destinations || []).map(function (d) { return d.contract_number; }).filter(Boolean).join(', ')) || '—';
      var linkMeta = '';
      if (o.kit_component_ids?.length) {
        linkMeta = 'Комплект · учтено комплектующих: ' + o.kit_component_ids.length;
      } else if (o.component_id) {
        linkMeta = 'связано с компонентом ' + o.component_id + ' (' + linkMethodRu(o.link_method) + ')';
        if (o.needs_explicit && o.link_method !== 'explicit') linkMeta += ' · стоит проставить явную связь';
      } else if ((o.link_suggestions || []).length) {
        linkMeta = 'не связана однозначно · варианты: ' + (o.link_suggestions || []).map(function (s) {
          return 'компонент ' + s.component_id + ' «' + (s.name || '') + '»';
        }).join('; ');
      } else {
        linkMeta = 'карточка склада не найдена';
      }
      html += '<div class="wtb-tr' + (o.overdue ? ' overdue' : '') + (String(o.order_label || '').indexOf('ORD-464') >= 0 ? ' wtb-ord464' : '') +
        '" data-order="' + _esc(o.order_label || '') + '" data-component="' + (o.component_id || '') + '">' +
        '<div><div class="lbl">' + _esc(o.order_label || ('ORD-' + o.order_id)) + '</div>' +
          '<div class="meta">' + _esc(o.supplier_name || 'Без поставщика') + '</div></div>' +
        '<div><div class="lbl">' + _esc(o.item_name) + '</div>' +
          '<div class="meta">договор ' + _esc(dest) + '</div>' +
          '<div class="meta">' + _esc(linkMeta) + '</div></div>' +
        '<div>' + _esc(orderStatusRu(o.status)) + (o.paid ? ' · оплачен' : '') + '</div>' +
        '<div>принято ' + fmt(o.received_qty) + ' / ' + fmt(o.qty) + '<div class="meta">осталось ' + fmt(o.remaining_qty) + '</div></div>' +
        '<div>' + (o.expected_date ? _esc(String(o.expected_date).slice(0, 10)) : 'без даты') +
          (o.overdue ? '<div class="over">просрочен</div>' : '') + '</div></div>';
    });
    html += '</div>';
    return html;
  }
  function renderInactiveBom() {
    var d = st.inactive || { models: [], models_count: 0, inactive_lines: 0 };
    var models = (d.models || []).filter(function (m) {
      if (matchQ([m.article, m.name].join(' '))) return true;
      return (m.items || []).some(function (it) { return matchQ(it.name + ' ' + (it.sku || '')); });
    });
    setCounter(d.inactive_lines || 0);
    setSub('Неактивные позиции в BOM по всем моделям, не только по договорам в производстве.');
    var html = '<div class="wtb-root">' + toolbar('inactive_bom') +
      '<div class="wtb-h2">Неактивные в BOM · моделей ' + (d.models_count || 0) +
      ' · строк ' + (d.inactive_lines || 0) + '</div>';
    if (!models.length) html += '<div class="wtb-empty">Неактивных позиций в составах нет</div>';
    models.forEach(function (m) {
      var used = (m.used_in_contracts || []).map(function (c) { return (c.number || ('#' + c.contract_id)) + (c.status ? ' (' + c.status + ')' : ''); }).join(', ');
      var open = !!st.open['m:' + m.model_id] || /ЩУ-001-003|ЩУ-003-001/.test(m.article || '');
      html += '<div class="wtb-report' + (open ? ' open' : '') + '" data-wtb-open="m:' + m.model_id + '">' +
        '<div class="rh"><div><b>' + _esc(m.article || ('модель ' + m.model_id)) + '</b>' +
        ' · ' + _esc(m.name || '') +
        (used ? '<div class="meta2">в договорах: ' + _esc(used) : '<div class="meta2">в текущих договорах не используется') +
        '</div></div><span class="wtb-pill err">' + m.inactive_count + '</span></div><div class="rb">';
      (m.items || []).forEach(function (it) {
        html += '<div class="wtb-min-row"><div><b>' + _esc(it.name) + '</b>' +
          (it.sku ? '<div class="s">' + _esc(it.sku) + '</div>' : '') +
          '<div class="s">BOM #' + (it.bom_id || '—') + ' · компонент ' + it.component_id + '</div></div>' +
          (it.active_duplicate
            ? '<span class="wtb-dup">дубль #' + it.active_duplicate.component_id +
              (it.active_duplicate.sku ? ' · ' + _esc(it.active_duplicate.sku) : '') + '</span>'
            : '<span class="s">активный дубль не найден</span>') +
          '</div>';
      });
      html += '</div></div>';
    });
    html += '</div>';
    return html;
  }

  function render() {
    var html, focus = st.view === 'suppliers' ? focusSnapshot() : null;
    if (st.view === 'landing') html = renderLanding();
    else if (st.view === 'suppliers') html = renderSuppliers();
    else if (st.view === 'utm') html = renderUtmView();
    else if (st.view === 'list') html = renderList();
    else if (st.view === 'in_transit') html = renderTransit();
    else if (st.view === 'inactive_bom') html = renderInactiveBom();
    else html = renderContractOrProducts(st.view === 'contract' ? 'contract' : 'products');
    st.container.innerHTML = html;
    syncOrderBar();
    bind();
    restoreFocus(focus);
    refreshShippingClock();
  }


  function currentItems() {
    var payload = st.contractId ? st.tree : (st.tree || st.landing);
    return (payload && payload.items) || [];
  }
  function selectedLines() {
    var all = collectOrderable(currentItems());
    return all.filter(function (l) { return st.selected[l.key]; });
  }
  function syncOrderBar() {
    var bar = document.querySelector('.wtb-orderbar.on');
    if (!bar) return;
    var root = bar.closest('.wtb-root');
    if (!root) return;
    var r = root.getBoundingClientRect();
    bar.style.left = Math.max(8, r.left) + 'px';
    bar.style.width = Math.min(r.width, window.innerWidth - 16) + 'px';
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function' && !window.__wtbBarSync) {
    window.__wtbBarSync = 1;
    window.addEventListener('resize', syncOrderBar);
    window.addEventListener('scroll', syncOrderBar, true);
  }
  function orderBar(items) {
    var n = selectedLines().length;
    var can = collectOrderable(items).length;
    if (!can && !n) return '';
    return '<div class="wtb-orderbar' + (n ? ' on' : '') + '">' +
      (n ? '<strong>Выбрано ' + n + '</strong>' : '<span class="wtb-muted">Отметьте позиции, чтобы заказать</span>') +
      '<span class="sp"></span>' +
      (n ? '<button type="button" class="btn btn-secondary btn-small" data-wtb-clear>Снять</button>' : '') +
      (n ? '<button type="button" class="btn btn-secondary btn-small wtb-sup-mass" data-wtb-sup-sel><i class="ti ti-building-store"></i>Назначить поставщика (' + n + ')</button>' : '') +
      '<button type="button" class="btn btn-primary btn-small" data-wtb-order-sel' + (n ? '' : ' disabled') +
      '>Заказать' + (n ? ' выбранные' : '') + '</button></div>';
  }
  function findLine(key) {
    return collectOrderable(currentItems()).filter(function (l) { return l.key === key; })[0];
  }
  function toggleLine(key, on) {
    if (on) st.selected[key] = 1;
    else delete st.selected[key];
  }
  function toggleGroup(id, on) {
    var row = currentItems().filter(function (r) { return (r.id || ('ci:' + r.contract_item_id)) === id; })[0];
    if (!row) return;
    collectOrderable([row]).forEach(function (l) { toggleLine(l.key, on); });
  }
  // Общее окно выбора поставщика (черновики, строка таблицы, массовое назначение).
  // Поля из /api/suppliers: id, name, inn, contact_person, phone, email, is_active.
  async function openSupplierPicker(o) {
    var wrap = document.getElementById('wtb-order-modal') || wtbModal('');
    var modal = wrap.querySelector('.wtb-modal');
    modal.classList.add('wtb-sup-modal');
    modal.innerHTML = '<div class="wtb-modal-b wtb-sup-loading">Загружаем поставщиков…</div>';
    var data;
    try { data = await apiGet('/api/suppliers'); } catch (e) {
      if (typeof showToast === 'function') showToast('Не удалось загрузить поставщиков', 'error');
      if (o.onBack) o.onBack();
      return;
    }
    var suppliers = ((data && (data.suppliers || data.items)) || []).filter(function (s) {
      return s.is_active !== false && s.is_active !== 0;
    });
    var choice = o.currentId != null && o.currentId !== '' ? Number(o.currentId) : null;
    modal.innerHTML = '<div class="wtb-modal-h wtb-sup-h"><div class="wtb-sup-hicon"><i class="ti ti-building-store"></i></div>' +
      '<div class="wtb-sup-htext"><h3>' + _esc(o.title || 'Выбрать поставщика') + '</h3>' +
      '<div class="wtb-modal-lead">' + _esc(o.lead || '') + '</div></div>' +
      '<button type="button" class="modal-close wtb-sup-x" data-wtb-close aria-label="Закрыть"><i class="ti ti-x"></i></button></div>' +
      '<div class="wtb-sup-searchbox"><i class="ti ti-search"></i><input type="search" class="wtb-search" id="wtb-sup-q" placeholder="Найти по названию, ИНН, контакту или телефону" autocomplete="off">' +
      '<button type="button" class="wtb-sup-clear" id="wtb-sup-clear" aria-label="Очистить поиск" hidden><i class="ti ti-x"></i></button></div>' +
      '<div class="wtb-sup-count" id="wtb-sup-count"></div>' +
      '<div class="wtb-modal-b"><div id="wtb-sup-list" class="wtb-sup-list" role="listbox"></div></div>' +
      '<div class="wtb-modal-f wtb-sup-f"><div class="wtb-sup-picked" id="wtb-sup-picked"></div>' +
      '<button type="button" class="btn btn-secondary" data-wtb-back-prev>' + _esc(o.backLabel || 'Назад') + '</button>' +
      '<button type="button" class="btn btn-primary" id="wtb-sup-save" disabled><i class="ti ti-check"></i>Назначить</button></div>';
    function rec() { return suppliers.filter(function (s) { return Number(s.id) === Number(choice); })[0]; }
    function draw() {
      var qEl = document.getElementById('wtb-sup-q');
      var q = (qEl.value || '').trim().toLowerCase();
      document.getElementById('wtb-sup-clear').hidden = !q;
      var list = suppliers.filter(function (s) {
        return [s.name, s.inn, s.contact_person, s.phone, s.email].filter(Boolean).join(' ').toLowerCase().indexOf(q) >= 0;
      });
      document.getElementById('wtb-sup-count').textContent = q ? 'Найдено: ' + list.length : 'Всего в справочнике: ' + suppliers.length;
      document.getElementById('wtb-sup-list').innerHTML = list.map(function (s) {
        var on = Number(s.id) === Number(choice);
        var meta = [];
        if (s.inn) meta.push('<span><i class="ti ti-id"></i>ИНН ' + _esc(s.inn) + '</span>');
        if (s.contact_person) meta.push('<span><i class="ti ti-user"></i>' + _esc(s.contact_person) + '</span>');
        if (s.phone) meta.push('<span><i class="ti ti-phone"></i>' + _esc(s.phone) + '</span>');
        if (s.email) meta.push('<span><i class="ti ti-mail"></i>' + _esc(s.email) + '</span>');
        return '<button type="button" role="option" aria-selected="' + on + '" class="wtb-supopt' + (on ? ' on' : '') + '" data-wtb-sup-id="' + s.id + '">' +
          '<span class="wtb-supopt-radio">' + (on ? '<i class="ti ti-check"></i>' : '') + '</span>' +
          '<span class="wtb-supopt-main"><span class="wtb-supopt-top"><span class="wtb-supopt-name">' + _esc(s.name || '—') + '</span>' +
          '<span class="wtb-supopt-id" title="Карточка поставщика">#' + s.id + '</span></span>' +
          (meta.length ? '<span class="wtb-supopt-meta">' + meta.join('') + '</span>' : '') + '</span></button>';
      }).join('') || '<div class="wtb-sup-empty"><i class="ti ti-search-off"></i><b>Ничего не найдено</b><span>Попробуйте другое название или ИНН</span></div>';
      document.querySelectorAll('[data-wtb-sup-id]').forEach(function (el) {
        el.onclick = function () { choice = Number(el.getAttribute('data-wtb-sup-id')); draw(); };
        el.ondblclick = function () { choice = Number(el.getAttribute('data-wtb-sup-id')); save(); };
      });
      var r = rec();
      document.getElementById('wtb-sup-save').disabled = !r;
      document.getElementById('wtb-sup-picked').innerHTML = r ? 'Выбран: <b>' + _esc(r.name || '') + '</b>' : '<span>Поставщик не выбран</span>';
    }
    function done() { modal.classList.remove('wtb-sup-modal'); }
    var saving = false;
    function save() {
      var r = rec();
      if (!r || !o.onSave || saving) return;
      var btn = document.getElementById('wtb-sup-save');
      var result;
      try { result = o.onSave(r); } catch (e) { return; }
      if (!result || typeof result.then !== 'function') { done(); return; }
      saving = true;
      var html = btn ? btn.innerHTML : '';
      if (btn) { btn.disabled = true; btn.innerHTML = '<i class="ti ti-loader-2"></i>Сохраняем…'; }
      modal.classList.add('wtb-sup-saving');
      result.then(function () { saving = false; done(); }, function () {
        saving = false;
        modal.classList.remove('wtb-sup-saving');
        if (btn && document.body.contains(btn)) { btn.innerHTML = html; btn.disabled = !rec(); }
      });
    }
    var qEl = document.getElementById('wtb-sup-q');
    qEl.oninput = draw;
    qEl.onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); save(); } if (e.key === 'Escape' && qEl.value) { e.preventDefault(); e.stopPropagation(); qEl.value = ''; draw(); } };
    document.getElementById('wtb-sup-clear').onclick = function () { qEl.value = ''; draw(); qEl.focus(); };
    draw();
    setTimeout(function () { if (document.getElementById('wtb-sup-q')) qEl.focus(); }, 50);
    wrap.querySelectorAll('[data-wtb-close]').forEach(function (b) { b.onclick = closeWtbModal; });
    wrap.querySelector('[data-wtb-back-prev]').onclick = function () { done(); if (o.onBack) o.onBack(); else closeWtbModal(); };
    document.getElementById('wtb-sup-save').onclick = save;
  }
  function closeWtbModal() {
    var m = document.getElementById('wtb-order-modal');
    if (m) m.remove();
  }
  function wtbModal(html) {
    closeWtbModal();
    var wrap = document.createElement('div');
    wrap.id = 'wtb-order-modal';
    wrap.className = 'wtb-modal-back';
    wrap.innerHTML = '<div class="wtb-modal" onclick="event.stopPropagation()">' + html + '</div>';
    wrap.addEventListener('click', function (e) { if (e.target === wrap) closeWtbModal(); });
    document.body.appendChild(wrap);
    return wrap;
  }
  function openOrderCard(id) {
    closeWtbModal();
    if (typeof openSupplyOrder === 'function') openSupplyOrder(Number(id));
    else if (typeof window.openSupplyOrder === 'function') window.openSupplyOrder(Number(id));
  }
  async function startOrder(lines) {
    if (!lines || !lines.length) return;
    var overrides = {};
    var baskets = new Map();
    var previousSubmission, requestId;
    function groupKey(group) { return group.supplier_id + ':' + group.contract_id; }
    function items() {
      return lines.map(function (l) { return linePayload(l, overrides[l.key]); });
    }
    wtbModal('<div class="wtb-modal-h"><h3>Создать заказы поставщикам</h3>' +
      '<button type="button" class="modal-close" data-wtb-close><i class="ti ti-x"></i></button></div>' +
      '<div class="wtb-modal-b">Готовим черновики…</div>');
    var preview;
    try {
      var res = await apiPost('/api/supply/what-to-buy/drafts', { dry_run: true, items: items() });
      if (!res || !res.ok) throw new Error((res && res.data && (res.data.message || res.data.error)) || 'Не удалось подготовить заказ');
      preview = res.data;
    } catch (e) {
      wtbModal('<div class="wtb-modal-h"><h3>Не удалось подготовить заказ</h3>' +
        '<button type="button" class="modal-close" data-wtb-close><i class="ti ti-x"></i></button></div>' +
        '<div class="wtb-modal-b">' + _esc((e && e.message) || e) + '</div>' +
        '<div class="wtb-modal-f"><button type="button" data-wtb-close>Закрыть</button></div>');
      bindModal();
      return;
    }
    renderPreview(preview);

    function renderPreview(p) {
      var groups = p.groups || [];
      var total = (p.items_count || lines.length) + Array.from(baskets.values()).reduce((n, b) => n + b.items.length, 0);
      var will = p.orders_count || 0;
      var html = '<div class="wtb-modal-h"><h3>Создать заказы поставщикам</h3>' +
        '<button type="button" class="modal-close" data-wtb-close><i class="ti ti-x"></i></button></div>';
      html += '<div class="wtb-modal-lead">' + total + ' выбранных позици' + (total === 1 ? 'я' : 'й') +
        (st.tree && st.tree.contract ? ' договора ' + _esc(st.tree.contract.number || '') : '') +
        ' будут разобраны на ' + will + ' черновик' + (will === 1 ? '' : (will >= 2 && will <= 4 ? 'а' : 'ов')) +
        '. Поставщику ничего не отправится.</div><div class="wtb-modal-b">';
      groups.forEach(function (g, idx) {
        html += '<div class="wtb-og' + (g.missing_supplier ? ' miss' : '') + '"><div class="ogh">' +
          '<b>' + (idx + 1) + '. Поставщик</b>' +
          '<span class="wtb-pill ' + (g.missing_supplier ? 'err' : 'buy') + '">' + (g.items_count + (baskets.get(groupKey(g))?.items.length || 0)) + '</span>' +
          '<span class="sp"></span><span class="s">' + _esc(g.contract_number || '') + ' · Куда: договор</span></div>';
        html += '<div class="wtb-supfield"><div class="wtb-supval">' +
          _esc(g.missing_supplier ? 'Не назначен' : (g.supplier_name || ('Поставщик #' + g.supplier_id))) +
          '</div><button type="button" class="wtb-link" data-wtb-pick-sup="' + idx + '">' +
          (g.missing_supplier ? 'Выбрать поставщика' : 'Сменить') + '</button></div>';
        (g.items || []).forEach(function (it) {
          var alias = (it.supplier_alias || '').trim();
          html += '<div class="wtb-oline"><div><b>' + _esc(it.name) + '</b> ×' + fmt(it.qty) +
            (it.unit ? ' ' + _esc(it.unit) : '') +
            '<div class="s">изделие: ' + (it.position_no != null ? 'поз. ' + _esc(it.position_no) + ' ' : '') +
            _esc(it.product_name || '') + '</div>' +
            '<div class="wtb-alias' + (alias ? '' : ' miss') + '">' +
              '<div class="ours">наше имя: ' + _esc(it.name || '') + '</div>' +
              (alias
                ? '<div class="pr">в прайсе: ' + _esc(alias) + '</div>'
                : '<div class="pr">выберите строку прайса</div>') +
              (it.supplier_id
                ? '<button type="button" class="wtb-link" data-wtb-pick-price="' + _esc(it.key) + '">' +
                  (alias ? 'сменить строку прайса' : 'каталог') + '</button>'
                : '') +
            '</div></div><div class="wtb-oline-r"><span class="wtb-num-buy">докупить ' + fmt(it.qty) + '</span>' +
            '<button type="button" class="wtb-link" data-wtb-pick-line="' + _esc(it.key) + '">' +
            (it.supplier_id ? 'сменить' : 'выбрать поставщика') + '</button></div></div>';
        });
        var extras = baskets.get(groupKey(g))?.items || [];
        extras.forEach(function (row) {
          html += '<div class="wtb-oline"><b>' + _esc(row.name) + '</b><span>' + fmt(row.qty) + ' ' + _esc(row.unit) + '</span></div>';
        });
        if (g.supplier_id) html += '<button type="button" class="btn btn-secondary" data-wtb-more="' + idx + '">Добавить ещё из прайса</button>';
        html += '</div>';
      });
      html += '</div><div class="wtb-modal-f"><button type="button" data-wtb-close>Отмена</button>';
      if (p.can_create) {
        html += '<button type="button" class="btn btn-primary" data-wtb-create>+ Создать ' + will +
          ' черновик' + (will === 1 ? '' : (will >= 2 && will <= 4 ? 'а' : 'ов')) + '</button>';
      } else {
        html += '<button type="button" class="btn btn-primary" disabled>Сначала назначьте поставщика</button>';
      }
      html += '</div>';
      var wrap = document.getElementById('wtb-order-modal');
      if (wrap) wrap.querySelector('.wtb-modal').innerHTML = html;
      bindModal(p, groups);
    }

    function bindModal(p, groups) {
      var box = document.getElementById('wtb-order-modal');
      if (!box) return;
      box.querySelectorAll('[data-wtb-close]').forEach(function (b) {
        b.onclick = function () { closeWtbModal(); };
      });
      var createBtn = box.querySelector('[data-wtb-create]');
      if (createBtn) {
        createBtn.onclick = async function () {
          createBtn.disabled = true;
          createBtn.textContent = 'Создаём…';
          try {
            var submission = { dry_run: false, items: items(), catalog_groups: Array.from(baskets.values()) };
            var encoded = JSON.stringify(submission);
            if (previousSubmission !== encoded) { previousSubmission = encoded; requestId = crypto.randomUUID(); }
            submission.request_id = requestId;
            var resC = await apiPost('/api/supply/what-to-buy/drafts', submission);
            if (!resC || !resC.ok) throw new Error((resC && resC.data && (resC.data.message || resC.data.error)) || 'Не удалось создать черновики');
            var result = resC.data;
            showCreated(result);
            st.selected = {};
            await refreshCurrent();
          } catch (e) {
            createBtn.disabled = false;
            createBtn.textContent = 'Повторить';
            if (typeof showToast === 'function') showToast((e && e.message) || String(e), 'error');
          }
        };
      }
      box.querySelectorAll('[data-wtb-pick-sup]').forEach(function (b) {
        b.onclick = function () {
          var g = groups[Number(b.getAttribute('data-wtb-pick-sup'))];
          if (g) pickSupplier(g.items || [], g.supplier_id, g.missing_supplier
            ? 'Выбрать поставщика'
            : 'Сменить поставщика', p);
        };
      });
      box.querySelectorAll('[data-wtb-more]').forEach(function (button) {
        button.onclick = () => pickPriceLine(null, groups[Number(button.dataset.wtbMore)]);
      });
      box.querySelectorAll('[data-wtb-pick-price]').forEach(function (button) {
        button.onclick = function () {
          for (const group of groups) {
            const line = group.items.find(row => row.key === button.dataset.wtbPickPrice);
            if (line) { pickPriceLine(line, group); break; }
          }
        };
      });
      box.querySelectorAll('[data-wtb-pick-line]').forEach(function (b) {
        b.onclick = function () {
          var key = b.getAttribute('data-wtb-pick-line');
          var item = null;
          (groups || []).forEach(function (g) {
            (g.items || []).forEach(function (it) { if (it.key === key) item = it; });
          });
          if (item) {
            pickSupplier([item], item.supplier_id, item.supplier_id
              ? 'Сменить поставщика для «' + item.name + '»'
              : 'Поставщик для «' + item.name + '»', p);
          }
        };
      });
    }


    function pickPriceLine(item, group) {
      const key = groupKey(group);
      window.openSupplyDraftBasket({
        supplierId: group.supplier_id, supplierName: group.supplier_name, target: item,
        existing: group.items.map(row => ({...row, name: row.supplier_alias || row.name})),
        extras: baskets.get(key)?.items || [], submitLabel: 'К составу заказа',
        async apply(alias, additional) {
          const choice = item && { supplier_id: group.supplier_id, supplier_alias: alias };
          const proposed = lines.map(line => linePayload(line, item && line.key === item.key ? choice : overrides[line.key]));
          const result = successfulPost(await apiPost('/api/supply/what-to-buy/drafts', { dry_run: true, items: proposed }));
          if (item) overrides[item.key] = choice;
          if (additional.length) baskets.set(key, {supplier_id: group.supplier_id, contract_id: group.contract_id, items: additional});
          else baskets.delete(key);
          renderPreview(result);
        }
      });
    }

    async function pickSupplier(targetItems, currentId, title, p) {
      openSupplierPicker({
        title: title || 'Выбрать поставщика',
        lead: 'Поиск по справочнику поставщиков. Разбивка черновиков пойдёт по выбранному.',
        currentId: currentId,
        onBack: function () { renderPreview(p); },
        onSave: function (rec) { applyPicked(rec); }
      });
      function applyPicked(rec) {
        var choice = Number(rec.id);
        var name = rec.name || '';
        const removed = (p.groups || []).filter(g => baskets.has(groupKey(g)) && Number(g.supplier_id) !== choice &&
          g.items.every(row => targetItems.some(target => target.key === row.key)));
        if (removed.length && !confirm('При смене поставщика дополнительные позиции из его прайса будут убраны. Продолжить?')) return;
        (targetItems || []).forEach(function (it) {
          var prev = overrideOf(overrides[it.key]);
          overrides[it.key] = { supplier_id: choice };
          // смена поставщика — алиас от другой пары (позиция, поставщик) не переносим
        });
        lines.forEach(function (l) {
          if ((targetItems || []).some(function (it) { return it.key === l.key; })) {
            l.supplier_id = choice;
            l.supplier_name = name;
            l.supplier_alias = '';
          }
        });
        apiPost('/api/supply/what-to-buy/drafts', { dry_run: true, items: items() }).then(function (res) {
          if (!res || !res.ok) throw new Error((res && res.data && (res.data.message || res.data.error)) || 'Не удалось обновить превью');
          removed.forEach(g => baskets.delete(groupKey(g)));
          renderPreview(res.data);
        }).catch(function (e) { if (typeof showToast === 'function') showToast((e && e.message) || String(e), 'error'); });
      }
    }

    function showCreated(result) {
      var orders = result.orders || [];
      var html = '<div class="wtb-modal-h"><h3>Черновики созданы</h3>' +
        '<button type="button" class="modal-close" data-wtb-close><i class="ti ti-x"></i></button></div>' +
        '<div class="wtb-modal-lead">Поставщику ничего не отправлялось. Письмо и перевод дальше — из карточки заказа.</div>' +
        '<div class="wtb-modal-b">';
      orders.forEach(function (o) {
        html += '<button type="button" class="wtb-created" data-open-ord="' + o.id + '">' +
          _esc(o.order_label) + ' · ' + _esc(o.supplier_name || '') + ' · ' + o.items_count +
          ' позиц. · ' + _esc(o.contract_number || '') + '</button>' +
          '<button type="button" class="btn btn-secondary" data-extend-ord="' + o.id + '">Добавить ещё из прайса</button>';
      });
      html += '</div><div class="wtb-modal-f"><button type="button" data-wtb-close>Закрыть</button></div>';
      var wrap = document.getElementById('wtb-order-modal');
      wrap.querySelector('.wtb-modal').innerHTML = html;
      wrap.querySelectorAll('[data-wtb-close]').forEach(function (b) { b.onclick = closeWtbModal; });
      wrap.querySelectorAll('[data-extend-ord]').forEach(function (b) {
        b.onclick = () => window.openExistingSupplyDraftBasket(Number(b.dataset.extendOrd), (order, added) => {
          const row = orders.find(o => o.id === order.id);
          row.items_count = order.items.length + added;
          if (wrap.isConnected) showCreated(result);
        });
      });
      wrap.querySelectorAll('[data-open-ord]').forEach(function (b) {
        b.onclick = function () { openOrderCard(b.getAttribute('data-open-ord')); };
      });
    }
  }

  function bind() {
    var root = st.container.querySelector('.wtb-root');
    if (!root) return;
    if (st.view === 'suppliers') bindSuppliers(root);
    if (st.view === 'utm') {
      root.querySelectorAll('[data-part]').forEach(function (el) { el.indeterminate = true; });
      root.addEventListener('change', function (e) { handleUtmChange(e); });
      var us = root.querySelector('[data-utm-search]');
      if (us) us.addEventListener('input', function (e) { st.utm.q = e.target.value || ''; renderKeepScroll(); });
    }
    root.addEventListener('click', function (e) {
      if (handleLinkClick(e)) return;
      if (st.view === 'suppliers' && handleSupplierClick(e)) return;
      if (st.view === 'utm' && handleUtmClick(e)) return;
      if (handleProcurementClick(e)) return;
      var viewBtn = e.target.closest('[data-wtb-view]');
      if (viewBtn) { e.preventDefault(); setView(viewBtn.getAttribute('data-wtb-view')).catch(actionError); return; }
      var cbtn = e.target.closest('[data-wtb-contract]');
      if (cbtn) { e.preventDefault(); openContract(Number(cbtn.getAttribute('data-wtb-contract'))).catch(actionError); return; }
      var legacy = e.target.closest('[data-wtb-legacy]');
      if (legacy) {
        e.preventDefault();
        localStorage.setItem(LS, '0');
        if (typeof loadSupplyShopping === 'function') loadSupplyShopping();
        return;
      }
      if (e.target.closest('.wtb-check') || e.target.closest('.wtb-order-btn') || e.target.closest('.wtb-orderbar')) {
        return;
      }
      var open = e.target.closest('[data-wtb-open]');
      if (open && (e.target.closest('.wtb-ch') || e.target.closest('.rh'))) {
        var id = open.getAttribute('data-wtb-open');
        st.open[id] = !open.classList.contains('open');
        open.classList.toggle('open', st.open[id]);
        var heading = open.querySelector('.wtb-heading-toggle');
        if (heading) heading.setAttribute('aria-expanded', String(st.open[id]));
      }
    });
    root.querySelectorAll('[data-wtb-line]').forEach(function (el) {
      el.addEventListener('change', function () {
        toggleLine(el.getAttribute('data-wtb-line'), el.checked);
        render();
      });
    });
    root.querySelectorAll('[data-wtb-line-group]').forEach(function (el) {
      if (el.getAttribute('data-indeterminate') === '1') el.indeterminate = true;
      el.addEventListener('change', function () {
        toggleGroup(el.getAttribute('data-wtb-line-group'), el.checked);
        render();
      });
    });
    var orderSel = root.querySelector('[data-wtb-order-sel]');
    if (orderSel) orderSel.addEventListener('click', function () { startOrder(selectedLines()); });
    var clearBtn = root.querySelector('[data-wtb-clear]');
    if (clearBtn) clearBtn.addEventListener('click', function () { st.selected = {}; render(); });
    var supSel = root.querySelector('[data-wtb-sup-sel]');
    if (supSel) supSel.addEventListener('click', function () { assignSupplier(selectedLines()); });
    root.querySelectorAll('[data-wtb-sup-line]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var line = findLine(btn.getAttribute('data-wtb-sup-line'));
        if (line) assignSupplier([line]);
      });
    });
    root.querySelectorAll('[data-wtb-order-one]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var line = findLine(btn.getAttribute('data-wtb-order-one'));
        if (line) startOrder([line]);
      });
    });
    root.querySelectorAll('[data-wtb-order-group]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-wtb-order-group');
        var row = currentItems().filter(function (r) { return (r.id || ('ci:' + r.contract_item_id)) === id; })[0];
        if (row) startOrder(collectOrderable([row]));
      });
    });
    var search = root.querySelector('[data-wtb-search]');
    if (search) {
      search.addEventListener('input', function () {
        st.q = search.value || '';
        render();
        var again = st.container.querySelector('[data-wtb-search]');
        if (again) { again.focus(); again.setSelectionRange(st.q.length, st.q.length); }
      });
    }
    var drafts = root.querySelector('[data-wtb-drafts]');
    if (drafts) {
      drafts.addEventListener('change', function () {
        st.includeDrafts = !!drafts.checked;
        setView('in_transit').catch(actionError);
      });
    }
  }

  function positionText(n) {
    var a = Math.abs(n) % 100, b = a % 10;
    return n + ' ' + (a > 10 && a < 20 ? 'позиций' : b === 1 ? 'позиция' : b > 1 && b < 5 ? 'позиции' : 'позиций');
  }

  // v2.46.353: основное название — привязанная модель; name остаётся текстом договора.
  function contractOriginalNameHtml(row) {
    if (!row || !row.model_id || !row.model_display_name || !row.contract_name_differs) return '';
    var original = row.contract_item_name != null ? row.contract_item_name : row.name;
    return '<span class="contract-original-name">По договору: ' + _esc(original || '') + '</span>';
  }

  function productName(row) {
    if (row.model_id && row.model_display_name) return row.model_display_name;
    var name = row.name || row.model_article || 'Позиция договора';
    var article = String(row.model_article || '').toLowerCase().replace(/[\s._-]/g, '');
    var split = name.lastIndexOf(' · ');
    if (article && split > 0 &&
        name.slice(split + 3).toLowerCase().replace(/[\s._-]/g, '') === article &&
        name.slice(0, split).toLowerCase().replace(/[\s._-]/g, '').includes(article)) {
      name = name.slice(0, split);
    }
    return /^(ЩУ|ШУ)/i.test(row.model_article || name) && !/щит/i.test(name) ? 'Щит управления ' + name : name;
  }

  function summaryOf(items) {
    var out = { lines: 0, stock_lines: 0, in_transit_lines: 0, to_buy_lines: 0, unreserved_lines: 0, production_allocated_products: 0 };
    (items || []).forEach(function (r) {
      if (Number(r.production_allocated_qty) > 0) out.production_allocated_products++;
      (r.children && r.children.length ? r.children : [{ stock_allocated: r.stock_qty, in_transit_allocated: r.in_transit_qty, to_buy: r.to_buy_qty }]).forEach(function (c) {
        out.lines++;
        if (Number(c.stock_allocated) > 0) out.stock_lines++;
        if (Number(c.in_transit_allocated) > 0) out.in_transit_lines++;
        if (Number(c.to_buy) > 0) out.to_buy_lines++;
        if (Number(c.stock_available_to_reserve) > 0) out.unreserved_lines++;
      });
    });
    return out;
  }

  function lineMatchesFilter(c) {
    return st.componentFilter === 'all' ||
      st.componentFilter === 'stock' && Number(c.stock_allocated || c.stock_qty) > 0 ||
      st.componentFilter === 'transit' && Number(c.in_transit_allocated || c.in_transit_qty) > 0 ||
      st.componentFilter === 'buy' && Number(c.to_buy != null ? c.to_buy : c.to_buy_qty) > 0;
  }

  function visibleChildren(row) {
    var productMatches = matchQ([row.name, row.model_article, row.model_display_name || ''].join(' '));
    return (row.children || []).filter(function (c) {
      return lineMatchesFilter(c) && (productMatches || matchQ(c.name + ' ' + (c.sku || '')));
    });
  }

  function lineStatus(row, ch) {
    if (row.historical) return 'Отправлено';
    if (ch.inactive || ch.status === 'inactive_bom') return 'Ошибка состава';
    if (Number(ch.to_buy) > 0 && ch.to_order != null && Number(ch.to_order) <= 0 && (ch.drafts || []).length) return 'В черновике';
    if (Number(ch.to_buy) > 0) return 'Нужно купить';
    if (Number(ch.in_transit_allocated) > 0) return 'Заказано · в пути';
    if (Number(ch.stock_available_to_reserve) > 0 || ch.in_stock_not_reserved) return 'Есть на складе';
    if (Number(ch.reserved_qty) > 0 || ch.status === 'reserved') return 'Зарезервировано';
    if (Number(ch.issued_qty) > 0 && Number(ch.remaining_need) === 0) {
      return 'Выдано в работу' + ((ch.issued_work_ids || []).length ? ' ' + ch.issued_work_ids.map(function (id) { return '№' + id; }).join(', ') : '');
    }
    if (Number(row.production_allocated_qty) > 0 && Number(ch.need) === 0) return 'Учтено в изделии';
    if (Number(ch.need) === 0) return 'Сейчас не требуется';
    return 'Проверить данные';
  }

  function summaryCards(summary) {
    return '<div class="wtb-summary">' + [
      ['stock', 'Есть на складе', summary.stock_lines, 'ti-building-warehouse'],
      ['transit', 'Заказано / в пути', summary.in_transit_lines, 'ti-truck'],
      ['buy', 'Нужно купить', summary.to_buy_lines, 'ti-shopping-cart']
    ].map(function (v) {
      var neutral = v[0] === 'buy' && !Number(v[2]) ? ' wtb-zero' : '';
      return '<button type="button" class="wtb-summary-card ' + v[0] + neutral + (st.componentFilter === v[0] ? ' on' : '') +
        '" data-wtb-filter="' + v[0] + '" aria-pressed="' + (st.componentFilter === v[0]) + '"><span class="label"><i class="ti ' + v[3] + '"></i>' + v[1] +
        '</span><strong>' + Number(v[2] || 0) + '</strong><small>позиций</small></button>';
    }).join('') + '</div>';
  }

  function componentTable(row, children, inBundle) {
    return '<table class="wtb-comp"><thead><tr><th></th><th>Комплектующее</th><th class="wtb-th-ns">Нужно / склад</th><th>В пути</th><th>Купить</th><th>Поставщик</th><th>Действие</th></tr></thead><tbody>' + children.map(function (c) { return childRow(row, c, inBundle); }).join('') + '</tbody></table>';
  }

  function productComponents(row) {
    var children = visibleChildren(row), grouped = {}, byNode = {};
    children.forEach(function (c) {
      if (c.body_bundle_id) (grouped[c.body_bundle_id] = grouped[c.body_bundle_id] || []).push(c);
      else (byNode[c.bom_node || ''] = byNode[c.bom_node || ''] || []).push(c);
    });
    function renderNode(key) {
      var parts = byNode[key] || [];
      var html = parts.length ? componentTable(row, parts, false) : '';
      (row.bom_nodes || []).filter(function (n) { return n.parent === key; }).forEach(function (n) {
        var inner = renderNode(n.key);
        if (!inner && st.componentFilter !== 'all') return;
        var missing = Math.max(0, Number(n.need) - Number(n.on_stock));
        var info = n.need > 0 ? ('На складе ' + fmt(n.on_stock) + ' из ' + fmt(n.need) + ' шт.' +
          (missing > 0 ? ' · собрать ' + fmt(missing) + ' шт.' : '')) : '';
        html += '<details class="wtb-bom-node"><summary><strong>' + _esc(n.name || n.article) + '</strong>' +
          (info ? '<span>' + info + '</span>' : '') + '</summary>' +
          (inner || '<div class="wtb-empty">Состав узла не указан</div>') + '</details>';
      });
      return html;
    }
    var html = renderNode('');
    Object.keys(grouped).forEach(function (id) {
      var bundle = grouped[id][0].body_bundle, members = (row.children || []).filter(function (c) { return Number(c.body_bundle_id) === Number(id); });
      var buy = members.filter(function (c) { return Number(c.to_buy) > 0; }).length;
      html += '<div class="wtb-body-bundle"><details><summary><i class="ti ti-box"></i><strong>Корпус ' + _esc(bundle.designation || bundle.name) + ' — ' + _esc(bundle.supplier_name || 'УТМ') +
        '</strong><span>' + positionText(members.length) + (buy ? ' · купить ' + buy + ' поз.' : '') + '</span></summary>' + componentTable(row, members, true) + '</details><div class="wtb-bundle-actions">';
      if (members.some(function (c) { return toOrder(c) > 0; })) html += '<button type="button" class="wtb-order-btn" data-wtb-order-bundle="' + row.contract_item_id + ':' + id + '">Заказать корпус</button>';
      if (members.some(function (c) { return recordedLine(row, c); })) html += '<button type="button" class="wtb-order-btn wtb-manual-btn" data-wtb-record-bundle="' + row.contract_item_id + ':' + id + '">Уже заказали</button>';
      html += '<button type="button" class="wtb-link" data-wtb-mfg="' + id + '">Чертежи корпуса' + ((bundle.files || []).length ? ' · ' + bundle.files.length : '') + '</button></div></div>';
    });
    return html;
  }

  function recordedLine(row, child) {
    var buy = Number(child ? child.to_buy : row.to_buy_qty) || 0;
    var incoming = Number(child && child.in_transit_without_item) || 0;
    if (buy + incoming <= 0) return null;
    return Object.assign(orderableLine(row, child), {
      qty: buy,
      invoiceQty: Number((buy + incoming).toFixed(6))
    });
  }

  function manualLines(items) {
    return (items || []).flatMap(function (row) {
      return (row.children && row.children.length ? row.children : [null])
        .map(function (child) { return recordedLine(row, child); }).filter(Boolean);
    });
  }

  function aggregatePurchases(items) {
    var groups = {};
    (items || []).forEach(function (r) {
      var children = r.children && r.children.length ? r.children : [null];
      children.forEach(function (c) {
        var line = orderableLine(r, c), bundle = c && c.body_bundle;
        var key = bundle ? 'body:' + bundle.id : c && c.component_id ? 'component:' + c.component_id + ':' + (c.unit || '') : 'item:' + r.contract_item_id;
        var group = groups[key] || (groups[key] = { key: key, name: bundle ? 'Корпус ' + (bundle.designation || bundle.name) + ' — ' + (bundle.supplier_name || 'УТМ') : line.name,
          unit: bundle ? 'поз.' : line.unit, bundle: bundle || null, need: 0, stock: 0, incoming: 0, buy: 0, refs: [], orderable: [], manual: [] });
        var need = Number(c ? c.need : r.direct_need || r.qty) || 0, stock = Number(c ? c.stock_allocated : r.stock_qty) || 0;
        var incoming = Number(c ? c.in_transit_allocated : r.in_transit_qty) || 0, buy = Number(c ? c.to_buy : r.to_buy_qty) || 0;
        group.need += bundle ? 1 : need; group.stock += bundle ? Number(stock > 0) : stock;
        group.incoming += bundle ? Number(incoming > 0) : incoming; group.buy += bundle ? Number(buy > 0) : buy;
        group.refs.push({ row: r, child: c, line: line, buy: buy });
        if (line.qty > 0) group.orderable.push(line);
        var recorded = recordedLine(r, c);
        if (recorded) group.manual.push(recorded);
      });
    });
    return Object.keys(groups).map(function (k) { return groups[k]; }).filter(function (g) { return g.buy > 0 && matchQ(g.name + ' ' + g.refs.map(function (r) { return r.row.name + ' ' + r.row.contract_number; }).join(' ')); });
  }

  function actionError(error) {
    var message = (error && error.message) || String(error);
    if (typeof showToast === 'function') showToast(message, 'error');
    else if (st.container) st.container.insertAdjacentHTML('afterbegin', '<div class="wtb-action-error" role="alert">' + _esc(message) + '</div>');
  }

  function scrollSnapshot() {
    var snaps = [{ el: null, top: window.scrollY || 0 }];
    var n = st.container && st.container.parentElement;
    while (n && n !== document.body && n !== document.documentElement) {
      if (n.scrollHeight > n.clientHeight && n.scrollTop > 0) snaps.push({ el: n, top: n.scrollTop });
      n = n.parentElement;
    }
    if (st.container && st.container.scrollTop > 0) snaps.push({ el: st.container, top: st.container.scrollTop });
    return snaps;
  }
  function restoreScroll(snaps) {
    snaps.forEach(function (s) {
      if (s.el) s.el.scrollTop = s.top;
      else try { window.scrollTo({ top: s.top, behavior: 'instant' }); } catch (e) { window.scrollTo(0, s.top); }
    });
  }
  async function refreshCurrent() {
    var view = st.view, contractId = st.contractId, seq = st.loadSeq, turn = ++st.refreshSeq;
    // «По поставщикам» — один запрос: в нём и договоры, и все изделия.
    var landing = (view === 'suppliers' || view === 'utm') ? null : await wtbGet(), tree = null;
    if (contractId) tree = await wtbGet({ contract_id: contractId });
    else if (view === 'list' || view === 'products' || view === 'suppliers' || view === 'utm') tree = await wtbGet({ view: 'products' });
    // Пока грузили, человек мог уйти на другой договор/вкладку — не затираем его выбор.
    if (turn !== st.refreshSeq || seq !== st.loadSeq || view !== st.view || contractId !== st.contractId) return;
    if (landing) st.landing = landing;
    if (tree) st.tree = tree;
    var snaps = scrollSnapshot(); // после загрузки: пока ждали, человек мог прокрутить
    render();
    restoreScroll(snaps);
    requestAnimationFrame(function () { restoreScroll(snaps); });
  }

  function successfulPost(response) {
    if (!response || !response.ok) throw new Error((response && response.data && (response.data.message || response.data.error)) || 'Не удалось выполнить действие');
    return response.data;
  }

  function modalCloseButtons(box) {
    box.querySelectorAll('[data-wtb-close]').forEach(function (b) { b.onclick = closeWtbModal; });
  }

  function bundleLines(value, manual) {
    var parts = String(value || '').split(':'), row = currentItems().find(function (r) { return Number(r.contract_item_id) === Number(parts[0]); });
    if (!row) return [];
    var children = (row.children || []).filter(function (c) { return Number(c.body_bundle_id) === Number(parts[1]); });
    var clone = Object.assign({}, row, { children: children });
    return manual ? manualLines([clone]) : collectOrderable([clone]);
  }

  function handleProcurementClick(e) {
    var b = e.target.closest('[data-wtb-filter],[data-wtb-destination],[data-wtb-record-one],[data-wtb-record-group],[data-wtb-record-bundle],[data-wtb-order-bundle],[data-wtb-record-aggregate],[data-wtb-order-aggregate],[data-wtb-reserve],[data-wtb-arrival],[data-wtb-arrival-file],[data-wtb-mfg]');
    if (!b) return false;
    e.preventDefault(); e.stopPropagation();
    if (b.hasAttribute('data-wtb-filter')) {
      st.componentFilter = b.getAttribute('data-wtb-filter');
      currentItems().forEach(function (r) { if (visibleChildren(r).length) st.open[r.id || ('ci:' + r.contract_item_id)] = true; });
      render(); return true;
    }
    if (b.hasAttribute('data-wtb-destination')) {
      var dest = b.getAttribute('data-wtb-destination').split(':');
      openContract(Number(dest[0]), Number(dest[1])).catch(actionError); return true;
    }
    if (b.hasAttribute('data-wtb-mfg')) {
      if (typeof openMfgItem === 'function') openMfgItem(Number(b.getAttribute('data-wtb-mfg')));
      return true;
    }
    if (b.hasAttribute('data-wtb-reserve')) {
      var iid = Number(b.getAttribute('data-wtb-reserve'));
      var row = currentItems().find(function (r) { return Number(r.contract_item_id) === iid; });
      if (row) startReserve(row, Number(b.getAttribute('data-component')) || null).catch(actionError);
      return true;
    }
    if (b.hasAttribute('data-wtb-arrival')) {
      var itemId = Number(b.getAttribute('data-wtb-arrival'));
      var product = currentItems().find(function (r) { return Number(r.contract_item_id) === itemId; });
      var child = product && product.children.find(function (c) { return Number(c.component_id) === Number(b.getAttribute('data-component')); });
      if (child) startArrival(product, child).catch(actionError);
      return true;
    }
    if (b.hasAttribute('data-wtb-arrival-file')) {
      if (typeof openSupplyInvoiceFile === 'function') openSupplyInvoiceFile(Number(b.getAttribute('data-wtb-arrival-file')));
      return true;
    }
    var lines = [], ordering = false;
    if (b.hasAttribute('data-wtb-record-one')) lines = manualLines(currentItems()).filter(function (l) { return l.key === b.getAttribute('data-wtb-record-one'); });
    if (b.hasAttribute('data-wtb-record-group')) {
      var group = currentItems().filter(function (r) { return (r.id || ('ci:' + r.contract_item_id)) === b.getAttribute('data-wtb-record-group'); });
      lines = manualLines(group);
    }
    if (b.hasAttribute('data-wtb-record-bundle')) lines = bundleLines(b.getAttribute('data-wtb-record-bundle'), true);
    if (b.hasAttribute('data-wtb-order-bundle')) { lines = bundleLines(b.getAttribute('data-wtb-order-bundle'), false); ordering = true; }
    if (b.hasAttribute('data-wtb-record-aggregate') || b.hasAttribute('data-wtb-order-aggregate')) {
      var key = b.getAttribute('data-wtb-record-aggregate') || b.getAttribute('data-wtb-order-aggregate');
      var aggregate = aggregatePurchases(currentItems()).find(function (g) { return g.key === key; });
      ordering = b.hasAttribute('data-wtb-order-aggregate');
      if (aggregate) lines = ordering ? aggregate.orderable : aggregate.manual;
    }
    if (lines.length) (ordering ? startOrder(lines) : startRecorded(lines)).catch(actionError);
    return true;
  }

  // ── v2.46.342: модалка «Резерв под изделие» — выбор позиций и количества ──
  var rsv = null;

  function rsvNum(v) { var x = Number(String(v == null ? '' : v).replace(',', '.')); return isFinite(x) ? x : 0; }
  function rsvRound(v) { return Math.round(v * 1000) / 1000; }
  function rsvNorm(s) { return String(s == null ? '' : s).toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim(); }
  function rsvPlural(n, one, few, many) {
    var a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return many;
    if (b === 1) return one;
    if (b > 1 && b < 5) return few;
    return many;
  }

  function reserveRowsFromPreview(preview, row, componentId) {
    var children = (row && row.children) || [];
    return ((preview && preview.items) || []).map(function (it, idx) {
      var ch = children.find(function (c) { return Number(c.component_id) === Number(it.component_id); }) || {};
      var available = rsvNum(it.available != null ? it.available : it.qty);
      var need = rsvNum(it.need != null ? it.need : (ch.remaining_need != null ? ch.remaining_need : ch.need));
      if (!(need > 0)) need = available;
      need = Math.max(need, available);
      var free = it.free != null ? rsvNum(it.free) : Math.max(available, rsvNum(ch.stock_free));
      if (available + 1e-9 < need) free = available;
      free = Math.max(free, available);
      var max = rsvRound(Math.min(need, free, available));
      return {
        component_id: Number(it.component_id), name: it.name || ch.name || '', sku: it.sku || ch.sku || '',
        unit: it.unit || ch.unit || 'шт.', need: rsvRound(need), free: rsvRound(free), available: rsvRound(available),
        max: max, qty: max, checked: max > 0, partial: free + 1e-9 < need, order: idx
      };
    }).filter(function (r) { return !componentId || r.component_id === Number(componentId); });
  }

  function reserveSorted(rows) {
    return rows.slice().sort(function (a, b) { return (b.partial - a.partial) || (a.order - b.order); });
  }

  function reserveVisible(rows, filter, q) {
    var query = rsvNorm(q);
    return reserveSorted(rows).filter(function (r) {
      if (filter === 'full' && r.partial) return false;
      if (filter === 'partial' && !r.partial) return false;
      if (query && rsvNorm(r.name + ' ' + r.sku).indexOf(query) < 0) return false;
      return true;
    });
  }

  function reserveEffective(r) { return r.checked ? Math.max(0, Math.min(rsvNum(r.qty), r.max)) : 0; }

  function reserveAfter(r) {
    var take = reserveEffective(r);
    var after = rsvRound(Math.max(0, r.free - take));
    var zero = take > 0 && after <= 1e-9;
    return { free: r.free, after: after, zero: zero, badge: zero ? (r.partial ? 'short' : 'zero') : '' };
  }

  function reserveSummary(rows) {
    var sel = rows.filter(function (r) { return reserveEffective(r) > 0; });
    var units = rsvRound(sel.reduce(function (s, r) { return s + reserveEffective(r); }, 0));
    var left = rows.map(function (r) { return { r: r, left: rsvRound(r.need - reserveEffective(r)) }; })
      .filter(function (x) { return x.left > 1e-9; });
    var leftUnits = rsvRound(left.reduce(function (s, x) { return s + x.left; }, 0));
    var text = '';
    if (left.length === 1) text = 'После резерва к закупке останется 1 позиция (' + left[0].r.name + ' — ' + fmt(left[0].left) + ' ' + unit(left[0].r.unit) + ')';
    else if (left.length > 1) text = 'После резерва к закупке останется ' + left.length + ' ' + rsvPlural(left.length, 'позиция', 'позиции', 'позиций') + ' (' + fmt(leftUnits) + ' ' + (left.every(function (x) { return unit(x.r.unit) === unit(left[0].r.unit); }) ? unit(left[0].r.unit) : 'ед.') + ')';
    return { selected: sel.length, total: rows.length, units: units, leftPositions: left.length, leftUnits: leftUnits, leftText: text,
      main: 'Выбрано: ' + sel.length + ' из ' + rows.length + ' ' + rsvPlural(rows.length, 'позиции', 'позиций', 'позиций') + ' · ' + fmt(units) + ' ед. в резерв' };
  }

  function reservePayload(base, rows) {
    var items = rows.filter(function (r) { return reserveEffective(r) > 0; })
      .map(function (r) { return { component_id: r.component_id, qty: rsvRound(reserveEffective(r)) }; });
    return Object.assign({}, base, { dry_run: false, items: items });
  }

  function rsvStockHtml(r) {
    var a = reserveAfter(r);
    if (a.badge === 'zero') return '<span class="rsv-badge-zero">' + fmt(a.free) + ' → 0 (под ноль)</span>';
    if (a.badge === 'short') return '<span class="rsv-badge-short">' + fmt(a.free) + ' → 0</span>';
    return '<span class="rsv-stock-free' + (a.free > 0 ? '' : ' is-empty') + '">' + fmt(a.free) + '</span><span class="rsv-arrow">→</span><span class="rsv-after">ост. ' + fmt(a.after) + '</span>';
  }

  function rsvRowHtml(r) {
    var u = unit(r.unit);
    var short = rsvRound(r.need - r.free);
    return '<tr class="' + (r.partial ? 'rsv-partial' : '') + (r.checked ? '' : ' rsv-off') + '" data-rsv-row="' + r.component_id + '">' +
      '<td class="rsv-c"><input type="checkbox" class="rsv-cb' + (r.partial ? ' warn' : '') + '" data-rsv-check="' + r.component_id + '" aria-label="Резервировать: ' + _esc(r.name) + '"' + (r.checked ? ' checked' : '') + '></td>' +
      '<td class="rsv-name-cell"><div class="rsv-name">' + _esc(r.name) + '</div>' +
        (r.sku && rsvNorm(r.name).indexOf(rsvNorm(r.sku)) < 0 ? '<div class="rsv-sku">' + _esc(r.sku) + '</div>' : '') +
        (r.partial ? '<div class="rsv-note">На складе не хватает ' + fmt(short) + ' ' + u + ' — они останутся в «Что закупить»</div>' : '') + '</td>' +
      '<td class="rsv-num rsv-need">' + fmt(r.need) + ' ' + u + '</td>' +
      '<td class="rsv-num rsv-stock" data-rsv-stock="' + r.component_id + '">' + rsvStockHtml(r) + '</td>' +
      '<td class="rsv-num"><label class="rsv-qty' + (r.partial ? ' partial' : '') + (r.checked ? '' : ' off') + '"><input type="number" inputmode="decimal" min="0" max="' + r.max + '" step="any" data-rsv-qty="' + r.component_id + '" value="' + fmt(r.qty).replace(',', '.') + '" aria-label="В резерв: ' + _esc(r.name) + '"><span class="rsv-unit">' + u + '</span></label></td>' +
      '</tr>';
  }

  function rsvFind(id) { return rsv.rows.find(function (r) { return r.component_id === Number(id); }); }

  function rsvRenderTable() {
    var box = rsv.box;
    var vis = reserveVisible(rsv.rows, rsv.filter, rsv.q);
    var tb = box.querySelector('[data-rsv-tbody]');
    tb.innerHTML = vis.length ? vis.map(rsvRowHtml).join('') : '<tr><td colspan="5" class="rsv-empty">Ничего не найдено</td></tr>';
    rsvSyncHead();
  }

  function rsvSyncHead() {
    var box = rsv.box;
    var vis = reserveVisible(rsv.rows, rsv.filter, rsv.q);
    var all = box.querySelector('[data-rsv-all]');
    var on = vis.filter(function (r) { return r.checked; }).length;
    if (all) { all.checked = vis.length > 0 && on === vis.length; all.indeterminate = on > 0 && on < vis.length; all.disabled = !vis.length; }
    box.querySelectorAll('[data-rsv-filter]').forEach(function (b) {
      var active = b.getAttribute('data-rsv-filter') === rsv.filter;
      b.classList.toggle('active', active); b.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    rsvSyncFooter();
  }

  function rsvSyncFooter() {
    var s = reserveSummary(rsv.rows);
    var box = rsv.box;
    box.querySelector('[data-rsv-main]').textContent = s.main;
    var sub = box.querySelector('[data-rsv-sub]');
    sub.textContent = s.leftText; sub.hidden = !s.leftText;
    var btn = box.querySelector('[data-confirm-reserve]');
    btn.textContent = 'Зарезервировать (' + s.selected + ')';
    btn.disabled = s.selected === 0 || rsv.busy;
  }

  function rsvSyncRow(r) {
    var tr = rsv.box.querySelector('[data-rsv-row="' + r.component_id + '"]');
    if (!tr) return;
    tr.querySelector('[data-rsv-stock]').innerHTML = rsvStockHtml(r);
    var cb = tr.querySelector('[data-rsv-check]'); cb.checked = r.checked;
    tr.classList.toggle('rsv-off', !r.checked);
    var lab = tr.querySelector('.rsv-qty'); lab.classList.toggle('off', !r.checked);
    var inp = tr.querySelector('[data-rsv-qty]');
    if (document.activeElement !== inp) inp.value = fmt(r.qty).replace(',', '.');
  }

  function rsvBind() {
    var box = rsv.box;
    // .wtb-modal гасит всплытие (onclick=stopPropagation), поэтому слушаем фазу перехвата
    box.addEventListener('click', function (e) {
      var f = e.target.closest('[data-rsv-filter]');
      if (f) { rsv.filter = f.getAttribute('data-rsv-filter'); rsvRenderTable(); }
    }, true);
    box.addEventListener('input', function (e) {
      var t = e.target;
      if (t.matches('[data-rsv-search]')) { rsv.q = t.value; rsvRenderTable(); return; }
      if (t.matches('[data-rsv-qty]')) {
        var r = rsvFind(t.getAttribute('data-rsv-qty')); if (!r) return;
        var raw = String(t.value).replace(',', '.');
        if (raw === '' || raw === '-' ) { r.qty = 0; r.checked = false; rsvSyncRow(r); rsvSyncHead(); return; }
        var v = Number(raw);
        if (!isFinite(v)) return;
        if (v > r.max) { v = r.max; t.value = String(v); }
        if (v < 0) { v = 0; t.value = '0'; }
        r.qty = rsvRound(v);
        r.checked = r.qty > 0;
        rsvSyncRow(r); rsvSyncHead();
      }
    }, true);
    box.addEventListener('change', function (e) {
      var t = e.target;
      if (t.matches('[data-rsv-qty]')) {
        var r0 = rsvFind(t.getAttribute('data-rsv-qty')); if (!r0) return;
        t.value = fmt(r0.qty).replace(',', '.');
        return;
      }
      if (t.matches('[data-rsv-check]')) {
        var r = rsvFind(t.getAttribute('data-rsv-check')); if (!r) return;
        r.checked = t.checked;
        if (r.checked && !(r.qty > 0)) r.qty = r.max;
        rsvSyncRow(r); rsvSyncHead();
        return;
      }
      if (t.matches('[data-rsv-all]')) {
        var vis = reserveVisible(rsv.rows, rsv.filter, rsv.q);
        var on = t.checked;
        vis.forEach(function (r) { r.checked = on; if (on && !(r.qty > 0)) r.qty = r.max; });
        rsvRenderTable();
      }
    }, true);
  }

  function reserveModalHtml(row, preview) {
    var contract = (row && row.contract_number) || preview.contract_number || '';
    var name = row ? productName(row) : (preview.item_name || '');
    var series = Number((row && row.qty) || preview.item_qty) || 0;
    var n = rsv.rows.length;
    var full = rsv.rows.filter(function (r) { return !r.partial; }).length;
    var partial = n - full;
    var sub = '<strong>' + _esc(name) + '</strong>' +
      (series > 1 ? '<span class="rsv-dot">•</span><span>Серия × ' + fmt(series) + ' ' + unit((row && row.unit) || preview.item_unit) + '</span>' : '') +
      '<span class="rsv-dot">•</span><span>' + n + ' ' + rsvPlural(n, 'позиция', 'позиции', 'позиций') + ' со склада</span>';
    return '<section class="rsv-modal" role="dialog" aria-modal="true" aria-labelledby="rsv-title">' +
      '<div class="rsv-head"><div class="rsv-head-top"><div class="rsv-title-block">' +
        '<h3 id="rsv-title" class="rsv-title">Резерв под изделие' + (contract ? ' <span class="rsv-contract">' + _esc(contract) + '</span>' : '') + '</h3>' +
        '<div class="rsv-sub">' + sub + '</div></div>' +
        '<button type="button" class="rsv-close" data-wtb-close aria-label="Закрыть">✕</button></div>' +
      (n ? '<div class="rsv-toolbar"><div class="rsv-pills" role="group" aria-label="Фильтр позиций">' +
        '<button type="button" class="rsv-pill all" data-rsv-filter="all">Все <span class="cnt">' + n + '</span></button>' +
        '<button type="button" class="rsv-pill ok" data-rsv-filter="full">✓ Хватает полностью <span class="cnt">' + full + '</span></button>' +
        '<button type="button" class="rsv-pill warn" data-rsv-filter="partial">⚠ Частично <span class="cnt">' + partial + '</span></button>' +
        '</div><label class="rsv-search"><span aria-hidden="true">🔍</span><input type="search" data-rsv-search placeholder="Поиск позиции…" aria-label="Поиск позиции"></label></div>' : '') +
      '</div>' +
      '<div class="rsv-table-wrap">' + (n ?
        '<table class="rsv-table"><thead><tr>' +
          '<th class="rsv-c"><input type="checkbox" class="rsv-cb" data-rsv-all aria-label="Выбрать все"></th>' +
          '<th>Комплектующая</th><th class="rsv-num">Нужно</th><th class="rsv-num">Свободно → после</th><th class="rsv-num">В резерв</th>' +
        '</tr></thead><tbody data-rsv-tbody></tbody></table>' :
        '<div class="wtb-empty rsv-empty-all">Всё доступное уже закреплено. Новый резерв не требуется.</div>') + '</div>' +
      '<div class="wtb-action-error rsv-error" role="alert" data-reserve-error hidden></div>' +
      '<div class="rsv-foot"><div class="rsv-summary">' + (n ? '<div class="rsv-main" data-rsv-main></div><div class="rsv-foot-sub" data-rsv-sub hidden></div>' : '') + '</div>' +
        '<div class="rsv-actions"><button type="button" class="rsv-btn" data-wtb-close>Отмена</button>' +
        (n ? '<button type="button" class="rsv-btn primary" data-confirm-reserve>Зарезервировать (' + n + ')</button>' : '') + '</div></div>' +
      '</section>';
  }

  async function startReserve(row, componentId) {
    var body = { dry_run: true, contract_id: row.contract_id, contract_item_id: row.contract_item_id };
    if (componentId) body.component_id = componentId;
    var preview = successfulPost(await apiPost('/api/supply/what-to-buy/reserve', body));
    var rows = reserveRowsFromPreview(preview, row, componentId);
    rsv = { box: null, rows: rows, filter: 'all', q: '', busy: false, body: body };
    var box = wtbModal(reserveModalHtml(row, preview));
    box.querySelector('.wtb-modal').classList.add('wtb-reserve-modal');
    modalCloseButtons(box);
    rsv.box = box;
    if (!rows.length) return;
    rsvBind();
    rsvRenderTable();
    var confirm = box.querySelector('[data-confirm-reserve]');
    confirm.onclick = async function () {
      var payload = reservePayload(body, rsv.rows);
      if (!payload.items.length) return;
      rsv.busy = true; confirm.disabled = true;
      try {
        var result = successfulPost(await apiPost('/api/supply/what-to-buy/reserve/selective', payload));
        closeWtbModal(); rsv = null; await refreshCurrent();
        if (typeof showToast === 'function') showToast('Закреплено со склада: ' + positionText(result.items_count), 'success');
      } catch (error) {
        if (rsv) rsv.busy = false;
        confirm.disabled = false; var warning = box.querySelector('[data-reserve-error]'); warning.hidden = false; warning.textContent = error.message;
      }
    };
  }

  async function startArrival(product, child) {
    var pending = Math.max(Number(child.in_transit_allocated) || 0, Number(child.arrival_pending_qty) || 0);
    var box = wtbModal('<section class="wtb-arrival" role="dialog" aria-modal="true" aria-labelledby="wtb-arrival-title">' +
      '<div class="wtb-modal-h"><h3 id="wtb-arrival-title">Пришло</h3>' +
      '<button type="button" class="modal-close" data-wtb-close aria-label="Закрыть">×</button></div>' +
      '<div class="wtb-modal-lead">' + _esc(productName(product)) + ' · ' + _esc(product.contract_number) + contractOriginalNameHtml(product) + '</div>' +
      '<div class="wtb-modal-b"><div class="wtb-arrival-card"><small>По заказу</small><b>' + _esc(child.name) +
      '</b><span>Осталось подтвердить ' + fmt(pending) + ' ' + unit(child.unit) + '</span></div>' +
      '<form class="wtb-arrival-search"><label for="wtb-arrival-query">Номер УПД, артикул или наименование</label>' +
      '<div><input id="wtb-arrival-query" name="query" type="search" class="wtb-search" maxlength="120"><button type="submit" class="wtb-small-btn">Найти</button></div></form>' +
      '<label class="wtb-arrival-lines" hidden>Строка УПД<select data-arrival-line></select></label>' +
      '<div data-arrival-empty class="wtb-empty" role="status">Ищем оприходованные позиции…</div>' +
      '<div data-arrival-selected hidden><div class="wtb-arrival-card"><small>По накладной</small><b data-arrival-name></b>' +
      '<span data-arrival-source></span><span data-arrival-discrepancy></span>' +
      '<button type="button" class="wtb-small-btn" data-arrival-document>Открыть накладную</button></div>' +
      '<label>Количество<input data-arrival-qty type="number" step="any" min="0.000001" inputmode="decimal" required></label>' +
      '<label data-arrival-reason-box hidden>Причина замены<input type="text" data-arrival-reason maxlength="300" placeholder="Необязательно"></label></div>' +
      '<div class="wtb-action-error" role="alert" data-arrival-error hidden></div></div>' +
      '<div class="wtb-modal-f"><button type="button" data-wtb-close>Отмена</button>' +
      '<button type="button" class="btn btn-primary" data-arrival-confirm disabled>Подтвердить приход</button></div></section>');
    modalCloseButtons(box);
    var query = box.querySelector('input[name="query"]');
    var lineSelect = box.querySelector('[data-arrival-line]');
    var empty = box.querySelector('[data-arrival-empty]');
    var confirm = box.querySelector('[data-arrival-confirm]');
    var qty = box.querySelector('[data-arrival-qty]');
    var warning = box.querySelector('[data-arrival-error]');
    var lines = [], requestId = null, searchRun = 0;
    var target = { contract_item_id: product.contract_item_id, component_id: child.component_id };

    function selectLine() {
      var line = lines.find(function (r) { return String(r.id) === lineSelect.value; });
      box.querySelector('[data-arrival-selected]').hidden = !line;
      confirm.disabled = !line;
      if (!line) return;
      var same = Number(line.component_id) === Number(child.component_id);
      var title = line.name_raw || line.component_name;
      var article = line.sku || line.supplier_code;
      box.querySelector('[data-arrival-name]').textContent = article && !title.includes(article) ? title + ' · ' + article : title;
      box.querySelector('[data-arrival-source]').textContent = 'УПД №' + (line.document_number || line.invoice_id) +
        ' · ' + (line.supplier_name || '') + ' · доступно ' + fmt(line.available) + ' ' + unit(line.component_unit);
      box.querySelector('[data-arrival-discrepancy]').textContent = same
        ? 'Приход будет закреплён за изделием'
        : 'Фактическая деталь отличается. Подтвердите замену в составе изделия.';
      box.querySelector('[data-arrival-document]').onclick = function () {
        if (typeof openSupplyInvoiceFile === 'function') openSupplyInvoiceFile(Number(line.invoice_id));
      };
      box.querySelector('[data-arrival-reason-box]').hidden = same;
      qty.max = line.available;
      qty.value = Math.min(line.available, pending);
      confirm.textContent = same ? 'Та же деталь · подтвердить' : 'Принять замену';
      requestId = crypto.randomUUID();
    }

    async function searchLines() {
      var run = ++searchRun;
      empty.hidden = false;
      empty.textContent = 'Ищем оприходованные позиции…';
      lineSelect.parentElement.hidden = true;
      lineSelect.innerHTML = '';
      selectLine();
      warning.hidden = true;
      try {
        var params = new URLSearchParams(Object.assign({}, target, { q: query.value }));
        var response = await apiGet('/api/supply/what-to-buy/arrivals?' + params.toString());
        if (!box.isConnected || run !== searchRun) return;
        lines = (response && response.lines) || [];
        lineSelect.innerHTML = '<option value="">Выберите строку</option>' + lines.map(function (line) {
          var date = line.document_date ? ' · ' + invoiceDate(line.document_date) : '';
          return '<option value="' + Number(line.id) + '">УПД №' + _esc(line.document_number || line.invoice_id) + date +
            ' · ' + _esc(line.name_raw || line.component_name) + ' · ' + fmt(line.available) + ' ' + unit(line.component_unit) + '</option>';
        }).join('');
        lineSelect.parentElement.hidden = !lines.length;
        empty.hidden = !!lines.length;
        empty.textContent = 'Доступных оприходованных позиций нет. Проверьте номер или проведите приход в «Приёмке УПД».';
      } catch (error) {
        if (run !== searchRun) return;
        empty.hidden = true;
        warning.hidden = false;
        warning.textContent = error.serverMessage || error.message;
      }
    }

    box.querySelector('form').onsubmit = function (event) { event.preventDefault(); searchLines(); };
    lineSelect.onchange = selectLine;
    qty.onchange = function () { requestId = crypto.randomUUID(); };
    confirm.onclick = async function () {
      var line = lines.find(function (r) { return String(r.id) === lineSelect.value; });
      if (!line || !qty.checkValidity() || !Number(qty.value)) {
        qty.reportValidity();
        return;
      }
      confirm.disabled = true;
      lineSelect.disabled = true;
      qty.disabled = true;
      box.querySelector('form button').disabled = true;
      warning.hidden = true;
      try {
        var result = successfulPost(await apiPost('/api/supply/what-to-buy/arrivals', Object.assign({}, target, {
          invoice_item_id: line.id, qty: Number(qty.value), request_id: requestId,
          mode: Number(line.component_id) === Number(child.component_id) ? 'same' : 'replace',
          reason: box.querySelector('[data-arrival-reason]').value
        })));
        if (box.isConnected) closeWtbModal();
        await refreshCurrent();
        if (typeof showToast === 'function') showToast((result.work_id ? 'Приход закреплён за работой №' + result.work_id
          : 'Приход закреплён под изделие') + ' · ' + fmt(result.qty) + ' ' + unit(line.component_unit), 'success');
      } catch (error) {
        confirm.disabled = false;
        lineSelect.disabled = false;
        qty.disabled = false;
        box.querySelector('form button').disabled = false;
        warning.hidden = false;
        warning.textContent = error.message;
      }
    };
    query.focus();
    await searchLines();
  }

  function invoiceDate(value) {
    var date = String(value || '').slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.split('-').reverse().join('.') : (date || 'Без даты');
  }

  function invoiceName(invoice) {
    return invoice.invoice_number ? 'Счёт № ' + invoice.invoice_number : (invoice.order_label || 'Счёт');
  }

  function invoiceBadge(invoice) {
    return '<span class="wtb-pill ' + (invoice.paid ? 'ok">Оплачен' : 'wait">' + _esc(orderStatusRu(invoice.status)) ) + '</span>';
  }

  var invoiceUnits = new Set("шт компл комплект упак упаковка м м² м³ кг л ч усл мм см г т пара рулон лист набор бухта".split(" "));
  function sameInvoiceUnit(sourceUnit, line) {
    function normalize(value) { return String(value || '').trim().toLowerCase().replace(/\.+$/, ''); }
    var unit = normalize(sourceUnit);
    return invoiceUnits.has(unit) && unit === normalize(line.invoiceUnit === undefined ? line.unit : line.invoiceUnit);
  }

  function openInvoicePicker(box, currentId, onPick, needLines) {
    var modal = box.querySelector('.wtb-modal');
    var original = Array.from(modal.children);
    original.forEach(function (el) { el.hidden = true; });
    var panel = document.createElement('div');
    panel.className = 'wtb-invoice-picker';
    modal.classList.add('wtb-wide-modal');
    modal.appendChild(panel);
    panel.innerHTML = '<div class="wtb-modal-h"><h3>Выбрать счёт поставщика</h3><button type="button" class="wtb-picker-close" data-picker-back aria-label="Назад">×</button></div>' +
      '<div class="wtb-modal-b"><div class="wtb-invoice-filters"><label class="wtb-field">Поиск по номеру, поставщику или ИНН<input type="search" data-picker-query autocomplete="off"></label>' +
      '<label class="wtb-field">Дата счёта<input type="date" data-picker-date></label></div>' +
      '<label class="wtb-paid-field"><input type="checkbox" data-picker-paid>Только оплаченные</label>' +
      '<div class="wtb-invoice-grid"><div class="wtb-sup-list" data-picker-results aria-live="polite"></div><div class="wtb-invoice-details" data-picker-details>Выберите счёт, чтобы открыть позиции</div></div></div>' +
      '<div class="wtb-modal-f"><button type="button" data-picker-back>К заказу</button><button type="button" class="btn btn-primary" data-picker-confirm disabled>Выбрать счёт</button></div>';
    var query = panel.querySelector('[data-picker-query]'), date = panel.querySelector('[data-picker-date]');
    var paid = panel.querySelector('[data-picker-paid]'), results = panel.querySelector('[data-picker-results]');
    var details = panel.querySelector('[data-picker-details]'), confirm = panel.querySelector('[data-picker-confirm]');
    var chosen = null, choiceId = currentId, seq = 0, detailSeq = 0, timer, visible = [];
    function back() {
      clearTimeout(timer);
      panel.remove();
      modal.classList.remove('wtb-wide-modal');
      original.forEach(function (el) { el.hidden = false; });
      box.querySelector('[data-open-invoice-picker]').focus();
    }
    panel.querySelectorAll('[data-picker-back]').forEach(function (btn) { btn.onclick = back; });
    function renderRows(more) {
      results.innerHTML = visible.map(function (invoice) {
        var on = invoice.id === choiceId;
        return '<button type="button" class="wtb-supopt' + (on ? ' on' : '') + '" data-picker-id="' + Number(invoice.id) + '" aria-pressed="' + on + '">' +
          '<span class="wtb-invoice-result"><b>' + _esc(invoiceName(invoice)) + '</b><small>' + _esc(invoiceDate(invoice.invoice_date)) +
          ' · ' + _esc(invoice.supplier_name) + '</small></span>' + invoiceBadge(invoice) + '</button>';
      }).join('') || '<div class="wtb-empty">Счета не найдены</div>';
      if (more) results.insertAdjacentHTML('beforeend', '<div class="wtb-empty">Уточните запрос, чтобы увидеть остальные счета</div>');
    }
    needLines = needLines || [];
    var flex = { mode: null, manual: {}, create: {}, data: null };
    function normName(v) { return String(v || '').trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' '); }
    function lineNeed(line) { return Number(line.invoiceQty != null ? line.invoiceQty : line.qty) || Number(line.qty) || 0; }
    function freeItemsOf(data) {
      if (Array.isArray(data.free_items)) return data.free_items;
      return (data.items || []).filter(function (item) { return item.id && item.available; }).map(function (item) {
        return Object.assign({}, item, { order_item_id: item.id, free_qty: item.remaining_qty != null ? item.remaining_qty : item.qty });
      });
    }
    function autoMatched(line, free) {
      return free.some(function (item) {
        if (!sameInvoiceUnit(item.unit, line)) return false;
        if (line.component_id && item.component_id) return Number(item.component_id) === Number(line.component_id);
        return normName(item.name) === normName(line.name);
      });
    }
    function openOrderLink(id) {
      if (typeof openSupplyOrder !== 'function') return;
      details.insertAdjacentHTML('beforeend', '<button type="button" data-picker-open-order class="wtb-link">Открыть карточку закупки</button>');
      details.querySelector('[data-picker-open-order]').onclick = function () { closeWtbModal(); openSupplyOrder(id); };
    }
    function renderFlex(data, id) {
      var free = freeItemsOf(data);
      var rows = data.items || [];
      var hasRows = data.has_order_items != null ? !!data.has_order_items : rows.some(function (item) { return !!item.id; });
      var statusOk = data.can_link !== false || free.length > 0 || !hasRows;
      flex.manual = {}; flex.create = {}; flex.mode = null;
      if (!hasRows && needLines.length && data.can_create_items !== false && statusOk) {
        flex.mode = 'create';
        var html = '<div class="wtb-flex-block wtb-flex-create" data-flex-create><b>В счёте ещё нет строк — добавим выбранные позиции прямо в этот счёт при привязке</b>' +
          '<small>Проверьте количество и при желании укажите цену. После привязки позиции появятся в «В пути» по этому счёту.</small>';
        needLines.forEach(function (line, i) {
          var need = lineNeed(line);
          flex.create[i] = { checked: true, qty: need, price: '' };
          html += '<div class="wtb-flex-row"><label class="wtb-flex-check"><input type="checkbox" data-create-check="' + i + '" checked aria-label="Добавить ' + _esc(line.name) + '"></label>' +
            '<span class="wtb-flex-name"><b>' + _esc(line.name) + '</b><small>' + _esc(line.contract_number || '') + (line.product_name ? ' → ' + _esc(line.product_name) : '') + '</small></span>' +
            '<label class="wtb-flex-field">Кол-во, ' + unit(line.unit) + '<input type="number" min="0.001" max="' + need + '" step="any" value="' + need + '" data-create-qty="' + i + '" aria-label="Количество: ' + _esc(line.name) + '"></label>' +
            '<label class="wtb-flex-field">Цена, ₽<input type="number" min="0" step="any" placeholder="необязательно" data-create-price="' + i + '" aria-label="Цена: ' + _esc(line.name) + '"></label></div>';
        });
        details.insertAdjacentHTML('beforeend', html + '</div><div class="wtb-flex-hint" data-flex-hint aria-live="polite"></div>');
      } else if (hasRows && free.length && needLines.length && needLines.some(function (line) { return !line.direct_purchase && !autoMatched(line, free); })) {
        flex.mode = 'manual';
        var unmatched = needLines.filter(function (line) { return !autoMatched(line, free); });
        var html = '<div class="wtb-flex-block wtb-flex-manual" data-flex-manual><b>Свободные позиции счёта — сопоставьте вручную</b>' +
          '<small>Название у поставщика может отличаться от договора. Отметьте строку счёта, которая соответствует позиции договора, и укажите количество к привязке.</small>' +
          '<div class="wtb-flex-needs">Позиции договора: ' + unmatched.map(function (line) {
            return '<span>' + _esc(line.name) + ' · нужно ' + fmt(lineNeed(line)) + ' ' + unit(line.unit) + '</span>';
          }).join('') + '</div>';
        free.forEach(function (item) {
          var fid = Number(item.order_item_id || item.id);
          var options = needLines.map(function (line, i) {
            return '<option value="' + i + '">' + _esc(line.name) + ' · нужно ' + fmt(lineNeed(line)) + ' ' + unit(line.unit) + '</option>';
          }).join('');
          var defIdx = needLines.findIndex(function (line) { return !autoMatched(line, free); });
          if (defIdx < 0) defIdx = 0;
          html += '<div class="wtb-flex-row wtb-flex-free" data-free-row="' + fid + '"><label class="wtb-flex-check"><input type="checkbox" data-free-check="' + fid + '" aria-label="Сопоставить ' + _esc(item.name) + '"></label>' +
            '<span class="wtb-flex-name"><b>' + _esc(item.name) + '</b><small>свободно ' + fmt(item.free_qty) + ' ' + unit(item.unit) +
            (item.price != null && item.price !== '' ? ' · ' + fmt(item.price) + ' ₽' : '') + (item.article ? ' · арт. ' + _esc(item.article) : '') + '</small></span>' +
            '<label class="wtb-flex-field">Позиция договора<select data-free-target="' + fid + '" disabled>' + options + '</select></label>' +
            '<label class="wtb-flex-field">К привязке, ' + unit(item.unit) + '<input type="number" min="0.001" step="any" data-free-qty="' + fid + '" disabled></label></div>';
          flex.manual[fid] = { checked: false, target: defIdx, qty: 0, free: Number(item.free_qty) || 0, name: item.name, unit: item.unit };
        });
        details.insertAdjacentHTML('beforeend', html + '</div><div class="wtb-flex-hint" data-flex-hint aria-live="polite"></div>');
        free.forEach(function (item) {
          var fid = Number(item.order_item_id || item.id);
          var sel = details.querySelector('[data-free-target="' + fid + '"]');
          sel.value = String(flex.manual[fid].target);
          var q = details.querySelector('[data-free-qty="' + fid + '"]');
          q.value = defaultBindQty(fid);
        });
      }
      updateFlex();
      if (flex.mode) {
        details.oninput = details.onchange = function (event) { onFlexEdit(event); };
      }
    }
    function defaultBindQty(fid) {
      var m = flex.manual[fid];
      var line = needLines[m.target] || {};
      return sameInvoiceUnit(m.unit, line) ? Math.min(m.free, lineNeed(line) || m.free) : 0;
    }
    function onFlexEdit(event) {
      var t = event.target;
      if (flex.mode === 'create') {
        var ci = t.getAttribute('data-create-check'), qi = t.getAttribute('data-create-qty'), pi = t.getAttribute('data-create-price');
        if (ci != null) { flex.create[ci].checked = t.checked; details.querySelector('[data-create-qty="' + ci + '"]').disabled = !t.checked; }
        if (qi != null) flex.create[qi].qty = t.value;
        if (pi != null) flex.create[pi].price = t.value;
      } else if (flex.mode === 'manual') {
        var fc = t.getAttribute('data-free-check'), ft = t.getAttribute('data-free-target'), fq = t.getAttribute('data-free-qty');
        if (fc != null) {
          var m = flex.manual[fc];
          m.checked = t.checked;
          details.querySelector('[data-free-target="' + fc + '"]').disabled = !t.checked;
          var q = details.querySelector('[data-free-qty="' + fc + '"]');
          q.disabled = !t.checked;
          if (t.checked && !(Number(q.value) > 0)) q.value = defaultBindQty(fc);
          m.qty = q.value;
          details.querySelector('[data-free-row="' + fc + '"]').classList.toggle('on', t.checked);
        }
        if (ft != null) {
          flex.manual[ft].target = Number(t.value);
          var q2 = details.querySelector('[data-free-qty="' + ft + '"]');
          q2.value = defaultBindQty(ft); flex.manual[ft].qty = q2.value;
        }
        if (fq != null) flex.manual[fq].qty = t.value;
      }
      updateFlex();
    }
    function updateFlex() {
      if (!flex.mode || !chosen) return;
      var hint = details.querySelector('[data-flex-hint]');
      var parts = [], ok = false, bad = '';
      if (flex.mode === 'create') {
        Object.keys(flex.create).forEach(function (i) {
          var c = flex.create[i], line = needLines[i];
          if (!c.checked) return;
          if (!sameInvoiceUnit(line.unit, line)) { bad = 'У позиции договора должна быть известна единица измерения'; return; }
          var q = Number(c.qty);
          if (!(q > 0) || q > lineNeed(line) + 1e-9) { bad = 'Количество для «' + line.name + '» должно быть от 0 до ' + fmt(lineNeed(line)); return; }
          if (c.price !== '' && !(Number(c.price) >= 0)) { bad = 'Цена не может быть отрицательной'; return; }
          ok = true;
          parts.push('«' + line.name + '» — ' + fmt(q) + ' ' + unit(line.unit) + (c.price !== '' ? ' по ' + fmt(Number(c.price)) + ' ₽' : ''));
        });
        if (hint) hint.textContent = bad || (ok ? 'Будет добавлено в счёт и привязано: ' + parts.join('; ') + '.' : 'Отметьте хотя бы одну позицию для добавления в счёт.');
      } else {
        var usedTargets = {};
        Object.keys(flex.manual).forEach(function (fid) {
          var m = flex.manual[fid];
          if (!m.checked) return;
          var line = needLines[m.target], q = Number(m.qty);
          if (!line) { bad = 'Выберите позицию договора'; return; }
          if (!sameInvoiceUnit(m.unit, line)) { bad = 'Единицы измерения счёта и потребности должны быть известны и совпадать'; return; }
          if (usedTargets[m.target]) { bad = 'Одна позиция договора сопоставлена с несколькими строками счёта'; return; }
          usedTargets[m.target] = true;
          if (!(q > 0) || q > m.free + 1e-9) { bad = 'Количество к привязке для «' + m.name + '» должно быть от 0 до ' + fmt(m.free); return; }
          if (q > lineNeed(line) + 1e-9) { bad = 'Количество к привязке больше потребности «' + line.name + '» (' + fmt(lineNeed(line)) + ')'; return; }
          ok = true;
          parts.push('«' + m.name + '» → «' + line.name + '» · ' + fmt(q) + ' ' + unit(line.unit));
        });
        var anyAuto = needLines.some(function (line) { return autoMatched(line, freeItemsOf(flex.data || {})); });
        if (!ok && !bad && anyAuto) ok = true;
        if (hint) hint.textContent = bad || (parts.length ? 'Будет сопоставлено: ' + parts.join('; ') + '.'
          : ok ? 'Совпавшие по названию позиции будут привязаны автоматически.' : 'Отметьте строку счёта, чтобы сопоставить её с позицией договора.');
      }
      if (hint) hint.classList.toggle('bad', !!bad);
      confirm.disabled = !ok || !!bad;
    }
    async function openDetails(id) {
      var request = ++detailSeq;
      choiceId = id; chosen = null; confirm.disabled = true;
      details.textContent = 'Загрузка позиций…';
      details.oninput = details.onchange = null;
      try {
        var data = await apiGet('/api/supply/what-to-buy/invoices?id=' + Number(id));
        if (request !== detailSeq || !panel.isConnected) return;
        if (!data || !data.invoice) throw new Error('Счёт не найден');
        chosen = Object.assign({}, data.invoice, {
          availableItems: (data.items || []).filter(function (item) { return item.id && item.available; })
        });
        flex.data = data;
        var items = (data.items || []).map(function (item) {
          return '<div class="wtb-invoice-item"><span>' + _esc(item.name) + '</span><b>' +
            (item.qty == null ? 'Количество не указано' : fmt(item.qty) + ' ' + unit(item.unit)) + '</b></div>';
        }).join('');
        details.innerHTML = '<div class="wtb-invoice-detail-head"><b>' + _esc(invoiceName(chosen)) + '</b>' + invoiceBadge(chosen) + '</div>' +
          '<div>' + _esc(chosen.supplier_name) + ' · ' + _esc(invoiceDate(chosen.invoice_date)) + '</div>' +
          '<h4>Позиции счёта</h4>' + (items || 'Позиции в заказе ещё не заведены');
        confirm.disabled = data.can_link === false || !items;
        var free = freeItemsOf(data);
        var incompatibleUnits = needLines.length && free.length && !needLines.some(function (line) {
          return free.some(function (item) { return sameInvoiceUnit(item.unit, line); });
        });
        if (incompatibleUnits) confirm.disabled = true;
        renderFlex(data, id);
        if (confirm.disabled && !flex.mode) {
          details.insertAdjacentHTML('beforeend', incompatibleUnits
            ? '<p>Единицы измерения счёта и потребности должны быть известны и совпадать.</p>'
            : '<p>Свободных подтверждённых позиций нет.</p>');
          openOrderLink(id);
        } else if (flex.mode === 'create' && data.can_create_items === false) {
          openOrderLink(id);
        }
      } catch (error) {
        if (request === detailSeq && panel.isConnected) details.textContent = error.message || 'Не удалось открыть счёт';
      }
    }
    async function search() {
      var request = ++seq;
      var params = new URLSearchParams({ q: query.value, date: date.value, paid: paid.checked ? '1' : '' });
      results.textContent = 'Поиск…';
      try {
        var data = await apiGet('/api/supply/what-to-buy/invoices?' + params);
        if (request !== seq || !panel.isConnected) return;
        visible = data.invoices || [];
        if (choiceId && !visible.some(function (invoice) { return invoice.id === choiceId; })) {
          ++detailSeq; choiceId = null; chosen = null; confirm.disabled = true;
          details.textContent = 'Выберите счёт, чтобы открыть позиции';
        }
        renderRows(data.has_more);
        if (choiceId && !chosen) openDetails(choiceId);
        results.onclick = function (event) {
          var row = event.target.closest('[data-picker-id]');
          if (!row) return;
          results.querySelectorAll('[data-picker-id]').forEach(function (el) {
            el.classList.toggle('on', el === row);
            el.setAttribute('aria-pressed', String(el === row));
          });
          openDetails(Number(row.getAttribute('data-picker-id')));
        };
      } catch (error) {
        if (request === seq && panel.isConnected) results.textContent = error.message || 'Не удалось загрузить счета';
      }
    }
    query.oninput = function () {
      ++seq;
      clearTimeout(timer);
      timer = setTimeout(search, 220);
    };
    date.onchange = paid.onchange = function () { clearTimeout(timer); search(); };
    confirm.onclick = function () {
      if (!chosen || confirm.disabled) return;
      var invoice = chosen;
      if (flex.mode === 'manual') {
        invoice.flexManual = {};
        Object.keys(flex.manual).forEach(function (fid) {
          var m = flex.manual[fid];
          if (m.checked) invoice.flexManual[m.target] = { invoice_line_id: Number(fid), qty: Number(m.qty), name: m.name };
        });
      } else if (flex.mode === 'create') {
        invoice.flexCreate = {};
        Object.keys(flex.create).forEach(function (i) {
          var c = flex.create[i];
          invoice.flexCreate[i] = { checked: c.checked, qty: Number(c.qty), price: c.price === '' ? null : Number(c.price) };
        });
      }
      back(); onPick(invoice);
    };
    search();
    query.focus();
  }

  async function startRecorded(lines, onSaved) {
    var directory = await apiGet('/api/suppliers');
    var suppliers = (directory.suppliers || directory.items || []).filter(function (s) { return s.is_active !== false && s.is_active !== 0; });
    var ids = Array.from(new Set(lines.map(function (l) { return l.supplier_id; }).filter(Boolean)));
    var initial = ids.length === 1 ? Number(ids[0]) : null;
    var requestId = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'wtb-' + Date.now() + '-' + Math.random().toString(36).slice(2);
    var html = '<div class="wtb-modal-h"><h3>Уже заказали</h3><button type="button" class="wtb-picker-close" data-wtb-close aria-label="Закрыть">×</button></div>' +
      '<div class="wtb-modal-lead">Учесть размещённый заказ. Количество появится в «В пути». Письма не отправляются.</div><form data-wtb-manual-form><div class="wtb-modal-b">' +
      '<div class="wtb-invoice-choice"><button type="button" class="wtb-small-btn" data-open-invoice-picker>Найти счёт в CRM</button><button type="button" class="wtb-link" data-clear-invoice hidden>Ввести вручную</button><div data-chosen-invoice></div></div>' +
      '<div data-supplier-fields><label class="wtb-field">Поставщик<input type="search" data-manual-supplier-search placeholder="Название или ИНН" autocomplete="off"></label>' +
      '<select data-manual-supplier aria-label="Выбрать поставщика" required></select></div><div class="wtb-manual-lines">';
    lines.forEach(function (l, index) {
      var source = l.direct_purchase ? '<label class="wtb-field wtb-invoice-source" hidden>Позиция счёта<select data-invoice-source="' + index + '"></select></label>' : '';
      html += '<div class="wtb-manual-line"><label data-include-invoice hidden><input type="checkbox" data-invoice-line="' + index + '" aria-label="Учесть ' + _esc(l.name) + '" checked></label><span class="wtb-manual-line-name"><b>' + _esc(l.name) + '</b><small>' + _esc(l.contract_number || '') + ' → ' + _esc(l.product_name || '') + '</small>' + source + '</span><span class="wtb-quantity-field"><input type="number" data-manual-qty="' + index + '" min="0.001" max="' + l.qty + '" step="any" value="' + l.qty + '" aria-label="Количество: ' + _esc(l.name) + '" required><small>' + unit(l.unit) + '</small></span></div>';
    });
    html += '</div><div class="wtb-manual-fields"><label class="wtb-field" data-manual-only>Номер счёта · необязательно<input type="text" maxlength="200" data-manual-invoice></label>' +
      '<label class="wtb-field">Ожидаемая поставка<input type="date" data-manual-date></label></div><label class="wtb-paid-field" data-manual-only><input type="checkbox" data-manual-paid>Счёт уже оплачен</label>' +
      '<div data-manual-existing></div><div class="wtb-invoice-replacement" data-invoice-replacement aria-live="polite" hidden></div>' +
      '<div class="wtb-action-error" data-manual-error role="alert" hidden></div></div><div class="wtb-modal-f"><button type="button" data-wtb-close>Отмена</button><button type="submit" class="btn btn-primary" data-manual-submit disabled>Учесть заказ</button></div></form>';
    var box = wtbModal(html); modalCloseButtons(box);
    var form = box.querySelector('[data-wtb-manual-form]'), submit = box.querySelector('[data-manual-submit]'), warning = box.querySelector('[data-manual-error]');
    var changeNotice = box.querySelector('[data-invoice-replacement]');
    var timer = null, sequence = 0, submitting = false, invoice = null, manualDate = '', confirmation = null;
    var supplier = box.querySelector('[data-manual-supplier]');
    var supplierQuery = box.querySelector('[data-manual-supplier-search]');
    function filterSuppliers(value) {
      var terms = supplierQuery.value.trim().toLowerCase().split(/\s+/);
      var matches = suppliers.filter(function (s) {
        var label = ((s.name || '') + ' ' + (s.inn || '')).toLowerCase();
        return Number(s.id) === Number(value) || terms.every(function (term) { return label.includes(term); });
      });
      supplier.innerHTML = '<option value="">Выберите из справочника</option>' + matches.map(function (s) {
        return '<option value="' + Number(s.id) + '">' + _esc(s.name) + (s.inn ? ' · ИНН ' + _esc(s.inn) : '') + ' · #' + Number(s.id) + '</option>';
      }).join('');
      supplier.value = value || '';
    }
    filterSuppliers(initial);
    supplierQuery.oninput = function () { filterSuppliers(supplier.value); };
    var canManual = lines.some(function (line) { return line.qty > 0; });
    function setInvoice(value) {
      var dateInput = box.querySelector('[data-manual-date]');
      if (!invoice) manualDate = dateInput.value;
      invoice = value;
      box.querySelector('[data-supplier-fields]').hidden = !!invoice || !canManual;
      supplier.disabled = !!invoice || !canManual;
      box.querySelectorAll('[data-manual-only]').forEach(function (el) { el.hidden = !!invoice || !canManual; });
      box.querySelectorAll('[data-include-invoice]').forEach(function (el) { el.hidden = !invoice; });
      box.querySelector('[data-clear-invoice]').hidden = !invoice;
      box.querySelector('[data-open-invoice-picker]').textContent = invoice ? 'Выбрать другой счёт' : 'Найти счёт в CRM';
      box.querySelector('[data-chosen-invoice]').innerHTML = invoice ?
        '<b>' + _esc(invoiceName(invoice)) + '</b> · ' + _esc(invoice.supplier_name) + ' · ' + _esc(invoiceDate(invoice.invoice_date)) + ' ' + invoiceBadge(invoice) : '';
      box.querySelector('[data-manual-existing]').replaceChildren();
      dateInput.value = invoice ? String(invoice.expected_date || '').slice(0, 10) : manualDate;
      lines.forEach(function (line, i) {
        var check = box.querySelector('[data-invoice-line="' + i + '"]');
        var qty = box.querySelector('[data-manual-qty="' + i + '"]');
        var limit = invoice ? line.invoiceQty : line.qty;
        var manual = invoice && invoice.flexManual && invoice.flexManual[i];
        var created = invoice && invoice.flexCreate && invoice.flexCreate[i];
        check.checked = created ? !!created.checked : true;
        qty.disabled = !limit;
        if (manual && limit) limit = Math.min(limit, Number(manual.qty) || limit);
        if (created) {
          limit = created.checked ? line.invoiceQty : 0;
          qty.disabled = !created.checked;
          if (created.checked) qty.value = created.qty;
        }
        qty.max = limit;
        if (created && created.checked) qty.value = Math.min(Number(created.qty) || limit, limit);
        else if (manual && limit) qty.value = Math.min(Number(manual.qty) || limit, limit);
        else qty.value = limit ? Math.min(Number(qty.value) || limit, limit) : '';
        qty.closest('.wtb-manual-line').hidden = !limit && !invoice;
        var select = box.querySelector('[data-invoice-source="' + i + '"]');
        if (!select) return;
        var available = invoice ? (invoice.availableItems || []).filter(function (item) { return sameInvoiceUnit(item.unit, line); }) : [];
        var matching = available.filter(function (item) { return item.name.trim().toLowerCase() === line.name.trim().toLowerCase(); });
        select.closest('label').hidden = available.length <= 1;
        select.innerHTML = '<option value="">По наименованию в договоре</option>' + available.map(function (item) {
          return '<option value="' + Number(item.id) + '">' + _esc(item.name) +
            ' · ' + fmt(item.remaining_qty) + ' ' + unit(item.unit) + '</option>';
        }).join('');
        var chosen = matching.length === 1 ? matching[0] : available.length === 1 ? available[0] : null;
        select.value = chosen ? String(chosen.id) : '';
      });
      preview();
    }
    box.querySelector('[data-open-invoice-picker]').onclick = function () { openInvoicePicker(box, invoice && invoice.id, setInvoice, lines); };
    box.querySelector('[data-clear-invoice]').onclick = function () { setInvoice(null); };
    function body(dry) {
      var sid = invoice ? Number(invoice.supplier_id) : Number(supplier.value) || null;
      var append = box.querySelector('[data-manual-append]');
      return { dry_run: dry, request_id: requestId, supplier_id: sid,
        invoice_order_id: invoice ? invoice.id : undefined,
        replacement_confirmation: !dry && confirmation ? confirmation : undefined,
        paid: box.querySelector('[data-manual-paid]').checked,
        invoice_number: box.querySelector('[data-manual-invoice]').value.trim(),
        expected_date: box.querySelector('[data-manual-date]').value || null,
        append_order_id: append && append.value ? Number(append.value) : null,
        create_separate: !!(box.querySelector('[data-manual-separate]') || {}).checked,
        create_items: invoice && invoice.flexCreate ? lines.flatMap(function (l, i) {
          var c = invoice.flexCreate[i], input = box.querySelector('[data-manual-qty="' + i + '"]');
          return c && c.checked && input && !input.disabled ? [{ contract_item_id: l.contract_item_id, component_id: l.component_id || null,
            qty: Number(input.value), price: c.price == null ? null : c.price }] : [];
        }) : undefined,
        items: lines.flatMap(function (l, i) {
          var input = box.querySelector('[data-manual-qty="' + i + '"]');
          var source = box.querySelector('[data-invoice-source="' + i + '"]');
          if (input.disabled) return [];
          var manual = invoice && invoice.flexManual && invoice.flexManual[i];
          var payload = Object.assign(linePayload(l, { supplier_id: sid }), {
            qty: Number(input.value), invoice_line_id: invoice && source && source.value ? Number(source.value) : undefined
          });
          if (manual) { payload.invoice_line_id = Number(manual.invoice_line_id); payload.manual_match = true; }
          return [payload];
        }) };
    }
    async function preview() {
      var seq = ++sequence;
      submit.disabled = true; warning.hidden = true;
      confirmation = null;
      changeNotice.hidden = true;
      submit.textContent = 'Учесть заказ';
      if (!form.checkValidity() || (!invoice && !supplier.value) || !body(true).items.length) return;
      try {
        var data = successfulPost(await apiPost('/api/supply/what-to-buy/ordered', body(true)));
        if (seq !== sequence || !box.isConnected) return;
        if (data.replacement_confirmation && (data.replacements || []).length) {
          confirmation = data.replacement_confirmation;
          changeNotice.innerHTML = '<strong>Наименование в договоре изменится</strong>' +
            data.replacements.map(function (item) {
              return '<div><span>' + _esc(item.original_name) + '</span><b> → ' + _esc(item.name) + '</b>' +
                (Number(item.qty) < Number(item.contract_qty) ? '<small>По этому счёту будет учтено ' +
                  fmt(item.qty) + ' из ' + fmt(item.contract_qty) + ' ' + unit(item.unit) + '.</small>' : '') +
                (item.catalog_id ? '' : '<small>Будет создана карточка номенклатуры.</small>') + '</div>';
            }).join('');
          changeNotice.hidden = false;
          submit.textContent = 'ОК, учесть и заменить';
        }
        var holder = box.querySelector('[data-manual-existing]'), old = holder.querySelector('[data-manual-append]'), previous = old && old.value;
        holder.innerHTML = (data.existing_orders || []).length ? '<div class="wtb-existing-order"><b>По этим позициям уже есть заказ</b><label class="wtb-field">Дополнить заказ<select data-manual-append><option value="">Выберите заказ</option>' + data.existing_orders.map(function (o) { return '<option value="' + o.id + '"' + (String(o.id) === previous ? ' selected' : '') + '>' + _esc(o.order_label || ('ORD-' + o.id)) + ' · ' + _esc(orderStatusRu(o.status)) + '</option>'; }).join('') + '</select></label><label class="wtb-paid-field"><input type="checkbox" data-manual-separate>Создать отдельный заказ</label></div>' : '';
        function ready() { submit.disabled = !data.can_create || !!(data.existing_orders || []).length && !holder.querySelector('[data-manual-append]').value && !holder.querySelector('[data-manual-separate]').checked; }
        holder.querySelectorAll('select,input').forEach(function (input) { input.onchange = function () { if (input.hasAttribute('data-manual-separate') && input.checked) holder.querySelector('[data-manual-append]').value = ''; if (input.hasAttribute('data-manual-append') && input.value) holder.querySelector('[data-manual-separate]').checked = false; ready(); }; });
        ready();
      } catch (error) { if (seq === sequence) { warning.hidden = false; warning.textContent = error.message; } }
    }
    form.addEventListener('input', function (e) { if (e.target.closest('[data-manual-existing],[data-manual-supplier-search]')) return; clearTimeout(timer); ++sequence; submit.disabled = true; timer = setTimeout(preview, 250); });
    form.addEventListener('change', function (e) {
      if (e.target.closest('[data-manual-existing],[data-manual-supplier-search]')) return;
      if (e.target.hasAttribute('data-invoice-line')) {
        box.querySelector('[data-manual-qty="' + e.target.getAttribute('data-invoice-line') + '"]').disabled = !e.target.checked;
      }
      clearTimeout(timer); preview();
    });
    form.onsubmit = async function (e) {
      e.preventDefault(); if (submitting || submit.disabled) return;
      submitting = true; submit.disabled = true;
      try {
        var result = successfulPost(await apiPost('/api/supply/what-to-buy/ordered', body(false)));
        closeWtbModal();
        if (onSaved) onSaved();
        await refreshCurrent();
        if (typeof showToast === 'function') showToast('Учтён заказ ' + result.order.order_label + '. Количество — в пути.', 'success');
      } catch (error) {
        submitting = false;
        if (confirmation) await preview();
        else submit.disabled = false;
        warning.hidden = false;
        warning.textContent = error.message;
      }
    };
    setInvoice(null);
  }

  // ===== v2.46.334: «Привязать к складу» и «Пришло» =====
  var linkState = null;
  var LINK_STOP = { 'шт': 1, 'шт.': 1, 'штук': 1, 'м': 1, 'мм': 1, 'см': 1, 'кг': 1, 'г': 1, 'л': 1, 'м.': 1,
    'компл': 1, 'компл.': 1, 'комплект': 1, 'уп': 1, 'уп.': 1, 'сенсорная': 0 };
  function linkNormalize(s) {
    return String(s == null ? '' : s).toLowerCase().replace(/ё/g, 'е')
      .replace(/(\d)\s*[*xх×✕✖]\s*(?=\d)/g, '$1×').replace(/\s+/g, ' ').trim();
  }
  // Умная автоподстановка: артикулы/модели (есть цифра и буква или дефис), иначе значимые слова.
  function linkSuggestQuery(name, sku) {
    var raw = String(name || '') + ' ' + String(sku || '');
    var norm = linkNormalize(raw);
    var tokens = norm.split(/[\s,;:()"'«»]+/).map(function (t) { return t.replace(/^[.\-]+|[.\-]+$/g, ''); }).filter(Boolean);
    tokens = tokens.filter(function (t) { return !LINK_STOP[t] && !/^(шт|штук|компл|уп)\.?$/.test(t); });
    var codes = tokens.filter(function (t) { return /\d/.test(t) && (/[a-zа-я]/.test(t) || /[-×./]/.test(t)) && t.length >= 3; });
    if (codes.length) {
      var brands = tokens.filter(function (t) { return /^[a-z]{3,}$/.test(t) && !/^(the|and|for)$/.test(t); });
      return codes.slice(0, 2).join(' ');
    }
    var words = tokens.filter(function (t) { return t.length >= 3 || /\d/.test(t); });
    return words.slice(0, 4).join(' ');
  }
  function linkBtn(attrs, compact) {
    return '<button type="button" class="wtb-linkstock-btn" ' + attrs + ' title="Привязать к складской карточке">' +
      '<i class="ti ti-link"></i>' + (compact ? '<span class="wtb-linkstock-text">Привязать к складу</span>' : 'Привязать к складу') + '</button>';
  }
  function isDirectPurchase(row) {
    return !!row && !row.model_id && !(row.children && row.children.length) &&
      (row.supply_kind === 'sale_product' || row.supply_kind === 'free_text');
  }
  function directNeedsBuy(row) {
    return isDirectPurchase(row) && !row.historical && (Number(row.to_buy_qty) > 0 || Number(row.direct_to_buy) > 0 || toOrder(row) > 0);
  }
  function childLinkable(row, ch) {
    return !!ch && !!ch.component_id && !ch.inactive && !row.historical &&
      (Number(ch.to_buy) > 0 || Number(ch.stock_on_hand != null ? ch.stock_on_hand : ch.stock_allocated) <= 0);
  }
  function findRowByItem(iid) {
    var pools = [st.tree && st.tree.items, st.landing && st.landing.items];
    for (var i = 0; i < pools.length; i++) {
      var r = (pools[i] || []).filter(function (x) { return Number(x.contract_item_id) === Number(iid); })[0];
      if (r) return r;
    }
    return null;
  }
  function linkStockText(c) {
    var free = Number(c.stock_free) || 0;
    return '<span class="wtb-ls-stock' + (free > 0 ? ' ok' : '') + '"><b>' + fmt(free) + '</b> / ' + fmt(c.stock_total) + ' ' + _esc(c.unit || 'шт.') + '</span>';
  }
  function linkResultsHtml(list, selected) {
    if (!list || !list.length) return '<div class="wtb-empty">Складских карточек не найдено. Измените запрос.</div>';
    return '<div class="wtb-ls-list" role="radiogroup" aria-label="Складские карточки">' + list.map(function (c) {
      var on = Number(selected) === Number(c.id);
      return '<label class="wtb-ls-item' + (on ? ' on' : '') + '" data-ls-card="' + Number(c.id) + '">' +
        '<input type="radio" name="wtb-ls-pick" value="' + Number(c.id) + '"' + (on ? ' checked' : '') + '>' +
        '<span class="wtb-ls-main"><b>' + _esc(c.name) + '</b><small>' + (c.sku ? 'Арт.: ' + _esc(c.sku) + ' · ' : '') + '#' + Number(c.id) + '</small></span>' +
        '<span class="wtb-ls-cat" data-label="Категория">' + _esc(c.category || '—') + '</span>' +
        '<span class="wtb-ls-qty" data-label="Свободно / всего">' + linkStockText(c) + '</span>' +
        '<span class="wtb-ls-sup" data-label="Поставщик">' + _esc(c.default_supplier || '—') + '</span></label>';
    }).join('') + '</div>';
  }
  function linkScopeHtml(ls) {
    var p = ls.preview || {};
    if (ls.direct) {
      return '<div class="wtb-ls-scope"><div class="wtb-ls-note"><i class="ti ti-info-circle"></i> Покупная строка договора без состава: она будет привязана к выбранной складской карточке. Если на складе есть свободный остаток, он сразу зарезервируется под эту позицию.</div></div>';
    }
    var models = p.models || [];
    var items = (p.items || []);
    var current = ls.itemId ? items.filter(function (i) { return Number(i.contract_item_id) === Number(ls.itemId); })[0] : null;
    var html = '<fieldset class="wtb-ls-scope"><legend>Где заменить</legend>' +
      '<label class="wtb-ls-radio"><input type="radio" name="wtb-ls-scope" value="all_models"' + (ls.scope === 'all_models' ? ' checked' : '') + '>' +
      '<span><b>Во всех составах моделей</b><small>Моделей с этой карточкой: ' + models.length + '</small></span></label>' +
      (models.length ? '<ul class="wtb-ls-models">' + models.map(function (m) {
        return '<li>' + _esc(m.article || m.name || ('модель ' + m.model_id)) + (m.article && m.name ? ' · ' + _esc(m.name) : '') +
          ' <span>— ' + fmt(m.qty_required) + ' на изделие</span></li>';
      }).join('') + '</ul>' : '<div class="wtb-ls-note">В составах моделей карточка не используется.</div>');
    if (ls.itemChoices && ls.itemChoices.length && ls.scope === 'single_item') {
      html += '<label class="wtb-ls-item-pick">Изделие<select data-ls-item>' + ls.itemChoices.map(function (i) {
        return '<option value="' + Number(i.contract_item_id) + '"' + (Number(i.contract_item_id) === Number(ls.itemId) ? ' selected' : '') + '>' +
          _esc((i.contract_number ? i.contract_number + ' · ' : '') + (i.name || '')) + '</option>';
      }).join('') + '</select></label>';
    }
    var canSingle = !!ls.itemId || !!(ls.itemChoices && ls.itemChoices.length);
    html += '<label class="wtb-ls-radio' + (canSingle ? '' : ' disabled') + '"><input type="radio" name="wtb-ls-scope" value="single_item"' +
      (ls.scope === 'single_item' ? ' checked' : '') + (canSingle ? '' : ' disabled') + '>' +
      '<span><b>Только в текущем изделии</b><small>' + (canSingle
        ? _esc(current ? ((current.contract_number ? current.contract_number + ' · ' : '') + current.name) : (ls.itemLabel || '')) +
          ' — замена записывается в комплектацию этого изделия, состав модели для остальных не меняется'
        : 'Откройте строку конкретного изделия') + '</small></span></label></fieldset>';
    return html;
  }
  function linkArchiveHtml(ls) {
    if (ls.direct) return '';
    var p = ls.preview || {};
    var a = ls.scope === 'single_item' ? (p.archive_single_item || p.archive) : (p.archive_all_models || p.archive);
    a = a || { can_archive: false, reason: '' };
    ls.archiveInfo = a;
    if (!a.can_archive) ls.archive = false;
    return '<label class="wtb-ls-archive' + (a.can_archive ? '' : ' disabled') + '"><input type="checkbox" data-ls-archive' +
      (ls.archive && a.can_archive ? ' checked' : '') + (a.can_archive ? '' : ' disabled') + '> Архивировать пустой дубль после привязки</label>' +
      (a.can_archive ? '' : '<div class="wtb-ls-note">' + _esc(a.reason || 'Архивация недоступна') + '</div>');
  }
  function linkModalHtml(ls) {
    var s = (ls.preview && ls.preview.source) || {};
    var head = '<div class="wtb-modal-h"><div><b>Привязать к складу</b><div class="wtb-ls-source">' +
      '<span class="nm">' + _esc(s.name || ls.name || '') + '</span>' +
      (s.id ? '<small>Карточка #' + Number(s.id) + (s.sku ? ' · Арт.: ' + _esc(s.sku) : '') + '</small>' : '<small>Покупная строка договора без состава</small>') +
      (s.id ? '<small>Остаток на этой карточке: ' + fmt(s.stock_total) + ' ' + _esc(s.unit || 'шт.') +
        (Number(s.stock_reserved) > 0 ? ' · в резерве ' + fmt(s.stock_reserved) : '') + '</small>' : '') +
      '</div></div><button type="button" class="wtb-modal-x" data-wtb-close aria-label="Закрыть">×</button></div>';
    return head + '<div class="wtb-modal-b wtb-ls-body">' +
      '<label class="wtb-field">Поиск складской карточки по названию или артикулу<input type="search" data-ls-search value="' + _esc(ls.q) + '" placeholder="Название или артикул" autocomplete="off"></label>' +
      '<div class="wtb-ls-cols"><span></span><span>Карточка</span><span>Категория</span><span>Свободно / всего</span><span>Поставщик</span></div>' +
      '<div data-ls-results>' + linkResultsHtml(ls.results, ls.target) + '</div>' +
      '<div data-ls-scope>' + linkScopeHtml(ls) + '</div>' +
      '<div data-ls-archive-box>' + linkArchiveHtml(ls) + '</div>' +
      '<div class="wtb-action-error" role="alert" data-ls-error hidden></div></div>' +
      '<div class="wtb-modal-f"><button type="button" class="btn btn-secondary" data-wtb-close>Отмена</button>' +
      '<button type="button" class="btn btn-primary" data-ls-submit' + (ls.target ? '' : ' disabled') + '>Привязать</button></div>';
  }
  function linkQuery(ls, extra) {
    var q = new URLSearchParams();
    if (ls.sourceId) q.set('source_component_id', ls.sourceId);
    if (ls.itemId) q.set('contract_item_id', ls.itemId);
    q.set('scope', ls.scope || 'all_models');
    Object.keys(extra || {}).forEach(function (k) { q.set(k, extra[k]); });
    return '/api/supply/what-to-buy/link-to-stock?' + q.toString();
  }
  async function openLinkModal(opts) {
    var ls = linkState = {
      sourceId: opts.sourceId || null, itemId: opts.itemId || null, direct: !!opts.direct,
      name: opts.name || '', sku: opts.sku || '', scope: opts.direct ? 'single_item' : 'all_models',
      target: null, archive: false, preview: null, results: [], itemChoices: opts.itemChoices || null,
      itemLabel: opts.itemLabel || '', seq: 0
    };
    ls.q = linkSuggestQuery(ls.name, ls.sku);
    var box = wtbModal('<div class="wtb-modal-h"><b>Привязать к складу</b></div><div class="wtb-modal-b"><div class="wtb-empty">Загрузка…</div></div>');
    box.querySelector('.wtb-modal').classList.add('wtb-ls-modal');
    try {
      var p = await apiGet(linkQuery(ls, { q: ls.q }));
      if (linkState !== ls) return;
      ls.preview = p; ls.results = p.results || [];
      if (!ls.direct && !ls.itemId && (p.items || []).length) {
        ls.itemChoices = p.items;
      }
      if (!ls.direct && ls.itemChoices && ls.itemChoices.length && !ls.itemId) ls.itemId = null;
    } catch (e) {
      box.querySelector('.wtb-modal-b').innerHTML = '<div class="wtb-action-error" role="alert">' + _esc((e && (e.serverMessage || e.message)) || 'Не удалось загрузить') + '</div>';
      return;
    }
    renderLinkModal(box);
  }
  function renderLinkModal(box) {
    var ls = linkState;
    box = box || document.getElementById('wtb-order-modal');
    if (!box || !ls) return;
    box.querySelector('.wtb-modal').innerHTML = linkModalHtml(ls);
    modalCloseButtons(box);
    var search = box.querySelector('[data-ls-search]');
    var timer = null;
    search.addEventListener('input', function () {
      ls.q = search.value;
      clearTimeout(timer);
      timer = setTimeout(function () { reloadLinkResults(box); }, 220);
    });
    search.focus();
    try { search.setSelectionRange(search.value.length, search.value.length); } catch (e) {}
    bindLinkModal(box);
  }
  async function reloadLinkResults(box) {
    var ls = linkState, turn = ++ls.seq;
    try {
      var p = await apiGet(linkQuery(ls, { q: ls.q }));
      if (turn !== ls.seq || linkState !== ls) return;
      ls.results = p.results || [];
      if (ls.target && !ls.results.some(function (c) { return Number(c.id) === Number(ls.target); })) ls.target = null;
      var host = box.querySelector('[data-ls-results]');
      if (host) host.innerHTML = linkResultsHtml(ls.results, ls.target);
      var sub = box.querySelector('[data-ls-submit]');
      if (sub) sub.disabled = !ls.target;
      bindLinkModal(box);
    } catch (e) { /* оставляем прошлый список */ }
  }
  function bindLinkModal(box) {
    var ls = linkState;
    box.querySelectorAll('[data-ls-card] input').forEach(function (inp) {
      inp.onchange = function () {
        ls.target = Number(inp.value);
        box.querySelectorAll('[data-ls-card]').forEach(function (l) { l.classList.toggle('on', l.querySelector('input').checked); });
        box.querySelector('[data-ls-submit]').disabled = false;
      };
    });
    box.querySelectorAll('input[name="wtb-ls-scope"]').forEach(function (inp) {
      inp.onchange = async function () {
        ls.scope = inp.value;
        if (ls.scope === 'single_item' && !ls.itemId && ls.itemChoices && ls.itemChoices.length) ls.itemId = ls.itemChoices[0].contract_item_id;
        if (ls.scope === 'single_item' && ls.itemId) {
          try { ls.preview = await apiGet(linkQuery(ls, { q: ls.q })); ls.results = ls.preview.results || []; } catch (e) {}
        }
        var host = box.querySelector('[data-ls-scope]');
        if (host) host.innerHTML = linkScopeHtml(ls);
        var ab = box.querySelector('[data-ls-archive-box]');
        if (ab) ab.innerHTML = linkArchiveHtml(ls);
        var res = box.querySelector('[data-ls-results]');
        if (res) res.innerHTML = linkResultsHtml(ls.results, ls.target);
        bindLinkModal(box);
      };
    });
    var pick = box.querySelector('[data-ls-item]');
    if (pick) pick.onchange = async function () {
      ls.itemId = Number(pick.value);
      try { ls.preview = await apiGet(linkQuery(ls, { q: ls.q })); } catch (e) {}
      var host = box.querySelector('[data-ls-scope]');
      if (host) host.innerHTML = linkScopeHtml(ls);
      var ab = box.querySelector('[data-ls-archive-box]');
      if (ab) ab.innerHTML = linkArchiveHtml(ls);
      bindLinkModal(box);
    };
    var arch = box.querySelector('[data-ls-archive]');
    if (arch) arch.onchange = function () { ls.archive = arch.checked; };
    var sub = box.querySelector('[data-ls-submit]');
    if (sub) sub.onclick = function () { submitLink(box); };
  }
  async function submitLink(box) {
    var ls = linkState;
    if (!ls || !ls.target) return;
    var sub = box.querySelector('[data-ls-submit]'), err = box.querySelector('[data-ls-error]');
    sub.disabled = true;
    var body = { target_component_id: ls.target, scope: ls.direct ? 'single_item' : ls.scope };
    if (ls.sourceId) body.source_component_id = ls.sourceId;
    if (ls.itemId && (ls.direct || ls.scope === 'single_item')) body.contract_item_id = ls.itemId;
    if (!ls.direct && ls.archive && ls.archiveInfo && ls.archiveInfo.can_archive) body.archive_source = true;
    try {
      var res = successfulPost(await apiPost('/api/supply/what-to-buy/link-to-stock', body));
      closeWtbModal();
      linkState = null;
      await refreshCurrent();
      var n = Number(res.updated) || 0;
      var text = 'Привязано к складу: обновлено составов ' + n;
      if (res.direct_purchase_item) text = 'Привязано к складу' + (Number(res.reserved_qty) > 0 ? ': зарезервировано ' + fmt(res.reserved_qty) : '');
      if (body.archive_source) text += res.archived ? ' · дубль архивирован' : ' · дубль не архивирован' + (res.archive && res.archive.reason ? ' (' + res.archive.reason + ')' : '');
      if (typeof showToast === 'function') showToast(text, 'success');
    } catch (e) {
      sub.disabled = false;
      if (err) { err.hidden = false; err.textContent = (e && e.message) || 'Не удалось привязать'; }
    }
  }
  // «Пришло» для покупной строки без состава
  async function openArrivedModal(itemId) {
    var row = findRowByItem(itemId) || {};
    var box = wtbModal('<div class="wtb-modal-h"><b>Позиция пришла</b></div><div class="wtb-modal-b"><div class="wtb-empty">Проверяем склад…</div></div>');
    var data = { candidates: [] };
    try { data = await apiGet('/api/supply/what-to-buy/arrived?contract_item_id=' + Number(itemId)); } catch (e) {}
    var cands = data.candidates || [];
    var html = '<div class="wtb-modal-h"><div><b>Позиция пришла</b><div class="wtb-ls-source"><span class="nm">' + _esc(row.name || data.name || '') + '</span></div></div>' +
      '<button type="button" class="wtb-modal-x" data-wtb-close aria-label="Закрыть">×</button></div><div class="wtb-modal-b">';
    if (cands.length) {
      html += '<div class="wtb-ls-note">На складе найдена похожая карточка — можно привязать её и отметить позицию поступившей.</div>' +
        '<div class="wtb-ls-list" role="radiogroup">' + cands.map(function (c, i) {
          return '<label class="wtb-ls-item' + (i === 0 ? ' on' : '') + '" data-arr-card="' + Number(c.id) + '"><input type="radio" name="wtb-arr-pick" value="' + Number(c.id) + '"' + (i === 0 ? ' checked' : '') + '>' +
            '<span class="wtb-ls-main"><b>' + _esc(c.name) + '</b><small>' + (c.sku ? 'Арт.: ' + _esc(c.sku) : '#' + Number(c.id)) + '</small></span>' +
            '<span class="wtb-ls-cat">' + _esc(c.category || '—') + '</span><span class="wtb-ls-qty">' + linkStockText(c) + '</span>' +
            '<span class="wtb-ls-sup">' + _esc(c.default_supplier || '—') + '</span></label>';
        }).join('') + '</div>';
    } else {
      html += '<div class="wtb-ls-note">Похожих складских карточек не найдено. Позиция будет отмечена поступившей и больше не попадёт в «Купить».</div>';
    }
    html += '<div class="wtb-action-error" role="alert" data-arr-error hidden></div></div><div class="wtb-modal-f">' +
      '<button type="button" class="btn btn-secondary" data-wtb-close>Отмена</button>' +
      '<button type="button" class="btn btn-secondary" data-arr-only>Просто отметить «Пришло»</button>' +
      (cands.length ? '<button type="button" class="btn btn-primary" data-arr-link>Привязать и отметить поступившей</button>' : '') + '</div>';
    box.querySelector('.wtb-modal').innerHTML = html;
    modalCloseButtons(box);
    box.querySelectorAll('[data-arr-card] input').forEach(function (inp) {
      inp.onchange = function () { box.querySelectorAll('[data-arr-card]').forEach(function (l) { l.classList.toggle('on', l.querySelector('input').checked); }); };
    });
    async function send(withLink) {
      var body = { contract_item_id: Number(itemId) };
      if (withLink) {
        var pick = box.querySelector('input[name="wtb-arr-pick"]:checked');
        if (!pick) return;
        body.target_component_id = Number(pick.value);
      }
      box.querySelectorAll('.wtb-modal-f button').forEach(function (b) { b.disabled = true; });
      try {
        var res = successfulPost(await apiPost('/api/supply/what-to-buy/arrived', body));
        closeWtbModal();
        await refreshCurrent();
        var linked = res.linked;
        if (typeof showToast === 'function') showToast(linked ? 'Привязано к складу и отмечено «Пришло»' + (Number(linked.reserved_qty) > 0 ? ' · зарезервировано ' + fmt(linked.reserved_qty) : '') : 'Отмечено «Пришло»: позиция больше не в закупке', 'success');
      } catch (e) {
        box.querySelectorAll('.wtb-modal-f button').forEach(function (b) { b.disabled = false; });
        var err = box.querySelector('[data-arr-error]');
        if (err) { err.hidden = false; err.textContent = (e && e.message) || 'Не удалось отметить'; }
      }
    }
    box.querySelector('[data-arr-only]').onclick = function () { send(false); };
    var lb = box.querySelector('[data-arr-link]');
    if (lb) lb.onclick = function () { send(true); };
  }
  function handleLinkClick(e) {
    var b = e.target.closest('[data-wtb-link-stock],[data-wtb-arrived-mark]');
    if (!b) return false;
    e.preventDefault(); e.stopPropagation();
    if (b.hasAttribute('data-wtb-arrived-mark')) { openArrivedModal(Number(b.getAttribute('data-wtb-arrived-mark'))); return true; }
    var iid = Number(b.getAttribute('data-item')) || null;
    var cid = Number(b.getAttribute('data-wtb-link-stock')) || null;
    var row = iid ? findRowByItem(iid) : null;
    var choices = null;
    if (b.hasAttribute('data-sources')) {
      try { choices = JSON.parse(b.getAttribute('data-sources')); } catch (x) { choices = null; }
    }
    openLinkModal({ sourceId: cid, itemId: b.hasAttribute('data-aggregate') ? null : iid, direct: b.hasAttribute('data-direct'),
      name: b.getAttribute('data-name') || '', sku: b.getAttribute('data-sku') || '',
      itemChoices: choices, itemLabel: row ? ((row.contract_number ? row.contract_number + ' · ' : '') + productName(row)) : '' });
    return true;
  }

  window.__wtbUtm = {
    isUtmGroup: isUtmGroup,
    utmKitsFiltered: utmKitsFiltered,
    utmTable: utmTable,
    utmBulkBarHtml: utmBulkBarHtml,
    utmFootHtml: utmFootHtml,
    buildUtmOrderPayload: buildUtmOrderPayload,
    renderUtmView: renderUtmView,
    st: st
  };
})();
