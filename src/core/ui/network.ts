import type { GraphData, RelationsView } from './graph';
import { t } from './i18n';
import { neutralBond } from '../runtime/relationship-map';
import { orderedEvents } from './worldline';

export interface Reference {
  id: string;
  name: string;
  type: 'Person' | 'Place' | 'Organization';
  kind: 'Actor' | 'Affected' | 'At' | 'Involves';
}
type Kind = Reference['type'] | 'Event' | 'Arc';
interface Vertex {
  id: string;
  title: string;
  kind: Kind;
  event?: string;
  degree: number;
  x: number;
  y: number;
  radius: number;
  caption?:string;
  player?:boolean;
}
type Pair = RelationsView['rows'][number];
interface Link { a: Vertex; b: Vertex; key: string; directed: boolean; pair?: Pair }
export interface Network {
  nodes: Vertex[]; edges: Link[]; kinds: Map<string,number>; types: Map<string,number>;
  width: number; height: number; compact: boolean; page: number; pages: number; total: number; size: number;
}
export const netDefaults = () => ({
  page: 0, anchor: '', hidden: new Set<string>(), labels:true, light:true, fold:false,
});
type Options = ReturnType<typeof netDefaults>;
const esc = (v:string) => v.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const cap = (v:string,n:number) => [...v].length > n ? [...v].slice(0,n).join('')+'…' : v;
const increment = (m:Map<string,number>,k:string)=>m.set(k,(m.get(k)||0)+1);
const person = (r:Pair,i:0|1) => 'entity:'+(r.ids?.[i] ?? (i ? r.b : r.a));
const label = (k:string) => t(k.startsWith('g_rel_') ? k : 'net'+k);
const arcID = (id:string) => 'arc:'+id;
const eventID = (id:string) => 'event:'+id;

export function makeNetwork(g:GraphData | null, pairs:Pair[], options:Options, w:number, h:number): Network {
  const narrow = w <= 760;
  const size = narrow ? 8 : w < 1250 ? 16 : 24;
  const pool = new Map<string,Vertex>(), types = new Map<string,number>(), kinds = new Map<string,number>();
  const links: Link[] = [];
  const add = (id:string,title:string,kind:Kind,event?:string) => {
    if (!pool.has(id)) pool.set(id,{ id,title,kind,event,degree:0,x:0,y:0,radius:0 });
    return pool.get(id)!;
  };
  const connect = (a:Vertex,b:Vertex,key:string,directed:boolean,pair?:Pair) => {
    if (a.id === b.id) return;
    links.push({a,b,key,directed,pair});
    increment(kinds,key);
  };
  let total = 0;
  const slice = <T>(items:T[]) => {
    total = items.length;
    options.page = Math.max(0, Math.min(options.page,Math.ceil(total/size)-1));
    return items.slice(options.page*size,(options.page+1)*size);
  };
  if (g) {
    const {nodes,nowIndex} = orderedEvents(g);
    // The most recent events come first. Every filtered event remains reachable by paging.
    const order = nowIndex < 0 ? nodes : nodes.slice(0,nowIndex+1).reverse().concat(nodes.slice(nowIndex+1));
    const connected = new Set<string>();
    if (options.anchor) {
      for (const e of g.edges) {
        if (eventID(e.from) === options.anchor) connected.add(e.to);
        if (eventID(e.to) === options.anchor) connected.add(e.from);
      }
      const rank = (n:typeof nodes[number]) => eventID(n.id) === options.anchor ? 0 : connected.has(n.id)
        || (!n.masked && (n.refs?.some(r=>'entity:'+r.id===options.anchor) || (n.arc && arcID(n.arc)===options.anchor))) ? 1 : 2;
      order.sort((a,b)=>rank(a)-rank(b));
    }
    const arcs = new Map(g.arcs.map(a=>[a.id,a.title]));
    const events = slice(order);
    for (const n of events) {
      const ev = add(eventID(n.id),n.masked ? t('wlHidden') : n.title,'Event',n.id);
      if (n.masked) continue;
      for (const r of n.refs || []) {
        const item = add('entity:'+r.id,r.name,r.type);
        connect(ev,item,r.kind,false);
      }
      if (n.arc && arcs.has(n.arc)) connect(ev,add(arcID(n.arc),arcs.get(n.arc)!,'Arc'),'Part',false);
    }
    for (const e of g.edges) {
      const a = pool.get(eventID(e.from)), b = pool.get(eventID(e.to));
      if (a && b) connect(a,b,'g_rel_'+e.kind,e.kind!=='related');
    }
  } else {
    // Keep adjacent relationships together. Players and high-degree names are useful starting points.
    const degree = new Map<string,number>();
    for (const r of pairs) { increment(degree,person(r,0)); increment(degree,person(r,1)); }
    const score = (r:Pair) => (options.anchor && [person(r,0),person(r,1)].includes(options.anchor) ? 1e7 : 0)
      + (r.player ? 1e6 : 0) + (r.state==='now' && !r.ended ? 1e5 : 0)
      + (r.source==='panel' && neutralBond(r.bond) ? -1e4 : 0)
      + Math.min(r.shared?.count || 0,500)*10 + Math.min(500, Math.max(degree.get(person(r,0))!,degree.get(person(r,1))!));
    for (const r of slice([...pairs].sort((a,b)=>score(b)-score(a)))) {
      const a = add(person(r,0),r.a,'Person'), b = add(person(r,1),r.b,'Person');
      const key = r.source==='shared' ? 'Shared' : r.ended ? 'Ended' : r.state==='later' ? 'Future'
        : r.source==='panel' ? neutralBond(r.bond) ? 'Neutral' : 'Panel' : 'Bond';
      if(r.player && r.ids && r.playerId) {
        const direct=r.ids[0]===r.playerId?a:b;
        direct.player=true;
        if(r.source==='panel') (direct===a?b:a).caption=r.bond;
      }
      connect(a,b,key,false,r);
    }
  }
  for (const n of pool.values()) increment(types,n.kind);
  const edges = links.filter(e=>!options.hidden.has(e.key) && !options.hidden.has(e.a.kind) && !options.hidden.has(e.b.kind));
  for (const e of edges) { e.a.degree++; e.b.degree++; }
  const nodes = [...pool.values()].filter(n=>!options.hidden.has(n.kind) && (g || n.degree>0));
  nodes.sort((a,b)=>Number(b.id===options.anchor)-Number(a.id===options.anchor)||b.degree-a.degree);
  const result = {nodes,edges,types,kinds,width:0,height:0,compact:narrow,page:options.page,pages:Math.max(1,Math.ceil(total/size)),total,size};
  layoutNetwork(result,options.anchor,w,h);
  return result;
}

