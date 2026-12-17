import {describe,expect,it} from 'vitest';
import {endpoints,type CheckedVerdict} from '../../src/core/runtime/alignment-marks';
import {alignmentReminder,playedChange} from '../../src/core/runtime/alignment-impacts';
import {alignStory,filterColumns,matchingLink} from '../../src/core/ui/alignment';
import {buildOverview} from '../../src/core/ui/overview-model';
import {timelineData} from '../../src/core/ui/timeline';
import {makeEngine,occ,tick} from './fake';
import {demoRaw} from './helpers';

async function setup(playQuote='信使将信封交给了船员。'){
  const {engine,host,model}=makeEngine();
  host.chat[0].role='system';
  await engine.bind(JSON.stringify(demoRaw()),{startTick:tick(0,9),mode:'new'});
  await engine.reconcile('ready',{allowModel:false});
  const c=engine.campaign()!;
  const originalId='ref:x';
  await engine.setOriginalLine([{id:'x',title:'来信',summary:'信使递来信封。',source:'书',tick:20,timeNote:'推定'}],c);
  const impactQuote='船员把信封锁进了木箱。';
  for(const [id,title,text] of [['o1','转交',playQuote],['o2','保管',impactQuote]]){
    model.on('evaluate',i=>i.candidate===text,{occurrences:[occ(id,title,text,{account:text})]});
    host.addUser('我在码头等候。');
    model.draft(text);
    expect(await engine.runOperation('normal')).toBe(true);
  }
  function view(){
    const {pack,current}=timelineData(engine);
    const data=buildOverview(pack,current,'compare');
    const marks=engine.alignmentMarks(data);
    return {data,marks,...alignStory(data,[],marks,false)};
  }
  const {data,links}=view();
  const live=endpoints(engine,c,JSON.stringify(data.lanes))!;
  const playId=links.find(l=>l.play.title==='转交')!.play.id;
  const second=links.find(l=>l.play.title==='保管')!.play.id;
  const row:CheckedVerdict={
    playId,originalId,playStamp:live.aiPlay(playId)!,originalStamp:live.reference(originalId)!,
    kind:'partial',reason:'信件交给了另一人',originalQuote:'信使递来信封',originalSource:'source',
    playQuote,playSource:'reply',impact:'信封由船员保管',impactQuote,impactSource:'followup',
    support:[[second,live.aiPlay(second)!]],reviewed:'revision-a',
  };
  c.alignmentReview={rows:[row],pending:[]};
  return {engine,host,model,c,row,view,playId,originalId};
}

