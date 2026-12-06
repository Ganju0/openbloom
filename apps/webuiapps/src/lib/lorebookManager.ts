/**
 * Lorebooks / World Info Manager (SillyTavern-compatible)
 *
 * Persisted to <userDataDir>/lorebooks.json via /api/lorebooks.
 * Supports primary & secondary keys (selective logic), regex matching,
 * constant entries, insertion position/depth, scan depth, token budget,
 * character-linked + global books, and SillyTavern JSON import/export.
 */

export type LorePosition = 'before_char' | 'after_char' | 'at_depth';

export interface LorebookEntry {
  id: string;
  comment: string;
  keys: string[];
  secondaryKeys: string[];
  selective: boolean;
  regex: boolean;
  constant: boolean;
  enabled: boolean;
  position: LorePosition;
  depth: number;
  order: number;
  content: string;
}

export interface Lorebook {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  /** Empty array = global across all characters; non-empty = linked to specific character IDs. */
  characterIds: string[];
  scanDepth: number;
  tokenBudget: number;
  entries: LorebookEntry[];
  createdAt: number;
  updatedAt: number;
}

export interface LorebookCollection {
  books: Lorebook[];
}

export const LOREBOOKS_CHANGED_EVENT = 'openroom-lorebooks-changed';
const STORAGE_KEY = 'openroom-lorebooks-cache';
const API_URL = '/api/lorebooks';

function sanitizeEntry(raw: Partial<LorebookEntry>, idx: number): LorebookEntry {
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `entry-${Date.now()}-${idx}`,
    comment: typeof raw.comment === 'string' ? raw.comment : '',
    keys: Array.isArray(raw.keys) ? raw.keys.map(String).filter(Boolean) : [],
    secondaryKeys: Array.isArray(raw.secondaryKeys)
      ? raw.secondaryKeys.map(String).filter(Boolean)
      : [],
    selective: !!raw.selective,
    regex: !!raw.regex,
    constant: !!raw.constant,
    enabled: raw.enabled !== false,
    position:
      raw.position === 'before_char' || raw.position === 'at_depth' ? raw.position : 'after_char',
    depth: typeof raw.depth === 'number' && Number.isFinite(raw.depth) ? raw.depth : 4,
    order: typeof raw.order === 'number' && Number.isFinite(raw.order) ? raw.order : 100,
    content: typeof raw.content === 'string' ? raw.content : '',
  };
}

function sanitizeCollection(raw: unknown): LorebookCollection {
  if (!raw || typeof raw !== 'object') return { books: [] };
  const obj = raw as { books?: unknown[] };
  if (!Array.isArray(obj.books)) return { books: [] };
  const books: Lorebook[] = obj.books
    .filter((b): b is Partial<Lorebook> => !!b && typeof b === 'object')
    .map((b, i) => ({
      id: typeof b.id === 'string' && b.id ? b.id : `book-${Date.now()}-${i}`,
      name: typeof b.name === 'string' && b.name.trim() ? b.name.trim() : `Lorebook ${i + 1}`,
      description: typeof b.description === 'string' ? b.description : '',
      enabled: b.enabled !== false,
      characterIds: Array.isArray(b.characterIds) ? b.characterIds.map(String) : [],
      scanDepth: typeof b.scanDepth === 'number' && b.scanDepth > 0 ? b.scanDepth : 6,
      tokenBudget: typeof b.tokenBudget === 'number' && b.tokenBudget > 0 ? b.tokenBudget : 1024,
      entries: Array.isArray(b.entries)
        ? b.entries.map((e, idx) => sanitizeEntry(e as Partial<LorebookEntry>, idx))
        : [],
      createdAt: typeof b.createdAt === 'number' ? b.createdAt : Date.now(),
      updatedAt: typeof b.updatedAt === 'number' ? b.updatedAt : Date.now(),
    }));
  return { books };
}

export function loadLorebooksSync(): LorebookCollection {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return sanitizeCollection(JSON.parse(raw));
  } catch {
    // ignore
  }
  return { books: [] };
}

export async function loadLorebooks(): Promise<LorebookCollection> {
  try {
    const res = await fetch(API_URL, { cache: 'no-store' });
    if (res.ok) {
      const clean = sanitizeCollection(await res.json());
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
      } catch {
        // ignore
      }
      return clean;
    }
  } catch {
    // fallback
  }
  return loadLorebooksSync();
}

export async function saveLorebooks(collection: LorebookCollection): Promise<void> {
  const clean = sanitizeCollection(collection);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent(LOREBOOKS_CHANGED_EVENT, { detail: clean }));
  try {
    await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(clean),
    });
  } catch {
    // ignore
  }
}

function keyMatches(haystack: string, key: string, useRegex: boolean): boolean {
  const k = key.trim();
  if (!k) return false;
  if (useRegex) {
    try {
      const match = k.match(/^\/(.+)\/([gimsuy]*)$/);
      const rx = match ? new RegExp(match[1], match[2] || 'i') : new RegExp(k, 'i');
      return rx.test(haystack);
    } catch {
      return false;
    }
  }
  return haystack.toLowerCase().includes(k.toLowerCase());
}

