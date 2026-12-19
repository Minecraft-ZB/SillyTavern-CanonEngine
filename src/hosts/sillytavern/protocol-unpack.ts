// Multi-protocol LLM response parsing, SSE stream folding, usage normalization, and tool-call unpacking.
// Pure module: zero DOM/window/host globals, zero node:* imports, zero dynamic code execution.

export interface NormalizedToolCall {
  id?: string;
  name: string;
  rawArguments: unknown; // string or parsed object
}

export interface NormalizedUsage {
  input?: number;
  output?: number;
  reasoning?: number;
  cached?: number;
  finish?: string;
  model?: string;
}

/** Tool-call fields that carry model thinking rather than the visible reply or task JSON. */
const THINK_FIELDS = new Set([
  'think',
  'thinking',
  'thought',
  'thoughts',
  'reasoning',
  'reasoning_content',
  'analysis',
]);

/** Generic envelope fields commonly used by tool-based reply or JSON wrappers. */
const WRAPPER_FIELDS = new Set([
  'content',
  'json',
  'result',
  'output',
  'reply',
  'text',
  'response',
  'answer',
  'data',
  'payload',
  'story_scene',
  'body',
  'message',
]);

interface FoldedToolCall {
  id?: string;
  type: 'function';
  function: { name: string; arguments: string };
}

interface ResponsesCallAcc {
  id?: string;
  itemId?: string;
  outputIndex?: number;
  name: string;
  arguments: string;
  initialArguments: string;
  hasDelta: boolean;
  hasDone: boolean;
}

interface ClaudeToolBlock {
  index: number;
  id?: string;
  name: string;
  initialInput: unknown;
  partialJson: string;
}

function isPlainObject(v: unknown): v is Record<string, any> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function finiteNum(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function stringifyArgPiece(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v === undefined || v === null) return '';
  return JSON.stringify(v);
}

function extractOpenAiContentParts(content: unknown): { text: string; reasoning: string } {
  if (typeof content === 'string') return { text: content, reasoning: '' };
  if (!Array.isArray(content)) return { text: '', reasoning: '' };
  let text = '';
  let reasoning = '';
  for (const part of content) {
    if (typeof part === 'string') {
      text += part;
      continue;
    }
    if (!isPlainObject(part)) continue;
    const t = typeof part.type === 'string' ? part.type.toLowerCase() : '';
    if (t === 'thinking' || t === 'reasoning' || t === 'reasoning_text' || t === 'thought') {
      const r = typeof part.thinking === 'string'
        ? part.thinking
        : typeof part.reasoning === 'string'
          ? part.reasoning
          : typeof part.text === 'string'
            ? part.text
            : '';
      if (r) reasoning += r;
      continue;
    }
    if (t === 'redacted_thinking' || t === 'tool_use' || t === 'tool_call' || t === 'function_call') {
      continue;
    }
    if (!t || t === 'text' || t === 'output_text') {
      if (typeof part.text === 'string') text += part.text;
      else if (isPlainObject(part.text) && typeof part.text.value === 'string') text += part.text.value;
    }
  }
  return { text, reasoning };
}

function isGeminiChunkArray(parsed: unknown): parsed is Record<string, any>[] {
  return Array.isArray(parsed)
    && parsed.length > 0
    && parsed.some((item) => isPlainObject(item) && Array.isArray(item.candidates));
}

function buildGeminiUsage(meta: Record<string, any>): Record<string, any> | undefined {
  const promptTok = finiteNum(meta.promptTokenCount);
  const candTok = finiteNum(meta.candidatesTokenCount);
  const thoughtTok = finiteNum(meta.thoughtsTokenCount);
  const cachedTok = finiteNum(meta.cachedContentTokenCount);
  const outTok = candTok !== undefined || thoughtTok !== undefined
    ? (candTok ?? 0) + (thoughtTok ?? 0)
    : undefined;
  const out: Record<string, any> = {};
  if (promptTok !== undefined) out.prompt_tokens = promptTok;
  if (outTok !== undefined) out.completion_tokens = outTok;
  if (thoughtTok !== undefined) out.completion_tokens_details = { reasoning_tokens: thoughtTok };
  if (cachedTok !== undefined) {
    out.prompt_cache_hit_tokens = cachedTok;
    out.prompt_tokens_details = { cached_tokens: cachedTok };
  }
  return Object.keys(out).length ? out : undefined;
}

function foldGeminiFrames(frames: readonly Record<string, any>[]): any {
  let content = '';
  let reasoning = '';
  let finish: string | null = null;
  let id: string | undefined;
  let model: string | undefined;
  let usageMetadata: Record<string, any> | undefined;
  let cost: unknown;
  let unlid: unknown;
  const calls: FoldedToolCall[] = [];
  let seen = false;

  for (const o of frames) {
    if (!isPlainObject(o)) continue;
    if (o.error) return { error: o.error };
    const isGeminiFrame = Array.isArray(o.candidates) || (seen && isPlainObject(o.usageMetadata));
    if (!isGeminiFrame) continue;
    seen = true;
    if (typeof o.responseId === 'string' && !id) id = o.responseId;
    else if (typeof o.id === 'string' && !id) id = o.id;
    if (typeof o.modelVersion === 'string') model = o.modelVersion;
    else if (typeof o.model === 'string' && !model) model = o.model;
    if (isPlainObject(o.usageMetadata)) usageMetadata = o.usageMetadata;
    if (o.cost !== undefined) cost = o.cost;
    if (o.unlid !== undefined) unlid = o.unlid;
    const cand = Array.isArray(o.candidates) ? o.candidates[0] : undefined;
    if (!isPlainObject(cand)) continue;
    if (typeof cand.finishReason === 'string' && cand.finishReason) finish = cand.finishReason;
    const parts = Array.isArray(cand.content?.parts) ? cand.content.parts : [];
    for (const part of parts) {
      if (!isPlainObject(part)) continue;
      if (typeof part.text === 'string') {
        if (part.thought === true) reasoning += part.text;
        else content += part.text;
      }
      if (isPlainObject(part.functionCall)) {
        const fc = part.functionCall;
        const name = typeof fc.name === 'string' ? fc.name : '';
        const argsStr = typeof fc.args === 'string' ? fc.args : JSON.stringify(fc.args ?? {});
        const callId = typeof fc.id === 'string' && fc.id ? fc.id : `gemini_call_${calls.length}`;
        calls.push({ id: callId, type: 'function', function: { name, arguments: argsStr } });
      }
    }
  }

  if (!seen) return null;
  const message: Record<string, any> = { role: 'assistant', content };
  if (reasoning) message.reasoning_content = reasoning;
  if (calls.length) message.tool_calls = calls;
  const usage = usageMetadata ? buildGeminiUsage(usageMetadata) : undefined;
  return {
    id,
    object: 'chat.completion',
    model,
    choices: [{ index: 0, message, finish_reason: finish }],
    ...(usage ? { usage } : {}),
    ...(usageMetadata ? { usageMetadata } : {}),
    ...(cost !== undefined ? { cost } : {}),
    ...(unlid !== undefined ? { unlid } : {}),
  };
}

