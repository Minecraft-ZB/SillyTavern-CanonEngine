import { describe, expect, it } from 'vitest';
import {
  extractProtocolCalls,
  extractProtocolReasoning,
  extractUsage,
  extractVisibleText,
  parseResponsePayload,
  sseToCompletion,
  stripInlineThinking,
  toolCallReply,
  unpackDraftReply,
  unpackJsonTaskReply,
} from '../../src/hosts/sillytavern/protocol-unpack';

const sse = (...chunks: unknown[]) =>
  chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n';

const namedSse = (...events: Array<[string, unknown]>) =>
  events.map(([ev, data]) => `event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`).join('');

const oaiDelta = (d: object, finish: string | null = null) => ({
  id: 'chatcmpl_1',
  model: 'model-a',
  choices: [{ index: 0, delta: d, finish_reason: finish }],
});

describe('m22 protocol-unpack: sseToCompletion & parseResponsePayload', () => {
  it('fixes latent seen bug: rejects non-stream objects and unrecognized SSE frames with null', () => {
    expect(sseToCompletion('')).toBeNull();
    expect(sseToCompletion('   ')).toBeNull();
    expect(sseToCompletion('{"choices":[]}')).toBeNull();
    expect(sseToCompletion('{"candidates":[{"content":{"parts":[{"text":"hi"}]}}]}')).toBeNull();
    expect(sseToCompletion('[{"foo":1},{"bar":2}]')).toBeNull();
    expect(sseToCompletion('data: {"hello":"world"}\n\ndata: [DONE]\n\n')).toBeNull();
    expect(sseToCompletion('data: {"status":"ok"}\n\n')).toBeNull();
    expect(sseToCompletion('event: ping\ndata: {"type":"ping"}\n\n')).toBeNull();
    expect(sseToCompletion('data: [DONE]\n\n')).toBeNull();
    expect(sseToCompletion(': keep-alive\n\n')).toBeNull();
    expect(sseToCompletion('data: not-json\n\n')).toBeNull();
  });

  it('folds OpenAI Chat SSE with content, reasoning, content-part arrays, cost, unlid, usage, and error', () => {
    const folded = sseToCompletion(sse(
      oaiDelta({ reasoning_content: 'step 1; ' }),
      oaiDelta({ reasoning: 'step 2' }),
      oaiDelta({ content: '港口' }),
      oaiDelta({ content: [{ type: 'thinking', thinking: ' extra' }, { type: 'text', text: '很安静' }] }),
      oaiDelta({}, 'stop'),
      {
        id: 'chatcmpl_1',
        choices: [],
        usage: { prompt_tokens: 120, completion_tokens: 45, prompt_cache_hit_tokens: 60 },
        cost: { usd: 0.002, diem: 0 },
        unlid: { cost_usd: 0.003 },
      },
    ));
    expect(folded).toEqual({
      id: 'chatcmpl_1',
      object: 'chat.completion',
      model: 'model-a',
      choices: [{
        index: 0,
        message: { role: 'assistant', content: '港口很安静', reasoning_content: 'step 1; step 2 extra' },
        finish_reason: 'stop',
      }],
      usage: { prompt_tokens: 120, completion_tokens: 45, prompt_cache_hit_tokens: 60 },
      cost: { usd: 0.002, diem: 0 },
      unlid: { cost_usd: 0.003 },
    });
    expect(sseToCompletion(sse({ error: { message: 'upstream failed' } }))).toEqual({
      error: { message: 'upstream failed' },
    });
  });

  it('folds OpenAI Chat SSE tool_calls with missing tc.index when tc.id changes, object arguments, and legacy function_call', () => {
    const multiNoIndex = sseToCompletion(sse(
      oaiDelta({ tool_calls: [{ id: 'c1', type: 'function', function: { name: 'first_tool', arguments: '{"a":' } }] }),
      oaiDelta({ tool_calls: [{ function: { arguments: '1}' } }] }),
      oaiDelta({ tool_calls: [{ id: 'c2', type: 'function', function: { name: 'second_tool', arguments: { b: 2 } } }] }),
      oaiDelta({}, 'tool_calls'),
    ));
    expect(multiNoIndex.choices[0].finish_reason).toBe('tool_calls');
    expect(multiNoIndex.choices[0].message.tool_calls).toEqual([
      { id: 'c1', type: 'function', function: { name: 'first_tool', arguments: '{"a":1}' } },
      { id: 'c2', type: 'function', function: { name: 'second_tool', arguments: '{"b":2}' } },
    ]);

    const legacy = sseToCompletion(sse(
      oaiDelta({ function_call: { name: 'story_reply', arguments: '' } }),
      oaiDelta({ function_call: { arguments: '{"reply":"夜色渐深。"}' } }),
      oaiDelta({}, 'function_call'),
    ));
    expect(legacy.choices[0].message.function_call).toEqual({
      name: 'story_reply',
      arguments: '{"reply":"夜色渐深。"}',
    });
    expect(extractProtocolCalls(legacy)).toEqual([
      { name: 'story_reply', rawArguments: '{"reply":"夜色渐深。"}' },
    ]);
    expect(toolCallReply(legacy)).toEqual({ text: '夜色渐深。', reasoning: '' });
  });

  it('folds OpenAI Responses API SSE without double-counting deltas on done/completed', () => {
    const stream = namedSse(
      ['response.created', { type: 'response.created', response: { id: 'resp_1', model: 'o-resp' } }],
      ['response.reasoning_summary_text.delta', { type: 'response.reasoning_summary_text.delta', item_id: 'rs_1', delta: 'plan ' }],
      ['response.reasoning_text.delta', { type: 'response.reasoning_text.delta', item_id: 'rs_1', delta: 'detail' }],
      ['response.output_text.delta', { type: 'response.output_text.delta', item_id: 'msg_1', output_index: 1, content_index: 0, delta: 'Hello ' }],
      ['response.output_text.delta', { type: 'response.output_text.delta', item_id: 'msg_1', output_index: 1, content_index: 0, delta: 'world' }],
      ['response.output_text.done', { type: 'response.output_text.done', item_id: 'msg_1', output_index: 1, content_index: 0, text: 'Hello world' }],
      ['response.completed', {
        type: 'response.completed',
        response: {
          id: 'resp_1',
          model: 'o-resp',
          status: 'completed',
          output: [{ id: 'msg_1', type: 'message', content: [{ type: 'output_text', text: 'Hello world' }] }],
          usage: {
            input_tokens: 200,
            output_tokens: 35,
            output_tokens_details: { reasoning_tokens: 15 },
            input_tokens_details: { cached_tokens: 80 },
          },
        },
      }],
    );

    const folded = sseToCompletion(stream);
    expect(folded.id).toBe('resp_1');
    expect(folded.model).toBe('o-resp');
    expect(folded.object).toBe('chat.completion');
    expect(folded.choices[0].message).toEqual({
      role: 'assistant',
      content: 'Hello world',
      reasoning_content: 'plan detail',
    });
    expect(folded.choices[0].finish_reason).toBe('completed');
    expect(extractUsage(folded)).toEqual({
      input: 200,
      output: 35,
      reasoning: 15,
      cached: 80,
      finish: 'completed',
      model: 'o-resp',
    });
  });

  it('handles Responses API SSE tool calls (delta + done fallback), output_text.done fallback, incomplete, and failed', () => {
    const toolStream = namedSse(
      ['response.in_progress', { type: 'response.in_progress', response: { id: 'resp_2', model: 'o-resp' } }],
      ['response.output_item.added', { type: 'response.output_item.added', output_index: 0, item: { id: 'fc_1', call_id: 'call_1', type: 'function_call', name: 'emit_json', arguments: '' } }],
      ['response.function_call_arguments.delta', { type: 'response.function_call_arguments.delta', item_id: 'fc_1', output_index: 0, delta: '{"decision":' }],
      ['response.function_call_arguments.delta', { type: 'response.function_call_arguments.delta', item_id: 'fc_1', output_index: 0, delta: '"accept"}' }],
      ['response.function_call_arguments.done', { type: 'response.function_call_arguments.done', item_id: 'fc_1', output_index: 0, arguments: '{"decision":"accept"}' }],
      ['response.output_item.added', { type: 'response.output_item.added', output_index: 1, item: { id: 'fc_2', call_id: 'call_2', type: 'function_call', name: 'done_only', arguments: '' } }],
      ['response.function_call_arguments.done', { type: 'response.function_call_arguments.done', item_id: 'fc_2', output_index: 1, arguments: '{"k":"v"}' }],
      ['response.incomplete', {
        type: 'response.incomplete',
        response: {
          id: 'resp_2',
          model: 'o-resp',
          status: 'incomplete',
          incomplete_details: { reason: 'max_output_tokens' },
          output: [
            { id: 'fc_1', call_id: 'call_1', type: 'function_call', name: 'emit_json', arguments: '{"decision":"accept"}' },
            { id: 'fc_2', call_id: 'call_2', type: 'function_call', name: 'done_only', arguments: '{"k":"v"}' },
          ],
          usage: { input_tokens: 50, output_tokens: 100 },
        },
      }],
    );

    const folded = sseToCompletion(toolStream);
    expect(folded.choices[0].finish_reason).toBe('max_output_tokens');
    expect(folded.choices[0].message.tool_calls).toEqual([
      { id: 'call_1', type: 'function', function: { name: 'emit_json', arguments: '{"decision":"accept"}' } },
      { id: 'call_2', type: 'function', function: { name: 'done_only', arguments: '{"k":"v"}' } },
    ]);

    const doneOnlyText = sseToCompletion(namedSse(
      ['response.output_text.done', { type: 'response.output_text.done', item_id: 'm1', text: 'Only done text' }],
      ['response.completed', { type: 'response.completed', response: { status: 'completed' } }],
    ));
    expect(doneOnlyText.choices[0].message.content).toBe('Only done text');

    const completedOnly = sseToCompletion(namedSse(
      ['response.created', { type: 'response.created', response: { id: 'resp_3', model: 'o-resp' } }],
      ['response.completed', {
        type: 'response.completed',
        response: {
          id: 'resp_3',
          model: 'o-resp',
          status: 'completed',
          output: [
            { type: 'reasoning', summary: [{ type: 'summary_text', text: 'summary thought' }] },
            { type: 'message', content: [{ type: 'output_text', text: 'Completed-only reply' }] },
            { type: 'function_call', call_id: 'c_done', name: 'emit', arguments: '{"x":1}' },
          ],
        },
      }],
    ));
    expect(completedOnly.choices[0].message).toEqual({
      role: 'assistant',
      content: 'Completed-only reply',
      reasoning_content: 'summary thought',
      tool_calls: [{ id: 'c_done', type: 'function', function: { name: 'emit', arguments: '{"x":1}' } }],
    });

    const failed = sseToCompletion(namedSse(
      ['response.failed', { type: 'response.failed', response: { error: { code: 'rate_limit', message: 'slow down' } } }],
    ));
    expect(failed).toEqual({ error: { code: 'rate_limit', message: 'slow down' } });
  });

  it('folds Google Gemini native SSE and chunked JSON array streams with thought, functionCall, thoughtSignature, and usageMetadata', () => {
    const chunks = [
      {
        candidates: [{ content: { role: 'model', parts: [{ text: '内部思考', thought: true }] } }],
        modelVersion: 'gemini-2.5-pro',
      },
      {
        candidates: [{ content: { role: 'model', parts: [{ text: '海风', thoughtSignature: 'sig_opaque_1' }] } }],
      },
      {
        candidates: [{
          content: {
            role: 'model',
            parts: [
              { text: '吹过码头。' },
              { functionCall: { name: 'story_reply', args: { reply: '补一段' } }, thoughtSignature: 'sig_opaque_2' },
            ],
          },
          finishReason: 'STOP',
        }],
        usageMetadata: {
          promptTokenCount: 300,
          candidatesTokenCount: 40,
          thoughtsTokenCount: 60,
          cachedContentTokenCount: 150,
        },
        modelVersion: 'gemini-2.5-pro',
      },
    ];

    const fromSse = sseToCompletion(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join(''));
    const fromArray = sseToCompletion(JSON.stringify(chunks));
    const fromParse = parseResponsePayload(JSON.stringify(chunks), 'application/json');

    for (const folded of [fromSse, fromArray, fromParse]) {
      expect(folded.object).toBe('chat.completion');
      expect(folded.model).toBe('gemini-2.5-pro');
      expect(folded.choices[0].finish_reason).toBe('STOP');
      expect(folded.choices[0].message.content).toBe('海风吹过码头。');
      expect(folded.choices[0].message.reasoning_content).toBe('内部思考');
      expect(folded.choices[0].message.tool_calls).toEqual([
        { id: 'gemini_call_0', type: 'function', function: { name: 'story_reply', arguments: '{"reply":"补一段"}' } },
      ]);
      expect(folded.usageMetadata).toEqual({
        promptTokenCount: 300,
        candidatesTokenCount: 40,
        thoughtsTokenCount: 60,
        cachedContentTokenCount: 150,
      });
      expect(folded.usage).toEqual({
        prompt_tokens: 300,
        completion_tokens: 100,
        completion_tokens_details: { reasoning_tokens: 60 },
        prompt_cache_hit_tokens: 150,
        prompt_tokens_details: { cached_tokens: 150 },
      });
      expect(extractUsage(folded)).toEqual({
        input: 300,
        output: 100,
        reasoning: 60,
        cached: 150,
        finish: 'STOP',
        model: 'gemini-2.5-pro',
      });
    }
  });

  it('folds Anthropic Claude native SSE with thinking, redacted_thinking, signature_delta, tool_use partial_json vs input fallback, and cache usage', () => {
    const stream = namedSse(
      ['message_start', {
        type: 'message_start',
        message: {
          id: 'msg_01',
          model: 'claude-sonnet-4',
          usage: { input_tokens: 500, output_tokens: 1, cache_read_input_tokens: 320 },
        },
      }],
      ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '先推演' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'opaque_sig' } }],
      ['content_block_stop', { type: 'content_block_stop', index: 0 }],
      ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'redacted_thinking', data: 'encrypted' } }],
      ['content_block_stop', { type: 'content_block_stop', index: 1 }],
      ['content_block_start', { type: 'content_block_start', index: 2, content_block: { type: 'text', text: '' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 2, delta: { type: 'text_delta', text: '灯塔亮起。' } }],
      ['content_block_stop', { type: 'content_block_stop', index: 2 }],
      ['content_block_start', { type: 'content_block_start', index: 3, content_block: { type: 'tool_use', id: 'toolu_1', name: 'emit_json', input: {} } }],
      ['content_block_delta', { type: 'content_block_delta', index: 3, delta: { type: 'input_json_delta', partial_json: '{"ok":' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 3, delta: { type: 'input_json_delta', partial_json: 'true}' } }],
      ['content_block_stop', { type: 'content_block_stop', index: 3 }],
      ['content_block_start', { type: 'content_block_start', index: 4, content_block: { type: 'tool_use', id: 'toolu_2', name: 'fallback_tool', input: { preset: 'v1' } } }],
      ['content_block_stop', { type: 'content_block_stop', index: 4 }],
      ['content_block_start', { type: 'content_block_start', index: 5, content_block: { type: 'tool_use', id: 'toolu_3', name: 'empty_tool', input: {} } }],
      ['content_block_stop', { type: 'content_block_stop', index: 5 }],
      ['message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 88 } }],
      ['message_stop', { type: 'message_stop' }],
    );

    const folded = sseToCompletion(stream);
    expect(folded).toEqual({
      id: 'msg_01',
      object: 'chat.completion',
      model: 'claude-sonnet-4',
      choices: [{
        index: 0,
        message: {
          role: 'assistant',
          content: '灯塔亮起。',
          reasoning_content: '先推演',
          tool_calls: [
            { id: 'toolu_1', type: 'function', function: { name: 'emit_json', arguments: '{"ok":true}' } },
            { id: 'toolu_2', type: 'function', function: { name: 'fallback_tool', arguments: '{"preset":"v1"}' } },
            { id: 'toolu_3', type: 'function', function: { name: 'empty_tool', arguments: '' } },
          ],
        },
        finish_reason: 'tool_use',
      }],
      usage: {
        prompt_tokens: 500,
        completion_tokens: 88,
        prompt_cache_hit_tokens: 320,
      },
    });

    const claudeErr = sseToCompletion(namedSse([
      'error',
      { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
    ]));
    expect(claudeErr).toEqual({ error: { type: 'overloaded_error', message: 'Overloaded' } });
  });

  it('parseResponsePayload dispatches SSE, Gemini chunked arrays, plain JSON, and invalid text cleanly', () => {
    const sseBody = sse(oaiDelta({ content: 'streamed' }, 'stop'));
    expect(parseResponsePayload(sseBody, 'text/event-stream; charset=utf-8').choices[0].message.content).toBe('streamed');
    expect(parseResponsePayload(sseBody).choices[0].message.content).toBe('streamed');
    expect(parseResponsePayload(': proxy comment\n\n' + sseBody).choices[0].message.content).toBe('streamed');

    const jsonObj = JSON.stringify({ choices: [{ message: { content: 'plain' } }] });
    expect(parseResponsePayload(jsonObj, 'application/json')).toEqual({ choices: [{ message: { content: 'plain' } }] });
    expect(parseResponsePayload('{"error":"bad"}', 'text/event-stream')).toEqual({ error: 'bad' });
    expect(parseResponsePayload('not valid json', 'application/json')).toBeNull();
    expect(parseResponsePayload('', 'application/json')).toBeNull();
  });
});

