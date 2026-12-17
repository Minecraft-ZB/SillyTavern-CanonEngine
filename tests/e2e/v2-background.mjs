import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';

// Run through CE_BACKGROUND_TEST=1 node tests/e2e/v2-sync.mjs (isolated database and real extension).
export async function exercise({device,rpc,space,sha}){
  const call=(action,more={},who)=>rpc({jobs:true,space,action,...more},who);
  const mock=async control=>(await rpc({control})).json.calls;
  const status=async()=>(await call('status')).json;
  async function until(test){
    let r;
    for(let i=0;i<80;i++){
      r=await status();if(test(r))return r;
      await delay(100);
    }
    throw Error('background state '+JSON.stringify(r));
  }
  const press=(d,k)=>d.a.locator('[data-job='+k+']').click();
  const pc=await device(1440);
  assert.equal((await call('status',{},'other')).status,403);
  assert.equal(await pc.field('background').isChecked(),true);
  await pc.field('size').selectOption('small');
  await pc.field('parallel').fill('1');
  await pc.field('merge').fill('4');
  await pc.field('limit').fill('3');
  await pc.page.waitForTimeout(350);
  let original;
  pc.page.on('request',r=>{if(r.url().endsWith('/jobs')&&r.postDataJSON().action==='start')original=r.postDataJSON();});
  await pc.click('run');await pc.click('yes');await pc.wait(/服务器已接单/);
  await until(r=>r.job?.calls===1);
  assert.equal((await call('start',original)).status,200);
  assert.equal((await call('start',{...original,id:'job_'+'b'.repeat(24)})).status,409);
  assert.equal((await rpc({space,action:'claim',rev:(await status()).rev,progress:{stage:'read',total:1,done:0}})).status,409);
  await pc.page.close();
  const phone=await device(365);
  await phone.field('job-label').filter({hasText:'运行中'}).waitFor();
  assert.equal(await phone.a.locator('.ws-input').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
  await press(phone,'pause');
  await until(r=>r.job.phase==='pausing');
  await mock('release');
  const paused=await until(r=>r.job.phase==='paused');
  assert.equal(paused.job.extracted,5);
  assert.equal(paused.pending.length,0);
  await press(phone,'status');await press(phone,'resume');await phone.click('yes');
  const final=await until(r=>r.job.phase==='done');
  assert.equal(final.job.reviewed,12);assert.equal(final.job.done,12);assert.equal(final.job.failed,0);
  assert.equal(final.job.calls,4);assert.equal(final.job.input,40);
  assert.equal((await call('resume',{epoch:1,id:paused.job.id})).status,409);
  assert.equal((await call('start',{...original,id:'job_'+'c'.repeat(24)})).status,409);
  const sent=await mock('log');
  for(const review of [true,false]){
    const all=sent.filter(([k])=>(k==='review')===review).flatMap(([,rows])=>rows);
    assert.equal(all.length,12);assert.equal(new Set(all).size,12);
  }
  await phone.refresh();assert.match(await phone.field('result').textContent(),/终审 12/);
  assert.deepEqual(await phone.calls(),[]);
  console.log('PASS desktop closed, phone pause + resume, merged review, cached 12/12 exactly once');
  const desk=await device(1440);
  await desk.click('sequence');
  await desk.a.locator('.ws-layer').filter({hasText:'共 2 步'}).waitFor();
  let seq;
  desk.page.on('request',r=>{if(r.url().endsWith('/jobs')&&r.postDataJSON().action==='start')seq=r.postDataJSON();});
  await desk.click('yes');
  await desk.wait(/服务器已接单/);
  const complete=await until(r=>r.job?.kind==='line'&&r.job.phase==='done');
  assert.equal(complete.job.calls,2);assert.equal(complete.job.failed,0);
  assert.equal((await call('start',{...seq,id:'job_'+'7'.repeat(24),rev:complete.rev})).status,409);
  await desk.refresh();await desk.click('sequence');
  await desk.a.locator('.al-list button').first().waitFor();
  assert.equal(await desk.a.locator('.al-list button').count(),12);
  assert.match(await desk.a.locator('.ws-message').textContent(),/11 条因果/);
  if(process.env.STUDIO_SHOTS)await desk.page.screenshot({path:process.env.STUDIO_SHOTS+'/line-desktop.png'});
  await desk.click('back');
  await phone.refresh();await phone.a.locator('[data-pane="1"]').click();
  await phone.a.locator('nav [data-step=apply]').click();
  await phone.click('sequence');
  await phone.a.locator('.al-list button').last().click();
  await phone.a.locator('[data-f=title]').fill('修订后的记录');
  if (await phone.a.locator('[data-f=kind]').count()) await phone.a.locator('[data-f=kind]').selectOption('main');
  await phone.a.locator('[data-f=time]').fill('22:45');
  assert.match(await phone.a.locator('.al-badge').textContent(),/手动修改/);
  assert.equal(await phone.a.locator('.al-edit').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
  if(process.env.STUDIO_SHOTS)await phone.page.screenshot({path:process.env.STUDIO_SHOTS+'/line-phone.png'});
  await phone.click('yes');await phone.a.waitFor({state:'hidden'});
  sent.push(['line','outline'],['line','detail']);
  assert.deepEqual(await mock('log'),sent);
  console.log('PASS history full order, cause, no duplicate, desktop preview, phone edit and draft');
  const other=sha('test card');
  const run=(action,data={})=>call(action,{space:other,...data});
  const second={...original,space:other,rev:'0',id:'job_'+'d'.repeat(24)};
  const carry=rpcBody=>rpc({space:other,rev:'0',...rpcBody});
  const old=await carry({action:'claim',progress:{stage:'read',done:0,total:1}});
  const token=old.json.token;
  const quarantine='review:'+sha('unrelated');
  assert.equal((await carry({action:'reserve',keys:[quarantine],token})).status,200);
  assert.equal((await carry({action:'release',token})).status,200);
  await mock('lose');
  const start=await run('start',second);assert.equal(start.status,200,JSON.stringify(start));
  const poll=async phase=>{
    let r;
    for(let i=0;i<80;i++){
      r=(await run('status')).json;
      if(r.job.phase===phase)return r;
      await delay(75);
    }
    throw Error(JSON.stringify(r));
  };
  let r=await poll('paused');
  assert.equal(r.pending.length,5);assert.equal(r.job.calls,1);
  assert.equal((await run('resume',{id:r.job.id,epoch:1})).status,409);
  assert.equal((await mock('hold')).length,sent.length+1);
  assert.equal((await run('resume',{id:r.job.id,epoch:1,confirm:r.pending})).status,200);
  for(let i=0;i<60&&(await mock('log')).length<sent.length+2;i++)await delay(50);
  await mock('shutdown');
  r=await poll('paused');assert.equal(r.pending.length,5);assert.equal(r.job.calls,2);
  assert.equal((await run('resume',{id:r.job.id,epoch:1,confirm:r.pending})).status,409);
  assert.equal((await run('cancel',{id:r.job.id,epoch:r.job.epoch})).status,200);
  await mock('release');
  assert.equal((await poll('cancelled')).pending.length,5);
  assert.equal((await mock('log')).length,sent.length+2);
  assert.equal((await carry({action:'list'})).json.pending.length,6);
  console.log('PASS lost reply, explicit confirmation, service restart, stale resume and cancellation quarantine');
  const scoutSpace=sha('scout');
  const {routes,settings,batches}=original.plan;
  const unit=batches[0][0];
  const plan={kind:'scout',title:'test',settings:{...settings,channels:{scout:settings.channels.extract}},
    routes:{scout:routes.review},batches:[[{unit,anchors:[],stamp:sha(JSON.stringify([unit.hash]))}]]};
  const ai={...second,space:scoutSpace,plan};
  assert.equal((await call('start',ai)).status,200);
  for(let n=0;n<80;n++){
    const j=(await call('status',{space:scoutSpace})).json.job;
    if(j.phase==='done'){assert.equal(j.done,1);assert.equal(j.failed,0);break;}
    await delay(75);
  }
  const scout=(await rpc({action:'list',space:scoutSpace})).json;
  assert.equal(scout.parts[0].name,'scout.'+unit.hash);
  assert.equal((await call('start',{...ai,rev:scout.rev,id:'job_'+'a'.repeat(24)})).status,409);
  const budgetSpace=sha('budget');
  const cap={...second,space:budgetSpace,plan:{...original.plan,settings:{...settings,policy:{...settings.policy,calls:1}}}};
  assert.equal((await call('start',cap)).status,200);
  let job;
  for(let n=0;n<80;n++){
    job=(await call('status',{space:budgetSpace})).json.job;
    if(job.phase==='limited')break;
    await delay(75);
  }
  assert.equal(job.phase,'limited');
  assert.equal(job.calls,1);assert.equal(job.extracted,5);
  console.log('PASS independent quarantine, scout cache and request cap');
  const main=(await rpc({action:'list',space})).json;
  const entries=main.parts.filter(p=>p.name.startsWith('cache.')).map(p=>p.name);
  const copies=(await rpc({action:'get',space,rev:main.rev,names:entries})).json.parts;
  const lineSpace=sha('duplicate-protection');
  const line=(action,extra={})=>rpc({jobs:true,space:lineSpace,action,...extra});
  const patch=await rpc({action:'patch',space:lineSpace,rev:'0',changes:copies.map(p=>({name:p.name,value:JSON.parse(p.body)}))});
  assert.equal(patch.status,200);
  const more=(c,rev,n=2)=>line('start',{id:'job_'+c.repeat(24),rev,prefsRev:seq.prefsRev,plan:{...seq.plan,
    settings:{...seq.plan.settings,policy:{...seq.plan.settings.policy,calls:n}}}});
  const state=async phase=>{
    let r;
    for(let i=0;i<80;i++){
      r=(await line('status')).json;
      if(r?.job?.phase===phase)return r;
      await delay(75);
    }
    throw Error('line expected '+phase+' got '+JSON.stringify(r));
  };
  const offset=(await mock('log')).length;
  await mock('empty');
  assert.equal((await more('1',patch.json.rev)).status,200);
  const failed=await state('failed');
  assert.equal(failed.job.calls,1);assert.equal(failed.job.failed,1);
  assert.equal((await more('2',failed.rev,1)).status,200);
  const limited=await state('limited');
  assert.equal(limited.job.reviewed,1);assert.equal(limited.job.calls,1);
  await mock('drop');
  assert.equal((await more('3',limited.rev)).status,200);
  const lost=await state('paused');
  assert.match(lost.pending[0],/^line:/);
  const resume={id:lost.job.id,epoch:lost.job.epoch};
  assert.equal((await line('resume',resume)).status,409);
  assert.deepEqual((await mock('log')).slice(offset),[['line','outline'],['line','outline'],['line','detail']]);
  assert.equal((await line('resume',{...resume,confirm:lost.pending})).status,200);
  const finished=await state('done');
  assert.equal(finished.job.reviewed,2);
  assert.deepEqual((await mock('log')).slice(offset+3),[['line','detail']]);
  assert.equal((await more('4',finished.rev)).status,409);
  console.log('PASS line failed overview stops, capped run reuses outline, unacknowledged detail blocked, explicit resume, no duplicate');
}
