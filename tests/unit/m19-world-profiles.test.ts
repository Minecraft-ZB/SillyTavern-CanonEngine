import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256 } from '../../src/core';
import {
  DEFAULT_WORLD_PROFILE_ID,
  MAX_WORLD_PROFILES_PER_CARD,
  MAX_WORLD_PROFILE_NAME_LEN,
  MAX_WORLD_PROFILE_NOTE_LEN,
  MAX_WORLD_PROFILE_REGISTRY_BYTES,
  WORLD_PROFILE_ID_RE,
  createProfileInRegistry,
  deriveProfileCardKey,
  formatProfileLabel,
  generateWorldProfileId,
  getCardProfileRegistry,
  hasSensitiveCredentialText,
  isValidWorldProfileId,
  listCardProfiles,
  mergeWorldProfileRegistries,
  normalizeWorldProfileId,
  registerMissingProfileInRegistry,
  removeProfileFromRegistry,
  renameProfileInRegistry,
  resolveActiveProfileId,
  sanitizeWorldProfileRegistry,
  saveCardProfileRegistry,
  serializeRegistryForFocusSync,
  setLastSelectedProfile,
  validateWorldProfileInput,
  type CardWorldProfileRegistry,
} from '../../src/hosts/sillytavern/world-profiles';

const BASE_CARD_A = sha256('card/example-alpha.png');
const BASE_CARD_B = sha256('card/example-beta.png');
const UTF8 = new TextEncoder();

// Synthetic credential strings built by concatenation so static secret scanners never flag test fixtures.
const SYNTH_SK = 'sk' + '-' + 'test1234567890abcdef12';
const SYNTH_XAI = 'xai' + '-' + 'test1234567890abcdef12';
const SYNTH_GSK = 'gsk' + '_' + 'test1234567890abcdef12';
const SYNTH_GHP = 'ghp' + '_' + 'test1234567890abcdef12';
const SYNTH_XOXB = 'xoxb' + '-' + '123456-abcdef';
const SYNTH_BEARER = 'Bearer' + ' ' + 'opaqueToken123456';
const SYNTH_JSON_SECRET = '"' + 'api_' + 'key"' + ': "val"';
const SYNTH_AIZA = 'AI' + 'zaSyTest1234567890abcdefghij';
const SYNTH_AKIA = 'AK' + 'IAIOSFODNN7EXAMPLE';
const SYNTH_JWT =
  'ey' + 'JhbGciOiJIUzI1NiJ9.' + 'eyJzdWIiOiIxMjM0NTY3ODkwIn0.' + 'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV';

afterEach(() => {
  delete (globalThis as Record<string, unknown>).SillyTavern;
});

