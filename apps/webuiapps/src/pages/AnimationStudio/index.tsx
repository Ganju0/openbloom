import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { initVibeApp, AppLifecycle } from '@gui/vibe-container';
import {
  createAppFileApi,
  generateId,
  reportLifecycle,
  useAgentActionListener,
  type CharacterAppAction,
} from '@/lib';
import {
  Check,
  Film,
  Image as ImageIcon,
  Images,
  Loader2,
  Plus,
  Save,
  Sparkles,
  Square,
  Star,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  getDefaultImageGenConfig,
  loadImageGenConfig,
  type ImageGenConfig,
} from '@/lib/imageGenClient';
import {
  applyParamsToWorkflow,
  convertUiGraphToApiWorkflow,
  fetchComfyObjectInfo,
  fetchComfyServerWorkflow,
  fetchComfyServerWorkflows,
  isComfyApiWorkflow,
  isComfyUiWorkflow,
  runComfyApiWorkflow,
  uploadImageUrlToComfy,
  type ComfyApiWorkflow,
} from '@/lib/comfyWorkflows';
import {
  cancelServerJob,
  fetchActiveJob,
  followServerJob,
  startVideoJob,
} from '@/lib/serverJobsClient';
import {
  DEFAULT_COLLECTION,
  getActiveCharacter,
  getCharacterList,
  loadCharacterCollection,
  loadCharacterCollectionSync,
  saveCharacterCollection,
  type CharacterCollection,
  type CharacterConfig,
} from '@/lib/characterManager';
import * as idb from '@/lib/diskStorage';
import { getSessionPath } from '@/lib/sessionPath';
import MediaPickerModal from '@/components/MediaPickerModal';
import {
  ChromaKeyCanvas,
  DEFAULT_CHROMA_KEY,
  type ChromaKeySettings,
} from '@/components/KeyedVideoStage';
import styles from './index.module.scss';

const APP_ID = 17;
const albumApi = createAppFileApi('album');
const studioApi = createAppFileApi('imagestudio');

interface EmotionColumn {
  id: string;
  label: string;
  refImage: string;
  prompt: string;
  outputs: string[];
  selectedOutput: string;
}

const DEFAULT_EMOTION_PROMPTS: Record<string, { label: string; prompt: string }> = {
  idle: {
    label: 'Idle',
    prompt:
      'Subtle natural breathing, gentle hair sway, occasional soft blink, relaxed neutral posture. Seamless loop, locked camera, solid chroma green background (#00FF00).',
  },
  happy: {
    label: 'Happy',
    prompt:
      'Breaks into a warm, genuine smile, eyes brightening, soft laugh, slight head tilt. Seamless loop, locked camera, solid chroma green background (#00FF00).',
  },
  shy: {
    label: 'Shy',
    prompt:
      'Looks away shyly, cheeks warming, slight fidget, small hesitant smile. Seamless loop, locked camera, solid chroma green background (#00FF00).',
  },
  peaceful: {
    label: 'Peaceful',
    prompt:
      'Breathes calmly, eyes half-closed, serene relaxed expression. Subtle motion, seamless loop, locked camera, solid chroma green background (#00FF00).',
  },
  depressing: {
    label: 'Sad',
    prompt:
      'Expression softens with melancholy, shoulders drop slightly, slow exhale. Seamless loop, locked camera, solid chroma green background (#00FF00).',
  },
  angry: {
    label: 'Angry',
    prompt:
      'Brows knit, jaw tightens, sharp exhale, arms tense. Seamless loop, locked camera, solid chroma green background (#00FF00).',
  },
};

function buildColumnsForCharacter(char: CharacterConfig): EmotionColumn[] {
  const basePortrait = char.character_meta_info?.base_image_url || '';
  const videos = char.character_meta_info?.emotion_videos ?? {};
  const images = char.character_meta_info?.emotion_images ?? {};
  const orderedIds = Array.from(
    new Set([
      'idle',
      ...char.character_emotion_list.filter((e) => e !== 'default'),
      ...Object.keys(videos).filter((e) => e !== 'default'),
    ]),
  );

  return orderedIds.map((id) => {
    const preset = DEFAULT_EMOTION_PROMPTS[id];
    const existingList = [
      ...(videos[id] ?? []),
      ...(id === 'idle' ? (videos.default ?? []) : []),
      ...(images[id] ? [images[id]] : []),
    ].filter(Boolean);
    const uniqueOutputs = Array.from(new Set(existingList));
    return {
      id,
      label: preset?.label ?? id.charAt(0).toUpperCase() + id.slice(1),
      refImage: basePortrait,
      prompt:
        preset?.prompt ??
        `Expressive ${id} reaction animation, subtle loop, locked camera, solid chroma green background (#00FF00).`,
      outputs: uniqueOutputs,
      selectedOutput: uniqueOutputs[0] || '',
    };
  });
}

