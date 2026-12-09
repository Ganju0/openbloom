import React, {
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react';
import {
  MessageCircle,
  Twitter,
  Music,
  BookOpen,
  Image,
  Circle,
  LayoutGrid,
  Mail,
  Crown,
  Shield,
  Newspaper,
  Radio,
  Sparkles,
  Video,
  PanelTop,
  Terminal,
  X,
  RotateCcw,
  Globe,
  Home,
  Settings,
  Users,
  Square,
  Folder,
  Gamepad2,
  Upload,
  Columns2,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  XSquare,
  Trash2,
  Pin,
  Download,
  Cpu,
  GitBranch,
  BookMarked,
  Archive,
  type LucideIcon,
} from 'lucide-react';
import ChatPanel from '../ChatPanel';
import ChatWindow from '../ChatWindow';
import AppWindow from '../AppWindow';
import Live2DStage from '../Live2DStage';
import KeyedVideoStage from '../KeyedVideoStage';
import {
  getWindows,
  subscribe,
  openWindow,
  closeWindow,
  minimizeAllWindows,
  claimZIndex,
  clearAllTileZones,
  computeTilingZones,
  reflowSnappedWindows,
  setWindowRect,
  tileOpenWindows,
  type DesktopTilingMode,
} from '@/lib/windowManager';
import { useIsMobile } from '@/lib/useIsMobile';
import { getDesktopApps, isDesktopAppVisible } from '@/lib/appRegistry';
import { fetchAuthStatus, isAdminStatus } from '@/lib/authClient';
import { reportUserOsAction, onOSEvent } from '@/lib/vibeContainerMock';
import { setReportUserActions } from '@/lib';
import {
  loadChatMode,
  saveChatMode,
  nextChatMode,
  onChatModeChange,
  chatModeLabel,
  chatModeShortLabel,
  type ChatMode,
} from '@/lib/chatMode';
import { seedMetaFiles } from '@/lib/seedMeta';
import * as idb from '@/lib/diskStorage';
import { DEFAULT_WALLPAPER } from '@/lib/appearance';
import { getTheme, themeFromPalette, themeToCssVars } from '@/lib/themes';
import {
  DEFAULT_COLLECTION,
  getActiveCharacter,
  loadCharacterCollection,
  loadCharacterCollectionSync,
  saveCharacterCollection,
  type CharacterCollection,
  type CharacterConfig,
} from '@/lib/characterManager';
import {
  createSandboxApp,
  getSandboxApps,
  loadSandboxApps,
  subscribeSandboxApps,
} from '@/lib/sandboxApps';
import { validateHtml } from '@/lib/htmlAppTools';
import { getSessionPath } from '@/lib/sessionPath';
import styles from './index.module.scss';

function useWindows() {
  return useSyncExternalStore(subscribe, getWindows);
}

/** Lucide icon name to component mapping */
const ICON_MAP: Record<string, LucideIcon> = {
  Twitter,
  Music,
  BookOpen,
  Image,
  Circle,
  LayoutGrid,
  Mail,
  Crown,
  Shield,
  Newspaper,
  Radio,
  Sparkles,
  MessageCircle,
  Video,
  Terminal,
  Users,
  Folder,
  Gamepad2,
  Cpu,
  Settings,
  GitBranch,
  BookMarked,
  Archive,
};

const SETTINGS_APP_ID = 18;
const CANVAS_APP_ID = 19;
const CHARACTERS_APP_ID = 21;
const TILING_STORAGE_KEY = 'openroom-desktop-tiling';
const MOBILE_CHAT_COLLAPSED_KEY = 'openroom-mobile-chat-collapsed';
const OPEN_WINDOWS_STORAGE_KEY = 'openroom-open-windows';
const CHAT_WINDOWS_STORAGE_KEY = 'openroom-chat-windows';
const RECENT_SCENES_STORAGE_KEY = 'openroom-recent-scenes';

interface ShellChatWindow {
  id: string;
  chatId: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
}

interface RecentSceneItem {
  url: string;
  label: string;
  isVideo: boolean;
  loop?: boolean;
  at: number;
}

function loadBoolStorage(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === '1' || raw === 'true') return true;
    if (raw === '0' || raw === 'false') return false;
  } catch {
    // ignore
  }
  return fallback;
}

function recentScenesKey(charId: string): string {
  return `${RECENT_SCENES_STORAGE_KEY}-${charId || 'default'}`;
}

