import {expect,it} from 'vitest';
import {chapterOrder,preserveApplied,previewOrder,sceneLabel} from '../../src/hosts/sillytavern/atlas-order';
import {lineBook,arrange,type LineEntry} from '../../src/hosts/sillytavern/atlas-sequence';
import {previewLine} from '../../src/hosts/sillytavern/atlas-alignment';
import type {Cache,Item} from '../../src/hosts/sillytavern/atlas-pipeline';
import type {Unit} from '../../src/hosts/sillytavern/atlas-source';

function fixture(){
  const units:Unit[]=[],cache:Cache={};
  function add(title:string,rows:(string|Partial<Item>)[],part=1,uid='u'+units.length){
    const hash='h'+units.length;
    const items=rows.map((raw):Item=>{
      const r=typeof raw==='string'?{name:raw}:raw;
      return {kind:'history',name:r.name!,quote:r.name!,text:r.name!,result:'已完成',day:null,time:'',
        place:'',condition:'',people:[],keys:['港口'],...r};
    });
    const unit:Unit={hash,body:items.map(r=>r.quote).join('。'),refs:[{title,book:'航线',uid,part}],keys:[],lane:'历史任务'};
    units.push(unit);cache[hash]={items,model:'test',issues:[],reviewed:true,approved:false,skip:''};
    return unit;
  }
  function read(){
    const book=lineBook(units,cache,null,()=>false);
    const {entries}=previewLine(book,cache,{});
    const preferred=chapterOrder(book,cache,entries);
    const order=previewOrder({enabled:true,preferred,retained:[]},entries);
    const titles=(ids:string[])=>ids.map(id=>entries.find(e=>e.row.id===id)!.row.title);
    return {order,entries,book,preferred,titles};
  }
  return {units,cache,add,read};
}
const route=(name:string,prior='本章起点'):Partial<Item>=>({name,kind:'quest',condition:'原作进程·'+prior});

it('orders reviewed chapter scenes by source order and explicit prerequisites, without touching the paid cache or fabricating causes',()=>{
  const {units,cache,add,read}=fixture();
  add('第二章 抵岸',[{name:'登陆',day:-100}]);
  add('第一章 起航',[route('启航','收起船锚'),'无日期的旧港传说',route('次日抵达','启航'),route('收起船锚','登船'),{name:'登船',day:20}]);
  add('第一章 梗概',[route('海港的旅途')]);
  add('第三章 支线',[route('寻找海鸥')]);
  add('第四章 角色档案',[route('早年成长')]);
  add('第五章 主线',['童年遭遇','三十年前的海战','唤起回忆并授予力量']);
  add('第六章 主线',['受保护']).gate={manual:'封锁'};
  add('第七章',[{...route('秘密'),condition:'如果玩家持有钥匙'}]);
  const before=JSON.stringify(cache);
  const {order,entries,book,titles}=read();
  expect(titles(order!.ids)).toEqual(['登船','收起船锚','启航','次日抵达','登陆','唤起回忆并授予力量']);
  expect(entries.every(e=>!e.row.causeId)).toBe(true);
  expect(JSON.stringify(cache)).toBe(before);
  expect(lineBook(units,cache,null,()=>false).parts).toEqual(book.parts);
  expect(arrange(book,{}).map(e=>e.row)).toEqual(entries.map(e=>e.row));
});

it('honors segment numbering, source dates, time-only clues and user changes independently',()=>{
  const {cache,add,read}=fixture();
  add('Chapter 1',['拜访船长'],2,'shared');
  add('Chapter 1',['09:30 码头集合','第2天 09:00 出航仪式'],1,'shared');
  const {entries,order,book,titles,preferred}=read();
  expect(titles(order!.ids)).toEqual(['09:30 码头集合','拜访船长']);
  const [first,second]=order!.ids;
  const titleEdit=entries.find(e=>e.row.id===first)!;
  titleEdit.row.edited=true;titleEdit.row.title='集合';
  const dateEdit=entries.find(e=>e.row.id===second)!;
  dateEdit.row.timeNote='日期 · 手动修改　时刻 · 自动补时';
  expect(chapterOrder(book,cache,entries)).toEqual(preferred);
  const rerun=previewOrder({enabled:true,preferred,retained:[]},entries);
  expect(rerun?.ids).toEqual([first]);
  expect(sceneLabel(titleEdit,new Map([[first,1]]),'D0')).toBe('第 1 幕');
  expect(sceneLabel(dateEdit,new Map(),'D4')).toContain('固定日期');
});

it('does not use dated entries or unrelated history as a generic fallback if a book has no free main scenes',()=>{
  const {add,read}=fixture();
  add('历史年表',['港口初建']);
  add('人物传记',['灯塔落成']);
  add('第一章',['第3天 发布公告']);
  expect(read().order).toBeNull();
});

it('prefers detailed story tags to duplicate summaries, but keeps a standalone chapter synopsis',()=>{
  const {add,read}=fixture();
  const tagged=(tag:string,name:string)=>{
    const u=add('航海手记',[name]);
    u.body='<Story_'+tag+'>\n'+u.body;
  };
  tagged('v2.0_Brief','远航');
  tagged('v1.0_Brief','出海概要');
  tagged('v1.0_Part_2','登船');
  tagged('v1.0_Part_1','告别');
  const {order,titles}=read();
  expect(titles(order!.ids)).toEqual(['告别','登船','远航']);
});

it('retains out-of-scope order, starting scene and replay key across partial previews',()=>{
  const {add,read}=fixture();
  add('第一章',['出发','接头','登船','进港']);
  const {entries,order}=read();
  const [a,b,c,d]=order!.ids;
  const previous={...order!,startId:b,restart:'retry'};
  const entry=(id:string):LineEntry=>entries.find(e=>e.row.id===id)!;
  const options={enabled:true,previous,preferred:[a,c],retained:[entry(b).row,entry(d).row]};
  expect(previewOrder(options,[entry(a),entry(c)])).toEqual(previous);
  const shorter=previewOrder(options,[entry(a),{...entry(c),omit:true}],d);
  expect(shorter).toEqual({...previous,ids:[a,b,d],startId:d});
  expect(previous.ids).toEqual([a,b,c,d]);
});

it('reuses the applied scene only for a missing detail with matching evidence, without mutating the original',()=>{
  const {add,read}=fixture();
  add('第一章',['出发','进港','第3天 08:00 登岸']);
  const {entries}=read();
  const old=entries.map(e=>({...e.row,tick:999,timeNote:'日期 · AI 推定　时刻 · AI 推定',causeId:'previous'}));
  const before=structuredClone(old);
  preserveApplied(entries,old,new Set([old[0].id,old[2].id]));
  expect(entries[0].row).toEqual(old[0]);
  expect(entries[0].row).not.toBe(old[0]);
  expect(entries[1].row.causeId).toBeUndefined();
  expect(entries[2].row.tick).toBe(3*1440+480);
  expect(old).toEqual(before);
});
