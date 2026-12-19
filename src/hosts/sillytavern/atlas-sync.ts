import {sha256} from '../../core';
import {type AtlasRun,Pause,type Status} from './atlas-run';
import {account,changedPanel} from './world-files';
import {localCards,Mirror,offline,stale,type Parts,type Manifest} from './sync-store';
import {clean} from './monitor-model';
import {ctx} from './st';
import {accountSettings} from './settings';
import {deriveProfileCardKey,sanitizeWorldProfileRegistry,type CardWorldProfileRegistry} from './world-profiles';

const SPACE_HEX_RE=/^[a-f0-9]{64}$/;

/** Format a display label for a synced space without altering any storage/sync keys. */
export function formatSyncSpaceLabel(
  space:string,
  currentSpace:string,
  opts?:{
    worldProfiles?:Record<string,CardWorldProfileRegistry>;
    characters?:readonly {avatar?:string;name?:string}[];
  },
):string{
  if(space==='user')return '当前账户';
  let worldProfiles=opts?.worldProfiles;
  let characters=opts?.characters;
  if(worldProfiles===undefined||characters===undefined){
    try{
      const c=ctx();
      if(worldProfiles===undefined&&c?.extensionSettings&&typeof c.extensionSettings==='object'){
        worldProfiles=accountSettings(c.extensionSettings).worldProfiles;
      }
      if(characters===undefined&&Array.isArray(c?.characters)){
        characters=c.characters;
      }
    }catch{/* headless or non-browser context */}
  }
  const baseLabel=space===currentSpace?'当前卡':'其他卡 '+space.slice(0,8);
  if(!SPACE_HEX_RE.test(space)||!worldProfiles||typeof worldProfiles!=='object')return baseLabel;
  const charNameByBase=new Map<string,string>();
  if(Array.isArray(characters)){
    for(const ch of characters){
      if(typeof ch?.avatar==='string'&&ch.avatar){
        const key=sha256('card/'+ch.avatar);
        const name=typeof ch.name==='string'?ch.name.trim():'';
        if(name&&!charNameByBase.has(key))charNameByBase.set(key,name);
      }
    }
  }
  for(const [baseCard,rawReg] of Object.entries(worldProfiles)){
    if(!SPACE_HEX_RE.test(baseCard))continue;
    const reg=sanitizeWorldProfileRegistry(rawReg);
    if(!reg.profiles.length)continue;
    const charName=charNameByBase.get(baseCard);
    for(const p of reg.profiles){
      if(deriveProfileCardKey(baseCard,p.id)===space){
        const tag=charName?`${charName} · ${p.name}`:p.name;
        return `${baseLabel}（${tag}）`;
      }
    }
  }
  return baseLabel;
}

let user:Mirror|undefined;
let preferences=Promise.resolve();
let problem='';
const mark=(owner:string)=>'canon-sync.required.'+owner;
const errorText=(e:unknown)=>clean((e as Error)?.message||offline);

export async function bootSync(binding:string){
  const owner=account();
  if(!owner)return;
  if(!binding){
    try{if(!localStorage.getItem(mark(owner)))return;}catch{return;}
  }
  const m=user=new Mirror(owner,'user',binding);
  try{
    localStorage.setItem(mark(owner),'1');
    await m.inspect();
  }catch(e){problem=errorText(e);}
  changedPanel.save=(name,value)=>{
    if(m.owner!==account()||user!==m||problem||m.blocked)return;
    // The browser has already saved. Serialize against the last acknowledged
    // revision, so another browser can never be overwritten by a delayed input.
    preferences=preferences.then(async()=>{
      if(!problem&&m.owner===account())await m.patch([{name,value}]);
    }).catch(e=>{problem=errorText(e);});
  };
}
export const syncPanel=`<div id="at-sync" class="at-group" hidden>
  <strong>跨设备同步</strong><small id="at-sync-text" role="status"></small>
  <div class="ws-pair"><button data-do="sync" data-hint="重新载入已同步的设置和进度，保留本机还没迁移的记录。">刷新进度</button>
  <button data-do="migrate" data-hint="先检查本机账户下的所有卡。确认后只上传没有冲突的记录。不会发送给模型。">迁移预览</button></div>
  <div id="at-conflicts" hidden>
    <label>选择冲突项目<select id="at-conflict"></select></label>
    <div class="ws-pair"><button data-do="keepRemote">采用数据库</button><button data-do="keepLocal">采用本机</button></div>
  </div>
  <button data-do="uncertain" hidden>核对未收到回执的请求</button>
  <small>本机和数据库有不同改动时会分别保留。只在一个设备上发起同一张卡的解析。仅在服务器确认接单后，关闭网页才会继续处理。</small>
</div>`;
export async function openSync(owner:string,card:string,binding:string){
  if(!user&&owner)await bootSync(binding);
  if(!user)return;
  if(user.owner!==owner)throw Error('账户已切换，请刷新酒馆。');
  await preferences;
  const sync=new AtlasSync(user,new Mirror(owner,card));
  try{
    await user.inspect();problem='';
    await sync.card.inspect();
  }catch(e){sync.warning=errorText(e);}
  return sync;
}

