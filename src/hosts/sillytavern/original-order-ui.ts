import { deepClone, fixedDate, formatTick, newId, sideLineStates, sideLinesFromOptionalRows, storyLabels, type CanonEngine, type OriginalEvent, type OriginalOrder, type SideLine, type SideLineStatus, type StoryClass, type StoryKind } from '../../core';
import { inspectStories, orderFromBooks } from './original-order-source';
import { symbol } from './symbol';
import { ensureFeedbackStyle, renderEmptyState, renderErrorCard } from './ui-feedback';

export const esc = (s: string) => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const matchKey = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
const pageSize = 14;
export const sidePageSize = 20;
export const searchDebounceMs = 180;
const labels = { next:'下一幕', pending:'待推进', done:'已推进', skipped:'已跳过', before:'起点前暂放', extra:'可加入', fixed:'固定日期', reference:'仅供参考' };
const lockedKinds = new Set<StoryKind>(['past','fiction','rule','unknown']);
export const isReferenceOnly = (row: OriginalEvent) => !!row.story && lockedKinds.has(row.story.kind);
const referenceOnly = isReferenceOnly;
export const isUnclassified = (row: OriginalEvent) => !row.story;
export const sideStatusLabels: Record<SideLineStatus, string> = {
  locked:'未解锁', available:'可接', active:'进行中', paused:'暂停', completed:'已完成', failed:'失败', expired:'过期',
};
const sideCategoryLabels: Record<string, string> = { side:'支线', companion:'同伴', festival:'节日', optional:'可选' };
export interface SideLineCard {
  line: SideLine; status: SideLineStatus; statusLabel: string; doneCount: number; totalCount: number; nextTitle?: string; reason: string;
}
export function resolveSideLines(campaign: { sideLines?: SideLine[] }, rows: readonly OriginalEvent[]): { lines: SideLine[]; preview: boolean } {
  if (campaign.sideLines?.length) return { lines: campaign.sideLines, preview: false };
  return { lines: sideLinesFromOptionalRows(rows), preview: true };
}
export function buildSideLineCards(
  lines: readonly SideLine[],
  applied: Parameters<typeof sideLineStates>[1],
  ctx?: Parameters<typeof sideLineStates>[2],
): SideLineCard[] {
  const states = sideLineStates(lines, applied, ctx);
  return lines.map(line => {
    const st = states.get(line.id);
    const status: SideLineStatus = st?.status ?? 'locked';
    return {
      line, status, statusLabel: sideStatusLabels[status],
      doneCount: st?.done.size ?? 0, totalCount: line.objectives.length,
      nextTitle: st?.next?.title, reason: st?.reason ?? '',
    };
  });
}
export function paginateSideLines<T>(items: readonly T[], page: number, size = sidePageSize) {
  const perPage = Math.max(1, Math.floor(size));
  const pages = Math.max(1, Math.ceil(items.length / perPage));
  const safePage = Math.max(0, Math.min(pages - 1, Math.floor(page)));
  return { items: items.slice(safePage * perPage, (safePage + 1) * perPage), page: safePage, pages, total: items.length };
}
export function extraRowMeta(row: OriginalEvent): string {
  if (!row.story) return '<span class="oo-unclassified">未分类</span> · 未排入主线';
  if (row.story.kind === 'side') return '<span class="oo-side-tag">支线</span> · 未排入主线';
  return esc(storyLabels[row.story.kind] || row.story.kind) + ' · 未排入主线';
}
type Phase = keyof typeof labels;
const explain = '正文里真正发生了这件事，审核又把它对应到本局事件，才会推进。路过、跳过时间、计划、回忆、支开人物或只看资料，都不会推进。';

/** Propose a new starting scene. Never treat elapsed dates or a skipped prefix as completed events. */
export function previewOrder(order: OriginalOrder|null, done: Set<string>) {
  const phases = new Map<string,Phase>();
  const start = order?.ids.indexOf(order.startId) ?? -1;
  const manualDoneSet = new Set(order?.manualDone || []);
  const doneAll = new Set(done);
  for (const id of manualDoneSet) doneAll.add(id);
  const skippedSet = new Set((order?.manualSkipped || []).filter(id => !doneAll.has(id)));
  let next: string|undefined, completed = 0, paused = 0, skipped = 0;
  order?.ids.forEach((id,i) => {
    if (i < start) { phases.set(id,'before'); paused++; }
    else if (!next && doneAll.has(id)) { phases.set(id,'done'); completed++; }
    else if (!next && skippedSet.has(id)) { phases.set(id,'skipped'); skipped++; }
    else if (!next) { phases.set(id,'next'); next = id; }
    else if (manualDoneSet.has(id)) { phases.set(id,'done'); completed++; }
    else if (skippedSet.has(id)) { phases.set(id,'skipped'); skipped++; }
    else phases.set(id,'pending');
  });
  return { phases, next, completed, paused, skipped };
}

/** Add an optional scene just before the next one, keeping the existing prefix and all relative order. */
export function chooseScene(order: OriginalOrder|null, row: OriginalEvent, next: string|undefined, startHere: boolean, replay=false): OriginalOrder|null {
  if (fixedDate(row) || referenceOnly(row)) return order;
  if (!order) return { version:1, ids:[row.id], startId:row.id };
  const ids = [...order.ids];
  let startId = startHere ? row.id : order.startId;
  if (!ids.includes(row.id)) {
    const index = next ? ids.indexOf(next) : -1;
    ids.splice(index < 0 ? ids.length : index, 0, row.id);
    if (next === order.startId) startId = row.id;
  }
  return replay ? { version:1, ids, startId, restart:newId('replay') } : { ...order, ids, startId };
}

