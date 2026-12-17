import { describe, expect, it } from 'vitest';
import type { AlignmentMark } from '../../src/core/runtime/alignment-marks';
import { projectedTracks } from '../../src/core/ui/comparison-projection';
import { comparisonLayout, compareLines, graphContent, type GNode, type GraphData } from '../../src/core/ui/graph';
import { type OverviewNode } from '../../src/core/ui/overview-model';
import { suggestAlignments } from '../../src/core/ui/alignment-suggest';

function fixture(){
  const scenes:OverviewNode[]=Array.from({length:514},(_,i)=>({
    id:'ref:'+i,rank:i+1,phase:i<9?'done':i===9?'next':'pending',caption:'第 '+(i+1)+' 幕',
    title:'原作场景'+i,summary:'原作摘要'+i,source:'港口档案'+i,
  }));
  Object.assign(scenes[0],{title:'鸢尾在风车码头转交铜牌',summary:'巡夜人在风车码头等候，鸢尾向他转交一枚铜牌。'});
  const fixed:GNode[]=Array.from({length:5},(_,i)=>({
    id:'day'+i,title:'日历'+i,lane:'FREE',tick:20*i,when:'D0',summary:'固定日程',
  }));
  const pack:GraphData={nodes:fixed,edges:[{from:'day0',to:'day1',kind:'enables'}],arcs:[],nowTick:400,
    order:{start:0,at:9,scenes:scenes.map(n=>({...n,source:n.source!}))},
    overview:{lanes:[
      {side:'pack',id:'order',title:'原作顺位',nodes:scenes},
      {side:'pack',id:'fixed',title:'固定日期',nodes:fixed.map(n=>({...n,caption:n.when,id:'ref:'+n.id}))},
      {side:'pack',id:'side',title:'支线',nodes:[{id:'ref:tale',caption:'日期未定',title:'古堡逸闻',summary:'支线'}]},
    ],edges:[{from:'ref:4',to:'play:ab',kind:'enacted'},{from:'ref:9',to:'play:other',kind:'enacted'}],
    enactedGroups:[{from:'ref:5',to:['play:ab','play:b']}]},
  };
  const event=(id:string,tick:number):GNode=>({id,title:'本局'+id,summary:'经历'+id,tick,when:'D0 '+tick,lane:'RUNTIME'});
  const current:GraphData={arcs:[],nowTick:400,nodes:[
    {...event('ab',120),tickHi:125,members:['a1','a2']},event('b',170),event('other',180),
    {...event('port',185),title:'风车码头，鸢尾转交铜牌',summary:'鸢尾来到风车码头，找到巡夜人，亲手转交了铜牌。'},
    {...event('early',0),lane:'SOFT',status:'diverged',actual:{tick:230,tickHi:330,when:'晚到',short:'晚到'}},
    event('tale',340),event('day',345),{...event('hidden',360),masked:true},
    {...event('pending',370),lane:'FREE',status:'pending'},event('ai',380),event('uncertain',390),
  ],edges:[{from:'ab',to:'b',kind:'cause'}]};
  const marks:AlignmentMark[]=[
    {playId:'play:ab',originalId:'ref:8',kind:'diverged',aiReason:'不能覆盖事实'},
    {playId:'play:early',originalId:'ref:6',kind:'partial',aiReason:'提前靠岸',impact:'挽回损失'},
    {playId:'play:ai',originalId:'ref:7',kind:'match',aiReason:'已复核'},
    {playId:'play:ai',originalId:'ref:8',kind:'diverged',impact:'调度推迟'},
    {playId:'play:tale',originalId:'ref:tale',kind:'match'},
    {playId:'play:day',originalId:'ref:day1',kind:'match'},
    {playId:'play:hidden',originalId:'ref:1',kind:'match'},
    {playId:'play:pending',originalId:'ref:2',kind:'match'},
    {playId:'play:uncertain',kind:'uncertain',aiReason:'不确定'},
  ];
  return {pack,current,marks,scenes};
}

