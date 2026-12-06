/**
 * Chat History Persistence
 *
 * Persists chat history per session (character × mod) to
 * ~/.openroom/sessions/{charId}/{modId}/chat.json via dev-server API.
 *
 * Aligned with SillyTavern (per-message swipes, editable history, Author's Note,
 * real chat branches) and Open WebUI (per-swipe modelId for future multi-model compare).
 */

import type { ChatMessage } from './llmClient';

export interface MessageStats {
  modelId: string;
  modelLabel?: string;
  backend?: string;
  completionMode?: 'chat' | 'text';
  samplers?: Record<string, number | string>;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  durationMs?: number;
  generatedAt: number;
}

export interface MessageSwipeVariant {
  content: string;
  reasoning?: string;
  modelId?: string;
  stats?: MessageStats;
  canvas?: { id?: string; title: string; html: string } | null;
}

export interface ReplayAction {
  kind: 'canvas' | 'wallpaper' | 'open_app';
  label: string;
  canvas?: { id?: string; title: string; html: string };
  wallpaperUrl?: string;
  loop?: boolean;
  appId?: number;
}

export interface DisplayMessage {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  imageUrl?: string;
  /** Model reasoning captured for this reply (shown behind an inline toggle). */
  reasoning?: string;
  /** Canvas attached to this assistant turn, reopenable from its bubble. */
  canvas?: { id?: string; title: string; html: string };
  /** Repeatable actions captured during this turn (replay video, reopen canvas, open app). */
  replayActions?: ReplayAction[];
  /** Model ID that produced this reply (Open WebUI multi-model compare ready). */
  modelId?: string;
  /** Per-message generation telemetry (tokens, model, samplers, timing). */
  stats?: MessageStats;
  /** Author/persona name snapshot at send time (optional). */
  authorName?: string;
  /** Author/persona avatar URL snapshot at send time (optional). */
  authorAvatar?: string;
  /** SillyTavern-style per-message swipe variants (optional). */
  swipes?: MessageSwipeVariant[];
  /** Active index within `swipes`. */
  swipeIndex?: number;
}

export interface ChatSwipe {
  /** Index of the assistant message in chatHistory. */
  historyIndex: number;
  index: number;
  contents: string[];
  /** Canvas payload for each alternative. */
  canvases?: Array<{ title: string; html: string } | null>;
  /** Reasoning payload for each alternative. */
  reasonings?: Array<string | undefined>;
  /** Model ID that generated each alternative. */
  modelIds?: Array<string | undefined>;
}

export interface ChatHistoryData {
  version: 1;
  savedAt: number;
  messages: DisplayMessage[];
  chatHistory: ChatMessage[];
  suggestedReplies?: string[];
  swipe?: ChatSwipe;
  /** SillyTavern-style Author's Note injected into conversation history at `authorsNoteDepth`. */
  authorsNote?: string;
  /** Depth from end of chat history (0 = after last message, default 4). */
  authorsNoteDepth?: number;
  /** Optional per-chat system prompt override (appended/replaces character instructions). */
  systemPromptOverride?: string;
  /** Optional branch lineage metadata. */
  parentChatId?: string;
  branchPointMessageId?: string;
}

/** Build session path segment from character and mod IDs */
export function buildSessionPath(charId: string, modId: string): string {
  return `${charId}/${modId}`;
}

const API_PATH = '/api/session-data';

function apiUrl(sessionPath: string, file: string): string {
  return `${API_PATH}?path=${encodeURIComponent(`${sessionPath}/chat/${file}`)}`;
}

export async function loadChatHistory(sessionPath: string): Promise<ChatHistoryData | null> {
  try {
    const res = await fetch(apiUrl(sessionPath, 'chat.json'));
    if (res.ok) {
      const data: ChatHistoryData = await res.json();
      if (data && data.version === 1) {
        return data;
      }
    }
  } catch {
    // API not available
  }
  return null;
}

/** @deprecated kept for backward compat, always returns null now */
export function loadChatHistorySync(_sessionPath: string): ChatHistoryData | null {
  return null;
}

export async function saveChatHistory(
  sessionPath: string,
  messages: DisplayMessage[],
  chatHistory: ChatMessage[],
  suggestedReplies?: string[],
): Promise<void> {
  const data: ChatHistoryData = {
    version: 1,
    savedAt: Date.now(),
    messages,
    chatHistory,
    suggestedReplies,
  };

  try {
    await fetch(apiUrl(sessionPath, 'chat.json'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
  } catch {
    // Silently ignore
  }
}

export async function clearChatHistory(sessionPath: string): Promise<void> {
  try {
    await fetch(apiUrl(sessionPath, 'chat.json'), { method: 'DELETE' });
  } catch {
    // Silently ignore
  }
}
