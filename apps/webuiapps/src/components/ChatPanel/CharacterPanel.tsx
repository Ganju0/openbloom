import React, { useEffect, useRef, useState } from 'react';
import { X, Plus, Trash2, Check, Upload, Search, Star, Images } from 'lucide-react';
import {
  type CharacterConfig,
  type CharacterCollection,
  type CharacterSaveSource,
  type CharacterVersion,
  CHARACTER_EMOTION_LIST,
  generateCharacterId,
  getCharacterList,
  loadCharacterHistory,
} from '@/lib/characterManager';
import { importCharacterCard, saveCharacterImage } from '@/lib/characterImport';
import { DEFAULT_THEME_ID, getThemeList, type ThemePalette } from '@/lib/themes';
import { DEFAULT_WALLPAPER } from '@/lib/appearance';
import { extractPaletteFromImage } from '@/lib/palette';
import { fetchLive2DModels, type Live2DModelInfo } from '@/lib/live2dManager';
import { getDesktopApps, isAppHiddenByDefault } from '@/lib/appRegistry';
import MediaPickerModal from '@/components/MediaPickerModal';
import { DEFAULT_CHROMA_KEY, type ChromaKeySettings } from '@/components/KeyedVideoStage';
import PersonasTab from './PersonasTab';
import styles from './panel.module.scss';

const HISTORY_SOURCE_LABELS: Record<CharacterSaveSource, string> = {
  edit: 'Edited',
  ai: 'AI edit',
  import: 'Imported',
  restore: 'Restored',
  delete: 'Deleted',
  create: 'Created',
  baseline: 'Baseline',
};

interface CharacterPanelProps {
  collection: CharacterCollection;
  onSave: (collection: CharacterCollection) => void | Promise<void>;
  onClose: () => void;
  embedded?: boolean;
  aiDraft?: { character: CharacterConfig; nonce: number } | null;
}

