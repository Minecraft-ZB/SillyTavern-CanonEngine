// One controller per confirmed run. Counts *attempts* independently of saved
// fragments. No unbounded retries. Draining a queue never cancels an in-flight save.
export type Stage='extract'|'review'|'scout';
export const stageName={extract:'提取',review:'终审',scout:'粗读'};
export type Status=((phase:'等待返回'|'模型处理中'|'解析结果'|'验证结果')=>void)&{request?:number;group?:string;units?:string[];check?:boolean;repair?:string};
export type Policy={calls:number;rpm:number;usd:number;retries:number;split:boolean;timeout:number};
export type LaneState={active:number;max:number;limit:number;good:number;last:string;consecutive:number;cool:number};
export const truncated=(s:string)=>/答复被截断|输出被截断|finish_reason.{0,5}length/i.test(s);
const limited=(s:string)=>/(?:^|HTTP\s*|status[:\s]+)429\b|限流|rate.limit|too many requests/i.test(s);
const transient=(s:string)=>limited(s)||/超时|timeout|HTTP 5\d\d|failed to fetch|network error/i.test(s);
export class Pause extends Error {}
export function positive(n:number){
  if(!Number.isSafeInteger(n)||n<1)throw Error('同时处理的组数必须是正整数。');
  return n;
}
export function allowance(base:number,limit:number,extra:boolean){
  return limit||base+(extra?Math.max(6,Math.ceil(base/2)):0);
}
export type Usage={request?:number;group?:string;stage:Stage;model:string;route:string;ms:number;chars:number;limit?:number;finish:string;format?:'工具参数'|'文字答复'|'结构化文字'|'普通文字'|'未识别到内容';estimated:boolean;usd?:number;
  input?:number;out?:number;reasoning?:number;visible?:number;cached?:number;off:boolean};
