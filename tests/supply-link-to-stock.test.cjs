// v2.46.334: «Привязать к складу» — автоподстановка поиска, нормализация размеров, кнопки в строках.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
function ui(){
 const window={};
 const context={window,localStorage:{getItem:()=>null,removeItem:()=>{}},document:{querySelector:()=>null,getElementById:()=>null},URLSearchParams,console,
  apiGet:async()=>({items:[],contracts:[]})};
 const code=fs.readFileSync(path.join(__dirname,'../supply-what.js'),'utf8').replace(/\}\)\(\);\s*$/,'window.qa={linkSuggestQuery,linkNormalize,childRow,productCard,supLinkCell};})();');
 vm.runInNewContext(code,context);
 return window.qa;
}
test('автоподстановка: артикул/модель из названия дубля',()=>{
 const h=ui();
 assert.equal(h.linkSuggestQuery('Панель оператора сенсорная Kinco GL070E, шт.',''),'gl070e');
 assert.equal(h.linkSuggestQuery('Стеллаж 600*400',''),'600×400');
 assert.equal(h.linkSuggestQuery('Автомат ABB S201 C16, шт.',''),'s201 c16');
});
test('нормализация * × x х между размерами',()=>{
 const h=ui();
 for(const s of ['600*400','600x400','600х400','600 × 400']) assert.equal(h.linkNormalize(s),'600×400');
});
test('кнопка «Привязать к складу» в строке состава с нехваткой',()=>{
 const h=ui();
 const row={contract_item_id:154,model_id:5,children:[]};
 const ch={component_id:1151,name:'Панель оператора сенсорная Kinco GL070E, шт.',unit:'шт.',need:1,to_buy:1,to_order:1,stock_on_hand:0,warnings:[]};
 assert.match(h.childRow(row,ch,false),/data-wtb-link-stock="1151"[^>]*data-item="154"/);
 const ok=Object.assign({},ch,{to_buy:0,to_order:0,stock_on_hand:5});
 assert.doesNotMatch(h.childRow(row,ok,false),/data-wtb-link-stock/);
});
test('покупная строка без состава: «Привязать к складу» и «Пришло» рядом с «Заказать»',()=>{
 const h=ui();
 const row={id:'ci:160',contract_item_id:160,contract_number:'27АГ',name:'Стеллаж 600*400',model_id:null,supply_kind:'free_text',qty:1,unit:'шт.',children:[],direct_need:1,direct_to_buy:1,to_buy_qty:1,to_order:1,warnings:[],data_errors:[]};
 const html=h.productCard(row,false);
 assert.match(html,/Заказать<\/button>[\s\S]*Уже заказали<\/button>[\s\S]*data-wtb-link-stock="0" data-direct[\s\S]*data-wtb-arrived-mark="160"/);
});
test('режим «По поставщикам»: кнопка у сводной строки и у покупной строки',()=>{
 const h=ui();
 const src={row:{contract_item_id:154,contract_number:'27АГ',model_id:5},child:{component_id:1151,name:'Панель Kinco GL070E',sku:''},product:'Ш1'};
 assert.match(h.supLinkCell({sources:[src],bundle:null}),/data-wtb-link-stock="1151" data-aggregate/);
 const direct={row:{contract_item_id:160,model_id:null,supply_kind:'free_text',name:'Стеллаж',children:[]},child:null,product:'Стеллаж'};
 const html=h.supLinkCell({sources:[direct],bundle:null});
 assert.match(html,/data-direct/); assert.match(html,/data-wtb-arrived-mark="160"/);
});
test('версия v2.46.336',()=>{
 assert.equal(JSON.parse(fs.readFileSync(path.join(__dirname,'../version.json'),'utf8')).version,'v2.46.336');
 assert.match(fs.readFileSync(path.join(__dirname,'../sw.js'),'utf8'),/atomus-v2\.46\.336/);
 assert.match(fs.readFileSync(path.join(__dirname,'../app-1.js'),'utf8'),/APP_VERSION = "v2\.46\.336"/);
});
