import React, { useState, useRef, useEffect, useCallback, memo } from 'react';
import {
  Trash2,
  Minus,
  ChevronDown,
  ChevronRight,
  Pencil,
  List,
  Menu,
  Square,
  Brain,
  Zap,
  Download,
  Plus,
  X,
  Upload,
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
import {
  PROVIDER_MODELS,
  getDefaultProviderConfig,
  type LLMConfig,
  type LLMProvider,
} from '@/lib/llmModels';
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
  loadActionsFromMeta,
} from '@/lib/appRegistry';
import { seedMetaFiles } from '@/lib/seedMeta';
import { dispatchAgentAction, onUserAction } from '@/lib/vibeContainerMock';
import { closeAllWindows } from '@/lib/windowManager';
import { getFileToolDefinitions, isFileTool, executeFileTool } from '@/lib/fileTools';
import { setSessionPath } from '@/lib/sessionPath';
import {
  getMemoryToolDefinitions,
  isMemoryTool,
  executeMemoryTool,
  loadMemories,
  buildMemoryPrompt,
  type MemoryEntry,
} from '@/lib/memoryManager';
import { logger } from '@/lib/logger';
import {
  getImageGenToolDefinitions,
  isImageGenTool,
  executeImageGenTool,
} from '@/lib/imageGenTools';
import { getHtmlAppToolDefinitions, isHtmlAppTool, executeHtmlAppTool } from '@/lib/htmlAppTools';
import {
  getCanvasToolDefinitions,
  isCanvasTool,
  parseCanvasArgs,
  type CanvasPayload,
} from '@/lib/canvasTools';
import { SANDBOX_BRIDGE } from '@/lib/sandboxBridge';
import {
  createCanvasEntry,
  deleteCanvasEntry,
  getCanvasEntries,
  type CanvasEntry,
} from '@/lib/canvasStore';
import { getSandboxApps } from '@/lib/sandboxApps';
import { getH3EditToolDefinitions, isH3EditTool, executeH3EditTool } from '@/lib/h3EditTools';
import { useIsMobile } from '@/lib/useIsMobile';
import { loadModelParams, saveModelParams } from '@/lib/backend/modelParams';
import {
  loadChatHistorySync,
  clearChatHistory,
  buildSessionPath,
  type ChatHistoryData,
  type ChatSwipe,
  type DisplayMessage,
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
import CharacterPanel from './CharacterPanel';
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

  prompt += buildMemoryPrompt(memories);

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

const ActionsTaken: React.FC<{ calls: string[] }> = ({ calls }) => {
  const [open, setOpen] = useState(false);
  if (calls.length === 0) return null;

  return (
    <div className={styles.actionsTaken}>
      <button className={styles.actionsTakenToggle} onClick={() => setOpen(!open)}>
        Actions taken
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
      </button>
      {open && (
        <div className={styles.actionsTakenList}>
          {calls.map((c, i) => (
            <div key={i}>{c}</div>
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
  onClose: () => void;
  visible?: boolean;
  zIndex?: number;
  onFocus?: () => void;
}> = ({ onClose, visible = true, zIndex, onFocus }) => {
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

  const openCanvas = useCallback(
    (payload: CanvasPayload) => {
      setCanvas(payload);
      setShowCanvasHistory(false);
      centerCanvas();
      setCanvasOpen(true);
    },
    [centerCanvas],
  );

  useEffect(() => {
    setCanvasHistory(getCanvasEntries(character.id));
    setCanvasOpen(false);
    setCanvas(null);
    setShowCanvasHistory(false);
  }, [character.id]);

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
        if (next) setCanvas(next);
        else {
          setCanvas(null);
          setCanvasOpen(false);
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
  const [loading, setLoading] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [imageStatus, setImageStatus] = useState<{
    status: 'queued' | 'generating' | 'done' | 'error';
    prompt?: string;
    src?: string;
    error?: string;
  } | null>(null);
  const [showThinking, setShowThinking] = useState(false);
  const [modelThinking, setModelThinking] = useState(() => {
    try {
      return localStorage.getItem('openroom-model-thinking') !== 'off';
    } catch {
      return true;
    }
  });
  const [showSettings, setShowSettings] = useState(false);
  const [showChatSettings, setShowChatSettings] = useState(false);
  const [config, setConfig] = useState<LLMConfig | null>(loadConfigSync);
  const [imageGenConfig, setImageGenConfig] = useState<ImageGenConfig | null>(
    loadImageGenConfigSync,
  );
  const [chatMode, setChatMode] = useState<ChatMode>(loadChatMode);

  // Suggested replies from latest assistant message
  const [suggestedReplies, setSuggestedReplies] = useState<string[]>([]);
  const [showCharacterPanel, setShowCharacterPanel] = useState(false);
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

  // Pending tool calls for current response (grouped per assistant turn)
  const pendingToolCallsRef = useRef<string[]>([]);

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

  // Debounced save
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const sessionPathRef = useRef(sessionPath);
  sessionPathRef.current = sessionPath;

  useEffect(() => {
    if (!activeChatId) return;
    if (messages.length === 0 && chatHistory.length === 0) return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveChatSnapshot(sessionPathRef.current, activeChatId, {
        version: 1,
        savedAt: Date.now(),
        messages: messagesRef.current as DisplayMessage[],
        chatHistory: chatHistoryRef.current,
        suggestedReplies: suggestedRepliesRef.current,
        swipe: swipeState ?? undefined,
      }).then((entry) => {
        if (entry) {
          setChatIndex((prev) => [entry, ...prev.filter((e) => e.id !== entry.id)]);
        }
      });
    }, 500);
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [messages, chatHistory, suggestedReplies, activeChatId, swipeState]);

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
      setMessages([{ id: 'prologue', role: 'assistant', content: lines[0] }]);
      setChatHistory([{ role: 'assistant', content: lines[0] }]);
    } else {
      setMessages([]);
      setChatHistory([]);
    }
    const hasCardGreeting = (character.greetings?.length ?? 0) > 0;
    const enabled = character.suggested_replies_enabled !== false;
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
    setCanvas(null);
    setCanvasOpen(false);
    setCurrentEmotion(undefined);
  }, [modCollection, character, generateOpeningReplies]);

  // Load the chat index + active chat when the session (character × mod) changes.
  useEffect(() => {
    let cancelled = false;
    setActiveChatId('');
    setChatIndex([]);
    setSwipeState(null);
    setCanvas(null);
    setCanvasOpen(false);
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
      setActiveChatId(id);
      try {
        localStorage.setItem(activeChatKey(sessionPath), id);
      } catch {
        // storage unavailable
      }
      const data = await loadChatSnapshot(sessionPath, id);
      if (cancelled) return;
      if (!data || (data.messages.length === 0 && data.chatHistory.length === 0)) {
        seedPrologue();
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
        return;
      }

      setMessages(data.messages as CharacterDisplayMessage[]);
      setChatHistory(data.chatHistory);
      setSuggestedReplies(data.suggestedReplies ?? []);
      setSwipeState(data.swipe ?? null);
      setCurrentEmotion(undefined);

      const hasCardGreeting = (character.greetings?.length ?? 0) > 0;
      const enabled = character.suggested_replies_enabled !== false;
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
    // Load memories for SP injection
    loadMemories(sessionPath).then(setMemories);
    return () => {
      cancelled = true;
    };
  }, [sessionPath, modCollection, seedPrologue, character, generateOpeningReplies]);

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

  const handleClearHistory = useCallback(async () => {
    if (activeChatId) {
      await saveChatSnapshot(
        sessionPathRef.current,
        activeChatId,
        {
          version: 1,
          savedAt: Date.now(),
          messages: [],
          chatHistory: [],
          suggestedReplies: [],
        },
        'New Chat',
      );
      setChatIndex(await loadChatIndex(sessionPathRef.current));
    } else {
      await clearChatHistory(sessionPathRef.current);
    }
    seedPrologue();
  }, [seedPrologue, activeChatId]);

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
    setActiveChatId('');
    setChatIndex([]);
    setMessages([]);
    setChatHistory([]);
    setSuggestedReplies([]);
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
      setActiveChatId(chatIndexAfter[0].id);
      try {
        localStorage.setItem(activeChatKey(sp), chatIndexAfter[0].id);
      } catch {
        // storage unavailable
      }
    }

    // Re-seed meta files
    await seedMetaFiles();
  }, [modCollection, seedPrologue]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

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
    }),
    [messages, chatHistory, suggestedReplies, swipeState],
  );

  const persistCurrentChat = useCallback(async () => {
    if (!activeChatId) return;
    const entry = await saveChatSnapshot(sessionPath, activeChatId, currentSnapshot());
    if (entry) setChatIndex((prev) => [entry, ...prev.filter((e) => e.id !== entry.id)]);
  }, [activeChatId, sessionPath, currentSnapshot]);

  const applySnapshot = useCallback((data: ChatHistoryData) => {
    setMessages(data.messages as CharacterDisplayMessage[]);
    setChatHistory(data.chatHistory);
    setSuggestedReplies(data.suggestedReplies ?? []);
    setSwipeState(data.swipe ?? null);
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
      const data = await loadChatSnapshot(sessionPath, id);
      setActiveChatId(id);
      try {
        localStorage.setItem(activeChatKey(sessionPath), id);
      } catch {
        // storage unavailable
      }
      if (!data || (data.messages.length === 0 && data.chatHistory.length === 0)) {
        seedPrologue();
        return;
      }
      applySnapshot(data);
    },
    [sessionPath, seedPrologue, applySnapshot],
  );

  const handleNewChat = useCallback(async () => {
    if (loading) return;
    await persistCurrentChat();
    const data = buildSeedChat();
    const id = newChatId();
    await saveChatSnapshot(sessionPath, id, data, 'New Chat');
    applySnapshot(data);
    setActiveChatId(id);
    try {
      localStorage.setItem(activeChatKey(sessionPath), id);
    } catch {
      // storage unavailable
    }
    setChatIndex(await loadChatIndex(sessionPath));
    setShowChatList(false);
    const token = ++seedTokenRef.current;
    if (character.suggested_replies_enabled !== false && (character.greetings?.length ?? 0) > 0) {
      const greeting = getSeedGreetings(character, characterModEntry?.config.prologue)[0];
      if (greeting) void generateOpeningReplies(greeting, token);
    }
  }, [
    loading,
    persistCurrentChat,
    buildSeedChat,
    sessionPath,
    applySnapshot,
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
      setActiveChatId('');
      if (index[0]) {
        await openChat(index[0].id);
        return;
      }
      const data = buildSeedChat();
      const id = newChatId();
      await saveChatSnapshot(sessionPath, id, data, 'New Chat');
      applySnapshot(data);
      setActiveChatId(id);
      try {
        localStorage.setItem(activeChatKey(sessionPath), id);
      } catch {
        // storage unavailable
      }
      setChatIndex(await loadChatIndex(sessionPath));
    },
    [loading, sessionPath, activeChatId, openChat, buildSeedChat, applySnapshot],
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
        setActiveChatId(id);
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

  useEffect(() => {
    if (isMobile) {
      document.documentElement.style.setProperty(
        '--mobile-chat-h',
        mobileChatFull ? 'calc(100dvh - 56px)' : `${mobileChatHeight}dvh`,
      );
    } else {
      document.documentElement.style.removeProperty('--mobile-chat-h');
    }
  }, [isMobile, mobileChatHeight, mobileChatFull]);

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
      const startH = mobileChatFull
        ? ((window.innerHeight - 56) / window.innerHeight) * 100
        : mobileChatHeight;
      const onMove = (ev: PointerEvent) => {
        const delta = ((startY - ev.clientY) / window.innerHeight) * 100;
        const next = Math.max(20, startH + delta);
        if (ev.clientY <= 32 || next >= 88) {
          setMobileChatFull(true);
          setMobileChatHeight(93);
        } else {
          setMobileChatFull(false);
          setMobileChatHeight(Math.min(78, next));
        }
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [isMobile, mobileChatHeight, mobileChatFull],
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
      const actionMsg = actionQueueRef.current.shift()!;
      const cfg = configRef.current;
      if (!hasUsableLLMConfig(cfg)) break;

      const newHistory: ChatMessage[] = [
        ...chatHistoryRef.current,
        { role: 'user', content: actionMsg },
      ];
      const controller = new AbortController();
      abortRef.current = controller;
      setChatHistory(newHistory);
      setLoading(true);
      try {
        await runConversation(newHistory, cfg, controller.signal);
      } catch (err) {
        if (!controller.signal.aborted) {
          logger.error('ChatPanel', 'User action error:', err);
        }
      } finally {
        abortRef.current = null;
        setLoading(false);
      }
      if (controller.signal.aborted) {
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
  const handleSend = useCallback(
    async (overrideText?: string) => {
      const text = overrideText ?? input.trim();
      if (!text || loading) return;
      hardStopRef.current = false;
      if (!hasUsableLLMConfig(config)) {
        setShowSettings(true);
        return;
      }

      if (!overrideText) setInput('');
      setSuggestedReplies([]);
      setSwipeState(null);

      const userDisplay: CharacterDisplayMessage = {
        id: String(Date.now()),
        role: 'user',
        content: text,
      };
      addMessage(userDisplay);

      const newHistory: ChatMessage[] = [...chatHistory, { role: 'user', content: text }];
      setChatHistory(newHistory);

      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      try {
        await runConversation(newHistory, config, controller.signal);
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
    [input, loading, config, chatHistory, addMessage],
  );

  const handleStop = useCallback(() => {
    hardStopRef.current = true;
    actionQueueRef.current = [];
    abortRef.current?.abort();
    setLoading(false);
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
      const extra = await completeText(
        chatHistory.slice(0, lastAssistant + 1),
        config,
        controller.signal,
        256,
        characterRef.current.sampler_overrides,
      );
      if (!extra) return;
      const join = (base: string) => `${base}${base.endsWith(' ') ? '' : ' '}${extra}`;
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
  }, [loading, config, chatHistory, addMessage, swipeState]);

  const startEditMessage = useCallback((msg: CharacterDisplayMessage) => {
    setEditingMessageId(msg.id);
    setEditDraft(msg.content);
  }, []);

  const cancelEditMessage = useCallback(() => {
    setEditingMessageId(null);
    setEditDraft('');
  }, []);

  const saveEditedMessage = useCallback(() => {
    if (!editingMessageId) return;
    const nextContent = editDraft.trim();
    if (!nextContent) return;
    const target = messages.find((m) => m.id === editingMessageId);
    const role = target?.role === 'assistant' ? 'assistant' : 'user';
    const roleIndex = messages
      .filter((m) => m.role === role)
      .findIndex((m) => m.id === editingMessageId);
    setMessages((prev) =>
      prev.map((m) => (m.id === editingMessageId ? { ...m, content: nextContent } : m)),
    );
    setChatHistory((prev) => {
      let seen = -1;
      return prev.map((m) => {
        if (m.role !== role) return m;
        seen++;
        return seen === roleIndex ? { ...m, content: nextContent } : m;
      });
    });
    setEditingMessageId(null);
    setEditDraft('');
  }, [editingMessageId, editDraft, messages]);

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

  // Core conversation loop
  const runConversation = async (history: ChatMessage[], cfg: LLMConfig, signal?: AbortSignal) => {
    if (hardStopRef.current) return;
    await seedMetaFiles();
    await loadActionsFromMeta();
    const igCfg = imageGenConfigRef.current;
    const hasImageGen = !!igCfg && (igCfg.provider === 'comfyui' || !!igCfg.apiKey);
    const hasComfy = igCfg?.provider === 'comfyui';
    const mm = modManagerRef.current;
    const char = characterRef.current;

    const tools = [
      getRespondToUserToolDef(),
      getFinishTargetToolDef(),
      getListAppsToolDefinition(),
      getAppActionToolDefinition(),
      ...getFileToolDefinitions(),
      ...getMemoryToolDefinitions(),
      ...(hasImageGen ? getImageGenToolDefinitions() : []),
      ...(hasComfy ? getH3EditToolDefinitions() : []),
      ...getHtmlAppToolDefinitions(),
      ...getCanvasToolDefinitions(),
    ];

    const currentMemories = memoriesRef.current;
    let postHistory = '';
    try {
      postHistory = localStorage.getItem('openroom-post-history') || '';
    } catch {
      // storage unavailable
    }
    const fullMessages: ChatMessage[] = [
      { role: 'system', content: buildSystemPrompt(char, mm, hasImageGen, currentMemories) },
      ...history,
      ...(postHistory.trim()
        ? [{ role: 'system' as const, content: `Post-history instructions:\n${postHistory}` }]
        : []),
    ];

    let currentMessages = fullMessages;
    let iterations = 0;
    const maxIterations = chatModeMaxIterations(chatModeRef.current);
    let deliveredToUser = false;
    let deliveredContent: string | null = null;
    let emptyRounds = 0;
    let lastToolResult = '';
    let pendingReply: {
      content: string;
      emotion?: string;
      replies: string[];
      reasoning?: string;
    } | null = null;
    const signatureCounts = new Map<string, number>();
    pendingToolCallsRef.current = [];

    const forceReply = async () => {
      const nudge: ChatMessage = {
        role: 'system',
        content:
          'You have finished the actions. Reply to the user now using the respond_to_user tool. Do not call any other tool.',
      };
      try {
        const res = await chat(
          [...currentMessages, nudge],
          [getRespondToUserToolDef()],
          cfg,
          signal,
          {
            disableThinking: !modelThinkingRef.current,
            requestOverrides: characterRef.current.sampler_overrides,
          },
        );
        const tc = res.toolCalls.find((t) => t.function.name === 'respond_to_user');
        if (tc) {
          let params: Record<string, unknown> = {};
          try {
            params = JSON.parse(tc.function.arguments);
          } catch {
            // ignore
          }
          const expr =
            (params.character_expression as { content?: string; emotion?: string }) ?? {};
          const interaction = (params.user_interaction as { suggested_replies?: string[] }) ?? {};
          const content = expr.content ?? '';
          addMessage({
            id: String(Date.now()),
            role: 'assistant',
            content,
            reasoning: res.reasoning,
            emotion: expr.emotion,
            suggestedReplies: interaction.suggested_replies ?? [],
            toolCalls:
              pendingToolCallsRef.current.length > 0 ? [...pendingToolCallsRef.current] : undefined,
          });
          setSuggestedReplies(interaction.suggested_replies ?? []);
          if (expr.emotion) {
            clearEmotionVideoCache(character.id);
            setCurrentEmotion(expr.emotion);
          }
          setChatHistory((prev) => [...prev, { role: 'assistant', content }]);
          pendingToolCallsRef.current = [];
          deliveredContent = content;
          return;
        }
        if (res.content?.trim()) {
          addMessage({
            id: String(Date.now()),
            role: 'assistant',
            content: res.content,
            reasoning: res.reasoning,
            toolCalls:
              pendingToolCallsRef.current.length > 0 ? [...pendingToolCallsRef.current] : undefined,
          });
          setChatHistory((prev) => [...prev, { role: 'assistant', content: res.content }]);
          pendingToolCallsRef.current = [];
          deliveredContent = res.content;
          return;
        }
      } catch {
        // fall through to a synthesized reply
      }
      const fallback = lastToolResult ? `Done. ${lastToolResult.slice(0, 200)}` : 'Done.';
      addMessage({
        id: String(Date.now()),
        role: 'assistant',
        content: fallback,
        toolCalls:
          pendingToolCallsRef.current.length > 0 ? [...pendingToolCallsRef.current] : undefined,
      });
      setChatHistory((prev) => [...prev, { role: 'assistant', content: fallback }]);
      pendingToolCallsRef.current = [];
      deliveredContent = fallback;
    };

    while (iterations < maxIterations) {
      if (signal?.aborted || hardStopRef.current) break;
      iterations++;
      const response = await chat(currentMessages, tools, cfg, signal, {
        disableThinking: !modelThinkingRef.current,
        requestOverrides: characterRef.current.sampler_overrides,
      });

      if (response.toolCalls.length === 0) {
        if (response.content?.trim()) {
          addMessage({
            id: String(Date.now()),
            role: 'assistant',
            content: response.content,
            reasoning: response.reasoning,
            toolCalls:
              pendingToolCallsRef.current.length > 0 ? [...pendingToolCallsRef.current] : undefined,
          });
          setChatHistory((prev) => [...prev, { role: 'assistant', content: response.content }]);
          pendingToolCallsRef.current = [];
          deliveredToUser = true;
          deliveredContent = response.content;
          break;
        }
        emptyRounds++;
        if (emptyRounds >= 3) break;
        currentMessages = [
          ...currentMessages,
          {
            role: 'system',
            content:
              'You must reply to the user now using the respond_to_user tool. Do not return an empty response.',
          },
        ];
        continue;
      }
      emptyRounds = 0;

      // Has tool calls
      const assistantMsg: ChatMessage = {
        role: 'assistant',
        content: response.content,
        tool_calls: response.toolCalls,
      };
      currentMessages = [...currentMessages, assistantMsg];

      // Execute each tool call
      const toolResultStart = currentMessages.length;
      for (const tc of response.toolCalls) {
        if (signal?.aborted || hardStopRef.current) break;
        let params: Record<string, unknown> = {};
        try {
          params = JSON.parse(tc.function.arguments);
        } catch {
          // ignore
        }

        // ---- respond_to_user ----
        if (tc.function.name === 'respond_to_user') {
          const expr =
            (params.character_expression as { content?: string; emotion?: string }) ?? {};
          const interaction = (params.user_interaction as { suggested_replies?: string[] }) ?? {};

          const content = expr.content ?? '';
          const emotion = expr.emotion;
          const replies = interaction.suggested_replies ?? [];

          pendingReply = { content, emotion, replies, reasoning: response.reasoning };
          pendingToolCallsRef.current = [];
          currentMessages = [
            ...currentMessages,
            { role: 'tool', content: 'Message delivered.', tool_call_id: tc.id },
          ];
          continue;
        }

        // ---- finish_target ----
        if (tc.function.name === 'finish_target') {
          const targetIds = (params.target_ids as number[]) ?? [];
          if (mm) {
            const result = mm.finishTarget(targetIds);
            // Persist state via collection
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

            currentMessages = [
              ...currentMessages,
              { role: 'tool', content: JSON.stringify(result), tool_call_id: tc.id },
            ];
          } else {
            currentMessages = [
              ...currentMessages,
              { role: 'tool', content: 'No mod loaded.', tool_call_id: tc.id },
            ];
          }
          continue;
        }

        // ---- list_apps ----
        if (tc.function.name === 'list_apps') {
          const result = executeListApps();
          pendingToolCallsRef.current.push(`list_apps`);
          currentMessages = [
            ...currentMessages,
            { role: 'tool', content: result, tool_call_id: tc.id },
          ];
          continue;
        }

        // ---- File tools ----
        if (isFileTool(tc.function.name)) {
          pendingToolCallsRef.current.push(
            `${tc.function.name}(${JSON.stringify(params).slice(0, 60)})`,
          );
          try {
            const result = await executeFileTool(
              tc.function.name,
              params as Record<string, string>,
            );
            currentMessages = [
              ...currentMessages,
              { role: 'tool', content: result, tool_call_id: tc.id },
            ];
          } catch (err) {
            currentMessages = [
              ...currentMessages,
              {
                role: 'tool',
                content: `error: ${err instanceof Error ? err.message : String(err)}`,
                tool_call_id: tc.id,
              },
            ];
          }
          continue;
        }

        // ---- Image gen ----
        if (isImageGenTool(tc.function.name)) {
          pendingToolCallsRef.current.push('generate_image');
          try {
            const { result } = await executeImageGenTool(
              params as Record<string, string>,
              imageGenConfigRef.current,
              signal,
            );
            currentMessages = [
              ...currentMessages,
              { role: 'tool', content: result, tool_call_id: tc.id },
            ];
          } catch (err) {
            currentMessages = [
              ...currentMessages,
              {
                role: 'tool',
                content: `error: ${err instanceof Error ? err.message : String(err)}`,
                tool_call_id: tc.id,
              },
            ];
          }
          continue;
        }

        // ---- H3 reference image edit ----
        if (isH3EditTool(tc.function.name)) {
          pendingToolCallsRef.current.push('edit_image');
          try {
            const { result } = await executeH3EditTool(
              params as Record<string, string>,
              imageGenConfigRef.current,
              characterRef.current.character_meta_info?.base_image_url,
              signal,
            );
            currentMessages = [
              ...currentMessages,
              { role: 'tool', content: result, tool_call_id: tc.id },
            ];
          } catch (err) {
            currentMessages = [
              ...currentMessages,
              {
                role: 'tool',
                content: `error: ${err instanceof Error ? err.message : String(err)}`,
                tool_call_id: tc.id,
              },
            ];
          }
          continue;
        }

        // ---- Centered HTML canvas (not an app) ----
        if (isCanvasTool(tc.function.name)) {
          pendingToolCallsRef.current.push('show_canvas');
          try {
            const payload = parseCanvasArgs(params as Record<string, string>);
            const entry = createCanvasEntry(character.id, payload.title, payload.html);
            const stored = { ...payload, id: entry.id };
            setCanvasHistory(getCanvasEntries(character.id));
            pendingCanvasRef.current = stored;
            openCanvas(stored);
            currentMessages = [
              ...currentMessages,
              { role: 'tool', content: 'success: canvas shown to the user', tool_call_id: tc.id },
            ];
          } catch (err) {
            currentMessages = [
              ...currentMessages,
              {
                role: 'tool',
                content: `error: ${err instanceof Error ? err.message : String(err)}`,
                tool_call_id: tc.id,
              },
            ];
          }
          continue;
        }

        // ---- HTML sandbox apps ----
        if (isHtmlAppTool(tc.function.name)) {
          pendingToolCallsRef.current.push('create_html_app');
          try {
            const result = await executeHtmlAppTool(params as Record<string, string>, character.id);
            currentMessages = [
              ...currentMessages,
              { role: 'tool', content: result, tool_call_id: tc.id },
            ];
          } catch (err) {
            currentMessages = [
              ...currentMessages,
              {
                role: 'tool',
                content: `error: ${err instanceof Error ? err.message : String(err)}`,
                tool_call_id: tc.id,
              },
            ];
          }
          continue;
        }

        // ---- Memory tools ----
        if (isMemoryTool(tc.function.name)) {
          pendingToolCallsRef.current.push(`save_memory`);
          try {
            const result = await executeMemoryTool(
              sessionPathRef.current,
              params as Record<string, string>,
            );
            // Refresh memories for next turn's SP
            loadMemories(sessionPathRef.current).then(setMemories);
            currentMessages = [
              ...currentMessages,
              { role: 'tool', content: result, tool_call_id: tc.id },
            ];
          } catch (err) {
            currentMessages = [
              ...currentMessages,
              {
                role: 'tool',
                content: `error: ${err instanceof Error ? err.message : String(err)}`,
                tool_call_id: tc.id,
              },
            ];
          }
          continue;
        }

        // ---- app_action ----
        if (tc.function.name === 'app_action') {
          const strParams = params as Record<string, string>;
          const resolved = resolveAppAction(strParams.app_name, strParams.action_type);
          if (typeof resolved === 'string') {
            currentMessages = [
              ...currentMessages,
              { role: 'tool', content: resolved, tool_call_id: tc.id },
            ];
            continue;
          }

          pendingToolCallsRef.current.push(`${strParams.app_name}/${strParams.action_type}`);

          let actionParams: Record<string, string> = {};
          if (strParams.params) {
            try {
              actionParams = JSON.parse(strParams.params);
            } catch {
              // empty
            }
          }

          try {
            const result = await dispatchAgentAction({
              app_id: resolved.appId,
              action_type: resolved.actionType,
              params: actionParams,
            });
            currentMessages = [
              ...currentMessages,
              { role: 'tool', content: result, tool_call_id: tc.id },
            ];
          } catch (err) {
            currentMessages = [
              ...currentMessages,
              {
                role: 'tool',
                content: `error: ${err instanceof Error ? err.message : String(err)}`,
                tool_call_id: tc.id,
              },
            ];
          }
          continue;
        }

        // Unknown tool
        currentMessages = [
          ...currentMessages,
          { role: 'tool', content: 'error: unknown tool', tool_call_id: tc.id },
        ];
      }

      const appendedTools = currentMessages.slice(toolResultStart).filter((m) => m.role === 'tool');
      if (appendedTools.length > 0) {
        lastToolResult = appendedTools[appendedTools.length - 1].content;
      }

      if (signal?.aborted || hardStopRef.current) break;

      if (pendingReply) {
        addMessage({
          id: String(Date.now()),
          role: 'assistant',
          content: pendingReply.content,
          reasoning: pendingReply.reasoning,
          emotion: pendingReply.emotion,
          suggestedReplies: pendingReply.replies,
          toolCalls:
            pendingToolCallsRef.current.length > 0 ? [...pendingToolCallsRef.current] : undefined,
        });
        setSuggestedReplies(pendingReply.replies);
        if (pendingReply.emotion) {
          clearEmotionVideoCache(character.id);
          setCurrentEmotion(pendingReply.emotion);
        }
        setChatHistory((prev) => [...prev, { role: 'assistant', content: pendingReply.content }]);
        pendingToolCallsRef.current = [];
        deliveredContent = pendingReply.content;
        deliveredToUser = true;
        break;
      }

      // Repeated identical tool batches (no progress) -> stop and force a reply.
      const signature = response.toolCalls
        .map((tc) => `${tc.function.name}:${tc.function.arguments}`)
        .sort()
        .join('|');
      const signatureCount = (signatureCounts.get(signature) ?? 0) + 1;
      signatureCounts.set(signature, signatureCount);
      if (signatureCount >= 3) break;

      setChatHistory(currentMessages.slice(1));
    }

    if (!deliveredToUser && !signal?.aborted && !hardStopRef.current) {
      await forceReply();
    }
    return deliveredContent;
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  // Drop the last assistant turn and let the model answer again. The previous
  // reply is kept as a swipe alternative.
  const handleRegenerate = useCallback(async () => {
    if (loading || !hasUsableLLMConfig(config)) return;
    const lastAssistant = chatHistory.map((m) => m.role).lastIndexOf('assistant');
    if (lastAssistant < 0) return;
    const oldContent = chatHistory[lastAssistant]?.content ?? '';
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
    let newHistory = chatHistory.slice(0, lastAssistant);
    while (newHistory.length > 0 && newHistory[newHistory.length - 1].role === 'tool') {
      newHistory = newHistory.slice(0, -1);
    }
    setChatHistory(newHistory);
    setMessages((prev) => {
      const next = [...prev];
      while (next.length > 0 && next[next.length - 1].role !== 'user') next.pop();
      return next;
    });
    setSuggestedReplies([]);
    lastAttachedCanvasRef.current = null;
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    try {
      const newContent = await runConversation(newHistory, config, controller.signal);
      if (newContent) {
        // runConversation appends through its state closure; commit the trimmed
        // history explicitly so swipe indices and the arrow row stay aligned.
        setChatHistory([...newHistory, { role: 'assistant', content: newContent }]);
        setSwipeState({
          historyIndex: newHistory.length,
          index: baseContents.length,
          contents: [...baseContents, newContent],
          canvases: [...baseCanvases, lastAttachedCanvasRef.current],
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
  }, [loading, config, chatHistory, addMessage, swipeState, messages]);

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
  const chatScrim = (1 - chatTransparency / 100) * 0.94;
  const bubbleOpacity = Math.max(0, Math.min(100, character.bubble_opacity ?? 100));
  const bubbleBlur = Math.max(0, Math.min(30, character.bubble_blur ?? 0));
  const chatFontSize = Math.max(11, Math.min(20, character.chat_font_size ?? 13));
  // Backdrop blur is only visible through a translucent surface. As blur rises,
  // cap the effective bubble opacity so the frosted effect is actually visible.
  const effectiveBubbleOpacity =
    bubbleBlur > 0 ? Math.min(bubbleOpacity, Math.max(15, 100 - bubbleBlur * 1.5)) : bubbleOpacity;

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
            onClick={() => setCanvasOpen(false)}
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
          srcDoc={SANDBOX_BRIDGE + canvas.html}
          sandbox="allow-scripts allow-forms allow-modals"
          data-testid="canvas-frame"
        />
      </div>
    ) : null;

  if (!visible) return <>{canvasNode}</>;

  return (
    <>
      <div
        className={`${styles.panel} ${character.avatar_mode === 'card' ? styles.cardOnly : ''}`}
        data-testid="chat-panel"
        style={
          {
            ...(zIndex !== null && zIndex !== undefined ? { zIndex } : {}),
            ...(isMobile
              ? {
                  height: mobileChatFull ? 'calc(100dvh - 56px)' : `${mobileChatHeight}dvh`,
                }
              : {}),
            '--chat-scrim': String(chatScrim),
            '--chat-scrim-mid': String(chatScrim * 0.8),
            '--chat-scrim-top': String(chatScrim * 0.4),
            '--chat-blur': `${Math.max(0, Math.min(20, character.chat_blur ?? 10))}px`,
            '--bubble-opacity': `${effectiveBubbleOpacity}%`,
            '--bubble-blur': `${bubbleBlur}px`,
            '--chat-font-size': `${chatFontSize}px`,
          } as React.CSSProperties
        }
        onMouseDown={onFocus}
      >
        {/* Left: Character Avatar */}
        <div className={styles.avatarSide}>
          <CharacterAvatar
            character={character}
            emotion={currentEmotion}
            onEmotionEnd={() => setCurrentEmotion(undefined)}
          />
        </div>

        {/* Right: Chat */}
        <div className={styles.chatSide}>
          <div
            className={styles.header}
            onPointerDown={handleHeaderPointerDown}
            data-testid="chat-header"
          >
            <button
              className={styles.iconBtn}
              onClick={() => setShowChatList(true)}
              title="Chats"
              data-testid="chat-list-toggle"
            >
              <List size={16} />
            </button>
            <div
              className={styles.headerLeft}
              onClick={() => setShowCharacterPanel(true)}
              style={{ cursor: 'pointer' }}
            >
              <span className={styles.characterName}>{character.character_name}</span>
              <span className={styles.promptStats} title="Approximate prompt size (characters / 4)">
                ~
                {Math.ceil(
                  chatHistory.reduce((n, m) => n + (m.content?.length || 0), 0) / 4,
                ).toLocaleString()}{' '}
                tok
              </span>
              <ChevronRight size={14} style={{ color: 'rgba(255,255,255,0.4)' }} />
            </div>
            {modManager && (
              <div className={styles.stageCenter}>
                <div onClick={() => setShowModPanel(true)} style={{ cursor: 'pointer' }}>
                  <StageIndicator modManager={modManager} />
                </div>
              </div>
            )}
            <div className={styles.headerActions}>
              {loading && (
                <button
                  className={styles.iconBtn}
                  onClick={handleStop}
                  title="Stop generating"
                  data-testid="hard-stop"
                >
                  <Square size={14} />
                </button>
              )}
              <button
                className={styles.iconBtn}
                onClick={() => setShowThinking((v) => !v)}
                title={showThinking ? 'Hide thinking' : 'Show thinking'}
                data-testid="thinking-toggle"
              >
                <Brain size={16} />
              </button>
              <button
                className={styles.iconBtn}
                onClick={() =>
                  setModelThinking((v) => {
                    const next = !v;
                    try {
                      localStorage.setItem('openroom-model-thinking', next ? 'on' : 'off');
                    } catch {
                      // ignore
                    }
                    return next;
                  })
                }
                title={`Model thinking: ${modelThinking ? 'ON' : 'OFF'}`}
                data-testid="model-thinking-toggle"
              >
                <Zap size={16} style={{ opacity: modelThinking ? 1 : 0.45 }} />
              </button>
              <button
                className={styles.iconBtn}
                onClick={handleExportChat}
                title="Export chat (JSON)"
                data-testid="export-chat"
              >
                <Download size={16} />
              </button>
              <button className={styles.iconBtn} onClick={onClose} title="Minimize">
                <Minus size={16} />
              </button>
            </div>
          </div>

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

          <div className={styles.messages} data-testid="chat-messages">
            {messages.length === 0 && (
              <div className={styles.emptyState}>
                {hasUsableLLMConfig(config)
                  ? `${character.character_name} is ready to chat...`
                  : 'Open settings to configure your LLM connection'}
              </div>
            )}
            {messages.map((msg) => (
              <React.Fragment key={msg.id}>
                {msg.role === 'assistant' && msg.reasoning && (
                  <div className={styles.thinking}>
                    <button
                      className={styles.thinkingToggle}
                      onClick={() => setShowThinking((v) => !v)}
                      data-testid="thinking-block-toggle"
                    >
                      <Brain size={12} /> Thinking {showThinking ? '▾' : '▸'}
                    </button>
                    {showThinking && <pre className={styles.thinkingBody}>{msg.reasoning}</pre>}
                  </div>
                )}
                <div
                  data-testid="chat-message"
                  className={`${styles.message} ${
                    msg.role === 'user'
                      ? styles.user
                      : msg.role === 'tool'
                        ? styles.toolInfo
                        : styles.assistant
                  }`}
                >
                  {editingMessageId === msg.id ? (
                    <div className={styles.editBox}>
                      <textarea
                        className={styles.editInput}
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        rows={3}
                        data-testid="message-edit-input"
                      />
                      <div className={styles.editActions}>
                        <button
                          className={styles.actionBtn}
                          onClick={saveEditedMessage}
                          data-testid="message-edit-save"
                        >
                          Save
                        </button>
                        <button className={styles.actionBtn} onClick={cancelEditMessage}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : msg.role === 'assistant' ? (
                    renderMessageContent(msg.content)
                  ) : (
                    msg.content
                  )}
                  {msg.imageUrl && (
                    <img src={msg.imageUrl} alt="Generated" className={styles.messageImage} />
                  )}
                </div>
                {msg.toolCalls && msg.toolCalls.length > 0 && (
                  <ActionsTaken calls={msg.toolCalls} />
                )}
                {!loading &&
                  (msg.role === 'user' || msg.role === 'assistant') &&
                  editingMessageId !== msg.id && (
                    <div className={styles.messageActions}>
                      <button
                        className={styles.actionBtn}
                        onClick={() => startEditMessage(msg)}
                        title="Edit message"
                        data-testid="message-edit"
                      >
                        <Pencil size={11} /> Edit
                      </button>
                    </div>
                  )}
                {!loading && msg.role === 'assistant' && msg.id === lastAssistantId && (
                  <div className={styles.messageActions}>
                    {swipeState &&
                      swipeState.historyIndex === lastHistoryAssistant &&
                      swipeState.contents.length > 1 && (
                        <div className={styles.swipeRow} data-testid="swipe-row">
                          <button
                            className={styles.actionBtn}
                            onClick={() => handleSwipe(-1)}
                            disabled={swipeState.index === 0}
                            title="Previous reply"
                          >
                            ‹
                          </button>
                          <span className={styles.swipeCount}>
                            {swipeState.index + 1}/{swipeState.contents.length}
                          </span>
                          <button
                            className={styles.actionBtn}
                            onClick={() => handleSwipe(1)}
                            disabled={swipeState.index === swipeState.contents.length - 1}
                            title="Next reply"
                          >
                            ›
                          </button>
                        </div>
                      )}
                    <button
                      className={styles.actionBtn}
                      onClick={handleContinue}
                      title="Continue this message using raw text completion"
                      data-testid="continue-btn"
                    >
                      Continue
                    </button>
                    <button
                      className={styles.actionBtn}
                      onClick={handleRegenerate}
                      title="Regenerate this reply"
                      data-testid="regen-btn"
                    >
                      Regenerate
                    </button>
                  </div>
                )}
              </React.Fragment>
            ))}
            {loading && <div className={styles.loading}>Thinking...</div>}
            <div ref={messagesEndRef} />
          </div>

          {/* Suggested Replies */}
          {suggestedReplies.length > 0 &&
            !loading &&
            character.suggested_replies_enabled !== false && (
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

          <div className={styles.inputArea}>
            <textarea
              className={styles.input}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Type a message..."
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
                disabled={!input.trim()}
                data-testid="send-btn"
              >
                Send
              </button>
            )}
          </div>
        </div>
      </div>

      {canvasNode}

      {showChatList && (
        <div className={styles.chatListOverlay} onClick={() => setShowChatList(false)}>
          <div className={styles.chatListPanel} onClick={(e) => e.stopPropagation()}>
            <div className={styles.chatListHeader}>
              <span className={styles.chatListHeading}>Chats</span>
              <button className={styles.chatListNew} onClick={handleNewChat} data-testid="new-chat">
                <Plus size={13} /> New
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
                    onClick={() => handleSwitchChat(entry.id)}
                    data-testid={`chat-item-${entry.id}`}
                  >
                    <div className={styles.chatListInfo}>
                      <span className={styles.chatListTitle}>{entry.title}</span>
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
                  handleClearHistory();
                  setShowChatList(false);
                }}
                data-testid="drawer-clear-chat"
              >
                <Trash2 size={13} /> Clear chat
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

      {showChatSettings && (
        <ChatSettingsModal
          character={character}
          config={config}
          imageGenConfig={imageGenConfig}
          onUpdate={updateActiveCharacter}
          onOpenChats={() => {
            setShowChatSettings(false);
            setShowChatList(true);
          }}
          onSaveGlobal={(c, igc) => {
            setConfig(c);
            setImageGenConfig(igc);
            saveConfig(c, igc);
            window.dispatchEvent(new CustomEvent(LLM_CONFIG_CHANGED_EVENT, { detail: c }));
          }}
          onClose={() => setShowChatSettings(false)}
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

      {showCharacterPanel && (
        <CharacterPanel
          collection={charCollection}
          onSave={(col) => {
            if (loading) return;
            setCharCollection(col);
            saveCharacterCollection(col);
            setShowCharacterPanel(false);
          }}
          onClose={() => setShowCharacterPanel(false)}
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
  text?: boolean;
}> = [
  { key: 'temperature', label: 'Temperature', step: '0.01' },
  { key: 'min_p', label: 'Min P', step: '0.01' },
  { key: 'top_p', label: 'Top P', step: '0.01' },
  { key: 'nsigma', label: 'NSigma', step: '0.01' },
  { key: 'adaptive_p', label: 'Adaptive P', step: '0.01' },
  { key: 'top_k', label: 'Top K', step: '1' },
  { key: 'dry_multiplier', label: 'DRY multiplier', step: '0.01' },
  { key: 'dry_base', label: 'DRY base', step: '0.01' },
  { key: 'dry_allowed_length', label: 'DRY allowed length', step: '1' },
  { key: 'dry_penalty_last_n', label: 'DRY penalty last n', step: '1' },
  { key: 'reasoning_budget', label: 'Reasoning budget', step: '1' },
  { key: 'reasoning_budget_message', label: 'Reasoning budget message', text: true },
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
}> = ({
  character,
  config,
  imageGenConfig,
  onUpdate,
  onOpenChats,
  onSaveGlobal,
  onClose,
  embedded = false,
}) => {
  const [tab, setTab] = useState<'chat' | 'samplers' | 'appearance' | 'apps' | 'global'>('chat');
  const [bgTransparency, setBgTransparency] = useState(character.chat_transparency ?? 0);
  const [bgBlur, setBgBlur] = useState(character.chat_blur ?? 10);
  const chatFontSize = Math.max(11, Math.min(20, character.chat_font_size ?? 13));
  const bgTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  const appOptions = [
    ...getDesktopApps().map((app) => ({ id: String(app.appId), label: app.displayName })),
    ...getSandboxApps()
      .filter((app) => !app.characterId || app.characterId === character.id)
      .map((app) => ({ id: String(app.appId), label: app.title })),
  ];
  const disabledApps = character.disabled_apps ?? [];
  const toggleApp = (id: string, enabled: boolean) => {
    onUpdate({
      disabled_apps: enabled
        ? disabledApps.filter((appId) => appId !== id)
        : [...new Set([...disabledApps, id])],
    });
  };

  const content = (
    <>
      <div className={styles.settingsTitleRow}>
        <div className={styles.settingsTitle}>{character.character_name}&apos;s Chat Settings</div>
        {!embedded && (
          <button type="button" className={styles.iconBtn} onClick={onClose} title="Close">
            <X size={16} />
          </button>
        )}
      </div>

      <div className={styles.settingsTabs}>
        <button
          type="button"
          className={`${styles.settingsTab} ${tab === 'chat' ? styles.settingsTabActive : ''}`}
          onClick={() => setTab('chat')}
        >
          Chat &amp; branches
        </button>
        <button
          type="button"
          className={`${styles.settingsTab} ${tab === 'samplers' ? styles.settingsTabActive : ''}`}
          onClick={() => setTab('samplers')}
        >
          Samplers
        </button>
        <button
          type="button"
          className={`${styles.settingsTab} ${tab === 'appearance' ? styles.settingsTabActive : ''}`}
          onClick={() => setTab('appearance')}
        >
          Appearance
        </button>
        <button
          type="button"
          className={`${styles.settingsTab} ${tab === 'apps' ? styles.settingsTabActive : ''}`}
          onClick={() => setTab('apps')}
        >
          Apps
        </button>
        <button
          type="button"
          className={`${styles.settingsTab} ${tab === 'global' ? styles.settingsTabActive : ''}`}
          onClick={() => setTab('global')}
        >
          Global settings
        </button>
      </div>

      {tab === 'chat' && (
        <div className={styles.field}>
          <p className={styles.settingsNote}>
            Manage chats, branches, and starting-message swipes. Branch management currently uses
            the main chat swipe controls.
          </p>
          <label className={styles.settingsCheck}>
            <input
              type="checkbox"
              checked={character.suggested_replies_enabled !== false}
              onChange={(e) => onUpdate({ suggested_replies_enabled: e.target.checked })}
              data-testid="suggested-replies-enabled"
            />
            Starting follow-up suggestions
          </label>
          <button type="button" className={styles.settingsChatBtn} onClick={onOpenChats}>
            Manage chats
          </button>
        </div>
      )}

      {tab === 'samplers' && (
        <div className={styles.samplerGrid}>
          {SAMPLER_FIELDS.map((f) => (
            <label key={f.key} className={styles.samplerField}>
              <span>{f.label}</span>
              <input
                className={styles.fieldInput}
                type={f.text ? 'text' : 'number'}
                step={f.text ? undefined : f.step}
                value={draft[f.key] ?? ''}
                onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                onBlur={(e) => commitSampler(f.key, e.target.value, !!f.text)}
                placeholder="default"
                data-testid={`sampler-${f.key}`}
              />
            </label>
          ))}
        </div>
      )}

      {tab === 'appearance' && (
        <>
          <div className={styles.field}>
            <label className={styles.label}>Chat text size: {chatFontSize}px</label>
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
            <label className={styles.label}>Chat background transparency: {bgTransparency}%</label>
            <input
              className={styles.rangeInput}
              type="range"
              min={0}
              max={100}
              value={bgTransparency}
              onChange={(e) => {
                const value = Number(e.target.value);
                setBgTransparency(value);
                updateBackground({ chat_transparency: value });
              }}
              onPointerUp={() => onUpdate({ chat_transparency: bgTransparency })}
              data-testid="chat-transparency"
            />
          </div>
          <div className={styles.field}>
            <label className={styles.label}>Chat background blur: {bgBlur}px</label>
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
              Message bubble opacity: {character.bubble_opacity ?? 100}%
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
            <label className={styles.label}>
              Message bubble blur: {character.bubble_blur ?? 0}px
            </label>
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
          <div className={styles.field}>
            <label className={styles.label}>
              Wallpaper horizontal: {character.wallpaper_x ?? 50}%
            </label>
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
            <label className={styles.label}>
              Wallpaper vertical: {character.wallpaper_y ?? 50}%
            </label>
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
        </>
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
                  checked={!disabledApps.includes(app.id)}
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
      className={`${styles.overlay} ${styles.settingsOverlay}`}
      data-testid="chat-settings-overlay"
    >
      <div className={styles.settingsModal} data-testid="chat-settings-modal">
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
  // LLM settings
  const [provider, setProvider] = useState<LLMProvider>(config?.provider || 'llama.cpp');
  const [apiKey, setApiKey] = useState(config?.apiKey || '');
  const [baseUrl, setBaseUrl] = useState(config?.baseUrl || '');
  const [model, setModel] = useState(config?.model || '');
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);
  const [modelFetch, setModelFetch] = useState<{ loading: boolean; error?: string }>({
    loading: false,
  });
  const [customHeaders, setCustomHeaders] = useState(config?.customHeaders || '');
  const [manualModelMode, setManualModelMode] = useState(false);
  const [modelParamsText, setModelParamsText] = useState('{}');
  const [paramsStatus, setParamsStatus] = useState<string | null>(null);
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

  useEffect(() => {
    let active = true;
    loadModelParams(model).then((params) => {
      if (active) setModelParamsText(JSON.stringify(params, null, 2));
    });
    return () => {
      active = false;
    };
  }, [model]);

  const handleSaveModelParams = async () => {
    try {
      const parsed = JSON.parse(modelParamsText || '{}');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Params must be a JSON object');
      }
      await saveModelParams(model, parsed);
      setParamsStatus('Saved');
    } catch (err) {
      setParamsStatus(err instanceof Error ? err.message : 'Invalid JSON');
    }
  };

  const isPresetModel = PROVIDER_MODELS[provider]?.includes(model) ?? false;
  const showDropdown = !manualModelMode && isPresetModel;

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

  const handleProviderChange = (p: LLMProvider) => {
    setProvider(p);
    const defaults = getDefaultProviderConfig(p);
    setBaseUrl(defaults.baseUrl);
    setModel(defaults.model);
    setManualModelMode(false);
    setDiscoveredModels([]);
    setModelFetch({ loading: false });
  };

  const handleModelChange = (newModel: string) => {
    setModel(newModel);
    setManualModelMode(false);
  };

  const handleFetchModels = async () => {
    setModelFetch({ loading: true });
    try {
      const models = await fetchAvailableModels({
        provider,
        apiKey,
        baseUrl,
        model,
        ...(customHeaders.trim() ? { customHeaders } : {}),
      });
      setDiscoveredModels(models);
      if (models.length === 0) {
        setModelFetch({ loading: false, error: 'Server returned no models' });
        return;
      }
      setModelFetch({ loading: false });
      if (!model || !models.includes(model)) {
        setModel(models[0]);
        setManualModelMode(false);
      }
    } catch (err) {
      setDiscoveredModels([]);
      setModelFetch({
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleIgProviderChange = (p: ImageGenProvider) => {
    setIgProvider(p);
    const defaults = getDefaultImageGenConfig(p);
    setIgBaseUrl(defaults.baseUrl);
    setIgModel(defaults.model);
  };

  const body = (
    <>
      <div className={styles.settingsTitle}>Global Settings</div>

      <div className={styles.field}>
        <label className={styles.label}>Provider</label>
        <select
          className={styles.select}
          value={provider}
          onChange={(e) => handleProviderChange(e.target.value as LLMProvider)}
        >
          <option value="openai">OpenAI</option>
          <option value="anthropic">Anthropic</option>
          <option value="deepseek">DeepSeek</option>
          <option value="llama.cpp">llama.cpp</option>
          <option value="minimax">MiniMax</option>
          <option value="z.ai">Z.ai</option>
          <option value="kimi">Kimi</option>
          <option value="openrouter">OpenRouter</option>
        </select>
      </div>

      <div className={styles.field}>
        <label className={styles.label}>API Key</label>
        <input
          className={styles.fieldInput}
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder="Optional for local servers"
        />
      </div>

      <div className={styles.field}>
        <label className={styles.label}>Base URL</label>
        <input
          className={styles.fieldInput}
          value={baseUrl}
          onChange={(e) => {
            setBaseUrl(e.target.value);
            setDiscoveredModels([]);
            setModelFetch({ loading: false });
          }}
        />
      </div>

      <div className={styles.field}>
        <label className={styles.label}>Model</label>
        <div className={styles.modelSelectorWrapper}>
          {discoveredModels.length > 0 ? (
            <select
              className={styles.select}
              value={model}
              onChange={(e) => handleModelChange(e.target.value)}
            >
              {model && !discoveredModels.includes(model) && <option value={model}>{model}</option>}
              {discoveredModels.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          ) : showDropdown ? (
            <>
              <select
                className={styles.select}
                value={model}
                onChange={(e) => handleModelChange(e.target.value)}
              >
                {PROVIDER_MODELS[provider]?.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setManualModelMode(true)}
                className={styles.manualToggleBtn}
                title="Enter custom model name"
              >
                <Pencil size={14} />
              </button>
            </>
          ) : (
            <>
              <input
                className={styles.fieldInput}
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="e.g. gpt-4-turbo"
              />
              {isPresetModel && (
                <button
                  type="button"
                  onClick={() => setManualModelMode(false)}
                  className={styles.manualToggleBtn}
                  title="Back to model list"
                >
                  <List size={14} />
                </button>
              )}
            </>
          )}
          <button
            type="button"
            onClick={handleFetchModels}
            className={styles.manualToggleBtn}
            disabled={modelFetch.loading || !baseUrl.trim()}
            title="Fetch model list from the server"
          >
            {modelFetch.loading ? '…' : '↻'}
          </button>
        </div>
        {modelFetch.error && (
          <p style={{ color: '#f87171', fontSize: 12, margin: '4px 0 0' }}>{modelFetch.error}</p>
        )}
      </div>

      <div className={styles.field}>
        <label className={styles.label}>Custom Headers (one per line, Key: Value)</label>
        <textarea
          className={styles.fieldInput}
          value={customHeaders}
          onChange={(e) => setCustomHeaders(e.target.value)}
          placeholder={'X-Custom-Header: value\nAnother-Header: value'}
          rows={3}
          style={{ resize: 'vertical', fontFamily: 'monospace', fontSize: '12px' }}
        />
      </div>

      <div className={styles.field}>
        <label className={styles.label}>
          Request Params (JSON, merged into every request for this model)
        </label>
        <textarea
          className={styles.fieldInput}
          value={modelParamsText}
          onChange={(e) => {
            setModelParamsText(e.target.value);
            setParamsStatus(null);
          }}
          rows={6}
          spellCheck={false}
          placeholder={
            '{\n  "temperature": 0.8,\n  "top_p": 0.95,\n  "reasoning_effort": "no_think"\n}'
          }
          style={{ resize: 'vertical', fontFamily: 'monospace', fontSize: '12px' }}
          data-testid="model-params-json"
        />
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
          <button type="button" className={styles.saveBtn} onClick={handleSaveModelParams}>
            Save params
          </button>
          {paramsStatus && (
            <span
              style={{
                fontSize: 11,
                color: paramsStatus === 'Saved' ? 'var(--cc-success, #a6e3a1)' : '#f87171',
              }}
            >
              {paramsStatus}
            </span>
          )}
        </div>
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

      <div className={styles.settingsDivider} />
      <div className={styles.settingsTitle}>Terminal Access</div>
      {terminalAccess ? (
        <>
          <label className={styles.settingsCheck}>
            <input
              type="checkbox"
              checked={terminalAccess.enabled}
              disabled={!terminalAccess.loopback}
              onChange={(e) => setTerminalAccess({ ...terminalAccess, enabled: e.target.checked })}
            />
            Enable terminal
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
            Allow remote devices
          </label>
          <div className={styles.field}>
            <label className={styles.label}>
              Allowed IPs (one per line; exact address or IPv4 CIDR, e.g. 192.168.1.0/24)
            </label>
            <textarea
              className={styles.fieldInput}
              value={terminalAccess.allowedIps}
              disabled={!terminalAccess.loopback}
              onChange={(e) => setTerminalAccess({ ...terminalAccess, allowedIps: e.target.value })}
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
              : ' (remote; settings are read-only here)'}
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

      <div className={styles.settingsActions}>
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
