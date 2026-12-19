// Offline multi-viewport & dark/light stress E2E + visual audit for Calendar Comparison
// Dual-Side Balance (联合轴 / 原作均衡 / 本局均衡) & Focus+Context Local Accordion Expansion.
// Uses freshly built dist/canon-core.mjs + style.css; zero ST server, zero LLM, zero network.
// Writes ZERO files to disk unless `--shots <abs-dir>` is passed.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const { chromium } = createRequire(process.env.PLAYWRIGHT_PATH || import.meta.url)('playwright');

function parseShotsDir() {
  const args = process.argv.slice(2);
  const idx = args.indexOf('--shots');
  if (idx >= 0 && args[idx + 1]) return resolve(args[idx + 1]);
  const eq = args.find((a) => a.startsWith('--shots='));
  if (eq) return resolve(eq.slice('--shots='.length));
  return '';
}

const SHOTS_DIR = parseShotsDir();
if (SHOTS_DIR) mkdirSync(SHOTS_DIR, { recursive: true });

// Sanity-verify freshly built artifacts expose Calendar Comparison Balance markers.
const distIndex = readFileSync('dist/index.js', 'utf8');
assert.ok(distIndex.includes('cg-balance-seg'), 'dist/index.js missing cg-balance-seg (rebuild required)');
assert.ok(distIndex.includes('cg-cluster-card'), 'dist/index.js missing cg-cluster-card (rebuild required)');
assert.ok(distIndex.includes('cg-expand-pill'), 'dist/index.js missing cg-expand-pill (rebuild required)');

const coreModuleJs = readFileSync('dist/canon-core.mjs', 'utf8');
assert.ok(coreModuleJs.includes('cg-balance-seg'), 'dist/canon-core.mjs missing cg-balance-seg (rebuild required)');
const styleCss = readFileSync('style.css', 'utf8');

const LIGHT_THEME_CSS = `
  html.cb-light body { background: #eef1f6 !important; color: #181c26 !important; }
  html.cb-light .canon-graph-panel {
    --ce-bg:#f4f6fa; --ce-panel:#ffffff; --ce-card:#f7f9fc; --ce-raised:#ebeef5;
    --ce-line:#d3dae6; --ce-border:#b6c0d4; --ce-ink:#181c26; --ce-muted:#4d566b;
    --ce-accent:#4f46e5; --ce-on:#ffffff; --ce-selected:#e7e8fe; --ce-control:#ffffff;
    --ce-good:#0f766e; --ce-ok:#e0f4f0; --ce-bad:#b91c1c; --ce-error:#fde8e8; --ce-caution:#a16207;
    --wl-bg:#f4f6fa; --wl-pane:#ffffff; --wl-soft:#ebeef5; --wl-line:#d3dae6;
    --wl-text:#181c26; --wl-sub:#4d566b; --wl-mint:#4f46e5; --wl-amber:#a16207;
    color-scheme: light;
  }
  html.cb-light .canon-graph-panel .cg-lane-0 { fill: rgba(24, 28, 38, 0.025); }
  html.cb-light .canon-graph-panel .cg-lane-1 { fill: rgba(24, 28, 38, 0.055); }
  html.cb-light .canon-graph-panel .cg-split .cg-track { --track-color: #2563eb; }
  html.cb-light .canon-graph-panel .cg-split .cg-track[data-track="play"] { --track-color: #7c3aed; }
`;

