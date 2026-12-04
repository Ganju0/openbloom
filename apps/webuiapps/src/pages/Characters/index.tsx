import React, { useCallback, useEffect, useState } from 'react';
import CharacterPanel from '@/components/ChatPanel/CharacterPanel';
import {
  DEFAULT_COLLECTION,
  loadCharacterCollection,
  loadCharacterCollectionSync,
  saveCharacterCollection,
  type CharacterCollection,
} from '@/lib/characterManager';
import { closeWindow } from '@/lib/windowManager';

const CHARACTERS_APP_ID = 21;

const Characters: React.FC = () => {
  const [collection, setCollection] = useState<CharacterCollection>(
    () => loadCharacterCollectionSync() ?? DEFAULT_COLLECTION,
  );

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

  const save = useCallback(async (next: CharacterCollection) => {
    setCollection(next);
    await saveCharacterCollection(next);
    window.dispatchEvent(new CustomEvent('openroom-character-changed', { detail: next }));
  }, []);

  return (
    <CharacterPanel
      embedded
      collection={collection}
      onSave={save}
      onClose={() => closeWindow(CHARACTERS_APP_ID)}
    />
  );
};

export default Characters;
