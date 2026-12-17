import {it,expect} from 'vitest';
import {mappedClock} from '../../src/hosts/sillytavern/card-map';
import {contentHashOf,transcriptHash} from '../../src/hosts/sillytavern/st';
import {storyForReview,narrativeIdentity} from '../../src/hosts/sillytavern/story';
import {originalCandidates} from '../../src/hosts/sillytavern/atlas-original';
import {chatOnlyWorld} from '../../src/hosts/sillytavern/world-draft';
import {timelineData,validatePackText} from '../../src/core';
import {possibleRevisions} from '../../src/hosts/sillytavern/atlas-pipeline';
import {makeEngine} from './fake';

it('holds changed source material with matching quotes out of bulk dispatch without carrying over approvals',()=>{
  const a='one quoted string',b='second exact matching quote';
  const cache={original:{items:[{quote:a},{quote:b}],approved:true}} as any;
  const u={hash:'changed',body:a+b} as any;
  expect([...possibleRevisions([u],cache)]).toEqual(['changed']);
  expect([...possibleRevisions([{...u,body:a}],cache)]).toEqual([]);
  expect([...possibleRevisions([{...u,hash:'original'}],cache)]).toEqual([]);
  expect(cache.changed).toBeUndefined();
});
it('recognizes completed nested illustrations, preserving old selected swipe hashes and genuine edits',()=>{
  const scene='甲。\n乙。',pic='<bbi_image><nl>云</nl><characters>甲</characters><size>640</size></bbi_image>\n';
  const raw='甲。\n'+pic+'乙。';
  const id={vid:'a'},old=contentHashOf('gm','A',raw,'');
  expect(narrativeIdentity(raw)).toBe(scene);
  expect(transcriptHash('gm','A',raw,'',id)).toBe(contentHashOf('gm','A',scene,''));
  expect(transcriptHash('gm','A',raw,'',id,old)).toBe(old);
  expect(transcriptHash('gm','A',raw.replace('云','雨'),'',id,old)).toBe(old);
  expect(transcriptHash('gm','A',raw+'改','',id,old)).not.toBe(old);
  expect(transcriptHash('gm','A',raw,'',{...id,vid:'b'})).not.toBe(old);
  for(const suffix of ['<bbi_image>broken','<bbi_image><story_scene>乙</story_scene></bbi_image>','<bbi_image>'+pic+'</bbi_image>'])
    expect(narrativeIdentity(scene+suffix)).toBe(scene+suffix);
});
it('keeps options and removes only a complete MVU protocol footer from review',()=>{
  const patch='<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>',options='<selection><font>走</font></selection>';
  expect(storyForReview('正文'+patch+options+'<StatusPlaceHolderImpl/>')).toBe('正文'+options);
  for(const raw of ['正文'+patch+'正文二','正文<UpdateVariable>1</UpdateVariable>','正文<UpdateVariable>'])
    expect(storyForReview(raw)).toBe(raw);
});
it('reads only the selected clock and falls back on conflicting or stale variables',()=>{
  const stat_data:any={世界:{当前时间:'新历624年5月24日 11:45'}};
  const msg={swipes:['a','b'],swipe_id:1,mes:'b',variables:[{stat_data:{}},{stat_data}]};
  const ctx={chat:[msg,{is_user:true}]};
  expect(mappedClock(ctx)).toBe('624-5-24 11:45');
  expect(mappedClock(ctx,undefined,1)).toBeUndefined();
  expect(mappedClock(ctx,{clock:'off'} as any)).toBeUndefined();
  stat_data.world={time:'624-05-24 12:00'};
  expect(mappedClock(ctx)).toBeUndefined();
  expect(mappedClock(ctx,{clock:'/world/time'} as any)).toBe('624-5-24 12:00');
  delete stat_data.world;
  msg.mes='edited';expect(mappedClock(ctx)).toBeUndefined();
  msg.mes='b';stat_data.世界.当前时间='624-02-31 25:00';expect(mappedClock(ctx)).toBeUndefined();
});
it('adds only cited, reviewed, unconditional events to a separate original lane without replay or model calls',async()=>{
  const event={kind:'history',name:'渡口封闭',text:'镇长关闭渡口',result:'渡船停开',quote:'镇长关闭渡口',condition:'',time:'',day:null,keys:[],people:[],place:''};
  const units=['a','b','c','d','e'].map(hash=>({hash,refs:[{book:'book',uid:hash,title:'渡口',part:1}],body:event.quote,lane:'综合' as const,keys:[],gate:hash==='b'?{} as any:undefined}));
  const cache:any={};
  for(const u of units)cache[u.hash]={items:[event,{...event,condition:'如果失守'},{...event,kind:'quest'},{...event,quote:'无依据'}],issues:[],approved:false,reviewed:u.hash!=='c'};
  const snapshot=JSON.stringify(cache);
  const res=originalCandidates(units,cache,null,k=>k==='d');
  expect(res).toMatchObject({pending:2,locked:1,invalid:2});
  expect(res.list).toHaveLength(1);
  expect(res.list[0].confirmed).toBe(false);
  expect(JSON.stringify(cache)).toBe(snapshot);
  const s=chatOnlyWorld();expect(validatePackText(s).ok).toBe(true);
  expect(validatePackText(s.replace('ce_chat_only_v1','unknown_empty')).ok).toBe(false);
  const {engine}=makeEngine();
  await engine.bind(s,{startTick:480,mode:'new'});
  await engine.reconcile('offline',{allowModel:false});
  const c=engine.campaign()!,before=JSON.stringify([c.packHash,c.manifest,c.ledgerRecords,c.interpretations]);
  await engine.setOriginalLine([res.list[0].row],c);
  const view=timelineData(engine);
  expect(view.pack?.nodes.map(n=>n.title)).toEqual(['渡口封闭']);
  expect(view.current?.nodes).toHaveLength(0);
  expect(JSON.stringify([c.packHash,c.manifest,c.ledgerRecords,c.interpretations])).toBe(before);
  await expect(engine.setOriginalLine([],structuredClone(c))).rejects.toThrow();
  await engine.setOriginalLine([],c);
  expect(timelineData(engine).pack?.nodes).toHaveLength(0);
});
