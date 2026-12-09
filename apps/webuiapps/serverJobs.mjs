/* eslint-env node */
/**
 * Unified Durable Server Job Runner for OpenBloom.
 *
 * Handles:
 *  - Durable streaming chat turns + server-side tool execution (HTML apps,
 *    files, memory, canvas, image gen/edit, respond_to_user) with atomic
 *    chat-snapshot commits so phone tab sleep or browser closes never lose work.
 *  - Client-bridged UI tools (app_action, list_apps, finish_target) when a
 *    browser tab is attached; graceful fallback when offline.
 *  - Background Image Studio and Animation Studio (H3 video) jobs.
 *  - Zero-polling in-memory SSE pub/sub backed by durable NDJSON event logs.
 *  - Per-user isolation via dataStore.mjs.
 */

import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { appendFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { appendDebugLine } from './server/httpUtils.mjs';
import {
  checkUserStorageQuota,
  getRootDataDir,
  getUserDataDir,
  getUserFilesDir,
  getUserJobsDir,
  getUserKey,
  getUserSessionsDir,
  readJsonFile,
  resolveEffectiveConfig,
  sanitizeRelPath,
  writeJsonFileAtomic,
} from './dataStore.mjs';
import {
  editImageH3Server,
  generateImageServer,
  generateVideoH3Server,
  listAlbumImagesServer,
  resolveImageBytes,
  saveGeneratedImageToSession,
  saveGeneratedVideoToSession,
} from './serverMedia.mjs';
import {
  listLibraryVideos,
  resolveVideoStream,
  saveVideoToLibrary,
  searchVideos,
} from './ytdlpManager.mjs';

const MAX_REQUEST_BYTES = 20 * 1024 * 1024;
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const FIRST_HTML_APP_ID = 1000;
const MAX_HTML_SIZE = 300_000;
const MAX_HTML_HISTORY = 20;
const SAFE_MODEL_ID = /^[A-Za-z0-9_.-]+$/;

/** @type {Map<string, Map<string, any>>} userKey -> (jobId -> job) */
const jobsByUser = new Map();

function getUserJobsMap(user) {
  const key = getUserKey(user);
  let map = jobsByUser.get(key);
  if (!map) {
    map = new Map();
    jobsByUser.set(key, map);
    loadPersistedJobsForUser(user, map);
  }
  return map;
}

function jobFilePath(jobsDir, id) {
  return join(jobsDir, `${id}.json`);
}

function eventsFilePath(jobsDir, id) {
  return join(jobsDir, `${id}.ndjson`);
}

function jobSnapshot(job) {
  return {
    id: job.id,
    kind: job.kind,
    userKey: job.userKey,
    sessionPath: job.sessionPath || null,
    chatId: job.chatId || null,
    characterId: job.characterId || null,
    status: job.status,
    stage: job.stage || '',
    eventCount: job.eventCount ?? 0,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    committed: !!job.committed,
    assistantMessage: job.assistantMessage || null,
    sideEffects: job.sideEffects || [],
    result: job.result || null,
    error: job.error || null,
  };
}

function persistJob(job) {
  try {
    writeJsonFileAtomic(jobFilePath(job.jobsDir, job.id), jobSnapshot(job));
  } catch (err) {
    console.error('[serverJobs] persist failed:', err);
  }
}

function loadPersistedJobsForUser(user, map) {
  const jobsDir = getUserJobsDir(user);
  if (!existsSync(jobsDir)) return;
  let files = [];
  try {
    files = readdirSync(jobsDir);
  } catch {
    return;
  }
  const userKey = getUserKey(user);
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    try {
      const data = JSON.parse(readFileSync(join(jobsDir, file), 'utf8'));
      if (!data || typeof data.id !== 'string') continue;
      const hydrated = {
        ...data,
        userKey,
        jobsDir,
        events: null, // lazy-loaded from .ndjson if requested
        subscribers: new Set(),
        controller: null,
        pendingClientTools: null,
        writeQueue: Promise.resolve(),
      };
      if (hydrated.status === 'running') {
        hydrated.status = 'interrupted';
        hydrated.error = 'Server restarted before the job finished.';
        hydrated.updatedAt = Date.now();
        persistJob(hydrated);
      }
      map.set(hydrated.id, hydrated);
    } catch {
      // ignore malformed job file
    }
  }
}

function pruneUserJobs(map) {
  const cutoff = Date.now() - RETENTION_MS;
  for (const [id, job] of map) {
    if (job.status === 'running' || job.updatedAt >= cutoff) continue;
    map.delete(id);
    for (const p of [jobFilePath(job.jobsDir, id), eventsFilePath(job.jobsDir, id)]) {
      try {
        unlinkSync(p);
      } catch {
        // already gone
      }
    }
  }
}

function loadEventsFromDisk(job) {
  if (Array.isArray(job.events)) return job.events;
  const path = eventsFilePath(job.jobsDir, job.id);
  const loaded = [];
  if (existsSync(path)) {
    try {
      const text = readFileSync(path, 'utf8');
      for (const line of text.split('\n')) {
        if (!line) continue;
        try {
          loaded.push(JSON.parse(line));
        } catch {
          // ignore malformed line
        }
      }
    } catch {
      // ignore read failure
    }
  }
  job.events = loaded;
  return loaded;
}

function emitEvent(job, event, data) {
  const seq = job.eventCount ?? 0;
  job.eventCount = seq + 1;
  job.updatedAt = Date.now();
  const record = { seq, event, data };
  if (!Array.isArray(job.events)) job.events = [];
  job.events.push(record);

  const line = `${JSON.stringify(record)}\n`;
  const path = eventsFilePath(job.jobsDir, job.id);
  job.writeQueue = (job.writeQueue || Promise.resolve())
    .then(async () => {
      mkdirSync(job.jobsDir, { recursive: true });
      await appendFile(path, line, 'utf8');
    })
    .catch((err) => {
      console.error('[serverJobs] append event failed:', err);
    });

  for (const subscriber of job.subscribers) {
    try {
      subscriber(record);
    } catch {
      // ignore closed subscriber
    }
  }
}

// ============================================================================
// SSE & LLM Streaming Parsers (OpenAI-compatible + Anthropic-compatible)
// ============================================================================

const REASONING_BLOCK_PATTERNS = [
  /<think\b[^>]*>([\s\S]*?)<\/think>/gi,
  /<thinking\b[^>]*>([\s\S]*?)<\/thinking>/gi,
  /<reasoning\b[^>]*>([\s\S]*?)<\/reasoning>/gi,
  /<\|channel\|?>\s*thought\s*([\s\S]*?)<\|?\/?channel\|?>/gi,
  /<\|(?:thought|thinking|reasoning)\|>([\s\S]*?)<\|end_of_(?:thought|thinking|reasoning)\|>/gi,
  /<start_of_turn>thought\s*([\s\S]*?)<end_of_turn>/gi,
];

export function stripThinkTags(content) {
  let out = String(content || '');
  for (const re of REASONING_BLOCK_PATTERNS) {
    out = out.replace(re, '');
  }
  out = out
    .replace(/<\/?think\b[^>]*>/gi, '')
    .replace(/<\|channel\|?>\s*thought\s*/gi, '')
    .replace(/<\|?\/?channel\|?>/gi, '');
  return out === content ? content : out.trim();
}

export function extractThinkText(content) {
  const parts = [];
  const src = String(content || '');
  for (const re of REASONING_BLOCK_PATTERNS) {
    re.lastIndex = 0;
    for (const m of src.matchAll(re)) {
      const text = (m[1] || '').trim();
      if (text) parts.push(text);
    }
  }
  return parts.join('\n\n');
}

function extractReasoningField(choice) {
  if (!choice || typeof choice !== 'object') return '';
  const v = choice.reasoning_content ?? choice.reasoning ?? choice.thinking;
  if (typeof v === 'string') return v.trim();
  if (v && typeof v === 'object') {
    if (typeof v.text === 'string') return v.text.trim();
    if (typeof v.content === 'string') return v.content.trim();
  }
  return '';
}

function parseInlineArgValue(rawValue) {
  const trimmed = String(rawValue || '').trim();
  if (!trimmed) return '';
  try {
    return JSON.parse(trimmed);
  } catch {
    return trimmed;
  }
}

export function extractInlineToolCalls(rawContent) {
  const cleaned = stripThinkTags(rawContent);
  const toolCalls = [];
  let stripped = cleaned;

  // Match <tool_call>{...}</tool_call> or <function=name><parameter=k>v</parameter></function>
  const jsonTagRe = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi;
  stripped = stripped.replace(jsonTagRe, (_m, inner) => {
    try {
      const parsed = JSON.parse(inner.trim());
      const name = parsed.name || parsed.function?.name;
      const args = parsed.arguments ?? parsed.parameters ?? parsed.function?.arguments ?? {};
      if (typeof name === 'string' && name) {
        toolCalls.push({
          id: `inline_${toolCalls.length + 1}_${Date.now()}`,
          type: 'function',
          function: {
            name,
            arguments: typeof args === 'string' ? args : JSON.stringify(args),
          },
        });
        return '';
      }
    } catch {
      // ignore non-json
    }
    return _m;
  });

  const fnTagRe = /<function=([a-zA-Z0-9_.-]+)>([\s\S]*?)<\/function>/gi;
  stripped = stripped.replace(fnTagRe, (_m, name, body) => {
    const args = {};
    const paramRe = /<parameter=([a-zA-Z0-9_.-]+)>([\s\S]*?)<\/parameter>/gi;
    for (const pm of body.matchAll(paramRe)) {
      args[pm[1]] = parseInlineArgValue(pm[2]);
    }
    toolCalls.push({
      id: `inline_${toolCalls.length + 1}_${Date.now()}`,
      type: 'function',
      function: { name, arguments: JSON.stringify(args) },
    });
    return '';
  });

  return { content: stripped.trim(), toolCalls };
}

/**
 * Extract character_expression.content incrementally from partial respond_to_user JSON.
 */
