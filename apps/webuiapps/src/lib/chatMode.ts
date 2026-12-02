/**
 * Chat reactivity modes.
 *
 * Low    - only replies to typed messages; no app-event turns.
 * Medium - reacts to explicit actions inside apps; ignores ambient OS events.
 * High   - reacts to everything, including app open/close.
 *
 * Every mode still ends the turn after one reply (no self-prompting).
 */

export type ChatMode = 'low' | 'medium' | 'high';

const STORAGE_KEY = 'openroom-chat-mode';
const EVENT = 'openroom-chat-mode';

export const CHAT_MODE_ORDER: ChatMode[] = ['low', 'medium', 'high'];

export function loadChatMode(): ChatMode {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === 'low' || v === 'medium' || v === 'high') return v;
  } catch {
    // ignore
  }
  return 'high';
}

export function saveChatMode(mode: ChatMode): void {
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: mode }));
}

export function onChatModeChange(cb: (mode: ChatMode) => void): () => void {
  const handler = (e: Event) => cb((e as CustomEvent<ChatMode>).detail);
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}

export function nextChatMode(mode: ChatMode): ChatMode {
  const i = CHAT_MODE_ORDER.indexOf(mode);
  return CHAT_MODE_ORDER[(i + 1) % CHAT_MODE_ORDER.length];
}

export function chatModeLabel(mode: ChatMode): string {
  return mode === 'low' ? 'Quiet' : mode === 'high' ? 'Reactive' : 'Balanced';
}

export function chatModeShortLabel(mode: ChatMode): string {
  return mode === 'low' ? 'LOW' : mode === 'high' ? 'HI' : 'MED';
}

export function chatModeMaxIterations(mode: ChatMode): number {
  return mode === 'low' ? 3 : mode === 'high' ? 10 : 4;
}

/** Whether a reported user action should start a model turn in this mode. */
export function chatModeAllowsUserAction(mode: ChatMode, appId: number): boolean {
  if (mode === 'low') return false;
  if (mode === 'medium') return appId !== 1; // OS open/close is ambient
  return true;
}
