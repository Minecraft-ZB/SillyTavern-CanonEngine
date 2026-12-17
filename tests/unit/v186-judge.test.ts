import {describe,expect,it} from 'vitest';
import {checkBatch,needsCheck,planReview,readReview,settle} from '../../src/core/ui/alignment-judge';
import {candidateIndex,rankConflict} from '../../src/core/ui/alignment-candidates';
import type {ReviewBatch,StoryCase,StoryContext} from '../../src/core/ui/alignment-review';
import type {OverviewNode} from '../../src/core/ui/overview-model';

function scene(rank:number):OverviewNode{
  return {id:'ref:internal-'+rank,rank,phase:'done',title:'原作',summary:'船队驶过浅滩。',caption:''};
}
function event(index:number):StoryCase{
  return {link:{index,kind:'unknown',reason:'',play:{id:'play:internal-'+index,title:'本局',summary:'船队安全通过。',caption:''}},
    excerpt:'回复 #2「小舟接手舵轮，领船穿过浅滩。」',intent:'小舟打算包下整条船。',
    followup:'回复 #4「小舟成为领航员。」\n经历 #6「此后一直由小舟领队。」',hints:['核实谁掌舵']};
}
function story(n=2):StoryContext{
  return {original:Array.from({length:n},(_,i)=>scene(i+1)),played:[event(1)],causes:[],
    sources:new Map([['ref:internal-1','老船长独自掌舵。\n船队渡过浅滩。'],['ref:internal-2','下一站卸货补给。']])};
}
const plan=(c:StoryContext)=>planReview(c,c.played.map(p=>p.link.play.id));
const payload=(b:ReviewBatch)=>JSON.parse(b.messages[1].content);
const partial={play:1,kind:'partial',ref:1,playQuote:'小舟接手舵轮',originalQuote:'老船长独自掌舵',
  reason:'同样过浅滩，领航任务由船长交给小舟',impact:'小舟成为领航员，接替船长带队',impactQuote:'小舟成为领航员'};
const answer=(b:ReviewBatch,...results:unknown[])=>readReview(b,JSON.stringify({results}));

