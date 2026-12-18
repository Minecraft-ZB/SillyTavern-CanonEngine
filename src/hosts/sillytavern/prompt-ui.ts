import {defaultWriting,promptStages,promptMode,promptExample,narrativePrompt,playerVoice,originalPrompts,applyPrompt,deepClone,resolvePolicy,validNote,
  NARRATIVE_PACINGS,normalizePacing,t,type NarrativePacing,type PromptLayer,type PromptStage,type PromptPolicy,type PromptMode,type CanonEngine} from '../../core';
import {ctx,type StHost} from './st';
import {symbol} from './symbol';
import {type StSettings} from './settings';
import {checkpointScope,liveBuild} from './checkpoint';
import {scopeKeys,policyFor,savePage,modeNames,stages,checkFormat,estimate,conflicts} from './prompt-book';
import {storyForReview,detectExtraWrapperTags,parseExcludeTags,validAlias,formatAliases} from './story';
import {panelTags} from './affinity';
import {requestFor, laneName, type Lane} from './live-recall';
import {instructions,initInstructions} from './workshop-ai';
import {lastPrompt} from './prompt-samples';
import {ensureFeedbackStyle,setFieldError,clearFieldErrors,classifyError} from './ui-feedback';

const RESERVED_TAG=/^(?:story_scene|locator|bbi_image|combat_driver|story_driver|memory_log|wlog|status|affinity|selection|options|think|thinking|acg_think|analysis|reasoning|script|style|updatevariable|statusplaceholderimpl|jsonpatch)$/i;

