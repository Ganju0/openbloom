import React, {
  useEffect,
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
  resizeWindow,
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
  loadHtmlAppHistory,
  type HtmlAppVersion,
} from '@/lib/htmlAppHistory';
import { SANDBOX_BRIDGE } from '@/lib/sandboxBridge';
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
  const [deleteArmed, setDeleteArmed] = useState(false);
  const deleteTimerRef = useRef<number | null>(null);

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

  const downloadApp = useCallback(() => {
    if (!sandboxApp) return;
    const blob = new Blob([sandboxApp.html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${(sandboxApp.title || 'app').replace(/[^\w.-]+/g, '_')}.html`;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [sandboxApp]);

  const deleteApp = useCallback(() => {
    if (!sandboxApp) return;
    if (!deleteArmed) {
      setDeleteArmed(true);
      if (deleteTimerRef.current) window.clearTimeout(deleteTimerRef.current);
      deleteTimerRef.current = window.setTimeout(() => setDeleteArmed(false), 3000);
      return;
    }
    if (deleteTimerRef.current) window.clearTimeout(deleteTimerRef.current);
    deleteSandboxApp(win.appId);
    void deleteHtmlAppHistory(win.appId);
    closeWindow(win.appId);
  }, [deleteArmed, sandboxApp, win.appId]);

  useEffect(
    () => () => {
      if (deleteTimerRef.current) window.clearTimeout(deleteTimerRef.current);
    },
    [],
  );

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
      const data = e.data as { type?: string; event?: string; payload?: unknown } | null;
      if (!data || data.type !== 'openroom:emit') return;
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
  const resizeRef = useRef<{ startX: number; startY: number; winW: number; winH: number } | null>(
    null,
  );

  const handleResizeMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (isMobile) return;
      e.stopPropagation();
      e.preventDefault();
      focusWindow(win.appId);
      resizeRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        winW: win.width,
        winH: win.height,
      };

      const handleMouseMove = (ev: MouseEvent) => {
        if (!resizeRef.current) return;
        const dx = ev.clientX - resizeRef.current.startX;
        const dy = ev.clientY - resizeRef.current.startY;
        resizeWindow(win.appId, resizeRef.current.winW + dx, resizeRef.current.winH + dy);
      };

      const handleMouseUp = () => {
        resizeRef.current = null;
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
      };

      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
    },
    [isMobile, win.appId, win.width, win.height],
  );

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (isMobile) {
        focusWindow(win.appId);
        return;
      }
      focusWindow(win.appId);
      dragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        winX: win.x,
        winY: win.y,
      };

      const handleMouseMove = (ev: MouseEvent) => {
        if (!dragRef.current) return;
        const dx = ev.clientX - dragRef.current.startX;
        const dy = ev.clientY - dragRef.current.startY;
        moveWindow(win.appId, dragRef.current.winX + dx, dragRef.current.winY + dy);
      };

      const handleMouseUp = () => {
        dragRef.current = null;
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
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
              height: 'calc(100dvh - 56px)',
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
          {sandboxApp && (
            <button
              className={styles.menuBtn}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => void toggleHistory()}
              title="Version history"
              data-testid={`html-app-history-${win.appId}`}
            >
              <Menu size={14} />
            </button>
          )}
          <span className={styles.title}>{win.title}</span>
        </div>
        <div className={styles.actions}>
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
                className={styles.actionBtn}
                onClick={downloadApp}
                title="Download HTML"
                data-testid={`html-app-download-${win.appId}`}
              >
                <Download size={12} />
              </button>
              <button
                className={`${styles.actionBtn} ${styles.deleteBtn} ${
                  deleteArmed ? styles.deleteArmed : ''
                }`}
                onClick={deleteApp}
                title={deleteArmed ? 'Click again to delete' : 'Delete app'}
                data-testid={`html-app-delete-${win.appId}`}
              >
                <Trash2 size={12} />
              </button>
            </>
          )}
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
              srcDoc={SANDBOX_BRIDGE + sandboxApp.html}
              sandbox="allow-scripts allow-forms allow-modals allow-pointer-lock"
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
            <button
              className={styles.historyClose}
              onClick={() => setHistoryOpen(false)}
              title="Close"
            >
              <X size={12} />
            </button>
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
                  <button
                    className={styles.historyRestore}
                    disabled={index === 0}
                    onClick={() => restoreVersion(version)}
                  >
                    Restore
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}
      {!isMobile && <div className={styles.resizeHandle} onMouseDown={handleResizeMouseDown} />}
    </div>
  );
};

export default AppWindow;
