import {assetState,sha256,type CanonEngine} from '../../core';
import {ctx,type StHost} from './st';
import type {StSettings} from './settings';
import {symbol} from './symbol';
import {mappedClock,catalog,emptyProfile,fieldId,frame,groupFor,groups,localValue,mappingKey,pathOf,pointer,
  readCard,sources,validTag,valueAt,verifyProfile,type Field,type Group,type Profile} from './card-map';

const esc=(s:unknown)=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const option=(k:string,t:string,v:string)=>`<option value="${k}" ${k===v?'selected':''}>${esc(t)}</option>`;
const sourceName=(f:Field)=>f.source==='panel'?'状态栏 · '+f.tag:sources[f.source];
const money='资金与借贷',items='物品与装备';
const ownership=(k:'money'|'items')=>`<label>${k==='money'?money:items}<select data-owner="${k}">
  <option value="">世界织机维护</option><option value="card">原卡维护</option></select></label>`;
export function openCardBridge(host:StHost,engine:CanonEngine,settings:()=>StSettings,refresh:()=>void){
  if(document.getElementById('ce-bridge'))return;
  const start=ctx(),key=mappingKey(start),chat=host.chatId(),store=settings();
  const dialog=document.createElement('dialog');
  dialog.id='ce-bridge';dialog.setAttribute('aria-label','角色卡兼容与变量桥接中心');
  document.body.append(dialog);
  dialog.onclose=()=>dialog.remove();
  if(!key||!chat){
    dialog.innerHTML='<header><b>角色卡兼容与变量桥接中心</b><button>关闭</button></header><section>请先打开单人角色卡的聊天。无需绑定世界织机存档即可检查变量。</section>';
    dialog.querySelector('button')!.onclick=()=>dialog.close();dialog.showModal();return;
  }
  let saved=JSON.stringify(store.cardBridges?.[key]||emptyProfile());
  let p:Profile=JSON.parse(saved);
  let sample=frame(start),extra=host.promptPolicy?.().status||'',data=catalog(sample,extra);
  const fresh=()=>settings()===store&&host.chatId()===chat&&mappingKey(ctx())===key;
  const label=String(start.characters[start.characterId]?.name||'角色卡');
  dialog.innerHTML=`<header><b>${symbol('graph')} 变量桥接中心</b><button data-do="refresh">${symbol('refresh')} 重新读取</button>
    <button data-do="close" aria-label="关闭">${symbol('close')}</button></header>
    <div class="cb-id"><div><b>${esc(label)}</b><span id="cb-frame"></span></div>
      <label class="cb-switch"><input id="cb-enable" type="checkbox">启用本卡桥接</label></div>
    <nav><button data-tab="0">可用字段</button><button data-tab="1">映射与分工</button></nav>
    <main>
    <section class="cb-library"><h3>原卡数据 <small>只读</small></h3>
      <div id="cb-sources"></div><p id="cb-tip"></p>
      <details><summary>自定义状态栏标签或变量路径</summary>
        <label>状态栏标签名<input maxlength="40" id="cb-tag" placeholder="例如 player_panel，省略尖括号"></label>
        <button data-do="detect">识别标签</button>
        <label>手动指定来源<select id="cb-source">${Object.entries(sources).map(([k,v])=>option(k,v,'mvu')).join('')}</select></label>
        <label>字段路径<input id="cb-path" placeholder="/主角/体力/0"></label><small>从所选来源起算，列表从 0 开始。字段名含 / 时写成 ~1。可以预设尚未出现的字段。</small>
        <button data-do="manual">添加路径</button>
      </details>
      <input type="search" id="cb-search" placeholder="搜索字段、路径或状态栏" aria-label="搜索字段">
      <div id="cb-list"></div><button data-do="more">显示更多</button>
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
    <footer><span role="status"></span><button data-do="reset">撤回编辑</button><button class="cb-primary" data-do="save">检查并保存</button></footer>
    <div class="cb-layer" hidden><article><h3>确认本卡的分工</h3><div class="cb-check"></div>
      <div class="cb-two"><button data-do="back">返回</button><button class="cb-primary" data-do="confirm">确认保存</button></div></article></div>`;
  const el=<T extends HTMLElement=HTMLElement>(s:string)=>dialog.querySelector<T>(s)!;
  const input=(id:string)=>el<HTMLInputElement>('#cb-'+id);
  const button=(k:string)=>el<HTMLButtonElement>('[data-do="'+k+'"]');
  const status=(s:string,bad=false)=>{const t=el('[role=status]');t.textContent=s;t.classList.toggle('cb-alert',bad);};
  const pane=(n:string)=>{
    dialog.dataset.pane=n;
    for(const x of dialog.querySelectorAll<HTMLButtonElement>('nav button'))x.setAttribute('aria-pressed',String(x.dataset.tab===n));
  };
  let limit=50,proof='';
  function renderList(){
    const q=input('search').value.trim().toLowerCase();
    const ids=new Set(p.fields.map(fieldId));
    let n=0;
    el('#cb-list').innerHTML=data.rows.map(({field:f,preview,parent},i)=>{
      const path=pointer(f.path),chosen=ids.has(fieldId(f));
      if(q&&!(path+sourceName(f)).toLowerCase().includes(q)||++n>limit)return '';
      return `<button data-index="${i}" ${chosen?'disabled':''}><small>${esc(sourceName(f))} · ${parent?'仅显示概要':groups[groupFor(f.path)]}</small>
        <b>${esc(path)}</b><span>${esc(preview)}</span><em>${chosen?'已添加':'＋ 添加'}</em></button>`;
    }).join('')||'<p>没有匹配的字段。请切换回复后重新读取，或展开上方选项手动指定路径。</p>';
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
        <button data-remove="${i}">移除</button></div>
        <strong class="${text===undefined?'cb-alert':''}">${esc(text??'本条缺失或受保护')}</strong>
        <div class="cb-two"><label>显示名<input data-key="label" maxlength="40" value="${esc(f.label)}"></label>
          <label>归类<select data-key="group">${Object.entries(groups).map(([k,v])=>option(k,v,f.group)).join('')}</select></label></div>
        <label class="cb-switch"><input data-key="share" type="checkbox" ${f.share?'checked':''} ${!shareable&&!f.share?'disabled':''}>共享给正文与审核模型</label>
        ${!shareable?`<small>${locked?'共享资产前请先改为原卡维护。':'缺值、分组、列表及超过 400 字的内容不共享。可单独选子字段。'}</small>`:''}</article>`;
    }).join('')||'<div class="cb-empty">从「可用字段」添加原卡变量，再选择显示名和归类。保存时只记录路径与选项。</div>';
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
    for(const x of dialog.querySelectorAll<HTMLElement>('header,nav,main,footer,.cb-id'))x.inert=open;
    if(open)button('back').focus();
  }
  const signature=()=>sha256(JSON.stringify([p,readCard(ctx(),p)]));
  function check(confirm:boolean){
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
    const previous=store.cardBridges;
    store.cardBridges={...previous,[key]:structuredClone(p)};
    try{ctx().saveSettingsDebounced();}catch(e){store.cardBridges=previous;throw e;}
    saved=JSON.stringify(p);layer(false);refresh();status(p.enabled?'已应用本卡桥接 · 已请求酒馆保存设置。':'已关闭本卡桥接 · 已请求酒馆保存设置。');
  }
  dialog.oninput=e=>{
    const x=e.target as HTMLInputElement;
    if(x===input('clock')){
      p.clock=x.value.trim();
      el('#cb-time-note').textContent=mappedClock(ctx(),p)||'未识别到唯一日期和时刻，沿用世界织机。';
    }
    if(x===input('search')){limit=50;renderList();}
    if(x.dataset.key==='label')p.fields[Number(x.closest<HTMLElement>('[data-row]')!.dataset.row)].label=x.value;
  };
  dialog.onchange=e=>{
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
    const b=(e.target as HTMLElement).closest('button');
    if(!b)return;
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
      if(op==='more'){limit+=50;renderList();}
      if(op==='refresh'){read();status('已重新读取当前回复，未改动原卡。');}
      if(op==='detect'||op==='manual'){
        const tag=input('tag').value.trim().toLowerCase()||'status';
        const source=input('source').value as Field['source'];
        if((source==='panel'||op==='detect')&&!validTag(tag))throw Error('请填写有效的状态栏标签名。');
        if(op==='detect'){
          extra=tag;input('search').value='';read();
          status('识别到 '+data.rows.filter(r=>r.field.tag===tag).length+' 个字段。重复、残缺或脚本标签不会解析。');
        }else add({source,tag:source==='panel'?tag:'',path:pathOf(input('path').value.trim())});
      }
      if(op==='reset'){p=JSON.parse(saved);read();status('已恢复上次保存的方案。');}
      if(op==='back')layer(false);
      if(op==='save'||op==='confirm')check(op==='confirm');
    }catch(e){layer(false);status((e as Error).message,true);}
  };
  dialog.oncancel=e=>{if(!el('.cb-layer').hidden){e.preventDefault();layer(false);}};
  input('tag').value=extra;pane('0');scan();draw();dialog.showModal();
  status(p.enabled?'桥接已开启 · 设置按角色卡保存。':'桥接未开启 · 查看字段不会写入或请求模型。');
}
