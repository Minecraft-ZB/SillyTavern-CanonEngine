import {modelId,panelStore,selectModelId} from './panel-preferences';
import {cardKey} from './atlas-source';
import {newId,validatePackText,storyLabels,type CanonEngine,type LoadedPack,type PackEdge} from '../../core';
import type {StHost} from './st';
import {openAtlas} from './atlas-ui';
import {briefId} from './atlas-pack';
import {symbol} from './symbol';
import {listLibrary,loadFromLibrary,saveToLibrary} from './library';
import {monitorCenter} from './checkpoint';
import {clean} from './monitor-model';
import {modelChoices,openAI} from './workshop-model';
import {emptyWorld,loadWorld,encodeWorld,connect,removeScene,blankScene,timing,timeText,sceneTime,sortedEvents,
  names,resolveNames,splitBook,type Draft,type Scene,type Passage} from './world-draft';
import {runSelection} from './world-extract';
import {account,readSource,draftFile,downloadPack,timeIndex} from './world-files';
import {checkLabel,hasEstimate,editedTime,upgradeDraft,timeReviewMessages,readTimeReview} from './world-time';

const esc=(v:unknown)=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const option=(id:string,name:string)=>`<option value="${esc(id)}">${esc(name)}</option>`;
const labels={precedes:'先于',motivates:'促成',enables:'使之成为可能',related:'关联'};
const state={ready:'待处理',failed:'失败',done:'完成'};
const referenceLabels=[storyLabels.side,storyLabels.past,storyLabels.fiction,storyLabels.rule,storyLabels.unknown];

// Keep the reading list separate from both playable scenes and passages
// awaiting extraction. Never expose arbitrary editorial notes or raw JSON.
export function studioReadings(sources:Draft['world']['sources']){
  const readings:Draft['world']['sources']=[];
  for(const {kind,id,title,locator,notes} of sources){
    if(kind!=='editorial'||!notes?.trim())continue;
    if(/^story_[\w.-]+$/.test(id)&&referenceLabels.some(label=>title.startsWith(label+' · '))){
      readings.push({id,kind,title,locator,notes});
      continue;
    }
    const prefix=/^fiction_[a-f0-9]{24}$/.test(id)?storyLabels.fiction+' · ':/^dream_[a-f0-9]{24}$/.test(id)?'梦境幻象 · ':'';
    if(!prefix||!title.startsWith(prefix))continue;
    try{
      const data=JSON.parse(notes),r=data?.record;
      if(data?.version!==1||data.gate!==undefined||!r||r.exclude||
         !['history','quest','person','org','place','item','relation','rule'].includes(r.kind)||
         typeof r.name!=='string'||title!==prefix+r.name||
         typeof r.text!=='string'||!r.text.trim()||typeof r.result!=='string'||typeof r.condition!=='string')continue;
      if(r.kind==='quest'){
        if(!/^原作进程(?:·.+)?$/.test(r.condition)||/如果|假如|分支|选择|好感|变量|解锁|(?:getvar|stat_data|unlock|branch|choice)\b|[><≥≤=!&|{}]/i.test(r.condition))continue;
      }else if(r.condition)continue;
      readings.push({id,kind,title,locator,notes:[r.text,r.result].filter(Boolean).join('\n')});
    }catch{/* An unrecognised source is kept in the draft, never displayed. */}
  }
  return readings;
}
const panes=['素材','时间线','编辑'];
const shell=()=>`<header><b>${symbol('graph')} 世界线工作台</b>
<button data-do="reset">新建</button><button data-do="load">打开</button><button data-do="save">保存草稿</button>
<button class="ws-primary" data-do="publish">检查与导出</button>
<button data-do="close" aria-label="关闭">${symbol('close')}</button></header>
<nav>${panes.map((s,i)=>`<button data-pane="${i}">${s}</button>`).join('')}</nav>
<main>
<section class="ws-input">
<h3>作品设置</h3>
<label>世界线名称<input id="ws-title" maxlength="180"></label>
<div class="ws-pair"><label>第 0 天的含义<input id="ws-origin" placeholder="如 2020-01-01"></label><label>版本<input id="ws-version"></label></div>
<details><summary>作品简介</summary><textarea id="ws-desc" aria-label="作品简介" rows="3"></textarea></details>
<label class="ws-expand" hidden><input type="checkbox" id="ws-expand">按新增事件扩展时间范围</label>
<div id="ws-sandbox" hidden></div>
<button data-do="brief" hidden>简略时间线 · 选择补全</button>
<button data-do="readings" hidden>仅作资料</button>
<h3>导入素材</h3>
<button class="ws-file" data-do="atlas">世界解析中心<small>读取当前角色卡的世界书</small></button>
<label>整理方式<select id="ws-method"><option value="read">提取原文事件</option><option value="write">按设想创作</option></select></label>
<button class="ws-file" data-do="choose">＋ 选择书稿或小说<small>TXT · Markdown · EPUB · 文字 PDF</small></button>
<input type="file" id="ws-file" accept=".txt,.md,.markdown,.epub,.pdf,.json" hidden>
<textarea id="ws-text" rows="4" aria-label="文字素材" placeholder="粘贴原文，或切换到「按设想创作」后描述你想要的故事。"></textarea>
<button data-do="paste">添加文字素材</button>
<div id="ws-queue"></div>
</section>
<section class="ws-timeline">
<div class="ws-row"><h3>事件时间线</h3><button data-do="add">＋ 新事件</button></div>
<div class="ws-row"><input type="search" id="ws-find" aria-label="搜索事件" placeholder="搜索事件、人物或地点"><select id="ws-filter" aria-label="筛选事件"><option value="all">全部事件</option><option value="brief" hidden>简略时间线</option><option value="readings" hidden>仅作资料</option><option value="review">待核对</option><option value="estimate">含推定时间</option><option value="date">时间待定</option></select></div>
<div class="ws-row"><small id="ws-stats"></small><button data-do="review">批量核对</button></div>
<div id="ws-events"></div>
</section>
<section class="ws-edit"></section>
</main>
<footer><span role="status"></span><button data-do="stop" hidden>停止整理</button></footer>
<div class="ws-layer" hidden><article><h3></h3><div class="ws-message"></div><div class="ws-options"></div></article></div>`;

