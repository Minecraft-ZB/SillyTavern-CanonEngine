import { it, expect } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { harbour, question } from '../../src/v2/harbour.ts';
import { localAnalysis, newTrace, simulate, turn } from '../../src/v2/turn.ts';
import type { Task } from '../../src/v2/turn.ts';

const actors=['岚','舟'];
it('T01 two independent HTTP sends overlap and reversed completion order is deterministic',async()=>{
  const seen:Task[]=[];
  let active=0,max=0,release!:()=>void;
  const both=new Promise<void>(resolve=>{release=resolve;});
  const server=createServer(async(req,res)=>{
    let text='';
    for await (const chunk of req) text+=chunk;
    const task=JSON.parse(text);
    seen.push(task);
    active++; max=Math.max(active,max);
    if(active===2) release();
    await both;
    if(task.kind==='world') await wait(20);
    active--;
    res.end(JSON.stringify(simulate(task)));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const addr=server.address();
    if(!addr || typeof addr==='string') throw Error();
    const a=await turn(harbour(),question,localAnalysis(addr.port),{actors,timeoutMs:2500});
    const b=await turn(harbour(),question,async task=>simulate(task),{actors});
    expect(a.text).toBe(b.text);
    expect(max).toBe(2);
    expect(seen.length).toBe(5);
    expect(a.trace.calls[1].start).toBeLessThan(a.trace.calls[0].end);
    expect(a.trace.calls[3].start).toBeGreaterThanOrEqual(a.trace.calls[0].end);
  } finally { release(); server.closeAllConnections(); server.close(); }
});

it('T02 secret and missing detail never enter actor requests or diagnostics',async()=>{
  const w=harbour(), outbound:Task[]=[];
  w.memories.push({...w.memories[1],private:true,id:'hidden',detail:'隐私标识'});
  const {trace}=await turn(w,question,async t=>{outbound.push(t);return simulate(t);},{actors});
  expect(JSON.stringify(outbound)).not.toContain('隐私标识');
  expect(JSON.stringify(outbound[1])).not.toContain('桂花糕');
  expect(JSON.stringify(outbound[2])).not.toContain('把我拉上岸');
  expect(JSON.stringify(trace)).not.toMatch(/拉上岸|桂花糕|隐私标识/);
  await expect(turn(w,question,async t=>t.kind==='actor'?{refs:['hidden']}:simulate(t),{actors})).rejects.toThrow('SCOPE_DENIED');
});

it('T03 hangs and mandatory failures stop a draft even when provider ignores cancellation',async()=>{
  const trace=newTrace();
  await expect(turn(harbour(),question,async t=>t.kind==='world'?new Promise(()=>{}):simulate(t),{actors,timeoutMs:30},trace)).rejects.toThrow('TIMEOUT');
  expect(trace.calls.some(c=>c.task==='draft')).toBe(false);
  await expect(turn(harbour(),question,async t=>t.kind==='world'?{checked:[]}:simulate(t),{actors})).rejects.toThrow('NEEDS_EVIDENCE');
});

it('T04 parallel calls cannot oversubscribe a shared input allowance',async()=>{
  const trace=newTrace();
  await expect(turn(harbour(),question,async t=>simulate(t),{actors,maxChars:380},trace)).rejects.toThrow('BUDGET_EXCEEDED');
  expect(trace.inputChars).toBeLessThanOrEqual(380);
  await expect(turn(harbour(),question,async t=>simulate(t),{actors,maxCalls:4})).rejects.toThrow('BUDGET_EXCEEDED');
});

it('T05 rechecks newly introduced references on every revision',async()=>{
  const w=harbour(), reviews:string[][]=[];
  w.events.push({id:'added',source:'m0',account:'码头有一家糕点铺',at:0,causes:[],tags:['桂花糕']});
  const out=await turn(w,'早餐吃什么',async t=>{
    if(t.kind==='world') expect(t.facts.map(f=>f.id)).not.toContain('added');
    if(t.kind==='review') {
      reviews.push(t.facts.map(f=>f.id));
      return {checked:t.facts.map(f=>f.id),approved:reviews.length>1};
    }
    return simulate(t);
  },{actors});
  expect(reviews).toHaveLength(2);
  for (const ids of reviews) expect(ids).toContain('added');
  expect(out.trace.repairs).toBe(1);
});

it('T06 rejects late results after a change of selection or cancellation',async()=>{
  let current=true;
  await expect(turn(harbour(),question,async t=>{current=false;return simulate(t);},{actors,stillCurrent:()=>current})).rejects.toThrow('STALE_SNAPSHOT');
  const abort=new AbortController();
  abort.abort();
  await expect(turn(harbour(),question,async t=>simulate(t),{actors,signal:abort.signal})).rejects.toThrow('CANCELLED');
});

it('T07 rejects invented lines and stops at two repairs',async()=>{
  const trace=newTrace();
  await expect(turn(harbour(),question,async t=>t.kind==='draft'?{lines:[{actor:'岚',ref:'r0',text:'<status>私密</status>'}]}:simulate(t),{actors},trace)).rejects.toThrow('REPAIR_LIMIT');
  expect(trace.repairs).toBe(2);
  expect(trace.calls.filter(c=>c.task==='draft')).toHaveLength(3);
});

it('T08 discarded proposals do not teach another actor a secret',async()=>{
  const w=harbour(), before=structuredClone(w);
  const out=await turn(w,'谁救了岚',async t=>{
    if(t.kind==='draft' && !t.attempt) return {lines:[t.allowed[0],{...t.allowed[0],actor:'舟'}]};
    return simulate(t);
  },{actors});
  expect(out.text).toContain('舟说：“这件事我说不准。');
  expect(w).toEqual(before);
});
