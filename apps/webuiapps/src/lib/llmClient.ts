/**
 * Minimal LLM API Client
 * Supports OpenAI-compatible / Anthropic-compatible formats
 */

import type { LLMConfig, LLMProvider } from './llmModels';
import { loadModelParams, mergeModelParams } from './backend/modelParams';
import { fetchRunning } from './backend/llamaswapClient';

import { logger } from './logger';
import { loadPersistedConfig, savePersistedConfig } from './configPersistence';

const CONFIG_KEY = 'webuiapps-llm-config';

/** Broadcast when the selected model changes outside the chat settings modal. */
export const LLM_CONFIG_CHANGED_EVENT = 'openroom-llm-config-changed';

export async function loadConfig(): Promise<LLMConfig | null> {
  try {
    const persisted = await loadPersistedConfig();
    if (persisted?.llm) {
      localStorage.setItem(CONFIG_KEY, JSON.stringify(persisted.llm));
      return persisted.llm;
    }
  } catch {
    // API not available (production / network error)
  }

  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function saveConfig(
  config: LLMConfig,
  imageGenConfig?: import('./imageGenClient').ImageGenConfig | null,
): Promise<void> {
  localStorage.setItem(CONFIG_KEY, JSON.stringify(config));

  const persisted: import('./configPersistence').PersistedConfig = {
    llm: config,
  };
  if (imageGenConfig) {
    persisted.imageGen = imageGenConfig;
  }

  await savePersistedConfig(persisted);
}

export function loadConfigSync(): LLMConfig | null {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function sameEndpoint(a: string, b: string): boolean {
  const normalize = (value: string): string => {
    try {
      const url = new URL(value);
      const host = url.hostname === 'localhost' ? '127.0.0.1' : url.hostname;
      const port = url.port || (url.protocol === 'https:' ? '443' : '80');
      return `${host}:${port}`;
    } catch {
      return '';
    }
  };
  const left = normalize(a);
  return left !== '' && left === normalize(b);
}

/** True when the configured llama.cpp base URL is the llama-swap instance the app manages. */
async function isLlamaSwapEndpoint(baseUrl: string): Promise<boolean> {
  try {
    const res = await fetch('/api/health');
    if (!res.ok) return false;
    const data = (await res.json()) as { llamaSwapUrl?: unknown };
    return typeof data.llamaSwapUrl === 'string' && sameEndpoint(data.llamaSwapUrl, baseUrl);
  } catch {
    return false;
  }
}

/** Persist a llama-swap model selection and let other windows (chat, settings) follow it. */
export async function updateSelectedModel(model: string): Promise<LLMConfig | null> {
  const current = await loadConfig();
  if (!current || current.provider !== 'llama.cpp' || current.model === model) return current;
  const persisted = await loadPersistedConfig();
  const next: LLMConfig = { ...current, model };
  await saveConfig(next, persisted?.imageGen ?? null);
  try {
    window.dispatchEvent(new CustomEvent(LLM_CONFIG_CHANGED_EVENT, { detail: next }));
  } catch {
    // non-browser context
  }
  return next;
}

/**
 * On page load the selected model should be the model llama-swap already has
 * loaded, so the first chat request does not unload it. When nothing is loaded
 * the saved selection is kept, and llama-swap loads it on the first request.
 */
export async function syncSelectedModelWithRunning(
  current?: LLMConfig | null,
): Promise<LLMConfig | null> {
  const config = current ?? (await loadConfig());
  if (!config || config.provider !== 'llama.cpp') return config;
  if (!(await isLlamaSwapEndpoint(config.baseUrl))) return config;
  try {
    const running = await fetchRunning();
    const live = running.find((r) => r.state === 'ready') ?? running[0];
    if (!live || live.model === config.model) return config;
    return await updateSelectedModel(live.model);
  } catch {
    return config;
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** Optional attached image (data URL or http(s) URL) sent as a multimodal vision part. */
  imageUrl?: string;
  tool_call_id?: string;
  tool_calls?: ToolCall[];
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface ToolDef {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, unknown>;
      required: string[];
    };
  };
}

interface LLMResponse {
  content: string;
  toolCalls: ToolCall[];
  reasoning?: string;
}

interface InlineToolParseResult {
  content: string;
  toolCalls: ToolCall[];
}

const REASONING_BLOCK_PATTERNS: RegExp[] = [
  /<think\b[^>]*>([\s\S]*?)<\/think>/gi,
  /<thinking\b[^>]*>([\s\S]*?)<\/thinking>/gi,
  /<reasoning\b[^>]*>([\s\S]*?)<\/reasoning>/gi,
  /<\|channel\|?>\s*thought\s*([\s\S]*?)<\|?\/?channel\|?>/gi,
  /<\|(?:thought|thinking|reasoning)\|>([\s\S]*?)<\|end_of_(?:thought|thinking|reasoning)\|>/gi,
  /<start_of_turn>thought\s*([\s\S]*?)<end_of_turn>/gi,
];

function stripThinkTags(content: string): string {
  let out = content;
  for (const re of REASONING_BLOCK_PATTERNS) {
    out = out.replace(re, '');
  }
  out = out
    .replace(/<\/?think\b[^>]*>/gi, '')
    .replace(/<\|channel\|?>\s*thought\s*/gi, '')
    .replace(/<\|?\/?channel\|?>/gi, '');
  return out === content ? content : out.trim();
}

function extractThinkText(content: string): string {
  const parts: string[] = [];
  for (const re of REASONING_BLOCK_PATTERNS) {
    re.lastIndex = 0;
    for (const m of content.matchAll(re)) {
      const text = (m[1] || '').trim();
      if (text) parts.push(text);
    }
  }
  return parts.join('\n\n');
}

function extractReasoningField(choice: unknown): string {
  if (!choice || typeof choice !== 'object') return '';
  const c = choice as Record<string, unknown>;
  const v = c.reasoning_content ?? c.reasoning ?? c.thinking;
  if (typeof v === 'string') return v.trim();
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.text === 'string') return o.text.trim();
    if (typeof o.content === 'string') return o.content.trim();
  }
  return '';
}

