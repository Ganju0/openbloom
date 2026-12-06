/**
 * Multiple chats and branches per session (character × mod).
 * Stored alongside the legacy single chat:
 *   {session}/chat/chats.json      index (chats + branches)
 *   {session}/chat/{chatId}.json   snapshot
 *   {session}/chat/chat.json       legacy (migrated on first use)
 */

import { loadChatHistory, type ChatHistoryData } from './chatHistoryStorage';

const API_PATH = '/api/session-data';

export interface ChatEntry {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** Parent chat ID if this chat was branched from another chat. */
  parentChatId?: string;
  /** Message ID where the branch occurred. */
  branchPointMessageId?: string;
}

function apiUrl(sessionPath: string, file: string): string {
  return `${API_PATH}?path=${encodeURIComponent(`${sessionPath}/chat/${file}`)}`;
}

export function newChatId(): string {
  return `chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

export function activeChatKey(sessionPath: string): string {
  return `openroom_active_chat_${sessionPath}`;
}

function titleFrom(data: ChatHistoryData): string {
  const first =
    data.chatHistory.find((m) => m.role === 'user')?.content ||
    data.messages.find((m) => m.role === 'user')?.content ||
    '';
  const clean = first
    .replace(/[*_#>`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return 'New Chat';
  return clean.length > 48 ? `${clean.slice(0, 48)}…` : clean;
}

function isValidEntry(value: unknown): value is ChatEntry {
  const v = value as ChatEntry;
  return (
    !!v &&
    typeof v.id === 'string' &&
    typeof v.title === 'string' &&
    typeof v.createdAt === 'number' &&
    typeof v.updatedAt === 'number'
  );
}

export async function loadChatIndex(sessionPath: string): Promise<ChatEntry[]> {
  try {
    const res = await fetch(apiUrl(sessionPath, 'chats.json'));
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data)) return [];
    return data.filter(isValidEntry).sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

async function writeChatIndex(sessionPath: string, entries: ChatEntry[]): Promise<void> {
  await fetch(apiUrl(sessionPath, 'chats.json'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entries),
  });
}

export async function loadChatSnapshot(
  sessionPath: string,
  chatId: string,
): Promise<ChatHistoryData | null> {
  try {
    const res = await fetch(apiUrl(sessionPath, `${chatId}.json`));
    if (!res.ok) return null;
    const data = (await res.json()) as ChatHistoryData;
    if (!data || data.version !== 1) return null;
    return data;
  } catch {
    return null;
  }
}

export async function saveChatSnapshot(
  sessionPath: string,
  chatId: string,
  data: ChatHistoryData,
  title?: string,
  branchMeta?: { parentChatId?: string; branchPointMessageId?: string },
): Promise<ChatEntry | null> {
  try {
    await fetch(apiUrl(sessionPath, `${chatId}.json`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    const index = await loadChatIndex(sessionPath);
    const existing = index.find((e) => e.id === chatId);
    const now = Date.now();
    const derived = titleFrom(data);
    const parentChatId = branchMeta?.parentChatId ?? data.parentChatId ?? existing?.parentChatId;
    const branchPointMessageId =
      branchMeta?.branchPointMessageId ??
      data.branchPointMessageId ??
      existing?.branchPointMessageId;
    const entry: ChatEntry = {
      id: chatId,
      title:
        title ??
        (existing && existing.title !== 'New Chat' && existing.title !== 'Untitled'
          ? existing.title
          : derived),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      ...(parentChatId ? { parentChatId } : {}),
      ...(branchPointMessageId ? { branchPointMessageId } : {}),
    };
    const next = [entry, ...index.filter((e) => e.id !== chatId)].sort(
      (a, b) => b.updatedAt - a.updatedAt,
    );
    await writeChatIndex(sessionPath, next);
    return entry;
  } catch {
    return null;
  }
}

export async function renameChat(
  sessionPath: string,
  chatId: string,
  title: string,
): Promise<void> {
  const index = await loadChatIndex(sessionPath);
  const next = index.map((e) =>
    e.id === chatId ? { ...e, title: title.trim() || e.title, updatedAt: Date.now() } : e,
  );
  await writeChatIndex(sessionPath, next);
}

export async function deleteChatSnapshot(sessionPath: string, chatId: string): Promise<void> {
  try {
    await fetch(apiUrl(sessionPath, `${chatId}.json`), { method: 'DELETE' });
  } catch {
    // already gone
  }
  const index = await loadChatIndex(sessionPath);
  await writeChatIndex(
    sessionPath,
    index.filter((e) => e.id !== chatId),
  );
}

/**
 * Ensure an index exists. Migrates legacy chat.json into a chat snapshot on
 * first use, otherwise creates one empty chat.
 */
export async function ensureChatIndex(sessionPath: string): Promise<ChatEntry[]> {
  const existing = await loadChatIndex(sessionPath);
  if (existing.length > 0) return existing;

  const legacy = await loadChatHistory(sessionPath);
  const id = newChatId();
  if (legacy) {
    const entry = await saveChatSnapshot(sessionPath, id, legacy, titleFrom(legacy));
    return entry ? [entry] : [];
  }
  const empty: ChatHistoryData = {
    version: 1,
    savedAt: Date.now(),
    messages: [],
    chatHistory: [],
    suggestedReplies: [],
  };
  const entry = await saveChatSnapshot(sessionPath, id, empty, 'New Chat');
  return entry ? [entry] : [];
}
