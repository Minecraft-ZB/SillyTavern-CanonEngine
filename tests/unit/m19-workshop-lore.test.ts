import { describe, expect, it, vi } from 'vitest';
import {
  buildWorldbookBaseline,
  computeBaselineRestorePlan,
  sha256,
  type WorldbookBaseline,
  type WorldbookRawEntryInput,
} from '../../src/core';
import { scanBooks, type BookSet } from '../../src/hosts/sillytavern/atlas-source';
import { resolveBridgeProfileBanner } from '../../src/hosts/sillytavern/card-ui';
import { GUIDE_MULTI_WORLD_NOTE, shouldShowGuideMultiWorldHint } from '../../src/hosts/sillytavern/guide';
import {
  applySourceBookToggles,
  downloadJson,
  restoreBooksFromBaselinePlan,
} from '../../src/hosts/sillytavern/lore-manager';
import {
  resolveWorkshopSqlSyncScanOptions,
  scopeBooksToBaseline,
} from '../../src/hosts/sillytavern/workshop';
import type { CardWorldProfileRegistry } from '../../src/hosts/sillytavern/world-profiles';

const BASE_CARD = sha256('card/m19-workshop-lore.png');

describe('M19 lore-manager: applySourceBookToggles true backup-before-write', () => {
  it('calls beforeSave strictly before save with pre-mutation backupJson and updates both disable & enabled flags', async () => {
    const order: string[] = [];
    let capturedBackup = '';
    let savedPayload: any = null;

    const bookData = {
      entries: {
        0: { uid: 0, comment: 'ActiveEntry', content: 'A', disable: false, enabled: true },
        1: { uid: 1, comment: 'DisabledEntry', content: 'B', disable: true, enabled: false },
        2: { uid: 2, comment: 'NoEnabledProp', content: 'C', disable: false },
      },
    };

    const load = vi.fn(async () => bookData);
    const beforeSave = vi.fn(async (json: string) => {
      order.push('beforeSave');
      capturedBackup = json;
      // Entry flags MUST still be pre-mutation at the moment beforeSave executes
      expect(bookData.entries[0].disable).toBe(false);
      expect(bookData.entries[1].disable).toBe(true);
    });
    const save = vi.fn(async (_name: string, data: any, immediate?: boolean) => {
      order.push('save');
      expect(immediate).toBe(true);
      savedPayload = structuredClone(data);
    });

    const changes = new Map<string, boolean>([
      ['0', true],  // turn off
      ['1', false], // turn on
      ['2', true],  // turn off (no `enabled` property)
    ]);

    const res = await applySourceBookToggles('MainBook', changes, { beforeSave, load, save });

    expect(order).toEqual(['beforeSave', 'save']);
    expect(load).toHaveBeenCalledTimes(1);
    expect(beforeSave).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(res.updated).toBe(3);
    expect(res.backupJson).toBe(capturedBackup);

    // backupJson strictly captures pre-mutation flags
    const parsedBackup = JSON.parse(capturedBackup);
    expect(parsedBackup.entries['0'].disable).toBe(false);
    expect(parsedBackup.entries['0'].enabled).toBe(true);
    expect(parsedBackup.entries['1'].disable).toBe(true);
    expect(parsedBackup.entries['1'].enabled).toBe(false);
    expect(parsedBackup.entries['2'].disable).toBe(false);

    // Saved payload reflects mutated flags
    expect(savedPayload.entries['0'].disable).toBe(true);
    expect(savedPayload.entries['0'].enabled).toBe(false);
    expect(savedPayload.entries['1'].disable).toBe(false);
    expect(savedPayload.entries['1'].enabled).toBe(true);
    expect(savedPayload.entries['2'].disable).toBe(true);
    expect('enabled' in savedPayload.entries['2']).toBe(false);
  });

  it('aborts with 0 writes when beforeSave throws synchronously or rejects asynchronously', async () => {
    const syncData = {
      entries: {
        0: { uid: 0, comment: 'Entry0', content: 'A', disable: false, enabled: true },
      },
    };
    const saveSync = vi.fn(async () => undefined);

    await expect(
      applySourceBookToggles('MainBook', new Map([['0', true]]), {
        load: async () => syncData,
        beforeSave: () => {
          throw new Error('disk full');
        },
        save: saveSync,
      }),
    ).rejects.toThrow('disk full');

    expect(saveSync).toHaveBeenCalledTimes(0);
    expect(syncData.entries[0].disable).toBe(false);
    expect(syncData.entries[0].enabled).toBe(true);

    const asyncData = {
      entries: {
        0: { uid: 0, comment: 'Entry0', content: 'A', disable: false },
      },
    };
    const saveAsync = vi.fn(async () => undefined);

    await expect(
      applySourceBookToggles('MainBook', new Map([['0', true]]), {
        load: async () => asyncData,
        beforeSave: async () => {
          throw new Error('download cancelled');
        },
        save: saveAsync,
      }),
    ).rejects.toThrow('download cancelled');

    expect(saveAsync).toHaveBeenCalledTimes(0);
    expect(asyncData.entries[0].disable).toBe(false);
  });

  it('calls neither beforeSave nor save when updated === 0 (already matches target)', async () => {
    const bookData = {
      entries: {
        0: { uid: 0, comment: 'AlreadyOff', content: 'A', disable: true, enabled: false },
        1: { uid: 1, comment: 'AlreadyOn', content: 'B', disable: false, enabled: true },
      },
    };
    const beforeSave = vi.fn();
    const save = vi.fn();

    const res = await applySourceBookToggles(
      'MainBook',
      new Map([
        ['0', true],
        ['1', false],
      ]),
      {
        load: async () => bookData,
        beforeSave,
        save,
      },
    );

    expect(res.updated).toBe(0);
    expect(beforeSave).toHaveBeenCalledTimes(0);
    expect(save).toHaveBeenCalledTimes(0);
    expect(JSON.parse(res.backupJson).entries['0'].disable).toBe(true);
  });

  it('exports downloadJson helper cleanly', () => {
    expect(typeof downloadJson).toBe('function');
  });
});

