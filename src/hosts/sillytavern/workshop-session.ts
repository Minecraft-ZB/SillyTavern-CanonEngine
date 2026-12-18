import { observePrompt } from './prompt-samples';
import { applyPrompt, assetState, authority, guardLedger } from '../../core';
import { deepClone, newId, sha256, type CanonEngine, type CampaignData, type EngineSettings, type SourceEntry, type ModelPort, type LoreEntry } from '../../core';
import { ctx,type StHost } from './st';
import { checkpointScope,matches,monitorCenter,syncSavedIndex } from './checkpoint';
import { defaults,openAI,type ModelChoice } from './workshop-model';
import { clean, report, type Recording } from './monitor-model';
import { library, applyDraft, localOptions, type Edit, type Draft, type PromptPatch } from './workshop-data';
import { consult } from './workshop-ai';
import {assetInquiry,checkAssetProposal,proposedReceipts} from './workshop-assets';

type World=NonNullable<CanonEngine['current']>;
export type Preview={data:CampaignData;entries:SourceEntry[];world:World;summary:string;changes:string[];edits:Edit[];undo:boolean;promptPatch?:PromptPatch};
type Saved={scope:string;before:CampaignData;after:string;texts:SourceEntry[];edits:Edit[];at:number};
export interface Archive {load:()=>Promise<Saved[]>; put:(rows:Saved[])=>Promise<void>}
export function archive(scope:string):Archive{
  const access=(write?:Saved[])=>new Promise<Saved[]>((resolve,reject)=>{
    const err=()=>reject(Error('浏览器无法保存撤销快照，已暂停写入。请检查站点存储空间。'));
    const open=indexedDB.open('canon-workshop-v1',1);
    open.onupgradeneeded=()=>open.result.createObjectStore('prior');
    open.onerror=err;open.onblocked=err;
    open.onsuccess=()=>{
      const db=open.result;
      try{
        const tx=db.transaction('prior',write?'readwrite':'readonly');
        const store=tx.objectStore('prior');
        const req=write?store.put(write,scope):store.get(scope);
        tx.oncomplete=()=>{db.close();resolve(write||req.result||[]);};
        tx.onabort=()=>{db.close();err();};
      }catch{db.close();err();}
    };
  });
  return {load:()=>access(),put:async rows=>{await access(rows);}};
}

// Ignore rotating save tokens and presentation state. All edited source data and selected variants participate.
export function stamp(c:CampaignData,entries:SourceEntry[]){
  const {saveToken,integrity,uiPreferences,ledgerRecords,integrationCache,...source}=c;
  return sha256(JSON.stringify([source,entries.map(e=>[e.messageId,e.variantId,e.contentHash])]));
}
export function changedMessages(before:SourceEntry[],after:SourceEntry[]){
  if(before.length!==after.length)throw Error('聊天楼层已经改变');
  return after.filter((e,i)=>{
    const prev=before[i];
    if(e.messageId!==prev.messageId||e.variantId!==prev.variantId||e.index!==prev.index||e.role!==prev.role)throw Error('消息版本已经切换');
    return e.text!==prev.text;
  });
}
export function replaceSelected(chat:any[],entries:SourceEntry[],next:SourceEntry[]){
  const changed=changedMessages(entries,next);
  for(const e of changed){
    const m=chat[e.index];
    if(!m||m.mes!==entries[e.index]?.text)throw Error('原文已经改变，请刷新资料后重试');
    if(m.swipes?.length&&(m.swipes[m.swipe_id??0]!==m.mes))throw Error('选中的回复和候选版本不一致，已停止写入');
  }
  for(const e of changed){
    const m=chat[e.index];m.mes=e.text;
    if(m.swipes?.length)m.swipes[m.swipe_id??0]=e.text;
  }
}
export function applyLocal(engine:CanonEngine,host:StHost,global:Partial<EngineSettings>){
  Object.assign(engine.settings,global,matches(host)?localOptions(host.getCampaign()):{});
}
function impact(before:CampaignData,after:CampaignData,entries:SourceEntry[],next:SourceEntry[],name:(id:string)=>string){
  const changed=changedMessages(entries,next);
  const old=new Map(before.ledgerRecords.map(r=>[r.recordId,r]));
  const updates:string[]=[];
  for(const r of after.ledgerRecords){
    const prev=old.get(r.recordId);
    old.delete(r.recordId);
    if(prev&&JSON.stringify(prev)===JSON.stringify(r))continue;
    updates.push((prev?'更新':'新增')+' · 账本 '+r.sequence+' · '+r.summary);
  }
  for(const r of old.values())updates.push('移出 · 账本 '+r.sequence+' · '+r.summary);
  const plans=after.planRevisions.filter(p=>p.status==='stale'&&before.planRevisions.some(q=>q.planId===p.planId&&q.status==='active'));
  const a=assetState(before),b=assetState(after);
  const delta=(src:typeof a,dst:typeof a,op:string)=>{
    const ids=new Set(src.history.map(v=>v.id));
    return dst.history.filter(v=>!ids.has(v.id)).map(v=>op+' #'+v.floor+' · '+v.people.map(name).join(' → ')+' · '+v.text+(v.note?' · '+v.note:''));
  };
  const assets=[...delta(a,b,'计入'),...delta(b,a,'移出'),...b.issues.filter(v=>!a.issues.includes(v))];
  const loreBefore=(before.worldSettings?.overrides||[]).filter(o=>o.kind==='lore'&&o.action==='disable').length;
  const loreAfter=(after.worldSettings?.overrides||[]).filter(o=>o.kind==='lore'&&o.action==='disable').length;
  const loreNote=loreBefore!==loreAfter?`本局世界书静默屏蔽 ${loreBefore} → ${loreAfter} 条 · `:'';
  const orderNote=before.originalVersion!==after.originalVersion?'原作顺位已更新 · ':'';
  const summary=loreNote+orderNote+(assets.length?'资产变化 '+assets.length+' 项 · ':'')+'改动原文 '+changed.length+' 层 · 账本变化 '+updates.length+' 条 · 计划失效 '+plans.length+' 项'+
    (changed.length?'。从 #'+changed[0].index+' 起核对后续 '+(entries.length-changed[0].index-1)+' 层。其他候选回复保持原样。':'')+
    '。保存后重新核对数据库。';
  return {summary,changes:[...assets,...updates]};
}

