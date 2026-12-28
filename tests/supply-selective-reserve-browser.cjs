const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

async function openProduct(page, setup) {
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="supply"></div></html>' }));
  await page.goto('http://fixture.test/supply');
  await page.evaluate(() => {
    window.product = {id:'ci:154', contract_id:18, contract_item_id:154, contract_number:'TEST', position_no:1,
      name:'Щит', qty:1, unit:'шт.', model_id:5, supply_kind:'assembly', status:'to_buy', warnings:[], data_errors:[],
      children:[5,4].map((n,i) => ({component_id:i+1, name:i?'B':'A', unit:'шт.', qty_required:n, need:n,
        stock_allocated:n, stock_free:n, stock_on_hand:n, stock_available_to_reserve:n, reserved_qty:0,
        in_transit_allocated:0, to_buy:0, to_order:0, status:'in_stock_not_reserved', warnings:[]}))};
    const contract = {contract_id:18, number:'TEST', contractor_name:'Тест', items_count:1};
    window.apiGet = async () => ({contracts:[contract], contract, items:[product]});
  });
  await setup();
  await page.addStyleTag({path:path.resolve(__dirname,'../supply-what.css')});
  await page.addScriptTag({path:path.resolve(__dirname,'../supply-what.js')});
  await page.evaluate(() => wtbTryLoad(document.getElementById('supply')));
  await page.locator('[data-wtb-contract="18"]').click();
  const toggle = page.locator('[data-wtb-open="ci:154"] .wtb-heading-toggle');
  if (await toggle.count() && await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
}

async function run() {
  const browser = await chromium.launch({executablePath:process.env.WTB_CHROMIUM_PATH});
  try {
    for (const old of [true,false]) {
      const page = await browser.newPage({viewport:old ? {width:390,height:844} : {width:1440,height:960}});
      await openProduct(page, () => page.evaluate(old => {
        window.saved = []; window.attempts = [];
        window.apiPost = async (url, body) => {
          if (body.dry_run) return {ok:true,data:{items:product.children.map(c => ({...c,qty:c.need,free:c.need,available:c.need}))}};
          attempts.push(url);
          if (old && url.endsWith('/selective')) return {ok:false,data:{message:'404'}};
          saved.push(...(url.endsWith('/selective') ? body.items : [{component_id:1,qty:5},{component_id:2,qty:4}]));
          return {ok:true,data:{items_count:saved.length}};
        };
      }, old));
      await page.getByRole('button',{name:'Зарезервировать всё'}).click();
      await page.locator('[data-rsv-check="2"]').uncheck();
      await page.locator('[data-rsv-qty="1"]').fill('2');
      if (process.env.WTB_PREVIEW_DIR) await page.screenshot({path:path.join(process.env.WTB_PREVIEW_DIR,old?'reserve-mobile.png':'reserve-desktop.png')});
      await page.locator('[data-confirm-reserve]').click();
      if (old) await page.locator('[data-reserve-error]').waitFor();
      else await page.locator('[data-confirm-reserve]').waitFor({state:'detached'});
      const state = await page.evaluate(() => ({saved,attempts}));
      assert.deepEqual(state.attempts,['/api/supply/what-to-buy/reserve/selective']);
      assert.deepEqual(state.saved,old ? [] : [{component_id:1,qty:2}]);
      await page.close();
      console.log(old ? 'PASS old API: no write' : 'PASS selective API: A2 only');
    }
  } finally { await browser.close(); }
}

module.exports = { openProduct };
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
