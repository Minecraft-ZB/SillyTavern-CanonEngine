import {it,expect} from 'vitest';
import {arrange,lineAnswer,lineBook,linePending,type PartMap} from '../../src/hosts/sillytavern/atlas-sequence';
import {item,type Cache,type Item} from '../../src/hosts/sillytavern/atlas-pipeline';
import type {Unit} from '../../src/hosts/sillytavern/atlas-source';

const answer=(id:number,day:number,why='',time='09:00')=>({id,day,why,time,cause:0,merge:0});
const day=(tick:number)=>Math.floor(tick/1440);
const beat=(name:string,fields:Partial<Item>={})=>item({name,kind:'quest',quote:name,text:name,
  condition:'原作进程·本章起点',keys:['航行'],people:['船长','领航员'],result:'完成',...fields});
function source(){
  const units:Unit[]=[],cache:Cache={};
  function add(title:string,items:Item[],body=items.map(i=>i.quote).join('。')){
    const hash='u'+units.length;
    units.push({body,hash,keys:[],lane:'历史任务',refs:[{title,book:'灯塔',uid:hash,part:1}]});
    cache[hash]={items,skip:'',model:'mock',reviewed:true,approved:false,issues:[]};
  }
  function generate(days:number[],data:Record<string,number|[number,string]>,chain=false){
    const book=lineBook(units,cache,{y:624,m:5,d:23},()=>false);
    const saved:PartMap={[book.parts[0]]:{rows:days.map((d,i)=>answer(i+1,d)),missing:0}};
    book.groups.forEach((g,i)=>{
      const reviews=g.map(e=>{
        const v=data[e.name];
        const a=Array.isArray(v)?answer(e.id,v[0],v[1]):answer(e.id,v);
        return chain?{...a,cause:e.id-1,why:'原文明确承接前一幕'}:a;
      });
      saved[book.parts[i+1]]=lineAnswer(JSON.stringify({reviews}),book,i+1);
    });
    const before=JSON.stringify([book,saved]);
    const rows=arrange(book,saved);
    expect(JSON.stringify([book,saved])).toBe(before);
    expect(book.parts.every((k,i)=>!linePending(book,i,saved[k]).length)).toBe(true);
    return (title:string)=>rows.find(e=>e.row.title===title)!.row;
  }
  return {add,generate};
}
it('keeps the old time frame separate from the current journey, including next-day and duration cues',()=>{
  const {add,generate}=source();
  add('v3.8 P1 航行',[beat('登船'),beat('二十八天后抵达'),beat('童年流离'),
    beat('次日告别'),beat('128天后返乡'),beat('回到船舱')]);
  const r=generate([-285],{'登船':-285,'二十八天后抵达':-284,'童年流离':-1098,
    '次日告别':[-1097,'属于回忆旧事'],'128天后返乡':-969,'回到船舱':-284});
  expect(day(r('次日告别').tick)).toBe(-1097);
  expect(day(r('128天后返乡').tick)).toBe(-969);
  expect(day(r('回到船舱').tick)).toBe(-257);
  expect(r('回到船舱').tick).toBeGreaterThan(r('二十八天后抵达').tick);
});
it('does not date a discovery, defence or entry into a vision by the age of what was seen',()=>{
  const {add,generate}=source();
  const scenes=[
    beat('查阅旧档案',{quote:'检验药剂时发现二十年前的封条',text:'检验药剂时发现二十年前的封条'}),
    beat('战时汇合',{quote:'城内收到通讯',text:'守军遇见三年前的幻影后在城内汇合'}),
    beat('穿过裂隙',{quote:'穿过裂隙，眼前变为几十年前的街景',text:'穿过裂隙，眼前变为几十年前的街景'}),
  ];
  add('v1.0 P1 港口',scenes,'检验药剂时发现二十年前的封条。三年前的幻影出现。城内收到通讯。穿过裂隙，眼前变为几十年前的街景。');
  const r=generate([-365],{'查阅旧档案':-365,'战时汇合':-365,'穿过裂隙':-365});
  for(const scene of scenes)expect(day(r(scene.name).tick)).toBe(-365);
});
it('keeps an in-scene memory reference from reversing a verified same-day causal chain',()=>{
  const {add,generate}=source();
  add('v1.0 P1 返回',[beat('入场'),beat('决战'),beat('唤起回忆并授予力量'),beat('战后交谈')]);
  const r=generate([-365],{'入场':-365,'决战':-365,'唤起回忆并授予力量':-365,'战后交谈':-365},true);
  expect(r('决战').tick).toBeLessThan(r('唤起回忆并授予力量').tick);
  expect(r('唤起回忆并授予力量').tick).toBeLessThan(r('战后交谈').tick);
});
it('checks title years against a nearby source sentence and keeps a past battle before its retelling',()=>{
  const {add,generate}=source();
  add('v1.0 P1 港口',[beat('走进会议厅'),beat('港口之役'),beat('百年前石碑落成',{quote:'铭文已经褪色'}),
    beat('百年前客栈开张',{quote:'老友第一次来此'}),beat('讲述旧战事')],
    '走进会议厅。港口之役。百年前，石碑在此落成。铭文已经褪色。\n---\n三百年前客栈初创。后来扩建。老友第一次来此。讲述旧战事。');
  const r=generate([-364],{'走进会议厅':-364,'港口之役':[-1096,'三年前的战事回忆'],
    '百年前石碑落成':-7299,'百年前客栈开张':-4100,'讲述旧战事':-364});
  expect(day(r('港口之役').tick)).toBe(-1096);
  expect(day(r('百年前石碑落成').tick)).toBe(-36524);
  expect(day(r('百年前客栈开张').tick)).toBe(-4100);
  expect(day(r('讲述旧战事').tick)).toBe(-364);
});
it('uses named predecessors over late dialogue and aligns a unique synopsis with the detailed scene',()=>{
  const {add,generate}=source();
  add('v3.8 故事梗概',[beat('港口学院重逢',{people:['领航员·蓝','船长']})]);
  add('v3.8 P1 航行',[beat('先去码头'),beat('进入灯塔',{condition:'原作进程·拿到钥匙'}),
    beat('拿到钥匙',{condition:'原作进程·先去码头'}),beat('学院重逢',{condition:'原作进程·进入灯塔'})]);
  const r=generate([-40],{'港口学院重逢':-41,'先去码头':-40,'进入灯塔':-40,'拿到钥匙':-40,'学院重逢':-40});
  expect(r('拿到钥匙').tick).toBeLessThan(r('进入灯塔').tick);
  expect(r('学院重逢').tick).toBeGreaterThan(r('进入灯塔').tick);
  expect(r('学院重逢').tick).toBe(r('港口学院重逢').tick);
  expect(r('学院重逢').causeId).toBeUndefined();
});
it('keeps a sequel prelude after the prior resolution and repairs repeated zeroes only when corroborated',()=>{
  const {add,generate}=source();
  add('v1.3 P1 靠岸',[beat('营救水手'),beat('两天后返回')]);
  add('v1.4 P1 返程',[beat('前情交代'),beat('再次合作')]);
  add('v2.2 P1 旅途',[beat('准备出行'),beat('星港'),beat('试飞'),beat('飞越云海'),beat('第0天 09:00 留信')]);
  const r=generate([-340,-340,-327],{'营救水手':-340,'两天后返回':-338,'前情交代':[-340,'上一章前情'],'再次合作':-340,
    '准备出行':-327,'星港':0,'试飞':0,'飞越云海':0,'第0天 09:00 留信':0});
  expect(r('前情交代').tick).toBeGreaterThan(r('两天后返回').tick);
  expect(r('再次合作').tick).toBeGreaterThan(r('前情交代').tick);
  expect(day(r('星港').tick)).toBe(-327);
  expect(day(r('第0天 09:00 留信').tick)).toBe(0);
});
