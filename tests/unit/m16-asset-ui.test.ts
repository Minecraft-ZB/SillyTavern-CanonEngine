import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  assetState,
  guardLedger,
  type AssetActor,
  type AssetBatch,
  type AssetOperation,
  type CardBridge,
} from '../../src/core';
import {
  actorOpenHolds,
  isActionBlockedByBridge,
  quickSettleHoldOp,
  renderAssets,
  type AssetView,
} from '../../src/hosts/sillytavern/asset-ui';
import { assetStyle } from '../../src/hosts/sillytavern/asset-style';
import { isLocalLedgerValidationError, postCommitAssetTab } from '../../src/hosts/sillytavern/workshop';
import type { Draft } from '../../src/hosts/sillytavern/workshop-data';
import type { InitVarRawEntry } from '../../src/hosts/sillytavern/atlas-initvar';
import { ROOT } from './helpers';

const anchor = { messageId: 'm0', variantId: 'v0', contentHash: 'h0', role: 'gm' as const };
const actors: AssetActor[] = [
  { id: 'p', name: '林晚', kind: 'person', player: true, local: true },
  { id: 'n', name: '沈舟', kind: 'person', local: true },
  { id: 'org', name: '白帆商会', kind: 'organization', local: true },
];

function makeSave(...batches: AssetOperation[][]) {
  const assetJournal: AssetBatch[] = batches.map((ops, i) => ({
    id: `b${i}`,
    at: i + 1,
    anchor,
    ops,
  }));
  return {
    chatId: 'c1',
    sessionId: 's1',
    branchId: 'br1',
    enabled: true,
    revision: 1,
    manifest: [anchor],
    assetJournal,
  };
}

function makeBridge(money: boolean, items: boolean): CardBridge {
  return {
    stamp: 'st1',
    money,
    items,
    context: '',
    rows: [
      { group: 'money', label: '原卡钱包', value: '500 银币', shared: false },
      { group: 'items', label: '原卡背包', value: '旧罗盘', shared: false },
    ],
    floor: 0,
    swipe: 0,
  };
}