describe('m22 protocol-unpack: extractUsage, extractVisibleText, extractProtocolReasoning, extractProtocolCalls', () => {
  it('extracts unified usage across OpenAI Chat, OpenAI Responses, Gemini, and Claude', () => {
    expect(extractUsage({
      model: 'gpt-x',
      choices: [{ finish_reason: 'stop' }],
      usage: {
        prompt_tokens: 100,
        completion_tokens: 50,
        completion_tokens_details: { reasoning_tokens: 20 },
        prompt_tokens_details: { cached_tokens: 40 },
      },
    })).toEqual({
      input: 100,
      output: 50,
      reasoning: 20,
      cached: 40,
      finish: 'stop',
      model: 'gpt-x',
    });

    expect(extractUsage({
      model: 'resp-model',
      status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' },
      usage: {
        input_tokens: 80,
        output_tokens: 25,
        output_tokens_details: { reasoning_tokens: 10 },
        input_tokens_details: { cached_tokens: 12 },
      },
    })).toEqual({
      input: 80,
      output: 25,
      reasoning: 10,
      cached: 12,
      finish: 'max_output_tokens',
      model: 'resp-model',
    });

    expect(extractUsage({
      modelVersion: 'gemini-2.5-flash',
      candidates: [{ finishReason: 'MAX_TOKENS' }],
      usageMetadata: {
        promptTokenCount: 400,
        candidatesTokenCount: 30,
        thoughtsTokenCount: 70,
        cachedContentTokenCount: 200,
      },
    })).toEqual({
      input: 400,
      output: 100,
      reasoning: 70,
      cached: 200,
      finish: 'MAX_TOKENS',
      model: 'gemini-2.5-flash',
    });

    // Gemini when only thoughtsTokenCount is reported (e.g. thought exhausted max tokens)
    expect(extractUsage({
      usageMetadata: { promptTokenCount: 50, thoughtsTokenCount: 64 },
    })).toEqual({ input: 50, output: 64, reasoning: 64 });

    expect(extractUsage({
      model: 'claude-opus-4',
      stop_reason: 'end_turn',
      usage: {
        input_tokens: 900,
        output_tokens: 120,
        cache_read_input_tokens: 750,
      },
    })).toEqual({
      input: 900,
      output: 120,
      cached: 750,
      finish: 'end_turn',
      model: 'claude-opus-4',
    });
  });

  it('extracts visible text and protocol reasoning cleanly across all providers', () => {
    const oaiParts = {
      choices: [{
        message: {
          content: [
            { type: 'thinking', thinking: 'internal oai' },
            { type: 'text', text: 'visible oai' },
          ],
        },
      }],
    };
    expect(extractVisibleText(oaiParts)).toBe('visible oai');
    expect(extractProtocolReasoning(oaiParts)).toBe('internal oai');

    const gemini = {
      candidates: [{
        content: {
          parts: [
            { text: 'gemini thought', thought: true },
            { text: 'gemini visible' },
          ],
        },
      }],
    };
    expect(extractVisibleText(gemini)).toBe('gemini visible');
    expect(extractProtocolReasoning(gemini)).toBe('gemini thought');

    const claude = {
      content: [
        { type: 'thinking', thinking: 'claude thought' },
        { type: 'redacted_thinking', data: 'ciphertext' },
        { type: 'text', text: 'claude visible' },
      ],
    };
    expect(extractVisibleText(claude)).toBe('claude visible');
    expect(extractProtocolReasoning(claude)).toBe('claude thought');

    const responses = {
      output: [
        { type: 'reasoning', summary: [{ type: 'summary_text', text: 'resp thought' }] },
        { type: 'message', content: [{ type: 'output_text', text: 'resp visible' }] },
      ],
    };
    expect(extractVisibleText(responses)).toBe('resp visible');
    expect(extractProtocolReasoning(responses)).toBe('resp thought');

    expect(extractVisibleText({ output_text: 'direct output_text' })).toBe('direct output_text');
    expect(extractVisibleText({ choices: [{ text: 'legacy completion' }] })).toBe('legacy completion');
    expect(extractVisibleText({ results: [{ text: 'kobold completion' }] })).toBe('kobold completion');
    expect(extractVisibleText({ content: 'simple wrapper' })).toBe('simple wrapper');
    expect(extractVisibleText('raw text')).toBe('raw text');
  });

  it('extracts normalized protocol calls across all 5 tool-call shapes', () => {
    expect(extractProtocolCalls({
      choices: [{ message: { tool_calls: [{ id: 'c1', type: 'function', function: { name: 'fn_a', arguments: '{"a":1}' } }] } }],
    })).toEqual([{ id: 'c1', name: 'fn_a', rawArguments: '{"a":1}' }]);

    expect(extractProtocolCalls({
      function_call: { name: 'fn_legacy', arguments: '{"b":2}' },
    })).toEqual([{ name: 'fn_legacy', rawArguments: '{"b":2}' }]);

    expect(extractProtocolCalls({
      output: [{ type: 'function_call', call_id: 'rc_1', name: 'fn_resp', arguments: '{"c":3}' }],
    })).toEqual([{ id: 'rc_1', name: 'fn_resp', rawArguments: '{"c":3}' }]);

    expect(extractProtocolCalls({
      candidates: [{ content: { parts: [{ functionCall: { name: 'fn_gem', args: { d: 4 } } }] } }],
    })).toEqual([{ name: 'fn_gem', rawArguments: { d: 4 } }]);

    expect(extractProtocolCalls({
      content: [{ type: 'tool_use', id: 'tu_1', name: 'fn_claude', input: { e: 5 } }],
    })).toEqual([{ id: 'tu_1', name: 'fn_claude', rawArguments: { e: 5 } }]);

    expect(extractProtocolCalls({
      choices: [{ message: { content: [{ type: 'tool_use', id: 'tu_2', name: 'fn_oai_claude', input: { f: 6 } }] } }],
    })).toEqual([{ id: 'tu_2', name: 'fn_oai_claude', rawArguments: { f: 6 } }]);
  });
});

