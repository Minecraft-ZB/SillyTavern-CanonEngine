import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildWorldbookBaseline,
  diffWorldbookBaseline,
  entryCompositeKey,
  sha256,
  type CanonPack,
  type WorldbookBaseline,
} from '../../src/core';
import {
  activeWorldProfileId,
  baseCardKey,
  booksForCard,
  cardKey,
  lanes,
  scanBooks,
  type BookSet,
} from '../../src/hosts/sillytavern/atlas-source';
import { mappingKey } from '../../src/hosts/sillytavern/card-map';
import { emptyFocus } from '../../src/hosts/sillytavern/atlas-outline';
import {
  cardPeriodKey,
  emptyAliasConfig,
  readCardPeriodState,
  syncWorldProfilesWithFocus,
  updateCardPeriodState,
  type CardPeriodState,
  type RecordDeleter,
  type RecordReader,
  type RecordWriter,
} from '../../src/hosts/sillytavern/atlas-aliases';
import { formatSyncSpaceLabel } from '../../src/hosts/sillytavern/atlas-sync';
import {
  DEFAULT_WORLD_PROFILE_ID,
  deriveProfileCardKey,
  type CardWorldProfileRegistry,
} from '../../src/hosts/sillytavern/world-profiles';
import { makeEngine, tick } from './fake';
import { demoRaw, ordinary } from './helpers';

// Split synthetic credential tokens so static secret scanners never flag test fixtures.
const SYNTH_SK = 'sk' + '-' + 'test1234567890abcdef12';
const SYNTH_GHP = 'ghp' + '_' + 'test1234567890abcdef12';
const SYNTH_BEARER = 'Bearer' + ' ' + 'opaqueToken123456';

function createMemoryStore() {
  const store = new Map<string, unknown>();
  const reader: RecordReader = async <T>(_owner: string, key: string) => {
    const val = store.get(key);
    return val === undefined ? undefined : (structuredClone(val) as T);
  };
  const writer: RecordWriter = async <T>(_owner: string, key: string, _mode: 'write', value: T) => {
    store.set(key, structuredClone(value));
    return value;
  };
  const deleter: RecordDeleter = async (_owner: string, key: string) => {
    store.delete(key);
  };
  return { store, reader, writer, deleter };
}

function makeRegistry(
  profiles: { id: string; name: string; note?: string; createdAt?: number; updatedAt?: number }[],
  lastSelectedId?: string,
): CardWorldProfileRegistry {
  return {
    version: 1,
    ...(lastSelectedId !== undefined ? { lastSelectedId } : {}),
    profiles: profiles.map((p) => ({
      id: p.id,
      name: p.name,
      ...(p.note !== undefined ? { note: p.note } : {}),
      createdAt: p.createdAt ?? 1000,
      updatedAt: p.updatedAt ?? 1000,
    })),
  };
}

function makePackText(mutate?: (raw: CanonPack) => void): string {
  const raw = demoRaw() as CanonPack;
  raw.entities.push({
    id: 'tomas',
    name: '托马斯',
    aliases: [],
    kind: 'person',
    static_description: 'Harbor watchman and Mira ally.',
    source_refs: ['example-source'],
  });
  mutate?.(raw);
  ordinary(raw);
  return JSON.stringify(raw);
}

afterEach(() => {
  delete (globalThis as Record<string, unknown>).SillyTavern;
});

// -----------------------------------------------------------------------------------------------
// 1. Profile-aware cardKey / baseCardKey / activeWorldProfileId / mappingKey / booksForCard / atlas-sync
// -----------------------------------------------------------------------------------------------