/** Advisory only. The numbers here always refer to the saved order, even if
 * the user has a different starting scene in the editor behind this view. */
function storyCatalogue(pane:HTMLElement, rows:OriginalEvent[], saved:OriginalOrder|null,
  classes:Map<string,StoryClass>, current:()=>boolean) {
  const ranks = new Map(saved?.ids.map((id,i)=>[id,i+1]));
  const all = rows.map(row=>{
    const hint = classes.get(row.id);
    const kind = hint && Object.hasOwn(storyLabels,hint.kind) ? hint.kind : 'unknown';
    const reason = typeof hint?.reason==='string' && hint.reason || '缺少足够的分类依据。';
    const key = matchKey([row.title,row.source,row.summary,reason].join(' '));
    return {row,kind,reason,key,rank:ranks.get(row.id)};
  });
  const ordered = all.filter(x=>x.rank).sort((a,b)=>a.rank!-b.rank!);
  const kinds:('all'|StoryKind)[] = ['all','main','side','past','fiction','rule','unknown'];
  let scope = ordered.length ? ordered : all, selected:typeof kinds[number] = 'all', index = 0;
  pane.innerHTML = `<aside><b>全部分类总览（只读） · 含剧透</b>
    <p>本机只读查看，不调用模型，也不会写入当前生效推进队列。保留顺位、进度和未保存的草稿。</p>
    <div class="oo-kinds" role="group" aria-label="按剧情分类筛选">${kinds.map(k=>
      `<button type="button" data-kind="${k}">${k==='all'?'全部分类':storyLabels[k]}<b></b></button>`).join('')}</div>
    </aside><section class="oo-gallery"><div class="oo-tools">
      <input type="search" aria-label="搜索剧情分类" placeholder="幕号、标题或来源">
      <select aria-label="查看分类范围">${ordered.length?`<option value="saved">已存顺位 · ${ordered.length}</option>`:''}
        <option value="all">全部参考 · ${all.length}</option></select>
      <small>${ordered.length?'输入数字可按已保存的幕号查找。':'本局没有已保存的顺位，显示全部原作参考。'}</small>
    </div><div class="oo-list"></div><nav aria-label="分类翻页"><button type="button">上一页</button>
      <small aria-live="polite"></small><button type="button">下一页</button></nav></section>`;
  const buttons = Array.from(pane.querySelectorAll<HTMLButtonElement>('.oo-kinds button'));
  const search = pane.querySelector('input')!, select = pane.querySelector('select')!;
  const list = pane.querySelector<HTMLElement>('.oo-list')!, nav = pane.querySelector('nav')!;
  const [prev,next] = Array.from(nav.querySelectorAll('button'));
  function render() {
    if (!current()) return;
    buttons.forEach((button,i)=>{
      button.setAttribute('aria-pressed',String(selected===kinds[i]));
      button.querySelector('b')!.textContent = String(i ? scope.filter(x=>x.kind===kinds[i]).length : scope.length);
    });
    const key = matchKey(search.value);
    const number = ordered.length ? /^(?:第)?(\d+)幕?$/.exec(key) : null;
    const items = scope.filter(x=>(selected==='all'||x.kind===selected) &&
      (number ? x.rank===Number(number[1]) : x.key.includes(key)));
    const pages = Math.max(1,Math.ceil(items.length/pageSize));
    index = Math.min(pages-1,Math.max(0,index));
    prev.disabled = !index;
    next.disabled = index+1===pages;
    nav.querySelector('small')!.textContent = `${index+1} / ${pages} 页 · ${items.length} 条`;
    list.innerHTML = items.slice(index*pageSize,(index+1)*pageSize).map(({row,rank,kind,reason})=>
      `<article data-kind="${kind}"><div><b>${storyLabels[kind]} · ${row.story?.manual?'手动':row.story?'已保存':'建议'}</b>
        <small>${rank?'第 '+rank+' 幕':fixedDate(row)?'固定日期':'未入顺位'}</small></div>
        <strong>${esc(row.title)}</strong><p>${esc(reason)}</p>
        <small>来源　${esc(row.source||'未注明')}</small>
        <details><summary>原作摘要</summary><p>${esc(row.summary)}</p></details></article>`
    ).join('') || renderEmptyState({
      title: search.value.trim() ? `未搜索到包含「${search.value.trim()}」的剧情` : '当前分类筛选下暂无剧情',
      desc: '可以调整查看范围、切换剧情分类，或一键清空筛选条件查看全部条目。',
      icon: 'inspect',
      actions: (search.value.trim() || selected !== 'all')
        ? [{ label: '清空筛选条件', attr: 'data-oo-cat="clearFilter"', primary: true }]
        : [],
    });
    list.scrollTop = 0;
    if (pane.scrollTop) pane.scrollTop = Math.min(pane.scrollTop,pane.querySelector('aside')!.offsetHeight);
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
  list.onclick = (ev) => {
    const btn = (ev.target as Element).closest<HTMLButtonElement>('[data-oo-cat="clearFilter"]');
    if (!btn) return;
    clear(); search.value = ''; selected = 'all'; index = 0; render(); search.focus();
  };
  buttons.forEach((button,i)=>button.onclick = ()=>{ clear(); selected=kinds[i]; index=0; render(); });
  select.onchange = ()=>{ clear(); scope=select.value==='saved'?ordered:all; index=0; render(); };
  search.oninput = ()=>{ clear(); index=0; timer = setTimeout(()=>{ timer=null; render(); }, searchDebounceMs); };
  prev.onclick = ()=>{ clear(); index--; render(); };
  next.onclick = ()=>{ clear(); index++; render(); };
  render();
  return clear;
}

function sideLinesView(pane: HTMLElement, rows: OriginalEvent[], campaign: { sideLines?: SideLine[] },
  engine: CanonEngine, baseline: OriginalOrder | null, current: () => boolean, onBack?: () => void) {
  const { lines, preview } = resolveSideLines(campaign, rows);
  const doneOriginalIds = (baseline && engine.originalProgress(baseline)?.done) ?? new Set<string>();
  const passedOriginalIds = new Set<string>(doneOriginalIds);
  if (baseline) {
    const startIdx = baseline.ids.indexOf(baseline.startId);
    if (startIdx > 0) for (const id of baseline.ids.slice(0, startIdx)) passedOriginalIds.add(id);
  }
  const applied = engine.current?.replay?.applied ?? [];
  const cards = buildSideLineCards(lines, applied, { passedOriginalIds, doneOriginalIds, restart: baseline?.restart });
  const keys = new Map(cards.map(c => [c.line.id, matchKey([c.line.title, c.line.summary || '', c.line.source || '', c.nextTitle || '', c.reason].join(' '))]));
  const statuses: ('all' | SideLineStatus)[] = ['all', 'active', 'available', 'paused', 'locked', 'completed', 'failed', 'expired'];
  let filter: 'all' | SideLineStatus = 'all', page = 0;
  pane.innerHTML = `<aside><b>独立支线 · ${cards.length} 条</b>
    ${preview ? '<div class="oo-sides-preview">预览分组，尚未写入存档。</div>' : '<p>已从本局存档读取独立支线。状态按当前选中分支的回复前缀实时推算，不修改顺位或记录。</p>'}
    <div class="oo-kinds" role="group" aria-label="按支线状态筛选">${statuses.map(s =>
      `<button type="button" data-status="${s}">${s === 'all' ? '全部状态' : sideStatusLabels[s]}<b></b></button>`).join('')}</div>
    </aside><section class="oo-gallery"><div class="oo-tools">
      <input type="search" aria-label="搜索独立支线" placeholder="搜索支线标题、摘要或来源">
      <small>每页显示 ${sidePageSize} 条，仅只读展示当前进度。</small>
    </div><div class="oo-list"></div><nav aria-label="支线翻页"><button type="button">上一页</button>
      <small aria-live="polite"></small><button type="button">下一页</button></nav></section>`;
  const buttons = Array.from(pane.querySelectorAll<HTMLButtonElement>('.oo-kinds button'));
  const search = pane.querySelector('input')!;
  const list = pane.querySelector<HTMLElement>('.oo-list')!, nav = pane.querySelector('nav')!;
  const [prev, next] = Array.from(nav.querySelectorAll('button'));
  function render() {
    if (!current()) return;
    buttons.forEach((button, i) => {
      button.setAttribute('aria-pressed', String(filter === statuses[i]));
      button.querySelector('b')!.textContent = String(i ? cards.filter(c => c.status === statuses[i]).length : cards.length);
    });
    const q = matchKey(search.value);
    const filtered = cards.filter(c => (filter === 'all' || c.status === filter) && (!q || (keys.get(c.line.id) || '').includes(q)));
    const slice = paginateSideLines(filtered, page, sidePageSize);
    page = slice.page;
    prev.disabled = page === 0;
    next.disabled = page + 1 === slice.pages;
    nav.querySelector('small')!.textContent = `${page + 1} / ${slice.pages} 页 · ${slice.total} 条`;
    list.innerHTML = slice.items.map(c => `<article class="oo-side-card" data-status="${c.status}">
      <div><span class="oo-side-status" data-status="${c.status}">${c.statusLabel}</span>
        <small>${esc(sideCategoryLabels[c.line.category] || '支线')}</small></div>
      <strong>${esc(c.line.title)}</strong>
      <div class="oo-side-progress">已完成 ${c.doneCount} / ${c.totalCount} 步</div>
      ${c.nextTitle ? `<p>下一步：${esc(c.nextTitle)}</p>` : ''}
      ${c.line.summary ? `<p>${esc(c.line.summary)}</p>` : ''}
      ${c.reason ? `<small>${esc(c.reason)}</small>` : ''}
      ${c.line.source ? `<small>来源　${esc(c.line.source)}</small>` : ''}
    </article>`).join('') || (cards.length
      ? renderEmptyState({
          title: search.value.trim() ? `未找到包含「${search.value.trim()}」的独立支线` : '当前状态下没有独立支线',
          desc: '可以清空搜索词与状态筛选，重新查看本局全部独立支线。',
          icon: 'inspect',
          actions: [{ label: '清空筛选条件', attr: 'data-oo-side="clearFilter"', primary: true }],
        })
      : renderEmptyState({
          title: '本局暂未拆分出独立支线',
          desc: '若世界书包含同伴任务、活动或支线剧情，可在「世界解析中心 → AI 编排原作线」归类为支线，或回到生效队列将指定幕次移入独立支线。',
          icon: 'clock',
          actions: onBack ? [{ label: '返回生效队列', attr: 'data-oo-side="backToQueue"', primary: true }] : [],
        }));
    list.scrollTop = 0;
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
  list.onclick = (ev) => {
    const btn = (ev.target as Element).closest<HTMLButtonElement>('[data-oo-side]');
    if (!btn) return;
    if (btn.dataset.ooSide === 'clearFilter') {
      clear(); filter = 'all'; search.value = ''; page = 0; render(); search.focus();
    } else if (btn.dataset.ooSide === 'backToQueue') {
      onBack?.();
    }
  };
  buttons.forEach((button, i) => button.onclick = () => { clear(); filter = statuses[i] as typeof filter; page = 0; render(); });
  search.oninput = () => { clear(); page = 0; timer = setTimeout(() => { timer = null; render(); }, searchDebounceMs); };
  prev.onclick = () => { clear(); page--; render(); };
  next.onclick = () => { clear(); page++; render(); };
  render();
  return clear;
}

export function openOriginalOrder(engine: CanonEngine, openWorldline?: (query?: string) => void) {
  if (document.getElementById('ce-original-order')) return;
  ensureFeedbackStyle();
  const dialog = document.createElement('dialog');
  dialog.id = 'ce-original-order';
  dialog.className = 'canon-status';
  dialog.setAttribute('aria-labelledby','oo-heading');
  dialog.innerHTML = `<header>${symbol('clock')}<b id="oo-heading">生效推进队列（已保存）</b><small></small>
    <button type="button" aria-label="关闭原作顺位">${symbol('close')}</button></header>
    <main></main><div role="status"></div><footer></footer>`;
  const main = dialog.querySelector('main')!;
  const footer = dialog.querySelector('footer')!;
  const current = dialog.querySelector('header small')!;
  const status = dialog.querySelector<HTMLElement>('[role=status]')!;
  const close = dialog.querySelector('button')!;
  const inspect = document.createElement('button');
  inspect.type = 'button'; inspect.className = 'oo-switch'; inspect.hidden = true;
  const sideBtn = document.createElement('button');
  sideBtn.type = 'button'; sideBtn.className = 'oo-switch'; sideBtn.hidden = true;
  close.before(inspect, sideBtn);
  let saving = false;
  let leavePreview:(()=>void)|undefined;
  let clearEditTimer = () => {};
  close.onclick = () => dialog.close();
  dialog.onclose = () => { clearEditTimer(); dialog.remove(); };
  dialog.oncancel = event => { if (saving || leavePreview) event.preventDefault(); leavePreview?.(); };
  const message = (text:string,error=false) => {
    status.textContent = text;
    status.classList.toggle('oo-error',error);
  };
  function action(label:string,run:()=>void,primary=false) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label; b.onclick = run;
    if (primary) b.className = 'oo-primary';
    footer.append(b);
    return b;
  }

  async function show(notice='') {
    message(notice);
    footer.replaceChildren();
    inspect.hidden = sideBtn.hidden = true;
    const camp = engine.campaign();
    const rows = camp?.originalLine;
    current.textContent = camp?.originalOrder ? '本局 · 按剧情推进' : '本局 · 按日历参考';
    if (!camp?.enabled || !rows?.length) {
      main.innerHTML = `<section class="oo-review">${renderEmptyState({
        title: '本局尚未编排世界书原作线',
        desc: '请先在「世界解析中心 → 第 4 步应用与入库」中执行「AI 编排原作线」或「手选原作时间线」，核对后应用到本局，再来选择剧情起点。聊天记录和历史包不会被改写。',
        icon: 'clock',
        actions: [{ label: '关闭并返回主菜单', attr: 'data-oo-act="close"', primary: true }],
      })}</section>`;
      main.querySelector('[data-oo-act="close"]')?.addEventListener('click', () => dialog.close());
      action('关闭窗口', () => dialog.close());
      return;
    }
    const expected = camp;
    const signature = () => JSON.stringify([expected.chatId,expected.branchId,expected.revision,expected.originalVersion,
      expected.transcriptFingerprint,expected.originalOrder,engine.epoch]);
    const opened = signature();
    const stillCurrent = () => dialog.open && engine.campaign() === expected && engine.host.chatId() === expected.chatId
      && expected.originalLine === rows && signature() === opened;
    const baseline = camp.originalOrder ?? null;
    let draft:OriginalOrder|null = baseline ? deepClone(baseline) : null;
    let draftRows:OriginalEvent[] = deepClone(rows);
    if (!baseline) {
      main.innerHTML = '<section class="oo-review"><div class="oo-loading">正在本机核对原作章节，准备顺位建议…</div></section>';
      try {
        draft = await orderFromBooks(rows);
      } catch (error) {
        message('准备顺位建议时出现异常，详情见上方卡片。',true);
        main.innerHTML = `<section class="oo-review">${renderErrorCard(error, {
          titlePrefix: '准备顺位建议失败',
          actions: [{ label: '重新读取章节', attr: 'data-oo-err="retry"', primary: true }],
        })}</section>`;
        main.querySelector('[data-oo-err="retry"]')?.addEventListener('click', () => { void show(); });
        return;
      }
      if (!stillCurrent()) {
        main.innerHTML = `<section class="oo-review">${renderEmptyState({
          title: '聊天或原作线已变化',
          desc: '当前聊天或原作线在读取期间发生了变更，请关闭后重新打开本局的原作顺位。',
          icon: 'clock',
          actions: [{ label: '关闭窗口', attr: 'data-oo-act="close"', primary: true }],
        })}</section>`;
        main.querySelector('[data-oo-act="close"]')?.addEventListener('click', () => dialog.close());
        message('聊天或原作线已变化，请重新打开本局的原作顺位。',true);
        return;
      }
    }
    const byId = () => new Map(draftRows.map(row=>[row.id,row]));
    const keys = new Map(rows.map(row=>[row.id,matchKey([row.title,row.summary,row.source].join(' '))]));
    const suggested = draft ? deepClone(draft) : null;
    const restarting = (o:OriginalOrder|null) => !!o?.restart && o.restart !== baseline?.restart;
    // A previous calendar/sequence switch may have left valid evidence outside
    // the saved prefix. Replay the proposed order, not the old progress count.
    const progressFor = (o:OriginalOrder|null) => previewOrder(o,(o && engine.originalProgress(o)?.done) ?? new Set<string>());
    let query = '', filter = 'all', page = 0;
    const date = (row:OriginalEvent) => esc(formatTick(row.tick,expected.binding.originDate)) + (/推定/.test(row.timeNote) ? '（推定）' : '');
    const dateHelp = (row:OriginalEvent) => /时刻\s*·\s*(?:原文|手动修改)(?:\s|$)/.test(row.timeNote)
      ? '日期随剧情推进，保留明确的时刻。' : '日历模式的推定时间，不影响顺位。';
    const rowsChanged = () => JSON.stringify(draftRows) !== JSON.stringify(rows);
    const changed = () => JSON.stringify(draft) !== JSON.stringify(baseline) || rowsChanged();
    let inspection:ReturnType<typeof inspectStories>|undefined;
    let activeOverlay: 'inspect' | 'sides' | null = null;
    const openOverlay = async (mode: 'inspect' | 'sides', trigger: HTMLButtonElement) => {
      if (activeOverlay === mode) { leavePreview?.(); return; }
      if (activeOverlay) leavePreview?.();
      const pane = document.createElement('main');
      pane.className = mode === 'inspect' ? 'oo-catalogue' : 'oo-catalogue oo-sides';
      const heading = dialog.querySelector('#oo-heading')!;
      heading.textContent = mode === 'inspect' ? '全部分类总览（只读）' : '独立支线';
      inspect.textContent = mode === 'inspect' ? '返回生效队列' : '全部分类总览（只读）';
      inspect.setAttribute('aria-pressed', String(mode === 'inspect'));
      sideBtn.textContent = mode === 'sides' ? '返回生效队列' : '独立支线';
      sideBtn.setAttribute('aria-pressed', String(mode === 'sides'));
      footer.hidden = true;
      dialog.classList.add('oo-inspecting');
      const offsets = [main,...main.querySelectorAll<HTMLElement>('aside,.oo-list')].map(el=>[el,el.scrollTop] as const);
      main.replaceWith(pane);
      activeOverlay = mode;
      let dispose = () => {};
      const ensureCurrent = () => {
        if (!pane.isConnected || !dialog.open) return false;
        if (stillCurrent()) return true;
        dispose();
        pane.innerHTML = '<section class="oo-review">聊天或原作线已变化，请关闭后重新打开。</section>';
        inspect.hidden = sideBtn.hidden = true;
        leavePreview = undefined;
        activeOverlay = null;
        return false;
      };
      leavePreview = () => {
        dispose();
        if (!ensureCurrent()) return;
        leavePreview = undefined;
        activeOverlay = null;
        pane.replaceWith(main);
        heading.textContent = '生效推进队列（已保存）';
        inspect.textContent = '全部分类总览（只读）';
        inspect.setAttribute('aria-pressed', 'false');
        sideBtn.textContent = '独立支线';
        sideBtn.setAttribute('aria-pressed', 'false');
        footer.hidden = false;
        dialog.classList.remove('oo-inspecting');
        offsets.forEach(([el,y])=>{el.scrollTop=y;});
        trigger.focus();
      };
      if (!ensureCurrent()) return;
      if (mode === 'sides') {
        dispose = sideLinesView(pane, rows, expected, engine, baseline, ensureCurrent, () => leavePreview?.());
        return;
      }
      const loadCatalogue = async () => {
        pane.innerHTML = '<section class="oo-review"><div class="oo-loading">正在本机核对剧情来源…</div></section>';
        try {
          const classes = await (inspection ??= inspectStories(rows));
          if (ensureCurrent()) dispose = storyCatalogue(pane,rows,baseline,classes,ensureCurrent);
        } catch (err) {
          inspection = undefined;
          if (ensureCurrent()) {
            pane.innerHTML = `<section class="oo-review">${renderErrorCard(err, {
              titlePrefix: '核对剧情来源失败',
              actions: [
                { label: '重新核对来源', attr: 'data-oo-err="retryInspect"', primary: true },
                { label: '返回生效队列', attr: 'data-oo-err="back"' },
              ],
            })}</section>`;
            pane.querySelector('[data-oo-err="retryInspect"]')?.addEventListener('click', () => { void loadCatalogue(); });
            pane.querySelector('[data-oo-err="back"]')?.addEventListener('click', () => { leavePreview?.(); });
          }
        }
      };
      await loadCatalogue();
    };
    inspect.onclick = () => { void openOverlay('inspect', inspect); };
    sideBtn.onclick = () => { void openOverlay('sides', sideBtn); };
    const detail = (row:OriginalEvent) => `<h3>${esc(row.title)}</h3><p>${esc(row.summary)}</p>
      <small>原作参考时间　${date(row)}　${dateHelp(row)}</small>${row.source ? '<small>来源　'+esc(row.source)+'</small>' : ''}`;
    function confirmation(order: OriginalOrder|null) {
      clearEditTimer();
      inspect.hidden = sideBtn.hidden = true;
      message('');
      footer.replaceChildren();
      const rowMap = byId();
      const preview = progressFor(order);
      const first = order && rowMap.get(order.startId);
      const next = preview.next ? rowMap.get(preview.next) : undefined;
      main.innerHTML = `<section class="oo-review"><h2>${order?'确认按剧情推进':'确认改回按日历参考'}</h2>
        <div class="oo-confirm-error" hidden></div>
        ${order ? `<p>保存后，从「${esc(first?.title || '')}」开始参考原作。起点前的 ${preview.paused} 幕暂放，不会因此算作已完成。${preview.skipped?`手动跳过 ${preview.skipped} 幕。`:''}${rowsChanged()?'含主线/支线归属调整。':''}</p>
          ${restarting(order)?'<p class="oo-caution">你选择了已推进的剧情作为新起点。保存后会从这里重新计算进度，过去的聊天记录仍会保留。</p>':''}
          <article><b>预计下一幕</b>${next ? detail(next) : '<p>当前顺位已全部推进。</p>'}</article>
          <p>${explain}</p>` : '<p>保存后会清除本局的顺位设置，改为参考游戏日期附近的原作剧情。未保存的起点和选入顺位的调整也将放弃。</p>'}
        <p>仅修改本局的参考方式，保留原作资料、本局事件和游戏时间。这一步不会调用模型。</p></section>`;
      main.scrollTop = 0;
      const errSlot = main.querySelector<HTMLElement>('.oo-confirm-error')!;
      const back = action('返回修改顺位',()=>edit());
      const save = action(order?'确认保存顺位':'确认改回日历',async()=>{
        if (saving) return;
        saving = true;
        errSlot.hidden = true;
        errSlot.replaceChildren();
        close.disabled = back.disabled = save.disabled = true;
        message('正在保存…');
        try {
          if (!stillCurrent())
            throw Error('聊天或原作线已变化，请关闭后重新核对。');
          if (order && rowsChanged()) await engine.setOriginalLine(draftRows,expected,undefined,order);
          else await engine.setOriginalOrder(order,expected);
          if (engine.campaign() !== expected) { dialog.close(); return; }
          await show(order?'已保存。本局按剧情推进。':'已保存。本局按日历参考。');
        } catch (error) {
          errSlot.innerHTML = renderErrorCard(error, { titlePrefix: '保存顺位设置失败', compact: true });
          errSlot.hidden = false;
          message('保存失败，未改动本局设置，详情见上方错误提示卡。',true);
        } finally {
          saving = false;
          close.disabled = back.disabled = save.disabled = false;
          if (dialog.open) (back.isConnected ? back : close).focus();
        }
      },true);
      back.focus();
    }

    function edit() {
      clearEditTimer();
      footer.hidden = false;
      inspect.hidden = sideBtn.hidden = false;
      inspect.textContent = '全部分类总览（只读）';
      inspect.setAttribute('aria-pressed', 'false');
      sideBtn.textContent = '独立支线';
      sideBtn.setAttribute('aria-pressed', 'false');
      dialog.querySelector('#oo-heading')!.textContent = '生效推进队列（已保存）';
      current.textContent = baseline ? (changed() ? '本局 · 有未写入草稿' : '本局 · 按剧情推进') : '本局 · 尚未启用顺位';
      footer.replaceChildren();
      const rowMap = byId();
      const preview = progressFor(draft);
      const nextId = preview.next;
      const first = draft && rowMap.get(draft.startId);
      const next = nextId ? rowMap.get(nextId) : undefined;
      const ids = [...new Set([...preview.phases.keys(),...rowMap.keys()])];
      const phaseOf = (row:OriginalEvent):Phase => preview.phases.get(row.id) ?? (referenceOnly(row) ? 'reference' : fixedDate(row) ? 'fixed' : 'extra');
      const all = ids.map(id=>rowMap.get(id)).filter((r):r is OriginalEvent=>!!r);
      const pendingCount = Math.max(0, preview.phases.size - preview.completed - preview.skipped - preview.paused);
      main.innerHTML = `<aside>
        <div class="oo-aside-head">
          <b>${baseline && !changed() ? '生效推进队列（已保存）' : '草稿预览（未写入）'}</b>
          <span class="oo-mode-pill${changed() ? ' is-draft' : ''}">${baseline && !changed() ? '已生效' : '待保存'}</span>
        </div>
        <p>按顺位时，剧情跟着你的行动走。只有正文里实际发生并经审核确认（或手动标为已完成），才会进入下一幕。</p>
        <div class="oo-stats-grid" aria-label="推进统计">
          <div><small>已推进</small><strong>${preview.completed}</strong></div>
          <div><small>待推进</small><strong>${pendingCount}</strong></div>
          <div><small>起点前暂放</small><strong>${preview.paused}</strong></div>
          <div><small>${preview.skipped ? '已跳过' : '队列总幕'}</small><strong>${preview.skipped || preview.phases.size}</strong></div>
        </div>
        ${first ? '<p class="oo-first">起点　'+esc(first.title)+'</p>' : ''}
        ${restarting(draft)?'<p class="oo-caution">将从所选剧情重新计算进度，旧聊天仍保留。</p>':''}
        <article><b>${baseline && !changed()?'下一幕':'预计下一幕'}</b>
          ${next ? detail(next) + '<button type="button" class="oo-locate">定位下一幕</button>' :
            draft ? '<p>当前顺位已全部推进。</p>' : '<p>暂时没有建议剧情。可以先在「可加入」里找一幕。</p>'}</article>
        <details class="oo-help"><summary>为什么剧情没有推进？</summary><p>${explain}</p>
          <p>如果你安排了别的行动、还没遇到相关人物或线索，或前因的固定日期未到，下一幕会先等一等。</p>
          <p>按日历参考时只看游戏日期附近的原作剧情。按顺位时从所选起点一幕一幕参考。起点前的剧情暂放，固定日期的事件不加入顺位。</p></details>
      </aside>
      <section class="oo-gallery"><div class="oo-tools">
        <input type="search" aria-label="搜索原作剧情" placeholder="搜索标题、人物或情节">
        <select aria-label="按进度筛选"><option value="all">全部剧情</option>
          ${Object.entries(labels).map(([key,name])=>`<option value="${key}">${name}</option>`).join('')}</select>
        <small>选择一幕作为起点。起点前的剧情只暂放，不算完成。</small>
      </div><div class="oo-list"></div><nav aria-label="剧情翻页"><button type="button">上一页</button><small></small><button type="button">下一页</button></nav></section>`;
      const search = main.querySelector('input')!, select = main.querySelector('select')!;
      const list = main.querySelector<HTMLElement>('.oo-list')!;
      const paging = main.querySelector('nav')!;
      const [prev,after] = Array.from(paging.querySelectorAll('button'));
      search.value = query;
      select.value = filter;
      function results() {
        const key = matchKey(query);
        const filtered = all.filter(row=>(filter==='all' || phaseOf(row)===filter) && (!key || keys.get(row.id)!.includes(key)));
        const pages = Math.max(1,Math.ceil(filtered.length/pageSize));
        page = Math.max(0,Math.min(pages-1,page));
        const visible = filtered.slice(page*pageSize,(page+1)*pageSize);
        paging.querySelector('small')!.textContent = `${page+1} / ${pages} 页 · ${filtered.length} 幕`;
        prev.disabled = page===0; after.disabled = page===pages-1;
        list.innerHTML = visible.map((row,i)=>{
          const phase = phaseOf(row);
          const origin = first?.id === row.id;
          const unclassified = !preview.phases.has(row.id) && isUnclassified(row);
          const meta = phase==='reference' ? storyLabels[row.story!.kind]
            : phase==='fixed' ? (unclassified ? '<span class="oo-unclassified">未分类</span> · ' : '') + date(row)
            : phase==='extra' ? extraRowMeta(row)
            : '第 '+(draft!.ids.indexOf(row.id)+1)+' 幕'+(row.story?.kind==='side'?' · 支线':'');
          const inDraftOrder = !!draft && draft.ids.includes(row.id);
          const isManualDone = !!draft?.manualDone?.includes(row.id);
          const isManualSkipped = !!draft?.manualSkipped?.includes(row.id);
          return `<article data-phase="${phase}"${unclassified?' data-unclassified="true"':''}><div><b>${labels[phase]}${origin?' · 起点':''}${isManualDone?' · 手动':''}</b>
            <small>${meta}</small></div><strong>${esc(row.title)}</strong>
            <p>${esc(row.summary)}</p><div>
              ${referenceOnly(row) ? '<small>这条资料不参与主线推进。</small>' : phase==='fixed' ? '<small>固定日期不会随顺位调整。</small>' : origin && phase!=='done' ? '' :
                `<button type="button" data-start="${i}">${phase==='extra'?'加入并设为起点':phase==='done'?'从此重新推进':'设为剧情起点'}</button>`}
              ${!referenceOnly(row) && phase==='extra' && draft ? `<button type="button" data-insert="${i}">${next?'插到下一幕前':'加入顺位末尾'}</button>`:''}
              ${!referenceOnly(row) && (phase==='next' || phase==='pending') && inDraftOrder ? `<button type="button" data-mark-done="${i}">标为已完成</button><button type="button" data-mark-skip="${i}">跳过此幕</button>` : ''}
              ${!referenceOnly(row) && isManualDone ? `<button type="button" data-unmark="${i}">撤销已完成</button>` : ''}
              ${!referenceOnly(row) && isManualSkipped ? `<button type="button" data-unmark="${i}">撤销已跳过</button>` : ''}
              ${!referenceOnly(row) && inDraftOrder && (draft?.ids.length || 0) > 1 ? `<button type="button" data-move-side="${i}">移入独立支线</button>` : ''}
              ${!referenceOnly(row) && phase==='extra' && row.story?.kind==='side' && draft ? `<button type="button" data-move-main="${i}">移回主线顺位</button>` : ''}
              ${!referenceOnly(row) && openWorldline ? `<button type="button" data-wl="${i}">在世界线查看</button>` : ''}
            </div></article>`;
        }).join('') || renderEmptyState({
          title: query.trim() ? `未搜索到包含「${query.trim()}」的剧情` : '当前进度筛选下暂无幕次',
          desc: query.trim() || filter !== 'all'
            ? '可以一键清空搜索词和进度筛选，查看全部原作剧情。'
            : '当前顺位列表中暂无可显示的幕次。',
          icon: 'inspect',
          actions: (query.trim() || filter !== 'all')
            ? [{ label: '清空筛选条件', attr: 'data-oo-act="clearFilter"', primary: true }]
            : [],
        });
        list.scrollTop = 0;
        list.onclick = event => {
          const button = (event.target as Element).closest<HTMLButtonElement>('button');
          if (!button) return;
          if (button.dataset.ooAct === 'clearFilter') {
            clearEditTimer();
            query = search.value = ''; filter = select.value = 'all'; page = 0;
            results(); search.focus();
            return;
          }
          if (button.dataset.wl !== undefined) {
            const target = visible[Number(button.dataset.wl)];
            if (target && openWorldline) { dialog.close(); openWorldline(target.title); }
            return;
          }
          if (button.dataset.markDone !== undefined || button.dataset.markSkip !== undefined || button.dataset.unmark !== undefined) {
            const idx = Number(button.dataset.markDone ?? button.dataset.markSkip ?? button.dataset.unmark);
            const target = visible[idx];
            if (!target || !draft) return;
            const nextDone = new Set(draft.manualDone || []);
            const nextSkip = new Set(draft.manualSkipped || []);
            if (button.dataset.markDone !== undefined) { nextDone.add(target.id); nextSkip.delete(target.id); }
            else if (button.dataset.markSkip !== undefined) { nextSkip.add(target.id); nextDone.delete(target.id); }
            else { nextDone.delete(target.id); nextSkip.delete(target.id); }
            draft = {
              ...draft,
              ...(nextDone.size ? { manualDone: [...nextDone] } : { manualDone: undefined }),
              ...(nextSkip.size ? { manualSkipped: [...nextSkip] } : { manualSkipped: undefined }),
            };
            if (!draft.manualDone) delete draft.manualDone;
            if (!draft.manualSkipped) delete draft.manualSkipped;
            message('已更新草稿（未写入），点击「核对并保存更改」生效。');
            edit();
            return;
          }
          if (button.dataset.moveSide !== undefined) {
            const target = visible[Number(button.dataset.moveSide)];
            if (!target || !draft || draft.ids.length <= 1) return;
            const pos = draft.ids.indexOf(target.id);
            if (pos < 0) return;
            const nextIds = draft.ids.filter(id => id !== target.id);
            const nextStart = draft.startId === target.id ? (nextIds[Math.min(pos, nextIds.length - 1)] || nextIds[0]) : draft.startId;
            const nextDone = (draft.manualDone || []).filter(id => id !== target.id);
            const nextSkip = (draft.manualSkipped || []).filter(id => id !== target.id);
            draft = {
              ...draft,
              ids: nextIds,
              startId: nextStart,
              ...(nextDone.length ? { manualDone: nextDone } : {}),
              ...(nextSkip.length ? { manualSkipped: nextSkip } : {}),
            };
            if (!nextDone.length) delete draft.manualDone;
            if (!nextSkip.length) delete draft.manualSkipped;
            const r = draftRows.find(x => x.id === target.id);
            if (r) r.story = { kind: 'side', manual: true, reason: '在顺位队列中手动移入支线' };
            message(`已将「${target.title}」移入支线草稿（未写入），核对后再保存。`);
            edit();
            return;
          }
          if (button.dataset.moveMain !== undefined) {
            const target = visible[Number(button.dataset.moveMain)];
            if (!target || !draft) return;
            const r = draftRows.find(x => x.id === target.id);
            if (r) r.story = { kind: 'main', manual: true, reason: '从支线手动移回主线' };
            draft = chooseScene(draft, r || target, nextId, false);
            message(`已将「${target.title}」移回主线草稿（未写入），核对后再保存。`);
            edit();
            return;
          }
          const row = visible[Number(button.dataset.start ?? button.dataset.insert)];
          if (!row) return;
          const start = button.dataset.start !== undefined;
          draft = chooseScene(draft,row,nextId,start,start && phaseOf(row)==='done');
          query=''; filter='all'; page=Math.floor((draft?.ids.indexOf(row.id)??0)/pageSize);
          message('已更新草稿（未写入），核对后再保存。');
          edit();
          main.scrollTop=0;
        };
      }
      const locate = main.querySelector<HTMLButtonElement>('.oo-locate');
      if (locate) locate.onclick = () => {
        query=search.value=''; filter=select.value='next'; page=0; results(); search.focus();
      };
      let timer: ReturnType<typeof setTimeout> | null = null;
      clearEditTimer = () => { if (timer) { clearTimeout(timer); timer = null; } };
      search.oninput = () => {
        clearEditTimer();
        query=search.value; page=0;
        timer = setTimeout(() => { timer=null; if (dialog.open) results(); }, searchDebounceMs);
      };
      select.onchange = () => {clearEditTimer();filter=select.value;page=0;results();};
      prev.onclick = () => {clearEditTimer();page--;results();};
      after.onclick = () => {clearEditTimer();page++;results();};
      results();
      if (baseline) action('改回按日历参考',()=>confirmation(null));
      if (changed() && (JSON.stringify(draft) !== JSON.stringify(suggested) || rowsChanged())) action('重置未保存草稿',()=>{draft = suggested ? deepClone(suggested) : null; draftRows = deepClone(rows!); query='';filter='all';page=0;message('已恢复最初的草稿。');edit();});
      action(baseline?'核对并保存更改':'核对并启用顺位',()=>confirmation(draft),true).disabled = !draft || !changed();
    }
    edit();
  }
  document.body.append(dialog);
  dialog.showModal();
  void show().catch(error=>message(error instanceof Error ? error.message : String(error),true));
}
