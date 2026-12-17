import { afterEach, describe, expect, it, vi } from 'vitest';
import { sideStepKey, type CampaignData, type OriginalEvent, type OriginalOrder, type SideLine } from '../../src/core';
import { compareLines, type GNode, type GraphData } from '../../src/core/ui/graph';
import { aggregateOverviewLinks, labelOf } from '../../src/core/ui/overview';
import type { OverviewLane } from '../../src/core/ui/overview-model';
import {
  buildSideLineCards,
  chooseScene,
  esc,
  extraRowMeta,
  isReferenceOnly,
  isUnclassified,
  paginateSideLines,
  resolveSideLines,
  sidePageSize,
  sideStatusLabels,
} from '../../src/hosts/sillytavern/original-order-ui';
import { confirmDialog } from '../../src/hosts/sillytavern/ui';
import { localOptions, ranges } from '../../src/hosts/sillytavern/workshop-data';
import { studioReadings } from '../../src/hosts/sillytavern/world-studio';

const makeRow = (id: string, story?: OriginalEvent['story'], source = '支线卷·港口'): OriginalEvent => ({
  id,
  tick: 480,
  title: `事件-${id}`,
  summary: '雨夜灯塔亮起。',
  timeNote: '日期 · 推定',
  source,
  ...(story ? { story } : {}),
});

const makeGraph = (nodes: GNode[]): GraphData => ({
  nodes,
  edges: [],
  nowTick: 480,
  arcs: [],
  origin: { y: 2026, m: 1, d: 1 },
});