describe('M19 Wave 2: mappingKey, cardKey, booksForCard & sync space labels', () => {
  const AVATAR = 'MultiWorldCard.png';
  const BASE = sha256('card/' + AVATAR);
  const WP_A = 'wp_modern000001';
  const WP_B = 'wp_fantasy00002';
  const KEY_A = deriveProfileCardKey(BASE, WP_A);
  const KEY_B = deriveProfileCardKey(BASE, WP_B);

  const registries = (): Record<string, CardWorldProfileRegistry> => ({
    [BASE]: makeRegistry(
      [
        { id: WP_A, name: '现代篇' },
        { id: WP_B, name: '幻想篇' },
      ],
      WP_B,
    ),
  });

  it('mappingKey works purely on passed context without global ctx() and enforces bound vs unbound precedence', () => {
    // Ensure global SillyTavern is NOT defined to prove mappingKey never reads global ctx().
    expect((globalThis as Record<string, unknown>).SillyTavern).toBeUndefined();

    // Plain single-world card => exact sha256('card/' + avatar)
    const plainCtx = { characters: [{ avatar: AVATAR }], characterId: 0 };
    expect(mappingKey(plainCtx)).toBe(BASE);
    expect(mappingKey(plainCtx, DEFAULT_WORLD_PROFILE_ID)).toBe(BASE);
    expect(mappingKey(plainCtx, WP_A)).toBe(KEY_A);

    // Group chat returns ''
    expect(mappingKey({ ...plainCtx, groupId: 'grp-1' })).toBe('');

    // Unbound chat uses lastSelectedId from extensionSettings.canonEngine.worldProfiles
    const unboundCtx = {
      characters: [{ avatar: AVATAR }],
      characterId: 0,
      getCurrentChatId: () => 'chat-unbound',
      chatMetadata: {},
      extensionSettings: { canonEngine: { worldProfiles: registries() } },
    };
    expect(mappingKey(unboundCtx)).toBe(KEY_B);
    expect(mappingKey(unboundCtx, 'default')).toBe(BASE);
    expect(mappingKey(unboundCtx, WP_A)).toBe(KEY_A);

    // Bound chat with explicit worldProfileId ignores lastSelectedId (WP_B) and honors WP_A
    const boundCustomCtx = {
      ...unboundCtx,
      getCurrentChatId: () => 'chat-bound-a',
      chatMetadata: { canonEngine: { storageVersion: 1, worldProfileId: WP_A } },
    };
    expect(mappingKey(boundCustomCtx)).toBe(KEY_A);

    // Bound chat WITHOUT worldProfileId (default) ignores lastSelectedId (WP_B) and stays on BASE
    const boundDefaultCtx = {
      ...unboundCtx,
      getCurrentChatId: () => 'chat-bound-default',
      chatMetadata: { canonEngine: { storageVersion: 1 } },
    };
    expect(mappingKey(boundDefaultCtx)).toBe(BASE);

    // No open chat (getCurrentChatId() === null) ignores stale placeholder chatMetadata
    const noOpenChatCtx = {
      ...boundCustomCtx,
      getCurrentChatId: () => null,
    };
    expect(mappingKey(noOpenChatCtx)).toBe(KEY_B);
  });

  it('baseCardKey, activeWorldProfileId, cardKey & booksForCard resolve profiles and extract read-only seedTexts', async () => {
    const mockCtx = {
      characters: [
        {
          avatar: AVATAR,
          name: '海港旅人',
          data: {
            extensions: { world: '主世界书' },
            first_mes: '<% getwi(null, "隐藏设定") %> 欢迎登船。',
            alternate_greetings: ['备选一：{{getwi::隐藏备选}}', '   '],
            system_prompt: '<% EjsTemplate.getWorldInfo("隐藏系统") %>',
            post_history_instructions: '<% getLore("隐藏后置") %>',
            character_book: { entries: [{ uid: 1, comment: '卡内条目', content: '卡内正文' }] },
          },
        },
      ],
      characterId: 0,
      getCurrentChatId: () => 'chat-1',
      chatMetadata: { canonEngine: { storageVersion: 1, worldProfileId: WP_A } },
      extensionSettings: { canonEngine: { worldProfiles: registries() } },
      loadWorldInfo: async () => ({ entries: {} }),
    };
    (globalThis as Record<string, unknown>).SillyTavern = { getContext: () => mockCtx };

    expect(baseCardKey()).toBe(BASE);
    expect(activeWorldProfileId()).toBe(WP_A);
    expect(activeWorldProfileId(mockCtx, 'default')).toBe('default');
    expect(cardKey()).toBe(KEY_A);
    expect(cardKey('default')).toBe(BASE);
    expect(cardKey(WP_B)).toBe(KEY_B);

    const set = await booksForCard();
    expect(set.baseCard).toBe(BASE);
    expect(set.profileId).toBe(WP_A);
    expect(set.card).toBe(KEY_A);
    expect(set.seedTexts?.map((s) => s.label)).toEqual(['开场白', '备选开场白 #1', '系统提示词', '后置指令']);

    // Explicit override to 'default' produces BASE card key
    const defaultSet = await booksForCard('default');
    expect(defaultSet.baseCard).toBe(BASE);
    expect(defaultSet.profileId).toBe('default');
    expect(defaultSet.card).toBe(BASE);

    // Server compat check: lanes export preserved identically
    expect(lanes).toEqual(['人物关系', '地理组织', '历史任务', '规则物品', '综合']);
  });

  it('formatSyncSpaceLabel decorates profile spaces with 角色名 · 档案名 without altering keys', () => {
    const chars = [{ avatar: AVATAR, name: '海港旅人' }];
    const regs = registries();

    expect(formatSyncSpaceLabel('user', KEY_A, { worldProfiles: regs, characters: chars })).toBe('当前账户');
    expect(formatSyncSpaceLabel(KEY_A, KEY_A, { worldProfiles: regs, characters: chars })).toBe('当前卡（海港旅人 · 现代篇）');
    expect(formatSyncSpaceLabel(KEY_B, KEY_A, { worldProfiles: regs, characters: chars })).toBe(
      `其他卡 ${KEY_B.slice(0, 8)}（海港旅人 · 幻想篇）`,
    );
    // Default / non-profile space retains original label verbatim
    expect(formatSyncSpaceLabel(BASE, KEY_A, { worldProfiles: regs, characters: chars })).toBe(
      `其他卡 ${BASE.slice(0, 8)}`,
    );
    // Without character entry loaded, still displays profile name cleanly
    expect(formatSyncSpaceLabel(KEY_B, KEY_A, { worldProfiles: regs, characters: [] })).toBe(
      `其他卡 ${KEY_B.slice(0, 8)}（幻想篇）`,
    );
  });
});

