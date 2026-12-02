import React, { useEffect, useRef, useCallback, lazy, Suspense } from 'react';
import { X, Minus } from 'lucide-react';
import {
  type WindowState,
  closeWindow,
  focusWindow,
  minimizeWindow,
  moveWindow,
  resizeWindow,
} from '@/lib/windowManager';
import { getSourceDirToAppId } from '@/lib/appRegistry';
import { getSandboxApp } from '@/lib/sandboxApps';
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

const SANDBOX_BRIDGE = `<script>
(function () {
  function memoryStorage() {
    var m = new Map();
    return {
      getItem: function (k) { return m.has(k) ? m.get(k) : null; },
      setItem: function (k, v) { m.set(k, String(v)); },
      removeItem: function (k) { m.delete(k); },
      clear: function () { m.clear(); },
      key: function (i) { return Array.from(m.keys())[i] || null; },
      get length() { return m.size; }
    };
  }
  try { Object.defineProperty(window, 'localStorage', { value: memoryStorage(), configurable: true }); } catch (_) {}
  try { Object.defineProperty(window, 'sessionStorage', { value: memoryStorage(), configurable: true }); } catch (_) {}
})();
window.openroom = {
  emit: function (event, payload) { parent.postMessage({ type: "openroom:emit", event: event, payload: payload }, "*"); },
  setState: function (state) { parent.postMessage({ type: "openroom:state", state: state }, "*"); }
};
</script>`;

const AppWindow: React.FC<Props> = ({ win }) => {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const sandboxApp = getSandboxApp(win.appId);
  const isMobile = useIsMobile();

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

  if (win.minimized) return null;

  return (
    <div
      className={`${styles.window} ${isMobile ? styles.mobileWindow : ''}`}
      data-testid={`app-window-${win.appId}`}
      style={
        isMobile
          ? {
              left: 0,
              top: 0,
              width: '100vw',
              height: 'calc(100dvh - 56px)',
              zIndex: win.zIndex,
            }
          : {
              left: win.x,
              top: win.y,
              width: win.width,
              height: win.height,
              zIndex: win.zIndex,
            }
      }
      onMouseDown={() => focusWindow(win.appId)}
    >
      <div className={styles.titleBar} onMouseDown={handleMouseDown}>
        <span className={styles.title}>{win.title}</span>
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
      {!isMobile && <div className={styles.resizeHandle} onMouseDown={handleResizeMouseDown} />}
    </div>
  );
};

export default AppWindow;