export function validatePromptNote(text:string,label='规则'):string{
  const s=String(text??'');
  if(!s)return '';
  if(s.length>2000)return `${label}不能超过 2000 字（当前 ${s.length} 字），请精简后再保存。`;
  if(/\{\{/.test(s))return `${label}不支持酒馆宏语法（包含 {{...}}），请改为普通说明文字。`;
  if(/\[CANON[ _]ENGINE/i.test(s))return `${label}不能包含系统内部保留标记（[CANON ENGINE...]），请移除后再试。`;
  if(/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(s)||!validNote(s))return `${label}包含无效控制字符，请清理后再保存。`;
  return '';
}

export function validatePromptAlias(value:string,otherValue:string,affinity='',label='标签别名'):string{
  const v=String(value??'').trim();
  if(!v)return '';
  if(/[<>]/.test(v)){
    const stripped=v.replace(/[<>/\s]+/g,'')||'content';
    return `${label}不要带尖括号，请直接填标签名（例如填 ${stripped} 而不是 ${v}）。`;
  }
  if(/\s/.test(v))return `${label}只能填单个短标签名，不能包含空格。`;
  if(RESERVED_TAG.test(v))return `「${v}」属于系统内置或思考保留标签，不能用作${label}，请换一个名称。`;
  if(!validAlias(v))return `${label}须以字母、汉字或下划线开头，仅含字母、数字、下划线或短横线，且不超过 40 字。`;
  if(panelTags(affinity).includes(v.toLowerCase()))return `「${v}」已被关系面板标签占用，请改用其他名称。`;
  const other=String(otherValue??'').trim();
  if(other&&other.toLowerCase()===v.toLowerCase())return '正文别名与状态栏别名不能相同，请分别填写不同标签名。';
  return '';
}

export function validatePromptExclude(raw:string,affinity='',sceneVal='',statusVal=''):string{
  const s=String(raw??'').trim();
  if(!s)return '';
  const safe=formatAliases({scene:sceneVal.trim(),status:statusVal.trim()},affinity);
  const parsed=parseExcludeTags(s,affinity,safe.scene,safe.status);
  if(!parsed.invalid.length)return '';
  const first=parsed.invalid[0];
  if(/[<>]/.test(first)){
    const stripped=first.replace(/[<>/\s]+/g,'')||'silu';
    return `不要带尖括号，请直接填标签名（例如把 ${first} 改为 ${stripped}）。`;
  }
  const lower=first.toLowerCase();
  if(RESERVED_TAG.test(first)||panelTags(affinity).includes(lower)||lower===safe.scene||lower===safe.status){
    return `「${first}」与系统内置标签或已设置的别名冲突，不能加入额外忽略标签。`;
  }
  return `含无效标签名（${parsed.invalid.slice(0,3).join('、')}）：请填不带尖括号的短标签名，用逗号或空格分隔。`;
}

const titles:Record<PromptStage,string>={
  extract_user:'分辨行动、愿望、对白和场外要求，保留玩家决定的范围。',
  recall:'各专项独立选择证据。只查已知人物记忆，补查仅限一层直接前因。',
  mind:'限制角色能知道的事，避免把旁白资料当成亲身经历。',
  story:'主持世界或跟随卡片扮演。沿用预设的输出格式，保留玩家控制权。',
  discover:'在正文中定位需要查证的事实、称呼及物品归属。',
  evaluate:'核对时间、事实与人物关系，保留原有的结构校验与必达事件。',
  repair:'按审核意见修正冲突，兼顾正文、面板及续写格式。',
  workshop:'约束查阅与提案。写入仍须逐批确认，不开放数据库直写。'
};
const choices='<option value="legacy">原版</option><option value="guided">协作叙事</option><option value="character">角色视角</option>';
const scopes=['全局','角色卡','当前聊天'];
const scopeName=(k:string)=>scopes[k==='global'?0:k.startsWith('card-')?1:2];
const identity=(host:StHost)=>{
  const c=ctx(),card=c.characters?.[c.characterId];
  const keys=scopeKeys(host.isGroup()?'':card?.avatar||'',host.isGroup()?null:host.getCampaign());
  const trial=!!liveBuild&&checkpointScope(host)===liveBuild;
  return {keys,trial,card};
};
export function activePrompts(host:StHost,s:StSettings){
  const {keys,trial}=identity(host);
  return policyFor(s.promptBook,keys,trial,host.getCampaign()?.workshopPanel?.promptNotes);
}
const esc=(s:unknown)=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
function preview(engine:CanonEngine,k:PromptStage,p:PromptPolicy,sub=0,pacing?:NarrativePacing){
  if(k==='recall'){
    const l=lanes[sub];
    return requestFor(l,'','',!l.actor,p).messages[0].content;
  }
  if(k==='workshop')return applyPrompt(p,k,sub?initInstructions:instructions);
  if(k==='story')return narrativePrompt(p,playerVoice(engine.settings.playerVoice),false,pacing);
  return promptExample(p,k,playerVoice(engine.settings.playerVoice));
}
const lanes:Lane[]=[{role:'world',rows:[]},{role:'memory',actor:'人物',rows:[]},{role:'memory',rows:[]},{role:'assets',rows:[]},{role:'relation',rows:[]},{role:'promise',rows:[]},{role:'scene',rows:[]}];
const extras=Object.keys(originalPrompts).filter(k=>!Object.hasOwn(promptStages,k)) as (keyof typeof originalPrompts)[];
const count=(n:number)=>n.toLocaleString('en-US');
export function openPrompts(host:StHost,engine:CanonEngine,settings:()=>StSettings){
  if(document.getElementById('ce-prompts'))return;
  ensureFeedbackStyle();
  const {keys,trial,card}=identity(host),camp=host.getCampaign(),chat=host.chatId();
  const sample=String([...(ctx().chat||[])].reverse().find(m=>m?.mes&&!m.is_user&&!m.is_system)?.mes||'');
  const cardText=[card?.description,card?.data?.description,card?.data?.system_prompt,card?.data?.post_history_instructions].join('\n');
  const d=document.createElement('dialog');
  d.id='ce-prompts';d.setAttribute('aria-label','提示词管理中心');
  d.innerHTML=`<header><div class="cp-brand">${symbol('prompts')} 提示词管理中心</div><span class="cp-applied"></span>
    <button data-cmd="close" aria-label="关闭">${symbol('close')}</button></header>
    <div class="cp-bar"><label>编辑范围<select id="cp-scope"></select></label>
      <label>默认方案<select id="cp-mode"><option value="">继承</option>${choices}</select></label>
      <select id="cp-mobile" aria-label="选择步骤"></select>
      <button data-cmd="history">${symbol('clock')} 历史</button></div>
    <div class="cp-shell"><nav aria-label="生成与工具"></nav>
    <section class="cp-main">
      <div class="cp-heading"><strong></strong>
        <select id="cp-rule" aria-label="本步骤方案"><option value="">跟随方案</option><option value="legacy">本项用原版</option><option value="guided">本项用协作版</option></select>
      </div>
      <div class="cp-caption"></div>
      <div class="cp-pacing" role="radiogroup" aria-label="${esc(t('pacingTitle'))}">
        <div class="cp-pacing-head">
          <span class="cp-pacing-head-title">${esc(t('pacingTitle'))}</span>
          <small class="cp-pacing-scope">${esc(camp?t('pacingCurrent'):t('pacingDefault'))}</small>
        </div>
        <div class="cp-pacing-grid">${NARRATIVE_PACINGS.map(tier=>`<button type="button" class="cp-pacing-card" data-pacing="${tier}" role="radio" aria-checked="false"><span class="cp-pacing-title">${esc(t('pacing_'+tier))}</span><span class="cp-pacing-desc">${esc(t('pacingDesc_'+tier))}</span></button>`).join('')}</div>
        <small class="cp-pacing-note">${esc(t('pacingRedline'))}</small>
      </div>
      <div class="cp-editor">
        <label for="cp-note">补充规则</label><span class="cp-counter"></span>
        <textarea id="cp-note" rows="3" maxlength="2000" placeholder="例如，以角色当时知道的信息为准，保留她惯用的称呼。"></textarea>
        <small class="cp-origin"></small>
      </div>
      <details class="cp-writing"><summary>编辑正文写作规则</summary>
        <small>可自定义协作版的文风和节奏。留空继承上层规则，原版不使用。玩家控制权与数据核对仍生效。</small>
        <textarea id="cp-writing" rows="5" maxlength="2000" aria-label="正文写作规则"></textarea>
        <button data-cmd="fill">载入内置写作规则</button></details>
      <details class="cp-format"><summary>正文与状态栏标签</summary>
        <div class="cp-pair"><label>正文别名<input maxlength="40" id="cp-scene" placeholder="例如 content"></label>
        <label>状态栏别名<input maxlength="40" id="cp-status" placeholder="例如 player_status"></label></div>
        <div class="cp-pair"><label>额外忽略标签<input maxlength="200" id="cp-exclude" placeholder="例如 silu, weizhi（逗号或空格分隔）"></label></div>
        <small>别名各填一个短标签名；额外忽略标签用于排除世界书或预设附带的非正文区块（如思路、位置面板），不带尖括号。存档原文不变。</small>
        <div class="cp-sample"></div></details>
      <div class="cp-alert" role="status"></div>
      <div class="cp-quick" hidden></div>
      <div class="cp-tabs" role="group" aria-label="预览内容">
        <button data-tab="next">生效预览</button><button data-tab="old">原版</button>
        <button data-tab="last">最近请求</button><button data-tab="archive">其他模板</button>
      </div>
      <div class="cp-metrics"><select id="cp-sub" aria-label="查看子任务"></select><span></span></div>
      <small class="cp-explain"></small><pre tabindex="0"></pre>
    </section></div>
    <footer><button data-cmd="reset">恢复继承</button><span role="status"></span><button class="cp-primary" data-cmd="save">保存设置</button></footer>
    <div class="cp-confirm" hidden><section><strong></strong><div></div><div class="cp-actions"><button data-cmd="back">返回</button><button class="cp-primary" data-cmd="yes">确认保存</button></div></section></div>`;
  const find=<T extends HTMLElement=HTMLElement>(selector:string)=>d.querySelector<T>(selector)!;
  const select=(id:string)=>find<HTMLSelectElement>('#cp-'+id);
  const cmd=(id:string)=>find<HTMLButtonElement>('[data-cmd="'+id+'"]');
  const note=find<HTMLTextAreaElement>('#cp-note'),scope=select('scope'),mode=select('mode'),single=select('rule'),sub=select('sub'),mobile=select('mobile');
  const writing=find<HTMLTextAreaElement>('#cp-writing');
  const scene=find<HTMLInputElement>('#cp-scene'),status=find<HTMLInputElement>('#cp-status'),exclude=find<HTMLInputElement>('#cp-exclude');
  const formatDetails=find<HTMLDetailsElement>('.cp-format'),quick=find('.cp-quick'),pacingBox=find('.cp-pacing');
  const main=find('.cp-main'),pre=find('pre'),feedback=find('footer span'),overlay=find('.cp-confirm'),body=find('.cp-confirm section>div');
  let k:PromptStage='story',tab='next',key=keys.at(-1)!,draft:PromptLayer={},start='',version='';
  let decision:(()=>void)|undefined;
  let pacingBusy=false;
  const currentPacing=():NarrativePacing=>typeof engine.pacing==='function'?engine.pacing():normalizePacing(host.getCampaign()?.pacing??settings().narrativePacing);
  const changed=()=>JSON.stringify(draft)!==start;
  const page=()=>settings().promptBook?.[key];
  const policy=()=>policyFor({...settings().promptBook,[key]:{current:draft,prior:[]}},keys,trial,camp?.workshopPanel?.promptNotes);
  const same=()=>host.chatId()===chat&&camp===host.getCampaign()&&identity(host).keys.join('/')===keys.join('/');
  const close=()=>{d.close();d.remove();};
  const cancel=()=>{for(const el of Array.from(d.children) as HTMLElement[])el.inert=false;overlay.hidden=true;decision=undefined;};
  const confirm=(title:string,content:string,yes:string,fn?:()=>void)=>{
    find('.cp-confirm strong').textContent=title;body.textContent=content;
    for(const el of Array.from(d.children) as HTMLElement[])if(el!==overlay)el.inert=true;
    cmd('yes').hidden=!fn;cmd('yes').textContent=yes;decision=fn;overlay.hidden=false;cmd('back').focus();
  };
  const discard=(fn:()=>void)=>changed()?confirm('尚有未保存的更改','离开后将放弃这个范围的修改。','放弃修改',fn):fn();
  for(const id of keys)scope.add(new Option(scopeName(id),id));
  for(const [i,id] of stages.entries()){
    const b=document.createElement('button');
    b.dataset.step=id;
    b.innerHTML='<span>0'+(i+1)+'</span>'+promptStages[id]+'<i></i>';
    find('nav').append(b);
    mobile.add(new Option(promptStages[id],id));
  }
  function syncFieldErrors(p:PromptPolicy,affinity:string){
    const noteErr=validatePromptNote(note.value,'补充规则');
    const writingErr=k==='story'?validatePromptNote(writing.value,'正文写作规则'):'';
    const effScene=scene.value.trim()||p.scene;
    const effStatus=status.value.trim()||p.status;
    const sceneErr=k==='story'?validatePromptAlias(scene.value,effStatus,affinity,'正文别名'):'';
    const statusErr=k==='story'?validatePromptAlias(status.value,effScene,affinity,'状态栏别名'):'';
    const excludeErr=k==='story'?validatePromptExclude(exclude.value,affinity,effScene,effStatus):'';
    setFieldError(note,noteErr);
    setFieldError(writing,writingErr);
    setFieldError(scene,sceneErr);
    setFieldError(status,statusErr);
    setFieldError(exclude,excludeErr);
    const anyDraftNoteErr=!!(draft.writing&&!validNote(draft.writing))||Object.values(draft.rules??{}).some(r=>!!r?.note&&!validNote(r.note));
    return !!(noteErr||writingErr||sceneErr||statusErr||excludeErr||anyDraftNoteErr);
  }
  function render(){
    const p=policy(),enabled=promptMode(p,k);
    const warn=conflicts(p,sample,cardText);
    const affinity=host.settings()?.affinityTags||'';
    const hasFieldErr=syncFieldErrors(p,affinity);
    const bad=checkFormat(p,affinity);
    if(bad)warn.unshift(bad);
    let extraDetected:string[]=[];
    let needGuided=false;
    if(sample){
      const structured=/<(?:story_scene|status|selection|affinity|story_driver|player_status|UpdateVariable)\b/i.test(sample);
      const storyMode=p.rules.story?.mode??p.mode,repairMode=p.rules.repair?.mode??p.mode;
      needGuided=structured&&(storyMode==='legacy'||repairMode==='legacy');
      extraDetected=detectExtraWrapperTags(sample,affinity,p);
    }
    if(k==='story'&&sample){
      const prose=storyForReview(sample,affinity,p);
      const split=prose!==sample;
      find('.cp-sample').textContent='最近一条回复 · '+(split?'审核副本 '+count(sample.length)+' → '+count(prose.length)+' 字符':'保留全文审核');
      if(!split&&/<(?:status|story_driver|player_status|affinity|selection)[\s>]/i.test(sample))warn.push('最近回复中仍有面板进入审核，请展开上方标签设置，核对正文边界。');
      if(extraDetected.length)warn.push('最近回复中检测到可能属于预设或世界书的区块标签：'+extraDetected.map(t=>'<'+t+'>').join('、')+'。如非正文，可一键加入「额外忽略标签」避免误拦。');
    }
    find('.cp-alert').textContent=warn.slice(0,4).join('\n');
    quick.replaceChildren();
    if(needGuided){
      const b=document.createElement('button');
      b.type='button';b.className='cp-quick-btn';b.textContent='一键切到协作叙事（保面板）';
      b.onclick=()=>{
        draft.mode='guided';
        if(draft.rules?.story?.mode==='legacy'){delete draft.rules.story.mode;if(!draft.rules.story.note)delete draft.rules.story;}
        if(draft.rules?.repair?.mode==='legacy'){delete draft.rules.repair.mode;if(!draft.rules.repair.note)delete draft.rules.repair;}
        if(draft.rules&&!Object.keys(draft.rules).length)delete draft.rules;
        refresh();
      };
      quick.append(b);
    }
    if(extraDetected.length){
      const b=document.createElement('button');
      b.type='button';b.className='cp-quick-btn';b.textContent='忽略检测到的标签（'+extraDetected.join(', ')+'）';
      b.onclick=()=>{
        const cur=parseExcludeTags(draft.exclude||'',affinity,draft.scene||'',draft.status||'').tags;
        draft.exclude=[...new Set([...cur,...extraDetected])].join(', ');
        formatDetails.open=true;
        refresh();
      };
      quick.append(b);
    }
    quick.hidden=!quick.childElementCount;
    find('.cp-applied').textContent=(camp?.enabled?'本局':'默认')+' · '+modeNames[p.mode]+(changed()?' · 草稿':'');
    find('.cp-caption').textContent=titles[k];
    find('.cp-heading strong').textContent=promptStages[k];
    find('.cp-counter').textContent=note.value.length+' / 2000';
    const src=keys.slice().reverse().find(id=>(id===key?draft:settings().promptBook?.[id]?.current)?.rules?.[k]?.note!==undefined);
    find('.cp-origin').textContent='当前聊天预览 · '+modeNames[enabled]+(src?' · 补充来自'+scopeName(src):'')+(p.local?.[k]?' · 另有工作台本局补充':'')+
      (enabled==='legacy'?' · 原版暂停应用补充。':' · 更具体的设置优先。');
    for(const b of Array.from(d.querySelectorAll<HTMLButtonElement>('nav button'))){
      const id=b.dataset.step as PromptStage;
      b.setAttribute('aria-pressed',String(id===k));
      b.querySelector('i')!.textContent=p.rules[id]?.note||p.local?.[id]?'●':promptMode(p,id)==='legacy'?'原':'';
    }
    for(const b of Array.from(d.querySelectorAll<HTMLButtonElement>('[data-tab]')))b.setAttribute('aria-pressed',String(tab===b.dataset.tab));
    const activePacing=currentPacing();
    for(const b of Array.from(d.querySelectorAll<HTMLButtonElement>('.cp-pacing-card'))){
      const on=b.dataset.pacing===activePacing;
      b.classList.toggle('is-on',on);
      b.setAttribute('aria-checked',String(on));
    }
    const n=Number(sub.value)||0;
    let value='',caption='',metrics='';
    if(tab==='last'){
      const last=lastPrompt(k);
      value=last?.text??'本页尚未捕获此步骤的请求。无需发送测试消息，下一次正常使用后可在这里查看。';
      caption='仅保留当前页面各步骤最近一次的请求文本。已过滤常见凭据，可能含私密剧情。切换聊天后清空。';
      if(last)metrics=new Date(last.at).toLocaleTimeString()+' · '+count(last.size)+' 字符';
    }else if(tab==='archive'){
      value=originalPrompts[extras[n]];caption='其他内置模板仅供查阅。当前步骤的编辑不会改动这里。';
    }else{
      const old=preview(engine,k,resolvePolicy(false,[]),n);
      value=tab==='old'?old:preview(engine,k,p,n,k==='story'?activePacing:undefined);
      caption=tab==='old'?'1.63.0 基线模板，按当前玩家权限展示。':'按草稿预览固定规则。聊天内容、动态事实、具体工具格式与附加条件以最近请求为准。';
      const delta=value.length-old.length;
      if(delta)metrics=' · 比原版'+(delta>0?'+':'')+count(delta)+' 字符';
    }
    if(tab!=='last')metrics=count(value.length)+' 字符 · 约 '+count(estimate(value))+' Token'+metrics;
    find('.cp-metrics span').textContent=metrics;
    find('.cp-explain').textContent=caption;pre.textContent=value;
    cmd('save').disabled=!changed()||!!bad||hasFieldErr;
    feedback.textContent=hasFieldErr||bad?'请先修正标红的输入项再保存':changed()?'更改尚未生效':'';
  }
  function refresh(){
    clearFieldErrors(d);
    scope.value=key;mode.value=draft.mode??'';mobile.value=k;
    const r=draft.rules?.[k];
    single.value=r?.mode??'';note.value=r?.note||'';
    scene.value=draft.scene||'';status.value=draft.status||'';exclude.value=draft.exclude||'';
    pacingBox.hidden=find('.cp-format').hidden=find('.cp-writing').hidden=k!=='story';
    writing.value=draft.writing||'';writing.placeholder=defaultWriting;
    sub.replaceChildren();
    const labels=tab==='archive'?extras:tab==='last'?[]:k==='recall'?lanes.map(laneName):k==='workshop'?['通用工具','初始化资产']:[];
    labels.forEach((label,i)=>sub.add(new Option(label,String(i))));
    sub.hidden=!labels.length;
    render();pre.scrollTop=0;
  }
  function load(){
    const saved=page();
    draft=deepClone(saved?.current??{});
    start=JSON.stringify(draft);version=JSON.stringify(saved??null);refresh();
  }
  function save(){
    if(!same()){close();return;}
    if(engine.isBusy()||engine.status.phase==='reconciling'){feedback.textContent='请等当前回合结束再保存';return;}
    if(JSON.stringify(page()??null)!==version){feedback.textContent='设置已变化，请重新打开';return;}
    const s=settings();
    try{
      if(!ctx().saveSettingsDebounced)throw Error('酒馆未提供保存接口');
      const next=savePage(s.promptBook,key,draft);
      const err=checkFormat(policy(),host.settings()?.affinityTags);
      if(err)throw Error(err);
      const prev=s.promptBook;
      s.promptBook=next;
      try{ctx().saveSettingsDebounced();}catch(e){s.promptBook=prev;throw e;}
      load();feedback.textContent='已应用 · 下次请求生效';
    }catch(e){
      const friendly=classifyError(e);
      feedback.textContent=friendly.kind==='validation'?(e as Error).message:friendly.title+'：'+friendly.reason;
    }
  }
  function history(){
    confirm('版本历史 · '+scopeName(key),'最近 5 次保存前的设置。选中后可预览，确认保存才会应用。','');
    const prior=page()?.prior??[];
    if(!prior.length)body.textContent='这个范围还没有历史版本。';
    for(const item of prior){
      const b=document.createElement('button');
      b.textContent=new Date(item.at).toLocaleString()+' 之前 · '+(item.layer.mode?modeNames[item.layer.mode]:'继承')+' · 载入草稿';
      b.onclick=()=>{draft=deepClone(item.layer);cancel();refresh();};
      body.append(b);
    }
  }
  function switchStep(id:PromptStage){
    k=id;tab='next';refresh();main.scrollTop=0;
  }
  const writeRule=()=>{
    const rules=draft.rules??={};
    const value={...rules[k]};
    if(single.value)value.mode=single.value as PromptMode;else delete value.mode;
    if(note.value.trim())value.note=note.value;else delete value.note;
    if(value.note||value.mode)rules[k]=value;else delete rules[k];
    if(!Object.keys(rules).length)delete draft.rules;
    render();
  };
  note.oninput=single.onchange=writeRule;
  const changeWriting=()=>{if(writing.value.trim())draft.writing=writing.value;else delete draft.writing;render();};
  writing.oninput=changeWriting;
  cmd('fill').onclick=()=>{writing.value=defaultWriting;changeWriting();writing.focus();};
  for(const [el,name] of [[scene,'scene'],[status,'status'],[exclude,'exclude']] as const)el.oninput=()=>{
    if(el.value.trim())draft[name]=el.value.trim();else delete draft[name];
    render();
  };
  mode.onchange=()=>{if(mode.value)draft.mode=mode.value as PromptMode;else delete draft.mode;render();};
  scope.onchange=()=>{const next=scope.value;scope.value=key;discard(()=>{key=next;load();});};
  mobile.onchange=()=>switchStep(mobile.value as PromptStage);
  sub.onchange=()=>{render();pre.scrollTop=0;};
  cmd('close').onclick=()=>discard(close);
  cmd('history').onclick=history;
  cmd('reset').onclick=()=>confirm('恢复本范围的继承设置','将清除这个范围的方案、全部步骤补充和标签别名。其他范围与工作台记录保留。','载入草稿',()=>{draft={};refresh();});
  cmd('save').onclick=()=>{
    const before=page()?.current??{};
    const changedSteps=stages.filter(id=>JSON.stringify(before.rules?.[id])!==JSON.stringify(draft.rules?.[id])).map(id=>promptStages[id]);
    const scopeText=key==='global'?'所有未覆盖的角色卡和聊天':key.startsWith('card-')?'当前角色卡下未单独覆盖的聊天':'仅当前聊天';
    const summary=[scopeText,before.mode!==draft.mode?'默认方案改为'+(draft.mode?modeNames[draft.mode]:'继承'):'',
      changedSteps.length?'调整步骤 · '+changedSteps.join('、'):'',before.scene!==draft.scene||before.status!==draft.status||before.exclude!==draft.exclude?'更新标签识别规则':'',before.writing!==draft.writing?'更新正文写作规则':'',
      '设置随酒馆账户保存。从下一次请求生效，不会改写旧消息或重新请求模型。'];
    confirm('确认保存 · '+scopeName(key),summary.filter(Boolean).join('\n'),'确认保存',save);
  };
  cmd('back').onclick=cancel;
  cmd('yes').onclick=()=>{const fn=decision;cancel();fn?.();};
  async function selectPacing(next:NarrativePacing){
    if(pacingBusy)return;
    if(!same()){close();return;}
    const tier=normalizePacing(next);
    pacingBusy=true;
    const cards=Array.from(d.querySelectorAll<HTMLButtonElement>('.cp-pacing-card'));
    for(const c of cards)c.disabled=true;
    try{
      let statusMsg='';
      if(engine.campaign()){
        await engine.setPacing(tier);
        statusMsg=t('pacingSwitched').replace('{tier}',t('pacing_'+tier));
      }else{
        const s=settings();
        s.narrativePacing=tier;
        engine.settings.narrativePacing=tier;
        ctx().saveSettingsDebounced?.();
        statusMsg=t('pacingDefaultSwitched').replace('{tier}',t('pacing_'+tier));
      }
      render();
      feedback.textContent=statusMsg;
    }catch(e){
      const friendly=classifyError(e);
      feedback.textContent=friendly.kind==='validation'?(e as Error).message:friendly.title+'：'+friendly.reason;
    }finally{
      pacingBusy=false;
      for(const c of cards)c.disabled=false;
    }
  }
  d.onclick=e=>{
    const b=(e.target as Element).closest<HTMLElement>('button');
    if(b?.dataset.step)switchStep(b.dataset.step as PromptStage);
    if(b?.dataset.tab){tab=b.dataset.tab;refresh();}
    if(b?.dataset.pacing)void selectPacing(b.dataset.pacing as NarrativePacing);
  };
  d.oncancel=e=>{e.preventDefault();if(!overlay.hidden)cancel();else discard(close);};
  d.onclose=()=>d.remove();
  load();document.body.append(d);d.showModal();
}
