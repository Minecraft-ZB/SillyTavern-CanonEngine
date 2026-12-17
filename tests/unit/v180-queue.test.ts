import {describe,expect,it,vi} from 'vitest';
import {accountPools,coalesce} from '../../server/canon-memory/job-queue.mjs';
import {AtlasRun} from '../../src/hosts/sillytavern/atlas-run';

const flash={source:'deepseek',model:'deepseek-flash'};
const pro={source:'deepseek',model:'deepseek-v4-pro'};

describe('database worker queue',()=>{
  it('shares slots across jobs and lanes, cancels only waiting requests for that job',async()=>{
    const pools=accountPools({deepseekConcurrency:{'deepseek-flash':2}});
    const r1=await pools.acquire(flash,'job1'),r2=await pools.acquire(flash,'job2');
    let admitted=false;
    const waiting=Promise.resolve(pools.acquire(flash,'job1')).then(x=>{admitted=true;return x;});
    const cancelled=pools.acquire(flash,'job2');
    (await pools.acquire(pro,'job1'))();
    expect(admitted).toBe(false);
    pools.cancel('job2',Error('stop'));
    await expect(cancelled).rejects.toThrow('stop');
    r1();(await waiting)();r2();
    expect(admitted).toBe(true);
  });
  it('runs all available Flash tasks up to 2500 and respects expanded server quotas',async()=>{
    for(const [model,limit] of [[flash,2500],[pro,500]] as const){
      const pools=accountPools({});
      const releases=Array.from({length:limit},()=>pools.acquire(model,'a'));
      expect(releases.every(r=>typeof r==='function')).toBe(true);
      const pending=pools.acquire(model,'b');
      expect(pending).toBeInstanceOf(Promise);
      for(const release of releases)(await release)();
      (await pending)();
    }
    const expanded=accountPools({deepseekConcurrency:{'deepseek-flash':3600}});
    expect(Array.from({length:3600},()=>typeof expanded.acquire(flash,'x')).every(k=>k==='function')).toBe(true);
  });
  it('coalesces concurrent reservations, bounds SQL packet sizes, rejects the whole failed transaction',async()=>{
    const seen:number[][]=[];
    const send=coalesce(async(rows:number[])=>{
      seen.push(rows);
      if(rows.includes(4))throw Error('db');
    },()=>1,3);
    const out=await Promise.allSettled([1,2,3,4,5,6,7].map(send));
    expect(seen).toEqual([[1,2,3],[4,5,6],[7]]);
    expect(out.map(x=>x.status==='fulfilled')).toEqual([true,true,true,false,false,false,true]);
  });
  it('backs off once for a burst of simultaneous 429s and ignores digits in JSON positions',async()=>{
    vi.useFakeTimers();
    try{
      const run=new AtlasRun({calls:200,rpm:0,usd:0,retries:1,split:false,timeout:20},
        new AbortController().signal,{extract:80,review:1,scout:1});
      const responses=Array.from({length:60},(_,i)=>{
        let attempt=0;
        return run.call('extract',String(i),async()=>{if(!attempt++)throw Error('HTTP 429');return i;});
      });
      await vi.advanceTimersByTimeAsync(10);
      expect(run.lanes.extract.limit).toBe(40);
      expect(run.reason).toBe('');
      await vi.advanceTimersByTimeAsync(2000);
      expect((await Promise.all(responses)).length).toBe(60);
      expect(run.retries).toBe(60);
      await expect(run.call('review','error',async()=>{throw Error('格式异常位置 429');})).rejects.toThrow('位置 429');
      expect(run.retries).toBe(60);
    }finally{vi.useRealTimers();}
  });
});
