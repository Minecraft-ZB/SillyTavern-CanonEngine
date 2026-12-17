import {expect,it} from 'vitest';
import {classifyStory,drivesStory,sameWorld} from '../../src/core/runtime/story-class';
import {makeOrder,orderProgress,stepKey,orderCue,validateOrder} from '../../src/core/runtime/original-order';
import type {OriginalEvent,OriginalOrder} from '../../src/core/runtime/types';
import {inspectRows} from '../../src/hosts/sillytavern/original-order-source';
import {lineBook} from '../../src/hosts/sillytavern/atlas-sequence';
import {previewLine} from '../../src/hosts/sillytavern/atlas-alignment';
import {classifyEntries,chapterOrder} from '../../src/hosts/sillytavern/atlas-order';
import {referenceDraft} from '../../src/hosts/sillytavern/atlas-line-editor';
import {chatOnlyWorld} from '../../src/hosts/sillytavern/world-draft';
import type {Unit} from '../../src/hosts/sillytavern/atlas-source';
import {item,type Cache} from '../../src/hosts/sillytavern/atlas-pipeline';
import {makeEngine} from './fake';

const row=(title:string):OriginalEvent=>({id:title,title,summary:'船只进入了内港。',source:'港口 · #1 · 第 1 段',timeNote:'日期 · AI 推定',tick:10});
const unit=(title:string,hash='h'):Unit=>({hash,body:'船只进入了内港。',refs:[{title,book:'港口',uid:'1',part:1}],lane:'历史任务',keys:[]});

it('separates actions in a chapter, optional quests and quoted works in the same source',()=>{
  const src={heading:'第三章 主线与支线',body:'主线事件1：作家写下《新航线》\n支线任务：送信\n书中情节：海上决斗'};
  const kind=(title:string)=>classifyStory(row(title),src).kind;
  expect(['作家写下《新航线》','送信','海上决斗'].map(kind)).toEqual(['main','side','fiction']);
  expect(classifyStory(row('《新航线》第五章'),{heading:'主线剧情',body:''}).kind).toBe('main');
  expect(classifyStory(row('巡逻'),{heading:'角色故事',body:''}).kind).toBe('side');
  expect(classifyStory(row('Lost'),{heading:'An in-universe novel',body:''}).kind).toBe('fiction');
  expect(classifyStory(row('The old crew'),{heading:'Backstory',body:''}).kind).toBe('past');
  expect(classifyStory(row('未知')).kind).toBe('unknown');
});

it('matches a cited section without using locked or ambiguous text',()=>{
  const rows=[row('失踪')],u=unit('世界内的小说');
  const raw=structuredClone(rows);
  expect(inspectRows(rows,[u]).get('失踪')!.kind).toBe('fiction');
  for(const units of [[{...u,gate:{manual:'尚未开放'}}],[u,unit('另一章','j')],[]]){
    expect(inspectRows(rows,units).get('失踪')).toMatchObject({kind:'unknown',reason:expect.stringContaining('仅据已有摘要')});
  }
  expect(rows).toEqual(raw);
});

it('leaves a legacy start, restart, evidence key and rank intact even when a novel is the next row',()=>{
  const a=row('渡海'),b={...row('退潮'),editNote:'游戏内虚构小说中的退潮，非实际事件。'};
  const rows=[a,b],order:OriginalOrder={version:1,startId:b.id,ids:[a.id,b.id],restart:'keep'};
  const snapshot=JSON.stringify([rows,order]),key=stepKey(b,order);
  expect(inspectRows(rows,[unit('第一章')]).get(b.id)?.kind).toBe('fiction');
  validateOrder(rows,order);
  const p=orderProgress(rows,order,[]);
  expect(p.at).toBe(1);
  expect(orderCue(rows,order,p,{tick:10,player:'退潮',names:[],recent:''}).note).toBe('');
  expect(stepKey(b,order)).toBe(key);
  expect(sameWorld(a,b)).toBe(false);
  expect(JSON.stringify([rows,order])).toEqual(snapshot);
  expect(makeOrder(rows)?.ids).toEqual([a.id]);
});

it('classifies editable copies after paid results, preserves manual edits and excludes readings from playable events',()=>{
  const cache:Cache={};
  const units=['第一章','第二章 支线','人物往事','世界内的小说','零散记述'].map((heading,i)=>{
    const hash='key'+i;
    const name=['入港','海鸟','早年出航','暴雨','无名氏'][i];
    const u=unit(heading,hash);
    u.body=name+'，船只进入了内港。';u.refs[0].uid=String(i);
    cache[hash]={items:[item({kind:'history',name,text:u.body,quote:name,result:'到达码头。'})],model:'local',reviewed:true,approved:true,issues:[],skip:''};
    return u;
  });
  const book=lineBook(units,cache,null,()=>false);
  const original=JSON.stringify([cache,book,units]);
  const {entries}=previewLine(book,cache,{});
  classifyEntries(book,entries);
  expect(entries).toHaveLength(5);
  const kinds=entries.map(e=>e.row.story?.kind);
  expect(kinds.sort()).toEqual(['fiction','main','past','side','unknown']);
  const main=entries.find(e=>e.row.story?.kind==='main')!;
  const side=entries.find(e=>e.row.story?.kind==='side')!;
  expect(chapterOrder(book,cache,entries)).toEqual([main.row.id]);
  expect(entries.filter(e=>drivesStory(e.row))).toEqual([main]);
  const d=referenceDraft('灯塔',book,entries);
  expect(d.world.events.map(e=>e.title)).toEqual(['入港']);
  expect(d.world.sources.filter(s=>s.id.startsWith('story_'))).toHaveLength(4);
  expect(()=>referenceDraft('灯塔',book,[side])).toThrow(/主线/);
  side.row.story={kind:'main',manual:true,reason:'作者选定'};side.row.edited=true;
  const reopened=previewLine(book,cache,{},[side.row]).entries;
  classifyEntries(book,reopened);
  expect(reopened.find(e=>e.row.id===side.row.id)?.row.story).toEqual(side.row.story);
  expect(chapterOrder(book,cache,reopened)).toContain(side.row.id);
  expect(JSON.stringify([cache,book,units])).toBe(original);
});

it('does not invalidate review versions on preview or identical confirmation',async()=>{
  const {engine,model}=makeEngine();
  await engine.bind(chatOnlyWorld(),{startTick:120,mode:'new'});
  await engine.reconcile('test',{allowModel:false});
  const c=engine.campaign()!,rows=[row('渡海')],order=makeOrder(rows)!;
  await engine.setOriginalLine(rows,c,['reserved'],order);
  const calls=model.calls.length,version=c.originalVersion;
  inspectRows(c.originalLine!,[unit('支线')]);
  await engine.setOriginalOrder(structuredClone(order),c);
  expect(c.originalVersion).toBe(version);
  expect(c.originalOmissions).toEqual(['reserved']);
  rows[0].story={kind:'main',reason:'章节'};
  await engine.setOriginalLine(rows,c,undefined,order);
  expect(c.originalReviewVersion).toBe(version);
  expect(c.originalVersion).toBe(version!+1);
  await engine.setOriginalLine(rows,c,[],order);
  expect(c.originalVersion).toBe(version!+2);
  // Clearing an unrelated omission ID does not touch before/done or referenced scenes.
  expect(c.originalReviewVersion).toBe(version);
  expect(c.originalOmissions).toBeUndefined();
  await engine.setOriginalLine(rows,c,undefined,null);
  expect(c.originalReviewVersion).toBeUndefined();
  expect(model.calls.length).toBe(calls);
});
