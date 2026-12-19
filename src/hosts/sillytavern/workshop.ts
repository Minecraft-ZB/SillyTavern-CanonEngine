import {sanitizeWorldbookBaseline,sha256,validatePackText,type AssetOperation,type CanonEngine,type EngineSettings,type WorldbookBaseline} from '../../core';
import {matches,memoryBinding,monitorCenter,post,syncSavedIndex,syncWarningFor,type AtlasCountSummary,type HttpError} from './checkpoint';
import {type StHost} from './st';
import {AnalysisNeeded,Session,type Preview} from './workshop-session';
import {search} from './workshop-ai';
import {type Edit,type PromptPatch,replacement} from './workshop-data';
import {symbol} from './symbol';
import {workshopStyle} from './workshop-style';
import {assetStyle} from './asset-style';
import {renderAssets,type AssetView} from './asset-ui';
import {assetWish,proposedReceipts} from './workshop-assets';
import {addThread,currentThread,emptyBook,notebook,proposalBase,remember,restorable} from './workshop-history';
import {clean} from './monitor-model';
import {modelChoices,preferences,type ModelChoice} from './workshop-model';
import {storyForRetainedReview} from './story';
import {booksForCard,cardKey,collectInitVarEntries,scanBooks} from './atlas-source';
import type {InitVarRawEntry} from './atlas-initvar';
import {atlasDraft} from './atlas-pack';
import {readCardPeriodState} from './atlas-aliases';
import {encodeWorld} from './world-draft';
import {account,localRecord} from './world-files';
import type {Cache} from './atlas-pipeline';
import {
  classifyError,
  clearFieldErrors,
  ensureFeedbackStyle,
  renderEmptyState,
  renderErrorCard,
  setFieldError,
} from './ui-feedback';

const esc=(s:unknown)=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const button=(act:string,label:string,kind='',id='')=>`<button type="button" data-act="${act}" class="${kind}" data-id="${esc(id)}">${esc(label)}</button>`;
const link=(id:string)=>button('open',id,'pill',id);
function batchLabel(edits:Edit[],undo=false){
  if(edits.length===1&&edits[0].id==='assets'){
    try{
      const ops=JSON.parse(undo?edits[0].before:edits[0].after);
      if(Array.isArray(ops)&&ops.length&&ops[0]?.op!=='recheck')return ops.length+' 笔';
    }catch{/* Incomplete manual edits are validated during preview. */}
  }
  return edits.length+' 项';
}
const examples=[
  '查一查最近三轮，人物的知情范围有没有矛盾？',
  '检查本局世界书有没有和原作顺位冲突或重复的条目，给出一键屏蔽提案。',
  '查看本局原作顺位下一幕进度，帮我核对是否需要调整。',
  '找出本局还没兑现的约定，附上楼层依据。',
];
let exit:(()=>void)|undefined;
export function leaveWorkshop(){exit?.();exit=undefined;}

export interface WorkshopOpts {
  openCheckup?:()=>void;
  openLore?:()=>void;
  onSyncPack?:(text:string)=>void;
  applyPromptPatch?:(patch:PromptPatch)=>void;
}

const JSON_ARRAY_FIELDS = new Set(['assets|操作', 'order|顺位操作']);
const JSON_OBJECT_FIELDS = new Set(['local_prompt|本局方案与标签', 'new|关系', 'new|记忆', 'settings|playerVoice']);
const LORE_PRESET_NAMES = new Set(['story_in_order', 'tracker_conflict', 'story_and_conflict', 'non_mechanism', 'restore_all']);

export function validateWorkshopField(
  sheetId: string,
  fieldName: string,
  sheetGroup: string,
  original: string,
  after: string,
): string {
  if (after.length > 32000) return '字段内容超过 32,000 字上限，请精简后再加入本批。';
  if (after === original) return '内容与当前值一致，请先修改再点击「加入本批」。';
  const key = `${sheetId}|${fieldName}`;
  const trimmed = after.trim();
  if (JSON_ARRAY_FIELDS.has(key)) {
    if (!trimmed) return '请填写合法的 JSON 数组（例如 [{"op":"..."}]）。';
    try {
      const parsed = JSON.parse(trimmed);
      if (!Array.isArray(parsed)) return '此处必须是 JSON 数组（以 [ 开头、] 结尾）。';
    } catch {
      return 'JSON 格式无效：请检查双引号、逗号和括号是否配对。';
    }
  } else if (JSON_OBJECT_FIELDS.has(key)) {
    if (!trimmed) return '请填写合法的 JSON 对象（例如 {"key":"value"}）。';
    try {
      const parsed = JSON.parse(trimmed);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return '此处必须是 JSON 对象（以 { 开头、} 结尾）。';
      }
    } catch {
      return 'JSON 格式无效：请检查双引号、逗号和括号是否配对。';
    }
  } else if (key === 'worldbook|本局静默屏蔽') {
    if (!trimmed) return '请输入预设名称（如 story_and_conflict）或 JSON 数组。';
    if (!LORE_PRESET_NAMES.has(trimmed)) {
      try {
        const parsed = JSON.parse(trimmed);
        if (!Array.isArray(parsed)) return '请输入预设名称或合法的 JSON 数组。';
      } catch {
        return '格式无效：请填写预设名（如 story_and_conflict）或合法 JSON 数组。';
      }
    }
  } else if (sheetGroup === '事实' && fieldName === '值') {
    const orig = original.trim();
    if (orig.startsWith('[') || orig === 'true' || orig === 'false' || (/^-?\d+(?:\.\d+)?$/.test(orig) && orig.length > 0)) {
      try {
        JSON.parse(trimmed);
      } catch {
        return '该事实值为结构化数据类型，请填写合法的 JSON 值（数字、布尔值或数组）。';
      }
    }
  }
  return '';
}

export interface SqlDowngradeNotice {
  card: string;
  text: string;
  current?: AtlasCountSummary;
  incoming?: AtlasCountSummary;
  message?: string;
}

export function isAtlasDowngradeError(err: unknown): err is HttpError {
  const he = err as HttpError | null | undefined;
  return !!he && he.status === 409 && he.code === 'atlas_downgrade';
}

export function formatAtlasCounts(c?: AtlasCountSummary): string {
  if (!c) return '未知';
  const entities = Number.isFinite(c.entities) ? c.entities! : 0;
  const events = Number.isFinite(c.events) ? c.events! : 0;
  const settings = Number.isFinite(c.settings) ? c.settings! : Number.isFinite(c.hints) ? c.hints! : 0;
  const relations = Number.isFinite(c.relations) ? c.relations! : undefined;
  const rawLinks = (c as AtlasCountSummary & { identityLinks?: number }).identityLinks;
  const identityLinks = Number.isFinite(rawLinks) && rawLinks! > 0 ? rawLinks! : undefined;
  const total = Number.isFinite(c.total) ? c.total! : entities + events + settings + (relations || 0) + (identityLinks || 0);
  return `实体 ${entities} 条、事件 ${events} 条${relations !== undefined ? `、关系 ${relations} 条` : ''}${identityLinks !== undefined ? `、身份连线 ${identityLinks} 条` : ''}、设定 ${settings} 条（总计 ${total} 条）`;
}

export async function saveSqlAtlasPack(
  signal: AbortSignal,
  card: string,
  text: string,
  force = false,
): Promise<{ ok: true } | { ok: false; downgrade: SqlDowngradeNotice }> {
  try {
    const payload = force ? { action: 'save', card, text, force: true } : { action: 'save', card, text };
    const res = await post('plugins/canon-memory/atlas', signal, payload);
    if (res?.digest !== sha256(JSON.stringify(text))) throw Error('数据库返回校验值不一致，请重试。');
    return { ok: true };
  } catch (err) {
    if (!force && isAtlasDowngradeError(err)) {
      return {
        ok: false,
        downgrade: { card, text, current: err.current, incoming: err.incoming, message: err.serverMessage },
      };
    }
    throw err;
  }
}

export interface WorkshopSqlSyncScanOptions {
  includeDisabled: boolean;
  includeInitVar: boolean;
  includeEjsReferenced?: boolean;
}

