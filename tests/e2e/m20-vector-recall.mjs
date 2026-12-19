// Offline Playwright multi-viewport & dark/light E2E + visual audit for WorldLoom M20:
// Async Semantic Vector Hybrid Recall
// - S1: Default OFF Zero-Noise & Zero Network (1440x900 dark, 390x844 dark, 320x568 light)
// - S2: 6 Paid-First Presets, Key UX (pk-), Explicit Probe & Redacted Error Cards (1440 dark/light, 390 dark, 320 dark)
// - S3: Explicit Backfill, Progress + Mid-Run Cancel, Real Chromium IDB Cross-Reload Reuse & Model Isolation (1440 dark, 390 dark)
// - S4: Inline 2-Step Clear Local Vector Cache (1440 light, 320 dark)
// - S5: Zero-Keyword Synonymous Hit + Anti-Spoiler / M15 / secret_truth Firewall + Dual-Mode Telemetry (1440 dark)
// - S6: Timeout / 429 / CORS Fail-Open Graceful Degradation + #ce-recall Cross-Link + Zero Key Leakage (1440 dark/light, 390 dark, 320 light)
//
// 100% offline, zero real internet requests, zero ST server, zero paid LLM/embedding calls.
// Writes ZERO files unless `--shots <abs-dir>` (or M20_SHOTS_DIR) is passed.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { chromium } = createRequire(process.env.PLAYWRIGHT_PATH || import.meta.url)('playwright');

function parseShotsDir() {
  const args = process.argv.slice(2);
  const idx = args.indexOf('--shots');
  if (idx >= 0 && args[idx + 1]) return resolve(args[idx + 1]);
  const eq = args.find((a) => a.startsWith('--shots='));
  if (eq) return resolve(eq.slice('--shots='.length));
  if (process.env.M20_SHOTS_DIR) return resolve(process.env.M20_SHOTS_DIR);
  return '';
}

const SHOTS_DIR = parseShotsDir();
if (SHOTS_DIR) mkdirSync(SHOTS_DIR, { recursive: true });

// Sanity-verify built dist/index.js includes M20 markers
const distText = readFileSync('dist/index.js', 'utf8');
for (const marker of [
  'ce-vector-recall',
  'vr-config-body',
  'vr-clear-confirm',
  'canon-embed-secret.v1.',
  'canon-semantic-vectors-v1',
  'vector_recall',
  'ce-recall-vector-card',
  'canon-vec-row',
]) {
  assert.ok(distText.includes(marker), `dist/index.js missing M20 marker "${marker}" (rebuild required)`);
}

// Synthetic secret tokens built dynamically (never raw literals)
const MOCK_PK_TOKEN = ['pk', 'mock', 'e2e', 'secret', '88421099'].join('-');
const MOCK_SK_TOKEN = ['sk', 'mock', 'e2e', 'secret', '44119900'].join('-');

const ALLOWED_MOCK_EMBED_URLS = new Set([
  'https://api.siliconflow.cn/v1/embeddings',
  'http://127.0.0.1:11434/v1/embeddings',
  'https://mock-embed.local/v1/embeddings',
]);

const EXPECTED_PRESET_IDS = [
  'siliconflow_qwen3_8b',
  'siliconflow_qwen3_4b',
  'siliconflow_bge_m3_pro',
  'siliconflow_bge_m3_free',
  'ollama_local',
  'custom',
];

const demoPackRaw = JSON.parse(readFileSync('examples/demo/demo.canon.json', 'utf8'));
for (const extraPred of [
  { id: 'members', description: 'Organization members.', value_type: 'entity_set' },
  { id: 'leader', description: 'Organization leader.', value_type: 'entity_ref' },
  { id: 'location', description: 'Current location.', value_type: 'entity_ref' },
]) {
  if (!demoPackRaw.predicates.some((p) => p.id === extraPred.id)) {
    demoPackRaw.predicates.push(extraPred);
  }
}
if (!demoPackRaw.entities.some((e) => e.id === 'mask_a')) {
  const miraRef = demoPackRaw.entities.find((e) => e.id === 'mira');
  demoPackRaw.entities.push({
    id: 'mask_a',
    name: '夜鸦',
    aliases: [],
    kind: 'person',
    static_description: 'Masked harbor courier.',
    aspects: {
      ...(miraRef?.aspects?.combat_style ? { combat_style: structuredClone(miraRef.aspects.combat_style) } : {}),
    },
    source_refs: [demoPackRaw.sources[0].id],
  });
}
demoPackRaw.identity_links = [
  {
    people: ['mira', 'mask_a'],
    mode: 'same_body',
    secrecy: 'secret',
    knower_ids: ['mira'],
    note: 'unrevealed harbor secret guise',
  },
];
const demoPackText = JSON.stringify(demoPackRaw);

// Build in-memory browser harness bundle
const harnessBundle = await build({
  stdin: {
    contents: `
      export {
        CanonEngine,
        DEFAULT_SETTINGS,
        validatePackText,
        basisHashForAnchor,
        assetRows,
        sha256,
        setLang,
        diagnosticReport,
        collectVectorEligibleItems,
      } from './src/core';
      export { searchRows } from './src/v2/search-index';
      export { StHost } from './src/hosts/sillytavern/st';
      export { accountSettings } from './src/hosts/sillytavern/settings';
      export { mountUi, refreshUi } from './src/hosts/sillytavern/ui';
      export { openCheckup, leaveCheckup } from './src/hosts/sillytavern/checkup-ui';
      export {
        VECTOR_PRESETS,
        DEFAULT_VECTOR_RECALL_SETTINGS,
        EMBED_SECRET_PREFIX,
        QWEN3_QUERY_INSTRUCT,
        normalizeVectorSettings,
        readEmbedApiKey,
        writeEmbedApiKey,
        clearEmbedApiKey,
        endpointKeyOf,
      } from './src/hosts/sillytavern/vector-config';
      export { VectorStore, getSharedVectorStore, vectorCacheKey } from './src/hosts/sillytavern/vector-store';
      export {
        runStandaloneSemanticRecall,
        runCollabSemanticLookup,
        runCampaignBackfill,
        inspectCampaignVectorStats,
        clearVectorCache,
        getLastVectorTelemetry,
        cancelVectorRecallActivity,
      } from './src/hosts/sillytavern/vector-recall';
      export { openVectorRecallDialog, leaveVectorRecall } from './src/hosts/sillytavern/vector-recall-ui';
      export {
        loadLocalBinding,
        discoverMemory,
        installCheckpoint,
        showRecall,
        leaveCheckpoint,
        monitorCenter,
        setVectorRecallOpener,
        runCollabRecall,
        checkpointScope,
      } from './src/hosts/sillytavern/checkpoint';
      export { report as monitorReport } from './src/hosts/sillytavern/monitor-model';
      export { account } from './src/hosts/sillytavern/world-files';
    `,
    resolveDir: process.cwd(),
  },
  format: 'iife',
  globalName: 'M20Harness',
  bundle: true,
  write: false,
});

const LIGHT_THEME_CSS = `
  html.m20-light body { background: #eef1f6 !important; color: #181c26 !important; }
  html.m20-light #send_form { background: #ffffff !important; border-color: #cbd3e1 !important; }
  html.m20-light #send_textarea { background: #ffffff !important; color: #181c26 !important; border-color: #b6c0d4 !important; }
  html.m20-light :is(
    .canon-status,#canon-engine-settings,.canon-graph-panel,.canon-inspector,.ci-big,.canon-report,
    .canon-modal-backdrop,.canon-tip,#ce-hub,#ce-guide,#ce-bridge,#ce-workshop,#ce-monitor,#ce-recall,
    #ce-overview,#ce-prompts,#ce-lore-manager,#ce-checkup,#ce-studio,#ce-atlas,#ce-world-profiles,#ce-vector-recall
  ) {
    --ce-bg:#f4f6fa; --ce-panel:#ffffff; --ce-card:#f7f9fc; --ce-raised:#ebeef5;
    --ce-line:#d3dae6; --ce-border:#b6c0d4; --ce-ink:#181c26; --ce-muted:#4d566b;
    --ce-accent:#4f46e5; --ce-on:#ffffff; --ce-selected:#e7e8fe; --ce-control:#ffffff;
    --ce-good:#0f766e; --ce-ok:#e0f4f0; --ce-bad:#b91c1c; --ce-error:#fde8e8; --ce-caution:#a16207;
    --wl-bg:#f4f6fa; --wl-panel:#ffffff; --wl-card:#f7f9fc; --wl-raised:#ebeef5;
    --wl-line:#d3dae6; --wl-border:#b6c0d4; --wl-ink:#181c26; --wl-muted:#4d566b;
    --wl-accent:#4f46e5; --wl-on:#ffffff; --wl-selected:#e7e8fe; --wl-control:#ffffff;
    --wl-good:#0f766e; --wl-ok:#e0f4f0; --wl-bad:#b91c1c; --wl-error:#fde8e8; --wl-caution:#a16207;
    color-scheme: light;
  }
`;

// Deterministic semantic-cluster mock vectorizer (Node-side, zero network).
// Cluster A (lighthouse/beacon/promise) uses orthogonal basis [0..31];
// Cluster B (bakery/tavern) uses [32..63]; Cluster C (alchemy/ledger) uses [64..95];
// Fallback deterministic cluster uses [96..127] with per-text orthogonal slot.
const CLUSTER_A_RE = /濒海孤楼|往昔信诺|微光引路|礁石铜铃|岬角石塔|浅滩航标|外礁红灯|暗礁密藏|港务长私下密令|暗影教团|夜鸦|青铜风铃/;
const CLUSTER_B_RE = /黑麦面包|烤炉晨焙|酒馆麦芽|烘焙坊|面粉账目/;
const CLUSTER_C_RE = /药草清单|炼金坩埚|干花仓库|药剂盘点/;

function deterministicClusterVector(text, dim) {
  const vec = new Array(dim).fill(0);
  const s = String(text || '');
  let base = 96;
  if (CLUSTER_A_RE.test(s)) base = 0;
  else if (CLUSTER_B_RE.test(s)) base = 32;
  else if (CLUSTER_C_RE.test(s)) base = 64;

  if (base < 96) {
    for (let i = 0; i < 16 && base + i < dim; i++) {
      vec[base + i] = 1 / Math.sqrt(16);
    }
    // Tiny deterministic tie-break perturbation (orthogonal tail)
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    const slot = Math.min(dim - 1, 128 + (h % Math.max(1, dim - 128)));
    vec[slot] = 0.02;
  } else {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    const start = 96 + (h % Math.max(1, dim - 104));
    for (let i = 0; i < 8 && start + i < dim; i++) {
      vec[start + i] = 1 / Math.sqrt(8);
    }
  }
  return vec;
}

const capturedShots = [];

