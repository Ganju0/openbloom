export interface CanvasEntry {
  id: string;
  title: string;
  html: string;
  createdAt: number;
  updatedAt: number;
}

const keyFor = (characterId: string) => `openroom_canvases_${characterId}`;

function read(characterId: string): CanvasEntry[] {
  try {
    const raw = localStorage.getItem(keyFor(characterId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is CanvasEntry =>
        !!entry &&
        typeof entry.id === 'string' &&
        typeof entry.title === 'string' &&
        typeof entry.html === 'string',
    );
  } catch {
    return [];
  }
}

function write(characterId: string, entries: CanvasEntry[]): void {
  try {
    localStorage.setItem(keyFor(characterId), JSON.stringify(entries));
  } catch {
    // storage unavailable
  }
}

export function getCanvasEntries(characterId: string): CanvasEntry[] {
  return read(characterId).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function createCanvasEntry(characterId: string, title: string, html: string): CanvasEntry {
  const now = Date.now();
  const entry: CanvasEntry = {
    id: `canvas_${now}_${Math.random().toString(36).slice(2, 8)}`,
    title: title.trim() || 'Canvas',
    html,
    createdAt: now,
    updatedAt: now,
  };
  const entries = read(characterId);
  write(characterId, [...entries, entry]);
  return entry;
}

export function deleteCanvasEntry(characterId: string, id: string): CanvasEntry[] {
  const entries = read(characterId).filter((entry) => entry.id !== id);
  write(characterId, entries);
  return entries.sort((a, b) => b.updatedAt - a.updatedAt);
}
