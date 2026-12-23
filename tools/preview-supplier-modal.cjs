const path=require('path');const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
(async()=>{
const b=await chromium.launch({executablePath:process.env.WTB_CHROMIUM_PATH});
const page=await b.newPage({viewport:{width:1440,height:950},deviceScaleFactor:2});
const errs=[];page.on('pageerror',e=>errs.push(e.message));
await page.route('**/fixture',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ru"><head><meta charset="utf-8"><link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/tabler-icons/3.34.0/tabler-icons.min.css"><link rel="stylesheet" href="/app.css"><link rel="stylesheet" href="/supply-what.css"></head><body style="margin:0;background:#f4f6fa;font-family:Inter,Arial,sans-serif"><main style="max-width:1300px;margin:24px auto;padding:0 20px"><h1 style="font-size:23px">Снабжение · Что закупить</h1><p class="page-subtitle"></p><div id="supply"></div></main></body></html>'}));
await page.goto('http://127.0.0.1:8399/fixture');
await page.evaluate(()=>{
 localStorage.setItem('wtb-sup-override',JSON.stringify({'ci:154:c:2':{id:167,name:'ООО Вектор'}}));
 window.showToast=()=>{};
 function child(id,name,qty,stock,sup){return Object.assign({component_id:id,name,sku:'C-'+id,unit:'шт.',qty_required:qty,need:qty,stock_allocated:stock,stock_available_to_reserve:0,reserved_qty:0,in_transit_allocated:0,to_buy:qty-stock,to_order:qty-stock,status:'to_buy',warnings:[]},sup||{});}
 const row={id:'ci:154',contract_id:18,contract_item_id:154,contract_number:'25ТД/10.26',position_no:2,name:'ЩУ-001.009',model_article:'ЩУ-001.009',qty:1,unit:'шт.',status:'to_buy',children:[
  child(1,'Блок питания 24 В 5 А',4,1,{supplier_id:152,supplier_name:'ООО Элком-Урал'}),
  child(2,'Автоматический выключатель 3P 16A',3,0),
  child(3,'Контактор КМИ-11210',2,0),
  child(4,'Реле ОВЕН ПР102',1,0,{supplier_id:69,supplier_name:'ИП Извекова Дилбар Закировна'}),
  child(5,'Клеммник WAGO 2002-1201',40,10)],data_errors:[],warnings:[],production:{state:'assembled',progress:40}};
 window.rows=[row];window.cards=[{contract_id:18,number:'25ТД/10.26',contractor_name:'Сырзавод Кострома',items_count:1}];
 window.apiGet=async url=>{
  if(url==='/api/suppliers')return {suppliers:[
   {id:167,name:'ООО Вектор',inn:'7451234567',contact_person:'Сергей Петров',phone:'+7 351 220-14-05',email:'zakaz@vektor74.ru',is_active:1},
   {id:69,name:'ИП Извекова Дилбар Закировна',inn:'745302118844',phone:'+7 912 400-21-17',is_active:1},
   {id:152,name:'ООО Элком-Урал',inn:'6671098765',contact_person:'Анна Смирнова',email:'opt@elcom-ural.ru',is_active:1},
   {id:201,name:'ООО Вектор-Пром',inn:'7449011223',contact_person:'Игорь Ланин',phone:'+7 351 777-02-30',is_active:1},
   {id:88,name:'АО Векторснаб',inn:'6658123400',is_active:1}]};
  const u=new URL(url,location.origin),cid=Number(u.searchParams.get('contract_id'));
  const cc=rows.flatMap(r=>r.children);cards[0].summary={lines:cc.length,stock_lines:cc.filter(c=>c.stock_allocated>0).length,in_transit_lines:0,to_buy_lines:cc.length};
  return JSON.parse(JSON.stringify({contracts:cards,min_stock:{items:[]},in_transit:[],items:cid?rows:[],contract:cards[0]}));};
 window.apiPost=async()=>({ok:true,data:{}});
});
await page.addScriptTag({path:path.join(root,'supply-what.js')});
await page.evaluate(()=>wtbTryLoad(document.getElementById('supply')));
await page.locator('[data-wtb-contract="18"]').click();
const prod=page.locator('[data-wtb-open="ci:154"]');
if(await prod.locator('.wtb-heading-toggle').getAttribute('aria-expanded')!=='true')await prod.locator('.wtb-heading-toggle').click();
for(const k of ['ci:154:c:2','ci:154:c:3','ci:154:c:5'])await page.locator('[data-wtb-line="'+k+'"]').check();
await page.waitForTimeout(400);
await page.evaluate(()=>document.fonts.ready);await page.waitForTimeout(800);
await page.locator('main').screenshot({path:path.join(root,'preview_table_supplier_col.png')});
// mass assign modal
await page.locator('[data-wtb-sup-sel]').click();await page.waitForSelector('#wtb-sup-q');
await page.fill('#wtb-sup-q','век');await page.locator('[data-wtb-sup-id="167"]').click();
await page.evaluate(()=>{document.querySelector('.wtb-modal-back').style.background='rgba(15,23,42,.55)';});
await page.waitForTimeout(300);
await page.screenshot({path:path.join(root,'preview_supplier_modal.png')});
await page.locator('#wtb-sup-save').click();await page.waitForTimeout(300);
const names=await page.locator('.wtb-sup-cell').allInnerTexts();
console.log('cells after save:',names.join(' | '));
console.log('errors',errs);
// check empty state
await page.locator('[data-wtb-sup-line="ci:154:c:1"]').click();await page.waitForSelector('#wtb-sup-q');await page.fill('#wtb-sup-q','zzz');
console.log('empty:',await page.locator('.wtb-sup-empty').innerText());
await b.close();})();