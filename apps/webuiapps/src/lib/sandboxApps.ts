/**
 * Character-generated single-file HTML apps.
 * Stored in localStorage for now; the window layer renders them in a sandboxed iframe.
 */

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
const FIRST_APP_ID = 1000;
const listeners = new Set<() => void>();
let cache: SandboxApp[] | null = null;

function read(): SandboxApp[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (a): a is SandboxApp =>
        !!a &&
        typeof a.appId === 'number' &&
        typeof a.title === 'string' &&
        typeof a.html === 'string',
    );
  } catch {
    return [];
  }
}

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cache ?? []));
  } catch {
    // storage full or unavailable
  }
}

function notify(): void {
  listeners.forEach((fn) => fn());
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

export function createSandboxApp(title: string, html: string, characterId?: string): SandboxApp {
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
  return app;
}

export function deleteSandboxApp(appId: number): void {
  const apps = getSandboxApps();
  cache = apps.filter((a) => a.appId !== appId);
  persist();
  notify();
}