/** Minimal DOM harness to execute renderAssets() and inspect rendered markup & click delegation in Node vitest. */
function makeMiniDom() {
  class MiniEl {
    tagName: string;
    innerHTML = '';
    textContent = '';
    value = '';
    checked = false;
    disabled = false;
    hidden = false;
    open = false;
    dataset: Record<string, string> = {};
    attrs: Record<string, string> = {};
    children: MiniEl[] = [];
    parentElement: MiniEl | null = null;
    scrollTop = 0;
    oninput: ((e: any) => void) | null = null;
    onchange: ((e: any) => void) | null = null;
    onclick: ((e: any) => void) | null = null;
    onsubmit: ((e: any) => void) | null = null;
    onkeydown: ((e: any) => void) | null = null;
    private sub = new Map<string, MiniEl>();

    constructor(tag: string) {
      this.tagName = tag.toUpperCase();
    }
    setAttribute(k: string, v: string) { this.attrs[k] = v; }
    focus() {}
    scrollIntoView() {}
    scrollTo() {}
    replaceChildren(...nodes: MiniEl[]) { this.children = nodes; }
    remove() { this.innerHTML = ''; }
    get firstElementChild(): MiniEl | null { return this.innerHTML ? this : null; }
    replaceWith(el: MiniEl) { this.innerHTML = el.innerHTML; this.open = el.open; }
    getBoundingClientRect() { return { top: 0, bottom: 40, left: 0, right: 300, width: 300, height: 40 }; }
    insertAdjacentHTML(pos: string, html: string) {
      if (pos === 'afterbegin') this.innerHTML = html + this.innerHTML;
      else this.innerHTML += html;
    }
    closest<T = MiniEl>(sel: string): T | null {
      if (sel === '[data-asset]' && this.dataset.asset) return this as unknown as T;
      if (sel === '[data-loan-mode]' && this.dataset.loanMode) return this as unknown as T;
      if (sel === '[data-recip-mode]' && this.dataset.recipMode) return this as unknown as T;
      if (sel === '.as-root') return null;
      return null;
    }
    private ensure(sel: string, tag = 'div'): MiniEl {
      let found = this.sub.get(sel);
      if (!found) {
        found = new MiniEl(tag);
        found.parentElement = this;
        this.sub.set(sel, found);
      }
      return found;
    }
    querySelector<T = MiniEl>(sel: string): T | null {
      if (sel === '.as-scroll') {
        const body = this.sub.get('[data-as-body]');
        if (body) return body as unknown as T;
      }
      if (sel === 'section') return this.ensure('[data-as-body]', 'section') as unknown as T;
      if (sel === '[data-as-body]') return this.ensure('[data-as-body]', 'section') as unknown as T;
      if (sel === 'form') return this.ensure('form', 'form') as unknown as T;
      if (sel === '.as-tools') return this.ensure('.as-tools', 'div') as unknown as T;
      if (sel === 'aside input') return this.ensure('aside input', 'input') as unknown as T;
      if (sel === 'aside select') return this.ensure('aside select', 'select') as unknown as T;
      if (sel === '.as-lead' || sel === 'nav .as-active') return this.ensure(sel, 'div') as unknown as T;
      if (sel === '[data-as-holds]') {
        const body = this.sub.get('[data-as-body]');
        return body?.innerHTML.includes('data-as-holds') ? (this.ensure('[data-as-holds]', 'details') as unknown as T) : null;
      }
      if (sel.startsWith('form [name="') || sel.startsWith('form [name=')) {
        const name = sel.replace(/^form \[name="?([^"\]]+)"?\]$/, '$1');
        const formHtml = this.sub.get('form')?.innerHTML || '';
        if (!formHtml.includes(`name="${name}"`)) return null;
        return this.ensure(sel, name === 'terms' ? 'textarea' : 'input') as unknown as T;
      }
      if (sel === '[data-terms-count]') return this.ensure(sel, 'span') as unknown as T;
      if (sel === '[data-initvar-count]' || sel === '[data-initvar-warn]' || sel === '[data-asset="initvar-submit"]') {
        return this.ensure(sel, 'span') as unknown as T;
      }
      if (sel === '[data-witnesses]') return this.ensure(sel, 'div') as unknown as T;
      return null;
    }
    querySelectorAll<T = MiniEl>(sel: string): T[] {
      if (sel === '[data-hold-cancel-reason]') {
        const inp = this.sub.get('cancelReason');
        return inp ? ([inp] as unknown as T[]) : [];
      }
      return [];
    }
    setCancelReason(holdId: string, val: string) {
      const inp = this.ensure('cancelReason', 'input');
      inp.dataset.holdCancelReason = holdId;
      inp.value = val;
    }
    clickDataset(key: 'asset' | 'loanMode' | 'recipMode', val: string) {
      const target = new MiniEl('button');
      target.dataset[key] = val;
      this.onclick?.({ target, preventDefault() {} });
    }
    bodyHtml() { return this.sub.get('[data-as-body]')?.innerHTML || ''; }
    toolsHtml() { return this.sub.get('.as-tools')?.innerHTML || ''; }
    formHtml() { return this.sub.get('form')?.innerHTML || ''; }
    holdsHtml() { return this.sub.get('[data-as-holds]')?.innerHTML || ''; }
  }
  const origDoc = (globalThis as any).document;
  (globalThis as any).document = {
    createElement: (tag: string) => new MiniEl(tag),
  };
  return {
    root: new MiniEl('div'),
    restore: () => {
      if (origDoc === undefined) delete (globalThis as any).document;
      else (globalThis as any).document = origDoc;
    },
  };
}

