import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Upload, Image as ImageIcon, Film, Link2, Loader2 } from 'lucide-react';
import { createAppFileApi, generateId } from '@/lib';
import { saveCharacterImage } from '@/lib/characterImport';
import { loadCharacterCollectionSync } from '@/lib/characterManager';
import * as idb from '@/lib/diskStorage';
import { getSessionPath } from '@/lib/sessionPath';
import styles from './index.module.scss';

export interface MediaPickerItem {
  id: string;
  src: string;
  prompt?: string;
  createdAt: number;
  isVideo: boolean;
  characterId?: string;
  sessionPath?: string;
}

export interface MediaPickerModalProps {
  open: boolean;
  title?: string;
  accept?: 'image' | 'video' | 'all';
  currentUrl?: string;
  onSelect: (url: string) => void;
  onClose: () => void;
}

const albumApi = createAppFileApi('album');
const studioApi = createAppFileApi('imagestudio');

function isVideoSrc(src: string, explicit?: boolean): boolean {
  if (explicit) return true;
  return /\.(mp4|webm|mov|ogg|m4v)(\?|#|$)/i.test(src) || src.startsWith('data:video/');
}

const MediaPickerModal: React.FC<MediaPickerModalProps> = ({
  open,
  title = 'Choose from Album or Upload',
  accept = 'all',
  currentUrl,
  onSelect,
  onClose,
}) => {
  const [items, setItems] = useState<MediaPickerItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'image' | 'video'>(
    accept === 'image' ? 'image' : accept === 'video' ? 'video' : 'all',
  );
  const [scope, setScope] = useState<'all' | 'current'>('all');
  const [urlDraft, setUrlDraft] = useState('');
  const [showUrlBar, setShowUrlBar] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setFilter(accept === 'image' ? 'image' : accept === 'video' ? 'video' : 'all');
  }, [accept, open]);

  const loadMedia = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const bySrc = new Map<string, MediaPickerItem>();
      const activeSess = getSessionPath() || '';
      const activeCharId = activeSess.split('/')[0] || '';

      const upsert = (entry: MediaPickerItem) => {
        if (!entry.src) return;
        const prev = bySrc.get(entry.src);
        bySrc.set(entry.src, {
          id: entry.id || prev?.id || entry.src,
          src: entry.src,
          prompt: entry.prompt || prev?.prompt || '',
          createdAt: Math.max(Number(entry.createdAt || 0), prev?.createdAt || 0),
          isVideo: isVideoSrc(entry.src, entry.isVideo || prev?.isVideo),
          characterId: entry.characterId || prev?.characterId,
          sessionPath: entry.sessionPath || prev?.sessionPath,
        });
      };

      const fetchCrossCharacter = async () => {
        try {
          const resp = await fetch('/api/media-library', { cache: 'no-store' });
          if (!resp.ok) return;
          const data = (await resp.json()) as { items?: MediaPickerItem[] };
          if (Array.isArray(data?.items)) {
            for (const entry of data.items) {
              upsert(entry);
            }
          }
        } catch {
          // fall back to current session scan
        }
      };

      const readDir = async (api: ReturnType<typeof createAppFileApi>) => {
        const files = await api.listFiles('/images').catch(() => []);
        const jsons = files.filter((f) => f.type === 'file' && f.name.endsWith('.json'));
        const loaded = await Promise.all(
          jsons.map(async (f) => {
            try {
              return (await api.readFile(`/images/${f.name}`)) as {
                id?: string;
                src?: string;
                prompt?: string;
                createdAt?: number;
                isVideo?: boolean;
              } | null;
            } catch {
              return null;
            }
          }),
        );
        for (const entry of loaded) {
          if (!entry?.src) continue;
          upsert({
            id: entry.id || entry.src,
            src: entry.src,
            prompt: entry.prompt || '',
            createdAt: Number(entry.createdAt || 0),
            isVideo: isVideoSrc(entry.src, entry.isVideo),
            characterId: activeCharId || undefined,
            sessionPath: activeSess || undefined,
          });
        }
      };

      await Promise.all([fetchCrossCharacter(), readDir(studioApi), readDir(albumApi)]);
      setItems(Array.from(bySrc.values()).sort((a, b) => b.createdAt - a.createdAt));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadMedia();
      setUrlDraft(currentUrl || '');
      setShowUrlBar(false);
    }
  }, [open, loadMedia, currentUrl]);

  const handleUploadFile = useCallback(
    async (file: File) => {
      setUploading(true);
      setError(null);
      try {
        const isVid = file.type.startsWith('video/') || /\.(mp4|webm|mov|ogg)$/i.test(file.name);
        let url: string;
        if (isVid) {
          const buf = await file.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let bin = '';
          const chunk = 0x8000;
          for (let i = 0; i < bytes.length; i += chunk) {
            bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
          }
          const base64 = btoa(bin);
          const id = generateId();
          const ext = file.name.split('.').pop()?.toLowerCase() || 'mp4';
          const fileName = `${id}.${ext}`;
          await idb.putBinaryFile(
            `apps/imagestudio/data/images/${fileName}`,
            base64,
            file.type || 'video/mp4',
          );
          const session = getSessionPath();
          const full = session
            ? `${session}/apps/imagestudio/data/images/${fileName}`
            : `apps/imagestudio/data/images/${fileName}`;
          url = `/api/session-data?path=${encodeURIComponent(full)}`;
          await albumApi
            .writeFile(`/images/${id}.json`, {
              id,
              src: url,
              createdAt: Date.now(),
              isVideo: true,
            })
            .catch(() => {});
        } else {
          url = await saveCharacterImage(file, 'character-assets', 'media');
          const id = generateId();
          await albumApi
            .writeFile(`/images/${id}.json`, {
              id,
              src: url,
              createdAt: Date.now(),
            })
            .catch(() => {});
        }
        window.dispatchEvent(new CustomEvent('openroom-gallery-updated'));
        onSelect(url);
        onClose();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setUploading(false);
      }
    },
    [onSelect, onClose],
  );

  const activeCharId = (getSessionPath() || '').split('/')[0] || '';
  const charNameById = useMemo(() => {
    const col = loadCharacterCollectionSync();
    const map = new Map<string, string>();
    if (col?.items) {
      for (const c of Object.values(col.items)) {
        map.set(c.id, c.character_name);
      }
    }
    return map;
  }, [open]);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (
        scope === 'current' &&
        activeCharId &&
        item.characterId &&
        item.characterId !== activeCharId
      ) {
        return false;
      }
      if (filter === 'image') return !item.isVideo;
      if (filter === 'video') return item.isVideo;
      return true;
    });
  }, [items, filter, scope, activeCharId]);

  if (!open) return null;

  const acceptAttr =
    accept === 'image' ? 'image/*' : accept === 'video' ? 'video/*' : 'image/*,video/*';

  return (
    <div
      className={styles.overlay}
      onClick={onClose}
      data-testid="media-picker-modal"
      data-chat-modal="true"
    >
      <div
        className={`${styles.modal} ${dragOver ? styles.modalDragOver : ''}`}
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const file = e.dataTransfer.files?.[0];
          if (file) void handleUploadFile(file);
        }}
      >
        <div className={styles.header}>
          <span className={styles.title}>{title}</span>
          <div className={styles.headerActions}>
            <button
              type="button"
              className={styles.uploadBtn}
              onClick={() => uploadInputRef.current?.click()}
              disabled={uploading}
              data-testid="media-picker-upload"
            >
              {uploading ? <Loader2 size={14} className={styles.spin} /> : <Upload size={14} />}
              {uploading ? 'Uploading…' : 'Upload'}
            </button>
            <input
              ref={uploadInputRef}
              type="file"
              accept={acceptAttr}
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleUploadFile(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className={styles.closeBtn}
              onClick={onClose}
              aria-label="Close media picker"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className={styles.toolbar}>
          <div className={styles.filterTabs}>
            {(
              [
                { id: 'all', label: 'All Characters' },
                { id: 'current', label: 'This Character' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`${styles.filterTab} ${scope === tab.id ? styles.filterTabActive : ''}`}
                onClick={() => setScope(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {accept === 'all' && (
            <div className={styles.filterTabs}>
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'image', label: 'Images' },
                  { id: 'video', label: 'Videos' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  className={`${styles.filterTab} ${filter === tab.id ? styles.filterTabActive : ''}`}
                  onClick={() => setFilter(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
          <div style={{ flex: 1 }} />
          <button
            type="button"
            className={styles.urlToggleBtn}
            onClick={() => setShowUrlBar((v) => !v)}
          >
            <Link2 size={13} /> {showUrlBar ? 'Hide URL' : 'Paste URL'}
          </button>
        </div>

        {showUrlBar && (
          <div className={styles.urlBar}>
            <input
              className={styles.urlInput}
              value={urlDraft}
              onChange={(e) => setUrlDraft(e.target.value)}
              placeholder="https://... or /api/session-data?path=..."
              onKeyDown={(e) => {
                if (e.key === 'Enter' && urlDraft.trim()) {
                  onSelect(urlDraft.trim());
                  onClose();
                }
              }}
            />
            <button
              type="button"
              className={styles.uploadBtn}
              disabled={!urlDraft.trim()}
              onClick={() => {
                if (urlDraft.trim()) {
                  onSelect(urlDraft.trim());
                  onClose();
                }
              }}
            >
              Use URL
            </button>
          </div>
        )}

        {error && <div className={styles.error}>{error}</div>}

        <div className={styles.gridWrap}>
          {loading ? (
            <div className={styles.empty}>
              <Loader2 size={18} className={styles.spin} /> Loading Album…
            </div>
          ) : filteredItems.length === 0 ? (
            <div className={styles.empty}>
              <p>No {filter === 'video' ? 'videos' : 'media'} in your Album yet.</p>
              <button
                type="button"
                className={styles.uploadBtn}
                onClick={() => uploadInputRef.current?.click()}
              >
                <Upload size={14} /> Upload from device
              </button>
            </div>
          ) : (
            <div className={styles.grid} data-testid="media-picker-grid">
              {filteredItems.map((item) => {
                const isSelected = currentUrl === item.src;
                return (
                  <button
                    key={item.src}
                    type="button"
                    className={`${styles.card} ${isSelected ? styles.cardSelected : ''}`}
                    onClick={() => {
                      onSelect(item.src);
                      onClose();
                    }}
                    title={item.prompt || item.id}
                    data-testid={`media-picker-item-${item.id}`}
                  >
                    <div className={styles.thumbWrap}>
                      {item.isVideo ? (
                        <video
                          src={item.src}
                          className={styles.thumb}
                          autoPlay
                          loop
                          muted
                          playsInline
                        />
                      ) : (
                        <img src={item.src} alt={item.prompt || item.id} className={styles.thumb} />
                      )}
                      <span className={styles.kindBadge}>
                        {item.isVideo ? <Film size={11} /> : <ImageIcon size={11} />}
                        {item.characterId && (
                          <span style={{ marginLeft: 4, fontSize: 10 }}>
                            {charNameById.get(item.characterId) || item.characterId}
                          </span>
                        )}
                      </span>
                    </div>
                    {item.prompt && <span className={styles.caption}>{item.prompt}</span>}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default MediaPickerModal;
