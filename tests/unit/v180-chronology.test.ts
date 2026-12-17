import {expect,it} from 'vitest';
import {lineBook,linePrompt,lineAnswer,arrange,lineAudit,type LineBook,type PartMap} from '../../src/hosts/sillytavern/atlas-sequence';
import {sequenceCandidates,originalCandidates} from '../../src/hosts/sillytavern/atlas-original';
import type {Unit} from '../../src/hosts/sillytavern/atlas-source';
import type {Cache,Item} from '../../src/hosts/sillytavern/atlas-pipeline';

const origin={y:624,m:5,d:23};
const clear=()=>false;
const day=(t:number)=>Math.floor(t/1440);
function material(){
  const units:Unit[]=[],cache:Cache={};
  const add=(hash:string,title:string,items:(Partial<Item>&{name:string})[],body='')=>{
    const rows:Item[]=items.map(x=>({kind:'history',quote:x.name,text:x.name,result:'已结束',people:[],keys:[x.name],place:'',condition:'',day:null,time:'',...x}));
    const u:Unit={hash,refs:[{book:'港口档案',title,part:1,uid:hash}],body:body||rows.map(r=>r.quote).join('。'),lane:'历史任务',keys:[]};
    units.push(u);cache[hash]={model:'mock',reviewed:true,approved:false,issues:[],skip:'',items:rows};
    return u;
  };
  return {units,cache,add,build:()=>lineBook(units,cache,origin,clear)};
}
const answer=(id:number,day=0,cause=0,time='08:00')=>({id,day,time,cause,why:'前因有记录',merge:0});
function plan(book:LineBook,produce=(id:number)=>answer(id)){
  const result:PartMap={};
  for(const [i,g] of book.groups.entries())result[book.parts[i+1]]=lineAnswer(JSON.stringify({reviews:g.map(x=>produce(x.id))}),book,i+1);
  return result;
}

it('collects chapter beats separately, retaining their prerequisites without admitting branches or gates',()=>{
  const {units,cache,add,build}=material();
  const quest=(condition:string,name:string):Item=>({kind:'quest',condition,name,quote:name,text:name,result:'',keys:['封印'],people:[],place:'',day:null,time:''});
  add('a','主线事件',[quest('原作进程·议会同意','交出权杖'),quest('进入本章','见到王子'),quest('若玩家选择逃跑','条件秘密'),
    quest('原作进程·好感达到 50','门槛秘密'),quest('持有钥匙','钥匙秘密')]);
  add('b','第二章',[quest('原作进程','被锁秘密')]).gate={manual:'锁'};
  add('c','第三章',[quest('原作进程','待审秘密')]);cache.c.reviewed=false;
  add('d','第四章',[quest('原作进程','隔离秘密')]);
  const before=JSON.stringify(cache);
  const blocked=(id:string)=>id==='d';
  const candidates=sequenceCandidates(units,cache,origin,blocked);
  expect(candidates.list.map(c=>c.row.title)).toEqual(['交出权杖','见到王子']);
  expect(candidates.list[0].row.summary).toContain('议会同意');
  expect(originalCandidates(units,cache,origin,clear).list).toHaveLength(0);
  const book=lineBook(units,cache,origin,blocked);
  expect(book.lines).toHaveLength(2);
  expect(JSON.stringify(linePrompt(book,1,undefined,48000))).not.toContain('秘密');
  expect(build().lines).toHaveLength(3);
  expect(JSON.stringify(cache)).toBe(before);
});

it('repairs a missing time quote, rejects invented rows and avoids copying an overview into event causes',()=>{
  const {add,build}=material();
  for(let i=1;i<=4;i++)add('h'+i,'第'+i+'章',[{name:'事件'+i},{name:'后续'+i},{name:'尾声'+i}]);
  const b=build(),main=b.groups.map((_,i)=>answer(i+1,i,i));
  const raw=JSON.stringify({reviews:[...main,answer(99)]}).replaceAll('08:00"','08:00');
  const rows=lineAnswer(raw,b,1);
  expect(rows.rows).toHaveLength(3);expect(rows.missing).toBe(0);
  const entries=arrange(b,{[b.parts[0]]:{rows:main,missing:0},[b.parts[1]]:rows});
  expect(entries.filter(x=>x.reason.includes('照搬'))).toHaveLength(3);
  expect(entries.every(x=>!x.row.causeId)).toBe(true);
  expect(()=>lineAnswer(raw.slice(0,-4),b,1)).toThrow();
  const input=JSON.parse(linePrompt(b,1,{rows:main,missing:0},48000)[1].content);
  expect(input.plan[0][0]).toBe('G1');expect(input.events[0].id).toBe(1);
});