// -----------------------------------------------------------------------------------------------
// 2. Two-Pass scanBooks: EJS Reference Scanning, Bit-for-Bit Invariants, rawEntries & Baseline
// -----------------------------------------------------------------------------------------------

describe('M19 Wave 2: Two-Pass scanBooks (EJS refs, seedTexts, duplicate anchoring, rawEntries)', () => {
  const signal = new AbortController().signal;

  function makeEjsBookSet(): BookSet {
    const entries: Record<string, Record<string, unknown>> = {
      1: {
        uid: 1,
        comment: '总控入口',
        key: ['入口'],
        content:
          '<% const a = getwi(null, "暗巷势力档案"); const b = getwi("未选附书", "跨书设定"); %>',
        disable: false,
      },
      2: {
        uid: 2,
        comment: '暗巷势力档案',
        key: ['暗巷'],
        content: '暗巷商会控制了港口南侧所有夜间走私船坞，并与海关暗中交易。<%= getwi(null, "二级隐藏资料") %>',
        disable: true,
      },
      3: {
        uid: 3,
        comment: '二级隐藏资料',
        key: ['密约'],
        content: '三年前港督与暗巷商会签下了秘密停火协议，约定互不干涉旧码头事务。',
        disable: true,
      },
      4: {
        uid: 4,
        comment: '彻底停用的废弃世界观',
        key: ['废弃'],
        content: '这是一条无人引用的停用条目，属于另一条已关闭的世界线设定。',
        disable: true,
      },
      5: {
        uid: 5,
        comment: '开场白引用的背景',
        key: ['起源'],
        content: '这座灯塔建于两百年前的大雾之夜，由初代守灯人亲手点燃。',
        disable: true,
      },
      6: {
        uid: 6,
        comment: '港口日常',
        key: ['码头'],
        content: '每天清晨六点，渔船准时靠岸卸货，钟楼会敲响三次。',
        disable: false,
      },
      // Disabled entry with IDENTICAL title/keys/content as enabled entry #6 to verify Pass 2a anchors refs[0]
      7: {
        uid: 7,
        comment: '港口日常',
        key: ['码头'],
        content: '每天清晨六点，渔船准时靠岸卸货，钟楼会敲响三次。',
        disable: true,
      },
      8: {
        uid: 8,
        comment: '重复调用器',
        key: ['触发'],
        content: '日常广播系统定时播报港口消息。<%= getwi(null, "港口日常") %>',
        disable: false,
      },
      9: {
        uid: 9,
        comment: '灯塔纪事',
        key: ['灯塔'],
        content: '守灯人每逢暴风雨夜便会点燃备用油灯，引导迷航商船入港。',
        disable: false,
      },
    };
    return {
      card: sha256('card/ejs-test.png'),
      baseCard: sha256('card/ejs-test.png'),
      profileId: 'default',
      title: '测试角色',
      books: [
        { name: '主世界书', role: '角色主书', selected: true },
        { name: '未选附书', role: '全局', selected: false },
      ],
      seedTexts: [{ label: '开场白', content: '雾气弥漫。<% getwi(null, "开场白引用的背景") %>' }],
      load: async (name) => (name === '主世界书' ? { entries } : { entries: {} }),
    };
  }

  it('keeps default OFF scan bit-for-bit identical while still computing scan.ejsRefs and scan.rawEntries', async () => {
    const set = makeEjsBookSet();
    const scanOff = await scanBooks(set, signal);

    // seedTexts MUST NOT increment scan.total or emit units
    expect(scanOff.total).toBe(9);
    expect(scanOff.disabled).toBe(5);
    expect(scanOff.accepted).toBe(3); // uids 6, 8, 9 (uid 1 is pure EJS script filtered by preprocess)
    expect(scanOff.units.map((u) => u.refs[0].uid)).toEqual(['6', '8', '9']);
    expect(scanOff.units.every((u) => u.ejsReferencedBy === undefined)).toBe(true);

    // 0-cost EJS scan still populates scan.ejsRefs BEFORE preprocess even when includeEjsReferenced is OFF!
    expect(scanOff.ejsRefs).toBeDefined();
    expect(scanOff.ejsRefs!.count).toBe(4); // uid 2 (from #1), 3 (transitive from #2), 5 (from seedTexts), 7 (from #8)
    expect(scanOff.ejsRefs!.referencedDisabled.has(entryCompositeKey('主世界书', '2'))).toBe(true);
    expect(scanOff.ejsRefs!.referencedDisabled.has(entryCompositeKey('主世界书', '3'))).toBe(true);
    expect(scanOff.ejsRefs!.referencedDisabled.get(entryCompositeKey('主世界书', '5'))).toEqual(['开场白']);
    expect(scanOff.ejsRefs!.referencedDisabled.has(entryCompositeKey('主世界书', '4'))).toBe(false);
    expect(scanOff.ejsRefs!.unselectedBooks).toEqual(['未选附书']);

    // rawEntries captures all 9 entries with exact unitHashes attached to emitted ones
    expect(scanOff.rawEntries).toHaveLength(9);
    const rawByUid = new Map(scanOff.rawEntries!.map((r) => [String(r.uid), r]));
    expect(rawByUid.get('6')?.unitHashes).toEqual([scanOff.units[0].hash]);
    expect(rawByUid.get('4')?.unitHashes).toBeUndefined();
  });

  it('admits only EJS-referenced disabled entries with ejsReferencedBy when ON, preserving enabled hashes/order/refs[0]', async () => {
    const set = makeEjsBookSet();
    const scanOff = await scanBooks(set, signal);
    const scanOn = await scanBooks(set, signal, new Set(), undefined, { includeEjsReferenced: true });

    // scan.total is unchanged (seedTexts never inflate total)
    expect(scanOn.total).toBe(scanOff.total);
    // Only uid 4 remains dropped as disabled
    expect(scanOn.disabled).toBe(1);

    // First 3 units (all Pass 2a enabled units: uids 6, 8, 9) have BIT-FOR-BIT identical hash, order, and refs[0]!
    expect(scanOn.units.slice(0, 3).map((u) => u.hash)).toEqual(scanOff.units.map((u) => u.hash));
    expect(scanOn.units.slice(0, 3).map((u) => u.refs[0])).toEqual(scanOff.units.map((u) => u.refs[0]));
    expect(scanOn.units.slice(0, 3).every((u) => u.ejsReferencedBy === undefined)).toBe(true);

    // Duplicate disabled entry #7 merged onto enabled entry #6 while keeping refs[0] anchored to #6!
    const unit6 = scanOn.units[0];
    expect(unit6.refs[0].uid).toBe('6');
    expect(unit6.refs.map((r) => r.uid)).toEqual(['6', '7']);
    expect(scanOn.duplicates).toBe(1);

    // Newly admitted Pass 2b units: uid 2, uid 3 (transitive), uid 5 (from first_mes seedTexts); uid 4 excluded!
    const extraUnits = scanOn.units.slice(3);
    expect(extraUnits.map((u) => u.refs[0].uid)).toEqual(['2', '3', '5']);
    expect(extraUnits[0].ejsReferencedBy).toEqual(['总控入口']);
    expect(extraUnits[1].ejsReferencedBy).toEqual(['暗巷势力档案']);
    expect(extraUnits[2].ejsReferencedBy).toEqual(['开场白']);
    expect(scanOn.units.some((u) => u.refs.some((r) => r.uid === '4'))).toBe(false);

    // Verify ejsReferencedBy NEVER enters digest(): hash matches standalone enabled scan of uid 2
    const standaloneSet: BookSet = {
      card: set.card,
      title: set.title,
      books: [{ name: '主世界书', role: '角色主书', selected: true }],
      load: async () => ({
        entries: {
          2: {
            uid: 2,
            comment: '暗巷势力档案',
            key: ['暗巷'],
            content: '暗巷商会控制了港口南侧所有夜间走私船坞，并与海关暗中交易。<%= getwi(null, "二级隐藏资料") %>',
            disable: false,
          },
        },
      }),
    };
    const standalone = await scanBooks(standaloneSet, signal);
    expect(extraUnits[0].hash).toBe(standalone.units[0].hash);

    // Verify scan.rawEntries plugs directly into buildWorldbookBaseline & diffWorldbookBaseline
    const baseline = buildWorldbookBaseline({
      profileId: 'default',
      books: ['主世界书'],
      includeDisabled: false,
      extractInitVar: false,
      ejsIncludeReferenced: true,
      entries: scanOn.rawEntries!,
      unitHashes: scanOn.units.map((u) => u.hash),
      capturedAt: 1700000000000,
    });
    expect(baseline.entries).toHaveLength(9);
    expect(baseline.unitHashes).toContain(extraUnits[0].hash);

    // Turning off uid 9 in current entries triggers exact staleUnitHashes mapping via O(1) entry.unitHashes
    const driftedEntries = scanOn.rawEntries!.map((r) => (String(r.uid) === '9' ? { ...r, enabled: false } : r));
    const diff = diffWorldbookBaseline(baseline, driftedEntries, { currentBooks: ['主世界书'] });
    expect(diff.disabledOrRemoved.map((d) => d.uid)).toEqual(['9']);
    expect(diff.staleUnitHashes).toContain(scanOn.units[2].hash);
  });
});

