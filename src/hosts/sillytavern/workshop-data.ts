import { promptExample, promptStages, playerVoice, validNote, type PromptMode, type PromptStage, assetGuide, assetState, debtParties, recheckBatch, type AssetActor, type AssetBatch } from '../../core';
import {playerIdentitySource,authority,visibleLedger,guardLedger,type CardBridge} from '../../core';
import { DEFAULT_SETTINGS, LOCAL_LORE_MUTE_REASON, deepClone, fixedDate, interpretationsFor, newId, textHash, type CampaignData, type CanonEngine,
  type EngineSettings, type LedgerRecord, type LoreEntry, type SourceEntry, type WorldOverride } from '../../core';
import { buildLoreMutePreset, classifyLoreEntries, extractOriginalSources, extractPackSources, type LoreMutePreset, type RawLoreItem } from './lore-manager';
import { checkFormat } from './prompt-book';

export type Sheet={id:string;group:string;title:string;values:Record<string,string>;edit:Map<string,(next:string)=>void>;record?:string};
export type Library=Map<string,Sheet>;
export type Edit={id:string;field:string;before:string;after:string;why?:string};
export type PromptPatch={mode?:PromptMode;scene?:string;status?:string;exclude?:string};
export type Draft={data:CampaignData;entries:SourceEntry[];sheets:Library;changed:Set<string>;originals:SourceEntry[];actors:AssetActor[];bridge?:CardBridge;identitySource?:string;promptPatch?:PromptPatch};
export function assetBatch(entries:SourceEntry[],value:string):AssetBatch{
  const last=entries.slice().reverse().find(e=>e.role!=='system')??entries[0];
  if(!last)throw Error('请先完成一轮对话');
  const {messageId,variantId,contentHash,role}=last;
  return {id:newId('as'),at:Date.now(),anchor:{messageId,variantId,contentHash,role},ops:JSON.parse(value)};
}
type Source=CampaignData['bootstrapRecords'][number];
export const ranges:Record<string,[number,number]>={
  maxOrdinaryPlanner:[1,6],maxRepairs:[0,8],taskTimeoutMs:[5000,3600000],draftTimeoutMs:[5000,3600000],
  budgetChars:[4000,600000],horizonMinutes:[1,525600],readyWindowMinutes:[1,525600],opportunityWindowMinutes:[1,525600],
  trackerWaitMs:[0,300000],combatMaxDepth:[1,10],combatFullDepth:[0,10],combatBudgetChars:[1000,120000],
  orderLookahead:[0,10],alignmentLookahead:[0,10],
};
const invalid=(msg:string):never=>{throw Error(msg);};
const words=(text:string)=>[...new Set(text.split(/[,，、\n]/).map(v=>v.trim()).filter(Boolean))];
const show=(value:unknown)=>typeof value==='string'?value:JSON.stringify(value)??'';
const choice=(s:string,options:string[])=>options.includes(s)?s:invalid('可选值为 '+options.join('、'));
function option(k:string,text:string):unknown{
  if(!Object.hasOwn(DEFAULT_SETTINGS,k)||k==='debug')return invalid('该设置不允许在本局更改');
  const d=DEFAULT_SETTINGS[k as keyof EngineSettings];
  if(typeof d==='boolean')return choice(text,['true','false'])==='true';
  if(typeof d==='number'){
    const [lo,hi]=ranges[k]||[0,0],n=Number(text);
    if(!text.trim()||!Number.isSafeInteger(n)||n<lo||n>hi)return invalid(k+' 应为 '+lo+' 到 '+hi+' 的整数');
    return n;
  }
  if(k==='dangerLevel')return choice(text,['low','medium','high']);
  if(k==='narrativePacing')return choice(text,['slow','episodic','chapter']);
  if(k==='livingWorldMode')return choice(text,['auto','manual','off']);
  if(k==='playerVoice'){
    const v=JSON.parse(text);
    if(!v||Object.keys(v).length!==Object.keys(d).length||!Object.keys(d).every(key=>typeof v[key]==='boolean'))return invalid('请保留全部代写开关');
    return v;
  }
  if(text.length>4000)return invalid('本局设置过长');
  return text;
}
export function localOptions(c:CampaignData|null){
  const result:Partial<EngineSettings>={};
  for(const [key,value] of Object.entries(c?.workshopSettings||{})){
    try{Object.assign(result,{[key]:option(key,show(value))});}catch{/* invalid saved override */}
  }
  return result;
}
function sheet(lib:Library,id:string,group:string,title:string,record?:string):Sheet{
  if(lib.has(id))throw Error('资料编号重复 '+id);
  const s:Sheet={id,group,title,values:{},edit:new Map(),record};
  lib.set(id,s);
  return s;
}
function field(s:Sheet,key:string,value:unknown,write?:(next:string)=>void){
  s.values[key]=show(value);
  if(write)s.edit.set(key,write);
}
const text=(s:Sheet,k:string,v:string|undefined,fn:(x:string)=>void,required=false)=>field(s,k,v||'',v=>{
  if(required&&!v.trim())invalid(k+' 不能为空');
  fn(v);
});

