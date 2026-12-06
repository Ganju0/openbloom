import { describe, it, expect } from 'vitest';
import {
  exportSillyTavernLorebook,
  importSillyTavernLorebook,
  scanLorebooks,
  type LorebookCollection,
} from '../lorebookManager';
import {
  formatPersonaPromptBlock,
  getActivePersona,
  type PersonaCollection,
} from '../personaManager';

describe('personaManager', () => {
  it('resolves character-locked persona before global default', () => {
    const col: PersonaCollection = {
      defaultPersonaId: 'p1',
      characterBindings: { sakura: 'p2' },
      items: [
        {
          id: 'p1',
          name: 'Alex',
          description: 'Default explorer',
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'p2',
          name: 'Ren',
          description: 'Tea enthusiast',
          createdAt: 2,
          updatedAt: 2,
        },
      ],
    };
    expect(getActivePersona(col, 'sakura')?.name).toBe('Ren');
    expect(getActivePersona(col, 'aoi')?.name).toBe('Alex');
    expect(formatPersonaPromptBlock(getActivePersona(col, 'sakura'))).toContain(
      '[User Persona: Ren]',
    );
  });
});

describe('lorebookManager', () => {
  it('scans primary, selective secondary, regex, and constant entries respecting scope & budget', () => {
    const col: LorebookCollection = {
      books: [
        {
          id: 'b1',
          name: 'Ocean World',
          enabled: true,
          characterIds: ['deepseek-whale'],
          scanDepth: 4,
          tokenBudget: 500,
          createdAt: 1,
          updatedAt: 1,
          entries: [
            {
              id: 'e1',
              comment: 'Always',
              keys: [],
              secondaryKeys: [],
              selective: false,
              regex: false,
              constant: true,
              enabled: true,
              position: 'before_char',
              depth: 0,
              order: 1,
              content: 'The ocean glows with bioluminescent code.',
            },
            {
              id: 'e2',
              comment: 'Whale selective',
              keys: ['whale'],
              secondaryKeys: ['splash'],
              selective: true,
              regex: false,
              constant: false,
              enabled: true,
              position: 'after_char',
              depth: 0,
              order: 2,
              content: 'Whales love splashing in warm currents.',
            },
            {
              id: 'e3',
              comment: 'Regex depth',
              keys: ['/deep\\s*seek/i'],
              secondaryKeys: [],
              selective: false,
              regex: true,
              constant: false,
              enabled: true,
              position: 'at_depth',
              depth: 2,
              order: 3,
              content: 'DeepSeek-chan lives on the desktop.',
            },
          ],
        },
      ],
    };

    const res = scanLorebooks(col, 'deepseek-whale', ['Hey Deep Seek whale, do a big splash!']);
    expect(res.beforeChar).toHaveLength(1);
    expect(res.afterChar).toHaveLength(1);
    expect(res.atDepth).toEqual([{ depth: 2, content: 'DeepSeek-chan lives on the desktop.' }]);

    // Wrong character scope -> no matches
    const other = scanLorebooks(col, 'aoi', ['Hey Deep Seek whale, do a big splash!']);
    expect(other.matchedEntryIds).toHaveLength(0);
  });

  it('round-trips SillyTavern World Info JSON format', () => {
    const imported = importSillyTavernLorebook({
      name: 'ST Book',
      entries: {
        '0': {
          key: ['sakura', 'tea'],
          comment: 'Tea House',
          content: 'Matcha is served warm.',
          position: 4,
          depth: 3,
          order: 10,
        },
      },
    });
    expect(imported.name).toBe('ST Book');
    expect(imported.entries[0].position).toBe('at_depth');
    expect(imported.entries[0].depth).toBe(3);

    const exported = exportSillyTavernLorebook(imported);
    const reimported = importSillyTavernLorebook(exported);
    expect(reimported.entries[0].keys).toEqual(['sakura', 'tea']);
    expect(reimported.entries[0].content).toBe('Matcha is served warm.');
  });
});
