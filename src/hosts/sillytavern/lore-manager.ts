import {
  LOCAL_LORE_MUTE_REASON,
  type BaselineRestorePlan,
  type CanonEngine,
  type OriginalEvent,
  type WorldOverride,
} from '../../core';
import { booksForCard } from './atlas-source';
import { preprocess } from './atlas-preprocess';
import { estimate } from './prompt-book';
import { ctx, type StHost } from './st';
import { symbol } from './symbol';
import {
  ensureFeedbackStyle,
  renderEmptyState,
  renderErrorCard,
} from './ui-feedback';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type LoreCategory = 'mechanism' | 'story_in_order' | 'tracker_conflict' | 'in_pack' | 'setting';

export const LORE_CATEGORY_LABELS: Record<LoreCategory, string> = {
  mechanism: '机制/变量/文风（建议保留）',
  story_in_order: '已入原作顺位剧情（建议本局屏蔽）',
  tracker_conflict: '冲突节点/思路追踪指令（建议本局屏蔽）',
  in_pack: '已入资料库设定（按需可屏蔽）',
  setting: '常规设定/背景资料',
};

export interface RawLoreItem {
  book: string;
  role: string;
  uid: string | number;
  title: string;
  content: string;
  keys: string[];
  constant: boolean;
  sourceDisabled: boolean;
  editableSource: boolean;
  embedded?: boolean;
}

export interface ClassifiedLoreRow extends RawLoreItem {
  key: string;
  category: LoreCategory;
  categoryLabel: string;
  reason: string;
  locallyMuted: boolean;
  otherOverride: boolean;
  localMuteSupported: boolean;
  chars: number;
  tokens: number;
}

export const EMBEDDED_BOOK_NAME = '〔卡内世界书〕';

/** Embedded character_book entries are not passed to SillyTavern's WORLDINFO_ENTRIES_LOADED hook under a virtual book name. */
export function supportsLocalMute(
  item: Pick<RawLoreItem, 'book' | 'role' | 'editableSource' | 'embedded'>,
): boolean {
  return !(item.embedded || item.role === '内嵌' || item.book === EMBEDDED_BOOK_NAME);
}

export interface SourceTogglePlan {
  affectedBooks: string[];
  byBook: Map<string, Map<string, boolean>>;
  disableCount: number;
  enableCount: number;
}

/**
 * Compute source-book toggle changes from current draft checkboxes.
 * Source-disabled entries (`r.sourceDisabled === true`) are locked in this UI and MUST always be skipped
 * so writing source toggles can never accidentally re-enable originally disabled entries.
 */
export function computeSourceBookTogglePlan(
  rows: readonly ClassifiedLoreRow[],
  draftMuted: ReadonlyMap<string, boolean>,
  editableBooks?: ReadonlySet<string>,
): SourceTogglePlan {
  const byBook = new Map<string, Map<string, boolean>>();
  let disableCount = 0;
  const enableCount = 0;
  for (const r of rows) {
    if (!r.editableSource) continue;
    if (editableBooks && !editableBooks.has(r.book)) continue;
    if (r.sourceDisabled) continue;
    const wantOff = !!draftMuted.get(r.key);
    if (wantOff) {
      if (!byBook.has(r.book)) byBook.set(r.book, new Map());
      byBook.get(r.book)!.set(String(r.uid), true);
      disableCount++;
    }
  }
  return {
    affectedBooks: [...byBook.keys()],
    byBook,
    disableCount,
    enableCount,
  };
}

export type LoreMutePreset = 'story_in_order' | 'tracker_conflict' | 'story_and_conflict' | 'non_mechanism' | 'restore_all';

export interface LoreMutePatchItem {
  book: string;
  uid: string | number;
  title: string;
  content: string;
  disable: boolean;
  reason?: string;
}

const esc = (v: unknown) =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const MVU_PROTECT_RE =
  /\[InitVar\]|\bstat_data\b|\bgetMvuData\b|\bsetMvuData\b|<\s*\/?\s*(?:UpdateVariable|JSONPatch|StatusPlaceHolder|StatusBar|status_current_variable|initvar)\b/i;

const MECHANISM_TITLE_RE =
  /initvar|mvu[_ -]?(?:update|plot|init)|变量更新|变量列表|变量初始化|变量结构|变量格式|状态栏|行动选项|文风|写作风格|叙事风格|排版规则|格式规范|\b(?:status[ _-]?(?:bar|panel|hud|window|box|display|block|widget|format|template|tag|var|variable|update|schema|ui|placeholder)|player[ _-]?status|hud[ _-]?status|(?:action|choice|option|reply)[ _-]?selection|selection[ _-]?(?:bar|panel|menu|box|list|options?|choices?|prompt|format|rules?|tag|ui)|writing[ _-]?style|narrative[ _-]?style|prose[ _-]?style|output[ _-]?format|format(?:ting)?[ _-]?rules?)\b/i;

const MECHANISM_BARE_TITLE_RE = /^\s*(?:[\[【<])?\s*(?:status|selection|options|choices|hud)\s*(?:[\]】>])?\s*$/i;

const MECHANISM_STRUCT_BODY_RE =
  /<\s*\/?\s*(?:status|player_status|selection|options|choices|hud|UpdateVariable|JSONPatch|StatusPlaceHolder|StatusBar)\b|(?:每次回复|每轮回复|输出格式|附带.{0,12}(?:状态栏|选项)|at the end of (?:each|every) (?:reply|response|message)|output format|always (?:include|append|output)\b.{0,30}(?:status|selection|options|choices))/i;

const TRACKER_CONFLICT_TITLE_RE =
  /思路(?:与|和)位置|位置(?:与|和)思路|剧情节点(?:运行|推进|追踪|状态)|剧情进度追踪|节点追踪|story[ _-]?tracker|plot[ _-]?tracker|node[ _-]?tracker/i;

const TRACKER_CONFLICT_BODY_RE =
  /(?:剧情节点(?:运行)?状态|节点(?:完成|推进|跳过)指令|当前所处(?:剧情)?节点|剧情路线追踪|每次回复.*(?:必须|务必|请)?(?:在|于)?.*(?:输出|附带|包裹).{0,40}<(?:silu|weizhi|plot_node|story_node|node_state|route_state|tracker)\b)/i;

const NON_STD_TRACKER_TAG_RE = /<(?:silu|weizhi|plot_node|story_node|node_state|route_state|tracker)\b/i;

