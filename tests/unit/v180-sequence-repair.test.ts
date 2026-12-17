import {expect,it} from 'vitest';
import {lineBook,lineAnswer,linePending,linePrompt,arrange,type LinePart,type PartMap} from '../../src/hosts/sillytavern/atlas-sequence';
import type {Unit} from '../../src/hosts/sillytavern/atlas-source';
import type {Cache} from '../../src/hosts/sillytavern/atlas-pipeline';

function fixture(count=4,size=3,first=1){
  const units:Unit[]=[],cache:Cache={};
  for(let i=first;i<first+count;i++){
    const hash='p'+i,items=Array.from({length:size},(_,n)=>{
      const name='第 '+i+' 站的航行记录 '+n;
      return {kind:'history' as const,name,text:name,quote:name,people:['船长'],place:'',day:null,time:'',
        result:'已抵达',condition:'',keys:[]};
    });
    units.push({hash,body:items.map(e=>e.quote).join('。'),lane:'历史任务',keys:[],
      refs:[{book:'群岛',part:1,uid:hash,title:'第'+i+'章'}]});
    cache[hash]={items,skip:'',approved:false,reviewed:true,issues:[],model:'mock'};
  }
  return lineBook(units,cache,null,()=>false);
}
const row=(id:number,day=id,cause=0)=>({id,day,time:'08:30',why:'航行记录',cause,merge:0});
const submit=(...reviews:ReturnType<typeof row>[])=>JSON.stringify({reviews});

it('resubmits only missing overview groups and keeps the original group numbers',()=>{
  const b=fixture();
  const prior=lineAnswer(submit(row(1),row(3),row(3),row(4)),b,0);
  const pending=linePending(b,0,prior);
  expect(pending).toEqual([2,3]);
  const body=JSON.parse(linePrompt(b,0,prior,48000,pending)[1].content);
  expect(body.chapters.map((v:number[])=>v[0])).toEqual([2,3]);
  expect(body.anchors.map((v:number[])=>v[0])).toEqual([1,4]);
  const next=lineAnswer(submit(row(1,77),row(2),row(3)),b,0,undefined,prior);
  expect(next.rows.map(r=>r.day)).toEqual([1,2,3,4]);
  expect(linePending(b,0,next)).toEqual([]);
  expect(()=>linePrompt(b,0,next,48000,[])).toThrow();
});

it('rebases prior IDs and external links by immutable references after a chapter insertion',()=>{
  const before=fixture(2,3,2),after=fixture(3,3,1);
  expect(before.parts[2]).toBe(after.parts[3]);
  const prior=lineAnswer(submit(row(4,10,2),row(6,12,4)),before,2);
  const failed={...prior,error:'网络错误'};
  const pending=linePending(after,3,failed);
  expect(pending).toEqual([8]);
  const body=JSON.parse(linePrompt(after,3,undefined,48000,pending)[1].content);
  expect(body.events.map((e:any)=>e.id)).toEqual([8]);
  expect(()=>lineAnswer(submit(row(9,88)),after,3,undefined,failed)).toThrow();
  const partial=arrange(after,{[after.parts[3]]:failed});
  expect(partial.filter(e=>e.state==='ai')).toHaveLength(2);
  const fixed=lineAnswer(submit(row(7,777),row(8,11,7)),after,3,new Set([8]),failed);
  expect(fixed.rows).toEqual([row(7,10,5),row(8,11),row(9,12,7)]);
  expect(fixed.refs?.[5]).toBe(before.list[1].row.id);
  expect(fixed.missing).toBe(0);
  expect(prior.rows.map(r=>r.id)).toEqual([4,6]);
});

it('does not count a copied overview as valid details and retains good rows across a partial repair',()=>{
  const b=fixture(5,4);
  const guide=lineAnswer(submit(row(1),row(2,2,1),row(3,3,2),row(4),row(5)),b,0);
  const prior=lineAnswer(submit(...guide.rows.slice(0,3),row(4,18)),b,1,undefined,undefined,guide);
  expect(linePending(b,1,prior,guide)).toEqual([1,2,3]);
  expect(prior.missing).toBe(3);
  const next=lineAnswer(submit(row(1,8),row(2,10),row(2,11),row(4,44)),b,1,undefined,prior,guide);
  expect(linePending(b,1,next,guide)).toEqual([2,3]);
  expect(next.rows).toEqual([row(1,8),row(4,18)]);
});

it('repairs one missing item per batch across a 1,700-event book without duplicating any target',()=>{
  const b=fixture(100,17),saved:PartMap={};
  const outline:LinePart={rows:b.groups.map((_,i)=>row(i+1)),missing:0};
  saved[b.parts[0]]=outline;
  const targets=new Set<number>();
  for(let step=1;step<=100;step++){
    const all=b.groups[step-1].map(e=>row(e.id));
    const prior=lineAnswer(submit(...all.slice(1)),b,step,undefined,undefined,outline);
    const missing=linePending(b,step,prior,outline);
    const prompt=linePrompt(b,step,outline,47000,missing);
    const data=JSON.parse(prompt[1].content);
    expect(data.events.map((e:any)=>e.id)).toEqual([all[0].id]);
    targets.add(data.events[0].id);
    const next=lineAnswer(submit(all[0]),b,step,undefined,prior,outline);
    expect(next.rows).toEqual(all);
    expect(linePending(b,step,next,outline)).toHaveLength(0);
    saved[b.parts[step]]=next;
  }
  expect(targets.size).toBe(100);
  const complete=arrange(b,saved);
  expect(complete.filter(e=>e.state==='ai')).toHaveLength(1700);
  expect(new Set(complete.map(e=>e.row.id)).size).toBe(1700);
});
