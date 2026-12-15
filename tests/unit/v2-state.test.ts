import { expect, it } from 'vitest';
import { harbour } from '../../src/v2/harbour.ts';
import { backup, commonPrefix, digest, preflight, restore, validate } from '../../src/v2/state.ts';

it('P1.0 fixes the witness, branch and permanent memory baseline', () => {
  const a = harbour(), b = harbour('船主');
  validate(a); validate(b);
  expect(commonPrefix(a.messages,b.messages)).toBe(2);
  expect(a.memories.filter(m=>m.owner==='舟').map(m=>m.source)).toEqual(['meal']);
  expect(a.memories.filter(m=>m.protected).map(m=>m.owner)).toEqual(['岚']);
  expect(a.events[2].account).not.toBe(b.events[2].account);
  b.messages.pop();
  expect(()=>validate(b)).toThrow('NEEDS_EVIDENCE');
});

it('checks old manifests and recovery without touching old saves', () => {
  const manifest = [{messageId:'1',variantId:'a',contentHash:'aa',role:'gm'}];
  const src = {storageVersion:1,pendingTransaction:null,packHash:'pack',manifest};
  const prior = digest(src);
  expect(preflight(src,'pack',manifest).readOnly).toBe(true);
  expect(()=>preflight(src,'wrong',manifest)).toThrow('PACK_MISMATCH');
  expect(()=>preflight(src,'pack',[])).toThrow('STALE_SNAPSHOT');
  expect(()=>preflight({...src,pendingTransaction:{}},'pack',manifest)).toThrow('SAVE_UNCERTAIN');
  expect(digest(src)).toBe(prior);
  expect(restore(backup(harbour()))).toEqual(harbour());
  expect(()=>restore(backup(harbour()).replace('桂花糕','山楂糕'))).toThrow('BAD_BACKUP');
});
