import {describe,it,expect,vi} from 'vitest';
import {AtlasRun,type Policy} from '../../src/hosts/sillytavern/atlas-run';
import {execute,plan,type Cache,type Send} from '../../src/hosts/sillytavern/atlas-pipeline';
import {scout,type ScoutBatch} from '../../src/hosts/sillytavern/atlas-triage';
import type {Unit} from '../../src/hosts/sillytavern/atlas-source';
const unit=(i:number):Unit=>({body:'码头'+i+'的船已出港。',hash:'hash'+i,lane:'综合',keys:[],refs:[{book:'港',uid:String(i),title:'港',part:1}]});
const mock:Send=async(k,_,m)=>{
  const rows=JSON.parse(m[1].content);
  return JSON.stringify(k==='atlas_review'?{reviews:rows.map(({id}:any)=>({id,issues:[]}))}:
    {entries:rows.map(({id,body}:any)=>({id,items:[{kind:'person',name:'旅人',text:body.slice(0,30),quote:body.slice(0,30)}]}))});
};
function setup(n:number,overrides:Partial<Policy>={},parallel=1){
  const signal=new AbortController().signal;
  const run=new AtlasRun({rpm:0,calls:1000,retries:2,usd:0,timeout:300,split:true,...overrides},signal,
    {scout:1,extract:parallel,review:2});
  const all=Array.from({length:n},(_,i)=>unit(i)),cache:Cache={};
  return {run,signal,parallel,reviewParallel:2,cache,all,batches:plan(all,cache,'small'),progress:async()=>{},send:mock,model:()=> 'writer',reviewer:'audit'};
}
describe('world parsing scheduler',()=>{
  it('preserves extra candidates and marks ambiguous times and long quotes for review',async()=>{
    const o=setup(1);
    const items=Array.from({length:27},(_,i)=>({kind:'person',name:'旅人'+i,quote:'港'.repeat(130),text:'抵港',time:i?'':'午后'}));
    expect(await execute({...o,send:async(k,l,m)=>k==='atlas_extract'?JSON.stringify({entries:[{id:1,items}]}):mock(k,l,m)})).toBe(0);
    const b=o.cache[o.all[0].hash];
    expect(b).toMatchObject({approved:false,reviewed:true});
    expect(b.items).toHaveLength(27);
    expect(b.items[0].quote.length).toBe(130);
    expect(b.items[0].time).toBe('');
    expect(b.issues.join(' ')).toMatch(/27 项.*午后/);
  });
  it('queues only the invalid fragment and does not shift sibling source ids',async()=>{
    const o=setup(3);
    const good=(id:number)=>({id,items:[{kind:'person',text:'访客'+id,quote:'港',name:'访客'}]});
    const bad={id:2,items:Array(65).fill(good(2).items[0])};
    expect(await execute({...o,send:async(k,l,m)=>k==='atlas_extract'?JSON.stringify({entries:[good(3),bad,good(1)]}):mock(k,l,m)})).toBe(1);
    expect(o.cache[o.all[0].hash].items[0].text).toBe('访客1');
    expect(o.cache[o.all[2].hash].items[0].text).toBe('访客3');
    expect(plan(o.all,o.cache).flatMap(b=>b.units)).toEqual([o.all[1]]);
    expect(o.run.attempted).toBe(2);
  });
  it('handles more than 64 groups with independent pools and sends nothing outside selected work',async()=>{
    const o=setup(400,{},11);
    const active=[0,0],peak=[0,0];let overlap=false;
    await execute({...o,send:async(k,l,m)=>{
      const i=k==='atlas_extract'?0:1;peak[i]=Math.max(peak[i],++active[i]);
      if(active[0]&&active[1])overlap=true;
      await new Promise(r=>setTimeout(r,1));active[i]--;
      return mock(k,l,m);
    }});
    expect(peak).toEqual([11,2]);expect(overlap).toBe(true);
    expect(o.run.attempted).toBe(160);expect(plan(o.all,o.cache)).toEqual([]);
  });
  it('bisects only incomplete batches and preserves the source and review of each child',async()=>{
    const o=setup(5);
    const failed=await execute({...o,send:async(k,l,m)=>{
      if(JSON.parse(m[1].content).length>2)throw Error('模型答复被截断');
      return mock(k,l,m);
    }});
    expect(failed).toBe(0);expect(o.run.splits).toBe(2);
    expect(o.run.attempted).toBe(8);
    expect(Object.values(o.cache).every(b=>b.reviewed&&!b.approved)).toBe(true);
  });
  it('splits one long source at sentence boundaries and keeps both pieces under its original id',async()=>{
    const o=setup(1);o.all[0].body='前'.repeat(150)+'。'+'后'.repeat(150)+'。';
    await execute({...o,send:async(k,l,m)=>{
      if(k==='atlas_extract'&&JSON.parse(m[1].content)[0].body.length>200)throw Error('模型答复被截断');
      return mock(k,l,m);
    }});
    expect(o.cache.hash0.items).toHaveLength(2);
    expect(o.cache.hash0.issues.join('')).toMatch(/拆分/);
    expect(o.run.attempted).toBe(4);
  });
  it('does not re-extract on review length errors, and obeys the hard request cap',async()=>{
    const o=setup(5,{calls:3});
    await expect(execute({...o,send:async(k,l,m)=>{
      if(k==='atlas_review'&&JSON.parse(m[1].content).length>3)throw Error('模型答复被截断');
      return mock(k,l,m);
    }})).rejects.toThrow('请求次数');
    expect(o.run.attempted).toBe(3);
    expect(plan(o.all,o.cache)[0].reviewOnly).toBe(true);
    expect(plan(o.all,o.cache)[0].units.length).toBe(2);
  });
  it('pauses a streak and never credits a failed group or its skipped review',async()=>{
    const o=setup(320);
    await expect(execute({...o,send:async()=>{throw Error('模型答复被截断');}})).rejects.toThrow(/连续 5/);
    expect(o.run.errors).toBe(5);expect(o.run.attempted).toBe(5);expect(o.cache).toEqual({});
  });
  it('honors manual pause, lets inflight extraction settle and leaves the cached review queued',async()=>{
    const o=setup(10);
    await expect(execute({...o,send:async(...args)=>{o.run.pause('手动');return mock(...args);}})).rejects.toThrow('手动');
    expect(o.run.attempted).toBe(1);expect(Object.keys(o.cache)).toHaveLength(5);
    expect(plan(o.all,o.cache)[0].reviewOnly).toBe(true);
  });
  it('stops dispatch on missing cost or reaching a configured dollar threshold',async()=>{
    for(const price of [null,0.5]){
      const o=setup(5,{usd:0.5});
      await expect(execute({...o,send:async(...args)=>{o.run.charge(price);return mock(...args);}})).rejects.toThrow('已暂停');
      expect(o.run.attempted).toBe(1);
    }
  });
  it('combines four independent groups per audit, with unique ids and out-of-order results',async()=>{
    const o=setup(80,{},6);const reviews:number[]=[];
    await execute({...o,merge:4,send:async(k,l,m)=>{
      if(k==='atlas_extract')return mock(k,l,m);
      const rows=JSON.parse(m[1].content);
      reviews.push(new Set(rows.map((x:any)=>x.group)).size);
      return JSON.stringify({reviews:rows.reverse().map((x:any)=>({id:x.id,issues:[x.body]}))});
    }});
    expect(reviews).toEqual([4,4,4,4]);expect(o.run.attempted).toBe(20);
    for(const u of o.all)expect(o.cache[u.hash].issues).toEqual([u.body]);
  });
  it('retains valid rows from a partial joint audit and replans only duplicate and missing ids',async()=>{
    const o=setup(20,{retries:0});const problems:number[]=[];
    const failed=await execute({...o,merge:4,progress:async(b,p,e)=>{if(e)problems.push(b.units.length);},send:async(k,l,m)=>{
      if(k==='atlas_extract')return mock(k,l,m);
      const result=JSON.parse(await mock(k,l,m));
      result.reviews.pop();result.reviews.push(result.reviews[0]);
      return JSON.stringify(result);
    }});
    expect(failed).toBe(2);expect(problems).toEqual([1,1]);
    const todo=plan(o.all,o.cache);
    expect(todo.flatMap(b=>b.units)).toEqual([o.all[0],o.all[19]]);
    expect(todo.every(b=>b.reviewOnly)).toBe(true);
    await execute({...o,batches:todo,merge:4});
    expect(o.run.attempted).toBe(6);
  });
  it('drains 720 sources at 32 workers and one review lane, separating extraction errors from audit errors',async()=>{
    const o=setup(720,{},32);
    const badExtract=new Set<string>(),badReview=new Set<string>(),pending=new Set<string>();
    let attempts=0,maxActive=0,waited=false;
    const failed=await execute({...o,merge:16,reviewParallel:1,reviewChars:256000,
      send:async(k,l,m)=>{
        const rows=JSON.parse(m[1].content);
        if(k==='atlas_extract'){
          maxActive=Math.max(maxActive,o.run.lanes.extract.active);
          await new Promise(r=>setTimeout(r,Number(rows[0].body.match(/\d+/)[0])%4));
          waited ||= !!o.run.merging;
          const entries=JSON.parse(await mock(k,l,m)).entries;
          entries.forEach((e:any,i:number)=>{if(Number(rows[i].body.match(/\d+/)[0])%25===0)e.items=null;});
          return JSON.stringify({entries});
        }
        expect(o.run.lanes.review.active).toBe(1);
        const result=JSON.parse(await mock(k,l,m));
        if(++attempts===1)result.reviews.pop();
        return JSON.stringify(result);
      },progress:async(b,phase,error)=>{
        for(const u of b.units){
          if(error)(phase==='extract'?badExtract:badReview).add(u.hash);
          if(phase==='review'&&!error){expect(pending.has(u.hash)).toBe(false);pending.add(u.hash);}
        }
      }});
    expect(maxActive).toBe(32);expect(waited).toBe(true);expect(failed).toBe(29);
    expect(badExtract.size).toBe(29);expect(badReview.size).toBe(0);expect(pending.size).toBe(691);
    expect(o.run.active.size).toBe(0);expect(o.run.partial).toBe(1);
    expect(plan(o.all,o.cache).flatMap(b=>b.units)).toHaveLength(29);
  });
  it('saves matched ids first and retries only the invalid fragments once, even with foreign ids',async()=>{
    const o=setup(5);const persisted:string[]=[],sent:string[][]=[];
    const failed=await execute({...o,progress:async(b,p,e)=>{
      if(p==='review'&&!e)persisted.push(...b.units.map(u=>u.hash));
    },send:async(k,l,m)=>{
      if(k==='atlas_extract')return mock(k,l,m);
      const rows=JSON.parse(m[1].content);
      sent.push(rows.map((x:any)=>x.body));
      if(sent.length===1)return JSON.stringify({reviews:[null,{id:6,issues:[]},{id:'1',issues:[]},
        {id:2,issues:[]},{id:2,issues:[]},{id:3,issues:[null]},{id:5,issues:['核对码头']}]});
      expect(persisted).toEqual(['hash0','hash4']);
      return mock(k,l,m);
    }});
    expect(failed).toBe(0);expect(o.run.partial).toBe(3);expect(o.run.retries).toBe(1);
    expect(sent).toEqual([o.all.map(u=>u.body),o.all.slice(1,4).map(u=>u.body)]);
    expect(o.run.attempted).toBe(3);expect(plan(o.all,o.cache)).toEqual([]);
  });
  it('keeps an incomplete audit bounded, respecting the call cap and never resending good rows',async()=>{
    for(const calls of [2,3,10]){
      const o=setup(4,{calls});
      const failed=await execute({...o,send:async(k,l,m)=>k==='atlas_extract'?mock(k,l,m):
        JSON.stringify({reviews:[{id:1,issues:[]}]})});
      expect(failed).toBe(1);expect(o.run.attempted).toBe(Math.min(calls,3));
      expect(plan(o.all,o.cache).flatMap(b=>b.units)).toEqual(o.all.slice(calls===2?1:2));
      expect(o.run.active.size).toBe(0);
    }
  });
  it('splits truncated merged reviews back into original work without re-extracting',async()=>{
    const o=setup(20);let extract=0;
    await execute({...o,merge:4,send:async(k,l,m)=>{
      if(k==='atlas_extract')extract++;
      else if(JSON.parse(m[1].content).length>5)throw Error('模型答复被截断');
      return mock(k,l,m);
    }});
    expect(extract).toBe(4);expect(o.run.splits).toBe(1);expect(plan(o.all,o.cache)).toEqual([]);
  });
  it('uses the serialised review size and never dispatches beyond the budget',async()=>{
    const o=setup(15);const calls:number[]=[];
    const failed=await execute({...o,merge:4,reviewChars:1650,send:async(k,l,m)=>{
      if(k==='atlas_review')calls.push(JSON.stringify(m).length);
      return mock(k,l,m);
    }});
    expect(failed).toBe(0);expect(calls.length).toBeGreaterThan(1);
    expect(Math.max(...calls)).toBeLessThanOrEqual(1650);
    const narrow=setup(5);
    expect(await execute({...narrow,reviewChars:10})).toBe(1);
    expect(narrow.run.attempted).toBe(1);expect(plan(narrow.all,narrow.cache)[0].reviewOnly).toBe(true);
  });
  it('counts escaping inside the request when a joint review just exceeds the input budget',async()=>{
    const exercise=async(budget:number)=>{
      const o=setup(10),sizes:number[]=[];
      o.all.forEach(u=>u.body+='"人物"');
      const failed=await execute({...o,merge:2,reviewChars:budget,send:async(k,l,m)=>{
        if(k==='atlas_review')sizes.push(JSON.stringify(m).length);
        return mock(k,l,m);
      }});
      expect(failed).toBe(0);
      return sizes;
    };
    const [joint]=await exercise(48000);
    expect(await exercise(joint)).toEqual([joint]);
    expect(await exercise(joint-1)).toHaveLength(2);
  });
  it('prefers a related group over the next unrelated group and drains a partial last batch',async()=>{
    const o=setup(15);
    await execute(o);
    for(const [i,u] of o.all.entries()){
      const b=o.cache[u.hash];b.reviewed=false;
      b.items[0].name=i>=5&&i<10?'北街':'水塔';
    }
    const groups:number[][]=[];
    await execute({...o,batches:plan(o.all,o.cache,'small'),merge:2,send:async(k,l,m)=>{
      groups.push([...new Set<number>(JSON.parse(m[1].content).map((x:any)=>x.group))]);
      return mock(k,l,m);
    }});
    expect(groups).toEqual([[1,3],[2]]);
  });
  it('scales the extraction allowance for complete biographies and flags a full result',async()=>{
    const o=setup(1);o.all[0].body='海'.repeat(4000);
    await execute({...o,send:async(k,l,m)=>{
      if(k==='atlas_review')return mock(k,l,m);
      const [row]=JSON.parse(m[1].content);
      expect(row.maxItems).toBe(24);
      return JSON.stringify({entries:[{id:1,items:Array.from({length:24},(_,i)=>({kind:'person',name:'访客'+i,text:'海',quote:'海'}))}]});
    }});
    expect(o.cache.hash0.items).toHaveLength(24);
    expect(o.cache.hash0.issues.join('')).toMatch(/24 项/);
  });
  it('persists a full initial response before supplementing once, deduplicates and checks evidence',async()=>{
    const o=setup(1);const u=o.all[0];u.body='码头上的旅人找到了船长和一盏灯。';
    let saved=0,checked=0;
    await execute({...o,fill:true,progress:async(_,phase)=>{if(phase==='extract')saved=o.cache.hash0.items.length;},send:async(k,l,m)=>{
      const [row]=JSON.parse(m[1].content);
      if(k==='atlas_review'){expect(row.items).toHaveLength(13);return mock(k,l,m);}
      if(row.known){
        checked++;expect(saved).toBe(12);expect(row.known).toHaveLength(12);
        return JSON.stringify({entries:[{id:1,items:['灯','码头','原文以外'].map(quote=>({kind:'item',name:quote,text:quote,quote}))}]});
      }
      return JSON.stringify({entries:[{id:1,items:Array.from({length:12},(_,i)=>({kind:'person',name:'旅人'+i,text:'段落'+i,quote:'码头'}))}]});
    }});
    expect(o.run).toMatchObject({checkTotal:1,checkDone:1,checkFailed:1});
    expect(checked).toBe(1);expect(o.cache.hash0).toMatchObject({checked:true,extra:1,reviewed:true});
    expect(o.run.added).toBe(1);expect(o.cache.hash0.issues.join('')).toMatch(/无效项目/);
  });
  it('recovers saturated pending cache data without rerunning initial extraction, even if the check fails',async()=>{
    const o=setup(1),u=o.all[0];
    await execute(o);const b=o.cache[u.hash];b.reviewed=false;
    b.items=Array(12).fill(b.items[0]);let checks=0;
    await execute({...o,fill:true,batches:plan(o.all,o.cache),send:async(k,l,m)=>{
      if(k==='atlas_extract'){checks++;expect(JSON.parse(m[1].content)[0].known).toHaveLength(12);throw Error('模型答复被截断');}
      return mock(k,l,m);
    }});
    expect(b.items.length).toBe(12);expect(b.reviewed).toBe(true);expect(b.issues.join('')).toMatch(/补查未完成/);expect(checks).toBe(1);
    expect(plan(o.all,o.cache)).toEqual([]);
  });
  it('adapts after 429 and shares a sliding minute limit between stages',async()=>{
    vi.useFakeTimers();
    try{
      const {run}=setup(2,{rpm:2},10);
      const p=run.call('extract','A',async()=>{if(run.attempted===1)throw Error('HTTP 429');return 'ok';});
      await vi.advanceTimersByTimeAsync(1200);expect(await p).toBe('ok');
      expect(run.lanes.extract.limit).toBe(5);expect(run.retries).toBe(1);
      const q=run.call('review','A',async()=>true);
      await vi.advanceTimersByTimeAsync(50000);expect(run.attempted).toBe(2);
      await vi.advanceTimersByTimeAsync(10000);expect(await q).toBe(true);
      await Promise.all([1,2,3].map(async i=>{const v=run.call('extract',String(i),async()=>true);await v;} ).concat([vi.advanceTimersByTimeAsync(130000).then(()=>{})]));
      expect(run.lanes.extract.limit).toBe(6);
    }finally{vi.useRealTimers();}
  });
  it('cancels waiting tasks without any re-send',async()=>{
    const controller=new AbortController();
    const run=new AtlasRun({rpm:1,calls:4,usd:0,timeout:10,retries:0,split:false},controller.signal,{extract:1,review:1,scout:1});
    await run.call('extract','A',async()=>true);
    const p=run.call('review','A',async()=>true);controller.abort();
    await expect(p).rejects.toThrow();expect(run.attempted).toBe(1);
  });
  it('splits a scout request, never silently accepts malformed rows',async()=>{
    const {run,signal}=setup(2);let seen=0;
    const batch=[0,1].map(i=>({unit:unit(i),anchors:[],stamp:String(i)})) as ScoutBatch;
    await scout({run,signal,model:'test',parallel:1,batches:[batch],send:async m=>{
      if(JSON.parse(m[1].content).length===2)throw Error('模型答复被截断');
      return '{"rows":[]}';
    },record:async(b,rows,error)=>{seen+=b.length;expect(error).toMatch(/缺行/);}});
    expect(seen).toBe(2);expect(run.attempted).toBe(3);
  });
});
