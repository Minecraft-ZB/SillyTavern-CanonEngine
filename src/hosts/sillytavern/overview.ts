import { DEFAULT_LIVING_WORLD_MODE, DEFAULT_NARRATIVE_PACING, normalizeLivingWorldMode, normalizePacing, playerIdentityId, playerIdentitySource, amountText, assetState, baseKey, debtParties, formatTick, visibleLedger, type CardBridge, type CanonEngine, type Hold, type Holding, type NarrativePacing } from '../../core';
import type { MonitorCenter } from './monitor-ui';
import { label, opName, outcome, stopped } from './monitor-model';
import { symbol } from './symbol';
import { choice, remember, floatingPosition } from './overview-position';
import type { AssetReference } from './asset-reference';

const esc=(s:unknown)=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));

// Ownership alone is insufficient. A container's location applies to all its contents.
export function carried(items:Holding[],player:string){
  const byId=new Map(items.map(x=>[x.id,x]));
  return items.filter(x=>{
    if(x.holder!==player||x.kind==='property')return false;
    let root=x;
    for(let depth=0;root.inside;depth++){
      const box=byId.get(root.inside);
      if(!box||box.holder!==player||depth>=items.length)return false;
      root=box;
    }
    return root.location==='随身';
  }).sort((a,b)=>Number(!!b.slot)-Number(!!a.slot));
}

function snapshot(engine:CanonEngine,bridge?:CardBridge){
  const c=engine.campaign(),current=engine.current;
  if(!c||!current||current.replay.issue||current.replay.fingerprint!==c.transcriptFingerprint)return;
  const {index,replay}=current,clock=replay.state.clock;
  const profile=c.playerProfiles?.slice().sort((a,b)=>b.rev-a.rev)[0]?.profile;
  const player=profile?.playerId||index.playerId;
  // Only use the chosen interpretation of the latest reply, never people merely mentioned.
  const gm=c.manifest.slice().reverse().find(m=>m.role==='gm');
  const key=gm&&baseKey(gm);
  const present=key?replay.applied.find(a=>a.key===key)?.interp.present:undefined;
  const names=present&&[...new Set(present.map(id=>playerIdentityId(index,id)))].filter(id=>id!==player&&index.entityKind(id)==='person').map(id=>index.entityName(id));
  const now=engine.storyNow()??clock.lo;
  const [date,time]=formatTick(now,c.binding.originDate).split(' ');
  const assets=visibleLedger(assetState(c),bridge,player,playerIdentitySource(index));
  const receipts=new Map<string,typeof assets.history>();
  const items=new Map(assets.items.map(x=>[x.id,x]));
  for(const r of assets.history)for(const id of r.refs){
    const rows=receipts.get(id)??[];
    rows.push(r);receipts.set(id,rows);
  }
  const playerName=player?(profile?.personaName||index.entityName(player)):'';
  const nameOf=(id:string)=>(player&&id===player?playerName:index.entityName(id))||id;
  const accountMap=new Map(assets.accounts.map(a=>[a.id,a]));
  const bag=player?carried(assets.items,player).map(x=>{
    const history=receipts.get(x.id)??[],first=history[0],last=history.at(-1);
    const where=x.inside?'放在 '+items.get(x.inside)?.name:x.slot?'已装备 · '+x.slot:'随身携带';
    const description=[x.kind==='container'?'容器':'',where,x.owner===player?'本人所有':'借自 '+index.entityName(x.owner),
      x.unique?'编号 '+x.unique:''].filter(Boolean).join(' · ');
    return {...x,description,first,last};
  }):[];
  const holds=player?(assets.holds??[]).filter((h:Hold)=>{
    if(h.status!=='open')return false;
    if(h.kind==='money'){
      if(bridge?.money)return false;
      const srcOwner=accountMap.get(h.account)?.owner;
      const destOwner=h.dest?accountMap.get(h.dest)?.owner:undefined;
      return h.owner===player||srcOwner===player||h.target===player||destOwner===player;
    }
    if(bridge?.items)return false;
    return h.owner===player||h.target===player;
  }).map((h:Hold)=>{
    const outgoing=h.owner===player||(h.kind==='money'&&accountMap.get(h.account)?.owner===player);
    const fromLabel=nameOf(h.owner);
    const destPurse=h.kind==='money'&&h.dest?accountMap.get(h.dest):undefined;
    const toLabel=h.counterparty||(destPurse?nameOf(destPurse.owner):h.target?nameOf(h.target):'待定');
    return {
      id:h.id,
      kind:h.kind,
      pill:outgoing?'冻结':'在途',
      value:h.kind==='money'?balance(h.cents):h.name+' × '+h.count,
      unit:h.kind==='money'?h.currency:'',
      route:fromLabel+' → '+toLabel,
      reason:h.reason||'',
    };
  }):[];
  const debts=player&&!bridge?.money?(assets.debts??[]).filter(d=>d.remaining>0).flatMap(d=>{
    const p=debtParties(assets,d,nameOf);
    const isBorrower=p.borrowerId===player,isLender=p.lenderId===player;
    if(!isBorrower&&!isLender)return [];
    const purseName=(isBorrower?accountMap.get(d.to)?.name:accountMap.get(d.from)?.name)||'';
    return [{
      id:d.id,
      direction:(isBorrower?'欠':'借出') as '欠'|'借出',
      counterparty:isBorrower?p.lenderName:p.borrowerName,
      lenderName:p.lenderName,
      borrowerName:p.borrowerName,
      isExternal:p.isExternal,
      currency:p.currency,
      remaining:d.remaining,
      terms:d.terms||'',
      purseName,
    }];
  }):[];
  const order=c.originalOrder,prog=order?engine.originalProgress():null;
  const nextRank=order&&prog&&prog.at<order.ids.length?prog.at+1:undefined;
  const nextId=nextRank?order!.ids[nextRank-1]:undefined;
  const nextTitle=nextId?c.originalLine?.find(r=>r.id===nextId)?.title:undefined;
  return {date,time:(now===clock.lo&&clock.hi!==clock.lo?'约 ':'')+time,names,
    nextBeat:nextRank&&nextTitle?{rank:nextRank,total:order!.ids.length,title:nextTitle}:undefined,
    player:player&&playerName,
    bag,wallets:assets.accounts.filter(a=>a.owner===player),holds,debts,issues:assets.issues.length};
}

