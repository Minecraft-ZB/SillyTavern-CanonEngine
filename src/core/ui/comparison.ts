import type { GNode, GraphData, GraphLayout, GraphView, graphContent } from './graph';
import { bindWorldlineSplit } from './worldline-split';
import { getLang } from './i18n';

/** The pack and the ledger may share IDs. Project into two private namespaces
 * for the viewer only. An elapsed deadline is not proof of an occurrence. */
export function comparisonData(pack: GraphData, current: GraphData, query: string): GraphData[] {
  const tracks = [pack,current].map((g,side) => {
    const key = (id:string) => (side ? 'play:' : 'pack:') + id;
    const nodes: GNode[] = [];
    for (const n of g.nodes) {
      if (side && n.masked) continue;
      const settled = side && n.lane !== 'RUNTIME';
      if (settled && n.status !== 'occurred' && n.status !== 'diverged') continue;
      // Don't copy a planned outcome, a future requirement, or a pack cause to the play track.
      const row: GNode = settled ? {
        id:key(n.id), lane:'RUNTIME', status:n.status, title:n.title, summary:n.account || '',
        refs:n.refs, tick:n.tick, tickHi:n.tickHi, when:n.when, short:n.short, ...n.actual,
      } : { ...n, id:key(n.id) };
      nodes.push(row);
    }
    const ids = new Set(nodes.map(n=>n.id));
    const edges = g.edges.filter(e=>(!side || e.kind==='cause') && ids.has(key(e.from)) && ids.has(key(e.to)))
      .map(e=>({...e,from:key(e.from),to:key(e.to)}));
    return {...g,nodes,edges,nowTick:current.nowTick};
  });
  return filterComparison(tracks,query);
}

/** Search either side of a pair without changing the source for subsequent searches.
 * Expand direct hits only. A shared occurrence need not bring in unrelated scenes. */
export function filterComparison(tracks:GraphData[],query:string):GraphData[] {
  const q=query.trim().toLowerCase();
  if(!q)return tracks;
  const ids=new Set<string>();
  const rank=/^第\s*(\d+)\s*幕$/.exec(q);
  for(const g of tracks)for(const n of g.nodes){
    const p=n.projection;
    const fields=[n.title,n.summary,n.when,...(n.refs || []).map(r=>r.name)];
    if(p)fields.push(p.rank?'第'+p.rank+'幕':'补充',p.label,p.reason,p.impact||'',...(n.detail||[]));
    // A multi-scene explanation may mention another rank. A rank lookup
    // targets the scene itself, not every explanation that names it.
    const match=rank&&p ? p.rank===Number(rank[1]) : fields.join(' ').toLowerCase().includes(q);
    if(!match)continue;
    ids.add(n.id);
    for(const peer of n.paired||[])ids.add(peer);
  }
  return tracks.map(g=>({...g,
    nodes:g.nodes.filter(n=>ids.has(n.id)).map(n=>n.paired?{...n,paired:n.paired.filter(id=>ids.has(id))}:n),
    edges:g.edges.filter(e=>ids.has(e.from)&&ids.has(e.to)),
  }));
}

interface CompareActions {
  searching:boolean;
  selected():string|null;
  highlight(id:string):void;
  drag(value:boolean):void;
  select(id:string):void;
}

/** Two independent vertical viewports share one horizontal origin, zoom and
 * ruler. Keep only a buffered window of each SVG in the DOM. */
