import { type OverviewData, type OverviewLane, type OverviewNode } from './overview-model';
import { safe, keySpot, timelineLane } from './overview-lane';
import { bindWorldlineSplit, resetWorldlineSplits } from './worldline-split';
import type { OverviewEdit, OverviewEditPreview } from '../runtime/overview-edit';

export type OverviewEditor={
  preview:(edits:OverviewEdit[],base?:OverviewEditPreview)=>OverviewEditPreview;
  save:(draft:OverviewEditPreview)=>Promise<unknown>;
};
type LaneViewer=ReturnType<typeof timelineLane>;
type Choice={node:OverviewNode;op:'before'|'after'|'cause'};
type Layout={hidden:string[];folded:string[];links:boolean;dense:boolean};
const fresh=():Layout=>({hidden:[],folded:[],links:true,dense:false});
const layoutKey=()=> 'ce.overview.v1.'+(innerWidth<=760?'phone':innerWidth<=1030?'tablet':'desktop');
function readLayout(key:string):Layout{
  try{
    const x=JSON.parse(localStorage.getItem(key)||'{}');
    const list=(v:unknown)=>Array.isArray(v)?v.filter(s=>typeof s==='string'):[];
    return {hidden:list(x.hidden),folded:list(x.folded),links:x.links!==false,dense:x.dense===true};
  }catch{return fresh()}
}
const action=(id:string,label:string,extra='')=>`<button type="button" data-wo="${id}" ${extra}>${safe(label)}</button>`;
export const labelOf=(l:OverviewLane)=>l.title.replace(' · 可加入顺位',' · 可加入');
const titleOf=(n:OverviewNode)=>[n.caption,n.title].filter(Boolean).join(' · ');
const phaseTitle={next:'下一幕',before:'起点前暂放',pending:'待推进',done:'已推进'};
const desc=(kind:string,back:boolean)=>kind==='enacted'?(back?'对应原作':'本局证据'):
  kind==='related'?'相关':kind==='precedes'?(back?'在此之前':'在此之后'):back?'前因':'后续';

/** View state belongs to this window. Navigation never calls the engine.
 * Editing uses an isolated preview and a separate, explicit confirmation. */
