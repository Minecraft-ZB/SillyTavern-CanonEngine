import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {ROOT} from './helpers';
import {makeEngine,tick} from './fake';
import {assetRows,assetState,visibleLedger,guardLedger,ledgerContext,assetContext,type AssetOperation,type HostPort,type CardBridge,type SourceEntry} from '../../src/core';
import {catalog,emptyProfile,frame,parsePanel,readCard,mappingKey,localValue,groupFor,pathOf,pointer,verifyProfile,type Profile} from '../../src/hosts/sillytavern/card-map';
import {library,applyDraft} from '../../src/hosts/sillytavern/workshop-data';
import {proposedReceipts} from '../../src/hosts/sillytavern/workshop-assets';
import {guardCardText} from '../../src/hosts/sillytavern/card-map';
const active=():Profile=>({...emptyProfile(),enabled:true,money:true,fields:[
  {source:'mvu',path:['玩家','现金'],tag:'',label:'零钱',group:'money',share:true},
  {source:'message',path:['天气'],tag:'',label:'天气',group:'status',share:false},
  {source:'panel',path:['行囊'],tag:'status',label:'随身',group:'items',share:false}
]});
const context=()=>({
  getCurrentChatId:()=>'test',characters:[{avatar:'X.png'}],characterId:0,
  chat:[{mes:'旧',variables:[{stat_data:{玩家:{现金:90}}}]},
    {mes:'<status>💼行囊: 旧地图</status>',swipe_id:0,swipes:['<status>💼行囊: 旧地图</status>','新'],
      variables:[{stat_data:{玩家:{现金:726,体力:[0,'休息后恢复']}},天气:'晴朗'},{stat_data:{玩家:{现金:518}}}]}] as any[]
});
const bridge=(money=true,items=false):CardBridge=>({...readCard(context(),active())!,money,items});
describe('per-card readers',()=>{
  it('blocks inconsistent sources for a protected group and preserves native updates through edits',()=>{
    const p=active();
    const original='夜。<status>余额:5</status><UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>';
    expect(()=>guardCardText(p,original,original.replace('夜','晨'))).not.toThrow();
    expect(()=>guardCardText(p,original,original.replace('5','6'))).toThrow('状态栏');
    expect(()=>guardCardText(p,original,original.replace('[]','[1]'))).toThrow('变量更新');
    expect(()=>guardCardText(emptyProfile(),original,'新正文')).not.toThrow();
    p.fields.push({source:'panel',tag:'status',path:['余额'],label:'钱包对照',group:'money',share:true});
    expect(()=>verifyProfile(p)).toThrow('多个共享来源');
    p.fields.at(-1)!.share=false;expect(()=>verifyProfile(p)).not.toThrow();
  });
  it('isolates selected swipes, never falls back to an old field and supports regeneration prefixes',()=>{
    const c=context(),p=active(),m=c.chat[1],saved=JSON.stringify(m);
    const r=readCard(c,p)!;
    expect(r.rows.map(x=>x.value)).toEqual(['726','晴朗','旧地图']);
    expect(r.context).not.toMatch(/晴朗|旧地图/);
    expect(JSON.stringify(m)).toBe(saved);
    m.swipe_id=1;
    expect(readCard(c,p)!.rows.every(x=>x.value===undefined)).toBe(true);
    m.mes=m.swipes[1];
    const next=readCard(c,p)!;
    expect(next.rows.map(x=>x.value)).toEqual(['518',undefined,undefined]);
    expect(next.stamp).not.toBe(r.stamp);
    expect(readCard(c,p,[{index:0} as SourceEntry])!.rows[0].value).toBe('90');
    c.chat.push({is_user:true,mes:'go',variables:[{stat_data:{玩家:{现金:1}}}]});
    expect(readCard(c,p)!.floor).toBe(1);
    c.chat.push({mes:'新的回复，尚未结算'});
    expect(readCard(c,p)!.context).toBe('');
    expect(readCard(c,p)!.money).toBe(true);
  });
  it('accepts keyed swipe maps or single stat_data, blocks missing or ambiguous roots and group chats',()=>{
    const c=context(),p=active(),m=c.chat[1];
    m.variables={0:{stat_data:{玩家:{现金:0}}}};
    expect(readCard(c,p)!.rows[0].value).toBe('0');
    m.variables=m.variables[0];expect(readCard(c,p)!.rows[0].value).toBeUndefined();
    delete m.swipes;expect(readCard(c,p)!.rows[0].value).toBe('0');
    expect(readCard({...c,groupId:'g'},p)).toBeUndefined();
    expect(readCard({...c,getCurrentChatId:()=>null},p)).toBeUndefined();
    expect(mappingKey(c)).not.toBe(mappingKey({...c,characters:[{avatar:'Y.png'}]}));
    expect(readCard(c,emptyProfile())).toBeUndefined();
  });
  it('reads explicit custom tags, JSON, array paths, localized text and refuses ambiguous, unsafe or incomplete blocks',()=>{
    expect(parsePanel('<面板>💰持有金钱: 5 元\n⚡️体力(SP)：72%\n体温=37</面板>','面板')).toMatchObject({持有金钱:'5 元','体力(SP)':'72%',体温:'37'});
    expect(parsePanel('<HUD>{"a":[1,"文本"]}</HUD>','hud').a[0]).toBe(1);
    for(const bad of ['<hud>未完成','<hud>1</hud><hud>2</hud>','<hud><script>call()</script></hud>'])expect(parsePanel(bad,'hud')).toBeUndefined();
    expect(parsePanel('<hud>钱:5\n钱:3</hud>','hud').钱).toBeUndefined();
    expect(parsePanel('<think>abc</think>','think')).toBeUndefined();
    expect(pointer(pathOf('/带~1符号/有.点/~0/0'))).toBe('/带~1符号/有.点/~0/0');
    for(const path of ['/password','/token','/__proto__/a','/constructor','//','/a~3'])expect(()=>pathOf(path)).toThrow();
    expect(groupFor(['金币'])).toBe('money');expect(groupFor(['装备栏'])).toBe('items');
    const c=context();
    const data=c.chat[1].variables[0].stat_data;
    data.密钥='private';data.bad='{{setvar::bad}}';data.bad2='<script>x</script>';
    Object.defineProperty(data,'getter',{enumerable:true,get(){throw Error('must not read');}});
    const rows=catalog(frame(c),'').rows;
    expect(rows.some(r=>r.preview==='0')).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/private|setvar|script|getter/);
    expect(localValue({短笛:{数量:2}})).toContain('短笛 × 2');
  });
  it('limits sharing to safe scalar values of designated owners and rejects duplicate mappings',()=>{
    const c=context(),p=active();
    const value=c.chat[1].variables[0].stat_data.玩家;
    for(const v of ['x'.repeat(401),{秘密:'不共享'},['一','二'],null,'{{x}}','<img>']){
      value.现金=v;expect(readCard(c,p)!.context).toBe('');
    }
    value.现金=20;p.money=false;expect(readCard(c,p)!.context).toBe('');
    p.fields[0].group='status';expect(()=>verifyProfile(p)).toThrow('疑似资产');
    p.fields[0].group='money';p.fields.push(p.fields[0]);expect(()=>verifyProfile(p)).toThrow('重复');
  });
});
const anchor={messageId:'m',variantId:'v',contentHash:'h',role:'gm'};
const save={manifest:[anchor],assetJournal:[{at:1,id:'f',anchor,ops:[
  {op:'open',name:'旧钱包',currency:'币',owner:'a',amount:100},
  {op:'open',name:'船员钱包',currency:'币',owner:'b',amount:120},
  {op:'register',owner:'a',name:'旧背包'},
  {op:'register',owner:'b',name:'船票'},
] as AssetOperation[]}]};
describe('ledger isolation',()=>{
  it('also protects contents placed by an NPC inside a borrowed player container',()=>{
    const bag={at:1,id:'bag',anchor,ops:[{op:'register',kind:'container',owner:'a',name:'手袋'}]};
    const moved:import('../../src/core').AssetBatch={at:2,id:'move',anchor,ops:[{op:'lend',item:'ibag-0',target:'b'},{op:'move',item:'if-3',inside:'ibag-0'}]};
    const c={manifest:[anchor],assetJournal:[...save.assetJournal,bag,moved]};
    const before=assetState(c),b=bridge(false,true);
    expect(before.items.find(x=>x.name==='船票')?.inside).toBe('ibag-0');
    expect(visibleLedger(before,b,'a').items).toHaveLength(0);
    const after=assetState(c,{at:3,id:'get',anchor,ops:[{op:'move',item:'if-3',location:'随身'}]});
    expect(()=>guardLedger(before,after,b,'a')).toThrow('原卡维护');
  });
  it('keeps the database proof stable, masks protected player data and preserves NPC balances',()=>{
    const proof=assetRows(save),s=assetState(save),b=bridge(true,true);
    const view=visibleLedger(s,b,'a');
    expect(view.accounts.map(x=>x.name)).toEqual(['船员钱包']);
    expect(view.items.map(x=>x.name)).toEqual(['船票']);
    expect(view.history).toHaveLength(2);
    const query=['钱和背包','a',['b'],(id:string)=>id] as const;
    const text=ledgerContext(save,query[0],'a',['b'],query[3],b);
    expect(text).toContain('726');expect(text).not.toMatch(/旧钱包|旧背包/);expect(text).toContain('船员钱包');
    expect(ledgerContext(save,'钱','a',[],query[3])).toBe(assetContext(save,'钱','a',[],query[3]));
    expect(assetRows(save)).toEqual(proof);
  });
  it('blocks both sides of a protected transaction including mixed batches, rollbacks and round trips',()=>{
    const before=assetState(save),after=(...ops:AssetOperation[])=>assetState(save,{id:'g',anchor,at:2,ops});
    const buy={op:'buy',account:'af-0',amount:10,name:'钥匙'};
    const npc={op:'expense',account:'af-1',amount:4};
    const sale={op:'sell',item:'if-3',account:'af-1',dest:'af-0',amount:5};
    for(const b of [bridge(),bridge(false,true)])for(const op of [buy,sale]){
      const next=after(npc,op);
      expect(()=>guardLedger(before,next,b,'a')).toThrow('原卡维护');
      expect(()=>guardLedger(next,before,b,'a')).toThrow('原卡维护');
    }
    expect(()=>guardLedger(before,after(npc),bridge(true,true),'a')).not.toThrow();
    expect(()=>guardLedger(before,after({op:'give',item:'if-3',target:'a'}),bridge(false,true),'a')).toThrow();
    expect(()=>guardLedger(before,after({op:'transfer',account:'af-1',dest:'af-0',amount:4}),bridge(),'a')).toThrow();
    expect(()=>guardLedger(before,after({op:'expense',account:'af-0',amount:2},{op:'income',account:'af-0',amount:2}),bridge(),'a')).toThrow();
    expect(()=>guardLedger(before,after({op:'equip',item:'if-2',slot:'肩'}),bridge(),'a')).not.toThrow();
  });
  it('protects both AI and manual paths and exposes only shared fields during the managed turn',async()=>{
    const {host,engine,model}=makeEngine();
    await engine.bind(readFileSync(join(ROOT,'examples','demo','demo.canon.json'),'utf8'),{startTick:tick(1,9,30),mode:'new'});
    host.addUser('Look around.');model.draft('A boat. [A]');
    const b=bridge(true,true);(host as HostPort).cardBridge=()=>b;
    expect(await engine.runOperation('normal')).toBe(true);
    const input=model.tasks('draft')[0].input.engineContext;
    expect(input).toContain('726');expect(input).not.toMatch(/旧地图|晴朗/);
    const d=library(engine,host.readTranscript(),[],b);
    const after=JSON.stringify([{op:'register',owner:(d.actors.find(a=>a.player)||d.actors[0]).id,name:'船票'}]);
    expect(()=>proposedReceipts(d,after)).toThrow('原卡维护');
    expect(()=>applyDraft(d,[{id:'assets',field:'操作',before:'',after}],()=>{throw Error();})).toThrow('原卡维护');
    expect(engine.campaign()!.assetJournal).toBeUndefined();
  });
  it('rejects a stale draft when the active reply variables change during generation',async()=>{
    const {host,engine,model}=makeEngine();
    await engine.bind(readFileSync(join(ROOT,'examples','demo','demo.canon.json'),'utf8'),{startTick:tick(1,9,30),mode:'new'});
    const b=bridge();(host as HostPort).cardBridge=()=>b;
    host.addUser('Look around.');
    const original=host.chat.map(x=>x.text);
    model.draft(async()=>{b.stamp='changed';return 'A boat. [A]';});
    expect(await engine.runOperation('normal')).toBe(false);
    expect(host.chat.map(x=>x.text)).toEqual(original);
  });
});
