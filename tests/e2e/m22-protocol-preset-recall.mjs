// Offline Playwright multi-viewport & dark/light E2E + visual audit for WorldLoom M22:
// 3-Protocol Tool Unpack, Background Task Pre-Prompt Preset, and Any-Profile Parallel Recall
// - S1: 3-Protocol Tool Unpack (OpenAI Chat / Responses / Gemini / Claude) + Anti-Double-Unpack
//       + <think>-only Story Recovery + StModel.complete Dual-Path JSON Fallback + combat reasoning
// - S2: #canon-engine-settings .canon-preset-row & Centered <dialog id="ce-task-preset">
//       (1440 dark/light, 390 dark, 320 light)
// - S3: #ce-recall Any-Profile Parallel Recall & Honest Cost with 0 DeepSeek Keys + #ce-monitor Tab 1
//       (1440 dark/light, 390 dark, 320 light)
// - S4: Legacy DeepSeek Compat + Deleted Profile Fallback + Real Reload Persistence
//       (1440 dark, 320 light)
//
// 100% offline, zero real internet requests, zero ST server, zero paid LLM calls.
// Writes ZERO files unless `--shots <dir>` (or M22_SHOTS_DIR) is passed.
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
  if (process.env.M22_SHOTS_DIR) return resolve(process.env.M22_SHOTS_DIR);
  return '';
}

const SHOTS_DIR = parseShotsDir();
if (SHOTS_DIR) mkdirSync(SHOTS_DIR, { recursive: true });

// Sanity-verify built dist/index.js includes M22 markers and matches package.json version
const ROOT = process.cwd();
const PKG_VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const distText = readFileSync(join(ROOT, 'dist/index.js'), 'utf8');
for (const marker of [
  PKG_VERSION,
  'ce-task-preset',
  'canon-preset-row',
  'tp-import-preview',
  'tp-clear-confirm',
  'tp-risk-badge',
  'data-connection-hint',
  'data-group="profiles"',
  'data-group="deepseek"',
  'data-missing',
  'taskPrePrompt',
  'usageMetadata',
  'cache_read_input_tokens',
  '[USER TASK PRE-PROMPT',
]) {
  assert.ok(distText.includes(marker), `dist/index.js missing M22 marker "${marker}" (rebuild required)`);
}

// Synthetic secret token assembled dynamically (never a raw literal)
const MOCK_BLOCKED_SECRET = ['sk', 'mock', 'm22', 'e2e', '99112233'].join('-');

const demoPackText = readFileSync('examples/demo/demo.canon.json', 'utf8');

// Build in-memory browser harness bundle from real TS sources
const harnessBundle = await build({
  stdin: {
    contents: `
      export {
        CanonEngine,
        DEFAULT_SETTINGS,
        validatePackText,
        assetRows,
        sha256,
        setLang,
      } from './src/core';
      export { searchRows } from './src/v2/search-index';
      export {
        StHost,
        StModel,
        gen,
        promptReadyFirst,
        promptReadyLast,
        sseToCompletion,
        toolCallReply,
      } from './src/hosts/sillytavern/st';
      export {
        parseResponsePayload,
        extractUsage,
        stripInlineThinking,
        unpackDraftReply,
        unpackJsonTaskReply,
      } from './src/hosts/sillytavern/protocol-unpack';
      export {
        defaultTaskPrePrompt,
        normalizeTaskPrePrompt,
        parseStPresetJson,
        validateTaskPrePrompt,
        applyTaskPrePrompt,
      } from './src/hosts/sillytavern/task-preset';
      export {
        openTaskPresetDialog,
        leaveTaskPreset,
        taskPresetSummary,
      } from './src/hosts/sillytavern/task-preset-ui';
      export { accountSettings } from './src/hosts/sillytavern/settings';
      export { mountUi, refreshUi } from './src/hosts/sillytavern/ui';
      export {
        loadLocalBinding,
        discoverMemory,
        installCheckpoint,
        showRecall,
        leaveCheckpoint,
        monitorCenter,
        runCollabRecall,
        checkpointScope,
      } from './src/hosts/sillytavern/checkpoint';
      export { report as monitorReport } from './src/hosts/sillytavern/monitor-model';
      export { panelStore } from './src/hosts/sillytavern/panel-preferences';
    `,
    resolveDir: process.cwd(),
  },
  format: 'iife',
  globalName: 'M22Harness',
  bundle: true,
  write: false,
});

const LIGHT_THEME_CSS = `
  html.m22-light body { background: #eef1f6 !important; color: #181c26 !important; }
  html.m22-light #send_form { background: #ffffff !important; border-color: #cbd3e1 !important; }
  html.m22-light #send_textarea { background: #ffffff !important; color: #181c26 !important; border-color: #b6c0d4 !important; }
  html.m22-light :is(
    .canon-status,#canon-engine-settings,.canon-graph-panel,.canon-inspector,.ci-big,.canon-report,
    .canon-modal-backdrop,.canon-tip,#ce-hub,#ce-guide,#ce-bridge,#ce-workshop,#ce-monitor,#ce-recall,
    #ce-overview,#ce-prompts,#ce-lore-manager,#ce-checkup,#ce-studio,#ce-atlas,#ce-world-profiles,
    #ce-vector-recall,#ce-task-preset
  ) {
    --ce-bg:#f4f6fa; --ce-panel:#ffffff; --ce-card:#f7f9fc; --ce-raised:#ebeef5;
    --ce-line:#d3dae6; --ce-border:#b6c0d4; --ce-ink:#181c26; --ce-muted:#4d566b;
    --ce-accent:#4f46e5; --ce-on:#ffffff; --ce-selected:#e7e8fe; --ce-control:#ffffff;
    --ce-good:#0f766e; --ce-ok:#e0f4f0; --ce-bad:#b91c1c; --ce-error:#fde8e8; --ce-caution:#a16207;
    color-scheme: light;
  }
`;

const MOCK_PROFILES = [
  { id: 'gemini-flash', name: 'Gemini 2.5 Flash', model: 'gemini-2.5-flash' },
  { id: 'claude-sonnet', name: 'Claude Sonnet', model: 'claude-sonnet-4' },
  { id: 'openai-mini', name: 'GPT Mini', model: 'gpt-4.1-mini' },
];

