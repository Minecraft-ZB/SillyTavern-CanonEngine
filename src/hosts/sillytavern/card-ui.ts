import {assetState,sha256,type CanonEngine} from '../../core';
import {ctx,type StHost} from './st';
import type {StSettings} from './settings';
import {symbol} from './symbol';
import {mappedClock,catalog,emptyProfile,fieldId,frame,groupFor,groups,localValue,mappingKey,pathOf,pointer,
  readCard,sources,validPart,validTag,valueAt,verifyProfile,type Field,type Group,type Profile} from './card-map';
import {clearFieldErrors,ensureFeedbackStyle,renderEmptyState,setFieldError} from './ui-feedback';
import {
  formatProfileLabel,
  getCardProfileRegistry,
  resolveActiveProfileId,
  type CardWorldProfileRegistry,
} from './world-profiles';

export interface BridgeProfileBanner {
  profileId: string;
  name: string;
  isDefault: boolean;
  badgeText: string;
  confirmText: string;
}

/** Resolve subtle World Profile context banner for Bridge Center (empty on single-world default cards). */
export function resolveBridgeProfileBanner(opts: {
  baseCardKey: string;
  boundCampaign?: { storageVersion?: number; worldProfileId?: string } | null;
  registries?: Record<string, CardWorldProfileRegistry>;
}): BridgeProfileBanner {
  const reg = getCardProfileRegistry(opts.baseCardKey, opts.registries);
  const profileId = resolveActiveProfileId({
    baseCardKey: opts.baseCardKey,
    boundCampaign: opts.boundCampaign,
    registries: opts.registries,
  });
  const label = formatProfileLabel(opts.baseCardKey, profileId, opts.registries);
  if (label.isDefault && reg.profiles.length === 0) {
    return { profileId, name: label.name, isDefault: true, badgeText: '', confirmText: '' };
  }
  const text = label.isDefault
    ? `当前世界观档案：${label.name}（与自定义世界观档案独立保存）`
    : `当前世界观档案：${label.name}（与默认档独立保存）`;
  return { profileId, name: label.name, isDefault: label.isDefault, badgeText: text, confirmText: text };
}

function ensureBridgeExtraStyle(){
  if(typeof document==='undefined'||document.getElementById('ce-bridge-extra-style'))return;
  const st=document.createElement('style');
  st.id='ce-bridge-extra-style';
  st.textContent=`
#ce-bridge .cb-reset-layer{position:absolute;inset:0;z-index:12;background:#08090fcc;backdrop-filter:blur(4px);display:grid;place-items:center;padding:12px}
#ce-bridge .cb-reset-layer[hidden]{display:none!important}
#ce-bridge .cb-reset-layer article{width:min(460px,100%);max-height:calc(90dvh - 28px);overflow:auto;background:var(--ce-panel);border:1px solid #8a4a3a;border-radius:14px;padding:18px;box-shadow:0 20px 60px #0009;display:grid;gap:12px}
#ce-bridge .cb-reset-layer h3{margin:0;font-size:17px;color:var(--ce-bad)}
#ce-bridge .cb-reset-layer p{margin:0;color:var(--ce-muted);font-size:13.5px;line-height:1.6}
#ce-bridge button.cb-danger{background:var(--ce-error);color:var(--ce-bad);border-color:#9e4b5a;font-weight:700}
#ce-bridge button.cb-danger:hover:not(:disabled){background:#572b38;border-color:var(--ce-bad)}
#ce-bridge .cb-world-profile{display:block;color:var(--ce-accent);font-size:12px;margin-top:2px}`;
  document.head.appendChild(st);
}

const esc=(s:unknown)=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const option=(k:string,t:string,v:string)=>`<option value="${k}" ${k===v?'selected':''}>${esc(t)}</option>`;
const sourceName=(f:Field)=>f.source==='panel'?'状态栏 · '+f.tag:sources[f.source];
const money='资金与借贷',items='物品与装备';
const ownership=(k:'money'|'items')=>`<label>${k==='money'?money:items}<select data-owner="${k}">
  <option value="">世界织机维护</option><option value="card">原卡维护</option></select></label>`;
