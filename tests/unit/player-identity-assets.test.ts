import {describe,expect,it} from 'vitest';
import {assetRows,assetState,type AssetBatch,type AssetOperation} from '../../src/core/runtime/assets';
import {guardLedger,ledgerContext,visibleLedger,type CardBridge} from '../../src/core/runtime/card-bridge';

const player='rt.player.main',source='rt.person.old',other='crew';
const anchor={messageId:'m',variantId:'v',contentHash:'h',role:'gm'};
const batch:AssetBatch={id:'f',at:1,anchor,ops:[
  {op:'open',owner:source,name:'旧钱包',currency:'币',amount:100},
  {op:'open',owner:other,name:'船员钱包',currency:'币',amount:100},
  {op:'register',owner:source,name:'护符',slot:'胸',known:[player,other]},
  {op:'register',owner:player,name:'披风'},
  {op:'register',owner:other,name:'船票'},
  {op:'register',owner:source,kind:'container',name:'手袋'},
  {op:'lend',item:'if-5',target:other},
  {op:'move',item:'if-4',inside:'if-5'},
  {op:'loan',account:'af-0',dest:'af-1',amount:5},
]};
const save={manifest:[anchor],assetJournal:[batch]};
const after=(...ops:AssetOperation[])=>assetState(save,{id:'g',at:2,anchor,ops});
const bridge=(money:boolean,items:boolean):CardBridge=>({money,items,stamp:'x',context:'原卡记录',rows:[],floor:0,swipe:0});

describe('player identity and asset authority',()=>{
  it('projects custody, knowledge, wallets and receipts without rewriting ledger or database proof',()=>{
    const raw=assetState(save),proof=assetRows(save);
    expect(raw.issues).toEqual([]);
    const view=visibleLedger(raw,undefined,player,source);
    expect(view.items[0]).toMatchObject({id:'if-2',owner:player,holder:player,known:[player,other]});
    expect(view.items[3]).toMatchObject({owner:player,holder:other});
    expect(view.accounts[0]).toMatchObject({id:'af-0',owner:player,cents:9500});
    expect(view.debts).toEqual([{id:'df-8',from:'af-0',to:'af-1',remaining:500}]);
    expect(view.history[8]).toMatchObject({people:[player,other],refs:['af-0','af-1','df-8']});
    expect(visibleLedger(raw,undefined,player)).toEqual(assetState(save));
    expect(raw.items[0].known).toEqual([source,player,other]);
    expect(assetRows(save)).toEqual(proof);
  });

  it('rejects new duplicate wallets and slot collisions only while linked',()=>{
    const raw=assetState(save);
    const wallet={op:'open',owner:player,name:'旧钱包',currency:'币',amount:12};
    for(const changed of [after(wallet),after({op:'equip',item:'if-3',slot:'胸'})]){
      expect(()=>guardLedger(raw,changed,undefined,player,source)).toThrow(/关联身份/);
      expect(()=>guardLedger(raw,changed,undefined,player)).not.toThrow();
    }
    const valid=after({...wallet,currency:'金'}, {...wallet,owner:other},
      {op:'unequip',item:'if-2'},{op:'equip',item:'if-3',slot:'胸'});
    expect(()=>guardLedger(raw,valid,undefined,player,source)).not.toThrow();
  });

  it('rejects loans and item exchanges between aliases, but allows a transfer between personal wallets',()=>{
    const raw=assetState(save);
    const purse={op:'open',owner:player,name:'新钱包',currency:'币',amount:12};
    for(const changed of [
      after(purse,{op:'loan',account:'af-0',dest:'ag-0',amount:1}),
      after({op:'give',item:'if-3',target:source}),
      after({op:'lend',item:'if-3',target:source}),
      after(purse,{op:'sell',item:'if-3',account:'ag-0',dest:'af-0',amount:1}),
    ]){
      expect(changed.issues).toEqual([]);
      expect(()=>guardLedger(raw,changed,undefined,player,source)).toThrow(/同一位玩家/);
      expect(()=>guardLedger(raw,changed,undefined,player)).not.toThrow();
    }
    const valid=after(purse,{op:'transfer',account:'af-0',dest:'ag-0',amount:1});
    expect(()=>guardLedger(raw,valid,undefined,player,source)).not.toThrow();
  });

  it('keeps pre-existing conflicting accounts separate without blocking unrelated edits',()=>{
    const wallet={op:'open',owner:player,name:'旧钱包',currency:'币',amount:12};
    const raw=after(wallet),changed=after(wallet,{op:'expense',account:'af-1',amount:1});
    expect(()=>guardLedger(raw,changed,undefined,player,source)).not.toThrow();
    expect(visibleLedger(changed,undefined,player,source).accounts.filter(x=>x.owner===player)
      .map(x=>[x.id,x.cents])).toEqual([['af-0',9500],['ag-0',1200]]);
  });

  it('masks linked balances, debts and transfer receipts under original card authority and restores on unlink',()=>{
    const raw=assetState(save),b=bridge(true,false);
    const view=visibleLedger(raw,b,player,source);
    expect(view.accounts).toEqual([raw.accounts[1]]);
    expect(view.debts).toEqual([]);
    expect(view.history.some(x=>x.refs.includes('af-0'))).toBe(false);
    expect(view.items[0].owner).toBe(player);
    for(const changed of [after({op:'income',account:'af-0',amount:1}),
      after({op:'transfer',account:'af-1',dest:'af-0',amount:2}),after({op:'repay',debt:'df-8',amount:1})]){
      expect(()=>guardLedger(raw,changed,b,player,source)).toThrow(/原卡维护/);
      expect(()=>guardLedger(raw,changed,b,player)).not.toThrow();
    }
    const allowed=after({op:'expense',account:'af-1',amount:1},{op:'change',item:'if-2',condition:'旧'});
    expect(()=>guardLedger(raw,allowed,b,player,source)).not.toThrow();
    expect(visibleLedger(raw,b,player)).toEqual(raw);
  });

  it('protects equipment and nested contents even in a lent container',()=>{
    const raw=assetState(save),b=bridge(false,true);
    const view=visibleLedger(raw,b,player,source);
    expect(view.items).toEqual([]);
    expect(view.history.map(r=>r.id)).toEqual(['rf-0','rf-1','rf-8']);
    expect(view.accounts[0].owner).toBe(player);
    for(const changed of [after({op:'unequip',item:'if-2'}),after({op:'move',item:'if-4',location:'随身'})]){
      expect(()=>guardLedger(raw,changed,b,player,source)).toThrow(/原卡维护/);
      expect(()=>guardLedger(raw,changed,b,player)).not.toThrow();
    }
    expect(visibleLedger(raw,b,player).items.map(x=>x.id)).toEqual(['if-2','if-4','if-5']);
  });

  it('includes old player assets in narration only when linked and allowed',()=>{
    const context=(id?:string,b?:CardBridge)=>ledgerContext(save,'钱和背包',player,[],key=>key===id?player:key,b,id);
    expect(context()).not.toMatch(/旧钱包|护符/);
    expect(context(source)).toContain('护符');
    expect(context(source)).toContain('旧钱包');
    expect(context(source,bridge(true,false))).toContain('护符');
    expect(context(source,bridge(false,true))).toContain('旧钱包');
    const masked=context(source,bridge(true,true));
    expect(masked).not.toMatch(/旧钱包|护符|船票|披风/);
    expect(masked).toContain('原卡记录');
  });
});
