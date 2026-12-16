import {gateLabel,unlocked} from '../../core';
import {ctx} from './st';
import {routeInfo,presetText} from './atlas-channel';
import {options,help,limits,safeguards,channelPanel,restoreChannels,type ChannelPrefs} from './atlas-controls';
import {dashboard,panel} from './atlas-dashboard';
import {newId,sha256,type CanonEngine} from '../../core';
import type {StHost} from './st';
import {symbol} from './symbol';
import {monitorCenter,post} from './checkpoint';
import {clean} from './monitor-model';
import {modelChoices,openAI} from './workshop-model';
import {names,loadWorld,encodeWorld,type Draft} from './world-draft';
import {account,localRecord,timeIndex} from './world-files';
import {booksForCard,cardKey,scanBooks,lanes,type Scan,type Unit,type Lane} from './atlas-source';
import {plan,execute,needsCheck,crossIndex,peers,kinds,item,problems,requestCount,type Size,type Cache,type Item,type Batch} from './atlas-pipeline';
import {axes,customRange,formatRange,readOutline,periods,chooseDetail,emptyFocus,overviewRows,matches,possible,dateText,type Axis,type Focus,type Range} from './atlas-outline';
import {atlasDraft,included} from './atlas-pack';
import {candidates,hintFor,recommend,scopes,strengths,scoutPlan,scout,type Candidate,type Notebook} from './atlas-triage';

const esc=(v:unknown)=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const opt=(id:string,title:string,active='')=>`<option value="${esc(id)}"${id===active?' selected':''}>${esc(title)}</option>`;
const choices=(active='')=>Object.entries(kinds).map(([k,v])=>opt(k,v,active)).join('');
const selectModel=(label:string,key:string,optional=false)=>`<label>${label}<select id="at-${key}">
${optional?opt('','使用提取模型'):''}${modelChoices().map(m=>opt(m.id,m.label)).join('')}</select></label>`;
const fields=(r:Item,i:number)=>{
  const control=(key:keyof Item,label:string,area=false)=>{
    const val=r[key];
    const v=esc(Array.isArray(val)?val.join('、'):val);
    return `<label>${label}${area?`<textarea data-key="${key}" rows="3">${v}</textarea>`:`<input data-key="${key}" value="${v}">`}</label>`;
  };
  return `<div class="at-entry" data-index="${i}">
  <div class="ws-row"><strong>资料 ${i+1}</strong><label class="at-tick"><input type="checkbox" data-key="exclude" ${r.exclude?'checked':''}>排除这项</label></div>
  <label>分类<select data-key="kind">${choices(r.kind)}</select></label>
  ${control('name','名称或标题')}${control('text','具体内容',true)}${control('quote','逐字引文 · 最多 120 字',true)}
  ${control('people','人物 · 关系填双方，秘密只填知情人')}
  ${control('keys','触发词 · 顿号分隔')}${control('condition','触发条件 · 历史填此项将转为条件事件')}
  <details ${r.kind==='history'?'open':''}><summary>历史事件的结果、地点和时间</summary>
  ${control('result','实际结果')}${control('place','地点')}<div class="ws-pair">${control('day','相对日')}${control('time','时间 HH:MM')}</div>
  <small>缺失的时间在生成草稿时补全，只在工作台内标记来源。</small></details></div>`;
};

