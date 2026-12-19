import {
  buildWorldbookBaseline,
  computeBaselineRestorePlan,
  diffWorldbookBaseline,
  sanitizeWorldbookBaseline,
  validatePackText,
  type BaselineRestorePlan,
  type CanonEngine,
  type PromptMode,
  type WorldbookBaseline,
  type WorldbookDiff,
  type WorldbookRawEntryInput,
} from '../../core';
import { activeWorldProfileId, baseCardKey, cardKey } from './atlas-source';
import { checkpointScope, liveBuild, memoryBinding, post } from './checkpoint';
import {
  buildLoreMutePreset,
  buildLoreReadError,
  classifyLoreEntries,
  extractOriginalSources,
  extractPackSources,
  loadMountedLoreEntries,
  restoreBooksFromBaselinePlan,
  type ClassifiedLoreRow,
} from './lore-manager';
import { policyFor, savePage, scopeKeys } from './prompt-book';
import type { StSettings } from './settings';
import { ctx, type StHost } from './st';
import { detectExtraWrapperTags, parseExcludeTags } from './story';
import { symbol } from './symbol';
import { ensureFeedbackStyle, renderErrorCard } from './ui-feedback';
import { formatProfileLabel, getCardProfileRegistry } from './world-profiles';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type CheckupId =
  | 'worldbook_drift'
  | 'prompt_mode'
  | 'extra_tags'
  | 'player_identity'
  | 'card_bridge'
  | 'sql_atlas_sync'
  | 'lore_mute';

export interface CheckupItem {
  id: CheckupId;
  severity: 'warn' | 'info' | 'ok';
  title: string;
  detail: string;
  actionLabel: string;
  autoFixable: boolean;
  defaultSelected: boolean;
}

export interface CheckupInput {
  promptMode: PromptMode;
  hasStructuredTags: boolean;
  extraWrapperTags: string[];
  playerBound: boolean;
  playerCandidate?: { id: string; name: string } | null;
  hasStatusFields: boolean;
  bridgeConfigured: boolean;
  dbAtlas?: { packHash: string; entities: number; events: number; chars: number; text: string } | null;
  campaignPackHash?: string;
  campaignPackEntities?: number;
  loreRows: readonly ClassifiedLoreRow[];
  loreAppliesOverrides?: boolean;
  worldbookDiff?: WorldbookDiff | null;
}

const esc = (v: unknown) =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

