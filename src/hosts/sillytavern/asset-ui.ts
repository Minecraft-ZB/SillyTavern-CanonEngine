import { amountText, assetActions, assetState, authority, visibleLedger, type AssetActor, type AssetOperation } from '../../core';
import type { Draft } from './workshop-data';
import type {AssetTask} from './workshop-assets';
import {ctx} from './st';
import {readAssetReference,type AssetReference} from './asset-reference';

const esc=(s:unknown)=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
type Action=keyof typeof assetActions;
const types:Record<string,string>={person:'人物',organization:'组织',place:'地点'};
const tabs=['物品','装备','账户','借贷','流水'];
const btn=(code:string,text:string,cls='')=>`<button type="button" class="${cls}" data-asset="${esc(code)}">${esc(text)}</button>`;
const option=(id:string,label:string,selected=false)=>`<option value="${esc(id)}" ${selected?'selected':''}>${esc(label)}</option>`;
const title=(a:AssetActor)=>a.name+' · '+(a.player?'玩家':(a.local?'本局':'原作')+(types[a.kind]||''));
export type AssetView={actor:string;tab:number;edit?:string};
export function renderAssets(root:HTMLElement,draft:Draft,view:AssetView,undo:boolean,
  stage:(o:AssetOperation)=>void,ask:(actor:AssetActor,task:AssetTask)=>void,back:()=>void){
  const actors=draft.actors,bridge=draft.bridge,player=actors.find(a=>a.player)?.id;
  const s=visibleLedger(assetState(draft.data),bridge,player,draft.identitySource);
  const names=new Map(actors.map(a=>[a.id,a.name]));
  const who=(id:string)=>names.get(id)||id;
  const byId=(id:string)=>s.items.find(x=>x.id===id);
  const acc=(id:string)=>s.accounts.find(a=>a.id===id)!;
  const accTitle=(id:string)=>{const a=acc(id);return who(a.owner)+' · '+a.name+' '+amountText(a.cents)+' '+a.currency;};
  const people=(filter:string,selected:string,choices=actors)=>{
    const q=filter.trim().toLowerCase();
    const matched=choices.filter(a=>[title(a),a.id].join(' ').toLowerCase().includes(q));
    const list=q||!matched.some(a=>a.local)?matched:matched.filter(a=>a.local||a.id===selected);
    return list.map(a=>option(a.id,title(a),a.id===selected)).join('');
  };
  const kinds=[['person','人物'],['organization','组织'],['place','地点']] as const;
  const directory=(filter:string,kind:string)=>{
    const q=filter.trim().toLowerCase();
    const entries=actors.filter(a=>!q||[title(a),a.id].join(' ').toLowerCase().includes(q));
    return kinds.map(([id,label])=>{
      const list=entries.filter(a=>(a.player?'person':a.kind)===id);
      if(!list.length||kind&&kind!==id)return '';
      return '<optgroup label="'+label+' · '+list.length+'">'+list.map(a=>option(a.id,title(a),a.id===view.actor)).join('')+'</optgroup>';
    }).join('');
  };
  const anchor=draft.entries.slice().reverse().find(x=>x.role!=='system')??draft.entries[0];
  const tabAction:Action[]=['register','equip','open','loan','register'];
  let act:Action=tabAction[view.tab]||'register', chosen='';
  const actor=()=>actors.find(a=>a.id===view.actor)||actors[0];
  if(!actors.length){root.textContent='本局没有可登记的人物、组织或地点。';return;}
  view.actor=actor().id;
  const rechecks=(draft.data.assetJournal||[]).flatMap((b,i)=>{
    const source=draft.entries.find(e=>e.messageId===b.anchor.messageId&&e.variantId===b.anchor.variantId);
    return source&&source.contentHash!==b.anchor.contentHash?[{id:b.id,batch:i+1,source}]:[];
  });
  const warnings=()=>s.issues.map(m=>'<div class="as-warn">'+esc(m)+'</div>').join('')+
    rechecks.map(({id,batch,source})=>'<details><summary>核对第 '+batch+' 批 · #'+source.index+' 当前原文</summary><article class="as-line">'+esc(source.text)+'</article>'+btn('recheck:'+id,'预演恢复第 '+batch+' 批')+'</details>').join('')+
    (s.inactive?'<div class="quiet">其他回复或已移除楼层的 '+s.inactive+' 批记录未计入。</div>':'');
  const rootEl=<T extends HTMLElement=HTMLElement>(q:string)=>root.querySelector<T>(q)!;
  const inv=()=>s.items.filter(x=>[x.owner,x.holder].includes(view.actor));
  const wallets=()=>s.accounts.filter(x=>x.owner===view.actor);
  const debts=()=>s.debts.filter(d=>d.remaining&&[acc(d.from).owner,acc(d.to).owner].includes(view.actor));
  const history=()=>s.history.filter(x=>x.people.includes(view.actor)).reverse();
  const picker=(name:string,label:string,list:string)=>`<label>${label}<select name="${name}" aria-label="${label}" required>${list||'<option value="">暂无可选项</option>'}</select></label>`;
  const input=(k:string,label:string,placeholder='',value='',optional=false,mode='text')=>`<label>${label}<input name="${k}" aria-label="${label}" inputmode="${mode}" autocomplete="off" maxlength="${k==='note'?300:100}" placeholder="${placeholder}" value="${esc(value)}" ${optional?'':'required'}></label>`;
  const record=(heading:string,body:string,action='',tag='')=>`<article class="as-line"><div class="row spread"><b>${esc(heading)}</b><span class="accent">${esc(tag)}</span></div><div class="as-sub">${esc(body)}</div>${action?'<div class="row">'+action+'</div>':''}</article>`;
  function rows(){
    const id=view.actor, list=inv(),equipped=list.filter(x=>x.holder===id&&x.slot);
    if(view.tab<2)return (view.tab?equipped:list).map(x=>{
      const borrowed=x.holder!==x.owner,own=id===x.owner;
      const actions=(ops:Action[])=>ops.map(k=>btn(k+':'+x.id,assetActions[k],'pill')).join('')+
        (ops.includes('change')?'':btn('change:'+x.id,'说明与状态','pill'));
      const place=[x.slot||x.location];
      for(let p=x.inside;p;){const box=byId(p)!;place.push(box.name,box.slot||box.location);p=box.inside;}
      const detail=[...place,x.condition,x.unique?'编号 '+x.unique:'',borrowed?(own?'借给 '+who(x.holder):'借自 '+who(x.owner)):'',x.known.length>1?'知情 · '+x.known.map(who).join('、'):''].filter(Boolean);
      return record(x.name+' × '+x.count,detail.join(' / '),x.slot?actions(['unequip']):x.kind==='property'?actions(['change','give','sell']):
        actions([...(x.count===1?['equip' as const]:[]),'move',...(borrowed?['return' as const]:['lend' as const,'give' as const,'consume' as const,'sell' as const])]),
        x.kind==='property'?'不动产':x.kind==='container'?'容器':x.slot?'已装备':borrowed?(own?'借出':'借入'):'物品');
    }).join('');
    if(view.tab===2)return wallets().map(a=>record(a.name,'可用余额',(['income','expense','buy','transfer','loan'] as Action[])
      .map(k=>btn(k+':'+a.id,assetActions[k],'pill')).join(''),amountText(a.cents)+' '+a.currency)).join('');
    if(view.tab===3)return debts().map(d=>{
      const a=acc(d.from),b=acc(d.to);
      return record((id===a.owner?'借给 '+who(b.owner):'欠 '+who(a.owner)),b.name+' → '+a.name,btn('repay:'+d.id,'还款','pill'),'待还 '+amountText(d.remaining)+' '+a.currency);
    }).join('');
    return history().map(h=>record(h.text,[h.people.map(who).join(' → '),h.note].filter(Boolean).join(' · '),'','#'+h.floor)).join('');
  }
  function selectActor(search:string,select:string,candidates:AssetActor[]){
    const el=rootEl<HTMLSelectElement>(select);
    rootEl<HTMLInputElement>(search).oninput=e=>{
      el.innerHTML=people((e.target as HTMLInputElement).value,el.value,candidates)||option('','未找到匹配对象');
    };
  }
  function form(){
    const blocked=(action:Action)=>!!bridge&&(!player||view.actor===player)&&(
      bridge.money&&['open','income','expense','transfer','loan','repay','buy','sell'].includes(action)||
      bridge.items&&!['open','income','expense','transfer','loan','repay'].includes(action));
    const available=(Object.keys(assetActions) as Action[]).filter(k=>!blocked(k));
    if(!available.length){
      const box=rootEl<HTMLFormElement>('form');
      box.onsubmit=e=>e.preventDefault();box.innerHTML='<p class="quiet">'+esc(authority(bridge))+'请在「更多 → 变量桥接」调整分工。</p>';return;
    }
    if(blocked(act)){act=available[0];chosen='';}
    const id=view.actor, isItem=['move','change','equip','unequip','lend','give','consume','return','sell'].includes(act);
    let fields='';
    if(isItem){
      const list=inv().filter(x=>act==='return'?x.owner!==x.holder:act==='unequip'?!!x.slot:act==='equip'?!x.slot&&x.count===1&&x.kind!=='property':
        ['lend','consume','give','sell'].includes(act)?x.owner===x.holder:true);
      fields+=picker('item','物品',list.map(x=>option(x.id,x.name+' × '+x.count+' · '+(x.slot||x.location||byId(x.inside)?.name||'')+' · '+who(x.holder),chosen===x.id)).join(''));
      if(act==='move'){
        fields+=picker('inside','放入容器',option('','指定地点 / 随身')+inv().filter(x=>x.kind==='container'&&x.id!==chosen).map(x=>option(x.id,x.name)).join(''));
        fields+=input('location','存放地点','','随身');
      }
      if(act==='equip')fields+=input('slot','装备部位','例如 手腕');
      if(act==='change')fields+=input('condition','物品说明与状态','记录用途、特征或当前状态',byId(chosen)?.condition||'');
      if(act==='lend'||act==='give'){
        const others=actors.filter(a=>a.id!==id);
        fields+=input('targetSearch','查找接收人','姓名、组织或地点','',true)+picker('target','接收人',option('','请选择接收人')+people('','',others));
      }
      if(['lend','give','consume','sell'].includes(act))fields+=input('count','本次数量','','1',false,'numeric');
      if(act==='sell')fields+=picker('account','卖家收款账户',wallets().map(a=>option(a.id,accTitle(a.id))).join(''))+
        picker('dest','买家付款账户',option('','请选择已登记的账户')+s.accounts.filter(a=>a.owner!==id).map(a=>option(a.id,accTitle(a.id))).join(''))+
        input('amount','成交总价','最多两位小数','',false,'decimal');
    }else if(act==='open'){
      fields+=input('name','账户名称','现金、储蓄等')+input('currency','币种','按本局实际币种填写');
    }else if(act==='repay'){
      fields+=picker('debt','借款记录',debts().map(d=>option(d.id,who(acc(d.to).owner)+' 还给 '+who(acc(d.from).owner)+' · '+amountText(d.remaining)+acc(d.from).currency,d.id===chosen)).join(''));
    }else if(act!=='register'){
      fields+=picker('account',act==='income'?'收款账户':'付款账户',wallets().map(a=>option(a.id,accTitle(a.id),chosen===a.id)).join(''));
      if(act==='transfer'||act==='loan')fields+=picker('dest','对方账户',option('','请选择已登记的账户')+s.accounts.filter(x=>x.id!==chosen).map(a=>option(a.id,accTitle(a.id))).join(''));
    }
    if(!isItem&&act!=='register')fields+=input('amount',act==='open'?'已知余额':act==='buy'?'本次总价':'本次金额','最多两位小数','',false,'decimal');
    if(act==='register'||act==='buy'){
      fields+=input('name','物品名称','填写本局实际物品')+
        `<div class="as-pair">${picker('kind','类型',option('item','普通物品')+option('container','容器')+option('property','不动产'))}${input('count','数量','','1',false,'numeric')}</div>`+
        input('location','存放地点','','随身')+
        `<details><summary>物品说明、唯一编号和其他知情者</summary>${input('condition','物品说明与状态','可选，可在速览中查看','',true)}${input('unique','唯一编号','特殊物品选填','',true)}${input('witness','搜索知情者','选择后加入下方名单','',true)}${picker('person','添加知情者',option('','物主默认知情')+people('','',actors.filter(a=>a.id!==id))).replace(' required','')}<div class="row" data-witnesses></div></details>`;
    }
    const groups:Action[][]=[['register','equip','unequip','move','change','give','lend','return','consume','sell'],['open','income','expense','buy','transfer','loan','repay']];
    rootEl('form').innerHTML=`<div class="title">登记与结算 <span class="quiet">${esc(who(id))}</span></div>`+
      picker('op','操作类型',groups.map((ops,i)=>'<optgroup label="'+(i?'资金':'物品')+'">'+ops.filter(k=>!blocked(k)).map(k=>option(k,assetActions[k],k===act)).join('')+'</optgroup>').join(''))+
      fields+input('note','依据或备注','选填，可标注剧情楼层','',true)+
      `<button class="go" type="submit">预演${assetActions[act]}</button><small>关联 ${anchor?'#'+anchor.index+' 当前回复':'本局'}，确认后才记账。</small>`;
    const query=<T extends HTMLInputElement|HTMLSelectElement=HTMLInputElement>(k:string)=>rootEl<T>('[name="'+k+'"]');
    query('op').onchange=()=>{act=query('op').value as Action;chosen='';form();};
    if(act==='change'){
      const pick=query<HTMLSelectElement>('item');
      const fill=()=>{query('condition').value=byId(pick.value)?.condition||'';};
      pick.onchange=fill;fill();
    }
    if(query('target'))selectActor('[name=targetSearch]','[name=target]',actors.filter(a=>a.id!==id));
    if(query('inside'))query('inside').onchange=()=>{
      const loc=query('location');loc.disabled=!!query('inside').value;loc.parentElement!.hidden=loc.disabled;
    };
    if(query('kind'))query('kind').onchange=()=>{
      const fixed=query('kind').value==='property';query('location').value=fixed?'':'随身';
      if(query('kind').value!=='item')query('count').value='1';
    };
    const known=new Set<string>();
    if(query('person')){
      const p=query<HTMLSelectElement>('person'),pool=actors.filter(a=>a.id!==id);
      const update=()=>{
        p.innerHTML=option('','请选择知情者')+people(query('witness').value,'',pool.filter(a=>!known.has(a.id)));
        const list=rootEl('[data-witnesses]');
        list.replaceChildren(...[...known].map(v=>{
          const b=document.createElement('button');b.type='button';b.textContent=who(v)+' ×';b.onclick=()=>{known.delete(v);update();};return b;
        }));
      };
      query('witness').oninput=update;p.onchange=()=>{if(p.value)known.add(p.value);query('witness').value='';update();};
    }
    rootEl<HTMLFormElement>('form').onsubmit=e=>{
      e.preventDefault();
      const data=new FormData(e.currentTarget as HTMLFormElement),o:AssetOperation={op:act};
      data.forEach((v,k)=>{if(!['targetSearch','witness','person'].includes(k)&&String(v).trim())o[k]=String(v).trim();});
      if(act==='register'||act==='open')o.owner=id;
      if(known.size)o.known=[...known];
      stage(o);
    };
  }
  function draw(){
    const rowsHtml=rows(),counts=[inv().length,inv().filter(x=>x.holder===view.actor&&x.slot).length,wallets().length,debts().length,history().length];
    const mine=!!player&&view.actor===player;
    let ref:AssetReference|undefined;
    if(mine)try{ref=readAssetReference(ctx(),draft.data);}catch{/* non-ST or offline preview */}
    const cards=ref?[ref.items,ref.equipment,ref.wallets,ref.debts,ref.history]:undefined;
    const owned=(i:number)=>!!bridge&&(!player||mine)&&(i<2?bridge.items:i<4?bridge.money:false);
    const cardRows=cards?.[view.tab];
    const count=(i:number)=>owned(i)?'原卡':counts[i]||cards?.[i]?.length||0;
    const empty=['尚未登记物品','没有已装备的物品','余额未知','没有未清借款','还没有本局流水'][view.tab];
    const desc=['先登记物品，或让 AI 核对本轮已经发生的变化。','单件物品取回随身后即可装备，每个部位放一件。','登记确切余额后才能结算。现金与存款可分开管理。','借款双方需先登记同币种账户。','确认后会按楼层记录每项操作。'][view.tab];
    const established=counts.some(n=>n>0);
    const init=btn('ask:init','初始化资产');
    rootEl('.as-tools').innerHTML='<b>AI 整理</b>'+(established?'':init)+btn('ask:turn','整理本轮变化')+btn('ask:audit','全面核对资产')+
      (established?init:'')+(undo?btn('undo','撤销上一批'):'');
    rootEl('[data-as-body]').innerHTML=`<div class="as-lead"><div><div class="quiet">${actor().player?'玩家':types[actor().kind]||'本局'}</div><strong>${esc(who(view.actor))}</strong></div><div class="row">${btn('register','＋ 登记物品')+btn('open','＋ 登记账户')}</div></div>
      <nav aria-label="资产分类">${tabs.map((k,i)=>btn('tab:'+i,k+' '+count(i),i===view.tab?'as-active':'')).join('')}</nav>
      <div class="as-scroll">${warnings()}${rowsHtml||`<div class="as-empty"><b>${empty}</b><p>${desc}</p>${btn('ask:init','从当前状态建档')}</div>`}</div>`;
    if(ref&&cardRows&&!owned(view.tab)){
      const box=rootEl('.as-scroll');
      const label='原卡 · 第 '+ref.floor+' 层 · 回复 '+(ref.swipe+1)+' · 只读';
      const guidance='只在本机展示，不发送给模型，也不计入插件账本。切换回复后请刷新资料。'+(ref.limited?'原卡列表过长，每组最多显示 120 条。':'');
      const hint='<div class="as-source"><b>'+label+'</b><div class="as-sub">'+guidance+'</div></div>';
      const reference=cardRows.map(x=>record(x.name,x.detail,'',x.tag)).join('');
      if(!rowsHtml){
        const missing=['没有读到原卡物品','没有读到原卡装备','没有读到原卡余额','没有读到未结借贷','没有读到公开流水'][view.tab];
        box.innerHTML=warnings()+hint+(reference||'<div class="as-empty"><b>'+missing+'</b><p>本局账本也没有相关记录。原卡可能使用其他字段，可在「更多 → 变量桥接」核对。</p></div>');
      }else if(reference){
        box.insertAdjacentHTML('afterbegin','<details class="as-compare"><summary>对照原卡 '+cardRows.length+' 条 · 分开查看，不相加</summary>'+hint+reference+'</details><b>插件账本 · '+counts[view.tab]+' 条</b>');
      }
    }
    if(bridge&&(!player||view.actor===player)&&authority(bridge)){
      const guard=bridge.items&&view.tab<2||bridge.money&&[2,3].includes(view.tab);
      const hint='<p class="quiet">'+esc(authority(bridge))+'切换回复后请刷新本面板。</p>';
      const box=rootEl('.as-scroll');
      if(guard)box.innerHTML=hint+bridge.rows.filter(x=>x.group===(view.tab<2?'items':'money')).map(x=>record(x.label,x.value??'本条缺失','','原卡 · 只读')).join('');
      else box.insertAdjacentHTML('afterbegin',hint);
      for(const b of root.querySelectorAll<HTMLButtonElement>('[data-asset]')){
        const op=b.dataset.asset!.split(':')[0];
        if(bridge.items&&(op==='register'||op==='buy'||op==='sell')||bridge.money&&['open','buy','sell'].includes(op)||bridge.items&&bridge.money&&op==='ask')b.disabled=true;
      }
    }
    form();
  }
  root.innerHTML=`<div class="as-layout">
    <aside><div class="title">人物与组织</div>
    <div class="as-kinds" role="group" aria-label="按类型选择资产主体">${[['','全部'],...kinds].map(([id,label])=>{
      const size=id?actors.filter(a=>(a.player?'person':a.kind)===id).length:actors.length;
      return '<button type="button" data-kind="'+id+'" aria-pressed="'+(!id)+'" '+(size?'':'disabled')+'>'+label+' '+size+'</button>';
    }).join('')}</div>
    <input type="search" aria-label="查找资产主体" placeholder="搜索人物、组织、地点"><select aria-label="资产主体">${directory('','')}</select>
    <div class="as-tools"></div>
    <p class="quiet">物品按所有人和持有人分别记录。切换回复会同步切换本层记录。AI 只拟提案，发送前可检查资料。</p></aside>
    <section data-as-body></section><form></form></div>`;
  const filter=rootEl<HTMLInputElement>('aside input'),owners=rootEl<HTMLSelectElement>('aside select');
  let kind='';
  function selectOwner(v:string){
    for(const target of ['section','form','.as-tools'])rootEl(target).hidden=!v;
    if(!v)return;
    view.actor=v;chosen='';act=tabAction[view.tab];draw();
  }
  function searchOwners(){
    owners.innerHTML=directory(filter.value,kind)||option('','没有找到，请换个名字');
    selectOwner(owners.value);
  }
  filter.oninput=searchOwners;
  owners.onchange=()=>selectOwner(owners.value);
  for(const b of root.querySelectorAll<HTMLButtonElement>('.as-kinds button'))b.onclick=()=>{
    kind=b.dataset.kind||'';filter.value='';
    for(const item of root.querySelectorAll('.as-kinds button'))item.setAttribute('aria-pressed',String(item===b));
    searchOwners();
  };
  root.onclick=e=>{
    const code=(e.target as Element).closest<HTMLElement>('[data-asset]')?.dataset.asset;
    if(!code)return;
    const [key,val]=code.split(':');
    if(key==='ask')return ask(actor(),val as AssetTask);
    if(key==='recheck')return stage({op:'recheck',id:val});
    if(key==='undo')return back();
    if(key==='tab'){
      view.tab=Number(val);act=tabAction[view.tab];chosen='';draw();
      // Narrow layout shares the scroller with the picker and transaction form.
      const port=root.closest<HTMLElement>('.as-root'), lead=rootEl('.as-lead');
      if(port)port.scrollTop-=Math.max(0,port.getBoundingClientRect().top-lead.getBoundingClientRect().bottom);
      rootEl('nav .as-active').focus({preventScroll:true});
      return;
    }
    act=key as Action;chosen=val||'';form();
    const target=rootEl('form');
    target.scrollTop=0;
    target.scrollIntoView({block:'start'});
  };
  const edit=view.edit;
  view.edit=undefined;
  if(edit&&inv().some(x=>x.id===edit)){act='change';chosen=edit;}
  draw();
  if(chosen)rootEl('form').scrollIntoView({block:'start'});
}