// -----------------------------------------------------------------------------------------------
// 3. CardPeriodState & syncWorldProfilesWithFocus (atlas-aliases.ts)
// -----------------------------------------------------------------------------------------------

describe('M19 Wave 2: CardPeriodState & syncWorldProfilesWithFocus', () => {
  const OWNER = 'owner-1';
  const BASE_CARD = sha256('card/periods-test.png');

  function makeBaseline(profileId = 'default', title = '港口条目'): WorldbookBaseline {
    return buildWorldbookBaseline({
      profileId,
      books: ['主书'],
      includeDisabled: false,
      extractInitVar: false,
      capturedAt: 1700000000000,
      entries: [
        {
          book: '主书',
          uid: '1',
          title,
          keys: ['港口'],
          content: '海港背景内容。',
          enabled: true,
          unitHashes: [sha256('unit-1')],
        },
      ],
    });
  }

  it('preserves focus, aliases, worldBaseline & worldProfiles together across independent updates and cleans credentials', async () => {
    const { store, reader, writer, deleter } = createMemoryStore();
    const syncedPayloads: CardPeriodState[] = [];
    const syncSave = async (state: CardPeriodState) => {
      syncedPayloads.push(structuredClone(state));
    };

    const focus = { ...emptyFocus(), pins: [sha256('pin-1')], ranges: [{ axis: 'chapter' as const, lo: 1, hi: 5 }] };
    const aliases = { ...emptyAliasConfig(), merges: [{ kind: 'person' as const, from: '小林', to: '林岚' }] };
    const baseline = makeBaseline('wp_alpha000001');
    const profiles = makeRegistry([{ id: 'wp_alpha000001', name: '现代篇', note: '主线档案' }], 'wp_alpha000001');

    await updateCardPeriodState(OWNER, BASE_CARD, { focus }, { reader, writer, deleter, syncSave });
    await updateCardPeriodState(OWNER, BASE_CARD, { aliases }, { reader, writer, deleter, syncSave });
    await updateCardPeriodState(OWNER, BASE_CARD, { worldBaseline: baseline }, { reader, writer, deleter, syncSave });
    await updateCardPeriodState(OWNER, BASE_CARD, { worldProfiles: profiles }, { reader, writer, deleter, syncSave });

    // Editing focus again must preserve aliases, worldBaseline AND worldProfiles
    const nextFocus = { ...emptyFocus(), pins: [sha256('pin-2')], ranges: [] };
    await updateCardPeriodState(OWNER, BASE_CARD, { focus: nextFocus }, { reader, writer, deleter, syncSave });

    const state = await readCardPeriodState(OWNER, BASE_CARD, reader);
    expect(state?.focus).toEqual(nextFocus);
    expect(state?.aliases?.merges).toHaveLength(1);
    expect(state?.worldBaseline?.profileId).toBe('wp_alpha000001');
    expect(state?.worldProfiles?.profiles.map((p) => p.id)).toEqual(['wp_alpha000001']);

    // Credential-shaped strings are stripped before persisting to local or syncSave
    const taintedProfiles = makeRegistry([
      { id: 'wp_safe00000001', name: '安全档案' },
      { id: 'wp_bad000000002', name: `泄漏 ${SYNTH_SK}` },
      { id: 'wp_bad000000003', name: '正常名', note: `token ${SYNTH_BEARER}` },
    ]);
    const taintedBaseline: WorldbookBaseline = {
      ...makeBaseline('wp_safe00000001'),
      entries: [
        {
          book: '主书',
          uid: '1',
          title: `secret ${SYNTH_GHP}`,
          enabled: true,
          contentHash: sha256('c1'),
        },
      ],
    };

    const written = await updateCardPeriodState(
      OWNER,
      BASE_CARD,
      { worldProfiles: taintedProfiles, worldBaseline: taintedBaseline },
      { reader, writer, deleter, syncSave },
    );
    const writtenJson = JSON.stringify(written);
    expect(writtenJson).not.toContain(SYNTH_SK);
    expect(writtenJson).not.toContain(SYNTH_GHP);
    expect(writtenJson).not.toContain(SYNTH_BEARER);
    expect(written.worldProfiles?.profiles.map((p) => p.id)).toEqual(['wp_safe00000001']);
    expect(written.worldBaseline?.entries[0].title).toBe('[redacted-title]');

    // Clearing via null cleanly removes keys without disturbing sibling focus/aliases
    const cleared = await updateCardPeriodState(
      OWNER,
      BASE_CARD,
      { worldBaseline: null, worldProfiles: null },
      { reader, writer, deleter, syncSave },
    );
    expect('worldBaseline' in cleared).toBe(false);
    expect('worldProfiles' in cleared).toBe(false);
    expect(cleared.focus).toEqual(nextFocus);
    expect(cleared.aliases?.merges).toHaveLength(1);

    // readCardPeriodState also sanitizes tainted raw rows read from storage directly
    store.set(cardPeriodKey(OWNER, BASE_CARD), {
      focus: nextFocus,
      worldProfiles: taintedProfiles,
      worldBaseline: taintedBaseline,
    });
    const readBack = await readCardPeriodState(OWNER, BASE_CARD, reader);
    expect(JSON.stringify(readBack)).not.toContain(SYNTH_SK);
    expect(JSON.stringify(readBack)).not.toContain(SYNTH_GHP);
    expect(readBack?.worldProfiles?.profiles.map((p) => p.id)).toEqual(['wp_safe00000001']);
  });

  it('syncWorldProfilesWithFocus union-merges local + remote profiles and avoids redundant writes', async () => {
    const { reader, writer, deleter } = createMemoryStore();
    const syncSave = vi.fn(async (_state: CardPeriodState) => {});

    // Seed remote focus row with profile B + existing focus pins
    const remoteReg = makeRegistry([
      { id: 'wp_shared00001', name: '旧名', createdAt: 500, updatedAt: 500 },
      { id: 'wp_remote00002', name: '远端档案', createdAt: 600, updatedAt: 600 },
    ]);
    await updateCardPeriodState(
      OWNER,
      BASE_CARD,
      { focus: { ...emptyFocus(), pins: [sha256('keep-pin')], ranges: [] }, worldProfiles: remoteReg },
      { reader, writer, deleter },
    );

    // Local device has newer rename for wp_shared00001 + unpushed wp_local000003
    const localReg = makeRegistry(
      [
        { id: 'wp_shared00001', name: '本地改名', createdAt: 700, updatedAt: 900 },
        { id: 'wp_local000003', name: '本地新建', createdAt: 800, updatedAt: 800 },
      ],
      'wp_local000003',
    );

    const res1 = await syncWorldProfilesWithFocus({
      owner: OWNER,
      baseCard: BASE_CARD,
      localRegistry: localReg,
      reader,
      writer,
      deleter,
      syncSave,
    });

    expect(res1.changedLocal).toBe(true);
    expect(res1.pushedRemote).toBe(true);
    expect(syncSave).toHaveBeenCalledTimes(1);
    expect(res1.merged.profiles.map((p) => p.id).sort()).toEqual([
      'wp_local000003',
      'wp_remote00002',
      'wp_shared00001',
    ]);
    const shared = res1.merged.profiles.find((p) => p.id === 'wp_shared00001')!;
    expect(shared.name).toBe('本地改名');
    expect(shared.createdAt).toBe(500);
    expect(shared.updatedAt).toBe(900);

    // Sibling focus pins preserved
    const after = await readCardPeriodState(OWNER, BASE_CARD, reader);
    expect(after?.focus.pins).toEqual([sha256('keep-pin')]);

    // Second sync with already-merged registry is a 0-write no-op
    const res2 = await syncWorldProfilesWithFocus({
      owner: OWNER,
      baseCard: BASE_CARD,
      localRegistry: res1.merged,
      reader,
      writer,
      deleter,
      syncSave,
    });
    expect(res2.changedLocal).toBe(false);
    expect(res2.pushedRemote).toBe(false);
    expect(syncSave).toHaveBeenCalledTimes(1);
  });
});

