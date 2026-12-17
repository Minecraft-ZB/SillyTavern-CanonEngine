import {describe,expect,it} from 'vitest';
import {reviewBooks} from '../../src/hosts/sillytavern/alignment-books';
import {reviewEvidence,sourcePassages,type CaseInfo} from '../../src/core/runtime/alignment-evidence';
import type {OverviewNode} from '../../src/core/ui/overview-model';
import type {StoryCase} from '../../src/core/ui/alignment-review';

const source='山间来信 · #7 · 第 1 段';
const one:OverviewNode={id:'ref:1',title:'山门送信',summary:'信差把王宫的信交给守卫，一行人抵达山门。',rank:1,phase:'done',source,caption:''};
const two:OverviewNode={...one,id:'ref:2',title:'到达渡口',summary:'船夫解开绳索，渡船驶向北岸。',rank:2,phase:'next'};
const text='信差把王宫的信交给守卫，一行人抵达山门。穿过石桥，古铜风铃忽然发出清脆的声音。船夫解开绳索，渡船驶向北岸。';

describe('AI 核对的相关原文与变化证据',()=>{
  it('limits excerpts to the identified part, unlocked anchored neighbours and past scenes',async()=>{
    const extra=await reviewBooks({lanes:[{side:'pack',id:'order',title:'剧情',nodes:[one,two,
      {...one,id:'ref:x',source:'山间来信 · #8 · 第 1 段'},{...one,id:'ref:y',source:'山间来信 · #9 · 第 1 段'}]}],edges:[]},
      async()=>({card:'different',title:'岛',books:[{name:'山间来信',role:'角色主书',selected:true}],
        load:async()=>({entries:{7:{uid:7,content:text},8:{uid:8,disable:true,content:text},9:{uid:9,content:'https://invalid.example/ '+text}}})}));
    expect(extra.books?.size).toBe(1);
    expect(extra.sourceWarning).toBeTruthy();
    const map=sourcePassages([one,two],extra.books);
    expect(map.get(one.id)?.map(x=>x.text).join('')).toContain('古铜风铃');
    expect(map.get(one.id)?.map(x=>x.text).join('')).not.toContain('驶向北岸');
    expect(map.has(two.id)).toBe(false);
    expect(sourcePassages([{...one,source:'其他书'}],extra.books).size).toBe(0);
  });
  it('pairs a character change with a later consequence without changing the original, or billing for a mere mention',()=>{
    const played:StoryCase[]=[],info=new Map<string,CaseInfo>();
    function add(i:number,summary:string){
      const id='play:'+i;
      const play={id,title:summary,summary,caption:''};
      played.push({link:{play,index:i,ai:true,kind:'aside',reason:''},excerpt:summary});
      info.set(id,{floor:2*i,actors:['guide','courier'],ordinal:i,facts:[]});
    }
    add(1,'The courier lost the power of flight in a storm.');
    add(2,'The courier drank tea.');
    for(let n=3;n<24;n++)add(n,'The guide rested by a tree.');
    const before=reviewEvidence([one],played,info).inspect(0);
    add(24,'The guide delivered the letter instead of the courier after the storm.');
    const ev=reviewEvidence([one],played,info);
    const now=ev.inspect(0,{playId:'play:1',playStamp:'a',reviewed:before.reviewed,kind:'aside',reason:''});
    expect(now.hints).toContain('后文出现新的实际后果');
    expect(now.relatedIds).toEqual(['play:24']);
    expect(played[0].followup).toContain('instead of the courier');
    expect(ev.inspect(1).hints).toEqual([]);
    expect(ev.inspect(0).reviewed).toBe(now.reviewed);
  });
});