const BOOTSTRAP_MODULE = `
  import { GraphPanel, setLang } from '/canon-core.mjs';

  const DAY = 1440;
  const YEAR = 365 * DAY;

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function buildStressFixture() {
    const origin = { y: 1096, m: 5, d: 23 };
    const nowTick = 4 * DAY + 720; // Day 5 12:00

    // 12 evenly spaced year-1096 canon events:
    // - c0 (E2): Day 1 02:00 — sparse opposite (0 play events in its slot)
    // - c1 (E1): Day 1 08:00 — aligned with 241 dense Day-1 play events (paired with play:p120)
    // - c2..c11: Days 3..13 evenly spaced year-1096 canon milestones
    const canonYear1096Spec = [
      { id: 'c0', tick: 120, lane: 'SOFT', title: '雾港晨雾起航', summary: '稀疏对照节点 E2：凌晨两点起航，本局无密集事件落在此时段。' },
      { id: 'c1', tick: 480, lane: 'HARD', title: '霜港钟楼紧急集结', summary: '主线焦点节点 E1：与本局 40 分钟内 241 条密集推进对齐。', paired: ['play:p120'] },
      { id: 'c2', tick: 2 * DAY + 480, lane: 'FREE', title: '北岸灯塔燃料校核', summary: '第三日清晨灯塔守望队清点库存。' },
      { id: 'c3', tick: 4 * DAY + 480, lane: 'HARD', title: '南港商船停泊协定', summary: '第五日清晨商船进港并签署护航协议。', paired: ['play:sp1'] },
      { id: 'c4', tick: 5 * DAY + 480, lane: 'SOFT', title: '旧铁道调车场密会', summary: '第六日清晨旧铁道站台密会。' },
      { id: 'c5', tick: 6 * DAY + 480, lane: 'FREE', title: '灰塔书库封卷盘点', summary: '第七日书库整理潮汐档案。' },
      { id: 'c6', tick: 7 * DAY + 480, lane: 'HARD', title: '议会港务法案表决', summary: '第八日议会就航道开放表决。' },
      { id: 'c7', tick: 8 * DAY + 480, lane: 'SOFT', title: '防波堤夜巡换防', summary: '第九日夜班守备队换防。' },
      { id: 'c8', tick: 9 * DAY + 480, lane: 'FREE', title: '西区造船厂试水', summary: '第十日新船下水测试。' },
      { id: 'c9', tick: 10 * DAY + 480, lane: 'HARD', title: '霜港海防演习', summary: '第十一日海防联合演习。' },
      { id: 'c10', tick: 11 * DAY + 480, lane: 'SOFT', title: '远洋邮轮抵港', summary: '第十二日远洋邮轮带来北方密信。' },
      { id: 'c11', tick: 12 * DAY + 480, lane: 'FREE', title: '潮汐季收官庆典', summary: '第十三日港口庆典闭幕。' },
    ];

    const canon1096 = canonYear1096Spec.map((item) => {
      const dayIdx = Math.floor(item.tick / DAY);
      const hh = Math.floor((item.tick % DAY) / 60);
      const mm = item.tick % 60;
      const dayNum = 23 + dayIdx;
      const dateStr = dayNum <= 31 ? ('1096-05-' + pad2(dayNum)) : ('1096-06-' + pad2(dayNum - 31));
      return {
        id: item.id,
        tick: item.tick,
        lane: item.lane,
        title: item.title,
        summary: item.summary,
        when: dateStr + ' ' + pad2(hh) + ':' + pad2(mm),
        short: dateStr + ' ' + pad2(hh) + ':' + pad2(mm),
        ...(item.paired ? { paired: item.paired } : {}),
      };
    });

    // 1,428 dense distant-year canon events in year 1147 (51 years after 1096)
    const futureStart = 51 * YEAR;
    const canon1147 = Array.from({ length: 1428 }, (_, i) => {
      const tick = futureStart + Math.floor((i * YEAR) / 1428);
      const dayOfYr = Math.floor((i * 365) / 1428);
      const mo = Math.min(12, Math.floor(dayOfYr / 30) + 1);
      const dd = (dayOfYr % 30) + 1;
      const isSpotlight = i === 700;
      return {
        id: 'f' + i,
        tick,
        lane: i % 3 === 0 ? 'HARD' : i % 3 === 1 ? 'SOFT' : 'FREE',
        title: isSpotlight ? '霜港编年终章·远潮碑刻' : ('1147远纪编年#' + (i + 1)),
        summary: isSpotlight
          ? '1147年核心远纪节点：碑文回溯1096年南港协定。'
          : ('1147年远期历史编年记录第 ' + (i + 1) + ' 条。'),
        when: '1147-' + pad2(mo) + '-' + pad2(dd) + ' 09:00',
        short: '1147-' + pad2(mo) + '-' + pad2(dd),
        ...(isSpotlight ? { paired: ['play:sp2'] } : {}),
      };
    });

    // 241 dense play events inside 40 integer minutes [480..520] on Day 1 (aligned with canon E1 = c1)
    const densePlayDay1 = Array.from({ length: 241 }, (_, i) => {
      const tick = 480 + Math.floor((i * 40) / 240);
      const minute = tick - 480;
      const isKey = i === 120;
      return {
        id: 'p' + i,
        tick,
        lane: 'RUNTIME',
        status: 'runtime',
        title: isKey ? '暗巷密谈·红铜航牌交接' : ('第一日密集行动#' + (i + 1)),
        summary: isKey
          ? '玩家在钟楼后巷截获红铜航牌并核对潮汐密码。'
          : ('第一日 08:' + pad2(minute) + ' 本局即时推演记录 #' + (i + 1) + '。'),
        when: '1096-05-23 08:' + pad2(minute),
        short: '1096-05-23 08:' + pad2(minute),
        ...(isKey ? { paired: ['pack:c1'] } : {}),
      };
    });

    // Sparse normal play events on Day 5 (3 events < threshold 5 -> stay individual cards)
    const sparsePlayDay5 = [
      {
        id: 'sp0',
        tick: 4 * DAY + 480,
        lane: 'RUNTIME',
        status: 'runtime',
        title: '南港码头晨间巡查',
        summary: '第五日清晨核验入港商船货单。',
        when: '1096-05-27 08:00',
        short: '1096-05-27 08:00',
      },
      {
        id: 'sp1',
        tick: 4 * DAY + 600,
        lane: 'RUNTIME',
        status: 'runtime',
        title: '签收护航灯油清册',
        summary: '与商船船长当面签收护航协定。',
        when: '1096-05-27 10:00',
        short: '1096-05-27 10:00',
        paired: ['pack:c3'],
      },
      {
        id: 'sp2',
        tick: 4 * DAY + 720,
        lane: 'RUNTIME',
        status: 'runtime',
        title: '碑廊拓印远潮铭文',
        summary: '正午在港口碑廊记录铭文线索，呼应1147远纪。',
        when: '1096-05-27 12:00',
        short: '1096-05-27 12:00',
        paired: ['pack:f700'],
      },
    ];

    // Order scenes so calendar <-> order-flow toggle exists in .cg-compare-bar.
    // Because pack.nodes has 1,440 fixed-date events (> 3), Compare -> Map auto-defaults to calendar!
    const orderScenes = Array.from({ length: 8 }, (_, i) => ({
      id: 'ref:s' + i,
      rank: i + 1,
      phase: i < 2 ? 'done' : i === 2 ? 'next' : 'pending',
      title: '主线幕次 ' + (i + 1) + ' · ' + canon1096[i].title,
      caption: '第 ' + (i + 1) + ' 幕',
      summary: canon1096[i].summary,
      source: '主线编年卷 · #' + (i + 1),
    }));

    const pack = {
      arcs: [],
      nowTick,
      origin,
      nodes: [...canon1096, ...canon1147],
      edges: [
        { from: 'c0', to: 'c1', kind: 'enables' },
        { from: 'c1', to: 'c2', kind: 'enables' },
        { from: 'c2', to: 'c3', kind: 'enables' },
      ],
      order: { start: 0, at: 2, scenes: orderScenes },
      overview: {
        lanes: [{ side: 'pack', id: 'order', title: '原作顺位', nodes: orderScenes }],
        edges: [
          { from: 'ref:s0', to: 'ref:s1', kind: 'enables' },
          { from: 'ref:s1', to: 'ref:s2', kind: 'enables' },
        ],
      },
    };

    const current = {
      arcs: [],
      nowTick,
      origin,
      nodes: [...densePlayDay1, ...sparsePlayDay5],
      edges: [
        { from: 'p0', to: 'p120', kind: 'cause' },
        { from: 'p120', to: 'sp0', kind: 'cause' },
        { from: 'sp0', to: 'sp1', kind: 'cause' },
        { from: 'sp1', to: 'sp2', kind: 'cause' },
      ],
    };

    return { pack, current };
  }

  window.__mountStress = () => {
    setLang('zh');
    if (window.__panel) {
      window.__panel.toggle(false);
      window.__panel.el?.remove();
    }
    const { pack, current } = buildStressFixture();
    let spoilers = true;
    const panel = new GraphPanel(
      () => ({ pack, current, spoilers }),
      (v) => { spoilers = v; },
    );
    window.__panel = panel;
    window.__fixtureStats = { packNodes: pack.nodes.length, playNodes: current.nodes.length };
    panel.openAt({ comparing: true, panel: 'map' });
  };
`;

const capturedShots = [];
const perfTimings = [];

async function settle(page) {
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );
}

