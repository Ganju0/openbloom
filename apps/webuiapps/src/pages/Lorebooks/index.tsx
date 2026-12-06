import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookMarked,
  Plus,
  Trash2,
  Upload,
  Download,
  ChevronDown,
  ChevronRight,
  Globe,
  Sparkles,
} from 'lucide-react';
import {
  LOREBOOKS_CHANGED_EVENT,
  exportSillyTavernLorebook,
  importSillyTavernLorebook,
  loadLorebooks,
  loadLorebooksSync,
  saveLorebooks,
  type LorePosition,
  type Lorebook,
  type LorebookCollection,
  type LorebookEntry,
} from '@/lib/lorebookManager';
import {
  DEFAULT_COLLECTION,
  loadCharacterCollection,
  loadCharacterCollectionSync,
  type CharacterConfig,
} from '@/lib/characterManager';
import styles from './index.module.scss';

function uid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

const LorebooksApp: React.FC = () => {
  const [collection, setCollection] = useState<LorebookCollection>(() => loadLorebooksSync());
  const [selectedBookId, setSelectedBookId] = useState<string | null>(
    () => loadLorebooksSync().books[0]?.id ?? null,
  );
  const [expandedEntryId, setExpandedEntryId] = useState<string | null>(null);
  const [characters, setCharacters] = useState<CharacterConfig[]>(() =>
    Object.values((loadCharacterCollectionSync() ?? DEFAULT_COLLECTION).items).filter(
      (c) => !c.trashed,
    ),
  );
  const [importError, setImportError] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void loadLorebooks().then((col) => {
      setCollection(col);
      setSelectedBookId((prev) =>
        prev && col.books.some((b) => b.id === prev) ? prev : (col.books[0]?.id ?? null),
      );
    });
    void loadCharacterCollection()
      .then((col) => {
        if (col) setCharacters(Object.values(col.items).filter((c) => !c.trashed));
      })
      .catch(() => {});
    const onChanged = (e: Event) => {
      const next = (e as CustomEvent<LorebookCollection>).detail;
      if (next) setCollection(next);
    };
    window.addEventListener(LOREBOOKS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(LOREBOOKS_CHANGED_EVENT, onChanged);
  }, []);

  const persist = useCallback((next: LorebookCollection) => {
    setCollection(next);
    void saveLorebooks(next);
  }, []);

  const selectedBook = collection.books.find((b) => b.id === selectedBookId) ?? null;

  const handleCreateBook = () => {
    const book: Lorebook = {
      id: uid('book'),
      name: `New Lorebook ${collection.books.length + 1}`,
      description: '',
      enabled: true,
      characterIds: [],
      scanDepth: 6,
      tokenBudget: 1024,
      entries: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    persist({ books: [book, ...collection.books] });
    setSelectedBookId(book.id);
  };

  const updateBook = (bookId: string, patch: Partial<Lorebook>) => {
    persist({
      books: collection.books.map((b) =>
        b.id === bookId ? { ...b, ...patch, updatedAt: Date.now() } : b,
      ),
    });
  };

  const deleteBook = (bookId: string) => {
    const nextBooks = collection.books.filter((b) => b.id !== bookId);
    persist({ books: nextBooks });
    if (selectedBookId === bookId) {
      setSelectedBookId(nextBooks[0]?.id ?? null);
    }
  };

  const addEntry = () => {
    if (!selectedBook) return;
    const entry: LorebookEntry = {
      id: uid('entry'),
      comment: 'New Entry',
      keys: [],
      secondaryKeys: [],
      selective: false,
      regex: false,
      constant: false,
      enabled: true,
      position: 'after_char',
      depth: 4,
      order: 100,
      content: '',
    };
    updateBook(selectedBook.id, { entries: [entry, ...selectedBook.entries] });
    setExpandedEntryId(entry.id);
  };

  const updateEntry = (entryId: string, patch: Partial<LorebookEntry>) => {
    if (!selectedBook) return;
    updateBook(selectedBook.id, {
      entries: selectedBook.entries.map((e) => (e.id === entryId ? { ...e, ...patch } : e)),
    });
  };

  const deleteEntry = (entryId: string) => {
    if (!selectedBook) return;
    updateBook(selectedBook.id, {
      entries: selectedBook.entries.filter((e) => e.id !== entryId),
    });
  };

  const handleImportFile = async (file: File) => {
    setImportError(null);
    try {
      const parsed = JSON.parse(await file.text());
      const book = importSillyTavernLorebook(
        parsed,
        file.name.replace(/\.json$/i, '') || 'Imported Lorebook',
      );
      persist({ books: [book, ...collection.books] });
      setSelectedBookId(book.id);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Invalid JSON lorebook');
    }
  };

  const handleExportBook = () => {
    if (!selectedBook) return;
    const data = exportSillyTavernLorebook(selectedBook);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedBook.name.replace(/[^a-z0-9-_]+/gi, '_')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleCharacterLink = (charId: string) => {
    if (!selectedBook) return;
    const has = selectedBook.characterIds.includes(charId);
    updateBook(selectedBook.id, {
      characterIds: has
        ? selectedBook.characterIds.filter((id) => id !== charId)
        : [...selectedBook.characterIds, charId],
    });
  };

  return (
    <div className={styles.app} data-testid="lorebooks-app">
      <div className={styles.topBar}>
        <div className={styles.titleRow}>
          <BookMarked size={17} />
          <span className={styles.title}>Lorebooks (World Info)</span>
        </div>
        <div className={styles.topActions}>
          <button
            type="button"
            className={styles.ghostBtn}
            onClick={() => importInputRef.current?.click()}
            data-testid="lorebook-import-btn"
          >
            <Upload size={13} /> Import ST JSON
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleImportFile(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className={styles.primaryBtn}
            onClick={handleCreateBook}
            data-testid="lorebook-create-btn"
          >
            <Plus size={13} /> New Book
          </button>
        </div>
      </div>

      {importError && <div className={styles.errorBanner}>{importError}</div>}

      <div className={styles.split}>
        <aside className={styles.sidebar}>
          {collection.books.length === 0 && (
            <div className={styles.empty}>
              No lorebooks yet. Create one or import a SillyTavern World Info JSON.
            </div>
          )}
          {collection.books.map((book) => (
            <div
              key={book.id}
              className={`${styles.bookItem} ${
                selectedBookId === book.id ? styles.bookItemActive : ''
              }`}
              onClick={() => setSelectedBookId(book.id)}
              data-testid={`lorebook-item-${book.id}`}
            >
              <div className={styles.bookItemTop}>
                <span className={styles.bookName}>{book.name}</span>
                <input
                  type="checkbox"
                  checked={book.enabled}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => updateBook(book.id, { enabled: e.target.checked })}
                  title="Enable lorebook"
                />
              </div>
              <div className={styles.bookMeta}>
                <span>{book.entries.length} entries</span>
                <span>
                  {book.characterIds.length === 0 ? 'Global' : `${book.characterIds.length} char`}
                </span>
              </div>
            </div>
          ))}
        </aside>

        <main className={styles.mainPane}>
          {!selectedBook ? (
            <div className={styles.empty}>
              Select or create a lorebook to manage World Info entries.
            </div>
          ) : (
            <>
              <div className={styles.bookHeaderCard}>
                <div className={styles.bookHeaderGrid}>
                  <label className={styles.field}>
                    <span>Book Name</span>
                    <input
                      className={styles.input}
                      value={selectedBook.name}
                      onChange={(e) => updateBook(selectedBook.id, { name: e.target.value })}
                      data-testid="lorebook-name-input"
                    />
                  </label>
                  <label className={styles.field}>
                    <span>Scan Depth (msgs)</span>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      className={styles.input}
                      value={selectedBook.scanDepth}
                      onChange={(e) =>
                        updateBook(selectedBook.id, { scanDepth: Number(e.target.value) || 6 })
                      }
                    />
                  </label>
                  <label className={styles.field}>
                    <span>Token Budget</span>
                    <input
                      type="number"
                      min={64}
                      max={16000}
                      step={64}
                      className={styles.input}
                      value={selectedBook.tokenBudget}
                      onChange={(e) =>
                        updateBook(selectedBook.id, {
                          tokenBudget: Number(e.target.value) || 1024,
                        })
                      }
                    />
                  </label>
                </div>

                <div className={styles.scopeRow}>
                  <span className={styles.scopeLabel}>
                    <Globe size={12} /> Scope (none selected = Global):
                  </span>
                  <div className={styles.charChips}>
                    {characters.map((ch) => {
                      const active = selectedBook.characterIds.includes(ch.id);
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          className={`${styles.charChip} ${active ? styles.charChipActive : ''}`}
                          onClick={() => toggleCharacterLink(ch.id)}
                        >
                          {ch.character_name}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className={styles.bookActionsRow}>
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    onClick={addEntry}
                    data-testid="lorebook-add-entry-btn"
                  >
                    <Plus size={13} /> Add Entry
                  </button>
                  <button type="button" className={styles.ghostBtn} onClick={handleExportBook}>
                    <Download size={13} /> Export ST JSON
                  </button>
                  <button
                    type="button"
                    className={styles.dangerBtn}
                    onClick={() => deleteBook(selectedBook.id)}
                  >
                    <Trash2 size={13} /> Delete Book
                  </button>
                </div>
              </div>

              <div className={styles.entriesList}>
                {selectedBook.entries.length === 0 && (
                  <div className={styles.empty}>
                    No entries yet — click <strong>Add Entry</strong> to add keyword-triggered lore.
                  </div>
                )}
                {selectedBook.entries.map((entry) => {
                  const open = expandedEntryId === entry.id;
                  return (
                    <div key={entry.id} className={styles.entryCard} data-testid="lorebook-entry">
                      <div
                        className={styles.entryHeader}
                        onClick={() => setExpandedEntryId(open ? null : entry.id)}
                      >
                        <div className={styles.entryHeaderLeft}>
                          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                          <input
                            type="checkbox"
                            checked={entry.enabled}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => updateEntry(entry.id, { enabled: e.target.checked })}
                          />
                          <span className={styles.entryTitle}>
                            {entry.comment || 'Untitled Entry'}
                          </span>
                          {entry.constant && (
                            <span className={styles.badge}>
                              <Sparkles size={10} /> Constant
                            </span>
                          )}
                          {!entry.constant && entry.keys.length > 0 && (
                            <span className={styles.keysPreview}>
                              {entry.keys.slice(0, 4).join(', ')}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          className={styles.iconBtn}
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteEntry(entry.id);
                          }}
                          title="Delete entry"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>

                      {open && (
                        <div className={styles.entryBody}>
                          <div className={styles.entryGrid}>
                            <label className={styles.field}>
                              <span>Title / Comment</span>
                              <input
                                className={styles.input}
                                value={entry.comment}
                                onChange={(e) => updateEntry(entry.id, { comment: e.target.value })}
                                data-testid="lore-entry-comment"
                              />
                            </label>
                            <label className={styles.field}>
                              <span>Primary Keys (comma-separated)</span>
                              <input
                                className={styles.input}
                                value={entry.keys.join(', ')}
                                onChange={(e) =>
                                  updateEntry(entry.id, {
                                    keys: e.target.value
                                      .split(',')
                                      .map((s) => s.trim())
                                      .filter(Boolean),
                                  })
                                }
                                placeholder="e.g. whale, deepseek, ocean"
                                data-testid="lore-entry-keys"
                              />
                            </label>
                            <label className={styles.field}>
                              <span>Secondary Keys (selective)</span>
                              <input
                                className={styles.input}
                                value={entry.secondaryKeys.join(', ')}
                                onChange={(e) =>
                                  updateEntry(entry.id, {
                                    secondaryKeys: e.target.value
                                      .split(',')
                                      .map((s) => s.trim())
                                      .filter(Boolean),
                                  })
                                }
                                placeholder="optional"
                              />
                            </label>
                            <label className={styles.field}>
                              <span>Insert Position</span>
                              <select
                                className={styles.input}
                                value={entry.position}
                                onChange={(e) =>
                                  updateEntry(entry.id, {
                                    position: e.target.value as LorePosition,
                                  })
                                }
                              >
                                <option value="before_char">Before Character</option>
                                <option value="after_char">After Character</option>
                                <option value="at_depth">At Chat Depth</option>
                              </select>
                            </label>
                            {entry.position === 'at_depth' && (
                              <label className={styles.field}>
                                <span>Depth</span>
                                <input
                                  type="number"
                                  min={0}
                                  max={50}
                                  className={styles.input}
                                  value={entry.depth}
                                  onChange={(e) =>
                                    updateEntry(entry.id, { depth: Number(e.target.value) || 0 })
                                  }
                                />
                              </label>
                            )}
                            <label className={styles.field}>
                              <span>Order</span>
                              <input
                                type="number"
                                className={styles.input}
                                value={entry.order}
                                onChange={(e) =>
                                  updateEntry(entry.id, { order: Number(e.target.value) || 100 })
                                }
                              />
                            </label>
                          </div>

                          <div className={styles.checkRow}>
                            <label>
                              <input
                                type="checkbox"
                                checked={entry.constant}
                                onChange={(e) =>
                                  updateEntry(entry.id, { constant: e.target.checked })
                                }
                              />{' '}
                              Constant (always active)
                            </label>
                            <label>
                              <input
                                type="checkbox"
                                checked={entry.selective}
                                onChange={(e) =>
                                  updateEntry(entry.id, { selective: e.target.checked })
                                }
                              />{' '}
                              Selective (requires secondary key)
                            </label>
                            <label>
                              <input
                                type="checkbox"
                                checked={entry.regex}
                                onChange={(e) => updateEntry(entry.id, { regex: e.target.checked })}
                              />{' '}
                              Regex keys
                            </label>
                          </div>

                          <label className={styles.field}>
                            <span>Lore Content</span>
                            <textarea
                              className={styles.textarea}
                              rows={4}
                              value={entry.content}
                              onChange={(e) => updateEntry(entry.id, { content: e.target.value })}
                              placeholder="World info injected when keys match…"
                              data-testid="lore-entry-content"
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
};

export default LorebooksApp;
