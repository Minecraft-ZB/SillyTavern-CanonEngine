import {describe,expect,it} from 'vitest';
import {plan,execute,item,kinds,needsCheck,requestCount,type Cache,type Send} from '../../src/hosts/sillytavern/atlas-pipeline';
import {decodeAtlasText,submitResult,submission} from '../../src/hosts/sillytavern/atlas-channel';
import type {Unit} from '../../src/hosts/sillytavern/atlas-source';

const unit=(id:number,body='航海者驶离东港。'):Unit=>({body,hash:'id'+id,lane:'历史任务',keys:[],
  refs:[{uid:String(id),book:'航海记',title:'渡海',part:1}]});
const entry=(text:string)=>item({kind:'quest',quote:text,name:text,text,condition:'原作进程·开篇',result:'出发',keys:['渡海']});
const audit=(rows:{id:number}[])=>JSON.stringify({reviews:rows.map(({id})=>({id,issues:[]}))});
const send=(all:Unit[],cache:Cache,fn:Send)=>execute({
  all,cache,batches:plan(all,cache,'quality'),fill:true,signal:new AbortController().signal,parallel:640,
  reviewParallel:640,merge:4,send:fn,progress:async()=>{},reviewer:'audit',model:()=> 'read'
});
describe('1.80 precise world-book extraction',()=>{
  it('rechecks substantial skipped lore once without inventing events or replaying approved data',async()=>{
    const u=unit(1,'## 港口集市\n'+('每逢周三，港口集市只开半天，遇到大雨则停市。').repeat(5));
    const skip={items:[],approved:false,reviewed:false,model:'mock',issues:[],skip:'未提到具体事件'};
    expect(needsCheck(u,skip)).toBe(true);
    expect(needsCheck(unit(2,'<END>'),skip)).toBe(false);
    expect(needsCheck(unit(3,'作者：名单。'.repeat(30)),skip)).toBe(false);
    for(const flag of ['checked','reviewed','approved','omitted'])expect(needsCheck(u,{...skip,[flag]:true})).toBe(false);
    const data:Cache={};let reads=0;
    await send([u],data,async(k,_,m)=>{
      if(k==='atlas_review')return audit([{id:1}]);
      reads++;
      expect(m[0].content).toContain('固定日程');
      const items=reads===1?[]:[item({kind:'rule',name:'集市',keys:['集市'],text:'周三只开半天',quote:'港口集市只开半天'})];
      return JSON.stringify({entries:[{id:1,items,skip:items.length?'':'没有事件'}]});
    });
    expect(reads).toBe(2);
    expect(data[u.hash].items.map(r=>r.kind)).toEqual(['rule']);
  });
  it('keeps the extraction tool categories and evidence rules aligned with the reader',()=>{
    const record=submission('extract').function.parameters.properties.entries.items.properties.items.items.properties;
    expect(record.kind.enum).toEqual(Object.keys(kinds));
    expect(record.quote.description).toContain('连续原文');
    expect(record.condition.description).toContain('原作进程·');
  });
  it('opens one request per segment even on retries, while preserving the old grouping modes',async()=>{
    const all=Array.from({length:640},(_,i)=>unit(i,'航海者'+i+'离开东港。')),cache:Cache={};
    expect(plan(all,{},'wide').length).toBeLessThan(640);
    const fresh=plan(all,cache,'quality',new Map(all.map(u=>[u.hash,'error'])));
    expect(fresh).toHaveLength(640);expect(requestCount(fresh,4)).toBe(800);
    let reading=0,peak=0,checks=0;
    const failed=await send(all,cache,async(k,_,m)=>{
      const rows=JSON.parse(m[1].content);
      if(k==='atlas_review'){checks++;return audit(rows);}
      expect(rows).toHaveLength(1);
      peak=Math.max(peak,++reading);await Promise.resolve();reading--;
      return JSON.stringify({entries:[{id:1,items:[entry(rows[0].body)]}]});
    });
    expect(failed).toBe(0);expect(peak).toBe(640);expect(checks).toBe(160);
    expect(plan(all,cache,'quality')).toEqual([]);
    for(const u of all)expect(cache[u.hash].items[0].quote).toBe(u.body);
  });
  it('does not mix contradictory predicates, including during merged review',async()=>{
    const all=[unit(1),unit(2),unit(3)];
    all[0].gate={path:['open'],op:'===',value:true};
    all[1].gate={not:all[0].gate};
    const plans=plan(all,{},'balanced');
    expect(plans).toHaveLength(3);expect(requestCount(plans,4)).toBe(6);
    let reviews=0;
    expect(await send(all,{},async(k,_,m)=>{
      const rows=JSON.parse(m[1].content);
      expect(rows).toHaveLength(1);
      if(k==='atlas_review'){reviews++;return audit(rows);}
      return JSON.stringify({entries:[{id:1,items:[entry(rows[0].body)]}]});
    })).toBe(0);
    expect(reviews).toBe(3);
  });
  it('checks missing chapter endings even below the size limit and never approves the result itself',async()=>{
    const u=unit(4,'1. 主线事件：出航\n航船离港。\n2. 主线事件：救援\n船长救出渔夫。');
    const cache:Cache={};let checks=0;
    expect(await send([u],cache,async(k,_,m)=>{
      const rows=JSON.parse(m[1].content);
      if(k==='atlas_review'){expect(rows[0].items).toHaveLength(2);return audit(rows);}
      expect(m[0].content).toContain('原作进程·');
      if(!rows[0].known)return JSON.stringify({entries:[{id:1,items:[entry('航船离港。')]}]});
      expect(rows[0].uncovered).toEqual(['救援']);checks++;
      return JSON.stringify({entries:[{id:'1',items:[entry('船长救出渔夫。')]}]});
    })).toBe(0);
    expect(checks).toBe(1);
    expect(cache[u.hash]).toMatchObject({extra:1,checked:true,reviewed:true,approved:false});
    expect(cache[u.hash].issues.join('')).not.toContain('尚无事件引文');
  });
  it('pulls skipped summaries into one supplement, retains unresolved gaps and leaves approved data alone',async()=>{
    const u=unit(5,'梗概：火山爆发，港口毁坏。');
    const skip={items:[],reviewed:false,skip:'尚未触发',approved:false,issues:[],model:'test'};
    const cache:Cache={[u.hash]:skip};let count=0;
    expect(needsCheck(u,skip)).toBe(true);
    for(const flag of ['omitted','approved','reviewed','checked'])expect(needsCheck(u,{...skip,[flag]:true})).toBe(false);
    await send([u],cache,async(k,_,m)=>{
      const rows=JSON.parse(m[1].content);
      if(k==='atlas_review')return audit(rows);
      expect(rows[0].known).toEqual([]);count++;
      return JSON.stringify({entries:[{id:1,items:[],skip:'无信息'}]});
    });
    expect(count).toBe(1);
    expect(cache[u.hash].issues.join('')).toContain('尚无事件引文');
  });
  it('removes a stale skip reason when a supplement restores the missing story',async()=>{
    const u=unit(5,'梗概：火山爆发，港口毁坏。');
    const cache:Cache={[u.hash]:{items:[],reviewed:false,skip:'尚未触发',approved:false,issues:[],model:'test'}};
    await send([u],cache,async(k,_,m)=>k==='atlas_review'?audit(JSON.parse(m[1].content)):
      JSON.stringify({entries:[{id:1,items:[entry('火山爆发，港口毁坏。')]}]}));
    expect(cache[u.hash]).toMatchObject({extra:1,checked:true,skip:'',approved:false,reviewed:true});
    expect(cache[u.hash].issues.join('')).not.toContain('尚无事件引文');
  });
  it('restores only a unique exact citation after whitespace or typography changes',async()=>{
    const u=unit(6,'他问：“船呢？”\n海边   静悄悄。海边 静悄悄。');
    const cache:Cache={};
    await send([u],cache,async(k,_,m)=>k==='atlas_review'?audit(JSON.parse(m[1].content)):
      JSON.stringify({entries:[{id:1,items:[entry('他问："船呢？"'),entry('海边静悄悄。'),entry('他问：“水呢？”')]}]}));
    expect(cache[u.hash].items.map(x=>x.quote)).toEqual(['他问：“船呢？”','海边静悄悄。','他问：“水呢？”']);
  });
  it('recovers the observed missing time terminator in text and tools without accepting partial rows',()=>{
    const broken='{"reviews":[{"id":1,"time":"13:45,"cause":0},{"id":2,"time":"19:30,"cause":1}]}';
    const expected={reviews:[{id:1,time:'13:45',cause:0},{id:2,time:'19:30',cause:1}]};
    expect(JSON.parse(decodeAtlasText(broken,'review',false))).toEqual(expected);
    const call={function:{name:'canon_atlas_review',arguments:broken}};
    expect(JSON.parse(submitResult('review',[call]))).toEqual(expected);
    for(const bad of [broken.slice(0,-2),broken.replace('13:45','26:80'),broken.replace('cause','why')])
      expect(()=>decodeAtlasText(bad,'review',false)).toThrow();
    expect(()=>decodeAtlasText(broken,'extract',false)).toThrow();
  });
});
