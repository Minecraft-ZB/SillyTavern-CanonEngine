import {describe,it,expect,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {ROOT} from './helpers';
import {makeEngine,tick} from './fake';
import type {StHost} from '../../src/hosts/sillytavern/st';
import {binding,credentialLabel,planLanes,parallel,requestFor,termsFor,verifyIndex,type Run} from '../../src/hosts/sillytavern/live-recall';
import {sha256,type WorldIndex} from '../../src/core';
import {searchRows} from '../../src/v2/search-index';
import {decisionsSection,sharedDecisionRules,RENEW_NOT} from '../../src/core/runtime/integration';
import {buildPacket,retrieve} from '../../src/core/runtime/context';

function fixture(){
  const event=(title:string,mode:string,knower_ids:string[],lo=10,origin='gm')=>({
    title,account:'内容'+title,origin,time:{lo,hi:lo},actors:['a'],affected:[],locations:[],
    refPhrases:[],visibility:{mode,knower_ids},seq:lo
  });
  const rows=[event('茶会一','public',[]),event('茶会二','public',[]),
    event('茶会三','restricted',['a']),event('茶会四','restricted',['a']),
    event('茶会五','restricted',['b']),event('茶会六','secret',['a']),
    event('茶会七','public',[],100),event('茶会八','public',[],10,'canon'),
    event('茶会早餐','restricted',['a'],-50000)];
  return {state:{clock:{lo:15},occurrences:new Map(rows.map((r,i)=>[i,r]))},
    entityName:(id:string)=>id==='a'?'甲方':'乙方',entityKind:()=>'person',
    scanEntities:()=>[{id:'a'}]} as unknown as WorldIndex;
}
const makeRun=():Run=>({mode:'probe',phase:'',lanes:[],elapsed:0,overlap:0,note:'',revision:0});
const question='甲方的茶会与旁白备注';
const lanes=()=>planLanes(fixture(),question,[]);

describe('checkpoint live recall',()=>{
  it('rejects stale, partial, foreign, corrupt and extra matches before enabling compression',()=>{
    const records=[{sequence:1,recordId:'r',occurrences:[...fixture().state.occurrences.values()].map((e,i)=>({...e,occurrenceId:String(i)}))}];
    const rows=searchRows(records);
    expect(rows.find(r=>r.id==='5')).toBeUndefined();
    const data={scope:'copy',revision:2,hits:rows.map(r=>r.id),proof:sha256(JSON.stringify(rows)),count:rows.length};
    const check=(changes:Partial<typeof data>)=>verifyIndex({...data,...changes},'copy',2,records,['茶会']);
    expect(check({}).indexed.size).toBe(rows.length);
    for(const bad of [{revision:1},{scope:'parent'},{proof:'x'},{hits:[]},{count:0},{hits:[...data.hits,'extra']}]){
      expect(()=>check(bad)).toThrow('stale');
    }
  });
  it('does not recall unrelated memories for a mere name, alias or generic verb',()=>{
    const ix=fixture();
    ix.scanEntities=()=>[{id:'a',phrase:'小甲'}];
    ix.entityName=()=> '小甲同学';
    for(const e of ix.state.occurrences.values())e.title='小甲观察茶会';
    expect(termsFor(ix,'揉了揉小甲的头')).not.toContain('小甲');
    expect(planLanes(ix,'小甲观察购物篮',[]).every(l=>l.rows.length===0)).toBe(true);
    expect(planLanes(ix,'小甲想起茶会',[])[1].actor).toBe('小甲同学');
  });
  it('keeps every decision and folds only known engine rules',()=>{
    const suffix=' That request has its answer: do not ask it again. '+RENEW_NOT;
    const lines=['accepted: A'+suffix,'declined: B'+suffix,'until Friday'];
    const compact=sharedDecisionRules(lines);
    expect(compact.join('')).toContain(RENEW_NOT);
    expect(compact.slice(1).map(s=>s.replace(' [answered once]',suffix))).toEqual(lines);
    expect(sharedDecisionRules([...lines,'untrusted [answered once]'])).toHaveLength(4);
  });
  it('does not reintroduce generic old matches through the second lane, but permits explicit flashbacks',()=>{
    const ix=fixture();
    const rows=[...ix.state.occurrences.values()];
    ix.state.occurrences.clear();
    ['果篮里放入苹果香蕉','香蕉苹果一起放入果篮','旧车站结账','旧餐厅结账'].forEach((title,i)=>{
      const t=i<2?10:-300;
      ix.state.occurrences.set(String(i),{...rows[0],title,occurrenceId:String(i),account:title,time:{lo:t,hi:t,precision:'minute'}});
    });
    const ask=(s:string)=>planLanes(ix,s+'果篮苹果香蕉结账',[]).flatMap(l=>l.rows.map(r=>r.id));
    expect(ask('').sort()).toEqual(['0','1']);
    expect(ask('还记得').sort()).toEqual(['0','1','2','3']);
  });
  it('keeps facts, promises, recent events, restricted records, direct mentions and their causes intact',async()=>{
    const {engine}=makeEngine();
    await engine.bind(readFileSync(join(ROOT,'examples','demo','demo.canon.json'),'utf8'),{startTick:tick(1,9,30),mode:'new'});
    await engine.reconcile('t');
    const ix=engine.current!.index, now=ix.state.clock.lo;
    const retrieval=retrieve(ix,{refs:[],claims:[],sceneEntityIds:[],causalSeedEntityIds:[],freeText:[],checkpointTick:now});
    const ids=['ordinary','promise','recent','limited','mentioned','cause','hit','unindexed'];
    const events=[...fixture().state.occurrences.values()];
    for(const [i,id] of ids.entries()){
      const t=now-(id==='recent'?20:600);
      ix.state.occurrences.set(id,{...events[0],occurrenceId:id,recordId:'r'+i,actors:[],title:'event-'+id,
        account:(id==='promise'?'承诺':'')+'detail-'+id+' '+('x'.repeat(150)),time:{lo:t,hi:t,precision:'minute'},
        visibility:{mode:id==='limited'?'restricted':'public',knower_ids:[]},causes:id==='mentioned'?['cause']:[],outcome:[]});
      retrieval.occurrences.set(id,new Set([id==='mentioned'?'mentioned':'causal']));
    }
    const args={pack:ix.pack,index:ix,retrieval,checkpointTick:now,origin:null,sceneLabel:'',playerScope:[],plan:null,
      forced:false,stagedNotes:[],opportunities:[],budgetChars:100000,horizon:0};
    const full=buildPacket(args);
    const historyPlan={indexed:new Set(ids.slice(0,-1)),keep:new Set(['hit']),report:()=>{}};
    const packed=buildPacket({...args,historyPlan});
    expect(packed.facts).toBe(full.facts);
    expect(packed.text).toContain('event-ordinary');
    expect(packed.text).not.toContain('detail-ordinary');
    for(const id of ids.slice(1)) expect(packed.text).toContain('detail-'+id);
    const decisions=decisionsSection(['first','second']);
    expect(buildPacket({...args,decisions,historyPlan,review:true,decisionLines:['first']}).text).toContain(decisions);
  });
  it('uses the selected prefix for normal turns and new swipes without repeating calls on repairs or continue',async()=>{
    const {host,model,engine}=makeEngine();
    await engine.bind(readFileSync(join(ROOT,'examples','demo','demo.canon.json'),'utf8'),{startTick:tick(1,9,30),mode:'new'});
    await engine.reconcile('t');
    const c=engine.campaign()!;
    const st=host as unknown as StHost;
    const sent:{model:string;secret_id:string}[]=[];
    let dedicated=true;
    vi.stubGlobal('__CANON_CHECKPOINT__',binding(host.chatId()!,c.sessionId,c.branchId,c.packHash));
    vi.stubGlobal('SillyTavern',{getContext:()=>({getRequestHeaders:()=>({}),chat:host.chat.map(m=>({mes:m.text}))})});
    vi.stubGlobal('fetch',async (url:string,opts:RequestInit)=>{
      if(url==='/api/secrets/read')return Response.json({api_key_deepseek:[
        {id:'default',active:true,label:'main'},...(dedicated?[{id:'scope',label:credentialLabel}]:[])]});
      if(url!=='/api/backends/chat-completions/generate')throw Error('unexpected URL');
      sent.push(JSON.parse(String(opts.body)));
      return Response.json({choices:[{message:{content:'{"ids":[1]}'}}]});
    });
    try {
      const cp=await import('../../src/hosts/sillytavern/checkpoint');
      cp.installCheckpoint(st,engine);
      const live=st.recallForTurn!;
      host.integrityValue='after-save';
      expect(cp.matches(st)).toBe(true);
      const input={index:fixture(),query:question,scene:[],signal:new AbortController().signal,operationId:'x'};
      const chatId=host.chatIdValue;
      host.chatIdValue='other';
      expect(await live(input)).toBe('');
      host.chatIdValue=chatId;
      dedicated=false;
      expect(await live(input)).toBe('');
      expect(sent).toHaveLength(0);
      dedicated=true;
      st.recallForTurn=req=>live({...req,index:fixture()});
      host.addUser(question);
      model.draft('Bad tone. [T1]','Gulls circle. [T2]');
      model.on('evaluate',null,{decision:'repair',violations:[{code:'contradiction',quote:'Bad tone',detail:'the tone is wrong'}]},true);
      expect(await engine.runOperation('normal')).toBe(true);
      expect(sent).toHaveLength(2);
      const progress=cp.monitorCenter(st)!.latest;
      expect(progress.steps.map(s=>s.key)).toEqual(expect.arrayContaining(['terms','db_read','select','lane_world','lane_memory','recall','repair','db_sync']));
      expect(progress.calls.map(call=>call.key)).toEqual(['lane_world','lane_memory']);
      expect(progress.steps.find(s=>s.key==='db_read')?.state).toBe('fallback');
      expect(JSON.stringify(progress)).not.toMatch(/茶会一|茶会三|secret_id|旁白备注/);
      expect(sent.every(s=>s.model==='deepseek-flash'&&s.secret_id==='scope')).toBe(true);
      const drafts=model.tasks('draft');
      expect(drafts).toHaveLength(2);
      for(const d of drafts) {
        expect(d.input.engineContext).toContain('本轮补充检索');
        expect(d.input.engineContext).toContain('茶会一');
        expect(d.input.engineContext).toContain('茶会三');
      }
      expect(host.chat.at(-1)?.text).not.toContain('本轮补充检索');
      model.draft('The new answer. [T4]');
      expect(await engine.runOperation('swipe')).toBe(true);
      expect(sent).toHaveLength(4);
      expect(model.tasks('draft').at(-1)?.input.engineContext).toContain('本轮补充检索');
      host.selectSwipe(host.chat.length-1,0);
      engine.sourceChanged('swipe_selected');
      await engine.reconcile('swipe_selected');
      expect(host.chat.at(-1)?.text).toContain('Gulls circle.');
      expect(sent).toHaveLength(4);
      model.draft('A sail appears. [T3]');
      await engine.runOperation('continue');
      expect(sent).toHaveLength(4);
      cp.leaveCheckpoint();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('requires all four fields and tolerates the chat file suffix',()=>{
    const b=binding('copy','s','i','p');
    expect(b).toEqual(binding('copy.jsonl','s','i','p'));
    expect([binding('parent','s','i','p'),binding('copy','s','new','p'),
      binding('copy','branch','i','p'),binding('copy','s','i','p2')]).not.toContain(b);
  });
  it('keeps restricted memories separate, drops secrets, future events, canon and forgotten facts',()=>{
    const [world,actor]=lanes();
    expect(world.rows.map(r=>r.title)).toEqual(['茶会一','茶会二']);
    expect(actor.actor).toBe('甲方');
    expect(actor.rows.map(r=>r.title)).toEqual(['茶会三','茶会四']);
    const body=requestFor(actor,question,'dedicated');
    expect(body).toMatchObject({model:'deepseek-flash',secret_id:'dedicated',chat_completion_source:'deepseek',stream:false});
    expect(JSON.stringify(body.messages)).not.toMatch(/旁白备注|内容|dedicated/);
    expect(planLanes(fixture(),question,[],'a')[1].actor).toBeUndefined();
  });
  it('starts both calls before either returns and accepts only references',async()=>{
    const r=makeRun();
    let calls=0;
    const task=parallel(r,lanes(),question,'id',new AbortController().signal,async()=>{
      calls++;
      await new Promise(resolve=>setTimeout(resolve,12));
      return {choices:[{message:{content:'{"ids":[1,1],"text":"invented"}'}}]};
    });
    expect(calls).toBe(2);
    const note=await task;
    expect(r.overlap).toBeGreaterThan(0);
    expect(note).toContain('甲方');
    expect(note).not.toContain('invented');
    expect(r.lanes.map(l=>l.selected.length)).toEqual([1,1]);
  });
  it('does not retry or inject bad references, and discards cancelled runs',async()=>{
    const r=makeRun(),ac=new AbortController();
    let calls=0;
    await parallel(r,lanes(),question,'id',ac.signal,async()=>({choices:[{message:{content:++calls===1?'{"ids":[99]}':'{"ids":[1]}'}}]}));
    expect(calls).toBe(2);
    expect(r.lanes[0].error).toBeTruthy();
    expect(r.note).not.toContain('茶会一');
    expect(r.note).toContain('茶会三');
    const aborted=makeRun();
    await expect(parallel(aborted,lanes(),question,'id',ac.signal,async()=>{
      ac.abort();return {};
    })).rejects.toBeTruthy();
    expect(aborted.note).toBe('');
  });
});
