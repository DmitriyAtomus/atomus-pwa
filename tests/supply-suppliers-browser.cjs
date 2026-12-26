/* NODE_PATH=<playwright> node tests/supply-suppliers-browser.cjs
 * WTB_PREVIEW=<file.png> — дополнительно снять экран как на макете. */
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {openStand}=require('./supply-suppliers-fixture.cjs');
const near=(a,b)=>Math.abs(a-b)<=2;

(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.WTB_CHROMIUM_PATH?{executablePath:process.env.WTB_CHROMIUM_PATH}:{})});
 try{
  const {page,errors}=await openStand(browser);
  const card=key=>page.locator('[data-wsp-group="'+key+'"]');
  const row=(key,text)=>card(key).locator('tbody tr',{hasText:text});
  const keys=()=>page.locator('[data-wsp-group]').evaluateAll(x=>x.map(e=>e.dataset.wspGroup));
  const posts=kind=>page.evaluate(k=>fake.calls.filter(c=>c.method==='POST'&&c.url.endsWith(k)&&c.body.dry_run!==true),kind);
  const modalGone=()=>page.waitForFunction(()=>!document.getElementById('wtb-order-modal'));

  // Переключатель
  assert.equal(await page.locator('.wtb-seg').innerText().then(s=>s.replace(/\s+/g,' ')),'По договорам По поставщикам');
  await page.locator('[data-wtb-view="suppliers"]').click();
  await page.locator('.wsp-root').waitFor();
  assert.deepEqual(await page.evaluate(()=>fake.calls.filter(c=>c.url.includes('what-to-buy')).map(c=>c.url)),['/api/supply/what-to-buy','/api/supply/what-to-buy?view=products'],'один запрос на весь свод');
  assert.equal(await page.locator('[data-wtb-view="suppliers"]').getAttribute('aria-pressed'),'true');
  assert.match(await page.locator('.page-subtitle').innerText(),/^Свод всех комплектующих к закупке, сгруппированный по поставщикам — для заказа одним письмом$/);
  assert.deepEqual(await keys(),['s5','s6','s7','none'],'«Сначала крупные» по умолчанию, «Без поставщика» последним');
  assert.equal(await page.locator('[data-wsp-sort="size"]').getAttribute('aria-pressed'),'true');
  await page.locator('[data-wsp-sort="alpha"]').click();
  assert.deepEqual(await keys(),['s6','s7','s5','none'],'«По алфавиту»');
  await page.locator('[data-wsp-sort="size"]').click();
  assert.deepEqual(await keys(),['s5','s6','s7','none']);
  assert.match(await card('s5').innerText(),/zakaz@electrika\.ru/);
  assert.match(await card('s6').innerText(),/Нет email/);
  assert.match(await page.locator('.wsp-counts').innerText(),/Поставщиков: 3\s*Без поставщика: 3/);
  assert.match(await card('s5').innerText(),/3 поз\. · 112 шт\./);assert.match(await card('s5').innerText(),/к закупке/);
  assert.match(await card('none').innerText(),/3 позиции не распределены/);

  // Раскрытие и сводная строка
  assert.equal(await card('s5').locator('table').count(),0);
  await card('s5').locator('[data-wsp-expand]').click();
  await card('s6').locator('.wsp-title').click();
  const clamp=await row('s5','Клемма').innerText();
  assert.match(clamp,/Арт\.: 2002-1201/);assert.match(clamp,/100\sшт\./);assert.match(clamp,/Нужно: 100\sшт\.\s*На складе:\s0 · В пути:\s0/);
  assert.deepEqual(await row('s5','Клемма').locator('.wsp-tag').allInnerTexts().then(x=>x.map(s=>s.replace(/\u00a0/g,' '))),['27АГ · ЩУ Ш1 — 74 шт.','27АГ · ЩУ Ш2 — 10 шт.','28ТД · ЩУ Ш1 — 16 шт.']);
  assert.match(await row('s5','выключатель').innerText(),/Нужно: 5\sшт\.\s*На складе:\s1/);
  await card('s6').locator('.wsp-title').click();
  assert.equal(await card('s6').locator('table').count(),0,'повторный клик сворачивает');

  // Фильтр по договору
  const select=page.locator('[data-wsp-contract]');
  assert.equal(await select.locator('option').first().innerText(),'Договор: Все активные (2)');
  await select.selectOption('28');
  assert.deepEqual(await keys(),['s5','s7','s6','none']);
  assert.match(await row('s5','Клемма').innerText(),/16\sшт\./);
  assert.equal(await card('s5').locator('tbody tr').count(),1);
  await select.selectOption('');

  // Поиск: по детали, артикулу, поставщику; курсор остаётся в поле
  const search=page.locator('[data-wsp-search]');
  await search.click();await page.keyboard.type('gl070',{delay:15});
  assert.deepEqual(await keys(),['s6']);assert.equal(await card('s6').locator('tbody tr').count(),1);
  assert.equal(await page.evaluate(()=>document.activeElement.hasAttribute('data-wsp-search')),true);
  await search.fill('электрика');assert.deepEqual(await keys(),['s5']);assert.equal(await card('s5').locator('tbody tr').count(),3);
  await search.fill('нет такого');assert.match(await page.locator('.wtb-empty').innerText(),/ничего не найдено/);
  await search.fill('');

  // Чекбоксы
  const order=card('s5').locator('.wsp-foot [data-wsp-order]');
  assert.equal(await order.isDisabled(),true);assert.match(await order.innerText(),/\(0\)/);
  await row('s5','Клемма').locator('input').check();await row('s5','Реле').locator('input').check();
  assert.match(await order.innerText(),/Сформировать заказ и письмо \(2\)/);
  assert.equal(await card('s5').locator('[data-wsp-all]').evaluate(e=>e.indeterminate),true);
  assert.match(await card('s5').locator('.wsp-foot').innerText(),/Отмечено позиций: 2 из 3 \(108 шт\.\)/);
  await card('s5').locator('[data-wsp-all]').check();assert.match(await order.innerText(),/\(3\)/);
  await card('s5').locator('[data-wsp-all]').uncheck();assert.equal(await order.isDisabled(),true);
  await row('s5','Клемма').locator('input').check();await row('s5','Реле').locator('input').check();

  // РЕГРЕССИЯ: фоновое /api/changes ничего не сбрасывает
  await card('none').locator('[data-wsp-expand]').click();
  await select.selectOption('27');
  await search.fill('о');await search.blur();
  await page.evaluate(()=>{document.querySelector('.screen').style.paddingBottom='900px';window.scrollTo(0,260);});
  const snap=()=>page.evaluate(()=>({mode:document.querySelector('.wtb-seg .on').textContent,contract:document.querySelector('[data-wsp-contract]').value,q:document.querySelector('[data-wsp-search]').value,
   open:[...document.querySelectorAll('.wsp-card.open')].map(e=>e.dataset.wspGroup),checked:[...document.querySelectorAll('[data-wsp-row]:checked')].map(e=>e.dataset.wspRow),y:Math.round(scrollY)}));
  const before=await snap();assert.equal(before.y,260);assert.equal(before.checked.length,2);assert.deepEqual(before.open,['s5','none']);
  const change=()=>page.evaluate(()=>{fake.changes=['supply_order'];return tick();});
  await page.evaluate(()=>{const r=fake.rows.find(x=>x.contract_item_id===154).children.find(c=>c.component_id===13);r.need=r.to_buy=r.to_order=7;});
  assert.equal(await change(),true,'обновление действительно выполнилось');
  await page.waitForTimeout(120);
  assert.deepEqual(await snap(),before);
  assert.match(await row('s5','Реле').innerText(),/9\sшт\./,'данные при этом свежие');
  // прокрутили, пока грузилось — позиция не отскакивает назад
  await page.evaluate(()=>{fake.delay=400;fake.changes=['x'];window.pending=tick();});
  await page.waitForTimeout(120); // общий таймер app-1.js (60 мс) уже отработал
  await page.evaluate(()=>window.scrollTo(0,420));
  await page.evaluate(()=>pending);const y2=(await snap()).y;assert.ok(near(y2,420),y2+' прокрутка во время загрузки сохранена');
  await page.evaluate(()=>{fake.delay=0;});
  // сеть моргнула — экран не сбрасывается на договоры
  await page.evaluate(()=>{fake.failNext='what-to-buy';});await change();
  assert.deepEqual({...(await snap()),y:0},{...before,y:0});
  // человек печатает — обновление ждёт
  await search.focus();const reads=()=>page.evaluate(()=>fake.calls.filter(c=>c.url.includes('what-to-buy')).length);const n0=await reads();
  assert.equal(await change(),false);assert.equal(await reads(),n0);await search.blur();
  // новая потребность не попадает в отметку незаметно
  await page.evaluate(()=>{fake.rows.find(x=>x.contract_item_id===153).children.push(fake.child(13,'Реле промежуточное 24 В DC, 4 группы','RP-5-4-24DC',5,5));});
  await change();
  assert.equal(await row('s5','Реле').locator('input').evaluate(e=>e.indeterminate&&!e.checked),true);
  assert.match(await card('s5').locator('.wsp-foot').innerText(),/Отмечено позиций: 2 из 3 \(93 шт\.\)/);
  // уход в «По договорам» и обратно
  await page.locator('[data-wtb-view="landing"]').click();await page.locator('.wtb-lcards').waitFor();
  await page.locator('[data-wtb-view="suppliers"]').click();await page.locator('.wsp-root').waitFor();
  assert.deepEqual((await snap()).open,before.open);assert.equal((await snap()).contract,'27');
  await select.selectOption('');await search.fill('');
  await page.evaluate(()=>{fake.rows.find(x=>x.contract_item_id===153).children.pop();});await search.blur();await change();

  // Письмо
  await card('s5').locator('[data-wsp-letter]').click();
  const text=()=>page.locator('[data-letter-text]').inputValue();
  assert.match(await text(),/^Здравствуйте!/);assert.match(await text(),/1\. Клемма проходная WAGO 2002-1201, 2,5 мм², арт\. 2002-1201 — 100 шт\.\n2\. Реле[^\n]+ — 9 шт\./);
  assert.doesNotMatch(await text(),/27АГ/);
  await page.locator('[data-letter-details]').check();assert.match(await text(),/· 27АГ · ЩУ Ш1 — 74 шт\./);
  await page.locator('[data-letter-copy]').click();
  await page.locator('[data-letter-copy]',{hasText:'Скопировано!'}).waitFor();
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),await text());
  // с открытым окном фон не вмешивается
  assert.equal(await change(),false);assert.equal(await page.locator('[data-letter-text]').count(),1);
  await page.locator('#wtb-order-modal .btn[data-wtb-close]').click();
  await page.evaluate(()=>tick());

  // Единый заказ по двум договорам
  await row('s5','Клемма').locator('input').check();
  assert.match(await order.innerText(),/\(2\)/);
  await card('s5').locator('.wsp-foot [data-wsp-order]').click();
  const create=page.locator('[data-wsp-create]');
  await page.waitForFunction(()=>document.querySelector('[data-wsp-create]')?.disabled===false);
  assert.match(await page.locator('#wtb-order-modal').innerText(),/1 общий заказ в разделе «Заказы»: 2 позиции \(109 шт\.\)[\s\S]*автоматически не отправляется/);
  assert.equal((await posts('/ordered')).length,0,'до подтверждения ничего не записано');
  if(process.env.WTB_QA_OUTPUT)await page.screenshot({path:process.env.WTB_QA_OUTPUT+'/order-modal.png'});
  await page.evaluate(()=>{fake.failNext='/ordered';});
  await create.click();await page.locator('[data-wsp-error]:not([hidden])').waitFor();
  await create.click();await page.locator('[data-wsp-open-order]').waitFor();
  const sent=await posts('/ordered');assert.equal(sent.length,2);assert.equal(sent[0].body.request_id,sent[1].body.request_id,'повтор с тем же номером операции');
  const body=sent[1].body;assert.equal(body.mode,'order');assert.equal(body.supplier_id,5);assert.equal(body.create_separate,true);
  assert.deepEqual(body.items.map(i=>[i.contract_id,i.contract_item_id,i.component_id,i.qty]).sort((a,b)=>a[2]-b[2]||a[1]-b[1]),[[27,154,11,74],[27,155,11,10],[28,201,11,16],[27,154,13,7],[27,155,13,2]]);
  assert.equal(await page.evaluate(()=>fake.orders.length),1);
  await page.locator('[data-wsp-open-order]').click();assert.equal(await page.evaluate(()=>openedOrder),700);
  await modalGone();
  assert.equal(await row('s5','Клемма').count(),0);assert.equal(await card('s5').locator('tbody tr').count(),1);
  assert.equal(await page.locator('[data-wsp-row]:checked').count(),0);
  assert.equal(await page.locator('.wtb-seg .on').innerText(),'По поставщикам');

  // Черновик не задваивается
  await page.evaluate(()=>{const c=fake.rows[0].children[0];c.to_order=0;c.drafts=[{order_id:9,order_label:'ORD-9'}];});await change();
  assert.match(await row('s5','выключатель').innerText(),/черновик ORD-9/);
  await row('s5','выключатель').locator('input').check();await order.click();
  assert.match(await page.locator('#wtb-order-modal').innerText(),/Уже в черновиках, в этот заказ не войдёт: Автоматический[^\n]+ — 1 шт\./);
  await page.locator('#wtb-order-modal .btn[data-wtb-close]').click();

  // «Уже заказали»: сводная строка раскрывается в исходные
  await card('s7').locator('.wsp-title').click();
  await card('s7').locator('[data-wsp-all]').check();
  await card('s7').locator('[data-wsp-recorded]').click();
  await page.waitForFunction(()=>document.querySelector('[data-manual-submit]')?.disabled===false);
  assert.equal(await page.locator('.wtb-manual-line').count(),2);assert.equal(await page.locator('[data-manual-supplier]').inputValue(),'7');
  await page.locator('[data-manual-submit]').click();await modalGone();await card('s7').waitFor({state:'detached'});
  const marked=(await posts('/ordered')).at(-1).body;assert.equal(marked.mode,undefined);
  assert.deepEqual(marked.items.map(i=>[i.contract_id,i.contract_item_id,i.qty]),[[27,154,4],[28,201,2]]);

  // «Без поставщика»: по строке и массово
  await page.locator('[data-wsp-none]').click();
  assert.equal(await card('none').locator('table').count(),1);
  assert.equal(await card('none').locator('[data-wsp-assign]').isDisabled(),true);
  await row('none','Кнопка').locator('[data-wsp-assign-row]').click();
  await page.locator('[data-wtb-sup-id="6"]').click();await page.locator('#wtb-sup-save').click();await modalGone();
  assert.deepEqual((await posts('/supplier')).at(-1).body.items.map(i=>i.key),['ci:154:c:42','ci:201:c:42']);
  assert.match(await page.locator('.wsp-counts').innerText(),/Без поставщика: 2/);
  await card('none').locator('[data-wsp-all]').check();
  await card('none').locator('[data-wsp-assign]').click();
  await page.locator('[data-wtb-sup-id="5"]').click();await page.locator('#wtb-sup-save').click();await modalGone();
  await card('none').waitFor({state:'detached'});
  assert.equal(await page.locator('[data-wsp-none]').isDisabled(),true);
  assert.match(await card('s5').innerText(),/7 шт\. \+ 8 м/);
  assert.equal(await page.locator('.wtb-seg .on').innerText(),'По поставщикам');

  // Ширины: нет горизонтального скролла страницы
  for(const width of [1366,1024,390]){await page.setViewportSize({width,height:844});
   await page.evaluate(w=>{document.getElementById('app').className='app '+(w<900?'mobile':'desktop')+'-layout';},width);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow '+width);
   assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('.wsp-root button,.wsp-root select,.wsp-root input')].filter(e=>e.offsetWidth&&e.getBoundingClientRect().right>innerWidth).map(e=>e.outerHTML.slice(0,80))),[],'обрезанные кнопки '+width);
   if(process.env.WTB_QA_OUTPUT)await page.screenshot({path:process.env.WTB_QA_OUTPUT+'/suppliers-'+width+'.png',fullPage:true});}
  assert.deepEqual(errors,[]);

  if(process.env.WTB_PREVIEW){
   const shot=await openStand(browser,{width:1400,height:900,scale:2,icons:true}),p=shot.page;
   await p.locator('[data-wtb-view="suppliers"]').click();
   for(const key of ['s5','s6']){await p.locator('[data-wsp-group="'+key+'"] [data-wsp-expand]').click();await p.locator('[data-wsp-group="'+key+'"] [data-wsp-row]').first().check();}
   await p.locator('[data-wsp-group="s5"] [data-wsp-all]').check();
   await p.mouse.move(0,0);await p.evaluate(()=>document.activeElement.blur());await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(600);
   await p.screenshot({path:process.env.WTB_PREVIEW,fullPage:true});
  }
  console.log('PASS «По поставщикам»: переключатель, фильтр, поиск, сводные строки, чекбоксы, /api/changes, письмо, единый заказ, «Уже заказали», назначение поставщика, 390–1400 px.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