// A new aspect ratio needs fresh positions, while the same group and selections stay visible.
export function layoutNetwork(net:Network, anchor:string, w:number, h:number, svg?:SVGSVGElement) {
  const minWidth = net.compact ? 366 : 480;
  const scale = Math.max(1,minWidth/w,320/h,Math.sqrt(net.nodes.length*16500/(w*h)));
  net.width = w*scale;
  net.height = h*scale;
  arrange(net,anchor);
  if (!svg) return;
  svg.querySelectorAll('.cn-node').forEach((el,i)=>{
    const v=net.nodes[i];
    el.setAttribute('transform',`translate(${v.x} ${v.y})`);
  });
  svg.querySelectorAll('.cn-wire').forEach((el,i)=>el.setAttribute('d',path(net.edges[i])));
}

/** A bounded, deterministic layout. Allow space for the label below every shape. */
function arrange({nodes,edges,width,height,compact}:Network, anchor:string) {
  const spacing = compact ? 116 : 150;
  const margin = spacing/2+6;
  const n = nodes.length;
  const mx = width/2, my = height/2;
  nodes.forEach((v,i)=>{
    const d = Math.sqrt(i/n)*.84, angle = i*2.399963;
    v.x = mx+Math.cos(angle)*mx*d;
    v.y = my+Math.sin(angle)*my*d;
    v.radius = Math.min(37,(v.kind==='Event'?11:17)+Math.sqrt(v.degree)*4);
  });
  // Very large casts use a grid, avoiding a quadratic pass through thousands of entities.
  if (n > 140) {
    const cols = Math.max(1,Math.round(Math.sqrt(n*width/height)));
    nodes.forEach((v,i)=>{v.x=(i%cols+.5)*width/cols;v.y=(Math.floor(i/cols)+.5)*height/Math.ceil(n/cols);});
    return;
  }
  // A preset typically gives a star around the player. Let it use the full width on a wide browser.
  if(n>=5 && nodes[0].player && (anchor==='' || anchor===nodes[0].id)
    && edges.length===n-1 && edges.every(e=>e.a===nodes[0] || e.b===nodes[0])){
    const ring=nodes.slice(1).map((_,i)=>{
      const angle=(i/(n-1)-.25)*Math.PI*2;
      return { x:mx+Math.cos(angle)*(mx-margin), y:my-12+Math.sin(angle)*(my-65) };
    });
    const positions=[{x:mx,y:my-12}, ...ring];
    if(positions.every((p,i)=>positions.slice(i+1).every(q=>Math.abs(p.x-q.x)>=spacing || Math.abs(p.y-q.y)>=100))){
      nodes.forEach((v,i)=>Object.assign(v,positions[i]));
      return;
    }
  }
  const gap = Math.min(260,Math.sqrt(width*height/Math.max(n,1))*.83);
  for (let k=0;k<130;k++) {
    const alpha = Math.max(0,1-k/106);
    for (const e of edges) {
      const dx=e.b.x-e.a.x, dy=e.b.y-e.a.y;
      const pull=(1-gap/Math.max(1,Math.hypot(dx,dy)))*.07*alpha;
      e.a.x+=dx*pull; e.a.y+=dy*pull; e.b.x-=dx*pull; e.b.y-=dy*pull;
    }
    for(let i=0;i<n;i++){
      const a=nodes[i];
      for(let j=i+1;j<n;j++){
        const b=nodes[j];
        const dx=a.x-b.x,dy=a.y-b.y,dist=Math.max(1,Math.hypot(dx,dy));
        const push=Math.min(14,alpha*gap*gap*.08/dist);
        const x=dx/dist*push,y=dy/dist*push;
        a.x+=x; b.x-=x; a.y+=y; b.y-=y;
        const px=spacing-Math.abs(dx),py=a.radius+b.radius+(a.caption||b.caption?59:45)-Math.abs(dy);
        if(px>0 && py>0){
          if(px<py){ const d=(dx<0?-1:1)*px*.5;a.x+=d;b.x-=d; }
          else { const d=(dy<0?-1:1)*py*.5;a.y+=d;b.y-=d; }
        }
      }
    }
    for(const a of nodes){
      const center = a.id===anchor ? .4 : a.degree>4 ? .11 : .038;
      a.x=Math.max(margin,Math.min(width-margin,a.x+(mx-a.x)*center*alpha));
      a.y=Math.max(48,Math.min(height-(a.caption||a.player?82:67),a.y+(my-a.y)*center*alpha));
    }
  }
}

