import type { OverviewData, OverviewNode } from './overview-model';
import { alignStory, filterColumns, matchingLink, nameOf, tag, type PlayLink, type Column, type Evidence } from './alignment';
import type { AlignmentChange, AlignmentMark } from '../runtime/alignment-marks';
import { alignmentImpact } from './alignment-impact';
import { safe } from './overview-lane';
import { bindWorldlineSplit } from './worldline-split';
import { mountReview } from './alignment-review-view';
import type { AlignmentReview } from './alignment-review';

export interface AlignmentEditor {
  read(data:OverviewData): AlignmentMark[];
  save(mark:AlignmentChange,data:OverviewData): Promise<unknown>;
  review?(data:OverviewData):AlignmentReview|Promise<AlignmentReview>;
}
const btn=(id:string,text:string,extra='')=>`<button type="button" data-wa="${id}" ${extra}>${safe(text)}</button>`;
const name=(n:OverviewNode)=>n.rank?nameOf(n)+' · '+n.title:n.title;
const status=(n:OverviewNode)=>n.phase==='next'?'下一幕':n.phase==='done'?'已推进':n.phase==='before'?'起点前':n.phase==='pending'?'待推进':n.caption;
const originLabel=(n:OverviewNode)=>n.rank?nameOf(n):n.caption;
const label=(item:PlayLink)=>item.unclear?'待我判断':(item.ai?'AI · ':item.manual?'手动 · ':'')+tag[item.kind];
type WithOriginal='match'|'partial'|'diverged';
function columnLabel(c:Column){
  if(c.links.length&&c.links.every(l=>l.unclear))return '待我判断';
  const same=c.links.filter(l=>l.kind===c.kind);
  return (same.length&&same.every(l=>l.ai)?'AI · ':'')+tag[c.kind];
}
function card(col:Column,i:number,mode:string,query:string,now?:PlayLink){
  const n=col.original,items=col.links;
  // Retain the full group, but make a matching record reachable even when
  // the short mobile layout only has room for a single row.
  const hit=mode!=='all'||query.trim()?matchingLink(col,query,mode):undefined;
  const hot=!!now&&(hit?hit===now:items.includes(now));
  const tail=hit||(hot?now:items.at(-1));
  const found=n&&items.length;
  const reason=col.omitted||items.find(x=>x.kind===col.kind)?.reason||'';
  const active=hot?' wa-here':'';
  const upper=n?`<button type="button" data-wa="detail" class="wa-ref" title="${safe(name(n))}">
    <small>${safe(originLabel(n))} ${n.rank?' · '+status(n):''}</small>
    <b>${safe(n.title)}</b><span>${safe(n.summary.replace(/^原作参考（[^\n]+）\n/,'').slice(0,145))}</span></button>`:
    `<div class="wa-blank">${col.kind==='aside'?'本局独有的经历':'尚未找到可靠对应'}</div>`;
  const row=(p:PlayLink)=>`<button type="button" data-wa="detail" data-play="${p.index}" class="wa-row" title="${safe(p.play.title)}">
    <small>${p===now?'● 当前 · ':''}${p.kind==='guess'?'推测 · ':p.manual?'手动 · ':p.ai?'AI · ':''}${safe(p.play.caption)}</small>
    <b>${safe(p.play.title)}</b>${p.impact?'<span class="wa-effect">后续影响 · '+safe(p.impact)+'</span>':
      items.length===1?'<span>'+safe(p.play.summary.slice(0,110))+'</span>':''}
    </button>`;
  const bottom=tail?`<div class="wa-stack">
    ${items.length>1?btn('detail','查看本局 '+items.length+' 条经历 ›','class="wa-more"'):''}
    ${items.length>1?row(items[0]===tail?items.at(-1)!:items[0]):''}${row(tail)}
    </div>`:`<div class="wa-blank">${col.kind==='omitted'?'已明确记录未发生':n?.phase==='next'?'等待本局触发':n?.phase==='pending'?'尚未推进':'暂无本局证据'}</div>`;
  return `<article data-cell="${i}" class="wa-cell wa-${hit?.kind||col.kind}${active}${found?' wa-pair':''}${n?.phase==='next'?' wa-next':''}">
    <div class="wa-upper">${upper}</div>
    <div class="wa-mid">${btn('detail',hit?label(hit):columnLabel(col),`title="${safe(hit?.reason||reason)}"${hit?' data-play="'+hit.index+'"':''}`)}</div>
    <div class="wa-lower">${bottom}</div>
  </article>`;
}