function balance(cents:number){
  const [units,fraction]=amountText(cents).split('.');
  return units.replace(/\B(?=(\d{3})+(?!\d))/g,',')+(fraction==='00'?'':'.'+fraction);
}

export type OverviewAssetTarget = { account?: boolean; item?: string; tab?: number; holds?: boolean };
export type OverviewNav = {
  graph?: (opts?: { mode?: 'current' | 'pack'; panel?: 'overview' | 'list' | 'map' | 'pulses' | 'members' | 'nature' | 'relations'; query?: string }) => void;
  order?: () => void;
  leap?: () => void;
  onPacingChange?: (pacing: NarrativePacing) => void;
};

export function mountOverview(engine:CanonEngine,assets:(target?:OverviewAssetTarget)=>void,read?:()=>CardBridge|undefined,openBridge?:()=>void,
  reference?:()=>AssetReference|undefined,
  nav?:OverviewNav){
  const root=document.createElement('aside');
  root.id='ce-overview';
  root.hidden=true;
  root.setAttribute('aria-label','本局速览');
  root.innerHTML=`
    <button type="button" class="co-tab" data-open aria-label="展开本局速览" title="点击展开，拖动可移动">${symbol('overview')}速览</button>
    <div class="co-head"><b title="拖动标题栏移动">${symbol('grip')}本局速览</b>
      <button type="button" data-reset aria-label="复位悬浮窗" title="恢复默认位置">${symbol('refresh')}</button>
      <button type="button" data-hide aria-label="收起本局速览" title="收成小窗">${symbol('minimize')}</button>
      <button type="button" data-off aria-label="关闭悬浮窗" title="完全隐藏，可从「世界织机」重新开启">${symbol('close')}</button></div>
    <div class="co-scroll">
      <section class="co-clock" role="button" tabindex="0" data-clock-jump title="点击打开世界线"><div><span>${symbol('clock')}剧情时间</span><strong data-time></strong></div>
        <div><b data-date></b><small data-local></small></div></section>
      <div class="co-quick-bar">
        <button type="button" class="co-dock-btn" data-act="quick-dock" title="推进到下一件有事发生">⏩ 下一事件</button>
        <select class="co-pacing-sel" data-act="pacing-select" aria-label="叙事节奏" title="切换本局叙事节奏">
          <option value="slow">慢镜</option>
          <option value="episodic">剧集</option>
          <option value="chapter">章节</option>
        </select>
      </div>
      <div class="co-pulse-wrap" data-pulses-pill hidden><button type="button" class="co-pulse-pill" data-act="open-pulses" title="查看世界线 → 风闻"><span class="co-pulse-dot" aria-hidden="true"></span><span class="co-pulse-text"></span>${symbol('arrow')}</button></div>
      <section data-next-beat hidden><button type="button" class="co-link" data-order>${symbol('clock')}下一幕<small data-beat-rank></small>${symbol('arrow')}</button>
        <div class="co-beat-title"></div></section>
      <section><button type="button" class="co-link" data-monitor>${symbol('monitor')}模型请求<small>运行监控</small>${symbol('arrow')}</button>
        <div class="co-run"><div class="co-status"><b role="status"></b><time></time></div>
          <div class="co-phases"></div><div class="co-calls"></div></div></section>
      <section><div class="co-label">${symbol('people')}在场角色<small data-count></small></div><div class="co-cast"></div></section>
      <section data-card hidden><button type="button" class="co-link" data-bridge>${symbol('graph')}原卡状态<small></small>${symbol('arrow')}</button><div class="co-variables"></div></section>
      <section><button type="button" class="co-link" data-money>${symbol('wallet')}持有货币<small>账户</small>${symbol('arrow')}</button>
        <div class="co-money"></div></section>
      <section data-debts hidden><button type="button" class="co-link" data-debts-jump>${symbol('prompts')}借贷往来<small data-debts-count></small>${symbol('arrow')}</button>
        <div class="co-debts"></div></section>
      <section data-holds hidden><button type="button" class="co-link" data-holds-jump>${symbol('clock')}待收 / 暂扣<small data-holds-count></small>${symbol('arrow')}</button>
        <div class="co-holds"></div></section>
      <section><button type="button" class="co-link" data-assets>${symbol('assets')}玩家背包<small>本局资产</small>${symbol('arrow')}</button>
        <div class="co-owner"></div><div class="co-bag"></div></section>
    </div>`;
  const el=(sel:string)=>root.querySelector<HTMLElement>(sel)!;
  document.body.append(root);
  const position=floatingPosition(root);
  let center:MonitorCenter|undefined,off:(()=>void)|undefined;
  let enabled=choice('visible',false),wide=false,frame=0,timer:number|undefined;
  let previous:typeof engine.current,revision:number|undefined,dirty=true;
  const folded={dock:choice('collapsed',false),float:choice('compact',true)};
  function fold(value:boolean){
    folded[wide?'dock':'float']=value;
    remember(wide?'collapsed':'compact',value);
  }
  function tick(){
    const e=center?.latest;
    if(e){
      const sec=Math.max(0,Math.floor(((e.ended??Date.now())-e.started)/1000));
      el('time').textContent=Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0');
    }else el('time').textContent='';
    const local='本地 '+new Date().toTimeString().slice(0,5);
    if(el('[data-local]').textContent!==local)el('[data-local]').textContent=local;
  }
  function progress(m:MonitorCenter){
    const e=m.latest,run=el('.co-run'),live=e&&!e.ended;
    run.dataset.state=!e?'idle':live?'busy':stopped(e)?'failed':m.needsAttention?'issue':'done';
    const title=!e?'等待本局请求':live?m.liveLabel()||opName(e.op):opName(e.op)+' · '+outcome(e);
    if(el('[role=status]').textContent!==title)el('[role=status]').textContent=title;
    const stages=m.stages();
    if(el('.co-phases').innerHTML!==stages)el('.co-phases').innerHTML=stages;
    const calls=e?.calls??[],pending=live?calls.filter(c=>c.ms==null):[];
    const rows=[...new Set(pending.map(c=>label(c.key)))];
    const info=calls.length?(pending.length?pending.length+' 路进行中 · ':'')+'已发出 '+calls.length+' 次请求':
      live?'暂未发出请求':'本次未记录模型请求';
    el('.co-calls').textContent=!e?'':info+(rows.length?'\n'+rows.join('、'):'');
    tick();
  }
  let bridgeStamp:string|undefined;
  function scene(){
    const current=engine.current,camp=engine.campaign(),rev=camp?.revision;
    const bridge=read?.();
    // Re-check the selected reply even when the engine has not advanced. Card
    // scripts can finish writing their per-reply variables after our render.
    const ref=current&&(!bridge?.money||!bridge?.items)?reference?.():undefined;
    const pacing=normalizePacing(engine.pacing?.()??DEFAULT_NARRATIVE_PACING);
    const spoilers=!!camp?.uiPreferences?.spoilers;
    const nowTick=engine.storyNow?.()??current?.replay.state.clock.lo;
    const lwMode=normalizeLivingWorldMode(engine.livingWorldMode?.()??DEFAULT_LIVING_WORLD_MODE);
    const lwNsfw=!!(engine.nsfwMode?.()??camp?.nsfwMode);
    const lwUnread=(()=>{try{return engine.livingWorldUnreadCount?.()??0;}catch{return 0;}})();
    const lwRev=(()=>{try{return engine.livingWorldRevision?.()??'';}catch{return '';}})();
    const stamp=JSON.stringify([bridge?.stamp,camp?.assetJournal?.length,ref?.floor,ref?.swipe,ref?.limited,ref?.wallets,ref?.items,pacing,spoilers,nowTick,camp?.enabled,lwRev,lwUnread,lwNsfw,lwMode]);
    if(!dirty&&current===previous&&rev===revision&&bridgeStamp===stamp)return;
    bridgeStamp=stamp;
    const data=snapshot(engine,bridge);
    const dockBtn=el('.co-dock-btn') as HTMLButtonElement;
    let dockTip='推进到下一件有事发生';
    try{
      const dock=engine.nextDock?.(spoilers);
      if(dock?.primary){
        const targetClock=formatTick(dock.primary.tick,camp?.binding?.originDate??null).replace(/ \(D-?\d+\)$/,'');
        dockTip=`⏩ ${dock.primary.label} · ${targetClock}`;
      }
    }catch{/* keep default dock tooltip */}
    dockBtn.title=dockTip;
    dockBtn.disabled=!!(camp&&camp.enabled===false);
    const pacingSel=el('.co-pacing-sel') as HTMLSelectElement;
    if(pacingSel.value!==pacing)pacingSel.value=pacing;
    pacingSel.disabled=!camp;
    const showPulse=!!(camp?.enabled&&lwUnread>0&&!lwNsfw&&lwMode!=='off');
    el('[data-pulses-pill]').hidden=!showPulse;
    el('.co-pulse-text').textContent=showPulse?`${lwUnread} 条新风闻`:'';
    el('[data-card]').hidden=!bridge;
    el('[data-bridge] small').textContent=bridge&&bridge.floor>=0?'#'+bridge.floor+' · 回复 '+(bridge.swipe+1):'';
    el('.co-variables').innerHTML=bridge?.rows.map(r=>`<div><small>${esc(r.label)}</small><div>${esc(r.value??'本条缺失')}</div></div>`).join('')||'';
    el('.co-money').parentElement!.hidden=!!bridge?.money;
    el('.co-bag').parentElement!.hidden=!!bridge?.items;
    previous=current;revision=rev;dirty=false;
    el('[data-date]').textContent=data?.date||'核对中';
    el('[data-time]').textContent=data?.time||'--:--';
    const beatBox=el('[data-next-beat]');
    beatBox.hidden=!data?.nextBeat;
    if(data?.nextBeat){
      el('[data-beat-rank]').textContent='第 '+data.nextBeat.rank+' / '+data.nextBeat.total+' 幕';
      el('.co-beat-title').textContent=data.nextBeat.title;
    }
    el('[data-count]').textContent=data?.names?'同行 '+data.names.length+' 人':'';
    el('.co-cast').innerHTML=data?.names?.length?data.names.map(n=>'<button type="button" class="co-cast-chip" data-cast="'+esc(n)+'" title="点击在世界线中筛选该角色">'+esc(n)+'</button>').join(''):
      data?.names?'当前只有玩家':'本轮尚未确认';
    // A display fallback per empty category. Never combine balances or
    // duplicate items already managed by the engine or the explicit bridge.
    const cardMoney=data?.player&&!bridge?.money&&!data.wallets.length&&ref?.wallets.length;
    const cardItems=data?.player&&!bridge?.items&&!data.bag.length&&ref?.items.length;
    const source='原卡只读 · #'+ref?.floor;
    el('.co-owner').textContent=!data?'正在核对本局记录':!data.player?'尚未绑定玩家':data.player+' · 随身 '+data.bag.length+' 项'+(data.issues?' · 有记录待核对':'');
    if(cardItems)el('.co-owner').textContent=source+' · '+(ref?.limited?'已列出 ':'')+cardItems+' 种物品';
    el('.co-money').innerHTML=data?.wallets.length?data.wallets.map(a=>
      '<div><span>'+esc(a.name)+'</span><strong>'+balance(a.cents)+' <small>'+esc(a.currency)+'</small></strong></div>').join(''):
      cardMoney?esc(source)+ref!.wallets.map(w=>'<div><span>'+esc(w.name)+'</span><strong>'+esc(w.tag)+'</strong></div>').join(''):
      data?.player?'未登记账户，余额未知':'等待本局账户';
    const activeDebts=data?.debts??[];
    el('[data-debts]').hidden=!activeDebts.length||!!bridge?.money;
    el('[data-debts-count]').textContent=activeDebts.length?activeDebts.length+' 笔':'';
    const expandedDebts=new Set([...root.querySelectorAll<HTMLDetailsElement>('.co-debts details[open]')].map(d=>d.dataset.debt));
    el('.co-debts').innerHTML=activeDebts.length?activeDebts.map(d=>{
      const partyMeta=d.direction==='欠'?'借款方 '+d.borrowerName+' → 出借方 '+d.lenderName:'出借方 '+d.lenderName+' → 借款方 '+d.borrowerName;
      const meta=[partyMeta,d.purseName?'账户 '+d.purseName:'',d.isExternal?'外部往来':''].filter(Boolean).join(' · ');
      return `<details data-debt="${esc(d.id)}" ${expandedDebts.has(d.id)?'open':''}>
        <summary>${symbol('arrow')}<span class="co-debt-main"><em class="co-debt-dir" data-dir="${d.direction==='欠'?'owe':'lend'}">${d.direction}</em><span class="co-debt-who">${esc(d.counterparty)}</span>${d.isExternal?'<i class="co-badge-ext">外部</i>':''}${d.terms?'<i class="co-badge-terms">含条款</i>':''}</span><b>${balance(d.remaining)}${d.currency?' <small>'+esc(d.currency)+'</small>':''}</b></summary>
        <div><p class="co-debt-meta">${esc(meta)}</p>${d.terms?'<p class="co-debt-terms">'+esc(d.terms)+'</p>':'<p class="co-debt-empty">无附加条款</p>'}<button type="button" data-debt-open="${esc(d.id)}">前往借贷管理</button></div></details>`;
    }).join(''):'';
    const activeHolds=data?.holds??[];
    el('[data-holds]').hidden=!activeHolds.length||(!!bridge?.money&&!!bridge?.items);
    el('[data-holds-count]').textContent=activeHolds.length?activeHolds.length+' 项':'';
    el('.co-holds').innerHTML=activeHolds.length?activeHolds.slice(0,3).map(h=>
      `<div class="co-hold-row"><div class="co-hold-top"><span class="co-hold-pill">${esc(h.pill)}</span><strong class="co-hold-val">${esc(h.value)}${h.unit?' <small>'+esc(h.unit)+'</small>':''}</strong></div><div class="co-hold-route">${esc(h.route)}</div>${h.reason?'<small class="co-hold-reason">'+esc(h.reason)+'</small>':''}</div>`
    ).join('')+(activeHolds.length>3?`<div class="co-holds-more">其余 ${activeHolds.length-3} 项，点标题处理</div>`:''):'';
    const expanded=new Set([...root.querySelectorAll<HTMLDetailsElement>('.co-bag details[open]')].map(d=>d.dataset.item));
    el('.co-bag').innerHTML=data?.bag.length?data.bag.map(x=>{
      const note=x.first?.note;
      const evidence=x.first?'登记于 #'+x.first.floor+(note?' · '+note:''):'';
      const latest=x.last&&x.last!==x.first?'最近变动 #'+x.last.floor+' · '+x.last.text+(x.last.note?' · '+x.last.note:''):'';
      return `<details data-item="${esc(x.id)}" ${expanded.has(x.id)?'open':''}>
        <summary>${symbol('arrow')}<span>${esc(x.name)}</span>${x.slot?'<em>'+esc(x.slot)+'</em>':''}<b>× ${x.count}</b></summary>
        <div><b>${esc(x.condition||x.description)}</b>
        ${x.condition?'<p>'+esc(x.description)+'</p>':''}
        ${evidence?'<p>'+esc(evidence)+'</p>':''}${latest?'<p>'+esc(latest)+'</p>':''}
        <button type="button" data-describe="${esc(x.id)}">${x.condition?'编辑说明与状态':'补充物品说明'}</button></div></details>`;
    }).join(''):cardItems?ref!.items.map((x,i)=>{
      const key='card:'+ref!.floor+':'+ref!.swipe+':'+i+':'+x.name;
      return `<details data-item="${esc(key)}" ${expanded.has(key)?'open':''}>
        <summary>${symbol('arrow')}<span>${esc(x.name)}</span><b>${esc(x.tag)}</b></summary>
        <div>${esc(x.detail||'原卡未提供说明')}</div></details>`;
    }).join(''):data?.player?'暂无随身物品':'';
  }
  function paint(){
    frame=0;
    if(!center||root.hidden||root.dataset.mode==='tab'||document.hidden)return;
    progress(center);
    scene();
    timer??=window.setInterval(()=>{tick();if(!document.hidden&&center&&root.dataset.mode!=='tab')scene();},1000);
  }
  function schedule(){if(!frame)frame=requestAnimationFrame(paint);}
  function stop(){
    if(frame)cancelAnimationFrame(frame);
    frame=0;clearInterval(timer);timer=undefined;
  }
  const anchor=document.getElementById('sheld')||document.getElementById('canon-engine-status');
  function layout(){
    const right=Math.max(anchor?.getBoundingClientRect().right??innerWidth,document.getElementById('send_form')?.getBoundingClientRect().right??0);
    const room=Math.floor(document.documentElement.clientWidth-right-32);
    wide=innerWidth>=1024&&innerHeight>=540&&room>=258;
    const size=wide?'dock':'float';
    root.dataset.mode=folded[size]?'tab':size;
    root.dataset.room=String(room);
    root.hidden=!center||!enabled;
    position.fit();
    if(!root.hidden&&!folded[size]&&!document.hidden)schedule();else stop();
  }
  function visible(value:boolean){
    enabled=value;remember('visible',value);
    const button=document.querySelector('#canon-engine-status [data-act="overview-switch"]');
    if(button){
      button.setAttribute('aria-checked',String(value));
      button.querySelector('span')!.textContent=value?'悬浮窗 · 开':'悬浮窗 · 关';
    }
    layout();
  }
  function open(){
    if(!center)return;
    fold(false);visible(true);
    el('[data-hide]').focus({preventScroll:true});
  }
  function minimize(){
    fold(true);layout();
    el('[data-open]').focus({preventScroll:true});
  }
  el('[data-hide]').onclick=minimize;
  el('[data-reset]').onclick=()=>position.reset();
  el('[data-open]').onclick=open;
  el('[data-off]').onclick=()=>visible(false);
  root.onkeydown=e=>{
    if(e.key==='Escape'&&root.dataset.mode!=='tab'){e.stopPropagation();minimize();}
  };
  el('[data-assets]').onclick=()=>{if(center)assets();};
  el('[data-money]').onclick=()=>{if(center)assets({account:true});};
  el('[data-holds-jump]').onclick=()=>{if(center)assets({holds:true});};
  el('[data-debts-jump]').onclick=()=>{if(center)assets({tab:3});};
  const scrollIntoPanel=(entry:HTMLDetailsElement)=>{
    if(!entry.open)requestAnimationFrame(()=>{
      if(!entry.isConnected||!entry.open||root.hidden)return;
      const port=el('.co-scroll'),view=port.getBoundingClientRect(),box=entry.getBoundingClientRect();
      // Only move this list, never scroll the host's chat behind the floating panel.
      port.scrollTop+=Math.max(0,Math.min(box.top-view.top,box.bottom-view.bottom+8));
    });
  };
  el('.co-debts').onclick=e=>{
    const target=e.target as Element;
    if(target.closest<HTMLElement>('[data-debt-open]')&&center){assets({tab:3});return;}
    const entry=target.closest('summary')?.closest('details');
    if(entry)scrollIntoPanel(entry);
  };
  el('.co-bag').onclick=e=>{
    const target=e.target as Element;
    const item=target.closest<HTMLElement>('[data-describe]')?.dataset.describe;
    if(item&&center)assets({item});
    const entry=target.closest('summary')?.closest('details');
    if(entry)scrollIntoPanel(entry);
  };
  el('[data-monitor]').onclick=()=>center?.show();
  el('[data-bridge]').onclick=()=>openBridge?.();
  el('[data-order]').onclick=()=>nav?.order?.();
  const clockBox=el('[data-clock-jump]');
  clockBox.onclick=()=>nav?.graph?.();
  clockBox.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();nav?.graph?.();}};
  const dockBtn=el('.co-dock-btn') as HTMLButtonElement;
  dockBtn.onclick=()=>{if(engine.isBusy?.())return;nav?.leap?.();};
  el('[data-act="open-pulses"]').onclick=()=>nav?.graph?.({mode:'current',panel:'pulses'});
  const pacingSel=el('.co-pacing-sel') as HTMLSelectElement;
  pacingSel.onchange=()=>{
    const next=normalizePacing(pacingSel.value);
    if(typeof engine.setPacing!=='function')return;
    pacingSel.disabled=true;
    void Promise.resolve(engine.setPacing(next))
      .then(()=>{dirty=true;schedule();nav?.onPacingChange?.(next);})
      .catch(()=>{pacingSel.value=normalizePacing(engine.pacing?.()??DEFAULT_NARRATIVE_PACING);})
      .finally(()=>{pacingSel.disabled=!engine.campaign();});
  };
  el('.co-cast').onclick=e=>{
    const chip=(e.target as Element).closest<HTMLElement>('[data-cast]');
    if(chip?.dataset.cast)nav?.graph?.({panel:'list',query:chip.dataset.cast});
  };
  function update(next?:MonitorCenter){
    if(center===next){if(center)schedule();return;}
    off?.();stop();
    center=next;dirty=true;previous=null;
    root.hidden=true;
    el('.co-variables').replaceChildren();bridgeStamp=undefined;
    el('.co-scroll').scrollTop=0;
    el('[data-debts]').hidden=true;
    el('[data-holds]').hidden=true;
    el('[data-pulses-pill]').hidden=true;
    (el('.co-dock-btn') as HTMLButtonElement).title='推进到下一件有事发生';
    (el('.co-pacing-sel') as HTMLSelectElement).value=DEFAULT_NARRATIVE_PACING;
    for(const s of ['.co-pulse-text','[data-count]','.co-cast','.co-owner','.co-money','[data-debts-count]','.co-debts','[data-holds-count]','.co-holds','.co-bag','[data-time]','[data-date]','.co-calls','.co-phases','[role=status]','time'])el(s).replaceChildren();
    off=center?.observe(disconnected=>disconnected?update(undefined):schedule());
    layout();
  }
  const resize=new ResizeObserver(layout);
  // Moving a floating chat changes its position without changing its width.
  const moved=new MutationObserver(layout);
  if(anchor?.id==='sheld')moved.observe(anchor,{attributes:true,attributeFilter:['style','class']});
  if(anchor)resize.observe(anchor);
  window.addEventListener('resize',layout);
  document.addEventListener('visibilitychange',layout);
  return {open,update,get enabled(){return enabled;},toggle:()=>enabled?visible(false):open(),destroy(){
    update(undefined);resize.disconnect();moved.disconnect();position.destroy();root.remove();
    window.removeEventListener('resize',layout);
    document.removeEventListener('visibilitychange',layout);
  }};
}
