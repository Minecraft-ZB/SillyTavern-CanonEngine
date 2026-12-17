import {describe,it,expect} from 'vitest';
import {fixedDate,makeOrder,orderCue,orderProgress,validateOrder,stepKey} from '../../src/core/runtime/original-order';
import {legacyOrder} from '../../src/hosts/sillytavern/original-order-source';
import type {OriginalEvent,OriginalOrder} from '../../src/core/runtime/types';
import type {Unit} from '../../src/hosts/sillytavern/atlas-source';
import {timelineData} from '../../src/core/ui/timeline';
import {chatOnlyWorld} from '../../src/hosts/sillytavern/world-draft';
import {makeEngine} from './fake';

function row(id:string,n:number,prior='章节起点',tick=0):OriginalEvent {
  return {id,title:id,source:'旧港 · #'+n+' · 第 1 段',summary:'原作参考（原作进程·'+prior+'）\n村民们在同一座灯塔相见，共同找到了铜制的钥匙，决定明日渡海。',
    tick,timeNote:'日期 · 开场对齐推定　时刻 · AI 推定'};
}
function unit(n:number,title:string,body='主线事件'):Unit{
  return {hash:'h'+n,refs:[{book:'旧港',uid:String(n),title,part:1}],body,lane:'综合',keys:[],important:true};
}

describe('旧局的剧情顺位和日历分离',()=>{
  it('orders chapters, ignores a synopsis, companion story and double extraction, keeps the stated prerequisite',()=>{
    const sources=[unit(3,'第二章'),unit(1,'第一章'),unit(2,'第一章摘要'),unit(5,'第二章支线')];
    const rows=[row('渡海',3),row('梗概',2),row('开门',1,'取钥匙'),row('插曲',5),row('取钥匙',1),
      {...row('取钥匙副本',1),title:'取钥匙'}, {...row('旧日传说',1),summary:'背景故事'}];
    const json=JSON.stringify(rows);
    expect(legacyOrder(rows,sources)?.ids).toEqual(['取钥匙','开门','渡海']);
    expect(JSON.stringify(rows)).toBe(json);
  });
  it('uses the source title over a pasted old tag and folds repeated numbered outlines',()=>{
    const book=[unit(1,'v1.0 P2 旧港','<Story_v1.0_Part_2>'),
      unit(2,'v1.3 P1 新港','<Story_v1.0_Part_1>\n1. 主线事件：归来\n2. 主线事件：出航\n:: 主线事件1：归来 ::')];
    const rows=[row('出航',2),row('归来',2),row('旧港会面',1),
      {...row('归来详版',2),title:'归来',summary:'原作参考（原作进程·本章起点）\n与梗概措辞不同。'}];
    expect(legacyOrder(rows,book)?.ids).toEqual(['旧港会面','归来','出航']);
  });
  it('keeps an explicitly specified clock time without hardening an inferred day',()=>{
    const r={...row('烛光祭',1,'待命',20*1440+965),timeNote:'日期 · 原文时距推定　时刻 · 原文',edited:true};
    expect(fixedDate(r)).toBe(false);
    const order=makeOrder([r],[r.id])!;
    const cue=orderCue([r],order,orderProgress([r],order,[]),{tick:999999,player:'我要去烛光祭',recent:'',names:[]});
    expect(cue.note).toContain('16:05');
    expect(cue.note).not.toMatch(/D20|时距推定|旧港/);
    expect(fixedDate({...r,timeNote:'日期 · 手动修改　时刻 · AI 推定'})).toBe(true);
    expect(stepKey(r,order)).toBe(stepKey({...r,tick:0},order));
    expect(stepKey(r,order)).not.toBe(stepKey(r,{...order,restart:'r2'}));
  });
  it('respects dated causes, holds unrelated scenes, and rejects ambiguous order keys',()=>{
    const dated={...row('光明节',2,'起点',100),timeNote:'日期 · 原文'};
    const next={...row('启航',3),causeId:dated.id};
    const rows=[dated,next],order=makeOrder(rows)!;
    const p=orderProgress(rows,order,[]);
    const cue=(player:string,tick:number)=>orderCue(rows,order,p,{player,tick,names:[],recent:'',justAdvanced:true});
    expect(cue('到了灯塔相见',99).step).toBeUndefined();
    expect(cue('到了灯塔相见',101).step).toBeDefined();
    expect(cue('去城里给小狗买吃的',200).step).toBeUndefined();
    for(const ids of [['启航','启航'],['启航','光明节'],['启航','缺失'],[]])
      expect(()=>validateOrder(rows,{...order,ids})).toThrow();
  });
  it('switches the graph to a rank strip and back without touching the calendar or the ledger',async()=>{
    const {engine,model}=makeEngine();
    await engine.bind(chatOnlyWorld(),{startTick:120,mode:'new'});
    await engine.reconcile('test',{allowModel:false});
    const c=engine.campaign()!;
    const rows=[row('登塔',1),row('启航',2),{...row('庆典',3),timeNote:'日期 · 原文'}];
    await engine.setOriginalLine(rows,c);
    const snapshot=JSON.stringify([c.originalLine,c.ledgerRecords,c.interpretations,c.manifest]);
    const order:OriginalOrder={version:1,ids:['登塔','启航'],startId:'启航'};
    const count=model.calls.length;
    await engine.setOriginalOrder(order,c);
    expect(engine.originalProgress()?.done.size).toBe(0);
    const g=timelineData(engine);
    expect(g.pack!.order).toMatchObject({at:1,start:1});
    expect(g.pack!.nodes.map(n=>n.id)).toEqual(['庆典']);
    expect(g.current!.order).toBeUndefined();
    await engine.setOriginalOrder(null,c);
    expect(timelineData(engine).pack!.nodes).toHaveLength(3);
    expect(JSON.stringify([c.originalLine,c.ledgerRecords,c.interpretations,c.manifest])).toBe(snapshot);
    expect(model.calls.length).toBe(count);
  });
});
