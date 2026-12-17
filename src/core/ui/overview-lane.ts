import type { OverviewLane, OverviewNode } from './overview-model';
import { boundedSpan, groupSpans, spanSize, zoomSpan, type Span } from './overview-window';
export const safe=(s:unknown)=>String(s??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]!));
const within=(s:Span,index:number)=>index>=s.lo&&index<s.hi;
export const keySpot=(n:OverviewNode)=>n.phase==='next'||n.now;
export type Segment = {node:OverviewNode; x:number; index:number; ids:string[]};
export interface LaneActions {
  active:()=>string|undefined;
  open:(node:OverviewNode)=>void;
  edges:()=>void;
  drag:(node:OverviewNode,dx:number,dy:number,stop:boolean)=>boolean;
  editable:(node:OverviewNode)=>boolean;
}
const labels={next:'下一幕',done:'已推进',before:'起点前',pending:'待推进'};

// Only reuse printed dates. Ranks and inferred dates are never calendar ticks.
function groupDates(first:OverviewNode,last:OverviewNode){
  const stamp=/^(\d+)-(\d+)-(\d+)(?:\s+(\d+:\d+))?/;
  const a=first.caption.match(stamp),b=last.caption.match(stamp);
  if(!a||!b)return '';
  const day=(m:RegExpMatchArray)=>(a[1]===b[1]?'':m[1]+'/')+Number(m[2])+'/'+Number(m[3]);
  if(day(a)!==day(b))return day(a)+' → '+day(b);
  return day(a)+(a[4]?' '+a[4]+(b[4]&&b[4]!==a[4]?'–'+b[4]:''):'');
}
/** Only render groups intersecting the viewport. The narrow rail always
 * represents every match in the lane, even while zoomed in. */
