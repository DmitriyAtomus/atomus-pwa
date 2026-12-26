const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
function ui(items,contracts=[]){
 const window={};
 const context={window,localStorage:{getItem:()=>null,removeItem(){}},document:{querySelector:()=>null,getElementById:()=>null,activeElement:null},URLSearchParams,console};
 const code=fs.readFileSync(path.join(__dirname,'../supply-what.js'),'utf8').replace(/\}\)\(\);\s*$/,'window.qa={st,supplierGroups,renderSuppliers,pickedRows,letterText,sumByUnit};})();');
 vm.runInNewContext(code,context);
 window.qa.st.tree={items,contracts};
 return window.qa;
}
const part=(id,qty,sup,extra={})=>({component_id:id,name:'Деталь '+id,sku:'A-'+id,unit:'шт.',need:qty,stock_allocated:0,in_transit_allocated:0,to_buy:qty,to_order:qty,supplier_id:sup,supplier_name:sup?'Поставщик '+sup:'',...extra});
const product=(cid,iid,number,name,children,extra={})=>({contract_id:cid,contract_item_id:iid,contract_number:number,name,unit:'шт.',qty:1,children,...extra});
const plain=x=>JSON.parse(JSON.stringify(x));

test('одинаковые комплектующие складываются по component_id из всех договоров',()=>{
 const h=ui([product(1,10,'27АГ/12.26','ЩУ Ш1',[part(5,74,3,{need:80,stock_allocated:4,in_transit_allocated:2})]),product(1,11,'27АГ/12.26','ЩУ Ш2',[part(5,10,3)]),product(2,20,'28/12.26','ЩУ Ш1',[part(5,6,3)])]);
 const {groups,none}=h.supplierGroups();
 assert.equal(none,null);assert.equal(groups.length,1);assert.equal(groups[0].rows.length,1);
 const r=groups[0].rows[0];
 assert.deepEqual([r.buy,r.need,r.stock,r.transit],[90,96,4,2]);
 assert.deepEqual(plain(r.sources.map(s=>[s.key,s.buy])),[['ci:10:c:5',74],['ci:11:c:5',10],['ci:20:c:5',6]]);
});
test('деталь с разными назначенными поставщиками остаётся в двух карточках',()=>{
 const h=ui([product(1,10,'1/12','A',[part(5,2,3)]),product(1,11,'1/12','B',[part(5,4,4)]),product(1,12,'1/12','C',[part(5,1,null),part(6,0,3)])]);
 const {groups,none}=h.supplierGroups();
 // v2.46.337: по умолчанию «Сначала крупные» — при равном числе позиций выше тот, у кого больше количество.
 assert.deepEqual(plain(groups.map(g=>[g.id,g.rows[0].buy])),[[4,4],[3,2]]);
 h.st.sup.sort='alpha';
 assert.deepEqual(plain(h.supplierGroups().groups.map(g=>[g.id,g.rows[0].buy])),[[3,2],[4,4]]);
 assert.equal(none.rows.length,1);assert.equal(none.rows[0].buy,1);
});
test('фильтр договора, отправленные договоры и поиск',()=>{
 const h=ui([product(1,10,'1/12','A',[part(5,2,3),part(6,1,3)]),product(2,20,'2/12','B',[part(5,4,3)]),product(3,30,'3/12','C',[part(5,9,3)],{historical:true})]);
 assert.equal(h.supplierGroups().groups[0].rows[0].buy,6);
 h.st.sup.contractId='2';assert.equal(h.supplierGroups().groups[0].rows[0].buy,4);
 h.st.sup.contractId='';h.st.sup.q='a-6';assert.deepEqual(plain(h.supplierGroups().groups[0].rows.map(r=>r.name)),['Деталь 6']);
 h.st.sup.q='ПОСТАВЩИК 3';assert.equal(h.supplierGroups().groups[0].rows.length,2);
});
test('договоры с одинаковым началом номера не путаются в тегах',()=>{
 const h=ui([product(1,10,'27АГ/11.26','A',[part(5,2,3)]),product(2,20,'27АГ/12.26','B',[part(5,4,3)])]);
 assert.deepEqual(plain(h.supplierGroups().groups[0].rows[0].sources.map(s=>s.contract)),['27АГ/11.26','27АГ/12.26']);
});
test('разные единицы не складываются в одно число',()=>{
 const h=ui([]);assert.equal(h.sumByUnit([{unit:'шт.',qty:3},{unit:'м',qty:2.5},{unit:'шт.',qty:1}]),'4 шт. + 2.5 м');
});
test('корпус заказывается одной строкой, без УТМ в справочнике не выбирается',()=>{
 const body={id:45,designation:'AG-46',supplier_id:152,supplier_name:'УТМ'};
 let h=ui([product(1,10,'1/12','A',[part(1,1,null,{body_bundle:body}),part(2,2,null,{body_bundle:body})])]);
 let g=h.supplierGroups().groups[0];assert.equal(g.id,152);assert.equal(g.rows.length,1);assert.equal(g.rows[0].sources.length,2);
 const text=h.letterText([{row:g.rows[0],sources:g.rows[0].sources}],false);
 assert.match(text,/1\. Корпус AG-46:\n {3}– Деталь 1 — 1 шт\.\n {3}– Деталь 2 — 2 шт\./);
 h=ui([product(1,10,'1/12','A',[part(1,1,null,{body_bundle:{...body,supplier_id:null}})])]);
 g=h.supplierGroups().none;h.st.sup.sel['ci:10:c:1']=1;assert.equal(g.rows[0].locked,true);assert.equal(h.pickedRows(g).length,0);
});
test('письмо: нумерация, артикул, сумма выбранного и разбивка по запросу',()=>{
 const h=ui([product(1,10,'27АГ/12.26','ЩУ Ш1',[part(5,74,3),part(6,1,3,{sku:'',unit:'м'})]),product(1,11,'27АГ/12.26','ЩУ Ш2',[part(5,10,3)])]);
 ['ci:10:c:5','ci:11:c:5','ci:10:c:6'].forEach(k=>{h.st.sup.sel[k]=1;});
 const picked=h.pickedRows(h.supplierGroups().groups[0]);
 assert.match(h.letterText(picked,false),/1\. Деталь 5, арт\. A-5 — 84 шт\.\n2\. Деталь 6 — 1 м\n/);
 assert.match(h.letterText(picked,true),/84 шт\.\n {3}· 27АГ · ЩУ Ш1 — 74 шт\.\n {3}· 27АГ · ЩУ Ш2 — 10 шт\./);
});
test('названия экранируются, количество не отрывается от единицы',()=>{
 const h=ui([product(1,10,'1/12','<img src=x>',[part(5,2,3,{name:'<b onclick=1>',supplier_name:'"><script>'})])],[{contract_id:1,number:'<i>'}]);
 h.st.sup.open.s3=true;h.st.sup.q='"><script>';
 const html=h.renderSuppliers();
 assert.ok(!/<img|<script|<b onclick|<i>/.test(html));assert.match(html,/2&nbsp;шт\./);
});

