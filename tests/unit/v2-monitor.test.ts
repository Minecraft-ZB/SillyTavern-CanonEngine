import {describe,it,expect,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {ROOT} from './helpers';
import {makeEngine,tick} from './fake';
import type {MonitorStart} from '../../src/core';
import {Recording,firstIssue,report,progressRows,generationStage} from '../../src/hosts/sillytavern/monitor-model';
import {MonitorCenter} from '../../src/hosts/sillytavern/monitor-ui';

const start={id:'A',op:'normal',revision:1,messages:2,started:Date.now(),pack:'1.1'};
const success={outcome:'committed',revision:2,notes:[]};
async function setup(){
  const x=makeEngine();
  await x.engine.bind(readFileSync(join(ROOT,'examples','demo','demo.canon.json'),'utf8'),{startTick:tick(1,9,30),mode:'new'});
  await x.engine.reconcile('test');
  const log:Recording[]=[];
  Object.assign(x.host,{monitor:(s:MonitorStart)=>{
    const r=new Recording(s,()=>{});log.push(r);return r;
  }});
  x.host.addUser('A ship approaches.');
  return {...x,log};
}

describe('checkpoint monitoring',()=>{
  it('tracks real generation stages through a repair, then removes the indicator',()=>{
    const r=new Recording(start,()=>{});
    for(const [i,key] of ['settle','db_read','draft','evaluate','repair','gate','publish'].entries()){
      const done=r.begin(key);
      expect(generationStage(r.entry)).toBe([0,1,2,3,2,3,4][i]);
      done('ok');
    }
    r.finish(success);
    expect(generationStage(r.entry)).toBeUndefined();
    expect(generationStage({...r.entry,ended:undefined,op:'work_save'})).toBeUndefined();
  });
  it('prioritizes live work and blocking errors without renumbering the report',()=>{
    const r=new Recording(start,()=>{});
    const e=r.entry;
    e.steps=[
      {key:'draft',at:0,ms:900,state:'ok'},
      {key:'lane_memory',at:90,ms:80,state:'fallback'},
      {key:'lane_scene',at:90,state:'pending'},
      {key:'gate',at:130,ms:1,state:'failed'},
      {key:'lane_relation',at:150,state:'pending'},
      {key:'work_read',at:200,ms:10,state:'ok'},
    ];
    const before=JSON.stringify(e);
    expect(progressRows(e,'focus').map(x=>x.i)).toEqual([4,2,3,1,5,0]);
    expect(progressRows(e,'duration',e.started+500).map(x=>x.i)).toEqual([0,2,4,1,5,3]);
    expect(progressRows(e,'start').map(x=>x.i)).toEqual([0,1,2,3,4,5]);
    expect(JSON.stringify(e)).toBe(before);
    expect(report(e)).toContain('#2 +90ms');
  });
  it('keeps the last turn in view after successful housekeeping and surfaces a new failure',()=>{
    const c=new MonitorCenter('activity',()=> '');
    c.begin(start).finish(success);
    c.begin({...start,op:'db_sync',id:'sync',revision:2}).finish(success);
    expect(c.latest?.id).toBe('A');
    c.begin({...start,op:'db_sync',id:'broken',revision:2}).finish({...success,outcome:'failed',where:'db_sync'});
    expect(c.latest?.id).toBe('broken');
  });
  it('records partial results live, including validation, retries, publication and save',async()=>{
    const {model,engine,log}=await setup();
    let live=false;
    model.draft(async()=>{await Promise.resolve(); live=log[0].entry.steps.some(s=>s.key==='draft'&&s.state==='pending');return 'Bad tone. [T1]';},'Gulls circle. [T2]');
    model.on('evaluate',null,{decision:'repair',violations:[{code:'contradiction',quote:'Bad tone',detail:'the tone is wrong'}]},true);
    expect(await engine.runOperation('normal')).toBe(true);
    const e=log[0].entry;
    expect(live).toBe(true);
    expect(e.outcome).toBe('committed');
    expect(e.steps.map(s=>s.key)).toEqual(expect.arrayContaining(['settle','retrieve','assemble','draft','evaluate','repair','gate','publish','world_update','save','post_commit']));
    expect(e.steps[firstIssue(e)].key).toBe('gate');
    expect(report(e)).toContain('the tone is wrong');
    expect(e.steps.every(s=>s.state!=='pending')).toBe(true);
  });
  it('locates an engine failure and includes original diagnostics, not prompt or draft',async()=>{
    const {model,engine,log}=await setup();
    model.failTask.draft=10;
    expect(await engine.runOperation('normal')).toBe(false);
    const e=log[0].entry;
    expect(e.outcome).toBe('failed');
    expect(e.stop).toBe('draft');
    expect(e.diagnosis).toContain('simulated provider failure');
    expect(report(e)).not.toContain('A ship approaches.');
    expect(e.steps.some(s=>s.key==='draft'&&s.state==='failed')).toBe(true);
  });
  it('does not report a landed reply as saved after a write error',async()=>{
    const {model,engine,log,host}=await setup();
    model.draft(async()=>{host.failNextSaves=3;return 'Gulls circle. [T2]';});
    expect(await engine.runOperation('normal')).toBe(false);
    expect(log[0].entry.stop).toBe('save');
    expect(log[0].entry.steps.find(s=>s.key==='save')?.state).toBe('failed');
  });
  it('separates rebuilds that really run analysis from no-op reloads',async()=>{
    const {engine,log}=await setup();
    await engine.reconcile('changed');
    await engine.reconcile('passive');
    expect(log).toHaveLength(1);
    expect(log[0].entry.op).toBe('rebuild');
    expect(log[0].entry.ended).toBeTruthy();
  });
  it('captures a swallowed rebuild save failure and an unsuccessful retry',async()=>{
    const {engine,host,log}=await setup();
    host.failNextSaves=2;
    await engine.reconcile('changed');
    expect(log[0].entry).toMatchObject({stop:'save',outcome:'failed'});
    await engine.retry();
    expect(log[1].entry).toMatchObject({op:'save',outcome:'failed',stop:'save'});
    await engine.retry();
    expect(log[2].entry).toMatchObject({op:'save',outcome:'committed'});
  });
  it('only tracks tagged requests and separates the failed streaming request from its fallback',async()=>{
    const r=new Recording(start,()=>{});
    vi.stubGlobal('window',{fetch:async(_url:string,init:RequestInit)=>JSON.parse(String(init.body)).stream?
      Response.json({error:{message:'stream not supported'}},{status:400}):Response.json({usage:{prompt_tokens:400,completion_tokens:8,prompt_cache_hit_tokens:7,cost:0.05},model:'sample'})});
    const {StModel,gen}=await import('../../src/hosts/sillytavern/st');
    try{
      gen.observeCall=(key,model)=>r.request(key,model);
      new StModel();
      for(const content of ['untagged','[CANON_ENGINE_TASK:evaluate]']){
        const body=JSON.stringify({stream:false,chat_completion_source:'custom',messages:[{role:'user',content}]});
        await window.fetch('/api/backends/chat-completions/generate',{body});
      }
      await vi.waitFor(()=>expect(r.entry.calls[1]?.input).toBe(400));
      expect(r.entry.calls).toHaveLength(2);
      expect(r.entry.calls[0].error).toContain('400');
      expect(r.entry.calls[1]).toMatchObject({key:'evaluate',output:8,usd:0.05,cached:7});
      expect(r.entry.steps[0].key).toBe('stream_retry');
    }finally{gen.observeCall=undefined;vi.unstubAllGlobals();}
  });
  it('does not block generation on a broken observer',async()=>{
    const {engine,model,host}=await setup();
    Object.assign(host,{monitor:()=>({begin(){throw Error('offline');},finish(){throw Error('quota');}})});
    model.draft('A sail appears. [T3]');
    expect(await engine.runOperation('normal')).toBe(true);
  });
  it('keeps parallel results separate and filters secrets even on failure',()=>{
    const r=new Recording(start,()=>{throw Error('cannot paint');});
    const a=r.begin('lane_world'), b=r.begin('lane_memory');
    const c=r.request('lane_world','example');
    const reason='HTTP 401\nAuthorization: Bearer secret-value\n{"secret_id":"sample-value"}\nhttps://example.org/private?token=unsafe\napiKey=demo-key-123';
    b('fallback',reason);
    c({input:14,output:9,cached:2,usd:0.1,estimated:true});
    a('ok');
    r.finish({outcome:'failed',where:'save',reason,notes:[reason],revision:90});
    const s=report(r.entry);
    expect(s).toContain('401');
    expect(s).toContain('缓存 2');
    expect(s).toContain('估算');
    expect(s).toContain('[save]');
    expect(r.entry.steps[firstIssue(r.entry)].key).toBe('lane_memory');
    expect(s+JSON.stringify(r.entry)).not.toMatch(/secret-value|sample-value|example.org|unsafe|demo-key-123/);
    b('ok');
    r.add('draft','ok');
    expect(report(r.entry)).toBe(s);
  });
  it('isolates local histories and expires old results and detached callbacks',()=>{
    const store=new Map<string,string>();
    vi.stubGlobal('localStorage',{getItem:(k:string)=>store.get(k),setItem:(k:string,v:string)=>store.set(k,v)});
    try{
      const c=new MonitorCenter('scope',()=>'-');
      for(let i=0;i<23;i++)c.begin({...start,id:String(i)}).finish(success);
      expect(new MonitorCenter('foreign',()=>'-').latest).toBeUndefined();
      const late=c.begin({...start,id:'late'});
      c.disconnect();
      late.finish(success);
      expect(new MonitorCenter('scope',()=>'-').latest.id).toBe('22');
      expect(JSON.parse([...store.values()][0])).toHaveLength(20);
    } finally {vi.unstubAllGlobals();}
  });
});