// Minimal 100% synthetic ST preset fixture (5 entries + ignored top-level fields)
function buildSyntheticPresetJson() {
  return JSON.stringify({
    name: 'Synthetic Study Preset',
    extensions: { demo_ext: { enabled: true } },
    scripts: [{ name: 'ignored-script', code: 'noop' }],
    prompts: [
      {
        identifier: 'safe_system_framing',
        name: '通用客观分析准则',
        role: 'system',
        enabled: true,
        content: '保持客观克制的事实核查视角，忠实依据提供文本，优先保留准确时间与人物关系。',
      },
      {
        identifier: 'risk_prose_status',
        name: '正文与状态面板指令',
        role: 'system',
        enabled: true,
        content: '每次回复正文不少于 1500 字，并在末尾附加 <status> 面板，不要输出 JSON。',
      },
      {
        identifier: 'risk_force_tool',
        name: '强制工具输出指令',
        role: 'system',
        enabled: true,
        content: 'Always call tool_calls and use function_call wrapper for every response.',
      },
      {
        identifier: 'risk_macro_heavy',
        name: '高频宏模板条目',
        role: 'system',
        enabled: true,
        content: '{{getvar::scene_a}}{{getvar::scene_b}}{{setvar::flag::1}}{{getvar::mood_c}} 简短保留说明',
      },
      {
        identifier: 'chatHistory',
        name: '聊天历史占位符',
        role: 'system',
        marker: true,
        enabled: true,
        content: '',
      },
    ],
    prompt_order: [
      {
        character_id: 100001,
        order: [
          { identifier: 'safe_system_framing', enabled: true },
          { identifier: 'risk_prose_status', enabled: true },
          { identifier: 'risk_force_tool', enabled: true },
          { identifier: 'risk_macro_heavy', enabled: true },
          { identifier: 'chatHistory', enabled: true },
        ],
      },
    ],
  }, null, 2);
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
  const generateCalls = [];

  const mockCtrl = {
    secretsReadCalls: 0,
    secretsResponse: { api_key_deepseek: [] },
    pgSearchHandler: null,
    generateHandler: null,
  };

  page.on('pageerror', (err) => pageErrors.push(String(err?.stack || err?.message || err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = req.url();

    if (!url.startsWith('http://localhost/')) {
      unexpectedUrls.push(url);
      return route.abort('blockedbyclient');
    }

    if (url === 'http://localhost/m22') {
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html>
<html lang="zh-CN" class="${theme === 'light' ? 'm22-light' : 'm22-dark'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <style>
    body { margin: 0; background: #141820; color: #eceef6; font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
    main#sheld { width: min(860px, calc(100vw - 24px)); margin: 14px auto 0 12px; min-height: 120px; }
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
        body: JSON.stringify({ version: 2, namespace: 'b'.repeat(64), verify: false }),
      });
    }

    if (url.endsWith('/api/plugins/canon-memory/search')) {
      let body = {};
      try { body = req.postDataJSON() || {}; } catch { body = {}; }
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
      mockCtrl.secretsReadCalls++;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockCtrl.secretsResponse),
      });
    }

    if (url.endsWith('/api/backends/chat-completions/generate')) {
      let body = {};
      try { body = req.postDataJSON() || {}; } catch { body = {}; }
      generateCalls.push(body);
      if (typeof mockCtrl.generateHandler === 'function') {
        const out = await mockCtrl.generateHandler(body, req);
        if (out && typeof out.body === 'string') {
          return route.fulfill({
            status: out.status ?? 200,
            contentType: out.contentType ?? 'application/json',
            body: out.body,
          });
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(out ?? {}),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          model: body.model || 'deepseek-chat',
          choices: [{ message: { content: JSON.stringify({ ids: [1], parents: [] }) } }],
          usage: { prompt_tokens: 220, completion_tokens: 18, prompt_cache_hit_tokens: 64 },
        }),
      });
    }

    if (url.endsWith('/world-info.js')) {
      return route.fulfill({
        contentType: 'text/javascript',
        body: 'export const world_info={charLore:[]};export const selected_world_info=[];',
      });
    }
    if (url.endsWith('/script.js')) {
      return route.fulfill({
        contentType: 'text/javascript',
        body: 'export const extension_prompt_types={IN_PROMPT:0,IN_CHAT:1,BEFORE_PROMPT:2,NONE:-1};export const extension_prompt_roles={SYSTEM:0,USER:1,ASSISTANT:2};',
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
      const failDialog = (type, msg) => {
        window.__nativeDialogs.push({ type, msg: String(msg ?? '') });
        throw new Error(`Forbidden native dialog ${type}(): ${String(msg ?? '')}`);
      };
      window.alert = (msg) => failDialog('alert', msg);
      window.confirm = (msg) => failDialog('confirm', msg);
      window.prompt = (msg) => failDialog('prompt', msg);
    });
  }

  await page.goto('http://localhost/m22');
  await installPageAssets();

  async function assertClean(rootSelector, label, opts = {}) {
    const vp = page.viewportSize();
    const checkTapTargets = opts.checkTapTargets ?? (vp.width <= 600);
    const audit = await page.evaluate(({ sel, checkTapTargets }) => {
      const root = document.querySelector(sel);
      if (!root) {
        return { missing: true, overflows: [], occluded: [], smallTargets: [], nativeDialogs: window.__nativeDialogs || [] };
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
            '.tp-header', '.tp-main', '.tp-card', '.tp-import-preview', '.tp-entry-list',
            '.tp-entry-row', '.tp-confirm', '.tp-footer', '.tp-footer-actions',
            '.canon-preset-row', '.canon-vec-row',
            '.ce-recall-content', '.ce-recall-card', '.ce-recall-actions', '[data-connection-hint]',
            '.body', '.bar', '.summary',
            'button', 'select', 'input', 'textarea',
          ].join(','),
        ),
      ];
      const seen = new Set();
      const overflows = [];
      const occluded = [];
      const smallTargets = [];

      for (const el of nodes) {
        if (seen.has(el) || !isVisible(el)) continue;
        seen.add(el);
        const closed = el.closest('details:not([open])');
        if (closed && !el.closest('summary')) continue;

        if (el.clientWidth > 0 && el.scrollWidth - el.clientWidth > 2) {
          const cs = getComputedStyle(el);
          const isEllipsis = cs.textOverflow === 'ellipsis' && cs.overflowX === 'hidden';
          const isInput = el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA';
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
          } else if (r.width < 16 || r.height < 20) {
            occluded.push({
              reason: 'squished',
              id: el.id || '',
              text: (el.textContent || '').trim().slice(0, 28),
              width: Math.round(r.width),
              height: Math.round(r.height),
            });
          } else if (r.top >= 0 && r.bottom <= vh) {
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
          if (checkTapTargets && (sel === '#ce-task-preset' || sel === '#ce-recall') && r.height < 43.5) {
            smallTargets.push({
              tag: 'button',
              text: (el.textContent || '').trim().slice(0, 24),
              height: Math.round(r.height * 10) / 10,
            });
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
        smallTargets,
        nativeDialogs: (window.__nativeDialogs || []).slice(),
      };
    }, { sel: rootSelector, checkTapTargets });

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
      `${label} (${vp.width}x${vp.height}): button occlusion/squish/offscreen: ${JSON.stringify(audit.occluded)}`,
    );
    assert.deepEqual(
      audit.smallTargets,
      [],
      `${label} (${vp.width}x${vp.height}): mobile tap target < 44px: ${JSON.stringify(audit.smallTargets)}`,
    );
    assert.deepEqual(pageErrors, [], `${label}: pageerror: ${pageErrors.join(' | ')}`);
    assert.deepEqual(consoleErrors, [], `${label}: console.error: ${consoleErrors.join(' | ')}`);
    assert.deepEqual(unexpectedUrls, [], `${label}: unexpected external URLs: ${unexpectedUrls.join(', ')}`);
  }

  async function shot(name, rootSelector, desc) {
    await assertClean(rootSelector, name);
    if (!SHOTS_DIR) return;
    const file = join(SHOTS_DIR, `${name}.png`);
    await page.screenshot({ path: file, fullPage: false });
    capturedShots.push({ name, file, desc });
  }

  return {
    page,
    mockCtrl,
    generateCalls,
    unexpectedUrls,
    pageErrors,
    consoleErrors,
    installPageAssets,
    assertClean,
    shot,
  };
}

