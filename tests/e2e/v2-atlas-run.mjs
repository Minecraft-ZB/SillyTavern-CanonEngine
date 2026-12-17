// Isolated synthetic character, books, chat, two model stages and database transport.
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const {chromium}=createRequire(process.env.PLAYWRIGHT_PATH||import.meta.url)('playwright');
const bundle=readFileSync(process.argv[2]||'dist/index.js','utf8');
const base='http://localhost/scripts/extensions/third-party/SillyTavern-CanonEngine/dist/';
const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:1440,height:920},hasTouch:true}),errors=[];
let saved,plainReview=false;
const privateCalls=[], replies=new Map();
const delivery=process.env.LUKER_DELIVERY_PATH?readFileSync(process.env.LUKER_DELIVERY_PATH,'utf8'):null;
const shot=async name=>{if(process.env.STUDIO_SHOTS)await page.screenshot({path:process.env.STUDIO_SHOTS+'/'+name+'.png'});};
try{
  page.setDefaultTimeout(5000);
  if(delivery)await page.exposeFunction('mockResult',id=>{
    const value=replies.get(id);assert(value);replies.delete(id);return value;
  });
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    const url=r.request().url();
    if(url===base+'checkpoint.local.json')return r.fulfill({status:404});
    if(url===base+'index.js')return r.fulfill({contentType:'text/javascript',body:bundle});
    if(url.endsWith('/world-info.js'))return r.fulfill({contentType:'text/javascript',body:"export const world_info={charLore:[{name:'Harbor',extraBooks:['航线图']}]},selected_world_info=['不相关全局书']"});
    if(delivery&&url.endsWith('/scripts/ws-delivery.js'))return r.fulfill({contentType:'text/javascript',body:delivery});
    if(url.endsWith('.js'))return r.fulfill({contentType:'text/javascript',body:'export {}'});
    if(url==='http://localhost/')return r.fulfill({contentType:'text/html',body:'<html><head><meta charset="utf-8"></head><body><main id="sheld"><div id="send_form"></div></main><div id="extensions_settings"></div></body></html>'});
    if(url.endsWith('/api/backends/chat-completions/generate')){
      const body=r.request().postDataJSON();
      privateCalls.push(body);
      const tool=body.tools?.[0].function.name,rows=JSON.parse(body.messages[1].content);
      const args=tool==='canon_atlas_extract'?{entries:rows.map(({id,title,body})=>({id,items:[{kind:'person',name:title,text:body,quote:body}]}))}:
        {reviews:rows.map(({id})=>({id,issues:[]}))};
      const reply={model:'deepseek-flash',usage:{prompt_tokens:300,completion_tokens:40,completion_tokens_details:{reasoning_tokens:0}},
        choices:[{message:{tool_calls:[{function:{name:tool,arguments:JSON.stringify(args)}}]},finish_reason:'tool_calls'}]};
      if(plainReview&&tool==='canon_atlas_review')reply.choices=[{message:{content:'仅返回了普通文字'},finish_reason:'stop'}];
      if(!delivery)return r.fulfill({json:reply});
      assert.ok(r.request().headers()['x-luker-request-id']);
      const id='server-'+privateCalls.length;
      replies.set(id,reply);
      return r.fulfill({json:{},headers:{'x-luker-generation-id':id,'x-luker-generation-attempt':'1'}});
    }
    if(url.endsWith('/api/plugins/canon-memory/atlas')){
      const {action,card,text}=r.request().postDataJSON();
      assert.match(card,/^[0-9a-f]{64}$/);
      if(action==='read')return r.fulfill({json:{text:saved}});
      saved=text;
      return r.fulfill({json:{digest:createHash('sha256').update(JSON.stringify(text)).digest('hex')}});
    }
    return r.fulfill({json:[]});
  });
  await page.goto('http://localhost/');
  await page.addStyleTag({path:'style.css'});
  await page.evaluate(()=>{
    window.__canonNoInstallCheck=true;window.calls=[];window.books=[];window.failOnce=true;
    const context=window.context={chatMetadata:{world_info:'不相关聊天书'},chat:[],extensionSettings:{},currentUser:{handle:'author'},
      loadWorldInfo:async name=>({entries:name==='船坞'?Array.from({length:350},(_,i)=>({uid:i+1,comment:'人物 · 船主'+i,content:'船主'+i+'在雾港登记了新船。'})):[]}),
      mainApi:'openai',generateTaskSenders:{sendOpenAIRequest:async(kind,prompt,signal,opts)=>{
        const review=prompt[0].content.includes('独立终审');
        calls.push([review,opts.responseLength??0]);
        if(window.mode==='fail')return {choices:[{finish_reason:'length'}]};
        if(!review)await new Promise((resolve,reject)=>{
          window.waiters.push(resolve);
          signal.addEventListener('abort',()=>{window.interrupted=true;reject(signal.reason);},{once:true});
        });
        const rows=JSON.parse(prompt[1].content);
        return JSON.stringify(review?{reviews:rows.map(({id})=>({id,issues:[]}))}:
          {entries:rows.map(({id,body,title})=>({id,items:[{kind:'person',name:title,text:body,quote:body}]}))});
      }},
      eventTypes:new Proxy({},{get:(_,key)=>key}),eventSource:{on(k,fn){if(k==='CHAT_CHANGED')window.changeChat=fn;},makeFirst(){},removeListener(){}},
      characters:[{name:'雾港',avatar:'Harbor.png',data:{extensions:{world:'船坞'}}}],characterId:0,getCurrentChatId:()=>'',saveSettingsDebounced(){},getRequestHeaders:()=>({'Content-Type':'application/json'})};
    window.SillyTavern={getContext:()=>context};
  });
  await page.addScriptTag({url:base+'index.js',type:'module'});
  await page.waitForFunction(()=>window.CanonEngine?.host?.promptPolicy);
  await page.locator('#canon-engine-settings [data-act=studio]').click();
  const a=page.locator('#ce-atlas'),s=page.locator('#ce-studio');
  const click=k=>a.locator('[data-do='+k+']').click();
  const count=()=>page.evaluate(()=>calls.length);
  const open=async()=>{
    await s.locator('[data-do=atlas]').click();await a.locator('footer').getByText(/扫描完成/).waitFor();
    for(const id of ['size','pref-scope','recovery'])await a.locator('.at-config:has(#at-'+id+') > summary').click();
  };
  const check=async()=>{
    const overflow=await a.evaluate(d=>[d,...d.querySelectorAll('main,section,header,footer,article,nav,.ws-row,#at-list')].filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+2).map(el=>[el.tagName,el.className,el.scrollWidth,el.clientWidth]));
    assert.deepEqual(overflow,[]);
  };

  await page.evaluate(()=>{
    window.mode='fail';window.waiters=[];
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>{window.copied=s;}}});
  });
  await page.evaluate(()=>{
    const p={id:'one',api:'deepseek',mode:'cc',name:'档案模型',model:'deepseek-flash','secret-id':'fake'};
    context.characters[0].avatar='Other.png';
    context.chatCompletionSettings=Object.freeze({chat_completion_source:'custom',custom_url:'https://example.invalid/gemini',stream_openai:true});
    context.getChatCompletionModel=()=>'gemini-example';
    context.ConnectionManagerRequestService={getSupportedProfiles:()=>[p],getProfile:()=>p,sendRequest:()=>{throw Error('unexpected route');}};
    const original=window.fetch;
    window.fetch=window.otherPlugin=async(url,options)=>{
      if(String(url).includes('/chat-completions/generate'))throw Error('entered unrelated fetch hook');
      return original(url,options);
    };
  });
  if(delivery)await page.evaluate(()=>{
    window.__lukerDelivery={subscribe(id,headers,{signal,onSettled}){
      if(!signal||headers['x-luker-generation-id']!==id)throw Error('missing subscription');
      return {headPromise:Promise.resolve({status:200}),stream:new ReadableStream({async start(c){
        const result=await window.mockResult(id);
        c.enqueue(new TextEncoder().encode(JSON.stringify(result)));c.close();onSettled?.();
      }})};
    }};
  });
  await open();
  for(const k of ['output','reviewOutput','scoutOutput'])assert.equal(await a.locator('#at-'+k).inputValue(),'');
  const settings=a.locator('.at-channel');
  await settings.locator('summary').click();
  for(const k of ['extract','review','scout'])assert.equal(await a.locator('#at-tools-'+k).isChecked(),true);
  await a.locator('#at-tools-scout').uncheck();
  await a.locator('[data-import=extract]').setInputFiles({name:'港口.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({prompts:[{role:'system',content:'按事件顺序核对，保留人物原名。'}]}))});
  await a.locator('footer').getByText(/已追加/).waitFor();
  await a.locator('#at-effort-review').selectOption('high');
  await click('saveChannel');await a.locator('footer').getByText(/已在本机保存/).waitFor();
  await click('close');await open();
  assert.equal(await a.locator('#at-tools-scout').isChecked(),false);
  assert.match(await a.locator('#at-prefix-extract').inputValue(),/人物原名/);
  await a.locator('#at-model').selectOption('profile:one');
  await a.locator('#at-review').selectOption('story');
  await a.locator('#at-limit').fill('1');
  await settings.locator('summary').click();
  for(const [width,height] of [[2560,1320],[1440,940],[320,568],[390,844],[844,390]]){
    await page.setViewportSize({width,height});await check();
    for(const panel of [a,s])assert.deepEqual(await panel.boundingBox(),{x:0,y:0,width,height});
    if(width===390||width===1440){
      await settings.evaluate(e=>e.scrollIntoView({block:'start'}));
      await shot(width===390?'atlas-channel-mobile':'atlas-channel');
    }
  }
  await page.setViewportSize({width:1440,height:920});
  await click('run');assert.match(await a.locator('.ws-message').innerText(),/解析专线/);
  await click('yes');await a.locator('footer').getByText(/本轮终审完成/).waitFor();
  assert.equal(privateCalls.length,2);assert.equal(replies.size,0);
  assert.deepEqual(privateCalls.map(b=>b.chat_completion_source),['deepseek','custom']);
  assert.equal(privateCalls[1].model,'gemini-example');assert.equal(await count(),0);
  assert.equal(await a.locator('#at-stages progress').count(),3);
  assert.deepEqual(privateCalls.map(b=>b.reasoning_effort),['off','high']);
  assert.deepEqual(privateCalls.map(b=>'max_tokens' in b),[false,false]);
  assert.match(privateCalls[0].messages[0].content,/^按事件顺序/);
  assert.doesNotMatch(privateCalls[1].messages[0].content,/按事件顺序/);
  await click('report');await click('copyLog');
  const receipt=await page.evaluate(()=>window.copied);
  assert.match(receipt,/收到工具参数 2 次 · 文字答复 0 次 · 未识别到内容 0 次/);
  assert.match(receipt,/请求 #2 · 终审 · 人物关系 · 第 1 组/);
  assert.match(receipt,/推理 0 · 答复 80/);assert.doesNotMatch(receipt,/保留人物原名|fake/);
  await shot('atlas-token-report');
  await click('report');
  plainReview=true;
  await click('run');await click('yes');await a.locator('footer').getByText(/普通文字/).waitFor();
  await click('report');
  assert.match(await a.locator('#at-total').innerText(),/提取失败 0 段[\s\S]*终审失败 [1-9]/);
  assert.match(await a.locator('#at-log').innerText(),/验证失败/);
  await click('report');await click('close');await open();
  plainReview=false;
  assert.equal(await a.locator('[data-do=failedOnly]').isEnabled(),true);
  assert.match(await a.locator('#at-result').innerText(),/待核对 \d+ 段 · 失败 [1-9]\d* 段/);
  // The failed batch is split into smaller groups. Raising the old one-group
  // cap once must not silently change the next run.
  assert.equal(await a.locator('#at-limit').inputValue(),'1');
  assert.equal(await a.locator('#at-model').inputValue(),'profile:one');
  await a.locator('#at-pref-scope').selectOption('once');
  await a.locator('#at-limit').fill('12');
  await click('failedOnly');assert.match(await a.locator('.ws-message').innerText(),/提取 0 组/);
  await click('yes');await a.locator('footer').getByText(/本轮终审完成/).waitFor();
  assert.equal(await a.locator('#at-pref-scope').inputValue(),'card');
  assert.equal(await a.locator('#at-limit').inputValue(),'1');
  assert.equal(privateCalls.length,5);assert.equal(privateCalls.at(-1).tools[0].function.name,'canon_atlas_review');
  assert.equal(await a.locator('[data-do=failedOnly]').isDisabled(),true);
  assert.match(await a.locator('#at-result').innerText(),/失败 0 段/);
  await click('clear');await click('yes');await a.locator('footer').getByText(/缓存已清除/).waitFor();
  assert.equal(await a.locator('[data-do=reviewOnly]').isDisabled(),true);
  assert.equal(await a.locator('[data-do=failedOnly]').isDisabled(),true);
  assert.equal(await count(),0);
  await click('close');await open();
  assert.equal(await a.locator('#at-model').inputValue(),'profile:one');
  assert.equal(await a.locator('#at-limit').inputValue(),'1');
  await click('close');
  await page.evaluate(()=>{delete context.chatCompletionSettings;delete context.getChatCompletionModel;if(window.fetch!==window.otherPlugin)throw Error('changed fetch');context.characters[0].avatar='Harbor.png';});
  await open();await check();assert.equal(await count(),0);
  assert.equal(await a.locator('#at-prefix-extract').inputValue(),'');
  await a.locator('#at-merge').fill('1');
  await a.locator('#at-size').selectOption('small');
  const set=(k,v)=>a.locator('#at-'+k).fill(String(v));
  await set('parallel',1);await a.locator('#at-limitAll').check();
  await a.locator('#at-parallel').hover();
  assert.match(await a.locator('#at-parallel').getAttribute('title'),/限流/);
  await click('help');await click('run');
  assert.match(await a.locator('#at-help-text').innerText(),/确认后/);
  await click('help');await click('run');
  assert.match(await a.locator('.ws-message').innerText(),/提取 70 组/);
  await click('yes');await a.locator('footer').getByText(/连续 5/).waitFor();
  assert.equal(await count(),5);
  await click('report');await check();await shot('atlas-brake');
  assert.match(await a.locator('#at-log').innerText(),/答复被截断/);
  assert.match(await a.locator('#at-total').innerText(),/成功 0 组/);
  await click('copyLog');
  const report=await page.evaluate(()=>window.copied);
  assert.match(report,/跟随正文/);
  assert.match(report,/请求 #5/);assert.match(report,/拆分第 1 层/);assert.match(report,/费用未知/);
  assert.equal(report.match(/答复被截断/g)?.length,5);
  assert.doesNotMatch(report,/新船/);
  await click('report');
  await page.evaluate(()=>{mode='wait';calls.length=0;});
  await a.locator('#at-limitAll').uncheck();
  await set('parallel',9);await set('audit',3);await set('limit',2);await set('output',23456);await set('reviewOutput',0);
  const start=async n=>{
    await click('run');assert.match(await a.locator('.ws-message').innerText(),/23456 Token/);await click('yes');
    await a.locator('#at-dashboard').waitFor();await page.waitForFunction(n=>waiters.length===n,n);
  };
  const release=()=>page.evaluate(()=>waiters.splice(0).forEach(fn=>fn()));
  await start(2);await check();await a.locator('#at-active').filter({hasText:'等待返回'}).waitFor();await shot('atlas-running');
  for(const [width,height] of [[320,610],[390,844],[740,360]]){
    await page.setViewportSize({width,height});await check();
    if(width===390)await shot('atlas-running-mobile');
  }
  await click('close');
  assert.equal(await page.locator('dialog[open]').count(),0);
  await release();
  const resume=page.locator('#ce-atlas-resume');
  await page.waitForFunction(()=>document.getElementById('ce-atlas-resume')?.textContent.includes('已完成'));
  await resume.click();await click('report');
  assert.match(await a.locator('#at-total').innerText(),/成功 2 组/);
  assert.deepEqual(await page.evaluate(()=>calls),[[false,23456],[false,23456],[true,0],[true,0]]);
  await click('report');
  await page.setViewportSize({width:390,height:844});await a.locator('nav button').first().click();
  await a.locator('#at-parallel').evaluate(el=>el.closest('.at-group').scrollIntoView({block:'center'}));
  await check();await shot('atlas-setup-mobile');
  await a.locator('[data-do=help]').tap();await a.locator('#at-limitAll').tap();
  assert.match(await a.locator('#at-help-text').innerText(),/请求次数/);
  assert.equal(await a.locator('#at-limitAll').isChecked(),false);
  await a.locator('[data-do=help]').tap();
  await start(2);await click('pause');await release();
  await a.locator('footer').getByText(/已暂停/).waitFor();
  assert.equal(await count(),6);
  await page.setViewportSize({width:1440,height:920});
  await click('reviewOnly');
  assert.match(await a.locator('.ws-message').innerText(),/仅补做终审[\s\S]*提取 0 组/);
  await click('yes');await a.locator('footer').getByText(/本轮终审完成/).waitFor();
  await start(2);await click('stop');await a.locator('footer').getByText(/已停止/).waitFor();
  assert.equal(await page.evaluate(()=>window.interrupted),true);
  await page.evaluate(()=>{window.interrupted=false;waiters.length=0;});
  await start(2);await click('fold');await page.evaluate(()=>window.changeChat());
  await resume.waitFor({state:'detached'});await page.waitForFunction(()=>window.interrupted);
  assert.equal(saved,undefined);assert.deepEqual(errors,[]);
  console.log('atlas scheduler ok · 70 groups, circuit breaker, lengths, mobile, folding, pause, resume, abort on chat switch');
}catch(e){
  console.log(errors,await page.locator('dialog footer').allTextContents());
  await shot('atlas-failed');throw e;
}finally{await browser.close();}