export interface LoreScanResult {
  beforeChar: string[];
  afterChar: string[];
  atDepth: Array<{ depth: number; content: string }>;
  matchedEntryIds: string[];
}

export function scanLorebooks(
  collection: LorebookCollection,
  characterId: string,
  recentTexts: string[],
): LoreScanResult {
  const beforeChar: string[] = [];
  const afterChar: string[] = [];
  const atDepth: Array<{ depth: number; content: string }> = [];
  const matchedEntryIds: string[] = [];

  const activeBooks = collection.books.filter(
    (b) => b.enabled && (b.characterIds.length === 0 || b.characterIds.includes(characterId)),
  );

  for (const book of activeBooks) {
    const windowText = recentTexts.slice(-Math.max(1, book.scanDepth)).join('\n');
    let usedTokens = 0;
    const budget = Math.max(64, book.tokenBudget || 1024);

    const sortedEntries = [...book.entries]
      .filter((e) => e.enabled && e.content.trim())
      .sort((a, b) => a.order - b.order);

    for (const entry of sortedEntries) {
      let triggered = entry.constant;
      if (!triggered) {
        const primaryHit = entry.keys.some((k) => keyMatches(windowText, k, entry.regex));
        if (primaryHit) {
          if (entry.selective && entry.secondaryKeys.length > 0) {
            triggered = entry.secondaryKeys.some((k) => keyMatches(windowText, k, entry.regex));
          } else {
            triggered = true;
          }
        }
      }
      if (!triggered) continue;

      const approxTok = Math.ceil(entry.content.length / 4);
      if (usedTokens + approxTok > budget && matchedEntryIds.length > 0) continue;
      usedTokens += approxTok;
      matchedEntryIds.push(entry.id);

      const text = entry.content.trim();
      if (entry.position === 'before_char') {
        beforeChar.push(text);
      } else if (entry.position === 'at_depth') {
        atDepth.push({ depth: entry.depth, content: text });
      } else {
        afterChar.push(text);
      }
    }
  }

  return { beforeChar, afterChar, atDepth, matchedEntryIds };
}

/** Import SillyTavern World Info JSON (supports both { entries: { "0": {...} } } and array formats). */
export function importSillyTavernLorebook(
  raw: unknown,
  fallbackName = 'Imported Lorebook',
): Lorebook {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : fallbackName;
  const rawEntries = Array.isArray(obj.entries)
    ? obj.entries
    : obj.entries && typeof obj.entries === 'object'
      ? Object.values(obj.entries as Record<string, unknown>)
      : [];

  const entries: LorebookEntry[] = rawEntries
    .filter((e): e is Record<string, unknown> => !!e && typeof e === 'object')
    .map((e, idx) => {
      const stPos = Number(e.position ?? 1);
      const position: LorePosition =
        stPos === 0 ? 'before_char' : stPos === 4 ? 'at_depth' : 'after_char';
      return {
        id: `entry-${Date.now()}-${idx}`,
        comment: String(e.comment || e.name || `Entry ${idx + 1}`),
        keys: Array.isArray(e.key)
          ? e.key.map(String)
          : Array.isArray(e.keys)
            ? e.keys.map(String)
            : [],
        secondaryKeys: Array.isArray(e.keysecondary)
          ? e.keysecondary.map(String)
          : Array.isArray(e.secondaryKeys)
            ? e.secondaryKeys.map(String)
            : [],
        selective: !!e.selective,
        regex: !!e.regex,
        constant: !!e.constant,
        enabled: e.disable === true ? false : e.enabled !== false,
        position,
        depth: Number.isFinite(Number(e.depth)) ? Number(e.depth) : 4,
        order: Number.isFinite(Number(e.order)) ? Number(e.order) : 100,
        content: String(e.content || ''),
      };
    });

  return {
    id: `book-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    description: typeof obj.description === 'string' ? obj.description : '',
    enabled: true,
    characterIds: [],
    scanDepth: Number(obj.scan_depth) || 6,
    tokenBudget: Number(obj.token_budget) || 1024,
    entries,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

export function exportSillyTavernLorebook(book: Lorebook): Record<string, unknown> {
  const entriesObj: Record<string, unknown> = {};
  book.entries.forEach((e, idx) => {
    entriesObj[String(idx)] = {
      uid: idx,
      key: e.keys,
      keysecondary: e.secondaryKeys,
      comment: e.comment,
      content: e.content,
      constant: e.constant,
      selective: e.selective,
      order: e.order,
      position: e.position === 'before_char' ? 0 : e.position === 'at_depth' ? 4 : 1,
      disable: !e.enabled,
      depth: e.depth,
      regex: e.regex,
    };
  });
  return {
    name: book.name,
    description: book.description || '',
    scan_depth: book.scanDepth,
    token_budget: book.tokenBudget,
    entries: entriesObj,
  };
}
