import React, { useCallback, useEffect, useRef, useState } from 'react';
import CharacterPanel from '@/components/ChatPanel/CharacterPanel';
import { reportAction, useAgentActionListener } from '@/lib';
import { DEFAULT_WALLPAPER } from '@/lib/appearance';
import {
  CHARACTER_EMOTION_LIST,
  DEFAULT_COLLECTION,
  generateCharacterId,
  getActiveCharacter,
  loadCharacterCollection,
  loadCharacterCollectionSync,
  saveCharacterCollection,
  type CharacterCollection,
  type CharacterConfig,
  type CharacterSaveSource,
} from '@/lib/characterManager';
import { DEFAULT_THEME_ID } from '@/lib/themes';
import { closeWindow } from '@/lib/windowManager';

const CHARACTERS_APP_ID = 21;

function parseList(value?: string): string[] {
  if (!value) return [];
  const trimmed = value.trim();
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item).trim()).filter(Boolean);
      }
    } catch {
      // fall through to comma splitting
    }
  }
  return trimmed
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseGreetings(value?: string): string[] {
  if (!value) return [];
  const trimmed = value.trim();
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item).trim()).filter(Boolean);
      }
    } catch {
      // fall through to separator splitting
    }
  }
  return trimmed
    .split(/\n\s*---\s*\n/)
    .map((item) => item.trim())
    .filter(Boolean);
}

