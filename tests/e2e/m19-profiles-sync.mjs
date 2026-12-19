// Offline Playwright multi-viewport & dark/light E2E + visual audit for WorldLoom M19:
// - S1: Single-World Zero-Noise & Legacy Parity (1440x900 dark, 390x844 dark, 320x568 light)
// - S2: World Profile Lifecycle, Key Isolation & Chat Auto-Binding (1440x900 dark/light, 390x844 dark, 320x568 dark)
// - S3: Zero-eval EJS Ref Scanner + Transitive Cycles + Hash Invariance (1440x900, 390x844)
// - S4: Universal Title Grouping ZH/JA/EN (1440x900, 390x844, 320x568 light)
// - S5: Baseline Diff + 1-Click Incremental Sync + Ghost Eviction + heldBack Bypass (1440x900 dark/light, 390x844)
// - S6: Cross-Save Swap Guard (>=45% anti-bleed) + Backup-Before-Write + Anti-Resurrection (1440x900 dark/light, 390x844, 320x568)
// Zero network, zero ST server, zero paid LLM calls. Writes ZERO files unless `--shots <abs-dir>` (or M19_SHOTS_DIR) is passed.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { chromium } = createRequire(process.env.PLAYWRIGHT_PATH || import.meta.url)('playwright');

function parseShotsDir() {
  const args = process.argv.slice(2);
  const idx = args.indexOf('--shots');
  if (idx >= 0 && args[idx + 1]) return resolve(args[idx + 1]);
  const eq = args.find((a) => a.startsWith('--shots='));
  if (eq) return resolve(eq.slice('--shots='.length));
  if (process.env.M19_SHOTS_DIR) return resolve(process.env.M19_SHOTS_DIR);
  return '';
}

const SHOTS_DIR = parseShotsDir();
if (SHOTS_DIR) mkdirSync(SHOTS_DIR, { recursive: true });

// Sanity-verify built dist/index.js includes M19 markers & style.css is present
const distText = readFileSync('dist/index.js', 'utf8');
for (const marker of [
  'ce-world-profiles',
  'at-diff-banner',
  'at-ejs-bar',
  'at-groups-wrap',
  'ce-ck-confirm',
  'ch-profile-hint',
]) {
  assert.ok(distText.includes(marker), `dist/index.js missing M19 marker "${marker}" (rebuild required)`);
}

const demoPackText = readFileSync('examples/demo/demo.canon.json', 'utf8');

const harnessBundle = await build({
  stdin: {
    contents: `
      export {
        CanonEngine,
        DEFAULT_SETTINGS,
        validatePackText,
        sha256,
        buildWorldbookBaseline,
        diffWorldbookBaseline,
        computeBaselineRestorePlan,
        setLang,
      } from './src/core';
      export { StHost } from './src/hosts/sillytavern/st';
      export { mountUi, refreshUi, openWorldProfilesDialog } from './src/hosts/sillytavern/ui';
      export { openAtlas } from './src/hosts/sillytavern/atlas-ui';
      export { openCheckup, leaveCheckup } from './src/hosts/sillytavern/checkup-ui';
      export { baseCardKey, cardKey, activeWorldProfileId, booksForCard, scanBooks } from './src/hosts/sillytavern/atlas-source';
      export { possibleRevisions } from './src/hosts/sillytavern/atlas-pipeline';
      export { atlasDraft } from './src/hosts/sillytavern/atlas-pack';
      export { encodeWorld } from './src/hosts/sillytavern/world-draft';
      export { mappingKey } from './src/hosts/sillytavern/card-map';
      export {
        getCardProfileRegistry,
        listCardProfiles,
        deriveProfileCardKey,
      } from './src/hosts/sillytavern/world-profiles';
      export { account, localRecord } from './src/hosts/sillytavern/world-files';
      export { readCardPeriodState, updateCardPeriodState } from './src/hosts/sillytavern/atlas-aliases';
      export { accountSettings } from './src/hosts/sillytavern/settings';
    `,
    resolveDir: process.cwd(),
  },
  format: 'iife',
  globalName: 'M19Harness',
  bundle: true,
  write: false,
});

