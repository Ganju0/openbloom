import React, { useCallback, useEffect, useRef, useState } from 'react';
import { initVibeApp, AppLifecycle } from '@gui/vibe-container';
import { reportLifecycle } from '@/lib';
import { Loader2, Play, RefreshCw, Square, Upload, Wand2, Save } from 'lucide-react';
import {
  getDefaultImageGenConfig,
  loadImageGenConfig,
  type ImageGenConfig,
} from '@/lib/imageGenClient';
import { generateH3Video } from '@/lib/videoGenClient';
import {
  DEFAULT_COLLECTION,
  getActiveCharacter,
  loadCharacterCollectionSync,
  saveCharacterCollection,
} from '@/lib/characterManager';
import { getSessionPath } from '@/lib/sessionPath';
import styles from './index.module.scss';

const APP_ID = 17;

const EMOTIONS: Array<{ id: string; label: string; prompt: string }> = [
  {
    id: 'happy',
    label: 'Happy',
    prompt:
      'She breaks into a warm, genuine smile, eyes brightening, a soft laugh; her chest rises and she tilts her head slightly. Gentle idle motion, seamless loop, same scene and lighting.',
  },
  {
    id: 'shy',
    label: 'Shy',
    prompt:
      'She looks away shyly, cheeks warming, fingers fidgeting with her sleeve; a small, hesitant smile. Subtle idle motion, seamless loop, same scene and lighting.',
  },
  {
    id: 'peaceful',
    label: 'Peaceful',
    prompt:
      'She breathes calmly, eyes half-closed, a serene expression; steam drifts slowly past her. Very subtle idle motion, seamless loop, same scene and lighting.',
  },
  {
    id: 'depressing',
    label: 'Sad',
    prompt:
      'Her expression falls, shoulders drop, gaze distant; a slow exhale. Melancholic idle motion, seamless loop, same scene and lighting.',
  },
  {
    id: 'angry',
    label: 'Angry',
    prompt:
      'Her jaw tightens, brows lower, she crosses her arms; a sharp exhale. Tense idle motion, seamless loop, same scene and lighting.',
  },
];