const Characters: React.FC = () => {
  const [collection, setCollection] = useState<CharacterCollection>(
    () => loadCharacterCollectionSync() ?? DEFAULT_COLLECTION,
  );
  const [aiDraft, setAiDraft] = useState<{
    character: CharacterConfig;
    nonce: number;
  } | null>(null);
  const openReportedRef = useRef(false);

  useEffect(() => {
    loadCharacterCollection().then((next) => {
      if (next) setCollection(next);
    });
    const handler = (event: Event) => {
      const next = (event as CustomEvent<CharacterCollection>).detail;
      if (next) setCollection(next);
    };
    window.addEventListener('openroom-character-changed', handler);
    return () => window.removeEventListener('openroom-character-changed', handler);
  }, []);

  useEffect(() => {
    if (openReportedRef.current) return;
    openReportedRef.current = true;
    const active = getActiveCharacter(loadCharacterCollectionSync() ?? DEFAULT_COLLECTION);
    if (active.character_app_access) {
      reportAction(CHARACTERS_APP_ID, 'OPENED', { character_id: active.id });
    }
  }, []);

  const save = useCallback(
    async (next: CharacterCollection, source: CharacterSaveSource = 'edit') => {
      const previousActive = collection.activeId;
      setCollection(next);
      setAiDraft(null);
      await saveCharacterCollection(next, source);
      window.dispatchEvent(new CustomEvent('openroom-character-changed', { detail: next }));
      if (previousActive !== next.activeId) {
        const selected = next.items[next.activeId];
        if (selected?.character_app_access) {
          reportAction(CHARACTERS_APP_ID, 'SELECTED', {
            character_id: selected.id,
            name: selected.character_name,
          });
        }
      }
    },
    [collection.activeId],
  );

  useAgentActionListener(CHARACTERS_APP_ID, async (action) => {
    const active = getActiveCharacter(collection);
    if (!active.character_app_access) {
      return 'error: AI access is disabled for this character. Enable it in the Characters app.';
    }

    const params = action.params ?? {};

    if (action.action_type === 'LIST_CHARACTERS') {
      const list = Object.values(collection.items)
        .filter((c) => !c.trashed)
        .map((c) => {
          const desc = (c.character_desc || '').trim();
          return {
            id: c.id,
            name: c.character_name,
            active: c.id === collection.activeId,
            role_mode: c.role_mode ?? 'assistant',
            description: desc.length > 240 ? `${desc.slice(0, 240)}…` : desc,
            avatar_url: c.character_meta_info?.base_image_url || '',
            wallpaper: c.wallpaper || '',
            desktop_wallpaper: c.desktop_wallpaper || '',
            mobile_wallpaper: c.mobile_wallpaper || '',
            theme: c.theme || DEFAULT_THEME_ID,
            tags: c.tags ?? [],
          };
        });
      return JSON.stringify({
        activeId: collection.activeId,
        hasStagedDraft: Boolean(aiDraft),
        stagedCharacterId: aiDraft?.character.id ?? null,
        characters: list,
      });
    }

    if (action.action_type === 'UPDATE_CHARACTER') {
      const targetId = params.character_id || active.id;
      const target = collection.items[targetId];
      if (!target) return 'error: character not found';

      const updated: CharacterConfig = {
        ...target,
        character_meta_info: { ...target.character_meta_info },
      };
      if (params.name !== undefined) {
        updated.character_name = params.name.trim() || target.character_name;
      }
      if (params.description !== undefined) updated.character_desc = params.description;
      if (params.tags !== undefined) updated.tags = parseList(params.tags);
      if (params.greetings !== undefined) updated.greetings = parseGreetings(params.greetings);
      if (params.desktop_instructions !== undefined) {
        updated.desktop_instructions = params.desktop_instructions.trim() || undefined;
      }
      if (params.avatar_url !== undefined) {
        updated.character_meta_info = {
          ...updated.character_meta_info,
          base_image_url: params.avatar_url.trim() || undefined,
        };
      }
      if (params.wallpaper !== undefined) {
        updated.wallpaper = params.wallpaper.trim() || undefined;
      }
      if (params.desktop_wallpaper !== undefined) {
        updated.desktop_wallpaper = params.desktop_wallpaper.trim() || undefined;
      }
      if (params.mobile_wallpaper !== undefined) {
        updated.mobile_wallpaper = params.mobile_wallpaper.trim() || undefined;
      }
      if (params.theme !== undefined && params.theme.trim()) {
        updated.theme = params.theme.trim();
      }
      if (params.role_mode === 'character' || params.role_mode === 'assistant') {
        updated.role_mode = params.role_mode;
      }

      setAiDraft({ character: updated, nonce: Date.now() });
      return 'success: staged in the editor; the user must press Save to apply';
    }

    if (action.action_type === 'CREATE_CHARACTER') {
      const name = params.name?.trim();
      if (!name) return 'error: missing name';
      const id = generateCharacterId();
      const avatarUrl = params.avatar_url?.trim() || '';
      const roleMode =
        params.role_mode === 'character' || params.role_mode === 'assistant'
          ? params.role_mode
          : 'character';
      const character: CharacterConfig = {
        id,
        character_name: name,
        character_desc: params.description?.trim() || '',
        desktop_instructions: params.desktop_instructions?.trim() || undefined,
        greetings: parseGreetings(params.greetings),
        tags: parseList(params.tags),
        role_mode: roleMode,
        avatar_mode: 'card',
        character_emotion_list: [...CHARACTER_EMOTION_LIST],
        character_meta_info: { base_image_url: avatarUrl },
        theme: params.theme?.trim() || DEFAULT_THEME_ID,
        wallpaper: params.wallpaper?.trim() || avatarUrl || DEFAULT_WALLPAPER,
        desktop_wallpaper: params.desktop_wallpaper?.trim() || undefined,
        mobile_wallpaper: params.mobile_wallpaper?.trim() || undefined,
        wallpaperFit: 'cover',
        wallpaperPosition: 'center',
        character_app_access: false,
      };
      setAiDraft({ character, nonce: Date.now() });
      return 'success: staged in the editor; the user must press Save to create it';
    }

    return `error: unknown action_type ${action.action_type}`;
  });

  return (
    <CharacterPanel
      embedded
      collection={collection}
      aiDraft={aiDraft}
      onSave={save}
      onClose={() => closeWindow(CHARACTERS_APP_ID)}
    />
  );
};

export default Characters;
