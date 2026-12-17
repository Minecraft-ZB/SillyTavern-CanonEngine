import type { OverviewData } from '../../core';
import { booksForCard, cardKey, scanBooks, type BookSet } from './atlas-source';

const fallback='部分世界书原文无法安全定位，这些幕沿用已保存的摘要。';
/** A provenance label alone cannot authorize reading an arbitrary file.
 * Resolve only sources still attached to this card/chat through the existing
 * scanner. Never include disabled, conditional or quarantined text. */
export async function reviewBooks(data:OverviewData,resolve:()=>Promise<BookSet>=booksForCard){
  const wanted=new Set(data.lanes.filter(l=>l.side==='pack').flatMap(l=>l.nodes
    .filter(n=>n.source&&n.phase!=='pending'&&n.phase!=='next'&&/ · #.+ · 第 \d+ 段$/.test(n.source))
    .map(n=>n.source!)));
  if(!wanted.size)return {};
  try{
    const set=await resolve(),sources=new Map<string,string>();
    const books=set.books.filter(b=>b.role!=='玩家身份'&&b.role!=='全局'&&[...wanted].some(s=>s.startsWith(b.name+' · #')))
      .map(b=>({...b,selected:true}));
    const scan=await scanBooks({...set,books},new AbortController().signal);
    if(resolve===booksForCard&&cardKey()!==set.card)throw Error();
    for(const unit of scan.units){
      if(unit.gate)continue;
      const body=unit.body;
      if(/<\s*\/?\s*(?:script|style|iframe|updatevariable|jsonpatch|status|think|reasoning|analysis)\b|<%|\{\{|[$]\{|(?:bearer\s+|sk-|ghp_)[\w-]{10}|https?:\/\/|\x60\x60\x60/i.test(body))continue;
      for(const ref of unit.refs){
        const label=ref.book+' · #'+ref.uid+' · 第 '+ref.part+' 段';
        if(wanted.has(label))sources.set(label,body);
      }
    }
    return {books:sources,sourceWarning:sources.size<wanted.size?fallback:undefined};
  }catch{return {sourceWarning:fallback};}
}
