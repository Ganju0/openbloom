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
  fetchComfyServerCapabilities,
  getDefaultImageGenConfig,
  loadImageGenConfig,
  loadImageGenConfigSync,
  type ImageGenConfig,
} from '@/lib/imageGenClient';
import {
  applyParamsToWorkflow,
  convertUiGraphToApiWorkflow,
  deleteWorkflowPreset,
  extractComfyWorkflowFromPng,
  fetchComfyObjectInfo,
  fetchComfyServerWorkflow,
  fetchComfyServerWorkflows,
  inspectComfyWorkflow,
  isComfyApiWorkflow,
  isComfyUiWorkflow,
  loadSavedWorkflows,
  runComfyApiWorkflow,
  saveWorkflowPreset,
  uploadImageUrlToComfy,
  type ComfyApiWorkflow,
  type SavedComfyWorkflow,
} from '@/lib/comfyWorkflows';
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
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  Code,
  RefreshCw,
  FileJson,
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
  isVideo?: boolean;
}

type Tab = 'generate' | 'card';

const RESOLUTION_PRESETS = [
  { label: '1024×1024', w: 1024, h: 1024 },
  { label: '1280×720', w: 1280, h: 720 },
  { label: '720×1280', w: 720, h: 1280 },
  { label: '832×1216', w: 832, h: 1216 },
];