describe('m22 protocol-unpack: stripInlineThinking, toolCallReply, unpackDraftReply', () => {
  it('strips paired think/thought/thinking tags case-insensitively and handles unclosed leading think gracefully', () => {
    expect(stripInlineThinking('<THINK>a</THINK>\n正文\n<thought>b</thought>\n<Thinking>c</Thinking>')).toEqual({
      text: '正文',
      reasoning: 'a\n\nb\n\nc',
    });
    expect(stripInlineThinking('<think>unterminated reasoning...')).toEqual({
      text: '',
      reasoning: 'unterminated reasoning...',
    });
    expect(stripInlineThinking('<thoughtful>keep this</thoughtful>')).toEqual({
      text: '<thoughtful>keep this</thoughtful>',
      reasoning: '',
    });
  });

  it('toolCallReply preserves TR2-TR5 formatting and works on Gemini, Claude, and Responses payloads', () => {
    const multi = toolCallReply({
      tool_calls: [{
        id: 'c1',
        type: 'function',
        function: {
          name: 'reply_tool',
          arguments: JSON.stringify({
            think: '先想',
            story_scene: '<story_scene>\n港口安静。\n</story_scene>',
            status: '晴',
            options: ['走', '留'],
          }),
        },
      }],
    });
    expect(multi).toEqual({
      text: '<story_scene>\n港口安静。\n</story_scene>\n\n<status>\n晴\n</status>\n\n<options>\n走\n留\n</options>',
      reasoning: '先想',
    });

    // Truncated JSON recovery
    expect(toolCallReply({
      tool_calls: [{ id: 'c2', type: 'function', function: { name: 'reply_tool', arguments: '{"think":"想","story_scene":"他\\n抬头' } }],
    })).toEqual({ text: '他\n抬头', reasoning: '想' });

    // Gemini native functionCall
    expect(toolCallReply({
      candidates: [{ content: { parts: [{ functionCall: { name: 'reply_tool', args: { thought: '构思', reply: '雨落屋檐。' } } }] } }],
    })).toEqual({ text: '雨落屋檐。', reasoning: '构思' });

    // Claude native tool_use
    expect(toolCallReply({
      content: [{ type: 'tool_use', id: 'tu_1', name: 'reply_tool', input: { reasoning: '安排', reply: '钟声响起。' } }],
    })).toEqual({ text: '钟声响起。', reasoning: '安排' });

    // Thinking-only -> null
    expect(toolCallReply({
      content: [{ type: 'tool_use', id: 'tu_2', name: 'reply_tool', input: { think: '只有思考' } }],
    })).toBeNull();
  });

  it('unpackDraftReply prevents double-unpacking when hostText already has visible text', () => {
    const data = {
      choices: [{
        message: {
          content: '',
          reasoning_content: '协议思考',
          tool_calls: [{ id: 'c1', type: 'function', function: { name: 'reply_tool', arguments: JSON.stringify({ reply: '不该重复解包的正文' }) } }],
        },
      }],
    };
    const res = unpackDraftReply(data, '桥接插件已经交付的正文。');
    expect(res).toEqual({
      text: '桥接插件已经交付的正文。',
      reasoning: '协议思考',
      fromTool: false,
    });
  });

  it('unpackDraftReply recovers story from tool_calls when content/hostText only contains <think> blocks and deduplicates reasoning', () => {
    const data = {
      choices: [{
        message: {
          content: '<think>先做剧情推演</think>',
          tool_calls: [{
            id: 'c1',
            type: 'function',
            function: {
              name: 'reply_tool',
              arguments: JSON.stringify({ think: '先做剧情推演', story_scene: '门外传来脚步声。' }),
            },
          }],
        },
      }],
    };
    const res = unpackDraftReply(data, '<think>先做剧情推演</think>');
    expect(res).toEqual({
      text: '门外传来脚步声。',
      reasoning: '先做剧情推演',
      fromTool: true,
    });

    // Unclosed <think> in hostText + Gemini functionCall payload
    const gemData = {
      candidates: [{
        content: {
          parts: [
            { text: '底层思考', thought: true },
            { functionCall: { name: 'reply_tool', args: { reply: '雾气散开。' } } },
          ],
        },
      }],
    };
    expect(unpackDraftReply(gemData, '<think>未闭合思考')).toEqual({
      text: '雾气散开。',
      reasoning: '底层思考\n\n未闭合思考',
      fromTool: true,
    });

    // Custom stripReasoning callback
    const customStrip = (s: string) => {
      const m = /^\[THINK\]([\s\S]*?)\[\/THINK\]([\s\S]*)$/.exec(s);
      return m ? { text: m[2].trim(), reasoning: m[1].trim() } : { text: s, reasoning: '' };
    };
    expect(unpackDraftReply(
      { content: [{ type: 'tool_use', id: 't1', name: 'reply_tool', input: { reply: '从工具解包的正文' } }] },
      '[THINK]自定义模板思考[/THINK]',
      customStrip,
    )).toEqual({
      text: '从工具解包的正文',
      reasoning: '自定义模板思考',
      fromTool: true,
    });

    // Empty hostText + visible text in provider data -> prefer visible text over tool calls
    expect(unpackDraftReply(
      {
        candidates: [{
          content: {
            parts: [
              { text: '先想', thought: true },
              { text: '直接可见文本。' },
              { functionCall: { name: 'reply_tool', args: { reply: '不该覆盖' } } },
            ],
          },
        }],
      },
      '',
    )).toEqual({
      text: '直接可见文本。',
      reasoning: '先想',
      fromTool: false,
    });
  });
});

