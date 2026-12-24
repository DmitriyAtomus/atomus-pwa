/* Стенд «Что закупить → По поставщикам»: настоящие app.css, supply-what.js и фоновое
 * обновление из app-1.js; сервер — в памяти страницы. Боевой API не вызывается. */
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');

function server(){
 const suppliers=[
  {id:5,name:'ООО ТД Электрика',inn:'7451234567',contact_person:'Сергей Петров',email:'zakaz@electrika.ru',is_active:1},
  {id:6,name:'АО Автоматика-Север',inn:'6671098765',is_active:1},
  {id:7,name:'ООО КИП-Сервис Урал',inn:'7449011223',is_active:1}];
 const name=id=>(suppliers.find(s=>s.id===id)||{}).name||'';
 function child(id,title,sku,qty,sup,extra={}){
  const stock=extra.stock||0,buy=qty-stock;
  return {component_id:id,name:title,sku,unit:extra.unit||'шт.',qty_required:qty,need:qty,stock_allocated:stock,stock_on_hand:stock,reserved_qty:stock,
   stock_available_to_reserve:0,in_transit_allocated:0,to_buy:buy,to_order:buy,status:'to_buy',supplier_id:sup||null,supplier_name:name(sup),warnings:[],drafts:[]};
 }
 function product(iid,cid,number,pos,title,children){
  return {id:'ci:'+iid,contract_id:cid,contract_item_id:iid,contract_number:number,position_no:pos,name:title,model_article:'',qty:1,unit:'шт.',supply_kind:'assembly',status:'to_buy',children,data_errors:[],warnings:[]};
 }
 const clamp=(q,x)=>child(11,'Клемма проходная WAGO 2002-1201, 2,5 мм²','2002-1201',q,5,x);
 const breaker=(q,x)=>child(12,'Автоматический выключатель 3P 16A C, 6 кА','MVA20-3-016-C',q,5,x);
 const relay=(q,x)=>child(13,'Реле промежуточное 24 В DC, 4 группы','RP-5-4-24DC',q,5,x);
 const plc=q=>child(21,'Контроллер Kinco K508-40AR','K508-40AR',q,6);
 const hmi=q=>child(22,'Панель оператора Kinco GL070E, 7"','GL070E',q,6);
 const rows=[
  product(153,27,'27АГ/12.26',1,'Узел HNR',[breaker(1),child(23,'Преобразователь частоты Kinco CV20-4T-0022G','CV20-4T-0022G',2,6)]),
  product(154,27,'27АГ/12.26',2,'ЩУ Ш1',[clamp(74),breaker(4,{stock:1}),relay(6),plc(1),hmi(1),child(31,'Датчик температуры ДТС035-50М','ДТС035-50М.В3.60',4,7),child(41,'Кабель-канал перфорированный 40×60','',8,null,{unit:'м'}),child(42,'Кнопка аварийного останова, красная','XB5AS8442',1)]),
  product(155,27,'27АГ/12.26',3,'ЩУ Ш2',[clamp(10),relay(2),child(43,'Лампа сигнальная 24 В, зелёная','AD22-22DS',3)]),
  product(201,28,'28ТД/12.26',1,'ЩУ Ш1',[clamp(16),plc(1),child(31,'Датчик температуры ДТС035-50М','ДТС035-50М.В3.60',2,7),child(42,'Кнопка аварийного останова, красная','XB5AS8442',1)])];
 const contracts=[{contract_id:27,number:'27АГ/12.26',contractor_name:'Агрофирма'},{contract_id:28,number:'28ТД/12.26',contractor_name:'Торговый дом'}];
 const find=item=>{const row=rows.find(r=>r.contract_item_id===item.contract_item_id);return item.component_id?row.children.find(c=>c.component_id===item.component_id):row;};
 window.fake={rows,contracts,suppliers,child,product,calls:[],orders:[],changes:[],cursor:1,failNext:null};
 window.toasts=[];window.showToast=(text,type)=>toasts.push({text,type});
 window.openSupplyOrder=id=>{window.openedOrder=id;};
 window.apiGet=async url=>{
  fake.calls.push({method:'GET',url});
  if(fake.failNext&&url.includes(fake.failNext)){fake.failNext=null;throw new Error('Failed to fetch');}
  if(url.startsWith('/api/changes')){const entities=fake.changes;fake.changes=[];return {cursor:++fake.cursor,entities};}
  if(url==='/api/suppliers')return {suppliers};
  const u=new URL(url,location.origin),cid=Number(u.searchParams.get('contract_id'));
  if(fake.delay)await new Promise(r=>setTimeout(r,fake.delay));
  contracts.forEach(c=>{const own=rows.filter(r=>r.contract_id===c.contract_id);c.items_count=own.length;c.summary={to_buy_lines:own.flatMap(r=>r.children).filter(x=>x.to_buy>0).length};});
  return JSON.parse(JSON.stringify({contracts,min_stock:{items:[]},in_transit:[],items:cid?rows.filter(r=>r.contract_id===cid):u.searchParams.has('view')?rows:[],contract:contracts.find(c=>c.contract_id===cid)}));
 };
 window.apiPost=async(url,body)=>{
  fake.calls.push({method:'POST',url,body:JSON.parse(JSON.stringify(body))});
  if(fake.failNext&&url.includes(fake.failNext)&&body.dry_run!==true){fake.failNext=null;return {ok:false,data:{message:'Сервер недоступен'}};}
  if(url.endsWith('/what-to-buy/supplier')){
   body.items.forEach(item=>Object.assign(find(item),{supplier_id:body.supplier_id,supplier_name:name(body.supplier_id),supplier_manual:true}));
   return {ok:true,data:{ok:true,updated:body.items.length,supplier_name:name(body.supplier_id)}};
  }
  if(url.endsWith('/what-to-buy/ordered')){
   if(body.dry_run)return {ok:true,data:{ok:true,can_create:!!body.supplier_id,existing_orders:fake.existing||[]}};
   const id=700+fake.orders.length;
   body.items.forEach(item=>{const c=find(item);c.to_buy-=item.qty;c.to_order=c.to_buy;c.in_transit_allocated+=item.qty;});
   fake.orders.push({id,...body});
   return {ok:true,data:{ok:true,order:{id,order_label:'ORD-'+id,status:body.mode==='order'?'invoice_requested':'sent'}}};
  }
  throw new Error('Unexpected POST '+url);
 };
}

