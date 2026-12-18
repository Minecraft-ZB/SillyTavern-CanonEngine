// Dual-viewport (1440x900 desktop & 390x844 mobile) E2E verification for M12 Entity Aliases:
// 1) Worldline 角色 & 关系 tabs "合并重名人物 ↗" shortcut button
// 2) Jump into real Atlas Center (#ce-atlas) -> auto-open built-in ".at-alias-panel" modal
// 3) 0-cost duplicate person discovery + "一键合并高置信项（N 组 · 0 费用）" excluding kinship warnings & secret-guise cues
// 4) "AI 一键自动整理重名": explicit pre-send confirmation (never silent billing) -> offline mocked 4-category JSON response
//    (`merge` alien-spelling codename, `secret_guise`, `distinct`, `unsure`) -> AI 自动 badges & top summary banner
// 5) "一键撤销全部 AI 合并" removes ONLY `auto: true` rules while keeping manual / 0-cost rules 100% intact
// 6) Credential guard, manual merge, undo split, and IndexedDB persistence across remember() focus edits
// Zero real models, zero live host, zero game-specific hardcoding.
import { buildSync } from 'esbuild';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = createRequire(process.env.PLAYWRIGHT_PATH || import.meta.url)('playwright');
const SHOT_DIR =
  process.env.CE_SCREENSHOT_DIR ||
  join(tmpdir(), 'worldloom-e2e-entity-aliases');
mkdirSync(SHOT_DIR, { recursive: true });

const demoPackJson = readFileSync(join(process.cwd(), 'examples', 'demo', 'demo.canon.json'), 'utf8');

