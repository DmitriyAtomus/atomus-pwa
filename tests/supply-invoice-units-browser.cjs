const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { openProduct } = require('./supply-selective-reserve-browser.cjs');

async function run() {
  const browser = await chromium.launch({executablePath:process.env.WTB_CHROMIUM_PATH});
  try {
    for (const [source, target, matched, allowed, direct] of [
      ['упак.','шт.',true,false], ['упак.','шт.',false,false], ['','шт.',true,false], ['?','?',false,false],
      ['шт.','',false,false], ['шт','шт.',false,true], ['шт.','шт',true,true], ['упак.','шт.',true,false,true], ['шт','шт.',true,true,true]
    ]) {
      const page = await browser.newPage({viewport:{width:980,height:850}});
      await openProduct(page, () => page.evaluate(({source,target,matched,direct}) => {
        product.children = [Object.assign(product.children[0],{unit:target || 'шт.',invoice_unit:target,qty_required:2,
          stock_allocated:0,stock_free:0,stock_on_hand:0,stock_available_to_reserve:0,to_order:2,to_buy:2,need:2,status:'to_buy'})];
        if (direct) Object.assign(product,{children:[],supply_kind:'free_text',model_id:null,name:'A',qty:2,
          unit:target,invoice_unit:target,to_order:2,to_buy_qty:2,direct_need:2,direct_to_buy:2});
        const fallback = window.apiGet;
        const invoice = {id:7,invoice_number:'test7',supplier_id:9,supplier_name:'Тест',paid:true};
        const item = {id:66,order_item_id:66,name:matched?'A':'Другое название',unit:source, component_id:matched?1:null,
          qty:5,remaining_qty:5,free_qty:5,available:true,price:200};
        window.apiGet = async url => {
          if (url === '/api/suppliers') return {suppliers:[{id:9,name:'Тест'}]};
          if (url.includes('/invoices?id=')) return {invoice,items:[item],free_items:[item],has_order_items:true,can_link:true};
          if (url.includes('/invoices?')) return {invoices:[invoice]};
          return fallback(url);
        };
        window.posts = [];
        window.apiPost = async (url,body) => { posts.push(body); return {ok:true,data:{can_create:true,existing_orders:[]}}; };
      },{source,target,matched,direct}));
      await page.locator(direct ? '[data-wtb-record-group]' : '[data-wtb-record-one]').first().click();
      await page.locator('[data-open-invoice-picker]').click();
      await page.locator('[data-picker-id="7"]').click();
      const confirm = page.locator('[data-picker-confirm]');
      await page.locator('.wtb-invoice-detail-head').waitFor();
      if (!direct && (!matched || !allowed)) {
        await page.locator('[data-free-check="66"]').check();
        const qty = page.locator('[data-free-qty="66"]');
        assert.equal(await qty.inputValue(),allowed?'2':'0');
        await qty.fill('2');
      }
      assert.equal(await confirm.isEnabled(),allowed);
      if (allowed) {
        await confirm.click();
        await page.waitForFunction(() => posts.some(p=>p.invoice_order_id===7 && p.dry_run));
        const payload = await page.evaluate(() => posts.at(-1));
        assert.equal(payload.items[0].qty,2);
        if (!matched) assert.equal(payload.items[0].invoice_line_id,66);
      } else {
        assert.match(await page.locator(direct ? '[data-picker-details]' : '[data-flex-hint]').innerText(),/Единицы измерения/);
        assert.equal(await page.evaluate(()=>posts.filter(p=>p.invoice_order_id).length),0);
        if (source === 'упак.' && matched && process.env.WTB_PREVIEW_DIR) await page.screenshot({path:path.join(process.env.WTB_PREVIEW_DIR,'invoice-units.png')});
      }
      await page.close();
      console.log('PASS',JSON.stringify({source,target,matched,allowed,direct}));
    }
    const page = await browser.newPage();
    await openProduct(page, () => page.evaluate(() => {
      product.children = [Object.assign(product.children[0],{unit:'шт.',invoice_unit:'шт.',qty_required:2,
        stock_allocated:0,stock_free:0,stock_on_hand:0,stock_available_to_reserve:0,to_order:2,to_buy:2,need:2,status:'to_buy'})];
      const fallback = window.apiGet;
      const invoice = {id:7,invoice_number:'test7',supplier_id:9,supplier_name:'Тест',paid:true};
      window.apiGet = async url => {
        if (url === '/api/suppliers') return {suppliers:[{id:9,name:'Тест'}]};
        if (url.includes('/invoices?id=')) return {invoice,items:[],free_items:[],has_order_items:false,can_create_items:true};
        if (url.includes('/invoices?')) return {invoices:[invoice]};
        return fallback(url);
      };
      window.attempts = [];
      window.apiPost = async (url,body) => {
        if (body.dry_run) return {ok:true,data:{can_create:true,existing_orders:[]}};
        attempts.push(body);
        return {ok:false,status:409,data:{message:'В счёте уже есть строки. Обновите список и выберите строку счёта'}};
      };
    }));
    await page.locator('[data-wtb-record-one]').first().click();
    await page.locator('[data-open-invoice-picker]').click();
    await page.locator('[data-picker-id="7"]').click();
    await page.locator('[data-picker-confirm]').click();
    await page.locator('[data-manual-submit]').click();
    assert.match(await page.locator('[data-manual-error]').innerText(),/Обновите список/);
    const writes = await page.evaluate(()=>attempts);
    assert.equal(writes.length,1);
    assert.equal(writes[0].create_items[0].qty,2);
    assert.ok(await page.locator('[data-open-invoice-picker]').isVisible());
    await page.close();
    console.log('PASS stale empty invoice: refresh message in the order form');
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
