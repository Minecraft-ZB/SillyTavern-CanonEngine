import {expect,it} from 'vitest';
import {chronology,storySection} from '../../src/hosts/sillytavern/atlas-chronology';
import {linearBeat,originalCandidates,sequenceCandidates} from '../../src/hosts/sillytavern/atlas-original';
import {arrange,lineAnswer,lineBook,linePrompt,type PartMap} from '../../src/hosts/sillytavern/atlas-sequence';
import {chapterOrder,extractChapterTag} from '../../src/hosts/sillytavern/atlas-order';
import {recoverScenes} from '../../src/hosts/sillytavern/atlas-scene-recovery';
import {reconcileEvents} from '../../src/hosts/sillytavern/atlas-reconcile';
import {item,type Cache,type Item} from '../../src/hosts/sillytavern/atlas-pipeline';
import type {Unit} from '../../src/hosts/sillytavern/atlas-source';
import type {DropRecord} from '../../src/hosts/sillytavern/atlas-ledger';
import {sha256,type OriginalEvent} from '../../src/core';

const origin={y:624,m:5,d:23};
const clear=()=>false;
const dayOf=(t:number)=>Math.floor(t/1440);

function mkUnit(hash:string,title:string,body:string,refsExtra:Unit['refs']=[]):Unit{
  return {hash,body,keys:[],lane:'历史任务',refs:[{book:'群岛志',uid:hash,title,part:1},...refsExtra]};
}
function mkItem(fields:Partial<Item>&{name:string}):Item{
  return item({kind:'history',text:fields.name,quote:fields.quote??fields.name,result:'完成',
    condition:'',day:null,time:'',people:[],keys:[fields.name],place:'',...fields});
}

it('chronology separates framed referencedTimes from occurrence timing and recognizes universal chapter markers',()=>{
  // Framed inside item.text (not item.name): must go to referencedTimes, NOT timing
  const body='守卫巡视塔楼。他在翻阅旧册时回忆起三年前的暴雪。';
  const u=mkUnit('u1','第一章 塔楼',body);
  const framed=mkItem({name:'塔楼巡视',text:'守卫巡视塔楼，阅读档案后回忆起三年前的暴雪。',quote:'守卫巡视塔楼。'});
  const c1=chronology(u,framed,origin);
  expect(c1.timing).toBeUndefined();
  expect(c1.referencedTimes).toHaveLength(1);
  expect(c1.referencedTimes[0]).toMatchObject({label:'三年前',daysBefore:1096,role:'flashback_content'});

  // Framed artifact age in text window
  const u2=mkUnit('u2','第一章 仓库','检查员查阅二十年前的封条。');
  const art=mkItem({name:'核验封条',text:'检查员查阅二十年前的封条。',quote:'检查员查阅二十年前的封条。'});
  const c2=chronology(u2,art,origin);
  expect(c2.timing).toBeUndefined();
  expect(c2.referencedTimes[0]).toMatchObject({label:'二十年前',role:'artifact_age'});

  // Unframed past event still becomes hard timing
  const u3=mkUnit('u3','编年史','三年前港口遭遇飓风。');
  const past=mkItem({name:'港口飓风',text:'三年前港口遭遇飓风。',quote:'三年前港口遭遇飓风。'});
  const c3=chronology(u3,past,origin);
  expect(c3.timing).toMatchObject({before:1096,label:'三年前'});
  expect(c3.referencedTimes).toEqual([]);

  // Universal 上/中/下篇, 前/后篇, 上/中/下卷, Prologue/Epilogue
  const dummy=mkItem({name:'开场',quote:'开场'});
  for(const t of ['风暴上篇','风暴中篇','风暴下篇','序曲前篇','序曲后篇','上卷','Prologue','Epilogue']){
    expect(storySection(mkUnit('x',t,'开场'))).toBe(true);
  }
  const p1=chronology(mkUnit('p1','第一章 上篇','开场'),dummy,origin);
  const p2=chronology(mkUnit('p2','第一章 下篇','开场'),dummy,origin);
  expect(p1.stage).toBe(1);expect(p2.stage).toBe(1);
  expect(p1.part).toBeLessThan(p2.part);
  expect(chronology(mkUnit('pr','Prologue','开场'),dummy,origin).stage).toBe(0);
  expect(chronology(mkUnit('ep','Epilogue','开场'),dummy,origin).stage).toBe(9999);
});

