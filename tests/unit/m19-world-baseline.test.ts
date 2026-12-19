import { describe, expect, it } from 'vitest';
import { sha256 } from '../../src/core/domain/util';
import type { CampaignData } from '../../src/core/runtime/types';
import {
  MAX_BASELINE_ENTRIES,
  MAX_BASELINE_SYNC_BYTES,
  MAX_BASELINE_TITLE_LEN,
  OMIT_PER_ENTRY_UNIT_HASHES_OVER,
  buildWorldbookBaseline,
  computeBaselineRestorePlan,
  computeEntryContentHash,
  detectMultiWorldCardHint,
  diffWorldbookBaseline,
  entryCompositeKey,
  hasSensitiveCredentialInBaseline,
  sanitizeWorldbookBaseline,
  type WorldbookBaseline,
  type WorldbookRawEntryInput,
} from '../../src/core/runtime/world-baseline';

const utf8Bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;

function makeHash(label: string): string {
  return sha256(`m19-unit:${label}`);
}

function makeRawEntry(
  overrides: Partial<WorldbookRawEntryInput> & Pick<WorldbookRawEntryInput, 'uid'>,
): WorldbookRawEntryInput {
  const uidStr = String(overrides.uid);
  return {
    book: overrides.book ?? 'MainBook',
    uid: overrides.uid,
    title: overrides.title ?? `Entry ${uidStr}`,
    keys: overrides.keys ?? [`k_${uidStr}`],
    content: overrides.content ?? `Body for entry ${uidStr}`,
    enabled: overrides.enabled ?? true,
    ...(overrides.unitHashes ? { unitHashes: overrides.unitHashes } : {}),
  };
}

describe('M19 world-baseline: keys & content hashing', () => {
  it('builds composite key consistently for string and number UIDs', () => {
    expect(entryCompositeKey('BookA', 42)).toBe('BookA\u000042');
    expect(entryCompositeKey('BookA', '42')).toBe('BookA\u000042');
    expect(entryCompositeKey('BookA', '42')).not.toBe(entryCompositeKey('BookB', '42'));
  });

  it('normalizes whitespace, key order/dupes, and CRLF line endings deterministically', () => {
    const h1 = computeEntryContentHash({
      title: '  Harbor   District ',
      keys: ['harbor', 'port', 'harbor', '  '],
      content: 'Line 1\r\nLine 2\rLine 3',
    });
    const h2 = computeEntryContentHash({
      title: 'Harbor District',
      keys: ['  port ', 'harbor'],
      content: 'Line 1\nLine 2\nLine 3',
    });
    expect(h1).toMatch(/^[a-f0-9]{64}$/);
    expect(h1).toBe(h2);

    const hChangedContent = computeEntryContentHash({
      title: 'Harbor District',
      keys: ['harbor', 'port'],
      content: 'Line 1\nLine 2\nLine 4',
    });
    const hChangedKeys = computeEntryContentHash({
      title: 'Harbor District',
      keys: ['harbor', 'dock'],
      content: 'Line 1\nLine 2\nLine 3',
    });
    const hChangedTitle = computeEntryContentHash({
      title: 'Old Harbor District',
      keys: ['harbor', 'port'],
      content: 'Line 1\nLine 2\nLine 3',
    });
    expect(hChangedContent).not.toBe(h1);
    expect(hChangedKeys).not.toBe(h1);
    expect(hChangedTitle).not.toBe(h1);
  });
});

