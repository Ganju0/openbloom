/**
 * Image Generation API Client
 * Supports OpenAI (DALL-E), Gemini, and local ComfyUI (Krea 2).
 */

export type ImageGenProvider = 'openai' | 'gemini' | 'comfyui';

export interface ImageGenConfig {
  provider: ImageGenProvider;
  apiKey: string;
  baseUrl: string;
  model: string;
  customHeaders?: string;
}

export interface ImageGenResult {
  base64: string;
  mimeType: string;
}

import { logger } from './logger';
import { loadPersistedConfig } from './configPersistence';

const CONFIG_KEY = 'webuiapps-imagegen-config';

/** Same-origin proxy route; the target ComfyUI URL travels in a header. */
const COMFY_PROXY_PATH = '/api/comfy';

const DEFAULT_CONFIGS: Record<ImageGenProvider, Omit<ImageGenConfig, 'apiKey'>> = {
  openai: {
    provider: 'openai',
    baseUrl: 'https://api.openai.com',
    model: 'gpt-image-1.5',
  },
  gemini: {
    provider: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    model: 'gemini-3.1-flash-image-preview',
  },
  comfyui: {
    provider: 'comfyui',
    baseUrl: 'http://127.0.0.1:8188',
    model: 'krea2_turbo_fp8_scaled.safetensors',
  },
};

export function getDefaultImageGenConfig(
  provider: ImageGenProvider,
): Omit<ImageGenConfig, 'apiKey'> {
  return DEFAULT_CONFIGS[provider];
}

/**
 * Load image gen config — priority: local file (~/.openroom/config.json) > localStorage.
 * Falls back gracefully if the dev server API is unavailable.
 */
export async function loadImageGenConfig(): Promise<ImageGenConfig | null> {
  // 1. Try local file via dev-server API
  try {
    const persisted = await loadPersistedConfig();
    if (persisted?.imageGen) {
      localStorage.setItem(CONFIG_KEY, JSON.stringify(persisted.imageGen));
      return persisted.imageGen;
    }
  } catch {
    // API not available — fall through
  }

  // 2. Fall back to localStorage
  return loadImageGenConfigSync();
}

/** Synchronous read from localStorage cache. */
export function loadImageGenConfigSync(): ImageGenConfig | null {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveImageGenConfig(config: ImageGenConfig): void {
  localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
}

/** Parse custom headers, adding x-custom- prefix */
function parseCustomHeaders(raw?: string): Record<string, string> {
  if (!raw) return {};
  const headers: Record<string, string> = {};
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf(':');
    if (idx > 0) {
      const key = trimmed.slice(0, idx).trim().toLowerCase();
      const val = trimmed.slice(idx + 1).trim();
      headers[`x-custom-${key}`] = val;
    }
  }
  return headers;
}

export async function generateImage(
  prompt: string,
  config: ImageGenConfig,
  signal?: AbortSignal,
): Promise<ImageGenResult> {
  logger.info(
    'ImageGen',
    'generateImage called, provider:',
    config.provider,
    'model:',
    config.model,
    'prompt:',
    prompt.slice(0, 100),
  );
  if (config.provider === 'comfyui') {
    return generateImageComfyUI(prompt, config, signal);
  }
  if (config.provider === 'gemini') {
    return generateImageGemini(prompt, config);
  }
  return generateImageOpenAI(prompt, config);
}

// ─── ComfyUI / Krea 2 ──────────────────────────────────────────────────────────

/** Krea 2 Turbo defaults as installed by Comfy-Org/Krea-2. */
export const KREA2_DEFAULTS = {
  unet: 'krea2_turbo_fp8_scaled.safetensors',
  clip: 'qwen3vl_4b_fp8_scaled.safetensors',
  vae: 'qwen_image_vae.safetensors',
  width: 1280,
  height: 720,
  steps: 8,
  cfg: 1,
  sampler: 'euler',
  scheduler: 'simple',
};

export interface Krea2Options {
  unet?: string;
  clip?: string;
  vae?: string;
  width?: number;
  height?: number;
  steps?: number;
  cfg?: number;
  seed?: number;
  sampler?: string;
  scheduler?: string;
  lora?: string;
  loraStrength?: number;
}

interface ApiNode {
  class_type: string;
  inputs: Record<string, unknown>;
}

/**
 * Build a ComfyUI API-format text-to-image graph for Krea 2 Turbo.
 * Split loaders (UNET + CLIP type "krea2" + VAE), zeroed-out negative, 8-step sample.
 */