export function mountComparison(canvas:HTMLElement, tracks:GraphLayout[], draw:typeof graphContent, actions:CompareActions) {
  const mapped=tracks[0].L.placed.filter(n=>n.projection);
  const ordered=tracks[0].g.order||mapped.length>0;
  const originalCount=()=>{
    const fixed=tracks[0].g.nodes.filter(n=>!n.projection&&Number.isFinite(n.tick)).length;
    const unknown=tracks[0].g.nodes.length-mapped.length-fixed;
    const scenes=new Set(mapped.filter(n=>n.projection!.rank).map(n=>n.projection!.originalId)).size;
    const extras=new Set(mapped.filter(n=>!n.projection!.rank).map(n=>n.projection!.originalId)).size;
    const count=scenes+'幕'+(extras?'＋补充'+extras+'条':'')+' · '+mapped.length+'处';
    return '<span>固定日期 '+fixed+' 件'+(unknown?' · 待定 '+unknown+' 件':'')+'</span>'+
      (mapped.length?'<button type="button" class="cg-pair-jump" title="定位最近的对应，再点查看下一处。同一幕可对应多条本局经历。">借本局时间 '+count+' ›</button>':
        '<span>借本局时间 0 处</span>');
  };
  const rail = (i:number) => {
    const title = i ? '本局经历' : ordered?'原作':'原作参考';
    const count = tracks[i].g.nodes.length;
    const empty = actions.searching ? '没有匹配的事件' : i ? '本局暂无已发生的事件' : ordered?'暂无固定日期或明确对应。其余剧情见总览。':'尚未加载原作事件，请在世界解析中心加入原作时间线。';
    return `<section class="cg-track" data-track="${i?'play':'pack'}">
      <div class="cg-track-title"><b>${title}</b>${!i&&ordered?originalCount():'<span>'+count+' 件</span>'}</div>
      <div class="cg-track-space">
        <svg class="cg-svg" xmlns="http://www.w3.org/2000/svg" aria-label="${title}" tabindex="0"></svg>
        ${count ? '<button type="button" class="cg-nearest" hidden>定位最近事件</button>' : '<div class="cg-no-events">'+empty+'</div>'}
      </div></section>`;
  };
  canvas.innerHTML = `<div class="cg-split">${rail(0)}<div class="cg-ruler"></div>${rail(1)}</div>`;
  const ruler=canvas.querySelector<HTMLElement>('.cg-ruler')!;
  bindWorldlineSplit(ruler, { id:'tracks', label:getLang()==='en'?'Original and play track heights':'原作与本局高度',
    axis:'y', property:'--wl-track-height', min:80, minOther:80 });
  const rows=tracks.map((track,i)=>{
    const space=canvas.querySelectorAll<HTMLElement>('.cg-track-space')[i];
    return {track, svg:space.querySelector<SVGSVGElement>('svg')!, jump:space.querySelector<HTMLButtonElement>('button'),
      top:0, drawn:null as GraphView|null};
  });
  const width=Math.max(...tracks.map(t=>t.L.width));
  const axis=tracks[0].L;
  const selectedPoint=(id:string)=>tracks[0].pos.get(id) || tracks[1].pos.get(id);
  let pinned:string|undefined,centered=false;
  const lightPair=(id?:string)=>{
    const target=id&&selectedPoint(id);
    const ids=new Set(target&&target.paired?.length?[target.id,...target.paired]:[]);
    for(const el of canvas.querySelectorAll<SVGGElement>('.cg-node.cg-paired')){
      el.classList.toggle('cg-pair-lit',ids.has(el.dataset.id!));
    }
  };
  let cw=Math.max(1,canvas.clientWidth), x=0, k=1;
  const nearest=(track:GraphLayout, at:number) => {
    let best:GraphLayout['L']['placed'][number]|undefined, distance=Infinity;
    for (const p of track.L.placed) {
      const d=Math.max(p.x-at, at-p.x-p.w, 0);
      if (d < distance) { best=p; distance=d; }
    }
    return best;
  };
  const clamp=(v:number,max:number)=>Math.max(0,Math.min(v,max));
  const drawRuler=()=>{
    // Tick text is generated from numeric calendar values; it never comes from a model.
    let end=-Infinity;
    const now=axis.nowX===null ? -Infinity : (axis.nowX-x)/k;
    const labels:string[]=[];
    if(axis.axisStart && (axis.axisStart-x)/k>0 && (axis.axisStart-x)/k<cw+axis.axisStart){
      const left=Math.max(0,(92-x)/k);
      labels.push(`<span style="left:${left}px">日期待定</span>`);
      end=left+68;
    }
    for(const tick of axis.ticks){
      const left=(tick.x-x)/k;
      if(left>cw)break;
      if(left<0 || left<end)continue;
      const full=tick.major || end===-Infinity;
      const label=full ? tick.label : tick.label.split(' ')[1];
      const right=left+label.length*7.5+12;
      if(right>cw)continue;
      if(now>=0 && left<now+46 && right>now)continue;
      labels.push(`<span style="left:${left}px" class="${full?'cg-date-tick':''}">${label}</span>`);
      end=right;
    }
    if(now>=0 && now<cw)labels.push(`<b style="left:${now}px">现在</b>`);
    ruler.innerHTML=labels.join('');
  };
  const apply=()=>{
    const w=cw*k;
    x=width<w ? (width-w)/2 : clamp(x,width-w);
    drawRuler();
    let redrawn=false;
    for(const row of rows){
      const {track,svg,drawn}=row, h=svg.clientHeight*k;
      row.top=clamp(row.top,track.L.height-h);
      const y=row.top;
      svg.setAttribute('viewBox',`${x} ${y} ${w} ${h}`);
      const detail=k<=2.5;
      if(!drawn || drawn.detail!==detail || x<drawn.x0 || x+w>drawn.x1 || y<drawn.y0 || y+h>drawn.y1 || drawn.x1-drawn.x0>5*w){
        row.drawn={x0:x-w,x1:x+2*w,y0:y-h,y1:y+2*h,detail};
        svg.innerHTML=draw(track,row.drawn,true);
        redrawn=true;
      }
      if(row.jump)row.jump.hidden=track.L.placed.some(p=>p.x+p.w>=x && p.x<x+w && p.y+46>=y && p.y<y+h);
    }
    const id=actions.selected();
    if(redrawn && id)actions.highlight(id);
    if(redrawn && pinned)lightPair(pinned);
  };
  const center=(id?:string,keepZoom=false)=>{
    const target=id ? selectedPoint(id) : mapped.find(p=>p.x===axis.nowX);
    const at=target?.x ?? axis.nowX ?? 0;
    pinned=target?.paired?.length?id:undefined;
    centered=!!pinned||(!id&&!!target);
    if(!keepZoom||k>2.5)k=1;
    x=at-(target?.paired?.length?Math.min(cw*k*.38,Math.max(14,cw*k-250)):cw*k*.42);
    for(const row of rows){
      const peer=target?.paired?.map(key=>row.track.pos.get(key)).find(Boolean);
      const p=target && row.track.pos.has(target.id) ? target : peer || nearest(row.track,at);
      const h=row.svg.clientHeight*k;
      // Keep the title in view even if a very short track cannot show a full node.
      row.top=p ? p.y-Math.max(0,Math.min(h*.4,(h-46)/2)) : 0;
    }
    apply();
    lightPair(pinned);
  };
  const fit=()=>Math.max(1,width/cw,...rows.map(r=>r.track.L.height/Math.max(1,r.svg.clientHeight)));
  let raf=0;
  const scheduleApply=()=>{
    if(raf)return;
    if(typeof requestAnimationFrame==='function'){
      raf=requestAnimationFrame(()=>{raf=0;if(canvas.isConnected)apply();});
    } else apply();
  };
  const zoom=(factor:number,px=cw/2,track?:GraphLayout,py?:number,defer=false)=>{
    centered=false;
    const next=Math.max(.4,Math.min(fit()*1.2,k*factor));
    x+=px*(k-next);
    for(const row of rows)row.top+=(track===row.track && py!==undefined ? py : row.svg.clientHeight/2)*(k-next);
    k=next;
    if(defer)scheduleApply(); else apply();
  };
  const control=(op:string)=>{
    if(op==='clear-pair'){pinned=undefined;lightPair();}
    else if(op==='fit'){
      centered=false;k=fit(); x=0;
      for(const row of rows)row.top=0;
      apply();
    } else if(op==='selected')center(actions.selected() || undefined,true);
    else if(op==='now')center();
    else zoom(op==='in' ? .75 : 1/.75);
  };
  canvas.querySelector('.cg-pair-jump')?.addEventListener('click',()=>{
    const index=mapped.findIndex(n=>n.id===pinned||n.paired?.includes(pinned||''));
    const next=index<0?mapped.reduce((a,b)=>Math.abs(b.x-x-cw*k/2)<Math.abs(a.x-x-cw*k/2)?b:a):mapped[(index+1)%mapped.length];
    center(next.id);
    if(actions.selected())actions.select(next.id);
  });
  for(const row of rows){
    const {svg,track}=row;
    row.jump?.addEventListener('click',()=>center(nearest(track,x+cw*k/2)?.id));
    svg.addEventListener('pointerover',e=>{
      if(e.pointerType!=='mouse'||e.buttons)return;
      const hit=(e.target as Element).closest<SVGGElement>('.cg-node.cg-paired');
      if(hit)lightPair(hit.dataset.id);
    });
    svg.addEventListener('pointerout',e=>{
      if(e.pointerType==='mouse'&&(e.target as Element).closest('.cg-node.cg-paired'))lightPair(pinned);
    });
    svg.addEventListener('wheel',e=>{
      e.preventDefault();
      if(e.shiftKey || Math.abs(e.deltaX)>Math.abs(e.deltaY)){
        centered=false;x+=(e.deltaX || e.deltaY)*k; scheduleApply();
      } else {
        const rect=svg.getBoundingClientRect();
        zoom(e.deltaY>0?1.15:1/1.15,e.clientX-rect.left,track,e.clientY-rect.top,true);
      }
    },{passive:false});
    svg.addEventListener('keydown',e=>{
      if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','-','Home'].includes(e.key))return;
      e.preventDefault();
      if(e.key==='Home')return center();
      if(e.key==='+' || e.key==='-')return control(e.key==='+'?'in':'out');
      centered=false;
      x+=(e.key==='ArrowRight'?1:e.key==='ArrowLeft'?-1:0)*100*k;
      row.top+=(e.key==='ArrowDown'?1:e.key==='ArrowUp'?-1:0)*56*k;
      apply();
    });
    const points=new Map<number,PointerEvent>();
    const distance=()=>{
      const [a,b]=points.values();
      return b ? Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY) : 0;
    };
    let dragged=false;
    const capture=(id:number)=>{try{svg.setPointerCapture(id);}catch{/* pointer ended */}};
    svg.addEventListener('pointerdown',e=>{
      if(e.button!==0 || points.size>=2)return;
      points.set(e.pointerId,e);
      dragged=points.size>1;
      actions.drag(dragged);
      if(dragged)for(const id of points.keys())capture(id);
    });
    svg.addEventListener('pointermove',e=>{
      const prev=points.get(e.pointerId);
      if(!prev)return;
      const dx=e.clientX-prev.clientX,dy=e.clientY-prev.clientY;
      if(!dragged && Math.hypot(dx,dy)<5)return;
      dragged=true; centered=false; actions.drag(true);
      if(!svg.hasPointerCapture(e.pointerId))capture(e.pointerId);
      svg.classList.add('cg-grab');
      const dist=distance();
      points.set(e.pointerId,e);
      x-=dx*k/points.size; row.top-=dy*k/points.size;
      if(dist>0 && distance()>0){
        const [a,b]=points.values(),rect=svg.getBoundingClientRect();
        zoom(dist/distance(),(a.clientX+b.clientX)/2-rect.left,track,(a.clientY+b.clientY)/2-rect.top,true);
      } else scheduleApply();
    });
    const release=(e:PointerEvent)=>{
      points.delete(e.pointerId);
      if(!points.size)svg.classList.remove('cg-grab');
    };
    svg.addEventListener('pointerup',release);
    svg.addEventListener('pointercancel',release);
    svg.addEventListener('lostpointercapture',release);
    svg.addEventListener('pointerleave',e=>{if(!svg.hasPointerCapture(e.pointerId))release(e);});
    svg.addEventListener('click',e=>{
      if(dragged || !(e.target as Element).closest('.cg-far'))return;
      const rect=svg.getBoundingClientRect();
      const px=x+(e.clientX-rect.left)*k, py=row.top+(e.clientY-rect.top)*k;
      const hit=track.L.placed.find(n=>px>=n.x-3*k && px<=n.x+n.w+3*k && py>=n.y && py<=n.y+46);
      if(hit){center(hit.id);actions.select(hit.id);}
    });
  }
  const resize=new ResizeObserver(()=>{
    if(!canvas.clientWidth || !rows[0].svg.clientHeight)return;
    const next=canvas.clientWidth;
    x+=(cw-next)*k/2; cw=next;
    // Mobile detail replaces the chart and changes the available track heights.
    // Keep the selected pair readable when going back. Respect manual pan/zoom.
    if(centered)return center(pinned,true);
    apply();
  });
  // When a remembered top size hits its limit, only the bottom pane may change.
  for (const row of rows) resize.observe(row.svg);
  const first=mapped[0]||tracks.map(t=>t.L.placed[0]).filter(Boolean).sort((a,b)=>a.x-b.x)[0];
  center(actions.searching || axis.nowX===null ? first?.id : undefined);
  return {resize,control};
}
