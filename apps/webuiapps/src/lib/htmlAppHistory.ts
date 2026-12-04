/**
 * Version history for character-generated HTML apps.
 * Snapshots are stored on the host so every device sees the same versions.
 */

import type { SandboxApp } from './sandboxApps';

export type HtmlAppVersionSource = 'create' | 'update' | 'ai' | 'restore' | 'import';

export interface HtmlAppVersion {
  id: string;
  appId: number;
  title: string;
  html: string;
  timestamp: number;
  source: HtmlAppVersionSource;
}

export type HtmlAppHistory = Record<string, HtmlAppVersion[]>;

const HISTORY_KEY = 'openroom_html_app_history';
const HISTORY_API = '/api/html-app-history';
const MAX_VERSIONS = 20;
let _versionSeq = 0;

export function loadHtmlAppHistorySync(): HtmlAppHistory {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as HtmlAppHistory;
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // storage unavailable
  }
  return {};
}

function mergeHistory(server: HtmlAppHistory, local: HtmlAppHistory): HtmlAppHistory {
  const merged: HtmlAppHistory = { ...server };
  for (const [appId, versions] of Object.entries(local)) {
    const byId = new Map<string, HtmlAppVersion>();
    for (const version of [...(merged[appId] ?? []), ...versions]) {
      byId.set(version.id, version);
    }
    merged[appId] = [...byId.values()]
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, MAX_VERSIONS);
  }
  return merged;
}

export async function loadHtmlAppHistory(): Promise<HtmlAppHistory> {
  const local = loadHtmlAppHistorySync();
  try {
    const res = await fetch(HISTORY_API);
    if (res.ok) {
      const data = (await res.json()) as HtmlAppHistory;
      if (data && typeof data === 'object') {
        const merged = mergeHistory(data, local);
        localStorage.setItem(HISTORY_KEY, JSON.stringify(merged));
        return merged;
      }
    }
  } catch {
    // fall back to local cache
  }
  return local;
}

async function saveHtmlAppHistory(history: HtmlAppHistory): Promise<void> {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  } catch {
    // storage full or unavailable
  }
  try {
    await fetch(HISTORY_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(history),
    });
  } catch {
    // local cache still works
  }
}

export async function deleteHtmlAppVersion(appId: number, versionId: string): Promise<void> {
  const history = loadHtmlAppHistorySync();
  const versions = history[String(appId)];
  if (!versions) return;
  history[String(appId)] = versions.filter((version) => version.id !== versionId);
  if (history[String(appId)].length === 0) delete history[String(appId)];
  await saveHtmlAppHistory(history);
}

export async function deleteHtmlAppHistory(appId: number): Promise<void> {
  const history = loadHtmlAppHistorySync();
  delete history[String(appId)];
  await saveHtmlAppHistory(history);
}

export async function recordHtmlAppVersion(
  app: SandboxApp,
  source: HtmlAppVersionSource,
): Promise<void> {
  const history = loadHtmlAppHistorySync();
  const entry: HtmlAppVersion = {
    id: `${Date.now()}-${_versionSeq++}`,
    appId: app.appId,
    title: app.title,
    html: app.html,
    timestamp: Date.now(),
    source,
  };
  history[String(app.appId)] = [entry, ...(history[String(app.appId)] ?? [])].slice(
    0,
    MAX_VERSIONS,
  );
  await saveHtmlAppHistory(history);
}
