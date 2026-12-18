import { validAlias } from './story';
import {assetState,authority,guardLedger,visibleLedger,type AssetActor,type SourceEntry} from '../../core';
import {assetBatch,type Draft,type Edit} from './workshop-data';
import {clean} from './monitor-model';

export function proposedReceipts(draft:Draft,value:string){
  const batch=assetBatch(draft.entries,value);
  const names=new Map(draft.actors.map(a=>[a.id,a.name]));
  const next=assetState(draft.data,batch,new Set(names.keys()));
  const player=draft.actors.find(a=>a.player)?.id;
  guardLedger(assetState(draft.data),next,draft.bridge,player,draft.identitySource);
  if(player&&draft.identitySource)names.set(draft.identitySource,names.get(player)||player);
  return next.history.filter(h=>h.batch===batch.id).map(h=>({
    people:h.people.map(id=>names.get(id)||id).join(' → '),text:h.text,note:h.note,
  }));
}

const tasks={
  init:'初始化资产',
  turn:'整理本轮变化',
  audit:'全面核对资产',
};
export type AssetTask=keyof typeof tasks;
export function assetWish(actor:AssetActor,task:AssetTask){
  const scope={
    init:'以最新状态栏为基准，结合此前已发生的事实，建立截至现在仍持有的物品、装备和确切余额。只补缺项，不重放旧交易。仅用 register 和 open。',
    turn:'只核对最近一轮已实际发生的物品、装备和资金变化，与前一状态和已记流水对比，不补录整份历史。',
    audit:'将最新状态、历史获得与消耗、借还、装备和资金证据同现有账本逐项核对。列出差异与证据缺口，不因状态栏省略就认定已失去物品。',
  };
  return '【'+tasks[task]+'】'+actor.name+'。'+scope[task]+'先核对归属和已有记录。只为确定的差异提交一批资产提案，每笔 note 标明楼层。未知数量、币种、余额或归属请单独列出，不猜测。';
}
const inventory=/持有金|行囊|背包|当前服装|随身物品|物品栏|装备|库存|账户|现金|钱包|余额|存款|财产|资产|负债|借款|欠款|借贷|暂扣|押金|托管|抵押|贷款|分期|利息|赊账|条款|inventory|equipment|balance|wallet|escrow|hold|debt|deposit|loan/i;
const trade=/获得|收入|支付|花费|归还|赠送|交给|转账|购买|卖出|收下|借出|借入|丢失|消耗|买下|入账|结账|扣除|收款|拾取|交付|换上|穿上|取下|收起|买了|还给|交还|暂扣|冻结|托管|签收|结算|拒收|退回|退款|赊账|还款|核销|减免|免除|借贷|包裹|汇款|escrow|refund|forgive|repay|borrow/i;
const hidden=/<(think(?:ing)?|analysis|[a-z_]+_driver|[a-z_]+_protocol|bbi_image|selection|options|lore_search|memory_log|wlog|npc_log)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const statusPattern=/<(status|player_status|state|inventory|equipment|assets|背包|状态栏)(?=[\s>])[^>]*>[\s\S]*?<\/\1\s*>/gi;

// Scan only selected messages, newest first. Keep original offsets so the model
// can request the omitted parts without paging from the beginning of a turn.
export function locateAssets(entries:SourceEntry[],actor:AssetActor,mode:AssetTask,alias=''){
  const status=validAlias(alias)?new RegExp(statusPattern.source.replace('(status|','('+alias+'|status|'),'gi'):statusPattern;
  const rows:{id:string;start:number;text:string;kind:string}[]=[];
  const seen=new Set<string>();
  let panels=0,left=5400,scanned=0,partial=false;
  const add=(id:string,start:number,part:string,kind:string,cap:number)=>{
    const text=part.trim();
    if(!text||seen.has(text))return;
    if(left<80||rows.length>=16){partial=true;return;}
    const n=Math.min(cap,left);
    if(text.length>n)partial=true;
    seen.add(text);left-=Math.min(text.length,n);
    rows.push({id,start,text:clean(text.slice(0,n)),kind});
  };
  for(let i=entries.length-1;i>=0;i--){
    const e=entries[i];if(e.role==='system')continue;
    if(mode==='turn'&&scanned>=3)break;
    scanned++;
    const id='m'+e.index;
    const visible=e.text.replace(hidden,s=>' '.repeat(s.length));
    const narrative=visible.replace(status,(s,_tag,start)=>{
      if(panels<2&&(actor.player||s.includes(actor.name))&&inventory.test(s)){
        panels++;
        if(s.length<=2000)add(id,start,s,'状态栏',2000);
        else{
          const lines=s.split(/\r?\n/).filter((line:string)=>inventory.test(line));
          for(const line of lines.slice(0,8)){
            const at=Math.max(0,line.search(inventory)-48);
            add(id,start+s.indexOf(line)+at,line.slice(at),'状态栏节选',360);
          }
          partial=true;
        }
      }
      return ' '.repeat(s.length);
    });
    if(!actor.player&&!narrative.includes(actor.name))continue;
    const parts=narrative.matchAll(/[^。！？\r\n]+[。！？]?/g);
    const matches=[];
    for(const p of parts){
      const line=p[0];
      const at=line.search(inventory);
      if(at<0&&!trade.test(line))continue;
      const offset=Math.max(0,(at<0?line.search(trade):at)-80);
      matches.push({start:p.index!+offset,text:line.slice(offset).trim(),panel:at>=0});
    }
    // Prefer labelled fields even when a preset renames its status tag.
    if(left>500&&rows.length<16){
      const limit=scanned<=3?5:2;
      if(matches.length>limit)partial=true;
      for(const m of matches.reverse().sort((a,b)=>Number(b.panel)-Number(a.panel)).slice(0,limit))
        add(id,m.start,m.text,e.role==='user'?'玩家输入，需核对结果':'原文节选',230);
    }else if(matches.length)partial=true;
  }
  return {rows,scanned,partial};
}

