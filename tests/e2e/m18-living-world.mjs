// Offline Playwright multi-viewport & dark/light E2E + visual audit for WorldLoom M18 + LW8 UX Refinements:
// - Dual-Track Living World Engine (Track 1 World Pulses + Track 2 Acquaintance Personal Agendas)
// - Blind vs Spoiler Isolation & USER REFINEMENT #3 (publicSummary-only blind Track 2, 0 hidden counts, 0 search-oracle leaks)
// - LW8 UX Refinements:
//   - .cg-pulse-expiry (today 「今日内有效」, multi-day 「剩约 X 天」, omitted when expiresTick === null)
//   - Discord click-to-reveal .cg-spoiler-mask (blur veil -> click/Enter/Space reveal & re-mask, discoveredByPlayer plain-text exception, global .cg-spoil OFF->ON reset)
//   - .cg-pulse-dismiss 「忽略」 button (0 native dialogs, immediate hide in blind mode, synced unread decrement across Worldline/Hub/Overview)
//   - No duplicate topicLabel chip in .cg-pulse-tags
// - Modes (auto/manual/off) sync across Worldline, Hub, Overview & Settings (campaign vs global default independence)
// - NSFW Global Silence (disables evolve, shows NSFW banner, hides .cg-tab-dot & Overview .co-pulse-wrap, Hub quiet)
// - Explicit 「立即演化一拍」 (success & inline error banner, 0 native dialogs)
// - Watch toggle, Mark-read (scroll preservation), 「⏩ 跳到预告时刻围观」 handoff (closes Worldline BEFORE leap modal, custom title, prefill, never auto-sends)
// - Hub .ch-pulse-hint, Overview .co-pulse-wrap (after .co-quick-bar, 0px hidden when 0 unread/NSFW/off, @container <=226px),
//   #canon-engine-status button count invariant, and 320px 7-tab .cg-pages bounds in BOTH ZH and EN
// Zero network, zero ST server, zero paid LLM calls. Writes ZERO files unless `--shots <abs-dir>` (or M18_SHOTS_DIR) is passed.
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
  if (process.env.M18_SHOTS_DIR) return resolve(process.env.M18_SHOTS_DIR);
  return '';
}

const SHOTS_DIR = parseShotsDir();
if (SHOTS_DIR) mkdirSync(SHOTS_DIR, { recursive: true });

// Sanity-verify built dist/index.js includes M18 + LW8 UX markers & style.css is present
const distText = readFileSync('dist/index.js', 'utf8');
assert.ok(distText.includes('cg-pulses-wrap'), 'dist/index.js missing M18 cg-pulses-wrap (rebuild required)');
assert.ok(distText.includes('co-pulse-wrap'), 'dist/index.js missing M18 co-pulse-wrap (rebuild required)');
assert.ok(distText.includes('ch-pulse-hint'), 'dist/index.js missing M18 ch-pulse-hint (rebuild required)');
assert.ok(distText.includes('cg-pulse-expiry'), 'dist/index.js missing LW8 cg-pulse-expiry (rebuild required)');
assert.ok(distText.includes('cg-spoiler-mask'), 'dist/index.js missing LW8 cg-spoiler-mask (rebuild required)');
assert.ok(distText.includes('cg-pulse-dismiss'), 'dist/index.js missing LW8 cg-pulse-dismiss (rebuild required)');

const rawDemoPack = JSON.parse(readFileSync('examples/demo/demo.canon.json', 'utf8'));
if (!rawDemoPack.predicates.some((p) => p.id === 'members')) {
  rawDemoPack.predicates.push({ id: 'members', description: 'Organization members.', value_type: 'entity_set' });
}
const packText = JSON.stringify(rawDemoPack);

const harnessBundle = await build({
  stdin: {
    contents: `
      export {
        CanonEngine,
        DEFAULT_SETTINGS,
        DEFAULT_LIVING_WORLD_MODE,
        LIVING_WORLD_MODES,
        validatePackText,
        basisHashForAnchor,
        mindClusterKey,
        setLang,
        getLang,
        formatTick,
      } from './src/core';
      export { StHost } from './src/hosts/sillytavern/st';
      export { mountUi, openGraph, openLeapDialog, refreshUi } from './src/hosts/sillytavern/ui';
      export { accountSettings } from './src/hosts/sillytavern/settings';
    `,
    resolveDir: process.cwd(),
  },
  format: 'iife',
  globalName: 'M18Harness',
  bundle: true,
  write: false,
});

const LIGHT_THEME_CSS = `
  html.m18-light body { background: #eef1f6 !important; color: #181c26 !important; }
  html.m18-light #send_form { background: #ffffff !important; border-color: #cbd3e1 !important; }
  html.m18-light #send_textarea { background: #ffffff !important; color: #181c26 !important; border-color: #b6c0d4 !important; }
  html.m18-light :is(
    .canon-status,#canon-engine-settings,.canon-graph-panel,.canon-inspector,.ci-big,.canon-report,
    .canon-modal-backdrop,.canon-tip,#ce-hub,#ce-guide,#ce-bridge,#ce-workshop,#ce-monitor,#ce-recall,
    #ce-overview,#ce-prompts,#ce-lore-manager,#ce-checkup,#ce-studio,#ce-atlas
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

async function makePage(browser, { width, height, theme }) {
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
    if (url.endsWith('.js')) {
      return route.fulfill({ contentType: 'text/javascript', body: 'export {}' });
    }
    if (url === 'http://localhost/m18') {
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html>
<html lang="zh-CN" class="${theme === 'light' ? 'm18-light' : 'm18-dark'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <style>
    body { margin: 0; background: #141820; color: #eceef6; font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
    main#sheld { width: min(860px, calc(100vw - 24px)); margin: 14px auto 0 12px; min-height: 180px; }
    @media (max-width: 900px) { main#sheld { width: calc(100vw - 16px); margin: 8px auto 0; } }
    #send_form { padding: 8px; border: 1px solid #2b3344; border-radius: 10px; background: #1a202c; display: flex; flex-direction: column; gap: 6px; box-sizing: border-box; }
    #send_textarea { width: 100%; min-height: 54px; box-sizing: border-box; border-radius: 8px; border: 1px solid #384155; background: #12161f; color: #f4f5fa; padding: 8px; font: 14px/1.45 system-ui, sans-serif; }
    #send_but { display: none; }
    #extensions_settings { max-width: min(460px, calc(100vw - 16px)); margin: 12px 8px 24px; box-sizing: border-box; }
  </style>
</head>
<body>
  <main id="sheld">
    <div id="send_form">
      <textarea id="send_textarea" placeholder="输入消息…"></textarea>
      <button id="send_but" type="button">Send</button>
    </div>
  </main>
  <div id="extensions_settings"></div>
</body>
</html>`,
      });
    }
    return route.fulfill({ json: {} });
  });

  await page.goto('http://localhost/m18');
  await page.addStyleTag({ path: 'style.css' });
  if (theme === 'light') {
    await page.addStyleTag({ content: LIGHT_THEME_CSS });
  }
  await page.addScriptTag({ content: harnessBundle.outputFiles[0].text });
  const realHash = await page.evaluate((p) => M18Harness.validatePackText(p).loaded.hash, packText);
  const scope = createHash('sha256')
    .update(JSON.stringify(['m18-chat', 's-m18', 'b-m18', realHash]))
    .digest('hex');
  await page.addScriptTag({
    content: `var __CANON_CHECKPOINT__=${JSON.stringify(scope)};\n${harnessBundle.outputFiles[0].text}`,
  });

  await page.evaluate(() => {
    window.__nativeDialogs = [];
    window.__sendClicks = 0;
    document.getElementById('send_but')?.addEventListener('click', () => { window.__sendClicks++; });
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

  async function assertClean(rootSelector, label) {
    const vp = page.viewportSize();
    const audit = await page.evaluate((sel) => {
      const root = document.querySelector(sel);
      if (!root) return { missing: true, overflows: [], offscreen: [], nativeDialogs: window.__nativeDialogs || [] };
      const vw = window.innerWidth;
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
            '.cg-bar', '.cg-pages', '.cg-pulses-wrap', '.cg-pulses-ctrl', '.cg-pulses-mode',
            '.cg-pulses-filters', '.cg-pulses-banner', '.cg-pulses-list', '.cg-pulse-card',
            '.cg-pulse-head', '.cg-pulse-tags', '.cg-pulse-expiry', '.cg-pulse-secret',
            '.cg-spoiler-mask', '.cg-spoiler-veil', '.cg-spoiler-rehide',
            '.cg-pulse-actions', '.cg-pulse-dismiss',
            '.cg-agendas-sec', '.cg-agenda-card', '.cg-agenda-grid', '.cg-agenda-private',
            '.cg-pulses-archived', '.canon-modal', '.canon-dock-card',
            '.ch-pacing', '.ch-pulse-hint', '.ch-topic-hint',
            '.co-quick-bar', '.co-pulse-wrap', '.co-pulse-pill', '.co-scroll',
            '.canon-settings-body', '.canon-card', '.canon-field',
            'button', 'select',
          ].join(','),
        ),
      ];
      const seen = new Set();
      const overflows = [];
      const offscreen = [];
      for (const el of nodes) {
        if (seen.has(el) || !isVisible(el)) continue;
        seen.add(el);
        const closed = el.closest('details:not([open])');
        if (closed && !el.closest('summary')) continue;
        // Pre-existing .cg-source .cg-tabs is a dedicated horizontal scroller at 320px (style.css:1983);
        // .cg-pages and every M18 element/button remain strictly checked for 0 overflow.
        if (el.closest('.cg-source .cg-tabs')) continue;
        if (el.clientWidth > 0 && el.scrollWidth - el.clientWidth > 2) {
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
        if (el.tagName === 'BUTTON' || el.tagName === 'SELECT') {
          let insideHorizontalScroller = false;
          for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
            const pcs = getComputedStyle(p);
            if ((pcs.overflowX === 'auto' || pcs.overflowX === 'scroll') && p.getBoundingClientRect().right <= vw + 1) {
              insideHorizontalScroller = true;
              break;
            }
          }
          if (!insideHorizontalScroller) {
            const r = el.getBoundingClientRect();
            if (r.left < -1 || r.right > vw + 1) {
              offscreen.push({
                tag: el.tagName.toLowerCase(),
                cls: typeof el.className === 'string' ? el.className.slice(0, 40) : '',
                text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 24),
                left: Math.round(r.left),
                right: Math.round(r.right),
                vw,
              });
            }
          }
        }
      }
      const docOverflow = document.documentElement.scrollWidth - window.innerWidth;
      if (docOverflow > 2) {
        overflows.push({
          tag: 'html',
          id: '',
          cls: '',
          text: '',
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: window.innerWidth,
          diff: docOverflow,
        });
      }
      return { missing: false, overflows, offscreen, nativeDialogs: (window.__nativeDialogs || []).slice() };
    }, rootSelector);

    assert.equal(audit.missing, false, `${label}: missing root ${rootSelector}`);
    assert.deepEqual(audit.nativeDialogs, [], `${label}: native dialog triggered`);
    assert.deepEqual(
      audit.overflows,
      [],
      `${label} (${vp.width}x${vp.height}): horizontal overflow > 2px: ${JSON.stringify(audit.overflows)}`,
    );
    assert.deepEqual(
      audit.offscreen,
      [],
      `${label} (${vp.width}x${vp.height}): offscreen controls: ${JSON.stringify(audit.offscreen)}`,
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

  return { page, pageErrors, consoleErrors, assertClean, shot };
}

