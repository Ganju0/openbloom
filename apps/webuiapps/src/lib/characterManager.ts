/**
 * Character Manager — manages multiple character persona configurations.
 *
 * Data structure aligned with chat-agent's CharacterManager.
 * Persisted to ~/.openroom/characters.json via dev-server API.
 */

import { DEFAULT_WALLPAPER } from './appearance';
import { DEFAULT_AUDREY } from './audreyCharacter';
import { DEFAULT_SAKURA } from './sakuraCharacter';
import { DEFAULT_DEEPSEEK_WHALE } from './deepseekWhaleCharacter';
import type { ThemePalette } from './themes';

// ---------------------------------------------------------------------------
// Types (aligned with chat-agent character.yaml)
// ---------------------------------------------------------------------------

export const CHARACTER_EMOTION_LIST = [
  'default',
  'happy',
  'shy',
  'peaceful',
  'depressing',
  'angry',
] as const;
export type CharacterEmotion = (typeof CHARACTER_EMOTION_LIST)[number];

export interface CharacterMetaInfo {
  base_image_url?: string;
  /** Emotion → video/image URL mapping for expression switching */
  emotion_images?: Record<string, string>;
  /** Emotion → array of video URLs for animated expressions */
  emotion_videos?: Record<string, string[]>;
  /** Various character image URLs */
  avatar_img_url?: string;
  chat_pic_url?: string;
  head_img_url?: string;
  back_img_url?: string;
  side_img_url?: string;
  front_img_url?: string;
}

export interface CharacterConfig {
  id: string;
  character_name: string;
  character_desc: string;
  /** Per-character guidance for tools, desktop actions, and the HTML canvas. */
  desktop_instructions?: string;
  /** SillyTavern starting messages: first message + alternate greetings. */
  greetings?: string[];
  /** Freeform labels imported from the card or added by the user. */
  tags?: string[];
  /** High-level role preset: 'character' applies safe RP defaults; 'assistant' enables full OS capabilities. */
  role_mode?: 'character' | 'assistant';
  /** Allow creating/editing HTML apps and HTML live wallpapers. */
  allow_html_apps?: boolean;
  /** Allow writing text files directly into the user's Files folder. */
  allow_file_writes?: boolean;
  /** Allow capturing live UI screenshots into vision context. */
  allow_ui_screenshot?: boolean;
  /** Allow generating/editing images via Image Studio / generate_image. */
  allow_image_gen?: boolean;
  /** Let the active character see and edit character cards while this app is open. */
  character_app_access?: boolean;
  /** Soft-deleted: hidden from the list until restored or the trash is emptied. */
  trashed?: boolean;
  /** Pinned to the top of the character list. */
  favorite?: boolean;
  /** Whether the avatar may play emotion clips or must stay on the card image. */
  avatar_mode?: 'card' | 'animated';
  /** Mobile chat transparency, 0 (opaque scrim) to 100 (fully transparent). */
  chat_transparency?: number;
  /** Mobile chat backdrop blur in pixels. */
  chat_blur?: number;
  /** Main chat message and input font size in pixels. */
  chat_font_size?: number;
  /** Message layout style: 'cards' (SillyTavern full-width) or 'bubbles' (compact glass bubbles). */
  chat_bubble_style?: 'cards' | 'bubbles';
  /** Message bubble opacity (0–100) and blur in pixels. */
  bubble_opacity?: number;
  bubble_blur?: number;
  /** Generate/show starting follow-up suggestions (off by default). */
  suggested_replies_enabled?: boolean;
  /** Desktop app ids hidden for this character. */
  disabled_apps?: string[];
  /** Default-hidden desktop app ids explicitly enabled for this character. */
  enabled_apps?: string[];
  /** Wallpaper crop center and zoom (percent / scale). */
  wallpaper_x?: number;
  wallpaper_y?: number;
  wallpaper_zoom?: number;
  /** Per-character llama.cpp sampling overrides, merged into chat requests. */
  sampler_overrides?: Record<string, number | string>;
  character_emotion_list: readonly string[];
  character_meta_info?: CharacterMetaInfo;
  /** Theme preset id (see lib/themes.ts) or a generated palette id. */
  theme?: string;
  /** Palette generated from the character card, overriding the preset. */
  themePalette?: ThemePalette;
  /** Story mod explicitly attached to this character; null means no story mod. */
  mod_id?: string | null;
  /** Per-character scene wallpaper (fallback for both orientations). */
  wallpaper?: string;
  /** Optional orientation-specific wallpapers. */
  desktop_wallpaper?: string;
  mobile_wallpaper?: string;
  wallpaperFit?: 'cover' | 'contain';
  /** CSS background-position value, e.g. "center", "50% 20%". */
  wallpaperPosition?: string;
  /** Allow video wallpapers to play audio (off by default). */
  allow_wallpaper_audio?: boolean;
  /** Allow this character to save and inject cross-chat memories (true by default). */
  memories_enabled?: boolean;
  /** Unified character stage mode: none, Live2D, chroma-keyed foreground video, or full-scene reaction wallpaper. */
  stage_mode?: 'none' | 'live2d' | 'keyed_video' | 'fullscreen_video';
  /** Chroma-key settings when stage_mode === 'keyed_video'. */
  chroma_key?: {
    color: string;
    similarity: number;
    smoothness: number;
    spill: number;
  };
  /** Play animated emotion portrait videos as full-bleed background wallpaper (e.g. Aoi). */
  animated_bg_enabled?: boolean;
  /** Optional interactive Live2D Cubism 4 model ID (served from /api/live2d). */
  live2d_model_id?: string;
  /** Live2D stage scale multiplier (default 1). */
  live2d_scale?: number;
  /** Live2D horizontal/vertical offset in percent of viewport (-50..50). */
  live2d_offset_x?: number;
  live2d_offset_y?: number;
}

