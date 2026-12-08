import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { initVibeApp, AppLifecycle } from '@gui/vibe-container';
import { reportLifecycle } from '@/lib';
import { dispatchAgentAction } from '@/lib/vibeContainerMock';
import {
  createSandboxApp,
  deleteSandboxApp,
  getSandboxApps,
  loadSandboxApps,
} from '@/lib/sandboxApps';
import { openWindow } from '@/lib/windowManager';
import {
  Archive,
  Code2,
  Download,
  ExternalLink,
  Monitor,
  PanelTop,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import styles from './index.module.scss';

const APP_ID = 27;

interface VaultItem {
  id: string;
  kind: 'wallpaper' | 'app' | 'canvas';
  title: string;
  characterId: string;
  url?: string;
  relPath?: string;
  html?: string;
  appId?: number;
  updatedAt: number;
  size?: number;
}

function readAllCanvasVaultItems(): VaultItem[] {
  const out: VaultItem[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith('openroom-canvas-history')) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) continue;
      const charId = key.includes(':') ? key.split(':').slice(1).join(':') : 'shared';
      for (const entry of parsed) {
        if (!entry || typeof entry.html !== 'string') continue;
        out.push({
          id: `canvas:${charId}:${entry.id || entry.timestamp || Math.random()}`,
          kind: 'canvas',
          title: entry.title || 'Canvas',
          characterId: charId,
          html: entry.html,
          updatedAt: Number(entry.timestamp || entry.createdAt || 0),
          size: entry.html.length,
        });
      }
    }
  } catch {
    // ignore storage errors
  }
  return out;
}

