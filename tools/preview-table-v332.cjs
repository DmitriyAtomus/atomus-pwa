const path=require('path');const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
(async()=>{
const b=await chromium.launch({executablePath:process.env.WTB_CHROMIUM_PATH});
const page=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:2});
const errs=[];page.on('pageerror',e=>errs.push(e.message));
await page.route('**/fixture',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ru"><head><meta charset="utf-8"><link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/tabler-icons/3.34.0/tabler-icons.min.css"><link rel="stylesheet" href="/app.css"><link rel="stylesheet" href="/supply-what.css"></head><body style="margin:0;background:#f4f6fa;font-family:Inter,Arial,sans-serif"><main style="max-width:1200px;margin:24px auto;padding:0 20px"><h1 style="font-size:23px">Снабжение · Что закупить</h1><p class="page-subtitle"></p><div id="supply"></div></main></body></html>'}));
await page.goto('http://127.0.0.1:8399/fixture');
await page.evaluate(()=>{
 window.showToast=()=>{};
 function child(id,name,qty,stock,x){return Object.assign({component_id:id,name,sku:'C-'+id,unit:'шт.',qty_required:qty,need:qty,stock_on_hand:stock,stock_allocated:Math.min(stock,qty),stock_free:stock,stock_available_to_reserve:0,reserved_qty:0,in_transit_allocated:0,to_buy:Math.max(0,qty-stock),to_order:Math.max(0,qty-stock),status:qty>stock?'to_buy':'in_stock_not_reserved',warnings:[]},x||{});}
 const names=['Автоматический выключатель 3P 16A','Контактор КМИ-11210','Реле ОВЕН ПР102','Клеммник WAGO 2002-1201','Кабель-канал 40×60','DIN-рейка 35 мм','Кнопка «Пуск» зелёная','Кнопка «Стоп» красная','Лампа сигнальная 24 В','Переключатель 0-1','Термореле ТР-2','Преобразователь частоты 1,5 кВт','Датчик температуры Pt100','Провод ПуГВ 1,5','Наконечники НШВИ 1,5','Маркировка проводов','Вентилятор щита 120 мм','Решётка вентилятора','Замок корпуса'];
 const ch=[child(1,'Блок питания 24 В 5 А',1,0,{supplier_id:152,supplier_name:'ООО ТД Электрика'}),child(2,'Шина PE медная',1,20,{stock_free:18,stock_available_to_reserve:5,to_buy:0,to_order:0})];
 names.forEach((n,i)=>ch.push(child(i+3,n,1+(i%4),i%5===0?2:0,i%3===0?{supplier_id:152,supplier_name:'ООО ТД Электрика'}:i%3===1?{supplier_id:167,supplier_name:'ООО Вектор'}:{})));
 const row={id:'ci:154',contract_id:18,contract_item_id:154,contract_number:'25ТД/10.26',position_no:1,name:'Ш1',model_article:'Ш1',qty:1,unit:'шт.',status:'to_buy',children:ch,data_errors:[],warnings:[],production:{state:'assembled',progress:40}};
 window.rows=[row];window.cards=[{contract_id:18,number:'25ТД/10.26',contractor_name:'Сырзавод Кострома',items_count:1}];
 window.apiGet=async url=>{
  if(url==='/api/suppliers')return {suppliers:[{id:167,name:'ООО Вектор',is_active:1},{id:152,name:'ООО ТД Электрика',is_active:1}]};
  const u=new URL(url,location.origin),cid=Number(u.searchParams.get('contract_id'));
  const cc=rows.flatMap(r=>r.children);cards[0].summary={lines:cc.length,stock_lines:2,in_transit_lines:0,to_buy_lines:cc.length-1};
  return JSON.parse(JSON.stringify({contracts:cards,min_stock:{items:[]},in_transit:[],items:cid?rows:[],contract:cards[0]}));};
 window.apiPost=async()=>({ok:true,data:{}});
});
await page.addScriptTag({path:path.join(root,'supply-what.js')});
await page.evaluate(()=>wtbTryLoad(document.getElementById('supply')));
await page.locator('[data-wtb-contract="18"]').click();
const t=page.locator('[data-wtb-open="ci:154"] .wtb-heading-toggle');
if(await t.getAttribute('aria-expanded')!=='true')await t.click();
{const bx=page.locator('input[data-wtb-line]');for(const i of [0,2,3])await bx.nth(i).check();}
await page.evaluate(()=>document.fonts.ready);await page.waitForTimeout(800);
const H=await page.evaluate(()=>document.documentElement.scrollHeight-innerHeight);
for(const y of [0,Math.round(H/2),H]){await page.evaluate(v=>scrollTo(0,v),y);await page.waitForTimeout(60);
 console.log('y',y,await page.evaluate(()=>{const r=document.querySelector('.wtb-orderbar.on').getBoundingClientRect();return [Math.round(r.top),Math.round(r.bottom),innerHeight,Math.round(r.left),Math.round(r.width)].join(',');}));}
const trunc=await page.locator('.wtb-supchip .nm').evaluateAll(e=>e.filter(x=>x.scrollWidth>x.clientWidth).map(x=>x.textContent));
console.log('truncated chips',trunc.length,trunc.slice(0,3));
const wrap=await page.locator('.wtb-ns-row b').evaluateAll(e=>e.filter(x=>x.getClientRects().length>1).length);console.log('wrapped ns',wrap);
// scroll so the PE row (20 шт) is visible
await page.evaluate(()=>{const r=document.querySelector('[data-wtb-open="ci:154"] table.wtb-comp');scrollTo(0,r.getBoundingClientRect().top+scrollY-150);});
await page.waitForTimeout(200);
await page.screenshot({path:path.join(root,'preview_table_v332.png')});
console.log('errors',errs);await b.close();})();