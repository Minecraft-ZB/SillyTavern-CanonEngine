import {defaultChannel,modes,reviewOverhead,type Channels,type Effort} from './atlas-channel';
import {clean} from './monitor-model';
import {stageName,type Stage,allowance,type Policy} from './atlas-run';
import {ensureFeedbackStyle,setFieldError} from './ui-feedback';

export const parameters={
  parallel:['提取同时几组',3,'同时让几组原文去提取资料。越大越快，也更容易遇到接口限流。先试 3 组。'],
  audit:['同时发几批终审',2,'填 2 表示允许两个终审请求同时运行。与每批包含多少组分开调。共用连接时还要加上提取请求。'],
  merge:['每次终审最多合并几组',4,'填 4 会尽量让模型一次核对 4 组，填 1 恢复逐组终审。原文或提取结果太长时会少装几组。'],
  reviewChars:['每批终审输入预算（字符）',48000,'限制插件交给终审的提示词、原文、候选资料和关联摘要总长度。按字符估算，连接另加的内容不在内。单段仍过长会留待补审。'],
  workers:['粗读同时几组',3,'只影响 AI 粗读，建议先用 3 组。有些接口会拒绝同时发来的大量请求。'],
  limit:['这轮最多处理几组',12,'这里算原始提取组，合审不会减少选中的组数。16 组每批合审 4 组，放得下时只需 4 次终审。'],
  round:['这轮最多粗读几组',12,'只读没有确定时间的资料，一组通常发一次。选择全部也要遵守请求上限。'],
  output:['提取输出上限',0,'留空或填 0 不指定上限。接口仍可能限制长度，内部推理也可能占用输出。'],
  reviewOutput:['终审输出上限',0,'留空或填 0 由连接决定。多组一起审核时需留出核对意见的空间。'],
  scoutOutput:['粗读输出上限',0,'留空或填 0 不指定上限。手填时单位是模型计量文字的 Token。'],
  timeout:['等待秒数',300,'每次请求单独计时。到时会尝试中止，已发出的请求仍可能收费。最长 86400 秒。'],
  retries:['临时故障重试次数',2,'临时故障最多重试 5 次。接入同步时，断线或超时会先隔离，防止重复计费。开启后，终审漏答或编号有误的片段还会单独补审一次。填 0 不重试。截断另用拆分处理。'],
  rpm:['每分钟最多请求',0,'提取和终审共享这一额度。填 0 不额外限速。若接口规定每分钟 60 次，可先填 50。'],
  calls:['本轮请求次数上限',0,'提取、终审、拆分和重试都算一次。填 0 自动计算，发送前会列出最多几次。达到上限就暂停。'],
  usd:['费用暂停线 (USD)',0,'填 0 不检查金额。按已收到的报价或估算暂停。开着时遇到不报金额的连接也会暂停。已发请求可能让总额超出。'],
} as const;
type Key=keyof typeof parameters;
function number(k:Key){
  const [title,value,text]=parameters[k];
  const min=['output','reviewOutput','scoutOutput','retries','rpm','calls','usd'].includes(k)?0:1;
  return `<label>${title}<input id="at-${k}" type="number" inputmode="${k==='usd'?'decimal':'numeric'}" min="${min}" step="${k==='usd'?'any':'1'}" value="${/output/i.test(k)?'':value}" placeholder="随连接" data-hint="${text}" aria-label="${title}"></label>`;
}
const pair=(a:Key,b:Key)=>`<div class="ws-pair">${number(a)}${number(b)}</div>`;
export function limits(scout=false){
  const k=scout?'round':'limit';
  return `<div class="at-group">
    <strong>${scout?'AI 粗读 · 速度与范围':'精读与终审 · 速度与范围'}</strong>
    ${scout?pair('workers','scoutOutput'):pair('parallel','audit')+pair('merge','reviewChars')}
    <small>${scout?'仅影响粗读。输出留空或填 0，不额外限定。':'合并管一次看多少组，同时发几批管速度。优先合审相关资料，放不下就少装。填 1 可逐组审。共用连接时，提取和终审的并发会相加。'}</small>
    <div class="ws-pair at-round">${number(k)}<label class="at-tick"><input type="checkbox" id="at-${k}All">全部待处理组</label></div>
    <small>组数管这次总量，同时几组管速度。逐段精读时，每组是一段原文。</small>
    ${scout?'':pair('output','reviewOutput')+'<small>留空或填 0 不额外限定。手动填写时单位为 Token，可能包含内部推理。接口仍有默认上限，调大可能增加费用。</small>'}
    <div class="ws-audit" id="${scout?'at-coverage':'at-cost'}"></div>
    </div>`;
}
const stages:Stage[]=['extract','review','scout'];
export const channelPanel=`<div class="at-group at-channel">
  <strong>仅用于世界解析</strong>
  <label class="at-tick"><input id="at-isolate" type="checkbox" checked data-hint="只用所选连接的模型和凭据编号，通过本机酒馆单独发送。不会关闭其他插件。">优先使用解析专线</label>
  <small>跟随正文也可单独接收解析结果，包括自定义 Gemini 连接。DeepSeek 默认请求关闭推理。需要酒馆处理代理、限速或特殊参数时仍走酒馆连接。发送前请核对。</small>
  <label class="at-tick"><input id="at-fill" type="checkbox" checked data-hint="写满或可能漏掉剧情时再查一轮，保留第一份结果。会额外计次计费。">补查遗漏剧情和写满的片段</label>
  <small>章节疑似缺少关键转折时也会补查。已确认的资料不变。</small>
  <details><summary>推理强度、前置提示词与工具</summary>
  <small>按环节分别设置。可粘贴文字或导入 TXT、MD、酒馆 JSON 预设。只读系统提示词，不运行宏或脚本。请检查后再发给模型。默认允许工具提交。正文显示 0 字时，结果也可能在工具参数里。模型也可直接返回 JSON。请勿填写凭据。</small>
  ${stages.map(k=>`<div class="at-channel-stage"><label>${stageName[k]} · 推理强度<select id="at-effort-${k}" data-hint="模型和酒馆须支持这种推理方式。跟随正文会沿用正文连接。">${Object.entries(modes).map(([v,name])=>'<option value="'+v+'">'+name+'</option>').join('')}</select></label>
    <label>${stageName[k]} · 前置提示词<textarea id="at-prefix-${k}" rows="3" placeholder="选填，粘贴纯文本预设" data-hint="仅在本环节系统提示前附加文字，不会写进聊天。"></textarea></label>
    <label class="at-file">导入${stageName[k]}预设（可选）<input type="file" accept=".txt,.md,.json" data-import="${k}" data-hint="本机读取后追加到上方输入框。启用同步后，保存的前置文字也会同步。JSON 仅选已启用的系统提示词，请检查后再发送。"></label>
    <label class="at-tick"><input id="at-tools-${k}" type="checkbox" checked data-hint="仅注册一次性结果提交工具。不会调用其他插件工具，也不能操作存档或网络。">允许${stageName[k]}模型调用提交工具</label></div>`).join('')}
  <button data-do="saveChannel" data-hint="平时改动会自动保存。点击可保存当前整套配置，固定本卡设置后将不再跟随全局变化。">保存整套解析设置</button>
  </details></div>`;
