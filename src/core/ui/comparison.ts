import type { GNode, GraphData, GraphLayout, GraphView, graphContent } from './graph';
import type { ExpandBand } from './comparison-balance';
import { bindWorldlineSplit } from './worldline-split';
import { getLang, t } from './i18n';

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

export interface OrderFlowMeta {
  totalScenes:number;
  nextRank:number;
  causalEdges:number;
  verifiedPairs:number;
  guessPairs:number;
}

export interface SparseGuideMeta {
  totalScenes:number;
  fixedCount:number;
  guessCount:number;
  includeGuesses:boolean;
  canOrderFlow:boolean;
}

export interface CompareActions {
  searching:boolean;
  selected():string|null;
  highlight(id:string):void;
  drag(value:boolean):void;
  select(id:string):void;
  mode?:'calendar'|'order-flow';
  orderMeta?:OrderFlowMeta;
  sparseGuide?:SparseGuideMeta;
  onAction?:(op:'order-flow'|'toggle-guess'|'overview')=>void;
  expandBand?:ExpandBand|null;
  focusId?:string|null;
  onCollapseExpand?:()=>void;
  onBlankClick?:()=>void;
}

const escAttr=(s:string)=>typeof CSS!=='undefined'&&typeof CSS.escape==='function'?CSS.escape(s):s.replace(/["\\]/g,'\\$&');
const escHtml=(s:unknown)=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));

/** Two vertical viewports: in calendar mode they share one horizontal origin,
 * zoom and ruler; in order-flow mode each track owns its own horizontal axis
 * and zoom while clicking paired cards centers both sides smoothly. */