export function mountOverview(canvas:HTMLElement,data:OverviewData,initial:string,editor:OverviewEditor|undefined,
  refresh:()=>void,clearSearch:()=>void,comparing=false){
  const panel=canvas.closest<HTMLElement>('.canon-graph-panel')!;
  const byId=new Map(data.lanes.flatMap(l=>l.nodes.map(n=>[n.id,{lane:l,n}] as const)));
  const nodes=Array.from(byId.values(),v=>v.n);
  const canEdit=editor&&nodes.some(n=>n.originalId);
  let q=initial, layoutId=layoutKey(),layout=readLayout(layoutId);
  let tracks:LaneViewer[]=[],selected:OverviewNode|undefined,zoomed='',raf=0,closed=false;
  let base:OverviewEditPreview|undefined, draft:OverviewEditPreview|undefined,choice:Choice|undefined,busy=false;
  let dragTo:HTMLElement|null=null;
  const persist=()=>{try{localStorage.setItem(layoutId,JSON.stringify(layout))}catch{/* browser storage disabled */}};
  const el=document.createElement('div');
  el.className='wo-app';
  canvas.replaceChildren(el);
  el.innerHTML=`<div class="wo-tools">
    <strong class="wo-totals"></strong>
    <nav class="wo-shortcuts" aria-label="跳到轨道"></nav>
    <div class="wo-actions">
      ${comparing?'<button type="button" data-act="alignment-toggle">剧情对齐</button>':''}
      ${action('all','全景','title="显示所选轨道的全部事件"')}
      ${action('out','−','aria-label="缩小所有轨道"')}${action('in','＋','aria-label="放大所有轨道"')}
      ${action('layout','轨道','aria-expanded="false" title="选择显示的剧情、连线和布局"')}
      ${canEdit?action('edit','编辑','aria-pressed="false"'):''}
      ${action('focus','专注','title="收起顶部导航"')}
    </div>
  </div>
  <div class="wo-options" hidden></div><div class="wo-feedback" role="status" hidden></div>
  <div class="wo-work"><div class="wo-panes"></div><div class="wo-detail-grip" hidden></div>
    <aside class="wo-side" hidden></aside></div>`;
  const get=<T extends HTMLElement=HTMLElement>(s:string)=>el.querySelector<T>(s)!;
  const panes=get('.wo-panes'),side=get('.wo-side'),options=get('.wo-options'),info=get('.wo-feedback');
  const field=panel.querySelector<HTMLInputElement>('.cg-q');
  let handle=get('.wo-detail-grip');
  function fitDetail(){
    const grip=document.createElement('div');
    grip.className='wo-detail-grip';
    grip.hidden=side.hidden;
    handle.replaceWith(grip);handle=grip;
    if(innerWidth<=760)bindWorldlineSplit(handle,{id:'overview-sheet',axis:'y',reverse:true,property:'--wo-sheet',label:'调整事件详情高度',min:150,minOther:48});
    else bindWorldlineSplit(handle,{id:'overview-detail',axis:'x',reverse:true,property:'--wo-detail',label:'调整事件详情宽度',min:280,minOther:350});
  }
  fitDetail();
  const observer=new ResizeObserver(()=>{for(const t of tracks)t.draw();edges()});
  const screen=new ResizeObserver(()=>{
    if(layoutKey()!==layoutId){
      layoutId=layoutKey();layout=readLayout(layoutId);zoomed='';fitDetail();render();if(!options.hidden)menu();
      if(selected&&!draft)reveal(selected);
    }
  });
  screen.observe(canvas);
  function feedback(message='',cancel=false){
    info.hidden=!message;
    info.innerHTML=safe(message)+(cancel?action('cancel','取消选择'):'');
  }
  function menu(open=true){
    options.hidden=!open;
    get('[data-wo=layout]').setAttribute('aria-expanded',String(open));
    if(!open)return;
    options.innerHTML=`<div><b>显示轨道</b>${action('menu-close','关闭')}</div>
      ${data.lanes.map((l,i)=>`<label><input type="checkbox" data-wo-track="${i}" ${layout.hidden.includes(l.id)?'':'checked'}>${safe(l.title)} <small>${l.nodes.length}</small></label>`).join('')}
      <hr><label><input type="checkbox" data-pref="links" ${layout.links?'checked':''}>显示连线</label>
      <label><input type="checkbox" data-pref="dense" ${layout.dense?'checked':''}>紧凑布局</label>
      <small>点带 ＋ 的卡片展开，左右拖动看前后。双指捏合或按住 Ctrl 滚动可以缩放。拖动分界线调整空间，双击分界线恢复。</small>
      <small>各轨道按自身顺序展开。上下位置相近不表示同时发生。弧线表示组间已有联系，点事件看前因与后续。</small>
      ${action('reset','恢复默认布局')}`;
  }
  function edges(){
    if(!raf&&!closed)raf=requestAnimationFrame(()=>{raf=0;if(!closed)drawLinks(panes,tracks,data,layout.links,selected)});
  }
  function showSide(html=''){
    if(field)field.readOnly=!!draft;
    side.hidden=handle.hidden=!html;
    side.innerHTML=html;
    side.scrollTop=0;
  }
  function close(){
    selected=undefined;draft=undefined;
    showSide();
    tracks.forEach(t=>t.draw());
  }
  function reveal(n:OverviewNode){
    const src=byId.get(n.id);
    if(!src)return;
    const id=src.lane.id;
    if(q||layout.hidden.includes(id)||layout.folded.includes(id)||zoomed&&zoomed!==id){
      if(q){q='';clearSearch()}
      zoomed='';layout.hidden=layout.hidden.filter(x=>x!==id);layout.folded=layout.folded.filter(x=>x!==id);render();
    }
    const t=tracks.find(v=>v.lane.id===id);
    t?.jump(src.lane.nodes.indexOf(n));
    t?.el.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function editable(n:OverviewNode){return !!(base&&n.originalId&&!base.lockedIds.includes(n.originalId)&&!draft&&!busy)}
  function applyEdit(edit:OverviewEdit){
    if(!base||!editor||busy)return;
    try{
      const v=editor.preview([edit],base);
      if(!v.changes.length)throw Error('顺位或前因没有变化。');
      draft=v;choice=undefined;feedback();
      showSide(`<div><b>本局原作 · 更改预览</b>${action('back','取消')}</div>
        <h3>确认修改原作参考？</h3>${v.changes.map(s=>'<p>'+safe(s)+'</p>').join('')}
        <p>只保存到当前聊天，不重写历史消息，当前下一幕保持不变。</p>
        ${action('commit','确认保存更改')}`);
      get('[data-wo=back]').focus({preventScroll:true});
    }catch(e){choice=undefined;feedback((e as Error).message)}
  }
  function choose(c:Choice,n:OverviewNode){
    if(!c.node.originalId||!n.originalId||!editable(c.node))return;
    if(c.op==='cause')applyEdit({kind:'cause',originalId:c.node.originalId,causeId:n.originalId});
    else applyEdit({kind:'move',originalId:c.node.originalId,targetId:n.originalId,position:c.op});
  }
  function open(n:OverviewNode){
    if(draft||busy)return;
    if(choice){
      if(!n.originalId)return feedback('请选一条世界书原作剧情。',true);
      choose(choice,n);return;
    }
    selected=n;
    const lane=byId.get(n.id)!.lane;
    const links=data.edges.flatMap(edge=>{
      const back=edge.to===n.id;
      if(!back&&edge.from!==n.id)return [];
      const dest=byId.get(back?edge.from:edge.to)?.n;
      return dest?[`<button type="button" data-go="${safe(dest.id)}"><b>${desc(edge.kind,back)}</b>
       ${safe(dest.title)}${edge.note?'<small>'+safe(edge.note)+'</small>':''}</button>`]:[];
    });
    const actions=base&&n.originalId?(editable(n)?
      (n.rank?action('before','移到…之前')+action('after','移到…之后'):'')+action('cause','指定前因')+
      (base.rows.find(r=>r.id===n.originalId)?.causeId?action('clear','解除前因'):''):'此幕已锁定，保留当前进度。'):'';
    showSide(`<div><b>${safe(lane.title)}</b>${action('back','收起')}</div>
      <small>${safe(n.caption)}${n.phase?' · '+phaseTitle[n.phase]:n.now?' · 当前':''}</small>
      <h3>${safe(n.title)}</h3>${actions?'<section>'+actions+'</section>':''}
      <p>${safe(n.summary||'暂无更多说明。')}</p>${n.source?'<small>'+safe(n.source)+'</small>':''}
      ${links.length?'<h4>关联事件 · '+links.length+'</h4>'+links.join(''):''}`);
    tracks.forEach(t=>t.draw());
  }
  function drag(n:OverviewNode,x:number,y:number,stop:boolean){
    dragTo?.classList.remove('wo-drop');
    dragTo=Number.isFinite(x)?document.elementFromPoint(x,y)?.closest<HTMLElement>('.wo-one')||null:null;
    if(dragTo&&!el.contains(dragTo))dragTo=null;
    if(!stop){dragTo?.classList.add('wo-drop');return true}
    const t=tracks.find(t=>dragTo&&t.el.contains(dragTo));
    const dest=t&&dragTo?t.getNode(Number(dragTo.dataset.part)):null;
    if(dest?.originalId&&dest.id!==n.id)choose({node:n,op:'before'},dest);
    else if(Number.isFinite(x))feedback('请拖到另一幕上，可先放大轨道。也可点开事件，选择移动到哪一幕。');
    return true;
  }
  function render(){
    observer.disconnect();tracks=[];
    const needle=q.trim().toLowerCase();
    const shown=data.lanes.filter(l=>!layout.hidden.includes(l.id)&&(!zoomed||zoomed===l.id)).map(l=>!needle?l:
      {...l,nodes:l.nodes.filter(n=>[n.title,n.caption,n.summary,n.chapter,n.source].join(' ').toLowerCase().includes(needle))}).filter(l=>l.nodes.length);
    const ids=new Set(shown.flatMap(l=>l.nodes.map(n=>n.id)));
    if(!draft&&selected&&!ids.has(selected.id))close();
    const links=data.edges.filter(e=>ids.has(e.from)&&ids.has(e.to));
    const totals=get('.wo-totals');
    totals.textContent=(needle?'匹配 ':'')+ids.size+' 项 · '+links.length+' 条关联'+(layout.hidden.some(k=>data.lanes.some(l=>l.id===k))?' · 已筛选':'');
    totals.title='按剧情或发生顺序独立排列，位置不表示时间相同';
    const jumps=get('.wo-shortcuts');
    jumps.hidden=shown.length<2;
    jumps.innerHTML=shown.map((l,i)=>action('jump',labelOf(l)+' '+l.nodes.length,'data-jump="'+i+'" title="跳到'+safe(labelOf(l))+'"')).join('');
    const groups=(['pack','current'] as const).map(s=>shown.filter(l=>l.side===s)).filter(g=>g.length);
    panes.classList.toggle('wo-double',groups.length===2);
    el.classList.toggle('wo-dense',layout.dense);
    el.classList.toggle('wo-editing',!!base);
    panes.innerHTML=groups.map(g=>`<div class="wo-scroll" data-side="${g[0].side}">
      ${g.map(l=>`<section class="wo-lane" data-track-id="${safe(l.id)}" data-fold="${layout.folded.includes(l.id)}">
        <header>${action('fold',labelOf(l),'aria-expanded="'+!layout.folded.includes(l.id)+'"')}
        <button type="button" class="wo-range" data-line="range" title="恢复这条轨道的全景">${l.nodes.length} 项</button>
        ${l.nodes.some(keySpot)?action('spot',l.id==='order'?'下一幕 '+l.nodes.find(keySpot)?.rank:'当前'):''}
        <span></span>${action('solo',zoomed?'所有轨道':'单看')}
        <button type="button" data-line="out" aria-label="缩小本轨">−</button><button type="button" data-line="in" aria-label="放大本轨">＋</button>
        </header>
        <div class="wo-space"><div class="wo-path"></div>
        <button type="button" class="wo-rail" aria-label="轨道全景"><i></i></button></div>
      </section>`).join('')}</div>`).join('<div class="wo-grip"></div>')+
      '<svg class="wo-links" aria-hidden="true"></svg>';
    if(!groups.length){
      panes.innerHTML='<div class="cg-empty">'+(needle?'没有匹配的剧情。':data.lanes.length?'所选轨道已隐藏。':'这里暂时没有可展示的事件。')+
        (data.lanes.length?action('reset','查看全部'):'')+'</div>';return;
    }
    const split=el.querySelector<HTMLElement>('.wo-grip');
    if(split)bindWorldlineSplit(split,{id:'overview',label:'调整原作和本局的高度',axis:'y',property:'--wo-upper',min:132,minOther:132});
    panes.querySelectorAll<HTMLElement>('.wo-scroll').forEach(s=>{s.onscroll=edges;observer.observe(s)});
    panes.querySelectorAll<HTMLElement>('.wo-lane').forEach((row,i)=>{
      const v=timelineLane(row,shown[i],{active:()=>selected?.id,open,edges,drag,editable:n=>!!n.rank&&editable(n)&&!choice});
      tracks.push(v);observer.observe(row);v.draw();
    });
    edges();
  }

  function search(term:string){
    if(draft)return;
    q=term;zoomed='';close();render();
  }
  function now(){
    if(draft)return;
    q='';clearSearch();zoomed='';close();
    const targets=data.lanes.filter(l=>l.nodes.some(keySpot)).map(l=>l.id);
    layout.hidden=layout.hidden.filter(x=>!targets.includes(x));layout.folded=layout.folded.filter(x=>!targets.includes(x));
    render();
    const seen=new Set<string>();
    for(const t of tracks){
      const idx=t.lane.nodes.findIndex(keySpot);
      if(idx<0)continue;
      t.jump(idx);
      if(!seen.has(t.lane.side))t.el.scrollIntoView({block:'nearest'});
      seen.add(t.lane.side);
    }
  }
  function escape(){
    if(busy)return true;
    if(!options.hidden){menu(false);return true}
    if(!side.hidden){close();return true}
    if(choice){choice=undefined;feedback();return true}
    if(base){base=undefined;feedback();render();get('[data-wo=edit]').setAttribute('aria-pressed','false');return true}
    if(panel.classList.contains('wo-focus')){focusView();return true}
    return false;
  }
  function focusView(){
    const on=panel.classList.toggle('wo-focus');
    get('[data-wo=focus]').textContent=on?'退出':'专注';
  }
  options.onchange=e=>{
    const input=e.target as HTMLInputElement;
    if(input.dataset.pref==='links'||input.dataset.pref==='dense')layout[input.dataset.pref]=input.checked;
    else if(input.dataset.woTrack){
      const id=data.lanes[Number(input.dataset.woTrack)].id;
      layout.hidden=layout.hidden.filter(k=>k!==id);
      if(!input.checked)layout.hidden.push(id);
      zoomed='';
    }
    persist();render();
  };
  el.onclick=async e=>{
    const target=e.target as Element;
    const b=target.closest<HTMLButtonElement>('button');
    const cmd=b?.dataset.wo;
    if(!options.contains(target)&&cmd!=='layout')menu(false);
    if(!b||busy)return;
    if(b.dataset.go){
      const n=byId.get(b.dataset.go)?.n;
      if(n){reveal(n);open(n)}return;
    }
    const v=tracks.find(t=>t.el.contains(b));
    if(cmd==='back'){close();feedback();return}
    if(cmd==='commit'&&draft&&editor){
      busy=true;b.disabled=true;
      try{
        await editor.save(draft);
        if(!closed){refresh();const status=panel.querySelector<HTMLElement>('.wo-feedback');if(status){status.hidden=false;status.textContent='已保存到本局。剧情进度未变。'}}
      }catch(err){if(!closed){close();feedback((err as Error).message)}}
      finally{busy=false}
      return;
    }
    if(cmd==='focus'){focusView();return}
    if(draft)return;
    switch(cmd){
      case 'layout':menu(!!options.hidden);break;
      case 'jump':{
        const t=tracks[Number(b.dataset.jump)];
        if(!t)break;
        if(t.el.dataset.fold==='true')t.el.querySelector<HTMLButtonElement>('[data-wo=fold]')?.click();
        t.el.scrollIntoView({block:'start',inline:'nearest'});
        t.el.querySelector<HTMLElement>('.wo-range')?.focus({preventScroll:true});
        break;
      }
      case 'menu-close':menu(false);break;
      case 'in':case 'out':tracks.forEach(t=>t.zoom(cmd==='in'?.25:4));break;
      case 'reset':case 'all':
        if(cmd==='reset'){
          layout=fresh();persist();resetWorldlineSplits(panel);menu(false);
        }
        q='';clearSearch();zoomed='';close();render();break;
      case 'spot':if(v){const n=v.lane.nodes.find(keySpot);if(n){reveal(n);open(n)}}break;
      case 'solo':if(v){zoomed=zoomed?'':v.lane.id;layout.folded=layout.folded.filter(x=>x!==v.lane.id);render()}break;
      case 'fold':if(v){
        const id=v.lane.id,on=layout.folded.includes(id);
        layout.folded=on?layout.folded.filter(k=>k!==id):[...layout.folded,id];
        v.el.dataset.fold=String(!on);b.setAttribute('aria-expanded',String(on));persist();edges();
      }break;
      case 'edit':
        if(!editor)break;
        try{
          base=base?undefined:editor.preview([]);choice=undefined;
          b.setAttribute('aria-pressed',String(!!base));el.classList.toggle('wo-editing',!!base);
          feedback(base?'放大到单幕后拖到目标幕之前，或点开事件调整前因。预览确认后才会写入。':'');
          if(selected)open(selected);
        }catch(err){feedback((err as Error).message)}
        break;
      case 'before':case 'after':case 'cause':
        if(selected&&editable(selected)){
          choice={node:selected,op:cmd};close();
          feedback('「'+choice.node.title+'」 · '+(cmd==='cause'?'点选它的前因':'点选目标幕，移到它'+(cmd==='before'?'之前':'之后')),true);
        }break;
      case 'clear':if(selected?.originalId)applyEdit({kind:'cause',originalId:selected.originalId,causeId:null});break;
      case 'cancel':choice=undefined;feedback();break;
    }
  };
  render();
  return {search,now,escape,dispose(){
    if(field)field.readOnly=false;
    closed=true;observer.disconnect();screen.disconnect();cancelAnimationFrame(raf);
    panel.classList.remove('wo-focus');el.remove();
  }};
}

export function aggregateOverviewLinks<S extends {x:number;y:number;line:number}>(
  edges:readonly {from:string;to:string;kind:string}[],
  where:ReadonlyMap<string,S>,
  selectedId?:string,
){
  const groups=new Map<string,{a:S;b:S;active:boolean;count:number;enacted:boolean}>();
  for(const edge of edges){
    const a=where.get(edge.from),b=where.get(edge.to);
    if(!a||!b||a===b)continue;
    const id=[a.line,a.x,b.line,b.x].join('/');
    const active=!!selectedId&&(edge.from===selectedId||edge.to===selectedId);
    const pair=groups.get(id);
    if(pair){pair.count++;pair.active||=active;pair.enacted||=edge.kind==='enacted'}
    else groups.set(id,{a,b,count:1,active,enacted:edge.kind==='enacted'});
  }
  return groups;
}

/** Aggregate links at the current scale. Hidden or off-screen endpoints never
 * acquire a substitute. Full links stay navigable in each event's detail. */
function drawLinks(panes:HTMLElement,tracks:LaneViewer[],data:OverviewData,show:boolean,selected?:OverviewNode){
  const svg=panes.querySelector<SVGElement>('.wo-links');
  if(!svg)return;
  if(!show){svg.replaceChildren();return}
  type Spot={x:number;y:number;line:number};
  const where=new Map<string,Spot>(),bounds=panes.getBoundingClientRect();
  for(const [line,t] of tracks.entries()){
    if(t.el.dataset.fold==='true')continue;
    const path=t.el.querySelector<HTMLElement>('.wo-path')!.getBoundingClientRect();
    const port=t.el.parentElement!.getBoundingClientRect();
    const y=path.top+path.height/2;
    if(y<port.top||y>port.bottom)continue;
    for(const s of t.segments()){
      const p={x:path.left-bounds.left+s.x,y:y-bounds.top,line};
      for(const id of s.ids)where.set(id,p);
    }
  }
  const groups=aggregateOverviewLinks(data.edges,where,selected?.id);
  let html='<defs><marker id="wo-arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0 0 6 3 0 6Z" fill="context-stroke"/></marker></defs>';
  for(const {a,b,active,count,enacted} of groups.values()){
    const height=Math.min(60,Math.abs(a.x-b.x)*.1+20);
    const dir=Math.sign(b.y-a.y)||-1;
    const path=a.line===b.line?
      `M${a.x} ${a.y-5} Q${(a.x+b.x)/2} ${a.y-height*1.6} ${b.x} ${b.y-7}`:
      `M${a.x} ${a.y+dir*6} C${a.x} ${(a.y+b.y)/2} ${b.x} ${(a.y+b.y)/2} ${b.x} ${b.y-dir*7}`;
    html+=`<path d="${path}" marker-end="url(#wo-arrow)" stroke-width="${active?2.6:Math.min(2,1+Math.log(count)*.25)}" opacity="${active?.98:selected?.06:a.line===b.line?.48:.2}" stroke="${enacted?'#7ae7c7':active?'#ffce85':'#9f9bda'}" fill="none"/>`;
  }
  svg.innerHTML=html;
}
