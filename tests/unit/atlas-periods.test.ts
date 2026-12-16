import {it,expect,describe} from 'vitest';
import {chooseDetail,customRange,readOutline,emptyFocus,marks,periods,overviewRows} from '../../src/hosts/sillytavern/atlas-outline';
import {plan,item,requestCount,execute,type Cache} from '../../src/hosts/sillytavern/atlas-pipeline';
import {atlasDraft,briefId,included} from '../../src/hosts/sillytavern/atlas-pack';
import {encodeWorld,loadWorld} from '../../src/hosts/sillytavern/world-draft';
import {scanBooks} from '../../src/hosts/sillytavern/atlas-source';
import {validatePackText} from '../../src/core';
const signal=new AbortController().signal;
const scan=async (notes:string[])=> (await scanBooks({title:'test',card:'test',books:[
  {selected:true,role:'main',name:'book',embedded:notes.map((content,uid)=>({content,uid,comment:'记录'+uid}))}
],load:async()=>({})},signal)).units;
describe('local period planning and preserved sketch',()=>{
  it('counts an overlapping range once in each applicable month, even with repeated mentions',async()=>{
    const all=await scan(['2020年7月11日至2020年9月2日，船坞关闭。','2020年8月3日首航。2020年8月4日返港。','2020年10月1日落幕。']);
    const map=readOutline(all);
    const groups=periods(map);
    expect(groups.find(g=>g.label==='2020 年 8 月')?.count).toBe(2);
    for(const g of groups){
      const f={...emptyFocus(),enabled:true,ranges:[g],linked:false,important:false,uncertain:false};
      expect(chooseDetail(all,map,f,{}).units).toHaveLength(g.count);
    }
  });
  it('surfaces month-only candidates across year boundaries without changing their year',async()=>{
    const all=await scan(['12月30日封港。','1月2日开港。','8月1日涨潮。']);
    const map=readOutline(all),f={...emptyFocus(),enabled:true,ranges:[customRange('date','2021-12-25','2022-01-10')]};
    expect(chooseDetail(all,map,f,{}).units).toEqual(all.slice(0,2));
    expect(chooseDetail(all,map,{...f,uncertain:false},{}).units).toEqual([]);
    expect(map.get(all[0].hash)?.[0].axis).toBe('month');
  });
  it('detects valid calendar spans, day numbers, chapters, incomplete dates and rejects invented endpoints',()=>{
    const ms=marks('2020年7月31日至8月2日，停航。第十一天。D-4。第3章。第六卷。8月3日。2021-02-29。');
    expect(ms.map(m=>m.axis)).toEqual(['date','day','day','chapter','volume','month']);
    expect(ms[0].hi-ms[0].lo).toBe(2);
    expect(ms[1].lo).toBe(11);expect(ms[2].lo).toBe(-4);
    expect(()=>customRange('date','2021-02-29','')).toThrow();
    expect(()=>customRange('day','12','9')).toThrow();
    expect(marks('2024年2月29日，2024/03/01，2024-04-02。')).toHaveLength(3);
    expect(marks('没有时间。')).toEqual([]);
  });
  it('uses every mention and overlapping intervals, keeps direct background but stops before a second hop',async()=>{
    const all=await scan(['2020年7月1日，抵达。2020年8月9日，拜访白帆。','2020年6月1日到2020年9月1日，船坞关闭。','认识海岬。','在海上。','铁锚。','2022年8月8日，离开。']);
    all[2].keys=['白帆'];all[3].keys=['海岬'];all[4].important=true;
    const map=readOutline(all),range=customRange('date','2020-08-08','2020-08-15');
    const f={...emptyFocus(),enabled:true,ranges:[range]};
    const {units,reasons}=chooseDetail(all,map,f,{});
    expect(units).toEqual(all.slice(0,3).concat(all[4]));
    expect(overviewRows(all,map,reasons,{}).map(x=>x.u)).toEqual([all[5]]);
    expect(chooseDetail(all,map,{...f,pins:[all[5].hash],linked:false,important:false},{}).units).toEqual([all[0],all[1],all[5]]);
    expect(chooseDetail(all,map,{...f,ranges:[]},{}).units).toEqual([]);
    expect(periods(map).find(p=>p.axis==='unknown')?.count).toBe(3);
  });
  it('coalesces short entries and splits dense or failed groups while preserving coverage',async()=>{
    const units=await scan(Array.from({length:70},(_,i)=>'港口'+i));
    expect(requestCount(plan(units,{},'small'))).toBe(28);
    expect(requestCount(plan(units,{}))).toBe(10);
    expect(requestCount(plan(units,{},'wide'))).toBe(8);
    const retry=new Map(units.slice(0,14).map(u=>[u.hash,'bad']));
    const next=plan(units,{},'balanced',retry);
    expect(next[0].units).toHaveLength(5);
    expect(next.flatMap(b=>b.units)).toEqual(units);
    const dense=units.map(u=>({...u,body:'第1天到港。第2天停运。第3天事故。第4天。第5天。第6天。'}));
    expect(plan(dense,{})[0].units.length).toBeLessThan(6);
  });
  it('invalidates clean review when a date was not covered and does not send out-of-period text',async()=>{
    const all=await scan(['第1天起航。第4天回港。','第12天不要发送。']);
    const map=readOutline(all),cache:Cache={};
    const {units}=chooseDetail(all,map,{...emptyFocus(),enabled:true,ranges:[customRange('day','4','')]},cache);
    const failed=await execute({parallel:2,batches:plan(units,cache),cache,signal,all:units,model:()=> 'a',reviewer:'r',progress:async()=>{},
      send:async(stage,l,m)=>{
        expect(m[1].content).not.toContain('不要发送');
        return JSON.stringify(stage==='atlas_extract'?{entries:[{id:1,items:[{kind:'history',name:'起航',quote:'第1天起航',text:'起航',result:'离港'}]}]}:{reviews:[{id:1,issues:[]}]});
      }});
    expect(failed).toBe(0);
    expect(cache[all[0].hash].issues.join('')).toContain('第4天');
    expect(cache[all[1].hash]).toBeUndefined();
  });
  it('recovers a stored sketch and expands it without replacing edited facts or duplicating events',async()=>{
    const all=await scan(['2020年7月30日，码头开放。','2020年8月2日，首班船到港。','2020年9月1日，码头翻修。']);
    const cache:Cache={};
    const add=(i:number)=>cache[all[i].hash]={model:'test',issues:[],approved:true,reviewed:true,skip:'',
      items:[item({name:'事件'+i,kind:'history',quote:all[i].body,text:all[i].body,result:'已记录'})]};
    add(0);
    const map=readOutline(all),{units,reasons}=chooseDetail(all,map,{...emptyFocus(),enabled:true,ranges:[customRange('date','2020-07-30','')]},cache);
    const brief=overviewRows(all,map,reasons,cache);
    const first=atlasDraft('test',units,cache,brief,map.get(all[0].hash)![0].lo);
    expect(first.world.events).toHaveLength(1);
    const original=loadWorld(encodeWorld(first));
    expect(included(original)(all[0])).toBe(true);
    original.world.events[0].title='手动保留';
    add(1);
    const copy=atlasDraft('test',all.slice(0,2),cache,[],undefined,original);
    expect(original.world.events).toHaveLength(1);expect(original.world.sources.filter(briefId)).toHaveLength(2);
    expect(copy.world.events.map(e=>e.title)).toEqual(['手动保留','事件1']);
    expect(copy.world.events[1].when.earliest?.day).toBe(3);
    expect(copy.world.sources.filter(briefId)).toHaveLength(1);
    expect(validatePackText(encodeWorld(copy)).ok).toBe(true);
    expect(encodeWorld(copy)).not.toContain('reviewed');
  });
});
