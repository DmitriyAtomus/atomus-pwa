const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '..');

function what() {
  const window = {};
  const context = {window, localStorage:{getItem:()=>null}, document:{querySelector:()=>null,getElementById:()=>null},
    URLSearchParams, console, apiGet:async()=>({items:[],contracts:[]})};
  const code = fs.readFileSync(path.join(root,'supply-what.js'),'utf8')
    .replace(/\}\)\(\);\s*$/, 'window.qa={st,productCard,productName,filterItems,visibleChildren};})();');
  vm.runInNewContext(code,context);
  return window.qa;
}

function contract(items) {
  const source = fs.readFileSync(path.join(root,'app-2.js'),'utf8');
  const a = source.indexOf('function renderContractItemsBlock(');
  const b = source.indexOf('\n}\n',a);
  assert.ok(a>=0 && b>a);
  const container = {innerHTML:'',style:{}};
  const state = {_specByContract:{24:{items,total:0}}};
  const escapeHtml = s => String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const context = {state, document:{getElementById:()=>container}, escapeHtml,
    canManageSales:()=>false, canPrintLabels:()=>false,
    _renderReservationBadge:()=>'', _contractBomSummary:()=>'', _fmtQty:n=>String(n), loadContractDocuments:()=>{}, setTimeout:()=>{}};
  vm.runInNewContext(source.slice(a,b+3)+'\nrenderContractItemsBlock(24);',context);
  return container.innerHTML;
}

function linked(id,name,article,model,differs=true) {
  return {id:'ci:'+id,contract_id:24,contract_item_id:id,contract_number:'24АГ/11.26',
    position_no:id,name,qty:1,unit:'шт.',status:'to_buy',children:[],warnings:[],data_errors:[],
    model_id:id+100,model_article:article,model_name:model,contract_item_name:name,
    model_display_name:article+' · '+model,contract_name_differs:differs};
}
const count = (s,t) => s.split(t).length-1;

test('Что закупить: модель — основной текст, исходное название договора — подпись',()=>{
  const h=what();
  const rows=[
    linked(248,'НВП 6 кВт к воздухоохладителю Belief 070','КЛМ-НВП-070','НВП BS-TEF 070L ED'),
    linked(249,'Рамка к ВО/НВП 070','КЛМ-ФЛ-070','Фланец блока НВП BS-TEF 070')
  ];
  for(const r of rows){
    const before=JSON.stringify(r);
    const html=h.productCard(r,false);
    assert.ok(html.includes('<span class="name">'+r.model_display_name+'</span><span class="contract-original-name">По договору: '+r.name+'</span>'));
    assert.equal(JSON.stringify(r),before);
  }
});

test('спецификация договора: модель и подпись с исходным названием',()=>{
  const r=linked(248,'НВП 6 кВт к воздухоохладителю Belief 070','КЛМ-НВП-070','НВП BS-TEF 070L ED');
  const html=contract([{...r,id:248}]);
  assert.match(html,/КЛМ-НВП-070 · НВП BS-TEF 070L ED<\/div>\s*<div class="contract-original-name">По договору: НВП 6 кВт к воздухоохладителю Belief 070<\/div>/);
});

test('совпадающее название не дублируется, текст экранируется',()=>{
  const h=what();
  const same=linked(1,'НВП BS-TEF 070L ED','КЛМ-НВП-070','НВП BS-TEF 070L ED',false);
  assert.ok(!h.productCard(same,false).includes('По договору:'));
  assert.ok(!contract([same]).includes('По договору:'));
  const bad=linked(2,'<img src=x>','<b>A</b>','Модель <script>');
  for(const html of [h.productCard(bad,false),contract([bad])]){
    assert.ok(!html.includes('<img'));
    assert.ok(!html.includes('<script>'));
    assert.ok(html.includes('По договору: &lt;img src=x&gt;'));
  }
});

test('строки без модели и товары отображаются как раньше',()=>{
  const h=what();
  const base={qty:1,unit:'шт.',children:[],warnings:[],data_errors:[],model_id:null,model_display_name:'',contract_name_differs:false};
  const free={...base,id:1,name:'Монтажные работы'};
  const sale={...base,id:2,name:'Воздухоохладитель по договору',sale_product_id:7,sale_product_name:'Воздухоохладитель',sale_product_nc_code:'T-7'};
  const comp={...base,id:3,name:'Подставка по договору',component_id:8,component_name:'Подставка',component_sku:'P-1'};
  for(const r of [free,sale,comp]){
    const html=h.productCard(r,false);
    assert.ok(html.includes('<span class="name">'+r.name+'</span><span class="meta2">'));
    assert.ok(!html.includes('По договору:'));
  }
  assert.equal(h.productName({name:'ЩУ-001.009',model_article:'ЩУ-001.009'}),'Щит управления ЩУ-001.009');
  const html=contract([free,sale,comp]);
  assert.ok(html.includes('Монтажные работы<span'));
  assert.ok(html.includes('T-7 · Воздухоохладитель<span'));
  assert.ok(html.includes('P-1 · Подставка<span'));
  assert.ok(!html.includes('По договору:'));
});

test('поиск в «Что закупить» находит по модели, артикулу и исходному названию',()=>{
  const h=what();
  const r=linked(249,'Рамка к ВО/НВП 070','КЛМ-ФЛ-070','Фланец блока НВП BS-TEF 070');
  r.children=[{component_id:1,name:'Деталь',sku:'D-1'}];
  for(const q of ['рамка','фланец','клм-фл-070']){
    h.st.q=q;
    const found=h.filterItems([r]);
    assert.equal(found.length,1,q);
    assert.equal(h.visibleChildren(r).length,1,q);
  }
});