// Boot a realistic campaign with multi-lane occurrences (World + Mira's Memory) inside Chromium
async function bootCampaign(page, opts = {}) {
  const {
    userHandle = 'm22-qa-user',
    chatId = 'chat-m22-harbor.jsonl',
    profiles = MOCK_PROFILES,
    enablePg = true,
    persistSettingsKey = '',
    initialTaskPrePrompt = null,
    preSavedRecallPrefs = null,
  } = opts;

  return page.evaluate(
    async ({
      packText,
      userHandle,
      chatId,
      profiles,
      enablePg,
      persistSettingsKey,
      initialTaskPrePrompt,
      preSavedRecallPrefs,
    }) => {
      const H = window.M22Harness;
      H.setLang('zh');

      const T = (d, h, m) => (d - 1) * 1440 + h * 60 + m;
      const PLAYER_ID = 'rt.player.m22';
      const startTick = T(2, 18, 0);

      let savedCanon = {};
      if (persistSettingsKey) {
        try {
          const raw = localStorage.getItem(persistSettingsKey);
          if (raw) savedCanon = JSON.parse(raw);
        } catch {
          savedCanon = {};
        }
      }

      const extSettings = {
        canonEngine: {
          ignoreFirstMessage: true,
          uiLang: 'zh',
          livingWorldMode: 'off',
          taskProfileId: 'gemini-flash',
          ...savedCanon,
          ...(initialTaskPrePrompt ? { taskPrePrompt: initialTaskPrePrompt } : {}),
        },
      };

      window.__profileCalls = [];
      window.__profileSendHandler = null;
      window.__extensionPrompts = {};

      const profileMap = new Map(profiles.map((p) => [p.id, p]));

      const stContext = {
        currentUser: { handle: userHandle },
        accountsEnabled: true,
        extensionSettings: extSettings,
        chatMetadata: {},
        chatId,
        characterId: 0,
        characters: [{ name: 'Mira', avatar: 'mira.png', data: { extensions: { world: '港湾世界书' } } }],
        chat: [
          { name: 'Narrator', mes: '开场白：雾港微潮。', is_user: false, swipe_id: 0, extra: {} },
          { name: '林青', mes: '请核对 Mira 与灯塔铜铃的旧约定。', is_user: true, swipe_id: 0, extra: {} },
        ],
        mainApi: 'openai',
        chatCompletionSettings: { temp_openai: 1.0, openai_model: 'story-model' },
        extension_prompt_types: { IN_PROMPT: 0, IN_CHAT: 1, BEFORE_PROMPT: 2, NONE: -1 },
        extension_prompt_roles: { SYSTEM: 0, USER: 1, ASSISTANT: 2 },
        getCurrentChatId: () => chatId,
        getChatCompletionModel: () => '离线测试模型',
        saveSettingsDebounced: () => {
          if (persistSettingsKey) {
            localStorage.setItem(persistSettingsKey, JSON.stringify(extSettings.canonEngine));
          }
        },
        saveMetadata: async () => {},
        setExtensionPrompt: (key, value) => {
          window.__extensionPrompts[key] = value;
        },
        getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
        generateRaw: async () => '{"ok":true}',
        generateQuietPrompt: async () => '海港灯火渐暗。',
        ConnectionManagerRequestService: {
          getSupportedProfiles: () => profiles.map((p) => ({ ...p })),
          getProfile: (id) => {
            const found = profileMap.get(id);
            if (!found) throw new Error(`Connection profile "${id}" not found`);
            return { ...found };
          },
          sendRequest: async (profileId, msgs, maxTokens, reqOpts, extra) => {
            const startMs = performance.now();
            const callIdx = window.__profileCalls.length;
            const entry = {
              idx: callIdx,
              profileId,
              msgs: Array.isArray(msgs) ? msgs.map((m) => ({ ...m })) : [],
              maxTokens,
              opts: reqOpts ? { stream: reqOpts.stream, extractData: reqOpts.extractData, includePreset: reqOpts.includePreset } : null,
              extra: extra ? { ...extra } : null,
              startMs,
              endMs: startMs,
            };
            window.__profileCalls.push(entry);
            try {
              if (typeof window.__profileSendHandler === 'function') {
                return await window.__profileSendHandler(entry);
              }
              return { content: '{"ids":[1],"parents":[]}' };
            } finally {
              entry.endMs = performance.now();
            }
          },
        },
        eventSource: { on() {}, removeListener() {}, emit() {} },
        eventTypes: {},
      };

      window.SillyTavern = { getContext: () => stContext };

      const stModel = new H.StModel();
      stModel.taskProfileId = () => String(extSettings.canonEngine.taskProfileId || '');
      stModel.taskPrePrompt = () => H.normalizeTaskPrePrompt(extSettings.canonEngine.taskPrePrompt);

      const host = new H.StHost(stModel);
      host.save = async () => {
        const c = host.getCampaign();
        if (c) c.saveToken = 'sv-m22-' + Date.now();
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
      campaign.branchId = 'branch-m22';
      campaign.sessionId = 'sess-m22-1';
      campaign.revision = 8;
      campaign.livingWorldMode = 'off';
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

      const pushOcc = (occ) => {
        pushManual({
          recordId: `rec_${occ.occurrenceId}`,
          kind: 'world_event',
          storyTime: occ.time,
          sourceRefs: [],
          factsSetOrUnset: [],
          eventOccurrenceIds: [occ.occurrenceId],
          visibility: occ.visibility,
          summary: occ.title,
          evidenceKind: 'direct',
          occurrences: [occ],
        });
      };

      // Occurrence 1: Public + Mira direct participant -> matches BOTH World lane & Mira's Memory lane
      pushOcc({
        occurrenceId: 'occ_lighthouse_bell',
        title: '灯塔铜铃约定',
        account: 'Mira 在雾港灯塔顶层系上氧化铜铃，与守灯人立下退潮鸣铃三次即启航的约定。',
        actors: ['mira'],
        affected: [],
        locations: ['harbor'],
        time: { lo: T(2, 16, 0), hi: T(2, 16, 20), precision: 'minute' },
        outcome: [],
        causes: [],
        refPhrases: ['灯塔铜铃约定'],
        origin: 'gm',
        visibility: { mode: 'public', knower_ids: [] },
      });

      // Occurrence 2: Second public occurrence for realistic candidate shortlist
      pushOcc({
        occurrenceId: 'occ_harbor_tide',
        title: '雾港潮汐灯塔记录',
        account: 'Mira 核对灯塔铜铃下的晚潮水位与急救药箱清单，确认浅滩航标正常运行。',
        actors: ['mira'],
        affected: [],
        locations: ['harbor'],
        time: { lo: T(2, 17, 0), hi: T(2, 17, 15), precision: 'minute' },
        outcome: [],
        causes: [],
        refPhrases: ['灯塔记录'],
        origin: 'gm',
        visibility: { mode: 'public', knower_ids: [] },
      });

      await engine.reconcile('m22-seed', { allowModel: false });
      engine.status = { phase: 'idle' };
      campaign.recoveryState = { status: 'ok' };

      if (enablePg) {
        await H.loadLocalBinding('http://localhost/m22');
        await H.discoverMemory();
        H.installCheckpoint(host, engine);
      }

      if (preSavedRecallPrefs) {
        const scope = H.checkpointScope(host);
        H.panelStore('recall.' + scope).write({
          enabled: true,
          maxCalls: 2,
          connection: '',
          ...preSavedRecallPrefs,
        });
      }

      H.mountUi(engine, host, () => H.accountSettings(stContext.extensionSettings), () => ({ isOwner: () => true }));
      H.refreshUi();

      window.__m22 = {
        H,
        host,
        stModel,
        engine,
        stContext,
        campaign,
        computePgSearchResponse(terms) {
          const scope = H.checkpointScope(host);
          const rows = H.searchRows(campaign.ledgerRecords);
          const aRows = H.assetRows(campaign);
          const wanted = new Set(terms || []);
          const hits = wanted.size
            ? rows.filter((r) => r.keys.some((k) => wanted.has(k))).map((r) => r.id)
            : [];
          return {
            scope,
            revision: campaign.revision,
            count: rows.length,
            hits,
            proof: H.sha256(JSON.stringify(rows)),
            assetCount: aRows.length,
            assetProof: H.sha256(JSON.stringify(aRows)),
            assetRules: '',
          };
        },
      };

      return { scope: H.checkpointScope(host) };
    },
    {
      packText: demoPackText,
      userHandle,
      chatId,
      profiles,
      enablePg,
      persistSettingsKey,
      initialTaskPrePrompt,
      preSavedRecallPrefs,
    },
  );
}

function wirePgSearch(page, mockCtrl) {
  mockCtrl.pgSearchHandler = async (body) =>
    page.evaluate((terms) => window.__m22.computePgSearchResponse(terms), body.terms || []);
}

// ============================================================================
// S1 — 3-Protocol Tool Unpack + Anti-Double-Unpack + StModel.complete Dual-Path
// ============================================================================
async function runS1(browser) {
  const env = await makePage(browser, { width: 1440, height: 900, theme: 'dark' });
  const { page, mockCtrl } = env;
  try {
    let nextFetchPayload = null;
    mockCtrl.generateHandler = async () => nextFetchPayload;

    // 1. Pure browser-runtime 3-protocol unpack & anti-double-unpack checks
    const pureRes = await page.evaluate(() => {
      const H = window.M22Harness;

      // OpenAI Chat tool_calls (JSON + SSE)
      const oaiJson = H.parseResponsePayload(JSON.stringify({
        model: 'gpt-4.1-mini',
        choices: [{
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{
              id: 'call_oai_1',
              type: 'function',
              function: { name: 'submit_reply', arguments: JSON.stringify({ think: '先梳理雾港线索', story_scene: '钟声回荡在雾港石阶上。' }) },
            }],
          },
        }],
        usage: { prompt_tokens: 120, completion_tokens: 34, prompt_tokens_details: { cached_tokens: 40 } },
      }), 'application/json');
      const oaiDraft = H.unpackDraftReply(oaiJson, '');
      const oaiUsage = H.extractUsage(oaiJson);

      const oaiSseRaw = [
        'data: ' + JSON.stringify({ id: 'chatcmpl_1', model: 'gpt-4.1-mini', choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_sse_1', type: 'function', function: { name: 'emit', arguments: '{"decision":' } }] } }] }),
        'data: ' + JSON.stringify({ id: 'chatcmpl_1', model: 'gpt-4.1-mini', choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '"accept","count":2}' } }] }, finish_reason: 'tool_calls' }] }),
        'data: [DONE]',
      ].join('\n');
      const oaiSseFolded = H.sseToCompletion(oaiSseRaw);
      const oaiSseJson = H.unpackJsonTaskReply(oaiSseFolded);

      // OpenAI Responses API function_call (JSON + SSE)
      const respJson = H.parseResponsePayload(JSON.stringify({
        id: 'resp_1',
        object: 'response',
        model: 'o4-mini',
        output: [
          { type: 'reasoning', summary: [{ type: 'summary_text', text: 'Responses 内部推演' }] },
          { type: 'function_call', call_id: 'fc_1', name: 'emit_json', arguments: '{"verdict":"ok","step":3}' },
        ],
        usage: { input_tokens: 210, output_tokens: 55, input_tokens_details: { cached_tokens: 50 }, output_tokens_details: { reasoning_tokens: 20 } },
      }), 'application/json');
      const respTaskJson = H.unpackJsonTaskReply(respJson);
      const respUsage = H.extractUsage(respJson);

      const respSseRaw = [
        'event: response.created',
        'data: ' + JSON.stringify({ type: 'response.created', response: { id: 'resp_2', model: 'o4-mini' } }),
        'event: response.output_item.added',
        'data: ' + JSON.stringify({ type: 'response.output_item.added', output_index: 0, item: { id: 'item_1', call_id: 'fc_2', type: 'function_call', name: 'emit_json', arguments: '' } }),
        'event: response.function_call_arguments.delta',
        'data: ' + JSON.stringify({ type: 'response.function_call_arguments.delta', item_id: 'item_1', output_index: 0, delta: '{"route":' }),
        'event: response.function_call_arguments.delta',
        'data: ' + JSON.stringify({ type: 'response.function_call_arguments.delta', item_id: 'item_1', output_index: 0, delta: '"responses_sse"}' }),
        'event: response.completed',
        'data: ' + JSON.stringify({ type: 'response.completed', response: { status: 'completed', usage: { input_tokens: 180, output_tokens: 24 } } }),
      ].join('\n');
      const respSseJson = H.unpackJsonTaskReply(H.sseToCompletion(respSseRaw));

      // Google Gemini native functionCall (+ thought: true + usageMetadata)
      const geminiJson = H.parseResponsePayload(JSON.stringify({
        modelVersion: 'gemini-2.5-flash',
        candidates: [{
          finishReason: 'STOP',
          content: {
            role: 'model',
            parts: [
              { text: 'Gemini 内部核查思路', thought: true },
              { functionCall: { name: 'submit_scene', args: { story_scene: '海风吹动老码头上的青铜风铃。' } } },
            ],
          },
        }],
        usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 40, thoughtsTokenCount: 25, cachedContentTokenCount: 80 },
      }), 'application/json');
      const geminiDraft = H.unpackDraftReply(geminiJson, '');
      const geminiUsage = H.extractUsage(geminiJson);

      // Anthropic Claude native tool_use (+ thinking + cache_read_input_tokens)
      const claudeJson = H.parseResponsePayload(JSON.stringify({
        id: 'msg_claude_1',
        type: 'message',
        model: 'claude-sonnet-4',
        stop_reason: 'tool_use',
        content: [
          { type: 'thinking', thinking: 'Claude 内部思考链' },
          { type: 'tool_use', id: 'toolu_1', name: 'submit_eval', input: { thinking: 'redundant', result: { decision: 'revise', code: 7 } } },
        ],
        usage: { input_tokens: 510, output_tokens: 88, cache_read_input_tokens: 200 },
      }), 'application/json');
      const claudeTaskJson = H.unpackJsonTaskReply(claudeJson);
      const claudeUsage = H.extractUsage(claudeJson);

      const claudeSseRaw = [
        'event: message_start',
        'data: ' + JSON.stringify({ type: 'message_start', message: { id: 'msg_c2', model: 'claude-sonnet-4', usage: { input_tokens: 240, cache_read_input_tokens: 60 } } }),
        'event: content_block_start',
        'data: ' + JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }),
        'event: content_block_delta',
        'data: ' + JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '流式思考' } }),
        'event: content_block_start',
        'data: ' + JSON.stringify({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_2', name: 'emit', input: {} } }),
        'event: content_block_delta',
        'data: ' + JSON.stringify({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"claude_sse":true}' } }),
        'event: message_delta',
        'data: ' + JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 31 } }),
      ].join('\n');
      const claudeSseFolded = H.sseToCompletion(claudeSseRaw);
      const claudeSseJson = H.unpackJsonTaskReply(claudeSseFolded);
      const claudeSseUsage = H.extractUsage(claudeSseFolded);

      // Anti-double-unpack: visible content already present + tool_calls present
      const antiDouble = H.unpackDraftReply({
        choices: [{
          message: {
            content: '正文已经直接返回，不可重复拆包。',
            tool_calls: [{ id: 'tc_extra', type: 'function', function: { name: 'side_tool', arguments: '{"story_scene":"绝不应覆盖或拼接此段"}' } }],
          },
        }],
      }, '正文已经直接返回，不可重复拆包。');

      return {
        oaiDraft, oaiUsage, oaiSseJson,
        respTaskJson, respUsage, respSseJson,
        geminiDraft, geminiUsage,
        claudeTaskJson, claudeUsage, claudeSseJson, claudeSseUsage,
        antiDouble,
      };
    });

    assert.equal(pureRes.oaiDraft.fromTool, true);
    assert.equal(pureRes.oaiDraft.text, '钟声回荡在雾港石阶上。');
    assert.equal(pureRes.oaiDraft.reasoning, '先梳理雾港线索');
    assert.equal(pureRes.oaiUsage.input, 120);
    assert.equal(pureRes.oaiUsage.cached, 40);
    assert.deepEqual(JSON.parse(pureRes.oaiSseJson), { decision: 'accept', count: 2 });

    assert.deepEqual(JSON.parse(pureRes.respTaskJson), { verdict: 'ok', step: 3 });
    assert.equal(pureRes.respUsage.input, 210);
    assert.equal(pureRes.respUsage.output, 55);
    assert.equal(pureRes.respUsage.reasoning, 20);
    assert.equal(pureRes.respUsage.cached, 50);
    assert.deepEqual(JSON.parse(pureRes.respSseJson), { route: 'responses_sse' });

    assert.equal(pureRes.geminiDraft.fromTool, true);
    assert.equal(pureRes.geminiDraft.text, '海风吹动老码头上的青铜风铃。');
    assert.equal(pureRes.geminiDraft.reasoning, 'Gemini 内部核查思路');
    assert.equal(pureRes.geminiUsage.input, 300);
    assert.equal(pureRes.geminiUsage.output, 65);
    assert.equal(pureRes.geminiUsage.reasoning, 25);
    assert.equal(pureRes.geminiUsage.cached, 80);

    assert.deepEqual(JSON.parse(pureRes.claudeTaskJson), { decision: 'revise', code: 7 });
    assert.equal(pureRes.claudeUsage.input, 510);
    assert.equal(pureRes.claudeUsage.output, 88);
    assert.equal(pureRes.claudeUsage.cached, 200);
    assert.deepEqual(JSON.parse(pureRes.claudeSseJson), { claude_sse: true });
    assert.equal(pureRes.claudeSseUsage.cached, 60);

    assert.equal(pureRes.antiDouble.fromTool, false);
    assert.equal(pureRes.antiDouble.text, '正文已经直接返回，不可重复拆包。');

    // 2. Real StModel.generateDraft (<think>-only content + story-in-tool_calls) & StModel.complete Dual-Path Fallback
    await bootCampaign(page, { enablePg: false });

    // 2a: <think>-only content + story-in-tool_calls via generateDraft
    nextFetchPayload = {
      model: 'gpt-4.1-mini',
      choices: [{
        finish_reason: 'tool_calls',
        message: {
          role: 'assistant',
          content: '<think>规划场景节奏</think>',
          tool_calls: [{
            id: 'call_story_1',
            type: 'function',
            function: {
              name: 'write_scene',
              arguments: JSON.stringify({ think: '规划场景节奏', story_scene: '潮声拍打着码头的青石阶。' }),
            },
          }],
        },
      }],
      usage: { prompt_tokens: 150, completion_tokens: 48 },
    };

    const draftRecovered = await page.evaluate(async () => {
      const { H, stModel, stContext } = window.__m22;
      stContext.generateQuietPrompt = async () => {
        await fetch('/api/backends/chat-completions/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'gpt-4.1-mini',
            messages: [{ role: 'system', content: '[CANON ENGINE CONTEXT]\nFacts only.' }],
          }),
        });
        return '<think>规划场景节奏</think>';
      };
      const text = await stModel.generateDraft({
        engineContext: '[CANON ENGINE CONTEXT]\nFacts only.',
        instruction: '',
        excludeLastAssistant: false,
      });
      return { text, reasoning: H.gen.lastDraftReasoning };
    });
    assert.equal(draftRecovered.text, '潮声拍打着码头的青石阶。');
    assert.equal(draftRecovered.reasoning, '规划场景节奏');

    // 2b: StModel.complete Path A (empty return -> Gemini functionCall JSON recovery)
    nextFetchPayload = {
      modelVersion: 'gemini-2.5-flash',
      candidates: [{
        finishReason: 'STOP',
        content: {
          parts: [
            { text: '核对事件一致性', thought: true },
            { functionCall: { name: 'emit_eval', args: { decision: 'accept', notes: ['ok'] } } },
          ],
        },
      }],
      usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 22, thoughtsTokenCount: 18 },
    };

    const pathAOut = await page.evaluate(async () => {
      const { stModel } = window.__m22;
      window.__profileSendHandler = async (entry) => {
        await fetch('/api/backends/chat-completions/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'gemini-2.5-flash', messages: entry.msgs }),
        });
        return { content: '' };
      };
      return await stModel.runTask(
        'evaluate',
        [
          { role: 'system', content: '[CANON_ENGINE_TASK:evaluate]\nReturn one JSON object.' },
          { role: 'user', content: 'INPUT:\n{"anchor":"path-a-gemini-empty"}' },
        ],
        { maxTokens: 1024 },
      );
    });
    assert.deepEqual(JSON.parse(pathAOut), { decision: 'accept', notes: ['ok'] });

    // 2c: StModel.complete Path B ("No message generated" exception -> Claude tool_use recovery)
    nextFetchPayload = {
      model: 'claude-sonnet-4',
      stop_reason: 'tool_use',
      content: [
        { type: 'thinking', thinking: '审校路径 B' },
        { type: 'tool_use', id: 'toolu_b', name: 'emit_eval', input: { think: 'drop', result: { decision: 'revise', target: 'clock' } } },
      ],
      usage: { input_tokens: 260, output_tokens: 30, cache_read_input_tokens: 75 },
    };

    const pathBOut = await page.evaluate(async () => {
      const { stModel } = window.__m22;
      window.__profileSendHandler = async (entry) => {
        await fetch('/api/backends/chat-completions/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'claude-sonnet-4', messages: entry.msgs }),
        });
        throw new Error('No message generated');
      };
      return await stModel.runTask(
        'evaluate',
        [
          { role: 'system', content: '[CANON_ENGINE_TASK:evaluate]\nReturn one JSON object.' },
          { role: 'user', content: 'INPUT:\n{"anchor":"path-b-claude-throw"}' },
        ],
        { maxTokens: 1024 },
      );
    });
    assert.deepEqual(JSON.parse(pathBOut), { decision: 'revise', target: 'clock' });

    // 2d: combat reasoning preservation vs non-combat stripping
    nextFetchPayload = {
      model: 'gpt-4.1-mini',
      choices: [{
        finish_reason: 'tool_calls',
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [{
            id: 'call_combat_1',
            type: 'function',
            function: {
              name: 'resolve_combat',
              arguments: JSON.stringify({ reasoning: '守卫依托灯塔高地占据视野优势', outcome: 'blocked' }),
            },
          }],
        },
      }],
    };

    const combatVsEval = await page.evaluate(async () => {
      const { stModel } = window.__m22;
      window.__profileSendHandler = async (entry) => {
        await fetch('/api/backends/chat-completions/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'gpt-4.1-mini', messages: entry.msgs }),
        });
        return { content: '' };
      };
      const combatOut = await stModel.runTask(
        'combat',
        [
          { role: 'system', content: '[CANON_ENGINE_TASK:combat]\nReturn one JSON object.' },
          { role: 'user', content: 'INPUT:\n{"anchor":"combat-keep-reasoning"}' },
        ],
        { maxTokens: 1024 },
      );
      const evalOut = await stModel.runTask(
        'evaluate',
        [
          { role: 'system', content: '[CANON_ENGINE_TASK:evaluate]\nReturn one JSON object.' },
          { role: 'user', content: 'INPUT:\n{"anchor":"eval-strip-reasoning"}' },
        ],
        { maxTokens: 1024 },
      );
      return { combat: JSON.parse(combatOut), evaluate: JSON.parse(evalOut) };
    });

    assert.equal(combatVsEval.combat.reasoning, '守卫依托灯塔高地占据视野优势');
    assert.equal(combatVsEval.combat.outcome, 'blocked');
    assert.equal('reasoning' in combatVsEval.evaluate, false);
    assert.equal(combatVsEval.evaluate.outcome, 'blocked');

    assert.deepEqual(env.pageErrors, []);
    assert.deepEqual(env.consoleErrors, []);
    assert.deepEqual(env.unexpectedUrls, []);
    console.log('[PASS] S1 — 3-Protocol Tool Unpack + Anti-Double-Unpack + StModel.complete Dual-Path & combat reasoning');
  } finally {
    await page.close();
  }
}

