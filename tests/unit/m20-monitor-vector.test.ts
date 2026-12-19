import { describe, expect, it, vi } from 'vitest';
import {
  Recording,
  clean,
  firstIssue,
  generationStage,
  issue,
  label,
  outcome,
  progressGroup,
  reasonHelp,
  report,
  stopped,
  type Step,
} from '../../src/hosts/sillytavern/monitor-model';
import { MonitorCenter, isMemoryStep } from '../../src/hosts/sillytavern/monitor-ui';

const baseStart = { id: 'm20-vec-1', op: 'normal', revision: 3, messages: 6, started: Date.now(), pack: '1.1' };
const committed = { outcome: 'committed', revision: 4, notes: [] as string[] };

function makeDialogHarness() {
  const listeners = new Map<string, Array<(evt: unknown) => void>>();
  const attrs = new Map<string, string>();
  const selectEl = { value: 'focus', title: '', onchange: null as (() => void) | null };
  const filterBtn = {
    textContent: '',
    setAttribute: (_k: string, _v: string) => {},
  };
  const toolEl = {
    hidden: false,
    querySelector: (sel: string) => (sel === 'button' ? filterBtn : null),
  };
  const kindsButtons = ['全部', '剧情', '工作台', '检索', '维护'].map((kind) => ({
    dataset: { kind },
    setAttribute: (_k: string, _v: string) => {},
  }));
  const kindsEl = {
    hidden: false,
    querySelectorAll: (sel: string) => (sel === 'button' ? kindsButtons : []),
  };
  const navButtons = [0, 1, 2, 3].map((i) => ({
    dataset: { tab: String(i) },
    setAttribute: (_k: string, _v: string) => {},
  }));
  const footerButtons = [{ disabled: false }, { disabled: false }, { disabled: false }];
  const previewBtn = { textContent: '' };
  const feedbackEl = { textContent: '' };
  const barEl = {
    dataset: {} as Record<string, string>,
    innerHTML: '',
  };
  const bodyEl = {
    innerHTML: '',
    scrollTop: 0,
    scrollHeight: 0,
    clientHeight: 0,
    querySelectorAll: () => [],
    querySelector: () => null,
  };
  const dialog = {
    id: '',
    open: false,
    isConnected: true,
    innerHTML: '',
    setAttribute: (k: string, v: string) => attrs.set(k, v),
    addEventListener: (type: string, fn: (evt: unknown) => void) => {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    querySelector: (sel: string) => {
      if (sel === 'select') return selectEl;
      if (sel === '.body') return bodyEl;
      if (sel === '.tool') return toolEl;
      if (sel === '.kinds') return kindsEl;
      if (sel === '.bar') return barEl;
      if (sel === '.feedback') return feedbackEl;
      if (sel === '[data-do="preview"]') return previewBtn;
      return null;
    },
    querySelectorAll: (sel: string) => {
      if (sel === 'nav button') return navButtons;
      if (sel === 'footer button') return footerButtons;
      return [];
    },
    showModal: () => {
      dialog.open = true;
    },
    close: () => {
      dialog.open = false;
    },
    remove: () => {
      dialog.isConnected = false;
    },
    dispatchClick: (dataset: Record<string, string>) => {
      const btn = { dataset };
      for (const fn of listeners.get('click') ?? []) {
        fn({ target: { closest: (sel: string) => (sel === 'button' ? btn : null) } });
      }
    },
  };
  return { dialog, bodyEl, barEl };
}

describe('M20 semantic vector monitor model & UI', () => {
  it('exposes Chinese labels for vector_recall and vector_index', () => {
    expect(label('vector_recall')).toBe('语义向量召回');
    expect(label('vector_index')).toBe('语义向量索引');
  });

  it('maps active vector_recall to retrieval stage 1 and surfaces live stage label', () => {
    const c = new MonitorCenter('m20-stage', () => 'ready');
    const r = c.begin(baseStart);
    const doneSettle = r.begin('settle');
    expect(generationStage(r.entry)).toBe(0);
    doneSettle('ok');

    const doneVec = r.begin('vector_recall');
    expect(generationStage(r.entry)).toBe(1);
    expect(c.liveLabel()).toBe('语义向量召回');
    expect(c.stages()).toContain('<span aria-current="step">检索</span>');
    doneVec('ok');

    const doneDraft = r.begin('draft');
    expect(generationStage(r.entry)).toBe(2);
    doneDraft('ok');

    r.finish(committed);
    expect(generationStage(r.entry)).toBeUndefined();
    c.disconnect();
  });

  it('surfaces vector_recall fallback via issue() without marking committed turn as stopped/failed', () => {
    const c = new MonitorCenter('m20-fallback', () => 'ready');
    const r = c.begin(baseStart);
    r.add('settle', 'ok');
    r.add('vector_recall', 'fallback', 'vector_timeout: 2500ms 请求超时');
    r.add('retrieve', 'ok');
    r.add('draft', 'ok');
    r.add('save', 'ok');
    r.finish(committed);

    const vecStep = r.entry.steps.find((s) => s.key === 'vector_recall')!;
    expect(vecStep).toBeDefined();
    expect(issue(vecStep)).toBe(true);
    expect(progressGroup(vecStep)).toBe(2);
    expect(firstIssue(r.entry)).toBe(1);
    expect(stopped(r.entry)).toBe(false);
    expect(outcome(r.entry)).toBe('完成 · 有异常');
    expect(c.needsAttention).toBe(true);
    expect(report(r.entry)).toContain('语义向量召回 [vector_recall]');
    expect(report(r.entry)).toContain('已回退');
    c.disconnect();
  });

  it('provides plain-language non-blocking fallback guidance in reasonHelp for vector failures', () => {
    const cases: Array<{ step: Step; expectMatch: RegExp }> = [
      {
        step: { key: 'vector_recall', at: 10, ms: 2500, state: 'fallback', detail: 'vector_timeout: 超过 2500ms 超时' },
        expectMatch: /超时.*自动回退常规检索.*不会卡住/,
      },
      {
        step: { key: 'vector_recall', at: 10, ms: 120, state: 'fallback', detail: 'vector_rate_limit: HTTP 429 限流' },
        expectMatch: /429.*限流.*自动回退常规检索.*不会卡住/,
      },
      {
        step: { key: 'vector_recall', at: 10, ms: 90, state: 'fallback', detail: 'vector_auth: 401 密钥无效或无权限' },
        expectMatch: /密钥.*请勿分享密钥.*自动回退常规检索.*不会卡住/,
      },
      {
        step: { key: 'vector_recall', at: 10, ms: 40, state: 'fallback', detail: 'vector_cors: CORS 跨域失败，请设置 OLLAMA_ORIGINS=*' },
        expectMatch: /CORS.*OLLAMA_ORIGINS=\*.*自动回退常规检索.*不会卡住/,
      },
      {
        step: { key: 'vector_recall', at: 10, ms: 5, state: 'fallback', detail: 'vector_mixed_content: HTTPS 页面无法直接访问 HTTP 接口' },
        expectMatch: /HTTPS.*HTTP.*自动回退常规检索.*不会卡住/,
      },
      {
        step: { key: 'vector_recall', at: 10, ms: 30, state: 'fallback', detail: 'bad_request: dimensions 参数不支持' },
        expectMatch: /dimensions.*自动回退常规检索.*不会卡住/,
      },
      {
        step: { key: 'vector_index', at: 500, ms: 100, state: 'fallback', detail: 'unexpected failure' },
        expectMatch: /自动回退常规检索.*不会卡住/,
      },
    ];

    for (const tc of cases) {
      const help = reasonHelp(tc.step);
      expect(help).toMatch(tc.expectMatch);
    }

    // Preserve existing non-vector guidance untouched
    expect(reasonHelp({ key: 'lane_world', at: 0, state: 'fallback', detail: 'HTTP 401' })).toBe(
      '检查该步骤所用连接和密钥权限。请勿分享密钥。',
    );
    expect(reasonHelp({ key: 'lane_world', at: 0, state: 'fallback', detail: 'HTTP 429 rate limit' })).toBe(
      '供应商限流。等候后重试，查看并发与配额。',
    );
  });

  it('defensively redacts SiliconFlow pk- tokens and other secrets in clean() and report() while preserving short IDs', () => {
    const pkDash = 'pk' + '-' + '1234567890abcdef';
    const pkUnder = 'PK' + '_' + 'fedcba0987654321';
    const skToken = 'sk' + '-' + 'demo9876543210abcd';
    const raw = `vector_auth 401 token=${pkDash} alt=${pkUnder} bearer=Bearer ${skToken} url=https://api.example.test/v1/embeddings id=PK_A`;

    const cleaned = clean(raw);
    expect(cleaned).not.toContain(pkDash);
    expect(cleaned).not.toContain(pkUnder);
    expect(cleaned).not.toContain(skToken);
    expect(cleaned).not.toContain('api.example.test');
    expect(cleaned).toContain('PK_A');
    expect(cleaned).toMatch(/\[redacted\]|\[凭据已隐藏\]/);

    const r = new Recording(baseStart, () => {});
    r.add('vector_recall', 'fallback', `vector_auth: echo ${pkDash} with short PK_A`);
    r.finish({ outcome: 'committed', revision: 4, notes: [`note ${pkUnder}`] });
    const out = report(r.entry);
    expect(out).not.toContain(pkDash);
    expect(out).not.toContain(pkUnder);
    expect(out).toContain('PK_A');
  });

  it('includes vector_recall and vector_index in monitor-ui memory tab and progress tab', () => {
    expect(isMemoryStep('vector_recall')).toBe(true);
    expect(isMemoryStep('vector_index')).toBe(true);
    expect(isMemoryStep('draft')).toBe(false);

    const { dialog, bodyEl } = makeDialogHarness();
    vi.stubGlobal('document', {
      createElement: () => dialog,
      querySelector: () => null,
      body: { appendChild: () => dialog },
      activeElement: null,
    });
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
      cb();
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});

    const c = new MonitorCenter('m20-ui-memory', () => '向量召回就绪');
    try {
      const r = c.begin(baseStart);
      r.add('vector_recall', 'fallback', 'vector_cors: CORS 跨域拦截');
      r.add('retrieve', 'ok', '常规检索完成');
      r.add('draft', 'ok', '正文完成');
      r.add('vector_index', 'ok', '增量索引 2 条');
      r.finish(committed);

      c.show();
      // Tab 0 (执行进度): includes vector_recall, vector_index, and draft + vector guidance
      expect(bodyEl.innerHTML).toContain('语义向量召回');
      expect(bodyEl.innerHTML).toContain('语义向量索引');
      expect(bodyEl.innerHTML).toContain('draft');
      expect(bodyEl.innerHTML).toContain('OLLAMA_ORIGINS=*');

      // Switch to Tab 2 (记忆检索): includes vector_recall & vector_index & retrieve, excludes draft
      dialog.dispatchClick({ tab: '2' });
      expect(bodyEl.innerHTML).toContain('语义向量召回');
      expect(bodyEl.innerHTML).toContain('vector_recall');
      expect(bodyEl.innerHTML).toContain('语义向量索引');
      expect(bodyEl.innerHTML).toContain('vector_index');
      expect(bodyEl.innerHTML).toContain('查找引用与因果');
      expect(bodyEl.innerHTML).not.toContain('draft');
    } finally {
      c.disconnect();
      vi.unstubAllGlobals();
    }
  });
});
