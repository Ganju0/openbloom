/**
 * Character-generated single-file HTML apps.
 * Cached in localStorage for instant reads, persisted to ~/.openroom/html-apps.json
 * so every device sees the same app list.
 */

import { recordHtmlAppVersion, type HtmlAppVersionSource } from './htmlAppHistory';

export interface SandboxApp {
  id: string;
  appId: number;
  title: string;
  html: string;
  createdAt: number;
  /** Character that created the app; legacy apps have no owner. */
  characterId?: string;
}

const STORAGE_KEY = 'openroom_html_apps';
const SYNCED_KEY = 'openroom_html_apps_synced';
const APPS_API = '/api/html-apps';
const FIRST_APP_ID = 1000;
const listeners = new Set<() => void>();
let cache: SandboxApp[] | null = null;

function isSandboxApp(app: unknown): app is SandboxApp {
  const value = app as Partial<SandboxApp> | null;
  return (
    !!value &&
    typeof value.appId === 'number' &&
    typeof value.title === 'string' &&
    typeof value.html === 'string'
  );
}

function read(): SandboxApp[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isSandboxApp);
  } catch {
    return [];
  }
}

function persistLocal(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cache ?? []));
  } catch {
    // storage full or unavailable
  }
}

async function persistRemote(apps: SandboxApp[]): Promise<void> {
  try {
    await fetch(APPS_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(apps),
    });
  } catch {
    // local cache still works
  }
}

function persist(): void {
  persistLocal();
  void persistRemote(cache ?? []);
}

function notify(): void {
  listeners.forEach((fn) => fn());
}

function mergeSandboxApps(server: SandboxApp[], local: SandboxApp[]): SandboxApp[] {
  const byId = new Map<string, SandboxApp>();
  for (const app of [...server, ...local]) byId.set(app.id, app);
  const apps = [...byId.values()].sort((a, b) => a.createdAt - b.createdAt);
  const used = new Set<number>();
  let nextAppId = apps.reduce((max, app) => Math.max(max, app.appId), FIRST_APP_ID - 1) + 1;
  for (const app of apps) {
    if (used.has(app.appId)) app.appId = nextAppId++;
    used.add(app.appId);
  }
  return apps;
}

/**
 * Load the shared app list. The host file is authoritative after the first sync;
 * the first sync merges this browser's cache so pre-existing local apps migrate.
 */
export async function loadSandboxApps(): Promise<void> {
  try {
    const res = await fetch(APPS_API);
    if (!res.ok) return;
    const data = await res.json();
    const serverInitialized = Array.isArray(data);
    const server = serverInitialized ? data.filter(isSandboxApp) : [];
    const local = getSandboxApps();
    const synced = localStorage.getItem(SYNCED_KEY) === '1';
    const next = !serverInitialized || !synced ? mergeSandboxApps(server, local) : server;
    if (JSON.stringify(next) !== JSON.stringify(local)) {
      cache = next;
      persistLocal();
      notify();
    }
    if (JSON.stringify(next) !== JSON.stringify(server)) {
      await persistRemote(next);
    }
    localStorage.setItem(SYNCED_KEY, '1');
  } catch {
    // keep local cache
  }
}

export function getSandboxApps(): SandboxApp[] {
  if (!cache) cache = read();
  return cache;
}

export function subscribeSandboxApps(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function getSandboxApp(appId: number): SandboxApp | undefined {
  return getSandboxApps().find((a) => a.appId === appId);
}

export function createSandboxApp(
  title: string,
  html: string,
  characterId?: string,
  source: HtmlAppVersionSource = 'create',
): SandboxApp {
  const apps = getSandboxApps();
  const nextAppId = apps.reduce((max, a) => Math.max(max, a.appId), FIRST_APP_ID - 1) + 1;
  const app: SandboxApp = {
    id: `html_${Date.now()}`,
    appId: nextAppId,
    title: title.trim() || 'HTML App',
    html,
    createdAt: Date.now(),
    characterId,
  };
  cache = [...apps, app];
  persist();
  notify();
  void recordHtmlAppVersion(app, source);
  return app;
}

export function updateSandboxApp(
  appId: number,
  patch: { title?: string; html?: string },
  source: HtmlAppVersionSource = 'update',
): SandboxApp | undefined {
  const apps = getSandboxApps();
  const index = apps.findIndex((a) => a.appId === appId);
  if (index < 0) return undefined;
  const updated: SandboxApp = { ...apps[index], ...patch };
  cache = [...apps.slice(0, index), updated, ...apps.slice(index + 1)];
  persist();
  notify();
  void recordHtmlAppVersion(updated, source);
  return updated;
}

export function deleteSandboxApp(appId: number): void {
  const apps = getSandboxApps();
  cache = apps.filter((a) => a.appId !== appId);
  persist();
  notify();
}
