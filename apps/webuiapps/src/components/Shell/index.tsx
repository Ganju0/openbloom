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
  Square,
  Sparkles,
  Video,
  VideoOff,
  Plus,
  X,
  Upload,
  FileImage,
  FileArchive,
  RotateCcw,
  Globe,
  Home,
  ArrowLeft,
  Settings,
  Eye,
  EyeOff,
  type LucideIcon,
} from 'lucide-react';
import ChatPanel from '../ChatPanel';
import AppWindow from '../AppWindow';
import {
  getWindows,
  subscribe,
  openWindow,
  minimizeWindow,
  minimizeAllWindows,
  claimZIndex,
} from '@/lib/windowManager';
import { useIsMobile } from '@/lib/useIsMobile';
import { getDesktopApps } from '@/lib/appRegistry';
import { reportUserOsAction, onOSEvent } from '@/lib/vibeContainerMock';
import { setReportUserActions, extractCard } from '@/lib';
import {
  loadChatMode,
  saveChatMode,
  nextChatMode,
  onChatModeChange,
  chatModeLabel,
  chatModeShortLabel,
  type ChatMode,
} from '@/lib/chatMode';
import type { ExtractResult, Manifest } from '@/lib';
import { buildModPrompt } from './modPrompt';
import { chat, loadConfig } from '@/lib/llmClient';
import {
  generateModId,
  addMod,
  setActiveMod,
  saveModCollection,
  loadModCollectionSync,
  DEFAULT_MOD_COLLECTION,
} from '@/lib/modManager';
import type { ModConfig } from '@/lib/modManager';
import i18next from 'i18next';
import { seedMetaFiles } from '@/lib/seedMeta';
import * as idb from '@/lib/diskStorage';
import { logger } from '@/lib/logger';
import { DEFAULT_WALLPAPER } from '@/lib/appearance';
import { getTheme, themeFromPalette, themeToCssVars, type ThemePalette } from '@/lib/themes';
import {
  CHARACTER_EMOTION_LIST,
  DEFAULT_COLLECTION,
  generateCharacterId,
  getActiveCharacter,
  loadCharacterCollection,
  loadCharacterCollectionSync,
  saveCharacterCollection,
  type CharacterCollection,
  type CharacterConfig,
} from '@/lib/characterManager';
import { extractPaletteFromImage } from '@/lib/palette';
import { getSandboxApps, subscribeSandboxApps } from '@/lib/sandboxApps';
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
};

const DESKTOP_APPS = getDesktopApps().map((app) => ({
  ...app,
  IconComp: ICON_MAP[app.icon] || Circle,
}));

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      resolve(result.includes(',') ? result.slice(result.indexOf(',') + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Could not read file'));
    reader.readAsDataURL(file);
  });
}