export function extractReplyText(args) {
  const key = '"content"';
  let i = args.indexOf(key);
  if (i < 0) return null;
  i += key.length;
  while (i < args.length && /\s/.test(args[i])) i++;
  if (args[i] !== ':') return null;
  i++;
  while (i < args.length && /\s/.test(args[i])) i++;
  if (args[i] !== '"') return null;
  i++;
  let out = '';
  while (i < args.length) {
    const ch = args[i];
    if (ch === '\\') {
      if (i + 1 >= args.length) break;
      const next = args[i + 1];
      if (next === 'u') {
        if (i + 5 >= args.length) break;
        const hex = args.slice(i + 2, i + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) break;
        out += String.fromCharCode(parseInt(hex, 16));
        i += 6;
        continue;
      }
      const escapes = {
        '"': '"',
        '\\': '\\',
        '/': '/',
        b: '\b',
        f: '\f',
        n: '\n',
        r: '\r',
        t: '\t',
      };
      out += escapes[next] ?? next;
      i += 2;
      continue;
    }
    if (ch === '"') break;
    out += ch;
    i++;
  }
  return out;
}

function takeSseFrame(buffer) {
  const match = /\r?\n\r?\n/.exec(buffer);
  if (!match) return null;
  return {
    frame: buffer.slice(0, match.index),
    rest: buffer.slice(match.index + match[0].length),
  };
}

function parseSseFrame(frame) {
  let event = null;
  const data = [];
  for (const rawLine of frame.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }
  if (data.length === 0) return null;
  return { event, data: data.join('\n') };
}

function joinUrl(base, path) {
  return `${String(base || '').replace(/\/+$/, '')}/${String(path || '').replace(/^\/+/, '')}`;
}

function hasVersionSuffix(baseUrl) {
  try {
    const pathname = new URL(baseUrl).pathname.replace(/\/+$/, '');
    return /\/v\d+(?:[a-z0-9_-]*)?$/i.test(pathname);
  } catch {
    return /\/v\d+\/?$/i.test(String(baseUrl || ''));
  }
}

function getOpenAICompletionsPath(baseUrl) {
  return hasVersionSuffix(baseUrl) ? 'chat/completions' : 'v1/chat/completions';
}

function getAnthropicMessagesPath(baseUrl) {
  return hasVersionSuffix(baseUrl) ? 'messages' : 'v1/messages';
}

function parseCustomHeaders(raw) {
  if (!raw || typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string') out[k] = v;
      }
      return out;
    }
  } catch {
    // ignore
  }
  return {};
}

function loadModelParamsForId(modelId) {
  if (!modelId || !SAFE_MODEL_ID.test(modelId)) return {};
  const file = join(getRootDataDir(), 'models', `${modelId}.json`);
  return readJsonFile(file, {}) || {};
}

function defaultReasoningEffort(provider, modelLower) {
  if (provider === 'llama.cpp') return 'none';
  if (provider === 'deepseek' || modelLower.includes('deepseek')) return 'low';
  return undefined;
}

function sleep(ms, signal) {
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchWithRetry(url, init, signal, attempts = 4) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    try {
      const res = await fetch(url, { ...init, signal });
      if (res.ok || ![502, 503, 504].includes(res.status)) return res;
      lastError = res;
    } catch (err) {
      if (signal?.aborted) throw err;
      lastError = err;
    }
    if (attempt < attempts - 1) {
      await sleep(1500 * (attempt + 1), signal);
    }
  }
  if (lastError instanceof Response) return lastError;
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/**
 * Stream one LLM completion turn (OpenAI-compatible or Anthropic-compatible).
 * Calls onDelta({ content?, reply?, reasoning? }) as tokens arrive.
 */
export async function streamLLMCompletion({
  messages,
  tools,
  config,
  signal,
  disableThinking = false,
  requestOverrides,
  textCompletion,
  onDelta,
}) {
  if (
    textCompletion?.enabled &&
    config.provider !== 'anthropic' &&
    config.provider !== 'minimax'
  ) {
    return streamOpenAITextCompletion({
      messages,
      config,
      signal,
      requestOverrides,
      textCompletion,
      onDelta,
    });
  }
  if (config.provider === 'anthropic' || config.provider === 'minimax') {
    return streamAnthropic({ messages, tools, config, signal, onDelta });
  }
  return streamOpenAI({
    messages,
    tools,
    config,
    signal,
    disableThinking,
    requestOverrides,
    onDelta,
  });
}

function formatTextCompletionMessages(messages, tpl) {
  const t = tpl || {
    systemPrefix: '<|im_start|>system\n',
    systemSuffix: '<|im_end|>\n',
    userPrefix: '<|im_start|>user\n',
    userSuffix: '<|im_end|>\n',
    assistantPrefix: '<|im_start|>assistant\n',
    assistantSuffix: '<|im_end|>\n',
  };
  const parts = [];
  for (const m of messages || []) {
    if (!m || !m.content) continue;
    if (m.role === 'system') parts.push(`${t.systemPrefix}${m.content}${t.systemSuffix}`);
    else if (m.role === 'user') parts.push(`${t.userPrefix}${m.content}${t.userSuffix}`);
    else if (m.role === 'assistant')
      parts.push(`${t.assistantPrefix}${m.content}${t.assistantSuffix}`);
  }
  parts.push(t.assistantPrefix);
  return parts.join('');
}

async function streamOpenAITextCompletion({
  messages,
  config,
  signal,
  requestOverrides,
  textCompletion,
  onDelta,
}) {
  const params = loadModelParamsForId(config.model);
  const prompt = formatTextCompletionMessages(messages, textCompletion?.template);
  const body = {
    ...params,
    model: config.model,
    prompt,
    stream: true,
    ...(Array.isArray(textCompletion?.stopStrings) && textCompletion.stopStrings.length > 0
      ? { stop: textCompletion.stopStrings }
      : {}),
  };
  if (requestOverrides && typeof requestOverrides === 'object') {
    for (const [key, value] of Object.entries(requestOverrides)) {
      if (key === 'model' || key === 'prompt' || key === 'messages' || key === 'stream') continue;
      body[key] = value;
    }
  }
  const path = hasVersionSuffix(config.baseUrl) ? 'completions' : 'v1/completions';
  const targetUrl = joinUrl(config.baseUrl, path);
  const headers = {
    'Content-Type': 'application/json',
    ...parseCustomHeaders(config.customHeaders),
  };
  if (config.apiKey && String(config.apiKey).trim()) {
    headers.Authorization = `Bearer ${config.apiKey}`;
  }
  const res = await fetchWithRetry(
    targetUrl,
    { method: 'POST', headers, body: JSON.stringify(body) },
    signal,
  );
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`LLM Text Completion error ${res.status}: ${text.slice(0, 500)}`);
  }
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (!res.body || (ct.includes('application/json') && !ct.includes('event-stream'))) {
    const data = await res.json();
    const text = String(data?.choices?.[0]?.text || '');
    if (text) onDelta?.({ content: text });
    return { content: stripThinkTags(text), toolCalls: [] };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const parsed = JSON.parse(payload);
        const chunk = parsed?.choices?.[0]?.text;
        if (typeof chunk === 'string' && chunk) {
          fullText += chunk;
          onDelta?.({ content: chunk });
        }
      } catch {
        // skip partial json
      }
    }
  }
  const reasoning = extractThinkText(fullText) || undefined;
  return {
    content: stripThinkTags(fullText).trim(),
    toolCalls: [],
    ...(reasoning ? { reasoning } : {}),
  };
}

function formatOpenAIMessages(messages) {
  return (messages || []).map((m) => {
    if (m && m.role === 'user' && m.imageUrl) {
      const parts = [];
      if (m.content) parts.push({ type: 'text', text: m.content });
      parts.push({ type: 'image_url', image_url: { url: m.imageUrl } });
      return { role: 'user', content: parts };
    }
    if (m && 'imageUrl' in m) {
      const { imageUrl: _img, ...rest } = m;
      return rest;
    }
    return m;
  });
}