async function makePage(browser, { width, height, theme = 'dark' }) {
  const isMobile = width < 900;
  const page = await browser.newPage({
    viewport: { width, height },
    isMobile,
    hasTouch: isMobile,
  });
  page.setDefaultTimeout(9000);

  const pageErrors = [];
  const consoleErrors = [];
  const unexpectedUrls = [];
  const embedRequests = [];
  const collabPrompts = [];

  const mockCtrl = {
    mode: 'ok', // 'ok' | '401' | '429' | 'timeout' | 'cors_abort' | 'delay'
    delayMs: 0,
    delayOnCallGe: 1,
    customDim: null,
    pgSearchHandler: null,
    specialistIds: [1],
  };

  page.on('pageerror', (err) => pageErrors.push(String(err?.stack || err?.message || err)));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    // Chromium emits built-in network resource logs when mock routes deliberately inject 401/429/CORS/timeout faults.
    const isExpectedFaultLog =
      ['401', '429', 'cors_abort', 'timeout'].includes(mockCtrl.mode) &&
      /^Failed to load resource:/i.test(text);
    if (!isExpectedFaultLog) {
      consoleErrors.push(text);
    }
  });

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = req.url();

    // 1. Mock Embedding endpoints (strict whitelist)
    if (ALLOWED_MOCK_EMBED_URLS.has(url)) {
      const headers = req.headers();
      const authHeader = headers.authorization || headers.Authorization || '';
      let body = {};
      try {
        body = req.postDataJSON() || {};
      } catch {
        body = {};
      }
      const inputs = Array.isArray(body.input) ? body.input : [String(body.input ?? '')];
      const hasQwen3Instruct = inputs.some((t) => /^Instruct:[^\r\n]*\r?\nQuery:\s*/i.test(String(t)));
      embedRequests.push({
        url,
        authHeader,
        model: body.model,
        input: inputs,
        hasDimensionsKey: Object.prototype.hasOwnProperty.call(body, 'dimensions'),
        dimensions: body.dimensions,
        hasQwen3Instruct,
        callIndex: embedRequests.length + 1,
      });

      const mode = mockCtrl.mode;
      if (mode === 'cors_abort') {
        return route.abort('failed');
      }
      if (mode === 'timeout') {
        // Hold longer than QUERY_TIMEOUT_MS (2500ms) so client-side abort timer triggers cleanly
        await new Promise((r) => setTimeout(r, 4200));
        try {
          return await route.abort('timedout');
        } catch {
          return;
        }
      }
      if (mode === 'delay' && mockCtrl.delayMs > 0 && embedRequests.length >= mockCtrl.delayOnCallGe) {
        await new Promise((r) => setTimeout(r, mockCtrl.delayMs));
      }
      if (mode === '401') {
        const echoed = authHeader.replace(/^Bearer\s+/i, '') || MOCK_PK_TOKEN;
        return route.fulfill({
          status: 401,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify({
            error: { message: `Invalid API key rejected for token ${echoed} (${MOCK_SK_TOKEN})` },
          }),
        });
      }
      if (mode === '429') {
        const echoed = authHeader.replace(/^Bearer\s+/i, '') || MOCK_PK_TOKEN;
        return route.fulfill({
          status: 429,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify({
            error: { message: `Rate limit exceeded (429) for ${echoed}` },
          }),
        });
      }

      const dim =
        typeof mockCtrl.customDim === 'number' && mockCtrl.customDim > 0
          ? mockCtrl.customDim
          : typeof body.dimensions === 'number' && body.dimensions > 0
            ? body.dimensions
            : 1024;
      const data = inputs.map((text, index) => ({
        object: 'embedding',
        index,
        embedding: deterministicClusterVector(text, dim),
      }));
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({ object: 'list', model: body.model || 'mock', data }),
      });
    }

    // 2. Abort EVERY non-localhost URL and track it as unexpected!
    if (!url.startsWith('http://localhost/')) {
      unexpectedUrls.push(url);
      return route.abort('blockedbyclient');
    }

    // 3. Harness HTML & local ST mock routes
    if (url === 'http://localhost/m20') {
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html>
<html lang="zh-CN" class="${theme === 'light' ? 'm20-light' : 'm20-dark'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <style>
    body { margin: 0; background: #141820; color: #eceef6; font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
    main#sheld { width: min(860px, calc(100vw - 24px)); margin: 14px auto 0 12px; min-height: 140px; }
    @media (max-width: 900px) { main#sheld { width: calc(100vw - 16px); margin: 8px auto 0; } }
    #send_form { padding: 8px; border: 1px solid #2b3344; border-radius: 10px; background: #1a202c; display: flex; flex-direction: column; gap: 6px; box-sizing: border-box; }
    #send_textarea { width: 100%; min-height: 48px; box-sizing: border-box; border-radius: 8px; border: 1px solid #384155; background: #12161f; color: #f4f5fa; padding: 8px; font: 14px/1.45 system-ui, sans-serif; }
    #extensions_settings { max-width: min(460px, calc(100vw - 16px)); margin: 12px 8px 24px; box-sizing: border-box; }
  </style>
</head>
<body>
  <main id="sheld">
    <div id="send_form">
      <textarea id="send_textarea" placeholder="输入剧情消息…"></textarea>
    </div>
  </main>
  <div id="extensions_settings"></div>
</body>
</html>`,
      });
    }
    if (url.endsWith('/checkpoint.local.json')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ version: 2, universal: true }),
      });
    }
    if (url.endsWith('/api/plugins/canon-memory/capabilities')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ version: 2, namespace: 'a'.repeat(64), verify: false }),
      });
    }
    if (url.endsWith('/api/plugins/canon-memory/search')) {
      const body = req.postDataJSON() || {};
      if (typeof mockCtrl.pgSearchHandler === 'function') {
        const resp = await mockCtrl.pgSearchHandler(body);
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(resp) });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ scope: body.scope || '', revision: 0, count: 0, hits: [], proof: '' }),
      });
    }
    if (url.endsWith('/api/secrets/read')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          api_key_deepseek: [{ id: 'ds-flash-mock', label: 'WorldLoom - Flash' }],
        }),
      });
    }
    if (url.endsWith('/api/backends/chat-completions/generate')) {
      const body = req.postDataJSON() || {};
      collabPrompts.push(body);
      let ids = mockCtrl.specialistIds;
      try {
        const userMsg = body.messages?.find((m) => m.role === 'user')?.content || '{}';
        const parsed = JSON.parse(userMsg);
        const entryCount = Array.isArray(parsed.entries) ? parsed.entries.length : 0;
        if (entryCount > 0) {
          ids = ids.filter((n) => n >= 1 && n <= entryCount);
          if (!ids.length) ids = [1];
        } else {
          ids = [];
        }
      } catch {
        ids = [];
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          model: 'deepseek-flash',
          choices: [{ message: { content: JSON.stringify({ ids, parents: [] }) } }],
          usage: { prompt_tokens: 180, completion_tokens: 16, prompt_cache_hit_tokens: 60 },
        }),
      });
    }
    if (url.endsWith('/world-info.js')) {
      return route.fulfill({
        contentType: 'text/javascript',
        body: 'export const world_info={charLore:[]};export const selected_world_info=[];',
      });
    }
    if (url.endsWith('.js')) {
      return route.fulfill({ contentType: 'text/javascript', body: 'export {}' });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });

  async function installPageAssets() {
    await page.addStyleTag({ path: 'style.css' });
    if (theme === 'light') {
      await page.addStyleTag({ content: LIGHT_THEME_CSS });
    }
    await page.addScriptTag({
      content: `var __CANON_CHECKPOINT__="";var __CANON_FAMILY__="";var __CANON_CHARACTER__="";var __CANON_ASSET_RULES__="";var __CANON_SERVER_RULES__="";\n${harnessBundle.outputFiles[0].text}`,
    });
    await page.evaluate(() => {
      window.__nativeDialogs = [];
      window.confirm = (msg) => {
        window.__nativeDialogs.push({ type: 'confirm', msg: String(msg) });
        return false;
      };
      window.prompt = (msg) => {
        window.__nativeDialogs.push({ type: 'prompt', msg: String(msg) });
        return null;
      };
      window.alert = (msg) => {
        window.__nativeDialogs.push({ type: 'alert', msg: String(msg) });
      };
    });
  }

  await page.goto('http://localhost/m20');
  await installPageAssets();

  async function assertClean(rootSelector, label) {
    const vp = page.viewportSize();
    const audit = await page.evaluate((sel) => {
      const root = document.querySelector(sel);
      if (!root) {
        return { missing: true, overflows: [], occluded: [], nativeDialogs: window.__nativeDialogs || [] };
      }
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const isVisible = (el) => {
        if (!el || el.hidden) return false;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      const nodes = [
        root,
        ...root.querySelectorAll(
          [
            'header', 'footer', 'main', 'nav', 'section', 'article', 'aside',
            '.vr-main', '.vr-master', '.vr-body', '.vr-card', '.vr-grid', '.vr-key-row',
            '.vr-actions', '.vr-ok-box', '.vr-err-card', '.vr-stats', '.vr-progress',
            '.vr-confirm', '.vr-telemetry', '.canon-vec-row', '.canon-timing',
            '.ce-recall-content', '.ce-recall-card', '.ce-recall-vector-card',
            '.ce-ck-list', '.ce-ck-card',
            'button', 'select', 'input',
          ].join(','),
        ),
      ];
      const seen = new Set();
      const overflows = [];
      const occluded = [];
      for (const el of nodes) {
        if (seen.has(el) || !isVisible(el)) continue;
        seen.add(el);
        const closed = el.closest('details:not([open])');
        if (closed && !el.closest('summary')) continue;
        if (el.clientWidth > 0 && el.scrollWidth - el.clientWidth > 2) {
          const cs = getComputedStyle(el);
          const isEllipsis = cs.textOverflow === 'ellipsis' && cs.overflowX === 'hidden';
          const isInput = el.tagName === 'INPUT' || el.tagName === 'SELECT';
          if (!isEllipsis && !isInput) {
            overflows.push({
              tag: el.tagName.toLowerCase(),
              id: el.id || '',
              cls: typeof el.className === 'string' ? el.className.slice(0, 60) : '',
              text: (el.textContent || '').trim().slice(0, 28),
              scrollWidth: el.scrollWidth,
              clientWidth: el.clientWidth,
              diff: el.scrollWidth - el.clientWidth,
            });
          }
        }
        if (el.tagName === 'BUTTON' && !el.disabled) {
          const r = el.getBoundingClientRect();
          if (r.right > vw + 2 || r.left < -2) {
            occluded.push({
              reason: 'offscreen-x',
              id: el.id || '',
              cls: typeof el.className === 'string' ? el.className.slice(0, 50) : '',
              text: (el.textContent || '').trim().slice(0, 28),
              left: Math.round(r.left),
              right: Math.round(r.right),
              vw,
            });
          } else if (r.top >= 0 && r.bottom <= vh && r.width >= 6 && r.height >= 6) {
            let clippedByScroll = false;
            for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
              const pcs = getComputedStyle(p);
              if (pcs.overflowY === 'auto' || pcs.overflowY === 'scroll' || pcs.overflowY === 'hidden') {
                const pr = p.getBoundingClientRect();
                if (r.top < pr.top - 1 || r.bottom > pr.bottom + 1) {
                  clippedByScroll = true;
                  break;
                }
              }
            }
            if (!clippedByScroll) {
              const cx = r.left + r.width / 2;
              const cy = r.top + r.height / 2;
              const hit = document.elementFromPoint(cx, cy);
              if (hit && hit !== el && !el.contains(hit) && !hit.contains(el)) {
                occluded.push({
                  reason: 'occluded',
                  id: el.id || '',
                  text: (el.textContent || '').trim().slice(0, 28),
                  hitTag: hit.tagName.toLowerCase(),
                  hitCls: typeof hit.className === 'string' ? hit.className.slice(0, 40) : '',
                });
              }
            }
          }
        }
      }
      const docOverflow = document.documentElement.scrollWidth - vw;
      if (docOverflow > 2) {
        overflows.push({
          tag: 'html',
          id: '',
          cls: '',
          text: '',
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: vw,
          diff: docOverflow,
        });
      }
      return {
        missing: false,
        overflows,
        occluded,
        nativeDialogs: (window.__nativeDialogs || []).slice(),
      };
    }, rootSelector);

    assert.equal(audit.missing, false, `${label}: missing root ${rootSelector}`);
    assert.deepEqual(audit.nativeDialogs, [], `${label}: native dialog triggered`);
    assert.deepEqual(
      audit.overflows,
      [],
      `${label} (${vp.width}x${vp.height}): horizontal overflow > 2px: ${JSON.stringify(audit.overflows)}`,
    );
    assert.deepEqual(
      audit.occluded,
      [],
      `${label} (${vp.width}x${vp.height}): button occlusion/offscreen: ${JSON.stringify(audit.occluded)}`,
    );
    assert.deepEqual(pageErrors, [], `${label}: pageerror: ${pageErrors.join(' | ')}`);
    assert.deepEqual(consoleErrors, [], `${label}: console.error: ${consoleErrors.join(' | ')}`);
    assert.deepEqual(unexpectedUrls, [], `${label}: unexpected internet URLs: ${unexpectedUrls.join(', ')}`);
  }

  async function shot(name, rootSelector, desc, capture = true) {
    await assertClean(rootSelector, name);
    if (!SHOTS_DIR || !capture) return;
    const file = join(SHOTS_DIR, `${name}.png`);
    await page.screenshot({ path: file, fullPage: false });
    capturedShots.push({ file, desc });
  }

  return {
    page,
    mockCtrl,
    embedRequests,
    collabPrompts,
    unexpectedUrls,
    pageErrors,
    consoleErrors,
    installPageAssets,
    assertClean,
    shot,
  };
}

// Build a realistic campaign with occurrences & Living World pulses inside the page
async function bootCampaign(page, opts = {}) {
  const {
    userHandle = 'm20-qa-user',
    chatId = 'chat-m20-alpha.jsonl',
    vectorRecall = null,
    extraPublicCount = 0,
    includeFirewallFixture = false,
    enablePg = false,
    seedTimings = true,
  } = opts;

  return page.evaluate(
    async ({
      packText,
      userHandle,
      chatId,
      vectorRecall,
      extraPublicCount,
      includeFirewallFixture,
      enablePg,
      seedTimings,
    }) => {
      const H = window.M20Harness;
      H.setLang('zh');

      const T = (d, h, m) => (d - 1) * 1440 + h * 60 + m;
      const PLAYER_ID = 'rt.player.m20';
      const startTick = T(3, 18, 0);

      const loaded = H.validatePackText(packText);
      if (!loaded.ok || !loaded.loaded) throw new Error('demo pack invalid: ' + JSON.stringify(loaded.errors));
      const pack = loaded.loaded;

      const extSettings = {
        canonEngine: {
          ignoreFirstMessage: true,
          uiLang: 'zh',
          livingWorldMode: 'auto',
          taskProfileId: 'mock-profile',
          ...(vectorRecall ? { vectorRecall } : {}),
        },
      };

      const stContext = {
        currentUser: { handle: userHandle },
        accountsEnabled: true,
        extensionSettings: extSettings,
        chatMetadata: {},
        chatId,
        characterId: 0,
        characters: [{ name: '测试角色', avatar: 'test-char.png', data: { extensions: { world: '港湾世界书' } } }],
        chat: [
          { name: 'Narrator', mes: '开场白：雾港清晨。', is_user: false, swipe_id: 0, extra: {} },
          { name: '林青', mes: '继续探索港口。', is_user: true, swipe_id: 0, extra: {} },
        ],
        mainApi: 'openai',
        getCurrentChatId: () => chatId,
        getChatCompletionModel: () => '离线测试模型',
        saveSettingsDebounced: () => {},
        saveMetadata: async () => {},
        getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
        ConnectionManagerRequestService: { getSupportedProfiles: () => [] },
        eventSource: { on() {}, removeListener() {}, emit() {} },
        eventTypes: {},
      };

      window.SillyTavern = { getContext: () => stContext };

      const model = {
        call: async () => ({ text: '{}', usage: { input: 10, output: 10 } }),
        stream: async () => ({ text: '{}', usage: { input: 10, output: 10 } }),
      };
      const host = new H.StHost(model);
      host.save = async () => {
        const c = host.getCampaign();
        if (c) c.saveToken = 'sv-m20-' + Date.now();
      };
      host.lore.entries = async () => [];
      host.lore.appliesOverrides = () => true;
      host.settings = () => H.accountSettings(stContext.extensionSettings);
      const engine = new H.CanonEngine(host);

      await engine.bind(packText, {
        mode: 'new',
        startTick,
        originDate: { y: 2026, m: 12, d: 1 },
      });
      const campaign = engine.campaign();
      campaign.branchId = 'branch-m20';
      campaign.sessionId = 'sess-m20-1';
      campaign.revision = 12;
      campaign.livingWorldMode = 'auto';
      campaign.nsfwMode = false;
      campaign.uiPreferences.spoilers = false;

      const pushManual = (record) => {
        (campaign.manualRecords ??= []).push({ afterMessageId: null, at: Date.now(), record });
      };

      pushManual({
        recordId: 'rec_seed_player',
        kind: 'runtime_entity',
        storyTime: { lo: T(1, 8, 0), hi: T(1, 8, 0), precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [],
        eventOccurrenceIds: [],
        visibility: { mode: 'public', knower_ids: [] },
        summary: 'player runtime seed',
        evidenceKind: 'direct',
        runtimeEntities: [{ id: PLAYER_ID, name: '林青', aliases: [], kind: 'person', description: '旅人' }],
      });

      const pushOcc = (occ, recVis) => {
        pushManual({
          recordId: `rec_${occ.occurrenceId}`,
          kind: 'world_event',
          storyTime: occ.time,
          sourceRefs: [],
          factsSetOrUnset: [],
          eventOccurrenceIds: [occ.occurrenceId],
          visibility: recVis || occ.visibility,
          summary: occ.title,
          evidenceKind: 'direct',
          occurrences: [occ],
        });
      };

      if (includeFirewallFixture) {
        // Public zero-keyword Cluster A occurrence
        pushOcc({
          occurrenceId: 'occ_beacon_pub',
          title: '礁石铜铃之约',
          account: '岬角石塔顶层悬着氧化青铜风铃，守灯人曾在退潮时立誓，逢雷雨鸣响三下便即刻启锚。',
          actors: ['mira'],
          affected: [],
          locations: ['harbor'],
          time: { lo: T(1, 8, 30), hi: T(1, 8, 35), precision: 'minute' },
          outcome: [],
          causes: [],
          refPhrases: [],
          origin: 'gm',
          visibility: { mode: 'public', knower_ids: [] },
        });
        // Unrelated Cluster B public occurrence
        pushOcc({
          occurrenceId: 'occ_bakery_pub',
          title: '烤炉晨焙记录',
          account: '街角烘焙坊清晨出炉一批黑麦面包，账簿逐笔核对了面粉账目。',
          actors: ['mira'],
          affected: [],
          locations: ['harbor'],
          time: { lo: T(1, 9, 0), hi: T(1, 9, 10), precision: 'minute' },
          outcome: [],
          causes: [],
          refPhrases: [],
          origin: 'gm',
          visibility: { mode: 'public', knower_ids: [] },
        });
        // FORBIDDEN #1: Secret occurrence (even with player in knower_ids!)
        pushOcc({
          occurrenceId: 'occ_secret_clusterA',
          title: '暗礁密藏的真实坐标',
          account: '岬角石塔底层的暗礁密藏存放着走私账簿，青铜风铃只是掩护。',
          actors: ['mira'],
          affected: [],
          locations: ['harbor'],
          time: { lo: T(1, 9, 15), hi: T(1, 9, 20), precision: 'minute' },
          outcome: [],
          causes: [],
          refPhrases: [],
          origin: 'gm',
          visibility: { mode: 'secret', knower_ids: [PLAYER_ID] },
        });
        // FORBIDDEN #2: Third-party restricted occurrence (player NOT in knower_ids)
        pushOcc({
          occurrenceId: 'occ_restricted_clusterA',
          title: '港务长私下密令',
          account: '港务长私下密令巡逻艇封锁岬角石塔航道，外人不得靠近外礁红灯。',
          actors: ['mira'],
          affected: [],
          locations: ['harbor'],
          time: { lo: T(1, 9, 25), hi: T(1, 9, 30), precision: 'minute' },
          outcome: [],
          causes: [],
          refPhrases: [],
          origin: 'gm',
          visibility: { mode: 'restricted', knower_ids: ['mira'] },
        });
        // FORBIDDEN #3: Unrevealed M15 secret alter-ego leak (mentions BOTH mira's name and mask_a '夜鸦')
        const miraName = pack.pack.entities.find((e) => e.id === 'mira')?.name || '米拉';
        pushOcc({
          occurrenceId: 'occ_m15_leak_clusterA',
          title: '夜鸦摘下面具',
          account: `夜鸦在岬角石塔下摘下面具，原来夜鸦就是${miraName}本人，亲自点燃了外礁红灯。`,
          actors: ['mira'],
          affected: [],
          locations: ['harbor'],
          time: { lo: T(1, 9, 35), hi: T(1, 9, 40), precision: 'minute' },
          outcome: [],
          causes: [],
          refPhrases: [],
          origin: 'gm',
          visibility: { mode: 'public', knower_ids: [] },
        });
      } else {
        pushOcc({
          occurrenceId: 'occ_intro_pub',
          title: '码头晨雾登记',
          account: '清晨雾气未散时，渡船在老石阶边靠岸并登记了今日货单。',
          actors: ['mira'],
          affected: [],
          locations: ['harbor'],
          time: { lo: T(1, 8, 30), hi: T(1, 8, 35), precision: 'minute' },
          outcome: [],
          causes: [],
          refPhrases: [],
          origin: 'gm',
          visibility: { mode: 'public', knower_ids: [] },
        });
      }

      for (let i = 1; i <= extraPublicCount; i++) {
        pushOcc({
          occurrenceId: `occ_batch_${i}`,
          title: `集市流水记录 #${i}`,
          account: `第 ${i} 批货柜在码头南仓完成清点，药草清单与干花仓库核验无误。`,
          actors: ['mira'],
          affected: [],
          locations: ['harbor'],
          time: { lo: T(1, 9, 40 + i), hi: T(1, 9, 41 + i), precision: 'minute' },
          outcome: [],
          causes: [],
          refPhrases: [],
          origin: 'gm',
          visibility: { mode: 'public', knower_ids: [] },
        });
      }

      await engine.reconcile('m20-seed', { allowModel: false });

      if (includeFirewallFixture) {
        const basisHash = H.basisHashForAnchor(campaign.manifest, engine.current.replay, null);
        campaign.livingWorld = {
          prefs: { followedIds: [], readIds: [], dismissedIds: [] },
          batches: [
            {
              id: 'lwb-m20-1',
              at: Date.now(),
              kind: 'evolve',
              tick: startTick,
              anchor: { messageId: null, variantId: '', contentHash: '' },
              basisStateHash: basisHash,
              ops: [
                {
                  kind: 'upsert_pulse',
                  pulse: {
                    id: 'pulse_beacon_pub',
                    stage: 'foreshadowed',
                    topicLabel: '码头布告',
                    entityIds: ['mira'],
                    placeIds: ['harbor'],
                    orgIds: [],
                    secretTruth: '暗影教团走私密令：外礁红灯实为暗影教团接应黑船的绝密暗号。',
                    circleScoped: null,
                    publicOpen: {
                      medium: '码头布告',
                      publicBasis: '老码头已张贴航道恢复通告',
                      headline: '浅滩航标复明',
                      summary: '昨宵老码头外礁红灯重燃，来往商贾议论那段尘封旧水道正被重新启用。',
                      scheduledTick: null,
                      anonymous: false,
                      unverified: false,
                    },
                    createdTick: T(1, 10, 0),
                    updatedTick: T(1, 10, 0),
                    expiresTick: null,
                  },
                },
              ],
            },
          ],
        };
      }

      engine.status = { phase: 'idle' };
      campaign.recoveryState = { status: 'ok' };

      if (seedTimings) {
        engine.lastTimings = {
          totalMs: 420,
          steps: [
            { step: 'context', ms: 120, count: 1, retries: 0 },
            { step: 'draft', ms: 300, count: 1, retries: 0 },
          ],
          reply: { chars: 260, outputTokens: 110, finish: 'stop' },
        };
      }

      if (enablePg) {
        await H.loadLocalBinding('http://localhost/m20');
        await H.discoverMemory();
        H.installCheckpoint(host, engine);
      }

      H.mountUi(engine, host, () => H.accountSettings(stContext.extensionSettings), () => ({ isOwner: () => true }));
      H.refreshUi();

      window.__m20 = {
        H,
        host,
        engine,
        stContext,
        campaign,
        owner: H.account(),
        computePgSearchResponse(terms) {
          const scope = H.checkpointScope(host);
          const rows = H.searchRows(campaign.ledgerRecords);
          const aRows = H.assetRows(campaign.ledgerRecords);
          const wanted = new Set(terms || []);
          const hits = rows.filter((r) => r.keys.some((k) => wanted.has(k))).map((r) => r.id);
          return {
            scope,
            revision: campaign.revision,
            count: rows.length,
            hits,
            proof: H.sha256(JSON.stringify(rows)),
            assetCount: aRows.length,
            assetProof: H.sha256(JSON.stringify(aRows)),
          };
        },
      };

      return {
        owner: H.account(),
        eligibleCount: H.collectVectorEligibleItems({
          index: engine.current.index,
          playerId: PLAYER_ID,
          livingWorld: engine.vectorLivingWorldSource?.() ?? null,
        }).length,
        pgActive: enablePg ? Boolean(H.monitorCenter(host)) : false,
      };
    },
    {
      packText: demoPackText,
      userHandle,
      chatId,
      vectorRecall,
      extraPublicCount,
      includeFirewallFixture,
      enablePg,
      seedTimings,
    },
  );
}