/** Determine deterministic scan options for Workshop SQL Sync without resurrecting disabled ghost entries. */
export function resolveWorkshopSqlSyncScanOptions(
  baseline: WorldbookBaseline | undefined,
): WorkshopSqlSyncScanOptions {
  const scanOpts: WorkshopSqlSyncScanOptions = {
    includeDisabled: Boolean(baseline?.includeDisabled),
    includeInitVar: Boolean(baseline?.extractInitVar),
  };
  if (baseline?.ejsIncludeReferenced) {
    Object.assign(scanOpts, { includeEjsReferenced: true });
  }
  return scanOpts;
}

/** Scope mounted book selections to baseline.books when at least one baseline book is present. */
export function scopeBooksToBaseline(
  books: { name: string; selected: boolean }[],
  baseline: WorldbookBaseline | undefined,
): boolean {
  if (!baseline?.books?.length) return false;
  const allowed = new Set(baseline.books);
  if (!books.some((b) => allowed.has(b.name))) return false;
  for (const b of books) b.selected = allowed.has(b.name);
  return true;
}

export function isLocalLedgerValidationError(err: unknown): boolean {
  const msg = String((err as Error)?.message ?? err ?? '');
  return /金额超出范围或余额不足|金额必须大于零|金额请填|原卡维护|资产操作|请先完成一轮对话|找不到(?:人物|实体)(?:编号|、组织或地点)|不允许在本局更改|应为\s*\d+\s*到\s*\d+\s*的整数|未知资料编号|每批可确认|每批可提交|同一批请将|不支持本局静默屏蔽|暂扣|冻结|签收|退回|外部|条款|核销|免除|借入|重复操作|借贷模式|双账户借贷|同批账户引用|已结清|没有这笔欠款|还款超过未清|不能向自己|同币种|预设|接收方|接收人|关联身份|请检查\s*(?:「[^」]+」的字段|\S+\s*的长度、标签或空白)|账户不存在|物品不存在|数量需要正整数/.test(
    msg,
  );
}

export function postCommitAssetTab(ops: readonly AssetOperation[] | undefined, why = ''): number {
  if (!ops?.length) return 0;
  if (ops.length > 1 && why.includes('[InitVar]')) {
    return ops.some(o => o.op === 'open') ? 2 : 0;
  }
  const first = ops[0];
  const op = String(first?.op || '');
  if (op === 'loan' || op === 'borrow' || op === 'repay' || op === 'forgive') return 3;
  if (op === 'open' || op === 'income' || op === 'expense' || op === 'transfer' || op === 'hold_money') return 2;
  if (op === 'settle_hold' || op === 'cancel_hold') {
    return String(first?.hold || '').startsWith('hm') ? 2 : 0;
  }
  if (op === 'hold_item') return 0;
  if (op === 'equip') return 1;
  return 0;
}