describe('顺位剧情在因果图上借用本局坐标',()=>{
  it('原作已存前因只连一对代表节点，保留逆序、日期跨接与出处，排除自环、重复及未投影端点',()=>{
    const {pack,current,marks}=fixture();
    const inferred={from:'ref:4',to:'ref:5',kind:'enables',note:'AI 推定因果 · 巡夜'};
    pack.overview!.edges.push(inferred,{...inferred},
      {from:'ref:6',to:'ref:5',kind:'enables',note:'手动指定前因 · 潮汐'},
      {from:'ref:day0',to:'ref:8',kind:'enables'},
      {from:'ref:4',to:'ref:4',kind:'enables'},
      {from:'ref:4',to:'ref:9',kind:'enables'});
    const snapshot=structuredClone({pack,current,marks});
    const projections=projectedTracks(pack,current,()=>marks);
    const {tracks:[top]}=comparisonLayout(pack,current,'',projections);
    const ref=(id:string)=>top.pos.get(id)?.projection?.originalId||id;
    expect(top.g.edges.map(e=>[ref(e.from),ref(e.to)])).toEqual([
      ['pack:day0','pack:day1'],['ref:4','ref:5'],['ref:6','ref:5'],['pack:day0','ref:8'],
    ]);
    expect(top.guides).toEqual([]);
    const svg=graphContent(top,null,true);
    expect(svg).toContain('marker-end="url(#cg-arrow-pack-inferred)"');
    expect(svg).toContain('手动前因');
    expect(svg).toContain('资料前因');
    expect(comparisonLayout(pack,current,'第6幕',projections).tracks[0].g.edges).toEqual([]);
    expect({pack,current,marks}).toEqual(snapshot);
  });
  it('仅在连续幕间画顺位虚线，不跨过缺失的幕，不计为因果',()=>{
    const {pack,current,marks}=fixture();
    const {tracks:[top,bottom],both}=comparisonLayout(pack,current,'',projectedTracks(pack,current,()=>marks));
    const rank=(id:string)=>top.pos.get(id)?.projection?.rank;
    expect(top.guides!.map(e=>[rank(e.from),rank(e.to)])).toEqual([[5,6],[6,7]]);
    expect(bottom.guides).toBeUndefined();
    expect(both.edges.some(e=>e.kind==='precedes')).toBe(false);
    expect(graphContent(top,null,true)).toContain('顺位先后，不代表因果');
  });
  it('保留固定日期和两边已有的因果，直接证据可一对多、多对一，无写回或重复本局事件',()=>{
    const {pack,current,marks}=fixture();
    const snapshot=structuredClone({pack,current,marks});
    const tracks=projectedTracks(pack,current,()=>marks);
    const {tracks:[top,bottom],both}=comparisonLayout(pack,current,'',tracks);
    expect(new Set(both.nodes.map(n=>n.id)).size).toBe(both.nodes.length);
    expect(top.g.nodes.filter(n=>!n.projection).map(n=>n.tick)).toEqual([0,20,40,60,80]);
    expect(top.g.nodes.filter(n=>n.projection).map(n=>n.projection!.originalId)).toEqual([
      'ref:4','ref:5','ref:5','ref:6','ref:8','ref:tale',
    ]);
    expect(bottom.pos.get('play:ab')!.paired).toHaveLength(2);
    expect(bottom.pos.get('play:b')!.paired).toHaveLength(1);
    for(const node of top.L.placed.filter(n=>n.projection)){
      const peer=bottom.pos.get(node.paired![0])!;
      expect(node.x).toBe(peer.x);
      expect(node.w).toBe(peer.w);
      expect(node.when).toContain('原作日期未定');
      expect(node.short).toContain('借本局时间');
    }
    expect(top.L.ticks).toEqual(bottom.L.ticks);
    expect(both.edges).toEqual([
      {from:'pack:day0',to:'pack:day1',kind:'enables'},
      {from:'play:ab',to:'play:b',kind:'cause'},
    ]);
    expect({pack,current,marks}).toEqual(snapshot);
    expect(compareLines(pack,current,'')).not.toContain('原作场景4');
    expect(graphContent(top,null,true)).toContain('补充 · 古堡逸闻');
  });
  it('搜索两端、幕号、来源及影响，保留直接对应和实际时刻，清空后不丢记录',()=>{
    const {pack,current,marks}=fixture();
    const tracks=projectedTracks(pack,current,()=>marks);
    const find=(q:string)=>comparisonLayout(pack,current,q,tracks).tracks;
    const [a,b]=find('挽回损失');
    expect(a.g.nodes).toHaveLength(1);
    expect(a.g.nodes[0]).toMatchObject({tick:230,tickHi:330,projection:{kind:'partial',label:'AI · 局部改写'}});
    expect(b.g.nodes[0].id).toBe('play:early');
    expect(find('调度推迟')[0].g.nodes[0].projection?.label).toBe('手动 · 偏离原作');
    expect(find('第6幕')[1].g.nodes.map(n=>n.id)).toEqual(['play:ab','play:b']);
    expect(find('第 5 幕')[1].g.nodes[0].paired).toHaveLength(1);
    expect(find('本局ab')[0].g.nodes).toHaveLength(2);
    expect(find('港口档案5')[1].g.nodes).toHaveLength(2);
    expect(find('')[1].pos.get('play:ab')!.paired).toHaveLength(2);
    expect(find('本局hidden')[1].g.nodes).toHaveLength(0);
  });
  it('不自动投射相似文本、未推进的无效证据、未决和插曲，不把补充写成主线',()=>{
    const {pack,current,scenes}=fixture();
    const play=current.nodes.find(n=>n.id==='port')!;
    expect(suggestAlignments([scenes[0]],[{...play,caption:play.when}])).toHaveLength(1);
    const [above,below]=projectedTracks(pack,current,()=>[
      {playId:'play:ab',kind:'aside'},{playId:'play:b',kind:'aside'},
      {playId:'play:tale',originalId:'ref:tale',kind:'match'},
    ]);
    expect(above.nodes.filter(n=>n.projection)).toHaveLength(1);
    expect(above.nodes.at(-1)!.projection?.rank).toBeUndefined();
    expect(below.nodes.filter(n=>n.paired).map(n=>n.id)).toEqual(['play:tale']);
  });
});
