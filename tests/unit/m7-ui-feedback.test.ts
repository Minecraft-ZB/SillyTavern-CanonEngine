import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  classifyError,
  clearFieldErrors,
  ensureFeedbackStyle,
  renderEmptyState,
  renderErrorCard,
  renderPartialBanner,
  setFieldError,
} from '../../src/hosts/sillytavern/ui-feedback';
import {
  attachInlineValidation,
  readCount,
  validateAtlasField,
} from '../../src/hosts/sillytavern/atlas-controls';
import { dashboard } from '../../src/hosts/sillytavern/atlas-dashboard';
import {
  validatePromptAlias,
  validatePromptExclude,
  validatePromptNote,
} from '../../src/hosts/sillytavern/prompt-ui';

interface MockClassList {
  set: Set<string>;
  add(...tokens: string[]): void;
  remove(...tokens: string[]): void;
  toggle(token: string, force?: boolean): boolean;
  contains(token: string): boolean;
}

interface MockNode {
  tagName: string;
  id: string;
  type: string;
  value: string;
  min: string;
  max: number;
  checked: boolean;
  disabled: boolean;
  hidden: boolean;
  inert: boolean;
  isConnected: boolean;
  scrollTop: number;
  textContent: string;
  innerHTML: string;
  validity: { badInput: boolean };
  dataset: Record<string, string>;
  classList: MockClassList;
  parentElement: MockNode | null;
  children: MockNode[];
  attrs: Map<string, string>;
  listeners: Map<string, Array<(e: unknown) => void>>;
  className: string;
  readonly nextElementSibling: MockNode | null;
  readonly nextSibling: MockNode | null;
  setAttribute(name: string, val: string): void;
  getAttribute(name: string): string | null;
  removeAttribute(name: string): void;
  appendChild(child: MockNode): MockNode;
  insertBefore(child: MockNode, ref: MockNode | null): MockNode;
  insertAdjacentElement(pos: string, child: MockNode): MockNode;
  remove(): void;
  addEventListener(ev: string, fn: (e: unknown) => void, capture?: boolean): void;
  removeEventListener(ev: string, fn: (e: unknown) => void, capture?: boolean): void;
  dispatch(ev: string, target?: MockNode): void;
  querySelector<T = MockNode>(sel: string): T | null;
  querySelectorAll<T = MockNode>(sel: string): T[];
  readonly valueAsNumber: number;
}