export type ChannelPrefs={channels:Channels;fill:boolean};
export function restoreChannels(d:HTMLDialogElement,p?:ChannelPrefs){
  if(!p?.channels)return;
  const get=(k:string)=>d.querySelector<HTMLInputElement>('#at-'+k)!;
  get('isolate').checked=p.channels.extract?.isolated!==false;
  get('fill').checked=p.fill!==false;
  for(const k of stages){
    const c=p.channels[k]??defaultChannel;
    get('prefix-'+k).value=typeof c.prefix==='string'?c.prefix:'';
    get('tools-'+k).checked=c.tools!==false;
    get('effort-'+k).value=Object.hasOwn(modes,c.effort)?c.effort:'default';
  }
}
export const safeguards=`<details class="at-safety"><summary>费用、重试与限速 · 粗读和精读共用</summary>
  <small>每次点开始，单独计算本轮的次数和金额。连续 5 次同类错误会暂停。被限流时先减速，稳定后逐渐提速。</small>
  ${pair('rpm','calls')}${pair('usd','timeout')}
  <small>次数填 0 自动计算，金额和每分钟限速填 0 不启用。费用暂停线不能保证最终账单，已发送的请求仍可能计费。</small>
  ${number('retries')}
  <label class="at-tick"><input type="checkbox" id="at-split" checked>答复被截断时拆小再试</label>
  <small>拆分最多 3 层，临时故障重试最多 5 次。每次尝试都会占用请求额度，可能收费。停下后保留已缓存结果。</small>
  </details>`;
