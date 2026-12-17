import {parameters,readCount,restoreChannels,type ChannelPrefs} from './atlas-controls';
import {lanes} from './atlas-source';
import {clean} from './monitor-model';
import {modelId,panelStore,selectModelId,type PanelValues} from './panel-preferences';

export const preferencePanel=`<div class="at-group at-prefs">
  <label>解析设置用在哪里<select id="at-pref-scope" data-hint="正常选本卡。想给新卡设一套共同参数，选全局默认。只想试一下就选仅本轮。">
    <option value="card">本卡设置 · 自动保存</option>
    <option value="global">全局默认 · 自动保存</option>
    <option value="once">仅本轮 · 不保存</option>
  </select></label>
  <small id="at-pref-note" role="status"></small>
  <details><summary>导入、导出与恢复设置</summary>
  <small>本机按酒馆账户保存，跨设备状态见同步栏。来源和时间范围按原有规则处理。导出含模型连接编号和前置提示词，请检查后再分享。不会导出连接凭据、聊天、原书、时间范围或解析缓存。</small>
  <label class="at-file">导入设置（先预览）<input id="at-pref-file" type="file" accept=".json,application/json" data-hint="选本插件导出的 JSON 文件，核对后再应用。"></label>
  <div class="ws-pair"><button data-do="exportPrefs" data-hint="下载显示的整套参数。可在另一台设备导入，缺少的模型连接需重选。">导出设置</button>
  <button data-do="resetPrefs" data-hint="只重置当前范围的解析设置，保留解析进度和已确认资料。"></button></div>
  </details>
</div>`;

const models=['model','review','scout-model',...lanes.map((_,i)=>'lane'+i)];
const channelFields=['isolate','fill',...['extract','review','scout'].flatMap(stage=>['prefix-','effort-','tools-'].map(p=>p+stage))];
// Never serialize arbitrary form controls (sources, permissions, or editor data).
const keys=[...models,...Object.keys(parameters),...channelFields,'size','limitAll','roundAll','split','brief'];
type Settings=Record<string,number|string|boolean>;
type Scope='global'|'card'|'once';
type Control=HTMLSelectElement|HTMLInputElement|HTMLTextAreaElement;
const format='canon-atlas-settings';
const maxBytes=2*1024*1024;