function extractResponsesOutputText(resp: Record<string, any>): string {
  if (typeof resp.output_text === 'string' && resp.output_text) return resp.output_text;
  if (!Array.isArray(resp.output)) return '';
  const chunks: string[] = [];
  for (const item of resp.output) {
    if (!isPlainObject(item) || item.type !== 'message') continue;
    const parts = Array.isArray(item.content) ? item.content : [];
    let itemText = '';
    for (const part of parts) {
      if (typeof part === 'string') {
        itemText += part;
        continue;
      }
      if (!isPlainObject(part)) continue;
      const t = typeof part.type === 'string' ? part.type.toLowerCase() : '';
      if ((t === 'output_text' || t === 'text') && typeof part.text === 'string') {
        itemText += part.text;
      }
    }
    if (itemText) chunks.push(itemText);
  }
  return chunks.join('\n');
}

function extractResponsesOutputReasoning(resp: Record<string, any>): string {
  if (!Array.isArray(resp.output)) return '';
  const blocks: string[] = [];
  for (const item of resp.output) {
    if (!isPlainObject(item) || item.type !== 'reasoning') continue;
    const parts: string[] = [];
    if (Array.isArray(item.content)) {
      let s = '';
      for (const p of item.content) {
        if (typeof p === 'string') s += p;
        else if (isPlainObject(p) && typeof p.text === 'string') s += p.text;
      }
      if (s.trim()) parts.push(s.trim());
    }
    if (Array.isArray(item.summary)) {
      let s = '';
      for (const p of item.summary) {
        if (typeof p === 'string') s += p;
        else if (isPlainObject(p) && typeof p.text === 'string') s += p.text;
      }
      if (s.trim() && !parts.includes(s.trim())) parts.push(s.trim());
    }
    if (typeof item.text === 'string' && item.text.trim() && !parts.includes(item.text.trim())) {
      parts.push(item.text.trim());
    }
    if (parts.length) blocks.push(parts.join('\n\n'));
  }
  return blocks.join('\n\n');
}

function buildResponsesUsage(raw: Record<string, any>): Record<string, any> {
  const inputTok = finiteNum(raw.input_tokens) ?? finiteNum(raw.prompt_tokens);
  const outputTok = finiteNum(raw.output_tokens) ?? finiteNum(raw.completion_tokens);
  const reasonTok = finiteNum(raw.output_tokens_details?.reasoning_tokens)
    ?? finiteNum(raw.completion_tokens_details?.reasoning_tokens);
  const cachedTok = finiteNum(raw.input_tokens_details?.cached_tokens)
    ?? finiteNum(raw.prompt_tokens_details?.cached_tokens);
  return {
    ...raw,
    ...(inputTok !== undefined ? { prompt_tokens: inputTok } : {}),
    ...(outputTok !== undefined ? { completion_tokens: outputTok } : {}),
    ...(cachedTok !== undefined
      ? {
          prompt_cache_hit_tokens: cachedTok,
          prompt_tokens_details: { ...(isPlainObject(raw.prompt_tokens_details) ? raw.prompt_tokens_details : {}), cached_tokens: cachedTok },
        }
      : {}),
    ...(reasonTok !== undefined
      ? {
          completion_tokens_details: { ...(isPlainObject(raw.completion_tokens_details) ? raw.completion_tokens_details : {}), reasoning_tokens: reasonTok },
        }
      : {}),
  };
}

/**
 * Folds an SSE event stream (OpenAI Chat, OpenAI Legacy function_call, OpenAI Responses API,
 * Google Gemini SSE / chunked JSON Array, or Anthropic Claude SSE) into one OpenAI-shaped
 * `chat.completion` object. Returns `null` for plain non-stream JSON objects or unrecognized frames.
 */
