import React, {
  useEffect,
  useMemo,
  useRef,
  useCallback,
  useState,
  lazy,
  Suspense,
  useSyncExternalStore,
} from 'react';
import { X, Minus, Square, Menu, Download, Trash2 } from 'lucide-react';
import {
  type WindowState,
  closeWindow,
  focusWindow,
  minimizeWindow,
  moveWindow,
  renameWindow,
  setWindowRect,
} from '@/lib/windowManager';
import { getSourceDirToAppId } from '@/lib/appRegistry';
import {
  deleteSandboxApp,
  getSandboxApps,
  subscribeSandboxApps,
  updateSandboxApp,
} from '@/lib/sandboxApps';
import {
  deleteHtmlAppHistory,
  deleteHtmlAppVersion,
  loadHtmlAppHistory,
  type HtmlAppVersion,
} from '@/lib/htmlAppHistory';
import { buildSandboxBridge } from '@/lib/sandboxBridge';
import {
  applySandboxStorageOp,
  deleteSandboxStorage,
  flushSandboxStorage,
  loadSandboxStorageSync,
  syncSandboxStorageFromHost,
} from '@/lib/sandboxStorage';
import { useIsMobile } from '@/lib/useIsMobile';
import { reportUserOsAction } from '@/lib/vibeContainerMock';
import styles from './index.module.scss';

/** Auto-discover all App pages via import.meta.glob, build appId to lazy component mapping */
const pageModules = import.meta.glob('../../pages/*/index.tsx') as Record<
  string,
  () => Promise<{ default: React.ComponentType }>
