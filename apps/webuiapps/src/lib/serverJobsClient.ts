/**
 * Client library for OpenBloom's durable server-side jobs (/api/jobs).
 *
 * Supports:
 * - Starting & re-attaching to durable streaming chat turns (SSE)
 * - Submitting client-side UI tool results (app_action, list_apps, finish_target)
 * - Starting & tracking background Image Studio and Animation Studio (H3) jobs
 * - Explicit user cancellation (without cancelling on tab sleep/disconnect!)
 */

import type { ChatMessage, ToolCall, ToolDef } from './llmClient';
import type { LLMConfig } from './llmModels';
import type { ImageGenConfig } from './imageGenClient';
import type { ChatHistoryData } from './chatHistoryStorage';

export type ServerJobStatus = 'running' | 'done' | 'error' | 'cancelled' | 'interrupted';

export interface ServerJobSideEffect {
  kind:
    | 'html_apps_changed'
    | 'gallery_updated'
    | 'memory_saved'
    | 'canvas'
    | 'file_updated'
    | 'set_wallpaper';
  openAppId?: number;
  renameAppId?: number;
  title?: string;
  canvas?: { id: string; title: string; html: string };
  entry?: { id: string; prompt: string; src: string; createdAt: number };
  filePath?: string;
  wallpaperUrl?: string;
  loop?: boolean;
}

export interface ServerAssistantMessage {
  id: string;
  role: 'assistant';
  content: string;
  reasoning?: string;
  emotion?: string;
  suggestedReplies?: string[];
  toolCalls?: string[];
  canvas?: { id: string; title: string; html: string };
}

export interface ServerJobRecord {
  id: string;
  kind: 'chat' | 'image' | 'video';
  sessionPath: string | null;
  chatId: string | null;
  characterId: string | null;
  status: ServerJobStatus;
  stage: string;
  eventCount: number;
  createdAt: number;
  updatedAt: number;
  committed: boolean;
  assistantMessage: ServerAssistantMessage | null;
  sideEffects: ServerJobSideEffect[];
  result: Record<string, unknown> | null;
  error: string | null;
}

export interface StartChatJobPayload {
  sessionPath: string;
  chatId: string;
  characterId?: string;
  fullMessages: ChatMessage[];
  tools: ToolDef[];
  config?: LLMConfig | null;
  imageGenConfig?: ImageGenConfig | null;
  disableThinking?: boolean;
  requestOverrides?: Record<string, number | string>;
  textCompletion?: {
    enabled: boolean;
    template?: {
      systemPrefix: string;
      systemSuffix: string;
      userPrefix: string;
      userSuffix: string;
      assistantPrefix: string;
      assistantSuffix: string;
    };
    stopStrings?: string[];
  };
  maxIterations?: number;
  baseImageUrl?: string;
  commitToChat?: boolean;
  replaceLastAssistant?: boolean;
  userMessage?: { id: string; role: 'user'; content: string; imageUrl?: string };
  existingSnapshot?: ChatHistoryData;
}

export interface StreamCallbacks {
  onDelta?: (delta: { content?: string; reply?: string; reasoning?: string }) => void;
  onResetStream?: () => void;
  onToolStart?: (ev: { name: string; id: string }) => void;
  onToolResult?: (ev: { name: string; id: string; result: string }) => void;
  onSideEffect?: (effect: ServerJobSideEffect) => void;
  onImageState?: (state: {
    status: 'queued' | 'generating' | 'done' | 'error';
    prompt?: string;
    id?: string;
    src?: string;
    error?: string;
  }) => void;
  onVideoState?: (state: {
    status: 'resolving' | 'downloading' | 'merging' | 'done' | 'error';
    stage?: string;
    percent?: number;
    title?: string;
    speed?: string;
    eta?: string;
    error?: string;
  }) => void;
  onStatus?: (stage: string) => void;
  onClientTools?: (batch: { batchId: string; toolCalls: ToolCall[] }) => void;
}

export interface JobDoneResult {
  status: ServerJobStatus;
  error: string | null;
  assistantMessage: ServerAssistantMessage | null;
  sideEffects: ServerJobSideEffect[];
  result: Record<string, unknown> | null;
  committed: boolean;
}