export function validateAtlasField(el:HTMLElement|null|undefined):string{
  if(!el||!el.id)return '';
  if((el as HTMLInputElement).disabled)return '';
  if(el.id.startsWith('at-prefix-')){
    const prefix=(el as HTMLTextAreaElement).value||'';
    if(prefix.trim()&&/\[redacted\]|\[凭据已隐藏\]/i.test(clean(prefix))){
      return '疑似含密钥或凭据，请先移除。';
    }
    return '';
  }
  if(!el.id.startsWith('at-'))return '';
  const key=el.id.slice(3);
  if(!Object.hasOwn(parameters,key))return '';
  const k=key as Key;
  const input=el as HTMLInputElement;
  const min=['output','reviewOutput','scoutOutput','retries','rpm','calls','usd'].includes(k)?0:1;
  if(input.validity?.badInput)return '请输入有效数字。';
  const raw=String(input.value??'').trim();
  if(/output/i.test(k)&&raw==='')return '';
  if(raw==='')return `不能为空（需 ≥ ${min}）。`;
  const n=Number(raw);
  if(!Number.isFinite(n))return '格式不正确，请输入数字。';
  if(n<0)return `不能为负数（需 ≥ ${min}）。`;
  if(n<min)return `不能小于 ${min}。`;
  if(k!=='usd'&&!Number.isSafeInteger(n))return '须填整数，不能含小数。';
  if(k==='timeout'&&n>86400)return '最长 86400 秒（24 小时），请调小。';
  if(k==='retries'&&n>5)return '最多填 5 次，避免重复计费。';
  return '';
}
const attachedValidation=new WeakMap<HTMLDialogElement,()=>void>();
export function attachInlineValidation(d:HTMLDialogElement):()=>void{
  const existing=attachedValidation.get(d);
  if(existing)return existing;
  ensureFeedbackStyle();
  const checkNode=(target:EventTarget|null)=>{
    const el=target as HTMLElement|null;
    if(!el||!el.id)return;
    if(el.id==='at-limitAll'||el.id==='at-roundAll'){
      const pairId=el.id==='at-limitAll'?'#at-limit':'#at-round';
      const paired=d.querySelector<HTMLInputElement>(pairId);
      if(paired)setFieldError(paired,(el as HTMLInputElement).checked?'':validateAtlasField(paired));
      return;
    }
    if(el.id.startsWith('at-prefix-')||(el.id.startsWith('at-')&&Object.hasOwn(parameters,el.id.slice(3)))){
      setFieldError(el,validateAtlasField(el));
    }
  };
  const onInput=(e:Event)=>checkNode(e.target);
  const onChange=(e:Event)=>checkNode(e.target);
  const onBlur=(e:Event)=>checkNode(e.target);
  d.addEventListener('input',onInput);
  d.addEventListener('change',onChange);
  d.addEventListener('blur',onBlur,true);
  const detach=()=>{
    d.removeEventListener('input',onInput);
    d.removeEventListener('change',onChange);
    d.removeEventListener('blur',onBlur,true);
    attachedValidation.delete(d);
  };
  attachedValidation.set(d,detach);
  return detach;
}
export function readCount(k:Key,e:HTMLInputElement){
  const n=e.valueAsNumber;
  if(/output/i.test(k)&&e.value===''&&!e.validity.badInput){setFieldError(e,'');return 0;}
  if(e.validity.badInput||!Number.isFinite(n)||n<Number(e.min)||k!=='usd'&&!Number.isSafeInteger(n)||k==='retries'&&n>5||k==='timeout'&&n>86400){
    setFieldError(e,validateAtlasField(e)||('请检查「'+parameters[k][0]+'」。'));
    throw Error('请检查「'+parameters[k][0]+'」。'+parameters[k][2]);
  }
  setFieldError(e,'');
  return n;
}
export function options(d:HTMLDialogElement){
  const field=(key:string)=>d.querySelector<HTMLInputElement>('#at-'+key)!;
  const count=(k:Key)=>readCount(k,field(k));
  function limit(k:'round'|'limit',strict=false){
    if(field(k+'All').checked)return Infinity;
    return strict?count(k):Math.max(1,Math.floor(Number(field(k).value)||1));
  }
  function preferences():ChannelPrefs{
    const channels={} as Channels;
    for(const k of stages){
      const el=field('prefix-'+k);
      const prefix=el.value.trim();
      if(/\[redacted\]|\[凭据已隐藏\]/i.test(clean(prefix))){
        setFieldError(el,'疑似含密钥或凭据，请先移除。');
        throw Error('前置提示词中疑似含凭据，请移除后再试。');
      }
      setFieldError(el,'');
      channels[k]={effort:field('effort-'+k).value as Effort,prefix,tools:field('tools-'+k).checked,isolated:field('isolate').checked};
    }
    return {channels,fill:field('fill').checked};
  }
  function config(base:number,scout:boolean,unmerged=base,extra=0,separate=false){
    const {channels,fill}=preferences(),reserve=!scout&&fill?extra:0;
    const split=field('split').checked,retries=count('retries');
    const merge=scout||separate?1:count('merge'),reviewChars=scout?0:count('reviewChars');
    const overhead=scout?0:reviewOverhead(channels.review);
    if(!scout&&reviewChars<=overhead)throw Error('终审前置文字和工具已占满输入预算，请缩短或调大预算。');
    const policy:Policy={rpm:count('rpm'),usd:count('usd'),calls:count('calls')||Math.max(unmerged,allowance(base,0,split||retries>0))+reserve,split,timeout:count('timeout'),retries};
    const counts={extract:scout?1:count('parallel'),review:scout?1:count('audit'),scout:scout?count('workers'):1};
    const output=scout?count('scoutOutput'):count('output'),audit=scout?0:count('reviewOutput');
    const length=(n:number)=>n?n+' Token':'跟随连接';
    const summary=[
      scout?'粗读同时最多 '+counts.scout+' 组 · 输出 '+length(output):
        '提取同时 '+counts.extract+' 组 · 输出 '+length(output)+'\n终审同时 '+counts.review+' 批 · 输出 '+length(audit)+'。两边可同时工作。',
      ...(scout?[]:['每批最多合审 '+merge+' 组，输入预算 '+reviewChars+' 字符。资料长时会分成更多批。']),
      ...(reserve?['写满或疑似遗漏剧情时补查，可能额外增加 '+reserve+' 次请求。拆分后仍受本轮总次数限制。']:[]),
      '预计 '+base+' 次请求，含补救最多 '+policy.calls+' 次。'+(base>policy.calls?'额度不够跑完本轮，到上限后暂停。':''),
      (split?'截断自动拆小，最多 3 层':'不拆分')+' · 临时故障最多重试 '+retries+' 次 · 每次等 '+policy.timeout+' 秒'+(policy.rpm?' · 每分钟最多 '+policy.rpm+' 次':''),
      policy.usd?'费用累计到 $'+policy.usd+' 或无法核价即暂停。已发请求仍可能计费，实际金额可能超出。':'按连接用量计费。未设置费用暂停线。',
    ].join('\n');
    return {policy,counts,output,audit,summary,merge,reviewChars:reviewChars-overhead,channels,fill};
  }
  return {limit,config,preferences,merge:()=>Math.max(1,Math.floor(Number(field('merge').value)||1))};
}

