import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  assetActions,
  assetContext,
  assetGuide,
  assetRows,
  assetState,
  debtParties,
  guardLedger,
  ledgerContext,
  visibleLedger,
  type AssetBatch,
  type AssetOperation,
  type CardBridge,
} from '../../src/core';
import { library } from '../../src/hosts/sillytavern/workshop-data';
import { assetInquiry, assetWish, checkAssetProposal, locateAssets } from '../../src/hosts/sillytavern/workshop-assets';
import { instructions } from '../../src/hosts/sillytavern/workshop-ai';
import { makeEngine, tick } from './fake';
import { ROOT } from './helpers';

const anchor = { messageId: 'm', variantId: 'v', contentHash: 'h', role: 'gm' };
const allowed = new Set(['a', 'b', 'c', 'org']);
const wallet = (owner: string, amount: string, name = '钱包', currency = '元'): AssetOperation => ({
  op: 'open',
  owner,
  name,
  currency,
  amount,
});
const add = (name: string, kind = 'item', owner = 'a', extra: AssetOperation = {}): AssetOperation => ({
  op: 'register',
  owner,
  name,
  kind,
  ...extra,
});

function build(...ops: AssetOperation[]) {
  const c = { assetJournal: [] as AssetBatch[], manifest: [anchor] };
  const post = (...batchOps: AssetOperation[]) => {
    const b: AssetBatch = { id: String(c.assetJournal.length), at: c.assetJournal.length, anchor: c.manifest.at(-1)!, ops: batchOps };
    const s = assetState(c, b, allowed);
    c.assetJournal.push(b);
    return s;
  };
  if (ops.length) post(...ops);
  return { c, post };
}

const bridge = (money: boolean, items: boolean): CardBridge => ({
  money,
  items,
  stamp: 's1',
  context: '原卡桥接',
  rows: [],
  floor: 0,
  swipe: 0,
});

