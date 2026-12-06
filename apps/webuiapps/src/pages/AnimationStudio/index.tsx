import React, { useCallback, useEffect, useRef, useState } from 'react';
import { initVibeApp, AppLifecycle } from '@gui/vibe-container';
import { reportLifecycle } from '@/lib';
import { Loader2, Play, RefreshCw, Square, Upload, Wand2, Save } from 'lucide-react';
import {
  getDefaultImageGenConfig,
  loadImageGenConfig,
  type ImageGenConfig,
} from '@/lib/imageGenClient';
import {
  cancelServerJob,
  fetchActiveJob,
  followServerJob,
  listServerJobs,
  startVideoJob,
} from '@/lib/serverJobsClient';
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
  const [videoName, setVideoName] = useState<string | null>(null);
  const activeJobIdRef = useRef<string | null>(null);
  const detachRef = useRef<AbortController | null>(null);

  const attachToVideoJob = useCallback(async (jobId: string) => {
    if (activeJobIdRef.current === jobId) return;
    detachRef.current?.abort();
    const detach = new AbortController();
    detachRef.current = detach;
    activeJobIdRef.current = jobId;
    setBusy(true);
    setError(null);
    setStatus('Rendering with MiniMax H3 (a few minutes)…');
    try {
      const done = await followServerJob(
        jobId,
        {
          onStatus: (stage) => setStatus(stage),
        },
        detach.signal,
      );
      if (done.status === 'done' && done.result) {
        const res = done.result as { src?: string; filename?: string; emotion?: string };
        if (res.src) setVideoUrl(res.src);
        if (res.filename) setVideoName(res.filename);
        if (res.emotion) setEmotion(res.emotion);
        setStatus('Ready (saved on server)');
      } else if (done.status === 'cancelled') {
        setStatus('Cancelled');
      } else if (done.status === 'error') {
        setError(done.error || 'Video generation failed.');
        setStatus('');
      }
    } catch (err) {
      if (!detach.signal.aborted) {
        setError(err instanceof Error ? err.message : String(err));
        setStatus('');
      }
    } finally {
      if (activeJobIdRef.current === jobId) {
        activeJobIdRef.current = null;
        setBusy(false);
      }
    }
  }, []);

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

    void (async () => {
      const active = await fetchActiveJob({ kind: 'video' });
      if (active && active.status === 'running') {
        void attachToVideoJob(active.id);
        return;
      }
      const recent = await listServerJobs({ kind: 'video', status: 'done' });
      const latest = recent[0];
      const res = latest?.result as { src?: string; filename?: string; emotion?: string } | null;
      if (res?.src) {
        setVideoUrl(res.src);
        if (res.filename) setVideoName(res.filename);
        if (res.emotion) setEmotion(res.emotion);
        setStatus('Loaded latest rendered video');
      }
    })();

    return () => {
      // Detach SSE listener without cancelling the background H3 render
      detachRef.current?.abort();
    };
  }, [attachToVideoJob]);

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
    setVideoName(null);
    setStatus('Submitting background H3 job…');
    try {
      const collection = loadCharacterCollectionSync() ?? DEFAULT_COLLECTION;
      const active = collection.items[collection.activeId];
      const { jobId } = await startVideoJob({
        sessionPath: getSessionPath(),
        characterId: active?.id,
        imageUrl,
        prompt,
        seconds,
        emotion,
        config,
      });
      await attachToVideoJob(jobId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStatus('');
      setBusy(false);
    }
  }, [imageUrl, config, prompt, seconds, emotion, attachToVideoJob]);

  const handleCancel = useCallback(() => {
    const id = activeJobIdRef.current;
    if (id) void cancelServerJob(id);
    detachRef.current?.abort();
    activeJobIdRef.current = null;
    setBusy(false);
    setStatus('Cancelled');
  }, []);

  const handleSaveVideo = useCallback(async () => {
    if (!videoUrl) return;
    try {
      const collection = loadCharacterCollectionSync() ?? DEFAULT_COLLECTION;
      const active = collection.items[collection.activeId];

      // Map the already-persisted server video URL to the selected emotion on the active character.
      if (active) {
        const meta = active.character_meta_info ?? {};
        const videos = { ...(meta.emotion_videos ?? {}) };
        videos[emotion] = [
          videoUrl,
          ...(videos[emotion] ?? []).filter((u) => u !== videoUrl),
        ].slice(0, 3);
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
        setStatus(`Saved to ${videoUrl}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [videoUrl, emotion]);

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