/** Persist the uploaded card under a stable character asset path. */
async function saveCardImage(file: File): Promise<string> {
  const base64 = await fileToBase64(file);
  const mime = file.type || 'image/png';
  const ext = mime.includes('jpeg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png';
  const name = `card-${Date.now()}.${ext}`;
  const stablePath = `_characters/assets/apps/uploaded-cards/${name}`;
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const res = await fetch(`/api/session-data?path=${encodeURIComponent(stablePath)}`, {
    method: 'POST',
    headers: { 'Content-Type': mime },
    body: bytes,
  });
  if (!res.ok) throw new Error(`card save failed (${res.status})`);
  return `/api/session-data?path=${encodeURIComponent(stablePath)}`;
}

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
  const [chatOpen, setChatOpen] = useState(true);
  const [showRecents, setShowRecents] = useState(false);
  const [immersion, setImmersion] = useState(false);
  const isMobile = useIsMobile();
  const [reportEnabled, setReportEnabled] = useState(true);
  const [lang, setLang] = useState<'en' | 'zh'>('en');
  const [liveWallpaper, setLiveWallpaper] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [extractResult, setExtractResult] = useState<ExtractResult | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [modGenerating, setModGenerating] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setUploadedFile(file);
      setExtractResult(null);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, []);

  const handleRemoveFile = useCallback(() => {
    setUploadedFile(null);
    setExtractResult(null);
  }, []);

  const generateMod = useCallback(async (character: Manifest['character']): Promise<string> => {
    const llmConfig = await loadConfig();
    if (!llmConfig) {
      throw new Error(
        'No LLM configuration found. Please open Settings (gear icon) and configure your LLM API key first.',
      );
    }

    const prompt = buildModPrompt([], JSON.stringify({ character, apps: [] }));
    logger.info('Shell', 'Mod generation prompt built, length:', prompt.length);

    setModGenerating(true);
    try {
      const response = await chat([{ role: 'user', content: prompt }], [], llmConfig);
      logger.info('Shell', 'Mod generation LLM response length:', response.content.length);

      let jsonStr = response.content.trim();
      const fenceMatch = jsonStr.match(/```(?:json)?\s*([\s\S]*?)```/);
      if (fenceMatch) jsonStr = fenceMatch[1].trim();

      let modJson: Record<string, unknown>;
      try {
        modJson = JSON.parse(jsonStr);
      } catch {
        throw new Error('LLM returned invalid JSON. Try again or use a different model.');
      }

      const modId = generateModId();
      const modConfig: ModConfig = {
        id: modId,
        mod_name: (modJson.name as string) || (modJson.identifier as string) || 'Generated Mod',
        mod_name_en: (modJson.name as string) || (modJson.identifier as string) || 'Generated Mod',
        mod_description: (modJson.description as string) || '',
        display_desc: (modJson.display_desc as string) || '',
        prologue: (modJson.prologue as string) || '',
        opening_rec_replies: Array.isArray(modJson.opening_rec_replies)
          ? (modJson.opening_rec_replies as string[]).map((r) => ({ reply_text: r }))
          : [],
        stage_count: Array.isArray(modJson.stages) ? modJson.stages.length : 0,
        stages: Array.isArray(modJson.stages)
          ? Object.fromEntries(
              (
                modJson.stages as Array<{
                  name: string;
                  description: string;
                  targets: Array<{ id: number; description: string }>;
                }>
              ).map((s, i) => [
                i,
                {
                  stage_index: i,
                  stage_name: s.name || `Stage ${i + 1}`,
                  stage_description: s.description || '',
                  stage_targets: Object.fromEntries(
                    (s.targets || []).map((t) => [t.id, t.description]),
                  ),
                },
              ]),
            )
          : {},
      };

      const collection = loadModCollectionSync() ?? DEFAULT_MOD_COLLECTION;
      const updated = setActiveMod(addMod(collection, modConfig), modId);
      await saveModCollection(updated);
      logger.info('Shell', 'Mod saved successfully:', modId, modConfig.mod_name);
      return modId;
    } catch (err) {
      logger.error('Shell', 'Mod generation failed:', err);
      throw err;
    } finally {
      setModGenerating(false);
    }
  }, []);

  const [modGenError, setModGenError] = useState<string | null>(null);

  const handleUploadSubmit = useCallback(async () => {
    if (!uploadedFile) return;
    const file = uploadedFile;
    setExtracting(true);
    setExtractResult(null);
    setModGenError(null);
    try {
      const result = await extractCard(file);
      setExtractResult(result);
      if (result.status === 'success') {
        logger.info('Shell', 'Card extracted:', result.manifest);
        setUploadedFile(null);
        setUploadOpen(false);
        setExtractResult(null);

        // Import the card as a character: card image becomes the scene wallpaper,
        // and a palette is derived for the chat theme.
        try {
          const cardUrl = await saveCardImage(file);
          let palette: ThemePalette | undefined;
          try {
            const dataUrl = `data:${file.type || 'image/png'};base64,${await fileToBase64(file)}`;
            palette = await extractPaletteFromImage(dataUrl);
          } catch (paletteErr) {
            logger.warn('Shell', 'Card palette extraction failed:', paletteErr);
          }
          const id = generateCharacterId();
          const info = result.manifest.character;
          const description = [info.description, info.personality, info.scenario]
            .filter((s) => s?.trim())
            .join('\n\n');
          const imported: CharacterConfig = {
            id,
            character_name: info.name?.trim() || 'Imported Character',
            character_gender_desc: '',
            character_desc: description || info.firstMessage || '',
            greetings: [info.firstMessage, ...(info.alternateGreetings ?? [])]
              .map((g) => g?.trim())
              .filter((g): g is string => !!g),
            avatar_mode: 'card',
            character_emotion_list: [...CHARACTER_EMOTION_LIST],
            character_meta_info: {
              base_image_url: cardUrl,
              avatar_img_url: cardUrl,
              chat_pic_url: cardUrl,
            },
            theme: palette ? `custom-${id}` : undefined,
            themePalette: palette,
            wallpaper: cardUrl,
            wallpaperFit: 'contain',
            wallpaperPosition: 'center',
          };
          const current = loadCharacterCollectionSync() ?? DEFAULT_COLLECTION;
          const updated: CharacterCollection = {
            activeId: id,
            items: { ...current.items, [id]: imported },
          };
          await saveCharacterCollection(updated);
          window.dispatchEvent(new CustomEvent('openroom-character-changed', { detail: updated }));
        } catch (importErr) {
          logger.warn('Shell', 'Character import from card failed:', importErr);
        }

        // extracting will be cleared in finally; generateMod shows its own modGenerating overlay
        const modId = await generateMod(result.manifest.character);
        window.dispatchEvent(new CustomEvent('open-mod-editor', { detail: { modId } }));
      }
    } catch (err) {
      logger.error('Shell', 'Upload submit error:', err);
      setModGenError(err instanceof Error ? err.message : String(err));
    } finally {
      setExtracting(false);
    }
  }, [uploadedFile, generateMod]);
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

  const handleMobileBack = useCallback(() => {
    if (showRecents) {
      setShowRecents(false);
      return;
    }
    const visible = windows.filter((w) => !w.minimized).sort((a, b) => b.zIndex - a.zIndex);
    if (visible[0]) {
      minimizeWindow(visible[0].appId);
      return;
    }
    if (chatOpen) setChatOpen(false);
  }, [showRecents, windows, chatOpen]);

  const sandboxApps = useSyncExternalStore(subscribeSandboxApps, getSandboxApps);
  const desktopApps = useMemo(
    () => [
      ...DESKTOP_APPS,
      ...sandboxApps.map((app) => ({
        appId: app.appId,
        appName: 'html',
        displayName: app.title,
        icon: 'Globe',
        color: '#5b8def',
        IconComp: Globe,
      })),
    ],
    [sandboxApps],
  );

  const themeVars = useMemo(() => themeToCssVars(activeTheme), [activeTheme]);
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

  const handleToggleLang = useCallback(() => {
    setLang((prev) => {
      const next = prev === 'en' ? 'zh' : 'en';
      i18next.changeLanguage(next);
      return next;
    });
  }, []);

  useEffect(() => {
    seedMetaFiles();
  }, []);

  // Show a hard-stop button in the bottom bar while the AI is generating.
  const [aiGenerating, setAiGenerating] = useState(false);
  useEffect(() => {
    const handler = (e: Event) => {
      const generating = (e as CustomEvent<{ generating: boolean }>).detail?.generating;
      setAiGenerating(!!generating);
    };
    window.addEventListener('openroom-generation-state', handler);
    return () => window.removeEventListener('openroom-generation-state', handler);
  }, []);

  // Reactivity mode: Quiet / Balanced / Reactive.
  const [chatMode, setChatMode] = useState<ChatMode>(loadChatMode);
  useEffect(() => onChatModeChange(setChatMode), []);
  const cycleChatMode = useCallback(() => {
    const next = nextChatMode(chatMode);
    saveChatMode(next);
    setChatMode(next);
  }, [chatMode]);

  // Pause user action reporting while upload/mod generation runs, and in Quiet mode.
  useEffect(() => {
    const shouldListen = !uploadOpen && !modGenerating && chatMode !== 'low';
    setReportUserActions(shouldListen);
    setReportEnabled(shouldListen);
  }, [uploadOpen, modGenerating, chatMode]);

  // Listen for OS events (e.g. wallpaper changes from agent)
  useEffect(() => {
    return onOSEvent((event) => {
      if (event.type === 'SET_WALLPAPER' && typeof event.wallpaper_url === 'string') {
        setWallpaper(event.wallpaper_url);
      }
    });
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
                openWindow(app.appId);
                reportUserOsAction('OPEN_APP', { app_id: String(app.appId) });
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
        </div>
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

      {/* Upload Modal */}
      {uploadOpen && (
        <div className={styles.uploadOverlay} onClick={() => setUploadOpen(false)}>
          <div className={styles.uploadModal} onClick={(e) => e.stopPropagation()}>
            <div className={styles.uploadHeader}>
              <span>Upload File</span>
              <button className={styles.uploadClose} onClick={() => setUploadOpen(false)}>
                <X size={16} />
              </button>
            </div>
            {uploadedFile ? (
              <div className={styles.uploadedFileCenter}>
                {uploadedFile.name.endsWith('.zip') ? (
                  <FileArchive size={36} />
                ) : (
                  <FileImage size={36} />
                )}
                <span className={styles.uploadFileName}>{uploadedFile.name}</span>
                <button
                  className={styles.uploadRemoveBtn}
                  onClick={handleRemoveFile}
                  title="Remove"
                >
                  <X size={14} />
                </button>
              </div>
            ) : (
              <div className={styles.uploadDropZone} onClick={() => fileInputRef.current?.click()}>
                <Upload size={32} />
                <p>Click to select a file</p>
                <p className={styles.uploadHint}>PNG image or ZIP archive</p>
              </div>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept=".png,.zip"
              onChange={handleFileChange}
              style={{ display: 'none' }}
            />
            {extractResult?.status === 'error' && (
              <p className={styles.uploadError}>{extractResult.message}</p>
            )}
            <button
              className={`${styles.uploadSubmitBtn} ${uploadedFile ? styles.active : ''}`}
              disabled={!uploadedFile || extracting}
              onClick={handleUploadSubmit}
            >
              {extracting ? 'Parsing...' : 'Confirm'}
            </button>
          </div>
        </div>
      )}

      {/* Mod generating overlay */}
      {modGenerating && (
        <div className={styles.uploadOverlay}>
          <div className={styles.analyzingCard}>
            <div className={styles.analyzingSpinner} />
            <span>Generating mod...</span>
          </div>
        </div>
      )}

      {/* Mod generation error toast */}
      {modGenError && !modGenerating && (
        <div className={styles.uploadOverlay} onClick={() => setModGenError(null)}>
          <div className={styles.uploadModal} onClick={(e) => e.stopPropagation()}>
            <p className={styles.uploadError}>{modGenError}</p>
            <button
              className={`${styles.uploadSubmitBtn} ${styles.active}`}
              onClick={() => setModGenError(null)}
            >
              OK
            </button>
          </div>
        </div>
      )}

      {/* Floating add button */}
      <button
        className={`${styles.addBtn} ${chatOpen ? styles.chatOpen : ''}`}
        onClick={() => setUploadOpen(true)}
        title="Upload files"
        data-testid="upload-toggle"
      >
        <Plus size={20} />
      </button>

      <div
        className={`${styles.bottomBar} ${chatOpen ? styles.chatOpen : ''} ${
          isMobile && windows.some((w) => !w.minimized) ? styles.mobileAppHidden : ''
        }`}
      >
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
          className={`${styles.barBtn} ${styles.langBtn}`}
          onClick={handleToggleLang}
          title={lang === 'en' ? 'Switch to Chinese' : 'Switch to English'}
          data-testid="lang-toggle"
        >
          {lang === 'en' ? 'EN' : 'ZH'}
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
          className={`${styles.barBtn} ${styles.recentsBarBtn}`}
          onClick={() => setShowRecents((v) => !v)}
          title="Open windows"
          data-testid="recents-toggle"
        >
          <LayoutGrid size={16} />
        </button>

        <button
          className={`${styles.barBtn} ${styles.settingsBarBtn}`}
          onClick={() => {
            setChatOpen(true);
            window.dispatchEvent(new Event('openroom-open-settings'));
          }}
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
          <div className={styles.recentsPanel} onClick={(e) => e.stopPropagation()}>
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
                .map((win) => (
                  <button
                    key={win.appId}
                    className={styles.recentsItem}
                    onClick={() => {
                      openWindow(win.appId);
                      setShowRecents(false);
                    }}
                  >
                    <span className={styles.recentsTitle}>{win.title}</span>
                    <span className={styles.recentsState}>
                      {win.minimized ? 'Minimized' : 'Open'}
                    </span>
                  </button>
                ))}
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
          {aiGenerating ? (
            <button
              className={`${styles.mobileNavBtn} ${styles.mobileStopBtn}`}
              onClick={() => window.dispatchEvent(new Event('openroom-hard-stop'))}
              title="Stop AI"
              data-testid="mobile-stop"
            >
              <Square size={18} />
            </button>
          ) : (
            <button
              className={styles.mobileNavBtn}
              onClick={handleMobileBack}
              title="Back"
              data-testid="mobile-back"
            >
              <ArrowLeft size={20} />
            </button>
          )}
          <button
            className={`${styles.mobileNavBtn} ${styles.mobileHomeBtn}`}
            onClick={handleMobileHome}
            title="Home"
            data-testid="mobile-home"
          >
            <Home size={22} />
          </button>
          <button
            className={styles.mobileNavBtn}
            onClick={() => {
              setShowRecents(false);
              setChatOpen((v) => !v);
            }}
            title={chatOpen ? 'Close chat' : 'Open chat'}
            data-testid="mobile-chat"
          >
            <MessageCircle size={20} />
          </button>
          <button
            className={styles.mobileNavBtn}
            onClick={() => {
              setShowRecents(false);
              setChatOpen(true);
              window.dispatchEvent(new Event('openroom-open-settings'));
            }}
            title="Settings"
            data-testid="mobile-settings"
          >
            <Settings size={20} />
          </button>
          <button
            className={styles.mobileNavBtn}
            onClick={() => setShowRecents((v) => !v)}
            title="Recent apps"
            data-testid="mobile-recents"
          >
            <LayoutGrid size={20} />
          </button>
        </nav>
      )}
    </div>
  );
};

export default Shell;
