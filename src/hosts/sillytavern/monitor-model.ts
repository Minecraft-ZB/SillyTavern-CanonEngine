import { ENGINE_RELEASE, diagnosticReport, redactDiagnostic, type MonitorStart, type MonitorFinish, type MonitorResult, type MonitorSink } from '../../core';
import { t } from '../../core';

export type State=MonitorResult|'pending';
export interface Step {key:string; at:number; ms?:number; attempt?:number; budget?:number; state:State; detail?:string}
// Short event labels are for the open page only. Keep them out of both reports and browser storage.
const captions=new WeakMap<Step,string>();
export const caption=(step:Step)=>captions.get(step);
export interface Usage {model?:string; input?:number; output?:number; usd?:number; estimated?:boolean; cached?:number; error?:string}
export interface Call extends Usage {key:string; at:number; ms?:number}
export interface Entry extends MonitorStart {
  version:string; outcome:string; steps:Step[]; calls:Call[]; ended?:number; stop?:string; reason?:string;
  notes:string[]; diagnosis?:string; revisionAfter?:number; metrics?:string;
}
const labels:Record<string,string>={
  alignment:'AI 核对剧情',alignment_first:'按场景比对原作与本局',alignment_check:'复核剧情疑点',
  studio:'世界线整理',studio_ai:'分段提取事件',studio_check:'核对事件与原文',
  card_bridge:'读取原卡变量',studio_time:'检修事件时间',atlas_scout:'AI 粗读未定资料',atlas_extract:'世界书专项提取',atlas_review:'世界书独立终审',atlas_check:'核对世界书片段',
  work_route:'工作台工具模式',work_tools:'接收工具请求',work_evidence:'定位资产依据',work_result:'检查答复与提案',
  assets:'本局资产核对',
  lane_plan:'分配专项与预算',lane_promise:'约定与伏笔',lane_relation:'人物关系',lane_scene:'地点与场景',lane_assets:'物品与交易',db_parents:'直接前因补查',
  work_query:'工作台查询',work_preview:'预演改动',work_ai:'工作台 AI 分析',work_read:'查阅本局资料',work_propose:'工具提交提案',work_save:'工作台写入',work_backup:'保存撤销快照',work_undo:'工作台撤销',
  settle:'等候酒馆写入玩家消息', phase_profile:'核对玩家人设', phase_reconcile:'对齐消息与存档',
  phase_plan:'规划本轮剧情', phase_context:'准备模型上下文', phase_leap:'时间跳跃', phase_commit:'准备提交世界线',
  phase_adjudicate:'裁定剧情结果', retrieve:'查找引用与因果', assemble:'组装正文记忆包',
  world_update:'更新世界线与事件账本', post_commit:'检查回合影响', save:'保存并读回确认',
  db_read:'核对数据库与分支', db_sync:'同步数据库索引', terms:'识别人物与检索词', select:'按相关性和知情范围筛选',
  credential:'核对协作连接', lane_world:'本局事件检索', lane_memory:'人物记忆检索',lane_archive:'较早公开事件',
  protect:'保护重要记忆', reduce:'精简正文记忆包', review_reduce:'精简审核记忆包', delivery:'核对正文请求',
  recall:'记忆协作', probe:'专项试跑',local:'仅查数据库', skip:'专项模型召回', input:'读取本轮输入', operation:'执行回合',
  gate:'检查正文与剧情规则',stream_retry:'流式请求回退',review_lookup:'复查事件与因果',reconcile_save:'保存整理后的消息',
  empty_retry:'空回复重试',backup:'切换备用连接',verify_save:'酒馆写入与读回校验',
  vector_recall:'语义向量召回',vector_index:'语义向量索引',
};
export function label(k:string){const text=t('step_'+k);return labels[k]||(text==='step_'+k?k:text);}
export const states:Record<State,string>={ok:'通过',retry:'重试',fixed:'已修正',failed:'失败',blocked:'未通过',pending:'进行中',skipped:'已跳过',fallback:'已回退',cancelled:'已中止'};
export const opName=(op:string)=>({normal:'剧情回合',continue:'续写',regenerate:'重新生成',swipe:'切换回复',local:'本地查库',probe:'协作试跑',rebuild:'存档核对',save:'重试保存',ui:'界面操作'} as Record<string,string>)[op]||label(op);
export const duration=(ms:number)=>ms<1000?Math.max(0,Math.floor(ms))+' ms':ms<60000?(ms/1000).toFixed(1)+' 秒':Math.floor(ms/60000)+' 分 '+Math.floor(ms/1000)%60+' 秒';
export const clean=(s:string)=>redactDiagnostic(String(s)).replace(/(?:["']?(?:secret_id|proxy_password|x-api-key|apiKey|client_secret|session_token|access_token|cookie)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}]+)/gi,'[凭据已隐藏]').replace(/\b[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b/g,'[凭据已隐藏]').replace(/\bpk[-_][a-z0-9_-]{12,}\b/gi,'[凭据已隐藏]');
export const issue=(s:Step)=>['retry','failed','blocked','fallback'].includes(s.state);
export type ProgressOrder='focus'|'start'|'duration';
export function progressGroup(s:Step){
  if(s.state==='pending')return 0;
  if(s.state==='failed'||s.state==='blocked')return 1;
  if(issue(s)||s.state==='fixed')return 2;
  return 3;
}
// Sort references, never the log. Step numbers link the screen, export and drill-down.
export function progressRows(e:Entry,order:ProgressOrder,now=Date.now()){
  const rows=e.steps.map((s,i)=>({s,i,group:progressGroup(s),elapsed:s.ms??Math.max(0,(e.ended??now)-e.started-s.at)}));
  return rows.sort((a,b)=>{
    const start=a.s.at-b.s.at||a.i-b.i;
    if(order==='start')return start;
    if(order==='duration')return b.elapsed-a.elapsed||start;
    if(a.group!==b.group)return a.group-b.group;
    if(a.group===1&&e.stop)return Number(b.s.key===e.stop)-Number(a.s.key===e.stop)||-start;
    return -start;
  });
}
export function historyKind(op:string){
  if(['normal','regenerate','swipe','continue'].includes(op))return '剧情';
  if(op.startsWith('work_')||op==='studio'||op==='alignment')return '工作台';
  if(['probe','local','db_sync'].includes(op))return '检索';
  return '维护';
}
// These are positions in a generation, not a percentage. Repair may return to writing.
export function generationStage(e?:Entry){
  if(!e||e.ended||historyKind(e.op)!=='剧情')return;
  const key=e.steps.filter(s=>s.state==='pending').at(-1)?.key||e.steps.at(-1)?.key||'';
  if(/^(db_sync|post_commit|world_update|save|publish|phase_commit|verify_save)$/.test(key))return 4;
  if(/^(gate|evaluate|review_|phase_adjudicate|adjudicate)/.test(key))return 3;
  if(/^(draft|repair|delivery|reduce)$/.test(key))return 2;
  if(/^(phase_context|retrieve|assemble|recall|vector_recall|lane_|db_read|db_parents|terms|select|assets|card_bridge|protect|credential)/.test(key))return 1;
  return 0;
}
export function firstIssue(e:Entry){
  let idx=-1;
  e.steps.forEach((s,i)=>{
    if(!issue(s))return;
    if(idx<0||s.at+(s.ms??0)<e.steps[idx].at+(e.steps[idx].ms??0))idx=i;
  });
  return idx>=0?idx:e.steps.findIndex(s=>s.state==='fixed');
}
export const stopped=(e:Entry)=>e.outcome==='failed';
export function outcome(e:Entry){
  if(!e.ended)return '运行中';
  if(stopped(e))return '失败';
  if(e.outcome==='cancelled'||e.outcome==='stale')return e.outcome==='stale'?'对话已切换':'已取消';
  if(e.op==='alignment')return e.steps.some(issue)?'核对结束 · 有异常':'核对结束';
  if(e.op==='studio')return '整理完成 · 仅草稿';
  if(e.op==='work_query')return e.steps.some(s=>s.key==='work_propose'&&s.state==='ok')?'等待确认 · 未写入':'查询结束 · 无提案';
  if(e.op==='work_preview')return e.steps.some(s=>s.key==='work_preview'&&s.state==='skipped')?'预演暂停 · 未写入':'预演通过 · 未写入';
  if(e.op==='work_save'||e.op==='work_undo')return (e.op==='work_save'?'写入成功':'已撤销')+
    (e.steps.some(s=>s.key==='db_sync'&&s.state!=='ok')?' · 索引待同步':'');
  if(e.op==='db_sync')return '索引已核对';
  return e.steps.some(issue)?'完成 · 有异常':e.steps.some(s=>s.state==='fixed')?'完成 · 有修正':'已完成';
}
export function isTagOrThinkingIssue(e?:Entry){
  if(!e)return false;
  return e.steps.some(s=>issue(s)&&/thinking marker|own reasoning|engine_label_in_prose|leaks internal|预设标签|额外忽略标签/i.test(s.detail||'')||(s.key==='gate'&&s.state==='blocked'));
}
export function humanizeDetail(detail?:string){
  if(!detail)return '';
  let out=detail;
  if(/own reasoning of its writer|thinking marker/i.test(out)){
    out='【思考标签误入正文】回复里残留了未剥离的思考块（如 <think>），触发了系统拦截。请检查预设格式，或在「提示词管理」启用「协作叙事」并核对标签。\n原信息：'+out;
  }else if(/engine_label_in_prose|leaks internal/i.test(out)){
    out='【正文出现未识别的外部标签】审核模型把正文外的面板/思路标签当成了系统提示泄露。如果这是世界书或预设自带标签，请去「提示词管理 → 正文与状态栏标签 → 额外忽略标签」加入该标签名。\n原信息：'+out;
  }
  const sameLen=out.match(/原文\s*(\d+)\s*字符\s*·\s*实际送审\s*(\d+)\s*字符/);
  if(sameLen&&sameLen[1]===sameLen[2]&&Number(sameLen[1])>2000&&/blocked|未通过|思考|标签|reasoning|engine_label/i.test(out)){
    out+='\n提示：原文长度与送审长度完全一致，说明预设面板未被剥离（常见原因是预设末尾多写了闭合标签，或正文未包在已识别标签内）。';
  }
  return out;
}
export function reasonHelp(s:Step){
  const d=s.detail||'';
  if(s.key.startsWith('vector_')||/\bvector_(?:timeout|rate_limit|auth|cors|mixed_content)\b/i.test(d)){
    if(/vector_mixed_content|mixed_content|混合内容|https[^\n]*http(?!s)|http(?!s)[^\n]*https/i.test(d))
      return '当前页面是 HTTPS，浏览器会拦截直接访问局域网 HTTP 向量接口。请改用 HTTPS 向量地址或本机 127.0.0.1 / localhost；本轮已自动回退常规检索，不会卡住对话。';
    if(/vector_auth|\bauth\b|401|403|密钥|鉴权|无权限|未配置/i.test(d))
      return '语义向量接口密钥无效、未填写或无权限，请到「世界织机 → 语义向量召回」核对本机密钥与通道权限（请勿分享密钥）；本轮已自动回退常规检索，不会卡住对话。';
    if(/vector_rate_limit|rate[_ -]?limit|429|限流|频控|配额/i.test(d))
      return '语义向量接口触发 429 限流或配额不足。建议稍后重试，或改用付费稳态通道；本轮已自动回退常规检索，不会卡住对话。';
    if(/vector_timeout|timeout|timed out|超时|504|aborted/i.test(d))
      return '语义向量请求超时。为避免拖慢生成，本轮已自动回退常规检索，不会卡住对话；如频繁超时请检查网络或服务商状态。';
    if(/vector_cors|cors_or_network|cors|跨域|ollama_origins|failed to fetch|network/i.test(d))
      return '向量接口被浏览器跨域（CORS）拦截或网络不可达。本地 Ollama 请先设置 OLLAMA_ORIGINS=* 后重启，远程接口请检查跨域或反代配置；本轮已自动回退常规检索，不会卡住对话。';
    if(/bad_request|400|422|dimensions|维度|config/i.test(d))
      return '语义向量接口参数不兼容或配置不完整（例如部分模型不支持自定义 dimensions 维度）。请核对模型名与维度设置并先测试连接；本轮已自动回退常规检索，不会卡住对话。';
    return '语义向量步骤已自动回退常规检索，不会卡住对话。可到「世界织机 → 语义向量召回」检查接口配置并测试连接。';
  }
  if(s.key.startsWith('alignment')&&/超时|请求失败|取消/.test(d))
    return '已发出的请求可能计费，插件不会自动重发。请先核对服务商记录。';
  if(s.key==='db_sync'&&/存档已保存/.test(d))return '本批已经保存。请在工作台点「仅重试同步」，无需再次提交提案。';
  if(s.key==='save'||s.key==='publish'||s.key==='reconcile_save'||s.key==='verify_save')return '先保留当前页面，检查酒馆存储与连接。保存失败时先重试保存。';
  if(/401|403|密钥|鉴权/.test(d))return '检查该步骤所用连接和密钥权限。请勿分享密钥。';
  if(/429|rate.limit/i.test(d))return '供应商限流。等候后重试，查看并发与配额。';
  if(/timeout|timed out|超时|504/i.test(d))return '查看这一项的等待时间、超时设置和服务商状态。';
  if(s.key.startsWith('work_')&&/预设|工具|结构化/.test(d))return '检查工作台的工具模式。正文预设可能把工具请求转成了文字，可选择兼容工具后手动重试。';
  if(s.key.startsWith('db_'))return '核对检查点、存档版本及数据库服务。未对齐时保留原上下文。';
  if(s.key==='gate')return '核对审稿标记和实际送审长度，检查预设标签是否被当作正文。';
  if(/schema|json|格式|编号/i.test(d))return '检查返回格式和字段约束，查看后续是否已经自动修正。';
  return '按时间顺序查看相邻步骤，区分最早的异常和最终停止原因。';
}
export const amount=(n?:number)=>n==null||!Number.isFinite(n)?'未返回':n.toLocaleString('zh-CN');
export const money=(n?:number)=>n==null||!Number.isFinite(n)?'费用未返回':'$'+n.toFixed(6);
export function describeCall(c:Call) {
  return [c.model||'模型未返回',c.ms==null?'等待响应':duration(c.ms),
    '输入 '+amount(c.input),'输出 '+amount(c.output),c.cached!=null?'缓存 '+amount(c.cached):'',(c.estimated&&c.usd!=null&&Number.isFinite(c.usd)?'估算 ':'')+money(c.usd),c.error].filter(Boolean).join(' · ');
}
export function report(e:Entry){
  const first=firstIssue(e);
  const lines=['世界织机 '+e.version+' · 检查点运行诊断 v2',opName(e.op)+' · '+outcome(e)+' · '+new Date(e.started).toISOString(),
    '操作 '+e.id+' · 已耗时 '+duration((e.ended??Date.now())-e.started),
    '存档版本 '+e.revision+' → '+(e.revisionAfter??'—')+' · 初始消息 '+e.messages+' · 历史包版本 '+e.pack,
    e.stop?'停止位置 '+label(e.stop)+' ['+e.stop+']':'',e.reason?'停止原因 '+e.reason:'',
    first>=0?(e.steps[first].state==='fixed'?'首次修正 #':'首次异常 #')+(first+1)+' '+label(e.steps[first].key)+' · '+states[e.steps[first].state]+'\n'+(e.steps[first].detail||''):'',
    e.limits?'限制 '+JSON.stringify(e.limits):'','执行顺序（相对开始时间，步骤可重叠）'];
  e.steps.forEach((s,i)=>lines.push('#'+(i+1)+' +'+s.at+'ms '+label(s.key)+' ['+s.key+']'+(s.attempt?' 第'+s.attempt+'次':'')+' · '+states[s.state]+' · '+(s.ms==null?'尚未结束':s.ms+'ms')+(s.budget?' · max_tokens='+s.budget:'')+(s.detail?'\n  '+s.detail:'')));
  if(e.calls.length)lines.push('逐次模型请求（缺失用量不计入总数）',...e.calls.map(c=>'+'+c.at+'ms '+label(c.key)+' · '+describeCall(c)));
  lines.push(e.metrics||'',...e.notes,e.diagnosis?'附录 · 原引擎错误记录（步骤编号独立）':'',e.diagnosis||'','本机生成。已过滤常见凭据与链接，错误引文可能含剧情，分享前请核对。');
  return clean(lines.filter(Boolean).join('\n'));
}

export class Recording implements MonitorSink {
  readonly entry:Entry;
  constructor(start:MonitorStart,private notify:()=>void){
    this.entry={...start,version:ENGINE_RELEASE,pack:clean(start.pack),steps:[],outcome:'pending',calls:[],notes:[]};
  }
  private changed(){try{this.notify();}catch{ /* UI must never block a turn */ }}
  private stepsByFinish=new WeakMap<object,Step>();
  begin(key:string,attempt?:number,budget?:number){
    const e=this.entry;
    const step:Step={key,attempt,budget,at:Date.now()-e.started,state:'pending'};
    if(!e.ended){e.steps.push(step);this.changed();}
    const finish=(state:MonitorResult,detail?:string)=>{
      if(e.ended||step.state!=='pending')return;
      step.state=state;step.ms=Math.max(0,Date.now()-e.started-step.at);
      if(detail)step.detail=clean(detail);
      this.changed();
    };
    this.stepsByFinish.set(finish,step);
    return finish;
  }
  add(key:string,state:MonitorResult,detail?:string){this.begin(key)(state,detail);}
  showLocally(key:string,text:string,finish?:object){
    const step=finish?this.stepsByFinish.get(finish):this.entry.steps.find(s=>s.key===key&&s.state==='pending');
    if(step&&text&&!this.entry.ended)captions.set(step,clean(text));
  }
  request(key:string,model?:string){
    const e=this.entry;
    const call:Call={key,at:Date.now()-e.started,model:model?clean(model).slice(0,120):undefined};
    if(!e.ended){e.calls.push(call);this.changed();}
    return (info:Usage)=>{
      if(call.ms!=null)return;
      call.ms=Math.max(0,Date.now()-e.started-call.at);
      call.model=info.model?clean(info.model).slice(0,120):call.model;
      if(info.error)call.error=clean(info.error);
      if(info.estimated&&info.usd!=null&&Number.isFinite(info.usd))call.estimated=true;
      for(const k of ['input','output','cached','usd'] as const)if(Number.isFinite(info[k]))call[k]=info[k];
      if(!e.ended&&info.error?.includes('转普通请求'))this.add('stream_retry','retry',info.error);
      this.changed();
    };
  }
  finish(end:MonitorFinish){
    const e=this.entry;
    if(e.ended)return;
    e.ended=Date.now();e.outcome=end.outcome;e.revisionAfter=end.revision;
    e.stop=end.where;e.reason=end.reason?clean(end.reason):undefined;
    const unfinished=e.steps.filter(s=>s.state==='pending');
    const culprit=end.outcome==='failed'?(unfinished.find(s=>s.key===end.where)||unfinished.at(-1)):undefined;
    for(const s of unfinished){
      s.state=s===culprit?'failed':'cancelled';s.ms=Math.max(0,e.ended-e.started-s.at);
      if(s===culprit)s.detail=e.reason;
    }
    if(stopped(e)&&!e.steps.some(s=>s.state==='failed'||s.state==='blocked'))e.steps.push({key:end.where||'operation',at:e.ended-e.started,ms:0,state:'failed',detail:e.reason});
    e.notes=end.notes.map(clean);
    if(end.usage){
      const u=end.usage;
      e.metrics='原引擎汇总（不含协作） · '+u.calls+' 次 · 输入 '+u.input+' · 输出 '+u.output+' · 未返回用量 '+u.unreported+' · 已知费用 '+money(u.costUsd)+' · 未返回费用 '+(u.costUnreported??'—')+' 次';
      e.notes.push(...(u.backup||[]).map(s=>'备用连接 '+clean(s)));
      if(!e.calls.length)for(const [key,stats] of Object.entries(u.byTask||{}))
        e.notes.push(label(key)+' · '+stats.calls+' 次 · 输入 '+stats.input+' · 输出 '+stats.output);
    }
    if(end.diagnosis)e.diagnosis=clean(diagnosticReport({status:'error',diagnostic:end.diagnosis}));
    this.changed();
  }
}