interface Actions {refresh():void;configured():boolean;preview(pack:LoadedPack,back:()=>void):void;start(text:string):void}
export function openWorldStudio(host:StHost,engine:CanonEngine,actions:Actions,initial?:Draft){
  const folded=document.getElementById('ce-atlas-resume');
  if(folded){folded.click();return;}
  if(document.getElementById('ce-studio'))return;
  const owner=account(),chat=host.chatId(),dialog=document.createElement('dialog');
  dialog.id='ce-studio';dialog.setAttribute('aria-label','世界线工作台');dialog.innerHTML=shell();
  const find=<T extends HTMLElement=HTMLElement>(sel:string)=>dialog.querySelector<T>(sel)!;
  const field=(name:string)=>find<HTMLInputElement>('#ws-'+name);
  const value=(name:string)=>field(name).value.trim();
  const command=(name:string)=>find<HTMLButtonElement>('[data-do="'+name+'"]');
  const layer=find('.ws-layer'),editor=find('.ws-edit'),list=find('#ws-events'),queue=find('#ws-queue');
  const status=(message:string,bad=false)=>{
    const box=find('footer span');box.textContent=message;box.classList.toggle('ws-error',bad);
  };
  let d=emptyWorld(),selected='',page=0,model='story',count=2,dirty=false,editing=false,adding=false;
  let readings:ReturnType<typeof studioReadings>=[];
  const limits=[1,2,4,8,16,32,64],prefs=panelStore('studio.'+(cardKey()||'unbound'));
  const previous=prefs.read();
  if(modelId(previous?.model))model=previous.model;
  if(typeof previous?.count==='number'&&limits.includes(previous.count))count=previous.count;
  if(previous?.method==='write')field('method').value='write';
  function rememberSettings(){
    if(!prefs.write({model,count,method:value('method')}))status('设置仅本次生效，浏览器未能保存。',true);
  }
  let busy=false,controller:AbortController|undefined;
  const live=()=>dialog.isConnected&&account()===owner&&host.chatId()===chat;
  function pane(n:number){
    dialog.dataset.pane=String(n);
    for(const b of dialog.querySelectorAll<HTMLButtonElement>('nav button'))b.setAttribute('aria-pressed',String(b.dataset.pane===String(n)));
  }
  function close(){controller?.abort();dialog.close();dialog.remove();}
  dialog.onclose=()=>{controller?.abort();};
  function lock(){
    for(const el of dialog.querySelectorAll<HTMLElement>(':scope > header,:scope > main,:scope > nav'))el.inert=busy||!layer.hidden;
    command('stop').hidden=!controller;
    layer.inert=busy;
  }
  type Choice=[string,()=>unknown];
  let choices:Choice[]=[];
  function ask(title:string,message:string,...options:Choice[]){
    find('.ws-layer h3').textContent=title;
    find('.ws-message').textContent=message;
    choices=options;
    find('.ws-options').innerHTML='<button data-action="back">返回</button>'+options.map(([name],i)=>`<button data-action="${i}" class="${i===options.length-1?'ws-primary':''}">${esc(name)}</button>`).join('');
    layer.hidden=false;lock();find('article').scrollTop=0;find('[data-action=back]').focus();
  }
  function dismiss(){layer.hidden=true;choices=[];lock();}
  function fail(e:unknown){status(clean(String((e as Error)?.message||e)),true);}
  async function run(fn:()=>unknown){
    if(busy)return;
    try{
      if(!live())throw Error('当前聊天或账户已切换，请重新打开。');
      const work=fn();
      if(work instanceof Promise){busy=true;lock();await work;}
    }catch(e){fail(e);}finally{busy=false;lock();}
  }
  function guard(next:()=>unknown){
    if(editing)ask('事件尚未应用','可以返回完成编辑，或丢弃这一条尚未应用的修改。',['丢弃修改',()=>{editing=false;adding=false;return next();}]);
    else return next();
  }
  function replace(next:()=>unknown){
    if(dirty||editing||value('text'))ask('离开这份草稿','当前未保存的改动会丢失。需要保留时请先返回并保存草稿。',['放弃并继续',next]);
    else return next();
  }
  function change(){
    dirty=true;status('草稿已更改 · 尚未保存');
  }
  function reset(next:Draft){
    d=next;editing=adding=dirty=false;
    selected=sortedEvents(d.world)[0]?.id||'';page=0;field('filter').value='all';
    field('title').value=d.world.title;field('origin').value=d.world.calendar.origin_label;field('version').value=d.world.pack_version;
    field('desc').value=d.world.description;field('find').value=field('text').value='';
    field('expand').parentElement!.hidden=d.fresh;field('expand').checked=!!d.expand;
    const summary=find('#ws-sandbox'),w=d.world;
    summary.hidden=!w.sandbox;
    const count=w.sources.filter(briefId).length;
    command('brief').hidden=find('#ws-filter option[value=brief]').hidden=!count;
    command('brief').textContent='简略时间线 · '+count+' 条可补全';
    readings=studioReadings(w.sources);
    command('readings').hidden=find('#ws-filter option[value=readings]').hidden=!readings.length;
    command('readings').textContent='仅作资料 · '+readings.length+' 条可查看';
    summary.textContent=w.sandbox?'沙盒资料 · '+(w.entities.length-1)+' 个实体 · '+(w.relations?.length||0)+' 组关系 · '+w.sandbox.hints.length+' 条条件与设定':'';
    draw();pane(selected?1:0);status('编辑独立草稿 · 不改变当前聊天');
  }
  async function reopen(text:string){
    const next=loadWorld(text);
    let failed=false;
    try{next.checks=await timeIndex(owner,text);}catch{failed=true;}
    if(!live())return;
    reset(next);
    if(failed)status('已打开历史包，本机时间标记不可用。',true);
    else if(!next.checks)status('本机没有此包的时间标记，无法判断哪些时间有原文依据。');
  }
  async function remember(text:string){
    if(!d.checks||!Object.keys(d.checks).length)return '';
    try{await timeIndex(owner,text,d.checks);return ' · 时间标记已留在本机';}
    catch{return ' · 时间标记未能在本机保存，请保留工作台草稿';}
  }
  const entities=(ids:string[])=>ids.map(id=>d.world.entities.find(x=>x.id===id)?.name||id).join('、');
  function visible(){
    const filter=value('filter'),q=value('find').toLowerCase(),pending=new Set(d.pending);
    return sortedEvents(d.world).filter(e=>(filter==='all'||(filter==='date'?!e.when.earliest:filter==='estimate'?hasEstimate(d.checks?.[e.id]):pending.has(e.id)))&&
      (!q||[e.title,e.when.label,JSON.stringify(e.summary),entities([...e.entity_ids,...e.location_ids])].join(' ').toLowerCase().includes(q)));
  }
  function drawList(){
    const reading=value('filter')==='readings';
    field('find').placeholder=reading?'搜索资料或来源':'搜索事件、人物或地点';
    field('find').setAttribute('aria-label',reading?'搜索资料或来源':'搜索事件');
    find('.ws-timeline h3').textContent=reading?'仅作资料':'事件时间线';
    command('add').hidden=reading;
    if(reading||value('filter')==='brief'){
      const q=value('find').toLowerCase();
      const lines=(reading?readings:d.world.sources.filter(briefId)).filter(s=>
        !q||[s.title,s.notes,s.locator].join(' ').toLowerCase().includes(q));
      const pages=Math.max(1,Math.ceil(lines.length/80));page=Math.min(pages-1,Math.max(0,page));
      command('review').hidden=true;
      find('#ws-stats').textContent=reading?lines.length+' 条只读资料 · 展开查看，不计入事件':lines.length+' 条原文线索 · 未作为已发生事件 · 点击补全';
      list.innerHTML=lines.slice(page*80,page*80+80).map(s=>reading?
        `<details class="ws-proof" style="overflow-wrap:anywhere;margin-bottom:10px"><summary>${esc(s.title)}</summary><small>${esc(s.locator)}</small><p>${esc(s.notes)}</p></details>`:
        `<button class="ws-node" data-expand="${briefId(s)}">
        <small>${esc(s.locator)} <em>补全</em></small><strong>${esc(s.title)}</strong><span>${esc(s.notes)}</span></button>`).join('')+
        (pages>1?`<div class="ws-row"><button data-do="prev" ${page?'':'disabled'}>上一页</button>${page+1} / ${pages}<button data-do="next" ${page+1<pages?'':'disabled'}>下一页</button></div>`:'');
      return;
    }
    const all=d.world.events,items=visible(),per=80;
    page=Math.min(page,Math.max(0,Math.ceil(items.length/per)-1));
    const unknown=all.filter(e=>!e.when.earliest).length;
    find('#ws-stats').textContent=all.length+' 个事件 · '+d.pending.length+' 待核对 · '+all.filter(e=>hasEstimate(d.checks?.[e.id])).length+' 含推定'+(unknown?' · '+unknown+' 待定':'');
    command('review').hidden=!d.pending.length;
    list.innerHTML=items.length?items.slice(page*per,(page+1)*per).map(e=>{
      const details=entities([...e.entity_ids,...e.location_ids]);
      const label=!e.when.earliest&&e.when.label!=='时间待定'?' · '+e.when.label:'';
      return `<button class="ws-node" data-id="${esc(e.id)}" aria-pressed="${!adding&&e.id===selected}"><small>${esc(sceneTime(e)+label)} ${d.pending.includes(e.id)?'<em>待核对</em>':''}</small>
        <strong>${esc(e.title)}</strong>${d.checks?.[e.id]?'<span class="ws-clock" data-estimate="'+hasEstimate(d.checks[e.id])+'">'+esc(checkLabel(d.checks[e.id]))+'</span>':''}<span>${esc(details||e.when.label)}</span></button>`;
    }).join('')+(items.length>per?`<div class="ws-row"><button data-do="prev" ${page?'':'disabled'}>上一页</button>${page+1} / ${Math.ceil(items.length/per)}<button data-do="next" ${(page+1)*per<items.length?'':'disabled'}>下一页</button></div>`:''):
    `<div class="ws-empty">${symbol('graph')}<strong>${all.length?'没有符合条件的事件':'从第一个事件开始'}</strong>
    <p>${all.length?'换个搜索词或筛选条件。':'导入书稿交给 AI 整理，或亲手写下一个故事节点。'}</p>${!all.length?'<button data-do="add" class="ws-primary">手动创建事件</button>':''}</div>`;
  }
  const batch=()=>d.passages.filter(p=>p.status==='ready').slice(0,count);
  function drawQueue(){
    const ps=d.passages;
    if(!ps.length){queue.innerHTML='<small>先在本机分段。只有确认整理后才会把所选内容发给模型。</small>';return;}
    const done=ps.filter(p=>p.status==='done').length,errors=ps.filter(p=>p.status==='failed');
    const n=batch().length;
    queue.innerHTML=`<h3>分段进度 · ${done} / ${ps.length}</h3>
      <progress value="${done}" max="${ps.length}"></progress>
      <label>整理模型<select id="ws-model">${modelChoices().map(o=>option(o.id,o.label)).join('')}</select></label>
      <label>本次请求上限<select id="ws-count">${limits.map(x=>option(String(x),x+' 段'+(x>8?' · 连续整理':''))).join('')}</select></label>
      <button class="ws-primary" data-do="extract" ${n?'':'disabled'}>${n?'AI 整理接下来的 '+n+' 段':'没有待处理段落'}</button>
      ${errors.length?`<button data-do="retry">重试失败段 · ${Math.min(errors.length,count)}</button>`:''}
      <details><summary>查看各段与原文</summary><div class="ws-parts">${ps.map((p,i)=>`<button data-part="${i}">${i+1} · ${esc(p.chapter)} · ${state[p.status]} ${p.count!=null?p.count+' 项':''}</button>`).join('')}</div></details>`;
    selectModelId(find<HTMLSelectElement>('#ws-model'),model);field('count').value=String(count);
  }

  const current=()=>d.world.events.find(e=>e.id===selected);
  function drawEditor(){
    const existing=current(),e=adding?blankScene('author'):existing;
    if(!e){
      editor.innerHTML='<h3>事件详情</h3><p>选择事件后，在这里编辑时间、人物、地点和起因经过，核对出处，并连接前后事件。</p>';
      return;
    }
    const s=e.summary,a=e.when.earliest,b=e.when.latest,exact=e.when.precision==='minute',whole=e.when.precision==='day';
    const proof=d.proof[e.id],src=d.world.sources.filter(x=>e.source_refs.includes(x.id));
    const marks=d.checks?.[e.id];
    const input=(id:string,title:string,text:unknown,kind='text',placeholder='')=>`<label>${title}<input id="ws-${id}" type="${kind}" value="${esc(text)}" placeholder="${esc(placeholder)}"></label>`;
    const area=(id:string,title:string,text:unknown,rows=2)=>`<label>${title}<textarea id="ws-${id}" rows="${rows}">${esc(text)}</textarea></label>`;
    const people=e.entity_ids.filter(id=>d.world.entities.find(x=>x.id===id)?.kind==='person');
    const other=d.world.events.filter(x=>x!==e);
    const links=d.world.edges.filter(x=>x.to===e.id||x.from===e.id);
    const title=(id:string)=>d.world.events.find(x=>x.id===id)?.title||id;
    editor.innerHTML=`<div class="ws-row"><h3>${adding?'新事件':'编辑事件'}</h3>${adding?'':'<button class="ws-remove" data-do="delete">删除</button>'}</div>
      ${!adding?`<details class="ws-proof" ${d.pending.includes(e.id)?'open':''}><summary>${proof?.creative?'创作提案':proof&&proof.offset<0?'引文未匹配 · 需核对':'来源与依据'}</summary>
        <small>${esc(src.map(x=>x.title+' · '+x.locator).join(' / '))}</small>${proof?.editorial?`<small>${esc(proof.editorial)}</small>`:''}${proof?.quote?`<blockquote>${esc(proof.quote)}</blockquote>`:''}
        ${proof?'<button data-do="source">查看素材上下文</button>':''}</details>`:''}
      ${input('event','事件标题 *',e.title)}
      ${marks?`<div class="ws-clock ws-audit" data-estimate="${hasEstimate(marks)}">
        <strong>${esc(checkLabel(marks))}</strong>
        ${marks.wording?'<small>原文摘录　'+esc(marks.wording)+'</small>':''}
        <small>来源标记仅供你和时间检修 AI 查看。剧情使用下方的实际时间。</small>
        ${hasEstimate(marks)?'<button data-do="audit">AI 检修时间</button>':''}
      </div>`:''}
      <div class="ws-pair">${input('day','相对日',a?.day,'number','时间待定')}${input('time','开始时刻',a&&!whole?timeText(a.minute):'','time')}</div>
      <details ${a&&!exact&&!whole?'open':''}><summary>时间范围与原文表述</summary>
        <div class="ws-pair">${input('end','结束日',b&&!exact&&!whole?b.day:'','number')}${input('until','结束时刻',b&&!exact&&!whole?timeText(b.minute):'','time')}</div>
        ${input('label','时间表述',a||e.when.label!=='时间待定'?e.when.label:'')}
        <small>相对日从 0 开始，负数表示前传。${marks?'整理事件请保留日期和时刻。':'只填日期表示一整天。日期留空时只作背景参考。'}</small></details>
      ${input('people','人物 · 用顿号分隔',entities(people))}
      ${input('places','地点',entities(e.location_ids))}
      ${typeof s==='string'?area('course','原有叙述 *',s,6):
        area('trigger','起因',s.trigger)+area('course','经过 *',s.course,4)+area('result','结果 *',s.result)+area('impact','后续影响',s.impact)}
      <details><summary>作者备注与手写出处</summary>${area('note','备注',e.author_note)}</details>
      <div class="ws-pair"><label>剧情约束<select id="ws-kind">${e.classification==='HARD'?option('HARD','必达 · 保留'):option('FREE','自由发展')+option('SOFT','倾向发生')}</select></label>
      <label>知情范围<select id="ws-visibility"><option value="secret">保密</option><option value="restricted">指定人物</option><option value="public">公开</option></select></label></div>
      ${input('know','知情人物',entities(e.visibility.knower_ids))}
      <div class="ws-row ws-apply"><button data-do="cancel">取消</button><button class="ws-primary" data-do="apply">${adding?'添加到时间线':d.pending.includes(e.id)?'确认并应用':'应用修改'}</button></div>
      ${!adding&&other.length?`<h3>事件联系</h3>${links.map(l=>`<button class="ws-link" data-unlink="${esc(l.id)}">${esc(title(l.from))} → ${labels[l.relation]} → ${esc(title(l.to))}　×</button>`).join('')}
      <label>从这个事件出发<select id="ws-from">${other.map(x=>option(x.id,x.title)).join('')}</select></label>
      <label>与当前事件的关系<select id="ws-rel">${Object.entries(labels).map(([k,v])=>option(k,v)).join('')}</select></label>
      ${input('why','联系说明','')}<button data-do="link">添加联系</button>`:''}`;
    field('kind').value=e.classification;field('visibility').value=e.visibility.mode;
    field('know').parentElement!.hidden=e.visibility.mode==='public';
    editor.scrollTop=0;
  }
  function draw(){drawQueue();drawList();drawEditor();}
  function choose(id:string,create=false){
    selected=id;adding=create;editing=false;
    drawList();drawEditor();pane(2);
  }
  function apply(){
    const old=adding?undefined:current();
    if(!value('event')||!value('course'))throw Error('请填写事件标题和经过。');
    if(!value('title'))throw Error('请填写世界线名称。');
    if(!old&&!adding)throw Error('请先选择事件。');
    const w=d.world;
    const sid=old?.source_refs[0]||w.sources.find(s=>s.id==='author')?.id||newId('author');
    const e=old?structuredClone(old):blankScene(sid);
    e.title=value('event');
    if(!old||field('note').defaultValue!==field('note').value)e.author_note=value('note');
    if(typeof e.summary==='string')e.summary=value('course');
    else{
      if(!value('result'))throw Error('请填写结果。若尚未揭晓，可注明未揭晓。');
      if(value('kind')!=='FREE'&&!value('trigger'))throw Error('倾向或必达事件需要填写起因。');
      for(const k of ['trigger','course','result','impact'] as const){
        if(value(k))e.summary[k]=value(k);else delete e.summary[k];
      }
    }
    if(!old||['day','time','end','until'].some(k=>field(k).defaultValue!==field(k).value)){
      const label=value('label');
      const generated=old&&label===old.when.label&&(label==='时间待定'||/^第 -?\d+ 天( \d\d:\d\d)?$/.test(label));
      e.when=timing(value('day')?Number(value('day')):null,value('time'),generated?'':label,value('end')?Number(value('end')):null,value('until'));
    }else if(field('label').defaultValue!==field('label').value)e.when.label=value('label')||sceneTime(e);
    e.classification=value('kind') as Scene['classification'];
    const temp={...w,entities:[...w.entities]};
    const refs=(key:string,kind:'person'|'place')=>resolveNames(temp,names(value(key)),kind,sid);
    if(!old||field('people').defaultValue!==field('people').value){
      e.entity_ids=[...e.entity_ids.filter(id=>w.entities.find(x=>x.id===id)?.kind!=='person'),...refs('people','person')];
    }
    if(!old||field('places').defaultValue!==field('places').value)e.location_ids=refs('places','place');
    const mode=value('visibility') as Scene['visibility']['mode'];
    if(!old||mode!==e.visibility.mode||field('know').defaultValue!==field('know').value){
      const known=mode==='public'?[]:refs('know','person');
      if(mode==='restricted'&&!known.length)throw Error('指定知情范围时，请填写知情人物。');
      e.visibility={mode,knower_ids:known};
    }
    if(old&&d.checks?.[old.id]){
      if(!value('day')||!value('time'))throw Error('请保留事件的日期与开始时刻。');
      d.checks[old.id]=editedTime(d.checks[old.id],old.when,e.when);
    }
    if(!w.sources.some(x=>x.id===sid))w.sources.push({id:sid,title:'工作台手稿',kind:'editorial',locator:'手写事件',notes:''});
    w.entities=temp.entities;
    if(old)w.events[w.events.indexOf(old)]=e;else w.events.push(e);
    d.pending=d.pending.filter(x=>x!==e.id);
    field('filter').value='all';field('find').value='';
    page=Math.floor(sortedEvents(w).indexOf(e)/80);
    choose(e.id);change();pane(1);list.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'});
  }
  function checkEdit(){
    if(editing||adding)throw Error('请先应用当前事件或取消编辑。');
    if(value('text'))throw Error('输入框还有素材，请先添加或清空。');
  }
  function addText(text:string,name:string){
    const ps=splitBook(text,name,value('method')==='write');
    const seen=new Set(d.passages.map(p=>p.id));
    const added=ps.filter(p=>!seen.has(p.id));
    if(!added.length)throw Error('这份素材已经导入。');
    if(ps.length+d.passages.length>5000)throw Error('这份草稿的分段超过 5000，请按卷建立工作台草稿。');
    d.passages.push(...added);
    if(d.world.title==='未命名世界线'&&name!=='文字输入')field('title').value=d.world.title=name.replace(/\.[^.]+$/,'');
    drawQueue();change();status('已在本机分为 '+added.length+' 段，尚未请求模型。');
    queue.scrollIntoView({block:'nearest'});
  }
  function openPassage(p:Passage){
    ask(p.source+' · '+p.chapter,(p.error?'失败 · '+p.error+'\n\n':'')+p.body,
      ...(p.status==='done'?[]:[['仅整理本段',()=>prepare([p])] as Choice]),
      ['移除这段素材',()=>ask('移除这段素材','已生成的事件和摘录仍保留，移除后将无法从这里查看整段原文。',['确认移除',()=>{
        d.passages=d.passages.filter(x=>x!==p);change();drawQueue();
      }])]);
  }
  async function read(file:File){
    status('正在读取文件…');
    const text=await readSource(file);
    if(!live())return;
    if(/\.json$/i.test(file.name)){
      return replace(()=>reopen(text));
    }else addText(text,file.name);
  }

  function prepare(items:Passage[]){
    checkEdit();
    if(!items.length)return;
    const dest=modelChoices().find(x=>x.id===model);
    if(!dest)throw Error('请选择可用模型。');
    const chars=items.reduce((n,p)=>n+p.body.length,0);
    ask('确认发送给模型',dest.label+' · '+items.length+' 段 · 原文 '+chars.toLocaleString()+' 字符\n'+
      '最多 '+items.length+' 次请求，同时最多 2 路。每段会附带基准日和最多 220 字的相邻上下文。按模型用量计费。'+
      (items.length>8?'\n长篇连续整理，请保持页面打开。可随时停止，已发出的请求仍可能计费。':'')+'\n\n'+
      items.map(p=>(p.creative?'创作 · ':'提取 · ')+p.chapter).join('\n')+
      '\n\n只发送以上素材用于整理。请先确认有权交给该模型处理。生成内容只进入待核对草稿。',['开始整理',()=>extract(items)]);
  }
  async function extract(items:Passage[]){
    if(engine.isBusy()||engine.status.phase==='reconciling')throw Error('请等待当前回合结束。');
    const center=monitorCenter(host);
    if(center?.current&&!center.current.entry.ended)throw Error('运行监控中仍有任务，请稍后重试。');
    const ac=controller=new AbortController(),camp=host.getCampaign();
    const rec=center?.begin({id:newId('studio'),op:'studio',started:Date.now(),messages:camp?.manifest.length??0,revision:camp?.revision??0,pack:camp?.packVersion??''});
    let n=0,failed=0;
    const before=d.pending.length;
    status('检查模型连接…');lock();
    try{
      const send=await openAI(ac.signal,rec,{model,mode:'json'});
      await runSelection(d,items,ac.signal,async messages=>{
        if(!live()||host.getCampaign()!==camp){ac.abort();throw Error('聊天已切换');}
        return send('studio_ai',messages,4608);
      },(p,s)=>{
        if(s!=='start'){
          n++;dirty=true;
          if(s==='error')failed++;
          rec?.add('studio_check',s==='ok'?'ok':'failed',s==='ok'?p.count+' 个事件':clean(p.error||'解析失败'));
          const bar=find<HTMLProgressElement>('progress');
          bar.value=d.passages.filter(x=>x.status==='done').length;
          if(n%4===0)drawList();
        }
        status('整理中 · 已完成 '+n+' / '+items.length+' 段 · '+p.chapter);
      });
      const reason=items.find(p=>p.status==='failed')?.error;
      rec?.finish({outcome:failed?'failed':'committed',where:failed?'studio_check':undefined,reason,notes:['只生成草稿，未改动聊天'],revision:camp?.revision??0});
      status('处理结束 · '+(items.length-failed)+' 段成功，'+failed+' 段失败'+(reason?' · '+reason:' · 结果尚未保存'),!!failed);
    }catch(e){
      rec?.finish({outcome:ac.signal.aborted?'cancelled':'failed',where:'studio_ai',reason:clean((e as Error).message),notes:[],revision:camp?.revision??0});
      if(ac.signal.aborted)status('已停止。已完成的段落保留在草稿中。');else throw e;
    }finally{
      controller=undefined;
      if(live()){
        const first=d.pending[before];
        if(first)selected=first;
        field('filter').value='all';field('find').value='';page=0;
        if(first)page=Math.floor(sortedEvents(d.world).findIndex(e=>e.id===first)/80);
        draw();
        if(first){pane(1);list.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'});}
      }
    }
  }
  function audit(){
    checkEdit();
    const e=current(),dest=modelChoices().find(o=>o.id===model);
    if(!e||!hasEstimate(d.checks?.[e.id]))throw Error('请先选择含推定时间的事件。');
    if(!dest)throw Error('请选择可用的整理模型。');
    ask('检修「'+e.title+'」的时间',dest.label+' · 最多 1 次请求，可能计费。\n\n只发送当前事件摘要、时间来源标记、基准日、已有短引文和前后各一条事件的标题与时间。检修建议需你采纳，原文和手动修改的部分保留。',[
      '开始检修',async()=>{
        if(engine.isBusy()||engine.status.phase==='reconciling')throw Error('请等待当前回合结束。');
        if(modelChoices().find(o=>o.id===model)?.label!==dest.label)throw Error('模型已切换，请重新确认。');
        const center=monitorCenter(host),camp=host.getCampaign();
        if(center?.current&&!center.current.entry.ended)throw Error('运行监控中仍有任务，请稍后重试。');
        const rec=center?.begin({id:newId('studio'),op:'studio',started:Date.now(),messages:camp?.manifest.length??0,revision:camp?.revision??0,pack:camp?.packVersion??''});
        const ac=controller=new AbortController();
        status('正在检修事件时间…');lock();
        try{
          const send=await openAI(ac.signal,rec,{model,mode:'json'});
          if(!live()||host.getCampaign()!==camp)ac.abort();
          ac.signal.throwIfAborted();
          const raw=await send('studio_time',timeReviewMessages(d,e),768);
          if(!live()||host.getCampaign()!==camp)ac.abort();
          ac.signal.throwIfAborted();
          const result=readTimeReview(raw,e,d.checks![e.id]);
          const from=sceneTime(e),to=sceneTime({...e,when:result.when});
          const options:Choice[]=from===to?[]:[['采纳到草稿',()=>{
            e.when=result.when;d.checks![e.id]=result.check;
            field('filter').value='all';field('find').value='';
            page=Math.floor(sortedEvents(d.world).indexOf(e)/80);
            choose(e.id);change();status('已采纳到草稿 · 时间来源标记保留');
          }]];
          ask('时间检修建议',from+(from===to?' · 建议保留原时间':' → '+to)+'\n'+result.reason,...options);
          rec?.finish({outcome:'committed',notes:['建议仅供核对，未改动聊天'],revision:camp?.revision??0});
          status('检修完成 · 草稿尚未改动');
        }catch(e){
          rec?.finish({outcome:ac.signal.aborted?'cancelled':'failed',where:'studio_time',reason:clean((e as Error).message),notes:[],revision:camp?.revision??0});
          if(ac.signal.aborted)status('已停止检修，草稿未改动。');else throw e;
        }finally{controller=undefined;}
      }]);
  }
  function publish(){
    checkEdit();
    if(!d.world.events.length&&!d.world.sandbox)throw Error('请先写下事件，或导入素材后点击 AI 整理。');
    if(d.pending.length){
      field('filter').value='review';field('find').value='';page=0;drawList();pane(1);
      throw Error('还有 '+d.pending.length+' 个 AI 事件待核对。可逐条应用或批量核对。');
    }
    const text=encodeWorld(d);
    const result=validatePackText(text);
    if(!result.loaded||!result.ok){
      ask('需要修正 · '+result.errors.length+' 项',result.errors.slice(0,16).map(x=>{
        const match=x.path.match(/^\/events\/(\d+)/);
        const event=match?d.world.events[Number(match[1])]:undefined;
        return (event?event.title+' · ':'')+x.path+' '+(x.message.includes('within coverage')?'超出原包时间。可在素材栏勾选「按新增事件扩展时间范围」。':x.message);
      }).join('\n'));
      return;
    }
    const pack=result.loaded,w=pack.pack;
    const missing=w.events.filter(e=>!e.when.earliest).length,unfinished=d.passages.filter(p=>p.status!=='done').length;
    const info=[w.title+'  v'+w.pack_version,w.events.length+' 个事件 · '+w.entities.length+' 个实体 · '+w.edges.length+' 条联系',
      missing?missing+' 个时间待定的事件只作背景参考，不会按时间自动推进。':'',
      unfinished?unfinished+' 段尚未处理，导出只包含已整理的事件。':'',
      d.expand?'已允许向前或向后扩展原包时间。初始状态将沿用原包的事实，请核对前传是否适用。':'',
      ...result.warnings.slice(0,5).map(x=>x.path+' '+x.message),
      d.checks?'含推定时间的事件有 '+w.events.filter(e=>hasEstimate(d.checks?.[e.id])).length+' 个。导出或入库时，时间来源标记单独保存，接入同步后同一账户可跨设备核对。历史包只含排好的时间。':'',
      '将生成独立历史包。不会改动现有聊天、人物记忆或绑定。书稿全文及工作台提取的引文不随新包导出。'].filter(Boolean).join('\n\n');
    ask('通过校验',info,
      ['下载历史包',async()=>{downloadPack(w.title,text);status('已导出 .canon.json，可从「打开」重新编辑'+await remember(text));}],
      ['预览世界线',()=>{
        dialog.close();
        try{actions.preview(pack,()=>{if(live())dialog.showModal();else dialog.remove();});}
        catch(e){dialog.showModal();throw e;}
      }],
      ['存入历史包库',async()=>{
        const checked=engine.previewPack(text);
        if(!checked.summary||!checked.ok)throw Error('引擎校验未通过。');
        await saveToLibrary(text,checked.summary);
        const notice=await remember(text);
        actions.refresh();
        if(!live())return;
        const canBind=!!host.chatId()&&!host.getCampaign()&&!host.isGroup()&&actions.configured();
        const options:Choice[]=canBind?[['进入启用向导',()=>replace(()=>{close();actions.start(text);})]]:[];
        ask('已存入历史包库',canBind?'可在当前聊天进入启用向导，或稍后从扩展设置选择此包。':'已有对话保持原样。请在单人新聊天中配置分析连接，然后在历史包库选择「用此包启用」。',...options);
        status('已存入历史包库 · 本局未改动'+notice);
      }]);
  }
  function review(){
    const ids=new Set(visible().filter(e=>d.pending.includes(e.id)).map(e=>e.id));
    if(!ids.size)throw Error('当前筛选结果中没有待核对事件。');
    const events=d.world.events.filter(e=>ids.has(e.id));
    const risky=events.filter(e=>d.proof[e.id]?.offset<0&&!d.proof[e.id].creative);
    if(risky.length){
      ask('有 '+risky.length+' 条引文未匹配','请在事件详情中核对原文，再单独确认或删除。',['查看第一条',()=>choose(risky[0].id)]);
      return;
    }
    const titles=new Map(d.world.events.map(e=>[e.id,e.title]));
    const reviewText=events.map(e=>{
      const summary=typeof e.summary==='string'?e.summary:[e.summary.trigger,e.summary.course,e.summary.result,e.summary.impact].filter(Boolean).join(' ');
      const proof=d.proof[e.id];
      const links=d.world.edges.filter(x=>x.to===e.id).map(x=>titles.get(x.from)+' → '+labels[x.relation]+' → '+e.title);
      return [sceneTime(e)+' · '+e.title,d.checks?.[e.id]?checkLabel(d.checks[e.id]):'',entities([...e.entity_ids,...e.location_ids]),
        e.visibility.mode==='public'?'公开':'非公开',summary,...links,proof?.creative?'设想扩写':'摘录 · '+proof?.quote].filter(Boolean).join('\n');
    });
    ask('核对筛选中的 '+ids.size+' 个事件',reviewText.join('\n\n'),
      ['确认这 '+ids.size+' 条',()=>{d.pending=d.pending.filter(id=>!ids.has(id));field('filter').value='all';change();draw();}]);
  }
  function library(){
    const entries=listLibrary();
    ask('打开世界线','选择历史包创建独立草稿，编辑不会覆盖原文件。',...entries.map(x=>[x.title+' · '+x.version,()=>replace(async()=>{
      const text=await loadFromLibrary(x);
      if(live())await reopen(text);
    })] as Choice),['选择历史包文件',()=>field('file').click()],['本机草稿',async()=>{
      const draft=await draftFile(owner,'read');
      if(!draft)throw Error('当前账户在这个浏览器还没有保存草稿。');
      if(!live())return;
      ask('本机草稿 · '+draft.world.title,draft.world.events.length+' 个事件，'+draft.passages.length+' 段素材。',
        ['删除本机草稿',()=>ask('确认删除本机草稿','删除后无法恢复。不会删除历史包和当前编辑内容。',['确认删除',async()=>{await draftFile(owner,'delete');status('已删除本机草稿。');}])],
        ['继续编辑',()=>replace(()=>{
          const n=upgradeDraft(draft);
          reset(draft);
          if(n){dirty=true;status('已为旧草稿补齐 '+n+' 条时间，请核对并重新保存。');}
        })]);
    }]);
  }
  function browse(filter:'brief'|'readings'){
    page=0;field('filter').value=filter;field('find').value='';drawList();pane(1);list.scrollTop=0;
  }
  const controls:Record<string,()=>unknown>={
    atlas:()=>openAtlas(host,engine,next=>replace(()=>{reset(next);change();})),
    brief:()=>browse('brief'),readings:()=>browse('readings'),
    close:()=>replace(close),reset:()=>replace(()=>reset(emptyWorld())),load:library,
    save:()=>{
      checkEdit();
      ask('保存本机草稿','在本浏览器保留一份草稿，包含导入的书稿、引文和处理进度。会替换当前账户的上一份本机草稿。不会上传到酒馆或写入对话。',['确认保存',async()=>{
        await draftFile(owner,'write',d);dirty=false;status('草稿已保存在此浏览器 · 从「打开 → 本机草稿」恢复');
      }]);
    },
    choose:()=>field('file').click(),paste:()=>{addText(value('text'),'文字输入');field('text').value='';},
    add:()=>guard(()=>choose(selected,true)),apply,cancel:()=>{choose(selected);pane(1);status('已取消这次编辑');},
    review:()=>{checkEdit();review();},publish,audit,
    extract:()=>prepare(batch()),retry:()=>prepare(d.passages.filter(p=>p.status==='failed').slice(0,count)),
    prev:()=>{page--;drawList();list.scrollTop=0;},next:()=>{page++;drawList();list.scrollTop=0;},
    delete:()=>ask('删除事件','「'+current()!.title+'」和它的连线将从草稿移除。',['确认删除',()=>{
      removeScene(d,selected);choose(sortedEvents(d.world)[0]?.id||'');change();pane(1);
    }]),
    link:()=>{
      if(editing)throw Error('请先应用当前事件的修改。');
      connect(d.world,value('from'),selected,value('rel') as PackEdge['relation'],value('why'));
      change();drawEditor();editor.scrollTop=editor.scrollHeight;
    },
    source:()=>{
      const e=current()!,proof=d.proof[e.id];
      const source=e.source_refs.map(id=>d.world.sources.find(x=>x.id===id)).find(Boolean);
      const p=d.passages.find(x=>x.hash===proof.hash&&(proof.offset>=0?proof.offset>=x.offset&&proof.offset<x.offset+x.body.length:source?.locator===x.chapter+' · 字符 '+(x.offset+1)));
      if(!p)throw Error('未找到该段素材。');
      ask(p.chapter,p.body);
    }
  };
  dialog.onclick=ev=>{
    const b=(ev.target as Element).closest('button');
    if(!b)return;
    const t=b.dataset;
    if(t.do==='stop'){controller?.abort();return;}
    void run(()=>{
      if(t.action!==undefined){
        const next=choices[Number(t.action)]?.[1];dismiss();return next?.();
      }
      if(t.do)return controls[t.do]?.();
      if(t.expand){
        checkEdit();
        return openAtlas(host,engine,next=>{reset(next);change();status('补全已加入草稿 · 尚未导出或应用到聊天');},{hash:t.expand,base:d});
      }
      if(t.pane!==undefined)return pane(Number(t.pane));
      if(t.id)return guard(()=>choose(t.id!));
      if(t.part!==undefined)return openPassage(d.passages[Number(t.part)]);
      if(t.unlink)return guard(()=>ask('移除联系',b.textContent||'',['确认移除',()=>{
        d.world.edges=d.world.edges.filter(x=>x.id!==t.unlink);change();drawEditor();
      }]));
    });
  };
  dialog.oncancel=ev=>{ev.preventDefault();if(busy)controller?.abort();else if(!layer.hidden)dismiss();else replace(close);};
  field('file').onchange=()=>{
    const file=field('file').files?.[0];field('file').value='';
    if(file)void run(()=>read(file));
  };
  dialog.oninput=ev=>{
    const el=ev.target as HTMLInputElement;
    if(editor.contains(el)&&!['ws-from','ws-rel','ws-why'].includes(el.id)){
      editing=true;status('事件正在编辑 · 请应用修改');
      if(el.id==='ws-visibility')field('know').parentElement!.hidden=el.value==='public';
    }
    switch(el.id){
      case 'ws-title':d.world.title=el.value.trim();change();break;
      case 'ws-origin':d.world.calendar.origin_label=el.value.trim();change();break;
      case 'ws-desc':d.world.description=el.value.trim();change();break;
      case 'ws-version':d.world.pack_version=el.value.trim();change();break;
      case 'ws-expand':d.expand=el.checked;change();break;
      case 'ws-method':rememberSettings();break;
      case 'ws-model':model=el.value;rememberSettings();break;
      case 'ws-count':count=Number(el.value);rememberSettings();drawQueue();break;
      case 'ws-find':case 'ws-filter':page=0;drawList();list.scrollTop=0;break;
    }
  };
  document.body.append(dialog);dialog.showModal();reset(initial||d);if(initial)change();
}