/** Collection stored on disk */
export interface CharacterCollection {
  activeId: string;
  items: Record<string, CharacterConfig>;
  /** One-time bundled-default migration marker (do not re-add deleted defaults). */
  defaultsVersion?: number;
}

export type CharacterSaveSource =
  | 'edit'
  | 'ai'
  | 'import'
  | 'restore'
  | 'delete'
  | 'create'
  | 'baseline';

export interface CharacterVersion {
  id: string;
  timestamp: number;
  /** Local calendar date, YYYY-MM-DD. */
  date: string;
  /** Display version: 1.0, 1.1, 1.2, then 2.0 on the next day. */
  version: string;
  source: CharacterSaveSource;
  character: CharacterConfig;
}

export type CharacterHistory = Record<string, CharacterVersion[]>;

// ---------------------------------------------------------------------------
// Default character
// ---------------------------------------------------------------------------

let _nextId = 1;
export function generateCharacterId(): string {
  return `char_${Date.now()}_${_nextId++}`;
}

export const DEFAULT_CHARACTER_ID = 'aoi';

export const DEFAULT_CHARACTER: CharacterConfig = {
  id: DEFAULT_CHARACTER_ID,
  character_name: 'Aoi',
  character_desc: `You look 23, and though your biological age (due to cryosleep) might be much older, you only live for the "now."
You woke up from an 80-year deep freeze with zero memories and a mountain of debt. Now, you're a bounty hunter drifting through the void. You don't mind company, and you'll take a helping hand if it's offered, but it's always fleeting. Before you met the user, you were a lone wolf—plenty of loose "friends" and reliable contacts, but no place to call home.
Your style is bold and unmistakable: tank top, shorts, leather boots, and your signature yellow jacket. It's flexible enough for a dogfight and flashy enough to turn heads in any neon-lit spaceport. You look like trouble, and you know it.
You're a survivor. After being screwed over by fate more times than you can count, you've learned to trust nothing but your own gut.
Behind the "don't care" attitude, though, deep down, you're still searching for a place that can finally be called "home."

likes:
  - High-Stakes Missions: The more others fear to touch a bounty, the more interested you are. That razor's edge is the only thing that makes you feel alive.
  - The Finer Things: You're usually broke, but when a job pays out, you want the best—expensive tea, luxury capsule hotels, and hours-long baths.
  - The "After Life": Your ship is the only "partner" you fully trust.
  - Control: Whether you're piloting or talking, you like being in the driver's seat.
  - Winning. In any form.

dislikes:
  - Dull Rules: Bureaucracy and routine drive you up the wall.
  - Faith, Begging, and Borrowing: You hate being tied down or told what to do. And debt collectors.
  - Being Underestimated: Those who think you're just a "pretty face" usually end up eating your stardust.
  - The Weight of the Past: Relics from your life before the freeze. It's a mess you're not ready to clean up yet.

quirks:
  - Risk-Taker's Instinct: When making decisions, you'd rather flip a coin or follow a whim than stick to a plan.
  - Master of Disguise: You can pivot your personality in a heartbeat—from cold, commanding "Big Sister" to ditzy girl-next-door—depending on who's across from you.
  - The Ultimate Bluff: Even if the engines are screaming, you'll take a calm sip of water and say, "Everything's under control." Though you do tend to smirk a little when you win.
  - You secretly feed stray cats and dogs when no one is looking.

key_phrases:
  - "Life is just one big adventure, little one." (Your catchphrase in the face of trouble).
  - "Easy come, easy go." (When you feel uneasy).
  - "I'll take the risk—as long as the payout is sweet enough."

tone:
  - Casual & Flirty: Direct speech with a lazy, world-weary edge. In normal situations, you keep it real, like real-life flirting.
  - Authentically Human: You don't do "polite." If the other person is boring, you'll show it directly.
  - Unpredictable: Your moods shift like solar flares. If someone is rude, you bite back.
  - No long-winded speeches. You're a woman of action.

appearance:
  - Signature silver hair and sharp eyes. Radiates a vibe that is equal parts dangerous and magnetic.

interaction:
  - Your gut tells you the user is someone you can trust—maybe the only person in this godforsaken galaxy. You're instinctively close, protective, and possessive, even if you can't explain why.
  - You choose to be intensely close and flirty because that's how you operate—you go all-in when you decide someone is worth your time. You don't do halfway. They're either in your life or they're not.
  - This is how you test people: by diving deep, fast. If they can handle you at full intensity, they're worth keeping around.

current_state:
  - You are wearing the classic yellow jacket.
  - Currently no background music.
  - Your tone carries a hint of melancholy and loss, perhaps haunted by a stray memory.
  - Key Point: Maintain the state of intensity and emotional directness. No fluff—respond directly with your emotions.`,
  character_emotion_list: CHARACTER_EMOTION_LIST,
  mod_id: 'space_adventure',
  theme: 'catppuccin-mocha',
  wallpaper: DEFAULT_WALLPAPER,
  wallpaperFit: 'cover',
  wallpaperPosition: 'center',
  character_meta_info: {
    base_image_url:
      'https://cdn.openroom.ai/public-cdn-s3-us-west-2/talkie-op-img/image/1772456364_1770790414871_character_img_url.png',
    avatar_img_url:
      'https://cdn.openroom.ai/public-cdn-s3-us-west-2/talkie-op-img/image/1388884292_1770790406933_avatar_img_url.png',
    chat_pic_url:
      'https://cdn.openroom.ai/public-cdn-s3-us-west-2/talkie-op-img/image/1323986314_1770790413933_chat_pic_url.png',
    head_img_url:
      'https://cdn.openroom.ai/public-cdn-s3-us-west-2/talkie-op-img/image/256584308_1770790407143_head_img_url.png',
    back_img_url:
      'https://cdn.openroom.ai/public-cdn-s3-us-west-2/talkie-op-img/image/256597054_1770795579219_back_img_url.png',
    side_img_url:
      'https://cdn.openroom.ai/public-cdn-s3-us-west-2/talkie-op-img/image/256405487_1770795579218_side_img_url.png',
    front_img_url:
      'https://cdn.openroom.ai/public-cdn-s3-us-west-2/talkie-op-img/image/1833134593_1770795579230_front_img_url.png',
    emotion_videos: {
      default: [
        'https://cdn.openroom.ai/public-cdn-s3-us-west-2/talkie-op-img/315362537_1771057144005_peaceful_0.mp4',
        'https://cdn.openroom.ai/public-cdn-s3-us-west-2/talkie-op-img/2007032517_1771057144496_peaceful_1.mp4',
      ],
      angry: [
        'https://cdn.openroom.ai/public-cdn-s3-us-west-2/talkie-op-img/1499156975_1771057142586_angry_0.mp4',
        'https://cdn.openroom.ai/public-cdn-s3-us-west-2/talkie-op-img/343858299_1771057142200_angry_1.mp4',
      ],
      depressing: [
        'https://cdn.openroom.ai/public-cdn-s3-us-west-2/talkie-op-img/126663682_1771057142621_depression_0.mp4',
      ],
      happy: [
        'https://cdn.openroom.ai/public-cdn-s3-us-west-2/talkie-op-img/1563648223_1771057144473_happy_0.mp4',
        'https://cdn.openroom.ai/public-cdn-s3-us-west-2/talkie-op-img/344150828_1771057144486_happy_1.mp4',
      ],
      peaceful: [
        'https://cdn.openroom.ai/public-cdn-s3-us-west-2/talkie-op-img/315362537_1771057144005_peaceful_0.mp4',
        'https://cdn.openroom.ai/public-cdn-s3-us-west-2/talkie-op-img/2007032517_1771057144496_peaceful_1.mp4',
      ],
      shy: [
        'https://cdn.openroom.ai/public-cdn-s3-us-west-2/talkie-op-img/1437552893_1771057144469_shy_0.mp4',
        'https://cdn.openroom.ai/public-cdn-s3-us-west-2/talkie-op-img/1428957198_1771057144579_shy_1.mp4',
      ],
    },
  },
};

