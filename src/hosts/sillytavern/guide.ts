import {sha256,type CanonEngine} from '../../core';
import {ctx,isGenuineSystem,type StHost} from './st';
import {listLibrary,loadFromLibrary} from './library';
import {chatOnlyWorld} from './world-draft';
import {matches} from './checkpoint';
import type {StSettings} from './settings';
import {symbol} from './symbol';
import {getCardProfileRegistry,type CardWorldProfileRegistry} from './world-profiles';

type Actions={
  settings():StSettings;refresh():void;studio():void;bridge():void;
  bind(text:string):void;profiles():string;applyProfile(id:string):void;
  multiWorldHint?:boolean|(()=>boolean);
};

export const GUIDE_MULTI_WORLD_NOTE=
  '多世界观 / MOD 角色卡提示：如果这张卡包含多个世界观、MOD 或开局选项，建议先在角色卡开局里选好要玩的世界，再选择或新建对应的「世界观档案」，最后再进行世界书解析与绑定，避免不同世界的设定混在一起。';

/** Decide whether to show the optional multi-world anti-footgun note in Guide Steps 2–3. */
export function shouldShowGuideMultiWorldHint(opts:{
  baseCardKey:string;
  worldProfiles?:Record<string,CardWorldProfileRegistry>;
  multiWorldHint?:boolean;
}):boolean{
  if(opts.multiWorldHint===true)return true;
  if(opts.multiWorldHint===false)return false;
  if(!opts.baseCardKey)return false;
  return getCardProfileRegistry(opts.baseCardKey,opts.worldProfiles).profiles.length>=1;
}
const escape=(s:unknown)=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const button=(act:string,text:string,primary=false)=>`<button type="button" data-guide="${act}" class="${primary?'cg-primary':''}">${text}</button>`;
const note=(text:string,warn=false)=>`<aside class="${warn?'cg-cost':''}">${text}</aside>`;
const steps=(...lines:string[])=>'<ol>'+lines.map(x=>'<li>'+x+'</li>').join('')+'</ol>';
const titles=['保护进度','选择模型','整理资料','启用引擎','状态与背包','试聊与排错'];