function createMockNode(tagName: string, id = ''): MockNode {
  const classes = new Set<string>();
  const attrs = new Map<string, string>();
  const listeners = new Map<string, Array<(e: unknown) => void>>();
  const children: MockNode[] = [];

  const matchesSelector = (node: MockNode, sel: string): boolean => {
    const s = sel.trim();
    if (s.startsWith('#')) return node.id === s.slice(1);
    if (s.startsWith('.')) {
      const m = s.match(/^\.([a-zA-Z0-9_-]+)(?:\[data-field-err-for="([^"]+)"\])?$/);
      if (m) {
        if (!node.classList.contains(m[1])) return false;
        if (m[2] && node.dataset.fieldErrFor !== m[2]) return false;
        return true;
      }
      return node.classList.contains(s.slice(1));
    }
    const attrMatch = s.match(/^\[([a-zA-Z0-9_-]+)="?([^"\]]+)"?\]$/);
    if (attrMatch) {
      return node.getAttribute(attrMatch[1]) === attrMatch[2];
    }
    return node.tagName.toLowerCase() === s.toLowerCase();
  };

  const walk = (root: MockNode, sel: string, out: MockNode[]): void => {
    for (const child of root.children) {
      if (matchesSelector(child, sel)) out.push(child);
      walk(child, sel, out);
    }
  };

  const node: MockNode = {
    tagName: tagName.toUpperCase(),
    id,
    type: '',
    value: '',
    min: '0',
    max: 1,
    checked: false,
    disabled: false,
    hidden: false,
    inert: false,
    isConnected: true,
    scrollTop: 0,
    textContent: '',
    innerHTML: '',
    validity: { badInput: false },
    dataset: {},
    attrs,
    listeners,
    parentElement: null,
    children,
    classList: {
      set: classes,
      add(...tokens: string[]) {
        for (const t of tokens) if (t) classes.add(t);
      },
      remove(...tokens: string[]) {
        for (const t of tokens) classes.delete(t);
      },
      toggle(token: string, force?: boolean) {
        if (force === undefined) {
          if (classes.has(token)) {
            classes.delete(token);
            return false;
          }
          classes.add(token);
          return true;
        }
        if (force) classes.add(token);
        else classes.delete(token);
        return force;
      },
      contains(token: string) {
        return classes.has(token);
      },
    },
    get className() {
      return [...classes].join(' ');
    },
    set className(v: string) {
      classes.clear();
      for (const t of String(v || '').split(/\s+/).filter(Boolean)) classes.add(t);
    },
    get nextElementSibling() {
      if (!node.parentElement) return null;
      const idx = node.parentElement.children.indexOf(node);
      return idx >= 0 ? (node.parentElement.children[idx + 1] ?? null) : null;
    },
    get nextSibling() {
      return node.nextElementSibling;
    },
    get valueAsNumber() {
      if (node.validity.badInput || node.value.trim() === '') return Number.NaN;
      return Number(node.value);
    },
    setAttribute(name: string, val: string) {
      attrs.set(name, val);
      if (name === 'id') node.id = val;
    },
    getAttribute(name: string) {
      if (name === 'id') return node.id || null;
      return attrs.get(name) ?? null;
    },
    removeAttribute(name: string) {
      attrs.delete(name);
    },
    appendChild(child: MockNode) {
      if (child.parentElement) child.remove();
      child.parentElement = node;
      children.push(child);
      return child;
    },
    insertBefore(child: MockNode, ref: MockNode | null) {
      if (child.parentElement) child.remove();
      child.parentElement = node;
      const idx = ref ? children.indexOf(ref) : -1;
      if (idx < 0) children.push(child);
      else children.splice(idx, 0, child);
      return child;
    },
    insertAdjacentElement(pos: string, child: MockNode) {
      if (pos === 'afterend' && node.parentElement) {
        node.parentElement.insertBefore(child, node.nextElementSibling);
      } else {
        node.appendChild(child);
      }
      return child;
    },
    remove() {
      if (!node.parentElement) return;
      const idx = node.parentElement.children.indexOf(node);
      if (idx >= 0) node.parentElement.children.splice(idx, 1);
      node.parentElement = null;
    },
    addEventListener(ev: string, fn: (e: unknown) => void) {
      listeners.set(ev, [...(listeners.get(ev) ?? []), fn]);
    },
    removeEventListener(ev: string, fn: (e: unknown) => void) {
      listeners.set(
        ev,
        (listeners.get(ev) ?? []).filter((f) => f !== fn),
      );
    },
    dispatch(ev: string, target?: MockNode) {
      for (const fn of listeners.get(ev) ?? []) {
        fn({ target: target ?? node });
      }
    },
    querySelector<T = MockNode>(sel: string) {
      const out: MockNode[] = [];
      walk(node, sel, out);
      return (out[0] as unknown as T) ?? null;
    },
    querySelectorAll<T = MockNode>(sel: string) {
      const out: MockNode[] = [];
      walk(node, sel, out);
      return out as unknown as T[];
    },
  };
  return node;
}

function installMockDocument() {
  const head = createMockNode('head');
  const body = createMockNode('body');
  const doc = {
    head,
    body,
    createElement: (tag: string) => createMockNode(tag),
    getElementById: (id: string) => head.querySelector('#' + id) ?? body.querySelector('#' + id),
  };
  vi.stubGlobal('document', doc);
  return doc;
}

