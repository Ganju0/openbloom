/**
 * Import a SillyTavern/Character Card PNG or CharX ZIP as a character.
 * The card image (PNG only) becomes the avatar and wallpaper; a palette is
 * derived when the browser can read the pixels.
 */

import { extractCard } from './cardExtractor';
import { extractPaletteFromImage } from './palette';
import {
  CHARACTER_EMOTION_LIST,
  DEFAULT_COLLECTION,
  generateCharacterId,
  loadCharacterCollectionSync,
  saveCharacterCollection,
  type CharacterCollection,
  type CharacterConfig,
} from './characterManager';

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

export async function saveCharacterImage(
  file: File,
  folder = 'uploads',
  prefix = 'image',
): Promise<string> {
  const base64 = await fileToBase64(file);
  const mime = file.type || 'image/png';
  const ext = mime.includes('mp4')
    ? 'mp4'
    : mime.includes('webm')
      ? 'webm'
      : mime.includes('quicktime')
        ? 'mov'
        : mime.includes('ogg')
          ? 'ogg'
          : mime.includes('gif')
            ? 'gif'
            : mime.includes('jpeg')
              ? 'jpg'
              : mime.includes('webp')
                ? 'webp'
                : 'png';
  const name = `${prefix}-${Date.now()}.${ext}`;
  const stablePath = `_characters/assets/apps/${folder}/${name}`;
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const res = await fetch(`/api/session-data?path=${encodeURIComponent(stablePath)}`, {
    method: 'POST',
    headers: { 'Content-Type': mime },
    body: bytes,
  });
  if (!res.ok) {
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 160);
    } catch {
      // ignore response body errors
    }
    throw new Error(`image save failed (${res.status}${detail ? `: ${detail}` : ''})`);
  }
  return `/api/session-data?path=${encodeURIComponent(stablePath)}`;
}

async function saveCardImage(file: File): Promise<string> {
  return saveCharacterImage(file, 'uploaded-cards', 'card');
}

export interface ImportedCharacter {
  collection: CharacterCollection;
  character: CharacterConfig;
  /** Set when the character imported but the card image could not be stored. */
  warning?: string;
}

export async function importCharacterCard(file: File): Promise<ImportedCharacter> {
  const result = await extractCard(file);
  if (result.status === 'error') throw new Error(result.message);

  const isImage = file.type.startsWith('image/') || /\.png$/i.test(file.name);
  let cardUrl = '';
  let warning: string | undefined;
  if (isImage) {
    try {
      cardUrl = await saveCardImage(file);
    } catch (err) {
      warning = err instanceof Error ? err.message : String(err);
    }
  }
  let palette;
  if (cardUrl) {
    try {
      const dataUrl = `data:${file.type || 'image/png'};base64,${await fileToBase64(file)}`;
      palette = await extractPaletteFromImage(dataUrl);
    } catch {
      // palette extraction is optional
    }
  }

  const info = result.manifest.character;
  const description = [info.description, info.personality, info.scenario]
    .filter((s) => s?.trim())
    .join('\n\n');
  const id = generateCharacterId();
  const character: CharacterConfig = {
    id,
    character_name: info.name?.trim() || 'Imported Character',
    character_desc: description || info.firstMessage || '',
    greetings: [info.firstMessage, ...(info.alternateGreetings ?? [])]
      .map((g) => g?.trim())
      .filter((g): g is string => !!g),
    tags: info.tags,
    avatar_mode: 'card',
    character_emotion_list: [...CHARACTER_EMOTION_LIST],
    character_meta_info: cardUrl
      ? { base_image_url: cardUrl, avatar_img_url: cardUrl, chat_pic_url: cardUrl }
      : {},
    theme: palette ? `custom-${id}` : undefined,
    themePalette: palette,
    wallpaper: cardUrl || undefined,
    wallpaperFit: 'contain',
    wallpaperPosition: 'center',
  };

  const current = loadCharacterCollectionSync() ?? DEFAULT_COLLECTION;
  const collection: CharacterCollection = {
    activeId: id,
    items: { ...current.items, [id]: character },
  };
  await saveCharacterCollection(collection);
  window.dispatchEvent(new CustomEvent('openroom-character-changed', { detail: collection }));
  return { collection, character, warning };
}
