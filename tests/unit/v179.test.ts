import {it,expect} from 'vitest';
import {lineBook,linePrompt,lineAnswer,arrange} from '../../src/hosts/sillytavern/atlas-sequence';
import {referenceDraft} from '../../src/hosts/sillytavern/atlas-line-editor';
import {chatOnlyWorld,encodeWorld} from '../../src/hosts/sillytavern/world-draft';
import {timelineData} from '../../src/core';
import {makeEngine} from './fake';

const block=()=>false;
function fixture(n=4){
  const units:any[]=[],cache:any={};
  for(let i=1;i<=n;i++){
    const hash='h'+i,body=i===1?'第0天 08:00 船主到港。':i===4?'第0天 06:00 出航。':'船主登记了 '+i+' 号船。';
    units.push({hash,body,refs:[{title:'登记簿',book:'雾港',part:1,uid:i}]});
    const row={name:'航程'+i,kind:'history',people:['船主'],place:'码头',text:body,quote:body,result:'完成登记',time:i===1?'15:00':'',day:null};
    cache[hash]={items:[row],reviewed:true,issues:['旧意见，含秘密丙']};
  }
  return {units,cache};
}
const response=(id:number,cause=0,day=0,time='08:00')=>({id,day,time,cause,why:'编辑依据',merge:0});
const answers=(book:ReturnType<typeof lineBook>,rows:any[])=>({[book.parts[1]]:lineAnswer(JSON.stringify({reviews:rows}),book,1)});

it('sends a single whole-book outline, bounded related facts and cross-batch context without gated material',()=>{
  const {units,cache}=fixture(35);
  units[32].gate={label:'秘密甲'};units[32].body='秘密甲';
  cache.h34.reviewed=false;
  cache.h1.items.push({...cache.h1.items[0],kind:'secret',text:'秘密乙'}, {...cache.h1.items[0],kind:'person',name:'船主'},
    {...cache.h1.items[0],condition:'秘密丁'}, {...cache.h1.items[0],name:'秘密戊',quote:'假证据'});
  const before=JSON.stringify(cache);
  const b=lineBook(units,cache,null,block);
  expect(b.groups.map(g=>g.length)).toEqual([32,1]);
  expect(b.locked).toBe(1);expect(b.pending).toBe(1);expect(b.invalid).toBe(1);
  expect(b.parts).toHaveLength(3);
  const overview=linePrompt(b,0,undefined,48000);
  expect(JSON.parse(overview[1].content).chapters).toHaveLength(2);
  const detail=linePrompt(b,2,{rows:[response(2,1)],missing:1},48000);
  expect(JSON.stringify([overview,detail])).not.toContain('秘密');
  const data=JSON.parse(detail[1].content);
  expect(data.facts.length).toBe(1);expect(data.other[0].length).toBe(3);
  expect(data.plan[0][3]).toBe(1);
  expect(()=>linePrompt(b,1,undefined,100)).toThrow('预算');
  expect(lineBook(b.safe,cache,null,block).parts).toEqual(b.parts);
  expect(lineBook(units,cache,null,k=>k==='h2').key).not.toBe(b.key);
  expect(JSON.stringify(cache)).toBe(before);
});

it('keeps quotes and explicit time, shifts estimates after causes, never applies a later cause to an anchored fact',()=>{
  const {units,cache}=fixture(),book=lineBook(units,cache,null,block);
  const entries=arrange(book,answers(book,[response(1,0,20),response(2,1),response(3,2,-1),response(4,3)]));
  expect(entries.map(e=>e.row.tick)).toEqual([360,480,481,482]);
  expect(entries[0].row.causeId).toBeUndefined();
  expect(entries[1].state).toBe('source');
  expect(entries[2].row.causeId).toBe(entries[1].row.id);
  expect(entries[3].row.causeNote).toContain('AI 推定因果');
  const draft=referenceDraft('试用',book,entries);
  expect(draft.world.edges).toHaveLength(2);
  expect(draft.checks?.[entries[1].row.id].clock).toBe('text');
  expect(encodeWorld(draft)).not.toMatch(/AI 推定|编辑依据|旧意见/);
});

it('drops cyclic, hidden, duplicate and unknown references, and retains missing events without re-sending',()=>{
  const {units,cache}=fixture(6),book=lineBook(units,cache,null,block);
  const data=[response(1),response(2,3),response(3,2),response(4,6),response(5),response(5),response(888)];
  const result=lineAnswer(JSON.stringify({reviews:data}),book,1,new Set([1,2,3,4,5]));
  expect(result.missing).toBe(2);expect(result.rows.at(-1)?.cause).toBe(0);
  const entries=arrange(book,{[book.parts[1]]:result});
  expect(entries.filter(e=>e.row.causeId)).toHaveLength(0);
  expect(entries.filter(e=>e.reason.includes('成环'))).toHaveLength(2);
  expect(entries.filter(e=>e.state==='fallback')).toHaveLength(2);
  expect(entries).toHaveLength(6);
  expect(()=>lineAnswer('{"reviews":[{"id":1,"time":"88:88","day":0}]}',book,1)).toThrow();
});

it('one confirmation adds only a reference, retaining edits and omissions on reopen and rejecting stale saves',async()=>{
  const {units,cache}=fixture(),book=lineBook(units,cache,null,block);
  const saved=answers(book,[response(1),response(2,1),response(3,0,6),response(4)]);
  const {engine}=makeEngine();
  await engine.bind(chatOnlyWorld(),{startTick:480,mode:'new'});
  await engine.reconcile('offline',{allowModel:false});
  const c=engine.campaign()!,before=JSON.stringify([c.packHash,c.manifest,c.ledgerRecords,c.interpretations]);
  const rows=arrange(book,saved).map(e=>e.row);
  rows[2].title='手改';rows[2].edited=true;
  await engine.setOriginalLine(rows.slice(0,3),c,[rows[3].id]);
  const view=timelineData(engine);
  expect(view.pack?.edges.some(e=>e.from===rows[1].id&&e.to===rows[2].id)).toBe(true);
  expect(view.current?.nodes).toHaveLength(0);
  expect(JSON.stringify([c.packHash,c.manifest,c.ledgerRecords,c.interpretations])).toBe(before);
  const again=arrange(book,saved,c.originalLine,c.originalOmissions);
  expect(again[2].row.title).toBe('手改');expect(again[3].omit).toBe(true);
  await expect(engine.setOriginalLine([],structuredClone(c))).rejects.toThrow();
});