async function streamOpenAI({
  messages,
  tools,
  config,
  signal,
  disableThinking,
  requestOverrides,
  onDelta,
}) {
  const params = loadModelParamsForId(config.model);
  const body = {
    ...params,
    model: config.model,
    messages: formatOpenAIMessages(messages),
    stream: true,
  };
  if (disableThinking) {
    if (params.reasoning_effort !== undefined) {
      body.reasoning_effort = params.reasoning_effort;
    } else {
      const effort = defaultReasoningEffort(config.provider, String(config.model || '').toLowerCase());
      if (effort !== undefined) body.reasoning_effort = effort;
    }
  }
  if (requestOverrides && typeof requestOverrides === 'object') {
    for (const [key, value] of Object.entries(requestOverrides)) {
      if (key === 'model' || key === 'messages' || key === 'stream') continue;
      body[key] = value;
    }
  }
  if (Array.isArray(tools) && tools.length > 0) {
    body.tools = tools;
  }

  const targetUrl = joinUrl(config.baseUrl, getOpenAICompletionsPath(config.baseUrl));
  const headers = {
    'Content-Type': 'application/json',
    ...parseCustomHeaders(config.customHeaders),
  };
  if (config.apiKey && String(config.apiKey).trim()) {
    headers.Authorization = `Bearer ${config.apiKey}`;
  }

  const res = await fetchWithRetry(
    targetUrl,
    { method: 'POST', headers, body: JSON.stringify(body) },
    signal,
  );
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`LLM API error ${res.status}: ${text.slice(0, 500)}`);
  }

  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (!res.body || (ct.includes('application/json') && !ct.includes('event-stream'))) {
    const data = await res.json();
    const choice = data?.choices?.[0]?.message;
    const rawContent = choice?.content || '';
    const parsedInline = extractInlineToolCalls(rawContent);
    const toolCalls = choice?.tool_calls?.length ? choice.tool_calls : parsedInline.toolCalls;
    const reasoning =
      [extractReasoningField(choice), extractThinkText(rawContent)].filter(Boolean).join('\n\n') ||
      undefined;
    const finalContent = choice?.tool_calls?.length
      ? stripThinkTags(rawContent)
      : parsedInline.content;
    if (finalContent) onDelta?.({ content: finalContent });
    return { content: finalContent, toolCalls, ...(reasoning ? { reasoning } : {}) };
  }

  let content = '';
  let reasoning = '';
  let insideThinkTag = false;
  let pendingTagBuf = '';
  const toolAccs = new Map();
  let streamError = null;

  const emitContentChunk = (chunk) => {
    // Filter <think>...</think> inline so thinking goes to reasoning delta, not reply text
    let text = pendingTagBuf + chunk;
    pendingTagBuf = '';
    let safety = 0;
    while (text.length > 0 && safety++ < 64) {
      if (!insideThinkTag) {
        const openMatch = /<(?:think|thinking|reasoning)\b[^>]*>/i.exec(text);
        if (openMatch) {
          const before = text.slice(0, openMatch.index);
          if (before) onDelta?.({ content: before });
          insideThinkTag = true;
          text = text.slice(openMatch.index + openMatch[0].length);
          continue;
        }
        // Hold trailing partial '<' that could start a tag
        const lastLt = text.lastIndexOf('<');
        if (lastLt >= 0 && text.length - lastLt < 16) {
          const before = text.slice(0, lastLt);
          if (before) onDelta?.({ content: before });
          pendingTagBuf = text.slice(lastLt);
          break;
        }
        onDelta?.({ content: text });
        break;
      } else {
        const closeMatch = /<\/(?:think|thinking|reasoning)>/i.exec(text);
        if (closeMatch) {
          const thought = text.slice(0, closeMatch.index);
          if (thought) onDelta?.({ reasoning: thought });
          insideThinkTag = false;
          text = text.slice(closeMatch.index + closeMatch[0].length);
          continue;
        }
        const lastLt = text.lastIndexOf('<');
        if (lastLt >= 0 && text.length - lastLt < 16) {
          const thought = text.slice(0, lastLt);
          if (thought) onDelta?.({ reasoning: thought });
          pendingTagBuf = text.slice(lastLt);
          break;
        }
        onDelta?.({ reasoning: text });
        break;
      }
    }
  };

  const processFrame = (rawFrame) => {
    const parsed = parseSseFrame(rawFrame);
    if (!parsed) return;
    if (parsed.data === '[DONE]') return;
    let chunk;
    try {
      chunk = JSON.parse(parsed.data);
    } catch {
      return;
    }
    if (chunk?.error) {
      streamError =
        typeof chunk.error === 'string'
          ? chunk.error
          : chunk.error?.message || JSON.stringify(chunk.error);
      return;
    }
    const delta = chunk?.choices?.[0]?.delta;
    if (!delta) return;

    if (typeof delta.content === 'string' && delta.content) {
      content += delta.content;
      emitContentChunk(delta.content);
    }
    const reasoningDelta = delta.reasoning_content ?? delta.reasoning ?? delta.thinking;
    if (typeof reasoningDelta === 'string' && reasoningDelta) {
      reasoning += reasoningDelta;
      onDelta?.({ reasoning: reasoningDelta });
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const rawCall of delta.tool_calls) {
        const index = typeof rawCall?.index === 'number' ? rawCall.index : 0;
        let acc = toolAccs.get(index);
        if (!acc) {
          acc = { index, id: '', name: '', args: '', reply: '' };
          toolAccs.set(index, acc);
        }
        if (typeof rawCall?.id === 'string' && rawCall.id) acc.id = rawCall.id;
        if (typeof rawCall?.function?.name === 'string' && rawCall.function.name) {
          acc.name += rawCall.function.name;
        }
        if (typeof rawCall?.function?.arguments === 'string' && rawCall.function.arguments) {
          acc.args += rawCall.function.arguments;
        }
        if (acc.name === 'respond_to_user') {
          const nextReply = extractReplyText(acc.args);
          if (nextReply !== null && nextReply.startsWith(acc.reply)) {
            const diff = nextReply.slice(acc.reply.length);
            acc.reply = nextReply;
            if (diff) onDelta?.({ reply: diff });
          }
        }
      }
    }
  };

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let next;
    while ((next = takeSseFrame(buffer))) {
      processFrame(next.frame);
      buffer = next.rest;
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) processFrame(buffer);
  if (pendingTagBuf) {
    if (insideThinkTag) onDelta?.({ reasoning: pendingTagBuf });
    else onDelta?.({ content: pendingTagBuf });
  }

  if (streamError) throw new Error(streamError);

  const structuredCalls = [...toolAccs.values()]
    .sort((a, b) => a.index - b.index)
    .filter((t) => t.name)
    .map((t, idx) => ({
      id: t.id || `call_${idx}_${Date.now()}`,
      type: 'function',
      function: { name: t.name, arguments: t.args || '{}' },
    }));

  const parsedInline = extractInlineToolCalls(content);
  const toolCalls = structuredCalls.length > 0 ? structuredCalls : parsedInline.toolCalls;
  const combinedReasoning =
    [reasoning.trim(), extractThinkText(content)].filter(Boolean).join('\n\n') || undefined;
  const finalContent =
    structuredCalls.length > 0 ? stripThinkTags(content) : parsedInline.content;

  return {
    content: finalContent,
    toolCalls,
    ...(combinedReasoning ? { reasoning: combinedReasoning } : {}),
  };
}

async function streamAnthropic({ messages, tools, config, signal, onDelta }) {
  const systemMsg = messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .filter(Boolean)
    .join('\n\n');
  const nonSystemMessages = messages.filter((m) => m.role !== 'system');

  const anthropicMessages = nonSystemMessages.map((m) => {
    if (m.role === 'tool') {
      return {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: m.tool_call_id, content: m.content }],
      };
    }
    if (m.role === 'assistant' && m.tool_calls?.length) {
      return {
        role: 'assistant',
        content: [
          ...(m.content ? [{ type: 'text', text: m.content }] : []),
          ...m.tool_calls.map((tc) => {
            let input = {};
            try {
              input = JSON.parse(tc.function.arguments || '{}');
            } catch {
              input = {};
            }
            return { type: 'tool_use', id: tc.id, name: tc.function.name, input };
          }),
        ],
      };
    }
    if (m.role === 'user' && m.imageUrl) {
      const parts = [];
      const dataMatch = String(m.imageUrl).match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (dataMatch) {
        parts.push({
          type: 'image',
          source: { type: 'base64', media_type: dataMatch[1], data: dataMatch[2] },
        });
      }
      if (m.content) parts.push({ type: 'text', text: m.content });
      return { role: 'user', content: parts.length > 0 ? parts : m.content };
    }
    return { role: m.role, content: m.content };
  });

  const anthropicTools = (tools || []).map((t) => ({
    name: t.function.name,
    description: t.function.description,
    input_schema: t.function.parameters,
  }));

  const body = {
    model: config.model,
    max_tokens: 4096,
    messages: anthropicMessages,
    stream: true,
  };
  if (systemMsg) body.system = systemMsg;
  if (anthropicTools.length > 0) body.tools = anthropicTools;

  const targetUrl = joinUrl(config.baseUrl, getAnthropicMessagesPath(config.baseUrl));
  const headers = {
    'Content-Type': 'application/json',
    'anthropic-version': '2023-06-01',
    ...parseCustomHeaders(config.customHeaders),
  };
  if (config.apiKey && String(config.apiKey).trim()) {
    headers['x-api-key'] = config.apiKey;
  }

  const res = await fetchWithRetry(
    targetUrl,
    { method: 'POST', headers, body: JSON.stringify(body) },
    signal,
  );
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Anthropic API error ${res.status}: ${text.slice(0, 500)}`);
  }

  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (!res.body || (ct.includes('application/json') && !ct.includes('event-stream'))) {
    const data = await res.json();
    let content = '';
    let reasoning = '';
    const toolCalls = [];
    for (const block of data.content || []) {
      if (block.type === 'text') content += block.text;
      else if (block.type === 'thinking' && typeof block.thinking === 'string') {
        reasoning += block.thinking;
      } else if (block.type === 'tool_use') {
        toolCalls.push({
          id: block.id,
          type: 'function',
          function: { name: block.name, arguments: JSON.stringify(block.input ?? {}) },
        });
      }
    }
    const clean = stripThinkTags(content);
    if (clean) onDelta?.({ content: clean });
    return {
      content: clean,
      toolCalls,
      ...(reasoning.trim() ? { reasoning: reasoning.trim() } : {}),
    };
  }

  let content = '';
  let reasoning = '';
  const blocks = new Map();
  let streamError = null;

  const processFrame = (rawFrame) => {
    const parsed = parseSseFrame(rawFrame);
    if (!parsed) return;
    let payload;
    try {
      payload = JSON.parse(parsed.data);
    } catch {
      return;
    }
    const type = payload?.type || parsed.event;
    if (type === 'error') {
      streamError = payload?.error?.message || JSON.stringify(payload?.error || payload);
      return;
    }
    if (type === 'content_block_start' && payload.content_block) {
      const idx = payload.index ?? 0;
      const b = payload.content_block;
      if (b.type === 'tool_use') {
        blocks.set(idx, { type: 'tool_use', id: b.id, name: b.name, args: '', reply: '' });
      } else {
        blocks.set(idx, { type: b.type });
      }
    } else if (type === 'content_block_delta' && payload.delta) {
      const idx = payload.index ?? 0;
      const d = payload.delta;
      if (d.type === 'text_delta' && typeof d.text === 'string') {
        content += d.text;
        onDelta?.({ content: d.text });
      } else if (d.type === 'thinking_delta' && typeof d.thinking === 'string') {
        reasoning += d.thinking;
        onDelta?.({ reasoning: d.thinking });
      } else if (d.type === 'input_json_delta' && typeof d.partial_json === 'string') {
        const blk = blocks.get(idx);
        if (blk && blk.type === 'tool_use') {
          blk.args += d.partial_json;
          if (blk.name === 'respond_to_user') {
            const nextReply = extractReplyText(blk.args);
            if (nextReply !== null && nextReply.startsWith(blk.reply)) {
              const diff = nextReply.slice(blk.reply.length);
              blk.reply = nextReply;
              if (diff) onDelta?.({ reply: diff });
            }
          }
        }
      }
    }
  };

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let next;
    while ((next = takeSseFrame(buffer))) {
      processFrame(next.frame);
      buffer = next.rest;
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) processFrame(buffer);
  if (streamError) throw new Error(streamError);

  const toolCalls = [...blocks.entries()]
    .sort((a, b) => a[0] - b[0])
    .filter(([, b]) => b.type === 'tool_use')
    .map(([, b]) => ({
      id: b.id,
      type: 'function',
      function: { name: b.name, arguments: b.args || '{}' },
    }));

  return {
    content: stripThinkTags(content),
    toolCalls,
    ...(reasoning.trim() ? { reasoning: reasoning.trim() } : {}),
  };
}

// ============================================================================
// Server-Side Background-Safe Tool Execution
// ============================================================================

const HTML_TOOLS = new Set([
  'create_html_app',
  'list_html_apps',
  'read_html_app',
  'update_html_app',
  'generate_html_wallpaper',
]);
const FILE_TOOLS = new Set(['file_read', 'file_write', 'file_list', 'file_delete']);
const CLIENT_ONLY_TOOLS = new Set([
  'app_action',
  'list_apps',
  'finish_target',
  'capture_ui_screenshot',
]);

function validateHtml(html) {
  if (!String(html || '').trim()) return 'error: html is empty';
  if (html.length > MAX_HTML_SIZE) {
    return `error: html is too large (${html.length} bytes, max ${MAX_HTML_SIZE})`;
  }
  if (!/<(html|body|div|canvas|script)/i.test(html)) {
    return 'error: html does not look like a document';
  }
  return null;
}

function recordHtmlAppVersionServer(userDataDir, app, source) {
  const histFile = join(userDataDir, 'html-app-history.json');
  const history = readJsonFile(histFile, {}) || {};
  const key = String(app.appId);
  const existing = Array.isArray(history[key]) ? history[key] : [];
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    appId: app.appId,
    title: app.title,
    html: app.html,
    timestamp: Date.now(),
    source,
  };
  history[key] = [entry, ...existing].slice(0, MAX_HTML_HISTORY);
  writeJsonFileAtomic(histFile, history);
}

function executeHtmlAppToolServer(toolName, params, { userDataDir, characterId, sessionPath }) {
  if (toolName === 'generate_html_wallpaper') {
    const title = String(params.title || '').trim() || 'HTML Wallpaper';
    const html = String(params.html || '');
    const invalid = validateHtml(html);
    if (invalid) return { result: invalid };
    const slug =
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'scene';
    const fileName = `${slug}-${Date.now()}.html`;
    const safeSession = String(sessionPath || `${characterId || 'sakura'}/default`)
      .replace(/[^a-zA-Z0-9_\-./]/g, '_')
      .replace(/\.\./g, '');
    const relPath = `${safeSession}/wallpapers/${fileName}`;
    const targetPath = join(userDataDir, 'sessions', relPath);
    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, html, 'utf-8');
    const wallpaperUrl = `/api/session-data?path=${encodeURIComponent(relPath)}`;
    return {
      result: `success: generated and applied HTML wallpaper "${title}" (${wallpaperUrl})`,
      sideEffect: { kind: 'set_wallpaper', wallpaperUrl, title, loop: true },
    };
  }

  const appsFile = join(userDataDir, 'html-apps.json');
  const raw = readJsonFile(appsFile, []);
  const apps = Array.isArray(raw) ? raw : [];

  if (toolName === 'create_html_app') {
    const title = String(params.title || '').trim() || 'HTML App';
    const html = String(params.html || '');
    const invalid = validateHtml(html);
    if (invalid) return { result: invalid };
    const maxId = apps.reduce((m, a) => (typeof a?.appId === 'number' ? Math.max(m, a.appId) : m), FIRST_HTML_APP_ID - 1);
    const appId = maxId + 1;
    const app = {
      id: `html-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      appId,
      title,
      html,
      createdAt: Date.now(),
      ...(characterId ? { characterId } : {}),
    };
    apps.push(app);
    writeJsonFileAtomic(appsFile, apps);
    recordHtmlAppVersionServer(userDataDir, app, 'create');
    return {
      result: `success: created "${app.title}" and opened it (appId ${app.appId})`,
      sideEffect: { kind: 'html_apps_changed', openAppId: app.appId, title: app.title },
    };
  }

  if (toolName === 'list_html_apps') {
    if (apps.length === 0) return { result: 'No HTML apps.' };
    return {
      result: apps
        .map(
          (a) =>
            `appId ${a.appId} | ${a.title} | ${String(a.html || '').length} bytes | owner ${
              a.characterId || 'unknown'
            }`,
        )
        .join('\n'),
    };
  }

  const appId = Number(params.app_id);
  if (!Number.isFinite(appId)) return { result: 'error: app_id must be a number' };
  const idx = apps.findIndex((a) => a.appId === appId);
  if (idx < 0) return { result: `error: no HTML app with appId ${appId}` };
  const existing = apps[idx];

  if (toolName === 'read_html_app') {
    return { result: existing.html || '' };
  }

  if (toolName === 'update_html_app') {
    const title = String(params.title || '').trim();
    const html = params.html;
    if (!title && html === undefined) return { result: 'error: provide title and/or html' };
    if (html !== undefined) {
      const invalid = validateHtml(String(html));
      if (invalid) return { result: invalid };
    }
    const updated = {
      ...existing,
      ...(title ? { title } : {}),
      ...(html !== undefined ? { html: String(html) } : {}),
    };
    apps[idx] = updated;
    writeJsonFileAtomic(appsFile, apps);
    recordHtmlAppVersionServer(userDataDir, updated, 'ai');
    return {
      result: `success: updated "${updated.title}" (appId ${updated.appId})`,
      sideEffect: { kind: 'html_apps_changed', renameAppId: updated.appId, title: updated.title },
    };
  }

  return { result: `error: unknown html app tool ${toolName}` };
}

