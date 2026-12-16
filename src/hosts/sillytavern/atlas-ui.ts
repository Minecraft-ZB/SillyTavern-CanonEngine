import {newId,sha256,type CanonEngine} from '../../core';
import type {StHost} from './st';
import {symbol} from './symbol';
import {monitorCenter,post} from './checkpoint';
import {clean} from './monitor-model';
import {modelChoices,openAI} from './workshop-model';
import {names,loadWorld,encodeWorld,type Draft} from './world-draft';
import {account,localRecord,timeIndex} from './world-files';
import {booksForCard,cardKey,scanBooks,lanes,type Scan,type Unit,type Lane} from './atlas-source';
import {plan,execute,crossIndex,peers,kinds,item,problems,type Cache,type Item,type Batch} from './atlas-pipeline';
import {atlasDraft} from './atlas-pack';

const esc=(v:unknown)=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const opt=(id:string,title:string,active='')=>`<option value="${esc(id)}"${id===active?' selected':''}>${esc(title)}</option>`;
const choices=(active='')=>Object.entries(kinds).map(([k,v])=>opt(k,v,active)).join('');
const selectModel=(label:string,key:string,optional=false)=>`<label>${label}<select id="at-${key}">
${optional?opt('','使用提取模型'):''}${modelChoices().map(m=>opt(m.id,m.label)).join('')}</select></label>`;
const fields=(r:Item,i:number)=>{
  const control=(key:keyof Item,label:string,area=false)=>{
    const val=r[key];
    const v=esc(Array.isArray(val)?val.join('、'):val);
    return `<label>${label}${area?`<textarea data-key="${key}" rows="3">${v}</textarea>`:`<input data-key="${key}" value="${v}">`}</label>`;
  };
  return `<div class="at-entry" data-index="${i}">
  <div class="ws-row"><strong>资料 ${i+1}</strong><label class="at-tick"><input type="checkbox" data-key="exclude" ${r.exclude?'checked':''}>排除这项</label></div>
  <label>分类<select data-key="kind">${choices(r.kind)}</select></label>
  ${control('name','名称或标题')}${control('text','具体内容',true)}${control('quote','逐字引文 · 最多 120 字',true)}
  ${control('people','人物 · 关系填双方，秘密只填知情人')}
  ${control('keys','触发词 · 顿号分隔')}${control('condition','触发条件 · 历史填此项将转为条件事件')}
  <details ${r.kind==='history'?'open':''}><summary>历史事件的结果、地点和时间</summary>
  ${control('result','实际结果')}${control('place','地点')}<div class="ws-pair">${control('day','相对日')}${control('time','时间 HH:MM')}</div>
  <small>缺失的时间在生成草稿时补全，只在工作台内标记来源。</small></details></div>`;
};