/** Pure deterministic checkup detector (0 model calls; emits 6 legacy items, or 7 when a worldbook baseline exists). */
export function collectCheckupItems(input: CheckupInput): CheckupItem[] {
  const items: CheckupItem[] = [];

  // 0. Optional M19 worldbook baseline drift & swap guard (emitted ONLY when hasBaseline === true)
  const diff = input.worldbookDiff;
  if (diff?.hasBaseline === true) {
    const unreadableNote = diff.unreadableBooks.length
      ? `（另有 ${diff.unreadableBooks.length} 本世界书读取失败，已跳过对比。）`
      : '';
    if (diff.suspectedWorldSwap) {
      const parts: string[] = [
        `原基线停用/移除 ${diff.disabledOrRemoved.length} 条`,
        `新增/新开启 ${diff.addedOrEnabled.length} 条`,
      ];
      if (diff.modified.length > 0) parts.push(`内容改版 ${diff.modified.length} 条`);
      if (diff.missingBooks.length > 0) {
        const preview = diff.missingBooks.slice(0, 3).join('、');
        const more = diff.missingBooks.length > 3 ? ' 等' : '';
        parts.push(`缺少基线书 ${diff.missingBooks.length} 本（${preview}${more}）`);
      }
      items.push({
        id: 'worldbook_drift',
        severity: 'warn',
        title: `疑似世界书已被其他存档切换（变动约 ${Math.round(diff.changeRatio * 100)}%）`,
        detail: `纯本机 0 费用基线对比检测到大规模变动：${parts.join('、')}。若只是其他存档切换了世界书开关，可直接一键恢复本局世界书开关（改写前自动下载备份），或切换/新建世界观档案。${unreadableNote}`,
        actionLabel: '处理世界书串台',
        autoFixable: false,
        defaultSelected: false,
      });
    } else if (diff.changeCount > 0 || diff.missingBooks.length > 0) {
      const missingPart = diff.missingBooks.length
        ? `、未挂载基线书 ${diff.missingBooks.length} 本（${diff.missingBooks.slice(0, 3).join('、')}${diff.missingBooks.length > 3 ? ' 等' : ''}）`
        : '';
      items.push({
        id: 'worldbook_drift',
        severity: 'warn',
        title: `世界书相对本局基线有变动（+${diff.addedOrEnabled.length} / ~${diff.modified.length} / -${diff.disabledOrRemoved.length}）`,
        detail: `纯本机 0 费用基线对比检测到变动（新增/启用 ${diff.addedOrEnabled.length} 条、改版 ${diff.modified.length} 条、停用/移除 ${diff.disabledOrRemoved.length} 条${missingPart}）。可一键增量同步到本局，仅解析变动条目，未变条目 0 费用复用缓存。${unreadableNote}`,
        actionLabel: '一键增量同步到本局',
        autoFixable: false,
        defaultSelected: false,
      });
    } else {
      items.push({
        id: 'worldbook_drift',
        severity: 'ok',
        title: '世界书基线一致（无新增/改版/停用漂移）',
        detail: `当前启用世界书与本局基线完全一致。${unreadableNote}`,
        actionLabel: '',
        autoFixable: false,
        defaultSelected: false,
      });
    }
  }

  // 1. Prompt mode vs structured preset tags
  if (input.hasStructuredTags && input.promptMode === 'legacy') {
    items.push({
      id: 'prompt_mode',
      severity: 'warn',
      title: '正文方案仍为「原版」，但当前聊天含结构化标签',
      detail: '原版方案要求仅输出纯叙事，可能导致正文把状态栏或选项面板丢掉。建议只将当前聊天切换为「协作叙事」，不影响其他角色卡。',
      actionLabel: '将当前聊天切为协作叙事',
      autoFixable: true,
      defaultSelected: true,
    });
  } else {
    items.push({
      id: 'prompt_mode',
      severity: 'ok',
      title: '正文提示词方案已适配',
      detail: input.promptMode === 'guided' ? '当前聊天已启用「协作叙事」方案。' : input.promptMode === 'character' ? '当前聊天使用「角色视角」方案。' : '未检测到结构化预设标签，原版方案适用。',
      actionLabel: '已就绪',
      autoFixable: false,
      defaultSelected: false,
    });
  }

  // 2. Unregistered extra wrapper tags
  if (input.extraWrapperTags.length) {
    const tagList = input.extraWrapperTags.map((t) => `<${t}>`).join('、');
    items.push({
      id: 'extra_tags',
      severity: 'warn',
      title: `检测到 ${input.extraWrapperTags.length} 个未排除的额外包裹标签：${tagList}`,
      detail: '这些非正文区块会原样送入分析模型，增加消耗甚至引发误判。加入当前聊天的「额外忽略标签」后，存档原文不受影响。',
      actionLabel: `忽略 ${input.extraWrapperTags.join(', ')}`,
      autoFixable: true,
      defaultSelected: true,
    });
  } else {
    items.push({
      id: 'extra_tags',
      severity: 'ok',
      title: '额外包裹标签检查通过',
      detail: '最近 5 条回复中没有发现未排除的额外非正文标签。',
      actionLabel: '已就绪',
      autoFixable: false,
      defaultSelected: false,
    });
  }

  // 3. Player identity link
  if (!input.playerBound && input.playerCandidate) {
    items.push({
      id: 'player_identity',
      severity: 'warn',
      title: `发现同名人物「${input.playerCandidate.name}」，尚未设为玩家身份`,
      detail: '把该人物绑定为玩家身份后，人物关系网、资产归属和剧情推演才能统一指向你本人。',
      actionLabel: `绑定「${input.playerCandidate.name}」为玩家身份`,
      autoFixable: true,
      defaultSelected: true,
    });
  } else {
    items.push({
      id: 'player_identity',
      severity: 'ok',
      title: '玩家身份状态正常',
      detail: input.playerBound ? '本局已明确绑定玩家身份。' : '未检测到未绑定的同名候选人物。',
      actionLabel: '已就绪',
      autoFixable: false,
      defaultSelected: false,
    });
  }

  // 4. Card Bridge (MVU / status bar)
  if (input.hasStatusFields && !input.bridgeConfigured) {
    items.push({
      id: 'card_bridge',
      severity: 'info',
      title: '检测到角色卡状态栏/变量字段，尚未配置变量桥接',
      detail: '配置变量桥接后，世界织机可只读读取原卡的资产与状态，避免和原卡重复记账。',
      actionLabel: '打开变量桥接中心',
      autoFixable: false,
      defaultSelected: false,
    });
  } else {
    items.push({
      id: 'card_bridge',
      severity: 'ok',
      title: '原卡变量桥接检查正常',
      detail: input.bridgeConfigured ? '本局已配置原卡变量桥接。' : '最近回复未发现需要桥接的状态栏或变量块。',
      actionLabel: '已就绪',
      autoFixable: false,
      defaultSelected: false,
    });
  }

  // 5. PostgreSQL world_atlas vs bound campaign pack
  if (input.dbAtlas && input.dbAtlas.packHash && input.dbAtlas.packHash !== input.campaignPackHash) {
    const emptyNow = (input.campaignPackEntities ?? 0) <= 1;
    items.push({
      id: 'sql_atlas_sync',
      severity: emptyNow ? 'warn' : 'info',
      title: `SQL 资料库有更新版本（${input.dbAtlas.entities} 实体 / ${input.dbAtlas.events} 历史事件）尚未同步到本局`,
      detail: emptyNow
        ? '当前聊天仍绑定在空包/旧包上，世界线中的原作人物、关系网和记忆检索尚未用上 SQL 资料库里的完整设定。同步前会自动生成备份与差异预览，不改动已游玩记录与原作顺位。'
        : '数据库中该角色卡的资料包哈希与当前聊天不一致，可打开安全差异预览核对后再决定是否同步。',
      actionLabel: '安全备份并同步到本局',
      autoFixable: false,
      defaultSelected: false,
    });
  } else {
    items.push({
      id: 'sql_atlas_sync',
      severity: 'ok',
      title: 'SQL 资料库同步状态正常',
      detail: input.dbAtlas
        ? `当前聊天已与 PostgreSQL 资料库一致（${input.dbAtlas.entities} 实体 / ${input.dbAtlas.events} 事件）。`
        : '本角色卡尚未在 PostgreSQL 资料库中保存资料包（或未启用数据库服务）。',
      actionLabel: '已就绪',
      autoFixable: false,
      defaultSelected: false,
    });
  }

  // 6. Redundant/conflicting worldbook entries
  const hostSupportsLocalMute = input.loreAppliesOverrides !== false;
  const mutePatch = buildLoreMutePreset(input.loreRows, 'story_and_conflict');
  const storyCount = input.loreRows.filter((r) => !r.sourceDisabled && !r.locallyMuted && r.localMuteSupported !== false && r.category === 'story_in_order').length;
  const conflictCount = input.loreRows.filter((r) => !r.sourceDisabled && !r.locallyMuted && r.localMuteSupported !== false && r.category === 'tracker_conflict').length;
  const savedTokens = input.loreRows
    .filter((r) => !r.sourceDisabled && !r.locallyMuted && r.localMuteSupported !== false && (r.category === 'story_in_order' || r.category === 'tracker_conflict'))
    .reduce((sum, r) => sum + r.tokens, 0);
  const embeddedHits = input.loreRows.filter(
    (r) => !r.sourceDisabled && !r.locallyMuted && r.localMuteSupported === false && (r.category === 'story_in_order' || r.category === 'tracker_conflict'),
  );
  if (mutePatch.length > 0 && !hostSupportsLocalMute) {
    const parts: string[] = [];
    if (storyCount) parts.push(`${storyCount} 条已入顺位的原作剧情`);
    if (conflictCount) parts.push(`${conflictCount} 条冲突节点/思路指令`);
    items.push({
      id: 'lore_mute',
      severity: 'warn',
      title: `发现 ${mutePatch.length} 条冲突/冗余世界书条目，但当前酒馆版本过旧不支持本局静默屏蔽`,
      detail: `包含 ${parts.join('、')}（预计每轮占用约 ${savedTokens.toLocaleString('en-US')} Token）。当前酒馆版本过旧，不支持本局静默屏蔽，请更新至最新版酒馆后再启用一键静默屏蔽。`,
      actionLabel: '旧酒馆不支持本局静默屏蔽（请更新酒馆）',
      autoFixable: false,
      defaultSelected: false,
    });
  } else if (mutePatch.length > 0) {
    const parts: string[] = [];
    if (storyCount) parts.push(`${storyCount} 条已入顺位的原作剧情`);
    if (conflictCount) parts.push(`${conflictCount} 条冲突节点/思路指令`);
    const embNote = embeddedHits.length
      ? `（另有 ${embeddedHits.length} 条卡内嵌书冲突/冗余条目暂不支持静默屏蔽，请先在酒馆导入为独立世界书。）`
      : '';
    items.push({
      id: 'lore_mute',
      severity: 'warn',
      title: `发现 ${mutePatch.length} 条可在本局静默屏蔽的世界书条目（预计每轮省约 ${savedTokens.toLocaleString('en-US')} Token）`,
      detail: `包含 ${parts.join('、')}。开启「仅本局静默屏蔽」会保留 MVU/状态栏/文风条目，完全不修改原世界书文件，也不影响其他聊天。${embNote}`,
      actionLabel: `仅本局静默屏蔽这 ${mutePatch.length} 条`,
      autoFixable: true,
      defaultSelected: true,
    });
  } else if (embeddedHits.length > 0) {
    items.push({
      id: 'lore_mute',
      severity: 'warn',
      title: `检测到 ${embeddedHits.length} 条卡内嵌书冲突/冗余条目，请先在酒馆导入为独立世界书`,
      detail: '卡内嵌世界书（〔卡内世界书〕）不经由酒馆世界书扫描钩子下发，暂不支持本局静默屏蔽。请在酒馆角色卡中将其导入为独立世界书后，再执行本局静默屏蔽。',
      actionLabel: '请先在酒馆导入为独立世界书',
      autoFixable: false,
      defaultSelected: false,
    });
  } else {
    const alreadyMuted = input.loreRows.filter((r) => r.locallyMuted).length;
    items.push({
      id: 'lore_mute',
      severity: 'ok',
      title: '世界书条目冲突与冗余检查通过',
      detail: alreadyMuted
        ? `当前已对本局静默屏蔽 ${alreadyMuted} 条冗余/冲突条目，原世界书文件未改动。`
        : '当前生效的世界书中没有检测到冗余顺位剧情或冲突追踪指令。',
      actionLabel: '已就绪',
      autoFixable: false,
      defaultSelected: false,
    });
  }

  return items;
}

