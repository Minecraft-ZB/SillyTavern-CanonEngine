// Offline Playwright multi-viewport & dark/light E2E + visual audit for WorldLoom M17:
// - Auto-Docking (openLeapDialog): blind anti-meta-spoiler, 60m proximity skip, spoilers reveal, pick/chip/fill, manual picker
// - 3-Tier Pacing: #ce-prompts (.cp-pacing + campaign() byte-invariance), #ce-hub (.ch-pacing + .ch-topic-hint),
//                  #ce-overview (.co-quick-bar), #canon-engine-settings, #canon-engine-status button count invariant
// - Topic-Block Inspector: decisions 3 sections, reason chips (强硬回绝 / 二次拒绝自动升级), blind anti-spoiler (•••),
//                          overview jump banner, contacts badge, 1-click unblock with 0 native confirm/prompt/alert
// Zero network, zero ST server, zero LLM calls. Writes ZERO files unless `--shots <abs-dir>` (or M17_SHOTS_DIR) is passed.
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
  if (process.env.M17_SHOTS_DIR) return resolve(process.env.M17_SHOTS_DIR);
  return '';
}

const SHOTS_DIR = parseShotsDir();
if (SHOTS_DIR) mkdirSync(SHOTS_DIR, { recursive: true });

const packText = readFileSync('examples/demo/demo.canon.json', 'utf8');

const harnessBundle = await build({
  stdin: {
    contents: `
      export {
        CanonEngine,
        DEFAULT_SETTINGS,
        DEFAULT_NARRATIVE_PACING,
        NARRATIVE_PACINGS,
        validatePackText,
        sha256,
        formatTick,
        fromTick,
      } from './src/core';
      export { StHost } from './src/hosts/sillytavern/st';
      export { mountUi, openLeapDialog, refreshUi } from './src/hosts/sillytavern/ui';
      export { accountSettings } from './src/hosts/sillytavern/settings';
    `,
    resolveDir: process.cwd(),
  },
  format: 'iife',
  globalName: 'M17Harness',
  bundle: true,
  write: false,
});

