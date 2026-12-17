import { describe, expect, it } from 'vitest';
import type { OverviewNode } from '../../src/core/ui/overview-model';
import { boundedSpan, groupSpans, spanSize, zoomSpan } from '../../src/core/ui/overview-window';

const scene = (i: number, chapter?: string): OverviewNode => ({
  id: String(i), title: '第 ' + (i + 1) + ' 幕', summary: '', caption: '', chapter,
});

describe('剧情总览窗口', () => {
  it('uses half-open integer spans and preserves width when panning past either end', () => {
    expect(boundedSpan(0, 10, 4)).toEqual({ lo: 0, hi: 0 });
    expect(boundedSpan(1, -1, 8)).toEqual({ lo: 0, hi: 1 });
    expect(boundedSpan(10, 2.6, 3.7)).toEqual({ lo: 3, hi: 7 });
    expect(boundedSpan(10, -20, 4)).toEqual({ lo: 0, hi: 4 });
    expect(boundedSpan(10, 99, 4)).toEqual({ lo: 6, hi: 10 });
    expect(boundedSpan(10, 99, 0)).toEqual({ lo: 9, hi: 10 });
    expect(boundedSpan(10, 3, 12)).toEqual({ lo: 0, hi: 10 });
    expect(spanSize({ lo: 6, hi: 10 })).toBe(4);
  });

  it('keeps the pointer position anchored through zoom in and out, clamping an outside pointer to the nearest edge', () => {
    const base = Object.freeze({ lo: 20, hi: 100 });
    const quarter = zoomSpan(120, base, 4, .25, .25);
    expect(quarter).toEqual({ lo: 35, hi: 55 });
    expect(zoomSpan(120, quarter, 4, 4, .25)).toEqual(base);
    expect(zoomSpan(120, base, 4, .25)).toEqual({ lo: 50, hi: 70 });
    expect(zoomSpan(120, base, 4, .25, -1)).toEqual({ lo: 20, hi: 40 });
    expect(zoomSpan(120, base, 4, .25, 2)).toEqual({ lo: 80, hi: 100 });
  });

  it('stops at the available slots or the full track, including tracks shorter than one screen', () => {
    const end = { lo: 95, hi: 100 };
    expect(zoomSpan(100, end, 5, .001)).toEqual(end);
    expect(zoomSpan(100, end, 5, 4)).toEqual({ lo: 80, hi: 100 });
    expect(zoomSpan(100, end, 5, 1000)).toEqual({ lo: 0, hi: 100 });
    expect(zoomSpan(3, { lo: 0, hi: 3 }, 6, .25)).toEqual({ lo: 0, hi: 3 });
    expect(zoomSpan(0, { lo: 0, hi: 0 }, 6, 4)).toEqual({ lo: 0, hi: 0 });
  });

  it('prefers nearby chapter breaks within a partial window and falls back to balanced groups for distant breaks', () => {
    const nodes = Array.from({ length: 32 }, (_, i) => scene(i, i < 10 ? '甲' : i < 20 ? '乙' : '丙'));
    expect(groupSpans(nodes, { lo: 4, hi: 28 }, 3)).toEqual([
      { lo: 4, hi: 10 }, { lo: 10, hi: 20 }, { lo: 20, hi: 28 },
    ]);
    const distant = Array.from({ length: 30 }, (_, i) => scene(i, i < 1 ? '序' : '正文'));
    expect(groupSpans(distant, { lo: 0, hi: 30 }, 3)).toEqual([
      { lo: 0, hi: 10 }, { lo: 10, hi: 20 }, { lo: 20, hi: 30 },
    ]);
  });

  it('partitions every subwindow exactly once in source order, even with very short or missing chapters', () => {
    const nodes = Array.from({ length: 17 }, (_, i) => scene(i, ['甲', undefined, '乙', '乙', '乙'][i % 5]));
    const before = structuredClone(nodes);
    for (let lo = 0; lo <= nodes.length; lo++) {
      for (let hi = lo; hi <= nodes.length; hi++) {
        const window = Object.freeze({ lo, hi });
        for (const capacity of [0, 1, 2, 3.8, 6, 20]) {
          const parts = groupSpans(nodes, window, capacity);
          expect(parts.length).toBe(Math.min(hi - lo, Math.max(2, Math.floor(capacity))));
          expect(parts.every(p => p.hi > p.lo && p.lo >= lo && p.hi <= hi)).toBe(true);
          const ids = parts.flatMap(p => nodes.slice(p.lo, p.hi).map(n => n.id));
          expect(ids).toEqual(nodes.slice(lo, hi).map(n => n.id));
        }
      }
    }
    expect(nodes).toEqual(before);
  });

  it('can drill down from a million items to the first, middle and final individual scene on a two-slot screen', () => {
    const total = 1_000_003;
    // A single long chapter exercises the full boundary search without a million distinct strings.
    const nodes = new Array<OverviewNode>(total).fill(scene(0, '长章'));
    const full = { lo: 0, hi: total };
    for (const target of [0, Math.floor(total / 2), total - 1]) {
      let view = full;
      while (spanSize(view) > 1) {
        const parts = groupSpans(nodes, view, 2);
        const containing = parts.filter(p => p.lo <= target && target < p.hi);
        expect(containing).toHaveLength(1);
        expect(spanSize(containing[0])).toBeLessThan(spanSize(view));
        view = containing[0];
      }
      expect(view).toEqual({ lo: target, hi: target + 1 });
    }
  });
});