export interface CheckupDeps {
  settings: () => StSettings;
  saveSettings: () => void;
  openBridge: () => void;
  openLoreManager: () => void;
  onSyncPack: (text: string, meta?: { profileId?: string; baseline?: WorldbookBaseline }) => void;
  onChanged: () => void;
  openAtlasIncremental?: (opts?: { initialView?: 'profiles'; autoIncremental?: boolean }) => void;
  openProfiles?: () => void;
}

function ensureCheckupStyle() {
  if (typeof document === 'undefined' || document.getElementById('ce-ck-extra-style')) return;
  const st = document.createElement('style');
  st.id = 'ce-ck-extra-style';
  st.textContent = `
#ce-checkup .ce-ck-full{grid-column:1/-1}
#ce-checkup .ce-ck-profile-pill{display:inline-flex;align-items:center;max-width:100%;padding:2px 10px;border-radius:999px;font-size:12px;font-weight:600;line-height:1.4;background:color-mix(in srgb,var(--ce-accent) 16%,var(--ce-card));color:var(--ce-accent);border:1px solid color-mix(in srgb,var(--ce-accent) 42%,var(--ce-line))}
#ce-checkup .ce-ck-card.ce-ck-swap{border-color:color-mix(in srgb,var(--ce-bad) 58%,var(--ce-caution));border-left:4px solid var(--ce-bad);background:color-mix(in srgb,var(--ce-error) 55%,var(--ce-card))}
#ce-checkup .ce-ck-swap .ce-ck-badge{background:color-mix(in srgb,var(--ce-bad) 20%,var(--ce-card));color:var(--ce-bad)}
#ce-checkup .ce-ck-inline-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;width:100%}
#ce-checkup .ce-ck-inline-actions button{flex:0 1 auto;max-width:100%;white-space:normal;text-align:center}
#ce-checkup .ce-ck-confirm{margin-top:6px;padding:12px 14px;border-radius:10px;border:1px solid color-mix(in srgb,var(--ce-bad) 52%,var(--ce-line));background:color-mix(in srgb,var(--ce-panel) 88%,var(--ce-error));display:flex;flex-direction:column;gap:8px}
#ce-checkup .ce-ck-confirm-title{margin:0;font-size:14px;font-weight:700;color:var(--ce-ink)}
#ce-checkup .ce-ck-confirm-counts{display:flex;flex-wrap:wrap;gap:6px 10px;font-size:12.5px;color:var(--ce-ink);font-variant-numeric:tabular-nums}
#ce-checkup .ce-ck-confirm-counts span{padding:2px 8px;border-radius:7px;background:color-mix(in srgb,var(--ce-raised) 82%,var(--ce-panel));border:1px solid var(--ce-line)}
#ce-checkup .ce-ck-confirm-note{margin:0;font-size:12.5px;line-height:1.5;color:var(--ce-muted)}
#ce-checkup .ce-ck-baseline-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px;padding:10px 14px;border-radius:10px;background:color-mix(in srgb,var(--ce-card) 86%,var(--ce-panel));border:1px dashed var(--ce-border);color:var(--ce-muted);font-size:12.5px}
#ce-checkup .ce-ck-baseline-bar button{min-height:34px;padding:6px 12px;font-size:12.5px;flex:0 0 auto}
#ce-checkup .ce-ck-all-ok{grid-column:1/-1;display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px;padding:14px 16px;border-radius:12px;border:1px solid color-mix(in srgb,var(--ce-good) 55%,transparent);border-left:4px solid var(--ce-good);background:color-mix(in srgb,var(--ce-ok) 88%,var(--ce-card))}
#ce-checkup .ce-ck-all-ok-badge{display:inline-flex;align-items:center;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:700;background:color-mix(in srgb,var(--ce-good) 20%,var(--ce-card));color:var(--ce-good);border:1px solid color-mix(in srgb,var(--ce-good) 45%,transparent);white-space:nowrap}
#ce-checkup .ce-ck-all-ok strong{display:block;font-size:15.5px;color:var(--ce-good)}
#ce-checkup .ce-ck-all-ok p{margin:3px 0 0;font-size:13px;color:var(--ce-ink)}
#ce-checkup .ce-ck-skel-head{grid-column:1/-1;padding:10px 14px;border-radius:10px;background:var(--ce-card);border:1px solid var(--ce-line);color:var(--ce-muted);font-size:13px}
#ce-checkup .ce-ck-skel-card{height:120px;border-radius:12px;border:1px solid var(--ce-line);background:linear-gradient(90deg,var(--ce-card) 25%,var(--ce-raised) 50%,var(--ce-card) 75%);background-size:200% 100%;animation:ce-ck-shimmer 1.4s ease infinite}
@keyframes ce-ck-shimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}
@media(max-width:640px){
  #ce-checkup header,#ce-checkup .ce-ck-banner,#ce-checkup .ce-ck-list,#ce-checkup footer{padding-inline:12px}
  #ce-checkup .ce-ck-actions{width:100%}
  #ce-checkup .ce-ck-actions button{flex:1 1 auto}
  #ce-checkup .ce-ck-inline-actions button{flex:1 1 100%;min-height:40px}
  #ce-checkup .ce-ck-baseline-bar button{width:100%;min-height:40px}
}`;
  document.head.appendChild(st);
}