describe('M16 complex assets: holds, external loans/borrow, forgive, CardBridge & workshop', () => {
  it('exports all 23 assetActions and assetGuide entries', () => {
    expect(Object.keys(assetActions)).toHaveLength(23);
    for (const op of ['hold_money', 'hold_item', 'settle_hold', 'cancel_hold', 'borrow', 'forgive', 'loan'] as const) {
      expect(assetActions[op]).toBeTruthy();
      expect(assetGuide).toContain(op + ' ');
    }
  });

  it('prevents double-spend with hold_money, enforces pinned recipients, and settles or refunds cleanly', () => {
    const { post, c } = build(wallet('a', '100'), wallet('b', '10'), wallet('c', '5'), wallet('a', '0', '副卡'), wallet('b', '0', '外币', '金'));
    // Hold 80 with pre-pinned dest b
    const s1 = post({ op: 'hold_money', account: 'a0-0', amount: '80', dest: 'a0-1', target: 'b', reason: '货款托管', note: '私密备注' });
    expect(s1.accounts[0].cents).toBe(2000);
    expect(s1.holds).toHaveLength(1);
    expect(s1.holds[0]).toMatchObject({ id: 'hm1-0', kind: 'money', status: 'open', cents: 8000, dest: 'a0-1', target: 'b', reason: '货款托管' });
    // Double-spend blocked
    expect(() => post({ op: 'expense', account: 'a0-0', amount: '20.01' })).toThrow(/余额/);
    // Validation errors on hold_money
    expect(() => post({ op: 'hold_money', account: 'a0-0', amount: '-5' })).toThrow(/非负/);
    expect(() => post({ op: 'hold_money', account: 'a0-0', amount: '0' })).toThrow(/大于零/);
    expect(() => post({ op: 'hold_money', account: 'a0-0', amount: '5', dest: 'a0-0' })).toThrow(/同币种/);
    expect(() => post({ op: 'hold_money', account: 'a0-0', amount: '5', dest: 'a0-4' })).toThrow(/同币种/);
    expect(() => post({ op: 'hold_money', account: 'a0-0', amount: '5', dest: 'a0-1', target: 'c' })).toThrow(/不一致/);
    expect(() => post({ op: 'hold_money', account: 'a0-0', amount: '5', dest: 'a0-1', counterparty: '商行' })).toThrow(/同时指定/);
    expect(() => post({ op: 'hold_money', account: 'a0-0', amount: '5', target: 'b', counterparty: '商行' })).toThrow(/同时指定/);

    // Cannot override pre-pinned recipient on settle_hold
    expect(() => post({ op: 'settle_hold', hold: 'hm1-0', dest: 'a0-2' })).toThrow(/预设/);
    expect(() => post({ op: 'settle_hold', hold: 'hm1-0', target: 'c' })).toThrow(/预设/);
    expect(() => post({ op: 'settle_hold', hold: 'hm1-0', counterparty: '陌生人' })).toThrow(/预设/);

    // Default settle_hold uses pre-pinned dest when omitted
    const s2 = post({ op: 'settle_hold', hold: 'hm1-0', reason: '已签收' });
    expect(s2.accounts[1].cents).toBe(9000);
    expect(s2.holds[0]).toMatchObject({ status: 'settled', resolution: '已签收' });
    // Double settle / cancel after settle blocked
    expect(() => post({ op: 'settle_hold', hold: 'hm1-0' })).toThrow(/不能重复/);
    expect(() => post({ op: 'cancel_hold', hold: 'hm1-0' })).toThrow(/不能重复/);

    // Unpinned hold_money: requires recipient on settle_hold
    post({ op: 'hold_money', account: 'a0-0', amount: '15', reason: '拍卖保证金' });
    expect(() => post({ op: 'settle_hold', hold: 'hm3-0' })).toThrow(/接收方/);
    const s4 = post({ op: 'cancel_hold', hold: 'hm3-0', reason: '流拍退回' });
    expect(s4.accounts[0].cents).toBe(2000);
    expect(s4.holds[1]).toMatchObject({ status: 'cancelled', resolution: '流拍退回' });
    expect(() => post({ op: 'cancel_hold', hold: 'hm3-0' })).toThrow(/不能重复/);

    // Same-owner two-purse in-transit hold_money + settle_hold allowed
    post({ op: 'hold_money', account: 'a0-0', amount: '10', dest: 'a0-3', reason: '跨行在途' });
    const s5 = post({ op: 'settle_hold', hold: 'hm5-0' });
    expect(s5.accounts[0].cents).toBe(1000);
    expect(s5.accounts[3].cents).toBe(1000);

    // Pre-pinned target without dest: settle to matching purse OR externally, reject wrong purse owner
    post({ op: 'hold_money', account: 'a0-0', amount: '5', target: 'b', reason: '待收尾款' });
    expect(() => post({ op: 'settle_hold', hold: 'hm7-0', dest: 'a0-2' })).toThrow(/不一致/);
    const s8 = post({ op: 'settle_hold', hold: 'hm7-0', dest: 'a0-1' });
    expect(s8.accounts[1].cents).toBe(9500);

    // External counterparty hold_money + settle_hold
    post({ op: 'hold_money', account: 'a0-0', amount: '3', counterparty: '城门税关', reason: '押金' });
    expect(() => post({ op: 'settle_hold', hold: 'hm9-0', dest: 'a0-1' })).toThrow(/预设/);
    const s10 = post({ op: 'settle_hold', hold: 'hm9-0' });
    expect(s10.accounts[0].cents).toBe(200);
    expect(s10.holds.at(-1)?.status).toBe('settled');

    // assetRows includes holds rows when holds exist
    const rows = assetRows(c);
    expect(rows.filter(r => r.kind === 'holds')).toHaveLength(5);
  });

  it('guards hold_item unique IDs, property locations, and smartly merges or recreates on cancel_hold', () => {
    const { post } = build(
      add('龙晶', 'item', 'a', { unique: 'DRG-1', known: ['c'] }),
      add('药水', 'item', 'a', { count: 10, condition: '完好' }),
      add('布袋', 'container', 'a'),
      add('商铺', 'property', 'a', { location: '港口街9号' }),
      add('匕首', 'item', 'a', { slot: '腰间' }),
    );
    // Guards: equipped, non-empty container, target === owner, target+counterparty
    expect(() => post({ op: 'hold_item', item: 'i0-4', target: 'b' })).toThrow(/卸下/);
    expect(() => post({ op: 'hold_item', item: 'i0-0', target: 'a' })).toThrow(/物主/);
    expect(() => post({ op: 'hold_item', item: 'i0-0', target: 'b', counterparty: '驿站' })).toThrow(/同时指定/);
    post({ op: 'move', item: 'i0-1', inside: 'i0-2' });
    expect(() => post({ op: 'hold_item', item: 'i0-2', target: 'b' })).toThrow(/取出/);

    // Full hold on unique item: removed from s.items, unique blocked during open hold
    const sHold = post({ op: 'hold_item', item: 'i0-0', counterparty: '拍卖行', reason: '寄拍' });
    expect(sHold.items.some(x => x.id === 'i0-0')).toBe(false);
    expect(sHold.holds[0]).toMatchObject({ id: 'hi2-0', unique: 'DRG-1', status: 'open' });
    expect(() => post(add('假龙晶', 'item', 'b', { unique: 'DRG-1' }))).toThrow(/唯一/);
    // Cancel unique item hold restores sourceItemId & unique
    const sRestore = post({ op: 'cancel_hold', hold: 'hi2-0', reason: '撤拍' });
    expect(sRestore.items.find(x => x.id === 'i0-0')).toMatchObject({ owner: 'a', holder: 'a', unique: 'DRG-1', location: '随身' });
    expect(() => post(add('假龙晶', 'item', 'b', { unique: 'DRG-1' }))).toThrow(/唯一/);

    // ItemHold settle_hold forbids dest, preserves property location
    post({ op: 'hold_item', item: 'i0-3', target: 'b', reason: '过户托管' });
    expect(() => post({ op: 'settle_hold', hold: 'hi4-0', dest: 'a0-0' })).toThrow(/资金账户/);
    const sProp = post({ op: 'settle_hold', hold: 'hi4-0' });
    expect(sProp.items.find(x => x.id === 'i0-3')).toMatchObject({ owner: 'b', holder: 'b', kind: 'property', location: '港口街9号' });

    // Partial hold from inside container -> cancel while original still inside container recreates at 随身
    post({ op: 'hold_item', item: 'i0-1', count: 2, reason: '样品' });
    const sCancelFromBox = post({ op: 'cancel_hold', hold: 'hi6-0' });
    expect(sCancelFromBox.items.find(x => x.id === 'i0-1')).toMatchObject({ count: 8, inside: 'i0-2', location: '' });
    expect(sCancelFromBox.items.find(x => x.id === 'i7-0')).toMatchObject({ name: '药水', count: 2, inside: '', location: '随身' });

    // Partial hold on loose stack: merges cleanly when original stays loose & identical
    post({ op: 'hold_item', item: 'i7-0', count: 1, reason: '暂借查验' });
    const sMerged = post({ op: 'cancel_hold', hold: 'hi8-0' });
    expect(sMerged.items.filter(x => x.id === 'i7-0')).toHaveLength(1);
    expect(sMerged.items.find(x => x.id === 'i7-0')?.count).toBe(2);

    // Partial hold then original stack is transferred -> cancel recreates independent holding without error
    post({ op: 'hold_item', item: 'i7-0', count: 1, reason: '寄送' });
    post({ op: 'give', item: 'i7-0', target: 'b', count: 1 });
    const sRecreate = post({ op: 'cancel_hold', hold: 'hi10-0', reason: '退件' });
    expect(sRecreate.items.find(x => x.id === 'i7-0')?.owner).toBe('b');
    expect(sRecreate.items.find(x => x.id === 'i12-0')).toMatchObject({ owner: 'a', holder: 'a', name: '药水', count: 1, location: '随身' });

    // Partial hold then original stack is equipped -> cancel recreates independent holding
    const sEq = post(add('护身符', 'item', 'a', { count: 2 }));
    const talismanId = sEq.items.at(-1)!.id;
    post({ op: 'hold_item', item: talismanId, count: 1, reason: '检验' });
    post({ op: 'equip', item: talismanId, slot: '颈部' });
    const sAfterEq = post({ op: 'cancel_hold', hold: 'hi14-0' });
    expect(sAfterEq.items.find(x => x.id === talismanId)).toMatchObject({ count: 1, slot: '颈部' });
    expect(sAfterEq.items.filter(x => x.name === '护身符')).toHaveLength(2);

    // Partial hold then original stack is consumed -> cancel recreates reusing sourceItemId
    const sCons = post(add('干粮', 'item', 'a', { count: 3 }));
    const foodId = sCons.items.at(-1)!.id;
    post({ op: 'hold_item', item: foodId, count: 1 });
    post({ op: 'consume', item: foodId, count: 2 });
    const sReused = post({ op: 'cancel_hold', hold: 'hi18-0' });
    expect(sReused.items.find(x => x.id === foodId)).toMatchObject({ owner: 'a', count: 1, location: '随身' });

    // External settle_hold on unique item frees unique ID
    post({ op: 'hold_item', item: 'i0-0', counterparty: '海外收藏家' });
    post({ op: 'settle_hold', hold: 'hi21-0' });
    expect(() => post(add('复刻龙晶', 'item', 'b', { unique: 'DRG-1' }))).not.toThrow();
  });

  it('separates borrow from loan, supports @<opIndex> same-batch purse refs, terms, mode, repay and forgive', () => {
    const { post } = build();
    // Same-batch open + borrow (mode: 'existing', like Module B InitVar starting debt!)
    const s0 = post(
      wallet('a', '0', '星币账户', '星币'),
      { op: 'borrow', account: '@0', amount: '500', counterparty: '帝国银行', terms: '月息2%，年底还清', mode: 'existing' },
      wallet('b', '200', '商队金库', '星币'),
      { op: 'loan', account: '@2', amount: '50', target: 'org', counterparty: '黑市商团', terms: '7日免息', mode: 'disburse' },
      { op: 'loan', account: '@2', dest: '@0', amount: '30', mode: 'disburse' },
    );
    expect(s0.accounts[0].cents).toBe(3000); // 0 + 30 from b's two-purse loan; borrow existing left cash untouched
    expect(s0.accounts[1].cents).toBe(12000); // 200 - 50 - 30
    expect(s0.debts).toHaveLength(3);
    expect(s0.debts[0]).toEqual({
      id: 'd0-1',
      from: '',
      to: 'a0-0',
      remaining: 50000,
      external: { role: 'lender', name: '帝国银行' },
      terms: '月息2%，年底还清',
    });
    expect(s0.debts[1]).toEqual({
      id: 'd0-3',
      from: 'a0-2',
      to: '',
      remaining: 5000,
      external: { role: 'borrower', name: '黑市商团', actorId: 'org' },
      terms: '7日免息',
    });
    // Legacy two-purse loan without terms keeps exact 4-key object shape
    expect(s0.debts[2]).toEqual({ id: 'd0-4', from: 'a0-2', to: 'a0-0', remaining: 3000 });

    // debtParties pure helper handles all 3 shapes safely without crashing
    const names = (id: string) => ({ a: '爱丽丝', b: '鲍勃', org: '行会' }[id] || id);
    expect(debtParties(s0, s0.debts[0], names)).toEqual({
      lenderName: '帝国银行',
      borrowerName: '爱丽丝',
      borrowerId: 'a',
      currency: '星币',
      isExternal: true,
      externalRole: 'lender',
      externalName: '帝国银行',
    });
    expect(debtParties(s0, s0.debts[1], names)).toEqual({
      lenderName: '鲍勃',
      borrowerName: '黑市商团',
      lenderId: 'b',
      borrowerId: 'org',
      currency: '星币',
      isExternal: true,
      externalRole: 'borrower',
      externalName: '黑市商团',
    });
    expect(debtParties(s0, s0.debts[2], names)).toEqual({
      lenderName: '鲍勃',
      borrowerName: '爱丽丝',
      lenderId: 'b',
      borrowerId: 'a',
      currency: '星币',
      isExternal: false,
    });

    // Borrow disburse mode increases borrower purse
    const s1 = post({ op: 'borrow', account: 'a0-0', amount: '20', counterparty: '当铺', mode: 'disburse' });
    expect(s1.accounts[0].cents).toBe(5000);

    // Repay external lender (-n), repay external borrower (+n)
    const s2 = post({ op: 'repay', debt: 'd0-1', amount: '40' }, { op: 'repay', debt: 'd0-3', amount: '25' });
    expect(s2.accounts[0].cents).toBe(1000);
    expect(s2.accounts[1].cents).toBe(14500);
    expect(s2.debts[0].remaining).toBe(46000);
    expect(s2.debts[1].remaining).toBe(2500);
    // Cannot overpay or go negative
    expect(() => post({ op: 'repay', debt: 'd0-1', amount: '10.01' })).toThrow(/余额/);
    expect(() => post({ op: 'repay', debt: 'd0-3', amount: '25.01' })).toThrow(/超过/);

    // Forgive partial & full (defaults to full remaining); NEVER changes purse balances!
    const s3 = post({ op: 'forgive', debt: 'd0-1', amount: '60', reason: '协商减免' });
    expect(s3.accounts[0].cents).toBe(1000);
    expect(s3.debts[0].remaining).toBe(40000);
    const s4 = post({ op: 'forgive', debt: 'd0-3', reason: '一笔勾销' });
    expect(s4.accounts[1].cents).toBe(14500);
    expect(s4.debts[1].remaining).toBe(0);
    expect(() => post({ op: 'forgive', debt: 'd0-3' })).toThrow(/结清/);
    expect(() => post({ op: 'forgive', debt: 'd0-1', amount: '400.01' })).toThrow(/超过/);

    // Same-batch @ref validation & terms/amount guards
    expect(() => post({ op: 'borrow', account: '@0', amount: '10', counterparty: '银行' })).toThrow(/更早/);
    expect(() => post({ op: 'borrow', account: '@1', amount: '10', counterparty: '银行' }, wallet('a', '0', '新卡', '星币'))).toThrow(/更早/);
    expect(() => post(add('纸条'), { op: 'borrow', account: '@0', amount: '10', counterparty: '银行' })).toThrow(/更早/);
    expect(() => post({ op: 'borrow', account: '@abc', amount: '10', counterparty: '银行' })).toThrow(/格式无效/);
    expect(() => post({ op: 'borrow', account: 'a0-0', amount: '-10', counterparty: '银行' })).toThrow(/非负/);
    expect(() => post({ op: 'borrow', account: 'a0-0', amount: '0', counterparty: '银行' })).toThrow(/大于零/);
    expect(() => post({ op: 'borrow', account: 'a0-0', amount: '10' })).toThrow(/出借方/);
    expect(() => post({ op: 'borrow', account: 'a0-0', amount: '10', target: 'a' })).toThrow(/自己/);
    expect(() => post({ op: 'borrow', account: 'a0-0', amount: '10', counterparty: '银行', terms: 'x'.repeat(201) })).toThrow(/terms/);
    expect(() => post({ op: 'borrow', account: 'a0-0', amount: '10', counterparty: '银行', terms: '{{setvar::x}}' })).toThrow(/terms/);
    expect(() => post({ op: 'borrow', account: 'a0-0', amount: '10', counterparty: '银行', terms: 'x'.repeat(200) })).not.toThrow();
    expect(() => post({ op: 'loan', account: 'a0-0', dest: 'a0-2', amount: '1', counterparty: '冲突' })).toThrow(/同时/);
    expect(() => post({ op: 'loan', account: 'a0-0', amount: '1' })).toThrow(/外部借出/);
  });

  it('deep-clones holds and debts for atomic mid-batch rollback and preserves legacy assetRows', () => {
    const { c, post } = build(wallet('a', '100'), add('茶饼', 'item', 'a', { count: 4, known: ['c'] }));
    // Legacy save with no holds has zero 'holds' rows
    expect(assetRows(c).some(r => r.kind === 'holds')).toBe(false);

    post({ op: 'hold_item', item: 'i0-1', count: 2, reason: '寄样' }, { op: 'borrow', account: 'a0-0', amount: '50', counterparty: '商会', mode: 'existing' });
    const snap = JSON.stringify(assetState(c));
    // Op 0 mutates hold status & debt remaining, Op 1 throws -> full rollback!
    expect(() =>
      post(
        { op: 'settle_hold', hold: 'hi1-0', target: 'b', reason: '签收' },
        { op: 'forgive', debt: 'd1-1', amount: '10' },
        { op: 'expense', account: 'a0-0', amount: '999' },
      ),
    ).toThrow(/余额/);
    expect(JSON.stringify(assetState(c))).toBe(snap);
  });

  it('exposes holds, external debts and terms in assetContext on expanded triggers while keeping note private', () => {
    const { c } = build(
      wallet('a', '100'),
      add('密信', 'item', 'a'),
      { op: 'hold_money', account: 'a0-0', amount: '30', counterparty: '驿馆', reason: '房费押金', note: '绝密楼层备注' },
      { op: 'hold_item', item: 'i0-1', target: 'b', reason: '快马寄送', note: '绝密物品备注' },
      { op: 'borrow', account: 'a0-0', amount: '80', counterparty: '帝国银行', terms: '每月1日还10元', mode: 'existing', note: '绝密贷款备注' },
    );
    const names = (id: string) => ({ a: '主角', b: '信使' }[id] || id);
    // Non-finance scene: shows frozen item hold + header warning, hides money hold/balance and ALL notes
    const walk = assetContext(c, '在城里散步', 'a', [], names);
    expect(walk).toContain('【暂扣物品·冻结中】');
    expect(walk).toContain('快马寄送');
    expect(walk).toContain('签收结算前不可重复使用');
    expect(walk).not.toMatch(/房费押金|帝国银行|绝密/);

    // Expanded finance triggers (Chinese + English) reveal money hold, external debt & terms, still hide notes
    for (const q of ['查看押金和暂扣', '退回或拒收', '分期还款利息', '赊账贷款', 'check escrow refund hold debt repay deposit']) {
      const ctx = assetContext(c, q, 'a', [], names);
      expect(ctx).toContain('【暂扣资金·冻结中】');
      expect(ctx).toContain('房费押金');
      expect(ctx).toContain('主角尚欠帝国银行 80.00元（条款：每月1日还10元）');
      expect(ctx).not.toContain('绝密');
    }
  });

  it('enforces CardBridge money/items domain split and playerIdentity sourceId remapping on holds & external debts', () => {
    const player = 'rt.player', source = 'rt.alias', npc = 'npc.1';
    const save = {
      manifest: [anchor],
      assetJournal: [
        {
          id: 'b0',
          at: 1,
          anchor,
          ops: [
            { op: 'open', owner: source, name: '旧钱包', currency: '元', amount: '100' },
            { op: 'open', owner: player, name: '新钱包', currency: '元', amount: '50' },
            { op: 'open', owner: npc, name: 'NPC钱包', currency: '元', amount: '80' },
            { op: 'register', owner: source, name: '家传玉佩', known: [npc] },
            { op: 'register', owner: npc, name: 'NPC钥匙' },
            { op: 'hold_money', account: 'ab0-0', amount: '20', counterparty: '茶楼', reason: '定金' },
            { op: 'hold_item', item: 'ib0-3', target: npc, reason: '托管玉佩' },
            { op: 'borrow', account: 'ab0-2', amount: '15', target: source, terms: '下周还' },
          ] as AssetOperation[],
        },
      ],
    };
    const raw = assetState(save);
    const next = (...ops: AssetOperation[]) => assetState(save, { id: 'b1', at: 2, anchor, ops });

    // linkedLedger remaps sourceId -> player on holds & external debts
    const linked = visibleLedger(raw, undefined, player, source);
    expect(linked.holds[0]).toMatchObject({ id: 'hmb0-5', owner: player });
    expect(linked.holds[1]).toMatchObject({ id: 'hib0-6', owner: player, known: [player, npc] });
    expect(linked.debts[0].external?.actorId).toBe(player);

    // CardBridge money-only hides money hold & external debt referencing player/sourceId, keeps item hold visible!
    const moneyMasked = visibleLedger(raw, bridge(true, false), player, source);
    expect(moneyMasked.holds.map(h => h.id)).toEqual(['hib0-6']);
    expect(moneyMasked.debts).toEqual([]);
    expect(moneyMasked.history.some(r => r.refs.includes('hmb0-5'))).toBe(false);
    expect(moneyMasked.history.some(r => r.refs.includes('hib0-6'))).toBe(true);

    // CardBridge items-only hides item hold (hi*), keeps money hold (hm*) & debt visible!
    const itemsMasked = visibleLedger(raw, bridge(false, true), player, source);
    expect(itemsMasked.holds.map(h => h.id)).toEqual(['hmb0-5']);
    expect(itemsMasked.debts).toHaveLength(1);
    expect(itemsMasked.history.some(r => r.refs.includes('hib0-6'))).toBe(false);
    expect(itemsMasked.history.some(r => r.refs.includes('hmb0-5'))).toBe(true);

    // guardLedger blocks money-domain ops under bridge.money (including cancel_hold, forgive, external debt to player)
    for (const mutated of [
      next({ op: 'cancel_hold', hold: 'hmb0-5' }),
      next({ op: 'forgive', debt: 'db0-7', amount: '5' }),
      next({ op: 'hold_money', account: 'ab0-2', amount: '10', target: source }),
      next({ op: 'borrow', account: 'ab0-1', amount: '5', counterparty: '银号', mode: 'existing' }),
    ]) {
      expect(() => guardLedger(raw, mutated, bridge(true, false), player, source)).toThrow(/原卡维护/);
    }
    // Item hold settle/cancel ALLOWED when only bridge.money is active
    expect(() => guardLedger(raw, next({ op: 'cancel_hold', hold: 'hib0-6' }), bridge(true, false), player, source)).not.toThrow();

    // guardLedger blocks item-domain hold ops under bridge.items (including NPC holding item targeting player)
    for (const mutated of [
      next({ op: 'cancel_hold', hold: 'hib0-6' }),
      next({ op: 'hold_item', item: 'ib0-4', target: player }),
    ]) {
      expect(() => guardLedger(raw, mutated, bridge(false, true), player, source)).toThrow(/原卡维护/);
    }
    // Money hold ops ALLOWED when only bridge.items is active
    expect(() => guardLedger(raw, next({ op: 'cancel_hold', hold: 'hmb0-5' }), bridge(false, true), player, source)).not.toThrow();

    // playerIdentity separatePeople blocks borrow, hold_item, item settle_hold between player & sourceId,
    // while allowing in-transit hold_money -> settle_hold between personal wallets!
    expect(() =>
      guardLedger(raw, next({ op: 'borrow', account: 'ab0-1', amount: '5', target: source }), undefined, player, source),
    ).toThrow(/同一位玩家/);
    expect(() =>
      guardLedger(raw, next({ op: 'cancel_hold', hold: 'hib0-6' }, { op: 'hold_item', item: 'ib0-3', target: player }), undefined, player, source),
    ).toThrow(/同一位玩家/);
    expect(() =>
      guardLedger(
        raw,
        next({ op: 'cancel_hold', hold: 'hib0-6' }, { op: 'hold_item', item: 'ib0-3' }, { op: 'settle_hold', hold: 'hib1-1', target: player }),
        undefined,
        player,
        source,
      ),
    ).toThrow(/同一位玩家/);
    expect(() =>
      guardLedger(
        raw,
        next({ op: 'hold_money', account: 'ab0-0', amount: '10', dest: 'ab0-1' }, { op: 'settle_hold', hold: 'hmb1-0' }),
        undefined,
        player,
        source,
      ),
    ).not.toThrow();

    // ledgerContext respects bridge.money / bridge.items on holds & external debts + terms
    const label = (id: string) => ({ [player]: '主角', [source]: '主角', [npc]: '路人' }[id] || id);
    const ctxMoney = ledgerContext(save, '查押金和借款', player, [npc], label, bridge(true, false), source);
    expect(ctxMoney).toContain('托管玉佩');
    expect(ctxMoney).not.toMatch(/定金|下周还/);
    const ctxItems = ledgerContext(save, '查押金和借款', player, [npc], label, bridge(false, true), source);
    expect(ctxItems).toContain('定金');
    expect(ctxItems).toContain('下周还');
    expect(ctxItems).not.toContain('托管玉佩');
  });

  it('integrates external debts and holds safely across workshop-data, workshop-assets and workshop-ai', async () => {
    const { engine, host, model } = makeEngine();
    await engine.bind(readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8'), {
      startTick: tick(1, 9, 30),
      mode: 'new',
    });
    host.addUser('我先向港务商行赊账50元，同时把20元作为押金暂扣给码头。');
    model.draft('好的，商行登记了你的欠款条款：十日内结清。');
    expect(await engine.runOperation('normal')).toBe(true);
    const c = engine.campaign()!;
    const last = c.manifest.at(-1)!;
    const actors = library(engine, host.readTranscript()).actors;
    const actor = actors[0];

    c.assetJournal = [
      {
        id: 'w1',
        at: 1,
        anchor: last,
        ops: [
          { op: 'open', owner: actor.id, name: '钱包', currency: '元', amount: '100' },
          { op: 'borrow', account: '@0', amount: '50', counterparty: '港务商行', terms: '十日内结清', mode: 'existing' },
          { op: 'hold_money', account: 'aw1-0', amount: '20', counterparty: '码头', reason: '停泊押金' },
        ],
      },
    ];

    // library() must NOT crash on external debts and must expose holds sheets & counts
    const draft = library(engine, host.readTranscript());
    const book = draft.sheets.get('assets')!;
    expect(JSON.parse(book.values['已登记'])).toMatchObject({ 账户: 1, 暂扣: 1, 借款: 1 });
    expect(draft.sheets.get('asset/dw1-1')?.title).toContain('港务商行');
    expect(draft.sheets.get('asset/dw1-1')?.title).toContain('外部');
    expect(draft.sheets.get('asset/hmw1-2')?.title).toContain('暂扣资金');
    expect(book.values['交易补充']).toContain('borrow');
    expect(book.values['交易补充']).toContain('hold_money');

    // locateAssets & assetInquiry match new hold/borrow/escrow keywords & surface holds/external debts
    const located = locateAssets(draft.entries, actor, 'audit');
    expect(located.rows.some(r => r.text.includes('赊账') || r.text.includes('押金'))).toBe(true);
    const info = assetInquiry(draft, '查一下暂扣和欠款条款', ['owner/' + actor.id])!;
    expect(info.facts.本局已登记).toMatchObject({ 暂扣: 1, 借款: 1 });
    expect(JSON.stringify(info.facts.记录节选_金额单位为百分之一)).toContain('停泊押金');
    expect(JSON.stringify(info.facts.记录节选_金额单位为百分之一)).toContain('十日内结清');

    // checkAssetProposal: init stays strictly register/open, while turn/audit accept all new M16 ops
    const initInfo = assetInquiry(draft, assetWish(actor, 'init'), ['owner/' + actor.id])!;
    expect(() =>
      checkAssetProposal(initInfo, [
        { id: 'assets', field: '操作', before: '', after: JSON.stringify([{ op: 'borrow', account: 'aw1-0', amount: '10', counterparty: '商行', note: '#1' }]) },
      ]),
    ).toThrow(/不结算交易/);
    const turnInfo = assetInquiry(draft, assetWish(actor, 'turn'), ['owner/' + actor.id])!;
    expect(() =>
      checkAssetProposal(turnInfo, [
        { id: 'assets', field: '操作', before: '', after: JSON.stringify([{ op: 'forgive', debt: 'dw1-1', amount: '10', reason: '折扣', note: '#1' }]) },
      ]),
    ).not.toThrow();

    // workshop-ai instructions include concise M16 guidance
    expect(instructions).toContain('hold_money');
    expect(instructions).toContain('borrow');
    expect(instructions).toContain('forgive');
  });
});
