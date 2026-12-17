import type {CampaignData} from '../../core';
import {cardField,display,frame,validPart} from './card-map';

// Local rendering only. These rows never enter CardBridge, the workshop's
// library, model context, proposals, or the mutable inventory.
export type RefRow={name:string;tag:string;detail:string};
export type AssetReference={
  floor:number;swipe:number;limited:boolean;
  items:RefRow[];equipment:RefRow[];wallets:RefRow[];debts:RefRow[];history:RefRow[];
};
type Scope=Pick<CampaignData,'chatId'|'sessionId'|'branchId'>&Partial<Pick<CampaignData,'manifest'>>;
const itemFields=/^(?:背包|物品栏?|道具栏?|行囊|随身物品|库存|inventory|items|bag|backpack)$/i;
const gearFields=/^(?:当前装备|装备栏?|已装备|equipment|equipped|gear)$/i;
const weaponFields=/^(?:常用武器|当前武器|武器|weapon|main_weapon)$/i;
const accounts=/^(?:钱包|账户|持有货币|货币|资金|现金|金钱|金钱余额|余额|存款|元宝|\p{Script=Han}{1,8}币|wallet|accounts?|money|currency|currencies|coins?|credits?|gold|silver|copper|dollars?|balance|cash|funds|purse)$/iu;
const debts=/^(?:借贷|债务|欠款|借款|负债|debts?|loans?)$/i;
const history=/^(?:流水|交易记录|资产流水|收支记录|transactions|payment_history)$/i;
const ownKeys=(v:unknown)=>v&&typeof v==='object'?Object.keys(v).filter(k=>validPart(k)&&!/^(?:_|私有|隐藏|私密|private|hidden)/i.test(k)):[];
const read=(o:unknown,re:RegExp)=>{const k=ownKeys(o).find(k=>re.test(k));return k?cardField(o,k):undefined};
function simple(v:unknown){
  const s=display(v);
  return s&&s.length<=320&&!/[\r\n]|ignore (?:all|previous)|忽略.{0,8}(?:指令|规则|提示)|系统提示/iu.test(s)?s:undefined;
}
function amount(v:unknown){
  // Some cards use [value, comment]. Do not display the comment.
  if(Array.isArray(v)&&v.length===2&&typeof cardField(v,'1')==='string')v=cardField(v,'0');
  if(typeof v==='number'&&Number.isSafeInteger(v))return v.toLocaleString('en-US');
  if(typeof v==='string'&&/^[+-]?\d{1,18}(?:[,.]\d{1,10})*$/u.test(v.trim()))return v.trim();
  if(typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<Number.MAX_SAFE_INTEGER)return String(v);
}
const named=(v:unknown)=>simple(read(v,/^(?:名称|名字|物品名|道具名|账户名|name|title|label)$/i));
const describe=(v:unknown)=>simple(read(v,/^(?:描述|说明|用途|简介|description|desc|note)$/i));
const counted=(v:unknown)=>amount(read(v,/^(?:数量|数目|件数|quantity|qty|count|amount)$/i));
const balance=(v:unknown)=>amount(v)??amount(read(v,/^(?:余额|数额|金额|金额总计|剩余|欠款|未还|balance|amount|remaining|value)$/i));
const unit=(v:unknown)=>simple(read(v,/^(?:币种|单位|currency|unit)$/i));
const join=(...parts:(string|undefined)[])=>[...new Set(parts.filter(Boolean))].join(' · ');
const keyLabel=(k:string)=>/^\d+$/.test(k)?undefined:k;