const AnimationStudio: React.FC = () => {
  const initialCharacter = getActiveCharacter(
    loadCharacterCollectionSync() ?? {
      activeId: 'aoi',
      items: {},
    },
  );
  const [imageUrl, setImageUrl] = useState(
    () => initialCharacter?.character_meta_info?.base_image_url || '',
  );
  const [prompt, setPrompt] = useState(EMOTIONS[0].prompt);
  const [emotion, setEmotion] = useState(EMOTIONS[0].id);
  const [seconds, setSeconds] = useState(4);
  const [config, setConfig] = useState<ImageGenConfig>(() => getDefaultImageGenConfig('comfyui'));
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoBase64, setVideoBase64] = useState<string | null>(null);
  const [videoName, setVideoName] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  useEffect(() => {
    reportLifecycle(AppLifecycle.READY);
    const info = {
      id: APP_ID,
      url: window.location.href,
      type: 'page' as const,
      name: 'Animation Studio',
      windowStyle: { width: 980, height: 720 },
    };
    void (async () => {
      try {
        const manager = await initVibeApp(info);
        manager?.handshake?.(info);
      } catch {
        // standalone/preview context
      }
    })();
    loadImageGenConfig()
      .then((cfg) => {
        if (cfg?.provider === 'comfyui') setConfig(cfg);
      })
      .catch(() => {});
    return () => {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
      abortRef.current?.abort();
    };
  }, []);

  const pickEmotion = useCallback((id: string) => {
    const e = EMOTIONS.find((x) => x.id === id);
    if (!e) return;
    setEmotion(id);
    setPrompt(e.prompt);
  }, []);

  const handleSourceFile = useCallback((file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setImageUrl(String(reader.result || ''));
    reader.readAsDataURL(file);
  }, []);

  const handleGenerate = useCallback(async () => {
    if (!imageUrl.trim()) {
      setError('Set a source image or choose a character with an avatar.');
      return;
    }
    if (config.provider !== 'comfyui') {
      setError('H3 video runs on the local ComfyUI provider.');
      return;
    }
    setBusy(true);
    setError(null);
    setStatus('Uploading source image…');
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      setVideoBase64(null);
      setVideoName(null);
      setStatus('Rendering with MiniMax H3 (a few minutes)…');
      const result = await generateH3Video({
        config,
        imageUrl,
        prompt,
        seconds,
        signal: controller.signal,
      });
      const bytes = Uint8Array.from(atob(result.base64), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: result.mimeType || 'video/mp4' });
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
      const url = URL.createObjectURL(blob);
      objectUrlRef.current = url;
      setVideoUrl(url);
      setVideoBase64(result.base64);
      setVideoName(result.filename);
      setStatus('Ready');
    } catch (err) {
      if (controller.signal.aborted) {
        setStatus('Cancelled');
      } else {
        setError(err instanceof Error ? err.message : String(err));
        setStatus('');
      }
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  }, [imageUrl, config, prompt, seconds]);

  const handleCancel = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const handleSaveVideo = useCallback(async () => {
    if (!videoBase64 || !videoName) return;
    try {
      const name = `h3-${Date.now()}.mp4`;
      const collection = loadCharacterCollectionSync() ?? DEFAULT_COLLECTION;
      const active = collection.items[collection.activeId];
      const session = getSessionPath();
      const path = active
        ? `_characters/${active.id}/apps/videos/${name}`
        : session
          ? `${session}/apps/videos/${name}`
          : `apps/videos/${name}`;
      const bytes = Uint8Array.from(atob(videoBase64), (c) => c.charCodeAt(0));
      const saveRes = await fetch(`/api/session-data?path=${encodeURIComponent(path)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'video/mp4' },
        body: bytes,
      });
      if (!saveRes.ok) throw new Error(`video save failed (${saveRes.status})`);
      const url = `/api/session-data?path=${encodeURIComponent(path)}`;

      // Map the clip to the selected emotion on the active character.
      if (active) {
        const meta = active.character_meta_info ?? {};
        const videos = { ...(meta.emotion_videos ?? {}) };
        videos[emotion] = [url, ...(videos[emotion] ?? [])].slice(0, 3);
        const updated = {
          ...collection,
          items: {
            ...collection.items,
            [active.id]: {
              ...active,
              character_meta_info: { ...meta, emotion_videos: videos },
            },
          },
        };
        await saveCharacterCollection(updated);
        window.dispatchEvent(new CustomEvent('openroom-character-changed', { detail: updated }));
        setStatus(`Saved and mapped to ${emotion} for ${active.character_name}`);
      } else {
        setStatus(`Saved to ${url}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [videoBase64, videoName, emotion]);

  return (
    <div className={styles.app}>
      <div className={styles.stage}>
        <div className={styles.stageInner}>
          {videoUrl ? (
            <video
              key={videoUrl}
              src={videoUrl}
              className={styles.media}
              controls
              autoPlay
              loop
              muted
              playsInline
            />
          ) : imageUrl ? (
            <img src={imageUrl} alt="Source" className={styles.media} />
          ) : (
            <div className={styles.empty}>Choose a source image</div>
          )}
          <div className={styles.sourceBar}>
            <label className={styles.fileBtn}>
              <Upload size={13} /> Source image
              <input
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={(e) => handleSourceFile(e.target.files?.[0])}
              />
            </label>
            <input
              className={styles.urlInput}
              value={imageUrl.startsWith('data:') ? '' : imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="or paste an image URL"
              data-testid="animation-source"
            />
            <button
              className={styles.smallBtn}
              onClick={() => {
                const c = getActiveCharacter(
                  loadCharacterCollectionSync() ?? { activeId: '', items: {} },
                );
                if (c?.character_meta_info?.base_image_url) {
                  setImageUrl(c.character_meta_info.base_image_url);
                }
              }}
              title="Use the active character avatar"
            >
              Use character
            </button>
          </div>
        </div>
      </div>

      <div className={styles.controls}>
        <div className={styles.title}>Animation Studio</div>
        <div className={styles.subtitle}>MiniMax H3 · first = last frame · turbo</div>

        <div className={styles.emotionGrid}>
          {EMOTIONS.map((e) => (
            <button
              key={e.id}
              className={`${styles.emotionBtn} ${emotion === e.id ? styles.emotionActive : ''}`}
              onClick={() => pickEmotion(e.id)}
              data-testid={`emotion-${e.id}`}
            >
              {e.label}
            </button>
          ))}
        </div>

        <label className={styles.label}>Prompt</label>
        <textarea
          className={styles.prompt}
          rows={7}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          data-testid="animation-prompt"
        />

        <div className={styles.row}>
          <label className={styles.label}>Seconds</label>
          <input
            className={styles.number}
            type="number"
            min={2}
            max={8}
            step={1}
            value={seconds}
            onChange={(e) => setSeconds(Number(e.target.value) || 4)}
          />
        </div>

        {error && <div className={styles.error}>{error}</div>}
        {status && <div className={styles.status}>{status}</div>}

        <div className={styles.actions}>
          {busy ? (
            <button
              className={styles.cancelBtn}
              onClick={handleCancel}
              data-testid="animation-cancel"
            >
              <Square size={14} /> Cancel
            </button>
          ) : (
            <button
              className={styles.primaryBtn}
              onClick={handleGenerate}
              data-testid="animation-generate"
            >
              {videoUrl ? <RefreshCw size={14} /> : <Wand2 size={14} />}
              {videoUrl ? 'Regenerate' : 'Generate video'}
            </button>
          )}
          {videoUrl && (
            <button
              className={styles.secondaryBtn}
              onClick={handleSaveVideo}
              data-testid="animation-save"
            >
              <Save size={14} /> Save
            </button>
          )}
          {videoUrl && (
            <a
              className={styles.secondaryBtn}
              href={videoUrl}
              download={videoName || 'animation.mp4'}
            >
              <Play size={14} /> Download
            </a>
          )}
        </div>
        {busy && (
          <div className={styles.working}>
            <Loader2 size={14} className={styles.spin} /> H3 is rendering…
          </div>
        )}
      </div>
    </div>
  );
};

export default AnimationStudio;