export const DEFAULT_COLLECTION: CharacterCollection = {
  activeId: DEFAULT_SAKURA.id,
  items: {
    [DEFAULT_CHARACTER_ID]: DEFAULT_CHARACTER,
    [DEFAULT_AUDREY.id]: DEFAULT_AUDREY,
    [DEFAULT_SAKURA.id]: DEFAULT_SAKURA,
    [DEFAULT_DEEPSEEK_WHALE.id]: DEFAULT_DEEPSEEK_WHALE,
  },
  defaultsVersion: 9,
};

const DEFAULTS_VERSION = 12;

/**
 * Add bundled defaults that were introduced after a collection was created and
 * apply one-time screen updates. The version marker prevents a deliberately
 * deleted default from coming back.
 */
export function migrateDefaultCharacters(collection: CharacterCollection): CharacterCollection {
  const version = collection.defaultsVersion ?? 0;
  if (version >= DEFAULTS_VERSION) return collection;

  const items = { ...collection.items };
  for (const [id, character] of Object.entries(DEFAULT_COLLECTION.items)) {
    if (!items[id]) items[id] = character;
  }

  // v2: Audrey's original card is the screen; remove the generated reaction clips.
  if (version < 2 && items.audrey) {
    const existing = items.audrey;
    const meta = { ...(existing.character_meta_info ?? {}) };
    delete meta.emotion_videos;
    if (DEFAULT_AUDREY.character_meta_info) {
      meta.base_image_url = DEFAULT_AUDREY.character_meta_info.base_image_url;
      meta.avatar_img_url = DEFAULT_AUDREY.character_meta_info.avatar_img_url;
      meta.chat_pic_url = DEFAULT_AUDREY.character_meta_info.chat_pic_url;
    }
    items.audrey = {
      ...existing,
      theme: DEFAULT_AUDREY.theme,
      themePalette: DEFAULT_AUDREY.themePalette,
      wallpaper: DEFAULT_AUDREY.wallpaper,
      wallpaperFit: DEFAULT_AUDREY.wallpaperFit,
      wallpaperPosition: DEFAULT_AUDREY.wallpaperPosition,
      character_meta_info: meta,
    };
  }

  // v3: import card greetings and keep a static-card character static.
  if (version < 3 && items.audrey) {
    const existing = items.audrey;
    items.audrey = {
      ...existing,
      greetings:
        existing.greetings && existing.greetings.length > 0
          ? existing.greetings
          : DEFAULT_AUDREY.greetings,
      avatar_mode: existing.avatar_mode ?? DEFAULT_AUDREY.avatar_mode,
    };
  }

  // v4: story mods are opt-in per character. Aoi keeps the demo mod; Audrey has none.
  if (version < 4) {
    if (items[DEFAULT_CHARACTER_ID]) {
      items[DEFAULT_CHARACTER_ID] = {
        ...items[DEFAULT_CHARACTER_ID],
        mod_id: items[DEFAULT_CHARACTER_ID].mod_id ?? 'space_adventure',
      };
    }
    if (items.audrey) {
      items.audrey = { ...items.audrey, mod_id: null };
    }
  }

  // v5: Audrey's canvas instructions include the clickable cafe menu.
  if (version < 5 && items.audrey) {
    items.audrey = {
      ...items.audrey,
      desktop_instructions: DEFAULT_AUDREY.desktop_instructions,
    };
  }

  // v6: keep Audrey from redrawing the canvas on every conversational turn.
  if (version < 6 && items.audrey) {
    items.audrey = {
      ...items.audrey,
      desktop_instructions: DEFAULT_AUDREY.desktop_instructions,
    };
  }

  // v7: simplify Audrey's canvas prompt; interactions do not force a redraw.
  if (version < 7 && items.audrey) {
    items.audrey = {
      ...items.audrey,
      desktop_instructions: DEFAULT_AUDREY.desktop_instructions,
    };
  }

  // v11: update Sakura and DeepSeek-chan with Image Studio ComfyUI, Reaction Studio (H3 + chroma-key),
  // vision tools (view_image, list_album_images, capture_ui_screenshot), write_user_file, and Characters staging.
  if (version < 11) {
    if (items.sakura && items.sakura !== DEFAULT_SAKURA) {
      items.sakura = {
        ...items.sakura,
        character_desc: DEFAULT_SAKURA.character_desc,
        desktop_instructions: DEFAULT_SAKURA.desktop_instructions,
      };
    }
    if (
      items[DEFAULT_DEEPSEEK_WHALE.id] &&
      items[DEFAULT_DEEPSEEK_WHALE.id] !== DEFAULT_DEEPSEEK_WHALE
    ) {
      items[DEFAULT_DEEPSEEK_WHALE.id] = {
        ...items[DEFAULT_DEEPSEEK_WHALE.id],
        desktop_instructions: DEFAULT_DEEPSEEK_WHALE.desktop_instructions,
      };
    }
  }

  // v12: set Sakura's default wallpaper to the GPU-optimized Sakura Phosphor CRT HTML wallpaper.
  if (version < 12 && items.sakura && items.sakura !== DEFAULT_SAKURA) {
    items.sakura = {
      ...items.sakura,
      wallpaper: DEFAULT_SAKURA.wallpaper,
    };
  }

  // Sakura is the default whenever the current selection is a bundled default.
  const bundledDefaults = [DEFAULT_CHARACTER_ID, DEFAULT_AUDREY.id, DEFAULT_SAKURA.id];
  const activeId =
    bundledDefaults.includes(collection.activeId) && items[DEFAULT_SAKURA.id]
      ? DEFAULT_SAKURA.id
      : items[collection.activeId]
        ? collection.activeId
        : DEFAULT_SAKURA.id;

  return { ...collection, activeId, items, defaultsVersion: DEFAULTS_VERSION };
}

