const BASE = '/api/llamaswap';
const LOAD_TIMEOUT_MS = 10 * 60_000;
const POLL_MS = 500;

export interface RouterModel {
  id: string;
  name?: string;
  status?: { value?: string };
  meta?: { llamaswap?: Record<string, unknown> };
}

export interface RunningModel {
  model: string;
  state: string;
  cmd: string;
  proxy: string;
  ttl: number;
  name: string;
  description: string;
}

export interface ModelStatusEntry {
  id: string;
  name: string;
  description: string;
  state: string;
  unlisted: boolean;
  peerID: string;
}

export interface InflightRequest {
  id: string;
  model: string;
  method: string;
  req_path: string;
  remote_ip: string;
  timestamp: string;
  resp_bytes: number;
  elapsed_ms: number;
}

export interface ActivityTokens {
  input_tokens: number;
  output_tokens: number;
  cache_tokens: number;
  draft_tokens: number;
  prompt_per_second: number;
  tokens_per_second: number;
}

export interface ActivityRow {
  id: number;
  timestamp: string;
  model: string;
  req_path: string;
  resp_status_code: number;
  duration_ms: number;
  tokens?: ActivityTokens;
}

export interface ActivityPage {
  data: ActivityRow[];
  page: number;
  limit: number;
  total: number;
  total_pages: number;
}

export interface ConfigInfo {
  path: string;
  modelCount: number;
  models: string[];
  errors: string[];
}

export interface ConfigModelInfo {
  path: string;
  id: string;
  entryText: string;
  startLine: number;
  endLine: number;
}

export type LlamaSwapEvent =
  | { type: 'modelStatus'; models: ModelStatusEntry[] }
  | { type: 'inflightSnapshot'; requests: InflightRequest[] }
  | { type: 'inflightUpsert'; request: InflightRequest }
  | { type: 'inflightRemove'; id: string }
  | { type: 'logData'; text: string }
  | { type: 'activity' }
  | { type: 'unknown'; name: string; data: string };

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

async function postJson<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${await res.text()}`);
  const text = await res.text();
  return text ? (JSON.parse(text) as T) : ({} as T);
}

export async function fetchHealth(): Promise<string> {
  const res = await fetch(`${BASE}/health`);
  return res.ok ? (await res.text()).trim() : `error ${res.status}`;
}

export async function fetchModels(): Promise<RouterModel[]> {
  const data = await getJson<{ data?: RouterModel[] }>(`${BASE}/v1/models`);
  return data.data ?? [];
}

export async function fetchRunning(): Promise<RunningModel[]> {
  const data = await getJson<{ running?: RunningModel[] }>(`${BASE}/running`);
  return data.running ?? [];
}

export async function fetchActivity(
  query: {
    model?: string;
    page?: number;
    limit?: number;
  } = {},
): Promise<ActivityPage> {
  const params = new URLSearchParams();
  if (query.model) params.set('model', query.model);
  params.set('page', String(query.page ?? 1));
  params.set('limit', String(query.limit ?? 50));
  return getJson<ActivityPage>(`${BASE}/api/metrics/activity?${params.toString()}`);
}

export async function cancelInflight(id: string): Promise<'cancelled' | 'finished'> {
  const res = await fetch(`${BASE}/api/inflight/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
  });
  if (res.status === 404) return 'finished';
  if (!res.ok) throw new Error(`cancel -> ${res.status}`);
  return 'cancelled';
}

export async function unloadModel(id: string): Promise<void> {
  await postJson(`${BASE}/api/models/unload/${encodeURIComponent(id)}`);
}

export async function unloadAll(): Promise<void> {
  await postJson(`${BASE}/api/models/unload`);
}

export async function loadModel(id: string): Promise<void> {
  const controller = new AbortController();
  const trigger = fetch(`${BASE}/upstream/${encodeURIComponent(id)}/v1/models`, {
    signal: controller.signal,
  }).catch(() => undefined);

  try {
    const deadline = Date.now() + LOAD_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const running = await fetchRunning();
      const entry = running.find((r) => r.model === id);
      if (entry?.state === 'ready') return;
      await sleep(POLL_MS);
    }
    throw new Error(`model ${id} did not become ready`);
  } finally {
    controller.abort();
    void trigger;
  }
}

export async function restartModel(id: string): Promise<void> {
  try {
    await unloadModel(id);
  } catch {
    void 0;
  }
  await loadModel(id);
}

export async function fetchConfigInfo(): Promise<ConfigInfo> {
  return getJson<ConfigInfo>('/api/config/info');
}

export async function fetchConfigModel(id: string): Promise<ConfigModelInfo> {
  return getJson<ConfigModelInfo>(`/api/config/model?id=${encodeURIComponent(id)}`);
}

export async function saveConfigModel(id: string, entryText: string): Promise<void> {
  await postJson('/api/config/model', { id, entryText });
}

export async function fetchLogsSnapshot(modelId: string, lines = 200, ms = 800): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  let text = '';
  try {
    const res = await fetch(`${BASE}/logs/stream/${encodeURIComponent(modelId)}?lines=${lines}`, {
      signal: controller.signal,
    });
    if (!res.ok || !res.body) return '';
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    void 0;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  return text;
}

function decodeFrame(frame: string): LlamaSwapEvent | undefined {
  let name = 'message';
  const dataLines: string[] = [];
  for (const line of frame.split('\n')) {
    if (line.startsWith('event:')) name = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
  }
  if (dataLines.length === 0) return undefined;
  const data = dataLines.join('\n');
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(data) as Record<string, unknown>;
  } catch {
    return { type: 'unknown', name, data };
  }
  switch (name) {
    case 'modelStatus':
      return { type: 'modelStatus', models: (parsed.models ?? []) as ModelStatusEntry[] };
    case 'inflightSnapshot':
      return {
        type: 'inflightSnapshot',
        requests: (parsed.requests ?? []) as InflightRequest[],
      };
    case 'inflightUpsert':
      return { type: 'inflightUpsert', request: parsed.request as InflightRequest };
    case 'inflightRemove':
      return { type: 'inflightRemove', id: String(parsed.id ?? '') };
    case 'logData':
      return { type: 'logData', text: String(parsed.text ?? data) };
    case 'activity':
      return { type: 'activity' };
    default:
      return { type: 'unknown', name, data };
  }
}

export function streamEvents(options: {
  onEvent: (event: LlamaSwapEvent) => void;
  onState?: (state: 'connected' | 'disconnected') => void;
}): () => void {
  const controller = new AbortController();
  let closed = false;
  let retry = 500;

  const run = async () => {
    for (;;) {
      if (closed) break;
      try {
        const res = await fetch(`${BASE}/api/events`, {
          signal: controller.signal,
          headers: { Accept: 'text/event-stream' },
        });
        if (!res.ok || !res.body) throw new Error(`events -> ${res.status}`);
        options.onState?.('connected');
        retry = 500;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let index = buffer.indexOf('\n\n');
          while (index >= 0) {
            const frame = buffer.slice(0, index);
            buffer = buffer.slice(index + 2);
            const event = decodeFrame(frame);
            if (event) options.onEvent(event);
            index = buffer.indexOf('\n\n');
          }
        }
      } catch {
        if (closed) break;
        options.onState?.('disconnected');
      }
      if (closed) break;
      await sleep(retry);
      retry = Math.min(retry * 2, 10_000);
    }
  };

  void run();
  return () => {
    closed = true;
    controller.abort();
  };
}