function extractJson(raw) {
  const trimmed = String(raw || '').trim();
  try {
    JSON.parse(trimmed);
    return trimmed;
  } catch {
    // continue
  }
  const codeBlockMatch = trimmed.match(/```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/);
  if (codeBlockMatch) {
    const inner = codeBlockMatch[1].trim();
    try {
      JSON.parse(inner);
      return inner;
    } catch {
      // continue
    }
  }
  return trimmed;
}

function resolveSessionAppPath(user, sessionPath, filePath) {
  const sessionsDir = getUserSessionsDir(user);
  const cleaned = sanitizeRelPath(String(filePath || '').replace(/^\/+/, ''));
  const alreadyPrefixed = cleaned.startsWith('apps/') || cleaned === 'apps';
  const safeSession = sanitizeRelPath(sessionPath || '');
  const fullRel = safeSession
    ? alreadyPrefixed
      ? `${safeSession}/${cleaned}`
      : `${safeSession}/apps/${cleaned}`
    : alreadyPrefixed
      ? cleaned
      : `apps/${cleaned}`;
  return join(sessionsDir, fullRel);
}

function executeFileToolServer(toolName, params, { user, sessionPath }) {
  if (toolName === 'file_read') {
    const filePath = String(params.file_path || '').replace(/^\/+/, '');
    if (!filePath) return { result: 'error: file_path is required' };
    const full = resolveSessionAppPath(user, sessionPath, filePath);
    if (!existsSync(full) || statSync(full).isDirectory()) {
      return { result: 'error: file not found' };
    }
    return { result: readFileSync(full, 'utf8') };
  }
  if (toolName === 'file_write') {
    const filePath = String(params.file_path || '').replace(/^\/+/, '');
    let content = params.content;
    if (!filePath) return { result: 'error: file_path is required' };
    if (content === undefined) return { result: 'error: content is required' };
    content = String(content);
    if (filePath.endsWith('.json')) {
      content = extractJson(content);
      try {
        JSON.parse(content);
      } catch (e) {
        return { result: `error: invalid JSON — ${String(e)}. Please regenerate valid JSON.` };
      }
    }
    const full = resolveSessionAppPath(user, sessionPath, filePath);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
    return { result: 'success', sideEffect: { kind: 'file_updated', filePath } };
  }
  if (toolName === 'file_list') {
    const dir = String(params.directory || '')
      .replace(/^\/+/, '')
      .replace(/\/+$/, '');
    const full = resolveSessionAppPath(user, sessionPath, dir || '');
    if (!existsSync(full) || !statSync(full).isDirectory()) {
      return { result: 'empty directory' };
    }
    const entries = readdirSync(full, { withFileTypes: true }).map((e) =>
      e.isDirectory() ? `[dir]  ${e.name}` : `[file] ${e.name}`,
    );
    return { result: entries.length === 0 ? 'empty directory' : entries.join('\n') };
  }
  if (toolName === 'file_delete') {
    const filePath = String(params.file_path || '').replace(/^\/+/, '');
    if (!filePath) return { result: 'error: file_path is required' };
    const full = resolveSessionAppPath(user, sessionPath, filePath);
    if (existsSync(full) && !statSync(full).isDirectory()) {
      unlinkSync(full);
    }
    return { result: 'success' };
  }
  return { result: `error: unknown file tool ${toolName}` };
}

function executeMemoryToolServer(params, { user, sessionPath }) {
  const content = String(params.content || '');
  if (!content) return { result: 'error: missing content' };
  const category = ['fact', 'preference', 'event', 'emotion'].includes(params.category)
    ? params.category
    : 'other';
  const entry = { id: `mem_${Date.now()}`, content, category, createdAt: Date.now() };
  const safeSession = sanitizeRelPath(sessionPath || '');
  const full = join(getUserSessionsDir(user), safeSession, 'memory', `${entry.id}.json`);
  writeJsonFileAtomic(full, entry);
  return {
    result: `Memory saved: [${entry.category}] ${entry.content}`,
    sideEffect: { kind: 'memory_saved', entry },
  };
}

function executeCanvasToolServer(params) {
  const title = String(params.title || '').trim() || 'Canvas';
  const html = String(params.html || '');
  const invalid = validateHtml(html);
  if (invalid) return { result: invalid };
  const canvas = {
    id: `canvas-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title,
    html,
  };
  return {
    result: 'success: canvas shown to the user',
    canvas,
    sideEffect: { kind: 'canvas', canvas },
  };
}

// ============================================================================
// Server-Side Chat Snapshot Persistence
// ============================================================================

function chatFilePath(user, sessionPath, file) {
  const safeSession = sanitizeRelPath(sessionPath || '');
  const safeFile = sanitizeRelPath(file);
  return join(getUserSessionsDir(user), safeSession, 'chat', safeFile);
}