const bundle = buildSync({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      import { GraphPanel } from './src/core/ui/graph';
      import { packedEntityId } from './src/core';
      import { openAtlas } from './src/hosts/sillytavern/atlas-ui';
      import { scanBooks, booksForCard, cardKey } from './src/hosts/sillytavern/atlas-source';
      import { account, localRecord } from './src/hosts/sillytavern/world-files';
      import { readCardPeriodState } from './src/hosts/sillytavern/atlas-aliases';

      const DEMO_BASE = ${demoPackJson};
      const BOOK_NAME = '港口测试设定书';
      const OWNER = 'e2e_owner';

      const MOCK_ENTRIES = {
        '0': {
          uid: 101,
          comment: '核心人物与港口组织',
          key: ['沈知遥', '顾言', '海港城'],
          disable: false,
          content: '海港城（简称海港）是沿海贸易中心，海港城警备队驻扎于北岸灯塔（北岸）。沈知遥（简称沈）是港口督察，性格冷静严谨，与顾言、林澈长期并肩巡逻。',
        },
        '1': {
          uid: 102,
          comment: '码头巡逻与地下代号',
          key: ['沈', '顾言', '林澈', '黑鸦'],
          disable: false,
          content: '沈常在夜班带队检查北岸货栈，和顾言、林澈一起处理走私案。黑鸦是码头情报站的老牌联络人。',
        },
        '2': {
          uid: 103,
          comment: '陆氏父子与表里身份档案',
          key: ['陆山', '陆山河', '白露', '夜面'],
          disable: false,
          content: '陆山和陆山河是港口有名的父子船长，两人都与顾言、林澈相识已久。白露（真实身份不为人知，暗地里是夜面）白天在港务局整理船期。',
        },
      };

      window.__mockAiCalls = 0;
      window.SillyTavern = {
        getContext() {
          return {
            currentUser: { handle: OWNER },
            mainApi: 'mock-offline',
            groupId: null,
            characterId: 0,
            chatId: 'e2e-chat-1',
            characters: [{
              name: '港口物语',
              avatar: 'port-tale.png',
              data: { extensions: { world: BOOK_NAME } },
            }],
            chatMetadata: {},
            loadWorldInfo: async (name) => (name === BOOK_NAME ? { entries: MOCK_ENTRIES } : { entries: {} }),
            getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
            generateRaw: async () => {
              window.__mockAiCalls++;
              return JSON.stringify({
                decisions: [
                  { kind: 'merge', from: '黑鸦', to: '顾言', reason: '港口情报网公开使用的同一联络员代号' },
                  { kind: 'secret_guise', from: '夜面', to: '白露', reason: '原文标明真实身份不为人知，禁止合并防剧透' },
                  { kind: 'distinct', from: '陆山', to: '陆山河', reason: '港口父子船长，属于亲属不同人物' },
                  { kind: 'unsure', from: '林澈', to: '顾言', reason: '仅为同僚搭档，无同一人依据' },
                ],
              });
            },
          };
        },
      };

      async function seedCache() {
        const set = await booksForCard();
        const scan = await scanBooks(set, new AbortController().signal, new Set());
        const byUid = new Map(scan.units.map((u) => [String(u.refs[0].uid), u]));
        const u101 = byUid.get('101');
        const u102 = byUid.get('102');
        const u103 = byUid.get('103');
        const makeItem = (o) => ({ people: [], keys: [], place: '', condition: '', day: null, time: '', result: '', ...o });
        const cache = {
          [u101.hash]: {
            items: [
              makeItem({ kind: 'org', name: '海港城', text: '沿海贸易城邦', quote: '海港城（简称海港）是沿海贸易中心' }),
              makeItem({ kind: 'org', name: '海港城警备队', text: '港口驻军组织', quote: '海港城警备队驻扎于北岸灯塔（北岸）。' }),
              makeItem({ kind: 'place', name: '北岸灯塔', text: '北岸地标建筑', quote: '北岸灯塔（北岸）' }),
              makeItem({ kind: 'place', name: '北岸', text: '港口北区', quote: '北岸灯塔（北岸）' }),
              makeItem({ kind: 'person', name: '沈知遥', text: '港口督察，冷静严谨，负责防务巡逻', quote: '沈知遥（简称沈）是港口督察' }),
              makeItem({ kind: 'person', name: '顾言', text: '港口联络员，熟悉码头事务', quote: '与顾言、林澈长期并肩巡逻。' }),
              makeItem({ kind: 'person', name: '林澈', text: '老练的夜班巡逻员', quote: '与顾言、林澈长期并肩巡逻。' }),
              makeItem({ kind: 'relation', name: '沈知遥与顾言', text: '默契搭档', people: ['沈知遥', '顾言'], quote: '与顾言、林澈长期并肩巡逻。' }),
              makeItem({ kind: 'relation', name: '沈知遥与林澈', text: '并肩战友', people: ['沈知遥', '林澈'], quote: '与顾言、林澈长期并肩巡逻。' }),
            ],
            skip: '', issues: [], reviewed: true, approved: true, model: 'mock',
          },
          [u102.hash]: {
            items: [
              makeItem({ kind: 'person', name: '沈', text: '夜班带队巡逻防务的督察官', quote: '沈常在夜班带队检查北岸货栈' }),
              makeItem({ kind: 'person', name: '黑鸦', text: '码头情报站的老牌联络人', quote: '黑鸦是码头情报站的老牌联络人。' }),
              makeItem({ kind: 'relation', name: '沈与顾言', text: '夜班搭档', people: ['沈', '顾言'], quote: '和顾言、林澈一起处理走私案。' }),
              makeItem({ kind: 'relation', name: '沈与林澈', text: '查案同伴', people: ['沈', '林澈'], quote: '和顾言、林澈一起处理走私案。' }),
            ],
            skip: '', issues: [], reviewed: true, approved: true, model: 'mock',
          },
          [u103.hash]: {
            items: [
              makeItem({ kind: 'person', name: '陆山', text: '资深船长，陆山河之父', quote: '陆山和陆山河是港口有名的父子船长' }),
              makeItem({ kind: 'person', name: '陆山河', text: '年轻船长，陆山之子', quote: '陆山和陆山河是港口有名的父子船长' }),
              makeItem({ kind: 'person', name: '白露', text: '港务局船期文员', quote: '白露（真实身份不为人知，暗地里是夜面）白天在港务局整理船期。' }),
              makeItem({ kind: 'person', name: '夜面', text: '夜间行动的蒙面义警', quote: '白露（真实身份不为人知，暗地里是夜面）白天在港务局整理船期。' }),
              makeItem({ kind: 'relation', name: '父子', text: '父子关系', people: ['陆山', '陆山河'], quote: '陆山和陆山河是港口有名的父子船长' }),
              makeItem({ kind: 'relation', name: '陆山与顾言', text: '老相识', people: ['陆山', '顾言'], quote: '两人都与顾言、林澈相识已久。' }),
              makeItem({ kind: 'relation', name: '陆山河与顾言', text: '朋友', people: ['陆山河', '顾言'], quote: '两人都与顾言、林澈相识已久。' }),
              makeItem({ kind: 'relation', name: '陆山与林澈', text: '熟人', people: ['陆山', '林澈'], quote: '两人都与顾言、林澈相识已久。' }),
              makeItem({ kind: 'relation', name: '陆山河与林澈', text: '熟人', people: ['陆山河', '林澈'], quote: '两人都与顾言、林澈相识已久。' }),
            ],
            skip: '', issues: [], reviewed: true, approved: true, model: 'mock',
          },
        };
        const ck = cardKey();
        const ownerId = account();
        await localRecord(ownerId, 'atlas-v1:' + ownerId + ':' + ck, 'write', cache);
        return { ck, ownerId, unitCount: scan.units.length };
      }

      const mockHost = {
        chatId: () => 'e2e-chat-1',
        getCampaign: () => null,
        isGroup: () => false,
      };
      const mockEngine = { current: null, campaign: () => null, isBusy: () => false, status: { phase: 'idle' } };

      window.__e2eEvents = [];
      window.__mountDemo = async () => {
        const seeded = await seedCache();
        document.body.innerHTML = '';
        const panel = new GraphPanel(
          () => ({
            pack: { nodes: [], edges: [], nowTick: null, arcs: [] },
            current: { nodes: [], edges: [], nowTick: 0, arcs: [] },
            spoilers: true,
          }),
          () => {},
          async () => undefined,
          () => [],
          () => ({ now: [], changes: [], hidden: 0 }),
          () => ({
            people: [
              { id: packedEntityId('person', '沈知遥'), name: '沈知遥', brief: { source: 'pack', description: '港口督察，负责防务巡逻', appearances: 2 }, versions: [] },
              { id: packedEntityId('person', '沈'), name: '沈', brief: { source: 'pack', description: '夜班巡逻官员（疑似同人分裂节点）', appearances: 1 }, versions: [] },
              { id: packedEntityId('person', '顾言'), name: '顾言', brief: { source: 'pack', description: '港口联络员', appearances: 3 }, versions: [] },
            ],
            hidden: 0,
          }),
          () => ({
            rows: [
              { ids: ['p1', 'p3'], a: '沈知遥', b: '顾言', state: 'now', source: 'pack', when: null, bond: '默契搭档' },
              { ids: ['p2', 'p3'], a: '沈', b: '顾言', state: 'now', source: 'pack', when: null, bond: '夜班搭档' },
            ],
            hidden: 0,
          }),
        );
        panel.onOpenAtlas = (opts) => {
          window.__e2eEvents.push({ type: 'openAtlas', opts });
          panel.toggle(false);
          void openAtlas(mockHost, mockEngine, () => {}, undefined, undefined, undefined, opts?.view ? { initialView: opts.view } : undefined);
        };
        panel.openAt({ mode: 'pack', panel: 'nature' });
        window.__panel = panel;
        window.__readPeriods = () => readCardPeriodState(seeded.ownerId, seeded.ck);
        return seeded;
      };
    `,
    loader: 'ts',
  },
  bundle: true,
  format: 'iife',
  target: 'es2022',
  write: false,
  external: ['/script.js', '/scripts/*'],
});

const js = bundle.outputFiles[0].text;
const css = readFileSync(join(process.cwd(), 'style.css'), 'utf8');

const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>WorldLoom M12 Entity Aliases E2E</title>
  <style>
    :root {
      --SmartThemeBodyColor: #e8ecf5;
      --SmartThemeBlurTintColor: #141824;
      --SmartThemeBorderColor: #2e3750;
      --SmartThemeQuoteColor: #7cc5ff;
      --SmartThemeEmColor: #c8d3ea;
    }
    html, body { margin: 0; padding: 0; background: #0f131d; color: #e8ecf5; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
  </style>
  <style>${css}</style>
</head>
<body></body>
</html>`;

async function runViewport(browser, name, viewport) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push('console.error: ' + msg.text());
  });

  await page.route('**/scripts/*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: 'export {};' }),
  );
  await page.route('**/script.js', (route) =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: 'export {};' }),
  );
  await page.route('http://e2e.local/', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }),
  );
  await page.goto('http://e2e.local/');
  await page.addScriptTag({ content: js });

  const seeded = await page.evaluate(() => window.__mountDemo());
  assert.equal(seeded.unitCount, 3, `${name}: expected 3 scanned units`);

  // 1. Verify 角色 & 关系 shortcut buttons
  const natureJump = page.locator('.canon-graph-panel .cg-alias-jump');
  await natureJump.waitFor({ state: 'visible', timeout: 5000 });
  assert.equal(await natureJump.textContent(), '合并重名人物 ↗');

  await page.evaluate(() => window.__panel.openAt({ mode: 'pack', panel: 'relations' }));
  const relJump = page.locator('.canon-graph-panel .cn-bar .cg-alias-jump');
  await relJump.waitFor({ state: 'visible', timeout: 5000 });

  // 2. Click "合并重名人物 ↗" -> launches real #ce-atlas and auto-opens .at-alias-panel
  await relJump.click();
  const aliasPanel = page.locator('#ce-atlas .at-alias-panel');
  await aliasPanel.waitFor({ state: 'visible', timeout: 8000 });

  // Ensure review model selects the mocked offline 'story' model so AI review uses our offline mock cleanly
  await page.evaluate(() => {
    const rev = document.querySelector('#ce-atlas #at-review');
    if (rev) { rev.value = 'story'; rev.dispatchEvent(new Event('change', { bubbles: true })); }
  });

  const panelText = await aliasPanel.textContent();
  assert.match(panelText || '', /AI 一键自动整理重名/, `${name}: AI hero button missing`);
  assert.match(panelText || '', /沈知遥/, `${name}: expected 沈知遥 candidate`);
  assert.match(panelText || '', /父子/, `${name}: expected kinship warning`);
  assert.doesNotMatch(panelText || '', /海港城警备队|北岸灯塔/, `${name}: org/place must NOT appear`);

  // 3. Verify 0-cost high-confidence batch button ONLY counts 沈->沈知遥 (excludes kinship & secret_guise!)
  const highBtn = aliasPanel.locator('[data-alias-act="mergeHighConf"]');
  await highBtn.waitFor({ state: 'visible', timeout: 5000 });
  assert.match((await highBtn.textContent()) || '', /一键合并高置信项（1 组 · 0 费用）/);

  const overflowOpen = await page.evaluate(() => {
    const art = document.querySelector('#ce-atlas .ws-layer article');
    return art ? art.scrollWidth - art.clientWidth : 0;
  });
  assert.ok(overflowOpen <= 2, `${name}: alias modal overflowed horizontally by ${overflowOpen}px`);
  await page.screenshot({ path: join(SHOT_DIR, `m12-${name}-01-alias-hero-highconf.png`) });

  // 4. Click 0-cost high-confidence merge -> merges 沈 -> 沈知遥, leaves kinship & secret-guise untouched!
  await highBtn.click();
  await page.waitForFunction(() => /0 费用一键合并 1 组/.test(document.querySelector('#ce-atlas #at-alias-feedback')?.textContent || ''));
  assert.equal(await aliasPanel.locator('.at-alias-rules .at-alias-rule-row').count(), 1);
  assert.equal(await page.evaluate(() => window.__mockAiCalls), 0, `${name}: 0-cost merge must NOT invoke AI`);

  // 5. Click "AI 一键自动整理重名" -> MUST show inline confirmation card first (zero silent billing!)
  await aliasPanel.locator('[data-alias-act="aiAuto"]').click();
  const confirmCard = aliasPanel.locator('.at-alias-confirm');
  await confirmCard.waitFor({ state: 'visible', timeout: 5000 });
  assert.equal(await page.evaluate(() => window.__mockAiCalls), 0, `${name}: clicking AI button must confirm before sending!`);
  const confirmText = await confirmCard.textContent();
  assert.match(confirmText || '', /待审人物总数：\s*\d+\s*位/);
  assert.match(confirmText || '', /预计请求次数：\s*1\s*次/);
  await page.screenshot({ path: join(SHOT_DIR, `m12-${name}-02-alias-ai-confirm.png`) });

  // 6. Confirm AI run -> executes offline mock -> merges 黑鸦->顾言 (`AI 自动`), skips 夜面/白露 (`secret_guise`) & 陆山/陆山河 (`distinct`)!
  await confirmCard.locator('[data-alias-act="aiConfirm"]').click();
  await page.waitForFunction(() => /AI 自动合并 1 组/.test(document.querySelector('#ce-atlas #at-alias-feedback')?.textContent || ''));
  assert.equal(await page.evaluate(() => window.__mockAiCalls), 1, `${name}: expected exactly 1 mocked AI call`);

  const fbText = await aliasPanel.locator('#at-alias-feedback').textContent();
  assert.match(fbText || '', /AI 自动合并 1 组、识别身份连线 1 组（1 组表里同身，已自动防剧透生效）、自动跳过 1 组非同人/);
  assert.ok(!(fbText || '').includes('夜面') && !(fbText || '').includes('白露'), `${name}: AI summary banner must NOT leak linked character names`);
  assert.equal(await aliasPanel.locator('.at-alias-rules .at-alias-rule-row').count(), 2);
  assert.equal(await aliasPanel.locator('.at-alias-rules .at-alias-auto-badge').count(), 1);
  assert.ok(await aliasPanel.locator('[data-alias-act="undoAllAuto"]').isVisible(), `${name}: bulk AI undo button should appear`);

  // Verify collapsible anti-spoiler identity-links panel is CLOSED by default without leaking names
  const idLinkPanel = aliasPanel.locator('.at-idlink-panel');
  assert.equal(await idLinkPanel.evaluate((el) => el.open), false, `${name}: .at-idlink-panel must be closed by default`);
  const idSummaryText = await idLinkPanel.locator('summary').textContent();
  assert.match(idSummaryText || '', /身份连线管理（共 1 条/);
  assert.match(idSummaryText || '', /防剧透折叠/);
  assert.ok(!(idSummaryText || '').includes('夜面') && !(idSummaryText || '').includes('白露'), `${name}: collapsed summary must NOT leak linked character names`);

  // Open .at-idlink-panel & .at-alias-dismissed to verify M15 identity link & non-same-person skip
  await idLinkPanel.locator('summary').click();
  const idListText = await idLinkPanel.locator('.at-idlink-list').textContent();
  assert.match(idListText || '', /白露\s*⇄\s*夜面|夜面\s*⇄\s*白露/);
  assert.match(idListText || '', /表里同身/);

  await aliasPanel.locator('.at-alias-dismissed summary').click();
  const dismissedText = await aliasPanel.locator('.at-alias-dismissed').textContent();
  assert.match(dismissedText || '', /陆山 ≠ 陆山河|陆山河 ≠ 陆山/);

  const overflowAfterAi = await page.evaluate(() => {
    const art = document.querySelector('#ce-atlas .ws-layer article');
    return art ? art.scrollWidth - art.clientWidth : 0;
  });
  assert.ok(overflowAfterAi <= 2, `${name}: post-AI modal overflowed horizontally by ${overflowAfterAi}px`);
  await page.screenshot({ path: join(SHOT_DIR, `m12-${name}-03-alias-ai-result.png`) });

  // 7. Click "一键撤销全部 AI 合并" -> removes AI rules ONLY, preserves 0-cost/manual rule 沈 -> 沈知遥!
  await aliasPanel.locator('[data-alias-act="undoAllAuto"]').click();
  await page.waitForFunction(() => /已撤销 1 条 AI 自动合并/.test(document.querySelector('#ce-atlas #at-alias-feedback')?.textContent || ''));
  assert.equal(await aliasPanel.locator('.at-alias-rules .at-alias-rule-row').count(), 1);
  assert.equal(await aliasPanel.locator('.at-alias-rules .at-alias-auto-badge').count(), 0);
  await page.screenshot({ path: join(SHOT_DIR, `m12-${name}-04-alias-after-undo-ai.png`) });

  // 8. Test credential guard in manual merge
  await aliasPanel.locator('#at-alias-from').fill('sk-1234567890abcdefghij');
  await aliasPanel.locator('#at-alias-to').fill('顾言');
  await aliasPanel.locator('[data-alias-act="manualMerge"]').click();
  await page.waitForFunction(() => {
    const fb = document.querySelector('#ce-atlas #at-alias-feedback');
    return fb && fb.classList.contains('ws-error') && /凭据|敏感/.test(fb.textContent || '');
  });

  // 9. Close modal, trigger remember() by toggling rough/full mode, verify rule survived intact in IndexedDB!
  await page.locator('#ce-atlas .ws-layer [data-do="back"]').click();
  await page.locator('#ce-atlas .ws-layer').waitFor({ state: 'hidden' });
  await page.locator('#ce-atlas [data-do="rough"]').click();
  await page.waitForTimeout(250);

  const periodAfterRemember = await page.evaluate(() => window.__readPeriods());
  assert.equal(periodAfterRemember?.focus?.enabled, true, `${name}: focus.enabled should be persisted by remember()`);
  assert.deepEqual(
    periodAfterRemember?.aliases?.merges,
    [{ kind: 'person', from: '沈', to: '沈知遥', reason: '高置信原文别名' }],
    `${name}: aliases.merges MUST survive remember() without being wiped!`,
  );

  assert.deepEqual(errors, [], `${name}: unexpected runtime errors: ${errors.join('; ')}`);
  await context.close();
  console.log(`[PASS] ${name} (${viewport.width}x${viewport.height})`);
}

const browser = await chromium.launch();
try {
  await runViewport(browser, 'desktop', { width: 1440, height: 900 });
  await runViewport(browser, 'mobile', { width: 390, height: 844 });
} finally {
  await browser.close();
}
console.log('ALL M12 ENTITY ALIASES (AI + 0-COST) E2E CHECKS PASSED. Screenshots saved to:', SHOT_DIR);
