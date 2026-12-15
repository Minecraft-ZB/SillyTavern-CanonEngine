import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { lab } from '../../scripts/v2-lab.mjs';
import { temporary } from '../../scripts/v2-postgres.mjs';
const {chromium}=createRequire(process.env.PLAYWRIGHT_PATH || import.meta.url)('playwright');
await temporary(sql=>lab(sql,async url=>{
  const browser=await chromium.launch({headless:true});
  try {
    const page=await browser.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(8000);
    const ready=async()=>{
      await page.locator('#ability:enabled').waitFor();
      assert.doesNotMatch(await page.locator('#status').innerText(),/未能/);
    };
    async function select(id,value) {
      await page.selectOption('#'+id,value);
      await ready();
    }
    async function click(id) {
      await page.click('#'+id); await ready();
    }
    const history=()=>page.locator('#history').innerText();
    await page.goto(url);
    await ready();
    assert.equal(await page.innerText('#level'),'想不起来');
    await click('ask');
    assert.match(await history(),/岚说：“是玩家/);
    assert.match(await history(),/舟说：“那天早餐吃的是桂花糕/);
    assert.doesNotMatch(await history(),/岚说：“那天早餐/);
    assert.match(await page.innerText('#rev'),/已确认 1/);
    await page.click('summary');
    assert.match(await page.innerText('#trace'),/5 次模拟调用/);
    const download=page.waitForEvent('download');
    await page.click('#export');
    const report=JSON.parse(await readFile(await (await download).path(),'utf8'));
    assert.doesNotMatch(JSON.stringify(report),/桂花糕|码头|岚/);
    assert(report.trace.calls[1].start<report.trace.calls[0].end);
    for(const [width,height] of [[1440,920],[390,844],[320,680]]) {
      await page.setViewportSize({width,height});
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      if(process.env.CE_PREVIEW_DIR) await page.screenshot({path:join(process.env.CE_PREVIEW_DIR,'harbour-'+width+'.png'),fullPage:true});
    }
    await select('ability','specialist');
    assert.equal(await page.innerText('#level'),'清楚');
    await click('ask');
    assert.match(await history(),/岚说：“那天早餐吃的是桂花糕/);
    await select('rescuer','船主');
    await click('interrupt');
    assert(await page.isDisabled('#ask'));
    assert.match(await page.innerText('#rev'),/已确认 0/);
    await select('rescuer','玩家');
    await select('rescuer','船主');
    await click('recover');
    assert.match(await history(),/是船主把我/);
    assert.match(await page.innerText('#rev'),/已确认 1/);
    assert(await page.isHidden('#report'));
    await page.check('#blocked'); await ready(); await click('ask');
    assert.doesNotMatch(await history(),/把我拉上岸/);
    await page.reload(); await ready();
    assert.match(await page.innerText('#rev'),/已确认 1/);
    assert.match(await history(),/是玩家把我/);
    assert.deepEqual(errors,[]);
    console.log('Browser OK: 3 widths, projection, 5 requests, redacted export, edit, branch, interruption, recovery and reload');
  } finally { await browser.close(); }
}));