/** Smoothly pan the shared calendar SVG track via real WheelEvents & Arrow keys until selector is centered in SVG viewport. */
async function panTrackToSelector(page, track, selector) {
  for (let step = 0; step < 30; step++) {
    const info = await page.evaluate(
      ({ track, selector }) => {
        const svg = document.querySelector(`[data-track="${track}"] svg`);
        if (!svg) return { missingSvg: true };
        const el = svg.querySelector(selector);
        const sr = svg.getBoundingClientRect();
        if (el) {
          const er = el.getBoundingClientRect();
          const cx = er.left + er.width / 2;
          const margin = Math.min(40, sr.width * 0.14);
          const xOk =
            (er.left >= sr.left + 4 && er.right <= sr.right - 4) ||
            (cx >= sr.left + margin && cx <= sr.right - margin && er.width > sr.width - 16);
          const yOk =
            (er.top >= sr.top + 4 && er.bottom <= sr.bottom - 4) ||
            er.height > sr.height - 8;
          if (xOk && yOk) {
            return { inView: true };
          }
          const dx = xOk ? 0 : Math.max(-sr.width * 0.65, Math.min(sr.width * 0.65, cx - (sr.left + sr.width / 2)));
          const dy = yOk ? 0 : (er.top < sr.top + 4 ? -1 : 1);
          return { inView: false, dx, dy };
        }
        // Not yet in virtualized window: inspect SVG viewBox and search left/right
        const vb = (svg.getAttribute('viewBox') || '').trim().split(/\s+/).map(Number);
        return { inView: false, notRendered: true, vbX: vb[0] || 0, vbW: vb[2] || sr.width };
      },
      { track, selector },
    );
    if (info.missingSvg) throw new Error(`Missing SVG for track ${track}`);
    if (info.inView) return;

    const deltaX = info.notRendered
      ? (selector.includes('c0') || selector.includes('c1') || selector.includes('play:0') ? -info.vbW * 0.5 : info.vbW * 0.5)
      : info.dx;

    await page.evaluate(
      ({ track, deltaX, dy }) => {
        const svg = document.querySelector(`[data-track="${track}"] svg`);
        if (!svg) return;
        if (deltaX) {
          svg.dispatchEvent(new WheelEvent('wheel', { deltaX, deltaY: 0, shiftKey: true, bubbles: true, cancelable: true }));
        }
        if (dy) {
          svg.dispatchEvent(new KeyboardEvent('keydown', { key: dy < 0 ? 'ArrowUp' : 'ArrowDown', bubbles: true, cancelable: true }));
        }
      },
      { track, deltaX, dy: info.dy || 0 },
    );
    await settle(page);
  }
}

/** Verify zero horizontal overflow (<= 2px), zero native dialogs, zero page/console errors,
 *  and crisp Cluster Card text containment + Expand Pill readability/clickability. */
async function assertLayoutInvariants(page, label, { expectClusterCard = false, expectExpandPill = false } = {}) {
  const vp = page.viewportSize();
  const audit = await page.evaluate(
    ({ expectClusterCard, expectExpandPill }) => {
      const panel = document.querySelector('.canon-graph-panel');
      if (!panel) return { missingPanel: true };

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const isVisible = (el) => {
        if (!el || el.hidden) return false;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };

      const overflowSels = [
        '.canon-graph-panel',
        '.cg-head',
        '.cg-bar',
        '.cg-compare-bar',
        '.cg-balance-seg',
        '.cg-track-title',
        '.cg-detail',
        '.cg-cluster-detail',
        '.cg-cluster-head',
        '.cg-cluster-actions',
        '.cg-cluster-item',
        '.cg-balance-btn',
        '.cg-cluster-switch',
      ];
      const overflows = [];
      const seen = new Set();
      for (const sel of overflowSels) {
        for (const el of panel.querySelectorAll(sel)) {
          if (seen.has(el) || !isVisible(el)) continue;
          seen.add(el);
          if (el.clientWidth > 0 && el.scrollWidth - el.clientWidth > 2) {
            overflows.push({
              sel,
              text: (el.textContent || '').trim().slice(0, 32),
              sw: Math.round(el.scrollWidth),
              cw: Math.round(el.clientWidth),
              diff: Math.round(el.scrollWidth - el.clientWidth),
            });
          }
        }
      }
      if (document.documentElement.scrollWidth - vw > 2) {
        overflows.push({
          sel: 'html',
          text: '',
          sw: document.documentElement.scrollWidth,
          cw: vw,
          diff: document.documentElement.scrollWidth - vw,
        });
      }

      // Check every visible .cg-cluster-card: ALL text elements must stay inside .cg-cluster-bg bounds without spilling!
      const clusterCardIssues = [];
      const clusterCards = [...panel.querySelectorAll('.cg-node.cg-cluster-card')].filter(isVisible);
      for (const card of clusterCards) {
        const bg = card.querySelector('.cg-cluster-bg');
        if (!bg) {
          clusterCardIssues.push({ id: card.dataset.id, issue: 'missing .cg-cluster-bg' });
          continue;
        }
        const bgBox = bg.getBBox();
        const texts = [...card.querySelectorAll('text')];
        for (const tx of texts) {
          const tb = tx.getBBox();
          if (tb.width <= 0 || tb.height <= 0) continue;
          if (
            tb.x < bgBox.x - 1.5 ||
            tb.x + tb.width > bgBox.x + bgBox.width + 1.5 ||
            tb.y < bgBox.y - 1.5 ||
            tb.y + tb.height > bgBox.y + bgBox.height + 1.5
          ) {
            clusterCardIssues.push({
              id: card.dataset.id,
              cls: tx.getAttribute('class') || '',
              text: tx.textContent,
              tb: { x: +tb.x.toFixed(1), r: +(tb.x + tb.width).toFixed(1), y: +tb.y.toFixed(1), b: +(tb.y + tb.height).toFixed(1) },
              bg: { x: +bgBox.x.toFixed(1), r: +(bgBox.x + bgBox.width).toFixed(1), y: +bgBox.y.toFixed(1), b: +(bgBox.y + bgBox.height).toFixed(1) },
            });
          }
        }
        // Check badge vs range horizontal non-collision
        const badgeBg = card.querySelector('.cg-cluster-badge-bg');
        const rangeEl = card.querySelector('.cg-cluster-range');
        if (badgeBg && rangeEl) {
          const b1 = badgeBg.getBBox();
          const b2 = rangeEl.getBBox();
          if (b2.width > 0 && b1.x + b1.width > b2.x + 1) {
            clusterCardIssues.push({
              id: card.dataset.id,
              issue: 'badge-overlaps-range',
              badgeRight: +(b1.x + b1.width).toFixed(1),
              rangeLeft: +b2.x.toFixed(1),
            });
          }
        }
        // Check second preview vs CTA non-collision
        const previews = [...card.querySelectorAll('.cg-cluster-preview')];
        const ctaEl = card.querySelector('.cg-cluster-cta');
        if (previews.length >= 2 && ctaEl) {
          const p2 = previews[1].getBBox();
          const c = ctaEl.getBBox();
          if (p2.width > 0 && c.width > 0 && p2.x + p2.width > c.x + 1) {
            clusterCardIssues.push({
              id: card.dataset.id,
              issue: 'preview2-overlaps-cta',
              p2Right: +(p2.x + p2.width).toFixed(1),
              ctaLeft: +c.x.toFixed(1),
            });
          }
        }
      }

      // Check .cg-expand-pill readability & clickability
      const pillIssues = [];
      const pill = panel.querySelector('.cg-expand-pill[data-expand-pill="1"]');
      if (expectExpandPill) {
        if (!pill || !isVisible(pill)) {
          pillIssues.push('missing-or-hidden-expand-pill');
        } else {
          const ruler = panel.querySelector('.cg-ruler');
          const rr = ruler.getBoundingClientRect();
          const pr = pill.getBoundingClientRect();
          if (pr.left < rr.left - 1 || pr.right > rr.right + 1) {
            pillIssues.push(`pill-outside-ruler: pill=[${Math.round(pr.left)},${Math.round(pr.right)}] ruler=[${Math.round(rr.left)},${Math.round(rr.right)}]`);
          }
          if (pill.scrollWidth > pill.clientWidth + 2) {
            pillIssues.push(`pill-text-clipped: sw=${pill.scrollWidth} cw=${pill.clientWidth}`);
          }
          // Ruler date/time ticks must NOT peek out behind or collide with .cg-expand-pill
          for (const tk of ruler.querySelectorAll(':scope > span, :scope > b')) {
            const tr = tk.getBoundingClientRect();
            if (tr.width > 0 && tr.right > pr.left - 1 && tr.left < pr.right + 1) {
              pillIssues.push(`pill-overlaps-ruler-tick:${(tk.textContent || '').trim()}`);
            }
          }
          const closeBtn = pill.querySelector('[data-act="collapse-expand"]');
          if (!closeBtn || !isVisible(closeBtn)) {
            pillIssues.push('missing-collapse-btn');
          } else {
            const br = closeBtn.getBoundingClientRect();
            const cx = br.left + br.width / 2;
            const cy = br.top + br.height / 2;
            if (cx < 0 || cx > vw || cy < 0 || cy > vh) {
              pillIssues.push('collapse-btn-offscreen');
            } else {
              const hit = document.elementFromPoint(cx, cy);
              if (hit !== closeBtn && !closeBtn.contains(hit)) {
                pillIssues.push(`collapse-btn-occluded-by:${hit?.tagName}.${hit?.className}`);
              }
            }
          }
        }
      }

      return {
        missingPanel: false,
        overflows,
        clusterCardCount: clusterCards.length,
        clusterCardIssues,
        pillIssues,
        nativeDialogs: (window.__nativeDialogs || []).slice(),
      };
    },
    { expectClusterCard, expectExpandPill },
  );

  assert.equal(audit.missingPanel, false, `${label}: missing .canon-graph-panel`);
  assert.deepEqual(audit.nativeDialogs, [], `${label}: unexpected native dialog`);
  assert.deepEqual(
    audit.overflows,
    [],
    `${label} (${vp.width}x${vp.height}): horizontal overflow > 2px: ${JSON.stringify(audit.overflows)}`,
  );
  if (expectClusterCard) {
    assert.ok(audit.clusterCardCount >= 1, `${label}: expected >= 1 visible .cg-cluster-card`);
  }
  assert.deepEqual(
    audit.clusterCardIssues,
    [],
    `${label}: cluster card text spill/overlap: ${JSON.stringify(audit.clusterCardIssues)}`,
  );
  assert.deepEqual(
    audit.pillIssues,
    [],
    `${label}: expand pill readability/clickability issues: ${JSON.stringify(audit.pillIssues)}`,
  );
}