const HtmlVault: React.FC = () => {
  const [items, setItems] = useState<VaultItem[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [filter, setFilter] = useState<'all' | 'wallpaper' | 'app' | 'canvas'>('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [wpRes] = await Promise.all([
        fetch('/api/html-vault', { cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : { items: [] }))
          .catch(() => ({ items: [] })),
        loadSandboxApps().catch(() => {}),
      ]);

      const wallpapers: VaultItem[] = Array.isArray(wpRes?.items) ? wpRes.items : [];
      const apps: VaultItem[] = getSandboxApps().map((app) => ({
        id: `app:${app.appId}`,
        kind: 'app',
        title: app.title || `HTML App ${app.appId}`,
        characterId: app.characterId || 'shared',
        html: app.html,
        appId: app.appId,
        updatedAt: app.createdAt || 0,
        size: app.html.length,
      }));
      const canvases = readAllCanvasVaultItems();

      const merged = [...wallpapers, ...apps, ...canvases].sort(
        (a, b) => b.updatedAt - a.updatedAt,
      );
      setItems(merged);
      setSelectedId((prev) =>
        prev && merged.some((m) => m.id === prev) ? prev : merged[0]?.id || '',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reportLifecycle(AppLifecycle.READY);
    const info = {
      id: APP_ID,
      url: window.location.href,
      type: 'page' as const,
      name: 'HTML Vault',
      windowStyle: { width: 1020, height: 700 },
    };
    void (async () => {
      try {
        const manager = await initVibeApp(info);
        manager?.handshake?.(info);
      } catch {
        // standalone
      }
      await loadAll();
    })();
  }, [loadAll]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (filter !== 'all' && it.kind !== filter) return false;
      if (q && !`${it.title} ${it.characterId} ${it.kind}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, filter, search]);

  const selected = useMemo(
    () => filtered.find((it) => it.id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId],
  );

  const flashNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 2600);
  };

  const resolveItemHtml = async (item: VaultItem): Promise<string> => {
    if (item.html) return item.html;
    if (item.url) {
      const res = await fetch(item.url);
      return res.text();
    }
    return '';
  };

  const handleDownload = async (item: VaultItem) => {
    const html = await resolveItemHtml(item);
    if (!html) return;
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug = item.title.replace(/[^\w.-]+/g, '_') || 'vault-item';
    a.href = url;
    a.download = slug.endsWith('.html') ? slug : `${slug}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleApplyWallpaper = async (item: VaultItem) => {
    if (item.url) {
      await dispatchAgentAction({
        app_id: 1,
        action_type: 'SET_WALLPAPER',
        params: { wallpaper_url: item.url, title: item.title },
      });
      flashNotice(`Applied "${item.title}" as live wallpaper.`);
    }
  };

  const handleOpenAsApp = async (item: VaultItem) => {
    if (item.kind === 'app' && item.appId) {
      openWindow(item.appId);
      return;
    }
    const html = await resolveItemHtml(item);
    if (!html) return;
    const created = createSandboxApp(item.title, html, undefined, 'import');
    openWindow(created.appId);
    flashNotice(`Opened "${item.title}" as an HTML app.`);
  };

  const handleDelete = async (item: VaultItem) => {
    if (item.kind === 'wallpaper' && item.relPath) {
      await fetch(`/api/html-vault?path=${encodeURIComponent(item.relPath)}`, { method: 'DELETE' });
    } else if (item.kind === 'app' && item.appId) {
      deleteSandboxApp(item.appId);
    }
    await loadAll();
  };

  return (
    <div className={styles.vault} data-testid="html-vault">
      <aside className={styles.sidebar}>
        <div className={styles.sidebarHeader}>
          <div className={styles.titleRow}>
            <Archive size={16} />
            <h1>HTML Vault</h1>
          </div>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => void loadAll()}
            title="Refresh vault"
          >
            <RefreshCw size={14} className={loading ? styles.spin : ''} />
          </button>
        </div>

        <div className={styles.searchWrap}>
          <Search size={13} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter wallpapers, apps, canvases…"
          />
        </div>

        <div className={styles.filters}>
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'wallpaper', label: 'Wallpapers' },
              { id: 'app', label: 'Apps' },
              { id: 'canvas', label: 'Canvases' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              className={`${styles.filterBtn} ${filter === f.id ? styles.filterActive : ''}`}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className={styles.list}>
          {filtered.length === 0 ? (
            <div className={styles.emptyList}>
              {loading ? 'Loading vault…' : 'No saved HTML artifacts yet.'}
            </div>
          ) : (
            filtered.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`${styles.listItem} ${
                  selected?.id === item.id ? styles.listItemActive : ''
                }`}
                onClick={() => setSelectedId(item.id)}
              >
                <div className={styles.itemTop}>
                  <span className={styles.itemKind}>
                    {item.kind === 'wallpaper' ? (
                      <Sparkles size={11} />
                    ) : item.kind === 'app' ? (
                      <Code2 size={11} />
                    ) : (
                      <PanelTop size={11} />
                    )}
                    {item.kind}
                  </span>
                  <span className={styles.itemChar}>{item.characterId}</span>
                </div>
                <div className={styles.itemTitle}>{item.title}</div>
                {item.updatedAt > 0 && (
                  <div className={styles.itemMeta}>{new Date(item.updatedAt).toLocaleString()}</div>
                )}
              </button>
            ))
          )}
        </div>
      </aside>

      <main className={styles.previewPane}>
        {selected ? (
          <>
            <div className={styles.previewHeader}>
              <div className={styles.previewMeta}>
                <strong>{selected.title}</strong>
                <span>
                  {selected.kind} · {selected.characterId}
                  {selected.size ? ` · ${Math.max(1, Math.round(selected.size / 1024))} KB` : ''}
                </span>
              </div>
              <div className={styles.previewActions}>
                {selected.url && (
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    onClick={() => void handleApplyWallpaper(selected)}
                    data-testid="vault-set-wallpaper"
                  >
                    <Monitor size={13} /> Set as Wallpaper
                  </button>
                )}
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => void handleOpenAsApp(selected)}
                >
                  <ExternalLink size={13} /> Open App
                </button>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => void handleDownload(selected)}
                  data-testid="vault-download-html"
                >
                  <Download size={13} /> Download .html
                </button>
                {(selected.kind === 'wallpaper' || selected.kind === 'app') && (
                  <button
                    type="button"
                    className={styles.dangerBtn}
                    onClick={() => void handleDelete(selected)}
                    title="Delete from vault"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            </div>

            {notice && <div className={styles.notice}>{notice}</div>}

            <div className={styles.iframeWrap}>
              {selected.url ? (
                <iframe
                  key={selected.id}
                  src={selected.url}
                  sandbox="allow-scripts"
                  title={selected.title}
                  className={styles.iframe}
                />
              ) : (
                <iframe
                  key={selected.id}
                  srcDoc={selected.html || ''}
                  sandbox="allow-scripts"
                  title={selected.title}
                  className={styles.iframe}
                />
              )}
            </div>
          </>
        ) : (
          <div className={styles.emptyPreview}>
            Select any HTML wallpaper, app, or canvas on the left to preview it live.
          </div>
        )}
      </main>
    </div>
  );
};

export default HtmlVault;