async function openStand(browser,{width=1400,height=1000,scale=1,icons=false}={}){
 const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:scale,locale:'ru-RU'});
 await context.grantPermissions(['clipboard-read','clipboard-write'],{origin:'http://127.0.0.1:8311'});
 const page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 const css='<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/tabler-icons/3.34.0/tabler-icons.min.css">';
 await page.route('http://127.0.0.1:8311/**',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+(icons?css:'')+'</head><body>' +
  '<div id="app" class="app '+(width<900?'mobile':'desktop')+'-layout" style="display:block"><main class="main-area" style="min-height:100vh;background:var(--bg)"><div class="screen active" data-screen="supply-shopping" style="display:block"><div class="content-inner" style="max-width:100%"><div class="page-header"><div class="page-header-title"><i class="ti ti-shopping-cart-plus"></i><h1>Что закупить</h1><span class="page-counter" id="sup-shop-counter">0</span></div><div class="page-actions"><button class="icon-btn" title="Обновить"><i class="ti ti-refresh"></i></button></div></div>' +
  '<div class="page-subtitle" style="padding:0 18px 12px"></div><div id="sup-shop-content" style="padding:0 18px 24px"></div></div></div></main></div></body></html>'}));
 await page.goto('http://127.0.0.1:8311/supply');
 await page.addStyleTag({path:path.join(root,'app.css')});
 await page.addStyleTag({path:path.join(root,'supply-what.css')});
 await page.evaluate(server);
 await page.addScriptTag({path:path.join(root,'supply-what.js')});
 // Настоящий код фонового обновления: занятость, /api/changes, тихая перезагрузка экрана.
 const app=fs.readFileSync(path.join(root,'app-1.js'),'utf8');
 const from=app.indexOf('const AUTO_REFRESH_INTERVAL'),to=app.indexOf('function startAutoRefresh()');
 if(from<0||to<from)throw new Error('Блок автообновления в app-1.js не найден');
 await page.addScriptTag({content:"const state={currentScreen:'supply-shopping'},cache={},TOKEN_KEY='t';localStorage.setItem('t','1');" +
  "function loadSupplyShopping(){return window.wtbTryLoad(document.getElementById('sup-shop-content'));}" +
  "function runScreenLoader(){window.lastLoad=loadSupplyShopping();}\n"+app.slice(from,to)+"\nwindow.tick=async()=>{window.lastLoad=null;await checkForChanges();await window.lastLoad;return !!window.lastLoad;};"});
 await page.evaluate(()=>checkForChanges());
 await page.evaluate(()=>loadSupplyShopping());
 return {page,context,errors};
}
module.exports={openStand,root};