async function runViewportScenario(browser, cfg) {
  const { id, width, height, theme, shots } = cfg;
  const isMobile = width < 900;
  const page = await browser.newPage({
    viewport: { width, height },
    isMobile,
    hasTouch: isMobile,
  });
  page.setDefaultTimeout(7000);

  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err?.stack || err?.message || err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.endsWith('/canon-core.mjs')) {
      return route.fulfill({ contentType: 'application/javascript; charset=utf-8', body: coreModuleJs });
    }
    if (url.endsWith('/style.css')) {
      return route.fulfill({ contentType: 'text/css; charset=utf-8', body: styleCss });
    }
    if (url.endsWith('/bootstrap.mjs')) {
      return route.fulfill({ contentType: 'application/javascript; charset=utf-8', body: BOOTSTRAP_MODULE });
    }
    return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html>
<html lang="zh-CN" class="${theme === 'light' ? 'cb-light' : 'cb-dark'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <link rel="stylesheet" href="/style.css">
  <style>
    body { margin: 0; background: #0d1320; font-family: system-ui, "Segoe UI", "Microsoft YaHei", sans-serif; }
    ${theme === 'light' ? LIGHT_THEME_CSS : ''}
  </style>
</head>
<body>
  <script type="module" src="/bootstrap.mjs"></script>
</body>
</html>`,
    });
  });

  await page.goto('http://balance.test/');
  await page.waitForFunction(() => typeof window.__mountStress === 'function');
  await page.evaluate(() => {
    window.__nativeDialogs = [];
    window.confirm = (m) => { window.__nativeDialogs.push({ type: 'confirm', m: String(m) }); return false; };
    window.prompt = (m) => { window.__nativeDialogs.push({ type: 'prompt', m: String(m) }); return null; };
    window.alert = (m) => { window.__nativeDialogs.push({ type: 'alert', m: String(m) }); };
    window.__mountStress();
  });
  await settle(page);

  const takeShot = async (key, desc) => {
    const fname = shots?.[key];
    if (!SHOTS_DIR || !fname) return;
    const absPath = join(SHOTS_DIR, fname);
    await page.screenshot({ path: absPath, fullPage: false });
    capturedShots.push({ file: absPath, desc });
  };

  // =========================================================================
  // CHECK 1: .cg-balance-seg ONLY in calendar compare mode (absent in order-flow); union is default
  // =========================================================================
  assert.equal(await page.locator('[data-compare-view="calendar"]').getAttribute('aria-pressed'), 'true', `${id}: should start in calendar mode`);
  assert.equal(await page.locator('.cg-balance-seg').count(), 1, `${id}: .cg-balance-seg must appear in calendar compare mode`);
  assert.equal(await page.locator('.cg-balance-btn').count(), 3, `${id}: must render 3 balance buttons`);
  assert.equal(await page.locator('[data-compare-balance="union"]').getAttribute('aria-pressed'), 'true', `${id}: union must be default`);
  assert.equal(await page.locator('.cg-cluster-card').count(), 0, `${id}: union mode must have 0 cluster cards`);

  // Record union mode horizontal black-hole gap between c1 and c2 (241 play events explode it)
  await page.locator('[data-compare-view="order-flow"]').click();
  await settle(page);
  assert.equal(await page.locator('[data-compare-view="order-flow"]').getAttribute('aria-pressed'), 'true', `${id}: switched to order-flow`);
  assert.equal(await page.locator('.cg-balance-seg').count(), 0, `${id}: .cg-balance-seg MUST be absent in order-flow`);

  await page.locator('[data-compare-view="calendar"]').click();
  await settle(page);
  assert.equal(await page.locator('.cg-balance-seg').count(), 1, `${id}: .cg-balance-seg must reappear in calendar mode`);
  assert.equal(await page.locator('[data-compare-balance="union"]').getAttribute('aria-pressed'), 'true', `${id}: union remains active`);

  // =========================================================================
  // CHECK 2: 原作均衡 (canon) — 241 play events collapse cleanly into .cg-cluster-card
  //          (compact height, ZERO vertical skyscraper!), canon track evenly spaced
  // =========================================================================
  const tCanon0 = performance.now();
  await page.locator('[data-compare-balance="canon"]').click();
  await settle(page);
  const canonMs = Math.round(performance.now() - tCanon0);
  perfTimings.push(`${id}:canon-switch=${canonMs}ms`);

  assert.equal(await page.locator('[data-compare-balance="canon"]').getAttribute('aria-pressed'), 'true', `${id}: canon pressed`);

  // On narrow viewports, pan so canon E1 (pack:c1) and the 241-event play Cluster Card are centered
  await panTrackToSelector(page, 'play', '.cg-cluster-card[data-id="cluster:play:0"]');
  await settle(page);

  const canonMetrics = await page.evaluate(() => {
    const nodeSvgBox = (el) => {
      const b = el.getBBox();
      const tr = el.getAttribute('transform') || '';
      const m = /translate\(\s*([-0-9.]+)[,\s]+([-0-9.]+)\s*\)/.exec(tr);
      const tx = m ? Number(m[1]) : 0;
      const ty = m ? Number(m[2]) : 0;
      return { x: b.x + tx, y: b.y + ty, width: b.width, height: b.height };
    };
    const playSvg = document.querySelector('[data-track="play"] svg');
    const packSvg = document.querySelector('[data-track="pack"] svg');
    const cluster = playSvg.querySelector('.cg-cluster-card[data-id="cluster:play:0"]');
    const badge = cluster?.querySelector('.cg-cluster-badge')?.textContent || '';
    const preview0 = cluster?.querySelector('.cg-cluster-preview')?.textContent || '';
    const playNodes = [...playSvg.querySelectorAll('.cg-node')];
    const playBBoxes = playNodes.map(nodeSvgBox);
    const maxPlayY = playBBoxes.length ? Math.max(...playBBoxes.map((b) => b.y + b.height)) : 0;
    const c1 = packSvg.querySelector('.cg-node[data-id="pack:c1"]');
    const c2 = packSvg.querySelector('.cg-node[data-id="pack:c2"]');
    const c1X = c1 ? nodeSvgBox(c1).x : null;
    const c2X = c2 ? nodeSvgBox(c2).x : null;
    const rawPlayClusterMembersRendered = playSvg.querySelectorAll('.cg-node[data-id^="play:p"]').length;
    return {
      hasCluster: !!cluster,
      badge,
      preview0,
      maxPlayY: Math.round(maxPlayY),
      rawPlayClusterMembersRendered,
      c1X,
      c2X,
      c1ToC2Span: c1X !== null && c2X !== null ? Math.round(c2X - c1X) : null,
      clusterCount: playSvg.querySelectorAll('.cg-cluster-card').length,
    };
  });

  assert.equal(canonMetrics.hasCluster, true, `${id}: 241 play events must collapse into cluster:play:0`);
  assert.match(canonMetrics.badge, /241/, `${id}: cluster badge must report 241 events, got ${canonMetrics.badge}`);
  assert.match(canonMetrics.preview0, /暗巷密谈/, `${id}: paired event must appear first in cluster preview, got ${canonMetrics.preview0}`);
  assert.equal(canonMetrics.rawPlayClusterMembersRendered, 0, `${id}: clustered Day-1 play members must NOT render as individual skyscraper cards`);
  assert.ok(canonMetrics.maxPlayY > 0 && canonMetrics.maxPlayY < 240, `${id}: play track must be compact (zero skyscraper), got maxPlayY=${canonMetrics.maxPlayY}`);
  if (canonMetrics.c1ToC2Span !== null) {
    assert.ok(canonMetrics.c1ToC2Span > 80 && canonMetrics.c1ToC2Span < 400, `${id}: canon E1->c2 must be evenly spaced (black hole eliminated), got ${canonMetrics.c1ToC2Span}px`);
  }

  await assertLayoutInvariants(page, `${id}-canon-cluster`, { expectClusterCard: true });
  await takeShot('canonCluster', `${width}x${height} ${theme}: 原作均衡（241条本局密集事件收纳为 Cluster Card，原作轨均匀展开）`);

  // =========================================================================
  // CHECK 3: Click canon event E1 (pack:c1) -> Focus+Context local accordion
  // =========================================================================
  await panTrackToSelector(page, 'pack', '.cg-node[data-id="pack:c1"]');
  const tExp0 = performance.now();
  await page.locator('[data-track="pack"] .cg-node[data-id="pack:c1"]').click();
  await settle(page);
  const expMs = Math.round(performance.now() - tExp0);
  perfTimings.push(`${id}:e1-expand=${expMs}ms`);

  // On <= 760px mobile, clicking E1 opens full-screen .cg-detail over the canvas; verify detail then go back to inspect expanded canvas!
  assert.equal(await page.locator('.cg-detail').isVisible(), true, `${id}: clicking E1 must open detail`);
  assert.match(await page.locator('.cg-detail h3').innerText(), /霜港钟楼紧急集结/, `${id}: detail must show E1 title`);
  if (width <= 760) {
    await page.locator('.cg-detail [data-act="back"]').click();
    await settle(page);
  }

  const expandMetrics = await page.evaluate(() => {
    const svgs = [...document.querySelectorAll('.cg-track .cg-svg')];
    const firstChildrenAreBands = svgs.length === 2 && svgs.every((s) => s.firstElementChild?.classList.contains('cg-expand-band'));
    const rulerBand = document.querySelector('.cg-ruler .cg-expand-ruler-band');
    const pill = document.querySelector('.cg-ruler .cg-expand-pill[data-expand-pill="1"]');
    const closeBtn = pill?.querySelector('[data-act="collapse-expand"]');
    const unfoldedPlayCount = document.querySelectorAll('[data-track="play"] .cg-node[data-id^="play:p"]').length;
    const clusterGone = document.querySelector('[data-track="play"] .cg-cluster-card[data-id="cluster:play:0"]') === null;
    return {
      firstChildrenAreBands,
      hasRulerBand: !!rulerBand,
      pillText: pill?.textContent || '',
      hasCloseBtn: !!closeBtn,
      unfoldedPlayCount,
      clusterGone,
    };
  });

  assert.equal(expandMetrics.firstChildrenAreBands, true, `${id}: both SVGs must render rect.cg-expand-band as VERY FIRST child`);
  assert.equal(expandMetrics.hasRulerBand, true, `${id}: ruler must show .cg-expand-ruler-band`);
  assert.match(expandMetrics.pillText, /已局部展开.*241/, `${id}: pill text must show 已局部展开 · 241 件, got "${expandMetrics.pillText}"`);
  assert.equal(expandMetrics.hasCloseBtn, true, `${id}: pill must include [data-act="collapse-expand"]`);
  assert.ok(expandMetrics.unfoldedPlayCount >= 3, `${id}: play track must unfold individual cards inside [winLo, winHi], got ${expandMetrics.unfoldedPlayCount}`);
  assert.equal(expandMetrics.clusterGone, true, `${id}: expanded cluster card must be replaced by unfolded cards`);

  await assertLayoutInvariants(page, `${id}-canon-expand-e1`, { expectExpandPill: true });
  await takeShot('canonExpandE1', `${width}x${height} ${theme}: 原作均衡点击 E1 后 Focus+Context 局部手风琴展开与标尺胶囊`);

  // =========================================================================
  // CHECK 4: Click canon event E2 (pack:c0, sparse opposite) -> auto-collapses old accordion cleanly
  // =========================================================================
  await panTrackToSelector(page, 'pack', '.cg-node[data-id="pack:c0"]');
  await page.locator('[data-track="pack"] .cg-node[data-id="pack:c0"]').click();
  await settle(page);

  assert.equal(await page.locator('.cg-expand-band').count(), 0, `${id}: clicking sparse E2 must auto-collapse .cg-expand-band`);
  assert.equal(await page.locator('.cg-expand-pill').count(), 0, `${id}: clicking sparse E2 must auto-collapse .cg-expand-pill`);
  assert.match(await page.locator('.cg-detail h3').innerText(), /雾港晨雾起航/, `${id}: detail must switch to E2`);
  if (width <= 760) {
    await page.locator('.cg-detail [data-act="back"]').click();
    await settle(page);
  }
  await panTrackToSelector(page, 'play', '.cg-cluster-card[data-id="cluster:play:0"]');
  assert.equal(await page.locator('.cg-cluster-card[data-id="cluster:play:0"]').count(), 1, `${id}: 241 play cluster card must be restored after auto-collapse`);

  // =========================================================================
  // CHECK 5: 本局均衡 (play) — 1,428 year-1147 canon events collapse cleanly into .cg-cluster-card
  //          (zero skyscraper, zero negative X!), play track evenly spaced
  // =========================================================================
  const tPlay0 = performance.now();
  await page.locator('[data-compare-balance="play"]').click();
  await settle(page);
  const playMs = Math.round(performance.now() - tPlay0);
  perfTimings.push(`${id}:play-switch=${playMs}ms`);

  assert.equal(await page.locator('[data-compare-balance="play"]').getAttribute('aria-pressed'), 'true', `${id}: play balance active`);

  // Locate the 1,428-event canon cluster card (pan right on narrow viewports)
  await panTrackToSelector(page, 'pack', '.cg-cluster-card');
  // Ensure the 1428-event cluster specifically is in view (in case c4..c11 formed a smaller cluster first)
  const cluster1428Id = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('[data-track="pack"] .cg-cluster-card')];
    const hit = cards.find((c) => (c.querySelector('.cg-cluster-badge')?.textContent || '').includes('1428'));
    return hit ? hit.dataset.id : null;
  });
  let target1428Id = cluster1428Id;
  if (!target1428Id) {
    // Pan further right until the 1428-event year-1147 cluster card enters the virtualized SVG window
    for (let i = 0; i < 20; i++) {
      await page.evaluate(() => {
        const svg = document.querySelector('[data-track="pack"] svg');
        svg.dispatchEvent(new WheelEvent('wheel', { deltaX: 260, deltaY: 0, shiftKey: true, bubbles: true, cancelable: true }));
      });
      await settle(page);
      target1428Id = await page.evaluate(() => {
        const cards = [...document.querySelectorAll('[data-track="pack"] .cg-cluster-card')];
        const hit = cards.find((c) => (c.querySelector('.cg-cluster-badge')?.textContent || '').includes('1428'));
        return hit ? hit.dataset.id : null;
      });
      if (target1428Id) break;
    }
  }
  assert.ok(target1428Id, `${id}: 1,428-event year-1147 canon Cluster Card must exist in play balance mode`);
  await panTrackToSelector(page, 'pack', `.cg-cluster-card[data-id="${target1428Id}"]`);
  await settle(page);

  const playModeMetrics = await page.evaluate((cid) => {
    const nodeSvgBox = (el) => {
      const b = el.getBBox();
      const tr = el.getAttribute('transform') || '';
      const m = /translate\(\s*([-0-9.]+)[,\s]+([-0-9.]+)\s*\)/.exec(tr);
      const tx = m ? Number(m[1]) : 0;
      const ty = m ? Number(m[2]) : 0;
      return { x: b.x + tx, y: b.y + ty, width: b.width, height: b.height };
    };
    const packSvg = document.querySelector('[data-track="pack"] svg');
    const playSvg = document.querySelector('[data-track="play"] svg');
    const card = packSvg.querySelector(`.cg-cluster-card[data-id="${cid}"]`);
    const badge = card?.querySelector('.cg-cluster-badge')?.textContent || '';
    const preview0 = card?.querySelector('.cg-cluster-preview')?.textContent || '';
    const packBBoxes = [...packSvg.querySelectorAll('.cg-node')].map(nodeSvgBox);
    const minPackX = packBBoxes.length ? Math.min(...packBBoxes.map((b) => b.x)) : 0;
    const maxPackY = packBBoxes.length ? Math.max(...packBBoxes.map((b) => b.y + b.height)) : 0;
    const rawFutureCount = packSvg.querySelectorAll('.cg-node[data-id^="pack:f"]').length;
    const playVisibleCount = playSvg.querySelectorAll('.cg-node').length;
    return {
      hasCard: !!card,
      badge,
      preview0,
      minPackX: Math.round(minPackX),
      maxPackY: Math.round(maxPackY),
      rawFutureCount,
      playVisibleCount,
    };
  }, target1428Id);

  assert.equal(playModeMetrics.hasCard, true, `${id}: 1,428 cluster card rendered`);
  assert.match(playModeMetrics.badge, /1428/, `${id}: 1,428 cluster badge text, got ${playModeMetrics.badge}`);
  assert.match(playModeMetrics.preview0, /霜港编年终章/, `${id}: paired year-1147 spotlight event prioritized in preview, got ${playModeMetrics.preview0}`);
  assert.equal(playModeMetrics.rawFutureCount, 0, `${id}: 1,428 distant canon events must NOT render as skyscraper cards`);
  assert.ok(playModeMetrics.minPackX >= 0, `${id}: zero negative X in play mode, got minPackX=${playModeMetrics.minPackX}`);
  assert.ok(playModeMetrics.maxPackY > 0 && playModeMetrics.maxPackY < 420, `${id}: canon track compact height across 3 lanes (zero skyscraper), got maxPackY=${playModeMetrics.maxPackY}`);

  await assertLayoutInvariants(page, `${id}-play-1428-cluster`, { expectClusterCard: true });
  await takeShot('playCluster', `${width}x${height} ${theme}: 本局均衡（1,428条1147年远纪原作收纳为单张 Cluster Card，零负X零摩天楼）`);

  // =========================================================================
  // CHECK 6: Click the 1,428-event Cluster Card -> local accordion expansion +
  //          .cg-cluster-detail with live .cg-cluster-search, clickable .cg-cluster-item
  //          (keeps accordion open!), and 1-click .cg-cluster-switch
  // =========================================================================
  const tClus0 = performance.now();
  await page.locator(`[data-track="pack"] .cg-cluster-card[data-id="${target1428Id}"]`).click();
  await settle(page);
  const clusMs = Math.round(performance.now() - tClus0);
  perfTimings.push(`${id}:cluster-1428-open=${clusMs}ms`);

  assert.equal(await page.locator('.cg-cluster-detail').isVisible(), true, `${id}: .cg-cluster-detail must open`);
  assert.match(await page.locator('.cg-cluster-detail h3').innerText(), /1428/, `${id}: cluster detail title must show 1428`);
  assert.equal(await page.locator('.cg-cluster-item').count(), 1428, `${id}: cluster list must include all 1,428 members`);
  assert.equal(await page.locator('.cg-expand-band').count(), 2, `${id}: clicking cluster card must expand both SVGs`);
  assert.match((await page.locator('.cg-expand-pill').textContent()) || '', /1428/, `${id}: ruler pill must report 1428 expanded`);

  // Check desktop (canvas visible alongside detail) vs mobile (detail full-screen overlay)
  await assertLayoutInvariants(page, `${id}-play-cluster-detail`, { expectExpandPill: width > 760 });
  await takeShot('playClusterDetail', `${width}x${height} ${theme}: 本局均衡点击1,428件聚合卡（局部展开 + 右侧可搜索明细清单）`);

  // Live .cg-cluster-search filtering + empty state + clickable .cg-cluster-item (keeps accordion open!)
  await page.locator('.cg-cluster-search').fill('远潮碑刻');
  await settle(page);
  assert.equal(await page.locator('.cg-cluster-item').count(), 1, `${id}: cluster search must narrow to 1 exact hit`);
  assert.equal(await page.locator('.cg-cluster-item').first().getAttribute('data-cluster-member'), 'pack:f700');
  assert.equal(await page.locator('.cg-cluster-paired-tag').count(), 1, `${id}: paired member must display paired tag`);

  await page.locator('.cg-cluster-search').fill('不存在的测试词zzz999');
  await settle(page);
  assert.equal(await page.locator('.cg-cluster-item').count(), 0, `${id}: empty search has 0 items`);
  assert.equal(await page.locator('.cg-cluster-empty').isVisible(), true, `${id}: empty search shows .cg-cluster-empty`);

  await page.locator('.cg-cluster-search').fill('远潮碑刻');
  await settle(page);
  await page.locator('.cg-cluster-item[data-cluster-member="pack:f700"]').click();
  await settle(page);

  assert.equal(await page.locator('.cg-cluster-detail').count(), 0, `${id}: clicking member transitions to event detail`);
  assert.match(await page.locator('.cg-detail h3').innerText(), /霜港编年终章/, `${id}: member detail rendered`);
  assert.equal(await page.locator('.cg-expand-pill').count(), 1, `${id}: clicking cluster member MUST keep accordion open!`);
  assert.equal(await page.locator('.cg-expand-band').count(), 2, `${id}: expand bands remain active after member click`);

  // Return to canvas on mobile, collapse, re-open cluster detail, and verify 1-click .cg-cluster-switch
  if (width <= 760) {
    await page.locator('.cg-detail [data-act="back"]').click();
    await settle(page);
  }

  // =========================================================================
  // CHECK 7A: Collapse Trigger 1 — [data-act="collapse-expand"]
  // =========================================================================
  await assertLayoutInvariants(page, `${id}-before-pill-collapse`, { expectExpandPill: true });
  await page.locator('[data-act="collapse-expand"]').click();
  await settle(page);
  assert.equal(await page.locator('.cg-expand-pill').count(), 0, `${id}: collapse button must close pill`);
  assert.equal(await page.locator('.cg-expand-band').count(), 0, `${id}: collapse button must close SVG bands`);
  assert.equal(await page.locator('.canon-graph-panel').isVisible(), true, `${id}: panel stays open`);

  // Re-open the 1,428 cluster card and test 1-click .cg-cluster-switch -> switches directly to 'canon'!
  await panTrackToSelector(page, 'pack', `.cg-cluster-card[data-id="${target1428Id}"]`);
  await page.locator(`[data-track="pack"] .cg-cluster-card[data-id="${target1428Id}"]`).click();
  await settle(page);
  const switchBtn = page.locator('.cg-cluster-switch[data-switch-balance="canon"]');
  assert.equal(await switchBtn.isVisible(), true, `${id}: 1-click switch-to-canon button must be visible`);
  await switchBtn.click();
  await settle(page);
  assert.equal(await page.locator('[data-compare-balance="canon"]').getAttribute('aria-pressed'), 'true', `${id}: 1-click switch must activate canon mode`);
  assert.equal(await page.locator('.cg-expand-pill').count(), 0, `${id}: mode switch clears expand pill`);

  // =========================================================================
  // CHECK 7B: Collapse Trigger 2 — Escape (collapses accordion WITHOUT closing Worldline panel!)
  // =========================================================================
  await panTrackToSelector(page, 'pack', '.cg-node[data-id="pack:c1"]');
  await page.locator('[data-track="pack"] .cg-node[data-id="pack:c1"]').click();
  await settle(page);
  if (width <= 760) {
    await page.locator('.cg-detail [data-act="back"]').click();
    await settle(page);
  }
  assert.equal(await page.locator('.cg-expand-pill').count(), 1, `${id}: expanded before Escape`);
  await page.locator('.canon-graph-panel').focus();
  await page.keyboard.press('Escape');
  await settle(page);
  assert.equal(await page.locator('.cg-expand-pill').count(), 0, `${id}: Escape must collapse expand pill`);
  assert.equal(await page.locator('.cg-expand-band').count(), 0, `${id}: Escape must collapse expand bands`);
  assert.equal(await page.locator('.canon-graph-panel').isVisible(), true, `${id}: Escape MUST NOT close Worldline panel when collapsing accordion!`);

  // =========================================================================
  // CHECK 7C: Collapse Trigger 3 — Blank-canvas click on .cg-svg
  // =========================================================================
  await panTrackToSelector(page, 'pack', '.cg-node[data-id="pack:c1"]');
  await page.locator('[data-track="pack"] .cg-node[data-id="pack:c1"]').click();
  await settle(page);
  if (width <= 760) {
    await page.locator('.cg-detail [data-act="back"]').click();
    await settle(page);
  }
  assert.equal(await page.locator('.cg-expand-pill').count(), 1, `${id}: expanded before blank click`);

  const blankPt = await page.evaluate(() => {
    const svg = document.querySelector('[data-track="pack"] svg');
    const sr = svg.getBoundingClientRect();
    // Sample grid points inside top SVG to find a guaranteed blank-canvas coordinate (not over any .cg-node)
    for (const fy of [0.88, 0.12, 0.5, 0.78, 0.22]) {
      for (const fx of [0.92, 0.08, 0.82, 0.18, 0.65, 0.35]) {
        const x = Math.round(sr.left + sr.width * fx);
        const y = Math.round(sr.top + sr.height * fy);
        const hit = document.elementFromPoint(x, y);
        if (hit && svg.contains(hit) && !hit.closest('.cg-node')) {
          return { x, y };
        }
      }
    }
    return null;
  });
  assert.ok(blankPt, `${id}: failed to locate blank point on top SVG`);
  await page.mouse.click(blankPt.x, blankPt.y);
  await settle(page);
  assert.equal(await page.locator('.cg-expand-pill').count(), 0, `${id}: blank-canvas click must collapse accordion`);
  assert.equal(await page.locator('.cg-expand-band').count(), 0, `${id}: blank-canvas click must remove expand bands`);

  // =========================================================================
  // CHECK 7D: .cg-q Search Bypass — hits are NEVER hidden inside a Cluster Card
  // =========================================================================
  await page.locator('.cg-q').fill('暗巷密谈');
  await page.waitForTimeout(260);
  await settle(page);

  assert.equal(await page.locator('.cg-cluster-card').count(), 0, `${id}: .cg-q search must bypass clustering`);
  assert.equal(await page.locator('.cg-node[data-id="play:p120"]').count(), 1, `${id}: hit inside 241-event cluster must be directly visible in search`);

  // Also test searching inside the 1,428-event distant year-1147 canon cluster while in play mode!
  await page.locator('.cg-q').fill('');
  await page.waitForTimeout(260);
  await settle(page);
  await panTrackToSelector(page, 'play', '.cg-cluster-card[data-id="cluster:play:0"]');
  assert.equal(await page.locator('.cg-cluster-card[data-id="cluster:play:0"]').count(), 1, `${id}: clearing .cg-q restores canon cluster card`);

  await page.locator('[data-compare-balance="play"]').click();
  await settle(page);
  await page.locator('.cg-q').fill('远潮碑刻');
  await page.waitForTimeout(260);
  await settle(page);
  assert.equal(await page.locator('.cg-cluster-card').count(), 0, `${id}: .cg-q search in play mode must bypass clustering`);
  assert.equal(await page.locator('.cg-node[data-id="pack:f700"]').count(), 1, `${id}: hit inside 1,428-event canon cluster must be directly visible in search`);

  // Final strict error & invariant checks
  await assertLayoutInvariants(page, `${id}-final`);
  assert.deepEqual(pageErrors, [], `${id}: pageerror(s): ${pageErrors.join(' | ')}`);
  assert.deepEqual(consoleErrors, [], `${id}: console.error(s): ${consoleErrors.join(' | ')}`);

  await page.close();
  console.log(`[PASS] ${id} (${width}x${height}, ${theme}) — all 8 comparison-balance checks green`);
}

const SCENARIOS = [
  {
    id: '1440-dark',
    width: 1440,
    height: 900,
    theme: 'dark',
    shots: {
      canonCluster: '01-1440-dark-canon-cluster.png',
      canonExpandE1: '02-1440-dark-canon-expand-e1.png',
      playCluster: '03-1440-dark-play-1428-cluster.png',
      playClusterDetail: '04-1440-dark-play-cluster-detail.png',
    },
  },
  {
    id: '1440-light',
    width: 1440,
    height: 900,
    theme: 'light',
    shots: {
      canonCluster: '05-1440-light-canon-cluster.png',
      canonExpandE1: '06-1440-light-canon-expand-e1.png',
      playClusterDetail: '07-1440-light-play-cluster-detail.png',
    },
  },
  {
    id: '390-dark',
    width: 390,
    height: 844,
    theme: 'dark',
    shots: {
      canonCluster: '08-390-dark-canon-cluster.png',
      canonExpandE1: '09-390-dark-canon-expand-e1.png',
      playClusterDetail: '10-390-dark-play-cluster-detail.png',
    },
  },
  {
    id: '320-dark',
    width: 320,
    height: 568,
    theme: 'dark',
    shots: {
      canonCluster: '11-320-dark-canon-toolbar-cluster.png',
    },
  },
];

const browser = await chromium.launch({ headless: true });
const tAll0 = performance.now();
try {
  for (const cfg of SCENARIOS) {
    await runViewportScenario(browser, cfg);
  }
  const totalMs = Math.round(performance.now() - tAll0);
  console.log(
    `ALL ${SCENARIOS.length} COMPARISON-BALANCE VIEWPORT/THEME PASSES GREEN · shots=${capturedShots.length} · total=${totalMs}ms`,
  );
  console.log(`PERF: ${perfTimings.join(' | ')}`);
  for (const s of capturedShots) {
    console.log(`Screenshot: ${s.file} | ${s.desc}`);
  }
} finally {
  await browser.close();
}
