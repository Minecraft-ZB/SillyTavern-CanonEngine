import { describe, expect, it } from 'vitest';
import { deferred, makeEngine, occ, tick } from './fake';
import { demoRaw } from './helpers';
import { replay } from '../../src/core/runtime/replay';
import { searchRows } from '../../src/v2/search-index';

const world = JSON.stringify(demoRaw());
const quote = 'Mira meets Traveler on the dock';
async function bind(mode: 'existing' | 'new' = 'existing') {
  const x = makeEngine();
  x.host.addUser('I go to the dock.');
  x.host.addGm(quote + '.');
  x.model.on('evaluate', input => input.candidate.includes(quote), {
    new_entities: [{ ref: 'n1', name: 'Traveler', kind: 'person', description: 'a map maker', quote }],
    relations: [{ people: ['n1', 'mira'], bond: 'met at the dock', quote }],
    occurrences: [occ('o1', 'Meeting', quote, { actors: ['n1', 'mira'], locations: ['harbor'] })],
    present: ['n1', 'mira'],
  });
  await x.engine.bind(world, { startTick: tick(1, 6), mode });
  return x;
}

// Reproduce the original import order: the historical player exists before the Persona is read.
async function oldSave() {
  const x = await bind();
  await x.engine.reconcile('legacy_import');
  expect(x.engine.playerIdentityView()).toBeNull();
  x.host.addUser('I look around.');
  x.model.draft('The tide is going out.');
  expect(await x.engine.runOperation('normal')).toBe(true);
  const view = x.engine.playerIdentityView()!;
  expect(view.candidates[0]).toMatchObject({ name: 'Traveler', matched: true, events: 1, relations: 1 });
  return { ...x, old: view.candidates[0].id, me: view.playerId, c: x.engine.campaign()! };
}

