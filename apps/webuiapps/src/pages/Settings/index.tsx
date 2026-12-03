import React, { useCallback, useEffect, useState } from 'react';
import { ChatSettingsModal } from '@/components/ChatPanel';
import {
  DEFAULT_COLLECTION,
  getActiveCharacter,
  loadCharacterCollection,
  loadCharacterCollectionSync,
  saveCharacterCollection,
  type CharacterCollection,
} from '@/lib/characterManager';
import {
  loadConfig,
  loadConfigSync,
  saveConfig,
  syncSelectedModelWithRunning,
  LLM_CONFIG_CHANGED_EVENT,
  type LLMConfig,
} from '@/lib/llmClient';
import {
  loadImageGenConfig,
  loadImageGenConfigSync,
  saveImageGenConfig,
  type ImageGenConfig,
} from '@/lib/imageGenClient';
import { closeWindow } from '@/lib/windowManager';

const SETTINGS_APP_ID = 18;

const Settings: React.FC = () => {
  const [collection, setCollection] = useState<CharacterCollection>(
    () => loadCharacterCollectionSync() ?? DEFAULT_COLLECTION,
  );
  const [config, setConfig] = useState<LLMConfig | null>(loadConfigSync);
  const [imageGenConfig, setImageGenConfig] = useState<ImageGenConfig | null>(
    loadImageGenConfigSync,
  );
  const character = getActiveCharacter(collection);

  useEffect(() => {
    const handler = (event: Event) => {
      setCollection((event as CustomEvent<CharacterCollection>).detail);
    };
    window.addEventListener('openroom-character-changed', handler);
    return () => window.removeEventListener('openroom-character-changed', handler);
  }, []);

  useEffect(() => {
    loadConfig().then(async (next) => {
      if (!next) return;
      const synced = await syncSelectedModelWithRunning(next);
      setConfig(synced ?? next);
    });
    loadImageGenConfig().then((next) => next && setImageGenConfig(next));
    loadCharacterCollection()
      .then((next) => next && setCollection(next))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      const next = (event as CustomEvent<LLMConfig>).detail;
      if (next) setConfig(next);
    };
    window.addEventListener(LLM_CONFIG_CHANGED_EVENT, handler);
    return () => window.removeEventListener(LLM_CONFIG_CHANGED_EVENT, handler);
  }, []);

  const updateCharacter = useCallback(
    (patch: Partial<typeof character>) => {
      const active = collection.items[collection.activeId];
      if (!active) return;
      const updated: CharacterCollection = {
        ...collection,
        items: { ...collection.items, [active.id]: { ...active, ...patch } },
      };
      setCollection(updated);
      void saveCharacterCollection(updated);
      window.dispatchEvent(new CustomEvent('openroom-character-changed', { detail: updated }));
    },
    [collection],
  );

  const saveGlobal = useCallback((next: LLMConfig, nextImage: ImageGenConfig | null) => {
    setConfig(next);
    setImageGenConfig(nextImage);
    void saveConfig(next, nextImage);
    if (nextImage) saveImageGenConfig(nextImage);
    window.dispatchEvent(new CustomEvent(LLM_CONFIG_CHANGED_EVENT, { detail: next }));
  }, []);

  const openChats = useCallback(() => {
    window.dispatchEvent(new Event('openroom-open-chat-list'));
    closeWindow(SETTINGS_APP_ID);
  }, []);

  return (
    <ChatSettingsModal
      embedded
      character={character}
      config={config}
      imageGenConfig={imageGenConfig}
      onUpdate={updateCharacter}
      onOpenChats={openChats}
      onSaveGlobal={saveGlobal}
      onClose={() => closeWindow(SETTINGS_APP_ID)}
    />
  );
};

export default Settings;
