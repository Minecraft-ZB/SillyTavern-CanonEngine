import type { World, Ability, Category, Event as Occurrence } from './contracts.ts';
import { formatTick } from '../core/domain/time';
import { recallRange } from './memory.ts';
import { canonical, ensure } from './contracts.ts';
import { inspectRetrieval } from './retrieve.ts';

const $=(id:string)=>document.getElementById(id)!;
const input=$('search') as HTMLInputElement;
const embedded=$('snapshot').textContent;
if (embedded) {
  const payload=Uint8Array.from(atob(embedded),ch=>ch.charCodeAt(0));
  const {state,label}=JSON.parse(new TextDecoder().decode(payload));
  mount(state,label);
} else {
  $('picker').hidden=false;
  const file=$('choose') as HTMLInputElement;
  file.onchange=async()=>{
    const f=file.files?.[0];
    if(!f)return;
    file.disabled=true;
    try {
      ensure(f.size<=64*1024*1024,'SIZE');
      const copy=JSON.parse(await f.text());
      ensure(copy.version===1 && copy.state?.schemaVersion===1 && copy.state.imported?.mode==='review-only','VERSION');
      const bytes=new TextEncoder().encode(canonical(copy.state));
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
      ensure(hash===copy.hash,'BAD_BACKUP');
      mount(copy.state,'本局回放 · '+f.name);
      $('picker').hidden=true;
    }catch {
      $('problem').textContent='文件校验失败。请使用本工具生成的完整 world.ce2.json，最大 64 MB。';
      file.value='';file.disabled=false;
    }
  };
}

