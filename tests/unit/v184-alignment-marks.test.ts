import { describe, expect, it } from 'vitest';
import { buildOverview } from '../../src/core/ui/overview-model';
import { timelineData } from '../../src/core/ui/timeline';
import { makeEngine, occ, tick } from './fake';
import { demoRaw } from './helpers';

async function setup(){
  const {engine,host,model}=makeEngine();
  host.chat[0].role='system';
  await engine.bind(JSON.stringify(demoRaw()),{startTick:tick(0,9),mode:'new'});
  await engine.reconcile('ready',{allowModel:false});
  const c=engine.campaign()!;
  await engine.setOriginalLine([{id:'x',title:'来信',summary:'海上的信使',source:'书',tick:20,timeNote:'推定'}],c);
  const quote='信使从码头走来。';
  model.on('evaluate',i=>i.candidate===quote,{occurrences:[occ('o1','来访',quote)]});
  host.addUser('我在河边等候。');
  model.draft(quote);
  expect(await engine.runOperation('normal')).toBe(true);
  function view(){
    const {pack,current}=timelineData(engine);
    const data=buildOverview(pack,current,'compare');
    return {data,marks:engine.alignmentMarks(data)};
  }
  const {data}=view();
  const playId=data.lanes.flatMap(l=>l.nodes).find(n=>n.title==='来访')!.id;
  const mark={playId,kind:'match' as const,originalId:'ref:x'};
  return {engine,host,model,view,mark,c};
}