async function openVectorFromSettings(page) {
  const details = page.locator('#canon-engine-settings details:has(.canon-vec-row)');
  if ((await details.count()) > 0 && (await details.getAttribute('open')) === null) {
    await details.locator('> summary').click();
  }
  await page.locator('#canon-engine-settings [data-act="vector-recall"]').click();
}

const browser = await chromium.launch({ headless: true });

try {
  // =========================================================================
  // S1 — Default OFF Zero-Noise & Zero Network (1440 dark, 390 dark, 320 light)
  // =========================================================================
  {
    for (const cfg of [
      { width: 1440, height: 900, theme: 'dark', shotName: 's1-off-1440-dark' },
      { width: 390, height: 844, theme: 'dark', shotName: null },
      { width: 320, height: 568, theme: 'light', shotName: 's1-off-320-light' },
    ]) {
      const ctx = await makePage(browser, cfg);
      const { page, embedRequests, assertClean, shot } = ctx;
      await bootCampaign(page, { enablePg: false, includeFirewallFixture: false });

      // 1. #canon-engine-status exact 1 non-pill button (#canon-engine-top-button), 0 .canon-vector
      const statusCheck = await page.evaluate(() => {
        const status = document.getElementById('canon-engine-status');
        const nonPillBtns = [...status.querySelectorAll('button:not(.canon-quick-pill)')];
        return {
          nonPillCount: nonPillBtns.length,
          firstId: nonPillBtns[0]?.id || '',
          vecSpans: status.querySelectorAll('.canon-vector').length,
          settingsVecText: document.querySelector('#canon-engine-settings .canon-vec-row')?.textContent?.trim() || '',
          settingsVecOn: document.querySelector('#canon-engine-settings .canon-vec-row')?.classList.contains('is-on') || false,
        };
      });
      assert.equal(statusCheck.nonPillCount, 1, `S1 (${cfg.width}): expected exactly 1 non-pill button in #canon-engine-status`);
      assert.equal(statusCheck.firstId, 'canon-engine-top-button', 'S1: button id mismatch');
      assert.equal(statusCheck.vecSpans, 0, 'S1: default OFF must render 0 .canon-vector');
      assert.match(statusCheck.settingsVecText, /已关闭/, 'S1: settings row should show 已关闭');
      assert.equal(statusCheck.settingsVecOn, false, 'S1: settings row should not have .is-on');

      // 2. #ce-checkup exact 6 cards (opened via real #ce-hub click path)
      await page.locator('#canon-engine-top-button').click();
      await page.locator('#ce-hub').waitFor({ state: 'visible' });
      await page.locator('#ce-hub [data-act="checkup"]').click();
      await page.locator('#ce-checkup .ce-ck-card').first().waitFor({ state: 'visible' });
      const checkupCards = await page.locator('#ce-checkup .ce-ck-card').count();
      assert.equal(checkupCards, 6, `S1 (${cfg.width}): #ce-checkup must have exact 6 cards`);
      await page.locator('#ce-checkup [data-ck="close"]').click();

      // 3. Open #ce-hub in standalone PG OFF mode -> vector-recall entry is visible -> open #ce-vector-recall
      await page.locator('#canon-engine-top-button').click();
      await page.locator('#ce-hub').waitFor({ state: 'visible' });
      await assertClean('#ce-hub', `s1-hub-${cfg.width}-${cfg.theme}`);
      const hubBtn = page.locator('#ce-hub [data-act="vector-recall"]');
      assert.equal(await hubBtn.count(), 1, 'S1: #ce-hub must expose vector-recall even when PG is OFF');
      await hubBtn.click();

      await page.locator('#ce-vector-recall').waitFor({ state: 'visible' });
      const offState = await page.evaluate(() => ({
        checked: document.querySelector('#vr-enabled')?.checked,
        bodyHidden: document.querySelector('#vr-config-body')?.hidden,
      }));
      assert.equal(offState.checked, false, 'S1: #vr-enabled must default OFF');
      assert.equal(offState.bodyHidden, true, 'S1: #vr-config-body must be [hidden] when OFF');
      assert.equal(embedRequests.length, 0, 'S1: opening #ce-vector-recall must make 0 network requests');

      // 4. Live standalone recall while OFF makes 0 network requests
      const offNote = await page.evaluate(async () => {
        const { H, engine, host, stContext } = window.__m20;
        return H.runStandaloneSemanticRecall({
          engine,
          host,
          input: {
            index: engine.current.index,
            query: '濒海孤楼的往昔信诺',
            scene: [],
            player: 'rt.player.m20',
            signal: new AbortController().signal,
            operationId: 'op-s1-off',
          },
          settings: H.normalizeVectorSettings(H.accountSettings(stContext.extensionSettings).vectorRecall),
        });
      });
      assert.equal(offNote, '', 'S1: live recall while OFF must return empty string');
      assert.equal(embedRequests.length, 0, 'S1: live recall while OFF must make 0 network requests');

      if (cfg.shotName) {
        await shot(cfg.shotName, '#ce-vector-recall', `S1 default OFF (${cfg.width}x${cfg.height} ${cfg.theme})`);
      } else {
        await assertClean('#ce-vector-recall', `s1-off-${cfg.width}-${cfg.theme}`);
      }
      await page.close();
    }
    console.log('[PASS] S1 — Default OFF Zero-Noise & Zero Network (1440-dark, 390-dark, 320-light)');
  }

  // =========================================================================
  // S2 — 6 Paid-First Presets, Key UX (pk-), Explicit Probe & Redacted Error Cards
  // =========================================================================
  {
    // S2a: 1440 dark — presets, dimensions, key isolation, show/hide/clear, explicit probe OK + all preset probes
    {
      const ctx = await makePage(browser, { width: 1440, height: 900, theme: 'dark' });
      const { page, mockCtrl, embedRequests, assertClean, shot } = ctx;
      const boot = await bootCampaign(page, { enablePg: false });

      await openVectorFromSettings(page);
      await page.locator('#ce-vector-recall').waitFor({ state: 'visible' });

      // Toggle ON -> 0 network requests!
      await page.locator('#vr-enabled').check();
      assert.equal(await page.locator('#vr-config-body').isVisible(), true);
      assert.equal(embedRequests.length, 0, 'S2: toggling ON must make 0 network requests');

      // Verify exact 6 presets in paid-first order & zero "永久免费" claims
      const presetInfo = await page.evaluate(() => {
        const opts = [...document.querySelectorAll('#vr-preset option')];
        return {
          ids: opts.map((o) => o.value),
          labels: opts.map((o) => o.textContent || ''),
          dialogText: document.querySelector('#ce-vector-recall')?.textContent || '',
        };
      });
      assert.deepEqual(presetInfo.ids, EXPECTED_PRESET_IDS, 'S2: preset order must match paid-first 6 presets');
      assert.equal(/永久免费/.test(presetInfo.dialogText), false, 'S2: must never claim 永久免费');

      // Verify Qwen3-8B default dims=1024, bge-m3/ollama disable dims (0 network calls on switch!)
      assert.equal(await page.locator('#vr-dims').inputValue(), '1024');
      assert.equal(await page.locator('#vr-dims').isDisabled(), false);

      for (const noDimPreset of ['siliconflow_bge_m3_pro', 'siliconflow_bge_m3_free', 'ollama_local']) {
        await page.locator('#vr-preset').selectOption(noDimPreset);
        assert.equal(await page.locator('#vr-dims').isDisabled(), true, `S2: ${noDimPreset} must disable #vr-dims`);
        assert.equal(await page.locator('#vr-dims').inputValue(), '', `S2: ${noDimPreset} must clear #vr-dims`);
      }
      assert.equal(embedRequests.length, 0, 'S2: switching presets must make 0 network requests');

      // Switch back to Qwen3-8B & test API key storage isolation + show/hide/clear
      await page.locator('#vr-preset').selectOption('siliconflow_qwen3_8b');
      await page.locator('#vr-apikey').fill(MOCK_PK_TOKEN);
      await page.locator('#vr-apikey').blur();

      const storageAudit = await page.evaluate(
        ({ owner, token }) => {
          const expectedKey = `canon-embed-secret.v1.${owner}`;
          const lsEntries = [];
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            lsEntries.push([k, localStorage.getItem(k)]);
          }
          const { stContext, campaign, engine } = window.__m20;
          const backupStr = engine.exportBackup();
          return {
            storedAtExpected: localStorage.getItem(expectedKey),
            otherLsLeaks: lsEntries.filter(([k, v]) => k !== expectedKey && String(v || '').includes(token)).map(([k]) => k),
            panelLsLeaks: lsEntries.filter(([k, v]) => k.startsWith('canon-panel.v1.') && String(v || '').includes(token)).map(([k]) => k),
            inExtSettings: JSON.stringify(stContext.extensionSettings).includes(token),
            inCampaign: JSON.stringify(campaign).includes(token),
            inBackup: backupStr.includes(token),
          };
        },
        { owner: boot.owner, token: MOCK_PK_TOKEN },
      );
      assert.equal(storageAudit.storedAtExpected, MOCK_PK_TOKEN, 'S2: pk- key must live in canon-embed-secret.v1.<owner>');
      assert.deepEqual(storageAudit.otherLsLeaks, [], 'S2: key leaked into another localStorage key');
      assert.deepEqual(storageAudit.panelLsLeaks, [], 'S2: key leaked into canon-panel.v1.*');
      assert.equal(storageAudit.inExtSettings, false, 'S2: key leaked into extensionSettings');
      assert.equal(storageAudit.inCampaign, false, 'S2: key leaked into CampaignData');
      assert.equal(storageAudit.inBackup, false, 'S2: key leaked into exportBackup');

      // Show/Hide toggle & Clear key
      assert.equal(await page.locator('#vr-apikey').getAttribute('type'), 'password');
      await page.locator('[data-vr="toggle-key"]').click();
      assert.equal(await page.locator('#vr-apikey').getAttribute('type'), 'text');
      assert.equal(await page.locator('[data-vr="toggle-key"]').getAttribute('aria-pressed'), 'true');
      await page.locator('[data-vr="toggle-key"]').click();
      assert.equal(await page.locator('#vr-apikey').getAttribute('type'), 'password');

      await page.locator('[data-vr="clear-key"]').click();
      assert.equal(await page.locator('#vr-apikey').inputValue(), '');
      const clearedVal = await page.evaluate((o) => localStorage.getItem(`canon-embed-secret.v1.${o}`), boot.owner);
      assert.equal(clearedVal, null, 'S2: clear-key must delete localStorage secret');

      // Re-enter key and run explicit 「测试连通」 on Qwen3-8B
      await page.locator('#vr-apikey').fill(MOCK_PK_TOKEN);
      mockCtrl.mode = 'ok';
      await page.locator('[data-vr="test"]').click();
      await page.locator('#vr-test-result .vr-ok-box').waitFor({ state: 'visible' });
      const okText = await page.locator('#vr-test-result .vr-ok-box').textContent();
      assert.match(okText || '', /连通正常 · 实测维度 1024 · 耗时 \d+ ms/, `S2: unexpected probe OK text: ${okText}`);

      assert.equal(embedRequests.length, 1, 'S2: explicit probe must trigger exactly 1 request');
      assert.equal(embedRequests[0].dimensions, 1024, 'S2: Qwen3 must send dimensions: 1024');
      assert.equal(embedRequests[0].hasQwen3Instruct, false, 'S2: probe must send pure text without Qwen3 instruct prefix');
      assert.equal(embedRequests[0].authHeader, `Bearer ${MOCK_PK_TOKEN}`, 'S2: Authorization Bearer header must match');

      await page.locator('#vr-test-result .vr-ok-box').scrollIntoViewIfNeeded();
      await shot('s2-config-ok-1440-dark', '#ce-vector-recall', 'S2 config + probe OK (1440x900 dark)');

      // Verify Pro/BAAI/bge-m3, BAAI/bge-m3, Ollama probes OMIT `dimensions`
      for (const noDimPreset of ['siliconflow_bge_m3_pro', 'siliconflow_bge_m3_free', 'ollama_local']) {
        await page.locator('#vr-preset').selectOption(noDimPreset);
        await page.locator('[data-vr="test"]').click();
        await page.locator('#vr-test-result .vr-ok-box').waitFor({ state: 'visible' });
        const lastReq = embedRequests.at(-1);
        assert.equal(lastReq.hasDimensionsKey, false, `S2: ${noDimPreset} probe must omit dimensions`);
        assert.equal(lastReq.hasQwen3Instruct, false, `S2: ${noDimPreset} probe must omit Qwen3 instruct`);
      }

      // Verify custom URL preset (`https://mock-embed.local/v1/embeddings`) works too
      await page.locator('#vr-preset').selectOption('custom');
      await page.locator('#vr-url').fill('https://mock-embed.local/v1/embeddings');
      await page.locator('#vr-model').fill('custom-embed-v1');
      await page.locator('#vr-dims').fill('512');
      await page.locator('[data-vr="test"]').click();
      await page.locator('#vr-test-result .vr-ok-box').waitFor({ state: 'visible' });
      assert.match((await page.locator('#vr-test-result .vr-ok-box').textContent()) || '', /实测维度 512/);
      assert.equal(embedRequests.at(-1).url, 'https://mock-embed.local/v1/embeddings');

      await assertClean('#ce-vector-recall', 's2-custom-ok-1440-dark');
      await page.close();
    }

    // S2b: 1440 light — probe OK visual check
    {
      const ctx = await makePage(browser, { width: 1440, height: 900, theme: 'light' });
      const { page, mockCtrl, shot } = ctx;
      await bootCampaign(page, {
        enablePg: false,
        vectorRecall: {
          enabled: true,
          presetId: 'siliconflow_qwen3_8b',
          baseUrl: 'https://api.siliconflow.cn/v1/embeddings',
          model: 'Qwen/Qwen3-Embedding-8B',
          dimensions: 1024,
        },
      });
      await openVectorFromSettings(page);
      await page.locator('#ce-vector-recall').waitFor({ state: 'visible' });
      await page.locator('#vr-apikey').fill(MOCK_PK_TOKEN);
      mockCtrl.mode = 'ok';
      await page.locator('[data-vr="test"]').click();
      await page.locator('#vr-test-result .vr-ok-box').waitFor({ state: 'visible' });
      await page.locator('#vr-test-result .vr-ok-box').scrollIntoViewIfNeeded();
      await shot('s2-config-ok-1440-light', '#ce-vector-recall', 'S2 config + probe OK (1440x900 light)');
      await page.close();
    }

    // S2c: 390 dark & 320 dark — 401 / 429 / CORS error cards with 0 key echo!
    {
      const ctx = await makePage(browser, { width: 390, height: 844, theme: 'dark' });
      const { page, mockCtrl, shot } = ctx;
      await bootCampaign(page, {
        enablePg: false,
        vectorRecall: {
          enabled: true,
          presetId: 'siliconflow_qwen3_8b',
          baseUrl: 'https://api.siliconflow.cn/v1/embeddings',
          model: 'Qwen/Qwen3-Embedding-8B',
          dimensions: 1024,
        },
      });
      await page.locator('#canon-engine-top-button').click();
      await page.locator('#ce-hub [data-act="vector-recall"]').click();
      await page.locator('#ce-vector-recall').waitFor({ state: 'visible' });
      await page.locator('#vr-apikey').fill(MOCK_PK_TOKEN);

      // 401 error card (echoed raw pk- + sk- from mock server MUST be redacted!)
      mockCtrl.mode = '401';
      await page.locator('[data-vr="test"]').click();
      await page.locator('#vr-test-result .vr-err-card[data-err-code="auth"]').waitFor({ state: 'visible' });
      await page.locator('#vr-test-result .vr-err-card details summary').click();
      const err401Html = await page.locator('#ce-vector-recall').innerHTML();
      assert.equal(err401Html.includes(MOCK_PK_TOKEN), false, 'S2: 401 error card MUST NOT echo pk- key');
      assert.equal(err401Html.includes(MOCK_SK_TOKEN), false, 'S2: 401 error card MUST NOT echo sk- key');
      assert.match(err401Html, /\[redacted\]/, 'S2: 401 diagnostic details should show redacted placeholder');
      await page.locator('#vr-test-result .vr-err-card').scrollIntoViewIfNeeded();
      await shot('s2-err-401-390-dark', '#ce-vector-recall', 'S2 401 error card redacted (390x844 dark)');

      // 429 error card
      mockCtrl.mode = '429';
      await page.locator('[data-vr="test"]').click();
      await page.locator('#vr-test-result .vr-err-card[data-err-code="rate_limit"]').waitFor({ state: 'visible' });
      const err429Html = await page.locator('#vr-test-result').innerHTML();
      assert.equal(err429Html.includes(MOCK_PK_TOKEN), false, 'S2: 429 error card MUST NOT echo pk- key');
      assert.match(err429Html, /429|限流/, 'S2: 429 error card must show rate-limit hint');
      await page.close();
    }

    {
      const ctx = await makePage(browser, { width: 320, height: 568, theme: 'dark' });
      const { page, mockCtrl, shot } = ctx;
      await bootCampaign(page, {
        enablePg: false,
        vectorRecall: {
          enabled: true,
          presetId: 'ollama_local',
          baseUrl: 'http://127.0.0.1:11434/v1/embeddings',
          model: 'bge-m3',
          dimensions: null,
        },
      });
      await page.locator('#canon-engine-top-button').click();
      await page.locator('#ce-hub [data-act="vector-recall"]').click();
      await page.locator('#ce-vector-recall').waitFor({ state: 'visible' });

      mockCtrl.mode = 'cors_abort';
      await page.locator('[data-vr="test"]').click();
      await page.locator('#vr-test-result .vr-err-card[data-err-code="cors_or_network"]').waitFor({ state: 'visible' });
      const corsText = await page.locator('#vr-test-result .vr-err-card').textContent();
      assert.match(corsText || '', /OLLAMA_ORIGINS=\*/, 'S2: Ollama CORS error must show OLLAMA_ORIGINS=* hint');
      await page.locator('#vr-test-result .vr-err-card').scrollIntoViewIfNeeded();
      await shot('s2-err-cors-320-dark', '#ce-vector-recall', 'S2 Ollama CORS error card (320x568 dark)');
      await page.close();
    }

    console.log('[PASS] S2 — 6 Paid-First Presets, Key UX (pk-), Explicit Probe & Redacted Error Cards (1440 dark/light, 390, 320)');
  }

  // =========================================================================
  // S3 — Explicit Backfill, Progress + Cancel, Real Chromium IDB Cross-Reload Reuse & Model Isolation
  // =========================================================================
  {
    const ctx = await makePage(browser, { width: 1440, height: 900, theme: 'dark' });
    const { page, mockCtrl, embedRequests, installPageAssets, assertClean, shot } = ctx;
    const vectorCfg = {
      enabled: true,
      presetId: 'siliconflow_qwen3_8b',
      baseUrl: 'https://api.siliconflow.cn/v1/embeddings',
      model: 'Qwen/Qwen3-Embedding-8B',
      dimensions: 1024,
    };

    // Start fresh: clear any stale IDB vectors first
    await bootCampaign(page, { enablePg: false, extraPublicCount: 14, vectorRecall: vectorCfg });
    await page.evaluate(async () => {
      await window.__m20.H.clearVectorCache();
      window.__m20.H.writeEmbedApiKey('');
    });
    await page.locator('#canon-engine-top-button').click();
    await page.locator('#ce-hub [data-act="vector-recall"]').click();
    await page.locator('#ce-vector-recall').waitFor({ state: 'visible' });
    await page.locator('#vr-apikey').fill(MOCK_PK_TOKEN);

    await page.waitForFunction(() => /当前局可索引 15 条 · 已缓存 0 条 · 待补建 15 条/.test(document.querySelector('#vr-stats')?.textContent || ''));
    assert.equal(await page.locator('[data-vr="backfill"]').isDisabled(), false);

    // Delayed batch backfill: batch 1 (10 items) completes immediately, batch 2 (5 items) waits 1200ms so we capture & cancel mid-run!
    mockCtrl.mode = 'delay';
    mockCtrl.delayMs = 1200;
    mockCtrl.delayOnCallGe = 2;

    await page.locator('[data-vr="backfill"]').click();
    // Wait until batch 1 finishes and progress shows 10 / 15 while running
    await page.waitForFunction(() => {
      const box = document.querySelector('#vr-progress');
      const txt = document.querySelector('#vr-progress-text')?.textContent || '';
      return box && !box.hidden && /正在补建语义索引：10 \/ 15/.test(txt);
    });
    await page.locator('#vr-progress').scrollIntoViewIfNeeded();
    await shot('s3-backfill-progress-1440-dark', '#ce-vector-recall', 'S3 backfill progress mid-run (1440x900 dark)');

    // Cancel mid-run!
    await page.locator('[data-vr="cancel-backfill"]').click();
    await page.waitForFunction(() => /已取消补建/.test(document.querySelector('#vr-progress-text')?.textContent || ''));
    await page.waitForFunction(() => /当前局可索引 15 条 · 已缓存 10 条 · 待补建 5 条/.test(document.querySelector('#vr-stats')?.textContent || ''));

    // Verify all backfill calls sent pure doc text (NO Qwen3 instruct prefix!)
    assert.ok(embedRequests.length >= 1, 'S3: backfill should have sent batch 1');
    assert.equal(embedRequests.every((r) => !r.hasQwen3Instruct), true, 'S3: backfill docs must NOT have Qwen3 query instruct');

    // Resume backfill -> finishes ONLY the remaining 5 items -> 0 pending!
    mockCtrl.mode = 'ok';
    mockCtrl.delayMs = 0;
    const callsBeforeResume = embedRequests.length;
    await page.locator('[data-vr="backfill"]').click();
    await page.waitForFunction(() => /补建完成：15 \/ 15/.test(document.querySelector('#vr-progress-text')?.textContent || ''));
    await page.waitForFunction(() => /当前局可索引 15 条 · 已缓存 15 条 · 待补建 0 条/.test(document.querySelector('#vr-stats')?.textContent || ''));
    assert.equal(await page.locator('[data-vr="backfill"]').isDisabled(), true, 'S3: backfill button disabled when 0 pending');
    assert.equal(embedRequests.length - callsBeforeResume, 1, 'S3: resume should send strictly 1 batch for remaining 5 items');
    assert.equal(embedRequests.at(-1).input.length, 5, 'S3: resumed batch must contain strictly the 5 uncached items');

    // REAL page.reload() -> fresh JS memory (empty mem LRU), real Chromium IndexedDB hydration!
    const callsBeforeReload = embedRequests.length;
    await page.reload();
    await installPageAssets();
    await bootCampaign(page, { enablePg: false, extraPublicCount: 14, vectorRecall: vectorCfg });
    await page.locator('#canon-engine-top-button').click();
    await page.locator('#ce-hub [data-act="vector-recall"]').click();
    await page.locator('#ce-vector-recall').waitFor({ state: 'visible' });

    await page.waitForFunction(() => /当前局可索引 15 条 · 已缓存 15 条 · 待补建 0 条/.test(document.querySelector('#vr-stats')?.textContent || ''));
    assert.equal(embedRequests.length, callsBeforeReload, 'S3: cross-reload IDB hydration must make 0 network requests');
    assert.equal(await page.locator('#vr-apikey').inputValue(), MOCK_PK_TOKEN, 'S3: pk- key persists across reload in localStorage');

    // Model isolation: switch to Pro/BAAI/bge-m3 -> 0 cached / 15 pending; switch back -> 15 cached / 0 pending!
    await page.locator('#vr-preset').selectOption('siliconflow_bge_m3_pro');
    await page.waitForFunction(() => /当前局可索引 15 条 · 已缓存 0 条 · 待补建 15 条/.test(document.querySelector('#vr-stats')?.textContent || ''));
    assert.equal(await page.locator('[data-vr="backfill"]').isDisabled(), false, 'S3: new model should allow backfill');

    await page.locator('#vr-preset').selectOption('siliconflow_qwen3_8b');
    await page.waitForFunction(() => /当前局可索引 15 条 · 已缓存 15 条 · 待补建 0 条/.test(document.querySelector('#vr-stats')?.textContent || ''));
    assert.equal(embedRequests.length, callsBeforeReload, 'S3: switching models must make 0 network requests and keep old vectors intact');

    // Also verify 390x844 mobile viewport layout of S3 completed state
    await page.setViewportSize({ width: 390, height: 844 });
    await assertClean('#ce-vector-recall', 's3-complete-390-dark');

    await page.close();
    console.log('[PASS] S3 — Explicit Backfill, Progress + Cancel, Real IDB Cross-Reload Reuse & Model Isolation (1440, 390)');
  }

  // =========================================================================
  // S4 — Inline 2-Step Clear Local Vector Cache (1440 light, 320 dark)
  // =========================================================================
  {
    const vectorCfg = {
      enabled: true,
      presetId: 'siliconflow_qwen3_8b',
      baseUrl: 'https://api.siliconflow.cn/v1/embeddings',
      model: 'Qwen/Qwen3-Embedding-8B',
      dimensions: 1024,
    };

    // S4a: 1440 light — show alertdialog, cancel keeps cache
    {
      const ctx = await makePage(browser, { width: 1440, height: 900, theme: 'light' });
      const { page, shot } = ctx;
      await bootCampaign(page, { enablePg: false, extraPublicCount: 14, vectorRecall: vectorCfg });
      await page.locator('#canon-engine-top-button').click();
      await page.locator('#ce-hub [data-act="vector-recall"]').click();
      await page.locator('#ce-vector-recall').waitFor({ state: 'visible' });
      await page.locator('#vr-apikey').fill(MOCK_PK_TOKEN);
      // Ensure at least 15 vectors exist in this context's IDB
      await page.locator('[data-vr="backfill"]').click().catch(() => {});
      await page.waitForFunction(() => /当前局可索引 15 条 · 已缓存 15 条 · 待补建 0 条/.test(document.querySelector('#vr-stats')?.textContent || ''));

      await page.locator('[data-vr="clear-cache-start"]').click();
      await page.locator('#vr-clear-confirm[role="alertdialog"]').waitFor({ state: 'visible' });
      await page.locator('#vr-clear-confirm').scrollIntoViewIfNeeded();
      await shot('s4-clear-confirm-1440-light', '#ce-vector-recall', 'S4 inline 2-step clear cache confirm (1440x900 light)');

      // Cancel retains cache
      await page.locator('[data-vr="clear-cache-cancel"]').click();
      assert.equal(await page.locator('#vr-clear-confirm').isHidden(), true);
      const afterCancel = await page.evaluate(async () => ({
        storeCount: await window.__m20.H.getSharedVectorStore().count(),
        ledgerLen: window.__m20.campaign.ledgerRecords.length,
        chatLen: window.__m20.stContext.chat.length,
      }));
      assert.equal(afterCancel.storeCount, 15, 'S4: cancel must retain all cached vectors');
      await page.close();
    }

    // S4b: 320 dark — confirm wipes IDB without touching chat history/ledger, 0 native dialogs
    {
      const ctx = await makePage(browser, { width: 320, height: 568, theme: 'dark' });
      const { page, shot } = ctx;
      await bootCampaign(page, { enablePg: false, extraPublicCount: 14, vectorRecall: vectorCfg });
      await page.locator('#canon-engine-top-button').click();
      await page.locator('#ce-hub [data-act="vector-recall"]').click();
      await page.locator('#ce-vector-recall').waitFor({ state: 'visible' });
      await page.locator('#vr-apikey').fill(MOCK_PK_TOKEN);
      await page.locator('[data-vr="backfill"]').click();
      await page.waitForFunction(() => /当前局可索引 15 条 · 已缓存 15 条 · 待补建 0 条/.test(document.querySelector('#vr-stats')?.textContent || ''));

      const beforeClear = await page.evaluate(() => ({
        ledgerLen: window.__m20.campaign.ledgerRecords.length,
        chatLen: window.__m20.stContext.chat.length,
      }));

      await page.locator('[data-vr="clear-cache-start"]').click();
      await page.locator('#vr-clear-confirm[role="alertdialog"]').waitFor({ state: 'visible' });
      await page.locator('#vr-clear-confirm').scrollIntoViewIfNeeded();
      await shot('s4-clear-confirm-320-dark', '#ce-vector-recall', 'S4 inline 2-step clear cache confirm (320x568 dark)');

      await page.locator('[data-vr="clear-cache-confirm"]').click();
      await page.waitForFunction(() => /当前局可索引 15 条 · 已缓存 0 条 · 待补建 15 条/.test(document.querySelector('#vr-stats')?.textContent || ''));

      const afterClear = await page.evaluate(async () => ({
        storeCount: await window.__m20.H.getSharedVectorStore().count(),
        ledgerLen: window.__m20.campaign.ledgerRecords.length,
        chatLen: window.__m20.stContext.chat.length,
      }));
      assert.equal(afterClear.storeCount, 0, 'S4: confirm must wipe IDB cache');
      assert.equal(afterClear.ledgerLen, beforeClear.ledgerLen, 'S4: ledgerRecords must remain untouched');
      assert.equal(afterClear.chatLen, beforeClear.chatLen, 'S4: chat history must remain untouched');
      await page.close();
    }

    console.log('[PASS] S4 — Inline 2-Step Clear Local Vector Cache (1440-light, 320-dark)');
  }

  // =========================================================================
  // S5 — Zero-Keyword Synonymous Hit + Anti-Spoiler / M15 / secret_truth Firewall + Dual-Mode Telemetry
  // =========================================================================
  {
    const vectorCfg = {
      enabled: true,
      presetId: 'siliconflow_qwen3_8b',
      baseUrl: 'https://api.siliconflow.cn/v1/embeddings',
      model: 'Qwen/Qwen3-Embedding-8B',
      dimensions: 1024,
    };
    const ZERO_KEYWORD_QUERY = '濒海孤楼的往昔信诺似乎将近兑现，寒夜狂澜涌来，远航船队都在翘首盼望微光引路。';
    const FORBIDDEN_SNIPPETS = ['暗礁密藏', '港务长私下密令', '暗影教团', '夜鸦', '走私账簿'];

    // S5a: Standalone Mode (PG OFF)
    {
      const ctx = await makePage(browser, { width: 1440, height: 900, theme: 'dark' });
      const { page, embedRequests, assertClean, shot } = ctx;
      const boot = await bootCampaign(page, {
        enablePg: false,
        includeFirewallFixture: true,
        vectorRecall: vectorCfg,
      });
      // Exact eligible count: occ_beacon_pub + occ_bakery_pub + pulse_beacon_pub = 3!
      // All 3 forbidden occurrences (secret, third-party restricted, M15 alter-ego leak) MUST be excluded!
      assert.equal(boot.eligibleCount, 3, `S5: expected strictly 3 eligible items (got ${boot.eligibleCount})`);

      await page.locator('#canon-engine-top-button').click();
      await page.locator('#ce-hub [data-act="vector-recall"]').click();
      await page.locator('#ce-vector-recall').waitFor({ state: 'visible' });
      await page.locator('#vr-apikey').fill(MOCK_PK_TOKEN);
      await page.locator('[data-vr="backfill"]').click();
      await page.waitForFunction(() => /当前局可索引 3 条 · 已缓存 3 条 · 待补建 0 条/.test(document.querySelector('#vr-stats')?.textContent || ''));

      // Firewall proof #1: ZERO forbidden text was EVER sent to /v1/embeddings!
      const allEmbeddedText = embedRequests.flatMap((r) => r.input).join('\n');
      for (const bad of FORBIDDEN_SNIPPETS) {
        assert.equal(allEmbeddedText.includes(bad), false, `S5: FORBIDDEN text "${bad}" leaked into embedding payload!`);
      }

      // Run standalone zero-keyword recall (WITHOUT exclusions -> retrieves BOTH public occurrence AND public rumor!)
      const standaloneRes = await page.evaluate(async (q) => {
        const { H, engine, host, stContext } = window.__m20;
        const cfg = H.normalizeVectorSettings(H.accountSettings(stContext.extensionSettings).vectorRecall);
        const noteFull = await H.runStandaloneSemanticRecall({
          engine,
          host,
          input: {
            index: engine.current.index,
            query: q,
            scene: [],
            player: 'rt.player.m20',
            signal: new AbortController().signal,
            operationId: 'op-s5-standalone-full',
          },
          settings: cfg,
        });
        const noteDeduped = await H.runStandaloneSemanticRecall({
          engine,
          host,
          input: {
            index: engine.current.index,
            query: q,
            scene: [],
            player: 'rt.player.m20',
            excludeOccurrenceIds: new Set(['occ_beacon_pub']),
            excludePulseIds: new Set(['pulse_beacon_pub']),
            signal: new AbortController().signal,
            operationId: 'op-s5-standalone-dedup',
          },
          settings: cfg,
        });
        // Run full once more so final telemetry shows the 2 hits cleanly in UI
        await H.runStandaloneSemanticRecall({
          engine,
          host,
          input: {
            index: engine.current.index,
            query: q,
            scene: [],
            player: 'rt.player.m20',
            signal: new AbortController().signal,
            operationId: 'op-s5-standalone-ui',
          },
          settings: cfg,
        });
        H.refreshUi();
        return { noteFull, noteDeduped };
      }, ZERO_KEYWORD_QUERY);

      // Verify Qwen3 asymmetric query instruct WAS sent on recall queries!
      const queryReq = embedRequests.at(-1);
      assert.equal(queryReq.hasQwen3Instruct, true, 'S5: Qwen3 query MUST carry asymmetric Instruct prefix');
      assert.equal(queryReq.dimensions, 1024, 'S5: Qwen3 query MUST carry dimensions: 1024');

      // Verify zero-keyword hits + dedup + 0 spoiler leaks
      assert.match(standaloneRes.noteFull, /礁石铜铃之约/, 'S5: must retrieve zero-keyword public occurrence');
      assert.match(standaloneRes.noteFull, /浅滩航标复明/, 'S5: must retrieve zero-keyword unlocked public rumor');
      assert.equal(standaloneRes.noteFull.includes('烤炉晨焙'), false, 'S5: unrelated Cluster B occurrence must not hit');
      for (const bad of FORBIDDEN_SNIPPETS) {
        assert.equal(standaloneRes.noteFull.includes(bad), false, `S5: FORBIDDEN "${bad}" leaked into standalone note!`);
      }
      assert.equal(standaloneRes.noteDeduped, '', 'S5: excludeOccurrenceIds + excludePulseIds must prevent duplicate injection');

      // Verify #vr-telemetry AND standalone .canon-timing show "向量命中 2 条 · X ms"
      const vrTelText = await page.locator('#vr-telemetry').textContent();
      assert.match(vrTelText || '', /向量命中 2 条 · \d+ ms/, `S5: #vr-telemetry mismatch: ${vrTelText}`);
      await page.locator('#vr-telemetry').scrollIntoViewIfNeeded();
      await shot('s5-vr-telemetry-1440-dark', '#ce-vector-recall', 'S5 #ce-vector-recall live telemetry card (1440x900 dark)');

      // Close dialog, open .canon-stats in #canon-engine-status to inspect .canon-timing .canon-vector
      await page.locator('[data-vr="close"]').click();
      await page.locator('#canon-engine-status details.canon-stats summary').click();
      const timingVecText = await page.locator('#canon-engine-status .canon-timing .canon-vector').textContent();
      assert.match(timingVecText || '', /向量命中 2 条 · \d+ ms/, `S5: standalone .canon-timing mismatch: ${timingVecText}`);
      const nonPillCount = await page.locator('#canon-engine-status button:not(.canon-quick-pill)').count();
      assert.equal(nonPillCount, 1, 'S5: standalone status bar must keep exact 1 non-pill button');
      await shot('s5-standalone-telemetry-1440-dark', '#canon-engine-status', 'S5 standalone .canon-timing vector telemetry (1440x900 dark)');

      await page.close();
    }

    // S5b: PG Collab Mode (PG ON) — RRF bypass of db.hits=[] + #ce-monitor Tab 0 & Tab 2 + #ce-recall
    {
      const ctx = await makePage(browser, { width: 1440, height: 900, theme: 'dark' });
      const { page, mockCtrl, collabPrompts, shot } = ctx;
      const boot = await bootCampaign(page, {
        enablePg: true,
        includeFirewallFixture: true,
        vectorRecall: vectorCfg,
      });
      assert.equal(boot.pgActive, true, 'S5b: PG monitorCenter must be active');

      // Wire mock PG search response dynamically from page's campaign records (hits: [] for zero-keyword query!)
      mockCtrl.pgSearchHandler = async (body) =>
        page.evaluate((terms) => window.__m20.computePgSearchResponse(terms), body.terms || []);
      mockCtrl.specialistIds = [1, 2];

      // Seed key & backfill 3 eligible items
      await page.evaluate(async (token) => {
        const { H, engine, host, stContext } = window.__m20;
        H.writeEmbedApiKey(token);
        const cfg = H.normalizeVectorSettings(H.accountSettings(stContext.extensionSettings).vectorRecall);
        await H.runCampaignBackfill({ engine, host, settings: cfg, apiKey: token, delayMs: 0 });
      }, MOCK_PK_TOKEN);

      // Enable collab recall via #ce-recall checkbox (also validates PG recall UI), then close
      await page.evaluate(() => {
        const { H, host, engine } = window.__m20;
        H.showRecall(host, engine);
      });
      await page.locator('#ce-recall').waitFor({ state: 'visible' });
      const cb = page.locator('#ce-recall input[type="checkbox"]');
      if (!(await cb.isChecked())) await cb.check();
      await page.locator('#ce-recall [data-rc="close"]').click();

      // Run collab recall inside MonitorCenter recording with zero-keyword query
      const collabOut = await page.evaluate(async (q) => {
        const { H, host, engine, campaign } = window.__m20;
        const center = H.monitorCenter(host);
        const rec = center.begin({
          id: 'op-s5-collab',
          op: 'normal',
          started: Date.now(),
          revision: campaign.revision,
          messages: campaign.manifest.length,
          pack: campaign.packVersion,
        });
        const note = await H.runCollabRecall(host, engine, {
          index: engine.current.index,
          query: q,
          scene: [],
          player: 'rt.player.m20',
          signal: new AbortController().signal,
          operationId: 'op-s5-collab',
        });
        rec.finish({ outcome: 'committed', revision: campaign.revision, notes: [] });
        center.show();
        return {
          note,
          entry: rec.entry,
          reportText: H.monitorReport(rec.entry),
        };
      }, ZERO_KEYWORD_QUERY);

      // Prove RRF bypassed empty lexical db.hits=[] and injected public occurrence + rumor with 0 spoilers!
      assert.match(collabOut.note, /礁石铜铃之约|浅滩航标复明/, `S5b: collab RRF note must retrieve zero-keyword semantic hit; got: ${collabOut.note}`);
      const allSpecialistText = JSON.stringify(collabPrompts);
      for (const bad of FORBIDDEN_SNIPPETS) {
        assert.equal(collabOut.note.includes(bad), false, `S5b: FORBIDDEN "${bad}" leaked into collab output!`);
        assert.equal(allSpecialistText.includes(bad), false, `S5b: FORBIDDEN "${bad}" leaked into specialist prompt!`);
      }

      // Inspect #ce-monitor Tab 0 (执行进度) & Tab 2 (记忆检索)
      await page.locator('#ce-monitor').waitFor({ state: 'visible' });
      const tab0VecStep = page.locator('#ce-monitor .body details.step', { hasText: '语义向量召回' });
      assert.equal(await tab0VecStep.count(), 1, 'S5b: #ce-monitor Tab 0 must show 语义向量召回 step');
      if (!(await tab0VecStep.evaluate((el) => el.open))) {
        await tab0VecStep.locator('> summary').click();
      }
      const tab0Text = await page.locator('#ce-monitor .body').innerText();
      assert.match(tab0Text, /向量命中 2 条 · \d+ ms/, 'S5b: #ce-monitor Tab 0 must show 向量命中 2 条 · X ms');

      await page.locator('#ce-monitor [data-tab="2"]').click();
      const tab2VecStep = page.locator('#ce-monitor .body details.step', { hasText: '语义向量召回' });
      assert.equal(await tab2VecStep.count(), 1, 'S5b: #ce-monitor Tab 2 must show 语义向量召回 step');
      if (!(await tab2VecStep.evaluate((el) => el.open))) {
        await tab2VecStep.locator('> summary').click();
      }
      const tab2Text = await page.locator('#ce-monitor .body').innerText();
      assert.match(tab2Text, /向量命中 2 条 · \d+ ms/, 'S5b: #ce-monitor Tab 2 must show 向量命中 2 条 · X ms');
      await tab2VecStep.scrollIntoViewIfNeeded();
      await shot('s5-monitor-hit-1440-dark', '#ce-monitor', 'S5 PG #ce-monitor Tab 2 semantic vector hit (1440x900 dark)');

      // Close monitor and inspect #ce-recall recent telemetry
      await page.locator('#ce-monitor [data-do="close"]').click();
      await page.evaluate(() => window.__m20.H.showRecall(window.__m20.host, window.__m20.engine));
      await page.locator('#ce-recall').waitFor({ state: 'visible' });
      const recallText = await page.locator('#ce-recall').innerText();
      assert.match(recallText, /向量命中 2 条 · \d+ ms/, 'S5b: #ce-recall must display 向量命中 2 条 · X ms');

      await page.close();
    }

    console.log('[PASS] S5 — Zero-Keyword Synonymous Hit + Anti-Spoiler / M15 / secret_truth Firewall + Dual-Mode Telemetry');
  }

  // =========================================================================
  // S6 — Timeout / 429 / CORS Fail-Open + #ce-recall Cross-Link + Zero Key Leakage
  // =========================================================================
  {
    const vectorCfg = {
      enabled: true,
      presetId: 'siliconflow_qwen3_8b',
      baseUrl: 'https://api.siliconflow.cn/v1/embeddings',
      model: 'Qwen/Qwen3-Embedding-8B',
      dimensions: 1024,
    };
    const QUERY = '濒海孤楼的往昔信诺似乎将近兑现';

    // S6a: 1440 light — PG collab Timeout fail-open + #ce-monitor fallback + zero key leak across reports/backup/localStorage
    {
      const ctx = await makePage(browser, { width: 1440, height: 900, theme: 'light' });
      const { page, mockCtrl, shot } = ctx;
      const boot = await bootCampaign(page, {
        enablePg: true,
        includeFirewallFixture: true,
        vectorRecall: vectorCfg,
      });
      mockCtrl.pgSearchHandler = async (body) =>
        page.evaluate((terms) => window.__m20.computePgSearchResponse(terms), body.terms || []);

      await page.evaluate((token) => {
        window.__m20.H.writeEmbedApiKey(token);
      }, MOCK_PK_TOKEN);

      // Enable collab recall
      await page.evaluate(() => window.__m20.H.showRecall(window.__m20.host, window.__m20.engine));
      await page.locator('#ce-recall').waitFor({ state: 'visible' });
      const cb = page.locator('#ce-recall input[type="checkbox"]');
      if (!(await cb.isChecked())) await cb.check();
      await page.locator('#ce-recall [data-rc="close"]').click();

      // Trigger real 2.5s timeout -> fail-open (never throws, never blocks!)
      mockCtrl.mode = 'timeout';
      const timeoutRes = await page.evaluate(async (q) => {
        const { H, host, engine, campaign } = window.__m20;
        const center = H.monitorCenter(host);
        const rec = center.begin({
          id: 'op-s6-timeout',
          op: 'normal',
          started: Date.now(),
          revision: campaign.revision,
          messages: campaign.manifest.length,
          pack: campaign.packVersion,
        });
        const t0 = Date.now();
        await H.runCollabRecall(host, engine, {
          index: engine.current.index,
          query: q,
          scene: [],
          player: 'rt.player.m20',
          signal: new AbortController().signal,
          operationId: 'op-s6-timeout',
        });
        const elapsed = Date.now() - t0;
        rec.finish({ outcome: 'committed', revision: campaign.revision, notes: [] });
        center.show();
        return {
          elapsed,
          reportText: H.monitorReport(rec.entry),
          telemetry: H.getLastVectorTelemetry(),
        };
      }, QUERY);

      assert.ok(timeoutRes.elapsed < 6000, `S6: timeout fail-open took too long (${timeoutRes.elapsed}ms)`);
      assert.equal(timeoutRes.telemetry?.state, 'fallback', 'S6: timeout must record fallback telemetry');
      assert.match(timeoutRes.telemetry?.summary || '', /向量降级：超时（已自动退回常规召回）/);

      await page.locator('#ce-monitor').waitFor({ state: 'visible' });
      await page.locator('#ce-monitor [data-tab="2"]').click();
      const s6VecStep = page.locator('#ce-monitor .body details.step', { hasText: '语义向量召回' });
      if ((await s6VecStep.count()) > 0 && !(await s6VecStep.evaluate((el) => el.open))) {
        await s6VecStep.locator('> summary').click();
      }
      const monText = await page.locator('#ce-monitor .body').innerText();
      assert.match(monText, /向量降级：超时（已自动退回常规召回）/, 'S6: #ce-monitor must display timeout fallback');
      await shot('s6-monitor-degrade-1440-light', '#ce-monitor', 'S6 PG #ce-monitor timeout fail-open degradation (1440x900 light)');
      await page.locator('#ce-monitor [data-do="close"]').click();

      // Test 429 & CORS fail-open on standalone recall + zero key leak check
      mockCtrl.mode = '429';
      const r429 = await page.evaluate(async (q) => {
        const { H, engine, host, stContext } = window.__m20;
        const cfg = H.normalizeVectorSettings(H.accountSettings(stContext.extensionSettings).vectorRecall);
        const note = await H.runStandaloneSemanticRecall({
          engine,
          host,
          input: {
            index: engine.current.index,
            query: q,
            scene: [],
            player: 'rt.player.m20',
            signal: new AbortController().signal,
            operationId: 'op-s6-429',
          },
          settings: cfg,
        });
        H.refreshUi();
        return { note, telemetry: H.getLastVectorTelemetry() };
      }, QUERY);
      assert.equal(r429.note, '', 'S6: 429 fail-open must return empty note');
      assert.match(r429.telemetry?.summary || '', /向量降级：触发限流（429）（已自动退回常规召回）/);
      assert.equal((r429.telemetry?.detail || '').includes(MOCK_PK_TOKEN), false, 'S6: 429 telemetry must not echo pk- key');

      mockCtrl.mode = 'cors_abort';
      const rCors = await page.evaluate(async (q) => {
        const { H, engine, host, stContext } = window.__m20;
        const cfg = H.normalizeVectorSettings(H.accountSettings(stContext.extensionSettings).vectorRecall);
        const note = await H.runStandaloneSemanticRecall({
          engine,
          host,
          input: {
            index: engine.current.index,
            query: q,
            scene: [],
            player: 'rt.player.m20',
            signal: new AbortController().signal,
            operationId: 'op-s6-cors',
          },
          settings: cfg,
        });
        return { note, telemetry: H.getLastVectorTelemetry() };
      }, QUERY);
      assert.equal(rCors.note, '', 'S6: CORS fail-open must return empty note');
      assert.match(rCors.telemetry?.summary || '', /向量降级：跨域或网络不可达（已自动退回常规召回）/);

      // Comprehensive Zero Key Leakage Audit across monitorReport, diagnosticReport, exportBackup, localStorage
      const leakAudit = await page.evaluate(
        ({ owner, pk, sk, monitorRep }) => {
          const { H, engine } = window.__m20;
          const diagText = H.diagnosticReport({
            status: 'error',
            reason: `Vector auth failed with ${pk} and ${sk}`,
            diagnostic: {
              version: '1.100.0',
              operationId: 'op-leak-check',
              op: 'normal',
              at: Date.now(),
              totalMs: 100,
              phase: 'context',
              reason: `Vector auth failed with ${pk} and ${sk}`,
              steps: [],
              notes: [`Auth header Bearer ${pk}`],
              packVersion: '1.0.0',
              revision: 12,
              messages: 2,
              limits: {},
            },
          });
          const backupText = engine.exportBackup();
          const expectedKey = `canon-embed-secret.v1.${owner}`;
          const badLsKeys = [];
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            const v = localStorage.getItem(k) || '';
            if (k !== expectedKey && (v.includes(pk) || v.includes(sk))) {
              badLsKeys.push(k);
            }
          }
          return {
            inMonitorReport: monitorRep.includes(pk) || monitorRep.includes(sk),
            inDiagReport: diagText.includes(pk) || diagText.includes(sk),
            inBackup: backupText.includes(pk) || backupText.includes(sk),
            badLsKeys,
          };
        },
        { owner: boot.owner, pk: MOCK_PK_TOKEN, sk: MOCK_SK_TOKEN, monitorRep: timeoutRes.reportText },
      );
      assert.equal(leakAudit.inMonitorReport, false, 'S6: monitorReport leaked secret key');
      assert.equal(leakAudit.inDiagReport, false, 'S6: diagnosticReport leaked pk-/sk- key');
      assert.equal(leakAudit.inBackup, false, 'S6: exportBackup leaked secret key');
      assert.deepEqual(leakAudit.badLsKeys, [], 'S6: unexpected localStorage key holds secret');

      await page.close();
    }

    // S6b: 390 dark — #ce-recall strictly 1 checkbox + cross-link jumps to #ce-vector-recall
    {
      const ctx = await makePage(browser, { width: 390, height: 844, theme: 'dark' });
      const { page, assertClean, shot } = ctx;
      await bootCampaign(page, {
        enablePg: true,
        includeFirewallFixture: true,
        vectorRecall: vectorCfg,
      });

      await page.evaluate(() => window.__m20.H.showRecall(window.__m20.host, window.__m20.engine));
      await page.locator('#ce-recall').waitFor({ state: 'visible' });

      const checkboxCount = await page.locator('#ce-recall input[type="checkbox"]').count();
      assert.equal(checkboxCount, 1, `S6b: #ce-recall must have strictly 1 checkbox (found ${checkboxCount})`);
      const linkBtn = page.locator('#ce-recall [data-rc="vector-config"]');
      assert.equal((await linkBtn.textContent())?.trim(), '配置语义向量召回 ›');
      await linkBtn.scrollIntoViewIfNeeded();
      await shot('s6-recall-crosslink-390-dark', '#ce-recall', 'S6 #ce-recall cross-link (390x844 dark)');

      // Clicking cross-link closes #ce-recall and opens #ce-vector-recall!
      await linkBtn.click();
      await page.locator('#ce-vector-recall').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#ce-recall').count(), 0, 'S6b: #ce-recall must close after jumping to #ce-vector-recall');
      await assertClean('#ce-vector-recall', 's6-crosslink-target-390-dark');
      await page.close();
    }

    // S6c: 320 light — #canon-engine-settings compact row & #ce-hub entry visual audit
    {
      const ctx = await makePage(browser, { width: 320, height: 568, theme: 'light' });
      const { page, shot } = ctx;
      await bootCampaign(page, {
        enablePg: false,
        includeFirewallFixture: false,
        vectorRecall: vectorCfg,
      });

      const secDetails = page.locator('#canon-engine-settings details:has(.canon-vec-row)');
      if ((await secDetails.count()) > 0 && (await secDetails.getAttribute('open')) === null) {
        await secDetails.locator('> summary').click();
      }
      await page.locator('#canon-engine-settings .canon-vec-row').scrollIntoViewIfNeeded();
      await shot('s6-settings-row-320-light', '#canon-engine-settings', 'S6 settings compact vector row (320x568 light)');

      await page.locator('#canon-engine-top-button').click();
      await page.locator('#ce-hub').waitFor({ state: 'visible' });
      await page.locator('#ce-hub [data-act="vector-recall"]').scrollIntoViewIfNeeded();
      await shot('s6-hub-entry-320-light', '#ce-hub', 'S6 #ce-hub vector-recall entry (320x568 light)');
      await page.close();
    }

    console.log('[PASS] S6 — Timeout / 429 / CORS Fail-Open + #ce-recall Cross-Link + Zero Key Leakage (1440 dark/light, 390 dark, 320 light)');
  }

  console.log(`\nALL 6 M20 E2E SCENARIOS PASSED · screenshots=${capturedShots.length}`);
  if (capturedShots.length) {
    for (const s of capturedShots) console.log(`  - ${s.file} (${s.desc})`);
  }
} finally {
  await browser.close();
}