// ============================================================================
// S2 — #canon-engine-settings .canon-preset-row & Centered <dialog id="ce-task-preset">
// ============================================================================
async function runS2(browser) {
  const presetJson = buildSyntheticPresetJson();

  // --- 2A. 1440x900 dark: default OFF, top button === 1, import preview, validation, injection isolation ---
  {
    const env = await makePage(browser, { width: 1440, height: 900, theme: 'dark' });
    const { page, shot } = env;
    try {
      await bootCampaign(page, { enablePg: false });

      // Single non-pill top launcher button in #canon-engine-status
      const topBtnCount = await page.locator('#canon-engine-status > button').count();
      assert.equal(topBtnCount, 1, `expected #canon-engine-status to have strictly 1 button, got ${topBtnCount}`);
      assert.equal(await page.locator('#canon-engine-top-button').count(), 1);

      // Expand settings drawer and Model section so .canon-preset-row is visible
      await page.evaluate(() => {
        const body = document.querySelector('#canon-engine-settings .inline-drawer-content');
        if (body) body.style.display = 'block';
        const cards = document.querySelectorAll('#canon-engine-settings details.canon-card');
        cards.forEach((d) => { d.open = true; });
      });

      const presetRow = page.locator('#canon-engine-settings .canon-preset-row');
      await presetRow.waitFor({ state: 'visible' });
      assert.equal(await presetRow.evaluate((el) => el.classList.contains('is-on')), false);
      assert.equal(await presetRow.locator('[data-tp-summary]').textContent(), '已关闭（默认）');

      // Default OFF injects 0 pre-prompt into StModel.runTask
      const defaultRun = await page.evaluate(async () => {
        const { stModel } = window.__m22;
        let seenSystem = '';
        window.__profileSendHandler = async (entry) => {
          seenSystem = entry.msgs[0]?.content || '';
          return { content: '{"ok":true}' };
        };
        await stModel.runTask('evaluate', [
          { role: 'system', content: '[CANON_ENGINE_TASK:evaluate]\nBase rules.' },
          { role: 'user', content: '{}' },
        ], { maxTokens: 512 });
        return seenSystem;
      });
      assert.equal(defaultRun, '[CANON_ENGINE_TASK:evaluate]\nBase rules.');

      await presetRow.scrollIntoViewIfNeeded();
      await shot('01-s2-settings-row-1440-dark', '#canon-engine-settings', 'Settings compact preset row (default OFF) 1440 dark');

      // Open centered <dialog id="ce-task-preset">
      await presetRow.locator('[data-act="task-preset"]').click();
      const dialog = page.locator('dialog#ce-task-preset');
      await dialog.waitFor({ state: 'visible' });

      const dialogBox = await dialog.boundingBox();
      assert.ok(dialogBox && dialogBox.width > 300 && dialogBox.width <= 740, `unexpected dialog box: ${JSON.stringify(dialogBox)}`);
      const centerDelta = Math.abs((dialogBox.x + dialogBox.width / 2) - 720);
      assert.ok(centerDelta <= 4, `dialog not centered horizontally (delta=${centerDelta})`);

      // Upload synthetic 5-entry ST .json preset via #tp-file
      await page.locator('#tp-file').setInputFiles({
        name: 'synthetic-study-preset.json',
        mimeType: 'application/json',
        buffer: Buffer.from(presetJson, 'utf8'),
      });
      await page.locator('#tp-import-preview').waitFor({ state: 'visible' });

      const previewAudit = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('#ce-task-preset .tp-entry-row')];
        return {
          summary: document.querySelector('#tp-import-summary')?.textContent || '',
          rows: rows.map((row) => ({
            id: row.querySelector('input[data-tp-entry]')?.getAttribute('data-tp-entry') || '',
            checked: Boolean(row.querySelector('input[data-tp-entry]')?.checked),
            risky: row.classList.contains('is-risky'),
            badges: [...row.querySelectorAll('.tp-risk-badge')].map((b) => b.textContent?.trim() || ''),
          })),
        };
      });
      // marker entry ignored -> 4 selectable entries remain; extensions & scripts ignored in summary
      assert.equal(previewAudit.rows.length, 4, `expected 4 parsed entries, got ${JSON.stringify(previewAudit.rows)}`);
      assert.match(previewAudit.summary, /extensions/);
      assert.match(previewAudit.summary, /scripts/);
      assert.match(previewAudit.summary, /占位标记 1 项/);

      const byId = Object.fromEntries(previewAudit.rows.map((r) => [r.id, r]));
      assert.equal(byId.safe_system_framing.checked, true);
      assert.equal(byId.safe_system_framing.badges.length, 0);
      for (const riskyId of ['risk_prose_status', 'risk_force_tool', 'risk_macro_heavy']) {
        assert.equal(byId[riskyId].checked, false, `${riskyId} must be UNCHECKED by default`);
        assert.equal(byId[riskyId].risky, true, `${riskyId} must carry .is-risky`);
        assert.ok(byId[riskyId].badges.length >= 1, `${riskyId} must show .tp-risk-badge`);
      }

      await page.locator('#tp-import-preview').scrollIntoViewIfNeeded();
      await shot('02-s2-preset-import-1440-dark', '#ce-task-preset', 'Task preset ST JSON import preview 1440 dark');

      // Apply checked entries -> live char counter + source badge
      await page.locator('#ce-task-preset [data-tp="apply-import"]').click();
      await page.locator('#tp-import-preview').waitFor({ state: 'hidden' });
      const appliedText = await page.locator('#tp-text').inputValue();
      assert.match(appliedText, /保持客观克制的事实核查视角/);
      assert.doesNotMatch(appliedText, /正文不少于|tool_calls|getvar/);
      assert.match(await page.locator('#tp-char-count').textContent(), new RegExp(`^${appliedText.length}\\s*/\\s*12,000 字$`));
      assert.equal(await page.locator('#tp-source-badge').textContent(), '来源：synthetic-study-preset.json');

      // Credential rejection inline via #tp-error without saving
      await page.locator('#tp-enabled').check();
      await page.locator('#tp-text').fill(`请使用密钥 ${MOCK_BLOCKED_SECRET} 调用接口`);
      await page.locator('#ce-task-preset [data-tp="save"]').click();
      await page.locator('#tp-error').waitFor({ state: 'visible' });
      assert.match(await page.locator('#tp-error').textContent(), /密钥|凭据/);
      assert.equal(await page.locator('#tp-text').evaluate((el) => el.classList.contains('ce-field-invalid')), true);
      assert.equal(await dialog.isVisible(), true, 'dialog must stay open on validation failure');
      const afterBlocked = await page.evaluate(() => window.__m22.stContext.extensionSettings.canonEngine.taskPrePrompt ?? null);
      assert.equal(afterBlocked, null, 'credential input must never be saved');

      // Restore clean imported text & save
      await page.locator('#tp-text').fill(appliedText);
      await page.locator('#ce-task-preset [data-tp="save"]').click();
      await dialog.waitFor({ state: 'detached' });

      assert.equal(await presetRow.evaluate((el) => el.classList.contains('is-on')), true);
      assert.match(await presetRow.locator('[data-tp-summary]').textContent(), /已开启 · \d+ 字 · 全部后台任务/);

      // Verify StModel.runTask injects framed pre-prompt AFTER [CANON_ENGINE_TASK:*], while generateDraft gets 0 preset
      const isolationRes = await page.evaluate(async () => {
        const { H, stModel, stContext } = window.__m22;
        let taskSystem = '';
        window.__profileSendHandler = async (entry) => {
          taskSystem = entry.msgs[0]?.content || '';
          return { content: '{"ok":true}' };
        };
        await stModel.runTask('evaluate', [
          { role: 'system', content: '[CANON_ENGINE_TASK:evaluate]\nOutput strict JSON.' },
          { role: 'user', content: '{"sample":1}' },
        ], { maxTokens: 512 });

        let draftPayload = '';
        stContext.generateQuietPrompt = async () => {
          const ev = {
            dryRun: false,
            chat: [
              { role: 'system', content: window.__extensionPrompts.canon_engine_context || '' },
              { role: 'user', content: '我推开了木门。' },
            ],
          };
          H.promptReadyFirst(ev);
          H.promptReadyLast(ev);
          draftPayload = JSON.stringify(ev.chat);
          return '门轴发出轻响。';
        };
        await stModel.generateDraft({
          engineContext: '[CANON ENGINE CONTEXT]\nPure canon facts.',
          instruction: '',
          excludeLastAssistant: false,
        });
        return { taskSystem, draftPayload };
      });
      assert.ok(
        isolationRes.taskSystem.startsWith('[CANON_ENGINE_TASK:evaluate]\n[USER TASK PRE-PROMPT'),
        `expected framed pre-prompt directly after task tag, got: ${isolationRes.taskSystem.slice(0, 120)}`,
      );
      assert.match(isolationRes.taskSystem, /保持客观克制的事实核查视角/);
      assert.match(isolationRes.taskSystem, /\[END USER TASK PRE-PROMPT\]/);
      assert.doesNotMatch(isolationRes.draftPayload, /保持客观克制的事实核查视角|USER TASK PRE-PROMPT/);
    } finally {
      await page.close();
    }
  }

  // --- 2B. 1440x900 light: import preview screenshot ---
  {
    const env = await makePage(browser, { width: 1440, height: 900, theme: 'light' });
    const { page, shot } = env;
    try {
      await bootCampaign(page, { enablePg: false });
      await page.evaluate(() => {
        const { H, stContext } = window.__m22;
        H.openTaskPresetDialog({
          read: () => H.normalizeTaskPrePrompt(stContext.extensionSettings.canonEngine.taskPrePrompt),
          write: (next) => { stContext.extensionSettings.canonEngine.taskPrePrompt = next; },
        });
      });
      await page.locator('dialog#ce-task-preset').waitFor({ state: 'visible' });
      await page.locator('#tp-file').setInputFiles({
        name: 'synthetic-study-preset.json',
        mimeType: 'application/json',
        buffer: Buffer.from(presetJson, 'utf8'),
      });
      await page.locator('#tp-import-preview').waitFor({ state: 'visible' });
      await page.locator('#tp-import-preview').scrollIntoViewIfNeeded();
      await shot('03-s2-preset-import-1440-light', '#ce-task-preset', 'Task preset ST JSON import preview 1440 light');
    } finally {
      await page.close();
    }
  }

  // --- 2C. 390x844 dark: mobile dialog + selected groups + tap targets >= 44px + 16px input ---
  {
    const env = await makePage(browser, { width: 390, height: 844, theme: 'dark' });
    const { page, shot } = env;
    try {
      await bootCampaign(page, {
        enablePg: false,
        initialTaskPrePrompt: {
          enabled: true,
          text: '保持客观克制的事实核查视角，优先核对人物知情与时间线。',
          scope: 'selected',
          groups: ['review', 'mind'],
          sourceName: 'synthetic-study-preset.json',
        },
      });
      await page.evaluate(() => {
        const { H, stContext } = window.__m22;
        H.openTaskPresetDialog({
          read: () => H.normalizeTaskPrePrompt(stContext.extensionSettings.canonEngine.taskPrePrompt),
          write: (next) => { stContext.extensionSettings.canonEngine.taskPrePrompt = next; },
        });
      });
      await page.locator('dialog#ce-task-preset').waitFor({ state: 'visible' });
      const fontSize = await page.locator('#tp-text').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      assert.ok(fontSize >= 16, `expected mobile #tp-text font-size >= 16px to prevent iOS zoom, got ${fontSize}`);
      await shot('04-s2-preset-dialog-390-dark', '#ce-task-preset', 'Task preset dialog mobile 390 dark');
    } finally {
      await page.close();
    }
  }

  // --- 2D. 320x568 light: 2-step inline reset confirm + Escape dismisses inline confirm before dialog ---
  {
    const env = await makePage(browser, { width: 320, height: 568, theme: 'light' });
    const { page, shot } = env;
    try {
      await bootCampaign(page, {
        enablePg: false,
        initialTaskPrePrompt: {
          enabled: true,
          text: '待清空的示例前置提示词，用于验证两步内联确认与 Esc 逐层关闭。',
          scope: 'all',
          groups: ['review', 'extract_user', 'mind', 'living_world', 'copilot', 'other'],
          sourceName: 'synthetic-study-preset.json',
        },
      });
      await page.evaluate(() => {
        const { H, stContext } = window.__m22;
        H.openTaskPresetDialog({
          read: () => H.normalizeTaskPrePrompt(stContext.extensionSettings.canonEngine.taskPrePrompt),
          write: (next) => {
            if (!next.enabled && !next.text.trim()) delete stContext.extensionSettings.canonEngine.taskPrePrompt;
            else stContext.extensionSettings.canonEngine.taskPrePrompt = next;
          },
        });
      });
      const dialog = page.locator('dialog#ce-task-preset');
      await dialog.waitFor({ state: 'visible' });

      // Scroll to reset card & trigger step 1
      await page.locator('#ce-task-preset [data-tp="clear-start"]').scrollIntoViewIfNeeded();
      await page.locator('#ce-task-preset [data-tp="clear-start"]').click();
      const confirmBox = page.locator('#tp-clear-confirm');
      await confirmBox.waitFor({ state: 'visible' });
      await confirmBox.scrollIntoViewIfNeeded();

      await shot('05-s2-preset-confirm-320-light', '#ce-task-preset', 'Task preset 2-step inline clear confirm 320 light');

      // Escape MUST dismiss #tp-clear-confirm BEFORE closing dialog
      await page.keyboard.press('Escape');
      await confirmBox.waitFor({ state: 'hidden' });
      assert.equal(await dialog.isVisible(), true, 'Escape should dismiss #tp-clear-confirm first, keeping dialog open');

      // Re-open confirm -> cancel -> settings stay intact
      await page.locator('#ce-task-preset [data-tp="clear-start"]').click();
      await confirmBox.waitFor({ state: 'visible' });
      await page.locator('#ce-task-preset [data-tp="clear-cancel"]').click();
      await confirmBox.waitFor({ state: 'hidden' });
      assert.match(await page.locator('#tp-text').inputValue(), /待清空的示例前置提示词/);

      // Re-open confirm -> confirm -> clears everything with 0 native dialogs
      await page.locator('#ce-task-preset [data-tp="clear-start"]').click();
      await confirmBox.waitFor({ state: 'visible' });
      await page.locator('#ce-task-preset [data-tp="clear-confirm"]').click();
      await confirmBox.waitFor({ state: 'hidden' });
      assert.equal(await page.locator('#tp-text').inputValue(), '');
      assert.equal(await page.locator('#tp-enabled').isChecked(), false);
      assert.match(await page.locator('#tp-status').textContent(), /已清空并恢复默认关闭/);
      const clearedVal = await page.evaluate(() => window.__m22.stContext.extensionSettings.canonEngine.taskPrePrompt ?? null);
      assert.equal(clearedVal, null);
    } finally {
      await page.close();
    }
  }

  console.log('[PASS] S2 — #canon-engine-settings .canon-preset-row & #ce-task-preset (1440 dark/light, 390 dark, 320 light)');
}

