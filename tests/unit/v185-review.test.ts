import { describe, expect, it } from 'vitest';
import { buildOverview } from '../../src/core/ui/overview-model';
import { alignStory, filterColumns } from '../../src/core/ui/alignment';
import { timelineData } from '../../src/core/ui/timeline';
import type { ReviewConnection } from '../../src/core/runtime/alignment-run';
import { makeEngine, occ, tick } from './fake';
import { demoRaw } from './helpers';

async function setup(){
  const {engine,host,model}=makeEngine();
  host.chat[0].role='system';
  await engine.bind(JSON.stringify(demoRaw()),{startTick:tick(0,9),mode:'new'});
  await engine.reconcile('ready',{allowModel:false});
  const c=engine.campaign()!;
  await engine.setOriginalLine([{id:'x',title:'来信',summary:'海上的信使送来邀请。',source:'书',tick:20,timeNote:'推定'}],c);
  const quote='信使从码头走来。';
  model.on('evaluate',i=>i.candidate===quote,{occurrences:[occ('o1','来访',quote)]});
  host.addUser('我在河边等候。<think>想法不可见</think>');
  model.draft(quote);
  expect(await engine.runOperation('normal')).toBe(true);
  const calls:string[]=[],inputs:string[]=[];
  let before=async()=>{};
  const outcomes:string[]=[];
  const connection:ReviewConnection={
    models:()=>[{id:'A',label:'虚构模型'}],preferred:'A',
    async open(){
      return {async send(messages,pass){
        calls.push(pass);
        inputs.push(messages[1].content);
        const data=JSON.parse(messages[1].content);
        await before();
        const kind=outcomes.shift()||'match';
        if(kind==='error')throw Error('意外断开');
        if(kind==='bad')return 'oops';
        if(kind==='bad-quote')return JSON.stringify({results:[{play:1,kind:'match',ref:1,playQuote:'错引的文字',reason:'引用不可证实'}]});
        const ref=data.originals.find((n:any)=>n.title==='来信').id;
        const row={kind,play:1,reason:'码头信使确实已经到达',playQuote:'信使从码头走来'};
        return JSON.stringify({results:[kind==='aside'||kind==='uncertain'?{...row,ref:null,originalQuote:''}:{...row,ref,originalQuote:'海上的信使'}]});
      },close(){}};
    },
  };
  function view(){
    const {pack,current}=timelineData(engine);
    const data=buildOverview(pack,current,'compare');
    const marks=engine.alignmentMarks(data);
    return {data,marks,aligned:alignStory(data,[],marks),task:()=>engine.reviewAlignment(data,connection)};
  }
  const playId=view().data.lanes.flatMap(l=>l.nodes).find(n=>n.title==='来访')!.id;
  const run=(task=view().task(),signal=new AbortController().signal)=>task.run('A',signal,()=>{});
  return {host,engine,model,view,c,run,playId,calls,inputs,outcomes,set:(fn:()=>Promise<void>)=>{before=fn}};
}