function path(e:Link) {
  const dx=e.b.x-e.a.x,dy=e.b.y-e.a.y;
  const dist=Math.max(1,Math.hypot(dx,dy));
  const x=(e.b.radius+5)/dist;
  return `M${e.a.x} ${e.a.y} L${e.b.x-dx*x} ${e.b.y-dy*x}`;
}

export function updateNetwork(svg:SVGSVGElement, net:Network, index:number, dx:number,dy:number) {
  const v=net.nodes[index];
  v.x+=dx;v.y+=dy;
  svg.querySelector(`[data-vertex="${index}"]`)?.setAttribute('transform',`translate(${v.x} ${v.y})`);
  net.edges.forEach((e,i)=>{
    if(e.a===v||e.b===v)svg.querySelector(`[data-edge="${i}"]`)?.setAttribute('d',path(e));
  });
}

function shape(v:Vertex) {
  const r=v.radius;
  if(v.kind==='Person') return `<circle r="${r}"/>`;
  if(v.kind==='Arc') return `<polygon points="${[-1,1].flatMap(s=>[[-s*r,0],[-s*r/2,s*r*.86],[s*r/2,s*r*.86]]).join(' ')}"/>`;
  if(v.kind==='Organization')return `<path d="M0 ${-r} L${r} ${-r*.35} L${r*.65} ${r*.85} H${-r*.65} L${-r} ${-r*.35}Z"/>`;
  return `<rect x="${-r*.8}" y="${-r*.8}" width="${r*1.6}" height="${r*1.6}" rx="5" ${v.kind==='Place'?'transform="rotate(45)"':''}/>`;
}