export function library(engine:CanonEngine,entries:SourceEntry[],lore:LoreEntry[]=[],bridge?:CardBridge):Draft{
  const c=deepClone(engine.campaign()!),base=engine.basePack(),projection=engine.current!;
  const sheets:Library=new Map(),changed=new Set<string>(),originals=deepClone(entries);
  const clone=deepClone(entries);
  const name=(id:string)=>projection.index.entityName(id)||id;
  const ids=(v:string,person=false)=>{
    const arr=words(v);
    for(const id of arr)if(!projection.index.entityExists(id)||(person&&projection.index.entityKind(id)!=='person'))
      invalid('找不到'+(person?'人物':'实体')+'编号 '+id);
    return arr;
  };
  const visibility=(s:Sheet,v:LedgerRecord['visibility'])=>{
    field(s,'可见范围',v.mode,value=>v.mode=choice(value,['public','restricted','secret']) as typeof v.mode);
    field(s,'知情者编号',v.knower_ids.join(','),value=>v.knower_ids=ids(value,true));
    field(s,'知情者',v.knower_ids.map(name).join('、'));
  };
  const profile=c.playerProfiles?.slice().sort((a,b)=>b.rev-a.rev)[0]?.profile;
  const overview=sheet(sheets,'here','概况','当前检查点');
  field(overview,'本局',{version:c.revision,clock:projection.replay.state.clock,origin:c.binding.originDate,messages:clone.length,ledger:c.ledgerRecords.length,pack:c.packVersion});
  field(overview,'存档状态',c.recoveryState.status);
  field(overview,'玩家',profile?.personaName||'');
  const player=profile?.playerId||projection.index.playerId;
  const actors:AssetActor[]=[];
  const identitySource=playerIdentitySource(projection.index);
  const originalLedger=assetState(c),balances=visibleLedger(originalLedger,bridge,player,identitySource);
  const local=new Set([...(player?[player]:[]),...balances.history.flatMap(h=>h.people),...projection.replay.state.runtimeEntities.keys()]);
  for(const row of c.ledgerRecords.slice().reverse()){
    for(const ev of row.occurrences||[])if(ev.origin==='player'||ev.origin==='gm')
      for(const id of [...ev.actors,...ev.affected,...ev.locations])local.add(id);
    for(const rel of row.relations||[])for(const id of rel.people)local.add(id);
  }
  for(const id of new Set([...local,...base.entities.keys()])){
    if(id===identitySource)continue;
    const kind=projection.index.entityKind(id);
    if(player===id||['person','organization','place'].includes(kind))
      actors.push({id,name:id===player&&profile?.personaName||name(id),kind,player:id===player,local:local.has(id)});
  }
  const book=sheet(sheets,'assets','资产','本局资产 · 登记与结算');
  if(authority(bridge))field(book,'原卡分工',authority(bridge)+'不要根据聊天或状态栏重新登记这些项目。');
  field(book,'操作','',v=>{
    const batch=assetBatch(clone,v);
    if(Array.isArray(batch.ops)&&batch.ops.length===1&&batch.ops[0]?.op==='recheck'){
      recheckBatch(c,String(batch.ops[0].id));guardLedger(originalLedger,assetState(c),bridge,player,identitySource);return;
    }
    guardLedger(originalLedger,assetState(c,batch,new Set(actors.map(a=>a.id))),bridge,player,identitySource);
    (c.assetJournal??=[]).push(batch);
  });
  field(book,'玩家编号',player||'未绑定');
  field(book,'使用说明','仅提交一项编辑，操作填 JSON 数组，每项用 op 指定操作，最多24项。owner 和 target 用资产主体编号，item、inside、account、dest、debt、hold 用资产记录的 id（同批借贷的 account/dest 可用 @索引 指向更早的 open）。kind 可选 item、container、property。count 数量默认1，转交、暂扣和消耗默认整组。move 填 inside 或 location，随身表示取回。amount 为本次总额，最多两位小数且为正数，open 必须有余额证据。known 为其他知情者编号数组。reason 限100字，terms 限200字。每项可用 note 标注楼层依据。先查资产和资产流水，禁止重复入账、凭空补钱或把计划当成成交。');
  field(book,'操作及参数',assetGuide);
  field(book,'交易补充','buy 是向外部购买，sell 的 account 是卖家收款账户、dest 是买家付款账户。特殊物品可填 unique 唯一编号，普通物品不用填。押金、托管、在途转账或待签收物品用 hold_money/hold_item 冻结，签收用 settle_hold，拒收退回用 cancel_hold。借出给他人或外部用 loan，向银行/组织等外部借入或记存量欠款/赊账用 borrow（mode=existing 不动余额，可附 terms 条款），减免核销用 forgive，禁止伪造不存在的外部账户。');
  field(book,'最近流水',balances.history.slice(-5).reverse().map(h=>'#'+h.floor+' · '+h.people.map(name).join(' → ')+' · '+h.text));
  field(book,'已登记',{物品:balances.items.length,账户:balances.accounts.length,暂扣:balances.holds.filter(h=>h.status==='open').length,借款:balances.debts.length,流水:balances.history.length,暂停:balances.issues});
  for(const actor of actors)field(sheet(sheets,'owner/'+actor.id,'资产主体',actor.name),'主体',actor);
  for(const x of balances.items){
    const title=name(x.owner)+' · '+x.name+(x.owner!==x.holder?' · '+name(x.holder)+'持有':'');
    field(sheet(sheets,'asset/'+x.id,'资产',title),'记录（cents 和 remaining 单位为百分之一）',x);
  }
  for(const x of balances.accounts){
    field(sheet(sheets,'asset/'+x.id,'资产',name(x.owner)+' · '+x.name),'记录（cents 和 remaining 单位为百分之一）',x);
  }
  for(const x of balances.debts){
    const p=debtParties(balances,x,name);
    const title='借款 · '+p.lenderName+' → '+p.borrowerName+(p.isExternal?'（外部）':'');
    field(sheet(sheets,'asset/'+x.id,'资产',title),'记录（cents 和 remaining 单位为百分之一）',x);
  }
  for(const h of balances.holds){
    const st=h.status==='open'?'进行中':h.status==='settled'?'已结算':'已退回';
    const title=h.kind==='money'
      ?'暂扣资金 · '+name(h.owner)+' · '+h.currency+'（'+st+'）'
      :'暂扣物品 · '+name(h.owner)+' · '+h.name+'（'+st+'）';
    field(sheet(sheets,'asset/'+h.id,'资产',title),'记录（cents 和 remaining 单位为百分之一）',h);
  }
  for(const x of balances.history.slice().reverse())
    field(sheet(sheets,'asset/'+x.id,'资产流水','#'+x.floor+' · '+x.people.map(name).join(' → ')+' · '+x.text),'流水',x);
  const settings=sheet(sheets,'settings','设置','仅本局生效的插件设置');
  for(const k of Object.keys(DEFAULT_SETTINGS)){
    if(k==='debug')continue;
    field(settings,k,engine.settings[k as keyof EngineSettings],v=>Object.assign(c.workshopSettings??={},{[k]:option(k,v)}));
  }
  field(settings,'设置说明','true / false 表示开关。时间单位按字段名，Ms 为毫秒，Minutes 为分钟。budgetChars 是字符。orderLookahead 为主线顺位前瞻幕数（0–10），alignmentLookahead 为 AI 核对前瞻幕数（0–10）。');
  const panel=sheet(sheets,'panel','设置','状态栏、关系记录和记忆检索');
  const hostSettings=engine.settings as EngineSettings & {affinityTags?:string;recordPanelTies?:boolean};
  text(panel,'状态栏关系标签',c.workshopPanel?.affinityTags??hostSettings.affinityTags,v=>{
    if(v.length>400||/[<>]/.test(v))invalid('只填写标签名称，不要带尖括号');
    (c.workshopPanel??={}).affinityTags=v;
  });
  field(panel,'记录状态栏关系',c.workshopPanel?.recordPanelTies??hostSettings.recordPanelTies??true,
    v=>(c.workshopPanel??={}).recordPanelTies=choice(v,['true','false'])==='true');
  field(panel,'允许本局自动检索',c.workshopPanel?.autoRecall??true,
    v=>(c.workshopPanel??={}).autoRecall=choice(v,['true','false'])==='true');
  const policy=engine.host.promptPolicy?.();
  let promptPatch:PromptPatch|undefined;
  if(policy){
    const lp=sheet(sheets,'local_prompt','提示词','当前聊天正文方案与额外忽略标签');
    field(lp,'说明','只修改当前聊天的正文方案（legacy/guided/character）和标签别名/额外忽略标签，不影响全局或其他角色卡。填 JSON 对象。');
    field(lp,'本局方案与标签',JSON.stringify({mode:policy.mode,scene:policy.scene,status:policy.status,exclude:policy.exclude}),v=>{
      let obj:Record<string,unknown>;
      try{obj=JSON.parse(v);}catch{invalid('本局方案与标签必须为合法 JSON 对象');throw 0;}
      if(!obj||typeof obj!=='object'||Array.isArray(obj))invalid('本局方案与标签必须为 JSON 对象');
      const nextMode=obj.mode===undefined?policy.mode:choice(String(obj.mode),['legacy','guided','character']) as PromptMode;
      const nextScene=obj.scene===undefined?policy.scene:String(obj.scene).trim();
      const nextStatus=obj.status===undefined?policy.status:String(obj.status).trim();
      const nextExclude=obj.exclude===undefined?policy.exclude:String(obj.exclude).trim();
      const err=checkFormat({...policy,mode:nextMode,scene:nextScene,status:nextStatus,exclude:nextExclude},c.workshopPanel?.affinityTags??hostSettings.affinityTags??'');
      if(err)invalid(err);
      promptPatch={mode:nextMode,scene:nextScene,status:nextStatus,exclude:nextExclude};
    });
    for(const key of Object.keys(promptStages) as PromptStage[]){
      const item=sheet(sheets,'prompt/'+key,'提示词',promptStages[key]+' · 本局提示词');
      field(item,'说明','只能修改本局补充。原版模式不应用补充。预演确认后生效，撤销沿用本局编辑记录。');
      text(item,'本局补充',c.workshopPanel?.promptNotes?.[key],v=>{
        if(!validNote(v))invalid('提示词限 2000 字，不能包含宏或引擎标记');
        const panel=c.workshopPanel??={};
        (panel.promptNotes??={})[key]=v.trim();
      });
      field(item,'规则预览',promptExample({...policy,local:undefined},key,playerVoice(engine.settings.playerVoice))||'沿用内置协议');
    }
  }
  const scope=sheet(sheets,'focus','设置','关注、优先与回避');
  field(scope,'关注事件',c.focusEvents?.join(',')||'',v=>{
    const next=words(v);if(next.some(id=>!base.events.has(id)))invalid('含未知原作事件');c.focusEvents=next;
  });
  for(const key of ['preferredScopes','avoidedScopes'] as const)field(scope,key,c[key]?.join(',')||'',v=>{
    const next=words(v);
    if(next.some(id=>!(/^(event|arc|faction|storyline|contact):[^:]+$/.test(id))))invalid('范围必须带有 event: 或 faction: 等类型');
    c[key]=next;
  });
  for(const e of clone.slice().reverse()){
    const s=sheet(sheets,'m'+e.index,'聊天','#'+e.index+' · '+e.name+' · '+(e.role==='user'?'玩家':e.role==='gm'?'回复':'系统'));
    text(s,'原文',e.text,v=>{e.text=v;},true);
    const active=projection.replay.applied.find(a=>a.index===e.index)?.interp;
    if(active){
      field(s,'相关记录',active.records.map(r=>r.recordId));
      field(s,'本层解读',{intents:active.intents,claims:active.stateClaims,actions:active.playerActions,sceneEnd:active.sceneEnd,
        present:active.present,locations:active.places,scene:active.sceneEntities,warnings:active.warnings});
    }
  }
  if(profile){
    const s=sheet(sheets,'player','角色','本局玩家 · '+profile.personaName);
    field(s,'玩家编号',profile.playerId);
    field(s,'人设来源',profile.personaText);
    for(const key of ['summary','publicIdentity','voice','defenses'] as const)text(s,key,profile[key],v=>profile[key]=v);
    for(const key of ['resources','goals','notSuited'] as const)text(s,key,profile[key]?.join('\n'),v=>profile[key]=v.split('\n').filter(Boolean));
    field(s,'归属和地点',{affiliations:profile.affiliations,places:profile.places,roles:profile.roles});
    profile.knowers.forEach((p,i)=>{
      const item=sheet(sheets,'k'+i,'人物记忆',p.who+' 对玩家的了解');
      field(item,'编号',p.entityId);text(item,'内容',p.about,v=>p.about=v);
      field(item,'知情程度',p.level,v=>p.level=choice(v,['exists','identity','secrets']) as typeof p.level);
    });
    profile.relationships.forEach((r,i)=>{
      const item=sheet(sheets,'pt'+i,'关系',profile.personaName+' 与 '+r.name+' · 人设');
      text(item,'关系',r.relation,v=>r.relation=v);text(item,'相处',r.together,v=>r.together=v);
      field(item,'编号',r.entityId);
    });
  }
  function manual(record:Source){
    const anchor=clone.filter(e=>e.role!=='system').at(-1);
    (c.manualRecords??=[]).push({at:Date.now(),afterMessageId:anchor?.messageId??null,afterVariantId:anchor?.variantId,record});
  }
  function relation(pair:string[],bond:string){
    const [a,b]=pair;
    if(pair.length!==2||a===b||!bond.trim())invalid('需要两位不同的人物和关系说明');
    ids(pair.join(','),true);
    manual({kind:'relation',recordId:newId('rec'),summary:name(a)+' 与 '+name(b)+' · '+bond,storyTime:deepClone(projection.replay.state.clock),
      sourceRefs:[],factsSetOrUnset:[],eventOccurrenceIds:[],visibility:{mode:'restricted',knower_ids:[a,b]},evidenceKind:'direct',
      relations:[{people:[a,b],bond,views:[],quote:bond,source:'ui'}]});
  }
  for(const [i,row] of (engine.relationshipMap('story',true)?.rows||[]).entries()){
    const item=sheet(sheets,'tie'+i,'关系',row.a+' 与 '+row.b);
    field(item,'编号',row.ids);field(item,'关系依据',row.source);
    if(row.panel)field(item,'状态栏',{...row.panel,对应原文:'m'+(row.panel.floor-1)});
    if(row.shared)field(item,'共同经历',row.shared);
    const pair=row.ids;
    field(item,'本局关系',row.bond,pair?.every(id=>projection.index.entityExists(id))?v=>relation(pair,v):undefined);
  }
  const sources=new Map<string,{row:Source;floor?:number}>();
  for(const row of c.bootstrapRecords)sources.set(row.recordId,{row});
  for(const m of c.manualRecords||[])sources.set(m.record.recordId,{row:m.record});
  for(const applied of projection.replay.applied){
    const interp=interpretationsFor(c.interpretations,applied.key).find(i=>i.commitId===applied.interp.commitId);
    for(const row of interp?.records||[])sources.set(row.recordId,{row,floor:applied.index});
  }
  for(const r of c.ledgerRecords.slice().reverse()){
    const ref=sources.get(r.recordId);
    if(!ref)continue;
    const a=ref.row;
    const title='账本 '+r.sequence+(ref.floor!=null?' · #'+ref.floor:'');
    const key='r'+r.sequence;
    const s=sheet(sheets,key,'世界线',title+' · '+a.kind,r.recordId);
    field(s,'编号',a.recordId);field(s,'剧情时间',a.storyTime);
    field(s,'来源与关联',{floor:ref.floor,entry:ref.floor!=null?'m'+ref.floor:undefined,events:a.eventOccurrenceIds,source:a.evidenceKind});
    text(s,'摘要',a.summary,v=>a.summary=v);
    visibility(s,a.visibility);
    if(a.disposition)field(s,'事件处置',{event:a.packEventId,status:a.disposition,reason:a.dispositionReason});
    if(a.engagement){
      const f=a.engagement;field(s,'决定依据',f.quote);field(s,'对象',f.scopeLabel);
      field(s,'态度',f.stance,v=>{f.stance=choice(v,['declined','deferred','accepted','joined','limited','ooc_suppress','reopened','answered','refused','done']) as typeof f.stance;f.source='ui';});
    }
    if(a.contact)field(s,'接触',a.contact);
    field(s,'记录原貌',a);
    if(a.tie){
      const t=a.tie;field(s,'对象',t.name);
      text(s,'知情内容',t.about,v=>t.about=v);
      field(s,'知情程度',t.level,v=>t.level=choice(v,['exists','identity','secrets']) as typeof t.level);
    }
    a.occurrences?.forEach((o,i)=>{
      const ev=sheet(sheets,key+'e'+i,'人物记忆',title+' · '+o.title,r.recordId);
      field(ev,'事件编号',o.occurrenceId);field(ev,'剧情时间',o.time);field(ev,'参与者',o.actors.map(name));
      field(ev,'发生分钟范围',o.time.lo+','+o.time.hi,v=>{
        const t=v.split(',');
        const lo=Number(t[0]),hi=Number(t[1]);
        if(t.length!==2||t.some(x=>!x.trim())||!Number.isSafeInteger(lo)||!Number.isSafeInteger(hi)||hi<lo||hi>projection.replay.state.clock.hi)invalid('请填起止分钟，已发生的事件不可移至未来');
        o.time={lo,hi,precision:lo===hi?'minute':'range'};
      });
      text(ev,'标题',o.title,v=>o.title=v,true);text(ev,'经过',o.account,v=>o.account=v,true);
      visibility(ev,o.visibility);
      for(const k of ['actors','affected','locations'] as const)field(ev,k,o[k].join(','),v=>o[k]=ids(v));
      field(ev,'检索短语',o.refPhrases.join(','),v=>o.refPhrases=words(v));
      field(ev,'前因编号',o.causes.join(','),v=>{
        const next=words(v);
        if(next.some(id=>(projection.replay.state.occurrences.get(id)?.seq??Infinity)>=r.sequence))invalid('只能引用更早的本局事件');
        o.causes=next;
      });
      field(ev,'结果',o.outcome);
    });
    a.relations?.forEach((rel,i)=>{
      const item=sheet(sheets,key+'t'+i,'关系',title+' · '+rel.people.map(name).join(' 与 '),r.recordId);
      field(item,'人物编号',rel.people);text(item,'关系',rel.bond,v=>rel.bond=v);text(item,'相处',rel.together,v=>rel.together=v);
      field(item,'已结束',!!rel.ended,v=>rel.ended=choice(v,['true','false'])==='true');
      for(const view of rel.views)text(item,name(view.who)+'的看法',view.sees,v=>view.sees=v);
    });
    a.runtimeEntities?.forEach((x,i)=>{
      const item=sheet(sheets,key+'p'+i,'角色',title+' · '+x.name,r.recordId);
      field(item,'编号',x.id);field(item,'类型',x.kind);
      text(item,'名称',x.name,v=>x.name=v,true);text(item,'描述',x.description,v=>x.description=v);
      field(item,'别名',x.aliases.join(','),v=>x.aliases=words(v));
    });
    a.factsSetOrUnset.forEach((f,i)=>{
      const item=sheet(sheets,key+'f'+i,'事实',title+' · '+name(f.entity_id)+' · '+f.predicate,r.recordId);
      field(item,'主体',f.entity_id);field(item,'操作',f.op);
      if(f.op==='unset')return;
      const p=base.predicates.get(f.predicate);
      field(item,'值',f.value,v=>{
        const val=typeof f.value==='string'?v:JSON.parse(v);
        if(val===null||typeof val!==typeof f.value||Array.isArray(val)!==Array.isArray(f.value)||
          (typeof val==='object'&&!Array.isArray(val))||(typeof val==='number'&&!Number.isFinite(val)))invalid('事实类型不一致');
        if(Array.isArray(val)&&val.some(x=>typeof x!=='string'||!projection.index.entityExists(x)))invalid('无效实体列表');
        if((p?.value_type==='entity_ref'||p?.value_type==='entity_set')&&typeof val==='string'&&!projection.index.entityExists(val))invalid('无效实体编号');
        if(p?.allowed_values?.length&&!p.allowed_values.some(x=>show(x)===show(val)))invalid('不属于该事实的允许值');
        for(const o of a.occurrences||[])for(const x of o.outcome)if(show(x)===show(f))Object.assign(x,{value:val});
        f.value=val;
      });
    });
  }
  const ws=()=>c.worldSettings??={basis:'',at:Date.now(),changes:[],overrides:[],additions:[],checked:{lore:0,entities:0,events:0,generic:[]}};
  const overlay=(kind:WorldOverride['kind'],id:string,title:string,original:string,info:object,entry?:LoreEntry)=>{
    const prev=c.worldSettings?.overrides.find(o=>o.kind===kind&&(entry?o.book===entry.book&&String(o.uid)===String(entry.uid):o.target===id));
    const s=sheet(sheets,(entry?'book:':kind+':')+id,entry?'世界书':'原作',title);
    text(s,'本局内容',prev?.action==='disable'?'':prev?.content??original,v=>{
      const row:WorldOverride={id:prev?.id||newId('wo'),kind,title,original,originalHash:textHash(original),
        ...(entry?{book:entry.book,uid:entry.uid}:{target:id}),action:'replace',content:v,reason:'本局工作台确认',edited:true};
      if(prev)Object.assign(prev,row);else ws().overrides.push(row);
    },true);
    field(s,'资料',info);if(prev)field(s,'共享原文',original);
  };
  for(const [id,x] of base.entities){
    const {static_description,...info}=x;
    overlay('entity',id,x.name,static_description,info);
  }
  for(const [id,x] of base.events){
    const {summary,...info}=x;
    overlay('event',id,x.title,summary,info);
  }
  const rawLore:RawLoreItem[]=lore.map(x=>({
    book:x.book,role:'世界书',uid:x.uid,title:x.title,content:x.content,keys:x.keys,constant:x.constant,
    sourceDisabled:!!x.disabled,editableSource:true,
  }));
  const classifiedLore=classifyLoreEntries(rawLore,{
    originalSources:extractOriginalSources(c.originalLine),
    packSources:extractPackSources(base.pack.sources),
    localOverrides:c.worldSettings?.overrides,
  });
  const wb=sheet(sheets,'worldbook','世界书','本局世界书总览与静默屏蔽');
  const perBook=new Map<string,{书名:string;条目数:number;原书开启:number;本局已屏蔽:number;顺位剧情:number;冲突指令:number}>();
  for(const r of classifiedLore){
    const st=perBook.get(r.book)??{书名:r.book,条目数:0,原书开启:0,本局已屏蔽:0,顺位剧情:0,冲突指令:0};
    st.条目数++;
    if(!r.sourceDisabled)st.原书开启++;
    if(r.locallyMuted)st.本局已屏蔽++;
    if(r.category==='story_in_order')st.顺位剧情++;
    if(r.category==='tracker_conflict')st.冲突指令++;
    perBook.set(r.book,st);
  }
  const suggestRows=classifiedLore.filter(r=>!r.sourceDisabled&&(r.category==='tracker_conflict'||r.category==='story_in_order'));
  const loreHost=engine.host as typeof engine.host & {loreAppliesOverrides?:boolean};
  const loreMuteUnsupported=loreHost.loreAppliesOverrides===false||engine.host.lore?.appliesOverrides===false;
  field(wb,'本局静默屏蔽','',v=>{
    const trimmed=v.trim();
    if(!trimmed)return invalid('请填入预设名称或条目数组');
    const presets:LoreMutePreset[]=['story_in_order','tracker_conflict','story_and_conflict','non_mechanism','restore_all'];
    if(loreMuteUnsupported&&presets.includes(trimmed as LoreMutePreset)&&trimmed!=='restore_all'){
      return invalid('当前酒馆版本过旧，不支持本局静默屏蔽，请更新至最新版酒馆。');
    }
    const byKey=new Map(classifiedLore.map(r=>[r.key,r]));
    const patch=presets.includes(trimmed as LoreMutePreset)
      ? buildLoreMutePreset(classifiedLore,trimmed as LoreMutePreset)
      : (()=>{
          let arr:unknown;
          try{arr=JSON.parse(trimmed);}catch{return invalid('格式无效：请填预设名或 JSON 数组');}
          if(!Array.isArray(arr)||!arr.length||arr.length>300)return invalid('条目数组须为 1 至 300 项');
          return arr.map((it:any)=>{
            if(!it||typeof it!=='object'||typeof it.book!=='string'||it.uid===undefined||typeof it.disable!=='boolean')
              return invalid('每项须含 book、uid、disable');
            if(loreMuteUnsupported&&it.disable)return invalid('当前酒馆版本过旧，不支持本局静默屏蔽，请更新至最新版酒馆。');
            const hit=byKey.get(`${it.book}|${it.uid}`);
            if(!hit&&it.disable)return invalid(`找不到世界书条目 ${it.book}|${it.uid}`);
            return {
              book:it.book,uid:it.uid,title:hit?.title||`#${it.uid}`,content:hit?.content||'',
              disable:it.disable,reason:LOCAL_LORE_MUTE_REASON,
            };
          });
        })();
    if(loreMuteUnsupported&&patch.some(item=>item.disable)){
      return invalid('当前酒馆版本过旧，不支持本局静默屏蔽，请更新至最新版酒馆。');
    }
    if(!patch.length)return invalid('当前没有符合条件的世界书条目需要变更');
    const target=ws();
    for(const item of patch){
      const idx=target.overrides.findIndex(o=>o.kind==='lore'&&o.book===item.book&&String(o.uid)===String(item.uid));
      if(item.disable){
        const row:WorldOverride={
          id:idx>=0?target.overrides[idx].id:`lm_${textHash(`${item.book}|${item.uid}`)}`,
          kind:'lore',book:item.book,uid:item.uid,title:item.title,action:'disable',content:'',
          original:item.content.slice(0,160),originalHash:textHash(item.content),
          reason:item.reason||LOCAL_LORE_MUTE_REASON,edited:true,
        };
        if(idx>=0)target.overrides[idx]=row;else target.overrides.push(row);
      }else if(idx>=0&&target.overrides[idx].action==='disable'){
        target.overrides.splice(idx,1);
      }
    }
    target.at=Date.now();
  });
  field(wb,'统计',{
    总条目:classifiedLore.length,
    原书开启:classifiedLore.filter(r=>!r.sourceDisabled).length,
    原书停用:classifiedLore.filter(r=>r.sourceDisabled).length,
    本局已静默屏蔽:classifiedLore.filter(r=>r.locallyMuted).length,
    已入顺位剧情:classifiedLore.filter(r=>r.category==='story_in_order').length,
    冲突节点指令:classifiedLore.filter(r=>r.category==='tracker_conflict').length,
    机制保护:classifiedLore.filter(r=>r.category==='mechanism').length,
    未屏蔽可省Token:suggestRows.filter(r=>!r.locallyMuted).reduce((n,r)=>n+r.tokens,0),
  });
  field(wb,'各书概况',[...perBook.values()]);
  field(wb,'操作说明',loreMuteUnsupported
    ?'当前酒馆版本过旧，不支持本局静默屏蔽，请更新至最新版酒馆后再操作（仅允许使用 restore_all 清理旧屏蔽）。'
    :'填入预设关键词（story_in_order / tracker_conflict / story_and_conflict / non_mechanism / restore_all）或 JSON 数组 [{"book":"书名","uid":"编号","disable":true}]。仅在本局静默屏蔽，绝不修改原世界书文件。');
  field(wb,'冲突与顺位条目清单',suggestRows.slice(0,25).map(r=>({book:r.book,uid:r.uid,title:r.title,category:r.category,muted:r.locallyMuted,tokens:r.tokens})));
  if(c.originalLine?.length){
    const ord=sheet(sheets,'order','原作','本局原作顺位与进度控制');
    const prog=engine.originalProgress(c.originalOrder);
    const byId=new Map(c.originalLine.map(r=>[r.id,r]));
    const orderIds=c.originalOrder?.ids||[];
    const at=prog?.at??0;
    const nextRow=prog?.next;
    const nextId=nextRow?.id;
    field(ord,'顺位操作','',v=>{
      const orderObj=c.originalOrder;
      if(!orderObj)return invalid('当前聊天尚未启用按顺位推进，请先在原作顺位中启用');
      let ops:unknown;
      try{ops=JSON.parse(v);}catch{return invalid('顺位操作必须为 JSON 数组');}
      if(!Array.isArray(ops)||!ops.length||ops.length>30)return invalid('顺位操作须为 1 至 30 项');
      const prevOrder=deepClone(orderObj);
      const prevLineById=new Map(c.originalLine!.map(r=>[r.id,deepClone(r)]));
      const prevVersion=c.originalVersion;
      const reviewVersion=c.originalReviewVersion;
      const lineById=new Map(c.originalLine!.map(r=>[r.id,r]));
      const doneSet=new Set(orderObj.manualDone||[]);
      const skipSet=new Set(orderObj.manualSkipped||[]);
      const replayDone=new Set([...(prog?.done||[])].filter(id=>!(orderObj.manualDone||[]).includes(id)));
      const passedNow=(id:string)=>doneSet.has(id)||replayDone.has(id)||skipSet.has(id);
      let lastMovedMainId='';
      const computeInsertAt=()=>{
        const startIdx=orderObj.ids.indexOf(orderObj.startId);
        if(lastMovedMainId){
          const prevPos=orderObj.ids.indexOf(lastMovedMainId);
          if(prevPos>=0&&prevPos>startIdx)return prevPos+1;
        }
        if(startIdx<0)return orderObj.ids.length;
        let curNextIdx=-1;
        for(let i=startIdx;i<orderObj.ids.length;i++){
          if(!passedNow(orderObj.ids[i])){curNextIdx=i;break;}
        }
        // Never insert before startId; when the active frontier is startId itself, insert right after startId.
        if(curNextIdx===startIdx)return startIdx+1;
        return curNextIdx>startIdx?curNextIdx:orderObj.ids.length;
      };
      for(const raw of ops){
        const op=String((raw as any)?.op||''),id=String((raw as any)?.id||'');
        const row=lineById.get(id);
        if(!row)return invalid('找不到原作事件编号 '+id);
        if(op==='complete'){
          if(!orderObj.ids.includes(id))return invalid('该事件不在主线顺位中：'+id);
          doneSet.add(id);skipSet.delete(id);
        }else if(op==='skip'){
          if(!orderObj.ids.includes(id))return invalid('该事件不在主线顺位中：'+id);
          skipSet.add(id);doneSet.delete(id);
        }else if(op==='unmark'){
          doneSet.delete(id);skipSet.delete(id);
        }else if(op==='set_start'){
          if(!orderObj.ids.includes(id))return invalid('起点必须在主线顺位中：'+id);
          orderObj.startId=id;
        }else if(op==='move_side'){
          const pos=orderObj.ids.indexOf(id);
          if(pos<0)return invalid('该事件不在主线顺位中：'+id);
          if(orderObj.ids.length<=1)return invalid('主线顺位至少保留 1 幕');
          orderObj.ids.splice(pos,1);
          if(orderObj.startId===id)orderObj.startId=orderObj.ids[Math.min(pos,orderObj.ids.length-1)];
          doneSet.delete(id);skipSet.delete(id);
          row.story={kind:'side',manual:true,reason:'AI 工作台移入支线'};
        }else if(op==='move_main'){
          if(fixedDate(row))return invalid('固定日期事件不可加入顺位：'+id);
          row.story={kind:'main',manual:true,reason:'AI 工作台移回主线'};
          if(!orderObj.ids.includes(id)){
            const insertAt=computeInsertAt();
            orderObj.ids.splice(insertAt,0,id);
            lastMovedMainId=id;
          }
        }else{
          return invalid('不支持的顺位操作：'+op);
        }
      }
      const validIds=new Set(orderObj.ids);
      const nextDone=[...doneSet].filter(id=>validIds.has(id));
      const nextSkip=[...skipSet].filter(id=>validIds.has(id)&&!doneSet.has(id));
      if(nextDone.length)orderObj.manualDone=nextDone;else delete orderObj.manualDone;
      if(nextSkip.length)orderObj.manualSkipped=nextSkip;else delete orderObj.manualSkipped;
      // Mirror engine.ts writeOriginalLine reviewCompatible(): lock originalReviewVersion before
      // incrementing originalVersion when startId/restart, before/done prefix, and alignmentReview
      // ref: targets are all intact, so progress/manual-mark edits do not invalidate paid caches.
      const sameRef=(a?:NonNullable<CampaignData['originalLine']>[number],b?:NonNullable<CampaignData['originalLine']>[number])=>!!a&&!!b&&
        JSON.stringify([a.id,a.title,a.summary,a.source])===JSON.stringify([b.id,b.title,b.summary,b.source]);
      const prevStart=prevOrder.ids.indexOf(prevOrder.startId);
      const nextStart=orderObj.ids.indexOf(orderObj.startId);
      const prefixEnd=Math.max(prevStart,prog?.at??prevStart);
      const reviewCompatible=()=>{
        if(prevVersion===undefined&&reviewVersion===undefined)return false;
        if(reviewVersion===undefined&&!c.alignmentReview?.rows.length&&!c.alignmentReview?.pending.length)return false;
        if(prevOrder.startId!==orderObj.startId||(prevOrder.restart||'')!==(orderObj.restart||''))return false;
        if(prevStart<0||nextStart!==prevStart)return false;
        const guarded=new Set<string>();
        for(let i=0;i<prefixEnd;i++){
          const id=prevOrder.ids[i];
          if(orderObj.ids[i]!==id||!sameRef(prevLineById.get(id),lineById.get(id)))return false;
          guarded.add(id);
        }
        for(const r of c.alignmentReview?.rows||[])if(r.originalId?.startsWith('ref:'))guarded.add(r.originalId.slice(4));
        for(const p of c.alignmentReview?.pending||[])if(p.first?.originalId?.startsWith('ref:'))guarded.add(p.first.originalId.slice(4));
        for(const id of guarded){
          if(!sameRef(prevLineById.get(id),lineById.get(id)))return false;
          if(prevOrder.ids.includes(id)!==orderObj.ids.includes(id))return false;
        }
        return true;
      };
      if(reviewCompatible())c.originalReviewVersion=reviewVersion??prevVersion;
      else delete c.originalReviewVersion;
      c.originalVersion=(prevVersion||0)+1;
    });
    field(ord,'模式',c.originalOrder?'按剧情顺位推进':'按日历参考');
    field(ord,'进度',{
      总参考条数:c.originalLine.length,
      主线总幕数:orderIds.length,
      起点索引:prog?.start??0,
      下一幕序位:nextId?orderIds.indexOf(nextId)+1:null,
      已完成数:prog?.done.size??0,
      手动跳过数:prog?.skipped?.size??0,
      独立支线数:c.sideLines?.length??0,
    });
    field(ord,'下一幕',nextRow?{id:nextRow.id,rank:orderIds.indexOf(nextRow.id)+1,title:nextRow.title,summary:nextRow.summary}:'无');
    field(ord,'手动标记',{manualDone:c.originalOrder?.manualDone||[],manualSkipped:c.originalOrder?.manualSkipped||[]});
    field(ord,'操作说明','填 JSON 数组（1 至 30 项）：[{"op":"complete"|"skip"|"unmark"|"set_start"|"move_side"|"move_main","id":"事件id"}]。不会修改已发生的聊天记录。');
    const winStart=Math.max(0,at-3),winEnd=Math.min(orderIds.length,at+12);
    field(ord,'近期幕次',orderIds.slice(winStart,winEnd).map((id,off)=>{
      const r=byId.get(id);
      const rank=winStart+off+1;
      const status=prog?.done.has(id)?'done':prog?.skipped?.has(id)?'skipped':id===nextId?'next':(winStart+off)<(prog?.start??0)?'before':'pending';
      return {rank,id,title:r?.title||id,status,storyKind:r?.story?.kind||'main'};
    }));
  }
  lore.forEach((x,i)=>overlay('lore',String(i),x.title,x.content,{book:x.book,uid:x.uid,keys:x.keys},x));
  c.worldManual?.forEach((w,i)=>text(sheet(sheets,'w'+i,'设定','本局设定 '+(i+1)),'内容',w.text,v=>{
    w.text=v;
    const prev=ws().additions.find(a=>a.id===w.id);
    if(prev)prev.content=v;
    else ws().additions.push({id:w.id,title:'本局设定',content:v,keys:[],reason:'工作台确认',edited:true});
  },true));
  c.worldSettings?.additions.forEach((a,i)=>{
    if(c.worldManual?.some(w=>w.id===a.id))return;
    const s=sheet(sheets,'add'+i,'设定',a.title);
    text(s,'内容',a.content,v=>{a.content=v;a.edited=true;},true);
    field(s,'关键词',a.keys.join(','),v=>{a.keys=words(v);a.edited=true;});
  });
  const add=sheet(sheets,'new','设定','新增本局设定或人物记忆');
  field(add,'关系','',v=>{
    const {people,bond}=JSON.parse(v);
    if(typeof people!=='string'||typeof bond!=='string')throw Error('请填写关系和两个人物编号');
    relation(ids(people,true),bond);
  });
  field(add,'关系填写格式','{"people":"人物编号,人物编号","bond":"当前关系"}');
  field(add,'设定','',v=>{
    if(!v.trim())invalid('缺少内容');
    const id=newId('wc');(c.worldManual??=[]).push({id,text:v,terms:[],source:'manual'});
    ws().additions.push({id,title:'本局设定',content:v,keys:[],reason:'工作台确认',edited:true});
  });
  field(add,'记忆','',v=>{
    const item=JSON.parse(v);
    if(typeof item.title!=='string'||typeof item.account!=='string'||!item.title.trim()||!item.account.trim()||typeof item.know!=='string')invalid('记忆需要标题、经过及知情者编号');
    const people=ids(item.know,true);if(!people.length)invalid('请指定知情人');
    const time=deepClone(projection.replay.state.clock),occurrenceId=newId('occ');
    const vis={mode:'restricted' as const,knower_ids:people};
    const row:Source={kind:'authored_intervention',recordId:newId('record'),summary:item.title,storyTime:time,sourceRefs:[],
      visibility:vis,factsSetOrUnset:[],evidenceKind:'direct',eventOccurrenceIds:[occurrenceId],
      occurrences:[{title:item.title,account:item.account,actors:[],affected:[],locations:[],time,origin:'intervention',
        occurrenceId,visibility:deepClone(vis),outcome:[],refPhrases:[item.title],causes:[]}]};
    manual(row);
  });
  field(add,'记忆填写格式','{"title":"标题","account":"经过","know":"人物编号,人物编号"}');
  c.planRevisions.forEach((p,i)=>{
    const s=sheet(sheets,'plan'+i,'计划',p.status+' · '+p.planId);
    field(s,'状态',p.status);text(s,'依据',p.rationale,v=>p.rationale=v);
    p.steps.forEach((step,j)=>text(s,'行动'+(j+1),step.action,v=>step.action=v,true));
  });
  const result:Draft={data:c,entries:clone,sheets,changed,originals,actors,bridge,identitySource};
  Object.defineProperty(result,'promptPatch',{get:()=>promptPatch,set:(v)=>{promptPatch=v;},enumerable:true,configurable:true});
  return result;
}