it('linearBeat ignores conditional words inside dialogue quotes, keeps condition strict, emits DropRecord, and keeps multi-source refs',()=>{
  const u=mkUnit('u1','第一章 起航','船长说：“如果明天下雨，我们若留港便修补船帆。” 随后下令整队。',
    [{book:'附录',uid:'a9',title:'第一章 起航',part:1}]);
  const spoken=mkItem({kind:'quest',name:'整队出发',condition:'原作进程·本章起点',
    text:'船长说：“如果明天下雨，我们若留港便修补船帆。” 随后下令整队。',
    quote:'如果明天下雨，我们若留港便修补船帆。'});
  expect(linearBeat(spoken,u)).toBe(true);

  const bracketSpoken=mkItem({kind:'quest',name:'水手回应',condition:'原作进程·整队出发',
    text:'水手回答：「否则我会选择留守。」众人继续登船。',quote:'否则我会选择留守。'});
  expect(linearBeat(bracketSpoken,u)).toBe(true);

  // Condition itself remains strict
  const branchCond=mkItem({kind:'quest',name:'分支',condition:'原作进程·如果玩家同意',
    text:'众人登船。',quote:'随后下令整队。'});
  expect(linearBeat(branchCond,u)).toBe(false);

  // Unquoted narrative condition remains strict
  const branchText=mkItem({kind:'quest',name:'分支正文',condition:'原作进程·本章起点',
    text:'如果选择另一条路线则绕行。',quote:'随后下令整队。'});
  expect(linearBeat(branchText,u)).toBe(false);

  // DropRecord reporting + multi-source refs preservation
  const uPending=mkUnit('uP','第二章','内容');
  const uLocked={...mkUnit('uL','第三章','内容'),gate:{manual:'锁'}};
  const uDup=mkUnit('uD','第一章 副本','如果明天下雨，我们若留港便修补船帆。');
  const badQuote=mkItem({kind:'history',name:'缺引文',text:'内容',quote:'不存在的引文'});
  const cache:Cache={
    u1:{items:[spoken,branchCond,badQuote],reviewed:true,approved:false,issues:[],skip:'',model:'m'},
    uP:{items:[],reviewed:false,approved:false,issues:[],skip:'',model:'m'},
    uL:{items:[],reviewed:true,approved:false,issues:[],skip:'',model:'m'},
    uD:{items:[spoken],reviewed:true,approved:false,issues:[],skip:'',model:'m'},
  };
  const drops:DropRecord[]=[];
  const res=sequenceCandidates([u,uPending,uLocked,uDup],cache,origin,clear,d=>drops.push(d));
  expect(res.list).toHaveLength(1);
  expect(res.list[0].refs).toHaveLength(2);
  expect(drops.map(d=>d.code).sort()).toEqual(['duplicate_id','invalid','linear_beat_rejected','locked','pending']);

  // Single-source unit omits refs key; originalCandidates also reports drops
  const uSingle=mkUnit('uS','第一章','船只入港。');
  const hist=mkItem({kind:'history',name:'入港',text:'船只入港。',quote:'船只入港。'});
  const cSingle:Cache={uS:{items:[hist],reviewed:true,approved:false,issues:[],skip:'',model:'m'}};
  const singleRes=originalCandidates([uSingle],cSingle,origin,clear);
  expect('refs' in singleRes.list[0]).toBe(false);
});

