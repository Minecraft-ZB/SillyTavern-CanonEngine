import {expect,it} from 'vitest';
import {originalCandidates,sequenceCandidates} from '../../src/hosts/sillytavern/atlas-original';
import {arrange,lineAudit,lineBook,linePrompt} from '../../src/hosts/sillytavern/atlas-sequence';
import {referenceDraft} from '../../src/hosts/sillytavern/atlas-line-editor';
import type {Block,Item} from '../../src/hosts/sillytavern/atlas-pipeline';
import type {Unit} from '../../src/hosts/sillytavern/atlas-source';

const clear=()=>false;
const unit=(body:string,title='第一章 雾港'):Unit=>({
  refs:[{book:'潮汐表',uid:'78',title,part:1}],body,hash:'port',lane:'历史任务',keys:[]
});
const sailor:Item={kind:'person',name:'船长',text:'船长出海。',quote:'船长出海。',keys:['船长'],
  people:[],place:'',condition:'',day:null,time:'',result:''};
const base:Block={items:[sailor],model:'mock',approved:false,reviewed:true,skip:'',issues:[]};
const story=[
  '[章节事件列表]','1. 主线事件：码头送行','2. 主线事件：南岸相逢','[章节终止条件]','到达南岸。',
  ':: 主线事件1：码头送行 ::','> 事件概况','- 第1天 07:00 船长出海。','- 雾港送别船队。',
  '> 执行引导','- 只用于排版的内容','---',':: 主线事件2：南岸相逢 ::',
  '> 事件概况','- 水手说：“如果明天下雨，我会留在船上。”','- 友人在岸边迎接船长。'
].join('\n');

it('recovers numbered source scenes once, with continuous quotations, independent of the manual picker and the extraction cache',()=>{
  const u=unit(story),cache={port:{...base}};
  const before=JSON.stringify(cache),book=lineBook([u],cache,null,clear);
  expect(book.lines.map(x=>x.name)).toEqual(['码头送行','南岸相逢']);
  expect(book.lines[0]).toMatchObject({day:1,time:'07:00',route:true});
  expect(book.lines[0].story).toContain('雾港送别船队');
  expect(book.lines.every(x=>x.quote&&u.body.includes(x.quote))).toBe(true);
  expect(JSON.stringify(linePrompt(book,1,undefined,48000))).not.toContain('只用于排版');
  const entries=arrange(book,{});
  expect(lineAudit(book,entries)).toContain('提纲补入 2 幕');
  const d=referenceDraft('雾港',book,entries);
  expect(d.proof[entries[0].row.id].quote).toBe(book.lines[0].quote);
  expect(originalCandidates([u],cache,null,clear).list).toEqual([]);
  expect(JSON.stringify(cache)).toBe(before);
  const bulk=lineBook([u],{port:{...base,approved:true,bulkApproved:true}},null,clear);
  expect(bulk.parts).toEqual(book.parts);
  const [first,second]=entries;
  const edited={...first.row,edited:true,title:'手动更正'};
  const refreshed=arrange(bulk,{},[edited],[second.row.id]);
  expect(refreshed.find(x=>x.row.id===first.row.id)?.row.title).toBe('手动更正');
  expect(refreshed.find(x=>x.row.id===second.row.id)?.omit).toBe(true);
});

it('preserves detailed accepted events in a companion chapter and adds only missing scenes',()=>{
  const u=unit(story,'第二章 [伴星] 船长');
  const existing={...sailor,kind:'history' as const,name:'船长离开旧码头',result:'离港'};
  const cache={port:{...base,items:[existing]}};
  const book=lineBook([u],cache,null,clear);
  expect(book.lines.map(x=>x.name)).toEqual(['船长离开旧码头','南岸相逢']);
  expect(book.lines[1].story).toContain('伴星');
  expect(book.timing.every(t=>t.side)).toBe(true);
  expect(originalCandidates([u],cache,null,clear).list.map(x=>x.row.title)).toEqual(['船长离开旧码头']);
});

it('never recovers manually edited, omitted, isolated or gated material',()=>{
  const u=unit(story);
  for(const change of [{edited:true,bulkApproved:true},{approved:true},{omitted:true},{deleted:true},{reviewed:false},
    {items:[sailor,{...sailor,exclude:true}]}]){
    expect(sequenceCandidates([u],{port:{...base,...change}},null,clear).list).toEqual([]);
  }
  expect(lineBook([u],{port:base},null,()=>true).lines).toEqual([]);
  expect(lineBook([{...u,gate:{manual:'待核对'}}],{port:base},null,clear).lines).toEqual([]);
  expect(lineBook([unit(story,'[支线]雾港')],{port:base},null,clear).lines).toEqual([]);
});

it('refuses non-numbered hints, branch options, hidden variable conditions and duplicate list entries',()=>{
  const candidates=(body:string)=>lineBook([unit(body)],{port:base},null,clear).lines.map(l=>l.name);
  expect(candidates('1. 原作剧情：离港\n2. 原作剧情：靠岸')).toEqual(['离港','靠岸']);
  expect(candidates('1. 支线事件：走私\n主线事件：出海')).toEqual([]);
  expect(candidates('1. 主线事件：夜航\n:: 主线事件1：夜航 ::\n> 事件概况\n若玩家选择夜航，船长出海。')).toEqual([]);
  expect(candidates('1. 主线事件：选项A\n2. 主线事件：结局B')).toEqual([]);
  expect(candidates('[支线]\n1. 主线事件：夜航')).toEqual([]);
  expect(candidates('1. 主线事件：夜航\n> 事件概况\n船长出海。\n> 触发条件：好感达到 20')).toEqual([]);
  const locked={...sailor,kind:'quest' as const,name:'夜航',condition:'好感度达到 20'};
  expect(lineBook([unit('1. 主线事件：夜航\n> 事件概况\n船长出海。')],{port:{...base,items:[locked]}},null,clear).lines).toEqual([]);
  expect(candidates('1. 主线事件：夜航\n<% if(getvar("stat_data.夜航")) { %>秘密<% } %>')).toEqual([]);
  expect(candidates('1. 主线事件：夜航\n> 事件概况\n{{getvar::stat_data}}')).toEqual([]);
});
