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
  VideoOff,
  X,
  RotateCcw,
  Globe,
  Home,
  Settings,
  Users,
  Square,
  Folder,
  Gamepad2,
  Eye,
  EyeOff,
  Upload,
  type LucideIcon,
} from 'lucide-react';
import ChatPanel from '../ChatPanel';
import AppWindow from '../AppWindow';
import {
  getWindows,
  subscribe,
  openWindow,
  minimizeAllWindows,
  claimZIndex,
} from '@/lib/windowManager';
import { useIsMobile } from '@/lib/useIsMobile';
import { getDesktopApps } from '@/lib/appRegistry';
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
};

const SETTINGS_APP_ID = 18;
const CANVAS_APP_ID = 19;
const CHARACTERS_APP_ID = 21;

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
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    return /\.(mp4|webm|mov|ogg)$/.test(pathname);
  } catch {
    return false;
  }
}

const Shell: React.FC = () => {
  const [chatOpen, setChatOpen] = useState(() => {
    if (typeof window === 'undefined') return true;
    return !window.matchMedia('(max-width: 820px)').matches;
  });
  const [showRecents, setShowRecents] = useState(false);
  const [recentsPosition, setRecentsPosition] = useState<{ left: number; bottom: number } | null>(
    null,
  );
  const recentsButtonRef = useRef<HTMLButtonElement>(null);
  const [immersion, setImmersion] = useState(false);
  const [activeCharacter, setActiveCharacter] = useState<CharacterConfig>(() =>
    getActiveCharacter(loadCharacterCollectionSync() ?? DEFAULT_COLLECTION),
  );
  const isMobile = useIsMobile();
  const [reportEnabled, setReportEnabled] = useState(true);
  const [liveWallpaper, setLiveWallpaper] = useState(false);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [wallpaper, setWallpaper] = useState(DEFAULT_WALLPAPER);
  const [characterWallpaper, setCharacterWallpaper] = useState(DEFAULT_WALLPAPER);
  const [wallpaperFit, setWallpaperFit] = useState<'cover' | 'contain'>('cover');
  const [wallpaperX, setWallpaperX] = useState(50);
  const [wallpaperY, setWallpaperY] = useState(50);
  const [wallpaperZoom, setWallpaperZoom] = useState(1);
  const [activeTheme, setActiveTheme] = useState(() => getTheme());
  const activeCharIdRef = useRef<string | null>(null);
  const lastCharWallpaperRef = useRef<string | null>(null);
  const [chatZIndex, setChatZIndex] = useState(() => claimZIndex());
  const [pipPos, setPipPos] = useState<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null,
  );
  const pipRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const windows = useWindows();
  const handleMobileHome = useCallback(() => {
    minimizeAllWindows();
    setChatOpen(false);
    setShowRecents(false);
  }, []);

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

  const bringChatToFront = useCallback(() => {
    setShowRecents(false);
    setChatOpen(true);
    setChatZIndex(claimZIndex());
  }, []);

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
      ].filter((app) => !activeCharacter.disabled_apps?.includes(String(app.appId))),
    [sandboxApps, activeCharacter],
  );

  const htmlImportRef = useRef<HTMLInputElement>(null);
  const [htmlImportError, setHtmlImportError] = useState<string | null>(null);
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
  const bgWallpaper = isVideoUrl(wallpaper) ? DEFAULT_WALLPAPER : wallpaper;
  const showVideo = liveWallpaper && isVideoUrl(wallpaper);

  const PIP_W = 200;
  const PIP_H = 280;

  useEffect(() => {
    if (!pipPos && barRef.current) {
      const bar = barRef.current.getBoundingClientRect();
      const barCenterX = bar.left + bar.width / 2;
      setPipPos({
        x: barCenterX - PIP_W / 2,
        y: bar.top - PIP_H - 16,
      });
    }
  }, [pipPos]);

  const handlePipMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if ((e.target as HTMLElement).closest('button') || !pipPos) return;
      e.preventDefault();
      dragRef.current = { startX: e.clientX, startY: e.clientY, origX: pipPos.x, origY: pipPos.y };
      const onMove = (ev: MouseEvent) => {
        if (!dragRef.current) return;
        const dx = ev.clientX - dragRef.current.startX;
        const dy = ev.clientY - dragRef.current.startY;
        setPipPos({
          x: Math.max(0, Math.min(window.innerWidth - PIP_W, dragRef.current.origX + dx)),
          y: Math.max(0, Math.min(window.innerHeight - PIP_H, dragRef.current.origY + dy)),
        });
      };
      const onUp = () => {
        dragRef.current = null;
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [pipPos],
  );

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

  // Listen for OS events (e.g. wallpaper changes from agent)
  useEffect(() => {
    return onOSEvent((event) => {
      if (event.type === 'SET_WALLPAPER' && typeof event.wallpaper_url === 'string') {
        setWallpaper(event.wallpaper_url);
      }
    });
  }, []);

  // Settings' "Manage chats" asks the shell to surface the chat list.
  useEffect(() => {
    const handler = () => {
      setShowRecents(false);
      setChatOpen(true);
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
  // so a reload should not fall back to the stock wallpaper.
  useEffect(() => {
    let cancelled = false;
    idb
      .getFile('/wallpaper/state.json')
      .then((raw) => {
        if (cancelled || !raw) return;
        const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
        const url = (data as { selected_wallpaper?: string } | null)?.selected_wallpaper;
        if (typeof url === 'string' && url) setWallpaper(url);
      })
      .catch(() => {
        // no persisted wallpaper
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Apply the active character's theme + wallpaper, and follow character changes.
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
      const wp = char.wallpaper || DEFAULT_WALLPAPER;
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
  }, []);

  const handleResetScene = useCallback(() => {
    setWallpaper(characterWallpaper);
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

  return (
    <div
      className={styles.shell}
      data-testid="shell"
      style={{
        ...themeVars,
        backgroundImage: `url(${bgWallpaper})`,
        backgroundSize: wallpaperZoom > 1 ? `${wallpaperZoom * 100}% auto` : wallpaperFit,
        backgroundPosition: `${wallpaperX}% ${wallpaperY}%`,
      }}
    >
      {showVideo && pipPos && (
        <div
          ref={pipRef}
          className={styles.videoPip}
          style={{ left: pipPos.x, top: pipPos.y, bottom: 'auto' }}
          onMouseDown={handlePipMouseDown}
          data-testid="video-pip"
        >
          <video src={wallpaper} autoPlay loop muted playsInline />
          <button className={styles.pipClose} onClick={() => setLiveWallpaper(false)} title="Close">
            <X size={14} />
          </button>
        </div>
      )}
      {/* Desktop with app icons */}
      <div
        className={`${styles.desktop} ${immersion ? styles.immersion : ''}`}
        data-testid="desktop"
      >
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
                style={{ background: `${app.color}22`, borderColor: `${app.color}44` }}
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
              style={{ background: '#f59e0b22', borderColor: '#f59e0b44' }}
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
        {htmlImportError && (
          <div className={styles.importError} data-testid="import-html-error">
            {htmlImportError}
          </div>
        )}
      </div>

      {/* App windows */}
      {windows.map((win) => (
        <AppWindow key={win.appId} win={win} />
      ))}

      {/* Chat Panel — always mounted to preserve chat history */}
      <ChatPanel
        onClose={() => setChatOpen(false)}
        visible={chatOpen}
        zIndex={chatZIndex}
        onFocus={() => setChatZIndex(claimZIndex())}
      />

      {/* Characters shortcut */}
      <button
        className={`${styles.addBtn} ${chatOpen ? styles.chatOpen : ''}`}
        onClick={() => openWindow(CHARACTERS_APP_ID)}
        title="Characters"
        data-testid="characters-toggle"
      >
        <Users size={20} />
      </button>

      <div
        className={`${styles.bottomBar} ${chatOpen ? styles.chatOpen : ''} ${
          isMobile && windows.some((w) => !w.minimized) ? styles.mobileAppHidden : ''
        }`}
      >
        <button
          className={`${styles.barBtn} ${styles.stopBarBtn}`}
          onClick={() => window.dispatchEvent(new Event('openroom-hard-stop'))}
          title="Stop AI until your next message"
          data-testid="dock-stop"
        >
          <Square size={16} />
        </button>
        <button
          className={`${styles.barBtn} ${liveWallpaper ? styles.liveOn : styles.liveOff}`}
          onClick={() => setLiveWallpaper((prev) => !prev)}
          title={liveWallpaper ? 'Live wallpaper: ON' : 'Live wallpaper: OFF'}
          data-testid="wallpaper-toggle"
        >
          {liveWallpaper ? <Video size={16} /> : <VideoOff size={16} />}
        </button>

        <button
          className={styles.barBtn}
          onClick={handleResetScene}
          title="Reset scene to this character's wallpaper"
          data-testid="reset-scene"
        >
          <RotateCcw size={16} />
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

        <button
          className={`${styles.barBtn} ${styles.settingsBarBtn}`}
          onClick={() => openWindow(SETTINGS_APP_ID)}
          title="Settings"
          data-testid="settings-bottom"
        >
          <Settings size={16} />
        </button>

        <button
          className={`${styles.barBtn} ${immersion ? styles.liveOn : styles.liveOff}`}
          onClick={() => setImmersion((v) => !v)}
          title={immersion ? 'Immersion: ON' : 'Immersion: OFF'}
          data-testid="immersion-toggle"
        >
          {immersion ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>

        <button
          className={`${styles.barBtn} ${styles.chatBtn}`}
          onClick={() => setChatOpen(!chatOpen)}
          title="Toggle Chat"
          data-testid="chat-toggle"
        >
          <MessageCircle size={18} />
        </button>
      </div>

      {showRecents && (
        <div className={styles.recentsOverlay} onClick={() => setShowRecents(false)}>
          <div
            className={styles.recentsPanel}
            style={
              !isMobile && recentsPosition
                ? { left: recentsPosition.left, bottom: recentsPosition.bottom }
                : undefined
            }
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.recentsHeader}>
              <span>Open windows</span>
              <button className={styles.recentsClose} onClick={() => setShowRecents(false)}>
                <X size={16} />
              </button>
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
            {isMobile && (
              <div className={styles.recentsFooter}>
                <button className={styles.recentsHome} onClick={handleMobileHome}>
                  <Home size={14} /> Home
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {isMobile && (
        <nav className={styles.mobileNav} data-testid="mobile-nav">
          <button
            className={styles.mobileNavBtn}
            onClick={() => setShowRecents((v) => !v)}
            title="Recent apps"
            data-testid="mobile-recents"
          >
            <LayoutGrid size={22} />
          </button>
          <button
            className={`${styles.mobileNavBtn} ${styles.mobileHomeBtn}`}
            onClick={handleMobileHome}
            title="Home"
            data-testid="mobile-home"
          >
            <Home size={24} />
          </button>
          <button
            className={styles.mobileNavBtn}
            onClick={() => {
              if (chatOpen) {
                setChatOpen(false);
              } else {
                bringChatToFront();
              }
            }}
            title={chatOpen ? 'Close chat' : 'Open chat'}
            data-testid="mobile-chat"
          >
            <MessageCircle size={22} />
          </button>
          <button
            className={styles.mobileNavBtn}
            onClick={() => {
              setShowRecents(false);
              openWindow(SETTINGS_APP_ID);
            }}
            title="Settings"
            data-testid="mobile-settings"
          >
            <Settings size={22} />
          </button>
        </nav>
      )}
    </div>
  );
};

export default Shell;