export function networkHtml(net:Network, options:Options, people:boolean) {
  const {nodes,edges,types,kinds,width,height,page,pages,total,size}=net;
  const check = (key:string,text:string,on:boolean,extra='') => `<label><input type="checkbox" data-layer="${esc(key)}" ${on?'checked':''}>${extra}${esc(text)}</label>`;
  const list = (all:Map<string,number>,type:boolean) => [...all].map(([k,n])=>
    check(k,label(k),!options.hidden.has(k),`<i class="cn-${type?'dot':'line'} cn-${esc(k)}"></i>`).replace('</label>',`<small>${n}</small></label>`)).join('');
  const buttons = (act:string,key:string,icon:string,disabled=false)=>`<button data-act="${act}" title="${t(key)}" aria-label="${t(key)}" ${disabled?'disabled':''}>${icon}</button>`;
  const stats = [[nodes.length,'netNodes'],[edges.length,'netEdges'],[total,people ? kinds.has('Shared')?'relPairs':'wlPeople' : 'netEvent']];
  const labels = nodes.map((v,i)=>{
    const detail=v.player?t('relPlayer'):v.caption;
    const suffix=detail ? ' · '+detail : '';
    const title=cap(v.title.replace(/\s+/g,' '),net.compact ? 6 : 9);
    const caption=detail ? `<text class="cn-caption${neutralBond(detail)?' cn-muted':''}" y="${v.radius+36}" text-anchor="middle">${esc(cap(detail,net.compact?7:10))}</text>` : '';
    return `<g class="cn-node cn-${v.kind}${v.player?' cn-player':''}" data-vertex="${i}" tabindex="0" role="button" aria-label="${esc(label(v.kind)+' · '+v.title+suffix)}" transform="translate(${v.x} ${v.y})">
      <title>${esc(v.title+suffix)}</title><circle class="cn-hit" r="${v.radius+8}"/>${shape(v)}
      <text y="${v.radius+18}" text-anchor="middle">${esc(title)}</text>${caption}</g>`;
  }).join('');
  const range=t('netWindow').replace('{first}',String(page*size+1)).replace('{last}',String(Math.min(total,(page+1)*size))).replace('{n}',String(total));
  return `<div class="cn-work" data-fold="${options.fold}" data-light="${options.light}" data-labels="${options.labels}">
    <aside class="cn-sidebar">
      <div class="cn-count">${stats.map(([n,k])=>`<div><b>${n}</b>${t(String(k))}</div>`).join('')}</div>
      ${pages>1?`<div class="cn-range">${esc(range)}</div>`:''}
      <section><b>${t('netType')}</b>${list(types,true)}</section>
      ${kinds.size?`<section><b>${t('netKind')}</b>${list(kinds,false)}</section>`:''}
      <section>${check('labels',t('netLabels'),options.labels)}${check('light',t('netLight'),options.light)}</section>
      ${options.hidden.size?`<button data-act="all-layers">${t('netAll')}</button>`:''}
    </aside>
    <div class="cn-stage">
      <svg class="cg-svg cn-svg" xmlns="http://www.w3.org/2000/svg" data-w="${width}" data-h="${height}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMinYMin meet">
        <defs><marker id="cn-arrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0 0 L7 3.5 L0 7Z" fill="#718092"/></marker></defs>
        ${edges.map((e,i)=>`<path class="cn-wire cn-${esc(e.key)}" data-edge="${i}" d="${path(e)}" ${e.directed?'marker-end="url(#cn-arrow)"':''}><title>${esc(e.pair?.bond || label(e.key))}</title></path>`).join('')}
        ${labels}
      </svg>
      ${!nodes.length?`<div class="cn-empty"><button data-act="all-layers">${t('netAll')}</button></div>`:''}
      <div class="cn-pagination" title="${esc(range)}">
        ${buttons('net-prev','wlPrevious','‹',page<=0)}
        <span>${t('netPage').replace('{p}',String(page+1)).replace('{n}',String(pages))}</span>
        ${buttons('net-next','wlNext','›',page+1>=pages)}
      </div>
      <div class="cn-zoom">${buttons('in','wlIn','＋')}${buttons('out','wlOut','−')}${buttons('fit','graphFit','⛶')}</div>
    </div></div>`;
}

/** Shared by the graph and table. A score is never used to infer the bond. */
export function relationEvidence(r:Pair) {
  const p=r.panel, shared=r.shared;
  const scores=p ? `<div class="cn-scores"><small>${t('relPanelAt').replace('{n}',String(p.floor))}${p.bond!==r.bond?' · '+esc(p.bond):''}</small>
    <span>${t('relAffinity')} <b>${p.affinity}</b></span><span>${t('relTrust')} <b>${p.trust}</b></span></div>` : '';
  const etc=shared ? `<details class="cn-recent"><summary>${t('relEvents').replace('{n}',String(shared.count))}</summary>
    ${shared.recent.map(x=>`<div>${esc(x)}</div>`).join('')}</details>` : '';
  return scores+etc;
}

export function netDetails(net:Network, node:Vertex) {
  // The event inspector already lists incoming and outgoing events, including other pages.
  const linked = net.edges.filter(e=>(e.a===node||e.b===node) && !(e.a.event && e.b.event));
  if (!linked.length && node.event) return '';
  return `<div class="cg-rel cn-linked"><b>${t('netRelated')} · ${linked.length}</b>${linked.map(e=>{
    const other=e.a===node?e.b:e.a;
    const r=e.pair;
    return `<button data-vertex="${net.nodes.indexOf(other)}"><span>${esc(r?.source && r.state==='now' && !r.ended ? t('relSource_'+r.source) : label(e.key))}</span>${esc(other.title)}<b>›</b></button>
      ${r ? `<div class="cn-bond">${r.when ? `<small>${esc(r.when)}</small>` : ''}${esc(r.bond)}${relationEvidence(r)}
      ${r.ab?.sees ? `<p>${esc(r.a)} → ${esc(r.b)}<br>${esc(r.ab.sees)}</p>` : ''}
      ${r.ba?.sees ? `<p>${esc(r.b)} → ${esc(r.a)}<br>${esc(r.ba.sees)}</p>` : ''}
      ${r.together?`<p>${esc(r.together)}</p>`:''}</div>`:''}`;
  }).join('')}</div>`;
}