describe('player identity in a campaign', () => {
  it('reads the Persona before extracting existing messages, exactly once and without drafting a reply', async () => {
    const { engine, model, host } = await bind();
    const chat = structuredClone(host.chat);
    await engine.reconcile('binding');
    const view = engine.playerIdentityView()!;
    expect(view.playerName).toBe('Traveler');
    expect(view.candidates.some(row => row.matched)).toBe(false);
    expect(engine.relationshipMap('story', false)?.rows).toMatchObject([{ player: true, bond: 'met at the dock' }]);
    const calls = model.calls.map(c => c.task);
    expect(calls.indexOf('profile')).toBeLessThan(calls.indexOf('evaluate'));
    expect(calls.indexOf('profile')).toBeLessThan(calls.indexOf('extract_user'));
    await engine.reconcile('binding');
    host.reload();
    await engine.onChatLoaded();
    expect(model.tasks('profile')).toHaveLength(1);
    expect(model.calls.map(c => c.task)).toEqual(calls);
    expect(model.tasks('draft')).toHaveLength(0);
    expect(host.chat).toEqual(chat);
  });

  it('does not force a paid profile step for a new chat or read-only rebuild', async () => {
    const fresh = await bind('new');
    await fresh.engine.reconcile('binding');
    expect(fresh.model.tasks('profile')).toHaveLength(0);
    const old = await bind();
    old.host.writer = false;
    await old.engine.reconcile('binding');
    expect(old.model.calls).toHaveLength(0);
    expect(old.engine.playerIdentityView()).toBeNull();
  });

  it('drops a slow profile response when the chat changes before history extraction', async () => {
    const { host, engine, model } = await bind();
    const started = deferred(), finish = deferred(), saves = host.saves;
    const original = engine.campaign()!;
    model.taskGate.profile = () => { started.resolve(); return finish.promise; };
    const parsing = engine.reconcile('binding');
    await started.promise;
    host.chatIdValue = 'another-chat';
    host.setCampaign(null);
    finish.resolve();
    await expect(parsing).rejects.toMatchObject({ kind: 'stale_response' });
    expect(host.saves).toBe(saves);
    expect(host.getCampaign()).toBeNull();
    expect(original.playerProfiles).toBeUndefined();
    expect(model.tasks('world_changes')).toHaveLength(0);
    expect(model.tasks('evaluate')).toHaveLength(0);
  });

  it('links and unlinks only the read view, keeping the replay, database proof and original line intact across reload', async () => {
    const { engine, host, model, old, me, c } = await oldSave();
    const before = structuredClone(c), chat = structuredClone(host.chat), count = model.calls.length;
    const original = engine.relationshipMap('canon', true);
    const rawReplay = engine.current!.replay;
    await engine.setPlayerIdentity(old, c);
    expect(engine.current!.replay).toBe(rawReplay);
    expect(engine.playerIdentityView()?.sourceId).toBe(old);
    expect(engine.relationshipMap('story', false)?.rows[0].ids).toContain(me);
    expect(engine.relationshipMap('shared', false)?.rows[0].ids).toContain(me);
    expect(engine.relationshipMap('canon', true)).toEqual(original);
    expect(host.persisted.campaign?.playerIdentity).toEqual({ sourceId: old, playerId: me, packHash: c.packHash });
    host.reload();
    await engine.onChatLoaded();
    const loaded = engine.campaign()!;
    expect(engine.playerIdentityView()?.sourceId).toBe(old);
    expect(engine.relationshipMap('story', false)?.rows[0].ids).toContain(me);
    const result = replay({ pack: engine.current!.index.pack, branchId: loaded.branchId, entries: host.readTranscript(),
      bootstrap: loaded.bootstrapRecords, manual: loaded.manualRecords, store: loaded.interpretations });
    expect(result.issue).toBeNull();
    expect(result.ledger).toEqual(before.ledgerRecords);
    expect(searchRows(result.ledger)).toEqual(searchRows(before.ledgerRecords));
    expect(loaded.interpretations).toEqual(before.interpretations);
    await engine.setPlayerIdentity(null, loaded);
    expect(host.persisted.campaign?.playerIdentity).toBeUndefined();
    expect(engine.relationshipMap('story', false)?.rows[0].ids).toContain(old);
    expect(host.chat).toEqual(chat);
    expect(model.calls).toHaveLength(count);
  });

  it('rolls back both linking and unlinking when persistence fails', async () => {
    const { engine, host, c, old } = await oldSave();
    for (const wanted of [old, null]) {
      const index = engine.current!.index, snapshot = structuredClone(c), persisted = structuredClone(host.persisted);
      host.failNextSaves = 1;
      await expect(engine.setPlayerIdentity(wanted, c)).rejects.toThrow('simulated save failure');
      expect(c).toEqual(snapshot);
      expect(engine.current!.index).toBe(index);
      expect(host.persisted).toEqual(persisted);
      await engine.setPlayerIdentity(wanted, c);
    }
  });

  it('uses one player for new turns without reinterpreting or rewriting the old relation', async () => {
    const { engine, host, model, c, old, me } = await oldSave();
    const prior = structuredClone(c.interpretations);
    await engine.setPlayerIdentity(old, c);
    const quote = 'Mira welcomes Traveler into her crew';
    host.addUser('I accept her offer to join the crew.');
    model.draft(quote + '.');
    model.on('evaluate', i => i.candidate.includes(quote), {
      relations: [{ people: ['mira', old], quote, bond: 'crew members' }],
    });
    const reviewed = model.tasks('evaluate').length;
    expect(await engine.runOperation('normal')).toBe(true);
    expect(model.tasks('evaluate')).toHaveLength(reviewed + 1);
    expect(engine.relationshipMap('story', false)?.rows).toMatchObject([{ player: true, bond: 'crew members' }]);
    expect(engine.current!.replay.state.relations.at(-1)?.people).toContain(me);
    for (const [key, entries] of Object.entries(prior)) expect(c.interpretations[key]).toEqual(entries);
    const count = model.calls.length;
    host.reload();
    await engine.onChatLoaded();
    await engine.setPlayerIdentity(null, engine.campaign()!);
    const rows = engine.relationshipMap('story', false)!.rows;
    expect(rows.find(r => r.ids?.includes(old))?.bond).toBe('met at the dock');
    expect(rows.find(r => r.ids?.includes(me))?.bond).toBe('crew members');
    expect(model.calls).toHaveLength(count);
  });

  it('requires a fresh decision in a copied chat and ignores candidates outside its history', async () => {
    const { engine, host, model, c, old } = await oldSave();
    c.checkpointRoot = c.branchId;
    await engine.setPlayerIdentity(old, c);
    const count = model.calls.length;
    host.reload();
    host.chatIdValue = 'copy';
    await engine.onChatLoaded();
    expect(engine.campaign()?.parentBranch).toBe(c.branchId);
    expect(engine.campaign()?.playerIdentity).toBeUndefined();
    expect(engine.playerIdentityView()?.sourceId).toBeUndefined();
    expect(engine.playerIdentityView()?.candidates.some(row => row.id === old)).toBe(true);
    host.reload();
    host.chatIdValue = 'short-copy';
    host.chat.splice(2);
    await engine.onChatLoaded();
    expect(engine.playerIdentityView()?.playerName).toBe('Traveler');
    expect(engine.playerIdentityView()?.sourceId).toBeUndefined();
    expect(engine.playerIdentityView()?.candidates.some(row => row.id === old)).toBe(false);
    expect(model.calls).toHaveLength(count);
    expect(c.playerIdentity?.sourceId).toBe(old);
  });

  it('allows rotation since the previous save but rejects a live race while waiting to write', async () => {
    const { engine, host, c, old } = await oldSave();
    host.integrityValue = 'after-normal-save';
    expect(c.integrity).not.toBe(host.integrity());
    const saves = host.saves;
    const pending = engine.setPlayerIdentity(old, c);
    host.integrityValue = 'concurrent-save';
    await expect(pending).rejects.toThrow(/版本已变化/);
    expect(host.saves).toBe(saves);
    expect(c.playerIdentity).toBeUndefined();
    await engine.setPlayerIdentity(old,c);
    expect(engine.playerIdentityView()?.sourceId).toBe(old);
    expect(host.saves).toBe(saves+1);
  });

  it('rejects stale chat, transcript, inactive writer, and unknown IDs with no writes', async () => {
    const { engine, host, old, me, c } = await oldSave();
    const saves = host.saves;
    for (const id of ['unknown', 'harbor', me]) await expect(engine.setPlayerIdentity(id, c)).rejects.toThrow();
    await expect(engine.setPlayerIdentity(old, structuredClone(c))).rejects.toThrow();
    host.writer = false;
    await expect(engine.setPlayerIdentity(old, c)).rejects.toThrow();
    host.writer = true;
    host.chatIdValue = 'another-chat';
    expect(engine.playerIdentityView()).toBeNull();
    await expect(engine.setPlayerIdentity(old, c)).rejects.toThrow();
    host.chatIdValue = c.chatId;
    host.edit(2, 'That was a different sailor.');
    await expect(engine.setPlayerIdentity(old, c)).rejects.toThrow();
    expect(host.saves).toBe(saves);
    expect(c.playerIdentity).toBeUndefined();
  });

  it('keeps two settings writes from racing and never switches directly between candidates', async () => {
    const { engine, host, old, c } = await oldSave();
    const saves = host.saves;
    const result = await Promise.allSettled([engine.setPlayerIdentity(old, c), engine.setPlayerIdentity('mira', c)]);
    expect(result.map(x => x.status)).toEqual(['fulfilled', 'rejected']);
    await expect(engine.setPlayerIdentity('mira', c)).rejects.toThrow();
    await engine.setPlayerIdentity(old, c);
    expect(engine.playerIdentityView()?.sourceId).toBe(old);
    expect(host.saves).toBe(saves + 1);
  });
});