export function atlasPreferences(d:HTMLDialogElement,card:string,channels?:ChannelPrefs,size?:string){
  const field=(k:string)=>d.querySelector<Control>('#at-'+k)!;
  const select=field('pref-scope') as HTMLSelectElement,note=d.querySelector<HTMLElement>('#at-pref-note')!;
  const save=d.querySelector<HTMLButtonElement>('[data-do=saveChannel]')!;
  const reset=d.querySelector<HTMLButtonElement>('[data-do=resetPrefs]')!;
  const stores={global:panelStore('atlas.global'),card:panelStore('atlas.card.'+card)};
  const warn='本机无法保存设置。请检查浏览器存储权限和剩余空间。';
  const bad=new Map<string,string>();
  let scope:Scope='card',previous:'card'|'global'='card',issues=false;

  function readOne(k:string,el=field(k)){
    if(Object.hasOwn(parameters,k))return readCount(k as keyof typeof parameters,el as HTMLInputElement);
    if(el.type==='checkbox')return (el as HTMLInputElement).checked;
    if(k.startsWith('prefix-')&&/\[redacted\]|\[凭据已隐藏\]/i.test(clean(el.value)))throw Error('前置提示词中疑似含凭据，请移除。');
    return el.value;
  }
  function snapshot(){
    return Object.fromEntries(keys.map(k=>[k,readOne(k)])) as Settings;
  }
  function validated(data:PanelValues,strict=false){
    const out:Settings={};
    for(const [k,v] of Object.entries(data)){
      try{
        if(!keys.includes(k))throw Error('不支持的设置项。');
        const el=field(k);
        if(Object.hasOwn(parameters,k)&&typeof v==='number'){
          const copy=el.cloneNode() as HTMLInputElement;
          copy.value=String(v);
          out[k]=readCount(k as keyof typeof parameters,copy);
        }else if(el.type==='checkbox'&&typeof v==='boolean')out[k]=v;
        else if(typeof v==='string'&&k.startsWith('prefix-')){
          const copy=el.cloneNode() as HTMLTextAreaElement;
          copy.value=v;out[k]=readOne(k,copy);
        }else if(typeof v==='string'&&el instanceof HTMLSelectElement&&
            (models.includes(k)?modelId(v)||k.startsWith('lane')&&v==='':[...el.options].some(o=>o.value===v)))out[k]=v;
        else throw Error('设置值无效。');
      }catch(e){
        if(strict)throw Error('设置文件有误，未导入。'+(e as Error).message);
        issues=true;
      }
    }
    return out;
  }
  const factory=snapshot();
  // The old records live beside cached work. They are read-only fallback data.
  // An empty card record means "follow global", including after the next upgrade.
  const legacy:PanelValues={};
  if(channels?.channels){
    restoreChannels(d,channels);
    for(const k of channelFields)legacy[k]=field(k).type==='checkbox'?(field(k) as HTMLInputElement).checked:field(k).value;
  }
  if(size)legacy.size=size;
  const saved={global:validated(stores.global.read()??{}),card:validated(stores.card.read()??legacy)};
  const effective=()=>({...factory,...saved.global,...(scope==='global'?{}:saved.card)});
  function info(message=''){
    const missing=models.some(k=>(field(k) as HTMLSelectElement).selectedOptions[0]?.disabled);
    const hint=scope==='once'?'仅本轮生效。任务结束、切换范围或关闭窗口后恢复。':
      scope==='global'?'这里显示全局值。新卡和没有单独设置的项目会跟随。切回本卡可查看实际配置。':
      '本卡单独设置了 '+Object.keys(saved.card).length+' 项，其余跟随全局。模型、并发数和组数会自动保存。';
    const error=bad.values().next().value;
    note.textContent=[error?'未保存。'+error:message,missing?'原连接不可用，请重新选择模型。':'',
      stores.card.unavailable||stores.global.unavailable?warn:'',issues?'已跳过无法识别的旧设置。':'',hint].filter(Boolean).join(' ');
    note.classList.toggle('ws-error',!!error||missing||stores.card.unavailable||stores.global.unavailable);
  }
  function render(message='',data:Settings=effective()){
    bad.clear();
    select.value=scope;
    save.disabled=scope==='once';
    reset.textContent=scope==='once'?'退出临时设置':scope==='global'?'恢复初始值':'跟随全局';
    for(const [k,v] of Object.entries(data)){
      const el=field(k);
      if(models.includes(k))selectModelId(el as HTMLSelectElement,String(v));
      else if(el.type==='checkbox')(el as HTMLInputElement).checked=!!v;
      else el.value=/output/i.test(k)&&v===0?'':String(v);
    }
    for(const k of ['round','limit'])field(k).disabled=(field(k+'All') as HTMLInputElement).checked;
    info(message);
  }
  function changeScope(){
    const next=select.value as Scope;
    if(next==='once'&&scope!=='once')previous=scope;
    scope=next;
    if(scope==='once'){save.disabled=true;reset.textContent='退出临时设置';info();}
    else render();
  }
  function finish(){
    if(scope!=='once')return false;
    scope=previous;render('本轮临时设置已结束。');return true;
  }
  const label=()=>scope==='once'?'仅本轮':scope==='global'?'全局默认':'本卡设置';
  function update(el:HTMLElement){
    const k=el.id.slice(3);
    if(!el.id.startsWith('at-')||!keys.includes(k))return;
    try{
      const v=readOne(k);
      if(models.includes(k)&&!(k.startsWith('lane')&&v==='')&&!modelId(v))throw Error('模型连接编号无效，请重新选择。');
      if(scope!=='once'&&saved[scope][k]!==v){
        // Copy old per-card fields on first write, then patch just the edited field.
        const store=stores[scope];
        if(!store.write({[k]:v},false,saved[scope]))throw Error(warn);
        saved[scope][k]=v;
      }
      bad.delete(k);
    }catch(e){bad.set(k,(e as Error).message);}
    info(scope==='once'?'':'已自动保存。');
    const error=bad.values().next().value;
    return {message:error?'未保存。'+error:scope==='once'?'仅本轮生效，结束后恢复。':label()+' · 已自动保存到本机。',error:!!error};
  }
  function apply(data:Settings,message:string){
    if(scope!=='once'){
      if(!stores[scope].write(data,true))throw Error(warn);
      saved[scope]=data;
    }
    render(message,scope==='once'?data:effective());
  }
  function exportFile(){
    const blob=new Blob([JSON.stringify({format,version:1,settings:validated(snapshot(),true)},null,2)],{type:'application/json'});
    if(blob.size>maxBytes)throw Error('设置过大，请精简前置提示词后再导出。');
    const a=document.createElement('a');a.download='canon-atlas-settings.json';a.href=URL.createObjectURL(blob);
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  async function parse(file:File){
    if(file.size>maxBytes)throw Error('设置文件过大。');
    let v;
    try{v=JSON.parse(await file.text());}catch{throw Error('请使用本插件导出的 JSON 设置文件。');}
    if(v?.format!==format||v.version!==1||!v.settings||typeof v.settings!=='object'||Array.isArray(v.settings)||!Object.keys(v.settings).length)
      throw Error('文件格式或版本不支持，未导入。');
    const data=validated(v.settings,true);
    const base=scope==='once'?snapshot():effective();
    const prompts=Object.keys(data).filter(k=>k.startsWith('prefix-')&&data[k]);
    const model=models.filter(k=>data[k]).map(k=>{
      const el=field(k) as HTMLSelectElement;
      const choice=[...el.options].find(o=>o.value===data[k]);
      return el.closest('label')?.firstChild?.textContent+' · '+(choice?.text||'原连接不可用，请重选');
    });
    const preview=[select.selectedOptions[0].text+' · '+Object.keys(data).length+' 项',...model,
      '提取并发 '+(data.parallel??'保持原值')+' · 本轮组数 '+(data.limitAll?'全部':data.limit??'保持原值'),
      '含 '+prompts.length+' 段前置提示词。请只导入可信文件，发送前逐项核对。不会发送请求或清除缓存。'].join('\n');
    return {preview,confirm:()=>apply({...base,...data},'已导入设置。')};
  }
  render();
  return {changeScope,finish,update,parse,exportFile,label,
    save:()=>{if(scope==='once')throw Error('仅本轮不保存。');apply(validated(snapshot(),true),'已保存整套设置。');},
    resetText:()=>scope==='card'?'本卡将跟随全局默认。':scope==='global'?'所有跟随全局的项目将恢复初始值。':'退出临时设置，恢复原先参数。',
    reset:()=>{if(!finish())apply({},'已恢复设置。');}};
}