/** A single scrolling stage keeps both tracks in step, even on a touch screen.
 * Only the viewport and a short buffer are materialized, independent of save size. */
export function mountAligned(canvas:HTMLElement,data:OverviewData,evidence:Evidence[],initial:string,
  editor:AlignmentEditor|undefined,refresh:()=>void,clearSearch:()=>void){
  const panel=canvas.closest<HTMLElement>('.canon-graph-panel')!;
  const field=panel.querySelector<HTMLInputElement>('.cg-q');
  const marks=editor?.read(data)||[];
  const model=alignStory(data,evidence,marks);
  const {nearest,next,columns,now:current}=model;
  const here=nearest?.original;
  const title=here?(nearest.ai?'AI · ':'')+(nearest.kind==='guess'?'推测最近对应':nearest.kind==='diverged'?'最近偏离':
    nearest.kind==='partial'?'最近局部改写':'最近对应')+' · '+nameOf(here):'还没有可靠对应';
  const summary=title+(next?'　→　下一幕 · '+nameOf(next):'');
  const app=document.createElement('div');
  app.className='wo-app wa-app';
  canvas.replaceChildren(app);
  const deviations=columns.filter(c=>c.kind==='omitted'||c.kind==='diverged').length;
  const partial=model.links.filter(l=>l.kind==='partial').length;
  const impacts=model.links.filter(l=>l.impact).length;
  const uncertain=model.links.filter(l=>l.unclear).length;
  app.innerHTML=`<div class="wa-tools">
    <div class="wa-mode"><strong>按剧情对齐</strong><button type="button" data-act="alignment-toggle" title="独立浏览所有轨道、编辑原作顺位">分轨浏览</button>
      ${editor?.review?btn('review','AI 核对剧情','aria-haspopup="dialog" title="先看处理范围和预计请求次数，确认后才会调用模型"'):''}
    </div>
    ${btn('recent',summary,'class="wa-summary" title="定位到最近有对应的原作剧情"')}
    <div class="wa-options">
      <select aria-label="筛选剧情对应">
        <option value="all">全部剧情</option><option value="diverged">偏离与未发生 · ${deviations}</option>
        <option value="partial">局部改写 · ${partial} 条</option><option value="impact">后续影响 · ${impacts} 条</option>
        <option value="match">已对应</option><option value="guess">推测对应</option>
        <option value="aside">本局插曲</option><option value="unknown">待核对</option>
        ${editor?.review||uncertain?'<option value="unclear">待我判断 · '+uncertain+'</option>':''}
      </select>
      ${btn('focus','专注')}${btn('help','？','aria-label="对齐说明"')}
    </div></div>
    <div class="wo-feedback" role="status" hidden></div>
    <div class="wo-work">
      <div class="wa-main">
        <div class="wa-stage">
          <div class="wa-label wa-top">原作</div><div class="wa-grip"></div><div class="wa-label wa-bottom">本局</div>
          <div class="wa-port" tabindex="0" aria-label="上下对齐的剧情。用左右方向键移动，点事件查看依据"><div class="wa-tape"></div></div>
        </div>
        <div class="wa-rail">${btn('prev','‹','aria-label="前一组"')}<input type="range" min="0" aria-label="定位剧情"><output></output>${btn('next','›','aria-label="后一组"')}</div>
      </div>
      <div class="wo-detail-grip" hidden></div><aside class="wo-side" hidden></aside>
    </div>`;
  const get=<T extends HTMLElement=HTMLElement>(s:string)=>app.querySelector<T>(s)!;
  const main=get('.wa-main'),stage=get('.wa-stage'),port=get('.wa-port'),tape=get('.wa-tape'),side=get('.wo-side');
  const select=get<HTMLSelectElement>('select'),seek=get<HTMLInputElement>('input'),info=get('.wo-feedback');
  const reviewButton=app.querySelector<HTMLButtonElement>('[data-wa=review]');
  const pos=get('output');
  let q=initial,visible:Column[]=[],width=0,inset=0,index=0,frame=0,dead=false,busy=false;
  let cursor:Column|undefined, entry:PlayLink|undefined,change:AlignmentChange|undefined;
  let grip=get('.wo-detail-grip'),mobile:boolean|undefined;
  function fit(){
    if(mobile===(innerWidth<=760))return;
    mobile=innerWidth<=760;
    const div=document.createElement('div');
    div.className='wo-detail-grip';div.hidden=side.hidden;grip.replaceWith(div);grip=div;
    if(mobile)bindWorldlineSplit(grip,{id:'overview-sheet',axis:'y',reverse:true,property:'--wo-sheet',label:'调整详情高度',min:150,minOther:48});
    else bindWorldlineSplit(grip,{id:'overview-detail',axis:'x',reverse:true,property:'--wo-detail',label:'调整详情宽度',min:280,minOther:350});
  }
  fit();
  bindWorldlineSplit(get('.wa-grip'),{id:'alignment',axis:'y',property:'--wa-top',label:'调整原作与本局的高度',min:140,minOther:140});
  const at=(i:number)=>Math.max(0,Math.min(visible.length-1,i));
  let stamp='';
  function paint(){
    if(!width||dead)return;
    const from=at(Math.floor((port.scrollLeft-inset)/width)-3);
    const end=Math.min(visible.length,Math.ceil((port.scrollLeft+port.clientWidth-inset)/width)+3);
    index=at(Math.round(port.scrollLeft/width));
    seek.value=String(index);
    pos.textContent=(visible.length?index+1:0)+' / '+visible.length+' 组';
    get<HTMLButtonElement>('[data-wa=prev]').disabled=index===0;
    get<HTMLButtonElement>('[data-wa=next]').disabled=index>=visible.length-1;
    const token=from+'-'+end;
    if(stamp===token)return;
    stamp=token;
    tape.replaceChildren();
    if(!visible.length){
      tape.innerHTML=`<div class="wa-zero">${select.value==='diverged'?'没有符合条件的偏离或明确未发生记录。':'没有匹配的剧情。'}${btn('now','回到当前')}</div>`;
      return;
    }
    const view=document.createElement('div');
    view.className='wa-chunk';
    view.style.left=(inset+from*width)+'px';
    view.innerHTML=visible.slice(from,end).map((c,i)=>card(c,i+from,select.value,q,current)).join('');
    tape.append(view);
  }
  function jump(i:number){
    index=at(i);
    port.scrollLeft=index*width;
    paint();
  }
  function size(){
    fit();
    if(!port.clientWidth)return;
    width=Math.min(316,Math.round(port.clientWidth*(port.clientWidth<480?.82:port.clientWidth<740?.46:.23)));
    inset=(port.clientWidth-width)/2;
    tape.style.width=Math.max(port.clientWidth,width*visible.length+2*inset)+'px';
    tape.style.setProperty('--col',width+'px');
    stamp='';jump(index);
  }
  function render(target=model.recent){
    visible=filterColumns(columns,q,select.value);
    seek.max=String(Math.max(0,visible.length-1));
    seek.disabled=visible.length<2;
    index=at(visible.indexOf(columns[target]));
    size();
  }
  const observer=new ResizeObserver(size);
  observer.observe(port);
  port.onscroll=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;paint()})};
  port.onwheel=e=>{
    if(e.ctrlKey||e.metaKey||Math.abs(e.deltaX)>Math.abs(e.deltaY))return;
    e.preventDefault();port.scrollLeft+=e.deltaY*(e.deltaMode===1?20:1);
  };
  port.onkeydown=e=>{
    if(!['ArrowRight','ArrowLeft','Home','End'].includes(e.key))return;
    e.preventDefault();
    jump(e.key==='Home'?0:e.key==='End'?visible.length:index+(e.key==='ArrowRight'?1:-1));
  };
  let drag:{x:number;start:number;id:number}|undefined,dragged=false;
  port.onpointerdown=e=>{
    dragged=false;
    if(e.pointerType==='mouse'&&e.button===0)drag={x:e.clientX,start:port.scrollLeft,id:e.pointerId};
  };
  port.onpointermove=e=>{
    if(!drag||e.pointerId!==drag.id||e.buttons!==1)return;
    if(!dragged&&Math.abs(e.clientX-drag.x)<6)return;
    dragged=true;port.setPointerCapture(e.pointerId);
    port.scrollLeft=drag.start+drag.x-e.clientX;
  };
  port.onpointerup=port.onpointercancel=port.onlostpointercapture=()=>{drag=undefined};
  port.onpointerleave=e=>{if(!port.hasPointerCapture(e.pointerId))drag=undefined};
  seek.oninput=()=>jump(Number(seek.value));
  function feedback(s=''){info.textContent=s;info.hidden=!s}
  function updated(message:string){
    if(dead)return;
    const nextDoubt=change&&change.kind!=='clear'&&select.value==='unclear'&&uncertain>1;
    refresh();
    if(nextDoubt){
      const filter=panel.querySelector<HTMLSelectElement>('.wa-app [aria-label="筛选剧情对应"]');
      if(filter?.querySelector('option[value="unclear"]')){
        filter.value='unclear';
        filter.dispatchEvent(new Event('change'));
      }
    }
    const msg=panel.querySelector<HTMLElement>('.wa-app .wo-feedback');
    if(msg){msg.hidden=false;msg.textContent=message}
  }
  const review=editor?.review?mountReview(app,()=>editor.review!(data),updated):undefined;
  function show(heading:string,html:string){
    side.hidden=grip.hidden=false;
    side.innerHTML=`<div><b>${safe(heading)}</b>${btn('close',change?'取消':'收起')}</div>${html}`;
    side.scrollTop=0;
    if(field)field.readOnly=!!change;
    select.disabled=!!change;
    if(reviewButton)reviewButton.disabled=!!change;
  }
  function close(){
    change=undefined;entry=undefined;cursor=undefined;
    if(field)field.readOnly=false;
    select.disabled=false;
    if(reviewButton)reviewButton.disabled=false;
    side.hidden=grip.hidden=true;
    side.replaceChildren();
  }
  function now(target=model.target){
    if(change||busy)return;
    close();feedback();select.value='all';q='';clearSearch();render(target);
  }
  select.onchange=()=>{close();feedback();render()};
  function details(c:Column,p?:PlayLink){
    cursor=c;entry=p;
    const n=c.original;
    const row=(item:PlayLink)=>btn('inspect',label(item)+' · '+item.play.title+(item.impact?' · 影响「'+item.impact+'」':''),'data-pick="'+item.index+'"');
    const heading=n?originLabel(n):columnLabel(c);
    const original=n?`<h3>${safe(n.title)}</h3><small>${safe(status(n))}</small>
      <p>${safe(n.summary)}</p><small>${safe(n.source||'')}</small>`:'';
    const adjust=editor&&p&&!review?.busy()?`<section>
        ${(p.kind==='guess'||p.ai&&p.kind==='match')&&p.original?btn('accept','确认对应'):''}
        ${p.kind==='partial'||p.kind==='diverged'||p.kind==='aside'?
          btn('confirm-change',p.manual?'编辑后续影响':'确认'+tag[p.kind]):''}
        ${btn('choose',p.kind==='partial'||p.kind==='diverged'?'改为已对应':'指定对应剧情')}
        ${btn('partial',p.kind==='partial'?'改选原作幕次':'标为局部改写')}
        ${btn('diverge',p.kind==='diverged'?'改选原作幕次':'标记偏离')}
        ${p.kind!=='aside'?btn('aside','标为插曲'):''}
        ${p.manual?btn('clear','撤销手动标记'):''}
      </section>`:'';
    const item=p?`<h3>${safe(p.play.title)}</h3><small>本局 · ${safe(p.play.caption)}</small>
      <p>${safe(p.play.summary)}</p>
      <h4>${label(p)}${p.original?' · '+safe(name(p.original)):''}</h4>
      <p class="wa-reason">${safe(p.reason)}${p.kind==='guess'?'。仅供对照，不代表这幕已经完成。':''}</p>
      ${p.impact?`<p class="wa-impact"><b>后续影响</b>${safe(p.impact)}<small>供本局后续剧情参考，不直接修改人物属性或推进剧情。</small></p>`:''}
      ${adjust}${n?'<details><summary>核对原作</summary>'+original+'</details>':''}`:
      original+(c.omitted?'<p>'+safe(c.omitted)+'</p>':'');
    const list=c.links.filter(l=>l!==p);
    show(heading,item+(list.length?`<h4>${p?'同组其他经历':'本局经历'} · ${list.length}</h4>${list.map(row).join('')}`:''));
  }
  let picking:WithOriginal='match';
  function choose(mode:WithOriginal){
    if(!entry)return;
    picking=mode;
    show(mode==='match'?'为这条经历选择原作':mode==='partial'?'哪段原作被局部改写？':'哪段原作发生了变化？',
      `<h3>${safe(entry.play.title)}</h3>${btn('return','返回详情')}
      <input class="text_pole wa-find" type="search" aria-label="查找对应原作" placeholder="幕次、标题或原文">
      <div class="wa-results"></div>`);
    const field=get<HTMLInputElement>('.wa-find');
    const list=get('.wa-results');
    const search=()=>{
      const s=field.value.trim().toLowerCase();
      const results=model.originals.map((n,i)=>({n,i})).filter(({n})=>
        !s||String(n.rank||'')===s||[name(n),n.summary,n.source].join(' ').toLowerCase().includes(s));
      const priority=(n:OverviewNode)=>s&&String(n.rank)===s?0:n===entry?.original?1:n===next?2:3;
      results.sort((a,b)=>priority(a.n)-priority(b.n));
      list.innerHTML=`<small>${results.length} 项${results.length>40?' · 先显示前 40 项，请继续输入缩小范围':''}</small>`+
        results.slice(0,40).map(({n,i})=>btn('target',name(n),'data-ref="'+i+'" title="'+safe(n.summary.slice(0,180))+'"')).join('');
    };
    field.oninput=search;
    search();
  }
  function confirm(kind:AlignmentChange['kind'],n?:OverviewNode){
    if(!entry||!editor||(kind!=='aside'&&kind!=='clear'&&!n))return;
    const playId=entry.play.id;
    change=kind==='clear'?{playId,kind}:kind==='aside'?{playId,kind}:{kind,playId,originalId:n!.id};
    const label=kind==='clear'?'撤销手动标记':tag[kind];
    const editable=kind==='partial'||kind==='diverged'||kind==='aside';
    const impact=entry.kind===kind&&entry.original===n?entry.impact:'';
    show('核对更改 · '+label,`<p>本局 · ${safe(entry.play.title)}${n?'\n原作 · '+safe(name(n)):''}</p>
      ${n?.summary?'<details><summary>查看原作摘要</summary><small>'+safe(n.summary)+'</small></details>':''}
      ${editable?`<label class="wa-note">后续影响（选填，最多 120 字）
        <textarea class="text_pole" rows="3" maxlength="120" placeholder="只写已发生的变化，如船票已转交给信使。">${safe(impact)}</textarea></label>
        <small>供本局后续剧情参考。留空可清除这条手动标记的影响。</small>`:''}
      <p>${kind==='clear'?'撤销这条手动标记及其影响，恢复自动对照。':'手动标记优先，原有 AI 记录仍保留。'}本次不会调用模型，正文、人物属性和剧情进度不变。</p>
      ${btn('save',kind==='clear'?'确认撤销':'确认保存标记','class="wa-confirm"')}${btn('return','返回详情')}`);
  }
  function focus(){
    const on=panel.classList.toggle('wo-focus');
    get('[data-wa=focus]').textContent=on?'退出':'专注';
  }
  function escape(){
    if(busy)return true;
    if(!side.hidden){close();return true}
    if(panel.classList.contains('wo-focus')){focus();return true}
    return false;
  }
  app.onclick=async e=>{
    const b=(e.target as Element).closest<HTMLElement>('[data-wa]');
    if(!b||busy||port.contains(b)&&dragged&&e.detail)return;
    const command=b.dataset.wa;
    if(command==='close'){close();return}
    if(command==='return'&&cursor){change=undefined;details(cursor,entry);return}
    if(command==='save'&&change&&editor){
      const input=side.querySelector<HTMLTextAreaElement>('.wa-note textarea');
      const impact=alignmentImpact(input?.value);
      if(input?.value.trim()&&!impact){
        input.setCustomValidity('请用 120 字以内的纯文字，去掉标签、宏、链接或密钥。');
        input.reportValidity();
        input.oninput=()=>input.setCustomValidity('');
        return;
      }
      const mark=impact?{...change,impact}:change;
      busy=true;
      (b as HTMLButtonElement).disabled=true;
      try{
        await editor.save(mark,data);
        updated('本局对照标记已更新，剧情进度未变。');
      }catch(error){
        if(!dead){close();feedback((error as Error).message)}
      }finally{busy=false}
      return;
    }
    if(change)return;
    switch(command){
      case 'review':close();feedback();review?.open();break;
      case 'focus':focus();break;
      case 'help':
        show('两线怎么读',`<p>上方是原作，下方是本局。每列围绕一段原作排列，可左右拖动。点事件核对原文和依据。</p>
          <p>实线连接已对应的剧情，虚线代表在本机用关键词推测的对应。多条经历可以属于同一幕，每条保留原本的时间。</p>
          <p>「局部改写」表示原作主线仍成立，但关键行动换了人，或能力归属、伤亡等已有实质变化。「偏离原作」表示关键结果改变。「未发生」只用于已明确结案的原作事件。单纯晚到不算偏离。</p>
          ${editor?.review?'<p>点「AI 核对剧情」先看范围和费用说明。带 AI 的标记是模型判断，点经历看依据或手动改正。只想看 AI 拿不准的经历，请在「全部剧情」里选「待我判断」。</p>':''}
          <p>没有可靠对应的经历会单独列在「待核对」。点本局事件可以更正标记。手动标记优先，撤销后恢复自动对照。</p>
          <p>筛选「后续影响」或搜索关键词可查变化。这些说明供本局后续剧情参考，不直接改动人物属性或推进剧情。</p>
          <p>按剧情对齐优先显示原作顺位和已关联的资料。想查其他原作、缩放轨道或编辑未来顺位，请点「分轨浏览」。</p>`);
        break;
      case 'detail':{
        const i=Number(b.closest<HTMLElement>('[data-cell]')!.dataset.cell);
        const c=visible[i];jump(i);
        details(c,b.dataset.play?c.links.find(l=>l.index===Number(b.dataset.play)):c.links.length===1&&!b.classList.contains('wa-ref')?c.links[0]:undefined);
        break;
      }
      case 'inspect':if(cursor)details(cursor,cursor.links.find(l=>l.index===Number(b.dataset.pick)));break;
      case 'choose':choose('match');break;
      case 'partial':choose('partial');break;
      case 'diverge':choose('diverged');break;
      case 'confirm-change':
        if(entry&&(entry.kind==='partial'||entry.kind==='diverged'||entry.kind==='aside'))confirm(entry.kind,entry.original);
        break;
      case 'accept':confirm('match',entry?.original);break;
      case 'target':confirm(picking,model.originals[Number(b.dataset.ref)]);break;
      case 'aside':case 'clear':confirm(command);break;
      case 'prev':jump(index-1);break;
      case 'next':jump(index+1);break;
      case 'now':now();break;
      case 'recent':now(model.recent);break;
    }
  };
  render();
  return {now,escape,search(term:string){
    if(change||busy)return;
    close();q=term;render();
  },dispose(){
    dead=true;
    review?.dispose();
    if(field)field.readOnly=false;
    observer.disconnect();cancelAnimationFrame(frame);
    panel.classList.remove('wo-focus');
    app.remove();
  }};
}