describe('AI 核对剧情 · 本局证据、持久化与请求边界',()=>{
  it('upgrades a legacy doubt once in place, protecting confirmed marks and the first paid pass on interruption',async()=>{
    const {run,view,c,outcomes,calls,playId,engine}=await setup();
    outcomes.push('uncertain','uncertain');
    await run();
    const old=c.alignmentReview!.rows[0];
    delete old.reviewed;
    expect(view().task().plan()).toMatchObject({saved:1,recheck:1,total:1});
    await engine.saveAlignmentMark({playId,kind:'aside'},view().data,true);
    expect(view().task().plan()).toMatchObject({hasRecords:true,total:0});
    await engine.saveAlignmentMark({playId,kind:'clear'},view().data,true);
    outcomes.push('uncertain','error','match');
    expect((await run()).failed).toBe(1);
    expect(c.alignmentReview!.rows).toEqual([old]);
    expect(view().task().plan()).toMatchObject({pending:1,maximum:1});
    expect(await run()).toMatchObject({saved:1,failed:0});
    expect(c.alignmentReview!.rows).toHaveLength(1);
    expect(c.alignmentReview!.rows[0].kind).toBe('match');
    expect(view().task().plan()).toMatchObject({saved:1,recheck:0,total:0});
    expect(calls).toEqual(['first','check','first','check','check']);
  });
  it('adds only current consequences to the next narrator packet and respects manual overrides',async()=>{
    const {run,view,c,model,engine,host,playId}=await setup();
    await run();
    const message='信使失去飞行能力，后由守卫送信。';
    Object.assign(c.alignmentReview!.rows[0],{kind:'aside',originalId:undefined,impact:message,
      impactQuote:'信使从码头走来',impactSource:'reply',reason:'private rationale not for narrator'});
    const ask=async()=>{
      host.addUser('我问起信使的飞行能力。');
      model.draft('守卫指向码头。');
      expect(await engine.runOperation('normal')).toBe(true);
      return model.calls.filter(x=>x.task==='draft').at(-1)?.input.engineContext;
    };
    const note=await ask();
    expect(note).toContain(message);
    expect(note).not.toContain('private rationale');
    await engine.saveAlignmentMark({kind:'aside',playId},view().data,true);
    expect(await ask()).not.toContain(message);
  });
  it('previews without sending, applies grounded matches once, restores and undoes without touching progress',async()=>{
    const {engine,host,view,model,run,inputs,calls,c}=await setup();
    const state=structuredClone(c),initial=model.calls.length,task=view().task();
    expect(task.plan()).toMatchObject({total:1,groups:1,maximum:2,pending:0});
    expect(calls).toEqual([]);
    expect(c).toEqual(state);
    const r=await run(task);
    expect(r).toMatchObject({saved:1,failed:0,uncertain:0});
    expect(inputs[0]).toContain('河边等候');
    expect(inputs[0]).not.toContain('想法不可见');
    expect(c).toEqual({...state,alignmentReview:c.alignmentReview});
    expect(c.alignmentReview?.rows[0].kind).toBe('match');
    expect(JSON.stringify(c.alignmentReview)).not.toContain('河边等候');
    host.reload();
    await engine.onChatLoaded();
    const after=view();
    expect(after.aligned.links[0]).toMatchObject({ai:true,kind:'match',original:{id:'ref:x'}});
    expect(after.aligned.links[0].reason).toContain('海上的信使');
    expect(after.task().plan()).toMatchObject({total:0,saved:1});
    await expect(run(after.task())).rejects.toThrow();
    await after.task().undo();
    expect(engine.campaign()?.alignmentReview).toBeUndefined();
    expect(calls).toEqual(['first']);
    expect(model.calls).toHaveLength(initial);
  });

  it('never lets AI replace manual annotations and keeps them on AI undo',async()=>{
    const {engine,view,playId,run,c}=await setup();
    await run();
    await engine.saveAlignmentMark({kind:'aside',playId},view().data,true);
    expect(view().aligned.links[0]).toMatchObject({kind:'aside',manual:true});
    expect(view().task().plan().total).toBe(0);
    await view().task().undo();
    expect(c.alignmentMarks?.length).toBe(1);
    expect(view().aligned.links[0]).toMatchObject({kind:'aside',manual:true});
  });

  it.each([['diverged','diverged','diverged'],['diverged','match','unknown'],['uncertain','aside','aside'],['uncertain','uncertain','unknown']])(
    'resolves %s / %s to %s with one independent check',async(first,second,end)=>{
      const {view,outcomes,calls,run}=await setup();
      outcomes.push(first,second);
      const result=await run();
      expect(calls).toEqual(['first','check']);
      expect(result.failed).toBe(0);
      const {links,columns}=view().aligned;
      expect(links[0]).toMatchObject({ai:true,kind:end});
      expect(filterColumns(columns,'','unclear').length).toBe(end==='unknown'?1:0);
      expect(view().task().plan().total).toBe(0);
    });
  it('keeps first-pass evidence on a lost second reply, never resends the first call',async()=>{
    const {engine,host,view,run,calls,outcomes}=await setup();
    outcomes.push('diverged','error','diverged');
    expect((await run()).failed).toBe(1);
    host.reload();
    await engine.onChatLoaded();
    expect(view().task().plan()).toMatchObject({pending:1,total:1,maximum:1});
    expect((await run()).saved).toBe(1);
    expect(calls).toEqual(['first','check','check']);
  });
  it('stops on malformed output and does not repeat requests on reopen',async()=>{
    const {view,run,calls,outcomes}=await setup();
    outcomes.push('bad');
    expect((await run()).failed).toBe(1);
    expect(view().task().plan()).toMatchObject({pending:1,total:1});
    expect(calls).toEqual(['first']);
  });
  it('isolates an unverifiable second opinion without paying to send it again',async()=>{
    const {view,run,calls,outcomes,c}=await setup();
    outcomes.push('diverged','bad-quote');
    expect(await run()).toMatchObject({saved:0,failed:0,uncertain:1});
    expect(c.alignmentReview!.rows[0].reason).toContain('独立复核未通过校验。无法核实本局引文');
    expect(view().task().plan()).toMatchObject({total:0,maximum:0,pending:0});
    expect(calls).toEqual(['first','check']);
  });
  it('lets the user close a lost receipt without redispatching the saved first pass',async()=>{
    const {view,run,calls,outcomes,c}=await setup();
    outcomes.push('diverged','error');
    expect((await run()).failed).toBe(1);
    await view().task().deferPending!();
    expect(c.alignmentReview!.rows[0].kind).toBe('uncertain');
    expect(view().task().plan()).toMatchObject({total:0,maximum:0,pending:0});
    expect(calls).toEqual(['first','check']);
  });
  it('requires verified reservation and preserves it on a failed commit',async()=>{
    const {view,host,run,calls,set}=await setup();
    host.failNextSaves=1;
    expect((await run()).failed).toBe(1);
    expect(calls).toEqual([]);
    set(async()=>{host.failNextSaves=1});
    expect((await run()).failed).toBe(1);
    expect(view().task().plan().pending).toBe(1);
    expect(view().marks).toHaveLength(0);
  });
  it('blocks a double start, rejects a stale reply after an edit and cannot send from the old preview',async()=>{
    const {view,host,run,calls,c,set}=await setup();
    const a=view().task(),b=view().task();
    set(async()=>{host.edit(host.chat.length-1,'改写的消息');});
    const job=run(a);
    await expect(run(b)).rejects.toThrow();
    expect((await job).failed).toBe(1);
    expect(c.alignmentReview?.rows.length).toBe(0);
    expect(calls).toEqual(['first']);
    await expect(run(b)).rejects.toThrow();
  });
  it('stops before any dispatch on cancellation or chat change',async()=>{
    const {view,host,run,calls}=await setup();
    const abort=new AbortController(),task=view().task();
    abort.abort();
    await expect(run(task,abort.signal)).rejects.toThrow();
    host.chatIdValue='new';
    await expect(run(task)).rejects.toThrow();
    expect(calls).toEqual([]);
  });
  it('hides stale original or source outcomes on swipe and restores the selected one',async()=>{
    const {view,host,engine,model,run,c}=await setup();
    await run();
    model.draft('渡船没有来。');
    expect(await engine.runOperation('swipe')).toBe(true);
    expect(view().marks).toEqual([]);
    host.selectSwipe(host.chat.length-1,0);
    engine.sourceChanged('swipe');
    await engine.reconcile('swipe',{allowModel:false});
    expect(view().marks).toHaveLength(1);
    c.originalLine![0].summary='全新结果';
    expect(view().marks).toHaveLength(0);
  });
});
