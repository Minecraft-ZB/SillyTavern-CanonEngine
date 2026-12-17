import {describe,expect,it} from 'vitest';
import {sha256,type WorldIndex} from '../../src/core';
import {planLanes,termsFor,verifyIndex} from '../../src/hosts/sillytavern/live-recall';
import {searchRows} from '../../src/v2/search-index';

function event(seq:number,title:string,account=title,age=720,mode='public',knower_ids:string[]=[],refPhrases:string[]=[]){
  return {occurrenceId:String(seq),recordId:'r'+seq,seq,title,account,origin:'gm',
    time:{lo:1000-age,hi:1000-age},actors:[],affected:[],locations:[],refPhrases,
    visibility:{mode,knower_ids}};
}
function fixture(events:ReturnType<typeof event>[],people:string[]=[],places:string[]=[]){
  return {state:{clock:{lo:1000},occurrences:new Map(events.map(e=>[e.occurrenceId,e]))},
    scanEntities:(s:string)=>[...people,...places].filter(name=>s.includes(name)).map(name=>({id:name,phrase:name})),
    entityKind:(id:string)=>people.includes(id)?'person':'place',entityName:(id:string)=>id} as unknown as WorldIndex;
}
function indexed(ix:WorldIndex,text:string){
  const records=[...ix.state.occurrences.values()].map(e=>({recordId:e.recordId,sequence:e.seq,occurrences:[e]}));
  const rows=searchRows(records),terms=termsFor(ix,text);
  const hits=rows.filter(r=>r.keys.some(k=>terms.includes(k))).map(r=>r.id);
  return verifyIndex({scope:'x',revision:7,count:rows.length,hits,proof:sha256(JSON.stringify(rows))},'x',7,records,terms);
}
const ids=(ix:WorldIndex,text:string,db=true)=>planLanes(ix,text,[],undefined,db?indexed(ix,text):undefined)
  .filter(l=>!l.actor).flatMap(l=>l.rows.map(r=>Number(r.id))).sort((a,b)=>a-b);

describe('live recall cues',()=>{
  it('retains the destination, meal and latest setting without unrelated dialogue and motion',()=>{
    const text='阿岚朝东街石阶下的茶馆指了指，又说起云松岛。小余多久没音讯了？咱们先找谁打听？他们放慢脚步走下台阶，准备喝杯热茶。';
    const ix=fixture([
      event(10,'咱们去海滩'),event(25,'旧桥石阶传来脚步'),event(36,'脚步远去'),
      event(85,'向杂货铺打听'),event(96,'台阶上的脚步'),event(117,'阶下囚'),event(130,'多久才到'),
      event(232,'北岸旧闻','云松岛尚未回信'),event(239,'打听云松岛来信'),
      event(241,'东街石阶下的茶馆有热茶',undefined,2),event(242,'等候','坐在石阶下',1),
    ],['阿岚','小余']);
    const terms=termsFor(ix,text);
    for(const t of ['阿岚','小余','咱们','多久','脚步','打听','阶下','谁打'])expect(terms).not.toContain(t);
    expect(terms).toEqual(expect.arrayContaining(['东街','石阶','茶馆','热茶','云松','松岛','音讯']));
    expect(ids(ix,text)).toEqual([232,239,241,242]);
    expect(ids(ix,text,false)).toEqual([232,239,241,242]);
  });
  it('retains precise anchors in old accounts, indexed phrases and actual commitments',()=>{
    const ix=fixture([
      event(1,'名单','南塔保留备用钥匙'),event(2,'送达记录','昨日已签收'),event(3,'临时任务','中午接应'),
      event(4,'封存的记录','取回密件',720,'public',[],['铜铃三响']),
      event(5,'旧事','郑重承诺会在石阶见面'),event(6,'远处的石阶'),event(7,'南。塔前'),
      event(11,'铜铃三响，昨日接应',undefined,2),event(12,'南塔接应，铜铃三响',undefined,1),
    ],[],['南塔']);
    expect(ids(ix,'昨日接应，铜铃三响，南塔的石阶')).toEqual([1,2,3,4,5,11,12]);
    expect(ids(ix,'昨日接应，铜铃三响，南塔的石阶',false)).toEqual([1,2,3,4,5,11,12]);
  });
  it('allows an actual location named with otherwise generic terms and avoids reintroducing a person',()=>{
    const ix=fixture([event(1,'离开'),event(2,'咱们'),event(3,'钟楼')],['钟楼'],['离开']);
    expect(termsFor(ix,'咱们，钟楼，离开')).toEqual(['离开']);
  });
  it('limits individual recall to familiar titles and never sends restricted details to the world',()=>{
    const ix=fixture([
      event(1,'银塔接应','不得泄露的内容',1,'restricted',['甲方']),
      event(2,'银塔守卫','保密',1,'secret',['甲方']),
      event(3,'银塔会面','保密',1,'restricted',['乙方']),
      event(4,'石阶','银塔接应',720,'restricted',['甲方']),
      event(5,'路人','银塔接应',1,'restricted',['甲方']),
    ],['甲方','乙方']);
    const text='甲方走向银塔的石阶，准备接应。';
    const lanes=planLanes(ix,text,[],undefined,indexed(ix,text));
    expect(lanes.flatMap(l=>l.rows.map(r=>[l.actor,r.id,r.title,r.detail,r.original])))
      .toEqual([['甲方','1','银塔接应','',undefined]]);
  });
});