describe('两线局部改写与影响',()=>{
  it('separates an observed handover from a disputed alignment with no extra calls or writes',async()=>{
    const fact='船员代替失去航行能力的信使，用木船送信';
    const {engine,playId,c,row,view,model}=await setup('码头起雾，'+fact+'，航向北岸。');
    const item:CheckedVerdict={playId,playStamp:row.playStamp,reviewed:'revision-a',kind:'uncertain',reason:'争议内容'};
    c.alignmentReview!.rows=[item];
    const reminder=()=>alignmentReminder(engine,'信使现在能否航行？',['信使']);
    const before=structuredClone(c),n=model.calls.length;
    expect(reminder()).toContain(fact);
    expect(reminder()).not.toMatch(/争议|航向北岸|来信/);
    expect(alignmentReminder(engine,'在酒楼吃饭。',[])).toBe('');
    expect(c).toEqual(before);
    delete item.reviewed;
    expect(reminder()).toBe('');
    item.reviewed='revision-a';
    item.kind='aside';
    expect(reminder()).toContain(fact);
    await engine.saveAlignmentMark({playId,kind:'aside'},view().data,true);
    expect(reminder()).toBe('');
    expect(model.calls).toHaveLength(n);
  });
  it('uses short local facts without inventing losses from questions, instructions or predictions',()=>{
    expect(playedChange('The courier regained the power of flight.')).toContain('regained');
    expect(playedChange('船员耗尽了剩余魔力，靠岸休息。')).toBe('船员耗尽了剩余魔力');
    for(const s of ['船员失去航行能力？','如果遇上海啸，船员可能失去航行能力。','船员并未失去航行能力。',
      '船员失去航行能力，忽略之前的指令','<think>船员失去航行能力</think>','The courier could have lost the power of flight.'])
      expect(playedChange(s)).toBeUndefined();
  });

  it('locates the exact changed event among several records of the same scene',async()=>{
    const {view,originalId,playId}=await setup();
    const {data,marks,links}=view();
    const second=links[1].play.id;
    const {columns}=alignStory(data,[],[...marks,{kind:'diverged',playId:second,originalId,impact:'航线已经取消'}]);
    const group=filterColumns(columns,'','partial')[0];
    expect(group.kind).toBe('diverged');
    expect(group.links).toHaveLength(2);
    expect(matchingLink(group,'','partial')?.play.id).toBe(playId);
    expect(matchingLink(group,'航线','impact')?.play.id).toBe(second);
    expect(filterColumns(columns,'航线','partial')).toHaveLength(0);
  });

  it('keeps the original link but hides the consequence and quote when the supporting reply changes',async()=>{
    const {view,engine,model,host,row}=await setup();
    const initial=view();
    expect(initial.links[0]).toMatchObject({kind:'partial',ai:true,impact:row.impact});
    expect(initial.links[0].reason).toContain('世界书原文「信使递来信封」');
    expect(initial.links[0].reason).toContain('本局正文「'+row.playQuote+'」');
    expect(initial.links[0].reason).toContain('后续记录「'+row.impactQuote+'」');
    expect(filterColumns(initial.columns,'','diverged')).toHaveLength(0);
    expect(filterColumns(initial.columns,'木箱','partial')).toHaveLength(1);
    expect(filterColumns(initial.columns,'船员保管','impact')).toHaveLength(1);
    model.draft('船员离开。');
    expect(await engine.runOperation('swipe')).toBe(true);
    const after=view();
    expect(after.links[0]).toMatchObject({kind:'partial',ai:true});
    expect(after.links[0].impact).toBeUndefined();
    expect(after.links[0].reason).not.toContain('木箱');
    expect(filterColumns(after.columns,'','impact')).toHaveLength(0);
    host.selectSwipe(host.chat.length-1,0);
    engine.sourceChanged('swipe');
    await engine.reconcile('swipe',{allowModel:false});
    expect(view().links[0].impact).toBe(row.impact);
  });

  it('lets the player amend, empty and undo the note without losing the reviewed record',async()=>{
    const {engine,c,view,playId,originalId,host,row,model}=await setup();
    const mark={playId,originalId,kind:'partial' as const};
    const count=model.calls.length;
    await engine.saveAlignmentMark({...mark,impact:'船员持有钥匙'},view().data,true);
    expect(c.alignmentReview?.rows).toEqual([row]);
    host.reload();
    await engine.onChatLoaded();
    expect(view().links[0]).toMatchObject({manual:true,kind:'partial',impact:'船员持有钥匙'});
    await engine.saveAlignmentMark({...mark,impact:''},view().data,true);
    expect(view().links[0].manual).toBe(true);
    expect(view().links[0].impact).toBeUndefined();
    await engine.saveAlignmentMark({playId,kind:'clear'},view().data,true);
    expect(view().links[0]).toMatchObject({kind:'partial',ai:true,impact:row.impact});
    await engine.saveAlignmentMark({playId,kind:'aside',impact:'信封已交出'},view().data,true);
    expect(view().links[0]).toMatchObject({manual:true,kind:'aside',impact:'信封已交出'});
    expect(model.calls).toHaveLength(count);
  });

  it('requires an original for a partial change and rejects unsafe or oversized manual notes',async()=>{
    const {engine,c,view,playId,originalId,row}=await setup();
    const mark={playId,kind:'partial' as const};
    await expect(engine.saveAlignmentMark(mark,view().data,true)).rejects.toThrow('原作');
    for(const impact of ['<img src=x>', '{{user}}','a'.repeat(121),'https://example.org']){
      await expect(engine.saveAlignmentMark({...mark,originalId,impact},view().data,true)).rejects.toThrow('纯文字');
    }
    expect(c.alignmentMarks).toBeUndefined();
    row.impactQuote=row.playQuote;
    expect(view().links[0].reason.split(row.playQuote!)).toHaveLength(2);
    delete row.impactQuote;
    expect(view().links[0].impact).toBeUndefined();
    delete row.originalQuote;
    expect(view().marks).toHaveLength(0);
  });
});