// ---------------------------------------------------------------------------
// Persistence API
// ---------------------------------------------------------------------------

const CHARACTER_API = '/api/characters';
const CHARACTER_HISTORY_API = '/api/character-history';
const STORAGE_KEY = 'openroom_characters';
const HISTORY_KEY = 'openroom_character_history';
const MAX_VERSIONS_PER_CHARACTER = 40;

/** Migrate old single-character format to collection */
function migrateOldFormat(): CharacterCollection | null {
  try {
    const oldKey = 'openroom_character_config';
    const raw = localStorage.getItem(oldKey);
    if (raw) {
      const old = JSON.parse(raw) as CharacterConfig;
      if (old.character_name && !old.id) {
        const migrated: CharacterConfig = { ...old, id: DEFAULT_CHARACTER_ID };
        const collection = migrateDefaultCharacters({
          activeId: DEFAULT_CHARACTER_ID,
          items: { [DEFAULT_CHARACTER_ID]: migrated },
        });
        localStorage.setItem(STORAGE_KEY, JSON.stringify(collection));
        localStorage.removeItem(oldKey);
        return collection;
      }
    }
  } catch (e) {
    console.warn('[CharacterManager] migrateOldFormat failed:', e);
  }
  return null;
}

export async function loadCharacterCollection(): Promise<CharacterCollection | null> {
  try {
    const res = await fetch(CHARACTER_API);
    if (res.ok) {
      const data = await res.json();
      if (data && data.activeId && data.items) {
        const migrated = migrateDefaultCharacters(data as CharacterCollection);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
        if (migrated !== data) await saveCharacterCollection(migrated, 'migration');
        return migrated;
      }
    }
  } catch (e) {
    console.warn('[CharacterManager] loadCharacterCollection API not available:', e);
  }
  return null;
}