export function openWorkshop(host:StHost,engine:CanonEngine,global:()=>Partial<EngineSettings>,startAssets=false,target?:{account?:boolean;item?:string;tab?:number;holds?:boolean},openGraph?:()=>void,opts?:WorkshopOpts){
  if(!matches(host)||exit)return;
  ensureFeedbackStyle();
  const d=document.createElement('dialog');
  d.id='ce-workshop';d.setAttribute('aria-label','AI 工作台');
  d.innerHTML=`<style>${workshopStyle}${assetStyle}</style>
  <div class="top">
    <div class="brand">${symbol('workshop')}<span>AI 工作台</span><small class="quiet" data-version>当前检查点</small></div>
    <div class="top-nav">${opts?.openCheckup?button('checkup','体检'):''}${opts?.openLore?button('lore','世界书'):''}${opts?.onSyncPack&&memoryBinding()?button('sqlSync','SQL同步'):''}${openGraph?button('graph','世界线'):''}${button('assets','资产')}${button('monitor','监控')}</div>
    <div class="top-sys"><button type="button" data-act="refresh" aria-label="刷新资料" title="刷新资料">${symbol('refresh')}</button><button type="button" data-act="close" aria-label="关闭" title="关闭">${symbol('close')}</button></div>
  </div>
  <div class="hint" role="status"></div>
  <div class="sync-warning" role="alert" hidden><span></span>${button('retrySync','仅重试同步')}</div>
  <div class="tabs">${button('tab','AI 助手','','1')}${button('tab','资料库','','0')}${button('tab','编辑','','2')}</div>
  <div class="grid">
    <div class="pane">
      <div class="pad">
        <div class="title">本局资料<span class="quiet" data-count></span></div>
        <div class="row"><select aria-label="资料分类" style="max-width:42%"></select><input style="flex:1" aria-label="搜索资料" type="search" placeholder="人物、词语、#楼层"></div>
      </div>
      <div class="scroll list"></div>
    </div>
    <div class="pane">
      <div class="modelbar">
        <select aria-label="工作台模型" title="仅切换本局工作台模型，保留当前会话"></select>
        <select aria-label="工具模式" title="自动工具使用结构化文字，DeepSeek Flash 启用 JSON 模式。原生调用需单独选择。">
          <option value="tools">自动工具</option><option value="json">兼容工具</option><option value="native">原生工具</option><option value="read">只读查询</option>
        </select>
      </div>
      <div class="sessions"><select aria-label="会话历史"></select>${button('newThread','新建')}${button('deleteThread','删除')}</div>
      <div class="quiet" data-history-error role="alert" hidden></div>
      <div class="scroll pad" data-thread></div>
      <div class="dock">
        <div class="row" data-pins></div>
        <textarea aria-label="工作台问题" maxlength="4000" placeholder="描述想查询或修改的内容。不会发送到剧情聊天。"></textarea>
        <div class="row spread"><span class="quiet">每次提问最多 6 次请求</span>
        ${button('stop','停止','warm')}${button('ask','发送给 AI','go')}</div>
      </div>
    </div>
    <div class="pane">
      <div class="scroll pad" data-details></div>
      <div class="dock" data-actions></div>
    </div>
  </div><div class="as-root"><div data-book></div><div data-review hidden></div></div>`;
  const el=<T extends HTMLElement=HTMLElement>(q:string)=>d.querySelector<T>(q)!;
  const box=el('.hint'),list=el('.list'),thread=el('[data-thread]'),details=el('[data-details]'),actions=el('[data-actions]');
  const syncWarning=el('.sync-warning');
  function showSyncIssue(reason:string){
    syncWarning.hidden=!reason;
    el('.sync-warning span').textContent=reason?'索引待同步 · '+reason+'。无需再次写入。':'';
  }
  const input=el<HTMLTextAreaElement>('textarea'),q=el<HTMLInputElement>('input'),group=el<HTMLSelectElement>('select');
  const [model,tools]=d.querySelectorAll<HTMLSelectElement>('.modelbar select');
  const chosen=()=>model.selectedOptions[0]?.textContent||'未选择模型';
  const stop=el<HTMLButtonElement>('[data-act=stop]');
  const book=el('[data-book]'),review=el('[data-review]');
  const initialTab=typeof target?.tab==='number'&&Number.isInteger(target.tab)&&target.tab>=0&&target.tab<=4?target.tab:target?.account?2:0;
  const assetView:AssetView={actor:'',tab:initialTab,edit:target?.item,...(target?.holds?{holdsOnly:true}:{})};
  let initVarEntries:InitVarRawEntry[]=[];
  async function loadInitVarEntries(signal?:AbortSignal){
    try{
      if(!cardKey()){initVarEntries=[];return;}
      const set=await booksForCard();
      const col=await collectInitVarEntries(set,signal);
      initVarEntries=col.entries;
    }catch{initVarEntries=[];}
  }
  function toggleAssets(on:boolean){
    d.dataset.assets=on?'yes':'no';
    el('.brand svg').outerHTML=symbol(on?'assets':'workshop');
    el('.brand span').textContent=on?'本局资产':'AI 工作台';
    el('[data-act=assets]').textContent=on?'工作台':'资产';
    d.setAttribute('aria-label',on?'本局资产':'AI 工作台');
  }
  toggleAssets(startAssets);
  const historyMenu=el<HTMLSelectElement>('.sessions select'),historyError=el('[data-history-error]');
  let notebookState=emptyBook(),historyScope='',deleteId='';
  const active=()=>currentThread(notebookState);
  const warning=(msg:string)=>{historyError.textContent=msg;historyError.hidden=!msg;};
  function drawHistory(){
    historyMenu.replaceChildren(...notebookState.threads.map(t=>{
      const name=t.lines.find(l=>l.who==='你')?.body||'新会话';
      const date=new Date(t.updated).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
      const state=t.pending&&session?restorable(t,session.id,session.draft.sheets)?'待确认 · ':'已失效 · ':'';
      return new Option(state+name.slice(0,32)+' · '+date,t.id);
    }));
    historyMenu.value=notebookState.active;
    el('[data-act=deleteThread]').dataset.danger=deleteId?'yes':'no';
    el('[data-act=deleteThread]').textContent=deleteId?'确认删除':'删除';
  }
  async function saveHistory(){
    drawHistory();
    try{
      if(!historyScope)throw Error('会话历史未加载，本次仅临时保留。');
      const saved=await notebook(historyScope,notebookState);
      notebookState.serial=saved.serial;warning('');
    }catch(e){warning(clean((e as Error).message)+' 当前改动仅在此窗口保留。');}
  }
  async function savePending(){
    const s=current(),t=active();
    t.updated=Date.now();
    t.pending=edits.length?{base:proposalBase(s.id,s.draft.sheets,edits),edits:[...edits]}:undefined;
    if(t.pending&&edits.some(e=>[e.before,e.after].some(v=>clean(v)!==v))){
      t.pending=undefined;await saveHistory();warning('改动包含敏感内容，提案仅在本窗口保留。');return;
    }
    await saveHistory();
  }
  // UI groups stay independent of AI tool lookup order.
  const collections=[
    ['本局进展','概况','聊天','世界线','事实'],
    ['人物与记忆','角色','人物记忆','关系'],
    ['财物与往来','资产','资产流水','资产主体'],
    ['设定与来源','设定','世界书','原作'],
    ['管理','设置','提示词','运行监控'],
  ];
  let browsing:Session['draft']['sheets']=new Map();
  let session:Session|undefined,tab=1,selected='',pins:string[]=[],limit=40;
  let pendingSqlPack='';
  let pendingSqlSaveText='';
  let pendingSqlDowngrade:SqlDowngradeNotice|null=null;
  let edits:Edit[]=[],plan:Preview|undefined,paid=false,canUndo=false,ctrl:AbortController|undefined,writing=false;
  let activeOp='';
  let threadError:{err:unknown;titlePrefix:string;act:'ask'|'sqlSync'|'sqlSave'|'refresh'}|null=null;
  let detailsError:{err:unknown;titlePrefix:string;act:'preview'|'commit'|'undo'}|null=null;
  let lastFailedAsk:{wish:string;pins:string[]}|null=null;
  const notice=(msg:string,error=false)=>{box.textContent=msg;box.dataset.error=error?'yes':'no';box.dataset.saved='';};
  function savedNotice(msg:string){notice(msg);box.dataset.saved='yes';}
  function errorSummary(err:unknown):string{
    if(isLocalLedgerValidationError(err))return clean((err as Error)?.message||String(err)).slice(0,300);
    const fe=classifyError(err);
    return `${fe.title}：${fe.reason}`;
  }
  function askErrorActions(err:unknown){
    const fe=classifyError(err);
    if(fe.kind==='api_key'||fe.kind==='quota'){
      return [
        {label:'切换模型 / 检查连接',attr:'data-act="focusModel"',primary:true},
        {label:'重试提问',attr:'data-act="retryAsk"'},
      ];
    }
    if(fe.kind==='validation'){
      return [
        {label:'重试提问',attr:'data-act="retryAsk"',primary:true},
        {label:'查看运行监控',attr:'data-act="monitor"'},
      ];
    }
    return [
      {label:'重试提问',attr:'data-act="retryAsk"',primary:true},
      {label:'切换模型 / 检查连接',attr:'data-act="focusModel"'},
    ];
  }
  function renderThreadErrorCard():string{
    if(!threadError)return '';
    const {err,titlePrefix,act}=threadError;
    if(act==='ask'){
      return renderErrorCard(err,{titlePrefix,actions:askErrorActions(err)});
    }
    if(act==='sqlSync'){
      return renderErrorCard(err,{
        titlePrefix,
        actions:[
          {label:'重试 SQL 同步',attr:'data-act="sqlSync"',primary:true},
          {label:'查看运行监控',attr:'data-act="monitor"'},
        ],
      });
    }
    if(act==='sqlSave'){
      return renderErrorCard(err,{
        titlePrefix,
        actions:[
          {label:'重试保存到 SQL',attr:'data-act="sqlSave"',primary:true},
          {label:'查看运行监控',attr:'data-act="monitor"'},
        ],
      });
    }
    return renderErrorCard(err,{
      titlePrefix,
      actions:[{label:'重新刷新资料',attr:'data-act="refresh"',primary:true}],
    });
  }
  function renderDetailsErrorCard():string{
    if(!detailsError)return '';
    const {err,titlePrefix,act}=detailsError;
    const fe=classifyError(err);
    if(act==='preview'){
      const actions=fe.kind==='api_key'||fe.kind==='quota'
        ? [{label:'切换模型 / 检查连接',attr:'data-act="focusModel"',primary:true},{label:'重试预演影响',attr:'data-act="preview"'}]
        : [{label:'重试预演影响',attr:'data-act="preview"',primary:true},{label:'切换模型 / 检查连接',attr:'data-act="focusModel"'}];
      return renderErrorCard(err,{titlePrefix,actions,compact:true});
    }
    if(act==='undo'){
      return renderErrorCard(err,{
        titlePrefix,
        compact:true,
        actions:[
          {label:'重试撤销预演',attr:'data-act="undo"',primary:true},
          {label:'刷新资料核对',attr:'data-act="refresh"'},
        ],
      });
    }
    const commitActions=plan
      ? [{label:'重试确认写入',attr:'data-act="commit"',primary:true},{label:'刷新资料核对',attr:'data-act="refresh"'}]
      : [{label:'刷新资料核对',attr:'data-act="refresh"',primary:true}];
    return renderErrorCard(err,{titlePrefix,actions:commitActions,compact:true});
  }
  const current=()=>{if(!session)throw Error('资料尚未就绪，请刷新资料');return session;};
  function choose(t:number){
    tab=t;
    d.querySelectorAll<HTMLElement>('.pane').forEach((p,i)=>p.dataset.on=i===tab?'yes':'no');
    d.querySelectorAll<HTMLElement>('.tabs button').forEach((p)=>p.setAttribute('aria-pressed',String(p.dataset.id===String(tab))));
    const pending=el('[data-act=tab][data-id="2"]');
    pending.textContent=edits.length?(plan?'待确认 ':'待预演 ')+batchLabel(edits,plan?.undo):'编辑';
    pending.dataset.pending=edits.length?'yes':'no';
  }
  function lock(){
    stop.hidden=!ctrl||writing;
    d.querySelectorAll<HTMLButtonElement>('button').forEach(b=>{
      b.disabled=b.hasAttribute('data-arming')||!!ctrl&&!['tab','monitor','stop'].includes(b.dataset.act||'')&&(writing||b.dataset.act!=='close');
    });
    const askBtn=d.querySelector<HTMLButtonElement>('[data-act="ask"]');
    if(askBtn)askBtn.textContent=ctrl&&activeOp==='ask'?'正在询问 AI…':'发送给 AI';
    const sqlBtn=d.querySelector<HTMLButtonElement>('[data-act="sqlSync"]');
    if(sqlBtn)sqlBtn.textContent=ctrl&&activeOp==='sqlSync'?'核对中…':'SQL同步';
    const sqlSaveBtn=d.querySelector<HTMLButtonElement>('[data-act="sqlSave"]');
    if(sqlSaveBtn)sqlSaveBtn.textContent=ctrl&&activeOp==='sqlSave'?'正在保存到 SQL…':'保存已确认资料到 SQL 数据库';
    const sqlForceBtn=d.querySelector<HTMLButtonElement>('[data-act="sqlForceSave"]');
    if(sqlForceBtn)sqlForceBtn.textContent=ctrl&&activeOp==='sqlForceSave'?'正在强制覆盖…':'确认强制覆盖 SQL 资料库';
    const previewBtn=d.querySelector<HTMLButtonElement>('[data-act="preview"]');
    if(previewBtn)previewBtn.textContent=ctrl&&activeOp==='preview'?'正在预演影响…':(paid?'付费重读并预演':'预演影响');
    input.disabled=q.disabled=group.disabled=historyMenu.disabled=!!ctrl;
    model.disabled=tools.disabled=!!ctrl||!!edits.length;
    details.querySelectorAll('textarea').forEach(t=>t.disabled=!!ctrl);
  }
  function browse(){
    if(!session)return;
    const {total,rows}=search(browsing,q.value,group.value,0,limit);
    el('[data-count]').textContent=total+' 项';
    if(!total){
      const hasFilter=!!(q.value.trim()||group.value);
      list.innerHTML=renderEmptyState({
        title:hasFilter?'没有匹配的本局资料':'当前暂无可浏览资料',
        desc:hasFilter
          ?'当前搜索词或分类下没有找到匹配条目，可一键清空搜索与分类查看全部资料。'
          :'当前检查点暂未读取到资料条目，可刷新资料重新加载。',
        icon:'workshop',
        actions:hasFilter
          ? [{label:'清空搜索与分类',attr:'data-act="clearBrowse"',primary:true}]
          : [{label:'刷新资料',attr:'data-act="refresh"',primary:true}],
      });
      return;
    }
    const aliases=host.settings()?.affinityTags||'',policy=host.promptPolicy?.();
    const snippet=(s:typeof rows[number])=>{
      const raw=s.values['原文'];
      if(raw&&s.group==='聊天')return storyForRetainedReview(raw,aliases,policy).replace(/\s+/g,' ').slice(0,90);
      return (raw||s.values['经过']||s.values['摘要']||s.values['本局内容']||Object.keys(s.values).join(' · ')).slice(0,90);
    };
    list.innerHTML=rows.map(s=>`<button type="button" data-act="open" data-id="${esc(s.id)}" data-active="${selected===s.id?'yes':'no'}" class="item">
      <b>${esc(s.group)}　${esc(s.id)}</b><span>${esc(s.title)}</span>
      <span class="quiet">${esc(snippet(s))}</span></button>`).join('')+
      (rows.length<total?button('more','查看更多','choice'):'');
  }
  function drawThread(){
    const lines=active().lines;
    drawHistory();
    const sqlCard=pendingSqlPack||pendingSqlSaveText
      ? `<div class="tile"><b class="accent">SQL 资料库快捷同步</b><div class="row" style="margin-top:8px">${pendingSqlSaveText?button('sqlSave','保存已确认资料到 SQL 数据库','go'):''}${pendingSqlPack&&opts?.onSyncPack?button('sqlApply','备份并同步 SQL 资料库到本局','go'):''}</div></div>`
      : '';
    const sqlDowngradeCard=pendingSqlDowngrade
      ? `<div class="tile" data-sql-downgrade role="alert"><b class="accent">检测到 PostgreSQL 资料库覆盖降级，需要二次确认</b><div class="chattext">${esc(pendingSqlDowngrade.message||'待保存的资料包少于或早于 PostgreSQL 当前版本，服务端已拦截默认覆盖。')}<br>当前库中：${esc(formatAtlasCounts(pendingSqlDowngrade.current))}<br>本次写入：${esc(formatAtlasCounts(pendingSqlDowngrade.incoming))}</div><div class="row" style="margin-top:8px">${button('sqlForceSave','确认强制覆盖 SQL 资料库','warm')}${button('sqlCancelDowngrade','取消覆盖')}</div></div>`
      : '';
    const errCard=renderThreadErrorCard();
    thread.innerHTML=`<div class="title">AI 助手 <span class="quiet">当前对话 · 本机历史</span></div>`+sqlCard+sqlDowngradeCard+
      (lines.length||errCard||sqlDowngradeCard?'':`<div class="tile"><b class="accent">想核对哪段剧情？</b><div class="chattext">可以直接提问，也可以从资料库选中楼层、人物或事件。我会先查依据，再把建议放到待确认区。</div>
       <p class="quiet">按需发送问题和资料片段，可能包含剧透和私密记忆，按实际请求计费。问答和提案保存在此浏览器。切换模型会带上最近问答，另起话题可点「新建」。写入前由你确认。</p>
       ${examples.map((s,i)=>button('example',s,'choice',String(i))).join('')}</div>`)+
      lines.map(l=>`<div class="tile ${l.who==='你'?'user':''}"><b class="accent">${esc(l.who)}</b><div class="chattext">${esc(l.body)}</div>
        ${l.status?'<p class="quiet">'+esc(l.status)+'</p>':''}
        ${l.sources?.length?'<div class="quiet">本次查阅</div><div class="row">'+l.sources.map(link).join('')+'</div>':''}</div>`).join('')+
      errCard;
    thread.scrollTop=lines.length||errCard?thread.scrollHeight:0;
    el('[data-pins]').innerHTML=pins.map(id=>button('unpin',id+' ×','pill',id)).join('');
    el('[data-pins]').style.marginBottom=pins.length?'8px':'0';
  }
  function diff(e:Edit){
    if(e.id==='assets'&&!plan?.undo&&session){
      try{
        const rows=proposedReceipts(session.draft,e.after);
        return '<div class="quiet">待记账 · '+rows.length+' 笔</div>'+rows.map(row=>
          '<div class="diff add"><b>'+esc(row.people)+'</b><br>'+esc(row.text)+'<br><small>'+esc(row.note||'未附依据')+'</small></div>').join('')+
          '<details><summary>查看操作原文</summary><div class="diff add">'+esc(e.after)+'</div></details>';
      }catch{/* manual edits can be incomplete until preview */}
    }
    return '<div class="quiet">原文片段</div><div class="diff">'+esc(e.before||'（空）')+'</div>'+
      '<div class="quiet">修改后</div><div class="diff add">'+esc(e.after||'（清空）')+'</div>';
  }
  function approval(manual=false){
    const n=batchLabel(edits,plan?.undo);
    const step=plan?'2 / 2':'1 / 2';
    const title=plan?(plan.undo?'待确认撤销':'待确认写入'):'核对提案';
    const caption=paid?'将按量计费，最多 8 次请求':plan?'确认后立即修改本局':'预演不会写入';
    const secondary=manual?button('cancelAsset','返回修改'):button('clear',plan?.undo?'取消撤销':'放弃本批');
    const primary=plan?button('commit',plan.undo?'确认撤销':manual?'确认记账':'确认写入 '+n):
      button('preview',paid?'付费重读并预演':'预演影响');
    return `<div class="approval" data-step="${plan?'confirm':paid?'paid':'preview'}">
      <div class="approval-title"><b>${step}</b><strong>${title} · ${n}</strong></div>
      <div class="approval-note">${caption}</div>
      <div class="approval-choices">${secondary}${primary}</div></div>`;
  }
  // A double tap on the preview button must not confirm the newly rendered batch.
  function armConfirmation(root:HTMLElement){
    const b=root.querySelector<HTMLButtonElement>('[data-act=commit]');
    if(!b)return;
    b.dataset.arming='';b.disabled=true;
    setTimeout(()=>{delete b.dataset.arming;if(b.isConnected&&!ctrl)b.disabled=false;},450);
  }
  function drawEdits(){
    const s=session?.draft.sheets.get(selected);
    const errCard=renderDetailsErrorCard();
    if(s){
      details.innerHTML=errCard+`<div class="title">${esc(s.title)}</div><div class="row">${button('back','查看提案')}${button('pin','引用给 AI','pill',s.id)}</div>
        <p class="quiet">${esc(s.group+' · '+s.id)}　修改字段后点「加入本批」，原文不会立即变化。</p>`+
        Object.entries(s.values).map(([k,v])=>{
          const writable=s.edit.has(k);
          return `<div class="editfield"><div class="row spread"><b>${esc(k)}</b>${writable?button('stage','加入本批','pill',k):'<span class="quiet">依据 · 只读</span>'}</div><textarea aria-label="${esc(k)}" data-field="${esc(k)}" ${writable?'':'readonly'} style="height:${v.length<45?45:v.length<200?115:242}px">${esc(v)}</textarea></div>`;
        }).join('');
    }else{
      if(plan&&edits.length===1&&edits[0].id==='assets'&&plan.changes.length){
        details.innerHTML=errCard+`<div class="title">${plan.undo?'撤销明细':'记账明细'}<span class="quiet">${batchLabel(edits,plan.undo)}</span></div>`+
          plan.changes.map((v,i)=>'<article class="receipt-row"><b>'+(i+1)+'</b><span>'+esc(v)+'</span></article>').join('')+
          '<details><summary>查看操作原文</summary><div class="diff add">'+esc(plan.undo?edits[0].before:edits[0].after)+'</div></details>';
      }else details.innerHTML=errCard+`<div class="title">${edits.length?'待确认改动':'编辑与确认'} <span class="quiet">${batchLabel(edits,plan?.undo)}</span></div>`+
        (plan?`<div class="tile"><b class="accent">${plan.undo?'撤销预演':'预演通过'}</b><div class="chattext">${esc(plan.summary)}</div>
        ${plan.changes.length?'<details '+(edits.some(e=>e.id==='assets')?'open':'')+'><summary>展开账本变化</summary><div class="chattext">'+esc(plan.changes.join('\n'))+'</div></details>':''}</div>`:'')+
        (edits.length?edits.map((e,i)=>`<div class="tile"><div class="row spread">${link(e.id)}<b>${esc(e.field)}</b>${plan?.undo?'':button('remove','移除','pill',String(i))}</div>
          <div class="quiet">${esc(session?.draft.sheets.get(e.id)?.title)} · ${esc(e.why||'手动编辑')}</div>
          ${diff(e)}</div>`).join(''):
          `<div class="tile"><b>还没有待写入的改动</b><p>① 从资料库编辑，或请 AI 提出修改。</p><p>② 核对新旧内容，预演对后续楼层和账本的影响。</p><p>③ 确认后才会写入。原作和世界书只在本局覆盖。</p>
          <div class="row">${button('open','本局设置','pill','settings')}${button('open','新增记忆','pill','new')}</div></div>`);
    }
    details.scrollTop=0;
    if(!selected&&edits.length){
      if(paid)details.insertAdjacentHTML('afterbegin','<p class="as-warn">旧消息需重读。继续将按需把受影响的楼层和上下文发送至「'+esc(chosen())+'」，每批最多 8 次，按量计费。</p>');
      actions.innerHTML=approval();
      armConfirmation(actions);
    }else{
      actions.innerHTML=`<div class="quiet">写入前会核对版本。本局未再改变时，可在本浏览器撤销最近一批。</div>
        <div class="row" style="margin-top:8px">${selected?(edits.length?button('back','查看待确认 '+batchLabel(edits,plan?.undo),'go'):button('back','返回编辑概览')):
        canUndo?button('undo','预览撤销上一批','warm'):button('tab','查看资料库','','0')}</div>`;
    }
    choose(tab);
  }
  function dirty(){plan=undefined;paid=false;selected='';detailsError=null;drawEdits();browse();choose(2);}
  function drawAssets(next:Session){
    review.hidden=true;book.hidden=false;
    renderAssets(book,next.draft,assetView,canUndo,(ops,why)=>void previewAsset(ops,why),(actor,task)=>{
      if(ctrl)return;
      if(input.value.trim()){notice('工作台中还有未发送的问题，请先处理。',true);toggleAssets(false);choose(1);return;}
      const latest=next.entries.filter(x=>x.role!=='system').slice(-2).filter(e=>e.role==='user');
      pins=['assets','owner/'+actor.id,...latest.map(e=>'m'+e.index)];
      input.value=assetWish(actor,task);
      toggleAssets(false);choose(1);drawThread();notice('发送时将定位状态栏和交易依据。请检查问题，尚未请求模型。');
    },()=>void previewAsset(),{initVarEntries,onNotice:(msg,err)=>notice(msg,err)});
  }
  async function previewAsset(op?:AssetOperation|AssetOperation[],why='手动登记'){
    if(ctrl){notice('当前有正在进行的操作，请稍候完成后再预演。',true);return;}
    if(edits.length){notice('工作台还有未处理的待确认改动，请先确认或放弃后再登记资产。',true);return;}
    const ops=op===undefined?undefined:Array.isArray(op)?op:[op];
    if(ops&&!ops.length){notice('没有可预演的资产操作，请先勾选至少一项。',true);return;}
    await run(async signal=>{
      const session=current(),undo=ops?undefined:await session.available();
      if(!ops&&!undo)throw Error('当前版本不能撤销上一批');
      const batch=undo?undo.edits.map(e=>({...e,before:e.after,after:e.before,why:'撤销上一批'})):
        [{id:'assets',field:'操作',before:'',after:JSON.stringify(ops),why}];
      if(undo&&batch.some(e=>e.id!=='assets')){
        toggleAssets(false);choose(2);notice('上一批包含其他工作台改动，请在编辑页查看撤销内容。');return;
      }
      const next=await session.preview(batch,signal,false,notice,undo);
      plan=next;edits=batch;
      book.hidden=true;review.hidden=false;el('.as-root').scrollTop=0;
      const reviewHeading=undo?'撤销上一批':why==='手动登记'?'核对本次记账':'核对 · '+why;
      review.innerHTML=`<div class="scroll"><div class="as-review"><div class="title">${esc(reviewHeading)}</div>
        ${next.changes.map(v=>'<article class="as-line">'+esc(v)+'</article>').join('')}
        <p class="quiet">确认后写入当前存档并同步数据库。剧情继续前，可以在本浏览器撤销最近一批。</p>
        </div></div>${approval(true)}`;
      armConfirmation(review);
      notice(next.summary);
    });
  }
  function restore(s:Session){
    const t=active();
    const stale=!restorable(t,s.id,s.draft.sheets);
    edits=stale?[]:[...t.pending?.edits||[]];
    selected='';plan=undefined;paid=false;pins=[];deleteId='';threadError=null;detailsError=null;pendingSqlDowngrade=null;
    clearFieldErrors(d);
    browse();drawThread();drawEdits();
    if(edits.length){
      toggleAssets(false);choose(2);
      notice('已恢复当前对话的 '+batchLabel(edits)+'提案，请重新预演后确认，尚未写入。');
    }else{
      choose(1);
      if(stale)notice('当前对话的存档或资料已变化，旧提案已失效。请重新核对后再提案。',true);
    }
  }
  async function refresh(signal?:AbortSignal){
    const id=host.getCampaign(),chat=host.chatId();
    notice('正在整理本局资料…');
    const lore=await host.lore.entries();
    if(!d.open||chat!==host.chatId()||host.getCampaign()!==id)throw Error('本局已经变化，未读取旧资料');
    const next=session=new Session(engine,host,lore);
    const options=modelChoices();
    const taskId=String((global() as {taskProfileId?:string})?.taskProfileId||'');
    const preferred=taskId&&taskId!=='__chat__'&&options.some(o=>o.id==='profile:'+taskId)?'profile:'+taskId:undefined;
    next.choice=preferences(next.scope,undefined,preferred);
    if(!options.some(o=>o.id===next.choice.model))options.push({id:next.choice.model,label:'原连接已失效，请重选'});
    model.replaceChildren(...options.map(o=>new Option(o.label,o.id)));
    model.value=next.choice.model;tools.value=next.choice.mode;
    let storage=true;
    try{canUndo=!!await next.available();}catch{storage=false;canUndo=false;}
    if(historyScope!==next.scope){
      if(historyScope){notebookState=emptyBook();historyScope='';}
      try{
        notebookState=await notebook(next.scope);
        historyScope=next.scope;
      }catch{warning('会话历史加载失败，本次仅临时保留。');}
    }
    if(!d.open||!next.same())throw Error('聊天已切换，请重新打开工作台。');
    await loadInitVarEntries(signal);
    if(!d.open||!next.same())throw Error('聊天已切换，请重新打开工作台。');
    const counts=new Map<string,number>();
    for(const s of next.draft.sheets.values())counts.set(s.group,(counts.get(s.group)||0)+1);
    const optionsByGroup=collections.map(([label,...groups])=>({label,groups:groups.filter(k=>counts.has(k))}));
    const others=[...counts.keys()].filter(k=>!optionsByGroup.some(g=>g.groups.includes(k)));
    if(others.length)optionsByGroup.push({label:'其他',groups:others});
    const order=optionsByGroup.flatMap(g=>g.groups);
    browsing=new Map([...next.draft.sheets].sort(([,a],[,b])=>{
      if(a.group!==b.group)return order.indexOf(a.group)-order.indexOf(b.group);
      if(a.group==='聊天')return Number(b.id.slice(1))-Number(a.id.slice(1));
      if(a.id==='player'||b.id==='player')return Number(b.id==='player')-Number(a.id==='player');
      return 0;
    }));
    group.innerHTML='<option value="">全部资料</option>'+optionsByGroup.filter(g=>g.groups.length).map(g=>
      '<optgroup label="'+esc(g.label)+'">'+g.groups.map(k=>'<option value="'+esc(k)+'">'+esc(k)+' · '+counts.get(k)+'</option>').join('')+'</optgroup>').join('');
    el('[data-version]').textContent='本局 · 版本 '+next.source.revision;
    showSyncIssue(syncWarningFor(next.source));
    q.value='';limit=40;
    notice(storage?'当前对话 · '+next.entries.length+' 层消息 · '+next.source.ledgerRecords.length+' 条账本 · '+lore.length+' 条世界书内容':'浏览器存储不可用，暂时只能查阅和预演。',!storage);
    restore(next);
    if(d.dataset.assets==='yes')drawAssets(next);
  }
  function shutdown(){
    ctrl?.abort();
    if(exit===shutdown)exit=undefined;
    d.close();d.remove();
  }
  async function run(fn:(signal:AbortSignal)=>Promise<void>,op=''){
    if(ctrl)return;
    activeOp=op;
    ctrl=new AbortController();lock();
    try{await fn(ctrl.signal);}
    catch(e){
      if(e instanceof AnalysisNeeded){paid=true;detailsError=null;drawEdits();notice(e.message+' 原局未变。');}
      else if(ctrl.signal.aborted){notice('操作已中止。',true);}
      else{
        notice(errorSummary(e),true);
        if(op==='refresh'){
          threadError={err:e,titlePrefix:'刷新本局资料失败',act:'refresh'};
          drawThread();
        }
      }
    }finally{ctrl=undefined;writing=false;activeOp='';lock();}
  }
  async function handle(act:string,id:string,signal:AbortSignal){
    if(act!=='deleteThread'&&deleteId){deleteId='';drawHistory();}
    if(act==='refresh'){
      if(edits.length)throw Error('请先确认或放弃本批改动');
      threadError=null;detailsError=null;
      await refresh(signal);return;
    }
    const session=current();
    if(act==='sqlSync'){
      threadError=null;
      notice('正在扫描世界书并核对 PostgreSQL SQL 资料库（0 模型费用）…');
      pendingSqlPack='';pendingSqlSaveText='';pendingSqlDowngrade=null;
      try{
        const set=await booksForCard();
        const ck=cardKey(),owner=account();
        const periodState=await readCardPeriodState(owner,ck);
        const baseline=sanitizeWorldbookBaseline(session.source.worldBaseline)??sanitizeWorldbookBaseline(periodState?.worldBaseline);
        scopeBooksToBaseline(set.books,baseline);
        const scanOpts=resolveWorkshopSqlSyncScanOptions(baseline);
        const scan=await scanBooks(set,signal,new Set(),undefined,scanOpts);
        const localCache=await localRecord<Cache>(owner,'atlas-v1:'+owner+':'+ck,'read')||{};
        const approvedUnits=scan.units.filter(u=>localCache[u.hash]?.approved&&localCache[u.hash]?.reviewed&&!localCache[u.hash]?.omitted);
        let dbSummary='未在 PostgreSQL 资料库中找到已保存的资料包。';
        let dbPackHash='';
        let dbEntities=0,dbEvents=0,dbRelations=0,dbLinks=0;
        let dbReadErr:unknown=null;
        try{
          const res=await post('plugins/canon-memory/atlas',signal,{action:'read',card:ck});
          if(typeof res?.text==='string'&&res.text.trim()){
            const parsed=validatePackText(res.text);
            if(parsed.ok&&parsed.loaded){
              dbPackHash=parsed.loaded.hash;
              dbEntities=Math.max(0,parsed.loaded.pack.entities.length-1);
              dbEvents=parsed.loaded.pack.events.length;
              dbRelations=parsed.loaded.pack.relations?.length||0;
              dbLinks=parsed.loaded.pack.identity_links?.length||0;
              const same=dbPackHash===session.source.packHash;
              dbSummary=`PostgreSQL 资料库已有存档包：${dbEntities} 个实体、${dbRelations} 组关系${dbLinks?`、${dbLinks} 条身份连线`:''}、${dbEvents} 个历史事件（${same?'与当前聊天一致':'与当前聊天不一致，可一键同步'}）。`;
              if(!same)pendingSqlPack=res.text;
            }
          }
        }catch(err){
          dbReadErr=err;
          dbSummary='未能读取 PostgreSQL 资料库，详见下方报错说明与修复建议。';
        }
        let localSaveNote='';
        if(approvedUnits.length&&!dbReadErr){
          const draftPack=atlasDraft(set.title,approvedUnits,localCache,[],undefined,undefined,periodState?.aliases);
          const text=encodeWorld(draftPack);
          const parsed=validatePackText(text);
          if(parsed.ok&&parsed.loaded&&parsed.loaded.hash!==dbPackHash){
            const localEnt=Math.max(0,parsed.loaded.pack.entities.length-1);
            const localEv=parsed.loaded.pack.events.length;
            const localRel=parsed.loaded.pack.relations?.length||0;
            const localLinks=parsed.loaded.pack.identity_links?.length||0;
            const localCounts=`${localEnt} 实体 / ${localEv} 事件${localRel?` / ${localRel} 关系`:''}${localLinks?` / ${localLinks} 身份连线`:''}`;
            const dbCounts=`${dbEntities} 实体 / ${dbEvents} 事件${dbRelations?` / ${dbRelations} 关系`:''}${dbLinks?` / ${dbLinks} 身份连线`:''}`;
            const hasGrowth=!dbPackHash||localEnt>dbEntities||
              (localEnt===dbEntities&&(localEv>dbEvents||
                (localEv===dbEvents&&(localLinks>dbLinks||localRel>dbRelations))));
            const sameScale=localEnt===dbEntities&&localEv===dbEvents&&localRel===dbRelations&&localLinks===dbLinks;
            if(hasGrowth){
              pendingSqlSaveText=text;
              localSaveNote=`检测到本机已确认资料（${localCounts}）比 SQL 资料库更新更全，可点击上方按钮入库。`;
            }else if(sameScale){
              localSaveNote=`本机已确认资料（${localCounts}）与 PostgreSQL 已有版本规模相同，无需重复入库。`;
            }else{
              localSaveNote=`本机浏览器局部缓存（${localCounts}）少于 PostgreSQL 已有版本（${dbCounts}），已自动阻止误覆盖；如需补解析请到「世界解析中心」。`;
            }
          }
        }
        const lines=[
          `世界书扫描：共 ${set.books.filter(b=>b.selected).length} 本已挂载书，${scan.total} 条原始条目，可解析 ${scan.units.length} 段，本机已确认缓存 ${approvedUnits.length} 段。`,
          dbSummary,
          localSaveNote,
          pendingSqlPack?'检测到 SQL 资料库包含比当前聊天更新/更全的资料包，可点击上方按钮通过安全备份差异预览同步到本局。':'',
        ].filter(Boolean).join('\n');
        remember(active(),{who:'工作台',body:lines,status:'0 模型费用 · 世界书与 SQL 资料库核对'});
        if(dbReadErr){
          threadError={err:dbReadErr,titlePrefix:'SQL 资料库读取失败',act:'sqlSync'};
          notice(errorSummary(dbReadErr),true);
        }else{
          notice('世界书与 SQL 资料库核对完成。');
        }
        drawThread();await saveHistory();choose(1);
      }catch(err){
        if(signal.aborted){notice('SQL 同步已中止。',true);return;}
        threadError={err,titlePrefix:'SQL 资料库同步失败',act:'sqlSync'};
        drawThread();choose(1);
        notice(errorSummary(err),true);
      }
      return;
    }
    if(act==='sqlCancelDowngrade'){
      pendingSqlDowngrade=null;
      drawThread();
      notice('已取消强制覆盖，PostgreSQL 资料库保持不变。');
      return;
    }
    if((act==='sqlSave'&&pendingSqlSaveText)||(act==='sqlForceSave'&&pendingSqlDowngrade)){
      threadError=null;
      const force=act==='sqlForceSave';
      const ck=force?pendingSqlDowngrade!.card:cardKey();
      const textToSave=force?pendingSqlDowngrade!.text:pendingSqlSaveText;
      notice(force?'正在按确认强制覆盖保存到 PostgreSQL SQL 资料库…':'正在将已确认资料保存到 PostgreSQL SQL 资料库…');
      try{
        const outcome=await saveSqlAtlasPack(signal,ck,textToSave,force);
        if(!outcome.ok){
          pendingSqlDowngrade=outcome.downgrade;
          drawThread();choose(1);
          notice('PostgreSQL 资料库拦截了降级覆盖，请核对新旧条数对比后决定是否确认强制覆盖。',true);
          return;
        }
        pendingSqlPack=textToSave;
        pendingSqlSaveText='';
        pendingSqlDowngrade=null;
        remember(active(),{who:'工作台',body:force?'已按二次确认强制覆盖保存到 PostgreSQL SQL 资料库（校验一致）。如需应用到当前聊天，可点击上方「备份并同步 SQL 资料库到本局」。':'已将本机已确认解析资料保存到 PostgreSQL SQL 资料库（校验一致）。如需应用到当前聊天，可点击上方「备份并同步 SQL 资料库到本局」。'});
        drawThread();await saveHistory();
        savedNotice(force?'已确认强制覆盖并保存到 PostgreSQL SQL 资料库。':'已保存到 PostgreSQL SQL 资料库。');
      }catch(err){
        if(signal.aborted){notice('保存已中止。',true);return;}
        threadError={err,titlePrefix:'保存到 SQL 资料库失败',act:'sqlSave'};
        drawThread();choose(1);
        notice(errorSummary(err),true);
      }
      return;
    }
    if(act==='sqlApply'&&pendingSqlPack&&opts?.onSyncPack){
      const text=pendingSqlPack;
      shutdown();
      opts.onSyncPack(text);
      return;
    }
    if(act==='retrySync'){
      session.verify();
      if(engine.isBusy())throw Error('请等当前回合结束后再同步');
      notice('只核对已保存的索引，不会再次记账或调用模型。');
      const issue=await syncSavedIndex(host,session.source);
      showSyncIssue(issue);
      savedNotice(issue?'存档已保存 · 索引仍待同步':'索引已同步 · 版本 '+session.source.revision+' · 没有再次写入');
      return;
    }
    if(['newThread','switchThread','deleteThread'].includes(act)){
      if(input.value.trim()||edits.length&&!active().pending){
        drawHistory();throw Error('请先处理未发送的问题或临时提案。');
      }
      if(act==='deleteThread'){
        if(deleteId!==active().id){
          deleteId=active().id;drawHistory();notice('再点「确认删除」将删除当前问答和待确认提案，不会撤销已写入的记录。');return;
        }
        notebookState.threads=notebookState.threads.filter(t=>t.id!==deleteId);
        if(!notebookState.threads.length)addThread(notebookState);
        notebookState.active=notebookState.threads[0].id;
      }else if(act==='newThread')addThread(notebookState);
      else if(notebookState.threads.some(t=>t.id===id))notebookState.active=id;
      notice(act==='deleteThread'?'已移除当前会话。':'仅显示当前会话的问答。');
      restore(session);await saveHistory();return;
    }
    if(act==='cancelAsset'){
      plan=undefined;edits=[];detailsError=null;book.hidden=false;review.hidden=true;notice('已取消预演，没有写入。');return;
    }
    if(act==='assets'){
      if(edits.length)throw Error('请先处理待确认的改动');
      const open=d.dataset.assets!=='yes';toggleAssets(open);
      if(open)drawAssets(session);
      return;
    }
    if(act==='open'){selected=id;detailsError=null;setFieldError(input,'');drawEdits();browse();choose(2);return;}
    if(act==='more'){limit+=40;browse();return;}
    if(act==='back'){selected='';detailsError=null;clearFieldErrors(details);drawEdits();browse();return;}
    if(act==='pin'||act==='unpin'){
      if(act==='pin'&&!pins.includes(id)){
        if(pins.length===5)throw Error('一次最多引用 5 项资料');
        pins.push(id);
      }else if(act==='unpin')pins=pins.filter(x=>x!==id);
      drawThread();choose(1);return;
    }
    if(act==='example'){input.value=examples[Number(id)];setFieldError(input,'');clearFieldErrors(details);input.focus();return;}
    if(act==='remove'){edits.splice(Number(id),1);dirty();await savePending();notice('已移除此项，本局尚未改变。');return;}
    if(act==='clear'){edits=[];dirty();await savePending();notice('已放弃本批，本局没有变化。');return;}
    if(act==='stage'){
      if(plan?.undo)throw Error('请先退出撤销预演');
      setFieldError(input,'');
      const s=session.draft.sheets.get(selected)!;
      const ta=[...details.querySelectorAll<HTMLTextAreaElement>('textarea')].find(t=>t.dataset.field===id);
      if(!ta)return;
      setFieldError(ta,'');
      const after=ta.value;
      const fieldErr=validateWorkshopField(selected,id,s.group,s.values[id],after);
      if(fieldErr){
        setFieldError(ta,fieldErr);
        ta.focus();
        notice(`字段「${id}」校验未通过，请按红框提示修正。`,true);
        return;
      }
      const edit={id:selected,field:id,before:s.values[id],after};
      try{
        replacement(s,edit);
      }catch(err){
        const msg=clean((err as Error)?.message||'字段内容校验失败');
        setFieldError(ta,msg);
        ta.focus();
        notice(msg,true);
        return;
      }
      edits=[...edits.filter(e=>e.id!==selected||e.field!==id),edit];
      dirty();await savePending();notice('已加入待确认清单，尚未写入。');return;
    }
    if(act==='retryAsk'){
      if(!input.value.trim()&&lastFailedAsk){
        input.value=lastFailedAsk.wish;
        pins=[...lastFailedAsk.pins];
      }
      activeOp='ask';lock();
      await handle('ask','',signal);
      return;
    }
    if(act==='ask'){
      setFieldError(input,'');
      clearFieldErrors(details);
      const rawInput=input.value;
      const wish=rawInput.trim();
      if(!wish){
        setFieldError(input,'请先输入想查询或修改的内容，再点击「发送给 AI」。');
        input.focus();
        notice('请先填写工作台问题。',true);
        return;
      }
      if(rawInput.length>4000){
        setFieldError(input,'提问内容不能超过 4,000 字，请精简后再发送。');
        input.focus();
        notice('工作台问题超出 4,000 字上限。',true);
        return;
      }
      if(edits.length)throw Error('请先处理待确认的一批，避免覆盖尚未写入的建议。');
      threadError=null;
      const t=active(),history=t.lines.slice(-6).map(l=>l.who+' '+l.body);
      const lastLine=t.lines.at(-1);
      if(!(lastLine&&lastLine.who==='你'&&lastLine.body===wish)){
        remember(t,{who:'你',body:wish});
      }
      drawThread();await saveHistory();
      let answer;
      try{
        signal.throwIfAborted();
        answer=await session.ask(wish,pins,history,signal,notice);
      }catch(e){
        if(signal.aborted){
          threadError=null;
          remember(t,{who:'工作台',body:'查询已中止，未写入。'});
          drawThread();await saveHistory();
          notice('查询已中止，未写入。');
          return;
        }
        lastFailedAsk={wish,pins:[...pins]};
        threadError={err:e,titlePrefix:'AI 提问未完成',act:'ask'};
        drawThread();await saveHistory();
        notice(errorSummary(e),true);
        return;
      }
      lastFailedAsk=null;threadError=null;
      input.value='';pins=[];
      remember(t,{who:'本局助手',body:answer.answer,sources:answer.sources,
        status:[chosen(),answer.evidence,answer.edits.length?'已提出 '+batchLabel(answer.edits)+'改动，提交时尚未写入':'无提案 · 未改动本局'].filter(Boolean).join(' · ')});
      edits=answer.edits;selected='';drawThread();drawEdits();if(edits.length)choose(2);
      await savePending();
      notice(edits.length?'收到 '+batchLabel(edits)+'建议，请先预演。尚未写入。':'查询结束，没有生成修改提案，未改动本局。');
      return;
    }
    if(act==='preview'||act==='undo'){
      detailsError=null;
      try{
        const undo=act==='undo'?await session.available():undefined;
        if(act==='undo'&&!undo)throw Error('当前版本无法撤销，请刷新资料');
        if(undo)edits=undo.edits.map(e=>({...e,before:e.after,after:e.before,why:'撤销上一批'}));
        plan=await session.preview(edits,signal,paid,notice,undo);
        paid=false;selected='';drawEdits();notice('预演通过 · 尚未写入。'+plan.summary);
      }catch(e){
        if(e instanceof AnalysisNeeded)throw e;
        if(signal.aborted){notice('预演已中止，原局未变。',true);return;}
        detailsError={err:e,titlePrefix:act==='undo'?'撤销预演失败':'预演未能完成',act:act==='undo'?'undo':'preview'};
        drawEdits();choose(2);
        notice(errorSummary(e),true);
      }
      return;
    }
    if(act==='commit'&&plan){
      detailsError=null;
      writing=true;lock();
      notice('正在备份、写入并读回确认，请勿切换对话。');
      const isAssets=plan.edits.some(e=>e.id==='assets');
      const count=batchLabel(plan.edits,plan.undo);
      const msg=(plan.undo?'上一批改动已撤销 '+count:isAssets&&plan.edits.length===1?'本批资产已记账 '+count:'已确认写入 '+count+'改动')+' · 版本 '+plan.data.revision;
      const confirm=el(d.dataset.assets==='yes'?'[data-review] [data-act=commit]':'[data-actions] [data-act=commit]');
      const label=confirm.textContent;
      confirm.textContent='正在保存…';
      let issue:string;
      try{
        issue=await session.commit(plan,signal,global(),()=>{
          confirm.textContent='已保存';
          savedNotice(msg+' · 正在同步索引…');
        },opts?.applyPromptPatch);
      }catch(e){
        confirm.textContent=label;
        if(signal.aborted){notice('写入已中止。',true);return;}
        detailsError={err:e,titlePrefix:'确认写入未完成',act:'commit'};
        if(d.dataset.assets==='yes'){
          const asReview=review.querySelector('.as-review');
          if(asReview){
            asReview.querySelector('.ce-err-card')?.remove();
            asReview.insertAdjacentHTML('afterbegin',renderDetailsErrorCard());
          }
        }else{
          drawEdits();choose(2);
        }
        notice(errorSummary(e),true);
        return;
      }
      showSyncIssue(issue);
      if(isAssets){
        toggleAssets(true);
        if(!plan.undo){
          const lastOps=plan.data.assetJournal?.at(-1)?.ops;
          const assetWhy=plan.edits.find(e=>e.id==='assets')?.why||'';
          assetView.tab=postCommitAssetTab(lastOps,assetWhy);
          const firstOp=String(lastOps?.[0]?.op||'');
          if(firstOp!=='settle_hold'&&firstOp!=='cancel_hold')assetView.holdsOnly=undefined;
        }
        el('.as-root').scrollTop=0;
      }
      edits=[];plan=undefined;detailsError=null;actions.replaceChildren();review.replaceChildren();
      const result=msg+(issue?' · 存档已保存，索引待同步':' · 索引已同步');
      remember(active(),{who:'工作台',body:result});await savePending();
      if(!d.open)return;
      try{await refresh();savedNotice(result);choose(1);}
      catch{notice(result+'。资料未能刷新，请重新打开工作台，无需再次确认。',true);}
    }
  }
  d.addEventListener('click',event=>{
    const b=(event.target as Element).closest<HTMLButtonElement>('button[data-act]');
    if(!b||b.disabled)return;
    const act=b.dataset.act!,id=b.dataset.id||'';
    if(act==='tab'){choose(Number(id));return;}
    if(act==='monitor'){monitorCenter(host)?.show();return;}
    if(act==='clearBrowse'){
      if(ctrl)return;
      q.value='';group.value='';limit=40;list.scrollTop=0;browse();
      notice('已清空搜索与分类筛选。');
      return;
    }
    if(act==='focusModel'){
      if(ctrl)return;
      if(d.dataset.assets==='yes')toggleAssets(false);
      choose(1);
      const bar=el('.modelbar');
      bar.classList.add('is-focused');
      model.scrollIntoView?.({block:'nearest'});
      model.focus();
      setTimeout(()=>bar.classList.remove('is-focused'),1800);
      notice('请在此切换可用模型连接，或前往酒馆 API 连接设置检查密钥与额度。');
      return;
    }
    if(act==='checkup'){if(!writing&&!ctrl){shutdown();opts?.openCheckup?.();}return;}
    if(act==='lore'){if(!writing&&!ctrl){shutdown();opts?.openLore?.();}return;}
    if(act==='graph'){if(!writing&&!ctrl){shutdown();openGraph?.();}return;}
    if(act==='close'){if(!writing)shutdown();return;}
    if(act==='stop'){if(!writing)ctrl?.abort();return;}
    void run(signal=>handle(act,id,signal),act);
  });
  d.addEventListener('keydown',e=>e.stopPropagation());
  d.addEventListener('cancel',e=>{e.preventDefault();if(!writing)shutdown();});
  d.addEventListener('close',()=>{if(exit===shutdown)shutdown();});
  input.addEventListener('input',()=>{
    if(input.value.length>4000)setFieldError(input,'提问内容不能超过 4,000 字，请精简后再发送。');
    else if(input.classList.contains('ce-field-invalid'))setFieldError(input,'');
  });
  details.addEventListener('input',e=>{
    const ta=e.target;
    if(!(ta instanceof HTMLTextAreaElement)||!ta.dataset.field)return;
    if(ta.value.length>32000)setFieldError(ta,'字段内容超过 32,000 字上限，请精简后再加入本批。');
    else if(ta.classList.contains('ce-field-invalid'))setFieldError(ta,'');
  });
  const filter=()=>{limit=40;list.scrollTop=0;browse();};
  q.oninput=group.onchange=filter;
  historyMenu.onchange=()=>void run(signal=>handle('switchThread',historyMenu.value,signal),'switchThread');
  model.onchange=tools.onchange=()=>{
    if(!session||ctrl||edits.length)return;
    session.choice={model:model.value,mode:tools.value as ModelChoice['mode']};
    preferences(session.scope,session.choice);
    notice(chosen()+' · '+tools.selectedOptions[0].textContent+(tools.value==='tools'?'（使用兼容工具）':'')+' · 仅应用于当前工作台');
  };
  exit=shutdown;document.body.appendChild(d);choose(1);d.showModal();void run(refresh,'refresh');
}
