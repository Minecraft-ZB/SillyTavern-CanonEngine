// Comprehensive UI polish & error-state visual audit script for WorldLoom (SillyTavern-CanonEngine).
// Captures full-viewport Desktop (1440x900) and Mobile (390x844) screenshots across all 7 UI centers,
// asserts pageerror === 0, zero horizontal overflow (<= 2px), zero native confirm/alert, zero button
// occlusion/clipping, zero credential leaks, and writes audit-report.json alongside the PNGs.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';

const { chromium } = createRequire(process.env.PLAYWRIGHT_PATH || import.meta.url)('playwright');

const DEFAULT_SHOT_ROOT =
  'C:/Users/13901/.gemini/antigravity/brain/b22be1c6-c915-4cdc-b322-0a64c7c8f10b/screenshots';
const ROUND = process.env.AUDIT_ROUND || 'round1';
const SHOT_DIR = resolve(process.env.AUDIT_SHOTS || join(DEFAULT_SHOT_ROOT, ROUND));
mkdirSync(SHOT_DIR, { recursive: true });

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };

const packText = readFileSync('examples/demo/demo.canon.json', 'utf8');

// Build a self-contained browser harness directly from src/ so all real UI modules + style.css run in Chromium.
const harnessBundle = await build({
  stdin: {
    contents: `
      export { searchRows } from './src/v2/search-index';
      export { assetRows, sha256, baseKey, CanonEngine, DEFAULT_SETTINGS, validatePackText } from './src/core';
      export { StHost } from './src/hosts/sillytavern/st';
      export { mountUi, refreshUi } from './src/hosts/sillytavern/ui';
      export { accountSettings } from './src/hosts/sillytavern/settings';
      export { openAtlas } from './src/hosts/sillytavern/atlas-ui';
      export { openLoreManager } from './src/hosts/sillytavern/lore-manager';
      export { openCheckup } from './src/hosts/sillytavern/checkup-ui';
      export { openWorkshop, leaveWorkshop } from './src/hosts/sillytavern/workshop';
      export { openPrompts } from './src/hosts/sillytavern/prompt-ui';
      export { openOriginalOrder } from './src/hosts/sillytavern/original-order-ui';
    `,
    resolveDir: process.cwd(),
  },
  format: 'iife',
  globalName: 'AuditHarness',
  bundle: true,
  write: false,
});

const results = {
  round: ROUND,
  shotDir: SHOT_DIR,
  startedAt: new Date().toISOString(),
  screenshots: [],
  checks: [],
  pageErrors: [],
  nativeDialogs: [],
  scenarioErrors: [],
};

function recordCheck(name, ok, detail = '') {
  results.checks.push({ name, ok: !!ok, detail });
  const icon = ok ? 'PASS' : 'FAIL';
  console.log(`[${icon}] ${name}${detail ? ' — ' + detail : ''}`);
}

async function revealElement(locator) {
  await locator.evaluate((el) => {
    let cur = el.parentElement;
    while (cur) {
      if (cur.tagName === 'DETAILS') cur.open = true;
      cur = cur.parentElement;
    }
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
  });
}

async function inspectLayout(page, dialogSel, opts = {}) {
  const topOverlaySel = opts.topOverlaySel || '';
  return page.evaluate(
    ({ dialogSel, topOverlaySel }) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const root = document.querySelector(dialogSel);
      if (!root) return { missingRoot: true, overflows: [], buttonIssues: [], leakedSecret: false };

      const isVisible = (el) => {
        if (!el || el.hidden) return false;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };

      // Find whether an active overlay/confirm modal sits above the dialog
      let overlay = null;
      if (topOverlaySel) {
        const cand = document.querySelector(topOverlaySel);
        if (cand && isVisible(cand)) overlay = cand;
      }
      if (!overlay) {
        const autoOverlay = document.querySelector(
          'dialog.ce-confirm-dialog[open], #ce-lm-confirm:not([hidden]), .ce-lm-confirm:not([hidden]), .ws-layer:not([hidden]), .cp-confirm:not([hidden])',
        );
        if (autoOverlay && isVisible(autoOverlay)) overlay = autoOverlay;
      }

      const scope = overlay || root;
      const overflowNodes = [
        scope,
        ...scope.querySelectorAll(
          'header,footer,main,nav,section,article,aside,.pane,.scroll,.dock,.grid,.tabs,.ws-row,.oo-list,.oo-tools,.oo-kinds,.ce-err-card,.ce-empty-state,.ce-partial-bar,.ce-lm-filters,.ce-lm-presets,.ce-lm-list,.ce-ck-list,button',
        ),
      ];
      const seen = new Set();
      const overflows = [];
      for (const el of overflowNodes) {
        if (seen.has(el) || !isVisible(el)) continue;
        seen.add(el);
        // Ignore intentionally closed <details> descendants
        const closedDetails = el.closest('details:not([open])');
        if (closedDetails && !el.closest('summary')) continue;
        if (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2) {
          overflows.push({
            tag: el.tagName.toLowerCase(),
            id: el.id || '',
            cls: typeof el.className === 'string' ? el.className.slice(0, 60) : '',
            text: (el.textContent || '').trim().slice(0, 32),
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
            diff: el.scrollWidth - el.clientWidth,
          });
        }
      }

      const buttonIssues = [];
      for (const btn of scope.querySelectorAll('button')) {
        if (!isVisible(btn)) continue;
        const closedDetails = btn.closest('details:not([open])');
        if (closedDetails && !btn.closest('summary')) continue;
        const r = btn.getBoundingClientRect();
        const label = (btn.textContent || btn.getAttribute('aria-label') || '').trim().slice(0, 30);
        if (r.width < 16 || r.height < 20) {
          buttonIssues.push({ kind: 'squished', label, w: Math.round(r.width), h: Math.round(r.height) });
        }
        if (r.left < -1 || r.right > vw + 1) {
          buttonIssues.push({
            kind: 'offscreen-x',
            label,
            left: Math.round(r.left),
            right: Math.round(r.right),
            vw,
          });
        }
        // Only test elementFromPoint when the button center is inside viewport and within its scrollable parent
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        if (cx >= 1 && cx <= vw - 1 && cy >= 1 && cy <= vh - 1) {
          let clippedByScroller = false;
          let p = btn.parentElement;
          while (p && p !== document.body) {
            const pcs = getComputedStyle(p);
            if (/(auto|scroll|hidden|clip)/.test(pcs.overflowY + ' ' + pcs.overflowX)) {
              const pr = p.getBoundingClientRect();
              if (cy < pr.top + 1 || cy > pr.bottom - 1 || cx < pr.left + 1 || cx > pr.right - 1) {
                clippedByScroller = true;
                break;
              }
            }
            p = p.parentElement;
          }
          if (!clippedByScroller) {
            const hit = document.elementFromPoint(cx, cy);
            if (hit && hit !== btn && !btn.contains(hit) && !hit.contains(btn)) {
              buttonIssues.push({
                kind: 'occluded',
                label,
                hit: `${hit.tagName.toLowerCase()}${hit.id ? '#' + hit.id : ''}.${String(hit.className || '').slice(0, 30)}`,
              });
            }
          }
        }
      }

      const fullHtml = document.body.innerHTML;
      const leakedSecret = fullHtml.includes('sk-' + 'test-secret-9999');
      const nativeDialogs = Array.isArray(window.__nativeDialogs) ? window.__nativeDialogs.slice() : [];
      return { missingRoot: false, overflows, buttonIssues, leakedSecret, nativeDialogs };
    },
    { dialogSel, topOverlaySel },
  );
}