export function sseToCompletion(text: string): any {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;

  // Google Gemini chunked JSON array stream: [{"candidates":[...]}, ...]
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (isGeminiChunkArray(parsed)) return foldGeminiFrames(parsed);
    } catch {
      return null;
    }
    return null;
  }

  type Dialect = '' | 'openai' | 'responses' | 'gemini' | 'claude';
  let dialect: Dialect = '';
  let seen = false;
  let content = '';
  let reasoning = '';
  let finish: string | null = null;
  let id: any;
  let model: any;
  let usage: any;
  let cost: any;
  let unlid: any;

  // OpenAI Chat / legacy state
  const openaiCalls: FoldedToolCall[] = [];
  let legacyFnCall: { name: string; arguments: string } | null = null;

  // OpenAI Responses state
  const streamedTextKeys = new Set<string>();
  const streamedReasoningKeys = new Set<string>();
  const respCalls: ResponsesCallAcc[] = [];

  // Gemini SSE state
  const geminiFrames: Record<string, any>[] = [];

  // Claude SSE state
  const claudeThinkingBlocks = new Map<number, string>();
  const claudeToolBlocks: ClaudeToolBlock[] = [];
  let claudeNextIdx = 0;
  let claudeLastThinkingIdx = -1;
  let claudeInput: number | undefined;
  let claudeOutput: number | undefined;
  let claudeCacheRead: number | undefined;

  const findRespCall = (itemId?: unknown, callId?: unknown, outputIndex?: unknown): ResponsesCallAcc | undefined => {
    const sid = typeof itemId === 'string' && itemId ? itemId : undefined;
    const scid = typeof callId === 'string' && callId ? callId : undefined;
    const oidx = Number.isInteger(outputIndex) ? (outputIndex as number) : undefined;
    return respCalls.find((c) =>
      (sid && (c.itemId === sid || c.id === sid))
      || (scid && (c.id === scid || c.itemId === scid))
      || (oidx !== undefined && c.outputIndex === oidx),
    );
  };

  const textKeysFor = (o: Record<string, any>, prefix = ''): string[] => {
    const ci = o.content_index ?? o.summary_index ?? 0;
    const keys: string[] = [];
    if (typeof o.item_id === 'string' && o.item_id) keys.push(`${prefix}id:${o.item_id}:${ci}`);
    if (Number.isInteger(o.output_index)) keys.push(`${prefix}idx:${o.output_index}:${ci}`);
    if (!keys.length) keys.push(`${prefix}default:${ci}`);
    return keys;
  };

  let currentEvent = '';
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) {
      currentEvent = '';
      continue;
    }
    if (line.startsWith('event:')) {
      currentEvent = line.slice(6).trim();
      continue;
    }
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    const evHint = currentEvent;
    currentEvent = '';
    if (!data || data === '[DONE]') continue;

    let o: any;
    try { o = JSON.parse(data); } catch { continue; }
    if (!isPlainObject(o)) continue;

    const evType = typeof o.type === 'string' ? o.type : evHint;

    // Universal error frames
    if (o.error) return { error: o.error };
    if (evType === 'error') return { error: o };
    if (evType === 'response.failed') {
      return { error: o.response?.error ?? o.error ?? { message: 'response.failed' } };
    }

    // 1. OpenAI Responses API SSE
    if (evType.startsWith('response.')) {
      seen = true;
      dialect = 'responses';
      if (o.cost !== undefined) cost = o.cost;
      if (o.unlid !== undefined) unlid = o.unlid;
      if (evType === 'response.created' || evType === 'response.in_progress') {
        const r = isPlainObject(o.response) ? o.response : o;
        if (r.id !== undefined) id ??= r.id;
        if (r.model !== undefined) model ??= r.model;
      } else if (evType === 'response.output_text.delta') {
        if (typeof o.delta === 'string' && o.delta.length > 0) {
          content += o.delta;
          for (const k of textKeysFor(o)) streamedTextKeys.add(k);
        }
      } else if (evType === 'response.output_text.done') {
        const keys = textKeysFor(o);
        if (!keys.some((k) => streamedTextKeys.has(k)) && typeof o.text === 'string') {
          content += o.text;
          for (const k of keys) streamedTextKeys.add(k);
        }
      } else if (evType === 'response.reasoning_text.delta' || evType === 'response.reasoning_summary_text.delta') {
        if (typeof o.delta === 'string' && o.delta.length > 0) {
          reasoning += o.delta;
          const p = evType.includes('summary') ? 'sum:' : 'raw:';
          for (const k of textKeysFor(o, p)) streamedReasoningKeys.add(k);
        }
      } else if (evType === 'response.reasoning_text.done' || evType === 'response.reasoning_summary_text.done') {
        const p = evType.includes('summary') ? 'sum:' : 'raw:';
        const keys = textKeysFor(o, p);
        if (!keys.some((k) => streamedReasoningKeys.has(k)) && typeof o.text === 'string') {
          reasoning += o.text;
          for (const k of keys) streamedReasoningKeys.add(k);
        }
      } else if (evType === 'response.output_item.added') {
        const item = o.item;
        if (isPlainObject(item) && item.type === 'function_call') {
          let acc = findRespCall(item.id, item.call_id, o.output_index);
          if (!acc) {
            acc = {
              id: typeof item.call_id === 'string' && item.call_id ? item.call_id : (typeof item.id === 'string' ? item.id : undefined),
              itemId: typeof item.id === 'string' ? item.id : undefined,
              outputIndex: Number.isInteger(o.output_index) ? o.output_index : undefined,
              name: typeof item.name === 'string' ? item.name : '',
              arguments: '',
              initialArguments: stringifyArgPiece(item.arguments),
              hasDelta: false,
              hasDone: false,
            };
            respCalls.push(acc);
          } else {
            if (!acc.name && typeof item.name === 'string') acc.name = item.name;
            if (!acc.id && (item.call_id || item.id)) acc.id = item.call_id || item.id;
            if (!acc.initialArguments) acc.initialArguments = stringifyArgPiece(item.arguments);
          }
        }
      } else if (evType === 'response.function_call_arguments.delta') {
        let acc = findRespCall(o.item_id, o.call_id, o.output_index);
        if (!acc) {
          acc = {
            id: typeof o.call_id === 'string' ? o.call_id : (typeof o.item_id === 'string' ? o.item_id : undefined),
            itemId: typeof o.item_id === 'string' ? o.item_id : undefined,
            outputIndex: Number.isInteger(o.output_index) ? o.output_index : undefined,
            name: typeof o.name === 'string' ? o.name : '',
            arguments: '',
            initialArguments: '',
            hasDelta: false,
            hasDone: false,
          };
          respCalls.push(acc);
        }
        if (typeof o.delta === 'string' && o.delta.length > 0) {
          acc.arguments += o.delta;
          acc.hasDelta = true;
        }
      } else if (evType === 'response.function_call_arguments.done') {
        let acc = findRespCall(o.item_id, o.call_id, o.output_index);
        if (!acc) {
          acc = {
            id: typeof o.call_id === 'string' ? o.call_id : (typeof o.item_id === 'string' ? o.item_id : undefined),
            itemId: typeof o.item_id === 'string' ? o.item_id : undefined,
            outputIndex: Number.isInteger(o.output_index) ? o.output_index : undefined,
            name: typeof o.name === 'string' ? o.name : '',
            arguments: '',
            initialArguments: '',
            hasDelta: false,
            hasDone: false,
          };
          respCalls.push(acc);
        }
        if (!acc.name && typeof o.name === 'string') acc.name = o.name;
        if (!acc.hasDelta && o.arguments !== undefined) {
          acc.arguments = stringifyArgPiece(o.arguments);
          acc.hasDone = true;
        }
      } else if (evType === 'response.output_item.done') {
        const item = o.item;
        if (isPlainObject(item) && item.type === 'function_call') {
          let acc = findRespCall(item.id, item.call_id, o.output_index);
          if (!acc) {
            acc = {
              id: typeof item.call_id === 'string' && item.call_id ? item.call_id : (typeof item.id === 'string' ? item.id : undefined),
              itemId: typeof item.id === 'string' ? item.id : undefined,
              outputIndex: Number.isInteger(o.output_index) ? o.output_index : undefined,
              name: typeof item.name === 'string' ? item.name : '',
              arguments: stringifyArgPiece(item.arguments),
              initialArguments: '',
              hasDelta: false,
              hasDone: item.arguments !== undefined,
            };
            respCalls.push(acc);
          } else {
            if (!acc.name && typeof item.name === 'string') acc.name = item.name;
            if (!acc.id && (item.call_id || item.id)) acc.id = item.call_id || item.id;
            if (!acc.hasDelta && !acc.hasDone && item.arguments !== undefined) {
              acc.arguments = stringifyArgPiece(item.arguments);
              acc.hasDone = true;
            }
          }
        }
      } else if (evType === 'response.completed' || evType === 'response.incomplete') {
        const r = isPlainObject(o.response) ? o.response : o;
        if (r.id !== undefined) id ??= r.id;
        if (r.model !== undefined) model ??= r.model;
        if (isPlainObject(r.usage)) usage = buildResponsesUsage(r.usage);
        if (typeof r.incomplete_details?.reason === 'string' && r.incomplete_details.reason) {
          finish = r.incomplete_details.reason;
        } else if (typeof r.status === 'string' && r.status) {
          finish = r.status;
        } else if (evType === 'response.incomplete') {
          finish = 'incomplete';
        }
        if (!content && streamedTextKeys.size === 0) {
          const fallbackText = extractResponsesOutputText(r);
          if (fallbackText) content = fallbackText;
        }
        if (!reasoning && streamedReasoningKeys.size === 0) {
          const fallbackReasoning = extractResponsesOutputReasoning(r);
          if (fallbackReasoning) reasoning = fallbackReasoning;
        }
        if (Array.isArray(r.output)) {
          r.output.forEach((item: unknown, idx: number) => {
            if (!isPlainObject(item) || item.type !== 'function_call') return;
            const existing = findRespCall(item.id, item.call_id, idx);
            if (!existing) {
              respCalls.push({
                id: typeof item.call_id === 'string' && item.call_id ? item.call_id : (typeof item.id === 'string' ? item.id : undefined),
                itemId: typeof item.id === 'string' ? item.id : undefined,
                outputIndex: idx,
                name: typeof item.name === 'string' ? item.name : '',
                arguments: stringifyArgPiece(item.arguments),
                initialArguments: '',
                hasDelta: false,
                hasDone: true,
              });
            } else {
              if (!existing.name && typeof item.name === 'string') existing.name = item.name;
              if (!existing.id && (item.call_id || item.id)) existing.id = item.call_id || item.id;
              if (!existing.hasDelta && !existing.hasDone && !existing.arguments && item.arguments !== undefined) {
                existing.arguments = stringifyArgPiece(item.arguments);
                existing.hasDone = true;
              }
            }
          });
        }
      }
      continue;
    }

    // 2. Anthropic Claude Native SSE
    if (
      evType === 'message_start'
      || evType === 'content_block_start'
      || evType === 'content_block_delta'
      || evType === 'content_block_stop'
      || evType === 'message_delta'
      || evType === 'message_stop'
    ) {
      seen = true;
      dialect = 'claude';
      if (o.cost !== undefined) cost = o.cost;
      if (o.unlid !== undefined) unlid = o.unlid;
      if (evType === 'message_start') {
        const msg = isPlainObject(o.message) ? o.message : {};
        if (msg.id !== undefined) id ??= msg.id;
        if (msg.model !== undefined) model ??= msg.model;
        if (isPlainObject(msg.usage)) {
          const inp = finiteNum(msg.usage.input_tokens);
          const out = finiteNum(msg.usage.output_tokens);
          const cr = finiteNum(msg.usage.cache_read_input_tokens);
          if (inp !== undefined) claudeInput = inp;
          if (out !== undefined) claudeOutput = out;
          if (cr !== undefined) claudeCacheRead = cr;
        }
      } else if (evType === 'content_block_start') {
        const idx = Number.isInteger(o.index) ? o.index : claudeNextIdx++;
        if (idx >= claudeNextIdx) claudeNextIdx = idx + 1;
        const cb = isPlainObject(o.content_block) ? o.content_block : {};
        if (cb.type === 'text' && typeof cb.text === 'string' && cb.text) {
          content += cb.text;
        } else if (cb.type === 'thinking') {
          claudeThinkingBlocks.set(idx, typeof cb.thinking === 'string' ? cb.thinking : '');
          claudeLastThinkingIdx = idx;
        } else if (cb.type === 'tool_use') {
          claudeToolBlocks.push({
            index: idx,
            id: typeof cb.id === 'string' ? cb.id : undefined,
            name: typeof cb.name === 'string' ? cb.name : '',
            initialInput: cb.input,
            partialJson: '',
          });
        }
      } else if (evType === 'content_block_delta') {
        const idx = Number.isInteger(o.index) ? o.index : -1;
        const d = isPlainObject(o.delta) ? o.delta : {};
        if (d.type === 'text_delta' && typeof d.text === 'string') {
          content += d.text;
        } else if (d.type === 'thinking_delta' && typeof d.thinking === 'string') {
          const targetIdx = idx >= 0 ? idx : (claudeLastThinkingIdx >= 0 ? claudeLastThinkingIdx : claudeNextIdx++);
          claudeThinkingBlocks.set(targetIdx, (claudeThinkingBlocks.get(targetIdx) ?? '') + d.thinking);
          claudeLastThinkingIdx = targetIdx;
        } else if (d.type === 'input_json_delta' && typeof d.partial_json === 'string') {
          const tb = idx >= 0
            ? claudeToolBlocks.find((b) => b.index === idx) ?? claudeToolBlocks[claudeToolBlocks.length - 1]
            : claudeToolBlocks[claudeToolBlocks.length - 1];
          if (tb) tb.partialJson += d.partial_json;
        }
        // signature_delta is intentionally ignored
      } else if (evType === 'message_delta') {
        if (typeof o.delta?.stop_reason === 'string' && o.delta.stop_reason) {
          finish = o.delta.stop_reason;
        }
        if (isPlainObject(o.usage)) {
          const inp = finiteNum(o.usage.input_tokens);
          const out = finiteNum(o.usage.output_tokens);
          const cr = finiteNum(o.usage.cache_read_input_tokens);
          if (inp !== undefined) claudeInput = inp;
          if (out !== undefined) claudeOutput = out;
          if (cr !== undefined) claudeCacheRead = cr;
        }
      }
      continue;
    }

    // 3. Google Gemini Native SSE
    if (Array.isArray(o.candidates) || (dialect === 'gemini' && isPlainObject(o.usageMetadata))) {
      seen = true;
      dialect = 'gemini';
      geminiFrames.push(o);
      continue;
    }

    // 4. OpenAI Chat / Legacy function_call SSE
    const isOpenAiFrame = Array.isArray(o.choices)
      || (typeof o.object === 'string' && o.object.startsWith('chat.completion'))
      || (dialect === 'openai' && (isPlainObject(o.usage) || o.cost !== undefined || o.unlid !== undefined));
    if (!isOpenAiFrame) continue;

    seen = true;
    dialect = 'openai';
    id ??= o.id;
    model ??= o.model;
    if (o.usage) usage = o.usage;
    if (o.cost !== undefined) cost = o.cost; // Venice
    if (o.unlid !== undefined) unlid = o.unlid; // unlid
    const ch = o.choices?.[0];
    if (!isPlainObject(ch)) continue;
    const d = isPlainObject(ch.delta) ? ch.delta : isPlainObject(ch.message) ? ch.message : null;
    if (d) {
      if (typeof d.content === 'string') {
        content += d.content;
      } else if (Array.isArray(d.content)) {
        const parts = extractOpenAiContentParts(d.content);
        if (parts.text) content += parts.text;
        if (parts.reasoning) reasoning += parts.reasoning;
      }
      const r = d.reasoning_content ?? d.reasoning;
      if (typeof r === 'string') reasoning += r;
      if (Array.isArray(d.tool_calls)) {
        for (const tc of d.tool_calls) {
          if (!isPlainObject(tc)) continue;
          let idx: number;
          if (Number.isInteger(tc.index) && tc.index >= 0) {
            idx = tc.index;
          } else if (typeof tc.id === 'string' && tc.id) {
            const existing = openaiCalls.findIndex((x) => x?.id === tc.id);
            if (existing >= 0) {
              idx = existing;
            } else if (openaiCalls.length > 0 && !openaiCalls[openaiCalls.length - 1]?.id && !tc.function?.name) {
              idx = openaiCalls.length - 1;
            } else {
              idx = openaiCalls.length;
            }
          } else {
            idx = openaiCalls.length > 0 ? openaiCalls.length - 1 : 0;
          }
          const c = (openaiCalls[idx] ??= { type: 'function', function: { name: '', arguments: '' } });
          if (typeof tc.id === 'string' && tc.id) c.id = tc.id;
          if (typeof tc.function?.name === 'string' && tc.function.name) c.function.name += tc.function.name;
          if (tc.function?.arguments !== undefined && tc.function?.arguments !== null) {
            c.function.arguments += stringifyArgPiece(tc.function.arguments);
          }
        }
      }
      if (isPlainObject(d.function_call)) {
        legacyFnCall ??= { name: '', arguments: '' };
        if (typeof d.function_call.name === 'string' && d.function_call.name) {
          legacyFnCall.name += d.function_call.name;
        }
        if (d.function_call.arguments !== undefined && d.function_call.arguments !== null) {
          legacyFnCall.arguments += stringifyArgPiece(d.function_call.arguments);
        }
      }
    } else if (typeof ch.text === 'string') {
      content += ch.text;
    }
    if (ch.finish_reason) finish = ch.finish_reason;
  }

  if (!seen) return null;

  if (dialect === 'gemini') {
    return foldGeminiFrames(geminiFrames);
  }

  if (dialect === 'claude') {
    const thinkJoined = [...claudeThinkingBlocks.values()].filter((s) => s.length > 0).join('\n\n');
    const claudeCalls: FoldedToolCall[] = claudeToolBlocks.map((b) => {
      let argsStr = b.partialJson;
      if (!argsStr.trim() && isPlainObject(b.initialInput) && Object.keys(b.initialInput).length > 0) {
        argsStr = JSON.stringify(b.initialInput);
      }
      return {
        ...(b.id ? { id: b.id } : {}),
        type: 'function',
        function: { name: b.name, arguments: argsStr },
      };
    });
    const claudeUsage: Record<string, any> = {};
    if (claudeInput !== undefined) claudeUsage.prompt_tokens = claudeInput;
    if (claudeOutput !== undefined) claudeUsage.completion_tokens = claudeOutput;
    if (claudeCacheRead !== undefined) claudeUsage.prompt_cache_hit_tokens = claudeCacheRead;
    const message: Record<string, any> = { role: 'assistant', content };
    if (thinkJoined) message.reasoning_content = thinkJoined;
    if (claudeCalls.length) message.tool_calls = claudeCalls;
    return {
      id,
      object: 'chat.completion',
      model,
      choices: [{ index: 0, message, finish_reason: finish }],
      ...(Object.keys(claudeUsage).length ? { usage: claudeUsage } : {}),
      ...(cost !== undefined ? { cost } : {}),
      ...(unlid !== undefined ? { unlid } : {}),
    };
  }

  if (dialect === 'responses') {
    const foldedRespCalls: FoldedToolCall[] = respCalls.map((c) => ({
      ...(c.id ? { id: c.id } : {}),
      type: 'function',
      function: {
        name: c.name,
        arguments: c.hasDelta || c.hasDone ? c.arguments : c.initialArguments,
      },
    }));
    const message: Record<string, any> = { role: 'assistant', content };
    if (reasoning) message.reasoning_content = reasoning;
    if (foldedRespCalls.length) message.tool_calls = foldedRespCalls;
    return {
      id,
      object: 'chat.completion',
      model,
      choices: [{ index: 0, message, finish_reason: finish }],
      ...(usage ? { usage } : {}),
      ...(cost !== undefined ? { cost } : {}),
      ...(unlid !== undefined ? { unlid } : {}),
    };
  }

  // OpenAI Chat / Legacy
  const message: Record<string, any> = { role: 'assistant', content };
  if (reasoning) message.reasoning_content = reasoning;
  const filteredCalls = openaiCalls.filter(Boolean);
  if (filteredCalls.length) message.tool_calls = filteredCalls;
  else if (legacyFnCall) message.function_call = legacyFnCall;
  return {
    id,
    object: 'chat.completion',
    model,
    choices: [{ index: 0, message, finish_reason: finish }],
    ...(usage ? { usage } : {}),
    ...(cost !== undefined ? { cost } : {}),
    ...(unlid !== undefined ? { unlid } : {}),
  };
}

