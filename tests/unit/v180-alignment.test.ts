import {expect,it} from 'vitest';
import {alignment,previewLine} from '../../src/hosts/sillytavern/atlas-alignment';
import {arrange,lineAnswer,lineBook,type LineEntry,type PartMap} from '../../src/hosts/sillytavern/atlas-sequence';
import {item,type Cache} from '../../src/hosts/sillytavern/atlas-pipeline';
import type {Unit} from '../../src/hosts/sillytavern/atlas-source';
import type {OriginalLine} from '../../src/hosts/sillytavern/atlas-original';

const day=(e:LineEntry)=>Math.floor(e.row.tick/1440);
const scene=(entries:LineEntry[],title:string)=>entries.find(e=>e.row.title===title)!;
const times=(entries:LineEntry[])=>Object.fromEntries(entries.map(e=>[e.row.title,e.row.tick]));

function fixture(){
  const units:Unit[]=[],cache:Cache={};
  const dates=new Map<string,number>();
  function chapter(title:string,scenes:[string,number][],book='航海日志',body=scenes.map(([s])=>s).join('。')){
    const hash='c'+units.length;
    const items=scenes.map(([name,d])=>{
      dates.set(name,d);
      return item({name,text:name,quote:name,kind:'quest',condition:'原作进程·本章起点',
        keys:['航行'],people:['船长'],result:'完成'});
    });
    units.push({hash,body,keys:[],lane:'历史任务',refs:[{book,title,uid:hash,part:1}]});
    cache[hash]={items,model:'mock',skip:'',approved:false,reviewed:true,issues:[]};
  }
  function build(){
    const book=lineBook(units,cache,{y:624,m:5,d:23},()=>false);
    const answer=(id:number,name:string)=>({id,day:dates.get(name)!,time:'10:00',why:'按章节推定',cause:0,merge:0});
    const saved:PartMap={[book.parts[0]]:{rows:book.groups.map((g,i)=>answer(i+1,g[0].name)),missing:0}};
    book.groups.forEach((g,i)=>{
      const reviews=g.map(e=>answer(e.id,e.name));
      saved[book.parts[i+1]]=lineAnswer(JSON.stringify({reviews}),book,i+1);
    });
    const preview=(old:OriginalLine=[],omitted:string[]=[])=>previewLine(book,cache,saved,old,omitted);
    return {book,cache,saved,preview};
  }
  return {chapter,build};
}

it('moves the same book across chapters, keeps scene clocks, and recomputes the opening without drift',()=>{
  const {chapter,build}=fixture();
  chapter('第二章 离港',[['09:34 扬帆起航',-365],['驶向灯塔',-364]]);
  chapter('第一章 登船',[['领取船票',-368]]);
  chapter('第三章 靠岸',[['抵达外港',-357]]);
  const {book,cache,saved,preview}=build();
  const source=JSON.stringify([book,cache,saved]);
  const entries=arrange(book,saved),{canAnchor,align}=alignment(book,cache,entries);
  const first=scene(entries,'09:34 扬帆起航'),next=scene(entries,'抵达外港');
  expect(canAnchor(first)).toBe(true);
  expect(align(first,0)).toBe(4);
  expect(first.row.tick).toBe(9*60+34);
  expect(first.row.timeNote).toContain('时刻 · 原文');
  expect(day(scene(entries,'领取船票'))).toBe(-3);
  expect(day(scene(entries,'驶向灯塔'))).toBe(1);
  expect(day(next)).toBe(8);
  const before=structuredClone(entries);
  expect(align(first,0)).toBe(0);
  expect(entries).toEqual(before);
  expect(align(next,-2)).toBe(4);
  expect(first.row.openingDay).toBeUndefined();
  expect(day(first)).toBe(-10);
  const old=entries.map(e=>e.row);
  const reopened=preview(old);
  expect(times(reopened.entries)).toEqual(times(entries));
  expect(reopened.entries.map(day)).toEqual([-13,-10,-9,-2]);
  expect(preview(reopened.entries.map(e=>e.row)).entries).toEqual(reopened.entries);
  expect(JSON.stringify([book,cache,saved])).toBe(source);
});