describe('M19 lore-manager: restoreBooksFromBaselinePlan swap guard Choice 1', () => {
  function buildSwappedFixture() {
    const baselineEntries: WorldbookRawEntryInput[] = [
      // Editable book 1
      { book: 'WorldBookA', uid: '1', title: 'WorldA_Active', content: 'Active A', enabled: true },
      { book: 'WorldBookA', uid: '2', title: 'WorldA_AlwaysOff', content: 'Off A', enabled: false },
      { book: 'WorldBookA', uid: '3', title: 'WorldB_Foreign', content: 'Foreign B', enabled: false },
      // Editable book 2
      { book: 'WorldBookB', uid: '10', title: 'Aux_Active', content: 'Aux Active', enabled: true },
      // Uneditable embedded book
      { book: '〔卡内世界书〕', uid: '99', title: 'Embedded_Active', content: 'Embedded', enabled: true },
    ];

    const baseline = buildWorldbookBaseline({
      profileId: 'wp_world_a',
      books: ['WorldBookA', 'WorldBookB', '〔卡内世界书〕'],
      includeDisabled: false,
      extractInitVar: false,
      capturedAt: 1700000000000,
      entries: baselineEntries,
    });

    // Simulate world swap: WorldA_Active turned OFF, WorldB_Foreign turned ON,
    // WorldA_AlwaysOff stayed OFF, new unrecorded UID 4 added ON, Aux_Active turned OFF, Embedded turned OFF.
    const currentEntries: WorldbookRawEntryInput[] = [
      { book: 'WorldBookA', uid: '1', title: 'WorldA_Active', content: 'Active A', enabled: false },
      { book: 'WorldBookA', uid: '2', title: 'WorldA_AlwaysOff', content: 'Off A', enabled: false },
      { book: 'WorldBookA', uid: '3', title: 'WorldB_Foreign', content: 'Foreign B', enabled: true },
      { book: 'WorldBookA', uid: '4', title: 'Unrecorded_User_Entry', content: 'Custom', enabled: true },
      { book: 'WorldBookB', uid: '10', title: 'Aux_Active', content: 'Aux Active', enabled: false },
      { book: '〔卡内世界书〕', uid: '99', title: 'Embedded_Active', content: 'Embedded', enabled: false },
    ];

    const editableBooks = new Set(['WorldBookA', 'WorldBookB']);
    const plan = computeBaselineRestorePlan(baseline, currentEntries, editableBooks, {
      currentBooks: ['WorldBookA', 'WorldBookB', '〔卡内世界书〕'],
    });
    return { baseline, plan };
  }

  it('runs onBackup strictly before save per editable book, never resurrects baseline-disabled entries, and skips uneditable books', async () => {
    const { plan } = buildSwappedFixture();
    expect(plan.editableBooks.map((b) => b.book)).toEqual(['WorldBookA', 'WorldBookB']);
    expect(plan.uneditableBooks).toEqual([{ book: '〔卡内世界书〕', changeCount: 1 }]);
    expect(plan.totalEnable).toBe(2);
    expect(plan.totalDisable).toBe(1);
    expect(plan.totalKeptDisabled).toBe(1);
    expect(plan.totalSkippedUnrecorded).toBe(1);

    const store: Record<string, { entries: Record<string, any> }> = {
      WorldBookA: {
        entries: {
          1: { uid: 1, comment: 'WorldA_Active', content: 'Active A', disable: true, enabled: false },
          2: { uid: 2, comment: 'WorldA_AlwaysOff', content: 'Off A', disable: true, enabled: false },
          3: { uid: 3, comment: 'WorldB_Foreign', content: 'Foreign B', disable: false, enabled: true },
          4: { uid: 4, comment: 'Unrecorded_User_Entry', content: 'Custom', disable: false, enabled: true },
        },
      },
      WorldBookB: {
        entries: {
          10: { uid: 10, comment: 'Aux_Active', content: 'Aux Active', disable: true, enabled: false },
        },
      },
      '〔卡内世界书〕': {
        entries: {
          99: { uid: 99, comment: 'Embedded_Active', content: 'Embedded', disable: true, enabled: false },
        },
      },
    };

    const events: string[] = [];
    const backups = new Map<string, string>();
    const savedBooks: string[] = [];

    const result = await restoreBooksFromBaselinePlan(plan, {
      onBackup: async (bookName, backupJson) => {
        events.push(`backup:${bookName}`);
        backups.set(bookName, backupJson);
      },
      applyToggles: (bookName, changes, tOpts) =>
        applySourceBookToggles(bookName, changes, {
          ...tOpts,
          load: async (name) => {
            events.push(`load:${name}`);
            return structuredClone(store[name]);
          },
          save: async (name, data) => {
            events.push(`save:${name}`);
            savedBooks.push(name);
            store[name] = structuredClone(data);
          },
        }),
    });

    expect(result).toEqual({
      restoredBooks: ['WorldBookA', 'WorldBookB'],
      totalUpdated: 3,
    });
    expect(events).toEqual([
      'load:WorldBookA',
      'backup:WorldBookA',
      'save:WorldBookA',
      'load:WorldBookB',
      'backup:WorldBookB',
      'save:WorldBookB',
    ]);
    // Uneditable embedded book was never touched
    expect(savedBooks).not.toContain('〔卡内世界书〕');
    expect(store['〔卡内世界书〕'].entries[99].disable).toBe(true);

    // Pre-mutation backup for WorldBookA reflects swapped state before restore
    const backupA = JSON.parse(backups.get('WorldBookA')!);
    expect(backupA.entries['1'].disable).toBe(true);
    expect(backupA.entries['3'].disable).toBe(false);

    // Restored store matches baseline cleanly and NEVER resurrects uid 2 (baseline-disabled)
    expect(store.WorldBookA.entries[1].disable).toBe(false); // baseline-enabled restored ON
    expect(store.WorldBookA.entries[1].enabled).toBe(true);
    expect(store.WorldBookA.entries[2].disable).toBe(true);  // baseline-disabled NEVER resurrected!
    expect(store.WorldBookA.entries[2].enabled).toBe(false);
    expect(store.WorldBookA.entries[3].disable).toBe(true);  // foreign-enabled turned OFF
    expect(store.WorldBookA.entries[3].enabled).toBe(false);
    expect(store.WorldBookA.entries[4].disable).toBe(false); // unrecorded entry untouched
    expect(store.WorldBookB.entries[10].disable).toBe(false);
  });

  it('stops immediately with 0 writes when onBackup fails', async () => {
    const { plan } = buildSwappedFixture();
    const save = vi.fn();
    const loaded: string[] = [];

    await expect(
      restoreBooksFromBaselinePlan(plan, {
        onBackup: () => {
          throw new Error('backup blocked');
        },
        applyToggles: (bookName, changes, tOpts) =>
          applySourceBookToggles(bookName, changes, {
            ...tOpts,
            load: async (name) => {
              loaded.push(name);
              return {
                entries: {
                  1: { uid: 1, comment: 'WorldA_Active', content: 'Active A', disable: true },
                  3: { uid: 3, comment: 'WorldB_Foreign', content: 'Foreign B', disable: false },
                },
              };
            },
            save,
          }),
      }),
    ).rejects.toThrow('backup blocked');

    expect(save).toHaveBeenCalledTimes(0);
    // Stopped immediately on first book; never proceeded to WorldBookB
    expect(loaded).toEqual(['WorldBookA']);
  });

  it('rejects with 0 writes in headless environment when onBackup is omitted', async () => {
    const { plan } = buildSwappedFixture();
    const save = vi.fn();

    await expect(
      restoreBooksFromBaselinePlan(plan, {
        applyToggles: (bookName, changes, tOpts) =>
          applySourceBookToggles(bookName, changes, {
            ...tOpts,
            load: async () => ({
              entries: {
                1: { uid: 1, comment: 'WorldA_Active', content: 'Active A', disable: true },
              },
            }),
            save,
          }),
      }),
    ).rejects.toThrow(/onBackup/);

    expect(save).toHaveBeenCalledTimes(0);
  });
});