export async function openAtlas(host:StHost,engine:CanonEngine,receive:(d:Draft)=>void){
  if(document.getElementById('ce-atlas'))return;
  const owner=account(),chat=host.chatId(),set=await booksForCard();
  const key='atlas-v1:'+owner+':'+set.card;
  const cache=await localRecord<Cache>(owner,key,'read')||{};
  if(owner!==account()||chat!==host.chatId()||set.card!==cardKey())return;
  const dialog=document.createElement('dialog');
  dialog.id='ce-atlas';dialog.setAttribute('aria-label','世界解析中心');
  dialog.innerHTML=`<header><b>${symbol('graph')} 世界解析中心</b>
  <button data-do="read">载入资料库</button><button data-do="save">保存到数据库</button>
  <button data-do="draft" class="ws-primary">生成世界线草稿</button>
  <button data-do="close" aria-label="关闭">${symbol('close')}</button></header>
  <nav>${['来源与模型','解析结果','核对原文'].map((s,i)=>`<button data-pane="${i}">${s}</button>`).join('')}</nav>
  <main><section class="ws-input">
  <h3>${esc(set.title)}</h3>
  <small>只在本机扫描。额外勾选的来源也会进入本次解析。</small>
  ${set.books.map((b,i)=>`<label class="at-tick"><input type="checkbox" data-book="${i}" ${b.selected?'checked':''}><span>${esc(b.name)}<small>${esc(b.role)}</small></span></label>`).join('')||'<p>没有找到可读取的世界书。请先在角色卡绑定世界书，或从资料库载入。</p>'}
  <button data-do="scan">重新扫描所选来源</button><div id="at-stats" class="ws-audit"></div>
  <h3>并行解析</h3>
  ${selectModel('提取模型','model')}
  <details><summary>按专项指定模型</summary>${lanes.map((l,i)=>selectModel(l,'lane'+i,true)).join('')}</details>
  ${selectModel('独立终审模型','review')}
  <div class="ws-pair"><label>并发路数<select id="at-parallel">${[1,2,3,4,5,6].map(n=>opt(String(n),String(n),'3')).join('')}</select></label>
  <label>本轮最多<select id="at-limit">${[1,4,12,32,64].map(n=>opt(String(n),n+' 组','12')).join('')}</select></label></div>
  <button class="ws-primary" data-do="run">解析并终审</button>
  <small>结果与引文自动保存在本机当前账户。切换模型只影响后续请求。可以逐段重做。</small>
  <button data-do="clear">清除此卡解析缓存</button></section>
  <section class="ws-timeline">
  <div class="ws-row"><h3>解析结果</h3><button data-do="bulk">确认无疑点片段</button></div>
  <div class="ws-row"><input id="at-find" aria-label="搜索资料" placeholder="搜索人物、条目或原文"><select id="at-filter" aria-label="筛选资料">
  <option value="">全部片段</option><option value="issue">需要核对</option><option value="todo">尚未确认</option><option value="done">已确认</option>${choices()}</select></div>
  <small id="at-result"></small><div id="at-list"></div>
  <div class="ws-row at-pages"><button data-do="prev">上一页</button><small id="at-page"></small><button data-do="next">下一页</button></div>
  </section><section class="ws-edit"></section></main>
  <footer><progress max="1" value="0" hidden></progress><span role="status"></span><button data-do="stop" hidden>停止</button></footer>
  <div class="ws-layer" hidden><article><h3></h3><div class="ws-message"></div><div class="ws-options"><button data-do="back">返回</button><button class="ws-primary" data-do="yes"></button></div></article></div>`;
  const find=<T extends HTMLElement=HTMLElement>(sel:string)=>dialog.querySelector<T>(sel)!;
  const value=(name:string)=>find<HTMLInputElement>('#at-'+name).value;
  const btn=(name:string)=>find<HTMLButtonElement>('[data-do="'+name+'"]');
  const layer=find('.ws-layer'),editor=find('.ws-edit'),list=find('#at-list'),bar=find<HTMLProgressElement>('progress');
  let scan:Scan|undefined,units:Unit[]=[],index=crossIndex([],cache),page=0,selected:Unit|undefined;
  let ac:AbortController|undefined,dirty=false,action:(()=>unknown)|undefined;
  const errors=new Map<string,string>();
  const live=()=>dialog.isConnected&&dialog.open&&account()===owner&&host.chatId()===chat&&cardKey()===set.card;
  const status=(s:string,bad=false)=>{const msg=find('footer span');msg.textContent=s;msg.classList.toggle('ws-error',bad);};
  const persist=()=>localRecord(owner,key,'write',cache);
  function lock(){
    for(const el of dialog.querySelectorAll<HTMLElement>('header,nav,main'))el.inert=!!ac||!layer.hidden;
    btn('stop').hidden=!ac;layer.inert=!!ac;
  }
  function pane(n:number){
    dialog.dataset.pane=String(n);
    dialog.querySelectorAll('nav button').forEach((el,i)=>el.setAttribute('aria-pressed',String(i===n)));
    if(n===0)find('.ws-input').scrollTop=0;
  }
  function ask(title:string,message:string,label:string,fn:()=>unknown){
    action=fn;layer.hidden=false;find('article h3').textContent=title;find('.ws-message').textContent=message;
    btn('yes').textContent=label;lock();btn('back').focus();
  }
  function dismiss(){layer.hidden=true;action=undefined;lock();}
  function guard(fn:()=>unknown){
    if(!dirty)return fn();
    ask('核对内容尚未保存','请返回点击「保存并确认本段」，或放弃未保存的编辑。','放弃编辑',()=>{dirty=false;drawEditor();return fn();});
  }
  async function run(fn:()=>unknown){
    if(ac||!live())return;
    try{
      ac=new AbortController();lock();await fn();
    }catch(e){
      status(ac?.signal.aborted?'已停止 · 已完成的进度保留，可继续解析。':clean((e as Error)?.message||'操作失败'),true);
    }finally{ac=undefined;bar.hidden=true;lock();}
  }
  function check(){
    ac!.signal.throwIfAborted();
    if(!live())throw Error('请重新打开当前角色的解析中心。');
  }
  const issues=(u:Unit)=>{
    const b=cache[u.hash];
    if(!b)return [];
    return [...b.issues,...(b.skip?[b.skip]:[]),...b.items.filter(r=>!r.exclude).flatMap(r=>problems(r,u)),
      ...peers(u,b,index).map(x=>'同名或同一组关系，请核对 · '+x)];
  };
  const flagged=(u:Unit)=>!!errors.get(u.hash)||!!cache[u.hash]?.reviewed&&!cache[u.hash].approved&&!!issues(u).length;
  function drawList(){
    const q=value('find').trim().toLowerCase(),filter=value('filter');
    const shown=units.filter(u=>{
      const b=cache[u.hash];
      return (!filter||(filter==='issue'?flagged(u):filter==='todo'?!b?.approved:filter==='done'?b?.approved:b?.items.some(r=>r.kind===filter)))&&
      (!q||[u.refs[0].title,u.body,...(b?.items||[]).map(r=>r.name+r.text)].join(' ').toLowerCase().includes(q));
    });
    const pages=Math.max(1,Math.ceil(shown.length/50));page=Math.max(0,Math.min(pages-1,page));
    find('#at-page').textContent=(page+1)+' / '+pages+' 页 · '+shown.length+' 段';
    btn('prev').disabled=!page;btn('next').disabled=page+1>=pages;
    list.innerHTML=shown.slice(page*50,page*50+50).map(u=>{
      const b=cache[u.hash],ref=u.refs[0],bad=flagged(u);
      const state=b?.omitted?'已排除':errors.has(u.hash)?'失败':b?.approved?'已确认':bad?'需要核对':b?.reviewed?'待确认':b?'待终审':'待提取';
      return `<button data-unit="${u.hash}" aria-pressed="${selected===u}"><small>${esc(u.lane)} · #${esc(ref.uid)} / ${ref.part}<em class="${bad?'ws-error':''}">${state}</em></small>
      <strong>${esc(ref.title||ref.book)}</strong><span>${esc(b?.items.map(r=>(r.exclude?'已排除 · ':'')+kinds[r.kind]+' '+r.name).join(' / ')||b?.skip||u.body.slice(0,90))}</span></button>`;
    }).join('')||'<div class="ws-empty"><strong>没有匹配的片段</strong><p>请检查来源和筛选条件。</p></div>';
  }
  function drawEditor(){
    dirty=false;editor.scrollTop=0;
    if(!selected){editor.innerHTML='<h3>核对原文</h3><p>选择一个片段，检查提取依据和终审意见。资料确认后才可保存或生成草稿。</p>';return;}
    const u=selected,b=cache[u.hash];
    editor.innerHTML=`<h3>核对原文</h3>
    <small>${u.refs.map(x=>esc(x.book+' · #'+x.uid+' · '+x.title+' · 第 '+x.part+' 段')).join('<br>')}</small>
    <div class="at-source">${esc(u.body)}</div>
    ${errors.has(u.hash)?`<div class="ws-error">${esc(errors.get(u.hash))}</div>`:''}
    ${b?`<small>提取 · ${esc(b.model)}<br>终审 · ${esc(b.reviewer||'未完成')}</small>
    ${b.omitted?'<p>已排除此段，不会写入资料。</p>':b.reviewed?`<div class="ws-audit">${issues(u).map(esc).join('<br>')||'引文与格式通过检查，终审未报告疑点。'}</div>
    <div id="at-items">${b.items.map(fields).join('')}</div>
    <button data-do="add">＋ 手动补充资料</button>
    <button class="ws-primary" data-do="approve">保存并确认本段</button>`:'<p>请继续解析，补做终审。</p>'}
    <button data-do="retry">清除此段结果，重新排队</button>`:'<p>请先在来源栏确认模型，再开始解析。</p>'}
    ${!b?.reviewed&&!scan?.errors.length?'<button data-do="single">仅处理此段</button><button data-do="omit">本段不纳入资料</button>':''}`;
  }

  function draw(){
    index=crossIndex(units,cache);
    const blocks=units.map(u=>cache[u.hash]),pending=plan(units,cache),ok=blocks.filter(b=>b?.approved).length;
    const ready=!!units.length&&!scan?.errors.length;
    btn('run').disabled=!ready||!pending.length;
    btn('bulk').disabled=!blocks.some(b=>b?.reviewed&&!b.approved);
    btn('draft').disabled=btn('save').disabled=!ready||ok!==units.length||!blocks.some(b=>b?.items.some(r=>!r.exclude));
    find('#at-stats').textContent=scan?[
      scan.total+' 条 · 停用 '+scan.disabled+' · 跳过 '+scan.skipped+' · 去重 '+scan.duplicates+' 段',
      units.length+' 段 · 待处理 '+pending.length+' 组 · 本次范围外缓存 '+(Object.keys(cache).length-blocks.filter(Boolean).length)+' 段',
      scan.errors.length?'未读到 '+scan.errors.join('、')+'。请重试或取消勾选后再扫描。':''
    ].filter(Boolean).join('\n'):'请勾选来源后重新扫描。';
    find('#at-result').textContent='终审 '+blocks.filter(b=>b?.reviewed&&!b.omitted).length+' / '+units.length+' · 排除 '+blocks.filter(b=>b?.omitted).length+' 段 · 疑点或失败 '+units.filter(flagged).length+' · 已确认 '+ok+' · 保留 '+blocks.reduce((n,b)=>n+(b?.items.filter(r=>!r.exclude).length||0),0)+' 项';
    drawList();drawEditor();
  }
  function reset(){
    scan=undefined;selected=undefined;units=[];errors.clear();page=0;
    find<HTMLInputElement>('#at-find').value=find<HTMLSelectElement>('#at-filter').value='';
    draw();
  }
  async function rescan(){
    reset();status('正在本机扫描所选世界书…');
    scan=await scanBooks(set,ac!.signal);check();units=scan.units;selected=units[0];
    draw();status(scan.errors.length?'有来源读取失败，详见来源栏。':'本机扫描完成 · 未请求模型或写入数据库。',!!scan.errors.length);
  }
  const route=(lane:Lane)=>value('lane'+lanes.indexOf(lane))||value('model');
  const label=(model:string)=>modelChoices().find(o=>o.id===model)?.label||'';
  function prepare(one?:Unit){
    const batches=plan(one?[one]:units,cache).slice(0,Number(value('limit')));
    if(!batches.length||scan?.errors.length)return;
    const fresh=batches.filter(b=>!b.reviewOnly),review=value('review');
    const routes=new Map(fresh.map(b=>[b.lane,route(b.lane)]));
    const models=new Map([...routes.values(),review].map(m=>[m,label(m)]));
    if([...models.values()].includes(''))throw Error('请重新选择有效连接。');
    const count=batches.reduce((n,b)=>n+b.units.length,0),chars=batches.flatMap(b=>b.units).reduce((n,u)=>n+u.body.length,0);
    ask('确认发送给所选模型',[
      count+' 段原文，共 '+chars+' 字符。提取 '+fresh.length+' 组，独立终审 '+batches.length+' 组。最多 '+(fresh.length+batches.length)+' 次请求，按各连接用量计费。',
      ...[...routes].map(([l,m])=>l+' · '+models.get(m)),'终审 · '+models.get(review),
      '提取模型会收到对应片段、标题和关键词。终审还会收到候选资料和所选来源中的同名摘要。结果与引文缓存在本机，未确认的内容不会存入数据库。'
    ].join('\n'),'开始解析',()=>analyze(batches,models));
  }
  async function analyze(batches:Batch[],models:Map<string,string>){
    const center=monitorCenter(host),camp=host.getCampaign(),signal=ac!.signal;
    if(engine.isBusy()||engine.status.phase==='reconciling'||center?.current&&!center.current.entry.ended)throw Error('请等待当前任务结束。');
    const rec=center?.begin({id:newId('atlas'),op:'studio',started:Date.now(),messages:camp?.manifest.length??0,revision:camp?.revision??0,pack:camp?.packVersion??''});
    const revision=camp?.revision??0;
    const senders=new Map<string,ReturnType<typeof openAI>>();
    let done=0,first='';
    const reviewer=value('review');
    const total=batches.reduce((n,b)=>n+(b.reviewOnly?1:2),0);
    bar.hidden=false;bar.max=total;bar.value=0;status('准备模型连接…');
    let saving=Promise.resolve();
    try{
      const failed=await execute({batches,cache,all:units,parallel:Number(value('parallel')),signal,
        model:l=>models.get(route(l))!,reviewer:models.get(reviewer)!,
        send:async(stage,lane,messages)=>{
          check();
          const m=stage==='atlas_extract'?route(lane):reviewer;
          if(models.get(m)!==label(m))throw Error('模型已切换，请重新确认。');
          if(!senders.has(m))senders.set(m,openAI(signal,rec,{model:m,mode:'json'}));
          const send=await senders.get(m)!;
          check();
          const raw=await send(stage,messages,stage==='atlas_extract'?6144:3072);
          check();return raw;
        },
        progress:async(b,phase,error)=>{
          check();
          const stage=(phase==='extract'?'专项提取':'独立终审')+' · '+b.lane+' · 第 '+(batches.indexOf(b)+1)+' 组';
          if(error&&!first)first=stage+' · '+error;
          for(const u of b.units)if(error)errors.set(u.hash,clean(error));else errors.delete(u.hash);
          rec?.add('atlas_check',error?'failed':'ok',stage+(error?' · '+clean(error):''));
          done+=error&&phase==='extract'?2:1;bar.value=done;
          status(stage+' · 已处理 '+done+' / '+total+' 步（含跳过）');
          if(!error){
            saving=saving.then(async()=>{await persist();});await saving;
          }
        }
      });
      rec?.finish({outcome:failed?'failed':'committed',where:failed?'atlas_check':undefined,reason:first||undefined,notes:['世界书解析 · 未改动聊天'],revision});
      status(failed?'失败 '+failed+' 组 · '+clean(first)+'。可重新解析待处理组。':'本轮终审完成 · 请查看解析结果并确认。',!!failed);
    }catch(e){
      rec?.finish({outcome:signal.aborted?'cancelled':'failed',where:'atlas_check',reason:clean((e as Error).message),notes:[],revision});throw e;
    }finally{
      if(live()){
        selected=units.find(u=>flagged(u))||units.find(u=>!cache[u.hash]?.approved)||units[0];
        page=0;draw();pane(1);
      }
    }
  }
  async function approve(){
    if(!selected)return;
    const u=selected,b=cache[u.hash];
    if(!b?.reviewed||b.omitted)return;
    const rows=[...editor.querySelectorAll<HTMLElement>('.at-entry')].map(el=>{
      const raw:Record<string,unknown>={};
      for(const f of el.querySelectorAll<HTMLInputElement>('[data-key]')){
        const k=f.dataset.key!;
        raw[k]=k==='day'?f.value.trim()?Number(f.value):null:k==='keys'||k==='people'?names(f.value):f.value;
      }
      if(el.querySelector<HTMLInputElement>('[data-key=exclude]')!.checked)return {...b.items[Number(el.dataset.index)]||item({kind:'person'}),exclude:true};
      const r=item(raw),issues=problems(r,u);
      if(issues.length)throw Error((r.name||'本项')+' · '+issues.join('，'));
      return r;
    });
    const before=b.items;
    const wasApproved=b.approved;
    b.items=rows;b.approved=true;
    try{await persist();}catch(e){b.items=before;b.approved=wasApproved;throw e;}
    draw();status('已在本机确认 · 保留 '+rows.filter(r=>!r.exclude).length+' 项。');pane(1);
  }
  function bulk(){
    const cleanUnits=units.filter(u=>cache[u.hash]?.reviewed&&!cache[u.hash].approved&&!flagged(u));
    if(!cleanUnits.length)throw Error('剩余片段有疑点或尚未终审，请逐段核对。');
    ask('批量确认 '+cleanUnits.length+' 段','将确认所选来源中已通过引文检查和终审、没有同名疑点的片段，包含其他分页和筛选之外的结果。AI 仍可能出错，可返回逐段检查。','确认这些片段',async()=>{
      for(const u of cleanUnits)cache[u.hash].approved=true;
      try{await persist();}catch(e){for(const u of cleanUnits)cache[u.hash].approved=false;throw e;}
      draw();status('已在本机确认 '+cleanUnits.length+' 段。');
    });
  }
  function close(){dialog.close();dialog.remove();}
  async function database(body:{action:'read'|'save';text?:string}){
    check();status('正在连接本机资料库…');
    try{
      const result=await post('plugins/canon-memory/atlas',ac!.signal,{...body,card:set.card});
      check();return result;
    }catch(e){throw Error('资料库请求失败 · '+(e as Error).message+'。请检查本机服务端版本和账户授权，仍可直接生成草稿。');}
  }
  function compile(save:boolean){
    if(!units.length||scan?.errors.length)return;
    const d=atlasDraft(set.title,units,cache),w=d.world,text=encodeWorld(d);
    ask(save?'保存此卡资料到 PostgreSQL':'送入世界线工作台',[
      (w.entities.length-1)+' 个实体，'+w.relations?.length+' 组关系，'+w.events.length+' 个历史事件，'+w.sandbox?.hints.length+' 条条件与设定。',
      save?'只保存已确认的独立资料包和来源位置。不会上传整本世界书、引文、审查意见或时间推定标记。':'将创建独立草稿。请在工作台核对推定时间，检查与导出后再按需启用。',
      '不会替换当前聊天、改写角色卡或原世界书。'
    ].join('\n'),save?'确认保存':'生成草稿',async()=>{
      if(!save){close();receive(d);return;}
      if(new Blob([text]).size>8388608)throw Error('资料包超过 8 MiB，请缩小来源后再保存。');
      const res=await database({action:'save',text});
      if(res.digest!==sha256(JSON.stringify(text)))throw Error('数据库返回的校验值不一致，请重新载入核对。');
      try{await timeIndex(owner,text,d.checks);}catch{status('资料已入库，本机未能保存时间来源标记。',true);return;}
      status('资料已保存 · 可在本角色卡点击「载入资料库」。');
    });
  }
  const actions:Record<string,()=>unknown>={
    close,scan:rescan,run:prepare,single:()=>prepare(selected),bulk,approve,draft:()=>compile(false),save:()=>compile(true),
    omit:()=>ask('排除当前片段','本段不会参加后续提取或终审，也不会写入资料包。可清除此段结果重新排队。','排除此段',async()=>{
      const hash=selected!.hash;
      cache[hash]={items:[],skip:'已由你手动排除',reviewed:true,approved:true,issues:[],model:'跳过',reviewer:'跳过',omitted:true};
      errors.delete(hash);await persist();draw();status('本段已排除。');
    }),
    prev:()=>{page--;drawList();list.scrollTop=0;},next:()=>{page++;drawList();list.scrollTop=0;},
    add:()=>{
      const box=find('#at-items');
      box.insertAdjacentHTML('beforeend',fields(item({kind:'person'}),box.childElementCount));dirty=true;
      box.lastElementChild?.scrollIntoView({block:'start'});
    },
    retry:()=>ask('重新排队','本段的本机结果和人工修订会被清除，下次解析将重新提取。','清除此段',async()=>{
      delete cache[selected!.hash];errors.delete(selected!.hash);await persist();draw();status('本段已重新排队。');
    }),
    clear:()=>ask('清除本卡的本机缓存','将删除这张卡在本账户的全部解析结果和人工修订。不会删除数据库、世界书、工作台草稿和聊天。','清除本机缓存',async()=>{
      await localRecord(owner,key,'delete');for(const k of Object.keys(cache))delete cache[k];errors.clear();draw();status('本机解析缓存已清除。');
    }),
    read:async()=>{
      const {text}=await database({action:'read'});
      if(!text)throw Error('当前账户在这张卡下没有已保存的资料。');
      const d=loadWorld(text);
      if(!d.world.sandbox)throw Error('资料库返回的内容不属于沙盒世界。');
      d.checks=await timeIndex(owner,text);check();
      ask('载入最新资料',d.world.title+' · '+d.world.events.length+' 个历史事件。以独立草稿打开，不替换本局。'+(d.checks?'':'本机无对应的时间来源标记。'),'载入草稿',()=>{close();receive(d);});
    }
  };
  dialog.oninput=e=>{
    const el=e.target as HTMLElement;
    if(editor.contains(el))dirty=true;
    if(el.id==='at-find'||el.id==='at-filter'){page=0;drawList();list.scrollTop=0;}
  };
  dialog.onchange=e=>{
    const el=e.target as HTMLInputElement;
    if(!el.hasAttribute('data-book'))return;
    const b=set.books[Number(el.dataset.book)],checked=el.checked;el.checked=b.selected;
    void run(()=>guard(()=>{b.selected=el.checked=checked;reset();status('来源已变化，请重新扫描。');}));
  };
  dialog.onclick=e=>{
    const el=(e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if(!el)return;
    const {do:op,pane:n,unit}=el.dataset;
    if(op==='stop'){ac?.abort();return;}
    if(op==='back'){dismiss();return;}
    if(op==='yes'){const fn=action;dismiss();if(fn)void run(fn);return;}
    if(n!==undefined){pane(+n);return;}
    if(unit){void run(()=>guard(()=>{selected=units.find(u=>u.hash===unit);drawList();drawEditor();pane(2);}));return;}
    if(op&&actions[op])void run(()=>['approve','add','next','prev'].includes(op)?actions[op]():guard(actions[op]));
  };
  dialog.oncancel=e=>{e.preventDefault();if(ac)ac.abort();else if(!layer.hidden)dismiss();else void run(()=>guard(close));};
  dialog.onclose=()=>ac?.abort();
  document.body.append(dialog);dialog.showModal();pane(0);await run(rescan);
}
