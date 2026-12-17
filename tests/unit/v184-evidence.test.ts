import { describe, expect, it } from 'vitest';
import type { ReplayResult } from '../../src/core/runtime/replay';
import { stepKey } from '../../src/core/runtime/original-order';
import type { OriginalEvent, OriginalOrder } from '../../src/core/runtime/types';
import type { GNode, GraphData } from '../../src/core/ui/graph';
import { alignmentEvidence, buildOverview, enactedEdges, packOverview } from '../../src/core/ui/overview-model';

const node = (id: string, fields: Partial<GNode> = {}): GNode =>
  ({ id, title: '同名事件', tick: 10, when: 'D0', summary: '不可引用的资料', lane: 'SOFT', ...fields });
const graph = (...nodes: GNode[]): GraphData => ({ nodes, arcs: [], nowTick: 1000, edges: [] });
const compare = (pack: GraphData, current: GraphData) =>
  alignmentEvidence(pack, current, buildOverview(pack, current, 'compare'));
const row: OriginalEvent = { id: 'a', tick: 10, timeNote: '日期 · AI 推定', title: '同名事件', summary: '开门', source: '序幕' };
const rows = new Map([[row.id, row]]);
const order: OriginalOrder = { version: 1, ids: ['a'], startId: 'a' };
const beat = (id: string, members = [id]) => node(id, { lane: 'RUNTIME', status: 'runtime', members });

function replayView(current: GraphData, hits: string[], extra = {}) {
  const pack = graph();
  pack.order = { start: 0, at: 1, scenes: [row] };
  pack.overview = packOverview(pack, rows, order);
  const record = {
    evidenceKind: 'direct', orderStepIds: [stepKey(row, order)],
    occurrences: hits.map(occurrenceId => ({ occurrenceId, origin: 'gm' })), ...extra,
  };
  const replay = { state: { dispositions: new Map() }, applied: [{ interp: { role: 'gm', records: [record] } }] } as unknown as ReplayResult;
  pack.overview.enactedGroups = [];
  pack.overview.edges.push(...enactedEdges(rows, order, pack.order, replay, current, pack.overview.enactedGroups));
  return pack;
}

describe('只读对齐证据', () => {
  it('uses only visible, settled pack events and never invents a play node for an omission', () => {
    const current = graph(
      node('a', { status: 'occurred', linked: true, forced: true }),
      node('b', { status: 'diverged', linked: true }),
      node('c', { status: 'omitted' }), node('d', { status: 'future' }), node('e', { status: 'pending' }),
      node('f', { status: 'omitted', masked: true }), node('g', { status: 'unresolved' }),
      node('h', { status: 'occurred', masked: true }), node('i', { status: 'occurred', inProgress: true }),
      node('j', { status: 'occurred' }), beat('k'),
    );
    const pack = graph(...current.nodes.map(n => node(n.id, { masked: n.id === 'j' })));
    pack.overview = packOverview(pack, rows);
    const before = JSON.stringify({ pack, current });
    const evidence = compare(pack, current);
    expect(evidence).toEqual([
      { originalId: 'pack:a', playId: 'play:a', kind: 'match', reason: expect.stringContaining('手动关联') },
      { originalId: 'pack:b', playId: 'play:b', kind: 'diverged', reason: expect.not.stringContaining('手动') },
      { originalId: 'pack:c', kind: 'omitted', reason: expect.any(String) },
    ]);
    expect(JSON.stringify(evidence)).not.toMatch(/不可引用|ref:/);
    expect(JSON.stringify({ pack, current })).toBe(before);
    const view = buildOverview(pack, current, 'compare');
    for (const l of view.lanes) l.nodes = l.nodes.filter(n => !['play:a', 'pack:b', 'pack:c'].includes(n.id));
    expect(alignmentEvidence(pack, current, view)).toEqual([]);
    expect(alignmentEvidence(null, current, view)).toEqual([]);
    expect(alignmentEvidence(pack, null, view)).toEqual([]);
  });

  it('preserves a unique direct hit inside a digest without treating all members as completed', () => {
    const current = graph(beat('digest:m', ['one', 'two']), beat('unrelated'));
    const pack = replayView(current, ['one']);
    expect(compare(pack, current)).toEqual([
      { originalId: 'ref:a', playId: 'play:digest:m', kind: 'match', reason: expect.stringContaining('合并') },
    ]);
    pack.overview!.lanes[0].nodes[0].phase = 'next';
    expect(compare(pack, current)).toEqual([]);
  });

  it('keeps multiple direct hits together and drops the entire group when a member is missing', () => {
    const current = graph(beat('x'), beat('y'), beat('z'));
    const pack = replayView(current, ['x', 'y']);
    expect(compare(pack, current)).toEqual(['x', 'y'].map(id =>
      ({ originalId: 'ref:a', playId: 'play:' + id, kind: 'match', reason: expect.stringContaining('成组') })));
    expect(buildOverview(pack, current, 'compare').edges).toEqual([]);
    expect(JSON.stringify(buildOverview(pack, current, 'current'))).not.toContain('ref:');
    current.nodes[1].masked = true;
    expect(compare(pack, current)).toEqual([]);
    const digest = graph(beat('digest:xy', ['x', 'y']));
    expect(compare(replayView(digest, ['x', 'y']), digest)).toEqual([
      { originalId: 'ref:a', playId: 'play:digest:xy', kind: 'match', reason: expect.stringContaining('成组') },
    ]);
  });

  it('ignores inference, adjudication, other steps, undated events, and unresolvable groups', () => {
    const current = graph(beat('x'));
    for (const extra of [
      { evidenceKind: 'hypothetical' }, { evidenceKind: 'adjudication' }, { triggerCommitId: 'other' },
      { orderStepIds: ['order:old'] }, { occurrences: [{ occurrenceId: 'x', origin: 'gm', undated: true }] },
      { occurrences: [{ occurrenceId: 'x', origin: 'player', inProgressOf: 'opening' }] },
    ]) expect(compare(replayView(current, ['x'], extra), current)).toEqual([]);
    expect(compare(replayView(current, ['x', 'missing']), current)).toEqual([]);
  });
});