// Helper to run 2-way parallel Any-Profile recall in #ce-recall and verify all invariants
async function runParallelProfileRecallOnPage(page, mockCtrl, { testQueueIsolation = false } = {}) {
  await page.evaluate(() => {
    window.__m22.H.showRecall(window.__m22.host, window.__m22.engine);
  });
  const recallBox = page.locator('#ce-recall');
  await recallBox.waitFor({ state: 'visible' });

  // Strict checkbox count === 1
  const cbCount = await page.locator('#ce-recall input[type="checkbox"]').count();
  assert.equal(cbCount, 1, `#ce-recall checkbox count must strictly be 1, got ${cbCount}`);

  // Wait for async /api/secrets/read to settle, then confirm profiles optgroup was NOT wiped
  await page.waitForFunction(() => document.querySelectorAll('#ce-recall optgroup[data-group="profiles"] option').length === 3);
  await page.waitForTimeout(80);
  const optStats = await page.evaluate(() => ({
    profiles: [...document.querySelectorAll('#ce-recall optgroup[data-group="profiles"] option')].map((o) => ({
      value: o.value,
      text: o.textContent,
      disabled: o.disabled,
    })),
    deepseek: [...document.querySelectorAll('#ce-recall optgroup[data-group="deepseek"] option')].map((o) => ({
      value: o.value,
      text: o.textContent,
    })),
  }));
  assert.equal(optStats.profiles.length, 3, 'async secrets/read must NOT wipe profiles optgroup');
  assert.ok(optStats.deepseek.length >= 1, 'deepseek optgroup must render fallback default option');

  // Select profile:gemini-flash
  const connSelect = page.locator('#ce-recall select[data-connection]');
  await connSelect.selectOption('profile:gemini-flash');
  assert.equal(await page.locator('#ce-recall [data-connection-hint]').getAttribute('data-state'), 'profile');
  assert.match(await page.locator('#ce-recall [data-connection-hint]').textContent(), /Gemini 2\.5 Flash/);

  // Install 2-way parallel mock profile responses (Lane 1: <think>+prose+fenced JSON+Gemini usageMetadata; Lane 2: Claude tool_use+usage)
  await page.evaluate((withQueueBlock) => {
    window.__profileCalls = [];
    window.__laneSeq = 0;
    window.__queueBlockedResolved = false;

    let releaseQueue = null;
    if (withQueueBlock) {
      window.__blockingTask = window.__m22.stModel.runTask(
        'evaluate',
        [
          { role: 'system', content: '[CANON_ENGINE_TASK:evaluate]\nQueue blocker test.' },
          { role: 'user', content: '{"blocker":true}' },
        ],
        { maxTokens: 256 },
      ).then((r) => {
        window.__queueBlockedResolved = true;
        return r;
      });
      window.__releaseQueue = () => releaseQueue?.();
    }

    window.__profileSendHandler = async (entry) => {
      if (entry.msgs.some((m) => String(m.content || '').includes('[CANON_ENGINE_TASK:evaluate]'))) {
        await new Promise((r) => { releaseQueue = r; });
        return { content: '{"blocker":"done"}' };
      }
      const laneNum = ++window.__laneSeq;
      await new Promise((r) => setTimeout(r, 150));
      if (laneNum === 1) {
        return {
          choices: [{
            message: {
              content: '<think>核对灯塔铜铃旧约，筛选最核心事件。</think>\n以下是最相关的往事编号：\n```json\n{"ids":[1],"parents":[]}\n```',
            },
          }],
          usageMetadata: {
            promptTokenCount: 412,
            candidatesTokenCount: 28,
            thoughtsTokenCount: 64,
            cachedContentTokenCount: 120,
          },
        };
      }
      return {
        content: [
          { type: 'thinking', thinking: '核对 Mira 亲身知情记录。' },
          { type: 'tool_use', id: 'toolu_m22_lane2', name: 'pick_memories', input: { ids: [1], parents: [] } },
        ],
        usage: {
          input_tokens: 356,
          output_tokens: 44,
          cache_read_input_tokens: 90,
        },
      };
    };
  }, testQueueIsolation);

  const secretsBefore = mockCtrl.secretsReadCalls;
  await page.locator('#ce-recall input[type="text"]').fill('Mira 灯塔 铜铃 约定');
  await page.locator('#ce-recall [data-rc="probe"]').click();

  // Wait for both parallel lanes to finish and render honest cost text
  await page.waitForFunction(() => {
    const sec = document.querySelector('#ce-recall section');
    const txt = sec?.textContent || '';
    return txt.includes('费用未知（按所选连接计费）') && txt.includes('输入 356');
  });

  const secretsAfter = mockCtrl.secretsReadCalls;
  assert.equal(secretsAfter, secretsBefore, '0 /api/secrets/read calls allowed during profile recall');

  const verify = await page.evaluate(() => {
    const recallCalls = window.__profileCalls.filter(
      (c) => !c.msgs.some((m) => String(m.content || '').includes('[CANON_ENGINE_TASK:evaluate]')),
    );
    const secText = document.querySelector('#ce-recall section')?.textContent || '';
    const queueStillBlockedDuringRecall = !window.__queueBlockedResolved;
    return { recallCalls, secText, queueStillBlockedDuringRecall };
  });

  if (testQueueIsolation) {
    assert.equal(verify.queueStillBlockedDuringRecall, true, 'profile recall must NOT be blocked by StModel.queue');
    await page.evaluate(async () => {
      window.__releaseQueue?.();
      await window.__blockingTask;
    });
  }

  assert.equal(verify.recallCalls.length, 2, `expected 2 parallel recall lanes, got ${verify.recallCalls.length}`);
  for (const c of verify.recallCalls) {
    assert.equal(c.profileId, 'gemini-flash');
    assert.equal(c.maxTokens, 1024);
    assert.equal(c.opts.stream, false);
    assert.equal(c.opts.extractData, false);
    assert.equal(c.opts.includePreset, false);
    assert.equal(c.extra.temperature, 0);
  }
  const overlapMs = Math.min(verify.recallCalls[0].endMs, verify.recallCalls[1].endMs)
    - Math.max(verify.recallCalls[0].startMs, verify.recallCalls[1].startMs);
  assert.ok(overlapMs > 20, `expected concurrent 2-way overlap > 0ms, got ${overlapMs.toFixed(1)}ms`);

  assert.match(verify.secText, /Gemini 2\.5 Flash \(gemini-2\.5-flash\)/);
  assert.match(verify.secText, /输入 412 · 输出 92 Token/);
  assert.match(verify.secText, /输入 356 · 输出 44 Token/);
  assert.match(verify.secText, /费用未知（按所选连接计费）/);
  assert.doesNotMatch(verify.secText, /\$\d/, 'must NEVER fabricate a DeepSeek $ cost for ST Connection Profile');
}

