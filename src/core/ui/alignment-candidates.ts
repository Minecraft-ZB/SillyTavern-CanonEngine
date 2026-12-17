import type { StoryCase, StoryContext } from './alignment-review';
import type { OverviewNode } from './overview-model';

// Adjacent scenes can interleave. Compare against every established anchor,
// so several one-scene steps cannot conceal a larger reversal.
const overlap=1;
export function rankConflict(aIndex:number,aRank:number,bIndex:number,bRank:number){
  return (aIndex-bIndex)*(aRank-bRank)<0 && Math.abs(aRank-bRank)>overlap;
}

/** Find possible scenes, not a verdict. Search the whole eligible book locally,
 * including optional stories. Date proximity and a similar title aren't evidence.
 * Keep a compact, ordered neighbourhood even when the wording has changed. */
function words(text:string) {
  const terms=new Set<string>();
  for(const token of text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]) {
    if(token.length<2) continue;
    if(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(token)){
      const chars=Array.from(token);
      for(let i=1;i<chars.length;i++) terms.add(chars[i-1]+chars[i]);
    } else terms.add(token);
  }
  return terms;
}

export function candidateIndex(c:StoryContext){
  const ahead=typeof c.lookahead==='number'&&Number.isFinite(c.lookahead)&&c.lookahead>0?Math.floor(c.lookahead):0;
  const base=c.original.filter(n=>n.phase!=='next' && n.phase!=='pending' &&
    (!n.rank || n.phase==='before' || n.phase==='done') && /^(ref|pack):/.test(n.id));
  let future:OverviewNode[]=[];
  if(ahead>0){
    const seen=new Set(base.map(n=>n.id));
    const pool=c.original.filter(n=>!!n.rank && /^(ref|pack):/.test(n.id) && !seen.has(n.id) &&
      (n.phase==='next' || n.phase==='pending'));
    const nexts=pool.filter(n=>n.phase==='next').sort((a,b)=>a.rank!-b.rank!);
    const pendings=pool.filter(n=>n.phase==='pending').sort((a,b)=>a.rank!-b.rank!);
    future=[...nexts,...pendings].slice(0,ahead);
  }
  const refs=[...base,...future].sort((a,b)=>(a.rank??Infinity)-(b.rank??Infinity));
  const byId=new Map(refs.map(n=>[n.id,n]));
  const order=refs.filter(n=>n.rank);
  const byRank=new Map(order.map(n=>[n.rank!,n]));
  const index=new Map<string,OverviewNode[]>();
  for(const n of refs){
    const terms=words([n.title.slice(0,120),n.summary.slice(0,700),c.sources?.get(n.id)?.slice(0,700)].join(' '));
    for(const term of terms){
      if(!index.has(term))index.set(term,[]);
      index.get(term)!.push(n);
    }
  }
  // Only reliable, already established correspondence constrains the rank.
  // A keyword suggestion may nominate a candidate but cannot close the search.
  const lock=({link:l}:StoryCase)=>l.kind==='match'||l.kind==='partial'||l.kind==='diverged'?l.original?.rank:undefined;
  const lower:number[]=[],upper:number[]=[];
  let from=0,to=Infinity;
  for(let i=0,j=c.played.length-1;i<c.played.length;i++,j--){
    from=Math.max(from,lock(c.played[i])??0);
    to=Math.min(to,lock(c.played[j])??Infinity);
    lower[i]=from?Math.max(1,from-overlap):0;
    upper[j]=Number.isFinite(to)?Math.min(order.at(-1)?.rank??to,to+overlap):0;
  }
  const bounds=(i:number)=>({minRank:lower[i]||undefined,maxRank:upper[i]||undefined});

  function choose(positions:number[],neighbours:number[],check:boolean,include:string[]){
    const max=check?22:16;
    if(refs.length<=max)return refs;
    const selected=new Set<OverviewNode>();
    const add=(n?:OverviewNode)=>{if(n && selected.size<max)selected.add(n)};
    for(const id of include)add(byId.get(id));
    const lo=lower[positions[0]],hi=upper[positions.at(-1)!];
    const nearby=order.filter(n=>(!lo||n.rank!>=lo)&&(!hi||n.rank!<=hi));
    // Reserve room for every target before adding a whole neighbourhood.
    // Keep stable IDs and the reason for nominating a scene off the wire.
    const allowed=(n:OverviewNode|undefined,i:number):n is OverviewNode=>!!n&&(!n.rank||
      ((!lower[i]||n.rank>=lower[i])&&(!upper[i]||n.rank<=upper[i])));
    const nominations=positions.map(i=>{
      const {link,preferred=[]}=c.played[i];
      const ids=link.original?[...preferred,link.original.id]:preferred;
      return ids.map(id=>byId.get(id)).filter(n=>allowed(n,i));
    });
    for(const scenes of nominations)add(scenes[0]);
    const best=new Map<OverviewNode,number>();
    for(const pos of positions){
      const {link,excerpt,followup=''}=c.played[pos],p=link.play;
      const scores=new Map<OverviewNode,number>();
      function score(text:string,scale:number){
        for(const t of words(text)){
          const scenes=index.get(t);
          if(!scenes||scenes.length>Math.max(10,refs.length*.3))continue;
          const weight=scale*Math.log(1+refs.length/scenes.length);
          for(const n of scenes)if(allowed(n,pos)) scores.set(n,(scores.get(n)||0)+weight);
        }
      }
      score(p.title.slice(0,120)+' '+p.summary.slice(0,500),2);
      score(excerpt.slice(0,1000),1);
      score(followup.slice(0,1000),.5);
      // Keep rare matches for individual events, not just one dominant topic.
      const ranked=[...scores].sort((a,b)=>b[1]-a[1]||Number(!!b[0].rank)-Number(!!a[0].rank));
      add((ranked.find(([n])=>n.rank)??ranked[0])?.[0]);
      for(const [n,weight] of ranked.slice(0,6))best.set(n,Math.max(best.get(n)||0,weight));
    }
    for(const scenes of nominations)for(const n of scenes)add(n);
    add(byRank.get(lo));add(byRank.get(hi));
    if(nearby.length<=max-4)for(const n of nearby)add(n);
    const alternatives=[...best].sort((a,b)=>b[1]-a[1]);
    for(const [n] of alternatives.slice(0,3))add(n);
    for(const i of neighbours){
      const id=c.played[i].link.original?.id;
      if(id)add(byId.get(id));
    }
    const related=new Set([...selected].map(n=>n.id));
    for(const e of c.causes){
      if(related.has(e.to))add(byId.get(e.from));
      if(related.has(e.from))add(byId.get(e.to));
    }
    for(const n of [...selected])if(n.rank){
      add(byRank.get(n.rank-1));add(byRank.get(n.rank+1));
    }
    for(const [n] of alternatives)add(n);
    // Without a textual hit or anchor, prefer the ends of the current interval.
    // Lack of a retrieval hit never justifies declaring an interlude.
    for(let i=0;i<nearby.length&&selected.size<max;i++){
      add(nearby[i]);add(nearby[nearby.length-i-1]);
    }
    return [...selected].sort((a,b)=>(a.rank??Infinity)-(b.rank??Infinity));
  }
  return {bounds,choose};
}