describe('M16 Wave 2 Stream A · Asset UI helpers, holds, external debts & InitVar import', () => {
  it('filters actorOpenHolds across owner, target, and dest purse owner while excluding settled/cancelled holds', () => {
    const save = makeSave(
      [
        { op: 'open', owner: 'p', name: '主钱包', currency: '银币', amount: '200' },
        { op: 'open', owner: 'n', name: '沈舟钱包', currency: '银币', amount: '50' },
        { op: 'open', owner: 'org', name: '商会金库', currency: '银币', amount: '500' },
        { op: 'register', owner: 'p', name: '海图', count: 2 },
      ],
      [
        { op: 'hold_money', account: 'ab0-0', amount: '30', dest: 'ab0-1', reason: '货款' },
        { op: 'hold_money', account: 'ab0-2', amount: '40', target: 'p', reason: '分红' },
        { op: 'hold_item', item: 'ib0-3', count: 1, counterparty: '拍卖行', reason: '寄拍' },
        { op: 'hold_money', account: 'ab0-1', amount: '10', counterparty: '客栈', reason: '房费' },
      ],
      [{ op: 'cancel_hold', hold: 'hmb1-3', reason: '退房' }],
    );
    const state = assetState(save);
    expect(actorOpenHolds(state, 'p').map(h => h.id)).toEqual(['hmb1-0', 'hmb1-1', 'hib1-2']);
    expect(actorOpenHolds(state, 'n').map(h => h.id)).toEqual(['hmb1-0']); // involved via dest purse owner!
    expect(actorOpenHolds(state, 'org').map(h => h.id)).toEqual(['hmb1-1']);
  });

  it('computes quickSettleHoldOp accurately for pinned, unique-purse, external, and ambiguous holds', () => {
    const save = makeSave(
      [
        { op: 'open', owner: 'p', name: '主钱包', currency: '银币', amount: '200' },
        { op: 'open', owner: 'n', name: '沈舟银袋', currency: '银币', amount: '10' },
        { op: 'open', owner: 'org', name: '商会主账', currency: '银币', amount: '10' },
        { op: 'open', owner: 'org', name: '商会备账', currency: '银币', amount: '20' },
        { op: 'register', owner: 'p', name: '火漆印', count: 3 },
      ],
      [
        { op: 'hold_money', account: 'ab0-0', amount: '10', dest: 'ab0-1' }, // pinned dest
        { op: 'hold_money', account: 'ab0-0', amount: '10', counterparty: '关税局' }, // external
        { op: 'hold_money', account: 'ab0-0', amount: '10', target: 'n' }, // target with 1 matching purse
        { op: 'hold_money', account: 'ab0-0', amount: '10', target: 'org' }, // target with 2 matching purses -> ambiguous
        { op: 'hold_money', account: 'ab0-0', amount: '10' }, // unpinned -> form
        { op: 'hold_item', item: 'ib0-4', count: 1, target: 'n' }, // pinned item target
        { op: 'hold_item', item: 'ib0-4', count: 1, counterparty: '邮驿' }, // pinned item external
        { op: 'hold_item', item: 'ib0-4', count: 1 }, // unpinned item -> form
      ],
    );
    const state = assetState(save);
    expect(quickSettleHoldOp(state, state.holds[0])).toEqual({ op: 'settle_hold', hold: 'hmb1-0', dest: 'ab0-1' });
    expect(quickSettleHoldOp(state, state.holds[1])).toEqual({ op: 'settle_hold', hold: 'hmb1-1' });
    expect(quickSettleHoldOp(state, state.holds[2])).toEqual({ op: 'settle_hold', hold: 'hmb1-2', dest: 'ab0-1' });
    expect(quickSettleHoldOp(state, state.holds[3])).toBeNull();
    expect(quickSettleHoldOp(state, state.holds[4])).toBeNull();
    expect(quickSettleHoldOp(state, state.holds[5])).toEqual({ op: 'settle_hold', hold: 'hib1-5' });
    expect(quickSettleHoldOp(state, state.holds[6])).toEqual({ op: 'settle_hold', hold: 'hib1-6' });
    expect(quickSettleHoldOp(state, state.holds[7])).toBeNull();
  });

  it('guards CardBridge money/items domains accurately across all M16 actions and hold kinds', () => {
    const save = makeSave(
      [
        { op: 'open', owner: 'p', name: '钱包', currency: '元', amount: '100' },
        { op: 'register', owner: 'p', name: '怀表', count: 1 },
      ],
      [
        { op: 'hold_money', account: 'ab0-0', amount: '10', counterparty: '驿站' },
        { op: 'hold_item', item: 'ib0-1', count: 1, counterparty: '当铺' },
      ],
    );
    const state = assetState(save);
    const moneyOnly = makeBridge(true, false);
    const itemsOnly = makeBridge(false, true);
    const both = makeBridge(true, true);

    expect(isActionBlockedByBridge('hold_money', state, moneyOnly, 'p', 'p')).toBe(true);
    expect(isActionBlockedByBridge('borrow', state, moneyOnly, 'p', 'p')).toBe(true);
    expect(isActionBlockedByBridge('forgive', state, moneyOnly, 'p', 'p')).toBe(true);
    expect(isActionBlockedByBridge('settle_hold', state, moneyOnly, 'p', 'p', 'hmb1-0')).toBe(true);
    expect(isActionBlockedByBridge('cancel_hold', state, moneyOnly, 'p', 'p', 'hmb1-0')).toBe(true);
    expect(isActionBlockedByBridge('hold_item', state, moneyOnly, 'p', 'p')).toBe(false);
    expect(isActionBlockedByBridge('settle_hold', state, moneyOnly, 'p', 'p', 'hib1-1')).toBe(false);
    expect(isActionBlockedByBridge('cancel_hold', state, moneyOnly, 'p', 'p', 'hib1-1')).toBe(false);

    expect(isActionBlockedByBridge('hold_item', state, itemsOnly, 'p', 'p')).toBe(true);
    expect(isActionBlockedByBridge('settle_hold', state, itemsOnly, 'p', 'p', 'hib1-1')).toBe(true);
    expect(isActionBlockedByBridge('hold_money', state, itemsOnly, 'p', 'p')).toBe(false);
    expect(isActionBlockedByBridge('borrow', state, itemsOnly, 'p', 'p')).toBe(false);
    expect(isActionBlockedByBridge('forgive', state, itemsOnly, 'p', 'p')).toBe(false);
    expect(isActionBlockedByBridge('settle_hold', state, itemsOnly, 'p', 'p', 'hmb1-0')).toBe(false);

    expect(isActionBlockedByBridge('settle_hold', state, both, 'p', 'p')).toBe(true);
    expect(isActionBlockedByBridge('cancel_hold', state, both, 'p', 'p')).toBe(true);
    // Non-player actors remain editable
    expect(isActionBlockedByBridge('hold_money', state, both, 'n', 'p')).toBe(false);
    expect(isActionBlockedByBridge('hold_item', state, both, 'n', 'p')).toBe(false);
  });

  it('classifies Module C ledger validation errors locally and maps postCommitAssetTab accurately', () => {
    for (const msg of [
      '该暂扣记录已结算或已退回，不能重复操作',
      '外部借入需指定出借方名称或目标主体',
      '核销金额超过未清金额',
      '请检查 terms 的长度、标签或空白',
      '已预设收款账户，不能改为外部对方',
      '金额必须大于零',
      '同批账户引用必须指向本批更早的登记账户操作',
    ]) {
      expect(isLocalLedgerValidationError(new Error(msg))).toBe(true);
    }
    expect(isLocalLedgerValidationError(new Error('HTTP 502 Bad Gateway'))).toBe(false);
    expect(isLocalLedgerValidationError(new Error('Invalid API key'))).toBe(false);

    expect(postCommitAssetTab([{ op: 'borrow', account: 'a0', amount: '10', counterparty: '银行' }])).toBe(3);
    expect(postCommitAssetTab([{ op: 'forgive', debt: 'd0' }])).toBe(3);
    expect(postCommitAssetTab([{ op: 'hold_money', account: 'a0', amount: '10' }])).toBe(2);
    expect(postCommitAssetTab([{ op: 'settle_hold', hold: 'hm1-0' }])).toBe(2);
    expect(postCommitAssetTab([{ op: 'cancel_hold', hold: 'hm1-0' }])).toBe(2);
    expect(postCommitAssetTab([{ op: 'hold_item', item: 'i0', count: 1 }])).toBe(0);
    expect(postCommitAssetTab([{ op: 'settle_hold', hold: 'hi1-0' }])).toBe(0);
    expect(postCommitAssetTab([{ op: 'cancel_hold', hold: 'hi1-0' }])).toBe(0);
    expect(postCommitAssetTab([{ op: 'equip', item: 'i0', slot: '手腕' }])).toBe(1);
    // Multi-op InitVar: open present -> 2, else -> 0
    expect(
      postCommitAssetTab(
        [
          { op: 'open', owner: 'p', name: '银币账户', currency: '银币', amount: '100' },
          { op: 'register', owner: 'p', name: '望远镜', count: 1 },
        ],
        '从 [InitVar] 导入初始资产',
      ),
    ).toBe(2);
    expect(
      postCommitAssetTab(
        [
          { op: 'register', owner: 'p', name: '望远镜', count: 1 },
          { op: 'register', owner: 'p', name: '怀表', count: 1 },
        ],
        '从 [InitVar] 导入初始资产',
      ),
    ).toBe(0);
    // Legacy AI bulk init ([14x register, 1x open], why='') keeps Tab 0 for v2-workshop.mjs compatibility
    expect(
      postCommitAssetTab(
        [
          { op: 'register', owner: 'p', name: '旧书 1', count: 1 },
          { op: 'open', owner: 'p', name: '零钱', currency: '元', amount: '1' },
        ],
        '',
      ),
    ).toBe(0);
  });

  it('renders 5 tabs cleanly with zero clutter on non-MVU cards, and exposes InitVar panel with CardBridge locks when candidates exist', () => {
    const dom = makeMiniDom();
    try {
      const save = makeSave([{ op: 'register', owner: 'p', name: '旧怀表', count: 1 }]);
      const draft = { actors, data: save, entries: [{ ...anchor, index: 0, text: '开局' }], sheets: new Map() } as unknown as Draft;
      const staged: { ops: AssetOperation | AssetOperation[]; why?: string }[] = [];
      const view: AssetView = { actor: 'p', tab: 0 };

      // 1. Non-MVU card (no initVarEntries, no holds): zero clutter!
      renderAssets(dom.root as unknown as HTMLElement, draft, view, false, (o, w) => staged.push({ ops: o, why: w }), vi.fn(), vi.fn());
      const body0 = dom.root.bodyHtml();
      expect(body0).toContain('data-asset="tab:0"');
      expect(body0).toContain('data-asset="tab:4"');
      expect(body0).not.toContain('data-asset="tab:5"');
      expect(dom.root.toolsHtml()).not.toContain('data-asset="initvar"');
      expect(body0).not.toContain('as-holds');
      expect(body0).toContain('暂扣/寄出');

      // 2. MVU card with [InitVar] + partial CardBridge (money locked, items editable)
      const initVarEntries: InitVarRawEntry[] = [
        {
          book: '白帆世界书',
          uid: '12',
          title: '[InitVar] 开局变量',
          content: JSON.stringify({
            玩家: {
              金币: 150,
              物品栏: { 旧怀表: { 数量: 1 }, 铜制罗盘: { 数量: 1, 描述: '指北用' } },
              装备: { 手腕: '皮护腕' },
              债务: { 帝国银行: { 欠款: 50, 币种: '金币', 条款: '月息3%' } },
            },
          }),
        },
      ];
      const bridgedDraft = { ...draft, bridge: makeBridge(true, false) } as unknown as Draft;
      renderAssets(
        dom.root as unknown as HTMLElement,
        bridgedDraft,
        { actor: 'p', tab: 0 },
        false,
        (o, w) => staged.push({ ops: o, why: w }),
        vi.fn(),
        vi.fn(),
        { initVarEntries },
      );
      expect(dom.root.toolsHtml()).toContain('data-asset="initvar"');

      // Open InitVar panel
      dom.root.clickDataset('asset', 'initvar');
      const panelHtml = dom.root.bodyHtml();
      expect(panelHtml).toContain('as-initvar-panel');
      expect(panelHtml).toContain('白帆世界书 #12');
      expect(panelHtml).toContain('由原卡变量桥接维护 · 已自动跳过');
      expect(panelHtml).toContain('账本已有');
      expect(panelHtml).toContain('已选 2 / 24 项'); // 铜制罗盘 + 皮护腕 (旧怀表 dup unchecked, 金币/帝国银行 bridge-blocked!)
      expect(panelHtml).toContain('0 费用预演导入（2 项）');

      // Submit InitVar import -> stages multi-op array with proper why and replays cleanly under guardLedger!
      dom.root.clickDataset('asset', 'initvar-submit');
      expect(staged).toHaveLength(1);
      expect(staged[0].why).toBe('从 [InitVar] 导入初始资产');
      expect(Array.isArray(staged[0].ops)).toBe(true);
      const ops = staged[0].ops as AssetOperation[];
      expect(ops).toHaveLength(2);
      expect(ops.map(o => o.name)).toEqual(['铜制罗盘', '皮护腕']);
      const rawBefore = assetState(save);
      const next = assetState(save, { id: 'iv1', at: 9, anchor, ops });
      expect(() => guardLedger(rawBefore, next, bridgedDraft.bridge, 'p')).not.toThrow();
    } finally {
      dom.restore();
    }
  });

  it('renders holds section, inline cancel, external debts with terms, and 3-way loan/borrow toggle without crashing', () => {
    const dom = makeMiniDom();
    try {
      const save = makeSave(
        [
          { op: 'open', owner: 'p', name: '主钱包', currency: '银币', amount: '300' },
          { op: 'open', owner: 'n', name: '沈舟钱包', currency: '银币', amount: '80' },
          { op: 'register', owner: 'p', name: '古铜钥匙', count: 2 },
        ],
        [
          { op: 'hold_money', account: 'ab0-0', amount: '50', dest: 'ab0-1', reason: '货款托管' },
          { op: 'hold_item', item: 'ib0-2', count: 1, counterparty: '拍卖行', reason: '寄拍' },
          { op: 'borrow', account: 'ab0-0', amount: '120', counterparty: '帝国银行', terms: '每月1日还20银币，逾期罚息', mode: 'existing' },
          { op: 'loan', account: 'ab0-0', amount: '40', counterparty: '港口商队', terms: '七日归还', mode: 'disburse' },
        ],
      );
      const draft = { actors, data: save, entries: [{ ...anchor, index: 0, text: '测试' }], sheets: new Map() } as unknown as Draft;
      const staged: AssetOperation[] = [];

      // Tab 0 shows item holds + jump link to Tab 2 money holds
      renderAssets(dom.root as unknown as HTMLElement, draft, { actor: 'p', tab: 0 }, false, o => staged.push(o as AssetOperation), vi.fn(), vi.fn());
      const tab0 = dom.root.bodyHtml();
      expect(tab0).toContain('as-holds');
      expect(tab0).toContain('物品暂扣');
      expect(tab0).toContain('另有 1 笔资金暂扣');

      // 1-click 签收成交 on pinned item hold stages settle_hold directly!
      dom.root.clickDataset('asset', 'hold-settle:hib1-1');
      expect(staged.at(-1)).toEqual({ op: 'settle_hold', hold: 'hib1-1' });

      // 1-click 拒收退回 opens inline reason form (zero native dialogs) and stages cancel_hold!
      dom.root.clickDataset('asset', 'hold-cancel-toggle:hib1-1');
      expect(dom.root.holdsHtml()).toContain('as-hold-cancel-inline');
      expect(dom.root.holdsHtml()).toContain('maxlength="100"');
      dom.root.setCancelReason('hib1-1', '临时撤拍');
      dom.root.clickDataset('asset', 'hold-cancel-go:hib1-1');
      expect(staged.at(-1)).toEqual({ op: 'cancel_hold', hold: 'hib1-1', reason: '临时撤拍' });

      // holdsOnly: true shows BOTH money hold and item hold together!
      renderAssets(dom.root as unknown as HTMLElement, draft, { actor: 'p', tab: 0, holdsOnly: true }, false, o => staged.push(o as AssetOperation), vi.fn(), vi.fn());
      const allHoldsHtml = dom.root.bodyHtml();
      expect(allHoldsHtml).toContain('待收 / 暂扣 · 全部 2 项');
      expect(allHoldsHtml).toContain('资金暂扣');
      expect(allHoldsHtml).toContain('物品暂扣');

      // Tab 2 shows purse quick action 冻结/汇出 + money holds
      renderAssets(dom.root as unknown as HTMLElement, draft, { actor: 'p', tab: 2 }, false, o => staged.push(o as AssetOperation), vi.fn(), vi.fn());
      const tab2 = dom.root.bodyHtml();
      expect(tab2).toContain('冻结/汇出');
      expect(tab2).toContain('货款托管');

      // Tab 3 renders external debts cleanly (zero acc()! null deref!), shows 外部对象, terms, 还款, 减免 / 核销, and 3-way toggle form!
      renderAssets(dom.root as unknown as HTMLElement, draft, { actor: 'p', tab: 3 }, false, o => staged.push(o as AssetOperation), vi.fn(), vi.fn());
      const tab3 = dom.root.bodyHtml();
      expect(tab3).toContain('向 帝国银行 借入');
      expect(tab3).toContain('借出给 港口商队');
      expect(tab3).toContain('as-badge-ext');
      expect(tab3).toContain('外部对象');
      expect(tab3).toContain('as-terms');
      expect(tab3).toContain('每月1日还20银币，逾期罚息');
      expect(tab3).toContain('forgive:db1-2');
      expect(tab3).toContain('减免 / 核销');

      const formLoan = dom.root.formHtml();
      expect(formLoan).toContain('as-mode-toggle');
      expect(formLoan).toContain('双方账户借出');
      expect(formLoan).toContain('借出给外部');
      expect(formLoan).toContain('向外部借入');
      expect(formLoan).toContain('name="terms"');
      expect(formLoan).toContain('maxlength="200"');
      expect(formLoan).toContain('0 / 200');

      // Switch 3-way toggle to 向外部借入 -> switches op to borrow!
      dom.root.clickDataset('loanMode', 'ext_in');
      const formBorrow = dom.root.formHtml();
      expect(formBorrow).toContain('预演外部借入');
      expect(formBorrow).toContain('出借方名称（外部）');

      // Click 减免 / 核销 -> switches to forgive form with terms preview
      dom.root.clickDataset('asset', 'forgive:db1-2');
      const formForgive = dom.root.formHtml();
      expect(formForgive).toContain('预演减免核销');
      expect(formForgive).toContain('每月1日还20银币，逾期罚息');
    } finally {
      dom.restore();
    }
  });

  it('enforces UI hygiene: zero native confirm/prompt, zero unsafe acc()!, complete CSS coverage, and sqlSync includeInitVar', () => {
    const assetUiSrc = readFileSync(join(ROOT, 'src/hosts/sillytavern/asset-ui.ts'), 'utf8');
    const workshopSrc = readFileSync(join(ROOT, 'src/hosts/sillytavern/workshop.ts'), 'utf8');

    for (const src of [assetUiSrc, workshopSrc]) {
      expect(src).not.toMatch(/\bwindow\.(?:confirm|prompt)\b|\b(?:confirm|prompt)\s*\(/);
    }
    expect(assetUiSrc).not.toMatch(/\bacc\s*\(/);
    expect(workshopSrc).toContain('resolveWorkshopSqlSyncScanOptions');
    expect(workshopSrc).toContain('includeInitVar: Boolean(baseline?.extractInitVar)');
    expect(workshopSrc).toMatch(/target\?:\s*\{account\?:boolean;item\?:string;tab\?:number;holds\?:boolean\}/);

    for (const token of [
      '.as-holds',
      '.as-hold-card',
      '.as-hold-cancel-inline',
      '.as-mode-toggle',
      '.as-terms',
      '.as-badge-ext',
      '.as-initvar-panel',
      '#ce-workshop .as-layout label.as-initvar-item{display:grid',
      '#ce-workshop .as-layout .as-hold-cancel-inline input{',
      '[data-asset=initvar]',
      'grid-column:1/-1',
      'min-height:44px',
    ]) {
      expect(assetStyle).toContain(token);
    }
  });
});