describe('局部改写和持续影响',()=>{
  it('reports per-event problems even when the rest of the same reply passes',()=>{
    const c=story();c.played.push(event(2),event(3),event(4),event(5));
    const [b]=plan(c),issues=new Map<string,string>();
    expect(payload(b).requiredPlayIds).toEqual([1,2,3,4,5]);
    const rows=readReview(b,JSON.stringify({results:[partial,{...partial,play:2,originalQuote:'虚构的引用'},
      {...partial,play:3,ref:99},{...partial,play:4},{...partial,play:4}]}),issues);
    expect(rows.map(x=>x.playId)).toEqual([b.ids[0]]);
    expect(issues.get(b.ids[1])).toContain('原作引文');
    expect(issues.get(b.ids[2])).toContain('原作编号');
    expect(issues.get(b.ids[3])).toContain('多个判断');
    expect(issues.get(b.ids[4])).toContain('遗漏');
    expect([...issues.values()].join('')).not.toContain('虚构');
    expect(settle(rows[0],{...rows[0],kind:'match'}).reason).toContain('首轮为「局部改写」，复核为「已对应」');
    expect(settle(rows[0],{...rows[0],originalId:'ref:other'}).reason).toContain('不同的原作事件');
  });
  it('recognises unwrapped singleton answers without inventing any missing evidence or numbers',()=>{
    const [b]=plan(story());
    for(const raw of [partial,[partial],{result:partial},{results:partial}]){
      expect(readReview(b,JSON.stringify(raw))).toEqual(answer(b,partial));
    }
    for(const invalid of [{play:undefined},{play:7},{ref:11},{playQuote:'未出现过的原句'}])
      expect(readReview(b,JSON.stringify({...partial,...invalid}))).toEqual([]);
    const c=story();
    c.played.push(event(2));
    expect(readReview(plan(c)[0],JSON.stringify(partial))).toEqual([]);
  });
  it('requires two independent judgements and derives all three sources locally',()=>{
    const c=story(),[b]=plan(c);
    expect(payload(b).events[0].hints).toEqual(['核实谁掌舵']);
    const [first]=answer(b,{...partial,originalSource:'summary',playSource:'summary',impactSource:'reply'});
    expect(first).toMatchObject({kind:'partial',originalId:c.original[0].id,playSource:'reply',originalSource:'source',
      impact:partial.impact,impactQuote:partial.impactQuote,impactSource:'followup'});
    expect(needsCheck(first)).toBe(true);
    const second=checkBatch(c,b,[first]);
    expect(second.ids).toEqual(b.ids);
    expect(second.messages[1].content).not.toContain(partial.reason);
    expect(second.messages[1].content).not.toContain(partial.impact);
    expect(settle(first,answer(second,partial)[0])).toEqual(first);
    for(const conflict of [{kind:'match'},{kind:'diverged'},{originalId:c.original[1].id}] as const)
      expect(settle(first,{...first,...conflict}).kind).toBe('uncertain');
    expect(settle(first).kind).toBe('uncertain');
  });
  it('rejects borrowed quotes, plans and ungrounded or hypothetical effects',()=>{
    const c=story();
    c.played.push({...event(2),followup:'经历 #10「水手接收了航海证书。」'});
    const [b]=plan(c);
    for(const invalid of [
      {ref:null},{originalQuote:'下一站卸货补给'},{originalQuote:''},{originalQuote:'独自掌舵。 船队渡过浅滩'},
      {playQuote:'回复 #2「小舟接手舵轮'},{playQuote:'小舟成为领航员'},{playQuote:'小舟打算包下整条船'},{playQuote:'核实谁掌舵'},
    ])expect(answer(b,{...partial,...invalid})).toEqual([]);
    for(const invalid of [
      {impact:''},{impact:'小舟可能改变接下来的航线'},{impact:'大副被任命为总管'},
      {impact:'小舟成为领航员{{指令}}'},{impact:'小舟成为领航员'+'甲'.repeat(115)},
      {impactQuote:'水手接收了航海证书'},{impactQuote:'小舟打算包下整条船'},
      {impactQuote:'小舟成为领航员。」 经历 #6「此后一直由小舟领队'},
    ])expect(answer(b,{...partial,...invalid})[0]).toMatchObject({kind:'uncertain'});
  });
  it('keeps an evidenced effect separate from the main verdict and leaves daily interludes unannotated',()=>{
    const c=story();
    c.played.push({...event(2),excerpt:'回复 #8「大伙吃了一顿饭。」'}, {...event(3),excerpt:'回复 #9「船已搁浅，航行中止。」'});
    const [b]=plan(c),aside={...partial,kind:'aside',ref:null,originalQuote:'',reason:'停航时经历的额外事件'};
    const [extra,daily]=answer(b,aside,{...aside,play:2,playQuote:'大伙吃了一顿饭',impact:'吃饭没有后续影响',impactQuote:'',
      reason:'没有改变主线，停航后大伙吃饭'});
    expect(extra).toMatchObject({kind:'aside',impactSource:'followup',impact:partial.impact});
    expect(daily.kind).toBe('aside');
    expect(daily.impact).toBeUndefined();
    const [main]=answer(b,{...partial,kind:'match',playQuote:'船队安全通过',originalQuote:'船队驶过浅滩',
      reason:'如期过浅滩，另有领航员任命的插曲',impactQuote:'此后一直由小舟领队'});
    expect(main).toMatchObject({kind:'match',playSource:'summary',impact:partial.impact});
    expect(main.originalSource).toBeUndefined();
    expect(main.reason).toContain('插曲');
    const [changed]=answer(b,{...partial,play:3,kind:'diverged',playQuote:'船已搁浅，航行中止',originalQuote:'船队驶过浅滩',
      reason:'船搁浅，没能驶过浅滩',impact:'船已搁浅，航行中止',impactQuote:''});
    expect(changed).toMatchObject({kind:'diverged',impactSource:'reply',impactQuote:'船已搁浅，航行中止'});
  });
});

