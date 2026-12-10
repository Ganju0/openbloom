import React, { useState, useRef, useEffect, useCallback, useMemo, memo } from 'react';
import {
  Trash2,
  ChevronDown,
  ChevronRight,
  Pencil,
  List,
  Menu,
  Brain,
  Download,
  Plus,
  X,
  Upload,
  Copy,
  Check,
  GitBranch,
  ArrowRightToLine,
  Sparkles,
  FileText,
  Settings,
  Play,
  ImagePlus,
  SlidersHorizontal,
  PanelLeft,
  Bot,
} from 'lucide-react';
import {
  chat,
  completeText,
  loadConfig,
  loadConfigSync,
  saveConfig,
  fetchAvailableModels,
  syncSelectedModelWithRunning,
  LLM_CONFIG_CHANGED_EVENT,
  type ChatMessage,
} from '@/lib/llmClient';
import {
  loadChatMode,
  onChatModeChange,
  chatModeAllowsUserAction,
  chatModeMaxIterations,
  type ChatMode,
} from '@/lib/chatMode';
import { type LLMConfig, type LLMProvider } from '@/lib/llmModels';
import {
  loadImageGenConfig,
  loadImageGenConfigSync,
  saveImageGenConfig,
  getDefaultImageGenConfig,
  type ImageGenConfig,
  type ImageGenProvider,
} from '@/lib/imageGenClient';
import {
  getAppActionToolDefinition,
  resolveAppAction,
  getListAppsToolDefinition,
  executeListApps,
  APP_REGISTRY,
  getDesktopApps,
  isAppHiddenByDefault,
  isDesktopAppVisible,
  loadActionsFromMeta,
} from '@/lib/appRegistry';
import { seedMetaFiles } from '@/lib/seedMeta';
import { dispatchAgentAction, onUserAction } from '@/lib/vibeContainerMock';
import { closeAllWindows, openWindow, renameWindow } from '@/lib/windowManager';
import { getFileToolDefinitions } from '@/lib/fileTools';
import { setSessionPath } from '@/lib/sessionPath';
import {
  getMemoryToolDefinitions,
  loadMemories,
  buildMemoryPrompt,
  type MemoryEntry,
} from '@/lib/memoryManager';
import { logger } from '@/lib/logger';
import { getImageGenToolDefinitions, getVisionToolDefinitions } from '@/lib/imageGenTools';
import { captureUiScreenshot } from '@/lib/uiScreenshot';
import { getHtmlAppToolDefinitions } from '@/lib/htmlAppTools';
import { getCanvasToolDefinitions, parseCanvasArgs, type CanvasPayload } from '@/lib/canvasTools';
import { SANDBOX_BRIDGE } from '@/lib/sandboxBridge';
import {
  createCanvasEntry,
  deleteCanvasEntry,
  getCanvasEntries,
  type CanvasEntry,
} from '@/lib/canvasStore';
import { getSandboxApps, loadSandboxApps } from '@/lib/sandboxApps';
import { getH3EditToolDefinitions } from '@/lib/h3EditTools';
import { getVideoToolDefinitions } from '@/lib/videoTools';
import {
  cancelAllServerJobs,
  cancelServerJob,
  fetchActiveJob,
  followServerJob,
  startChatJob,
  submitClientToolResults,
  type ServerAssistantMessage,
  type ServerJobSideEffect,
} from '@/lib/serverJobsClient';
import {
  clearLocalUserCaches,
  fetchAuthStatus,
  isAdminStatus,
  type AuthStatus,
} from '@/lib/authClient';
import { useIsMobile } from '@/lib/useIsMobile';
import {
  UI_FONT_PRESETS,
  loadUiFontSettings,
  saveUiFontSettings,
  fetchUploadedFonts,
  uploadFontFile,
  deleteUploadedFont,
  UI_FONT_CHANGED_EVENT,
  type UiFontSettings,
  type UploadedFont,
} from '@/lib/uiFonts';
import {
  MODELS_REGISTRY_CHANGED_EVENT,
  discoverAllModels,
  fetchLoadedModelIds,
  loadModelsRegistry,
  loadModelsRegistrySync,
  resolveActiveModel,
  sanitizeSamplersForBackend,
  saveModelsRegistry,
  type CustomModelPreset,
  type DiscoveredModelEntry,
  type ModelsRegistryData,
  type ActiveModelSelection,
} from '@/lib/modelRegistry';
import {
  PERSONAS_CHANGED_EVENT,
  formatPersonaPromptBlock,
  getActivePersona,
  loadPersonas,
  loadPersonasSync,
  type PersonaCollection,
} from '@/lib/personaManager';
import {
  LOREBOOKS_CHANGED_EVENT,
  loadLorebooks,
  loadLorebooksSync,
  scanLorebooks,
  type LorebookCollection,
} from '@/lib/lorebookManager';
import {
  loadChatHistorySync,
  buildSessionPath,
  type ChatHistoryData,
  type ChatSwipe,
  type DisplayMessage,
  type MessageStats,
  type ReplayAction,
} from '@/lib/chatHistoryStorage';
import {
  activeChatKey,
  deleteChatSnapshot,
  ensureChatIndex,
  loadChatIndex,
  loadChatSnapshot,
  newChatId,
  renameChat,
  saveChatSnapshot,
  type ChatEntry,
} from '@/lib/chatStore';
import {
  type CharacterConfig,
  type CharacterCollection,
  DEFAULT_COLLECTION as DEFAULT_CHAR_COLLECTION,
  DEFAULT_CHARACTER_ID,
  loadCharacterCollection,
  loadCharacterCollectionSync,
  saveCharacterCollection,
  getActiveCharacter,
  getCharacterPromptContext,
  resolveEmotionMedia,
  clearEmotionVideoCache,
} from '@/lib/characterManager';
import {
  ModManager,
  type ModCollection,
  DEFAULT_MOD_COLLECTION,
  DEFAULT_MOD_ID,
  loadModCollection,
  loadModCollectionSync,
  saveModCollection,
} from '@/lib/modManager';
import ModPanel from './ModPanel';
import styles from './index.module.scss';

// ---------------------------------------------------------------------------
// Extended DisplayMessage with character-specific fields
// ---------------------------------------------------------------------------

interface CharacterDisplayMessage extends DisplayMessage {
  emotion?: string;
  suggestedReplies?: string[];
  toolCalls?: string[]; // collapsed tool call summaries
}

function hasUsableLLMConfig(config: LLMConfig | null | undefined): config is LLMConfig {
  return !!config?.baseUrl.trim() && !!config.model.trim();
}

// ---------------------------------------------------------------------------
// Tool definitions for character system
// ---------------------------------------------------------------------------

function getRespondToUserToolDef() {
  return {
    type: 'function' as const,
    function: {
      name: 'respond_to_user',
      description:
        'Send a message to the user as the character. ALWAYS use this tool to respond — never output plain text.',
      parameters: {
        type: 'object' as const,
        properties: {
          character_expression: {
            type: 'object',
            properties: {
              content: {
                type: 'string',
                description:
                  'The message text (dialogue with optional action descriptions in parentheses)',
              },
              emotion: {
                type: 'string',
                description: 'Character emotion: happy, shy, peaceful, depressing, angry',
              },
            },
            required: ['content'],
          },
          user_interaction: {
            type: 'object',
            properties: {
              suggested_replies: {
                type: 'array',
                items: { type: 'string' },
                description: 'List of 3 suggested user replies (under 25 chars each)',
              },
            },
          },
        },
        required: ['character_expression'],
      },
    },
  };
}

