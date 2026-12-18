import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RelationsView } from '../../src/core/ui/graph';
import {
  layoutNetwork,
  makeNetwork,
  netDefaults,
  netDetails,
  networkHtml,
  relationTimelineHtml,
} from '../../src/core/ui/network';
import {
  buildRelationHistory,
  relationshipMap,
  type RelationHistoryStep,
} from '../../src/core/runtime/relationship-map';
import { makeEngine, tick } from './fake';
import { ROOT, ordinary } from './helpers';

const demoBase = JSON.parse(readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8'));

function makeLargeRelationsFixture() {
  // 220 nodes across:
  // - Component 0 (120 nodes): 6 hub communities of 20 nodes each, sparsely bridged together (node 0 is player)
  // - Component 1 (40 nodes): 2 hub communities of 20 nodes bridged together
  // - Component 2 (20 nodes): single hub community
  // - Components 3..22 (20 isolated pairs = 40 nodes)
  // Total nodes = 120 + 40 + 20 + 40 = 220; total edges = 320
  const rows: RelationsView['rows'] = [];
  const added = new Set<string>();
  const addPair = (a: number, b: number, opts?: Partial<RelationsView['rows'][number]>) => {
    if (a === b) return;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (added.has(key)) return;
    added.add(key);
    rows.push({
      ids: [`p${a}`, `p${b}`],
      a: `角色${a}`,
      b: `角色${b}`,
      state: 'now',
      source: opts?.overlay ? 'pack' : 'pack',
      bond: opts?.bond ?? `同伴关系 ${a}-${b}`,
      when: null,
      ...(a === 0 || b === 0 ? { player: true, playerId: 'p0' } : {}),
      ...opts,
    });
  };

  // Component 0: 6 communities of 20 nodes (0..119)
  for (let c = 0; c < 6; c++) {
    const base = c * 20;
    const hub = base;
    for (let i = 1; i < 20; i++) addPair(hub, base + i);
    // Intra-community cross ties (local density)
    for (let i = 1; i < 18; i += 2) addPair(base + i, base + i + 1);
    // Sparse bridges between adjacent communities in Component 0
    if (c > 0) addPair((c - 1) * 20 + 1, base + 2);
  }

  // Component 1: 2 communities of 20 nodes (120..159)
  for (let c = 0; c < 2; c++) {
    const base = 120 + c * 20;
    for (let i = 1; i < 20; i++) addPair(base, base + i);
    for (let i = 1; i < 17; i += 2) addPair(base + i, base + i + 1);
  }
  addPair(121, 141);

  // Component 2: 1 community of 20 nodes (160..179)
  for (let i = 1; i < 20; i++) addPair(160, 160 + i);
  for (let i = 1; i < 16; i += 2) addPair(160 + i, 160 + i + 1);

  // Components 3..22: 20 isolated pairs (180..219)
  for (let i = 180; i < 220; i += 2) addPair(i, i + 1);

  // Top up intra-community edges inside Component 0 so total edges === 320 cleanly
  for (let c = 0; c < 6 && rows.length < 320; c++) {
    const base = c * 20;
    for (let i = 2; i < 19 && rows.length < 320; i += 2) {
      addPair(base + i, base + i + 1);
    }
  }
  for (let c = 0; c < 6 && rows.length < 320; c++) {
    const base = c * 20;
    for (let i = 1; i < 17 && rows.length < 320; i += 3) {
      addPair(base + i, base + i + 2);
    }
  }

  return rows;
}

function makeRichPack() {
  const p = structuredClone(demoBase);
  const src = p.sources[0].id;
  p.entities.push(
    { id: 'tomas', name: 'Tomas', aliases: [], kind: 'person', static_description: 'Net mender on harbor road.', source_refs: [src] },
    { id: 'ghost', name: 'Ghost', aliases: [], kind: 'person', static_description: 'Never-met distant scout.', source_refs: [src] },
    { id: 'ex_ally', name: 'ExAlly', aliases: [], kind: 'person', static_description: 'Former partner.', source_refs: [src] },
  );
  ordinary(p);
  const ambush = p.events.find((e: any) => e.id === 'medic-ambush');
  ambush.entity_ids.push('tomas');
  p.relations = [
    {
      people: ['mira', 'tomas'],
      source_refs: [src],
      stages: [
        {
          from_event: null,
          bond: '港口邻居',
          views: [{ who: 'tomas', sees: '礼貌保持距离' }],
        },
        {
          from_event: 'medic-ambush',
          why: '伏击夜中冒死相救',
          bond: '生死挚友',
          views: [
            { who: 'mira', sees: '托付性命的伙伴' },
            { who: 'tomas', sees: '始终护着她' },
          ],
          together: '彼此默契无需多言',
        },
      ],
    },
    {
      people: ['mira', 'ghost'],
      source_refs: [src],
      stages: [
        {
          from_event: null,
          bond: '秘密联络人',
          views: [{ who: 'mira', sees: '仅靠暗语联络' }],
        },
      ],
    },
    {
      people: ['tomas', 'ex_ally'],
      source_refs: [src],
      stages: [
        {
          from_event: null,
          bond: '旧搭档',
          views: [],
        },
      ],
    },
  ];
  return JSON.stringify(p);
}

const ASH_PROFILE = {
  player: { name: 'Ash', aliases: [], summary: 'dock worker', public_identity: 'works the piers' },
  affiliations: [],
  places: [],
  resources: [],
  goals: [],
  relationships: [
    {
      name: 'Mira',
      existing_id: 'mira',
      relation: '童年好友',
      basis: 'persona_stated',
      they: { address: [{ term: '阿灰', use: 'usually', when: '' }], sees: '信任如手足' },
      player: null,
    },
  ],
  knowers: [],
  uncertain: [],
};

describe('m10 network: 320 关系 / 220 节点全景聚簇布局与分页/全部切换', () => {
  it('默认分页向后兼容；showAll=true 展示全量且在 100ms 内完成非方格聚簇布局、零 NaN、连边距离显著短于跨分量', () => {
    const rows = makeLargeRelationsFixture();
    expect(rows).toHaveLength(320);

    // Default paged mode stays backward compatible
    const pagedOpts = netDefaults();
    expect(pagedOpts.showAll).toBe(false);
    const paged = makeNetwork(null, rows, pagedOpts, 1280, 760);
    expect(paged.showAll).toBe(false);
    expect(paged.pages).toBeGreaterThan(1);
    expect(paged.edges.length).toBe(24);
    expect(networkHtml(paged, pagedOpts, true)).toContain('cn-pagination');

    // Full panoramic mode (showAll = true)
    const allOpts = { ...netDefaults(), showAll: true };
    const t0 = performance.now();
    const full = makeNetwork(null, rows, allOpts, 1280, 760);
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(100);
    expect(full.showAll).toBe(true);
    expect(full.largeGraph).toBe(true);
    expect(full.page).toBe(0);
    expect(full.pages).toBe(1);
    expect(full.size).toBe(320);
    expect(full.total).toBe(320);
    expect(full.nodes).toHaveLength(220);
    expect(full.edges).toHaveLength(320);

    // Every coordinate is finite and strictly inside canvas bounds
    for (const v of full.nodes) {
      expect(Number.isFinite(v.x)).toBe(true);
      expect(Number.isFinite(v.y)).toBe(true);
      expect(v.x).toBeGreaterThan(0);
      expect(v.y).toBeGreaterThan(0);
      expect(v.x).toBeLessThan(full.width);
      expect(v.y).toBeLessThan(full.height);
    }

    // Must NOT be a flat uniform rectangular grid
    const distinctX = new Set(full.nodes.map((v) => Math.round(v.x / 5))).size;
    const distinctY = new Set(full.nodes.map((v) => Math.round(v.y / 5))).size;
    expect(distinctX).toBeGreaterThan(35);
    expect(distinctY).toBeGreaterThan(35);

    // Zero circle-to-circle collisions
    let circleCollisions = 0;
    for (let i = 0; i < full.nodes.length; i++) {
      for (let j = i + 1; j < full.nodes.length; j++) {
        const a = full.nodes[i], b = full.nodes[j];
        if (Math.hypot(a.x - b.x, a.y - b.y) < a.radius + b.radius) circleCollisions++;
      }
    }
    expect(circleCollisions).toBe(0);

    // Connected edge average length is significantly shorter than cross-component node pair distance
    const avgEdgeLen =
      full.edges.reduce((sum, e) => sum + Math.hypot(e.a.x - e.b.x, e.a.y - e.b.y), 0) / full.edges.length;
    const comp0 = full.nodes.filter((v) => {
      const id = Number(v.id.slice('entity:p'.length));
      return id >= 0 && id < 120;
    });
    const compOther = full.nodes.filter((v) => {
      const id = Number(v.id.slice('entity:p'.length));
      return id >= 120;
    });
    let crossSum = 0, crossCount = 0;
    for (let i = 0; i < comp0.length; i += 4) {
      for (let j = 0; j < compOther.length; j += 4) {
        crossSum += Math.hypot(comp0[i].x - compOther[j].x, comp0[i].y - compOther[j].y);
        crossCount++;
      }
    }
    const avgCrossDist = crossSum / crossCount;
    expect(avgEdgeLen).toBeLessThan(avgCrossDist * 0.45);

    // Deterministic across runs & layoutNetwork resize
    const full2 = makeNetwork(null, rows, { ...netDefaults(), showAll: true }, 1280, 760);
    expect(full2.nodes.map((v) => [v.id, Math.round(v.x), Math.round(v.y)])).toEqual(
      full.nodes.map((v) => [v.id, Math.round(v.x), Math.round(v.y)]),
    );
    layoutNetwork(full2, '', 900, 600);
    expect(full2.nodes.every((v) => Number.isFinite(v.x) && Number.isFinite(v.y))).toBe(true);

    // HTML contract: data-large="true", data-show-all="true", pagination hidden when pages <= 1, sidebar shows count/total
    const html = networkHtml(full, allOpts, true);
    expect(html).toContain('data-large="true"');
    expect(html).toContain('data-show-all="true"');
    expect(html).not.toContain('class="cn-pagination"');
    expect(html).toContain('320');
  });

  it('区分 overlay 原作基础边类型为 PackBase，并与普通 Bond 独立统计', () => {
    const sample: RelationsView['rows'] = [
      { ids: ['p0', 'p1'], a: '玩家', b: '甲', state: 'now', source: 'play', bond: '挚友', when: 'D1 08:00', player: true, playerId: 'p0' },
      { ids: ['p1', 'p2'], a: '甲', b: '乙', state: 'now', source: 'pack', overlay: true, bond: '旧识', when: null },
    ];
    const net = makeNetwork(null, sample, netDefaults(), 1000, 600);
    expect(net.edges.map((e) => e.key)).toEqual(['Bond', 'PackBase']);
    expect(net.kinds.get('PackBase')).toBe(1);
    const html = networkHtml(net, netDefaults(), true);
    expect(html).toContain('cn-wire cn-PackBase');
    expect(html).toContain('cn-line cn-PackBase');
    const detail = netDetails(net, net.nodes.find((n) => n.id === 'entity:p1')!);
    expect(detail).toContain('原作基础');
  });
});

describe('m10 runtime: includeCanonBase 严格防剧透边界与 relationshipMap 透传', () => {
  it('默认 includeCanonBase=false 不叠加原作基础；开启后仅叠加已出场角色的当前原作基础关系，绝不引入未出场角色、不泄剧透、不覆盖本局变动', async () => {
    const x = makeEngine();
    (x.host as any).persona = () => ({ name: 'Ash', description: 'Ash, dock worker. Mira is childhood friend.' });
    x.model.on('profile', null, ASH_PROFILE);
    await x.engine.bind(makeRichPack(), { startTick: tick(1, 6, 0), mode: 'new' });
    await x.engine.reconcile('test');
    x.host.addUser('Walk to the pier.');
    x.model.draft('Morning at the harbor. [M0]');
    await x.engine.runOperation('normal');

    // Bring Tomas into story rows via manual UI edit (Ash <-> Tomas) so both Mira & Tomas appear in story!
    // Ghost & ExAlly never appear in story.
    await x.engine.editTie('relation', 'tomas', 'Tomas', { relation: '认识的渔夫' });

    // 1) Default includeCanonBase = false: only Ash-Mira & Ash-Tomas (NO Mira-Tomas pack base)
    const storyOff = x.engine.relationshipMap('story', false)!;
    expect(storyOff.rows.map((r) => [r.a, r.b].sort().join('|')).sort()).toEqual(['Ash|Mira', 'Ash|Tomas']);
    expect(storyOff.rows.some((r) => r.overlay)).toBe(false);

    // 2) includeCanonBase = true: overlays ONLY Mira-Tomas (both appeared, pack state=now, not ended)
    //    NEVER adds Ghost or ExAlly, NEVER leaks future '生死挚友' stage even when spoilers=true!
    const storyOn = x.engine.relationshipMap('story', true, true)!;
    const overlaid = storyOn.rows.filter((r) => r.overlay);
    expect(overlaid).toHaveLength(1);
    expect(overlaid[0]).toMatchObject({
      source: 'pack',
      overlay: true,
      bond: '港口邻居',
      state: 'now',
    });
    expect(overlaid[0].ids?.slice().sort()).toEqual(['mira', 'tomas']);
    // Zero unappeared characters introduced
    const allIds = new Set(storyOn.rows.flatMap((r) => r.ids || []));
    expect(allIds.has('ghost')).toBe(false);
    expect(allIds.has('ex_ally')).toBe(false);
    // Strict zero spoiler on overlaid canon base (future stage '生死挚友' must NOT appear in rows or overlay history)
    expect(storyOn.rows.some((r) => r.bond === '生死挚友')).toBe(false);
    expect(JSON.stringify(overlaid[0].history || [])).not.toContain('生死挚友');

    // 3) If Mira-Tomas changes in play (or UI), includeCanonBase NEVER overwrites the story row
    const idx = x.engine.current!.index;
    const me = x.engine.playerProfile()!.profile.playerId;
    idx.state.relations.push({
      people: ['mira', 'tomas'],
      bond: '本局吵翻',
      views: [],
      quote: '两人在码头争执',
      source: 'play',
      recordId: 'rec-play-1',
      seq: 900,
      tick: tick(1, 10, 0),
    });
    const storyAfterPlay = relationshipMap(idx, 'story', false, me, null, undefined, [], true);
    const mt = storyAfterPlay.rows.find((r) => r.ids?.includes('mira') && r.ids?.includes('tomas'))!;
    expect(mt.bond).toBe('本局吵翻');
    expect(mt.source).toBe('play');
    expect(mt.overlay).toBeUndefined();
    expect(mt.history?.map((s) => [s.phase, s.source, s.bond])).toEqual([
      ['past', 'pack', '港口邻居'],
      ['now', 'play', '本局吵翻'],
    ]);
  });

  it('不把好感栏未解析实体 panel:* 当作已出场真实实体引入原作关系', async () => {
    const x = makeEngine();
    (x.host as any).persona = () => ({ name: 'Ash', description: 'Ash, dock worker. Mira is childhood friend.' });
    x.model.on('profile', null, ASH_PROFILE);
    await x.engine.bind(makeRichPack(), { startTick: tick(1, 6, 0), mode: 'new' });
    await x.engine.reconcile('test');
    x.host.addUser('Start.');
    x.model.draft('At harbor. [P0]');
    await x.engine.runOperation('normal');

    const idx = x.engine.current!.index;
    const me = x.engine.playerProfile()!.profile.playerId;
    // Snapshot only has an unlinked person "未知路人" (becomes panel:未知路人); Tomas has NOT appeared
    const res = relationshipMap(
      idx,
      'story',
      false,
      me,
      null,
      { floor: 1, rows: [{ name: '未知路人', affinity: 10, trust: 5, bond: '路人', quote: '' }] },
      [],
      true,
    );
    expect(res.rows.some((r) => r.overlay)).toBe(false);
    expect(res.rows.some((r) => r.ids?.includes('tomas'))).toBe(false);
  });
});

describe('m10 runtime & UI: buildRelationHistory 多阶段演变、防剧透与 netDetails 转义渲染', () => {
  it('按时间顺序合并原作阶段与本局变更、过滤已覆盖事件变动与 removed、去重连续同态，且 spoilers=false 严格隐藏未来阶段', async () => {
    const x = makeEngine();
    (x.host as any).persona = () => ({ name: 'Ash', description: 'Ash, dock worker.' });
    x.model.on('profile', null, ASH_PROFILE);
    await x.engine.bind(makeRichPack(), { startTick: tick(1, 6, 0), mode: 'new' });
    await x.engine.reconcile('test');
    x.host.addUser('Start.');
    x.model.draft('Harbor. [H0]');
    await x.engine.runOperation('normal');

    const idx = x.engine.current!.index;
    // Add:
    // 1) Overridden event relation change (eventRecord mismatch -> must be filtered out!)
    idx.state.dispositions.set('medic-ambush', {
      disposition: 'diverged',
      recordId: 'disp-current',
      tick: tick(1, 8, 0),
      seq: 50,
    });
    idx.state.relations.push(
      {
        people: ['mira', 'tomas'],
        bond: '已被覆盖的旧判定',
        views: [],
        quote: '旧判定',
        source: 'event',
        event: 'medic-ambush',
        eventRecord: 'disp-stale',
        recordId: 'rec-stale',
        seq: 45,
        tick: tick(1, 7, 30),
      },
      {
        people: ['mira', 'tomas'],
        bond: '共患难的搭档',
        views: [{ who: 'mira', sees: '逐渐信任' }],
        quote: '两人联手脱险',
        source: 'play',
        recordId: 'rec-play-1',
        seq: 60,
        tick: tick(1, 9, 0),
      },
      // Consecutive duplicate (same bond, views, why -> must be deduplicated!)
      {
        people: ['mira', 'tomas'],
        bond: '共患难的搭档',
        views: [{ who: 'mira', sees: '逐渐信任' }],
        quote: '两人联手脱险',
        source: 'play',
        recordId: 'rec-play-dup',
        seq: 61,
        tick: tick(1, 9, 15),
      },
      {
        people: ['mira', 'tomas'],
        bond: '过命之交',
        views: [{ who: 'mira', sees: '完全信赖' }],
        quote: '玩家在面板确认',
        source: 'ui',
        recordId: 'rec-ui-1',
        seq: 70,
        tick: tick(1, 12, 0),
      },
    );

    const storyHist = buildRelationHistory(idx, 'mira', 'tomas', null, false, false);
    expect(storyHist.map((s) => [s.phase, s.source, s.bond])).toEqual([
      ['past', 'pack', '港口邻居'],
      ['past', 'play', '共患难的搭档'],
      ['now', 'ui', '过命之交'],
    ]);
    expect(storyHist[0].when).toBeNull();
    expect(storyHist[1].when).toContain('D1 09:00');
    expect(storyHist[1].why).toBe('两人联手脱险');
    expect(storyHist.some((s) => s.bond === '已被覆盖的旧判定')).toBe(false);

    // Test canonOnly spoiler gate: reset medic-ambush disposition so stage 1 is unreached future stage
    idx.state.dispositions.delete('medic-ambush');
    const canonNoSpoiler = buildRelationHistory(idx, 'mira', 'tomas', null, false, true);
    expect(canonNoSpoiler.map((s) => [s.phase, s.bond])).toEqual([['now', '港口邻居']]);
    expect(canonNoSpoiler.some((s) => s.phase === 'later' || s.bond === '生死挚友')).toBe(false);

    const canonWithSpoiler = buildRelationHistory(idx, 'mira', 'tomas', null, true, true);
    expect(canonWithSpoiler.map((s) => [s.phase, s.bond])).toEqual([
      ['now', '港口邻居'],
      ['later', '生死挚友'],
    ]);
    expect(canonWithSpoiler[1].why).toBe('伏击夜中冒死相救');

    // Removed relation does not emit a removed step or falsely mark phase:'now'
    idx.state.relations.push({
      people: ['mira', 'tomas'],
      bond: '',
      views: [],
      removed: true,
      quote: '',
      source: 'ui',
      recordId: 'rec-rm',
      seq: 80,
      tick: tick(1, 13, 0),
    });
    const afterRemoved = buildRelationHistory(idx, 'mira', 'tomas', null, false, false);
    expect(afterRemoved.some((s) => s.phase === 'now')).toBe(false);
  });

  it('netDetails 与 relationTimelineHtml 正确渲染阶段徽章、时间、来源、变更原因并严格转义 HTML', () => {
    const history: RelationHistoryStep[] = [
      { phase: 'past', source: 'pack', when: null, bond: '初识邻居' },
      { phase: 'past', source: 'play', when: 'D1 09:00', bond: '共患难 <script>x</script>', why: '理由 "a&b"' },
      { phase: 'now', source: 'ui', when: 'D2 10:00', bond: '生死搭档' },
      { phase: 'later', source: 'pack', when: '终局之战', bond: '分道扬镳', why: '立场冲突' },
    ];
    const rows: RelationsView['rows'] = [
      {
        ids: ['mira', 'tomas'],
        a: 'Mira',
        b: 'Tomas',
        state: 'now',
        source: 'ui',
        bond: '生死搭档',
        when: 'D2 10:00',
        history,
      },
    ];
    const net = makeNetwork(null, rows, netDefaults(), 1000, 600);
    const html = netDetails(net, net.nodes.find((n) => n.id === 'entity:mira')!);

    expect(html).toContain('class="cn-timeline"');
    expect(html).toContain('关系演变历程');
    expect(html).toContain('开局');
    expect(html).toContain('过往');
    expect(html).toContain('当前');
    expect(html).toContain('后续');
    expect(html).toContain('D1 09:00');
    expect(html).toContain('终局之战');
    expect(html).toContain('立场冲突');
    // Strict HTML escaping
    expect(html).toContain('共患难 &lt;script&gt;x&lt;/script&gt;');
    expect(html).toContain('理由 &quot;a&amp;b&quot;');
    expect(html).not.toContain('<script>');
    // Zero literal newlines inside .cn-bond (prevents white-space: pre-line empty gap above .cn-timeline)
    const bondInner = html.match(/<div class="cn-bond">([\s\S]*?)<\/div><\/div>$/)?.[1] ?? '';
    expect(bondInner).not.toContain('\n');

    // Single timeless initial step without why/later should NOT clutter detail panel with timeline
    expect(relationTimelineHtml([{ phase: 'now', source: 'pack', when: null, bond: '邻居' }])).toBe('');
  });
});