export async function startChatJob(
  payload: StartChatJobPayload,
): Promise<{ jobId: string; job: ServerJobRecord; conflict?: boolean }> {
  const res = await fetch('/api/jobs/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as {
    jobId?: string;
    activeJobId?: string;
    job?: ServerJobRecord;
    error?: string;
  };
  if (res.status === 409 && data.activeJobId && data.job) {
    return { jobId: data.activeJobId, job: data.job, conflict: true };
  }
  if (!res.ok || !data.jobId || !data.job) {
    throw new Error(data.error || `Failed to start chat job (${res.status})`);
  }
  return { jobId: data.jobId, job: data.job };
}

export async function startImageJob(payload: {
  sessionPath: string;
  prompt: string;
  config?: ImageGenConfig | null;
  imageId?: string;
  subdir?: string;
}): Promise<{ jobId: string; job: ServerJobRecord }> {
  const res = await fetch('/api/jobs/image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as { jobId?: string; job?: ServerJobRecord; error?: string };
  if (!res.ok || !data.jobId || !data.job) {
    throw new Error(data.error || `Failed to start image job (${res.status})`);
  }
  return { jobId: data.jobId, job: data.job };
}

export async function startVideoJob(payload: {
  sessionPath: string;
  characterId?: string;
  imageUrl: string;
  prompt: string;
  seconds: number;
  aspectRatio?: string;
  emotion?: string;
  config?: ImageGenConfig | null;
}): Promise<{ jobId: string; job: ServerJobRecord }> {
  const res = await fetch('/api/jobs/video', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as { jobId?: string; job?: ServerJobRecord; error?: string };
  if (!res.ok || !data.jobId || !data.job) {
    throw new Error(data.error || `Failed to start video job (${res.status})`);
  }
  return { jobId: data.jobId, job: data.job };
}

export async function fetchActiveJob(params: {
  kind: 'chat' | 'image' | 'video';
  sessionPath?: string;
  chatId?: string;
}): Promise<ServerJobRecord | null> {
  try {
    const q = new URLSearchParams({ kind: params.kind });
    if (params.sessionPath) q.set('sessionPath', params.sessionPath);
    if (params.chatId) q.set('chatId', params.chatId);
    const res = await fetch(`/api/jobs/active?${q.toString()}`, { cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as { job?: ServerJobRecord | null };
    return data.job ?? null;
  } catch {
    return null;
  }
}

export async function listServerJobs(params?: {
  kind?: 'chat' | 'image' | 'video';
  sessionPath?: string;
  chatId?: string;
  status?: ServerJobStatus;
}): Promise<ServerJobRecord[]> {
  try {
    const q = new URLSearchParams();
    if (params?.kind) q.set('kind', params.kind);
    if (params?.sessionPath) q.set('sessionPath', params.sessionPath);
    if (params?.chatId) q.set('chatId', params.chatId);
    if (params?.status) q.set('status', params.status);
    const res = await fetch(`/api/jobs?${q.toString()}`, { cache: 'no-store' });
    if (!res.ok) return [];
    const data = (await res.json()) as { jobs?: ServerJobRecord[] };
    return Array.isArray(data.jobs) ? data.jobs : [];
  } catch {
    return [];
  }
}

export async function fetchServerJob(jobId: string): Promise<ServerJobRecord | null> {
  try {
    const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as ServerJobRecord;
  } catch {
    return null;
  }
}

export async function cancelServerJob(jobId: string): Promise<void> {
  try {
    await fetch(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
  } catch {
    // ignore network errors during cancel
  }
}

export async function cancelAllServerJobs(): Promise<void> {
  try {
    await fetch('/api/jobs/cancel-all', { method: 'POST' });
  } catch {
    // ignore
  }
}

export async function submitClientToolResults(
  jobId: string,
  batchId: string,
  results: Array<{ tool_call_id: string; content: string }>,
): Promise<void> {
  await fetch(`/api/jobs/${encodeURIComponent(jobId)}/tool-results`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ batchId, results }),
  });
}

function parseSseFrame(frame: string): { id?: number; event: string; data: string } | null {
  let id: number | undefined;
  let event = 'message';
  const data: string[] = [];
  for (const rawLine of frame.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('id:')) {
      const parsed = Number(line.slice(3).trim());
      if (Number.isFinite(parsed)) id = parsed;
    } else if (line.startsWith('event:')) {
      event = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      data.push(line.slice(5).replace(/^ /, ''));
    }
  }
  if (data.length === 0) return null;
  return { id, event, data: data.join('\n') };
}

/**
 * Subscribe to a server job's SSE stream and resolve when the job finishes.
 * Aborting `detachSignal` only detaches the browser listener — it does NOT
 * cancel the server job (call `cancelServerJob(jobId)` for an explicit Stop).
 */
export async function followServerJob(
  jobId: string,
  callbacks: StreamCallbacks = {},
  detachSignal?: AbortSignal,
): Promise<JobDoneResult> {
  let lastEventId = -1;

  for (let attempt = 0; attempt < 5; attempt++) {
    if (detachSignal?.aborted) {
      throw new DOMException('Detached', 'AbortError');
    }

    let res: Response;
    try {
      res = await fetch(
        `/api/jobs/${encodeURIComponent(jobId)}/events?after=${encodeURIComponent(String(lastEventId))}`,
        {
          headers: lastEventId >= 0 ? { 'Last-Event-ID': String(lastEventId) } : undefined,
          cache: 'no-store',
          signal: detachSignal,
        },
      );
    } catch (err) {
      if (detachSignal?.aborted) throw err;
      // Network hiccup — briefly retry and check job status
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      continue;
    }

    if (!res.ok) {
      throw new Error(`Job stream error ${res.status}`);
    }

    if (!res.body) break;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let terminal: JobDoneResult | null = null;

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let match;
        while ((match = /\r?\n\r?\n/.exec(buffer))) {
          const rawFrame = buffer.slice(0, match.index);
          buffer = buffer.slice(match.index + match[0].length);
          const parsed = parseSseFrame(rawFrame);
          if (!parsed) continue;
          if (parsed.id !== undefined) lastEventId = parsed.id;

          let payload: Record<string, unknown> = {};
          try {
            payload = JSON.parse(parsed.data) as Record<string, unknown>;
          } catch {
            continue;
          }

          if (parsed.event === 'delta') {
            callbacks.onDelta?.(
              payload as { content?: string; reply?: string; reasoning?: string },
            );
          } else if (parsed.event === 'reset_stream') {
            callbacks.onResetStream?.();
          } else if (parsed.event === 'tool_start') {
            callbacks.onToolStart?.(payload as { name: string; id: string });
          } else if (parsed.event === 'tool_result') {
            callbacks.onToolResult?.(payload as { name: string; id: string; result: string });
          } else if (parsed.event === 'side_effect') {
            callbacks.onSideEffect?.(payload as unknown as ServerJobSideEffect);
          } else if (parsed.event === 'image_state') {
            callbacks.onImageState?.(
              payload as {
                status: 'queued' | 'generating' | 'done' | 'error';
                prompt?: string;
                id?: string;
                src?: string;
                error?: string;
              },
            );
          } else if (parsed.event === 'video_state') {
            callbacks.onVideoState?.(
              payload as {
                status: 'resolving' | 'downloading' | 'merging' | 'done' | 'error';
                stage?: string;
                percent?: number;
                title?: string;
                speed?: string;
                eta?: string;
                error?: string;
              },
            );
          } else if (parsed.event === 'status') {
            if (typeof payload.stage === 'string') callbacks.onStatus?.(payload.stage);
          } else if (parsed.event === 'client_tools') {
            callbacks.onClientTools?.(payload as { batchId: string; toolCalls: ToolCall[] });
          } else if (parsed.event === 'done') {
            terminal = payload as unknown as JobDoneResult;
          }
        }
      }
    } catch (err) {
      if (detachSignal?.aborted) throw err;
      // Stream dropped mid-flight (e.g. phone woke up); retry from lastEventId
    }

    if (terminal) return terminal;

    // Check job snapshot in case it finished while we were reconnecting
    const snap = await fetchServerJob(jobId);
    if (snap && snap.status !== 'running') {
      return {
        status: snap.status,
        error: snap.error,
        assistantMessage: snap.assistantMessage,
        sideEffects: snap.sideEffects ?? [],
        result: snap.result,
        committed: snap.committed,
      };
    }
    await new Promise((r) => setTimeout(r, 800));
  }

  // Final fallback poll
  const finalSnap = await fetchServerJob(jobId);
  if (finalSnap) {
    return {
      status: finalSnap.status,
      error: finalSnap.error,
      assistantMessage: finalSnap.assistantMessage,
      sideEffects: finalSnap.sideEffects ?? [],
      result: finalSnap.result,
      committed: finalSnap.committed,
    };
  }
  throw new Error('Lost connection to generation job');
}