it('converts years using the story calendar, preserves explicit dates and rejects links reversing past and present',()=>{
  const {add,build}=material();
  add('s','城市历史',[{name:'第二次水灾',quote:'百姓乘船撤离。'},{name:'北门之役',quote:'守军胜利。'},{name:'故城调查',quote:'调查员提及二十年前的账本。'}],
    '### 第二次水灾（二十年前）\n百姓乘船撤离。\n### 北门之役（三年前）\n守军胜利。\n调查员提及二十年前的账本。');
  add('t','旧卷',[{name:'海峡发现',quote:'200 years ago, sailors discovered the strait.'}]);
  add('a','第一章',[{name:'发现回忆'},{name:'陨石坠落'},{name:'第0天 10:00 返回港口'}]);
  const b=build(),saved=plan(b,id=>id===6?answer(id,-200,5):answer(id,id===1?-20:id===2?-3:0));
  const rows=arrange(b,saved),row=(k:string)=>rows.find(e=>e.row.title===k)!.row;
  expect(day(row('第二次水灾').tick)).toBe(-7305);
  expect(day(row('北门之役').tick)).toBe(-1096);
  expect(day(row('海峡发现').tick)).toBe((Date.UTC(424,4,23)-Date.UTC(624,4,23))/86400000);
  expect(day(row('故城调查').tick)).toBe(0);
  expect(day(row('陨石坠落').tick)).toBe(-200);
  expect(row('陨石坠落').causeId).toBeUndefined();
  expect(row('第0天 10:00 返回港口').tick).toBe(600);
});

it('keeps chapter order through a missed batch, checks local day offsets and never treats order itself as a causal link',()=>{
  const {add,build}=material();
  add('p2','v3.0 P2：回港',[{name:'三日后探望',quote:'三日后，船长探望伤员。'}]);
  add('p1','v3.0 P1：回港',Array.from({length:32},(_,i)=>({name:'轮机记录 '+i+' 号'})));
  const b=build(),saved=plan(b,id=>answer(id,1,id===32?33:0));
  expect(b.groups.map(g=>g.length)).toEqual([32,1]);
  expect(b.lines[32].name).toBe('三日后探望');
  delete saved[b.parts[2]];
  saved[b.parts[0]]={rows:[answer(1,1),answer(2,-7300)],missing:0};
  const events=arrange(b,saved);
  expect(day(events.at(-1)!.row.tick)).toBe(4);
  expect(events.every(e=>!e.row.causeId)).toBe(true);
  expect(events.at(-1)!.reason).toContain('三日后');
});

it('reuses an unchanged chapter by content, rebases its links and never links to a removed event',()=>{
  const {units,add,build}=material();
  add('b','第二章',[{name:'到达港口'},{name:'市长接待'}]);
  const b=build(),saved=plan(b,id=>answer(id,id,id-1));
  add('a','第一章',[{name:'领取任务'}]);
  const more=build();
  expect(more.parts[0]).not.toBe(b.parts[0]);
  expect(more.parts[2]).toBe(b.parts[1]);
  const entries=arrange(more,saved);
  expect(entries.filter(e=>e.state==='ai')).toHaveLength(2);
  expect(entries.find(e=>e.row.title==='市长接待')?.row.causeId).toBe(b.list[0].row.id);
  const second=plan(more,id=>answer(id,id,id-1));
  units.pop();
  const first=arrange(build(),second).find(e=>e.row.title==='到达港口')!;
  expect(first.state).toBe('ai');expect(first.row.causeId).toBeUndefined();
});

it('rejects cross-chapter numbering collisions while preserving exact causal references',()=>{
  const {add,build}=material();
  add('a','第一章',[{name:'船主1',people:['船主1']}]);
  add('b','第二章',[{name:'船主10',people:['船主10']}]);
  add('c','第三章',[{name:'货物抵达',text:'船主10已将货物运达。'}]);
  const b=build(),rows=arrange(b,plan(b,id=>answer(id,id,id-1)));
  expect(rows[1].row.causeId).toBeUndefined();
  expect(rows[1].reason).toContain('缺少共同人物');
  expect(rows[2].row.causeId).toBe(rows[1].row.id);
});