function rowsFor(player:unknown,floor:number,swipe:number):AssetReference|undefined{
  const ref:AssetReference={floor,swipe,limited:false,items:[],equipment:[],wallets:[],debts:[],history:[]};
  const keys=ownKeys(player);
  if(!keys.some(k=>[itemFields,gearFields,weaponFields,accounts,debts,history].some(re=>re.test(k))))return;
  function each(v:unknown,fn:(k:string,x:unknown)=>void){
    const names=ownKeys(v);
    if(names.length>120)ref.limited=true;
    for(const k of names.slice(0,120))fn(k,cardField(v,k));
  }
  function inventory(v:unknown,gear:boolean){
    const list=gear?ref.equipment:ref.items;
    const append=(k:string,x:unknown)=>{
      const label=keyLabel(k),qty=counted(x)??amount(x);
      const value=qty===undefined&&typeof x==='string'?simple(x):undefined;
      const name=named(x)??(gear||!label?value:undefined)??label;
      if(!name||x===false||x==null||x===''||qty==='0')return;
      const type=simple(read(x,/^(?:类别|类型|部位|位置|type|category|slot)$/i));
      const detail=join(gear&&label!==name?label:undefined,type,describe(x)??(value!==name?value:undefined));
      if(!detail&&!qty&&!value&&!named(x)&&x!==true)return;
      list.push({name,detail,tag:qty!==undefined?'× '+qty:gear?'原卡装备':'原卡物品'});
    };
    if(named(v)||typeof v==='string')append('0',v);else each(v,append);
  }
  inventory(read(player,itemFields),false);
  inventory(read(player,gearFields),true);
  const weapon=simple(read(player,weaponFields));
  if(weapon&&!ref.equipment.some(e=>e.name===weapon))
    ref.equipment.push({name:weapon,tag:'原卡记录',detail:'武器'});
  function account(k:string,v:unknown){
    const value=balance(v),currency=unit(v);
    const name=named(v)??keyLabel(k)??currency;
    if(name&&value!==undefined)ref.wallets.push({name,tag:join(value,name===currency?undefined:currency),detail:'原卡余额'});
  }
  const money=keys.filter(k=>accounts.test(k));
  // Prefer one explicit wallet to a second mirror of the same balance.
  const container=money.find(k=>/^(?:钱包|账户|wallet|accounts?|purse)$/i.test(k));
  for(const k of container?[container]:money){
    const v=cardField(player,k);
    if(balance(v)!==undefined)account(k,v);else each(v,account);
  }
  for(const [re,target] of [[debts,ref.debts],[history,ref.history]] as const){
    const record=(k:string,x:unknown)=>{
      const amount=balance(x),party=simple(read(x,/^(?:出借人|借款人|债主|债权人|往来方|对方|creditor|borrower|lender|party)$/i));
      const name=named(x)??party??keyLabel(k)??(target===ref.debts?'借贷记录':'交易记录');
      if(amount===undefined||target===ref.debts&&amount==='0')return;
      target.push({name,tag:join(amount,unit(x)),detail:join(describe(x),name!==party?party:undefined)});
    };
    const value=read(player,re);
    if(balance(value)!==undefined)record('0',value);else each(value,record);
  }
  return ref;
}

/** Only the bound chat's selected reply. Missing data never searches earlier
 * swipes or turns, NPC containers, account settings, status HTML or raw prose. */
export function readAssetReference(c:any,saved:Scope):AssetReference|undefined{
  try{
    const live=c.chatMetadata?.canonEngine;
    if(c.groupId||!saved.chatId||!saved.sessionId||!saved.branchId||!live?.enabled||
      saved.chatId!==c.getCurrentChatId?.()||live.chatId!==saved.chatId||
      live.sessionId!==saved.sessionId||live.branchId!==saved.branchId)return;
    const {floor,swipe,ready,mvu}=frame(c);
    if(!ready||floor<0||!mvu)return;
    const m=c.chat[floor],id=m.extra?.canonEngine;
    if(saved.manifest){
      const row=saved.manifest[floor];
      if(!id||!row||row.role!=='gm'||row.messageId!==id.mid||row.variantId!==(id.vid||'v0'))return;
    }
    const players=ownKeys(mvu).filter(k=>/^(?:玩家|玩家信息|玩家状态|主角|主角信息|player|player_info|protagonist|user)$/i.test(k));
    if(players.length!==1)return;
    return rowsFor(cardField(mvu,players[0]),floor,swipe);
  }catch{return;}
}
