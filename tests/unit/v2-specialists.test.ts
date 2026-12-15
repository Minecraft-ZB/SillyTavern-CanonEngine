import {it,expect,describe,vi} from 'vitest';
import {assetContext,assetState,type WorldIndex} from '../../src/core';
import {consult} from '../../src/hosts/sillytavern/workshop-ai';
import {parallel,planLanes,requestFor,shortlist,type Run,type Lane,type Row} from '../../src/hosts/sillytavern/live-recall';

const job=():Run=>({mode:'probe',phase:'',lanes:[],elapsed:0,overlap:0,note:'',revision:1});
const row=(id:string):Row=>({id,title:'事件'+id,detail:'详情'+id,seq:1,age:1,score:1,cue:'直接'});
const lanes:Lane[]=['a','b','c','d','e'].map(id=>({role:'world',rows:[row(id)]}));
const response=(content='{"ids":[1],"parents":[1]}')=>({choices:[{message:{content}}],usage:{prompt_tokens:48,completion_tokens:12}});
function graph(){
  const event=(id:string,causes:string[],mode='public',title='本局'+id)=>({
    occurrenceId:id,title,account:'原文'+id,seq:1,time:{lo:1,hi:3},visibility:{mode,knower_ids:mode==='public'?[]:['p']},
    actors:['p'],locations:[],affected:[],refPhrases:[],origin:'gm',causes});
  const rows=[event('a',['a','b','f','f','secret','private','future','canon','foreign']),event('b',['a','f']),
    event('f',['a','g']),event('g',[]),event('secret',[],'secret'),event('private',[],'restricted'),
    {...event('future',[]),time:{lo:99,hi:100}},{...event('canon',[]),origin:'canon'},event('foreign',[]),
    event('c',['g']),event('d',[]),event('e',[])];
  const occurrences=new Map(rows.map(e=>[e.occurrenceId,e]));
  const index={state:{clock:{lo:3},occurrences},entityName:()=> '小甲',entityKind:()=> 'person',scanEntities:()=>[{id:'p',phrase:'小甲'}]} as unknown as WorldIndex;
  const indexed=new Set([...occurrences.keys()].filter(k=>k!=='foreign'));
  return {index,indexed,read:vi.fn(async(_ids:string[])=>{}),occurrences};
}
describe('bounded specialist dispatch',()=>{
  it('sends at most two simultaneous requests and no more than four, in stable result order',async()=>{
    const run=job();let active=0,peak=0;
    const note=await parallel(run,lanes,'','id',new AbortController().signal,async()=>{
      active++;peak=Math.max(active,peak);
      await new Promise(ok=>setTimeout(ok,6));active--;return response('{"ids":[1]}');
    },undefined,{limit:4});
    expect(peak).toBe(2);expect(run.calls).toBe(4);expect(run.deferred).toHaveLength(1);
    expect(note).toMatch(/事件a.*\n.*事件b.*\n.*事件c.*\n.*事件d/);expect(note).not.toContain('事件e');
    expect(run.lanes.every(r=>r.input===48&&r.output===12)).toBe(true);
  });
  it('merges duplicate parent queries, skips cycles, private/future records and never reads grandparents',async()=>{
    const run=job(),lookup=graph();
    const note=await parallel(run,lanes,'','id',new AbortController().signal,async()=>response(),undefined,{lookup});
    expect(run.calls).toBe(2);
    expect(lookup.read).toHaveBeenCalledTimes(1);expect(lookup.read.mock.calls[0][0]).toEqual(['f']);
    expect(note).toContain('原文f');expect(note).not.toMatch(/原文g|private|secret|future|canon|foreign/);
    expect(run.follow).toContain('停止');
  });
  it('bounds roots, breadth and work, including a very wide or cyclic graph',async()=>{
    const lookup=graph(),run=job();
    const a=lookup.occurrences.get('a')!;
    a.causes=[];
    for(let i=0;i<3000;i++){
      const id='p'+i;lookup.indexed.add(id);a.causes.push(id);
      lookup.occurrences.set(id,{...a,occurrenceId:id,causes:['a']});
    }
    await parallel(run,lanes,'','id',new AbortController().signal,async()=>response(),undefined,{lookup,limit:4});
    expect(run.parents).toHaveLength(6);expect(lookup.read).toHaveBeenCalledTimes(1);
    expect(run.follow).toContain('根事件 3');expect(run.follow).toContain('上限');
  });
  it('rejects invented, unchecked and out-of-range tool references without retry',async()=>{
    for(const raw of ['{"ids":[1],"parents":[2]}','{"ids":[],"parents":[1]}','{"ids":[1],"parents":["a"]}','{"ids":[1],"parents":[1,1,1]}']){
      const lookup=graph(),run=job();
      await parallel(run,lanes.slice(0,1),'','id',new AbortController().signal,async()=>response(raw),undefined,{lookup});
      expect(run.calls).toBe(1);expect(run.lanes[0].error).toContain('越界');expect(run.note).toBe('');expect(lookup.read).not.toHaveBeenCalled();
    }
  });
  it('keeps personality memory limited to titles, with no parent or free-form query capability',async()=>{
    const lookup=graph(),run=job(),privateLane:Lane={role:'memory',actor:'小甲',rows:[{...row('a'),detail:''}]};
    const payload=requestFor(privateLane,'幕后秘密','id',true);
    expect(JSON.stringify(payload.messages)).not.toMatch(/幕后秘密|parents/);
    await parallel(run,[privateLane],'','id',new AbortController().signal,async()=>response(),undefined,{lookup});
    expect(run.lanes[0].error).toContain('越界');expect(lookup.read).not.toHaveBeenCalled();
  });
  it('stops queued jobs on rate limit and counts requests already sent',async()=>{
    const run=job(),lookup=graph();
    await parallel(run,lanes,'','id',new AbortController().signal,async()=>{throw Error('HTTP 429');},undefined,{limit:4,lookup});
    expect(run.calls).toBe(2);expect(run.lanes[2].skipped).toContain('未发送');
    expect(lookup.read).not.toHaveBeenCalled();
  });
  it('ignores late replies, including transports which do not respect cancellation',async()=>{
    const run=job(),ac=new AbortController(),lookup=graph();
    const send=vi.fn(()=>new Promise<ReturnType<typeof response>>(()=>{}));
    const p=parallel(run,lanes,'','id',ac.signal,send,undefined,{limit:4,lookup});
    ac.abort();await expect(p).rejects.toBeTruthy();
    expect(send).toHaveBeenCalledTimes(2);expect(lookup.read).not.toHaveBeenCalled();expect(run.note).toBe('');
  });
  it('discards a scope change during a read and will not send a second database query',async()=>{
    const run=job(),lookup=graph();let same=true;
    lookup.read.mockImplementation(async()=>{same=false;});
    await expect(parallel(run,lanes,'','id',new AbortController().signal,async()=>response(),undefined,{lookup,valid:()=>same})).rejects.toThrow('stale');
    expect(lookup.read).toHaveBeenCalledTimes(1);expect(run.note).toBe('');
  });
  it('routes topical public material once and excludes private facts',()=>{
    const {index,occurrences}=graph();
    for(const [key,topic] of [['a','承诺'],['b','关系'],['c','商场'],['d','礼物'],['private','礼物'],['secret','承诺']]){
      occurrences.get(key)!.title='小甲的'+topic;
    }
    const planned=planLanes(index,'小甲的承诺和关系，去商场买礼物',[]);
    expect(planned.map(r=>r.role)).toEqual(expect.arrayContaining(['relation','assets','scene','promise']));
    const ids=planned.filter(l=>!l.actor).flatMap(l=>l.rows.map(r=>r.id));
    expect(ids).not.toContain('private');expect(ids).not.toContain('secret');expect(new Set(ids).size).toBe(ids.length);
    expect(shortlist(planned,2).chosen.length).toBe(2);
  });
  it('stops repeated workshop reads even if ordered differently and still caps novel requests',async()=>{
    let n=0;
    await expect(consult(new Map(),'问',[],[],async()=>{n++;return JSON.stringify({search:[{q:n%2?'甲 乙':'乙  甲'}]});},()=>{})).rejects.toThrow(/重复/);
    expect(n).toBe(2);n=0;
    await expect(consult(new Map(),'问',[],[],async()=>JSON.stringify({search:[{q:String(n++)}]}),()=>{})).rejects.toThrow(/上限/);
    expect(n).toBe(6);
  });
  it('accounts for all 60 volumes and can return every line even past the previous cut',()=>{
    const anchor={messageId:'m',variantId:'v',contentHash:'h',role:'gm'};
    const c={manifest:[anchor],assetJournal:Array.from({length:3},(_,b)=>({anchor,at:0,id:'b'+b,
      ops:Array.from({length:20},(_,i)=>({op:'register',kind:'item',owner:'p',name:'旅行手记第'+(b*20+i+1)+'册'}))}))};
    expect(assetState(c).items).toHaveLength(60);
    const compact=assetContext(c,'盘点一下我随身带的旅行手记，一共多少册？','p',[],()=> '玩家');
    expect(compact).toContain('合计 60');expect(compact).toContain('第60册');expect(compact.length).toBeLessThan(300);
    for(const [j,b] of c.assetJournal.entries())for(const [i,op] of b.ops.entries())Object.assign(op,{condition:'单独核对品相'+j+'-'+i});
    const all=assetContext(c,'逐件列出旅行手记','p',[],()=> '玩家');
    expect(all.match(/旅行手记第\d+册/g)).toHaveLength(60);
    expect(all.length).toBeGreaterThan(1400);
    expect(all).toContain('第60册');
  });
});
