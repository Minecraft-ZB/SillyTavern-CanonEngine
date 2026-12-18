import {
  amountText,
  assetActions,
  assetState,
  authority,
  debtParties,
  visibleLedger,
  type AssetActor,
  type AssetOperation,
  type Assets,
  type CardBridge,
  type Hold,
  type Obligation,
} from '../../core';
import type { Draft } from './workshop-data';
import type { AssetTask } from './workshop-assets';
import { ctx } from './st';
import { readAssetReference, type AssetReference } from './asset-reference';
import {
  INITVAR_LIMITS,
  selectInitVarOps,
  sniffInitVarAssets,
  type InitVarAssetCandidate,
  type InitVarAssetProposal,
  type InitVarCandidateKind,
  type InitVarRawEntry,
} from './atlas-initvar';

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

type Action = keyof typeof assetActions;
type LoanMode = 'internal' | 'ext_out' | 'ext_in';
type RecipMode = 'internal' | 'external' | 'none';

const types: Record<string, string> = { person: '人物', organization: '组织', place: '地点' };
const tabs = ['物品', '装备', '账户', '借贷', '流水'];
const btn = (code: string, text: string, cls = '') =>
  `<button type="button" class="${cls}" data-asset="${esc(code)}">${esc(text)}</button>`;
const option = (id: string, label: string, selected = false) =>
  `<option value="${esc(id)}" ${selected ? 'selected' : ''}>${esc(label)}</option>`;
const title = (a: AssetActor) => a.name + ' · ' + (a.player ? '玩家' : (a.local ? '本局' : '原作') + (types[a.kind] || ''));

const MONEY_ONLY_OPS: readonly Action[] = [
  'open', 'income', 'expense', 'transfer', 'loan', 'borrow', 'repay', 'forgive', 'hold_money',
];
const ITEM_ONLY_OPS: readonly Action[] = [
  'register', 'equip', 'unequip', 'move', 'change', 'give', 'lend', 'return', 'consume', 'hold_item',
];
const BOTH_DOMAIN_OPS: readonly Action[] = ['buy', 'sell'];

export type AssetView = { actor: string; tab: number; edit?: string; holdsOnly?: boolean };

export interface AssetRenderOptions {
  initVarEntries?: readonly InitVarRawEntry[];
  initVarProposal?: InitVarAssetProposal;
  onNotice?: (msg: string, error?: boolean) => void;
}

/** Return open holds involving `actorId` as owner, recipient target, or source/destination purse owner. */
export function actorOpenHolds(s: Assets, actorId: string): Hold[] {
  return s.holds.filter(h => {
    if (h.status !== 'open') return false;
    if (h.owner === actorId || h.target === actorId) return true;
    if (h.kind === 'money') {
      const src = s.accounts.find(a => a.id === h.account);
      const dst = h.dest ? s.accounts.find(a => a.id === h.dest) : undefined;
      if (src?.owner === actorId || dst?.owner === actorId) return true;
    }
    return false;
  });
}

/**
 * Determine whether a hold can be settled in one click directly into `[data-review]`.
 * Returns the ready-to-stage `settle_hold` operation, or `null` if the user must pick a recipient/purse in the form.
 */
export function quickSettleHoldOp(s: Assets, h: Hold): AssetOperation | null {
  if (h.status !== 'open') return null;
  if (h.kind === 'item') {
    if (h.target || h.counterparty) return { op: 'settle_hold', hold: h.id };
    return null;
  }
  if (h.counterparty) return { op: 'settle_hold', hold: h.id };
  if (h.dest) return { op: 'settle_hold', hold: h.id, dest: h.dest };
  if (h.target) {
    const matching = s.accounts.filter(a => a.owner === h.target && a.currency === h.currency && a.id !== h.account);
    if (matching.length === 1) return { op: 'settle_hold', hold: h.id, dest: matching[0].id };
    return null;
  }
  return null;
}

/** Determine whether an asset action is blocked by `CardBridge` authority for the given actor and optional hold ID. */
export function isActionBlockedByBridge(
  action: Action,
  s: Pick<Assets, 'holds'>,
  bridge: CardBridge | undefined,
  actorId: string,
  playerId?: string,
  holdId?: string,
): boolean {
  if (!bridge || (playerId && actorId !== playerId)) return false;
  if (BOTH_DOMAIN_OPS.includes(action)) return !!(bridge.money || bridge.items);
  if (MONEY_ONLY_OPS.includes(action)) return !!bridge.money;
  if (ITEM_ONLY_OPS.includes(action)) return !!bridge.items;
  if (action === 'settle_hold' || action === 'cancel_hold') {
    if (bridge.money && bridge.items) return true;
    if (holdId) {
      const found = s.holds.find(h => h.id === holdId);
      const kind = found ? found.kind : holdId.startsWith('hm') ? 'money' : holdId.startsWith('hi') ? 'item' : undefined;
      if (kind === 'money') return !!bridge.money;
      if (kind === 'item') return !!bridge.items;
    }
    return false;
  }
  return false;
}

const INITVAR_GROUPS: readonly { kind: InitVarCandidateKind; label: string }[] = [
  { kind: 'purse', label: '账户' },
  { kind: 'item', label: '物品' },
  { kind: 'gear', label: '装备' },
  { kind: 'debt', label: '外部初始债务' },
];

