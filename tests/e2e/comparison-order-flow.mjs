// Synthetic dual-viewport (1440x900 desktop & 390x844 mobile) E2E verification for
// Worldline Scheme A: 2D Order-Flow causal graph, sparse calendar guide & 0-cost local guesses.
// Zero real models, zero live host, zero persistence writes, zero game-specific hardcoding.
import { buildSync } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = createRequire(process.env.PLAYWRIGHT_PATH || import.meta.url)('playwright');
const SHOT_DIR = process.env.CE_SCREENSHOT_DIR || resolve('C:/Users/13901/.gemini/antigravity/brain/74a9ffd7-b54b-422f-9c14-4a31309b575d/screenshots');
mkdirSync(SHOT_DIR, { recursive: true });

const bundle = buildSync({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      import { GraphPanel } from './src/core/ui/graph';

      const CHAPTERS = [
        '序章 · 边境霜港',
        '第一卷 · 铁道迷雾',
        '第二卷 · 灰塔旧档',
        '第三卷 · 钟楼暗潮',
        '第四卷 · 潮汐之约',
        '终卷 · 黎明航线',
      ];

      function buildSparseStressScenario() {
        const TOTAL_SCENES = 274;
        const START_IDX = 45; // scenes 1..45 before, 46..51 done, scene 52 next
        const AT_IDX = 51;
        // 5 distinct past scenes (phase: done) with realistic multi-clue phrasing for 0-cost local guess matching
        const guessAnchors = {
          46: { title: '霜港风车码头交接红铜航牌', summary: '守港老匠在霜港风车码头验明红铜航牌，并交付雾港灯油清册与夜航旗语。' },
          47: { title: '北岸灯塔清点信号灯油', summary: '引航员与守灯人在北岸灯塔逐箱清点信号灯油，同时校对浅滩浮标坐标。' },
          48: { title: '旧铁道货运站查获加密账册', summary: '侦察队在旧铁道货运站查获港口关税加密账册，记录了走私盐船停靠名录。' },
          49: { title: '南港渡口缔结夜航护航协定', summary: '商队代表与引航公会在南港渡口缔结夜航护航协定，约定三声雾角为号。' },
          50: { title: '灰塔旧档书库寻获钟楼铜匙', summary: '旅人在灰塔旧档地下书库寻获开启旧钟楼水闸的黄铜密匙与潮汐图卷。' },
        };

        const scenes = Array.from({ length: TOTAL_SCENES }, (_, i) => {
          const rank = i + 1;
          const chapter = CHAPTERS[Math.min(CHAPTERS.length - 1, Math.floor(i / 46))];
          const custom = guessAnchors[i];
          const phase = i < START_IDX ? 'before' : i < AT_IDX ? 'done' : i === AT_IDX ? 'next' : 'pending';
          return {
            id: 'ref:' + i,
            rank,
            chapter,
            phase,
            title: custom ? custom.title : (chapter.split(' · ')[1] + '事件 ' + rank),
            caption: '第 ' + rank + ' 幕',
            summary: custom
              ? custom.summary
              : ('第 ' + rank + ' 幕主线推进记录：各方围绕' + chapter.split(' · ')[1] + '展开调查与周旋。'),
            source: '主线编年卷 · #' + rank,
          };
        });

        // Build 194 genuine causal enables edges: short edges, branching fan-outs, and long-span cross-scene edges.
        const edges = [];
        const seen = new Set();
        const addEdge = (a, b, note) => {
          if (a < 0 || b >= TOTAL_SCENES || a === b) return;
          const k = a + '->' + b;
          if (seen.has(k)) return;
          seen.add(k);
          edges.push({ from: 'ref:' + a, to: 'ref:' + b, kind: 'enables', note });
        };

        // Explicit showcase edges around the active frontier (scene 52 = ref:51)
        addEdge(49, 50, 'AI 推定因果 · 抵达北岸');
        addEdge(50, 51, '手动指定前因 · 密匙线索');
        addEdge(51, 52, 'AI 推定因果 · 潜入钟楼');
        addEdge(51, 53, 'AI 推定因果 · 分路排查');
        addEdge(51, 54, 'AI 推定因果 · 追查货运站');
        addEdge(48, 56, 'AI 推定因果 · 跨幕伏笔（8幕跨度）');
        addEdge(51, 61, 'AI 推定因果 · 跨幕呼应（10幕跨度）');
        addEdge(51, 140, 'AI 推定因果 · 远期伏笔（89幕超长跨度）');
        addEdge(52, 57, 'AI 推定因果 · 渡口护航条件');
        addEdge(54, 60, 'AI 推定因果 · 账册引发对质');

        // Fill up to exactly 194 causal edges across the 274 scenes with varied structure
        for (let i = 0; i < TOTAL_SCENES - 1 && edges.length < 194; i++) {
          if (i % 2 === 0) addEdge(i, i + 1, 'AI 推定因果 · 顺承');
          if (edges.length < 194 && i % 5 === 0 && i + 2 < TOTAL_SCENES) addEdge(i, i + 2, 'AI 推定因果 · 分支');
          if (edges.length < 194 && i % 9 === 0 && i + 7 < TOTAL_SCENES) addEdge(i, i + 7, 'AI 推定因果 · 跨幕回响');
        }

        const sideScenes = [
          { id: 'ref:side1', title: '支线 · 旧船坞修缮', summary: '不应当出现在顺位因果流上轨', caption: '支线' },
          { id: 'ref:side2', title: '支线 · 港口庆典筹备', summary: '独立支线不占上轨纵向空间', caption: '支线' },
        ];

        const pack = {
          arcs: [],
          nowTick: 9200,
          origin: { y: 2040, m: 3, d: 1 },
          // Only 2 fixed-date nodes => sparse calendar top track (<= 3)
          nodes: [
            { id: 'fixed_open', tick: 480, when: '2040-03-01 08:00 (D1)', title: '霜港冬雾开航礼', summary: '固定日期开篇仪式', lane: 'HARD' },
            { id: 'fixed_pact', tick: 7200, when: '2040-03-06 00:00 (D6)', title: '灯塔熄灯戒严令', summary: '固定日期戒严节点', lane: 'HARD' },
          ],
          edges: [{ from: 'fixed_open', to: 'fixed_pact', kind: 'enables' }],
          order: { start: START_IDX, at: AT_IDX, scenes },
          overview: {
            lanes: [
              { side: 'pack', id: 'order', title: '顺位', nodes: scenes },
              { side: 'pack', id: 'side', title: '支线', nodes: sideScenes },
            ],
            edges,
          },
        };

        // 229 playthrough events including 5 keyword-overlapping events for 0-cost local guesses
        const playNodes = Array.from({ length: 229 }, (_, idx) => {
          const tick = 500 + idx * 38;
          let title = '本局行程记录 #' + (idx + 1);
          let summary = '旅人在港口街区收集日常补给与见闻，序号 ' + (idx + 1) + '。';
          if (idx === 210) {
            title = '于霜港风车码头领回红铜航牌';
            summary = '旅人会见守港老匠，在霜港风车码头收下红铜航牌、雾港灯油清册与夜航旗语。';
          } else if (idx === 215) {
            title = '登北岸灯塔复核信号灯油';
            summary = '陪同引航员与守灯人登上北岸灯塔，核对信号灯油库存并记录浅滩浮标坐标。';
          } else if (idx === 220) {
            title = '夜探旧铁道货运站截获加密账册';
            summary = '随侦察队潜入旧铁道货运站，带出港口关税加密账册与走私盐船停靠名录。';
          } else if (idx === 224) {
            title = '在南港渡口签下夜航护航协定';
            summary = '见证商队代表同引航公会在南港渡口签署夜航护航协定，确立三声雾角联络方式。';
          } else if (idx === 227) {
            title = '深入灰塔旧档书库取出钟楼铜匙';
            summary = '在灰塔旧档地下书库找到旧钟楼水闸黄铜密匙，并一并收妥潮汐图卷。';
          }
          return {
            id: 'ev_' + idx,
            tick,
            when: 'D' + (Math.floor(tick / 1440) + 1) + ' ' + String(Math.floor((tick % 1440) / 60)).padStart(2, '0') + ':' + String(tick % 60).padStart(2, '0'),
            title,
            summary,
            lane: 'RUNTIME',
            status: 'runtime',
          };
        });

        const current = {
          nodes: playNodes,
          edges: [
            { from: 'ev_210', to: 'ev_215', kind: 'cause' },
            { from: 'ev_215', to: 'ev_220', kind: 'cause' },
            { from: 'ev_220', to: 'ev_224', kind: 'cause' },
            { from: 'ev_224', to: 'ev_227', kind: 'cause' },
          ],
          arcs: [],
          nowTick: 9200,
          origin: pack.origin,
        };

        return { pack, current, marks: [] };
      }

      function buildTraditionalCardScenario() {
        const scenes = Array.from({ length: 20 }, (_, i) => ({
          id: 'ref:t' + i,
          rank: i + 1,
          phase: i < 5 ? 'done' : i === 5 ? 'next' : 'pending',
          title: '常规章节事件 ' + (i + 1),
          caption: '第 ' + (i + 1) + ' 幕',
          summary: '传统固定日期剧本第 ' + (i + 1) + ' 幕。',
          source: '剧本 #' + (i + 1),
        }));
        const pack = {
          arcs: [],
          nowTick: 3200,
          origin: { y: 2040, m: 5, d: 1 },
          // 8 fixed-date nodes (> 3) => must remain on calendar view by default
          nodes: Array.from({ length: 8 }, (_, i) => ({
            id: 'cal_' + i,
            tick: 480 + i * 480,
            when: 'D' + (Math.floor((480 + i * 480) / 1440) + 1),
            title: '固定日程事件 ' + (i + 1),
            summary: '按日历排程推进的传统事件 ' + (i + 1),
            lane: i % 2 === 0 ? 'HARD' : 'SOFT',
          })),
          edges: [
            { from: 'cal_0', to: 'cal_1', kind: 'enables' },
            { from: 'cal_1', to: 'cal_2', kind: 'enables' },
          ],
          order: { start: 0, at: 5, scenes },
          overview: { lanes: [{ side: 'pack', id: 'order', title: '顺位', nodes: scenes }], edges: [] },
        };
        const current = {
          nodes: Array.from({ length: 6 }, (_, i) => ({
            id: 'cur_' + i,
            tick: 520 + i * 480,
            when: 'D' + (Math.floor((520 + i * 480) / 1440) + 1),
            title: '本局经历 ' + (i + 1),
            summary: '玩家实际经历 ' + (i + 1),
            lane: 'RUNTIME',
            status: 'runtime',
          })),
          edges: [{ from: 'cur_0', to: 'cur_1', kind: 'cause' }],
          arcs: [],
          nowTick: 3200,
          origin: pack.origin,
        };
        return { pack, current, marks: [] };
      }

      window.__mountScenario = (kind) => {
        if (window.__panel) {
          window.__panel.toggle(false);
          window.__panel.el?.remove();
        }
        const data = kind === 'traditional' ? buildTraditionalCardScenario() : buildSparseStressScenario();
        window.__calls = [];
        window.__reads = 0;
        window.__snapshot = () => JSON.stringify([data.pack, data.current, data.marks]);
        const panel = new GraphPanel(
          () => ({ pack: data.pack, current: data.current, spoilers: true }),
          () => {},
          async (...args) => window.__calls.push(args),
        );
        panel.alignmentEditor = {
          read: () => { window.__reads++; return data.marks; },
          save: async (...args) => window.__calls.push(args),
        };
        window.__panel = panel;
        panel.toggle(true);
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

async function assertNoHorizontalOverflow(page, label) {
  const info = await page.evaluate(() => {
    const panel = document.querySelector('.canon-graph-panel');
    if (!panel) return { missing: true };
    const offenders = [];
    for (const sel of ['.canon-graph-panel', '.cg-compare-bar', '.cg-track-title', '.cg-sparse-guide']) {
      for (const el of panel.querySelectorAll(sel)) {
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        if (el.scrollWidth > el.clientWidth + 2) {
          offenders.push({ sel, sw: Math.round(el.scrollWidth), cw: Math.round(el.clientWidth) });
        }
      }
    }
    return { missing: false, offenders };
  });
  assert.equal(info.missing, false, `${label}: missing .canon-graph-panel`);
  assert.deepEqual(info.offenders, [], `${label}: horizontal overflow detected`);
}

async function assertGuideNotClipped(page, label) {
  const info = await page.evaluate(() => {
    const space = document.querySelector('[data-track="pack"] .cg-track-space');
    const guide = document.querySelector('.cg-sparse-guide');
    if (!space || !guide) return { missing: true };
    const sr = space.getBoundingClientRect();
    const gr = guide.getBoundingClientRect();
    const clipped = [];
    for (const btn of guide.querySelectorAll('button')) {
      const br = btn.getBoundingClientRect();
      if (br.top < sr.top - 1 || br.bottom > sr.bottom + 1 || br.left < sr.left - 1 || br.right > sr.right + 1) {
        clipped.push({
          text: btn.textContent?.trim(),
          btn: { top: Math.round(br.top), bottom: Math.round(br.bottom) },
          space: { top: Math.round(sr.top), bottom: Math.round(sr.bottom) },
        });
      }
    }
    return {
      missing: false,
      guideOverflowY: gr.bottom > sr.bottom + 1 || gr.top < sr.top - 1,
      clipped,
    };
  });
  assert.equal(info.missing, false, `${label}: missing sparse guide or track space`);
  assert.deepEqual(info.clipped, [], `${label}: .cg-sparse-guide buttons clipped outside .cg-track-space: ${JSON.stringify(info.clipped)}`);
  assert.equal(info.guideOverflowY, false, `${label}: .cg-sparse-guide overflows .cg-track-space vertically`);
}

async function getTrackViewBoxX(page, track) {
  return page.evaluate((t) => {
    const svg = document.querySelector(`[data-track="${t}"] svg`);
    if (!svg) return null;
    const vb = (svg.getAttribute('viewBox') || '').trim().split(/\s+/).map(Number);
    return Number.isFinite(vb[0]) ? vb[0] : null;
  }, track);
}

try {
  // =========================================================================
  // PART 1: Desktop (1440x900) — Sparse 274-scene stress card
  // =========================================================================
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.setDefaultTimeout(5000);
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.route('**/*', (r) =>
      r.fulfill({
        contentType: 'text/html',
        body: '<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#0d1320;font-family:"Microsoft YaHei",sans-serif}</style>',
      }),
    );
    await page.goto('http://orderflow.test/');
    await page.addStyleTag({ path: 'style.css' });
    await page.addScriptTag({ content: bundle });
    await page.evaluate(() => window.__mountScenario('sparse'));
    await settle(page);

    const baselineSnap = await page.evaluate(() => window.__snapshot());

    // Enter Compare -> Map: must auto-default to order-flow
    await page.locator('[data-act="compare"]').click();
    await settle(page);
    await page.locator('.cg-pages [data-act="map"]').click();
    await settle(page);

    assert.equal(await page.locator('[data-compare-view="order-flow"]').getAttribute('aria-pressed'), 'true', 'sparse card must default to order-flow');
    assert.equal(await page.locator('[data-compare-view="calendar"]').getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('.cg-story-strip').count(), 0, 'duplicate .cg-story-strip must be hidden in order-flow');
    assert.equal(await page.locator('[data-split="story"]').count(), 0, 'duplicate [data-split="story"] must be hidden in order-flow');
    assert.equal(await page.locator('[data-id="order:ref:side1"]').count(), 0, 'side-line scenes must not appear in main order-flow');

    // Verify 2D multi-row card layout, zero card overlaps, next scene centered & visible
    const layoutMetrics = await page.evaluate(() => {
      const topSvg = document.querySelector('[data-track="pack"] svg');
      const nodes = [...topSvg.querySelectorAll('.cg-node')].map((g) => {
        const r = g.getBoundingClientRect();
        return { id: g.dataset.id, cls: g.getAttribute('class') || '', x: r.x, y: r.y, w: r.width, h: r.height };
      });
      const svgRect = topSvg.getBoundingClientRect();
      const ys = new Set(nodes.map((n) => Math.round(n.y / 10) * 10));
      let overlaps = 0;
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i], b = nodes[j];
          if (a.x < b.x + b.w - 2 && a.x + a.w > b.x + 2 && a.y < b.y + b.h - 2 && a.y + a.h > b.y + 2) overlaps++;
        }
      }
      const nextNode = nodes.find((n) => n.cls.includes('cg-of-phase-next'));
      const nextInView = !!nextNode && nextNode.x >= svgRect.left - 5 && nextNode.x + nextNode.w <= svgRect.right + 5;
      const ticks = topSvg.querySelectorAll('.cg-of-tick').length;
      const longEdges = [...topSvg.querySelectorAll('.cg-edge.cg-edge-long')];
      const dimmedOpacities = longEdges.map((el) => Number(getComputedStyle(el).opacity));
      const ultraLongDrawn = !!topSvg.querySelector('.cg-edge[data-from="order:ref:51"][data-to="order:ref:140"]');
      return {
        nodeCount: nodes.length,
        rowBuckets: ys.size,
        overlaps,
        nextInView,
        ticks,
        longEdgeCount: longEdges.length,
        dimmedOpacities,
        ultraLongDrawn,
      };
    });
    assert.ok(layoutMetrics.nodeCount >= 6, `expected >= 6 visible cards, got ${layoutMetrics.nodeCount}`);
    assert.ok(layoutMetrics.rowBuckets >= 2, `expected multi-row 2D layout (>= 2 rows), got ${layoutMetrics.rowBuckets}`);
    assert.equal(layoutMetrics.overlaps, 0, 'cards must never overlap');
    assert.equal(layoutMetrics.nextInView, true, 'next scene (scene 52) must be centered in initial viewport');
    assert.ok(layoutMetrics.ticks >= 2, 'order-flow rank ticks must render');
    assert.ok(layoutMetrics.longEdgeCount >= 1, 'long-span edges near viewport must render');
    assert.ok(layoutMetrics.dimmedOpacities.every((op) => op <= 0.25), `long-span edges must be dimmed at rest, got ${layoutMetrics.dimmedOpacities}`);
    assert.equal(layoutMetrics.ultraLongDrawn, false, 'ultra-long unfocused edge (>2.5x viewport) must be clipped at rest');
    await assertNoHorizontalOverflow(page, 'desktop-order-flow-default');

    // Screenshot 1: Desktop smart-default order-flow
    await page.screenshot({ path: resolve(SHOT_DIR, '01-order-flow-default-desktop.png') });

    // Independent horizontal panning check (drag top canvas, verify bottom viewBox.x unchanged; vice versa)
    const topBox = await page.locator('[data-track="pack"] svg').boundingBox();
    const botBox = await page.locator('[data-track="play"] svg').boundingBox();
    const topX0 = await getTrackViewBoxX(page, 'pack');
    const botX0 = await getTrackViewBoxX(page, 'play');
    await page.mouse.move(topBox.x + topBox.width / 2, topBox.y + topBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(topBox.x + topBox.width / 2 - 140, topBox.y + topBox.height / 2, { steps: 5 });
    await page.mouse.up();
    await settle(page);
    const topX1 = await getTrackViewBoxX(page, 'pack');
    const botX1 = await getTrackViewBoxX(page, 'play');
    assert.ok(Math.abs(topX1 - topX0) > 50, `dragging top track must pan top X (${topX0} -> ${topX1})`);
    assert.ok(Math.abs(botX1 - botX0) < 1, `dragging top track must NOT pan bottom X (${botX0} -> ${botX1})`);

    await page.mouse.move(botBox.x + botBox.width / 2, botBox.y + botBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(botBox.x + botBox.width / 2 + 120, botBox.y + botBox.height / 2, { steps: 5 });
    await page.mouse.up();
    await settle(page);
    const topX2 = await getTrackViewBoxX(page, 'pack');
    const botX2 = await getTrackViewBoxX(page, 'play');
    assert.ok(Math.abs(botX2 - botX1) > 40, `dragging bottom track must pan bottom X (${botX1} -> ${botX2})`);
    assert.ok(Math.abs(topX2 - topX1) < 1, `dragging bottom track must NOT pan top X (${topX1} -> ${topX2})`);

    // Return to next scene via inline button
    await page.locator('[data-of="next"]').click();
    await settle(page);

    // Click scene 52 (order:ref:51) -> lights up long-span edges (including ultra-long ref:51->ref:140) & opens detail
    await page.locator('[data-track="pack"] .cg-node[data-id="order:ref:51"]').click();
    await settle(page);
    const hlMetrics = await page.evaluate(() => {
      const topSvg = document.querySelector('[data-track="pack"] svg');
      const hlLong = [...topSvg.querySelectorAll('.cg-edge.cg-edge-long.cg-hl')];
      const opacities = hlLong.map((el) => Number(getComputedStyle(el).opacity));
      const ultraLit = !!topSvg.querySelector('.cg-edge.cg-edge-long.cg-hl[data-from="order:ref:51"][data-to="order:ref:140"]');
      const detail = document.querySelector('.cg-detail');
      return {
        hlLongCount: hlLong.length,
        opacities,
        ultraLit,
        detailVisible: !!detail && !detail.hidden,
        detailText: detail?.innerText || '',
        relatedCount: detail?.querySelectorAll('[data-related^="order:"]').length || 0,
      };
    });
    assert.ok(hlMetrics.hlLongCount >= 2, `selecting ref:51 must highlight its long-span edges, got ${hlMetrics.hlLongCount}`);
    assert.ok(hlMetrics.opacities.every((op) => op >= 0.9), `highlighted long-span edges must be bright, got ${hlMetrics.opacities}`);
    assert.equal(hlMetrics.ultraLit, true, 'ultra-long edge ref:51->ref:140 must render & light up when ref:51 is focused');
    assert.equal(hlMetrics.detailVisible, true);
    assert.match(hlMetrics.detailText, /第 52 幕/);
    assert.ok(hlMetrics.relatedCount >= 4, 'detail drawer must expose prev/next + cause/effect links');

    // Screenshot 2: Desktop long-span edge highlight + detail drawer
    await page.screenshot({ path: resolve(SHOT_DIR, '02-order-flow-long-edge-highlight-desktop.png') });

    // Inline jump-to-rank test (jump to 120, then back to next)
    await page.locator('.cg-detail [data-act="back"]').click();
    await settle(page);
    await page.locator('.cg-of-rank-input').fill('120');
    await page.locator('[data-of="jump"]').click();
    await settle(page);
    assert.equal(await page.locator('[data-track="pack"] .cg-node[data-id="order:ref:119"]').count(), 1, 'jump to rank 120 must center scene 120');
    await page.locator('[data-of="next"]').click();
    await settle(page);

    // Enable 0-cost local guesses in order-flow -> dashed cards, bidirectional highlight, ZERO causal edge pollution
    const edgesBeforeGuess = await page.locator('[data-track="pack"] .cg-of-stats').innerText();
    await page.locator('[data-compare-guess]').check();
    await settle(page);
    const guessStats = await page.locator('[data-track="pack"] .cg-of-stats').innerText();
    assert.match(guessStats, /含本地推测 \d+ 处/, `title stats must report local guesses: ${guessStats}`);
    assert.equal(
      edgesBeforeGuess.match(/因果边 (\d+) 条/)?.[1],
      guessStats.match(/因果边 (\d+) 条/)?.[1],
      'local guesses must NEVER alter causal edge count',
    );
    const guessNode = page.locator('[data-track="pack"] .cg-node.cg-projected-guess').first();
    assert.ok((await guessNode.count()) >= 1, 'dashed .cg-projected-guess node must appear in order-flow');
    const dashArray = await guessNode.locator('rect').first().evaluate((el) => getComputedStyle(el).strokeDasharray);
    assert.ok(dashArray && dashArray !== 'none', `guess node must have dashed border, got ${dashArray}`);

    // Click paired guess node -> lights both tracks & opens detail
    await guessNode.click();
    await settle(page);
    assert.ok((await page.locator('.cg-node.cg-pair-lit').count()) >= 2, 'clicking paired guess card must highlight both top and bottom tracks');
    assert.match(await page.locator('.cg-detail').innerText(), /本地推测/);
    await assertNoHorizontalOverflow(page, 'desktop-order-flow-guesses');

    // Screenshot 3: Desktop order-flow with 0-cost local guesses + bidirectional highlight
    await page.screenshot({ path: resolve(SHOT_DIR, '03-order-flow-guesses-desktop.png') });

    // Verify ZERO mutation of pack/current/marks & ZERO save calls
    assert.equal(await page.evaluate(() => window.__snapshot()), baselineSnap, 'local guesses must NEVER mutate source data');
    assert.deepEqual(await page.evaluate(() => window.__calls), [], 'local guesses must NEVER trigger persistence writes');

    // Switch guesses OFF, switch to Calendar view -> verify sparse adaptive compact + non-blocking guide
    await page.locator('.cg-detail [data-act="back"]').click();
    await settle(page);
    await page.locator('[data-compare-guess]').uncheck();
    await settle(page);
    await page.locator('[data-compare-view="calendar"]').click();
    await settle(page);
    assert.equal(await page.locator('.cg-split.cg-pack-sparse').count(), 1, 'sparse calendar must add .cg-pack-sparse');
    assert.equal(await page.locator('.cg-sparse-guide').isVisible(), true, '.cg-sparse-guide must be visible');
    const guideText = await page.locator('.cg-sparse-guide').innerText();
    assert.match(guideText, /切到顺位因果流/);
    assert.match(guideText, /开启本地推测.*0 费用/);
    assert.match(guideText, /去总览核对剧情/);
    await assertNoHorizontalOverflow(page, 'desktop-calendar-sparse');
    await assertGuideNotClipped(page, 'desktop-calendar-sparse');

    // Screenshot 4: Desktop calendar sparse guide
    await page.screenshot({ path: resolve(SHOT_DIR, '04-calendar-sparse-guide-desktop.png') });

    // Click "开启本地推测" inside sparse guide -> verify dashed guess nodes appear in calendar with 0 edges touching guesses
    await page.locator('.cg-sparse-guide [data-sg-act="toggle-guess"]').click();
    await settle(page);
    assert.equal(await page.locator('[data-compare-guess]').isChecked(), true);
    const calGuessInfo = await page.evaluate(() => {
      const topSvg = document.querySelector('[data-track="pack"] svg');
      const guesses = [...topSvg.querySelectorAll('.cg-node.cg-projected-guess')].map((g) => g.dataset.id);
      const guessSet = new Set(guesses);
      const pollutedEdges = [...topSvg.querySelectorAll('.cg-edge')].filter(
        (e) => guessSet.has(e.dataset.from) || guessSet.has(e.dataset.to),
      ).length;
      return { guessCount: guesses.length, pollutedEdges };
    });
    assert.ok(calGuessInfo.guessCount >= 1, 'calendar guess toggle must reveal dashed guess nodes');
    assert.equal(calGuessInfo.pollutedEdges, 0, 'calendar guesses must have ZERO causal or precedes edges');

    // Screenshot 5: Single-view Pack -> Causal Map (must render 2D order-flow, NOT blank canvas)
    await page.locator('[data-mode="pack"]').click();
    await settle(page);
    await page.locator('.cg-pages [data-act="map"]').click();
    await settle(page);
    assert.equal(await page.locator('.cg-empty').count(), 0, 'pack-only map must NOT be empty');
    assert.equal(await page.locator('.cg-story-strip').count(), 0, 'pack-only order-flow must hide duplicate .cg-story-strip');
    assert.ok((await page.locator('.cg-svg .cg-node').count()) >= 6, 'pack-only order-flow must render 2D cards');
    await page.screenshot({ path: resolve(SHOT_DIR, '05-pack-only-order-flow-desktop.png') });

    assert.equal(await page.evaluate(() => window.__snapshot()), baselineSnap);
    assert.deepEqual(await page.evaluate(() => window.__calls), []);
    assert.deepEqual(errors, [], `desktop sparse pageerrors: ${errors.join('; ')}`);
    await page.close();
  }

  // =========================================================================
  // PART 2: Mobile (390x844) — Order-Flow touch drag, guesses & Calendar sparse
  // =========================================================================
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const errors = [];
    page.setDefaultTimeout(5000);
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.route('**/*', (r) =>
      r.fulfill({
        contentType: 'text/html',
        body: '<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#0d1320;font-family:"Microsoft YaHei",sans-serif}</style>',
      }),
    );
    await page.goto('http://orderflow.test/');
    await page.addStyleTag({ path: 'style.css' });
    await page.addScriptTag({ content: bundle });
    await page.evaluate(() => window.__mountScenario('sparse'));
    await settle(page);

    await page.locator('[data-act="compare"]').tap();
    await settle(page);
    await page.locator('.cg-pages [data-act="map"]').tap();
    await settle(page);

    assert.equal(await page.locator('[data-compare-view="order-flow"]').getAttribute('aria-pressed'), 'true');
    await assertNoHorizontalOverflow(page, 'mobile-order-flow-initial');

    // Touch targets >= 36px on 390px mobile
    const smallButtons = await page.evaluate(() => {
      const bad = [];
      for (const el of document.querySelectorAll('.cg-compare-bar button, .cg-compare-guess, .cg-of-btn, .cg-of-rank-input')) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && r.height < 35) bad.push({ text: el.textContent?.trim(), h: Math.round(r.height) });
      }
      return bad;
    });
    assert.deepEqual(smallButtons, [], `mobile touch targets below 36px: ${JSON.stringify(smallButtons)}`);

    // Real single-finger touch drag on top canvas & bottom canvas independently via CDP
    const cdp = await page.context().newCDPSession(page);
    const touchDrag = async (box, dx) => {
      const cx = Math.round(box.x + box.width / 2);
      const cy = Math.round(box.y + box.height / 2);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy }] });
      for (let s = 1; s <= 4; s++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: Math.round(cx + (dx * s) / 4), y: cy }] });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await settle(page);
    };
    const mTopBox = await page.locator('[data-track="pack"] svg').boundingBox();
    const mBotBox = await page.locator('[data-track="play"] svg').boundingBox();
    const mTop0 = await getTrackViewBoxX(page, 'pack');
    const mBot0 = await getTrackViewBoxX(page, 'play');
    await touchDrag(mTopBox, -110);
    const mTop1 = await getTrackViewBoxX(page, 'pack');
    const mBot1 = await getTrackViewBoxX(page, 'play');
    assert.ok(Math.abs(mTop1 - mTop0) > 40, `mobile top touch drag must pan top track (${mTop0} -> ${mTop1})`);
    assert.ok(Math.abs(mBot1 - mBot0) < 1, `mobile top touch drag must NOT move bottom track (${mBot0} -> ${mBot1})`);

    await touchDrag(mBotBox, 95);
    const mTop2 = await getTrackViewBoxX(page, 'pack');
    const mBot2 = await getTrackViewBoxX(page, 'play');
    assert.ok(Math.abs(mBot2 - mBot1) > 35, `mobile bottom touch drag must pan bottom track (${mBot1} -> ${mBot2})`);
    assert.ok(Math.abs(mTop2 - mTop1) < 1, `mobile bottom touch drag must NOT move top track (${mTop1} -> ${mTop2})`);
    await cdp.detach();

    // Return to next & toggle guesses ON on mobile
    await page.locator('[data-of="next"]').tap();
    await settle(page);
    await page.locator('[data-compare-guess]').check();
    await settle(page);
    await assertNoHorizontalOverflow(page, 'mobile-order-flow-guesses');

    // Screenshot 6: Mobile 390x844 order-flow with guesses enabled
    await page.screenshot({ path: resolve(SHOT_DIR, '06-order-flow-mobile.png') });

    // Switch guesses OFF & switch to calendar sparse on mobile
    await page.locator('[data-compare-guess]').uncheck();
    await settle(page);
    await page.locator('[data-compare-view="calendar"]').tap();
    await settle(page);
    assert.equal(await page.locator('.cg-split.cg-pack-sparse').count(), 1);
    assert.equal(await page.locator('.cg-sparse-guide').isVisible(), true);
    await assertNoHorizontalOverflow(page, 'mobile-calendar-sparse');
    await assertGuideNotClipped(page, 'mobile-calendar-sparse');

    // Screenshot 7: Mobile 390x844 calendar sparse view
    await page.screenshot({ path: resolve(SHOT_DIR, '07-calendar-sparse-mobile.png') });

    assert.deepEqual(errors, [], `mobile pageerrors: ${errors.join('; ')}`);
    await page.close();
  }

  // =========================================================================
  // PART 3: Desktop (1440x900) — Traditional multi-date card stays on calendar
  // =========================================================================
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.setDefaultTimeout(5000);
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.route('**/*', (r) =>
      r.fulfill({
        contentType: 'text/html',
        body: '<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#0d1320;font-family:"Microsoft YaHei",sans-serif}</style>',
      }),
    );
    await page.goto('http://orderflow.test/');
    await page.addStyleTag({ path: 'style.css' });
    await page.addScriptTag({ content: bundle });
    await page.evaluate(() => window.__mountScenario('traditional'));
    await settle(page);

    await page.locator('[data-act="compare"]').click();
    await settle(page);
    await page.locator('.cg-pages [data-act="map"]').click();
    await settle(page);

    assert.equal(await page.locator('[data-compare-view="calendar"]').getAttribute('aria-pressed'), 'true', 'traditional card (8 fixed dates) must default to calendar');
    assert.equal(await page.locator('[data-compare-view="order-flow"]').getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('.cg-split.cg-pack-sparse').count(), 0, 'traditional card must NOT trigger sparse guide');
    assert.ok((await page.locator('.cg-story-strip').count()) === 1, 'traditional calendar view retains story strip');
    await assertNoHorizontalOverflow(page, 'desktop-traditional-calendar');

    // Screenshot 8: Traditional multi-date card calendar default
    await page.screenshot({ path: resolve(SHOT_DIR, '08-traditional-calendar-default-desktop.png') });

    assert.deepEqual(errors, [], `traditional card pageerrors: ${errors.join('; ')}`);
    await page.close();
  }

  console.log('comparison-order-flow ok · 274-scene stress card (desktop 1440x900 + mobile 390x844), independent pan/touch, long-span highlight, 0-cost dashed guesses, sparse calendar guide, pack-only order-flow, traditional calendar default (8 screenshots saved)');
} finally {
  await browser.close();
}