it('fits an illustrated 1,800-event book in the default budget with complete detail groups',()=>{
  const {add,build}=material();
  for(let i=1;i<=90;i++)add('u'+i,'第'+i+'章 · 灯塔的守卫',Array.from({length:20},(_,j)=>({
    name:'守卫从东塔到西塔的第'+i+'区第'+j+'次交接记录',
    text:'守卫遵循港口规定，查验船票，清点物资。'.repeat(15),people:['守卫']
  })));
  const b=build(),guide={rows:b.groups.map((_,i)=>({...answer(i+1),why:'沿用上一章'.repeat(15)})),missing:0};
  const source=new Set<number>();
  for(let i=0;i<b.parts.length;i++){
    const messages=linePrompt(b,i,guide,47000);
    expect(JSON.stringify(messages).length).toBeLessThanOrEqual(47000);
    const parsed=JSON.parse(messages[1].content);
    if(i)parsed.events.forEach((e:any)=>source.add(e.id));
    else expect(parsed.chapters).toHaveLength(90);
  }
  expect(source.size).toBe(1800);
});

it('keeps an oversized book navigable by giving a bounded summary for every group and keeping complete details',()=>{
  const {add,build}=material();
  for(let i=1;i<=300;i++)add('u'+i,'第'+i+'章 · 百年航迹',Array.from({length:24},(_,j)=>({name:'第'+i+'批次航行日志中的第'+j+'条风浪记录'})));
  const b=build(),outline=linePrompt(b,0,undefined,47000);
  const groups=JSON.parse(outline[1].content).chapters;
  expect(groups).toHaveLength(300);
  expect(groups.every((g:any,i:number)=>g[0]===i+1)).toBe(true);
  expect(JSON.stringify(outline).length).toBeLessThanOrEqual(47000);
  const guide=plan(b); // Resolve IDs as in the detail worker, no model or database.
  expect(Object.values(guide).flatMap(p=>p.rows)).toHaveLength(7200);
  for(const k of [1,150,300]){
    const input=JSON.parse(linePrompt(b,k,undefined,47000)[1].content);
    expect(input.events).toHaveLength(24);
    expect(input.events.at(-1).id).toBe(k*24);
  }
});

it('flags uncovered chapters and missing causes privately, skips omitted, excluded and gated content even in counts',()=>{
  const {add,cache,build}=material();
  add('a','主线剧情',[{name:'举起宝珠',kind:'quest',condition:'原作进程·议会同意'}]);
  add('b','第二章 · 遗漏',[]);
  add('c','第三章 · 已排除秘密',[{name:'秘密航行'}]);cache.c.omitted=true;
  add('d','第四章 · 已排除待审秘密',[]);cache.d.omitted=true;cache.d.reviewed=false;
  add('e','第五章 · 一项排除秘密',[{name:'秘密航行',exclude:true}]);
  add('f','第六章 · 受限秘密',[]).gate={manual:'锁'};
  const book=build(),entries=arrange(book,plan(book)),audit=lineAudit(book,entries);
  expect(book.lines).toHaveLength(1);expect(book.locked).toBe(1);expect(book.pending).toBe(0);
  expect(book.safe.map(u=>u.hash)).toEqual(['a','b','e']);
  expect(audit).toContain('第二章 · 遗漏');
  expect(audit).toContain('举起宝珠');
  expect(audit).not.toContain('秘密');
  expect(entries[0].row.summary).not.toContain('请核对');
  expect(entries[0].row.causeId).toBeUndefined();
});

it('aligns a well-supported duplicate without hiding either angle and ignores a spurious merge',()=>{
  const {add,build}=material();
  const people=['旅人','城主'];
  add('a','梗概',[{name:'旅人与城主合力解除诅咒',people}]);
  add('b','另一份记录',[{name:'城主与旅人合力解除遗迹诅咒',people},{name:'船只在南岸启航',people}]);
  const book=build(),saved=plan(book);
  for(const row of saved[book.parts[1]].rows){
    row.day=row.id;
    if(row.id>1)row.merge=1;
  }
  const entries=arrange(book,saved);
  expect(entries.every(e=>!e.omit)).toBe(true);
  expect(entries.map(e=>day(e.row.tick))).toEqual([1,1,3]);
});