async function captureAndAudit(page, id, desc, dialogSel, opts = {}) {
  const filePath = join(SHOT_DIR, `${id}.png`);
  // Always full viewport screenshot (never clipped)
  await page.screenshot({ path: filePath, fullPage: false });
  const vp = page.viewportSize();
  const audit = await inspectLayout(page, dialogSel, opts);
  const ok =
    !audit.missingRoot &&
    audit.overflows.length === 0 &&
    audit.buttonIssues.length === 0 &&
    !audit.leakedSecret &&
    audit.nativeDialogs.length === 0;
  results.screenshots.push({
    id,
    desc,
    path: filePath,
    viewport: `${vp.width}x${vp.height}`,
    dialog: dialogSel,
    ok,
    overflows: audit.overflows,
    buttonIssues: audit.buttonIssues,
    leakedSecret: audit.leakedSecret,
  });
  if (audit.nativeDialogs.length) {
    results.nativeDialogs.push(...audit.nativeDialogs.map((d) => ({ shot: id, ...d })));
  }
  const issues = [];
  if (audit.missingRoot) issues.push(`missing ${dialogSel}`);
  if (audit.overflows.length) issues.push(`overflow(${audit.overflows.length}): ${JSON.stringify(audit.overflows.slice(0, 3))}`);
  if (audit.buttonIssues.length) issues.push(`btn(${audit.buttonIssues.length}): ${JSON.stringify(audit.buttonIssues.slice(0, 3))}`);
  if (audit.leakedSecret) issues.push('SECRET LEAKED!');
  if (audit.nativeDialogs.length) issues.push(`NATIVE DIALOG CALLED: ${JSON.stringify(audit.nativeDialogs)}`);
  recordCheck(`shot:${id} (${vp.width}x${vp.height}) ${desc}`, ok, issues.join(' | '));
  return { filePath, audit };
}

