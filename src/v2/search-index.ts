import type { LedgerRecord } from '../core';

export type SearchRecord = Pick<LedgerRecord,'sequence'|'recordId'|'occurrences'>;
export const normalize = (s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const noise = new Set('一个 一下 一个 一起 没有 他们 你们 我们 自己 什么 这个 那个 有点 还是 可以 只是 他的 她的 我的 你的 这样 那样 起来 出来 然后 觉得 怎么 已经 感觉 时候 这里 那里 刚才 转身 不会 面前 说着 直接 看到 才能'.split(' '));
export function tokens(s:string) {
  const result = new Set<string>();
  // Never join across punctuation or a masked name.
  for(const part of s.normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u)){
    const points = Array.from(part);
    for(let i=1;i<points.length;i++){
      const k=points[i-1]+points[i];
      if(!noise.has(k) && !/[的了着是就也都么吧吗啊呢那这把被还在又]/u.test(k)) result.add(k);
    }
  }
  return [...result];
}

// Stable projection shared by the database reader and the in-page verifier.
// Secrets, API settings and raw chat messages never enter the search store.
export function searchRows(records:SearchRecord[]) {
  return records.flatMap(record=>(record.occurrences||[]).filter(e=>e.visibility.mode!=='secret').map(e=>({
    id:e.occurrenceId,seq:record.sequence, source:record.recordId,
    body:JSON.stringify([e.title,e.account,e.origin,e.time.lo,e.time.hi,e.actors,e.affected,e.locations,
      e.visibility.mode,e.visibility.knower_ids,e.causes,e.refPhrases,e.outcome,
      e.channel||'in_person',!!e.anonymous,!!e.unverified,e.channelNote||'']),
    keys:tokens([e.title,e.account,...e.refPhrases,e.channelNote||''].join(' ')).sort()
  }))).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
}
export interface IndexResponse { scope:string; proof:string; count:number; hits:string[]; revision:number; }