describe('M19 workshop: resolveWorkshopSqlSyncScanOptions & ghost prevention', () => {
  it('defaults to ghost-free { includeDisabled: false, includeInitVar: false } when no baseline exists', () => {
    const opts = resolveWorkshopSqlSyncScanOptions(undefined);
    expect(opts).toEqual({ includeDisabled: false, includeInitVar: false });
    expect('includeEjsReferenced' in opts).toBe(false);
  });

  it('honors exact baseline flags without ever hardcoding includeDisabled: true', () => {
    const baseNoDisabled: WorldbookBaseline = buildWorldbookBaseline({
      books: ['MainBook'],
      includeDisabled: false,
      extractInitVar: true,
      ejsIncludeReferenced: false,
      entries: [],
      capturedAt: 1000,
    });
    expect(resolveWorkshopSqlSyncScanOptions(baseNoDisabled)).toEqual({
      includeDisabled: false,
      includeInitVar: true,
    });

    const baseWithEjs: WorldbookBaseline = buildWorldbookBaseline({
      books: ['MainBook'],
      includeDisabled: false,
      extractInitVar: false,
      ejsIncludeReferenced: true,
      entries: [],
      capturedAt: 1000,
    });
    expect(resolveWorkshopSqlSyncScanOptions(baseWithEjs)).toEqual({
      includeDisabled: false,
      includeInitVar: false,
      includeEjsReferenced: true,
    });

    const baseAllOn: WorldbookBaseline = buildWorldbookBaseline({
      books: ['MainBook'],
      includeDisabled: true,
      extractInitVar: true,
      ejsIncludeReferenced: true,
      entries: [],
      capturedAt: 1000,
    });
    expect(resolveWorkshopSqlSyncScanOptions(baseAllOn)).toEqual({
      includeDisabled: true,
      includeInitVar: true,
      includeEjsReferenced: true,
    });
  });

  it('prevents disabled ghost entries from entering scanBooks when using resolved default options', async () => {
    const set: BookSet = {
      card: BASE_CARD,
      title: '测试卡',
      books: [{ name: 'MainBook', role: '角色主书', selected: true }],
      load: async () => ({
        entries: {
          0: { uid: 0, comment: '现役设定', content: '主角居住在北港旧城区，是一名见习制图师。', key: ['北港'], disable: false },
          1: { uid: 1, comment: '停用幽灵世界线', content: '另一个已停用的星际帝国世界观设定。', key: ['星际'], disable: true },
        },
      }),
    };

    const opts = resolveWorkshopSqlSyncScanOptions(undefined);
    const scan = await scanBooks(set, new AbortController().signal, new Set(), undefined, opts);

    expect(scan.disabled).toBe(1);
    expect(scan.units).toHaveLength(1);
    expect(scan.units[0].refs[0].title).toBe('现役设定');
  });

  it('scopes set.books selection to baseline.books only when at least one baseline book is present', () => {
    const baseline = buildWorldbookBaseline({
      books: ['BookA'],
      includeDisabled: false,
      extractInitVar: false,
      entries: [],
      capturedAt: 1000,
    });

    const booksPresent = [
      { name: 'BookA', selected: true },
      { name: 'BookB', selected: true },
      { name: 'BookC', selected: false },
    ];
    expect(scopeBooksToBaseline(booksPresent, baseline)).toBe(true);
    expect(booksPresent).toEqual([
      { name: 'BookA', selected: true },
      { name: 'BookB', selected: false },
      { name: 'BookC', selected: false },
    ]);

    const booksMissing = [
      { name: 'OtherBook', selected: true },
    ];
    expect(scopeBooksToBaseline(booksMissing, baseline)).toBe(false);
    expect(booksMissing).toEqual([{ name: 'OtherBook', selected: true }]);

    expect(scopeBooksToBaseline(booksMissing, undefined)).toBe(false);
  });
});