describe('m22 protocol-unpack: unpackJsonTaskReply', () => {
  it('unwraps wrapper strings, wrapper objects, refusals, direct schema objects, and multi-field wrappers', () => {
    // 1. Wrapper string holding JSON
    expect(unpackJsonTaskReply({
      choices: [{ message: { tool_calls: [{ id: 'c1', type: 'function', function: { name: 'submit', arguments: JSON.stringify({ think: 'plan', content: '{"decision":"accept"}' }) } }] } }],
    })).toBe('{"decision":"accept"}');

    // 2. Wrapper string holding refusal (preserved for looksRefused)
    expect(unpackJsonTaskReply({
      content: [{ type: 'tool_use', id: 'tu1', name: 'submit', input: { think: 'check', reply: 'Sorry, I cannot comply with that request.' } }],
    })).toBe('Sorry, I cannot comply with that request.');

    // 3. Wrapper plain object (Gemini functionCall)
    expect(unpackJsonTaskReply({
      candidates: [{ content: { parts: [{ functionCall: { name: 'submit', args: { thought: 'ok', result: { decision: 'accept', notes: [] } } } }] } }],
    })).toBe('{"decision":"accept","notes":[]}');

    // 4. Direct schema object (drops think, keeps schema keys)
    expect(unpackJsonTaskReply({
      output: [{ type: 'function_call', call_id: 'fc1', name: 'evaluate', arguments: JSON.stringify({ think: 'check', decision: 'accept', reasons: ['ok'] }) }],
    })).toBe('{"decision":"accept","reasons":["ok"]}');

    // 5. Multi-field with wrapper-named key containing non-JSON string stays intact as schema object
    expect(unpackJsonTaskReply({
      choices: [{ message: { tool_calls: [{ id: 'c2', type: 'function', function: { name: 'evaluate', arguments: JSON.stringify({ decision: 'reject', message: 'contradicts fact' }) } }] } }],
    })).toBe('{"decision":"reject","message":"contradicts fact"}');

    // 6. Multi-field with wrapper key holding parseable JSON string unwraps the JSON string
    expect(unpackJsonTaskReply({
      choices: [{ message: { tool_calls: [{ id: 'c3', type: 'function', function: { name: 'reply_tool', arguments: JSON.stringify({ think: 'cot', story_scene: '{"ids":[1,2]}', status: 'ok' }) } }] } }],
    })).toBe('{"ids":[1,2]}');
  });

  it('returns null for thinking-only calls and respects keepKeys for combat schema reasoning', () => {
    const thinkOnly = {
      choices: [{ message: { tool_calls: [{ id: 'c1', type: 'function', function: { name: 'submit', arguments: JSON.stringify({ think: 'just thinking', reasoning: 'more thinking' }) } }] } }],
    };
    expect(unpackJsonTaskReply(thinkOnly)).toBeNull();

    const combatCall = {
      content: [{
        type: 'tool_use',
        id: 'tu_combat',
        name: 'combat_judge',
        input: {
          think: 'internal scratchpad',
          outcome: 'hit',
          reasoning: 'Defender had no cover',
          damage: 14,
        },
      }],
    };
    // Without keepKeys, reasoning is stripped
    expect(JSON.parse(unpackJsonTaskReply(combatCall)!)).toEqual({
      outcome: 'hit',
      damage: 14,
    });
    // With keepKeys: new Set(['reasoning']), reasoning is preserved while think is stripped
    expect(JSON.parse(unpackJsonTaskReply(combatCall, { keepKeys: new Set(['reasoning']) })!)).toEqual({
      outcome: 'hit',
      reasoning: 'Defender had no cover',
      damage: 14,
    });
  });

  it('prefers the first call containing a parseable JSON object across multiple calls and recovers truncated JSON strings', () => {
    const multiCalls = {
      choices: [{
        message: {
          tool_calls: [
            { id: 'c1', type: 'function', function: { name: 'log', arguments: JSON.stringify({ reply: 'not json text' }) } },
            { id: 'c2', type: 'function', function: { name: 'emit', arguments: JSON.stringify({ content: '{"ids":[3]}' }) } },
          ],
        },
      }],
    };
    expect(unpackJsonTaskReply(multiCalls)).toBe('{"ids":[3]}');

    const truncated = {
      choices: [{
        message: {
          tool_calls: [
            { id: 'c3', type: 'function', function: { name: 'emit', arguments: '{"think":"t","content":"{\\"ids\\":[2]}"' } },
          ],
        },
      }],
    };
    expect(unpackJsonTaskReply(truncated)).toBe('{"ids":[2]}');

    // Single non-wrapper schema key stays JSON object; single non-wrapper JSON string unwraps; empty wrapper -> null; array -> JSON array
    expect(unpackJsonTaskReply({
      choices: [{ message: { tool_calls: [{ id: 'c4', type: 'function', function: { name: 'emit', arguments: JSON.stringify({ decision: 'accept' }) } }] } }],
    })).toBe('{"decision":"accept"}');
    expect(unpackJsonTaskReply({
      choices: [{ message: { tool_calls: [{ id: 'c5', type: 'function', function: { name: 'emit', arguments: JSON.stringify({ custom_box: '{"ids":[9]}' }) } }] } }],
    })).toBe('{"ids":[9]}');
    expect(unpackJsonTaskReply({
      choices: [{ message: { tool_calls: [{ id: 'c6', type: 'function', function: { name: 'emit', arguments: JSON.stringify({ think: 'x', content: '   ' }) } }] } }],
    })).toBeNull();
    expect(unpackJsonTaskReply({
      choices: [{ message: { tool_calls: [{ id: 'c7', type: 'function', function: { name: 'emit', arguments: '[{"id":1}]' } }] } }],
    })).toBe('[{"id":1}]');
  });
});