it('sequence step=0 skips memory interval in mixed group, prefers non-memory centers, and keeps current scenes attached',()=>{
  // Build a group with 1 memory flashback + 1 present scene
  const mem=mkItem({kind:'quest',name:'三年前的往事',condition:'原作进程·本章起点',
    text:'三年前的往事令人难忘。',quote:'三年前的往事令人难忘。',result:'记住教训'});
  const now=mkItem({kind:'quest',name:'码头集合',condition:'原作进程·三年前的往事',
    text:'船队在码头集合准备出发。',quote:'船队在码头集合准备出发。',result:'整装待发'});
  const u=mkUnit('u1','第一章 启程',mem.quote+'。'+now.quote);
  const cache:Cache={u1:{items:[mem,now],reviewed:true,approved:false,issues:[],skip:'',model:'m'}};
  const book=lineBook([u],cache,origin,clear);
  expect(book.lines[0].memory).toBe(true);
  expect(book.lines[0].interval?.before).toBe(1096);
  // Step 0 detailed list omits memory interval.before when group has a present scene
  const msg=linePrompt(book,0,undefined,48000);
  const chapters=JSON.parse(msg[1].content).chapters;
  expect(chapters[0][2][0][1]).toBeNull();
  // Step 0 summary fallback skips memory anchor when group has a present scene
  const small=linePrompt(book,0,undefined,700);
  const sumChapters=JSON.parse(small[1].content).chapters;
  expect(String(sumChapters[0][1])).not.toContain('D-1096');

  // Pure-memory group still keeps its memory anchor
  const uMemOnly=mkUnit('um','前传',mem.quote);
  const bMem=lineBook([uMemOnly],{um:{items:[mem],reviewed:true,approved:false,issues:[],skip:'',model:'m'}},origin,clear);
  expect(JSON.parse(linePrompt(bMem,0,undefined,48000)[1].content).chapters[0][2][0][1]).toBe(-1096);

  // current-rescued scene with offset between -30 and -1 stays attached (not marked 保留旧事时间)
  const vis=mkItem({kind:'quest',name:'进入往昔幻境',condition:'原作进程·本章起点',
    text:'进入记忆幻境看到三年前的街景。',quote:'进入记忆幻境看到三年前的街景。',result:'找到线索'});
  // Make sure unframed relative triggers interval.before so `current` actually fires
  const visRaw=mkItem({kind:'quest',name:'幻影再现',condition:'原作进程·本章起点',
    text:'三年前的幻影重现，进入幻境后发现线索。',quote:'三年前的幻影重现，进入幻境后发现线索。',result:'找到线索'});
  const uV=mkUnit('uv','第二章 幻境',visRaw.quote+'。'+now.quote);
  const cV:Cache={uv:{items:[visRaw,now],reviewed:true,approved:false,issues:[],skip:'',model:'m'}};
  const bV=lineBook([uV],cV,origin,clear);
  const saved:PartMap={
    [bV.parts[0]]:{rows:[{id:1,day:-100,time:'09:00',cause:0,why:'本章',merge:0}],missing:0},
    [bV.parts[1]]:lineAnswer(JSON.stringify({reviews:[
      {id:1,day:-105,time:'09:00',cause:0,why:'推断为当下行动',merge:0},
      {id:2,day:-100,time:'10:00',cause:0,why:'集合',merge:0},
    ]}),bV,1),
  };
  const arranged=arrange(bV,saved);
  expect(vis.name).toBeTruthy();
  expect(arranged[0].reason).not.toContain('保留旧事时间');
  expect(arranged[0].reason).toContain('保留当前行动时间');

  // Thread centers prefer non-memory group over pure-memory group
  const memGroup=mkUnit('mg','第三章 P1',mem.quote);
  const liveGroup=mkUnit('lg','第三章 P2',now.quote+'船队启航。');
  const bC=lineBook([memGroup,liveGroup],{
    mg:{items:Array.from({length:32},(_,k)=>mkItem({kind:'quest',name:'三年前的往事'+k,condition:'原作进程·本章起点',quote:mem.quote,text:mem.quote})),reviewed:true,approved:false,issues:[],skip:'',model:'m'},
    lg:{items:[now,mkItem({kind:'quest',name:'船队启航',condition:'原作进程·码头集合',quote:'船队启航。',text:'船队启航。'})],reviewed:true,approved:false,issues:[],skip:'',model:'m'},
  },origin,clear);
  // 2 groups in same thread: group 1 is pure-memory (-5000), group 2 is present (-100)
  expect(bC.groups.length).toBeGreaterThanOrEqual(2);
  const savedC:PartMap={
    [bC.parts[0]]:{rows:[{id:1,day:-5000,time:'08:00',cause:0,why:'回忆组',merge:0},{id:2,day:-100,time:'08:00',cause:0,why:'当下组',merge:0}],missing:0},
  };
  const arrC=arrange(bC,savedC);
  expect(dayOf(arrC.find(e=>e.row.title==='船队启航')!.row.tick)).toBe(-100);
});

