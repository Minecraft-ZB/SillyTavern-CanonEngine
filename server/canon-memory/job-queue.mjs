// A worker must await its own durable receipt. Coalesce adjacent receipts while
// a previous write is busy, instead of doing one SQL transaction per model.
// The bounds below are storage packet bounds, never model concurrency limits.
export function coalesce(flush,measure,max){
  let waiting=[],busy=false;
  async function drain(){
    while(waiting.length){
      const queued=waiting;
      waiting=[];
      for(let start=0;start<queued.length;){
        let end=start,size=0;
        while(end<queued.length){
          const n=queued[end].size;
          if(end>start&&size+n>max)break;
          size+=n;end++;
        }
        const chunk=queued.slice(start,end);
        try{
          await flush(chunk.map(r=>r.entry));
          for(const row of chunk)row.resolve();
        }catch(e){
          for(const row of chunk)row.reject(e);
        }
        start=end;
      }
    }
    busy=false;
  }
  return entry=>new Promise((resolve,reject)=>{
    waiting.push({entry,resolve,reject,size:measure(entry)});
    if(!busy){busy=true;setImmediate(drain);}
  });
}

// A single owner may have several cards and several API keys. Keep all
// background lanes in one pool per official model. A capacity increase can be
// set by the server operator, never by a plan submitted from the browser.
export function accountPools(config){
  const pools=new Map();
  const defaults={'deepseek-flash':2500,'deepseek-v4-pro':500};
  const unlocked=()=>{};
  function acquire(route,task){
    if(route.source!=='deepseek'||!Object.hasOwn(defaults,route.model))return unlocked;
    const name=route.model,override=config.deepseekConcurrency?.[name];
    const capacity=Number.isSafeInteger(override)&&override>0?override:defaults[name];
    if(!pools.has(name))pools.set(name,{active:0,queue:new Set()});
    const pool=pools.get(name);
    function release(){
      const next=pool.queue.values().next().value;
      if(next){
        pool.queue.delete(next);
        next.resolve(release);
      }else pool.active--;
    }
    if(pool.active<capacity){pool.active++;return release;}
    return new Promise((resolve,reject)=>pool.queue.add({task,resolve,reject}));
  }
  function cancel(task,error){
    for(const pool of pools.values())for(const row of pool.queue){
      if(row.task===task){pool.queue.delete(row);row.reject(error);}
    }
  }
  return {acquire,cancel};
}