describe('M19 world-baseline: build, sanitize, credentials & byte caps', () => {
  it('captures both enabled and disabled entries in opts.books, deduplicates, and ignores other books', () => {
    const h1 = makeHash('u1');
    const h2 = makeHash('u2');
    const hExtra = makeHash('extra');

    const baseline = buildWorldbookBaseline({
      profileId: 'world-alpha',
      books: ['BookA', 'BookA'],
      includeDisabled: false,
      extractInitVar: true,
      ejsIncludeReferenced: true,
      capturedAt: 1700000000000,
      unitHashes: [hExtra],
      entries: [
        makeRawEntry({ book: 'BookA', uid: 1, title: 'Enabled One', enabled: true, unitHashes: [h1] }),
        makeRawEntry({ book: 'BookA', uid: '1', title: 'Duplicate Ignored', enabled: false }),
        makeRawEntry({ book: 'BookA', uid: 2, title: 'Disabled Two', enabled: false, unitHashes: [h2] }),
        makeRawEntry({ book: 'OtherBook', uid: 3, title: 'Excluded Book', enabled: true, unitHashes: [makeHash('u3')] }),
      ],
    });

    expect(baseline.version).toBe(1);
    expect(baseline.profileId).toBe('world-alpha');
    expect(baseline.books).toEqual(['BookA']);
    expect(baseline.capturedAt).toBe(1700000000000);
    expect(baseline.includeDisabled).toBe(false);
    expect(baseline.extractInitVar).toBe(true);
    expect(baseline.ejsIncludeReferenced).toBe(true);
    expect(baseline.entries).toHaveLength(2);
    expect(baseline.entries[0]).toMatchObject({ book: 'BookA', uid: '1', title: 'Enabled One', enabled: true, unitHashes: [h1] });
    expect(baseline.entries[1]).toMatchObject({ book: 'BookA', uid: '2', title: 'Disabled Two', enabled: false, unitHashes: [h2] });
    expect(baseline.unitHashes).toEqual([hExtra, h1, h2]);
  });

  it('truncates titles > 80 chars safely and preserves surrogate pairs', () => {
    const longAscii = 'A'.repeat(120);
    const emojiBoundary = 'X'.repeat(MAX_BASELINE_TITLE_LEN - 1) + '🚀' + 'tail';

    const baseline = buildWorldbookBaseline({
      books: ['BookA'],
      includeDisabled: false,
      extractInitVar: false,
      capturedAt: 1000,
      entries: [
        makeRawEntry({ book: 'BookA', uid: '1', title: longAscii }),
        makeRawEntry({ book: 'BookA', uid: '2', title: emojiBoundary }),
        makeRawEntry({ book: 'BookA', uid: '3', title: 'Line1\nLine2\tTab' }),
      ],
    });

    expect(baseline.entries[0].title.length).toBe(MAX_BASELINE_TITLE_LEN);
    expect(baseline.entries[1].title.length).toBe(MAX_BASELINE_TITLE_LEN - 1);
    expect(baseline.entries[1].title).toBe('X'.repeat(MAX_BASELINE_TITLE_LEN - 1));
    expect(baseline.entries[2].title).toBe('Line1 Line2 Tab');
  });

  it('redacts credential-like titles aligned with sync.mjs without failing the baseline', () => {
    const synthSk = 'sk' + '-' + 'a1b2c3d4e5f6g7h8i9j0';
    const synthGhp = 'ghp' + '_' + '0123456789abcdefghij';
    const synthXoxb = 'xoxb' + '-' + '123456-7890';
    const synthBearer = 'Bearer ' + 'tok_9876543210abcd';
    const synthJsonKey = '"' + 'api_key' + '": "value"';
    const synthGoogle = 'AIza' + 'SyA0123456789abcdefghijk';
    const synthAws = 'AKIA' + '0123456789ABCDEF';
    const synthJwt = 'eyJ' + 'hbGciOiJIUzI1NiJ9.' + 'eyJzdWIiOiIxMjM0NTYifQ.' + 'SflKxwRJSMeKKF2QT4fwpMeJf';

    for (const token of [synthSk, synthGhp, synthXoxb, synthBearer, synthJsonKey, synthGoogle, synthAws, synthJwt]) {
      expect(hasSensitiveCredentialInBaseline(`Note ${token}`)).toBe(true);
    }
    expect(hasSensitiveCredentialInBaseline('Normal Lorebook Entry Title')).toBe(false);

    const baseline = buildWorldbookBaseline({
      books: ['BookA'],
      includeDisabled: false,
      extractInitVar: false,
      capturedAt: 1000,
      entries: [
        makeRawEntry({ book: 'BookA', uid: '1', title: `Secret ${synthSk} note` }),
        makeRawEntry({ book: 'BookA', uid: '2', title: `Auth ${synthBearer}` }),
        makeRawEntry({ book: 'BookA', uid: '3', title: `Config ${synthJsonKey}` }),
        makeRawEntry({ book: 'BookA', uid: '4', title: `Token ${synthJwt}` }),
        makeRawEntry({ book: 'BookA', uid: '5', title: 'Safe Entry' }),
      ],
    });

    expect(baseline.entries).toHaveLength(5);
    expect(baseline.entries[0].title).toBe('[redacted-title]');
    expect(baseline.entries[1].title).toBe('[redacted-title]');
    expect(baseline.entries[2].title).toBe('[redacted-title]');
    expect(baseline.entries[3].title).toBe('[redacted-title]');
    expect(baseline.entries[4].title).toBe('Safe Entry');
    expect(hasSensitiveCredentialInBaseline(JSON.stringify(baseline))).toBe(false);
  });

  it('omits per-entry unitHashes when entries exceed 1000 while retaining top-level unitHashes', () => {
    const count = OMIT_PER_ENTRY_UNIT_HASHES_OVER + 50;
    const entries: WorldbookRawEntryInput[] = [];
    for (let i = 0; i < count; i++) {
      entries.push(
        makeRawEntry({
          book: 'BigBook',
          uid: i,
          title: `Entry ${i}`,
          enabled: i % 2 === 0,
          unitHashes: [makeHash(`big-${i}`)],
        }),
      );
    }

    const baseline = buildWorldbookBaseline({
      books: ['BigBook'],
      includeDisabled: false,
      extractInitVar: false,
      capturedAt: 2000,
      entries,
    });

    expect(baseline.entries).toHaveLength(count);
    expect(baseline.entries.every((e) => e.unitHashes === undefined)).toBe(true);
    expect(baseline.unitHashes).toHaveLength(count);
    expect(utf8Bytes(baseline)).toBeLessThanOrEqual(MAX_BASELINE_SYNC_BYTES);
  });

  it('enforces MAX_BASELINE_ENTRIES and MAX_BASELINE_SYNC_BYTES under heavy UTF-8 and hash load', () => {
    const entries: WorldbookRawEntryInput[] = [];
    const manyHashes: string[] = [];
    const longCjkTitle = '世界观设定条目标题'.repeat(12); // > 80 CJK chars (240 UTF-8 bytes at 80 chars)

    for (let i = 0; i < MAX_BASELINE_ENTRIES + 200; i++) {
      const h = makeHash(`heavy-${i}`);
      manyHashes.push(h);
      entries.push(
        makeRawEntry({
          book: 'MegaWorldbook_Archive_Volume_One',
          uid: `uid_${i}`,
          title: `${longCjkTitle}_${i}`,
          enabled: i >= 1000, // put enabled entries later to test enabled-first cap preservation
          unitHashes: [h],
        }),
      );
    }
    // Add 15,000 extra top-level unitHashes (> 1 MiB alone) to trigger byte-cap compaction
    for (let j = 0; j < 15000; j++) {
      manyHashes.push(makeHash(`extra-hash-${j}`));
    }

    const baseline = buildWorldbookBaseline({
      books: ['MegaWorldbook_Archive_Volume_One'],
      includeDisabled: false,
      extractInitVar: false,
      capturedAt: 3000,
      entries,
      unitHashes: manyHashes,
    });

    expect(baseline.entries.length).toBeLessThanOrEqual(MAX_BASELINE_ENTRIES);
    expect(baseline.entries.every((e) => e.unitHashes === undefined)).toBe(true);
    expect(baseline.entries.every((e) => e.title.length <= 40)).toBe(true);
    expect(utf8Bytes(baseline)).toBeLessThanOrEqual(MAX_BASELINE_SYNC_BYTES);
    expect(hasSensitiveCredentialInBaseline(JSON.stringify(baseline))).toBe(false);
  });

  it('validates schema strictly and strips unknown properties in sanitizeWorldbookBaseline', () => {
    expect(sanitizeWorldbookBaseline(null)).toBeUndefined();
    expect(sanitizeWorldbookBaseline([])).toBeUndefined();
    expect(sanitizeWorldbookBaseline({})).toBeUndefined();

    const valid = buildWorldbookBaseline({
      books: ['BookA'],
      includeDisabled: false,
      extractInitVar: true,
      capturedAt: 5000,
      entries: [makeRawEntry({ book: 'BookA', uid: '1', title: 'Alpha', unitHashes: [makeHash('a')] })],
    });

    expect(sanitizeWorldbookBaseline({ ...valid, version: 2 })).toBeUndefined();
    expect(sanitizeWorldbookBaseline({ ...valid, capturedAt: -1 })).toBeUndefined();
    expect(sanitizeWorldbookBaseline({ ...valid, profileId: '   ' })).toBeUndefined();
    expect(
      sanitizeWorldbookBaseline({
        ...valid,
        entries: [{ ...valid.entries[0], contentHash: 'not-a-64-hex-hash' }],
      }),
    ).toBeUndefined();

    const withExtras = {
      ...valid,
      unknownTopKey: 'should-be-stripped',
      unitHashes: [...valid.unitHashes, 'invalid-hash'],
      entries: [
        {
          ...valid.entries[0],
          extraNestedKey: 123,
        },
      ],
    };
    const cleaned = sanitizeWorldbookBaseline(withExtras);
    expect(cleaned).toBeDefined();
    expect('unknownTopKey' in (cleaned as unknown as Record<string, unknown>)).toBe(false);
    expect('extraNestedKey' in (cleaned!.entries[0] as unknown as Record<string, unknown>)).toBe(false);
    expect(cleaned!.unitHashes).toEqual(valid.unitHashes);
  });
});