describe('M19 world profile key derivation & normalization', () => {
  it('preserves default key parity verbatim and isolates custom profiles via sha256', () => {
    expect(DEFAULT_WORLD_PROFILE_ID).toBe('default');
    expect(deriveProfileCardKey('', 'wp_123456789abc')).toBe('');
    expect(deriveProfileCardKey(BASE_CARD_A, undefined)).toBe(BASE_CARD_A);
    expect(deriveProfileCardKey(BASE_CARD_A, null)).toBe(BASE_CARD_A);
    expect(deriveProfileCardKey(BASE_CARD_A, '')).toBe(BASE_CARD_A);
    expect(deriveProfileCardKey(BASE_CARD_A, 'default')).toBe(BASE_CARD_A);
    expect(deriveProfileCardKey(BASE_CARD_A, ' DEFAULT ')).toBe(BASE_CARD_A);

    const k1 = deriveProfileCardKey(BASE_CARD_A, 'wp_abc123def456');
    const k1Upper = deriveProfileCardKey(BASE_CARD_A, '  WP_ABC123DEF456  ');
    const k2 = deriveProfileCardKey(BASE_CARD_A, 'wp_999888777666');
    const kOtherCard = deriveProfileCardKey(BASE_CARD_B, 'wp_abc123def456');

    expect(k1).toMatch(/^[a-f0-9]{64}$/);
    expect(k1).toBe(sha256(`${BASE_CARD_A}/profile/wp_abc123def456`));
    expect(k1Upper).toBe(k1);
    expect(k1).not.toBe(BASE_CARD_A);
    expect(k2).not.toBe(k1);
    expect(kOtherCard).not.toBe(k1);
  });

  it('normalizes and validates world profile IDs strictly', () => {
    expect(normalizeWorldProfileId(undefined)).toBe('default');
    expect(normalizeWorldProfileId(null)).toBe('default');
    expect(normalizeWorldProfileId(42)).toBe('default');
    expect(normalizeWorldProfileId('')).toBe('default');
    expect(normalizeWorldProfileId('   ')).toBe('default');
    expect(normalizeWorldProfileId('DEFAULT')).toBe('default');
    expect(normalizeWorldProfileId('  WP_01-ab  ')).toBe('wp_01-ab');
    expect(normalizeWorldProfileId('_leading_underscore')).toBe('default');
    expect(normalizeWorldProfileId('../traversal')).toBe('default');
    expect(normalizeWorldProfileId('a'.repeat(49))).toBe('default');

    expect(isValidWorldProfileId('default')).toBe(true);
    expect(isValidWorldProfileId('wp_0123456789ab')).toBe(true);
    expect(isValidWorldProfileId('a'.repeat(48))).toBe(true);
    expect(isValidWorldProfileId('a'.repeat(49))).toBe(false);
    expect(isValidWorldProfileId('WP_UPPER')).toBe(false);
    expect(isValidWorldProfileId('')).toBe(false);
    expect(isValidWorldProfileId(null)).toBe(false);
  });

  it('generates deterministic unique wp_<12hex> IDs via sha256', () => {
    const id0 = generateWorldProfileId(BASE_CARD_A, '现代篇', [], 1700000000000);
    const id0Repeat = generateWorldProfileId(BASE_CARD_A, '现代篇', [], 1700000000000);
    expect(id0).toMatch(/^wp_[a-f0-9]{12}$/);
    expect(WORLD_PROFILE_ID_RE.test(id0)).toBe(true);
    expect(id0Repeat).toBe(id0);

    const id1 = generateWorldProfileId(BASE_CARD_A, '现代篇', [id0], 1700000000000);
    expect(id1).toMatch(/^wp_[a-f0-9]{12}$/);
    expect(id1).not.toBe(id0);
    expect(id1).toBe(`wp_${sha256(`${BASE_CARD_A}|现代篇|1700000000000|1`).slice(0, 12)}`);
  });
});

