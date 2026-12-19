import { beforeEach, describe, expect, it } from 'vitest';
import {
  gen,
  promptReadyFirst,
  promptReadyLast,
  StModel,
} from '../../src/hosts/sillytavern/st';
import type { ChatMsg } from '../../src/core';
import type { TaskPrePromptSettings } from '../../src/hosts/sillytavern/task-preset';

const GENERATE_URL = '/api/backends/chat-completions/generate';

type FetchHandler = (url: string, init?: RequestInit) => Promise<Response> | Response;

let fetchHandler: FetchHandler = () => new Response('{}', { status: 200 });
const fetchCalls: { url: string; body: string }[] = [];

// Install a delegating window.fetch BEFORE StModel constructs and taps window.fetch once.
(globalThis as any).window = {
  fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    fetchCalls.push({ url, body: typeof init?.body === 'string' ? init.body : '' });
    return await fetchHandler(url, init);
  },
};

interface MockContextState {
  sendRequest: (
    profileId: string,
    msgs: ChatMsg[],
    budget: number,
    opts: any,
    extra: any,
  ) => Promise<any>;
  generateRaw: (args: { prompt: ChatMsg[]; responseLength: number; trimNames: boolean }) => Promise<string>;
  generateQuietPrompt: (args: any) => Promise<string>;
  setExtensionPrompt: (key: string, value: string, pos: number, depth: number, scan: boolean, role: number) => void;
  chatCompletionSettings: Record<string, unknown>;
}

let stState: MockContextState;
const extensionPrompts: Record<string, string> = {};

function resetMockContext() {
  for (const k of Object.keys(extensionPrompts)) delete extensionPrompts[k];
  stState = {
    sendRequest: async () => ({ content: '{"ok":true}' }),
    generateRaw: async () => '{"ok":true}',
    generateQuietPrompt: async () => 'The harbor was quiet.',
    setExtensionPrompt: (key, value) => {
      extensionPrompts[key] = value;
    },
    chatCompletionSettings: { temp_openai: 1.0, openai_model: 'story-model' },
  };
}

(globalThis as any).SillyTavern = {
  getContext: () => ({
    extension_prompt_types: { IN_PROMPT: 0, IN_CHAT: 1, BEFORE_PROMPT: 2, NONE: -1 },
    extension_prompt_roles: { SYSTEM: 0, USER: 1, ASSISTANT: 2 },
    chatCompletionSettings: stState.chatCompletionSettings,
    setExtensionPrompt: (...args: Parameters<MockContextState['setExtensionPrompt']>) =>
      stState.setExtensionPrompt(...args),
    generateRaw: (args: { prompt: ChatMsg[]; responseLength: number; trimNames: boolean }) =>
      stState.generateRaw(args),
    generateQuietPrompt: (args: any) => stState.generateQuietPrompt(args),
    ConnectionManagerRequestService: {
      getProfile: (id: string) => ({ id, name: `profile-${id}`, model: `model-${id}` }),
      sendRequest: (
        profileId: string,
        msgs: ChatMsg[],
        budget: number,
        opts: any,
        extra: any,
      ) => stState.sendRequest(profileId, msgs, budget, opts, extra),
    },
  }),
};

const model = new StModel();

function makeTaskMsgs(task: string, userJson: string): ChatMsg[] {
  return [
    { role: 'system', content: `[CANON_ENGINE_TASK:${task}]\nYou output exactly ONE JSON object.` },
    { role: 'user', content: `INPUT (JSON data):\n${userJson}` },
  ];
}

function makeModel(profileId = 'analysis-p1'): StModel {
  const m = new StModel();
  m.taskProfileId = () => profileId;
  m.taskBackupProfileId = () => '';
  m.taskExtraBody = () => '';
  m.taskBackupExtraBody = () => '';
  m.mindProfileId = () => '';
  m.copilotProfileId = () => '';
  m.taskTemperature = () => 0.2;
  m.horaePresent = false;
  return m;
}