describe('M19 world-baseline: diffWorldbookBaseline & Swap Guard', () => {
  it('returns zeroed diff with hasBaseline=false when baseline is missing', () => {
    const diff = diffWorldbookBaseline(undefined, [makeRawEntry({ uid: '1' })]);
    expect(diff.hasBaseline).toBe(false);
    expect(diff.baselineActiveCount).toBe(0);
    expect(diff.currentActiveCount).toBe(0);
    expect(diff.changeCount).toBe(0);
    expect(diff.suspectedWorldSwap).toBe(false);
    expect(diff.staleUnitHashes).toEqual([]);
  });

  it('classifies +added, +enabled, ~modified, -disabled, -removed, unchanged, and stillDisabled accurately', () => {
    const hUnchanged = makeHash('unchanged');
    const hMod = makeHash('modified');
    const hDisabled = makeHash('disabled');
    const hRemoved = makeHash('removed');

    const baseEntries: WorldbookRawEntryInput[] = [
      makeRawEntry({ book: 'BookA', uid: '1', title: 'Unchanged', enabled: true, unitHashes: [hUnchanged] }),
      makeRawEntry({ book: 'BookA', uid: '2', title: 'WillModify', content: 'v1', enabled: true, unitHashes: [hMod] }),
      makeRawEntry({ book: 'BookA', uid: '3', title: 'WillDisable', enabled: true, unitHashes: [hDisabled] }),
      makeRawEntry({ book: 'BookA', uid: '4', title: 'WillRemove', enabled: true, unitHashes: [hRemoved] }),
      makeRawEntry({ book: 'BookA', uid: '5', title: 'WillReEnable', enabled: false }),
      makeRawEntry({ book: 'BookA', uid: '6', title: 'StillDisabled', enabled: false }),
    ];

    const baseline = buildWorldbookBaseline({
      books: ['BookA'],
      includeDisabled: false,
      extractInitVar: false,
      capturedAt: 1000,
      entries: baseEntries,
    });

    const currentEntries: WorldbookRawEntryInput[] = [
      makeRawEntry({ book: 'BookA', uid: '1', title: 'Unchanged', enabled: true, unitHashes: [hUnchanged] }),
      makeRawEntry({ book: 'BookA', uid: '2', title: 'WillModify', content: 'v2', enabled: true }),
      makeRawEntry({ book: 'BookA', uid: '3', title: 'WillDisable', enabled: false }),
      // uid '4' removed
      makeRawEntry({ book: 'BookA', uid: '5', title: 'WillReEnable', enabled: true }),
      makeRawEntry({ book: 'BookA', uid: '6', title: 'StillDisabled', enabled: false }),
      makeRawEntry({ book: 'BookA', uid: '7', title: 'BrandNew', enabled: true }),
      makeRawEntry({ book: 'BookA', uid: '8', title: 'BrandNewDisabled', enabled: false }),
    ];

    const diff = diffWorldbookBaseline(baseline, currentEntries, { currentBooks: ['BookA'] });
    expect(diff.hasBaseline).toBe(true);
    expect(diff.baselineActiveCount).toBe(4);
    expect(diff.currentActiveCount).toBe(4);
    expect(diff.unchanged.map((i) => i.uid)).toEqual(['1']);
    expect(diff.modified.map((i) => i.uid)).toEqual(['2']);
    expect(diff.disabledOrRemoved.map((i) => i.uid)).toEqual(['3', '4']);
    expect(diff.addedOrEnabled.map((i) => i.uid)).toEqual(['5', '7']);
    expect(diff.stillDisabledCount).toBe(1);
    expect(diff.changeCount).toBe(5);
    expect(diff.staleUnitHashes).toEqual([hMod, hDisabled, hRemoved]);

    // When currentActiveUnitHashes is provided, staleUnitHashes computes baseline.unitHashes \ currentActiveUnitHashes
    const diffWithActiveHashes = diffWorldbookBaseline(baseline, currentEntries, {
      currentBooks: ['BookA'],
      currentActiveUnitHashes: [hUnchanged],
    });
    expect(diffWithActiveHashes.staleUnitHashes).toEqual([hMod, hDisabled, hRemoved]);
  });

  it('treats disabled entries as active when baseline.includeDisabled is true', () => {
    const h1 = makeHash('inc-1');
    const h2 = makeHash('inc-2');
    const baseline = buildWorldbookBaseline({
      books: ['BookA'],
      includeDisabled: true,
      extractInitVar: false,
      capturedAt: 1000,
      entries: [
        makeRawEntry({ book: 'BookA', uid: '1', content: 'same', enabled: true, unitHashes: [h1] }),
        makeRawEntry({ book: 'BookA', uid: '2', content: 'old', enabled: false, unitHashes: [h2] }),
      ],
    });

    const diff = diffWorldbookBaseline(
      baseline,
      [
        makeRawEntry({ book: 'BookA', uid: '1', content: 'same', enabled: false }),
        makeRawEntry({ book: 'BookA', uid: '2', content: 'new', enabled: false }),
        makeRawEntry({ book: 'BookA', uid: '3', content: 'added-disabled', enabled: false }),
      ],
      { currentBooks: ['BookA'] },
    );
    expect(diff.baselineActiveCount).toBe(2);
    expect(diff.currentActiveCount).toBe(3);
    expect(diff.unchanged.map((i) => i.uid)).toEqual(['1']);
    expect(diff.modified.map((i) => i.uid)).toEqual(['2']);
    expect(diff.addedOrEnabled.map((i) => i.uid)).toEqual(['3']);
    expect(diff.disabledOrRemoved).toHaveLength(0);
    expect(diff.staleUnitHashes).toEqual([h2]);
  });

  it('skips unreadableBooks without misclassifying as removed, and reports genuinely missingBooks', () => {
    const hA = makeHash('bookA-1');
    const hB = makeHash('bookB-1');
    const hC = makeHash('bookC-1');

    const baseline = buildWorldbookBaseline({
      books: ['BookA', 'BookB', 'BookC'],
      includeDisabled: false,
      extractInitVar: false,
      capturedAt: 1000,
      entries: [
        makeRawEntry({ book: 'BookA', uid: '1', enabled: true, unitHashes: [hA] }),
        makeRawEntry({ book: 'BookB', uid: '1', enabled: true, unitHashes: [hB] }),
        makeRawEntry({ book: 'BookC', uid: '1', enabled: true, unitHashes: [hC] }),
      ],
    });

    const diff = diffWorldbookBaseline(
      baseline,
      [makeRawEntry({ book: 'BookA', uid: '1', enabled: true, unitHashes: [hA] })],
      {
        currentBooks: ['BookA'],
        unreadableBooks: ['BookB'],
        currentActiveUnitHashes: [hA],
      },
    );

    expect(diff.unreadableBooks).toEqual(['BookB']);
    expect(diff.missingBooks).toEqual(['BookC']);
    expect(diff.unchanged.map((i) => i.book)).toEqual(['BookA']);
    // BookB must NOT appear in disabledOrRemoved, while missing BookC's active entry does
    expect(diff.disabledOrRemoved.map((i) => i.book)).toEqual(['BookC']);
    // BookB's hash must NOT be flagged stale because BookB was unreadable
    expect(diff.staleUnitHashes).toEqual([hC]);
  });

  it('Swap Guard: false for pure additions, pure edits, and small baselines; true for World A -> World B swap', () => {
    // 1. Pure additions (20 base active + 20 newly added, 0 disabled) -> false
    const base20 = Array.from({ length: 20 }, (_, i) =>
      makeRawEntry({ book: 'BookA', uid: `a_${i}`, enabled: true }),
    );
    const baseline20 = buildWorldbookBaseline({
      books: ['BookA'],
      includeDisabled: false,
      extractInitVar: false,
      capturedAt: 1000,
      entries: base20,
    });

    const pureAdditions = [
      ...base20,
      ...Array.from({ length: 20 }, (_, i) =>
        makeRawEntry({ book: 'BookA', uid: `new_${i}`, enabled: true }),
      ),
    ];
    const diffAdd = diffWorldbookBaseline(baseline20, pureAdditions, { currentBooks: ['BookA'] });
    expect(diffAdd.addedOrEnabled).toHaveLength(20);
    expect(diffAdd.disabledOrRemoved).toHaveLength(0);
    expect(diffAdd.suspectedWorldSwap).toBe(false);

    // 2. Pure edits (15 modified, 0 disabled) -> false
    const pureEdits = base20.map((e, idx) =>
      idx < 15 ? { ...e, content: `${e.content} (revised)` } : e,
    );
    const diffEdit = diffWorldbookBaseline(baseline20, pureEdits, { currentBooks: ['BookA'] });
    expect(diffEdit.modified).toHaveLength(15);
    expect(diffEdit.disabledOrRemoved).toHaveLength(0);
    expect(diffEdit.suspectedWorldSwap).toBe(false);

    // 3. Small baseline (< 6 active: 5 active all swapped out) -> false
    const smallBase = Array.from({ length: 5 }, (_, i) =>
      makeRawEntry({ book: 'SmallBook', uid: `s_${i}`, enabled: true }),
    );
    const baselineSmall = buildWorldbookBaseline({
      books: ['SmallBook'],
      includeDisabled: false,
      extractInitVar: false,
      capturedAt: 1000,
      entries: smallBase,
    });
    const smallSwapped = [
      ...smallBase.map((e) => ({ ...e, enabled: false })),
      ...Array.from({ length: 5 }, (_, i) =>
        makeRawEntry({ book: 'SmallBook', uid: `t_${i}`, enabled: true }),
      ),
    ];
    const diffSmall = diffWorldbookBaseline(baselineSmall, smallSwapped, { currentBooks: ['SmallBook'] });
    expect(diffSmall.baselineActiveCount).toBe(5);
    expect(diffSmall.suspectedWorldSwap).toBe(false);

    // 4. World A (20 on) -> World B (20 off, 20 on) -> true!
    const worldAandBBase = [
      ...Array.from({ length: 20 }, (_, i) =>
        makeRawEntry({ book: 'MultiBook', uid: `wa_${i}`, title: `【世界A】条目${i}`, enabled: true }),
      ),
      ...Array.from({ length: 20 }, (_, i) =>
        makeRawEntry({ book: 'MultiBook', uid: `wb_${i}`, title: `【世界B】条目${i}`, enabled: false }),
      ),
    ];
    const baselineWorldA = buildWorldbookBaseline({
      books: ['MultiBook'],
      includeDisabled: false,
      extractInitVar: false,
      capturedAt: 1000,
      entries: worldAandBBase,
    });
    const switchedToWorldB = worldAandBBase.map((e) => ({
      ...e,
      enabled: String(e.uid).startsWith('wb_'),
    }));
    const diffSwap = diffWorldbookBaseline(baselineWorldA, switchedToWorldB, { currentBooks: ['MultiBook'] });
    expect(diffSwap.baselineActiveCount).toBe(20);
    expect(diffSwap.disabledOrRemoved).toHaveLength(20);
    expect(diffSwap.addedOrEnabled).toHaveLength(20);
    expect(diffSwap.changeRatio).toBe(2);
    expect(diffSwap.replacedRatio).toBe(1);
    expect(diffSwap.suspectedWorldSwap).toBe(true);
  });
});