it('extractChapterTag parses tolerant tags and chapterOrder avoids blind-deleting single-detail overview or majority history',()=>{
  expect(extractChapterTag('<Story_v1.2_Part_3>')).toEqual({stage:10002,part:3,release:true,overview:false});
  expect(extractChapterTag('<Story_v2.0_Brief\n')).toEqual({stage:20000,part:0,release:true,overview:true});
  expect(extractChapterTag('第三章 下篇')).toEqual({stage:3,part:3,release:false,overview:false});
  expect(extractChapterTag('Chapter 4 Part 2')).toEqual({stage:4,part:2,release:false,overview:false});

  // 1 isolated non-overlapping detail does NOT wipe overview; 1 overlapping detail DOES
  const uBrief=mkUnit('ub','第一章 梗概','远洋航行与灯塔风暴');
  const uDet=mkUnit('ud','第一章 详情','船员领取罗盘');
  const uBrief2=mkUnit('ub2','第二章 梗概','夜袭北港防线');
  const uDet2=mkUnit('ud2','第二章 详情','夜袭北港防线，守军火炮还击并守住灯塔。');
  // 1 routed quest + 2 unnumbered history in same chapter -> history MUST be kept, except overlapping title
  const uMix=mkUnit('um','第三章 混排','码头报到。货仓清点。灯塔巡夜。港口码头报到完成。');
  const cache:Cache={
    ub:{items:[mkItem({name:'远洋航行与灯塔风暴'})],reviewed:true,approved:false,issues:[],skip:'',model:'m'},
    ud:{items:[mkItem({name:'船员领取罗盘'})],reviewed:true,approved:false,issues:[],skip:'',model:'m'},
    ub2:{items:[mkItem({name:'夜袭北港防线',text:'简述夜袭北港防线。',quote:'夜袭北港防线'})],reviewed:true,approved:false,issues:[],skip:'',model:'m'},
    ud2:{items:[mkItem({name:'夜袭北港防线',text:'守军火炮还击并守住灯塔。',quote:'夜袭北港防线'})],reviewed:true,approved:false,issues:[],skip:'',model:'m'},
    um:{items:[
      mkItem({kind:'quest',name:'码头报到',condition:'原作进程·本章起点'}),
      mkItem({kind:'history',name:'货仓清点'}),
      mkItem({kind:'history',name:'灯塔巡夜'}),
      mkItem({kind:'history',name:'码头报到',text:'港口码头报到完成。',quote:'港口码头报到完成。'}),
    ],reviewed:true,approved:false,issues:[],skip:'',model:'m'},
  };
  const book=lineBook([uBrief,uDet,uBrief2,uDet2,uMix],cache,null,clear);
  const entries=arrange(book,{});
  const drops:DropRecord[]=[];
  const ids=chapterOrder(book,cache,entries,undefined,d=>drops.push(d));
  const titles=ids.map(id=>entries.find(e=>e.row.id===id)!.row.title);
  expect(titles).toContain('远洋航行与灯塔风暴');
  expect(titles).toContain('船员领取罗盘');
  expect(titles.filter(t=>t==='夜袭北港防线')).toHaveLength(1);
  expect(titles.filter(t=>t==='码头报到')).toHaveLength(1);
  expect(titles).toEqual(expect.arrayContaining(['码头报到','货仓清点','灯塔巡夜']));
  expect(drops.some(d=>d.code==='overview_covered'&&d.title==='夜袭北港防线')).toBe(true);
  expect(drops.some(d=>d.code==='routed_superseded'&&d.title==='码头报到')).toBe(true);
});

it('recoverScenes handles unindexed chapters, dialogue quotes with 如果, and whole-chapter 0-beat recovery',()=>{
  const body=[
    '## 事件 1：晨雾启航',
    '> 事件概况',
    '船长说：“如果起风，我们就升帆。” 船队驶离港口。',
    '## 事件 2：正午靠岸',
    '> 事件概况',
    '船队抵达南岸码头。',
  ].join('\n');
  const u=mkUnit('ur','第五章 航渡',body);
  const i1=mkItem({kind:'quest',name:'晨雾启航',condition:'原作进程·本章起点',
    text:'船长说：“如果起风，我们就升帆。” 船队驶离港口。',quote:'船队驶离港口。',result:'离港'});
  const i2=mkItem({kind:'quest',name:'正午靠岸',condition:'原作进程·晨雾启航',
    text:'船队抵达南岸码头。',quote:'船队抵达南岸码头。',result:'靠岸'});
  const cache:Cache={ur:{items:[i1,i2],reviewed:true,approved:false,issues:[],skip:'',model:'m'}};
  const book=lineBook([u],cache,null,clear);
  // Simulate empty entries (whole chapter 0 scenes in line)
  const drops:DropRecord[]=[];
  const recovered=recoverScenes(book,cache,[],[],[],d=>drops.push(d));
  expect(recovered.map(e=>e.row.title)).toEqual(['晨雾启航','正午靠岸']);
  expect(recovered[0].row.tick).toBe(480);
  expect(recovered[1].row.tick).toBe(481);
  expect(recovered[0].reason).toContain('无目录但标题编号完整');
  expect(drops).toEqual([]);
});

