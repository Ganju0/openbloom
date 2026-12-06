import React, { useCallback, useEffect, useRef, useState } from 'react';
import { initVibeApp, AppLifecycle } from '@gui/vibe-container';
import {
  createAppFileApi,
  generateId,
  reportLifecycle,
  useAgentActionListener,
  type CharacterAppAction,
} from '@/lib';
import {
  getDefaultImageGenConfig,
  loadImageGenConfig,
  type ImageGenConfig,
} from '@/lib/imageGenClient';
import {
  cancelServerJob,
  fetchActiveJob,
  followServerJob,
  startImageJob,
} from '@/lib/serverJobsClient';
import { loadConfig } from '@/lib/llmClient';
import * as idb from '@/lib/diskStorage';
import { getSessionPath } from '@/lib/sessionPath';
import { dispatchAgentAction } from '@/lib/vibeContainerMock';
import type { LLMConfig } from '@/lib/llmModels';
import {
  Sparkles,
  Wand2,
  ImagePlus,
  Monitor,
  FolderPlus,
  Upload,
  Loader2,
  Trash2,
} from 'lucide-react';
import styles from './index.module.scss';

const APP_ID = 16;
const APP_NAME = 'imagestudio';
const IMAGES_DIR = '/images';

const studioApi = createAppFileApi(APP_NAME);
const albumApi = createAppFileApi('album');

interface StudioImage {
  id: string;
  prompt: string;
  src: string;
  createdAt: number;
}

type Tab = 'generate' | 'card';