describe('m7 ui-feedback & inline validation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('classifyError covers all 7 categories + generic fallback', () => {
    it('classifies API key / auth errors (401/403/invalid api key/no key/凭据缺失)', () => {
      for (const sample of [
        'HTTP 401 Unauthorized: invalid api key',
        'Error 403 Forbidden: access denied',
        'No key configured for this provider',
        '凭据缺失，无法发起模型请求',
        { status: 401, error: { message: 'Incorrect API key provided: ' + 'sk-' + 'proj-1234567890abcdef' } },
      ]) {
        const res = classifyError(sample);
        expect(res.kind).toBe('api_key');
        expect(res.retryable).toBe(false);
        expect(res.actionHint).toBe('check_model');
        expect(res.title).toContain('密钥');
      }
    });

    it('classifies balance / quota exhaustion (402/insufficient_quota/billing/credit/余额)', () => {
      for (const sample of [
        'HTTP 402 Payment Required',
        'Error: insufficient_quota - please check your billing details',
        '429 insufficient_quota: You exceeded your current quota, check billing',
        'insufficient balance on account',
        'Out of credits for current workspace',
        '账户余额不足，请先充值',
      ]) {
        const res = classifyError(sample);
        expect(res.kind).toBe('quota');
        expect(res.retryable).toBe(false);
        expect(res.actionHint).toBe('check_model');
      }
    });

    it('classifies rate limit errors (429/rate limit/too many requests/quota exceeded per minute/限流)', () => {
      for (const sample of [
        'HTTP 429 Too Many Requests',
        'Rate limit reached for gpt-4o on tokens per min',
        'quota exceeded per minute (RPM limit)',
        '触发限流，请稍后再试',
      ]) {
        const res = classifyError(sample);
        expect(res.kind).toBe('rate_limit');
        expect(res.retryable).toBe(true);
        expect(res.actionHint).toBe('retry');
      }
    });

    it('classifies timeout errors (timeout/timed out/504/ETIMEDOUT/deadline/超时)', () => {
      for (const sample of [
        'Request timed out after 300s',
        'HTTP 504 Gateway Timeout',
        'connect ETIMEDOUT 10.0.0.1:443',
        'DEADLINE_EXCEEDED waiting for upstream',
        '模型响应超时，已中止请求',
      ]) {
        const res = classifyError(sample);
        expect(res.kind).toBe('timeout');
        expect(res.retryable).toBe(true);
      }
    });

    it('classifies offline / unreachable network errors', () => {
      for (const sample of [
        new TypeError('Failed to fetch'),
        'NetworkError when attempting to fetch resource',
        'connect ECONNREFUSED 127.0.0.1:8000',
        'AxiosError: ERR_NETWORK',
        'Browser is offline',
        '本地断网，无法连接到服务器',
      ]) {
        const res = classifyError(sample);
        expect(res.kind).toBe('offline');
        expect(res.retryable).toBe(true);
      }
    });

    it('classifies upstream 5xx server errors (500/502/503/overloaded)', () => {
      for (const sample of [
        'HTTP 500 Internal Server Error',
        '502 Bad Gateway',
        '503 Service Unavailable',
        'The server is currently overloaded, please retry',
      ]) {
        const res = classifyError(sample);
        expect(res.kind).toBe('server_5xx');
        expect(res.retryable).toBe(true);
      }
    });

    it('classifies validation and format errors', () => {
      for (const sample of [
        'Validation failed: field required',
        'SyntaxError: Unexpected token } in JSON at position 12',
        '请检查「等待秒数」。不能超过 86400 秒',
        '标签格式不符：含非法字符',
        '名称为必填项，不能为空',
      ]) {
        const res = classifyError(sample);
        expect(res.kind).toBe('validation');
        expect(res.retryable).toBe(false);
      }
    });

    it('falls back to generic without leaking raw JSON or stack traces into visible reason', () => {
      const rawJson =
        '{"unexpected_blob":true,"trace":"Error: boom\\n    at run (C:\\\\Users\\\\alice\\\\secret\\\\app.ts:42:9)"}';
      const res = classifyError(rawJson);
      expect(res.kind).toBe('generic');
      expect(res.reason).not.toContain('unexpected_blob');
      expect(res.reason).not.toContain('C:\\Users\\alice');
      expect(res.raw).not.toContain('C:\\Users\\alice');
      expect(res.raw).toContain('[path]');
    });

    it('redacts API keys, tokens, passwords, URLs and local paths via clean()', () => {
      const fakeKey = 'sk-' + 'proj-supersecretkey9999';
      const leak =
        'HTTP 401 failed at https://api.secret-host.example/v1 with Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123456 and ' + fakeKey + ' and x-api-key=secret_token_abc and password=my-pass';
      const info = classifyError(leak);
      expect(info.kind).toBe('api_key');
      expect(info.raw).not.toContain(fakeKey);
      expect(info.raw).not.toContain('secret_token_abc');
      expect(info.raw).not.toContain('my-pass');
      expect(info.raw).not.toContain('api.secret-host.example');
      expect(info.raw).not.toContain('signature123456');

      const html = renderErrorCard(leak);
      expect(html).not.toContain(fakeKey);
      expect(html).not.toContain('secret_token_abc');
      expect(html).toContain('<details class="ce-err-raw"><summary>查看原始报错详情</summary><pre>');
    });
  });

  describe('HTML renderers & XSS protection', () => {
    it('renderErrorCard escapes XSS payloads and sanitizes action attributes', () => {
      installMockDocument();
      const html = renderErrorCard('<img src=x onerror=alert(1)> HTTP 429 rate limit', {
        titlePrefix: '<b>工作台</b>',
        actions: [
          { label: '重试 <script>x</script>', attr: 'data-act="retry" onclick="evil()"', primary: true },
        ],
        compact: true,
      });
      expect(html).toContain('class="ce-err-card ce-err-compact"');
      expect(html).toContain('data-err-kind="rate_limit"');
      expect(html).toContain('&lt;b&gt;工作台&lt;/b&gt;');
      expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
      expect(html).toContain('data-act="retry"');
      expect(html).not.toContain('onclick=');
      expect(html).not.toContain('<script>');
      expect(html).toContain('ce-btn-primary');
    });

    it('renderEmptyState renders icon, escaped content, and CTA buttons', () => {
      installMockDocument();
      const html = renderEmptyState({
        title: '没有匹配结果 <1>',
        desc: '试试清空筛选条件 & 重新查看',
        icon: 'graph',
        actions: [{ label: '清空筛选条件', attr: 'data-do="resetFilter"', primary: true }],
      });
      expect(html).toContain('class="ce-empty-state"');
      expect(html).toContain('ce-symbol');
      expect(html).toContain('没有匹配结果 &lt;1&gt;');
      expect(html).toContain('试试清空筛选条件 &amp; 重新查看');
      expect(html).toContain('data-do="resetFilter"');
    });

    it('renderPartialBanner highlights failures and toggles retry button by running state', () => {
      installMockDocument();
      const partialDone = renderPartialBanner({
        label: '本轮解析与终审结果',
        ok: 8,
        failed: 2,
        total: 10,
        running: false,
        retryAttr: 'data-do="retryFailed"',
        retryLabel: '仅重试失败片段（2 段）',
      });
      expect(partialDone).toContain('class="ce-partial-bar is-warn"');
      expect(partialDone).toContain('成功 <b class="ce-partial-ok">8</b> 段');
      expect(partialDone).toContain('失败 <b class="ce-partial-fail">2</b> 段');
      expect(partialDone).toContain('总计 <b class="ce-partial-total">10</b> 段');
      expect(partialDone).toContain('data-do="retryFailed"');
      expect(partialDone).toContain('仅重试失败片段（2 段）');

      const partialRunning = renderPartialBanner({
        label: '本轮解析与终审结果',
        ok: 3,
        failed: 1,
        total: 10,
        running: true,
        retryAttr: 'data-do="retryFailed"',
      });
      expect(partialRunning).toContain('is-running');
      expect(partialRunning).not.toContain('data-do="retryFailed"');

      const allOk = renderPartialBanner({
        label: '本轮解析与终审结果',
        ok: 10,
        failed: 0,
        total: 10,
        running: false,
        retryAttr: 'data-do="retryFailed"',
      });
      expect(allOk).toContain('is-ok');
      expect(allOk).toContain('全部完成');
      expect(allOk).not.toContain('data-do="retryFailed"');
    });
  });

  describe('ensureFeedbackStyle, setFieldError & clearFieldErrors DOM lifecycle', () => {
    it('injects #ce-feedback-style idempotently and manages inline field errors safely', () => {
      const doc = installMockDocument();
      ensureFeedbackStyle();
      ensureFeedbackStyle();
      expect(doc.head.children.length).toBe(1);
      const styleEl = doc.head.children[0];
      expect(styleEl.id).toBe('ce-feedback-style');
      for (const cls of [
        '.ce-err-card',
        '.ce-err-raw',
        '.ce-empty-state',
        '.ce-partial-bar',
        '.ce-field-invalid',
        '.ce-field-err',
      ]) {
        expect(styleEl.textContent).toContain(cls);
      }

      const form = createMockNode('form');
      const label = createMockNode('label');
      const input = createMockNode('input', 'at-timeout');
      label.appendChild(input);
      form.appendChild(label);
      doc.body.appendChild(form);

      setFieldError(input as unknown as HTMLElement, '不能超过 <86400> 秒');
      expect(input.classList.contains('ce-field-invalid')).toBe(true);
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(input.getAttribute('aria-describedby')).toBe('at-timeout-ce-err');
      expect(input.nextElementSibling?.classList.contains('ce-field-err')).toBe(true);
      expect(input.nextElementSibling?.textContent).toBe('不能超过 <86400> 秒');
      expect(input.nextElementSibling?.innerHTML).toBe('');

      // Updating replaces text without creating duplicate siblings
      setFieldError(input as unknown as HTMLElement, '请填正整数');
      expect(label.children.filter((c) => c.classList.contains('ce-field-err')).length).toBe(1);
      expect(input.nextElementSibling?.textContent).toBe('请填正整数');

      // Clearing with empty string removes class, aria attributes, and error node
      setFieldError(input as unknown as HTMLElement, '');
      expect(input.classList.contains('ce-field-invalid')).toBe(false);
      expect(input.getAttribute('aria-invalid')).toBeNull();
      expect(input.getAttribute('aria-describedby')).toBeNull();
      expect(input.nextElementSibling).toBeNull();

      // clearFieldErrors clears multiple fields at once
      const input2 = createMockNode('input', 'at-retries');
      label.appendChild(input2);
      setFieldError(input as unknown as HTMLElement, 'err1');
      setFieldError(input2 as unknown as HTMLElement, 'err2');
      expect(form.querySelectorAll('.ce-field-err').length).toBe(2);
      clearFieldErrors(form as unknown as ParentNode);
      expect(form.querySelectorAll('.ce-field-err').length).toBe(0);
      expect(form.querySelectorAll('.ce-field-invalid').length).toBe(0);
    });
  });

  describe('atlas-controls inline validation', () => {
    it('validates bounds, non-integers, negatives, timeout/retries caps, and credential prefixes live', () => {
      installMockDocument();
      const dialog = createMockNode('dialog', 'ce-atlas');
      const wrap = createMockNode('div');
      dialog.appendChild(wrap);

      const makeField = (tag: 'input' | 'textarea', id: string, value: string, min = '1') => {
        const lbl = createMockNode('label');
        const el = createMockNode(tag, id);
        el.value = value;
        el.min = min;
        lbl.appendChild(el);
        wrap.appendChild(lbl);
        return el;
      };

      const timeout = makeField('input', 'at-timeout', '90000', '1');
      const retries = makeField('input', 'at-retries', '8', '0');
      const parallel = makeField('input', 'at-parallel', '1.5', '1');
      const usd = makeField('input', 'at-usd', '-2', '0');
      const output = makeField('input', 'at-output', '', '0');
      const limit = makeField('input', 'at-limit', '0', '1');
      const limitAll = makeField('input', 'at-limitAll', '', '0');
      const prefix = makeField('textarea', 'at-prefix-extract', '请使用 api_key=' + 'sk-' + 'secret9876543210');

      const detach = attachInlineValidation(dialog as unknown as HTMLDialogElement);

      // Timeout > 86400
      dialog.dispatch('input', timeout);
      expect(timeout.classList.contains('ce-field-invalid')).toBe(true);
      expect(timeout.nextElementSibling?.textContent).toContain('86400');

      // Fixing timeout clears inline error immediately
      timeout.value = '300';
      dialog.dispatch('input', timeout);
      expect(timeout.classList.contains('ce-field-invalid')).toBe(false);
      expect(timeout.nextElementSibling).toBeNull();

      // Retries > 5
      dialog.dispatch('input', retries);
      expect(retries.classList.contains('ce-field-invalid')).toBe(true);
      expect(retries.nextElementSibling?.textContent).toContain('5');
      retries.value = '2';
      dialog.dispatch('input', retries);
      expect(retries.classList.contains('ce-field-invalid')).toBe(false);

      // Non-integer for integer parameter
      dialog.dispatch('input', parallel);
      expect(parallel.classList.contains('ce-field-invalid')).toBe(true);
      expect(parallel.nextElementSibling?.textContent).toContain('整数');

      // Negative for usd rejected, decimal positive accepted
      dialog.dispatch('input', usd);
      expect(usd.classList.contains('ce-field-invalid')).toBe(true);
      expect(usd.nextElementSibling?.textContent).toContain('负数');
      usd.value = '1.25';
      dialog.dispatch('input', usd);
      expect(usd.classList.contains('ce-field-invalid')).toBe(false);

      // Empty output allowed
      expect(validateAtlasField(output as unknown as HTMLElement)).toBe('');

      // limit = 0 invalid, checking limitAll clears error on #at-limit
      dialog.dispatch('input', limit);
      expect(limit.classList.contains('ce-field-invalid')).toBe(true);
      limitAll.checked = true;
      dialog.dispatch('change', limitAll);
      expect(limit.classList.contains('ce-field-invalid')).toBe(false);

      // Credential in prefix rejected, removing clears error
      dialog.dispatch('input', prefix);
      expect(prefix.classList.contains('ce-field-invalid')).toBe(true);
      expect(prefix.nextElementSibling?.textContent).toContain('凭据');
      prefix.value = '请保留人物原始称呼。';
      dialog.dispatch('input', prefix);
      expect(prefix.classList.contains('ce-field-invalid')).toBe(false);

      // readCount keeps exact throwing & returning contract
      timeout.value = '99999';
      expect(() => readCount('timeout', timeout as unknown as HTMLInputElement)).toThrow(/等待秒数/);
      timeout.value = '600';
      expect(readCount('timeout', timeout as unknown as HTMLInputElement)).toBe(600);

      detach();
    });
  });

  describe('prompt-ui inline validators', () => {
    it('flags angle brackets, reserved tags, alias collisions, over-length notes, and macros', () => {
      expect(validatePromptAlias('<content>', '', '', '正文别名')).toContain('尖括号');
      expect(validatePromptAlias('story_scene', '', '', '正文别名')).toContain('保留标签');
      expect(validatePromptAlias('content', 'content', '', '状态栏别名')).toContain('不能相同');
      expect(validatePromptAlias('content', 'player_status', '', '正文别名')).toBe('');

      expect(validatePromptExclude('<silu>', '', 'content', 'player_status')).toContain('silu');
      expect(validatePromptExclude('think', '', 'content', 'player_status')).toContain('冲突');
      expect(validatePromptExclude('content', '', 'content', 'player_status')).toContain('冲突');
      expect(validatePromptExclude('silu, weizhi', '', 'content', 'player_status')).toBe('');

      expect(validatePromptNote('a'.repeat(2001), '补充规则')).toContain('2000');
      expect(validatePromptNote('保留 {{user}} 的习惯称呼', '补充规则')).toContain('宏');
      expect(validatePromptNote('包含 [CANON ENGINE] 标记', '正文写作规则')).toContain('保留标记');
      expect(validatePromptNote('保持角色一贯的冷淡口吻。', '补充规则')).toBe('');
    });
  });

  describe('atlas-dashboard partial banner and structured error card', () => {
    it('renders partial counts, retryFailed CTA, and folded error card without duplicating failedOnly/copyLog', () => {
      const doc = installMockDocument();
      const dialog = createMockNode('dialog', 'ce-atlas');
      const header = createMockNode('header');
      dialog.appendChild(header);

      const addEl = (tag: string, id?: string, doAttr?: string) => {
        const el = createMockNode(tag, id ?? '');
        if (doAttr) el.setAttribute('data-do', doAttr);
        dialog.appendChild(el);
        return el;
      };

      const view = addEl('section', 'at-dashboard');
      view.hidden = true;
      const partial = createMockNode('div', 'at-partial');
      const caption = createMockNode('p', 'at-caption');
      const meter = createMockNode('progress', 'at-meter');
      const stages = createMockNode('div', 'at-stages');
      const workers = createMockNode('div', 'at-workers-live');
      const total = createMockNode('p', 'at-total');
      const receipt = createMockNode('small', 'at-receipt');
      const actions = createMockNode('p', 'at-actions');
      const why = createMockNode('div', 'at-why');
      why.hidden = true;
      const track = createMockNode('div', 'at-track');
      const active = createMockNode('pre', 'at-active');
      const last = createMockNode('p', 'at-last');
      const log = createMockNode('pre', 'at-log');
      for (const n of [partial, caption, meter, stages, workers, total, receipt, actions, why, track, active, last, log]) {
        view.appendChild(n);
      }

      for (const op of ['copyLog', 'report', 'fold', 'pause', 'stop', 'close']) {
        addEl('button', undefined, op);
      }
      doc.body.appendChild(dialog);

      const task = dashboard(dialog as unknown as HTMLDialogElement, () => true);
      const ac = new AbortController();
      const cfg = {
        policy: { calls: 10, rpm: 0, usd: 0, retries: 1, split: true, timeout: 60 },
        counts: { extract: 2, review: 2, scout: 1 },
        output: 0,
        audit: 0,
        summary: '测试配置',
        merge: 1,
        reviewChars: 40000,
        channels: {} as never,
        fill: false,
      };

      task.start(cfg, ac.signal, [1, 1, 1], false, 0);
      expect(partial.innerHTML).toContain('is-running');
      expect(partial.innerHTML).toContain('总计 <b class="ce-partial-total">3</b> 段');

      task.record(1, 'extract', 1, 0, '第 1 组');
      task.record(1, 'review', 1, 0, '第 1 组');
      task.record(2, 'extract', 1, 0, '第 2 组');
      task.record(2, 'review', 1, 0, '第 2 组');
      task.record(3, 'extract', 1, 1, '第 3 组', 'HTTP 429 Too Many Requests: rate limit exceeded');

      task.finish('本轮完成，但有 1 段失败');

      expect(partial.innerHTML).toContain('is-warn');
      expect(partial.innerHTML).toContain('成功 <b class="ce-partial-ok">2</b> 段');
      expect(partial.innerHTML).toContain('失败 <b class="ce-partial-fail">1</b> 段');
      expect(partial.innerHTML).toContain('总计 <b class="ce-partial-total">3</b> 段');
      expect(partial.innerHTML).toContain('data-do="retryFailed"');
      expect(partial.innerHTML).not.toContain('data-do="failedOnly"');

      expect(why.hidden).toBe(false);
      expect(why.innerHTML).toContain('class="ce-err-card ce-err-compact"');
      expect(why.innerHTML).toContain('data-err-kind="rate_limit"');
      expect(why.innerHTML).toContain('<details class="ce-err-raw"><summary>查看原始报错详情</summary><pre>');
      expect(why.innerHTML).not.toContain('data-do="copyDiag"');
      expect(why.innerHTML).not.toContain('data-do="copyLog"');

      // Opening report and clicking retryFailed hides dashboard and delegates to atlas-ui
      expect(task.handle('report')).toBe(true);
      expect(view.hidden).toBe(false);
      expect(task.handle('retryFailed')).toBe(false);
      expect(view.hidden).toBe(true);
    });
  });
});
