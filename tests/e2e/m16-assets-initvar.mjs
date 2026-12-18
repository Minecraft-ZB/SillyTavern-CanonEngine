// Offline Playwright E2E + multi-viewport visual audit for M16 (InitVar + Complex Assets).
// Zero live requests, zero paid LLM calls, zero untracked files by default.
// Pass `--shots <abs-dir>` or `M16_SHOTS_DIR=<abs-dir>` to capture PNG screenshots.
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
  if (process.env.M16_SHOTS_DIR) return resolve(process.env.M16_SHOTS_DIR);
  return '';
}

const SHOTS_DIR = parseShotsDir();
if (SHOTS_DIR) mkdirSync(SHOTS_DIR, { recursive: true });

const packText = readFileSync('examples/demo/demo.canon.json', 'utf8');

const harnessBundle = await build({
  stdin: {
    contents: `
      export { searchRows } from './src/v2/search-index';
      export { assetRows, assetState, sha256, CanonEngine, DEFAULT_SETTINGS, validatePackText } from './src/core';
      export { StHost } from './src/hosts/sillytavern/st';
      export { openAtlas } from './src/hosts/sillytavern/atlas-ui';
      export { openWorkshop, leaveWorkshop } from './src/hosts/sillytavern/workshop';
      export { mountOverview } from './src/hosts/sillytavern/overview';
      export { accountSettings } from './src/hosts/sillytavern/settings';
      export { emptyWorld } from './src/hosts/sillytavern/world-draft';
    `,
    resolveDir: process.cwd(),
  },
  format: 'iife',
  globalName: 'M16Desk',
  bundle: true,
  write: false,
});

const TERMS_200 = (
  '本笔借贷以北岸仓库地契作担保，按月于朔日分期偿还本金，每期不得低于约定额度；逾期按日计息千分之三，若提前结清免收违约金，任何展期或核销须经双方当面立据并盖公证印记，不可单方面变更还款币种与交付地点。' +
  '借款人须保证抵押仓储完好无损并按季向公证行呈报库存清单，若遇风暴封港等不可抗力可书面申请顺延十五日，顺延期内按原利率折半计息，最终解释权以港务商会公证底本为准，本条款自双方签署之时起正式生效并归档留存。'
).slice(0, 200);
assert.equal(TERMS_200.length, 200, 'TERMS_200 must be exactly 200 chars');

const capturedShots = [];

