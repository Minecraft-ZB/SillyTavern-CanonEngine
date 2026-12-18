import {type CanonEngine,type EngineSettings} from '../../core';
import {matches,monitorCenter,syncSavedIndex,syncWarningFor} from './checkpoint';
import {type StHost} from './st';
import {AnalysisNeeded,Session,type Preview} from './workshop-session';
import {search} from './workshop-ai';
import {type Edit,replacement} from './workshop-data';
import {symbol} from './symbol';
import {workshopStyle} from './workshop-style';
import {assetStyle} from './asset-style';
import {renderAssets,type AssetView} from './asset-ui';
import {assetWish,proposedReceipts} from './workshop-assets';
import {addThread,currentThread,emptyBook,notebook,proposalBase,remember,restorable} from './workshop-history';
import {clean} from './monitor-model';
import {modelChoices,preferences,type ModelChoice} from './workshop-model';
import {storyForRetainedReview} from './story';

const esc=(s:unknown)=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const button=(act:string,label:string,kind='',id='')=>`<button type="button" data-act="${act}" class="${kind}" data-id="${esc(id)}">${esc(label)}</button>`;
const link=(id:string)=>button('open',id,'pill',id);
function batchLabel(edits:Edit[],undo=false){
  if(edits.length===1&&edits[0].id==='assets'){
    try{
      const ops=JSON.parse(undo?edits[0].before:edits[0].after);
      if(Array.isArray(ops)&&ops.length&&ops[0]?.op!=='recheck')return ops.length+' 笔';
    }catch{/* Incomplete manual edits are validated during preview. */}
  }
  return edits.length+' 项';
}
const examples=['查一查最近三轮，人物的知情范围有没有矛盾？','找出本局还没兑现的约定，附上楼层依据。','查看当前的上下文预算，给我一份调整建议。'];
let exit:(()=>void)|undefined;
export function leaveWorkshop(){exit?.();exit=undefined;}