type Stage='extract'|'review'|'check'|'scout';
type Progress={stage:'read'|'scout';total:number;done:number};
export class AtlasSync{
  warning='';
  private token='';
  private wait=Promise.resolve();
  private progress?:Progress;
  private timer?:ReturnType<typeof setInterval>;
  private frozen=new Set<string>();
  private reserved=new Set<string>();
  private faults=new Set<string>();
  private watch?:ReturnType<typeof setInterval>;
  private text?:HTMLElement;
  private resolveButton?:HTMLButtonElement;
  private remoteStatus?:Manifest;
  constructor(readonly prefs:Mirror,readonly card:Mirror){}
  private serial<T>(fn:()=>Promise<T>){
    const next=this.wait.then(fn);
    this.wait=next.then(()=>{},()=>{});
    return next;
  }
  private notice(){
    if(!this.text)return;
    const h=this.remoteStatus??this.card.manifest;
    const busy=h?.busy&&!this.token;
    const unconfirmed=busy?[]:h?.pending||[];
    const p=h?.progress;
    const n=this.prefs.pending.length+this.card.pending.length;
    const conflicts=[...this.prefs.conflicts,...this.card.conflicts];
    const unsafe=this.prefs.unsafe.length+this.card.unsafe.length;
    const error=this.warning||problem;
    const changed=h&&h.rev!==this.card.rev;
    this.text.textContent=[
      error,busy?(h?.backgroundBusy?'后台任务占用本卡，进度和操作见上方。':'其他设备正在'+(p?.stage==='scout'?'粗读':'解析')+' · 已结算 '+(p?.done??0)+' / '+(p?.total??0)+' 段 · 处理中 '+h.pending.length+' 段。请勿重复启动。'):'',
      n?'本机有 '+n+' 项待迁移，请先点「迁移预览」。':'',
      conflicts.length?'有 '+conflicts.length+' 项冲突，双方原件都保留，未自动合并。':'',
      unsafe?'有 '+unsafe+' 项可能含凭据，未同步。':'',
      unconfirmed.length?'有 '+unconfirmed.length+' 段尚未确认是否计费，已隔离。':'',
      changed?'其他设备有新进度，请刷新进度。':'',
      !error&&!changed&&!busy&&!n&&!conflicts.length&&!unsafe?'已连接 PostgreSQL · 本卡版本 '+this.card.rev+' · 按组同步':''
    ].filter(Boolean).join(' ');
    this.text.classList.toggle('ws-error',!!error||!!conflicts.length||!!unsafe);
    if(this.resolveButton)this.resolveButton.hidden=!unconfirmed.length||changed;
  }
  attach(dialog:HTMLDialogElement,canRefresh:()=>boolean,reload:()=>void){
    dialog.querySelector<HTMLElement>('#at-sync')!.hidden=false;
    this.text=dialog.querySelector<HTMLElement>('#at-sync-text')!;
    this.resolveButton=dialog.querySelector<HTMLButtonElement>('[data-do=uncertain]')!;
    const conflicts=this.conflicts();
    const picker=dialog.querySelector<HTMLSelectElement>('#at-conflict')!;
    dialog.querySelector<HTMLElement>('#at-conflicts')!.hidden=!conflicts.length;
    conflicts.forEach(({title},i)=>picker.add(new Option(title,String(i))));
    this.notice();
    let polling=false;
    this.watch=setInterval(async()=>{
      if(!dialog.isConnected){this.destroy();return;}
      if(polling||this.token||!dialog.open||document.hidden)return;
      polling=true;
      try{
        const h=await this.card.call('status');
        if(this.token||!dialog.isConnected)return;
        const prior=this.remoteStatus??this.card.manifest;
        this.remoteStatus=h;
        this.notice();
        if(!h.busy&&prior?.busy&&!this.warning&&!this.card.blocked&&canRefresh())reload();
      }catch{if(this.text)this.text.textContent=offline;}
      finally{polling=false;}
    },5000);
  }
  destroy(){clearInterval(this.watch);}
  blocked(hash:string,scout=false){
    return this.frozen.has(hash)||!!this.card.manifest?.pending.some(k=>k.endsWith(':'+hash)&&k.startsWith('scout:')===scout);
  }
  async preview(){
    await preferences;
    const {owner,space}=this.card;
    const cards=new Set([space,...await localCards(owner)]);
    const mirrors=[new Mirror(owner,'user',this.prefs.workshop),...[...cards].map(id=>new Mirror(owner,id))];
    let worldProfiles:Record<string,CardWorldProfileRegistry>|undefined;
    let characters:readonly {avatar?:string;name?:string}[]|undefined;
    try{
      const c=ctx();
      if(c?.extensionSettings&&typeof c.extensionSettings==='object'){
        worldProfiles=accountSettings(c.extensionSettings).worldProfiles;
      }
      if(Array.isArray(c?.characters))characters=c.characters;
    }catch{/* headless */}
    const lines:string[]=[];
    for(const m of mirrors){
      await m.inspect();
      const label=formatSyncSpaceLabel(m.space,space,{worldProfiles,characters});
      lines.push(label+' · '+m.summary()+' · 已同步 '+Object.keys(m.base).length+' 项'+(m.manifest.busy?' · 运行中，本次跳过':''));
      if(m.conflicts.length)lines.push('冲突 '+m.conflicts.length+' 项，保留两边 · '+m.conflicts.slice(0,8).map(k=>k.slice(0,20)).join('、'));
      if(m.unsafe.length)lines.push('疑似凭据，跳过 '+m.unsafe.length+' 项。');
    }
    const ready=mirrors.filter(m=>m.pending.length&&!m.manifest.busy);
    return {message:[...lines,'将写入 '+ready.reduce((n,m)=>n+m.pending.length,0)+' 项。包含已有核对引文、审查意见、人工修订、时间标记和解析预设。不会发送聊天、整本世界书、设备布局或调用模型。原件留在浏览器。'].join('\n\n'),
      confirm:async()=>{
        await preferences;
        for(const m of ready)await m.migrate();
      }};
  }
  private conflicts(){
    const label:Parts={graph:'关系图',monitor:'运行监控',studio:'世界线工作台',recall:'记忆协作',workshop:'AI 工作台',dates:'时间标记',atlas:'解析设置',cache:'精读',scout:'粗读',failed:'失败记录',doubt:'粗读异常',focus:'精读范围',channels:'原解析预设'};
    return [this.prefs,this.card].flatMap(m=>m.conflicts.map(name=>({m,name,title:(label[name.split('.')[0]]||'其他')+' · '+name.slice(-10)})));
  }
  conflict(index:number,local:boolean){
    const selected=this.conflicts()[index];
    if(!selected)throw Error(stale);
    const {m,name,title}=selected;
    return {message:title+'\n'+(local?'采用本机，将覆盖数据库此项，其他设备下次同步会使用这一版。':'采用数据库，将替换本机此项。')+'只处理这一项，两个旧版本会在本机留档。',
      confirm:()=>m.choose(name,local)};
  }
  resolve(titles:Map<string,string>){
    const h=this.card.manifest;
    if(!h||h.busy||!h.fences||!h.pending.length)throw Error('请先刷新进度，再核对未收到回执的请求。');
    const kinds:Parts={line:'原作编排',review:'终审',extract:'提取',scout:'粗读',check:'补查'};
    const lines=h.pending.filter(k=>k.startsWith('line:'));
    return {lines:lines.length&&lines.length<h.pending.length?lines.length:0,message:h.pending.map(k=>{const [kind,id]=k.split(':');return kinds[kind]+' · '+(titles.get(id)||id.slice(0,10));}).join('\n')+
      '\n\n请求可能已计费，请先检查原设备和服务商记录。确认后允许这些片段下次重试，可能再次计费。不会立即发出请求。',
      confirm:(onlyLines=false)=>this.card.call('ack',{keys:onlyLines?lines:h.pending,fences:h.fences})};
  }
  private stop(e:unknown,run?:AtlasRun){
    this.warning=errorText(e);this.notice();run?.pause(this.warning);return new Pause(this.warning);
  }
  // Check before editing the local copy as well as on the server at commit.
  // In particular, a reset must never erase the unsynced half of a conflict.
  async beforeEdit(hashes?:string[]){
    if(this.warning||this.card.blocked||!this.card.manifest)throw Error('本机还有未核对的资料。请先刷新进度、迁移或处理冲突。');
    const h=await this.card.call('status');
    const selected=hashes&&new Set(hashes);
    if(h.busy||h.rev!==this.card.rev||h.pending.some((k:string)=>!selected||selected.has(k.split(':')[1])))throw Error('进度有变化或请求未结算，请先刷新进度并核对。');
  }
  async backgroundReady(){
    await preferences;
    if(this.warning||problem)throw Error(this.warning||problem);
    if(this.card.blocked||this.prefs.blocked)throw Error('请先迁移本机资料或核对冲突，再交给服务器。');
    return {rev:this.card.rev,prefsRev:this.prefs.rev};
  }
  async begin(stage:'read'|'scout',total:number,units:string[],signal:AbortSignal){
    await preferences;
    if(this.warning||problem)throw Error(this.warning||problem);
    if((await this.prefs.call('status')).rev!==this.prefs.rev)throw Error('另一台设备已更新设置，请刷新进度并核对模型。');
    if(this.card.blocked||this.prefs.blocked)throw Error('请先打开「迁移预览」同步本机数据或核对冲突，避免重复解析。');
    signal.throwIfAborted();
    this.progress={stage,total,done:0};
    const res=await this.card.call('claim',{progress:this.progress});
    this.token=res.token;this.reserved.clear();this.faults.clear();
    if(signal.aborted||res.pending.some((k:string)=>k.startsWith('scout:')===(stage==='scout')&&units.includes(k.split(':')[1]))){
      await this.end();throw Error('上次请求结果不明，请刷新进度并核对，避免重复计费。');
    }
    this.timer=setInterval(()=>void this.serial(async()=>{
      if(this.token)await this.card.call('renew',{token:this.token});
    }).catch(e=>this.stop(e)),20000);
  }
  async send(stage:Stage,status:Status|undefined,run:AtlasRun,send:()=>Promise<string>){
    const keys=status?.units?.map(id=>stage+':'+id);
    try{
      if(!keys?.length||!this.token||this.warning)throw Error(this.warning||offline);
      await this.serial(async()=>{
        if(this.warning)throw Error(this.warning);
        await this.card.call('reserve',{token:this.token,keys});
        for(const k of keys)this.reserved.add(k);
      });
    }catch(e){throw this.stop(e,run);}
    try{return await send();}
    catch(e){
      if(/超时|断开|连接中断|取消|timeout|network|aborted|failed to fetch|HTTP (?:5\d\d|408|499)|未收到服务响应|未收到有效 JSON|仅收到 Luker 任务回执/i.test(String((e as Error)?.message))){
        for(const k of keys)this.faults.add(k);
        throw this.stop(Error('请求可能已发送，回执不明。请先刷新进度并核对，已禁止自动重发。'),run);
      }
      throw e;
    }
  }
  async save(changes:Parts,stage?:Stage,hashes:string[]=[],done=0){
    if(!this.card.manifest||this.card.blocked||!this.token&&this.warning)throw Error(this.warning||'请先迁移本机数据。');
    const rows=Object.entries(changes).map(([name,value])=>({name,value:value??null}));
    const settled=hashes.map(id=>stage+':'+id).filter(k=>this.reserved.has(k)&&!this.faults.has(k));
    await this.serial(async()=>{
      if(this.progress)this.progress.done=Math.min(this.progress.total,this.progress.done+done);
      await this.card.patch(rows,this.token||undefined,settled,this.progress);
      for(const k of settled)this.reserved.delete(k);
      this.notice();
    }).catch(e=>{this.stop(e);throw e;});
  }
  async end(){
    clearInterval(this.timer);
    if(!this.token)return;
    await this.serial(async()=>{
      const token=this.token;this.token='';this.progress=undefined;
      try{
        await this.card.call('release',{token});
        const h=await this.card.call('list');
        if(h.rev===this.card.rev)this.card.manifest=h;
        this.remoteStatus=h;
      }catch(e){this.stop(e);}
      for(const k of this.reserved)this.frozen.add(k.split(':')[1]);
      this.notice();
    });
  }
}