function loadRecentScenes(charId: string): RecentSceneItem[] {
  try {
    const raw = localStorage.getItem(recentScenesKey(charId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 12) : [];
  } catch {
    return [];
  }
}

function labelFromSceneUrl(url: string, explicitTitle?: string): string {
  if (explicitTitle?.trim()) return explicitTitle.trim().slice(0, 48);
  try {
    const u = new URL(url, 'http://localhost');
    const last = decodeURIComponent(u.pathname.split('/').pop() || 'Scene');
    return last.slice(0, 48);
  } catch {
    return 'Scene';
  }
}

const TILING_OPTIONS: Array<{ id: DesktopTilingMode; label: string }> = [
  { id: 'floating', label: 'Floating' },
  { id: 'full', label: 'Full' },
  { id: 'cols-2', label: '2 Columns' },
  { id: 'cols-3', label: '3 Columns' },
  { id: 'rows-2', label: '2 Rows' },
  { id: 'grid-4', label: '4 Grid' },
];

function formatDockClock(date: Date): string {
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const day = date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `${time} · ${day}`;
}

const DESKTOP_APPS = getDesktopApps().map((app) => ({
  ...app,
  IconComp: ICON_MAP[app.icon] || Circle,
}));

function parseWallpaperPosition(pos?: string): { x: number; y: number } {
  switch (pos) {
    case 'top':
      return { x: 50, y: 0 };
    case 'bottom':
      return { x: 50, y: 100 };
    case 'left':
      return { x: 0, y: 50 };
    case 'right':
      return { x: 100, y: 50 };
    default:
      return { x: 50, y: 50 };
  }
}

function isVideoUrl(url: string): boolean {
  const trimmed = (url || '').trim();
  if (!trimmed) return false;
  if (/^data:video\//i.test(trimmed)) return true;
  const videoExt = /\.(mp4|webm|mov|ogg|m4v)$/;
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
    const parsed = new URL(trimmed, base);
    if (videoExt.test(parsed.pathname.toLowerCase())) return true;
    const pathParam = parsed.searchParams.get('path');
    if (pathParam && videoExt.test(pathParam.toLowerCase())) return true;
    return false;
  } catch {
    return /\.(mp4|webm|mov|ogg|m4v)(\?|#|$)/i.test(trimmed);
  }
}

function isHtmlUrl(url: string): boolean {
  const trimmed = (url || '').trim();
  if (!trimmed) return false;
  if (/^data:text\/html/i.test(trimmed)) return true;
  const htmlExt = /\.(html|htm)$/;
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
    const parsed = new URL(trimmed, base);
    if (htmlExt.test(parsed.pathname.toLowerCase())) return true;
    const pathParam = parsed.searchParams.get('path');
    if (pathParam && htmlExt.test(pathParam.toLowerCase())) return true;
    return false;
  } catch {
    return /\.(html|htm)(\?|#|$)/i.test(trimmed);
  }
}

const Shell: React.FC = () => {
  const [chatOpen, setChatOpen] = useState(true);
  const [mobileChatCollapsed, setMobileChatCollapsed] = useState(() =>
    loadBoolStorage(MOBILE_CHAT_COLLAPSED_KEY, true),
  );
  const [showRecents, setShowRecents] = useState(false);
  const [recentsPosition, setRecentsPosition] = useState<{ left: number; bottom: number } | null>(
    null,
  );
  const recentsButtonRef = useRef<HTMLButtonElement>(null);
  const [showSceneMenu, setShowSceneMenu] = useState(false);
  const [showMediaPane, setShowMediaPane] = useState(false);
  const [recentScenes, setRecentScenes] = useState<RecentSceneItem[]>(() =>
    loadRecentScenes((loadCharacterCollectionSync() ?? DEFAULT_COLLECTION).activeId),
  );
  const [libraryVideos, setLibraryVideos] = useState<
    Array<{ id: string; fileName?: string; title: string; url: string }>
  >([]);
  const [wallpaperMuted, setWallpaperMuted] = useState(true);
  const [wallpaperPaused, setWallpaperPaused] = useState(false);
  const [wallpaperVolume, setWallpaperVolume] = useState(0.8);
  const [activeEmotion, setActiveEmotion] = useState<string>('default');
  const [stableViewportH, setStableViewportH] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerHeight : 800,
  );
  const mobileSwipeRef = useRef<{
    startX: number;
    startY: number;
    lastY: number;
    axis: 'none' | 'x' | 'y';
  } | null>(null);
  const [activeCharacter, setActiveCharacter] = useState<CharacterConfig>(() =>
    getActiveCharacter(loadCharacterCollectionSync() ?? DEFAULT_COLLECTION),
  );
  const isMobile = useIsMobile();
  const [reportEnabled, setReportEnabled] = useState(true);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [wallpaper, setWallpaper] = useState(DEFAULT_WALLPAPER);
  const [wallpaperLoop, setWallpaperLoop] = useState(true);
  const [characterWallpaper, setCharacterWallpaper] = useState(DEFAULT_WALLPAPER);
  const [tilingMode, setTilingMode] = useState<DesktopTilingMode>(() => {
    try {
      const saved = localStorage.getItem(TILING_STORAGE_KEY);
      if (
        saved === 'floating' ||
        saved === 'full' ||
        saved === 'cols-2' ||
        saved === 'cols-3' ||
        saved === 'rows-2' ||
        saved === 'grid-4'
      ) {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'floating';
  });
  const [showTilingMenu, setShowTilingMenu] = useState(false);
  const [desktopChatLayout, setDesktopChatLayout] = useState({
    open: true,
    docked: true,
    width: 360,
  });
  const [clockLabel, setClockLabel] = useState(() => formatDockClock(new Date()));
  const [chatActivity, setChatActivity] = useState<{
    generating: boolean;
    characterName: string;
  }>({ generating: false, characterName: '' });
  const [desktopUnread, setDesktopUnread] = useState(false);
  const [desktopNotify, setDesktopNotify] = useState<{
    id: string;
    characterName: string;
    text: string;
  } | null>(null);
  const desktopNotifyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bottomBarRef = useRef<HTMLDivElement>(null);
  const [pinnedAppIds, setPinnedAppIds] = useState<number[]>(() => {
    try {
      const raw = localStorage.getItem('openroom-dock-pinned-apps');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'number') : [];
    } catch {
      return [];
    }
  });
  const [draggingPinId, setDraggingPinId] = useState<number | null>(null);
  const togglePinApp = useCallback((appId: number) => {
    setPinnedAppIds((prev) => {
      const next = prev.includes(appId) ? prev.filter((id) => id !== appId) : [...prev, appId];
      try {
        localStorage.setItem('openroom-dock-pinned-apps', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);
  const reorderPinnedApp = useCallback((fromId: number, toId: number) => {
    if (fromId === toId) return;
    setPinnedAppIds((prev) => {
      const fromIdx = prev.indexOf(fromId);
      const toIdx = prev.indexOf(toId);
      if (fromIdx < 0 || toIdx < 0) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      try {
        localStorage.setItem('openroom-dock-pinned-apps', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);
  const [dragZonesPreview, setDragZonesPreview] = useState<{
    zones: Array<{ x: number; y: number; width: number; height: number }>;
    hoverIndex: number | null;
  } | null>(null);
  const [wallpaperFit, setWallpaperFit] = useState<'cover' | 'contain'>('cover');
  const [wallpaperX, setWallpaperX] = useState(50);
  const [wallpaperY, setWallpaperY] = useState(50);
  const [wallpaperZoom, setWallpaperZoom] = useState(1);
  const [activeTheme, setActiveTheme] = useState(() => getTheme());
  const activeCharIdRef = useRef<string | null>(null);
  const lastCharWallpaperRef = useRef<string | null>(null);
  const [chatZIndex, setChatZIndex] = useState(() => claimZIndex());
  const windows = useWindows();
  const [chatWindows, setChatWindows] = useState<ShellChatWindow[]>(() => {
    try {
      const raw = localStorage.getItem(CHAT_WINDOWS_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter(
          (w): w is ShellChatWindow =>
            !!w &&
            typeof w.chatId === 'string' &&
            typeof w.x === 'number' &&
            typeof w.y === 'number',
        )
        .map((w) => ({ ...w, zIndex: typeof w.zIndex === 'number' ? w.zIndex : claimZIndex() }));
    } catch {
      return [];
    }
  });
  // Persist mobile chat collapsed and open windows across reloads/sleep.

  useEffect(() => {
    try {
      localStorage.setItem(MOBILE_CHAT_COLLAPSED_KEY, mobileChatCollapsed ? '1' : '0');
    } catch {
      // ignore
    }
  }, [mobileChatCollapsed]);

  const [showDesktopIcons, setShowDesktopIcons] = useState<boolean>(() =>
    loadBoolStorage('openroom-show-desktop-icons', true),
  );
  useEffect(() => {
    try {
      localStorage.setItem('openroom-show-desktop-icons', showDesktopIcons ? '1' : '0');
    } catch {
      // ignore
    }
  }, [showDesktopIcons]);
  useEffect(() => {
    const handler = (e: Event) => {
      const next = (e as CustomEvent<{ show?: boolean }>).detail?.show;
      if (typeof next === 'boolean') setShowDesktopIcons(next);
    };
    window.addEventListener('openroom-desktop-icons-changed', handler);
    return () => window.removeEventListener('openroom-desktop-icons-changed', handler);
  }, []);

  // Restore open non-minimized app windows once on initial boot.
  const restoredWindowsRef = useRef(false);
  useEffect(() => {
    if (restoredWindowsRef.current) return;
    restoredWindowsRef.current = true;
    try {
      const raw = localStorage.getItem(OPEN_WINDOWS_STORAGE_KEY);
      if (!raw) return;
      const ids = JSON.parse(raw);
      if (Array.isArray(ids)) {
        for (const id of ids) {
          if (typeof id === 'number' && Number.isFinite(id)) openWindow(id);
        }
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    try {
      const visibleIds = windows.filter((w) => !w.minimized).map((w) => w.appId);
      localStorage.setItem(OPEN_WINDOWS_STORAGE_KEY, JSON.stringify(visibleIds));
    } catch {
      // ignore
    }
  }, [windows]);

  useEffect(() => {
    try {
      localStorage.setItem(CHAT_WINDOWS_STORAGE_KEY, JSON.stringify(chatWindows));
    } catch {
      // ignore
    }
  }, [chatWindows]);

  // Desktop chat windows: one ChatPanel per chat, opened from the Chats app.
  useEffect(() => {
    const handler = (e: Event) => {
      if (isMobile) return;
      const detail = (e as CustomEvent<{ chatId?: string; title?: string }>).detail;
      const chatId = detail?.chatId;
      if (!chatId) return;
      setChatWindows((prev) => {
        const zIndex = claimZIndex();
        const existing = prev.find((w) => w.chatId === chatId);
        if (existing) {
          return prev.map((w) =>
            w.chatId === chatId ? { ...w, title: detail?.title || w.title, zIndex } : w,
          );
        }
        const index = prev.length;
        return [
          ...prev,
          {
            id: `cw-${chatId}`,
            chatId,
            title: detail?.title || 'Chat',
            x: Math.max(40, 72 + index * 32),
            y: Math.max(24, 56 + index * 32),
            width: 460,
            height: 620,
            zIndex,
          },
        ];
      });
    };
    window.addEventListener('openroom-open-chat-window', handler);
    return () => window.removeEventListener('openroom-open-chat-window', handler);
  }, [isMobile]);

  // Home button: minimize open apps, collapse chat, close overlays -> back to desktop & app list!
  const handleMobileHome = useCallback(() => {
    minimizeAllWindows();
    setChatOpen(true);
    setMobileChatCollapsed(true);
    setShowRecents(false);
    setShowSceneMenu(false);
    setShowMediaPane(false);
  }, []);

  const updateActiveCharacterAppearance = useCallback((patch: Partial<CharacterConfig>) => {
    const col = loadCharacterCollectionSync() ?? DEFAULT_COLLECTION;
    const active = col.items[col.activeId];
    if (!active) return;
    const updated: CharacterCollection = {
      ...col,
      items: { ...col.items, [active.id]: { ...active, ...patch } },
    };
    setActiveCharacter({ ...active, ...patch });
    void saveCharacterCollection(updated);
    window.dispatchEvent(new CustomEvent('openroom-character-changed', { detail: updated }));
  }, []);

  // Sync volume & play/pause to the live background <video>
  useEffect(() => {
    const v = wallpaperVideoRef.current;
    if (!v) return;
    v.volume = Math.max(0, Math.min(1, wallpaperVolume));
  }, [wallpaperVolume, wallpaper]);

  const toggleWallpaperPlayPause = useCallback(() => {
    const v = wallpaperVideoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
      setWallpaperPaused(false);
    } else {
      v.pause();
      setWallpaperPaused(true);
    }
  }, []);

  const seekWallpaperBy = useCallback((deltaSec: number) => {
    const v = wallpaperVideoRef.current;
    if (!v || !Number.isFinite(v.currentTime)) return;
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : Infinity;
    v.currentTime = Math.max(0, Math.min(dur, v.currentTime + deltaSec));
  }, []);

  const removeRecentScene = useCallback((url: string) => {
    setRecentScenes((prev) => {
      const next = prev.filter((item) => item.url !== url);
      try {
        localStorage.setItem(recentScenesKey(activeCharIdRef.current), JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const removeLibraryVideo = useCallback(async (fileName: string) => {
    try {
      await fetch(`/api/yt/library/media/${encodeURIComponent(fileName)}`, { method: 'DELETE' });
    } catch {
      // ignore
    }
    setLibraryVideos((prev) => prev.filter((v) => v.fileName !== fileName));
  }, []);

  const handleCloseTopApp = useCallback(() => {
    const visibleWins = windows.filter((w) => !w.minimized);
    if (visibleWins.length === 0) return;
    const top = visibleWins.reduce((a, b) => (b.zIndex > a.zIndex ? b : a), visibleWins[0]);
    closeWindow(top.appId);
  }, [windows]);

  const openSceneMenu = useCallback(() => {
    setShowSceneMenu((prev) => {
      const opening = !prev;
      if (opening) {
        fetch('/api/yt/library')
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (Array.isArray(data?.items)) {
              setLibraryVideos(
                data.items.map(
                  (it: { id: string; fileName?: string; title: string; url: string }) => ({
                    id: it.id,
                    fileName: it.fileName,
                    title: it.title,
                    url: it.url,
                  }),
                ),
              );
            }
          })
          .catch(() => {});
      }
      return opening;
    });
  }, []);

  const applySceneWallpaper = useCallback(
    (url: string, loop = true, label?: string) => {
      setWallpaper(url);
      setWallpaperLoop(loop);
      setShowSceneMenu(false);
      setRecentScenes((prev) => {
        const entry: RecentSceneItem = {
          url,
          label: labelFromSceneUrl(url, label),
          isVideo: isVideoUrl(url),
          loop,
          at: Date.now(),
        };
        const next = [entry, ...prev.filter((item) => item.url !== url)].slice(0, 12);
        try {
          localStorage.setItem(recentScenesKey(activeCharIdRef.current), JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
      // Persist on the host character config so other browsers & devices load the same wallpaper
      updateActiveCharacterAppearance({ wallpaper: url });
      idb
        .putTextFilesByJSON({
          files: [
            {
              path: '/wallpaper',
              name: 'state.json',
              content: JSON.stringify({ selected_wallpaper: url }),
            },
          ],
        })
        .catch(() => {});
    },
    [updateActiveCharacterAppearance],
  );

  const handleDesktopPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (!isMobile) return;
      const hasVisibleApp = windows.some((w) => !w.minimized);
      if (hasVisibleApp) return;
      mobileSwipeRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        lastY: e.clientY,
        axis: 'none',
      };
    },
    [isMobile, windows],
  );

  const handleDesktopPointerMove = useCallback((e: React.PointerEvent) => {
    const drag = mobileSwipeRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (drag.axis === 'none') {
      if (Math.abs(dx) < 16 && Math.abs(dy) < 16) return;
      drag.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
    }

    if (drag.axis === 'y') {
      drag.lastY = e.clientY;
      if (dy < -46) {
        // Swipe up anywhere on desktop -> raise chat!
        mobileSwipeRef.current = null;
        setMobileChatCollapsed(false);
        window.dispatchEvent(new Event('openroom-mobile-swipe-up-chat'));
      }
    }
  }, []);

  const handleDesktopPointerUp = useCallback(() => {
    mobileSwipeRef.current = null;
  }, []);

  const handleMobileCollapsedChange = useCallback((collapsed: boolean) => {
    setMobileChatCollapsed(collapsed);
    if (!collapsed) {
      setChatZIndex(claimZIndex());
    }
  }, []);

  useEffect(() => {
    if (isMobile) {
      setChatOpen(true);
    }
  }, [isMobile]);

  const positionRecents = useCallback(() => {
    const rect = recentsButtonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(340, window.innerWidth - 16);
    const left = Math.min(
      Math.max(8, rect.left + rect.width / 2 - width / 2),
      window.innerWidth - width - 8,
    );
    setRecentsPosition({ left, bottom: window.innerHeight - rect.top + 8 });
  }, []);

  const toggleRecents = useCallback(() => {
    if (!showRecents) positionRecents();
    setShowRecents((value) => !value);
  }, [positionRecents, showRecents]);

  useEffect(() => {
    if (!showRecents) return undefined;
    const onResize = () => positionRecents();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [positionRecents, showRecents]);

  const [isAdmin, setIsAdmin] = useState(true);
  const [mobileKeyboardOpen, setMobileKeyboardOpen] = useState(false);
  const [mobileChatKeyboard, setMobileChatKeyboard] = useState(false);
  useEffect(() => {
    void fetchAuthStatus().then((status) => {
      if (status) setIsAdmin(isAdminStatus(status));
    });
  }, []);
  useEffect(() => {
    if (!isMobile) {
      setMobileKeyboardOpen(false);
      setMobileChatKeyboard(false);
      document.documentElement.style.removeProperty('--mobile-bottom-inset');
      return undefined;
    }
    const isEditable = (el: EventTarget | null): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      if (el.isContentEditable) return true;
      const tag = el.tagName;
      if (tag === 'TEXTAREA') return true;
      if (tag === 'INPUT') {
        const type = (el as HTMLInputElement).type?.toLowerCase() || 'text';
        return ![
          'button',
          'checkbox',
          'radio',
          'range',
          'submit',
          'reset',
          'file',
          'color',
        ].includes(type);
      }
      return false;
    };
    const vv = window.visualViewport;
    let lastWidth = window.innerWidth;
    let baselineHeight = Math.max(window.innerHeight, vv?.height ?? window.innerHeight);
    let wasShrunk = false;
    let blurTimer: ReturnType<typeof setTimeout> | null = null;

    const onFocusIn = (e: FocusEvent) => {
      if (blurTimer) {
        clearTimeout(blurTimer);
        blurTimer = null;
      }
      if (isEditable(e.target)) {
        setMobileKeyboardOpen(true);
        const inChat =
          e.target instanceof HTMLElement &&
          !!e.target.closest('[data-testid="chat-panel"], [data-chat-modal="true"]');
        setMobileChatKeyboard(inChat);
      }
    };
    const onFocusOut = () => {
      if (blurTimer) clearTimeout(blurTimer);
      blurTimer = setTimeout(() => {
        if (!isEditable(document.activeElement)) {
          setMobileKeyboardOpen(false);
          setMobileChatKeyboard(false);
        }
      }, 60);
    };
    const onViewportResize = () => {
      const h = vv ? vv.height : window.innerHeight;
      const w = window.innerWidth;
      if (Math.abs(w - lastWidth) > 40) {
        lastWidth = w;
        baselineHeight = Math.max(window.innerHeight, h);
        wasShrunk = false;
        setStableViewportH(Math.round(baselineHeight));
      }
      if (h > baselineHeight) {
        baselineHeight = h;
        setStableViewportH(Math.round(baselineHeight));
      }
      const shrunk = baselineHeight - h > 110;
      if (shrunk) {
        wasShrunk = true;
        setMobileKeyboardOpen(true);
        const ae = document.activeElement;
        if (
          ae instanceof HTMLElement &&
          ae.closest('[data-testid="chat-panel"], [data-chat-modal="true"]')
        ) {
          setMobileChatKeyboard(true);
        }
      } else if (wasShrunk && h >= baselineHeight - 60) {
        wasShrunk = false;
        setMobileKeyboardOpen(false);
        setMobileChatKeyboard(false);
      }
    };
    const onCustomEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ open?: boolean; fromChat?: boolean }>).detail;
      setMobileKeyboardOpen(!!detail?.open);
      setMobileChatKeyboard(!!detail?.open && !!detail?.fromChat);
    };

    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    vv?.addEventListener('resize', onViewportResize);
    window.addEventListener('resize', onViewportResize);
    window.addEventListener('openroom-mobile-keyboard', onCustomEvent);
    return () => {
      if (blurTimer) clearTimeout(blurTimer);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      vv?.removeEventListener('resize', onViewportResize);
      window.removeEventListener('resize', onViewportResize);
      window.removeEventListener('openroom-mobile-keyboard', onCustomEvent);
    };
  }, [isMobile]);

  useEffect(() => {
    if (!isMobile) {
      document.documentElement.style.removeProperty('--mobile-bottom-inset');
      return;
    }
    document.documentElement.style.setProperty(
      '--mobile-bottom-inset',
      mobileKeyboardOpen ? '0px' : 'var(--mobile-chat-bottom-inset, 54px)',
    );
  }, [isMobile, mobileKeyboardOpen]);

  const sandboxApps = useSyncExternalStore(subscribeSandboxApps, getSandboxApps);
  const desktopApps = useMemo(
    () =>
      [
        ...DESKTOP_APPS,
        ...sandboxApps
          .filter((app) => !app.characterId || app.characterId === activeCharacter.id)
          .map((app) => ({
            appId: app.appId,
            appName: 'html',
            displayName: app.title,
            icon: 'Globe',
            color: '#5b8def',
            IconComp: Globe,
          })),
        {
          appId: CANVAS_APP_ID,
          appName: 'canvas',
          displayName: 'Canvas',
          icon: 'PanelTop',
          color: '#38bdf8',
          IconComp: PanelTop,
        },
      ].filter((app) => isDesktopAppVisible(app.appId, activeCharacter, isAdmin)),
    [sandboxApps, activeCharacter, isAdmin],
  );

  const htmlImportRef = useRef<HTMLInputElement>(null);
  const htmlWallpaperInputRef = useRef<HTMLInputElement>(null);
  const [htmlImportError, setHtmlImportError] = useState<string | null>(null);
  const handleHtmlWallpaperUpload = useCallback(
    async (file: File) => {
      const html = await file.text();
      const invalid = validateHtml(html);
      if (invalid) {
        setHtmlImportError(invalid.replace(/^error:\s*/, ''));
        window.setTimeout(() => setHtmlImportError(null), 4000);
        return;
      }
      const title = file.name.replace(/\.(html|htm)$/i, '').trim() || 'HTML Wallpaper';
      const slug =
        title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 40) || 'scene';
      const sp = getSessionPath() || `${activeCharIdRef.current || 'sakura'}/default`;
      const relPath = `${sp}/wallpapers/${slug}-${Date.now()}.html`;
      const url = `/api/session-data?path=${encodeURIComponent(relPath)}`;
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
          body: html,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        applySceneWallpaper(url, true, title);
        setShowSceneMenu(false);
      } catch (err) {
        setHtmlImportError(`Failed to save HTML wallpaper: ${String(err)}`);
        window.setTimeout(() => setHtmlImportError(null), 4000);
      }
    },
    [applySceneWallpaper],
  );
  const handleHtmlImport = useCallback(async (file: File) => {
    const html = await file.text();
    const invalid = validateHtml(html);
    if (invalid) {
      setHtmlImportError(invalid.replace(/^error:\s*/, ''));
      window.setTimeout(() => setHtmlImportError(null), 4000);
      return;
    }
    setHtmlImportError(null);
    const title = file.name.replace(/\.html?$/i, '').trim() || 'Imported HTML App';
    const app = createSandboxApp(title, html, undefined, 'import');
    openWindow(app.appId);
  }, []);

  const themeVars = useMemo(() => themeToCssVars(activeTheme), [activeTheme]);
  const appIconById = useMemo(
    () => new Map(desktopApps.map((app) => [app.appId, app.IconComp])),
    [desktopApps],
  );
  const isVideoWallpaper = isVideoUrl(wallpaper);
  const isHtmlWallpaper = isHtmlUrl(wallpaper);
  const bgWallpaper = isVideoWallpaper || isHtmlWallpaper ? DEFAULT_WALLPAPER : wallpaper;
  const allowWallpaperAudio = !!activeCharacter.allow_wallpaper_audio;
  const wallpaperVideoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = wallpaperVideoRef.current;
    if (!isVideoWallpaper || !video) return undefined;
    let unlockListener: (() => void) | null = null;

    video.muted = !allowWallpaperAudio;
    const playPromise = video.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        if (!allowWallpaperAudio) return;
        // Browser blocked unmuted autoplay before a user gesture; start muted and unmute on first interaction.
        video.muted = true;
        void video.play().catch(() => {});
        unlockListener = () => {
          video.muted = false;
          void video.play().catch(() => {});
          if (unlockListener) {
            window.removeEventListener('pointerdown', unlockListener, true);
            window.removeEventListener('keydown', unlockListener, true);
            unlockListener = null;
          }
        };
        window.addEventListener('pointerdown', unlockListener, true);
        window.addEventListener('keydown', unlockListener, true);
      });
    }
    return () => {
      if (unlockListener) {
        window.removeEventListener('pointerdown', unlockListener, true);
        window.removeEventListener('keydown', unlockListener, true);
      }
    };
  }, [isVideoWallpaper, wallpaper, allowWallpaperAudio]);

  useEffect(() => {
    seedMetaFiles();
  }, []);

  // Reactivity mode: Quiet / Balanced / Reactive.
  const [chatMode, setChatMode] = useState<ChatMode>(loadChatMode);
  useEffect(() => onChatModeChange(setChatMode), []);
  const cycleChatMode = useCallback(() => {
    const next = nextChatMode(chatMode);
    saveChatMode(next);
    setChatMode(next);
  }, [chatMode]);

  // Pause user action reporting in Quiet mode.
  useEffect(() => {
    const shouldListen = chatMode !== 'low';
    setReportUserActions(shouldListen);
    setReportEnabled(shouldListen);
  }, [chatMode]);

  // Update desktop dock clock every 15s.
  useEffect(() => {
    if (isMobile) return undefined;
    const tick = () => setClockLabel(formatDockClock(new Date()));
    tick();
    const id = window.setInterval(tick, 15000);
    return () => window.clearInterval(id);
  }, [isMobile]);

  // Listen for desktop chat layout, typing activity, and new-message notifications.
  useEffect(() => {
    const onLayout = (e: Event) => {
      const detail = (e as CustomEvent<{ open?: boolean; docked?: boolean; width?: number }>)
        .detail;
      if (detail) {
        setDesktopChatLayout({
          open: !!detail.open,
          docked: detail.docked !== false,
          width: typeof detail.width === 'number' ? detail.width : 360,
        });
      }
    };
    const onActivity = (e: Event) => {
      const detail = (e as CustomEvent<{ generating?: boolean; characterName?: string }>).detail;
      if (detail) {
        setChatActivity({
          generating: !!detail.generating,
          characterName: detail.characterName || activeCharacter.character_name,
        });
      }
    };
    const onNotify = (e: Event) => {
      const detail = (e as CustomEvent<{ id?: string; characterName?: string; text?: string }>)
        .detail;
      if (!detail?.text) return;
      if (isMobile || chatOpen) return;
      setDesktopUnread(true);
      setDesktopNotify({
        id: detail.id || String(Date.now()),
        characterName: detail.characterName || activeCharacter.character_name,
        text: detail.text,
      });
      if (desktopNotifyTimerRef.current) clearTimeout(desktopNotifyTimerRef.current);
      desktopNotifyTimerRef.current = setTimeout(() => {
        setDesktopNotify(null);
      }, 8000);
    };
    window.addEventListener('openroom-desktop-chat-layout', onLayout);
    window.addEventListener('openroom-chat-activity', onActivity);
    window.addEventListener('openroom-chat-notify', onNotify);
    return () => {
      window.removeEventListener('openroom-desktop-chat-layout', onLayout);
      window.removeEventListener('openroom-chat-activity', onActivity);
      window.removeEventListener('openroom-chat-notify', onNotify);
    };
  }, [isMobile, chatOpen, activeCharacter.character_name]);

  useEffect(() => {
    if (chatOpen) {
      setDesktopUnread(false);
      setDesktopNotify(null);
    }
  }, [chatOpen]);

  useEffect(
    () => () => {
      if (desktopNotifyTimerRef.current) clearTimeout(desktopNotifyTimerRef.current);
    },
    [],
  );

  // Persist tiling mode; reflow ONLY explicitly snapped windows when chat or viewport resizes.
  useEffect(() => {
    try {
      localStorage.setItem(TILING_STORAGE_KEY, tilingMode);
    } catch {
      // ignore
    }
    if (tilingMode === 'floating') {
      clearAllTileZones();
    }
  }, [tilingMode]);

  const getTilingBounds = useCallback(() => {
    const rightReserve = chatOpen && desktopChatLayout.docked ? desktopChatLayout.width + 24 : 12;
    return {
      left: 12,
      top: 12,
      width: Math.max(320, window.innerWidth - 12 - rightReserve),
      height: Math.max(240, window.innerHeight - 92),
      gap: 10,
    };
  }, [chatOpen, desktopChatLayout.docked, desktopChatLayout.width]);

  useEffect(() => {
    if (isMobile || tilingMode === 'floating') return undefined;
    const apply = () => reflowSnappedWindows(tilingMode, getTilingBounds());
    apply();
    window.addEventListener('resize', apply);
    return () => window.removeEventListener('resize', apply);
  }, [isMobile, tilingMode, getTilingBounds]);

  // Drag-into-zone snapping:
  //  - In ALL modes: dragging to the top-left corner maximizes/full-screens the window.
  //  - In tiling modes: visual zone indicators cover each tile, while the snap hit-box is
  //    inset closer to each zone's center so windows don't snap accidentally near edges.
  useEffect(() => {
    if (isMobile) {
      setDragZonesPreview(null);
      return undefined;
    }
    const onDrag = (e: Event) => {
      const detail = (
        e as CustomEvent<{
          phase: 'move' | 'end';
          appId: number;
          clientX: number;
          clientY: number;
        }>
      ).detail;
      if (!detail) return;
      const bounds = getTilingBounds();
      const topLeftHit = detail.clientX <= 56 && detail.clientY <= 56;
      const fullRect = {
        x: bounds.left,
        y: bounds.top,
        width: bounds.width,
        height: bounds.height,
      };

      if (topLeftHit) {
        if (detail.phase === 'move') {
          setDragZonesPreview({ zones: [fullRect], hoverIndex: 0 });
        } else {
          setDragZonesPreview(null);
          setWindowRect(detail.appId, fullRect, tilingMode === 'full' ? 0 : null);
        }
        return;
      }

      if (tilingMode === 'floating') {
        setDragZonesPreview(null);
        return;
      }

      const zones = computeTilingZones(tilingMode, bounds);
      const hitIdx = zones.findIndex((z) => {
        const insetX = Math.min(z.width * 0.22, Math.max(0, (z.width - 64) / 2));
        const insetY = Math.min(z.height * 0.22, Math.max(0, (z.height - 64) / 2));
        return (
          detail.clientX >= z.x + insetX &&
          detail.clientX <= z.x + z.width - insetX &&
          detail.clientY >= z.y + insetY &&
          detail.clientY <= z.y + z.height - insetY
        );
      });
      if (detail.phase === 'move') {
        setDragZonesPreview({ zones, hoverIndex: hitIdx >= 0 ? hitIdx : null });
      } else {
        setDragZonesPreview(null);
        if (hitIdx >= 0) {
          setWindowRect(detail.appId, zones[hitIdx], hitIdx);
        }
      }
    };
    window.addEventListener('openroom-window-drag', onDrag);
    return () => window.removeEventListener('openroom-window-drag', onDrag);
  }, [isMobile, tilingMode, getTilingBounds]);

  // Listen for OS events (e.g. wallpaper changes from agent or repeatable actions)
  useEffect(() => {
    return onOSEvent((event) => {
      if (event.type === 'SET_WALLPAPER' && typeof event.wallpaper_url === 'string') {
        const loop = event.loop !== false && event.loop !== 'false';
        const title = typeof event.title === 'string' ? event.title : undefined;
        applySceneWallpaper(event.wallpaper_url, loop, title);
      }
    });
  }, [applySceneWallpaper]);

  // Follow character emotion changes when animated portrait background is enabled
  useEffect(() => {
    const handler = (e: Event) => {
      const emotion = (e as CustomEvent<{ emotion?: string }>).detail?.emotion;
      setActiveEmotion(emotion || 'default');
    };
    window.addEventListener('openroom-character-emotion', handler);
    return () => window.removeEventListener('openroom-character-emotion', handler);
  }, []);

  // Settings' "Manage chats" asks the shell to surface the chat list.
  useEffect(() => {
    const handler = () => {
      setShowRecents(false);
      setChatOpen(true);
      setMobileChatCollapsed(false);
      setChatZIndex(claimZIndex());
    };
    window.addEventListener('openroom-open-chat-list', handler);
    return () => window.removeEventListener('openroom-open-chat-list', handler);
  }, []);

  // HTML apps are shared through the host, not just this browser's localStorage.
  useEffect(() => {
    void loadSandboxApps();
    const refresh = () => {
      if (document.visibilityState === 'visible') void loadSandboxApps();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  // Restore the persisted wallpaper. SET_WALLPAPER writes /wallpaper/state.json,
  // so a reload should not fall back to the stock wallpaper — unless the active
  // character explicitly defines an orientation-specific desktop/mobile wallpaper.
  useEffect(() => {
    let cancelled = false;
    idb
      .getFile('/wallpaper/state.json')
      .then((raw) => {
        if (cancelled || !raw) return;
        const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
        const url = (data as { selected_wallpaper?: string } | null)?.selected_wallpaper;
        if (typeof url === 'string' && url) {
          const curChar = getActiveCharacter(loadCharacterCollectionSync() ?? DEFAULT_COLLECTION);
          const hasOrientationOverride = isMobile
            ? Boolean(curChar.mobile_wallpaper?.trim())
            : Boolean(curChar.desktop_wallpaper?.trim());
          if (hasOrientationOverride && url === curChar.wallpaper) return;
          // Upgrade legacy unoptimized Sakura Phosphor session wallpaper to the bundled GPU-friendly version
          setWallpaper(/sakura-phosphor-crt-blossom/i.test(url) ? '/sakura-phosphor.html' : url);
        }
      })
      .catch(() => {
        // no persisted wallpaper
      });
    return () => {
      cancelled = true;
    };
  }, [isMobile]);

  // Sync default mute state when switching characters or toggling audio permission
  useEffect(() => {
    setWallpaperMuted(!activeCharacter.allow_wallpaper_audio);
    setRecentScenes(loadRecentScenes(activeCharacter.id));
  }, [activeCharacter.id, activeCharacter.allow_wallpaper_audio]);

  const resolveEmotionMedia = useCallback(
    (char: CharacterConfig, emotionKey = 'default'): string => {
      const videos = char.character_meta_info?.emotion_videos;
      const images = char.character_meta_info?.emotion_images;
      const vList =
        videos?.[emotionKey] ||
        videos?.idle ||
        videos?.default ||
        (videos ? Object.values(videos)[0] : undefined);
      if (Array.isArray(vList) && vList.length > 0 && vList[0]) {
        return vList[0];
      }
      const imgHit =
        images?.[emotionKey] ||
        images?.idle ||
        images?.default ||
        (images ? Object.values(images)[0] : undefined);
      return imgHit || '';
    },
    [],
  );

  const resolveCharacterDefaultWallpaper = useCallback(
    (char: CharacterConfig, emotionKey = 'default'): string => {
      const stageMode =
        char.stage_mode ??
        (char.live2d_model_id ? 'live2d' : char.animated_bg_enabled ? 'fullscreen_video' : 'none');
      if (stageMode === 'fullscreen_video') {
        const media = resolveEmotionMedia(char, emotionKey);
        if (media) return media;
      }
      if (isMobile && char.mobile_wallpaper?.trim()) return char.mobile_wallpaper.trim();
      if (!isMobile && char.desktop_wallpaper?.trim()) return char.desktop_wallpaper.trim();
      return char.wallpaper || DEFAULT_WALLPAPER;
    },
    [isMobile, resolveEmotionMedia],
  );

  // Apply the active character's theme + orientation-aware wallpaper, and follow character changes.
  useEffect(() => {
    const apply = (col?: CharacterCollection | null) => {
      const collection = col ?? loadCharacterCollectionSync() ?? DEFAULT_COLLECTION;
      const char = getActiveCharacter(collection);
      setActiveCharacter(char);
      setActiveTheme(
        char.themePalette
          ? themeFromPalette(char.theme || `custom-${char.id}`, 'From card', char.themePalette)
          : getTheme(char.theme),
      );
      const wp = resolveCharacterDefaultWallpaper(char, activeEmotion);
      const wallpaperChanged = lastCharWallpaperRef.current !== wp;
      lastCharWallpaperRef.current = wp;
      setCharacterWallpaper(wp);
      setWallpaperFit(char.wallpaperFit === 'contain' ? 'contain' : 'cover');
      const pos = parseWallpaperPosition(char.wallpaperPosition);
      setWallpaperX(char.wallpaper_x ?? pos.x);
      setWallpaperY(char.wallpaper_y ?? pos.y);
      setWallpaperZoom(char.wallpaper_zoom ?? 1);
      if (activeCharIdRef.current !== char.id || wallpaperChanged) {
        activeCharIdRef.current = char.id;
        setWallpaper(wp);
      }
    };
    apply();
    loadCharacterCollection()
      .then(apply)
      .catch(() => {});
    const handler = (e: Event) => apply((e as CustomEvent<CharacterCollection>).detail);
    window.addEventListener('openroom-character-changed', handler);
    return () => window.removeEventListener('openroom-character-changed', handler);
  }, [resolveCharacterDefaultWallpaper, activeEmotion]);

  const handleResetScene = useCallback(() => {
    setWallpaper(characterWallpaper);
    setWallpaperLoop(true);
    setShowSceneMenu(false);
    idb
      .putTextFilesByJSON({
        files: [
          {
            path: '/wallpaper',
            name: 'state.json',
            content: JSON.stringify({ selected_wallpaper: characterWallpaper }),
          },
        ],
      })
      .catch(() => {});
  }, [characterWallpaper]);

  const effectiveMuted = wallpaperMuted || !allowWallpaperAudio;

  return (
    <div
      className={styles.shell}
      data-testid="shell"
      style={
        {
          ...themeVars,
          '--stable-vh': `${stableViewportH}px`,
        } as React.CSSProperties
      }
    >
      {/* Dedicated stable-height wallpaper layer (never squishes when mobile keyboard opens) */}
      <div
        className={styles.wallpaperLayer}
        style={{
          backgroundImage:
            isVideoWallpaper || isHtmlWallpaper
              ? undefined
              : `url("${bgWallpaper.replace(/"/g, '\\"')}")`,
          backgroundSize: wallpaperZoom > 1 ? `${wallpaperZoom * 100}% auto` : wallpaperFit,
          backgroundPosition: `${wallpaperX}% ${wallpaperY}%`,
        }}
        aria-hidden="true"
      >
        {isVideoWallpaper && (
          <video
            ref={wallpaperVideoRef}
            className={styles.videoWallpaper}
            src={wallpaper}
            autoPlay
            loop={wallpaperLoop}
            onEnded={!wallpaperLoop ? handleResetScene : undefined}
            playsInline
            muted={effectiveMuted}
            style={{
              objectFit: wallpaperFit,
              objectPosition: `${wallpaperX}% ${wallpaperY}%`,
              transform: wallpaperZoom > 1 ? `scale(${wallpaperZoom})` : undefined,
            }}
            data-testid="video-wallpaper"
          />
        )}
        {isHtmlWallpaper && (
          <iframe
            key={wallpaper}
            className={styles.htmlWallpaper}
            src={wallpaper}
            sandbox="allow-scripts"
            title="HTML Wallpaper"
            style={{
              transform: wallpaperZoom > 1 ? `scale(${wallpaperZoom})` : undefined,
            }}
            data-testid="html-wallpaper"
          />
        )}
      </div>

      {/* Unified Interactive Character Stage (Live2D OR Chroma-Keyed Reaction Video, above wallpaper) */}
      {(activeCharacter.stage_mode === 'live2d' ||
        (!activeCharacter.stage_mode && !!activeCharacter.live2d_model_id)) &&
        activeCharacter.live2d_model_id && (
          <Live2DStage
            key={activeCharacter.live2d_model_id}
            modelId={activeCharacter.live2d_model_id}
            scale={activeCharacter.live2d_scale ?? 1}
            offsetX={activeCharacter.live2d_offset_x ?? 0}
            offsetY={activeCharacter.live2d_offset_y ?? 0}
            emotion={activeEmotion}
            isMobile={isMobile}
            immersion={false}
            chatOpen={chatOpen && (!isMobile || !mobileChatCollapsed)}
            openWindowCount={windows.filter((w) => !w.minimized).length}
            onSelectModel={(nextModelId) =>
              updateActiveCharacterAppearance({ live2d_model_id: nextModelId })
            }
          />
        )}
      {activeCharacter.stage_mode === 'keyed_video' && (
        <KeyedVideoStage
          characterId={activeCharacter.id}
          src={resolveEmotionMedia(activeCharacter, activeEmotion)}
          scale={activeCharacter.live2d_scale ?? 1}
          offsetX={activeCharacter.live2d_offset_x ?? 0}
          offsetY={activeCharacter.live2d_offset_y ?? 0}
          chromaKey={activeCharacter.chroma_key}
          isMobile={isMobile}
          onUpdateChromaKey={(next) => updateActiveCharacterAppearance({ chroma_key: next })}
        />
      )}

      {/* Desktop with app icons */}
      <div
        className={`${styles.desktop} ${!showDesktopIcons ? styles.immersion : ''}`}
        data-testid="desktop"
        onPointerDown={handleDesktopPointerDown}
        onPointerMove={handleDesktopPointerMove}
        onPointerUp={handleDesktopPointerUp}
        onPointerCancel={handleDesktopPointerUp}
      >
        {isMobile && showDesktopIcons && (
          <div className={styles.mobileBottomAppsPane} data-testid="mobile-apps-pane">
            <div className={styles.iconGrid}>
              {desktopApps.map((app) => (
                <button
                  key={app.appId}
                  className={styles.appIcon}
                  data-testid={`app-icon-${app.appId}`}
                  onClick={() => {
                    if (app.appId === CANVAS_APP_ID) {
                      window.dispatchEvent(new Event('openroom-open-canvas'));
                    } else {
                      openWindow(app.appId);
                    }
                    if (app.appId !== CHARACTERS_APP_ID) {
                      reportUserOsAction('OPEN_APP', { app_id: String(app.appId) });
                    }
                  }}
                  title={`Open ${app.displayName}`}
                >
                  <div
                    className={styles.iconCircle}
                    style={{
                      background: `linear-gradient(180deg, ${app.color}2a 0%, rgba(10, 12, 18, 0.78) 100%), rgba(10, 12, 18, 0.72)`,
                      borderColor: `${app.color}55`,
                    }}
                  >
                    <app.IconComp size={24} color={app.color} />
                  </div>
                  <span className={styles.iconLabel}>{app.displayName}</span>
                </button>
              ))}
              <button
                className={styles.appIcon}
                data-testid="import-html-app"
                onClick={() => htmlImportRef.current?.click()}
                title="Import an HTML app"
              >
                <div
                  className={styles.iconCircle}
                  style={{
                    background:
                      'linear-gradient(180deg, #f59e0b2a 0%, rgba(10, 12, 18, 0.78) 100%), rgba(10, 12, 18, 0.72)',
                    borderColor: '#f59e0b55',
                  }}
                >
                  <Upload size={24} color="#f59e0b" />
                </div>
                <span className={styles.iconLabel}>Import HTML</span>
              </button>
              <input
                ref={htmlImportRef}
                type="file"
                accept=".html,text/html"
                hidden
                data-testid="import-html-input"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleHtmlImport(file);
                  e.target.value = '';
                }}
              />
            </div>
          </div>
        )}

        {!isMobile && showDesktopIcons && (
          <div className={styles.iconGrid}>
            {desktopApps.map((app) => (
              <button
                key={app.appId}
                className={styles.appIcon}
                data-testid={`app-icon-${app.appId}`}
                onClick={() => {
                  if (app.appId === CANVAS_APP_ID) {
                    window.dispatchEvent(new Event('openroom-open-canvas'));
                  } else {
                    openWindow(app.appId);
                  }
                  if (app.appId !== CHARACTERS_APP_ID) {
                    reportUserOsAction('OPEN_APP', { app_id: String(app.appId) });
                  }
                }}
                title={`Open ${app.displayName}`}
              >
                <div
                  className={styles.iconCircle}
                  style={{
                    background: `linear-gradient(180deg, ${app.color}2a 0%, rgba(10, 12, 18, 0.78) 100%), rgba(10, 12, 18, 0.72)`,
                    borderColor: `${app.color}55`,
                  }}
                >
                  <app.IconComp size={24} color={app.color} />
                </div>
                <span className={styles.iconLabel}>{app.displayName}</span>
              </button>
            ))}
            <button
              className={styles.appIcon}
              data-testid="import-html-app"
              onClick={() => htmlImportRef.current?.click()}
              title="Import an HTML app"
            >
              <div
                className={styles.iconCircle}
                style={{
                  background:
                    'linear-gradient(180deg, #f59e0b2a 0%, rgba(10, 12, 18, 0.78) 100%), rgba(10, 12, 18, 0.72)',
                  borderColor: '#f59e0b55',
                }}
              >
                <Upload size={24} color="#f59e0b" />
              </div>
              <span className={styles.iconLabel}>Import HTML</span>
            </button>
            <input
              ref={htmlImportRef}
              type="file"
              accept=".html,text/html"
              hidden
              data-testid="import-html-input"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleHtmlImport(file);
                e.target.value = '';
              }}
            />
          </div>
        )}
        {htmlImportError && (
          <div className={styles.importError} data-testid="import-html-error">
            {htmlImportError}
          </div>
        )}
      </div>

      {/* Glass Media Controls Pane (Music button -> Play/Pause, Skip -15/+15, Mute, Volume) */}
      {showMediaPane && (
        <div
          className={styles.sceneMenuOverlay}
          onClick={() => setShowMediaPane(false)}
          data-testid="media-pane"
        >
          <div className={styles.sceneMenuCard} onClick={(e) => e.stopPropagation()}>
            <div className={styles.sceneMenuHeader}>
              <span>Media &amp; Audio</span>
              <button
                type="button"
                className={styles.recentsClose}
                onClick={() => setShowMediaPane(false)}
                aria-label="Close media controls"
              >
                <X size={15} />
              </button>
            </div>
            <div className={styles.sceneMediaRow}>
              <button
                type="button"
                className={styles.sceneMediaBtn}
                onClick={() => seekWallpaperBy(-15)}
                disabled={!isVideoWallpaper}
                title="Skip back 15s"
                data-testid="media-skip-back"
              >
                <SkipBack size={16} />
              </button>
              <button
                type="button"
                className={styles.sceneMediaBtn}
                onClick={toggleWallpaperPlayPause}
                disabled={!isVideoWallpaper}
                title={wallpaperPaused ? 'Play' : 'Pause'}
                data-testid="media-play-pause"
              >
                {wallpaperPaused ? <Play size={16} /> : <Pause size={16} />}
              </button>
              <button
                type="button"
                className={styles.sceneMediaBtn}
                onClick={() => seekWallpaperBy(15)}
                disabled={!isVideoWallpaper}
                title="Skip forward 15s"
                data-testid="media-skip-forward"
              >
                <SkipForward size={16} />
              </button>
              <button
                type="button"
                className={styles.sceneMediaBtn}
                onClick={() => {
                  const nextMuted = !effectiveMuted;
                  setWallpaperMuted(nextMuted);
                  if (!nextMuted && !activeCharacter.allow_wallpaper_audio) {
                    updateActiveCharacterAppearance({ allow_wallpaper_audio: true });
                  }
                }}
                title={effectiveMuted ? 'Unmute' : 'Mute'}
                data-testid="media-mute-btn"
              >
                {effectiveMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
            </div>
            <label className={styles.immersionSliderRow}>
              <span>Volume: {Math.round(wallpaperVolume * 100)}%</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(wallpaperVolume * 100)}
                onChange={(e) => {
                  const nextVol = Number(e.target.value) / 100;
                  setWallpaperVolume(nextVol);
                  if (nextVol > 0 && effectiveMuted) {
                    setWallpaperMuted(false);
                    if (!activeCharacter.allow_wallpaper_audio) {
                      updateActiveCharacterAppearance({ allow_wallpaper_audio: true });
                    }
                  }
                }}
                data-testid="media-volume-slider"
              />
            </label>
            {!isVideoWallpaper && (
              <div className={styles.mediaHint}>No background video playing right now.</div>
            )}
          </div>
        </div>
      )}

      {/* Scene / Wallpaper Menu (Reset · Mute · Recent Scenes & Video Library) */}
      {showSceneMenu && (
        <div
          className={styles.sceneMenuOverlay}
          onClick={() => setShowSceneMenu(false)}
          data-testid="scene-menu"
        >
          <div className={styles.sceneMenuCard} onClick={(e) => e.stopPropagation()}>
            <div className={styles.sceneMenuHeader}>
              <span>Scene &amp; Background</span>
              <button
                type="button"
                className={styles.recentsClose}
                onClick={() => setShowSceneMenu(false)}
              >
                <X size={15} />
              </button>
            </div>
            <div className={styles.sceneMenuActions}>
              <button
                type="button"
                className={styles.sceneMenuActionBtn}
                onClick={handleResetScene}
                data-testid="scene-reset-default"
              >
                <RotateCcw size={14} /> Reset to default wallpaper
              </button>
              {isVideoWallpaper && (
                <>
                  <div className={styles.sceneMediaRow}>
                    <button
                      type="button"
                      className={styles.sceneMediaBtn}
                      onClick={() => seekWallpaperBy(-15)}
                      title="Skip back 15s"
                    >
                      <SkipBack size={14} />
                    </button>
                    <button
                      type="button"
                      className={styles.sceneMediaBtn}
                      onClick={toggleWallpaperPlayPause}
                      title={wallpaperPaused ? 'Play' : 'Pause'}
                    >
                      {wallpaperPaused ? <Play size={14} /> : <Pause size={14} />}
                    </button>
                    <button
                      type="button"
                      className={styles.sceneMediaBtn}
                      onClick={() => seekWallpaperBy(15)}
                      title="Skip forward 15s"
                    >
                      <SkipForward size={14} />
                    </button>
                    <button
                      type="button"
                      className={styles.sceneMediaBtn}
                      onClick={() => {
                        const nextMuted = !effectiveMuted;
                        setWallpaperMuted(nextMuted);
                        if (!nextMuted && !activeCharacter.allow_wallpaper_audio) {
                          updateActiveCharacterAppearance({ allow_wallpaper_audio: true });
                        }
                      }}
                      title={effectiveMuted ? 'Unmute' : 'Mute'}
                      data-testid="scene-mute-toggle"
                    >
                      {effectiveMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                    </button>
                  </div>
                  <label className={styles.immersionSliderRow}>
                    <span>Volume: {Math.round(wallpaperVolume * 100)}%</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(wallpaperVolume * 100)}
                      onChange={(e) => {
                        const nextVol = Number(e.target.value) / 100;
                        setWallpaperVolume(nextVol);
                        if (nextVol > 0 && effectiveMuted) {
                          setWallpaperMuted(false);
                          if (!activeCharacter.allow_wallpaper_audio) {
                            updateActiveCharacterAppearance({ allow_wallpaper_audio: true });
                          }
                        }
                      }}
                      data-testid="scene-volume-slider"
                    />
                  </label>
                </>
              )}
              {!isVideoWallpaper && (
                <button
                  type="button"
                  className={styles.sceneMenuActionBtn}
                  onClick={() => {
                    const nextMuted = !effectiveMuted;
                    setWallpaperMuted(nextMuted);
                    if (!nextMuted && !activeCharacter.allow_wallpaper_audio) {
                      updateActiveCharacterAppearance({ allow_wallpaper_audio: true });
                    }
                  }}
                  data-testid="scene-mute-toggle"
                >
                  {effectiveMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                  {effectiveMuted ? 'Unmute video audio' : 'Mute video audio'}
                </button>
              )}
              <button
                type="button"
                className={styles.sceneMenuActionBtn}
                onClick={() => htmlWallpaperInputRef.current?.click()}
                data-testid="scene-load-html"
              >
                <Upload size={14} />
                Load HTML wallpaper
              </button>
              {isHtmlWallpaper && (
                <button
                  type="button"
                  className={styles.sceneMenuActionBtn}
                  onClick={() => {
                    void (async () => {
                      try {
                        const res = await fetch(wallpaper);
                        const html = await res.text();
                        const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        const rawName =
                          decodeURIComponent(wallpaper).split('/').pop() || 'wallpaper.html';
                        a.href = url;
                        a.download = rawName.endsWith('.html') ? rawName : `${rawName}.html`;
                        document.body.appendChild(a);
                        a.click();
                        a.remove();
                        setTimeout(() => URL.revokeObjectURL(url), 1000);
                      } catch {
                        // ignore download error
                      }
                    })();
                  }}
                  data-testid="scene-download-html"
                >
                  <Download size={14} />
                  Download HTML wallpaper
                </button>
              )}
              <input
                ref={htmlWallpaperInputRef}
                type="file"
                accept=".html,.htm,text/html"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleHtmlWallpaperUpload(file);
                  e.target.value = '';
                }}
              />
            </div>
            {recentScenes.length > 0 && (
              <>
                <div className={styles.sceneMenuSectionLabel}>Recent wallpapers &amp; videos</div>
                <div className={styles.sceneMenuList}>
                  {recentScenes.map((scene) => (
                    <div key={scene.url} className={styles.sceneMenuRow}>
                      <button
                        type="button"
                        className={`${styles.sceneMenuItem} ${
                          wallpaper === scene.url ? styles.sceneMenuItemActive : ''
                        }`}
                        onClick={() =>
                          applySceneWallpaper(scene.url, scene.loop !== false, scene.label)
                        }
                      >
                        <span>{scene.label}</span>
                        <span className={styles.sceneMenuBadge}>
                          {isHtmlUrl(scene.url) ? 'HTML' : scene.isVideo ? 'Video' : 'Image'}
                        </span>
                      </button>
                      <button
                        type="button"
                        className={styles.sceneMenuDeleteBtn}
                        onClick={() => removeRecentScene(scene.url)}
                        title="Remove from recent list"
                        data-testid="scene-remove-recent"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}
            {libraryVideos.length > 0 && (
              <>
                <div className={styles.sceneMenuSectionLabel}>Saved Video Library</div>
                <div className={styles.sceneMenuList}>
                  {libraryVideos.map((vid) => (
                    <div key={vid.id} className={styles.sceneMenuRow}>
                      <button
                        type="button"
                        className={`${styles.sceneMenuItem} ${
                          wallpaper === vid.url ? styles.sceneMenuItemActive : ''
                        }`}
                        onClick={() => applySceneWallpaper(vid.url, true, vid.title)}
                      >
                        <span>{vid.title}</span>
                        <span className={styles.sceneMenuBadge}>Library</span>
                      </button>
                      {vid.fileName && (
                        <button
                          type="button"
                          className={styles.sceneMenuDeleteBtn}
                          onClick={() => void removeLibraryVideo(vid.fileName!)}
                          title="Delete from library"
                          data-testid="scene-remove-library"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Drag-to-tile zone previews */}
      {!isMobile && dragZonesPreview && (
        <div
          className={styles.tileZonesOverlay}
          aria-hidden="true"
          data-testid="tile-zones-overlay"
        >
          {dragZonesPreview.zones.map((z, idx) => (
            <div
              key={idx}
              className={`${styles.tileZoneBox} ${
                dragZonesPreview.hoverIndex === idx ? styles.tileZoneHover : ''
              }`}
              style={{ left: z.x, top: z.y, width: z.width, height: z.height }}
            />
          ))}
        </div>
      )}

      {/* App windows */}
      {windows.map((win) => (
        <AppWindow key={win.appId} win={win} />
      ))}

      {/* Desktop chat windows — one chat per window, opened from the Chats app */}
      {!isMobile &&
        chatWindows.map((w) => (
          <ChatWindow
            key={w.id}
            chatId={w.chatId}
            title={w.title}
            x={w.x}
            y={w.y}
            width={w.width}
            height={w.height}
            zIndex={w.zIndex}
            onClose={() => setChatWindows((prev) => prev.filter((item) => item.id !== w.id))}
            onFocus={() =>
              setChatWindows((prev) =>
                prev.map((item) => (item.id === w.id ? { ...item, zIndex: claimZIndex() } : item)),
              )
            }
            onGeometryChange={(geometry) =>
              setChatWindows((prev) =>
                prev.map((item) => (item.id === w.id ? { ...item, ...geometry } : item)),
              )
            }
          />
        ))}

      {/* Chat Panel — always mounted to preserve chat history */}
      <ChatPanel
        onClose={() => setChatOpen(false)}
        visible={isMobile ? !(mobileKeyboardOpen && !mobileChatKeyboard) : chatOpen}
        zIndex={isMobile ? 199000 : chatZIndex}
        onFocus={() => setChatZIndex(claimZIndex())}
        immersion={false}
        onResetScene={handleResetScene}
        onOpenSettings={() => {
          setShowRecents(false);
          openWindow(SETTINGS_APP_ID);
        }}
        chatMode={chatMode}
        onCycleChatMode={cycleChatMode}
        mobileCollapsed={mobileChatCollapsed}
        onMobileCollapsedChange={handleMobileCollapsedChange}
      />

      {!isMobile && (
        <div ref={bottomBarRef} className={styles.bottomBar}>
          {pinnedAppIds.length > 0 && (
            <>
              {pinnedAppIds.map((pid) => {
                const app = desktopApps.find((a) => a.appId === pid);
                if (!app) return null;
                const isOpen = windows.some((w) => w.appId === pid && !w.minimized);
                return (
                  <button
                    key={`pinned-${pid}`}
                    type="button"
                    draggable
                    onDragStart={(e) => {
                      setDraggingPinId(pid);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', String(pid));
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (draggingPinId !== null && draggingPinId !== pid) {
                        reorderPinnedApp(draggingPinId, pid);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDraggingPinId(null);
                    }}
                    onDragEnd={() => setDraggingPinId(null)}
                    className={`${styles.dockPinnedBtn} ${
                      draggingPinId === pid ? styles.dockPinnedDragging : ''
                    }`}
                    style={{
                      background: `linear-gradient(180deg, ${app.color}28 0%, rgba(12, 14, 20, 0.72) 100%)`,
                      borderColor: `${app.color}55`,
                    }}
                    onClick={() => {
                      if (app.appId === CANVAS_APP_ID) {
                        window.dispatchEvent(new Event('openroom-open-canvas'));
                      } else {
                        openWindow(app.appId);
                      }
                      if (app.appId !== CHARACTERS_APP_ID) {
                        reportUserOsAction('OPEN_APP', { app_id: String(app.appId) });
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      togglePinApp(pid);
                    }}
                    title={`${app.displayName} (drag to reorder, right-click to unpin)`}
                    data-testid={`dock-pinned-${pid}`}
                  >
                    <app.IconComp size={16} color={app.color} />
                    {isOpen && <span className={styles.dockPinnedDot} />}
                  </button>
                );
              })}
              <span className={styles.dockDivider} aria-hidden="true" />
            </>
          )}

          <button
            className={`${styles.barBtn} ${styles.stopBarBtn}`}
            onClick={() => window.dispatchEvent(new Event('openroom-hard-stop'))}
            title="Stop AI until your next message"
            data-testid="dock-stop"
          >
            <Square size={16} />
          </button>

          <button
            className={styles.barBtn}
            onClick={openSceneMenu}
            title="Wallpapers, videos & media"
            data-testid="reset-scene"
          >
            <Image size={16} />
          </button>

          <button
            className={`${styles.barBtn} ${reportEnabled ? styles.reportOn : styles.reportOff}`}
            onClick={cycleChatMode}
            title={`Chat mode: ${chatModeLabel(chatMode)} (click to cycle)`}
            data-testid="chat-mode-toggle"
          >
            <span style={{ fontSize: 10, fontWeight: 700 }}>{chatModeShortLabel(chatMode)}</span>
          </button>

          <button
            ref={recentsButtonRef}
            className={`${styles.barBtn} ${styles.recentsBarBtn}`}
            onClick={toggleRecents}
            title="Open windows"
            data-testid="recents-toggle"
          >
            <LayoutGrid size={16} />
          </button>

          <div className={styles.tilingWrap}>
            <button
              className={`${styles.barBtn} ${tilingMode !== 'floating' ? styles.liveOn : ''}`}
              onClick={() => setShowTilingMenu((v) => !v)}
              title={`Window layout: ${TILING_OPTIONS.find((o) => o.id === tilingMode)?.label ?? 'Floating'}`}
              data-testid="tiling-toggle"
            >
              <Columns2 size={16} />
            </button>
            {showTilingMenu && (
              <div
                className={styles.tilingMenu}
                onMouseLeave={() => setShowTilingMenu(false)}
                data-testid="tiling-menu"
              >
                {TILING_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`${styles.tilingOption} ${
                      tilingMode === opt.id ? styles.tilingOptionActive : ''
                    }`}
                    onClick={() => {
                      setTilingMode(opt.id);
                      setShowTilingMenu(false);
                    }}
                    data-testid={`tiling-opt-${opt.id}`}
                  >
                    {opt.label}
                  </button>
                ))}
                {tilingMode !== 'floating' && windows.some((w) => !w.minimized) && (
                  <>
                    <div className={styles.tilingMenuDivider} />
                    <button
                      type="button"
                      className={styles.tilingOption}
                      onClick={() => {
                        tileOpenWindows(tilingMode, getTilingBounds());
                        setShowTilingMenu(false);
                      }}
                      data-testid="tiling-snap-all"
                    >
                      Tile open windows
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          <button
            className={`${styles.barBtn} ${styles.settingsBarBtn}`}
            onClick={() => openWindow(SETTINGS_APP_ID)}
            title="Settings"
            data-testid="settings-bottom"
          >
            <Settings size={16} />
          </button>

          <button
            className={`${styles.barBtn} ${showRecents ? styles.liveOn : styles.liveOff}`}
            onClick={() => setShowRecents((v) => !v)}
            title="Apps & open windows"
            data-testid="desktop-apps-launcher"
          >
            <LayoutGrid size={16} />
          </button>

          <button
            className={`${styles.barBtn} ${styles.chatBtn} ${
              !chatOpen && (desktopUnread || chatActivity.generating) ? styles.chatBtnNotify : ''
            }`}
            onClick={() => setChatOpen(!chatOpen)}
            title="Toggle Chat"
            data-testid="chat-toggle"
          >
            <MessageCircle size={18} />
            {!chatOpen && desktopUnread && <span className={styles.chatUnreadBadge} />}
          </button>

          <span className={styles.dockDivider} aria-hidden="true" />

          <button
            type="button"
            className={`${styles.dockStatusPill} ${
              !chatOpen && (desktopNotify || chatActivity.generating) ? styles.dockStatusActive : ''
            }`}
            onClick={() => {
              if (!chatOpen && (desktopNotify || desktopUnread || chatActivity.generating)) {
                setChatOpen(true);
              }
            }}
            title={
              !chatOpen && desktopNotify
                ? `${desktopNotify.characterName}: ${desktopNotify.text}`
                : clockLabel
            }
            data-testid="dock-status-pill"
          >
            {!chatOpen && desktopNotify ? (
              <span className={styles.dockNotifyText}>
                <strong>{desktopNotify.characterName}:</strong> {desktopNotify.text}
              </span>
            ) : !chatOpen && chatActivity.generating ? (
              <span className={styles.dockTypingText}>
                <span className={styles.dockPulseDot} />
                {chatActivity.characterName || activeCharacter.character_name} is replying…
              </span>
            ) : (
              <span className={styles.dockClockText}>{clockLabel}</span>
            )}
          </button>
        </div>
      )}

      {showRecents && (
        <div
          className={styles.recentsOverlay}
          onClick={() => setShowRecents(false)}
          data-testid="recents-overlay"
        >
          <div
            className={`${styles.recentsPanel} ${isMobile ? styles.recentsPanelGlass : ''}`}
            style={
              !isMobile && recentsPosition
                ? { left: recentsPosition.left, bottom: recentsPosition.bottom }
                : undefined
            }
            onClick={(e) => e.stopPropagation()}
            data-testid="recents-panel"
          >
            {/* Condensed scrollable App Menu: always on desktop (for launching & pinning), and on mobile when icons are hidden */}
            {(!showDesktopIcons || !isMobile) && (
              <div className={styles.recentsSection}>
                <div className={styles.recentsHeader}>
                  <span>Apps</span>
                  <button className={styles.recentsClose} onClick={() => setShowRecents(false)}>
                    <X size={16} />
                  </button>
                </div>
                <div className={styles.recentsAppsScroll} data-testid="recents-apps-grid">
                  {desktopApps.some((a) => a.appName === 'html') && (
                    <div className={styles.recentsHtmlBlock} data-testid="recents-html-apps">
                      <div className={styles.recentsSubLabel}>HTML Apps</div>
                      <div className={styles.recentsAppGrid}>
                        {desktopApps
                          .filter((a) => a.appName === 'html')
                          .map((app) => {
                            const isPinned = pinnedAppIds.includes(app.appId);
                            return (
                              <div key={app.appId} className={styles.recentsAppItem}>
                                <button
                                  type="button"
                                  className={styles.recentsAppIcon}
                                  data-testid={`recents-app-${app.appId}`}
                                  onClick={() => {
                                    setShowRecents(false);
                                    if (isMobile) setMobileChatCollapsed(true);
                                    openWindow(app.appId);
                                    reportUserOsAction('OPEN_APP', { app_id: String(app.appId) });
                                  }}
                                >
                                  <div
                                    className={styles.recentsAppCircle}
                                    style={{
                                      background: `linear-gradient(180deg, ${app.color}2a 0%, rgba(10, 12, 18, 0.78) 100%), rgba(10, 12, 18, 0.72)`,
                                      borderColor: `${app.color}55`,
                                    }}
                                  >
                                    <app.IconComp size={20} color={app.color} />
                                  </div>
                                  <span>{app.displayName}</span>
                                </button>
                                {!isMobile && (
                                  <button
                                    type="button"
                                    className={`${styles.recentsPinBtn} ${
                                      isPinned ? styles.recentsPinBtnActive : ''
                                    }`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      togglePinApp(app.appId);
                                    }}
                                    title={
                                      isPinned
                                        ? `Unpin ${app.displayName} from dock`
                                        : `Pin ${app.displayName} to dock`
                                    }
                                    data-testid={`pin-app-${app.appId}`}
                                  >
                                    <Pin size={10} />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                      </div>
                      <div className={styles.recentsHtmlDivider} />
                    </div>
                  )}
                  <div className={styles.recentsAppGrid}>
                    {desktopApps
                      .filter((a) => a.appName !== 'html')
                      .map((app) => {
                        const isPinned = pinnedAppIds.includes(app.appId);
                        return (
                          <div key={app.appId} className={styles.recentsAppItem}>
                            <button
                              type="button"
                              className={styles.recentsAppIcon}
                              data-testid={`recents-app-${app.appId}`}
                              onClick={() => {
                                setShowRecents(false);
                                if (isMobile) setMobileChatCollapsed(true);
                                if (app.appId === CANVAS_APP_ID) {
                                  window.dispatchEvent(new Event('openroom-open-canvas'));
                                } else {
                                  openWindow(app.appId);
                                }
                                if (app.appId !== CHARACTERS_APP_ID) {
                                  reportUserOsAction('OPEN_APP', { app_id: String(app.appId) });
                                }
                              }}
                            >
                              <div
                                className={styles.recentsAppCircle}
                                style={{
                                  background: `linear-gradient(180deg, ${app.color}2a 0%, rgba(10, 12, 18, 0.78) 100%), rgba(10, 12, 18, 0.72)`,
                                  borderColor: `${app.color}55`,
                                }}
                              >
                                <app.IconComp size={20} color={app.color} />
                              </div>
                              <span>{app.displayName}</span>
                            </button>
                            {!isMobile && (
                              <button
                                type="button"
                                className={`${styles.recentsPinBtn} ${
                                  isPinned ? styles.recentsPinBtnActive : ''
                                }`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  togglePinApp(app.appId);
                                }}
                                title={
                                  isPinned
                                    ? `Unpin ${app.displayName} from dock`
                                    : `Pin ${app.displayName} to dock`
                                }
                                data-testid={`pin-app-${app.appId}`}
                              >
                                <Pin size={10} />
                              </button>
                            )}
                          </div>
                        );
                      })}
                  </div>
                </div>
              </div>
            )}

            {/* Mobile Quick Controls (Wallpaper · Music · Reactivity) */}
            {isMobile && (
              <div className={styles.recentsQuickBar} data-testid="recents-quick-controls">
                <button
                  type="button"
                  className={styles.recentsQuickBtn}
                  onClick={() => {
                    setShowRecents(false);
                    openSceneMenu();
                  }}
                  title="Wallpapers & recent scenes"
                  data-testid="reset-scene"
                >
                  <Image size={16} />
                  <span>Wallpaper</span>
                </button>
                <button
                  type="button"
                  className={styles.recentsQuickBtn}
                  onClick={() => {
                    setShowRecents(false);
                    setShowMediaPane(true);
                  }}
                  title="Media & volume controls"
                  data-testid="mobile-music-btn"
                >
                  <Music size={16} />
                  <span>Music</span>
                </button>
                <button
                  type="button"
                  className={`${styles.recentsQuickBtn} ${
                    reportEnabled ? styles.reportOn : styles.reportOff
                  }`}
                  onClick={cycleChatMode}
                  title={`Reactivity: ${chatModeLabel(chatMode)}`}
                  data-testid="chat-mode-toggle"
                >
                  <SlidersHorizontal size={15} />
                  <span>{chatModeShortLabel(chatMode)}</span>
                </button>
              </div>
            )}

            {/* Recent open apps as easy-to-tap horizontal bars */}
            <div className={styles.recentsHeader}>
              <span>Recent apps</span>
              {showDesktopIcons && (
                <button className={styles.recentsClose} onClick={() => setShowRecents(false)}>
                  <X size={16} />
                </button>
              )}
            </div>
            <div className={styles.recentsList}>
              {windows.length === 0 && <div className={styles.recentsEmpty}>No open apps</div>}
              {[...windows]
                .sort((a, b) => b.zIndex - a.zIndex)
                .map((win) => {
                  const Icon = appIconById.get(win.appId) || Circle;
                  return (
                    <button
                      key={win.appId}
                      className={styles.recentsItem}
                      onClick={() => {
                        if (isMobile) setMobileChatCollapsed(true);
                        openWindow(win.appId);
                        setShowRecents(false);
                      }}
                    >
                      <Icon size={16} className={styles.recentsIcon} />
                      <span className={styles.recentsTitle}>{win.title}</span>
                      <span className={styles.recentsState}>
                        {win.minimized ? 'Minimized' : 'Open'}
                      </span>
                    </button>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {isMobile && !mobileKeyboardOpen && (
        <nav className={styles.mobileNav} data-testid="mobile-nav">
          <button
            className={`${styles.mobileNavBtn} ${styles.mobileRecentsBtn}`}
            onClick={() => setShowRecents((v) => !v)}
            title="Recent apps"
            data-testid="mobile-recents"
          >
            <LayoutGrid size={16} />
          </button>
          <button
            className={`${styles.mobileNavBtn} ${styles.mobileCloseAppBtn}`}
            onClick={handleCloseTopApp}
            disabled={!windows.some((w) => !w.minimized)}
            title="Close open app"
            data-testid="mobile-close-app"
          >
            <XSquare size={16} />
          </button>
          <button
            className={`${styles.mobileNavBtn} ${styles.mobileHomeBtn}`}
            onClick={handleMobileHome}
            title="Home"
            data-testid="mobile-home"
          >
            <Home size={17} />
          </button>
          <button
            className={`${styles.mobileNavBtn} ${styles.mobileChatNavBtn}`}
            onClick={() => handleMobileCollapsedChange(!mobileChatCollapsed)}
            title={mobileChatCollapsed ? 'Open chat' : 'Collapse chat'}
            data-testid="mobile-chat"
          >
            <MessageCircle size={16} />
          </button>
          <button
            className={`${styles.mobileNavBtn} ${styles.mobileStopNavBtn}`}
            onClick={() => window.dispatchEvent(new Event('openroom-hard-stop'))}
            title="Stop AI until your next message"
            data-testid="mobile-stop"
          >
            <Square size={14} />
          </button>
        </nav>
      )}
    </div>
  );
};

export default Shell;