function deriveChatTitle(data) {
  const first =
    data.chatHistory?.find((m) => m.role === 'user')?.content ||
    data.messages?.find((m) => m.role === 'user')?.content ||
    '';
  const clean = String(first)
    .replace(/[*_#>`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return 'New Chat';
  return clean.length > 48 ? `${clean.slice(0, 48)}…` : clean;
}

function loadChatSnapshotServer(user, sessionPath, chatId, fallbackSnapshot) {
  const path = chatFilePath(user, sessionPath, `${chatId}.json`);
  const existing = readJsonFile(path, null);
  if (existing && existing.version === 1) return existing;
  if (fallbackSnapshot && fallbackSnapshot.version === 1) {
    return {
      ...fallbackSnapshot,
      messages: Array.isArray(fallbackSnapshot.messages) ? [...fallbackSnapshot.messages] : [],
      chatHistory: Array.isArray(fallbackSnapshot.chatHistory)
        ? [...fallbackSnapshot.chatHistory]
        : [],
      suggestedReplies: Array.isArray(fallbackSnapshot.suggestedReplies)
        ? [...fallbackSnapshot.suggestedReplies]
        : [],
    };
  }
  return {
    version: 1,
    savedAt: Date.now(),
    messages: [],
    chatHistory: [],
    suggestedReplies: [],
  };
}

function saveChatSnapshotServer(user, sessionPath, chatId, data) {
  const snapPath = chatFilePath(user, sessionPath, `${chatId}.json`);
  const payload = { ...data, version: 1, savedAt: Date.now() };
  writeJsonFileAtomic(snapPath, payload);

  const indexPath = chatFilePath(user, sessionPath, 'chats.json');
  const rawIdx = readJsonFile(indexPath, []);
  const index = Array.isArray(rawIdx) ? rawIdx : [];
  const existing = index.find((e) => e && e.id === chatId);
  const now = Date.now();
  const entry = {
    id: chatId,
    title:
      existing && existing.title && existing.title !== 'New Chat' && existing.title !== 'Untitled'
        ? existing.title
        : deriveChatTitle(payload),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  const next = [entry, ...index.filter((e) => e && e.id !== chatId)].sort(
    (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0),
  );
  writeJsonFileAtomic(indexPath, next);
  return payload;
}

// ============================================================================
// Client-Tool Bridging (when a browser tab is attached)
// ============================================================================

async function waitForClientToolResults(job, toolCalls, signal) {
  if (job.subscribers.size === 0) {
    return toolCalls.map((tc) => ({
      tool_call_id: tc.id,
      content: 'Desktop UI is currently closed; complete your reply without live app actions.',
    }));
  }

  const batchId = randomUUID();
  return new Promise((resolve) => {
    let settled = false;
    const finish = (results) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onAbort);
      if (job.pendingClientTools?.batchId === batchId) {
        job.pendingClientTools = null;
      }
      resolve(results);
    };

    const onAbort = () => {
      finish(
        toolCalls.map((tc) => ({
          tool_call_id: tc.id,
          content: 'Cancelled.',
        })),
      );
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const isLongMediaAction = toolCalls.some((tc) => {
      if (tc.function?.name !== 'app_action') return false;
      try {
        const a = JSON.parse(tc.function.arguments || '{}');
        return (
          a.app_name === 'imagestudio' ||
          a.app_name === 'animationstudio' ||
          a.action_type === 'GENERATE' ||
          a.action_type === 'RUN_RAW_WORKFLOW' ||
          a.action_type === 'GENERATE_REACTION'
        );
      } catch {
        return false;
      }
    });
    const timeoutMs = isLongMediaAction ? 300_000 : 30_000;
    const timeout = setTimeout(() => {
      finish(
        toolCalls.map((tc) => ({
          tool_call_id: tc.id,
          content: isLongMediaAction
            ? 'Image/video generation timed out waiting on ComfyUI (5 min limit).'
            : 'Desktop UI did not respond in time; finish your reply without live app actions.',
        })),
      );
    }, timeoutMs);

    job.pendingClientTools = { batchId, toolCalls, resolve: finish };
    emitEvent(job, 'client_tools', { batchId, toolCalls });
  });
}

// ============================================================================
// Durable Chat Turn Runner
// ============================================================================

async function runChatTurnJob(job, payload, user) {
  const controller = job.controller;
  const signal = controller.signal;
  const userDataDir = getUserDataDir(user);
  const effectiveCfg = resolveEffectiveConfig(user);

  // Use server-resolved config for security (especially when guests use shared endpoint),
  // allowing admin / own-config model selection overrides safely.
  const isAdmin = !user || user.role === 'admin' || user.primary;
  const llmConfig =
    isAdmin && payload.config?.baseUrl
      ? payload.config
      : effectiveCfg.llm
        ? {
            ...effectiveCfg.llm,
            ...(payload.config?.model ? { model: payload.config.model } : {}),
          }
        : payload.config;
  const imageGenConfig =
    isAdmin && payload.imageGenConfig
      ? payload.imageGenConfig
      : effectiveCfg.imageGen || payload.imageGenConfig || null;

  if (!llmConfig || !llmConfig.provider || !llmConfig.model) {
    throw new Error('LLM is not configured.');
  }

  const {
    sessionPath,
    chatId,
    characterId,
    fullMessages,
    tools = [],
    disableThinking = false,
    requestOverrides,
    textCompletion,
    maxIterations = 4,
    baseImageUrl,
    commitToChat = true,
    replaceLastAssistant = false,
    userMessage,
    existingSnapshot,
  } = payload;

  // Immediately persist the user's message to the chat file so even a tab close
  // 1ms after Send never loses the prompt.
  if (commitToChat && sessionPath && chatId && userMessage) {
    const snap = loadChatSnapshotServer(user, sessionPath, chatId, existingSnapshot);
    const alreadyInMessages = snap.messages.some((m) => m.id === userMessage.id);
    if (!alreadyInMessages) {
      snap.messages = [...snap.messages, userMessage];
      snap.chatHistory = [...snap.chatHistory, { role: 'user', content: userMessage.content }];
      saveChatSnapshotServer(user, sessionPath, chatId, snap);
    }
  }

  let currentMessages = Array.isArray(fullMessages) ? [...fullMessages] : [];
  const respondToolDef = tools.find((t) => t?.function?.name === 'respond_to_user');
  const executedToolLabels = [];
  const sideEffects = [];
  let pendingCanvas = null;
  let pendingReply = null;
  let lastToolResult = '';
  let streamedContent = '';
  let streamedReasoning = '';
  let emptyRounds = 0;
  let iterations = 0;
  const signatureCounts = new Map();

  const pushSideEffect = (se) => {
    if (!se) return;
    sideEffects.push(se);
    job.sideEffects = [...sideEffects];
    emitEvent(job, 'side_effect', se);
  };

  const runLlmStep = async (msgs, stepTools) => {
    let stepText = '';
    const res = await streamLLMCompletion({
      messages: msgs,
      tools: stepTools,
      config: llmConfig,
      signal,
      disableThinking,
      requestOverrides,
      textCompletion,
      onDelta: (delta) => {
        if (delta.reply) {
          streamedContent += delta.reply;
          stepText += delta.reply;
        } else if (delta.content) {
          streamedContent += delta.content;
          stepText += delta.content;
        }
        if (delta.reasoning) {
          streamedReasoning += delta.reasoning;
        }
        emitEvent(job, 'delta', delta);
      },
    });
    return { res, stepText };
  };

  const buildAssistantMessage = ({ content, reasoning, emotion, suggestedReplies }) => ({
    id: String(Date.now()),
    role: 'assistant',
    content,
    ...(reasoning ? { reasoning } : {}),
    ...(emotion ? { emotion } : {}),
    ...(suggestedReplies?.length ? { suggestedReplies } : {}),
    ...(executedToolLabels.length > 0 ? { toolCalls: [...executedToolLabels] } : {}),
    ...(pendingCanvas ? { canvas: pendingCanvas } : {}),
  });

  let finalAssistantMessage = null;

  const forceReply = async () => {
    const nudge = {
      role: 'system',
      content:
        'You have finished the actions. Reply to the user now using the respond_to_user tool. Do not call any other tool.',
    };
    try {
      const { res } = await runLlmStep(
        [...currentMessages, nudge],
        respondToolDef ? [respondToolDef] : [],
      );
      const tc = res.toolCalls.find((t) => t.function.name === 'respond_to_user');
      if (tc) {
        let params = {};
        try {
          params = JSON.parse(tc.function.arguments || '{}');
        } catch {
          // ignore
        }
        const expr = params.character_expression || {};
        const interaction = params.user_interaction || {};
        finalAssistantMessage = buildAssistantMessage({
          content: expr.content ?? '',
          reasoning: res.reasoning || streamedReasoning.trim() || undefined,
          emotion: expr.emotion,
          suggestedReplies: interaction.suggested_replies ?? [],
        });
        return;
      }
      if (res.content?.trim()) {
        finalAssistantMessage = buildAssistantMessage({
          content: res.content,
          reasoning: res.reasoning || streamedReasoning.trim() || undefined,
        });
        return;
      }
    } catch {
      // fall through
    }
    const fallback = lastToolResult ? `Done. ${lastToolResult.slice(0, 200)}` : 'Done.';
    finalAssistantMessage = buildAssistantMessage({
      content: fallback,
      reasoning: streamedReasoning.trim() || undefined,
    });
  };

  while (iterations < maxIterations) {
    if (signal.aborted) break;
    iterations++;
    job.stage = iterations === 1 ? 'Generating…' : `Step ${iterations}…`;

    const { res: response } = await runLlmStep(currentMessages, tools);

    if (response.toolCalls.length === 0) {
      if (response.content?.trim()) {
        finalAssistantMessage = buildAssistantMessage({
          content: response.content,
          reasoning: response.reasoning || streamedReasoning.trim() || undefined,
        });
        break;
      }
      emptyRounds++;
      if (emptyRounds >= 3) break;
      currentMessages = [
        ...currentMessages,
        {
          role: 'system',
          content:
            'You must reply to the user now using the respond_to_user tool. Do not return an empty response.',
        },
      ];
      continue;
    }
    emptyRounds = 0;

    currentMessages = [
      ...currentMessages,
      { role: 'assistant', content: response.content, tool_calls: response.toolCalls },
    ];

    // Partition client-only tools in this batch so we can bridge them cleanly if needed
    const clientCalls = [];
    const pendingVisionImages = [];
    const toolResultStart = currentMessages.length;

    for (const tc of response.toolCalls) {
      if (signal.aborted) break;
      let params = {};
      try {
        params = JSON.parse(tc.function.arguments || '{}');
      } catch {
        params = {};
      }
      const name = tc.function.name;

      if (name === 'respond_to_user') {
        const expr = params.character_expression || {};
        const interaction = params.user_interaction || {};
        pendingReply = {
          content: expr.content ?? '',
          emotion: expr.emotion,
          replies: interaction.suggested_replies ?? [],
          reasoning: response.reasoning || streamedReasoning.trim() || undefined,
        };
        currentMessages = [
          ...currentMessages,
          { role: 'tool', content: 'Message delivered.', tool_call_id: tc.id },
        ];
        continue;
      }

      if (CLIENT_ONLY_TOOLS.has(name)) {
        clientCalls.push(tc);
        continue;
      }

      emitEvent(job, 'tool_start', { name, id: tc.id });
      let toolOutput = 'error: unknown tool';

      try {
        if (HTML_TOOLS.has(name)) {
          executedToolLabels.push(name);
          const out = executeHtmlAppToolServer(name, params, {
            userDataDir,
            characterId,
            sessionPath,
          });
          toolOutput = out.result;
          pushSideEffect(out.sideEffect);
        } else if (FILE_TOOLS.has(name)) {
          executedToolLabels.push(`${name}(${JSON.stringify(params).slice(0, 60)})`);
          const out = executeFileToolServer(name, params, { user, sessionPath });
          toolOutput = out.result;
          pushSideEffect(out.sideEffect);
        } else if (name === 'save_memory') {
          executedToolLabels.push('save_memory');
          const out = executeMemoryToolServer(params, { user, sessionPath });
          toolOutput = out.result;
          pushSideEffect(out.sideEffect);
        } else if (name === 'show_canvas') {
          executedToolLabels.push('show_canvas');
          const out = executeCanvasToolServer(params);
          toolOutput = out.result;
          if (out.canvas) pendingCanvas = out.canvas;
          pushSideEffect(out.sideEffect);
        } else if (name === 'generate_image') {
          executedToolLabels.push('generate_image');
          const prompt = String(params.prompt || '');
          const imageId = `img-${Date.now()}`;
          emitEvent(job, 'image_state', { status: 'generating', prompt, id: imageId });
          try {
            const img = await generateImageServer(prompt, imageGenConfig, signal);
            const saved = saveGeneratedImageToSession({
              user,
              sessionPath,
              buffer: img.buffer,
              mimeType: img.mimeType,
              prompt,
              imageId,
            });
            emitEvent(job, 'image_state', { status: 'done', prompt, id: imageId, src: saved.src });
            pushSideEffect({ kind: 'gallery_updated', entry: saved });
            toolOutput = `success: image generated, url=${saved.src} (call view_image with this url to visually inspect it)`;
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            appendDebugLine('error', 'ImageGen', msg);
            emitEvent(job, 'image_state', { status: 'error', prompt, id: imageId, error: msg });
            toolOutput = `error: ${msg}`;
          }
        } else if (name === 'edit_image') {
          executedToolLabels.push('edit_image');
          const prompt = String(params.prompt || '').trim();
          const imageUrl = String(params.image_url || baseImageUrl || '').trim();
          const imageId = `edit-${Date.now()}`;
          if (!prompt) {
            toolOutput = 'error: prompt is required';
          } else if (!imageUrl) {
            toolOutput = 'error: no reference image (image_url or character avatar)';
          } else {
            emitEvent(job, 'image_state', { status: 'generating', prompt, id: imageId });
            try {
              const img = await editImageH3Server({
                config: imageGenConfig,
                imageUrl,
                prompt,
                user,
                signal,
              });
              const saved = saveGeneratedImageToSession({
                user,
                sessionPath,
                buffer: img.buffer,
                mimeType: img.mimeType,
                prompt,
                imageId,
              });
              emitEvent(job, 'image_state', {
                status: 'done',
                prompt,
                id: imageId,
                src: saved.src,
              });
              pushSideEffect({ kind: 'gallery_updated', entry: saved });
              toolOutput = `success: image edited, url=${saved.src} (call view_image with this url to visually inspect it)`;
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              emitEvent(job, 'image_state', { status: 'error', prompt, id: imageId, error: msg });
              toolOutput = `error: ${msg}`;
            }
          }
        } else if (name === 'search_video') {
          executedToolLabels.push('search_video');
          const query = String(params.query || '').trim();
          const limit = Number(params.limit) || 5;
          if (!query) {
            toolOutput = 'error: query is required';
          } else {
            try {
              const items = await searchVideos(query, limit);
              toolOutput = items.length === 0 ? 'No videos found.' : JSON.stringify(items, null, 2);
            } catch (err) {
              toolOutput = `error: ${err instanceof Error ? err.message : String(err)}`;
            }
          }
        } else if (name === 'list_video_library') {
          executedToolLabels.push('list_video_library');
          try {
            const items = listLibraryVideos(getUserDataDir(user));
            toolOutput =
              items.length === 0 ? 'Video library is empty.' : JSON.stringify(items, null, 2);
          } catch (err) {
            toolOutput = `error: ${err instanceof Error ? err.message : String(err)}`;
          }
        } else if (name === 'set_video_wallpaper') {
          executedToolLabels.push('set_video_wallpaper');
          const rawUrl = String(params.url || '').trim();
          const loop = params.loop !== false && params.loop !== 'false';
          const saveToLibrary = params.save_to_library === true || params.save_to_library === 'true';
          if (!rawUrl) {
            toolOutput = 'error: url is required';
          } else {
            const userDir = getUserDataDir(user);
            try {
              const isDirectLocal =
                rawUrl.startsWith('/') || /\.(mp4|webm|mov|ogg|m4v)(\?|#|$)/i.test(rawUrl);
              let finalUrl = rawUrl;
              let title = '';
              let mode = 'direct';
              if (!isDirectLocal) {
                if (saveToLibrary) {
                  emitEvent(job, 'video_state', {
                    status: 'downloading',
                    stage: 'starting',
                    percent: 2,
                    title: '',
                  });
                  const saved = await saveVideoToLibrary(rawUrl, userDir, (progress) => {
                    emitEvent(job, 'video_state', {
                      status: progress.status || 'downloading',
                      stage: progress.stage || 'downloading',
                      percent: progress.percent ?? 0,
                      title: progress.title || '',
                      speed: progress.speed || '',
                      eta: progress.eta || '',
                    });
                  });
                  finalUrl = saved.url;
                  title = saved.title || '';
                  mode = 'library';
                } else {
                  emitEvent(job, 'video_state', {
                    status: 'resolving',
                    stage: 'resolving',
                    percent: 20,
                    title: '',
                  });
                  const stream = await resolveVideoStream(rawUrl, userDir, (progress) => {
                    emitEvent(job, 'video_state', {
                      status: progress.stage === 'ready' || progress.stage === 'library' ? 'done' : 'resolving',
                      stage: progress.stage || 'resolving',
                      percent: progress.percent ?? 50,
                      title: progress.title || '',
                    });
                  });
                  finalUrl = stream.url;
                  title = stream.title || '';
                  mode = stream.mode || 'stream';
                }
                emitEvent(job, 'video_state', {
                  status: 'done',
                  stage: 'done',
                  percent: 100,
                  title,
                });
              }
              pushSideEffect({ kind: 'set_wallpaper', wallpaperUrl: finalUrl, loop, ...(title ? { title } : {}) });
              toolOutput = `success: live video wallpaper set (url=${finalUrl}, mode=${mode}, loop=${loop}${title ? `, title=${title}` : ''})`;
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              appendDebugLine('error', 'VideoGen', msg);
              emitEvent(job, 'video_state', { status: 'error', stage: 'error', percent: 0, error: msg });
              toolOutput = `error: ${msg}`;
            }
          }
        } else if (name === 'list_album_images') {
          executedToolLabels.push('list_album_images');
          const limit = Number(params.limit) || 20;
          const items = listAlbumImagesServer({ user, sessionPath, limit });
          toolOutput =
            items.length === 0
              ? 'Album is empty (no saved images yet).'
              : JSON.stringify(items, null, 2);
        } else if (name === 'view_image') {
          executedToolLabels.push('view_image');
          let targetUrl = String(params.image_url || params.url || params.id || '').trim();
          if (!targetUrl) {
            toolOutput = 'error: image_url is required';
          } else {
            // Allow passing an Album image id directly
            if (
              !targetUrl.startsWith('/') &&
              !targetUrl.startsWith('data:') &&
              !/^https?:\/\//i.test(targetUrl)
            ) {
              const items = listAlbumImagesServer({ user, sessionPath, limit: 100 });
              const found = items.find((item) => item.id === targetUrl);
              if (found?.src) targetUrl = found.src;
            }
            const { buffer, mimeType } = await resolveImageBytes(targetUrl, user, signal);
            if (!mimeType.startsWith('image/')) {
              toolOutput = `error: cannot visually inspect non-image media (${mimeType})`;
            } else if (buffer.length > 12 * 1024 * 1024) {
              toolOutput = `error: image is too large to attach (${(buffer.length / (1024 * 1024)).toFixed(1)} MB > 12 MB limit)`;
            } else {
              const dataUrl = `data:${mimeType};base64,${buffer.toString('base64')}`;
              pendingVisionImages.push({ label: targetUrl, dataUrl });
              const kb = Math.max(1, Math.round(buffer.length / 1024));
              toolOutput = `success: loaded image (${mimeType}, ${kb} KB) into your vision context — inspect the attached image below.`;
            }
          }
        } else if (name === 'write_user_file') {
          executedToolLabels.push('write_user_file');
          const relRaw = String(params.path || params.file_path || '')
            .replace(/\\/g, '/')
            .replace(/^\/+/, '')
            .trim();
          const content = String(params.content ?? '');
          if (!relRaw) {
            toolOutput = 'error: path is required';
          } else {
            const bytes = Buffer.byteLength(content, 'utf8');
            const quota = checkUserStorageQuota(user, bytes);
            if (!quota.allowed) {
              toolOutput = `error: ${quota.error || 'Storage quota exceeded'}`;
            } else {
              const filesRoot = getUserFilesDir(user);
              mkdirSync(filesRoot, { recursive: true });
              const target = resolve(filesRoot, relRaw);
              const relCheck = relative(filesRoot, target);
              if (!relCheck || relCheck.startsWith('..') || isAbsolute(relCheck)) {
                toolOutput = 'error: path must stay inside the Files folder';
              } else {
                mkdirSync(dirname(target), { recursive: true });
                writeFileSync(target, content, 'utf8');
                const normPath = relCheck.replace(/\\/g, '/');
                toolOutput = JSON.stringify({
                  status: 'success',
                  path: normPath,
                  size: bytes,
                  downloadUrl: `/api/files/download?path=${encodeURIComponent(normPath)}`,
                });
              }
            }
          }
        } else if (name === 'list_user_files') {
          executedToolLabels.push('list_user_files');
          const relDir = String(params.directory || params.path || '')
            .replace(/\\/g, '/')
            .replace(/^\/+/, '')
            .replace(/\/+$/, '')
            .trim();
          const filesRoot = getUserFilesDir(user);
          mkdirSync(filesRoot, { recursive: true });
          const targetDir = relDir ? resolve(filesRoot, relDir) : filesRoot;
          const relCheck = relative(filesRoot, targetDir);
          if (relCheck.startsWith('..') || isAbsolute(relCheck)) {
            toolOutput = 'error: directory must stay inside the Files folder';
          } else if (!existsSync(targetDir) || !statSync(targetDir).isDirectory()) {
            toolOutput = `error: directory not found: ${relDir || '/'}`;
          } else {
            const entries = readdirSync(targetDir, { withFileTypes: true })
              .filter((e) => !e.name.startsWith('.'))
              .map((e) => {
                const full = join(targetDir, e.name);
                const relPath = relative(filesRoot, full).replace(/\\/g, '/');
                const st = statSync(full);
                return {
                  name: e.name,
                  type: e.isDirectory() ? 'dir' : 'file',
                  path: relPath,
                  size: e.isDirectory() ? 0 : st.size,
                  ...(e.isDirectory()
                    ? {}
                    : { downloadUrl: `/api/files/download?path=${encodeURIComponent(relPath)}` }),
                };
              })
              .sort((a, b) =>
                a.type !== b.type ? (a.type === 'dir' ? -1 : 1) : a.name.localeCompare(b.name),
              );
            toolOutput = JSON.stringify({ directory: relDir || '/', entries }, null, 2);
          }
        } else if (name === 'read_user_file') {
          executedToolLabels.push('read_user_file');
          const relRaw = String(params.path || params.file_path || '')
            .replace(/\\/g, '/')
            .replace(/^\/+/, '')
            .trim();
          if (!relRaw) {
            toolOutput = 'error: path is required';
          } else {
            const filesRoot = getUserFilesDir(user);
            const target = resolve(filesRoot, relRaw);
            const relCheck = relative(filesRoot, target);
            if (!relCheck || relCheck.startsWith('..') || isAbsolute(relCheck)) {
              toolOutput = 'error: path must stay inside the Files folder';
            } else if (!existsSync(target) || !statSync(target).isFile()) {
              toolOutput = `error: file not found in Files folder: ${relRaw}`;
            } else {
              const st = statSync(target);
              if (st.size > 200 * 1024) {
                toolOutput = `error: file is too large to read as text (${Math.round(st.size / 1024)} KB > 200 KB limit)`;
              } else {
                const buf = readFileSync(target);
                if (buf.subarray(0, 1024).includes(0)) {
                  toolOutput = `error: ${relRaw} appears to be a binary file (use view_image for images)`;
                } else {
                  toolOutput = buf.toString('utf8');
                }
              }
            }
          }
        }
      } catch (err) {
        toolOutput = `error: ${err instanceof Error ? err.message : String(err)}`;
      }

      emitEvent(job, 'tool_result', { name, id: tc.id, result: toolOutput.slice(0, 500) });
      currentMessages = [
        ...currentMessages,
        { role: 'tool', content: toolOutput, tool_call_id: tc.id },
      ];
    }

    if (clientCalls.length > 0 && !signal.aborted) {
      for (const tc of clientCalls) {
        executedToolLabels.push(tc.function.name);
        emitEvent(job, 'tool_start', { name: tc.function.name, id: tc.id });
      }
      const results = await waitForClientToolResults(job, clientCalls, signal);
      for (const item of results) {
        let contentStr = String(item.content ?? '');
        try {
          const parsed = JSON.parse(contentStr);
          if (
            parsed &&
            typeof parsed === 'object' &&
            typeof parsed.__visionImageUrl === 'string' &&
            parsed.__visionImageUrl.startsWith('data:image/')
          ) {
            pendingVisionImages.push({
              label: parsed.label || 'UI Screenshot',
              dataUrl: parsed.__visionImageUrl,
            });
            contentStr = String(parsed.message || 'Captured UI screenshot.');
          }
        } catch {
          // normal non-JSON tool result
        }
        currentMessages = [
          ...currentMessages,
          { role: 'tool', content: contentStr, tool_call_id: item.tool_call_id },
        ];
        emitEvent(job, 'tool_result', {
          name: clientCalls.find((c) => c.id === item.tool_call_id)?.function.name || 'client_tool',
          id: item.tool_call_id,
          result: contentStr.slice(0, 500),
        });
      }
    }

    const appendedTools = currentMessages.slice(toolResultStart).filter((m) => m.role === 'tool');
    if (appendedTools.length > 0) {
      lastToolResult = appendedTools[appendedTools.length - 1].content;
    }

    if (pendingVisionImages.length > 0 && !signal.aborted) {
      for (const img of pendingVisionImages) {
        currentMessages = [
          ...currentMessages,
          {
            role: 'user',
            content: `[Vision inspection of ${img.label}]`,
            imageUrl: img.dataUrl,
          },
        ];
      }
    }

    if (signal.aborted) break;

    if (pendingReply) {
      finalAssistantMessage = buildAssistantMessage({
        content: pendingReply.content,
        reasoning: pendingReply.reasoning,
        emotion: pendingReply.emotion,
        suggestedReplies: pendingReply.replies,
      });
      break;
    }

    // Loop-detection guard (same as P0 turn model)
    const sig = response.toolCalls.map((t) => `${t.function.name}:${t.function.arguments}`).join('|');
    const seen = (signatureCounts.get(sig) ?? 0) + 1;
    signatureCounts.set(sig, seen);
    if (seen >= 2) {
      await forceReply();
      break;
    }

    // Reset streaming buffer before next iteration so the final reply starts clean
    streamedContent = '';
    emitEvent(job, 'reset_stream', {});
  }

  if (!finalAssistantMessage && !signal.aborted) {
    await forceReply();
  }

  // If cancelled mid-stream with partial text, preserve what was generated
  if (!finalAssistantMessage && signal.aborted && streamedContent.trim()) {
    finalAssistantMessage = buildAssistantMessage({
      content: streamedContent.trim(),
      reasoning: streamedReasoning.trim() || undefined,
    });
  }

  // Commit final assistant message directly to disk so all devices stay in sync
  let committedSnapshot = null;
  if (commitToChat && sessionPath && chatId && finalAssistantMessage) {
    const snap = loadChatSnapshotServer(user, sessionPath, chatId, existingSnapshot);
    if (replaceLastAssistant && snap.messages.length > 0) {
      const lastIdx = snap.messages.length - 1;
      if (snap.messages[lastIdx].role === 'assistant') {
        snap.messages = [...snap.messages.slice(0, lastIdx), finalAssistantMessage];
      } else {
        snap.messages = [...snap.messages, finalAssistantMessage];
      }
      if (snap.chatHistory.length > 0 && snap.chatHistory[snap.chatHistory.length - 1].role === 'assistant') {
        snap.chatHistory = [
          ...snap.chatHistory.slice(0, -1),
          { role: 'assistant', content: finalAssistantMessage.content },
        ];
      } else {
        snap.chatHistory = [
          ...snap.chatHistory,
          { role: 'assistant', content: finalAssistantMessage.content },
        ];
      }
    } else {
      snap.messages = [...snap.messages, finalAssistantMessage];
      snap.chatHistory = [
        ...snap.chatHistory,
        { role: 'assistant', content: finalAssistantMessage.content },
      ];
    }
    if (finalAssistantMessage.suggestedReplies) {
      snap.suggestedReplies = finalAssistantMessage.suggestedReplies;
    }
    committedSnapshot = saveChatSnapshotServer(user, sessionPath, chatId, snap);
    job.committed = true;
  }

  job.assistantMessage = finalAssistantMessage;
  job.sideEffects = sideEffects;
  job.result = {
    assistantMessage: finalAssistantMessage,
    sideEffects,
    committed: job.committed,
    snapshot: committedSnapshot,
  };
}

// ============================================================================
// Durable Image & Video Background Job Runners
// ============================================================================

async function runImageJob(job, payload, user) {
  const signal = job.controller.signal;
  const effectiveCfg = resolveEffectiveConfig(user);
  const isAdmin = !user || user.role === 'admin' || user.primary;
  const config =
    isAdmin && payload.config
      ? payload.config
      : effectiveCfg.imageGen || payload.config;
  const prompt = String(payload.prompt || '').trim();
  if (!prompt) throw new Error('Prompt is required');

  const onStatus = (stage) => {
    job.stage = stage;
    emitEvent(job, 'status', { stage });
  };

  onStatus('Generating image…');
  const img = await generateImageServer(prompt, config, signal, onStatus);
  const entry = saveGeneratedImageToSession({
    user,
    sessionPath: payload.sessionPath || '',
    buffer: img.buffer,
    mimeType: img.mimeType,
    prompt,
    imageId: payload.imageId || `img-${Date.now()}`,
    subdir: payload.subdir || 'imagestudio/data/images',
  });
  job.result = { entry };
  job.committed = true;
  emitEvent(job, 'side_effect', { kind: 'gallery_updated', entry });
}

async function runVideoJob(job, payload, user) {
  const signal = job.controller.signal;
  const effectiveCfg = resolveEffectiveConfig(user);
  const isAdmin = !user || user.role === 'admin' || user.primary;
  const config =
    isAdmin && payload.config
      ? payload.config
      : effectiveCfg.imageGen || payload.config;

  const onStatus = (stage) => {
    job.stage = stage;
    emitEvent(job, 'status', { stage });
  };

  const video = await generateVideoH3Server({
    config,
    imageUrl: payload.imageUrl,
    prompt: payload.prompt || '',
    seconds: Number(payload.seconds) || 4,
    aspectRatio: payload.aspectRatio || '16:9 (Widescreen)',
    user,
    signal,
    onStatus,
  });

  const saved = saveGeneratedVideoToSession({
    user,
    sessionPath: payload.sessionPath || '',
    characterId: payload.characterId || '',
    buffer: video.buffer,
    mimeType: video.mimeType,
    filename: video.filename,
  });

  job.result = {
    ...saved,
    prompt: payload.prompt || '',
    seconds: Number(payload.seconds) || 4,
    emotion: payload.emotion || '',
    characterId: payload.characterId || '',
  };
  job.committed = true;
}

// ============================================================================
// Job Lifecycle & HTTP/SSE Middleware
// ============================================================================

function startServerJob(kind, payload, user, runner) {
  const map = getUserJobsMap(user);
  const jobsDir = getUserJobsDir(user);
  const userKey = getUserKey(user);

  // Prevent concurrent chat jobs for the same chatId
  if (kind === 'chat' && payload.chatId) {
    for (const existing of map.values()) {
      if (
        existing.kind === 'chat' &&
        existing.status === 'running' &&
        existing.chatId === payload.chatId &&
        existing.sessionPath === (payload.sessionPath || null)
      ) {
        return { conflict: existing };
      }
    }
  }

  const now = Date.now();
  const controller = new AbortController();
  const job = {
    id: randomUUID(),
    kind,
    userKey,
    jobsDir,
    sessionPath: payload.sessionPath || null,
    chatId: payload.chatId || null,
    characterId: payload.characterId || null,
    status: 'running',
    stage: 'Starting…',
    eventCount: 0,
    createdAt: now,
    updatedAt: now,
    committed: false,
    assistantMessage: null,
    sideEffects: [],
    result: null,
    error: null,
    events: [],
    subscribers: new Set(),
    controller,
    pendingClientTools: null,
    writeQueue: Promise.resolve(),
  };

  map.set(job.id, job);
  persistJob(job);

  void (async () => {
    try {
      await runner(job, payload, user);
      job.status = controller.signal.aborted ? 'cancelled' : 'done';
      job.stage = job.status === 'done' ? 'Done' : 'Cancelled';
    } catch (err) {
      if (controller.signal.aborted) {
        job.status = 'cancelled';
        job.stage = 'Cancelled';
      } else {
        job.status = 'error';
        job.stage = 'Error';
        job.error = err instanceof Error ? err.message : String(err);
        appendDebugLine('error', 'serverJobs', `${job.id} ${job.kind || job.tool || ''} failed: ${job.error}`);
      }
    } finally {
      job.updatedAt = Date.now();
      job.controller = null;
      persistJob(job);
      emitEvent(job, 'done', {
        status: job.status,
        error: job.error,
        assistantMessage: job.assistantMessage,
        sideEffects: job.sideEffects,
        result: job.result,
        committed: job.committed,
      });
      // Close all live SSE listeners cleanly after flushing terminal event
      for (const sub of [...job.subscribers]) {
        try {
          sub(null);
        } catch {
          // ignore
        }
      }
      job.subscribers.clear();
      pruneUserJobs(map);
    }
  })();

  return { job };
}

function sendJson(res, status, body) {
  if (res.headersSent || res.writableEnded) return;
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function endQuietly(res) {
  try {
    if (!res.writableEnded) res.end();
  } catch {
    // ignore
  }
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_REQUEST_BYTES) throw new Error('Request body too large');
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function writeSseRecord(res, record) {
  let frame = `id: ${record.seq}\n`;
  if (record.event) frame += `event: ${record.event}\n`;
  const text = typeof record.data === 'string' ? record.data : JSON.stringify(record.data);
  for (const line of text.split('\n')) {
    frame += `data: ${line}\n`;
  }
  frame += '\n';
  res.write(frame);
}

function streamJobEvents(req, res, url, job) {
  let after = Number(url.searchParams.get('after') ?? req.headers['last-event-id'] ?? -1);
  if (!Number.isFinite(after) || after < -1) after = -1;

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();

  // Replay all events after `after`
  const history = loadEventsFromDisk(job);
  for (const ev of history) {
    if (ev.seq > after) {
      writeSseRecord(res, ev);
      after = ev.seq;
    }
  }

  if (job.status !== 'running') {
    endQuietly(res);
    return;
  }

  let closed = false;
  const keepalive = setInterval(() => {
    if (closed || res.writableEnded) return;
    try {
      res.write(': keepalive\n\n');
    } catch {
      cleanup();
    }
  }, 15_000);

  const subscriber = (record) => {
    if (closed || res.writableEnded) return;
    if (record === null) {
      cleanup();
      endQuietly(res);
      return;
    }
    if (record.seq > after) {
      try {
        writeSseRecord(res, record);
        after = record.seq;
      } catch {
        cleanup();
      }
    }
  };

  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(keepalive);
    job.subscribers.delete(subscriber);
  };

  job.subscribers.add(subscriber);
  req.on('close', cleanup);
  res.on('close', cleanup);
}

async function handleJobsRequest(req, res, url) {
  const user = req.openroomUser || null;
  const map = getUserJobsMap(user);
  const rest = url.pathname.slice('/api/jobs'.length);
  const parts = rest.split('/').filter(Boolean);

  // GET /api/jobs
  if (parts.length === 0 && req.method === 'GET') {
    const kind = url.searchParams.get('kind');
    const chatId = url.searchParams.get('chatId');
    const sessionPath = url.searchParams.get('sessionPath');
    const status = url.searchParams.get('status');
    const list = [...map.values()]
      .filter(
        (j) =>
          (!kind || j.kind === kind) &&
          (!chatId || j.chatId === chatId) &&
          (!sessionPath || j.sessionPath === sessionPath) &&
          (!status || j.status === status),
      )
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 50)
      .map(jobSnapshot);
    sendJson(res, 200, { jobs: list });
    return;
  }

  // GET /api/jobs/active?kind=chat&sessionPath=...&chatId=...
  if (parts.length === 1 && parts[0] === 'active' && req.method === 'GET') {
    const kind = url.searchParams.get('kind') || 'chat';
    const chatId = url.searchParams.get('chatId');
    const sessionPath = url.searchParams.get('sessionPath');
    const running = [...map.values()]
      .filter(
        (j) =>
          j.kind === kind &&
          j.status === 'running' &&
          (!chatId || j.chatId === chatId) &&
          (!sessionPath || j.sessionPath === sessionPath),
      )
      .sort((a, b) => b.createdAt - a.createdAt)[0];
    sendJson(res, 200, { job: running ? jobSnapshot(running) : null });
    return;
  }

  // POST /api/jobs/chat | /api/jobs/image | /api/jobs/video
  if (parts.length === 1 && req.method === 'POST') {
    if (parts[0] === 'cancel-all') {
      let count = 0;
      for (const job of map.values()) {
        if (job.status === 'running' && job.controller) {
          job.controller.abort();
          count++;
        }
      }
      sendJson(res, 200, { cancelled: count });
      return;
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
      return;
    }

    if (parts[0] === 'chat') {
      const started = startServerJob('chat', body, user, runChatTurnJob);
      if (started.conflict) {
        sendJson(res, 409, {
          error: 'A generation is already running for this chat',
          activeJobId: started.conflict.id,
          job: jobSnapshot(started.conflict),
        });
        return;
      }
      sendJson(res, 202, { jobId: started.job.id, job: jobSnapshot(started.job) });
      return;
    }

    if (parts[0] === 'image') {
      const started = startServerJob('image', body, user, runImageJob);
      sendJson(res, 202, { jobId: started.job.id, job: jobSnapshot(started.job) });
      return;
    }

    if (parts[0] === 'video') {
      const started = startServerJob('video', body, user, runVideoJob);
      sendJson(res, 202, { jobId: started.job.id, job: jobSnapshot(started.job) });
      return;
    }
  }

  // /api/jobs/:id[/:action]
  const id = parts[0];
  const job = id ? map.get(id) : null;
  if (!job) {
    sendJson(res, 404, { error: 'Job not found' });
    return;
  }

  if (parts.length === 1) {
    if (req.method === 'GET') {
      sendJson(res, 200, jobSnapshot(job));
      return;
    }
    if (req.method === 'DELETE') {
      if (job.controller) job.controller.abort();
      map.delete(id);
      for (const p of [jobFilePath(job.jobsDir, id), eventsFilePath(job.jobsDir, id)]) {
        try {
          unlinkSync(p);
        } catch {
          // already gone
        }
      }
      sendJson(res, 200, { ok: true });
      return;
    }
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  if (parts.length === 2 && parts[1] === 'events' && req.method === 'GET') {
    streamJobEvents(req, res, url, job);
    return;
  }

  if (parts.length === 2 && parts[1] === 'cancel' && req.method === 'POST') {
    if (job.controller && job.status === 'running') {
      job.controller.abort();
    }
    sendJson(res, 200, jobSnapshot(job));
    return;
  }

  if (parts.length === 2 && parts[1] === 'tool-results' && req.method === 'POST') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
      return;
    }
    const pending = job.pendingClientTools;
    if (!pending || pending.batchId !== body.batchId) {
      sendJson(res, 409, { error: 'No matching pending client tool batch' });
      return;
    }
    pending.resolve(Array.isArray(body.results) ? body.results : []);
    sendJson(res, 200, { ok: true });
    return;
  }

  sendJson(res, 404, { error: 'Not found' });
}

export function serverJobsMiddleware(req, res, next) {
  const url = new URL(req.url || '/', 'http://localhost');
  if (!url.pathname.startsWith('/api/jobs')) {
    next();
    return;
  }
  handleJobsRequest(req, res, url).catch((err) => {
    if (res.headersSent) {
      endQuietly(res);
      return;
    }
    sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
  });
}

/** Test helper: clear in-memory cache so tests with different OPENROOM_DATA_DIR start fresh. */
export function _resetServerJobsForTests() {
  for (const map of jobsByUser.values()) {
    for (const job of map.values()) {
      if (job.controller) job.controller.abort();
    }
  }
  jobsByUser.clear();
}