// -----------------------------------------------------------------------------------------------
// 4. CanonEngine: bind, setWorldProfile, setWorldBaseline, diffPack deltas, applyPackUpdate
// -----------------------------------------------------------------------------------------------

describe('M19 Wave 2: CanonEngine worldProfileId, worldBaseline, diffPack deltas & applyPackUpdate', () => {
  function sampleBaseline(profileId: string, entryCount = 2): WorldbookBaseline {
    return buildWorldbookBaseline({
      profileId,
      books: ['主书'],
      includeDisabled: false,
      extractInitVar: false,
      capturedAt: 1700000000000,
      entries: Array.from({ length: entryCount }, (_, i) => ({
        book: '主书',
        uid: String(i + 1),
        title: `条目 ${i + 1}`,
        keys: [`k${i + 1}`],
        content: `内容 ${i + 1}`,
        enabled: true,
        unitHashes: [sha256(`h-${profileId}-${i}`)],
      })),
    });
  }

  it('bind persists non-default worldProfileId & sanitized worldBaseline, omitting default profileId', async () => {
    const packText = makePackText();

    // 1) Default profile omits worldProfileId cleanly
    const { engine: engDefault } = makeEngine();
    await engDefault.bind(packText, {
      startTick: tick(0, 9, 0),
      mode: 'new',
      worldProfileId: 'default',
    });
    expect('worldProfileId' in engDefault.campaign()!).toBe(false);
    expect('worldBaseline' in engDefault.campaign()!).toBe(false);

    // 2) Custom profile + baseline persisted (with credential title sanitized)
    const { engine, host } = makeEngine();
    const taintedBaseline: WorldbookBaseline = {
      ...sampleBaseline('wp_modern000001', 1),
      entries: [
        {
          book: '主书',
          uid: '1',
          title: `secret ${SYNTH_SK}`,
          enabled: true,
          contentHash: sha256('b1'),
        },
      ],
    };
    await engine.bind(packText, {
      startTick: tick(0, 9, 0),
      mode: 'new',
      worldProfileId: 'WP_MODERN000001',
      worldBaseline: taintedBaseline,
    });
    const camp = engine.campaign()!;
    expect(camp.worldProfileId).toBe('wp_modern000001');
    expect(camp.worldBaseline?.entries[0].title).toBe('[redacted-title]');
    expect(JSON.stringify(camp.worldBaseline)).not.toContain(SYNTH_SK);
    expect(host.saves).toBeGreaterThanOrEqual(1);
  });

  it('setWorldProfile and setWorldBaseline update, clear, record configRevisions, save & emit (no-op when unbound)', async () => {
    const { engine, host } = makeEngine();
    let emits = 0;
    engine.onChange(() => {
      emits++;
    });

    // Unbound no-op
    await engine.setWorldProfile('wp_unbound0001');
    await engine.setWorldBaseline(sampleBaseline('wp_unbound0001'));
    expect(host.saves).toBe(0);

    await engine.bind(makePackText(), { startTick: tick(0, 9, 0), mode: 'new' });
    const savesBefore = host.saves;
    const emitsBefore = emits;

    await engine.setWorldProfile('wp_arc00000001');
    expect(engine.campaign()!.worldProfileId).toBe('wp_arc00000001');
    expect(host.saves).toBe(savesBefore + 1);
    expect(emits).toBeGreaterThan(emitsBefore);
    expect(engine.campaign()!.configRevisions.at(-1)?.summary).toContain('wp_arc00000001');

    // Resetting to 'default' or invalid deletes worldProfileId
    await engine.setWorldProfile('default');
    expect('worldProfileId' in engine.campaign()!).toBe(false);

    await engine.setWorldProfile(SYNTH_SK);
    expect('worldProfileId' in engine.campaign()!).toBe(false);

    // setWorldBaseline sets and clears cleanly
    const bl = sampleBaseline('default', 3);
    await engine.setWorldBaseline(bl);
    expect(engine.campaign()!.worldBaseline?.entries).toHaveLength(3);
    expect(engine.campaign()!.configRevisions.at(-1)?.summary).toContain('3 entries');

    await engine.setWorldBaseline(undefined);
    expect('worldBaseline' in engine.campaign()!).toBe(false);
  });

  it('diffPack reports entityDelta and relationDelta, and applyPackUpdate preserves history while atomically updating profile & baseline', async () => {
    const packV1 = makePackText((raw) => {
      raw.relations = [
        {
          people: ['mira', 'tomas'],
          source_refs: ['example-source'],
          stages: [
            {
              from_event: null,
              bond: 'allies',
              views: [
                { who: 'mira', sees: 'reliable colleague' },
                { who: 'tomas', sees: 'trusted harbor contact' },
              ],
            },
          ],
        },
      ];
    });
    const { engine, host } = makeEngine();
    const blV1 = sampleBaseline('wp_alpha000001', 2);
    await engine.bind(packV1, {
      startTick: tick(0, 9, 0),
      mode: 'new',
      worldProfileId: 'wp_alpha000001',
      worldBaseline: blV1,
    });
    await engine.reconcile('init', { allowModel: false });

    // Record a manual record in history to verify applyPackUpdate preserves campaign history
    const campBefore = engine.campaign()!;
    campBefore.manualRecords = [
      {
        afterMessageId: null,
        at: 123456,
        record: {
          recordId: 'rec_keep',
          kind: 'world_event',
          storyTime: { lo: tick(0, 9, 5), hi: tick(0, 9, 5), precision: 'minute' },
          sourceRefs: [],
          factsSetOrUnset: [],
          eventOccurrenceIds: [],
          visibility: { mode: 'public', knower_ids: [] },
          summary: 'Kept manual note',
          evidenceKind: 'direct',
        },
      },
    ];

    const v1NonWorldCount = (JSON.parse(packV1) as CanonPack).entities.filter((e) => e.kind !== 'world').length;

    // Build v2 pack: add 2 new entities + 1 additional relation
    const packV2 = makePackText((raw) => {
      raw.pack_version = '1.1.0';
      raw.entities.push(
        {
          id: 'new_captain',
          name: '新船长',
          aliases: [],
          kind: 'person',
          static_description: 'A newly added harbor captain.',
          source_refs: ['example-source'],
        },
        {
          id: 'new_dock',
          name: '新干船坞',
          aliases: [],
          kind: 'place',
          static_description: 'A newly constructed dry dock.',
          source_refs: ['example-source'],
        },
      );
      raw.relations = [
        {
          people: ['mira', 'tomas'],
          source_refs: ['example-source'],
          stages: [
            {
              from_event: null,
              bond: 'allies',
              views: [
                { who: 'mira', sees: 'reliable colleague' },
                { who: 'tomas', sees: 'trusted harbor contact' },
              ],
            },
          ],
        },
        {
          people: ['mira', 'new_captain'],
          source_refs: ['example-source'],
          stages: [
            {
              from_event: null,
              bond: 'rivals',
              views: [
                { who: 'mira', sees: 'ambitious newcomer' },
                { who: 'new_captain', sees: 'stubborn veteran' },
              ],
            },
          ],
        },
      ];
    });

    const diff = engine.diffPack(packV2);
    expect(diff.ok).toBe(true);
    expect(diff.entityDelta).toEqual({
      before: v1NonWorldCount,
      after: v1NonWorldCount + 2,
      added: 2,
      removed: 0,
    });
    expect(diff.relationDelta).toEqual({ before: 1, after: 2 });

    // Apply pack update WITH new worldBaseline only -> preserves existing worldProfileId!
    const blV2 = sampleBaseline('wp_alpha000001', 4);
    await engine.applyPackUpdate(packV2, { worldBaseline: blV2 });
    const campAfter = engine.campaign()!;
    expect(campAfter.packVersion).toBe('1.1.0');
    expect(campAfter.worldProfileId).toBe('wp_alpha000001');
    expect(campAfter.worldBaseline?.entries).toHaveLength(4);
    expect(campAfter.manualRecords?.some((m) => m.record.recordId === 'rec_keep')).toBe(true);
    expect(host.persisted.campaign?.worldBaseline?.entries).toHaveLength(4);

    // Apply another update switching worldProfileId to wp_beta0000002
    const packV3 = makePackText((raw) => {
      raw.pack_version = '1.2.0';
    });
    const diffV3 = engine.diffPack(packV3);
    expect(diffV3.entityDelta).toEqual({
      before: v1NonWorldCount + 2,
      after: v1NonWorldCount,
      added: 0,
      removed: 2,
    });
    expect(diffV3.relationDelta).toEqual({ before: 2, after: 0 });

    await engine.applyPackUpdate(packV3, { worldProfileId: 'wp_beta0000002' });
    expect(engine.campaign()!.worldProfileId).toBe('wp_beta0000002');
    // Omitted worldBaseline in opts preserves existing baseline
    expect(engine.campaign()!.worldBaseline?.entries).toHaveLength(4);
  });
});