async function seedM18Runtime(page) {
  await page.evaluate(async (pText) => {
    window.savedSettingsCount = 0;
    window.modelCallCount = 0;
    window.__evolveMode = 'ok';

    const context = (window.context = {
      currentUser: { handle: 'qa-m18' },
      chatMetadata: {},
      extensionSettings: { canonEngine: { ignoreFirstMessage: true, uiLang: 'zh', livingWorldMode: 'auto' } },
      chat: [
        { name: 'Narrator', is_user: false, mes: '<content>清晨九点半，雾港码头潮声渐起，远处的钟楼传来微弱回响。</content>', extra: {} },
      ],
      characters: [{ name: '白帆港', avatar: 'Harbor.png', data: { extensions: { world: '白帆世界书' } } }],
      characterId: 0,
      mainApi: 'openai',
      getCurrentChatId: () => 'm18-chat',
      getChatCompletionModel: () => '离线测试模型',
      getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
      saveSettingsDebounced: () => { window.savedSettingsCount++; },
      ConnectionManagerRequestService: { getSupportedProfiles: () => [] },
    });
    window.SillyTavern = { getContext: () => context };
    window.fetch = async () => { throw new Error('Unexpected network request in offline M18 E2E'); };

    const host = (window.host = new M18Harness.StHost({}));
    host.save = async () => {
      const c = host.getCampaign();
      if (c) c.saveToken = 'sv-m18-' + Date.now();
    };
    host.lore.entries = async () => [];
    // Deterministic offline model mock for explicit 「立即演化一拍」 tests (0 paid calls)
    host.model = {
      async runTask(task) {
        window.modelCallCount++;
        if (task !== 'living_world') {
          throw new Error('Unexpected task in offline M18 E2E: ' + task);
        }
        if (window.__evolveMode === 'fail') {
          throw new Error('Simulated offline LLM failure');
        }
        return JSON.stringify({
          pulses: [
            {
              op: 'spawn',
              id: 'pulse_evolved_bell',
              stage: 'foreshadowed',
              topic_label: '钟楼试鸣通告',
              entity_ids: ['mira'],
              place_ids: ['harbor'],
              org_ids: ['union'],
              secret_truth: 'SECRET_EVOLVED_BELL_TOKEN_999',
              circle_scoped: null,
              public_open: {
                medium: '钟楼布告',
                public_basis: '钟楼值守室在广场贴出今夜试鸣检修通知',
                headline: '旧港钟楼今夜九点试鸣检修',
                summary: '值守工匠张贴布告称今晚九点将进行一次三响试鸣，提醒周边商铺不必惊慌。',
                scheduled_time: { day: 1, minute: 21 * 60 },
                anonymous: false,
                unverified: false,
              },
              expires_time: { day: 5, minute: 0 },
            },
          ],
          agendas: [],
        });
      },
      async generateDraft() {
        window.modelCallCount++;
        throw new Error('Unexpected generateDraft in offline M18 E2E');
      },
    };

    const engine = (window.engine = new M18Harness.CanonEngine(host));
    const startTick = 1 * 1440 + 9 * 60 + 30; // Day 1 09:30 -> 2026-12-03 09:30
    const schedAuctionTick = 2 * 1440 + 18 * 60; // Day 2 18:00 -> 2026-12-04 18:00

    await engine.bind(pText, {
      mode: 'new',
      startTick,
      originDate: { y: 2026, m: 12, d: 2 },
    });
    const c = engine.campaign();
    c.branchId = 'b-m18';
    c.sessionId = 's-m18';
    c.integration = { since: '1.97.0' };
    c.uiPreferences.spoilers = false;

    const pushManual = (record) => {
      (c.manualRecords ??= []).push({ afterMessageId: null, at: Date.now(), record });
    };

    // Runtime player entity + active membership in 'union' (NOT 'council') so computePlayerAccess grants union org circle access
    pushManual({
      recordId: 'rt-player-union-member',
      kind: 'runtime_entity',
      storyTime: { lo: startTick - 60, hi: startTick - 60, precision: 'minute' },
      sourceRefs: [],
      factsSetOrUnset: [
        { op: 'set', entity_id: 'union', predicate: 'members', value: ['rt.player.traveler'] },
      ],
      eventOccurrenceIds: [],
      visibility: { mode: 'public', knower_ids: [] },
      summary: 'Traveler is an active Union harbor liaison',
      evidenceKind: 'direct',
      runtimeEntities: [
        { id: 'rt.player.traveler', name: 'Traveler', aliases: [], kind: 'person', description: 'Union harbor liaison' },
        { id: 'rt.person.lin-sen', name: '林森', aliases: ['阿森'], kind: 'person', description: 'Harbor informant' },
      ],
    });

    // Seed 1 binding blocked topic so #ce-hub also renders .ch-topic-hint (verifying .ch-pacing < .ch-pulse-hint < .ch-topic-hint order!)
    pushManual({
      recordId: 'eng-block-m18',
      kind: 'engagement',
      storyTime: { lo: startTick - 15, hi: startTick - 15, precision: 'minute' },
      sourceRefs: [{ messageId: 'msg-blk-1', variantId: 'v0', contentHash: 'h-blk-1', spans: [] }],
      factsSetOrUnset: [],
      eventOccurrenceIds: [],
      visibility: { mode: 'public', knower_ids: [] },
      summary: 'eng:block',
      evidenceKind: 'direct',
      engagement: {
        scopeKind: 'storyline',
        scopeRef: 'smuggler-dock',
        scopeLabel: '旧栈桥私货线',
        stance: 'declined',
        quote: '我对私货交易毫无兴趣，以后别再找我了。',
        until: null,
        source: 'player_message',
      },
    });

    // Seed player profile with active membership in 'union' (NOT 'council')
    c.playerProfiles = [
      {
        rev: 1,
        afterMessageId: null,
        createdAt: Date.now(),
        profile: {
          personaName: 'Traveler',
          personaText: 'Union harbor liaison',
          personaHash: 'h-m18-persona',
          source: 'standard_persona',
          playerId: 'rt.player.traveler',
          summary: 'Union harbor liaison',
          publicIdentity: '港口联络员',
          affiliations: [
            { entityId: 'union', name: 'The Union', role: '联络员', status: 'member', secrecy: 'public' },
          ],
          places: [{ entityId: 'harbor', name: 'Harbor', use: 'dock' }],
          resources: [],
          goals: [],
          relationships: [
            { entityId: 'mira', name: 'Mira', relation: '旧友', basis: 'persona_stated', ended: false },
            { entityId: 'rt.person.lin-sen', name: '林森', relation: '码头线人', basis: 'persona_stated', ended: false },
          ],
          knowers: [],
          runtimeEntities: [
            { id: 'rt.player.traveler', name: 'Traveler', aliases: [], kind: 'person', description: 'Harbor liaison' },
          ],
        },
      },
    ];

    await engine.reconcile('m18-pre-lw', { allowModel: false });

    const idx = engine.current.index;
    const basisHash = M18Harness.basisHashForAnchor(c.manifest, engine.current.replay, null);
    const miraCluster = M18Harness.mindClusterKey(idx, 'mira');
    const linSenCluster = M18Harness.mindClusterKey(idx, 'rt.person.lin-sen');

    // Seed deterministic Living World state spanning all 3 visibility tiers + archived + 2 Track 2 agendas
    c.livingWorld = {
      prefs: { followedIds: [], readIds: [], dismissedIds: [] },
      batches: [
        {
          id: 'lwb-m18-seed-1',
          at: Date.now(),
          kind: 'evolve',
          tick: startTick,
          anchor: { messageId: null, variantId: '', contentHash: '' },
          basisStateHash: basisHash,
          ops: [
            {
              kind: 'upsert_pulse',
              pulse: {
                id: 'pulse_public_auction',
                stage: 'escalating',
                topicLabel: '码头夜航拍卖',
                entityIds: ['mira'],
                placeIds: ['harbor'],
                orgIds: ['union'],
                secretTruth: 'SECRET_AUCTION_SMUGGLER_TOKEN_111',
                circleScoped: null,
                publicOpen: {
                  medium: '码头告示板',
                  publicBasis: '港口事务处已张贴加盖公印的公开拍卖告示',
                  headline: '北码头夜航物资公开拍卖预告',
                  summary: '明日傍晚北码头将公开拍卖远航补给箱，商队与居民均可到场围观。',
                  scheduledTick: schedAuctionTick,
                  anonymous: false,
                  unverified: false,
                },
                createdTick: startTick - 120,
                updatedTick: startTick,
                expiresTick: startTick + 10 * 1440,
              },
            },
            {
              kind: 'upsert_pulse',
              pulse: {
                id: 'pulse_discovered_lighthouse',
                stage: 'foreshadowed',
                topicLabel: '灯塔油库秘查',
                entityIds: ['mira'],
                placeIds: ['harbor'],
                orgIds: [],
                secretTruth: '灯塔看守人早已把备用航标油转移到南崖洞库，外面的缺货公告只是障眼法。',
                discoveredByPlayer: true,
                circleScoped: null,
                publicOpen: {
                  medium: '旧港晨报',
                  publicBasis: '港务局已张贴灯塔油库核查通报',
                  headline: '灯塔油库账目核查告一段落',
                  summary: '港务局通报称南侧灯塔储油量核查完毕，夜航照明将按常例维持。',
                  scheduledTick: null,
                  anonymous: false,
                  unverified: false,
                },
                createdTick: startTick - 105,
                updatedTick: startTick - 5,
                expiresTick: null,
              },
            },
            {
              kind: 'upsert_pulse',
              pulse: {
                id: 'pulse_circle_union',
                stage: 'foreshadowed',
                topicLabel: '工会货栈暗哨',
                entityIds: ['mira'],
                placeIds: ['harbor'],
                orgIds: ['union'],
                secretTruth: 'SECRET_UNION_LEDGER_TOKEN_222',
                circleScoped: {
                  medium: '工会内部通告',
                  headline: '工会货栈今晚临时增派暗哨',
                  summary: '工会内部传出消息，北段货栈将在入夜前重新核对封条与通行名册。',
                  access: { orgIds: ['union'] },
                  anonymous: false,
                  unverified: true,
                },
                publicOpen: null,
                createdTick: startTick - 90,
                updatedTick: startTick - 10,
                expiresTick: 1 * 1440 + 23 * 60, // Same day (Day 1 23:00) -> 今日内有效
              },
            },
            {
              kind: 'upsert_pulse',
              pulse: {
                id: 'pulse_circle_locked',
                stage: 'brewing',
                topicLabel: '议会港税暗议',
                entityIds: [],
                placeIds: ['harbor'],
                orgIds: ['council'],
                secretTruth: 'SECRET_COUNCIL_TAX_TOKEN_333',
                circleScoped: {
                  medium: '议会密函',
                  headline: '议会内阁私下改写港税条款',
                  summary: '议会核心成员正在密室重拟港口关税清单，尚未对外风传。',
                  access: { orgIds: ['council'] },
                  anonymous: false,
                  unverified: false,
                },
                publicOpen: null,
                createdTick: startTick - 80,
                updatedTick: startTick - 20,
                expiresTick: startTick + 10 * 1440,
              },
            },
            {
              kind: 'upsert_pulse',
              pulse: {
                id: 'pulse_silent_underground',
                stage: 'brewing',
                topicLabel: '暗巷密谋',
                entityIds: ['rt.person.lin-sen'],
                placeIds: ['harbor'],
                orgIds: [],
                secretTruth: 'SECRET_UNDERGROUND_COUP_TOKEN_444',
                circleScoped: null,
                publicOpen: null,
                createdTick: startTick - 70,
                updatedTick: startTick - 30,
                expiresTick: startTick + 10 * 1440,
              },
            },
            {
              kind: 'upsert_pulse',
              pulse: {
                id: 'pulse_archived_old',
                stage: 'archived',
                topicLabel: '防波堤修缮完工',
                entityIds: [],
                placeIds: ['harbor'],
                orgIds: [],
                secretTruth: 'SECRET_BREAKWATER_TOKEN_555',
                circleScoped: null,
                publicOpen: {
                  medium: '旧港早报',
                  publicBasis: '旧港早报头版刊登了防波堤竣工公告',
                  headline: '东侧防波堤修缮完工通告',
                  summary: '昨夜退潮前东侧防波堤已撤除围挡并恢复正常通行。',
                  scheduledTick: null,
                  anonymous: false,
                  unverified: false,
                },
                createdTick: startTick - 600,
                updatedTick: startTick - 300,
                expiresTick: null,
              },
            },
            // Track 2 Agenda #1: Mira with publicSummary -> visible in blind mode (ONLY name + publicSummary!)
            {
              kind: 'upsert_agenda',
              agenda: {
                clusterKey: miraCluster,
                entityId: 'mira',
                goal: 'SECRET_MIRA_GOAL_666',
                progress: 'SECRET_MIRA_PROGRESS_666',
                nextMove: 'SECRET_MIRA_NEXTMOVE_666',
                expectedBeat: 'SECRET_MIRA_BEAT_666',
                publicSummary: '近日常在码头诊所与旧档案室之间奔走',
                privatePlan: 'SECRET_MIRA_PRIVATE_PLAN_666',
                locationId: 'harbor',
                lastTick: startTick,
                active: true,
                source: 'evolve',
              },
            },
            // Track 2 Agenda #2: 林森 with publicSummary = null & source = 'catchup' -> COMPLETELY HIDDEN in blind mode, revealed with 「休眠追平」 in spoiler mode!
            {
              kind: 'upsert_agenda',
              agenda: {
                clusterKey: linSenCluster,
                entityId: 'rt.person.lin-sen',
                goal: 'SECRET_LINSEN_GOAL_777',
                progress: 'SECRET_LINSEN_PROGRESS_777',
                nextMove: 'SECRET_LINSEN_NEXTMOVE_777',
                expectedBeat: 'SECRET_LINSEN_BEAT_777',
                publicSummary: null,
                privatePlan: 'SECRET_LINSEN_PRIVATE_777',
                locationId: 'harbor',
                lastTick: startTick,
                active: true,
                source: 'catchup',
              },
            },
          ],
        },
      ],
    };

    engine.status = { phase: 'idle' };
    c.recoveryState = { status: 'ok' };

    const settings = () => M18Harness.accountSettings(context.extensionSettings);
    settings().uiLang = 'zh';
    settings().livingWorldMode = 'auto';
    M18Harness.setLang('zh');
    host.settings = settings;
    window.settings = settings;
    M18Harness.mountUi(engine, host, settings, () => null);
    window.__startTick = startTick;
    window.__schedAuctionTick = schedAuctionTick;
  }, packText);
}