const hints:Record<string,string>={
  help:'进入说明模式，再点按钮或输入框查看用途。点「退出说明」恢复操作。',
  copyLog:'复制本轮设置、进度、费用和报错。不会复制整本原文，分享前仍请核对。',
  back:'取消这次确认，返回刚才的页面。',yes:'执行这里列出的操作，请先核对内容、费用和影响。',
  axis:'要用哪种时间找剧情。例如按年月日，或故事开始后的第几天。',start:'从这里开始选。格式照着框里的例子填。',
  end:'填到哪一天，包含这一天。不填只选开始那一天。',
  uncertain:'一些条目只有月和日。打开后会带上月日对得上的内容，可能跨年，记得核对。',
  important:'把没写日期的常驻设定和本机识别到的关键资料一起送去精读，可能增加组数。',
  linked:'把所选剧情点名提到、却没有日期的资料一起选进来，减少漏掉人物背景的机会。',
  brief:'在生成的资料里保留其他时段的简短线索。不会因此多发精读请求。',
  pin:'单独决定这一段是否需要精读。改变选择后，还要确认模型请求才会开始。',unpin:'取消你逐段加入的选择。按时间选中的部分仍会保留。',
  unadopt:'撤回采纳的粗读建议。其他方式选中的片段和已缓存的结果会保留。',
  exclude:'不把这一条资料放入成品。原文和同段其他资料仍保留。',
  kind:'告诉插件这是人物、事件还是规则。选好后再核对需要填写的栏目。',
  name:'填原文中的人名、地名或一眼能认出的标题。',text:'用自己的话写清发生了什么，或这个设定有什么作用。',
  quote:'从上方原文中连续复制一小段，证明这条资料有依据。',people:'用顿号分开人名。关系写双方，秘密只写已经知道的人。',
  keys:'以后聊天提到这些词时，插件可以找出相关资料。用顿号分开。',condition:'什么情况下这件事才会发生。已经发生的历史请留空。',
  result:'这件事带来了什么实际变化。',place:'这件事发生在哪里。',day:'按故事的第几天填写，不确定可以留空。',time:'按 24 小时制填写，如 09:30。不确定可以留空。',
  scan:'重新读取打勾的书。只在本机整理，不调用模型。改了来源后要重新扫描。',
  read:'从数据库取回上次明确保存的资料，需已接入后端。不会直接改聊天。',
  save:'把核对过的资料存进本卡的数据库。所有选中段都要先确认或排除。不会把整本原文上传。',
  draft:'将已确认的资料送到世界线工作台继续编辑。需要完成所有选中片段，不会直接开启引擎。',
  full:'把书中可用段落都选为精读范围。每次处理多少组由下方另设。点这个按钮不会发请求。',
  rough:'先在本机按日期给整本书分段，不收费。之后可挑自己要玩的时间段。',
  period:'把选中时间的原文加入精读队列。可以继续加入其他时间段。',
  custom:'按你填写的开始和结束时间增加范围，留空结束时间只选起点。',
  outside:'看看范围外会保留哪些简略剧情，之后还能补全。',
  unknown:'查看缺少时间的资料，重要的设定可手动加入精读。',
  scout:'把待查原文和相关短摘交给模型猜测时间。确认才发送，可能收费。',
  suggest:'查看建议一起精读的线索，采纳前不改变精读范围。',doubt:'检查时间不确定、证据较弱或调用失败的资料。',
  core:'专门核对没有进入精读的人物和重要设定。',adopt:'把建议的片段全部加入精读。此步不会请求模型。',
  run:'先显示范围、模型和次数。确认后开始提取和终审，可能收费。会复用成功的缓存。',
  clear:'删除本机当前卡的解析结果、粗读建议和人工修改。重试失败组不用点这里。',
  bulk:'批量确认所有页中没有发现问题的片段。模型仍可能看错，请先抽查。',
  single:'只解析当前这一段。已完成提取时只补终审，需要模型额度。',
  omit:'将当前段落从成品中排除，适合纯排版或无关内容。',
  retry:'清掉这一段的结果和人工修改，下次重新提取。普通重试不必清除。',
  approve:'保存你的修改并确认这一段可以写进成品。','add':'手动补一条资料，记得核对原文再确认。',
  prev:'显示上一页结果。',next:'显示下一页结果。',stop:'中止正在请求的任务。已缓存结果保留，服务商可能仍然收费。',
  pause:'停止安排新请求，等已发出的请求完成并保存。之后可调整参数，再次开始。',
  fold:'收起窗口，留在这页继续处理。请勿刷新、关闭网页或切换聊天。',
  report:'查看这轮成功、失败、费用和自动补救记录。',close:'运行时收起并继续处理，空闲时退出解析中心。',
  size:'一组最多合并多少段原文。组越大，请求越少，但更容易写不完。密集人物档案先选小组。',
  model:'负责读原文、提取人物和事件的模型。专项没有另选时都用它。',
  review:'负责核对提取结果的模型。它可以和提取模型不同，也可以使用同一连接。',
  'scout-model':'只用于猜测未定资料的时间和关联，不影响精读。',filter:'按处理状态、范围或类别筛选，下拉选择「需要核对」可找失败的段落。',
  find:'输入关键词查找标题、人物和原文，不会发给模型。',split:'答复过长时把这份材料切成更小份再发，达到拆分层数或次数上限就停止。',
  limitAll:'本轮选择全部待处理组，仍受请求次数和费用暂停线约束。',roundAll:'一次选取所有待粗读的组，费用按实际请求计算。',
};
export function help(d:HTMLDialogElement){
  let explain=false;
  const message=d.querySelector<HTMLElement>('#at-help-text')!;
  const toggle=d.querySelector<HTMLButtonElement>('[data-do=help]')!;
  function hint(target:EventTarget|null){
    const el=target as HTMLElement;
    const node=el.closest<HTMLElement>('button,select,input,summary,textarea')||el.closest('label')?.control;
    if(!node)return '';
    const name=node.id.replace(/^at-/,'');
    return node.dataset.hint||hints[node.dataset.do||node.dataset.key||name]||
      (node.dataset.drop!==undefined?'移除这个精读时间段。已完成的缓存仍会保留。':'')||
      (node.dataset.book!==undefined?'选中就允许这本书参加扫描，确认模型请求后相关片段才会发出。':
       name.startsWith('lane')?'只给这个专项换模型，其他分类继续用默认提取模型。':
       node.dataset.unit?'打开原文和处理结果，核对 AI 有没有漏掉或写错重要内容。':
       node.dataset.pane!==undefined?'切换查看这部分内容，不发送模型请求。':
       node.tagName==='SUMMARY'?'点开查看更多选项，再点一次即可收起。':'');
  }
  function show(s:string){message.textContent=s;message.hidden=!s;}
  toggle.onclick=()=>{
    explain=!explain;toggle.setAttribute('aria-pressed',String(explain));
    toggle.textContent=explain?'退出说明':'用法说明';
    show(explain?'点一个按钮或选项看用途，不会执行操作。再次点「退出说明」恢复操作。':'');
  };
  d.addEventListener('click',e=>{
    if(!explain||(e.target as HTMLElement).closest('[data-do=help],[data-do=close]'))return;
    e.preventDefault();e.stopPropagation();
    show(hint(e.target)||'正在查看说明，点「退出说明」后可操作。');
  },true);
  function describe(e:Event){
    if(!explain||(e.target as HTMLElement).closest('[data-do=help],[data-do=close]'))return;
    e.preventDefault();e.stopPropagation();
    const text=hint(e.target);if(text)show(text);
  }
  d.addEventListener('pointerdown',describe,true);
  d.addEventListener('mousedown',describe,true);
  d.addEventListener('beforeinput',describe,true);
  d.addEventListener('keydown',e=>{if(!['Tab','Escape'].includes(e.key))describe(e);},true);
  d.addEventListener('pointerover',e=>{
    if(!explain&&e.pointerType!=='touch'){
      const node=(e.target as HTMLElement).closest<HTMLElement>('button,select,input,summary,textarea,label');
      if(node&&hint(node))node.title=hint(node);
    }
  });
  return ()=>{if(explain)toggle.click();};
}