it('protects explicit dates, old history, user edits and omissions during alignment and preview',()=>{
  const {chapter,build}=fixture();
  chapter('v1.0 P1 航行',[['甲板集合',-365],['三年前的风暴',-366],['童年旧事',-2200],
    ['离船时间',-364],['告别船员',-363],['第2天 11:30 抵达',-362]]);
  const {preview}=build();
  const original=preview().entries;
  const manual={...scene(original,'离船时间').row,edited:true,tick:6789,editNote:'手动修订'};
  const omitted=[scene(original,'告别船员').row.id];
  const {entries,controls}=preview([manual],omitted);
  const anchor=scene(entries,'甲板集合');
  const unchanged=entries.filter(e=>e!==anchor);
  expect(unchanged).toHaveLength(5);
  expect(day(scene(entries,'三年前的风暴'))).toBe(-1096);
  expect(scene(entries,'第2天 11:30 抵达').row.tick).toBe(2*1440+690);
  expect(scene(entries,'童年旧事').reason).toContain('保留旧事时间');
  expect(scene(entries,'离船时间').row).toEqual(manual);
  expect(scene(entries,'告别船员').omit).toBe(true);
  const before=structuredClone(unchanged);
  for(const e of unchanged){
    expect(controls.canAnchor(e)).toBe(false);
    expect(controls.align(e,9)).toBe(0);
  }
  expect(controls.align(anchor,0)).toBe(1);
  expect(unchanged).toEqual(before);
  expect(times(preview(entries.map(e=>e.row),omitted).entries)).toEqual(times(entries));
});

it('keeps other books, unnumbered entries and different numbering schemes separate',()=>{
  const {chapter,build}=fixture();
  chapter('第一章 起航',[['港口告别',-10]]);
  chapter('第一章 出海',[['远航告别',-10]],'远航日志');
  chapter('v1.0 P1 起航',[['灯塔亮起',-10]]);
  chapter('港口轶事',[['雨中送别',-10]]);
  const {preview}=build();
  const {entries,controls}=preview();
  expect(controls.canAnchor(scene(entries,'雨中送别'))).toBe(false);
  const other=scene(entries,'远航告别');
  expect(controls.align(scene(entries,'港口告别'),0)).toBe(1);
  expect(day(other)).toBe(-10);
  expect(day(scene(entries,'灯塔亮起'))).toBe(-10);
  expect(day(scene(entries,'雨中送别'))).toBe(-10);
  expect(controls.align(other,4)).toBe(1);
  expect(day(scene(entries,'港口告别'))).toBe(0);
  expect(times(preview(entries.map(e=>e.row)).entries)).toEqual(times(entries));
});

it('restores a previously aligned book before reapplying manual edits to its chosen opening',()=>{
  const {chapter,build}=fixture();
  chapter('第一章 起航',[['沿岸启程',-365],['远处雷鸣',-364]]);
  chapter('第二章 停泊',[['驶进港湾',-360]]);
  const {preview}=build();
  const {entries,controls}=preview();
  const anchor=scene(entries,'沿岸启程');
  controls.align(anchor,0);
  const old=entries.map(e=>e===anchor?{...e.row,edited:true,editNote:'手动修订',tick:480,title:'出发'}:e.row);
  const snapshot=structuredClone(old);
  const reopened=preview(old);
  const edit=scene(reopened.entries,'出发');
  expect(edit.row.tick).toBe(480);
  expect(edit.state).toBe('edited');
  expect(reopened.controls.canAnchor(edit)).toBe(false);
  expect(day(scene(reopened.entries,'远处雷鸣'))).toBe(1);
  expect(day(scene(reopened.entries,'驶进港湾'))).toBe(5);
  expect(preview(reopened.entries.map(e=>e.row)).entries).toEqual(reopened.entries);
  expect(old).toEqual(snapshot);
});