/**
 * Parses a raw HTTP response body (SSE stream, Gemini chunked JSON array, or plain JSON payload)
 * into a structured completion/response object, or `null` on invalid/unrecognized payloads.
 */
export function parseResponsePayload(rawText: string, contentType?: string): any {
  if (typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const isEventStream = typeof contentType === 'string' && /event-stream/i.test(contentType);
  const looksLikeSse = trimmed.startsWith('data:')
    || trimmed.startsWith('event:')
    || (trimmed.startsWith(':') && /\r?\ndata:/m.test(trimmed));

  if (isEventStream || looksLikeSse) {
    const folded = sseToCompletion(rawText);
    if (folded !== null) return folded;
    // Some gateways send plain JSON errors even with an event-stream Content-Type header.
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        return isGeminiChunkArray(parsed) ? foldGeminiFrames(parsed) : parsed;
      } catch {
        return null;
      }
    }
    return null;
  }

  try {
    const parsed = JSON.parse(trimmed);
    if (isGeminiChunkArray(parsed)) return foldGeminiFrames(parsed);
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Unifies token usage, finish reason, and model name across OpenAI Chat, OpenAI Responses,
 * Google Gemini, and Anthropic Claude payloads.
 */
export function extractUsage(data: any): NormalizedUsage {
  if (!isPlainObject(data)) return {};
  const src = isPlainObject(data.response) && !isPlainObject(data.usage) && !isPlainObject(data.usageMetadata)
    ? data.response
    : data;
  const u = isPlainObject(src.usage) ? src.usage : undefined;
  const gm = isPlainObject(src.usageMetadata) ? src.usageMetadata : undefined;

  const input = finiteNum(u?.prompt_tokens)
    ?? finiteNum(u?.input_tokens)
    ?? finiteNum(gm?.promptTokenCount);

  let output = finiteNum(u?.completion_tokens) ?? finiteNum(u?.output_tokens);
  if (output === undefined && gm) {
    const candTok = finiteNum(gm.candidatesTokenCount);
    const thoughtTok = finiteNum(gm.thoughtsTokenCount);
    if (candTok !== undefined || thoughtTok !== undefined) {
      output = (candTok ?? 0) + (thoughtTok ?? 0);
    }
  }

  const reasoning = finiteNum(u?.completion_tokens_details?.reasoning_tokens)
    ?? finiteNum(u?.output_tokens_details?.reasoning_tokens)
    ?? finiteNum(u?.reasoning_tokens)
    ?? finiteNum(gm?.thoughtsTokenCount);

  const cached = finiteNum(u?.prompt_cache_hit_tokens)
    ?? finiteNum(u?.prompt_tokens_details?.cached_tokens)
    ?? finiteNum(u?.input_tokens_details?.cached_tokens)
    ?? finiteNum(u?.cache_read_input_tokens)
    ?? finiteNum(gm?.cachedContentTokenCount);

  const finish = (typeof src.choices?.[0]?.finish_reason === 'string' && src.choices[0].finish_reason)
    || (typeof src.candidates?.[0]?.finishReason === 'string' && src.candidates[0].finishReason)
    || (typeof src.stop_reason === 'string' && src.stop_reason)
    || (typeof src.incomplete_details?.reason === 'string' && src.incomplete_details.reason)
    || (typeof src.status === 'string' && src.status)
    || undefined;

  const model = (typeof src.model === 'string' && src.model)
    || (typeof src.modelVersion === 'string' && src.modelVersion)
    || undefined;

  const out: NormalizedUsage = {};
  if (input !== undefined) out.input = input;
  if (output !== undefined) out.output = output;
  if (reasoning !== undefined) out.reasoning = reasoning;
  if (cached !== undefined) out.cached = cached;
  if (finish !== undefined) out.finish = finish;
  if (model !== undefined) out.model = model;
  return out;
}

/**
 * Extracts non-thinking visible text across OpenAI Chat, OpenAI Responses, Google Gemini,
 * Anthropic Claude, Text Completion, `{ content }` wrappers, and plain strings.
 */
export function extractVisibleText(data: any): string {
  if (data == null) return '';
  if (typeof data === 'string') return data;
  if (!isPlainObject(data)) return '';

  // OpenAI Chat / TextCompletion
  if (Array.isArray(data.choices) && isPlainObject(data.choices[0])) {
    const ch = data.choices[0];
    if (isPlainObject(ch.message) && ch.message.content != null) {
      const { text } = extractOpenAiContentParts(ch.message.content);
      if (text) return text;
    }
    if (isPlainObject(ch.delta) && ch.delta.content != null) {
      const { text } = extractOpenAiContentParts(ch.delta.content);
      if (text) return text;
    }
    if (typeof ch.text === 'string') return ch.text;
  }

  // OpenAI Responses API
  if (typeof data.output_text === 'string' && data.output_text) return data.output_text;
  if (Array.isArray(data.output)) {
    const t = extractResponsesOutputText(data);
    if (t) return t;
  }

  // Google Gemini
  if (Array.isArray(data.candidates) && Array.isArray(data.candidates[0]?.content?.parts)) {
    let text = '';
    for (const part of data.candidates[0].content.parts) {
      if (isPlainObject(part) && part.thought !== true && typeof part.text === 'string') {
        text += part.text;
      }
    }
    if (text) return text;
  }

  // Anthropic Claude
  if (Array.isArray(data.content)) {
    let text = '';
    for (const block of data.content) {
      if (isPlainObject(block) && block.type === 'text' && typeof block.text === 'string') {
        text += block.text;
      }
    }
    if (text) return text;
  }

  // Legacy text-completion results array
  if (Array.isArray(data.results) && typeof data.results[0]?.text === 'string') {
    return data.results[0].text;
  }

  // Simple wrappers
  if (typeof data.content === 'string') return data.content;
  if (isPlainObject(data.message) && data.message.content != null) {
    const { text } = extractOpenAiContentParts(data.message.content);
    if (text) return text;
  }
  if (typeof data.text === 'string') return data.text;

  return '';
}

/**
 * Extracts protocol-level reasoning/thinking text across OpenAI Chat, Google Gemini,
 * Anthropic Claude, and OpenAI Responses payloads.
 */
export function extractProtocolReasoning(data: any): string {
  if (!isPlainObject(data)) return '';

  // OpenAI Chat
  const chMsg = data.choices?.[0]?.message ?? data.choices?.[0]?.delta;
  if (isPlainObject(chMsg)) {
    if (typeof chMsg.reasoning_content === 'string' && chMsg.reasoning_content.trim()) {
      return chMsg.reasoning_content.trim();
    }
    if (typeof chMsg.reasoning === 'string' && chMsg.reasoning.trim()) {
      return chMsg.reasoning.trim();
    }
    if (Array.isArray(chMsg.content)) {
      const r = extractOpenAiContentParts(chMsg.content).reasoning.trim();
      if (r) return r;
    }
  }

  // Direct message object
  if (typeof data.reasoning_content === 'string' && data.reasoning_content.trim()) {
    return data.reasoning_content.trim();
  }
  if (typeof data.reasoning === 'string' && data.reasoning.trim()) {
    return data.reasoning.trim();
  }

  // Google Gemini
  if (Array.isArray(data.candidates?.[0]?.content?.parts)) {
    let thought = '';
    for (const part of data.candidates[0].content.parts) {
      if (isPlainObject(part) && part.thought === true && typeof part.text === 'string') {
        thought += part.text;
      }
    }
    if (thought.trim()) return thought.trim();
  }

  // Anthropic Claude
  if (Array.isArray(data.content)) {
    const blocks: string[] = [];
    for (const block of data.content) {
      if (!isPlainObject(block) || block.type !== 'thinking') continue;
      const s = typeof block.thinking === 'string' ? block.thinking : (typeof block.text === 'string' ? block.text : '');
      if (s.trim()) blocks.push(s.trim());
    }
    if (blocks.length) return blocks.join('\n\n');
  }

  // OpenAI Responses
  if (Array.isArray(data.output)) {
    const r = extractResponsesOutputReasoning(data).trim();
    if (r) return r;
  }

  return '';
}

/**
 * Extracts normalized tool/function calls from either a full provider response or a single message object.
 * Supports OpenAI `tool_calls[]`, OpenAI legacy `function_call`, OpenAI Responses `output[].function_call`,
 * Google Gemini `parts[].functionCall`, and Anthropic Claude `content[].tool_use`.
 */
export function extractProtocolCalls(dataOrMessage: any): NormalizedToolCall[] {
  if (!isPlainObject(dataOrMessage)) return [];
  const out: NormalizedToolCall[] = [];

  const push = (id: unknown, name: unknown, rawArguments: unknown) => {
    const normName = typeof name === 'string' ? name : '';
    if (!normName && rawArguments === undefined) return;
    const call: NormalizedToolCall = { name: normName, rawArguments };
    if (typeof id === 'string' && id) call.id = id;
    out.push(call);
  };

  // 1. OpenAI tool_calls[]
  const tcList = Array.isArray(dataOrMessage.tool_calls)
    ? dataOrMessage.tool_calls
    : Array.isArray(dataOrMessage.message?.tool_calls)
      ? dataOrMessage.message.tool_calls
      : Array.isArray(dataOrMessage.choices?.[0]?.message?.tool_calls)
        ? dataOrMessage.choices[0].message.tool_calls
        : null;
  if (tcList) {
    for (const tc of tcList) {
      if (!isPlainObject(tc)) continue;
      const fn = isPlainObject(tc.function) ? tc.function : tc;
      const rawArgs = fn.arguments !== undefined
        ? fn.arguments
        : (tc.input !== undefined ? tc.input : tc.args);
      push(tc.id ?? tc.call_id, fn.name, rawArgs);
    }
  }

  // 2. OpenAI legacy function_call
  if (!out.length) {
    const legacyFc = isPlainObject(dataOrMessage.function_call)
      ? dataOrMessage.function_call
      : isPlainObject(dataOrMessage.message?.function_call)
        ? dataOrMessage.message.function_call
        : isPlainObject(dataOrMessage.choices?.[0]?.message?.function_call)
          ? dataOrMessage.choices[0].message.function_call
          : null;
    if (legacyFc) {
      push(undefined, legacyFc.name, legacyFc.arguments);
    }
  }

  // 3. OpenAI Responses output[].function_call
  const respOutput = Array.isArray(dataOrMessage.output)
    ? dataOrMessage.output
    : Array.isArray(dataOrMessage.response?.output)
      ? dataOrMessage.response.output
      : null;
  if (respOutput) {
    for (const item of respOutput) {
      if (isPlainObject(item) && item.type === 'function_call') {
        push(item.call_id ?? item.id, item.name, item.arguments);
      }
    }
  }

  // 4. Google Gemini candidates[0].content.parts[].functionCall (or direct parts[])
  const parts = Array.isArray(dataOrMessage.candidates?.[0]?.content?.parts)
    ? dataOrMessage.candidates[0].content.parts
    : Array.isArray(dataOrMessage.parts)
      ? dataOrMessage.parts
      : null;
  if (parts) {
    for (const part of parts) {
      if (isPlainObject(part) && isPlainObject(part.functionCall)) {
        push(part.functionCall.id, part.functionCall.name, part.functionCall.args);
      }
    }
  }

  // 5. Anthropic Claude content[].tool_use or OpenAI-style message.content[].tool_use
  if (!out.length) {
    const contentArr = Array.isArray(dataOrMessage.content)
      ? dataOrMessage.content
      : Array.isArray(dataOrMessage.message?.content)
        ? dataOrMessage.message.content
        : Array.isArray(dataOrMessage.choices?.[0]?.message?.content)
          ? dataOrMessage.choices[0].message.content
          : null;
    if (contentArr) {
      for (const block of contentArr) {
        if (isPlainObject(block) && block.type === 'tool_use') {
          push(block.id, block.name, block.input);
        }
      }
    }
  }

  return out;
}

const PAIRED_THINK_RE = /<(think|thought|thinking)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
const LEADING_UNCLOSED_THINK_RE = /^\s*<(think|thought|thinking)\b[^>]*>([\s\S]*)$/i;

/**
 * Strips paired `<think>...</think>`, `<thought>...</thought>`, and `<thinking>...</thinking>` blocks
 * (case-insensitive) plus any unclosed leading thinking tag, returning visible text and collected reasoning.
 */
export function stripInlineThinking(text: string): { text: string; reasoning: string } {
  if (typeof text !== 'string' || !text) return { text: '', reasoning: '' };
  const reasons: string[] = [];
  let stripped = text.replace(PAIRED_THINK_RE, (_m, _tag: string, inner: string) => {
    const t = inner.trim();
    if (t) reasons.push(t);
    return '';
  });
  const unclosed = LEADING_UNCLOSED_THINK_RE.exec(stripped);
  if (unclosed) {
    const t = unclosed[2].trim();
    if (t) reasons.push(t);
    stripped = '';
  }
  return { text: stripped.trim(), reasoning: reasons.join('\n\n') };
}

function unescapeJsonFragment(s: string): string {
  try {
    return JSON.parse(`"${s}"`) as string;
  } catch {
    return s.replace(/\\n/g, '\n').replace(/\\"/g, '"');
  }
}

function recoverTruncatedStringFields(raw: string): Record<string, string> {
  const args: Record<string, string> = {};
  for (const m of raw.matchAll(/"([^"\\]+)"\s*:\s*"((?:\\.|[^"\\])*)/g)) {
    args[m[1]] = unescapeJsonFragment(m[2].replace(/\\$/, ''));
  }
  return args;
}

/**
 * Extracts a story reply emitted via tool/function calls across all supported protocols.
 * Preserves field ordering, tag wrapping for multi-field replies, thinking separation,
 * single-field unwrapping, and truncated JSON recovery. Returns `null` if no non-thinking text exists.
 */
export function toolCallReply(dataOrMessage: any): { text: string; reasoning: string } | null {
  const calls = extractProtocolCalls(dataOrMessage);
  const text: [string, string][] = [];
  const think: string[] = [];

  for (const c of calls) {
    const raw = c.rawArguments;
    let args: any = raw;
    if (typeof raw === 'string') {
      try {
        args = JSON.parse(raw);
      } catch {
        args = recoverTruncatedStringFields(raw);
      }
    }
    if (typeof args === 'string') {
      if (args.trim()) text.push(['', args]);
      continue;
    }
    if (Array.isArray(args)) {
      const s = args.every((x) => typeof x === 'string') ? args.join('\n') : JSON.stringify(args, null, 2);
      if (s.trim()) text.push(['', s.trim()]);
      continue;
    }
    if (!isPlainObject(args)) continue;
    for (const [k, v] of Object.entries(args)) {
      const s = typeof v === 'string'
        ? v
        : Array.isArray(v) && v.every((x) => typeof x === 'string')
          ? v.join('\n')
          : v == null
            ? ''
            : JSON.stringify(v, null, 2);
      if (!s.trim()) continue;
      if (THINK_FIELDS.has(k.toLowerCase())) think.push(s.trim());
      else text.push([k, s.trim()]);
    }
  }

  if (!text.length) return null;
  const tagged = (k: string, s: string) => (!k || s.startsWith(`<${k}`) ? s : `<${k}>\n${s}\n</${k}>`);
  return {
    text: text.length === 1 ? text[0][1] : text.map(([k, s]) => tagged(k, s)).join('\n\n'),
    reasoning: think.join('\n\n'),
  };
}

function mergeReasoning(...parts: Array<string | null | undefined>): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const t = typeof p === 'string' ? p.trim() : '';
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out.join('\n\n');
}

/**
 * Unpacks a story draft reply with anti-double-unpacking and `<think>`-only content recovery.
 * Never unpacks tool calls when the host/upstream already delivered visible text.
 */
export function unpackDraftReply(
  data: any,
  hostText: string,
  stripReasoning?: (s: string) => { text: string; reasoning: string },
): { text: string; reasoning: string; fromTool: boolean } {
  const strip = stripReasoning ?? stripInlineThinking;
  const protoReasoning = extractProtocolReasoning(data);
  const hostStripped = strip(typeof hostText === 'string' ? hostText : '');

  if (hostStripped.text.trim()) {
    return {
      text: hostStripped.text,
      reasoning: mergeReasoning(protoReasoning, hostStripped.reasoning),
      fromTool: false,
    };
  }

  const rawVisible = extractVisibleText(data);
  const dataStripped = rawVisible ? strip(rawVisible) : { text: '', reasoning: '' };
  if (dataStripped.text.trim()) {
    return {
      text: dataStripped.text,
      reasoning: mergeReasoning(protoReasoning, hostStripped.reasoning, dataStripped.reasoning),
      fromTool: false,
    };
  }

  const viaTool = toolCallReply(data);
  if (viaTool) {
    const toolStripped = strip(viaTool.text);
    if (toolStripped.text.trim()) {
      return {
        text: toolStripped.text,
        reasoning: mergeReasoning(
          protoReasoning,
          hostStripped.reasoning,
          dataStripped.reasoning,
          viaTool.reasoning,
          toolStripped.reasoning,
        ),
        fromTool: true,
      };
    }
    return {
      text: '',
      reasoning: mergeReasoning(
        protoReasoning,
        hostStripped.reasoning,
        dataStripped.reasoning,
        viaTool.reasoning,
        toolStripped.reasoning,
      ),
      fromTool: false,
    };
  }

  return {
    text: '',
    reasoning: mergeReasoning(protoReasoning, hostStripped.reasoning, dataStripped.reasoning),
    fromTool: false,
  };
}

function extractBalancedJsonObject(str: string): string | null {
  for (let i = 0; i < str.length; i++) {
    if (str[i] !== '{') continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let j = i; j < str.length; j++) {
      const ch = str[j];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const slice = str.slice(i, j + 1);
          try {
            const parsed = JSON.parse(slice);
            if (isPlainObject(parsed)) return slice;
          } catch {
            // Keep scanning for a valid JSON object
          }
          break;
        }
      }
    }
  }
  return null;
}