export function mountComparison(canvas:HTMLElement, tracks:GraphLayout[], draw:typeof graphContent, actions:CompareActions) {
  const isOrderFlow=actions.mode==='order-flow';
  const mapped=isOrderFlow
    ? tracks[0].L.placed.filter(n=>n.paired?.length)
    : tracks[0].L.placed.filter(n=>n.projection);
  const ordered=isOrderFlow||tracks[0].g.order||mapped.length>0;
  const sg=!isOrderFlow&&!actions.searching?actions.sparseGuide:undefined;
  const orderMeta:OrderFlowMeta=actions.orderMeta||{
    totalScenes:tracks[0].g.nodes.length,
    nextRank:tracks[0].L.placed.find(n=>n.orderPhase==='next')?.orderRank||1,
    causalEdges:tracks[0].g.edges.length,
    verifiedPairs:tracks[0].g.nodes.filter(n=>n.paired?.length&&n.projection?.kind!=='guess').length,
    guessPairs:tracks[0].g.nodes.filter(n=>n.paired?.length&&n.projection?.kind==='guess').length,
  };
  const originalCount=()=>{
    if(isOrderFlow){
      const total=Math.max(0,orderMeta.totalScenes);
      const nextText=total&&orderMeta.nextRank<=total?`下一幕 ${orderMeta.nextRank} / ${total}`:total?`已走完 · 共 ${total} 幕`:'暂无顺位幕次';
      const pairText=orderMeta.guessPairs
        ?`已对应 ${orderMeta.verifiedPairs} 处 · 含本地推测 ${orderMeta.guessPairs} 处`
        :`已对应 ${orderMeta.verifiedPairs} 处`;
      const defaultRank=total?Math.min(Math.max(1,orderMeta.nextRank),total):1;
      return `<span class="cg-of-stats">${nextText} · 因果边 ${orderMeta.causalEdges} 条 · ${pairText}</span>`+
        `<span class="cg-of-controls">`+
          (total?`<span class="cg-of-goto"><input type="number" class="cg-of-rank-input" min="1" max="${total}" step="1" inputmode="numeric" aria-label="跳到第几幕" value="${defaultRank}"><button type="button" class="cg-of-btn" data-of="jump" title="按幕号居中查看原作，不推进剧情">跳转</button></span>`+
          `<button type="button" class="cg-of-btn" data-of="next" title="居中到下一幕">回到下一幕</button>`:'')+
          (mapped.length?'<button type="button" class="cg-pair-jump" title="定位最近的对应，再点查看下一处。">定位对应 ›</button>':'')+
        `</span>`;
    }
    const fixed=tracks[0].g.nodes.filter(n=>!n.projection&&Number.isFinite(n.tick)).length;
    const unknown=tracks[0].g.nodes.length-mapped.length-fixed;
    const scenes=new Set(mapped.filter(n=>n.projection!.rank).map(n=>n.projection!.originalId)).size;
    const extras=new Set(mapped.filter(n=>!n.projection!.rank).map(n=>n.projection!.originalId)).size;
    const count=scenes+'幕'+(extras?'＋补充'+extras+'条':'')+' · '+mapped.length+'处';
    return '<span>固定日期 '+fixed+' 件'+(unknown?' · 待定 '+unknown+' 件':'')+'</span>'+
      (mapped.length?'<button type="button" class="cg-pair-jump" title="定位最近的对应，再点查看下一处。同一幕可对应多条本局经历。">借本局时间 '+count+' ›</button>':
        '<span>借本局时间 0 处</span>');
  };
  const sparseGuideHtml=()=>{
    if(!sg)return '';
    const posCls=sg.fixedCount?'cg-sg-corner':'cg-sg-center';
    const desc=`当前卡有 ${sg.totalScenes} 幕顺位剧情（无固定日期）`+
      (sg.fixedCount?`，固定日期仅 ${sg.fixedCount} 件`:'')+
      '，且本局尚未核实对应，上方日历轨较空。';
    const guessLabel=sg.includeGuesses
      ?'关闭本地推测'
      :sg.guessCount>0?`开启本地推测（0 费用，约 ${sg.guessCount} 处）`:'开启本地推测（0 费用）';
    return `<aside class="cg-sparse-guide ${posCls}" aria-label="日历轨为空引导">`+
      `<p>${desc}</p><div class="cg-sg-actions">`+
      (sg.canOrderFlow?'<button type="button" class="cg-sg-btn cg-sg-primary" data-sg-act="order-flow">切到顺位因果流</button>':'')+
      `<button type="button" class="cg-sg-btn" data-sg-act="toggle-guess">${guessLabel}</button>`+
      `<button type="button" class="cg-sg-btn" data-sg-act="overview">去总览核对剧情 ›</button>`+
      `</div></aside>`;
  };
  const rail = (i:number) => {
    const title = i ? '本局经历' : isOrderFlow ? '原作顺位因果流' : ordered?'原作':'原作参考';
    const count = tracks[i].g.nodes.length;
    const empty = actions.searching ? '没有匹配的事件' : i ? '本局暂无已发生的事件' : isOrderFlow ? '暂无可展示的主线顺位幕次。' : ordered?'暂无固定日期或明确对应。其余剧情见总览。':'尚未加载原作事件，请在世界解析中心加入原作时间线。';
    const showGuide = !i && !!sg;
    const overlay = showGuide
      ? (count ? '<button type="button" class="cg-nearest" hidden>定位最近事件</button>' : '') + sparseGuideHtml()
      : (count ? '<button type="button" class="cg-nearest" hidden>定位最近事件</button>' : '<div class="cg-no-events">'+empty+'</div>');
    return `<section class="cg-track" data-track="${i?'play':'pack'}">
      <div class="cg-track-title"><b>${title}</b>${!i&&ordered?originalCount():'<span>'+count+' 件</span>'}</div>
      <div class="cg-track-space">
        <svg class="cg-svg" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMinYMin meet" aria-label="${title}" tabindex="0"></svg>
        ${overlay}
      </div></section>`;
  };
  const splitCls='cg-split'+(isOrderFlow?' cg-mode-order-flow':'')+(sg?' cg-pack-sparse':'');
  canvas.innerHTML = `<div class="${splitCls}">${rail(0)}<div class="cg-ruler"></div>${rail(1)}</div>`;
  const ruler=canvas.querySelector<HTMLElement>('.cg-ruler')!;
  bindWorldlineSplit(ruler, { id:'tracks', label:getLang()==='en'?'Original and play track heights':'原作与本局高度',
    axis:'y', property:'--wl-track-height', min:80, minOther:80 });
  const rows=tracks.map((track,i)=>{
    const space=canvas.querySelectorAll<HTMLElement>('.cg-track-space')[i];
    return {i, track, svg:space.querySelector<SVGSVGElement>('svg')!, jump:space.querySelector<HTMLButtonElement>('.cg-nearest'),
      x:0, k:1, top:0, drawn:null as GraphView|null};
  });
  const sharedWidth=Math.max(...tracks.map(t=>t.L.width));
  const rowWidth=(row:typeof rows[number])=>isOrderFlow?row.track.L.width:sharedWidth;
  const rulerRow=isOrderFlow?rows[1]:rows[0];
  const rulerAxis=rulerRow.track.L;
  const activeBand=!isOrderFlow?(actions.expandBand??null):null;
  const selectedPoint=(id:string)=>tracks[0].pos.get(id) || tracks[1].pos.get(id);
  let pinned:string|undefined,centered=false;
  let hoveredId:string|null=null;
  let focusId:string|null=actions.selected();
  const longSpanCount=(id:string|null)=>!id||!isOrderFlow?0:tracks[0].g.edges.filter(e=>e.longSpan&&(e.from===id||e.to===id)).length;
  const hasLongSpanEdge=(id:string|null)=>longSpanCount(id)>0;
  const lightPair=(id?:string)=>{
    const target=id&&selectedPoint(id);
    const ids=new Set(target&&target.paired?.length?[target.id,...target.paired]:[]);
    for(const el of canvas.querySelectorAll<SVGGElement>('.cg-node.cg-paired')){
      el.classList.toggle('cg-pair-lit',ids.has(el.dataset.id!));
    }
  };
  const applyOrderFlowEdgeHighlight=(id:string|null)=>{
    if(!isOrderFlow)return;
    const svg=rows[0].svg;
    const sel=actions.selected();
    const keep=new Set<string>();
    if(sel&&tracks[0].pos.has(sel))keep.add(sel);
    if(id&&tracks[0].pos.has(id))keep.add(id);
    for(const el of svg.querySelectorAll<SVGElement>('.cg-edge')){
      const from=el.dataset.from||'', to=el.dataset.to||'';
      el.classList.toggle('cg-hl',keep.has(from)||keep.has(to));
    }
  };
  const svgHeight=(svg:SVGSVGElement)=>svg.getBoundingClientRect().height || svg.clientHeight || 1;
  let cw=Math.max(1,canvas.getBoundingClientRect().width || canvas.clientWidth);
  const nearest=(track:GraphLayout, at:number) => {
    let best:GraphLayout['L']['placed'][number]|undefined, distance=Infinity;
    for (const p of track.L.placed) {
      const d=Math.max(p.x-at, at-p.x-p.w, 0);
      if (d < distance) { best=p; distance=d; }
    }
    return best;
  };
  const clamp=(v:number,max:number)=>Math.max(0,Math.min(v,max));
  const estRulerTextW=(s:string,px:number)=>[...s].reduce((a,c)=>a+(/[\u0000-\u00ff]/.test(c)?px*0.65:px*1.08),0);
  const drawRuler=()=>{
    // Tick text is generated from numeric calendar values; it never comes from a model.
    const rx=rulerRow.x, rk=rulerRow.k;
    let end=-Infinity;
    const now=rulerAxis.nowX===null ? -Infinity : (rulerAxis.nowX-rx)/rk;
    const labels:string[]=[];
    let pillMeta:{left:number;right:number;html:string;bandHtml:string}|null=null;
    if(activeBand){
      const bx0=(activeBand.x0-rx)/rk;
      const bx1=(activeBand.x1-rx)/rk;
      const visLeft=Math.max(0,bx0);
      const visRight=Math.min(cw,bx1);
      const bandHtml=bx1>0 && bx0<cw
        ? `<div class="cg-expand-ruler-band" style="left:${visLeft}px;width:${Math.max(2,visRight-visLeft)}px"></div>`
        : '';
      const pillText=t('cmpExpandPill').replace('{n}',String(activeBand.count));
      const closeLabel=`${t('cmpExpandCollapse')} ×`;
      const pillW=Math.min(
        Math.max(120,cw-16),
        Math.ceil(estRulerTextW(pillText,11.5)+estRulerTextW(closeLabel,11)+48),
      );
      const maxPillLeft=Math.max(8,cw-pillW-8);
      const anchor=bx1>0 && bx0<cw ? (visLeft+visRight-pillW)/2 : (bx1<=0 ? 8 : maxPillLeft);
      const pillLeft=Math.max(8,Math.min(maxPillLeft,anchor));
      pillMeta={
        left:pillLeft,
        right:pillLeft+pillW,
        bandHtml,
        html:`<div class="cg-expand-pill" data-expand-pill="1" style="left:${pillLeft}px">`+
          `<span>${escHtml(pillText)}</span>`+
          `<button type="button" class="cg-expand-close" data-act="collapse-expand" title="${escHtml(t('cmpExpandCollapseTitle'))}">${escHtml(closeLabel)}</button>`+
        `</div>`,
      };
    }
    const hitsPill=(l:number,r:number)=>!!pillMeta && l<pillMeta.right+8 && r>pillMeta.left-8;
    if(pillMeta?.bandHtml)labels.push(pillMeta.bandHtml);
    if(rulerAxis.axisStart && (rulerAxis.axisStart-rx)/rk>0 && (rulerAxis.axisStart-rx)/rk<cw+rulerAxis.axisStart){
      const left=Math.max(0,(92-rx)/rk);
      if(!hitsPill(left,left+68)){
        labels.push(`<span style="left:${left}px">日期待定</span>`);
        end=left+68;
      }
    }
    for(const tick of rulerAxis.ticks){
      const left=(tick.x-rx)/rk;
      if(left>cw)break;
      if(left<0 || left<end)continue;
      const full=tick.major || end===-Infinity;
      const label=full ? tick.label : (tick.label.split(' ')[1] || tick.label);
      const right=left+Math.max(label.length*7.5+12, estRulerTextW(label,11)+12);
      if(right>cw)continue;
      if(now>=0 && left<now+46 && right>now)continue;
      if(hitsPill(left,right))continue;
      labels.push(`<span style="left:${left}px" class="${full?'cg-date-tick':''}">${label}</span>`);
      end=right;
    }
    if(now>=0 && now<cw && !hitsPill(now,now+46))labels.push(`<b style="left:${now}px">现在</b>`);
    if(pillMeta)labels.push(pillMeta.html);
    ruler.innerHTML=labels.join('');
    if(pillMeta){
      const pill=ruler.querySelector<HTMLElement>('.cg-expand-pill');
      const closeBtn=ruler.querySelector<HTMLButtonElement>('.cg-expand-close');
      if(pill){
        const rRect=ruler.getBoundingClientRect();
        let pRect=pill.getBoundingClientRect();
        if(rRect.width>0 && pRect.width>0 && pRect.width<rRect.width){
          if(pRect.right>rRect.right-6){
            const fixedLeft=Math.max(6,rRect.width-pRect.width-6);
            pill.style.left=`${fixedLeft}px`;
            pRect=pill.getBoundingClientRect();
          }
          for(const child of [...ruler.children]){
            if(child.tagName!=='SPAN' && child.tagName!=='B')continue;
            const cRect=child.getBoundingClientRect();
            if(cRect.width>0 && cRect.width<rRect.width && cRect.left<pRect.right+4 && cRect.right>pRect.left-4){
              child.remove();
            }
          }
        }
        pill.addEventListener('pointerdown',e=>{e.stopPropagation();});
        pill.addEventListener('dblclick',e=>{e.stopPropagation();});
        pill.addEventListener('click',e=>{e.stopPropagation();});
      }
      if(closeBtn){
        closeBtn.addEventListener('pointerdown',e=>{e.stopPropagation();});
        closeBtn.addEventListener('dblclick',e=>{e.stopPropagation();});
        closeBtn.addEventListener('keydown',e=>{
          if(e.key==='Enter'||e.key===' '){
            e.preventDefault();
            e.stopPropagation();
            actions.onCollapseExpand?.();
          }
        });
        closeBtn.addEventListener('click',e=>{
          e.preventDefault();
          e.stopPropagation();
          actions.onCollapseExpand?.();
        });
      }
    }
  };
  const redrawRow=(row:typeof rows[number], force=false)=>{
    const {track,svg,drawn}=row;
    const w=cw*row.k, h=svgHeight(svg)*row.k;
    const rw=rowWidth(row);
    row.x=rw<w ? (rw-w)/2 : clamp(row.x,rw-w);
    row.top=clamp(row.top,track.L.height-h);
    const x=row.x, y=row.top;
    svg.setAttribute('viewBox',`${x} ${y} ${w} ${h}`);
    const detail=row.k<=2.5;
    const wantFocus=isOrderFlow&&row.i===0?(hoveredId||focusId||null):null;
    const focusChanged=isOrderFlow&&row.i===0&&(drawn?.focusId??null)!==wantFocus&&(hasLongSpanEdge(drawn?.focusId??null)||hasLongSpanEdge(wantFocus));
    let redrawn=false;
    if(force || !drawn || drawn.detail!==detail || focusChanged || x<drawn.x0 || x+w>drawn.x1 || y<drawn.y0 || y+h>drawn.y1 || drawn.x1-drawn.x0>5*w){
      row.drawn={x0:x-w,x1:x+2*w,y0:y-h,y1:y+2*h,detail,vw:w,focusId:wantFocus,expandBand:activeBand};
      svg.innerHTML=draw(track,row.drawn,true);
      redrawn=true;
    }
    if(row.jump)row.jump.hidden=track.L.placed.some(p=>p.x+p.w>=x && p.x<x+w && p.y+(p.h??46)>=y && p.y<y+h);
    return redrawn;
  };
  const apply=()=>{
    let redrawn=false;
    for(const row of rows){
      if(redrawRow(row))redrawn=true;
    }
    drawRuler();
    const id=actions.selected();
    if(redrawn && id)actions.highlight(id);
    if(redrawn && hoveredId)applyOrderFlowEdgeHighlight(hoveredId);
    if(redrawn && (hoveredId||pinned))lightPair(hoveredId||pinned);
  };
  const centerRowOn=(row:typeof rows[number], p:{x:number;y:number;w:number;h?:number}|undefined, fallbackX:number, keepZoom:boolean, isPair=false)=>{
    if(!keepZoom||row.k>2.5)row.k=1;
    const w=cw*row.k, h=svgHeight(row.svg)*row.k;
    const at=p?.x ?? fallbackX;
    row.x=at-(isPair?Math.min(w*.38,Math.max(14,w-250)):w*.42);
    row.top=p ? p.y-Math.max(0,Math.min(h*.4,(h-(p.h??46))/2)) : 0;
  };
  const nextOrderNode=()=>tracks[0].L.placed.find(p=>p.orderPhase==='next')
    || tracks[0].L.placed.find(p=>p.orderRank===orderMeta.nextRank)
    || tracks[0].L.placed[tracks[0].L.placed.length-1];
  const center=(id?:string,keepZoom=false)=>{
    if(isOrderFlow){
      focusId=id||actions.selected();
      if(!id){
        // Default focus: top on 下一幕, bottom on 现在
        const topTarget=nextOrderNode();
        const bottomTarget=tracks[1].L.nowX!==null ? nearest(tracks[1],tracks[1].L.nowX) : tracks[1].L.placed[tracks[1].L.placed.length-1];
        pinned=undefined;
        centered=true;
        centerRowOn(rows[0],topTarget,tracks[0].L.nowX??0,keepZoom,false);
        centerRowOn(rows[1],bottomTarget,tracks[1].L.nowX??bottomTarget?.x??0,keepZoom,false);
        apply();
        lightPair();
        return;
      }
      const target=selectedPoint(id);
      if(!target){apply();return;}
      const inTop=tracks[0].pos.has(target.id);
      const ownRow=inTop?rows[0]:rows[1];
      const otherRow=inTop?rows[1]:rows[0];
      const peer=target.paired?.map(key=>otherRow.track.pos.get(key)).find(Boolean);
      pinned=target.paired?.length?id:undefined;
      centered=!!pinned;
      centerRowOn(ownRow,target,target.x,keepZoom,!!pinned);
      if(peer)centerRowOn(otherRow,peer,peer.x,keepZoom,true);
      apply();
      lightPair(pinned);
      if(inTop&&target.orderRank){
        const inp=canvas.querySelector<HTMLInputElement>('.cg-of-rank-input');
        if(inp)inp.value=String(target.orderRank);
      }
      return;
    }
    const axis=tracks[0].L;
    const target=id ? selectedPoint(id) : mapped.find(p=>p.x===axis.nowX);
    const at=target?.x ?? axis.nowX ?? 0;
    pinned=target?.paired?.length?id:undefined;
    centered=!!pinned||(!id&&!!target);
    let k=rows[0].k;
    if(!keepZoom||k>2.5)k=1;
    const x=at-(target?.paired?.length?Math.min(cw*k*.38,Math.max(14,cw*k-250)):cw*k*.42);
    for(const row of rows){
      row.k=k; row.x=x;
      const peer=target?.paired?.map(key=>row.track.pos.get(key)).find(Boolean);
      const p=target && row.track.pos.has(target.id) ? target : peer || nearest(row.track,at);
      const h=svgHeight(row.svg)*k;
      // Keep the title in view even if a very short track cannot show a full node.
      row.top=p ? p.y-Math.max(0,Math.min(h*.4,(h-(p.h??46))/2)) : 0;
    }
    apply();
    lightPair(pinned);
  };
  const fitRow=(row:typeof rows[number])=>Math.max(1,rowWidth(row)/cw,row.track.L.height/Math.max(1,svgHeight(row.svg)));
  const fitShared=()=>Math.max(1,sharedWidth/cw,...rows.map(r=>r.track.L.height/Math.max(1,svgHeight(r.svg))));
  let raf=0;
  const scheduleApply=()=>{
    if(raf)return;
    if(typeof requestAnimationFrame==='function'){
      raf=requestAnimationFrame(()=>{raf=0;if(canvas.isConnected)apply();});
    } else apply();
  };
  const zoomRow=(row:typeof rows[number], factor:number, px=cw/2, py?:number)=>{
    const next=Math.max(.4,Math.min(fitRow(row)*1.2,row.k*factor));
    row.x+=px*(row.k-next);
    row.top+=(py!==undefined?py:svgHeight(row.svg)/2)*(row.k-next);
    row.k=next;
  };
  const zoom=(factor:number,px=cw/2,track?:GraphLayout,py?:number,defer=false)=>{
    centered=false;
    if(isOrderFlow){
      const targetRow=track?rows.find(r=>r.track===track):undefined;
      if(targetRow)zoomRow(targetRow,factor,px,py);
      else for(const row of rows)zoomRow(row,factor,cw/2);
    } else {
      const k=rows[0].k;
      const next=Math.max(.4,Math.min(fitShared()*1.2,k*factor));
      const nextX=rows[0].x+px*(k-next);
      for(const row of rows){
        row.x=nextX;
        row.top+=(track===row.track && py!==undefined ? py : svgHeight(row.svg)/2)*(k-next);
        row.k=next;
      }
    }
    if(defer)scheduleApply(); else apply();
  };
  const control=(op:string)=>{
    if(op==='clear-pair'){
      pinned=undefined;
      focusId=actions.selected();
      lightPair();
      if(isOrderFlow)apply();
    } else if(op==='sync-focus'){
      focusId=actions.selected();
      if(isOrderFlow){
        apply();
        const id=actions.selected();
        if(id)actions.highlight(id);
      }
    } else if(op==='fit'){
      centered=false;
      if(isOrderFlow){
        for(const row of rows){row.k=fitRow(row);row.x=0;row.top=0;}
      } else {
        const fk=fitShared();
        for(const row of rows){row.k=fk;row.x=0;row.top=0;}
      }
      apply();
    } else if(op==='selected')center(actions.selected() || undefined,true);
    else if(op==='now')center();
    else zoom(op==='in' ? .75 : 1/.75);
  };
  canvas.querySelector('.cg-pair-jump')?.addEventListener('click',()=>{
    if(!mapped.length)return;
    const index=mapped.findIndex(n=>n.id===pinned||n.paired?.includes(pinned||''));
    const topRow=rows[0];
    const next=index<0?mapped.reduce((a,b)=>Math.abs(b.x-topRow.x-cw*topRow.k/2)<Math.abs(a.x-topRow.x-cw*topRow.k/2)?b:a):mapped[(index+1)%mapped.length];
    center(next.id);
    if(actions.selected())actions.select(next.id);
  });
  if(isOrderFlow){
    const jumpToRank=()=>{
      const inp=canvas.querySelector<HTMLInputElement>('.cg-of-rank-input');
      if(!inp||!inp.value)return;
      const rank=Math.round(Number(inp.value));
      if(!Number.isFinite(rank)||rank<1)return;
      const hit=tracks[0].L.placed.find(p=>p.orderRank===rank)
        || tracks[0].L.placed.reduce<typeof tracks[0]['L']['placed'][number]|undefined>((best,p)=>{
          if(!p.orderRank)return best;
          if(!best||!best.orderRank)return p;
          return Math.abs(p.orderRank-rank)<Math.abs(best.orderRank-rank)?p:best;
        },undefined);
      if(hit){
        center(hit.id);
        actions.select(hit.id);
      }
    };
    canvas.querySelector('[data-of="jump"]')?.addEventListener('click',jumpToRank);
    canvas.querySelector<HTMLInputElement>('.cg-of-rank-input')?.addEventListener('keydown',e=>{
      if(e.key==='Enter'){e.preventDefault();jumpToRank();}
    });
    canvas.querySelector('[data-of="next"]')?.addEventListener('click',()=>{
      const target=nextOrderNode();
      if(target)center(target.id);
      else center();
    });
  }
  if(sg){
    canvas.querySelector('.cg-sparse-guide')?.addEventListener('click',e=>{
      const btn=(e.target as Element).closest<HTMLElement>('[data-sg-act]');
      const op=btn?.dataset.sgAct as 'order-flow'|'toggle-guess'|'overview'|undefined;
      if(op)actions.onAction?.(op);
    });
  }
  const panRow=(row:typeof rows[number], dx:number, dy:number)=>{
    if(isOrderFlow){
      row.x+=dx*row.k;
      row.top+=dy*row.k;
    } else {
      for(const r of rows)r.x+=dx*r.k;
      row.top+=dy*row.k;
    }
  };
  for(const row of rows){
    const {svg,track}=row;
    row.jump?.addEventListener('click',()=>center(nearest(track,row.x+cw*row.k/2)?.id));
    svg.addEventListener('pointerover',e=>{
      if(e.pointerType!=='mouse'||e.buttons)return;
      if(isOrderFlow&&row.i===0){
        const hit=(e.target as Element).closest<SVGGElement>('.cg-node');
        const id=hit?.dataset.id||null;
        if(!id||id===hoveredId)return;
        hoveredId=id;
        if(hit?.classList.contains('cg-paired'))lightPair(id);
        const wantLong=longSpanCount(id);
        if(wantLong&&svg.querySelectorAll(`.cg-edge.cg-edge-long[data-from="${escAttr(id)}"], .cg-edge.cg-edge-long[data-to="${escAttr(id)}"]`).length<wantLong){
          redrawRow(row,true);
          const sel=actions.selected();
          if(sel)actions.highlight(sel);
        }
        applyOrderFlowEdgeHighlight(id);
        return;
      }
      const hit=(e.target as Element).closest<SVGGElement>('.cg-node.cg-paired');
      if(hit)lightPair(hit.dataset.id);
    });
    const clearHover=()=>{
      if(!hoveredId)return;
      const hadLong=hasLongSpanEdge(hoveredId);
      hoveredId=null;
      lightPair(pinned);
      if(hadLong&&isOrderFlow){
        redrawRow(rows[0],true);
      }
      const sel=actions.selected();
      if(sel)actions.highlight(sel);
      else applyOrderFlowEdgeHighlight(null);
    };
    svg.addEventListener('pointerout',e=>{
      if(e.pointerType!=='mouse')return;
      if(isOrderFlow&&row.i===0){
        const hit=(e.target as Element).closest<SVGGElement>('.cg-node');
        if(!hit)return;
        const nextHit=e.relatedTarget instanceof Element?e.relatedTarget.closest<SVGGElement>('.cg-node'):null;
        if(nextHit&&nextHit.dataset.id===hit.dataset.id)return;
        clearHover();
        return;
      }
      if((e.target as Element).closest('.cg-node.cg-paired'))lightPair(pinned);
    });
    svg.addEventListener('pointerleave',()=>{if(isOrderFlow&&row.i===0)clearHover();});
    svg.addEventListener('wheel',e=>{
      e.preventDefault();
      if(e.shiftKey || Math.abs(e.deltaX)>Math.abs(e.deltaY)){
        centered=false;
        panRow(row,e.deltaX || e.deltaY,0);
        scheduleApply();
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
      panRow(row,(e.key==='ArrowRight'?1:e.key==='ArrowLeft'?-1:0)*100,(e.key==='ArrowDown'?1:e.key==='ArrowUp'?-1:0)*56);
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
      panRow(row,-dx/points.size,-dy/points.size);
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
    svg.addEventListener('lostpointercapture',e=>{if(e.target===svg)release(e);});
    svg.addEventListener('pointerleave',e=>{if(!svg.hasPointerCapture(e.pointerId))release(e);});
    svg.addEventListener('click',e=>{
      if(dragged)return;
      const targetEl=e.target as Element|null;
      if(targetEl?.closest('.cg-far')){
        const rect=svg.getBoundingClientRect();
        const px=row.x+(e.clientX-rect.left)*row.k, py=row.top+(e.clientY-rect.top)*row.k;
        const hit=track.L.placed.find(n=>px>=n.x-3*row.k && px<=n.x+n.w+3*row.k && py>=n.y && py<=n.y+(n.h??46));
        if(hit){center(hit.id);actions.select(hit.id);}
        else actions.onBlankClick?.();
        return;
      }
      if(!targetEl?.closest('.cg-node')){
        actions.onBlankClick?.();
      }
    });
  }
  const resize=typeof ResizeObserver==='function'?new ResizeObserver(()=>{
    const next=canvas.getBoundingClientRect().width || canvas.clientWidth;
    if(!next || !svgHeight(rows[0].svg))return;
    for(const row of rows)row.x+=(cw-next)*row.k/2;
    cw=next;
    // Mobile detail replaces the chart and changes the available track heights.
    // Keep the selected pair readable when going back. Respect manual pan/zoom.
    if(centered)return center(pinned,true);
    apply();
  }):{disconnect(){},observe(){},unobserve(){}} as unknown as ResizeObserver;
  // When a remembered top size hits its limit, only the bottom pane may change.
  for (const row of rows) resize.observe(row.svg);
  if(isOrderFlow){
    if(actions.searching){
      const firstHit=tracks[0].L.placed[0]||tracks[1].L.placed[0];
      center(firstHit?.id);
    } else {
      center();
    }
  } else {
    if(actions.focusId && selectedPoint(actions.focusId)){
      center(actions.focusId);
    } else if(activeBand){
      const k=1;
      const x=activeBand.x0-cw*k*.42;
      for(const row of rows){
        row.k=k; row.x=x;
        const p=nearest(row.track,activeBand.x0);
        const h=svgHeight(row.svg)*k;
        row.top=p ? p.y-Math.max(0,Math.min(h*.4,(h-(p.h??46))/2)) : 0;
      }
      apply();
      lightPair(actions.selected()||undefined);
    } else {
      const first=mapped[0]||tracks.map(t=>t.L.placed[0]).filter(Boolean).sort((a,b)=>a.x-b.x)[0];
      center(actions.searching || rulerAxis.nowX===null ? first?.id : undefined);
    }
  }
  return {resize,control};
}