const LIGHT_THEME_CSS = `
  html.m19-light body { background: #eef1f6 !important; color: #181c26 !important; }
  html.m19-light #send_form { background: #ffffff !important; border-color: #cbd3e1 !important; }
  html.m19-light #send_textarea { background: #ffffff !important; color: #181c26 !important; border-color: #b6c0d4 !important; }
  html.m19-light :is(
    .canon-status,#canon-engine-settings,.canon-graph-panel,.canon-inspector,.ci-big,.canon-report,
    .canon-modal-backdrop,.canon-tip,#ce-hub,#ce-guide,#ce-bridge,#ce-workshop,#ce-monitor,#ce-recall,
    #ce-overview,#ce-prompts,#ce-lore-manager,#ce-checkup,#ce-studio,#ce-atlas,#ce-world-profiles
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

const capturedShots = [];

async function makePage(browser, { width, height, theme = 'dark' }) {
  const isMobile = width < 900;
  const page = await browser.newPage({
    viewport: { width, height },
    isMobile,
    hasTouch: isMobile,
  });
  page.setDefaultTimeout(7000);
  const pageErrors = [];
  const consoleErrors = [];
  const atlasDb = new Map();
  let activeJobPhase = 'idle';

  page.on('pageerror', (err) => pageErrors.push(String(err?.stack || err?.message || err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (!url.startsWith('http://localhost/')) {
      return route.abort('blockedbyclient');
    }
    if (url.endsWith('/world-info.js')) {
      return route.fulfill({
        contentType: 'text/javascript',
        body: 'export const world_info={get charLore(){return window.__charLore||[];}};export const selected_world_info=[];',
      });
    }
    if (url.endsWith('.js')) {
      return route.fulfill({ contentType: 'text/javascript', body: 'export {}' });
    }
    if (url === 'http://localhost/m19') {
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html>
<html lang="zh-CN" class="${theme === 'light' ? 'm19-light' : 'm19-dark'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <style>
    body { margin: 0; background: #141820; color: #eceef6; font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
    main#sheld { width: min(860px, calc(100vw - 24px)); margin: 14px auto 0 12px; min-height: 160px; }
    @media (max-width: 900px) { main#sheld { width: calc(100vw - 16px); margin: 8px auto 0; } }
    #send_form { padding: 8px; border: 1px solid #2b3344; border-radius: 10px; background: #1a202c; display: flex; flex-direction: column; gap: 6px; box-sizing: border-box; }
    #send_textarea { width: 100%; min-height: 52px; box-sizing: border-box; border-radius: 8px; border: 1px solid #384155; background: #12161f; color: #f4f5fa; padding: 8px; font: 14px/1.45 system-ui, sans-serif; }
    #extensions_settings { max-width: min(460px, calc(100vw - 16px)); margin: 12px 8px 24px; box-sizing: border-box; }
  </style>
</head>
<body>
  <main id="sheld">
    <div id="send_form">
      <textarea id="send_textarea" placeholder="输入消息…"></textarea>
    </div>
  </main>
  <div id="extensions_settings"></div>
</body>
</html>`,
      });
    }
    if (url.endsWith('/api/plugins/canon-memory/atlas')) {
      const body = route.request().postDataJSON() || {};
      if (body.action === 'read') {
        const text = atlasDb.get(body.card) || '';
        return route.fulfill({ json: text ? { text } : {} });
      }
      if (body.action === 'save') {
        atlasDb.set(body.card, body.text || '');
        const digest = createHash('sha256').update(JSON.stringify(body.text || '')).digest('hex');
        return route.fulfill({ json: { digest } });
      }
      return route.fulfill({ json: {} });
    }
    if (url.endsWith('/api/plugins/canon-memory/jobs')) {
      return route.fulfill({ json: { job: { phase: activeJobPhase } } });
    }
    if (url.endsWith('/api/plugins/canon-memory/search')) {
      return route.fulfill({
        json: { scope: 'm19', revision: 1, count: 0, hits: [], proof: '', assetCount: 0, assetProof: '' },
      });
    }
    return route.fulfill({ json: {} });
  });

  await page.goto('http://localhost/m19');
  await page.addStyleTag({ path: 'style.css' });
  if (theme === 'light') {
    await page.addStyleTag({ content: LIGHT_THEME_CSS });
  }
  await page.addScriptTag({
    content: `var __CANON_CHECKPOINT__="";\n${harnessBundle.outputFiles[0].text}`,
  });

  await page.evaluate(() => {
    window.__nativeDialogs = [];
    window.__restoreEvents = [];
    window.__blobMap = new Map();
    window.__charLore = [];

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

    const origCreateObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      const url = origCreateObjectURL(blob);
      window.__blobMap.set(url, blob);
      return url;
    };
    const origAnchorClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download && this.href && this.href.startsWith('blob:')) {
        window.__restoreEvents.push({
          kind: 'backup',
          filename: this.download,
          href: this.href,
        });
        return;
      }
      return origAnchorClick.call(this);
    };
  });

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
            'header', 'footer', 'main', 'nav', 'section', 'article', 'aside', 'form',
            '.ws-row', '.ws-pair', '.ws-layer', '#at-list', '#at-setup', '#at-diff-banner',
            '#at-ejs-bar', '#at-groups-wrap', '#at-groups-chips', '.at-profiles-layer',
            '.at-prof-card', '.at-prof-actions', '.at-swap-restore-dialog',
            '.wp-main', '.wp-create', '.wp-list', '.wp-card', '.wp-card-head', '.wp-card-actions', '.wp-confirm-box',
            '.ce-ck-list', '.ce-ck-card', '.ce-ck-inline-actions', '.ce-ck-confirm', '.ce-ck-baseline-bar',
            '.ch-profile-hint', '.canon-wp-row', '.canon-modal',
            'button', 'select',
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
        // Skip checking elements inside a hidden modal/layer or clipped out by scroll area
        if (el.clientWidth > 0 && el.scrollWidth - el.clientWidth > 2) {
          const cs = getComputedStyle(el);
          // Intentional text-overflow: ellipsis pills on narrow screens clip text by design
          const isEllipsisPill = cs.textOverflow === 'ellipsis' && cs.overflowX === 'hidden' && cs.whiteSpace === 'nowrap';
          if (!isEllipsisPill) {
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
            // Only test hit-target when button is inside its scrollable ancestor's visible box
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
              // Ignore buttons behind an open modal layer inside the same dialog
              const layer = root.querySelector('.ws-layer:not([hidden])');
              const behindLayer = layer && !layer.contains(el);
              if (!behindLayer && hit && hit !== el && !el.contains(hit) && !hit.contains(el)) {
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
    atlasDb,
    setActiveJobPhase: (p) => { activeJobPhase = p; },
    pageErrors,
    consoleErrors,
    assertClean,
    shot,
  };
}

async function seedHostRuntime(page, opts) {
  await page.evaluate(
    async ({
      userHandle,
      cardName,
      cardAvatar,
      mainBook,
      extraBooks,
      booksData,
      chatId,
      packText,
      bindCampaign,
      worldProfileId,
      worldBaseline,
      playerIdentity,
      seedHistory,
      llmMockKind,
    }) => {
      window.__booksStore = structuredClone(booksData);
      window.__charLore = extraBooks?.length ? [{ name: cardAvatar.replace(/\.png$/i, ''), extraBooks }] : [];
      window.__llmCalls = [];
      window.__llmSentUnits = [];
      window.__chats = {};
      window.__currentChatId = chatId;

      const makeChatMeta = () => (window.__chats[window.__currentChatId] ||= {});
      const listeners = new Map();

      const context = (window.context = {
        currentUser: { handle: userHandle },
        get chatMetadata() {
          return makeChatMeta();
        },
        set chatMetadata(v) {
          window.__chats[window.__currentChatId] = v || {};
        },
        extensionSettings: {
          canonEngine: {
            ignoreFirstMessage: true,
            uiLang: 'zh',
          },
        },
        chat: [
          { name: 'Narrator', is_user: false, mes: '清晨雾港钟声响起，北岸码头潮水缓缓退去。', extra: {} },
        ],
        characters: [
          {
            name: cardName,
            avatar: cardAvatar,
            data: { extensions: { world: mainBook } },
          },
        ],
        characterId: 0,
        mainApi: 'openai',
        getCurrentChatId: () => window.__currentChatId,
        getChatCompletionModel: () => '离线测试模型',
        getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
        saveSettingsDebounced: () => {},
        ConnectionManagerRequestService: { getSupportedProfiles: () => [] },
        eventTypes: new Proxy({}, { get: (_, k) => String(k) }),
        eventSource: {
          on(ev, fn) {
            const arr = listeners.get(ev) || [];
            arr.push(fn);
            listeners.set(ev, arr);
          },
          makeFirst(ev, fn) {
            const arr = listeners.get(ev) || [];
            arr.unshift(fn);
            listeners.set(ev, arr);
          },
          removeListener(ev, fn) {
            const arr = listeners.get(ev) || [];
            listeners.set(ev, arr.filter((x) => x !== fn));
          },
          emit(ev, ...args) {
            for (const fn of listeners.get(ev) || []) fn(...args);
          },
        },
        loadWorldInfo: async (name) => {
          const book = window.__booksStore[name];
          if (!book) return { entries: {} };
          return structuredClone(book);
        },
        saveWorldInfo: async (name, data) => {
          window.__restoreEvents.push({
            kind: 'saveWorldInfo',
            name,
            entries: structuredClone(data?.entries || {}),
          });
          window.__booksStore[name] = structuredClone(data);
        },
        generateTaskSenders: {
          sendOpenAIRequest: async (_kind, prompt) => {
            window.__llmCalls.push(prompt);
            const rows = JSON.parse(prompt[1].content);
            if (prompt[0].content.includes('独立终审')) {
              return JSON.stringify({
                reviews: rows.map(({ id }) => ({ id, issues: [] })),
              });
            }
            for (const row of rows) {
              window.__llmSentUnits.push({ id: row.id, title: row.title, body: row.body });
            }
            if (llmMockKind === 's5-delta') {
              return JSON.stringify({
                entries: rows.map(({ id, title, body }) => {
                  if (title.includes('林霜')) {
                    return {
                      id,
                      items: [{ kind: 'person', name: '林霜', text: '北港新任气象记录员，擅长测算海雾潮汐。', quote: body }],
                    };
                  }
                  if (title.includes('南湾观测站')) {
                    return {
                      id,
                      items: [{ kind: 'place', name: '南湾观测站', text: '建在南侧悬崖上，每日清晨升起风向旗。', quote: body }],
                    };
                  }
                  if (title.includes('苏澄')) {
                    return {
                      id,
                      items: [
                        { kind: 'person', name: '苏澄', text: '管理北港海事档案馆卷宗，并兼任南湾气象联络官。', quote: '后来她兼任南湾气象联络官，负责归档风向日志。' },
                      ],
                    };
                  }
                  return {
                    id,
                    items: [{ kind: 'person', name: title.slice(0, 12), text: body, quote: body }],
                  };
                }),
              });
            }
            return JSON.stringify({
              entries: rows.map(({ id, title, body }) => ({
                id,
                items: [{ kind: 'person', name: title, text: body, quote: body }],
              })),
            });
          },
        },
      });
      window.SillyTavern = { getContext: () => context };

      const host = (window.host = new M19Harness.StHost({}));
      host.save = async () => {
        const c = host.getCampaign();
        if (c) c.saveToken = 'sv-m19-' + Date.now();
      };
      host.lore.entries = async () => [];
      host.lore.appliesOverrides = () => true;
      const engine = (window.engine = new M19Harness.CanonEngine(host));

      if (bindCampaign && packText) {
        await engine.bind(packText, {
          mode: 'new',
          startTick: 1 * 1440 + 9 * 60,
          originDate: { y: 2026, m: 12, d: 1 },
          ...(worldProfileId ? { worldProfileId } : {}),
          ...(worldBaseline ? { worldBaseline } : {}),
        });
        const c = engine.campaign();
        if (c) {
          c.branchId = 'b-m19';
          c.sessionId = 's-m19';
          c.integration = { since: '1.99.0' };
          if (playerIdentity) c.playerIdentity = structuredClone(playerIdentity);
          if (seedHistory?.length) (c.manualRecords ??= []).push(...structuredClone(seedHistory));
        }
      }

      const settings = () => M19Harness.accountSettings(context.extensionSettings);
      settings().uiLang = 'zh';
      M19Harness.setLang('zh');
      host.settings = settings;
      window.settings = settings;
      M19Harness.mountUi(engine, host, settings, () => null);
    },
    opts,
  );
}

const browser = await chromium.launch({ headless: true });

try {
  // ===========================================================================
  // S1 — Single-World Zero-Noise & Legacy Parity
  // ===========================================================================
  {
    const s1Books = {
      单世界书: {
        entries: {
          1: { uid: 1, comment: '北岸灯塔', content: '北岸灯塔建于礁石之上，每晚准时点亮航标。', key: ['灯塔'], disable: false },
          2: { uid: 2, comment: '雾港守卫', content: '雾港守卫队负责夜间巡逻旧港闸门与仓库。', key: ['守卫'], disable: false },
          3: { uid: 3, comment: '银铃传说', content: '渔民相传银铃能听见远海风暴来临前的潮声。', key: ['银铃'], disable: false },
          4: { uid: 4, comment: '商队契约', content: '入港商队须在三日内向港务局呈报货单。', key: ['契约'], disable: false },
          5: { uid: 5, comment: '旧钟楼', content: '旧钟楼坐落在广场东侧，整点鸣响铜钟。', key: ['钟楼'], disable: false },
        },
      },
    };
    const s1Matrix = [
      { key: '1440-dark', width: 1440, height: 900, theme: 'dark', captureAtlas: true, captureCheckup: false },
      { key: '390-dark', width: 390, height: 844, theme: 'dark', captureAtlas: false, captureCheckup: false },
      { key: '320-light', width: 320, height: 568, theme: 'light', captureAtlas: false, captureCheckup: true },
    ];
    for (const vp of s1Matrix) {
      const { page, assertClean, shot } = await makePage(browser, vp);
      await seedHostRuntime(page, {
        userHandle: 'qa-m19-s1',
        cardName: '单世界雾港',
        cardAvatar: 'SingleWorldHarbor.png',
        mainBook: '单世界书',
        booksData: s1Books,
        chatId: 's1-chat',
        packText: demoPackText,
        bindCampaign: true,
        playerIdentity: { playerId: 'player', sourceId: 'mira', packHash: '' },
      });

      // 1) #canon-engine-status exact 1 visible non-pill button (`canon-engine-top-button`)
      const statusAudit = await page.evaluate(() => {
        const bar = document.getElementById('canon-engine-status');
        if (!bar) return { count: 0, ids: [], pillCount: 0 };
        const btns = [...bar.querySelectorAll('button')].filter((b) => {
          const cs = getComputedStyle(b);
          const r = b.getBoundingClientRect();
          return !b.hidden && cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
        });
        return {
          count: btns.length,
          ids: btns.map((b) => b.id),
          classes: btns.map((b) => b.className),
        };
      });
      assert.equal(statusAudit.count, 1, `S1 (${vp.key}): #canon-engine-status must have exact 1 visible button`);
      assert.equal(statusAudit.ids[0], 'canon-engine-top-button', `S1 (${vp.key}): visible button must be canon-engine-top-button`);
      assert.doesNotMatch(statusAudit.classes[0], /pill/i, `S1 (${vp.key}): launcher must be non-pill`);

      // 2) #ce-hub: 0 .ch-profile-hint
      await page.locator('#canon-engine-top-button').click();
      await page.locator('#ce-hub').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#ce-hub .ch-profile-hint').count(), 0, `S1 (${vp.key}): #ce-hub must have 0 .ch-profile-hint`);
      await assertClean('#ce-hub', `s1-hub-${vp.key}`);

      // 3) #ce-atlas: run button bottom <= 900 on 1440x900; #at-diff-banner / #at-ejs-bar / #at-groups-wrap all [hidden]
      await page.locator('#ce-hub [data-act="atlas"]').click();
      const atlas = page.locator('#ce-atlas');
      await atlas.locator('footer').getByText(/扫描完成/).waitFor();
      const atlasCheck = await atlas.evaluate((d) => ({
        diffHidden: d.querySelector('#at-diff-banner')?.hidden === true,
        ejsHidden: d.querySelector('#at-ejs-bar')?.hidden === true,
        groupsHidden: d.querySelector('#at-groups-wrap')?.hidden === true,
        multiProfile: d.querySelector('#at-profile-btn')?.getAttribute('data-multi-profile'),
        runBottom: d.querySelector('[data-do="run"]')?.getBoundingClientRect().bottom ?? 9999,
      }));
      assert.equal(atlasCheck.diffHidden, true, `S1 (${vp.key}): #at-diff-banner must be hidden`);
      assert.equal(atlasCheck.ejsHidden, true, `S1 (${vp.key}): #at-ejs-bar must be hidden`);
      assert.equal(atlasCheck.groupsHidden, true, `S1 (${vp.key}): #at-groups-wrap must be hidden`);
      assert.equal(atlasCheck.multiProfile, '0', `S1 (${vp.key}): #at-profile-btn data-multi-profile must be 0`);
      if (vp.width === 1440) {
        assert.ok(atlasCheck.runBottom <= 900, `S1 (1440x900): [data-do="run"] bottom ${atlasCheck.runBottom} > 900`);
      }
      await shot(`s1-atlas-${vp.key}`, '#ce-atlas', `S1 单世界零噪点解析中心 (${vp.key})`, vp.captureAtlas);
      await atlas.locator('[data-do="close"]').click();

      // 4) #ce-checkup: exact 6 .ce-ck-card + 全部 6 项体检已通过 + 0 .ce-ck-profile-pill
      await page.locator('#canon-engine-top-button').click();
      await page.locator('#ce-hub [data-act="checkup"]').click();
      const checkup = page.locator('#ce-checkup');
      await checkup.locator('.ce-ck-card').first().waitFor({ state: 'visible' });
      assert.equal(await checkup.locator('.ce-ck-card').count(), 6, `S1 (${vp.key}): #ce-checkup must have exact 6 cards`);
      assert.equal(await checkup.locator('.ce-ck-profile-pill').count(), 0, `S1 (${vp.key}): 0 .ce-ck-profile-pill on single-world`);
      assert.match(await checkup.innerText(), /全部 6 项体检已通过/, `S1 (${vp.key}): must show 全部 6 项体检已通过`);
      await shot(`s1-checkup-${vp.key}`, '#ce-checkup', `S1 单世界体检 6 项全绿 (${vp.key})`, vp.captureCheckup);
      await checkup.locator('[data-ck="close"]').click();
      await page.close();
    }
    console.log('[PASS] S1 — Single-World Zero-Noise & Legacy Parity (1440-dark, 390-dark, 320-light)');
  }

  // ===========================================================================
  // S2 — World Profile Lifecycle, Key Isolation & Chat Auto-Binding
  // ===========================================================================
  {
    const s2Books = {
      多世界总书: {
        entries: {
          1: { uid: 1, comment: '序章港口', content: '远洋舰队停泊在晨雾弥漫的北港外锚地。', key: ['港口'], disable: false },
          2: { uid: 2, comment: '商会规约', content: '商会规定外港贸易需提前登记航行许可。', key: ['商会'], disable: false },
        },
      },
    };
    const s2Matrix = [
      { key: '1440-dark', width: 1440, height: 900, theme: 'dark', fullLifecycle: true },
      { key: '1440-light', width: 1440, height: 900, theme: 'light', fullLifecycle: false },
      { key: '390-dark', width: 390, height: 844, theme: 'dark', fullLifecycle: false },
      { key: '320-dark', width: 320, height: 568, theme: 'dark', fullLifecycle: false },
    ];
    for (const vp of s2Matrix) {
      const { page, assertClean, shot } = await makePage(browser, vp);
      await seedHostRuntime(page, {
        userHandle: `qa-m19-s2-${vp.key}`,
        cardName: '多世界测试卡',
        cardAvatar: 'MultiWorldCard.png',
        mainBook: '多世界总书',
        booksData: s2Books,
        chatId: 's2-chat-a',
        packText: demoPackText,
        bindCampaign: false,
      });

      // Open standalone #ce-world-profiles from #canon-engine-settings
      await page.locator('#canon-engine-settings [data-jump="profiles"]').click();
      const wpDlg = page.locator('#ce-world-profiles');
      await wpDlg.waitFor({ state: 'visible' });

      // 1) Inline validation on empty name (0 native dialogs)
      await wpDlg.locator('#wp-create-form button[type="submit"]').click();
      await wpDlg.locator('#wp-create-name.ce-field-invalid').waitFor({ state: 'visible' });
      assert.match(await wpDlg.locator('.wp-err').first().innerText(), /不能为空/);

      // 2) Create '异界MOD'
      await wpDlg.locator('#wp-create-name').fill('异界MOD');
      await wpDlg.locator('#wp-create-note').fill('独立分支世界书与变量桥接');
      await wpDlg.locator('#wp-create-form button[type="submit"]').click();
      await wpDlg.locator('.wp-card', { hasText: '异界MOD' }).waitFor({ state: 'visible' });

      // 3) Inline validation on duplicate name
      await wpDlg.locator('#wp-create-name').fill('异界MOD');
      await wpDlg.locator('#wp-create-form button[type="submit"]').click();
      await wpDlg.locator('#wp-create-name.ce-field-invalid').waitFor({ state: 'visible' });
      assert.match(await wpDlg.locator('.wp-err').first().innerText(), /已存在同名/);
      await wpDlg.locator('#wp-create-name').fill('');

      // Verify effectiveCardKey derivation & mappingKey isolation
      const keyProof = await page.evaluate(() => {
        const base = M19Harness.baseCardKey();
        const reg = M19Harness.getCardProfileRegistry(base);
        const mod = reg.profiles.find((p) => p.name === '异界MOD');
        return {
          base,
          modId: mod?.id || '',
          defaultCardKey: M19Harness.cardKey('default'),
          modCardKey: M19Harness.cardKey(mod?.id),
          expectedModKey: M19Harness.sha256(`${base}/profile/${mod?.id}`),
          defaultMapKey: M19Harness.mappingKey(window.context, 'default'),
          modMapKey: M19Harness.mappingKey(window.context, mod?.id),
        };
      });
      assert.ok(keyProof.modId.startsWith('wp_'), 'created profile id should start with wp_');
      assert.equal(keyProof.defaultCardKey, keyProof.base, 'default profile must stay baseCardKey');
      assert.equal(keyProof.modCardKey, keyProof.expectedModKey, 'custom profile must equal sha256(baseCardKey + "/profile/" + id)');
      assert.notEqual(keyProof.modCardKey, keyProof.base, 'custom effectiveCardKey must isolate from baseCardKey');
      assert.equal(keyProof.defaultMapKey, keyProof.base, 'default mappingKey must stay baseCardKey');
      assert.equal(keyProof.modMapKey, keyProof.expectedModKey, 'custom mappingKey must match effectiveCardKey');

      // 4) Switch to '异界MOD' (unbound -> immediate lastSelectedId) & rename inline -> '异界MOD·终章'
      await wpDlg.locator(`.wp-card[data-profile-id="${keyProof.modId}"] [data-wp="switch"]`).click();
      await wpDlg.locator(`.wp-card[data-profile-id="${keyProof.modId}"] .wp-badge.is-active`).waitFor({ state: 'visible' });

      await wpDlg.locator(`.wp-card[data-profile-id="${keyProof.modId}"] [data-wp="rename-start"]`).click();
      await wpDlg.locator('#wp-rename-name').fill('异界MOD·终章');
      await wpDlg.locator('[data-wp="rename-save"]').click();
      await wpDlg.locator(`.wp-card[data-profile-id="${keyProof.modId}"] strong`, { hasText: '异界MOD·终章' }).waitFor({ state: 'visible' });

      // Key invariance after rename
      const keyAfterRename = await page.evaluate((pid) => M19Harness.cardKey(pid), keyProof.modId);
      assert.equal(keyAfterRename, keyProof.expectedModKey, 'rename must NOT change effectiveCardKey');

      // Verify 'default' delete is permanently disabled
      assert.equal(
        await wpDlg.locator('.wp-card[data-profile-id="default"] [data-wp="delete-start"]').isDisabled(),
        true,
        'default profile delete button must be disabled',
      );

      if (vp.key === '1440-dark' || vp.key === '1440-light') {
        await shot(`s2-profiles-${vp.key}`, '#ce-world-profiles', `S2 独立世界观档案管理 (${vp.key})`);
      }

      // Bind Chat A to custom profile & verify bound-chat delete guard
      await page.evaluate(
        async ({ pText, pid }) => {
          await window.engine.bind(pText, {
            mode: 'new',
            startTick: 1 * 1440 + 9 * 60,
            originDate: { y: 2026, m: 12, d: 1 },
            worldProfileId: pid,
          });
          M19Harness.refreshUi();
        },
        { pText: demoPackText, pid: keyProof.modId },
      );
      // Close and reopen #ce-world-profiles to inspect bound-chat state
      await wpDlg.locator('footer [data-wp="close"]').click();
      await page.locator('#canon-engine-settings [data-jump="profiles"]').click();
      await wpDlg.waitFor({ state: 'visible' });
      assert.equal(
        await wpDlg.locator(`.wp-card[data-profile-id="${keyProof.modId}"] [data-wp="delete-start"]`).isDisabled(),
        true,
        'bound chat profile delete button must be disabled',
      );
      assert.match(await wpDlg.locator(`.wp-card[data-profile-id="${keyProof.modId}"]`).innerText(), /本局已绑定/);

      if (vp.key === '390-dark') {
        await shot('s2-profiles-390-dark', '#ce-world-profiles', 'S2 档案管理手机视图 (390x844 dark)');
      }

      await wpDlg.locator('footer [data-wp="close"]').click();

      // 5) Pill sync across Settings, Hub, Atlas, Checkup
      assert.match(await page.locator('#canon-engine-settings .canon-wp-row.is-multi').innerText(), /异界MOD·终章/);

      await page.locator('#canon-engine-top-button').click();
      await page.locator('#ce-hub').waitFor({ state: 'visible' });
      assert.match(await page.locator('#ce-hub .ch-profile-hint').innerText(), /异界MOD·终章/);
      if (vp.fullLifecycle) {
        await shot('s2-hub-settings-1440-dark', '#ce-hub', 'S2 主菜单多档案提示条同步 (1440 dark)');
      }

      // Open Atlas from Hub -> verify #at-profile-btn & .at-profiles-layer + cache key isolation
      await page.locator('#ce-hub [data-act="atlas"]').click();
      const atlas = page.locator('#ce-atlas');
      await atlas.locator('footer').getByText(/扫描完成/).waitFor();
      assert.equal(await atlas.locator('#at-profile-btn').getAttribute('data-multi-profile'), '1');
      assert.match(await atlas.locator('#at-profile-btn').innerText(), /异界MOD·终章/);

      if (vp.fullLifecycle) {
        await atlas.locator('#at-profile-btn').click();
        await atlas.locator('.at-profiles-layer').waitFor({ state: 'visible' });
        await shot('s2-atlas-profiles-1440-dark', '#ce-atlas', 'S2 解析中心内置档案管理层 (1440 dark)');
        await atlas.locator('[data-do="back"]').click();
      }
      await atlas.locator('[data-do="close"]').click();

      // Checkup header pill sync
      await page.locator('#canon-engine-top-button').click();
      await page.locator('#ce-hub [data-act="checkup"]').click();
      const checkup = page.locator('#ce-checkup');
      await checkup.locator('.ce-ck-profile-pill').waitFor({ state: 'visible' });
      assert.match(await checkup.locator('.ce-ck-profile-pill').innerText(), /异界MOD·终章/);
      await assertClean('#ce-checkup', `s2-checkup-${vp.key}`);
      await checkup.locator('[data-ck="close"]').click();

      // 6) IndexedDB cache isolation + Chat Switch auto-switches profile + inline 2-step delete
      const isolation = await page.evaluate(
        async ({ pText, base, modKey, modId }) => {
          const owner = M19Harness.account();
          // Seed distinct cache payloads into default vs custom effectiveCardKey
          await M19Harness.localRecord(owner, `atlas-v1:${owner}:${base}`, 'write', { sentinel_default: { reviewed: true, approved: true, items: [] } });
          await M19Harness.localRecord(owner, `atlas-v1:${owner}:${modKey}`, 'write', { sentinel_mod: { reviewed: true, approved: true, items: [] } });

          // Switch to Chat B bound to legacy default (no worldProfileId)
          window.__currentChatId = 's2-chat-b';
          await window.engine.bind(pText, {
            mode: 'new',
            startTick: 2 * 1440,
            originDate: { y: 2026, m: 12, d: 1 },
          });
          M19Harness.refreshUi();
          const chatBProfile = M19Harness.activeWorldProfileId();
          const chatBKey = M19Harness.cardKey();

          // Switch back to Chat A -> auto-switches to modId
          window.__currentChatId = 's2-chat-a';
          window.engine.sourceChanged('chat_changed');
          M19Harness.refreshUi();
          const chatAProfile = M19Harness.activeWorldProfileId();
          const chatAKey = M19Harness.cardKey();

          // Switch back to Chat B (default) so modId can be safely deleted via UI
          window.__currentChatId = 's2-chat-b';
          window.engine.sourceChanged('chat_changed');
          M19Harness.refreshUi();

          const defCache = await M19Harness.localRecord(owner, `atlas-v1:${owner}:${base}`, 'read');
          const modCache = await M19Harness.localRecord(owner, `atlas-v1:${owner}:${modKey}`, 'read');
          return {
            chatBProfile,
            chatBKey,
            chatAProfile,
            chatAKey,
            modId,
            defHasOnlyDefault: !!defCache?.sentinel_default && !defCache?.sentinel_mod,
            modHasOnlyMod: !!modCache?.sentinel_mod && !modCache?.sentinel_default,
          };
        },
        { pText: demoPackText, base: keyProof.base, modKey: keyProof.modCardKey, modId: keyProof.modId },
      );
      assert.equal(isolation.chatBProfile, 'default', 'Chat B legacy bound chat must auto-resolve to default');
      assert.equal(isolation.chatBKey, keyProof.base, 'Chat B cardKey must equal baseCardKey');
      assert.equal(isolation.chatAProfile, keyProof.modId, 'Switching back to Chat A must auto-switch to custom profile');
      assert.equal(isolation.chatAKey, keyProof.modCardKey, 'Chat A cardKey must equal derived effectiveCardKey');
      assert.equal(isolation.defHasOnlyDefault, true, '0 cache cross-bleed into default');
      assert.equal(isolation.modHasOnlyMod, true, '0 cache cross-bleed into custom profile');

      // Inline 2-step delete custom profile from #ce-world-profiles (0 native dialogs!)
      await page.locator('#canon-engine-settings [data-jump="profiles"]').click();
      await wpDlg.waitFor({ state: 'visible' });
      await wpDlg.locator(`.wp-card[data-profile-id="${keyProof.modId}"] [data-wp="delete-start"]`).click();
      await wpDlg.locator(`.wp-card[data-profile-id="${keyProof.modId}"] [role="alertdialog"]`).waitFor({ state: 'visible' });
      if (vp.key === '320-dark') {
        await shot('s2-profiles-320-dark', '#ce-world-profiles', 'S2 档案管理极窄屏内联删除确认 (320x568 dark)');
      } else {
        await assertClean('#ce-world-profiles', `s2-delete-confirm-${vp.key}`);
      }
      await wpDlg.locator(`.wp-card[data-profile-id="${keyProof.modId}"] [data-wp="delete-confirm"]`).click();
      await wpDlg.locator(`.wp-card[data-profile-id="${keyProof.modId}"]`).waitFor({ state: 'detached' });
      await wpDlg.locator('footer [data-wp="close"]').click();

      // Default cache must remain intact after custom profile removal
      const defStillIntact = await page.evaluate(async (base) => {
        const owner = M19Harness.account();
        const defCache = await M19Harness.localRecord(owner, `atlas-v1:${owner}:${base}`, 'read');
        return !!defCache?.sentinel_default;
      }, keyProof.base);
      assert.equal(defStillIntact, true, 'default cache must remain intact after deleting custom profile');
      await page.close();
    }
    console.log('[PASS] S2 — World Profile Lifecycle, Key Isolation & Chat Auto-Binding (1440 dark/light, 390, 320)');
  }

  // ===========================================================================
  // S3 — Zero-eval EJS Ref Scanner + Transitive Cycles + Hash Invariance
  // ===========================================================================
  {
    const s3Books = {
      脚本主书: {
        entries: {
          1: {
            uid: 1,
            comment: '路由入口',
            content: "<% const b = getwi(null, 'B'); const d = await getwi('附书', 'D'); const e = getLore('E'); const x = getwi(null, dynVar); %>\n北港总督府位于旧港高地中央。",
            key: ['路由'],
            disable: false,
          },
          2: {
            uid: 2,
            comment: '常规港口设定',
            content: '旧城区的钟塔每逢正午鸣响三声，港务官会在塔下核对船单。',
            key: ['钟塔'],
            disable: false,
          },
          3: {
            uid: 3,
            comment: 'B',
            content: "<%- getwi(null, 'C') %>\n银环议会掌握着海图档案室的钥匙，每季度重绘航线。",
            key: ['银环'],
            disable: true,
          },
          4: {
            uid: 4,
            comment: 'C',
            content: "<%= getwi(null, 'B') %>\n海图档案室深处收藏着旧航路日志与灯塔修缮清单。",
            key: ['海图'],
            disable: true,
          },
          5: {
            uid: 5,
            comment: 'E',
            content: '深水码头只在冬季大潮期间向远洋护航舰队开放。',
            key: ['码头'],
            disable: true,
          },
          6: {
            uid: 6,
            comment: '真废弃',
            content: '这是一段彻底废弃、没有任何脚本或条目引用的历史草稿。',
            key: ['废弃'],
            disable: true,
          },
        },
      },
      附书: {
        entries: {
          10: {
            uid: 10,
            comment: 'D',
            content: '附属海图记录了北方冰原补给站与灯油储备站坐标。',
            key: ['冰原'],
            disable: true,
          },
        },
      },
    };
    for (const vp of [
      { key: '1440-dark', width: 1440, height: 900, theme: 'dark' },
      { key: '390-dark', width: 390, height: 844, theme: 'dark' },
    ]) {
      const { page, shot } = await makePage(browser, vp);
      await seedHostRuntime(page, {
        userHandle: `qa-m19-s3-${vp.key}`,
        cardName: '脚本路由测试卡',
        cardAvatar: 'EjsCard.png',
        mainBook: '脚本主书',
        extraBooks: ['附书'],
        booksData: s3Books,
        chatId: 's3-chat',
        bindCampaign: false,
      });

      await page.locator('#canon-engine-top-button').click();
      await page.locator('#ce-hub [data-act="atlas"]').click();
      const atlas = page.locator('#ce-atlas');
      await atlas.locator('footer').getByText(/扫描完成/).waitFor();

      // Default OFF: detects 4 refs + hasDynamicRefs without altering normal scan
      const offState = await page.evaluate(async () => {
        const set = await M19Harness.booksForCard();
        const scanOff = await M19Harness.scanBooks(set, new AbortController().signal);
        return {
          includeChecked: !!document.querySelector('#at-include-ejs')?.checked,
          ejsBarHidden: document.querySelector('#at-ejs-bar')?.hidden === true,
          ejsBarText: document.querySelector('#at-ejs-bar')?.textContent || '',
          offCount: scanOff.units.length,
          offTitles: scanOff.units.map((u) => u.refs[0]?.title),
          offNormalHashes: scanOff.units.map((u) => [u.refs[0]?.title, u.hash]),
          ejsRefCount: scanOff.ejsRefs?.count ?? 0,
          hasDynamicRefs: !!scanOff.ejsRefs?.hasDynamicRefs,
          llmCalls: window.__llmCalls.length,
        };
      });
      assert.equal(offState.includeChecked, false, 'S3: #at-include-ejs must default OFF');
      assert.equal(offState.ejsBarHidden, false, 'S3: #at-ejs-bar must be visible when refs detected');
      assert.equal(offState.ejsRefCount, 4, 'S3: must detect exact 4 disabled refs (B, C, D, E) across cycles & extra book');
      assert.equal(offState.hasDynamicRefs, true, 'S3: must flag hasDynamicRefs for getwi(null, dynVar)');
      assert.match(offState.ejsBarText, /发现\s*4\s*条脚本引用的停用条目/);
      assert.match(offState.ejsBarText, /动态表达式引用/);
      assert.equal(offState.offTitles.includes('真废弃'), false, 'S3: 真废弃 must be excluded');
      assert.equal(offState.offTitles.includes('B'), false, 'S3: disabled B excluded when OFF');
      assert.equal(offState.llmCalls, 0, 'S3: 0 LLM calls');

      // Click 「仅选脚本引用条目」 -> toggles #at-include-ejs ON, rescans, filters to ejs_ref (B/C/D/E only)
      await atlas.locator('#at-ejs-bar [data-do="selectEjsOnly"]').click();
      await atlas.locator('#at-list .at-badge-ejs').first().waitFor({ state: 'visible' });

      const onState = await page.evaluate(async (expectedNormal) => {
        const set = await M19Harness.booksForCard();
        const scanOn = await M19Harness.scanBooks(set, new AbortController().signal, new Set(), undefined, {
          includeEjsReferenced: true,
        });
        const listBtns = [...document.querySelectorAll('#at-list button[data-unit]')];
        const listTitles = listBtns.map((b) => b.textContent || '');
        const badgeCount = document.querySelectorAll('#at-list .at-badge-ejs').length;
        const hashMap = new Map(scanOn.units.map((u) => [u.refs[0]?.title, u.hash]));
        const normalHashesExact = expectedNormal.every(([title, h]) => hashMap.get(title) === h);
        return {
          includeChecked: !!document.querySelector('#at-include-ejs')?.checked,
          filterVal: document.querySelector('#at-filter')?.value,
          listCount: listBtns.length,
          badgeCount,
          listTitles,
          allOnTitles: scanOn.units.map((u) => u.refs[0]?.title),
          normalHashesExact,
          llmCalls: window.__llmCalls.length,
        };
      }, offState.offNormalHashes);

      assert.equal(onState.includeChecked, true, 'S3: #at-include-ejs must now be ON');
      assert.equal(onState.filterVal, 'ejs_ref', 'S3: filter switched to ejs_ref');
      assert.equal(onState.listCount, 4, 'S3: ejs_ref list must contain exact 4 entries (B/C/D/E)');
      assert.equal(onState.badgeCount, 4, 'S3: all 4 entries must display .at-badge-ejs');
      assert.equal(onState.allOnTitles.includes('真废弃'), false, 'S3: unrelated disabled 真废弃 MUST still be excluded');
      for (const reqTitle of ['B', 'C', 'D', 'E']) {
        assert.ok(onState.allOnTitles.includes(reqTitle), `S3: expected admitted ref "${reqTitle}"`);
      }
      assert.equal(onState.normalHashesExact, true, 'S3: normal unit hashes must be bit-for-bit identical');
      assert.equal(onState.llmCalls, 0, 'S3: still 0 LLM calls');

      // Click first EJS item to verify provenance card .at-ejs-note in editor
      await atlas.locator('#at-list button[data-unit]').first().click();
      if (vp.width < 900) {
        await atlas.locator('nav [data-pane="0"]').click();
        await shot('s3-ejs-390-dark', '#ce-atlas', 'S3 EJS脚本引用检测条手机视图 (390x844 dark)');
        await atlas.locator('nav [data-pane="2"]').click();
      }
      await atlas.locator('.at-ejs-note').waitFor({ state: 'visible' });
      assert.match(await atlas.locator('.at-ejs-note').innerText(), /由脚本引用/);
      if (vp.width >= 900) {
        await shot('s3-ejs-1440-dark', '#ce-atlas', 'S3 EJS脚本引用检测与溯源标记 (1440x900 dark)');
      }
      await page.close();
    }
    console.log('[PASS] S3 — Zero-eval EJS Ref Scanner + Transitive Cycles + Hash Invariance (1440, 390)');
  }

  // ===========================================================================
  // S4 — Universal Title Grouping (ZH/JA/EN)
  // ===========================================================================
  {
    const s4Books = {
      多语言世界书: {
        entries: {
          1: { uid: 1, comment: '【现代篇】港务局', content: '现代篇的港务局大楼位于新港区南端。', key: ['港务局'], disable: false },
          2: { uid: 2, comment: '【现代篇】夜班电车', content: '现代篇的夜班电车每晚十一点穿过海湾大桥。', key: ['电车'], disable: false },
          3: { uid: 3, comment: 'Locations / North Pier', content: 'North Pier berths northern coastal cargo ferries.', key: ['North Pier'], disable: false },
          4: { uid: 4, comment: 'Locations / Signal Tower', content: 'Signal Tower relays weather flags across the bay.', key: ['Signal Tower'], disable: false },
          5: { uid: 5, comment: '海潮节庆典 (DLC)', content: '海潮节期间渔港会点亮整排风灯并举办帆船赛。', key: ['海潮节'], disable: false },
          6: { uid: 6, comment: '冰原探险队 (DLC)', content: '冰原探险队每年初冬向北方海峡补给站出发。', key: ['探险队'], disable: false },
          7: { uid: 7, comment: '星港货栈', content: '星港货栈负责存放远航商队的干粮与淡水桶。', key: ['货栈'], disable: false },
          8: { uid: 8, comment: '星港维修坞', content: '星港维修坞拥有三座石砌干船坞与吊机。', key: ['维修坞'], disable: false },
          9: { uid: 9, comment: '星港气象站', content: '星港气象站每日清晨发布风向与海雾预报。', key: ['气象站'], disable: false },
          10: { uid: 10, comment: '「学園編」図書室', content: '学園編の旧図書室には海図と航海記が並んでいる。', key: ['図書室'], disable: false },
          11: { uid: 11, comment: '「学園編」旧校舎', content: '学園編の旧校舎の時計台からは港が一望できる。', key: ['旧校舎'], disable: false },
          12: { uid: 12, comment: '古老航海日志', content: '一本泛黄的皮革航海日志，记录着百年前的暗礁坐标。', key: ['航海日志'], disable: false },
          13: { uid: 13, comment: '雾季补给条例', content: '雾季期间所有出港船只须携带双份备用灯油。', key: ['补给条例'], disable: false },
        },
      },
    };
    for (const vp of [
      { key: '1440-dark', width: 1440, height: 900, theme: 'dark' },
      { key: '390-dark', width: 390, height: 844, theme: 'dark' },
      { key: '320-light', width: 320, height: 568, theme: 'light' },
    ]) {
      const { page, shot } = await makePage(browser, vp);
      await seedHostRuntime(page, {
        userHandle: `qa-m19-s4-${vp.key}`,
        cardName: '通用标题分组卡',
        cardAvatar: 'GroupsCard.png',
        mainBook: '多语言世界书',
        booksData: s4Books,
        chatId: 's4-chat',
        bindCampaign: false,
      });

      await page.locator('#canon-engine-top-button').click();
      await page.locator('#ce-hub [data-act="atlas"]').click();
      const atlas = page.locator('#ce-atlas');
      await atlas.locator('footer').getByText(/扫描完成/).waitFor();

      const groupsWrap = atlas.locator('#at-groups-wrap');
      assert.equal(await groupsWrap.evaluate((el) => el.hidden), false, `S4 (${vp.key}): #at-groups-wrap must be visible`);
      await groupsWrap.locator('> summary').click();

      const chipsInfo = await atlas.evaluate(() => {
        const chips = [...document.querySelectorAll('#at-groups-chips .at-group-chip')];
        const hashes = [...document.querySelectorAll('#at-list button[data-unit]')].map((b) => b.dataset.unit);
        return {
          chipTexts: chips.map((c) => c.textContent?.trim() || ''),
          costBefore: document.querySelector('#at-cost')?.textContent || '',
          unitCountBefore: hashes.length,
          hashesBefore: hashes,
        };
      });
      for (const expectedLabel of ['星港', '现代篇', 'Locations', 'DLC', '学園編', '其他条目']) {
        assert.ok(
          chipsInfo.chipTexts.some((t) => t.includes(expectedLabel)),
          `S4 (${vp.key}): missing expected group chip "${expectedLabel}" in ${JSON.stringify(chipsInfo.chipTexts)}`,
        );
      }
      assert.equal(chipsInfo.unitCountBefore, 13, `S4 (${vp.key}): initial unit count must be 13`);

      // Toggle off '现代篇' chip -> updates #at-cost and #at-list (13 -> 11) without altering hashes
      await atlas.locator('#at-groups-chips .at-group-chip', { hasText: '现代篇' }).click();
      const afterToggle = await atlas.evaluate((_el, beforeHashes) => {
        const modernChip = [...document.querySelectorAll('#at-groups-chips .at-group-chip')].find((c) =>
          (c.textContent || '').includes('现代篇'),
        );
        const hashes = [...document.querySelectorAll('#at-list button[data-unit]')].map((b) => b.dataset.unit);
        const beforeSet = new Set(beforeHashes);
        return {
          pressed: modernChip?.getAttribute('aria-pressed'),
          costAfter: document.querySelector('#at-cost')?.textContent || '',
          unitCountAfter: hashes.length,
          allHashesUnchanged: hashes.every((h) => beforeSet.has(h)),
        };
      }, chipsInfo.hashesBefore);

      assert.equal(afterToggle.pressed, 'false', `S4 (${vp.key}): toggled chip aria-pressed must be false`);
      assert.equal(afterToggle.unitCountAfter, 11, `S4 (${vp.key}): unit count must drop 13 -> 11`);
      assert.equal(afterToggle.allHashesUnchanged, true, `S4 (${vp.key}): toggling group chips must NEVER alter hashes`);

      await shot(`s4-groups-${vp.key}`, '#ce-atlas', `S4 通用标题分组芯片 (${vp.key})`);

      // Toggle groupsNone -> 0, then toggle Locations -> exact 2, then groupsAll -> 13
      await atlas.locator('[data-do="groupsNone"]').click();
      assert.equal(await atlas.locator('#at-list button[data-unit]').count(), 0, `S4 (${vp.key}): groupsNone -> 0 units`);
      await atlas.locator('#at-groups-chips .at-group-chip', { hasText: 'Locations' }).click();
      assert.equal(await atlas.locator('#at-list button[data-unit]').count(), 2, `S4 (${vp.key}): Locations chip -> exact 2 units`);
      await atlas.locator('[data-do="groupsAll"]').click();
      assert.equal(await atlas.locator('#at-list button[data-unit]').count(), 13, `S4 (${vp.key}): groupsAll -> back to 13 units`);
      await page.close();
    }
    console.log('[PASS] S4 — Universal Title Grouping ZH/JA/EN (1440-dark, 390-dark, 320-light)');
  }

  // ===========================================================================
  // S5 — Baseline Diff + 1-Click Incremental Sync + Ghost Eviction
  // ===========================================================================
  {
    const baseEntriesS5 = {
      1: { uid: 1, comment: '人物 · 艾琳', content: '艾琳是北港灯塔的守望者，常在雾夜巡视码头。', key: ['艾琳'], disable: false },
      2: {
        uid: 2,
        comment: '人物 · 苏澄',
        content: '苏澄负责管理北港海事档案馆的全部卷宗。她每天清晨都会核对入港商船的舱单记录。',
        key: ['苏澄'],
        disable: false,
      },
      3: { uid: 3, comment: '地点 · 北港灯塔', content: '北港灯塔矗立在北岸礁石上，引导远洋船只入港。', key: ['北港灯塔'], disable: false },
      4: { uid: 4, comment: '地点 · 盐仓码头', content: '盐仓码头是北港最繁忙的渔获与盐运泊位。', key: ['盐仓码头'], disable: false },
      5: { uid: 5, comment: '组织 · 海事商会', content: '海事商会协调港内各商船队的护航与补给事务。', key: ['海事商会'], disable: false },
      6: { uid: 6, comment: '人物 · 老船长', content: '老船长熟悉北岸每一处暗礁与潮汐时刻。', key: ['老船长'], disable: false },
      7: { uid: 7, comment: '人物 · 见习生', content: '见习生阿川在档案馆协助抄录航行日志。', key: ['见习生'], disable: false },
      8: { uid: 8, comment: '地点 · 钟楼广场', content: '钟楼广场每逢集市日汇聚南北商旅。', key: ['钟楼广场'], disable: false },
      9: { uid: 9, comment: '人物 · 医官', content: '港务医官在西街诊所为归航船员诊治风寒。', key: ['医官'], disable: false },
      10: { uid: 10, comment: '据点 · 旧船坞', content: '旧船坞位于北岸东角，过去用于修理远洋木船。', key: ['旧船坞'], disable: false },
    };

    const s5Matrix = [
      { key: '1440-dark', width: 1440, height: 900, theme: 'dark', runFullSync: true },
      { key: '1440-light', width: 1440, height: 900, theme: 'light', runFullSync: false },
      { key: '390-dark', width: 390, height: 844, theme: 'dark', runFullSync: false },
    ];
    for (const vp of s5Matrix) {
      const { page, atlasDb, shot } = await makePage(browser, vp);
      await seedHostRuntime(page, {
        userHandle: `qa-m19-s5-${vp.key}`,
        cardName: '增量同步测试卡',
        cardAvatar: 'IncrementalCard.png',
        mainBook: '北港卷宗',
        booksData: { 北港卷宗: { entries: baseEntriesS5 } },
        chatId: 's5-chat',
        bindCampaign: false,
        llmMockKind: 's5-delta',
      });

      // Seed initial 10-entry scan, local cache, PG pack, bound campaign (with history + playerIdentity + worldBaseline)
      // then mutate +2 / ~1 / -1 (<45%)
      const prep = await page.evaluate(async () => {
        const set = await M19Harness.booksForCard();
        const scan1 = await M19Harness.scanBooks(set, new AbortController().signal);
        const cache = {};
        for (const u of scan1.units) {
          const title = u.refs[0]?.title || '';
          const name = title.replace(/^[^·]+·\s*/, '') || title;
          const kind = title.startsWith('地点') || title.startsWith('据点') ? 'place' : title.startsWith('组织') ? 'org' : 'person';
          if (title.includes('苏澄')) {
            // Seed 2 quotes >= 12 chars so editing uid 2 triggers possibleRevisions()!
            cache[u.hash] = {
              reviewed: true,
              approved: true,
              issues: [],
              items: [
                { id: 'i_sc_1', kind: 'person', name: '苏澄', text: '管理北港海事档案馆卷宗。', quote: '苏澄负责管理北港海事档案馆的全部卷宗。' },
                { id: 'i_sc_2', kind: 'person', name: '苏澄', text: '每天清晨核对入港商船舱单。', quote: '她每天清晨都会核对入港商船的舱单记录。' },
              ],
            };
          } else {
            cache[u.hash] = {
              reviewed: true,
              approved: true,
              issues: [],
              items: [{ id: 'i_' + u.hash.slice(0, 8), kind, name, text: u.body, quote: u.body }],
            };
          }
        }
        const owner = M19Harness.account();
        const ck = M19Harness.cardKey();
        await M19Harness.localRecord(owner, `atlas-v1:${owner}:${ck}`, 'write', cache);
        const draft1 = M19Harness.atlasDraft(set.title, scan1.units, cache, []);
        const pack1Text = M19Harness.encodeWorld(draft1);
        const baseline1 = M19Harness.buildWorldbookBaseline({
          profileId: 'default',
          books: ['北港卷宗'],
          includeDisabled: false,
          extractInitVar: false,
          entries: scan1.rawEntries || [],
          unitHashes: scan1.units.map((u) => u.hash),
          capturedAt: 1700000001000,
        });
        await M19Harness.updateCardPeriodState(owner, ck, { worldBaseline: baseline1 });

        // Save pack1 to mock PG
        await fetch('/api/plugins/canon-memory/atlas', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'save', card: ck, text: pack1Text }),
        });

        // Bind campaign with history (manualRecords) + playerIdentity + baseline1
        await window.engine.bind(pack1Text, {
          mode: 'new',
          startTick: 1 * 1440 + 9 * 60,
          originDate: { y: 2026, m: 12, d: 1 },
          worldBaseline: baseline1,
        });
        const camp = window.engine.campaign();
        const aiLinEnt = window.engine.pack()?.pack?.entities?.find((e) => e.name === '艾琳');
        camp.playerIdentity = { playerId: 'player', sourceId: aiLinEnt?.id || 'player', packHash: camp.packHash };
        (camp.manualRecords ??= []).push({
          afterMessageId: null,
          at: 1700000002000,
          record: {
            recordId: 'hist-s5-preserve-1',
            kind: 'fact',
            storyTime: { lo: 1 * 1440 + 9 * 60, hi: 1 * 1440 + 9 * 60, precision: 'minute' },
            sourceRefs: [],
            factsSetOrUnset: [],
            eventOccurrenceIds: [],
            visibility: { mode: 'public', knower_ids: [] },
            summary: 'S5_HISTORY_PRESERVED_MARKER',
            evidenceKind: 'direct',
          },
        });
        M19Harness.refreshUi();

        const oldUid2Hash = scan1.units.find((u) => u.refs[0]?.uid === '2')?.hash || '';
        const oldUid10Hash = scan1.units.find((u) => u.refs[0]?.uid === '10')?.hash || '';
        const aiLinId = aiLinEnt?.id || 'player';

        // Now mutate worldbook: +2 (uid 11, 12) / ~1 (uid 2 keeping both 12+ char quotes!) / -1 (uid 10 disabled)
        const entries = window.__booksStore['北港卷宗'].entries;
        entries[2].content =
          '苏澄负责管理北港海事档案馆的全部卷宗。她每天清晨都会核对入港商船的舱单记录。后来她兼任南湾气象联络官，负责归档风向日志。';
        entries[10].disable = true;
        entries[10].enabled = false;
        entries[11] = {
          uid: 11,
          comment: '人物 · 林霜',
          content: '林霜是刚调任北港的新任气象记录员，擅长测算海雾潮汐。',
          key: ['林霜'],
          disable: false,
        };
        entries[12] = {
          uid: 12,
          comment: '地点 · 南湾观测站',
          content: '南湾观测站建在南侧悬崖上，每日清晨升起风向旗。',
          key: ['南湾观测站'],
          disable: false,
        };

        // Prove modified uid 2 genuinely triggers possibleRevisions()!
        const scan2 = await M19Harness.scanBooks(set, new AbortController().signal);
        const modUid2Unit = scan2.units.find((u) => u.refs[0]?.uid === '2');
        const wouldBeHeldBack = M19Harness.possibleRevisions(scan2.units, cache).has(modUid2Unit.hash);
        return {
          ck,
          aiLinId,
          oldUid2Hash,
          oldUid10Hash,
          newUid2Hash: modUid2Unit.hash,
          wouldBeHeldBack,
        };
      });
      assert.equal(prep.wouldBeHeldBack, true, 'S5: modified uid 2 MUST trigger possibleRevisions() so we prove modifiedBypassHashes works');

      // 1) Open #ce-checkup -> 7th .ce-ck-full card shows exact +2 / ~1 / -1 counts
      await page.locator('#canon-engine-top-button').click();
      await page.locator('#ce-hub [data-act="checkup"]').click();
      const checkup = page.locator('#ce-checkup');
      await checkup.locator('.ce-ck-card.ce-ck-full').waitFor({ state: 'visible' });
      assert.equal(await checkup.locator('.ce-ck-card').count(), 7, `S5 (${vp.key}): checkup must have 7 cards`);
      const driftCardText = await checkup.locator('.ce-ck-card.ce-ck-full').innerText();
      assert.match(driftCardText, /\+2\s*\/\s*~1\s*\/\s*-1/, `S5 (${vp.key}): 7th card must show +2 / ~1 / -1`);

      if (vp.key === '1440-dark' || vp.key === '1440-light') {
        await shot(`s5-checkup-drift-${vp.key}`, '#ce-checkup', `S5 体检第7卡世界书变动检测 (${vp.key})`);
      }

      // 2) Click incrementalSync in checkup -> closes checkup, opens Atlas highlighting #at-diff-banner with 0 LLM calls
      await checkup.locator('[data-ck="incrementalSync"]').click();
      const atlas = page.locator('#ce-atlas');
      await atlas.locator('#at-diff-banner').waitFor({ state: 'visible' });
      assert.equal(await page.evaluate(() => window.__llmCalls.length), 0, `S5 (${vp.key}): opening incremental sync must fire 0 LLM calls`);
      const diffBannerText = await atlas.locator('#at-diff-banner').innerText();
      assert.match(diffBannerText, /\+2 新增\/新开启 · ~1 内容修改 · -1 停用\/移除/);
      assert.match(diffBannerText, /仅增量解析 3 段/);

      if (vp.key === '1440-dark' || vp.key === '390-dark') {
        await shot(`s5-atlas-diff-${vp.key}`, '#ce-atlas', `S5 解析中心差分横幅 (${vp.key})`);
      }

      if (vp.runFullSync) {
        // 3) Click incrementalSync -> confirm -> mock LLM called ONLY for 3 delta units (unchanged 8 hit cache; modified uid 2 bypasses heldBack!)
        await atlas.locator('#at-diff-banner [data-do="incrementalSync"]').click();
        await atlas.locator('[data-do="yes"]').click();
        await atlas.locator('footer').getByText(/增量解析终审完成/).waitFor();

        const llmAudit = await page.evaluate(() => ({
          totalCalls: window.__llmCalls.length,
          sentTitles: window.__llmSentUnits.map((u) => u.title),
        }));
        assert.ok(llmAudit.totalCalls > 0, 'S5: mock LLM must run for delta units');
        assert.equal(llmAudit.sentTitles.length, 3, `S5: ONLY 3 delta units sent to LLM, got ${JSON.stringify(llmAudit.sentTitles)}`);
        for (const expected of ['人物 · 苏澄', '人物 · 林霜', '地点 · 南湾观测站']) {
          assert.ok(llmAudit.sentTitles.includes(expected), `S5: expected delta unit "${expected}" in LLM calls`);
        }
        for (const unchanged of ['人物 · 艾琳', '地点 · 北港灯塔', '地点 · 盐仓码头', '组织 · 海事商会', '人物 · 老船长', '人物 · 见习生', '地点 · 钟楼广场', '人物 · 医官', '据点 · 旧船坞']) {
          assert.equal(llmAudit.sentTitles.includes(unchanged), false, `S5: unchanged/disabled unit "${unchanged}" must NEVER be sent to LLM`);
        }

        // Approve the 3 newly reviewed delta units
        await atlas.locator('[data-do="bulk"]').click();
        await atlas.locator('[data-do="yes"]').click();

        // Click incrementalSync again -> 0 extra LLM calls -> Ghost Eviction + PG Save + Update Wizard
        const callsBeforeFinalize = await page.evaluate(() => window.__llmCalls.length);
        await atlas.locator('nav [data-step="setup"]').click().catch(() => {});
        await atlas.locator('#at-diff-banner [data-do="incrementalSync"]').click();

        const wizard = page.locator('.canon-modal-backdrop');
        await wizard.waitFor({ state: 'visible' });
        assert.equal(
          await page.evaluate(() => window.__llmCalls.length),
          callsBeforeFinalize,
          'S5: Step B+C finalizeIncrementalSync must use 0 extra LLM calls',
        );
        assert.match(await wizard.innerText(), /实体：/);

        // Export backup & apply pack update
        await wizard.locator('.canon-exp').click();
        await wizard.locator('.canon-apply').click();
        await wizard.waitFor({ state: 'detached' });

        // Verify ghost eviction, new entities, history & playerIdentity preserved, baseline refreshed!
        const postSync = await page.evaluate(
          ({ aiLinId, oldUid2Hash, oldUid10Hash, newUid2Hash }) => {
            const camp = window.engine.campaign();
            const pack = window.engine.pack()?.pack;
            const packText = JSON.stringify(pack || {});
            const names = (pack?.entities || []).map((e) => e.name);
            const baseline = camp.worldBaseline;
            return {
              names,
              hasLinShuang: names.includes('林霜'),
              hasNanWan: names.includes('南湾观测站'),
              hasGhostOldShipyard: names.includes('旧船坞') || packText.includes('旧船坞'),
              hasUpdatedSuCheng: packText.includes('南湾气象联络官'),
              historyPreserved: (camp.manualRecords || []).some((m) => m.record?.summary === 'S5_HISTORY_PRESERVED_MARKER'),
              playerPreserved: camp.playerIdentity?.playerId === 'player' && camp.playerIdentity?.sourceId === aiLinId,
              baselineHasOldUid10: baseline?.unitHashes?.includes(oldUid10Hash),
              baselineHasOldUid2: baseline?.unitHashes?.includes(oldUid2Hash),
              baselineHasNewUid2: baseline?.unitHashes?.includes(newUid2Hash),
            };
          },
          prep,
        );
        assert.equal(postSync.hasLinShuang, true, 'S5: added entity 林霜 must be in updated pack');
        assert.equal(postSync.hasNanWan, true, 'S5: added entity 南湾观测站 must be in updated pack');
        assert.equal(postSync.hasUpdatedSuCheng, true, 'S5: modified entity 苏澄 must be updated in pack');
        assert.equal(postSync.hasGhostOldShipyard, false, 'S5: disabled ghost 旧船坞 MUST be evicted from pack');
        assert.equal(postSync.historyPreserved, true, 'S5: applyPackUpdate MUST preserve history');
        assert.equal(postSync.playerPreserved, true, 'S5: applyPackUpdate MUST preserve playerIdentity');
        assert.equal(postSync.baselineHasOldUid10, false, 'S5: ghost uid 10 hash evicted from baseline');
        assert.equal(postSync.baselineHasOldUid2, false, 'S5: stale old uid 2 hash evicted from baseline');
        assert.equal(postSync.baselineHasNewUid2, true, 'S5: refreshed baseline contains new uid 2 hash');

        // Also check PG store received evicted pack
        const pgPack = atlasDb.get(prep.ck) || '';
        assert.ok(pgPack.includes('林霜') && !pgPack.includes('旧船坞'), 'S5: PG atlas pack must contain new entities and evict ghost');

        // Re-open #ce-checkup -> 7 cards all green -> 「全部 7 项体检已通过」
        await page.locator('#canon-engine-top-button').click();
        await page.locator('#ce-hub [data-act="checkup"]').click();
        await checkup.locator('.ce-ck-all-ok').waitFor({ state: 'visible' });
        assert.equal(await checkup.locator('.ce-ck-card').count(), 7, 'S5: post-sync checkup has 7 cards');
        assert.match(await checkup.innerText(), /全部 7 项体检已通过/, 'S5: post-sync checkup must show 全部 7 项体检已通过');
        await shot('s5-checkup-all7ok-1440-dark', '#ce-checkup', 'S5 增量同步后全部 7 项体检通过 (1440 dark)');
        await checkup.locator('[data-ck="close"]').click();
      }
      await page.close();
    }
    console.log('[PASS] S5 — Baseline Diff + 1-Click Incremental Sync + Ghost Eviction (1440 dark/light, 390)');
  }

  // ===========================================================================
  // S6 — Cross-Save Swap Guard (>= 45% 防串台)
  // ===========================================================================
  {
    const makeS6Entries = () => {
      const entries = {};
      // 10 baseline-active entries (uid 1..10)
      for (let i = 1; i <= 10; i++) {
        entries[i] = {
          uid: i,
          comment: `本局世界线设定 ${i}`,
          content: `北港主线世界观条目第 ${i} 号，记录本局核心人物与地点。`,
          key: [`主线${i}`],
          disable: false,
          enabled: true,
        };
      }
      // 1 originally-disabled entry (uid 11) — MUST NEVER be resurrected!
      entries[11] = {
        uid: 11,
        comment: '原停用草稿条目',
        content: '此条目在建立基线时原本就是关闭状态，一键恢复绝不能把它误开启。',
        key: ['原停用'],
        disable: true,
        enabled: false,
      };
      // 6 foreign entries (uid 21..26) — originally disabled, turned ON by another save!
      for (let j = 21; j <= 26; j++) {
        entries[j] = {
          uid: j,
          comment: `异存档外来设定 ${j - 20}`,
          content: `另一套世界观存档开启的外来条目 ${j - 20}。`,
          key: [`外来${j - 20}`],
          disable: true,
          enabled: false,
        };
      }
      return entries;
    };

    const s6Matrix = [
      { key: '1440-dark', width: 1440, height: 900, theme: 'dark', runAtlasSwapShot: true, verifyRestore: true },
      { key: '1440-light', width: 1440, height: 900, theme: 'light', runAtlasSwapShot: false, verifyRestore: false },
      { key: '390-dark', width: 390, height: 844, theme: 'dark', runAtlasSwapShot: false, verifyRestore: false },
      { key: '320-dark', width: 320, height: 568, theme: 'dark', runAtlasSwapShot: false, verifyRestore: true },
    ];

    for (const vp of s6Matrix) {
      const { page, shot } = await makePage(browser, vp);
      await seedHostRuntime(page, {
        userHandle: `qa-m19-s6-${vp.key}`,
        cardName: '防串台保护卡',
        cardAvatar: 'SwapGuardCard.png',
        mainBook: '双线世界书',
        booksData: { 双线世界书: { entries: makeS6Entries() } },
        chatId: 's6-chat',
        bindCampaign: false,
      });

      // Capture baseline from initial state, then swap >= 50% active entries OFF (uid 1..6) + 6 foreign entries ON (uid 21..26), keeping uid 11 OFF!
      await page.evaluate(async (pText) => {
        const set = await M19Harness.booksForCard();
        const scan1 = await M19Harness.scanBooks(set, new AbortController().signal);
        const baseline = M19Harness.buildWorldbookBaseline({
          profileId: 'default',
          books: ['双线世界书'],
          includeDisabled: false,
          extractInitVar: false,
          entries: scan1.rawEntries || [],
          unitHashes: scan1.units.map((u) => u.hash),
          capturedAt: 1700000001000,
        });
        const owner = M19Harness.account();
        const ck = M19Harness.cardKey();
        await M19Harness.updateCardPeriodState(owner, ck, { worldBaseline: baseline });

        await window.engine.bind(pText, {
          mode: 'new',
          startTick: 1 * 1440 + 9 * 60,
          originDate: { y: 2026, m: 12, d: 1 },
          worldBaseline: baseline,
        });
        const camp = window.engine.campaign();
        camp.playerIdentity = { playerId: 'player', sourceId: 'mira', packHash: camp.packHash };
        M19Harness.refreshUi();

        // Simulate cross-save swap: 6/10 active OFF (60%), 6 foreign ON, uid 11 stays OFF
        const entries = window.__booksStore['双线世界书'].entries;
        for (let i = 1; i <= 6; i++) {
          entries[i].disable = true;
          entries[i].enabled = false;
        }
        for (let j = 21; j <= 26; j++) {
          entries[j].disable = false;
          entries[j].enabled = true;
        }
        entries[11].disable = true;
        entries[11].enabled = false;
      }, demoPackText);

      // 1) Verify Swap Guard 3-choice card in #ce-atlas (on 1440-dark)
      if (vp.runAtlasSwapShot) {
        await page.locator('#canon-engine-top-button').click();
        await page.locator('#ce-hub [data-act="atlas"]').click();
        const atlas = page.locator('#ce-atlas');
        await atlas.locator('#at-diff-banner.at-diff-swap').waitFor({ state: 'visible' });
        assert.equal(await atlas.locator('#at-diff-banner [data-do="swapRestore"]').isVisible(), true);
        assert.equal(await atlas.locator('#at-diff-banner [data-do="swapProfile"]').isVisible(), true);
        assert.equal(await atlas.locator('#at-diff-banner [data-do="swapContinue"]').isVisible(), true);
        await atlas.locator('#at-diff-banner [data-do="swapRestore"]').click();
        await atlas.locator('.at-swap-restore-dialog[role="alertdialog"]').waitFor({ state: 'visible' });
        await shot('s6-atlas-swap-dialog-1440-dark', '#ce-atlas', 'S6 解析中心防串台三选一与确认弹窗 (1440 dark)');
        await atlas.locator('[data-do="swapRestoreCancel"]').click();
        await atlas.locator('[data-do="close"]').click();
      }

      // 2) Verify Swap Guard 3-choice card in #ce-checkup
      await page.locator('#canon-engine-top-button').click();
      await page.locator('#ce-hub [data-act="checkup"]').click();
      const checkup = page.locator('#ce-checkup');
      await checkup.locator('.ce-ck-card.ce-ck-full.ce-ck-swap').waitFor({ state: 'visible' });
      assert.equal(await checkup.locator('[data-ck="swapRestore"]').isVisible(), true);
      assert.equal(await checkup.locator('[data-ck="swapProfile"]').isVisible(), true);
      assert.equal(await checkup.locator('[data-ck="swapContinue"]').isVisible(), true);

      // Click Choice 1 (一键恢复本局世界书开关) -> opens inline role="alertdialog" confirm (0 native dialogs!)
      await checkup.locator('[data-ck="swapRestore"]').click();
      const confirmDlg = checkup.locator('#ce-ck-confirm[role="alertdialog"]');
      await confirmDlg.waitFor({ state: 'visible' });
      const confirmText = await confirmDlg.innerText();
      assert.match(confirmText, /将重新开启\s*6\s*条/);
      assert.match(confirmText, /将关回外来\s*6\s*条/);
      assert.match(confirmText, /严格保持停用\s*1\s*条/);

      await shot(`s6-checkup-swap-dialog-${vp.key}`, '#ce-checkup', `S6 体检防串台恢复二次确认 (${vp.key})`);

      if (vp.verifyRestore) {
        // Click confirm -> verify backup JSON download triggered STRICTLY BEFORE saveWorldInfo
        await page.evaluate(() => { window.__restoreEvents = []; });
        await confirmDlg.locator('[data-ck="swapRestoreConfirm"]').click();
        await checkup.locator('.ce-ck-all-ok').waitFor({ state: 'visible' });

        const restoreProof = await page.evaluate(async () => {
          const evs = window.__restoreEvents;
          const backupEv = evs.find((e) => e.kind === 'backup');
          let backupParsed = null;
          if (backupEv) {
            const blob = window.__blobMap.get(backupEv.href);
            if (blob) backupParsed = JSON.parse(await blob.text());
          }
          const finalEntries = window.__booksStore['双线世界书'].entries;
          return {
            eventOrder: evs.map((e) => e.kind),
            backupFilename: backupEv?.filename || '',
            backupUid1WasDisabled: backupParsed?.entries?.['1']?.disable === true,
            backupUid21WasEnabled: backupParsed?.entries?.['21']?.disable === false,
            allBaselineActiveRestoredOn: Array.from({ length: 10 }, (_, idx) => finalEntries[idx + 1]).every(
              (e) => e.disable === false && e.enabled === true,
            ),
            allForeignTurnedOff: Array.from({ length: 6 }, (_, idx) => finalEntries[idx + 21]).every(
              (e) => e.disable === true && e.enabled === false,
            ),
            originallyDisabledNeverResurrected: finalEntries[11].disable === true && finalEntries[11].enabled === false,
          };
        });

        assert.deepEqual(restoreProof.eventOrder, ['backup', 'saveWorldInfo'], `S6 (${vp.key}): backup MUST fire strictly BEFORE saveWorldInfo`);
        assert.match(restoreProof.backupFilename, /\.backup-.*\.json$/, `S6 (${vp.key}): backup filename must be *.backup-*.json`);
        assert.equal(restoreProof.backupUid1WasDisabled, true, `S6 (${vp.key}): backup JSON must capture pre-mutation swapped state`);
        assert.equal(restoreProof.backupUid21WasEnabled, true, `S6 (${vp.key}): backup JSON must capture pre-mutation foreign ON state`);
        assert.equal(restoreProof.allBaselineActiveRestoredOn, true, `S6 (${vp.key}): all 10 baseline active entries restored ON`);
        assert.equal(restoreProof.allForeignTurnedOff, true, `S6 (${vp.key}): all 6 foreign entries turned OFF`);
        assert.equal(
          restoreProof.originallyDisabledNeverResurrected,
          true,
          `S6 (${vp.key}): originally-disabled uid 11 MUST NEVER be resurrected!`,
        );

        // Rescan confirmed 0 drift!
        assert.match(await checkup.innerText(), /全部 7 项体检已通过/, `S6 (${vp.key}): post-restore rescan must show 0 drift (全部 7 项体检已通过)`);
      }

      await checkup.locator('[data-ck="close"]').click();
      await page.close();
    }
    console.log('[PASS] S6 — Cross-Save Swap Guard (>=45% anti-bleed, backup-before-write, anti-resurrection)');
  }

  console.log(`\nALL 6 M19 E2E SCENARIOS PASSED · screenshots=${capturedShots.length}`);
  if (capturedShots.length) {
    console.log('CAPTURED_SHOTS:');
    for (const s of capturedShots) {
      console.log(`  ${s.file} — ${s.desc}`);
    }
  }
} finally {
  await browser.close();
}