/** Parse `${book}|${uid}` source keys referenced by `campaign.originalLine`. */
export function extractOriginalSources(originalLine?: readonly OriginalEvent[] | null): Set<string> {
  const out = new Set<string>();
  for (const row of originalLine || []) {
    const raw = String(row?.source || '').trim();
    if (!raw) continue;
    for (const part of raw.split(/[;\n；|]+/)) {
      const m = part.trim().match(/^(.+?)\s*·\s*#([^\s·]+)/);
      if (m) out.add(`${m[1].trim()}|${m[2].trim()}`);
    }
  }
  return out;
}

/** Parse `${book}|${uid}` source keys referenced by a loaded pack's `sources[].title`. */
export function extractPackSources(sources?: readonly { title?: string }[] | null): Set<string> {
  const out = new Set<string>();
  for (const s of sources || []) {
    const raw = String(s?.title || '').trim();
    if (!raw) continue;
    const m = raw.match(/^(.+?)\s*·\s*#([^\s·]+)/);
    if (m) out.add(`${m[1].trim()}|${m[2].trim()}`);
  }
  return out;
}

/** Generic detector for competing plot-node / tracker prompt rules (never flags MVU/variable mechanics). */
export function isTrackerConflictEntry(title: string, content: string): boolean {
  const t = String(title || '').trim();
  const c = String(content || '');
  if (MVU_PROTECT_RE.test(c) || MVU_PROTECT_RE.test(t)) return false;
  if (TRACKER_CONFLICT_TITLE_RE.test(t)) return true;
  if (TRACKER_CONFLICT_BODY_RE.test(c)) return true;
  if (NON_STD_TRACKER_TAG_RE.test(c) && /(?:输出|包裹|格式|标签|思路|位置|节点|追踪|规则|指令)/.test(t + ' ' + c.slice(0, 600))) {
    return true;
  }
  return false;
}

/** Generic detector for MVU, variable, status bar, action options, or writing-style rules that should stay enabled. */
export function isMechanismEntry(title: string, content: string): boolean {
  const t = String(title || '').trim();
  const c = String(content || '');
  if (MVU_PROTECT_RE.test(c) || MVU_PROTECT_RE.test(t)) return true;
  if (isTrackerConflictEntry(t, c)) return false;
  if (MECHANISM_TITLE_RE.test(t)) return true;
  if (MECHANISM_BARE_TITLE_RE.test(t) && MECHANISM_STRUCT_BODY_RE.test(c)) return true;
  const pre = preprocess(t, c);
  return pre.reason === 'mechanism' || pre.reason === 'format';
}

export interface ClassifyContext {
  originalSources?: ReadonlySet<string>;
  packSources?: ReadonlySet<string>;
  localOverrides?: readonly WorldOverride[];
}

export function classifyLoreEntries(items: readonly RawLoreItem[], info: ClassifyContext = {}): ClassifiedLoreRow[] {
  const orig = info.originalSources || new Set<string>();
  const pack = info.packSources || new Set<string>();
  const overrideMap = new Map<string, WorldOverride>();
  for (const o of info.localOverrides || []) {
    if (o.kind === 'lore' && o.book !== undefined && o.uid !== undefined) {
      overrideMap.set(`${o.book}|${o.uid}`, o);
    }
  }
  return items.map((item) => {
    const key = `${item.book}|${item.uid}`;
    const ov = overrideMap.get(key);
    const locallyMuted = !!ov && ov.action === 'disable';
    const otherOverride = !!ov && ov.action !== 'disable';
    let category: LoreCategory = 'setting';
    let reason = '普通世界观背景或人物/地点设定';
    if (isTrackerConflictEntry(item.title, item.content)) {
      category = 'tracker_conflict';
      reason = '检测到与世界织机冲突的剧情节点/思路位置输出指令，本局屏蔽可减少误判和无用标签';
    } else if (isMechanismEntry(item.title, item.content)) {
      category = 'mechanism';
      reason = '识别为变量/MVU/状态栏/文风等核心机制条目，建议保留开启';
    } else if (orig.has(key)) {
      category = 'story_in_order';
      reason = '已进入本局原作顺位/参考线，可在本局静默屏蔽以节省上下文并避免提前剧透';
    } else if (pack.has(key)) {
      category = 'in_pack';
      reason = '已提取并保存在资料库中，如正文重复占用上下文可按需本局屏蔽';
    }
    return {
      ...item,
      key,
      category,
      categoryLabel: LORE_CATEGORY_LABELS[category],
      reason,
      locallyMuted,
      otherOverride,
      localMuteSupported: supportsLocalMute(item),
      chars: item.content.length,
      tokens: estimate(item.content),
    };
  });
}

export function buildLoreMutePreset(rows: readonly ClassifiedLoreRow[], preset: LoreMutePreset): LoreMutePatchItem[] {
  const out: LoreMutePatchItem[] = [];
  for (const r of rows) {
    if (preset === 'restore_all') {
      if (r.locallyMuted) {
        out.push({ book: r.book, uid: r.uid, title: r.title, content: r.content, disable: false });
      }
      continue;
    }
    if (r.sourceDisabled || r.localMuteSupported === false) continue;
    const match =
      preset === 'story_in_order'
        ? r.category === 'story_in_order'
        : preset === 'tracker_conflict'
          ? r.category === 'tracker_conflict'
          : preset === 'story_and_conflict'
            ? r.category === 'story_in_order' || r.category === 'tracker_conflict'
            : r.category === 'story_in_order' || r.category === 'tracker_conflict' || r.category === 'in_pack';
    if (match && !r.locallyMuted) {
      out.push({
        book: r.book,
        uid: r.uid,
        title: r.title,
        content: r.content,
        disable: true,
        reason: LOCAL_LORE_MUTE_REASON,
      });
    }
  }
  return out;
}

export interface LoreLoadError {
  book: string;
  error: unknown;
}

export function buildLoreReadError(details: readonly LoreLoadError[]): Error {
  const first = details[0]?.error;
  const firstMsg = first instanceof Error ? first.message : String(first ?? '');
  const lines = details.map((d) => {
    const msg = d.error instanceof Error ? d.error.message : String(d.error ?? '读取失败');
    return `「${d.book}」：${msg}`;
  });
  const header = firstMsg ? `${firstMsg}\n` : '';
  const err = new Error(`${header}受影响世界书（${details.length} 本）：\n${lines.join('\n')}`);
  if (first instanceof Error) {
    const extra = first as Error & { status?: number | string; code?: string | number };
    if (extra.status != null) (err as Error & { status?: number | string }).status = extra.status;
    if (extra.code != null) (err as Error & { code?: string | number }).code = extra.code;
  }
  return err;
}

/** Load all entries from worldbooks mounted for the current character/chat (including disabled entries). */
export async function loadMountedLoreEntries(): Promise<{
  card: string;
  title: string;
  books: { name: string; role: string; editable: boolean }[];
  items: RawLoreItem[];
  errors: string[];
  errorDetails: LoreLoadError[];
}> {
  const set = await booksForCard();
  const books: { name: string; role: string; editable: boolean }[] = [];
  const items: RawLoreItem[] = [];
  const errors: string[] = [];
  const errorDetails: LoreLoadError[] = [];
  for (const book of set.books) {
    if (book.role === '角色卡') continue;
    if (book.embedded && !book.selected) continue;
    const editable = !book.embedded;
    books.push({ name: book.name, role: book.role, editable });
    let entries: any;
    try {
      entries = book.embedded ?? (await set.load(book.name))?.entries;
      if (!entries || typeof entries !== 'object') {
        throw new Error(`世界书「${book.name}」返回数据为空或格式无效`);
      }
    } catch (err) {
      errors.push(book.name);
      errorDetails.push({ book: book.name, error: err });
      continue;
    }
    for (const [k, raw] of Object.entries(entries)) {
      const e = raw as any;
      if (!e || typeof e !== 'object') continue;
      const uid = e.uid ?? e.id ?? k;
      const title = String(e.comment || e.name || `#${uid}`).slice(0, 120);
      const content = typeof e.content === 'string' ? e.content.replace(/\r\n?/g, '\n') : '';
      const keys = Array.isArray(e.key)
        ? e.key.filter((x: unknown): x is string => typeof x === 'string' && !!x.trim())
        : Array.isArray(e.keys)
          ? e.keys.filter((x: unknown): x is string => typeof x === 'string' && !!x.trim())
          : [];
      items.push({
        book: book.name,
        role: book.role,
        uid,
        title,
        content,
        keys,
        constant: !!e.constant,
        sourceDisabled: !!(e.disable || e.enabled === false),
        editableSource: editable,
        embedded: !!book.embedded,
      });
    }
  }
  return { card: set.card, title: set.title, books, items, errors, errorDetails };
}

/** Advanced optional source-book toggle writer (only called after explicit user backup + confirmation). */
export async function applySourceBookToggles(
  bookName: string,
  changes: ReadonlyMap<string, boolean>,
  opts?: {
    beforeSave?: (backupJson: string) => void | Promise<void>;
    load?: (name: string) => Promise<any>;
    save?: (name: string, data: any, immediate?: boolean) => Promise<unknown>;
  },
): Promise<{ updated: number; backupJson: string }> {
  let load = opts?.load;
  let save = opts?.save;
  if (!load || !save) {
    const c = ctx();
    let wi: any = {};
    try {
      const url = '/scripts/world-info.js';
      wi = await import(/* @vite-ignore */ url);
    } catch { /* fallback to ctx */ }
    load ??= c.loadWorldInfo || wi.loadWorldInfo;
    save ??= c.saveWorldInfo || wi.saveWorldInfo;
  }
  if (!load || !save) throw Error('当前酒馆未提供世界书写入接口（saveWorldInfo），无法直接修改原世界书。');
  const data = await load(bookName);
  if (!data || typeof data !== 'object' || !data.entries) throw Error(`无法读取世界书「${bookName}」。`);
  const backupJson = JSON.stringify(data, null, 2);
  const pending: { entry: any; wantDisable: boolean }[] = [];
  for (const [k, raw] of Object.entries(data.entries)) {
    const e = raw as any;
    if (!e || typeof e !== 'object') continue;
    const uid = String(e.uid ?? e.id ?? k);
    if (!changes.has(uid)) continue;
    const wantDisable = !!changes.get(uid);
    const curDisabled = !!(e.disable || e.enabled === false);
    if (curDisabled !== wantDisable) {
      pending.push({ entry: e, wantDisable });
    }
  }
  if (pending.length > 0) {
    await opts?.beforeSave?.(backupJson);
    for (const { entry, wantDisable } of pending) {
      entry.disable = wantDisable;
      if ('enabled' in entry) entry.enabled = !wantDisable;
    }
    await save(bookName, data, true);
  }
  return { updated: pending.length, backupJson };
}

export function downloadJson(filename: string, text: string): void {
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/**
 * Restore editable worldbooks to a BaselineRestorePlan with guaranteed backup-before-write per book.
 * Only iterates `plan.editableBooks` with `changes.size > 0`; stops immediately if any backup or write fails.
 */
export async function restoreBooksFromBaselinePlan(
  plan: BaselineRestorePlan,
  opts?: {
    onBackup?: (bookName: string, backupJson: string) => void | Promise<void>;
    applyToggles?: typeof applySourceBookToggles;
  },
): Promise<{ restoredBooks: string[]; totalUpdated: number }> {
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const onBackup =
    opts?.onBackup ??
    ((bookName: string, backupJson: string) => {
      if (typeof document === 'undefined') {
        throw new Error('当前环境不支持自动下载世界书备份，请显式提供备份回调（onBackup）后再改写原世界书。');
      }
      const safeName = bookName.replace(/[\\/:*?"<>|]+/g, '_');
      downloadJson(`${safeName}.backup-${ts}.json`, backupJson);
    });
  const applyToggles = opts?.applyToggles ?? applySourceBookToggles;
  const restoredBooks: string[] = [];
  let totalUpdated = 0;
  for (const b of plan.editableBooks) {
    if (!b.changes.size) continue;
    const res = await applyToggles(b.book, b.changes, {
      beforeSave: (json) => onBackup(b.book, json),
    });
    if (res.updated > 0) {
      restoredBooks.push(b.book);
      totalUpdated += res.updated;
    }
  }
  return { restoredBooks, totalUpdated };
}

function ensureLoreManagerStyle() {
  if (typeof document === 'undefined' || document.getElementById('ce-lm-extra-style')) return;
  const st = document.createElement('style');
  st.id = 'ce-lm-extra-style';
  st.textContent = `
#ce-lore-manager .ce-lm-body{flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden}
#ce-lore-manager .ce-lm-feedback:empty,#ce-lore-manager .ce-lm-danger-err:empty{display:none}
#ce-lore-manager .ce-lm-feedback{padding:10px 18px 0}
#ce-lore-manager .ce-lm-danger-err{margin-top:8px}
#ce-lore-manager .ce-lm-filters select{max-width:100%}
#ce-lore-manager .ce-lm-loading{display:flex;flex-direction:column;gap:10px;padding:8px 0}
#ce-lore-manager .ce-lm-loading-note{color:var(--ce-muted);font-size:13px;padding:4px 2px}
#ce-lore-manager .ce-lm-skel{height:68px;border-radius:11px;border:1px solid var(--ce-line);background:linear-gradient(90deg,var(--ce-card) 25%,var(--ce-raised) 50%,var(--ce-card) 75%);background-size:200% 100%;animation:ce-lm-shimmer 1.4s ease infinite}
@keyframes ce-lm-shimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}
#ce-lore-manager .ce-lm-confirm-layer{position:absolute;inset:0;z-index:20;background:#070b14dc;backdrop-filter:blur(4px);display:grid;place-items:center;padding:14px}
#ce-lore-manager .ce-lm-confirm-layer[hidden]{display:none!important}
#ce-lore-manager .ce-lm-confirm-card{width:min(540px,100%);max-height:calc(100% - 16px);overflow:auto;display:flex;flex-direction:column;gap:12px;background:var(--ce-panel);border:1px solid #8a4a3a;border-radius:14px;padding:18px;box-shadow:0 20px 60px #0009}
#ce-lore-manager .ce-lm-confirm-card h3{margin:0;font-size:17px;color:var(--ce-bad)}
#ce-lore-manager .ce-lm-confirm-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px}
#ce-lore-manager .ce-lm-confirm-stat{background:var(--ce-card);border:1px solid var(--ce-line);border-radius:10px;padding:8px 10px;font-size:12px;color:var(--ce-muted)}
#ce-lore-manager .ce-lm-confirm-stat b{display:block;font-size:16px;color:var(--ce-ink);margin-top:2px;font-variant-numeric:tabular-nums}
#ce-lore-manager .ce-lm-confirm-books{padding:9px 12px;background:var(--ce-control);border:1px solid var(--ce-line);border-radius:9px;font-size:13px;color:var(--ce-ink);max-height:130px;overflow:auto;white-space:pre-wrap}
#ce-lore-manager .ce-lm-confirm-warn{padding:10px 12px;border-radius:9px;background:#36221b;border:1px solid #7a4533;color:#ffd9be;font-size:13px;line-height:1.55}
#ce-lore-manager .ce-lm-confirm-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:10px;margin-top:4px}
#ce-lore-manager button.ce-lm-danger-confirm{background:var(--ce-error);color:var(--ce-bad);border-color:#9e4b5a;font-weight:700}
#ce-lore-manager button.ce-lm-danger-confirm:hover:not(:disabled){background:#572b38;border-color:var(--ce-bad)}
@media(max-width:720px){
  #ce-lore-manager header,#ce-lore-manager .ce-lm-banner,#ce-lore-manager .ce-lm-summary,#ce-lore-manager .ce-lm-presets,#ce-lore-manager .ce-lm-filters,#ce-lore-manager .ce-lm-list,#ce-lore-manager .ce-lm-pager,#ce-lore-manager .ce-lm-danger,#ce-lore-manager footer,#ce-lore-manager .ce-lm-feedback{padding-inline:12px}
  #ce-lore-manager header{padding-block:8px}
  #ce-lore-manager .ce-lm-banner,#ce-lore-manager .ce-lm-summary{padding-block:6px;font-size:12px;gap:3px 10px}
  #ce-lore-manager .ce-lm-body{display:block;overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch}
  #ce-lore-manager .ce-lm-list{flex:none;overflow:visible;min-height:280px}
  #ce-lore-manager .ce-lm-presets{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;padding-block:8px}
  #ce-lore-manager .ce-lm-presets button{font-size:12px;min-height:36px;padding:5px 8px}
  #ce-lore-manager .ce-lm-filters{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;padding-block:8px}
  #ce-lore-manager .ce-lm-filters select,#ce-lore-manager .ce-lm-filters input{width:100%;min-height:36px;padding:6px 8px;font-size:13px}
  #ce-lore-manager footer{padding-block:8px;gap:6px}
  #ce-lore-manager .ce-lm-confirm-actions button{flex:1 1 140px}
}`;
  document.head.appendChild(st);
}

let activeLeaveLoreManager: (() => void) | undefined;

export function leaveLoreManager() {
  activeLeaveLoreManager?.();
  activeLeaveLoreManager = undefined;
}

export async function openLoreManager(
  host: StHost,
  engine: CanonEngine,
  opts?: { onChanged?: () => void },
): Promise<void> {
  if (document.getElementById('ce-lore-manager')) return;
  ensureFeedbackStyle();
  ensureLoreManagerStyle();
  const chatId = host.chatId();
  const hostSupportsLocalMute = () =>
    host.loreAppliesOverrides !== false && host.lore?.appliesOverrides !== false;
  const d = document.createElement('dialog');
  d.id = 'ce-lore-manager';
  d.setAttribute('aria-label', '世界书批量管理');
  const bannerHtml = hostSupportsLocalMute()
    ? '<strong>安全默认：仅在本局静默屏蔽</strong> —— 不会改写磁盘上的原世界书文件，不影响其他聊天、分支或世界解析中心（解析中心可勾选「临时包含已停用条目」）。'
    : '<strong>当前酒馆版本过旧，不支持本局静默屏蔽，请更新至最新版酒馆。</strong>仅可查看条目分类或谨慎使用下方高级原书开关。';
  d.innerHTML = `<header>
    <div class="ce-lm-brand">${symbol('recall')} 世界书批量管理 <small id="ce-lm-sub"></small></div>
    <button type="button" data-lm="close" aria-label="关闭">${symbol('close')}</button>
  </header>
  <div class="ce-lm-body">
  <div class="ce-lm-banner${hostSupportsLocalMute() ? '' : ' ce-lm-err'}" role="note">
    ${bannerHtml}
  </div>
  <div class="ce-lm-summary" id="ce-lm-summary">正在扫描当前角色挂载的世界书…</div>
  <div class="ce-lm-presets">
    <button type="button" data-preset="story_in_order">屏蔽已入顺位剧情</button>
    <button type="button" data-preset="tracker_conflict">屏蔽冲突节点指令</button>
    <button type="button" data-preset="non_mechanism" title="仅勾选已入顺位剧情、冲突节点指令与已入资料库设定，自动保留常规设定与 MVU/文风条目">屏蔽已入库与冲突（保设定/MVU）</button>
    <button type="button" data-preset="restore_all">恢复全部本局屏蔽</button>
  </div>
  <div class="ce-lm-filters">
    <select id="ce-lm-book" aria-label="筛选世界书"><option value="">全部世界书</option></select>
    <select id="ce-lm-cat" aria-label="筛选分类">
      <option value="">全部分类</option>
      <option value="story_in_order">已入顺位剧情</option>
      <option value="tracker_conflict">冲突节点/思路指令</option>
      <option value="mechanism">机制/变量/文风</option>
      <option value="in_pack">已入资料库设定</option>
      <option value="setting">常规设定/背景</option>
    </select>
    <select id="ce-lm-state" aria-label="筛选状态">
      <option value="">全部状态</option>
      <option value="active">本局生效中</option>
      <option value="muted">本局已静默屏蔽</option>
      <option value="source_off">原书已停用</option>
    </select>
    <input type="search" id="ce-lm-q" aria-label="搜索条目" placeholder="搜索标题、关键词或正文…">
  </div>
  <div class="ce-lm-feedback" id="ce-lm-feedback"></div>
  <main class="ce-lm-list" id="ce-lm-list"></main>
  <div class="ce-lm-pager">
    <button type="button" data-lm="prev">上一页</button>
    <small id="ce-lm-page"></small>
    <button type="button" data-lm="next">下一页</button>
  </div>
  <details class="ce-lm-danger">
    <summary>高级：改写原世界书文件开关（谨慎 · 会影响所有使用该书的聊天）</summary>
    <p>上方勾选默认仅用于「本局静默屏蔽」（不改磁盘文件）。若执行下方「写入原世界书开关」，仅会把当前已勾选的原书开启条目永久设为停用，不会开启任何原书原本已停用的条目。改写原书前必须先导出 JSON 备份。</p>
    <div class="ce-lm-danger-row">
      <button type="button" data-lm="backup-source">1. 导出受影响原书备份</button>
      <button type="button" data-lm="write-source" disabled>2. 写入原世界书开关</button>
    </div>
    <small id="ce-lm-danger-status"></small>
    <div class="ce-lm-danger-err" id="ce-lm-danger-err"></div>
  </details>
  </div>
  <footer>
    <span id="ce-lm-status" role="status"></span>
    <div class="ce-lm-actions">
      <button type="button" data-lm="close">关闭</button>
      <button type="button" class="ce-lm-primary" data-lm="save" ${hostSupportsLocalMute() && host.getCampaign()?.enabled ? '' : 'disabled'}>保存本局屏蔽设置</button>
    </div>
  </footer>
  <div class="ce-lm-confirm-layer" id="ce-lm-confirm" role="alertdialog" aria-modal="true" aria-labelledby="ce-lm-confirm-title" hidden>
    <div class="ce-lm-confirm-card">
      <h3 id="ce-lm-confirm-title">确认改写原世界书开关</h3>
      <div class="ce-lm-confirm-stats" id="ce-lm-confirm-stats"></div>
      <div>
        <small style="color:var(--ce-muted)">受影响世界书：</small>
        <div class="ce-lm-confirm-books" id="ce-lm-confirm-books"></div>
      </div>
      <div class="ce-lm-confirm-warn" id="ce-lm-confirm-warn"></div>
      <div class="ce-lm-confirm-actions">
        <button type="button" data-lm="confirm-cancel">取消</button>
        <button type="button" class="ce-lm-danger-confirm" data-lm="confirm-write">确认改写原书开关</button>
      </div>
    </div>
  </div>`;

  const find = <T extends HTMLElement = HTMLElement>(sel: string) => d.querySelector<T>(sel)!;
  const listEl = find('#ce-lm-list');
  const statusEl = find('#ce-lm-status');
  const summaryEl = find('#ce-lm-summary');
  const feedbackEl = find('#ce-lm-feedback');
  const bookSel = find<HTMLSelectElement>('#ce-lm-book');
  const catSel = find<HTMLSelectElement>('#ce-lm-cat');
  const stateSel = find<HTMLSelectElement>('#ce-lm-state');
  const qInput = find<HTMLInputElement>('#ce-lm-q');
  const saveBtn = find<HTMLButtonElement>('[data-lm="save"]');
  const backupSourceBtn = find<HTMLButtonElement>('[data-lm="backup-source"]');
  const writeSourceBtn = find<HTMLButtonElement>('[data-lm="write-source"]');
  const dangerStatus = find('#ce-lm-danger-status');
  const dangerErrEl = find('#ce-lm-danger-err');
  const confirmLayer = find('#ce-lm-confirm');
  const confirmStatsEl = find('#ce-lm-confirm-stats');
  const confirmBooksEl = find('#ce-lm-confirm-books');
  const confirmWarnEl = find('#ce-lm-confirm-warn');
  const confirmCancelBtn = find<HTMLButtonElement>('[data-lm="confirm-cancel"]');
  const confirmWriteBtn = find<HTMLButtonElement>('[data-lm="confirm-write"]');

  let rows: ClassifiedLoreRow[] = [];
  let bookMeta: { name: string; role: string; editable: boolean }[] = [];
  const draftMuted = new Map<string, boolean>();
  let backedUp = false;
  let backedUpBooks: string[] = [];
  let pendingWrite: { byBook: Map<string, Map<string, boolean>>; disableCount: number; enableCount: number } | null = null;
  let loadError: unknown = null;
  let partialBookErrors: LoreLoadError[] = [];
  let page = 0;
  let busy = false;
  let busyKind: '' | 'load' | 'save' | 'backup' | 'write' = '';
  let disposed = false;
  const PAGE_SIZE = 80;

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    pendingWrite = null;
    if (activeLeaveLoreManager === cleanup) activeLeaveLoreManager = undefined;
    try { d.close?.(); } catch { /* ignore */ }
    d.remove();
  };
  activeLeaveLoreManager = cleanup;
  d.addEventListener('ce-leave', cleanup);

  const setStatus = (msg: string, bad = false) => {
    statusEl.textContent = msg;
    statusEl.classList.toggle('ce-lm-err', bad);
  };

  const diffCounts = () => {
    let add = 0, remove = 0;
    for (const r of rows) {
      if (!r.localMuteSupported && !r.locallyMuted) continue;
      const want = !!draftMuted.get(r.key);
      if (want && !r.locallyMuted) add++;
      else if (!want && r.locallyMuted) remove++;
    }
    return { add, remove };
  };

  function setConfirmOpen(open: boolean) {
    confirmLayer.hidden = !open;
    for (const child of Array.from(d.children)) {
      if (child !== confirmLayer) (child as HTMLElement).inert = open;
    }
    if (!open) pendingWrite = null;
    else confirmCancelBtn.focus();
  }

  function syncControls() {
    const allButtons = d.querySelectorAll<HTMLButtonElement>('button');
    const allInputs = d.querySelectorAll<HTMLInputElement | HTMLSelectElement>('select, input');
    if (busy) {
      allButtons.forEach((b) => { b.disabled = true; });
      allInputs.forEach((el) => { el.disabled = true; });
      if (busyKind === 'save') saveBtn.textContent = '正在保存本局屏蔽…';
      if (busyKind === 'backup') backupSourceBtn.textContent = '正在导出原书备份…';
      if (busyKind === 'write') {
        writeSourceBtn.textContent = '正在写入原世界书…';
        confirmWriteBtn.textContent = '正在写入原世界书…';
      }
      return;
    }
    allButtons.forEach((b) => { b.disabled = false; });
    allInputs.forEach((el) => { el.disabled = false; });
    backupSourceBtn.textContent = '1. 导出受影响原书备份';
    writeSourceBtn.textContent = '2. 写入原世界书开关';
    confirmWriteBtn.textContent = '确认改写原书开关';
    writeSourceBtn.disabled = !backedUp;
    for (const cb of listEl.querySelectorAll<HTMLInputElement>('input[type="checkbox"][data-key]')) {
      const row = rows.find((r) => r.key === cb.dataset.key);
      if (row) cb.disabled = (row.sourceDisabled || !row.localMuteSupported) && !cb.checked;
    }
    const listLen = filteredRows().length;
    const pages = Math.max(1, Math.ceil(listLen / PAGE_SIZE));
    find<HTMLButtonElement>('[data-lm="prev"]').disabled = page <= 0 || listLen === 0;
    find<HTMLButtonElement>('[data-lm="next"]').disabled = page + 1 >= pages || listLen === 0;
    renderSummary();
  }

  function setBusy(next: boolean, kind: '' | 'load' | 'save' | 'backup' | 'write' = '') {
    busy = next;
    busyKind = next ? kind : '';
    syncControls();
  }

  function renderSummary() {
    const curCamp = host.getCampaign();
    const activeCount = rows.filter((r) => !r.sourceDisabled).length;
    const sourceOffCount = rows.length - activeCount;
    const embeddedCount = rows.filter((r) => !r.localMuteSupported).length;
    let mutedCount = 0, savedChars = 0, savedTokens = 0;
    const catCounts: Record<LoreCategory, number> = {
      story_in_order: 0, tracker_conflict: 0, mechanism: 0, in_pack: 0, setting: 0,
    };
    for (const r of rows) {
      catCounts[r.category]++;
      if (!r.sourceDisabled && r.localMuteSupported && draftMuted.get(r.key)) {
        mutedCount++;
        savedChars += r.chars;
        savedTokens += r.tokens;
      }
    }
    const { add, remove } = diffCounts();
    summaryEl.innerHTML = [
      `<span>共 <b>${rows.length}</b> 条（原书开启 ${activeCount} · 原书停用 ${sourceOffCount}）</span>`,
      `<span>本局静默屏蔽 <b>${mutedCount}</b> 条 · 预计每轮省约 <b>${savedTokens.toLocaleString('en-US')}</b> Token（${savedChars.toLocaleString('en-US')} 字）</span>`,
      `<span>顺位剧情 ${catCounts.story_in_order} · 冲突指令 ${catCounts.tracker_conflict} · 机制保护 ${catCounts.mechanism}</span>`,
      ...(embeddedCount
        ? [`<span>含 <b>${embeddedCount}</b> 条卡内嵌书（暂不支持静默屏蔽，需先在酒馆导入为独立世界书）</span>`]
        : []),
    ].join('');
    if (busy && busyKind === 'save') {
      saveBtn.disabled = true;
      saveBtn.textContent = '正在保存本局屏蔽…';
      return;
    }
    if (!hostSupportsLocalMute()) {
      saveBtn.disabled = true;
      saveBtn.textContent = '当前酒馆版本过旧，不支持本局静默屏蔽';
    } else if (!curCamp?.enabled) {
      saveBtn.disabled = true;
      saveBtn.textContent = '请先在聊天中启用世界织机';
    } else {
      saveBtn.disabled = busy || (add === 0 && remove === 0);
      saveBtn.textContent =
        add || remove ? `保存本局屏蔽设置（+${add} / -${remove}）` : '本局屏蔽已同步（无未保存更改）';
    }
  }

  function hasActiveFilters() {
    return !!(bookSel.value || catSel.value || stateSel.value || qInput.value.trim());
  }

  function filteredRows() {
    const b = bookSel.value;
    const cat = catSel.value;
    const st = stateSel.value;
    const q = qInput.value.trim().toLowerCase();
    return rows.filter((r) => {
      if (b && r.book !== b) return false;
      if (cat && r.category !== cat) return false;
      const muted = !!draftMuted.get(r.key);
      if (st === 'active' && (r.sourceDisabled || muted)) return false;
      if (st === 'muted' && !muted) return false;
      if (st === 'source_off' && !r.sourceDisabled) return false;
      if (q && !`${r.title} ${r.book} #${r.uid} ${r.keys.join(' ')} ${r.content.slice(0, 600)}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }

  function renderList() {
    renderSummary();
    if (loadError) {
      find('#ce-lm-page').textContent = '扫描失败';
      find<HTMLButtonElement>('[data-lm="prev"]').disabled = true;
      find<HTMLButtonElement>('[data-lm="next"]').disabled = true;
      listEl.innerHTML = renderErrorCard(loadError, {
        titlePrefix: '世界书读取失败',
        actions: [{ label: '重新扫描世界书', attr: 'data-lm="reload"', primary: true }],
      });
      return;
    }
    const list = filteredRows();
    const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    page = Math.max(0, Math.min(page, pages - 1));
    find('#ce-lm-page').textContent = `第 ${page + 1} / ${pages} 页 · 当前筛选 ${list.length} 条`;
    find<HTMLButtonElement>('[data-lm="prev"]').disabled = busy || page <= 0 || list.length === 0;
    find<HTMLButtonElement>('[data-lm="next"]').disabled = busy || page + 1 >= pages || list.length === 0;
    const slice = list.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    if (!slice.length) {
      if (rows.length === 0) {
        listEl.innerHTML = renderEmptyState({
          title: '当前角色未挂载可用世界书条目',
          desc: '未检测到绑定到当前角色或聊天的世界书条目。如果刚切换了角色或绑定了新世界书，可重新扫描。',
          icon: 'recall',
          actions: [{ label: '重新扫描世界书', attr: 'data-lm="reload"', primary: true }],
        });
      } else {
        listEl.innerHTML = renderEmptyState({
          title: '没有符合筛选条件的世界书条目',
          desc: hasActiveFilters()
            ? '当前世界书、分类、状态或搜索关键词组合下暂无匹配条目，可一键清空筛选恢复完整列表。'
            : '当前列表中没有可展示的世界书条目。',
          icon: 'recall',
          actions: [{ label: '清空筛选条件', attr: 'data-lm="clear-filters"', primary: true }],
        });
      }
      return;
    }
    const partialHtml = partialBookErrors.length
      ? renderErrorCard(buildLoreReadError(partialBookErrors), {
          titlePrefix: `部分世界书读取失败（已成功 ${Math.max(0, bookMeta.length - partialBookErrors.length)} / ${bookMeta.length} 本）`,
          compact: true,
          actions: [{ label: '重新扫描世界书', attr: 'data-lm="reload"', primary: true }],
        })
      : '';
    listEl.innerHTML =
      partialHtml +
      slice
        .map((r) => {
          const checked = !!draftMuted.get(r.key);
          const badgeClass = `ce-lm-tag ce-lm-tag-${r.category}`;
          const stateBadge = !r.localMuteSupported
            ? `<span class="ce-lm-state ce-lm-off">${r.sourceDisabled ? '原书已停用 · 卡内嵌书' : '卡内嵌书暂不支持静默屏蔽'}</span>`
            : r.sourceDisabled
              ? '<span class="ce-lm-state ce-lm-off">原书已停用</span>'
              : checked
                ? '<span class="ce-lm-state ce-lm-muted">本局已屏蔽</span>'
                : '<span class="ce-lm-state ce-lm-on">本局生效中</span>';
          const snippet = r.content.slice(0, 260) + (r.content.length > 260 ? '…' : '');
          const lockCheck = busy || ((r.sourceDisabled || !r.localMuteSupported) && !checked);
          return `<article class="ce-lm-item ${checked ? 'is-muted' : ''} ${r.sourceDisabled || !r.localMuteSupported ? 'is-off' : ''}">
          <label class="ce-lm-check">
            <input type="checkbox" data-key="${esc(r.key)}" ${checked ? 'checked' : ''} ${lockCheck ? 'disabled' : ''}>
            <span class="ce-lm-title"><b>${esc(r.title)}</b> <small>${esc(r.book)} · #${esc(r.uid)}${r.constant ? ' · 常驻' : ''}</small></span>
          </label>
          <div class="ce-lm-meta">
            <span class="${badgeClass}">${esc(r.categoryLabel)}</span>
            ${stateBadge}
            <small>${r.chars} 字 · 约 ${r.tokens} Token</small>
          </div>
          <details class="ce-lm-preview"><summary>查看正文摘录与判断理由</summary>
            <small>${esc(r.reason)}${r.keys.length ? ' · 触发词：' + esc(r.keys.slice(0, 8).join('、')) : ''}</small>
            <pre>${esc(snippet || '（空条目）')}</pre>
          </details>
        </article>`;
        })
        .join('');
  }

  async function loadData() {
    loadError = null;
    partialBookErrors = [];
    feedbackEl.innerHTML = '';
    dangerErrEl.innerHTML = '';
    setBusy(true, 'load');
    summaryEl.textContent = '正在扫描当前角色挂载的世界书…';
    listEl.innerHTML = `<div class="ce-lm-loading" role="status" aria-live="polite">
      <div class="ce-lm-loading-note">正在读取并分类当前角色挂载的世界书条目，请稍候…</div>
      <div class="ce-lm-skel"></div>
      <div class="ce-lm-skel"></div>
      <div class="ce-lm-skel"></div>
    </div>`;
    setStatus('正在扫描世界书…');
    try {
      const loaded = await loadMountedLoreEntries();
      if (disposed || !d.isConnected) return;
      bookMeta = loaded.books;
      const curCamp = host.getCampaign();
      const origSources = extractOriginalSources(curCamp?.originalLine);
      const packSources = extractPackSources((() => { try { return curCamp ? engine.pack().pack.sources : undefined; } catch { return undefined; } })());
      rows = classifyLoreEntries(loaded.items, {
        originalSources: origSources,
        packSources,
        localOverrides: curCamp?.worldSettings?.overrides,
      });
      draftMuted.clear();
      for (const r of rows) draftMuted.set(r.key, r.locallyMuted);
      backedUp = false;
      backedUpBooks = [];
      find('#ce-lm-sub').textContent = `${loaded.title} · ${loaded.books.length} 本世界书`;
      const prevBook = bookSel.value;
      bookSel.innerHTML =
        '<option value="">全部世界书</option>' +
        loaded.books.map((b) => `<option value="${esc(b.name)}">${esc(b.name)}（${esc(b.role)}）</option>`).join('');
      if (prevBook && loaded.books.some((b) => b.name === prevBook)) bookSel.value = prevBook;

      if (loaded.errors.length && rows.length === 0) {
        loadError = buildLoreReadError(
          loaded.errorDetails.length
            ? loaded.errorDetails
            : loaded.errors.map((book) => ({ book, error: new Error(`世界书「${book}」读取失败`) })),
        );
        setStatus('世界书读取失败，请点击「重新扫描世界书」重试。', true);
      } else if (loaded.errors.length) {
        partialBookErrors = loaded.errorDetails.length
          ? [...loaded.errorDetails]
          : loaded.errors.map((book) => ({ book, error: new Error(`世界书「${book}」读取失败`) }));
        setStatus(`已加载 ${rows.length} 条，另有 ${loaded.errors.length} 本世界书读取失败。`, true);
      } else if (!hostSupportsLocalMute()) {
        setStatus('当前酒馆版本过旧，不支持本局静默屏蔽，请更新至最新版酒馆。', true);
      } else {
        setStatus(
          curCamp?.enabled
            ? '已就绪：勾选后点击「保存本局屏蔽设置」即可生效，不改原世界书文件。'
            : '当前聊天未启用世界织机，仅可查看分类或使用下方高级原书开关。',
        );
      }
    } catch (e) {
      if (disposed || !d.isConnected) return;
      loadError = e;
      rows = [];
      setStatus('世界书扫描失败，请查看原因并重试。', true);
      summaryEl.textContent = '无法读取当前角色挂载的世界书。';
    } finally {
      if (disposed || !d.isConnected) return;
      busy = false;
      busyKind = '';
      renderList();
      syncControls();
    }
  }

  d.addEventListener('change', (e) => {
    if (busy) return;
    const el = e.target as HTMLElement;
    if (el instanceof HTMLInputElement && el.dataset.key) {
      const row = rows.find((r) => r.key === el.dataset.key);
      if (row && !row.localMuteSupported && el.checked) {
        el.checked = false;
        setStatus('卡内嵌书暂不支持静默屏蔽，请先在酒馆角色卡中导入为独立世界书。', true);
        return;
      }
      draftMuted.set(el.dataset.key, el.checked);
      backedUp = false;
      backedUpBooks = [];
      writeSourceBtn.disabled = true;
      renderSummary();
      const item = el.closest('.ce-lm-item');
      if (item) {
        item.classList.toggle('is-muted', el.checked);
        const st = item.querySelector('.ce-lm-state');
        if (st && !item.classList.contains('is-off')) {
          st.textContent = el.checked ? '本局已屏蔽' : '本局生效中';
          st.className = 'ce-lm-state ' + (el.checked ? 'ce-lm-muted' : 'ce-lm-on');
        }
      }
      return;
    }
    if (el === bookSel || el === catSel || el === stateSel) {
      page = 0;
      renderList();
    }
  });

  qInput.addEventListener('input', () => {
    if (busy) return;
    page = 0;
    renderList();
  });

  d.addEventListener('click', async (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!btn || btn.disabled || busy) return;
    if (btn.dataset.preset) {
      const preset = btn.dataset.preset as LoreMutePreset;
      feedbackEl.innerHTML = '';
      if (preset === 'restore_all') {
        for (const r of rows) draftMuted.set(r.key, false);
        setStatus('已在草稿中取消全部本局屏蔽，请点击「保存本局屏蔽设置」生效。');
      } else {
        const patch = buildLoreMutePreset(rows, preset);
        for (const p of patch) draftMuted.set(`${p.book}|${p.uid}`, p.disable);
        const totalChecked = rows.filter((r) => !r.sourceDisabled && r.localMuteSupported && draftMuted.get(r.key)).length;
        setStatus(
          patch.length
            ? `已勾选 ${patch.length} 条新增屏蔽（当前共选 ${totalChecked} 条），请点击「保存本局屏蔽设置」生效。`
            : preset === 'non_mechanism'
              ? `未发现新增的已入库/顺位/冲突条目（常规设定与 MVU/文风已自动保留；当前共选 ${totalChecked} 条）。`
              : `符合该预设的条目均已在勾选列表中（当前共选 ${totalChecked} 条）。`,
        );
      }
      backedUp = false;
      backedUpBooks = [];
      writeSourceBtn.disabled = true;
      renderList();
      return;
    }
    const act = btn.dataset.lm;
    if (!act) return;
    if (act === 'close') {
      cleanup();
      return;
    }
    if (act === 'reload') {
      await loadData();
      return;
    }
    if (act === 'clear-filters') {
      bookSel.value = '';
      catSel.value = '';
      stateSel.value = '';
      qInput.value = '';
      page = 0;
      renderList();
      setStatus('已清空全部筛选条件。');
      return;
    }
    if (act === 'prev') {
      page = Math.max(0, page - 1);
      renderList();
      listEl.scrollTop = 0;
      return;
    }
    if (act === 'next') {
      page++;
      renderList();
      listEl.scrollTop = 0;
      return;
    }
    if (act === 'save') {
      feedbackEl.innerHTML = '';
      if (!hostSupportsLocalMute()) {
        setStatus('当前酒馆版本过旧，不支持本局静默屏蔽，请更新至最新版酒馆。', true);
        return;
      }
      if (host.chatId() !== chatId || !host.getCampaign()?.enabled) {
        setStatus('当前聊天已切换或未绑定，请重新打开。', true);
        return;
      }
      const patch: LoreMutePatchItem[] = [];
      for (const r of rows) {
        const want = !!draftMuted.get(r.key);
        if (!r.localMuteSupported && want) continue;
        if (want !== r.locallyMuted) {
          patch.push({
            book: r.book,
            uid: r.uid,
            title: r.title,
            content: r.content,
            disable: want,
            reason: LOCAL_LORE_MUTE_REASON,
          });
        }
      }
      if (!patch.length) return;
      setBusy(true, 'save');
      setStatus('正在保存本局静默屏蔽设置…');
      try {
        const res = await engine.setLocalLoreDisables(patch);
        if (disposed || !d.isConnected) return;
        for (const r of rows) {
          if (!r.localMuteSupported && draftMuted.get(r.key)) continue;
          r.locallyMuted = !!draftMuted.get(r.key);
        }
        feedbackEl.innerHTML = '';
        setStatus(
          `已保存：新增屏蔽 ${res.added} 条、恢复 ${res.removed} 条，本局共静默屏蔽 ${res.total} 条（原世界书文件 0 修改）。`,
        );
        opts?.onChanged?.();
      } catch (err) {
        if (disposed || !d.isConnected) return;
        setStatus('保存本局屏蔽设置失败，请查看原因并重试。', true);
        feedbackEl.innerHTML = renderErrorCard(err, {
          titlePrefix: '保存本局屏蔽设置失败',
          compact: true,
          actions: [
            { label: '重试保存设置', attr: 'data-lm="save"', primary: true },
            { label: '重新扫描世界书', attr: 'data-lm="reload"' },
          ],
        });
      } finally {
        if (disposed || !d.isConnected) return;
        setBusy(false);
        renderList();
      }
      return;
    }
    if (act === 'backup-source') {
      dangerErrEl.innerHTML = '';
      if (host.chatId() !== chatId) {
        dangerStatus.textContent = '当前聊天已切换，请重新打开世界书批量管理。';
        return;
      }
      const editableBooks = new Set(bookMeta.filter((b) => b.editable).map((b) => b.name));
      const plan = computeSourceBookTogglePlan(rows, draftMuted, editableBooks);
      if (!plan.affectedBooks.length) {
        dangerStatus.textContent = '当前没有需要写入原世界书关闭的活跃条目（原书原本已停用的条目不会被开启），无需备份或改写。';
        return;
      }
      setBusy(true, 'backup');
      dangerStatus.textContent = '正在读取并导出受影响的原世界书备份…';
      try {
        const c = ctx();
        let wi: any = {};
        try {
          const url = '/scripts/world-info.js';
          wi = await import(/* @vite-ignore */ url);
        } catch { /* fallback */ }
        const load = c.loadWorldInfo || wi.loadWorldInfo;
        if (!load) throw Error('未检测到世界书读取接口。');
        const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const list = plan.affectedBooks;
        for (const name of list) {
          const data = await load(name);
          if (disposed || !d.isConnected) return;
          downloadJson(`${name}.backup-${ts}.json`, JSON.stringify(data, null, 2));
        }
        backedUp = true;
        backedUpBooks = list;
        dangerStatus.textContent = `已导出 ${list.length} 本原世界书备份（${list.join('、')}），现在可以执行第 2 步。`;
      } catch (err) {
        if (disposed || !d.isConnected) return;
        dangerStatus.textContent = '原世界书备份导出失败，未修改原书。';
        dangerErrEl.innerHTML = renderErrorCard(err, {
          titlePrefix: '导出原世界书备份失败',
          compact: true,
          actions: [
            { label: '重试导出备份', attr: 'data-lm="backup-source"', primary: true },
            { label: '重新扫描世界书', attr: 'data-lm="reload"' },
          ],
        });
      } finally {
        if (disposed || !d.isConnected) return;
        setBusy(false);
      }
      return;
    }
    if (act === 'write-source') {
      dangerErrEl.innerHTML = '';
      if (host.chatId() !== chatId) {
        dangerStatus.textContent = '当前聊天已切换，请重新打开世界书批量管理。';
        return;
      }
      if (!backedUp) {
        dangerStatus.textContent = '请先点击第 1 步导出原世界书备份。';
        return;
      }
      const editableBooks = new Set(bookMeta.filter((b) => b.editable).map((b) => b.name));
      const plan = computeSourceBookTogglePlan(rows, draftMuted, editableBooks);
      const { byBook, disableCount, enableCount } = plan;
      if (!byBook.size) {
        dangerStatus.textContent = '没有需要改写的原世界书活跃条目（原书已停用条目将保持停用）。';
        return;
      }
      const bookNames = plan.affectedBooks;
      const totalChanges = disableCount + enableCount;
      pendingWrite = { byBook, disableCount, enableCount };
      confirmStatsEl.innerHTML = [
        `<div class="ce-lm-confirm-stat"><span>受影响世界书</span><b>${bookNames.length} 本</b></div>`,
        `<div class="ce-lm-confirm-stat"><span>计划改写条目</span><b>共 ${totalChanges} 条</b></div>`,
        `<div class="ce-lm-confirm-stat"><span>关闭 / 开启明细</span><b>关 ${disableCount} · 开 ${enableCount}</b></div>`,
      ].join('');
      confirmBooksEl.textContent = bookNames
        .map((name) => `${name}（关闭 ${byBook.get(name)!.size} 条活跃条目）`)
        .join('\n');
      const allBackedUp = bookNames.every((n) => backedUpBooks.includes(n));
      confirmWarnEl.innerHTML = allBackedUp
        ? `<strong>备份校验通过：</strong>已为上述 ${bookNames.length} 本世界书导出本地 JSON 备份。此操作只会将已勾选的活跃条目在原世界书文件中设为停用（原书原本已停用的条目保持停用不变），会影响所有挂载这些世界书的聊天。`
        : `<strong>备份校验提醒：</strong>请确认已妥善保存原世界书 JSON 备份。此操作只会将已勾选的活跃条目在原世界书文件中设为停用（原书原本已停用的条目保持停用不变），会影响所有挂载这些世界书的聊天。`;
      setConfirmOpen(true);
      return;
    }
    if (act === 'confirm-cancel') {
      setConfirmOpen(false);
      dangerStatus.textContent = '已取消改写原世界书，原文件未做任何修改。';
      return;
    }
    if (act === 'confirm-write') {
      if (host.chatId() !== chatId) {
        setConfirmOpen(false);
        dangerStatus.textContent = '当前聊天已切换，已中止写入原世界书。';
        return;
      }
      const target = pendingWrite;
      if (!target || !target.byBook.size) {
        setConfirmOpen(false);
        return;
      }
      dangerErrEl.innerHTML = '';
      setBusy(true, 'write');
      dangerStatus.textContent = '正在改写原世界书开关，请勿关闭窗口…';
      try {
        let total = 0;
        for (const [bookName, map] of target.byBook) {
          const res = await applySourceBookToggles(bookName, map);
          total += res.updated;
        }
        if (disposed || !d.isConnected) return;
        backedUp = false;
        backedUpBooks = [];
        setConfirmOpen(false);
        dangerStatus.textContent = `已改写 ${target.byBook.size} 本原世界书共 ${total} 条开关。`;
        setBusy(false);
        await loadData();
        opts?.onChanged?.();
      } catch (err) {
        if (disposed || !d.isConnected) return;
        setConfirmOpen(false);
        dangerStatus.textContent = '写入原世界书失败，请核对备份并重试。';
        dangerErrEl.innerHTML = renderErrorCard(err, {
          titlePrefix: '改写原世界书开关失败',
          compact: true,
          actions: [{ label: '重新扫描世界书', attr: 'data-lm="reload"', primary: true }],
        });
        setBusy(false);
      }
      return;
    }
  });

  d.oncancel = (e) => {
    e.preventDefault();
    if (busy) return;
    if (!confirmLayer.hidden) {
      setConfirmOpen(false);
      dangerStatus.textContent = '已取消改写原世界书，原文件未做任何修改。';
      return;
    }
    cleanup();
  };
  document.body.append(d);
  d.showModal();
  await loadData();
}
