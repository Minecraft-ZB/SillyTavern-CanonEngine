import {describe,it,expect} from 'vitest';
import {readAssetReference} from '../../src/hosts/sillytavern/asset-reference';
import {emptyProfile,groupFor,verifyProfile} from '../../src/hosts/sillytavern/card-map';

function fixture(stat:unknown){
  const live={chatId:'chat',sessionId:'sess',branchId:'b',enabled:true};
  const reply={mes:'selected',swipe_id:1,swipes:['previous','selected'],
    variables:[{stat_data:{玩家:{钱袋:77,金币:88}}},{stat_data:stat}]};
  const c={chatMetadata:{canonEngine:live},getCurrentChatId:()=>live.chatId,chat:[reply,{is_user:true}]};
  return {c,reply,live,read:()=>readAssetReference(c,live)};
}

describe('本局资产 · 原卡只读参考',()=>{
  it('reads public player items, description, currency and weapon without mutating the branch or card',()=>{
    const {c,read}=fixture({玩家:{物品栏:{海图:{数量:1,描述:'前往北岛的航线。',类型:'重要道具'},旧书:{数量:0}},
      常用武器:'弯刀',星币:200000,债务:{},_星币账本:[{金额:99}]},角色:{船长:{金币:100}}});
    const before=JSON.stringify(c);
    expect(read()).toMatchObject({floor:0,swipe:1,items:[{name:'海图',tag:'× 1',detail:'重要道具 · 前往北岛的航线。'}],
      wallets:[{name:'星币',tag:'200,000'}],equipment:[{name:'弯刀'}],debts:[],history:[]});
    expect(JSON.stringify(c)).toBe(before);
    expect(groupFor(['玩家','星币'])).toBe('money');
    expect(()=>verifyProfile({...emptyProfile(),enabled:true,fields:[{label:'旧方案',source:'mvu',tag:'',group:'status',path:['玩家','星币'],share:true}]})).not.toThrow();
  });
  it('keeps explicit zero balances, multiple currencies, named equipment, loans and transactions separate',()=>{
    const {read}=fixture({player:{inventory:[{name:'Star chart',qty:2,description:'Shows islands.'},'Key'],
      equipment:{head:'Leather hat'},wallet:{silver:0,gold:[42,'private annotation']},money:42,
      loans:{Captain:{remaining:6,currency:'gold'},Merchant:0},transactions:[{title:'Repairs',amount:-3}]}});
    expect(read()).toMatchObject({items:[{name:'Star chart',tag:'× 2',detail:'Shows islands.'},{name:'Key'}],
      equipment:[{name:'Leather hat',detail:'head'}],wallets:[{name:'silver',tag:'0'},{name:'gold',tag:'42'}],
      debts:[{name:'Captain',tag:'6 · gold'}],history:[{name:'Repairs',tag:'-3'}]});
  });
  it('does not cross chat, group, owner, variant, ambiguous player or missing state',()=>{
    const {c,live,reply,read}=fixture({玩家:{金币:4}});
    for(const wrong of [{chatId:'c'},{sessionId:'s'},{branchId:'other'}])
      expect(readAssetReference(c,{...live,...wrong})).toBeUndefined();
    expect(readAssetReference({...c,groupId:'g'},live)).toBeUndefined();
    expect(readAssetReference(c,{...live,manifest:[{messageId:'m',variantId:'v',role:'gm',contentHash:'h'}]})).toBeUndefined();
    reply.swipe_id=0;
    expect(read()).toBeUndefined();
    reply.swipe_id=1;
    for(const stat of [undefined,{角色:{玩家:{金币:4}}},{玩家:{金币:2},player:{gold:5}},{NPC:{背包:{书:2}}}]){
      reply.variables[1].stat_data=stat;
      expect(read()).toBeUndefined();
    }
  });
  it('bounds collections and ignores unsafe values, private fields and accessors',()=>{
    const secret={get 金币(){throw Error('do not execute')}};
    const items=Object.fromEntries(Array.from({length:140},(_,i)=>['item-'+i,{count:1,description:'<img src=x>'}]));
    const {read}=fixture({主角:{inventory:items,wallet:secret,债务:{api_key:1},_钱币:12}});
    const r=read()!;
    expect(r.limited).toBe(true);
    expect(r.items).toHaveLength(120);
    expect(r.wallets).toEqual([]);
    expect(r.debts).toEqual([]);
    expect(JSON.stringify(r)).not.toContain('img');
  });
});