describe('M19 active profile resolution & cross-device missing profile recovery', () => {
  it('enforces bound chat precedence and never falls back to lastSelectedId on bound chats', () => {
    const reg: CardWorldProfileRegistry = {
      version: 1,
      lastSelectedId: 'wp_modern000001',
      profiles: [
        { id: 'wp_modern000001', name: '现代篇', createdAt: 100, updatedAt: 100 },
        { id: 'wp_sci000000002', name: '星际篇', createdAt: 110, updatedAt: 110 },
      ],
    };
    const registries = { [BASE_CARD_A]: reg };

    // Legacy bound chat (worldProfileId omitted) MUST stay on 'default', never lastSelectedId.
    expect(
      resolveActiveProfileId({
        baseCardKey: BASE_CARD_A,
        boundCampaign: { storageVersion: 1 },
        registries,
      }),
    ).toBe('default');

    // Bound chat with explicit worldProfileId strictly honors its own profile.
    expect(
      resolveActiveProfileId({
        baseCardKey: BASE_CARD_A,
        boundCampaign: { storageVersion: 1, worldProfileId: 'wp_sci000000002' },
        registries,
      }),
    ).toBe('wp_sci000000002');

    // Unbound chat respects lastSelectedId when present in registry.
    expect(
      resolveActiveProfileId({
        baseCardKey: BASE_CARD_A,
        boundCampaign: null,
        registries,
      }),
    ).toBe('wp_modern000001');

    // Deleted / dangling lastSelectedId falls back to 'default'.
    expect(
      resolveActiveProfileId({
        baseCardKey: BASE_CARD_A,
        boundCampaign: null,
        registries: {
          [BASE_CARD_A]: {
            version: 1,
            lastSelectedId: 'wp_deleted00001',
            profiles: [{ id: 'wp_modern000001', name: '现代篇', createdAt: 100, updatedAt: 100 }],
          },
        },
      }),
    ).toBe('default');

    // Explicit profile override wins when non-empty and valid, falls through when invalid/empty.
    expect(
      resolveActiveProfileId({
        baseCardKey: BASE_CARD_A,
        boundCampaign: { storageVersion: 1, worldProfileId: 'wp_sci000000002' },
        registries,
        explicitProfileId: 'default',
      }),
    ).toBe('default');
    expect(
      resolveActiveProfileId({
        baseCardKey: BASE_CARD_A,
        boundCampaign: { storageVersion: 1, worldProfileId: 'wp_sci000000002' },
        registries,
        explicitProfileId: 'invalid/id!',
      }),
    ).toBe('wp_sci000000002');
  });

  it('preserves unknown bound profile IDs deterministically and recovers them via registerMissingProfileInRegistry', () => {
    const unknownId = 'wp_otherdev9988';
    const emptyRegistries: Record<string, CardWorldProfileRegistry> = {};

    const resolved = resolveActiveProfileId({
      baseCardKey: BASE_CARD_A,
      boundCampaign: { storageVersion: 1, worldProfileId: unknownId },
      registries: emptyRegistries,
    });
    expect(resolved).toBe(unknownId);

    const keyBefore = deriveProfileCardKey(BASE_CARD_A, resolved);
    const missingLabel = formatProfileLabel(BASE_CARD_A, unknownId, emptyRegistries);
    expect(missingLabel).toEqual({
      name: `世界观档案 (${unknownId.slice(0, 8)})`,
      missingFromRegistry: true,
      isDefault: false,
    });

    const adopted = registerMissingProfileInRegistry({ version: 1, profiles: [] }, unknownId, '异界档案', 500);
    expect(adopted.ok).toBe(true);
    if (!adopted.ok) return;

    expect(adopted.profile.id).toBe(unknownId);
    expect(deriveProfileCardKey(BASE_CARD_A, adopted.profile.id)).toBe(keyBefore);

    const recoveredLabel = formatProfileLabel(BASE_CARD_A, unknownId, { [BASE_CARD_A]: adopted.registry });
    expect(recoveredLabel).toEqual({
      name: '异界档案',
      missingFromRegistry: false,
      isDefault: false,
    });

    const list = listCardProfiles(BASE_CARD_A, { [BASE_CARD_A]: adopted.registry });
    expect(list[0]).toEqual({ id: 'default', name: '默认世界观', isDefault: true });
    expect(list[1]).toMatchObject({ id: unknownId, name: '异界档案', isDefault: false, updatedAt: 500 });
  });
});