export function renderAssets(
  root: HTMLElement,
  draft: Draft,
  view: AssetView,
  undo: boolean,
  stage: (o: AssetOperation | AssetOperation[], why?: string) => void,
  ask: (actor: AssetActor, task: AssetTask) => void,
  back: () => void,
  opts?: AssetRenderOptions,
) {
  const actors = draft.actors;
  const bridge = draft.bridge;
  const player = actors.find(a => a.player)?.id;
  const rawState = assetState(draft.data);
  const s = visibleLedger(rawState, bridge, player, draft.identitySource);
  const names = new Map(actors.map(a => [a.id, a.name]));
  const who = (id: string) => names.get(id) || id;
  const byId = (id: string) => s.items.find(x => x.id === id);
  const byAcc = (id: string) => s.accounts.find(a => a.id === id);
  const accTitle = (id: string) => {
    const a = byAcc(id);
    return a ? who(a.owner) + ' · ' + a.name + ' ' + amountText(a.cents) + ' ' + a.currency : id;
  };
  const people = (filter: string, selected: string, choices = actors) => {
    const q = filter.trim().toLowerCase();
    const matched = choices.filter(a => [title(a), a.id].join(' ').toLowerCase().includes(q));
    const list = q || !matched.some(a => a.local) ? matched : matched.filter(a => a.local || a.id === selected);
    return list.map(a => option(a.id, title(a), a.id === selected)).join('');
  };
  const kinds = [
    ['person', '人物'],
    ['organization', '组织'],
    ['place', '地点'],
  ] as const;
  const directory = (filter: string, kind: string) => {
    const q = filter.trim().toLowerCase();
    const entries = actors.filter(a => !q || [title(a), a.id].join(' ').toLowerCase().includes(q));
    return kinds
      .map(([id, label]) => {
        const list = entries.filter(a => (a.player ? 'person' : a.kind) === id);
        if (!list.length || (kind && kind !== id)) return '';
        return (
          '<optgroup label="' +
          label +
          ' · ' +
          list.length +
          '">' +
          list.map(a => option(a.id, title(a), a.id === view.actor)).join('') +
          '</optgroup>'
        );
      })
      .join('');
  };

  const anchor = draft.entries.slice().reverse().find(x => x.role !== 'system') ?? draft.entries[0];
  const tabAction: Action[] = ['register', 'equip', 'open', 'loan', 'register'];
  let act: Action = tabAction[view.tab] || 'register';
  let chosen = '';
  let loanMode: LoanMode = 'internal';
  let recipMode: RecipMode = 'internal';
  let cancelHoldId = '';
  let initVarOpen = false;
  const proposalCache = new Map<string, InitVarAssetProposal | null>();
  const initVarSelectedByActor = new Map<string, Set<string>>();

  const actor = () => actors.find(a => a.id === view.actor) || actors[0];
  if (!actors.length) {
    root.textContent = '本局没有可登记的人物、组织或地点。';
    return;
  }
  view.actor = actor().id;

  const proposalFor = (a: AssetActor): InitVarAssetProposal | null => {
    if (opts?.initVarProposal && opts.initVarProposal.actorId === a.id) {
      return opts.initVarProposal;
    }
    if (!opts?.initVarEntries?.length) return null;
    if (proposalCache.has(a.id)) return proposalCache.get(a.id)!;
    const p = sniffInitVarAssets(opts.initVarEntries, {
      actor: a,
      player,
      state: rawState,
      bridge,
      identitySource: draft.identitySource,
    });
    proposalCache.set(a.id, p);
    return p;
  };

  const selectedSetFor = (p: InitVarAssetProposal): Set<string> => {
    let set = initVarSelectedByActor.get(p.actorId);
    if (!set) {
      set = new Set(p.candidates.filter(c => c.defaultSelected && !c.blockedByBridge).map(c => c.id));
      initVarSelectedByActor.set(p.actorId, set);
    }
    return set;
  };

  const rechecks = (draft.data.assetJournal || []).flatMap((b, i) => {
    const source = draft.entries.find(e => e.messageId === b.anchor.messageId && e.variantId === b.anchor.variantId);
    return source && source.contentHash !== b.anchor.contentHash ? [{ id: b.id, batch: i + 1, source }] : [];
  });
  const warnings = () =>
    s.issues.map(m => '<div class="as-warn">' + esc(m) + '</div>').join('') +
    rechecks
      .map(
        ({ id, batch, source }) =>
          '<details><summary>核对第 ' +
          batch +
          ' 批 · #' +
          source.index +
          ' 当前原文</summary><article class="as-line">' +
          esc(source.text) +
          '</article>' +
          btn('recheck:' + id, '预演恢复第 ' + batch + ' 批') +
          '</details>',
      )
      .join('') +
    (s.inactive ? '<div class="quiet">其他回复或已移除楼层的 ' + s.inactive + ' 批记录未计入。</div>' : '');

  const rootEl = <T extends HTMLElement = HTMLElement>(q: string) => root.querySelector<T>(q)!;
  const inv = () => s.items.filter(x => [x.owner, x.holder].includes(view.actor));
  const wallets = () => s.accounts.filter(x => x.owner === view.actor);
  const debts = () =>
    s.debts.filter(d => {
      if (!d.remaining) return false;
      const p = debtParties(s, d, who);
      return p.lenderId === view.actor || p.borrowerId === view.actor;
    });
  const openHolds = () => actorOpenHolds(s, view.actor);
  const history = () => s.history.filter(x => x.people.includes(view.actor)).reverse();
  const blocked = (action: Action, hid?: string) => isActionBlockedByBridge(action, s, bridge, view.actor, player, hid);

  const picker = (name: string, label: string, list: string, optional = false) =>
    `<label>${label}<select name="${name}" aria-label="${label}" ${optional ? '' : 'required'}>${list || '<option value="">暂无可选项</option>'}</select></label>`;
  const input = (k: string, label: string, placeholder = '', value = '', optional = false, mode = 'text') =>
    `<label>${label}<input name="${k}" aria-label="${label}" inputmode="${mode}" autocomplete="off" maxlength="${k === 'note' ? 300 : k === 'terms' ? 200 : 100}" placeholder="${placeholder}" value="${esc(value)}" ${optional ? '' : 'required'}></label>`;
  const record = (heading: string, body: string, action = '', tag = '') =>
    `<article class="as-line"><div class="row spread"><b>${esc(heading)}</b><span class="accent as-num">${esc(tag)}</span></div><div class="as-sub">${esc(body)}</div>${action ? '<div class="row">' + action + '</div>' : ''}</article>`;

  const debtOptionLabel = (d: Obligation) => {
    const p = debtParties(s, d, who);
    return `${p.borrowerName} 欠 ${p.lenderName}${p.isExternal ? '（外部）' : ''} · 待还 ${amountText(d.remaining)}${p.currency ? ' ' + p.currency : ''}`;
  };

  const holdRecipientLabel = (h: Hold): { label: string; external: boolean } => {
    if (h.counterparty) return { label: h.counterparty, external: true };
    if (h.kind === 'money' && h.dest) {
      const dst = byAcc(h.dest);
      return { label: dst ? `${who(dst.owner)} · ${dst.name}` : h.dest, external: false };
    }
    if (h.target) return { label: who(h.target), external: false };
    return { label: '待指定接收方', external: false };
  };

  const holdOptionLabel = (h: Hold) => {
    const recip = holdRecipientLabel(h);
    const what = h.kind === 'money' ? `${amountText(h.cents)} ${h.currency}` : `${h.name} × ${h.count}`;
    return `[${h.kind === 'money' ? '资金' : '物品'}] ${what} · ${who(h.owner)} → ${recip.label}${h.reason ? ' · ' + h.reason : ''}`;
  };

  const holdCardHtml = (h: Hold) => {
    const isMoney = h.kind === 'money';
    const badge = isMoney
      ? '<span class="as-hold-badge as-hold-money">资金暂扣</span>'
      : '<span class="as-hold-badge as-hold-item">物品暂扣</span>';
    const amount = isMoney
      ? `${amountText(h.cents)} ${h.currency}`
      : `${h.name} × ${h.count}${h.unique ? '〔' + h.unique + '〕' : ''}`;
    const recip = holdRecipientLabel(h);
    const extBadge = recip.external ? '<span class="as-badge-ext">外部对象</span>' : '';
    const sourceText = isMoney
      ? `来源账户：${byAcc(h.account)?.name || h.account}`
      : `原位置：${h.location || '随身'}${h.condition ? ' · ' + h.condition : ''}`;
    const reasonText = h.reason ? `事由：${h.reason}` : '';
    const subParts = [sourceText, reasonText].filter(Boolean);
    const canCancelInline = cancelHoldId === h.id;
    const cancelInline = canCancelInline
      ? `<div class="as-hold-cancel-inline" data-hold-cancel-box="${esc(h.id)}">
          <input type="text" data-hold-cancel-reason="${esc(h.id)}" maxlength="100" autocomplete="off" placeholder="退回原因（选填）" aria-label="退回原因">
          ${btn('hold-cancel-go:' + h.id, '预演退回', 'warm')}
          ${btn('hold-cancel-close:' + h.id, '取消')}
        </div>`
      : '';
    const settleDisabled = blocked('settle_hold', h.id);
    const cancelDisabled = blocked('cancel_hold', h.id);
    const settleBtn = `<button type="button" class="pill as-hold-settle" data-asset="${esc('hold-settle:' + h.id)}" ${settleDisabled ? 'disabled' : ''}>签收成交</button>`;
    const rejectBtn = `<button type="button" class="pill as-caution" data-asset="${esc('hold-cancel-toggle:' + h.id)}" ${cancelDisabled ? 'disabled' : ''}>拒收退回</button>`;
    return `<article class="as-hold-card" data-hold-id="${esc(h.id)}">
      <div class="row spread"><div class="as-head-wrap">${badge}<strong class="as-num">${esc(amount)}</strong></div></div>
      <div class="as-sub"><span class="as-head-wrap"><span>${esc(who(h.owner))} → ${esc(recip.label)}</span>${extBadge}</span></div>
      ${subParts.length ? `<div class="as-sub">${esc(subParts.join(' · '))}</div>` : ''}
      <div class="row">${settleBtn}${rejectBtn}</div>
      ${cancelInline}
    </article>`;
  };

  function holdsSectionHtml(): string {
    const all = openHolds();
    if (!all.length) return '';
    const itemHolds = all.filter(h => h.kind === 'item');
    const moneyHolds = all.filter(h => h.kind === 'money');
    if (view.holdsOnly) {
      return `<details class="as-holds" data-as-holds open>
        <summary><span>待收 / 暂扣 · 全部 ${all.length} 项</span><span class="as-holds-head-meta">${itemHolds.length ? `<span>物品 ${itemHolds.length}</span>` : ''}${moneyHolds.length ? `<span>资金 ${moneyHolds.length}</span>` : ''}</span></summary>
        <div class="as-hold-list">${all.map(holdCardHtml).join('')}</div>
      </details>`;
    }
    if (view.tab === 0) {
      const jump = moneyHolds.length ? btn('tab:2', `另有 ${moneyHolds.length} 笔资金暂扣 →`, 'as-holds-jump') : '';
      if (!itemHolds.length) {
        if (!moneyHolds.length) return '';
        return `<details class="as-holds" data-as-holds>
          <summary><span>待收 / 暂扣 · 资金 ${moneyHolds.length} 笔</span>${jump}</summary>
          <div class="as-hold-list">${moneyHolds.map(holdCardHtml).join('')}</div>
        </details>`;
      }
      return `<details class="as-holds" data-as-holds open>
        <summary><span>待收 / 暂扣 · 物品 ${itemHolds.length} 项</span>${jump}</summary>
        <div class="as-hold-list">${itemHolds.map(holdCardHtml).join('')}</div>
      </details>`;
    }
    if (view.tab === 2) {
      const jump = itemHolds.length ? btn('tab:0', `另有 ${itemHolds.length} 件物品暂扣 →`, 'as-holds-jump') : '';
      if (!moneyHolds.length) {
        if (!itemHolds.length) return '';
        return `<details class="as-holds" data-as-holds>
          <summary><span>待收 / 暂扣 · 物品 ${itemHolds.length} 件</span>${jump}</summary>
          <div class="as-hold-list">${itemHolds.map(holdCardHtml).join('')}</div>
        </details>`;
      }
      return `<details class="as-holds" data-as-holds open>
        <summary><span>待收 / 暂扣 · 资金 ${moneyHolds.length} 笔</span>${jump}</summary>
        <div class="as-hold-list">${moneyHolds.map(holdCardHtml).join('')}</div>
      </details>`;
    }
    return '';
  }

  function refreshHoldsDom() {
    const existing = root.querySelector('[data-as-holds]');
    const html = holdsSectionHtml();
    if (!existing) return;
    if (!html) {
      existing.remove();
      return;
    }
    const wasOpen = (existing as HTMLDetailsElement).open;
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    const next = tmp.firstElementChild as HTMLDetailsElement | null;
    if (next) {
      if (wasOpen || cancelHoldId) next.open = true;
      existing.replaceWith(next);
    }
    if (cancelHoldId) {
      const inp = [...root.querySelectorAll<HTMLInputElement>('[data-hold-cancel-reason]')].find(
        el => el.dataset.holdCancelReason === cancelHoldId,
      );
      if (inp) {
        inp.focus();
        inp.onkeydown = ev => {
          if (ev.key === 'Enter') {
            ev.preventDefault();
            const reason = inp.value.trim();
            const hid = cancelHoldId;
            cancelHoldId = '';
            stage({ op: 'cancel_hold', hold: hid, ...(reason ? { reason } : {}) });
          } else if (ev.key === 'Escape') {
            ev.preventDefault();
            ev.stopPropagation();
            cancelHoldId = '';
            refreshHoldsDom();
          }
        };
      }
    }
  }

  function initVarPanelHtml(p: InitVarAssetProposal): string {
    const selected = selectedSetFor(p);
    const preview = selectInitVarOps(p.candidates, selected);
    const sources = [...new Set(p.candidates.map(c => c.source))];
    const blockedCount = p.candidates.filter(c => c.blockedByBridge).length;
    const bridgeBanner =
      p.bridgeNotice || blockedCount > 0
        ? `<div class="as-initvar-bridge" role="note"><b>由原卡变量桥接维护 · 已自动跳过${blockedCount ? ` ${blockedCount} 项` : ''}</b><p>${esc(p.bridgeNotice || '受原卡变量桥接维护的项目已自动跳过。')}可在「更多 → 变量桥接」调整分工。</p></div>`
        : '';
    const warnHtml = p.warnings.length
      ? `<div class="as-warn">${p.warnings.map(w => esc(w)).join('<br>')}</div>`
      : '';
    const groupHtml = INITVAR_GROUPS.map(({ kind, label }) => {
      const items = p.candidates.filter(c => c.kind === kind);
      if (!items.length) return '';
      const allBlocked = items.every(c => c.blockedByBridge);
      return `<div class="as-initvar-group" data-initvar-group="${kind}">
        <div class="as-initvar-group-title"><span>${label} · ${items.length}</span>${allBlocked ? '<span class="as-pill-lock">由原卡变量桥接维护 · 已自动跳过</span>' : ''}</div>
        ${items
          .map((c: InitVarAssetCandidate) => {
            const isChecked = !c.blockedByBridge && selected.has(c.id);
            const pills = [
              c.blockedByBridge ? '<span class="as-pill-lock">由原卡变量桥接维护 · 已自动跳过</span>' : '',
              c.alreadyInLedger ? '<span class="as-pill-dup">账本已有</span>' : '',
              c.autoForDebt ? '<span class="as-pill-auto">债务配套账户</span>' : '',
            ]
              .filter(Boolean)
              .join('');
            return `<label class="as-initvar-item" data-blocked="${c.blockedByBridge ? 'yes' : 'no'}">
              <input type="checkbox" data-initvar-id="${esc(c.id)}" ${isChecked ? 'checked' : ''} ${c.blockedByBridge ? 'disabled' : ''}>
              <span class="as-initvar-item-main">
                <span class="as-initvar-item-head"><b>${esc(c.label)}</b>${pills}</span>
                <span class="as-sub">${esc(c.detail)}</span>
                <span class="quiet">${esc(c.source)}${c.warning ? ' · ' + esc(c.warning) : ''}</span>
              </span>
            </label>`;
          })
          .join('')}
      </div>`;
    }).join('');
    const extraOpsNote =
      preview.ops.length > preview.selectedCandidateIds.length
        ? `（含自动开户，共 ${preview.ops.length} 笔）`
        : '';
    const capWarn = preview.warnings.length
      ? `<div class="as-warn" data-initvar-warn>${esc(preview.warnings.join('；'))}</div>`
      : '<div class="as-warn" data-initvar-warn hidden></div>';
    return `<section class="as-initvar-panel" aria-label="从 InitVar 导入开局初始资产">
      <div class="as-initvar-head">
        <div>
          <h3>从 [InitVar] 导入开局初始资产（0 费用预演）</h3>
          <div class="as-initvar-meta">
            <span class="as-badge-actor">${esc(title(actor()))}</span>
            <span>来源：${esc(sources.slice(0, 3).join(' · '))}${sources.length > 3 ? ` 等 ${sources.length} 处` : ''}</span>
          </div>
        </div>
        ${btn('initvar-close', '返回列表', 'pill')}
      </div>
      ${bridgeBanner}
      ${warnHtml}
      <div class="as-initvar-bar">
        <span class="as-initvar-count" data-initvar-count>已选 ${preview.selectedCandidateIds.length} / ${INITVAR_LIMITS.maxBatchOps} 项${esc(extraOpsNote)}</span>
        <div class="row">
          ${btn('initvar-preset:recommended', '推荐项', 'pill')}
          ${btn('initvar-preset:all', '全选可导入', 'pill')}
          ${btn('initvar-preset:none', '清空', 'pill')}
        </div>
      </div>
      ${capWarn}
      ${groupHtml}
      <div class="as-initvar-foot">
        <button type="button" class="go" data-asset="initvar-submit" ${preview.ops.length === 0 ? 'disabled' : ''}>0 费用预演导入（${preview.selectedCandidateIds.length} 项）</button>
        <small>0 模型调用，点击后先进入预演核对，确认前不会写入存档，写入后可撤销。</small>
      </div>
    </section>`;
  }

  function syncInitVarSummary(p: InitVarAssetProposal) {
    const selected = selectedSetFor(p);
    const preview = selectInitVarOps(p.candidates, selected);
    const countEl = root.querySelector<HTMLElement>('[data-initvar-count]');
    const extraOpsNote =
      preview.ops.length > preview.selectedCandidateIds.length
        ? `（含自动开户，共 ${preview.ops.length} 笔）`
        : '';
    if (countEl) {
      countEl.textContent = `已选 ${preview.selectedCandidateIds.length} / ${INITVAR_LIMITS.maxBatchOps} 项${extraOpsNote}`;
    }
    const warnEl = root.querySelector<HTMLElement>('[data-initvar-warn]');
    if (warnEl) {
      warnEl.textContent = preview.warnings.join('；');
      warnEl.hidden = !preview.warnings.length;
    }
    const submitBtn = root.querySelector<HTMLButtonElement>('[data-asset="initvar-submit"]');
    if (submitBtn) {
      submitBtn.textContent = `0 费用预演导入（${preview.selectedCandidateIds.length} 项）`;
      submitBtn.disabled = preview.ops.length === 0;
    }
  }

  function rows() {
    const id = view.actor;
    const list = inv();
    const equipped = list.filter(x => x.holder === id && x.slot);
    if (view.tab < 2) {
      return (view.tab ? equipped : list)
        .map(x => {
          const borrowed = x.holder !== x.owner;
          const own = id === x.owner;
          const occupied = s.items.some(y => y.inside === x.id);
          const actionLabel = (k: Action) => (k === 'hold_item' ? '暂扣/寄出' : assetActions[k]);
          const actions = (ops: Action[]) =>
            ops.map(k => btn(k + ':' + x.id, actionLabel(k), 'pill')).join('') +
            (ops.includes('change') ? '' : btn('change:' + x.id, '说明与状态', 'pill'));
          const place = [x.slot || x.location];
          for (let p = x.inside; p;) {
            const box = byId(p);
            if (!box) break;
            place.push(box.name, box.slot || box.location);
            p = box.inside;
          }
          const detail = [
            ...place,
            x.condition,
            x.unique ? '编号 ' + x.unique : '',
            borrowed ? (own ? '借给 ' + who(x.holder) : '借自 ' + who(x.owner)) : '',
            x.known.length > 1 ? '知情 · ' + x.known.map(who).join('、') : '',
          ].filter(Boolean);
          const itemOps: Action[] = x.slot
            ? ['unequip']
            : x.kind === 'property'
              ? ['change', 'give', ...(borrowed ? [] : (['hold_item'] as Action[])), 'sell']
              : [
                  ...(x.count === 1 ? (['equip'] as Action[]) : []),
                  'move',
                  ...(borrowed
                    ? (['return'] as Action[])
                    : ([
                        'lend',
                        'give',
                        ...(occupied ? [] : (['hold_item'] as Action[])),
                        'consume',
                        'sell',
                      ] as Action[])),
                ];
          return record(
            x.name + ' × ' + x.count,
            detail.join(' / '),
            actions(itemOps),
            x.kind === 'property'
              ? '不动产'
              : x.kind === 'container'
                ? '容器'
                : x.slot
                  ? '已装备'
                  : borrowed
                    ? own
                      ? '借出'
                      : '借入'
                    : '物品',
          );
        })
        .join('');
    }
    if (view.tab === 2) {
      const purseLabel = (k: Action) => (k === 'hold_money' ? '冻结/汇出' : assetActions[k]);
      return wallets()
        .map(a =>
          record(
            a.name,
            '可用余额',
            (['income', 'expense', 'buy', 'transfer', 'loan', 'hold_money'] as Action[])
              .map(k => btn(k + ':' + a.id, purseLabel(k), 'pill'))
              .join(''),
            amountText(a.cents) + ' ' + a.currency,
          ),
        )
        .join('');
    }
    if (view.tab === 3) {
      return debts()
        .map(d => {
          const p = debtParties(s, d, who);
          const fromAcc = d.from ? byAcc(d.from) : undefined;
          const toAcc = d.to ? byAcc(d.to) : undefined;
          const isLender = p.lenderId === id;
          const heading = isLender ? '借出给 ' + p.borrowerName : '向 ' + p.lenderName + ' 借入';
          const accountLine =
            fromAcc && toAcc
              ? `${toAcc.name} → ${fromAcc.name}`
              : fromAcc
                ? `出借账户：${fromAcc.name} → ${p.borrowerName}`
                : toAcc
                  ? `入账账户：${toAcc.name} ← ${p.lenderName}`
                  : `${p.borrowerName} → ${p.lenderName}`;
          const extBadge = p.isExternal ? '<span class="as-badge-ext">外部对象</span>' : '';
          const termsHtml = d.terms ? `<div class="as-terms">${esc(d.terms)}</div>` : '';
          const tag = '待还 ' + amountText(d.remaining) + (p.currency ? ' ' + p.currency : '');
          const acts =
            btn('repay:' + d.id, '还款', 'pill') + btn('forgive:' + d.id, '减免 / 核销', 'pill as-caution');
          return `<article class="as-line"><div class="row spread"><div class="as-head-wrap"><b>${esc(heading)}</b>${extBadge}</div><span class="accent as-num">${esc(tag)}</span></div><div class="as-sub">${esc(accountLine)}</div>${termsHtml}<div class="row">${acts}</div></article>`;
        })
        .join('');
    }
    return history()
      .map(h => record(h.text, [h.people.map(who).join(' → '), h.note].filter(Boolean).join(' · '), '', '#' + h.floor))
      .join('');
  }

  function selectActor(search: string, select: string, candidates: AssetActor[], emptyLabel = '未找到匹配对象', includeBlank = false, blankLabel = '不关联本局主体') {
    const el = rootEl<HTMLSelectElement>(select);
    rootEl<HTMLInputElement>(search).oninput = e => {
      const optsHtml = people((e.target as HTMLInputElement).value, el.value, candidates);
      el.innerHTML = (includeBlank ? option('', blankLabel, !el.value) : '') + (optsHtml || (includeBlank ? '' : option('', emptyLabel)));
    };
  }

  function form() {
    const available = (Object.keys(assetActions) as Action[]).filter(k => !blocked(k));
    if (!available.length) {
      const box = rootEl<HTMLFormElement>('form');
      box.onsubmit = e => e.preventDefault();
      box.innerHTML = '<p class="quiet">' + esc(authority(bridge)) + '请在「更多 → 变量桥接」调整分工。</p>';
      return;
    }
    if (blocked(act, act === 'settle_hold' || act === 'cancel_hold' ? chosen : undefined)) {
      act = available[0];
      chosen = '';
    }
    if (act === 'borrow') loanMode = 'ext_in';
    else if (act === 'loan' && loanMode === 'ext_in') loanMode = 'internal';

    const id = view.actor;
    const isItem = ['move', 'change', 'equip', 'unequip', 'lend', 'give', 'consume', 'return', 'sell', 'hold_item'].includes(act);
    const isHoldAction = act === 'settle_hold' || act === 'cancel_hold';
    const actorHolds = openHolds().filter(h => !blocked(act, h.id));
    let submitDisabled = false;
    let fields = '';

    if (isItem) {
      const list = inv().filter(x =>
        act === 'return'
          ? x.owner !== x.holder
          : act === 'unequip'
            ? !!x.slot
            : act === 'equip'
              ? !x.slot && x.count === 1 && x.kind !== 'property'
              : act === 'hold_item'
                ? x.owner === x.holder && !x.slot && !s.items.some(y => y.inside === x.id)
                : ['lend', 'consume', 'give', 'sell'].includes(act)
                  ? x.owner === x.holder
                  : true,
      );
      fields += picker(
        'item',
        '物品',
        list
          .map(x =>
            option(
              x.id,
              x.name + ' × ' + x.count + ' · ' + (x.slot || x.location || byId(x.inside)?.name || '') + ' · ' + who(x.holder),
              chosen === x.id,
            ),
          )
          .join(''),
      );
      if (act === 'move') {
        fields += picker(
          'inside',
          '放入容器',
          option('', '指定地点 / 随身') +
            inv()
              .filter(x => x.kind === 'container' && x.id !== chosen)
              .map(x => option(x.id, x.name))
              .join(''),
          true,
        );
        fields += input('location', '存放地点', '', '随身');
      }
      if (act === 'equip') fields += input('slot', '装备部位', '例如 手腕');
      if (act === 'change') fields += input('condition', '物品说明与状态', '记录用途、特征或当前状态', byId(chosen)?.condition || '');
      if (act === 'lend' || act === 'give') {
        const others = actors.filter(a => a.id !== id);
        fields +=
          input('targetSearch', '查找接收人', '姓名、组织或地点', '', true) +
          picker('target', '接收人', option('', '请选择接收人') + people('', '', others));
      }
      if (['lend', 'give', 'consume', 'sell', 'hold_item'].includes(act)) {
        fields += input('count', act === 'hold_item' ? '暂扣数量' : '本次数量', '', '1', false, 'numeric');
      }
      if (act === 'hold_item') {
        fields += `<div class="as-mode-toggle" role="group" aria-label="暂扣物品接收方类型">
          <button type="button" data-recip-mode="internal" aria-pressed="${recipMode === 'internal'}">内部接收人</button>
          <button type="button" data-recip-mode="external" aria-pressed="${recipMode === 'external'}">外部对象</button>
          <button type="button" data-recip-mode="none" aria-pressed="${recipMode === 'none'}">暂不指定</button>
        </div>`;
        if (recipMode === 'internal') {
          const others = actors.filter(a => a.id !== id);
          fields +=
            input('targetSearch', '查找预设接收人', '姓名、组织或地点', '', true) +
            picker('target', '预设接收人（选填）', option('', '暂不指定接收人') + people('', '', others), true);
        } else if (recipMode === 'external') {
          fields += input('counterparty', '外部接收方', '例如 拍卖行、驿站、寄售商', '', false);
        } else {
          fields += '<div class="as-form-hint">暂不锁定接收方，可在签收结算时再指定接收人或外部对象。</div>';
        }
        fields += input('reason', '暂扣事由', '例如 寄拍、快马寄送、查验托管', '', true);
      }
      if (act === 'sell') {
        fields +=
          picker('account', '卖家收款账户', wallets().map(a => option(a.id, accTitle(a.id))).join('')) +
          picker(
            'dest',
            '买家付款账户',
            option('', '请选择已登记的账户') + s.accounts.filter(a => a.owner !== id).map(a => option(a.id, accTitle(a.id))).join(''),
          ) +
          input('amount', '成交总价', '最多两位小数', '', false, 'decimal');
      }
    } else if (act === 'open') {
      fields += input('name', '账户名称', '现金、储蓄等') + input('currency', '币种', '按本局实际币种填写');
    } else if (act === 'loan' || act === 'borrow') {
      const canBorrow = !blocked('borrow');
      const canLoan = !blocked('loan');
      fields += `<div class="as-mode-toggle" role="group" aria-label="借贷方向">
        <button type="button" data-loan-mode="internal" aria-pressed="${loanMode === 'internal'}" ${canLoan ? '' : 'disabled'}>双方账户借出</button>
        <button type="button" data-loan-mode="ext_out" aria-pressed="${loanMode === 'ext_out'}" ${canLoan ? '' : 'disabled'}>借出给外部</button>
        <button type="button" data-loan-mode="ext_in" aria-pressed="${loanMode === 'ext_in'}" ${canBorrow ? '' : 'disabled'}>向外部借入</button>
      </div>`;
      const myWallets = wallets();
      const pickedWallet = myWallets.find(a => a.id === chosen) ?? myWallets[0];
      fields += picker(
        'account',
        loanMode === 'ext_in' ? '关联账户（入账 / 还款）' : '出借账户',
        myWallets.map(a => option(a.id, accTitle(a.id), pickedWallet?.id === a.id)).join(''),
      );
      if (loanMode === 'internal') {
        const destPool = s.accounts.filter(x => x.owner !== id && (!pickedWallet || x.currency === pickedWallet.currency));
        fields += picker('dest', '对方账户（借款人）', option('', '请选择已登记的同币种账户') + destPool.map(a => option(a.id, accTitle(a.id))).join(''));
      } else {
        const others = actors.filter(a => a.id !== id);
        fields += input(
          'counterparty',
          loanMode === 'ext_in' ? '出借方名称（外部）' : '借入方名称（外部）',
          loanMode === 'ext_in' ? '例如 帝国银行、当铺、公会' : '例如 商队、黑市中间人、路人',
          '',
          false,
        );
        if (others.length) {
          fields +=
            input('targetSearch', '筛选关联主体（选填）', '按名称搜索', '', true) +
            picker('target', '关联本局主体（选填）', option('', '不关联本局主体（按外部名称记录）') + people('', '', others), true);
        }
      }
      fields += picker(
        'mode',
        '入账方式',
        option('disburse', loanMode === 'ext_in' ? '本次借入入账（增加账户余额）' : '本次放款（立即变更账户余额）', true) +
          option('existing', loanMode === 'ext_in' ? '补录存量欠款（不改当前余额）' : '补录存量借出（不改当前余额）'),
      );
    } else if (act === 'repay' || act === 'forgive') {
      const dList = debts();
      const selectedDebt = dList.find(d => d.id === chosen) ?? dList[0];
      fields += picker('debt', '借款记录', dList.map(d => option(d.id, debtOptionLabel(d), selectedDebt?.id === d.id)).join(''));
      if (selectedDebt) {
        const dp = debtParties(s, selectedDebt, who);
        fields += `<div class="as-form-hint" data-debt-detail>待还 ${esc(amountText(selectedDebt.remaining))}${dp.currency ? ' ' + esc(dp.currency) : ''}${dp.isExternal ? ' · 外部往来' : ''}${selectedDebt.terms ? '<br>条款：' + esc(selectedDebt.terms) : ''}${act === 'forgive' ? '<br>减免核销仅减少待还金额，不改动账户余额。' : ''}</div>`;
      } else {
        submitDisabled = true;
        fields += '<div class="as-form-hint">当前主体没有未结清的借贷记录。</div>';
      }
      if (act === 'forgive') {
        fields += input(
          'amount',
          '核销金额（留空则全额核销）',
          selectedDebt ? `留空将全额核销 ${amountText(selectedDebt.remaining)}` : '留空全额核销',
          '',
          true,
          'decimal',
        );
        fields += input('reason', '减免 / 核销原因', '例如 协商免除、坏账核销', '', true);
      }
    } else if (act === 'hold_money') {
      const myWallets = wallets();
      const pickedWallet = myWallets.find(a => a.id === chosen) ?? myWallets[0];
      fields += picker(
        'account',
        '暂扣来源账户',
        myWallets.map(a => option(a.id, accTitle(a.id), pickedWallet?.id === a.id)).join(''),
      );
      fields += input('amount', '暂扣金额', '最多两位小数', '', false, 'decimal');
      fields += `<div class="as-mode-toggle" role="group" aria-label="暂扣资金接收方类型">
        <button type="button" data-recip-mode="internal" aria-pressed="${recipMode === 'internal'}">内部账户 / 主体</button>
        <button type="button" data-recip-mode="external" aria-pressed="${recipMode === 'external'}">外部对象</button>
        <button type="button" data-recip-mode="none" aria-pressed="${recipMode === 'none'}">暂不指定</button>
      </div>`;
      if (recipMode === 'internal') {
        const destPool = s.accounts.filter(a => a.id !== pickedWallet?.id && (!pickedWallet || a.currency === pickedWallet.currency));
        fields += picker(
          'dest',
          '预设收款账户（同币种，选填）',
          option('', '暂不指定账户') + destPool.map(a => option(a.id, accTitle(a.id))).join(''),
          true,
        );
        fields += picker(
          'target',
          '预设接收主体（选填）',
          option('', '暂不指定主体') + people('', '', actors),
          true,
        );
      } else if (recipMode === 'external') {
        fields += input('counterparty', '外部接收方', '例如 城门税关、拍卖行、驿馆', '', false);
      } else {
        fields += '<div class="as-form-hint">暂不锁定接收方，可在结算暂扣时再指定收款账户或外部对象。</div>';
      }
      fields += input('reason', '暂扣事由', '例如 货款托管、保证金、在途汇款', '', true);
    } else if (act === 'settle_hold') {
      const selectedHold = actorHolds.find(h => h.id === chosen) ?? actorHolds[0];
      fields += picker('hold', '暂扣记录', actorHolds.map(h => option(h.id, holdOptionLabel(h), selectedHold?.id === h.id)).join(''));
      if (!selectedHold) {
        submitDisabled = true;
        fields += '<div class="as-form-hint">当前没有可结算的暂扣记录。</div>';
      } else if (selectedHold.kind === 'money') {
        fields += `<div class="as-form-hint">资金暂扣：${esc(amountText(selectedHold.cents))} ${esc(selectedHold.currency)} · 发起方 ${esc(who(selectedHold.owner))}${selectedHold.reason ? ' · ' + esc(selectedHold.reason) : ''}</div>`;
        if (selectedHold.counterparty) {
          fields += `<div class="as-form-hint">已预设外部接收方：<b>${esc(selectedHold.counterparty)}</b>（结算后直接完成外部交付）</div>`;
        } else if (selectedHold.dest) {
          fields += `<div class="as-form-hint">已预设收款账户：<b>${esc(accTitle(selectedHold.dest))}</b></div>`;
        } else if (selectedHold.target) {
          const matching = s.accounts.filter(
            a => a.owner === selectedHold.target && a.currency === selectedHold.currency && a.id !== selectedHold.account,
          );
          fields += `<div class="as-form-hint">已预设接收主体：<b>${esc(who(selectedHold.target))}</b></div>`;
          if (matching.length) {
            const allowExternal = selectedHold.target !== selectedHold.owner;
            fields += picker(
              'dest',
              '选择收款账户',
              matching.map((a, idx) => option(a.id, accTitle(a.id), idx === 0)).join('') +
                (allowExternal ? option('', '不入账（按外部结算）') : ''),
              allowExternal,
            );
          } else if (selectedHold.target === selectedHold.owner) {
            submitDisabled = true;
            fields += `<div class="as-warn">收款主体为原账户持有人，需先为其登记另一个「${esc(selectedHold.currency)}」账户，或改用「拒收退回」。</div>`;
          } else {
            fields += `<div class="as-form-hint">${esc(who(selectedHold.target))} 暂无「${esc(selectedHold.currency)}」账户，直接提交将按外部结算完成。</div>`;
          }
        } else {
          const effMode = recipMode === 'external' ? 'external' : 'internal';
          fields += `<div class="as-mode-toggle as-mode-2" role="group" aria-label="资金结算接收方">
            <button type="button" data-recip-mode="internal" aria-pressed="${effMode === 'internal'}">内部收款账户</button>
            <button type="button" data-recip-mode="external" aria-pressed="${effMode === 'external'}">外部接收方</button>
          </div>`;
          if (effMode === 'internal') {
            const pool = s.accounts.filter(a => a.currency === selectedHold.currency && a.id !== selectedHold.account);
            if (pool.length) {
              fields += picker('dest', '收款账户', option('', '请选择同币种收款账户') + pool.map(a => option(a.id, accTitle(a.id))).join(''));
            } else {
              const others = actors.filter(a => a.id !== selectedHold.owner);
              fields +=
                '<div class="as-form-hint">暂无其他同币种账户，可指定接收主体按外部结算，或切换为「外部接收方」。</div>' +
                picker('target', '接收主体', option('', '请选择接收主体') + people('', '', others));
            }
          } else {
            fields += input('counterparty', '外部接收方', '例如 商行、拍卖行、收款人', '', false);
          }
        }
        fields += input('reason', '签收 / 结算说明', '例如 已签收、验货成交', '', true);
      } else {
        fields += `<div class="as-form-hint">物品暂扣：${esc(selectedHold.name)} × ${selectedHold.count} · 发起方 ${esc(who(selectedHold.owner))}${selectedHold.reason ? ' · ' + esc(selectedHold.reason) : ''}</div>`;
        if (selectedHold.counterparty) {
          fields += `<div class="as-form-hint">已预设外部接收方：<b>${esc(selectedHold.counterparty)}</b></div>`;
        } else if (selectedHold.target) {
          fields += `<div class="as-form-hint">已预设接收人：<b>${esc(who(selectedHold.target))}</b></div>`;
        } else {
          const effMode = recipMode === 'external' ? 'external' : 'internal';
          fields += `<div class="as-mode-toggle as-mode-2" role="group" aria-label="物品结算接收方">
            <button type="button" data-recip-mode="internal" aria-pressed="${effMode === 'internal'}">内部接收人</button>
            <button type="button" data-recip-mode="external" aria-pressed="${effMode === 'external'}">外部接收方</button>
          </div>`;
          if (effMode === 'internal') {
            const others = actors.filter(a => a.id !== selectedHold.owner);
            fields +=
              input('targetSearch', '查找接收人', '姓名、组织或地点', '', true) +
              picker('target', '接收人', option('', '请选择接收人') + people('', '', others));
          } else {
            fields += input('counterparty', '外部接收方', '例如 拍卖行买家、驿站收件人', '', false);
          }
        }
        fields += input('reason', '签收 / 交付说明', '例如 已签收、当面验货', '', true);
      }
    } else if (act === 'cancel_hold') {
      const selectedHold = actorHolds.find(h => h.id === chosen) ?? actorHolds[0];
      fields += picker('hold', '暂扣记录', actorHolds.map(h => option(h.id, holdOptionLabel(h), selectedHold?.id === h.id)).join(''));
      if (selectedHold) {
        const desc =
          selectedHold.kind === 'money'
            ? `资金暂扣 ${amountText(selectedHold.cents)} ${selectedHold.currency} 将全额退回原账户。`
            : `物品暂扣 ${selectedHold.name} × ${selectedHold.count} 将退回给 ${who(selectedHold.owner)}。`;
        fields += `<div class="as-form-hint">${esc(desc)}</div>`;
      } else {
        submitDisabled = true;
        fields += '<div class="as-form-hint">当前没有可退回的暂扣记录。</div>';
      }
      fields += input('reason', '退回原因', '例如 拒收、交易取消、流拍退回', '', true);
    } else if (act !== 'register') {
      const myWallets = wallets();
      const pickedWallet = myWallets.find(a => a.id === chosen) ?? myWallets[0];
      fields += picker(
        'account',
        act === 'income' ? '收款账户' : '付款账户',
        myWallets.map(a => option(a.id, accTitle(a.id), pickedWallet?.id === a.id)).join(''),
      );
      if (act === 'transfer') {
        const pool = s.accounts.filter(x => x.id !== pickedWallet?.id && (!pickedWallet || x.currency === pickedWallet.currency));
        fields += picker('dest', '对方账户', option('', '请选择已登记的同币种账户') + pool.map(a => option(a.id, accTitle(a.id))).join(''));
      }
    }

    if (!isItem && !isHoldAction && act !== 'register' && act !== 'forgive' && act !== 'hold_money') {
      fields += input(
        'amount',
        act === 'open' ? '已知余额' : act === 'buy' ? '本次总价' : '本次金额',
        '最多两位小数',
        '',
        false,
        'decimal',
      );
    }

    if (act === 'loan' || act === 'borrow') {
      fields += `<label><span class="as-label-head"><span>条款约定（选填）</span><span class="as-char-count" data-terms-count>0 / 200</span></span><textarea name="terms" aria-label="条款约定" maxlength="200" rows="2" placeholder="选填：利率、期限、抵押等约定，纯文本不自动算息"></textarea></label>`;
    }

    if (act === 'register' || act === 'buy') {
      fields +=
        input('name', '物品名称', '填写本局实际物品') +
        `<div class="as-pair">${picker('kind', '类型', option('item', '普通物品') + option('container', '容器') + option('property', '不动产'))}${input('count', '数量', '', '1', false, 'numeric')}</div>` +
        input('location', '存放地点', '', '随身') +
        `<details><summary>物品说明、唯一编号和其他知情者</summary>${input('condition', '物品说明与状态', '可选，可在速览中查看', '', true)}${input('unique', '唯一编号', '特殊物品选填', '', true)}${input('witness', '搜索知情者', '选择后加入下方名单', '', true)}${picker('person', '添加知情者', option('', '物主默认知情') + people('', '', actors.filter(a => a.id !== id)), true)}<div class="row" data-witnesses></div></details>`;
    }

    const groups: { label: string; ops: Action[] }[] = [
      { label: '物品', ops: ['register', 'equip', 'unequip', 'move', 'change', 'give', 'lend', 'return', 'consume', 'hold_item', 'sell'] },
      { label: '资金与借贷', ops: ['open', 'income', 'expense', 'buy', 'transfer', 'loan', 'borrow', 'repay', 'forgive', 'hold_money'] },
      { label: '暂扣结算', ops: ['settle_hold', 'cancel_hold'] },
    ];
    const opGroupsHtml = groups
      .map(g => {
        const list = g.ops.filter(k => !blocked(k));
        return list.length
          ? '<optgroup label="' + g.label + '">' + list.map(k => option(k, assetActions[k], k === act)).join('') + '</optgroup>'
          : '';
      })
      .join('');

    rootEl('form').innerHTML =
      `<div class="title">登记与结算 <span class="quiet">${esc(who(id))}</span></div>` +
      picker('op', '操作类型', opGroupsHtml) +
      fields +
      input('note', '依据或备注', '选填，可标注剧情楼层', '', true) +
      `<button class="go" type="submit" ${submitDisabled ? 'disabled' : ''}>预演${assetActions[act]}</button><small>关联 ${anchor ? '#' + anchor.index + ' 当前回复' : '本局'}，确认后才记账。</small>`;

    const query = <T extends HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement = HTMLInputElement>(k: string) =>
      root.querySelector<T>('form [name="' + k + '"]');

    const opSelect = query<HTMLSelectElement>('op');
    if (opSelect) {
      opSelect.onchange = () => {
        act = opSelect.value as Action;
        chosen = '';
        if (act === 'borrow') loanMode = 'ext_in';
        else if (act === 'loan') loanMode = 'internal';
        recipMode = 'internal';
        form();
      };
    }

    if (act === 'change') {
      const pick = query<HTMLSelectElement>('item');
      const cond = query<HTMLInputElement>('condition');
      if (pick && cond) {
        const fill = () => {
          cond.value = byId(pick.value)?.condition || '';
        };
        pick.onchange = fill;
        fill();
      }
    }

    if ((act === 'settle_hold' || act === 'cancel_hold') && query<HTMLSelectElement>('hold')) {
      const holdSel = query<HTMLSelectElement>('hold')!;
      holdSel.onchange = () => {
        chosen = holdSel.value;
        recipMode = 'internal';
        form();
      };
    }

    if ((act === 'repay' || act === 'forgive') && query<HTMLSelectElement>('debt')) {
      const debtSel = query<HTMLSelectElement>('debt')!;
      debtSel.onchange = () => {
        chosen = debtSel.value;
        form();
      };
    }

    if ((act === 'transfer' || (act === 'loan' && loanMode === 'internal') || (act === 'hold_money' && recipMode === 'internal')) && query<HTMLSelectElement>('account') && query<HTMLSelectElement>('dest')) {
      const accSel = query<HTMLSelectElement>('account')!;
      const destSel = query<HTMLSelectElement>('dest')!;
      accSel.onchange = () => {
        const src = byAcc(accSel.value);
        const pool = s.accounts.filter(
          a => a.id !== src?.id && (!src || a.currency === src.currency) && (act === 'loan' ? a.owner !== id : true),
        );
        const blank = act === 'hold_money' ? '暂不指定账户' : '请选择已登记的同币种账户';
        destSel.innerHTML = option('', blank) + pool.map(a => option(a.id, accTitle(a.id))).join('');
      };
      if (act === 'hold_money' && query<HTMLSelectElement>('target')) {
        const targetSel = query<HTMLSelectElement>('target')!;
        const syncTarget = () => {
          const hasDest = !!destSel.value;
          if (hasDest) targetSel.value = '';
          targetSel.disabled = hasDest;
        };
        destSel.onchange = syncTarget;
        syncTarget();
      }
    }

    if ((act === 'loan' && loanMode === 'ext_out') || act === 'borrow') {
      const targetSel = query<HTMLSelectElement>('target');
      const cpInp = query<HTMLInputElement>('counterparty');
      if (targetSel && cpInp) {
        const syncReq = () => {
          cpInp.required = !targetSel.value;
        };
        targetSel.onchange = syncReq;
        syncReq();
      }
    }

    if (query('targetSearch') && query('target')) {
      const isOptionalTarget = act === 'hold_item' || act === 'loan' || act === 'borrow';
      const excludeOwner = act === 'settle_hold' ? (actorHolds.find(h => h.id === chosen) ?? actorHolds[0])?.owner || id : id;
      selectActor(
        'form [name=targetSearch]',
        'form [name=target]',
        actors.filter(a => a.id !== excludeOwner),
        '未找到匹配对象',
        isOptionalTarget,
        act === 'hold_item' ? '暂不指定接收人' : '不关联本局主体（按外部名称记录）',
      );
    }

    const termsArea = query<HTMLTextAreaElement>('terms');
    if (termsArea) {
      const counter = root.querySelector<HTMLElement>('[data-terms-count]');
      const updateCount = () => {
        if (counter) counter.textContent = `${termsArea.value.length} / 200`;
      };
      termsArea.oninput = updateCount;
      updateCount();
    }

    if (query('inside')) {
      const insideSel = query<HTMLSelectElement>('inside')!;
      insideSel.onchange = () => {
        const loc = query<HTMLInputElement>('location')!;
        loc.disabled = !!insideSel.value;
        loc.parentElement!.hidden = loc.disabled;
      };
    }

    if (query('kind')) {
      const kindSel = query<HTMLSelectElement>('kind')!;
      kindSel.onchange = () => {
        const fixed = kindSel.value === 'property';
        const loc = query<HTMLInputElement>('location');
        if (loc) loc.value = fixed ? '' : '随身';
        const cnt = query<HTMLInputElement>('count');
        if (cnt && kindSel.value !== 'item') cnt.value = '1';
      };
    }

    const known = new Set<string>();
    if (query('person')) {
      const p = query<HTMLSelectElement>('person')!;
      const witnessInp = query<HTMLInputElement>('witness')!;
      const pool = actors.filter(a => a.id !== id);
      const update = () => {
        p.innerHTML = option('', '请选择知情者') + people(witnessInp.value, '', pool.filter(a => !known.has(a.id)));
        const list = rootEl('[data-witnesses]');
        list.replaceChildren(
          ...[...known].map(v => {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = who(v) + ' ×';
            b.onclick = () => {
              known.delete(v);
              update();
            };
            return b;
          }),
        );
      };
      witnessInp.oninput = update;
      p.onchange = () => {
        if (p.value) known.add(p.value);
        witnessInp.value = '';
        update();
      };
    }

    rootEl<HTMLFormElement>('form').onsubmit = e => {
      e.preventDefault();
      const data = new FormData(e.currentTarget as HTMLFormElement);
      const o: AssetOperation = { op: act };
      data.forEach((v, k) => {
        if (['targetSearch', 'witness', 'person', 'recipMode'].includes(k)) return;
        const trimmed = String(v).trim();
        if (trimmed) o[k] = trimmed;
      });
      if (act === 'register' || act === 'open') o.owner = id;
      if (known.size) o.known = [...known];
      stage(o);
    };
  }

  function draw() {
    const mine = !!player && view.actor === player;
    const owned = (i: number) => !!bridge && (!player || mine) && (i < 2 ? bridge.items : i < 4 ? bridge.money : false);
    const activeHolds = openHolds();

    // If opened specifically for holds and current tab is CardBridge-guarded while another domain has visible holds, jump there.
    if (view.holdsOnly && activeHolds.length && owned(view.tab)) {
      const hasMoney = activeHolds.some(h => h.kind === 'money');
      const hasItem = activeHolds.some(h => h.kind === 'item');
      if (hasMoney && !owned(2)) view.tab = 2;
      else if (hasItem && !owned(0)) view.tab = 0;
    }

    const proposal = proposalFor(actor());
    const hasInitVar = !!proposal && proposal.candidates.length > 0;
    if (!hasInitVar) initVarOpen = false;

    const rowsHtml = rows();
    const counts = [
      inv().length,
      inv().filter(x => x.holder === view.actor && x.slot).length,
      wallets().length,
      debts().length,
      history().length,
    ];
    let ref: AssetReference | undefined;
    if (mine) {
      try {
        ref = readAssetReference(ctx(), draft.data);
      } catch {
        /* non-ST or offline preview */
      }
    }
    const cards = ref ? [ref.items, ref.equipment, ref.wallets, ref.debts, ref.history] : undefined;
    const cardRows = cards?.[view.tab];
    const count = (i: number) => (owned(i) ? '原卡' : counts[i] || cards?.[i]?.length || 0);
    const empty = ['尚未登记物品', '没有已装备的物品', '余额未知', '没有未清借款', '还没有本局流水'][view.tab];
    const desc = [
      '先登记物品，或让 AI 核对本轮已经发生的变化。',
      '单件物品取回随身后即可装备，每个部位放一件。',
      '登记确切余额后才能结算。现金与存款可分开管理。',
      '支持双方账户借贷，也支持向外部机构借入或借出并附加条款。',
      '确认后会按楼层记录每项操作。',
    ][view.tab];

    const established = counts.some(n => n > 0);
    const initBtn = btn('ask:init', '初始化资产');
    const initVarBtn = hasInitVar
      ? btn('initvar', initVarOpen ? '返回资产列表' : '从 [InitVar] 导入初始资产（0 费用）')
      : '';
    rootEl('.as-tools').innerHTML =
      '<b>AI 整理</b>' +
      initVarBtn +
      (established ? '' : initBtn) +
      btn('ask:turn', '整理本轮变化') +
      btn('ask:audit', '全面核对资产') +
      (established ? initBtn : '') +
      (undo ? btn('undo', '撤销上一批') : '');

    const holdsHtml = initVarOpen ? '' : holdsSectionHtml();
    const emptyActions =
      btn('ask:init', '从当前状态建档') +
      (hasInitVar ? ' ' + btn('initvar', '从 [InitVar] 导入初始资产（0 费用）', 'pill') : '');
    const scrollBody =
      initVarOpen && proposal
        ? warnings() + initVarPanelHtml(proposal)
        : warnings() +
          holdsHtml +
          (rowsHtml || `<div class="as-empty"><b>${empty}</b><p>${desc}</p><div class="row as-empty-actions">${emptyActions}</div></div>`);

    rootEl('[data-as-body]').innerHTML = `<div class="as-lead"><div><div class="quiet">${actor().player ? '玩家' : types[actor().kind] || '本局'}</div><strong>${esc(who(view.actor))}</strong></div><div class="row">${btn('register', '＋ 登记物品') + btn('open', '＋ 登记账户')}</div></div>
      <nav aria-label="资产分类">${tabs.map((k, i) => btn('tab:' + i, k + ' ' + count(i), i === view.tab ? 'as-active' : '')).join('')}</nav>
      <div class="as-scroll">${scrollBody}</div>`;

    if (!initVarOpen && ref && cardRows && !owned(view.tab)) {
      const box = rootEl('.as-scroll');
      const label = '原卡 · 第 ' + ref.floor + ' 层 · 回复 ' + (ref.swipe + 1) + ' · 只读';
      const guidance =
        '只在本机展示，不发送给模型，也不计入插件账本。切换回复后请刷新资料。' +
        (ref.limited ? '原卡列表过长，每组最多显示 120 条。' : '');
      const hint = '<div class="as-source"><b>' + label + '</b><div class="as-sub">' + guidance + '</div></div>';
      const reference = cardRows.map(x => record(x.name, x.detail, '', x.tag)).join('');
      if (!rowsHtml) {
        const missing = ['没有读到原卡物品', '没有读到原卡装备', '没有读到原卡余额', '没有读到未结借贷', '没有读到公开流水'][view.tab];
        box.innerHTML =
          warnings() +
          holdsHtml +
          hint +
          (reference ||
            '<div class="as-empty"><b>' +
              missing +
              '</b><p>本局账本也没有相关记录。原卡可能使用其他字段，可在「更多 → 变量桥接」核对。</p></div>');
      } else if (reference) {
        const compareHtml =
          '<details class="as-compare"><summary>对照原卡 ' +
          cardRows.length +
          ' 条 · 分开查看，不相加</summary>' +
          hint +
          reference +
          '</details><b>插件账本 · ' +
          counts[view.tab] +
          ' 条</b>';
        const holdsEl = box.querySelector('[data-as-holds]');
        if (holdsEl) holdsEl.insertAdjacentHTML('afterend', compareHtml);
        else box.insertAdjacentHTML('afterbegin', compareHtml);
      }
    }

    if (bridge && (!player || view.actor === player) && authority(bridge)) {
      const guard = (bridge.items && view.tab < 2) || (bridge.money && [2, 3].includes(view.tab));
      const hint = '<p class="quiet">' + esc(authority(bridge)) + '切换回复后请刷新本面板。</p>';
      const box = rootEl('.as-scroll');
      if (!initVarOpen) {
        if (guard) {
          box.innerHTML =
            hint +
            (view.holdsOnly ? holdsHtml : '') +
            bridge.rows
              .filter(x => x.group === (view.tab < 2 ? 'items' : 'money'))
              .map(x => record(x.label, x.value ?? '本条缺失', '', '原卡 · 只读'))
              .join('');
        } else {
          box.insertAdjacentHTML('afterbegin', hint);
        }
      }
      for (const b of root.querySelectorAll<HTMLButtonElement>('[data-asset]')) {
        const raw = b.dataset.asset!;
        const sep = raw.indexOf(':');
        const op = sep < 0 ? raw : raw.slice(0, sep);
        const val = sep < 0 ? '' : raw.slice(sep + 1);
        if (op === 'ask' && bridge.items && bridge.money) {
          b.disabled = true;
        } else if (Object.hasOwn(assetActions, op) && blocked(op as Action, val)) {
          b.disabled = true;
        } else if ((op === 'hold-settle' || op === 'hold-cancel-toggle' || op === 'hold-cancel-go') && blocked('settle_hold', val)) {
          b.disabled = true;
        }
      }
    }
    form();
  }

  root.innerHTML = `<div class="as-layout">
    <aside><div class="title">人物与组织</div>
    <div class="as-kinds" role="group" aria-label="按类型选择资产主体">${[['', '全部'], ...kinds]
      .map(([id, label]) => {
        const size = id ? actors.filter(a => (a.player ? 'person' : a.kind) === id).length : actors.length;
        return '<button type="button" data-kind="' + id + '" aria-pressed="' + !id + '" ' + (size ? '' : 'disabled') + '>' + label + ' ' + size + '</button>';
      })
      .join('')}</div>
    <input type="search" aria-label="查找资产主体" placeholder="搜索人物、组织、地点"><select aria-label="资产主体">${directory('', '')}</select>
    <div class="as-tools"></div>
    <p class="quiet">物品按所有人和持有人分别记录。切换回复会同步切换本层记录。AI 只拟提案，发送前可检查资料。</p></aside>
    <section data-as-body></section><form></form></div>`;

  const filter = rootEl<HTMLInputElement>('aside input');
  const owners = rootEl<HTMLSelectElement>('aside select');
  let kind = '';

  function selectOwner(v: string) {
    for (const target of ['section', 'form', '.as-tools']) rootEl(target).hidden = !v;
    if (!v) return;
    view.actor = v;
    chosen = '';
    cancelHoldId = '';
    initVarOpen = false;
    act = tabAction[view.tab];
    draw();
  }
  function searchOwners() {
    owners.innerHTML = directory(filter.value, kind) || option('', '没有找到，请换个名字');
    selectOwner(owners.value);
  }
  filter.oninput = searchOwners;
  owners.onchange = () => selectOwner(owners.value);
  for (const b of root.querySelectorAll<HTMLButtonElement>('.as-kinds button')) {
    b.onclick = () => {
      kind = b.dataset.kind || '';
      filter.value = '';
      for (const item of root.querySelectorAll('.as-kinds button')) item.setAttribute('aria-pressed', String(item === b));
      searchOwners();
    };
  }

  root.onchange = e => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement) || !t.dataset.initvarId) return;
    const proposal = proposalFor(actor());
    if (!proposal) return;
    const selected = selectedSetFor(proposal);
    const cid = t.dataset.initvarId;
    if (t.checked) selected.add(cid);
    else selected.delete(cid);
    syncInitVarSummary(proposal);
  };

  root.onclick = e => {
    const targetEl = e.target as Element;

    const loanBtn = targetEl.closest<HTMLButtonElement>('[data-loan-mode]');
    if (loanBtn && !loanBtn.disabled) {
      const nextMode = loanBtn.dataset.loanMode as LoanMode;
      const currentAcc = root.querySelector<HTMLSelectElement>('form [name="account"]')?.value || chosen;
      loanMode = nextMode;
      act = nextMode === 'ext_in' ? 'borrow' : 'loan';
      chosen = currentAcc;
      form();
      return;
    }

    const recipBtn = targetEl.closest<HTMLButtonElement>('[data-recip-mode]');
    if (recipBtn && !recipBtn.disabled) {
      recipMode = recipBtn.dataset.recipMode as RecipMode;
      const keep =
        root.querySelector<HTMLSelectElement>('form [name="hold"]')?.value ||
        root.querySelector<HTMLSelectElement>('form [name="account"]')?.value ||
        root.querySelector<HTMLSelectElement>('form [name="item"]')?.value ||
        chosen;
      chosen = keep;
      form();
      return;
    }

    const code = targetEl.closest<HTMLElement>('[data-asset]')?.dataset.asset;
    if (!code) return;
    const sep = code.indexOf(':');
    const key = sep < 0 ? code : code.slice(0, sep);
    const val = sep < 0 ? '' : code.slice(sep + 1);

    if (key === 'ask') return ask(actor(), val as AssetTask);
    if (key === 'recheck') return stage({ op: 'recheck', id: val });
    if (key === 'undo') return back();

    if (key === 'initvar') {
      initVarOpen = !initVarOpen;
      cancelHoldId = '';
      draw();
      root.querySelector('.as-scroll')?.scrollTo?.(0, 0);
      return;
    }
    if (key === 'initvar-close') {
      initVarOpen = false;
      draw();
      return;
    }
    if (key === 'initvar-preset') {
      const proposal = proposalFor(actor());
      if (!proposal) return;
      const selected = selectedSetFor(proposal);
      selected.clear();
      if (val === 'recommended') {
        for (const c of proposal.candidates) if (c.defaultSelected && !c.blockedByBridge) selected.add(c.id);
      } else if (val === 'all') {
        for (const c of proposal.candidates) {
          if (c.blockedByBridge) continue;
          if (selected.size >= INITVAR_LIMITS.maxBatchOps) break;
          selected.add(c.id);
        }
      }
      for (const cb of root.querySelectorAll<HTMLInputElement>('[data-initvar-id]')) {
        cb.checked = !cb.disabled && selected.has(cb.dataset.initvarId!);
      }
      syncInitVarSummary(proposal);
      return;
    }
    if (key === 'initvar-submit') {
      const proposal = proposalFor(actor());
      if (!proposal) return;
      const res = selectInitVarOps(proposal.candidates, selectedSetFor(proposal));
      if (!res.ops.length) {
        opts?.onNotice?.('请至少勾选一项可导入的初始资产。', true);
        return;
      }
      stage(res.ops, '从 [InitVar] 导入初始资产');
      return;
    }

    if (key === 'hold-settle') {
      const h = openHolds().find(v => v.id === val);
      if (!h || blocked('settle_hold', h.id)) return;
      const quick = quickSettleHoldOp(s, h);
      if (quick) {
        stage(quick);
        return;
      }
      act = 'settle_hold';
      chosen = h.id;
      recipMode = 'internal';
      form();
      const targetForm = rootEl('form');
      targetForm.scrollTop = 0;
      targetForm.scrollIntoView?.({ block: 'start' });
      return;
    }
    if (key === 'hold-cancel-toggle') {
      if (blocked('cancel_hold', val)) return;
      cancelHoldId = cancelHoldId === val ? '' : val;
      refreshHoldsDom();
      return;
    }
    if (key === 'hold-cancel-close') {
      cancelHoldId = '';
      refreshHoldsDom();
      return;
    }
    if (key === 'hold-cancel-go') {
      if (blocked('cancel_hold', val)) return;
      const inp = [...root.querySelectorAll<HTMLInputElement>('[data-hold-cancel-reason]')].find(
        el => el.dataset.holdCancelReason === val,
      );
      const reason = (inp?.value || '').trim();
      cancelHoldId = '';
      stage({ op: 'cancel_hold', hold: val, ...(reason ? { reason } : {}) });
      return;
    }

    if (key === 'tab') {
      e.preventDefault();
      view.tab = Number(val);
      view.holdsOnly = undefined;
      initVarOpen = false;
      cancelHoldId = '';
      act = tabAction[view.tab];
      chosen = '';
      draw();
      // Narrow layout shares the scroller with the picker and transaction form.
      const port = root.closest<HTMLElement>('.as-root');
      const lead = rootEl('.as-lead');
      if (port) port.scrollTop -= Math.max(0, port.getBoundingClientRect().top - lead.getBoundingClientRect().bottom);
      rootEl('nav .as-active').focus({ preventScroll: true });
      return;
    }

    if (!Object.hasOwn(assetActions, key)) return;
    act = key as Action;
    chosen = val || '';
    if (act === 'borrow') loanMode = 'ext_in';
    else if (act === 'loan') loanMode = 'internal';
    recipMode = 'internal';
    form();
    const targetForm = rootEl('form');
    targetForm.scrollTop = 0;
    targetForm.scrollIntoView?.({ block: 'start' });
  };

  const edit = view.edit;
  view.edit = undefined;
  if (edit && inv().some(x => x.id === edit)) {
    act = 'change';
    chosen = edit;
  }
  draw();
  if (chosen) rootEl('form').scrollIntoView?.({ block: 'start' });
}
