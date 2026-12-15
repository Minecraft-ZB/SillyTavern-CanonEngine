import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {assetContext,assetRows,assetState,recheckBatch,type AssetBatch,type AssetOperation} from '../../src/core';
import {consult} from '../../src/hosts/sillytavern/workshop-ai';
import {applyDraft,library} from '../../src/hosts/sillytavern/workshop-data';
import {makeEngine,tick} from './fake';
import {ROOT} from './helpers';

const anchor={messageId:'m',variantId:'v',contentHash:'h',role:'gm'};
const allowed=new Set(['a','b','c']);
const wallet=(owner:string,amount:string,currency='元')=>({op:'open',owner,amount,currency,name:'钱包'});
const add=(name:string,kind='item',owner='a')=>({op:'register',owner,name,kind});
function build(...ops:AssetOperation[]){
  const c={assetJournal:[] as AssetBatch[],manifest:[anchor]};
  const post=(...ops:AssetOperation[])=>{
    const b={id:String(c.assetJournal.length),at:0,anchor:c.manifest.at(-1)!,ops};
    const s=assetState(c,b,allowed);c.assetJournal.push(b);return s;
  };
  post(...ops);return {c,post};
}

describe('scoped asset journal',()=>{
  it('initializes equipped belongings with the same constraints as later equipment changes',()=>{
    const {post,c}=build({...add('外衣'),slot:'上身'});
    expect(assetState(c).items[0].slot).toBe('上身');
    expect(()=>post({...add('大衣'),slot:'上身'})).toThrow('已有装备');
    expect(()=>post({...add('帽子'),count:2,slot:'头'})).toThrow('单件');
    expect(()=>post({...add('住宅','property'),location:'街道',slot:'头'})).toThrow('随身');
    expect(()=>post({...add('手套'),location:'家',slot:'手'})).toThrow('取回');
    expect(assetState(c).items).toHaveLength(1);
  });
  it('tracks ownership separately from custody and prevents double spend of a loaned stack',()=>{
    const {post,c}=build({...add('票'),count:'5',known:['c']});
    const x=post({op:'lend',item:'i0-0',target:'b',count:2});
    expect(x.items.map(t=>[t.owner,t.holder,t.count])).toEqual([['a','a',3],['a','b',2]]);
    expect(x.items[1].known).toEqual(['a','c','b']);
    expect(()=>post({op:'give',item:'i1-0',target:'c'})).toThrow(/借来/);
    expect(()=>post({op:'consume',item:'i1-0',count:2})).toThrow(/借来/);
    expect(()=>post({op:'consume',item:'i0-0',count:4})).toThrow(/数量/);
    post({op:'return',item:'i1-0'},{op:'give',item:'i1-0',target:'b'});
    expect(assetState(c).items[1]).toMatchObject({owner:'b',holder:'b'});
  });
  it('guards unique items, custody, slot conflicts and container cycles',()=>{
    const {post}=build({...add('手表'),unique:'001'},add('手链'),add('背包','container'),add('夹层','container'));
    expect(()=>post({...add('表','item','b'),unique:'001'})).toThrow(/唯一/);
    post({op:'equip',item:'i0-0',slot:'手腕'});
    expect(()=>post({op:'equip',item:'i0-1',slot:'手腕'})).toThrow(/部位/);
    expect(()=>post({op:'move',item:'i0-0',inside:'i0-2'})).toThrow(/卸下/);
    post({op:'move',item:'i0-3',inside:'i0-2'});
    expect(()=>post({op:'move',item:'i0-2',inside:'i0-3'})).toThrow(/嵌套/);
    expect(()=>post({op:'give',item:'i0-2',target:'c'})).toThrow(/取出/);
    post({op:'move',item:'i0-1',location:'家中'});
    expect(()=>post({op:'equip',item:'i0-1',slot:'右手腕'})).toThrow(/取回/);
  });
  it('posts exact amounts, a purchase, a sale, a loan and partial repayments',()=>{
    const {post,c}=build(wallet('a','10.20'),wallet('b','0'));
    post({op:'loan',account:'a0-0',dest:'a0-1',amount:'4.50'});
    post({op:'repay',debt:'d1-0',amount:'0.10'});
    post({op:'buy',name:'茶叶',count:2,account:'a0-0',amount:'1.50'});
    const sale=post({op:'sell',item:'i3-0',count:1,account:'a0-0',dest:'a0-1',amount:'2.40'});
    expect(sale.accounts.map(x=>x.cents)).toEqual([670,200]);
    expect(sale.items.map(x=>x.owner)).toEqual(['a','b']);
    expect(sale.debts[0].remaining).toBe(440);
    expect(()=>post({op:'sell',item:'i3-0',count:1,account:'a0-0',dest:'a0-1',amount:'2.41'})).toThrow(/余额/);
    post({op:'income',account:'a0-1',amount:'3'});
    expect(()=>post({op:'repay',debt:'d1-0',amount:'4.41'})).toThrow(/超过/);
    expect(post({op:'repay',debt:'d1-0',amount:'4.40'}).debts[0].remaining).toBe(0);
    expect(assetRows(c)).toHaveLength(13);
  });
  it('never invents missing balances and rejects a bad batch atomically',()=>{
    const {post,c}=build(wallet('a','0.3'),wallet('b','0','点'));
    for(const amount of ['-1','0','0.001','Infinity','abc','1e2','999999999999999']){
      expect(()=>post({op:'income',amount,account:'a0-0'})).toThrow();
    }
    expect(()=>post(wallet('c',''))).toThrow();
    expect(()=>post(add('书','item','unknown'))).toThrow();
    expect(()=>post({op:'transfer',account:'a0-0',dest:'a0-1',amount:'0.10'})).toThrow(/同币种/);
    expect(()=>post({op:'buy',account:'a0-0',amount:'0.2',name:'糖'},{op:'expense',account:'a0-0',amount:'0.11'})).toThrow(/余额/);
    expect(assetState(c).items).toEqual([]);
    expect(assetState(c).accounts[0].cents).toBe(30);
  });
  it('isolates swipes and pauses stale or dependent batches, including their database projection',()=>{
    const {post,c}=build(wallet('a','2'));
    c.manifest.push({...anchor,messageId:'m2'});
    post({op:'expense',amount:1,account:'a0-0'});
    const old=assetRows(c);
    c.manifest[1]={...c.manifest[1],variantId:'other'};
    expect(assetState(c).accounts[0].cents).toBe(200);
    expect(assetRows(c)).toHaveLength(2);
    c.manifest[1]={...anchor,messageId:'m2'};
    expect(assetRows(c)).toEqual(old);
    c.manifest[0]={...anchor,contentHash:'changed'};
    expect(assetState(c).issues).toHaveLength(2);
    expect(assetRows(c)).toEqual([]);
    c.manifest[0]={...anchor,variantId:'other'};
    expect(()=>recheckBatch(c,'0')).toThrow(/切换/);
    c.manifest[0]={...anchor,contentHash:'changed'};
    recheckBatch(c,'0');
    expect(assetRows(c)).toEqual(old);
  });
  it('limits narrative context and excludes irrelevant private notes and funds',()=>{
    const {c}=build({...add('挂坠'),note:'不能泄露'},add('盒子','item','c'),wallet('a','123.45'),wallet('b','9.99'));
    const note=(query:string)=>assetContext(c,query,'a',[],id=>id);
    expect(note('散步')).toContain('挂坠');
    expect(note('散步')).not.toMatch(/不能泄露|盒子|123.45/);
    expect(note('付款')).toContain('123.45');
    expect(note('付款')).not.toContain('9.99');
    expect(assetContext(c,'','b',[],id=>id)).toBe('');
  });
  it('accepts an AI proposal only as a draft and the story sees the selected reply only',async()=>{
    const {engine,host,model}=makeEngine();
    await engine.bind(readFileSync(join(ROOT,'examples','demo','demo.canon.json'),'utf8'),{startTick:tick(1,9,30),mode:'new'});
    host.addUser('Look around.');model.draft('A boat. [A]');
    expect(await engine.runOperation('normal')).toBe(true);
    const d=library(engine,host.readTranscript()),c=engine.campaign()!;
    const edits=[{id:'assets',field:'操作',before:'',after:JSON.stringify([add('测试挂坠','item',d.actors[0].id)])}];
    const ask=(pins:string[])=>consult(d.sheets,'登记',pins,[],async()=>JSON.stringify({answer:'有凭据',edits}),()=>{});
    await expect(ask([])).rejects.toThrow(/未查阅/);
    applyDraft(d,(await ask(['assets'])).edits,()=>{throw Error('no text edits');});
    expect(c.assetJournal).toBeUndefined();
    c.assetJournal=d.data.assetJournal;
    model.draft('Another boat. [B]');
    expect(await engine.runOperation('swipe')).toBe(true);
    expect(assetRows(c)).toEqual([]);
    host.selectSwipe(host.chat.length-1,0);await engine.reconcile('restore',{allowModel:false});
    expect(assetRows(c)).toHaveLength(2);
    host.addUser('测试挂坠');model.draft('A pendant.');
    expect(await engine.runOperation('normal')).toBe(true);
    expect(model.calls.filter(x=>x.task==='draft').at(-1)?.input.engineContext).toContain('本局已确认资产');
    expect(model.calls.filter(x=>x.task==='evaluate').at(-1)?.input.retrieved_context).toContain('测试挂坠');
    expect(model.calls.filter(x=>x.task==='draft').at(-1)?.input.requiredEvidence).toContain('测试挂坠');
  });
});