export function assetInquiry(draft:Draft,wish:string,pins:string[],alias=''){
  const task=(Object.keys(tasks) as AssetTask[]).find(k=>wish.startsWith('【'+tasks[k]+'】'));
  if(!task&&!pins.includes('assets')&&!inventory.test(wish)&&!/物品|行李|收支|装备|资金|记账|暂扣|托管|借贷|欠款|核销/.test(wish))return;
  const picked=draft.actors.find(a=>pins.includes('owner/'+a.id));
  const actor=picked||draft.actors.find(a=>a.local&&wish.includes(a.name))||draft.actors.find(a=>a.player);
  if(!actor)return;
  const mode=task||'audit';
  const located=locateAssets(draft.entries,actor,mode,alias);
  const state=visibleLedger(assetState(draft.data),draft.bridge,draft.actors.find(a=>a.player)?.id,draft.identitySource),id=actor.id;
  const items=state.items.filter(a=>a.owner===id||a.holder===id);
  const accounts=state.accounts.filter(a=>a.owner===id);
  const accountIds=new Set(accounts.map(a=>a.id));
  const debts=state.debts.filter(d=>d.remaining&&(accountIds.has(d.from)||accountIds.has(d.to)||d.external?.actorId===id));
  const holds=state.holds.filter(h=>h.status==='open'&&(h.owner===id||h.target===id||(h.kind==='money'&&(accountIds.has(h.account)||(!!h.dest&&accountIds.has(h.dest))))));
  const history=state.history.filter(h=>h.people.includes(id)).slice(-6).reverse();
  const records=[...accounts,...holds,...debts,...items,...history];
  const selected:typeof records=[];
  let size=0;
  for(const row of records){
    const s=clean(JSON.stringify(row));
    if(size+s.length>4200)break;
    size+=s.length;selected.push(row);
  }
  const facts={任务:tasks[mode],主体:actor,...(authority(draft.bridge)?{禁止重复登记:authority(draft.bridge)}:{}),本局已登记:{物品:items.length,账户:accounts.length,暂扣:holds.length,借款:debts.length,最近流水:history.length},
    记录节选_金额单位为百分之一:selected,记录有省略:records.length>selected.length,
    已扫描楼层:located.scanned,候选有省略:located.partial,候选依据:located.rows};
  const detail='已扫描 '+located.scanned+' 层，定位 '+located.rows.length+' 段候选依据'+
    (located.rows.length?' · '+[...new Set(located.rows.map(r=>'#'+r.id.slice(1)))].slice(0,6).join('、'):'')+
    (located.partial||facts.记录有省略?' · 部分节选，需按编号补查':'');
  return {facts,detail,task,actor,items};
}

export function checkAssetProposal(info:ReturnType<typeof assetInquiry>,edits:Edit[]){
  if(!info?.task||!edits.length)return;
  if(edits.length!==1||edits[0].id!=='assets'||edits[0].field!=='操作')throw Error('资产整理只能提交资产操作。请另开一批处理其他资料。');
  const ops=JSON.parse(edits[0].after);
  const names=new Set(info.items.filter(x=>x.owner===info.actor.id).map(x=>x.name.trim()));
  for(const op of ops){
    if(!op.note?.trim?.())throw Error('资产提案未标明依据，请补充楼层后重试。');
    if(info.task!=='init')continue;
    if(!['register','open'].includes(op.op)||op.owner!==info.actor.id)throw Error('初始化只允许为选中对象登记物品和账户，不结算交易。');
    if(op.op==='register'){
      const name=String(op.name||'').trim();
      if(names.has(name))throw Error('初始化发现同名物品，请改用「全面核对资产」，避免重复登记。');
      names.add(name);
    }
  }
}
