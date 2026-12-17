import {formatTick,parseDateLabel,validatePackText,storyLabels,sameWorld,type StoryKind,type OriginalOrder} from '../../core';
import {previewOrder,sceneLabel,type OrderPreview} from './atlas-order';
import {blankScene,connect,emptyWorld,encodeWorld,timing} from './world-draft';
import {stamp,type LineEntry,type LineBook} from './atlas-sequence';

const esc=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const badges={source:'原文时间',ai:'AI 推定',fallback:'自动补排',edited:'手动修改'};
const day=(n:number)=>Math.floor(n/1440);
export function referenceDraft(title:string,book:LineBook,entries:LineEntry[]){
  const d=emptyWorld(),w=d.world;
  d.checks={};
  w.title=title+' · 原作时间线';w.sandbox={hints:[]};
  if(book.origin)w.calendar.origin_label=formatTick(0,book.origin).split(' ')[0];
  const ids=new Set(entries.filter(e=>!e.row.story||e.row.story.kind==='main').map(e=>e.row.id));
  if(!ids.size)throw Error('当前只有参考资料。请至少选入一条主线事件再生成可游玩的草稿。');
  const used=new Set(entries.map(e=>e.cue.hash));
  for(const u of book.safe)if(used.has(u.hash)){
    d.passages.push({id:u.hash,hash:u.hash,source:u.refs[0].book,chapter:u.refs[0].title,offset:0,body:u.body,creative:false,status:'done'});
  }
  for(const {row,cue,state} of entries){
    if(row.story&&row.story.kind!=='main'){
      w.sources.push({id:'story_'+row.id,kind:'editorial',title:storyLabels[row.story.kind]+' · '+row.title,locator:row.source,notes:row.summary});
      continue;
    }
    const id=row.id,source='refsrc_'+id.slice(4);
    w.sources.push({id:source,kind:'primary',title:row.source,locator:row.source,notes:''});
    const e=blankScene(source);
    e.id=id;e.title=row.title;
    const [result,...course]=row.summary.trim().split('\n').reverse();
    e.summary={course:course.reverse().join('\n')||row.title,result};
    e.when=timing(day(row.tick),stamp(row.tick));
    w.events.push(e);
    const k=state==='fallback'?'fill':'ai';
    d.checks[id]={day:day(row.tick)!==day(cue.row.tick)&&row.edited?'user':cue.check.day==='text'?'text':k,
      clock:stamp(row.tick)!==stamp(cue.row.tick)&&row.edited?'user':cue.check.clock==='text'?'text':k};
    d.proof[id]={quote:cue.quote,offset:0,hash:cue.hash,creative:false,editorial:row.causeNote||row.editNote};
  }
  for(const {row} of entries)if(ids.has(row.id)&&row.causeId&&ids.has(row.causeId))
    connect(w,row.causeId,row.id,'enables','前因与后果');
  const result=validatePackText(encodeWorld(d));
  if(!result.ok)throw Error('请核对草稿 · '+result.errors.slice(0,2).map(x=>x.message).join('，'));
  return d;
}
export function lineEditor(root:HTMLElement,yes:HTMLButtonElement,book:LineBook,entries:LineEntry[],bound:boolean,alignment?:ReturnType<typeof import('./atlas-alignment').alignment>&{start:number},options?:OrderPreview){
  const container=document.createElement('div');container.className='at-line';
  root.append(container);
  container.innerHTML='<div class="al-selector"><div class="al-tools"><input type="search" placeholder="搜索剧情、日期或原文" aria-label="查找编排结果"><select aria-label="按编排依据筛选"><option value="">全部</option><option value="source">原文时间</option><option value="ai">AI 推定</option><option value="fallback">自动补排</option><option value="edited">手动修改</option><option value="cause">有前因</option><option value="omit">不采用</option></select></div><small role="status"></small><div class="al-list"></div></div><div class="al-edit"></div>';
  const search=container.querySelector('input')!,filter=container.querySelector('select')!;
  const kinds=Object.keys(storyLabels) as StoryKind[];
  const group=document.createElement('optgroup');group.label='剧情分类';
  for(const k of kinds)group.append(new Option(storyLabels[k],'story-'+k));
  filter.append(group);
  const list=container.querySelector<HTMLElement>('.al-list')!,editor=container.querySelector<HTMLElement>('.al-edit')!;
  const index=new Map(entries.map(e=>[e.row.id,e]));
  const original=structuredClone(entries);
  let ordered=!!options?.enabled,order:OriginalOrder|null=null;
  const rank=new Map<string,number>();
  const calendar=(e:LineEntry)=>formatTick(e.row.tick,book.origin);
  const label=(e:LineEntry)=>[e.row.story&&storyLabels[e.row.story.kind],ordered?sceneLabel(e,rank,calendar(e)):calendar(e)].filter(Boolean).join(' · ');
  const compare=(a:LineEntry,b:LineEntry)=>(rank.get(a.row.id)??Infinity)-(rank.get(b.row.id)??Infinity)||a.row.tick-b.row.tick;
  const invalidCause=(e:LineEntry)=>e.row.causeId&&index.has(e.row.causeId)&&
    (index.get(e.row.causeId)!.omit||!sameWorld(e.row,index.get(e.row.causeId)!.row)||!ordered&&index.get(e.row.causeId)!.row.tick>=e.row.tick);
  const mode=document.createElement('div');
  mode.className='ws-pair';
  mode.innerHTML='<label>推进方式<select><option value="calendar">按日期</option><option value="order">按顺位</option></select></label>'+
    '<label>本局从哪一幕开始<input type="search" class="al-start-find" placeholder="筛选起点（最多 40 项）" aria-label="筛选起点"><select></select></label>';
  const [method,start]=mode.querySelectorAll('select');
  const startFind=mode.querySelector<HTMLInputElement>('.al-start-find');
  method.value=ordered?'order':'calendar';
  if(options)container.querySelector('.al-selector')!.prepend(mode);
  const retained=new Map(options?.retained.map(r=>[r.id,r.title]));
  let startId=options?.previous?.startId;
  let renderTimer:ReturnType<typeof setTimeout>|undefined,pendingReset=false;
  const cancelRender=()=>{if(renderTimer!==undefined){clearTimeout(renderTimer);renderTimer=undefined;}};
  const scheduleRender=(reset=false)=>{
    pendingReset=pendingReset||reset;
    cancelRender();
    renderTimer=setTimeout(()=>{renderTimer=undefined;const r=pendingReset;pendingReset=false;render(r);},180);
  };
  function renderStartOptions(){
    if(!order){start.replaceChildren();return;}
    const q=(startFind?.value||'').trim().toLowerCase();
    const labelOf=(id:string,i:number)=>(i+1)+' · '+(options?.done?.has(id)?'已发生 · ':'')+
      (index.get(id)?.row.title??retained.get(id)??'').slice(0,60);
    const current=startId??order.startId;
    const picked:{id:string;text:string}[]=[];
    const seen=new Set<string>();
    for(let i=0;i<order.ids.length;i++){
      const id=order.ids[i],text=labelOf(id,i);
      if(q&&!text.toLowerCase().includes(q))continue;
      picked.push({id,text});seen.add(id);
      if(picked.length>=40)break;
    }
    if(current&&rank.has(current)&&!seen.has(current)){
      picked.unshift({id:current,text:labelOf(current,rank.get(current)!-1)});
    }
    start.innerHTML=picked.map(({id,text})=>'<option value="'+esc(id)+'">'+esc(text)+'</option>').join('');
    startId??=order.startId;
    if(!rank.has(startId)){
      const redo=new Option('请重新选起点','');redo.disabled=true;start.prepend(redo);
    }
    start.value=rank.has(startId)?startId:'';
  }
  function refreshOrder(){
    rank.clear();
    start.parentElement!.hidden=!ordered;
    order=ordered&&options?previewOrder(options,entries,startId):null;
    if(!order){start.replaceChildren();return;}
    order.ids.forEach((id,i)=>rank.set(id,i+1));
    renderStartOptions();
  }
  if(startFind)startFind.oninput=renderStartOptions;
  refreshOrder();
  const initial=entries.slice().sort(compare);
  let active:LineEntry|undefined=index.get(start.value)??initial[0],page=active?Math.max(0,Math.floor(initial.indexOf(active)/40)):0;
  method.onchange=()=>{
    if(editor.querySelector(':invalid')){method.value=ordered?'order':'calendar';return;}
    ordered=method.value==='order';
    refreshOrder();edit();render(true);
  };
  start.onchange=()=>{
    if(!order||!start.value)return;
    if(editor.querySelector(':invalid')){start.value=startId??order.startId;return;}
    startId=order.startId=start.value;
    active=index.get(startId)??active;
    search.value=filter.value='';
    page=active?Math.max(0,Math.floor(entries.slice().sort(compare).indexOf(active)/40)):0;
    edit();render();list.scrollTop=0;
  };
  function render(reset=false){
    cancelRender();pendingReset=false;
    const q=search.value.trim().toLowerCase(),mode=filter.value;
    const selected=entries.filter(e=>!e.omit);
    for(const k of kinds)group.querySelector('option[value=story-'+k+']')!.textContent=storyLabels[k]+' · '+entries.filter(e=>e.row.story?.kind===k).length;
    const shown=entries.filter(e=>(!mode||(mode==='cause'?!!e.row.causeId:mode==='omit'?e.omit:mode.startsWith('story-')?mode==='story-'+e.row.story?.kind:e.state===mode))&&
      [e.row.title,e.row.summary,label(e),e.cue.quote,e.row.source].join(' ').toLowerCase().includes(q)).sort(compare);
    if(reset)page=0;
    const pages=Math.max(1,Math.ceil(shown.length/40));
    page=Math.max(0,Math.min(page,pages-1));
    const slice=shown.slice(page*40,page*40+40);
    const bad=selected.filter(invalidCause).length;
    const invalid=!!editor.querySelector(':invalid');
    yes.disabled=invalid||!selected.length||ordered&&(!order||!start.value);
    yes.textContent=(ordered?'按顺位应用到本局':bound?'按日期应用到本局':'生成工作台草稿')+' · '+selected.length+' 条';
    container.querySelector('small')!.textContent=invalid?'请先修正当前编辑项。':
      ordered&&!order?'没有找到可推进的无日期主线。请检查原作章节或改用按日期。':
      ordered&&!start.value?'原起点已不在顺位中，请另选起点。':
      bad?'应用时会移除 '+bad+' 条时间冲突、跨作品或前因被排除的连线。':
      ordered&&options?.done?.has(start.value)&&start.value!==options.previous?.startId?'将从已完成的一幕重新推进。原聊天记录保留。':
      ordered?'共 '+rank.size+' 幕。起点以前只作参考，不记为本局已发生。背景资料不占顺位。':
      '筛选到 '+shown.length+' 条，筛选不改变采用范围。';
    if(options?.previous&&JSON.stringify(order)!==JSON.stringify(options.previous)){
      container.querySelector('small')!.textContent+=' 提示：改动未来未演出的幕次不会作废已完成的 AI 核对；仅改动起点前、已演出或已被引用的幕次会影响对应核对。';
    }
    list.innerHTML=slice.map(e=>'<button type="button" data-entry="'+esc(e.row.id)+'" aria-pressed="'+(e===active)+'"><small>'+(order?.startId===e.row.id?'起点 · ':'')+esc(label(e))+' · '+(e.omit?'不采用':badges[e.state])+'</small><b>'+esc(e.row.title)+'</b></button>').join('')+
      (pages>1?'<div class="ws-row"><button data-nav="-1" '+(!page?'disabled':'')+'>上一页</button><span>'+(page+1)+' / '+pages+'</span><button data-nav="1" '+(page+1>=pages?'disabled':'')+'>下一页</button></div>':'');
    if(reset)list.scrollTop=0;
  }
  function edit(){
    if(!active){editor.replaceChildren();editor.oninput=null;return;}
    const e=active,r=e.row;
    function causes(query=''){
      const q=query.trim().toLowerCase();
      const prior=entries.filter(v=>v!==e&&!v.omit&&sameWorld(r,v.row)&&(ordered&&rank.has(r.id)&&rank.has(v.row.id)?compare(v,e)<0:v.row.tick<r.tick)).sort((a,b)=>compare(b,a));
      const matched:LineEntry[]=[];
      const seen=new Set<string>();
      for(const v of prior){
        const text=label(v)+' · '+v.row.title;
        if(q&&!text.toLowerCase().includes(q))continue;
        matched.push(v);seen.add(v.row.id);
        if(matched.length>=40)break;
      }
      let extra='';
      if(r.causeId&&!seen.has(r.causeId)){
        const found=prior.find(v=>v.row.id===r.causeId);
        extra=found
          ?'<option selected value="'+esc(found.row.id)+'">'+esc(label(found)+' · '+found.row.title)+'</option>'
          :'<option selected value="'+esc(r.causeId)+'">'+
            (invalidCause(e)?'时间冲突或前因已排除，将解除连线':esc(index.get(r.causeId)?.row.title||'已保留本次范围外的前因'))+'</option>';
      }
      return '<option value="">没有直接前因</option>'+extra+
        matched.map(v=>'<option value="'+esc(v.row.id)+'" '+(r.causeId===v.row.id?'selected':'')+'>'+esc(label(v)+' · '+v.row.title)+'</option>').join('');
    }
    const dayLabel=calendar(e).split(' ')[0];
    editor.innerHTML='<button type="button" class="al-return">返回列表</button><div class="al-badge">'+esc(r.timeNote)+'</div><small>'+esc(e.reason)+'</small>'+
      (r.story?'<label>剧情分类<select data-f="kind">'+kinds.map(k=>'<option value="'+k+'" '+(k===r.story!.kind?'selected':'')+'>'+storyLabels[k]+'</option>').join('')+
       '</select></label><small class="al-kind">'+esc(r.story.reason)+'</small><small>只有主线参与自动推进。支线、往事、作品内情节和待确认项保留为参考。改分类后点应用才保存。</small>':'')+
      '<label>事件标题<input data-f="title" required maxlength="180" value="'+esc(r.title)+'"></label>'+
      (ordered?'<small>补排的日期只供对照。手动改日期会把这条固定在日历上，退出顺位。</small>':'')+
      '<div class="ws-pair"><label>'+(book.origin?'日期或相对天数':'相对第 0 天')+'<input data-f="day" required value="'+esc(book.origin&&/^\d{3,6}-/.test(dayLabel)?dayLabel:'D'+day(r.tick))+'"></label>'+
      '<label>时刻<input type="time" data-f="time" required value="'+stamp(r.tick)+'"></label></div>'+
      (!ordered&&alignment?.canAnchor(e)?'<button class="al-open" title="按章节顺序一起平移本书的推定日期。原文日期、旧事和手动修改保持不动。">以这幕对齐本局开场日</button><small role="status" class="al-moved">'+(r.openingDay!=null?'这幕已对齐本局开场日。':'仅调整本书有章节编号的推定日期，返回可放弃。')+'</small>':'')+
      '<label>剧情和结果<textarea data-f="story" rows="4" required maxlength="4000">'+esc(r.summary)+'</textarea></label>'+
      '<label>直接前因（只能选择较早的事件）<input type="search" class="al-cause-find" placeholder="筛选前因（最多 40 项）" aria-label="筛选直接前因"><select data-f="cause">'+causes()+'</select></label>'+
      '<small class="al-cause">'+esc(r.causeNote||'')+'</small>'+
      '<label class="at-tick"><input type="checkbox" data-f="omit" '+(e.omit?'checked':'')+'>不采用这条事件</label>'+
      '<details><summary>查看原文和旧版核对意见</summary><small>'+esc(r.source)+'</small><p>'+esc(e.cue.quote)+'</p><small>'+esc(e.cue.issues||'未记录其他意见')+'</small></details>'+
      '<button type="button" class="al-reset">撤销本次对这一条的修改</button>';
    const field=(name:string)=>editor.querySelector<HTMLInputElement>('[data-f='+name+']')!;
    const when=field('day'),clock=field('time'),cause=field('cause'),title=field('title'),story=field('story');
    const causeFind=editor.querySelector<HTMLInputElement>('.al-cause-find');
    if(causeFind)causeFind.oninput=()=>{cause.innerHTML=causes(causeFind.value);cause.value=r.causeId||'';};
    editor.oninput=ev=>{
      const target=ev.target as HTMLElement;
      if(!target.dataset.f)return;
      const dayText=when.value.trim();
      const t=validDayText(dayText,book,clock.value);
      when.setCustomValidity(t==null?'请填写年月日或相对天数，例如 D-2。':'');
      title.setCustomValidity(title.value.trim()?'':'请填写标题');story.setCustomValidity(story.value.trim()?'':'请填写剧情');
      if(t==null||editor.querySelector(':invalid')){render();return;}
      if(target.dataset.f==='kind'){
        const kind=field('kind').value as StoryKind;
        if(!kinds.includes(kind))return;
        r.story={kind,manual:true,reason:'手动指定为'+storyLabels[kind]+'。'};
        editor.querySelector('.al-kind')!.textContent=r.story.reason;
        if(options?.reclassify)options.preferred=options.reclassify();
        refreshOrder();cause.innerHTML=causes(causeFind?.value);
      }
      if(t!==r.tick){
        const [dateLabel,clockLabel]=(r.timeNote||'').split('　');
        const nextDate=day(t)===day(r.tick)?dateLabel:'日期 · 手动修改';
        const nextClock=stamp(t)===stamp(r.tick)?clockLabel:'时刻 · 手动修改';
        r.timeNote=nextClock===undefined?nextDate:nextDate?nextDate+'　'+nextClock:nextClock;
        r.tick=t;cause.innerHTML=causes(causeFind?.value);
      }
      if((r.causeId||'')!==cause.value){
        r.causeId=cause.value||undefined;r.causeNote=r.causeId?'手动指定前因':undefined;
        editor.querySelector('.al-cause')!.textContent=r.causeNote||'';
      }
      r.title=title.value.trim();r.summary=story.value.trim();e.omit=field('omit').checked;
      r.edited=true;r.editNote='手动修订';e.state='edited';
      if(ordered&&['omit','day','cause'].includes(target.dataset.f)){refreshOrder();cause.innerHTML=causes(causeFind?.value);}
      if(ordered&&target.dataset.f==='title'){
        const option=[...start.options].find(o=>o.value===r.id);
        if(option)option.textContent=rank.get(r.id)+' · '+(options?.done?.has(r.id)?'已发生 · ':'')+r.title.slice(0,60);
      }
      editor.querySelector('.al-badge')!.textContent=r.timeNote;
      if((target.dataset.f==='title'||target.dataset.f==='story')&&!yes.disabled)scheduleRender();
      else render();
    };
    const align=editor.querySelector<HTMLButtonElement>('.al-open');
    if(align&&alignment)align.onclick=()=>{
      if(editor.querySelector(':invalid'))return;
      const n=alignment.align(e,alignment.start);
      // Resetting a later single-row edit should keep the aligned baseline.
      for(const [i,v] of entries.entries())if(!v.row.edited)original[i]=structuredClone(v);
      edit();render(true);
      const note=editor.querySelector('.al-moved');
      if(note)note.textContent='已调整 '+n+' 条推定日期。明确日期、旧事和手动修改未移动。';
    };
    editor.querySelector<HTMLButtonElement>('.al-reset')!.onclick=()=>{
      Object.assign(e,structuredClone(original[entries.indexOf(e)]));
      if(options?.reclassify)options.preferred=options.reclassify();
      refreshOrder();edit();render();
    };
    editor.querySelector<HTMLButtonElement>('.al-return')!.onclick=()=>{
      if(editor.querySelector(':invalid'))return;
      container.classList.remove('editing');render();
    };
    editor.scrollTop=0;
  }
  list.onclick=ev=>{
    const button=(ev.target as HTMLElement).closest('button');
    if(!button||editor.querySelector(':invalid'))return;
    if(button.dataset.nav){page+=Number(button.dataset.nav);render();list.scrollTop=0;return;}
    const next=index.get(button.dataset.entry!);if(!next)return;
    active=next;container.classList.add('editing');edit();render();
  };
  search.oninput=()=>scheduleRender(true);
  filter.onchange=()=>render(true);
  edit();render();
  return ()=>({order,selected:entries.filter(e=>!e.omit).map(e=>invalidCause(e)?
    {...e,row:{...e.row,causeId:undefined,causeNote:undefined,edited:true,editNote:'因调整时间或移除前因而解除连线'}}:e)
    .sort((a,b)=>a.row.tick-b.row.tick)});
}
function validDayText(value:string,book:LineBook,time:string){
  if(!/^\d\d:\d\d$/.test(time))return null;
  const rel=/^D?([+-]?\d+)$/i.exec(value);
  if(!rel){
    const m=/^(\d{1,6})-(\d\d?)-(\d\d?)$/.exec(value);
    if(!m||!book.origin)return null;
    const d=new Date(Date.UTC(+m[1],+m[2]-1,+m[3]));
    if(d.getUTCMonth()+1!==+m[2]||d.getUTCDate()!==+m[3])return null;
    const tick=parseDateLabel(value+' '+time,book.origin);
    return tick!=null&&Number.isSafeInteger(tick)&&Math.abs(day(tick))<=3000000?tick:null;
  }
  const d=Number(rel[1]);
  return Math.abs(d)<=3000000?d*1440+Number(time.slice(0,2))*60+Number(time.slice(-2)):null;
}