it('pulls back an isolated outlier between coherent chapters without moving clocks cited verbatim',()=>{
  const {chapter,build}=fixture();
  chapter('第一章 起航',[['离开外港',-320],['进梦境',-320],['12:34 破幻境',-197]]);
  chapter('第二章 靠岸',[['返回岸边',-319]]);
  const {preview}=build();
  const {entries,controls}=preview();
  const exit=scene(entries,'12:34 破幻境');
  controls.align(scene(entries,'离开外港'),0);
  expect(exit.row.tick).toBe(12*60+34);
  expect(day(scene(entries,'返回岸边'))).toBe(1);
  expect(times(preview(entries.map(e=>e.row)).entries)).toEqual(times(entries));
});

it('uses elapsed time between excerpts, ignoring a plan and keeping the next chapter in sequence',()=>{
  const {chapter,build}=fixture();
  chapter('第一章 起航',[['查看航图',-365],['拜访领航员',-365],['登上船舷',-365]],'航海日志',
    '查看航图。计划三天后重返外港。拜访领航员。已经过去两天。登上船舷。');
  chapter('第二章 归乡',[['远洋归来',-364]]);
  const {preview}=build();
  const {entries,controls}=preview();
  controls.align(scene(entries,'查看航图'),0);
  expect(day(scene(entries,'拜访领航员'))).toBe(0);
  expect(day(scene(entries,'登上船舷'))).toBe(2);
  expect(day(scene(entries,'远洋归来'))).toBe(3);
  expect(times(preview(entries.map(e=>e.row)).entries)).toEqual(times(entries));
});

it('keeps a former opening edit but replaces its marker on reselection',()=>{
  const {chapter,build}=fixture();
  chapter('第一章',[['启航',-2],['夜航',-1]]);
  const {entries,controls}=build().preview();
  const first=scene(entries,'启航'),later=scene(entries,'夜航');
  controls.align(first,0);
  first.row.edited=true;
  controls.align(later,5);
  expect(first.row.openingDay).toBeUndefined();
  expect(first.row.edited).toBe(true);
  expect(later.row.openingDay).toBe(5);
});

it('follows a unique release hint for supporting lore but does not move ambiguous records',()=>{
  const {chapter,build}=fixture();
  chapter('v1.0 P1 启航',[['海岸出发',-30]]);
  chapter('v1.1 P1 到港',[['海港抵达',-26]]);
  chapter('守卫记录',[['海港守卫换班',-1]]);
  chapter('灯塔轶闻',[['两位船主的传说',-1]]);
  const {entries,controls}=build().preview();
  const note=scene(entries,'海港守卫换班'),unclear=scene(entries,'两位船主的传说');
  note.reason='按 v1.1 正文推定';unclear.reason='可能在 v1.0 或 v1.1';
  controls.align(scene(entries,'海岸出发'),0);
  expect(day(note)).toBe(4);
  expect(day(unclear)).toBe(-1);
});

it('calibrates an overview that used the calendar year as days without replacing paid detail replies',()=>{
  const {chapter,build}=fixture();
  chapter('v1.0 P1 出发',[['雪港出发',-365]]);
  chapter('v2.0 P1 抵达',[['南方渡口',-340]]);
  chapter('v3.0 P1 改道',[['抵达船坞',-310]]);
  const {book,saved,preview}=build();
  const base=preview();
  base.controls.align(scene(base.entries,'雪港出发'),0);
  const old=base.entries.map(e=>e.row);
  saved[book.parts[0]].rows.forEach((r,i)=>r.day=i===2?-3:624);
  const untouched=JSON.stringify(saved);
  const again=preview(old);
  expect(times(again.entries)).toEqual(times(base.entries));
  expect(again.entries.every(e=>e.reason.includes('总览疑把年份'))).toBe(true);
  expect(JSON.stringify(saved)).toBe(untouched);
});

it('rejects invalid or out-of-range offsets without leaving a partial opening marker',()=>{
  const {chapter,build}=fixture();
  chapter('第一章',[['启航',-2],['夜航',-1]]);
  const {entries,controls}=build().preview();
  const first=scene(entries,'启航');
  const before=structuredClone(entries);
  for(const d of [NaN,1.5,3_000_000]){
    expect(controls.align(first,d)).toBe(0);
    expect(entries).toEqual(before);
  }
});