export function openWorkshop(host:StHost,engine:CanonEngine,global:()=>Partial<EngineSettings>,startAssets=false,target?:{account?:boolean;item?:string},openGraph?:()=>void){
  if(!matches(host)||exit)return;
  const d=document.createElement('dialog');
  d.id='ce-workshop';d.setAttribute('aria-label','AI 工作台');
  d.innerHTML=`<style>${workshopStyle}${assetStyle}</style>
  <div class="top row spread">
    <div class="brand">${symbol('workshop')}<span>AI 工作台</span><small class="quiet" data-version>当前检查点</small></div>
    <div class="row">${openGraph?button('graph','世界线'):''}${button('assets','资产')}${button('monitor','监控') }<button data-act="refresh" aria-label="刷新资料" title="刷新资料">${symbol('refresh')}</button><button data-act="close" aria-label="关闭" title="关闭">${symbol('close')}</button></div>
  </div>
  <div class="hint" role="status"></div>
  <div class="sync-warning" role="alert" hidden><span></span>${button('retrySync','仅重试同步')}</div>
  <div class="tabs">${button('tab','AI 助手','','1')}${button('tab','资料库','','0')}${button('tab','编辑','','2')}</div>
  <div class="grid">
    <div class="pane">
      <div class="pad">
        <div class="title">本局资料<span class="quiet" data-count></span></div>
        <div class="row"><select aria-label="资料分类" style="max-width:42%"></select><input style="flex:1" aria-label="搜索资料" type="search" placeholder="人物、词语、#楼层"></div>
      </div>
      <div class="scroll list"></div>
    </div>
    <div class="pane">
      <div class="modelbar">
        <select aria-label="工作台模型" title="仅切换本局工作台模型，保留当前会话"></select>
        <select aria-label="工具模式" title="自动工具使用结构化文字，DeepSeek Flash 启用 JSON 模式。原生调用需单独选择。">
          <option value="tools">自动工具</option><option value="json">兼容工具</option><option value="native">原生工具</option><option value="read">只读查询</option>
        </select>
      </div>
      <div class="sessions"><select aria-label="会话历史"></select>${button('newThread','新建')}${button('deleteThread','删除')}</div>
      <div class="quiet" data-history-error role="alert" hidden></div>
      <div class="scroll pad" data-thread></div>
      <div class="dock">
        <div class="row" data-pins></div>
        <textarea aria-label="工作台问题" maxlength="4000" placeholder="描述想查询或修改的内容。不会发送到剧情聊天。"></textarea>
        <div class="row spread"><span class="quiet">每次提问最多 6 次请求</span>
        ${button('stop','停止','warm')}${button('ask','发送给 AI','go')}</div>
      </div>
    </div>
    <div class="pane">
      <div class="scroll pad" data-details></div>
      <div class="dock" data-actions></div>
    </div>
  </div><div class="as-root"><div data-book></div><div data-review hidden></div></div>`;
  const el=<T extends HTMLElement=HTMLElement>(q:string)=>d.querySelector<T>(q)!;
  const box=el('.hint'),list=el('.list'),thread=el('[data-thread]'),details=el('[data-details]'),actions=el('[data-actions]');
  const syncWarning=el('.sync-warning');
  function showSyncIssue(reason:string){
    syncWarning.hidden=!reason;
    el('.sync-warning span').textContent=reason?'索引待同步 · '+reason+'。无需再次写入。':'';
  }
  const input=el<HTMLTextAreaElement>('textarea'),q=el<HTMLInputElement>('input'),group=el<HTMLSelectElement>('select');
  const [model,tools]=d.querySelectorAll<HTMLSelectElement>('.modelbar select');
  const chosen=()=>model.selectedOptions[0]?.textContent||'未选择模型';
  const stop=el<HTMLButtonElement>('[data-act=stop]');
  const book=el('[data-book]'),review=el('[data-review]'),assetView:AssetView={actor:'',tab:target?.account?2:0,edit:target?.item};
  function toggleAssets(on:boolean){
    d.dataset.assets=on?'yes':'no';
    el('.brand svg').outerHTML=symbol(on?'assets':'workshop');
    el('.brand span').textContent=on?'本局资产':'AI 工作台';
    el('[data-act=assets]').textContent=on?'工作台':'资产';
    d.setAttribute('aria-label',on?'本局资产':'AI 工作台');
  }
  toggleAssets(startAssets);
  const historyMenu=el<HTMLSelectElement>('.sessions select'),historyError=el('[data-history-error]');
  let notebookState=emptyBook(),historyScope='',deleteId='';
  const active=()=>currentThread(notebookState);
  const warning=(msg:string)=>{historyError.textContent=msg;historyError.hidden=!msg;};
  function drawHistory(){
    historyMenu.replaceChildren(...notebookState.threads.map(t=>{
      const name=t.lines.find(l=>l.who==='你')?.body||'新会话';
      const date=new Date(t.updated).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
      const state=t.pending&&session?restorable(t,session.id,session.draft.sheets)?'待确认 · ':'已失效 · ':'';
      return new Option(state+name.slice(0,32)+' · '+date,t.id);
    }));
    historyMenu.value=notebookState.active;
    el('[data-act=deleteThread]').dataset.danger=deleteId?'yes':'no';
    el('[data-act=deleteThread]').textContent=deleteId?'确认删除':'删除';
  }
  async function saveHistory(){
    drawHistory();
    try{
      if(!historyScope)throw Error('会话历史未加载，本次仅临时保留。');
      const saved=await notebook(historyScope,notebookState);
      notebookState.serial=saved.serial;warning('');
    }catch(e){warning(clean((e as Error).message)+' 当前改动仅在此窗口保留。');}
  }
  async function savePending(){
    const s=current(),t=active();
    t.updated=Date.now();
    t.pending=edits.length?{base:proposalBase(s.id,s.draft.sheets,edits),edits:[...edits]}:undefined;
    if(t.pending&&edits.some(e=>[e.before,e.after].some(v=>clean(v)!==v))){
      t.pending=undefined;await saveHistory();warning('改动包含敏感内容，提案仅在本窗口保留。');return;
    }
    await saveHistory();
  }
  // UI groups stay independent of AI tool lookup order.
  const collections=[
    ['本局进展','概况','聊天','世界线','事实'],
    ['人物与记忆','角色','人物记忆','关系'],
    ['财物与往来','资产','资产流水','资产主体'],
    ['设定与来源','设定','世界书','原作'],
    ['管理','设置','提示词','运行监控'],
  ];
  let browsing:Session['draft']['sheets']=new Map();
  let session:Session|undefined,tab=1,selected='',pins:string[]=[],limit=40;
  let edits:Edit[]=[],plan:Preview|undefined,paid=false,canUndo=false,ctrl:AbortController|undefined,writing=false;
  const notice=(msg:string,error=false)=>{box.textContent=msg;box.dataset.error=error?'yes':'no';box.dataset.saved='';};
  function savedNotice(msg:string){notice(msg);box.dataset.saved='yes';}
  const current=()=>{if(!session)throw Error('资料尚未就绪，请刷新资料');return session;};
  function choose(t:number){
    tab=t;
    d.querySelectorAll<HTMLElement>('.pane').forEach((p,i)=>p.dataset.on=i===tab?'yes':'no');
    d.querySelectorAll<HTMLElement>('.tabs button').forEach((p,i)=>p.setAttribute('aria-pressed',String(p.dataset.id===String(tab))));
    const pending=el('[data-act=tab][data-id="2"]');
    pending.textContent=edits.length?(plan?'待确认 ':'待预演 ')+batchLabel(edits,plan?.undo):'编辑';
    pending.dataset.pending=edits.length?'yes':'no';
  }
  function lock(){
    stop.hidden=!ctrl||writing;
    d.querySelectorAll<HTMLButtonElement>('button').forEach(b=>{
      b.disabled=b.hasAttribute('data-arming')||!!ctrl&&!['tab','monitor','stop'].includes(b.dataset.act||'')&&(writing||b.dataset.act!=='close');
    });
    input.disabled=q.disabled=group.disabled=historyMenu.disabled=!!ctrl;
    model.disabled=tools.disabled=!!ctrl||!!edits.length;
    details.querySelectorAll('textarea').forEach(t=>t.disabled=!!ctrl);
  }
  function browse(){
    if(!session)return;
    const {total,rows}=search(browsing,q.value,group.value,0,limit);
    el('[data-count]').textContent=total+' 项';
    const aliases=host.settings()?.affinityTags||'',policy=host.promptPolicy?.();
    const snippet=(s:typeof rows[number])=>{
      const raw=s.values['原文'];
      if(raw&&s.group==='聊天')return storyForRetainedReview(raw,aliases,policy).replace(/\s+/g,' ').slice(0,90);
      return (raw||s.values['经过']||s.values['摘要']||s.values['本局内容']||Object.keys(s.values).join(' · ')).slice(0,90);
    };
    list.innerHTML=rows.map(s=>`<button data-act="open" data-id="${esc(s.id)}" data-active="${selected===s.id?'yes':'no'}" class="item">
      <b>${esc(s.group)}　${esc(s.id)}</b><span>${esc(s.title)}</span>
      <span class="quiet">${esc(snippet(s))}</span></button>`).join('')+
      (rows.length<total?button('more','查看更多','choice'):total?'':'<div class="tile">没有匹配的资料，请换个关键词。</div>');
  }
  function drawThread(){
    const lines=active().lines;
    drawHistory();
    thread.innerHTML=`<div class="title">AI 助手 <span class="quiet">当前对话 · 本机历史</span></div>`+
      (lines.length?'':`<div class="tile"><b class="accent">想核对哪段剧情？</b><div class="chattext">可以直接提问，也可以从资料库选中楼层、人物或事件。我会先查依据，再把建议放到待确认区。</div>
       <p class="quiet">按需发送问题和资料片段，可能包含剧透和私密记忆，按实际请求计费。问答和提案保存在此浏览器。切换模型会带上最近问答，另起话题可点「新建」。写入前由你确认。</p>
       ${examples.map((s,i)=>button('example',s,'choice',String(i))).join('')}</div>`)+
      lines.map(l=>`<div class="tile ${l.who==='你'?'user':''}"><b class="accent">${esc(l.who)}</b><div class="chattext">${esc(l.body)}</div>
        ${l.status?'<p class="quiet">'+esc(l.status)+'</p>':''}
        ${l.sources?.length?'<div class="quiet">本次查阅</div><div class="row">'+l.sources.map(link).join('')+'</div>':''}</div>`).join('');
    thread.scrollTop=lines.length?thread.scrollHeight:0;
    el('[data-pins]').innerHTML=pins.map(id=>button('unpin',id+' ×','pill',id)).join('');
    el('[data-pins]').style.marginBottom=pins.length?'8px':'0';
  }
  function diff(e:Edit){
    if(e.id==='assets'&&!plan?.undo&&session){
      try{
        const rows=proposedReceipts(session.draft,e.after);
        return '<div class="quiet">待记账 · '+rows.length+' 笔</div>'+rows.map(row=>
          '<div class="diff add"><b>'+esc(row.people)+'</b><br>'+esc(row.text)+'<br><small>'+esc(row.note||'未附依据')+'</small></div>').join('')+
          '<details><summary>查看操作原文</summary><div class="diff add">'+esc(e.after)+'</div></details>';
      }catch{/* manual edits can be incomplete until preview */}
    }
    return '<div class="quiet">原文片段</div><div class="diff">'+esc(e.before||'（空）')+'</div>'+
      '<div class="quiet">修改后</div><div class="diff add">'+esc(e.after||'（清空）')+'</div>';
  }
  function approval(manual=false){
    const n=batchLabel(edits,plan?.undo);
    const step=plan?'2 / 2':'1 / 2';
    const title=plan?(plan.undo?'待确认撤销':'待确认写入'):'核对提案';
    const caption=paid?'将按量计费，最多 8 次请求':plan?'确认后立即修改本局':'预演不会写入';
    const secondary=manual?button('cancelAsset','返回修改'):button('clear',plan?.undo?'取消撤销':'放弃本批');
    const primary=plan?button('commit',plan.undo?'确认撤销':manual?'确认记账':'确认写入 '+n):
      button('preview',paid?'付费重读并预演':'预演影响');
    return `<div class="approval" data-step="${plan?'confirm':paid?'paid':'preview'}">
      <div class="approval-title"><b>${step}</b><strong>${title} · ${n}</strong></div>
      <div class="approval-note">${caption}</div>
      <div class="approval-choices">${secondary}${primary}</div></div>`;
  }
  // A double tap on the preview button must not confirm the newly rendered batch.
  function armConfirmation(root:HTMLElement){
    const b=root.querySelector<HTMLButtonElement>('[data-act=commit]');
    if(!b)return;
    b.dataset.arming='';b.disabled=true;
    setTimeout(()=>{delete b.dataset.arming;if(b.isConnected&&!ctrl)b.disabled=false;},450);
  }
  function drawEdits(){
    const s=session?.draft.sheets.get(selected);
    if(s){
      details.innerHTML=`<div class="title">${esc(s.title)}</div><div class="row">${button('back','查看提案')}${button('pin','引用给 AI','pill',s.id)}</div>
        <p class="quiet">${esc(s.group+' · '+s.id)}　修改字段后点「加入本批」，原文不会立即变化。</p>`+
        Object.entries(s.values).map(([k,v])=>{
          const writable=s.edit.has(k);
          return `<div class="editfield"><div class="row spread"><b>${esc(k)}</b>${writable?button('stage','加入本批','pill',k):'<span class="quiet">依据 · 只读</span>'}</div><textarea aria-label="${esc(k)}" data-field="${esc(k)}" ${writable?'':'readonly'} style="height:${v.length<45?45:v.length<200?115:242}px">${esc(v)}</textarea></div>`;
        }).join('');
    }else{
      if(plan&&edits.length===1&&edits[0].id==='assets'&&plan.changes.length){
        details.innerHTML=`<div class="title">${plan.undo?'撤销明细':'记账明细'}<span class="quiet">${batchLabel(edits,plan.undo)}</span></div>`+
          plan.changes.map((v,i)=>'<article class="receipt-row"><b>'+(i+1)+'</b><span>'+esc(v)+'</span></article>').join('')+
          '<details><summary>查看操作原文</summary><div class="diff add">'+esc(plan.undo?edits[0].before:edits[0].after)+'</div></details>';
      }else details.innerHTML=`<div class="title">${edits.length?'待确认改动':'编辑与确认'} <span class="quiet">${batchLabel(edits,plan?.undo)}</span></div>`+
        (plan?`<div class="tile"><b class="accent">${plan.undo?'撤销预演':'预演通过'}</b><div class="chattext">${esc(plan.summary)}</div>
        ${plan.changes.length?'<details '+(edits.some(e=>e.id==='assets')?'open':'')+'><summary>展开账本变化</summary><div class="chattext">'+esc(plan.changes.join('\n'))+'</div></details>':''}</div>`:'')+
        (edits.length?edits.map((e,i)=>`<div class="tile"><div class="row spread">${link(e.id)}<b>${esc(e.field)}</b>${plan?.undo?'':button('remove','移除','pill',String(i))}</div>
          <div class="quiet">${esc(session?.draft.sheets.get(e.id)?.title)} · ${esc(e.why||'手动编辑')}</div>
          ${diff(e)}</div>`).join(''):
          `<div class="tile"><b>还没有待写入的改动</b><p>① 从资料库编辑，或请 AI 提出修改。</p><p>② 核对新旧内容，预演对后续楼层和账本的影响。</p><p>③ 确认后才会写入。原作和世界书只在本局覆盖。</p>
          <div class="row">${button('open','本局设置','pill','settings')}${button('open','新增记忆','pill','new')}</div></div>`);
    }
    details.scrollTop=0;
    if(!selected&&edits.length){
      if(paid)details.insertAdjacentHTML('afterbegin','<p class="as-warn">旧消息需重读。继续将按需把受影响的楼层和上下文发送至「'+esc(chosen())+'」，每批最多 8 次，按量计费。</p>');
      actions.innerHTML=approval();
      armConfirmation(actions);
    }else{
      actions.innerHTML=`<div class="quiet">写入前会核对版本。本局未再改变时，可在本浏览器撤销最近一批。</div>
        <div class="row" style="margin-top:8px">${selected?button('back','查看待确认 '+batchLabel(edits,plan?.undo),'go'):
        canUndo?button('undo','预览撤销上一批','warm'):button('tab','查看资料库','','0')}</div>`;
    }
    choose(tab);
  }
  function dirty(){plan=undefined;paid=false;selected='';drawEdits();browse();choose(2);}
  function drawAssets(next:Session){
    review.hidden=true;book.hidden=false;
    renderAssets(book,next.draft,assetView,canUndo,op=>void previewAsset(op),(actor,task)=>{
      if(ctrl)return;
      if(input.value.trim()){notice('工作台中还有未发送的问题，请先处理。',true);toggleAssets(false);choose(1);return;}
      const latest=next.entries.filter(x=>x.role!=='system').slice(-2).filter(e=>e.role==='user');
      pins=['assets','owner/'+actor.id,...latest.map(e=>'m'+e.index)];
      input.value=assetWish(actor,task);
      toggleAssets(false);choose(1);drawThread();notice('发送时将定位状态栏和交易依据。请检查问题，尚未请求模型。');
    },()=>void previewAsset());
  }
  async function previewAsset(op?:Record<string,unknown>){
    if(ctrl||edits.length)return;
    await run(async signal=>{
      const session=current(),undo=op?undefined:await session.available();
      if(!op&&!undo)throw Error('当前版本不能撤销上一批');
      const batch=undo?undo.edits.map(e=>({...e,before:e.after,after:e.before,why:'撤销上一批'})):
        [{id:'assets',field:'操作',before:'',after:JSON.stringify([op]),why:'手动登记'}];
      if(undo&&batch.some(e=>e.id!=='assets')){
        toggleAssets(false);choose(2);notice('上一批包含其他工作台改动，请在编辑页查看撤销内容。');return;
      }
      const next=await session.preview(batch,signal,false,notice,undo);
      plan=next;edits=batch;
      book.hidden=true;review.hidden=false;el('.as-root').scrollTop=0;
      review.innerHTML=`<div class="scroll"><div class="as-review"><div class="title">${undo?'撤销上一批':'核对本次记账'}</div>
        ${next.changes.map(v=>'<article class="as-line">'+esc(v)+'</article>').join('')}
        <p class="quiet">确认后写入当前存档并同步数据库。剧情继续前，可以在本浏览器撤销最近一批。</p>
        </div></div>${approval(true)}`;
      armConfirmation(review);
      notice(next.summary);
    });
  }
  function restore(s:Session){
    const t=active();
    const stale=!restorable(t,s.id,s.draft.sheets);
    edits=stale?[]:[...t.pending?.edits||[]];
    selected='';plan=undefined;paid=false;pins=[];deleteId='';
    browse();drawThread();drawEdits();
    if(edits.length){
      toggleAssets(false);choose(2);
      notice('已恢复当前对话的 '+batchLabel(edits)+'提案，请重新预演后确认，尚未写入。');
    }else{
      choose(1);
      if(stale)notice('当前对话的存档或资料已变化，旧提案已失效。请重新核对后再提案。',true);
    }
  }
  async function refresh(){
    const id=host.getCampaign(),chat=host.chatId();
    notice('正在整理本局资料…');
    const lore=await host.lore.entries();
    if(!d.open||chat!==host.chatId()||host.getCampaign()!==id)throw Error('本局已经变化，未读取旧资料');
    const next=session=new Session(engine,host,lore);
    const options=modelChoices();
    const taskId=String((global() as {taskProfileId?:string})?.taskProfileId||'');
    const preferred=taskId&&taskId!=='__chat__'&&options.some(o=>o.id==='profile:'+taskId)?'profile:'+taskId:undefined;
    next.choice=preferences(next.scope,undefined,preferred);
    if(!options.some(o=>o.id===next.choice.model))options.push({id:next.choice.model,label:'原连接已失效，请重选'});
    model.replaceChildren(...options.map(o=>new Option(o.label,o.id)));
    model.value=next.choice.model;tools.value=next.choice.mode;
    let storage=true;
    try{canUndo=!!await next.available();}catch{storage=false;canUndo=false;}
    if(historyScope!==next.scope){
      if(historyScope){notebookState=emptyBook();historyScope='';}
      try{
        notebookState=await notebook(next.scope);
        historyScope=next.scope;
      }catch{warning('会话历史加载失败，本次仅临时保留。');}
    }
    if(!d.open||!next.same())throw Error('聊天已切换，请重新打开工作台。');
    const counts=new Map<string,number>();
    for(const s of next.draft.sheets.values())counts.set(s.group,(counts.get(s.group)||0)+1);
    const optionsByGroup=collections.map(([label,...groups])=>({label,groups:groups.filter(k=>counts.has(k))}));
    const others=[...counts.keys()].filter(k=>!optionsByGroup.some(g=>g.groups.includes(k)));
    if(others.length)optionsByGroup.push({label:'其他',groups:others});
    const order=optionsByGroup.flatMap(g=>g.groups);
    browsing=new Map([...next.draft.sheets].sort(([,a],[,b])=>{
      if(a.group!==b.group)return order.indexOf(a.group)-order.indexOf(b.group);
      if(a.group==='聊天')return Number(b.id.slice(1))-Number(a.id.slice(1));
      if(a.id==='player'||b.id==='player')return Number(b.id==='player')-Number(a.id==='player');
      return 0;
    }));
    group.innerHTML='<option value="">全部资料</option>'+optionsByGroup.filter(g=>g.groups.length).map(g=>
      '<optgroup label="'+esc(g.label)+'">'+g.groups.map(k=>'<option value="'+esc(k)+'">'+esc(k)+' · '+counts.get(k)+'</option>').join('')+'</optgroup>').join('');
    el('[data-version]').textContent='本局 · 版本 '+next.source.revision;
    showSyncIssue(syncWarningFor(next.source));
    q.value='';limit=40;
    notice(storage?'当前对话 · '+next.entries.length+' 层消息 · '+next.source.ledgerRecords.length+' 条账本 · '+lore.length+' 条世界书内容':'浏览器存储不可用，暂时只能查阅和预演。',!storage);
    restore(next);
    if(d.dataset.assets==='yes')drawAssets(next);
  }
  function shutdown(){
    ctrl?.abort();
    if(exit===shutdown)exit=undefined;
    d.close();d.remove();
  }
  async function run(fn:(signal:AbortSignal)=>Promise<void>){
    if(ctrl)return;
    ctrl=new AbortController();lock();
    try{await fn(ctrl.signal);}
    catch(e){
      if(e instanceof AnalysisNeeded){paid=true;drawEdits();notice(e.message+' 原局未变。');}
      else notice(ctrl.signal.aborted?'操作已中止。':clean((e as Error)?.message||String(e)).slice(0,450),true);
    }finally{ctrl=undefined;writing=false;lock();}
  }
  async function handle(act:string,id:string,signal:AbortSignal){
    if(act!=='deleteThread'&&deleteId){deleteId='';drawHistory();}
    if(act==='refresh'){
      if(edits.length)throw Error('请先确认或放弃本批改动');
      await refresh();return;
    }
    const session=current();
    if(act==='retrySync'){
      session.verify();
      if(engine.isBusy())throw Error('请等当前回合结束后再同步');
      notice('只核对已保存的索引，不会再次记账或调用模型。');
      const issue=await syncSavedIndex(host,session.source);
      showSyncIssue(issue);
      savedNotice(issue?'存档已保存 · 索引仍待同步':'索引已同步 · 版本 '+session.source.revision+' · 没有再次写入');
      return;
    }
    if(['newThread','switchThread','deleteThread'].includes(act)){
      if(input.value.trim()||edits.length&&!active().pending){
        drawHistory();throw Error('请先处理未发送的问题或临时提案。');
      }
      if(act==='deleteThread'){
        if(deleteId!==active().id){
          deleteId=active().id;drawHistory();notice('再点「确认删除」将删除当前问答和待确认提案，不会撤销已写入的记录。');return;
        }
        notebookState.threads=notebookState.threads.filter(t=>t.id!==deleteId);
        if(!notebookState.threads.length)addThread(notebookState);
        notebookState.active=notebookState.threads[0].id;
      }else if(act==='newThread')addThread(notebookState);
      else if(notebookState.threads.some(t=>t.id===id))notebookState.active=id;
      notice(act==='deleteThread'?'已移除当前会话。':'仅显示当前会话的问答。');
      restore(session);await saveHistory();return;
    }
    if(act==='cancelAsset'){
      plan=undefined;edits=[];book.hidden=false;review.hidden=true;notice('已取消预演，没有写入。');return;
    }
    if(act==='assets'){
      if(edits.length)throw Error('请先处理待确认的改动');
      const open=d.dataset.assets!=='yes';toggleAssets(open);
      if(open)drawAssets(session);
      return;
    }
    if(act==='open'){selected=id;drawEdits();browse();choose(2);return;}
    if(act==='more'){limit+=40;browse();return;}
    if(act==='back'){selected='';drawEdits();browse();return;}
    if(act==='pin'||act==='unpin'){
      if(act==='pin'&&!pins.includes(id)){
        if(pins.length===5)throw Error('一次最多引用 5 项资料');
        pins.push(id);
      }else if(act==='unpin')pins=pins.filter(x=>x!==id);
      drawThread();choose(1);return;
    }
    if(act==='example'){input.value=examples[Number(id)];return;}
    if(act==='remove'){edits.splice(Number(id),1);dirty();await savePending();notice('已移除此项，本局尚未改变。');return;}
    if(act==='clear'){edits=[];dirty();await savePending();notice('已放弃本批，本局没有变化。');return;}
    if(act==='stage'){
      if(plan?.undo)throw Error('请先退出撤销预演');
      const s=session.draft.sheets.get(selected)!;
      const after=[...details.querySelectorAll<HTMLTextAreaElement>('textarea')].find(t=>t.dataset.field===id)!.value;
      const edit={id:selected,field:id,before:s.values[id],after};
      replacement(s,edit);
      edits=[...edits.filter(e=>e.id!==selected||e.field!==id),edit];
      dirty();await savePending();notice('已加入待确认清单，尚未写入。');return;
    }
    if(act==='ask'){
      const wish=input.value.trim();
      if(!wish)throw Error('请先填写工作台问题');
      if(edits.length)throw Error('请先处理待确认的一批，避免覆盖尚未写入的建议。');
      const t=active(),history=t.lines.slice(-6).map(l=>l.who+' '+l.body);
      remember(t,{who:'你',body:wish});drawThread();await saveHistory();
      let answer;
      try{
        signal.throwIfAborted();
        answer=await session.ask(wish,pins,history,signal,notice);
      }catch(e){
        remember(t,{who:'工作台',body:signal.aborted?'查询已中止，未写入。':'查询失败，未写入。'+((e as Error).message||'请查看运行监控。')});
        drawThread();await saveHistory();throw e;
      }
      input.value='';pins=[];
      remember(t,{who:'本局助手',body:answer.answer,sources:answer.sources,
        status:[chosen(),answer.evidence,answer.edits.length?'已提出 '+batchLabel(answer.edits)+'改动，提交时尚未写入':'无提案 · 未改动本局'].filter(Boolean).join(' · ')});
      edits=answer.edits;selected='';drawThread();drawEdits();if(edits.length)choose(2);
      await savePending();
      notice(edits.length?'收到 '+batchLabel(edits)+'建议，请先预演。尚未写入。':'查询结束，没有生成修改提案，未改动本局。');
      return;
    }
    if(act==='preview'||act==='undo'){
      const undo=act==='undo'?await session.available():undefined;
      if(act==='undo'&&!undo)throw Error('当前版本无法撤销，请刷新资料');
      if(undo)edits=undo.edits.map(e=>({...e,before:e.after,after:e.before,why:'撤销上一批'}));
      plan=await session.preview(edits,signal,paid,notice,undo);
      paid=false;selected='';drawEdits();notice('预演通过 · 尚未写入。'+plan.summary);return;
    }
    if(act==='commit'&&plan){
      writing=true;lock();
      notice('正在备份、写入并读回确认，请勿切换对话。');
      const isAssets=plan.edits.some(e=>e.id==='assets');
      const count=batchLabel(plan.edits,plan.undo);
      const msg=(plan.undo?'上一批改动已撤销 '+count:isAssets&&plan.edits.length===1?'本批资产已记账 '+count:'已确认写入 '+count+'改动')+' · 版本 '+plan.data.revision;
      const confirm=el(d.dataset.assets==='yes'?'[data-review] [data-act=commit]':'[data-actions] [data-act=commit]');
      const label=confirm.textContent;
      confirm.textContent='正在保存…';
      let issue:string;
      try{
        issue=await session.commit(plan,signal,global(),()=>{
          confirm.textContent='已保存';
          savedNotice(msg+' · 正在同步索引…');
        });
      }catch(e){confirm.textContent=label;throw e;}
      showSyncIssue(issue);
      if(isAssets){
        toggleAssets(true);
        if(!plan.undo){
          const op=plan.data.assetJournal?.at(-1)?.ops[0]?.op;
          assetView.tab=op==='loan'||op==='repay'?3:['open','income','expense','transfer'].includes(String(op))?2:op==='equip'?1:0;
        }
        el('.as-root').scrollTop=0;
      }
      edits=[];plan=undefined;actions.replaceChildren();review.replaceChildren();
      const result=msg+(issue?' · 存档已保存，索引待同步':' · 索引已同步');
      remember(active(),{who:'工作台',body:result});await savePending();
      if(!d.open)return;
      try{await refresh();savedNotice(result);choose(1);}
      catch{notice(result+'。资料未能刷新，请重新打开工作台，无需再次确认。',true);}
    }
  }
  d.addEventListener('click',event=>{
    const b=(event.target as Element).closest<HTMLButtonElement>('button[data-act]');
    if(!b)return;
    const act=b.dataset.act!,id=b.dataset.id||'';
    if(act==='tab'){choose(Number(id));return;}
    if(act==='monitor'){monitorCenter(host)?.show();return;}
    if(act==='graph'){if(!writing){shutdown();openGraph?.();}return;}
    if(act==='close'){if(!writing)shutdown();return;}
    if(act==='stop'){if(!writing)ctrl?.abort();return;}
    void run(signal=>handle(act,id,signal));
  });
  d.addEventListener('keydown',e=>e.stopPropagation());
  d.addEventListener('cancel',e=>{e.preventDefault();if(!writing)shutdown();});
  d.addEventListener('close',()=>{if(exit===shutdown)shutdown();});
  const filter=()=>{limit=40;list.scrollTop=0;browse();};
  q.oninput=group.onchange=filter;
  historyMenu.onchange=()=>void run(signal=>handle('switchThread',historyMenu.value,signal));
  model.onchange=tools.onchange=()=>{
    if(!session||ctrl||edits.length)return;
    session.choice={model:model.value,mode:tools.value as ModelChoice['mode']};
    preferences(session.scope,session.choice);
    notice(chosen()+' · '+tools.selectedOptions[0].textContent+(tools.value==='tools'?'（使用兼容工具）':'')+' · 仅应用于当前工作台');
  };
  exit=shutdown;document.body.appendChild(d);choose(1);d.showModal();void run(refresh);
}
