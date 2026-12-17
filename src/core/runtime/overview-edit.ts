import { deepClone } from '../domain/util';
import type { CanonEngine } from './engine';
import { fixedDate, validateOrder } from './original-order';
import { earliestChange } from './replay';
import type { CampaignData, OriginalEvent, OriginalOrder } from './types';

export type OverviewEdit =
  | { kind:'move'; originalId:string; targetId:string; position:'before'|'after' }
  | { kind:'cause'; originalId:string; causeId:string|null; note?:string };

export interface OverviewEditPreview {
  edits:readonly OverviewEdit[];
  rows:OriginalEvent[];
  order?:OriginalOrder;
  lockedIds:string[];
  changes:string[];
}

// The UI gets disposable copies. Keep the binding and the exact requested operations
// off the preview so a copied, forged or mutated preview cannot authorize a write.
const previews = new WeakMap<OverviewEditPreview, {
  engine:CanonEngine; campaign:CampaignData; current:CanonEngine['current']; stamp:string; edits:string;
}>();

const stale = '聊天、进度或原作线已变化，请重新打开剧情总览。';
const locked = '起点之前、已完成和当前下一幕均已锁定，只能调整之后的剧情。';

/** Replay all edits against the same saved original line, never against a prior draft. */
export function previewOverviewEdit(engine:CanonEngine, edits:readonly OverviewEdit[], base?:OverviewEditPreview):OverviewEditPreview {
  const c=engine.campaign(), {host,current}=engine;
  if(!c?.enabled || !c.chatId || host.chatId()!==c.chatId || host.isGroup()) throw Error(stale);
  if(!c.originalLine?.length) throw Error('请先在世界解析中心保存原作线。');
  if(engine.isBusy() || engine.status.phase==='reconciling' || c.pendingTransaction || c.recoveryState.status==='unsaved')
    throw Error('请等本局处理和保存完毕再编辑。');
  if(!current || current.replay.issue || current.replay.fingerprint!==c.transcriptFingerprint || current.index.pack.hash!==c.packHash)
    throw Error('本局进度还未核对完毕，请先检查最新楼层。');
  if(c.originalOrder) validateOrder(c.originalLine,c.originalOrder);
  const at=engine.originalProgress()?.at;
  const originalEdges=(c as CampaignData&{originalEdges?:readonly {from:string;to:string;relation:string}[]}).originalEdges;
  const stamp=JSON.stringify([c.chatId,c.sessionId,c.branchId,c.packHash,c.revision,engine.epoch,host.integrity(),
    c.transcriptFingerprint,c.originalVersion,c.originalOrder,c.originalOmissions,c.originalLine,at,originalEdges]);
  const prior=base && previews.get(base);
  if(base!==undefined && (!prior || prior.engine!==engine || prior.campaign!==c || prior.current!==current || prior.stamp!==stamp))
    throw Error(stale);

  const rows=deepClone(c.originalLine), order=deepClone(c.originalOrder);
  const index=new Map(rows.map(row=>[row.id,row]));
  if(index.size!==rows.length || rows.some(r=>!r.id)) throw Error('原作线有重复或缺失的编号，请先核对原作线。');
  const lockedIds=order ? order.ids.slice(0,(at ?? order.ids.length)+1) : [];
  const protectedIds=new Set(lockedIds);
  const moves=new Set<string>(), causes=new Map<string,Extract<OverviewEdit,{kind:'cause'}>>();
  const request=deepClone(edits);
  for(const edit of request){
    const id=edit.originalId;
    if(!index.has(id)) throw Error('只能编辑当前原作线中的事件。');
    if(protectedIds.has(id)) throw Error(locked);
    if(edit.kind==='move'){
      if(!order) throw Error('日历模式按时间排列，请先启用原作顺位。');
      const from=order.ids.indexOf(id);
      if(from<0 || !order.ids.includes(edit.targetId)) throw Error('只能在已加入顺位的剧情之间移动。');
      if(id===edit.targetId || !['before','after'].includes(edit.position)) throw Error('请选择另一个位置。');
      order.ids.splice(from,1);
      const to=order.ids.indexOf(edit.targetId)+(edit.position==='after'?1:0);
      if(to<lockedIds.length) throw Error(locked);
      order.ids.splice(to,0,id);
      moves.add(id);
    }else if(edit.kind==='cause'){
      if(edit.causeId!==null && !index.has(edit.causeId)) throw Error('只能选择当前原作线中的事件作为前因。');
      if(edit.causeId===id) throw Error('不能将这幕设为自己的前因。');
      causes.set(id,edit);
    }else throw Error('无法识别这次修改。');
  }

  const changes:string[]=[];
  const rank=new Map(order?.ids.map((id,i)=>[id,i]));
  const before=new Map(c.originalOrder?.ids.map((id,i)=>[id,i]));
  for(const id of moves){
    const from=before.get(id)!, to=rank.get(id)!;
    if(from!==to) changes.push('「'+index.get(id)!.title+'」从第 '+(from+1)+' 幕移到第 '+(to+1)+' 幕');
  }
  const changed=new Set<string>();
  for(const [id,edit] of causes){
    const row=index.get(id)!;
    const old=row.causeId, next=edit.causeId ?? undefined;
    const note=edit.note?.trim();
    if(old===next && (!note || !next || note===row.causeNote)) continue;
    const label=(key?:string)=>key ? (rank.has(key)?'第 '+(rank.get(key)!+1)+' 幕':'')+'「'+(index.get(key)?.title || '未收录')+'」' : '无';
    if(next){
      row.causeId=next;
      row.causeNote=note || '手动指定前因';
    }else{
      delete row.causeId;
      delete row.causeNote;
    }
    row.edited=true;
    changed.add(id);
    changes.push(old===next ? label(id)+'的前因说明改为「'+note+'」' :
      label(id)+'前因从'+label(old)+'改为'+label(next)+(next && note?'（'+note+'）':''));
  }

  // Preserve unrelated legacy links. Reject new cycles, including mixed calendar/order
  // chains, and moves that would reverse a previously valid ordered dependency.
  for(const row of rows){
    if(!row.causeId) continue;
    const parent=index.get(row.causeId);
    if(!parent) continue;
    const a=rank.get(parent.id), b=rank.get(row.id);
    if(a!==undefined && b!==undefined){
      if(a>=b && (changed.has(row.id) || before.get(parent.id)!<before.get(row.id)!))
        throw Error('「'+parent.title+'」须排在「'+row.title+'」之前，请先调整或解除前因。');
    }else if(changed.has(row.id) && !(b!==undefined && fixedDate(parent)) && parent.tick>=row.tick){
      throw Error('日历事件的前因时间必须更早。');
    }
    if(!changed.has(row.id)) continue;
    const seen=new Set([row.id]);
    let ancestor:OriginalEvent|undefined=parent;
    while(ancestor){
      if(seen.has(ancestor.id)) throw Error('前因不能连成循环，请重新选择。');
      seen.add(ancestor.id);
      ancestor=ancestor.causeId ? index.get(ancestor.causeId) : undefined;
    }
  }
  if(originalEdges?.length){
    const ORDER_RELATIONS=new Set(['precedes','requires','causes']);
    const orderedEdges=originalEdges.filter(e=>ORDER_RELATIONS.has(e.relation)&&index.has(e.from)&&index.has(e.to));
    const adj=new Map<string,string[]>();
    const parents=new Map<string,string[]>();
    const link=(map:Map<string,string[]>,k:string,v:string)=>{const list=map.get(k); if(list) list.push(v); else map.set(k,[v]);};
    for(const edge of orderedEdges){
      if(edge.from===edge.to) throw Error('前因不能连成循环，请重新选择。');
      const a=rank.get(edge.from), b=rank.get(edge.to);
      if(a!==undefined && b!==undefined && a>=b && (changed.has(edge.to) || before.get(edge.from)!<before.get(edge.to)!))
        throw Error('「'+index.get(edge.from)!.title+'」须排在「'+index.get(edge.to)!.title+'」之前，请先调整或解除前因。');
      link(adj,edge.from,edge.to);
      link(parents,edge.to,edge.from);
    }
    const color=new Map<string,1|2>();
    const visit=(id:string)=>{
      color.set(id,1);
      for(const next of adj.get(id)||[]){
        const st=color.get(next);
        if(st===1) throw Error('前因不能连成循环，请重新选择。');
        if(!st) visit(next);
      }
      color.set(id,2);
    };
    for(const id of adj.keys()) if(!color.get(id)) visit(id);
    if(changed.size){
      for(const row of rows) if(row.causeId && index.has(row.causeId)) link(parents,row.id,row.causeId);
      for(const startId of changed){
        const stack=[...(parents.get(startId)||[])];
        const visited=new Set<string>();
        while(stack.length){
          const cur=stack.pop()!;
          if(cur===startId) throw Error('前因不能连成循环，请重新选择。');
          if(visited.has(cur)) continue;
          visited.add(cur);
          for(const p of parents.get(cur)||[]) stack.push(p);
        }
      }
    }
  }
  const result={rows,order,lockedIds,changes,edits:request};
  previews.set(result,{engine,campaign:c,current,stamp:prior?.stamp ?? stamp,edits:JSON.stringify(request)});
  return result;
}

/** Must run inside the engine's exclusive write, immediately before persistence. */
export function verifyOverviewEdit(engine:CanonEngine, preview:OverviewEditPreview){
  const original=previews.get(preview);
  if(!original || original.engine!==engine) throw Error('请先在本局预览修改。');
  const fresh=previewOverviewEdit(engine,JSON.parse(original.edits),preview);
  if(JSON.stringify(fresh)!==JSON.stringify(preview)) throw Error('预览已被修改，请重新核对。');
  if(!fresh.changes.length) throw Error('没有需要保存的修改。');
  if(engine.host.isWriter && !engine.host.isWriter()) throw Error('本页只读，请在管理本局的页面编辑。');
  if(earliestChange(original.campaign.manifest,engine.host.readTranscript())!==-1) throw Error(stale);
  return {campaign:original.campaign,rows:fresh.rows,order:fresh.order};
}