const ImageStudio: React.FC = () => {
  const [tab, setTab] = useState<Tab>('generate');
  const [prompt, setPrompt] = useState('');
  const [images, setImages] = useState<StudioImage[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [imageCfg, setImageCfg] = useState<ImageGenConfig | null>(null);
  const [llmCfg, setLlmCfg] = useState<LLMConfig | null>(null);

  const [cardImage, setCardImage] = useState<string | null>(null);
  const [cardBusy, setCardBusy] = useState(false);
  const [cardError, setCardError] = useState<string | null>(null);
  const activeJobIdRef = useRef<string | null>(null);
  const detachRef = useRef<AbortController | null>(null);

  const refreshGallery = useCallback(async () => {
    try {
      const nodes = await studioApi.listFiles(IMAGES_DIR);
      const files = nodes.filter((n) => n.type === 'file');
      const entries = await Promise.all(
        files.map(async (node) => {
          try {
            const res = await studioApi.readFile(node.path);
            const raw = res.content;
            const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
            const o = obj as Partial<StudioImage>;
            if (typeof o?.id === 'string' && typeof o?.src === 'string') {
              return {
                id: o.id,
                prompt: o.prompt || '',
                src: o.src,
                createdAt: o.createdAt || 0,
              } as StudioImage;
            }
          } catch {
            // skip unreadable entry
          }
          return null;
        }),
      );
      setImages(
        entries
          .filter((e): e is StudioImage => e !== null)
          .sort((a, b) => b.createdAt - a.createdAt),
      );
    } catch {
      // gallery is best-effort
    }
  }, []);

  const attachToImageJob = useCallback(
    async (jobId: string) => {
      if (activeJobIdRef.current === jobId) return;
      detachRef.current?.abort();
      const detach = new AbortController();
      detachRef.current = detach;
      activeJobIdRef.current = jobId;
      setBusy(true);
      setError(null);
      setStatus('Generating…');
      try {
        const done = await followServerJob(
          jobId,
          {
            onStatus: (stage) => setStatus(stage),
          },
          detach.signal,
        );
        if (done.status === 'done') {
          const entry = done.result?.entry as StudioImage | undefined;
          if (entry) {
            setImages((prev) => [entry, ...prev.filter((i) => i.id !== entry.id)]);
            window.dispatchEvent(new CustomEvent('openroom-gallery-updated'));
          } else {
            await refreshGallery();
          }
          setStatus('Image generated.');
        } else if (done.status === 'cancelled') {
          setStatus('Cancelled');
        } else if (done.status === 'error') {
          setError(done.error || 'Image generation failed.');
          setStatus('');
        }
      } catch (e) {
        if (!detach.signal.aborted) {
          setError(e instanceof Error ? e.message : String(e));
          setStatus('');
        }
      } finally {
        if (activeJobIdRef.current === jobId) {
          activeJobIdRef.current = null;
          setBusy(false);
        }
      }
    },
    [refreshGallery],
  );

  useEffect(() => {
    (async () => {
      const cfg = (await loadImageGenConfig()) ?? {
        ...getDefaultImageGenConfig('comfyui'),
        apiKey: '',
      };
      setImageCfg(cfg);
      setLlmCfg(await loadConfig());
      await refreshGallery();
      const active = await fetchActiveJob({ kind: 'image', sessionPath: getSessionPath() });
      if (active && active.status === 'running') {
        void attachToImageJob(active.id);
      }
    })();
    return () => {
      detachRef.current?.abort();
    };
  }, [refreshGallery, attachToImageJob]);

  // Live refresh when the chat agent generates an image elsewhere.
  useEffect(() => {
    const handler = () => {
      void refreshGallery();
    };
    window.addEventListener('openroom-gallery-updated', handler);
    return () => window.removeEventListener('openroom-gallery-updated', handler);
  }, [refreshGallery]);

  useEffect(() => {
    const init = async () => {
      try {
        reportLifecycle(AppLifecycle.LOADING);
        const manager = await initVibeApp({
          id: APP_ID,
          url: window.location.href,
          type: 'page',
          name: 'Image Studio',
          windowStyle: { width: 960, height: 720 },
        });
        manager.handshake({
          id: APP_ID,
          url: window.location.href,
          type: 'page',
          name: 'Image Studio',
          windowStyle: { width: 960, height: 720 },
        });
        reportLifecycle(AppLifecycle.DOM_READY);
        reportLifecycle(AppLifecycle.LOADED);
        manager.ready();
      } catch (e) {
        reportLifecycle(AppLifecycle.ERROR, String(e));
      }
    };
    init();
    return () => {
      reportLifecycle(AppLifecycle.UNLOADING);
      reportLifecycle(AppLifecycle.DESTROYED);
    };
  }, []);

  const handleAgentAction = useCallback(
    async (action: CharacterAppAction): Promise<string> => {
      if (action.action_type === 'REFRESH') {
        await refreshGallery();
        return 'success';
      }
      return `error: unknown action_type ${action.action_type}`;
    },
    [refreshGallery],
  );
  useAgentActionListener(APP_ID, handleAgentAction);

  const handleGenerate = useCallback(async () => {
    if (!prompt.trim() || busy) return;
    if (!imageCfg) {
      setError('Image generator is not configured.');
      return;
    }
    setBusy(true);
    setError(null);
    setStatus('Submitting…');
    try {
      const { jobId } = await startImageJob({
        sessionPath: getSessionPath(),
        prompt: prompt.trim(),
        config: imageCfg,
        imageId: generateId(),
        subdir: 'imagestudio/data/images',
      });
      await attachToImageJob(jobId);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus('');
      setBusy(false);
    }
  }, [prompt, busy, imageCfg, attachToImageJob]);

  const handleCancelJob = useCallback(() => {
    const id = activeJobIdRef.current;
    if (id) void cancelServerJob(id);
  }, []);

  const persistImageSrc = useCallback(async (entry: StudioImage): Promise<string> => {
    if (!entry.src.startsWith('data:')) return entry.src;
    const match = /^data:([^;]+);base64,(.*)$/s.exec(entry.src);
    if (!match) return entry.src;
    const mimeType = match[1];
    const base64 = match[2];
    const ext = mimeType.includes('jpeg') ? 'jpg' : mimeType.includes('webp') ? 'webp' : 'png';
    const fileName = `${entry.id}.${ext}`;
    await idb.putBinaryFile(`apps/imagestudio/data/images/${fileName}`, base64, mimeType);
    const session = getSessionPath();
    const full = session
      ? `${session}/apps/imagestudio/data/images/${fileName}`
      : `apps/imagestudio/data/images/${fileName}`;
    const src = `/api/session-data?path=${encodeURIComponent(full)}`;
    await studioApi.writeFile(`${IMAGES_DIR}/${entry.id}.json`, { ...entry, src });
    setImages((prev) => prev.map((i) => (i.id === entry.id ? { ...i, src } : i)));
    return src;
  }, []);

  const handleWallpaper = useCallback(
    async (entry: StudioImage) => {
      try {
        const src = await persistImageSrc(entry);
        await dispatchAgentAction({
          app_id: 1,
          action_type: 'SET_WALLPAPER',
          params: { wallpaper_url: src },
        });
        setStatus('Wallpaper set.');
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [persistImageSrc],
  );

  const handleSendToAlbum = useCallback(
    async (entry: StudioImage) => {
      try {
        const src = await persistImageSrc(entry);
        await albumApi.writeFile(`/images/${entry.id}.json`, {
          id: entry.id,
          src,
          createdAt: entry.createdAt,
        });
        setStatus('Sent to Album.');
        window.dispatchEvent(new CustomEvent('openroom-gallery-updated'));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [persistImageSrc],
  );

  const handleDelete = useCallback(async (entry: StudioImage) => {
    try {
      await studioApi.deleteFile(`${IMAGES_DIR}/${entry.id}.json`);
      setImages((prev) => prev.filter((i) => i.id !== entry.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const handleCardFile = useCallback((file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setCardImage(String(reader.result || ''));
      setCardError(null);
    };
    reader.readAsDataURL(file);
  }, []);

  const handleDescribe = useCallback(async () => {
    if (!cardImage || cardBusy) return;
    if (!llmCfg) {
      setCardError('Configure an LLM in Settings first.');
      return;
    }
    if (llmCfg.provider === 'anthropic' || llmCfg.provider === 'minimax') {
      setCardError('The vision helper currently supports OpenAI-compatible providers.');
      return;
    }
    setCardBusy(true);
    setCardError(null);
    try {
      const base = llmCfg.baseUrl.replace(/\/+$/, '');
      const target = /\/v\d+$/.test(base)
        ? `${base}/chat/completions`
        : `${base}/v1/chat/completions`;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-LLM-Target-URL': target,
      };
      if (llmCfg.apiKey?.trim()) headers.Authorization = `Bearer ${llmCfg.apiKey}`;

      const res = await fetch('/api/llm-proxy', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: llmCfg.model,
          max_tokens: 700,
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: 'You are helping build a character card. Look at the attached image and write one detailed text-to-image prompt that reproduces this character: appearance, clothing, expression, pose, lighting and art style. Return only the prompt, no commentary.',
                },
                { type: 'image_url', image_url: { url: cardImage } },
              ],
            },
          ],
        }),
      });
      if (!res.ok) throw new Error(`LLM error ${res.status}: ${await res.text()}`);
      const data = await res.json();
      const content = data.choices?.[0]?.message?.content;
      const text =
        typeof content === 'string'
          ? content
          : Array.isArray(content)
            ? content.map((p: { text?: string }) => p?.text || '').join('')
            : '';
      if (!text.trim()) throw new Error('The model returned no text.');
      setPrompt(text.trim());
      setTab('generate');
      setStatus('Prompt generated from image.');
    } catch (e) {
      setCardError(e instanceof Error ? e.message : String(e));
    } finally {
      setCardBusy(false);
    }
  }, [cardImage, cardBusy, llmCfg]);

  return (
    <div className={styles.studio}>
      <header className={styles.header}>
        <div className={styles.titleRow}>
          <Sparkles size={18} />
          <h1 className={styles.title}>Image Studio</h1>
        </div>
        <div className={styles.tabs}>
          <button
            className={`${styles.tab} ${tab === 'generate' ? styles.tabActive : ''}`}
            onClick={() => setTab('generate')}
            data-testid="studio-tab-generate"
          >
            <ImagePlus size={14} /> Generate
          </button>
          <button
            className={`${styles.tab} ${tab === 'card' ? styles.tabActive : ''}`}
            onClick={() => setTab('card')}
            data-testid="studio-tab-card"
          >
            <Wand2 size={14} /> Character Helper
          </button>
        </div>
      </header>

      {error && <div className={styles.error}>{error}</div>}
      {status && <div className={styles.status}>{status}</div>}

      {tab === 'generate' && (
        <div className={styles.panel}>
          <textarea
            className={styles.prompt}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Describe the image you want…"
            rows={3}
            data-testid="studio-prompt"
          />
          <div className={styles.row}>
            <button
              className={styles.primary}
              onClick={handleGenerate}
              disabled={busy || !prompt.trim()}
              data-testid="studio-generate"
            >
              {busy ? <Loader2 size={14} className={styles.spin} /> : <Sparkles size={14} />}
              {busy ? 'Generating…' : 'Generate'}
            </button>
            {busy && (
              <button
                className={styles.secondary}
                onClick={handleCancelJob}
                data-testid="studio-cancel"
              >
                Cancel
              </button>
            )}
            <span className={styles.hint}>Local ComfyUI · Krea 2</span>
          </div>

          <div className={styles.gallery}>
            {images.length === 0 && <div className={styles.empty}>No images yet.</div>}
            {images.map((img) => (
              <figure key={img.id} className={styles.card}>
                <img
                  src={img.src}
                  alt={img.prompt}
                  className={styles.thumb}
                  data-testid="studio-image"
                />
                <figcaption className={styles.meta}>
                  <span className={styles.promptText} title={img.prompt}>
                    {img.prompt || 'Untitled'}
                  </span>
                  <div className={styles.cardActions}>
                    <button
                      title="Set as wallpaper"
                      onClick={() => handleWallpaper(img)}
                      data-testid="studio-wallpaper"
                    >
                      <Monitor size={14} />
                    </button>
                    <button
                      title="Send to Album"
                      onClick={() => handleSendToAlbum(img)}
                      data-testid="studio-album"
                    >
                      <FolderPlus size={14} />
                    </button>
                    <button
                      title="Delete"
                      onClick={() => handleDelete(img)}
                      data-testid="studio-delete"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </figcaption>
              </figure>
            ))}
          </div>

          <p className={styles.note}>
            Video generation and image-to-image editing are not wired yet; this app currently does
            text-to-image plus the character-card prompt helper.
          </p>
        </div>
      )}

      {tab === 'card' && (
        <div className={styles.panel}>
          <p className={styles.hint}>
            Upload a character image. The configured LLM (vision-capable) describes it as a
            text-to-image prompt you can generate from.
          </p>
          <label className={styles.upload}>
            <Upload size={16} />
            <span>Choose image</span>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => handleCardFile(e.target.files?.[0])}
              data-testid="studio-card-input"
            />
          </label>
          {cardImage && <img src={cardImage} alt="character" className={styles.preview} />}
          {cardError && <div className={styles.error}>{cardError}</div>}
          <div className={styles.row}>
            <button
              className={styles.primary}
              onClick={handleDescribe}
              disabled={!cardImage || cardBusy}
              data-testid="studio-describe"
            >
              {cardBusy ? <Loader2 size={14} className={styles.spin} /> : <Wand2 size={14} />}
              {cardBusy ? 'Describing…' : 'Describe with LLM'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default ImageStudio;
