/* NODE_PATH=/workspace/pw-tools/node_modules node tests/supply-link-to-stock-browser.cjs
 * v2.46.334: «Привязать к складу» и «Пришло» в «Что закупить». Изолированные фикстуры, без продакшена.
 * WTB_PREVIEW_DIR=<dir> — сохранить скриншоты. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const previewDir=process.env.WTB_PREVIEW_DIR||'';

const fixture=()=>{
 window.calls=[]; window.toasts=[]; window.showToast=(text,type)=>toasts.push({text,type});
 const comp=(id,name,extra)=>Object.assign({component_id:id,name,sku:'',unit:'шт.',qty_required:1,need:1,stock_allocated:0,stock_on_hand:0,stock_free:0,stock_available_to_reserve:0,reserved_qty:0,in_transit_allocated:0,to_buy:1,to_order:1,status:'to_buy',warnings:[]},extra||{});
 const sh1={id:'ci:154',contract_id:18,contract_item_id:154,contract_number:'27АГ/12.26',position_no:1,name:'Ш1',model_id:5,model_article:'Ш1',qty:1,unit:'шт.',status:'to_buy',supply_kind:'assembly',
  children:[comp(1151,'Панель оператора сенсорная Kinco GL070E, шт.'),comp(300,'Автомат 16А',{need:2,to_buy:0,to_order:0,stock_allocated:2,stock_on_hand:2,stock_available_to_reserve:2,status:'in_stock_not_reserved'})],data_errors:[],warnings:[]};
 const shelf={id:'ci:160',contract_id:18,contract_item_id:160,contract_number:'27АГ/12.26',position_no:2,name:'Стеллаж 600*400',model_id:null,qty:1,unit:'шт.',status:'to_buy',supply_kind:'free_text',children:[],direct_need:1,direct_to_buy:1,to_buy_qty:1,to_order:1,data_errors:[],warnings:[]};
 const rack={id:'ci:161',contract_id:18,contract_item_id:161,contract_number:'27АГ/12.26',position_no:3,name:'Полка 600*400',model_id:null,qty:1,unit:'шт.',status:'to_buy',supply_kind:'free_text',children:[],direct_need:1,direct_to_buy:1,to_buy_qty:1,to_order:1,data_errors:[],warnings:[]};
 window.rows=[sh1,shelf,rack];
 window.cards=[{contract_id:18,number:'27АГ/12.26',contractor_name:'Тест',items_count:3}];
 const cards=[
  {id:475,name:'Панель оператора GL070E 7',sku:'GL070E',category:'Автоматика',stock_total:12,stock_reserved:0,stock_free:12,default_supplier:'Kinco',unit:'шт.'},
  {id:1151,name:'Панель оператора сенсорная Kinco GL070E, шт.',sku:'',category:'Автоматика',stock_total:0,stock_reserved:0,stock_free:0,default_supplier:'',unit:'шт.'},
  {id:700,name:'Стеллаж 600×400 оцинкованный',sku:'',category:'Мебель',stock_total:3,stock_reserved:0,stock_free:3,default_supplier:'МеталлСервис',unit:'шт.'},
  {id:701,name:'Полка 600×400',sku:'',category:'Мебель',stock_total:4,stock_reserved:0,stock_free:4,default_supplier:'МеталлСервис',unit:'шт.'}];
 const norm=s=>String(s||'').toLowerCase().replace(/(\d)\s*[*xх×]\s*(?=\d)/g,'$1×');
 window.linked=false;
 window.apiGet=async url=>{
  calls.push({method:'GET',url});
  const u=new URL(url,location.origin);
  if(u.pathname.endsWith('/link-to-stock')){
   const q=norm(u.searchParams.get('q'));
   const src=Number(u.searchParams.get('source_component_id'))||null;
   const item=Number(u.searchParams.get('contract_item_id'))||null;
   const toks=q.split(/[\s,]+/).filter(Boolean);
   const results=cards.filter(c=>c.id!==src&&toks.every(t=>norm(c.name+' '+c.sku).includes(t)));
   const direct=!src;
   return {ok:true,kind:direct?'purchase_item':'component',
    source:direct?{id:null,name:(rows.find(r=>r.contract_item_id===item)||{}).name,stock_total:0}:{id:src,name:'Панель оператора сенсорная Kinco GL070E, шт.',sku:'',unit:'шт.',stock_total:0,stock_reserved:0},
    models:direct?[]:[{model_id:5,article:'Ш1',name:'Щит Ш1',qty_required:1},{model_id:6,article:'Ш2',name:'Щит Ш2',qty_required:1}],
    items:direct?[{contract_item_id:item,name:'Стеллаж'}]:[{contract_item_id:154,contract_number:'27АГ/12.26',name:'Ш1'},{contract_item_id:155,contract_number:'27АГ/12.26',name:'Ш2'}],
    archive_all_models:{can_archive:true,reason:''},archive_single_item:{can_archive:false,reason:'Нельзя архивировать: состав модели остаётся с этой карточкой для других изделий'},
    archive:{can_archive:!direct,reason:direct?'Архивировать нечего':''},results,query:q};
  }
  if(u.pathname.endsWith('/arrived')){
   const item=Number(u.searchParams.get('contract_item_id'));
   return {ok:true,candidates:item===161?[cards[3]]:[]};
  }
  const cid=Number(u.searchParams.get('contract_id'));
  const data={contracts:cards0,items:cid||u.searchParams.has('view')?rows:[],contract:cards0[0]};
  return JSON.parse(JSON.stringify(data));
 };
 window.cards0=cards_=window.cards;
 window.apiPost=async(url,body)=>{
  calls.push({method:'POST',url,body:JSON.parse(JSON.stringify(body))});
  if(url.endsWith('/link-to-stock')){
   if(body.source_component_id===1151&&body.target_component_id===475){
    const r=rows.find(x=>x.contract_item_id===154);
    r.children[0]=comp(475,'Панель оператора GL070E 7',{to_buy:0,to_order:0,stock_allocated:1,stock_on_hand:12,stock_free:11,stock_available_to_reserve:1,status:'in_stock_not_reserved'});
    return {ok:true,data:{ok:true,updated:2,archived:!!body.archive_source}};
   }
   if(body.contract_item_id===160){
    const i=rows.findIndex(x=>x.contract_item_id===160);
    rows[i]=Object.assign({},rows[i],{supply_kind:'component',to_buy_qty:0,direct_to_buy:0,children:[comp(700,'Стеллаж 600×400 оцинкованный',{to_buy:0,to_order:0,reserved_qty:1,stock_on_hand:3,stock_allocated:0,status:'reserved'})]});
    return {ok:true,data:{ok:true,updated:1,direct_purchase_item:true,reserved_qty:1}};
   }
  }
  if(url.endsWith('/arrived')){
   const i=rows.findIndex(x=>x.contract_item_id===body.contract_item_id);
   rows[i]=Object.assign({},rows[i],{direct_to_buy:0,to_buy_qty:0,to_order:0,direct_need:0});
   return {ok:true,data:{ok:true,purchase_status:'received',linked:null}};
  }
  if(url.endsWith('/reserve'))return {ok:true,data:{ok:true,items:[]}};
  throw Error('Unexpected POST '+url);
 };
};
let cards_;

(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.WTB_CHROMIUM_PATH?{executablePath:process.env.WTB_CHROMIUM_PATH}:{})});
 const shot=async(page,name)=>{ if(previewDir){fs.mkdirSync(previewDir,{recursive:true}); await page.screenshot({path:path.join(previewDir,name)});} };
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  const boot=async()=>{
   await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f4f6fa;font-family:Arial"><main style="max-width:1300px;margin:24px auto;padding:0 20px"><h1 style="font-size:23px">Снабжение · Что закупить</h1><p class="page-subtitle"></p><div id="supply"></div></main></body></html>'}));
   await page.goto('http://127.0.0.1:8311/link-fixture');
   await page.addStyleTag({path:path.join(root,'supply-what.css')});
   await page.evaluate(fixture);
   await page.addScriptTag({path:path.join(root,'supply-what.js')});
   await page.evaluate(()=>wtbTryLoad(document.getElementById('supply')));
  };
  await boot();
  await page.locator('[data-wtb-contract="18"]').click();
  const sh1=page.locator('[data-wtb-open="ci:154"]');
  if(await sh1.locator('.wtb-heading-toggle').getAttribute('aria-expanded')!=='true') await sh1.locator('.wtb-heading-toggle').click();
  const dupRow=sh1.locator('tbody tr',{hasText:'Kinco GL070E'});
  assert.equal(await dupRow.locator('[data-wtb-link-stock]').count(),1,'кнопка в строке состава');
  assert.equal(await sh1.locator('tbody tr',{hasText:'Автомат 16А'}).locator('[data-wtb-link-stock]').count(),0,'у строки без нехватки кнопки нет');
  await shot(page,'preview_link_button_row.png');

  // Покупные строки без состава: «Привязать к складу» и «Пришло» рядом с «Заказать» / «Уже заказали»
  const shelf=page.locator('[data-wtb-open="ci:160"]');
  assert.match(await shelf.innerText(),/0 позиций в составе/);
  const acts=await shelf.locator('.wtb-cstat').innerText();
  assert.match(acts,/Заказать[\s\S]*Уже заказали[\s\S]*Привязать к складу[\s\S]*Пришло/);

  // Модалка: автоподстановка GL070E
  await dupRow.locator('[data-wtb-link-stock]').click();
  const modal=page.locator('#wtb-order-modal');
  await modal.locator('[data-ls-search]').waitFor();
  await modal.locator('[data-ls-card="475"]').waitFor();
  assert.match(await modal.locator('[data-ls-search]').inputValue(),/GL070E/i);
  assert.match(await modal.locator('.wtb-ls-source').innerText(),/Карточка #1151[\s\S]*Остаток на этой карточке: 0/);
  assert.equal(await modal.locator('[data-ls-card="1151"]').count(),0,'исходная карточка исключена');
  const cardText=await modal.locator('[data-ls-card="475"]').innerText();
  assert.match(cardText,/Панель оператора GL070E 7/); assert.match(cardText,/Автоматика/); assert.match(cardText,/12\s*\/\s*12/); assert.match(cardText,/Kinco/);
  assert.equal(await modal.locator('[data-ls-submit]').isDisabled(),true);
  assert.equal(await modal.locator('input[name="wtb-ls-scope"][value="all_models"]').isChecked(),true);
  assert.match(await modal.locator('.wtb-ls-models').innerText(),/Ш1[\s\S]*Ш2/);
  assert.equal(await modal.locator('[data-ls-archive]').isDisabled(),false,'пустой дубль можно архивировать при замене во всех составах');
  await modal.locator('input[name="wtb-ls-scope"][value="single_item"]').check();
  await page.waitForTimeout(150);
  assert.equal(await modal.locator('[data-ls-archive]').isDisabled(),true,'при замене в одном изделии архив недоступен');
  assert.match(await modal.locator('[data-ls-archive-box]').innerText(),/Нельзя архивировать/);
  await modal.locator('input[name="wtb-ls-scope"][value="all_models"]').check();
  await page.waitForTimeout(150);
  await modal.locator('[data-ls-card="475"]').click();
  assert.equal(await modal.locator('[data-ls-submit]').isDisabled(),false);
  await modal.locator('[data-ls-archive]').check();
  await shot(page,'preview_link_to_stock.png');
  await page.evaluate(()=>window.scrollTo(0,0));
  await modal.locator('[data-ls-submit]').click();
  await page.waitForFunction(()=>!document.getElementById('wtb-order-modal'));
  const post=await page.evaluate(()=>calls.filter(c=>c.method==='POST'&&c.url.endsWith('/link-to-stock')).map(c=>c.body));
  assert.deepEqual(post,[{target_component_id:475,scope:'all_models',source_component_id:1151,archive_source:true}]);
  await page.waitForFunction(()=>document.querySelector('[data-wtb-open="ci:154"]').innerText.includes('GL070E 7'));
  const newRow=sh1.locator('tbody tr',{hasText:'GL070E 7'});
  assert.match(await newRow.innerText(),/Зарезервировать/);
  assert.equal(await sh1.locator('.wtb-heading-toggle').getAttribute('aria-expanded'),'true','раскрытое изделие сохранилось');
  assert.match(await page.evaluate(()=>toasts.map(t=>t.text).join('|')),/Привязано к складу: обновлено составов 2 · дубль архивирован/);

  // Покупная строка без состава: нормализация 600*400 → 600×400
  await shelf.locator('[data-wtb-link-stock]').click();
  await modal.locator('[data-ls-search]').waitFor();
  const sq=await modal.locator('[data-ls-search]').inputValue();
  assert.match(sq,/600×400/);
  await modal.locator('[data-ls-card="700"]').waitFor();
  assert.match(await modal.locator('.wtb-ls-scope').innerText(),/Покупная строка договора без состава/);
  assert.equal(await modal.locator('[data-ls-archive]').count(),0);
  await modal.locator('[data-ls-search]').fill('600*400');
  await page.waitForTimeout(400);
  assert.ok(await modal.locator('[data-ls-card="700"]').count()>=1);
  await modal.locator('[data-ls-card="700"]').click();
  await modal.locator('[data-ls-submit]').click();
  await page.waitForFunction(()=>!document.getElementById('wtb-order-modal'));
  const p2=await page.evaluate(()=>calls.filter(c=>c.method==='POST'&&c.url.endsWith('/link-to-stock')).map(c=>c.body)[1]);
  assert.deepEqual(p2,{target_component_id:700,scope:'single_item',contract_item_id:160});
  await page.waitForFunction(()=>document.querySelector('[data-wtb-open="ci:160"]').textContent.includes('оцинкованный'));
  assert.match(await page.evaluate(()=>toasts.map(t=>t.text).join('|')),/зарезервировано 1/);

  // «Пришло»: найдена похожая карточка
  const rack=page.locator('[data-wtb-open="ci:161"]');
  await rack.locator('[data-wtb-arrived-mark]').click();
  await modal.locator('[data-arr-only]').waitFor();
  assert.match(await modal.innerText(),/На складе найдена похожая карточка/);
  assert.equal(await modal.locator('[data-arr-card="701"]').count(),1);
  await shot(page,'preview_arrived.png');
  await modal.locator('[data-arr-only]').click();
  await page.waitForFunction(()=>!document.getElementById('wtb-order-modal'));
  assert.deepEqual(await page.evaluate(()=>calls.filter(c=>c.method==='POST'&&c.url.endsWith('/arrived')).map(c=>c.body)),[{contract_item_id:161}]);
  await page.waitForFunction(()=>!/Купить 1 поз/.test(document.querySelector('[data-wtb-open="ci:161"]').innerText));

  // Режим «По поставщикам»
  await page.evaluate(()=>{});
  await boot();
  await page.locator('[data-wtb-view="suppliers"]').click();
  await page.locator('.wsp-root').waitFor();
  for(const g of await page.locator('[data-wsp-expand]').all()) await g.click();
  const supRow=page.locator('.wsp-table tbody tr',{hasText:'Kinco GL070E'}).first();
  assert.equal(await supRow.locator('[data-wtb-link-stock]').count(),1,'кнопка в режиме «По поставщикам»');
  const supShelf=page.locator('.wsp-table tbody tr',{hasText:'Стеллаж'}).first();
  assert.equal(await supShelf.locator('[data-wtb-link-stock]').count(),1);
  assert.equal(await supShelf.locator('[data-wtb-arrived-mark]').count(),1);
  await shot(page,'preview_suppliers_buttons.png');
  await supRow.locator('[data-wtb-link-stock]').click();
  await modal.locator('[data-ls-card="475"]').waitFor();
  assert.match(await modal.locator('[data-ls-search]').inputValue(),/GL070E/i);
  await modal.locator('input[name="wtb-ls-scope"][value="single_item"]').check();
  await page.waitForTimeout(200);
  assert.ok(await modal.locator('[data-ls-item]').count()===1,'выбор изделия из списка источников');
  await modal.locator('[data-ls-card="475"]').click();
  await modal.locator('[data-ls-submit]').click();
  await page.waitForFunction(()=>!document.getElementById('wtb-order-modal'));
  const p3=await page.evaluate(()=>calls.filter(c=>c.method==='POST'&&c.url.endsWith('/link-to-stock')).map(c=>c.body)[0]);
  assert.equal(p3.scope,'single_item'); assert.equal(p3.contract_item_id,154); assert.equal(p3.source_component_id,1151);
  await page.locator('.wsp-root').waitFor();
  assert.equal(await page.locator('[data-wtb-view="suppliers"]').getAttribute('aria-pressed'),'true','режим «По поставщикам» сохранён');
  await page.waitForFunction(()=>![...document.querySelectorAll('.wsp-table tbody tr')].some(r=>r.innerText.includes('Kinco GL070E')));
  assert.deepEqual(errors,[]);
  console.log('supply-link-to-stock-browser: OK');
 } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exit(1);});