async function createAuditPage(browser, viewport = DESKTOP, opts = {}) {
  const withCheckpoint = opts.withCheckpoint !== false;
  const page = await browser.newPage({
    viewport,
    isMobile: viewport.width < 900,
    hasTouch: viewport.width < 900,
  });
  page.setDefaultTimeout(7000);
  page.on('pageerror', (err) => {
    const msg = String(err?.stack || err?.message || err);
    results.pageErrors.push(msg);
    console.error('[PAGEERROR]', msg);
  });

  // Synthetic alternate pack for SQL sync checkup alert
  const altPackObj = JSON.parse(packText);
  altPackObj.version = '1.99.0-sql';
  altPackObj.entities = [
    ...(altPackObj.entities || []),
    { id: 'npc_harbor_master', kind: 'person', name: '港务官老陈', summary: '负责雾港船只进出登记。', aliases: ['陈伯'] },
  ];
  const altPackText = JSON.stringify(altPackObj);

  let savedAtlasText = altPackText;

  await page.route('**/*', async (route) => {
    const url = route.request().url();
    if (url.endsWith('/world-info.js')) {
      return route.fulfill({
        contentType: 'text/javascript',
        body: "export const world_info={charLore:[{name:'Harbor',extraBooks:['航线图']}]},selected_world_info=['不相关全局书'];",
      });
    }
    if (url.endsWith('.js')) {
      return route.fulfill({ contentType: 'text/javascript', body: 'export {}' });
    }
    if (url === 'http://localhost/synthetic') {
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <style>
    body { margin: 0; background: #14151a; color: #eceef6; font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
    main#sheld { max-width: 1040px; margin: 24px auto; padding: 0 16px; }
    #send_form { height: 72px; border: 1px solid #2b2f3d; border-radius: 10px; background: #1a1d26; margin-top: 12px; }
    #extensions_settings { max-width: 420px; margin: 16px auto; }
  </style>
</head>
<body>
  <main id="sheld"><div id="send_form"></div></main>
  <div id="extensions_settings"></div>
</body>
</html>`,
      });
    }
    if (url.endsWith('/api/plugins/canon-memory/atlas')) {
      const failAtlas = await page.evaluate(() => window.__mockAtlasApiError || '');
      if (failAtlas === 'offline') return route.abort('failed');
      if (failAtlas === '502') {
        return route.fulfill({ status: 502, contentType: 'text/plain', body: '502 Bad Gateway' });
      }
      const body = route.request().postDataJSON();
      if (body?.action === 'read') {
        return route.fulfill({ json: { text: savedAtlasText } });
      }
      savedAtlasText = body?.text || '';
      return route.fulfill({
        json: { digest: createHash('sha256').update(JSON.stringify(savedAtlasText)).digest('hex') },
      });
    }
    if (url.endsWith('/api/plugins/canon-memory/search')) {
      return route.fulfill({
        json: { scope: 'audit', revision: 1, count: 0, hits: [], proof: '', assetCount: 0, assetProof: '' },
      });
    }
    return route.fulfill({ json: {} });
  });

  await page.goto('http://localhost/synthetic');
  await page.addStyleTag({ path: 'style.css' });
  await page.addScriptTag({ content: harnessBundle.outputFiles[0].text });

  const scope = await page.evaluate(
    (p) => AuditHarness.sha256(JSON.stringify(['audit-chat', 's1', 'b1', AuditHarness.validatePackText(p).loaded.hash])),
    packText,
  );
  if (withCheckpoint) {
    await page.addScriptTag({
      content: `var __CANON_CHECKPOINT__=${JSON.stringify(scope)};\n${harnessBundle.outputFiles[0].text}`,
    });
  }

  await page.evaluate(
    async ({ p, altPack }) => {
      // Instrument native dialogs — MUST NEVER be called!
      window.__nativeDialogs = [];
      window.confirm = (msg) => {
        window.__nativeDialogs.push({ type: 'confirm', msg: String(msg) });
        return false;
      };
      window.alert = (msg) => {
        window.__nativeDialogs.push({ type: 'alert', msg: String(msg) });
      };
      window.prompt = (msg) => {
        window.__nativeDialogs.push({ type: 'prompt', msg: String(msg) });
        return null;
      };

      // Suppress download click navigation noise during backup export
      const origCreate = document.createElement.bind(document);
      document.createElement = function (tag, options) {
        const node = origCreate(tag, options);
        if (String(tag).toLowerCase() === 'a') {
          node.click = () => {
            window.__lastDownload = node.download || 'backup.json';
          };
        }
        return node;
      };

      window.__mockLoreError = null;
      window.__mockAtlasApiError = '';
      window.__mockWorldMode = 'rich'; // 'rich' | 'atlas'
      window.__atlasMockMode = 'ok'; // 'ok' | 'hold_partial' | 'err_429' | 'err_offline'
      window.__atlasWaiters = [];
      window.__workshopMockMode = 'proposal'; // 'proposal' | 'err'
      window.__workshopMockError = null;
      window.__workshopCalls = 0;

      const atlasBooks = {
        船坞: [
          {
            uid: 1,
            comment: '人物 · 守塔人阿久',
            content: '阿久负责看守雾港北岸的石造灯塔，每逢暴风雨夜便会点燃主灯引导迷航船只。',
            key: ['阿久', '灯塔'],
            constant: true,
          },
          {
            uid: 2,
            comment: '剧情 · 浓雾封港',
            content: '若海上出现持续浓雾，港务官会发布封港令，商船必须向守塔人申请护航。',
            key: ['浓雾', '护航'],
          },
          {
            uid: 3,
            comment: '地点 · 雾港旧船坞',
            content: '旧船坞建于二十年前，如今停泊着等待修缮的木质帆船与货驳。',
            key: ['船坞', '雾港'],
          },
          {
            uid: 4,
            comment: '组织 · 港务商会',
            content: '港务商会掌管雾港的关税与船只登记，由老船长陈伯主持日常事务。',
            key: ['商会', '陈伯'],
          },
          {
            uid: 5,
            comment: '排版规则',
            content: '<script>doNotRead</script>',
            key: [],
          },
        ],
        航线图: [
          {
            uid: 11,
            comment: '地点 · 北岸灯塔航道',
            content: '北岸暗礁密布，夜间唯有主灯亮起时方可通航。',
            key: ['航道', '暗礁'],
          },
        ],
      };

      const loreManagerBooks = {
        船坞: [
          {
            uid: 101,
            comment: '第一章 · 雾港初遇',
            content: '2020年8月1日，旅人乘白帆船抵达雾港，在码头遇见守塔人阿久，开启寻找银铃的序幕。',
            key: ['雾港', '初遇'],
            constant: false,
          },
          {
            uid: 102,
            comment: '剧情节点追踪与思路位置',
            content: '每次回复必须在末尾输出 <silu>当前思路</silu><weizhi>当前位置</weizhi> 剧情节点运行状态。',
            key: ['节点'],
            constant: true,
          },
          {
            uid: 103,
            comment: 'MVU_InitVar 变量初始化与状态栏',
            content: '[InitVar] stat_data: { hp: 100, silver: 80 } <StatusPlaceHolder/>',
            key: [],
            constant: true,
          },
          {
            uid: 104,
            comment: '地点 · 雾港灯塔',
            content: '灯塔建于雾港北岸悬崖之上，共有三层，顶层装有铜制聚光镜。',
            key: ['灯塔'],
            constant: false,
          },
          {
            uid: 105,
            comment: '背景 · 雾港关税条例',
            content: '所有入港商船需在日落前向港务商会申报货物清单，逾期双倍计税。',
            key: ['关税', '商会'],
            constant: false,
          },
          {
            uid: 106,
            comment: '旧版废弃设定',
            content: '已停用的旧版参考草稿。',
            key: ['废弃'],
            disable: true,
          },
        ],
        航线图: [
          {
            uid: 201,
            comment: '第二章 · 浓雾护航',
            content: '浓雾骤起，商船请求守塔人阿久点灯指引航道。',
            key: ['浓雾', '护航'],
            constant: false,
          },
        ],
      };

      const context = (window.context = {
        currentUser: { handle: 'auditor' },
        chatMetadata: {},
        extensionSettings: { canonEngine: { uiLang: 'zh', taskProfileId: '__chat__' } },
        chat: [
          {
            name: 'Narrator',
            is_user: false,
            mes: '<content>雾港的钟声在清晨敲响，海面上飘着淡淡的薄雾。</content><player_status>银币 80 · 位置 雾港码头</player_status><silu>检查角色位置与下一幕触发条件</silu>',
            extra: {},
          },
        ],
        characters: [{ name: '雾港', avatar: 'Harbor.png', data: { extensions: { world: '船坞' } } }],
        characterId: 0,
        mainApi: 'openai',
        getCurrentChatId: () => 'audit-chat',
        getChatCompletionModel: () => '演示模型-GPT4o',
        saveSettingsDebounced: () => {
          window.__settingsSaved = (window.__settingsSaved || 0) + 1;
        },
        getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
        ConnectionManagerRequestService: {
          getSupportedProfiles: () => [{ id: 'demo-ds', name: '备用 DeepSeek', model: 'deepseek-chat' }],
        },
        loadWorldInfo: async (name) => {
          if (window.__mockLoreError) {
            throw window.__mockLoreError;
          }
          const src = window.__mockWorldMode === 'atlas' ? atlasBooks : loreManagerBooks;
          const arr = src[name] || [];
          const entries = {};
          for (const item of arr) entries[String(item.uid)] = { ...item };
          return { entries };
        },
        saveWorldInfo: async () => ({ ok: true }),
        generateTaskSenders: {
          sendOpenAIRequest: async (kind, prompt, signal, opts) => {
            const sys = String(prompt?.[0]?.content || '');
            const usr = String(prompt?.[1]?.content || '');

            // Distinguish Atlas requests vs Workshop requests
            const isAtlasReview = sys.includes('独立终审');
            const isAtlasExtract = sys.includes('世界书') || sys.includes('逐字引文') || sys.includes('提取');
            const isWorkshop = !isAtlasReview && (sys.includes('canon_propose') || sys.includes('edits') || sys.includes('工作台'));

            if (isWorkshop) {
              if (window.__workshopMockError) {
                const errSpec = window.__workshopMockError;
                if (errSpec.type === 'TypeError') throw new TypeError(errSpec.message);
                throw new Error(errSpec.message);
              }
              window.__workshopCalls++;
              if (window.__workshopCalls % 2 === 1) {
                return {
                  choices: [{ message: { content: JSON.stringify({ read: [{ id: 'settings' }] }) } }],
                  usage: { prompt_tokens: 42, completion_tokens: 18 },
                };
              }
              return {
                choices: [
                  {
                    message: {
                      content: JSON.stringify({
                        answer: '已查阅本局设置，建议将返修次数上限 `maxRepairs` 从 2 次调整为 3 次，以提升长段剧情的容错率。',
                        edits: [
                          {
                            id: 'settings',
                            field: 'maxRepairs',
                            before: '2',
                            after: '3',
                            why: '为复杂回合多留一次自动修正机会',
                          },
                        ],
                      }),
                    },
                  },
                ],
                usage: { prompt_tokens: 68, completion_tokens: 45 },
              };
            }

            // Atlas requests
            if (window.__atlasMockMode === 'err_429') {
              throw new Error('HTTP 429 Too Many Requests: rate limit exceeded per minute (RPM limit)');
            }
            if (window.__atlasMockMode === 'err_offline') {
              throw new TypeError('Failed to fetch (ERR_NETWORK)');
            }

            const rows = JSON.parse(usr);
            if (window.__atlasMockMode === 'hold_partial') {
              if (!isAtlasReview) {
                await new Promise((resolve, reject) => {
                  window.__atlasWaiters.push(resolve);
                  signal?.addEventListener('abort', () => reject(signal.reason || new Error('aborted')), { once: true });
                });
                return JSON.stringify({
                  entries: rows.map(({ id, body, title }) => ({
                    id,
                    items: [
                      title.includes('人物')
                        ? { kind: 'person', name: '阿久', text: '阿久负责看守雾港灯塔，暴风雨夜点燃主灯。', quote: '阿久负责看守雾港北岸的石造灯塔' }
                        : title.includes('组织')
                          ? { kind: 'org', name: '港务商会', text: '港务商会掌管关税与船只登记。', quote: '港务商会掌管雾港的关税与船只登记' }
                          : title.includes('地点')
                            ? { kind: 'place', name: title.replace(/^地点\s*·\s*/, ''), text: body, quote: body.slice(0, 60) }
                            : { kind: 'quest', name: '申请护航', condition: '海上出现持续浓雾', keys: ['浓雾', '商船'], text: body, quote: body.slice(0, 60) },
                    ],
                  })),
                });
              }
              // In review phase: intentionally fail "浓雾封港" with 429 to produce partial success!
              if (rows.some((r) => String(r.title || '').includes('浓雾'))) {
                throw new Error('HTTP 429 Too Many Requests: rate limit exceeded per minute');
              }
              return JSON.stringify({ reviews: rows.map(({ id }) => ({ id, issues: [] })) });
            }

            // Normal ok mode
            if (isAtlasReview) {
              return JSON.stringify({ reviews: rows.map(({ id }) => ({ id, issues: [] })) });
            }
            return JSON.stringify({
              entries: rows.map(({ id, body, title }) => ({
                id,
                items: [
                  title.includes('人物')
                    ? { kind: 'person', name: '阿久', text: '阿久负责看守雾港灯塔。', quote: '阿久负责看守雾港北岸的石造灯塔' }
                    : title.includes('组织')
                      ? { kind: 'org', name: '港务商会', text: '港务商会掌管关税与船只登记。', quote: '港务商会掌管雾港的关税与船只登记' }
                      : title.includes('地点')
                        ? { kind: 'place', name: title.replace(/^地点\s*·\s*/, ''), text: body, quote: body.slice(0, 60) }
                        : { kind: 'quest', name: '申请护航', condition: '海上出现持续浓雾', keys: ['浓雾', '商船'], text: body, quote: body.slice(0, 60) },
                ],
              })),
            });
          },
        },
        eventTypes: new Proxy({}, { get: (_, k) => k }),
        eventSource: { on() {}, makeFirst() {}, removeListener() {} },
      });
      window.SillyTavern = { getContext: () => context };

      const host = (window.host = new AuditHarness.StHost({}));
      host.save = async () => {
        const camp = host.getCampaign();
        if (camp) camp.saveToken = 'sv-audit';
      };
      host.verifySaved = async () => ({ ok: true });
      host.lore.entries = async () => [
        { uid: '101', comment: '第一章 · 雾港初遇', content: '旅人乘白帆船抵达雾港。', keys: ['雾港'] },
        { uid: '104', comment: '地点 · 雾港灯塔', content: '灯塔位于北岸悬崖之上。', keys: ['灯塔'] },
      ];

      const engine = (window.engine = new AuditHarness.CanonEngine(host));
      await engine.bind(p, { mode: 'new', startTick: 2010 });
      const c = engine.campaign();
      c.sessionId = 's1';
      c.branchId = 'b1';
      await engine.reconcile('audit-chat', { allowModel: false });
      engine.status = { phase: 'idle' };
      c.recoveryState = { status: 'ok' };
      c.binding.originDate = { y: 2020, m: 8, d: 1 };

      // Attach realistic originalLine & originalOrder (NO side lines so Side Lines empty state is authentic!)
      const origRows = [
        {
          id: 'ev_prologue',
          title: '序幕 · 白帆抵港',
          summary: '商船穿过薄雾靠岸，守塔人阿久在码头清点入港船只。',
          source: '船坞 · #101',
          tick: 2010,
          timeNote: '日期 · 推定',
          story: { kind: 'main', reason: '主线序幕' },
        },
        {
          id: 'ev_fog',
          title: '第一幕 · 浓雾封港',
          summary: '海上骤起浓雾，港务官发布封港令，商船向灯塔申请护航。',
          source: '航线图 · #201',
          tick: 2400,
          timeNote: '日期 · 推定',
          story: { kind: 'main', reason: '主线转折' },
        },
        {
          id: 'ev_bell',
          title: '第二幕 · 寻觅银铃',
          summary: '船长委托旅人前往旧船坞打听失落银铃的下落。',
          source: '船坞 · #104',
          tick: 3200,
          timeNote: '日期 · 推定',
          story: { kind: 'main', reason: '主线推进' },
        },
        {
          id: 'ev_storm',
          title: '第三幕 · 暴雨守灯',
          summary: '暴风雨夜主灯突然熄灭，众人合力抢修铜制聚光镜。',
          source: '船坞 · #105',
          tick: 4800,
          timeNote: '日期 · 推定',
          story: { kind: 'main', reason: '主线高潮' },
        },
        {
          id: 'ev_legend',
          title: '旧闻 · 海妖歌谣',
          summary: '港民口耳相传的虚构传说，仅供世界观氛围参考。',
          source: '船坞 · #106',
          tick: 1500,
          timeNote: '日期 · 推定',
          story: { kind: 'fiction', reason: '书中传说' },
        },
      ];
      c.originalLine = origRows;
      c.originalOrder = {
        version: 1,
        ids: ['ev_prologue', 'ev_fog', 'ev_bell', 'ev_storm'],
        startId: 'ev_fog',
      };
      c.sideLines = [];

      const settings = () => AuditHarness.accountSettings(context.extensionSettings);
      settings().uiLang = 'zh';
      settings().taskProfileId = '__chat__';
      host.settings = settings;
      AuditHarness.mountUi(engine, host, settings, () => null);
      window.__altPackText = altPack;
    },
    { p: packText, altPack: altPackText },
  );

  return page;
}

async function openHub(page) {
  await page.locator('#canon-engine-top-button').click();
  await page.locator('#ce-hub[open]').waitFor();
}

async function closeAllDialogs(page) {
  await page.evaluate(() => {
    AuditHarness.leaveWorkshop?.();
    for (const d of document.querySelectorAll('dialog[open]')) {
      try {
        d.close();
      } catch {
        /* ignore */
      }
      if (d.id !== 'ce-hub') d.remove();
    }
    document.getElementById('ce-atlas-resume')?.remove();
  });
}

async function runScenario(name, fn) {
  console.log(`\n========== ${name} ==========`);
  try {
    await fn();
  } catch (err) {
    const msg = String(err?.stack || err?.message || err);
    results.scenarioErrors.push({ scenario: name, error: msg });
    console.error(`[SCENARIO ERROR] ${name}:`, msg);
  }
}

const browser = await chromium.launch();
try {
  // =========================================================================
  // 1. 主菜单 #ce-hub (Desktop + Mobile)
  // =========================================================================
  await runScenario('1. 主菜单 #ce-hub', async () => {
    const page = await createAuditPage(browser, DESKTOP);
    try {
      const topBtnCount = await page.locator('#canon-engine-status button:not(.canon-quick-pill):visible').count();
      recordCheck('hub:single-launcher-button', topBtnCount === 1, `visible=${topBtnCount}`);
      await openHub(page);
      await captureAndAudit(page, '01-hub-desktop', '主菜单桌面首屏', '#ce-hub');
      await page.setViewportSize(MOBILE);
      await page.waitForTimeout(120);
      await captureAndAudit(page, '01-hub-mobile', '主菜单手机首屏', '#ce-hub');
    } finally {
      await page.close();
    }
  });

  // =========================================================================
  // 2. 世界解析中心 #ce-atlas
  // =========================================================================
  await runScenario('2. 世界解析中心 #ce-atlas', async () => {
    const page = await createAuditPage(browser, DESKTOP, { withCheckpoint: false });
    try {
      await page.evaluate(() => {
        window.__mockWorldMode = 'atlas';
      });
      await openHub(page);
      await page.locator('#ce-hub[open] [data-act="atlas"]').click();
      const a = page.locator('#ce-atlas');
      await a.waitFor();
      await a.locator('footer').getByText(/扫描完成/).waitFor();

      // 2.1 Step 1 Config (Desktop + Mobile)
      const runBox = await a.locator('[data-do="run"]').boundingBox();
      const runBottom = runBox ? Math.round(runBox.y + runBox.height) : -1;
      const bulkAutoDisabledInit = await a.locator('[data-do="bulkAuto"]').isDisabled();
      recordCheck(
        'atlas:step1-primary-run-above-fold-and-bulkAuto-disabled',
        !!runBox && runBottom <= DESKTOP.height && bulkAutoDisabledInit,
        `runBottom=${runBottom}, bulkAutoDisabled=${bulkAutoDisabledInit}`,
      );
      await captureAndAudit(page, '02-atlas-step1-desktop', '解析中心步骤1配置桌面', '#ce-atlas');
      await page.setViewportSize(MOBILE);
      await page.waitForTimeout(120);
      if (await a.locator('nav [data-pane="0"]').isVisible()) {
        await a.locator('nav [data-pane="0"]').click();
      }
      await captureAndAudit(page, '02-atlas-step1-mobile', '解析中心步骤1配置手机', '#ce-atlas');
      await page.setViewportSize(DESKTOP);
      await page.waitForTimeout(120);

      // 2.2 Inline validation (timeout / retries out of range)
      const timeoutInput = a.locator('#at-timeout');
      const retriesInput = a.locator('#at-retries');
      await revealElement(timeoutInput);
      await timeoutInput.fill('999999');
      await timeoutInput.dispatchEvent('input');
      await timeoutInput.dispatchEvent('change');
      await timeoutInput.blur();
      await revealElement(retriesInput);
      await retriesInput.fill('9');
      await retriesInput.dispatchEvent('input');
      await retriesInput.dispatchEvent('change');
      await retriesInput.blur();
      await page.waitForTimeout(150);

      const invalidCfgCount = await a.locator('.ce-field-invalid, [aria-invalid="true"]').count();
      const errMsgCfgCount = await a.locator('.ce-field-err:visible').count();
      recordCheck(
        'atlas:inline-validation-config',
        invalidCfgCount >= 2 && errMsgCfgCount >= 2,
        `invalid=${invalidCfgCount}, msgs=${errMsgCfgCount}`,
      );
      await captureAndAudit(page, '03-atlas-validation-config-desktop', '解析中心表单内联校验红框', '#ce-atlas');

      // Restore valid values & set merge=1, retries=0, parallel=2 for deterministic running + partial failure
      await timeoutInput.fill('300');
      await timeoutInput.dispatchEvent('input');
      await timeoutInput.dispatchEvent('change');
      await retriesInput.fill('0');
      await retriesInput.dispatchEvent('input');
      await retriesInput.dispatchEvent('change');
      const mergeInput = a.locator('#at-merge');
      await revealElement(mergeInput);
      await mergeInput.fill('1');
      const parallelInput = a.locator('#at-parallel');
      await revealElement(parallelInput);
      await parallelInput.fill('2');
      await page.waitForTimeout(100);

      // 2.3 Step 2 Running loading state (Desktop + Mobile)
      await page.evaluate(() => {
        window.__atlasMockMode = 'hold_partial';
        window.__atlasWaiters = [];
      });
      await revealElement(a.locator('[data-do="run"]'));
      await a.locator('[data-do="run"]').click();
      await a.locator('.ws-layer:not([hidden]) [data-do="yes"]').click();
      await a.locator('#at-dashboard:visible').waitFor();
      await page.waitForFunction(() => window.__atlasWaiters.length >= 1);
      await page.waitForTimeout(200);

      await captureAndAudit(page, '04-atlas-running-desktop', '解析中心步骤2运行中桌面', '#ce-atlas');
      await page.setViewportSize(MOBILE);
      await page.waitForTimeout(120);
      await captureAndAudit(page, '04-atlas-running-mobile', '解析中心步骤2运行中手机', '#ce-atlas');
      await page.setViewportSize(DESKTOP);
      await page.waitForTimeout(120);

      // 2.4 Partial success state (release waiters -> 4 succeed, 1 fails with 429)
      // Release waiters repeatedly as queued batches arrive
      const releaser = setInterval(() => {
        page.evaluate(() => {
          while (window.__atlasWaiters.length) {
            const fn = window.__atlasWaiters.shift();
            fn();
          }
        }).catch(() => {});
      }, 120);
      try {
        await a.locator('[data-do="report"]:visible').waitFor({ timeout: 10000 });
      } finally {
        clearInterval(releaser);
      }
      await page.waitForTimeout(200);

      const failedOnlyBtn = a.locator('[data-do="failedOnly"]');
      await revealElement(failedOnlyBtn);
      const failedBtnEnabled = await failedOnlyBtn.isEnabled();
      recordCheck('atlas:partial-failedOnly-enabled', failedBtnEnabled, `enabled=${failedBtnEnabled}`);
      await captureAndAudit(page, '05-atlas-partial-main-desktop', '解析中心部分成功主界面', '#ce-atlas');

      // Open dashboard report to inspect renderPartialBanner + failedOnly + renderErrorCard
      await a.locator('[data-do="report"]').click();
      await a.locator('#at-dashboard:visible').waitFor();
      await page.waitForTimeout(150);
      const hasPartialBar = (await a.locator('#at-dashboard .ce-partial-bar').count()) > 0;
      const hasDashRetryBtn =
        (await a.locator('#at-dashboard [data-do="retryFailed"], #at-dashboard [data-do="failedOnly"]').count()) > 0;
      const hasDashErrCard = (await a.locator('#at-dashboard .ce-err-card').count()) > 0;
      const dashRawCollapsed = await a
        .locator('#at-dashboard .ce-err-raw')
        .first()
        .evaluate((el) => !el.open)
        .catch(() => false);
      recordCheck(
        'atlas:partial-report-banner-and-errcard',
        hasPartialBar && hasDashRetryBtn && hasDashErrCard && dashRawCollapsed,
        `partialBar=${hasPartialBar}, retryBtn=${hasDashRetryBtn}, errCard=${hasDashErrCard}, rawCollapsed=${dashRawCollapsed}`,
      );
      await captureAndAudit(page, '05-atlas-partial-report-desktop', '解析中心部分成功报告与重跑', '#ce-atlas');
      await a.locator('[data-do="report"]').click();
      await page.waitForTimeout(150);

      // 2.5 Step 3 Review list + Multi-select batch toolbar + Editor empty-name validation
      await a.locator('[data-do="selectAll"]').click();
      await a.locator('#at-batch-actions:visible').waitFor();
      await a.locator('#at-list button').filter({ hasText: '守塔人' }).first().click();
      await page.waitForTimeout(150);
      await captureAndAudit(page, '06-atlas-review-batch-desktop', '解析中心审核列表与批量栏桌面', '#ce-atlas');

      await page.setViewportSize(MOBILE);
      await page.waitForTimeout(120);
      await a.locator('nav [data-pane="1"]').click();
      await page.waitForTimeout(120);
      await captureAndAudit(page, '06-atlas-review-batch-mobile', '解析中心审核列表与批量栏手机', '#ce-atlas');
      await page.setViewportSize(DESKTOP);
      await page.waitForTimeout(120);

      // Empty name validation in editor
      const nameInput = a.locator('.ws-edit [data-key="name"]').first();
      await nameInput.fill('');
      await nameInput.dispatchEvent('input');
      await nameInput.blur();
      await a.locator('.ws-edit [data-do="approve"]').click().catch(() => {});
      await page.waitForTimeout(150);
      const editorInvalid = await a.locator('.ws-edit .ce-field-invalid, .ws-edit [aria-invalid="true"]').count();
      const editorErrMsg = await a.locator('.ws-edit .ce-field-err:visible').count();
      recordCheck(
        'atlas:inline-validation-empty-name',
        editorInvalid >= 1 && editorErrMsg >= 1,
        `invalid=${editorInvalid}, msgs=${editorErrMsg}`,
      );
      await captureAndAudit(page, '03-atlas-validation-editor-desktop', '解析中心空名称内联红框校验', '#ce-atlas');
      await nameInput.fill('阿久');
      await nameInput.dispatchEvent('input');
      // Save/approve this clean edit so dirty=false before searching/filtering
      await a.locator('.ws-edit [data-do="approve"]').click();
      await page.waitForTimeout(150);
      const dismissErr = a.locator('#at-error-banner button').first();
      if (await dismissErr.isVisible().catch(() => false)) {
        await dismissErr.click().catch(() => {});
      }
      await a.locator('[data-do="selectNone"]').click();

      // 2.6 Empty states (search empty + todo empty)
      await a.locator('#at-find').fill('绝无可能存在的搜索词XYZ');
      await page.waitForTimeout(320);
      const searchEmpty = (await a.locator('#at-list .ce-empty-state').count()) > 0;
      const searchEmptyCta = (await a.locator('#at-list .ce-empty-state button').count()) > 0;
      recordCheck('atlas:empty-search-state', searchEmpty && searchEmptyCta, `empty=${searchEmpty}, cta=${searchEmptyCta}`);
      await captureAndAudit(page, '07-atlas-empty-search-desktop', '解析中心搜索空状态与引导按钮', '#ce-atlas');
      if (searchEmptyCta) {
        await a.locator('#at-list .ce-empty-state button').first().click();
      } else {
        await a.locator('#at-find').fill('');
      }
      await page.waitForTimeout(250);

      // Retry failed item cleanly, approve all, then filter 'todo' to show empty-todo celebratory state!
      await page.evaluate(() => {
        window.__atlasMockMode = 'ok';
      });
      await revealElement(a.locator('[data-do="failedOnly"]'));
      if (await a.locator('[data-do="failedOnly"]').isEnabled()) {
        await a.locator('[data-do="failedOnly"]').click();
        await a.locator('.ws-layer:not([hidden]) [data-do="yes"]').click();
        await a.locator('footer').getByText(/本轮终审完成|已完成/).waitFor({ timeout: 8000 });
      }
      await a.locator('[data-do="bulkAuto"]').click();
      const layerYes = a.locator('.ws-layer:not([hidden]) [data-do="yes"]');
      if (await layerYes.isVisible().catch(() => false)) {
        await layerYes.click();
      }
      await page.waitForTimeout(200);
      await a.locator('#at-filter').selectOption('todo');
      await page.waitForTimeout(200);
      const todoEmpty = (await a.locator('#at-list .ce-empty-state:visible').count()) > 0;
      const todoEmptyCta = (await a.locator('#at-list .ce-empty-state button').count()) > 0;
      const bulkAutoDisabledDone = await a.locator('[data-do="bulkAuto"]').isDisabled();
      recordCheck(
        'atlas:empty-todo-state',
        todoEmpty && todoEmptyCta && bulkAutoDisabledDone,
        `empty=${todoEmpty}, cta=${todoEmptyCta}, bulkAutoDisabled=${bulkAutoDisabledDone}`,
      );
      await captureAndAudit(page, '07-atlas-empty-todo-desktop', '解析中心待审核为空引导第4步', '#ce-atlas');
      await a.locator('#at-filter').selectOption('');

      // 2.7 Error cards: 429 Rate Limit & Offline
      // 429 via single-unit retry/run
      await a.locator('#at-list button').first().click();
      await a.locator('.ws-edit [data-do="retry"]').click().catch(() => {});
      const retryYes = a.locator('.ws-layer:not([hidden]) [data-do="yes"]');
      if (await retryYes.isVisible().catch(() => false)) await retryYes.click();
      await page.waitForTimeout(120);
      await page.evaluate(() => {
        window.__atlasMockMode = 'err_429';
      });
      await a.locator('.ws-edit [data-do="single"]').click();
      await a.locator('.ws-layer:not([hidden]) [data-do="yes"]').click();
      await a.locator('[data-do="report"]:visible').waitFor({ timeout: 8000 });
      // Check if an error card is already visible in main/overlay, else open report
      if ((await a.locator('.ce-err-card:visible').count()) === 0) {
        await a.locator('[data-do="report"]').click();
        await a.locator('#at-dashboard:visible').waitFor();
      }
      await page.waitForTimeout(150);
      const has429Card = (await a.locator('.ce-err-card:visible').count()) > 0;
      recordCheck('atlas:error-429-card', has429Card, `errCards=${await a.locator('.ce-err-card:visible').count()}`);
      await captureAndAudit(page, '08-atlas-error-429-desktop', '解析中心429限流报错卡片', '#ce-atlas');
      if (await a.locator('#at-dashboard:visible').count()) {
        await a.locator('[data-do="report"]').click();
      }

      // Offline via DB read failure (or scan failure)
      await page.evaluate(() => {
        window.__mockAtlasApiError = 'offline';
        window.__atlasMockMode = 'err_offline';
      });
      await revealElement(a.locator('[data-do="read"]'));
      await a.locator('[data-do="read"]').click();
      const readYes = a.locator('.ws-layer:not([hidden]) [data-do="yes"]');
      if (await readYes.isVisible().catch(() => false)) await readYes.click();
      await page.waitForTimeout(300);
      if ((await a.locator('.ce-err-card:visible').count()) === 0) {
        // Fallback: trigger scan with offline loadWorldInfo error
        await page.evaluate(() => {
          window.__mockLoreError = new TypeError('Failed to fetch (ERR_NETWORK)');
        });
        await revealElement(a.locator('[data-do="scan"]'));
        await a.locator('[data-do="scan"]').click();
        await page.waitForTimeout(300);
      }
      const hasOfflineCard = (await a.locator('.ce-err-card:visible').count()) > 0;
      recordCheck('atlas:error-offline-card', hasOfflineCard, `errCards=${await a.locator('.ce-err-card:visible').count()}`);
      await captureAndAudit(page, '08-atlas-error-offline-desktop', '解析中心断网报错卡片', '#ce-atlas');
    } finally {
      await page.close();
    }
  });

  // =========================================================================
  // 3. 世界书批量管理 #ce-lore-manager
  // =========================================================================
  await runScenario('3. 世界书批量管理 #ce-lore-manager', async () => {
    const page = await createAuditPage(browser, DESKTOP);
    try {
      await openHub(page);
      await page.locator('#ce-hub[open] [data-act="lore-manager"]').click();
      const lm = page.locator('#ce-lore-manager');
      await lm.waitFor();
      await lm.locator('.ce-lm-item').first().waitFor();

      // 3.1 Normal list + presets (Desktop + Mobile)
      await captureAndAudit(page, '09-lore-normal-desktop', '世界书管理正常列表与预设桌面', '#ce-lore-manager');
      await page.setViewportSize(MOBILE);
      await page.waitForTimeout(120);
      const lmMobileListH = await lm.locator('#ce-lm-list').evaluate((el) => Math.round(el.getBoundingClientRect().height));
      const lmFirstItemVisible = await lm
        .locator('.ce-lm-item')
        .first()
        .evaluate((el) => {
          const r = el.getBoundingClientRect();
          return r.height >= 40 && r.top < window.innerHeight - 60;
        })
        .catch(() => false);
      recordCheck(
        'lore:mobile-list-usable-height',
        lmMobileListH >= 180 && lmFirstItemVisible,
        `listH=${lmMobileListH}px, firstItemInView=${lmFirstItemVisible}`,
      );
      await captureAndAudit(page, '09-lore-normal-mobile', '世界书管理正常列表与预设手机', '#ce-lore-manager');
      await page.setViewportSize(DESKTOP);
      await page.waitForTimeout(120);

      // 3.2 Filter empty state + clear button
      await lm.locator('#ce-lm-q').fill('找不到的世界书条目XYZ');
      await page.waitForTimeout(200);
      const lmEmpty = (await lm.locator('#ce-lm-list .ce-empty-state').count()) > 0;
      const lmClearBtn = lm.locator('#ce-lm-list .ce-empty-state button').first();
      const hasLmClear = (await lmClearBtn.count()) > 0;
      recordCheck('lore:empty-filter-state', lmEmpty && hasLmClear, `empty=${lmEmpty}, cta=${hasLmClear}`);
      await captureAndAudit(page, '10-lore-empty-desktop', '世界书管理筛选空状态', '#ce-lore-manager');
      if (hasLmClear) {
        await lmClearBtn.click();
        await page.waitForTimeout(150);
        const restored = (await lm.locator('.ce-lm-item').count()) > 0;
        recordCheck('lore:empty-clear-restores-list', restored, `items=${await lm.locator('.ce-lm-item').count()}`);
      } else {
        await lm.locator('#ce-lm-q').fill('');
      }

      // 3.3 Advanced "改写原书开关" embedded confirmation modal (NO native confirm!)
      await lm.locator('[data-preset="story_in_order"]').click();
      await page.waitForTimeout(100);
      await lm.locator('.ce-lm-danger > summary').click();
      await lm.locator('[data-lm="backup-source"]').click();
      await page.waitForFunction(() => {
        const b = document.querySelector('#ce-lore-manager [data-lm="write-source"]');
        return b && !b.disabled;
      });
      await lm.locator('[data-lm="write-source"]').click();
      await page.waitForTimeout(200);
      const nativeCalled = await page.evaluate(() => window.__nativeDialogs.length);
      const confirmVisible =
        (await page
          .locator('#ce-lm-confirm:visible, #ce-lore-manager .ce-lm-confirm:visible, dialog.ce-confirm-dialog[open]')
          .count()) > 0;
      recordCheck(
        'lore:embedded-danger-confirm-no-native',
        nativeCalled === 0 && confirmVisible,
        `nativeConfirm=${nativeCalled}, embeddedModal=${confirmVisible}`,
      );
      await captureAndAudit(page, '11-lore-danger-confirm-desktop', '改写原书开关内嵌二次确认弹窗', '#ce-lore-manager');

      await closeAllDialogs(page);

      // 3.4 Simulated read error card
      await page.evaluate(() => {
        window.__mockLoreError = new TypeError('Failed to fetch: /api/worldinfo/get 502 Bad Gateway');
      });
      await openHub(page);
      await page.locator('#ce-hub[open] [data-act="lore-manager"]').click();
      await lm.waitFor();
      await page.waitForTimeout(250);
      const lmErrCard = (await lm.locator('.ce-err-card:visible').count()) > 0;
      const lmErrKind = await lm
        .locator('.ce-err-card:visible')
        .first()
        .getAttribute('data-err-kind')
        .catch(() => '');
      const lmErrRawCollapsed = await lm
        .locator('.ce-err-raw')
        .first()
        .evaluate((el) => !el.open)
        .catch(() => false);
      recordCheck(
        'lore:read-error-card',
        lmErrCard && lmErrRawCollapsed && lmErrKind !== 'generic',
        `errCard=${lmErrCard}, kind=${lmErrKind}, rawCollapsed=${lmErrRawCollapsed}`,
      );
      await captureAndAudit(page, '12-lore-error-desktop', '世界书管理读取报错卡片', '#ce-lore-manager');
    } finally {
      await page.close();
    }
  });

  // =========================================================================
  // 4. 本局一键体检 #ce-checkup
  // =========================================================================
  await runScenario('4. 本局一键体检 #ce-checkup', async () => {
    const page = await createAuditPage(browser, DESKTOP);
    try {
      await openHub(page);
      await page.locator('#ce-hub[open] [data-act="checkup"]').click();
      const ck = page.locator('#ce-checkup');
      await ck.waitFor();
      await ck.locator('.ce-ck-card').first().waitFor();
      await page.waitForTimeout(150);

      const cardCount = await ck.locator('.ce-ck-card').count();
      const warnCount = await ck.locator('.ce-ck-warn').count();
      const infoCount = await ck.locator('.ce-ck-info').count();
      const okCount = await ck.locator('.ce-ck-ok').count();
      recordCheck(
        'checkup:mixed-states-present',
        cardCount === 6 && warnCount > 0 && okCount > 0,
        `total=${cardCount}, warn=${warnCount}, info=${infoCount}, ok=${okCount}`,
      );
      await captureAndAudit(page, '13-checkup-mixed-desktop', '本局一键体检混合状态桌面', '#ce-checkup');
      await page.setViewportSize(MOBILE);
      await page.waitForTimeout(120);
      await captureAndAudit(page, '13-checkup-mixed-mobile', '本局一键体检混合状态手机', '#ce-checkup');
      await page.setViewportSize(DESKTOP);
      await page.waitForTimeout(120);

      // 4.2 Simulated exception error card via rescan inside #ce-checkup (avoid crashing showHub)
      await page.evaluate(() => {
        window.__origPlayerIdentityView = window.engine.playerIdentityView.bind(window.engine);
        window.engine.playerIdentityView = () => {
          throw new Error('HTTP 503 Service Unavailable: PostgreSQL checkup metadata unavailable');
        };
      });
      await ck.locator('[data-ck="rescan"]').click();
      await ck.locator('.ce-err-card:visible').first().waitFor({ timeout: 5000 });
      await page.waitForTimeout(150);
      const ckErrCard = (await ck.locator('.ce-err-card:visible').count()) > 0;
      const ckErrRawCollapsed = await ck
        .locator('.ce-err-raw')
        .first()
        .evaluate((el) => !el.open)
        .catch(() => false);
      recordCheck('checkup:error-card', ckErrCard && ckErrRawCollapsed, `errCard=${ckErrCard}, rawCollapsed=${ckErrRawCollapsed}`);
      await captureAndAudit(page, '14-checkup-error-desktop', '本局一键体检异常报错卡片', '#ce-checkup');
    } finally {
      await page.close();
    }
  });

  // =========================================================================
  // 5. AI 工作台 #ce-workshop (Normal + Empty + 6 API Errors + Inline Validation)
  // =========================================================================
  await runScenario('5. AI 工作台 #ce-workshop', async () => {
    const page = await createAuditPage(browser, DESKTOP);
    try {
      await openHub(page);
      await page.locator('#ce-hub[open] [data-act="workshop"]').click();
      const ws = page.locator('#ce-workshop');
      await ws.waitFor();
      await ws.locator('.hint').filter({ hasText: '当前对话' }).waitFor();

      // 5.1 Normal 3-column + pending proposal (Desktop + Mobile)
      await ws.getByLabel('工作台问题').fill('请检查返修次数上限并给出建议');
      await ws.locator('[data-act="ask"]').click();
      await ws.locator('[data-act="preview"]').waitFor();
      await page.waitForTimeout(150);
      await captureAndAudit(page, '15-workshop-normal-desktop', 'AI工作台三栏与待确认提案桌面', '#ce-workshop');

      await page.setViewportSize(MOBILE);
      await page.waitForTimeout(120);
      await ws.locator('.tabs button[data-id="1"]').click();
      await captureAndAudit(page, '15-workshop-mobile-chat', 'AI工作台对话栏手机', '#ce-workshop');
      await ws.locator('.tabs button[data-id="2"]').click();
      await captureAndAudit(page, '15-workshop-mobile-edits', 'AI工作台待确认提案手机', '#ce-workshop');
      await page.setViewportSize(DESKTOP);
      await page.waitForTimeout(120);

      // Clear pending proposal for subsequent scenarios
      await ws.locator('[data-act="clear"]').click();
      await page.waitForTimeout(150);

      // 5.2 Library search empty state
      await ws.getByLabel('搜索资料').fill('绝无可能存在的资料XYZ');
      await page.waitForTimeout(150);
      const wsEmpty = (await ws.locator('.list .ce-empty-state').count()) > 0;
      const wsEmptyBtn = ws.locator('.list .ce-empty-state button').first();
      const hasWsEmptyBtn = (await wsEmptyBtn.count()) > 0;
      recordCheck('workshop:empty-library-search', wsEmpty && hasWsEmptyBtn, `empty=${wsEmpty}, cta=${hasWsEmptyBtn}`);
      await captureAndAudit(page, '16-workshop-empty-search-desktop', 'AI工作台资料库搜索空状态', '#ce-workshop');
      if (hasWsEmptyBtn) {
        await wsEmptyBtn.click();
        await page.waitForTimeout(150);
      } else {
        await ws.getByLabel('搜索资料').fill('');
      }

      // 5.3 All 6 mock API error states
      const sixErrors = [
        {
          id: '17-workshop-err-401-apikey',
          desc: '工作台401 API Key无效报错',
          err: { type: 'Error', message: 'HTTP 401 Unauthorized: invalid_api_key ' + 'sk-' + 'test-secret-9999' },
        },
        {
          id: '18-workshop-err-402-quota',
          desc: '工作台402余额不足报错',
          err: { type: 'Error', message: 'HTTP 402 Payment Required: insufficient_quota balance is 0' },
        },
        {
          id: '19-workshop-err-429-ratelimit',
          desc: '工作台429限流报错',
          err: { type: 'Error', message: 'HTTP 429 Too Many Requests: rate limit exceeded per minute' },
        },
        {
          id: '20-workshop-err-timeout',
          desc: '工作台请求超时报错',
          err: { type: 'Error', message: 'Request timed out after 30000ms (ETIMEDOUT)' },
        },
        {
          id: '21-workshop-err-offline',
          desc: '工作台断网Failed to fetch报错',
          err: { type: 'TypeError', message: 'Failed to fetch (ERR_NETWORK)' },
        },
        {
          id: '22-workshop-err-502-server',
          desc: '工作台502服务端异常报错',
          err: { type: 'Error', message: 'HTTP 502 Bad Gateway: upstream model server overloaded' },
        },
      ];

      for (const item of sixErrors) {
        // Fresh thread so each error card is clean and focused
        await ws.getByLabel('工作台问题').fill('');
        await ws.locator('[data-act="newThread"]').click();
        await page.waitForTimeout(120);
        await page.evaluate((e) => {
          window.__workshopMockError = e;
        }, item.err);
        await ws.getByLabel('工作台问题').fill('请帮我核对本局人物与资产状态');
        await ws.locator('[data-act="ask"]').click();
        await ws.locator('.ce-err-card:visible').first().waitFor({ timeout: 5000 });
        await page.waitForTimeout(150);

        const card = ws.locator('.ce-err-card:visible').last();
        const hasBtn = (await card.locator('button').count()) > 0;
        const rawEl = card.locator('details.ce-err-raw');
        const hasRaw = (await rawEl.count()) > 0;
        const rawCollapsed = hasRaw ? await rawEl.evaluate((el) => !el.open) : false;
        const cardText = await card.innerText();
        const hasFriendlyChinese = /[\u4e00-\u9fa5]{6,}/.test(cardText);
        recordCheck(
          `workshop:${item.id}`,
          hasBtn && hasRaw && rawCollapsed && hasFriendlyChinese,
          `btn=${hasBtn}, raw=${hasRaw}, collapsed=${rawCollapsed}`,
        );
        await captureAndAudit(page, item.id, item.desc, '#ce-workshop');
      }

      // Reset mock error
      await page.evaluate(() => {
        window.__workshopMockError = null;
      });

      // 5.4 Empty input inline validation
      await ws.getByLabel('工作台问题').fill('');
      await ws.locator('[data-act="newThread"]').click();
      await page.waitForTimeout(120);
      await ws.locator('[data-act="ask"]').click();
      await page.waitForTimeout(150);
      const emptyInvalid = await ws.locator('.dock .ce-field-invalid, .dock [aria-invalid="true"]').count();
      const emptyErrMsg = await ws.locator('.dock .ce-field-err:visible').count();
      recordCheck('workshop:validation-empty-input', emptyInvalid >= 1 && emptyErrMsg >= 1, `invalid=${emptyInvalid}, msgs=${emptyErrMsg}`);
      await captureAndAudit(page, '23-workshop-validation-empty', 'AI工作台空输入内联红框校验', '#ce-workshop');

      // 5.5 Invalid JSON in manual edit pane
      await ws.getByLabel('搜索资料').fill('assets');
      await page.waitForTimeout(120);
      await ws.locator('.list [data-act="open"][data-id="assets"]').first().click();
      await page.waitForTimeout(150);
      const opsArea = ws.locator('[data-details] textarea[data-field="操作"]');
      await opsArea.fill('{not_valid_json: [1, 2');
      await ws.locator('[data-details] [data-act="stage"][data-id="操作"]').click();
      await page.waitForTimeout(150);
      const jsonInvalid = await ws.locator('[data-details] .ce-field-invalid, [data-details] [aria-invalid="true"]').count();
      const jsonErrMsg = await ws.locator('[data-details] .ce-field-err:visible').count();
      recordCheck('workshop:validation-invalid-json', jsonInvalid >= 1 && jsonErrMsg >= 1, `invalid=${jsonInvalid}, msgs=${jsonErrMsg}`);
      await captureAndAudit(page, '24-workshop-validation-json', 'AI工作台非法JSON内联红框校验', '#ce-workshop');
    } finally {
      await page.close();
    }
  });

  // =========================================================================
  // 6. 提示词管理中心 #ce-prompts
  // =========================================================================
  await runScenario('6. 提示词管理中心 #ce-prompts', async () => {
    const page = await createAuditPage(browser, DESKTOP);
    try {
      await openHub(page);
      await page.locator('#ce-hub[open] [data-act="prompts"]').click();
      const pc = page.locator('#ce-prompts');
      await pc.waitFor();
      await page.waitForTimeout(150);

      // 6.1 Normal state (Desktop + Mobile)
      await captureAndAudit(page, '25-prompts-normal-desktop', '提示词管理中心正常态桌面', '#ce-prompts');
      await page.setViewportSize(MOBILE);
      await page.waitForTimeout(120);
      await captureAndAudit(page, '25-prompts-normal-mobile', '提示词管理中心正常态手机', '#ce-prompts');
      await page.setViewportSize(DESKTOP);
      await page.waitForTimeout(120);

      // 6.2 Invalid tag <silu> inline red-border validation
      await pc.locator('.cp-format > summary').click();
      await pc.locator('#cp-exclude').fill('<silu>');
      await pc.locator('#cp-exclude').dispatchEvent('input');
      await pc.locator('#cp-scene').fill('<silu>');
      await pc.locator('#cp-scene').dispatchEvent('input');
      await page.waitForTimeout(150);
      const tagInvalid = await pc.locator('.ce-field-invalid, [aria-invalid="true"]').count();
      const tagErrMsg = await pc.locator('.ce-field-err:visible').count();
      recordCheck('prompts:inline-validation-silu-tag', tagInvalid >= 1 && tagErrMsg >= 1, `invalid=${tagInvalid}, msgs=${tagErrMsg}`);
      await captureAndAudit(page, '26-prompts-validation-tag-desktop', '提示词非法标签silu红框校验', '#ce-prompts');
    } finally {
      await page.close();
    }
  });

  // =========================================================================
  // 7. 原作顺位 #ce-original-order
  // =========================================================================
  await runScenario('7. 原作顺位 #ce-original-order', async () => {
    const page = await createAuditPage(browser, DESKTOP);
    try {
      await openHub(page);
      await page.locator('#ce-hub[open] [data-act="original-order"]').click();
      const oo = page.locator('#ce-original-order');
      await oo.waitFor();
      await oo.locator('.oo-list article').first().waitFor();
      await page.waitForTimeout(150);

      // Verify action buttons (标为已完成 / 跳过此幕 / 移入支线)
      const hasDone = (await oo.locator('[data-mark-done]').count()) > 0;
      const hasSkip = (await oo.locator('[data-mark-skip]').count()) > 0;
      const hasMoveSide = (await oo.locator('[data-move-side]').count()) > 0;
      recordCheck('order:queue-action-buttons', hasDone && hasSkip && hasMoveSide, `done=${hasDone}, skip=${hasSkip}, moveSide=${hasMoveSide}`);

      // Verify reference rows still have 0 buttons (story-preview.mjs contract)
      const refBtnCount = await oo.locator('.oo-list article[data-phase="reference"] button').count();
      recordCheck('order:reference-zero-buttons', refBtnCount === 0, `refButtons=${refBtnCount}`);

      // 7.1 Active queue (Desktop + Mobile)
      await captureAndAudit(page, '27-order-queue-desktop', '原作顺位生效队列桌面', '#ce-original-order');
      await page.setViewportSize(MOBILE);
      await page.waitForTimeout(120);
      await captureAndAudit(page, '27-order-queue-mobile', '原作顺位生效队列手机', '#ce-original-order');
      await page.setViewportSize(DESKTOP);
      await page.waitForTimeout(120);

      // 7.2 Filter empty state
      await oo.getByLabel('搜索原作剧情').fill('绝无可能存在的剧情幕XYZ');
      await page.waitForTimeout(300);
      const ooEmpty = (await oo.locator('.oo-list .ce-empty-state').count()) > 0;
      const ooClearBtn = oo.locator('.oo-list .ce-empty-state button').first();
      const hasOoClear = (await ooClearBtn.count()) > 0;
      recordCheck('order:empty-filter-state', ooEmpty && hasOoClear, `empty=${ooEmpty}, cta=${hasOoClear}`);
      await captureAndAudit(page, '28-order-empty-filter-desktop', '原作顺位筛选空状态', '#ce-original-order');
      if (hasOoClear) {
        await ooClearBtn.click();
        await page.waitForTimeout(250);
      } else {
        await oo.getByLabel('搜索原作剧情').fill('');
        await page.waitForTimeout(250);
      }

      // 7.3 Side lines empty state (MUST be visible, not display:none!)
      await oo.getByRole('button', { name: '独立支线', exact: true }).click();
      await oo.locator('.oo-sides').waitFor();
      await page.waitForTimeout(150);
      const sidesEmptyVisible = (await oo.locator('.oo-list .ce-empty-state:visible').count()) > 0;
      recordCheck('order:empty-sides-state-visible', sidesEmptyVisible, `visible=${sidesEmptyVisible}`);
      await captureAndAudit(page, '29-order-empty-sides-desktop', '原作顺位独立支线空状态', '#ce-original-order');
    } finally {
      await page.close();
    }
  });
} finally {
  await browser.close();
}

results.finishedAt = new Date().toISOString();
const failedChecks = results.checks.filter((c) => !c.ok);
const reportPath = join(SHOT_DIR, 'audit-report.json');
writeFileSync(reportPath, JSON.stringify(results, null, 2), 'utf8');

console.log('\n================ AUDIT SUMMARY ================');
console.log(`Round:            ${ROUND}`);
console.log(`Screenshots:      ${results.screenshots.length} saved to ${SHOT_DIR}`);
console.log(`Checks passed:    ${results.checks.length - failedChecks.length} / ${results.checks.length}`);
console.log(`Page errors:      ${results.pageErrors.length}`);
console.log(`Native dialogs:   ${results.nativeDialogs.length}`);
console.log(`Scenario errors:  ${results.scenarioErrors.length}`);
console.log(`Report JSON:      ${reportPath}`);

if (results.pageErrors.length || results.nativeDialogs.length || results.scenarioErrors.length || failedChecks.length) {
  process.exitCode = 1;
}
