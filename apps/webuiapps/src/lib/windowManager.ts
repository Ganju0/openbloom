/**
 * Simple window manager
 * Manages App window states on the desktop
 */

import { getAppDisplayName, getAppDefaultSize } from './appRegistry';
import { getSandboxApp } from './sandboxApps';

export interface WindowState {
  appId: number;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  minimized: boolean;
  tileZone?: number | null;
}

type Listener = () => void;
const listeners = new Set<Listener>();

let windows: WindowState[] = [];
let nextZ = 100;
let offsetCounter = 0;

/**
 * Claim the next z-index value from the shared counter.
 * Used by both AppWindow (via focusWindow) and ChatPanel to participate
 * in the same stacking order — click either to bring it to front.
 */
export function claimZIndex(): number {
  return ++nextZ;
}

function notify() {
  listeners.forEach((fn) => fn());
}

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getWindows(): WindowState[] {
  return windows;
}

export function openWindow(appId: number): void {
  const existing = windows.find((w) => w.appId === appId);
  if (existing) {
    // Focus existing window
    existing.zIndex = ++nextZ;
    existing.minimized = false;
    windows = [...windows];
    notify();
    return;
  }

  const sandbox = getSandboxApp(appId);
  const size = sandbox ? { width: 900, height: 640 } : getAppDefaultSize(appId);
  const offset = (offsetCounter++ % 5) * 30;
  const viewportW = typeof window === 'undefined' ? 1280 : window.innerWidth;
  const viewportH = typeof window === 'undefined' ? 800 : window.innerHeight;
  const width = Math.min(size.width, Math.max(300, viewportW - 24));
  const height = Math.min(size.height, Math.max(200, viewportH - 72));

  const win: WindowState = {
    appId,
    title: sandbox?.title ?? getAppDisplayName(appId),
    x: Math.max(8, Math.min(80 + offset, viewportW - width - 16)),
    y: Math.max(38, Math.min(40 + offset, viewportH - height - 16)),
    width,
    height,
    zIndex: ++nextZ,
    minimized: false,
  };

  windows = [...windows, win];
  notify();
}

export function closeWindow(appId: number): void {
  windows = windows.filter((w) => w.appId !== appId);
  notify();
}

export function renameWindow(appId: number, title: string): void {
  const win = windows.find((w) => w.appId === appId);
  if (!win || win.title === title) return;
  win.title = title;
  windows = [...windows];
  notify();
}

export function closeAllWindows(): void {
  windows = [];
  notify();
}

export function focusWindow(appId: number): void {
  const win = windows.find((w) => w.appId === appId);
  if (win) {
    win.zIndex = ++nextZ;
    win.minimized = false;
    windows = [...windows];
    notify();
  }
}

export function minimizeWindow(appId: number): void {
  const win = windows.find((w) => w.appId === appId);
  if (win) {
    win.minimized = true;
    windows = [...windows];
    notify();
  }
}

/** Hide every open window (phone Home button). */
export function minimizeAllWindows(): void {
  windows = windows.map((w) => ({ ...w, minimized: true }));
  notify();
}

export function moveWindow(appId: number, x: number, y: number): void {
  const win = windows.find((w) => w.appId === appId);
  if (win) {
    const viewportW = typeof window === 'undefined' ? 1280 : window.innerWidth;
    const viewportH = typeof window === 'undefined' ? 800 : window.innerHeight;
    const maxX = Math.max(0, viewportW - Math.min(win.width, viewportW));
    const maxY = Math.max(0, viewportH - Math.min(win.height, viewportH));
    win.x = Math.max(0, Math.min(x, maxX));
    win.y = Math.max(0, Math.min(y, maxY));
    win.tileZone = null;
    windows = [...windows];
    notify();
  }
}

export function resizeWindow(appId: number, width: number, height: number): void {
  const win = windows.find((w) => w.appId === appId);
  if (win) {
    win.width = Math.max(300, width);
    win.height = Math.max(200, height);
    win.tileZone = null;
    windows = [...windows];
    notify();
  }
}

export function setWindowRect(
  appId: number,
  rect: { x: number; y: number; width: number; height: number },
  tileZone: number | null = null,
): void {
  const win = windows.find((w) => w.appId === appId);
  if (!win) return;
  win.x = Math.round(rect.x);
  win.y = Math.round(rect.y);
  win.width = Math.max(300, Math.round(rect.width));
  win.height = Math.max(200, Math.round(rect.height));
  win.tileZone = tileZone;
  windows = [...windows];
  notify();
}