describe('M19 card-ui & guide: zero-noise default parity and multi-world profile indicators', () => {
  const customReg: CardWorldProfileRegistry = {
    version: 1,
    lastSelectedId: 'wp_modern000001',
    profiles: [
      { id: 'wp_modern000001', name: '现代篇', createdAt: 100, updatedAt: 100 },
    ],
  };

  it('keeps Bridge Center banner completely empty on single-world default cards and shows clear label on non-default profiles', () => {
    // Single-world default: ZERO noise
    const singleDefault = resolveBridgeProfileBanner({
      baseCardKey: BASE_CARD,
      boundCampaign: null,
      registries: undefined,
    });
    expect(singleDefault.isDefault).toBe(true);
    expect(singleDefault.badgeText).toBe('');
    expect(singleDefault.confirmText).toBe('');

    // Non-default profile via unbound lastSelectedId
    const customUnbound = resolveBridgeProfileBanner({
      baseCardKey: BASE_CARD,
      boundCampaign: null,
      registries: { [BASE_CARD]: customReg },
    });
    expect(customUnbound.isDefault).toBe(false);
    expect(customUnbound.name).toBe('现代篇');
    expect(customUnbound.badgeText).toBe('当前世界观档案：现代篇（与默认档独立保存）');
    expect(customUnbound.confirmText).toBe('当前世界观档案：现代篇（与默认档独立保存）');

    // Legacy bound chat (worldProfileId omitted) stays on default even if lastSelectedId is custom
    const boundLegacy = resolveBridgeProfileBanner({
      baseCardKey: BASE_CARD,
      boundCampaign: { storageVersion: 1 },
      registries: { [BASE_CARD]: customReg },
    });
    expect(boundLegacy.isDefault).toBe(true);
    expect(boundLegacy.profileId).toBe('default');
    expect(boundLegacy.badgeText).toContain('默认世界观');

    // Cross-device bound chat with unregistered profile ID still shows non-default indicator
    const crossDevice = resolveBridgeProfileBanner({
      baseCardKey: BASE_CARD,
      boundCampaign: { storageVersion: 1, worldProfileId: 'wp_abcdef123456' },
      registries: undefined,
    });
    expect(crossDevice.isDefault).toBe(false);
    expect(crossDevice.badgeText).toContain('当前世界观档案：世界观档案 (wp_abcde)');
    expect(crossDevice.badgeText).toContain('与默认档独立保存');
  });

  it('shows Guide multi-world hint only when custom profiles exist or multiWorldHint is explicitly true', () => {
    expect(GUIDE_MULTI_WORLD_NOTE).toContain('世界观档案');
    expect(shouldShowGuideMultiWorldHint({ baseCardKey: BASE_CARD, worldProfiles: undefined })).toBe(false);
    expect(
      shouldShowGuideMultiWorldHint({
        baseCardKey: BASE_CARD,
        worldProfiles: { [BASE_CARD]: { version: 1, profiles: [] } },
      }),
    ).toBe(false);
    expect(
      shouldShowGuideMultiWorldHint({
        baseCardKey: BASE_CARD,
        worldProfiles: { [BASE_CARD]: customReg },
      }),
    ).toBe(true);
    expect(
      shouldShowGuideMultiWorldHint({
        baseCardKey: BASE_CARD,
        worldProfiles: undefined,
        multiWorldHint: true,
      }),
    ).toBe(true);
    expect(
      shouldShowGuideMultiWorldHint({
        baseCardKey: BASE_CARD,
        worldProfiles: { [BASE_CARD]: customReg },
        multiWorldHint: false,
      }),
    ).toBe(false);
  });
});
