import type { OverviewNode } from './overview-model';

/** Half-open intervals in a lane's own sequence. No conversion to game time. */
export type Span = {lo:number;hi:number};
export const spanSize = (s:Span)=>s.hi-s.lo;
export function boundedSpan(n:number,lo:number,width:number):Span{
  const length=Math.min(n,Math.max(1,Math.round(width)));
  const start=Math.max(0,Math.min(n-length,Math.round(lo)));
  return {lo:start,hi:start+length};
}
export function zoomSpan(total:number,s:Span,slots:number,scale:number,pivot=.5){
  const k=Math.max(0,Math.min(pivot,1));
  const width=Math.max(slots,Math.round(spanSize(s)*scale));
  return boundedSpan(total,s.lo+k*(spanSize(s)-width),width);
}

/** No paging limit. Prefer nearby source boundaries but never drop a scene
 * to make a group fit. Each successive tap reaches a smaller interval. */
export function groupSpans(nodes:OverviewNode[],window:Span,capacity:number):Span[]{
  const parts:Span[]=[];
  const count=Math.min(spanSize(window),Math.max(2,Math.floor(capacity)));
  let lo=window.lo;
  for(let left=count;left>0;left--){
    const step=(window.hi-lo)/left;
    let hi=lo+Math.round(step);
    if(left>1&&step>1){
      const radius=Math.floor(step*.45);
      for(let i=0;i<=radius;i++){
        const near=[hi-i,hi+i].find(index=>index>lo&&index<=window.hi-left+1&&
          nodes[index].chapter!==nodes[index-1].chapter);
        if(near!==undefined){hi=near;break;}
      }
    }
    hi=Math.max(lo+1,Math.min(hi,window.hi-left+1));
    parts.push({lo,hi});
    lo=hi;
  }
  return parts;
}