export class Session{
  choice:ModelChoice={...defaults};
  readonly id:string;
  readonly source:CampaignData;
  readonly entries:SourceEntry[];
  readonly draft:Draft;
  readonly scope:string;
  private readonly bridgeStamp?:string;
  private active?:{d:Draft;key:string};
  constructor(readonly engine:CanonEngine,readonly host:StHost,readonly lore:LoreEntry[],readonly store:Archive=archive(checkpointScope(host))){
    if(!matches(host)||!engine.current||engine.isBusy()||engine.status.phase==='reconciling')throw Error('请等本局就绪，再打开工作台');
    this.source=host.getCampaign()!;
    this.scope=checkpointScope(host);
    this.entries=host.readTranscript();
    this.id=stamp(this.source,this.entries);
    this.draft=library(engine,this.entries,lore,host.cardBridge?.(this.entries));
    this.bridgeStamp=this.draft.bridge?.stamp;
    const last=monitorCenter(host)?.latest;
    if(last)this.draft.sheets.set('monitor',{id:'monitor',group:'运行监控',title:'最近一次运行诊断',edit:new Map(),values:{报告:report(last)}});
  }
  same(){
    return checkpointScope(this.host)===this.scope&&this.source===this.host.getCampaign()&&!this.source.pendingTransaction;
  }
  verify(write=false){
    if(!this.same()||this.id!==stamp(this.source,this.host.readTranscript()))throw Error('本局或消息版本已变，旧提案已失效，请刷新资料。');
    if(this.bridgeStamp!==this.host.cardBridge?.(this.entries)?.stamp)throw Error('原卡变量或桥接方案已变，旧提案已失效，请刷新资料。');
    if(write&&(!this.host.isWriter()||this.source.recoveryState.status==='unsaved'))throw Error('请先确认本页有写入权，且酒馆已成功保存。');
  }
  private guardAssets(data:CampaignData){
    if(this.draft.identitySource||authority(this.draft.bridge))guardLedger(assetState(this.source),assetState(data),this.draft.bridge,this.draft.actors.find(a=>a.player)?.id,this.draft.identitySource);
  }
  async watch<T>(op:string,signal:AbortSignal,run:(rec?:Recording)=>Promise<T>){
    this.verify();
    if(this.engine.isBusy()||this.engine.status.phase==='reconciling')throw Error('请等当前回合结束');
    const rec=monitorCenter(this.host)?.begin({id:newId('work'),op,started:Date.now(),messages:this.entries.length,revision:this.source.revision,pack:this.source.packVersion});
    const done=rec?.begin(op);
    try{
      const value=await run(rec);
      done?.('ok');
      rec?.finish({outcome:'committed',notes:[],revision:this.host.getCampaign()?.revision??this.source.revision});
      return value;
    }catch(e){
      const msg=clean((e as Error).message);
      if(e instanceof AnalysisNeeded){
        done?.('skipped',msg);
        rec?.finish({outcome:'committed',notes:[msg],revision:this.source.revision});
        throw e;
      }
      done?.(signal.aborted?'cancelled':'failed',msg);
      const where=rec?.entry.steps.find(s=>s.state==='failed'&&s.key!==op)?.key||op;
      rec?.finish({outcome:signal.aborted?'cancelled':'failed',where,reason:msg,notes:[],revision:this.source.revision});
      throw e;
    }
  }
  async ask(wish:string,selected:string[],history:string[],signal:AbortSignal,progress:(s:string)=>void){
    return this.watch('work_query',signal,async rec=>{
      const info=assetInquiry(this.draft,wish,selected,this.host.promptPolicy?.().status);
      if(info){progress(info.detail);rec?.add('work_evidence','ok',info.detail);}
      const init=info?.task==='init'&&this.choice.mode!=='native'&&this.choice.mode!=='read';
      const send=await openAI(signal,rec,this.choice,init);
      const answer=await consult(this.draft.sheets,wish,selected,history,async(system,user)=>{
        if(!this.same()||this.engine.isBusy())throw Error('对话状态已改变，查询中止');
        const messages=[{role:'system' as const,content:applyPrompt(this.host.promptPolicy?.(),'workshop',system)},{role:'user' as const,content:user}];
        observePrompt('workshop',messages);
        return send('work_ai',messages,4096);
      },s=>{progress(s);rec?.add('work_read','ok',s);},info,init).catch(e=>{
        if(!signal.aborted&&!rec?.entry.steps.some(s=>s.state==='failed'))rec?.add('work_result','failed',String(e.message));
        throw e;
      });
      signal.throwIfAborted();
      const checked=rec?.begin('work_result');
      try{
        if(this.choice.mode==='read'&&answer.edits.length)throw Error('当前为只读模式，已拦截修改提案。');
        checkAssetProposal(info,answer.edits);
        if(answer.edits[0]?.id==='assets')proposedReceipts(this.draft,answer.edits[0].after);
        this.verify();
        checked?.('ok',answer.edits.length?'改动已校验':'答复未附带提案，本局未改动');
      }catch(e){
        checked?.('failed',(e as Error).message);throw e;
      }
      if(answer.edits.length)rec?.add('work_propose','ok','已校验 '+answer.edits.length+' 项改动，等待玩家确认');
      return {...answer,evidence:info?.detail};
    });
  }
  async available(){
    const rows=await this.store.load();
    return rows.find(r=>r.scope===this.scope&&r.after===this.id);
  }
  async preview(edits:Edit[],signal:AbortSignal,paid:boolean,progress:(s:string)=>void,undo?:Saved):Promise<Preview>{
    return this.watch('work_preview',signal,async rec=>{
      this.verify(true);
      const key=JSON.stringify(edits);
      let d:Draft;
      if(undo){
        if(undo.after!==this.id||undo.scope!==this.scope)throw Error('当前版本不能撤销此批');
        const entries=deepClone(this.entries);
        for(const e of undo.texts)entries[e.index]=deepClone(e);
        d={...this.draft,data:deepClone(undo.before),entries,changed:new Set()};
        if(d.data.branchId!==this.source.branchId||d.data.sessionId!==this.source.sessionId||d.data.packHash!==this.source.packHash||d.data.chatId!==this.source.chatId)
          throw Error('撤销副本与本局不匹配');
        changedMessages(this.entries,d.entries);
      }else if(paid&&this.active?.key===key)d=this.active.d;
      else{
        d=library(this.engine,this.entries,this.lore,this.draft.bridge);
        applyDraft(d,edits,(e,text)=>this.host.workshopHash(e,text));
        this.active={d,key};
      }
      const c=d.data;
      if(this.draft.bridge)for(const e of changedMessages(this.entries,d.entries))this.host.guardCardText?.(this.entries[e.index].text,e.text);
      this.guardAssets(c);
      c.recoveryState=deepClone(undo?.before.recoveryState??this.source.recoveryState);
      let model:ModelPort|undefined,calls=0;
      if(paid){
        const send=await openAI(signal,rec,this.choice);
        model={
          generateDraft:async()=>{throw Error('预演禁止生成剧情');},
          runTask:async(task,msgs,opts)=>{
            if(!this.same()||this.engine.isBusy())throw Error('对话已被切换或正在生成');
            if(++calls>8)throw Error('本批已用 8 次重建请求。已保留预演进度，继续前请再次确认。');
            progress('预演旧楼层 · 第 '+calls+' / 8 次请求 · '+task);
            return send(task,msgs,Math.min(16384,opts.maxTokens||4096),opts.signal);
          },
        };
      }
      progress('正在内存副本中重建世界线…');
      const world=await this.engine.previewWorkshop(c,d.entries,model,signal);
      this.verify(true);
      this.guardAssets(c);
      const issue=world.replay.issue;
      if(issue){
        if(issue.status==='conflict')throw Error('#'+issue.index+' 与本局冲突，未写入。'+issue.reasons.join(' / '));
        throw new AnalysisNeeded('从 #'+issue.index+' 开始需要重新分析。可能涉及其后 '+(d.entries.length-issue.index-1)+' 层。');
      }
      for(const id of d.changed)if(!c.ledgerRecords.some(r=>r.recordId===id))throw Error('重建将替换同批编辑的记录。请先单独改原文，再刷新并修改记录。');
      c.revision=this.source.revision+1;
      c.integrity=this.source.integrity;c.uiPreferences=deepClone(this.source.uiPreferences);
      c.configRevisions.push({at:Date.now(),summary:(undo?'撤销工作台改动':'工作台写入')+' · '+edits.length+' 项'});
      this.active=undefined;
      return {data:c,entries:d.entries,world,...impact(this.source,c,this.entries,d.entries,id=>world.index.entityName(id)||id),edits:deepClone(edits),undo:!!undo,...(d.promptPatch?{promptPatch:deepClone(d.promptPatch)}:{})};
    });
  }
  async commit(plan:Preview,signal:AbortSignal,global:Partial<EngineSettings>,saved?:()=>void,applyPromptPatch?:(patch:PromptPatch)=>void){
    return this.watch(plan.undo?'work_undo':'work_save',signal,async rec=>{
      this.verify(true);
      const {host,engine,source}=this;
      const changed=changedMessages(this.entries,plan.entries);
      if(this.draft.bridge)for(const e of changed)host.guardCardText?.(this.entries[e.index].text,e.text);
      const texts=changed.map(e=>this.entries[e.index]);
      const data=plan.data;
      this.guardAssets(data);
      if(!source.saveToken||!matches(host)||source.revision+1!==data.revision)throw Error('当前存档尚未确认或版本不符');
      const before=source.saveToken;
      const expected=stamp(data,plan.entries);
      await engine.installWorkshop(data,plan.world,async()=>{
        this.verify(true);
        if(plan.edits.some(e=>e.id.startsWith('book:'))){
          const fresh=await host.lore.entries();
          if(JSON.stringify(fresh)!==JSON.stringify(this.lore))throw Error('世界书来源已经变动，请刷新后再试');
        }
        if(!(await host.verifySaved(before,this.entries)).ok)throw Error('服务器版本与预览不一致，未写入。请重新打开当前聊天后再核对。');
        const rows=await this.store.load();
        await this.store.put([{scope:this.scope,before:deepClone(source),after:expected,texts,edits:plan.edits,at:Date.now()},...rows.slice(0,1)]);
        rec?.add('work_backup','ok','已保存本地撤销副本');
        signal.throwIfAborted();
        this.verify(true);
        if(source.saveToken!==before)throw Error('存档在准备期间发生变化');
        this.guardAssets(data);
        const chat=ctx().chat;
        replaceSelected(chat,this.entries,plan.entries);
        host.setCampaign(data);
        try{
          if(host.getCampaign()!==data||stamp(data,host.readTranscript())!==expected)throw Error('写入前确认未通过');
          await host.save();
          if(!matches(host)||host.getCampaign()!==data)throw Error('保存期间切换对话，请返回原局核对');
          if(!data.saveToken||!(await host.verifySaved(data.saveToken,plan.entries)).ok)throw Error('服务器读回不一致');
          rec?.add('verify_save','ok','已读回本局版本与改动的楼层');
        }catch(e){
          if(host.getCampaign()===data&&ctx().chat===chat&&matches(host)&&host.isWriter()&&stamp(data,host.readTranscript())===expected){
            replaceSelected(chat,plan.entries,this.entries);
            host.setCampaign(source);
            if((await host.verifySaved(before,this.entries)).ok)throw e;
            if(!data.saveToken||!(await host.verifySaved(data.saveToken,plan.entries)).ok||host.getCampaign()!==source)
              throw Error('未确认服务器的当前版本，已停止覆盖。保留了本机副本，请重新打开本局核对。');
            try{await host.save();}catch{throw Error('服务器保存和回滚均未确认。已保留本地副本，请先核对存档。');}
          }
          throw e;
        }
        applyLocal(engine,host,global);
        if(plan.promptPatch&&applyPromptPatch)applyPromptPatch(plan.promptPatch);
      });
      if(host.getCampaign()===data)for(const e of changed){
        try{ctx().updateMessageBlock?.(e.index,ctx().chat[e.index]);}catch{/* refresh can restore the view */}
      }
      saved?.();
      return syncSavedIndex(host,data,rec);
    });
  }
}
export class AnalysisNeeded extends Error {}