test('v2.46.337: сетка поставщиков — email, чипы договоров, итог, кнопка «Раскрыть / Свернуть»',()=>{
 const h=ui([product(1,10,'27АГ/12.26','ЩУ Ш1',[part(5,2,3),part(6,1,3),part(7,1,4)]),product(2,20,'28ТД/12.26','ЩУ Ш2',[part(8,3,3),part(9,1,null)])],[{contract_id:1,number:'27АГ/12.26'},{contract_id:2,number:'28ТД/12.26'}]);
 h.st.supplierDir={3:'zakaz@three.ru',4:''};
 h.st.sup.open.s3=true;
 const html=h.renderSuppliers();
 assert.match(html,/class="wsp-cols"[^>]*><div>Поставщик<\/div><div>Договоры<\/div><div>К закупке<\/div>/);
 assert.match(html,/data-wsp-sort="size" aria-pressed="true">Сначала крупные/);
 assert.match(html,/data-wsp-sort="alpha" aria-pressed="false">По алфавиту/);
 const card=k=>html.slice(html.indexOf('data-wsp-group="'+k+'"'),html.indexOf('</section>',html.indexOf('data-wsp-group="'+k+'"')));
 assert.match(card('s3'),/wsp-mail" title="zakaz@three\.ru">zakaz@three\.ru/);
 assert.match(card('s4'),/wsp-mail none"[^>]*>Нет email</);
 assert.match(card('s3'),/wsp-contract" title="Договор 27АГ">27АГ<\/span><span class="wsp-contract" title="Договор 28ТД">28ТД/);
 assert.match(card('s3'),/<b>3 поз\.<\/b><span class="wsp-buyqty"> · 6 шт\./);
 assert.match(card('s3'),/data-wsp-expand="s3" aria-expanded="true">Свернуть</);
 assert.match(card('s4'),/data-wsp-expand="s4" aria-expanded="false">Раскрыть</);
 assert.doesNotMatch(html,/wsp-badge gray|wsp-badge blue/);
 assert.match(card('s3'),/Отмечено позиций: <b>0<\/b> из 3/);
 assert.match(card('s3'),/data-wsp-recorded="s3" disabled>Отметить «Уже заказали»/);
 assert.match(card('s3'),/data-wsp-order="s3" disabled>Сформировать заказ и письмо \(0\)/);
 assert.match(card('s3'),/<th>Купить<\/th><th>Склад \/ В пути<\/th><th>Куда идёт<\/th><th>Статус<\/th>/);
 assert.ok(html.indexOf('data-wsp-group="none"')>html.indexOf('data-wsp-group="s4"'),'«Без поставщика» последним');
});
test('v2.46.337: «Сначала крупные» сортирует по числу позиций, «По алфавиту» — по имени; без справочника email не показывается',()=>{
 const h=ui([product(1,10,'27АГ/12.26','A',[part(1,1,3,{supplier_name:'Ясень'}),part(2,1,4,{supplier_name:'Берёза'}),part(3,1,4,{supplier_name:'Берёза'}),part(4,1,5,{supplier_name:'Акация'})])]);
 assert.deepEqual(plain(h.supplierGroups().groups.map(g=>g.name)),['Берёза','Акация','Ясень']);
 h.st.sup.sort='alpha';
 assert.deepEqual(plain(h.supplierGroups().groups.map(g=>g.name)),['Акация','Берёза','Ясень']);
 assert.doesNotMatch(h.renderSuppliers(),/Нет email/);
});
test('v2.46.337: версия',()=>{
 assert.equal(JSON.parse(fs.readFileSync(path.join(__dirname,'../version.json'),'utf8')).version,'v2.46.337');
});