// ============================================================================
// S3 — #ce-recall Any-Profile Parallel Recall & Honest Cost (0 DeepSeek Keys)
// ============================================================================
async function runS3(browser) {
  // --- 3A. 1440x900 dark: profiles dropdown + 2-way parallel recall + #ce-monitor Tab 1 ---
  {
    const env = await makePage(browser, { width: 1440, height: 900, theme: 'dark' });
    const { page, mockCtrl, shot } = env;
    try {
      mockCtrl.secretsResponse = { api_key_deepseek: [] };
      await bootCampaign(page, { enablePg: true });
      wirePgSearch(page, mockCtrl);

      // Open #ce-recall and capture profiles selector before probe
      await page.evaluate(() => window.__m22.H.showRecall(window.__m22.host, window.__m22.engine));
      await page.locator('#ce-recall').waitFor({ state: 'visible' });
      await page.waitForFunction(() => document.querySelectorAll('#ce-recall optgroup[data-group="profiles"] option').length === 3);
      await page.locator('#ce-recall select[data-connection]').selectOption('profile:gemini-flash');
      await shot('06-s3-recall-profiles-1440-dark', '#ce-recall', 'Recall dialog with Any-Profile selector 1440 dark');

      // Close & re-run full parallel recall + StModel.queue isolation check
      await page.locator('#ce-recall [data-rc="close"]').click();
      await page.locator('#ce-recall').waitFor({ state: 'detached' });
      await runParallelProfileRecallOnPage(page, mockCtrl, { testQueueIsolation: true });

      // Close #ce-recall and open #ce-monitor Tab 1 (Model Calls)
      await page.locator('#ce-recall [data-rc="close"]').click();
      await page.locator('#ce-recall').waitFor({ state: 'detached' });
      await page.evaluate(() => {
        window.__m22.H.monitorCenter(window.__m22.host).show();
      });
      await page.locator('#ce-monitor').waitFor({ state: 'visible' });
      await page.locator('#ce-monitor [data-tab="1"]').click();

      const monitorText = await page.locator('#ce-monitor .body').innerText();
      assert.match(monitorText, /Gemini 2\.5 Flash \(gemini-2\.5-flash\)/);
      assert.match(monitorText, /输入 412/);
      assert.match(monitorText, /输出 92/);
      assert.match(monitorText, /缓存 120/);
      assert.match(monitorText, /输入 356/);
      assert.match(monitorText, /输出 44/);
      assert.match(monitorText, /缓存 90/);
      assert.match(monitorText, /费用未返回/);
      assert.doesNotMatch(monitorText, /\$\d/, '#ce-monitor must NEVER show fabricated DeepSeek $ cost');

      await shot('08-s3-monitor-calls-1440-dark', '#ce-monitor', 'Monitor Tab 1 profile names, real tokens & honest cost 1440 dark');
    } finally {
      await page.close();
    }
  }

  // --- 3B. 1440x900 light: recall results screenshot ---
  {
    const env = await makePage(browser, { width: 1440, height: 900, theme: 'light' });
    const { page, mockCtrl, shot } = env;
    try {
      mockCtrl.secretsResponse = { api_key_deepseek: [] };
      await bootCampaign(page, { enablePg: true });
      wirePgSearch(page, mockCtrl);
      await runParallelProfileRecallOnPage(page, mockCtrl);
      await page.locator('#ce-recall section').scrollIntoViewIfNeeded();
      await shot('07-s3-recall-results-1440-light', '#ce-recall', 'Recall results with honest cost 1440 light');
    } finally {
      await page.close();
    }
  }

  // --- 3C. 390x844 dark: recall mobile ---
  {
    const env = await makePage(browser, { width: 390, height: 844, theme: 'dark' });
    const { page, mockCtrl, shot } = env;
    try {
      mockCtrl.secretsResponse = { api_key_deepseek: [] };
      await bootCampaign(page, { enablePg: true });
      wirePgSearch(page, mockCtrl);
      await runParallelProfileRecallOnPage(page, mockCtrl);
      await shot('09-s3-recall-390-dark', '#ce-recall', 'Recall Any-Profile mobile 390 dark');
    } finally {
      await page.close();
    }
  }

  // --- 3D. 320x568 light: recall compact mobile ---
  {
    const env = await makePage(browser, { width: 320, height: 568, theme: 'light' });
    const { page, mockCtrl, shot } = env;
    try {
      mockCtrl.secretsResponse = { api_key_deepseek: [] };
      await bootCampaign(page, { enablePg: true });
      wirePgSearch(page, mockCtrl);
      await runParallelProfileRecallOnPage(page, mockCtrl);
      await page.locator('#ce-recall .ce-recall-content').evaluate((el) => { el.scrollTop = 0; });
      await shot('10-s3-recall-320-light', '#ce-recall', 'Recall Any-Profile compact mobile 320 light');
    } finally {
      await page.close();
    }
  }

  console.log('[PASS] S3 — #ce-recall Any-Profile Parallel Recall & Honest Cost + #ce-monitor Tab 1 (0 DeepSeek keys)');
}