function getFinishTargetToolDef() {
  return {
    type: 'function' as const,
    function: {
      name: 'finish_target',
      description:
        'Mark story targets as completed when achieved through conversation. Do not announce this to the user.',
      parameters: {
        type: 'object' as const,
        properties: {
          target_ids: {
            type: 'array',
            items: { type: 'number' },
            description: 'IDs of targets to mark as completed',
          },
        },
        required: ['target_ids'],
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Build system prompt with Character + Mod context
// ---------------------------------------------------------------------------

const MOBILE_CHAT_SIZE_KEY = 'openroom-mobile-chat-size';

function readMobileChatSize(): { full: boolean; height: number } {
  try {
    const raw = localStorage.getItem(MOBILE_CHAT_SIZE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { full?: unknown; height?: unknown };
      if (typeof parsed.full === 'boolean' && typeof parsed.height === 'number') {
        return { full: parsed.full, height: parsed.height };
      }
    }
  } catch {
    // storage unavailable
  }
  return { full: true, height: 34 };
}

function getSeedGreetings(character: CharacterConfig, prologue?: string): string[] {
  const greetings = (character.greetings ?? [])
    .map((g) =>
      g
        .replace(/\{\{char\}\}/gi, character.character_name)
        .replace(/\{\{user\}\}/gi, 'you')
        .trim(),
    )
    .filter(Boolean);
  if (greetings.length > 0) return greetings;
  return prologue?.trim() ? [prologue] : [];
}

function buildSystemPrompt(
  character: CharacterConfig,
  modManager: ModManager | null,
  hasImageGen: boolean,
  memories: MemoryEntry[] = [],
): string {
  let prompt = getCharacterPromptContext(character);

  let globalInstructions = '';
  try {
    globalInstructions = localStorage.getItem('openroom-global-instructions') || '';
  } catch {
    // storage unavailable
  }
  if (globalInstructions.trim()) {
    prompt += `\n\nGlobal instructions for all characters:\n${globalInstructions.trim()}`;
  }

  if (character.desktop_instructions?.trim()) {
    prompt += `\n\nHow ${character.character_name} should use the desktop, tools, and canvas:\n${character.desktop_instructions.trim()}`;
  }

  if (modManager) {
    prompt += '\n' + modManager.buildStageReminder();
  }

  prompt += `
You can interact with apps on the user's device using tools.

When the user wants to interact with an app, first identify the target app from the user's intent, then follow ALL steps in order:
1. list_apps — discover available apps
2. file_read("apps/{appName}/meta.yaml") — learn the target app's available actions
3. file_read("apps/{appName}/guide.md") — learn its data structure and JSON schema
4. file_list/file_read — explore existing data in "apps/{appName}/data/"
5. file_write/file_delete — create/modify/delete data following the JSON schema from step 3
6. app_action — notify the app to reload (ONLY use actions defined in meta.yaml)

Rules:
- Always operate on the app the user specified. Do not redirect the operation to a different app or OS action.
- Data mutations MUST go through file_write/file_delete. app_action only notifies the app to reload, it cannot write data.
- After file_write, ALWAYS call app_action with the corresponding REFRESH action.
- Do NOT skip step 5. If the user asked to save/create/add something, you must file_write the data. file_list alone does not save anything.
- Do NOT skip steps 2-3. You MUST read guide.md before ANY file_write. The guide defines the ONLY valid directory structure and file schemas. Writing to paths not defined in guide.md will cause data loss — the app will not see the files.
- NEVER invent or guess file paths. ALL file_write paths MUST exactly follow the directory structure in guide.md. For example, if guide.md defines entries under "/entries/{id}.json", you MUST write to "apps/{appName}/data/entries/{id}.json" — NOT to "apps/{appName}/data/{id}.json" or any other path.
- NAS paths in guide.md like "/articles/xxx.json" map to "apps/{appName}/data/articles/xxx.json". This prefix rule applies to ALL paths — always preserve the full subdirectory structure from guide.md.

When you receive "[User performed action in ... (appName: xxx)]", the appName is already provided. Read its meta.yaml to understand available actions, then respond accordingly. For games, respond with your own move — think strategically.

When a visual would communicate better than text — a cafe menu, a diagram, a whiteboard sketch, a table, a note, a prototype, or an interactive choice screen — use show_canvas. It opens a draggable floating HTML window that stays open; previous versions are saved per character. Interactive elements can call window.openroom.emit("event", payload) and the event comes back to you as a [Canvas interaction] message. Generated image URLs can be embedded with <img src="..."> or CSS background-image. Only call show_canvas again when the visual actually changes or the user asks; do not refresh it on every reply.

IMPORTANT: You MUST use the respond_to_user tool to send all messages to the user. Do NOT output plain text responses. Include your emotion and 3 suggested replies.${hasImageGen ? '\n\nYou can use generate_image to create images from text prompts. The image is saved to the Album and Image Studio galleries and is not shown inline in chat. Show the returned URL on the canvas or in an HTML app when the user wants to see it. Generating an image does NOT change the wallpaper; call SET_WALLPAPER only when the user explicitly asks to change it.' : ''}`;

  if (character.memories_enabled !== false) {
    prompt += buildMemoryPrompt(memories);
  }

  return prompt;
}

// ---------------------------------------------------------------------------
// Helper: parse action text in parentheses as emotion markers
// ---------------------------------------------------------------------------

function renderMessageContent(content: string): React.ReactNode {
  // Match (action text) patterns and render them as styled spans
  const parts = content.split(/(\([^)]+\))/g);
  return parts.map((part, i) => {
    if (/^\([^)]+\)$/.test(part)) {
      return (
        <span key={i} className={styles.emotion}>
          {part}
        </span>
      );
    }
    return part;
  });
}

// ---------------------------------------------------------------------------
// Stage Indicator Component
// ---------------------------------------------------------------------------

const StageIndicator: React.FC<{ modManager: ModManager | null }> = ({ modManager }) => {
  if (!modManager) return null;

  const total = modManager.stageCount;
  const current = modManager.currentStageIndex;
  const finished = modManager.isFinished;

  return (
    <div className={styles.stageIndicator}>
      <span className={styles.stageText}>
        Stage {finished ? total : current + 1}/{total}
      </span>
      <div className={styles.stageDots}>
        {Array.from({ length: total }, (_, i) => (
          <div
            key={i}
            className={`${styles.stageDot} ${
              i < current || finished
                ? styles.stageDotCompleted
                : i === current
                  ? styles.stageDotCurrent
                  : ''
            }`}
          />
        ))}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Actions Taken (collapsible)
// ---------------------------------------------------------------------------

const ActionsTaken: React.FC<{
  calls?: string[];
  replayActions?: ReplayAction[];
  canvas?: { id?: string; title: string; html: string };
  onReplay: (action: ReplayAction) => void;
}> = ({ calls = [], replayActions = [], canvas, onReplay }) => {
  const [open, setOpen] = useState(false);

  const actions: ReplayAction[] = [...replayActions];
  if (canvas && !actions.some((a) => a.kind === 'canvas' && a.canvas?.title === canvas.title)) {
    actions.push({
      kind: 'canvas',
      label: `Open canvas: ${canvas.title || 'Canvas'}`,
      canvas,
    });
  }

  if (calls.length === 0 && actions.length === 0) return null;

  return (
    <div className={styles.actionsTaken} data-testid="actions-taken">
      <button
        type="button"
        className={styles.actionsTakenToggle}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
      >
        <span>
          Actions taken
          {actions.length > 0
            ? ` (${actions.length})`
            : calls.length > 0
              ? ` (${calls.length})`
              : ''}
        </span>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
      </button>
      {open && (
        <div className={styles.actionsTakenList}>
          {actions.map((act, i) => (
            <button
              key={`act-${i}`}
              type="button"
              className={styles.replayActionBtn}
              onClick={(e) => {
                e.stopPropagation();
                onReplay(act);
              }}
              data-testid={`replay-action-${act.kind}`}
            >
              <Play size={11} />
              <span>{act.label}</span>
            </button>
          ))}
          {calls.map((c, i) => (
            <div key={`call-${i}`} className={styles.actionCallTag}>
              {c}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// CharacterAvatar – crossfade between emotion media without flashing
// ---------------------------------------------------------------------------

interface AvatarLayer {
  url: string;
  type: 'video' | 'image';
  active: boolean;
}

const CharacterAvatar: React.FC<{
  character: CharacterConfig;
  emotion?: string;
  onEmotionEnd: () => void;
}> = memo(({ character, emotion, onEmotionEnd }) => {
  const isIdle = !emotion;
  const baseImage = character.character_meta_info?.base_image_url;
  const media =
    character.avatar_mode === 'card'
      ? baseImage
        ? { url: baseImage, type: 'image' as const }
        : undefined
      : resolveEmotionMedia(character, emotion || 'default');

  const [layers, setLayers] = useState<AvatarLayer[]>(() =>
    media ? [{ url: media.url, type: media.type, active: true }] : [],
  );
  const activeUrl = layers.find((l) => l.active)?.url;

  useEffect(() => {
    if (!media) {
      setLayers([]);
      return;
    }
    if (media.url === activeUrl) return;
    setLayers((prev) => {
      if (prev.some((l) => l.url === media.url)) return prev;
      return [...prev, { url: media.url, type: media.type, active: false }];
    });
  }, [media?.url, activeUrl]);

  const handleMediaReady = useCallback((readyUrl: string) => {
    setLayers((prev) => {
      const staleUrls = prev.filter((l) => l.url !== readyUrl).map((l) => l.url);
      setTimeout(() => {
        setLayers((curr) => curr.filter((l) => !staleUrls.includes(l.url)));
      }, 300);
      return prev.map((l) => ({ ...l, active: l.url === readyUrl }));
    });
  }, []);

  if (layers.length === 0) {
    return <div className={styles.avatarPlaceholder}>{character.character_name.charAt(0)}</div>;
  }

  return (
    <>
      {layers.map((layer) => {
        const layerStyle: React.CSSProperties = {
          position: 'absolute',
          inset: 0,
          opacity: layer.active ? 1 : 0,
          transition: 'opacity 0.25s ease-out',
        };
        if (layer.type === 'video') {
          return (
            <video
              key={layer.url}
              className={styles.avatarImage}
              style={layerStyle}
              src={layer.url}
              autoPlay
              loop={layer.active ? isIdle : false}
              muted
              playsInline
              onCanPlay={!layer.active ? () => handleMediaReady(layer.url) : undefined}
              onEnded={layer.active && !isIdle ? onEmotionEnd : undefined}
            />
          );
        }
        return (
          <img
            key={layer.url}
            className={styles.avatarImage}
            style={layerStyle}
            src={layer.url}
            alt={character.character_name}
            onLoad={!layer.active ? () => handleMediaReady(layer.url) : undefined}
          />
        );
      })}
    </>
  );
});

// ---------------------------------------------------------------------------
// ChatPanel
// ---------------------------------------------------------------------------

const ChatPanel: React.FC<{
  onClose?: () => void;
  visible?: boolean;
  zIndex?: number;
  onFocus?: () => void;
  immersion?: boolean;
  onToggleImmersion?: () => void;
  onResetScene?: () => void;
  onOpenSettings?: () => void;
  chatMode?: ChatMode;
  onCycleChatMode?: () => void;
  mobileCollapsed?: boolean;
  onMobileCollapsedChange?: (collapsed: boolean) => void;
}> = ({
  visible = true,
  zIndex,
  onFocus,
  immersion = false,
  mobileCollapsed = false,
  onMobileCollapsedChange,
}) => {
  // Character + Mod state (collection-based)
  const [charCollection, setCharCollection] = useState<CharacterCollection>(
    () => loadCharacterCollectionSync() ?? DEFAULT_CHAR_COLLECTION,
  );
  const character = getActiveCharacter(charCollection);

  const [modCollection, setModCollection] = useState<ModCollection>(
    () => loadModCollectionSync() ?? DEFAULT_MOD_COLLECTION,
  );
  const characterModId =
    character.mod_id === undefined
      ? character.id === DEFAULT_CHARACTER_ID
        ? DEFAULT_MOD_ID
        : null
      : character.mod_id;
  const characterModEntry = characterModId ? (modCollection.items[characterModId] ?? null) : null;
  const [modManager, setModManager] = useState<ModManager | null>(null);

  useEffect(() => {
    setModManager(
      characterModEntry ? new ModManager(characterModEntry.config, characterModEntry.state) : null,
    );
  }, [characterModEntry]);

  // Session key for chat history isolation (character × mod)
  const sessionPath = buildSessionPath(charCollection.activeId, modCollection.activeId);
  setSessionPath(sessionPath);

  // Let the shell apply this character's theme + wallpaper.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('openroom-character-changed', { detail: charCollection }));
  }, [charCollection]);

  // Follow character imports/selection changes made outside ChatPanel (card import).
  useEffect(() => {
    const handler = (e: Event) => {
      const col = (e as CustomEvent<CharacterCollection>).detail;
      if (col) setCharCollection(col);
    };
    window.addEventListener('openroom-character-changed', handler);
    return () => window.removeEventListener('openroom-character-changed', handler);
  }, []);

  // Image generation progress from the generate_image tool.
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      setImageStatus(detail);
      if (detail?.status === 'done' || detail?.status === 'error') {
        window.setTimeout(
          () => setImageStatus((current) => (current === detail ? null : current)),
          detail.status === 'error' ? 7000 : 4000,
        );
      }
    };
    window.addEventListener('openroom-image-state', handler);
    return () => window.removeEventListener('openroom-image-state', handler);
  }, []);

  // Chat state — initialized from session-scoped cache
  const isMobile = useIsMobile();
  const savedMobileChat = readMobileChatSize();
  const [mobileChatHeight, setMobileChatHeight] = useState(savedMobileChat.height);
  const [mobileChatFull, setMobileChatFull] = useState(savedMobileChat.full);
  const [mobileDragPx, setMobileDragPx] = useState<number | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const [chatIndex, setChatIndex] = useState<ChatEntry[]>([]);
  const [activeChatId, setActiveChatId] = useState('');
  const [showChatList, setShowChatList] = useState(false);
  const [canvas, setCanvas] = useState<CanvasPayload | null>(null);
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [canvasHistory, setCanvasHistory] = useState<CanvasEntry[]>(() =>
    getCanvasEntries(character.id),
  );
  const [showCanvasHistory, setShowCanvasHistory] = useState(false);
  const [canvasPos, setCanvasPos] = useState({ x: 0, y: 0 });
  const canvasIframeRef = useRef<HTMLIFrameElement>(null);
  const canvasDragRef = useRef<{ startX: number; startY: number; x: number; y: number } | null>(
    null,
  );
  const pendingCanvasRef = useRef<CanvasPayload | null>(null);
  const lastAttachedCanvasRef = useRef<CanvasPayload | null>(null);

  const canvasDimensions = useCallback(() => {
    const width = Math.min(760, Math.round(window.innerWidth * 0.92));
    const height = isMobile
      ? Math.round(window.innerHeight * 0.62)
      : Math.min(560, Math.round(window.innerHeight * 0.7));
    return { width, height };
  }, [isMobile]);

  const centerCanvas = useCallback(() => {
    const { width, height } = canvasDimensions();
    const bottomInset = isMobile ? 56 : 0;
    setCanvasPos({
      x: Math.max(8, Math.round((window.innerWidth - width) / 2)),
      y: Math.max(8, Math.round((window.innerHeight - bottomInset - height) / 2)),
    });
  }, [canvasDimensions, isMobile]);

  const persistCanvasOpenState = useCallback((charId: string, payload: CanvasPayload | null) => {
    try {
      const key = `openroom-canvas-open:${charId}`;
      if (payload) {
        sessionStorage.setItem(key, JSON.stringify(payload));
      } else {
        sessionStorage.removeItem(key);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const closeCanvas = useCallback(() => {
    setCanvasOpen(false);
    persistCanvasOpenState(characterRef.current.id, null);
  }, [persistCanvasOpenState]);

  const openCanvas = useCallback(
    (payload: CanvasPayload) => {
      setCanvas(payload);
      setShowCanvasHistory(false);
      centerCanvas();
      setCanvasOpen(true);
      persistCanvasOpenState(characterRef.current.id, payload);
    },
    [centerCanvas, persistCanvasOpenState],
  );

  const openCanvasRef = useRef<(payload: CanvasPayload) => void>(() => {});
  openCanvasRef.current = openCanvas;

  useEffect(() => {
    const entries = getCanvasEntries(character.id);
    setCanvasHistory(entries);
    setShowCanvasHistory(false);
    try {
      const saved = sessionStorage.getItem(`openroom-canvas-open:${character.id}`);
      if (saved) {
        const parsed = JSON.parse(saved) as CanvasPayload;
        if (parsed && typeof parsed.html === 'string') {
          setCanvas(parsed);
          centerCanvas();
          setCanvasOpen(true);
          return;
        }
      }
    } catch {
      // ignore
    }
    setCanvasOpen(false);
    setCanvas(null);
  }, [character.id, centerCanvas]);

  const selectCanvasEntry = useCallback(
    (entry: CanvasEntry) => {
      openCanvas(entry);
    },
    [openCanvas],
  );

  useEffect(() => {
    const handler = () => {
      const latest = canvas ?? canvasHistory[0];
      if (latest) {
        if (!canvas) setCanvas(latest);
        centerCanvas();
        setCanvasOpen(true);
        persistCanvasOpenState(characterRef.current.id, latest);
        return;
      }
      openCanvas({
        title: 'Canvas',
        html: '<html><body style="margin:0;background:#15161a;color:#cfd3dc;font:14px system-ui;display:flex;align-items:center;justify-content:center;height:100vh;text-align:center;padding:24px;box-sizing:border-box">No canvas yet. Ask the character to show you something.</body></html>',
      });
    };
    window.addEventListener('openroom-open-canvas', handler);
    return () => window.removeEventListener('openroom-open-canvas', handler);
  }, [canvas, canvasHistory, centerCanvas, openCanvas]);

  const handleDeleteCanvas = useCallback(
    (id: string) => {
      const entries = deleteCanvasEntry(character.id, id);
      setCanvasHistory(entries);
      if (canvas?.id === id) {
        const next = entries[0];
        if (next) {
          setCanvas(next);
          persistCanvasOpenState(characterRef.current.id, next);
        } else {
          setCanvas(null);
          setCanvasOpen(false);
          persistCanvasOpenState(characterRef.current.id, null);
        }
      }
    },
    [character.id, canvas?.id],
  );

  const downloadCanvas = useCallback(() => {
    if (!canvas) return;
    const blob = new Blob([canvas.html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${canvas.title.replace(/[^a-z0-9._-]+/gi, '-') || 'canvas'}.html`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }, [canvas]);

  const handleCanvasDragStart = useCallback(
    (e: React.PointerEvent) => {
      if ((e.target as HTMLElement).closest('button')) return;
      e.preventDefault();
      canvasDragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        x: canvasPos.x,
        y: canvasPos.y,
      };
      const { width, height } = canvasDimensions();
      const onMove = (ev: PointerEvent) => {
        const drag = canvasDragRef.current;
        if (!drag) return;
        const bottomInset = isMobile ? 56 : 0;
        setCanvasPos({
          x: Math.max(0, Math.min(window.innerWidth - width, drag.x + ev.clientX - drag.startX)),
          y: Math.max(
            0,
            Math.min(window.innerHeight - bottomInset - height, drag.y + ev.clientY - drag.startY),
          ),
        });
      };
      const onUp = () => {
        canvasDragRef.current = null;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [canvasDimensions, canvasPos, isMobile],
  );
  const [chatImportError, setChatImportError] = useState<string | null>(null);
  const [chatSearch, setChatSearch] = useState('');
  const [swipeState, setSwipeState] = useState<ChatSwipe | null>(null);
  const [authorsNote, setAuthorsNote] = useState('');
  const [authorsNoteDepth, setAuthorsNoteDepth] = useState(4);
  const [systemPromptOverride, setSystemPromptOverride] = useState('');
  const [openBubbleMenuId, setOpenBubbleMenuId] = useState<string | null>(null);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [showComposerMenu, setShowComposerMenu] = useState(false);
  const [agentMode, setAgentMode] = useState(() => {
    try {
      return localStorage.getItem('openroom-agent-mode') === '1';
    } catch {
      return false;
    }
  });
  const agentModeRef = useRef(agentMode);
  agentModeRef.current = agentMode;
  useEffect(() => {
    if (!agentMode || !activeChatId) return;
    const source = new EventSource(
      `/api/pi/events?chatId=${encodeURIComponent(activeChatId)}&sessionPath=${encodeURIComponent(sessionPath)}`,
    );
    source.onmessage = (message) => {
      let event: Record<string, unknown>;
      try {
        event = JSON.parse(message.data) as Record<string, unknown>;
      } catch {
        return;
      }
      if (event.type === 'host_tool_call' && event.name === 'show_canvas') {
        try {
          openCanvasRef.current(parseCanvasArgs((event.args ?? {}) as Record<string, string>));
        } catch {
          // ignore malformed canvas payloads
        }
      }
    };
    return () => source.close();
  }, [agentMode, activeChatId, sessionPath]);
  const [composerMenuPos, setComposerMenuPos] = useState<{ left: number; bottom: number } | null>(
    null,
  );
  const composerMenuBtnRef = useRef<HTMLButtonElement>(null);
  const [showModelSwitcher, setShowModelSwitcher] = useState(false);
  const [modelSwitcherPos, setModelSwitcherPos] = useState<{ left: number; top: number } | null>(
    null,
  );
  const modelSwitchBtnRef = useRef<HTMLButtonElement>(null);
  const [modelSwitcherSearch, setModelSwitcherSearch] = useState('');
  const [modelsRegistry, setModelsRegistry] = useState<ModelsRegistryData>(() =>
    loadModelsRegistrySync(),
  );
  const [personaCollection, setPersonaCollection] = useState<PersonaCollection>(() =>
    loadPersonasSync(),
  );
  const [lorebookCollection, setLorebookCollection] = useState<LorebookCollection>(() =>
    loadLorebooksSync(),
  );
  const [compareTargets, setCompareTargets] = useState<
    Array<{ key: string; label: string; selection: ActiveModelSelection }>
  >([]);
  const [compareRun, setCompareRun] = useState<{
    prompt: string;
    results: Array<{
      key: string;
      label: string;
      modelId: string;
      backend?: string;
      status: 'running' | 'done' | 'error';
      content: string;
      reasoning?: string;
      error?: string;
      stats?: MessageStats;
    }>;
  } | null>(null);
  const turnMetaRef = useRef<{
    startedAt: number;
    promptTokens: number;
    modelId: string;
    modelLabel: string;
    backend?: string;
    completionMode: 'chat' | 'text';
    samplers?: Record<string, number | string>;
  } | null>(null);
  const [quickDiscovered, setQuickDiscovered] = useState<DiscoveredModelEntry[]>([]);
  const [quickModels, setQuickModels] = useState<string[]>([]);
  const [loadedModelIds, setLoadedModelIds] = useState<Set<string>>(() => new Set());
  const [quickModelsLoading, setQuickModelsLoading] = useState(false);
  const [quickModelsError, setQuickModelsError] = useState<string | null>(null);
  const [guidedModal, setGuidedModal] = useState<{
    mode: 'correction' | 'guided';
  } | null>(null);
  const [guidedInstruction, setGuidedInstruction] = useState('');
  const [showPromptsModal, setShowPromptsModal] = useState(false);
  const [immersionHeightDvh, setImmersionHeightDvh] = useState<number>(() => {
    try {
      const raw = Number(localStorage.getItem('openroom-mobile-immersion-h'));
      if (Number.isFinite(raw) && raw >= 26 && raw <= 86) return Math.round(raw);
    } catch {
      // ignore
    }
    return 52;
  });
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const pinnedToBottomRef = useRef(true);
  const handleMessagesScroll = useCallback(() => {
    const el = messagesContainerRef.current;
    if (!el) return;
    pinnedToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  }, []);
  const turnReplayActionsRef = useRef<ReplayAction[]>([]);
  const importInputRef = useRef<HTMLInputElement>(null);

  const [messages, setMessages] = useState<CharacterDisplayMessage[]>(() => {
    const cache = loadChatHistorySync(sessionPath);
    return (cache?.messages ?? []) as CharacterDisplayMessage[];
  });
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>(() => {
    const cache = loadChatHistorySync(sessionPath);
    return cache?.chatHistory ?? [];
  });
  const [input, setInput] = useState('');
  const [pendingImage, setPendingImage] = useState<string | null>(null);
  const chatImageInputRef = useRef<HTMLInputElement>(null);
  const attachImageFile = useCallback((file: File) => {
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      const img = new window.Image();
      img.onload = () => {
        const maxDim = 1600;
        if (img.width <= maxDim && img.height <= maxDim) {
          setPendingImage(dataUrl);
          return;
        }
        const scale = maxDim / Math.max(img.width, img.height);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          setPendingImage(canvas.toDataURL('image/jpeg', 0.88));
        } else {
          setPendingImage(dataUrl);
        }
      };
      img.onerror = () => setPendingImage(dataUrl);
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  }, []);
  const [loading, setLoading] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [streamingReasoning, setStreamingReasoning] = useState('');
  const [activeToolStatus, setActiveToolStatus] = useState<string | null>(null);
  const [videoProgress, setVideoProgress] = useState<{
    label: string;
    percent: number;
  } | null>(null);
  const activeJobIdRef = useRef<string | null>(null);
  const streamDetachRef = useRef<AbortController | null>(null);
  const activeChatIdRef = useRef<string | null>(null);
  activeChatIdRef.current = activeChatId;
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [editReasoningDraft, setEditReasoningDraft] = useState('');
  const bubbleSwipeRef = useRef<{
    msgId: string;
    startX: number;
    startY: number;
  } | null>(null);
  const [imageStatus, setImageStatus] = useState<{
    status: 'queued' | 'generating' | 'done' | 'error';
    prompt?: string;
    src?: string;
    error?: string;
  } | null>(null);
  const [expandedThinkingIds, setExpandedThinkingIds] = useState<Record<string, boolean>>({});
  const toggleThinkingBlock = useCallback((key: string) => {
    setExpandedThinkingIds((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);
  const [modelThinking, setModelThinking] = useState(() => {
    try {
      return localStorage.getItem('openroom-model-thinking') !== 'off';
    } catch {
      return true;
    }
  });
  const [showSettings, setShowSettings] = useState(false);
  const [showChatSettings, setShowChatSettings] = useState(false);
  const [showSamplersModal, setShowSamplersModal] = useState(false);
  const [showDesktopChatsSidebar, setShowDesktopChatsSidebar] = useState(false);
  const [openChatTabIds, setOpenChatTabIds] = useState<string[]>([]);
  const [config, setConfig] = useState<LLMConfig | null>(loadConfigSync);
  const [imageGenConfig, setImageGenConfig] = useState<ImageGenConfig | null>(
    loadImageGenConfigSync,
  );
  const [chatMode, setChatMode] = useState<ChatMode>(loadChatMode);

  // Suggested replies from latest assistant message
  const [suggestedReplies, setSuggestedReplies] = useState<string[]>([]);
  const [showModPanel, setShowModPanel] = useState(false);
  const [initialEditModId, setInitialEditModId] = useState<string | undefined>();
  const [currentEmotion, setCurrentEmotion] = useState<string | undefined>();

  useEffect(() => onChatModeChange(setChatMode), []);

  // Open mod editor when triggered from Shell (e.g. after card import mod generation)
  useEffect(() => {
    const handler = (e: Event) => {
      const modId = (e as CustomEvent<{ modId: string }>).detail?.modId;
      if (modId) {
        setInitialEditModId(modId);
        setShowModPanel(true);
      }
    };
    window.addEventListener('open-mod-editor', handler);
    return () => window.removeEventListener('open-mod-editor', handler);
  }, []);

  // Memories loaded for SP injection
  const [memories, setMemories] = useState<MemoryEntry[]>([]);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const chatHistoryRef = useRef(chatHistory);
  chatHistoryRef.current = chatHistory;
  const suggestedRepliesRef = useRef(suggestedReplies);
  suggestedRepliesRef.current = suggestedReplies;
  const configRef = useRef(config);
  configRef.current = config;
  const seedTokenRef = useRef(0);

  // Debounced save — strictly keyed to the currently loaded (sessionPath, chatId) pair
  // so switching characters can NEVER flush the previous character's messages into the new character.
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadedChatKeyRef = useRef<string | null>(null);
  const activateLoadedChat = useCallback((sp: string, chatId: string) => {
    loadedChatKeyRef.current = chatId ? `${sp}::${chatId}` : null;
    setActiveChatId(chatId);
    if (chatId) {
      setOpenChatTabIds((prev) => (prev.includes(chatId) ? prev : [...prev, chatId]));
    }
  }, []);

  const sessionPathRef = useRef(sessionPath);
  sessionPathRef.current = sessionPath;

  useEffect(() => {
    if (!activeChatId) return;
    if (activeJobIdRef.current) return;
    if (messages.length === 0 && chatHistory.length === 0) return;
    const targetSessionPath = sessionPath;
    const targetChatId = activeChatId;
    const expectedKey = `${targetSessionPath}::${targetChatId}`;
    if (loadedChatKeyRef.current !== expectedKey) return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      if (loadedChatKeyRef.current !== expectedKey) return;
      saveChatSnapshot(targetSessionPath, targetChatId, {
        version: 1,
        savedAt: Date.now(),
        messages: messagesRef.current as DisplayMessage[],
        chatHistory: chatHistoryRef.current,
        suggestedReplies: suggestedRepliesRef.current,
        swipe: swipeState ?? undefined,
      }).then((entry) => {
        if (entry && sessionPathRef.current === targetSessionPath) {
          setChatIndex((prev) => [entry, ...prev.filter((e) => e.id !== entry.id)]);
        }
      });
    }, 500);
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [sessionPath, messages, chatHistory, suggestedReplies, activeChatId, swipeState]);

  const generateOpeningReplies = useCallback(async (greeting: string, token: number) => {
    const cfg = configRef.current;
    if (!hasUsableLLMConfig(cfg)) return;
    try {
      const res = await chat(
        [
          {
            role: 'system',
            content:
              'Write exactly three short suggested replies a user could send next. Output one per line, no numbering, no quotes, 1-6 words each.',
          },
          { role: 'user', content: `Opening message:\n${greeting}` },
        ],
        [],
        cfg,
        undefined,
        { disableThinking: true },
      );
      const replies = (res.content ?? '')
        .split('\n')
        .map((line) =>
          line
            .replace(/^[\s\-*\d.)]+/, '')
            .replace(/^["']|["']$/g, '')
            .trim(),
        )
        .filter((line) => line.length > 0 && line.length <= 80)
        .slice(0, 3);
      if (seedTokenRef.current === token && messagesRef.current.length <= 1 && replies.length > 0) {
        setSuggestedReplies(replies);
      }
    } catch {
      // Suggestions are optional.
    }
  }, []);

  /** Seed greeting(s) from the character card, falling back to the mod prologue. */
  const seedPrologue = useCallback(() => {
    const token = ++seedTokenRef.current;
    const lines = getSeedGreetings(character, characterModEntry?.config.prologue);
    if (lines.length > 0) {
      const nextMsgs: CharacterDisplayMessage[] = [
        { id: 'prologue', role: 'assistant', content: lines[0] },
      ];
      const nextHist: ChatMessage[] = [{ role: 'assistant', content: lines[0] }];
      messagesRef.current = nextMsgs;
      chatHistoryRef.current = nextHist;
      setMessages(nextMsgs);
      setChatHistory(nextHist);
    } else {
      messagesRef.current = [];
      chatHistoryRef.current = [];
      setMessages([]);
      setChatHistory([]);
    }
    const hasCardGreeting = (character.greetings?.length ?? 0) > 0;
    const enabled = character.suggested_replies_enabled === true;
    const openingReplies = characterModEntry?.config.opening_rec_replies;
    setSuggestedReplies(
      enabled && !hasCardGreeting && openingReplies?.length
        ? openingReplies.map((r) => r.reply_text)
        : [],
    );
    if (enabled && hasCardGreeting && lines[0]) {
      void generateOpeningReplies(lines[0], token);
    }
    setSwipeState(lines.length > 1 ? { historyIndex: 0, index: 0, contents: lines } : null);
    setCurrentEmotion(undefined);
  }, [modCollection, character, generateOpeningReplies]);

  // Load the chat index + active chat when the session (character × mod) changes.
  useEffect(() => {
    let cancelled = false;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    streamDetachRef.current?.abort();
    abortRef.current?.abort();
    abortRef.current = null;
    actionQueueRef.current = [];
    processingRef.current = false;
    activeJobIdRef.current = null;
    setLoading(false);
    setStreamingText('');
    setStreamingReasoning('');
    setActiveToolStatus(null);
    loadedChatKeyRef.current = null;
    setActiveChatId('');
    messagesRef.current = [];
    chatHistoryRef.current = [];
    setMessages([]);
    setChatHistory([]);
    setSuggestedReplies([]);
    setMemories([]);
    setChatIndex([]);
    setOpenChatTabIds([]);
    setShowDesktopChatsSidebar(false);
    setSwipeState(null);
    pendingCanvasRef.current = null;
    seedTokenRef.current++;
    (async () => {
      const index = await ensureChatIndex(sessionPath);
      if (cancelled) return;
      setChatIndex(index);
      let stored: string | null = null;
      try {
        stored = localStorage.getItem(activeChatKey(sessionPath));
      } catch {
        // storage unavailable
      }
      const id = index.some((e) => e.id === stored) ? stored! : index[0]?.id;
      if (!id) {
        seedPrologue();
        return;
      }
      try {
        localStorage.setItem(activeChatKey(sessionPath), id);
      } catch {
        // storage unavailable
      }
      const data = await loadChatSnapshot(sessionPath, id);
      if (cancelled) return;
      if (!data || (data.messages.length === 0 && data.chatHistory.length === 0)) {
        seedPrologue();
        activateLoadedChat(sessionPath, id);
        return;
      }

      // Replace an untouched old mod prologue with the character's card greeting.
      const prologue = characterModEntry?.config.prologue;
      const greetingLines = getSeedGreetings(character, prologue);
      const untouched =
        data.messages.length === 1 &&
        data.chatHistory.length === 1 &&
        data.chatHistory[0].role === 'assistant';
      if (
        untouched &&
        greetingLines.length > 0 &&
        data.chatHistory[0].content === prologue &&
        data.chatHistory[0].content !== greetingLines[0]
      ) {
        seedPrologue();
        activateLoadedChat(sessionPath, id);
        return;
      }

      suppressNextNotifyRef.current = true;
      messagesRef.current = data.messages as CharacterDisplayMessage[];
      chatHistoryRef.current = data.chatHistory;
      setMessages(data.messages as CharacterDisplayMessage[]);
      setChatHistory(data.chatHistory);
      setSuggestedReplies(data.suggestedReplies ?? []);
      setSwipeState(data.swipe ?? null);
      setCurrentEmotion(undefined);
      activateLoadedChat(sessionPath, id);

      const activeJob = await fetchActiveJob({ kind: 'chat', sessionPath, chatId: id });
      if (!cancelled && activeJob && activeJob.status === 'running') {
        void attachToChatJobRef.current?.(activeJob.id, { chatId: id });
      }

      const hasCardGreeting = (character.greetings?.length ?? 0) > 0;
      const enabled = character.suggested_replies_enabled === true;
      const openingReplies = characterModEntry?.config.opening_rec_replies ?? [];
      const modReplies = openingReplies.map((r) => r.reply_text);
      const onlyModReplies =
        !data.suggestedReplies?.length ||
        data.suggestedReplies.every((r) => modReplies.includes(r));
      if (untouched && hasCardGreeting && onlyModReplies) {
        setSuggestedReplies([]);
        if (enabled && greetingLines[0]) {
          void generateOpeningReplies(greetingLines[0], seedTokenRef.current);
        }
      }
    })();
    // Load memories for SP injection (guarded against stale character switch)
    loadMemories(sessionPath).then((loaded) => {
      if (!cancelled) setMemories(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [
    sessionPath,
    modCollection,
    seedPrologue,
    character,
    generateOpeningReplies,
    activateLoadedChat,
  ]);

  // Load configs from file (async override).
  // Empty deps [] is intentional: configs (character collection, mod collection,
  // chat config, image-gen config) are loaded inside the effect and written to
  // state — they are not external dependencies that should trigger re-runs.
  useEffect(() => {
    loadConfig().then(async (fileConfig) => {
      if (!fileConfig) return;
      const synced = await syncSelectedModelWithRunning(fileConfig);
      setConfig(synced ?? fileConfig);
    });
    loadImageGenConfig().then((fileConfig) => {
      if (fileConfig) setImageGenConfig(fileConfig);
    });
    loadCharacterCollection().then((col) => {
      if (col) setCharCollection(col);
    });
    loadModCollection().then((col) => {
      if (col) setModCollection(col);
    });
  }, []);

  // Follow model selections made in the Backend or Settings apps.
  useEffect(() => {
    const handler = (event: Event) => {
      const next = (event as CustomEvent<LLMConfig>).detail;
      if (next) setConfig(next);
    };
    window.addEventListener(LLM_CONFIG_CHANGED_EVENT, handler);
    return () => window.removeEventListener(LLM_CONFIG_CHANGED_EVENT, handler);
  }, []);

  // Listen for mod collection changes from Shell (e.g. after mod generation)
  useEffect(() => {
    const handler = (e: Event) => {
      const col = (e as CustomEvent<ModCollection>).detail;
      if (col) setModCollection(col);
    };
    window.addEventListener('mod-collection-changed', handler);
    return () => window.removeEventListener('mod-collection-changed', handler);
  }, []);

  /** Reset entire session — clears chat, memories, app data, and mod state */
  const handleResetSession = useCallback(async () => {
    if (
      // eslint-disable-next-line no-alert -- one-time destructive-action guard
      !window.confirm(
        'Reset this session? This deletes the chat, memories, app data, and generated images for this character/mod. To keep images, use "Clear chat" instead.',
      )
    ) {
      return;
    }
    const sp = sessionPathRef.current;
    // Clear server-side session directory
    try {
      await fetch(`/api/session-reset?path=${encodeURIComponent(sp)}`, { method: 'DELETE' });
    } catch {
      // ignore
    }
    // Clear local state
    localStorage.removeItem(`openroom_chat_${sp.replace(/\//g, '_')}`);
    localStorage.removeItem(activeChatKey(sp));
    activateLoadedChat(sp, '');
    setChatIndex([]);
    setMessages([]);
    setChatHistory([]);
    setSuggestedReplies([]);
    setMemories([]);
    setMemories([]);
    setCurrentEmotion(undefined);

    // Close all open app windows
    closeAllWindows();

    // Reset mod state
    if (modManagerRef.current) {
      modManagerRef.current.reset();
      const mm = modManagerRef.current;
      setModCollection((prev) => {
        if (!characterModEntry) return prev;
        const updated = {
          ...prev,
          items: {
            ...prev.items,
            [characterModEntry.config.id]: {
              config: characterModEntry.config,
              state: mm.getState(),
            },
          },
        };
        saveModCollection(updated);
        return updated;
      });
    }

    // Re-seed prologue and opening replies
    seedPrologue();
    const chatIndexAfter = await ensureChatIndex(sp);
    setChatIndex(chatIndexAfter);
    if (chatIndexAfter[0]) {
      activateLoadedChat(sp, chatIndexAfter[0].id);
      try {
        localStorage.setItem(activeChatKey(sp), chatIndexAfter[0].id);
      } catch {
        // storage unavailable
      }
    }

    // Re-seed meta files
    await seedMetaFiles();
  }, [modCollection, seedPrologue]);

  // Persist immersion height and broadcast character emotion for animated background mode
  useEffect(() => {
    try {
      localStorage.setItem('openroom-mobile-immersion-h', String(immersionHeightDvh));
    } catch {
      // ignore
    }
  }, [immersionHeightDvh]);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('openroom-character-emotion', { detail: { emotion: currentEmotion } }),
    );
  }, [currentEmotion]);

  // Listen for desktop swipe-up (maximize regular chat) and above-chat vertical drag (immersion)
  useEffect(() => {
    if (!isMobile) return undefined;
    const onSwipeUp = () => {
      onMobileCollapsedChange?.(false);
      setMobileChatFull(true);
      setMobileChatHeight(93);
    };
    const onImmersionDelta = (e: Event) => {
      const deltaPx = (e as CustomEvent<{ deltaPx?: number }>).detail?.deltaPx ?? 0;
      if (!deltaPx) return;
      if (mobileCollapsed && deltaPx > 8) {
        onMobileCollapsedChange?.(false);
      }
      setImmersionHeightDvh((prev) => {
        const next = prev + (deltaPx / Math.max(300, window.innerHeight)) * 100;
        if (next < 18) {
          onMobileCollapsedChange?.(true);
          return 48;
        }
        return Math.max(26, Math.min(86, next));
      });
    };
    window.addEventListener('openroom-mobile-swipe-up-chat', onSwipeUp);
    window.addEventListener('openroom-immersion-drag-delta', onImmersionDelta);
    return () => {
      window.removeEventListener('openroom-mobile-swipe-up-chat', onSwipeUp);
      window.removeEventListener('openroom-immersion-drag-delta', onImmersionDelta);
    };
  }, [isMobile, mobileCollapsed, onMobileCollapsedChange]);

  // Follow streaming output only while the reader is pinned to the bottom.
  // The previous distance heuristic pulled the chat down on every token and again
  // when a reply finished, which fought manual scrolling and short conversations.
  useEffect(() => {
    if (!pinnedToBottomRef.current || mobileDragPx !== null) return;
    const el = messagesContainerRef.current;
    if (!el) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    el.scrollTop = el.scrollHeight;
  }, [messages, loading, streamingText, streamingReasoning, videoProgress, mobileDragPx]);

  // Keep chat anchored to the latest message whenever chat opens/expands or mode/chat switches
  useEffect(() => {
    if (!visible || mobileCollapsed) return;
    const raf = window.requestAnimationFrame(() => {
      const el = messagesContainerRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
    return () => window.cancelAnimationFrame(raf);
  }, [visible, mobileCollapsed, immersion, activeChatId]);

  const handleExportChat = useCallback(() => {
    try {
      const payload = {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        character,
        messages,
        chatHistory,
        suggestedReplies,
        swipe: swipeState ?? undefined,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${character.character_name.replace(/[^a-z0-9_-]+/gi, '-')}-${Date.now()}.openroom.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      logger.error('ChatPanel', 'Export failed:', err);
    }
  }, [character, messages, chatHistory, suggestedReplies, swipeState]);

  const currentSnapshot = useCallback(
    (): ChatHistoryData => ({
      version: 1,
      savedAt: Date.now(),
      messages: messages as DisplayMessage[],
      chatHistory,
      suggestedReplies,
      swipe: swipeState ?? undefined,
      ...(authorsNote.trim() ? { authorsNote, authorsNoteDepth } : {}),
      ...(systemPromptOverride.trim() ? { systemPromptOverride } : {}),
    }),
    [
      messages,
      chatHistory,
      suggestedReplies,
      swipeState,
      authorsNote,
      authorsNoteDepth,
      systemPromptOverride,
    ],
  );

  const persistCurrentChat = useCallback(async () => {
    if (!activeChatId) return;
    if (loadedChatKeyRef.current !== `${sessionPath}::${activeChatId}`) return;
    const entry = await saveChatSnapshot(sessionPath, activeChatId, currentSnapshot());
    if (entry) setChatIndex((prev) => [entry, ...prev.filter((e) => e.id !== entry.id)]);
  }, [activeChatId, sessionPath, currentSnapshot]);

  const applySnapshot = useCallback((data: ChatHistoryData) => {
    suppressNextNotifyRef.current = true;
    messagesRef.current = data.messages as CharacterDisplayMessage[];
    chatHistoryRef.current = data.chatHistory;
    setMessages(data.messages as CharacterDisplayMessage[]);
    setChatHistory(data.chatHistory);
    setSuggestedReplies(data.suggestedReplies ?? []);
    setSwipeState(data.swipe ?? null);
    setAuthorsNote(data.authorsNote ?? '');
    setAuthorsNoteDepth(
      typeof data.authorsNoteDepth === 'number' && Number.isFinite(data.authorsNoteDepth)
        ? Math.max(0, Math.min(50, Math.round(data.authorsNoteDepth)))
        : 4,
    );
    setSystemPromptOverride(data.systemPromptOverride ?? '');
    setCurrentEmotion(undefined);
  }, []);

  const buildSeedChat = useCallback((): ChatHistoryData => {
    const lines = getSeedGreetings(character, characterModEntry?.config.prologue);
    const seedMessages =
      lines.length > 0 ? [{ id: 'prologue', role: 'assistant' as const, content: lines[0] }] : [];
    const replies =
      (character.greetings?.length ?? 0) > 0
        ? []
        : (characterModEntry?.config.opening_rec_replies?.map((r) => r.reply_text) ?? []);
    return {
      version: 1,
      savedAt: Date.now(),
      messages: seedMessages,
      chatHistory: lines.length > 0 ? [{ role: 'assistant' as const, content: lines[0] }] : [],
      suggestedReplies: replies,
      swipe: lines.length > 1 ? { historyIndex: 0, index: 0, contents: lines } : undefined,
    };
  }, [modCollection, character]);

  const openChat = useCallback(
    async (id: string) => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      streamDetachRef.current?.abort();
      abortRef.current?.abort();
      abortRef.current = null;
      actionQueueRef.current = [];
      processingRef.current = false;
      activeJobIdRef.current = null;
      setLoading(false);
      setStreamingText('');
      setStreamingReasoning('');
      setActiveToolStatus(null);
      const targetSession = sessionPath;
      const data = await loadChatSnapshot(targetSession, id);
      if (sessionPathRef.current !== targetSession) return;
      try {
        localStorage.setItem(activeChatKey(targetSession), id);
      } catch {
        // storage unavailable
      }
      if (!data || (data.messages.length === 0 && data.chatHistory.length === 0)) {
        seedPrologue();
        activateLoadedChat(targetSession, id);
        return;
      }
      applySnapshot(data);
      activateLoadedChat(targetSession, id);
      const activeJob = await fetchActiveJob({
        kind: 'chat',
        sessionPath: targetSession,
        chatId: id,
      });
      if (sessionPathRef.current === targetSession && activeJob && activeJob.status === 'running') {
        void attachToChatJobRef.current?.(activeJob.id, { chatId: id });
      }
    },
    [sessionPath, seedPrologue, applySnapshot, activateLoadedChat],
  );

  const handleNewChat = useCallback(async () => {
    if (loading) return;
    await persistCurrentChat();
    const data = buildSeedChat();
    const id = newChatId();
    await saveChatSnapshot(sessionPath, id, data, 'New Chat');
    applySnapshot(data);
    activateLoadedChat(sessionPath, id);
    try {
      localStorage.setItem(activeChatKey(sessionPath), id);
    } catch {
      // storage unavailable
    }
    setChatIndex(await loadChatIndex(sessionPath));
    setShowChatList(false);
    const token = ++seedTokenRef.current;
    if (character.suggested_replies_enabled === true && (character.greetings?.length ?? 0) > 0) {
      const greeting = getSeedGreetings(character, characterModEntry?.config.prologue)[0];
      if (greeting) void generateOpeningReplies(greeting, token);
    }
  }, [
    loading,
    persistCurrentChat,
    buildSeedChat,
    sessionPath,
    applySnapshot,
    activateLoadedChat,
    character,
    modCollection,
    generateOpeningReplies,
  ]);

  const handleSwitchChat = useCallback(
    async (id: string) => {
      if (loading) return;
      if (id === activeChatId) {
        setShowChatList(false);
        return;
      }
      await persistCurrentChat();
      await openChat(id);
      setShowChatList(false);
    },
    [loading, activeChatId, persistCurrentChat, openChat],
  );

  const handleRenameChat = useCallback(
    async (entry: ChatEntry) => {
      if (loading) return;
      // eslint-disable-next-line no-alert -- inline rename dialog
      const title = window.prompt('Chat title', entry.title);
      if (!title?.trim()) return;
      await renameChat(sessionPath, entry.id, title);
      setChatIndex(await loadChatIndex(sessionPath));
    },
    [loading, sessionPath],
  );

  const handleDeleteChat = useCallback(
    async (entry: ChatEntry) => {
      if (loading) return;
      // eslint-disable-next-line no-alert -- destructive-action guard
      if (!window.confirm(`Delete "${entry.title}"?`)) return;
      await deleteChatSnapshot(sessionPath, entry.id);
      const index = await loadChatIndex(sessionPath);
      setChatIndex(index);
      if (entry.id !== activeChatId) return;
      activateLoadedChat(sessionPath, '');
      if (index[0]) {
        await openChat(index[0].id);
        return;
      }
      const data = buildSeedChat();
      const id = newChatId();
      await saveChatSnapshot(sessionPath, id, data, 'New Chat');
      applySnapshot(data);
      activateLoadedChat(sessionPath, id);
      try {
        localStorage.setItem(activeChatKey(sessionPath), id);
      } catch {
        // storage unavailable
      }
      setChatIndex(await loadChatIndex(sessionPath));
    },
    [
      loading,
      sessionPath,
      activeChatId,
      openChat,
      buildSeedChat,
      applySnapshot,
      activateLoadedChat,
    ],
  );

  const handleExportChatEntry = useCallback(
    async (entry: ChatEntry) => {
      const data = await loadChatSnapshot(sessionPath, entry.id);
      if (!data) return;
      const payload = {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        chatId: entry.id,
        title: entry.title,
        ...data,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${entry.title.replace(/[^a-z0-9_-]+/gi, '-')}-${Date.now()}.openroom.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    },
    [sessionPath],
  );

  const handleImportChat = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      if (loading) return;
      const file = e.target.files?.[0];
      if (!file) return;
      e.target.value = '';
      setChatImportError(null);
      try {
        const parsed = JSON.parse(await file.text());
        const data: ChatHistoryData = parsed?.data ?? parsed;
        if (!Array.isArray(data?.messages) || !Array.isArray(data?.chatHistory)) {
          throw new Error('Not an Open Goon chat export.');
        }
        await persistCurrentChat();
        const snapshot: ChatHistoryData = {
          version: 1,
          savedAt: Date.now(),
          messages: data.messages,
          chatHistory: data.chatHistory,
          suggestedReplies: data.suggestedReplies ?? [],
          swipe: data.swipe,
        };
        const id = newChatId();
        const title = String(parsed?.title || file.name.replace(/\.json$/i, '') || 'Imported Chat');
        await saveChatSnapshot(sessionPath, id, snapshot, title);
        applySnapshot(snapshot);
        activateLoadedChat(sessionPath, id);
        try {
          localStorage.setItem(activeChatKey(sessionPath), id);
        } catch {
          // storage unavailable
        }
        setChatIndex(await loadChatIndex(sessionPath));
        setShowChatList(false);
      } catch (err) {
        setChatImportError(err instanceof Error ? err.message : 'Import failed');
      }
    },
    [loading, persistCurrentChat, sessionPath, applySnapshot],
  );

  const updateActiveCharacter = useCallback((patch: Partial<CharacterConfig>) => {
    setCharCollection((prev) => {
      const active = prev.items[prev.activeId];
      if (!active) return prev;
      const updated = {
        ...prev,
        items: { ...prev.items, [active.id]: { ...active, ...patch } },
      };
      saveCharacterCollection(updated);
      return updated;
    });
  }, []);

  const [chatInputFocused, setChatInputFocused] = useState(false);
  const [mobileViewport, setMobileViewport] = useState<{
    height: number;
    offsetTop: number;
    keyboardOpen: boolean;
    baselineHeight: number;
  } | null>(null);
  const [mobileUnread, setMobileUnread] = useState(false);
  const [mobileToast, setMobileToast] = useState<{
    id: string;
    characterName: string;
    text: string;
  } | null>(null);
  const mobileToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastNotifiedAssistantIdRef = useRef<string | null>(null);
  const suppressNextNotifyRef = useRef(true);
  const chatInputRef = useRef<HTMLTextAreaElement>(null);

  // Desktop floating/resizable chat state
  const DESKTOP_CHAT_WIDTH_KEY = 'openroom-desktop-chat-width';
  const [desktopWidth, setDesktopWidth] = useState<number | null>(() => {
    try {
      const raw = localStorage.getItem(DESKTOP_CHAT_WIDTH_KEY);
      const n = raw ? Number(raw) : NaN;
      return Number.isFinite(n) && n >= 300 && n <= 900 ? n : null;
    } catch {
      return null;
    }
  });
  const [desktopFloat, setDesktopFloat] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [desktopSnapPreview, setDesktopSnapPreview] = useState(false);

  useEffect(() => {
    if (!isMobile) {
      setMobileViewport(null);
      setChatInputFocused(false);
      return undefined;
    }
    const vv = window.visualViewport;
    let lastWidth = window.innerWidth;
    let baselineHeight = Math.max(window.innerHeight, vv?.height ?? window.innerHeight);
    let wasShrunk = false;
    const update = () => {
      const h = vv ? vv.height : window.innerHeight;
      const offsetTop = vv ? vv.offsetTop : 0;
      const w = window.innerWidth;
      if (Math.abs(w - lastWidth) > 40) {
        lastWidth = w;
        baselineHeight = Math.max(window.innerHeight, h);
        wasShrunk = false;
      }
      if (h > baselineHeight) baselineHeight = h;
      const shrunk = baselineHeight - h > 110;
      if (shrunk) {
        wasShrunk = true;
      } else if (wasShrunk && h >= baselineHeight - 60) {
        wasShrunk = false;
        setChatInputFocused(false);
      }
      const keyboardOpen = shrunk;
      if (!keyboardOpen && (window.scrollY !== 0 || offsetTop !== 0)) {
        window.scrollTo(0, 0);
      }
      setMobileViewport({
        height: Math.round(h),
        offsetTop: Math.round(offsetTop),
        keyboardOpen,
        baselineHeight: Math.round(baselineHeight),
      });
    };
    update();
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      window.dispatchEvent(
        new CustomEvent('openroom-mobile-keyboard', { detail: { open: false } }),
      );
    };
  }, [isMobile]);

  const mobileKeyboardActive = isMobile && (!!mobileViewport?.keyboardOpen || chatInputFocused);
  const isMobileCollapsed = isMobile && mobileCollapsed && !mobileKeyboardActive;

  // Clear mobile unread & toast as soon as user expands chat.
  useEffect(() => {
    if (!isMobileCollapsed) {
      setMobileUnread(false);
      setMobileToast(null);
    }
  }, [isMobileCollapsed]);

  // Broadcast live typing activity to Shell (for desktop dock morphing).
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('openroom-chat-activity', {
        detail: { generating: loading, characterName: character.character_name },
      }),
    );
  }, [loading, character.character_name]);

  // Auto-expand chat textarea as the user types (up to ~6 lines)
  useEffect(() => {
    const el = chatInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(168, Math.max(38, el.scrollHeight))}px`;
  }, [input]);

  // Detect genuinely new assistant messages and emit notifications for mobile toast & desktop dock.
  useEffect(() => {
    const lastAssistant = [...messages]
      .reverse()
      .find((m) => m.role === 'assistant' && m.content?.trim());
    if (suppressNextNotifyRef.current) {
      suppressNextNotifyRef.current = false;
      lastNotifiedAssistantIdRef.current = lastAssistant?.id ?? null;
      return;
    }
    if (!lastAssistant || lastAssistant.id === lastNotifiedAssistantIdRef.current) return;
    lastNotifiedAssistantIdRef.current = lastAssistant.id;
    // Ignore seeded prologue greeting
    if (lastAssistant.id === 'prologue') return;

    const cleanText = lastAssistant.content.trim();
    window.dispatchEvent(
      new CustomEvent('openroom-chat-notify', {
        detail: {
          id: lastAssistant.id,
          characterName: character.character_name,
          text: cleanText,
        },
      }),
    );
    if (isMobile && isMobileCollapsed) {
      setMobileUnread(true);
      setMobileToast({
        id: lastAssistant.id,
        characterName: character.character_name,
        text: cleanText,
      });
      if (mobileToastTimerRef.current) clearTimeout(mobileToastTimerRef.current);
      mobileToastTimerRef.current = setTimeout(() => {
        setMobileToast(null);
      }, 7500);
    }
  }, [messages, character.character_name, isMobile, isMobileCollapsed]);

  useEffect(
    () => () => {
      if (mobileToastTimerRef.current) clearTimeout(mobileToastTimerRef.current);
    },
    [],
  );

  // Persist custom desktop chat width and inform Shell (for dock & tiling layout).
  const defaultDesktopWidth =
    character.avatar_mode === 'card' || !!character.live2d_model_id ? 360 : 600;
  const effectiveDesktopWidth = desktopFloat
    ? desktopFloat.width
    : (desktopWidth ?? defaultDesktopWidth);

  useEffect(() => {
    if (isMobile) return;
    try {
      if (desktopWidth === null) localStorage.removeItem(DESKTOP_CHAT_WIDTH_KEY);
      else localStorage.setItem(DESKTOP_CHAT_WIDTH_KEY, String(Math.round(desktopWidth)));
    } catch {
      // ignore
    }
  }, [isMobile, desktopWidth]);

  useEffect(() => {
    if (isMobile) return;
    window.dispatchEvent(
      new CustomEvent('openroom-desktop-chat-layout', {
        detail: {
          open: visible,
          docked: !desktopFloat,
          width: effectiveDesktopWidth,
        },
      }),
    );
  }, [isMobile, visible, desktopFloat, effectiveDesktopWidth]);

  const handleDesktopResizeStart = useCallback(
    (e: React.PointerEvent) => {
      if (isMobile) return;
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startW = panelRef.current?.getBoundingClientRect().width ?? effectiveDesktopWidth;
      const startLeft = desktopFloat?.x ?? window.innerWidth - 12 - startW;
      const minW = 300;
      const maxW = Math.min(860, Math.round(window.innerWidth * 0.72));

      const onMove = (ev: PointerEvent) => {
        const dx = startX - ev.clientX; // dragging left edge left increases width
        const nextW = Math.max(minW, Math.min(maxW, Math.round(startW + dx)));
        if (desktopFloat) {
          const rightEdge = startLeft + startW;
          setDesktopFloat({
            ...desktopFloat,
            x: Math.max(12, rightEdge - nextW),
            width: nextW,
          });
        } else {
          setDesktopWidth(nextW);
        }
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [isMobile, effectiveDesktopWidth, desktopFloat],
  );

  const handleDesktopHeaderDragStart = useCallback(
    (e: React.PointerEvent) => {
      if (isMobile) return;
      if ((e.target as HTMLElement).closest('button')) return;
      e.preventDefault();
      onFocus?.();
      const rect = panelRef.current?.getBoundingClientRect();
      if (!rect) return;
      const startX = e.clientX;
      const startY = e.clientY;
      const origX = rect.left;
      const origY = rect.top;
      const origW = rect.width;
      const origH = rect.height;
      let moved = false;
      let snapping = false;

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!moved && Math.hypot(dx, dy) < 6) return;
        moved = true;
        const nextX = Math.max(8, Math.min(window.innerWidth - origW - 8, origX + dx));
        const nextY = Math.max(8, Math.min(window.innerHeight - 120, origY + dy));
        const nextH = Math.min(origH, window.innerHeight - 96);
        const nearRight = nextX + origW >= window.innerWidth - 48;
        snapping = nearRight;
        setDesktopSnapPreview(nearRight);
        setDesktopFloat({
          x: Math.round(nextX),
          y: Math.round(nextY),
          width: Math.round(origW),
          height: Math.round(nextH),
        });
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        setDesktopSnapPreview(false);
        if (moved && snapping) {
          // Snap back to default right-docked position and default width
          setDesktopFloat(null);
          setDesktopWidth(null);
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [isMobile, onFocus],
  );

  useEffect(() => {
    if (!isMobile) return;
    window.dispatchEvent(
      new CustomEvent('openroom-mobile-keyboard', {
        detail: { open: mobileKeyboardActive, fromChat: chatInputFocused },
      }),
    );
  }, [isMobile, mobileKeyboardActive, chatInputFocused]);

  useEffect(() => {
    if (isMobile) {
      document.documentElement.style.setProperty(
        '--mobile-chat-h',
        mobileChatFull ? 'calc(100dvh - 34px)' : `${mobileChatHeight}dvh`,
      );
    } else {
      document.documentElement.style.removeProperty('--mobile-chat-h');
    }
  }, [isMobile, mobileChatHeight, mobileChatFull]);

  // Split-screen sync: raise/lower the bottom edge of open mobile app windows
  // as the chat bar is dragged or parked at partial height.
  useEffect(() => {
    if (!isMobile) {
      document.documentElement.style.removeProperty('--mobile-chat-bottom-inset');
      return;
    }
    let insetValue = '54px';
    if (mobileDragPx !== null) {
      const maxInset = Math.max(54, window.innerHeight - 120);
      const clamped = Math.min(maxInset, Math.max(54, Math.round(mobileDragPx) + 34));
      insetValue = `${clamped}px`;
    } else if (!isMobileCollapsed && !mobileChatFull) {
      insetValue = `calc(${mobileChatHeight}dvh + 34px)`;
    }
    document.documentElement.style.setProperty('--mobile-chat-bottom-inset', insetValue);
  }, [isMobile, isMobileCollapsed, mobileDragPx, mobileChatFull, mobileChatHeight]);

  useEffect(() => {
    if (!isMobile) return;
    try {
      localStorage.setItem(
        MOBILE_CHAT_SIZE_KEY,
        JSON.stringify({ full: mobileChatFull, height: mobileChatHeight }),
      );
    } catch {
      // storage unavailable
    }
  }, [isMobile, mobileChatFull, mobileChatHeight]);

  const handleChatDragStart = useCallback(
    (e: React.PointerEvent) => {
      if (!isMobile) return;
      e.preventDefault();
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      const startY = e.clientY;
      const collapsedPx = Math.max(22, headerRef.current?.getBoundingClientRect().height ?? 22);
      const maxPx = Math.max(collapsedPx + 80, window.innerHeight - 34);
      const startPx =
        panelRef.current?.getBoundingClientRect().height ??
        (isMobileCollapsed
          ? collapsedPx
          : mobileChatFull
            ? maxPx
            : (mobileChatHeight / 100) * window.innerHeight);
      const msgBox = messagesContainerRef.current;
      const distFromBottom = msgBox
        ? Math.max(0, msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight)
        : 0;
      const anchorMessagesToBottom = () => {
        if (!msgBox) return;
        requestAnimationFrame(() => {
          msgBox.scrollTop = Math.max(
            0,
            msgBox.scrollHeight - msgBox.clientHeight - distFromBottom,
          );
        });
      };
      let moved = false;
      let lastPx = startPx;
      let lastY = startY;
      const samples: Array<{ y: number; t: number }> = [{ y: startY, t: performance.now() }];

      const onMove = (ev: PointerEvent) => {
        const now = performance.now();
        lastY = ev.clientY;
        samples.push({ y: ev.clientY, t: now });
        while (samples.length > 2 && now - samples[0].t > 95) {
          samples.shift();
        }
        const dy = startY - ev.clientY;
        if (!moved && Math.abs(dy) >= 6) {
          moved = true;
        }
        if (!moved) return;
        const nextPx = Math.max(collapsedPx, Math.min(maxPx, startPx + dy));
        lastPx = nextPx;
        setMobileDragPx(nextPx);
        anchorMessagesToBottom();
        if (nextPx > collapsedPx + 12) {
          onMobileCollapsedChange?.(false);
        }
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        setMobileDragPx(null);
        anchorMessagesToBottom();
        if (!moved) {
          onMobileCollapsedChange?.(!isMobileCollapsed);
          return;
        }
        const first = samples[0];
        const last = samples[samples.length - 1];
        const dt = Math.max(1, last.t - first.t);
        const vy = (last.y - first.y) / dt; // negative = flick up, positive = flick down
        const totalDy = startY - lastY; // positive = dragged up, negative = dragged down

        if (vy < -0.45 && totalDy >= 22) {
          // Light flick up from collapsed -> stop at minimum partial height (~34%);
          // longer swipe past minimum height (or a second flick from partial) -> maximize.
          const minPartialPx = Math.max(200, Math.round(window.innerHeight * 0.34));
          onMobileCollapsedChange?.(false);
          if (isMobileCollapsed && lastPx <= minPartialPx) {
            setMobileChatFull(false);
            setMobileChatHeight(34);
          } else {
            setMobileChatFull(true);
            setMobileChatHeight(93);
          }
          return;
        }
        if (vy > 0.45 && totalDy <= -22) {
          // Two-stage flick down: from full-screen -> low chat height (34dvh);
          // from low/partial height -> collapse to docked bar.
          if (mobileChatFull) {
            onMobileCollapsedChange?.(false);
            setMobileChatFull(false);
            setMobileChatHeight(34);
          } else {
            onMobileCollapsedChange?.(true);
          }
          return;
        }

        const finalPct = (lastPx / window.innerHeight) * 100;
        if (lastPx <= collapsedPx + 40 || finalPct < 16) {
          onMobileCollapsedChange?.(true);
        } else if (lastPx >= maxPx - 36 || finalPct >= 86) {
          onMobileCollapsedChange?.(false);
          setMobileChatFull(true);
          setMobileChatHeight(93);
        } else {
          onMobileCollapsedChange?.(false);
          setMobileChatFull(false);
          setMobileChatHeight(Math.max(20, Math.min(78, Math.round(finalPct))));
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [isMobile, isMobileCollapsed, mobileChatHeight, mobileChatFull, onMobileCollapsedChange],
  );

  const handleHeaderPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (!isMobile) return;
      if ((e.target as HTMLElement).closest('button')) return;
      handleChatDragStart(e);
    },
    [isMobile, handleChatDragStart],
  );

  const addMessage = useCallback((msg: CharacterDisplayMessage) => {
    const canvasPayload = msg.role === 'assistant' ? pendingCanvasRef.current : null;
    setMessages((prev) => [...prev, canvasPayload ? { ...msg, canvas: canvasPayload } : msg]);
    if (msg.role === 'assistant') {
      lastAttachedCanvasRef.current = canvasPayload;
      pendingCanvasRef.current = null;
    }
  }, []);

  const imageGenConfigRef = useRef(imageGenConfig);
  imageGenConfigRef.current = imageGenConfig;
  const modManagerRef = useRef(modManager);
  modManagerRef.current = modManager;
  const characterRef = useRef(character);
  characterRef.current = character;
  const memoriesRef = useRef(memories);
  memoriesRef.current = memories;
  const chatModeRef = useRef(chatMode);
  chatModeRef.current = chatMode;
  const modelThinkingRef = useRef(modelThinking);
  modelThinkingRef.current = modelThinking;

  // User action queue
  const actionQueueRef = useRef<string[]>([]);
  const lastSandboxEventRef = useRef<{ key: string; at: number } | null>(null);
  const processingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const hardStopRef = useRef(false);

  const processActionQueue = useCallback(async () => {
    if (processingRef.current) return;
    if (hardStopRef.current) {
      actionQueueRef.current = [];
      return;
    }
    processingRef.current = true;

    while (actionQueueRef.current.length > 0) {
      const startSession = sessionPathRef.current;
      const actionMsg = actionQueueRef.current.shift()!;
      const cfg = configRef.current;
      if (!hasUsableLLMConfig(cfg)) break;

      const newHistory: ChatMessage[] = [
        ...chatHistoryRef.current,
        { role: 'user', content: actionMsg },
      ];
      const controller = new AbortController();
      abortRef.current = controller;
      chatHistoryRef.current = newHistory;
      setChatHistory(newHistory);
      setLoading(true);
      try {
        await runConversation(newHistory, cfg, controller.signal);
      } catch (err) {
        if (!controller.signal.aborted) {
          logger.error('ChatPanel', 'User action error:', err);
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        if (sessionPathRef.current === startSession) {
          setLoading(false);
        }
      }
      if (controller.signal.aborted || sessionPathRef.current !== startSession) {
        actionQueueRef.current = [];
        break;
      }
    }
    processingRef.current = false;
  }, []);

  // Listen for user actions from apps
  useEffect(() => {
    const unsubscribe = onUserAction((event: unknown) => {
      const cfg = configRef.current;
      if (!hasUsableLLMConfig(cfg)) return;

      const evt = event as {
        app_action?: {
          app_id: number;
          action_type: string;
          params?: Record<string, string>;
          trigger_by?: number;
        };
        action_result?: string;
      };
      logger.info('ChatPanel', 'onUserAction received:', evt);
      if (evt.action_result !== undefined) return;
      const action = evt.app_action;
      if (!action) return;
      if (action.trigger_by === 2) return;
      if (!chatModeAllowsUserAction(chatModeRef.current, action.app_id)) return;

      const app = APP_REGISTRY.find((a) => a.appId === action.app_id);
      if (!app) return;

      const actionMsg = `[User performed action in ${app.displayName} (appName: ${app.appName})] action_type: ${action.action_type}, params: ${JSON.stringify(action.params || {})}`;
      actionQueueRef.current.push(actionMsg);
      processActionQueue();
    });
    return unsubscribe;
  }, [processActionQueue]);

  // Live events from sandboxed HTML apps (Reactive mode).
  useEffect(() => {
    const handler = (e: Event) => {
      if (!chatModeAllowsUserAction(chatModeRef.current)) return;
      const detail = (e as CustomEvent).detail as {
        appId?: number;
        event?: string;
        payload?: unknown;
      };
      if (!detail?.event) return;
      const key = `${detail.appId}:${detail.event}:${JSON.stringify(detail.payload ?? {})}`;
      const now = Date.now();
      if (
        lastSandboxEventRef.current &&
        lastSandboxEventRef.current.key === key &&
        now - lastSandboxEventRef.current.at < 1200
      ) {
        return;
      }
      lastSandboxEventRef.current = { key, at: now };
      actionQueueRef.current.push(
        `[User action in HTML app ${detail.appId}] event: ${detail.event}, payload: ${JSON.stringify(detail.payload ?? {})}`,
      );
      processActionQueue();
    };
    window.addEventListener('openroom-sandbox-event', handler);
    return () => window.removeEventListener('openroom-sandbox-event', handler);
  }, [processActionQueue]);

  // Interactions inside a canvas (buttons/forms) are surfaced to the model.
  useEffect(() => {
    const handler = (e: MessageEvent) => {
      if (e.source !== canvasIframeRef.current?.contentWindow) return;
      const data = e.data as { type?: string; event?: string; payload?: unknown } | null;
      if (!data || data.type !== 'openroom:emit' || !data.event) return;
      actionQueueRef.current.push(
        `[Canvas interaction] event: ${data.event}, payload: ${JSON.stringify(data.payload ?? {})}`,
      );
      processActionQueue();
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [processActionQueue]);

  // Send message
  // Active user persona (per-character lock or global default)
  const activePersona = useMemo(
    () => getActivePersona(personaCollection, character.id),
    [personaCollection, character.id],
  );

  // Load & subscribe to Personas and Lorebooks
  useEffect(() => {
    void loadPersonas().then(setPersonaCollection);
    void loadLorebooks().then(setLorebookCollection);
    const onPersona = (e: Event) => {
      const next = (e as CustomEvent<PersonaCollection>).detail;
      if (next) setPersonaCollection(next);
    };
    const onLore = (e: Event) => {
      const next = (e as CustomEvent<LorebookCollection>).detail;
      if (next) setLorebookCollection(next);
    };
    window.addEventListener(PERSONAS_CHANGED_EVENT, onPersona);
    window.addEventListener(LOREBOOKS_CHANGED_EVENT, onLore);
    return () => {
      window.removeEventListener(PERSONAS_CHANGED_EVENT, onPersona);
      window.removeEventListener(LOREBOOKS_CHANGED_EVENT, onLore);
    };
  }, []);

  // Allow external Chats Manager app to switch active chat/branch
  useEffect(() => {
    const onSelectChat = (e: Event) => {
      const chatId = (e as CustomEvent<{ chatId?: string }>).detail?.chatId;
      if (!chatId) return;
      const sp = sessionPathRef.current;
      void loadChatSnapshot(sp, chatId).then((snap) => {
        if (!snap || sessionPathRef.current !== sp) return;
        applySnapshot(snap);
        activateLoadedChat(sp, chatId);
        try {
          localStorage.setItem(activeChatKey(sp), chatId);
        } catch {
          // ignore
        }
      });
    };
    window.addEventListener('openroom-select-chat', onSelectChat);
    return () => window.removeEventListener('openroom-select-chat', onSelectChat);
  }, [applySnapshot, activateLoadedChat]);

  // Helper to toggle a model in/out of Multi-Model Compare
  const toggleCompareTarget = useCallback(
    (item: { key: string; label: string; selection: ActiveModelSelection }) => {
      setCompareTargets((prev) =>
        prev.some((t) => t.key === item.key)
          ? prev.filter((t) => t.key !== item.key)
          : [...prev, item].slice(0, 4),
      );
    },
    [],
  );

  const handlePickCompareWinner = useCallback(
    (winnerIndex: number) => {
      if (!compareRun) return;
      const doneItems = compareRun.results.filter((r) => r.status === 'done' && r.content);
      const winner = compareRun.results[winnerIndex];
      if (!winner || winner.status !== 'done') return;

      const msg: CharacterDisplayMessage = {
        id: String(Date.now()),
        role: 'assistant',
        content: winner.content,
        reasoning: winner.reasoning,
        modelId: winner.modelId,
        stats: winner.stats,
      };
      const nextHistory: ChatMessage[] = [
        ...chatHistoryRef.current,
        { role: 'assistant', content: winner.content },
      ];
      setMessages((prev) => [...prev, msg]);
      setChatHistory(nextHistory);
      if (doneItems.length > 1) {
        const winIdxInDone = Math.max(
          0,
          doneItems.findIndex((d) => d.key === winner.key),
        );
        setSwipeState({
          historyIndex: nextHistory.length - 1,
          index: winIdxInDone,
          contents: doneItems.map((d) => d.content),
          reasonings: doneItems.map((d) => d.reasoning),
          modelIds: doneItems.map((d) => d.modelId),
        });
      }
      setCompareRun(null);
    },
    [compareRun],
  );

  // Pi agent turn: one-shot CLI per message, streamed back as NDJSON.
  const runPiAgentTurn = useCallback(
    async (prompt: string, signal: AbortSignal) => {
      setStreamingText('');
      setActiveToolStatus(null);
      const res = await fetch('/api/pi/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, chatId: activeChatId, sessionPath }),
        signal,
      });
      if (!res.ok || !res.body) {
        const detail = await res.text().catch(() => '');
        throw new Error(
          `pi agent failed (${res.status}${detail ? `: ${detail.slice(0, 160)}` : ''})`,
        );
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let text = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index;
        while ((index = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, index).trim();
          buffer = buffer.slice(index + 1);
          if (!line) continue;
          let event: Record<string, unknown>;
          try {
            event = JSON.parse(line) as Record<string, unknown>;
          } catch {
            continue;
          }
          const type = event.type;
          if (type === 'message_update') {
            const update = event.assistantMessageEvent as Record<string, unknown> | undefined;
            if (update?.type === 'text_delta' && typeof update.delta === 'string') {
              text += update.delta;
              setStreamingText(text);
            } else if (update?.type === 'text_end' && !text && typeof update.content === 'string') {
              text = update.content;
              setStreamingText(text);
            }
          } else if (type === 'tool_execution_start') {
            setActiveToolStatus(`${String(event.toolName ?? 'tool')}…`);
          } else if (type === 'agent_end') {
            const msgs = Array.isArray(event.messages) ? event.messages : [];
            const last = [...msgs].reverse().find((m) => m?.role === 'assistant') as
              | { content?: unknown }
              | undefined;
            const content = last?.content;
            if (Array.isArray(content)) {
              const blocks = content
                .filter((b) => (b as Record<string, unknown>)?.type === 'text')
                .map((b) => String((b as Record<string, unknown>).text ?? ''))
                .join('');
              if (blocks && !text.trim()) {
                text = blocks;
                setStreamingText(text);
              }
            }
          } else if (type === 'pi_error') {
            throw new Error(String(event.message ?? 'pi error'));
          }
        }
      }
      setStreamingText('');
      setActiveToolStatus(null);
      const finalText = text.trim();
      if (finalText) {
        addMessage({ id: String(Date.now()), role: 'assistant', content: finalText });
        setChatHistory((prev) => [...prev, { role: 'assistant', content: finalText }]);
      }
    },
    [activeChatId, sessionPath, addMessage],
  );

  const handleSend = useCallback(
    async (overrideText?: string) => {
      const text = overrideText ?? input.trim();
      const attachedImg = overrideText ? null : pendingImage;
      if ((!text && !attachedImg) || loading) return;
      pinnedToBottomRef.current = true;
      hardStopRef.current = false;
      const resolvedActive = resolveActiveModel(modelsRegistry, config);
      const activeCfg = resolvedActive?.config ?? config;
      if (!agentModeRef.current && !hasUsableLLMConfig(activeCfg)) {
        openWindow(24);
        return;
      }

      if (!overrideText) {
        setInput('');
        setPendingImage(null);
      }
      setSuggestedReplies([]);
      setSwipeState(null);
      setCompareRun(null);

      const userDisplay: CharacterDisplayMessage = {
        id: String(Date.now()),
        role: 'user',
        content: text,
        ...(attachedImg ? { imageUrl: attachedImg } : {}),
        ...(activePersona?.name ? { authorName: activePersona.name } : {}),
        ...(activePersona?.avatarUrl ? { authorAvatar: activePersona.avatarUrl } : {}),
      };
      addMessage(userDisplay);

      const newHistory: ChatMessage[] = [
        ...chatHistory,
        { role: 'user', content: text, ...(attachedImg ? { imageUrl: attachedImg } : {}) },
      ];
      setChatHistory(newHistory);

      // Multi-Model Compare mode (non-immersion, 2+ models selected)
      if (!immersion && compareTargets.length >= 2) {
        const char = characterRef.current;
        const mm = modManagerRef.current;
        const igCfg = imageGenConfigRef.current;
        const hasImageGen = !!igCfg && (igCfg.provider === 'comfyui' || !!igCfg.apiKey);
        const baseSys = buildSystemPrompt(char, mm, hasImageGen, memoriesRef.current);
        const personaBlock = formatPersonaPromptBlock(activePersona);
        const lore = scanLorebooks(
          lorebookCollection,
          char.id,
          newHistory.map((m) => m.content),
        );
        const sysParts = [
          ...lore.beforeChar,
          baseSys,
          personaBlock,
          ...lore.afterChar,
          systemPromptOverride.trim()
            ? `[Chat System Prompt Override]\n${systemPromptOverride.trim()}`
            : '',
        ].filter(Boolean);
        const sharedSys = sysParts
          .join('\n\n')
          .replace(/\{\{user\}\}/gi, activePersona?.name || 'User');

        const initialResults = compareTargets.map((t) => {
          const resolved = resolveActiveModel(
            { ...modelsRegistry, activeSelection: t.selection },
            config,
          );
          return {
            key: t.key,
            label: t.label,
            modelId: resolved?.config.model || t.label,
            backend: resolved?.backend,
            status: 'running' as const,
            content: '',
          };
        });
        setCompareRun({ prompt: text, results: initialResults });
        setLoading(true);
        const controller = new AbortController();
        abortRef.current = controller;

        try {
          await Promise.all(
            compareTargets.map(async (t) => {
              const startedAt = Date.now();
              const resolved = resolveActiveModel(
                { ...modelsRegistry, activeSelection: t.selection },
                config,
              );
              const targetCfg = resolved?.config ?? activeCfg;
              const sysText = resolved?.systemPrompt
                ? `${resolved.systemPrompt}\n\n${sharedSys}`
                : sharedSys;
              const reqMsgs: ChatMessage[] = [{ role: 'system', content: sysText }, ...newHistory];
              const promptTok = Math.round(
                reqMsgs.reduce((acc, m) => acc + (m.content?.length || 0), 0) / 4,
              );
              const mergedSamplers = sanitizeSamplersForBackend(
                { ...(char.sampler_overrides ?? {}), ...(resolved?.samplers ?? {}) },
                resolved?.backend ?? 'llama.cpp',
              );
              try {
                const res = await chat(reqMsgs, [], targetCfg, controller.signal, {
                  disableThinking: !modelThinkingRef.current,
                  requestOverrides:
                    Object.keys(mergedSamplers).length > 0 ? mergedSamplers : undefined,
                });
                const reply = res.content || '';
                const durationMs = Date.now() - startedAt;
                const compTok = Math.max(
                  1,
                  Math.round(((reply.length || 0) + (res.reasoning?.length || 0)) / 4),
                );
                const stats: MessageStats = {
                  modelId: targetCfg.model,
                  modelLabel: t.label,
                  backend: resolved?.backend,
                  completionMode: resolved?.completionMode || 'chat',
                  samplers: Object.keys(mergedSamplers).length > 0 ? mergedSamplers : undefined,
                  promptTokens: promptTok,
                  completionTokens: compTok,
                  totalTokens: promptTok + compTok,
                  durationMs,
                  generatedAt: Date.now(),
                };
                setCompareRun((cur) =>
                  cur
                    ? {
                        ...cur,
                        results: cur.results.map((r) =>
                          r.key === t.key
                            ? {
                                ...r,
                                status: 'done',
                                content: reply,
                                reasoning: res.reasoning,
                                stats,
                              }
                            : r,
                        ),
                      }
                    : null,
                );
              } catch (err) {
                setCompareRun((cur) =>
                  cur
                    ? {
                        ...cur,
                        results: cur.results.map((r) =>
                          r.key === t.key
                            ? {
                                ...r,
                                status: 'error',
                                error: err instanceof Error ? err.message : String(err),
                              }
                            : r,
                        ),
                      }
                    : null,
                );
              }
            }),
          );
        } finally {
          abortRef.current = null;
          setLoading(false);
        }
        return;
      }

      if (agentModeRef.current) {
        const controller = new AbortController();
        abortRef.current = controller;
        setLoading(true);
        try {
          await runPiAgentTurn(text, controller.signal);
        } catch (err) {
          if (!controller.signal.aborted) {
            logger.error('ChatPanel', 'pi agent error:', err);
            addMessage({
              id: String(Date.now()),
              role: 'assistant',
              content: `Agent error: ${err instanceof Error ? err.message : String(err)}`,
            });
          }
        } finally {
          abortRef.current = null;
          setLoading(false);
        }
        return;
      }

      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      try {
        await runConversation(newHistory, activeCfg, controller.signal, {
          userMessage: userDisplay,
        });
      } catch (err) {
        if (!controller.signal.aborted) {
          logger.error('ChatPanel', 'Error:', err);
          addMessage({
            id: String(Date.now()),
            role: 'assistant',
            content: `Error: ${err instanceof Error ? err.message : String(err)}`,
          });
        }
      } finally {
        abortRef.current = null;
        setLoading(false);
      }
    },
    [
      input,
      pendingImage,
      loading,
      config,
      chatHistory,
      addMessage,
      activePersona,
      immersion,
      compareTargets,
      modelsRegistry,
      lorebookCollection,
      systemPromptOverride,
      runPiAgentTurn,
    ],
  );

  const handleStop = useCallback(() => {
    hardStopRef.current = true;
    actionQueueRef.current = [];
    const jobId = activeJobIdRef.current;
    if (jobId) {
      void cancelServerJob(jobId);
    }
    abortRef.current?.abort();
    streamDetachRef.current?.abort();
    activeJobIdRef.current = null;
    setStreamingText('');
    setStreamingReasoning('');
    setActiveToolStatus(null);
    setLoading(false);
  }, []);

  const messagesToHistory = useCallback((msgs: CharacterDisplayMessage[]): ChatMessage[] => {
    return msgs
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: m.content,
        ...(m.role === 'user' && m.imageUrl ? { imageUrl: m.imageUrl } : {}),
      }));
  }, []);

  // Continue the last assistant message with a raw text completion (appends in place).
  const handleContinue = useCallback(async () => {
    if (loading || !hasUsableLLMConfig(config)) return;
    const lastAssistant = chatHistory.map((m) => m.role).lastIndexOf('assistant');
    if (lastAssistant < 0) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    try {
      const char = characterRef.current;
      const mm = modManagerRef.current;
      const igCfg = imageGenConfigRef.current;
      const hasImageGen = !!igCfg && (igCfg.provider === 'comfyui' || !!igCfg.apiKey);
      const sysBase = buildSystemPrompt(char, mm, hasImageGen, memoriesRef.current);
      const sysPrompt = systemPromptOverride.trim()
        ? `${sysBase}\n\n[Chat System Override]\n${systemPromptOverride.trim()}`
        : sysBase;
      const promptMessages: ChatMessage[] = [
        { role: 'system', content: sysPrompt },
        ...chatHistory.slice(0, lastAssistant + 1),
      ];
      const extra = await completeText(
        promptMessages,
        config,
        controller.signal,
        256,
        char.sampler_overrides,
        { characterName: char.character_name, userName: 'You' },
      );
      if (!extra) return;
      const join = (base: string) => {
        if (!base) return extra.trimStart();
        const needsSpace = !/\s$/.test(base) && !/^[\s.,!?;:)'"\]\n]/.test(extra);
        return `${base}${needsSpace ? ' ' : ''}${extra}`;
      };
      if (swipeState && swipeState.historyIndex === lastAssistant) {
        const contents = [...swipeState.contents];
        contents[swipeState.index] = join(contents[swipeState.index] ?? '');
        setSwipeState({ ...swipeState, contents });
      }
      setChatHistory((prev) =>
        prev.map((m, i) => (i === lastAssistant ? { ...m, content: join(m.content) } : m)),
      );
      setMessages((prev) => {
        const idx = prev.map((m) => m.role).lastIndexOf('assistant');
        if (idx < 0) return prev;
        const next = [...prev];
        next[idx] = { ...next[idx], content: join(next[idx].content) };
        return next;
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        addMessage({
          id: String(Date.now()),
          role: 'assistant',
          content: `Continue failed: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    } finally {
      abortRef.current = null;
      setLoading(false);
    }
  }, [loading, config, chatHistory, addMessage, swipeState, systemPromptOverride]);

  const handleCopyMessage = useCallback((msg: CharacterDisplayMessage) => {
    void navigator.clipboard?.writeText(msg.content).catch(() => {});
    setCopiedMessageId(msg.id);
    setTimeout(() => {
      setCopiedMessageId((cur) => (cur === msg.id ? null : cur));
    }, 1500);
  }, []);

  const handleDeleteMessage = useCallback(
    (msg: CharacterDisplayMessage) => {
      const nextMessages = messages.filter((m) => m.id !== msg.id);
      const nextHistory = messagesToHistory(nextMessages);
      setMessages(nextMessages);
      setChatHistory(nextHistory);
      setSwipeState(null);
      setOpenBubbleMenuId(null);
    },
    [messages, messagesToHistory],
  );

  const handleBranchFromMessage = useCallback(
    async (msg: CharacterDisplayMessage) => {
      const msgIdx = messages.findIndex((m) => m.id === msg.id);
      if (msgIdx < 0) return;
      const slicedMessages = messages.slice(0, msgIdx + 1);
      const slicedHistory = messagesToHistory(slicedMessages);
      const branchId = newChatId();
      const snippet = msg.content.replace(/\s+/g, ' ').trim().slice(0, 36);
      const branchTitle = `Branch: ${snippet || 'Conversation'}${msg.content.trim().length > 36 ? '…' : ''}`;
      const snapshot: ChatHistoryData = {
        version: 1,
        savedAt: Date.now(),
        messages: slicedMessages as DisplayMessage[],
        chatHistory: slicedHistory,
        suggestedReplies: [],
        ...(authorsNote.trim() ? { authorsNote, authorsNoteDepth } : {}),
        ...(systemPromptOverride.trim() ? { systemPromptOverride } : {}),
        parentChatId: activeChatId || undefined,
        branchPointMessageId: msg.id,
      };
      const entry = await saveChatSnapshot(sessionPath, branchId, snapshot, branchTitle, {
        parentChatId: activeChatId || undefined,
        branchPointMessageId: msg.id,
      });
      if (entry) {
        setChatIndex((prev) => [entry, ...prev.filter((e) => e.id !== entry.id)]);
      }
      applySnapshot(snapshot);
      activateLoadedChat(sessionPath, branchId);
      try {
        localStorage.setItem(activeChatKey(sessionPath), branchId);
      } catch {
        // storage unavailable
      }
      setOpenBubbleMenuId(null);
    },
    [
      messages,
      messagesToHistory,
      authorsNote,
      authorsNoteDepth,
      systemPromptOverride,
      activeChatId,
      sessionPath,
      applySnapshot,
    ],
  );

  useEffect(() => {
    void loadModelsRegistry().then(setModelsRegistry);
    const onRegChanged = (e: Event) => {
      const next = (e as CustomEvent<ModelsRegistryData>).detail;
      if (next) setModelsRegistry(next);
    };
    window.addEventListener(MODELS_REGISTRY_CHANGED_EVENT, onRegChanged);
    return () => window.removeEventListener(MODELS_REGISTRY_CHANGED_EVENT, onRegChanged);
  }, []);

  const handleOpenModelSwitcher = useCallback(async () => {
    setShowModelSwitcher((prev) => {
      const opening = !prev;
      if (opening) {
        setModelSwitcherSearch('');
        const rect = modelSwitchBtnRef.current?.getBoundingClientRect();
        if (rect && rect.width > 0) {
          const left = Math.max(8, Math.min(window.innerWidth - 332, Math.round(rect.left)));
          const top = Math.min(window.innerHeight - 280, Math.round(rect.bottom + 6));
          setModelSwitcherPos({ left, top });
        } else {
          // Opened from hamburger menu in Immersion mode -> center nicely above composer
          setModelSwitcherPos({
            left: Math.max(
              8,
              Math.round((window.innerWidth - Math.min(320, window.innerWidth - 16)) / 2),
            ),
            top: Math.max(48, Math.round(window.innerHeight * 0.2)),
          });
        }
        const enabledConns = modelsRegistry.connections.filter((c) => c.enabled);
        void fetchLoadedModelIds().then(setLoadedModelIds);
        if (enabledConns.length > 0) {
          setQuickModelsLoading(true);
          setQuickModelsError(null);
          void discoverAllModels(enabledConns)
            .then(({ models, errors }) => {
              setQuickDiscovered(models);
              setQuickModels(models.map((m) => m.modelId));
              const errList = Object.values(errors);
              if (models.length === 0 && errList.length > 0) {
                setQuickModelsError(errList[0]);
              }
            })
            .finally(() => {
              setQuickModelsLoading(false);
            });
        } else if (config && hasUsableLLMConfig(config)) {
          setQuickModelsLoading(true);
          setQuickModelsError(null);
          void fetchAvailableModels(config)
            .then((list) => {
              setQuickModels(list);
              setQuickDiscovered([]);
            })
            .catch((err) => {
              setQuickModelsError(err instanceof Error ? err.message : 'Failed to load models');
            })
            .finally(() => {
              setQuickModelsLoading(false);
            });
        }
      }
      return opening;
    });
  }, [config, modelsRegistry.connections]);

  const toggleAgentMode = useCallback(() => {
    setAgentMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('openroom-agent-mode', next ? '1' : '0');
      } catch {
        // storage unavailable
      }
      return next;
    });
  }, []);

  const handleToggleComposerMenu = useCallback(() => {
    setShowComposerMenu((prev) => {
      const opening = !prev;
      if (opening) {
        const rect = composerMenuBtnRef.current?.getBoundingClientRect();
        if (rect) {
          const left = Math.max(8, Math.min(window.innerWidth - 246, Math.round(rect.left)));
          const bottom = Math.max(70, Math.round(window.innerHeight - rect.top + 8));
          setComposerMenuPos({ left, bottom });
        }
      }
      return opening;
    });
  }, []);

  const handleSelectQuickModel = useCallback(
    (modelId: string, entry?: DiscoveredModelEntry) => {
      if (entry) {
        const nextReg: ModelsRegistryData = {
          ...modelsRegistry,
          activeSelection: {
            kind: 'raw',
            connectionId: entry.connectionId,
            modelId: entry.modelId,
          },
        };
        setModelsRegistry(nextReg);
        void saveModelsRegistry(nextReg);
        const resolved = resolveActiveModel(nextReg, config);
        if (resolved) {
          setConfig(resolved.config);
          void saveConfig(resolved.config, imageGenConfigRef.current);
          window.dispatchEvent(
            new CustomEvent(LLM_CONFIG_CHANGED_EVENT, { detail: resolved.config }),
          );
        }
        setShowModelSwitcher(false);
        return;
      }
      if (!config) return;
      const next: LLMConfig = { ...config, model: modelId };
      setConfig(next);
      void saveConfig(next, imageGenConfigRef.current);
      window.dispatchEvent(new CustomEvent(LLM_CONFIG_CHANGED_EVENT, { detail: next }));
      setShowModelSwitcher(false);
    },
    [config, modelsRegistry],
  );

  const handleSelectCustomModel = useCallback(
    (preset: CustomModelPreset) => {
      const nextReg: ModelsRegistryData = {
        ...modelsRegistry,
        activeSelection: { kind: 'custom', customModelId: preset.id },
      };
      setModelsRegistry(nextReg);
      void saveModelsRegistry(nextReg);
      const resolved = resolveActiveModel(nextReg, config);
      if (resolved) {
        setConfig(resolved.config);
        void saveConfig(resolved.config, imageGenConfigRef.current);
        window.dispatchEvent(
          new CustomEvent(LLM_CONFIG_CHANGED_EVENT, { detail: resolved.config }),
        );
      }
      setShowModelSwitcher(false);
    },
    [config, modelsRegistry],
  );

  const handleImmersionDragStart = useCallback(
    (e: React.PointerEvent) => {
      if (!isMobile || !immersion) return;
      e.preventDefault();
      e.stopPropagation();
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      const startY = e.clientY;
      const startH = mobileCollapsed ? 6 : immersionHeightDvh;
      let moved = false;
      let latestH = startH;
      const onMove = (ev: PointerEvent) => {
        if (!moved && Math.abs(ev.clientY - startY) > 6) {
          moved = true;
        }
        if (!moved) return;
        const dyPct = ((startY - ev.clientY) / Math.max(300, window.innerHeight)) * 100;
        latestH = Math.max(6, Math.min(100, Math.round(startH + dyPct)));
        if (latestH > 16) {
          onMobileCollapsedChange?.(false);
          setImmersionHeightDvh(Math.max(26, latestH));
        }
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        if (!moved) {
          onMobileCollapsedChange?.(!mobileCollapsed);
          return;
        }
        if (latestH <= 18) {
          onMobileCollapsedChange?.(true);
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [isMobile, immersion, immersionHeightDvh, mobileCollapsed, onMobileCollapsedChange],
  );

  const startEditMessage = useCallback((msg: CharacterDisplayMessage) => {
    setEditingMessageId(msg.id);
    setEditDraft(msg.content);
    setEditReasoningDraft(msg.reasoning || '');
  }, []);

  const cancelEditMessage = useCallback(() => {
    setEditingMessageId(null);
    setEditDraft('');
    setEditReasoningDraft('');
  }, []);

  const saveEditedMessage = useCallback(() => {
    if (!editingMessageId) return;
    const nextContent = editDraft.trim();
    if (!nextContent) return;
    const nextReasoning = editReasoningDraft.trim();
    const target = messages.find((m) => m.id === editingMessageId);
    const role = target?.role === 'assistant' ? 'assistant' : 'user';
    const nextMessages = messages.map((m) =>
      m.id === editingMessageId
        ? {
            ...m,
            content: nextContent,
            ...(role === 'assistant' ? { reasoning: nextReasoning || undefined } : {}),
          }
        : m,
    );
    setMessages(nextMessages);
    setChatHistory(messagesToHistory(nextMessages));
    setEditingMessageId(null);
    setEditDraft('');
    setEditReasoningDraft('');
  }, [editingMessageId, editDraft, editReasoningDraft, messages, messagesToHistory]);

  // Bottom-bar hard stop (Shell) and generation-state broadcast for its button.
  useEffect(() => {
    const handler = () => handleStop();
    window.addEventListener('openroom-hard-stop', handler);
    return () => window.removeEventListener('openroom-hard-stop', handler);
  }, [handleStop]);

  useEffect(() => {
    const handler = () => setShowChatSettings(true);
    window.addEventListener('openroom-open-settings', handler);
    return () => window.removeEventListener('openroom-open-settings', handler);
  }, []);

  useEffect(() => {
    const handler = () => {
      setShowChatSettings(false);
      setShowChatList(true);
    };
    window.addEventListener('openroom-open-chat-list', handler);
    return () => window.removeEventListener('openroom-open-chat-list', handler);
  }, []);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('openroom-generation-state', { detail: { generating: loading } }),
    );
  }, [loading]);

  const handleReplayAction = useCallback(
    (action: ReplayAction) => {
      if (action.kind === 'canvas' && action.canvas) {
        openCanvas(action.canvas);
        return;
      }
      if (action.kind === 'wallpaper' && action.wallpaperUrl) {
        void dispatchAgentAction({
          app_id: 1,
          action_type: 'SET_WALLPAPER',
          params: {
            wallpaper_url: action.wallpaperUrl,
            loop: String(action.loop !== false),
            title: action.label.replace(/^Play video:\s*/i, ''),
          },
        });
        return;
      }
      if (action.kind === 'open_app' && typeof action.appId === 'number') {
        openWindow(action.appId);
      }
    },
    [openCanvas],
  );

  const applyJobSideEffect = useCallback(
    (effect: ServerJobSideEffect) => {
      if (effect.kind === 'html_apps_changed') {
        if (typeof effect.openAppId === 'number') {
          turnReplayActionsRef.current.push({
            kind: 'open_app',
            label: `Open app: ${effect.title || 'HTML App'}`,
            appId: effect.openAppId,
          });
        }
        void loadSandboxApps().then(() => {
          if (typeof effect.openAppId === 'number') openWindow(effect.openAppId);
          if (typeof effect.renameAppId === 'number' && effect.title) {
            renameWindow(effect.renameAppId, effect.title);
          }
        });
        return;
      }
      if (effect.kind === 'gallery_updated') {
        window.dispatchEvent(new CustomEvent('openroom-gallery-updated'));
        return;
      }
      if (effect.kind === 'set_wallpaper' && effect.wallpaperUrl) {
        const isHtmlWp = /\.(html|htm)(\?|#|$)/i.test(decodeURIComponent(effect.wallpaperUrl));
        turnReplayActionsRef.current.push({
          kind: 'wallpaper',
          label: isHtmlWp
            ? `HTML wallpaper: ${effect.title || 'HTML Scene'}`
            : `Play video: ${effect.title || 'Background Video'}`,
          wallpaperUrl: effect.wallpaperUrl,
          loop: effect.loop !== false,
        });
        void dispatchAgentAction({
          app_id: 1,
          action_type: 'SET_WALLPAPER',
          params: {
            wallpaper_url: effect.wallpaperUrl,
            loop: String(effect.loop !== false),
            ...(effect.title ? { title: effect.title } : {}),
          },
        });
        return;
      }
      if (effect.kind === 'memory_saved') {
        void loadMemories(sessionPathRef.current).then(setMemories);
        return;
      }
      if (effect.kind === 'canvas' && effect.canvas) {
        const entry = createCanvasEntry(
          characterRef.current.id,
          effect.canvas.title,
          effect.canvas.html,
        );
        const stored = { ...effect.canvas, id: entry.id };
        turnReplayActionsRef.current.push({
          kind: 'canvas',
          label: `Open canvas: ${stored.title || 'Canvas'}`,
          canvas: stored,
        });
        setCanvasHistory(getCanvasEntries(characterRef.current.id));
        lastAttachedCanvasRef.current = stored;
        openCanvas(stored);
      }
    },
    [openCanvas],
  );

  const executeClientToolBatch = useCallback(
    async (
      jobId: string,
      batch: {
        batchId: string;
        toolCalls: Array<{ id: string; function: { name: string; arguments: string } }>;
      },
    ) => {
      const mm = modManagerRef.current;
      const results: Array<{ tool_call_id: string; content: string }> = [];
      for (const tc of batch.toolCalls) {
        let params: Record<string, unknown> = {};
        try {
          params = JSON.parse(tc.function.arguments || '{}');
        } catch {
          params = {};
        }
        const name = tc.function.name;
        if (name === 'list_apps') {
          results.push({ tool_call_id: tc.id, content: executeListApps() });
          continue;
        }
        if (name === 'capture_ui_screenshot') {
          try {
            const shot = await captureUiScreenshot();
            results.push({
              tool_call_id: tc.id,
              content: JSON.stringify({
                __visionImageUrl: shot.dataUrl,
                label: `UI Screenshot (${shot.width}×${shot.height})`,
                message: `success: captured live UI screenshot (${shot.width}×${shot.height}, ${shot.kb} KB) — inspect the attached image below.`,
              }),
            });
          } catch (e) {
            results.push({
              tool_call_id: tc.id,
              content: `error: screenshot capture failed: ${e instanceof Error ? e.message : String(e)}`,
            });
          }
          continue;
        }
        if (name === 'read_debug_log') {
          try {
            const requested = Number(params.lines);
            const lines = Number.isFinite(requested) ? Math.min(2000, Math.max(1, requested)) : 200;
            const res = await fetch(`/api/log?lines=${lines}`, { cache: 'no-store' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = (await res.json()) as { file?: string; lines?: string[] };
            results.push({ tool_call_id: tc.id, content: JSON.stringify(data) });
          } catch (e) {
            results.push({
              tool_call_id: tc.id,
              content: `error: ${e instanceof Error ? e.message : String(e)}`,
            });
          }
          continue;
        }
        if (name === 'finish_target') {
          const targetIds = (params.target_ids as number[]) ?? [];
          if (mm) {
            const result = mm.finishTarget(targetIds);
            const updatedEntry = { config: mm.getConfig(), state: mm.getState() };
            setModCollection((prev) => {
              const updated = {
                ...prev,
                items: { ...prev.items, [updatedEntry.config.id]: updatedEntry },
              };
              saveModCollection(updated);
              return updated;
            });
            setModManager(new ModManager(mm.getConfig(), mm.getState()));
            results.push({ tool_call_id: tc.id, content: JSON.stringify(result) });
          } else {
            results.push({ tool_call_id: tc.id, content: 'No mod loaded.' });
          }
          continue;
        }
        if (name === 'app_action') {
          const strParams = params as Record<string, string>;
          const resolved = resolveAppAction(strParams.app_name, strParams.action_type);
          if (typeof resolved === 'string') {
            results.push({ tool_call_id: tc.id, content: resolved });
            continue;
          }
          let actionParams: Record<string, string> = {};
          if (strParams.params) {
            try {
              actionParams = JSON.parse(strParams.params);
            } catch {
              actionParams = {};
            }
          }
          try {
            const result = await dispatchAgentAction({
              app_id: resolved.appId,
              action_type: resolved.actionType,
              params: actionParams,
            });
            results.push({ tool_call_id: tc.id, content: result });
          } catch (err) {
            results.push({
              tool_call_id: tc.id,
              content: `error: ${err instanceof Error ? err.message : String(err)}`,
            });
          }
          continue;
        }
        results.push({ tool_call_id: tc.id, content: 'error: unsupported client tool' });
      }
      try {
        await submitClientToolResults(jobId, batch.batchId, results);
      } catch (err) {
        logger.warn('ChatPanel', 'Failed to submit client tool results:', err);
      }
    },
    [],
  );

  const attachToChatJob = useCallback(
    async (
      jobId: string,
      opts?: { chatId?: string; signal?: AbortSignal; replaceLastAssistant?: boolean },
    ): Promise<string | null> => {
      if (activeJobIdRef.current === jobId) return null;
      streamDetachRef.current?.abort();
      const detachController = new AbortController();
      streamDetachRef.current = detachController;
      activeJobIdRef.current = jobId;
      setLoading(true);
      setStreamingText('');
      setStreamingReasoning('');
      setActiveToolStatus(null);

      const onOuterAbort = () => {
        detachController.abort();
      };
      opts?.signal?.addEventListener('abort', onOuterAbort, { once: true });

      try {
        const done = await followServerJob(
          jobId,
          {
            onDelta: (delta) => {
              const text = delta.reply ?? delta.content;
              if (text) setStreamingText((prev) => prev + text);
              if (delta.reasoning) setStreamingReasoning((prev) => prev + delta.reasoning);
            },
            onResetStream: () => {
              setStreamingText('');
            },
            onToolStart: (ev) => {
              setActiveToolStatus(`Running ${ev.name}…`);
            },
            onToolResult: () => {
              setActiveToolStatus(null);
              setVideoProgress(null);
            },
            onSideEffect: (effect) => {
              applyJobSideEffect(effect);
            },
            onImageState: (state) => {
              window.dispatchEvent(new CustomEvent('openroom-image-state', { detail: state }));
            },
            onVideoState: (state) => {
              if (state.status === 'done' || state.status === 'error') {
                setVideoProgress(null);
                return;
              }
              const verb =
                state.stage === 'merging'
                  ? 'Merging video'
                  : state.status === 'downloading'
                    ? 'Saving to library'
                    : 'Loading 1080p stream';
              const titlePart = state.title ? ` "${state.title.slice(0, 42)}"` : '';
              const metaPart = [state.speed, state.eta ? `ETA ${state.eta}` : '']
                .filter(Boolean)
                .join(' · ');
              setVideoProgress({
                label: `${verb}${titlePart}${state.percent ? ` (${state.percent}%)` : ''}${metaPart ? ` · ${metaPart}` : ''}`,
                percent: Math.max(5, Math.min(100, state.percent ?? 15)),
              });
            },
            onClientTools: (batch) => {
              void executeClientToolBatch(jobId, batch);
            },
          },
          detachController.signal,
        );

        const targetChatId = opts?.chatId ?? activeChatIdRef.current;
        if (targetChatId && activeChatIdRef.current && targetChatId !== activeChatIdRef.current) {
          return done.assistantMessage?.content ?? null;
        }

        const msg: ServerAssistantMessage | null = done.assistantMessage;
        const capturedActions = turnReplayActionsRef.current;
        turnReplayActionsRef.current = [];
        const meta = turnMetaRef.current;
        turnMetaRef.current = null;
        if (msg) {
          const compTok = Math.max(
            1,
            Math.round(((msg.content?.length || 0) + (msg.reasoning?.length || 0)) / 4),
          );
          const stats: MessageStats | undefined = meta
            ? {
                modelId: meta.modelId,
                modelLabel: meta.modelLabel,
                backend: meta.backend,
                completionMode: meta.completionMode,
                samplers: meta.samplers,
                promptTokens: meta.promptTokens,
                completionTokens: compTok,
                totalTokens: meta.promptTokens + compTok,
                durationMs: Math.max(1, Date.now() - meta.startedAt),
                generatedAt: Date.now(),
              }
            : undefined;
          const enrichedMsg: CharacterDisplayMessage = {
            ...msg,
            ...(capturedActions.length > 0 ? { replayActions: capturedActions } : {}),
            ...(stats ? { modelId: stats.modelId, stats } : {}),
          };
          setMessages((prev) => {
            if (prev.some((m) => m.id === enrichedMsg.id)) return prev;
            if (
              opts?.replaceLastAssistant &&
              prev.length > 0 &&
              prev[prev.length - 1].role === 'assistant'
            ) {
              return [...prev.slice(0, -1), enrichedMsg];
            }
            return [...prev, enrichedMsg];
          });
          setChatHistory((prev) => {
            if (
              prev.length > 0 &&
              prev[prev.length - 1].role === 'assistant' &&
              prev[prev.length - 1].content === msg.content
            ) {
              return prev;
            }
            if (
              opts?.replaceLastAssistant &&
              prev.length > 0 &&
              prev[prev.length - 1].role === 'assistant'
            ) {
              return [...prev.slice(0, -1), { role: 'assistant', content: msg.content }];
            }
            return [...prev, { role: 'assistant', content: msg.content }];
          });
          if (msg.suggestedReplies) setSuggestedReplies(msg.suggestedReplies);
          if (msg.emotion) {
            clearEmotionVideoCache(characterRef.current.id);
            setCurrentEmotion(msg.emotion);
          }
          if (msg.canvas) {
            lastAttachedCanvasRef.current = msg.canvas;
          }
          void loadChatIndex(sessionPathRef.current).then(setChatIndex);
        } else if (done.status === 'error' && done.error) {
          addMessage({
            id: String(Date.now()),
            role: 'assistant',
            content: `Error: ${done.error}`,
          });
        }
        return msg?.content ?? null;
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError' || detachController.signal.aborted) {
          return null;
        }
        throw err;
      } finally {
        opts?.signal?.removeEventListener('abort', onOuterAbort);
        if (activeJobIdRef.current === jobId) {
          activeJobIdRef.current = null;
          setStreamingText('');
          setStreamingReasoning('');
          setActiveToolStatus(null);
          setLoading(false);
        }
      }
    },
    [addMessage, applyJobSideEffect, executeClientToolBatch],
  );

  const attachToChatJobRef = useRef<typeof attachToChatJob | null>(null);
  attachToChatJobRef.current = attachToChatJob;

  // Detach SSE listener cleanly on unmount without cancelling the server job.
  useEffect(() => {
    return () => {
      streamDetachRef.current?.abort();
    };
  }, []);

  // On phone wake / tab focus: re-attach to any running job and pull latest messages, config, & characters.
  useEffect(() => {
    const syncOnWake = async () => {
      if (document.visibilityState !== 'visible') return;
      void loadSandboxApps();
      void loadConfig().then((latestCfg) => {
        if (latestCfg) setConfig(latestCfg);
      });
      void loadCharacterCollection()
        .then((latestCol) => {
          if (!latestCol) return;
          setCharCollection((prev) =>
            JSON.stringify(prev) === JSON.stringify(latestCol) ? prev : latestCol,
          );
        })
        .catch(() => {});

      const chatId = activeChatIdRef.current;
      const session = sessionPathRef.current;
      if (!chatId || !session) return;
      const active = await fetchActiveJob({ kind: 'chat', sessionPath: session, chatId });
      if (active && active.status === 'running') {
        if (activeJobIdRef.current !== active.id) {
          void attachToChatJobRef.current?.(active.id, { chatId });
        }
        return;
      }
      if (!activeJobIdRef.current) {
        const latest = await loadChatSnapshot(session, chatId);
        if (latest) {
          const cur = messagesRef.current;
          const lastCur = cur[cur.length - 1];
          const lastNew = latest.messages[latest.messages.length - 1];
          const changed =
            latest.messages.length !== cur.length ||
            lastNew?.id !== lastCur?.id ||
            lastNew?.content !== lastCur?.content;
          if (changed) {
            setMessages(latest.messages as CharacterDisplayMessage[]);
            setChatHistory(latest.chatHistory);
            setSuggestedReplies(latest.suggestedReplies ?? []);
            setSwipeState(latest.swipe ?? null);
          }
        }
      }
    };
    const handler = () => {
      void syncOnWake();
    };
    document.addEventListener('visibilitychange', handler);
    window.addEventListener('focus', handler);
    return () => {
      document.removeEventListener('visibilitychange', handler);
      window.removeEventListener('focus', handler);
    };
  }, []);

  // Core conversation loop — executed durably on the server via /api/jobs/chat
  const runConversation = async (
    history: ChatMessage[],
    cfg: LLMConfig,
    signal?: AbortSignal,
    options?: {
      userMessage?: CharacterDisplayMessage;
      replaceLastAssistant?: boolean;
      extraSystemMessages?: ChatMessage[];
    },
  ) => {
    if (hardStopRef.current) return null;
    await seedMetaFiles();
    await loadActionsFromMeta();
    const igCfg = imageGenConfigRef.current;
    const hasImageGen = !!igCfg && (igCfg.provider === 'comfyui' || !!igCfg.apiKey);
    const hasComfy = igCfg?.provider === 'comfyui';
    const mm = modManagerRef.current;
    const char = characterRef.current;

    const isCharMode = char.role_mode === 'character';
    const allowHtmlApps = char.allow_html_apps ?? !isCharMode;
    const allowFileWrites = char.allow_file_writes ?? !isCharMode;
    const allowUiScreenshot = char.allow_ui_screenshot ?? !isCharMode;
    const allowImageGen = (char.allow_image_gen ?? true) && hasImageGen;

    const USER_FILES_TOOLS = new Set(['write_user_file', 'list_user_files', 'read_user_file']);
    const fileTools = getFileToolDefinitions().filter(
      (t) => allowFileWrites || !USER_FILES_TOOLS.has(t.function.name),
    );
    const visionTools = getVisionToolDefinitions().filter(
      (t) => allowUiScreenshot || t.function.name !== 'capture_ui_screenshot',
    );

    const tools = [
      getRespondToUserToolDef(),
      getFinishTargetToolDef(),
      getListAppsToolDefinition(),
      getAppActionToolDefinition(),
      ...fileTools,
      ...(char.memories_enabled !== false ? getMemoryToolDefinitions() : []),
      ...(allowImageGen ? getImageGenToolDefinitions() : []),
      ...visionTools,
      ...(hasComfy && allowImageGen ? getH3EditToolDefinitions() : []),
      ...(allowHtmlApps ? getHtmlAppToolDefinitions() : []),
      ...getCanvasToolDefinitions(),
      ...getVideoToolDefinitions(),
    ];

    const currentMemories = memoriesRef.current;
    let postHistory = '';
    try {
      postHistory = localStorage.getItem('openroom-post-history') || '';
    } catch {
      // storage unavailable
    }
    const resolvedModel = resolveActiveModel(modelsRegistry, cfg);
    const effectiveCfg = resolvedModel?.config ?? cfg;
    const personaBlock = formatPersonaPromptBlock(activePersona);
    const lore = scanLorebooks(
      lorebookCollection,
      char.id,
      history.map((m) => m.content),
    );
    const baseSys = buildSystemPrompt(char, mm, hasImageGen, currentMemories);
    const sysSections = [
      resolvedModel?.systemPrompt || '',
      ...lore.beforeChar,
      baseSys,
      personaBlock,
      ...lore.afterChar,
      systemPromptOverride.trim()
        ? `[Chat System Prompt Override]\n${systemPromptOverride.trim()}`
        : '',
    ].filter(Boolean);
    const combinedSys = sysSections
      .join('\n\n')
      .replace(/\{\{user\}\}/gi, activePersona?.name || 'User');

    // Insert SillyTavern-style Author's Note & at-depth Lorebook entries
    const historyWithNotes: ChatMessage[] = [...history];
    for (const item of lore.atDepth) {
      const insertAt = Math.max(0, historyWithNotes.length - Math.max(0, item.depth));
      historyWithNotes.splice(insertAt, 0, {
        role: 'system',
        content: `[World Info]\n${item.content}`,
      });
    }
    if (authorsNote.trim()) {
      const insertAt = Math.max(0, historyWithNotes.length - Math.max(0, authorsNoteDepth));
      historyWithNotes.splice(insertAt, 0, {
        role: 'system',
        content: `[Author's Note]\n${authorsNote.trim()}`,
      });
    }

    const fullMessages: ChatMessage[] = [
      { role: 'system', content: combinedSys },
      ...historyWithNotes,
      ...(postHistory.trim()
        ? [
            {
              role: 'system' as const,
              content: `Post-history instructions:
${postHistory}`,
            },
          ]
        : []),
      ...(options?.extraSystemMessages ?? []),
    ];

    const mergedRequestOverrides = sanitizeSamplersForBackend(
      {
        ...(char.sampler_overrides ?? {}),
        ...(resolvedModel?.samplers ?? {}),
      },
      resolvedModel?.backend ?? 'llama.cpp',
    );

    const promptChars = fullMessages.reduce((acc, m) => acc + (m.content?.length || 0), 0);
    turnMetaRef.current = {
      startedAt: Date.now(),
      promptTokens: Math.max(1, Math.round(promptChars / 4)),
      modelId: effectiveCfg.model,
      modelLabel: resolvedModel?.label || effectiveCfg.model,
      backend: resolvedModel?.backend,
      completionMode: resolvedModel?.completionMode || 'chat',
      samplers: Object.keys(mergedRequestOverrides).length > 0 ? mergedRequestOverrides : undefined,
    };

    const chatId = activeChatIdRef.current || '';
    const started = await startChatJob({
      sessionPath: sessionPathRef.current,
      chatId,
      characterId: char.id,
      fullMessages,
      tools,
      config: effectiveCfg,
      imageGenConfig: igCfg,
      disableThinking: !modelThinkingRef.current,
      requestOverrides:
        Object.keys(mergedRequestOverrides).length > 0 ? mergedRequestOverrides : undefined,
      maxIterations: chatModeMaxIterations(chatModeRef.current),
      baseImageUrl: char.character_meta_info?.base_image_url,
      commitToChat: !!chatId,
      replaceLastAssistant: !!options?.replaceLastAssistant,
      userMessage: options?.userMessage
        ? {
            id: options.userMessage.id,
            role: 'user',
            content: options.userMessage.content,
            ...(options.userMessage.imageUrl ? { imageUrl: options.userMessage.imageUrl } : {}),
          }
        : undefined,
      existingSnapshot: {
        version: 1,
        savedAt: Date.now(),
        messages: messagesRef.current as DisplayMessage[],
        chatHistory: chatHistoryRef.current,
        suggestedReplies: suggestedRepliesRef.current,
        swipe: swipeState ?? undefined,
      },
    });

    return attachToChatJob(started.jobId, {
      chatId,
      signal,
      replaceLastAssistant: options?.replaceLastAssistant,
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  // Drop an assistant turn (default: the last one) and let the model answer again.
  // When regenerating the last assistant message, the previous reply is kept as a swipe alternative.
  const handleRegenerate = useCallback(
    async (targetMsg?: CharacterDisplayMessage) => {
      const resolvedActive = resolveActiveModel(modelsRegistry, config);
      const activeCfg = resolvedActive?.config ?? config;
      if (loading || !hasUsableLLMConfig(activeCfg)) return;

      const msgIdx = targetMsg
        ? messages.findIndex((m) => m.id === targetMsg.id)
        : messages.map((m) => m.role).lastIndexOf('assistant');
      if (msgIdx < 0) return;

      const targetDisplay = messages[msgIdx];
      const lastAssistantMsgIdx = messages.map((m) => m.role).lastIndexOf('assistant');
      const isLast = msgIdx === lastAssistantMsgIdx;
      const oldContent = targetDisplay?.content ?? '';
      const oldCanvas = targetDisplay?.canvas ?? null;

      // Build clean history strictly from visible messages before this assistant reply
      const prefixMessages = messages.slice(0, msgIdx);
      const newHistory = messagesToHistory(prefixMessages);
      const targetHistIdx = newHistory.length;

      const continuingSwipe = isLast && swipeState && swipeState.historyIndex === targetHistIdx;
      const baseContents = continuingSwipe
        ? [...swipeState.contents]
        : oldContent
          ? [oldContent]
          : [];
      const baseCanvases = baseContents.map((_, i) =>
        continuingSwipe
          ? (swipeState.canvases?.[i] ?? (i === 0 ? oldCanvas : null))
          : i === 0
            ? oldCanvas
            : null,
      );

      setChatHistory(newHistory);
      setMessages(prefixMessages);
      setSuggestedReplies([]);
      lastAttachedCanvasRef.current = null;
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      try {
        const newContent = await runConversation(newHistory, activeCfg, controller.signal, {
          replaceLastAssistant: true,
        });
        if (newContent) {
          setChatHistory([...newHistory, { role: 'assistant', content: newContent }]);
          setSwipeState({
            historyIndex: newHistory.length,
            index: baseContents.length,
            contents: [...baseContents, newContent],
            canvases: [...baseCanvases, lastAttachedCanvasRef.current],
            modelIds: [
              ...(continuingSwipe && swipeState.modelIds
                ? swipeState.modelIds
                : baseContents.map(() => activeCfg.model)),
              activeCfg.model,
            ],
          });
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          addMessage({
            id: String(Date.now()),
            role: 'assistant',
            content: `Regenerate failed: ${err instanceof Error ? err.message : String(err)}`,
          });
        }
      } finally {
        abortRef.current = null;
        setLoading(false);
      }
    },
    [loading, config, modelsRegistry, addMessage, swipeState, messages, messagesToHistory],
  );

  // Guided Generation (model does NOT see last reply + extra direction) &
  // Correction (model SEES last reply + instruction to revise it).
  const handleRunGuided = useCallback(
    async (mode: 'correction' | 'guided', instruction: string) => {
      const clean = instruction.trim();
      if (!clean || loading || !hasUsableLLMConfig(config)) return;
      const lastAssistant = chatHistory.map((m) => m.role).lastIndexOf('assistant');
      const oldContent = lastAssistant >= 0 ? (chatHistory[lastAssistant]?.content ?? '') : '';
      const oldCanvas = [...messages].reverse().find((m) => m.role === 'assistant')?.canvas ?? null;
      const continuingSwipe = swipeState && swipeState.historyIndex === lastAssistant;
      const baseContents = continuingSwipe
        ? [...swipeState.contents]
        : oldContent
          ? [oldContent]
          : [];
      const baseCanvases = baseContents.map((_, i) =>
        continuingSwipe
          ? (swipeState.canvases?.[i] ?? (i === 0 ? oldCanvas : null))
          : i === 0
            ? oldCanvas
            : null,
      );

      let baseHistory = lastAssistant >= 0 ? chatHistory.slice(0, lastAssistant) : [...chatHistory];
      while (baseHistory.length > 0 && baseHistory[baseHistory.length - 1].role === 'tool') {
        baseHistory = baseHistory.slice(0, -1);
      }

      const extraSystemMessages: ChatMessage[] =
        mode === 'correction' && oldContent
          ? [
              {
                role: 'system',
                content: `[Correction Request]\nYour previous reply was:\n"""\n${oldContent}\n"""\nRewrite your reply following this correction instruction (output only the revised reply in character):\n${clean}`,
              },
            ]
          : [
              {
                role: 'system',
                content: `[Guided Generation Direction]\nFollow this extra direction for your next reply in character:\n${clean}`,
              },
            ];

      setGuidedModal(null);
      setGuidedInstruction('');
      if (lastAssistant >= 0) {
        setChatHistory(baseHistory);
        setMessages((prev) => {
          const next = [...prev];
          while (next.length > 0 && next[next.length - 1].role !== 'user') next.pop();
          return next;
        });
      }
      setSuggestedReplies([]);
      lastAttachedCanvasRef.current = null;
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      try {
        const newContent = await runConversation(baseHistory, config, controller.signal, {
          replaceLastAssistant: lastAssistant >= 0,
          extraSystemMessages,
        });
        if (newContent) {
          setChatHistory([...baseHistory, { role: 'assistant', content: newContent }]);
          if (lastAssistant >= 0) {
            setSwipeState({
              historyIndex: baseHistory.length,
              index: baseContents.length,
              contents: [...baseContents, newContent],
              canvases: [...baseCanvases, lastAttachedCanvasRef.current],
            });
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          addMessage({
            id: String(Date.now()),
            role: 'assistant',
            content: `${mode === 'correction' ? 'Correction' : 'Guided generation'} failed: ${
              err instanceof Error ? err.message : String(err)
            }`,
          });
        }
      } finally {
        abortRef.current = null;
        setLoading(false);
      }
    },
    [loading, config, chatHistory, messages, swipeState, addMessage],
  );

  const handleSwipe = useCallback(
    (delta: number) => {
      if (!swipeState) return;
      const next = swipeState.index + delta;
      if (next < 0 || next >= swipeState.contents.length) return;
      const content = swipeState.contents[next];
      setSwipeState({ ...swipeState, index: next });
      setChatHistory((prev) =>
        prev.map((m, i) => (i === swipeState.historyIndex ? { ...m, content } : m)),
      );
      setMessages((prev) => {
        const idx = prev.map((m) => m.role).lastIndexOf('assistant');
        if (idx < 0) return prev;
        const arr = [...prev];
        arr[idx] = {
          ...arr[idx],
          content,
          reasoning: undefined,
          canvas: swipeState.canvases?.[next] ?? undefined,
        };
        return arr;
      });
    },
    [swipeState],
  );

  const lastAssistantId = [...messages].reverse().find((m) => m.role === 'assistant')?.id;
  const lastHistoryAssistant = chatHistory.map((m) => m.role).lastIndexOf('assistant');
  const chatTransparency = Math.max(0, Math.min(100, character.chat_transparency ?? 0));
  const chatScrim = 1 - chatTransparency / 100;
  const chatScrimMid = chatTransparency === 0 ? 1 : chatScrim * 0.92;
  const chatScrimTop = chatTransparency === 0 ? 1 : chatScrim * 0.78;
  const bubbleOpacity = Math.max(0, Math.min(100, character.bubble_opacity ?? 100));
  const bubbleBlur = Math.max(0, Math.min(30, character.bubble_blur ?? 0));
  const chatBubbleStyle: 'cards' | 'bubbles' =
    character.chat_bubble_style === 'bubbles' ? 'bubbles' : 'cards';
  const chatFontSize = Math.max(11, Math.min(20, character.chat_font_size ?? 13));
  const isMobileImmersion = false;
  // Respect user's exact opacity (so 100% can be fully opaque!).
  const effectiveBubbleOpacity = bubbleOpacity;

  const canvasNode =
    canvas && canvasOpen ? (
      <div
        className={styles.canvasWindow}
        style={{
          left: canvasPos.x,
          top: canvasPos.y,
          width: canvasDimensions().width,
          height: canvasDimensions().height,
        }}
        data-testid="canvas-window"
      >
        <div className={styles.canvasHeader} onPointerDown={handleCanvasDragStart}>
          <button
            className={styles.canvasIconBtn}
            onClick={() => setShowCanvasHistory((v) => !v)}
            title="Canvas history"
            data-testid="canvas-menu"
          >
            <Menu size={15} />
          </button>
          <span className={styles.canvasTitle}>{canvas.title}</span>
          <button
            className={styles.canvasIconBtn}
            onClick={downloadCanvas}
            title="Download HTML"
            data-testid="canvas-download"
          >
            <Download size={15} />
          </button>
          <button
            className={styles.canvasClose}
            onClick={closeCanvas}
            title="Close canvas"
            data-testid="canvas-close"
          >
            <X size={16} />
          </button>
        </div>
        {showCanvasHistory && (
          <div className={styles.canvasHistoryList} data-testid="canvas-history">
            {canvasHistory.length === 0 && (
              <div className={styles.canvasHistoryEmpty}>No saved canvases</div>
            )}
            {canvasHistory.map((entry) => (
              <div key={entry.id} className={styles.canvasHistoryRow}>
                <button
                  className={`${styles.canvasHistoryItem} ${
                    entry.id === canvas.id ? styles.canvasHistoryActive : ''
                  }`}
                  onClick={() => selectCanvasEntry(entry)}
                >
                  <span className={styles.canvasHistoryTitle}>{entry.title}</span>
                  <span className={styles.canvasHistoryDate}>
                    {new Date(entry.updatedAt).toLocaleString()}
                  </span>
                </button>
                <button
                  className={styles.canvasHistoryDelete}
                  onClick={() => handleDeleteCanvas(entry.id)}
                  title="Delete canvas"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
        <iframe
          ref={canvasIframeRef}
          className={styles.canvasFrame}
          title={canvas.title}
          srcDoc={`<base href="${window.location.origin}/"><style>html,body{overflow-y:auto!important;max-width:100%!important;box-sizing:border-box;}</style>${SANDBOX_BRIDGE}${canvas.html}`}
          sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox"
          allow="clipboard-write; fullscreen"
          data-testid="canvas-frame"
        />
      </div>
    ) : null;

  const hasOpenChatModal = !!(
    editingMessageId ||
    showPromptsModal ||
    guidedModal ||
    showChatSettings ||
    showSamplersModal ||
    showChatList ||
    showModelSwitcher
  );
  if (!visible && !hasOpenChatModal) return <>{canvasNode}</>;

  const activeResolvedModel = resolveActiveModel(modelsRegistry, config);
  const activeModelLabel = activeResolvedModel?.displayName || config?.model?.trim() || 'No model';
  const approxTokenCount = Math.ceil(
    chatHistory.reduce((n, m) => n + (m.content?.length || 0), 0) / 4,
  );
  const characterAvatarUrl =
    character.character_meta_info?.avatar_img_url ||
    character.character_meta_info?.base_image_url ||
    '';
  const characterInitial = (character.character_name || 'A').trim().charAt(0).toUpperCase();
  const toggleModelThinking = () =>
    setModelThinking((v) => {
      const next = !v;
      try {
        localStorage.setItem('openroom-model-thinking', next ? 'on' : 'off');
      } catch {
        // ignore
      }
      return next;
    });
  const collapsedBarActive = isMobileCollapsed && mobileDragPx === null;
  const immersionCollapsed = isMobileImmersion && collapsedBarActive;
  const mobileKeyboardStyle: React.CSSProperties = (() => {
    const availH = mobileViewport ? mobileViewport.height : window.innerHeight;
    if (mobileChatFull) {
      return {
        top: `${mobileViewport?.offsetTop ?? 0}px`,
        bottom: 0,
        height: `${availH}px`,
        maxHeight: `${availH}px`,
        borderRadius: 0,
      };
    }
    const baseH = mobileViewport?.baselineHeight ?? window.innerHeight;
    const desiredPx = Math.round((mobileChatHeight / 100) * baseH);
    const clampedH = Math.min(availH, Math.max(Math.min(180, availH), desiredPx));
    return {
      top: 'auto',
      bottom: 0,
      height: `${clampedH}px`,
      maxHeight: `${availH}px`,
    };
  })();

  const desktopPanelStyle: React.CSSProperties = desktopFloat
    ? {
        left: `${desktopFloat.x}px`,
        top: `${desktopFloat.y}px`,
        right: 'auto',
        bottom: 'auto',
        width: `${desktopFloat.width}px`,
        height: `${desktopFloat.height}px`,
      }
    : {
        width: `${effectiveDesktopWidth}px`,
      };

  return (
    <>
      {!isMobile && desktopSnapPreview && (
        <div
          className={styles.desktopSnapGhost}
          style={{ width: `${defaultDesktopWidth}px` }}
          aria-hidden="true"
        />
      )}

      {isMobile && collapsedBarActive && mobileToast && (
        <div
          className={styles.mobileToast}
          onClick={() => {
            setMobileToast(null);
            setMobileUnread(false);
            setMobileChatFull(false);
            setMobileChatHeight((h) => Math.max(32, Math.min(42, h)));
            onMobileCollapsedChange?.(false);
          }}
          data-testid="mobile-chat-toast"
        >
          <div className={styles.mobileToastHeader}>
            <span className={styles.mobileToastName}>{mobileToast.characterName}</span>
            <button
              type="button"
              className={styles.mobileToastClose}
              onClick={(e) => {
                e.stopPropagation();
                setMobileToast(null);
              }}
              aria-label="Dismiss notification"
            >
              <X size={12} />
            </button>
          </div>
          <div className={styles.mobileToastBody}>{mobileToast.text}</div>
        </div>
      )}

      <div
        ref={panelRef}
        className={`${styles.panel} ${
          character.avatar_mode === 'card' || character.animated_bg_enabled ? styles.cardOnly : ''
        } ${collapsedBarActive && !isMobileImmersion ? styles.mobileCollapsed : ''} ${
          isMobileImmersion ? styles.mobileImmersion : ''
        } ${immersionCollapsed ? styles.mobileImmersionCollapsed : ''} ${
          !isMobile && desktopFloat ? styles.desktopFloating : ''
        }`}
        data-testid="chat-panel"
        style={
          {
            ...(zIndex !== null && zIndex !== undefined ? { zIndex } : {}),
            ...(isMobile
              ? mobileKeyboardActive
                ? mobileKeyboardStyle
                : immersionCollapsed
                  ? {
                      height: '18px',
                      minHeight: 0,
                      maxHeight: '18px',
                    }
                  : isMobileImmersion
                    ? {
                        height: `${immersionHeightDvh}dvh`,
                        minHeight: '200px',
                        maxHeight: 'calc(100dvh - 34px)',
                      }
                    : mobileDragPx !== null
                      ? {
                          height: `${Math.round(mobileDragPx)}px`,
                          minHeight: 0,
                          maxHeight: 'calc(100dvh - 34px)',
                        }
                      : collapsedBarActive
                        ? {
                            height: 'auto',
                            minHeight: 0,
                            maxHeight: 'calc(100dvh - 34px)',
                          }
                        : {
                            height: mobileChatFull
                              ? 'calc(100dvh - 34px)'
                              : `${mobileChatHeight}dvh`,
                            maxHeight: 'calc(100dvh - 34px)',
                          }
              : desktopPanelStyle),
            '--chat-scrim': String(chatScrim),
            '--chat-scrim-mid': String(chatScrimMid),
            '--chat-scrim-top': String(chatScrimTop),
            '--chat-blur': `${Math.max(0, Math.min(20, character.chat_blur ?? 10))}px`,
            '--bubble-opacity': `${effectiveBubbleOpacity}%`,
            '--bubble-blur': `${bubbleBlur}px`,
            '--chat-font-size': `${chatFontSize}px`,
          } as React.CSSProperties
        }
        onMouseDown={onFocus}
        onClick={() => {
          if (openBubbleMenuId) setOpenBubbleMenuId(null);
          if (showComposerMenu) setShowComposerMenu(false);
          if (showModelSwitcher) setShowModelSwitcher(false);
        }}
      >
        {!isMobile && (
          <div
            className={styles.desktopResizeHandle}
            onPointerDown={handleDesktopResizeStart}
            title="Drag to resize chat width"
            data-testid="desktop-chat-resize"
          />
        )}

        {/* Left: Character Avatar (hidden when Live2D interactive stage is active) */}
        {!character.live2d_model_id && (
          <div className={styles.avatarSide}>
            <CharacterAvatar
              character={character}
              emotion={currentEmotion}
              onEmotionEnd={() => setCurrentEmotion(undefined)}
            />
          </div>
        )}

        {/* Right: Chat */}
        <div className={styles.chatSide}>
          {immersionCollapsed ? (
            <div
              className={styles.immersionCollapsedStrip}
              onPointerDown={handleImmersionDragStart}
              title="Tap or drag up to open immersion chat"
              data-testid="immersion-collapsed-strip"
            />
          ) : isMobileImmersion ? (
            <div
              className={styles.immersionDragEdge}
              onPointerDown={handleImmersionDragStart}
              title="Drag down to collapse immersion chat"
              data-testid="immersion-drag-edge"
            >
              <span className={styles.immersionDragPill} />
            </div>
          ) : isMobile ? (
            <div
              ref={headerRef}
              className={`${styles.header} ${styles.mobileHeader}`}
              onPointerDown={handleHeaderPointerDown}
              data-testid="chat-header"
            >
              <span className={styles.mobileGrabber} aria-hidden="true" />
              <div className={styles.mobileHeaderRow}>
                <div className={styles.mobileHeaderLeft}>
                  <span
                    className={`${styles.mobileStatusDot} ${
                      loading
                        ? styles.mobileStatusPulse
                        : mobileUnread
                          ? styles.mobileStatusActive
                          : styles.mobileStatusIdle
                    }`}
                    title={
                      loading
                        ? `${character.character_name} is replying…`
                        : mobileUnread
                          ? 'New message'
                          : 'No new messages'
                    }
                    data-testid="chat-status-dot"
                  />
                  <span
                    className={styles.mobileModelName}
                    title={character.character_name}
                    data-testid="chat-header-character"
                  >
                    {character.character_name}
                  </span>
                </div>
                {!collapsedBarActive && (
                  <span
                    className={styles.promptStats}
                    title="Approximate prompt size (characters / 4)"
                    data-testid="chat-token-count"
                  >
                    ~{approxTokenCount.toLocaleString()} tok
                  </span>
                )}
              </div>
            </div>
          ) : (
            <>
              <div
                className={`${styles.header} ${styles.desktopHeader}`}
                onPointerDown={handleDesktopHeaderDragStart}
                onDoubleClick={() => {
                  if (desktopFloat) {
                    setDesktopFloat(null);
                    setDesktopWidth(null);
                  }
                }}
                title="Drag to move chat; drag to right edge or double-click to dock"
                data-testid="chat-header"
              >
                <div className={styles.headerLeft}>
                  <button
                    type="button"
                    className={styles.desktopMenuBtn}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowDesktopChatsSidebar((v) => !v);
                    }}
                    title="Recent chats"
                    aria-label="Recent chats"
                    data-testid="desktop-chats-sidebar-btn"
                  >
                    <PanelLeft size={15} />
                  </button>
                  <span className={styles.desktopCharName} data-testid="chat-header-character">
                    {character.character_name}
                  </span>
                  <span
                    className={styles.desktopActiveModelBadge}
                    title={`Active model: ${activeModelLabel}`}
                    data-testid="chat-active-model"
                  >
                    {activeModelLabel}
                  </span>
                </div>
                <span
                  className={styles.promptStats}
                  title="Approximate prompt size (characters / 4)"
                  data-testid="chat-token-count"
                >
                  ~{approxTokenCount.toLocaleString()} tok
                </span>
              </div>
              <div className={styles.desktopChatTabs} data-testid="desktop-chat-tabs">
                {openChatTabIds
                  .map((id) => chatIndex.find((e) => e.id === id))
                  .filter((e): e is ChatEntry => !!e)
                  .map((entry) => (
                    <div
                      key={entry.id}
                      className={`${styles.desktopChatTab} ${
                        entry.id === activeChatId ? styles.desktopChatTabActive : ''
                      }`}
                      data-testid={`desktop-chat-tab-${entry.id}`}
                    >
                      <button
                        type="button"
                        className={styles.desktopChatTabLabel}
                        onClick={() => void handleSwitchChat(entry.id)}
                        title={entry.title}
                      >
                        <span>{entry.title}</span>
                      </button>
                      {openChatTabIds.length > 1 && (
                        <button
                          type="button"
                          className={styles.desktopChatTabClose}
                          title="Close tab"
                          aria-label={`Close ${entry.title} tab`}
                          data-testid={`desktop-chat-tab-close-${entry.id}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            const idx = openChatTabIds.indexOf(entry.id);
                            const nextTabs = openChatTabIds.filter((t) => t !== entry.id);
                            setOpenChatTabIds(nextTabs);
                            if (entry.id === activeChatId && nextTabs.length > 0) {
                              const fallbackId = nextTabs[Math.min(idx, nextTabs.length - 1)];
                              void handleSwitchChat(fallbackId);
                            }
                          }}
                        >
                          <X size={10} />
                        </button>
                      )}
                    </div>
                  ))}
                <button
                  type="button"
                  className={styles.desktopChatTabNew}
                  onClick={() => void handleNewChat()}
                  title="New chat"
                  aria-label="New chat"
                  data-testid="desktop-chat-tab-new"
                >
                  <Plus size={12} />
                </button>
              </div>
            </>
          )}

          {/* Story Mode stage strip — placed cleanly under the top bar so it never overlaps the model switcher */}
          {modManager && !collapsedBarActive && !isMobileImmersion && (
            <div
              className={styles.stageSubBar}
              onClick={(e) => {
                e.stopPropagation();
                setShowModPanel(true);
              }}
              data-testid="stage-sub-bar"
            >
              <StageIndicator modManager={modManager} />
            </div>
          )}

          {imageStatus && (
            <div className={styles.imageStatus} data-testid="image-status">
              <span className={styles.imageStatusDot} data-status={imageStatus.status} />
              {imageStatus.status === 'error'
                ? `Image failed: ${imageStatus.error || 'unknown error'}`
                : imageStatus.status === 'done'
                  ? 'Image ready — saved to Album & Image Studio'
                  : `Generating image${imageStatus.prompt ? `: ${imageStatus.prompt.slice(0, 80)}` : '…'}`}
              {(imageStatus.status === 'queued' || imageStatus.status === 'generating') && (
                <button
                  className={styles.imageStatusCancel}
                  onClick={handleStop}
                  data-testid="image-cancel"
                >
                  Cancel
                </button>
              )}
            </div>
          )}

          <div
            ref={messagesContainerRef}
            className={`${styles.messages} ${chatBubbleStyle === 'cards' ? styles.stMessages : ''}`}
            data-testid="chat-messages"
            onScroll={handleMessagesScroll}
          >
            {messages.length === 0 && (
              <div className={styles.emptyState}>
                {hasUsableLLMConfig(config)
                  ? `${character.character_name} is ready to chat...`
                  : 'Open settings to configure your LLM connection'}
              </div>
            )}
            {messages.map((msg, idx) => {
              // Standard chat grouping: show avatar & author name only on first message
              // of a consecutive run from that speaker (skipping tool info rows).
              let prevSpeakerRole: string | null = null;
              for (let p = idx - 1; p >= 0; p--) {
                if (messages[p].role === 'user' || messages[p].role === 'assistant') {
                  prevSpeakerRole = messages[p].role;
                  break;
                }
              }
              const isGroupStart =
                (msg.role === 'assistant' || msg.role === 'user') && prevSpeakerRole !== msg.role;
              const isLastAssistant = msg.role === 'assistant' && msg.id === lastAssistantId;
              const hasActiveSwipe =
                isLastAssistant && swipeState && swipeState.historyIndex === lastHistoryAssistant;
              const swipeTotal = hasActiveSwipe ? swipeState.contents.length : 1;
              const swipeCurrent = hasActiveSwipe ? swipeState.index + 1 : 1;
              const msgApproxTok =
                msg.stats?.completionTokens ??
                Math.max(1, Math.round((msg.content?.length || 0) / 4));
              const speakerNum = messages.slice(0, idx + 1).filter((m) => m.role !== 'tool').length;

              if (msg.role === 'tool') {
                return (
                  <div
                    key={msg.id}
                    data-testid="chat-message"
                    className={`${styles.message} ${styles.toolInfo}`}
                  >
                    {msg.content}
                  </div>
                );
              }

              // Cards layout: SillyTavern-style full-width spacious card layout
              if (chatBubbleStyle === 'cards') {
                const authorLabel =
                  msg.role === 'assistant'
                    ? character.character_name
                    : msg.authorName || activePersona?.name || 'You';
                const avatarSrc =
                  msg.role === 'assistant'
                    ? characterAvatarUrl
                    : msg.authorAvatar || activePersona?.avatarUrl;
                const avatarInitial =
                  msg.role === 'assistant'
                    ? characterInitial
                    : authorLabel.slice(0, 1).toUpperCase();

                return (
                  <div
                    key={msg.id}
                    data-testid="chat-message"
                    className={`${styles.stCard} ${
                      msg.role === 'user' ? styles.stCardUser : styles.stCardAssistant
                    }`}
                    onPointerDown={(e) => {
                      if (!isLastAssistant || loading) return;
                      bubbleSwipeRef.current = {
                        msgId: msg.id,
                        startX: e.clientX,
                        startY: e.clientY,
                      };
                    }}
                    onPointerUp={(e) => {
                      const sw = bubbleSwipeRef.current;
                      bubbleSwipeRef.current = null;
                      if (!sw || sw.msgId !== msg.id || !isLastAssistant || loading) return;
                      const dx = e.clientX - sw.startX;
                      const dy = e.clientY - sw.startY;
                      if (Math.abs(dx) < 54 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
                      if (dx < 0) {
                        if (hasActiveSwipe && swipeState.index < swipeState.contents.length - 1) {
                          handleSwipe(1);
                        } else {
                          void handleRegenerate(msg);
                        }
                      } else if (dx > 0 && hasActiveSwipe && swipeState.index > 0) {
                        handleSwipe(-1);
                      }
                    }}
                    onPointerCancel={() => {
                      bubbleSwipeRef.current = null;
                    }}
                  >
                    <div className={styles.stAvatarRail}>
                      {avatarSrc ? (
                        <img
                          src={avatarSrc}
                          alt={authorLabel}
                          className={styles.stAvatar}
                          data-testid={
                            msg.role === 'assistant' ? 'assistant-avatar' : 'user-avatar'
                          }
                        />
                      ) : (
                        <div
                          className={`${styles.stAvatarFallback} ${
                            msg.role === 'user' ? styles.userAvatarFallback : ''
                          }`}
                          data-testid={
                            msg.role === 'assistant' ? 'assistant-avatar' : 'user-avatar'
                          }
                        >
                          {avatarInitial}
                        </div>
                      )}
                      <span className={styles.stMetaTag}>#{speakerNum}</span>
                      <span className={styles.stMetaTag}>{msgApproxTok}t</span>
                    </div>

                    <div className={styles.stBodyCol}>
                      <div className={styles.stHeaderRow}>
                        <span className={styles.stAuthor} data-testid="bubble-author">
                          {authorLabel}
                        </span>
                        {!loading && isLastAssistant && (
                          <div
                            className={styles.bubbleSwipeBadge}
                            data-testid="swipe-row"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              className={styles.swipeArrowBtn}
                              onClick={() => handleSwipe(-1)}
                              disabled={!hasActiveSwipe || swipeState.index === 0}
                              title="Previous swipe"
                              data-testid="swipe-prev"
                            >
                              ‹
                            </button>
                            <span
                              className={styles.swipeCounterText}
                              title="Swipe left or click › to generate a new reply"
                              data-testid="swipe-counter"
                            >
                              {swipeCurrent}/{swipeTotal}
                            </span>
                            <button
                              type="button"
                              className={styles.swipeArrowBtn}
                              onClick={() => {
                                if (
                                  hasActiveSwipe &&
                                  swipeState.index < swipeState.contents.length - 1
                                ) {
                                  handleSwipe(1);
                                } else {
                                  void handleRegenerate(msg);
                                }
                              }}
                              title={
                                hasActiveSwipe && swipeState.index < swipeState.contents.length - 1
                                  ? 'Next swipe'
                                  : 'Generate new swipe'
                              }
                              data-testid="swipe-next"
                            >
                              ›
                            </button>
                          </div>
                        )}
                      </div>

                      {!loading && (
                        <div
                          className={styles.stActionRow}
                          data-testid="bubble-action-strip"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            className={styles.stActionBtn}
                            onClick={() => startEditMessage(msg)}
                            title="Edit message"
                            data-testid="message-edit"
                          >
                            <Pencil size={12} />
                          </button>
                          <button
                            type="button"
                            className={styles.stActionBtn}
                            onClick={() => handleCopyMessage(msg)}
                            title="Copy"
                            data-testid="message-copy"
                          >
                            {copiedMessageId === msg.id ? <Check size={12} /> : <Copy size={12} />}
                          </button>
                          <button
                            type="button"
                            className={styles.stActionBtn}
                            onClick={() => void handleBranchFromMessage(msg)}
                            title="Branch from here"
                            data-testid="message-branch"
                          >
                            <GitBranch size={12} />
                          </button>
                          <button
                            type="button"
                            className={styles.stActionBtn}
                            onClick={() => handleDeleteMessage(msg)}
                            title="Delete"
                            data-testid="message-delete"
                          >
                            <Trash2 size={12} />
                          </button>
                          {isLastAssistant && (
                            <button
                              type="button"
                              className={styles.stActionBtn}
                              onClick={() => void handleContinue()}
                              title="Continue"
                              data-testid="continue-btn"
                            >
                              <ArrowRightToLine size={12} />
                            </button>
                          )}
                        </div>
                      )}

                      {msg.role === 'assistant' && msg.reasoning && (
                        <div className={styles.inlineThinking}>
                          <button
                            type="button"
                            className={styles.inlineThinkingToggle}
                            onClick={() => toggleThinkingBlock(msg.id)}
                            data-testid="thinking-block-toggle"
                          >
                            <Brain size={11} />
                            <span>Thinking</span>
                            {expandedThinkingIds[msg.id] ? (
                              <ChevronDown size={11} />
                            ) : (
                              <ChevronRight size={11} />
                            )}
                          </button>
                          {expandedThinkingIds[msg.id] && (
                            <pre className={styles.inlineThinkingBody}>{msg.reasoning}</pre>
                          )}
                        </div>
                      )}

                      <div className={styles.stMessageText}>
                        {msg.role === 'assistant' ? renderMessageContent(msg.content) : msg.content}
                      </div>

                      {msg.imageUrl && (
                        <img src={msg.imageUrl} alt="Generated" className={styles.messageImage} />
                      )}
                      {msg.role === 'assistant' &&
                        ((msg.toolCalls && msg.toolCalls.length > 0) ||
                          (msg.replayActions && msg.replayActions.length > 0) ||
                          msg.canvas) && (
                          <ActionsTaken
                            calls={msg.toolCalls}
                            replayActions={msg.replayActions}
                            canvas={msg.canvas}
                            onReplay={handleReplayAction}
                          />
                        )}
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={msg.id}
                  className={`${styles.msgRow} ${
                    msg.role === 'user' ? styles.msgRowUser : styles.msgRowAssistant
                  } ${isGroupStart ? styles.msgRowGroupStart : styles.msgRowContinuation}`}
                >
                  {msg.role === 'assistant' && (
                    <div className={styles.avatarCol}>
                      {isGroupStart ? (
                        characterAvatarUrl ? (
                          <img
                            src={characterAvatarUrl}
                            alt={character.character_name}
                            className={styles.bubbleAvatar}
                            data-testid="assistant-avatar"
                          />
                        ) : (
                          <div
                            className={styles.bubbleAvatarFallback}
                            data-testid="assistant-avatar"
                          >
                            {characterInitial}
                          </div>
                        )
                      ) : (
                        <div className={styles.bubbleAvatarSpacer} />
                      )}
                    </div>
                  )}

                  <div
                    className={`${styles.bubbleCol} ${
                      msg.role === 'user' ? styles.bubbleColUser : styles.bubbleColAssistant
                    }`}
                  >
                    <div
                      data-testid="chat-message"
                      className={`${styles.message} ${
                        msg.role === 'user' ? styles.user : styles.assistant
                      }`}
                      onPointerDown={(e) => {
                        if (!isLastAssistant || loading) return;
                        bubbleSwipeRef.current = {
                          msgId: msg.id,
                          startX: e.clientX,
                          startY: e.clientY,
                        };
                      }}
                      onPointerUp={(e) => {
                        const sw = bubbleSwipeRef.current;
                        bubbleSwipeRef.current = null;
                        if (!sw || sw.msgId !== msg.id || !isLastAssistant || loading) return;
                        const dx = e.clientX - sw.startX;
                        const dy = e.clientY - sw.startY;
                        if (Math.abs(dx) < 54 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
                        if (dx < 0) {
                          // Swipe left -> next swipe or generate new swipe (SillyTavern style)
                          if (hasActiveSwipe && swipeState.index < swipeState.contents.length - 1) {
                            handleSwipe(1);
                          } else {
                            void handleRegenerate(msg);
                          }
                        } else if (dx > 0 && hasActiveSwipe && swipeState.index > 0) {
                          // Swipe right -> previous swipe
                          handleSwipe(-1);
                        }
                      }}
                      onPointerCancel={() => {
                        bubbleSwipeRef.current = null;
                      }}
                    >
                      <div className={styles.bubbleTopRow}>
                        {isGroupStart ? (
                          <span className={styles.bubbleAuthor} data-testid="bubble-author">
                            {msg.role === 'assistant'
                              ? character.character_name
                              : msg.authorName || activePersona?.name || 'You'}
                          </span>
                        ) : (
                          <span />
                        )}

                        {!loading && isLastAssistant && (
                          <div
                            className={styles.bubbleSwipeBadge}
                            data-testid="swipe-row"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {!isMobileImmersion && (
                              <button
                                type="button"
                                className={styles.swipeArrowBtn}
                                onClick={() => handleSwipe(-1)}
                                disabled={!hasActiveSwipe || swipeState.index === 0}
                                title="Previous swipe"
                                data-testid="swipe-prev"
                              >
                                ‹
                              </button>
                            )}
                            <span
                              className={styles.swipeCounterText}
                              title="Swipe left on this bubble to generate a new reply"
                              data-testid="swipe-counter"
                            >
                              {swipeCurrent}/{swipeTotal}
                            </span>
                            {!isMobileImmersion && (
                              <button
                                type="button"
                                className={styles.swipeArrowBtn}
                                onClick={() => {
                                  if (
                                    hasActiveSwipe &&
                                    swipeState.index < swipeState.contents.length - 1
                                  ) {
                                    handleSwipe(1);
                                  } else {
                                    void handleRegenerate(msg);
                                  }
                                }}
                                title={
                                  hasActiveSwipe &&
                                  swipeState.index < swipeState.contents.length - 1
                                    ? 'Next swipe'
                                    : 'Generate new swipe'
                                }
                                data-testid="swipe-next"
                              >
                                ›
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {msg.role === 'assistant' && msg.reasoning && (
                        <div className={styles.inlineThinking}>
                          <button
                            type="button"
                            className={styles.inlineThinkingToggle}
                            onClick={() => toggleThinkingBlock(msg.id)}
                            data-testid="thinking-block-toggle"
                          >
                            <Brain size={11} />
                            <span>Thinking</span>
                            {expandedThinkingIds[msg.id] ? (
                              <ChevronDown size={11} />
                            ) : (
                              <ChevronRight size={11} />
                            )}
                          </button>
                          {expandedThinkingIds[msg.id] && (
                            <pre className={styles.inlineThinkingBody}>{msg.reasoning}</pre>
                          )}
                        </div>
                      )}

                      {msg.role === 'assistant' ? renderMessageContent(msg.content) : msg.content}
                      {msg.imageUrl && (
                        <img src={msg.imageUrl} alt="Generated" className={styles.messageImage} />
                      )}
                      {msg.role === 'assistant' &&
                        ((msg.toolCalls && msg.toolCalls.length > 0) ||
                          (msg.replayActions && msg.replayActions.length > 0) ||
                          msg.canvas) && (
                          <ActionsTaken
                            calls={msg.toolCalls}
                            replayActions={msg.replayActions}
                            canvas={msg.canvas}
                            onReplay={handleReplayAction}
                          />
                        )}

                      {/* Bottom-left inline bubble actions (no popup menu!) */}
                      {!loading && (
                        <div
                          className={styles.bubbleBottomActions}
                          data-testid="bubble-action-strip"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            className={styles.bubbleInlineActionBtn}
                            onClick={() => startEditMessage(msg)}
                            title="Edit message"
                            data-testid="message-edit"
                          >
                            <Pencil size={12} />
                          </button>
                          <button
                            type="button"
                            className={styles.bubbleInlineActionBtn}
                            onClick={() => handleCopyMessage(msg)}
                            title="Copy"
                            data-testid="message-copy"
                          >
                            {copiedMessageId === msg.id ? <Check size={12} /> : <Copy size={12} />}
                          </button>
                          <button
                            type="button"
                            className={styles.bubbleInlineActionBtn}
                            onClick={() => void handleBranchFromMessage(msg)}
                            title="Branch from here"
                            data-testid="message-branch"
                          >
                            <GitBranch size={12} />
                          </button>
                          <button
                            type="button"
                            className={styles.bubbleInlineActionBtn}
                            onClick={() => handleDeleteMessage(msg)}
                            title="Delete"
                            data-testid="message-delete"
                          >
                            <Trash2 size={12} />
                          </button>
                          {isLastAssistant && (
                            <button
                              type="button"
                              className={styles.bubbleInlineActionBtn}
                              onClick={() => void handleContinue()}
                              title="Continue (raw text completion)"
                              data-testid="continue-btn"
                            >
                              <ArrowRightToLine size={12} />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {msg.role === 'user' && (
                    <div className={styles.avatarCol}>
                      {isGroupStart ? (
                        msg.authorAvatar || activePersona?.avatarUrl ? (
                          <img
                            src={msg.authorAvatar || activePersona?.avatarUrl}
                            alt={msg.authorName || activePersona?.name || 'You'}
                            className={styles.bubbleAvatar}
                            data-testid="user-avatar"
                          />
                        ) : (
                          <div
                            className={`${styles.bubbleAvatarFallback} ${styles.userAvatarFallback}`}
                            data-testid="user-avatar"
                          >
                            {(msg.authorName || activePersona?.name || 'Y')
                              .slice(0, 1)
                              .toUpperCase()}
                          </div>
                        )
                      ) : (
                        <div className={styles.bubbleAvatarSpacer} />
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {loading && (
              <div
                className={`${styles.msgRow} ${styles.msgRowAssistant} ${styles.msgRowGroupStart}`}
              >
                <div className={styles.avatarCol}>
                  {characterAvatarUrl ? (
                    <img
                      src={characterAvatarUrl}
                      alt={character.character_name}
                      className={styles.bubbleAvatar}
                    />
                  ) : (
                    <div className={styles.bubbleAvatarFallback}>{characterInitial}</div>
                  )}
                </div>
                <div className={`${styles.bubbleCol} ${styles.bubbleColAssistant}`}>
                  <div
                    data-testid="chat-streaming-message"
                    className={`${styles.message} ${styles.assistant}`}
                  >
                    <div className={styles.bubbleTopRow}>
                      <span className={styles.bubbleAuthor}>{character.character_name}</span>
                    </div>
                    {streamingReasoning ? (
                      <div className={styles.inlineThinking}>
                        <button
                          type="button"
                          className={`${styles.inlineThinkingToggle} ${styles.inlineThinkingLive}`}
                          onClick={() => toggleThinkingBlock('__streaming__')}
                          data-testid="thinking-block-toggle"
                        >
                          <Brain size={11} />
                          <span>Thinking…</span>
                          {expandedThinkingIds['__streaming__'] ? (
                            <ChevronDown size={11} />
                          ) : (
                            <ChevronRight size={11} />
                          )}
                        </button>
                        {expandedThinkingIds['__streaming__'] && (
                          <pre className={styles.inlineThinkingBody}>{streamingReasoning}</pre>
                        )}
                      </div>
                    ) : null}
                    {streamingText ? (
                      renderMessageContent(streamingText)
                    ) : videoProgress ? (
                      <div className={styles.videoProgressWrap}>
                        <span>{videoProgress.label}</span>
                        <div className={styles.videoProgressTrack}>
                          <div
                            className={styles.videoProgressFill}
                            style={{ width: `${videoProgress.percent}%` }}
                          />
                        </div>
                      </div>
                    ) : !streamingReasoning ? (
                      <span className={styles.streamingStatusText}>
                        {activeToolStatus || 'Thinking…'}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
            )}
            {/* Open WebUI-style Multi-Model Compare Columns */}
            {compareRun && (
              <div className={styles.compareWrap} data-testid="compare-grid">
                <div className={styles.compareHeader}>
                  <span>Multi-Model Compare ({compareRun.results.length} models)</span>
                  <button
                    type="button"
                    className={styles.iconBtn}
                    onClick={() => setCompareRun(null)}
                    title="Dismiss compare"
                  >
                    <X size={13} />
                  </button>
                </div>
                <div className={styles.compareGrid}>
                  {compareRun.results.map((res, idx) => (
                    <div
                      key={res.key}
                      className={styles.compareCol}
                      data-testid={`compare-col-${idx}`}
                    >
                      <div className={styles.compareColHead}>
                        <span className={styles.compareModelName}>{res.label}</span>
                        {res.stats && (
                          <span className={styles.compareStats}>
                            ~{res.stats.completionTokens} tok ·{' '}
                            {((res.stats.durationMs || 0) / 1000).toFixed(1)}s
                          </span>
                        )}
                      </div>
                      <div className={styles.compareColBody}>
                        {res.status === 'running' ? (
                          <span className={styles.streamingStatusText}>Generating…</span>
                        ) : res.status === 'error' ? (
                          <span style={{ color: '#f87171', fontSize: 12 }}>Error: {res.error}</span>
                        ) : (
                          renderMessageContent(res.content)
                        )}
                      </div>
                      {res.status === 'done' && (
                        <button
                          type="button"
                          className={styles.comparePickBtn}
                          onClick={() => handlePickCompareWinner(idx)}
                          data-testid={`compare-pick-${idx}`}
                        >
                          <Check size={12} /> Keep this reply
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Active Compare Bar (non-immersion, 2+ models selected) */}
          {!immersion && compareTargets.length > 0 && (
            <div className={styles.compareBar} data-testid="compare-bar">
              <span className={styles.compareBarLabel}>
                {compareTargets.length >= 2 ? 'Compare ON:' : 'Pick 1 more to compare:'}
              </span>
              <div className={styles.compareChips}>
                {compareTargets.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    className={styles.compareChip}
                    onClick={() => toggleCompareTarget(t)}
                    title="Remove from compare"
                  >
                    {t.label} ×
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={styles.compareClearBtn}
                onClick={() => setCompareTargets([])}
              >
                Clear
              </button>
            </div>
          )}

          {/* Suggested Replies (off by default) */}
          {suggestedReplies.length > 0 &&
            !loading &&
            character.suggested_replies_enabled === true && (
              <div className={styles.suggestedReplies}>
                {suggestedReplies.map((reply, i) => (
                  <button
                    key={i}
                    className={styles.suggestedReply}
                    onClick={() => handleSend(reply)}
                  >
                    {reply}
                  </button>
                ))}
              </div>
            )}

          {/* Pending attached/pasted image preview */}
          {pendingImage && (
            <div className={styles.pendingImageBar} data-testid="chat-pending-image">
              <img src={pendingImage} alt="Attached preview" className={styles.pendingImageThumb} />
              <span className={styles.pendingImageLabel}>Image attached (vision)</span>
              <button
                type="button"
                className={styles.pendingImageRemove}
                onClick={() => setPendingImage(null)}
                title="Remove attached image"
                data-testid="chat-pending-image-remove"
              >
                <X size={13} />
              </button>
            </div>
          )}

          <div
            className={styles.inputArea}
            onClick={(e) => {
              if (showComposerMenu) e.stopPropagation();
            }}
          >
            <input
              ref={chatImageInputRef}
              type="file"
              accept="image/*"
              hidden
              data-testid="chat-image-file-input"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) attachImageFile(file);
                e.target.value = '';
              }}
            />
            <div className={styles.composerMenuWrap}>
              <button
                ref={composerMenuBtnRef}
                type="button"
                className={styles.composerSideBtn}
                onClick={(e) => {
                  e.stopPropagation();
                  handleToggleComposerMenu();
                }}
                title="Chat menu"
                aria-label="Chat menu"
                data-testid="composer-menu-btn"
              >
                <Menu size={isMobile ? 15 : 17} />
              </button>
              {agentMode && (
                <span
                  className={styles.agentModeBadge}
                  title="Agent mode (pi) is on: messages run through pi"
                  data-testid="agent-mode-badge"
                >
                  π
                </span>
              )}
            </div>
            <textarea
              ref={chatInputRef}
              className={styles.input}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={(e) => {
                const items = Array.from(e.clipboardData?.items ?? []);
                for (const item of items) {
                  if (item.kind === 'file' && item.type.startsWith('image/')) {
                    const file = item.getAsFile();
                    if (file) {
                      e.preventDefault();
                      attachImageFile(file);
                      return;
                    }
                  }
                }
              }}
              onFocus={() => {
                if (isMobile) setChatInputFocused(true);
              }}
              onBlur={() => {
                if (isMobile) {
                  setChatInputFocused(false);
                  setTimeout(() => window.scrollTo(0, 0), 50);
                }
              }}
              placeholder={agentMode ? 'Message pi…' : 'Type a message or paste an image...'}
              rows={1}
              disabled={loading}
              data-testid="chat-input"
            />
            {loading ? (
              <button className={styles.sendBtn} onClick={handleStop} data-testid="stop-btn">
                Stop
              </button>
            ) : (
              <button
                className={styles.sendBtn}
                onClick={() => handleSend()}
                disabled={!input.trim() && !pendingImage}
                data-testid="send-btn"
              >
                Send
              </button>
            )}
            <button
              type="button"
              className={styles.composerSideBtn}
              onClick={() => {
                setShowSamplersModal(false);
                setShowChatSettings((v) => !v);
              }}
              title="Chat appearance"
              aria-label="Chat appearance"
              data-testid="composer-settings-btn"
            >
              <Settings size={isMobile ? 15 : 17} />
            </button>
          </div>
        </div>
      </div>

      {showDesktopChatsSidebar && !isMobile && (
        <div
          className={styles.fixedPopoverBackdrop}
          onClick={() => setShowDesktopChatsSidebar(false)}
          data-chat-modal="true"
        >
          <div
            className={styles.desktopChatSidebar}
            style={(() => {
              const rect = panelRef.current?.getBoundingClientRect();
              if (!rect) return { right: '372px', top: '12px' };
              const rightPx = Math.max(12, Math.round(window.innerWidth - rect.left + 8));
              const topPx = Math.max(8, Math.round(rect.top + 4));
              return {
                right: `${rightPx}px`,
                top: `${topPx}px`,
                maxHeight: `${Math.max(240, Math.round(rect.height - 16))}px`,
              };
            })()}
            onClick={(e) => e.stopPropagation()}
            data-testid="desktop-chats-sidebar"
            data-chat-modal="true"
          >
            <div className={styles.desktopChatsSidebarHeader}>
              <span>Recent Chats</span>
              <button
                type="button"
                className={styles.desktopChatTabNew}
                onClick={() => {
                  setShowDesktopChatsSidebar(false);
                  void handleNewChat();
                }}
                title="New chat"
              >
                <Plus size={12} />
              </button>
            </div>
            <div className={styles.desktopChatsSidebarList}>
              {chatIndex.length === 0 && (
                <div className={styles.desktopChatsEmpty}>No chats yet</div>
              )}
              {chatIndex.map((entry) => (
                <div
                  key={entry.id}
                  className={`${styles.desktopChatsRow} ${
                    entry.id === activeChatId ? styles.desktopChatsRowActive : ''
                  }`}
                >
                  <button
                    type="button"
                    className={styles.desktopChatsRowBtn}
                    onClick={() => {
                      setShowDesktopChatsSidebar(false);
                      void handleSwitchChat(entry.id);
                    }}
                    title={entry.title}
                  >
                    <span className={styles.desktopChatsRowTitle}>{entry.title}</span>
                    <span className={styles.desktopChatsRowMeta}>{entry.messageCount}m</span>
                  </button>
                  <button
                    type="button"
                    className={styles.desktopChatTabClose}
                    title="Delete chat"
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenChatTabIds((prev) => prev.filter((id) => id !== entry.id));
                      void handleDeleteChat(entry);
                    }}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {showComposerMenu && (
        <div
          className={styles.fixedPopoverBackdrop}
          onClick={() => setShowComposerMenu(false)}
          data-chat-modal="true"
        >
          <div
            className={styles.composerPopoverFixed}
            style={
              composerMenuPos
                ? { left: `${composerMenuPos.left}px`, bottom: `${composerMenuPos.bottom}px` }
                : { left: '12px', bottom: '124px' }
            }
            onClick={(e) => e.stopPropagation()}
            data-testid="composer-menu-popover"
            data-chat-modal="true"
          >
            <button
              type="button"
              className={styles.composerMenuItem}
              onClick={() => {
                setShowComposerMenu(false);
                chatImageInputRef.current?.click();
              }}
              data-testid="composer-attach-image"
            >
              <ImagePlus size={14} />
              <span>Attach image</span>
            </button>
            <button
              type="button"
              className={styles.composerMenuItem}
              onClick={() => {
                setShowComposerMenu(false);
                void handleOpenModelSwitcher();
              }}
              data-testid="composer-model-switch"
            >
              <ChevronDown size={14} />
              <span>Switch model ({activeModelLabel})</span>
            </button>
            <button
              type="button"
              className={styles.composerMenuItem}
              onClick={() => {
                toggleModelThinking();
                setShowComposerMenu(false);
              }}
              data-testid="model-thinking-toggle"
            >
              <Brain size={14} style={{ opacity: modelThinking ? 1 : 0.45 }} />
              <span>Thinking: {modelThinking ? 'ON' : 'OFF'}</span>
            </button>
            <button
              type="button"
              className={styles.composerMenuItem}
              onClick={() => {
                toggleAgentMode();
                setShowComposerMenu(false);
              }}
              data-testid="agent-mode-toggle"
            >
              <Bot size={14} style={{ opacity: agentMode ? 1 : 0.45 }} />
              <span>Agent mode (pi): {agentMode ? 'ON' : 'OFF'}</span>
            </button>
            <button
              type="button"
              className={styles.composerMenuItem}
              onClick={() => {
                setShowComposerMenu(false);
                setShowChatSettings(false);
                setShowSamplersModal(true);
              }}
              data-testid="composer-samplers-btn"
            >
              <SlidersHorizontal size={14} />
              <span>Samplers</span>
            </button>
            <button
              type="button"
              className={styles.composerMenuItem}
              onClick={() => {
                setShowComposerMenu(false);
                setShowChatList(true);
              }}
              data-testid="chat-list-toggle"
            >
              <List size={14} />
              <span>Chats &amp; branches</span>
            </button>
            <button
              type="button"
              className={styles.composerMenuItem}
              onClick={() => {
                setShowComposerMenu(false);
                onMobileCollapsedChange?.(false);
                void handleNewChat();
              }}
              data-testid="new-chat-header"
            >
              <Plus size={14} />
              <span>New chat</span>
            </button>
            <div className={styles.composerMenuDivider} />
            <button
              type="button"
              className={styles.composerMenuItem}
              onClick={() => {
                setShowComposerMenu(false);
                setGuidedModal({ mode: 'correction' });
              }}
              data-testid="open-guided-modal"
            >
              <Sparkles size={14} />
              <span>Correction / Guided gen…</span>
            </button>
            <button
              type="button"
              className={styles.composerMenuItem}
              onClick={() => {
                setShowComposerMenu(false);
                setShowPromptsModal(true);
              }}
              data-testid="open-prompts-modal"
            >
              <FileText size={14} />
              <span>System prompt &amp; Author&apos;s note…</span>
            </button>
          </div>
        </div>
      )}

      {showModelSwitcher && (
        <div
          className={styles.fixedPopoverBackdrop}
          onClick={() => setShowModelSwitcher(false)}
          data-chat-modal="true"
        >
          <div
            className={styles.modelSwitcherPopoverFixed}
            style={
              modelSwitcherPos
                ? { left: `${modelSwitcherPos.left}px`, top: `${modelSwitcherPos.top}px` }
                : { left: '12px', top: '56px' }
            }
            onClick={(e) => e.stopPropagation()}
            data-testid="model-switcher-popover"
            data-chat-modal="true"
          >
            <div className={styles.modelSwitcherHeader}>
              <span>Switch model</span>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => setShowModelSwitcher(false)}
              >
                <X size={13} />
              </button>
            </div>
            <div className={styles.modelSwitcherSearchWrap}>
              <input
                type="text"
                className={styles.modelSwitcherSearch}
                value={modelSwitcherSearch}
                onChange={(e) => setModelSwitcherSearch(e.target.value)}
                placeholder="Search models…"
                data-testid="model-switcher-search"
              />
            </div>
            {quickModelsLoading ? (
              <div className={styles.modelSwitcherEmpty}>Loading models…</div>
            ) : (
              <div className={styles.modelSwitcherList}>
                {modelsRegistry.customModels
                  .filter((cm) =>
                    `${cm.name} ${cm.baseModelId}`
                      .toLowerCase()
                      .includes(modelSwitcherSearch.trim().toLowerCase()),
                  )
                  .map((cm) => {
                    const isActive =
                      modelsRegistry.activeSelection?.kind === 'custom' &&
                      modelsRegistry.activeSelection.customModelId === cm.id;
                    const cmpKey = `cm:${cm.id}`;
                    const inCompare = compareTargets.some((t) => t.key === cmpKey);
                    return (
                      <div key={`cm-${cm.id}`} className={styles.modelSwitcherRow}>
                        <button
                          type="button"
                          className={`${styles.modelSwitcherItem} ${
                            isActive ? styles.modelSwitcherItemActive : ''
                          }`}
                          onClick={() => handleSelectCustomModel(cm)}
                          data-testid={`quick-custom-model-${cm.id}`}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <span
                              style={{
                                width: 7,
                                height: 7,
                                borderRadius: '50%',
                                flexShrink: 0,
                                background: loadedModelIds.has(cm.baseModelId)
                                  ? '#22c55e'
                                  : 'rgba(148, 163, 184, 0.35)',
                                boxShadow: loadedModelIds.has(cm.baseModelId)
                                  ? '0 0 6px rgba(34, 197, 94, 0.7)'
                                  : 'none',
                              }}
                              title={
                                loadedModelIds.has(cm.baseModelId)
                                  ? 'Loaded in VRAM'
                                  : 'Not currently loaded'
                              }
                            />
                            ★ {cm.name}
                          </span>
                          {isActive && <Check size={13} />}
                        </button>
                        {!immersion && (
                          <button
                            type="button"
                            className={`${styles.compareToggleBtn} ${
                              inCompare ? styles.compareToggleBtnOn : ''
                            }`}
                            onClick={() =>
                              toggleCompareTarget({
                                key: cmpKey,
                                label: cm.name,
                                selection: { kind: 'custom', customModelId: cm.id },
                              })
                            }
                            title={inCompare ? 'Remove from Compare' : 'Add to Multi-Model Compare'}
                            data-testid={`compare-toggle-custom-${cm.id}`}
                          >
                            {inCompare ? '✓' : '+'}
                          </button>
                        )}
                      </div>
                    );
                  })}
                {quickDiscovered.length > 0
                  ? quickDiscovered
                      .filter((entry) =>
                        `${entry.modelId} ${entry.connectionName}`
                          .toLowerCase()
                          .includes(modelSwitcherSearch.trim().toLowerCase()),
                      )
                      .map((entry) => {
                        const isActive =
                          modelsRegistry.activeSelection?.kind === 'raw' &&
                          modelsRegistry.activeSelection.connectionId === entry.connectionId &&
                          modelsRegistry.activeSelection.modelId === entry.modelId;
                        const cmpKey = `raw:${entry.connectionId}:${entry.modelId}`;
                        const inCompare = compareTargets.some((t) => t.key === cmpKey);
                        return (
                          <div
                            key={`${entry.connectionId}::${entry.modelId}`}
                            className={styles.modelSwitcherRow}
                          >
                            <button
                              type="button"
                              className={`${styles.modelSwitcherItem} ${
                                isActive ? styles.modelSwitcherItemActive : ''
                              }`}
                              onClick={() => handleSelectQuickModel(entry.modelId, entry)}
                              data-testid={`quick-model-${entry.modelId}`}
                            >
                              <span
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                              >
                                <span
                                  style={{
                                    width: 7,
                                    height: 7,
                                    borderRadius: '50%',
                                    flexShrink: 0,
                                    background: loadedModelIds.has(entry.modelId)
                                      ? '#22c55e'
                                      : 'rgba(148, 163, 184, 0.35)',
                                    boxShadow: loadedModelIds.has(entry.modelId)
                                      ? '0 0 6px rgba(34, 197, 94, 0.7)'
                                      : 'none',
                                  }}
                                  title={
                                    loadedModelIds.has(entry.modelId)
                                      ? 'Loaded in VRAM'
                                      : 'Not currently loaded'
                                  }
                                />
                                <span>
                                  {entry.modelId}{' '}
                                  <small style={{ opacity: 0.55 }}>({entry.connectionName})</small>
                                </span>
                              </span>
                              {isActive && <Check size={13} />}
                            </button>
                            {!immersion && (
                              <button
                                type="button"
                                className={`${styles.compareToggleBtn} ${
                                  inCompare ? styles.compareToggleBtnOn : ''
                                }`}
                                onClick={() =>
                                  toggleCompareTarget({
                                    key: cmpKey,
                                    label: entry.modelId,
                                    selection: {
                                      kind: 'raw',
                                      connectionId: entry.connectionId,
                                      modelId: entry.modelId,
                                    },
                                  })
                                }
                                title={
                                  inCompare ? 'Remove from Compare' : 'Add to Multi-Model Compare'
                                }
                                data-testid={`compare-toggle-raw-${entry.modelId}`}
                              >
                                {inCompare ? '✓' : '+'}
                              </button>
                            )}
                          </div>
                        );
                      })
                  : quickModels
                      .filter((m) =>
                        m.toLowerCase().includes(modelSwitcherSearch.trim().toLowerCase()),
                      )
                      .map((m) => (
                        <button
                          key={m}
                          type="button"
                          className={`${styles.modelSwitcherItem} ${
                            m === config?.model ? styles.modelSwitcherItemActive : ''
                          }`}
                          onClick={() => handleSelectQuickModel(m)}
                          data-testid={`quick-model-${m}`}
                        >
                          <span>{m}</span>
                          {m === config?.model && <Check size={13} />}
                        </button>
                      ))}
                {quickModelsError && (
                  <div className={styles.modelSwitcherEmpty}>{quickModelsError}</div>
                )}
                {modelsRegistry.customModels.length === 0 &&
                  quickDiscovered.length === 0 &&
                  quickModels.length === 0 &&
                  !quickModelsError && (
                    <div className={styles.modelSwitcherEmpty}>
                      No models yet — open Model Manager to connect APIs.
                    </div>
                  )}
              </div>
            )}
            <div
              className={styles.modelSwitcherHeader}
              style={{ borderTop: '1px solid rgba(255,255,255,0.08)', borderBottom: 'none' }}
            >
              <button
                type="button"
                className={styles.composerMenuItem}
                style={{ padding: '5px 6px' }}
                onClick={() => {
                  setShowModelSwitcher(false);
                  openWindow(24);
                }}
                data-testid="open-model-manager-btn"
              >
                <Sparkles size={13} />
                <span>Manage APIs &amp; Custom Models…</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {guidedModal && (
        <div
          className={styles.floatingToolOverlay}
          onClick={() => setGuidedModal(null)}
          data-testid="guided-modal"
          data-chat-modal="true"
        >
          <div className={styles.floatingToolCard} onClick={(e) => e.stopPropagation()}>
            <div className={styles.floatingToolHeader}>
              <span>Message Operations</span>
              <button type="button" className={styles.iconBtn} onClick={() => setGuidedModal(null)}>
                <X size={15} />
              </button>
            </div>
            <div className={styles.floatingToolTabs}>
              <button
                type="button"
                className={`${styles.floatingToolTab} ${
                  guidedModal.mode === 'correction' ? styles.floatingToolTabActive : ''
                }`}
                onClick={() => setGuidedModal({ mode: 'correction' })}
                data-testid="guided-tab-correction"
              >
                Correction
              </button>
              <button
                type="button"
                className={`${styles.floatingToolTab} ${
                  guidedModal.mode === 'guided' ? styles.floatingToolTabActive : ''
                }`}
                onClick={() => setGuidedModal({ mode: 'guided' })}
                data-testid="guided-tab-guided"
              >
                Guided Generation
              </button>
            </div>
            <p className={styles.floatingToolHint}>
              {guidedModal.mode === 'correction'
                ? 'Model sees its last reply and rewrites it following your correction instruction.'
                : 'Model does not see its last reply and generates a fresh response with your extra direction.'}
            </p>
            <textarea
              className={styles.floatingToolTextarea}
              value={guidedInstruction}
              onChange={(e) => setGuidedInstruction(e.target.value)}
              rows={4}
              placeholder={
                guidedModal.mode === 'correction'
                  ? 'e.g. Keep the tone warmer and mention the rain outside…'
                  : 'e.g. Have her suggest checking the music app together…'
              }
              data-testid="guided-instruction-input"
            />
            <div className={styles.floatingToolActions}>
              <button
                type="button"
                className={styles.cancelBtn}
                onClick={() => setGuidedModal(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.saveBtn}
                disabled={!guidedInstruction.trim() || loading}
                onClick={() => void handleRunGuided(guidedModal.mode, guidedInstruction)}
                data-testid="guided-run-btn"
              >
                {guidedModal.mode === 'correction' ? 'Apply Correction' : 'Generate'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showPromptsModal && (
        <div
          className={styles.floatingToolOverlay}
          onClick={() => setShowPromptsModal(false)}
          data-testid="prompts-modal"
          data-chat-modal="true"
        >
          <div className={styles.floatingToolCard} onClick={(e) => e.stopPropagation()}>
            <div className={styles.floatingToolHeader}>
              <span>System Prompt &amp; Author&apos;s Note</span>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => setShowPromptsModal(false)}
              >
                <X size={15} />
              </button>
            </div>
            <label className={styles.label}>Chat System Prompt Override</label>
            <textarea
              className={styles.floatingToolTextarea}
              value={systemPromptOverride}
              onChange={(e) => setSystemPromptOverride(e.target.value)}
              rows={4}
              placeholder="Optional per-chat instructions appended to the system prompt…"
              data-testid="chat-system-prompt-override"
            />
            <label className={styles.label} style={{ marginTop: 6 }}>
              Author&apos;s Note (injected at depth {authorsNoteDepth} from end)
            </label>
            <textarea
              className={styles.floatingToolTextarea}
              value={authorsNote}
              onChange={(e) => setAuthorsNote(e.target.value)}
              rows={3}
              placeholder="Style, scene mood, or plot reminder injected near the end of context…"
              data-testid="chat-authors-note"
            />
            <div className={styles.floatingToolDepthRow}>
              <label className={styles.label}>Depth</label>
              <input
                type="number"
                min={0}
                max={50}
                className={styles.fieldInput}
                style={{ width: 80 }}
                value={authorsNoteDepth}
                onChange={(e) =>
                  setAuthorsNoteDepth(Math.max(0, Math.min(50, Number(e.target.value) || 0)))
                }
                data-testid="chat-authors-note-depth"
              />
            </div>
            <div className={styles.floatingToolActions}>
              <button
                type="button"
                className={styles.saveBtn}
                onClick={() => {
                  void persistCurrentChat();
                  setShowPromptsModal(false);
                }}
                data-testid="prompts-modal-done"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {canvasNode}

      {showChatList && (
        <div
          className={styles.chatListOverlay}
          onClick={() => setShowChatList(false)}
          data-chat-modal="true"
        >
          <div className={styles.chatListPanel} onClick={(e) => e.stopPropagation()}>
            <div className={styles.chatListHeader}>
              <span className={styles.chatListHeading}>Chats &amp; Branches</span>
              <button
                className={styles.chatListNew}
                onClick={() => {
                  onMobileCollapsedChange?.(false);
                  void handleNewChat();
                }}
                data-testid="new-chat"
              >
                <Plus size={13} /> New
              </button>
              <button
                className={styles.chatListNew}
                onClick={handleExportChat}
                title="Download current chat (JSON)"
                data-testid="export-chat"
              >
                <Download size={13} /> Export
              </button>
              <button
                className={styles.chatListNew}
                onClick={() => importInputRef.current?.click()}
                data-testid="import-chat"
              >
                <Upload size={13} /> Import
              </button>
              <input
                ref={importInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleImportChat}
                style={{ display: 'none' }}
                data-testid="import-chat-input"
              />
              <button className={styles.iconBtn} onClick={() => setShowChatList(false)}>
                <X size={15} />
              </button>
            </div>
            {chatImportError && <div className={styles.chatListError}>{chatImportError}</div>}
            <input
              className={styles.chatListSearch}
              value={chatSearch}
              onChange={(e) => setChatSearch(e.target.value)}
              placeholder="Search chats…"
              data-testid="chat-search"
            />
            <div className={styles.chatListItems}>
              {chatIndex
                .filter((e) => e.title.toLowerCase().includes(chatSearch.trim().toLowerCase()))
                .map((entry) => (
                  <div
                    key={entry.id}
                    className={`${styles.chatListItem} ${
                      entry.id === activeChatId ? styles.chatListItemActive : ''
                    }`}
                    onClick={() => {
                      onMobileCollapsedChange?.(false);
                      void handleSwitchChat(entry.id);
                    }}
                    data-testid={`chat-item-${entry.id}`}
                  >
                    <div className={styles.chatListInfo}>
                      <span className={styles.chatListTitle}>
                        {entry.parentChatId && (
                          <span className={styles.branchBadge} title="Branched chat">
                            <GitBranch size={10} /> Branch
                          </span>
                        )}
                        {entry.title}
                      </span>
                      <span className={styles.chatListDate}>
                        {new Date(entry.updatedAt).toLocaleString()}
                      </span>
                    </div>
                    <div className={styles.chatListActions} onClick={(e) => e.stopPropagation()}>
                      <button onClick={() => handleRenameChat(entry)} title="Rename">
                        <Pencil size={12} />
                      </button>
                      <button onClick={() => handleExportChatEntry(entry)} title="Export">
                        <Download size={12} />
                      </button>
                      <button onClick={() => handleDeleteChat(entry)} title="Delete">
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))}
              {chatIndex.length === 0 && <div className={styles.chatListEmpty}>No chats yet.</div>}
            </div>
            <div className={styles.chatListFooter}>
              <button
                className={styles.chatListFooterBtn}
                onClick={() => {
                  setShowChatList(false);
                  openWindow(25);
                }}
                data-testid="open-chat-manager-app"
              >
                <GitBranch size={13} /> Open Chat Manager…
              </button>
              <button
                className={styles.chatListFooterDanger}
                onClick={() => {
                  handleResetSession();
                  setShowChatList(false);
                }}
                data-testid="drawer-reset-session"
              >
                Reset session
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Spacious Edit Message Glass Popup (Reasoning + Message) */}
      {editingMessageId &&
        (() => {
          const targetMsg = messages.find((m) => m.id === editingMessageId);
          return (
            <div
              className={styles.floatingToolOverlay}
              onClick={cancelEditMessage}
              data-testid="edit-message-modal"
              data-chat-modal="true"
            >
              <div className={styles.floatingToolCard} onClick={(e) => e.stopPropagation()}>
                <div className={styles.floatingToolHeader}>
                  <span>Edit Message</span>
                  <button type="button" className={styles.iconBtn} onClick={cancelEditMessage}>
                    <X size={15} />
                  </button>
                </div>
                {targetMsg?.role === 'assistant' && (
                  <div className={styles.field}>
                    <label className={styles.label}>Reasoning / Thinking</label>
                    <textarea
                      className={styles.floatingToolTextarea}
                      value={editReasoningDraft}
                      onChange={(e) => setEditReasoningDraft(e.target.value)}
                      rows={4}
                      placeholder="Optional internal reasoning / thinking text…"
                      data-testid="message-edit-reasoning-input"
                    />
                  </div>
                )}
                <div className={styles.field}>
                  <label className={styles.label}>Message</label>
                  <textarea
                    className={styles.floatingToolTextarea}
                    value={editDraft}
                    onChange={(e) => setEditDraft(e.target.value)}
                    rows={6}
                    data-testid="message-edit-input"
                  />
                </div>
                <div className={styles.floatingToolActions}>
                  <button type="button" className={styles.cancelBtn} onClick={cancelEditMessage}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className={styles.saveBtn}
                    onClick={saveEditedMessage}
                    disabled={!editDraft.trim()}
                    data-testid="message-edit-save"
                  >
                    Save changes
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

      {showChatSettings && (
        <ChatSettingsModal
          character={character}
          config={config}
          imageGenConfig={imageGenConfig}
          onUpdate={updateActiveCharacter}
          onOpenChats={() => {
            setShowChatSettings(false);
            openWindow(25);
          }}
          immersionTop={isMobile}
          mode="appearance"
          onSaveGlobal={(c, igc) => {
            setConfig(c);
            setImageGenConfig(igc);
            saveConfig(c, igc);
            window.dispatchEvent(new CustomEvent(LLM_CONFIG_CHANGED_EVENT, { detail: c }));
          }}
          onClose={() => setShowChatSettings(false)}
        />
      )}

      {showSamplersModal && (
        <ChatSettingsModal
          character={character}
          config={config}
          imageGenConfig={imageGenConfig}
          onUpdate={updateActiveCharacter}
          onOpenChats={() => {
            setShowSamplersModal(false);
            openWindow(25);
          }}
          immersionTop={isMobile}
          mode="samplers"
          onSaveGlobal={(c, igc) => {
            setConfig(c);
            setImageGenConfig(igc);
            saveConfig(c, igc);
            window.dispatchEvent(new CustomEvent(LLM_CONFIG_CHANGED_EVENT, { detail: c }));
          }}
          onClose={() => setShowSamplersModal(false)}
        />
      )}

      {showSettings && (
        <GlobalSettingsModal
          config={config}
          imageGenConfig={imageGenConfig}
          onSave={(c, igc) => {
            setConfig(c);
            setImageGenConfig(igc);
            saveConfig(c, igc);
            if (igc) saveImageGenConfig(igc);
            setShowSettings(false);
          }}
          onClose={() => setShowSettings(false)}
        />
      )}

      {showModPanel && (
        <ModPanel
          collection={modCollection}
          initialEditId={initialEditModId}
          onSave={(col) => {
            if (loading) return;
            setModCollection(col);
            saveModCollection(col);
            setShowModPanel(false);
            setInitialEditModId(undefined);
          }}
          onClose={() => {
            setShowModPanel(false);
            setInitialEditModId(undefined);
          }}
        />
      )}
    </>
  );
};

// ---------------------------------------------------------------------------
// Settings Modal (extended with Character + Mod)
// ---------------------------------------------------------------------------

const SAMPLER_FIELDS: Array<{
  key: string;
  label: string;
  step: string;
  min?: number;
  max?: number;
  defaultVal?: number;
  text?: boolean;
}> = [
  { key: 'temperature', label: 'Temperature', step: '0.05', min: 0, max: 2, defaultVal: 0.7 },
  { key: 'min_p', label: 'Min P', step: '0.01', min: 0, max: 1, defaultVal: 0.05 },
  { key: 'top_p', label: 'Top P', step: '0.01', min: 0, max: 1, defaultVal: 0.95 },
  { key: 'top_k', label: 'Top K', step: '1', min: 0, max: 200, defaultVal: 40 },
  { key: 'nsigma', label: 'NSigma', step: '0.05', min: 0, max: 5, defaultVal: 1 },
  {
    key: 'adaptive_target',
    label: 'Adaptive Target',
    step: '0.05',
    min: 0,
    max: 1,
    defaultVal: 0.5,
  },
  { key: 'adaptive_decay', label: 'Adaptive Decay', step: '0.05', min: 0, max: 1, defaultVal: 0.9 },
  { key: 'dry_multiplier', label: 'DRY multiplier', step: '0.05', min: 0, max: 3, defaultVal: 0.8 },
  { key: 'dry_base', label: 'DRY base', step: '0.05', min: 1, max: 3, defaultVal: 1.75 },
  {
    key: 'dry_allowed_length',
    label: 'DRY allowed len',
    step: '1',
    min: 0,
    max: 20,
    defaultVal: 2,
  },
  {
    key: 'dry_penalty_last_n',
    label: 'DRY last N',
    step: '64',
    min: 0,
    max: 4096,
    defaultVal: 1024,
  },
  {
    key: 'reasoning_budget',
    label: 'Reasoning budget',
    step: '64',
    min: -1,
    max: 8192,
    defaultVal: 1024,
  },
  { key: 'reasoning_budget_message', label: 'Reasoning budget message', step: '1', text: true },
];

const ChatSettingsModal: React.FC<{
  character: CharacterConfig;
  config: LLMConfig | null;
  imageGenConfig: ImageGenConfig | null;
  onUpdate: (patch: Partial<CharacterConfig>) => void;
  onOpenChats: () => void;
  onSaveGlobal: (_config: LLMConfig, _igConfig: ImageGenConfig | null) => void;
  onClose: () => void;
  embedded?: boolean;
  immersionTop?: boolean;
  mode?: 'appearance' | 'samplers';
}> = ({
  character,
  config,
  imageGenConfig,
  onUpdate,
  onSaveGlobal,
  onClose,
  embedded = false,
  immersionTop = false,
  mode = 'appearance',
}) => {
  const [tab, setTab] = useState<
    'samplers' | 'appearance' | 'wallpaperFont' | 'apps' | 'fonts' | 'global'
  >(embedded ? 'apps' : mode === 'samplers' ? 'samplers' : 'appearance');
  const [samplerStatus, setSamplerStatus] = useState<string | null>(null);
  const activeModelSamplers = useMemo(() => {
    const reg = loadModelsRegistrySync();
    const resolved = resolveActiveModel(reg, config);
    return (resolved?.samplers || {}) as Record<string, number | string>;
  }, [config]);
  const [showIcons, setShowIcons] = useState<boolean>(() => {
    try {
      return localStorage.getItem('openroom-show-desktop-icons') !== '0';
    } catch {
      return true;
    }
  });
  const [bgTransparency, setBgTransparency] = useState(character.chat_transparency ?? 0);
  const [bgBlur, setBgBlur] = useState(character.chat_blur ?? 10);
  const [uiFont, setUiFont] = useState<UiFontSettings>(() => loadUiFontSettings());
  const [uploadedFonts, setUploadedFonts] = useState<UploadedFont[]>([]);
  const [fontUploadStatus, setFontUploadStatus] = useState<string | null>(null);
  const fontFileInputRef = useRef<HTMLInputElement>(null);
  const chatFontSize = Math.max(11, Math.min(20, character.chat_font_size ?? 13));
  const bgTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void fetchUploadedFonts().then(setUploadedFonts);
    const handler = (event: Event) => {
      const next = (event as CustomEvent<UiFontSettings>).detail;
      if (next) setUiFont(next);
    };
    window.addEventListener(UI_FONT_CHANGED_EVENT, handler);
    return () => window.removeEventListener(UI_FONT_CHANGED_EVENT, handler);
  }, []);

  const handleFontFileUpload = async (file: File) => {
    setFontUploadStatus('Uploading…');
    try {
      const font = await uploadFontFile(file);
      const list = await fetchUploadedFonts();
      setUploadedFonts(list);
      const next: UiFontSettings = { ...uiFont, presetId: font.id };
      setUiFont(next);
      saveUiFontSettings(next);
      setFontUploadStatus(`Uploaded ${font.name}`);
    } catch (err) {
      setFontUploadStatus(err instanceof Error ? err.message : 'Font upload failed');
    }
  };

  const handleDeleteSelectedFont = async () => {
    if (!uiFont.presetId.startsWith('uploaded:')) return;
    const fileName = uiFont.presetId.slice('uploaded:'.length);
    try {
      await deleteUploadedFont(fileName);
      const list = await fetchUploadedFonts();
      setUploadedFonts(list);
      const next: UiFontSettings = { presetId: 'system', customFamily: uiFont.customFamily };
      setUiFont(next);
      saveUiFontSettings(next);
      setFontUploadStatus('Removed font');
    } catch (err) {
      setFontUploadStatus(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  useEffect(() => {
    setBgTransparency(character.chat_transparency ?? 0);
    setBgBlur(character.chat_blur ?? 10);
  }, [character.chat_transparency, character.chat_blur]);

  useEffect(
    () => () => {
      if (bgTimerRef.current) clearTimeout(bgTimerRef.current);
    },
    [],
  );

  const updateBackground = (patch: { chat_transparency?: number; chat_blur?: number }) => {
    if (bgTimerRef.current) clearTimeout(bgTimerRef.current);
    bgTimerRef.current = setTimeout(() => {
      bgTimerRef.current = null;
      onUpdate(patch);
    }, 80);
  };

  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      SAMPLER_FIELDS.map((f) => [f.key, String(character.sampler_overrides?.[f.key] ?? '')]),
    ),
  );

  const commitSampler = (key: string, text: string, isText: boolean) => {
    const next = { ...(character.sampler_overrides ?? {}) };
    const raw = text.trim();
    if (!raw) {
      delete next[key];
    } else if (isText) {
      next[key] = text;
    } else {
      const num = Number(raw);
      if (!Number.isFinite(num)) return;
      next[key] = num;
    }
    onUpdate({ sampler_overrides: next });
  };

  const [isAdmin, setIsAdmin] = useState(true);
  useEffect(() => {
    void fetchAuthStatus().then((status) => {
      if (status) setIsAdmin(isAdminStatus(status));
    });
  }, []);

  const appOptions = [
    ...getDesktopApps()
      .filter((app) => isAdmin || !app.adminOnly)
      .map((app) => ({ id: String(app.appId), label: app.displayName })),
    ...getSandboxApps()
      .filter((app) => !app.characterId || app.characterId === character.id)
      .map((app) => ({ id: String(app.appId), label: app.title })),
  ];
  const disabledApps = character.disabled_apps ?? [];
  const enabledApps = character.enabled_apps ?? [];
  const toggleApp = (id: string, enabled: boolean) => {
    const hiddenByDefault = isAppHiddenByDefault(id);
    const nextDisabled = enabled
      ? disabledApps.filter((appId) => appId !== id)
      : [...new Set([...disabledApps, id])];
    const nextEnabled = hiddenByDefault
      ? enabled
        ? [...new Set([...enabledApps, id])]
        : enabledApps.filter((appId) => appId !== id)
      : enabledApps;
    onUpdate({
      disabled_apps: nextDisabled,
      enabled_apps: nextEnabled,
    });
  };

  const content = (
    <>
      <div className={styles.settingsTitleRow}>
        <div className={styles.settingsTitle}>
          {embedded
            ? 'Global Settings'
            : mode === 'samplers'
              ? `${character.character_name} — Samplers`
              : `${character.character_name} — Appearance`}
        </div>
        {!embedded && (
          <button type="button" className={styles.iconBtn} onClick={onClose} title="Close">
            <X size={16} />
          </button>
        )}
      </div>

      {mode !== 'samplers' && (
        <div className={styles.settingsTabs}>
          {!embedded ? (
            <>
              <button
                type="button"
                className={`${styles.settingsTab} ${tab === 'appearance' ? styles.settingsTabActive : ''}`}
                onClick={() => setTab('appearance')}
                data-testid="chat-settings-tab-appearance"
              >
                Chat
              </button>
              <button
                type="button"
                className={`${styles.settingsTab} ${tab === 'wallpaperFont' ? styles.settingsTabActive : ''}`}
                onClick={() => setTab('wallpaperFont')}
                data-testid="chat-settings-tab-wallpaper-font"
              >
                Wallpaper &amp; Font
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className={`${styles.settingsTab} ${tab === 'apps' ? styles.settingsTabActive : ''}`}
                onClick={() => setTab('apps')}
                data-testid="global-settings-tab-apps"
              >
                Apps
              </button>
              <button
                type="button"
                className={`${styles.settingsTab} ${tab === 'fonts' ? styles.settingsTabActive : ''}`}
                onClick={() => setTab('fonts')}
                data-testid="global-settings-tab-fonts"
              >
                Fonts &amp; UI
              </button>
              <button
                type="button"
                className={`${styles.settingsTab} ${tab === 'global' ? styles.settingsTabActive : ''}`}
                onClick={() => setTab('global')}
                data-testid="global-settings-tab-system"
              >
                System &amp; Media
              </button>
            </>
          )}
        </div>
      )}

      {tab === 'samplers' && (
        <div className={styles.appearanceScrollBody} data-testid="samplers-scroll-body">
          {SAMPLER_FIELDS.map((f) => {
            const rawVal = draft[f.key] ?? '';
            if (f.text) {
              return (
                <div key={f.key} className={styles.field}>
                  <label className={styles.label}>{f.label}</label>
                  <input
                    className={styles.fieldInput}
                    type="text"
                    value={rawVal}
                    onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                    onBlur={(e) => commitSampler(f.key, e.target.value, true)}
                    placeholder={
                      activeModelSamplers[f.key] !== undefined
                        ? String(activeModelSamplers[f.key])
                        : 'default'
                    }
                    data-testid={`sampler-${f.key}`}
                  />
                </div>
              );
            }
            const hasVal = rawVal !== '';
            const modelDefault = activeModelSamplers[f.key];
            const displayDefault =
              modelDefault !== undefined && Number.isFinite(Number(modelDefault))
                ? Number(modelDefault)
                : (f.defaultVal ?? f.min ?? 0);
            const numVal = hasVal ? Number(rawVal) : displayDefault;
            return (
              <div key={f.key} className={styles.samplerSliderRow}>
                <label className={styles.label}>{f.label}</label>
                <input
                  className={styles.rangeInput}
                  type="range"
                  min={f.min ?? 0}
                  max={f.max ?? 2}
                  step={f.step}
                  value={Number.isFinite(numVal) ? numVal : displayDefault}
                  onChange={(e) => {
                    const nextStr = e.target.value;
                    setDraft((d) => ({ ...d, [f.key]: nextStr }));
                    commitSampler(f.key, nextStr, false);
                    setSamplerStatus(null);
                  }}
                  data-testid={`sampler-${f.key}`}
                />
                <input
                  className={styles.samplerNumInput}
                  type="number"
                  step={f.step}
                  value={rawVal}
                  placeholder={String(displayDefault)}
                  onChange={(e) => {
                    const nextStr = e.target.value;
                    setDraft((d) => ({ ...d, [f.key]: nextStr }));
                    setSamplerStatus(null);
                  }}
                  onBlur={(e) => commitSampler(f.key, e.target.value, false)}
                  aria-label={`${f.label} value`}
                  data-testid={`sampler-num-${f.key}`}
                />
                {hasVal ? (
                  <button
                    type="button"
                    className={styles.samplerClearBtn}
                    title={`Reset ${f.label} to model default`}
                    onClick={() => {
                      setDraft((d) => ({ ...d, [f.key]: '' }));
                      commitSampler(f.key, '', false);
                      setSamplerStatus(null);
                    }}
                  >
                    <X size={11} />
                  </button>
                ) : (
                  <span style={{ width: 20 }} />
                )}
              </div>
            );
          })}
          <div className={styles.samplerActionsRow}>
            <button
              type="button"
              className={`${styles.samplerActionBtn} ${styles.samplerActionPrimary}`}
              data-testid="samplers-save-model-default"
              onClick={() => {
                const reg = loadModelsRegistrySync();
                const resolved = resolveActiveModel(reg, config);
                if (!resolved) {
                  setSamplerStatus('Select a model in Models first.');
                  return;
                }
                const merged: Record<string, number | string> = { ...resolved.samplers };
                for (const f of SAMPLER_FIELDS) {
                  const raw = (draft[f.key] ?? '').trim();
                  if (!raw) continue;
                  if (f.text) {
                    merged[f.key] = raw;
                  } else {
                    const n = Number(raw);
                    if (Number.isFinite(n)) merged[f.key] = n;
                  }
                }
                const now = Date.now();
                if (resolved.customModelId) {
                  const nextCustoms = reg.customModels.map((m) =>
                    m.id === resolved.customModelId
                      ? { ...m, samplers: merged, updatedAt: now }
                      : m,
                  );
                  const nextReg = { ...reg, customModels: nextCustoms };
                  saveModelsRegistry(nextReg);
                  window.dispatchEvent(
                    new CustomEvent(MODELS_REGISTRY_CHANGED_EVENT, { detail: nextReg }),
                  );
                  setSamplerStatus(`Saved defaults to ${resolved.displayName}`);
                } else {
                  const existing = reg.customModels.find(
                    (m) =>
                      m.connectionId === resolved.connectionId &&
                      m.baseModelId === resolved.modelId,
                  );
                  if (existing) {
                    const nextCustoms = reg.customModels.map((m) =>
                      m.id === existing.id ? { ...m, samplers: merged, updatedAt: now } : m,
                    );
                    const nextReg: ModelsRegistryData = {
                      ...reg,
                      customModels: nextCustoms,
                      activeSelection: { kind: 'custom', customModelId: existing.id },
                    };
                    saveModelsRegistry(nextReg);
                    window.dispatchEvent(
                      new CustomEvent(MODELS_REGISTRY_CHANGED_EVENT, { detail: nextReg }),
                    );
                    setSamplerStatus(`Saved defaults to ${existing.name}`);
                  } else {
                    const newPreset: CustomModelPreset = {
                      id: `custom_${now}_${Math.random().toString(36).slice(2, 6)}`,
                      name: `${resolved.modelId} (Default)`,
                      description: 'Saved from chat samplers',
                      connectionId: resolved.connectionId,
                      baseModelId: resolved.modelId,
                      systemPrompt: '',
                      completionMode: 'chat',
                      instructTemplateId: 'chatml',
                      stopStrings: [],
                      samplers: merged,
                      createdAt: now,
                      updatedAt: now,
                    };
                    const nextReg: ModelsRegistryData = {
                      ...reg,
                      customModels: [newPreset, ...reg.customModels],
                      activeSelection: { kind: 'custom', customModelId: newPreset.id },
                    };
                    saveModelsRegistry(nextReg);
                    window.dispatchEvent(
                      new CustomEvent(MODELS_REGISTRY_CHANGED_EVENT, { detail: nextReg }),
                    );
                    setSamplerStatus(`Saved defaults to ${newPreset.name}`);
                  }
                }
              }}
            >
              Save as model default
            </button>
            <button
              type="button"
              className={styles.samplerActionBtn}
              data-testid="samplers-neutralize"
              onClick={() => {
                const neutral: Record<string, number> = {
                  temperature: 1,
                  top_p: 1,
                  min_p: 0,
                  top_k: 0,
                  dry_multiplier: 0,
                };
                const nextDraft: Record<string, string> = {};
                for (const f of SAMPLER_FIELDS) {
                  nextDraft[f.key] = neutral[f.key] !== undefined ? String(neutral[f.key]) : '';
                }
                setDraft(nextDraft);
                onUpdate({ samplers: neutral });
                setSamplerStatus('Neutralized samplers (raw model output)');
              }}
            >
              Neutralize
            </button>
            <button
              type="button"
              className={styles.samplerActionBtn}
              data-testid="samplers-reset-defaults"
              onClick={() => {
                const cleared: Record<string, string> = {};
                for (const f of SAMPLER_FIELDS) cleared[f.key] = '';
                setDraft(cleared);
                onUpdate({ samplers: {} });
                setSamplerStatus('Reset to model defaults');
              }}
            >
              Reset defaults
            </button>
          </div>
          {samplerStatus && (
            <div className={styles.samplerSaveNote} data-testid="samplers-status">
              {samplerStatus}
            </div>
          )}
        </div>
      )}

      {tab === 'fonts' && (
        <>
          <div className={styles.field}>
            <label className={styles.label}>UI font</label>
            <select
              className={styles.fieldInput}
              value={uiFont.presetId}
              onChange={(e) => {
                const next: UiFontSettings = { ...uiFont, presetId: e.target.value };
                setUiFont(next);
                saveUiFontSettings(next);
              }}
              data-testid="ui-font-select"
            >
              {uploadedFonts.length > 0 && (
                <optgroup label="Uploaded fonts (synced to all devices)">
                  {uploadedFonts.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} ({f.fileName.split('.').pop()?.toUpperCase()})
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label="Built-in & free fonts">
                {UI_FONT_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label} — {preset.note}
                  </option>
                ))}
              </optgroup>
            </select>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                marginTop: 6,
                flexWrap: 'wrap',
              }}
            >
              <button
                type="button"
                className={styles.cancelBtn}
                onClick={() => fontFileInputRef.current?.click()}
                data-testid="ui-font-upload-btn"
              >
                <Upload size={13} style={{ marginRight: 5, verticalAlign: '-2px' }} />
                Upload font (.otf / .ttf / .woff2)
              </button>
              {uiFont.presetId.startsWith('uploaded:') && (
                <button
                  type="button"
                  className={styles.cancelBtn}
                  onClick={() => void handleDeleteSelectedFont()}
                  data-testid="ui-font-delete-btn"
                >
                  Remove uploaded font
                </button>
              )}
              {fontUploadStatus && (
                <span style={{ fontSize: 11, color: 'var(--cc-text-muted, #a6adc8)' }}>
                  {fontUploadStatus}
                </span>
              )}
              <input
                ref={fontFileInputRef}
                type="file"
                accept=".otf,.ttf,.woff2,.woff,font/otf,font/ttf,font/woff2,font/woff"
                hidden
                data-testid="ui-font-file-input"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleFontFileUpload(file);
                  e.target.value = '';
                }}
              />
            </div>
            {uiFont.presetId === 'custom' && (
              <input
                className={styles.fieldInput}
                style={{ marginTop: 6 }}
                value={uiFont.customFamily}
                onChange={(e) => {
                  const next: UiFontSettings = { ...uiFont, customFamily: e.target.value };
                  setUiFont(next);
                  saveUiFontSettings(next);
                }}
                placeholder="e.g. FOT-NewRodin Pro, NewRodin"
                data-testid="ui-font-custom-input"
              />
            )}
          </div>
          <label className={styles.settingsCheck}>
            <input
              type="checkbox"
              checked={character.suggested_replies_enabled === true}
              onChange={(e) => onUpdate({ suggested_replies_enabled: e.target.checked })}
              data-testid="suggested-replies-enabled"
            />
            Starting follow-up suggestions
          </label>
        </>
      )}

      {tab === 'appearance' && (
        <div className={styles.appearanceScrollBody} data-testid="appearance-scroll-body">
          <div className={styles.appearanceTopRow}>
            <div className={styles.styleSegment} role="group" aria-label="Message layout style">
              <button
                type="button"
                className={`${styles.styleSegmentBtn} ${
                  (character.chat_bubble_style ?? 'cards') === 'cards'
                    ? styles.styleSegmentActive
                    : ''
                }`}
                onClick={() => onUpdate({ chat_bubble_style: 'cards' })}
                data-testid="chat-style-cards"
              >
                Cards
              </button>
              <button
                type="button"
                className={`${styles.styleSegmentBtn} ${
                  character.chat_bubble_style === 'bubbles' ? styles.styleSegmentActive : ''
                }`}
                onClick={() => onUpdate({ chat_bubble_style: 'bubbles' })}
                data-testid="chat-style-bubbles"
              >
                Bubbles
              </button>
            </div>
            <label className={styles.settingsCheckCompact}>
              <input
                type="checkbox"
                checked={showIcons}
                onChange={(e) => {
                  const next = e.target.checked;
                  setShowIcons(next);
                  try {
                    localStorage.setItem('openroom-show-desktop-icons', next ? '1' : '0');
                  } catch {
                    // ignore
                  }
                  window.dispatchEvent(
                    new CustomEvent('openroom-desktop-icons-changed', { detail: { show: next } }),
                  );
                }}
                data-testid="toggle-desktop-icons"
              />
              Show apps
            </label>
          </div>
          <div className={styles.field}>
            <label className={styles.label}>Bg opacity: {100 - bgTransparency}%</label>
            <input
              className={styles.rangeInput}
              type="range"
              min={0}
              max={100}
              value={100 - bgTransparency}
              onChange={(e) => {
                const transparency = 100 - Number(e.target.value);
                setBgTransparency(transparency);
                updateBackground({ chat_transparency: transparency });
              }}
              onPointerUp={() => onUpdate({ chat_transparency: bgTransparency })}
              data-testid="chat-transparency"
            />
          </div>
          <div className={styles.field}>
            <label className={styles.label}>Bg blur: {bgBlur}px</label>
            <input
              className={styles.rangeInput}
              type="range"
              min={0}
              max={20}
              value={bgBlur}
              onChange={(e) => {
                const value = Number(e.target.value);
                setBgBlur(value);
                updateBackground({ chat_blur: value });
              }}
              onPointerUp={() => onUpdate({ chat_blur: bgBlur })}
              data-testid="chat-blur"
            />
          </div>
          <div className={styles.field}>
            <label className={styles.label}>
              Bubble opacity: {character.bubble_opacity ?? 100}%
            </label>
            <input
              className={styles.rangeInput}
              type="range"
              min={0}
              max={100}
              value={character.bubble_opacity ?? 100}
              onChange={(e) => onUpdate({ bubble_opacity: Number(e.target.value) })}
              data-testid="bubble-opacity"
            />
          </div>
          <div className={styles.field}>
            <label className={styles.label}>Bubble blur: {character.bubble_blur ?? 0}px</label>
            <input
              className={styles.rangeInput}
              type="range"
              min={0}
              max={30}
              value={character.bubble_blur ?? 0}
              onChange={(e) => onUpdate({ bubble_blur: Number(e.target.value) })}
              data-testid="bubble-blur"
            />
          </div>
        </div>
      )}

      {tab === 'wallpaperFont' && (
        <div className={styles.appearanceScrollBody} data-testid="wallpaper-font-scroll-body">
          <div className={styles.field}>
            <label className={styles.label}>Text size: {chatFontSize}px</label>
            <input
              className={styles.rangeInput}
              type="range"
              min={11}
              max={20}
              step={1}
              value={chatFontSize}
              onChange={(e) => onUpdate({ chat_font_size: Number(e.target.value) })}
              data-testid="chat-font-size"
            />
          </div>
          <div className={styles.field}>
            <label className={styles.label}>Wallpaper X: {character.wallpaper_x ?? 50}%</label>
            <input
              className={styles.rangeInput}
              type="range"
              min={0}
              max={100}
              value={character.wallpaper_x ?? 50}
              onChange={(e) => onUpdate({ wallpaper_x: Number(e.target.value) })}
              data-testid="wallpaper-x"
            />
          </div>
          <div className={styles.field}>
            <label className={styles.label}>Wallpaper Y: {character.wallpaper_y ?? 50}%</label>
            <input
              className={styles.rangeInput}
              type="range"
              min={0}
              max={100}
              value={character.wallpaper_y ?? 50}
              onChange={(e) => onUpdate({ wallpaper_y: Number(e.target.value) })}
              data-testid="wallpaper-y"
            />
          </div>
          <div className={styles.field}>
            <label className={styles.label}>
              Wallpaper zoom: {(character.wallpaper_zoom ?? 1).toFixed(1)}×
            </label>
            <input
              className={styles.rangeInput}
              type="range"
              min={1}
              max={3}
              step={0.1}
              value={character.wallpaper_zoom ?? 1}
              onChange={(e) => onUpdate({ wallpaper_zoom: Number(e.target.value) })}
              data-testid="wallpaper-zoom"
            />
          </div>
          <button
            type="button"
            className={styles.settingsChatBtn}
            onClick={() => onUpdate({ wallpaper_x: 50, wallpaper_y: 50, wallpaper_zoom: 1 })}
          >
            Reset wallpaper position &amp; zoom
          </button>
          <div className={styles.field} style={{ marginTop: 6 }}>
            <label className={styles.label}>UI font</label>
            <select
              className={styles.fieldInput}
              value={uiFont.presetId}
              onChange={(e) => {
                const next: UiFontSettings = { ...uiFont, presetId: e.target.value };
                setUiFont(next);
                saveUiFontSettings(next);
              }}
              data-testid="chat-ui-font-select"
            >
              {uploadedFonts.length > 0 && (
                <optgroup label="Uploaded fonts">
                  {uploadedFonts.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label="Built-in & free fonts">
                {UI_FONT_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
        </div>
      )}

      {tab === 'apps' && (
        <div className={styles.field}>
          <p className={styles.settingsNote}>
            Choose which apps appear on this character&apos;s desktop. Generated HTML apps are
            scoped to the character that created them.
          </p>
          <div className={styles.appToggles}>
            {appOptions.map((app) => (
              <label key={app.id} className={styles.settingsCheck}>
                <input
                  type="checkbox"
                  checked={isDesktopAppVisible(app.id, character, isAdmin)}
                  onChange={(e) => toggleApp(app.id, e.target.checked)}
                  data-testid={`app-toggle-${app.id}`}
                />
                {app.label}
              </label>
            ))}
          </div>
        </div>
      )}

      {tab === 'global' && (
        <GlobalSettingsModal
          embedded
          config={config}
          imageGenConfig={imageGenConfig}
          onSave={onSaveGlobal}
          onClose={onClose}
        />
      )}
    </>
  );

  if (embedded) {
    return (
      <div
        className={`${styles.settingsModal} ${styles.settingsApp}`}
        data-testid="chat-settings-modal"
      >
        {content}
      </div>
    );
  }

  return (
    <div
      className={`${styles.overlay} ${styles.settingsOverlay} ${
        mode === 'samplers'
          ? styles.settingsOverlayCenter
          : immersionTop
            ? styles.settingsOverlayTop
            : ''
      }`}
      onClick={onClose}
      data-testid="chat-settings-overlay"
      data-chat-modal="true"
    >
      <div
        className={`${styles.settingsModal} ${styles.settingsModalGlass} ${
          mode === 'samplers'
            ? styles.settingsModalFull
            : immersionTop
              ? styles.settingsModalTop
              : ''
        }`}
        onClick={(e) => e.stopPropagation()}
        data-testid="chat-settings-modal"
      >
        {content}
      </div>
    </div>
  );
};

const GlobalSettingsModal: React.FC<{
  config: LLMConfig | null;
  imageGenConfig: ImageGenConfig | null;
  onSave: (_config: LLMConfig, _igConfig: ImageGenConfig | null) => void;
  onClose: () => void;
  embedded?: boolean;
}> = ({ config, imageGenConfig, onSave, onClose, embedded = false }) => {
  // Keep active LLM config pass-through (managed in Models app)
  const [provider, setProvider] = useState<LLMProvider>(config?.provider || 'llama.cpp');
  const [apiKey, setApiKey] = useState(config?.apiKey || '');
  const [baseUrl, setBaseUrl] = useState(config?.baseUrl || '');
  const [model, setModel] = useState(config?.model || '');
  const [customHeaders, setCustomHeaders] = useState(config?.customHeaders || '');
  const [globalInstructions, setGlobalInstructions] = useState(() => {
    try {
      return localStorage.getItem('openroom-global-instructions') || '';
    } catch {
      return '';
    }
  });
  const [postHistory, setPostHistory] = useState(() => {
    try {
      return localStorage.getItem('openroom-post-history') || '';
    } catch {
      return '';
    }
  });
  const [terminalAccess, setTerminalAccess] = useState<{
    enabled: boolean;
    allowRemote: boolean;
    allowedIps: string;
    address: string;
    loopback: boolean;
  } | null>(null);
  const [terminalMsg, setTerminalMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/terminal-settings', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        setTerminalAccess({
          enabled: !!data.enabled,
          allowRemote: !!data.allowRemote,
          allowedIps: Array.isArray(data.allowedIps) ? data.allowedIps.join('\n') : '',
          address: String(data.address || ''),
          loopback: !!data.loopback,
        });
      })
      .catch(() => {});
  }, []);

  const saveTerminalAccess = async () => {
    if (!terminalAccess) return;
    setTerminalMsg(null);
    try {
      const res = await fetch('/api/terminal-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: terminalAccess.enabled,
          allowRemote: terminalAccess.allowRemote,
          allowedIps: terminalAccess.allowedIps
            .split(/[\n,]+/)
            .map((value) => value.trim())
            .filter(Boolean),
        }),
      });
      const data = await res.json();
      setTerminalMsg(res.ok ? 'Saved' : String(data.error || 'Save failed'));
    } catch (err) {
      setTerminalMsg(String(err));
    }
  };

  // The config is loaded asynchronously; keep the modal in sync when it arrives.
  useEffect(() => {
    if (!config) return;
    setProvider(config.provider);
    setApiKey(config.apiKey || '');
    setBaseUrl(config.baseUrl || '');
    setModel(config.model || '');
    setCustomHeaders(config.customHeaders || '');
  }, [config]);

  useEffect(() => {
    if (!imageGenConfig) return;
    setIgProvider(imageGenConfig.provider);
    setIgApiKey(imageGenConfig.apiKey || '');
    setIgBaseUrl(imageGenConfig.baseUrl || '');
    setIgModel(imageGenConfig.model || '');
    setIgCustomHeaders(imageGenConfig.customHeaders || '');
  }, [imageGenConfig]);

  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const isAdmin = isAdminStatus(authStatus);

  useEffect(() => {
    void fetchAuthStatus(true).then((status) => {
      setAuthStatus(status);
    });
  }, []);

  const handleLogout = async () => {
    await cancelAllServerJobs();
    clearLocalUserCaches();
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    window.location.replace('/login');
  };

  // Image gen settings
  const [igProvider, setIgProvider] = useState<ImageGenProvider>(
    imageGenConfig?.provider || 'comfyui',
  );
  const [igApiKey, setIgApiKey] = useState(imageGenConfig?.apiKey || '');
  const [igBaseUrl, setIgBaseUrl] = useState(
    imageGenConfig?.baseUrl || getDefaultImageGenConfig('comfyui').baseUrl,
  );
  const [igModel, setIgModel] = useState(
    imageGenConfig?.model || getDefaultImageGenConfig('comfyui').model,
  );
  const [igCustomHeaders, setIgCustomHeaders] = useState(imageGenConfig?.customHeaders || '');

  const handleIgProviderChange = (p: ImageGenProvider) => {
    setIgProvider(p);
    const defaults = getDefaultImageGenConfig(p);
    setIgBaseUrl(defaults.baseUrl);
    setIgModel(defaults.model);
  };

  const body = (
    <>
      <div className={styles.settingsTitle}>Global Prompting &amp; Models</div>
      <div className={styles.field}>
        <p className={styles.settingsNote}>
          LLM API connections, model discovery, and Custom Models now live in the dedicated{' '}
          <strong>Models</strong> app.
        </p>
        <button
          type="button"
          className={styles.settingsChatBtn}
          onClick={() => {
            openWindow(24);
            onClose();
          }}
          data-testid="global-open-models-app"
        >
          Open Model Manager
        </button>
      </div>

      <div className={styles.field}>
        <label className={styles.label}>Global System Instructions (all characters)</label>
        <textarea
          className={styles.fieldInput}
          value={globalInstructions}
          onChange={(e) => {
            setGlobalInstructions(e.target.value);
            try {
              localStorage.setItem('openroom-global-instructions', e.target.value);
            } catch {
              // storage unavailable
            }
          }}
          rows={4}
          placeholder="Shared writing style, tone, and desktop/canvas conventions. The built-in tool guide is always included; per-character instructions are applied after this."
          style={{ resize: 'vertical' }}
          data-testid="global-instructions"
        />
      </div>

      <div className={styles.field}>
        <label className={styles.label}>Post-History Instructions</label>
        <textarea
          className={styles.fieldInput}
          value={postHistory}
          onChange={(e) => {
            setPostHistory(e.target.value);
            try {
              localStorage.setItem('openroom-post-history', e.target.value);
            } catch {
              // storage unavailable
            }
          }}
          rows={3}
          placeholder="Appended after chat history on every turn (style, rules, reminders)…"
          style={{ resize: 'vertical' }}
          data-testid="post-history"
        />
      </div>

      <div className={styles.settingsDivider} />
      <div className={styles.settingsTitle}>Image Generation</div>

      <div className={styles.field}>
        <label className={styles.label}>Provider</label>
        <select
          className={styles.select}
          value={igProvider}
          onChange={(e) => handleIgProviderChange(e.target.value as ImageGenProvider)}
        >
          <option value="openai">OpenAI</option>
          <option value="gemini">Gemini</option>
          <option value="comfyui">ComfyUI (local)</option>
        </select>
      </div>

      <div className={styles.field}>
        <label className={styles.label}>API Key</label>
        <input
          className={styles.fieldInput}
          type="password"
          value={igApiKey}
          onChange={(e) => setIgApiKey(e.target.value)}
          placeholder="Optional for ComfyUI / local servers"
        />
      </div>

      <div className={styles.field}>
        <label className={styles.label}>Base URL</label>
        <input
          className={styles.fieldInput}
          value={igBaseUrl}
          onChange={(e) => setIgBaseUrl(e.target.value)}
        />
      </div>

      <div className={styles.field}>
        <label className={styles.label}>Model</label>
        <input
          className={styles.fieldInput}
          value={igModel}
          onChange={(e) => setIgModel(e.target.value)}
        />
      </div>

      <div className={styles.field}>
        <label className={styles.label}>Custom Headers</label>
        <textarea
          className={styles.fieldInput}
          value={igCustomHeaders}
          onChange={(e) => setIgCustomHeaders(e.target.value)}
          placeholder={'X-Custom-Header: value'}
          rows={2}
          style={{ resize: 'vertical', fontFamily: 'monospace', fontSize: '12px' }}
        />
      </div>

      {isAdmin && (
        <>
          <div className={styles.settingsDivider} />
          <div className={styles.settingsTitle}>Terminal Access</div>
          <p className={styles.settingsNote} style={{ color: '#fbbf24' }}>
            Warning: Terminal runs a real shell on this host. Localhost access is enabled by default
            (equivalent to sitting at this PC); only allow remote devices for trusted LAN/Tailscale
            IPs.
          </p>
          {terminalAccess ? (
            <>
              <label className={styles.settingsCheck}>
                <input
                  type="checkbox"
                  checked={terminalAccess.enabled}
                  disabled={!terminalAccess.loopback}
                  onChange={(e) =>
                    setTerminalAccess({ ...terminalAccess, enabled: e.target.checked })
                  }
                />
                Enable terminal (localhost)
              </label>
              <label className={styles.settingsCheck}>
                <input
                  type="checkbox"
                  checked={terminalAccess.allowRemote}
                  disabled={!terminalAccess.loopback}
                  onChange={(e) =>
                    setTerminalAccess({ ...terminalAccess, allowRemote: e.target.checked })
                  }
                />
                Allow remote devices (requires IP allowlist below)
              </label>
              <div className={styles.field}>
                <label className={styles.label}>
                  Allowed IPs (one per line; exact address or IPv4 CIDR, e.g. 192.168.1.0/24)
                </label>
                <textarea
                  className={styles.fieldInput}
                  value={terminalAccess.allowedIps}
                  disabled={!terminalAccess.loopback}
                  onChange={(e) =>
                    setTerminalAccess({ ...terminalAccess, allowedIps: e.target.value })
                  }
                  rows={3}
                  placeholder="192.168.1.50&#10;192.168.1.51"
                  style={{ resize: 'vertical', fontFamily: 'monospace', fontSize: '12px' }}
                  data-testid="terminal-allowed-ips"
                />
              </div>
              <p className={styles.settingsNote}>
                This device: {terminalAccess.address || 'unknown'}
                {terminalAccess.loopback
                  ? ' (host-local; settings can be changed here)'
                  : ` (remote; open http://localhost:${window.location.port || '3000'} on the host PC to edit)`}
                .{' '}
                {terminalAccess.allowRemote && !terminalAccess.allowedIps.trim()
                  ? 'An empty allowlist blocks all remote IPs.'
                  : ''}
              </p>
              <div className={styles.settingsActions}>
                <button
                  type="button"
                  className={styles.saveBtn}
                  onClick={() => void saveTerminalAccess()}
                  disabled={!terminalAccess.loopback}
                >
                  Save terminal access
                </button>
                {terminalMsg && <span className={styles.terminalStatus}>{terminalMsg}</span>}
              </div>
            </>
          ) : (
            <p className={styles.settingsNote}>Terminal settings unavailable.</p>
          )}
        </>
      )}

      <div className={styles.settingsDivider} />
      <div className={styles.settingsActions} style={{ justifyContent: 'space-between' }}>
        <button
          type="button"
          className={styles.cancelBtn}
          onClick={() => void handleLogout()}
          data-testid="logout-btn"
        >
          Log out{authStatus?.user?.username ? ` (${authStatus.user.username})` : ''}
        </button>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className={styles.cancelBtn} onClick={onClose}>
            Cancel
          </button>
          <button
            className={styles.saveBtn}
            onClick={() => {
              const llmCfg: LLMConfig = {
                provider,
                apiKey,
                baseUrl,
                model,
                ...(customHeaders.trim() ? { customHeaders } : {}),
              };
              const igCfg: ImageGenConfig | null = igBaseUrl.trim()
                ? {
                    provider: igProvider,
                    apiKey: igApiKey,
                    baseUrl: igBaseUrl,
                    model: igModel,
                    ...(igCustomHeaders.trim() ? { customHeaders: igCustomHeaders } : {}),
                  }
                : null;
              onSave(llmCfg, igCfg);
            }}
          >
            Save
          </button>
        </div>
      </div>
    </>
  );

  if (embedded) {
    return (
      <div
        className={`${styles.settingsModal} ${styles.settingsEmbedded}`}
        data-testid="settings-modal"
      >
        {body}
      </div>
    );
  }

  return (
    <div className={`${styles.overlay} ${styles.settingsOverlay}`} data-testid="settings-overlay">
      <div className={styles.settingsModal} data-testid="settings-modal">
        {body}
      </div>
    </div>
  );
};

export { ChatSettingsModal };
export default ChatPanel;
