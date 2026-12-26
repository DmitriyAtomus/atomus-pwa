const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const code=fs.readFileSync(path.join(__dirname,'../app-4.js'),'utf8');
const cut=(a,b)=>{const i=code.indexOf(a),j=code.indexOf(b,i);assert.ok(i>=0&&j>i,a);return code.slice(i,j);};
const box={SI_REFUSE_REASONS:[],siState:{selected:new Set(),categories:[]},pkbFmtQty:String,siFmtQty:String,siReconUnassignBtn:()=>'',siReconLineRow:()=>'LINE',renderSiDestSelect:()=>'',
 escapeHtml:s=>String(s??'').replace(/</g,'&lt;')};
vm.runInNewContext(cut('function renderSiItemRow(it)','function siParseAlternatives')+cut('function renderSiRecon(recon, invId)','// Строка УПД, которую надо'),box);
const line=x=>box.renderSiItemRow({id:1,name_raw:'X',qty:1,unit:'шт.',...x});

test('v2.46.341: метки ODU и IDU в приёмке УПД',()=>{
 const odu=line({bis_role:'odu',target_label:'→ Наружный блок 12 (28АГ)<i>',match_confidence:'high',matched_component_id:5,matched_name:'Наружный блок 12'});
 assert.match(odu,/si-bis-badge odu"[^>]*>→ Наружный блок 12 \(28АГ\)&lt;i>/);
 const idu=line({bis_role:'idu',target_label:'→ Склад внутр. блоков'});
 assert.match(idu,/si-bis-badge idu/);assert.match(idu,/Внутренние блоки \(IDU\)/);assert.doesNotMatch(idu,/Разное/);
 assert.doesNotMatch(line({}),/si-bis-badge/);assert.match(line({}),/Разное/);
 assert.doesNotMatch(line({bis_role:'odu',is_refused:true}),/si-bis-badge/);
});
test('v2.46.341: внутренние блоки в сверке отдельно и не считаются ошибкой',()=>{
 const html=box.renderSiRecon({ok:true,counts:{matched:1,accepted_lines:2,to_stock:1},matched:[],to_stock:[{name:'Внутренний блок A',qty:4}]},9);
 assert.match(html,/si-recon ok/);assert.match(html,/На склад: 1\./);assert.match(html,/На склад внутренних блоков · 1[\s\S]*Внутренний блок A/);
 assert.doesNotMatch(html,/Не разнесено/);
});