const VIEWPORTS = [
  { key: '1440-dark', width: 1440, height: 900, theme: 'dark' },
  { key: '1440-light', width: 1440, height: 900, theme: 'light' },
  { key: '768-tablet', width: 768, height: 1024, theme: 'dark' },
  { key: '390-mobile', width: 390, height: 844, theme: 'dark' },
  { key: '320-narrow', width: 320, height: 568, theme: 'dark' },
];

const BLIND_FORBIDDEN_RE = /SECRET_AUCTION_SMUGGLER_TOKEN_111|SECRET_UNION_LEDGER_TOKEN_222|SECRET_COUNCIL_TAX_TOKEN_333|SECRET_UNDERGROUND_COUP_TOKEN_444|SECRET_BREAKWATER_TOKEN_555|SECRET_MIRA_GOAL_666|SECRET_MIRA_PROGRESS_666|SECRET_MIRA_NEXTMOVE_666|SECRET_MIRA_BEAT_666|SECRET_MIRA_PRIVATE_PLAN_666|SECRET_LINSEN_GOAL_777|SECRET_LINSEN_PROGRESS_777|SECRET_LINSEN_NEXTMOVE_777|SECRET_LINSEN_BEAT_777|SECRET_LINSEN_PRIVATE_777|议会内阁私下改写港税条款|林森|休眠追平|暗线未显|未达知情门槛/;
const HIDDEN_COUNT_RE = /还有\s*\d+\s*条|隐藏\s*\d+|未公开.*\d+\s*条|未显示\s*\d+/;

const browser = await chromium.launch({ headless: true });

