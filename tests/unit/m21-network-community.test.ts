import { afterEach, describe, expect, it } from 'vitest';
import type { GraphData, RelationsView } from '../../src/core/ui/graph';
import { setLang } from '../../src/core/ui/i18n';
import {
  communityPairKey,
  makeNetwork,
  netDefaults,
  networkHtml,
  vertexEntityId,
  type NetworkCommunityOverlay,
} from '../../src/core/ui/network';

afterEach(() => {
  setLang('zh');
});

function extractNodeOpenTag(html: string, title: string): string {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(<g class="[^"]+"[^>]*>)\\s*<title>${escaped}(?: · [^<]*)?<\\/title>`);
  const m = re.exec(html);
  expect(m, `missing <g> for node "${title}"`).not.toBeNull();
  return m![1];
}

function extractEdgeClass(html: string, edgeIndex: number): string {
  const re = new RegExp(`<path class="([^"]+)" data-edge="${edgeIndex}"`);
  const m = re.exec(html);
  expect(m, `missing .cn-wire for data-edge="${edgeIndex}"`).not.toBeNull();
  return m![1];
}

function extractAuraClass(html: string, edgeIndex: number): string | null {
  const re = new RegExp(`<path class="([^"]+)" data-edge-aura="${edgeIndex}"`);
  return re.exec(html)?.[1] ?? null;
}

function makeSampleRows(): RelationsView['rows'] {
  return [
    // Community A (a1, a2, a3)
    { ids: ['a1', 'a2'], a: '甲一', b: '甲二', state: 'now', source: 'play', bond: '同盟骨干', when: null, player: true, playerId: 'a1' },
    { ids: ['a2', 'a3'], a: '甲二', b: '甲三', state: 'now', source: 'pack', bond: '直属下属', when: null },
    // Cross-community conflict bridge a1 <-> b1 (cover social bond) + parallel LinkedMind identity link!
    { ids: ['a1', 'b1'], a: '甲一', b: '乙一', state: 'now', source: 'play', bond: '公开宿敌', when: null, player: true, playerId: 'a1' },
    {
      ids: ['a1', 'b1'],
      a: '甲一',
      b: '乙一',
      state: 'now',
      source: 'pack',
      bond: '',
      when: null,
      identityLink: { mode: 'linked_mind', secrecy: 'public', knowerNames: [], note: '双面心念', source: 'pack' },
    },
    // Cross-community ally bridge a2 <-> b2
    { ids: ['a2', 'b2'], a: '甲二', b: '乙二', state: 'now', source: 'play', bond: '暗中协约', when: null },
    // Cross-community untagged bridge a3 <-> c1 (c1 unclustered)
    { ids: ['a3', 'c1'], a: '甲三', b: '散客', state: 'now', source: 'pack', bond: '港口往来', when: null },
    // Community B internal edge b1 <-> b2 (touches NO focused A member)
    { ids: ['b1', 'b2'], a: '乙一', b: '乙二', state: 'now', source: 'pack', bond: '商会同僚', when: null },
    // Community D unrelated edges d1 <-> d2 (social + SameBody identity link)
    { ids: ['d1', 'd2'], a: '丁一', b: '丁二', state: 'now', source: 'pack', bond: '旧友', when: null },
    {
      ids: ['d1', 'd2'],
      a: '丁一',
      b: '丁二',
      state: 'now',
      source: 'pack',
      bond: '',
      when: null,
      identityLink: { mode: 'same_body', secrecy: 'public', knowerNames: [], note: '表里同身', source: 'pack' },
    },
  ];
}

function makeBaseOverlay(): NetworkCommunityOverlay {
  return {
    hasCommunities: true,
    slotByEntity: new Map<string, number>([
      ['a1', 0],
      ['a2', 0],
      ['a3', 8], // wraps to slot 0
      ['b1', 2],
      ['b2', 10], // wraps to slot 2
      ['d1', -1], // wraps to slot 7
      ['d2', 7],
      // c1 intentionally omitted (unclustered)
    ]),
    communityByEntity: new Map<string, string>([
      ['a1', 'comm:harbor'],
      ['a2', 'comm:harbor'],
      ['a3', 'comm:harbor'],
      ['b1', 'comm:guild<"x">'],
      ['b2', 'comm:guild<"x">'],
      ['d1', 'comm:distant'],
      ['d2', 'comm:distant'],
    ]),
    focused: null,
  };
}