let activeLeaveCheckup: (() => void) | undefined;

export function leaveCheckup() {
  activeLeaveCheckup?.();
  activeLeaveCheckup = undefined;
}

export async function openCheckup(host: StHost, engine: CanonEngine, deps: CheckupDeps): Promise<void> {
  if (document.getElementById('ce-checkup')) return;
  ensureFeedbackStyle();
  ensureCheckupStyle();
  const chatId = host.chatId();
  const d = document.createElement('dialog');
  d.id = 'ce-checkup';
  d.setAttribute('aria-label', '本局一键体检与自修复');
  d.innerHTML = `<header>
    <div class="ce-ck-brand">${symbol('inspect')} 本局一键体检与自修复</div>
    <button type="button" data-ck="close" aria-label="关闭">${symbol('close')}</button>
  </header>
  <div class="ce-ck-banner">纯本机规则体检（0 模型费用）。默认只修改当前聊天配置，不改全局设置、其他存档或原世界书文件。</div>
  <main id="ce-ck-list" class="ce-ck-list"></main>
  <footer>
    <span id="ce-ck-status" role="status"></span>
    <div class="ce-ck-actions">
      <button type="button" data-ck="lore">打开世界书管理</button>
      <button type="button" data-ck="rescan">重新体检</button>
      <button type="button" class="ce-ck-primary" data-ck="apply" disabled>应用所选修复</button>
    </div>
  </footer>`;

  const find = <T extends HTMLElement = HTMLElement>(sel: string) => d.querySelector<T>(sel)!;
  const brandEl = find('.ce-ck-brand');
  const listEl = find('#ce-ck-list');
  const statusEl = find('#ce-ck-status');
  const applyBtn = find<HTMLButtonElement>('[data-ck="apply"]');
  const rescanBtn = find<HTMLButtonElement>('[data-ck="rescan"]');

  type MountedLoreResult = Awaited<ReturnType<typeof loadMountedLoreEntries>>;

  let busy = false;
  let busyMode: '' | 'scan' | 'apply' | 'baseline' | 'restore' = '';
  let disposed = false;
  let scanAc: AbortController | null = null;
  let scanError: unknown = null;
  let applyError: unknown = null;
  let applyErrorTitle = '应用所选修复失败';
  let applyErrorRetryable = true;
  let subsystemErrors: { title: string; err: unknown }[] = [];
  let lastMounted: MountedLoreResult | null = null;
  let lastRawEntries: WorldbookRawEntryInput[] = [];
  let lastWorldDiff: WorldbookDiff | null = null;
  let lastBaseline: WorldbookBaseline | undefined = undefined;
  let pendingRestorePlan: BaselineRestorePlan | null = null;
  let lastScan: {
    items: CheckupItem[];
    extraTags: string[];
    playerCandidate: { id: string; name: string } | null;
    dbAtlas: { packHash: string; entities: number; events: number; chars: number; text: string } | null;
    loreRows: ClassifiedLoreRow[];
    chatKey: string;
  } | null = null;
  const selected = new Set<CheckupId>();

  const resolveProfileInfo = () => {
    try {
      const base = baseCardKey();
      const curCamp = host.getCampaign();
      const explicitProfileId = curCamp?.worldProfileId
        ? curCamp.worldProfileId
        : curCamp && typeof curCamp.storageVersion === 'number' && curCamp.storageVersion > 0
          ? 'default'
          : undefined;
      const activeProfileId = activeWorldProfileId(undefined, explicitProfileId ?? null);
      const registries = deps.settings?.()?.worldProfiles;
      const registry = getCardProfileRegistry(base, registries);
      const label = formatProfileLabel(base, activeProfileId, registries);
      const showPill = registry.profiles.length > 0 || activeProfileId !== 'default';
      return { base, activeProfileId, registry, label, showPill };
    } catch {
      return {
        base: '',
        activeProfileId: 'default',
        registry: { version: 1 as const, profiles: [] },
        label: { name: '默认世界观', missingFromRegistry: false, isDefault: true },
        showPill: false,
      };
    }
  };

  const syncProfilePill = () => {
    const info = resolveProfileInfo();
    const existing = brandEl.querySelector<HTMLElement>('.ce-ck-profile-pill');
    if (!info.showPill) {
      existing?.remove();
      return;
    }
    const pill = existing ?? document.createElement('span');
    pill.className = 'ce-ck-profile-pill';
    pill.textContent = `档案：${info.label.name}`;
    if (!existing) brandEl.appendChild(pill);
  };
  syncProfilePill();

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    scanAc?.abort();
    scanAc = null;
    pendingRestorePlan = null;
    if (activeLeaveCheckup === cleanup) activeLeaveCheckup = undefined;
    try { d.close?.(); } catch { /* ignore */ }
    d.remove();
  };
  activeLeaveCheckup = cleanup;
  d.addEventListener('ce-leave', cleanup);

  const setStatus = (msg: string, bad = false) => {
    statusEl.textContent = msg;
    statusEl.classList.toggle('ce-ck-err', bad);
  };

  function syncApplyButton() {
    if (busy && busyMode === 'apply') {
      applyBtn.disabled = true;
      applyBtn.textContent = '正在应用修复…';
      return;
    }
    const count = [...selected].length;
    const enabled = !!host.getCampaign()?.enabled;
    applyBtn.disabled = busy || !lastScan || count === 0 || !enabled;
    applyBtn.textContent = !enabled
      ? '请先启用世界织机'
      : count
        ? `应用所选修复（${count} 项）`
        : '当前无可自动修复项';
  }

  function setBusy(next: boolean, mode: '' | 'scan' | 'apply' | 'baseline' | 'restore' = '') {
    busy = next;
    busyMode = next ? mode : '';
    const buttons = d.querySelectorAll<HTMLButtonElement>('button');
    const checks = d.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    if (busy) {
      buttons.forEach((b) => { b.disabled = true; });
      checks.forEach((c) => { c.disabled = true; });
      rescanBtn.textContent = busyMode === 'scan' ? '正在体检…' : '重新体检';
      if (busyMode === 'apply') applyBtn.textContent = '正在应用修复…';
      if (busyMode === 'baseline') {
        const capBtn = d.querySelector<HTMLButtonElement>('[data-ck="captureBaseline"]');
        if (capBtn) capBtn.textContent = '正在捕获基线…';
      }
      if (busyMode === 'restore') {
        const cfmBtn = d.querySelector<HTMLButtonElement>('[data-ck="swapRestoreConfirm"]');
        if (cfmBtn) cfmBtn.textContent = '正在备份并恢复…';
      }
      return;
    }
    buttons.forEach((b) => { b.disabled = false; });
    checks.forEach((c) => { c.disabled = false; });
    rescanBtn.textContent = '重新体检';
    const cfmBtn = d.querySelector<HTMLButtonElement>('[data-ck="swapRestoreConfirm"]');
    if (cfmBtn) {
      cfmBtn.textContent = '下载备份并恢复开关';
      if (pendingRestorePlan && !pendingRestorePlan.hasChanges) cfmBtn.disabled = true;
    }
    syncApplyButton();
  }

  function renderLoadingSkeleton() {
    listEl.innerHTML =
      `<div class="ce-ck-skel-head" role="status" aria-live="polite">正在检查当前聊天的正文方案、额外包裹标签、玩家身份、变量桥接、SQL 资料库与世界书（0 模型费用）…</div>` +
      Array.from({ length: 6 }, () => '<div class="ce-ck-skel-card" aria-hidden="true"></div>').join('');
  }

  function renderRestoreConfirm(plan: BaselineRestorePlan): string {
    const notes: string[] = [];
    if (plan.editableBooks.length > 0) {
      const bookSummary = plan.editableBooks
        .map((b) => `${b.book}（重新开启 ${b.enableCount} / 关回外来 ${b.disableCount}）`)
        .join('、');
      notes.push(`将改写的可编辑世界书：${bookSummary}。`);
    } else {
      notes.push('当前没有可直接改写的可编辑世界书开关（变动可能位于卡内嵌书或当前未挂载的基线书中）。');
    }
    if (plan.uneditableBooks.length > 0) {
      const uneditableText = plan.uneditableBooks
        .map((b) => `${b.book}（${b.changeCount} 条）`)
        .join('、');
      notes.push(`不可直接改写（已跳过）：${uneditableText}。`);
    }
    if (plan.missingBooks.length > 0) {
      notes.push(`当前未挂载的基线世界书（需先在酒馆重新挂载）：${plan.missingBooks.join('、')}。`);
    }
    notes.push('恢复前会先为每本受影响的可编辑世界书自动下载 JSON 备份；若备份失败则立即中止，0 写入。');
    const confirmDisabled = !plan.hasChanges || busy ? 'disabled' : '';
    return `<div id="ce-ck-confirm" class="ce-ck-confirm" role="alertdialog" aria-modal="false" aria-labelledby="ce-ck-confirm-title">
      <strong id="ce-ck-confirm-title" class="ce-ck-confirm-title">确认恢复本局世界书开关（先下载备份再写入）</strong>
      <div class="ce-ck-confirm-counts">
        <span>将重新开启 ${plan.totalEnable} 条</span>
        <span>将关回外来 ${plan.totalDisable} 条</span>
        <span>严格保持停用 ${plan.totalKeptDisabled} 条</span>
        <span>跳过未记录 ${plan.totalSkippedUnrecorded} 条</span>
      </div>
      ${notes.map((line) => `<p class="ce-ck-confirm-note">${esc(line)}</p>`).join('')}
      <div class="ce-ck-inline-actions">
        <button type="button" class="ce-ck-primary" data-ck="swapRestoreConfirm" ${confirmDisabled}>下载备份并恢复开关</button>
        <button type="button" data-ck="swapRestoreCancel" ${busy ? 'disabled' : ''}>取消</button>
      </div>
    </div>`;
  }

  function render() {
    if (scanError) {
      listEl.innerHTML = `<div class="ce-ck-full">${renderErrorCard(scanError, {
        titlePrefix: '本局体检异常',
        actions: [{ label: '重新体检', attr: 'data-ck="rescan"', primary: true }],
      })}</div>`;
      syncApplyButton();
      return;
    }
    if (!lastScan) return;
    const topBlocks: string[] = [];
    if (applyError) {
      const errActions = applyErrorRetryable
        ? [
            { label: '重试应用修复', attr: 'data-ck="apply"', primary: true },
            { label: '重新体检', attr: 'data-ck="rescan"' },
          ]
        : [{ label: '重新体检', attr: 'data-ck="rescan"', primary: true }];
      topBlocks.push(
        `<div class="ce-ck-full">${renderErrorCard(applyError, {
          titlePrefix: applyErrorTitle,
          compact: true,
          actions: errActions,
        })}</div>`,
      );
    }
    for (const sub of subsystemErrors) {
      topBlocks.push(
        `<div class="ce-ck-full">${renderErrorCard(sub.err, {
          titlePrefix: sub.title,
          compact: true,
          actions: [{ label: '重新体检', attr: 'data-ck="rescan"', primary: true }],
        })}</div>`,
      );
    }
    const allOk = !applyError && !subsystemErrors.length && lastScan.items.every((it) => it.severity === 'ok');
    if (allOk) {
      const allOkHeading =
        lastScan.items.length === 6
          ? '全部 6 项体检已通过'
          : `全部 ${lastScan.items.length} 项体检已通过`;
      const allOkDesc =
        lastScan.items.length === 6
          ? '当前聊天的正文方案、额外包裹标签、玩家身份、原卡变量桥接、SQL 资料库与世界书均已就绪。'
          : '当前聊天的世界书基线、正文方案、额外包裹标签、玩家身份、原卡变量桥接、SQL 资料库与世界书均已就绪。';
      topBlocks.push(
        `<div class="ce-ck-all-ok" role="status">
          <span class="ce-ck-all-ok-badge">全部通过</span>
          <div>
            <strong>${allOkHeading}</strong>
            <p>${allOkDesc}</p>
          </div>
        </div>`,
      );
    }
    const cardsHtml = lastScan.items
      .map((it) => {
        const isDrift = it.id === 'worldbook_drift';
        const isSwap = isDrift && !!lastWorldDiff?.suspectedWorldSwap;
        const icon = isSwap
          ? '串台预警'
          : it.severity === 'ok'
            ? '已就绪'
            : it.severity === 'warn'
              ? '建议处理'
              : '可选优化';
        const cardClasses = [
          'ce-ck-card',
          `ce-ck-${it.severity}`,
          ...(isDrift ? ['ce-ck-full'] : []),
          ...(isSwap ? ['ce-ck-swap'] : []),
        ].join(' ');

        let control: string;
        if (isDrift) {
          if (isSwap) {
            control = `<div class="ce-ck-inline-actions">
              <button type="button" class="ce-ck-primary" data-ck="swapRestore" ${busy ? 'disabled' : ''}>一键恢复本局世界书开关</button>
              <button type="button" data-ck="swapProfile" ${busy ? 'disabled' : ''}>新建 / 切换世界观档案</button>
              <button type="button" data-ck="swapContinue" ${busy ? 'disabled' : ''}>确认本局有意大改，去增量同步</button>
            </div>`;
          } else if (lastWorldDiff && (lastWorldDiff.changeCount > 0 || lastWorldDiff.missingBooks.length > 0)) {
            control = `<div class="ce-ck-inline-actions">
              <button type="button" class="ce-ck-primary" data-ck="incrementalSync" ${busy ? 'disabled' : ''}>一键增量同步到本局</button>
            </div>`;
          } else {
            control = `<span class="ce-ck-done">${esc(it.actionLabel || '已就绪')}</span>`;
          }
        } else if (it.autoFixable) {
          control = `<label class="ce-ck-pick"><input type="checkbox" data-pick="${it.id}" ${selected.has(it.id) ? 'checked' : ''} ${busy ? 'disabled' : ''}><span>${esc(it.actionLabel)}</span></label>`;
        } else if (it.id === 'card_bridge' && it.severity !== 'ok') {
          control = `<button type="button" data-jump="bridge" ${busy ? 'disabled' : ''}>${esc(it.actionLabel)}</button>`;
        } else if (it.id === 'sql_atlas_sync' && it.severity !== 'ok' && lastScan?.dbAtlas?.text) {
          control = `<button type="button" class="ce-ck-primary" data-jump="sync" ${busy ? 'disabled' : ''}>${esc(it.actionLabel)}</button>`;
        } else {
          control = `<span class="ce-ck-done">${esc(it.actionLabel)}</span>`;
        }

        const confirmHtml = isSwap && pendingRestorePlan ? renderRestoreConfirm(pendingRestorePlan) : '';
        return `<article class="${cardClasses}" data-check-id="${it.id}">
          <div class="ce-ck-head">
            <span class="ce-ck-badge">${icon}</span>
            <strong>${esc(it.title)}</strong>
          </div>
          <p>${esc(it.detail)}</p>
          <div class="ce-ck-foot">${control}</div>
          ${confirmHtml}
        </article>`;
      })
      .join('');

    const curCamp = host.getCampaign();
    const baselineHelperHtml =
      curCamp && !lastBaseline && lastRawEntries.length > 0
        ? `<div class="ce-ck-full ce-ck-baseline-bar">
            <span>本局尚未记录世界书基线快照，捕获后可 0 费用追踪新增、改版与串台变动。</span>
            <button type="button" data-ck="captureBaseline" ${busy ? 'disabled' : ''}>捕获基线快照（0 费用）</button>
          </div>`
        : '';

    listEl.innerHTML = topBlocks.join('') + cardsHtml + baselineHelperHtml;
    syncApplyButton();
  }

  async function scan(preserveApplyStatus = false) {
    scanError = null;
    subsystemErrors = [];
    pendingRestorePlan = null;
    lastMounted = null;
    lastRawEntries = [];
    lastWorldDiff = null;
    lastBaseline = undefined;
    if (!preserveApplyStatus) {
      applyError = null;
      applyErrorTitle = '应用所选修复失败';
      applyErrorRetryable = true;
    }
    syncProfilePill();
    setBusy(true, 'scan');
    renderLoadingSkeleton();
    setStatus('正在体检本局 6 项配置…');
    try {
      const c = ctx();
      const curCamp = host.getCampaign();
      const s = deps.settings();
      const card = c.characters?.[c.characterId];
      const keys = scopeKeys(host.isGroup() ? '' : card?.avatar || '', host.isGroup() ? null : curCamp);
      const trial = !!liveBuild && checkpointScope(host) === liveBuild;
      const policy = policyFor(s.promptBook, keys, trial, curCamp?.workshopPanel?.promptNotes);
      const chatKey = keys.find((k) => k.startsWith('chat-')) || keys.at(-1) || 'global';

      const gmMsgs = [...(c.chat || [])]
        .filter((m: any) => m?.mes && !m.is_user && !m.is_system)
        .slice(-5)
        .map((m: any) => String(m.mes));
      const joined = gmMsgs.join('\n');
      const hasStructuredTags = /<(?:story_scene|status|selection|affinity|story_driver|player_status|UpdateVariable)\b/i.test(joined);
      const hasStatusFields = /<(?:status|player_status|UpdateVariable|JSONPatch|StatusPlaceHolder)\b/i.test(joined);

      const extraSet = new Set<string>();
      for (const m of gmMsgs) {
        for (const tag of detectExtraWrapperTags(m, s.affinityTags, policy)) {
          extraSet.add(tag);
        }
      }
      const extraTags = [...extraSet];

      // Player identity check
      const piView = curCamp?.enabled ? engine.playerIdentityView() : null;
      const playerBound = !!piView?.sourceId;
      const matchedCand = !playerBound ? piView?.candidates.find((cand) => cand.matched) : undefined;
      const playerCandidate = matchedCand ? { id: matchedCand.id, name: matchedCand.name } : null;

      // Bridge check
      const bridgeConfigured = !!(host.cardBridge?.()?.rows?.length);

      // SQL atlas check (read-only)
      let dbAtlas: { packHash: string; entities: number; events: number; chars: number; text: string } | null = null;
      const ck = cardKey();
      if (ck && memoryBinding()) {
        try {
          scanAc?.abort();
          scanAc = new AbortController();
          const res = await post('plugins/canon-memory/atlas', scanAc.signal, { action: 'read', card: ck });
          if (disposed || !d.isConnected || host.chatId() !== chatId) return;
          if (typeof res?.text === 'string' && res.text.trim()) {
            const parsed = validatePackText(res.text);
            if (parsed.ok && parsed.loaded) {
              dbAtlas = {
                packHash: parsed.loaded.hash,
                entities: Math.max(0, parsed.loaded.pack.entities.length - 1),
                events: parsed.loaded.pack.events.length,
                chars: res.text.length,
                text: res.text,
              };
            }
          }
        } catch (err) {
          if (disposed || !d.isConnected || host.chatId() !== chatId) return;
          subsystemErrors.push({ title: 'SQL 资料库读取失败', err });
        }
      }

      // Lorebook check (reuse single loadMountedLoreEntries read for both mute analysis & 0-cost M19 baseline diff)
      const loadedPack = (() => { try { return curCamp ? engine.pack() : null; } catch { return null; } })();
      let loreRows: ClassifiedLoreRow[] = [];
      try {
        const loaded = await loadMountedLoreEntries();
        if (disposed || !d.isConnected || host.chatId() !== chatId) return;
        if (loaded.errors.length) {
          subsystemErrors.push({
            title: '部分世界书读取失败',
            err: buildLoreReadError(
              loaded.errorDetails.length
                ? loaded.errorDetails
                : loaded.errors.map((book) => ({ book, error: new Error(`世界书「${book}」读取失败`) })),
            ),
          });
        }
        loreRows = classifyLoreEntries(loaded.items, {
          originalSources: extractOriginalSources(curCamp?.originalLine),
          packSources: extractPackSources(loadedPack?.pack.sources),
          localOverrides: curCamp?.worldSettings?.overrides,
        });

        const rawEntries: WorldbookRawEntryInput[] = loaded.items.map((row) => ({
          book: row.book,
          uid: row.uid,
          title: row.title,
          keys: row.keys,
          content: row.content,
          enabled: !row.sourceDisabled,
        }));
        lastMounted = loaded;
        lastRawEntries = rawEntries;
        const baseline = sanitizeWorldbookBaseline(curCamp?.worldBaseline);
        lastBaseline = baseline;
        lastWorldDiff = baseline
          ? diffWorldbookBaseline(baseline, rawEntries, {
              currentBooks: loaded.books.map((b) => b.name),
              unreadableBooks: loaded.errors,
            })
          : null;
      } catch (err) {
        if (disposed || !d.isConnected || host.chatId() !== chatId) return;
        subsystemErrors.push({ title: '世界书读取失败', err });
      }

      if (disposed || !d.isConnected || host.chatId() !== chatId) return;
      const items = collectCheckupItems({
        promptMode: policy.mode,
        hasStructuredTags,
        extraWrapperTags: extraTags,
        playerBound,
        playerCandidate,
        hasStatusFields,
        bridgeConfigured,
        dbAtlas,
        campaignPackHash: curCamp?.packHash,
        campaignPackEntities: loadedPack?.pack.entities.length ?? 0,
        loreRows,
        loreAppliesOverrides: host.loreAppliesOverrides !== false && host.lore?.appliesOverrides !== false,
        worldbookDiff: lastWorldDiff,
      });

      selected.clear();
      for (const it of items) {
        if (it.autoFixable && it.defaultSelected) selected.add(it.id);
      }
      lastScan = { items, extraTags, playerCandidate, dbAtlas, loreRows, chatKey };
      const warns = items.filter((i) => i.severity === 'warn').length;
      const infos = items.filter((i) => i.severity === 'info').length;
      if (subsystemErrors.length) {
        setStatus(`体检完成，但有 ${subsystemErrors.length} 项数据读取异常，请查看上方提示。`, true);
      } else if (warns || infos) {
        setStatus(`体检完成：发现 ${warns} 项建议处理、${infos} 项可选优化。`);
      } else {
        setStatus(
          items.length === 6
            ? '全部 6 项体检已通过，当前配置已就绪！'
            : `全部 ${items.length} 项体检已通过，当前配置已就绪！`,
        );
      }
    } catch (e) {
      if (disposed || !d.isConnected) return;
      scanError = e;
      lastScan = null;
      selected.clear();
      setStatus('体检未能完成，请查看原因并点击「重新体检」。', true);
    } finally {
      if (disposed || !d.isConnected) return;
      busy = false;
      busyMode = '';
      render();
      setBusy(false);
    }
  }

  d.addEventListener('change', (e) => {
    if (busy) return;
    const el = e.target as HTMLInputElement;
    if (el.dataset.pick) {
      const id = el.dataset.pick as CheckupId;
      if (el.checked) selected.add(id);
      else selected.delete(id);
      syncApplyButton();
    }
  });

  d.addEventListener('click', async (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!btn || btn.disabled || busy) return;
    if (btn.dataset.jump === 'bridge') {
      if (host.chatId() !== chatId) {
        setStatus('当前聊天已切换，请重新打开体检。', true);
        return;
      }
      cleanup();
      deps.openBridge();
      return;
    }
    if (btn.dataset.jump === 'sync' && lastScan?.dbAtlas?.text) {
      if (host.chatId() !== chatId) {
        setStatus('当前聊天已切换，已中止同步，请在新聊天中重新打开体检。', true);
        return;
      }
      const text = lastScan.dbAtlas.text;
      cleanup();
      deps.onSyncPack(text);
      return;
    }
    const act = btn.dataset.ck;
    if (act === 'close') {
      cleanup();
      return;
    }
    if (act === 'lore') {
      if (host.chatId() !== chatId) {
        setStatus('当前聊天已切换，请重新打开体检。', true);
        return;
      }
      cleanup();
      deps.openLoreManager();
      return;
    }
    if (act === 'rescan') {
      if (host.chatId() !== chatId) {
        setStatus('当前聊天已切换，请重新打开体检。', true);
        return;
      }
      await scan();
      return;
    }
    if (act === 'captureBaseline') {
      const curCamp = host.getCampaign();
      if (host.chatId() !== chatId || !curCamp || !lastMounted || !lastRawEntries.length) {
        setStatus('当前聊天已切换或暂无可捕获的世界书条目，请重新体检。', true);
        return;
      }
      applyError = null;
      applyErrorTitle = '捕获基线快照失败';
      applyErrorRetryable = false;
      setBusy(true, 'baseline');
      setStatus('正在捕获本局世界书基线快照（0 费用）…');
      try {
        const errorBooks = new Set(lastMounted.errors);
        const readableBooks = lastMounted.books
          .map((b) => b.name)
          .filter((name) => !errorBooks.has(name));
        const profileInfo = resolveProfileInfo();
        const baseline = buildWorldbookBaseline({
          profileId: profileInfo.activeProfileId,
          books: readableBooks.length ? readableBooks : lastMounted.books.map((b) => b.name),
          includeDisabled: false,
          extractInitVar: false,
          entries: lastRawEntries,
        });
        await engine.setWorldBaseline(baseline);
        if (disposed || !d.isConnected || host.chatId() !== chatId) return;
        deps.onChanged();
        if (disposed || !d.isConnected || host.chatId() !== chatId) return;
        await scan(true);
        if (!disposed && !scanError) {
          setStatus(`已捕获世界书基线快照（${baseline.books.length} 本书 / ${baseline.entries.length} 条记录，0 费用）。`);
        }
      } catch (err) {
        if (disposed || !d.isConnected) return;
        applyError = err;
        setStatus('捕获世界书基线快照失败，请查看原因。', true);
        busy = false;
        busyMode = '';
        render();
        setBusy(false);
      }
      return;
    }
    if (act === 'incrementalSync') {
      if (host.chatId() !== chatId) {
        setStatus('当前聊天已切换，请重新打开体检。', true);
        return;
      }
      cleanup();
      deps.openAtlasIncremental?.({ autoIncremental: true });
      return;
    }
    if (act === 'swapRestore') {
      if (host.chatId() !== chatId) {
        setStatus('当前聊天已切换，请重新打开体检。', true);
        return;
      }
      if (!lastBaseline || !lastMounted) {
        setStatus('当前未加载基线数据，请点击「重新体检」。', true);
        return;
      }
      const editableBooks = new Set(lastMounted.books.filter((b) => b.editable).map((b) => b.name));
      const currentBooks = lastMounted.books.map((b) => b.name);
      pendingRestorePlan = computeBaselineRestorePlan(lastBaseline, lastRawEntries, editableBooks, {
        currentBooks,
      });
      applyError = null;
      render();
      setStatus(
        pendingRestorePlan.hasChanges
          ? '已生成恢复预览，请核对数量后点击「下载备份并恢复开关」。'
          : '未发现可直接恢复的可编辑世界书开关，请查看上方说明。',
      );
      d.querySelector<HTMLButtonElement>('[data-ck="swapRestoreCancel"]')?.focus?.();
      return;
    }
    if (act === 'swapRestoreCancel') {
      pendingRestorePlan = null;
      render();
      setStatus('已取消恢复本局世界书开关。');
      return;
    }
    if (act === 'swapRestoreConfirm') {
      if (host.chatId() !== chatId) {
        setStatus('当前聊天已切换，已中止恢复，请重新打开体检。', true);
        return;
      }
      if (!pendingRestorePlan || !pendingRestorePlan.hasChanges) {
        setStatus('当前没有可直接恢复的可编辑世界书开关。', true);
        return;
      }
      const plan = pendingRestorePlan;
      applyError = null;
      applyErrorTitle = '恢复世界书开关失败';
      applyErrorRetryable = false;
      setBusy(true, 'restore');
      setStatus('正在下载世界书备份并恢复本局开关，请稍候…');
      try {
        const res = await restoreBooksFromBaselinePlan(plan);
        if (disposed || !d.isConnected || host.chatId() !== chatId) return;
        pendingRestorePlan = null;
        deps.onChanged();
        if (disposed || !d.isConnected || host.chatId() !== chatId) return;
        await scan(true);
        if (!disposed && !scanError) {
          setStatus(
            res.totalUpdated > 0
              ? `已先下载备份并恢复 ${res.restoredBooks.length} 本世界书共 ${res.totalUpdated} 条开关。`
              : '世界书开关已与本局基线一致，未产生写入。',
          );
        }
      } catch (err) {
        if (disposed || !d.isConnected) return;
        applyError = err;
        setStatus('恢复世界书开关未能完成，请查看原因（已保护原书数据）。', true);
        busy = false;
        busyMode = '';
        render();
        setBusy(false);
      }
      return;
    }
    if (act === 'swapProfile') {
      if (host.chatId() !== chatId) {
        setStatus('当前聊天已切换，请重新打开体检。', true);
        return;
      }
      cleanup();
      deps.openProfiles?.();
      return;
    }
    if (act === 'swapContinue') {
      if (host.chatId() !== chatId) {
        setStatus('当前聊天已切换，请重新打开体检。', true);
        return;
      }
      cleanup();
      deps.openAtlasIncremental?.({ autoIncremental: true });
      return;
    }
    if (act === 'apply' && lastScan) {
      const curCamp = host.getCampaign();
      if (host.chatId() !== chatId || !curCamp?.enabled) {
        setStatus('当前聊天已切换或未就绪，请重新打开。', true);
        return;
      }
      if (!selected.size) return;
      applyError = null;
      applyErrorTitle = '应用所选修复失败';
      applyErrorRetryable = true;
      setBusy(true, 'apply');
      setStatus('正在应用所选修复，请稍候…');
      const doneNotes: string[] = [];
      try {
        const s = deps.settings();
        let promptDirty = false;
        const curLayer = structuredClone(s.promptBook?.[lastScan.chatKey]?.current ?? {});

        if (selected.has('prompt_mode')) {
          curLayer.mode = 'guided';
          promptDirty = true;
          doneNotes.push('当前聊天已切为「协作叙事」');
        }
        if (selected.has('extra_tags') && lastScan.extraTags.length) {
          const existing = parseExcludeTags(curLayer.exclude || '', s.affinityTags, curLayer.scene || '', curLayer.status || '').tags;
          const merged = [...new Set([...existing, ...lastScan.extraTags])];
          curLayer.exclude = merged.join(', ');
          promptDirty = true;
          doneNotes.push(`已忽略标签 ${lastScan.extraTags.join(', ')}`);
        }
        if (promptDirty) {
          s.promptBook = savePage(s.promptBook, lastScan.chatKey, curLayer);
          deps.saveSettings();
        }
        if (selected.has('player_identity') && lastScan.playerCandidate) {
          await engine.setPlayerIdentity(lastScan.playerCandidate.id, curCamp);
          if (disposed || !d.isConnected || host.chatId() !== chatId) return;
          doneNotes.push(`已绑定玩家身份「${lastScan.playerCandidate.name}」`);
        }
        if (selected.has('lore_mute')) {
          if (host.loreAppliesOverrides === false || host.lore?.appliesOverrides === false) {
            throw Error('当前酒馆版本过旧，不支持本局静默屏蔽，请更新至最新版酒馆。');
          }
          if (disposed || !d.isConnected || host.chatId() !== chatId) return;
          const patch = buildLoreMutePreset(lastScan.loreRows, 'story_and_conflict');
          if (patch.length) {
            const res = await engine.setLocalLoreDisables(patch);
            if (disposed || !d.isConnected || host.chatId() !== chatId) return;
            doneNotes.push(`已静默屏蔽 ${res.added} 条冗余/冲突世界书条目（原书 0 修改）`);
          }
        }
        if (disposed || !d.isConnected || host.chatId() !== chatId) return;
        deps.onChanged();
        if (disposed || !d.isConnected || host.chatId() !== chatId) return;
        await scan(true);
        if (!disposed && !scanError) {
          setStatus('修复完成：' + (doneNotes.join('；') || '无需更改') + '。');
        }
      } catch (err) {
        if (disposed || !d.isConnected) return;
        applyError = err;
        setStatus('应用修复未能完成，请查看原因并重试。', true);
        busy = false;
        busyMode = '';
        render();
        setBusy(false);
      }
    }
  });

  d.oncancel = (e) => {
    e.preventDefault();
    if (!busy) {
      cleanup();
    }
  };
  document.body.append(d);
  d.showModal();
  await scan();
}