// readTranscript assigns persistent identifiers. A tutorial, even on a large old
// chat, only needs a count; leave every message and all swipe metadata intact.
export function chatSize(){
  let n=0;
  const c=ctx(),skip=c.extensionSettings?.canonEngine?.ignoreFirstMessage;
  for(const [i,m] of (c.chat||[]).entries()){
    if(m&&!isGenuineSystem(m)&&!(skip&&i===0&&!m.is_user))n++;
  }
  return n;
}
export function guideKey(host:StHost){
  const c=ctx(),chat=host.chatId(),card=c.characters?.[c.characterId];
  if(!chat||host.isGroup()||!card?.avatar||!c.chatMetadata||!Array.isArray(c.chat))return '';
  return sha256(JSON.stringify([c.currentUser?.handle||'',card.avatar,chat]));
}
export function createGuide(host:StHost,engine:CanonEngine,a:Actions){
  const shown=new Set<string>(),progress=new Map<string,number>();
  let timer:ReturnType<typeof setTimeout>|undefined;
  let dialog:HTMLDialogElement|undefined;
  function cancel(){
    clearTimeout(timer);
    dialog?.close();dialog?.remove();dialog=undefined;
  }
  function schedule(){
    const key=guideKey(host);
    const current=host.getCampaign();
    if(!key||shown.has(key)||(current&&current.enabled!==false))return;
    clearTimeout(timer);
    let retries=0;
    function ready(){
      if(key!==guideKey(host)||shown.has(key)||dialog)return;
      const s=a.settings(),camp=host.getCampaign();
      if(s.guideOff||s.guideMuted?.includes(key)||(camp&&camp.enabled!==false))return;
      const editor=document.activeElement;
      if(document.hidden||engine.isBusy()||engine.status.phase==='reconciling'||
        document.querySelector('dialog[open],.canon-modal-backdrop,#canon-report,#canon-copilot')||
        (editor?.matches('input,textarea,[contenteditable="true"]')&&
          (editor.id!=='send_textarea'||(editor as HTMLTextAreaElement).value?.trim()))){
        if(++retries<=25)timer=setTimeout(ready,1200);
        return;
      }
      // A hint in the composer never interrupts typing or covers a character card.
      const hint=document.querySelector<HTMLElement>('#canon-engine-status .ce-welcome');
      if(hint){
        hint.textContent=camp?'打开世界织机，跟随教程恢复本局':'打开世界织机，跟随教程启用本局';
        shown.add(key);
      }
    }
    timer=setTimeout(ready,950);
  }
  function open(at?:number,opts?:{multiWorldHint?:boolean}){
    const key=guideKey(host);
    if(!key||dialog)return;
    clearTimeout(timer);
    const d=dialog=document.createElement('dialog');
    d.id='ce-guide';d.setAttribute('aria-labelledby','cg-title');
    const current=()=>d===dialog&&key===guideKey(host);
    const c=ctx(),card=c.characters[c.characterId],count=chatSize(),old=count>1;
    const settings=a.settings();
    const camp=host.getCampaign();
    let step=at??(camp?.enabled?5:progress.get(key)??0);
    const state=camp?(camp.enabled?'已启用':'已暂停'):'未启用';
    const address='扩展 → 世界织机 → 本对话';
    const scope=()=>settings.guideMuted?.includes(key);
    d.innerHTML=`<header><b>${symbol('workshop')} 世界织机入门</b><span>${state}</span>
      <button data-guide="close" aria-label="关闭教程">${symbol('close')}</button></header>
      <div class="cg-body"><nav aria-label="教程步骤"></nav>
      <main><div class="cg-card"><b>${escape(card.name||card.avatar)}</b><span>${old?'已有聊天':'新聊天'} · ${count} 条消息</span></div>
      <section></section></main></div>
      <div class="cg-info" role="status" hidden></div>
      <footer><div class="cg-bar"></div><div class="cg-controls"></div></footer>`;
    const el=<T extends HTMLElement=HTMLElement>(q:string)=>d.querySelector<T>(q)!;
    const tell=(text='')=>{const box=el('.cg-info');box.hidden=!text;box.textContent=text;};
    const save=(changes:Partial<StSettings>)=>{
      if(typeof ctx().saveSettingsDebounced!=='function')throw Error('酒馆暂时无法保存设置，请稍后再试。');
      const before={guideMuted:settings.guideMuted,guideOff:settings.guideOff};
      Object.assign(settings,changes);
      try{ctx().saveSettingsDebounced();}catch(e){Object.assign(settings,before);throw e;}
      a.refresh();
    };
    function draw(){
      if(!current())return;
      progress.set(key,step);tell();
      const paused=camp&&!camp.enabled;
      const labels=titles.map((t,i)=>camp&&i===3?(paused?'恢复引擎':'查看状态'):t);
      el('nav').innerHTML=labels.map((t,i)=>`<button data-step="${i}" aria-current="${step===i?'step':'false'}"><span>${i+1}</span>${t}</button>`).join('');
      let heading='',body='';
      const explicitHint=opts?.multiWorldHint!==undefined
        ?opts.multiWorldHint
        :typeof a.multiWorldHint==='function'
          ?a.multiWorldHint()
          :a.multiWorldHint;
      const baseCardKey=!host.isGroup()&&typeof card?.avatar==='string'&&card.avatar?sha256('card/'+card.avatar):'';
      const multiWorldAside=shouldShowGuideMultiWorldHint({
        baseCardKey,
        worldProfiles:settings.worldProfiles,
        multiWorldHint:explicitHint,
      })?`<aside data-guide-note="multi-world">${GUIDE_MULTI_WORLD_NOTE}</aside>`:'';
      if(step===0){
        heading=paused?'这里有进度，引擎已暂停':camp?'查看这局的使用方法':old?'想让世界织机接着记这段故事吗？':'用世界织机记录这段故事';
        body=`<p>世界织机能整理人物、事件和时间线，帮模型记住前面发生的事。${paused?'这局已经有资料，不用重做。':'可以先看完教程，再决定要不要开启。'}</p>`+
          (old?steps('点聊天框旁的 <b>☰ → 保存检查点</b>，给这份副本起个容易认出的名字。','在「管理聊天文件」中打开副本，核对聊天名和最后一条消息。已经在副本里就跳过这步。'):
            steps('先确认顶部显示的是你要玩的角色卡。还没聊过也可以继续。','保留角色卡自带的世界书、状态栏和脚本。世界书就是卡作者写的设定集。'))+
          note('打开教程不会改剧情、开启引擎或花费模型额度。'+(old?'正式绑定会逐条检查旧消息，聊天越长，等待和费用可能越多。':'后面需要发送资料给模型的步骤会提醒你。'),old)+
          `<p class="cg-sub">稍后可从「${address} → 新手教程」回来。${!camp?'大世界卡可先看第 3 步，挑一小段试读。':''}</p>`;
      }else if(step===1){
        heading='谁来帮你整理剧情？';
        body=`<p>写故事仍用酒馆当前的模型。下面这个模型负责检查剧情、整理记忆。这里只选连接，不需要填写密钥。</p>
          <label>分析用连接<select id="cg-model">${a.profiles()}</select></label>
          <div class="cg-actions">${button('apply','保存分析连接')}</div>`+
          note('保存会影响本账户下使用该分析连接的所有聊天。保存本身不调用模型。'+(settings.taskProfileId?'已设置连接。请核对上方选择，尚未测试能否连通。':'还没有选择分析连接。'))+
          steps('有便宜、稳定的模型就选它。只想先试用，可选「与当前对话相同」。大模型分析长聊天可能很贵。','如果酒馆本身还不能正常回复，先关闭教程，在顶部插头图标里配置并测试连接。');
      }else if(step===2){
        heading=camp?'这局已经有历史包':'资料很多，先试一小段';
        body=`<p>历史包是世界织机能读懂的人物、事件和时间表。${camp?'查看草稿不会替换本局资料。':'已经有这张卡的历史包，可以直接去第 4 步。'}</p>`+
          multiWorldAside+
          steps('点下方「打开世界线工作台」，在「素材」里点 <b>世界解析中心</b>。它会在本机扫描世界书，也就是卡作者写的设定集。','点 <b>粗读世界书</b>，选你想玩的时间，点「加入精读范围」。没有日期就点「看未定时间」，也可回到「全书精读」选单段。','在「解析结果」选一段有剧情的原文，点 <b>仅处理此段</b>。先看用哪个模型、发哪些内容、要发几次，再决定是否确认。')+
          note('本机粗读免费。「AI 粗读未定资料」和「解析并终审」会把资料发给模型，可能收费。先把「这轮最多处理几组」填 1。看不懂的选项，点「用法说明」再点它。',true)+
          `<div class="cg-actions">${button('studio','打开世界线工作台')}</div>
          <details><summary>试读之后怎么做成历史包？</summary><p>把结果和原文对照，点「保存并确认本段」。继续处理所选范围里的待办，核对「需要核对」的片段，最后点「生成世界线草稿」。再到工作台检查推定时间和人物，点「检查与导出 → 存入历史包库」。可直接进入启用向导，或关闭工作台回到教程。</p></details>
          <details><summary>没有找到世界书怎么办？</summary><p>检查角色卡有没有绑定世界书。也可以回到「素材」，粘贴故事梗概并点「添加文字素材」，或在「时间线」点「＋ 新事件」手动填写。先保存草稿再关闭工作台。</p></details>`;
      }else if(step===3){
        if(camp){
          heading=paused?'沿用之前的记录':'这局已绑定历史包';
          body=`<p>当前历史包版本为 ${escape(camp.packVersion)}。恢复会沿用已有进度，不用再生成一份历史包。</p>`+
            (paused?steps('先在第 2 步检查分析连接。','关闭教程，打开「'+address+'」，找到 <b>恢复引擎</b>。不要点「解除绑定」，那会移除本局引擎数据。','恢复后再发消息就会使用引擎，可能触发多次模型请求。'):note('已经启用。想暂停时，在「'+address+'」点「暂停引擎」。'))+
            (engine.packMissing()||engine.packOutdated()?note('原历史包暂时不可用。请按本对话里的提示重新选择原来的文件，保留旧存档。',true):'');
        }else{
          const packs=listLibrary();
          heading='把历史包用到这段聊天';
          body=multiWorldAside+
            steps('选对应作品的历史包。列表里可能还有其他角色卡的资料，请核对名称和版本。','预览时检查开局时间。选<b>这段聊天开始时</b>的故事时间，不是今天的现实日期。第 0 天通常不用改。','准备好后点「确认绑定」。看完结果再选「保留绑定」。只保存草稿或存入资料库不会开启引擎。')+
            note((old?'本局有 '+count+' 条消息。确认绑定会检查已有剧情，可能发送大量内容给模型。':'确认绑定会在本聊天保存进度，并可能调用模型。')+'「只用聊天建档」可跳过历史包，之后再补原作线。点预览不会绑定。',true)+
            (packs.length?`<label>历史包库<select id="cg-pack"><option value="">请选择本卡的历史包</option>${packs.map(p=>`<option value="${escape(p.hash)}">${escape(p.title)} · v${escape(p.version)}</option>`).join('')}</select></label>`:'<p>历史包库里还没有作品。可回第 3 步制作，或选本地的 .canon.json 文件。</p>')+
            `<div class="cg-actions">${packs.length?button('pack','预览所选历史包'):''}${button('file','选本地历史包')}${button('sandbox','只用聊天建档')}<input type="file" accept=".json,application/json" hidden></div>`+
            (!settings.taskProfileId?'<p>请先在第 2 步保存分析连接。</p>':'');
        }
      }else if(step===4){
        heading='钱包和背包只记一份';
        body=`<p>如果原卡会自己扣钱、更新背包，保留它的脚本和世界书。原卡保存在每条回复里的数值，常叫 MVU 变量。</p>`+
          steps('打开「变量桥接中心」，在「可用字段」找余额、物品或体力，和原卡状态栏对照。','选中需要的字段，在「映射与分工」里把原卡已经会更新的类别选为 <b>原卡维护</b>。只想看看就不要保存。','确认后才勾「启用本卡桥接」，点「检查并保存」。默认不额外分享给模型。')+
          note('方案会用于本账户下同一张卡的所有聊天。没找到数值，或原卡没有这些功能，就跳过这一步。')+
          `<div class="cg-actions">${button('bridge','打开变量桥接中心')}</div>`;
      }else{
        heading=camp?.enabled?'试一轮，看看有没有记住':'开启后怎样检查？';
        body=note(camp?.enabled?'引擎已开启，仍需检查下方状态和实际回复。':paused?'本局已暂停。第 4 步有恢复方法。':'本局还没启用。看完教程不会自动开启，请在第 4 步完成绑定。')+
          steps('输入框附近出现 <b>世界织机</b> 状态栏后，等到「就绪」。若提示冲突、缺少资料或保存失败，先照提示处理。','在副本发一句简单的话，例如「我把信放在桌上，等她回来。」等生成结束，在「世界线」里找这件事。','再检查原卡状态栏和背包，确认没有扣两次钱。出错时打开「详情」或「运行监控」，复制诊断报告，分享前检查是否有私密剧情。')+
          note(matches(host)?'本局可以核对数据库。在「世界织机 → 记忆协作」选择连接并试查，再按需开启自动检索。专项请求会计费。':'开启世界织机不等于接通独立数据库。普通聊天也能使用历史包和世界线。请检查服务端与当前账户授权。');
      }
      el('section').innerHTML=`<h2 tabindex="-1" id="cg-title">${heading}</h2>${body}`;
      el('.cg-bar').innerHTML=button('close','稍后再说')+(step?button('back','上一步'):'')+
        button('next',step===5?'结束教程':step===0?'开始引导':'下一步',true);
      el('.cg-controls').innerHTML=`<span>第 ${step+1} / 6 步</span>${button('mute',scope()?'恢复本聊天提醒':'本聊天不再提醒')}${button('off',settings.guideOff?'恢复自动提示':'关闭教程提醒')}`;
      el('main').scrollTop=0;
      if(d.open)el('#cg-title').focus({preventScroll:true});
    }
    function preview(text:string){
      if(!current())return;
      if(host.getCampaign()||engine.isBusy()||!settings.taskProfileId)throw Error('当前聊天状态已变化，请重新检查。');
      if(!engine.previewPack(text).ok)throw Error('文件没有通过历史包检查，请选择工作台导出的 .canon.json 文件。');
      a.bind(text);
    }
    d.oncancel=e=>{e.preventDefault();cancel();};
    d.onclick=async ev=>{
      const b=(ev.target as HTMLElement).closest('button');
      if(!b||!current())return;
      if(host.getCampaign()!==camp||settings!==a.settings()){cancel();return;}
      const act=b.dataset.guide;
      try{
        if(b.dataset.step!==undefined){step=Number(b.dataset.step);draw();return;}
        if(act==='close'||act==='next'&&step===5){if(act==='next')progress.delete(key);cancel();return;}
        if(act==='next'&&step===1&&el<HTMLSelectElement>('#cg-model').value!==settings.taskProfileId){
          tell('你选的连接还没保存。点「保存分析连接」后再继续，或直接点步骤名跳过。');return;
        }
        if(act==='next'||act==='back'){step+=act==='next'?1:-1;draw();return;}
        if(act==='mute'||act==='off'){
          const wasOff=act==='mute'?scope():settings.guideOff;
          if(act==='mute'){
            const keys=(settings.guideMuted||[]).filter(k=>k!==key);
            save({guideMuted:wasOff?keys:[...keys,key]});
          }else save({guideOff:!wasOff});
          if(!wasOff)cancel();else{draw();tell('已恢复提醒。');}
          return;
        }
        if(act==='apply'){a.applyProfile(el<HTMLSelectElement>('#cg-model').value);draw();tell('已请求保存分析连接。没有发送模型请求。');return;}
        if(act==='bridge'){a.bridge();return;}
        if(act==='studio'){a.studio();return;}
        if(act==='sandbox'){
          if(!settings.taskProfileId)throw Error('请先在第 2 步选择分析连接。');
          preview(chatOnlyWorld());return;
        }
        if(act==='file'||act==='pack'){
          if(!settings.taskProfileId)throw Error('请先去第 2 步选择并保存分析连接。');
          if(act==='file'){el<HTMLInputElement>('input[type=file]').click();return;}
          const pack=listLibrary().find(v=>v.hash===el<HTMLSelectElement>('#cg-pack').value);
          if(!pack)throw Error('请先选择历史包。');
          b.disabled=true;try{preview(await loadFromLibrary(pack));}finally{b.disabled=false;}
        }
      }catch(e){tell((e as Error).message);}
    };
    d.onchange=async e=>{
      const input=e.target as HTMLInputElement;
      if(input.id==='cg-model'){tell(input.value===settings.taskProfileId?'':'尚未保存。选好后请点「保存分析连接」。');return;}
      if(input.type!=='file'||!input.files?.length)return;
      try{preview(await input.files[0].text());}catch(e){tell((e as Error).message);}finally{input.value='';}
    };
    document.body.append(d);draw();d.showModal();shown.add(key);
  }
  return {schedule,cancel,open,stop:()=>clearTimeout(timer)};
}