export function timelineLane(el:HTMLElement,lane:OverviewLane,actions:LaneActions){
  const ns=lane.nodes, count=ns.length, here=ns.findIndex(keySpot);
  let view:Span={lo:0,hi:count}, ranges:Span[]=[], slots=2, active=-1;
  let holdClick=false,stagger=false;
  const area=el.querySelector<HTMLElement>('.wo-space')!;
  const strip=el.querySelector<HTMLElement>('.wo-path')!;
  const rail=el.querySelector<HTMLButtonElement>('.wo-rail')!;
  const pos=el.querySelector<HTMLElement>('.wo-range')!;
  const points=new Map<number,PointerEvent>();
  const mid=(s:Span)=>Math.floor((s.lo+s.hi-1)/2);
  const center=()=>within(view,active)?active:within(view,here)?here:mid(view);
  const step=()=>100/(ranges.length+(stagger?.8:0));
  const pin=(i:number)=>(i+(stagger?.9:.5))*step();
  const attr=(cmd:string)=>el.querySelector<HTMLButtonElement>('[data-line="'+cmd+'"]')!;
  function draw(){
    const width=area.clientWidth;
    if(!width||!count)return;
    stagger=strip.clientHeight>=184;
    const singleScale=spanSize(view)<=slots&&spanSize(view)<count;
    active=ns.findIndex(n=>n.id===actions.active());
    slots=Math.max(2,Math.floor(width/(stagger?(width<470?100:124):width<470?139:177)));
    area.classList.toggle('wo-stagger',stagger);
    if(singleScale&&spanSize(view)!==slots){
      // Keep individual scenes and the selected pin visible as details open.
      view=boundedSpan(count,center()-Math.floor(slots/2),slots);
    }else if(spanSize(view)<slots)view=boundedSpan(count,mid(view)-Math.floor(slots/2),slots);
    ranges=groupSpans(ns,view,slots);
    const summary=spanSize(view)===count?'全部 '+count+' 项':(view.lo+1)+'–'+view.hi+' / '+count;
    pos.textContent=summary;
    rail.setAttribute('aria-label',lane.title+'，'+summary+'，点击定位或左右键移动');
    rail.style.setProperty('--lo',100*view.lo/count+'%');
    rail.style.setProperty('--span',100*spanSize(view)/count+'%');
    if(here>=0)rail.style.setProperty('--here',(here+.5)*100/count+'%');
    attr('out').disabled=spanSize(view)===count;
    attr('in').disabled=spanSize(view)<=slots;
    strip.innerHTML=ranges.map((r,i)=>{
      const single=spanSize(r)===1;
      const anchor=within(r,active)?active:within(r,here)?here:r.lo;
      const first=ns[r.lo],last=ns[r.hi-1],n=ns[anchor];
      const chapter=first.chapter&&first.chapter===last.chapter?first.chapter:'';
      const rank=first.rank&&last.rank&&last.rank-first.rank+1===spanSize(r);
      const selected=within(r,active), pinned=within(r,here);
      const dates=lane.side==='current'||lane.id==='fixed'?groupDates(first,last):'';
      const caption=single?(n.rank?'第 '+n.rank+' 幕':n.caption):
        (rank?'第 '+first.rank+'–'+last.rank+' 幕':dates||(r.lo+1)+'–'+r.hi+' · '+spanSize(r)+' 项');
      const state=n.phase?labels[n.phase]:n.now?'现在':'';
      const title=!single&&!pinned&&!selected&&chapter&&chapter!==lane.title&&!/ · #|^\d+-\d+-\d+/.test(chapter)?chapter:n.title;
      const detail=single?n.summary:(title===first.title?'到 '+last.title:first.title+' → '+last.title);
      const label=[caption,!single&&dates?spanSize(r)+' 项':'',state,title,detail].filter(Boolean).join(' · ');
      return `<button type="button" data-part="${i}" class="wo-beat ${single?'wo-one':'wo-bundle'} ${pinned?'wo-current':''}"
        style="--place:${pin(i)}%;--step:${step()}%" aria-pressed="${selected}"
        aria-label="${safe(label.slice(0,210))}" title="${safe(label.slice(0,260))}">
        <i aria-hidden="true"></i><span class="wo-text">
        <small>${safe(caption)}${(single||pinned)&&state?' · '+state:''}</small>
        <b>${safe(title||'未命名事件')}</b><em>${safe(detail.slice(0,150))}</em></span>
        ${single?'':'<span class="wo-more" aria-hidden="true">＋</span>'}</button>`;
    }).join('');
    actions.edges();
  }
  function range(span:Span){
    view=boundedSpan(count,span.lo,spanSize(span));draw();
  }
  function jump(i:number){
    if(i<0||i>=count)return;
    range(boundedSpan(count,i-Math.floor(slots/2),slots));
  }
  function pan(delta:number){
    range(boundedSpan(count,view.lo+delta,spanSize(view)));
  }
  function zoom(scale:number,pivot?:number){
    const k=pivot??(center()+.5-view.lo)/spanSize(view);
    range(zoomSpan(count,view,slots,scale,k));
  }
  function pick(i:number){
    const s=ranges[i];
    if(!s)return;
    if(spanSize(s)>1){range(s);return;}
    actions.open(ns[s.lo]);
  }
  function navigate(e:KeyboardEvent){
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    e.preventDefault();
    if(e.key==='Home'||e.key==='End')jump(e.key==='Home'?0:count-1);
    else pan((e.key==='ArrowRight'?1:-1)*Math.max(1,Math.round(spanSize(view)/3)));
    if(!rail.contains(e.target as Node))strip.querySelector('button')?.focus({preventScroll:true});
  }
  attr('in').onclick=()=>zoom(.25);
  attr('out').onclick=()=>zoom(4);
  pos.onclick=()=>range({lo:0,hi:count});
  strip.onkeydown=navigate;
  rail.onkeydown=navigate;
  strip.onclick=e=>{
    if(holdClick&&e.detail!==0)return;
    const btn=(e.target as Element).closest<HTMLElement>('[data-part]');
    if(btn)pick(Number(btn.dataset.part));
  };
  const seek=(x:number)=>{
    const rect=rail.getBoundingClientRect();
    const idx=Math.min(count-1,Math.max(0,Math.floor((x-rect.left)/rect.width*count)));
    const w=spanSize(view)===count?slots:spanSize(view);
    range(boundedSpan(count,idx-Math.floor(w/2),w));
  };
  const capture=(target:Element,id:number)=>{try{target.setPointerCapture(id);}catch{/* pointer ended */}};
  rail.onpointerdown=e=>{if(e.button===0){capture(rail,e.pointerId);seek(e.clientX)}};
  rail.onpointermove=e=>{if(rail.hasPointerCapture(e.pointerId))seek(e.clientX)};
  rail.onclick=e=>{if(!e.detail)jump(center())};
  area.addEventListener('wheel',e=>{
    if(e.ctrlKey||e.metaKey){
      e.preventDefault();
      zoom(e.deltaY>0?1.6:.625,(e.clientX-area.getBoundingClientRect().left)/area.clientWidth);
    }else if(e.shiftKey||Math.abs(e.deltaX)>Math.abs(e.deltaY)){
      e.preventDefault();pan(Math.sign(e.deltaX||e.deltaY)*Math.max(1,Math.round(spanSize(view)/6)));
    }
  },{passive:false});
  let origin:PointerEvent|undefined,base=view,distance=0,scroll=0,dragNode:OverviewNode|undefined;
  const section=el.closest<HTMLElement>('.wo-scroll')!;
  const pinch=()=>{const [a,b]=points.values();return Math.max(10,Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY))};
  strip.onpointerdown=e=>{
    if(e.button!==0||points.size>=2)return;
    points.set(e.pointerId,e);
    base=view;
    if(points.size===2){
      if(dragNode)actions.drag(dragNode,NaN,NaN,true);
      holdClick=true;dragNode=undefined;distance=pinch();
      for(const id of points.keys())capture(strip,id);
      return;
    }
    holdClick=false;origin=e;scroll=section.scrollTop;
    const target=(e.target as Element).closest<HTMLElement>('.wo-one');
    const node=target&&ns[ranges[Number(target.dataset.part)].lo];
    dragNode=node&&actions.editable(node)?node:undefined;
  };
  strip.onpointermove=e=>{
    if(!points.has(e.pointerId)||!origin)return;
    points.set(e.pointerId,e);
    if(points.size===2){
      const [a,b]=points.values();
      range(zoomSpan(count,base,slots,distance/pinch(),((a.clientX+b.clientX)/2-area.getBoundingClientRect().left)/area.clientWidth));
      return;
    }
    const x=e.clientX-origin.clientX,y=e.clientY-origin.clientY;
    if(!holdClick&&Math.hypot(x,y)<6)return;
    holdClick=true;
    if(!strip.hasPointerCapture(e.pointerId))capture(strip,e.pointerId);
    if(dragNode){actions.drag(dragNode,e.clientX,e.clientY,false);return;}
    section.scrollTop=scroll-y;
    const lo=base.lo-Math.round(x/area.clientWidth*spanSize(base));
    const next=boundedSpan(count,lo,spanSize(base));
    if(next.lo!==view.lo)range(next);
  };
  const release=(e:PointerEvent)=>{
    if(!points.delete(e.pointerId))return;
    if(dragNode&&holdClick)actions.drag(dragNode,e.type==='pointerup'?e.clientX:NaN,e.clientY,true);
    origin=undefined;dragNode=undefined;
  };
  strip.onpointerup=strip.onpointercancel=release;
  strip.onlostpointercapture=e=>{if(e.target===strip)release(e)};
  strip.onpointerleave=e=>{if(!strip.hasPointerCapture(e.pointerId))release(e)};
  return {lane,el,draw,jump,zoom,fit:()=>range({lo:0,hi:count}),
    getNode:(i:number)=>ranges[i]&&ns[ranges[i].lo],
    segments():Segment[]{
      if(!strip.clientWidth)return [];
      return ranges.map((r,i)=>({index:i,node:ns[r.lo],x:pin(i)*strip.clientWidth/100,
        ids:ns.slice(r.lo,r.hi).map(n=>n.id)}));
    }};
}