const AnimationStudio: React.FC = () => {
  const [collection, setCollection] = useState<CharacterCollection>(
    () => loadCharacterCollectionSync() ?? DEFAULT_COLLECTION,
  );
  const [selectedCharId, setSelectedCharId] = useState<string>(
    () => getActiveCharacter(loadCharacterCollectionSync() ?? DEFAULT_COLLECTION).id,
  );
  const activeChar = useMemo(
    () => collection.items[selectedCharId] ?? getActiveCharacter(collection),
    [collection, selectedCharId],
  );

  const [studioTab, setStudioTab] = useState<'reactions' | 'images'>('reactions');
  const [columns, setColumns] = useState<EmotionColumn[]>(() =>
    buildColumnsForCharacter(activeChar),
  );
  const [stageMode, setStageMode] = useState<
    'none' | 'live2d' | 'keyed_video' | 'fullscreen_video'
  >(
    () =>
      activeChar.stage_mode ??
      (activeChar.live2d_model_id
        ? 'live2d'
        : activeChar.animated_bg_enabled
          ? 'fullscreen_video'
          : 'keyed_video'),
  );
  const [chromaKey, setChromaKey] = useState<ChromaKeySettings>(() => ({
    ...DEFAULT_CHROMA_KEY,
    ...activeChar.chroma_key,
  }));
  const [previewKeyed, setPreviewKeyed] = useState(true);
  const [seconds, setSeconds] = useState(4);
  const [newEmotionName, setNewEmotionName] = useState('');
  const [addingEmotion, setAddingEmotion] = useState(false);

  // Staged visual slots (human-only Save)
  const [stagedAvatar, setStagedAvatar] = useState(
    () => activeChar.character_meta_info?.base_image_url || '',
  );
  const [stagedDesktopWp, setStagedDesktopWp] = useState(() => activeChar.desktop_wallpaper || '');
  const [stagedMobileWp, setStagedMobileWp] = useState(() => activeChar.mobile_wallpaper || '');
  const [dirty, setDirty] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  // Image Gen tab state
  const [config, setConfig] = useState<ImageGenConfig>(() => ({
    ...getDefaultImageGenConfig('comfyui'),
    apiKey: '',
  }));
  const [serverWorkflows, setServerWorkflows] = useState<string[]>([]);
  const [selectedWfFile, setSelectedWfFile] = useState('');
  const [imgPrompt, setImgPrompt] = useState('');
  const [imgRefUrl, setImgRefUrl] = useState(
    () => activeChar.character_meta_info?.base_image_url || '',
  );
  const [imgWidth, setImgWidth] = useState(1280);
  const [imgHeight, setImgHeight] = useState(720);
  const [imgBusy, setImgBusy] = useState(false);
  const [imgResults, setImgResults] = useState<Array<{ id: string; src: string; prompt: string }>>(
    [],
  );

  // Video generation job state
  const [busyEmotionId, setBusyEmotionId] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const activeJobIdRef = useRef<string | null>(null);
  const detachRef = useRef<AbortController | null>(null);

  // Media picker modal target
  const [pickerTarget, setPickerTarget] = useState<{
    title: string;
    accept: 'image' | 'video' | 'all';
    currentUrl: string;
    onPick: (url: string) => void;
  } | null>(null);

  // Sync character changes into board
  useEffect(() => {
    setColumns(buildColumnsForCharacter(activeChar));
    setStagedAvatar(activeChar.character_meta_info?.base_image_url || '');
    setStagedDesktopWp(activeChar.desktop_wallpaper || '');
    setStagedMobileWp(activeChar.mobile_wallpaper || '');
    setImgRefUrl(activeChar.character_meta_info?.base_image_url || '');
    setStageMode(
      activeChar.stage_mode ??
        (activeChar.live2d_model_id
          ? 'live2d'
          : activeChar.animated_bg_enabled
            ? 'fullscreen_video'
            : 'keyed_video'),
    );
    setChromaKey({ ...DEFAULT_CHROMA_KEY, ...activeChar.chroma_key });
    setDirty(false);
  }, [activeChar]);

  const attachToVideoJob = useCallback(async (jobId: string, emotionId: string) => {
    if (activeJobIdRef.current === jobId) return;
    detachRef.current?.abort();
    const detach = new AbortController();
    detachRef.current = detach;
    activeJobIdRef.current = jobId;
    setBusyEmotionId(emotionId);
    setError(null);
    setStatus(`Rendering "${emotionId}" with MiniMax H3…`);
    try {
      const done = await followServerJob(
        jobId,
        {
          onStatus: (stage) => setStatus(`[${emotionId}] ${stage}`),
        },
        detach.signal,
      );
      if (done.status === 'done' && done.result) {
        const res = done.result as { src?: string; emotion?: string };
        const targetId = res.emotion || emotionId;
        if (res.src) {
          const src = res.src;
          setColumns((prev) =>
            prev.map((col) =>
              col.id === targetId
                ? {
                    ...col,
                    outputs: [src, ...col.outputs.filter((o) => o !== src)],
                    selectedOutput: col.selectedOutput || src,
                  }
                : col,
            ),
          );
          setDirty(true);
        }
        setStatus(`Rendered "${targetId}" — review and click Save to Character when ready.`);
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
        setBusyEmotionId(null);
      }
    }
  }, []);

  useEffect(() => {
    reportLifecycle(AppLifecycle.READY);
    const info = {
      id: APP_ID,
      url: window.location.href,
      type: 'page' as const,
      name: 'Reaction Studio',
      windowStyle: { width: 1080, height: 740 },
    };
    void (async () => {
      try {
        const manager = await initVibeApp(info);
        manager?.handshake?.(info);
      } catch {
        // standalone context
      }
      const loadedCol = await loadCharacterCollection();
      if (loadedCol) setCollection(loadedCol);

      const loadedCfg = (await loadImageGenConfig()) ?? {
        ...getDefaultImageGenConfig('comfyui'),
        apiKey: '',
      };
      setConfig(loadedCfg);
      if (loadedCfg.provider === 'comfyui') {
        void fetchComfyServerWorkflows(loadedCfg.baseUrl || 'http://127.0.0.1:8188')
          .then((list) => {
            setServerWorkflows(list);
            const preferred =
              list.find((f) => /edit/i.test(f)) ||
              list.find((f) => /krea2.*turbo/i.test(f)) ||
              list[0] ||
              '';
            setSelectedWfFile((cur) => cur || preferred);
          })
          .catch(() => {});
      }

      const active = await fetchActiveJob({ kind: 'video', sessionPath: getSessionPath() });
      if (active && active.status === 'running') {
        void attachToVideoJob(active.id, 'idle');
      }
    })();
    return () => {
      detachRef.current?.abort();
    };
  }, [attachToVideoJob]);

  const handleGenerateEmotion = useCallback(
    async (col: EmotionColumn) => {
      if (busyEmotionId) return;
      if (!col.refImage.trim()) {
        setError(`Pick a reference image for "${col.label}" first.`);
        return;
      }
      setError(null);
      setStatus(`Submitting "${col.label}" to ComfyUI H3…`);
      setBusyEmotionId(col.id);
      try {
        const { jobId } = await startVideoJob({
          sessionPath: getSessionPath(),
          imageUrl: col.refImage.trim(),
          prompt: col.prompt.trim(),
          emotion: col.id,
          seconds,
          config,
        });
        await attachToVideoJob(jobId, col.id);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setStatus('');
        setBusyEmotionId(null);
      }
    },
    [busyEmotionId, seconds, config, attachToVideoJob],
  );

  const handleCancelVideo = useCallback(() => {
    const id = activeJobIdRef.current;
    if (id) void cancelServerJob(id);
    detachRef.current?.abort();
    setBusyEmotionId(null);
    setStatus('Cancelled');
  }, []);

  const handleAddEmotionColumn = useCallback(() => {
    const clean = newEmotionName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '');
    if (!clean) return;
    if (columns.some((c) => c.id === clean)) {
      setNewEmotionName('');
      setAddingEmotion(false);
      return;
    }
    const label = newEmotionName.trim();
    setColumns((prev) => [
      ...prev,
      {
        id: clean,
        label,
        refImage: stagedAvatar || activeChar.character_meta_info?.base_image_url || '',
        prompt: `Expressive ${label} reaction, natural subtle motion, seamless loop, locked camera, solid chroma green background (#00FF00).`,
        outputs: [],
        selectedOutput: '',
      },
    ]);
    setDirty(true);
    setNewEmotionName('');
    setAddingEmotion(false);
  }, [newEmotionName, columns, stagedAvatar, activeChar]);

  const handleGenerateImage = useCallback(async () => {
    if (imgBusy || !selectedWfFile) return;
    setImgBusy(true);
    setError(null);
    setStatus(`Loading workflow "${selectedWfFile}"…`);
    try {
      const baseUrl = config.baseUrl || 'http://127.0.0.1:8188';
      const raw = await fetchComfyServerWorkflow(baseUrl, selectedWfFile);
      let apiWf: ComfyApiWorkflow;
      if (isComfyApiWorkflow(raw)) {
        apiWf = raw;
      } else if (isComfyUiWorkflow(raw)) {
        const objInfo = await fetchComfyObjectInfo(baseUrl);
        apiWf = convertUiGraphToApiWorkflow(raw, objInfo);
      } else {
        throw new Error('Unrecognized ComfyUI workflow format');
      }
      let uploadedName: string | undefined;
      if (imgRefUrl.trim()) {
        setStatus('Uploading reference image to ComfyUI…');
        uploadedName = await uploadImageUrlToComfy(baseUrl, imgRefUrl.trim());
      }
      const patched = applyParamsToWorkflow(apiWf, {
        prompt: imgPrompt.trim() || undefined,
        width: imgWidth,
        height: imgHeight,
        imageName: uploadedName,
      });
      const outputs = await runComfyApiWorkflow(baseUrl, patched, setStatus);
      const session = getSessionPath();
      const created: Array<{ id: string; src: string; prompt: string }> = [];
      for (const out of outputs) {
        const id = generateId();
        const ext = out.mimeType.includes('jpeg')
          ? 'jpg'
          : out.mimeType.includes('webp')
            ? 'webp'
            : 'png';
        const fileName = `${id}.${ext}`;
        await idb.putBinaryFile(
          `apps/imagestudio/data/images/${fileName}`,
          out.base64,
          out.mimeType,
        );
        const full = session
          ? `${session}/apps/imagestudio/data/images/${fileName}`
          : `apps/imagestudio/data/images/${fileName}`;
        const src = `/api/session-data?path=${encodeURIComponent(full)}`;
        const entry = { id, prompt: imgPrompt.trim(), src, createdAt: Date.now() };
        await studioApi.writeFile(`/images/${id}.json`, entry);
        await albumApi.writeFile(`/images/${id}.json`, { id, src, createdAt: entry.createdAt });
        created.push({ id, src, prompt: imgPrompt.trim() });
      }
      if (created.length > 0) {
        setImgResults((prev) => [...created, ...prev]);
        window.dispatchEvent(new CustomEvent('openroom-gallery-updated'));
      }
      setStatus(`Generated ${created.length} image(s) — saved to Album.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus('');
    } finally {
      setImgBusy(false);
    }
  }, [imgBusy, selectedWfFile, config, imgRefUrl, imgPrompt, imgWidth, imgHeight]);

  // Human-only Save to Character card
  const handleSaveToCharacter = useCallback(async () => {
    const emotionVideos: Record<string, string[]> = {
      ...(activeChar.character_meta_info?.emotion_videos ?? {}),
    };
    const emotionImages: Record<string, string> = {
      ...(activeChar.character_meta_info?.emotion_images ?? {}),
    };
    const emotionList = new Set<string>(['default', ...activeChar.character_emotion_list]);

    for (const col of columns) {
      emotionList.add(col.id);
      if (col.selectedOutput) {
        const isVid = /\.(mp4|webm|mov|ogg)(\?|#|$)/i.test(col.selectedOutput);
        if (isVid) {
          emotionVideos[col.id] = [col.selectedOutput];
          if (col.id === 'idle') emotionVideos.default = [col.selectedOutput];
        } else {
          emotionImages[col.id] = col.selectedOutput;
        }
      }
    }

    const updated: CharacterConfig = {
      ...activeChar,
      stage_mode: stageMode,
      chroma_key: chromaKey,
      animated_bg_enabled: stageMode === 'fullscreen_video',
      desktop_wallpaper: stagedDesktopWp.trim() || undefined,
      mobile_wallpaper: stagedMobileWp.trim() || undefined,
      wallpaper: activeChar.wallpaper || stagedDesktopWp.trim() || stagedAvatar.trim() || undefined,
      character_emotion_list: Array.from(emotionList),
      character_meta_info: {
        ...activeChar.character_meta_info,
        base_image_url: stagedAvatar.trim() || activeChar.character_meta_info?.base_image_url,
        emotion_videos: Object.keys(emotionVideos).length > 0 ? emotionVideos : undefined,
        emotion_images: Object.keys(emotionImages).length > 0 ? emotionImages : undefined,
      },
    };

    const nextCol: CharacterCollection = {
      ...collection,
      items: { ...collection.items, [updated.id]: updated },
    };
    setCollection(nextCol);
    await saveCharacterCollection(nextCol, 'edit');
    window.dispatchEvent(new CustomEvent('openroom-character-changed', { detail: nextCol }));
    setDirty(false);
    setSavedNotice(`Saved visuals to ${updated.character_name}.`);
    setTimeout(() => setSavedNotice(null), 3500);
  }, [
    activeChar,
    columns,
    stageMode,
    chromaKey,
    stagedDesktopWp,
    stagedMobileWp,
    stagedAvatar,
    collection,
  ]);

  // AI assistant actions (can populate prompts/refs & run generations; CANNOT save character card)
  const handleAgentAction = useCallback(
    async (action: CharacterAppAction): Promise<string> => {
      const p = action.params || {};
      if (action.action_type === 'GET_BOARD') {
        return JSON.stringify({
          characterId: activeChar.id,
          characterName: activeChar.character_name,
          stageMode,
          stagedAvatar,
          stagedDesktopWp,
          stagedMobileWp,
          columns: columns.map((c) => ({
            id: c.id,
            label: c.label,
            refImage: c.refImage,
            prompt: c.prompt,
            outputs: c.outputs,
            selectedOutput: c.selectedOutput,
          })),
        });
      }
      if (action.action_type === 'SET_EMOTION_PROMPT') {
        const emotionId = String(p.emotion || '')
          .trim()
          .toLowerCase();
        if (!emotionId) return 'error: missing emotion';
        setColumns((prev) => {
          const exists = prev.some((c) => c.id === emotionId);
          if (!exists) {
            return [
              ...prev,
              {
                id: emotionId,
                label: emotionId.charAt(0).toUpperCase() + emotionId.slice(1),
                refImage:
                  typeof p.image_url === 'string' && p.image_url.trim()
                    ? p.image_url.trim()
                    : stagedAvatar,
                prompt: typeof p.prompt === 'string' ? p.prompt : '',
                outputs: [],
                selectedOutput: '',
              },
            ];
          }
          return prev.map((c) =>
            c.id === emotionId
              ? {
                  ...c,
                  prompt: typeof p.prompt === 'string' ? p.prompt : c.prompt,
                  refImage:
                    typeof p.image_url === 'string' && p.image_url.trim()
                      ? p.image_url.trim()
                      : c.refImage,
                }
              : c,
          );
        });
        setDirty(true);
        return `success: staged prompt for "${emotionId}" (user must review & press Save to Character)`;
      }
      if (action.action_type === 'STAGE_VISUALS') {
        if (typeof p.avatar_url === 'string') setStagedAvatar(p.avatar_url.trim());
        if (typeof p.desktop_wallpaper === 'string') setStagedDesktopWp(p.desktop_wallpaper.trim());
        if (typeof p.mobile_wallpaper === 'string') setStagedMobileWp(p.mobile_wallpaper.trim());
        setDirty(true);
        return 'success: staged visuals in Reaction Studio (user must review & press Save to Character)';
      }
      if (action.action_type === 'GENERATE_REACTION') {
        const emotionId = String(p.emotion || 'idle')
          .trim()
          .toLowerCase();
        const col = columns.find((c) => c.id === emotionId);
        if (!col) return `error: emotion column "${emotionId}" not found`;
        void handleGenerateEmotion({
          ...col,
          prompt: typeof p.prompt === 'string' ? p.prompt : col.prompt,
          refImage:
            typeof p.image_url === 'string' && p.image_url.trim()
              ? p.image_url.trim()
              : col.refImage,
        });
        return `success: started H3 generation for "${emotionId}"`;
      }
      return `error: unknown action_type ${action.action_type}`;
    },
    [
      activeChar,
      stageMode,
      stagedAvatar,
      stagedDesktopWp,
      stagedMobileWp,
      columns,
      handleGenerateEmotion,
    ],
  );
  useAgentActionListener(APP_ID, handleAgentAction);

  const previewBg =
    stagedDesktopWp || activeChar.wallpaper || activeChar.character_meta_info?.base_image_url || '';

  return (
    <div className={styles.studio}>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <Film size={17} />
          <h1>Reaction Studio</h1>
          <select
            className={styles.charSelect}
            value={activeChar.id}
            onChange={(e) => setSelectedCharId(e.target.value)}
            data-testid="reaction-studio-char-select"
          >
            {getCharacterList(collection)
              .filter((c) => !c.trashed)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.character_name}
                </option>
              ))}
          </select>
        </div>

        <div className={styles.tabGroup}>
          <button
            type="button"
            className={`${styles.tabBtn} ${studioTab === 'reactions' ? styles.tabBtnActive : ''}`}
            onClick={() => setStudioTab('reactions')}
            data-testid="reaction-tab-matrix"
          >
            <Film size={13} /> Reactions Matrix
          </button>
          <button
            type="button"
            className={`${styles.tabBtn} ${studioTab === 'images' ? styles.tabBtnActive : ''}`}
            onClick={() => setStudioTab('images')}
            data-testid="reaction-tab-images"
          >
            <ImageIcon size={13} /> Image Gen
          </button>
        </div>

        <div className={styles.headerRight}>
          <button
            type="button"
            className={`${styles.saveBtn} ${dirty ? styles.saveBtnDirty : ''}`}
            onClick={() => void handleSaveToCharacter()}
            data-testid="reaction-studio-save"
          >
            <Save size={14} /> {dirty ? 'Save to Character *' : 'Save to Character'}
          </button>
        </div>
      </header>

      {error && <div className={styles.errorBanner}>{error}</div>}
      {status && <div className={styles.statusBanner}>{status}</div>}
      {savedNotice && (
        <div className={styles.savedBanner}>
          <Check size={14} /> {savedNotice}
        </div>
      )}

      {studioTab === 'reactions' && (
        <>
          <div className={styles.subBar}>
            <label className={styles.subControl}>
              <span>Stage:</span>
              <select
                value={stageMode}
                onChange={(e) => {
                  setStageMode(
                    e.target.value as 'none' | 'live2d' | 'keyed_video' | 'fullscreen_video',
                  );
                  setDirty(true);
                }}
              >
                <option value="keyed_video">Keyed Character (over wallpaper)</option>
                <option value="fullscreen_video">Full-Scene Reaction Wallpaper</option>
                <option value="live2d">Live2D Model</option>
                <option value="none">None</option>
              </select>
            </label>
            <label className={styles.subControl}>
              <span>Length:</span>
              <select value={seconds} onChange={(e) => setSeconds(Number(e.target.value))}>
                <option value={3}>3s</option>
                <option value={4}>4s</option>
                <option value={6}>6s</option>
              </select>
            </label>
            <label className={styles.subControl}>
              <input
                type="checkbox"
                checked={previewKeyed}
                onChange={(e) => setPreviewKeyed(e.target.checked)}
              />
              <span>Live Chroma-Key Preview</span>
            </label>
            {previewKeyed && (
              <label className={styles.subControl}>
                <span>Key:</span>
                <input
                  type="color"
                  value={chromaKey.color}
                  onChange={(e) => {
                    setChromaKey({ ...chromaKey, color: e.target.value });
                    setDirty(true);
                  }}
                />
              </label>
            )}
          </div>

          <div className={styles.matrixScroll} data-testid="reaction-matrix">
            {columns.map((col) => {
              const isRendering = busyEmotionId === col.id;
              return (
                <div
                  key={col.id}
                  className={styles.emotionCol}
                  data-testid={`emotion-col-${col.id}`}
                >
                  <div className={styles.colHeader}>
                    <span className={styles.colTitle}>{col.label}</span>
                    {col.selectedOutput && (
                      <span className={styles.selectedPill}>
                        <Check size={11} /> Selected
                      </span>
                    )}
                    {col.id !== 'idle' && (
                      <button
                        type="button"
                        className={styles.iconGhost}
                        onClick={() => {
                          setColumns((prev) => prev.filter((c) => c.id !== col.id));
                          setDirty(true);
                        }}
                        title={`Remove ${col.label}`}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>

                  {/* Row 1: H3 Reference Image */}
                  <div className={styles.colSection}>
                    <div className={styles.sectionHead}>
                      <span>H3 Reference</span>
                      <button
                        type="button"
                        className={styles.miniBtn}
                        onClick={() =>
                          setPickerTarget({
                            title: `Reference Image for ${col.label}`,
                            accept: 'image',
                            currentUrl: col.refImage,
                            onPick: (url) => {
                              setColumns((prev) =>
                                prev.map((c) => (c.id === col.id ? { ...c, refImage: url } : c)),
                              );
                              setDirty(true);
                            },
                          })
                        }
                      >
                        <Images size={11} /> Album / Upload
                      </button>
                    </div>
                    <button
                      type="button"
                      className={styles.refPreviewBtn}
                      onClick={() =>
                        setPickerTarget({
                          title: `Reference Image for ${col.label}`,
                          accept: 'image',
                          currentUrl: col.refImage,
                          onPick: (url) => {
                            setColumns((prev) =>
                              prev.map((c) => (c.id === col.id ? { ...c, refImage: url } : c)),
                            );
                            setDirty(true);
                          },
                        })
                      }
                    >
                      {col.refImage ? (
                        <img src={col.refImage} alt={col.label} />
                      ) : (
                        <span>Pick reference image…</span>
                      )}
                    </button>
                  </div>

                  {/* Row 2: Prompt */}
                  <div className={styles.colSection}>
                    <div className={styles.sectionHead}>
                      <span>Prompt</span>
                    </div>
                    <textarea
                      className={styles.promptBox}
                      rows={4}
                      value={col.prompt}
                      onChange={(e) => {
                        const val = e.target.value;
                        setColumns((prev) =>
                          prev.map((c) => (c.id === col.id ? { ...c, prompt: val } : c)),
                        );
                        setDirty(true);
                      }}
                    />
                    {isRendering ? (
                      <button
                        type="button"
                        className={styles.cancelBtn}
                        onClick={handleCancelVideo}
                      >
                        <Square size={12} /> Stop Render
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={styles.genBtn}
                        disabled={!!busyEmotionId}
                        onClick={() => void handleGenerateEmotion(col)}
                        data-testid={`generate-emotion-${col.id}`}
                      >
                        <Wand2 size={13} /> Generate {col.label}
                      </button>
                    )}
                  </div>

                  {/* Row 3: Outputs */}
                  <div className={styles.colSection}>
                    <div className={styles.sectionHead}>
                      <span>Outputs ({col.outputs.length})</span>
                      <button
                        type="button"
                        className={styles.miniBtn}
                        onClick={() =>
                          setPickerTarget({
                            title: `Assign Output for ${col.label}`,
                            accept: 'all',
                            currentUrl: col.selectedOutput,
                            onPick: (url) => {
                              setColumns((prev) =>
                                prev.map((c) =>
                                  c.id === col.id
                                    ? {
                                        ...c,
                                        outputs: [url, ...c.outputs.filter((o) => o !== url)],
                                        selectedOutput: url,
                                      }
                                    : c,
                                ),
                              );
                              setDirty(true);
                            },
                          })
                        }
                      >
                        <Images size={11} /> Pick Existing
                      </button>
                    </div>
                    {col.outputs.length === 0 ? (
                      <div className={styles.emptyOutput}>No clips yet</div>
                    ) : (
                      <div className={styles.outputsList}>
                        {col.outputs.map((outUrl) => {
                          const isChosen = col.selectedOutput === outUrl;
                          return (
                            <div
                              key={outUrl}
                              className={`${styles.outputCard} ${
                                isChosen ? styles.outputCardChosen : ''
                              }`}
                            >
                              <div
                                className={styles.outputStagePreview}
                                style={
                                  previewKeyed && previewBg
                                    ? { backgroundImage: `url(${previewBg})` }
                                    : undefined
                                }
                              >
                                <ChromaKeyCanvas
                                  src={outUrl}
                                  chromaKey={chromaKey}
                                  enabled={previewKeyed && stageMode === 'keyed_video'}
                                  className={styles.outputMedia}
                                />
                              </div>
                              <div className={styles.outputActions}>
                                <button
                                  type="button"
                                  className={`${styles.miniBtn} ${
                                    isChosen ? styles.miniBtnActive : ''
                                  }`}
                                  onClick={() => {
                                    setColumns((prev) =>
                                      prev.map((c) =>
                                        c.id === col.id ? { ...c, selectedOutput: outUrl } : c,
                                      ),
                                    );
                                    setDirty(true);
                                  }}
                                >
                                  <Star size={11} /> {isChosen ? 'Kept' : 'Keep'}
                                </button>
                                <button
                                  type="button"
                                  className={styles.iconGhost}
                                  onClick={() => {
                                    setColumns((prev) =>
                                      prev.map((c) => {
                                        if (c.id !== col.id) return c;
                                        const rest = c.outputs.filter((o) => o !== outUrl);
                                        return {
                                          ...c,
                                          outputs: rest,
                                          selectedOutput:
                                            c.selectedOutput === outUrl
                                              ? rest[0] || ''
                                              : c.selectedOutput,
                                        };
                                      }),
                                    );
                                    setDirty(true);
                                  }}
                                  title="Discard take"
                                >
                                  <Trash2 size={11} />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {/* + Add Emotion Column */}
            <div className={styles.addCol} data-testid="add-emotion-column">
              {addingEmotion ? (
                <div className={styles.addEmotionForm}>
                  <input
                    className={styles.addEmotionInput}
                    value={newEmotionName}
                    onChange={(e) => setNewEmotionName(e.target.value)}
                    placeholder="e.g. surprised, smug…"
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleAddEmotionColumn();
                      if (e.key === 'Escape') setAddingEmotion(false);
                    }}
                  />
                  <button type="button" className={styles.genBtn} onClick={handleAddEmotionColumn}>
                    Add Column
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className={styles.addColBtn}
                  onClick={() => setAddingEmotion(true)}
                >
                  <Plus size={20} />
                  <span>Add Emotion</span>
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {studioTab === 'images' && (
        <div className={styles.imageTabBody}>
          {/* Character Visual Slots */}
          <div className={styles.slotsRow}>
            {[
              {
                label: 'Portrait (Avatar)',
                url: stagedAvatar,
                onPick: (u: string) => {
                  setStagedAvatar(u);
                  setImgRefUrl(u);
                  setDirty(true);
                },
              },
              {
                label: 'Desktop Wallpaper (16:9)',
                url: stagedDesktopWp,
                onPick: (u: string) => {
                  setStagedDesktopWp(u);
                  setDirty(true);
                },
              },
              {
                label: 'Mobile Wallpaper (9:16)',
                url: stagedMobileWp,
                onPick: (u: string) => {
                  setStagedMobileWp(u);
                  setDirty(true);
                },
              },
            ].map((slot) => (
              <div key={slot.label} className={styles.slotCard}>
                <div className={styles.slotLabel}>{slot.label}</div>
                <button
                  type="button"
                  className={styles.slotPreview}
                  onClick={() =>
                    setPickerTarget({
                      title: `Choose ${slot.label}`,
                      accept: 'all',
                      currentUrl: slot.url,
                      onPick: slot.onPick,
                    })
                  }
                >
                  {slot.url ? <img src={slot.url} alt={slot.label} /> : <span>Pick / Upload</span>}
                </button>
              </div>
            ))}
          </div>

          {/* ComfyUI Image / Wallpaper Generator */}
          <div className={styles.imgGenBox}>
            <div className={styles.imgGenControls}>
              <select
                className={styles.charSelect}
                value={selectedWfFile}
                onChange={(e) => setSelectedWfFile(e.target.value)}
              >
                <option value="">Select ComfyUI workflow…</option>
                {serverWorkflows.map((wf) => (
                  <option key={wf} value={wf}>
                    {wf}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={styles.miniBtn}
                onClick={() =>
                  setPickerTarget({
                    title: 'Reference Portrait for Image Gen',
                    accept: 'image',
                    currentUrl: imgRefUrl,
                    onPick: (u) => setImgRefUrl(u),
                  })
                }
              >
                <Images size={12} /> {imgRefUrl ? 'Change Reference' : 'Pick Reference'}
              </button>
              <button
                type="button"
                className={`${styles.miniBtn} ${imgWidth === 1280 && imgHeight === 720 ? styles.miniBtnActive : ''}`}
                onClick={() => {
                  setImgWidth(1280);
                  setImgHeight(720);
                }}
              >
                Desktop 16:9
              </button>
              <button
                type="button"
                className={`${styles.miniBtn} ${imgWidth === 720 && imgHeight === 1280 ? styles.miniBtnActive : ''}`}
                onClick={() => {
                  setImgWidth(720);
                  setImgHeight(1280);
                }}
              >
                Mobile 9:16
              </button>
              <button
                type="button"
                className={`${styles.miniBtn} ${imgWidth === 1024 && imgHeight === 1024 ? styles.miniBtnActive : ''}`}
                onClick={() => {
                  setImgWidth(1024);
                  setImgHeight(1024);
                }}
              >
                Portrait 1:1
              </button>
            </div>
            <div className={styles.imgGenPromptRow}>
              <textarea
                className={styles.promptBox}
                rows={3}
                value={imgPrompt}
                onChange={(e) => setImgPrompt(e.target.value)}
                placeholder="Describe the portrait or widescreen/mobile wallpaper edit…"
              />
              <button
                type="button"
                className={styles.genBtn}
                disabled={imgBusy || !selectedWfFile}
                onClick={() => void handleGenerateImage()}
                data-testid="reaction-studio-img-gen"
              >
                {imgBusy ? <Loader2 size={14} className={styles.spin} /> : <Sparkles size={14} />}
                {imgBusy ? 'Generating…' : 'Generate'}
              </button>
            </div>
          </div>

          {imgResults.length > 0 && (
            <div className={styles.imgResultsGrid}>
              {imgResults.map((item) => (
                <div key={item.id} className={styles.imgResultCard}>
                  <img src={item.src} alt={item.prompt} />
                  <div className={styles.imgResultActions}>
                    <button
                      type="button"
                      className={styles.miniBtn}
                      onClick={() => {
                        setStagedAvatar(item.src);
                        setDirty(true);
                      }}
                    >
                      Avatar
                    </button>
                    <button
                      type="button"
                      className={styles.miniBtn}
                      onClick={() => {
                        setStagedDesktopWp(item.src);
                        setDirty(true);
                      }}
                    >
                      Desktop WP
                    </button>
                    <button
                      type="button"
                      className={styles.miniBtn}
                      onClick={() => {
                        setStagedMobileWp(item.src);
                        setDirty(true);
                      }}
                    >
                      Mobile WP
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <MediaPickerModal
        open={pickerTarget !== null}
        title={pickerTarget?.title}
        accept={pickerTarget?.accept}
        currentUrl={pickerTarget?.currentUrl}
        onSelect={(url) => pickerTarget?.onPick(url)}
        onClose={() => setPickerTarget(null)}
      />
    </div>
  );
};

export default AnimationStudio;