const LIGHT_THEME_CSS = `
  html.m17-light body { background: #eef1f6 !important; color: #181c26 !important; }
  html.m17-light #send_form { background: #ffffff !important; border-color: #cbd3e1 !important; }
  html.m17-light #send_textarea { background: #ffffff !important; color: #181c26 !important; border-color: #b6c0d4 !important; }
  html.m17-light :is(
    .canon-status,#canon-engine-settings,.canon-graph-panel,.canon-inspector,.ci-big,.canon-report,
    .canon-modal-backdrop,.canon-tip,#ce-guide,#ce-bridge,#ce-workshop,#ce-monitor,#ce-recall,
    #ce-overview,#ce-prompts,#ce-lore-manager,#ce-checkup,#ce-studio,#ce-atlas
  ) {
    --ce-bg:#f4f6fa; --ce-panel:#ffffff; --ce-card:#f7f9fc; --ce-raised:#ebeef5;
    --ce-line:#d3dae6; --ce-border:#b6c0d4; --ce-ink:#181c26; --ce-muted:#4d566b;
    --ce-accent:#4f46e5; --ce-on:#ffffff; --ce-selected:#e7e8fe; --ce-control:#ffffff;
    --ce-good:#0f766e; --ce-ok:#e0f4f0; --ce-bad:#b91c1c; --ce-error:#fde8e8; --ce-caution:#a16207;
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
    if (url === 'http://localhost/m17') {
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html>
<html lang="zh-CN" class="${theme === 'light' ? 'm17-light' : 'm17-dark'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <style>
    body { margin: 0; background: #141820; color: #eceef6; font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
    main#sheld { width: min(860px, calc(100vw - 24px)); margin: 14px auto 0 12px; min-height: 180px; }
    @media (max-width: 900px) { main#sheld { width: calc(100vw - 16px); margin: 8px auto 0; } }
    #send_form { padding: 8px; border: 1px solid #2b3344; border-radius: 10px; background: #1a202c; display: flex; flex-direction: column; gap: 6px; box-sizing: border-box; }
    #send_textarea { width: 100%; min-height: 54px; box-sizing: border-box; border-radius: 8px; border: 1px solid #384155; background: #12161f; color: #f4f5fa; padding: 8px; font: 14px/1.45 system-ui, sans-serif; }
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
    return route.fulfill({ json: {} });
  });

  await page.goto('http://localhost/m17');
  await page.addStyleTag({ path: 'style.css' });
  if (theme === 'light') {
    await page.addStyleTag({ content: LIGHT_THEME_CSS });
  }
  await page.addScriptTag({ content: harnessBundle.outputFiles[0].text });
  const realHash = await page.evaluate((p) => M17Harness.validatePackText(p).loaded.hash, packText);
  const scope = createHash('sha256')
    .update(JSON.stringify(['m17-chat', 's-m17', 'b-m17', realHash]))
    .digest('hex');
  await page.addScriptTag({
    content: `var __CANON_CHECKPOINT__=${JSON.stringify(scope)};\n${harnessBundle.outputFiles[0].text}`,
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
            '.canon-modal', '.canon-dock-card', '.canon-dock-head', '.canon-dock-meta', '.canon-dock-hint',
            '.canon-dock-actions', '.canon-dock-chips', '.canon-dock-chip',
            '.cp-pacing', '.cp-pacing-head', '.cp-pacing-grid', '.cp-pacing-card', '.cp-pacing-note',
            '.ch-pacing', '.ch-pacing-seg', '.ch-pacing-btn', '.ch-topic-hint',
            '.co-quick-bar', '.co-dock-btn', '.co-pacing-sel', '.co-scroll',
            '.ci-page', '.ci-scroll', '.ci-item', '.ci-item-binding', '.ci-binding-meta',
            '.ci-binding-actions', '.ci-jump-note', '.ci-sec-head', '.ci-tag-binding',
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
        // .ci-sec wraps a full-bleed sticky .ci-sec-h (margin:0 -12px into .ci-page padding:0 12px);
        // .ci-page and .ci-scroll themselves are strictly checked for real horizontal overflow.
        if (el.classList.contains('ci-sec')) continue;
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

async function seedM17Runtime(page) {
  await page.evaluate(async (pText) => {
    window.savedSettingsCount = 0;
    const context = (window.context = {
      currentUser: { handle: 'qa-m17' },
      chatMetadata: {},
      extensionSettings: { canonEngine: { ignoreFirstMessage: true, uiLang: 'zh' } },
      chat: [
        { name: 'Narrator', is_user: false, mes: '<content>清晨九点半，雾港码头潮声渐起，远处的钟楼传来微弱回响。</content>', extra: {} },
      ],
      characters: [{ name: '白帆港', avatar: 'Harbor.png', data: { extensions: { world: '白帆世界书' } } }],
      characterId: 0,
      mainApi: 'openai',
      getCurrentChatId: () => 'm17-chat',
      getChatCompletionModel: () => '离线测试模型',
      getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
      saveSettingsDebounced: () => { window.savedSettingsCount++; },
      ConnectionManagerRequestService: { getSupportedProfiles: () => [] },
    });
    window.SillyTavern = { getContext: () => context };
    window.fetch = async () => { throw new Error('Unexpected network request in offline M17 E2E'); };

    const host = (window.host = new M17Harness.StHost({}));
    host.save = async () => {
      const c = host.getCampaign();
      if (c) c.saveToken = 'sv-m17-' + Date.now();
    };
    host.lore.entries = async () => [];

    const engine = (window.engine = new M17Harness.CanonEngine(host));
    // Start at Day 1, 09:30 (tick = 1*1440 + 570 = 2010):
    // - demo event 'medic-ambush' ("Ambush of Mira") is at Day 1, 10:00 (tick 2040, delta=30m <= 60m -> proximity skipped!)
    // - seeded grudge by 'Shadow Broker' is at Day 1, 11:15 (tick 2115, delta=105m > 60m -> primary world_beat!)
    // - demo event 'council-broadcast' ("Council broadcast") is at Day 1, 12:00 (tick 2160, delta=150m -> pack world_beat!)
    const startTick = 1 * 1440 + 9 * 60 + 30;
    const grudgeTick = 1 * 1440 + 11 * 60 + 15;
    await engine.bind(pText, {
      mode: 'new',
      startTick,
      originDate: { y: 2026, m: 12, d: 2 }, // Day 1 => 2026-12-03
    });
    const c = engine.campaign();
    c.branchId = 'b-m17';
    c.sessionId = 's-m17';
    c.integration = { since: '1.96.0' };
    c.uiPreferences.spoilers = false;

    const pushManual = (record) => {
      (c.manualRecords ??= []).push({ afterMessageId: null, at: Date.now(), record });
    };

    // Runtime grudge holder + pending grudge at Day 1 14:30 (anti-meta-spoiler test)
    pushManual({
      recordId: 'rt-shadow-broker',
      kind: 'runtime_entity',
      storyTime: { lo: startTick, hi: startTick, precision: 'minute' },
      sourceRefs: [],
      factsSetOrUnset: [],
      eventOccurrenceIds: [],
      visibility: { mode: 'public', knower_ids: [] },
      summary: 'Introduced Shadow Broker',
      evidenceKind: 'direct',
      runtimeEntities: [
        { id: 'rt.person.shadow-broker', name: 'Shadow Broker', aliases: ['暗影掮客'], kind: 'person', description: 'Dock fixer' },
      ],
    });
    pushManual({
      recordId: 'ho-grudge-broker',
      kind: 'hostility',
      storyTime: { lo: startTick, hi: startTick, precision: 'minute' },
      sourceRefs: [],
      factsSetOrUnset: [],
      eventOccurrenceIds: [],
      visibility: { mode: 'public', knower_ids: [] },
      summary: 'Shadow Broker grudge',
      evidenceKind: 'direct',
      grudges: [
        { holder: 'rt.person.shadow-broker', why: '码头账目报复', quote: '暗影掮客记下了这笔账', comes: grudgeTick, source: 'play' },
      ],
    });

    // Unanswered contact (triggers .canon-dock-hint) + contact linked to medic-ambush (triggers contacts .ci-tag-binding)
    pushManual({
      recordId: 'ct-ambush-letter',
      kind: 'world_contact',
      storyTime: { lo: startTick - 10, hi: startTick - 10, precision: 'minute' },
      sourceRefs: [],
      factsSetOrUnset: [],
      eventOccurrenceIds: [],
      visibility: { mode: 'public', knower_ids: [] },
      summary: 'Contact about medic-ambush',
      evidenceKind: 'direct',
      contact: {
        scopeKind: 'event',
        scopeRef: 'medic-ambush',
        scopeLabel: 'Ambush of Mira',
        opportunityId: null,
        contactKind: 'request',
        actors: ['mira'],
        quote: '米拉派信使邀你去北码头同行。',
      },
    });
    pushManual({
      recordId: 'ct-open-harbor',
      kind: 'world_contact',
      storyTime: { lo: startTick - 5, hi: startTick - 5, precision: 'minute' },
      sourceRefs: [],
      factsSetOrUnset: [],
      eventOccurrenceIds: [],
      visibility: { mode: 'public', knower_ids: [] },
      summary: 'Open harbor invitation',
      evidenceKind: 'direct',
      contact: {
        scopeKind: 'storyline',
        scopeRef: 'lighthouse-watch',
        scopeLabel: '灯塔值夜邀请',
        opportunityId: null,
        contactKind: 'invitation',
        actors: ['mira'],
        quote: '今晚灯塔需要多一双眼睛，有空来搭把手吗？',
      },
    });

    const engRec = (id, off, engagement, msgId) => ({
      recordId: id,
      kind: 'engagement',
      storyTime: { lo: startTick - off, hi: startTick - off, precision: 'minute' },
      sourceRefs: msgId ? [{ messageId: msgId, variantId: 'v0', contentHash: 'h-' + msgId, spans: [] }] : [],
      factsSetOrUnset: [],
      eventOccurrenceIds: [],
      visibility: { mode: 'public', knower_ids: [] },
      summary: 'eng:' + id,
      evidenceKind: 'direct',
      engagement,
    });

    // Block 1: Strong dismissal on hidden pack event 'medic-ambush' -> '强硬回绝', masked as '•••' in blind mode
    pushManual(engRec('eng-strong-ambush', 8, {
      scopeKind: 'event',
      scopeRef: 'medic-ambush',
      scopeLabel: 'Ambush of Mira',
      stance: 'declined',
      quote: '我对北码头的麻烦毫无兴趣，以后别再找我了。',
      until: null,
      source: 'player_message',
    }, 'msg-strong-1'));

    // Block 2: Repeat rejection (2 distinct player messages) on storyline -> '二次拒绝自动升级' + rejectionCount=2
    pushManual(engRec('eng-rep-1', 7, {
      scopeKind: 'storyline',
      scopeRef: 'harbor-smuggling',
      scopeLabel: '港口走私线',
      stance: 'declined',
      quote: '走私船的活我今天不想碰。',
      until: null,
      source: 'player_message',
    }, 'msg-rep-1'));
    pushManual(engRec('eng-rep-2', 6, {
      scopeKind: 'storyline',
      scopeRef: 'harbor-smuggling',
      scopeLabel: '港口走私线',
      stance: 'declined',
      quote: '我都说过了，走私的事不参与。',
      until: null,
      source: 'player_message',
    }, 'msg-rep-2'));

    // Section 2: Timed deferral -> '暂缓的约定' (until Day 2 15:00 — NOTE: after Day 1 14:30 grudge so grudge stays primary!)
    pushManual(engRec('eng-deferred-tea', 4, {
      scopeKind: 'storyline',
      scopeRef: 'tea-visit',
      scopeLabel: '港口茶会约定',
      stance: 'deferred',
      quote: '明天下午三点再去喝茶。',
      until: 2 * 1440 + 15 * 60,
      source: 'player_message',
    }, 'msg-defer-1'));

    // Section 3: Soft non-binding decline -> '已重新开放 / 一般婉拒'
    pushManual(engRec('eng-soft-market', 3, {
      scopeKind: 'storyline',
      scopeRef: 'market-errand',
      scopeLabel: '集市采买差事',
      stance: 'declined',
      quote: '这次先算了。',
      until: null,
      source: 'player_message',
    }, 'msg-soft-1'));

    await engine.reconcile('m17-init', { allowModel: false });
    engine.status = { phase: 'idle' };
    c.recoveryState = { status: 'ok' };

    const settings = () => M17Harness.accountSettings(context.extensionSettings);
    settings().uiLang = 'zh';
    host.settings = settings;
    window.settings = settings;
    M17Harness.mountUi(engine, host, settings, () => null);
    window.__startTick = startTick;
    window.__grudgeTick = grudgeTick;
  }, packText);
}

const VIEWPORTS = [
  { key: '1440-dark', width: 1440, height: 900, theme: 'dark' },
  { key: '1440-light', width: 1440, height: 900, theme: 'light' },
  { key: '390-mobile', width: 390, height: 844, theme: 'dark' },
  { key: '320-narrow', width: 320, height: 568, theme: 'dark' },
];

const browser = await chromium.launch({ headless: true });

try {
  for (const vp of VIEWPORTS) {
    const { page, assertClean, shot } = await makePage(browser, vp);
    await seedM17Runtime(page);

    // =========================================================================
    // 0. Status bar button count invariant (must stay 1 visible non-quick-pill launcher; zero M17 buttons added)
    // =========================================================================
    const statusButtonAudit = await page.evaluate(() => {
      const root = document.getElementById('canon-engine-status');
      const btns = [...(root?.querySelectorAll('button:not(.canon-quick-pill)') || [])];
      const visible = btns.filter((b) => getComputedStyle(b).display !== 'none' && b.getBoundingClientRect().width > 0);
      const m17 = root?.querySelectorAll('[data-pacing], [data-dock-pick], [data-dock-fill], .co-dock-btn, .co-pacing-sel').length || 0;
      return { visibleIds: visible.map((b) => b.id || b.dataset.act || b.textContent?.trim()), m17 };
    });
    assert.deepEqual(statusButtonAudit.visibleIds, ['canon-engine-top-button'], `${vp.key}: #canon-engine-status visible buttons changed: ${JSON.stringify(statusButtonAudit)}`);
    assert.equal(statusButtonAudit.m17, 0, `${vp.key}: unexpected M17 controls in #canon-engine-status`);
    await assertClean('#canon-engine-status', `${vp.key}:status-bar`);

    // =========================================================================
    // 1. AUTO-DOCKING (openLeapDialog)
    //    - Blind anti-meta-spoiler + 60m proximity skip + currentActiveHint
    //    - spoilers=true reveals grudge holder & pack event title
    //    - [data-dock-pick], .canon-dock-chip, [data-dock-fill], manual picker
    // =========================================================================
    await page.evaluate(() => M17Harness.openLeapDialog());
    const modal = page.locator('.canon-modal');
    await modal.waitFor({ state: 'visible' });

    // Verify dock card renders ABOVE manual .canon-leap-to
    const dockAboveManual = await modal.evaluate((m) => {
      const card = m.querySelector('.canon-dock-card');
      const to = m.querySelector('.canon-leap-to');
      if (!card || !to) return false;
      return !!(card.compareDocumentPosition(to) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    assert.equal(dockAboveManual, true, `${vp.key}: .canon-dock-card must render above .canon-leap-to`);

    // Blind mode checks (spoilers=false)
    const dockTextBlind = await modal.locator('.canon-dock-card').innerText();
    const dockHtmlBlind = await modal.locator('.canon-dock-card').innerHTML();
    assert.equal(await modal.locator('.canon-dock-badge').innerText(), '下一处剧情活跃时段', `${vp.key}: blind badge mismatch`);
    assert.match(dockTextBlind, /推进至下一件有事发生的时段（具体内容保持悬念）/, `${vp.key}: blind reason mismatch`);
    assert.match(await modal.locator('.canon-dock-hint').innerText(), /未回应接触/, `${vp.key}: missing currentActiveHint`);
    // 60m proximity skip: medic-ambush at 10:00 (+30m) MUST be skipped -> primary is 11:15 (+1h 45m)
    assert.match(await modal.locator('.canon-dock-time').innerText(), /2026-12-03 11:15/, `${vp.key}: 60m proximity skip failed`);
    assert.doesNotMatch(dockHtmlBlind, /Ambush of Mira|Council broadcast|Harbor festival|Shadow Broker|暗影掮客|敌对|报复/, `${vp.key}: blind anti-meta-spoiler leak!`);

    await shot(`${vp.key}-01-leap-blind`, '.canon-modal', `${vp.key} Auto-Docking blind modal`);

    // [data-dock-pick] fills .canon-leap-to & updates preview without closing modal
    await modal.locator('[data-dock-pick]').click();
    assert.equal(await modal.locator('.canon-leap-to').inputValue(), '2026-12-03 11:15', `${vp.key}: dock pick value mismatch`);
    assert.match(await modal.locator('.canon-leap-check').innerText(), /2026-12-03 11:15/, `${vp.key}: dock pick preview mismatch`);
    assert.equal(await modal.locator('.canon-leap-ok').isDisabled(), false, `${vp.key}: dock pick should enable submit`);

    // .canon-dock-chip switches alternative tick & toggles .is-selected + aria-pressed
    const chips = modal.locator('.canon-dock-chip');
    const chipCount = await chips.count();
    assert.ok(chipCount >= 2, `${vp.key}: expected >=2 dock alternatives, got ${chipCount}`);
    const secondChipTick = Number(await chips.nth(1).getAttribute('data-dock-tick'));
    await chips.nth(1).click();
    assert.equal(await chips.nth(1).getAttribute('aria-pressed'), 'true', `${vp.key}: chip aria-pressed not true`);
    assert.equal(await chips.nth(1).evaluate((el) => el.classList.contains('is-selected')), true, `${vp.key}: chip .is-selected missing`);
    const pickedFromChip = await modal.locator('.canon-leap-to').inputValue();
    assert.ok(pickedFromChip.length >= 10 && pickedFromChip !== '2026-12-03 11:15', `${vp.key}: chip did not update .canon-leap-to`);
    assert.ok(secondChipTick > 0);

    // [data-dock-fill] inserts {{time_leap:...}} into #send_textarea & closes modal
    await page.locator('#send_textarea').fill('保留的草稿内容');
    await modal.locator('.canon-leap-desc').fill('整理码头补给');
    await modal.locator('[data-dock-fill]').click();
    assert.equal(await page.locator('.canon-modal').count(), 0, `${vp.key}: [data-dock-fill] did not close modal`);
    const filledBox = await page.locator('#send_textarea').inputValue();
    assert.equal(filledBox, '{{time_leap:2026-12-03 11:15}}\n整理码头补给\n保留的草稿内容', `${vp.key}: [data-dock-fill] textarea mismatch`);

    // spoilers=true reveals hidden grudge holder AND (when grudge removed) reveals hidden pack event title
    await page.evaluate(() => {
      window.engine.campaign().uiPreferences.spoilers = true;
      M17Harness.openLeapDialog();
    });
    await modal.waitFor({ state: 'visible' });
    assert.match(await modal.locator('.canon-dock-badge').innerText(), /Shadow Broker/, `${vp.key}: spoilers=true did not reveal grudge holder`);
    // Also select a chip and capture spoiler-mode screenshot on desktop themes
    await modal.locator('.canon-dock-chip').first().click();
    await shot(
      `${vp.key}-02-leap-spoilers`,
      '.canon-modal',
      `${vp.key} Auto-Docking spoilers=true with chip selected`,
      vp.key === '1440-dark' || vp.key === '1440-light',
    );

    // Manual picker flow still works cleanly
    await modal.locator('.canon-leap-to').fill('2026-12-05 10:00');
    await modal.locator('.canon-leap-desc').fill('手动指定跨越两日');
    assert.equal(await modal.locator('.canon-leap-ok').isDisabled(), false, `${vp.key}: manual picker ok disabled`);
    await modal.locator('.canon-leap-ok').click();
    assert.equal(await page.locator('.canon-modal').count(), 0, `${vp.key}: manual ok did not close modal`);
    assert.match(await page.locator('#send_textarea').inputValue(), /^\{\{time_leap:2026-12-05 10:00\}\}\n手动指定跨越两日/, `${vp.key}: manual picker textarea mismatch`);

    // Verify pack event title reveal when spoilers=true vs blind when spoilers=false (temporarily drop grudge + deferral)
    const packEventReveal = await page.evaluate(async () => {
      const c = window.engine.campaign();
      const saved = structuredClone(c.manualRecords);
      c.manualRecords = c.manualRecords.filter((x) => x.record.recordId !== 'ho-grudge-broker' && x.record.recordId !== 'eng-deferred-tea');
      await window.engine.reconcile('m17-pack-dock', { allowModel: false });
      const blind = window.engine.nextDock(false);
      const revealed = window.engine.nextDock(true);
      c.manualRecords = saved;
      c.uiPreferences.spoilers = false;
      await window.engine.reconcile('m17-restore', { allowModel: false });
      window.engine.status = { phase: 'idle' };
      c.recoveryState = { status: 'ok' };
      M17Harness.refreshUi();
      return { blind, revealed };
    });
    assert.equal(packEventReveal.blind.primary.label, '下一处剧情活跃时段', `${vp.key}: pack event blind label mismatch`);
    assert.match(packEventReveal.revealed.primary.label, /Council broadcast \[SOFT\]/, `${vp.key}: pack event spoilers=true did not reveal Council broadcast`);
    assert.ok(packEventReveal.blind.primary.deltaMin > 60, `${vp.key}: pack event deltaMin <= 60`);

    // =========================================================================
    // 2. 3-TIER PACING (#ce-prompts + #ce-hub + #ce-overview + #canon-engine-settings)
    // =========================================================================
    // 2A. Prompt Center (#ce-prompts)
    await page.locator('#canon-engine-top-button').click();
    await page.locator('#ce-hub[open] [data-act="prompts"]').click();
    const pc = page.locator('#ce-prompts');
    await pc.waitFor({ state: 'visible' });

    // Default episodic
    assert.equal(await pc.locator('.cp-pacing').isVisible(), true, `${vp.key}: .cp-pacing hidden on story tab`);
    assert.equal(await pc.locator('.cp-pacing-card[data-pacing="episodic"]').getAttribute('aria-checked'), 'true', `${vp.key}: default pacing not episodic`);
    assert.equal(
      await pc.locator('.cp-pacing-card[data-pacing="episodic"]').evaluate((el) => el.classList.contains('is-on')),
      true,
      `${vp.key}: episodic card missing .is-on`,
    );
    assert.match(await pc.locator('.cp-pacing-note').innerText(), /不会替玩家|红线|routine/i, `${vp.key}: .cp-pacing-note missing copy`);

    // Save promptBook without clicking pacing -> engine.campaign() MUST remain byte-identical!
    const campBeforePromptSave = await page.evaluate(() => JSON.stringify(window.engine.campaign()));
    await pc.locator('#cp-note').fill('M17 仅测试提示词保存不改存档。');
    await pc.locator('[data-cmd="save"]').click();
    await pc.locator('[data-cmd="yes"]').click();
    const campAfterPromptSave = await page.evaluate(() => JSON.stringify(window.engine.campaign()));
    assert.equal(campAfterPromptSave, campBeforePromptSave, `${vp.key}: saving promptBook mutated engine.campaign()!`);

    // Clicking 'chapter' updates .is-on + live preview + engine.pacing()
    const previewBefore = await pc.locator('pre').innerText();
    await pc.locator('.cp-pacing-card[data-pacing="chapter"]').click();
    await page.waitForFunction(() => window.engine.pacing() === 'chapter');
    assert.equal(await pc.locator('.cp-pacing-card[data-pacing="chapter"]').getAttribute('aria-checked'), 'true');
    assert.equal(await pc.locator('.cp-pacing-card[data-pacing="chapter"]').evaluate((el) => el.classList.contains('is-on')), true);
    const previewAfter = await pc.locator('pre').innerText();
    assert.notEqual(previewAfter, previewBefore, `${vp.key}: clicking chapter did not update live preview`);
    assert.match(previewAfter, /DIRECTOR PACING \(chapter/i, `${vp.key}: live preview missing chapter directive`);

    await shot(`${vp.key}-03-prompts-pacing`, '#ce-prompts', `${vp.key} Prompt Center 3-tier pacing`);

    // Close Prompt Center
    await pc.locator('[data-cmd="close"]').click();

    // 2B. Hub (#ce-hub) pacing bar + topic-block hint
    await page.locator('#canon-engine-top-button').click();
    const hub = page.locator('#ce-hub[open]');
    await hub.waitFor({ state: 'visible' });
    assert.equal(await hub.locator('.ch-pacing-btn[data-pacing="chapter"]').getAttribute('aria-pressed'), 'true', `${vp.key}: Hub pacing not synced to chapter`);
    assert.match(await hub.locator('.ch-topic-hint').innerText(), /已屏蔽\s*2\s*个话题/, `${vp.key}: Hub .ch-topic-hint missing blocked count 2`);

    await shot(`${vp.key}-04-hub-pacing-hint`, '#ce-hub', `${vp.key} Hub pacing bar & topic-block hint`);

    // Click 'slow' inside Hub -> updates in-place without closing Hub
    await hub.locator('.ch-pacing-btn[data-pacing="slow"]').click();
    await page.waitForFunction(() => window.engine.pacing() === 'slow');
    assert.equal(await hub.isVisible(), true, `${vp.key}: Hub closed unexpectedly on pacing switch`);
    assert.equal(await hub.locator('.ch-pacing-btn[data-pacing="slow"]').getAttribute('aria-pressed'), 'true');

    // Open Overview HUD via Hub
    await hub.locator('[data-act="overview-switch"]').click();
    // On mobile/narrow, overview opens in tab mode by default; open it via Hub 'overview' action
    await page.locator('#canon-engine-top-button').click();
    await page.locator('#ce-hub[open] [data-act="overview"]').click();

    // 2C. Overview HUD (.co-quick-bar)
    const ov = page.locator('#ce-overview');
    await ov.waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
      const el = document.querySelector('#ce-overview .co-pacing-sel');
      return !!el && el.value === 'slow';
    });
    const ovDockTitle = await ov.locator('.co-dock-btn').getAttribute('title');
    assert.doesNotMatch(ovDockTitle || '', /Ambush of Mira|Harbor festival|Shadow Broker/, `${vp.key}: Overview dock tooltip leaked spoiler`);

    await shot(`${vp.key}-05-overview-quickbar`, '#ce-overview', `${vp.key} Overview HUD .co-quick-bar`);

    // Change pacing in Overview HUD -> 'episodic'
    await ov.locator('.co-pacing-sel').selectOption('episodic');
    await page.waitForFunction(() => window.engine.pacing() === 'episodic');

    // Clicking .co-dock-btn opens Leap dialog cleanly
    await ov.locator('.co-dock-btn').click();
    await modal.waitFor({ state: 'visible' });
    await modal.locator('[data-close]').click();
    assert.equal(await page.locator('.canon-modal').count(), 0);

    // Collapse overview so Settings screenshot is unobstructed on narrow screens
    await ov.locator('[data-hide]').click();

    // 2D. Settings (#canon-engine-settings): default narrativePacing vs campaign pacing sync
    const settingsRoot = page.locator('#canon-engine-settings');
    // Open secChat and secModel details if collapsed
    await settingsRoot.evaluate((el) => {
      for (const det of el.querySelectorAll('details')) det.open = true;
    });
    const defSel = settingsRoot.locator('[data-set="narrativePacing"]');
    const campSel = settingsRoot.locator('[data-campaign-pacing]');
    await defSel.waitFor({ state: 'visible' });
    await campSel.waitFor({ state: 'visible' });
    assert.equal(await campSel.inputValue(), 'episodic', `${vp.key}: settings [data-campaign-pacing] not synced to episodic`);

    // Changing default pacing saves to settings WITHOUT changing current campaign pacing
    const savedBefore = await page.evaluate(() => window.savedSettingsCount);
    await defSel.selectOption('chapter');
    assert.equal(await page.evaluate(() => window.settings().narrativePacing), 'chapter');
    assert.ok((await page.evaluate(() => window.savedSettingsCount)) > savedBefore, `${vp.key}: default pacing did not call saveSettingsDebounced`);
    assert.equal(await page.evaluate(() => window.engine.pacing()), 'episodic', `${vp.key}: changing default pacing mutated active campaign!`);

    // Changing campaign pacing updates engine.pacing()
    await campSel.selectOption('slow');
    await page.waitForFunction(() => window.engine.pacing() === 'slow');
    await defSel.scrollIntoViewIfNeeded();
    await shot(
      `${vp.key}-06-settings-pacing`,
      '#canon-engine-settings',
      `${vp.key} Settings default & campaign pacing selects`,
      vp.key === '1440-dark' || vp.key === '1440-light' || vp.key === '320-narrow',
    );

    // Confirm #canon-engine-status visible launcher count still unchanged
    const statusVisibleEnd = await page.evaluate(() =>
      [...document.querySelectorAll('#canon-engine-status button:not(.canon-quick-pill)')]
        .filter((b) => getComputedStyle(b).display !== 'none' && b.getBoundingClientRect().width > 0)
        .map((b) => b.id || b.dataset.act || b.textContent?.trim())
    );
    assert.deepEqual(statusVisibleEnd, ['canon-engine-top-button'], `${vp.key}: status bar buttons changed: ${JSON.stringify(statusVisibleEnd)}`);

    // =========================================================================
    // 3. TOPIC-BLOCK INSPECTOR (#canon-inspector)
    //    - Hub .ch-topic-hint jump -> decisions tab
    //    - Badge .ci-badge.ci-warn, overview .ci-jump-note jump
    //    - Section 1 [data-sec="blocked"] .ci-item-binding, trigger chips, blind ••• masking
    //    - contacts .ci-tag-binding badge
    //    - 1-click [data-act="ni-reopen-topic"] unblocks immediately, 0 native dialogs
    // =========================================================================
    await page.locator('#canon-engine-top-button').click();
    await page.locator('#ce-hub[open] .ch-topic-hint').click();
    const insp = page.locator('#canon-inspector');
    await insp.waitFor({ state: 'visible' });

    // Confirm opened directly on decisions tab with warning badge = 2
    assert.equal(await insp.locator('[data-tab="decisions"].ci-on').count(), 1, `${vp.key}: Hub topic-hint did not open decisions tab`);
    assert.equal(await insp.locator('[data-tab="decisions"] .ci-badge.ci-warn').innerText(), '2', `${vp.key}: decisions badge != 2`);

    // Check 3 sections exist cleanly
    assert.equal(await insp.locator('[data-sec="blocked"]').count(), 1, `${vp.key}: missing [data-sec="blocked"]`);
    assert.equal(await insp.locator('[data-sec="deferred"]').count(), 1, `${vp.key}: missing [data-sec="deferred"]`);
    assert.equal(await insp.locator('[data-sec="other"]').count(), 1, `${vp.key}: missing [data-sec="other"]`);

    const blockedItems = insp.locator('[data-sec="blocked"] .ci-item-binding');
    assert.equal(await blockedItems.count(), 2, `${vp.key}: expected 2 .ci-item-binding cards`);
    const blockedTextBlind = await insp.locator('[data-sec="blocked"]').innerText();
    assert.match(blockedTextBlind, /强硬回绝/, `${vp.key}: missing 强硬回绝 reason chip`);
    assert.match(blockedTextBlind, /二次拒绝自动升级/, `${vp.key}: missing 二次拒绝自动升级 reason chip`);
    assert.match(blockedTextBlind, /已拒\s*2\s*次/, `${vp.key}: missing rejectionCount badge`);
    assert.match(blockedTextBlind, /•••/, `${vp.key}: hidden event topic not masked with •••`);
    assert.doesNotMatch(blockedTextBlind, /Ambush of Mira/, `${vp.key}: blind Inspector leaked hidden event title!`);

    // Readability guard: .ci-binding-meta nested .ci-meta & .ci-chip must not double-shrink (<11px) or double-fade
    const metaMetrics = await insp.evaluate(() => {
      const m = document.querySelector('#canon-inspector .ci-binding-meta .ci-meta');
      const ch = document.querySelector('#canon-inspector .ci-binding-meta .ci-chip');
      return {
        metaFont: m ? parseFloat(getComputedStyle(m).fontSize) : 0,
        metaOpacity: m ? parseFloat(getComputedStyle(m).opacity) : 0,
        chipFont: ch ? parseFloat(getComputedStyle(ch).fontSize) : 0,
        chipOpacity: ch ? parseFloat(getComputedStyle(ch).opacity) : 0,
      };
    });
    assert.ok(metaMetrics.metaFont >= 11.5 && metaMetrics.metaOpacity >= 0.95, `${vp.key}: .ci-binding-meta .ci-meta readability regression: ${JSON.stringify(metaMetrics)}`);
    assert.ok(metaMetrics.chipFont >= 11 && metaMetrics.chipOpacity >= 0.95, `${vp.key}: .ci-binding-meta .ci-chip readability regression: ${JSON.stringify(metaMetrics)}`);

    await shot(`${vp.key}-07-inspector-decisions-blind`, '#canon-inspector', `${vp.key} Inspector decisions 3-section topic blocks (blind)`);

    // Toggle spoilers ON -> reveals Ambush of Mira, then toggle OFF -> re-masks
    await insp.locator('input[data-act="spoilers"]').check();
    assert.match(await insp.locator('[data-sec="blocked"]').innerText(), /Ambush of Mira/, `${vp.key}: spoilers=true did not reveal event title`);
    await insp.locator('input[data-act="spoilers"]').uncheck();
    assert.doesNotMatch(await insp.locator('[data-sec="blocked"]').innerText(), /Ambush of Mira/, `${vp.key}: spoilers=false failed to re-mask`);

    // Switch to overview tab -> verify .ci-jump-note banner & jump back to decisions
    const switchInspectorTab = async (tabId) => {
      const chooser = insp.locator('.ci-chooser');
      if (await chooser.isVisible()) {
        await chooser.selectOption(tabId);
      } else {
        await insp.locator(`.ci-nav-i[data-tab="${tabId}"]`).click();
      }
    };
    await switchInspectorTab('overview');
    const jumpNote = insp.locator('.ci-jump-note[data-topic-blocks="2"]');
    await jumpNote.waitFor({ state: 'visible' });
    await shot(
      `${vp.key}-08-inspector-overview`,
      '#canon-inspector',
      `${vp.key} Inspector overview topic-block jump banner`,
      vp.key === '1440-light' || vp.key === '320-narrow',
    );
    await jumpNote.locator('[data-tab="decisions"]').click();
    assert.equal(await insp.locator('[data-sec="blocked"] .ci-item-binding').count(), 2, `${vp.key}: overview jump-note did not switch to decisions`);

    // Switch to contacts tab -> verify .ci-tag-binding badge
    await switchInspectorTab('contacts');
    assert.ok((await insp.locator('.ci-tag-binding').count()) >= 1, `${vp.key}: contacts missing .ci-tag-binding badge`);
    assert.ok((await insp.locator('[data-act="ni-reopen-topic"]').count()) >= 1, `${vp.key}: contacts missing 1-click unblock button`);
    await insp.locator('.ci-tag-binding').first().scrollIntoViewIfNeeded();
    await shot(
      `${vp.key}-09-inspector-contacts`,
      '#canon-inspector',
      `${vp.key} Inspector contacts .ci-tag-binding badge`,
      vp.key === '1440-dark' || vp.key === '390-mobile',
    );

    // Go back to decisions -> 1-click unblock first topic, then second topic (even with an uninterpreted greeting & 0 LLM calls, 0 native dialogs!)
    await switchInspectorTab('decisions');
    await insp.locator('[data-sec="blocked"] [data-act="ni-reopen-topic"]').first().click();
    await page.waitForFunction(() => document.querySelectorAll('#canon-inspector [data-sec="blocked"] .ci-item-binding').length === 1);
    assert.equal(await insp.locator('[data-tab="decisions"] .ci-badge.ci-warn').innerText(), '1');

    // Disable ignoreFirstMessage to simulate an uninterpreted greeting and verify 1-click unblock stays 0-cost offline!
    await page.evaluate(() => {
      window.context.extensionSettings.canonEngine.ignoreFirstMessage = false;
    });
    await insp.locator('[data-sec="blocked"] [data-act="ni-reopen-topic"]').first().click();
    await page.waitForFunction(() => document.querySelectorAll('#canon-inspector [data-sec="blocked"]').length === 0);
    assert.equal(await insp.locator('[data-tab="decisions"] .ci-badge.ci-warn').count(), 0);
    await assertClean('#canon-inspector', `${vp.key}:inspector-after-unblock`);

    // Final check: zero native dialogs across entire pass
    const dialogs = await page.evaluate(() => window.__nativeDialogs);
    assert.deepEqual(dialogs, [], `${vp.key}: unexpected native dialogs: ${JSON.stringify(dialogs)}`);

    console.log(`[PASS] ${vp.key} (${vp.width}x${vp.height}, ${vp.theme}) — Auto-Docking, 3-Tier Pacing, Topic-Block Inspector OK`);
    await page.close();
  }

  console.log(`\nALL ${VIEWPORTS.length} M17 VIEWPORT/THEME PASSES GREEN · screenshots=${capturedShots.length}`);
  for (const s of capturedShots) {
    console.log(`Screenshot: ${s.file} | ${s.desc}`);
  }
} finally {
  await browser.close();
}