>;
const dirToAppId = getSourceDirToAppId();
const APP_COMPONENTS: Record<number, React.LazyExoticComponent<React.ComponentType>> = {};
for (const [path, loader] of Object.entries(pageModules)) {
  const dirMatch = path.match(/\/pages\/([^/]+)\//);
  if (!dirMatch) continue;
  const appId = dirToAppId[dirMatch[1]];
  if (appId) APP_COMPONENTS[appId] = lazy(loader);
}

interface Props {
  win: WindowState;
}

const AppWindow: React.FC<Props> = ({ win }) => {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const sandboxApps = useSyncExternalStore(subscribeSandboxApps, getSandboxApps);
  const sandboxApp = sandboxApps.find((app) => app.appId === win.appId);
  const isMobile = useIsMobile();
  const [generating, setGenerating] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [history, setHistory] = useState<HtmlAppVersion[]>([]);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [sandboxStorageInit, setSandboxStorageInit] = useState<Record<string, string>>(() =>
    sandboxApp ? loadSandboxStorageSync(win.appId) : {},
  );
  const hasWrittenStorageRef = useRef(false);

  const sandboxSrcDoc = useMemo(
    () => (sandboxApp ? buildSandboxBridge(sandboxStorageInit) + sandboxApp.html : ''),
    [sandboxApp, sandboxStorageInit],
  );

  // Pull latest cross-device storage from the host when opening an HTML app.
  useEffect(() => {
    if (!sandboxApp) return undefined;
    let cancelled = false;
    hasWrittenStorageRef.current = false;
    setSandboxStorageInit(loadSandboxStorageSync(win.appId));
    void syncSandboxStorageFromHost(win.appId).then(({ data, changed }) => {
      if (!cancelled && changed && !hasWrittenStorageRef.current) {
        setSandboxStorageInit(data);
      }
    });
    return () => {
      cancelled = true;
      flushSandboxStorage(win.appId);
    };
  }, [sandboxApp?.appId, win.appId]);

  const toggleHistory = useCallback(async () => {
    if (historyOpen) {
      setHistoryOpen(false);
      return;
    }
    setHistoryOpen(true);
    setHistoryLoading(true);
    const all = await loadHtmlAppHistory();
    setHistory(all[String(win.appId)] ?? []);
    setHistoryLoading(false);
  }, [historyOpen, win.appId]);

  const restoreVersion = useCallback(
    (version: HtmlAppVersion) => {
      updateSandboxApp(win.appId, { title: version.title, html: version.html }, 'restore');
      renameWindow(win.appId, version.title);
      setHistoryOpen(false);
    },
    [win.appId],
  );

  const saveHtml = useCallback((title: string, html: string, suffix = '') => {
    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${(title || 'app').replace(/[^\w.-]+/g, '_')}${suffix}.html`;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, []);

  const downloadApp = useCallback(() => {
    if (sandboxApp) saveHtml(sandboxApp.title, sandboxApp.html);
  }, [sandboxApp, saveHtml]);

  const downloadVersion = useCallback(
    (version: HtmlAppVersion) => {
      const stamp = new Date(version.timestamp).toISOString().slice(0, 19).replace(/[:T]/g, '-');
      saveHtml(version.title, version.html, `-${stamp}`);
    },
    [saveHtml],
  );

  const deleteVersion = useCallback(
    async (version: HtmlAppVersion) => {
      await deleteHtmlAppVersion(win.appId, version.id);
      setHistory((prev) => prev.filter((item) => item.id !== version.id));
    },
    [win.appId],
  );

  const confirmDeleteApp = useCallback(() => {
    deleteSandboxApp(win.appId);
    void deleteHtmlAppHistory(win.appId);
    void deleteSandboxStorage(win.appId);
    closeWindow(win.appId);
  }, [win.appId]);

  useEffect(() => {
    const handler = (e: Event) => {
      setGenerating(!!(e as CustomEvent<{ generating?: boolean }>).detail?.generating);
    };
    window.addEventListener('openroom-generation-state', handler);
    return () => window.removeEventListener('openroom-generation-state', handler);
  }, []);

  useEffect(() => {
    if (!sandboxApp) return undefined;
    const handler = (e: MessageEvent) => {
      if (e.source !== iframeRef.current?.contentWindow) return;
      const data = e.data as {
        type?: string;
        event?: string;
        payload?: unknown;
        op?: string;
        key?: string;
        value?: string;
      } | null;
      if (!data) return;
      if (data.type === 'openroom:storage') {
        hasWrittenStorageRef.current = true;
        applySandboxStorageOp(win.appId, data);
        return;
      }
      if (data.type !== 'openroom:emit') return;
      window.dispatchEvent(
        new CustomEvent('openroom-sandbox-event', {
          detail: { appId: win.appId, event: String(data.event || ''), payload: data.payload },
        }),
      );
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [sandboxApp, win.appId]);

  const dragRef = useRef<{ startX: number; startY: number; winX: number; winY: number } | null>(
    null,
  );
  const resizeRef = useRef<{
    edge: 'left' | 'right' | 'bottom' | 'bottom-left' | 'bottom-right';
    startX: number;
    startY: number;
    winX: number;
    winY: number;
    winW: number;
    winH: number;
  } | null>(null);

  const startResize = useCallback(
    (edge: 'left' | 'right' | 'bottom' | 'bottom-left' | 'bottom-right') =>
      (e: React.MouseEvent) => {
        if (isMobile) return;
        e.stopPropagation();
        e.preventDefault();
        focusWindow(win.appId);
        resizeRef.current = {
          edge,
          startX: e.clientX,
          startY: e.clientY,
          winX: win.x,
          winY: win.y,
          winW: win.width,
          winH: win.height,
        };

        const handleMouseMove = (ev: MouseEvent) => {
          const r = resizeRef.current;
          if (!r) return;
          const dx = ev.clientX - r.startX;
          const dy = ev.clientY - r.startY;
          let nextX = r.winX;
          let nextW = r.winW;
          let nextH = r.winH;

          if (r.edge === 'right' || r.edge === 'bottom-right') {
            nextW = Math.max(300, r.winW + dx);
          }
          if (r.edge === 'left' || r.edge === 'bottom-left') {
            nextW = Math.max(300, r.winW - dx);
            nextX = r.winX + (r.winW - nextW);
          }
          if (r.edge === 'bottom' || r.edge === 'bottom-left' || r.edge === 'bottom-right') {
            nextH = Math.max(200, r.winH + dy);
          }
          setWindowRect(win.appId, { x: nextX, y: r.winY, width: nextW, height: nextH }, null);
        };

        const handleMouseUp = () => {
          resizeRef.current = null;
          document.removeEventListener('mousemove', handleMouseMove);
          document.removeEventListener('mouseup', handleMouseUp);
        };

        document.addEventListener('mousemove', handleMouseMove);
        document.addEventListener('mouseup', handleMouseUp);
      },
    [isMobile, win.appId, win.x, win.y, win.width, win.height],
  );

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (isMobile) {
        focusWindow(win.appId);
        return;
      }
      if ((e.target as HTMLElement).closest('button')) return;
      focusWindow(win.appId);
      dragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        winX: win.x,
        winY: win.y,
      };
      let dragged = false;

      const handleMouseMove = (ev: MouseEvent) => {
        if (!dragRef.current) return;
        const dx = ev.clientX - dragRef.current.startX;
        const dy = ev.clientY - dragRef.current.startY;
        if (!dragged && Math.hypot(dx, dy) >= 5) dragged = true;
        moveWindow(win.appId, dragRef.current.winX + dx, dragRef.current.winY + dy);
        if (dragged) {
          window.dispatchEvent(
            new CustomEvent('openroom-window-drag', {
              detail: {
                phase: 'move',
                appId: win.appId,
                clientX: ev.clientX,
                clientY: ev.clientY,
              },
            }),
          );
        }
      };

      const handleMouseUp = (ev: MouseEvent) => {
        const wasDragged = dragged;
        dragRef.current = null;
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
        if (wasDragged) {
          window.dispatchEvent(
            new CustomEvent('openroom-window-drag', {
              detail: {
                phase: 'end',
                appId: win.appId,
                clientX: ev.clientX,
                clientY: ev.clientY,
              },
            }),
          );
        }
      };

      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
    },
    [isMobile, win.appId, win.x, win.y],
  );

  const AppComp = APP_COMPONENTS[win.appId];
  if (!AppComp && !sandboxApp) return null;

  return (
    <div
      className={`${styles.window} ${isMobile ? styles.mobileWindow : ''}`}
      data-testid={`app-window-${win.appId}`}
      style={{
        ...(isMobile
          ? {
              left: 0,
              top: 0,
              width: '100vw',
              height: 'calc(100dvh - var(--mobile-bottom-inset, 110px))',
            }
          : {
              left: win.x,
              top: win.y,
              width: win.width,
              height: win.height,
            }),
        zIndex: win.zIndex,
        display: win.minimized ? 'none' : undefined,
      }}
      onMouseDown={() => focusWindow(win.appId)}
    >
      <div className={styles.titleBar} onMouseDown={handleMouseDown}>
        <div className={styles.titleLeft}>
          {isMobile && generating && (
            <button
              className={`${styles.actionBtn} ${styles.stopBtn}`}
              onClick={() => window.dispatchEvent(new Event('openroom-hard-stop'))}
              title="Stop AI"
              data-testid={`window-stop-${win.appId}`}
            >
              <Square size={12} />
            </button>
          )}
          {sandboxApp && (
            <>
              <button
                className={styles.menuBtn}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => void toggleHistory()}
                title="Version history"
                data-testid={`html-app-history-${win.appId}`}
              >
                <Menu size={14} />
              </button>
              <button
                className={styles.actionBtn}
                onClick={downloadApp}
                title="Download HTML"
                data-testid={`html-app-download-${win.appId}`}
              >
                <Download size={12} />
              </button>
            </>
          )}
          <span className={styles.title}>{win.title}</span>
        </div>
        <div className={styles.actions}>
          <button
            className={styles.actionBtn}
            onClick={() => minimizeWindow(win.appId)}
            title="Minimize"
          >
            <Minus size={12} />
          </button>
          <button
            className={`${styles.actionBtn} ${styles.closeBtn}`}
            onClick={() => {
              if (sandboxApp) flushSandboxStorage(win.appId);
              closeWindow(win.appId);
              reportUserOsAction('CLOSE_APP', { app_id: String(win.appId) });
            }}
            title="Close"
            data-testid={`window-close-${win.appId}`}
          >
            <X size={12} />
          </button>
        </div>
      </div>
      <div className={styles.content}>
        <div className={styles.contentInner}>
          {sandboxApp ? (
            <iframe
              ref={iframeRef}
              title={sandboxApp.title}
              srcDoc={sandboxSrcDoc}
              sandbox="allow-scripts allow-forms allow-modals allow-pointer-lock allow-downloads allow-popups allow-popups-to-escape-sandbox"
              allow="clipboard-write; fullscreen"
              style={{ width: '100%', height: '100%', border: 'none', background: '#fff' }}
              data-testid={`sandbox-frame-${win.appId}`}
            />
          ) : (
            <Suspense fallback={<div className={styles.loading}>Loading...</div>}>
              {AppComp && <AppComp />}
            </Suspense>
          )}
        </div>
      </div>
      {historyOpen && sandboxApp && (
        <div className={styles.historyPanel}>
          <div className={styles.historyHeader}>
            <span>Versions</span>
            <div className={styles.historyHeaderActions}>
              <button
                className={styles.historyDeleteApp}
                onClick={() => setConfirmDeleteOpen(true)}
                title="Delete app"
                data-testid={`html-app-delete-${win.appId}`}
              >
                <Trash2 size={13} />
              </button>
              <button
                className={styles.historyClose}
                onClick={() => setHistoryOpen(false)}
                title="Close"
              >
                <X size={12} />
              </button>
            </div>
          </div>
          <div className={styles.historyList}>
            {historyLoading ? (
              <div className={styles.historyEmpty}>Loading…</div>
            ) : history.length === 0 ? (
              <div className={styles.historyEmpty}>
                No versions yet. Edit the app to create one.
              </div>
            ) : (
              history.map((version, index) => (
                <div key={version.id} className={styles.historyItem}>
                  <div className={styles.historyInfo}>
                    <div className={styles.historyTitle}>
                      {version.title}
                      {index === 0 ? ' (current)' : ''}
                    </div>
                    <div className={styles.historyMeta}>
                      {new Date(version.timestamp).toLocaleString()} ·{' '}
                      {version.source === 'ai' ? 'AI edit' : version.source} ·{' '}
                      {Math.max(1, Math.round(version.html.length / 1024))} KB
                    </div>
                  </div>
                  <div className={styles.historyActions}>
                    <button
                      className={styles.versionBtn}
                      onClick={() => downloadVersion(version)}
                      title="Download this version"
                      data-testid={`html-app-version-download-${win.appId}-${version.id}`}
                    >
                      <Download size={12} />
                    </button>
                    <button
                      className={`${styles.versionBtn} ${styles.versionDelete}`}
                      disabled={index === 0}
                      onClick={() => void deleteVersion(version)}
                      title={
                        index === 0 ? 'Current version cannot be deleted' : 'Delete this version'
                      }
                      data-testid={`html-app-version-delete-${win.appId}-${version.id}`}
                    >
                      <Trash2 size={12} />
                    </button>
                    <button
                      className={styles.historyRestore}
                      disabled={index === 0}
                      onClick={() => restoreVersion(version)}
                    >
                      Restore
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
      {confirmDeleteOpen && sandboxApp && (
        <div className={styles.confirmOverlay} data-testid="html-app-delete-confirm">
          <div className={styles.confirmCard}>
            <div className={styles.confirmTitle}>Delete “{sandboxApp.title}”?</div>
            <div className={styles.confirmText}>
              This removes the app and all of its versions. This cannot be undone.
            </div>
            <div className={styles.confirmActions}>
              <button
                className={styles.confirmCancel}
                onClick={() => setConfirmDeleteOpen(false)}
                data-testid="html-app-delete-cancel"
              >
                Cancel
              </button>
              <button
                className={styles.confirmDelete}
                onClick={confirmDeleteApp}
                data-testid="html-app-delete-confirm-yes"
              >
                Delete app
              </button>
            </div>
          </div>
        </div>
      )}
      {!isMobile && (
        <>
          <div
            className={styles.resizeLeft}
            onMouseDown={startResize('left')}
            data-testid={`window-resize-left-${win.appId}`}
          />
          <div
            className={styles.resizeRight}
            onMouseDown={startResize('right')}
            data-testid={`window-resize-right-${win.appId}`}
          />
          <div
            className={styles.resizeBottom}
            onMouseDown={startResize('bottom')}
            data-testid={`window-resize-bottom-${win.appId}`}
          />
          <div
            className={styles.resizeBottomLeft}
            onMouseDown={startResize('bottom-left')}
            data-testid={`window-resize-bl-${win.appId}`}
          />
          <div
            className={styles.resizeHandle}
            onMouseDown={startResize('bottom-right')}
            data-testid={`window-resize-br-${win.appId}`}
          />
        </>
      )}
    </div>
  );
};

export default AppWindow;