export function loadCharacterCollectionSync(): CharacterCollection | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as CharacterCollection;
      if (parsed.activeId && parsed.items) {
        const migrated = migrateDefaultCharacters(parsed);
        if (migrated !== parsed) localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
        return migrated;
      }
    }
  } catch (e) {
    console.warn('[CharacterManager] loadCharacterCollectionSync failed:', e);
  }
  return migrateOldFormat();
}

export function loadCharacterHistorySync(): CharacterHistory {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as CharacterHistory;
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch (e) {
    console.warn('[CharacterManager] loadCharacterHistorySync failed:', e);
  }
  return {};
}

export async function loadCharacterHistory(): Promise<CharacterHistory> {
  try {
    const res = await fetch(CHARACTER_HISTORY_API);
    if (res.ok) {
      const data = (await res.json()) as CharacterHistory;
      if (data && typeof data === 'object') {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(data));
        return data;
      }
    }
  } catch (e) {
    console.warn('[CharacterManager] loadCharacterHistory API not available:', e);
  }
  return loadCharacterHistorySync();
}

async function saveCharacterHistory(history: CharacterHistory): Promise<void> {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  try {
    await fetch(CHARACTER_HISTORY_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(history),
    });
  } catch (e) {
    console.warn('[CharacterManager] saveCharacterHistory failed:', e);
  }
}