describe('M19 profile CRUD & validation rules', () => {
  it('enforces name/note constraints, reserved names, duplicate detection, and credential rejection', () => {
    const baseReg: CardWorldProfileRegistry = { version: 1, profiles: [] };
    const created = createProfileInRegistry(baseReg, BASE_CARD_A, {
      name: '都市奇幻',
      note: '主线分支 A',
      now: 1000,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // Reserved names blocked (case-insensitive)
    for (const reserved of ['default', 'Default', 'DEFAULT', '默认', '默认世界观']) {
      const res = createProfileInRegistry(created.registry, BASE_CARD_A, { name: reserved, now: 1001 });
      expect(res.ok).toBe(false);
    }

    // Duplicate names blocked (case-insensitive)
    const createdEn = createProfileInRegistry(created.registry, BASE_CARD_A, { name: 'Alpha World', now: 1002 });
    expect(createdEn.ok).toBe(true);
    if (!createdEn.ok) return;
    expect(createProfileInRegistry(createdEn.registry, BASE_CARD_A, { name: 'alpha world', now: 1003 }).ok).toBe(false);
    expect(createProfileInRegistry(createdEn.registry, BASE_CARD_A, { name: ' 都市奇幻 ', now: 1003 }).ok).toBe(false);

    // Control chars, empty name, over-length name/note rejected
    expect(validateWorldProfileInput('', undefined, []).ok).toBe(false);
    expect(validateWorldProfileInput('Bad\nName', undefined, []).ok).toBe(false);
    expect(validateWorldProfileInput('a'.repeat(MAX_WORLD_PROFILE_NAME_LEN + 1), undefined, []).ok).toBe(false);
    expect(validateWorldProfileInput('Valid', 'n'.repeat(MAX_WORLD_PROFILE_NOTE_LEN + 1), []).ok).toBe(false);
    expect(validateWorldProfileInput('Valid', 'line1\nline2', []).ok).toBe(false);

    // Credential patterns rejected in name or note
    for (const secret of [
      SYNTH_SK,
      SYNTH_XAI,
      SYNTH_GSK,
      SYNTH_GHP,
      SYNTH_XOXB,
      SYNTH_BEARER,
      SYNTH_JSON_SECRET,
      SYNTH_AIZA,
      SYNTH_AKIA,
      SYNTH_JWT,
    ]) {
      expect(hasSensitiveCredentialText(secret)).toBe(true);
      expect(validateWorldProfileInput(`Name ${secret}`, undefined, []).ok).toBe(false);
      expect(validateWorldProfileInput('Clean Name', `Note ${secret}`, []).ok).toBe(false);
    }
    expect(hasSensitiveCredentialText('普通中文世界观档案 2026 - v2')).toBe(false);
  });

  it('renames while preserving immutable id, createdAt, and effective card key', () => {
    const created = createProfileInRegistry(
      { version: 1, profiles: [] },
      BASE_CARD_A,
      { name: '旧名称', note: '初始备注', now: 2000 },
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const keyBefore = deriveProfileCardKey(BASE_CARD_A, created.profile.id);
    const renamed = renameProfileInRegistry(created.registry, created.profile.id, {
      name: '新名称',
      now: 3500,
    });
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;

    expect(renamed.profile.id).toBe(created.profile.id);
    expect(renamed.profile.createdAt).toBe(2000);
    expect(renamed.profile.updatedAt).toBe(3500);
    expect(renamed.profile.name).toBe('新名称');
    expect(renamed.profile.note).toBe('初始备注');
    expect(deriveProfileCardKey(BASE_CARD_A, renamed.profile.id)).toBe(keyBefore);

    // Self-rename (changing case/note only) ignores own ID for duplicate check
    const selfRename = renameProfileInRegistry(renamed.registry, created.profile.id, {
      name: '新名称',
      note: '',
      now: 4000,
    });
    expect(selfRename.ok).toBe(true);
    if (!selfRename.ok) return;
    expect(selfRename.profile.note).toBeUndefined();

    // Default profile cannot be renamed
    expect(renameProfileInRegistry(renamed.registry, 'default', { name: '非法' }).ok).toBe(false);
  });

  it('blocks deleting default, bound chat profile, or active-job profile, and clears deleted lastSelectedId', () => {
    const r1 = createProfileInRegistry({ version: 1, profiles: [] }, BASE_CARD_A, { name: '档案一', now: 100 });
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    const r2 = createProfileInRegistry(r1.registry, BASE_CARD_A, { name: '档案二', now: 200 });
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;

    const withSelected: CardWorldProfileRegistry = { ...r2.registry, lastSelectedId: r1.profile.id };

    expect(removeProfileFromRegistry(withSelected, 'default').ok).toBe(false);
    expect(removeProfileFromRegistry(withSelected, r1.profile.id, { boundProfileId: r1.profile.id }).ok).toBe(false);
    expect(removeProfileFromRegistry(withSelected, r1.profile.id, { hasActiveJob: true }).ok).toBe(false);

    const removed = removeProfileFromRegistry(withSelected, r1.profile.id, {
      boundProfileId: r2.profile.id,
      hasActiveJob: false,
    });
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;

    expect(removed.registry.profiles.map((p) => p.id)).toEqual([r2.profile.id]);
    expect(removed.registry.lastSelectedId).toBeUndefined();
  });
});

describe('M19 sanitization, union merge, focus sync serialization, and byte cap', () => {
  it('union-merges local and remote profiles by immutable id without dropping either side', () => {
    const localRaw = {
      version: 1,
      lastSelectedId: 'wp_local000001',
      unknownTopField: 'should-be-stripped',
      profiles: [
        { id: 'wp_local000001', name: '本机新建未推送', createdAt: 500, updatedAt: 500, extra: true },
        { id: 'wp_shared00001', name: '本地旧版', note: 'local', createdAt: 100, updatedAt: 200 },
        { id: 'wp_tie00000001', name: '本地平局优先', createdAt: 150, updatedAt: 400 },
        { id: 'wp_badlocal001', name: `泄漏 ${SYNTH_SK}`, createdAt: 100, updatedAt: 999 },
      ],
    };
    const remoteRaw = {
      version: 1,
      lastSelectedId: 'wp_remote00001',
      profiles: [
        { id: 'wp_remote00001', name: '远端已有', createdAt: 300, updatedAt: 300 },
        { id: 'wp_shared00001', name: '远端新版', note: 'remote', createdAt: 180, updatedAt: 350 },
        { id: 'wp_tie00000001', name: '远端同时间戳', createdAt: 120, updatedAt: 400 },
        { id: 'wp_badremote01', name: '远端凭据', note: SYNTH_GHP, createdAt: 100, updatedAt: 999 },
        { id: 'default', name: '伪造默认', createdAt: 1, updatedAt: 1 },
      ],
    };

    const merged = mergeWorldProfileRegistries(localRaw, remoteRaw);
    expect(merged.version).toBe(1);
    expect(Object.keys(merged).sort()).toEqual(['lastSelectedId', 'profiles', 'version']);
    expect(merged.lastSelectedId).toBe('wp_local000001');

    const byId = new Map(merged.profiles.map((p) => [p.id, p]));
    expect([...byId.keys()].sort()).toEqual([
      'wp_local000001',
      'wp_remote00001',
      'wp_shared00001',
      'wp_tie00000001',
    ]);
    expect(byId.get('wp_local000001')).toEqual({
      id: 'wp_local000001',
      name: '本机新建未推送',
      createdAt: 500,
      updatedAt: 500,
    });
    expect(byId.get('wp_shared00001')).toEqual({
      id: 'wp_shared00001',
      name: '远端新版',
      note: 'remote',
      createdAt: 100,
      updatedAt: 350,
    });
    expect(byId.get('wp_tie00000001')).toEqual({
      id: 'wp_tie00000001',
      name: '本地平局优先',
      createdAt: 120,
      updatedAt: 400,
    });

    // Falls back to remote lastSelectedId when local has none
    const fallbackMerge = mergeWorldProfileRegistries({ version: 1, profiles: [] }, remoteRaw);
    expect(fallbackMerge.lastSelectedId).toBe('wp_remote00001');

    // Preserves explicit local 'default' selection over remote custom selection
    const keepDefaultMerge = mergeWorldProfileRegistries(
      { version: 1, lastSelectedId: 'default', profiles: [] },
      remoteRaw,
    );
    expect(keepDefaultMerge.lastSelectedId).toBe('default');
  });

  it('caps profile count to 32 and enforces the 16 KiB UTF-8 byte cap while keeping sync output safe', () => {
    const oversized = {
      version: 1,
      lastSelectedId: 'wp_item00000031',
      profiles: Array.from({ length: 40 }, (_, i) => ({
        id: `wp_item${String(i).padStart(8, '0')}`,
        name: `世界观档案名称${String(i).padStart(2, '0')}${'世'.repeat(40)}`,
        note: `详细备注${'界'.repeat(156)}`,
        createdAt: 1000 + i,
        updatedAt: 2000 + i,
      })),
    };

    const rawBytes = UTF8.encode(JSON.stringify(oversized)).length;
    expect(rawBytes).toBeGreaterThan(MAX_WORLD_PROFILE_REGISTRY_BYTES);

    const sanitized = sanitizeWorldProfileRegistry(oversized);
    expect(sanitized.profiles.length).toBeLessThanOrEqual(MAX_WORLD_PROFILES_PER_CARD);
    expect(sanitized.profiles.length).toBe(MAX_WORLD_PROFILES_PER_CARD);
    expect(sanitized.profiles.every((p) => p.name.length <= MAX_WORLD_PROFILE_NAME_LEN)).toBe(true);
    expect(UTF8.encode(JSON.stringify(sanitized)).length).toBeLessThanOrEqual(MAX_WORLD_PROFILE_REGISTRY_BYTES);

    const synced = serializeRegistryForFocusSync(sanitized);
    expect(synced).toBeDefined();
    expect(UTF8.encode(JSON.stringify(synced)).length).toBeLessThanOrEqual(MAX_WORLD_PROFILE_REGISTRY_BYTES);
    expect(hasSensitiveCredentialText(JSON.stringify(synced))).toBe(false);

    // Empty registry returns undefined for focus sync
    expect(serializeRegistryForFocusSync({ version: 1, profiles: [] })).toBeUndefined();
  });
});

describe('M19 host settings persistence helpers', () => {
  it('stores nothing for single-world cards and persists/clears via ST extensionSettings', () => {
    const saveSettingsDebounced = vi.fn();
    const extensionSettings: Record<string, unknown> = {};
    (globalThis as Record<string, unknown>).SillyTavern = {
      getContext: () => ({ extensionSettings, saveSettingsDebounced }),
    };

    // Single-world card with no custom profiles stores nothing on setLastSelectedProfile
    setLastSelectedProfile(BASE_CARD_A, 'default');
    setLastSelectedProfile(BASE_CARD_A, 'wp_nonexistent');
    expect((extensionSettings.canonEngine as { worldProfiles?: unknown })?.worldProfiles).toBeUndefined();
    expect(saveSettingsDebounced).not.toHaveBeenCalled();

    // Save custom profile -> persists cleanly and triggers saveSettingsDebounced
    const created = createProfileInRegistry({ version: 1, profiles: [] }, BASE_CARD_A, { name: '架空线', now: 700 });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    saveCardProfileRegistry(BASE_CARD_A, created.registry);
    expect(saveSettingsDebounced).toHaveBeenCalledTimes(1);
    expect(getCardProfileRegistry(BASE_CARD_A).profiles.map((p) => p.id)).toEqual([created.profile.id]);

    // Update lastSelectedId -> persists
    setLastSelectedProfile(BASE_CARD_A, created.profile.id);
    expect(getCardProfileRegistry(BASE_CARD_A).lastSelectedId).toBe(created.profile.id);
    expect(saveSettingsDebounced).toHaveBeenCalledTimes(2);

    // Clearing back to 'default' on card with custom profiles records 'default'
    setLastSelectedProfile(BASE_CARD_A, 'default');
    expect(getCardProfileRegistry(BASE_CARD_A).lastSelectedId).toBe('default');
    expect(saveSettingsDebounced).toHaveBeenCalledTimes(3);

    // Deleting the last profile removes the card entry and deletes worldProfiles completely
    const removed = removeProfileFromRegistry(getCardProfileRegistry(BASE_CARD_A), created.profile.id);
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    saveCardProfileRegistry(BASE_CARD_A, removed.registry);
    expect((extensionSettings.canonEngine as { worldProfiles?: unknown }).worldProfiles).toBeUndefined();
    expect(saveSettingsDebounced).toHaveBeenCalledTimes(4);
  });
});