export async function openAtlas(host:StHost,engine:CanonEngine,receive:(d:Draft)=>void,supplement?:{hash:string;base:Draft}){
  if(document.getElementById('ce-atlas'))return;
  const owner=account(),chat=host.chatId(),set=await booksForCard();
  const key='atlas-v1:'+owner+':'+set.card;
  const cache=await localRecord<Cache>(owner,key,'read')||{};
  const failedKey='atlas-failed:'+key;
  const prior=await localRecord<string[]>(owner,failedKey,'read');
  const scoutKey='scout-v1:'+key;
  const notes=await localRecord<Notebook>(owner,scoutKey,'read')||{};
  const prefKey='periods:'+key;
  const channelKey='atlas-channels:'+key;
  const channels=await localRecord<ChannelPrefs>(owner,channelKey,'read');
  const prefs=await localRecord<{focus:Focus;size:Size}>(owner,prefKey,'read');
  let focus=supplement?{...emptyFocus(),enabled:true}:prefs?.focus??emptyFocus();
  const existing=included(supplement?.base);
  let expand=supplement?.hash;
  if(owner!==account()||chat!==host.chatId()||set.card!==cardKey())return;
  const dialog=document.createElement('dialog');
  dialog.id='ce-atlas';dialog.setAttribute('aria-label','世界解析中心');
  dialog.innerHTML=`<header><b>${symbol('graph')} 世界解析中心</b>
  <button data-do="help" aria-pressed="false">用法说明</button><button data-do="read">载入资料库</button><button data-do="save">保存到数据库</button>
  <button data-do="draft" class="ws-primary">生成世界线草稿</button>
  <button data-do="close" aria-label="关闭">${symbol('close')}</button></header>
  <div id="at-help-text" hidden role="status"></div>
  <nav>${['来源与模型','解析结果','核对原文'].map((s,i)=>`<button data-pane="${i}">${s}</button>`).join('')}</nav>
  <main><section class="ws-input">
  <h3>${esc(set.title)}</h3>
  <small>只在本机扫描。额外勾选的来源也会进入本次解析。</small>
  <details><summary>第一次用大世界卡？按这三步试读</summary>
    <p>① 先点下方「粗读世界书」。选一个想玩的时间段，再点「加入精读范围」。如果没有合适日期，切回「全书精读」，先别点「解析并终审」。</p>
    <p>② 在「解析结果」里选一段剧情，打开「核对原文」，点「仅处理此段」。看清发送内容、模型和请求次数再确认。这一步可能收费。</p>
    <p>③ 对照引文，点「保存并确认本段」。满意后再逐组处理。所选范围处理完后，点「生成世界线草稿」，返回工作台检查并导出。</p>
  </details>
  ${set.books.map((b,i)=>`<label class="at-tick"><input type="checkbox" data-book="${i}" ${b.selected?'checked':''}><span>${esc(b.name)}<small>${esc(b.role)}</small></span></label>`).join('')||'<p>没有找到可读取的世界书。请先在角色卡绑定世界书，或从资料库载入。</p>'}
  <button data-do="scan">重新扫描所选来源</button><div id="at-stats" class="ws-audit"></div>
  <details id="at-isolated" hidden><summary></summary>
    <small>只在本机显示。不会执行原卡脚本，也不会把这里暂存的片段发给模型或写入资料包。请对照原书检查条件。</small>
    <div id="at-warnings"></div><div id="at-held"></div>
  </details>
  <details><summary>世界设定存在哪？原世界书要关吗？</summary>
    <p>建议先保持原书开启。人设、地点和组织收进实体档案，世界法则归入规则，条件剧情和秘密单独保存。核对后生成草稿或手动保存到数据库，启用资料包后才参与本局检索。规则依赖触发词和可用篇幅，必守规则请保留原卡常驻条目。</p>
    <p>带 MVU 的卡请保留变量初始化、更新规则、脚本和状态栏正则。可在「变量桥接中心」读取选定的变量，并把原卡已管理的资产交给原卡维护，避免重复记账。只有在副本验证过后，再考虑停用重复的纯剧情条目。</p>
    <small>在「有解锁条件」检查动态设定。未识别的条件请到「本机核对」逐条查看。原卡自己的世界书注入仍由原卡控制。</small>
  </details>
  ${channelPanel}
  ${safeguards}
  <h3>精读范围</h3>
  <div class="ws-pair"><button data-do="full">全书精读</button><button data-do="rough">粗读世界书</button></div>
  <div id="at-range" hidden>
    <small>本机按原文时间整理简线，跨期片段命中任一日期就整段精读。下方可另选 AI 粗读。</small>
    <label>按原文选时段<select id="at-period"></select></label>
    <button data-do="period">加入精读范围</button>
    <details><summary>自定起止范围</summary>
      <label>时间类型<select id="at-axis">${Object.entries(axes).filter(([a])=>a!=='unknown').map(([a,t])=>opt(a,t)).join('')}</select></label>
      <label>开始<input id="at-start" placeholder="2020-08-01"></label><label>结束 · 可留空<input id="at-end" placeholder="2020-08-31"></label>
      <button data-do="custom">加入自定范围</button>
    </details>
    <div id="at-ranges"></div>
    <label class="at-tick"><input id="at-uncertain" type="checkbox">补查同期只写月日的线索</label>
    <label class="at-tick"><input id="at-important" type="checkbox">一起精读无日期的常驻与关键设定</label>
    <label class="at-tick"><input id="at-linked" type="checkbox">带上原文直接提及的无日期资料</label>
    <label class="at-tick"><input id="at-brief" type="checkbox" checked>成品附带范围外简线短摘</label>
    <div id="at-map" class="ws-audit"></div>
    <div class="ws-pair"><button data-do="outside">看简略时间线</button><button data-do="unknown">看未定时间</button></div>
    <div id="at-scout" class="ws-audit">
      <strong>AI 粗读未定资料 · 可选</strong>
      <small>只查尚未进入精读的无日期资料，结合书内剧情短摘推测关联。建议仅供核对，采纳后才加入精读。</small>
      ${limits(true)}
      ${selectModel('粗读模型','scout-model')}
      <button data-do="scout">AI 粗读未定资料</button>
      <div class="ws-pair"><button data-do="suggest">看精读建议</button><button data-do="doubt">看存疑资料</button></div>
      <button data-do="core">核对未入选的关键资料</button>
      <button data-do="adopt" class="ws-primary">采纳精读建议</button>
    </div>
  </div>
  <h3>每次交给模型多少原文</h3>
  <label>每组处理量<select id="at-size">
  <option value="small">小组 · 最多 5 段</option><option value="balanced" selected>均衡 · 最多 14 段</option><option value="wide">大组 · 最多 20 段</option></select></label>
  <small>一组会装进同一次提取请求。新扫描尽量保留完整条目，单段最多 7600 字符。解锁分支单独编号，已缓存的旧片段沿用原分段。</small>
  <h3>谁来提取和核对</h3>
  ${selectModel('提取模型','model')}
  <details><summary>按专项指定模型</summary>${lanes.map((l,i)=>selectModel(l,'lane'+i,true)).join('')}</details>
  ${selectModel('独立终审模型','review')}
  <small>提取负责把原文变成资料。终审负责对照引文、找遗漏和矛盾。</small>
  ${limits()}
  <button class="ws-primary" data-do="run">解析并终审</button>
  <div class="at-recover">
    <button data-do="reviewOnly" data-hint="只发已有提取结果、尚未终审的片段。不重新提取，也不补查。">仅补做终审</button>
    <button data-do="failedOnly" data-hint="只重试精读范围内失败的片段。已有提取结果的直接补审。未开始或已有核对意见的不会重跑。">仅重试失败片段</button>
  </div>
  <small id="at-recovery"></small>
  <small>结果与引文自动保存在本机当前账户。切换模型只影响后续请求。可以逐段重做。</small>
  <button data-do="clear">清除此卡解析缓存</button></section>
  <section class="ws-timeline">
  <div class="ws-row"><h3 id="at-heading">解析结果</h3><button data-do="bulk">确认无疑点片段</button></div>
  <div class="ws-row"><input id="at-find" aria-label="搜索资料" placeholder="搜索人物、条目或原文"><select id="at-filter" aria-label="筛选资料">
  <option value="">精读片段</option><option value="outside">简略时间线</option><option value="unknown">时间未明</option>
  <option value="suggest">AI 建议精读</option><option value="doubt">AI 存疑或失败</option><option value="core">未入选的关键资料</option>
  <option value="read">全部粗读结果</option><option value="pending">待粗读</option><option value="all">整本资料</option>
  <option value="gated">有解锁条件</option><option value="issue">需要核对</option><option value="todo">尚未确认</option><option value="done">已确认</option>${choices()}</select></div>
  <small id="at-result"></small><div id="at-list"></div>
  <div class="ws-row at-pages"><button data-do="prev">上一页</button><small id="at-page"></small><button data-do="next">下一页</button></div>
  </section><section class="ws-edit"></section></main>
  ${panel}
  <footer><progress max="1" value="0" hidden></progress><span role="status"></span>
    <button data-do="report" hidden>本轮报告</button><button class="ws-primary" data-do="fold" hidden>收起继续跑</button>
    <button data-do="pause" hidden>暂停派发</button><button data-do="stop" hidden>停止</button></footer>
  <div class="ws-layer" hidden><article><h3></h3><div class="ws-message"></div><div class="ws-options"><button data-do="back">返回</button><button class="ws-primary" data-do="yes"></button></div></article></div>`;
  const find=<T extends HTMLElement=HTMLElement>(sel:string)=>dialog.querySelector<T>(sel)!;
  const value=(name:string)=>find<HTMLInputElement>('#at-'+name).value;
  const btn=(name:string)=>find<HTMLButtonElement>('[data-do="'+name+'"]');
  const layer=find('.ws-layer'),editor=find('.ws-edit'),list=find('#at-list'),bar=find<HTMLProgressElement>('footer progress');
  const config=options(dialog);
  restoreChannels(dialog,channels);
  help(dialog);
  let scan:Scan|undefined,units:Unit[]=[],index=crossIndex([],cache),page=0,selected:Unit|undefined;
  let outline=readOutline([]),groups=periods(outline),reasons=new Map<string,string>(),brief=overviewRows([],outline,reasons,cache);
  let origin:number|undefined;
  const size=()=>value('size') as Size;
  const tick=(k:string)=>find<HTMLInputElement>('#at-'+k);
  find<HTMLSelectElement>('#at-size').value=prefs?.size||'balanced';
  const remember=()=>supplement?Promise.resolve():localRecord(owner,prefKey,'write',{focus,size:size()});
  if(supplement){
    btn('read').hidden=btn('save').hidden=true;
    btn('draft').textContent='补入原草稿';
    tick('brief').parentElement!.hidden=true;
    find('header b').textContent='补全简线 · 保留原草稿';
  }
  const inside=(u:Unit)=>!focus.enabled||reasons.has(u.hash);
  let ac:AbortController|undefined,dirty=false,action:(()=>unknown)|undefined;
  const errors=new Map<string,string>();
  if(Array.isArray(prior))for(const hash of prior)if(typeof hash==='string'&&!cache[hash]?.reviewed)
    errors.set(hash,cache[hash]?'上次终审失败，已保留提取结果。':'上次提取失败，可以单独重试。');
  const scoutErrors=new Map<string,string>();
  let pool:Map<string,Candidate>|undefined;
  let queue:Candidate[]=[];
  const suggested=new Set<string>(),doubt=new Set<string>(),core=new Set<string>();
  const scoutFilters=['suggest','doubt','core','read','pending'];
  const note=(u:Unit)=>hintFor(pool?.get(u.hash),notes);
  const valid=()=>dialog.isConnected&&account()===owner&&host.chatId()===chat&&cardKey()===set.card;
  const task=dashboard(dialog,valid);
  const live=()=>valid()&&(dialog.open||task.folded);
  const status=(s:string,bad=false)=>{const msg=find('footer span');msg.textContent=s;msg.classList.toggle('ws-error',bad);};
  const persist=async(results=true)=>{
    if(results)await localRecord(owner,key,'write',cache);
    await localRecord(owner,failedKey,'write',[...errors.keys()]);
  };
  function lock(){
    for(const el of dialog.querySelectorAll<HTMLElement>('header,nav,main'))el.inert=!!ac||!layer.hidden;
    btn('stop').hidden=!ac;layer.inert=!!ac;
  }
  function pane(n:number){
    dialog.dataset.pane=String(n);
    dialog.querySelectorAll('nav button').forEach((el,i)=>el.setAttribute('aria-pressed',String(i===n)));
    if(n===0)find('.ws-input').scrollTop=0;
  }
  function ask(title:string,message:string,label:string,fn:()=>unknown){
    action=fn;layer.hidden=false;find('article h3').textContent=title;find('.ws-message').textContent=message;
    btn('yes').textContent=label;lock();btn('back').focus();
  }
  function dismiss(){layer.hidden=true;action=undefined;lock();}
  function guard(fn:()=>unknown){
    if(!dirty)return fn();
    ask('核对内容尚未保存','请返回点击「保存并确认本段」，或放弃未保存的编辑。','放弃编辑',()=>{dirty=false;drawEditor();return fn();});
  }
  async function run(fn:()=>unknown){
    if(ac||!live())return;
    try{
      ac=new AbortController();lock();await fn();
    }catch(e){
      status(ac?.signal.aborted?'已停止 · 已完成的进度保留，可继续解析。':clean((e as Error)?.message||'操作失败'),true);
    }finally{task.finish(find('footer span').textContent||'');ac=undefined;bar.hidden=true;lock();}
  }
  function check(){
    ac!.signal.throwIfAborted();
    if(!live())throw Error('请重新打开当前角色的解析中心。');
  }
  function schedule(){
    const pending=plan(units,cache,size(),errors);
    const merge=config.merge(),total=requestCount(pending,merge),current=pending.slice(0,config.limit('limit')),now=requestCount(current,merge);
    const fresh=current.filter(b=>!b.reviewOnly).length;
    find('#at-cost').textContent='剩余约 '+total+' 次请求 · 本轮 '+current.length+' 组\n提取 '+fresh+' 次 + 终审约 '+(now-fresh)+' 批，预计 '+now+' 次。按每批装满估算，长资料、拆分和重试会增加次数。'+(tick('fill').checked?'写满后补查另计。':'')+(pending.some(b=>b.units.some(u=>errors.has(u.hash)))?'失败片段会改用小组。':'');
    return pending;
  }
  function showRange(){
    const all=scan?.units||[];
    ({units,reasons}=chooseDetail(all,outline,focus,supplement?{}:cache));
    brief=focus.enabled?overviewRows(all,outline,reasons,cache):[];
    btn('full').setAttribute('aria-pressed',String(!focus.enabled));
    btn('rough').setAttribute('aria-pressed',String(focus.enabled));
    find('#at-range').hidden=!focus.enabled;
    tick('linked').checked=focus.linked;tick('important').checked=focus.important;tick('uncertain').checked=focus.uncertain;
    find('#at-ranges').innerHTML=focus.ranges.map((r,i)=>`<button data-drop="${i}">${esc(formatRange(r))}　×</button>`).join('')+
      (focus.pins.length?`<button data-do="unpin">取消手动指定的 ${focus.pins.length} 段</button>`:'')+
      (focus.adopted?.length?`<button data-do="unadopt">取消采纳的 ${focus.adopted.length} 段</button>`:'');
    const counts=new Map<string,number>();
    for(const v of reasons.values())counts.set(v,(counts.get(v)||0)+1);
    const unknown=all.filter(u=>!outline.get(u.hash)?.length&&!inside(u)&&!cache[u.hash]?.omitted).length;
    find('#at-map').textContent=[
      ...[...counts].map(([k,n])=>k+' '+n+' 段'),
      '共精读 '+units.length+' 段 · 简线 '+brief.length+' 条 · 未定时间另有 '+unknown+' 段',
      origin!==undefined?'公历第 0 天 · '+dateText(origin):'',
      '时间来自原文提及，可能是回忆、假设或计划。未定资料可逐段指定。'
    ].filter(Boolean).join('\n');
  }
  function coverage(){
    if(!pool&&scan&&(focus.enabled||Object.keys(notes).length))pool=candidates(scan.units,outline,cache);
    queue=[];suggested.clear();doubt.clear();core.clear();
    let read=0,global=0,failed=0;
    if(focus.enabled&&pool)for(const [hash,c] of pool){
      if(inside(c.unit))continue;
      const h=hintFor(c,notes);
      if(!h){
        queue.push(c);
        if(scoutErrors.has(hash)){doubt.add(hash);failed++;}
        continue;
      }
      read++;
      if(recommend(c,h,focus)){suggested.add(hash);if(h.scope==='global')global++;}
      else{
        if(h.scope==='unknown'||h.confidence==='low')doubt.add(hash);
        if(h.core)core.add(hash);
      }
    }
    const remaining=scoutPlan(queue,scoutErrors).length;
    const next=Math.min(remaining,config.limit('round'));
    find('#at-coverage').textContent=[
      '范围外已粗读 '+read+' 段 · 待查 '+queue.length+' 段'+(failed?'（含失败 '+failed+' 段）':''),
      '建议精读 '+suggested.size+' 段（同期 '+(suggested.size-global)+' · 跨期关键 '+global+'）',
      '存疑或失败 '+doubt.size+' 段 · 其他 '+(read-suggested.size-doubt.size+failed)+' 段',
      '剩余约 '+remaining+' 次请求 · 这轮 '+next+' 组，拆分与重试另计'
    ].join('\n');
    btn('scout').disabled=!next||!!scan?.errors.length||!!expand;
    btn('adopt').disabled=btn('suggest').disabled=!suggested.size;
    btn('doubt').disabled=!doubt.size;
    btn('core').disabled=!core.size;
    btn('core').textContent='核对未入选的关键资料 · '+core.size+' 段';
  }
  function summary(u:Unit){
    const h=note(u),c=pool?.get(u.hash);
    if(!h||!c)return '';
    const times=h.links.map(l=>c.anchors[l.id-1].mark.label);
    return ['AI 推测',h.kind==='other'?'其他':kinds[h.kind],h.core?'关键':'',scopes[h.scope],...times,'依据'+strengths[h.confidence]].filter(Boolean).join(' · ');
  }
  function annotations(u:Unit){
    const h=note(u),c=pool?.get(u.hash);
    if(!h||!c)return scoutErrors.has(u.hash)?`<div class="ws-error">粗读失败 · ${esc(scoutErrors.get(u.hash))}</div>`:'';
    return `<div class="ws-audit"><strong>${esc(summary(u))}</strong>
      <span>${esc(h.why)}</span><small>本段引文「${esc(h.quote)}」</small>
      ${h.links.map(l=>{
        const {unit,mark}=c.anchors[l.id-1],ref=unit.refs[0];
        return `<button data-unit="${unit.hash}">关联原文 · ${esc(mark.label)} · ${esc(ref.title||ref.book)} #${esc(ref.uid)}<br>「${esc(l.quote)}」</button>`;
      }).join('')}
      <small>${esc(h.model)} · 仅作选段依据，不作为事件日期。</small></div>`;
  }
  function showFilter(k:string){
    find<HTMLSelectElement>('#at-filter').value=k;tick('find').value='';page=0;drawList();list.scrollTop=0;pane(1);
  }
  async function applyFocus(filter=''){
    showRange();selected=units[0];page=0;tick('find').value='';find<HTMLSelectElement>('#at-filter').value=filter;
    draw();list.scrollTop=0;
    status(focus.enabled?'已按范围重新排队 · 选择更多时段可接着补全。':'全书精读 · 复用已完成的片段。');
    await remember();
  }
  async function addRange(r:Range){
    if(!r||![...outline.values()].some(ms=>matches(ms,r)||focus.uncertain&&possible(ms,r)))throw Error('当前来源没有匹配的时间线索。可以查看未定时间或手动指定片段。');
    if(!focus.ranges.some(x=>x.axis===r.axis&&x.lo===r.lo&&x.hi===r.hi)){
      focus.ranges.push({axis:r.axis,lo:r.lo,hi:r.hi});
    }
    await applyFocus();
  }
  async function pin(u:Unit){
    focus.enabled=true;
    if(focus.adopted?.includes(u.hash))focus.adopted=focus.adopted.filter(h=>h!==u.hash);
    else if(note(u)&&!inside(u))focus.adopted=[...focus.adopted||[],u.hash];
    else focus.pins=focus.pins.includes(u.hash)?focus.pins.filter(h=>h!==u.hash):[...focus.pins,u.hash];
    await applyFocus();selected=u;drawEditor();drawList();
  }
  const issues=(u:Unit)=>{
    const b=cache[u.hash];
    if(!b)return [];
    return [...(u.gate?['请核对引文和解锁范围。本段需逐段确认。']:[]),...b.issues,...(b.skip?[b.skip]:[]),...b.items.filter(r=>!r.exclude).flatMap(r=>problems(r,u)),
      ...peers(u,b,index).map(x=>'同名或同一组关系，请核对 · '+x)];
  };
  const flagged=(u:Unit)=>!!errors.get(u.hash)||!!cache[u.hash]?.reviewed&&!cache[u.hash].approved&&!!issues(u).length;
  function drawList(){
    const q=value('find').trim().toLowerCase(),filter=value('filter');
    const scoutFilter=scoutFilters.includes(filter);
    find('#at-result').textContent=scoutFilter?'仅供选段 · '+suggested.size+' 段建议精读 · '+doubt.size+' 段存疑或失败 · '+queue.length+' 段待查':detailStatus;
    find('#at-heading').textContent=scoutFilter?'AI 粗读':filter==='outside'?'简略时间线':filter==='unknown'?'时间未明':'解析结果';
    btn('bulk').hidden=scoutFilter||filter==='outside'||filter==='unknown';
    const all=scan?.units||[];
    const source=filter==='pending'?queue.map(c=>c.unit):scoutFilter||filter==='all'||filter==='unknown'?all:units;
    const shown=filter==='outside'?brief.filter(({u,m})=>!q||[m.label,m.line,u.refs[0].title,u.body].join(' ').toLowerCase().includes(q)):source.filter(u=>{
      const b=cache[u.hash];
      const match=scoutFilter?(filter==='suggest'?suggested.has(u.hash):filter==='doubt'?doubt.has(u.hash):filter==='core'?core.has(u.hash):filter==='read'?!!note(u):true):
        (!filter||filter==='all'||(filter==='gated'?!!u.gate:filter==='unknown'?!outline.get(u.hash)?.length:filter==='issue'?flagged(u):filter==='todo'?!b?.approved:filter==='done'?b?.approved:b?.items.some(r=>r.kind===filter)));
      return match&&(!q||[u.refs[0].title,u.body,summary(u),note(u)?.why,...(b?.items||[]).map(r=>r.name+r.text)].join(' ').toLowerCase().includes(q));
    }).map(u=>({u,m:undefined}));
    const pages=Math.max(1,Math.ceil(shown.length/50));page=Math.max(0,Math.min(pages-1,page));
    find('#at-page').textContent=(page+1)+' / '+pages+' 页 · '+shown.length+(filter==='outside'?' 条':' 段');
    btn('prev').disabled=!page;btn('next').disabled=page+1>=pages;
    list.innerHTML=shown.slice(page*50,page*50+50).map(({u,m})=>{
      const b=cache[u.hash],ref=u.refs[0],bad=flagged(u);
      if(m)return `<button data-unit="${u.hash}" aria-pressed="${selected===u}"><small>${esc(m.label)}<em>简线 · 可补全</em></small>
        <strong>${esc(ref.title||ref.book)}</strong><span>${esc(m.line)}</span></button>`;
      const state=b?.omitted?'已排除':!inside(u)?'范围外':errors.has(u.hash)?'失败':b?.approved?'已确认':bad?'需要核对':b?.reviewed?'待确认':b?'待终审':'待提取';
      return `<button data-unit="${u.hash}" aria-pressed="${selected===u}"><small>${esc(reasons.get(u.hash)||u.lane)} · #${esc(ref.uid)} / ${ref.part}<em class="${bad?'ws-error':''}">${state}</em></small>
      <strong>${esc(ref.title||ref.book)}</strong>${u.gate?`<small class="at-gate">解锁条件 · ${esc(gateLabel(u.gate))}</small>`:""}${note(u)?`<small>${esc(summary(u))}</small>`:scoutErrors.has(u.hash)?'<small class="ws-error">粗读失败 · 可重试</small>':''}
      <span>${esc((scoutFilter&&note(u)?.why)||b?.items.map(r=>(r.exclude?'已排除 · ':'')+kinds[r.kind]+' '+r.name).join(' / ')||b?.skip||u.body.slice(0,90))}</span></button>`;
    }).join('')||'<div class="ws-empty"><strong>没有匹配的片段</strong><p>请检查来源和筛选条件。</p></div>';
  }
  function drawEditor(){
    dirty=false;editor.scrollTop=0;
    if(!selected){editor.innerHTML='<h3>核对原文</h3><p>选择一个片段，检查提取依据和终审意见。资料确认后才可保存或生成草稿。</p>';return;}
    const u=selected,b=cache[u.hash];
    let open=false;
    if(u.gate)try{open=unlocked(u.gate,host.cardBridge?.()?.sharedMvu);}catch{/* Missing or invalid mapping remains locked. */}
    editor.innerHTML=`<h3>核对原文</h3>
    ${u.gate?`<div class="ws-audit at-gate"><strong>${open?'当前回复满足条件':'当前锁定 · 未满足或缺少共享变量'}</strong><p>${esc(gateLabel(u.gate))}</p>这是作者核对页。游玩时只使用「变量桥接中心」已共享的 MVU 字段判断，满足条件且命中关键词才可能引用，不写入常驻人设和已发生事件。</div>`:''}
    <small>${u.refs.map(x=>esc(x.book+' · #'+x.uid+' · '+x.title+' · 第 '+x.part+' 段')).join('<br>')}</small>
    ${focus.enabled?`<div class="ws-audit">${esc(outline.get(u.hash)?.map(m=>m.label).join('、')||'时间未明')}
    ${focus.adopted?.includes(u.hash)?'<button data-do="pin">取消采纳此段</button>':focus.pins.includes(u.hash)?'<button data-do="pin">取消指定此段</button>':!inside(u)?'<button class="ws-primary" data-do="pin">加入精读并补全</button>':esc(reasons.get(u.hash))}</div>`:''}
    ${annotations(u)}
    <div class="at-source">${esc(u.body)}</div>
    ${errors.has(u.hash)?`<div class="ws-error">${esc(errors.get(u.hash))}</div>`:''}
    ${!inside(u)?'<small>本段未进入精读，可单独加入后继续。</small>':b?`<small>提取 · ${esc(b.model)}<br>终审 · ${esc(b.reviewer||'未完成')}</small>
    ${b.omitted?'<p>已排除此段，不会写入资料。</p>':b.reviewed?`<div class="ws-audit">${issues(u).map(esc).join('<br>')||'引文与格式通过检查，终审未报告疑点。'}</div>
    <div id="at-items">${b.items.map(fields).join('')}</div>
    <button data-do="add">＋ 手动补充资料</button>
    <button class="ws-primary" data-do="approve">保存并确认本段</button>`:'<p>请继续解析，补做终审。</p>'}
    <button data-do="retry">清除此段结果，重新排队</button>`:'<p>请先在来源栏确认模型，再开始解析。</p>'}
    ${inside(u)&&!b?.reviewed&&!scan?.errors.length?'<button data-do="single">仅处理此段</button><button data-do="omit">本段不纳入资料</button>':''}`;
  }

  let detailStatus='';
  function draw(){
    coverage();
    index=crossIndex(units,cache);
    const blocks=units.map(u=>cache[u.hash]),pending=schedule(),ok=blocks.filter(b=>b?.approved).length;
    const ready=!!units.length&&!scan?.errors.length&&!expand;
    btn('run').disabled=!ready||!pending.length;
    const todo=pending.flatMap(b=>b.units),bad=todo.filter(u=>errors.has(u.hash)).length;
    const readyForReview=todo.filter(u=>cache[u.hash]).length;
    btn('reviewOnly').disabled=!ready||!readyForReview;
    btn('failedOnly').disabled=!ready||!bad;
    find('#at-recovery').textContent='待终审 '+readyForReview+' 段，含终审失败。仅重试可选 '+bad+' 段，含提取失败。都按本轮组数上限处理。';
    btn('bulk').disabled=!blocks.some(b=>b?.reviewed&&!b.approved);
    btn('draft').disabled=btn('save').disabled=!ready||ok!==units.length||!blocks.some(b=>b?.items.some(r=>!r.exclude));
    find('#at-stats').textContent=scan?[
      '原书 '+scan.total+' 条 − 停用 '+scan.disabled+' − 跳过 '+scan.skipped+' ＝ 纳入 '+scan.accepted+' 条',
      '跳过中含机制 '+scan.mechanisms+' 条、纯排版 '+scan.format+' 条。已分离动态内容 '+scan.mixed+' 条。',
      '长文和条件分支多出 '+scan.expanded+' 段，去重 '+scan.duplicates+' 段。共 '+(scan.accepted+scan.expanded-scan.duplicates)+' 段，其中 '+scan.gated+' 段有解锁条件。',
      '本次选中 '+units.length+' 段 · 精读剩余 '+pending.length+' 组 · 范围外缓存 '+(Object.keys(cache).length-blocks.filter(Boolean).length)+' 段',
      scan.errors.length?'未读到 '+scan.errors.join('、')+'。请重试或取消勾选后再扫描。':''
    ].filter(Boolean).join('\n'):'请勾选来源后重新扫描。';
    const repeats=[...index.values()].filter(matches=>matches.some(v=>v.hash!==matches[0].hash)).length;
    detailStatus='终审 '+blocks.filter(b=>b?.reviewed&&!b.omitted).length+' / '+units.length+' · 排除 '+blocks.filter(b=>b?.omitted).length+' 段 · 疑点或失败 '+units.filter(flagged).length+' · 已确认 '+ok+' · 保留 '+blocks.reduce((n,b)=>n+(b?.items.filter(r=>!r.exclude).length||0),0)+' 项'+(repeats?' · 本机查到 '+repeats+' 处跨段同名或同一关系，请核对':'');
    drawList();drawEditor();
  }
  function reset(){
    find('#at-isolated').hidden=true;find('#at-held').replaceChildren();find('#at-warnings').textContent='';
    scan=undefined;selected=undefined;units=[];page=0;pool=undefined;scoutErrors.clear();
    outline.clear();groups=[];origin=undefined;find('#at-period').innerHTML='';showRange();
    find<HTMLInputElement>('#at-find').value=find<HTMLSelectElement>('#at-filter').value='';
    draw();
  }
  async function rescan(){
    reset();status('正在本机扫描所选世界书…');
    scan=await scanBooks(set,ac!.signal,new Set([...Object.keys(cache),...Object.keys(notes),...focus.pins,...(focus.adopted||[])]));check();
    const isolated=find<HTMLDetailsElement>('#at-isolated');
    isolated.hidden=!scan.warnings.length&&!scan.held.length;
    find('#at-isolated summary').textContent='本机核对 · '+scan.held.length+' 段暂存，'+scan.warnings.length+' 条提示';
    find('#at-warnings').textContent=scan.warnings.join('\n');
    find('#at-held').replaceChildren(...scan.held.map(h=>{
      const row=document.createElement('details'),title=document.createElement('summary'),text=document.createElement('pre');
      title.textContent=h.label;row.append(title,text);row.ontoggle=()=>{text.textContent=row.open?h.condition+'\n'+h.body:'';};return row;
    }));
    if(supplement)scan.units=scan.units.filter(u=>!existing(u));
    outline=readOutline(scan.units);groups=periods(outline);
    const days=[...outline.values()].flat().filter(m=>m.axis==='date'&&m.lo===m.hi);
    origin=days.reduce<number|undefined>((a,m)=>a===undefined||m.lo<a?m.lo:a,undefined);
    find('#at-period').innerHTML=groups.map((g,i)=>opt(String(i),g.label+' · '+g.count+' 段')).join('');
    const target=expand&&scan.units.find(u=>u.hash.startsWith(expand!));
    if(target){
      focus.enabled=true;
      if(!focus.pins.includes(target.hash))focus.pins.push(target.hash);
      expand=undefined;await remember();
    }
    showRange();selected=target||units[0];
    if(focus.enabled&&!units.length)find<HTMLSelectElement>('#at-filter').value=brief.length?'outside':'unknown';
    draw();status(scan.errors.length?'有来源读取失败，详见来源栏。':'本机扫描完成 · 未请求模型或写入数据库。',!!scan.errors.length);
    if(target){pane(2);status('已定位并加入精读。请核对原文，再按需解析。');}
    else if(expand)status('未找到原片段。请检查所选来源或原文版本，重新扫描。',true);
  }
  const route=(lane:Lane)=>value('lane'+lanes.indexOf(lane))||value('model');
  const label=(model:string)=>modelChoices().find(o=>o.id===model)?.label||'';
  function prepareScout(){
    const batches=scoutPlan(queue,scoutErrors).slice(0,config.limit('round',true));
    if(!batches.length||scan?.errors.length||expand||!focus.enabled)return;
    const model=value('scout-model'),name=label(model),settings=config.config(batches.length,true),parallel=settings.counts.scout;
    if(!name)throw Error('请重新选择粗读模型。');
    const rows=batches.flat(),refs=rows.reduce((n,c)=>n+c.anchors.length,0);
    ask('确认 AI 粗读范围',[
      name+' · '+batches.length+' 组。',routeInfo(ctx(),model,settings.channels.scout).info,settings.summary,
      ...(rows.some(c=>c.unit.gate)?['含解锁条件及对应剧情，仅交给粗读模型分析，不含当前变量值。']:[]),
      '发送 '+rows.length+' 段未定原文（'+rows.reduce((n,c)=>n+c.unit.body.length,0)+' 字符）、标题、关键词及 '+refs+' 条候选剧情短摘（含重复）。',
      '短摘来自勾选的来源，可能包含精读范围外的剧情与剧透。只找时间线索，不会自动发起精读。',
      '建议只缓存在当前浏览器。请核对引文，采纳后仍需单独精读、审查和确认。'
    ].join('\n'),'开始 AI 粗读',async()=>{
      const center=monitorCenter(host),camp=host.getCampaign(),signal=ac!.signal;
      if(engine.isBusy()||engine.status.phase==='reconciling'||center?.current&&!center.current.entry.ended)throw Error('请等待当前任务结束。');
      if(label(model)!==name)throw Error('粗读模型已切换，请重新确认。');
      const revision=camp?.revision??0;
      const rec=center?.begin({id:newId('atlas'),op:'studio',started:Date.now(),messages:camp?.manifest.length??0,revision,pack:camp?.packVersion??''});
      let done=0,failed=0,reason='',saving=Promise.resolve();
      const run=task.start({...settings,summary:'粗读模型 · '+name+'\n'+settings.summary},signal,batches.map(b=>b.length),true);
      bar.hidden=false;bar.max=rows.length;bar.value=0;status('正在准备 AI 粗读…');
      try{
        const send=await openAI(signal,rec,{model,mode:'json'},false,{timeout:settings.policy.timeout,charge:run.charge,record:run.record,channels:settings.channels});
        await scout({batches,parallel,model:name,signal,run,
          send:async(messages,notify)=>{check();const raw=await send('atlas_scout',messages,settings.output,undefined,notify);check();return raw;},
          record:async(batch,hints,error,group)=>{
            check();
            const stage='AI 粗读 · 第 '+group+' 组';
            const issue=error?stage+' · '+clean(error):'';
            if(issue&&!reason)reason=issue;
            rec?.add('atlas_check',issue?'failed':'ok',issue||stage);
            const valid:Notebook={};
            batch.forEach(({unit},i)=>{
              const h=hints[i];
              if(h)valid[unit.hash]=h;
              else scoutErrors.set(unit.hash,issue);
            });
            saving=saving.then(async()=>{
              if(Object.keys(valid).length){
                const updated={...notes,...valid};
                await localRecord(owner,scoutKey,'write',updated);
                Object.assign(notes,valid);
                for(const k of Object.keys(valid))scoutErrors.delete(k);
              }
              const lost=batch.length-Object.keys(valid).length;
              task.record(group,'scout',batch.length,lost,stage,error);
              done+=batch.length;failed+=lost;bar.value=done;
              status('粗读通过 '+(done-failed)+' 段 · 失败 '+failed+' 段');
            });
            await saving;
          }
        });
        check();
        rec?.finish({outcome:failed?'failed':'committed',where:failed?'atlas_check':undefined,reason:reason||undefined,notes:['AI 粗读 · 未改动本局'],revision});
        status('AI 粗读成功 '+(rows.length-failed)+' 段'+(failed?' · 失败 '+failed+' 段，可重试 · '+reason:' · 请核对建议，尚未加入精读。'),!!failed);
      }catch(e){
        rec?.finish({outcome:signal.aborted?'cancelled':'failed',where:'atlas_scout',reason:clean((e as Error).message),notes:[],revision});throw e;
      }finally{
        if(live()){
          coverage();
          const filter=failed?'doubt':suggested.size?'suggest':doubt.size?'doubt':'read';
          selected=scan?.units.find(u=>filter==='read'?note(u):filter==='suggest'?suggested.has(u.hash):doubt.has(u.hash));
          drawEditor();showFilter(filter);
        }
      }
    });
  }
  function adopt(){
    if(!suggested.size)return;
    const added=[...suggested];
    const after=scan!.units.filter(u=>inside(u)||suggested.has(u.hash));
    const count=requestCount(plan(after,cache,size(),errors));
    ask('将 '+added.length+' 段加入精读',[
      '包括当前时段的关联线索和跨时期关键设定，覆盖所有分页，不受搜索条件限制。存疑、证据弱和仅涉及其他时段的资料仍可手动加入。',
      '加入后共 '+after.length+' 段，剩余精读和终审约 '+count+' 次请求。此步不请求模型。切换时段后仍保留，可随时取消采纳。'
    ].join('\n'),'加入精读队列',async()=>{
      focus.adopted=[...new Set([...(focus.adopted||[]),...added])];
      await applyFocus();status('已加入 '+added.length+' 段 · 请选择解析并终审。');
    });
  }
  function prepare(one?:Unit,mode:'normal'|'review'|'failed'='normal'){
    if(expand)throw Error('请先找到原片段，再进行补全。');
    const source=one?[one]:mode==='review'?units.filter(u=>cache[u.hash]):mode==='failed'?units.filter(u=>errors.has(u.hash)):units;
    const batches=plan(source,cache,size(),errors).slice(0,config.limit('limit',true));
    if(!batches.length||scan?.errors.length)return;
    const fresh=batches.filter(b=>!b.reviewOnly),review=value('review');
    const fill=mode==='normal'&&tick('fill').checked;
    const work=batches.filter(b=>!b.reviewOnly||fill&&b.units.some(u=>needsCheck(u,cache[u.hash])));
    const routes=new Map(work.map(b=>[b.lane,route(b.lane)]));
    const models=new Map([...routes.values(),review].map(m=>[m,label(m)]));
    if([...models.values()].includes(''))throw Error('请重新选择有效连接。');
    const count=batches.reduce((n,b)=>n+b.units.length,0),chars=batches.flatMap(b=>b.units).reduce((n,u)=>n+u.body.length,0);
    const settings=config.config(requestCount(batches,config.merge()),false,requestCount(batches),work.length);
    settings.fill=fill;
    const purpose=mode==='review'?'仅补做终审 · 不提取，不补查。':mode==='failed'?'仅重试失败片段 · 已提取的直接补审，不补查。':'';
    const details=settings.summary;
    if(purpose)settings.summary=purpose+'\n'+details;
    ask('确认发送给所选模型',[
      ...(purpose?[purpose]:[]),
      focus.enabled?'本轮只发精读范围内的片段。范围外简线不会提供给模型。':'全书精读 · 按本轮组数上限发送。',
      count+' 段原文，共 '+chars+' 字符。提取 '+fresh.length+' 组，终审 '+batches.length+' 组，预计 '+Math.ceil(batches.length/settings.merge)+' 批。',details,
      ...(batches.some(b=>b.units.some(u=>u.gate))?['包含尚未解锁的作者资料及条件，确认后会发给解析模型。不会发送当前变量值。']:[]),
      ...[...routes].map(([l,m])=>l+' · '+models.get(m)+' · '+routeInfo(ctx(),m,settings.channels.extract).info),
      '终审 · '+models.get(review)+' · '+routeInfo(ctx(),review,settings.channels.review).info,
      (work.length?'提取模型会收到对应片段、标题和关键词。终审还会收到':'终审会收到对应片段、标题、关键词、')+'候选资料和所选来源中的同名摘要。结果与引文缓存在本机，未确认的内容不会存入数据库。'
    ].join('\n'),'开始解析',()=>analyze(batches,models,settings));
  }
  async function analyze(batches:Batch[],models:Map<string,string>,settings:ReturnType<typeof config.config>){
    const center=monitorCenter(host),camp=host.getCampaign(),signal=ac!.signal;
    if(engine.isBusy()||engine.status.phase==='reconciling'||center?.current&&!center.current.entry.ended)throw Error('请等待当前任务结束。');
    const rec=center?.begin({id:newId('atlas'),op:'studio',started:Date.now(),messages:camp?.manifest.length??0,revision:camp?.revision??0,pack:camp?.packVersion??''});
    const revision=camp?.revision??0;
    const senders=new Map<string,ReturnType<typeof openAI>>();
    let done=0,first='';
    const reviewer=value('review');
    const total=batches.reduce((n,b)=>n+b.units.length,0);
    const modelInfo=[...new Set(batches.filter(b=>!b.reviewOnly||settings.fill&&b.units.some(u=>needsCheck(u,cache[u.hash]))).map(b=>b.lane+' · '+models.get(route(b.lane))))];
    const summary=[...modelInfo,'终审 · '+models.get(reviewer),settings.summary].join('\n');
    const run=task.start({...settings,summary},signal,batches.map(b=>b.units.length),false,batches.filter(b=>b.reviewOnly).reduce((n,b)=>n+b.units.length,0));
    bar.hidden=false;bar.max=total;bar.value=0;status('已开始处理，可收起查看进度。');
    let saving=Promise.resolve();
    try{
      const failed=await execute({batches,cache,all:units,fill:settings.fill,
        checkpoint:async()=>{check();saving=saving.then(async()=>{await persist();});await saving;},
        parallel:settings.counts.extract,reviewParallel:settings.counts.review,merge:settings.merge,reviewChars:settings.reviewChars,signal,run,
        model:l=>models.get(route(l))!,reviewer:models.get(reviewer)!,
        send:async(stage,lane,messages,notify)=>{
          check();
          const m=stage==='atlas_extract'?route(lane):reviewer;
          if(models.get(m)!==label(m))throw Error('模型已切换，请重新确认。');
          if(!senders.has(m))senders.set(m,openAI(signal,rec,{model:m,mode:'json'},false,{timeout:settings.policy.timeout,charge:run.charge,record:run.record,channels:settings.channels}));
          const send=await senders.get(m)!;
          check();
          const raw=await send(stage,messages,stage==='atlas_extract'?settings.output:settings.audit,undefined,notify);
          check();return raw;
        },
        progress:async(b,phase,error,root)=>{
          check();
          const group=batches.indexOf(root||b)+1;
          const stage=(phase==='extract'?'专项提取':'独立终审')+' · '+b.lane+' · 第 '+group+' 组';
          if(error&&!first)first=stage+' · '+error;
          for(const u of b.units)if(error)errors.set(u.hash,clean(error));else errors.delete(u.hash);
          rec?.add('atlas_check',error?'failed':'ok',stage+(error?' · '+clean(error):''));
          saving=saving.then(async()=>{await persist(!error);});await saving;
          task.record(group,phase,b.units.length,error?b.units.length:0,stage,error);
          if(error||phase==='review')done+=b.units.length;
          bar.value=done;status(stage+' · '+(error?'失败':'完成')+' '+b.units.length+' 段');
        }
      });
      rec?.finish({outcome:failed?'failed':'committed',where:failed?'atlas_check':undefined,reason:first||undefined,notes:['世界书解析 · 未改动聊天'],revision});
      status(failed?'失败 '+failed+' 组 · '+clean(first)+'。可选「仅重试失败片段」。':'本轮终审完成 · 请查看解析结果并确认。',!!failed);
    }catch(e){
      rec?.finish({outcome:signal.aborted?'cancelled':'failed',where:'atlas_check',reason:clean((e as Error).message),notes:[],revision});throw e;
    }finally{
      if(live()){
        const active=batches.flatMap(b=>b.units);
        selected=active.find(u=>flagged(u))||active.find(u=>!cache[u.hash]?.approved)||units[0];
        find<HTMLSelectElement>('#at-filter').value='';tick('find').value='';
        page=Math.max(0,Math.floor(units.indexOf(selected)/50));draw();pane(1);
        list.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'});
      }
    }
  }
  async function approve(){
    if(!selected)return;
    const u=selected,b=cache[u.hash];
    if(!b?.reviewed||b.omitted)return;
    const rows=[...editor.querySelectorAll<HTMLElement>('.at-entry')].map(el=>{
      const raw:Record<string,unknown>={};
      for(const f of el.querySelectorAll<HTMLInputElement>('[data-key]')){
        const k=f.dataset.key!;
        raw[k]=k==='day'?f.value.trim()?Number(f.value):null:k==='keys'||k==='people'?names(f.value):f.value;
      }
      if(el.querySelector<HTMLInputElement>('[data-key=exclude]')!.checked)return {...b.items[Number(el.dataset.index)]||item({kind:'person'}),exclude:true};
      const r=item(raw),issues=problems(r,u);
      if(issues.length)throw Error((r.name||'本项')+' · '+issues.join('，'));
      return r;
    });
    const before=b.items;
    const wasApproved=b.approved;
    b.items=rows;b.approved=true;
    try{await persist();}catch(e){b.items=before;b.approved=wasApproved;throw e;}
    draw();status('已在本机确认 · 保留 '+rows.filter(r=>!r.exclude).length+' 项。');pane(1);
  }
  function bulk(){
    const cleanUnits=units.filter(u=>cache[u.hash]?.reviewed&&!cache[u.hash].approved&&!flagged(u));
    if(!cleanUnits.length)throw Error('剩余片段有疑点或尚未终审，请逐段核对。');
    ask('批量确认 '+cleanUnits.length+' 段','将确认所选来源中已通过引文检查和终审、没有同名疑点的片段，包含其他分页和筛选之外的结果。AI 仍可能出错，可返回逐段检查。','确认这些片段',async()=>{
      for(const u of cleanUnits)cache[u.hash].approved=true;
      try{await persist();}catch(e){for(const u of cleanUnits)cache[u.hash].approved=false;throw e;}
      draw();status('已在本机确认 '+cleanUnits.length+' 段。');
    });
  }
  function close(){dialog.close();dialog.remove();}
  async function database(body:{action:'read'|'save';text?:string}){
    check();status('正在连接本机资料库…');
    try{
      const result=await post('plugins/canon-memory/atlas',ac!.signal,{...body,card:set.card});
      check();return result;
    }catch(e){throw Error('资料库请求失败 · '+(e as Error).message+'。请检查本机服务端版本和账户授权，仍可直接生成草稿。');}
  }
  function compile(save:boolean){
    if(!units.length||scan?.errors.length)return;
    const include=!supplement&&focus.enabled&&tick('brief').checked?brief:[];
    const d=atlasDraft(set.title,units,cache,include,origin,supplement?.base),w=d.world,text=encodeWorld(d);
    ask(save?'保存此卡资料到 PostgreSQL':'送入世界线工作台',[
      (w.entities.length-1)+' 个实体，'+w.relations?.length+' 组关系，'+w.events.length+' 个历史事件，'+w.sandbox?.hints.length+' 条条件与设定。',
      '其中条件锁定资料 '+w.sources.filter(s=>s.id.startsWith('gate_')).length+' 项。暂存核对区的内容不进入成品。',
      ...(focus.enabled&&suggested.size+doubt.size+queue.length?['仍有 '+suggested.size+' 段建议未采纳、'+(doubt.size-queue.filter(c=>scoutErrors.has(c.unit.hash)).length)+' 段存疑、'+queue.length+' 段待粗读（含失败）。这些资料未纳入成品。']:[]),
      ...(core.size?['另请核对未入选的关键资料 '+core.size+' 段，包含存疑和其他时期的关键线索。']:[]),
      supplement?'将补入当前草稿，保留已有编辑和其余简线。需要重新导出或保存新版本。':include.length?'附带 '+include.length+' 条简线，包括范围外的标题、时间和原文短摘。仅供作者浏览，不作为已发生事实。请先用「看简略时间线」核对，或取消勾选附带简线。':'不附带范围外内容。',
      save?'只保存确认的资料包和来源信息，不含核对引文、审查意见或时间推定标记。':'将创建独立草稿。请在工作台核对推定时间，检查与导出后再按需启用。',
      '不会替换当前聊天、改写角色卡或原世界书。'
    ].join('\n'),supplement?'确认补入':include.length?(save?'确认含简线保存':'生成含简线草稿'):save?'确认保存':'生成草稿',async()=>{
      if(!save){close();receive(d);return;}
      if(new Blob([text]).size>8388608)throw Error('资料包超过 8 MiB，请缩小来源后再保存。');
      const res=await database({action:'save',text});
      if(res.digest!==sha256(JSON.stringify(text)))throw Error('数据库返回的校验值不一致，请重新载入核对。');
      try{await timeIndex(owner,text,d.checks);}catch{status('资料已入库，本机未能保存时间来源标记。',true);return;}
      status('资料已保存 · 可在本角色卡点击「载入资料库」。');
    });
  }
  const actions:Record<string,()=>unknown>={
    full:()=>{focus.enabled=false;return applyFocus();},
    rough:()=>{focus.enabled=true;return applyFocus(outline.size&&groups.every(g=>g.axis==='unknown')?'unknown':'outside');},
    period:()=>addRange(groups[Number(value('period'))]),
    custom:()=>addRange(customRange(value('axis') as Axis,value('start'),value('end'))),
    outside:()=>showFilter('outside'),unknown:()=>showFilter('unknown'),
    scout:prepareScout,suggest:()=>showFilter('suggest'),doubt:()=>showFilter('doubt'),core:()=>showFilter('core'),adopt,
    unadopt:()=>{focus.adopted=[];return applyFocus();},
    pin:()=>selected&&pin(selected),unpin:()=>{focus.pins=[];return applyFocus();},
    close,scan:rescan,run:prepare,reviewOnly:()=>prepare(undefined,'review'),failedOnly:()=>prepare(undefined,'failed'),single:()=>prepare(selected),bulk,approve,draft:()=>compile(false),save:()=>compile(true),
    omit:()=>ask('排除当前片段','本段不会参加后续提取或终审，也不会写入资料包。可清除此段结果重新排队。','排除此段',async()=>{
      const hash=selected!.hash;
      cache[hash]={items:[],skip:'已由你手动排除',reviewed:true,approved:true,issues:[],model:'跳过',reviewer:'跳过',omitted:true};
      errors.delete(hash);await persist();pool=undefined;showRange();draw();status('本段已排除。');
    }),
    prev:()=>{page--;drawList();list.scrollTop=0;},next:()=>{page++;drawList();list.scrollTop=0;},
    add:()=>{
      const box=find('#at-items');
      box.insertAdjacentHTML('beforeend',fields(item({kind:'person'}),box.childElementCount));dirty=true;
      box.lastElementChild?.scrollIntoView({block:'start'});
    },
    retry:()=>ask('重新排队','本段的本机结果和人工修订会被清除，下次解析将重新提取。','清除此段',async()=>{
      delete cache[selected!.hash];errors.delete(selected!.hash);await persist();pool=undefined;showRange();draw();status('本段已重新排队。');
    }),
    saveChannel:async()=>{
      await localRecord(owner,channelKey,'write',config.preferences());
      status('已在本机保存本卡解析预设。没有更改正文或清除解析结果。');
    },
    clear:()=>ask('清除本卡的本机缓存','将删除这张卡在本账户的全部粗读建议、采纳记录、解析结果和人工修订。不会删除数据库、世界书、工作台草稿和聊天。','清除本机缓存',async()=>{
      await localRecord(owner,scoutKey,'delete');for(const k of Object.keys(notes))delete notes[k];
      scoutErrors.clear();pool=undefined;focus.adopted=[];
      await localRecord(owner,failedKey,'delete');
      await localRecord(owner,key,'delete');for(const k of Object.keys(cache))delete cache[k];errors.clear();await applyFocus();status('本机解析缓存已清除。');
    }),
    read:async()=>{
      const {text}=await database({action:'read'});
      if(!text)throw Error('当前账户在这张卡下没有已保存的资料。');
      const d=loadWorld(text);
      if(!d.world.sandbox)throw Error('资料库返回的内容不属于沙盒世界。');
      d.checks=await timeIndex(owner,text);check();
      ask('载入最新资料',d.world.title+' · '+d.world.events.length+' 个历史事件。以独立草稿打开，不替换本局。'+(d.checks?'':'本机无对应的时间来源标记。'),'载入草稿',()=>{close();receive(d);});
    }
  };
  dialog.oninput=e=>{
    const el=e.target as HTMLElement;
    if(editor.contains(el))dirty=true;
    if(el.id==='at-find'||el.id==='at-filter'){page=0;drawList();list.scrollTop=0;}
  };
  dialog.onchange=e=>{
    const el=e.target as HTMLInputElement;
    if(el.dataset.import){
      const file=el.files?.[0],target=tick('prefix-'+el.dataset.import);
      el.value='';
      if(file)void run(async()=>{
        const raw=await file.text();check();
        const text=presetText(raw,/\.json$/i.test(file.name));
        if(!text)throw Error('预设文件为空。');
        if(/\[redacted\]|\[凭据已隐藏\]/i.test(clean(text)))throw Error('文件疑似含凭据，请改用不含凭据的提示词。');
        target.value=[target.value.trim(),text].filter(Boolean).join('\n\n');
        status('已追加 '+text.length+' 字符，请先核对。尚未保存或发送。');
      });
      return;
    }
    if(el.id==='at-axis'){
      const [a,b]=el.value==='date'?['2020-08-01','2020-08-31']:el.value==='month'?['08-01','08-31']:['1','10'];
      tick('start').placeholder=a;tick('end').placeholder=b;tick('start').value=tick('end').value='';return;
    }
    if(el.id==='at-roundAll'||el.id==='at-limitAll'){
      const name=el.id==='at-roundAll'?'round':'limit';
      tick(name).disabled=el.checked;
      if(name==='limit')schedule();else coverage();return;
    }
    if(el.id==='at-round'){coverage();return;}
    if(el.id==='at-merge'||el.id==='at-fill'){schedule();return;}
    if(el.id==='at-size'||el.id==='at-limit'){schedule();if(el.id==='at-size')void run(remember);return;}
    if(el.id==='at-important'||el.id==='at-linked'||el.id==='at-uncertain'){
      const k=el.id==='at-linked'?'linked':el.id==='at-important'?'important':'uncertain',checked=el.checked;
      el.checked=focus[k];
      void run(()=>guard(()=>{focus[k]=checked;return applyFocus();}));return;
    }
    if(!el.hasAttribute('data-book'))return;
    const b=set.books[Number(el.dataset.book)],checked=el.checked;el.checked=b.selected;
    void run(()=>guard(()=>{b.selected=el.checked=checked;reset();status('来源已变化，请重新扫描。');}));
  };
  dialog.onclick=e=>{
    const el=(e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if(!el)return;
    const {do:op,pane:n,unit}=el.dataset;
    if(op==='stop'){ac?.abort();status('正在停止，等待已完成的结果保存…');return;}
    if(op==='help'||task.handle(op))return;
    if(op==='back'){dismiss();return;}
    if(op==='yes'){const fn=action;dismiss();if(fn)void run(fn);return;}
    if(n!==undefined){pane(+n);return;}
    if(el.dataset.drop!==undefined){void run(()=>guard(()=>{focus.ranges.splice(Number(el.dataset.drop),1);return applyFocus();}));return;}
    if(unit){void run(()=>guard(()=>{selected=scan?.units.find(u=>u.hash===unit);drawList();drawEditor();pane(2);}));return;}
    if(op&&actions[op])void run(()=>['approve','add','next','prev'].includes(op)?actions[op]():guard(actions[op]));
  };
  dialog.oncancel=e=>{e.preventDefault();if(task.running)task.fold();else if(ac)ac.abort();else if(!layer.hidden)dismiss();else void run(()=>guard(close));};
  dialog.onclose=()=>{if(!task.folded&&!dialog.open)ac?.abort();};
  dialog.addEventListener('ce-leave',()=>ac?.abort());
  document.body.append(dialog);dialog.showModal();pane(0);await run(rescan);
}