function mount(w:World,label:string) {
const info=w.imported!;
const entities=new Map(info.entities.map(p=>[p.id,p]));
const names=(ids:string[])=>ids.map(id=>entities.get(id)?.name??id).join('、');
const eventMap=new Map(w.events.map(e=>[e.id,e]));
const floors=new Map(w.messages.map((m,i)=>[m.id,i+1]));
const latest=info.panels.at(-1);
const holes=w.events.filter(e=>e.evidence!.missingCauses.length);
const time=(t:number)=>formatTick(t,info.originDate).split(' (D')[0];
const origin:Record<string,string>={bootstrap:'开局背景',gm:'酒馆回复',player:'玩家行动',offscreen:'场外事件',canon:'已裁定',intervention:'干预'};
const levels:Record<string,string>={detail:'清楚',gist:'大概记得',none:'想不起来'};
const list=$('list');
function add<K extends keyof HTMLElementTagNameMap>(parent:HTMLElement,tag:K,text='',cls='') {
  const node=document.createElement(tag);
  node.textContent=text;node.className=cls;parent.append(node);return node;
}
function button(parent:HTMLElement,text:string,fn:()=>void){
  const b=add(parent,'button',text);b.onclick=fn;return b;
}
function choose(label:string,id:string,options:string[][],current:string,fn:(v:string)=>void) {
  const sel=add(add($('tools'),'label',label),'select');
  sel.id=id;
  for(const [value,text] of options) sel.add(new Option(text,value));
  sel.value=current;
  sel.onchange=()=>{fn(sel.value);refresh();};
}
$('title').textContent=label;
$('time').textContent='剧情时间 '+time(w.now)+'　·　当前选中回复　·　只在此页面计算，不会写回酒馆';
for(const [n,text] of [[w.messages.length,'已核对的消息'],[w.events.length,'已发生的事件'],[w.memories.length,'角色知情记录'],[latest?.rows.length??0,'最近好感栏人数']] as const){
  const el=add($('stats'),'div');add(el,'strong',String(n));add(el,'small',text);
}
const audit=$('audit');
add(audit,'p','已复核 '+info.records.length+' 条世界记录、'+info.facts.length+' 组状态变化和 '+info.panels.length+' 次完整好感栏。当前版本 '+info.version+'，记录修订号 '+info.revision+'。');
add(audit,'p','开局背景单独显示。好感栏只代表当时的数值。角色记忆只采用明确知情记录，未标明知情人的事件不会自动分给所有角色。玩家知情情况保留在事件依据中，不替玩家模拟遗忘。');
add(audit,'p','仅在本机查看。消息保留选中版本的叙事，已分离预设附加块。未导入非选中回复、隐藏推理和原作后续。重新导入才能反映酒馆的新消息。');
const norm=(s:string)=>s.normalize('NFKC').toLowerCase().trim();
const byTime=[...w.events].reverse().sort((a,b)=>b.at-a.at);
const actorOptions=Object.keys(w.profiles).map(id=>[id,names([id]),String(w.memories.filter(m=>m.owner===id).length)])
  .sort((a,b)=>Number(b[2])-Number(a[2])).map(([id,name,count])=>[id,name+' · '+count]);
let tab=0, filter='live', limit=20, focusId='', owner=actorOptions[0]?.[0]??'', ability:Ability='ordinary', days=0, category:Category='conversation',panelIndex=info.panels.length-1;
function jump(index:number,id:string){
  switchTab(index,id);$('tabs').scrollIntoView({block:'start'});
}
for(const e of holes) {
  const floor=floors.get(e.source);
  button(audit,'查看第 '+floor+' 条消息的前因缺口',()=>jump(0,e.id));
}
if(holes.length) ($('quality') as HTMLDetailsElement).querySelector('summary')!.textContent+=' · '+holes.length+' 处前因缺口';

function showEvent(e:Occurrence) {
  const p=e.evidence!, floor=floors.get(e.source);
  const el=add(list,'article'), line=add(el,'div','','line');
  add(line,'span',origin[p.origin]??p.origin,'chip');
  const chLabels:Record<string,string>={direct_message:'私聊',group_channel:'群聊',public_media:'公开媒体'};
  if((p.channel&&p.channel!=='in_person')||p.channelNote) add(line,'span',p.channelNote||chLabels[p.channel||'']||p.channel||'','chip');
  if(p.anonymous) add(line,'span','匿名','chip warn');
  if(p.unverified) add(line,'span','未核实','chip warn');
  add(line,'small',time(e.at)+(p.hi!==e.at?' 至 '+time(p.hi):'')+(p.precision==='approx'?' · 约':''));
  add(el,'h2',p.title);
  add(el,'p',e.account);
  const who=names([...new Set([...p.actors,...p.affected])]);
  add(el,'div',[who,names(p.places)].filter(Boolean).join('　·　'),'hint');
  if(p.knowers.length) add(el,'div','明确知情　'+names(p.knowers)+(p.visibility==='secret'?'　·　秘密':'　·　限知'),'hint');
  if(p.missingCauses.length) add(el,'span','缺少 '+p.missingCauses.length+' 个原始前因，未自动补写','chip warn');
  const actions=add(el,'div','','actions');
  if(floor) button(actions,'查看第 '+floor+' 条消息',()=>jump(3,e.source));
  for (const id of e.causes) button(actions,'前因 · '+eventMap.get(id)!.evidence!.title,()=>jump(0,id));
}
const tabs=['本局事件','角色记忆','关系与好感','对话正文','检索试验'];
const nav=tabs.map((text,i)=>button($('tabs'),text,()=>switchTab(i)));
function switchTab(i:number,focus='') {
  tab=i;input.value='';focusId=focus;limit=20;
  nav.forEach((node,j)=>node.classList.toggle('active',j===tab));
  $('tools').replaceChildren();
  input.placeholder=['人物、地点、事件或关键词','在此人的知情记录里搜索','人物或关系描述','搜索正文或输入 #消息序号','输入问题、角色名或地点'][i];
  if(tab===0) {
    filter=focus?'all':'live';
    choose('来源','origin',[['live','本局推进'],['all','全部已发生'],['player','玩家行动'],['gm','酒馆回复'],['offscreen','场外事件'],['bootstrap','开局背景'],['missing','前因待核对']],filter,v=>{filter=v;focusId='';});
  }
  if(tab===1) {
    choose('人物','actor',actorOptions,owner,v=>owner=v);
    choose('试验人设','ability',[['ordinary','普通'],['perfect','过目不忘'],['forgetful','容易忘记琐事']],ability,v=>ability=v as Ability);
    choose('再过多久','days',[['0','当前时刻'],['3','3 天'],['30','30 天'],['365','1 年']],String(days),v=>days=Number(v));
    choose('假定重要性','importance',[['conversation','日常交谈'],['food','普通琐事'],['joke','玩笑约定'],['major','重大经历'],['rescue','永久核心']],category,v=>category=v as Category);
  }
  if(tab===2) choose('好感栏来源','panel',info.panels.map((p,j)=>[String(j),'第 '+p.floor+' 条消息']).reverse(),String(panelIndex),v=>panelIndex=Number(v));
  $('help').textContent=[
    '默认只列本局推进的记录。选择「开局背景」可单独看已裁定的前情。'+(holes.length?'有 '+holes.length+' 条事件缺少原始前因。':''),
    '这里只对明确知情的非玩家角色做假设试验。按事件时间区间估算从那时到现在的遗忘，采用直接追问、较保守的精度。重要性和人设只影响本次预览，不代表角色真实认知。标题是核对依据。',
    '来自选中回复的最后一份完整好感栏。可改选其他楼层对照。数值和共同经历都不会自动变成人物记忆。',
    '仅显示选中的正文。消息按文件顺序从 1 编号，最新在前。',
    '模拟世界核对。输入关键词，查看标签命中、前因追溯与文字候选。结果仅供本人查证，不代表在场人物知道这些事。'
  ][i];
  render();
}
function refresh(){limit=20;render();}
function render(){
  list.replaceChildren();
  const term=norm(input.value);
  let total=0;
  let summary='';
  const matches=(s:string)=>!term||norm(s).includes(term);
  if(tab===0){
    const rows=byTime.filter(e=>(!focusId||e.id===focusId) && (filter==='all' ||
      (filter==='missing'?e.evidence!.missingCauses.length:filter==='live'?e.evidence!.origin!=='bootstrap':e.evidence!.origin===filter))
      && matches([e.account,...e.tags].join(' ')));
    total=rows.length;rows.slice(0,limit).forEach(showEvent);
  }
  if(tab===1) {
    const rows=w.memories.filter(m=>m.owner===owner&&matches(m.detail+' '+eventMap.get(m.source)!.tags.join(' ')))
      .sort((a,b)=>b.learned-a.learned);
    total=rows.length;
    for (const m of rows.slice(0,limit)){
      const e=eventMap.get(m.source)!, elapsed=w.now+days*1440;
      const result=recallRange({...m,learned:e.at,category,protected:category==='rescue'},
        [{from:e.at,ability}],Math.max(e.at,elapsed-(m.learned-e.at)),elapsed,1);
      const el=add(list,'article'),line=add(el,'div','','line');
      add(line,'span',result?levels[result.level]:'不可回忆','chip');
      add(line,'small',time(e.at)+'　·　试验清晰度 '+((result?.r??0)*100).toFixed(1)+'%');
      add(el,'h2',m.detail);
      button(add(el,'div','','actions'),'核对原事件',()=>jump(0,e.id));
    }
  }
  if(tab===2){
    const panel=info.panels[panelIndex];
    const rows=panel?.rows.filter(r=>matches(r.name+' '+r.bond))??[];
    total=rows.length;
    for(const r of rows.slice(0,limit)){
      const el=add(list,'article'),line=add(el,'div','','line');
      add(line,'h2',r.name);add(line,'span','好感 '+r.affinity+'　·　信任 '+r.trust,'chip');add(el,'p',r.bond);
      button(add(el,'div','','actions'),'相关事件',()=>{jump(0,'');input.value=r.name;refresh();});
    }
  }
  if(tab===3){
    const rows=w.messages.filter(m=>(!focusId||m.id===focusId) && (/^#\d+$/.test(term)?Number(term.slice(1))===floors.get(m.id):matches(m.text))).reverse();
    total=rows.length;
    for(const m of rows.slice(0,limit)){
      const el=add(list,'article');add(el,'span','#'+floors.get(m.id)+' · '+(m.role==='user'?'玩家':'酒馆回复'),'chip');
      add(el,'p',m.text);
      for(const e of byTime.filter(e=>e.source===m.id)) button(add(el,'div','','actions'),e.evidence!.title,()=>jump(0,e.id));
    }
  }
  if(tab===4 && term) {
    const {facts,optional,missing}=inspectRetrieval(w,{text:term});
    const results=[...facts.map(f=>({id:f.id,kind:[f.reasons.includes('tag')?'标签命中':'',f.reasons.includes('cause')?'前因追溯':''].filter(Boolean).join(' · ')})),
      ...optional.map(f=>({id:f.id,kind:'文字候选 · 尚未确认'}))];
    total=results.length;
    summary='必查 '+facts.length+' 条 · 文字候选 '+optional.length+' 条'+(missing.length?' · 前因缺失 '+missing.length+' 处，暂不能通过复核':'');
    for(const r of results.slice(0,limit)) {
      showEvent(eventMap.get(r.id)!);
      const marker=document.createElement('span');
      marker.className='chip';marker.textContent=r.kind;list.lastElementChild!.prepend(marker);
    }
  }
  $('count').textContent=summary||(total?'共 '+total+' 条　·　已显示 '+Math.min(limit,total)+' 条':tab===4&&!term?'输入一句话开始检索':'没有符合条件的记录');
  if(focusId) button($('count'),'返回列表',()=>switchTab(tab));
  $('load').hidden=total<=limit;
}
$('load').onclick=()=>{limit+=20;render();};
$('reset').onclick=()=>{owner=actorOptions[0]?.[0]??'';ability='ordinary';days=0;category='conversation';panelIndex=info.panels.length-1;switchTab(tab);};
input.oninput=()=>{focusId='';refresh();};
switchTab(0);
$('content').hidden=false;
}