const CharacterPanel: React.FC<CharacterPanelProps> = ({
  collection,
  onSave,
  onClose,
  embedded = false,
  aiDraft = null,
}) => {
  const [col, setCol] = useState<CharacterCollection>(() => ({ ...collection }));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<CharacterConfig | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importWarning, setImportWarning] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [panelTab, setPanelTab] = useState<'characters' | 'personas'>('characters');
  const [showTrash, setShowTrash] = useState(false);
  const [emptyConfirm, setEmptyConfirm] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setCol(collection);
  }, [collection]);

  useEffect(() => {
    if (!aiDraft) return;
    setDraft(aiDraft.character);
    setEditingId(aiDraft.character.id);
  }, [aiDraft]);

  const characters = getCharacterList(col);
  const activeId = col.activeId;
  const editing = draft ?? (editingId ? col.items[editingId] : null);
  const visibleCharacters = characters
    .filter((char) => !char.trashed)
    .sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite));
  const trashedCharacters = characters.filter((char) => char.trashed);
  const query = search.trim().toLowerCase();
  const filteredCharacters = query
    ? visibleCharacters.filter((char) =>
        [char.character_name, char.character_desc, ...(char.tags ?? [])]
          .join(' ')
          .toLowerCase()
          .includes(query),
      )
    : visibleCharacters;

  const handleSelect = (id: string) => {
    const next: CharacterCollection = { ...col, activeId: id };
    setCol(next);
    void persist(next);
    onClose();
  };

  const handleToggleFavorite = (id: string) => {
    const char = col.items[id];
    if (!char) return;
    const next: CharacterCollection = {
      ...col,
      items: { ...col.items, [id]: { ...char, favorite: !char.favorite } },
    };
    setCol(next);
    void persist(next);
  };

  const openEditor = (id: string) => {
    setDraft(null);
    setEditingId(id);
  };

  const handleImport = async (file: File) => {
    setImporting(true);
    setImportError(null);
    setImportWarning(null);
    try {
      const imported = await importCharacterCard(file);
      setCol(imported.collection);
      setDraft(null);
      if (imported.warning) {
        setImportWarning(`Character imported without its card image. ${imported.warning}`);
        setEditingId(null);
      } else {
        setEditingId(imported.character.id);
      }
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  };

  const handleTrash = (id: string) => {
    const char = col.items[id];
    if (!char) return;
    const remaining = visibleCharacters.filter((c) => c.id !== id);
    if (remaining.length === 0) return;
    const items = { ...col.items, [id]: { ...char, trashed: true } };
    const next: CharacterCollection = {
      activeId: col.activeId === id ? remaining[0].id : col.activeId,
      items,
    };
    setCol(next);
    void persist(next);
    if (editingId === id) {
      setDraft(null);
      setEditingId(null);
    }
  };

  const handleRestore = (id: string) => {
    const char = col.items[id];
    if (!char) return;
    const next: CharacterCollection = {
      ...col,
      items: { ...col.items, [id]: { ...char, trashed: false } },
    };
    setCol(next);
    void persist(next);
  };

  const handleEmptyTrash = () => {
    if (trashedCharacters.length === 0) return;
    const items = { ...col.items };
    for (const char of trashedCharacters) delete items[char.id];
    const next: CharacterCollection = { activeId: col.activeId, items };
    setCol(next);
    void persist(next);
    setEmptyConfirm(false);
    setShowTrash(false);
  };

  const handleAdd = () => {
    const id = generateCharacterId();
    const newChar: CharacterConfig = {
      id,
      character_name: 'New Character',
      character_desc: '',
      character_emotion_list: [...CHARACTER_EMOTION_LIST],
      character_meta_info: { base_image_url: '' },
      avatar_mode: 'card',
      theme: DEFAULT_THEME_ID,
      wallpaper: DEFAULT_WALLPAPER,
      wallpaperFit: 'cover',
      wallpaperPosition: 'center',
    };
    setDraft(newChar);
    setEditingId(id);
  };

  const persist = async (next: CharacterCollection) => {
    setCol(next);
    await onSave(next);
  };

  if (editing) {
    return (
      <CharacterEditor
        key={`${editing.id}:${draft ? (aiDraft?.nonce ?? 'draft') : 'saved'}`}
        character={editing}
        embedded={embedded}
        onSave={(updated) => {
          const next = { ...col, items: { ...col.items, [updated.id]: updated } };
          setDraft(null);
          setEditingId(null);
          void persist(next);
        }}
        onClose={() => {
          setDraft(null);
          setEditingId(null);
        }}
      />
    );
  }

  if (showTrash) {
    return (
      <div
        className={`${styles.overlay} ${embedded ? styles.overlayEmbedded : ''}`}
        onClick={onClose}
      >
        <div
          className={`${styles.panel} ${embedded ? styles.panelEmbedded : ''}`}
          onClick={(e) => e.stopPropagation()}
        >
          {!embedded && (
            <div className={styles.panelHeader}>
              <span className={styles.panelTitle}>Trash</span>
              <button className={styles.closeBtn} onClick={onClose}>
                <X size={18} />
              </button>
            </div>
          )}

          <div className={styles.panelBody}>
            <div className={styles.trashHeader}>
              <span className={styles.trashTitle}>Trash</span>
              <span className={styles.trashCount}>
                {trashedCharacters.length} item{trashedCharacters.length === 1 ? '' : 's'}
              </span>
            </div>
            <div className={styles.listView}>
              {trashedCharacters.length === 0 ? (
                <div className={styles.emptyList}>Trash is empty.</div>
              ) : (
                trashedCharacters.map((char) => (
                  <div key={char.id} className={styles.listItem}>
                    <div className={styles.listItemAvatar}>
                      {char.character_meta_info?.base_image_url ? (
                        <img
                          src={char.character_meta_info.base_image_url}
                          alt={char.character_name}
                        />
                      ) : (
                        <span>{char.character_name.charAt(0)}</span>
                      )}
                    </div>
                    <div className={styles.listItemInfo}>
                      <div className={styles.listItemName}>{char.character_name}</div>
                    </div>
                    <button className={styles.listItemBtn} onClick={() => handleRestore(char.id)}>
                      Restore
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className={styles.panelFooter}>
            <button
              className={styles.cancelBtn}
              onClick={() => {
                setEmptyConfirm(false);
                setShowTrash(false);
              }}
            >
              Back
            </button>
            <div style={{ flex: 1 }} />
            <button
              className={styles.dangerBtn}
              onClick={() => {
                if (!emptyConfirm) {
                  setEmptyConfirm(true);
                  return;
                }
                handleEmptyTrash();
              }}
              disabled={trashedCharacters.length === 0}
            >
              <Trash2 size={14} /> {emptyConfirm ? 'Confirm Empty Trash' : 'Empty Trash'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`${styles.overlay} ${embedded ? styles.overlayEmbedded : ''}`}
      onClick={onClose}
    >
      <div
        className={`${styles.panel} ${embedded ? styles.panelEmbedded : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        {!embedded && (
          <div className={styles.panelHeader}>
            <span className={styles.panelTitle}>Characters &amp; Personas</span>
            <button className={styles.closeBtn} onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        )}

        <div
          style={{
            display: 'flex',
            gap: 6,
            padding: '8px 16px 0',
            borderBottom: '1px solid var(--cc-border, rgba(255,255,255,0.1))',
          }}
        >
          <button
            type="button"
            className={panelTab === 'characters' ? styles.saveBtn : styles.cancelBtn}
            style={{ borderRadius: '8px 8px 0 0', padding: '6px 14px' }}
            onClick={() => setPanelTab('characters')}
            data-testid="characters-tab-btn"
          >
            Characters
          </button>
          <button
            type="button"
            className={panelTab === 'personas' ? styles.saveBtn : styles.cancelBtn}
            style={{ borderRadius: '8px 8px 0 0', padding: '6px 14px' }}
            onClick={() => setPanelTab('personas')}
            data-testid="personas-tab-btn"
          >
            Personas
          </button>
        </div>

        {panelTab === 'personas' ? (
          <PersonasTab activeCharacter={col.items[activeId] ?? visibleCharacters[0]} />
        ) : (
          <div className={styles.panelBody}>
            {importWarning && <div className={styles.importWarning}>{importWarning}</div>}
            {importError && <div className={styles.importError}>{importError}</div>}
            <div className={styles.searchWrap}>
              <Search size={14} className={styles.searchIcon} />
              <input
                className={styles.searchInput}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search characters or tags"
                data-testid="character-search"
              />
            </div>
            <div className={styles.listView}>
              {filteredCharacters.length === 0 && (
                <div className={styles.emptyList}>No characters match “{search.trim()}”.</div>
              )}
              {filteredCharacters.map((char) => (
                <div
                  key={char.id}
                  className={`${styles.listItem} ${char.id === activeId ? styles.listItemActive : ''}`}
                  onClick={() => handleSelect(char.id)}
                >
                  <div className={styles.listItemAvatar}>
                    {char.character_meta_info?.base_image_url ? (
                      <img
                        src={char.character_meta_info.base_image_url}
                        alt={char.character_name}
                      />
                    ) : (
                      <span>{char.character_name.charAt(0)}</span>
                    )}
                  </div>
                  <div className={styles.listItemInfo}>
                    <div className={styles.listItemName}>{char.character_name}</div>
                    {char.tags && char.tags.length > 0 && (
                      <div className={styles.tagRow}>
                        {char.tags.slice(0, 4).map((tag) => (
                          <button
                            key={tag}
                            className={styles.tagChip}
                            title={tag}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSearch(tag);
                            }}
                          >
                            {tag}
                          </button>
                        ))}
                        {char.tags.length > 4 && (
                          <span className={styles.tagMore}>+{char.tags.length - 4}</span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className={styles.listItemActions}>
                    {char.id === activeId && (
                      <span className={styles.activeBadge}>
                        <Check size={12} />
                      </span>
                    )}
                    <button
                      className={`${styles.listItemBtn} ${
                        char.favorite ? styles.favoriteActive : ''
                      }`}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleFavorite(char.id);
                      }}
                      title={char.favorite ? 'Remove from favorites' : 'Favorite'}
                    >
                      <Star size={14} fill={char.favorite ? 'currentColor' : 'none'} />
                    </button>
                    <button
                      className={styles.listItemBtn}
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditor(char.id);
                      }}
                      title="Edit"
                    >
                      Edit
                    </button>
                    {visibleCharacters.length > 1 && (
                      <button
                        className={styles.listItemBtn}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleTrash(char.id);
                        }}
                        title="Move to trash"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {panelTab === 'characters' && (
          <div className={styles.panelFooter}>
            <button className={styles.addBtn} onClick={handleAdd}>
              <Plus size={14} /> New Character
            </button>
            <button
              className={styles.addBtn}
              onClick={() => fileInputRef.current?.click()}
              disabled={importing}
            >
              <Upload size={14} /> {importing ? 'Importing…' : 'Import Card'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".png,.zip"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleImport(file);
                e.target.value = '';
              }}
            />
            <button
              className={styles.addBtn}
              onClick={() => {
                setEmptyConfirm(false);
                setShowTrash(true);
              }}
            >
              <Trash2 size={14} /> Trash
              {trashedCharacters.length > 0 ? ` (${trashedCharacters.length})` : ''}
            </button>
          </div>
        )}
        <MediaPickerModal
          open={mediaPickerTarget !== null}
          title={mediaPickerTarget?.title}
          accept={mediaPickerTarget?.accept}
          currentUrl={mediaPickerTarget?.currentUrl}
          onSelect={(url) => mediaPickerTarget?.onPick(url)}
          onClose={() => setMediaPickerTarget(null)}
        />
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Character Editor (single character editing form)
// ---------------------------------------------------------------------------

const CharacterEditor: React.FC<{
  character: CharacterConfig;
  onSave: (config: CharacterConfig) => void;
  onClose: () => void;
  embedded?: boolean;
}> = ({ character, onSave, onClose, embedded = false }) => {
  const [editorTab, setEditorTab] = useState<'prompts' | 'visuals' | 'permissions' | 'apps'>(
    'prompts',
  );
  const [name, setName] = useState(character.character_name);
  const [tagsText, setTagsText] = useState((character.tags ?? []).join(', '));
  const [roleMode, setRoleMode] = useState<'character' | 'assistant'>(
    character.role_mode ?? 'assistant',
  );
  const [appAccess, setAppAccess] = useState(character.character_app_access === true);
  const [memoriesEnabled, setMemoriesEnabled] = useState(character.memories_enabled !== false);
  const [allowHtmlApps, setAllowHtmlApps] = useState(
    character.allow_html_apps ?? character.role_mode !== 'character',
  );
  const [allowFileWrites, setAllowFileWrites] = useState(
    character.allow_file_writes ?? character.role_mode !== 'character',
  );
  const [allowUiScreenshot, setAllowUiScreenshot] = useState(
    character.allow_ui_screenshot ?? character.role_mode !== 'character',
  );
  const [allowImageGen, setAllowImageGen] = useState(character.allow_image_gen !== false);
  const [disabledApps, setDisabledApps] = useState<string[]>(character.disabled_apps ?? []);
  const [enabledApps, setEnabledApps] = useState<string[]>(character.enabled_apps ?? []);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [history, setHistory] = useState<CharacterVersion[]>([]);
  const [desc, setDesc] = useState(character.character_desc);
  const [desktopInstructions, setDesktopInstructions] = useState(
    character.desktop_instructions || '',
  );
  const [greetingsText, setGreetingsText] = useState((character.greetings ?? []).join('\n---\n'));
  const [avatarMode, setAvatarMode] = useState<'card' | 'animated'>(
    character.avatar_mode ?? (character.character_meta_info?.emotion_videos ? 'animated' : 'card'),
  );
  const [imageUrl, setImageUrl] = useState(character.character_meta_info?.base_image_url || '');
  const [imageUploading, setImageUploading] = useState<
    'avatar' | 'wallpaper' | 'desktop_wallpaper' | 'mobile_wallpaper' | null
  >(null);
  const [mediaPickerTarget, setMediaPickerTarget] = useState<{
    title: string;
    accept: 'image' | 'video' | 'all';
    currentUrl: string;
    onPick: (url: string) => void;
  } | null>(null);
  const [imageUploadError, setImageUploadError] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const wallpaperInputRef = useRef<HTMLInputElement>(null);
  const desktopWallpaperInputRef = useRef<HTMLInputElement>(null);
  const mobileWallpaperInputRef = useRef<HTMLInputElement>(null);
  const [theme, setTheme] = useState(character.theme || DEFAULT_THEME_ID);
  const [customPalette, setCustomPalette] = useState<ThemePalette | null>(
    character.themePalette ?? null,
  );
  const [paletteBusy, setPaletteBusy] = useState(false);
  const [paletteError, setPaletteError] = useState<string | null>(null);
  const [wallpaper, setWallpaper] = useState(character.wallpaper || '');
  const [desktopWallpaper, setDesktopWallpaper] = useState(character.desktop_wallpaper || '');
  const [mobileWallpaper, setMobileWallpaper] = useState(character.mobile_wallpaper || '');
  const [wallpaperFit, setWallpaperFit] = useState<'cover' | 'contain'>(
    character.wallpaperFit === 'contain' ? 'contain' : 'cover',
  );
  const [wallpaperPosition, setWallpaperPosition] = useState(
    character.wallpaperPosition || 'center',
  );
  const [allowWallpaperAudio, setAllowWallpaperAudio] = useState(
    Boolean(character.allow_wallpaper_audio),
  );
  const [animatedBgEnabled, setAnimatedBgEnabled] = useState(
    Boolean(character.animated_bg_enabled),
  );
  const [stageMode, setStageMode] = useState<
    'none' | 'live2d' | 'keyed_video' | 'fullscreen_video'
  >(
    () =>
      character.stage_mode ??
      (character.live2d_model_id
        ? 'live2d'
        : character.animated_bg_enabled
          ? 'fullscreen_video'
          : 'none'),
  );
  const [chromaKey, setChromaKey] = useState<ChromaKeySettings>(() => ({
    ...DEFAULT_CHROMA_KEY,
    ...character.chroma_key,
  }));
  const [live2dModelId, setLive2dModelId] = useState(character.live2d_model_id || '');
  const [live2dScale, setLive2dScale] = useState(character.live2d_scale ?? 1);
  const [live2dOffsetX, setLive2dOffsetX] = useState(character.live2d_offset_x ?? 0);
  const [live2dOffsetY, setLive2dOffsetY] = useState(character.live2d_offset_y ?? 0);
  const [live2dModels, setLive2dModels] = useState<Live2DModelInfo[]>([]);
  useEffect(() => {
    void fetchLive2DModels().then(setLive2dModels);
  }, []);
  const [emotions, setEmotions] = useState<string[]>([...character.character_emotion_list]);
  const [emotionImages, setEmotionImages] = useState<Record<string, string>>(() => {
    const images: Record<string, string> = { ...character.character_meta_info?.emotion_images };
    // Populate from emotion_videos (use first video URL) if emotion_images is missing
    const videos = character.character_meta_info?.emotion_videos;
    if (videos) {
      for (const [emotion, urls] of Object.entries(videos)) {
        if (!images[emotion] && urls?.length) {
          images[emotion] = urls[0];
        }
      }
    }
    return images;
  });
  const [emotionVideos, setEmotionVideos] = useState<Record<string, string[]>>(() => ({
    ...character.character_meta_info?.emotion_videos,
  }));
  const [newEmotion, setNewEmotion] = useState('');

  const handleAddEmotion = () => {
    const e = newEmotion.trim().toLowerCase();
    if (e && !emotions.includes(e)) {
      setEmotions([...emotions, e]);
      setNewEmotion('');
    }
  };

  const handleRemoveEmotion = (emotion: string) => {
    setEmotions(emotions.filter((e) => e !== emotion));
    const updatedImages = { ...emotionImages };
    delete updatedImages[emotion];
    setEmotionImages(updatedImages);
    const updatedVideos = { ...emotionVideos };
    delete updatedVideos[emotion];
    setEmotionVideos(updatedVideos);
  };

  const handleResetEmotions = () => {
    setEmotions([...CHARACTER_EMOTION_LIST]);
  };

  const updateEmotionImage = (emotion: string, url: string) => {
    setEmotionImages({ ...emotionImages, [emotion]: url });
  };

  const handleGeneratePalette = async () => {
    const src = imageUrl.trim();
    if (!src) {
      setPaletteError('Set a default avatar image first.');
      return;
    }
    setPaletteBusy(true);
    setPaletteError(null);
    try {
      const palette = await extractPaletteFromImage(src);
      setCustomPalette(palette);
      setTheme(`custom-${character.id}`);
      if (!wallpaper.trim()) setWallpaper(src);
    } catch (err) {
      setPaletteError(
        err instanceof Error
          ? `${err.message}. The image host may block cross-origin pixel reads.`
          : 'Could not read the image.',
      );
    } finally {
      setPaletteBusy(false);
    }
  };

  const handleUploadImage = async (
    file: File,
    kind: 'avatar' | 'wallpaper' | 'desktop_wallpaper' | 'mobile_wallpaper',
  ) => {
    setImageUploading(kind);
    setImageUploadError(null);
    try {
      const url = await saveCharacterImage(file, 'character-assets', kind);
      if (kind === 'avatar') {
        setImageUrl(url);
        if (!wallpaper.trim()) setWallpaper(url);
      } else if (kind === 'desktop_wallpaper') {
        setDesktopWallpaper(url);
      } else if (kind === 'mobile_wallpaper') {
        setMobileWallpaper(url);
      } else {
        setWallpaper(url);
      }
    } catch (err) {
      setImageUploadError(err instanceof Error ? err.message : String(err));
    } finally {
      setImageUploading(null);
    }
  };

  const openHistory = async () => {
    setHistoryOpen(true);
    setHistoryLoading(true);
    try {
      const all = await loadCharacterHistory();
      setHistory(all[character.id] ?? []);
    } finally {
      setHistoryLoading(false);
    }
  };

  const applyRolePreset = (mode: 'character' | 'assistant') => {
    setRoleMode(mode);
    if (mode === 'character') {
      setAppAccess(false);
      setAllowHtmlApps(false);
      setAllowFileWrites(false);
      setAllowUiScreenshot(false);
      setAllowImageGen(true);
      setAllowWallpaperAudio(false);
    } else {
      setAppAccess(true);
      setMemoriesEnabled(true);
      setAllowHtmlApps(true);
      setAllowFileWrites(true);
      setAllowUiScreenshot(true);
      setAllowImageGen(true);
    }
  };

  const isAppChecked = (appId: number): boolean => {
    const id = String(appId);
    if (disabledApps.includes(id)) return false;
    if (isAppHiddenByDefault(id)) return enabledApps.includes(id);
    return true;
  };

  const toggleAppVisibility = (appId: number) => {
    const id = String(appId);
    const currentlyVisible = isAppChecked(appId);
    if (currentlyVisible) {
      setDisabledApps((prev) => (prev.includes(id) ? prev : [...prev, id]));
      setEnabledApps((prev) => prev.filter((x) => x !== id));
    } else {
      setDisabledApps((prev) => prev.filter((x) => x !== id));
      if (isAppHiddenByDefault(id)) {
        setEnabledApps((prev) => (prev.includes(id) ? prev : [...prev, id]));
      }
    }
  };

  const handleSave = () => {
    const cleanImages: Record<string, string> = {};
    for (const [k, v] of Object.entries(emotionImages)) {
      if (v?.trim()) cleanImages[k] = v.trim();
    }

    const cleanVideos: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(emotionVideos)) {
      if (v?.length) cleanVideos[k] = v;
    }

    onSave({
      ...character,
      id: character.id,
      character_name: name.trim() || 'Unnamed',
      character_desc: desc.trim(),
      tags: Array.from(
        new Set(
          tagsText
            .split(',')
            .map((tag) => tag.trim())
            .filter(Boolean),
        ),
      ),
      role_mode: roleMode,
      allow_html_apps: allowHtmlApps,
      allow_file_writes: allowFileWrites,
      allow_ui_screenshot: allowUiScreenshot,
      allow_image_gen: allowImageGen,
      character_app_access: appAccess,
      memories_enabled: memoriesEnabled,
      disabled_apps: disabledApps,
      enabled_apps: enabledApps,
      desktop_instructions: desktopInstructions.trim() || undefined,
      greetings: greetingsText
        .split(/\n\s*---\s*\n/)
        .map((g) => g.trim())
        .filter(Boolean),
      avatar_mode: avatarMode,
      character_emotion_list: emotions,
      character_meta_info: {
        ...character.character_meta_info,
        base_image_url: imageUrl.trim() || undefined,
        emotion_images: Object.keys(cleanImages).length > 0 ? cleanImages : undefined,
        emotion_videos: Object.keys(cleanVideos).length > 0 ? cleanVideos : undefined,
      },
      theme,
      themePalette: customPalette ?? undefined,
      wallpaper: wallpaper.trim() || imageUrl.trim() || undefined,
      desktop_wallpaper: desktopWallpaper.trim() || undefined,
      mobile_wallpaper: mobileWallpaper.trim() || undefined,
      wallpaperFit,
      wallpaperPosition,
      allow_wallpaper_audio: allowWallpaperAudio,
      stage_mode: stageMode,
      chroma_key: stageMode === 'keyed_video' ? chromaKey : character.chroma_key,
      animated_bg_enabled: stageMode === 'fullscreen_video' || animatedBgEnabled,
      live2d_model_id: live2dModelId || undefined,
      live2d_scale: live2dModelId ? live2dScale : undefined,
      live2d_offset_x: live2dModelId ? live2dOffsetX : undefined,
      live2d_offset_y: live2dModelId ? live2dOffsetY : undefined,
    });
  };

  return (
    <div
      className={`${styles.overlay} ${embedded ? styles.overlayEmbedded : ''}`}
      onClick={onClose}
    >
      <div
        className={`${styles.panel} ${embedded ? styles.panelEmbedded : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.panelHeader}>
          <span className={styles.panelTitle}>Edit Character</span>
          {!embedded && (
            <button className={styles.closeBtn} onClick={onClose}>
              <X size={18} />
            </button>
          )}
        </div>

        <div className={styles.editorTabs} role="tablist" data-testid="character-editor-tabs">
          {(
            [
              { id: 'prompts', label: 'Prompts' },
              { id: 'visuals', label: 'Visuals' },
              { id: 'permissions', label: 'Permissions' },
              { id: 'apps', label: 'Visible Apps' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={editorTab === t.id}
              className={`${styles.editorTab} ${editorTab === t.id ? styles.editorTabActive : ''}`}
              onClick={() => setEditorTab(t.id)}
              data-testid={`character-tab-${t.id}`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className={styles.panelBody}>
          {editorTab === 'prompts' && (
            <>
              <div className={styles.field}>
                <label className={styles.label}>Name</label>
                <input
                  className={styles.input}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Character name"
                />
              </div>

              <div className={styles.field}>
                <label className={styles.label}>Tags</label>
                <input
                  className={styles.input}
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="fantasy, romance, adventure"
                  data-testid="character-tags"
                />
              </div>

              <div className={styles.field}>
                <label className={styles.label}>Persona Description</label>
                <textarea
                  className={styles.textarea}
                  value={desc}
                  onChange={(e) => setDesc(e.target.value)}
                  rows={6}
                  placeholder="Describe the character's personality, background, speaking style..."
                />
              </div>

              <div className={styles.field}>
                <label className={styles.label}>Desktop &amp; Canvas Instructions</label>
                <textarea
                  className={styles.textarea}
                  value={desktopInstructions}
                  onChange={(e) => setDesktopInstructions(e.target.value)}
                  rows={4}
                  placeholder="How should this character use apps, tools, and the HTML canvas? e.g. show the cafe menu as a chalkboard."
                />
              </div>

              <div className={styles.field}>
                <label className={styles.label}>
                  Starting Messages (separate alternatives with a line containing ---)
                </label>
                <textarea
                  className={styles.textarea}
                  value={greetingsText}
                  onChange={(e) => setGreetingsText(e.target.value)}
                  rows={5}
                  placeholder="First message from the character card; alternates separated by ---"
                  data-testid="character-greetings"
                />
              </div>
            </>
          )}

          {editorTab === 'permissions' && (
            <>
              <div className={styles.field}>
                <label className={styles.label}>Role Preset</label>
                <div className={styles.rolePresetRow} data-testid="character-role-presets">
                  <button
                    type="button"
                    className={`${styles.rolePresetBtn} ${
                      roleMode === 'character' ? styles.rolePresetActive : ''
                    }`}
                    onClick={() => applyRolePreset('character')}
                    data-testid="role-preset-character"
                  >
                    <strong>Character</strong>
                    <span>Safe RP defaults (no file writes, HTML apps, or UI screenshots)</span>
                  </button>
                  <button
                    type="button"
                    className={`${styles.rolePresetBtn} ${
                      roleMode === 'assistant' ? styles.rolePresetActive : ''
                    }`}
                    onClick={() => applyRolePreset('assistant')}
                    data-testid="role-preset-assistant"
                  >
                    <strong>Assistant</strong>
                    <span>Full capabilities (HTML apps, Files, screenshots, character edits)</span>
                  </button>
                </div>
              </div>

              <div className={styles.field}>
                <label className={styles.checkboxRow}>
                  <input
                    type="checkbox"
                    checked={memoriesEnabled}
                    onChange={(e) => setMemoriesEnabled(e.target.checked)}
                    data-testid="character-memories-enabled"
                  />
                  <span>Enable memories (save &amp; recall notes across chats)</span>
                </label>
              </div>

              <div className={styles.field}>
                <label className={styles.checkboxRow}>
                  <input
                    type="checkbox"
                    checked={allowHtmlApps}
                    onChange={(e) => setAllowHtmlApps(e.target.checked)}
                    data-testid="character-allow-html-apps"
                  />
                  <span>Create &amp; edit HTML apps and live HTML wallpapers</span>
                </label>
              </div>

              <div className={styles.field}>
                <label className={styles.checkboxRow}>
                  <input
                    type="checkbox"
                    checked={allowFileWrites}
                    onChange={(e) => setAllowFileWrites(e.target.checked)}
                    data-testid="character-allow-file-writes"
                  />
                  <span>Write text files to the Files app folder</span>
                </label>
              </div>

              <div className={styles.field}>
                <label className={styles.checkboxRow}>
                  <input
                    type="checkbox"
                    checked={allowUiScreenshot}
                    onChange={(e) => setAllowUiScreenshot(e.target.checked)}
                    data-testid="character-allow-ui-screenshot"
                  />
                  <span>Capture live UI screenshots for vision inspection</span>
                </label>
              </div>

              <div className={styles.field}>
                <label className={styles.checkboxRow}>
                  <input
                    type="checkbox"
                    checked={allowImageGen}
                    onChange={(e) => setAllowImageGen(e.target.checked)}
                    data-testid="character-allow-image-gen"
                  />
                  <span>Generate &amp; edit images</span>
                </label>
              </div>

              <div className={styles.field}>
                <label className={styles.checkboxRow}>
                  <input
                    type="checkbox"
                    checked={appAccess}
                    onChange={(e) => setAppAccess(e.target.checked)}
                    data-testid="character-app-access"
                  />
                  <span>Let this character see and edit the Characters app</span>
                </label>
                <p className={styles.hint}>
                  AI edits are staged in the editor; nothing is saved until you press Save. Every
                  save is versioned.
                </p>
              </div>

              <div className={styles.field}>
                <label className={styles.checkboxRow}>
                  <input
                    type="checkbox"
                    checked={allowWallpaperAudio}
                    onChange={(e) => setAllowWallpaperAudio(e.target.checked)}
                    data-testid="allow-wallpaper-audio"
                  />
                  <span>Allowed to play background wallpaper audio</span>
                </label>
              </div>
            </>
          )}

          {editorTab === 'apps' && (
            <div className={styles.field}>
              <div className={styles.appsHeaderRow}>
                <label className={styles.label}>Visible Desktop Apps</label>
                <div className={styles.appsQuickActions}>
                  <button
                    type="button"
                    className={styles.resetLink}
                    onClick={() => {
                      setDisabledApps([]);
                      setEnabledApps(getDesktopApps().map((a) => String(a.appId)));
                    }}
                  >
                    Show all
                  </button>
                  <button
                    type="button"
                    className={styles.resetLink}
                    onClick={() => {
                      setDisabledApps([]);
                      setEnabledApps([]);
                    }}
                  >
                    Reset defaults
                  </button>
                </div>
              </div>
              <p className={styles.hint} style={{ marginBottom: 10 }}>
                Choose which apps appear on the desktop and in the launcher for this character.
              </p>
              <div className={styles.appsChecklist} data-testid="character-visible-apps">
                {getDesktopApps().map((app) => {
                  const checked = isAppChecked(app.appId);
                  return (
                    <label key={app.appId} className={styles.appCheckCard}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleAppVisibility(app.appId)}
                        data-testid={`character-app-toggle-${app.appId}`}
                      />
                      <span>{app.displayName}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {editorTab === 'visuals' && (
            <>
              {imageUrl && (
                <div className={styles.avatarPreview}>
                  <img src={imageUrl} alt={name} className={styles.avatarImg} />
                </div>
              )}

              <div className={styles.field}>
                <label className={styles.label}>Avatar Presentation</label>
                <select
                  className={styles.input}
                  value={avatarMode}
                  onChange={(e) => setAvatarMode(e.target.value as 'card' | 'animated')}
                  data-testid="character-avatar-mode"
                >
                  <option value="card">Card only (no avatar animation)</option>
                  <option value="animated">Animate with emotion clips</option>
                </select>
              </div>

              <div className={styles.field}>
                <label className={styles.label}>Default Avatar (base image)</label>
                <div className={styles.uploadRow}>
                  <input
                    className={styles.input}
                    value={imageUrl}
                    onChange={(e) => setImageUrl(e.target.value)}
                    placeholder="https://..."
                  />
                  <button
                    type="button"
                    className={styles.addBtn}
                    onClick={() =>
                      setMediaPickerTarget({
                        title: 'Choose Default Avatar',
                        accept: 'image',
                        currentUrl: imageUrl,
                        onPick: (url) => {
                          setImageUrl(url);
                          if (!wallpaper.trim()) setWallpaper(url);
                        },
                      })
                    }
                    data-testid="character-avatar-album-pick"
                  >
                    <Images size={14} /> Album
                  </button>
                  <button
                    className={styles.addBtn}
                    onClick={() => avatarInputRef.current?.click()}
                    disabled={imageUploading !== null}
                  >
                    <Upload size={14} /> {imageUploading === 'avatar' ? 'Uploading…' : 'Upload'}
                  </button>
                  <input
                    ref={avatarInputRef}
                    data-testid="character-avatar-upload"
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleUploadImage(file, 'avatar');
                      e.target.value = '';
                    }}
                  />
                </div>
                <p className={styles.hint}>
                  Upload saves the image on the host, or paste any image URL.
                </p>
                {imageUploadError && <p className={styles.uploadError}>{imageUploadError}</p>}
              </div>

              <div className={styles.field}>
                <label className={styles.label}>Chat Theme</label>
                <select
                  className={styles.input}
                  value={theme}
                  onChange={(e) => {
                    setTheme(e.target.value);
                    if (e.target.value !== `custom-${character.id}`) setCustomPalette(null);
                  }}
                  data-testid="character-theme"
                >
                  {customPalette && (
                    <option value={`custom-${character.id}`}>Generated from card</option>
                  )}
                  {getThemeList().map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <button
                  className={styles.resetLink}
                  onClick={handleGeneratePalette}
                  disabled={paletteBusy}
                  data-testid="generate-palette"
                >
                  {paletteBusy ? 'Reading image…' : 'Generate from avatar'}
                </button>
                {paletteError && (
                  <span style={{ color: 'var(--cc-danger, #f38ba8)', fontSize: 11 }}>
                    {paletteError}
                  </span>
                )}
              </div>

              <div className={styles.field}>
                <label className={styles.label}>Scene Wallpaper</label>
                <div className={styles.uploadRow}>
                  <input
                    className={styles.input}
                    value={wallpaper}
                    onChange={(e) => setWallpaper(e.target.value)}
                    placeholder="https://... (blank = default)"
                  />
                  <button
                    type="button"
                    className={styles.addBtn}
                    onClick={() =>
                      setMediaPickerTarget({
                        title: 'Choose Scene Wallpaper',
                        accept: 'all',
                        currentUrl: wallpaper,
                        onPick: (url) => setWallpaper(url),
                      })
                    }
                    data-testid="character-wallpaper-album-pick"
                  >
                    <Images size={14} /> Album
                  </button>
                  <button
                    className={styles.addBtn}
                    onClick={() => wallpaperInputRef.current?.click()}
                    disabled={imageUploading !== null}
                  >
                    <Upload size={14} /> {imageUploading === 'wallpaper' ? 'Uploading…' : 'Upload'}
                  </button>
                  <input
                    ref={wallpaperInputRef}
                    data-testid="character-wallpaper-upload"
                    type="file"
                    accept="image/*,video/*"
                    hidden
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleUploadImage(file, 'wallpaper');
                      e.target.value = '';
                    }}
                  />
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                  <select
                    className={styles.input}
                    value={wallpaperFit}
                    onChange={(e) => setWallpaperFit(e.target.value as 'cover' | 'contain')}
                    title="Wallpaper fit"
                  >
                    <option value="cover">Cover</option>
                    <option value="contain">Contain</option>
                  </select>
                  <select
                    className={styles.input}
                    value={wallpaperPosition}
                    onChange={(e) => setWallpaperPosition(e.target.value)}
                    title="Wallpaper position"
                  >
                    <option value="center">Center</option>
                    <option value="top">Top</option>
                    <option value="bottom">Bottom</option>
                    <option value="left">Left</option>
                    <option value="right">Right</option>
                  </select>
                </div>
                <label className={styles.checkboxRow} style={{ marginTop: 8 }}>
                  <input
                    type="checkbox"
                    checked={animatedBgEnabled}
                    onChange={(e) => setAnimatedBgEnabled(e.target.checked)}
                    data-testid="animated-bg-enabled"
                  />
                  <span>Use animated portrait clips as background wallpaper</span>
                </label>
              </div>

              <div className={styles.field}>
                <label className={styles.label}>
                  Desktop Wallpaper (optional landscape override)
                </label>
                <div className={styles.uploadRow}>
                  <input
                    className={styles.input}
                    value={desktopWallpaper}
                    onChange={(e) => setDesktopWallpaper(e.target.value)}
                    placeholder="Blank = use Scene Wallpaper above"
                    data-testid="character-desktop-wallpaper"
                  />
                  <button
                    type="button"
                    className={styles.addBtn}
                    onClick={() =>
                      setMediaPickerTarget({
                        title: 'Choose Desktop Wallpaper (Landscape)',
                        accept: 'all',
                        currentUrl: desktopWallpaper,
                        onPick: (url) => setDesktopWallpaper(url),
                      })
                    }
                    data-testid="character-desktop-wallpaper-album-pick"
                  >
                    <Images size={14} /> Album
                  </button>
                  <button
                    className={styles.addBtn}
                    onClick={() => desktopWallpaperInputRef.current?.click()}
                    disabled={imageUploading !== null}
                  >
                    <Upload size={14} />{' '}
                    {imageUploading === 'desktop_wallpaper' ? 'Uploading…' : 'Upload'}
                  </button>
                  <input
                    ref={desktopWallpaperInputRef}
                    data-testid="character-desktop-wallpaper-upload"
                    type="file"
                    accept="image/*,video/*"
                    hidden
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleUploadImage(file, 'desktop_wallpaper');
                      e.target.value = '';
                    }}
                  />
                </div>
              </div>

              <div className={styles.field}>
                <label className={styles.label}>
                  Mobile Wallpaper (optional portrait override)
                </label>
                <div className={styles.uploadRow}>
                  <input
                    className={styles.input}
                    value={mobileWallpaper}
                    onChange={(e) => setMobileWallpaper(e.target.value)}
                    placeholder="Blank = use Scene Wallpaper above"
                    data-testid="character-mobile-wallpaper"
                  />
                  <button
                    type="button"
                    className={styles.addBtn}
                    onClick={() =>
                      setMediaPickerTarget({
                        title: 'Choose Mobile Wallpaper (Portrait)',
                        accept: 'all',
                        currentUrl: mobileWallpaper,
                        onPick: (url) => setMobileWallpaper(url),
                      })
                    }
                    data-testid="character-mobile-wallpaper-album-pick"
                  >
                    <Images size={14} /> Album
                  </button>
                  <button
                    className={styles.addBtn}
                    onClick={() => mobileWallpaperInputRef.current?.click()}
                    disabled={imageUploading !== null}
                  >
                    <Upload size={14} />{' '}
                    {imageUploading === 'mobile_wallpaper' ? 'Uploading…' : 'Upload'}
                  </button>
                  <input
                    ref={mobileWallpaperInputRef}
                    data-testid="character-mobile-wallpaper-upload"
                    type="file"
                    accept="image/*,video/*"
                    hidden
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleUploadImage(file, 'mobile_wallpaper');
                      e.target.value = '';
                    }}
                  />
                </div>
              </div>

              <div className={styles.field}>
                <label className={styles.label}>Character Stage Mode</label>
                <select
                  className={styles.input}
                  value={stageMode}
                  onChange={(e) => {
                    const next = e.target.value as
                      | 'none'
                      | 'live2d'
                      | 'keyed_video'
                      | 'fullscreen_video';
                    setStageMode(next);
                    setAnimatedBgEnabled(next === 'fullscreen_video');
                  }}
                  data-testid="character-stage-mode"
                >
                  <option value="none">None (wallpaper + portrait only)</option>
                  <option value="live2d">Live2D Interactive Model (over wallpaper)</option>
                  <option value="keyed_video">
                    Keyed Animated Character (chroma-keyed video over wallpaper)
                  </option>
                  <option value="fullscreen_video">
                    Full-Scene Animated Wallpaper (emotion clips as wallpaper)
                  </option>
                </select>
                {stageMode === 'keyed_video' && (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 1fr',
                      gap: 8,
                      marginTop: 8,
                    }}
                  >
                    <label className={styles.label}>
                      Key Color ({chromaKey.color})
                      <input
                        type="color"
                        value={chromaKey.color}
                        onChange={(e) => setChromaKey({ ...chromaKey, color: e.target.value })}
                      />
                    </label>
                    <label className={styles.label}>
                      Similarity ({chromaKey.similarity.toFixed(2)})
                      <input
                        type="range"
                        min={0.05}
                        max={0.75}
                        step={0.01}
                        value={chromaKey.similarity}
                        onChange={(e) =>
                          setChromaKey({ ...chromaKey, similarity: Number(e.target.value) })
                        }
                      />
                    </label>
                    <label className={styles.label}>
                      Edge Smoothness ({chromaKey.smoothness.toFixed(2)})
                      <input
                        type="range"
                        min={0.01}
                        max={0.35}
                        step={0.01}
                        value={chromaKey.smoothness}
                        onChange={(e) =>
                          setChromaKey({ ...chromaKey, smoothness: Number(e.target.value) })
                        }
                      />
                    </label>
                    <label className={styles.label}>
                      Spill Removal ({Math.round(chromaKey.spill * 100)}%)
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={chromaKey.spill}
                        onChange={(e) =>
                          setChromaKey({ ...chromaKey, spill: Number(e.target.value) })
                        }
                      />
                    </label>
                  </div>
                )}
              </div>

              <div className={styles.field}>
                <label className={styles.label}>Interactive Live2D Model (Cubism 4)</label>
                <select
                  className={styles.input}
                  value={live2dModelId}
                  onChange={(e) => setLive2dModelId(e.target.value)}
                  data-testid="character-live2d-select"
                >
                  <option value="">None (use wallpaper / portrait)</option>
                  {live2dModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.expressions.length} expr · {m.motions.length} motions)
                    </option>
                  ))}
                </select>
                {live2dModelId && (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 1fr 1fr',
                      gap: 8,
                      marginTop: 8,
                    }}
                  >
                    <label className={styles.label}>
                      Scale ({live2dScale.toFixed(2)}x)
                      <input
                        type="range"
                        min={0.5}
                        max={2}
                        step={0.05}
                        value={live2dScale}
                        onChange={(e) => setLive2dScale(Number(e.target.value))}
                      />
                    </label>
                    <label className={styles.label}>
                      Offset X ({live2dOffsetX}%)
                      <input
                        type="range"
                        min={-40}
                        max={40}
                        step={1}
                        value={live2dOffsetX}
                        onChange={(e) => setLive2dOffsetX(Number(e.target.value))}
                      />
                    </label>
                    <label className={styles.label}>
                      Offset Y ({live2dOffsetY}%)
                      <input
                        type="range"
                        min={-40}
                        max={40}
                        step={1}
                        value={live2dOffsetY}
                        onChange={(e) => setLive2dOffsetY(Number(e.target.value))}
                      />
                    </label>
                  </div>
                )}
              </div>

              <div className={styles.field}>
                <label className={styles.label}>
                  Emotions & Expressions
                  <button className={styles.resetLink} onClick={handleResetEmotions}>
                    Reset to defaults
                  </button>
                </label>
                <div className={styles.emotionImageList}>
                  {emotions.map((e) => (
                    <div key={e} className={styles.emotionImageRow}>
                      <div className={styles.emotionImageHeader}>
                        <span className={styles.emotionTag}>
                          {e}
                          <button
                            className={styles.emotionRemove}
                            onClick={() => handleRemoveEmotion(e)}
                          >
                            <Trash2 size={10} />
                          </button>
                        </span>
                        {emotionImages[e] &&
                          (/\.(mp4|webm|mov|ogg)(\?|$)/i.test(emotionImages[e]) ? (
                            <video
                              src={emotionImages[e]}
                              className={styles.emotionThumb}
                              autoPlay
                              loop
                              muted
                              playsInline
                            />
                          ) : (
                            <img src={emotionImages[e]} alt={e} className={styles.emotionThumb} />
                          ))}
                      </div>
                      <div className={styles.uploadRow}>
                        <input
                          className={styles.input}
                          value={emotionImages[e] || ''}
                          onChange={(ev) => updateEmotionImage(e, ev.target.value)}
                          placeholder={`Image/Video URL for "${e}" (optional)`}
                        />
                        <button
                          type="button"
                          className={styles.addBtn}
                          onClick={() =>
                            setMediaPickerTarget({
                              title: `Choose media for "${e}"`,
                              accept: 'all',
                              currentUrl: emotionImages[e] || '',
                              onPick: (url) => updateEmotionImage(e, url),
                            })
                          }
                        >
                          <Images size={13} /> Pick
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <div className={styles.emotionAdd}>
                  <input
                    className={styles.input}
                    value={newEmotion}
                    onChange={(e) => setNewEmotion(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleAddEmotion()}
                    placeholder="Add emotion..."
                  />
                  <button className={styles.addBtn} onClick={handleAddEmotion}>
                    <Plus size={14} />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        <div className={styles.panelFooter}>
          <button className={styles.cancelBtn} onClick={() => void openHistory()}>
            History
          </button>
          <div style={{ flex: 1 }} />
          <button className={styles.cancelBtn} onClick={onClose}>
            Back
          </button>
          <button className={styles.saveBtn} onClick={handleSave}>
            Save
          </button>
        </div>

        {historyOpen && (
          <div
            className={styles.historyOverlay}
            onClick={(e) => {
              e.stopPropagation();
              setHistoryOpen(false);
            }}
          >
            <div className={styles.historyPanel} onClick={(e) => e.stopPropagation()}>
              <div className={styles.panelHeader}>
                <span className={styles.panelTitle}>History</span>
                <button className={styles.closeBtn} onClick={() => setHistoryOpen(false)}>
                  <X size={16} />
                </button>
              </div>
              <div className={styles.historyList}>
                {historyLoading ? (
                  <div className={styles.emptyList}>Loading…</div>
                ) : history.length === 0 ? (
                  <div className={styles.emptyList}>No saved versions yet.</div>
                ) : (
                  history.map((entry, index) => (
                    <div key={entry.id} className={styles.historyItem}>
                      <div className={styles.historyInfo}>
                        <div className={styles.historyVersion}>
                          v{entry.version}
                          <span className={styles.historySource}>
                            {HISTORY_SOURCE_LABELS[entry.source]}
                          </span>
                          {index === 0 && entry.source !== 'delete' && (
                            <span className={styles.historyCurrent}>Current</span>
                          )}
                        </div>
                        <div className={styles.historyTime}>
                          {new Date(entry.timestamp).toLocaleString()} ·{' '}
                          {entry.character.character_name}
                        </div>
                      </div>
                      <button
                        className={styles.historyRestore}
                        onClick={() => onSave(entry.character)}
                      >
                        Restore
                      </button>
                    </div>
                  ))
                )}
              </div>
              <div className={styles.panelFooter}>
                <button className={styles.cancelBtn} onClick={() => setHistoryOpen(false)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        )}
        <MediaPickerModal
          open={mediaPickerTarget !== null}
          title={mediaPickerTarget?.title}
          accept={mediaPickerTarget?.accept}
          currentUrl={mediaPickerTarget?.currentUrl}
          onSelect={(url) => mediaPickerTarget?.onPick(url)}
          onClose={() => setMediaPickerTarget(null)}
        />
      </div>
    </div>
  );
};

export default CharacterPanel;
