import React, { useEffect, useRef, useState } from 'react';
import styles from './index.module.scss';

declare global {
  interface Window {
    Terminal?: new (options?: Record<string, unknown>) => any;
    FitAddon?: new () => any;
  }
}

const scriptCache = new Map<string, Promise<void>>();

function loadScript(src: string): Promise<void> {
  const existing = scriptCache.get(src);
  if (existing) return existing;
  const promise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(script);
  });
  scriptCache.set(src, promise);
  return promise;
}

function ensureStyles(): void {
  if (document.getElementById('xterm-styles')) return;
  const link = document.createElement('link');
  link.id = 'xterm-styles';
  link.rel = 'stylesheet';
  link.href = '/vendor/xterm/xterm.css';
  document.head.appendChild(link);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const TerminalApp: React.FC = () => {
  const hostRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState('Connecting…');

  useEffect(() => {
    let disposed = false;
    let socket: WebSocket | null = null;
    let term: any = null;
    let fit: any = null;
    let observer: ResizeObserver | null = null;
    let connectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = async () => {
      ensureStyles();
      await loadScript('/vendor/xterm/xterm.js');
      await loadScript('/vendor/xterm/addon-fit.js');
      if (disposed || !hostRef.current) return;
      try {
        const response = await fetch('/api/terminal-status', { cache: 'no-store' });
        const status = (await response.json()) as { allowed?: boolean; reason?: string };
        if (!status.allowed) {
          setStatus(status.reason || 'Terminal disabled or unavailable on this host');
          return;
        }
      } catch {
        // let the WebSocket report the failure
      }
      const TerminalCtor = window.Terminal;
      const fitModule = window.FitAddon as unknown as { FitAddon?: new () => any };
      const FitAddonCtor = fitModule?.FitAddon ?? (fitModule as unknown as new () => any);
      if (!TerminalCtor || !FitAddonCtor) {
        setStatus('Failed to load terminal renderer');
        return;
      }

      const computed = getComputedStyle(hostRef.current);
      const cssVar = (name: string, fallback: string) =>
        computed.getPropertyValue(name).trim() || fallback;
      term = new TerminalCtor({
        cursorBlink: true,
        fontSize: 13,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        theme: {
          background: cssVar('--cc-bg', '#0b0c10'),
          foreground: cssVar('--cc-text', '#d8dee9'),
          cursor: cssVar('--cc-accent', '#faea5f'),
          selectionBackground: cssVar('--cc-surface', '#3b4252'),
        },
      });
      fit = new FitAddonCtor();
      term.loadAddon(fit);
      term.open(hostRef.current);
      fit.fit();

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(
        `${protocol}//${window.location.host}/api/terminal?cols=${term.cols}&rows=${term.rows}`,
      );
      socket.onopen = () => {
        if (connectTimer) clearTimeout(connectTimer);
        setStatus('Connected');
      };
      socket.onclose = () =>
        setStatus((prev) =>
          prev === 'Connected' ? 'Session ended' : 'Terminal disabled or unavailable on this host',
        );
      socket.onerror = () => setStatus('Terminal disabled or unavailable on this host');
      connectTimer = setTimeout(() => {
        if (socket?.readyState !== WebSocket.OPEN) {
          setStatus('Terminal disabled or unavailable on this host');
        }
      }, 2500);
      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(String(event.data));
          if (message.type === 'data' && typeof message.data === 'string') {
            term.write(base64ToBytes(message.data));
          } else if (message.type === 'error') {
            setStatus(String(message.message || 'Terminal error'));
          } else if (message.type === 'exit') {
            setStatus('Session ended');
          }
        } catch {
          // ignore malformed frames
        }
      };

      term.onData((data: string) => {
        if (!socket || socket.readyState !== WebSocket.OPEN) return;
        socket.send(
          JSON.stringify({
            type: 'input',
            data: bytesToBase64(new TextEncoder().encode(data)),
          }),
        );
      });

      observer = new ResizeObserver(() => {
        try {
          fit.fit();
        } catch {
          // ignore
        }
      });
      observer.observe(hostRef.current);
    };

    connect().catch((err) => setStatus(String(err)));

    return () => {
      disposed = true;
      if (connectTimer) clearTimeout(connectTimer);
      observer?.disconnect();
      socket?.close();
      term?.dispose();
    };
  }, []);

  return (
    <div className={styles.terminalApp} data-testid="terminal-app">
      <div className={styles.statusBar}>
        <span className={styles.statusDot} data-live={status === 'Connected'} />
        <span>Terminal</span>
        <span className={styles.statusText}>{status}</span>
      </div>
      <div ref={hostRef} className={styles.termHost} />
    </div>
  );
};

export default TerminalApp;