function containsParseableJsonObject(str: string): boolean {
  const clean = stripInlineThinking(str).text;
  return clean.length > 0 && extractBalancedJsonObject(clean) !== null;
}

function looksLikeJsonValueString(str: string): boolean {
  const clean = stripInlineThinking(str).text.trim();
  if (!clean) return false;
  if (extractBalancedJsonObject(clean) !== null) return true;
  const unfenced = clean.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  if (unfenced.startsWith('[') && unfenced.endsWith(']')) {
    try {
      return Array.isArray(JSON.parse(unfenced));
    } catch {
      return false;
    }
  }
  return false;
}

function unpackSingleCallForJson(
  rawArguments: unknown,
  opts?: { keepKeys?: ReadonlySet<string> },
): string | null {
  if (rawArguments == null) return null;

  let args: unknown = rawArguments;
  if (typeof rawArguments === 'string') {
    const raw = rawArguments.trim();
    if (!raw) return null;
    try {
      args = JSON.parse(raw);
    } catch {
      const balanced = extractBalancedJsonObject(raw);
      if (balanced) {
        try { args = JSON.parse(balanced); } catch { args = null; }
      } else {
        const recovered = recoverTruncatedStringFields(raw);
        if (Object.keys(recovered).length > 0) {
          args = recovered;
        } else if (!raw.startsWith('{')) {
          args = raw;
        } else {
          return null;
        }
      }
    }
  }

  if (typeof args === 'string') {
    const t = args.trim();
    return t || null;
  }
  if (Array.isArray(args)) {
    return JSON.stringify(args);
  }
  if (!isPlainObject(args)) return null;

  const keepKeys = opts?.keepKeys;
  const remaining = Object.entries(args).filter(
    ([k]) => !(THINK_FIELDS.has(k.toLowerCase()) && !keepKeys?.has(k)),
  );
  if (remaining.length === 0) return null;

  if (remaining.length === 1) {
    const [k, v] = remaining[0];
    const isWrap = WRAPPER_FIELDS.has(k.toLowerCase());
    if (typeof v === 'string' && (isWrap || looksLikeJsonValueString(v))) {
      return v.trim() || null;
    }
    if (isPlainObject(v) && isWrap) {
      return JSON.stringify(v);
    }
    return JSON.stringify(Object.fromEntries(remaining));
  }

  for (const [k, v] of remaining) {
    if (!WRAPPER_FIELDS.has(k.toLowerCase())) continue;
    if (typeof v === 'string' && containsParseableJsonObject(v)) return v.trim();
    if (isPlainObject(v) && Object.keys(v).length > 0) return JSON.stringify(v);
  }
  return JSON.stringify(Object.fromEntries(remaining));
}

/**
 * Extracts a background task's JSON (or refusal text) when the model responded through tool calls.
 * Strips generic thinking fields unless explicitly listed in `opts.keepKeys`, unwraps generic
 * wrapper envelopes, and prefers the first call containing a parseable JSON object.
 */
export function unpackJsonTaskReply(
  data: any,
  opts?: { keepKeys?: ReadonlySet<string> },
): string | null {
  const calls = extractProtocolCalls(data);
  let firstNonNull: string | null = null;
  for (const call of calls) {
    const unpacked = unpackSingleCallForJson(call.rawArguments, opts);
    if (unpacked === null) continue;
    if (firstNonNull === null) firstNonNull = unpacked;
    if (containsParseableJsonObject(unpacked)) return unpacked;
  }
  return firstNonNull;
}
