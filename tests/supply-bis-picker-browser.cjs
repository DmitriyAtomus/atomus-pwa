/* NODE_PATH=/workspace/pw-tools/node_modules node tests/supply-bis-picker-browser.cjs
 * v2.46.341: прайс БИС — выбор сплит-системы, единый заказ и письмо. Сервер в памяти страницы, цены вымышленные. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const {openStand,root}=require('./supply-suppliers-fixture.cjs');
const source=fs.readFileSync(path.join(root,'app-3.js'),'utf8');
const section=(a,b)=>{const i=source.indexOf(a),j=source.indexOf(b,i+a.length);assert.ok(i>=0&&j>i,a);return source.slice(i,j);};

function server(){
 const {child,product,rows,suppliers}=fake;
 suppliers.push({id:33,name:'Компания БИС — Дарья',email:'zakaz@breez.example',is_active:1});
 const unit=(id,n,q)=>child(id,'Наружный блок '+n,'',q,33);
 rows.push(product(301,28,'28ТД/12.26',2,'Камеры',[unit(91,12,3)]),product(302,27,'27АГ/12.26',4,'Камера обсушки',[unit(91,12,1),unit(92,18,1)]),
  product(303,28,'28ТД/12.26',3,'Приточка',[child(93,'ZPW 2000/14 L1','НС-1116566',1,33)]));
 const m=(id,brand,model,btu,category,unit_form,price,in_stock,stock_note)=>({id,brand,model,btu,category,unit_form,price,in_stock,stock_note:stock_note||'',power_kw:btu*0.28,
  nc_kit:'НС-'+(1000000+id),nc_odu:'НС-'+(2000000+id),nc_idu:'НС-'+(3000000+id),odu_code:model+'-ODU',idu_code:model+'-IDU'});
 fake.price=[m(1,'XIGMA','XG-12<b>',12,'classic_onoff','wall',100,1,'В наличии (18)'),m(2,'ROYAL CLIMA','RC-12',12,'classic_onoff','wall',200,null),m(3,'MITSUDAI','MD-12',12,'classic_onoff','wall',300,0,'Под заказ 3 дн.'),
  m(4,'ROYAL CLIMA','CO-4C 12',12,'semiprom_onoff','cassette',400,null),m(5,'XIGMA','XG-18',18,'classic_onoff','wall',500,null)];
 fake.loaded=false;
 const get=window.apiGet;
 window.apiGet=async url=>{
  if(!url.startsWith('/api/supply/bis-price'))return get(url);
  fake.calls.push({method:'GET',url});
  const p=new URL(url,location.origin).searchParams,count=(l,k)=>l.reduce((o,x)=>(o[x[k]]=(o[x[k]]||0)+1,o),{});
  const brands=[{brand:'MITSUDAI',on_off:1,total:1,uploaded_at:'2026-12-28 06:00:00'},{brand:'ROYAL CLIMA',on_off:1,total:1,uploaded_at:'2026-12-28 06:00:00'},{brand:'XIGMA',on_off:1,total:2,uploaded_at:'2026-12-28 06:00:00'}];
  if(!fake.loaded)return {ok:true,items:[],count:0,categories:{},unit_forms:{},price_total:0,updated_at:null,brands:[],brand_counts:{}};
  // сервер v2.46.345 отдаёт только On/Off
  let list=fake.price.filter(x=>x.category.endsWith('onoff')&&(!p.get('btu')||x.btu===Number(p.get('btu')))&&(x.brand+' '+x.model+x.nc_kit).toLowerCase().includes((p.get('q')||'').toLowerCase()));
  const brand_counts=count(list,'brand');if(p.get('brand'))list=list.filter(x=>x.brand===p.get('brand'));
  const unit_forms=count(list,'unit_form');if(p.get('unit_form'))list=list.filter(x=>x.unit_form===p.get('unit_form'));
  list=list.slice().sort((a,b)=>a.price-b.price);
  return {ok:true,items:list,count:list.length,categories:{classic_onoff:list.length},unit_forms,price_total:4,updated_at:'2026-12-28 06:00:00',brands,brand_counts};
 };
 window.fetch=async(url,o={})=>{
  if(url.endsWith('/bis-price/upload')){
   const files=[...o.body.getAll('file'),...o.body.getAll('files')];
   fake.uploads=(fake.uploads||[]).concat(files.map(f=>({name:f.name,supplier:o.body.get('supplier_id')})));
   const bad=files.filter(f=>f.name.startsWith('bad'));
   if(bad.length===files.length)return {ok:false,status:400,json:async()=>({message:'В файле не найдены сплит-системы'})};
   fake.loaded=true;
   const brands=[{brand:'MITSUDAI',on_off:1,total:1,uploaded_at:'2026-12-28 06:00:00'},{brand:'ROYAL CLIMA',on_off:1,total:1,uploaded_at:'2026-12-28 06:00:00'},{brand:'XIGMA',on_off:1,total:2,uploaded_at:'2026-12-28 06:00:00'}];
   return {ok:true,json:async()=>({ok:true,imported:4,updated:1,brand:'XIGMA',on_off:1,files:[{file:'XIGMA.xlsx',brand:'XIGMA',on_off:1}],errors:bad.map(f=>({file:f.name,message:'В файле не найдены сплит-системы'})),brand_summary:brands})};
  }
  const order=fake.orders.find(x=>url.endsWith('/supply-orders/'+x.id+'/preview'));
  if(!order)throw new Error('Unexpected fetch '+url);
  const items=order.items.map((x,i)=>({id:i+1,item_name:'Наружный блок',item_unit:'шт.',qty:x.qty,nc_odu:x.nc_odu,nc_idu:x.nc_idu,bis_title:x.supplier_item_name?'Сплит-система '+x.supplier_item_name+' ('+x.nc_kit+')':''}));
  return {ok:true,json:async()=>({id:order.id,order_label:'ORD-'+order.id,items_count:items.length,items,preview:{to:'zakaz@breez.example',subject:'Запрос счёта',body:items.map(x=>x.bis_title||x.item_name).join('\n')}})};
 };
}

(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.WTB_CHROMIUM_PATH?{executablePath:process.env.WTB_CHROMIUM_PATH}:{})});
 try{
  const {page,errors}=await openStand(browser);
  await page.evaluate(server);
  await page.addScriptTag({content:"window.API_BASE='';window.escapeHtml=s=>String(s??'').replace(/[&<>\"']/g,c=>'&#'+c.charCodeAt(0)+';');"+
   section('async function openExistingShoppingDraft(orderId)','// «Сформировать заказ»')+section('let _opCurrentDraft = null;','// ============ v2.45.240')+section('function _opBuildItemsHTML(items)','// v2.45.238: дебаунс')});
  await page.locator('[data-wtb-view="suppliers"]').click();
  await page.evaluate(()=>loadSupplyShopping());
  const card=page.locator('[data-wsp-group="s33"]'),row=t=>card.locator('.bis-main>tbody>tr:not(.bis-panel-row)',{hasText:t}).first();
  await card.locator('[data-wsp-expand]').click();
  assert.equal(await page.locator('[data-wsp-group="s5"] [data-bis-upload]').count(),0,'у других поставщиков прайса БИС нет');
  assert.equal(await row('ZPW').locator('[data-bis-open]').count(),0);
  assert.match(await row('Наружный блок 12').innerText(),/4\sшт\.[\s\S]*Модель не выбрана/);

  // Прайс не загружен → загрузка двух файлов, один с ошибкой
  await row('Наружный блок 12').locator('[data-bis-open]').click();
  await page.getByText('Прайс ещё не загружен').waitFor();
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),card.locator('[data-bis-upload]').click()]);
  await chooser.setFiles([{name:'XIGMA.xlsx',mimeType:'application/octet-stream',buffer:Buffer.from('x')},{name:'bad.xlsx',mimeType:'application/octet-stream',buffer:Buffer.from('x')}]);
  await page.locator('.bis-note').waitFor();
  assert.equal(await page.locator('.bis-note').innerText(),'Прайс обновлён: XIGMA — 1 мод. On/Off. Не загружено — bad.xlsx: В файле не найдены сплит-системы');
  assert.deepEqual(await page.evaluate(()=>fake.uploads),[{name:'XIGMA.xlsx',supplier:'33'},{name:'bad.xlsx',supplier:'33'}]);
  assert.equal(await card.locator('[data-bis-file]').getAttribute('multiple'),'');
  assert.deepEqual(await card.locator('.bis-brand-badge').allInnerTexts(),['MITSUDAI · 1 мод. (28.12.2026)','ROYAL CLIMA · 1 мод. (28.12.2026)','XIGMA · 1 мод. (28.12.2026)']);
  assert.match(await page.evaluate(()=>toasts.map(t=>t.text).join('|')),/bad\.xlsx: В файле не найдены/);

  // Панель: заголовок, авто-фильтр, наличие, вкладки, поиск
  const models=()=>page.locator('.bis-table tbody tr td[data-label="Модель"] b').allInnerTexts();
  await page.locator('.bis-table').waitFor();
  assert.equal(await page.locator('.bis-head>b').innerText(),'Окно выбора из прайса БИС для «Наружный блок 12» (авто-фильтр: 12 BTU · On/Off всех марок, сначала дешевле)');
  assert.equal(await page.locator('[data-bis-cat]').count(),0,'вкладок типа системы больше нет');
  assert.deepEqual(await page.locator('.bis-brands button').allInnerTexts(),['Все 4','Mitsudai 1','Royal Clima 2','Xigma 1']);
  assert.deepEqual(await models(),['XIGMA XG-12<b>','ROYAL CLIMA RC-12','MITSUDAI MD-12']);
  await page.locator('[data-bis-brand="MITSUDAI"]').click();
  await page.locator('.bis-table tbody tr').first().waitFor();
  assert.deepEqual(await models(),['MITSUDAI MD-12']);
  await page.locator('[data-bis-brand=""]').click();
  await page.waitForFunction(()=>document.querySelectorAll('.bis-table tbody tr').length===3);
  assert.match(await page.locator('.bis-table').innerText(),/В наличии \(18\)[\s\S]*Уточнить/);
  await page.locator('[data-bis-q]').click();await page.keyboard.type('1000003',{delay:20});
  await page.waitForFunction(()=>document.querySelectorAll(".bis-table tbody tr").length===1);
  assert.equal(await page.evaluate(()=>document.activeElement.hasAttribute('data-bis-q')),true);
  await page.evaluate(()=>{fake.changes=['supply_order'];return tick();});
  assert.equal(await page.locator('[data-bis-q]').inputValue(),'1000003','фоновое обновление не закрывает прайс');
  assert.deepEqual(await models(),['MITSUDAI MD-12']);
  await page.locator('[data-bis-choose="3"]').click();
  assert.equal(await page.locator('.bis-panel').count(),0);
  assert.match((await row('Наружный блок 12').innerText()).replace(/\u00a0/g,' '),/MITSUDAI MD-12[\s\S]*Компл\.: НС-1000003 · ODU: НС-2000003 · IDU: НС-3000003[\s\S]*1 200 ₽/);

  // Ручной ввод
  await row('Наружный блок 18').locator('[data-bis-open]').click();
  await page.getByText('XIGMA XG-18').waitFor();
  await page.locator('[data-bis-manual]').click();
  const field=n=>page.locator('[data-bis-f="'+n+'"]');
  await page.locator('[data-bis-manual-save]').click();
  assert.equal(await page.locator('[data-bis-error]').innerText(),'Укажите модель');
  await field('supplier_item_name').fill('Haier AS-18');await field('nc_kit').fill('12');
  await page.locator('[data-bis-manual-save]').click();
  assert.match(await page.locator('[data-bis-error]').innerText(),/НС-код должен/);
  await field('nc_kit').fill('1500000');await field('nc_odu').fill('нс 1500001');await field('price').fill('31 500,50');
  await page.locator('[data-bis-manual-save]').click();
  assert.match(await row('Наружный блок 18').innerText(),/Haier AS-18[\s\S]*НС-1500000 · ODU: НС-1500001/);

  // Единый заказ: модель уходит на сервер, привязка остаётся к общей карточке
  await row('ZPW').locator('input[type=checkbox]').check();
  assert.match((await card.locator('.wsp-foot').innerText()).replace(/\u00a0/g,' '),/Отмечено позиций: 3 из 3 \(5 сплит-систем \+ 1 шт\.[\s\S]*32 700,5 ₽/);
  await card.locator('[data-wsp-letter]').click();
  assert.match(await page.locator('[data-letter-text]').inputValue(),/Сплит-система MITSUDAI MD-12 \(НС-1000003\) — 4 компл\.[\s\S]*ZPW 2000\/14 L1/);
  await page.locator('#wtb-order-modal .modal-close').click();
  await card.locator('[data-wsp-order]').click();
  await page.locator('[data-wsp-create]:not([disabled])').click();
  await page.locator('#order-preview-modal').waitFor();
  assert.match(await page.locator('#op-body').inputValue(),/Сплит-система MITSUDAI MD-12 \(НС-1000003\)/);
  assert.equal(await page.locator('#wtb-order-modal').count(),0);
  const [order]=await page.evaluate(()=>fake.orders);
  assert.equal(order.supplier_id,33);assert.equal(order.items.length,4);
  const units=order.items.filter(i=>i.component_id===91);
  assert.deepEqual(units.map(i=>[i.qty,i.bis_price_item_id,i.nc_odu,i.nc_idu,i.unit_price]).sort(),[[1,3,'НС-2000003','НС-3000003',300],[3,3,'НС-2000003','НС-3000003',300]]);
  assert.deepEqual(order.items.filter(i=>i.component_id===92).map(i=>[i.supplier_item_name,i.nc_kit,i.unit_price,i.bis_price_item_id]),[['Haier AS-18','НС-1500000',31500.5,undefined]]);
  assert.equal(order.items.find(i=>i.component_id===93).supplier_item_name,undefined);

  // Телефон: без горизонтальной прокрутки
  const phone=await openStand(browser,{width:390,height:844});
  await phone.page.evaluate(server);await phone.page.evaluate(()=>{fake.loaded=true;});
  await phone.page.locator('[data-wtb-view="suppliers"]').click();await phone.page.evaluate(()=>loadSupplyShopping());
  await phone.page.locator('[data-wsp-group="s33"] [data-wsp-expand]').click();
  await phone.page.locator('[data-bis-open]').first().click();await phone.page.locator('.bis-table').waitFor();
  assert.ok(await phone.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.deepEqual([...errors,...phone.errors],[]);
  console.log('OK: прайс БИС, ручной ввод, единый заказ и письмо, телефон');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