export function openCardBridge(host:StHost,engine:CanonEngine,settings:()=>StSettings,refresh:()=>void){
  if(document.getElementById('ce-bridge'))return;
  ensureFeedbackStyle();
  ensureBridgeExtraStyle();
  const start=ctx(),key=mappingKey(start),chat=host.chatId(),store=settings();
  const dialog=document.createElement('dialog');
  dialog.id='ce-bridge';dialog.setAttribute('aria-label','角色卡兼容与变量桥接中心');
  document.body.append(dialog);
  dialog.onclose=()=>dialog.remove();
  if(!key||!chat){
    dialog.innerHTML=`<header><b>${symbol('graph')} 角色卡兼容与变量桥接中心</b><button type="button" data-do="close" aria-label="关闭">${symbol('close')}</button></header><section>${renderEmptyState({
      title:'请先打开单人角色卡的聊天',
      desc:'变量桥接按单人角色卡独立保存。打开单人角色卡的聊天后，无需绑定世界织机存档即可检查与配置变量。',
      icon:'graph',
    })}</section>`;
    dialog.querySelector('[data-do="close"]')!.addEventListener('click',()=>dialog.close());dialog.showModal();return;
  }
  let saved=JSON.stringify(store.cardBridges?.[key]||emptyProfile());
  let p:Profile=JSON.parse(saved);
  let sample=frame(start),extra=host.promptPolicy?.().status||'',data=catalog(sample,extra);
  const fresh=()=>settings()===store&&host.chatId()===chat&&mappingKey(ctx())===key;
  const label=String(start.characters[start.characterId]?.name||'角色卡');
  const avatar=start.characters?.[start.characterId]?.avatar;
  const baseCardKey=!start.groupId&&typeof avatar==='string'&&avatar?sha256('card/'+avatar):'';
  const profileBanner=resolveBridgeProfileBanner({
    baseCardKey,
    boundCampaign:host.getCampaign?.(),
    registries:store.worldProfiles,
  });
  const profileBadgeHtml=profileBanner.badgeText
    ?`<small class="cb-world-profile" id="cb-profile">${esc(profileBanner.badgeText)}</small>`
    :'';
  dialog.innerHTML=`<header><b>${symbol('graph')} 变量桥接中心</b><button type="button" data-do="refresh">${symbol('refresh')} 重新读取</button>
    <button type="button" data-do="close" aria-label="关闭">${symbol('close')}</button></header>
    <div class="cb-id"><div><b>${esc(label)}</b><span id="cb-frame"></span>${profileBadgeHtml}</div>
      <label class="cb-switch"><input id="cb-enable" type="checkbox">启用本卡桥接</label></div>
    <nav><button type="button" data-tab="0">可用字段</button><button type="button" data-tab="1">映射与分工</button></nav>
    <main>
    <section class="cb-library"><h3>原卡数据 <small>只读</small></h3>
      <div id="cb-sources"></div><p id="cb-tip"></p>
      <details><summary>自定义状态栏标签或变量路径</summary>
        <label>状态栏标签名<input maxlength="40" id="cb-tag" placeholder="例如 player_panel，省略尖括号"></label>
        <button type="button" data-do="detect">识别标签</button>
        <label>手动指定来源<select id="cb-source">${Object.entries(sources).map(([k,v])=>option(k,v,'mvu')).join('')}</select></label>
        <label>字段路径<input id="cb-path" placeholder="/主角/体力/0"></label><small>从所选来源起算，列表从 0 开始。字段名含 / 时写成 ~1。可以预设尚未出现的字段。</small>
        <button type="button" data-do="manual">添加路径</button>
      </details>
      <input type="search" id="cb-search" placeholder="搜索字段、路径或状态栏" aria-label="搜索字段">
      <div id="cb-list"></div><button type="button" data-do="more">显示更多</button>
    </section>
    <section class="cb-config"><h3>剧情时钟</h3>
      <label>MVU 时间路径<input id="cb-clock" placeholder="自动识别，例 /世界/当前时间"></label>
      <small id="cb-time-note"></small><p>独立于资产桥接。留空自动识别完整日期和时刻，输入 off 停用。只使用选中回复的时间，供本局时间线与剧情参考，不写回原卡。</p>
      <h3>玩家资产由谁维护</h3>
      <div class="cb-two">${ownership('money')}${ownership('items')}</div>
      <p id="cb-rule"></p><h3>已选字段 <small id="cb-count"></small></h3>
      <p>默认仅本机显示。勾选共享后，世界织机可向正文与审核模型提供对应值。原卡自身的世界书、聊天原文与提示词仍按原设置发送。</p>
      <div id="cb-chosen"></div>
    </section></main>
    <footer><span role="status"></span><button type="button" data-do="reset">撤回编辑</button><button type="button" class="cb-primary" data-do="save">检查并保存</button></footer>
    <div class="cb-layer" hidden><article><h3>确认本卡的分工</h3><div class="cb-check"></div>
      <div class="cb-two"><button type="button" data-do="back">返回</button><button type="button" class="cb-primary" data-do="confirm">确认保存</button></div></article></div>
    <div class="cb-reset-layer" role="alertdialog" aria-modal="true" aria-labelledby="cb-reset-title" hidden><article>
      <h3 id="cb-reset-title">确认撤回未保存的编辑？</h3>
      <p id="cb-reset-desc"></p>
      <div class="cb-two"><button type="button" data-do="reset-cancel">继续编辑</button><button type="button" class="cb-danger" data-do="reset-confirm">确认撤回编辑</button></div>
    </article></div>`;
  const el=<T extends HTMLElement=HTMLElement>(s:string)=>dialog.querySelector<T>(s)!;
  const input=(id:string)=>el<HTMLInputElement>('#cb-'+id);
  const button=(k:string)=>el<HTMLButtonElement>('[data-do="'+k+'"]');
  const status=(s:string,bad=false)=>{const t=el('footer [role=status]');t.textContent=s;t.classList.toggle('cb-alert',bad);};
  const pane=(n:string)=>{
    dialog.dataset.pane=n;
    for(const x of dialog.querySelectorAll<HTMLButtonElement>('nav button'))x.setAttribute('aria-pressed',String(x.dataset.tab===n));
  };
  let limit=50,proof='',busy=false;
  function setBusy(next:boolean){
    busy=next;
    for(const k of ['refresh','detect','manual','reset','save','confirm','reset-confirm']){
      const btn=dialog.querySelector<HTMLButtonElement>('[data-do="'+k+'"]');
      if(btn)btn.disabled=next;
    }
  }
  function validateTagInput(raw:string,required:boolean):boolean{
    const trimmed=raw.trim();
    if(!trimmed){
      if(required){
        setFieldError(input('tag'),'请填写状态栏标签名（省略尖括号，例如 player_panel）。');
        return false;
      }
      setFieldError(input('tag'),'');
      return true;
    }
    const lower=trimmed.toLowerCase();
    if(/[<>]/.test(trimmed)||!validTag(lower)){
      setFieldError(input('tag'),'标签名无效：请省略尖括号，仅用中英文、数字、下划线或短横线，且不可与系统内置标签冲突。');
      return false;
    }
    setFieldError(input('tag'),'');
    return true;
  }
  function validatePathInput(raw:string,required:boolean):string[]|null{
    const trimmed=raw.trim();
    if(!trimmed){
      if(required){
        setFieldError(input('path'),'请填写以 / 开头的字段路径，例如 /主角/体力/0。');
        return null;
      }
      setFieldError(input('path'),'');
      return null;
    }
    try{
      const parsed=pathOf(trimmed);
      setFieldError(input('path'),'');
      return parsed;
    }catch(err){
      setFieldError(input('path'),(err as Error).message||'路径格式无效，请以 / 开头分层填写。');
      return null;
    }
  }
  function validateClockInput(raw:string):boolean{
    const trimmed=raw.trim();
    if(!trimmed||trimmed==='off'){
      setFieldError(input('clock'),'');
      return true;
    }
    try{
      pathOf(trimmed);
      setFieldError(input('clock'),'');
      return true;
    }catch(err){
      setFieldError(input('clock'),(err as Error).message||'时间路径请以 / 开头（例 /世界/当前时间），或留空自动识别、输入 off 停用。');
      return false;
    }
  }
  function validateLabelInputs():boolean{
    let ok=true;
    const seen=new Map<string,HTMLInputElement[]>();
    for(const inp of dialog.querySelectorAll<HTMLInputElement>('[data-row] [data-key="label"]')){
      const val=inp.value.trim();
      if(!val){
        setFieldError(inp,'显示名不能为空，请填写便于识别的名称。');
        ok=false;
        continue;
      }
      if(val.length>40||!validPart(val)){
        setFieldError(inp,'显示名不能超过 40 字，且不可包含尖括号、宏或受保护关键词。');
        ok=false;
        continue;
      }
      const keyName=val.toLowerCase();
      seen.set(keyName,[...(seen.get(keyName)||[]),inp]);
      setFieldError(inp,'');
    }
    for(const dupes of seen.values()){
      if(dupes.length>1){
        for(const inp of dupes)setFieldError(inp,'显示名重复，请为不同字段设置唯一显示名。');
        ok=false;
      }
    }
    return ok;
  }
  function renderList(){
    const q=input('search').value.trim().toLowerCase();
    const ids=new Set(p.fields.map(fieldId));
    let n=0;
    const itemsHtml=data.rows.map(({field:f,preview,parent},i)=>{
      const path=pointer(f.path),chosen=ids.has(fieldId(f));
      if(q&&!(path+sourceName(f)).toLowerCase().includes(q)||++n>limit)return '';
      return `<button type="button" data-index="${i}" ${chosen?'disabled':''}><small>${esc(sourceName(f))} · ${parent?'仅显示概要':groups[groupFor(f.path)]}</small>
        <b>${esc(path)}</b><span>${esc(preview)}</span><em>${chosen?'已添加':'＋ 添加'}</em></button>`;
    }).join('');
    if(itemsHtml){
      el('#cb-list').innerHTML=itemsHtml;
    }else if(!data.rows.length){
      el('#cb-list').innerHTML=renderEmptyState({
        title:'当前回复未检测到可用变量',
        desc:'未在当前选中回复中发现 stat_data 或状态栏字段。可切换到其他回复后重新读取，或展开上方选项手动指定路径。',
        icon:'graph',
        actions:[{label:'重新读取当前回复',attr:'data-do="rescan"',primary:true}],
      });
    }else{
      el('#cb-list').innerHTML=renderEmptyState({
        title:'没有匹配的变量字段',
        desc:'当前搜索词下没有匹配的字段，可清空搜索词恢复全部可用字段列表。',
        icon:'graph',
        actions:[{label:'清空搜索词',attr:'data-do="clear-search"',primary:true}],
      });
    }
    button('more').hidden=n<=limit;
  }
  function scan(){
    const {floor,swipe,ready}=sample;
    el('#cb-frame').textContent=floor<0?'暂无角色回复':'楼层 #'+floor+' · 第 '+(swipe+1)+' 个回复';
    el('#cb-sources').innerHTML=Object.entries(sources).map(([k,v])=>`<span>${v} · ${data.rows.filter(r=>r.field.source===k).length}</span>`).join('');
    el('#cb-tip').textContent=[
      !ready?'回复切换中，暂不取值。':!sample.mvu?'本条未发现 stat_data。':'检测到楼层变量 stat_data。',
      sample.hasPatch?'发现更新指令，是否执行需对照变量核实。':'',
      sample.hasPlaceholder?'发现状态栏占位符，请保留渲染脚本。':'',
      data.limited?'列表已达扫描上限，请手动指定其余路径。':'',
      '仅读取最新角色回复的当前版本。无值时不回查其他楼层。保留原卡脚本、变量世界书与状态栏正则。'
    ].join('');
    limit=50;renderList();
  }
  function draw(){
    input('enable').checked=p.enabled;
    input('clock').value=p.clock||'';
    el('#cb-time-note').textContent=mappedClock(ctx(),p)||'未识别到唯一日期和时刻，沿用世界织机。';
    for(const k of ['money','items'] as const)el<HTMLSelectElement>('[data-owner="'+k+'"]').value=p[k]?'card':'';
    el('#cb-rule').textContent=p.money||p.items?'原卡维护的类别会暂停玩家对应账本，即使字段缺失也保持保护。已有记录保留，切回世界织机时请核对旧值。':'世界织机维护资产。原卡的资产字段仅供本机对照，不会导入或同步。';
    el('#cb-count').textContent=p.fields.length+' / 24';
    el('#cb-chosen').innerHTML=p.fields.map((f,i)=>{
      const v=valueAt(sample,f),text=localValue(v),locked=f.group!=='status'&&!p[f.group];
      const shareable=!locked&&text!==undefined&&v!==null&&typeof v!=='object'&&String(v).length<=400;
      return `<article data-row="${i}"><div class="cb-spread"><small>${esc(sourceName(f)+' · '+pointer(f.path))}</small>
        <button type="button" data-remove="${i}">移除</button></div>
        <strong class="${text===undefined?'cb-alert':''}">${esc(text??'本条缺失或受保护')}</strong>
        <div class="cb-two"><label>显示名<input data-key="label" maxlength="40" value="${esc(f.label)}"></label>
          <label>归类<select data-key="group">${Object.entries(groups).map(([k,v])=>option(k,v,f.group)).join('')}</select></label></div>
        <label class="cb-switch"><input data-key="share" type="checkbox" ${f.share?'checked':''} ${!shareable&&!f.share?'disabled':''}>共享给正文与审核模型</label>
        ${!shareable?`<small>${locked?'共享资产前请先改为原卡维护。':'缺值、分组、列表及超过 400 字的内容不共享。可单独选子字段。'}</small>`:''}</article>`;
    }).join('')||renderEmptyState({
      title:'尚未添加桥接字段',
      desc:'从「可用字段」点击添加原卡变量，再设置显示名和归类。保存时只记录路径与选项，绝不写回原卡。',
      icon:'graph',
    });
    renderList();
  }
  function read(){
    sample=frame(ctx());data=catalog(sample,extra);scan();draw();
  }
  function add(f:Field){
    if(p.fields.length>=24)throw Error('最多添加 24 个字段。');
    if(p.fields.some(v=>fieldId(v)===fieldId(f)))throw Error('这个字段已经添加。');
    const label=([...f.path].reverse().find(k=>!/^\d+$/.test(k))||f.path.at(-1)||'').slice(0,36);
    p.fields.push({...f,label:p.fields.some(x=>x.label===label)?label+' '+(p.fields.length+1):label,group:groupFor(f.path),share:false});
    draw();status('已添加到草稿，请在「映射与分工」检查。');
  }
  function layer(open:boolean){
    el('.cb-layer').hidden=!open;
    const anyOpen=open||!el('.cb-reset-layer').hidden;
    for(const x of dialog.querySelectorAll<HTMLElement>('header,nav,main,footer,.cb-id'))x.inert=anyOpen;
    if(open)button('back').focus();
  }
  function resetLayer(open:boolean){
    el('.cb-reset-layer').hidden=!open;
    const anyOpen=open||!el('.cb-layer').hidden;
    for(const x of dialog.querySelectorAll<HTMLElement>('header,nav,main,footer,.cb-id'))x.inert=anyOpen;
    if(open)button('reset-cancel').focus();
  }
  const signature=()=>sha256(JSON.stringify([p,readCard(ctx(),p)]));
  function check(confirm:boolean){
    const clockOk=validateClockInput(input('clock').value);
    const labelsOk=validateLabelInputs();
    if(!clockOk||!labelsOk){
      layer(false);
      status('请先修正标红的输入项后再保存。',true);
      return;
    }
    if(engine.isBusy()||engine.status.phase==='reconciling')throw Error('请等本轮完成再修改分工。');
    if(JSON.stringify(store.cardBridges?.[key]||emptyProfile())!==saved)throw Error('配置已变化，请重新打开桥接中心。');
    if(typeof ctx().saveSettingsDebounced!=='function')throw Error('当前酒馆不支持保存扩展设置。');
    verifyProfile(p);
    if(!confirm){
      read();proof=signature();
      const b=readCard(ctx(),p),c=host.getCampaign(),ledger=c&&assetState(c);
      const shared=b?.rows.filter(r=>r.shared)||[];
      el('.cb-check').textContent=[
        '时钟 · '+(mappedClock(ctx(),p)||'沿用世界织机')+' · 只读取日期和时刻',
        profileBanner.confirmText,
        label+' · 当前账户下该卡的所有聊天、分支与检查点。只保存字段路径、名称和选项。',
        b?'启用 '+b.rows.length+' 个字段 · 本条缺失 '+b.rows.filter(r=>r.value===undefined).length+' 个。':'桥接关闭。恢复世界织机原有的资产视图和结算规则，请核对旧账。',
        b?'玩家资金与借贷由'+(p.money?'原卡':'世界织机')+'维护，物品与装备由'+(p.items?'原卡':'世界织机')+'维护。':'',
        ledger&&b&&(p.money||p.items)?'本局全部角色共有 '+ledger.accounts.length+' 个账户、'+ledger.items.length+' 条物品。受保护的玩家旧记录保留在账本和数据库，不参与当前结算。':'',
        b?'模型共享 '+shared.length+' 项。仅在世界织机接管剧情时使用，后续回复按字段自动刷新。':'',
        ...shared.map(r=>r.label+' · '+r.value),
        b?.rows.some(r=>!r.shared)&&p.fields.some((f,i)=>f.share&&!b?.rows[i].shared)?'部分勾选项本条不可用，后续值符合要求时可共享。':'',
        '不会写入 MVU、变更聊天或自动合并余额。需保留原卡的变量和显示机制。'
      ].filter(Boolean).join('\n\n');
      layer(true);return;
    }
    if(proof!==signature())throw Error('数据在确认期间变化了，请重新检查。');
    const confirmBtn=button('confirm');
    const prevLabel=confirmBtn.textContent;
    setBusy(true);
    confirmBtn.textContent='正在保存…';
    const previous=store.cardBridges;
    try{
      store.cardBridges={...previous,[key]:structuredClone(p)};
      try{ctx().saveSettingsDebounced();}catch(e){store.cardBridges=previous;throw e;}
      saved=JSON.stringify(p);layer(false);refresh();
      const scopeTag=profileBanner.badgeText&&!profileBanner.isDefault?`（${profileBanner.name}）`:'';
      status(p.enabled?`已应用本卡桥接${scopeTag} · 已请求酒馆保存设置。`:`已关闭本卡桥接${scopeTag} · 已请求酒馆保存设置。`);
    }finally{
      confirmBtn.textContent=prevLabel||'确认保存';
      setBusy(false);
    }
  }
  dialog.oninput=e=>{
    const x=e.target as HTMLInputElement;
    if(x===input('tag')){
      validateTagInput(x.value,false);
      return;
    }
    if(x===input('path')){
      validatePathInput(x.value,false);
      return;
    }
    if(x===input('clock')){
      p.clock=x.value.trim();
      validateClockInput(x.value);
      el('#cb-time-note').textContent=mappedClock(ctx(),p)||'未识别到唯一日期和时刻，沿用世界织机。';
    }
    if(x===input('search')){limit=50;renderList();}
    if(x.dataset.key==='label'){
      p.fields[Number(x.closest<HTMLElement>('[data-row]')!.dataset.row)].label=x.value;
      validateLabelInputs();
    }
  };
  dialog.onchange=e=>{
    if(busy)return;
    const t=e.target as HTMLInputElement;
    if(t===input('enable'))p.enabled=t.checked;
    else if(t.dataset.owner){
      const k=t.dataset.owner as 'money'|'items';p[k]=!!t.value;
      if(!p[k])for(const f of p.fields)if(f.group===k)f.share=false;
      draw();
    }else if(t.dataset.key){
      const f=p.fields[Number(t.closest<HTMLElement>('[data-row]')!.dataset.row)];
      if(t.dataset.key==='group'){f.group=t.value as Group;f.share=false;draw();}
      if(t.dataset.key==='share')f.share=t.checked;
    }
    if(saved!==JSON.stringify(p))status('方案尚未保存。');
  };
  dialog.onclick=e=>{
    const b=(e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if(!b||b.disabled||busy)return;
    const {do:op,tab,index,remove}=b.dataset;
    if(op==='close'||!fresh()){dialog.close();return;}
    try{
      if(tab!==undefined){pane(tab);return;}
      if(index!==undefined){add(data.rows[+index].field);return;}
      if(remove!==undefined){
        p.fields.splice(+remove,1);
        for(const k of ['money','items'] as const)if(!p.fields.some(x=>x.group===k))p[k]=false;
        if(!p.fields.length)p.enabled=false;
        draw();status('已移除，检查并保存后生效。');return;
      }
      if(op==='more'){limit+=50;renderList();return;}
      if(op==='clear-search'){
        input('search').value='';limit=50;renderList();
        status('已清空搜索词。');return;
      }
      if(op==='refresh'||op==='rescan'){
        setBusy(true);
        try{read();status('已重新读取当前回复，未改动原卡。');}
        finally{setBusy(false);}
        return;
      }
      if(op==='detect'||op==='manual'){
        const rawTag=input('tag').value.trim();
        const tag=rawTag.toLowerCase()||'status';
        const source=input('source').value as Field['source'];
        if((source==='panel'||op==='detect')&&!validateTagInput(rawTag||'status',op==='detect'&&!rawTag?false:true)){
          input('tag').focus();
          status('请填写有效的状态栏标签名。',true);
          return;
        }
        if(op==='detect'){
          extra=tag;input('search').value='';read();
          status('识别到 '+data.rows.filter(r=>r.field.tag===tag).length+' 个字段。重复、残缺或脚本标签不会解析。');
        }else{
          const parsedPath=validatePathInput(input('path').value,true);
          if(!parsedPath){
            input('path').focus();
            status('请修正标红的字段路径后再添加。',true);
            return;
          }
          add({source,tag:source==='panel'?tag:'',path:parsedPath});
          input('path').value='';
          setFieldError(input('path'),'');
        }
        return;
      }
      if(op==='reset'){
        if(JSON.stringify(p)===saved){
          status('当前草稿与上次保存方案一致，无需撤回。');
          return;
        }
        const prevProfile:Profile=JSON.parse(saved);
        el('#cb-reset-desc').textContent=`将放弃当前未保存的草稿（当前 ${p.fields.length} 个字段，桥接${p.enabled?'开启':'关闭'}），恢复为上次保存的方案（${prevProfile.fields.length} 个字段，桥接${prevProfile.enabled?'开启':'关闭'}）。不会修改原角色卡数据。`;
        resetLayer(true);
        return;
      }
      if(op==='reset-cancel'){resetLayer(false);return;}
      if(op==='reset-confirm'){
        setBusy(true);
        try{
          p=JSON.parse(saved);
          clearFieldErrors(dialog);
          resetLayer(false);
          read();
          status('已恢复上次保存的方案。');
        }finally{setBusy(false);}
        return;
      }
      if(op==='back'){layer(false);return;}
      if(op==='save'||op==='confirm'){check(op==='confirm');return;}
    }catch(e){layer(false);resetLayer(false);status((e as Error).message,true);}
  };
  dialog.oncancel=e=>{
    if(busy){e.preventDefault();return;}
    if(!el('.cb-reset-layer').hidden){e.preventDefault();resetLayer(false);return;}
    if(!el('.cb-layer').hidden){e.preventDefault();layer(false);}
  };
  input('tag').value=extra;pane('0');scan();draw();dialog.showModal();
  status(p.enabled?'桥接已开启 · 设置按角色卡保存。':'桥接未开启 · 查看字段不会写入或请求模型。');
}
