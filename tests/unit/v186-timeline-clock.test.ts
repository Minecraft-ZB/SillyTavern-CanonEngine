import {describe,expect,it} from 'vitest';
import {applyRecord} from '../../src/core/domain/reducer';
import {pointTime} from '../../src/core/domain/time';
import type {LedgerRecord,Occurrence} from '../../src/core/domain/types';
import {timelineData} from '../../src/core/ui/timeline';
import {orderedEvents} from '../../src/core/ui/worldline';
import {buildOverview} from '../../src/core/ui/overview-model';
import {chatOnlyWorld} from '../../src/hosts/sillytavern/world-draft';
import {makeEngine,tick} from './fake';

type Row=[floor:number,estimate:number,clock?:string,kind?:'memory'|'undated'|'stale'];
const at=(minute:number)=>tick(0,18,minute);

async function setup(...rows:Row[]){
  const {host,model,engine}=makeEngine();
  host.chat[0].role='system';
  await engine.bind(chatOnlyWorld(),{mode:'new',startTick:tick(0,22),originDate:{y:2020,m:1,d:1}});
  await engine.reconcile('test',{allowModel:false});
  const c=engine.campaign()!,replay=engine.current!.replay;
  c.manifest=Array.from({length:1+Math.max(...rows.map(r=>r[0]))},(_,i)=>({
    messageId:'m'+i,variantId:'v'+i,contentHash:'h'+i,role:'gm',
  }));
  const dates=new Map(rows.map(([floor,,clock])=>[floor,clock&&'2020-01-01 '+clock]));
  engine.host.cardDate=floor=>floor==null?undefined:dates.get(floor);
  for(const [index,estimate,,kind] of rows){
    const id='beat'+index,recordId='r'+index,time=pointTime(estimate);
    const {messageId,contentHash,variantId}=c.manifest[index];
    const o:Occurrence={occurrenceId:id,title:id,account:'提到 22:50 不代表已到这个时间',origin:'gm',
      actors:[],affected:[],locations:[],time,outcome:[],causes:[],refPhrases:[],visibility:{mode:'public',knower_ids:[]}};
    if(kind==='undated')o.undated=true;
    const record:LedgerRecord={recordId,commitId:id,branchId:c.branchId,sequence:index,kind:'world_event',
      storyTime:time,sourceRefs:[{messageId,contentHash,variantId:kind==='stale'?'old':variantId,spans:[]}],
      factsSetOrUnset:[],eventOccurrenceIds:[id],occurrences:[o],visibility:o.visibility,summary:id,evidenceKind:'direct'};
    c.ledgerRecords.push(record);
    applyRecord(replay.state,record);
    if(kind==='memory')replay.applied.push({index,key:id,interp:{
      key:id,messageId,variantId,contentHash,role:'gm',commitId:id,createdAt:0,origin:'extraction',records:[record],
      intents:[],stateClaims:[],playerActions:[],dependsOn:[],sceneEnd:time,flashback:true,sceneEntities:[],offscreenBasis:[],warnings:[],
    }});
  }
  const view=()=>timelineData(engine).current!;
  const nodes=()=>orderedEvents(view()).nodes.filter(n=>n.lane==='RUNTIME');
  return {c,host,model,engine,nodes,view};
}

describe('时间图表只在不破坏原有时间顺序时显示原卡时钟',()=>{
  it('reverts a sparse override that would put floor 50 after 81 without touching the save or the current clock',async()=>{
    const {c,host,model,engine,nodes,view}=await setup([50,at(15),'19:15'],[81,at(40)],[86,at(105),'20:05']);
    const saved=structuredClone(c),writes=host.saves,now=engine.storyNow(),requests=model.calls.length;
    const list=nodes();
    expect(list.map(n=>n.id)).toEqual(['beat50','beat81','beat86']);
    expect(list.map(n=>n.tick)).toEqual([at(15),at(40),at(125)]);
    expect(list[0].when).toContain('18:15');
    expect(list[0].detail?.join(' ')).toMatch(/原卡回合时刻.*19:15.*倒序.*编年史估计.*18:15/);
    expect(list[1].detail?.join(' ')).toContain('编年史估计');
    expect(list[2].detail?.join(' ')).toMatch(/原卡回合时刻.*编年史估计.*19:45/);
    expect(buildOverview(null,view(),'current').lanes[0].nodes.map(n=>n.id)).toEqual(['play:beat50','play:beat81','play:beat86']);
    expect(view().nowTick).toBe(now);
    expect(c).toEqual(saved);
    expect(host.saves).toBe(writes);
    expect(model.calls).toHaveLength(requests);
  });
  it('propagates a fallback through a block in either direction and keeps a consistent shift',async()=>{
    const late=await setup([1,at(10),'19:10'],[2,at(20),'19:20'],[3,at(30)]);
    const early=await setup([1,at(10)],[2,at(20),'17:30'],[3,at(30),'17:40']);
    for(const x of [late,early])expect(x.nodes().map(n=>n.tick)).toEqual([at(10),at(20),at(30)]);
    const good=await setup([1,at(10),'19:10'],[2,at(20),'19:20'],[3,at(30),'19:25']);
    expect(good.nodes().map(n=>n.tick)).toEqual([at(70),at(80),at(85)]);
  });
  it('keeps flashbacks at the recalled time and ignores undated, stale and out-of-range clocks',async()=>{
    const x=await setup([1,at(40),'18:45'],[2,at(10),'18:30','memory'],[3,at(50),'18:55','undated'],
      [4,at(60),'19:10','stale'],[5,at(80),'23:30']);
    expect(x.nodes().map(n=>[n.id,n.tick])).toEqual([
      ['beat2',at(10)],['beat1',at(45)],['beat3',at(50)],['beat4',at(60)],['beat5',at(80)],
    ]);
    expect(x.nodes()[2].when).toMatch(/之前某时|some time before/);
  });
  it('leaves unbound legacy calendars and cards without clocks alone',async()=>{
    const x=await setup([2,at(10),'18:25'],[3,at(40)]);
    delete x.engine.host.cardDate;
    expect(x.nodes().map(n=>n.tick)).toEqual([at(10),at(40)]);
    expect(x.nodes().flatMap(n=>n.detail).join(' ')).not.toMatch(/原卡回合时刻|编年史估计/);
    x.c.binding.originDate=null;
    x.engine.host.cardDate=()=>'2020-01-01 18:25';
    expect(x.nodes().map(n=>n.tick)).toEqual([at(10),at(40)]);
  });
});
