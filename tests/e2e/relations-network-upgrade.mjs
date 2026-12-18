// Dual-viewport (1440x900 desktop & 390x844 mobile) E2E verification for Phase 1:
// Relationship Network Upgrade (320-relation panoramic clustering, Obsidian hover/click focus,
// smooth vertex centering, story canon-base dashed overlay with strict anti-spoiler isolation,
// chronological relation evolution timeline, and two-tier pack empty-state guides).
// Zero real models, zero live host, zero persistence writes, zero game-specific hardcoding.
import { buildSync } from 'esbuild';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = createRequire(process.env.PLAYWRIGHT_PATH || import.meta.url)('playwright');
const SHOT_DIR =
  process.env.CE_SCREENSHOT_DIR ||
  resolve('C:/Users/13901/.gemini/antigravity/brain/74a9ffd7-b54b-422f-9c14-4a31309b575d/screenshots');
mkdirSync(SHOT_DIR, { recursive: true });

const demoPackJson = readFileSync(join(process.cwd(), 'examples', 'demo', 'demo.canon.json'), 'utf8');

const bundle = buildSync({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      import { GraphPanel } from './src/core/ui/graph';
      import { loadPinnedPack } from './src/core/domain/pack';
      import { pointTime } from './src/core/domain/time';
      import { reduce } from './src/core/domain/reducer';
      import { WorldIndex } from './src/core/domain/world-query';
      import { relationshipMap } from './src/core/runtime/relationship-map';

      const DEMO_BASE = ${demoPackJson};

      // Generic community names (zero game-specific hardcoding)
      const PREFIXES = ['灯塔', '渡口', '钟楼', '铁道', '书库', '商行', '船坞', '桥塔', '盐仓', '风车'];
      const ROLES = ['领航员', '守夜人', '书记官', '工匠', '信使', '勘探员', '司闸员', '药师', '画师', '水手', '观测员', '修表匠', '管事', '译员', '护卫', '见习生', '采珠人', '制图师', '验货官', '引路人'];

      function nameFor(i) {
        if (i === 0) return '林澈';
        const g = Math.floor(i / 20);
        const r = i % 20;
        const p = PREFIXES[g % PREFIXES.length];
        return p + ROLES[r] + (g >= PREFIXES.length ? String(g + 1) : '');
      }

      function buildLargeCastScenario() {
        // 220 distinct characters, 320 relations across 10+ natural communities & isolated pairs
        const rows = [];
        const seen = new Set();
        const addPair = (a, b, extra = {}) => {
          if (a === b) return;
          const key = a < b ? a + '|' + b : b + '|' + a;
          if (seen.has(key)) return;
          seen.add(key);
          rows.push({
            ids: ['p' + a, 'p' + b],
            a: nameFor(a),
            b: nameFor(b),
            state: 'now',
            source: 'pack',
            bond: extra.bond || ('同港协作者 ' + a + '-' + b),
            when: extra.when ?? null,
            ...(a === 0 || b === 0 ? { player: true, playerId: 'p0' } : {}),
            ...extra,
          });
        };

        // Featured multi-stage evolution history on hub p0 <-> p1 (with future spoiler stage)
        const hubHistoryFull = [
          { phase: 'past', source: 'pack', when: null, bond: '港口初识的陌生旅人', why: '开局仅在北岸渡口擦肩而过' },
          { phase: 'past', source: 'event', when: 'D1 09:30 · 雾港点灯', bond: '临时搭档', why: '暴风夜合力重新点亮北岸灯塔' },
          { phase: 'now', source: 'play', when: 'D3 18:10', bond: '托付密匙的生死挚友', why: '钟楼水闸危机中彼此掩护脱险' },
          { phase: 'later', source: 'pack', when: '终章 · 黎明航线决裂', bond: '理念分歧的宿敌', why: '围绕旧航道封锁令彻底决裂（剧透阶段）' },
        ];

        // Component 0: 6 hub communities of 20 nodes (0..119), bridged sparsely
        for (let c = 0; c < 6; c++) {
          const base = c * 20;
          const hub = base;
          for (let i = 1; i < 20; i++) {
            const extra = (hub === 0 && i === 1)
              ? {
                  bond: '托付密匙的生死挚友',
                  when: 'D3 18:10',
                  ab: { sees: '关键时刻永远可以托付后背的引航同伴。' },
                  ba: { sees: '冷静果决，总能在迷雾中找到出路。' },
                  together: '两人自雾港风暴起多次并肩破局。',
                  _fullHistory: hubHistoryFull,
                }
              : {};
            addPair(hub, base + i, extra);
          }
          for (let i = 1; i < 18; i += 2) addPair(base + i, base + i + 1);
          if (c > 0) addPair((c - 1) * 20 + 1, base + 2, { bond: '跨区联络渠道' });
        }

        // Component 1: 2 communities of 20 nodes (120..159)
        for (let c = 0; c < 2; c++) {
          const base = 120 + c * 20;
          for (let i = 1; i < 20; i++) addPair(base, base + i);
          for (let i = 1; i < 17; i += 2) addPair(base + i, base + i + 1);
        }
        addPair(121, 141, { bond: '远洋货运同盟' });

        // Component 2: 1 community of 20 nodes (160..179)
        for (let i = 1; i < 20; i++) addPair(160, 160 + i);
        for (let i = 1; i < 16; i += 2) addPair(160 + i, 160 + i + 1);

        // Components 3..22: 20 isolated pairs (180..219)
        for (let i = 180; i < 220; i += 2) addPair(i, i + 1, { bond: '独立商旅搭档' });

        // Top up intra-community edges to hit exactly 320 relations
        for (let c = 0; c < 6 && rows.length < 320; c++) {
          const base = c * 20;
          for (let i = 2; i < 19 && rows.length < 320; i += 2) addPair(base + i, base + i + 1);
        }
        for (let c = 0; c < 6 && rows.length < 320; c++) {
          const base = c * 20;
          for (let i = 1; i < 17 && rows.length < 320; i += 3) addPair(base + i, base + i + 2);
        }

        // Build real WorldIndex for Story + Canon Base Overlay + Strict Anti-Spoiler History tests!
        const packDef = structuredClone(DEMO_BASE);
        const src = packDef.sources[0].id;
        const tplPerson = packDef.entities.find((e) => e.kind === 'person');
        const baseAspects = tplPerson?.aspects?.combat_style ? { combat_style: structuredClone(tplPerson.aspects.combat_style) } : undefined;
        packDef.entities.push(
          { id: 'hero', name: '林澈', aliases: [], kind: 'person', static_description: '主角旅人。', ...(baseAspects ? { aspects: structuredClone(baseAspects) } : {}), source_refs: [src] },
          { id: 'su_lan', name: '苏澜', aliases: [], kind: 'person', static_description: '北岸灯塔守灯人。', ...(baseAspects ? { aspects: structuredClone(baseAspects) } : {}), source_refs: [src] },
          { id: 'chen_mo', name: '陈默', aliases: [], kind: 'person', static_description: '旧港船坞机械师。', ...(baseAspects ? { aspects: structuredClone(baseAspects) } : {}), source_refs: [src] },
          { id: 'zhou_yan', name: '周砚', aliases: [], kind: 'person', static_description: '灰塔书库书记官。', ...(baseAspects ? { aspects: structuredClone(baseAspects) } : {}), source_refs: [src] },
          { id: 'unseen_ghost', name: '未出场幽灵刺客', aliases: [], kind: 'person', static_description: '尚未登场的幕后人物。', ...(baseAspects ? { aspects: structuredClone(baseAspects) } : {}), source_refs: [src] },
        );
        const tplEv = structuredClone(packDef.events.find((e) => e.classification === 'SOFT') || packDef.events[0]);
        packDef.events.push({
          ...tplEv,
          id: 'ev_final_betrayal',
          title: '终局密室背叛',
          classification: 'SOFT',
          summary: '尚未发生的未来高剧透事件。',
          entity_ids: ['su_lan', 'chen_mo'],
          location_ids: [],
          canonical_effects: [],
          outcomes: [],
        });
        const arc = packDef.arcs.find((a) => a.id === tplEv.arc_id);
        if (arc) arc.event_ids.push('ev_final_betrayal');
        packDef.relations = [
          {
            people: ['su_lan', 'chen_mo'],
            stages: [
              {
                from_event: null,
                bond: '同属北岸守夜团的旧识搭档',
                why: '开局即共同值守北岸航道',
                views: [
                  { who: 'su_lan', sees: '陈默修船手艺可靠。' },
                  { who: 'chen_mo', sees: '苏澜掌灯从不误时。' },
                ],
                together: '两人守望北岸已逾五年。',
              },
              {
                from_event: 'ev_final_betrayal',
                bond: '因遗失海图反目成仇',
                why: '未来剧透：终局密室背叛后决裂',
                views: [{ who: 'su_lan', sees: '绝不再信任陈默。' }],
              },
            ],
            source_refs: [src],
          },
          {
            people: ['chen_mo', 'zhou_yan'],
            stages: [
              {
                from_event: null,
                bond: '书库修缮委托人与工匠',
                why: '原作开局长期合作修缮潮汐钟',
                views: [{ who: 'chen_mo', sees: '周砚保管着最老的齿轮图纸。' }],
              },
            ],
            source_refs: [src],
          },
          {
            // Should NOT override hero<->su_lan story change!
            people: ['hero', 'su_lan'],
            stages: [
              {
                from_event: null,
                bond: '原作开局陌生旅人',
                why: '开局互不相识',
                views: [],
              },
            ],
            source_refs: [src],
          },
          {
            // Involves unappeared character unseen_ghost -> MUST NEVER appear on overlay!
            people: ['su_lan', 'unseen_ghost'],
            stages: [
              {
                from_event: null,
                bond: '暗中监视与被监视（未出场剧透）',
                why: '未出场人物关系绝不可泄露',
                views: [],
              },
            ],
            source_refs: [src],
          },
        ];

        const loaded = loadPinnedPack(packDef);
        const records = [
          {
            recordId: 'rec_1',
            sequence: 1,
            kind: 'relation',
            storyTime: pointTime(180),
            sourceRefs: [],
            factsSetOrUnset: [],
            eventOccurrenceIds: [],
            visibility: { mode: 'public', knower_ids: [] },
            summary: '林澈与苏澜成为并肩调查搭档',
            evidenceKind: 'direct',
            relations: [
              {
                people: ['hero', 'su_lan'],
                bond: '并肩追查雾港异动的搭档',
                views: [{ who: 'hero', sees: '苏澜总能在浓雾中指明方向。' }],
                quote: '北岸灯塔夜谈后正式结伴',
                source: 'play',
              },
            ],
          },
          {
            recordId: 'rec_2',
            sequence: 2,
            kind: 'relation',
            storyTime: pointTime(420),
            sourceRefs: [],
            factsSetOrUnset: [],
            eventOccurrenceIds: [],
            visibility: { mode: 'public', knower_ids: [] },
            summary: '林澈与苏澜升级为生死挚友',
            evidenceKind: 'direct',
            relations: [
              {
                people: ['hero', 'su_lan'],
                bond: '互托灯塔密匙的生死挚友',
                views: [{ who: 'hero', sees: '已可托付全部秘密。' }],
                quote: '共同守住北岸闸门后互换密匙',
                source: 'play',
              },
            ],
          },
          {
            recordId: 'rec_3',
            sequence: 3,
            kind: 'relation',
            storyTime: pointTime(300),
            sourceRefs: [],
            factsSetOrUnset: [],
            eventOccurrenceIds: [],
            visibility: { mode: 'public', knower_ids: [] },
            summary: '林澈委托陈默修理罗盘',
            evidenceKind: 'direct',
            relations: [
              {
                people: ['hero', 'chen_mo'],
                bond: '船坞常客与修械师',
                views: [{ who: 'hero', sees: '陈默说话直爽但极讲信用。' }],
                quote: '替林澈连夜修好了黄铜潮汐罗盘',
                source: 'play',
              },
            ],
          },
          {
            recordId: 'rec_4',
            sequence: 4,
            kind: 'relation',
            storyTime: pointTime(360),
            sourceRefs: [],
            factsSetOrUnset: [],
            eventOccurrenceIds: [],
            visibility: { mode: 'public', knower_ids: [] },
            summary: '林澈向周砚借阅旧航志',
            evidenceKind: 'direct',
            relations: [
              {
                people: ['hero', 'zhou_yan'],
                bond: '书库借阅同好',
                views: [{ who: 'hero', sees: '周砚对旧港掌故了如指掌。' }],
                quote: '借出了失传的潮汐航道手抄本',
                source: 'play',
              },
            ],
          },
        ];
        const state = reduce(loaded, records);
        const worldIndex = new WorldIndex(loaded, state);

        const minimalGraph = {
          nodes: [
            { id: 'ev1', tick: 180, when: 'D1 03:00', title: '北岸夜谈', summary: '林澈与苏澜在灯塔会面。', lane: 'RUNTIME', status: 'runtime' },
          ],
          edges: [],
          arcs: [],
          nowTick: 480,
          origin: { y: 2040, m: 3, d: 1 },
        };

        return { largePackRows: rows, worldIndex, minimalGraph, origin: { y: 2040, m: 3, d: 1 } };
      }

      window.__mountRelationsScenario = (mode) => {
        if (window.__panel) {
          window.__panel.toggle(false);
          window.__panel.el?.remove();
        }
        window.__callbacks = { atlas: 0, checkup: 0 };
        window.__spoilers = false;

        if (mode === 'large') {
          const sc = buildLargeCastScenario();
          const panel = new GraphPanel(
            () => ({
              current: sc.minimalGraph,
              pack: sc.minimalGraph,
              spoilers: window.__spoilers,
            }),
            (v) => { window.__spoilers = v; panel.refresh(); },
            async () => undefined,
            () => [],
            () => ({ now: [], changes: [], hidden: 0 }),
            () => ({ people: [], hidden: 0 }),
            (spoilers, scope, includeCanonBase) => {
              if (scope === 'canon') {
                return {
                  rows: sc.largePackRows.map((r) => {
                    if (!r._fullHistory) return r;
                    const hist = spoilers ? r._fullHistory : r._fullHistory.filter((s) => s.phase !== 'later');
                    const { _fullHistory, ...rest } = r;
                    return { ...rest, history: hist };
                  }),
                  hidden: spoilers ? 0 : 1,
                };
              }
              return relationshipMap(sc.worldIndex, scope, spoilers, 'hero', sc.origin, undefined, [], !!includeCanonBase);
            },
          );
          panel.onOpenAtlas = () => { window.__callbacks.atlas++; };
          panel.onOpenCheckup = () => { window.__callbacks.checkup++; };
          window.__panel = panel;
          panel.openAt({ mode: 'pack', panel: 'relations' });
          return;
        }

        if (mode === 'empty-unsynced' || mode === 'empty-old-atlas') {
          const hasPackContent = mode === 'empty-old-atlas';
          const emptyGraph = { nodes: [], edges: [], arcs: [], nowTick: 0, origin: { y: 2040, m: 3, d: 1 } };
          const populatedPackGraph = {
            nodes: [{ id: 'p_ev1', tick: 120, when: 'D1 02:00', title: '开港仪式', summary: '旧版解析仅提取了事件未提取关系', lane: 'SOFT' }],
            edges: [],
            arcs: [],
            nowTick: 120,
            origin: { y: 2040, m: 3, d: 1 },
          };
          const panel = new GraphPanel(
            () => ({
              current: emptyGraph,
              pack: hasPackContent ? populatedPackGraph : emptyGraph,
              spoilers: true,
            }),
            () => {},
            async () => undefined,
            () => [],
            () => ({ now: [], changes: [], hidden: 0 }),
            () => ({ people: hasPackContent ? [{ name: '苏澜', brief: { source: 'pack', appearances: 0 }, versions: [] }] : [], hidden: 0 }),
            () => ({ rows: [], hidden: 0 }),
          );
          panel.onOpenAtlas = () => { window.__callbacks.atlas++; };
          panel.onOpenCheckup = () => { window.__callbacks.checkup++; };
          window.__panel = panel;
          panel.openAt({ mode: 'pack', panel: 'relations' });
        }
      };
    `,
  },
  write: false,
  bundle: true,
  platform: 'browser',
}).outputFiles[0].text;

const browser = await chromium.launch({ headless: true });

async function settle(page) {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
}

async function assertNoOverflow(page, label) {
  const info = await page.evaluate(() => {
    const panel = document.querySelector('.canon-graph-panel');
    if (!panel) return { missing: true };
    const offenders = [];
    for (const sel of ['.canon-graph-panel', '.cg-bar', '.cn-bar', '.cg-detail', '.cg-empty-guide']) {
      for (const el of panel.querySelectorAll(sel)) {
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        if (el.scrollWidth > el.clientWidth + 2) {
          offenders.push({ sel, sw: Math.round(el.scrollWidth), cw: Math.round(el.clientWidth) });
        }
      }
    }
    const clippedBtns = [];
    const pr = panel.getBoundingClientRect();
    for (const btn of panel.querySelectorAll('.cg-bar button, .cg-bar label, .cn-bar button, .cg-empty-actions button')) {
      const r = btn.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (r.left < pr.left - 2 || r.right > pr.right + 2 || r.bottom > pr.bottom + 2) {
        clippedBtns.push({ text: btn.textContent?.trim(), right: Math.round(r.right), panelRight: Math.round(pr.right) });
      }
    }
    return { missing: false, offenders, clippedBtns };
  });
  assert.equal(info.missing, false, `${label}: missing .canon-graph-panel`);
  assert.deepEqual(info.offenders, [], `${label}: horizontal overflow detected: ${JSON.stringify(info.offenders)}`);
  assert.deepEqual(info.clippedBtns, [], `${label}: clipped buttons detected: ${JSON.stringify(info.clippedBtns)}`);
}

try {
  // =========================================================================
  // PART 1: Desktop (1440x900) — 320 relations, clustering, Obsidian focus,
  //         smooth centering, timeline + spoiler guard, story canon-base overlay
  // =========================================================================
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.setDefaultTimeout(6000);
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.route('**/*', (r) =>
      r.fulfill({
        contentType: 'text/html',
        body: '<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#0d1320;font-family:"Microsoft YaHei",sans-serif}</style>',
      }),
    );
    await page.goto('http://relations.test/');
    await page.addStyleTag({ path: 'style.css' });
    await page.addScriptTag({ content: bundle });
    await page.evaluate(() => window.__mountRelationsScenario('large'));
    await settle(page);

    // 1. Default Paged View on 320 relations
    assert.equal(await page.locator('[data-act="net-paged"]').getAttribute('aria-pressed'), 'true', 'default must be paged');
    assert.equal(await page.locator('[data-act="net-show-all"]').getAttribute('aria-pressed'), 'false');
    assert.match(await page.locator('[data-act="net-paged"]').innerText(), /分页\s*\((16|24)\)/);
    assert.match(await page.locator('[data-act="net-show-all"]').innerText(), /显示全部\s*\(共 320 条\)/);
    const pagedEdgeCount = await page.locator('.cn-wire').count();
    assert.ok(pagedEdgeCount === 16 || pagedEdgeCount === 24, `expected 16 or 24 paged edges at 1440px, got ${pagedEdgeCount}`);
    assert.equal(await page.locator('.cn-pagination').isVisible(), true, 'pagination visible in paged mode');
    await assertNoOverflow(page, 'desktop-paged-320');
    await page.screenshot({ path: resolve(SHOT_DIR, 'r4-01-paged-320-desktop.png') });

    // 2. Switch to Show All (320 relations / 220 characters) — Panoramic Clustering
    await page.locator('[data-act="net-show-all"]').click();
    await settle(page);
    assert.equal(await page.locator('[data-act="net-show-all"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('.cn-work').getAttribute('data-large'), 'true');
    assert.equal(await page.locator('.cn-work').getAttribute('data-show-all'), 'true');
    assert.equal(await page.locator('.cn-pagination').count(), 0, 'pagination must hide when pages <= 1');

    const clusterMetrics = await page.evaluate(() => {
      const nodes = [...document.querySelectorAll('.cn-node')].map((el) => {
        const m = /translate\(([-\d.]+)\s+([-\d.]+)\)/.exec(el.getAttribute('transform') || '');
        return {
          idx: Number(el.dataset.vertex),
          title: el.querySelector('title')?.textContent || '',
          x: m ? Number(m[1]) : NaN,
          y: m ? Number(m[2]) : NaN,
        };
      });
      const edges = [...document.querySelectorAll('.cn-wire')];
      const baseOpacities = edges.slice(0, 20).map((e) => Number(getComputedStyle(e).opacity));
      const allFinite = nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y));
      // Verify it is NOT a rigid grid: distinct rounded X buckets should be high (organic clusters)
      const xBuckets = new Set(nodes.map((n) => Math.round(n.x / 20))).size;
      const yBuckets = new Set(nodes.map((n) => Math.round(n.y / 20))).size;
      // Measure edge length vs random pair length to confirm real clustering
      const wireLengths = edges.map((e) => {
        const m = /M([-\d.]+)\s+([-\d.]+)\s+L([-\d.]+)\s+([-\d.]+)/.exec(e.getAttribute('d') || '');
        return m ? Math.hypot(Number(m[3]) - Number(m[1]), Number(m[4]) - Number(m[2])) : 0;
      });
      const meanEdge = wireLengths.reduce((s, v) => s + v, 0) / Math.max(1, wireLengths.length);
      let pairSum = 0, pairCnt = 0;
      for (let i = 0; i < nodes.length; i += 4) {
        for (let j = i + 4; j < nodes.length; j += 4) {
          pairSum += Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y);
          pairCnt++;
        }
      }
      const meanPair = pairSum / Math.max(1, pairCnt);
      return {
        nodeCount: nodes.length,
        edgeCount: edges.length,
        allFinite,
        xBuckets,
        yBuckets,
        meanEdge: Math.round(meanEdge),
        meanPair: Math.round(meanPair),
        maxBaseOpacity: Math.max(...baseOpacities),
      };
    });
    assert.equal(clusterMetrics.nodeCount, 220, `expected 220 nodes, got ${clusterMetrics.nodeCount}`);
    assert.equal(clusterMetrics.edgeCount, 320, `expected 320 edges, got ${clusterMetrics.edgeCount}`);
    assert.equal(clusterMetrics.allFinite, true, 'zero NaN coordinates');
    assert.ok(clusterMetrics.xBuckets > 25 && clusterMetrics.yBuckets > 25, `must be organic clusters, not rigid grid (${clusterMetrics.xBuckets}x${clusterMetrics.yBuckets})`);
    assert.ok(clusterMetrics.meanEdge < clusterMetrics.meanPair * 0.45, `connected edges (${clusterMetrics.meanEdge}) must be much shorter than global pairs (${clusterMetrics.meanPair})`);
    assert.ok(clusterMetrics.maxBaseOpacity <= 0.22, `largeGraph background wires must be dimmed (<=0.22), got ${clusterMetrics.maxBaseOpacity}`);
    await assertNoOverflow(page, 'desktop-showall-320');
    await page.screenshot({ path: resolve(SHOT_DIR, 'r4-02-showall-320-clusters-desktop.png') });

    // 3. Obsidian Hover Focus + Click Focus + Evolution Timeline (Spoiler OFF vs ON) + Smooth Centering
    const hubNode = page.locator('.cn-node').filter({ hasText: '林澈' }).first();
    const hubBox = await hubNode.locator('.cn-hit').boundingBox();
    assert.ok(hubBox, 'hub node must have bounding box');
    await page.mouse.move(hubBox.x + hubBox.width / 2, hubBox.y + hubBox.height / 2);
    await settle(page);
    const hoverInfo = await page.evaluate(() => ({
      selected: document.querySelectorAll('.cn-node.cn-selected').length,
      hlWires: document.querySelectorAll('.cn-wire.cn-highlight').length,
      dimNodes: document.querySelectorAll('.cn-node.cn-dim').length,
      dimWires: document.querySelectorAll('.cn-wire.cn-dim').length,
      hlOpacity: Number(getComputedStyle(document.querySelector('.cn-wire.cn-highlight')).opacity),
      dimWireOpacity: Number(getComputedStyle(document.querySelector('.cn-wire.cn-dim')).opacity),
    }));
    assert.equal(hoverInfo.selected, 1, 'hover must select 1 node');
    assert.ok(hoverInfo.hlWires >= 15, `hub hover must highlight neighbors, got ${hoverInfo.hlWires}`);
    assert.ok(hoverInfo.dimNodes > 150, `hover must dim unrelated nodes, got ${hoverInfo.dimNodes}`);
    assert.ok(hoverInfo.hlOpacity >= 0.9, `highlighted wire must be bright, got ${hoverInfo.hlOpacity}`);
    assert.ok(hoverInfo.dimWireOpacity <= 0.1, `dimmed wire must fade (<=0.10), got ${hoverInfo.dimWireOpacity}`);

    // Move away -> restores clean un-dimmed state
    await page.mouse.move(8, 8);
    await settle(page);
    assert.equal(await page.locator('.cn-node.cn-dim').count(), 0, 'leaving node must clear dimming');

    // Click hub with spoilers OFF -> detail opens, timeline shows past/now but HIDES future spoiler!
    await hubNode.click();
    await settle(page);
    const detailNoSpoiler = await page.locator('.cg-detail').innerText();
    assert.match(detailNoSpoiler, /关系演变历程/);
    assert.match(detailNoSpoiler, /港口初识的陌生旅人/);
    assert.match(detailNoSpoiler, /托付密匙的生死挚友/);
    assert.doesNotMatch(detailNoSpoiler, /理念分歧的宿敌/, 'spoilers=false MUST strictly hide future stage');

    // Enable spoilers -> future stage ('后续' / dashed .cn-tl-later) now appears!
    await page.locator('.cg-spoil').check();
    await settle(page);
    await page.locator('.cn-node').filter({ hasText: '林澈' }).first().click();
    await settle(page);
    const detailWithSpoiler = await page.locator('.cg-detail').innerText();
    assert.match(detailWithSpoiler, /关系演变历程/);
    assert.match(detailWithSpoiler, /后续/);
    assert.match(detailWithSpoiler, /理念分歧的宿敌/, 'spoilers=true must reveal future stage');
    assert.ok((await page.locator('.cg-detail .cn-tl-later').count()) >= 1);

    // Click related character inside detail -> smooth centerVertex at readable zoom!
    const vbBefore = await page.evaluate(() => {
      const svg = document.querySelector('.cn-svg');
      const [x, y, w, h] = (svg.getAttribute('viewBox') || '').split(/\s+/).map(Number);
      return { w, cw: svg.clientWidth };
    });
    await page.locator('.cg-detail .cn-linked button[data-vertex]').first().click();
    await settle(page);
    const vbAfter = await page.evaluate(() => {
      const svg = document.querySelector('.cn-svg');
      const [x, y, w, h] = (svg.getAttribute('viewBox') || '').split(/\s+/).map(Number);
      return { x, y, w, h, cw: svg.clientWidth, scale: w / svg.clientWidth };
    });
    assert.ok(vbBefore.w / vbBefore.cw > 2.0, `panoramic viewBox before click should be wide, got ${(vbBefore.w / vbBefore.cw).toFixed(2)}`);
    assert.ok(vbAfter.scale <= 1.30, `clicking related node in detail must zoom smoothly to readable scale (<=1.30), got ${vbAfter.scale.toFixed(2)}`);
    await assertNoOverflow(page, 'desktop-obsidian-focus-timeline');
    await page.screenshot({ path: resolve(SHOT_DIR, 'r4-03-obsidian-focus-timeline-desktop.png') });

    // Search a character name in .cg-q -> centers smoothly on target
    await page.locator('.cg-detail [data-act="back"]').click();
    await settle(page);
    await page.locator('.cg-q').fill('渡口领航员');
    await page.waitForTimeout(260);
    await settle(page);
    assert.equal(await page.locator('.cn-node.cn-selected').count(), 1, 'name search must highlight & focus matched vertex');
    await page.locator('.cg-q').fill('');
    await page.waitForTimeout(260);
    await settle(page);

    // 4. Story Relations (本局) — Baseline vs Canon Base Overlay (real WorldIndex + relationshipMap!)
    await page.locator('[data-mode="current"]').click();
    await settle(page);
    // Reset spoilers off for real anti-spoiler check
    await page.evaluate(() => { window.__spoilers = false; });

    assert.equal(await page.locator('.cn-canon-base').isVisible(), true, 'canon-base overlay checkbox must appear in current/story relations');
    assert.equal(await page.locator('.cn-canon-base').isChecked(), false, 'canon-base overlay must default OFF');
    assert.equal(await page.locator('.cn-wire.cn-PackBase').count(), 0, 'no PackBase wires when unchecked');
    const storyBaseNodes = await page.locator('.cn-node').evaluateAll((els) => els.map((e) => e.querySelector('title')?.textContent || ''));
    assert.equal(storyBaseNodes.length, 4, `expected 4 appeared characters (林澈,苏澜,陈默,周砚), got ${storyBaseNodes}`);
    assert.equal(storyBaseNodes.some((t) => t.includes('未出场幽灵刺客')), false);
    await assertNoOverflow(page, 'desktop-story-base');
    await page.screenshot({ path: resolve(SHOT_DIR, 'r4-04a-story-base-desktop.png') });

    // Toggle canon-base overlay ON -> adds dashed PackBase links ONLY between appeared NPCs, ZERO unappeared characters!
    await page.locator('.cn-canon-base').check();
    await settle(page);
    const overlayInfo = await page.evaluate(() => {
      const titles = [...document.querySelectorAll('.cn-node')].map((e) => e.querySelector('title')?.textContent || '');
      const packWires = [...document.querySelectorAll('.cn-wire.cn-PackBase')];
      const dashes = packWires.map((w) => getComputedStyle(w).strokeDasharray);
      return { titles, packWireCount: packWires.length, dashes };
    });
    assert.equal(overlayInfo.titles.length, 4, `overlay must NEVER add unappeared characters, got ${overlayInfo.titles}`);
    assert.equal(overlayInfo.titles.some((t) => t.includes('未出场幽灵刺客')), false, 'unappeared character leaked!');
    assert.equal(overlayInfo.packWireCount, 2, `expected 2 dashed PackBase edges (苏澜-陈默, 陈默-周砚), got ${overlayInfo.packWireCount}`);
    assert.ok(overlayInfo.dashes.every((d) => d && d !== 'none'), `PackBase wires must be dashed, got ${overlayInfo.dashes}`);

    // Click 苏澜 -> detail shows story bond (NOT overwritten by pack!), overlaid 原作基础 bond to 陈默, and ZERO future spoilers!
    await page.locator('.cn-node').filter({ hasText: '苏澜' }).first().click();
    await settle(page);
    const suDetail = await page.locator('.cg-detail').innerText();
    assert.match(suDetail, /互托灯塔密匙的生死挚友/, 'story relation must NOT be overwritten by pack base');
    assert.match(suDetail, /原作基础/, 'overlaid NPC tie must display 原作基础 label');
    assert.match(suDetail, /同属北岸守夜团的旧识搭档/);
    assert.match(suDetail, /关系演变历程/, 'story relation with 2+ steps must render evolution timeline');
    assert.match(suDetail, /2040-03-01 03:00/, 'timeline must show formatted timestamp, never NaN');
    assert.doesNotMatch(suDetail, /NaN/, 'timeline must never contain NaN');
    assert.doesNotMatch(suDetail, /反目成仇/, 'overlay MUST NEVER leak future spoiler stage');
    assert.doesNotMatch(suDetail, /未出场幽灵刺客/, 'detail MUST NEVER leak unappeared character');
    await assertNoOverflow(page, 'desktop-story-overlay');
    await page.screenshot({ path: resolve(SHOT_DIR, 'r4-04b-story-canon-overlay-desktop.png') });

    // Also verify Table view shows .cn-overlay-badge and collapsible .cn-timeline-fold!
    await page.locator('.cg-detail [data-act="back"]').click();
    await settle(page);
    await page.locator('[data-act="classic"]').click();
    await settle(page);
    assert.ok((await page.locator('.cg-relations .cn-overlay-badge').count()) >= 2, 'table view must show 原作基础 badge on overlaid rows');
    assert.ok((await page.locator('.cg-relations .cn-timeline-fold').count()) >= 1, 'table view must render collapsible relation evolution fold');
    await page.locator('.cg-relations .cn-timeline-fold summary').first().click();
    await settle(page);
    assert.match(await page.locator('.cg-relations .cn-timeline-fold').first().innerText(), /并肩追查雾港异动的搭档/);

    // 5. Pack Empty-State Guides (Both Variants + Callback Assertions)
    await page.evaluate(() => window.__mountRelationsScenario('empty-unsynced'));
    await settle(page);
    assert.equal(await page.locator('.cg-empty-guide').isVisible(), true);
    assert.equal(await page.locator('[data-act="open-checkup"]').count(), 1, 'unsynced empty pack must show Checkup button');
    assert.equal(await page.locator('[data-act="open-atlas"]').count(), 1, 'unsynced empty pack must show Atlas button');
    await assertNoOverflow(page, 'desktop-empty-unsynced');
    await page.screenshot({ path: resolve(SHOT_DIR, 'r4-05a-empty-unsynced-desktop.png') });
    await page.locator('[data-act="open-checkup"]').click();
    await page.locator('[data-act="open-atlas"]').click();
    assert.deepEqual(await page.evaluate(() => window.__callbacks), { atlas: 1, checkup: 1 });

    await page.evaluate(() => window.__mountRelationsScenario('empty-old-atlas'));
    await settle(page);
    assert.equal(await page.locator('.cg-empty-guide').isVisible(), true);
    assert.equal(await page.locator('[data-act="open-checkup"]').count(), 0, 'old-atlas 0-relations pack must NOT show unsynced Checkup button');
    assert.equal(await page.locator('[data-act="open-atlas"]').count(), 1, 'old-atlas 0-relations pack must show Atlas button');
    await assertNoOverflow(page, 'desktop-empty-old-atlas');
    await page.screenshot({ path: resolve(SHOT_DIR, 'r4-05b-empty-old-atlas-desktop.png') });
    await page.locator('[data-act="open-atlas"]').click();
    assert.deepEqual(await page.evaluate(() => window.__callbacks), { atlas: 1, checkup: 0 });

    assert.deepEqual(errors, [], `desktop pageerrors: ${errors.join('; ')}`);
    await page.close();
  }

  // =========================================================================
  // PART 2: Mobile (390x844) — Default paged (8), Show All, Story Overlay,
  //         Detail Timeline, Zero Overflow & Zero Clipped Buttons
  // =========================================================================
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const errors = [];
    page.setDefaultTimeout(6000);
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.route('**/*', (r) =>
      r.fulfill({
        contentType: 'text/html',
        body: '<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#0d1320;font-family:"Microsoft YaHei",sans-serif}</style>',
      }),
    );
    await page.goto('http://relations.test/');
    await page.addStyleTag({ path: 'style.css' });
    await page.addScriptTag({ content: bundle });
    await page.evaluate(() => window.__mountRelationsScenario('large'));
    await settle(page);

    // Default paged (8) on 390px mobile
    assert.equal(await page.locator('[data-act="net-paged"]').getAttribute('aria-pressed'), 'true');
    assert.match(await page.locator('[data-act="net-paged"]').innerText(), /分页\s*\(8\)/);
    await assertNoOverflow(page, 'mobile-paged-8');

    // Switch to Show All (320) on mobile
    await page.locator('[data-act="net-show-all"]').tap();
    await settle(page);
    assert.equal(await page.locator('.cn-work').getAttribute('data-show-all'), 'true');
    assert.equal(await page.locator('.cn-pagination').count(), 0);
    await assertNoOverflow(page, 'mobile-showall-320');
    await page.screenshot({ path: resolve(SHOT_DIR, 'r4-06-showall-mobile.png') });

    // Switch to Story -> Check Canon Base Overlay -> Tap 苏澜 -> Full-screen detail with Timeline
    await page.locator('[data-mode="current"]').tap();
    await settle(page);
    await page.locator('.cn-canon-base').check();
    await settle(page);
    assert.equal(await page.locator('.cn-wire.cn-PackBase').count(), 2, 'mobile story overlay must render 2 dashed PackBase wires');
    await assertNoOverflow(page, 'mobile-story-overlay');

    await page.locator('.cn-node').filter({ hasText: '苏澜' }).first().tap();
    await settle(page);
    const mobileDetail = await page.locator('.cg-detail').innerText();
    assert.match(mobileDetail, /关系演变历程/);
    assert.match(mobileDetail, /原作基础/);
    assert.doesNotMatch(mobileDetail, /NaN/);
    assert.doesNotMatch(mobileDetail, /未出场幽灵刺客/);
    await assertNoOverflow(page, 'mobile-detail-timeline');
    await page.screenshot({ path: resolve(SHOT_DIR, 'r4-07-story-overlay-timeline-mobile.png') });

    assert.deepEqual(errors, [], `mobile pageerrors: ${errors.join('; ')}`);
    await page.close();
  }

  console.log('relations-network-upgrade ok · 320-relation panoramic clustering, Obsidian hover/click focus, smooth centering, story canon-base dashed overlay + zero spoiler leak, evolution timeline, two-tier empty guides (desktop 1440x900 + mobile 390x844, 8 screenshots saved)');
} finally {
  await browser.close();
}