export function clearAllTileZones(): void {
  let changed = false;
  for (const w of windows) {
    if (w.tileZone !== null && w.tileZone !== undefined) {
      w.tileZone = null;
      changed = true;
    }
  }
  if (changed) {
    windows = [...windows];
    notify();
  }
}

export type DesktopTilingMode = 'floating' | 'full' | 'cols-2' | 'cols-3' | 'rows-2' | 'grid-4';

export interface TilingBounds {
  left: number;
  top: number;
  width: number;
  height: number;
  gap?: number;
}

export function computeTilingZones(
  mode: Exclude<DesktopTilingMode, 'floating'>,
  bounds: TilingBounds,
): Array<{ x: number; y: number; width: number; height: number }> {
  const gap = bounds.gap ?? 10;
  const w = Math.max(300, Math.round(bounds.width));
  const h = Math.max(200, Math.round(bounds.height));
  const x0 = Math.round(bounds.left);
  const y0 = Math.round(bounds.top);

  if (mode === 'full') {
    return [{ x: x0, y: y0, width: w, height: h }];
  }
  if (mode === 'cols-2') {
    const cw = Math.max(300, Math.floor((w - gap) / 2));
    return [
      { x: x0, y: y0, width: cw, height: h },
      { x: x0 + cw + gap, y: y0, width: Math.max(300, w - cw - gap), height: h },
    ];
  }
  if (mode === 'cols-3') {
    const cw = Math.max(300, Math.floor((w - gap * 2) / 3));
    return [
      { x: x0, y: y0, width: cw, height: h },
      { x: x0 + cw + gap, y: y0, width: cw, height: h },
      { x: x0 + (cw + gap) * 2, y: y0, width: Math.max(300, w - (cw + gap) * 2), height: h },
    ];
  }
  if (mode === 'rows-2') {
    const rh = Math.max(200, Math.floor((h - gap) / 2));
    return [
      { x: x0, y: y0, width: w, height: rh },
      { x: x0, y: y0 + rh + gap, width: w, height: Math.max(200, h - rh - gap) },
    ];
  }
  // grid-4 (2x2)
  const cw = Math.max(300, Math.floor((w - gap) / 2));
  const rh = Math.max(200, Math.floor((h - gap) / 2));
  const rw = Math.max(300, w - cw - gap);
  const bh = Math.max(200, h - rh - gap);
  return [
    { x: x0, y: y0, width: cw, height: rh },
    { x: x0 + cw + gap, y: y0, width: rw, height: rh },
    { x: x0, y: y0 + rh + gap, width: cw, height: bh },
    { x: x0 + cw + gap, y: y0 + rh + gap, width: rw, height: bh },
  ];
}

export function tileOpenWindows(mode: DesktopTilingMode, bounds: TilingBounds): void {
  if (mode === 'floating') return;
  const open = windows.filter((w) => !w.minimized);
  if (open.length === 0) return;
  const zones = computeTilingZones(mode, bounds);
  let changed = false;
  open.forEach((win, idx) => {
    const zoneIdx = idx % zones.length;
    const z = zones[zoneIdx];
    if (
      win.x !== z.x ||
      win.y !== z.y ||
      win.width !== z.width ||
      win.height !== z.height ||
      win.tileZone !== zoneIdx
    ) {
      win.x = z.x;
      win.y = z.y;
      win.width = z.width;
      win.height = z.height;
      win.tileZone = zoneIdx;
      changed = true;
    }
  });
  if (changed) {
    windows = [...windows];
    notify();
  }
}

/** Reflow ONLY windows explicitly snapped into tile zones (leaves floating windows alone). */
export function reflowSnappedWindows(mode: DesktopTilingMode, bounds: TilingBounds): void {
  if (mode === 'floating') return;
  const zones = computeTilingZones(mode, bounds);
  let changed = false;
  for (const win of windows) {
    if (win.minimized || typeof win.tileZone !== 'number') continue;
    const z = zones[win.tileZone % zones.length];
    if (win.x !== z.x || win.y !== z.y || win.width !== z.width || win.height !== z.height) {
      win.x = z.x;
      win.y = z.y;
      win.width = z.width;
      win.height = z.height;
      changed = true;
    }
  }
  if (changed) {
    windows = [...windows];
    notify();
  }
}