describe('M19 world-baseline: computeBaselineRestorePlan (strict anti-resurrection)', () => {
  it('restores active->OFF, turns off foreign disabled->ON, never resurrects disabled->OFF, skips unrecorded UIDs, and separates uneditable books', () => {
    const baseline = buildWorldbookBaseline({
      books: ['EditableBook', 'EmbeddedBook', 'DeletedBook'],
      includeDisabled: false,
      extractInitVar: false,
      capturedAt: 1000,
      entries: [
        makeRawEntry({ book: 'EditableBook', uid: '1', title: 'BaseOn_NowOff', enabled: true }),
        makeRawEntry({ book: 'EditableBook', uid: '2', title: 'BaseOff_NowOn', enabled: false }),
        makeRawEntry({ book: 'EditableBook', uid: '3', title: 'BaseOff_StillOff_1', enabled: false }),
        makeRawEntry({ book: 'EditableBook', uid: '4', title: 'BaseOff_StillOff_2', enabled: false }),
        makeRawEntry({ book: 'EditableBook', uid: '5', title: 'BaseOn_StillOn', enabled: true }),
        makeRawEntry({ book: 'EmbeddedBook', uid: '10', title: 'Embedded_BaseOn_NowOff', enabled: true }),
        makeRawEntry({ book: 'EmbeddedBook', uid: '11', title: 'Embedded_BaseOff_NowOn', enabled: false }),
        makeRawEntry({ book: 'DeletedBook', uid: '20', title: 'MissingBookEntry', enabled: true }),
      ],
    });

    const currentEntries: WorldbookRawEntryInput[] = [
      makeRawEntry({ book: 'EditableBook', uid: '1', enabled: false }), // should restore ON (disable=false)
      makeRawEntry({ book: 'EditableBook', uid: '2', enabled: true }),  // should turn OFF (disable=true)
      makeRawEntry({ book: 'EditableBook', uid: '3', enabled: false }), // MUST stay untouched (keptDisabled)
      makeRawEntry({ book: 'EditableBook', uid: '4', enabled: false }), // MUST stay untouched (keptDisabled)
      makeRawEntry({ book: 'EditableBook', uid: '5', enabled: true }),  // already ON
      makeRawEntry({ book: 'EditableBook', uid: '99', enabled: true }), // unrecorded UID -> MUST skip
      makeRawEntry({ book: 'EditableBook', uid: '100', enabled: false }), // unrecorded UID -> MUST skip
      makeRawEntry({ book: 'EmbeddedBook', uid: '10', enabled: false }),
      makeRawEntry({ book: 'EmbeddedBook', uid: '11', enabled: true }),
      makeRawEntry({ book: 'UnrelatedBook', uid: '500', enabled: true }), // outside baseline.books -> ignored
    ];

    const plan = computeBaselineRestorePlan(baseline, currentEntries, new Set(['EditableBook']), {
      currentBooks: ['EditableBook', 'EmbeddedBook', 'UnrelatedBook'],
    });

    expect(plan.hasChanges).toBe(true);
    expect(plan.totalEnable).toBe(1);
    expect(plan.totalDisable).toBe(1);
    expect(plan.totalKeptDisabled).toBe(2);
    expect(plan.totalSkippedUnrecorded).toBe(2);
    expect(plan.missingBooks).toEqual(['DeletedBook']);
    expect(plan.uneditableBooks).toEqual([{ book: 'EmbeddedBook', changeCount: 2 }]);

    expect(plan.editableBooks).toHaveLength(1);
    const bookPlan = plan.editableBooks[0];
    expect(bookPlan.book).toBe('EditableBook');
    expect(bookPlan.changes.get('1')).toBe(false); // restore ON
    expect(bookPlan.changes.get('2')).toBe(true);  // turn foreign OFF
    expect(bookPlan.changes.has('3')).toBe(false); // anti-resurrection!
    expect(bookPlan.changes.has('4')).toBe(false); // anti-resurrection!
    expect(bookPlan.changes.has('5')).toBe(false); // already ON
    expect(bookPlan.changes.has('99')).toBe(false); // unrecorded!
    expect(bookPlan.changes.has('100')).toBe(false); // unrecorded!
    expect(bookPlan.enableCount).toBe(1);
    expect(bookPlan.disableCount).toBe(1);
    expect(bookPlan.keptDisabledCount).toBe(2);
    expect(bookPlan.skippedUnrecordedCount).toBe(2);
  });

  it('reports hasChanges=false when only uneditable books differ or all editable entries are already aligned', () => {
    const baseline = buildWorldbookBaseline({
      books: ['EditableBook', 'EmbeddedBook'],
      includeDisabled: false,
      extractInitVar: false,
      capturedAt: 1000,
      entries: [
        makeRawEntry({ book: 'EditableBook', uid: '1', enabled: false }),
        makeRawEntry({ book: 'EmbeddedBook', uid: '2', enabled: true }),
      ],
    });

    const plan = computeBaselineRestorePlan(
      baseline,
      [
        makeRawEntry({ book: 'EditableBook', uid: '1', enabled: false }),
        makeRawEntry({ book: 'EditableBook', uid: 'unrec', enabled: true }),
        makeRawEntry({ book: 'EmbeddedBook', uid: '2', enabled: false }),
      ],
      new Set(['EditableBook']),
      { currentBooks: ['EditableBook', 'EmbeddedBook'] },
    );

    expect(plan.hasChanges).toBe(false);
    expect(plan.editableBooks).toEqual([]);
    expect(plan.totalEnable).toBe(0);
    expect(plan.totalDisable).toBe(0);
    expect(plan.totalKeptDisabled).toBe(1);
    expect(plan.totalSkippedUnrecorded).toBe(1);
    expect(plan.uneditableBooks).toEqual([{ book: 'EmbeddedBook', changeCount: 1 }]);
  });
});

