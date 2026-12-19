import { describe, expect, it, vi } from 'vitest';
import { resolvePolicy } from '../../src/core';
import {
  extractRecallReplyText,
  modelName,
  parallel,
  picks,
  recallMessages,
  requestFor,
  type Lane,
  type Row,
  type Run,
} from '../../src/hosts/sillytavern/live-recall';
import {
  Recording,
  amount,
  describeCall,
  label,
  money,
  report,
} from '../../src/hosts/sillytavern/monitor-model';
import { MonitorCenter } from '../../src/hosts/sillytavern/monitor-ui';

const makeRow = (id: string, overrides: Partial<Row> = {}): Row => ({
  id,
  title: `事件-${id}`,
  detail: `详情-${id}`,
  seq: 10,
  age: 25,
  score: 8,
  cue: '标题匹配 测试',
  ...overrides,
});

const makeRun = (): Run => ({
  mode: 'live',
  phase: '',
  lanes: [],
  elapsed: 0,
  overlap: 0,
  note: '',
  revision: 1,
});

describe('M22 live-recall: shared recallMessages, resilient picks, 3-protocol unpack & honest monitor', () => {
  describe('recallMessages() and requestFor() bit-for-bit parity', () => {
    it('matches requestFor().messages bit-for-bit across public, private actor, canRead, and PromptPolicy combinations', () => {
      const publicRows = [
        makeRow('ev1', { epistemic: 'hearsay' }),
        makeRow('ev2'),
      ];
      const actorRows = [
        makeRow('sec1', { detail: '', sharedFrom: '影刃', isSecret: true }),
      ];
      const policy = resolvePolicy(true, [{ rules: { recall: { note: '优先核对时间顺序' } } }]);

      const cases: Array<{ lane: Lane; query: string; canRead: boolean; policy?: ReturnType<typeof resolvePolicy> }> = [
        { lane: { role: 'world', rows: publicRows }, query: '昨晚码头发生了什么？', canRead: false },
        { lane: { role: 'world', rows: publicRows }, query: '昨晚码头发生了什么？', canRead: true },
        { lane: { role: 'promise', rows: publicRows }, query: '约定什么时候兑现？', canRead: true, policy },
        { lane: { role: 'assets', rows: publicRows }, query: '钥匙交给谁了？', canRead: false, policy },
        { lane: { role: 'memory', rows: publicRows }, query: '早年的公开事件', canRead: true },
        { lane: { role: 'memory', actor: '林岚', rows: actorRows }, query: '不可泄露的提问', canRead: true, policy },
      ];

      for (const tc of cases) {
        const msgs = recallMessages(tc.lane, tc.query, tc.canRead, tc.policy);
        const req = requestFor(tc.lane, tc.query, 'sec-key-1', tc.canRead, tc.policy);
        expect(req.messages).toEqual(msgs);
        expect(JSON.stringify(req.messages)).toBe(JSON.stringify(msgs));
        // Preserve 100% backward compatibility on DeepSeek requestFor shape
        expect(req.chat_completion_source).toBe('deepseek');
        expect(req.model).toBe(modelName);
        expect(req.model).toBe('deepseek-flash');
        expect(req.secret_id).toBe('sec-key-1');
        expect(req.stream).toBe(false);
        expect(req.temperature).toBe(0);
        expect(req.max_tokens).toBe(128);
        expect(req.reasoning_effort).toBe('off');
      }

      // Actor lane still strips query and disallows parents even when canRead=true
      const actorMsgs = recallMessages({ role: 'memory', actor: '林岚', rows: actorRows }, '幕后秘密提问', true);
      expect(JSON.stringify(actorMsgs)).not.toMatch(/幕后秘密提问|parents/);
      expect(actorMsgs[0].content).toContain('sharedFrom');
    });
  });

  describe('picks(): thinking tags, markdown fences, balanced JSON & strict error strings', () => {
    const rows = [makeRow('a'), makeRow('b'), makeRow('c'), makeRow('d')];

    it('tolerates <think>, <thought>, and <thinking> blocks even when raw length > 2048 but stripped JSON <= 2048', () => {
      const longThink = '深度分析候选相关性，先排除无关项 {"ids":[99]} '.repeat(120); // > 2048 chars raw
      expect(longThink.length).toBeGreaterThan(2048);

      const res1 = picks(`<think>${longThink}</think>\n{"ids":[2,1],"parents":[2]}`, rows, true);
      expect(res1.selected.map((r) => r.id)).toEqual(['b', 'a']);
      expect(res1.requested.map((r) => r.id)).toEqual(['b']);

      const res2 = picks(`<thought>${longThink}</thought>{"ids":[3]}`, rows, false);
      expect(res2.selected.map((r) => r.id)).toEqual(['c']);
      expect(res2.requested).toEqual([]);

      const res3 = picks(`<thinking>${longThink}</thinking>\n{"ids":[1,1]}`, rows, false);
      expect(res3.selected.map((r) => r.id)).toEqual(['a']);
    });

    it('tolerates leading/trailing prose with markdown code fences and balanced-brace JSON extraction', () => {
      const fencedWithProse = [
        '根据当前对话，最相关的是第 2 条与第 1 条记录：',
        '```json',
        '{ "ids": [2, 1], "parents": [1] }',
        '```',
        '以上结果供参考。',
      ].join('\n');
      const r1 = picks(fencedWithProse, rows, true);
      expect(r1.selected.map((r) => r.id)).toEqual(['b', 'a']);
      expect(r1.requested.map((r) => r.id)).toEqual(['a']);

      const plainFence = '结果如下：\n```\n{"ids":[4]}\n```\n完毕。';
      expect(picks(plainFence, rows, false).selected.map((r) => r.id)).toEqual(['d']);

      // Surrounding prose with non-JSON braces + JSON string containing braces
      const proseBalanced = '说明 {非JSON提示}，最终筛选结果：{"ids":[3,2],"note":"含{花括号}与\\"引号\\""}，无需补查。';
      const r2 = picks(proseBalanced, rows, true);
      expect(r2.selected.map((r) => r.id)).toEqual(['c', 'b']);
      expect(r2.requested).toEqual([]);
    });

    it('enforces defensive raw cap (> 32768) before thinking strip and post-strip cap (> 2048)', () => {
      const hugeRaw = `<think>${'x'.repeat(33000)}</think>{"ids":[1]}`;
      expect(() => picks(hugeRaw, rows, false)).toThrow('返回格式错误');

      const longVisible = `${'说明文字'.repeat(600)}{"ids":[1]}`;
      expect(longVisible.length).toBeGreaterThan(2048);
      expect(() => picks(longVisible, rows, false)).toThrow('返回格式错误');
    });

    it('strictly preserves exact error strings for empty, malformed, invalid IDs, and out-of-range parents', () => {
      // Empty / missing reply -> 缺少回复
      for (const empty of [null, undefined, 123, '', '   ', '<think>只有思考没有答案</think>']) {
        expect(() => picks(empty, rows, true)).toThrow('缺少回复');
      }

      // Malformed JSON / non-object JSON -> 返回格式错误
      for (const badJson of ['不好意思，我无法回答', '{broken', '[1, 2]', '```json\nnot-json\n```']) {
        expect(() => picks(badJson, rows, true)).toThrow('返回格式错误');
      }

      // Invalid IDs -> 证据编号不合法
      for (const badIds of [
        '{}',
        '{"ids":"1"}',
        '{"ids":[0]}',
        '{"ids":[5]}',
        '{"ids":[1.5]}',
        '{"ids":["1"]}',
        '{"ids":[1,2,3,4]}',
      ]) {
        expect(() => picks(badIds, rows, true)).toThrow('证据编号不合法');
      }

      // Out-of-range or disallowed parents -> 补查编号越界
      expect(() => picks('{"ids":[1],"parents":[1]}', rows, false)).toThrow('补查编号越界');
      for (const badParents of [
        '{"ids":[1],"parents":[2]}',
        '{"ids":[],"parents":[1]}',
        '{"ids":[1,2,3],"parents":[1,2,3]}',
        '{"ids":[1],"parents":["1"]}',
        '{"ids":[1],"parents":null}',
      ]) {
        expect(() => picks(badParents, rows, true)).toThrow('补查编号越界');
      }
    });
  });

  describe('extractRecallReplyText(): 3-protocol visible text, thinking skip & tool-call recovery', () => {
    it('strips inline thinking from raw strings and returns null for thinking-only strings', () => {
      expect(extractRecallReplyText('<think>内部推理</think>{"ids":[1]}')).toBe('{"ids":[1]}');
      expect(extractRecallReplyText('<thought>仅思考</thought>')).toBeNull();
      expect(extractRecallReplyText('   ')).toBeNull();
    });

    it('recovers JSON from OpenAI tool_calls (both empty content and non-JSON preamble content)', () => {
      const openaiToolOnly = {
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_1',
                  type: 'function',
                  function: { name: 'recall_select', arguments: '{"ids":[1,2],"parents":[1]}' },
                },
              ],
            },
          },
        ],
      };
      expect(JSON.parse(extractRecallReplyText(openaiToolOnly)!)).toEqual({ ids: [1, 2], parents: [1] });

      const openaiPreamblePlusTool = {
        choices: [
          {
            message: {
              content: '正在通过工具提交检索编号…',
              tool_calls: [
                {
                  id: 'call_2',
                  type: 'function',
                  function: { name: 'recall_select', arguments: '{"ids":[2]}' },
                },
              ],
            },
          },
        ],
      };
      expect(JSON.parse(extractRecallReplyText(openaiPreamblePlusTool)!)).toEqual({ ids: [2] });
    });

    it('ignores Gemini thought:true parts and recovers JSON from visible text or functionCall', () => {
      const geminiText = {
        candidates: [
          {
            content: {
              parts: [
                { text: '内部思考误导 {"ids":[99]}', thought: true },
                { text: '```json\n{"ids":[2]}\n```' },
              ],
            },
          },
        ],
      };
      const extractedText = extractRecallReplyText(geminiText);
      expect(extractedText).not.toContain('99');
      expect(picks(extractedText, [makeRow('a'), makeRow('b')], false).selected.map((r) => r.id)).toEqual(['b']);

      const geminiTool = {
        candidates: [
          {
            content: {
              parts: [
                { text: '思考中 {"ids":[99]}', thought: true },
                { functionCall: { name: 'select_recall', args: { ids: [1, 2], parents: [2] } } },
              ],
            },
          },
        ],
      };
      expect(JSON.parse(extractRecallReplyText(geminiTool)!)).toEqual({ ids: [1, 2], parents: [2] });
    });

    it('ignores Claude thinking blocks and recovers JSON from text or tool_use', () => {
      const claudeText = {
        type: 'message',
        content: [
          { type: 'thinking', thinking: '不要选这个 {"ids":[99]}' },
          { type: 'text', text: '{"ids":[1]}' },
        ],
      };
      expect(extractRecallReplyText(claudeText)).toBe('{"ids":[1]}');

      const claudeTool = {
        type: 'message',
        content: [
          { type: 'thinking', thinking: '思考 {"ids":[99]}' },
          { type: 'text', text: '使用工具返回筛选结果。' },
          { type: 'tool_use', id: 'tu_1', name: 'recall', input: { ids: [2], parents: [2] } },
        ],
      };
      expect(JSON.parse(extractRecallReplyText(claudeTool)!)).toEqual({ ids: [2], parents: [2] });
    });

    it('preserves plain-text refusals so picks reports format error instead of missing reply', () => {
      const refusal = { choices: [{ message: { content: '抱歉，我无法处理该请求。' } }] };
      const text = extractRecallReplyText(refusal);
      expect(text).toBe('抱歉，我无法处理该请求。');
      expect(() => picks(text, [makeRow('a')], false)).toThrow('返回格式错误');
    });
  });

  describe('parallel(): multi-protocol usage extraction & honest unpriced cost', () => {
    it('extracts Gemini usageMetadata and leaves usd undefined when provider returns no cost', async () => {
      const run = makeRun();
      const lane: Lane = { role: 'world', rows: [makeRow('g1'), makeRow('g2')] };

      const note = await parallel(
        run,
        [lane],
        '查一下码头事件',
        '',
        new AbortController().signal,
        async () => ({
          model: '协作配置 · Gemini 2.5 Flash',
          modelVersion: 'gemini-2.5-flash',
          candidates: [
            {
              content: {
                parts: [
                  { text: '先检查候选 {"ids":[99]}', thought: true },
                  { functionCall: { name: 'submit', args: { ids: [2] } } },
                ],
              },
              finishReason: 'STOP',
            },
          ],
          usageMetadata: {
            promptTokenCount: 320,
            candidatesTokenCount: 45,
            thoughtsTokenCount: 110,
            cachedContentTokenCount: 128,
          },
        }),
      );

      expect(note).toContain('事件-g2');
      expect(run.lanes).toHaveLength(1);
      expect(run.lanes[0].error).toBeUndefined();
      expect(run.lanes[0].model).toBe('协作配置 · Gemini 2.5 Flash');
      expect(run.lanes[0].input).toBe(320);
      expect(run.lanes[0].output).toBe(155);
      expect(run.lanes[0].cached).toBe(128);
      expect(run.lanes[0].usd).toBeUndefined();
      expect(run.lanes[0].estimated).toBeUndefined();
    });

    it('extracts Claude usage (input_tokens/output_tokens/cache_read_input_tokens) and keeps usd honest', async () => {
      const run = makeRun();
      const lane: Lane = { role: 'world', rows: [makeRow('c1'), makeRow('c2')] };

      const note = await parallel(
        run,
        [lane],
        '查一下契约记录',
        '',
        new AbortController().signal,
        async () => ({
          id: 'msg_claude_1',
          type: 'message',
          role: 'assistant',
          model: 'claude-3-7-sonnet-20250219',
          content: [
            { type: 'thinking', thinking: '分析中…' },
            { type: 'tool_use', id: 'tu_9', name: 'recall', input: { ids: [1] } },
          ],
          usage: {
            input_tokens: 410,
            output_tokens: 38,
            cache_read_input_tokens: 200,
          },
          usd: undefined,
          estimated: true, // must NOT survive when usd is undefined
        }),
      );

      expect(note).toContain('事件-c1');
      expect(run.lanes[0].error).toBeUndefined();
      expect(run.lanes[0].model).toBe('claude-3-7-sonnet-20250219');
      expect(run.lanes[0].input).toBe(410);
      expect(run.lanes[0].output).toBe(38);
      expect(run.lanes[0].cached).toBe(200);
      expect(run.lanes[0].usd).toBeUndefined();
      expect(run.lanes[0].estimated).toBeUndefined();
    });

    it('preserves DeepSeek priced/estimated responses 100% intact alongside unpriced OpenAI profile calls', async () => {
      const run = makeRun();
      const lanes: Lane[] = [
        { role: 'world', rows: [makeRow('d1')] },
        { role: 'memory', actor: '苏晴', rows: [makeRow('m1', { detail: '' })] },
      ];
      let callIdx = 0;

      await parallel(
        run,
        lanes,
        '回忆细节',
        'sec-ds',
        new AbortController().signal,
        async () => {
          const idx = callIdx++;
          if (idx === 0) {
            return {
              model: 'deepseek-chat',
              choices: [{ message: { content: '{"ids":[1]}' } }],
              usage: { prompt_tokens: 210, completion_tokens: 16, prompt_cache_hit_tokens: 96 },
              usd: 0.000042,
              estimated: true,
            };
          }
          return {
            model: 'OpenRouter · openai/gpt-4o-mini',
            choices: [
              {
                message: {
                  content: null,
                  tool_calls: [{ function: { name: 'pick', arguments: '{"ids":[1]}' } }],
                },
              },
            ],
            usage: { prompt_tokens: 180, completion_tokens: 14, prompt_tokens_details: { cached_tokens: 64 } },
          };
        },
      );

      expect(run.lanes[0]).toMatchObject({
        model: 'deepseek-chat',
        input: 210,
        output: 16,
        cached: 96,
        usd: 0.000042,
        estimated: true,
      });
      expect(run.lanes[1]).toMatchObject({
        model: 'OpenRouter · openai/gpt-4o-mini',
        input: 180,
        output: 14,
        cached: 64,
      });
      expect(run.lanes[1].usd).toBeUndefined();
      expect(run.lanes[1].estimated).toBeUndefined();
    });
  });

  describe('monitor-model.ts: credential label, non-DeepSeek profile labels & honest unpriced display', () => {
    it('uses updated connection-neutral credential label and formats non-DeepSeek unpriced calls honestly', () => {
      expect(label('credential')).toBe('核对协作连接');
      expect(money(undefined)).toBe('费用未返回');
      expect(money(Number.NaN)).toBe('费用未返回');
      expect(amount(undefined)).toBe('未返回');

      const desc = describeCall({
        key: 'lane_world',
        at: 12,
        ms: 380,
        model: '协作配置 · Gemini 2.5 Flash (gemini-2.5-flash)',
        input: 320,
        output: 45,
        cached: 128,
        usd: undefined,
        estimated: true, // guard: must never print "估算 费用未返回"
      });
      expect(desc).toContain('协作配置 · Gemini 2.5 Flash (gemini-2.5-flash)');
      expect(desc).toContain('输入 320');
      expect(desc).toContain('输出 45');
      expect(desc).toContain('缓存 128');
      expect(desc).toContain('费用未返回');
      expect(desc).not.toContain('估算 费用未返回');
      expect(desc).not.toContain('$0');

      const rec = new Recording(
        { id: 'm22-mon-1', op: 'probe', started: Date.now(), revision: 2, messages: 4, pack: '1.1' },
        () => {},
      );
      const doneCred = rec.begin('credential');
      doneCred('ok', '已选择连接配置 Gemini 2.5 Flash');
      const doneCall = rec.request('lane_world', '协作配置 · Gemini 2.5 Flash');
      doneCall({ model: '协作配置 · Gemini 2.5 Flash (gemini-2.5-flash)', input: 320, output: 45, cached: 128, usd: undefined });
      rec.finish({ outcome: 'committed', revision: 2, notes: [] });

      const text = report(rec.entry);
      expect(text).toContain('核对协作连接 [credential]');
      expect(text).toContain('协作配置 · Gemini 2.5 Flash (gemini-2.5-flash)');
      expect(text).toContain('费用未返回');
      expect(text).not.toContain('核对协作密钥');
    });

    it('renders honest unpriced and mixed-price summaries in monitor-ui calls tab', () => {
      const listeners = new Map<string, Array<(evt: unknown) => void>>();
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
        setAttribute: () => {},
        addEventListener: (type: string, fn: (evt: unknown) => void) => {
          listeners.set(type, [...(listeners.get(type) ?? []), fn]);
        },
        querySelector: (sel: string) => {
          if (sel === 'select') return { value: 'focus', title: '', onchange: null };
          if (sel === '.body') return bodyEl;
          if (sel === '.tool') return { hidden: false, querySelector: () => ({ textContent: '', setAttribute: () => {} }) };
          if (sel === '.kinds') return { hidden: false, querySelectorAll: () => [] };
          if (sel === '.bar') return { dataset: {}, innerHTML: '' };
          if (sel === '.feedback') return { textContent: '' };
          if (sel === '[data-do="preview"]') return { textContent: '' };
          return null;
        },
        querySelectorAll: () => [],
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

      const center = new MonitorCenter('m22-unpriced-ui', () => 'ready');
      try {
        // All unpriced non-DeepSeek profile calls -> "费用未返回"
        const r1 = center.begin({ id: 'm22-u1', op: 'probe', started: Date.now(), revision: 1, messages: 2, pack: '1.1' });
        r1.request('lane_world', 'Gemini 2.5 Flash')({ input: 300, output: 40 });
        r1.request('lane_memory', 'Claude 3.7 Sonnet')({ input: 200, output: 30 });
        r1.finish({ outcome: 'committed', revision: 1, notes: [] });

        center.show();
        dialog.dispatchClick({ tab: '1' });
        expect(bodyEl.innerHTML).toContain('Gemini 2.5 Flash');
        expect(bodyEl.innerHTML).toContain('Claude 3.7 Sonnet');
        expect(bodyEl.innerHTML).toContain('费用未返回');
        expect(bodyEl.innerHTML).not.toContain('已知费用');

        // Mixed priced + unpriced -> "已知费用 $... · 1 次未报价"
        const r2 = center.begin({ id: 'm22-u2', op: 'probe', started: Date.now() + 10, revision: 1, messages: 2, pack: '1.1' });
        r2.request('lane_world', 'deepseek-flash')({ input: 100, output: 10, usd: 0.00005, estimated: true });
        r2.request('lane_memory', 'Claude 3.7 Sonnet')({ input: 200, output: 20 });
        r2.finish({ outcome: 'committed', revision: 1, notes: [] });
        dialog.dispatchClick({ tab: '1' });
        expect(bodyEl.innerHTML).toContain('已知费用 $0.000050（含估算） · 1 次未报价');
      } finally {
        center.disconnect();
        vi.unstubAllGlobals();
      }
    });
  });
});