describe('m3 ui fixes', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('escapes single quotes and HTML characters in original-order-ui esc()', () => {
    expect(esc(`a&b<c>d"e'f`)).toBe('a&amp;b&lt;c&gt;d&quot;e&#39;f');
  });

  it('unlocks side stories while keeping past/fiction/rule/unknown locked, and marks unclassified rows', () => {
    const order: OriginalOrder = { version: 1, ids: ['m1'], startId: 'm1' };
    const sideRow = makeRow('s1', { kind: 'side', reason: '可选支线' });
    const mainRow = makeRow('m2', { kind: 'main', reason: '主线推进' });
    const plainRow = makeRow('u0');
    const locked = (['past', 'fiction', 'rule', 'unknown'] as const).map((k) =>
      makeRow(`ref_${k}`, { kind: k, reason: '非主线资料' }),
    );

    expect(isReferenceOnly(sideRow)).toBe(false);
    expect(isReferenceOnly(mainRow)).toBe(false);
    expect(isReferenceOnly(plainRow)).toBe(false);
    for (const r of locked) expect(isReferenceOnly(r)).toBe(true);

    expect(chooseScene(order, sideRow, undefined, false)?.ids).toEqual(['m1', 's1']);
    expect(chooseScene(order, plainRow, 'm1', false)?.ids).toEqual(['u0', 'm1']);
    for (const r of locked) expect(chooseScene(order, r, undefined, true)).toBe(order);

    expect(isUnclassified(plainRow)).toBe(true);
    expect(isUnclassified(mainRow)).toBe(false);
    expect(extraRowMeta(plainRow)).toContain('未分类');
    expect(extraRowMeta(sideRow)).toContain('支线');
    expect(extraRowMeta(mainRow)).toContain('主线');
  });

  it('resolves, derives state labels/progress, and paginates independent side lines at 20 per page', () => {
    const savedLine: SideLine = {
      id: 'sl_1',
      title: '灯塔修缮',
      category: 'side',
      objectives: [
        { id: 'o1', title: '找回齿轮', summary: '在旧仓库找到齿轮。' },
        { id: 'o2', title: '点亮主灯', summary: '登上塔顶重启主灯。' },
      ],
    };
    const expiredLine: SideLine = {
      id: 'sl_2',
      title: '失落的信',
      category: 'optional',
      objectives: [{ id: 'o1', title: '交给邮差', summary: '赶在封港前交付。' }],
      failConditions: { deadlineOriginalId: 'm_deadline' },
    };

    const rows = [
      makeRow('s1', { kind: 'side', reason: '支线' }, '支线卷/码头/第一幕'),
      makeRow('s2', { kind: 'side', reason: '支线' }, '支线卷/码头/第二幕'),
    ];
    expect(resolveSideLines({ sideLines: [savedLine] }, rows)).toEqual({ lines: [savedLine], preview: false });
    const preview = resolveSideLines({}, rows);
    expect(preview.preview).toBe(true);
    expect(preview.lines.length).toBeGreaterThan(0);

    const applied = [
      {
        interp: {
          role: 'gm',
          flashback: false,
          records: [
            {
              evidenceKind: 'direct',
              sideStepIds: [sideStepKey('sl_1', 'o1')],
              occurrences: [{ origin: 'gm' }],
            },
          ],
        },
      },
    ] as unknown as Parameters<typeof buildSideLineCards>[1];
    const cards = buildSideLineCards([savedLine, expiredLine], applied, {
      passedOriginalIds: new Set(['m_deadline']),
    });
    expect(cards[0]).toMatchObject({
      status: 'active',
      statusLabel: sideStatusLabels.active,
      doneCount: 1,
      totalCount: 2,
      nextTitle: '点亮主灯',
    });
    expect(cards[1]).toMatchObject({
      status: 'expired',
      statusLabel: sideStatusLabels.expired,
      doneCount: 0,
      totalCount: 1,
    });

    const items = Array.from({ length: 45 }, (_, i) => i);
    expect(sidePageSize).toBe(20);
    expect(paginateSideLines(items, 0)).toMatchObject({ page: 0, pages: 3, total: 45 });
    expect(paginateSideLines(items, 0).items).toHaveLength(20);
    expect(paginateSideLines(items, 2).items).toHaveLength(5);
    expect(paginateSideLines(items, 99).page).toBe(2);
    expect(paginateSideLines(items, -3).page).toBe(0);
  });

  it('preserves enacted flag when aggregating overview links and keeps optional suffixes in labelOf', () => {
    const where = new Map([
      ['a1', { line: 0, x: 10, y: 20 }],
      ['b1', { line: 1, x: 80, y: 60 }],
    ]);
    const groups = aggregateOverviewLinks(
      [
        { from: 'a1', to: 'b1', kind: 'related' },
        { from: 'a1', to: 'b1', kind: 'enacted' },
      ],
      where,
      'b1',
    );
    const pair = groups.get('0/10/1/80');
    expect(pair).toMatchObject({ count: 2, active: true, enacted: true });

    const lane = (title: string) => ({ id: 'x', title, side: 'pack', nodes: [] }) as unknown as OverviewLane;
    expect(labelOf(lane('支线 · 可选'))).toContain('可选');
    expect(labelOf(lane('其他原作 · 可加入顺位'))).toContain('可加入');
  });

  it('registers lookahead ranges in workshop-data and validates localOptions', () => {
    expect(ranges.orderLookahead).toEqual([0, 10]);
    expect(ranges.alignmentLookahead).toEqual([0, 10]);
    const camp = (ws: Record<string, unknown>) => ({ workshopSettings: ws }) as unknown as CampaignData;
    expect(localOptions(camp({ orderLookahead: 0, alignmentLookahead: 10 }))).toEqual({
      orderLookahead: 0,
      alignmentLookahead: 10,
    });
    expect(localOptions(camp({ orderLookahead: -1, alignmentLookahead: 11 }))).toEqual({});
  });

  it('recognizes dream_ entries alongside fiction_ and story_ in world-studio studioReadings', () => {
    const hex = 'a1b2c3d4e5f60123456789ab';
    const note = (name: string, extra: Record<string, unknown> = {}) =>
      JSON.stringify({
        version: 1,
        reality: 'dream_vision',
        ...extra,
        record: {
          kind: 'history',
          name,
          text: '雾中的钟楼倒影。',
          result: '醒来后只剩潮湿的回声。',
          condition: '',
          ...(extra.record as Record<string, unknown> | undefined),
        },
      });
    const out = studioReadings([
      { id: 'story_1', kind: 'editorial', title: '世界规则 · 潮汐律', locator: 'loc', notes: '常设规则正文' },
      { id: `fiction_${hex}`, kind: 'editorial', title: '虚构作品 · 雾港札记', locator: 'loc', notes: note('雾港札记') },
      { id: `dream_${hex}`, kind: 'editorial', title: '梦境幻象 · 钟楼残梦', locator: 'loc', notes: note('钟楼残梦') },
      { id: `dream_${hex}`, kind: 'editorial', title: '虚构作品 · 钟楼残梦', locator: 'loc', notes: note('钟楼残梦') },
      { id: `dream_${hex}`, kind: 'editorial', title: '梦境幻象 · 门控梦境', locator: 'loc', notes: note('门控梦境', { gate: { kind: 'flag' } }) },
      { id: `dream_${hex}`, kind: 'editorial', title: '梦境幻象 · 已排除', locator: 'loc', notes: note('已排除', { record: { exclude: true } }) },
    ]);
    expect(out.map((r) => r.title)).toEqual([
      '世界规则 · 潮汐律',
      '虚构作品 · 雾港札记',
      '梦境幻象 · 钟楼残梦',
    ]);
    expect(out[2].notes).toBe('雾中的钟楼倒影。\n醒来后只剩潮湿的回声。');
  });

  it('caps compareLines to 60 entries by default and expands with limit', () => {
    const nodes: GNode[] = Array.from({ length: 130 }, (_, i) => ({
      id: `n${i}`,
      title: `幕-${i}`,
      tick: 480 + i,
      lane: 'FREE',
      when: 'D0',
      summary: '摘要',
    }));
    const pack = makeGraph(nodes);
    const current = makeGraph([]);
    const first = compareLines(pack, current, '');
    expect(first.match(/<details>/g)?.length).toBe(60);
    expect(first).toContain('data-act="compare-more"');
    expect(first).toContain('60 / 130');

    const second = compareLines(pack, current, '', 120);
    expect(second.match(/<details>/g)?.length).toBe(120);
    expect(second).toContain('data-act="compare-more"');

    const all = compareLines(pack, current, '', 180);
    expect(all.match(/<details>/g)?.length).toBe(130);
    expect(all).not.toContain('data-act="compare-more"');
  });

  it('confirmDialog falls back to global confirm when dialog.showModal is unavailable, and uses textContent safely', async () => {
    const nativeConfirm = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
    vi.stubGlobal('confirm', nativeConfirm);
    vi.stubGlobal('document', undefined);
    expect(await confirmDialog('删除吗？')).toBe(true);
    expect(await confirmDialog('取消吗？')).toBe(false);

    vi.stubGlobal('document', {
      body: { append: vi.fn() },
      createElement: () => ({}),
      activeElement: null,
    });
    nativeConfirm.mockReturnValueOnce(true);
    expect(await confirmDialog('无 showModal')).toBe(true);

    type Listener = (ev: { preventDefault: () => void }) => void;
    interface FakeEl {
      tag: string;
      className: string;
      id: string;
      type: string;
      textContent: string;
      open: boolean;
      removed: boolean;
      focused: boolean;
      children: FakeEl[];
      innerHTML: string;
      setAttribute(k: string, v: string): void;
      getAttribute(k: string): string | undefined;
      append(...nodes: FakeEl[]): void;
      addEventListener(ev: string, fn: Listener): void;
      dispatch(ev: string): boolean;
      focus(): void;
      remove(): void;
      showModal?(): void;
      close?(): void;
    }
    const makeEl = (tag: string): FakeEl => {
      const listeners = new Map<string, Listener[]>();
      const attrs = new Map<string, string>();
      const children: FakeEl[] = [];
      let rawInner = '';
      const el: FakeEl = {
        tag,
        className: '',
        id: '',
        type: '',
        textContent: '',
        open: false,
        removed: false,
        focused: false,
        children,
        get innerHTML() {
          return rawInner;
        },
        set innerHTML(v: string) {
          rawInner = v;
        },
        setAttribute: (k: string, v: string) => { attrs.set(k, v); },
        getAttribute: (k: string) => attrs.get(k),
        append: (...nodes: FakeEl[]) => { children.push(...nodes); },
        addEventListener: (ev: string, fn: Listener) => {
          listeners.set(ev, [...(listeners.get(ev) ?? []), fn]);
        },
        dispatch: (ev: string) => {
          let prevented = false;
          for (const fn of listeners.get(ev) ?? []) fn({ preventDefault: () => { prevented = true; } });
          return prevented;
        },
        focus: () => { el.focused = true; },
        remove: () => { el.removed = true; },
        ...(tag === 'dialog'
          ? {
              showModal: () => { el.open = true; },
              close: () => { el.open = false; el.dispatch('close'); },
            }
          : {}),
      };
      return el;
    };

    const bodyChildren: FakeEl[] = [];
    const prior = { focus: vi.fn() };
    vi.stubGlobal('document', {
      body: { append: (n: ReturnType<typeof makeEl>) => bodyChildren.push(n) },
      createElement: makeEl,
      activeElement: prior,
    });

    const xss = '<img src=x onerror=alert(1)>';
    const pOk = confirmDialog(xss, '<b>标题</b>');
    const dlgOk = bodyChildren.at(-1)!;
    expect(dlgOk.className).toBe('ce-confirm-dialog');
    expect(dlgOk.getAttribute('aria-modal')).toBe('true');
    expect(dlgOk.innerHTML).toBe('');
    expect(dlgOk.children[0].children[0].textContent).toBe('<b>标题</b>');
    expect(dlgOk.children[1].textContent).toBe(xss);
    const [cancelBtn, okBtn] = dlgOk.children[2].children;
    expect(cancelBtn.focused).toBe(true);
    okBtn.dispatch('click');
    expect(await pOk).toBe(true);
    expect(dlgOk.removed).toBe(true);
    expect(prior.focus).toHaveBeenCalledTimes(1);

    const pCancel = confirmDialog('确认取消？');
    const dlgCancel = bodyChildren.at(-1)!;
    dlgCancel.children[2].children[0].dispatch('click');
    expect(await pCancel).toBe(false);

    const pEsc = confirmDialog('按 Esc 取消？');
    const dlgEsc = bodyChildren.at(-1)!;
    expect(dlgEsc.dispatch('cancel')).toBe(true);
    expect(await pEsc).toBe(false);
    expect(dlgEsc.removed).toBe(true);
  });
});