export class AtlasRun{
  readonly lanes:Record<Stage,LaneState>;
  private stamps:number[]=[];
  private wake=new Set<()=>void>();
  private wakeAll=()=>{for(const done of this.wake)done();};
  attempted=0;errors=0;splits=0;retries=0;spent=0;unknown=0;reason='';
  // Only the server's world-book reader opts into format corrections. The
  // returned instruction is generated locally, never taken from a reply.
  retryFormat?:(status:Status,reason:string)=>string|undefined;
  readonly log:string[]=[];
  readonly audits:string[]=[];
  readonly receipts:string[]=[];
  readonly active=new Map<number,{label:string;start:number;phase:string}>();
  checkTotal=0;checkDone=0;checkFailed=0;
  merging='';
  partial=0;plain=0;structured=0;
  activity(){
    const now=Date.now();
    return [...this.active].map(([id,x])=>'#'+id+' · '+x.label+' · '+x.phase+' · '+Math.floor((now-x.start)/1000)+' 秒');
  }
  toolReplies=0;textReplies=0;emptyReplies=0;
  input=0;out=0;thinking=0;visible=0;usageCount=0;details=0;estimated=0;ignored=0;cached=0;checks=0;added=0;
  record=(r:Usage)=>{
    const {stage,model,route,ms,chars,limit,finish,input,out,reasoning,visible,cached,usd}=r;
    if(r.format==='工具参数')this.toolReplies++;
    else if(r.format==='普通文字'||r.format==='结构化文字'||r.format==='文字答复'){
      this.textReplies++;
      if(r.format==='普通文字')this.plain++;
      if(r.format==='结构化文字')this.structured++;
    }
    else if(r.format)this.emptyReplies++;
    if(input!=null||out!=null)this.usageCount++;
    if(visible!=null&&reasoning!=null)this.details++;
    this.input+=input??0;this.out+=out??0;this.thinking+=reasoning??0;this.visible+=visible??0;this.cached+=cached??0;
    if(r.estimated)this.estimated++;
    if(r.off&&reasoning)this.ignored++;
    this.receipts.push([r.request?'请求 #'+r.request+' · '+stageName[stage]+' · '+r.group:stageName[stage],model,route,ms+'ms','发送前 '+chars+' 字符','上限 '+(limit||'随连接'),
      '输入 '+(input??'?')+' · 输出 '+(out??'?')+'（推理 '+(reasoning??'?')+' · 答复 '+(visible??'?')+'）',
      r.format?finish+' · '+r.format:finish,usd==null?'无报价':(r.estimated?'估算 ':'')+'$'+usd.toFixed(6)].join(' · '));
    this.change();
  };
  usage(){
    return (this.receipts.length?'收到工具参数 '+this.toolReplies+' 次 · 文字答复 '+this.textReplies+' 次 · 未识别到内容 '+this.emptyReplies+' 次\n其中结构化文字 '+this.structured+' 次 · 普通文字 '+this.plain+' 次\n':'')+
      '已报 Token · 输入 '+this.input+' · 输出 '+this.out+' · 已报缓存命中 '+this.cached+'（'+this.usageCount+' 次有用量）'+
      '\n其中 '+this.details+' 次有明细 · 推理 '+this.thinking+' · 答复 '+this.visible+
      (this.estimated?' · '+this.estimated+' 次按内置价格估算':'')+(this.ignored?'\n注意 · 请求关闭推理后仍有 '+this.ignored+' 次报告推理用量，请检查模型和连接。':'')+
      (this.checks?'\n补查 '+this.checks+' 组 · 新增 '+this.added+' 项':'');
  }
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
    this.wakeAll();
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
      const done=()=>{
        clearTimeout(timer);this.wake.delete(done);
        if(!this.wake.size)this.signal.removeEventListener('abort',this.wakeAll);
        resolve();
      };
      const timer=setTimeout(done,ms);
      this.wake.add(done);
      if(this.wake.size===1)this.signal.addEventListener('abort',this.wakeAll,{once:true});
      if(this.signal.aborted||this.reason)done();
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
  async call<T>(stage:Stage,group:string,fn:(status:Status)=>Promise<T>):Promise<T>{
    const lane=this.lanes[stage];
    let repair:string|undefined;
    for(let attempt=0;;attempt++){
      // Dispatch in the same turn as the reservation. A competing job can
      // hit the cap, but must not cancel the last already-counted request.
      for(let wait=this.enter(lane);wait;wait=this.enter(lane))await wait;
      const number=this.attempted;
      const item={label:stageName[stage]+' · '+group,start:Date.now(),phase:'等待返回'};
      this.active.set(number,item);
      const status:Status=phase=>{if(this.active.has(number)&&item.phase!==phase){item.phase=phase;this.change();}};
      status.request=number;status.group=group;
      if(repair)status.repair=repair;
      this.change();
      if(stage==='review'){this.audits.push('请求 #'+number+' · '+group);this.change();}
      try{
        this.check();
        const result=await fn(status);
        this.signal.throwIfAborted();
        lane.last='';lane.consecutive=0;
        if(++lane.good>=4){lane.limit=Math.min(lane.limit+1,lane.max);lane.good=0;}
        return result;
      }catch(e){
        this.signal.throwIfAborted();
        if(e instanceof Pause)throw e;
        const msg=String((e as Error)?.message||'请求失败');
        const kind=truncated(msg)?'输出截断':limited(msg)?'接口限流':msg.replace(/\d+/g,'#').slice(0,80);
        const canRetry=!this.reason&&attempt<this.policy.retries&&this.attempted<this.policy.calls;
        const correction=canRetry?this.retryFormat?.(status,msg):undefined;
        this.errors++;lane.good=0;
        // Dozens of HTTP 429s can arrive together for the same burst.
        // Apply backpressure once per cooldown, not once per response.
        const newFault=!correction&&(!limited(msg)||Date.now()>=lane.cool);
        if(newFault){lane.consecutive=lane.last===kind?lane.consecutive+1:1;lane.last=kind;}
        this.log.push('请求 #'+number+' · '+stageName[stage]+' · '+group+(attempt?' · 重试 '+attempt:'')+' · '+(/解析|验证/.test(item.phase)?'验证失败':item.phase)+' · '+msg.slice(0,500));
        if(limited(msg)&&newFault){
          lane.limit=Math.max(1,Math.floor(lane.limit/2));
          lane.cool=Date.now()+Math.min(30000,1000*2**attempt);
        }
        if(/Luker 实时通道未就绪|仅收到 Luker 任务回执/.test(msg))this.pause(msg);
        if(lane.consecutive>=5)this.pause(stageName[stage]+'连续 5 次出现同类错误 · '+kind);
        if(this.reason||!canRetry||!correction&&!transient(msg))throw e;
        if(correction)repair=correction;
        this.retries++;
        // A definite, malformed response is safe to correct immediately.
        // The next attempt still passes through enter(), including RPM,
        // pause, per-lane concurrency and the shared request allowance.
        if(correction)continue;
      }finally{this.active.delete(number);lane.active--;this.change();}
      await this.wait(Math.min(15000,1000*2**attempt));
    }
  }
}