try {
  for (const vp of VIEWPORTS) {
    const { page, assertClean, shot } = await makePage(browser, vp);
    await seedM18Runtime(page);

    // =========================================================================
    // 0. #canon-engine-status button count invariant
    // =========================================================================
    const statusButtonAudit = await page.evaluate(() => {
      const root = document.getElementById('canon-engine-status');
      const btns = [...(root?.querySelectorAll('button:not(.canon-quick-pill)') || [])];
      const visible = btns.filter((b) => getComputedStyle(b).display !== 'none' && b.getBoundingClientRect().width > 0);
      const m18Btns = root?.querySelectorAll('[data-act="pulses"], .ch-pulse-hint, .co-pulse-pill, .cg-pulses-evolve').length || 0;
      return { visibleIds: visible.map((b) => b.id || b.dataset.act || b.textContent?.trim()), m18Btns };
    });
    assert.deepEqual(statusButtonAudit.visibleIds, ['canon-engine-top-button'], `${vp.key}: #canon-engine-status buttons changed: ${JSON.stringify(statusButtonAudit)}`);
    assert.equal(statusButtonAudit.m18Btns, 0, `${vp.key}: unexpected M18 button inside #canon-engine-status`);
    await assertClean('#canon-engine-status', `${vp.key}:status-bar`);

    // =========================================================================
    // 1. Hub (#ce-hub) .ch-pulse-hint active state, DOM order & direct deep-link
    // =========================================================================
    await page.locator('#canon-engine-top-button').click();
    const hub = page.locator('#ce-hub[open]');
    await hub.waitFor({ state: 'visible' });

    const hubOrder = await hub.evaluate((el) => {
      const pacing = el.querySelector('.ch-pacing');
      const pulse = el.querySelector('.ch-pulse-hint');
      const topic = el.querySelector('.ch-topic-hint');
      if (!pacing || !pulse || !topic) return { ok: false, pacing: !!pacing, pulse: !!pulse, topic: !!topic };
      const afterPacing = !!(pacing.compareDocumentPosition(pulse) & Node.DOCUMENT_POSITION_FOLLOWING);
      const beforeTopic = !!(pulse.compareDocumentPosition(topic) & Node.DOCUMENT_POSITION_FOLLOWING);
      return {
        ok: afterPacing && beforeTopic,
        isQuiet: pulse.classList.contains('is-quiet'),
        text: pulse.textContent?.trim() || '',
      };
    });
    assert.equal(hubOrder.ok, true, `${vp.key}: Hub .ch-pulse-hint must sit strictly between .ch-pacing and .ch-topic-hint: ${JSON.stringify(hubOrder)}`);
    assert.equal(hubOrder.isQuiet, false, `${vp.key}: Hub .ch-pulse-hint should be active (not .is-quiet) when unread=3`);
    assert.match(hubOrder.text, /风闻\s*·\s*3\s*条新动态/, `${vp.key}: Hub .ch-pulse-hint text mismatch: ${hubOrder.text}`);

    await shot(
      `${vp.key}-01-hub-pulse-hint`,
      '#ce-hub',
      `${vp.key} Hub active .ch-pulse-hint banner`,
      vp.key === '1440-dark' || vp.key === '1440-light' || vp.key === '390-mobile',
    );

    // Click .ch-pulse-hint -> closes Hub & opens Worldline directly on 「风闻」!
    await hub.locator('.ch-pulse-hint[data-act="pulses"]').click();
    const graph = page.locator('#canon-graph-panel');
    await graph.waitFor({ state: 'visible' });
    assert.equal(await page.locator('#ce-hub[open]').count(), 0, `${vp.key}: clicking .ch-pulse-hint did not close Hub`);
    assert.equal(await graph.locator('.cg-pulses-btn[data-act="pulses"]').getAttribute('aria-pressed'), 'true', `${vp.key}: Hub deep-link did not land on pulses tab`);

    // Verify 7-tab exact order & .cg-tab-dot visible when unread > 0
    const tabAuditZh = await graph.evaluate(() => {
      const bar = document.querySelector('#canon-graph-panel .cg-pages');
      const btns = [...(bar?.querySelectorAll('button') || [])];
      const dot = document.querySelector('#canon-graph-panel .cg-pulses-btn .cg-tab-dot');
      const vw = window.innerWidth;
      return {
        acts: btns.map((b) => b.dataset.act),
        labels: btns.map((b) => b.textContent?.trim()),
        dotHidden: dot ? dot.hidden : null,
        scrollWidth: bar?.scrollWidth || 0,
        clientWidth: bar?.clientWidth || 0,
        btnRects: btns.map((b) => {
          const r = b.getBoundingClientRect();
          return { act: b.dataset.act, left: r.left, right: r.right, width: r.width };
        }),
        vw,
      };
    });
    assert.deepEqual(
      tabAuditZh.acts,
      ['overview', 'list', 'map', 'pulses', 'relations', 'nature', 'members'],
      `${vp.key}: .cg-pages 7-tab order mismatch: ${JSON.stringify(tabAuditZh.acts)}`,
    );
    assert.equal(tabAuditZh.dotHidden, false, `${vp.key}: .cg-tab-dot should be visible with unread=3`);
    assert.ok(
      tabAuditZh.scrollWidth <= tabAuditZh.clientWidth + 1,
      `${vp.key} ZH: .cg-pages overflowed (${tabAuditZh.scrollWidth} > ${tabAuditZh.clientWidth})`,
    );
    for (const r of tabAuditZh.btnRects) {
      assert.ok(r.left >= -0.5 && r.right <= vp.width + 0.5, `${vp.key} ZH: tab ${r.act} out of bounds [0, ${vp.width}]: ${JSON.stringify(r)}`);
    }

    // =========================================================================
    // 2. Blind Isolation, .cg-pulse-expiry, .cg-pulse-dismiss, discoveredByPlayer & USER REFINEMENT #3 (spoilers=false)
    // =========================================================================
    const blindHtml = await graph.locator('.cg-pulses-wrap').innerHTML();
    const blindText = await graph.locator('.cg-pulses-wrap').innerText();
    assert.doesNotMatch(blindHtml, BLIND_FORBIDDEN_RE, `${vp.key}: blind DOM leaked secret/silent/locked/agenda-private text!`);
    assert.doesNotMatch(blindText, HIDDEN_COUNT_RE, `${vp.key}: blind DOM exposed hidden count!`);
    // Undiscovered blind pulses must NEVER render .cg-pulse-secret; discoveredByPlayer renders plain-text with NO .cg-spoiler-mask
    assert.equal(await graph.locator('.cg-pulse-card[data-pulse-id="pulse_public_auction"] .cg-pulse-secret').count(), 0, `${vp.key}: blind rendered secret on undiscovered auction pulse`);
    assert.equal(await graph.locator('.cg-pulse-card[data-pulse-id="pulse_circle_union"] .cg-pulse-secret').count(), 0, `${vp.key}: blind rendered secret on undiscovered circle pulse`);
    assert.equal(await graph.locator('.cg-spoiler-mask').count(), 0, `${vp.key}: blind mode should never render .cg-spoiler-mask`);
    assert.equal(await graph.locator('.cg-pulse-card[data-pulse-id="pulse_discovered_lighthouse"] .cg-pulse-secret').count(), 1, `${vp.key}: discoveredByPlayer pulse missing plain-text secret in blind mode`);
    assert.equal(await graph.locator('.cg-pulse-card[data-pulse-id="pulse_discovered_lighthouse"] .cg-pulse-secret-label').innerText(), '已查明真相', `${vp.key}: discoveredByPlayer secret label mismatch`);
    assert.match(await graph.locator('.cg-pulse-card[data-pulse-id="pulse_discovered_lighthouse"] .cg-pulse-secret').innerText(), /南崖洞库/, `${vp.key}: discoveredByPlayer plain text missing`);
    assert.equal(await graph.locator('.cg-pulse-badge-silent').count(), 0, `${vp.key}: blind rendered .cg-pulse-badge-silent`);
    assert.equal(await graph.locator('.cg-pulse-badge-locked').count(), 0, `${vp.key}: blind rendered .cg-pulse-badge-locked`);
    assert.equal(await graph.locator('[data-pulse-filter="underground"]').count(), 0, `${vp.key}: blind exposed underground filter`);
    assert.equal(await graph.locator('[data-pulse-filter="agendas"]').count(), 0, `${vp.key}: blind exposed agendas filter`);

    // Active visible pulses = 3 (public_auction + discovered_lighthouse + circle_union); archived = 1 inside <details>
    assert.equal(await graph.locator('.cg-pulses-wrap > .cg-pulses-list .cg-pulse-card').count(), 3, `${vp.key}: blind active pulse count != 3`);
    assert.equal(await graph.locator('.cg-pulses-archived .cg-pulse-card').count(), 1, `${vp.key}: blind archived pulse count != 1`);
    assert.match(await graph.locator('.cg-pulse-card[data-pulse-id="pulse_circle_union"] .cg-pulse-access').innerText(), /The Union/, `${vp.key}: circle pulse missing access reason`);

    // LW8 #4-UI: .cg-pulse-expiry tag (multi-day, today, and omitted when expiresTick === null) in blind mode
    const blindExpiry = await graph.evaluate(() => {
      const readExp = (id) => {
        const el = document.querySelector(`#canon-graph-panel .cg-pulse-card[data-pulse-id="${id}"] .cg-pulse-expiry`);
        return el ? { text: el.textContent?.trim() || '', isExpired: el.classList.contains('is-expired') } : null;
      };
      return {
        auction: readExp('pulse_public_auction'),
        union: readExp('pulse_circle_union'),
        lighthouse: readExp('pulse_discovered_lighthouse'),
        archived: readExp('pulse_archived_old'),
      };
    });
    assert.ok(blindExpiry.auction, `${vp.key}: blind auction missing .cg-pulse-expiry`);
    assert.match(blindExpiry.auction.text, /有效至\s+12-13\s+09:30（剩约\s*10\s*天）/, `${vp.key}: multi-day expiry text mismatch: ${blindExpiry.auction.text}`);
    assert.equal(blindExpiry.auction.isExpired, false, `${vp.key}: multi-day expiry unexpectedly marked .is-expired`);
    assert.ok(blindExpiry.union, `${vp.key}: blind union pulse missing today .cg-pulse-expiry`);
    assert.match(blindExpiry.union.text, /有效至\s+12-03\s+23:00（今日内有效）/, `${vp.key}: today expiry text mismatch: ${blindExpiry.union.text}`);
    assert.equal(blindExpiry.union.isExpired, false, `${vp.key}: today expiry unexpectedly marked .is-expired`);
    assert.equal(blindExpiry.lighthouse, null, `${vp.key}: active pulse with expiresTick=null must omit .cg-pulse-expiry`);
    assert.equal(blindExpiry.archived, null, `${vp.key}: archived pulse with expiresTick=null must omit .cg-pulse-expiry`);

    // LW8 #6: .cg-pulse-dismiss 「忽略」 present on all active non-dismissed cards and absent on archived card
    assert.equal(await graph.locator('.cg-pulses-wrap > .cg-pulses-list .cg-pulse-dismiss[data-act="pulse-dismiss"]').count(), 3, `${vp.key}: expected 3 active dismiss buttons`);
    assert.equal(await graph.locator('.cg-pulse-card[data-pulse-id="pulse_public_auction"] .cg-pulse-dismiss').innerText(), '忽略', `${vp.key}: dismiss button label mismatch`);
    assert.equal(await graph.locator('.cg-pulses-archived .cg-pulse-dismiss').count(), 0, `${vp.key}: archived pulse must not show dismiss button`);

    // USER REFINEMENT #3: Track 2 .cg-agendas-sec shows ONLY Mira (with publicSummary), ONLY name + publicSummary!
    const blindAgendas = await graph.evaluate(() => {
      const cards = [...document.querySelectorAll('#canon-graph-panel .cg-agendas-sec .cg-agenda-card')];
      return {
        count: cards.length,
        names: cards.map((c) => c.querySelector('.cg-agenda-name')?.textContent?.trim()),
        publics: cards.map((c) => c.querySelector('.cg-agenda-public')?.textContent?.trim()),
        grids: document.querySelectorAll('#canon-graph-panel .cg-agenda-grid').length,
        privates: document.querySelectorAll('#canon-graph-panel .cg-agenda-private').length,
        catchups: document.querySelectorAll('#canon-graph-panel .cg-agenda-badge-catchup').length,
      };
    });
    assert.equal(blindAgendas.count, 1, `${vp.key}: blind Track 2 must omit null-publicSummary acquaintances (got ${blindAgendas.count})`);
    assert.deepEqual(blindAgendas.names, ['Mira'], `${vp.key}: blind Track 2 wrong acquaintance list`);
    assert.deepEqual(blindAgendas.publics, ['近日常在码头诊所与旧档案室之间奔走']);
    assert.equal(blindAgendas.grids, 0, `${vp.key}: blind Track 2 leaked .cg-agenda-grid`);
    assert.equal(blindAgendas.privates, 0, `${vp.key}: blind Track 2 leaked .cg-agenda-private`);
    assert.equal(blindAgendas.catchups, 0, `${vp.key}: blind Track 2 leaked .cg-agenda-badge-catchup`);

    await shot(`${vp.key}-02-pulses-blind`, '#canon-graph-panel', `${vp.key} Worldline 风闻 blind mode (.cg-pulse-expiry, 「忽略」 dismiss, discoveredByPlayer plain text)`);

    // Search-oracle zero-leak checks in blind mode
    const searchInput = graph.locator('.cg-q');
    for (const secretProbe of ['SECRET_AUCTION_SMUGGLER_TOKEN_111', 'SECRET_MIRA_PRIVATE_PLAN_666', '林森', '议会内阁']) {
      await searchInput.fill(secretProbe);
      await page.waitForTimeout(220);
      assert.equal(await graph.locator('.cg-pulse-card, .cg-agenda-card').count(), 0, `${vp.key}: search-oracle leak for probe "${secretProbe}"!`);
      assert.equal(await graph.locator('.cg-pulses-empty').count(), 1, `${vp.key}: expected empty state for secret probe "${secretProbe}"`);
    }
    // Positive search on public text works cleanly
    await searchInput.fill('拍卖');
    await page.waitForTimeout(220);
    assert.equal(await graph.locator('.cg-pulse-card[data-pulse-id="pulse_public_auction"]').count(), 1, `${vp.key}: positive search failed`);
    await searchInput.fill('');
    await page.waitForTimeout(220);
    assert.equal(await graph.locator('.cg-pulses-wrap > .cg-pulses-list .cg-pulse-card').count(), 3, `${vp.key}: clearing search did not restore cards`);

    // =========================================================================
    // 3. Spoiler Mode (spoilers=true), Discord .cg-spoiler-mask, Expiry, No Duplicate topicLabel & Reset on OFF
    // =========================================================================
    await graph.locator('input.cg-spoil').check();
    await page.waitForFunction(() => document.querySelectorAll('#canon-graph-panel .cg-spoiler-mask').length > 0);

    const spoilerAudit = await graph.evaluate(() => {
      const readExp = (id) => {
        const el = document.querySelector(`#canon-graph-panel .cg-pulse-card[data-pulse-id="${id}"] .cg-pulse-expiry`);
        return el ? { text: el.textContent?.trim() || '', isExpired: el.classList.contains('is-expired') } : null;
      };
      const tagTextsByPulse = {};
      for (const card of document.querySelectorAll('#canon-graph-panel .cg-pulse-card')) {
        const id = card.getAttribute('data-pulse-id') || '';
        tagTextsByPulse[id] = [...card.querySelectorAll('.cg-pulse-tags .cg-pulse-tag')].map((el) => el.textContent?.trim() || '');
      }
      const inspectMasks = (selector) => [...document.querySelectorAll(selector)].map((m) => {
        const txt = m.querySelector('.cg-spoiler-text');
        const veil = m.querySelector('.cg-spoiler-veil');
        const rehide = m.querySelector('.cg-spoiler-rehide');
        const veilRect = veil ? veil.getBoundingClientRect() : null;
        return {
          key: m.getAttribute('data-mask-key') || '',
          expanded: m.getAttribute('aria-expanded'),
          revealed: m.classList.contains('is-revealed'),
          filter: txt ? getComputedStyle(txt).filter : '',
          veilVisible: !!veil && veilRect.width > 0 && veilRect.height > 0,
          veilText: veil?.textContent?.trim() || '',
          hasRehide: !!rehide,
        };
      });
      return {
        activePulses: document.querySelectorAll('#canon-graph-panel .cg-pulses-wrap > .cg-pulses-list .cg-pulse-card').length,
        activeSecrets: document.querySelectorAll('#canon-graph-panel .cg-pulses-wrap > .cg-pulses-list .cg-pulse-secret').length,
        discoveredMasks: document.querySelectorAll('#canon-graph-panel .cg-pulse-card[data-pulse-id="pulse_discovered_lighthouse"] .cg-spoiler-mask').length,
        discoveredSecretText: document.querySelector('#canon-graph-panel .cg-pulse-card[data-pulse-id="pulse_discovered_lighthouse"] .cg-pulse-secret')?.textContent?.trim() || '',
        activePulseMasks: inspectMasks('#canon-graph-panel .cg-pulses-wrap > .cg-pulses-list .cg-spoiler-mask'),
        agendaMasks: inspectMasks('#canon-graph-panel .cg-agendas-sec .cg-spoiler-mask'),
        silentBadges: document.querySelectorAll('#canon-graph-panel .cg-pulse-badge-silent').length,
        lockedBadges: document.querySelectorAll('#canon-graph-panel .cg-pulse-badge-locked').length,
        hasUndergroundFilter: !!document.querySelector('#canon-graph-panel [data-pulse-filter="underground"]'),
        hasAgendasFilter: !!document.querySelector('#canon-graph-panel [data-pulse-filter="agendas"]'),
        agendaCount: document.querySelectorAll('#canon-graph-panel .cg-agenda-card').length,
        agendaGrids: document.querySelectorAll('#canon-graph-panel .cg-agenda-grid').length,
        agendaRows: document.querySelectorAll('#canon-graph-panel .cg-agenda-row').length,
        agendaPrivates: document.querySelectorAll('#canon-graph-panel .cg-agenda-private').length,
        catchupBadges: document.querySelectorAll('#canon-graph-panel .cg-agenda-badge-catchup').length,
        expiry: {
          auction: readExp('pulse_public_auction'),
          union: readExp('pulse_circle_union'),
          lighthouse: readExp('pulse_discovered_lighthouse'),
          archived: readExp('pulse_archived_old'),
        },
        tagTextsByPulse,
        text: document.querySelector('#canon-graph-panel .cg-pulses-wrap')?.textContent || '',
      };
    });
    assert.equal(spoilerAudit.activePulses, 5, `${vp.key}: spoiler active pulses != 5`);
    assert.equal(spoilerAudit.activeSecrets, 5, `${vp.key}: spoiler active .cg-pulse-secret != 5`);
    assert.equal(spoilerAudit.silentBadges, 2, `${vp.key}: spoiler silent badges != 2`);
    assert.equal(spoilerAudit.lockedBadges, 1, `${vp.key}: spoiler locked badge != 1`);
    assert.equal(spoilerAudit.hasUndergroundFilter, true, `${vp.key}: spoiler missing underground filter`);
    assert.equal(spoilerAudit.hasAgendasFilter, true, `${vp.key}: spoiler missing agendas filter`);
    assert.equal(spoilerAudit.agendaCount, 2, `${vp.key}: spoiler agendas != 2`);
    assert.equal(spoilerAudit.agendaGrids, 2, `${vp.key}: spoiler missing .cg-agenda-grid`);
    assert.equal(spoilerAudit.agendaRows, 8, `${vp.key}: spoiler expected 2*4=8 agenda rows`);
    assert.equal(spoilerAudit.agendaPrivates, 2, `${vp.key}: spoiler missing .cg-agenda-private`);
    assert.equal(spoilerAudit.catchupBadges, 1, `${vp.key}: spoiler missing .cg-agenda-badge-catchup`);
    assert.match(spoilerAudit.text, /林森/, `${vp.key}: spoiler did not reveal 林森`);
    assert.match(spoilerAudit.text, /休眠追平/, `${vp.key}: spoiler did not reveal 休眠追平`);

    // LW8 #4-UI: expiry chips in spoiler mode
    assert.match(spoilerAudit.expiry.auction?.text || '', /有效至\s+12-13\s+09:30（剩约\s*10\s*天）/, `${vp.key}: spoiler multi-day expiry mismatch`);
    assert.match(spoilerAudit.expiry.union?.text || '', /有效至\s+12-03\s+23:00（今日内有效）/, `${vp.key}: spoiler today expiry mismatch`);
    assert.equal(spoilerAudit.expiry.lighthouse, null, `${vp.key}: spoiler expiresTick=null pulse must omit expiry chip`);
    assert.equal(spoilerAudit.expiry.archived, null, `${vp.key}: spoiler archived expiresTick=null pulse must omit expiry chip`);

    // LW8 #8-UI: NO duplicate topicLabel chip in .cg-pulse-tags in spoiler mode
    const topicLabelsByPulse = {
      pulse_public_auction: '码头夜航拍卖',
      pulse_discovered_lighthouse: '灯塔油库秘查',
      pulse_circle_union: '工会货栈暗哨',
      pulse_circle_locked: '议会港税暗议',
      pulse_silent_underground: '暗巷密谋',
      pulse_archived_old: '防波堤修缮完工',
    };
    for (const [pid, topicLabel] of Object.entries(topicLabelsByPulse)) {
      const tags = spoilerAudit.tagTextsByPulse[pid] || [];
      assert.equal(
        tags.includes(topicLabel),
        false,
        `${vp.key}: duplicate topicLabel chip "${topicLabel}" found inside .cg-pulse-tags of ${pid}: ${JSON.stringify(tags)}`,
      );
    }

    // LW8 #5: discoveredByPlayer renders plain text with NO .cg-spoiler-mask; all other pulses & agendas start CONCEALED
    assert.equal(spoilerAudit.discoveredMasks, 0, `${vp.key}: discoveredByPlayer pulse must NOT wrap secretTruth in .cg-spoiler-mask`);
    assert.match(spoilerAudit.discoveredSecretText, /已查明真相.*南崖洞库/, `${vp.key}: discoveredByPlayer plain text missing in spoiler mode`);
    assert.equal(spoilerAudit.activePulseMasks.length, 4, `${vp.key}: expected 4 concealed active pulse spoiler masks`);
    for (const m of spoilerAudit.activePulseMasks) {
      assert.equal(m.expanded, 'false', `${vp.key}: pulse mask ${m.key} must start aria-expanded="false"`);
      assert.equal(m.revealed, false, `${vp.key}: pulse mask ${m.key} must not start .is-revealed`);
      assert.equal(m.veilVisible, true, `${vp.key}: pulse mask ${m.key} veil must be visible`);
      assert.equal(m.veilText, '点击查看幕后真相', `${vp.key}: pulse mask ${m.key} veil label mismatch: ${m.veilText}`);
      assert.equal(m.hasRehide, false, `${vp.key}: concealed pulse mask ${m.key} must not show .cg-spoiler-rehide`);
      assert.match(m.filter, /blur\(/, `${vp.key}: concealed pulse mask ${m.key} missing blur filter: ${m.filter}`);
    }
    assert.equal(spoilerAudit.agendaMasks.length, 2, `${vp.key}: expected 2 concealed agenda spoiler masks`);
    for (const m of spoilerAudit.agendaMasks) {
      assert.equal(m.expanded, 'false', `${vp.key}: agenda mask ${m.key} must start aria-expanded="false"`);
      assert.equal(m.revealed, false, `${vp.key}: agenda mask ${m.key} must not start .is-revealed`);
      assert.equal(m.veilVisible, true, `${vp.key}: agenda mask ${m.key} veil must be visible`);
      assert.equal(m.veilText, '点击查看私密打算', `${vp.key}: agenda mask ${m.key} veil label mismatch: ${m.veilText}`);
      assert.equal(m.hasRehide, false, `${vp.key}: concealed agenda mask ${m.key} must not show .cg-spoiler-rehide`);
      assert.match(m.filter, /blur\(/, `${vp.key}: concealed agenda mask ${m.key} missing blur filter: ${m.filter}`);
    }

    await shot(
      `${vp.key}-03-pulses-spoilers-concealed`,
      '#canon-graph-panel',
      `${vp.key} Worldline 风闻 spoiler mode CONCEALED masks + discoveredByPlayer plain text + no duplicate topicLabel`,
      vp.key === '1440-dark' || vp.key === '1440-light' || vp.key === '390-mobile',
    );

    const readMaskState = async (maskKey) => page.evaluate((key) => {
      const m = document.querySelector(`#canon-graph-panel .cg-spoiler-mask[data-mask-key="${CSS.escape(key)}"]`);
      if (!m) return null;
      const txt = m.querySelector('.cg-spoiler-text');
      const veil = m.querySelector('.cg-spoiler-veil');
      const rehide = m.querySelector('.cg-spoiler-rehide');
      const rRect = rehide ? rehide.getBoundingClientRect() : null;
      const vRect = veil ? veil.getBoundingClientRect() : null;
      return {
        expanded: m.getAttribute('aria-expanded'),
        revealed: m.classList.contains('is-revealed'),
        filter: txt ? getComputedStyle(txt).filter : '',
        veilVisible: !!veil && vRect.width > 0 && vRect.height > 0,
        rehideVisible: !!rehide && rRect.width > 0 && rRect.height > 0,
        rehideText: rehide?.textContent?.trim() || '',
        focused: document.activeElement === m,
      };
    }, maskKey);

    // Click pulse_public_auction mask -> revealed; pulse_circle_union remains concealed
    const auctionMaskSel = '.cg-spoiler-mask[data-mask-key="pulse:pulse_public_auction"]';
    const unionMaskSel = '.cg-spoiler-mask[data-mask-key="pulse:pulse_circle_union"]';
    await graph.locator(auctionMaskSel).click();
    const auctionRevealed = await readMaskState('pulse:pulse_public_auction');
    assert.equal(auctionRevealed?.revealed, true, `${vp.key}: clicking auction mask did not set .is-revealed`);
    assert.equal(auctionRevealed?.expanded, 'true', `${vp.key}: clicking auction mask did not set aria-expanded="true"`);
    assert.equal(auctionRevealed?.filter, 'none', `${vp.key}: revealed auction mask filter !== 'none': ${auctionRevealed?.filter}`);
    assert.equal(auctionRevealed?.veilVisible, false, `${vp.key}: revealed auction mask still shows veil`);
    assert.equal(auctionRevealed?.rehideVisible, true, `${vp.key}: revealed auction mask missing visible .cg-spoiler-rehide`);
    assert.equal(auctionRevealed?.rehideText, '点击重新遮住', `${vp.key}: rehide label mismatch`);
    assert.equal((await readMaskState('pulse:pulse_circle_union'))?.revealed, false, `${vp.key}: revealing auction mask leaked to union mask`);

    await shot(
      `${vp.key}-03a-pulses-spoilers-revealed`,
      '#canon-graph-panel',
      `${vp.key} Worldline 风闻 spoiler mode CLICKED & REVEALED pulse mask + discoveredByPlayer plain text`,
      vp.key === '1440-dark' || vp.key === '1440-light' || vp.key === '390-mobile',
    );

    // Click auction mask again -> re-masks cleanly, then click once more so it remains revealed for global .cg-spoil OFF->ON reset check
    await graph.locator(auctionMaskSel).click();
    const auctionRehidden = await readMaskState('pulse:pulse_public_auction');
    assert.equal(auctionRehidden?.revealed, false, `${vp.key}: second click did not re-mask auction spoiler`);
    assert.equal(auctionRehidden?.expanded, 'false', `${vp.key}: re-masked auction spoiler aria-expanded !== 'false'`);
    assert.match(auctionRehidden?.filter || '', /blur\(/, `${vp.key}: re-masked auction spoiler missing blur`);
    assert.equal(auctionRehidden?.veilVisible, true, `${vp.key}: re-masked auction spoiler veil not restored`);
    await graph.locator(auctionMaskSel).click();
    assert.equal((await readMaskState('pulse:pulse_public_auction'))?.revealed, true);

    // Keyboard Enter / Space toggle + focus preservation on union pulse mask
    await graph.locator(unionMaskSel).focus();
    await page.keyboard.press('Enter');
    const unionEnter = await readMaskState('pulse:pulse_circle_union');
    assert.equal(unionEnter?.revealed, true, `${vp.key}: Enter key did not reveal union spoiler mask`);
    assert.equal(unionEnter?.expanded, 'true', `${vp.key}: Enter key did not set aria-expanded="true"`);
    assert.equal(unionEnter?.filter, 'none', `${vp.key}: Enter key revealed filter !== 'none'`);
    assert.equal(unionEnter?.focused, true, `${vp.key}: Enter key did not preserve focus on spoiler mask`);

    await page.keyboard.press('Space');
    const unionSpace = await readMaskState('pulse:pulse_circle_union');
    assert.equal(unionSpace?.revealed, false, `${vp.key}: Space key did not re-mask union spoiler mask`);
    assert.equal(unionSpace?.expanded, 'false', `${vp.key}: Space key did not reset aria-expanded="false"`);
    assert.match(unionSpace?.filter || '', /blur\(/, `${vp.key}: Space key re-masked filter missing blur`);
    assert.equal(unionSpace?.focused, true, `${vp.key}: Space key did not preserve focus on spoiler mask`);

    // Select spoiler-only 'underground' filter, then 'agendas' filter
    await graph.locator('[data-pulse-filter="underground"]').click();
    assert.equal(await graph.locator('[data-pulse-filter="underground"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await graph.locator('.cg-pulse-card').count(), 2, `${vp.key}: underground filter count != 2`);

    await graph.locator('[data-pulse-filter="agendas"]').click();
    assert.equal(await graph.locator('[data-pulse-filter="agendas"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await graph.locator('.cg-agenda-card').count(), 2, `${vp.key}: agendas filter count != 2`);

    await shot(
      `${vp.key}-03b-spoilers-agendas-concealed`,
      '#canon-graph-panel',
      `${vp.key} Worldline 风闻 spoiler 4-line agendas CONCEALED 私密打算 masks`,
      vp.key === '1440-dark' || vp.key === '1440-light' || vp.key === '390-mobile',
    );

    // Click agenda spoiler masks -> verify reveal, capture shot, test re-mask & Enter/Space
    const agendaKeys = await graph.evaluate(() =>
      [...document.querySelectorAll('#canon-graph-panel .cg-agendas-sec .cg-spoiler-mask')].map((m) => m.getAttribute('data-mask-key') || ''),
    );
    assert.equal(agendaKeys.length, 2, `${vp.key}: expected 2 agenda mask keys`);
    const [miraAgendaKey, linSenAgendaKey] = agendaKeys;

    await graph.locator(`.cg-spoiler-mask[data-mask-key="${miraAgendaKey}"]`).click();
    const miraRevealed = await readMaskState(miraAgendaKey);
    assert.equal(miraRevealed?.revealed, true, `${vp.key}: clicking Mira agenda mask did not reveal`);
    assert.equal(miraRevealed?.expanded, 'true');
    assert.equal(miraRevealed?.filter, 'none');
    assert.equal(miraRevealed?.rehideVisible, true);
    assert.equal((await readMaskState(linSenAgendaKey))?.revealed, false, `${vp.key}: revealing Mira leaked to 林森 mask`);

    await graph.locator(`.cg-spoiler-mask[data-mask-key="${linSenAgendaKey}"]`).click();
    const linSenRevealed = await readMaskState(linSenAgendaKey);
    assert.equal(linSenRevealed?.revealed, true, `${vp.key}: clicking 林森 agenda mask did not reveal`);
    assert.equal(linSenRevealed?.expanded, 'true');
    assert.equal(linSenRevealed?.filter, 'none');

    await shot(
      `${vp.key}-03c-spoilers-agendas-revealed`,
      '#canon-graph-panel',
      `${vp.key} Worldline 风闻 spoiler 4-line agendas CLICKED & REVEALED 私密打算`,
      vp.key === '1440-dark' || vp.key === '1440-light' || vp.key === '390-mobile',
    );

    // Click 林森 agenda mask again -> re-mask, then test Enter / Space keyboard toggle
    await graph.locator(`.cg-spoiler-mask[data-mask-key="${linSenAgendaKey}"]`).click();
    assert.equal((await readMaskState(linSenAgendaKey))?.revealed, false, `${vp.key}: clicking revealed 林森 agenda mask did not re-mask`);
    await graph.locator(`.cg-spoiler-mask[data-mask-key="${linSenAgendaKey}"]`).focus();
    await page.keyboard.press('Enter');
    assert.equal((await readMaskState(linSenAgendaKey))?.revealed, true, `${vp.key}: Enter on agenda mask did not reveal`);
    await page.keyboard.press('Space');
    assert.equal((await readMaskState(linSenAgendaKey))?.revealed, false, `${vp.key}: Space on agenda mask did not re-mask`);

    // Uncheck global .cg-spoil -> resets filter to 'all', re-blinds cleanly, AND clears revealedSpoilers!
    await graph.locator('input.cg-spoil').uncheck();
    await page.waitForFunction(() => document.querySelectorAll('#canon-graph-panel .cg-spoiler-mask').length === 0);
    assert.equal(await graph.locator('[data-pulse-filter="all"]').getAttribute('aria-pressed'), 'true', `${vp.key}: turning spoilers OFF did not reset filter to 'all'`);
    assert.doesNotMatch(await graph.locator('.cg-pulses-wrap').innerHTML(), BLIND_FORBIDDEN_RE, `${vp.key}: re-blinding leaked secret text!`);

    // Re-check global .cg-spoil ON -> verify previously revealed auction & Mira masks are back to CONCEALED!
    await graph.locator('input.cg-spoil').check();
    await page.waitForFunction(() => document.querySelectorAll('#canon-graph-panel .cg-spoiler-mask').length > 0);
    const afterGlobalReset = await graph.evaluate(() => ({
      totalMasks: document.querySelectorAll('#canon-graph-panel .cg-spoiler-mask').length,
      revealedMasks: document.querySelectorAll('#canon-graph-panel .cg-spoiler-mask.is-revealed').length,
      expandedTrue: document.querySelectorAll('#canon-graph-panel .cg-spoiler-mask[aria-expanded="true"]').length,
    }));
    assert.ok(afterGlobalReset.totalMasks >= 6, `${vp.key}: expected >=6 spoiler masks on re-enable`);
    assert.equal(afterGlobalReset.revealedMasks, 0, `${vp.key}: toggling global .cg-spoil OFF->ON did not clear revealed masks!`);
    assert.equal(afterGlobalReset.expandedTrue, 0, `${vp.key}: toggling global .cg-spoil OFF->ON left aria-expanded="true"!`);

    // Return to blind mode for Section 4+
    await graph.locator('input.cg-spoil').uncheck();
    await page.waitForFunction(() => document.querySelectorAll('#canon-graph-panel .cg-spoiler-mask').length === 0);

    // =========================================================================
    // 4. 0-Cost Watch Toggle, Mark-Read (scroll preservation) & Leap Handoff
    // =========================================================================
    const callsBeforeUi = await page.evaluate(() => window.modelCallCount);
    const watchBtn = graph.locator('.cg-pulse-card[data-pulse-id="pulse_public_auction"] [data-act="pulse-watch"]');
    await watchBtn.click();
    assert.equal(await watchBtn.getAttribute('aria-pressed'), 'true', `${vp.key}: watch toggle did not set aria-pressed=true`);
    assert.equal(await graph.locator('.cg-pulse-card[data-pulse-id="pulse_public_auction"]').evaluate((el) => el.classList.contains('is-followed')), true);
    assert.equal(await page.evaluate(() => window.modelCallCount), callsBeforeUi, `${vp.key}: watch toggle fired model call!`);

    // Scroll .cg-pulses-wrap if scrollable, then mark pulse_circle_union read -> preserves scrollTop & 0 LLM calls
    const scrollBeforeRead = await graph.evaluate(() => {
      const wrap = document.querySelector('#canon-graph-panel .cg-pulses-wrap');
      if (!wrap) return { canScroll: false, top: 0 };
      if (wrap.scrollHeight > wrap.clientHeight + 24) {
        wrap.scrollTop = Math.min(80, wrap.scrollHeight - wrap.clientHeight);
        return { canScroll: true, top: wrap.scrollTop };
      }
      return { canScroll: false, top: wrap.scrollTop };
    });
    await graph.locator('.cg-pulse-card[data-pulse-id="pulse_circle_union"] [data-act="pulse-read"]').click();
    await page.waitForFunction(() => !document.querySelector('#canon-graph-panel .cg-pulse-card[data-pulse-id="pulse_circle_union"] [data-act="pulse-read"]'));
    assert.equal(await page.evaluate(() => window.engine.livingWorldUnreadCount()), 2, `${vp.key}: mark-read did not decrement unread to 2`);
    assert.equal(await page.evaluate(() => window.modelCallCount), callsBeforeUi, `${vp.key}: mark-read fired model call!`);
    if (scrollBeforeRead.canScroll) {
      const scrollAfterRead = await graph.evaluate(() => document.querySelector('#canon-graph-panel .cg-pulses-wrap')?.scrollTop ?? 0);
      assert.ok(scrollAfterRead > 0, `${vp.key}: mark-read reset scrollTop to 0 (before=${scrollBeforeRead.top}, after=${scrollAfterRead})`);
    }

    // Click 「⏩ 跳到预告时刻围观」 -> closes #canon-graph-panel BEFORE opening leap dialog with custom title + prefill, never auto-sends!
    await graph.locator('.cg-pulse-card[data-pulse-id="pulse_public_auction"] [data-act="pulse-jump"]').click();
    const modal = page.locator('.canon-modal');
    await modal.waitFor({ state: 'visible' });

    const handoffAudit = await page.evaluate(() => {
      const gp = document.getElementById('canon-graph-panel');
      const backdrop = document.querySelector('.canon-modal-backdrop');
      const m = document.querySelector('.canon-modal');
      return {
        graphHidden: !gp || getComputedStyle(gp).display === 'none',
        modalVisible: !!m && getComputedStyle(m).display !== 'none',
        backdropVisible: !!backdrop && getComputedStyle(backdrop).display !== 'none',
        title: m?.querySelector('h3')?.textContent?.trim() || '',
        toVal: m?.querySelector('.canon-leap-to')?.value || '',
        descVal: m?.querySelector('.canon-leap-desc')?.value || '',
        textareaVal: document.getElementById('send_textarea')?.value || '',
        sendClicks: window.__sendClicks,
      };
    });
    assert.equal(handoffAudit.graphHidden, true, `${vp.key}: Worldline was not closed before opening leap dialog`);
    assert.equal(handoffAudit.modalVisible && handoffAudit.backdropVisible, true, `${vp.key}: leap modal not visible`);
    assert.equal(handoffAudit.title, '时间跳跃 · 跳到预告时刻', `${vp.key}: leap handoff custom title mismatch: ${handoffAudit.title}`);
    assert.equal(handoffAudit.toVal, '2026-12-04 18:00', `${vp.key}: leap handoff .canon-leap-to mismatch: ${handoffAudit.toVal}`);
    assert.match(handoffAudit.descVal, /北码头夜航物资公开拍卖预告/, `${vp.key}: leap handoff .canon-leap-desc mismatch: ${handoffAudit.descVal}`);
    assert.equal(handoffAudit.sendClicks, 0, `${vp.key}: leap handoff auto-sent message!`);
    assert.equal(handoffAudit.textareaVal, '', `${vp.key}: leap handoff unexpectedly wrote textarea before confirm`);

    await shot(
      `${vp.key}-04-leap-handoff`,
      '.canon-modal',
      `${vp.key} 「跳到预告时刻围观」 leap modal handoff`,
      vp.key === '1440-dark' || vp.key === '1440-light' || vp.key === '390-mobile',
    );
    await modal.locator('[data-close]').click();
    assert.equal(await page.locator('.canon-modal').count(), 0, `${vp.key}: leap modal did not close`);

    // =========================================================================
    // 5. Explicit 「立即演化一拍」 (Success + Inline Error Banner, 0 Native Dialogs)
    // =========================================================================
    await page.evaluate(() => M18Harness.openGraph({ mode: 'current', panel: 'pulses' }));
    await graph.waitFor({ state: 'visible' });

    await graph.locator('.cg-pulses-evolve[data-act="pulse-evolve"]').click();
    await page.waitForFunction(() => !!document.querySelector('#canon-graph-panel .cg-pulse-card[data-pulse-id="pulse_evolved_bell"]'));
    assert.equal(await page.evaluate(() => window.engine.livingWorldUnreadCount()), 3, `${vp.key}: evolve did not add 1 unread pulse`);
    assert.doesNotMatch(await graph.locator('.cg-pulses-wrap').innerHTML(), /SECRET_EVOLVED_BELL_TOKEN_999/, `${vp.key}: evolved pulse leaked secret_truth in blind mode!`);

    // Simulate failure -> inline error banner, 0 native dialogs
    await page.evaluate(() => { window.__evolveMode = 'fail'; });
    await graph.locator('.cg-pulses-evolve[data-act="pulse-evolve"]').click();
    await graph.locator('.cg-pulses-banner[data-banner="error"]').waitFor({ state: 'visible' });
    assert.match(await graph.locator('.cg-pulses-banner[data-banner="error"]').innerText(), /演化失败|Simulated offline LLM failure/);
    await assertClean('#canon-graph-panel', `${vp.key}:evolve-error-banner`);
    await page.evaluate(() => { window.__evolveMode = 'ok'; });

    // =========================================================================
    // 6. Mode Sync (auto/manual/off), NSFW Global Silence, Overview HUD & Settings
    // =========================================================================
    const callsBeforeModes = await page.evaluate(() => window.modelCallCount);
    await graph.locator('.cg-pulses-mode-btn[data-lw-mode="manual"]').click();
    await page.waitForFunction(() => window.engine.livingWorldMode() === 'manual');
    assert.equal(await graph.locator('.cg-pulses-mode-btn[data-lw-mode="manual"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => window.modelCallCount), callsBeforeModes, `${vp.key}: mode switch fired model call`);

    // NSFW Global Silence check inside Worldline
    await page.evaluate(async () => {
      await window.engine.setNsfwMode(true);
      M18Harness.refreshUi();
    });
    await graph.locator('.cg-pulses-banner[data-banner="nsfw"]').waitFor({ state: 'visible' });
    assert.equal(await graph.locator('.cg-pulses-evolve').isDisabled(), true, `${vp.key}: NSFW did not disable evolve button`);
    assert.equal(await graph.locator('.cg-pulses-btn .cg-tab-dot').evaluate((el) => el.hidden), true, `${vp.key}: NSFW did not hide .cg-tab-dot`);

    await shot(
      `${vp.key}-05-pulses-nsfw`,
      '#canon-graph-panel',
      `${vp.key} Worldline 风闻 NSFW global silence banner`,
      vp.key === '1440-dark' || vp.key === '1440-light',
    );

    // Close Worldline, verify Hub quiet NSFW state & Overview hidden .co-pulse-wrap
    await graph.locator('[data-act="close"]').click();
    await page.locator('#canon-engine-top-button').click();
    await hub.waitFor({ state: 'visible' });
    assert.equal(await hub.locator('.ch-pulse-hint').evaluate((el) => el.classList.contains('is-quiet')), true, `${vp.key}: Hub .ch-pulse-hint not quiet in NSFW`);
    assert.match(await hub.locator('.ch-pulse-hint').innerText(), /NSFW/);

    // Turn on Overview HUD while still in NSFW -> .co-pulse-wrap MUST be hidden (0px height)
    await hub.locator('[data-act="overview-switch"]').click();
    await page.locator('#canon-engine-top-button').click();
    await page.locator('#ce-hub[open] [data-act="overview"]').click();
    const ov = page.locator('#ce-overview');
    await ov.waitFor({ state: 'visible' });

    const ovNsfwAudit = await ov.evaluate((el) => {
      const children = [...(el.querySelector('.co-scroll')?.children || [])];
      const clockIdx = children.findIndex((c) => c.classList.contains('co-clock'));
      const quickIdx = children.findIndex((c) => c.classList.contains('co-quick-bar'));
      const pulseIdx = children.findIndex((c) => c.classList.contains('co-pulse-wrap'));
      const wrap = el.querySelector('.co-pulse-wrap');
      return {
        clockIdx,
        quickIdx,
        pulseIdx,
        hidden: wrap?.hidden ?? null,
        height: wrap?.getBoundingClientRect().height ?? -1,
      };
    });
    assert.equal(ovNsfwAudit.quickIdx, ovNsfwAudit.clockIdx + 1, `${vp.key}: .co-quick-bar not immediately after .co-clock`);
    assert.equal(ovNsfwAudit.pulseIdx, ovNsfwAudit.quickIdx + 1, `${vp.key}: .co-pulse-wrap not strictly after .co-quick-bar`);
    assert.equal(ovNsfwAudit.hidden, true, `${vp.key}: Overview .co-pulse-wrap not hidden in NSFW`);
    assert.equal(ovNsfwAudit.height, 0, `${vp.key}: Overview .co-pulse-wrap height != 0 in NSFW`);

    // Turn NSFW OFF -> Overview .co-pulse-wrap becomes visible with '3 条新风闻'
    await page.evaluate(async () => {
      await window.engine.setNsfwMode(false);
      M18Harness.refreshUi();
    });
    await page.waitForFunction(() => {
      const w = document.querySelector('#ce-overview .co-pulse-wrap');
      return !!w && !w.hidden && w.getBoundingClientRect().height > 0;
    });
    assert.match(await ov.locator('.co-pulse-text').innerText(), /3\s*条新风闻/, `${vp.key}: Overview pill text mismatch`);

    // Test @container (max-width: 226px) cleanliness on desktop & mobile
    await shot(
      `${vp.key}-06-overview-pulse-pill`,
      '#ce-overview',
      `${vp.key} Overview HUD .co-pulse-wrap pill below .co-quick-bar`,
      vp.key === '1440-dark' || vp.key === '1440-light' || vp.key === '768-tablet' || vp.key === '320-narrow',
    );
    if (vp.key === '1440-dark') {
      // Explicitly verify narrow @container (max-width: 226px) renders cleanly with 0 overflow
      await ov.evaluate((el) => { el.style.width = '216px'; });
      await assertClean('#ce-overview', `${vp.key}:overview-container-216px`);
      await ov.evaluate((el) => { el.style.width = ''; });
    }

    // Clicking .co-pulse-pill deep-links directly to Worldline → 「风闻」
    await ov.locator('.co-pulse-pill[data-act="open-pulses"]').click();
    await graph.waitFor({ state: 'visible' });
    assert.equal(await graph.locator('.cg-pulses-btn[data-act="pulses"]').getAttribute('aria-pressed'), 'true', `${vp.key}: Overview pill did not open pulses tab`);

    // LW8 #6: Click .cg-pulse-dismiss 「忽略」 on unread pulse_evolved_bell (0 native dialogs, 0 LLM calls)
    // -> disappears immediately in blind mode & unread count decrements cleanly 3 -> 2 across Worldline, Overview & Hub!
    const callsBeforeDismiss = await page.evaluate(() => window.modelCallCount);
    await graph.locator('.cg-pulse-card[data-pulse-id="pulse_evolved_bell"] .cg-pulse-dismiss[data-act="pulse-dismiss"]').click();
    await page.waitForFunction(() => !document.querySelector('#canon-graph-panel .cg-pulse-card[data-pulse-id="pulse_evolved_bell"]'));
    assert.equal(await page.evaluate(() => window.engine.livingWorldUnreadCount()), 2, `${vp.key}: dismiss did not decrement unread count 3 -> 2`);
    assert.equal(await page.evaluate(() => window.modelCallCount), callsBeforeDismiss, `${vp.key}: dismiss fired unexpected model call`);
    assert.deepEqual(await page.evaluate(() => window.__nativeDialogs), [], `${vp.key}: dismiss triggered native dialog`);
    assert.equal(await graph.locator('.cg-pulses-btn .cg-tab-dot').evaluate((el) => el.hidden), false, `${vp.key}: .cg-tab-dot should remain visible with unread=2`);
    await page.waitForFunction(() => /2\s*条新风闻/.test(document.querySelector('#ce-overview .co-pulse-text')?.textContent || ''));
    assert.match(await ov.locator('.co-pulse-text').innerText(), /2\s*条新风闻/, `${vp.key}: Overview unread count did not decrement to 2 after dismiss`);

    // Verify dismissed pulse stays visible in spoiler mode (without .cg-pulse-dismiss) and hidden in blind mode
    await graph.locator('input.cg-spoil').check();
    await page.waitForFunction(() => !!document.querySelector('#canon-graph-panel .cg-pulse-card[data-pulse-id="pulse_evolved_bell"]'));
    assert.equal(await graph.locator('.cg-pulse-card[data-pulse-id="pulse_evolved_bell"] .cg-pulse-dismiss').count(), 0, `${vp.key}: dismissed pulse still showed dismiss button in spoiler mode`);
    await graph.locator('input.cg-spoil').uncheck();
    await page.waitForFunction(() => !document.querySelector('#canon-graph-panel .cg-pulse-card[data-pulse-id="pulse_evolved_bell"]'));

    // Verify Hub #ce-hub .ch-pulse-hint also synced to 2 unread, then deep-link back to Worldline
    await graph.locator('[data-act="close"]').click();
    await page.locator('#canon-engine-top-button').click();
    await hub.waitFor({ state: 'visible' });
    assert.match(await hub.locator('.ch-pulse-hint').innerText(), /风闻\s*·\s*2\s*条新动态/, `${vp.key}: Hub unread count did not sync to 2 after dismiss`);
    await hub.locator('.ch-pulse-hint[data-act="pulses"]').click();
    await graph.waitFor({ state: 'visible' });

    // Switch mode to 'off' -> off banner + disabled evolve + hidden dot + hidden Overview pill
    await graph.locator('.cg-pulses-mode-btn[data-lw-mode="off"]').click();
    await graph.locator('.cg-pulses-banner[data-banner="off"]').waitFor({ state: 'visible' });
    assert.equal(await graph.locator('.cg-pulses-evolve').isDisabled(), true, `${vp.key}: mode=off did not disable evolve`);
    assert.equal(await graph.locator('.cg-pulses-btn .cg-tab-dot').evaluate((el) => el.hidden), true, `${vp.key}: mode=off did not hide .cg-tab-dot`);
    assert.equal(await ov.locator('.co-pulse-wrap').evaluate((el) => el.hidden && el.getBoundingClientRect().height === 0), true, `${vp.key}: mode=off did not hide Overview pill`);

    // Switch mode back to 'auto' and test Mark-All-Read -> 0 unread hides dot & Overview pill
    await graph.locator('.cg-pulses-mode-btn[data-lw-mode="auto"]').click();
    await graph.locator('.cg-pulses-readall[data-act="pulse-read-all"]').waitFor({ state: 'visible' });
    await graph.locator('.cg-pulses-readall[data-act="pulse-read-all"]').click();
    await page.waitForFunction(() => window.engine.livingWorldUnreadCount() === 0);
    assert.equal(await graph.locator('.cg-pulses-btn .cg-tab-dot').evaluate((el) => el.hidden), true, `${vp.key}: 0 unread did not hide .cg-tab-dot`);
    assert.equal(await ov.locator('.co-pulse-wrap').evaluate((el) => el.hidden && el.getBoundingClientRect().height === 0), true, `${vp.key}: 0 unread did not hide Overview pill`);

    // Close Worldline & collapse Overview to inspect Settings dual selects
    await graph.locator('[data-act="close"]').click();
    await ov.locator('[data-hide]').click();

    // =========================================================================
    // 7. Settings Dual-Select Independence ([data-set="livingWorldMode"] vs [data-campaign-living-world])
    // =========================================================================
    const settingsRoot = page.locator('#canon-engine-settings');
    await settingsRoot.evaluate((el) => {
      for (const det of el.querySelectorAll('details')) det.open = true;
    });
    const campLwSel = settingsRoot.locator('select[data-campaign-living-world]');
    const defLwSel = settingsRoot.locator('select[data-set="livingWorldMode"]');
    await campLwSel.waitFor({ state: 'visible' });
    await defLwSel.waitFor({ state: 'visible' });
    assert.equal(await campLwSel.inputValue(), 'auto', `${vp.key}: settings campaign livingWorldMode not synced to auto`);
    assert.equal(await defLwSel.inputValue(), 'auto', `${vp.key}: settings default livingWorldMode not auto`);

    const savedBefore = await page.evaluate(() => window.savedSettingsCount);
    const callsBeforeSettings = await page.evaluate(() => window.modelCallCount);
    await defLwSel.selectOption('manual');
    assert.equal(await page.evaluate(() => window.settings().livingWorldMode), 'manual');
    assert.ok((await page.evaluate(() => window.savedSettingsCount)) > savedBefore, `${vp.key}: default livingWorldMode did not call saveSettingsDebounced`);
    assert.equal(await page.evaluate(() => window.engine.livingWorldMode()), 'auto', `${vp.key}: changing default livingWorldMode mutated active campaign!`);

    await campLwSel.selectOption('off');
    await page.waitForFunction(() => window.engine.livingWorldMode() === 'off');
    assert.equal(await page.evaluate(() => window.settings().livingWorldMode), 'manual', `${vp.key}: changing campaign livingWorldMode mutated global default!`);
    assert.equal(await page.evaluate(() => window.modelCallCount), callsBeforeSettings, `${vp.key}: settings selects fired model call!`);
    await assertClean('#canon-engine-settings', `${vp.key}:settings-living-world`);

    // =========================================================================
    // 8. 320px EN 7-Tab Bounds & Visual Audit
    // =========================================================================
    if (vp.key === '320-narrow') {
      await page.evaluate(async () => {
        await window.engine.setLivingWorldMode('auto');
        window.engine.campaign().livingWorld.prefs.readIds = [];
        window.settings().uiLang = 'en';
        M18Harness.setLang('en');
        M18Harness.refreshUi();
        M18Harness.openGraph({ mode: 'current', panel: 'pulses' });
      });
      await graph.waitFor({ state: 'visible' });

      const tabAuditEn = await graph.evaluate(() => {
        const bar = document.querySelector('#canon-graph-panel .cg-pages');
        const btns = [...(bar?.querySelectorAll('button') || [])];
        return {
          acts: btns.map((b) => b.dataset.act),
          labels: btns.map((b) => b.textContent?.trim()),
          scrollWidth: bar?.scrollWidth || 0,
          clientWidth: bar?.clientWidth || 0,
          btnRects: btns.map((b) => {
            const r = b.getBoundingClientRect();
            return { act: b.dataset.act, label: b.textContent?.trim(), left: r.left, right: r.right, width: r.width };
          }),
        };
      });
      assert.equal(tabAuditEn.acts.length, 7, '320px EN: expected 7 tabs');
      const pulseBtn = tabAuditEn.btnRects.find((b) => b.act === 'pulses');
      assert.equal(pulseBtn?.label, 'Pulse', `320px EN: expected Pulse label, got ${pulseBtn?.label}`);
      assert.ok(
        tabAuditEn.scrollWidth <= tabAuditEn.clientWidth + 1,
        `320px EN: .cg-pages overflowed (${tabAuditEn.scrollWidth} > ${tabAuditEn.clientWidth})`,
      );
      for (const r of tabAuditEn.btnRects) {
        assert.ok(r.left >= -0.5 && r.right <= 320.5, `320px EN: tab ${r.act} (${r.label}) out of bounds [0, 320]: ${JSON.stringify(r)}`);
      }
      // Verify EN expiry & dismiss copy wrap cleanly at 320px with zero overflow
      assert.match(await graph.locator('.cg-pulse-card[data-pulse-id="pulse_public_auction"] .cg-pulse-expiry').innerText(), /Valid until 12-13 09:30 \(~10d left\)/);
      assert.match(await graph.locator('.cg-pulse-card[data-pulse-id="pulse_circle_union"] .cg-pulse-expiry').innerText(), /Valid until 12-03 23:00 \(today\)/);
      assert.equal(await graph.locator('.cg-pulse-card[data-pulse-id="pulse_public_auction"] .cg-pulse-dismiss').innerText(), 'Dismiss');
      await shot('320-narrow-07-pulses-en-7tabs', '#canon-graph-panel', '320px EN Worldline 7-tab Pulse pane (.cg-pulse-expiry & Dismiss at 320px)');
    }

    // Final invariant check: #canon-engine-status buttons unchanged & 0 native dialogs
    const statusEnd = await page.evaluate(() => ({
      visibleIds: [...document.querySelectorAll('#canon-engine-status button:not(.canon-quick-pill)')]
        .filter((b) => getComputedStyle(b).display !== 'none' && b.getBoundingClientRect().width > 0)
        .map((b) => b.id || b.dataset.act || b.textContent?.trim()),
      dialogs: window.__nativeDialogs,
    }));
    assert.deepEqual(statusEnd.visibleIds, ['canon-engine-top-button'], `${vp.key}: status bar changed at end`);
    assert.deepEqual(statusEnd.dialogs, [], `${vp.key}: unexpected native dialogs: ${JSON.stringify(statusEnd.dialogs)}`);

    console.log(`[PASS] ${vp.key} (${vp.width}x${vp.height}, ${vp.theme}) — M18 Living World OK`);
    await page.close();
  }

  console.log(`\nALL ${VIEWPORTS.length} M18 VIEWPORT/THEME PASSES GREEN · screenshots=${capturedShots.length}`);
  for (const s of capturedShots) {
    console.log(`Screenshot: ${s.file} | ${s.desc}`);
  }
} finally {
  await browser.close();
}