export function buildKrea2Workflow(
  prompt: string,
  options: Krea2Options = {},
): Record<string, ApiNode> {
  const o = { ...KREA2_DEFAULTS, ...options };
  const seed = o.seed ?? Math.floor(Math.random() * 1_000_000_000);

  const workflow: Record<string, ApiNode> = {
    '10': {
      class_type: 'UNETLoader',
      inputs: { unet_name: o.unet, weight_dtype: 'default' },
    },
    '11': {
      class_type: 'CLIPLoader',
      inputs: { clip_name: o.clip, type: 'krea2' },
    },
    '12': {
      class_type: 'VAELoader',
      inputs: { vae_name: o.vae },
    },
    '6': {
      class_type: 'CLIPTextEncode',
      inputs: { text: prompt, clip: ['11', 0] },
    },
    '13': {
      class_type: 'ConditioningZeroOut',
      inputs: { conditioning: ['6', 0] },
    },
    '5': {
      class_type: 'EmptyLatentImage',
      inputs: { width: o.width, height: o.height, batch_size: 1 },
    },
    '3': {
      class_type: 'KSampler',
      inputs: {
        model: ['10', 0],
        seed,
        steps: o.steps,
        cfg: o.cfg,
        sampler_name: o.sampler,
        scheduler: o.scheduler,
        denoise: 1,
        positive: ['6', 0],
        negative: ['13', 0],
        latent_image: ['5', 0],
      },
    },
    '8': {
      class_type: 'VAEDecode',
      inputs: { samples: ['3', 0], vae: ['12', 0] },
    },
    '9': {
      class_type: 'SaveImage',
      inputs: { images: ['8', 0], filename_prefix: 'openroom' },
    },
  };

  if (o.lora) {
    workflow['14'] = {
      class_type: 'LoraLoaderModelOnly',
      inputs: { model: ['10', 0], lora_name: o.lora, strength_model: o.loraStrength ?? 1 },
    };
    (workflow['3'].inputs as Record<string, unknown>).model = ['14', 0];
  }

  return workflow;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Fetch a ComfyUI URL through the same-origin proxy. */
async function comfyFetch(
  baseUrl: string,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const target = `${baseUrl.replace(/\/+$/, '')}${path}`;
  const res = await fetch(COMFY_PROXY_PATH, {
    ...init,
    headers: {
      ...(init.headers as Record<string, string> | undefined),
      'X-Comfy-Target-URL': target,
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`ComfyUI ${path} -> ${res.status} ${text}`.slice(0, 300));
  }
  return res;
}

/** Fetch the list of installed files a ComfyUI loader accepts, e.g. UNETLoader.unet_name. */
async function comfyNodeOptions(
  baseUrl: string,
  node: string,
  input: string,
  signal?: AbortSignal,
): Promise<string[]> {
  try {
    const res = await comfyFetch(baseUrl, `/object_info/${encodeURIComponent(node)}`, { signal });
    const info = (await res.json()) as Record<
      string,
      { input?: { required?: Record<string, unknown[]> } }
    >;
    const spec = info?.[node]?.input?.required?.[input];
    return Array.isArray(spec?.[0]) ? (spec[0] as unknown[]).map(String) : [];
  } catch {
    return [];
  }
}

/** Fail with an actionable message instead of ComfyUI's raw "not in list" validation error. */
async function assertComfyModel(
  baseUrl: string,
  node: string,
  input: string,
  value: string,
  signal?: AbortSignal,
): Promise<void> {
  const installed = await comfyNodeOptions(baseUrl, node, input, signal);
  if (installed.length === 0 || installed.includes(value)) return;
  const sample = installed.slice(0, 8).join(', ');
  throw new Error(
    `ComfyUI has no ${input} "${value}" installed. Available: ${sample}` +
      `${installed.length > 8 ? ` (+${installed.length - 8} more)` : ''}. ` +
      'Pick an installed model in Settings → Image generation.',
  );
}

/** Model files the connected ComfyUI can actually see, for a settings diagnostics line. */
export interface ComfyServerCapabilities {
  unets: string[];
  clips: string[];
  vaes: string[];
}

export async function fetchComfyServerCapabilities(
  baseUrl: string,
  signal?: AbortSignal,
): Promise<ComfyServerCapabilities> {
  const [unets, clips, vaes] = await Promise.all([
    comfyNodeOptions(baseUrl, 'UNETLoader', 'unet_name', signal),
    comfyNodeOptions(baseUrl, 'CLIPLoader', 'clip_name', signal),
    comfyNodeOptions(baseUrl, 'VAELoader', 'vae_name', signal),
  ]);
  return { unets, clips, vaes: vaes.filter((name) => name !== 'pixel_space') };
}

interface ComfyHistoryEntry {
  status?: { status_str?: string; messages?: unknown };
  outputs?: Record<
    string,
    { images?: Array<{ filename: string; subfolder?: string; type?: string }> }
  >;
}

async function generateImageComfyUI(
  prompt: string,
  config: ImageGenConfig,
  signal?: AbortSignal,
): Promise<ImageGenResult> {
  const baseUrl = config.baseUrl.replace(/\/+$/, '');
  const unet = config.model?.trim() || KREA2_DEFAULTS.unet;

  await assertComfyModel(baseUrl, 'UNETLoader', 'unet_name', unet, signal);

  const clientId = `openroom-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const workflow = buildKrea2Workflow(prompt, { unet });

  logger.info('ImageGen', 'ComfyUI submit:', baseUrl, 'unet:', unet);
  const submitRes = await comfyFetch(baseUrl, '/prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: workflow, client_id: clientId }),
    signal,
  });
  const submit = (await submitRes.json()) as { prompt_id?: string; node_errors?: unknown };
  if (!submit.prompt_id) {
    throw new Error(`ComfyUI rejected prompt: ${JSON.stringify(submit.node_errors ?? submit)}`);
  }
  const promptId = submit.prompt_id;

  const deadline = Date.now() + 180_000;
  let entry: ComfyHistoryEntry | undefined;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new DOMException('Image generation cancelled', 'AbortError');
    const histRes = await comfyFetch(baseUrl, `/history/${encodeURIComponent(promptId)}`, {
      signal,
    });
    const hist = (await histRes.json()) as Record<string, ComfyHistoryEntry>;
    if (hist[promptId]) {
      entry = hist[promptId];
      break;
    }
    await sleep(1200);
  }

  if (!entry) {
    throw new Error(`ComfyUI timed out waiting for prompt ${promptId}`);
  }
  if (entry.status?.status_str === 'error') {
    throw new Error(`ComfyUI execution error: ${JSON.stringify(entry.status.messages ?? {})}`);
  }

  let image: { filename: string; subfolder?: string; type?: string } | undefined;
  for (const node of Object.values(entry.outputs ?? {})) {
    if (node.images?.length) {
      image = node.images[0];
      break;
    }
  }
  if (!image) {
    throw new Error('ComfyUI produced no image');
  }

  const query = new URLSearchParams({
    filename: image.filename,
    subfolder: image.subfolder ?? '',
    type: image.type ?? 'output',
  });
  const viewRes = await comfyFetch(baseUrl, `/view?${query.toString()}`, { signal });
  const buffer = await viewRes.arrayBuffer();
  const mimeType = viewRes.headers.get('content-type')?.split(';')[0] || 'image/png';

  return { base64: arrayBufferToBase64(buffer), mimeType };
}

// ─── Cloud providers ───────────────────────────────────────────────────────────

async function generateImageOpenAI(
  prompt: string,
  config: ImageGenConfig,
): Promise<ImageGenResult> {
  const targetUrl = `${config.baseUrl}/v1/images/generations`;
  const body = {
    model: config.model,
    prompt,
    n: 1,
    response_format: 'b64_json',
  };

  const res = await fetch('/api/llm-proxy', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
      'X-LLM-Target-URL': targetUrl,
      ...parseCustomHeaders(config.customHeaders),
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Image API error ${res.status}: ${text}`);
  }

  const data = await res.json();
  const b64 = data.data?.[0]?.b64_json;
  if (!b64) throw new Error('No image data in response');

  return { base64: b64, mimeType: 'image/png' };
}

async function generateImageGemini(
  prompt: string,
  config: ImageGenConfig,
): Promise<ImageGenResult> {
  const targetUrl = `${config.baseUrl}/v1beta/models/${config.model}:generateContent`;
  const body = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      responseModalities: ['IMAGE'],
    },
  };

  const res = await fetch('/api/llm-proxy', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': config.apiKey,
      'X-LLM-Target-URL': targetUrl,
      ...parseCustomHeaders(config.customHeaders),
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Gemini Image API error ${res.status}: ${text}`);
  }

  const data = await res.json();
  const parts = data.candidates?.[0]?.content?.parts || [];
  const imagePart = parts.find(
    (p: { inlineData?: { data: string; mimeType: string } }) => p.inlineData,
  );
  if (!imagePart?.inlineData) throw new Error('No image data in Gemini response');

  return {
    base64: imagePart.inlineData.data,
    mimeType: imagePart.inlineData.mimeType || 'image/png',
  };
}
