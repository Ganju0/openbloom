/**
 * Persistent key-value storage for HTML sandbox apps.
 *
 * Cached synchronously in browser localStorage (instant open, works offline)
 * and synced to the host server at /api/html-app-storage?appId=<id> so data
 * survives window closes, reloads, and syncs across phone & desktop.
 */

const KEY_PREFIX = 'openroom_html_storage_';
const API_PATH = '/api/html-app-storage';

const pendingTimers = new Map<number, ReturnType<typeof setTimeout>>();
const latestData = new Map<number, Record<string, string>>();

function localKey(appId: number): string {
  return `${KEY_PREFIX}${appId}`;
}

function sanitizeRecord(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}

export function loadSandboxStorageSync(appId: number): Record<string, string> {
  const cached = latestData.get(appId);
  if (cached) return { ...cached };
  try {
    const raw = localStorage.getItem(localKey(appId));
    if (!raw) return {};
    const parsed = sanitizeRecord(JSON.parse(raw));
    latestData.set(appId, parsed);
    return { ...parsed };
  } catch {
    return {};
  }
}

function writeLocal(appId: number, data: Record<string, string>): void {
  latestData.set(appId, { ...data });
  try {
    localStorage.setItem(localKey(appId), JSON.stringify(data));
  } catch {
    // storage full or unavailable
  }
}

async function postRemote(appId: number, data: Record<string, string>): Promise<void> {
  try {
    await fetch(`${API_PATH}?appId=${encodeURIComponent(String(appId))}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
  } catch {
    // offline — local cache still preserves the data
  }
}

export function flushSandboxStorage(appId: number): void {
  const timer = pendingTimers.get(appId);
  if (timer) {
    clearTimeout(timer);
    pendingTimers.delete(appId);
    const data = latestData.get(appId);
    if (data) void postRemote(appId, data);
  }
}

export function applySandboxStorageOp(
  appId: number,
  msg: { op?: string; key?: string; value?: string },
): void {
  const current = loadSandboxStorageSync(appId);
  if (msg.op === 'set' && typeof msg.key === 'string') {
    current[msg.key] = String(msg.value ?? '');
  } else if (msg.op === 'remove' && typeof msg.key === 'string') {
    delete current[msg.key];
  } else if (msg.op === 'clear') {
    for (const k of Object.keys(current)) delete current[k];
  } else {
    return;
  }
  writeLocal(appId, current);

  const prev = pendingTimers.get(appId);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(() => {
    pendingTimers.delete(appId);
    const snap = latestData.get(appId);
    if (snap) void postRemote(appId, snap);
  }, 300);
  pendingTimers.set(appId, timer);
}

/**
 * Fetch the authoritative storage from the host server.
 * Returns { data, changed } where `changed` is true if the server had different
 * data than our local cache (e.g., edited on another device).
 */
export async function syncSandboxStorageFromHost(
  appId: number,
): Promise<{ data: Record<string, string>; changed: boolean }> {
  const local = loadSandboxStorageSync(appId);
  try {
    const res = await fetch(`${API_PATH}?appId=${encodeURIComponent(String(appId))}`, {
      cache: 'no-store',
    });
    if (!res.ok) return { data: local, changed: false };
    const server = sanitizeRecord(await res.json());
    const serverKeys = Object.keys(server);
    const localKeys = Object.keys(local);
    // If server has no data yet but local cache has data (created offline), push local up
    if (serverKeys.length === 0 && localKeys.length > 0) {
      void postRemote(appId, local);
      return { data: local, changed: false };
    }
    const changed = JSON.stringify(server) !== JSON.stringify(local);
    if (changed) {
      writeLocal(appId, server);
    }
    return { data: server, changed };
  } catch {
    return { data: local, changed: false };
  }
}

export async function deleteSandboxStorage(appId: number): Promise<void> {
  const timer = pendingTimers.get(appId);
  if (timer) {
    clearTimeout(timer);
    pendingTimers.delete(appId);
  }
  latestData.delete(appId);
  try {
    localStorage.removeItem(localKey(appId));
  } catch {
    // ignore
  }
  try {
    await fetch(`${API_PATH}?appId=${encodeURIComponent(String(appId))}`, { method: 'DELETE' });
  } catch {
    // ignore
  }
}