async function makePage(browser, viewport) {
  const page = await browser.newPage({
    viewport,
    isMobile: viewport.width < 1000,
    hasTouch: viewport.width < 1000,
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
    if (url.endsWith('/world-info.js')) {
      return route.fulfill({
        contentType: 'text/javascript',
        body: 'export const world_info={charLore:[]},selected_world_info=[];',
      });
    }
    if (url.endsWith('.js')) {
      return route.fulfill({ contentType: 'text/javascript', body: 'export {}' });
    }
    if (url === 'http://localhost/m16') {
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <style>
    body { margin: 0; background: #141820; color: #eceef6; font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
    main#sheld { width: min(920px, calc(100vw - 36px)); margin: 20px 0 0 24px; min-height: 240px; }
    #send_form { height: 64px; border: 1px solid #2b3344; border-radius: 10px; background: #1a202c; }
    #extensions_settings { max-width: 420px; margin: 16px; }
  </style>
</head>
<body>
  <main id="sheld"><div id="send_form"></div></main>
  <div id="extensions_settings"></div>
</body>
</html>`,
      });
    }
    if (url.endsWith('/api/plugins/canon-memory/search')) {
      return route.fulfill({
        json: { scope: 'm16', revision: 1, count: 0, hits: [], proof: '', assetCount: 0, assetProof: '' },
      });
    }
    return route.fulfill({ json: {} });
  });

  await page.goto('http://localhost/m16');
  await page.addStyleTag({ path: 'style.css' });
  const scope = createHash('sha256')
    .update(JSON.stringify(['m16-chat', 's1', 'b1', createHash('sha256').update(packText).digest('hex')]))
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
      if (!root) return { missing: true, overflows: [], nativeDialogs: window.__nativeDialogs || [] };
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
          'header,footer,main,nav,section,article,aside,form,.pane,.scroll,.dock,.grid,.tabs,.ws-row,#at-list,.as-root,.as-layout,.as-scroll,.as-holds,.as-hold-card,.as-initvar-panel,.as-mode-toggle,.as-terms,.co-scroll,.co-holds,.co-debts,.co-hold-row,.co-debt-terms,button',
        ),
      ];
      const seen = new Set();
      const overflows = [];
      for (const el of nodes) {
        if (seen.has(el) || !isVisible(el)) continue;
        seen.add(el);
        const closed = el.closest('details:not([open])');
        if (closed && !el.closest('summary')) continue;
        if (el.clientWidth > 0 && el.scrollWidth - el.clientWidth > 2) {
          overflows.push({
            tag: el.tagName.toLowerCase(),
            id: el.id || '',
            cls: typeof el.className === 'string' ? el.className.slice(0, 60) : '',
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
            diff: el.scrollWidth - el.clientWidth,
          });
        }
      }
      const docOverflow = document.documentElement.scrollWidth - window.innerWidth;
      if (docOverflow > 2) {
        overflows.push({ tag: 'html', id: '', cls: '', scrollWidth: document.documentElement.scrollWidth, clientWidth: window.innerWidth, diff: docOverflow });
      }
      return { missing: false, overflows, nativeDialogs: (window.__nativeDialogs || []).slice() };
    }, rootSelector);

    assert.equal(audit.missing, false, `${label}: missing root ${rootSelector}`);
    assert.deepEqual(audit.nativeDialogs, [], `${label}: native dialog triggered`);
    assert.deepEqual(audit.overflows, [], `${label} (${vp.width}x${vp.height}): horizontal overflow > 2px: ${JSON.stringify(audit.overflows)}`);
    assert.deepEqual(pageErrors, [], `${label}: pageerror: ${pageErrors.join(' | ')}`);
    assert.deepEqual(consoleErrors, [], `${label}: console.error: ${consoleErrors.join(' | ')}`);
  }

  async function shot(name, rootSelector, desc) {
    await assertClean(rootSelector, name);
    if (!SHOTS_DIR) return;
    const file = join(SHOTS_DIR, `${name}.png`);
    await page.screenshot({ path: file, fullPage: false });
    capturedShots.push({ file, desc });
  }

  return { page, pageErrors, consoleErrors, assertClean, shot };
}

async function setupWorkshopRuntime(page, { worldEntries = [], bridge = null, initialOps = [], mockAi = null } = {}) {
  const realHash = await page.evaluate((p) => M16Desk.validatePackText(p).loaded.hash, packText);
  const scope = createHash('sha256').update(JSON.stringify(['m16-chat', 's1', 'b1', realHash])).digest('hex');
  await page.addScriptTag({
    content: `var __CANON_CHECKPOINT__=${JSON.stringify(scope)};\n${harnessBundle.outputFiles[0].text}`,
  });

  await page.evaluate(
    async ({ p, worldEntries, bridge, initialOps, mockAiKind }) => {
      window.__aiCalls = 0;
      const context = (window.context = {
        currentUser: { handle: 'qa-m16' },
        chatMetadata: {},
        extensionSettings: { canonEngine: { ignoreFirstMessage: true, uiLang: 'zh' } },
        chat: [
          { name: 'Narrator', is_user: false, mes: '清晨雾港钟声响起，你在码头核对行囊与银钱往来。', extra: {} },
        ],
        characters: [{ name: '白帆港', avatar: 'SailPort.png', data: { extensions: { world: '白帆世界书' } } }],
        characterId: 0,
        mainApi: 'openai',
        getCurrentChatId: () => 'm16-chat',
        getChatCompletionModel: () => '离线测试模型',
        getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
        saveSettingsDebounced: () => {},
        ConnectionManagerRequestService: { getSupportedProfiles: () => [] },
        loadWorldInfo: async () => {
          const entries = {};
          for (const e of worldEntries) entries[String(e.uid)] = { ...e };
          return { entries };
        },
        generateTaskSenders: {
          sendOpenAIRequest: async (_kind, prompt) => {
            window.__aiCalls++;
            if (mockAiKind !== 'm16_proposal') {
              throw new Error('Unexpected LLM call when 0-cost operation was expected');
            }
            const c = window.engine.campaign();
            const st = M16Desk.assetState(c);
            const playerAcc = st.accounts.find((a) => a.owner === window.__playerId);
            const npcAcc = st.accounts.find((a) => a.owner === window.__npcId);
            const item = st.items.find((i) => i.owner === window.__playerId);
            // assetInquiry already preloads 'assets' into chain[0]; return the proposal directly.
            const openMoneyHold = st.holds.find((h) => h.kind === 'money' && h.status === 'open');
            const openItemHold = st.holds.find((h) => h.kind === 'item' && h.status === 'open');
            const openDebt = st.debts.find((d) => d.remaining > 0);
            const ops = [
              { op: 'hold_money', account: playerAcc.id, amount: '15', dest: npcAcc.id, reason: 'AI提议定金', note: '#0' },
              { op: 'hold_item', item: item.id, count: 1, counterparty: '港口驿站', reason: 'AI提议寄送', note: '#0' },
              { op: 'settle_hold', hold: openMoneyHold.id, reason: '已签收', note: '#0' },
              { op: 'cancel_hold', hold: openItemHold.id, reason: '拒收退件', note: '#0' },
              { op: 'borrow', account: playerAcc.id, amount: '40', counterparty: '海港银号', terms: '月息3%，月底结清', mode: 'existing', note: '#0' },
              { op: 'loan', account: playerAcc.id, amount: '25', counterparty: '远航商队', terms: '返航后七日内归还', mode: 'disburse', note: '#0' },
              { op: 'forgive', debt: openDebt.id, amount: '10', reason: '老客减免', note: '#0' },
            ];
            return {
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      answer: '已核对本局资金与物品暂扣、外部借贷及核销事项，共整理 7 笔资产提案供预演确认。',
                      edits: [{ id: 'assets', field: '操作', before: '', after: ops, why: 'M16 复杂资产 AI 综合提案' }],
                    }),
                  },
                },
              ],
              usage: { prompt_tokens: 120, completion_tokens: 180 },
            };
          },
        },
        eventTypes: new Proxy({}, { get: (_, k) => k }),
        eventSource: { on() {}, makeFirst() {}, removeListener() {} },
      });
      window.SillyTavern = { getContext: () => context };

      const host = (window.host = new M16Desk.StHost({}));
      host.save = async () => {
        host.getCampaign().saveToken = 'sv-m16';
      };
      host.verifySaved = async () => ({ ok: true });
      host.lore.entries = async () => [];
      window.__bridge = bridge;
      host.cardBridge = () => window.__bridge || undefined;

      window.fetch = async (url, opts) => {
        if (url === '/api/plugins/canon-memory/search') {
          const { scope } = JSON.parse(opts.body);
          const c = window.engine.campaign();
          const events = M16Desk.searchRows(c.ledgerRecords);
          const rows = M16Desk.assetRows(c);
          return Response.json({
            scope,
            revision: c.revision,
            count: events.length,
            hits: [],
            proof: M16Desk.sha256(JSON.stringify(events)),
            assetCount: rows.length,
            assetProof: M16Desk.sha256(JSON.stringify(rows)),
          });
        }
        return Response.json({});
      };

      const engine = (window.engine = new M16Desk.CanonEngine(host));
      await engine.bind(p, { mode: 'new', startTick: 2010 });
      const camp = engine.campaign();
      camp.sessionId = 's1';
      camp.branchId = 'b1';
      camp.binding.originDate = { y: 2026, m: 5, d: 1 };
      const playerId = 'rt.player.linwan';
      const npcId = 'mira';
      camp.bootstrapRecords.push({
        recordId: 'seed_player_m16',
        kind: 'persona_seed',
        summary: '玩家角色林晚登船抵达雾港',
        storyTime: { lo: 2010, hi: 2010, precision: 'minute' },
        sourceRefs: [],
        factsSetOrUnset: [],
        eventOccurrenceIds: [],
        visibility: { mode: 'public', knower_ids: [] },
        evidenceKind: 'direct',
        runtimeEntities: [
          { id: playerId, name: '林晚', kind: 'person', description: '航海测绘师', aliases: ['晚哥'] },
        ],
      });
      camp.playerProfiles = [
        {
          rev: 1,
          at: Date.now(),
          profile: {
            playerId,
            personaName: '林晚',
            personaText: '航海测绘师林晚',
            summary: '航海测绘师',
            publicIdentity: '测绘师',
            voice: '冷静务实',
            defenses: '',
            resources: [],
            goals: [],
            notSuited: [],
            affiliations: [],
            places: [],
            roles: [],
            knowers: [],
            relationships: [],
          },
        },
      ];
      await engine.reconcile('m16-chat', { allowModel: false });
      window.__playerId = playerId;
      window.__npcId = npcId;

      if (initialOps.length) {
        const anchor = camp.manifest.at(-1);
        camp.assetJournal = initialOps.map((ops, idx) => ({
          id: `init${idx}`,
          at: idx + 1,
          anchor,
          ops: ops.map((o) => {
            const copy = { ...o };
            if (copy.owner === '__PLAYER__') copy.owner = playerId;
            if (copy.owner === '__NPC__') copy.owner = npcId;
            if (copy.target === '__PLAYER__') copy.target = playerId;
            if (copy.target === '__NPC__') copy.target = npcId;
            return copy;
          }),
        }));
      }

      window.openDesk = (startAssets = true, target) => {
        M16Desk.leaveWorkshop();
        M16Desk.openWorkshop(host, engine, () => M16Desk.DEFAULT_SETTINGS, startAssets, target);
      };
    },
    { p: packText, worldEntries, bridge, initialOps, mockAiKind: mockAi },
  );
}

async function waitCommitAndClick(page, label = '确认记账') {
  const btn = page.locator('#ce-workshop [data-review] [data-act="commit"]');
  await btn.waitFor({ state: 'visible' });
  await page.waitForSelector('#ce-workshop [data-review] [data-act="commit"]:enabled');
  if (label) {
    assert.match(await btn.innerText(), new RegExp(label));
  }
  await btn.click();
  await page.locator('#ce-workshop .hint').filter({ hasText: /已记账|已撤销|已确认写入/ }).waitFor();
}

const browser = await chromium.launch();

try {
  // =========================================================================
  // SCENARIO 1: Atlas #at-extract-initvar default OFF -> ON (1440x900 & 390x844)
  // =========================================================================
  {
    const { page, shot, assertClean } = await makePage(browser, { width: 1440, height: 900 });
    try {
      await page.evaluate(() => {
        window.__atlasCalls = 0;
        const context = (window.context = {
          currentUser: { handle: 'qa-m16' },
          chatMetadata: {},
          chat: [],
          extensionSettings: { canonEngine: { uiLang: 'zh' } },
          characters: [{ name: '白帆港', avatar: 'SailPort.png', data: { extensions: { world: '白帆世界书' } } }],
          characterId: 0,
          mainApi: 'openai',
          getCurrentChatId: () => '',
          getChatCompletionModel: () => '离线测试模型',
          getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
          saveSettingsDebounced: () => {},
          ConnectionManagerRequestService: { getSupportedProfiles: () => [] },
          loadWorldInfo: async () => ({
            entries: {
              '1': { uid: 1, comment: '地点 · 白帆港北岸', key: ['白帆港'], content: '白帆港北岸矗立着古老的石造灯塔，常年不冻。' },
              '2': { uid: 2, comment: '人物 · 守塔人阿久', key: ['阿久'], content: '阿久每逢浓雾夜都会登上灯塔点燃主灯。' },
              '3': {
                uid: 3,
                comment: '[InitVar] 世界初始变量',
                key: ['初始'],
                disable: true,
                content: `<initvar>
世界:
  当前地点: 白帆港
  核心势力: 白帆航海议会
  航行禁忌: 浓雾封港时商船须申请护航
玩家:
  姓名: "{{user}}"
  身份: 航海测绘师
  hp: 100
  好感度: 0
</initvar>`,
              },
              '4': {
                uid: 4,
                comment: '规则 · 银铃航道',
                key: ['银铃'],
                content: '银铃是雾港船只辨认暗礁的信物。\n<initvar>{"规则":{"银铃禁忌":"银铃一旦碰水就会失去共鸣"}}</initvar>',
              },
            },
          }),
          generateTaskSenders: {
            sendOpenAIRequest: async () => {
              window.__atlasCalls++;
              throw new Error('Scenario 1 must make 0 LLM calls');
            },
          },
          eventTypes: new Proxy({}, { get: (_, k) => k }),
          eventSource: { on() {}, makeFirst() {}, removeListener() {} },
        });
        window.SillyTavern = { getContext: () => context };
        const host = new M16Desk.StHost({});
        const engine = new M16Desk.CanonEngine(host);
        void M16Desk.openAtlas(host, engine, () => {});
      });

      const a = page.locator('#ce-atlas');
      await a.waitFor();
      await a.locator('footer').getByText(/扫描完成/).waitFor();

      // Default OFF assertions
      const toggle = a.locator('#at-extract-initvar');
      assert.equal(await toggle.isChecked(), false, 'Scenario 1: #at-extract-initvar must default OFF');
      await a.locator('.at-books > summary').click();
      const statsOff = await a.locator('#at-stats').innerText();
      assert.match(statsOff, /检测到 2 条 \[InitVar\] 条目/, `Expected skipped InitVar hint, got: ${statsOff}`);

      const normalHashesOff = await a.locator('#at-list button[data-unit]').evaluateAll((els) =>
        els.map((el) => ({ title: el.querySelector('strong')?.textContent || '', hash: el.dataset.unit })),
      );
      assert.equal(normalHashesOff.length, 3, 'Default OFF should yield 3 normal units');
      assert.equal(await a.locator('#at-list .at-badge-initvar').count(), 0);
      await assertClean('#ce-atlas', 's1-atlas-off-desktop');

      // Toggle ON -> rescan -> normal unit hashes bit-for-bit unchanged
      await toggle.check();
      await a.locator('footer').getByText(/扫描完成/).waitFor();
      assert.match(await a.locator('#at-books-summary').innerText(), /含 InitVar 提炼/);
      const statsOn = await a.locator('#at-stats').innerText();
      assert.match(statsOn, /含 InitVar 提炼 2 段/);

      const allUnitsOn = await a.locator('#at-list button[data-unit]').evaluateAll((els) =>
        els.map((el) => ({
          title: el.querySelector('strong')?.textContent || '',
          hash: el.dataset.unit,
          isInitVar: !!el.querySelector('.at-badge-initvar'),
        })),
      );
      assert.equal(allUnitsOn.length, 5, 'Toggle ON should add 2 InitVar units');
      const normalUnitsOn = allUnitsOn.filter((u) => !u.isInitVar);
      assert.deepEqual(
        normalUnitsOn.map((u) => [u.title, u.hash]),
        normalHashesOff.map((u) => [u.title, u.hash]),
        'Normal unit hashes MUST remain bit-for-bit identical when InitVar extraction toggles ON',
      );

      // Filter by initvar -> badge + click unit -> editor banner
      await a.locator('#at-filter').selectOption('initvar');
      assert.equal(await a.locator('#at-list button[data-unit]').count(), 2);
      assert.equal(await a.locator('#at-list .at-badge-initvar').count(), 2);
      await a.locator('#at-list button[data-unit]').first().click();
      const noteBanner = a.locator('.ws-edit .ws-audit.at-initvar-note');
      await noteBanner.waitFor({ state: 'visible' });
      assert.match(await noteBanner.innerText(), /InitVar 静态设定提炼/);
      assert.match(await a.locator('.ws-edit .at-source').innerText(), /白帆航海议会/);
      assert.doesNotMatch(await a.locator('.ws-edit .at-source').innerText(), /好感度/);
      assert.equal(await page.evaluate(() => window.__atlasCalls), 0);

      await shot('01-atlas-initvar-desktop', '#ce-atlas', 'Atlas InitVar filter badge & editor banner (1440x900)');

      // Mobile 390x844 audit
      await page.setViewportSize({ width: 390, height: 844 });
      await a.locator('nav [data-pane="1"]').click();
      await page.waitForTimeout(100);
      await shot('01-atlas-initvar-mobile-list', '#ce-atlas', 'Atlas InitVar filtered list & badge (390x844)');
      await a.locator('nav [data-pane="2"]').click();
      await page.waitForTimeout(100);
      await shot('01-atlas-initvar-mobile-editor', '#ce-atlas', 'Atlas InitVar editor banner (390x844)');
      console.log('[PASS] Scenario 1: Atlas #at-extract-initvar OFF->ON, hash invariance, badge, filter & banner (1440x900 & 390x844)');
    } finally {
      await page.close();
    }
  }

  // =========================================================================
  // SCENARIO 2: Asset InitVar 0-cost import + partial CardBridge + commit/undo
  // =========================================================================
  {
    const { page, shot } = await makePage(browser, { width: 1440, height: 900 });
    try {
      const initVarWorld = [
        {
          uid: 12,
          comment: '[InitVar] 旅人开局变量',
          disable: true,
          content: JSON.stringify({
            玩家: {
              wallet: { 金币: [150, '初始金币'], 银币: 40 },
              物品栏: {
                旧怀表: { 数量: 1, 描述: '祖父遗物' },
                铜制罗盘: { 数量: 1, 描述: '北境指北罗盘' },
                干粮包: { 数量: 3, 描述: '远航干粮' },
              },
              装备: { 手腕: '皮护腕' },
              债务: {
                帝国银行: { 金额: 500, 币种: '金币', 条款: '年底前归还，逾期按月计息3%' },
              },
            },
          }),
        },
      ];

      await setupWorkshopRuntime(page, {
        worldEntries: initVarWorld,
        bridge: {
          stamp: 'bridge-money-only',
          money: true,
          items: false,
          context: '',
          rows: [{ group: 'money', label: '原卡钱袋', value: '150 金币', shared: false }],
          floor: 0,
          swipe: 0,
        },
        initialOps: [[{ op: 'register', owner: '__PLAYER__', name: '旧怀表', count: 1 }]],
      });

      await page.evaluate(() => window.openDesk(true));
      await page.locator('#ce-workshop .hint').filter({ hasText: /当前对话/ }).waitFor();

      // Open InitVar panel under partial CardBridge (money: true, items: false)
      const initVarBtn = page.locator('#ce-workshop .as-tools [data-asset="initvar"]');
      await initVarBtn.waitFor({ state: 'visible' });
      await initVarBtn.click();

      const panel = page.locator('#ce-workshop .as-initvar-panel');
      await panel.waitFor({ state: 'visible' });
      assert.match(await panel.locator('.as-initvar-bridge').innerText(), /由原卡变量桥接维护 · 已自动跳过/);

      // Verify .as-initvar-item renders as a side-by-side 2-column CSS grid (not stacked display:block)
      const gridCheck = await panel.locator('.as-initvar-item').first().evaluate((el) => ({
        display: getComputedStyle(el).display,
        marginBottom: getComputedStyle(el).marginBottom,
      }));
      assert.equal(gridCheck.display, 'grid', `label.as-initvar-item must use display:grid, got ${gridCheck.display}`);
      assert.equal(gridCheck.marginBottom, '0px', `label.as-initvar-item margin-bottom must be 0px, got ${gridCheck.marginBottom}`);

      // Money purses & external debt MUST be disabled & unchecked; items & gear remain enabled & selectable
      const moneyChecks = await panel.locator('[data-initvar-group="purse"] input[type="checkbox"]').evaluateAll((xs) =>
        xs.map((x) => ({ disabled: x.disabled, checked: x.checked })),
      );
      assert.ok(moneyChecks.length >= 2 && moneyChecks.every((c) => c.disabled && !c.checked), `Money purses must be locked: ${JSON.stringify(moneyChecks)}`);
      const debtChecks = await panel.locator('[data-initvar-group="debt"] input[type="checkbox"]').evaluateAll((xs) =>
        xs.map((x) => ({ disabled: x.disabled, checked: x.checked })),
      );
      assert.ok(debtChecks.length === 1 && debtChecks.every((c) => c.disabled && !c.checked), `Debt must be locked: ${JSON.stringify(debtChecks)}`);
      const itemChecks = await panel.locator('[data-initvar-group="item"] input[type="checkbox"]').evaluateAll((xs) =>
        xs.map((x) => ({ disabled: x.disabled, checked: x.checked })),
      );
      assert.ok(itemChecks.some((c) => !c.disabled && c.checked), `Items must stay selectable: ${JSON.stringify(itemChecks)}`);
      assert.match(await panel.innerText(), /账本已有/);

      await shot('02-initvar-bridge-desktop', '#ce-workshop', 'InitVar import panel with partial CardBridge lock (1440x900)');

      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(100);
      await shot('02-initvar-bridge-mobile', '#ce-workshop', 'InitVar import panel with partial CardBridge lock (390x844)');

      // 0-cost preview -> commit -> undo under partial CardBridge
      await page.setViewportSize({ width: 1440, height: 900 });
      await panel.locator('[data-asset="initvar-submit"]').click();
      await page.locator('#ce-workshop [data-review]').waitFor({ state: 'visible' });
      assert.match(await page.locator('#ce-workshop [data-review]').innerText(), /铜制罗盘/);
      assert.match(await page.locator('#ce-workshop [data-review]').innerText(), /皮护腕/);
      assert.doesNotMatch(await page.locator('#ce-workshop [data-review]').innerText(), /帝国银行/);
      await waitCommitAndClick(page, '确认记账');
      assert.equal(await page.evaluate(() => window.__aiCalls), 0, 'InitVar import must use 0 model calls');

      const afterPartial = await page.evaluate(() => {
        const s = M16Desk.assetState(window.engine.campaign());
        return { items: s.items.map((x) => x.name), accounts: s.accounts.length, debts: s.debts.length };
      });
      assert.ok(afterPartial.items.includes('铜制罗盘') && afterPartial.items.includes('皮护腕'));
      assert.equal(afterPartial.accounts, 0);
      assert.equal(afterPartial.debts, 0);

      // Undo partial import
      await page.locator('#ce-workshop .as-tools [data-asset="undo"]').click();
      await waitCommitAndClick(page, '确认撤销');
      const afterUndo1 = await page.evaluate(() => M16Desk.assetState(window.engine.campaign()).items.map((x) => x.name));
      assert.deepEqual(afterUndo1, ['旧怀表']);

      // Now disable CardBridge and test full InitVar import (purses + items + gear + external starting debt!)
      await page.evaluate(() => {
        window.__bridge = null;
        window.openDesk(true);
      });
      await page.locator('#ce-workshop .hint').filter({ hasText: /当前对话/ }).waitFor();
      await page.locator('#ce-workshop .as-tools [data-asset="initvar"]').click();
      await panel.waitFor({ state: 'visible' });
      assert.equal(await panel.locator('.as-initvar-bridge').count(), 0);
      await shot('02-initvar-full-desktop', '#ce-workshop', 'InitVar full 4-group import without bridge lock (1440x900)');

      await panel.locator('[data-asset="initvar-submit"]').click();
      await waitCommitAndClick(page, '确认记账');
      const afterFull = await page.evaluate(() => {
        const s = M16Desk.assetState(window.engine.campaign());
        return {
          accounts: s.accounts.map((a) => [a.currency, a.cents]),
          debts: s.debts.map((d) => ({ remaining: d.remaining, ext: d.external?.name, terms: d.terms })),
        };
      });
      assert.deepEqual(afterFull.accounts, [['金币', 15000], ['银币', 4000]], 'Starting debt mode=existing must NOT alter initial cash');
      assert.equal(afterFull.debts.length, 1);
      assert.equal(afterFull.debts[0].ext, '帝国银行');
      assert.equal(afterFull.debts[0].remaining, 50000);
      assert.equal(await page.evaluate(() => window.__aiCalls), 0);

      // Undo full import cleanly
      await page.locator('#ce-workshop .as-tools [data-asset="undo"]').click();
      await waitCommitAndClick(page, '确认撤销');
      assert.equal(await page.evaluate(() => M16Desk.assetState(window.engine.campaign()).debts.length), 0);

      // Verify non-player place actor ('harbor') does NOT inherit the player's [InitVar] button
      await page.locator('#ce-workshop aside select').selectOption('harbor');
      assert.equal(await page.locator('#ce-workshop .as-tools [data-asset="initvar"]').count(), 0, 'Non-player place must NOT inherit player InitVar button');
      console.log('[PASS] Scenario 2: InitVar 0-cost import, partial CardBridge lock, commit & undo (1440x900 & 390x844)');
    } finally {
      await page.close();
    }
  }

  // =========================================================================
  // SCENARIO 3: Holds lifecycle (hm* + hi*, double-spend, 1-click settle, inline cancel)
  // =========================================================================
  {
    const { page, shot } = await makePage(browser, { width: 1440, height: 900 });
    try {
      await setupWorkshopRuntime(page, {
        initialOps: [
          [
            { op: 'open', owner: '__PLAYER__', name: '随身钱袋', currency: '银币', amount: '200' },
            { op: 'open', owner: '__NPC__', name: '对方钱袋', currency: '银币', amount: '50' },
            { op: 'register', owner: '__PLAYER__', name: '古铜钥匙', count: 2 },
            { op: 'register', owner: '__PLAYER__', name: '秘银匕首', count: 1, unique: 'DAG-01' },
          ],
          [
            { op: 'hold_money', account: 'ainit0-0', amount: '120', dest: 'ainit0-1', reason: '货款托管' },
            { op: 'hold_money', account: 'ainit0-0', amount: '40', counterparty: '港口旅店', reason: '房费押金' },
            { op: 'hold_item', item: 'iinit0-2', count: 1, counterparty: '雾港拍卖行', reason: '寄拍查验' },
            { op: 'hold_item', item: 'iinit0-3', count: 1, target: '__NPC__', reason: '托运鉴定' },
          ],
        ],
      });

      await page.evaluate(() => window.openDesk(true, { tab: 2 }));
      await page.locator('#ce-workshop .hint').filter({ hasText: /当前对话/ }).waitFor();

      // Double-spend rejection test: only 40 银币 left available (200 - 120 - 40 = 40)
      await page.locator('#ce-workshop .as-line [data-asset^="expense:"]').first().click();
      await page.getByLabel('本次金额').fill('50');
      await page.getByRole('button', { name: '预演支出', exact: true }).click();
      await page.locator('#ce-workshop .hint').filter({ hasText: /余额不足/ }).waitFor();
      assert.equal(await page.evaluate(() => window.engine.campaign().assetJournal.length), 2);

      await shot('03-holds-money-desktop', '#ce-workshop', 'Money holds panel & available balance guard (1440x900)');

      // Mobile view of holds on Tab 2 + inline cancel form (zero native dialogs!)
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(100);
      await shot('03-holds-money-mobile', '#ce-workshop', 'Money holds pinned section (390x844)');

      // Toggle inline cancel on second money hold (房费押金 -> hminit1-1)
      await page.locator('[data-asset="hold-cancel-toggle:hminit1-1"]').click();
      const cancelBox = page.locator('[data-hold-cancel-box="hminit1-1"]');
      await cancelBox.waitFor({ state: 'visible' });
      await cancelBox.locator('input').fill('改住船舱退房');
      await cancelBox.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await page.waitForTimeout(80);
      await shot('03-holds-inline-cancel-mobile', '#ce-workshop', 'Inline hold reject reason box, 0 native dialogs (390x844)');

      // Submit inline cancel -> commit -> verify full 40 银币 refund (40 -> 80)
      await cancelBox.locator('[data-asset="hold-cancel-go:hminit1-1"]').click();
      await waitCommitAndClick(page, '确认记账');
      assert.equal(
        await page.evaluate(() => M16Desk.assetState(window.engine.campaign()).accounts[0].cents),
        8000,
        'Cancelled money hold must refund full 40 银币 (40 -> 80)',
      );

      // Desktop: 1-click 签收成交 on first money hold (hminit1-0 -> 对方钱袋 gets +120 => 170)
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.locator('[data-asset="hold-settle:hminit1-0"]').click();
      await waitCommitAndClick(page, '确认记账');
      assert.equal(
        await page.evaluate(() => M16Desk.assetState(window.engine.campaign()).accounts[1].cents),
        17000,
        'Settled money hold must credit 120 银币 to destination purse (50 -> 170)',
      );

      // Jump to Tab 0 via cross-domain holds jump button for item holds
      await page.locator('.as-holds-jump[data-asset="tab:0"]').click();
      await page.locator('[data-as-holds]').waitFor({ state: 'visible' });
      await shot('03-holds-item-desktop', '#ce-workshop', 'Item holds pinned section on Tab 0 (1440x900)');

      // 1-click 签收成交 on hiinit1-2 (古铜钥匙 -> 雾港拍卖行)
      await page.locator('[data-asset="hold-settle:hiinit1-2"]').click();
      await waitCommitAndClick(page, '确认记账');

      // Inline 拒收退回 on hiinit1-3 (秘银匕首 unique DAG-01 -> full recovery!)
      await page.locator('[data-asset="hold-cancel-toggle:hiinit1-3"]').click();
      await page.locator('[data-hold-cancel-box="hiinit1-3"] input').fill('取消托运');
      await page.locator('[data-asset="hold-cancel-go:hiinit1-3"]').click();
      await waitCommitAndClick(page, '确认记账');

      const finalState3 = await page.evaluate(() => {
        const s = M16Desk.assetState(window.engine.campaign());
        return {
          openHolds: s.holds.filter((h) => h.status === 'open').length,
          dagger: s.items.find((x) => x.name === '秘银匕首'),
        };
      });
      assert.equal(finalState3.openHolds, 0);
      assert.equal(finalState3.dagger?.unique, 'DAG-01');
      assert.equal(await page.locator('[data-as-holds]').count(), 0, 'Holds section must be 100% hidden when 0 open holds');
      console.log('[PASS] Scenario 3: Holds lifecycle hm* + hi*, double-spend guard, 1-click settle & inline cancel refund/recovery (1440x900 & 390x844)');
    } finally {
      await page.close();
    }
  }

  // =========================================================================
  // SCENARIO 4: External loans & borrow + 200-char terms + repay + forgive (1440x900 & 320x568)
  // =========================================================================
  {
    const { page, shot } = await makePage(browser, { width: 1440, height: 900 });
    try {
      await setupWorkshopRuntime(page, {
        initialOps: [
          [
            { op: 'open', owner: '__PLAYER__', name: '主账户', currency: '银币', amount: '500' },
            { op: 'open', owner: '__NPC__', name: '同伴钱袋', currency: '银币', amount: '120' },
          ],
        ],
      });

      await page.evaluate(() => window.openDesk(true, { tab: 3 }));
      await page.locator('#ce-workshop .hint').filter({ hasText: /当前对话/ }).waitFor();

      // Verify 3-way toggle exists
      const toggleBtns = page.locator('#ce-workshop form .as-mode-toggle button');
      assert.equal(await toggleBtns.count(), 3);

      // Switch to 向外部借入 (borrow) & enter 200-char terms
      await page.locator('#ce-workshop form [data-loan-mode="ext_in"]').click();
      assert.equal(await page.locator('#ce-workshop form [data-loan-mode="ext_in"]').getAttribute('aria-pressed'), 'true');
      await page.getByLabel('出借方名称（外部）').fill('帝国皇家银行');
      await page.getByLabel('入账方式').selectOption('existing');
      await page.getByLabel('本次金额').fill('300');
      await page.getByLabel('条款约定').fill(TERMS_200);
      assert.equal(await page.locator('#ce-workshop [data-terms-count]').innerText(), '200 / 200');
      await page.getByRole('button', { name: '预演外部借入', exact: true }).click();
      await waitCommitAndClick(page, '确认记账');

      // Also create 借出给外部 (loan -> ext_out)
      await page.locator('#ce-workshop form [data-loan-mode="ext_out"]').click();
      await page.getByLabel('借入方名称（外部）').fill('远航商团');
      await page.getByLabel('本次金额').fill('50');
      await page.getByLabel('条款约定').fill('十日内回港归还，逾期按日息千分之二计。');
      await page.getByRole('button', { name: '预演借出往来', exact: true }).click();
      await waitCommitAndClick(page, '确认记账');

      // Verify rendered debt cards & capture Desktop 1440x900 + Mobile 320x568
      const tab3Text = await page.locator('#ce-workshop .as-scroll').innerText();
      assert.match(tab3Text, /向 帝国皇家银行 借入/);
      assert.match(tab3Text, /借出给 远航商团/);
      assert.match(tab3Text, /外部对象/);
      assert.ok(tab3Text.includes(TERMS_200));
      await shot('04-loans-3way-desktop', '#ce-workshop', 'External borrow/loan with 200-char terms & 3-way toggle (1440x900)');

      await page.setViewportSize({ width: 320, height: 568 });
      await page.locator('#ce-workshop .as-terms').first().evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await page.waitForTimeout(120);
      await shot('04-loans-320', '#ce-workshop', 'External debts & 200-char terms wrapping cleanly (320x568)');

      // Back to desktop: partial repay 80 银币 on 帝国皇家银行 debt
      await page.setViewportSize({ width: 1440, height: 900 });
      const bankCard = page.locator('#ce-workshop .as-line').filter({ hasText: '帝国皇家银行' });
      await bankCard.locator('[data-asset^="repay:"]').click();
      await page.getByLabel('本次金额').fill('80');
      await page.getByRole('button', { name: '预演偿还欠款', exact: true }).click();
      await waitCommitAndClick(page, '确认记账');

      const afterRepay = await page.evaluate(() => {
        const s = M16Desk.assetState(window.engine.campaign());
        return { cash: s.accounts[0].cents, rem: s.debts[0].remaining };
      });
      // Initial 500 - 50 (loan disburse) - 80 (repay) = 370 银币; debt 300 - 80 = 220 银币
      assert.deepEqual(afterRepay, { cash: 37000, rem: 22000 });

      // Forgive partial 20 银币 -> cash MUST stay 37000, remaining 20000
      await bankCard.locator('[data-asset^="forgive:"]').click();
      await page.getByLabel('核销金额（留空则全额核销）').fill('20');
      await page.getByLabel('减免 / 核销原因').fill('周年利息豁免');
      await page.getByRole('button', { name: '预演减免核销', exact: true }).click();
      await waitCommitAndClick(page, '确认记账');

      const afterPartialForgive = await page.evaluate(() => {
        const s = M16Desk.assetState(window.engine.campaign());
        return { cash: s.accounts[0].cents, rem: s.debts[0].remaining };
      });
      assert.deepEqual(afterPartialForgive, { cash: 37000, rem: 20000 }, 'forgive must NOT change purse balance');

      // Forgive remaining full (leave amount blank!) -> remaining 0, cash still 37000
      await page.locator('#ce-workshop .as-line').filter({ hasText: '帝国皇家银行' }).locator('[data-asset^="forgive:"]').click();
      await page.getByLabel('减免 / 核销原因').fill('全额核销结清');
      await page.getByRole('button', { name: '预演减免核销', exact: true }).click();
      await waitCommitAndClick(page, '确认记账');

      const afterFullForgive = await page.evaluate(() => {
        const s = M16Desk.assetState(window.engine.campaign());
        return { cash: s.accounts[0].cents, rem: s.debts[0].remaining };
      });
      assert.deepEqual(afterFullForgive, { cash: 37000, rem: 0 });
      console.log('[PASS] Scenario 4: 3-way loan/borrow toggle, 200-char terms, partial repay & forgive write-off (1440x900 & 320x568)');
    } finally {
      await page.close();
    }
  }

  // =========================================================================
  // SCENARIO 5: Floating HUD (#ce-overview) across 1440x900 dock, 390x844 & 320x568 float
  // =========================================================================
  {
    const { page, shot, assertClean } = await makePage(browser, { width: 1440, height: 900 });
    try {
      await setupWorkshopRuntime(page, { initialOps: [] });
      await page.evaluate((longTerms) => {
        window.__hudJumps = [];
        window.__hudBridge = undefined;
        window.__monitor = {
          latest: null,
          needsAttention: false,
          liveLabel: () => '',
          stages: () => '',
          observe: () => () => {},
          show: () => {},
        };
        window.__hud = M16Desk.mountOverview(
          window.engine,
          (t) => window.__hudJumps.push(t),
          () => window.__hudBridge,
        );
        window.__hud.update(window.__monitor);
        window.__hud.open();
        window.__terms200 = longTerms;
      }, TERMS_200);

      const hud = page.locator('#ce-overview');
      await hud.waitFor({ state: 'visible' });
      assert.equal(await hud.getAttribute('data-mode'), 'dock', 'Desktop 1440x900 with room>=258 should render in dock mode');
      // Empty state: holds & debts 100% hidden
      assert.equal(await hud.locator('[data-holds]').isHidden(), true);
      assert.equal(await hud.locator('[data-debts]').isHidden(), true);
      await assertClean('#ce-overview', 's5-hud-empty-desktop');

      // Populate active holds (4 holds -> capped at 3 + overflow note) & external debt with 200-char terms
      await page.evaluate(() => {
        const camp = window.engine.campaign();
        const anchor = camp.manifest.at(-1);
        const p = window.__playerId;
        const n = window.__npcId;
        camp.assetJournal = [
          {
            id: 'h0',
            at: 1,
            anchor,
            ops: [
              { op: 'open', owner: p, name: '随身钱袋', currency: '金币', amount: '500' },
              { op: 'open', owner: n, name: '商铺钱匣', currency: '金币', amount: '300' },
              { op: 'register', owner: p, name: '青铜罗盘', count: 2 },
              { op: 'register', owner: n, name: '密信', count: 1 },
            ],
          },
          {
            id: 'h1',
            at: 2,
            anchor,
            ops: [
              { op: 'hold_money', account: 'ah0-0', amount: '50', dest: 'ah0-1', reason: '护甲定金' },
              { op: 'hold_money', account: 'ah0-1', amount: '30', dest: 'ah0-0', reason: '退还押金' },
              { op: 'hold_item', item: 'ih0-2', count: 1, counterparty: '港口行商', reason: '寄售鉴定' },
              { op: 'hold_item', item: 'ih0-3', count: 1, target: p, reason: '加急托运' },
              { op: 'borrow', account: 'ah0-0', amount: '120', counterparty: '王室银行总行', terms: window.__terms200, mode: 'existing' },
              { op: 'loan', account: 'ah0-0', amount: '80', counterparty: '港口商会', terms: '秋收后还清', mode: 'disburse' },
            ],
          },
        ];
        camp.revision++;
        window.__hud.open();
      });

      await hud.locator('[data-holds]').waitFor({ state: 'visible' });
      await hud.locator('[data-debts]').waitFor({ state: 'visible' });
      assert.equal(await hud.locator('[data-holds-count]').innerText(), '4 项');
      assert.equal(await hud.locator('.co-hold-row').count(), 3);
      assert.match(await hud.locator('.co-holds-more').innerText(), /其余 1 项/);
      assert.equal(await hud.locator('[data-debts-count]').innerText(), '2 笔');

      // Expand the 200-char terms accordion
      const bankDetails = hud.locator('.co-debts details').first();
      await bankDetails.locator('summary').click();
      assert.equal(await bankDetails.getAttribute('open'), '');
      assert.ok((await bankDetails.locator('.co-debt-terms').innerText()).includes(TERMS_200));

      // Verify jump callbacks { holds: true } & { tab: 3 }
      await hud.locator('[data-holds-jump]').click();
      await hud.locator('[data-debts-jump]').click();
      await bankDetails.locator('[data-debt-open]').click();
      assert.deepEqual(await page.evaluate(() => window.__hudJumps), [{ holds: true }, { tab: 3 }, { tab: 3 }]);

      // Scroll HUD to show debts & holds prominently for visual eye inspection
      await hud.locator('[data-debts]').evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.waitForTimeout(100);
      await shot('05-hud-dock-desktop', '#ce-overview', 'HUD desktop dock with expanded 200-char debt terms & holds (1440x900)');

      // Mobile float 390x844 (wait for resize observer/layout before unfolding float mode)
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForFunction(() => window.innerWidth === 390);
      await page.evaluate(() => {
        window.dispatchEvent(new Event('resize'));
        window.__hud.open();
      });
      await page.waitForFunction(() => document.querySelector('#ce-overview')?.getAttribute('data-mode') === 'float');
      assert.equal(await hud.getAttribute('data-mode'), 'float');
      await hud.locator('[data-debts]').evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.waitForTimeout(80);
      await shot('05-hud-float-390', '#ce-overview', 'HUD mobile float with expanded debt terms & holds (390x844)');

      // Ultra-narrow mobile float 320x568
      await page.setViewportSize({ width: 320, height: 568 });
      await page.waitForFunction(() => window.innerWidth === 320);
      await page.evaluate(() => {
        window.dispatchEvent(new Event('resize'));
        window.__hud.open();
      });
      await page.waitForFunction(() => document.querySelector('#ce-overview')?.getAttribute('data-mode') === 'float');
      assert.equal(await hud.getAttribute('data-mode'), 'float');
      await hud.locator('[data-debts]').evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.waitForTimeout(80);
      await shot('05-hud-float-320', '#ce-overview', 'HUD ultra-narrow float with expanded debt terms & holds (320x568)');

      // CardBridge masking check: money-only hides debts & money holds; both hides 100%
      await page.evaluate(() => {
        window.__hudBridge = { stamp: 'b-money', money: true, items: false, context: '', rows: [], floor: 0, swipe: 0 };
        window.__hud.open();
      });
      await page.waitForTimeout(80);
      assert.equal(await hud.locator('[data-debts]').isHidden(), true);
      assert.equal(await hud.locator('[data-holds]').isHidden(), false);
      assert.equal(await hud.locator('[data-holds-count]').innerText(), '2 项');

      await page.evaluate(() => {
        window.__hudBridge = { stamp: 'b-both', money: true, items: true, context: '', rows: [], floor: 0, swipe: 0 };
        window.__hud.open();
      });
      await page.waitForTimeout(80);
      assert.equal(await hud.locator('[data-debts]').isHidden(), true);
      assert.equal(await hud.locator('[data-holds]').isHidden(), true);
      console.log('[PASS] Scenario 5: Floating HUD dock/float, 200-char terms accordion, jump links, empty & CardBridge hiding (1440x900, 390x844, 320x568)');
    } finally {
      await page.close();
    }
  }

  // =========================================================================
  // SCENARIO 6: AI Workshop proposal preview (diff() & plan.changes) with all 7 M16 ops
  // =========================================================================
  {
    const { page, shot } = await makePage(browser, { width: 1440, height: 900 });
    try {
      await setupWorkshopRuntime(page, {
        mockAi: 'm16_proposal',
        initialOps: [
          [
            { op: 'open', owner: '__PLAYER__', name: '随身钱袋', currency: '银币', amount: '300' },
            { op: 'open', owner: '__NPC__', name: '商铺账房', currency: '银币', amount: '100' },
            { op: 'register', owner: '__PLAYER__', name: '羊皮海图', count: 2 },
            { op: 'register', owner: '__PLAYER__', name: '青铜号角', count: 1 },
          ],
          [
            { op: 'hold_money', account: 'ainit0-0', amount: '30', dest: 'ainit0-1', reason: '预付定金' },
            { op: 'hold_item', item: 'iinit0-3', count: 1, counterparty: '驿站', reason: '寄送号角' },
            { op: 'borrow', account: 'ainit0-0', amount: '60', counterparty: '码头商行', terms: '月底前结清', mode: 'existing' },
          ],
        ],
      });

      await page.evaluate(() => window.openDesk(false));
      await page.locator('#ce-workshop .hint').filter({ hasText: /当前对话/ }).waitFor();

      await page.getByLabel('工作台问题').fill('请汇总并提议本轮的暂扣、签收、退回、外部借贷和核销记账');
      await page.locator('#ce-workshop [data-act="ask"]').click();
      await page.locator('#ce-workshop .hint').filter({ hasText: /收到 7 笔建议/ }).waitFor();

      // Verify diff() rendered all 7 M16 operations cleanly in [data-details]
      const details = page.locator('#ce-workshop [data-details]');
      const diffText = await details.innerText();
      assert.match(diffText, /待记账 · 7 笔/);
      for (const kw of ['暂扣资金', '暂扣物品', '结算暂扣', '退回暂扣', '外部借入', '借出往来', '减免核销']) {
        assert.ok(diffText.includes(kw), `diff() must render ${kw}, got: ${diffText}`);
      }
      assert.match(diffText, /月息3%，月底结清/);
      assert.match(diffText, /返航后七日内归还/);

      await shot('06-workshop-ai-proposal-desktop', '#ce-workshop', 'AI Workshop diff() rendering all 7 M16 ops (1440x900)');

      // Click 预演影响 -> verify plan.changes renders all 7 receipt rows cleanly
      await page.locator('#ce-workshop [data-act="preview"]').click();
      await page.locator('#ce-workshop .hint').filter({ hasText: /预演通过/ }).waitFor();
      assert.equal(await details.locator('.receipt-row').count(), 7);
      const previewText = await details.innerText();
      for (const kw of ['暂扣资金', '暂扣物品', '结算暂扣', '退回暂扣', '外部借入', '借出往来', '减免核销']) {
        assert.ok(previewText.includes(kw), `plan.changes must render ${kw}`);
      }

      // Mobile 390x844 check of preview pane
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('#ce-workshop .tabs button[data-id="2"]').click();
      await page.waitForTimeout(100);
      await shot('06-workshop-ai-preview-mobile', '#ce-workshop', 'AI Workshop plan.changes for 7 M16 ops (390x844)');

      console.log('[PASS] Scenario 6: AI Workshop diff() & plan.changes for all 7 M16 ops (1440x900 & 390x844)');
    } finally {
      await page.close();
    }
  }

  console.log(`\nALL 6 M16 E2E SCENARIOS PASSED · screenshots=${capturedShots.length}`);
  for (const s of capturedShots) {
    console.log(`SHOT: ${s.file} | ${s.desc}`);
  }
} finally {
  await browser.close();
}
