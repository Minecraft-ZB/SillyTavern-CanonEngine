// One controller per confirmed run. Counts *attempts* independently of saved
// fragments. No unbounded retries. Draining a queue never cancels an in-flight save.
export type Stage='extract'|'review'|'scout';
export const stageName={extract:'提取',review:'终审',scout:'粗读'};
export type Policy={calls:number;rpm:number;usd:number;retries:number;split:boolean;timeout:number};
export type LaneState={active:number;max:number;limit:number;good:number;last:string;consecutive:number;cool:number};
export const truncated=(s:string)=>/答复被截断|输出被截断|finish_reason.{0,5}length/i.test(s);
const limited=(s:string)=>/429|限流|rate.limit|too many requests/i.test(s);
const transient=(s:string)=>limited(s)||/超时|timeout|HTTP 5\d\d|failed to fetch|network error/i.test(s);
export class Pause extends Error {}
export function positive(n:number){
  if(!Number.isSafeInteger(n)||n<1)throw Error('同时处理的组数必须是正整数。');
  return n;
}
export function allowance(base:number,limit:number,extra:boolean){
  return limit||base+(extra?Math.max(6,Math.ceil(base/2)):0);
}
export class AtlasRun{
  readonly lanes:Record<Stage,LaneState>;
  private stamps:number[]=[];
  private wake=new Set<()=>void>();
  attempted=0;errors=0;splits=0;retries=0;spent=0;unknown=0;reason='';
  readonly log:string[]=[];
  readonly audits:string[]=[];
  constructor(readonly policy:Policy,readonly signal:AbortSignal,counts:Record<Stage,number>,readonly change:()=>void=()=>{}){
    const lane=(n:number)=>({max:positive(n),limit:n,active:0,good:0,last:'',consecutive:0,cool:0});
    this.lanes={extract:lane(counts.extract),review:lane(counts.review),scout:lane(counts.scout)};
    positive(policy.calls);
    if(!Number.isSafeInteger(policy.rpm)||policy.rpm<0||!Number.isFinite(policy.usd)||policy.usd<0||
      !Number.isSafeInteger(policy.retries)||policy.retries<0||policy.retries>5||!Number.isInteger(policy.timeout)||policy.timeout<1||policy.timeout>86400)
      throw Error('请检查请求次数、费用、等待时间或重试设置。');
  }
  pause(reason:string){
    if(!this.reason)this.reason=reason;
    for(const fn of this.wake)fn();
    this.change();
  }
  check(){
    this.signal.throwIfAborted();
    if(this.reason)throw new Pause('已暂停 · '+this.reason+'。已保存的结果可复用，调整设置后再次开始。');
  }
  charge=(amount:number|null)=>{
    if(amount==null||!Number.isFinite(amount)||amount<0){
      this.unknown++;
      if(this.policy.usd)this.pause('模型没有返回可核对的金额，已停止派发');
    }else{
      this.spent+=amount;
      if(this.policy.usd&&this.spent>=this.policy.usd)this.pause('累计金额已到提醒线');
    }
    this.change();
  };
  private wait(ms:number){
    return new Promise<void>(resolve=>{
      const done=()=>{clearTimeout(timer);this.signal.removeEventListener('abort',done);this.wake.delete(done);resolve();};
      const timer=setTimeout(done,ms);
      this.wake.add(done);this.signal.addEventListener('abort',done,{once:true});
    });
  }
  private enter(lane:LaneState){
    this.check();
    if(this.attempted>=this.policy.calls){this.pause('已到本轮请求次数上限');this.check();}
    const now=Date.now(),rpm=this.policy.rpm;
    while(this.stamps.length&&now-this.stamps[0]>=60000)this.stamps.shift();
    const delay=Math.max(lane.cool-now,rpm&&this.stamps.length>=rpm?this.stamps[0]+60000-now:0);
    if(delay>0||lane.active>=lane.limit)return this.wait(delay||250);
    if(rpm)this.stamps.push(now);
    lane.active++;this.attempted++;this.change();return;
  }
  split(){this.splits++;this.change();}
  async call<T>(stage:Stage,group:string,fn:()=>Promise<T>):Promise<T>{
    const lane=this.lanes[stage];
    for(let attempt=0;;attempt++){
      // Dispatch in the same turn as the reservation. A competing job can
      // hit the cap, but must not cancel the last already-counted request.
      for(let wait=this.enter(lane);wait;wait=this.enter(lane))await wait;
      const number=this.attempted;
      if(stage==='review'){this.audits.push('请求 #'+number+' · '+group);this.change();}
      try{
        this.check();
        const result=await fn();
        this.signal.throwIfAborted();
        lane.last='';lane.consecutive=0;
        if(++lane.good>=4){lane.limit=Math.min(lane.limit+1,lane.max);lane.good=0;}
        return result;
      }catch(e){
        this.signal.throwIfAborted();
        if(e instanceof Pause)throw e;
        const msg=String((e as Error)?.message||'请求失败');
        const kind=truncated(msg)?'输出截断':limited(msg)?'接口限流':msg.replace(/\d+/g,'#').slice(0,80);
        this.errors++;lane.good=0;
        lane.consecutive=lane.last===kind?lane.consecutive+1:1;lane.last=kind;
        this.log.push('请求 #'+number+' · '+stageName[stage]+' · '+group+(attempt?' · 重试 '+attempt:'')+' · '+msg.slice(0,500));
        if(limited(msg)){
          lane.limit=Math.max(1,Math.floor(lane.limit/2));
          lane.cool=Date.now()+Math.min(30000,1000*2**attempt);
        }
        if(lane.consecutive>=5)this.pause(stageName[stage]+'连续 5 次出现同类错误 · '+kind);
        if(this.reason||!transient(msg)||attempt>=this.policy.retries)throw e;
        this.retries++;
      }finally{lane.active--;this.change();}
      await this.wait(Math.min(15000,1000*2**attempt));
    }
  }
}
