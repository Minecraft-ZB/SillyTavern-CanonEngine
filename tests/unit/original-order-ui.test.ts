import { describe, expect, it } from 'vitest';
import type { OriginalEvent, OriginalOrder } from '../../src/core';
import { chooseScene, previewOrder } from '../../src/hosts/sillytavern/original-order-ui';

const row = (id:string,timeNote='日期 · 推定'):OriginalEvent => ({
  id,tick:1,title:id,summary:'河边的灯',timeNote,source:'旁白',
});
const original:OriginalOrder = {version:1,ids:['a','b','c','d'],startId:'b'};
const done = new Set(['b']);

describe('local original order editor',()=>{
  it('does not complete the skipped prefix or advance past a missing scene',()=>{
    const view = previewOrder(original,new Set(['b','d']));
    expect([...view.phases.values()]).toEqual(['before','done','next','pending']);
    expect(view).toMatchObject({next:'c',completed:1,paused:1});
    const later = chooseScene(original,row('d'),'c',true);
    expect(previewOrder(later,done)).toMatchObject({next:'d',completed:0,paused:3});
    expect(original.startId).toBe('b');
  });

  it('inserts a missing scene at the frontier without changing saved IDs or replaying completed scenes',()=>{
    const added = chooseScene(original,row('x'),'c',false);
    expect(added).toEqual({...original,ids:['a','b','x','c','d']});
    expect(previewOrder(added,done)).toMatchObject({next:'x',completed:1,paused:1});
    const start = chooseScene(added,row('x'),'x',true);
    expect(start?.ids).toEqual(added?.ids);
    expect(start?.startId).toBe('x');
    expect(original.ids).toEqual(['a','b','c','d']);
  });

  it('keeps explicit dates outside the draft and allows an optional first scene',()=>{
    for (const timeNote of ['日期 · 原文','日期 · 手动修改']) {
      expect(chooseScene(original,row('x',timeNote),'c',true)).toBe(original);
    }
    expect(chooseScene(null,row('x'),undefined,true)).toEqual({version:1,ids:['x'],startId:'x'});
    expect(chooseScene(original,row('x'),'b',false)?.startId).toBe('x');
    expect(chooseScene(original,row('x'),undefined,false)?.ids.at(-1)).toBe('x');
  });

  it('generates a fresh replay key only for an intentional restart',()=>{
    const saved = {...original,restart:'previous'};
    const selected = chooseScene(saved,row('c'),'c',true);
    expect(selected?.restart).toBe(saved.restart);
    const restarted = chooseScene(saved,row('b'),'c',true,true);
    expect(restarted?.restart).toMatch(/^replay/);
    expect(restarted?.restart).not.toBe(saved.restart);
  });
});