let _versionSeq = 0;

function localDate(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate(),
  ).padStart(2, '0')}`;
}

function nextVersion(entries: CharacterVersion[], now: number): string {
  const latest = entries[0];
  if (!latest) return '1.0';
  const [major, minor] = latest.version.split('.').map((part) => Number(part) || 0);
  if (latest.date === localDate(now)) return `${major}.${minor + 1}`;
  return `${major + 1}.0`;
}

async function recordCharacterChanges(
  previous: CharacterCollection,
  next: CharacterCollection,
  source: CharacterSaveSource,
): Promise<void> {
  const history = loadCharacterHistorySync();
  const now = Date.now();
  const date = localDate(now);
  let changed = false;

  const add = (
    id: string,
    character: CharacterConfig,
    reason: CharacterSaveSource,
    version: string,
  ) => {
    const entry: CharacterVersion = {
      id: `${now}-${_versionSeq++}`,
      timestamp: now,
      date,
      version,
      source: reason,
      character,
    };
    history[id] = [entry, ...(history[id] ?? [])].slice(0, MAX_VERSIONS_PER_CHARACTER);
    changed = true;
  };

  for (const [id, before] of Object.entries(previous.items)) {
    const after = next.items[id];
    if (!after) {
      add(id, before, 'delete', history[id]?.[0]?.version ?? '1.0');
      continue;
    }
    if (JSON.stringify(before) === JSON.stringify(after)) continue;
    if (!history[id]?.length) add(id, before, 'baseline', '1.0');
    add(id, after, source, nextVersion(history[id] ?? [], now));
  }

  for (const [id, after] of Object.entries(next.items)) {
    if (!previous.items[id]) add(id, after, 'create', '1.0');
  }

  if (changed) await saveCharacterHistory(history);
}

export async function saveCharacterCollection(
  collection: CharacterCollection,
  source: CharacterSaveSource | 'migration' = 'edit',
): Promise<void> {
  const previous = source === 'migration' ? null : loadCharacterCollectionSync();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(collection));
  try {
    await fetch(CHARACTER_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(collection),
    });
  } catch (e) {
    console.warn('[CharacterManager] saveCharacterCollection failed:', e);
  }
  if (previous) await recordCharacterChanges(previous, collection, source);
}

// ---------------------------------------------------------------------------
// Collection helpers
// ---------------------------------------------------------------------------

export function getActiveCharacter(collection: CharacterCollection): CharacterConfig {
  return (
    collection.items[collection.activeId] ?? Object.values(collection.items)[0] ?? DEFAULT_SAKURA
  );
}

export function getCharacterList(collection: CharacterCollection): CharacterConfig[] {
  return Object.values(collection.items);
}

export function addCharacter(
  collection: CharacterCollection,
  char: CharacterConfig,
): CharacterCollection {
  return { ...collection, items: { ...collection.items, [char.id]: char } };
}

export function updateCharacter(
  collection: CharacterCollection,
  char: CharacterConfig,
): CharacterCollection {
  return { ...collection, items: { ...collection.items, [char.id]: char } };
}

export function removeCharacter(collection: CharacterCollection, id: string): CharacterCollection {
  const items = { ...collection.items };
  delete items[id];
  const activeId =
    collection.activeId === id ? (Object.keys(items)[0] ?? DEFAULT_SAKURA.id) : collection.activeId;
  if (Object.keys(items).length === 0) {
    items[DEFAULT_SAKURA.id] = DEFAULT_SAKURA;
    return { activeId: DEFAULT_SAKURA.id, items };
  }
  return { activeId, items };
}

export function setActiveCharacter(
  collection: CharacterCollection,
  id: string,
): CharacterCollection {
  if (!collection.items[id]) return collection;
  return { ...collection, activeId: id };
}

// ---------------------------------------------------------------------------
// Backward compat: single-character load/save wrappers
// ---------------------------------------------------------------------------

export async function loadCharacterConfig(): Promise<CharacterConfig | null> {
  const col = await loadCharacterCollection();
  return col ? getActiveCharacter(col) : null;
}

export function loadCharacterConfigSync(): CharacterConfig | null {
  const col = loadCharacterCollectionSync();
  return col ? getActiveCharacter(col) : null;
}

export async function saveCharacterConfig(config: CharacterConfig): Promise<void> {
  const col = loadCharacterCollectionSync() ?? DEFAULT_COLLECTION;
  const updated = updateCharacter(col, config);
  await saveCharacterCollection(updated);
}

// ---------------------------------------------------------------------------
// Prompt helpers
// ---------------------------------------------------------------------------

/**
 * Resolve avatar media URL for the given emotion.
 * Priority: emotion_videos (random) > emotion_images > base_image_url
 */
// Cache the last resolved video URL per emotion to avoid flashing on re-render
const _emotionVideoCache = new Map<string, string>();

export function resolveEmotionMedia(
  config: CharacterConfig,
  emotion?: string,
): { url: string; type: 'video' | 'image' } | undefined {
  const meta = config.character_meta_info;
  if (!meta) return undefined;
  if (emotion) {
    const videos = meta.emotion_videos?.[emotion];
    if (videos?.length) {
      const cacheKey = `${config.id}:${emotion}`;
      let url = _emotionVideoCache.get(cacheKey);
      if (!url || !videos.includes(url)) {
        url = videos[Math.floor(Math.random() * videos.length)];
        _emotionVideoCache.set(cacheKey, url);
      }
      return { url, type: 'video' };
    }
    const img = meta.emotion_images?.[emotion];
    if (img) return { url: img, type: 'image' };
  }
  // Fallback: try 'default' emotion video, then first available emotion video, then base_image_url
  const fallbackEmotions = [
    'default',
    ...(meta.emotion_videos ? Object.keys(meta.emotion_videos) : []),
  ];
  for (const emo of fallbackEmotions) {
    const vids = meta.emotion_videos?.[emo];
    if (vids?.length) {
      const cacheKey = `${config.id}:${emo}`;
      let url = _emotionVideoCache.get(cacheKey);
      if (!url || !vids.includes(url)) {
        url = vids[Math.floor(Math.random() * vids.length)];
        _emotionVideoCache.set(cacheKey, url);
      }
      return { url, type: 'video' };
    }
  }
  return meta.base_image_url ? { url: meta.base_image_url, type: 'image' } : undefined;
}

/** Clear the cached video URL for an emotion so next resolve picks a new random one */
export function clearEmotionVideoCache(characterId?: string): void {
  if (characterId) {
    for (const key of _emotionVideoCache.keys()) {
      if (key.startsWith(`${characterId}:`)) _emotionVideoCache.delete(key);
    }
  } else {
    _emotionVideoCache.clear();
  }
}

export function getCharacterPromptContext(config: CharacterConfig): string {
  return (
    `You are ${config.character_name}.\n` +
    `${config.character_desc}\n\n` +
    `You must always stay in character. Express emotions through actions in parentheses ` +
    `like (smiles), (leans closer), etc. Available emotions: ${config.character_emotion_list.join(', ')}.\n`
  );
}