describe('手动剧情对照只用于本局显示',()=>{
  it('persists and clears after two full reloads without changing the ledger or generating text',async()=>{
    const {engine,host,model,view,mark,c}=await setup();
    const before=structuredClone(c), saves=host.saves, calls=model.calls.length;
    const {data}=view();
    await expect(engine.saveAlignmentMark(mark,data,false)).rejects.toThrow('确认');
    expect(host.saves).toBe(saves);
    expect(c).toStrictEqual(before);
    await engine.saveAlignmentMark(mark,data,true);
    expect(host.saves).toBe(saves+1);
    expect(JSON.stringify(c.alignmentMarks)).not.toMatch(/来信|海上的信使|码头/);
    expect(c).toStrictEqual({...before,alignmentMarks:c.alignmentMarks,alignmentVersion:1});
    for(let i=0;i<2;i++){
      host.reload();
      await engine.onChatLoaded();
      expect(view().marks).toEqual([mark]);
    }
    await engine.saveAlignmentMark({playId:mark.playId,kind:'clear'},view().data,true);
    host.reload();
    await engine.onChatLoaded();
    expect(view().marks).toEqual([]);
    expect(host.persisted.campaign?.alignmentMarks).toBeUndefined();
    expect(model.calls).toHaveLength(calls);
  });

  it('binds a single active choice to the selected reply and original content',async()=>{
    const {engine,host,model,view,mark,c}=await setup();
    await engine.saveAlignmentMark(mark,view().data,true);
    model.draft('渡船没有来。');
    expect(await engine.runOperation('swipe')).toBe(true);
    expect(view().marks).toEqual([]);
    host.selectSwipe(host.chat.length-1,0);
    engine.sourceChanged('swipe');
    await engine.reconcile('swipe',{allowModel:false});
    expect(view().marks).toEqual([mark]);
    c.originalLine![0].summary='内容已经改变';
    expect(view().marks).toEqual([]);
    const data=view().data;
    const originalId=data.lanes.flatMap(l=>l.nodes).find(n=>n.id.startsWith('pack:'))!.id;
    const diverged={...mark,originalId,kind:'diverged' as const};
    await engine.saveAlignmentMark(diverged,data,true);
    expect(view().marks).toEqual([diverged]);
    const aside={playId:mark.playId,kind:'aside' as const};
    await engine.saveAlignmentMark(aside,view().data,true);
    expect(view().marks).toEqual([aside]);
    c.branchId='other';
    expect(view().marks).toEqual([]);
  });

  it('hides an edited source immediately, keeps the link after unrelated turns, and never sends the annotation',async()=>{
    const {engine,host,view,mark,model,c}=await setup();
    await engine.saveAlignmentMark(mark,view().data,true);
    const last=host.chat.length-1, text=host.chat[last].text;
    host.edit(last,'改写后的正文');
    expect(view().marks).toEqual([]);
    host.edit(last,text);
    host.addUser('我去买面包。');
    model.draft('面包刚出炉。');
    const start=model.calls.length;
    expect(await engine.runOperation('normal')).toBe(true);
    expect(view().marks).toEqual([mark]);
    const requests=JSON.stringify(model.calls.slice(start));
    expect(requests).not.toContain(c.alignmentMarks![0].playStamp);
    expect(requests).not.toContain('alignmentMarks');
  });

  it('discards inherited corrections on a native copy without deleting the source mark',async()=>{
    const {engine,host,view,mark,c}=await setup();
    await engine.saveAlignmentMark(mark,view().data,true);
    const copy=structuredClone(c);
    host.setCampaign(copy);
    host.chatIdValue='other-chat';
    host.integrityValue='other-token';
    await engine.onChatLoaded();
    expect(copy.branchId).not.toBe(c.branchId);
    expect(copy.alignmentMarks).toBeUndefined();
    expect(view().marks).toEqual([]);
    expect(c.alignmentMarks).toHaveLength(1);
  });

  it('rejects fabricated endpoints, stale forms and concurrent saves',async()=>{
    const {engine,host,view,mark}=await setup();
    const {data}=view(), old=view().data, saves=host.saves;
    await expect(engine.saveAlignmentMark(mark,structuredClone(data),true)).rejects.toThrow();
    for(const invalid of [{...mark,originalId:'ref:missing'},{...mark,playId:'play:x'},
      {...mark,originalId:mark.playId},{...mark,kind:'aside' as const},{...mark,kind:'diverged' as const,originalId:undefined}]){
      await expect(engine.saveAlignmentMark(invalid,data,true)).rejects.toThrow();
    }
    const tampered=view().data;
    tampered.lanes[0].nodes[0].title='新标题';
    await expect(engine.saveAlignmentMark(mark,tampered,true)).rejects.toThrow();
    host.writer=false;
    await expect(engine.saveAlignmentMark(mark,data,true)).rejects.toThrow('只读');
    host.writer=true;
    const results=await Promise.allSettled([engine.saveAlignmentMark(mark,data,true),
      engine.saveAlignmentMark({playId:mark.playId,kind:'aside'},old,true)]);
    expect(results.map(r=>r.status)).toEqual(['fulfilled','rejected']);
    expect(host.saves).toBe(saves+1);
    expect(view().marks).toEqual([mark]);
  });

  it('rolls back failed writes without losing earlier annotations or overwriting newer metadata',async()=>{
    const {engine,host,view,mark,c}=await setup();
    const before=structuredClone(c);
    host.failNextSaves=1;
    await expect(engine.saveAlignmentMark(mark,view().data,true)).rejects.toThrow('simulated');
    expect(c).toStrictEqual(before);
    await engine.saveAlignmentMark(mark,view().data,true);
    const previous=c.alignmentMarks;
    host.failNextSaves=1;
    await expect(engine.saveAlignmentMark({playId:mark.playId,kind:'clear'},view().data,true)).rejects.toThrow('simulated');
    expect(c.alignmentMarks).toBe(previous);
    expect(view().marks).toEqual([mark]);
    host.saveDelay=async()=>{c.alignmentVersion=20;c.alignmentMarks=previous;};
    host.failNextSaves=1;
    await expect(engine.saveAlignmentMark({playId:mark.playId,kind:'clear'},view().data,true)).rejects.toThrow('simulated');
    expect(c.alignmentVersion).toBe(20);
    expect(c.alignmentMarks).toBe(previous);
  });

  it.each(['chat','branch','reply','source','version','content','pending'])('rejects a changed %s inside the mutex',async kind=>{
    const {engine,host,view,mark,c}=await setup();
    const {data}=view(), saves=host.saves;
    const saving=engine.saveAlignmentMark(mark,data,true);
    if(kind==='chat')host.chatIdValue='other';
    if(kind==='branch')c.branchId='new';
    if(kind==='reply')host.edit(host.chat.length-1,'另一句');
    if(kind==='source')engine.sourceChanged('edit');
    if(kind==='version')host.integrityValue='new';
    if(kind==='content')c.originalLine![0].summary='重写';
    if(kind==='pending')c.recoveryState.status='unsaved';
    await expect(saving).rejects.toThrow();
    expect(host.saves).toBe(saves);
  });
});