export function replacement(s:Sheet,e:Edit):string{
  if(!s.edit.has(e.field)||typeof e.before!=='string'||typeof e.after!=='string'||e.after.length>32000||e.before===e.after)
    return invalid('无法修改字段 '+s.id+' / '+e.field);
  const src=s.values[e.field];
  if(src===e.before)return e.after;
  const start=src.indexOf(e.before);
  if(!e.before||start<0||src.indexOf(e.before,start+1)!==-1)return invalid(s.id+' 的原文不匹配或不唯一，请补充上下文');
  return src.slice(0,start)+e.after+src.slice(start+e.before.length);
}
export function applyDraft(d:Draft,edits:Edit[],hash:(e:SourceEntry,text:string)=>string){
  if(edits.some(e=>e.id==='assets')&&edits.length!==1)invalid('资产操作请合成一组，和其他改动分批确认');
  if(!edits.length||edits.length>40)invalid('每批可确认 1 至 40 处改动');
  const seen=new Set<string>();
  for(const edit of edits){
    const s=d.sheets.get(edit.id);
    if(!s)throw Error('未知资料编号');
    const k=JSON.stringify([s.id,edit.field]);
    if(seen.has(k))invalid('同一批请将同一字段的改动合成一次');
    seen.add(k);
    const next=replacement(s,edit);
    s.edit.get(edit.field)!(next);
    if(s.record)d.changed.add(s.record);
  }
  for(const e of d.entries)if(e.text!==d.originals[e.index].text)e.contentHash=hash(e,e.text);
  delete d.data.integrationCache;
  if(d.changed.size||d.entries.some((e,i)=>e.contentHash!==d.originals[i].contentHash))delete d.data.eventDigest;
}