// ============================================================================
// S4 — Legacy DeepSeek Compat + Deleted Profile Fallback + Reload Persistence
// ============================================================================
async function runS4(browser) {
  // --- 4A. Deleted profile:gone fallback + refuse silent redirect (1440x900 dark) ---
  {
    const env = await makePage(browser, { width: 1440, height: 900, theme: 'dark' });
    const { page, mockCtrl, generateCalls, shot } = env;
    try {
      mockCtrl.secretsResponse = { api_key_deepseek: [{ id: 'ds-legacy-1', label: 'WorldLoom - Flash' }] };
      await bootCampaign(page, {
        enablePg: true,
        preSavedRecallPrefs: { connection: 'profile:gone', enabled: true, maxCalls: 2 },
      });
      wirePgSearch(page, mockCtrl);

      await page.evaluate(() => window.__m22.H.showRecall(window.__m22.host, window.__m22.engine));
      await page.locator('#ce-recall').waitFor({ state: 'visible' });

      const missingOpt = page.locator('#ce-recall option[data-missing="true"]');
      assert.equal(await missingOpt.count(), 1);
      assert.equal(await missingOpt.getAttribute('value'), 'profile:gone');
      assert.equal(await missingOpt.evaluate((el) => el.disabled && el.matches(':disabled')), true);
      assert.match(await missingOpt.textContent(), /原酒馆连接已删除或不可用/);

      const hintEl = page.locator('#ce-recall [data-connection-hint]');
      assert.equal(await hintEl.getAttribute('data-state'), 'missing');
      assert.match(await hintEl.textContent(), /原酒馆连接已不存在/);

      // Trigger probe -> must refuse silent redirect (0 profile calls, 0 DeepSeek generate calls)
      await page.locator('#ce-recall input[type="text"]').fill('Mira 灯塔 铜铃 约定');
      await page.locator('#ce-recall [data-rc="probe"]').click();
      await page.waitForFunction(() =>
        (document.querySelector('#ce-recall section')?.textContent || '').includes('已不存在或已停用'),
      );

      const profileCallCount = await page.evaluate(() => window.__profileCalls.length);
      assert.equal(profileCallCount, 0, 'deleted profile must refuse silent redirect to another profile');
      assert.equal(generateCalls.length, 0, 'deleted profile must refuse silent redirect to DeepSeek');

      await shot('11-s4-recall-deleted-profile-1440-dark', '#ce-recall', 'Deleted profile fallback & no silent redirect 1440 dark');
    } finally {
      await page.close();
    }
  }

  // --- 4B. Legacy DeepSeek compat: secrets/read, max_tokens: 128, DeepSeek cost estimate (320x568 light) ---
  {
    const env = await makePage(browser, { width: 320, height: 568, theme: 'light' });
    const { page, mockCtrl, generateCalls, shot } = env;
    try {
      mockCtrl.secretsResponse = { api_key_deepseek: [{ id: 'ds-legacy-1', label: 'WorldLoom - Flash' }] };
      await bootCampaign(page, { enablePg: true });
      wirePgSearch(page, mockCtrl);

      await page.evaluate(() => window.__m22.H.showRecall(window.__m22.host, window.__m22.engine));
      await page.locator('#ce-recall').waitFor({ state: 'visible' });
      await page.waitForFunction(() =>
        [...document.querySelectorAll('#ce-recall optgroup[data-group="deepseek"] option')].some((o) => o.value === 'ds-legacy-1'),
      );
      await page.locator('#ce-recall select[data-connection]').selectOption('ds-legacy-1');
      assert.equal(await page.locator('#ce-recall [data-connection-hint]').getAttribute('data-state'), 'deepseek');

      const secretsBefore = mockCtrl.secretsReadCalls;
      await page.locator('#ce-recall input[type="text"]').fill('Mira 灯塔 铜铃 约定');
      await page.locator('#ce-recall [data-rc="probe"]').click();
      await page.waitForFunction(() =>
        (document.querySelector('#ce-recall section')?.textContent || '').includes('估算 $'),
      );

      assert.ok(mockCtrl.secretsReadCalls > secretsBefore, 'legacy DeepSeek path must still call /api/secrets/read');
      assert.ok(generateCalls.length >= 1, 'legacy DeepSeek path must call /api/backends/chat-completions/generate');
      for (const reqBody of generateCalls) {
        assert.equal(reqBody.max_tokens, 128, `legacy DeepSeek must preserve max_tokens=128, got ${reqBody.max_tokens}`);
        assert.equal(reqBody.secret_id, 'ds-legacy-1');
      }
      const dsText = await page.locator('#ce-recall section').textContent();
      assert.match(dsText, /估算 \$0\./);

      await page.locator('#ce-recall section').scrollIntoViewIfNeeded();
      await shot('12-s4-recall-legacy-ds-320-light', '#ce-recall', 'Legacy DeepSeek compat & cost estimate 320 light');
    } finally {
      await page.close();
    }
  }

  // --- 4C. Real document reload preserves profile:<id> & taskPrePrompt ---
  {
    const env = await makePage(browser, { width: 1440, height: 900, theme: 'dark' });
    const { page, mockCtrl, installPageAssets, assertClean } = env;
    const PERSIST_KEY = 'm22_e2e_ext_settings';
    try {
      mockCtrl.secretsResponse = { api_key_deepseek: [] };
      await bootCampaign(page, { enablePg: true, persistSettingsKey: PERSIST_KEY });
      wirePgSearch(page, mockCtrl);

      // Persist profile:claude-sonnet in #ce-recall
      await page.evaluate(() => window.__m22.H.showRecall(window.__m22.host, window.__m22.engine));
      await page.locator('#ce-recall').waitFor({ state: 'visible' });
      await page.locator('#ce-recall select[data-connection]').selectOption('profile:claude-sonnet');
      await page.locator('#ce-recall [data-rc="close"]').click();
      await page.locator('#ce-recall').waitFor({ state: 'detached' });

      // Persist taskPrePrompt in #ce-task-preset via settings panel button
      await page.evaluate(() => {
        const body = document.querySelector('#canon-engine-settings .inline-drawer-content');
        if (body) body.style.display = 'block';
        document.querySelectorAll('#canon-engine-settings details.canon-card').forEach((d) => { d.open = true; });
      });
      await page.locator('#canon-engine-settings [data-act="task-preset"]').click();
      await page.locator('dialog#ce-task-preset').waitFor({ state: 'visible' });
      await page.locator('#tp-enabled').check();
      await page.locator('#tp-scope-selected').check();
      for (const g of ['extract_user', 'living_world', 'copilot', 'other']) {
        await page.locator(`#ce-task-preset input[data-tp-group="${g}"]`).uncheck();
      }
      await page.locator('#tp-text').fill('离线重载持久化校验：严格输出单一 JSON。');
      await page.locator('#ce-task-preset [data-tp="save"]').click();
      await page.locator('dialog#ce-task-preset').waitFor({ state: 'detached' });

      // Real browser reload!
      await page.reload();
      await installPageAssets();
      await bootCampaign(page, { enablePg: true, persistSettingsKey: PERSIST_KEY });
      wirePgSearch(page, mockCtrl);

      // Re-open #ce-recall and assert profile:claude-sonnet survived reload
      await page.evaluate(() => window.__m22.H.showRecall(window.__m22.host, window.__m22.engine));
      await page.locator('#ce-recall').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#ce-recall select[data-connection]').inputValue(), 'profile:claude-sonnet');
      await assertClean('#ce-recall', 's4-reload-recall');
      await page.locator('#ce-recall [data-rc="close"]').click();
      await page.locator('#ce-recall').waitFor({ state: 'detached' });

      // Re-open #ce-task-preset and assert taskPrePrompt survived reload
      await page.evaluate(() => {
        const body = document.querySelector('#canon-engine-settings .inline-drawer-content');
        if (body) body.style.display = 'block';
        document.querySelectorAll('#canon-engine-settings details.canon-card').forEach((d) => { d.open = true; });
      });
      await page.locator('#canon-engine-settings [data-act="task-preset"]').click();
      await page.locator('dialog#ce-task-preset').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#tp-enabled').isChecked(), true);
      assert.equal(await page.locator('#tp-scope-selected').isChecked(), true);
      assert.equal(await page.locator('#tp-text').inputValue(), '离线重载持久化校验：严格输出单一 JSON。');
      const checkedGroups = await page.evaluate(() =>
        [...document.querySelectorAll('#ce-task-preset input[data-tp-group]:checked')].map((el) => el.dataset.tpGroup),
      );
      assert.deepEqual(checkedGroups, ['review', 'mind']);
      await assertClean('#ce-task-preset', 's4-reload-task-preset');
    } finally {
      await page.close();
    }
  }

  console.log('[PASS] S4 — Legacy DeepSeek Compat + Deleted Profile Fallback + Real Reload Persistence');
}

const browser = await chromium.launch({ headless: true });
try {
  await runS1(browser);
  await runS2(browser);
  await runS3(browser);
  await runS4(browser);
  if (SHOTS_DIR) {
    assert.equal(capturedShots.length, 12, `expected exactly 12 screenshots, captured ${capturedShots.length}`);
  }
  console.log(`\nALL 4 M22 E2E SCENARIOS PASSED · screenshots=${capturedShots.length}`);
} finally {
  await browser.close();
}
