import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CHARACTER,
  DEFAULT_COLLECTION,
  getActiveCharacter,
  migrateDefaultCharacters,
} from '../characterManager';
import { DEFAULT_AUDREY } from '../audreyCharacter';
import { DEFAULT_SAKURA } from '../sakuraCharacter';
import { DEFAULT_DEEPSEEK_WHALE } from '../deepseekWhaleCharacter';

describe('bundled default characters', () => {
  it('bundles Sakura and selects her by default', () => {
    expect(DEFAULT_COLLECTION.activeId).toBe(DEFAULT_SAKURA.id);
    expect(DEFAULT_COLLECTION.items[DEFAULT_SAKURA.id]).toBe(DEFAULT_SAKURA);
    expect(getActiveCharacter(DEFAULT_COLLECTION).id).toBe(DEFAULT_SAKURA.id);
  });

  it('adds Sakura and switches a bundled default selection to her', () => {
    const migrated = migrateDefaultCharacters({
      activeId: DEFAULT_AUDREY.id,
      items: { [DEFAULT_CHARACTER.id]: DEFAULT_CHARACTER, [DEFAULT_AUDREY.id]: DEFAULT_AUDREY },
      defaultsVersion: 7,
    });

    expect(migrated.defaultsVersion).toBe(11);
    expect(migrated.items[DEFAULT_SAKURA.id]).toBe(DEFAULT_SAKURA);
    expect(migrated.items[DEFAULT_DEEPSEEK_WHALE.id]).toBe(DEFAULT_DEEPSEEK_WHALE);
    expect(migrated.activeId).toBe(DEFAULT_SAKURA.id);
  });

  it('keeps a user-selected character active while adding Sakura', () => {
    const custom = { ...DEFAULT_SAKURA, id: 'custom', character_name: 'Custom' };
    const migrated = migrateDefaultCharacters({
      activeId: custom.id,
      items: { [custom.id]: custom, [DEFAULT_AUDREY.id]: DEFAULT_AUDREY },
      defaultsVersion: 7,
    });

    expect(migrated.activeId).toBe(custom.id);
    expect(migrated.items[DEFAULT_SAKURA.id]).toBe(DEFAULT_SAKURA);
  });
});
