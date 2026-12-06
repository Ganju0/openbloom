/**
 * User Personas Manager (SillyTavern-aligned)
 *
 * Persisted to <userDataDir>/personas.json via /api/personas.
 * Supports default persona, per-character persona lock, avatar upload/URL,
 * and prompt injection ({{user}} + description).
 */

export interface PersonaConfig {
  id: string;
  name: string;
  avatarUrl?: string;
  description: string;
  /** Optional insertion depth/position in prompt assembly. */
  position?: 'system' | 'after_char';
  createdAt: number;
  updatedAt: number;
}

export interface PersonaCollection {
  defaultPersonaId: string | null;
  /** characterId -> personaId lock */
  characterBindings: Record<string, string>;
  items: PersonaConfig[];
}

export const PERSONAS_CHANGED_EVENT = 'openroom-personas-changed';
const STORAGE_KEY = 'openroom-personas-cache';
const API_URL = '/api/personas';

const EMPTY_COLLECTION: PersonaCollection = {
  defaultPersonaId: null,
  characterBindings: {},
  items: [],
};

function sanitizeCollection(raw: unknown): PersonaCollection {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_COLLECTION };
  const obj = raw as Partial<PersonaCollection>;
  const items = Array.isArray(obj.items)
    ? obj.items.filter(
        (p): p is PersonaConfig => !!p && typeof p.id === 'string' && typeof p.name === 'string',
      )
    : [];
  const characterBindings: Record<string, string> = {};
  if (obj.characterBindings && typeof obj.characterBindings === 'object') {
    for (const [k, v] of Object.entries(obj.characterBindings)) {
      if (typeof v === 'string' && items.some((p) => p.id === v)) {
        characterBindings[k] = v;
      }
    }
  }
  const defaultPersonaId =
    typeof obj.defaultPersonaId === 'string' && items.some((p) => p.id === obj.defaultPersonaId)
      ? obj.defaultPersonaId
      : null;
  return { defaultPersonaId, characterBindings, items };
}

export function loadPersonasSync(): PersonaCollection {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return sanitizeCollection(JSON.parse(raw));
  } catch {
    // ignore
  }
  return { ...EMPTY_COLLECTION };
}

export async function loadPersonas(): Promise<PersonaCollection> {
  try {
    const res = await fetch(API_URL, { cache: 'no-store' });
    if (res.ok) {
      const parsed = sanitizeCollection(await res.json());
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
      } catch {
        // ignore
      }
      return parsed;
    }
  } catch {
    // fallback to cache
  }
  return loadPersonasSync();
}

export async function savePersonas(collection: PersonaCollection): Promise<void> {
  const clean = sanitizeCollection(collection);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent(PERSONAS_CHANGED_EVENT, { detail: clean }));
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

export function getActivePersona(
  collection: PersonaCollection,
  characterId?: string,
): PersonaConfig | null {
  if (characterId) {
    const boundId = collection.characterBindings[characterId];
    if (boundId) {
      const bound = collection.items.find((p) => p.id === boundId);
      if (bound) return bound;
    }
  }
  if (collection.defaultPersonaId) {
    const def = collection.items.find((p) => p.id === collection.defaultPersonaId);
    if (def) return def;
  }
  return null;
}

export function formatPersonaPromptBlock(persona: PersonaConfig | null): string {
  if (!persona) return '';
  const desc = persona.description.trim();
  if (!desc && !persona.name.trim()) return '';
  const lines = [`[User Persona: ${persona.name.trim() || 'User'}]`];
  if (desc) lines.push(desc);
  return lines.join('\n');
}