describe('M19 world-baseline: detectMultiWorldCardHint (zero hardcoding)', () => {
  it('returns false for single-world cards, small cards, balanced groups, and non-group titles', () => {
    // Single-world mostly enabled
    const singleWorld = Array.from({ length: 16 }, (_, i) => ({
      title: `【角色】NPC ${i}`,
      enabled: i < 14,
    }));
    expect(detectMultiWorldCardHint({ profileCount: 1, entries: singleWorld })).toMatchObject({
      likelyMultiWorld: false,
      reason: 'none',
    });

    // Single group with 50% disabled -> only 1 group, NOT multi-world
    const singleGroupHalfOff = Array.from({ length: 16 }, (_, i) => ({
      title: `【人物】角色 ${i}`,
      enabled: i < 8,
    }));
    expect(detectMultiWorldCardHint({ profileCount: 1, entries: singleGroupHalfOff })).toMatchObject({
      likelyMultiWorld: false,
      reason: 'none',
      groupCount: 1,
    });

    // Two groups, each 50/50 -> neither majority-enabled (>=60%) nor majority-disabled (>=60%)
    const balancedTwoGroups = [
      ...Array.from({ length: 8 }, (_, i) => ({ title: `【组A】条目 ${i}`, enabled: i < 4 })),
      ...Array.from({ length: 8 }, (_, i) => ({ title: `【组B】条目 ${i}`, enabled: i < 4 })),
    ];
    expect(detectMultiWorldCardHint({ profileCount: 1, entries: balancedTwoGroups })).toMatchObject({
      likelyMultiWorld: false,
      reason: 'none',
      groupCount: 2,
    });

    // Small card (< 12 entries)
    const smallSkewed = [
      ...Array.from({ length: 4 }, (_, i) => ({ title: `【现代】角色 ${i}`, enabled: true })),
      ...Array.from({ length: 6 }, (_, i) => ({ title: `【异界】角色 ${i}`, enabled: false })),
    ];
    expect(detectMultiWorldCardHint({ profileCount: 1, entries: smallSkewed })).toMatchObject({
      likelyMultiWorld: false,
      reason: 'none',
    });

    // Non-group titles (Sci-Fi, 08:30, chapter headers) and __other__ leftovers must not trigger
    const nonGroupEntries = [
      ...Array.from({ length: 6 }, (_, i) => ({ title: `Sci-Fi Note ${i}`, enabled: true })),
      ...Array.from({ length: 6 }, (_, i) => ({ title: `08:30 Schedule ${i}`, enabled: false })),
      ...Array.from({ length: 4 }, (_, i) => ({ title: `第${i + 1}章：剧情`, enabled: false })),
    ];
    expect(detectMultiWorldCardHint({ profileCount: 1, entries: nonGroupEntries })).toMatchObject({
      likelyMultiWorld: false,
      reason: 'none',
      groupCount: 0,
    });
  });

  it('returns true with reason=profiles when profileCount >= 2', () => {
    const res = detectMultiWorldCardHint({
      profileCount: 2,
      entries: [{ title: 'Single Entry', enabled: true }],
    });
    expect(res).toEqual({
      likelyMultiWorld: true,
      reason: 'profiles',
      profileCount: 2,
      totalEntries: 1,
      disabledCount: 0,
      enabledCount: 1,
      groupCount: 0,
    });
  });

  it('returns true with reason=skewed_groups for explicit groupKey and ZH/JA/EN fallback groupings', () => {
    // Explicit groupKey (with __other__ leftovers ignored)
    const explicitEntries = [
      ...Array.from({ length: 5 }, (_, i) => ({ title: `Item A${i}`, enabled: true, groupKey: 'realm-a' })),
      ...Array.from({ length: 7 }, (_, i) => ({ title: `Item B${i}`, enabled: false, groupKey: 'realm-b' })),
      { title: 'Loose Note 1', enabled: false, groupKey: '__other__' },
      { title: 'Loose Note 2', enabled: false, groupKey: '__other__' },
    ];
    expect(detectMultiWorldCardHint({ profileCount: 1, entries: explicitEntries })).toMatchObject({
      likelyMultiWorld: true,
      reason: 'skewed_groups',
      groupCount: 2,
      enabledCount: 5,
      disabledCount: 9,
    });

    // ZH leading brackets fallback
    const zhBracketEntries = [
      ...Array.from({ length: 6 }, (_, i) => ({ title: `【现代线】地点${i}`, enabled: true })),
      ...Array.from({ length: 6 }, (_, i) => ({ title: `【古风线】地点${i}`, enabled: false })),
    ];
    expect(detectMultiWorldCardHint({ profileCount: 0, entries: zhBracketEntries })).toMatchObject({
      likelyMultiWorld: true,
      reason: 'skewed_groups',
      groupCount: 2,
    });

    // EN separator fallback
    const enSepEntries = [
      ...Array.from({ length: 4 }, (_, i) => ({ title: `Arcadia / NPC ${i}`, enabled: true })),
      ...Array.from({ length: 8 }, (_, i) => ({ title: `Nether / NPC ${i}`, enabled: false })),
    ];
    expect(detectMultiWorldCardHint({ profileCount: 1, entries: enSepEntries })).toMatchObject({
      likelyMultiWorld: true,
      reason: 'skewed_groups',
      groupCount: 2,
    });

    // Trailing brackets fallback
    const trailEntries = [
      ...Array.from({ length: 5 }, (_, i) => ({ title: `Hero ${i} (Route A)`, enabled: true })),
      ...Array.from({ length: 7 }, (_, i) => ({ title: `Villain ${i} (Route B)`, enabled: false })),
    ];
    expect(detectMultiWorldCardHint({ profileCount: 1, entries: trailEntries })).toMatchObject({
      likelyMultiWorld: true,
      reason: 'skewed_groups',
      groupCount: 2,
    });
  });

  it('keeps CampaignData M19 fields optional and type-compatible', () => {
    const baseline: WorldbookBaseline = buildWorldbookBaseline({
      profileId: 'route-b',
      books: ['BookA'],
      includeDisabled: false,
      extractInitVar: false,
      capturedAt: 1000,
      entries: [],
    });
    const partialOldSave: Partial<CampaignData> = {};
    const partialNewSave: Partial<CampaignData> = {
      worldProfileId: 'route-b',
      worldBaseline: baseline,
    };
    expect(partialOldSave.worldProfileId).toBeUndefined();
    expect(partialNewSave.worldProfileId).toBe('route-b');
    expect(partialNewSave.worldBaseline?.version).toBe(1);
  });
});