function parseInlineArgValue(rawValue: string): unknown {
  const trimmed = rawValue.trim();
  if (!trimmed) return '';
  try {
    return JSON.parse(trimmed);
  } catch {
    return trimmed;
  }
}

function extractInlineToolCalls(rawContent: string): InlineToolParseResult {
  const content = stripThinkTags(rawContent);
  if (!content.includes('<arg_key>') || !content.includes('<arg_value>')) {
    return { content, toolCalls: [] };
  }

  const blockRegex = /(?:<tool_call>\s*|\()([a-zA-Z0-9_.-]+)\s*([\s\S]*?)<\/tool_call>/g;
  const toolCalls: ToolCall[] = [];
  let cleanedContent = content;
  let matchIndex = 0;

  for (const match of content.matchAll(blockRegex)) {
    const toolName = match[1]?.trim();
    const body = match[2] ?? '';
    if (!toolName) continue;

    const args: Record<string, unknown> = {};
    const pairRegex =
      /<arg_key>\s*([\s\S]*?)\s*<\/arg_key>\s*<arg_value>\s*([\s\S]*?)\s*<\/arg_value>/g;

    for (const pair of body.matchAll(pairRegex)) {
      const key = pair[1]?.trim();
      if (!key) continue;
      args[key] = parseInlineArgValue(pair[2] ?? '');
    }

    if (Object.keys(args).length === 0) continue;

    toolCalls.push({
      id: `inline_tool_${matchIndex++}`,
      type: 'function',
      function: {
        name: toolName,
        arguments: JSON.stringify(args),
      },
    });
    cleanedContent = cleanedContent.replace(match[0], '');
  }

  return {
    content: cleanedContent.trim(),
    toolCalls,
  };
}

function hasVersionSuffix(url: string): boolean {
  return /\/v\d+\/?$/.test(url);
}

function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

function getOpenAICompletionsPath(baseUrl: string): string {
  return hasVersionSuffix(baseUrl) ? 'chat/completions' : 'v1/chat/completions';
}

function getAnthropicMessagesPath(baseUrl: string): string {
  return hasVersionSuffix(baseUrl) ? 'messages' : 'v1/messages';
}

function parseCustomHeaders(raw?: string): Record<string, string> {
  if (!raw) return {};
  const headers: Record<string, string> = {};
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf(':');
    if (idx > 0) {
      const key = trimmed.slice(0, idx).trim().toLowerCase();
      const val = trimmed.slice(idx + 1).trim();
      headers[`x-custom-${key}`] = val;
    }
  }
  return headers;
}