describe('M21 network community opt-in coloring & focus overlay', () => {
  it('defaults colorByCommunity to false and provides pure pair/entity helpers', () => {
    const defs = netDefaults();
    expect(defs.colorByCommunity).toBe(false);

    expect(communityPairKey('mira', 'tomas')).toBe('mira|tomas');
    expect(communityPairKey('tomas', 'mira')).toBe('mira|tomas');
    expect(communityPairKey('same', 'same')).toBe('same|same');

    expect(vertexEntityId({ id: 'entity:mira' })).toBe('mira');
    expect(vertexEntityId({ id: 'entity:rt.player.1' })).toBe('rt.player.1');
    expect(vertexEntityId({ id: 'event:ev1' })).toBeNull();
    expect(vertexEntityId({ id: 'arc:arc1' })).toBeNull();
    expect(vertexEntityId({ id: 'raw-id' })).toBeNull();
  });

  it('preserves 100% bit-for-bit parity in makeNetwork layout and networkHtml when community coloring/focus is off or absent', () => {
    const rows = makeSampleRows();
    const netOff = makeNetwork(null, rows, netDefaults(), 1200, 700);
    const netColorOpt = makeNetwork(null, rows, { ...netDefaults(), colorByCommunity: true }, 1200, 700);

    // Layout geometry, radii, degrees, and edges are 100% unchanged regardless of colorByCommunity
    expect(netColorOpt.width).toBe(netOff.width);
    expect(netColorOpt.height).toBe(netOff.height);
    expect(netColorOpt.nodes.map((v) => [v.id, v.degree, v.radius, v.x, v.y])).toEqual(
      netOff.nodes.map((v) => [v.id, v.degree, v.radius, v.x, v.y]),
    );
    expect(netColorOpt.edges.map((e) => [e.a.id, e.b.id, e.key, e.curve])).toEqual(
      netOff.edges.map((e) => [e.a.id, e.b.id, e.key, e.curve]),
    );

    // Large clustered layout (arrangeClustered) also remains 100% identical
    const bigRows: RelationsView['rows'] = [];
    for (let i = 0; i < 48; i++) {
      bigRows.push({
        ids: [`n${i}`, `n${(i + 1) % 48}`],
        a: `人${i}`,
        b: `人${(i + 1) % 48}`,
        state: 'now',
        source: 'pack',
        bond: '同伴',
        when: null,
      });
    }
    const bigOff = makeNetwork(null, bigRows, { ...netDefaults(), showAll: true }, 1280, 760);
    const bigOn = makeNetwork(null, bigRows, { ...netDefaults(), showAll: true, colorByCommunity: true }, 1280, 760);
    expect(bigOn.nodes.map((v) => [v.id, v.degree, v.radius, v.x, v.y])).toEqual(
      bigOff.nodes.map((v) => [v.id, v.degree, v.radius, v.x, v.y]),
    );

    // 3-arg networkHtml === omitted overlay === hasCommunities: false (even if maps are non-empty or colorByCommunity: true)
    const html3Arg = networkHtml(netOff, netDefaults(), true);
    const htmlUndef = networkHtml(netOff, netDefaults(), true, undefined);
    const noCommOverlay: NetworkCommunityOverlay = {
      ...makeBaseOverlay(),
      hasCommunities: false,
    };
    const htmlNoCommOff = networkHtml(netOff, netDefaults(), true, noCommOverlay);
    const htmlNoCommOn = networkHtml(netOff, { ...netDefaults(), colorByCommunity: true }, true, noCommOverlay);

    expect(htmlUndef).toBe(html3Arg);
    expect(htmlNoCommOff).toBe(html3Arg);
    expect(htmlNoCommOn).toBe(html3Arg);
    expect(html3Arg).not.toContain('data-layer="communityColor"');
    expect(html3Arg).not.toContain('cn-comm-s');
    expect(html3Arg).not.toContain('data-community=');
    expect(html3Arg).not.toContain('cn-comm-pill');

    // With hasCommunities: true and colorByCommunity: false, NO .cn-comm-s* or data-community is emitted on any .cn-node,
    // SVG is bit-for-bit identical, and sidebar shows unchecked communityColor toggle
    const htmlOptOff = networkHtml(netOff, netDefaults(), true, makeBaseOverlay());
    expect(htmlOptOff).not.toMatch(/cn-comm-s\d/);
    expect(htmlOptOff).not.toContain('data-community=');
    expect(htmlOptOff).not.toContain('cn-comm-focus');
    expect(htmlOptOff).not.toContain('cn-comm-pill');
    expect(htmlOptOff).toContain('data-layer="communityColor"');
    expect(htmlOptOff).not.toContain('data-layer="communityColor" checked');
    const svgBase = html3Arg.match(/<svg[\s\S]*?<\/svg>/)?.[0];
    const svgOptOff = htmlOptOff.match(/<svg[\s\S]*?<\/svg>/)?.[0];
    expect(svgOptOff).toBe(svgBase);

    // Non-people (worldline event) graph ignores communityOverlay completely -> 100% bit-for-bit identical
    const eventGraph: GraphData = {
      nodes: [
        {
          id: 'ev1',
          title: '开端',
          lane: 'SOFT',
          when: 'now',
          tick: 0,
          summary: '',
          refs: [{ id: 'a1', name: '甲一', type: 'Person', kind: 'Actor' }],
        },
      ],
      edges: [],
      nowTick: 0,
      arcs: [],
    };
    const evNet = makeNetwork(eventGraph, [], netDefaults(), 1000, 600);
    const evBase = networkHtml(evNet, netDefaults(), false);
    const evWithOverlay = networkHtml(evNet, { ...netDefaults(), colorByCommunity: true }, false, {
      ...makeBaseOverlay(),
      focused: { id: 'comm:harbor', name: '北港', colorIndex: 0, memberIds: new Set(['a1']) },
    });
    expect(evWithOverlay).toBe(evBase);
  });

  it('applies opt-in community slot classes and escaped data-community to clustered nodes only, and checks the sidebar toggle', () => {
    const rows = makeSampleRows();
    const opts = { ...netDefaults(), colorByCommunity: true };
    const net = makeNetwork(null, rows, opts, 1200, 700);
    const html = networkHtml(net, opts, true, makeBaseOverlay());

    // Sidebar toggle appears right after light and is checked
    expect(html).toContain('<input type="checkbox" data-layer="communityColor" checked>按社区着色</label>');
    expect(html.indexOf('data-layer="communityColor"')).toBeGreaterThan(html.indexOf('data-layer="light"'));

    // Member nodes get normalized slots 0..7 and escaped data-community
    const a1Tag = extractNodeOpenTag(html, '甲一');
    expect(a1Tag).toContain('cn-comm-s0');
    expect(a1Tag).toContain('data-community="comm:harbor"');
    expect(a1Tag).toContain('cn-player');
    expect(a1Tag).toContain('cn-has-id');

    const a3Tag = extractNodeOpenTag(html, '甲三');
    expect(a3Tag).toContain('cn-comm-s0'); // 8 % 8 === 0
    expect(a3Tag).toContain('data-community="comm:harbor"');

    const b1Tag = extractNodeOpenTag(html, '乙一');
    expect(b1Tag).toContain('cn-comm-s2');
    expect(b1Tag).toContain('data-community="comm:guild&lt;&quot;x&quot;&gt;"');

    const b2Tag = extractNodeOpenTag(html, '乙二');
    expect(b2Tag).toContain('cn-comm-s2'); // 10 % 8 === 2

    const d1Tag = extractNodeOpenTag(html, '丁一');
    expect(d1Tag).toContain('cn-comm-s7'); // ((-1 % 8) + 8) % 8 === 7
    expect(d1Tag).toContain('data-community="comm:distant"');

    // Unclustered node gets neither slot class nor data-community
    const c1Tag = extractNodeOpenTag(html, '散客');
    expect(c1Tag).not.toMatch(/cn-comm-s\d/);
    expect(c1Tag).not.toContain('data-community=');

    // Wire 1-to-1 invariant & English i18n check
    expect(html.match(/class="cn-wire /g) || []).toHaveLength(net.edges.length);
    setLang('en');
    const htmlEn = networkHtml(net, opts, true, makeBaseOverlay());
    expect(htmlEn).toContain('data-layer="communityColor" checked>Color by faction</label>');
  });

  it('renders focused community overlay with member ring, undimmed bridge partners, bridge classes, XSS-safe pill, and M15 identity invariants', () => {
    const rows = makeSampleRows();
    const opts = { ...netDefaults(), colorByCommunity: true };
    const net = makeNetwork(null, rows, opts, 1200, 700);
    const bridgeKindByPair = new Map<string, 'ally' | 'conflict'>([
      [communityPairKey('a1', 'b1'), 'conflict'],
      [communityPairKey('b2', 'a2'), 'ally'], // reversed order verifies canonical symmetry
    ]);
    const overlay: NetworkCommunityOverlay = {
      ...makeBaseOverlay(),
      focused: {
        id: 'comm:harbor&"1"',
        name: '北港<script>alert(1)</script> $& 联盟',
        colorIndex: 11, // wraps to slot 3
        memberIds: new Set(['a1', 'a2', 'a3']),
        bridgeKindByPair,
      },
    };
    const html = networkHtml(net, opts, true, overlay);

    // 1. Node focus / adjacency / dim rules
    for (const memberName of ['甲一', '甲二', '甲三']) {
      const tag = extractNodeOpenTag(html, memberName);
      expect(tag).toContain('cn-comm-focus');
      expect(tag).toContain('cn-comm-s0');
      expect(tag).not.toContain('cn-dim');
    }
    for (const partnerName of ['乙一', '乙二', '散客']) {
      const tag = extractNodeOpenTag(html, partnerName);
      expect(tag).not.toContain('cn-comm-focus');
      expect(tag).not.toContain('cn-dim');
    }
    for (const unrelatedName of ['丁一', '丁二']) {
      const tag = extractNodeOpenTag(html, unrelatedName);
      expect(tag).not.toContain('cn-comm-focus');
      expect(tag).toContain('cn-dim');
      expect(tag).toContain('cn-comm-s7');
    }

    // 2. Edge bridge / dim / identity-aura rules
    const findEdgeIdx = (eidA: string, eidB: string, key?: string) =>
      net.edges.findIndex((e) => {
        const pairMatch =
          (e.a.id === `entity:${eidA}` && e.b.id === `entity:${eidB}`) ||
          (e.a.id === `entity:${eidB}` && e.b.id === `entity:${eidA}`);
        return pairMatch && (key ? e.key === key : true);
      });

    // Intra-focused edges: undimmed, no bridge class
    const intra1 = findEdgeIdx('a1', 'a2', 'Bond');
    expect(extractEdgeClass(html, intra1)).not.toContain('cn-dim');
    expect(extractEdgeClass(html, intra1)).not.toContain('cn-bridge-');

    // Cross-community conflict social bond: gets cn-bridge-conflict, NOT cn-dim
    const conflictIdx = findEdgeIdx('a1', 'b1', 'Bond');
    expect(extractEdgeClass(html, conflictIdx)).toContain('cn-bridge-conflict');
    expect(extractEdgeClass(html, conflictIdx)).not.toContain('cn-dim');

    // Parallel cross-community LinkedMind identity edge: keeps identity styling (no cn-bridge-* override), NOT dimmed, aura NOT dimmed
    const crossIdIdx = findEdgeIdx('a1', 'b1', 'LinkedMind');
    expect(extractEdgeClass(html, crossIdIdx)).toContain('cn-LinkedMind');
    expect(extractEdgeClass(html, crossIdIdx)).not.toContain('cn-bridge-');
    expect(extractEdgeClass(html, crossIdIdx)).not.toContain('cn-dim');
    expect(extractAuraClass(html, crossIdIdx)).toBe('cn-wire-aura cn-LinkedMind');

    // Cross-community ally edge: gets cn-bridge-ally, NOT cn-dim
    const allyIdx = findEdgeIdx('a2', 'b2', 'Bond');
    expect(extractEdgeClass(html, allyIdx)).toContain('cn-bridge-ally');
    expect(extractEdgeClass(html, allyIdx)).not.toContain('cn-dim');

    // Cross-community untagged edge: no bridge class, NOT dimmed
    const untaggedIdx = findEdgeIdx('a3', 'c1', 'Bond');
    expect(extractEdgeClass(html, untaggedIdx)).not.toContain('cn-bridge-');
    expect(extractEdgeClass(html, untaggedIdx)).not.toContain('cn-dim');

    // Community B internal edge b1-b2 (between two adjacent non-members, touches NO focused member): dimmed!
    const bInternalIdx = findEdgeIdx('b1', 'b2', 'Bond');
    expect(extractEdgeClass(html, bInternalIdx)).toContain('cn-dim');

    // Unrelated d1-d2 social bond & SameBody identity edge: BOTH wire and aura dimmed!
    const dBondIdx = findEdgeIdx('d1', 'd2', 'Bond');
    expect(extractEdgeClass(html, dBondIdx)).toContain('cn-dim');
    const dIdIdx = findEdgeIdx('d1', 'd2', 'SameBody');
    expect(extractEdgeClass(html, dIdIdx)).toContain('cn-dim');
    expect(extractAuraClass(html, dIdIdx)).toBe('cn-wire-aura cn-SameBody cn-dim');

    // 3. Hard invariants: .cn-wire count === edges.length 1-to-1; .cn-wire-aura & .cn-has-id identity-only
    expect(html.match(/class="cn-wire /g) || []).toHaveLength(net.edges.length);
    const idEdgeCount = net.edges.filter((e) => e.key === 'SameBody' || e.key === 'LinkedMind').length;
    expect(html.match(/class="cn-wire-aura /g) || []).toHaveLength(idEdgeCount);
    expect(extractAuraClass(html, conflictIdx)).toBeNull();
    expect(extractAuraClass(html, allyIdx)).toBeNull();
    expect(extractNodeOpenTag(html, '甲二')).not.toContain('cn-has-id');
    expect(extractNodeOpenTag(html, '散客')).not.toContain('cn-has-id');

    // 4. Focused pill placement, slot normalization, XSS escaping, and clear button
    expect(html).not.toContain('<script>');
    expect(html).toContain('<div class="cn-comm-pill" data-slot="3" data-community-id="comm:harbor&amp;&quot;1&quot;">');
    expect(html).toContain('<span class="cn-comm-pill-text">已聚焦：北港&lt;script&gt;alert(1)&lt;/script&gt; $&amp; 联盟</span>');
    expect(html).toContain('class="cn-comm-pill-clear" data-act="clear-community-focus" title="清除聚焦" aria-label="清除聚焦"');
    const svgClosePos = html.indexOf('</svg>');
    const pillPos = html.indexOf('<div class="cn-comm-pill"');
    const zoomPos = html.indexOf('<div class="cn-zoom"');
    expect(pillPos).toBeGreaterThan(svgClosePos);
    expect(pillPos).toBeLessThan(zoomPos);

    // English pill text check
    setLang('en');
    const htmlEn = networkHtml(net, opts, true, overlay);
    expect(htmlEn).toContain('<span class="cn-comm-pill-text">Focused: 北港&lt;script&gt;alert(1)&lt;/script&gt; $&amp; 联盟</span>');
    expect(htmlEn).toContain('title="Clear focus" aria-label="Clear focus"');

    // Focusing works cleanly even when colorByCommunity is false (no .cn-comm-s* or data-community emitted)
    setLang('zh');
    const htmlFocusNoColor = networkHtml(net, netDefaults(), true, overlay);
    expect(htmlFocusNoColor).not.toMatch(/cn-comm-s\d/);
    expect(htmlFocusNoColor).not.toContain('data-community=');
    expect(extractNodeOpenTag(htmlFocusNoColor, '甲一')).toContain('cn-comm-focus');
    expect(extractNodeOpenTag(htmlFocusNoColor, '丁一')).toContain('cn-dim');
    expect(extractEdgeClass(htmlFocusNoColor, conflictIdx)).toContain('cn-bridge-conflict');
    expect(htmlFocusNoColor).toContain('class="cn-comm-pill"');
  });
});