it('reconcileEvents merges true cross-source duplicates, separates same-title conflicts, and links character profile clues',()=>{
  const ev=(p:Partial<OriginalEvent>&{id:string;title:string;source:string;summary:string}):OriginalEvent=>({
    tick:480,timeNote:'日期 · AI 推定',story:{kind:'main',reason:'主线'},...p,
  });
  const rows:OriginalEvent[]=[
    ev({id:'ref_a',title:'北港灯塔保卫战',source:'主线书 · #1 · 第 1 段',summary:'原作参考（原作进程·起点）\n船长与领航员在北港灯塔击退海盗并修复核心光源，守住航道。'}),
    ev({id:'ref_b',title:'北港灯塔保卫战',source:'章节梗概 · #9 · 第 1 段',summary:'船长与领航员在北港灯塔击退海盗并守住航道。'}),
    // Same title but completely different summary & different stage -> must NOT merge
    ev({id:'ref_c',title:'北方防线保卫战上篇',source:'主线书 · #2 · 第 1 段',summary:'第一幕：船长在北方防线部署岗哨，成功守住前沿。'}),
    ev({id:'ref_d',title:'北方防线保卫战下篇',source:'主线书 · #3 · 第 1 段',summary:'第二幕：船长在北方防线遭遇强敌，最终击退敌人。'}),
    // Same title, unrelated summary -> must NOT merge by title alone
    ev({id:'ref_e',title:'港口集会',source:'杂记 · #4 · 第 1 段',summary:'商队在广场举行春季木材拍卖会。'}),
    ev({id:'ref_f',title:'港口集会',source:'日记 · #5 · 第 1 段',summary:'渔民在海岸边祭奠失踪的远洋船员。'}),
    // Character profile clue matching ref_a -> linkedProfileIds, NOT merged as duplicate, eligible=false
    ev({id:'ref_p',title:'领航员：北港灯塔往事',source:'人物档案 · #10 · 第 1 段',
      summary:'领航员曾在北港灯塔与船长并肩击退海盗并修复核心光源。',story:{kind:'past',reason:'人物档案'}}),
  ];
  const drops:DropRecord[]=[];
  const res=reconcileEvents(rows,{onDrop:d=>drops.push(d)});
  const lighthouse=res.find(e=>e.id==='ref_a')!;
  expect(lighthouse).toBeTruthy();
  expect(lighthouse.sources.map(s=>s.id)).toEqual(['ref_a','ref_b']);
  expect(lighthouse.corroboratingRefs.some(c=>c.id==='ref_b')).toBe(true);
  expect(lighthouse.linkedProfileIds).toEqual(['ref_p']);
  expect(drops.some(d=>d.stage==='reconcile'&&d.code==='reconciled_duplicate'&&d.id==='ref_b')).toBe(true);
  // Profile stays separate and ineligible
  expect(res.find(e=>e.id==='ref_p')?.eligible).toBe(false);
  // Upper/lower parts remain separate with conflict recorded
  const up=res.find(e=>e.id==='ref_c')!,dn=res.find(e=>e.id==='ref_d')!;
  expect(up&&dn&&up!==dn).toBe(true);
  expect(up.conflicts.some(c=>c.field==='ordinal')).toBe(true);
  // Same title with unrelated summary remains separate
  expect(res.find(e=>e.id==='ref_e')).toBeTruthy();
  expect(res.find(e=>e.id==='ref_f')).toBeTruthy();
});

it('preserves lineBook.parts and ref_* ID stability across unchanged inputs',()=>{
  const u=mkUnit('stable','第一章 起航','船长登船。船队出发。');
  const i1=mkItem({name:'登船',quote:'船长登船。',text:'船长登船。'});
  const i2=mkItem({kind:'quest',name:'出发',condition:'原作进程·登船',quote:'船队出发。',text:'船队出发。'});
  const cache:Cache={stable:{items:[i1,i2],reviewed:true,approved:false,issues:[],skip:'',model:'m'}};
  const b1=lineBook([u],cache,origin,clear);
  const b2=lineBook([u],cache,origin,clear);
  expect(b1.key).toBe(b2.key);
  expect(b1.parts).toEqual(b2.parts);
  const expectedId0='ref_'+sha256(JSON.stringify([i1.name,i1.text,i1.result,i1.day,i1.time])).slice(0,24);
  const expectedId1='ref_'+sha256(JSON.stringify([i2.name,i2.text,i2.result,i2.day,i2.time,i2.condition])).slice(0,24);
  expect(b1.list[0].row.id).toBe(expectedId0);
  expect(b1.list[1].row.id).toBe(expectedId1);
  const version=['story-order-v2',[origin.y,origin.m,origin.d]];
  const fps=b1.lines.map(({id:_,...line},idx)=>sha256(JSON.stringify([b1.list[idx].row.id,line])));
  const expectedKey=sha256(JSON.stringify([version,fps,[],[2]]));
  expect(b1.key).toBe(expectedKey);
  expect(b1.parts[0]).toBe(sha256(JSON.stringify([expectedKey,0])));
});