export interface ChatOptions {
  /** Ask the model not to emit reasoning (e.g. llama.cpp `reasoning_effort: no_think`). */
  disableThinking?: boolean;
  /** Character-specific sampling overrides, applied after model params. */
  requestOverrides?: Record<string, unknown>;
}

/**
 * Value accepted by providers whose chat templates understand llama.cpp-style
 * effort hints. Other OpenAI-compatible servers (TabbyAPI, vLLM, OpenAI)
 * reject unknown reasoning_effort values with a 400, so the field is omitted
 * unless the model's saved params set it explicitly.
 */
function defaultReasoningEffort(provider: LLMProvider, modelId: string): string | undefined {
  if (/glm/.test(modelId)) return undefined;
  if (provider === 'llama.cpp') return 'no_think';
  if (provider === 'deepseek') return 'low';
  return undefined;
}

export async function chat(
  messages: ChatMessage[],
  tools: ToolDef[],
  config: LLMConfig,
  signal?: AbortSignal,
  options: ChatOptions = {},
): Promise<LLMResponse> {
  logger.info(
    'LLM',
    'chat() called, provider:',
    config.provider,
    'model:',
    config.model,
    'messages:',
    messages.length,
  );
  if (config.provider === 'anthropic' || config.provider === 'minimax') {
    return chatAnthropic(messages, tools, config, signal);
  }
  return chatOpenAI(messages, tools, config, signal, options);
}

function parseModelListPayload(data: unknown): string[] {
  let raw: unknown = data;
  if (!Array.isArray(data) && data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    raw = obj.data ?? obj.models ?? obj.items ?? [];
  }
  if (!Array.isArray(raw)) return [];

  const ids = raw
    .map((m) =>
      typeof m === 'string'
        ? m
        : ((m as Record<string, unknown>)?.id ?? (m as Record<string, unknown>)?.name),
    )
    .filter((id): id is string => typeof id === 'string' && id.length > 0);

  return Array.from(new Set(ids)).sort();
}

/**
 * Fetch the model list from an OpenAI-compatible (or Anthropic-compatible)
 * endpoint. Returns sorted, de-duplicated ids. Throws on a non-OK response.
 */