const ImageStudio: React.FC = () => {
  const [tab, setTab] = useState<Tab>('generate');
  const [prompt, setPrompt] = useState('');
  const [negativePrompt, setNegativePrompt] = useState('');
  const [images, setImages] = useState<StudioImage[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [imageCfg, setImageCfg] = useState<ImageGenConfig | null>(() => loadImageGenConfigSync());
  const imageCfgRef = useRef<ImageGenConfig | null>(imageCfg);
  const [llmCfg, setLlmCfg] = useState<LLMConfig | null>(null);

  const resolveImageCfg = useCallback(async (): Promise<ImageGenConfig> => {
    const fresh = await loadImageGenConfig();
    if (fresh) {
      imageCfgRef.current = fresh;
      setImageCfg(fresh);
      return fresh;
    }
    if (imageCfgRef.current) return imageCfgRef.current;
    const fallback: ImageGenConfig = { ...getDefaultImageGenConfig('comfyui'), apiKey: '' };
    imageCfgRef.current = fallback;
    setImageCfg(fallback);
    return fallback;
  }, []);

  // ComfyUI Workflow-in-a-Box state
  const [workflows, setWorkflows] = useState<SavedComfyWorkflow[]>(() => loadSavedWorkflows());
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string>(
    () => loadSavedWorkflows()[0]?.id || '',
  );
  const [serverWorkflows, setServerWorkflows] = useState<string[]>([]);
  const [fetchingServerWfs, setFetchingServerWfs] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showRawJson, setShowRawJson] = useState(false);
  const [rawJsonDraft, setRawJsonDraft] = useState('');
  const [dragOverWf, setDragOverWf] = useState(false);
  const [serverCaps, setServerCaps] = useState<{
    unets: number;
    clips: number;
    vaes: number;
    workflows: number;
  } | null>(null);
  const [capsError, setCapsError] = useState<string | null>(null);
  const [capsLoading, setCapsLoading] = useState(false);
  const [capsNonce, setCapsNonce] = useState(0);

  useEffect(() => {
    if (!showSettings || imageCfg?.provider !== 'comfyui') return;
    const baseUrl = imageCfg.baseUrl || 'http://127.0.0.1:8188';
    let cancelled = false;
    setCapsLoading(true);
    setCapsError(null);
    Promise.all([fetchComfyServerCapabilities(baseUrl), fetchComfyServerWorkflows(baseUrl)])
      .then(([caps, wfs]) => {
        if (cancelled) return;
        setServerCaps({
          unets: caps.unets.length,
          clips: caps.clips.length,
          vaes: caps.vaes.length,
          workflows: wfs.length,
        });
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setServerCaps(null);
        setCapsError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!cancelled) setCapsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [showSettings, imageCfg?.provider, imageCfg?.baseUrl, capsNonce]);

  // Standard ComfyUI flare settings
  const [width, setWidth] = useState(1280);
  const [height, setHeight] = useState(720);
  const [batchSize, setBatchSize] = useState(1);
  const [steps, setSteps] = useState(8);
  const [frames, setFrames] = useState(0);
  const [cfgScale, setCfgScale] = useState(1);
  const [seed, setSeed] = useState(-1);

  const [cardImage, setCardImage] = useState<string | null>(null);
  const [cardBusy, setCardBusy] = useState(false);
  const [cardError, setCardError] = useState<string | null>(null);
  const activeJobIdRef = useRef<string | null>(null);
  const detachRef = useRef<AbortController | null>(null);
  const workflowFileInputRef = useRef<HTMLInputElement>(null);

  const activeWorkflow = useMemo(
    () => workflows.find((w) => w.id === selectedWorkflowId) || null,
    [workflows, selectedWorkflowId],
  );

  const detectedBindings = useMemo(
    () => (activeWorkflow ? inspectComfyWorkflow(activeWorkflow.workflow) : null),
    [activeWorkflow],
  );

  const syncSettingsFromWorkflow = useCallback(
    (wf: ComfyApiWorkflow) => {
      const b = inspectComfyWorkflow(wf);
      if (b.positiveNode?.current && !prompt.trim()) setPrompt(b.positiveNode.current);
      if (b.negativeNode?.current) setNegativePrompt(b.negativeNode.current);
      if (b.sizeNode) {
        setWidth(b.sizeNode.width);
        setHeight(b.sizeNode.height);
      }
      if (b.batchNode) setBatchSize(b.batchNode.current);
      if (b.stepsNode) setSteps(b.stepsNode.current);
      if (b.cfgNode) setCfgScale(b.cfgNode.current);
      if (b.framesNode) setFrames(b.framesNode.current);
      else setFrames(0);
      setRawJsonDraft(JSON.stringify(wf, null, 2));
    },
    [prompt],
  );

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
                isVideo: o.isVideo || /\.(mp4|webm|mov)(\?|$)/i.test(o.src),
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
      const cfg = await resolveImageCfg();
      if (cfg.provider === 'comfyui') {
        void fetchComfyServerWorkflows(cfg.baseUrl || 'http://127.0.0.1:8188')
          .then((list) => setServerWorkflows(list))
          .catch(() => {});
      } else {
        setSelectedWorkflowId((cur) => cur || 'default');
      }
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
  }, [resolveImageCfg, refreshGallery, attachToImageJob]);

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

  const persistOutputsToGallery = useCallback(
    async (
      outputs: Array<{ base64: string; mimeType: string; isVideo: boolean; filename: string }>,
      labelPrompt: string,
    ): Promise<StudioImage[]> => {
      const created: StudioImage[] = [];
      const session = getSessionPath();
      for (const out of outputs) {
        const id = generateId();
        const ext = out.isVideo
          ? out.mimeType.includes('webm')
            ? 'webm'
            : out.filename.endsWith('.gif')
              ? 'gif'
              : 'mp4'
          : out.mimeType.includes('jpeg')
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
        const entry: StudioImage = {
          id,
          prompt: labelPrompt,
          src,
          createdAt: Date.now(),
          isVideo: out.isVideo,
        };
        await studioApi.writeFile(`${IMAGES_DIR}/${id}.json`, entry);
        await albumApi.writeFile(`/images/${id}.json`, {
          id,
          src,
          createdAt: entry.createdAt,
        });
        created.push(entry);
      }
      if (created.length > 0) {
        setImages((prev) => [...created, ...prev]);
        window.dispatchEvent(new CustomEvent('openroom-gallery-updated'));
      }
      return created;
    },
    [],
  );

  const importWorkflowObject = useCallback(
    async (name: string, obj: unknown, source: SavedComfyWorkflow['source']) => {
      let apiWf: ComfyApiWorkflow | null = null;
      if (isComfyApiWorkflow(obj)) {
        apiWf = obj;
      } else if (isComfyUiWorkflow(obj)) {
        const cfg = await resolveImageCfg();
        const baseUrl = cfg.baseUrl || 'http://127.0.0.1:8188';
        setStatus(`Converting UI workflow "${name}" via ComfyUI /object_info…`);
        try {
          const objInfo = await fetchComfyObjectInfo(baseUrl);
          const converted = convertUiGraphToApiWorkflow(obj, objInfo);
          if (isComfyApiWorkflow(converted)) {
            apiWf = converted;
          }
        } catch (e) {
          setError(
            `Could not auto-convert UI workflow (${e instanceof Error ? e.message : String(e)}). Make sure ComfyUI is reachable or use an API-format workflow (e.g. api_krea2_t2i.json).`,
          );
          setStatus('');
          return null;
        }
      }

      if (!apiWf) {
        setError(
          'Unrecognized workflow JSON. Drop a ComfyUI .json (UI or API format), a ComfyUI-generated .png, or paste raw API JSON.',
        );
        return null;
      }
      const preset: SavedComfyWorkflow = {
        id: `wf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: name.replace(/\.(json|png)$/i, '').trim() || 'ComfyUI Workflow',
        source,
        workflow: apiWf,
        createdAt: Date.now(),
      };
      const next = saveWorkflowPreset(preset);
      setWorkflows(next);
      setSelectedWorkflowId(preset.id);
      syncSettingsFromWorkflow(apiWf);
      setShowSettings(true);
      setError(null);
      setStatus(`Loaded workflow "${preset.name}".`);
      return preset;
    },
    [resolveImageCfg, syncSettingsFromWorkflow],
  );

  const handleWorkflowFileDrop = useCallback(
    async (file: File) => {
      setError(null);
      try {
        if (file.name.toLowerCase().endsWith('.json') || file.type === 'application/json') {
          const text = await file.text();
          const parsed = JSON.parse(text);
          await importWorkflowObject(file.name, parsed, 'json');
          return;
        }
        if (file.name.toLowerCase().endsWith('.png') || file.type === 'image/png') {
          const buf = await file.arrayBuffer();
          const extracted = extractComfyWorkflowFromPng(buf);
          if (extracted.apiWorkflow) {
            await importWorkflowObject(file.name, extracted.apiWorkflow, 'png');
          } else if (extracted.uiWorkflow) {
            await importWorkflowObject(file.name, extracted.uiWorkflow, 'png');
          } else {
            setError('No ComfyUI workflow metadata found in that PNG.');
          }
          return;
        }
        setError('Drop a ComfyUI .json workflow file or a ComfyUI-generated .png image.');
      } catch (e) {
        setError(`Failed to read workflow: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [importWorkflowObject],
  );

  const handleFetchServerWorkflows = useCallback(async () => {
    const cfg = await resolveImageCfg();
    const baseUrl = cfg.baseUrl || 'http://127.0.0.1:8188';
    setFetchingServerWfs(true);
    setError(null);
    try {
      const list = await fetchComfyServerWorkflows(baseUrl);
      setServerWorkflows(list);
      setStatus(
        list.length > 0
          ? `Found ${list.length} workflow(s) on ComfyUI.`
          : 'Connected to ComfyUI, but no saved workflows found in /userdata/workflows.',
      );
    } catch (e) {
      setError(`ComfyUI workflow fetch failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setFetchingServerWfs(false);
    }
  }, [resolveImageCfg]);

  const handleLoadServerWorkflow = useCallback(
    async (wfFile: string) => {
      const cfg = await resolveImageCfg();
      const baseUrl = cfg.baseUrl || 'http://127.0.0.1:8188';
      setError(null);
      setStatus(`Loading ${wfFile}…`);
      try {
        const obj = await fetchComfyServerWorkflow(baseUrl, wfFile);
        await importWorkflowObject(wfFile, obj, 'server');
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        setStatus('');
      }
    },
    [resolveImageCfg, importWorkflowObject],
  );

  const runWorkflowNow = useCallback(
    async (
      workflow: ComfyApiWorkflow,
      overrides?: {
        prompt?: string;
        negativePrompt?: string;
        width?: number;
        height?: number;
        batchSize?: number;
        steps?: number;
        frames?: number;
        cfg?: number;
        seed?: number;
        imageUrl?: string;
      },
    ): Promise<StudioImage[]> => {
      const cfg = await resolveImageCfg();
      const baseUrl = cfg.baseUrl || 'http://127.0.0.1:8188';
      detachRef.current?.abort();
      const ctrl = new AbortController();
      detachRef.current = ctrl;
      setBusy(true);
      setError(null);
      try {
        let uploadedImageName: string | undefined;
        if (overrides?.imageUrl?.trim()) {
          setStatus('Uploading reference image to ComfyUI…');
          uploadedImageName = await uploadImageUrlToComfy(
            baseUrl,
            overrides.imageUrl.trim(),
            ctrl.signal,
          );
        }
        const effectivePrompt = overrides?.prompt ?? prompt.trim();
        const patched = applyParamsToWorkflow(workflow, {
          prompt: effectivePrompt || undefined,
          negativePrompt: overrides?.negativePrompt ?? (negativePrompt.trim() || undefined),
          width: overrides?.width ?? width,
          height: overrides?.height ?? height,
          batchSize: overrides?.batchSize ?? batchSize,
          steps: overrides?.steps ?? steps,
          frames: (overrides?.frames ?? frames) > 0 ? (overrides?.frames ?? frames) : undefined,
          cfg: overrides?.cfg ?? cfgScale,
          seed: overrides?.seed ?? seed,
          imageName: uploadedImageName,
        });
        const outputs = await runComfyApiWorkflow(baseUrl, patched, setStatus, ctrl.signal);
        const saved = await persistOutputsToGallery(outputs, effectivePrompt || 'ComfyUI Output');
        setStatus(`Generated ${saved.length} output(s).`);
        return saved;
      } catch (e) {
        if (!ctrl.signal.aborted) {
          setError(e instanceof Error ? e.message : String(e));
          setStatus('');
        }
        throw e;
      } finally {
        setBusy(false);
      }
    },
    [
      resolveImageCfg,
      prompt,
      negativePrompt,
      width,
      height,
      batchSize,
      steps,
      frames,
      cfgScale,
      seed,
      persistOutputsToGallery,
    ],
  );

  const handleGenerate = useCallback(async () => {
    if (busy) return;
    if (showRawJson && rawJsonDraft.trim()) {
      try {
        const parsed = JSON.parse(rawJsonDraft);
        if (!isComfyApiWorkflow(parsed)) {
          setError('Raw JSON must be a valid ComfyUI API-format workflow object.');
          return;
        }
        await runWorkflowNow(parsed);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
      return;
    }

    if (activeWorkflow) {
      await runWorkflowNow(activeWorkflow.workflow).catch(() => {});
      return;
    }

    if (!prompt.trim()) return;
    const cfg = await resolveImageCfg();
    if (cfg.provider === 'comfyui') {
      setError('Select a ComfyUI workflow from the dropdown above (or drop a .json / PNG) first.');
      return;
    }
    setBusy(true);
    setError(null);
    setStatus('Submitting…');
    try {
      const { jobId } = await startImageJob({
        sessionPath: getSessionPath(),
        prompt: prompt.trim(),
        config: cfg,
        imageId: generateId(),
        subdir: 'imagestudio/data/images',
      });
      await attachToImageJob(jobId);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus('');
      setBusy(false);
    }
  }, [
    busy,
    showRawJson,
    rawJsonDraft,
    activeWorkflow,
    prompt,
    resolveImageCfg,
    runWorkflowNow,
    attachToImageJob,
  ]);

  const handleAgentAction = useCallback(
    async (action: CharacterAppAction): Promise<string> => {
      const p = action.params || {};
      if (action.action_type === 'REFRESH') {
        await refreshGallery();
        return 'success';
      }
      if (action.action_type === 'LIST_WORKFLOWS') {
        const cfg = await resolveImageCfg();
        const baseUrl = cfg.baseUrl || 'http://127.0.0.1:8188';
        let remote: string[] = [];
        let comfyServerError: string | undefined;
        try {
          remote = await fetchComfyServerWorkflows(baseUrl);
          setServerWorkflows(remote);
        } catch (e) {
          comfyServerError = e instanceof Error ? e.message : String(e);
        }
        return JSON.stringify({
          activeWorkflowId: selectedWorkflowId,
          comfyBaseUrl: baseUrl,
          saved: workflows.map((w) => ({ id: w.id, name: w.name, source: w.source })),
          comfyServerWorkflows: remote,
          ...(comfyServerError ? { comfyServerError } : {}),
        });
      }
      if (action.action_type === 'SELECT_WORKFLOW') {
        const target = String(p.workflow_id || '').trim();
        if (!target) return 'error: missing workflow_id';
        if (target === 'default') {
          const cfg = await resolveImageCfg();
          if (cfg.provider === 'comfyui') {
            return 'error: ComfyUI has no built-in default workflow. Call LIST_WORKFLOWS and select an appropriate workflow from comfyServerWorkflows or saved.';
          }
          setSelectedWorkflowId('default');
          return 'success: selected provider default generator';
        }
        const match = workflows.find(
          (w) => w.id === target || w.name.toLowerCase() === target.toLowerCase(),
        );
        if (match) {
          setSelectedWorkflowId(match.id);
          syncSettingsFromWorkflow(match.workflow);
          const bindings = inspectComfyWorkflow(match.workflow);
          const controllableInputs = [
            ...(bindings.positiveNode ? ['prompt'] : []),
            ...(bindings.negativeNode ? ['negative_prompt'] : []),
            ...(bindings.sizeNode ? ['width', 'height'] : []),
            ...(bindings.batchNode ? ['batch_size'] : []),
            ...(bindings.stepsNode ? ['steps'] : []),
            ...(bindings.cfgNode ? ['cfg'] : []),
            ...(bindings.seedNode ? ['seed'] : []),
            ...(bindings.framesNode ? ['frames'] : []),
            ...(bindings.loadImageNode ? ['image_url'] : []),
          ];
          return JSON.stringify({
            status: 'success',
            selected: match.name,
            nodeCount: Object.keys(match.workflow).length,
            nodeTypes: Object.entries(match.workflow).map(([id, n]) => `${id}:${n.class_type}`),
            controllableInputs,
            shapeSource: bindings.sizeNode ? 'explicit_dimensions' : 'input_image_or_fixed',
            detectedBindings: bindings,
          });
        }
        const cfg = await resolveImageCfg();
        const baseUrl = cfg.baseUrl || 'http://127.0.0.1:8188';
        try {
          const obj = await fetchComfyServerWorkflow(baseUrl, target);
          const imported = await importWorkflowObject(target, obj, 'server');
          if (!imported) return 'error: could not parse or convert workflow';
          const bindings = inspectComfyWorkflow(imported.workflow);
          const controllableInputs = [
            ...(bindings.positiveNode ? ['prompt'] : []),
            ...(bindings.negativeNode ? ['negative_prompt'] : []),
            ...(bindings.sizeNode ? ['width', 'height'] : []),
            ...(bindings.batchNode ? ['batch_size'] : []),
            ...(bindings.stepsNode ? ['steps'] : []),
            ...(bindings.cfgNode ? ['cfg'] : []),
            ...(bindings.seedNode ? ['seed'] : []),
            ...(bindings.framesNode ? ['frames'] : []),
            ...(bindings.loadImageNode ? ['image_url'] : []),
          ];
          return JSON.stringify({
            status: 'success',
            selected: imported.name,
            nodeCount: Object.keys(imported.workflow).length,
            nodeTypes: Object.entries(imported.workflow).map(([id, n]) => `${id}:${n.class_type}`),
            controllableInputs,
            shapeSource: bindings.sizeNode ? 'explicit_dimensions' : 'input_image_or_fixed',
            detectedBindings: bindings,
          });
        } catch (e) {
          return `error: ${e instanceof Error ? e.message : String(e)}`;
        }
      }
      if (action.action_type === 'INSPECT_WORKFLOW') {
        const wf = activeWorkflow;
        return JSON.stringify({
          activeWorkflow: wf
            ? {
                id: wf.id,
                name: wf.name,
                source: wf.source,
                nodeCount: Object.keys(wf.workflow).length,
                workflow: wf.workflow,
              }
            : null,
          detectedBindings: wf ? inspectComfyWorkflow(wf.workflow) : null,
          settings: {
            prompt,
            negativePrompt,
            width,
            height,
            batchSize,
            steps,
            frames,
            cfg: cfgScale,
            seed,
          },
          lastError: error,
          lastStatus: status,
        });
      }
      if (action.action_type === 'SET_PROMPT') {
        if (typeof p.prompt === 'string') setPrompt(p.prompt);
        if (typeof p.negative_prompt === 'string') setNegativePrompt(p.negative_prompt);
        return 'success';
      }
      if (action.action_type === 'SET_SETTINGS') {
        const applied: Record<string, number> = {};
        const ignored: string[] = [];
        const bindings = activeWorkflow ? inspectComfyWorkflow(activeWorkflow.workflow) : null;
        if (p.width !== undefined && Number.isFinite(Number(p.width))) {
          setWidth(Number(p.width));
          if (!bindings || bindings.sizeNode) applied.width = Number(p.width);
          else ignored.push('width (active workflow has no detected width/height node)');
        }
        if (p.height !== undefined && Number.isFinite(Number(p.height))) {
          setHeight(Number(p.height));
          if (!bindings || bindings.sizeNode) applied.height = Number(p.height);
          else ignored.push('height (active workflow has no detected width/height node)');
        }
        if (p.batch_size !== undefined && Number.isFinite(Number(p.batch_size))) {
          const val = Math.max(1, Math.min(8, Number(p.batch_size)));
          setBatchSize(val);
          if (!bindings || bindings.batchNode) applied.batch_size = val;
          else ignored.push('batch_size (active workflow has no detected batch_size node)');
        }
        if (p.steps !== undefined && Number.isFinite(Number(p.steps))) {
          setSteps(Number(p.steps));
          if (!bindings || bindings.stepsNode) applied.steps = Number(p.steps);
          else ignored.push('steps (active workflow has no detected steps node)');
        }
        if (p.frames !== undefined && Number.isFinite(Number(p.frames))) {
          setFrames(Number(p.frames));
          if (!bindings || bindings.framesNode) applied.frames = Number(p.frames);
          else ignored.push('frames (active workflow has no detected video frames node)');
        }
        if (p.cfg !== undefined && Number.isFinite(Number(p.cfg))) {
          setCfgScale(Number(p.cfg));
          if (!bindings || bindings.cfgNode) applied.cfg = Number(p.cfg);
          else ignored.push('cfg (active workflow has no detected cfg node)');
        }
        if (p.seed !== undefined && Number.isFinite(Number(p.seed))) {
          setSeed(Number(p.seed));
          if (!bindings || bindings.seedNode) applied.seed = Number(p.seed);
          else ignored.push('seed (active workflow has no detected seed node)');
        }
        setShowSettings(true);
        if (ignored.length > 0) {
          return JSON.stringify({
            ok: false,
            error: `Some requested settings are NOT supported by the active workflow and were ignored: ${ignored.join('; ')}. Choose a workflow that exposes those inputs (e.g. krea2_anypaint_workflow.json for outpaint/custom dimensions) or use RUN_RAW_WORKFLOW.`,
            applied,
            ignored,
          });
        }
        return JSON.stringify({
          ok: true,
          status: 'success',
          applied,
        });
      }
      if (action.action_type === 'RUN_RAW_WORKFLOW') {
        const raw = String(p.workflow_json || '').trim();
        if (!raw) return 'error: missing workflow_json';
        try {
          const parsed = JSON.parse(raw);
          if (!isComfyApiWorkflow(parsed)) {
            return 'error: workflow_json is not a valid ComfyUI API workflow object';
          }
          setRawJsonDraft(JSON.stringify(parsed, null, 2));
          const saved = await runWorkflowNow(parsed, {
            prompt: typeof p.prompt === 'string' ? p.prompt : undefined,
            imageUrl: typeof p.image_url === 'string' ? p.image_url : undefined,
          });
          return `success: generated ${saved.length} output(s): ${saved.map((s) => s.src).join(', ')} (call view_image on an image url to visually inspect it)`;
        } catch (e) {
          return `error: ${e instanceof Error ? e.message : String(e)}`;
        }
      }
      if (action.action_type === 'GENERATE') {
        const nextPrompt = typeof p.prompt === 'string' ? p.prompt : prompt;
        if (typeof p.prompt === 'string') setPrompt(p.prompt);
        let wfToRun: ComfyApiWorkflow | null = activeWorkflow?.workflow || null;
        if (typeof p.workflow_id === 'string' && p.workflow_id.trim()) {
          const reqId = p.workflow_id.trim();
          const savedMatch = workflows.find(
            (w) => w.id === reqId || w.name.toLowerCase() === reqId.toLowerCase(),
          );
          if (savedMatch) {
            setSelectedWorkflowId(savedMatch.id);
            wfToRun = savedMatch.workflow;
          } else {
            const cfg = await resolveImageCfg();
            try {
              const obj = await fetchComfyServerWorkflow(
                cfg.baseUrl || 'http://127.0.0.1:8188',
                reqId,
              );
              const imported = await importWorkflowObject(reqId, obj, 'server');
              if (!imported) return `error: could not parse or convert workflow "${reqId}"`;
              wfToRun = imported.workflow;
            } catch (e) {
              return `error: ${e instanceof Error ? e.message : String(e)}`;
            }
          }
        }
        if (wfToRun) {
          try {
            const saved = await runWorkflowNow(wfToRun, {
              prompt: nextPrompt,
              width: p.width !== undefined ? Number(p.width) : undefined,
              height: p.height !== undefined ? Number(p.height) : undefined,
              batchSize: p.batch_size !== undefined ? Number(p.batch_size) : undefined,
              steps: p.steps !== undefined ? Number(p.steps) : undefined,
              frames: p.frames !== undefined ? Number(p.frames) : undefined,
              cfg: p.cfg !== undefined ? Number(p.cfg) : undefined,
              seed: p.seed !== undefined ? Number(p.seed) : undefined,
              imageUrl: typeof p.image_url === 'string' ? p.image_url : undefined,
            });
            return `success: generated ${saved.length} output(s): ${saved.map((s) => s.src).join(', ')} (call view_image on an image url to visually inspect it)`;
          } catch (e) {
            return `error: ${e instanceof Error ? e.message : String(e)}`;
          }
        }
        const cfg = await resolveImageCfg();
        if (cfg.provider === 'comfyui') {
          const remote = await fetchComfyServerWorkflows(
            cfg.baseUrl || 'http://127.0.0.1:8188',
          ).catch(() => serverWorkflows);
          return `error: no ComfyUI workflow selected. Pick an appropriate workflow with SELECT_WORKFLOW (or pass workflow_id to GENERATE). Available: ${JSON.stringify(
            {
              saved: workflows.map((w) => ({ id: w.id, name: w.name })),
              comfyServerWorkflows: remote,
            },
          )}`;
        }
        if (!nextPrompt.trim()) {
          return 'error: missing prompt';
        }
        try {
          const { jobId } = await startImageJob({
            sessionPath: getSessionPath(),
            prompt: nextPrompt.trim(),
            config: cfg,
            imageId: generateId(),
            subdir: 'imagestudio/data/images',
          });
          await attachToImageJob(jobId);
          return 'success: image generated';
        } catch (e) {
          return `error: ${e instanceof Error ? e.message : String(e)}`;
        }
      }
      return `error: unknown action_type ${action.action_type}`;
    },
    [
      refreshGallery,
      resolveImageCfg,
      selectedWorkflowId,
      workflows,
      serverWorkflows,
      syncSettingsFromWorkflow,
      importWorkflowObject,
      runWorkflowNow,
      prompt,
      negativePrompt,
      width,
      height,
      batchSize,
      steps,
      frames,
      cfgScale,
      seed,
      error,
      status,
      activeWorkflow,
      attachToImageJob,
    ],
  );
  useAgentActionListener(APP_ID, handleAgentAction);

  const handleCancelJob = useCallback(() => {
    const id = activeJobIdRef.current;
    if (id) void cancelServerJob(id);
    detachRef.current?.abort();
    setBusy(false);
    setStatus('Cancelled');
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
        <div
          className={styles.panel}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOverWf(true);
          }}
          onDragLeave={() => setDragOverWf(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOverWf(false);
            const file = e.dataTransfer.files?.[0];
            if (file) void handleWorkflowFileDrop(file);
          }}
        >
          {/* Workflow-in-a-Box selector & drop bar */}
          <div
            className={`${styles.workflowBar} ${dragOverWf ? styles.workflowBarActive : ''}`}
            data-testid="studio-workflow-bar"
          >
            <select
              className={styles.workflowSelect}
              value={selectedWorkflowId}
              onChange={(e) => {
                const nextId = e.target.value;
                if (nextId.startsWith('server:')) {
                  void handleLoadServerWorkflow(nextId.slice('server:'.length));
                  return;
                }
                setSelectedWorkflowId(nextId);
                const found = workflows.find((w) => w.id === nextId);
                if (found) syncSettingsFromWorkflow(found.workflow);
              }}
              data-testid="studio-workflow-select"
            >
              {!imageCfg || imageCfg.provider === 'comfyui' ? (
                <option value="">Select a ComfyUI workflow…</option>
              ) : (
                <option value="default">Provider Default ({imageCfg.provider})</option>
              )}
              {workflows.length > 0 && (
                <optgroup label="Loaded Workflows">
                  {workflows.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.source.toUpperCase()})
                    </option>
                  ))}
                </optgroup>
              )}
              {serverWorkflows.length > 0 && (
                <optgroup label="ComfyUI Server">
                  {serverWorkflows.map((wf) => (
                    <option key={`server:${wf}`} value={`server:${wf}`}>
                      {wf}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <button
              type="button"
              className={styles.secondary}
              onClick={() => workflowFileInputRef.current?.click()}
              title="Drop or select a ComfyUI .json workflow or ComfyUI .png image"
              data-testid="studio-load-workflow-btn"
            >
              <FileJson size={13} /> Drop / Load .json or PNG
            </button>
            <button
              type="button"
              className={styles.secondary}
              onClick={() => void handleFetchServerWorkflows()}
              disabled={fetchingServerWfs}
              title="List saved workflows from your connected ComfyUI server"
              data-testid="studio-fetch-comfy-workflows"
            >
              <RefreshCw size={13} className={fetchingServerWfs ? styles.spin : ''} />
              ComfyUI Workflows
            </button>
            <button
              type="button"
              className={styles.secondary}
              onClick={() => {
                if (!showRawJson && activeWorkflow && !rawJsonDraft.trim()) {
                  setRawJsonDraft(JSON.stringify(activeWorkflow.workflow, null, 2));
                }
                setShowRawJson((v) => !v);
              }}
              title="View or run raw ComfyUI API workflow JSON"
              data-testid="studio-raw-json-toggle"
            >
              <Code size={13} /> Raw JSON
            </button>
            {activeWorkflow && (
              <button
                type="button"
                className={styles.secondary}
                onClick={() => {
                  const next = deleteWorkflowPreset(activeWorkflow.id);
                  setWorkflows(next);
                  setSelectedWorkflowId(
                    next[0]?.id || (imageCfg && imageCfg.provider !== 'comfyui' ? 'default' : ''),
                  );
                }}
                title="Remove saved workflow"
              >
                <Trash2 size={13} />
              </button>
            )}
            <input
              ref={workflowFileInputRef}
              type="file"
              accept=".json,.png,application/json,image/png"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleWorkflowFileDrop(file);
                e.target.value = '';
              }}
            />
          </div>

          {serverWorkflows.length > 0 && (
            <div className={styles.serverWorkflowList} data-testid="studio-server-workflows">
              {serverWorkflows.map((wfFile) => (
                <button
                  key={wfFile}
                  type="button"
                  className={styles.presetChip}
                  onClick={() => void handleLoadServerWorkflow(wfFile)}
                >
                  {wfFile}
                </button>
              ))}
            </div>
          )}

          <textarea
            className={styles.prompt}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Describe the image or video you want… (or drop a ComfyUI .json / .png anywhere here)"
            rows={3}
            data-testid="studio-prompt"
          />

          <div className={styles.row}>
            <button
              className={styles.primary}
              onClick={handleGenerate}
              disabled={busy || (!prompt.trim() && !activeWorkflow && !showRawJson)}
              data-testid="studio-generate"
            >
              {busy ? <Loader2 size={14} className={styles.spin} /> : <Sparkles size={14} />}
              {busy ? 'Generating…' : detectedBindings?.isVideo ? 'Generate Video' : 'Generate'}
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
            <button
              type="button"
              className={styles.secondary}
              onClick={() => setShowSettings((v) => !v)}
              data-testid="studio-settings-toggle"
            >
              <SlidersHorizontal size={13} />
              Settings
              {showSettings ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
            <span className={styles.hint}>
              {activeWorkflow
                ? `${activeWorkflow.name} · ${width}×${height}${batchSize > 1 ? ` · ×${batchSize}` : ''}`
                : 'Local ComfyUI · Krea 2'}
            </span>
          </div>

          {/* Collapsible Settings dropdown under prompt box */}
          {showSettings && (
            <div className={styles.settingsDropdown} data-testid="studio-settings-dropdown">
              <div className={styles.presetRow}>
                {RESOLUTION_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    className={styles.presetChip}
                    onClick={() => {
                      setWidth(p.w);
                      setHeight(p.h);
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <div className={styles.settingsGrid}>
                <label className={styles.settingField}>
                  <span>Width</span>
                  <input
                    type="number"
                    step={64}
                    min={256}
                    max={2048}
                    value={width}
                    onChange={(e) => setWidth(Number(e.target.value) || 1024)}
                    data-testid="studio-width"
                  />
                </label>
                <label className={styles.settingField}>
                  <span>Height</span>
                  <input
                    type="number"
                    step={64}
                    min={256}
                    max={2048}
                    value={height}
                    onChange={(e) => setHeight(Number(e.target.value) || 1024)}
                    data-testid="studio-height"
                  />
                </label>
                <label className={styles.settingField}>
                  <span>Images</span>
                  <input
                    type="number"
                    min={1}
                    max={8}
                    value={batchSize}
                    onChange={(e) =>
                      setBatchSize(Math.max(1, Math.min(8, Number(e.target.value) || 1)))
                    }
                    data-testid="studio-batch"
                  />
                </label>
                <label className={styles.settingField}>
                  <span>Steps</span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={steps}
                    onChange={(e) => setSteps(Math.max(1, Number(e.target.value) || 8))}
                    data-testid="studio-steps"
                  />
                </label>
                <label className={styles.settingField}>
                  <span>Frames / Time</span>
                  <input
                    type="number"
                    min={0}
                    max={300}
                    value={frames}
                    onChange={(e) => setFrames(Math.max(0, Number(e.target.value) || 0))}
                    data-testid="studio-frames"
                  />
                </label>
                <label className={styles.settingField}>
                  <span>CFG</span>
                  <input
                    type="number"
                    step={0.5}
                    min={0}
                    max={20}
                    value={cfgScale}
                    onChange={(e) => setCfgScale(Number(e.target.value) || 1)}
                    data-testid="studio-cfg"
                  />
                </label>
                <label className={styles.settingField}>
                  <span>Seed (-1 rand)</span>
                  <input
                    type="number"
                    value={seed}
                    onChange={(e) => setSeed(Number(e.target.value))}
                    data-testid="studio-seed"
                  />
                </label>
              </div>
              <label className={styles.settingField}>
                <span>Negative prompt</span>
                <input
                  type="text"
                  value={negativePrompt}
                  onChange={(e) => setNegativePrompt(e.target.value)}
                  placeholder="Optional negative prompt…"
                  data-testid="studio-negative-prompt"
                />
              </label>
              {imageCfg?.provider === 'comfyui' && (
                <div className={styles.serverCaps} data-testid="studio-server-caps">
                  <span className={styles.serverCapsLabel}>Server</span>
                  <span className={styles.serverCapsValue}>
                    {capsLoading
                      ? 'checking…'
                      : capsError
                        ? `unreachable — ${capsError}`
                        : serverCaps
                          ? `unets: ${serverCaps.unets} · clips: ${serverCaps.clips} · vaes: ${serverCaps.vaes} · workflows: ${serverCaps.workflows}`
                          : 'not checked'}
                  </span>
                  <button
                    type="button"
                    className={styles.serverCapsRefresh}
                    onClick={() => setCapsNonce((n) => n + 1)}
                    disabled={capsLoading}
                    aria-label="Refresh server capabilities"
                  >
                    <RefreshCw size={11} />
                  </button>
                </div>
              )}
            </div>
          )}

          {showRawJson && (
            <textarea
              className={styles.rawJsonBox}
              value={rawJsonDraft}
              onChange={(e) => setRawJsonDraft(e.target.value)}
              placeholder='Paste raw ComfyUI API workflow JSON here (e.g. { "3": { "class_type": "KSampler", "inputs": { ... } } })'
              data-testid="studio-raw-json"
            />
          )}

          <div className={styles.gallery}>
            {images.length === 0 && <div className={styles.empty}>No outputs yet.</div>}
            {images.map((img) => (
              <figure key={img.id} className={styles.card}>
                {img.isVideo ? (
                  <video
                    src={img.src}
                    className={styles.thumb}
                    autoPlay
                    loop
                    muted
                    playsInline
                    data-testid="studio-video"
                  />
                ) : (
                  <img
                    src={img.src}
                    alt={img.prompt}
                    className={styles.thumb}
                    data-testid="studio-image"
                  />
                )}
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
