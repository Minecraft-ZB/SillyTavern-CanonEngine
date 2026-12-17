import type { GEdge, GNode, GraphData } from './graph';
import { packOverview } from './overview-model';
import { causeLabel } from './comparison-projection';
import { t } from './i18n';

const esc=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const arrow=(type:string,label:string)=>'<span class="cg-story-arrow '+type+'" title="'+label+'" aria-label="'+label+'"></span>';

/** A separate non-calendar rail. A jump selects an existing pair or opens
 * the source, never a candidate event with a made-up timestamp. */
export function mountStory(strip:HTMLElement,pack:GraphData,top:GraphData,query:string,open:(rank:number)=>void){
  const data=pack.overview||packOverview(pack);
  const order=pack.order!;
  const scenes=data.lanes.find(l=>l.id==='order')?.nodes||[];
  const all=new Map(data.lanes.filter(l=>l.side==='pack').flatMap(l=>l.nodes.map(n=>[n.id,n] as const)));
  const causes=data.edges.filter(e=>e.kind==='enables'&&all.has(e.from)&&all.has(e.to)&&e.from!==e.to);
  const mapped=new Map<number,GNode[]>();
  for(const node of top.nodes){
    const rank=node.projection?.rank;
    if(!rank)continue;
    if(!mapped.has(rank))mapped.set(rank,[]);
    mapped.get(rank)!.push(node);
  }
  const q=query.trim().toLowerCase();
  const ranks=scenes.flatMap((s,i)=>!q||[s.title,s.summary,s.source||'','第'+(i+1)+'幕','第 '+(i+1)+' 幕']
    .some(text=>text.toLowerCase().includes(q))?[i+1]:[]);
  const next=order.at+1;
  const phase=(rank:number)=>rank===next?'下一幕':rank>next?'待触发':rank<=order.start?'起点前':'已推进';
  const link=(edge:GEdge,backwards:boolean)=>{
    const label=causeLabel(edge.note);
    return arrow((label==='AI 推定前因'?'inferred':'known')+(backwards?' reverse':''),label);
  };
  function render(focus:number){
    const index=Math.max(0,ranks.indexOf(focus));
    const start=Math.max(0,Math.min(index-1,ranks.length-6));
    const visible=ranks.slice(start,start+6);
    const page=(name:string,rank?:number)=>'<button type="button" '+(rank?'data-order-pos="'+rank+'"':'disabled')+'>'+name+'</button>';
    const legend='<span class="cg-story-key">'+arrow('known','资料或手动指定的前因')+'前因'+
      arrow('inferred','AI 推定前因')+'AI 推定'+arrow('sequence','仅表示幕次先后')+'仅先后</span>';
    const cards=visible.map((rank,i)=>{
      const s=scenes[rank-1],previous=visible[i-1];
      const prior=scenes[previous-1]?.id;
      const edge=prior&&causes.find(e=>e.to===s.id&&e.from===prior||e.from===s.id&&e.to===prior);
      const connector=!previous?'':edge?link(edge,edge.from===s.id):previous===rank-1?arrow('sequence','顺位先后，不代表因果'):'<span class="cg-story-skip">…</span>';
      const count=mapped.get(rank)?.length||0;
      const label=count?'对应 '+count+' 处':phase(rank);
      return connector+'<button type="button" class="cg-story-scene" aria-pressed="false" '+(rank===next?'aria-current="step" ':'')+'data-story-target="'+rank+
        '" title="'+esc(s.title)+' · '+(count?'定位上下对应':'查看原作摘要和前因')+'"><small>第 '+rank+' 幕 · '+label+
        '</small><span>'+esc(s.title)+'</span></button>';
    });
    strip.classList.add('cg-story-chart');
    strip.innerHTML='<header><b>原作顺位 · '+(next<=scenes.length?'下一幕 '+next+' / '+scenes.length:'已走完')+
      '</b><span class="cg-story-caption">点幕定位'+(next<=scenes.length?' · 后续 '+(scenes.length-order.at)+' 幕随剧情顺延':'')+'</span>'+legend+
      '<button type="button" data-act="overview">查看全部剧情</button>'+
      '<span class="cg-story-goto"><input type="number" min="1" max="'+scenes.length+'" step="1" inputmode="numeric" aria-label="跳到第几幕" value="'+(visible.includes(focus)?focus:visible[0]||'')+'">'+
      '<button type="button" data-story-jump title="按幕号查看原作，不会推进剧情">跳转</button></span>'+
      page('前一组',start?ranks[Math.max(0,start-4)]:undefined)+
      '<button type="button" data-story-next>'+(next<=scenes.length?'回到下一幕':'最后一幕')+'</button>'+
      page('后一组',ranks[start+6])+'</header>'+
      '<div class="cg-story-steps">'+(cards.join('')||'<small>顺位中没有匹配的剧情。</small>')+'</div>';
    reveal(visible.includes(focus)?focus:visible[0]);
  }
  function reveal(rank:number){
    const item=strip.querySelector<HTMLElement>('[data-story-target="'+rank+'"]');
    const row=strip.querySelector<HTMLElement>('.cg-story-steps')!;
    if(item){
      const rect=item.getBoundingClientRect(),bounds=row.getBoundingClientRect();
      if(rect.left<bounds.left||rect.right>bounds.right)
        row.scrollLeft+=rect.left-bounds.left-Math.max(0,(bounds.width-rect.width)*.5);
    }
    strip.scrollTop=0;
  }
  function focus(rank?:number){
    if(rank&&ranks.includes(rank)&&!strip.querySelector('[data-story-target="'+rank+'"]'))render(rank);
    for(const el of strip.querySelectorAll<HTMLElement>('[data-story-target]')){
      el.setAttribute('aria-pressed',String(Number(el.dataset.storyTarget)===rank));
    }
    if(rank){
      strip.querySelector('input')!.value=String(rank);
      reveal(rank);
    }
  }
  const jump=()=>{
    const input=strip.querySelector('input')!;
    if(!input.value||!input.reportValidity())return;
    open(input.valueAsNumber);
  };
  strip.onkeydown=e=>{
    if(e.key==='Enter'&&e.target instanceof HTMLInputElement){e.preventDefault();jump();}
  };
  strip.onclick=e=>{
    const target=e.target as Element;
    const page=target.closest<HTMLElement>('[data-order-pos]');
    if(page)render(Number(page.dataset.orderPos));
    if(target.closest('[data-story-jump]'))jump();
    if(target.closest('[data-story-next]'))open(Math.min(next,scenes.length));
  };
  function neighbours(rank:number){
    const s=scenes[rank-1];
    if(!s)return '';
    const go=(to:number,name:string)=>'<button type="button" data-story-target="'+to+'" '+(scenes[to-1]?'':'disabled')+'>'+name+'</button>';
    const links=causes.filter(e=>e.to===s.id||e.from===s.id).map(e=>{
      const before=e.to===s.id;
      const other=all.get(before?e.from:e.to)!;
      const title=other.rank?go(other.rank,'第 '+other.rank+' 幕 · '+esc(other.title)+' ›'):esc(other.title);
      return '<div><b>'+(before?'前因':'后续')+' · '+causeLabel(e.note).replace(/前因$/,'')+'</b>'+title+
        (e.note?'<small>'+esc(e.note)+'</small>':'')+'</div>';
    });
    return '<section class="cg-story-nav"><div>'+go(rank-1,'‹ 上一幕')+'<b>第 '+rank+' 幕</b>'+go(rank+1,'下一幕 ›')+'</div>'+
      links.join('')+'</section>';
  }
  function preview(rank:number){
    const s=scenes[rank-1];
    if(!s)return '';
    return '<div class="cg-detailbar"><button data-act="back">‹ '+t('wlBack')+'</button><b>原作顺位 · '+phase(rank)+'</b></div>'+
      '<h3>第 '+rank+' 幕 · '+esc(s.title)+'</h3><div class="cg-when">'+
      (rank>=next?'等待剧情触发，未排定日期。查看不会推进本局。':'当前图中无明确对应，仅查看原作。')+'</div>'+
      '<p style="white-space:pre-line">'+esc(s.summary)+'</p><div class="cg-line">'+esc(s.source||'')+'</div>'+neighbours(rank);
  }
  render(q?ranks[0]:Math.min(next,scenes.length));
  return {focus,preview,neighbours,first:(rank:number)=>mapped.get(rank)?.[0],has:(rank:number)=>ranks.includes(rank)};
}