export async function fetchAvailableModels(config: LLMConfig): Promise<string[]> {
  const baseUrl = (config.baseUrl || '').trim().replace(/\/+$/, '');
  if (!baseUrl) return [];

  const isAnthropic = config.provider === 'anthropic' || config.provider === 'minimax';
  const buildHeaders = (targetUrl: string): Record<string, string> => {
    const headers: Record<string, string> = {
      'X-LLM-Target-URL': targetUrl,
      ...parseCustomHeaders(config.customHeaders),
    };
    if (isAnthropic) {
      headers['anthropic-version'] = '2023-06-01';
      if (config.apiKey.trim()) headers['x-api-key'] = config.apiKey;
    } else if (config.apiKey.trim()) {
      headers.Authorization = `Bearer ${config.apiKey}`;
    }
    return headers;
  };

  const modelsPath = hasVersionSuffix(baseUrl) ? 'models' : 'v1/models';
  const targetUrl = joinUrl(baseUrl, modelsPath);
  const res = await fetch('/api/llm-proxy', { method: 'GET', headers: buildHeaders(targetUrl) });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Model list error ${res.status}: ${text}`.slice(0, 300));
  }

  const ids = parseModelListPayload((await res.json()) as unknown);
  if (ids.length > 0 || isAnthropic) return ids;

  // Fallback for TabbyAPI when no model is loaded yet (/v1/models is empty, /v1/model/list lists disk models)
  const tabbyPath = hasVersionSuffix(baseUrl) ? 'model/list' : 'v1/model/list';
  try {
    const fallbackRes = await fetch('/api/llm-proxy', {
      method: 'GET',
      headers: buildHeaders(joinUrl(baseUrl, tabbyPath)),
    });
    if (fallbackRes.ok) {
      return parseModelListPayload((await fallbackRes.json()) as unknown);
    }
  } catch {
    // ignore fallback errors
  }
  return ids;
}

/**
 * Retry transient upstream failures (model loading/unloading on llama-swap, gateway errors).
 * A 503 usually means the model is being swapped; retrying gives it time to come up.
 */
async function fetchWithRetry(
  url: string,
  init: RequestInit,
  signal?: AbortSignal,
  attempts = 4,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    try {
      const res = await fetch(url, init);
      if (res.ok || ![502, 503, 504].includes(res.status)) return res;
      lastError = res;
    } catch (err) {
      if (signal?.aborted) throw err;
      lastError = err;
    }
    if (attempt < attempts - 1) {
      const delay = 1500 * (attempt + 1);
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        };
        const timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, delay);
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
  }
  if (lastError instanceof Response) return lastError;
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function chatOpenAI(
  messages: ChatMessage[],
  tools: ToolDef[],
  config: LLMConfig,
  signal?: AbortSignal,
  options: ChatOptions = {},
): Promise<LLMResponse> {
  const wireMessages = messages.map((m) => {
    if (m.role === 'user' && m.imageUrl) {
      const parts: Array<Record<string, unknown>> = [];
      if (m.content) parts.push({ type: 'text', text: m.content });
      parts.push({ type: 'image_url', image_url: { url: m.imageUrl } });
      return { role: 'user', content: parts };
    }
    if ('imageUrl' in m) {
      const copy = { ...m };
      delete copy.imageUrl;
      return copy;
    }
    return m;
  });
  const params = await loadModelParams(config.model);
  const body = mergeModelParams<Record<string, unknown>>(
    { model: config.model, messages: wireMessages },
    params,
  );
  if (options.disableThinking) {
    // A per-model value wins; otherwise only send the family default to
    // servers whose templates understand it. llama.cpp wants no_think,
    // DeepSeek wants low/medium/high, GLM rejects the field.
    if (params.reasoning_effort !== undefined) {
      body.reasoning_effort = params.reasoning_effort;
    } else {
      const effort = defaultReasoningEffort(config.provider, config.model.toLowerCase());
      if (effort !== undefined) body.reasoning_effort = effort;
    }
  }
  if (options.requestOverrides) {
    for (const [key, value] of Object.entries(options.requestOverrides)) {
      if (key === 'model' || key === 'messages' || key === 'stream') continue;
      body[key] = value;
    }
  }
  if (tools.length > 0) {
    body.tools = tools;
  }

  const targetUrl = joinUrl(config.baseUrl, getOpenAICompletionsPath(config.baseUrl));
  const toolNames = Array.isArray(tools) ? tools.map((t) => t.function?.name).filter(Boolean) : [];
  logger.info('ToolLog', 'LLM Request: toolCount=', tools.length, 'toolNames=', toolNames);
  logger.info('LLM', 'Request:', {
    targetUrl,
    model: config.model,
    messageCount: messages.length,
    toolCount: tools.length,
  });
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-LLM-Target-URL': targetUrl,
    ...parseCustomHeaders(config.customHeaders),
  };
  if (config.apiKey.trim()) {
    headers.Authorization = `Bearer ${config.apiKey}`;
  }
  const res = await fetchWithRetry(
    '/api/llm-proxy',
    {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    },
    signal,
  );

  logger.info('LLM', 'Response status:', res.status);
  const text = await res.text();
  logger.info('LLM', 'Response body:', text.slice(0, 500));

  if (!res.ok) {
    throw new Error(`LLM API error ${res.status}: ${text}`);
  }

  const data = JSON.parse(text);
  const choice = data.choices?.[0]?.message;
  const rawContent = choice?.content || '';
  const parsedInline = extractInlineToolCalls(rawContent);
  const toolCalls = choice?.tool_calls?.length ? choice.tool_calls : parsedInline.toolCalls;
  const reasoning =
    [extractReasoningField(choice), extractThinkText(rawContent)].filter(Boolean).join('\n\n') ||
    undefined;
  const calledNames = toolCalls
    .map((tc: { function?: { name?: string } }) => tc.function?.name)
    .filter(Boolean);
  logger.info(
    'ToolLog',
    'LLM Response: toolCalls count=',
    toolCalls.length,
    'calledNames=',
    calledNames,
  );
  return {
    content: choice?.tool_calls?.length ? stripThinkTags(rawContent) : parsedInline.content,
    toolCalls,
    ...(reasoning ? { reasoning } : {}),
  };
}

/**
 * Raw text completion (with seamless chat-prefill fallback). Used by "Continue"
 * so the model appends cleanly to an existing assistant message instead of
 * starting a brand-new turn.
 */
export async function completeText(
  messages: ChatMessage[],
  config: LLMConfig,
  signal?: AbortSignal,
  maxTokens = 256,
  requestOverrides?: Record<string, unknown>,
  options?: { characterName?: string; userName?: string },
): Promise<string> {
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'assistant') throw new Error('Nothing to continue.');

  const charLabel = options?.characterName?.trim() || 'Assistant';
  const userLabel = options?.userName?.trim() || 'User';

  const params = await loadModelParams(config.model);

  // For OpenAI-compatible servers (llama.cpp, llama-swap, TabbyAPI, vLLM, etc.),
  // try raw /v1/completions first with system context + character labels.
  if (config.provider !== 'anthropic' && config.provider !== 'minimax') {
    const label = (role: string) =>
      role === 'user' ? userLabel : role === 'assistant' ? charLabel : 'System';
    const prior = messages
      .slice(0, -1)
      .filter((m) => m.role !== 'tool' && Boolean(m.content?.trim()))
      .map((m) => `${label(m.role)}: ${m.content}`)
      .join('\n\n');
    const prompt = `${prior ? `${prior}\n\n` : ''}${charLabel}: ${last.content}`;

    const body = mergeModelParams<Record<string, unknown>>(
      {
        model: config.model,
        prompt,
        max_tokens: maxTokens,
        temperature: 0.8,
        stop: [`\n${userLabel}:`, '\nUser:', '\nuser:'],
        stream: false,
      },
      params,
    );
    if (requestOverrides) {
      for (const [key, value] of Object.entries(requestOverrides)) {
        if (key === 'model' || key === 'prompt' || key === 'stream') continue;
        body[key] = value;
      }
    }
    const targetUrl = joinUrl(
      config.baseUrl,
      hasVersionSuffix(config.baseUrl) ? 'completions' : 'v1/completions',
    );
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-LLM-Target-URL': targetUrl,
      ...parseCustomHeaders(config.customHeaders),
    };
    if (config.apiKey.trim()) headers.Authorization = `Bearer ${config.apiKey}`;

    const res = await fetchWithRetry(
      '/api/llm-proxy',
      { method: 'POST', headers, body: JSON.stringify(body), signal },
      signal,
    );
    if (res.ok) {
      const text = await res.text();
      const data = JSON.parse(text);
      const completion = data.choices?.[0]?.text ?? data.choices?.[0]?.message?.content ?? '';
      return String(completion).replace(/\s+$/, '');
    }
    // If server doesn't expose /completions (404/405/400), fall back to chat continuation below
    if (res.status !== 404 && res.status !== 405 && res.status !== 400) {
      const text = await res.text();
      throw new Error(`LLM API error ${res.status}: ${text}`);
    }
  }

  // Fallback for chat-only endpoints (Anthropic, OpenAI chat-only, etc.):
  // ask the model to continue seamlessly from the exact end of its last message.
  const continueMessages: ChatMessage[] = [
    ...messages,
    {
      role: 'user',
      content:
        'Continue your previous message directly from where it left off. Do not repeat what you already wrote; output only the continuation.',
    },
  ];
  const resp = await chat(continueMessages, [], config, undefined, signal, {
    requestOverrides: requestOverrides as Record<string, number | string> | undefined,
  });
  return String(resp.content || '').replace(/\s+$/, '');
}

async function chatAnthropic(
  messages: ChatMessage[],
  tools: ToolDef[],
  config: LLMConfig,
  signal?: AbortSignal,
): Promise<LLMResponse> {
  const systemMsg = messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .filter(Boolean)
    .join('\n\n');
  const nonSystemMessages = messages.filter((m) => m.role !== 'system');

  const anthropicMessages = nonSystemMessages.map((m) => {
    if (m.role === 'tool') {
      return {
        role: 'user' as const,
        content: [
          {
            type: 'tool_result' as const,
            tool_use_id: m.tool_call_id,
            content: m.content,
          },
        ],
      };
    }
    if (m.role === 'assistant' && m.tool_calls?.length) {
      return {
        role: 'assistant' as const,
        content: [
          ...(m.content ? [{ type: 'text' as const, text: m.content }] : []),
          ...m.tool_calls.map((tc) => ({
            type: 'tool_use' as const,
            id: tc.id,
            name: tc.function.name,
            input: JSON.parse(tc.function.arguments),
          })),
        ],
      };
    }
    return { role: m.role as 'user' | 'assistant', content: m.content };
  });

  const anthropicTools = tools.map((t) => ({
    name: t.function.name,
    description: t.function.description,
    input_schema: t.function.parameters,
  }));

  const body: Record<string, unknown> = {
    model: config.model,
    max_tokens: 4096,
    messages: anthropicMessages,
  };
  if (systemMsg) body.system = systemMsg;
  if (anthropicTools.length > 0) body.tools = anthropicTools;

  const anthropicToolNames = anthropicTools.map((t) => t.name).filter(Boolean);
  logger.info(
    'ToolLog',
    'Anthropic Request: toolCount=',
    anthropicTools.length,
    'toolNames=',
    anthropicToolNames,
  );
  const targetUrl = joinUrl(config.baseUrl, getAnthropicMessagesPath(config.baseUrl));
  logger.info('LLM', 'Anthropic Request:', {
    targetUrl,
    model: config.model,
    messageCount: anthropicMessages.length,
    toolCount: anthropicTools.length,
  });
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'anthropic-version': '2023-06-01',
    'X-LLM-Target-URL': targetUrl,
    ...parseCustomHeaders(config.customHeaders),
  };
  if (config.apiKey.trim()) {
    headers['x-api-key'] = config.apiKey;
  }
  const res = await fetchWithRetry(
    '/api/llm-proxy',
    {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    },
    signal,
  );

  logger.info('LLM', 'Anthropic Response status:', res.status);
  if (!res.ok) {
    const text = await res.text();
    logger.error('LLM', 'Anthropic Error body:', text.slice(0, 500));
    throw new Error(`Anthropic API error ${res.status}: ${text}`);
  }

  const data = await res.json();
  logger.info('LLM', 'Anthropic Response data:', JSON.stringify(data).slice(0, 500));
  let content = '';
  let reasoning = '';
  const toolCalls: ToolCall[] = [];

  for (const block of data.content || []) {
    if (block.type === 'text') {
      content += block.text;
    } else if (block.type === 'thinking' && typeof block.thinking === 'string') {
      reasoning += block.thinking;
    } else if (block.type === 'tool_use') {
      toolCalls.push({
        id: block.id,
        type: 'function',
        function: {
          name: block.name,
          arguments: JSON.stringify(block.input),
        },
      });
    }
  }

  const calledNames = toolCalls.map((tc) => tc.function.name).filter(Boolean);
  logger.info(
    'ToolLog',
    'Anthropic Response: toolCalls count=',
    toolCalls.length,
    'calledNames=',
    calledNames,
  );
  return {
    content: stripThinkTags(content),
    toolCalls,
    ...(reasoning.trim() ? { reasoning: reasoning.trim() } : {}),
  };
}