describe('候选、顺位与输入范围',()=>{
  it('permits one-scene interleaving while checking both extrema across all anchors',()=>{
    const c=story(5);
    c.played.push(event(2));
    const match={play:1,kind:'match',ref:2,playQuote:'船队安全通过',originalQuote:'船队驶过浅滩',reason:'同一场过浅滩'};
    expect(answer(plan(c)[0],match,{...match,play:2,ref:1}).map(v=>v.kind)).toEqual(['match','match']);
    expect(rankConflict(1,4,2,3)).toBe(false);
    expect(rankConflict(2,3,1,5)).toBe(true);
    const anchor=(i:number,rank:number):StoryCase=>{
      const row=event(i);
      row.link={...row.link,kind:i===1?'partial':'match',original:c.original[rank-1]};
      return row;
    };
    c.played=[anchor(1,4),anchor(2,3),event(3),anchor(4,4),anchor(5,3)];
    expect(candidateIndex(c).bounds(2)).toEqual({minRank:3,maxRank:4});
    const [batch]=plan(c);
    for(const ref of [2,3,4,5])
      expect(answer(batch,{...match,ref})[0].kind).toBe([3,4].includes(ref)?'match':'uncertain');
  });
  it('retrieves by source, reply, consequence and preferred ID without revealing future scenes or stable IDs',()=>{
    const c=story(120);
    c.original[119].phase='next';
    c.original[118].phase='pending';
    c.original.unshift({id:'pack:internal-bio',title:'小传',caption:'',summary:'雾中灯塔'});
    c.sources!.set('ref:internal-53','雾中灯塔');
    c.sources!.set('ref:internal-71','长明油灯');
    c.sources!.set('ref:internal-120','未来情报');
    c.sources!.set('ref:internal-119','未到场景');
    c.played[0].excerpt='回复 #7「雾中灯塔」';
    c.played[0].followup='经历 #8「长明油灯」';
    c.played[0].preferred=['ref:internal-120','ref:internal-119','ref:internal-39'];
    const [b]=plan(c);
    expect(b.references).toEqual(expect.arrayContaining(['ref:internal-39','ref:internal-53','ref:internal-71','pack:internal-bio']));
    expect(b.references?.at(-1)).toBe('pack:internal-bio');
    expect(b.messages[1].content).not.toMatch(/internal-|未来情报|未到场景/);
  });
  it('budgets serialized text without losing a target, adding a batch or dropping the end of a floor',()=>{
    const c=story(42),long='"长文"'.repeat(500);
    c.sources=new Map(c.original.map(n=>[n.id,long+'原文结尾']));
    c.played=Array.from({length:12},(_,i)=>({...event(i+1),
      excerpt:'回复 #2「'+long+'第一层结尾」\n回复 #3「'+long+'第二层结尾」',
      followup:'回复 #5「'+long+'后果一」\n经历 #7「'+long+'后果二」'}));
    const batches=plan(c),[b]=batches;
    expect(batches).toHaveLength(1);
    const second=checkBatch(c,b,b.ids.map(playId=>({playId,kind:'uncertain',reason:'需要查证'})));
    for(const [batch,budget,count] of [[b,32000,16],[second,50000,22]] as const){
      expect(batch.messages.reduce((n,m)=>n+m.content.length,0)).toBeLessThanOrEqual(budget);
      expect(batch.ids).toHaveLength(12);
      expect(batch.references!.length).toBeLessThanOrEqual(count);
      const {events,originals}=payload(batch);
      for(const row of events){
        expect(row.excerpt).toMatch(/第一层结尾」\n回复 #3「.*第二层结尾」/);
        expect(row.followup).toMatch(/后果一」\n经历 #7「.*后果二」/);
      }
      expect(originals[0].source).toContain('原文结尾');
      const source=originals[0].source,cut=source.indexOf('〔节选〕');
      expect(cut).toBeGreaterThan(8);
      expect(answer(batch,{...partial,originalQuote:source.slice(cut-8,cut+12)})).toEqual([]);
    }
  });
});