describe('M22 StModel task pre-prompt wiring & isolation', () => {
  beforeEach(() => {
    resetMockContext();
    fetchCalls.length = 0;
    fetchHandler = () => new Response('{}', { status: 200 });
    gen.observeCall = undefined;
    gen.observeRetry = undefined;
    gen.raw = null;
    gen.draft = null;
    gen.lastDraftReasoning = '';
    gen.lastDraftInfo = null;
    model.takeUsage();
  });

  it('keeps messages bit-for-bit identical when taskPrePrompt is OFF or unset', async () => {
    const m = makeModel('p1');
    const seen: ChatMsg[][] = [];
    let rawSnap: ChatMsg[] | null = null;
    stState.sendRequest = async (_id, msgs) => {
      seen.push(msgs.map((x) => ({ ...x })));
      rawSnap = gen.raw ? gen.raw.messages.map((x) => ({ ...x })) : null;
      return { content: '{"decision":"accept"}' };
    };

    const input = makeTaskMsgs('evaluate', '{"candidate":"hello"}');
    const beforeCopy = input.map((x) => ({ ...x }));

    // Unset
    expect(await m.runTask('evaluate', input, { maxTokens: 1000 })).toBe('{"decision":"accept"}');
    expect(seen[0]).toEqual(beforeCopy);
    expect(rawSnap).toEqual(beforeCopy);

    // Explicitly disabled
    m.taskPrePrompt = () => ({
      enabled: false,
      text: 'Should not appear at all.',
      scope: 'all',
      groups: ['review'],
    });
    expect(await m.runTask('evaluate', input, { maxTokens: 1000 })).toBe('{"decision":"accept"}');
    expect(seen[1]).toEqual(beforeCopy);
    expect(rawSnap).toEqual(beforeCopy);
    // Input array untouched
    expect(input).toEqual(beforeCopy);
  });

  it('injects custom taskPrePrompt after [CANON_ENGINE_TASK:<task>] in single system message and survives promptReadyLast on generateRaw', async () => {
    const m = makeModel(''); // generateRaw path
    const prePrompt: TaskPrePromptSettings = {
      enabled: true,
      text: 'Prefer literal canon interpretation in Chinese.',
      scope: 'all',
      groups: ['review', 'extract_user', 'mind', 'living_world', 'copilot', 'other'],
    };
    m.taskPrePrompt = () => prePrompt;

    let capturedAfterHook: ChatMsg[] = [];
    stState.generateRaw = async ({ prompt }) => {
      // Simulate ST firing CHAT_COMPLETION_PROMPT_READY with extra extension lore/memory injected
      const eventData: { dryRun: boolean; chat: ChatMsg[] } = {
        dryRun: false,
        chat: [
          { role: 'system', content: 'EXTERNAL LORE INJECTION' },
          ...prompt.map((x) => ({ role: x.role, content: x.content })),
          { role: 'system', content: 'EXTERNAL PERSONA MEMORY' },
        ],
      };
      promptReadyFirst(eventData);
      promptReadyLast(eventData);
      capturedAfterHook = eventData.chat;
      return '{"decision":"accept"}';
    };

    const input = makeTaskMsgs('evaluate', '{"candidate":"The bell rang."}');
    const out = await m.runTask('evaluate', input, { maxTokens: 1000 });
    expect(out).toBe('{"decision":"accept"}');

    // Single system message + user message (external lore/persona stripped, custom pre-prompt preserved!)
    expect(capturedAfterHook).toHaveLength(2);
    expect(capturedAfterHook[0].role).toBe('system');
    expect(capturedAfterHook[0].content.startsWith('[CANON_ENGINE_TASK:evaluate]\n[USER TASK PRE-PROMPT')).toBe(true);
    expect(capturedAfterHook[0].content).toContain('Prefer literal canon interpretation in Chinese.');
    expect(capturedAfterHook[0].content).toContain('[END USER TASK PRE-PROMPT]');
    expect(capturedAfterHook[0].content).toContain('You output exactly ONE JSON object.');
    expect(capturedAfterHook[1]).toEqual(input[1]);
    // Must never leave external injections behind
    expect(capturedAfterHook.some((x) => x.content.includes('EXTERNAL'))).toBe(false);
    // Original caller messages were not mutated
    expect(input[0].content).not.toContain('[USER TASK PRE-PROMPT');
  });

  it('respects scope="selected" group filtering (keeps evaluate, excludes mind)', async () => {
    const m = makeModel('p1');
    m.taskPrePrompt = () => ({
      enabled: true,
      text: 'Review-only framing guideline.',
      scope: 'selected',
      groups: ['review'],
    });

    const sentByTask: Record<string, ChatMsg[]> = {};
    stState.sendRequest = async (_id, msgs) => {
      const tag = /\[CANON_ENGINE_TASK:([A-Za-z_]+)\]/.exec(msgs[0].content)?.[1] || 'unknown';
      sentByTask[tag] = msgs.map((x) => ({ ...x }));
      return { content: '{"ok":true}' };
    };

    await m.runTask('evaluate', makeTaskMsgs('evaluate', '{"a":1}'), { maxTokens: 1000 });
    await m.runTask('mind', makeTaskMsgs('mind', '{"b":2}'), { maxTokens: 1000 });

    expect(sentByTask.evaluate[0].content).toContain('Review-only framing guideline.');
    expect(sentByTask.mind[0].content).not.toContain('Review-only framing guideline.');
    expect(sentByTask.mind[0].content).toBe('[CANON_ENGINE_TASK:mind]\nYou output exactly ONE JSON object.');
  });

  it('never double-injects taskPrePrompt across empty-reply retries or repeated runTask calls', async () => {
    const m = makeModel('p1');
    m.taskPrePrompt = () => ({
      enabled: true,
      text: 'Keep strict evidence quotes.',
      scope: 'all',
      groups: ['review'],
    });

    const seenSystems: string[] = [];
    let attempt = 0;
    stState.sendRequest = async (_id, msgs) => {
      seenSystems.push(msgs[0].content);
      attempt++;
      if (attempt === 1) return { content: '' }; // triggers budget-doubling retry inside runTask
      return { content: '{"ok":true}' };
    };

    const msgs = makeTaskMsgs('evaluate', '{"candidate":"storm"}');
    expect(await m.runTask('evaluate', msgs, { maxTokens: 1000 })).toBe('{"ok":true}');
    // Call again with the same msgs array (simulating core runStructured schema-repair retry)
    expect(await m.runTask('evaluate', msgs, { maxTokens: 1000 })).toBe('{"ok":true}');

    expect(seenSystems).toHaveLength(3);
    for (const sys of seenSystems) {
      const markerMatches = sys.match(/\[USER TASK PRE-PROMPT/g) || [];
      expect(markerMatches).toHaveLength(1);
    }
  });

  it('never applies taskPrePrompt to generateDraft', async () => {
    const m = makeModel('p1');
    m.taskPrePrompt = () => ({
      enabled: true,
      text: 'BACKGROUND ONLY PRE-PROMPT',
      scope: 'all',
      groups: ['review', 'extract_user', 'mind', 'living_world', 'copilot', 'other'],
    });

    let capturedDraftPrompt: any[] | null = null;
    stState.generateQuietPrompt = async () => {
      const eventData = {
        dryRun: false,
        chat: [
          { role: 'system', content: extensionPrompts.canon_engine_context },
          { role: 'user', content: 'I open the door.' },
        ],
      };
      promptReadyFirst(eventData);
      promptReadyLast(eventData);
      capturedDraftPrompt = eventData.chat;
      return 'The hinges creaked softly.';
    };

    const out = await m.generateDraft({
      engineContext: '[CANON ENGINE CONTEXT]\nFacts only.',
      instruction: '',
      excludeLastAssistant: false,
    });
    expect(out).toBe('The hinges creaked softly.');
    expect(JSON.stringify(capturedDraftPrompt)).not.toContain('BACKGROUND ONLY PRE-PROMPT');
    expect(JSON.stringify(capturedDraftPrompt)).not.toContain('[USER TASK PRE-PROMPT');
  });
});

describe('M22 StModel.complete dual-path tool-call JSON fallback', () => {
  beforeEach(() => {
    resetMockContext();
    fetchCalls.length = 0;
    fetchHandler = () => new Response('{}', { status: 200 });
    gen.observeCall = undefined;
    gen.observeRetry = undefined;
    gen.raw = null;
    gen.draft = null;
    model.takeUsage();
  });

  it('Path A: recovers JSON when sendRequest returns empty content and fetch captured Gemini functionCall', async () => {
    const m = makeModel('gemini-profile');
    const geminiResp = {
      modelVersion: 'gemini-2.5-flash',
      candidates: [
        {
          finishReason: 'STOP',
          content: {
            role: 'model',
            parts: [
              { thought: true, text: 'checking constraints' },
              {
                functionCall: {
                  name: 'submit_analysis',
                  args: {
                    reasoning: 'internal scratchpad',
                    decision: 'accept',
                    violations: [],
                  },
                },
              },
            ],
          },
        },
      ],
      usageMetadata: {
        promptTokenCount: 400,
        candidatesTokenCount: 50,
        thoughtsTokenCount: 20,
        cachedContentTokenCount: 150,
      },
    };

    fetchHandler = () =>
      new Response(JSON.stringify(geminiResp), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    stState.sendRequest = async (_id, msgs) => {
      await (globalThis as any).window.fetch(GENERATE_URL, {
        method: 'POST',
        body: JSON.stringify({ stream: false, chat_completion_source: 'makersuite', messages: msgs }),
      });
      return { content: '' };
    };

    const out = await m.runTask('evaluate', makeTaskMsgs('evaluate', '{"candidate":"A calm harbor."}'), { maxTokens: 1000 });
    const parsed = JSON.parse(out);
    expect(parsed).toEqual({ decision: 'accept', violations: [] });
    // Evaluate strips thinking field "reasoning"
    expect('reasoning' in parsed).toBe(false);

    // Wait a microtask for tapUsage usage tallying to settle
    await new Promise((r) => setTimeout(r, 0));
    const u = m.takeUsage();
    expect(u.input).toBe(400);
    expect(u.output).toBe(70); // candidatesTokenCount + thoughtsTokenCount
    expect(u.byTask?.evaluate?.cached).toBe(150);
  });

  it('Path A (thinking-only): recovers JSON when sendRequest returns only <think>...</think> and leaves visible text / refusals untouched', async () => {
    const m = makeModel('p1');
    const openaiToolResp = {
      id: 'chatcmpl-1',
      model: 'gpt-4o',
      choices: [
        {
          index: 0,
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            content: '<think>only thinking in content</think>',
            tool_calls: [
              {
                id: 'call_1',
                type: 'function',
                function: {
                  name: 'emit_json',
                  arguments: JSON.stringify({ result: '{"decision":"accept","score":1}' }),
                },
              },
            ],
          },
        },
      ],
    };

    fetchHandler = () =>
      new Response(JSON.stringify(openaiToolResp), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    // 1. Thinking-only content -> recovers from tool call
    stState.sendRequest = async (_id, msgs) => {
      await (globalThis as any).window.fetch(GENERATE_URL, {
        method: 'POST',
        body: JSON.stringify({ stream: false, chat_completion_source: 'openai', messages: msgs }),
      });
      return { content: '<think>only thinking in content</think>' };
    };
    const recovered = await m.runTask('evaluate', makeTaskMsgs('evaluate', '{"candidate":"night"}'), { maxTokens: 1000 });
    expect(JSON.parse(recovered)).toEqual({ decision: 'accept', score: 1 });

    // 2. Normal refusal (non-empty visible text) -> returned UNTOUCHED (never replaced by tool call)
    stState.sendRequest = async (_id, msgs) => {
      await (globalThis as any).window.fetch(GENERATE_URL, {
        method: 'POST',
        body: JSON.stringify({ stream: false, chat_completion_source: 'openai', messages: msgs }),
      });
      return { content: '抱歉，我无法处理这个请求。' };
    };
    const refusal = await m.runTask('evaluate', makeTaskMsgs('evaluate', '{"candidate":"night"}'), { maxTokens: 1000 });
    expect(refusal).toBe('抱歉，我无法处理这个请求。');
  });

  it('Path B: recovers JSON when sendRequest or generateRaw throws "No message generated" and fetch captured Claude tool_use', async () => {
    const claudeResp = {
      id: 'msg_01',
      type: 'message',
      role: 'assistant',
      model: 'claude-sonnet-4-5',
      stop_reason: 'tool_use',
      content: [
        { type: 'thinking', thinking: 'analyzing scene' },
        {
          type: 'tool_use',
          id: 'toolu_01',
          name: 'structured_reply',
          input: {
            think: 'hidden',
            payload: { decision: 'repair', violations: [{ code: 'timeline' }] },
          },
        },
      ],
      usage: {
        input_tokens: 512,
        output_tokens: 88,
        cache_read_input_tokens: 256,
      },
    };

    fetchHandler = () =>
      new Response(JSON.stringify(claudeResp), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    // Profile sendRequest path throwing No message generated
    const mProfile = makeModel('claude-profile');
    stState.sendRequest = async (_id, msgs) => {
      await (globalThis as any).window.fetch(GENERATE_URL, {
        method: 'POST',
        body: JSON.stringify({ stream: false, chat_completion_source: 'claude', messages: msgs }),
      });
      throw new Error('No message generated');
    };
    const out1 = await mProfile.runTask('evaluate', makeTaskMsgs('evaluate', '{"candidate":"dawn"}'), { maxTokens: 1000 });
    expect(JSON.parse(out1)).toEqual({ decision: 'repair', violations: [{ code: 'timeline' }] });

    await new Promise((r) => setTimeout(r, 0));
    const u = mProfile.takeUsage();
    expect(u.input).toBe(512);
    expect(u.output).toBe(88);
    expect(u.byTask?.evaluate?.cached).toBe(256);

    // generateRaw path throwing Empty response
    const mRaw = makeModel('');
    stState.generateRaw = async ({ prompt }) => {
      await (globalThis as any).window.fetch(GENERATE_URL, {
        method: 'POST',
        body: JSON.stringify({ stream: false, chat_completion_source: 'claude', messages: prompt }),
      });
      throw new Error('Empty response from backend');
    };
    const out2 = await mRaw.runTask('evaluate', makeTaskMsgs('evaluate', '{"candidate":"dusk"}'), { maxTokens: 1000 });
    expect(JSON.parse(out2)).toEqual({ decision: 'repair', violations: [{ code: 'timeline' }] });
  });

  it('never masks HTTP 429 or network errors even if a tool-like body or empty message appears', async () => {
    const m = makeModel('p1');

    // HTTP 429 error response
    fetchHandler = () =>
      new Response(JSON.stringify({ error: { message: 'rate limited' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      });
    stState.sendRequest = async (_id, msgs) => {
      await (globalThis as any).window.fetch(GENERATE_URL, {
        method: 'POST',
        body: JSON.stringify({ stream: false, chat_completion_source: 'openai', messages: msgs }),
      });
      throw new Error('HTTP 429 Too Many Requests: empty response');
    };
    await expect(
      m.runTask('evaluate', makeTaskMsgs('evaluate', '{"candidate":"x"}'), { maxTokens: 1000 }),
    ).rejects.toThrow(/429/);

    // Network error
    fetchHandler = () => Promise.reject(new TypeError('Failed to fetch'));
    stState.sendRequest = async (_id, msgs) => {
      try {
        await (globalThis as any).window.fetch(GENERATE_URL, {
          method: 'POST',
          body: JSON.stringify({ stream: false, chat_completion_source: 'openai', messages: msgs }),
        });
      } catch (e) {
        throw e;
      }
      return { content: '' };
    };
    await expect(
      m.runTask('evaluate', makeTaskMsgs('evaluate', '{"candidate":"x"}'), { maxTokens: 1000 }),
    ).rejects.toThrow(/Failed to fetch/);
  });

  it('preserves required "reasoning" key for combat task while stripping "reasoning" for evaluate task', async () => {
    const m = makeModel('p1');
    const makeToolResponse = (argsObj: Record<string, unknown>) =>
      new Response(
        JSON.stringify({
          choices: [
            {
              index: 0,
              finish_reason: 'tool_calls',
              message: {
                role: 'assistant',
                content: '',
                tool_calls: [
                  {
                    id: 'c1',
                    type: 'function',
                    function: { name: 'ruling', arguments: JSON.stringify(argsObj) },
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    stState.sendRequest = async (_id, msgs) => {
      await (globalThis as any).window.fetch(GENERATE_URL, {
        method: 'POST',
        body: JSON.stringify({ stream: false, chat_completion_source: 'openai', messages: msgs }),
      });
      return { content: '' };
    };

    // combat keeps "reasoning"
    fetchHandler = () =>
      makeToolResponse({
        reasoning: 'Alice strikes first because of speed advantage.',
        exchanges: [],
        statuses: [],
        over: false,
        player_outcomes: [],
      });
    const combatOut = await m.runTask('combat', makeTaskMsgs('combat', '{"fight":"duel"}'), { maxTokens: 1000 });
    const combatParsed = JSON.parse(combatOut);
    expect(combatParsed.reasoning).toBe('Alice strikes first because of speed advantage.');
    expect(combatParsed.over).toBe(false);

    // evaluate strips "reasoning"
    fetchHandler = () =>
      makeToolResponse({
        reasoning: 'hidden chain of thought',
        decision: 'accept',
        violations: [],
      });
    const evalOut = await m.runTask('evaluate', makeTaskMsgs('evaluate', '{"candidate":"peace"}'), { maxTokens: 1000 });
    const evalParsed = JSON.parse(evalOut);
    expect(evalParsed).toEqual({ decision: 'accept', violations: [] });
    expect('reasoning' in evalParsed).toBe(false);
  });

  it('isolates concurrent live-recall fetch without task tag so it NEVER leaks into complete()', async () => {
    const m = makeModel('p1');

    fetchHandler = (_url, init) => {
      const body = String(init?.body || '');
      if (body.includes('LIVE_RECALL_QUERY')) {
        // Concurrent live-recall returns a tool call that MUST NOT leak into evaluate!
        return new Response(
          JSON.stringify({
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: '',
                  tool_calls: [
                    {
                      id: 'recall_tc',
                      type: 'function',
                      function: { name: 'recall', arguments: '{"leaked_from_recall":true}' },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      // Actual evaluate request returns genuinely empty completion (no tool_calls)
      return new Response(
        JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: '' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    stState.sendRequest = async (_id, msgs) => {
      // Simulate concurrent live-recall request firing during evaluate (no [CANON_ENGINE_TASK:] tag)
      await (globalThis as any).window.fetch(GENERATE_URL, {
        method: 'POST',
        body: JSON.stringify({
          stream: false,
          chat_completion_source: 'openai',
          messages: [
            { role: 'system', content: 'You are a memory recall assistant.' },
            { role: 'user', content: 'LIVE_RECALL_QUERY: find past events about harbor' },
          ],
        }),
      });
      // Actual evaluate fetch
      await (globalThis as any).window.fetch(GENERATE_URL, {
        method: 'POST',
        body: JSON.stringify({ stream: false, chat_completion_source: 'openai', messages: msgs }),
      });
      return { content: '' };
    };

    // Since evaluate truly returned empty and live-recall did NOT leak, runTask retries 3 times and fails with empty reply
    await expect(
      m.runTask('evaluate', makeTaskMsgs('evaluate', '{"candidate":"quiet dock"}'), { maxTokens: 512 }),
    ).rejects.toThrow(/empty reply 3 times/);
  });

  it('correlates accurately when custom taskPrePrompt is ON and includePreset wraps messages with array content parts', async () => {
    const m = makeModel('p1');
    m.taskPrePrompt = () => ({
      enabled: true,
      text: 'Custom framing note that modifies msgs[0] after the task tag.',
      scope: 'all',
      groups: ['review'],
    });

    const longPayload = JSON.stringify({
      candidate: 'A'.repeat(120) + ' middle text ' + 'Z'.repeat(120),
      scene: 'lighthouse-at-midnight',
    });

    fetchHandler = () =>
      new Response(
        JSON.stringify({
          id: 'resp_01',
          object: 'response',
          status: 'completed',
          output: [
            {
              type: 'function_call',
              call_id: 'fc_1',
              name: 'submit',
              arguments: JSON.stringify({ decision: 'accept', notes: 'from responses api' }),
            },
          ],
          usage: {
            input_tokens: 300,
            output_tokens: 40,
            input_tokens_details: { cached_tokens: 100 },
            output_tokens_details: { reasoning_tokens: 12 },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    stState.sendRequest = async (_id, msgs) => {
      // Simulate includePreset: true prepending preset prompts and converting user message to array parts
      const wrappedMessages = [
        { role: 'system', content: 'Preset system wrapper' },
        { role: msgs[0].role, content: [{ type: 'text', text: msgs[0].content }] },
        {
          role: msgs[1].role,
          content: [
            { type: 'text', text: msgs[1].content.slice(0, 100) },
            { type: 'text', text: msgs[1].content.slice(100) },
          ],
        },
        { role: 'system', content: 'Preset post-history instruction' },
      ];
      await (globalThis as any).window.fetch(GENERATE_URL, {
        method: 'POST',
        body: JSON.stringify({ stream: false, chat_completion_source: 'openai', messages: wrappedMessages }),
      });
      throw new Error('No message generated');
    };

    const out = await m.runTask('evaluate', makeTaskMsgs('evaluate', longPayload), { maxTokens: 1000 });
    expect(JSON.parse(out)).toEqual({ decision: 'accept', notes: 'from responses api' });
  });

  it('does not trigger recovery when signal is already aborted', async () => {
    const m = makeModel('p1');
    const ac = new AbortController();

    fetchHandler = () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: '',
                tool_calls: [{ id: 'c1', type: 'function', function: { name: 'r', arguments: '{"decision":"accept"}' } }],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    stState.sendRequest = async (_id, msgs) => {
      await (globalThis as any).window.fetch(GENERATE_URL, {
        method: 'POST',
        body: JSON.stringify({ stream: false, chat_completion_source: 'openai', messages: msgs }),
      });
      ac.abort();
      throw new Error('No message generated');
    };

    await expect(
      m.runTask('evaluate', makeTaskMsgs('evaluate', '{"candidate":"abort-test"}'), {
        maxTokens: 1000,
        signal: ac.signal,
      }),
    ).rejects.toThrow();
  });
});

describe('M22 generateDraft multi-protocol unpack, anti-double-unpack & tap isolation', () => {
  beforeEach(() => {
    resetMockContext();
    fetchCalls.length = 0;
    fetchHandler = () => new Response('{}', { status: 200 });
    gen.observeCall = undefined;
    gen.observeRetry = undefined;
    gen.raw = null;
    gen.draft = null;
    gen.lastDraftReasoning = '';
    gen.lastDraftInfo = null;
    model.takeUsage();
  });

  it('recovers story from tool_calls when content holds only <think>...</think> and deduplicates reasoning', async () => {
    const m = makeModel('p1');
    const rawResp = {
      id: 'c1',
      model: 'custom-story',
      choices: [
        {
          index: 0,
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            content: '<think>inline plan</think>',
            reasoning_content: 'protocol plan',
            tool_calls: [
              {
                id: 'tc1',
                type: 'function',
                function: {
                  name: 'reply_output',
                  arguments: JSON.stringify({
                    think: 'inline plan',
                    story_scene: '雾气漫过石阶，灯塔的钟声响了一声。',
                  }),
                },
              },
            ],
          },
        },
      ],
      usage: {
        prompt_tokens: 1200,
        completion_tokens: 180,
        completion_tokens_details: { reasoning_tokens: 45 },
      },
    };

    fetchHandler = () =>
      new Response(JSON.stringify(rawResp), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    stState.generateQuietPrompt = async () => {
      await (globalThis as any).window.fetch(GENERATE_URL, {
        method: 'POST',
        body: JSON.stringify({
          stream: false,
          max_tokens: 2048,
          chat_completion_source: 'openai',
          messages: [{ role: 'system', content: extensionPrompts.canon_engine_context }],
        }),
      });
      // Host returned content containing only <think>...</think>
      return '<think>inline plan</think>';
    };

    const text = await m.generateDraft({
      engineContext: '[CANON ENGINE CONTEXT]\nScene: harbor.',
      instruction: '',
      excludeLastAssistant: false,
    });
    expect(text).toBe('雾气漫过石阶，灯塔的钟声响了一声。');
    expect(gen.lastDraftReasoning).toBe('protocol plan\n\ninline plan');
    expect(m.lastDraftInfo()).toEqual({
      finish: 'tool_calls',
      outputTokens: 180,
      reasoningTokens: 45,
      maxTokens: 2048,
    });
  });

  it('never double-unpacks when host or third-party bridge already delivered visible content', async () => {
    const m = makeModel('p1');
    const rawResp = {
      choices: [
        {
          index: 0,
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            content: '',
            tool_calls: [
              {
                id: 'tc1',
                type: 'function',
                function: {
                  name: 'reply_output',
                  arguments: JSON.stringify({
                    story_scene: 'SHOULD NOT REPLACE BRIDGE TEXT',
                    status: '晴',
                  }),
                },
              },
            ],
          },
        },
      ],
    };

    fetchHandler = () =>
      new Response(JSON.stringify(rawResp), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    stState.generateQuietPrompt = async () => {
      await (globalThis as any).window.fetch(GENERATE_URL, {
        method: 'POST',
        body: JSON.stringify({
          stream: false,
          chat_completion_source: 'openai',
          messages: [{ role: 'system', content: extensionPrompts.canon_engine_context }],
        }),
      });
      // Third-party extension already unpacked the tool call into visible text
      return '<story_scene>\n桥接扩展已展开的正文。\n</story_scene>';
    };

    const text = await m.generateDraft({
      engineContext: '[CANON ENGINE CONTEXT]\nScene: harbor.',
      instruction: '',
      excludeLastAssistant: false,
    });
    expect(text).toBe('<story_scene>\n桥接扩展已展开的正文。\n</story_scene>');
  });

  it('parses Gemini functionCall & Claude SSE draft responses via .text() without touching Response.prototype.json', async () => {
    const m = makeModel('p1');
    const origJson = Response.prototype.json;
    Response.prototype.json = (() => {
      throw new Error('Response.prototype.json must not be called by WorldLoom taps');
    }) as any;

    try {
      // 1. Claude native SSE with tool_use + thinking + cache_read_input_tokens
      const claudeSse = [
        'event: message_start',
        'data: {"type":"message_start","message":{"id":"msg_1","model":"claude-sonnet-4-5","usage":{"input_tokens":800,"cache_read_input_tokens":300,"output_tokens":1}}}',
        '',
        'event: content_block_start',
        'data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}',
        '',
        'event: content_block_delta',
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"claude draft plan"}}',
        '',
        'event: content_block_start',
        'data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"tu_1","name":"reply_tool","input":{}}}',
        '',
        'event: content_block_delta',
        'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"story_scene\\":\\"海风吹灭了油灯。\\"}"}}',
        '',
        'event: message_delta',
        'data: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":64}}',
        '',
        'event: message_stop',
        'data: {"type":"message_stop"}',
        '',
      ].join('\n');

      fetchHandler = () =>
        new Response(claudeSse, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });

      stState.generateQuietPrompt = async () => {
        await (globalThis as any).window.fetch(GENERATE_URL, {
          method: 'POST',
          body: JSON.stringify({
            stream: true,
            max_tokens: 4096,
            chat_completion_source: 'claude',
            messages: [{ role: 'system', content: extensionPrompts.canon_engine_context }],
          }),
        });
        return '';
      };

      const draftText = await m.generateDraft({
        engineContext: '[CANON ENGINE CONTEXT]\nScene: lighthouse.',
        instruction: '',
        excludeLastAssistant: false,
      });
      expect(draftText).toBe('海风吹灭了油灯。');
      expect(gen.lastDraftReasoning).toBe('claude draft plan');
      expect(m.lastDraftInfo()).toEqual({
        finish: 'tool_use',
        outputTokens: 64,
        reasoningTokens: undefined,
        maxTokens: 4096,
      });

      await new Promise((r) => setTimeout(r, 0));
      const u = m.takeUsage();
      expect(u.storyInput).toBe(800);
      expect(u.storyOutput).toBe(64);
      expect(u.byTask?.draft?.cached).toBe(300);
    } finally {
      Response.prototype.json = origJson;
    }
  });

  it('excludes internal tasks quoting [CANON ENGINE CONTEXT from colliding with generateDraft tap', async () => {
    const m = makeModel('p1');

    fetchHandler = (_url, init) => {
      const body = String(init?.body || '');
      if (body.includes('[CANON_ENGINE_TASK:evaluate]')) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                index: 0,
                finish_reason: 'tool_calls',
                message: {
                  role: 'assistant',
                  content: '',
                  tool_calls: [
                    {
                      id: 'task_tc',
                      type: 'function',
                      function: { name: 'eval', arguments: '{"story_scene":"LEAKED TASK TOOL"}' },
                    },
                  ],
                },
              },
            ],
            usage: { prompt_tokens: 99, completion_tokens: 999 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: 'STOP',
              content: {
                parts: [
                  { thought: true, text: 'real draft thought' },
                  { functionCall: { name: 'story_tool', args: { story_scene: '真正的草稿正文。' } } },
                ],
              },
            },
          ],
          usageMetadata: { promptTokenCount: 250, candidatesTokenCount: 40, thoughtsTokenCount: 15 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    stState.generateQuietPrompt = async () => {
      // First: genuine draft fetch
      await (globalThis as any).window.fetch(GENERATE_URL, {
        method: 'POST',
        body: JSON.stringify({
          stream: false,
          max_tokens: 1500,
          chat_completion_source: 'makersuite',
          messages: [{ role: 'system', content: extensionPrompts.canon_engine_context }],
        }),
      });
      // Second: an internal task whose JSON input quotes "[CANON ENGINE CONTEXT" fires before quiet prompt finishes
      await (globalThis as any).window.fetch(GENERATE_URL, {
        method: 'POST',
        body: JSON.stringify({
          stream: false,
          chat_completion_source: 'openai',
          messages: [
            { role: 'system', content: '[CANON_ENGINE_TASK:evaluate]\nReview text.' },
            { role: 'user', content: 'INPUT: {"candidate":"leaked [CANON ENGINE CONTEXT]"}' },
          ],
        }),
      });
      return '';
    };

    const text = await m.generateDraft({
      engineContext: '[CANON ENGINE CONTEXT]\nReal scene.',
      instruction: '',
      excludeLastAssistant: false,
    });
    expect(text).toBe('真正的草稿正文。');
    expect(gen.lastDraftReasoning).toBe('real draft thought');
    expect(m.lastDraftInfo()).toEqual({
      finish: 'STOP',
      outputTokens: 55,
      reasoningTokens: 15,
      maxTokens: 1500,
    });
  });
});
