/* eslint-env node */
/**
 * Server-side image and video generation (ComfyUI Krea 2, OpenAI, Gemini,
 * MiniMax H3 image edit, and MiniMax H3 image-to-video).
 *
 * Runs directly on the Node server so generations survive mobile tab sleep
 * or browser closes and persist straight into the user's session storage.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkUserStorageQuota, getUserSessionsDir, sanitizeRelPath } from './dataStore.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(HERE, 'public');
const H3_I2V_WORKFLOW = JSON.parse(
  readFileSync(join(HERE, 'src/lib/h3Workflow.json'), 'utf8'),
);
const H3_EDIT_WORKFLOW = JSON.parse(
  readFileSync(join(HERE, 'src/lib/h3EditWorkflow.json'), 'utf8'),
);

export const KREA2_DEFAULTS = {
  unet: 'krea2_turbo_fp8_scaled.safetensors',
  clip: 'qwen3vl_4b_fp8_scaled.safetensors',
  vae: 'qwen_image_vae.safetensors',
  lora: '',
  loraStrength: 1.0,
  width: 1280,
  height: 720,
  steps: 8,
  cfg: 1.0,
  sampler: 'euler',
  scheduler: 'simple',
};

function sleep(ms, signal) {
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function parseCustomHeaders(raw) {
  if (!raw || typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string') out[k] = v;
      }
      return out;
    }
  } catch {
    // ignore invalid custom headers
  }
  return {};
}

export function mimeToExt(mime) {
  const m = String(mime || '').toLowerCase();
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('webp')) return 'webp';
  if (m.includes('gif')) return 'gif';
  if (m.includes('webm')) return 'webm';
  if (m.includes('mp4')) return 'mp4';
  return 'png';
}

export function buildKrea2Workflow(prompt, options = {}) {
  const o = { ...KREA2_DEFAULTS, ...options };
  const seed = o.seed ?? Math.floor(Math.random() * 1_000_000_000);
  const workflow = {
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
    workflow['3'].inputs.model = ['14', 0];
  }
  return workflow;
}

async function comfyFetch(baseUrl, path, init = {}) {
  const target = `${String(baseUrl || '').replace(/\/+$/, '')}${path}`;
  const res = await fetch(target, init);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`ComfyUI ${path} -> ${res.status} ${text}`.slice(0, 300));
  }
  return res;
}

async function comfyNodeOptions(baseUrl, node, input, signal) {
  try {
    const res = await comfyFetch(baseUrl, `/object_info/${encodeURIComponent(node)}`, { signal });
    const info = await res.json();
    const spec = info?.[node]?.input?.required?.[input];
    return Array.isArray(spec?.[0]) ? spec[0].map(String) : [];
  } catch {
    return [];
  }
}

async function assertComfyModel(baseUrl, node, input, value, signal) {
  const installed = await comfyNodeOptions(baseUrl, node, input, signal);
  if (installed.length === 0 || installed.includes(value)) return;
  const sample = installed.slice(0, 8).join(', ');
  throw new Error(
    `ComfyUI has no ${input} "${value}" installed. Available: ${sample}` +
      `${installed.length > 8 ? ` (+${installed.length - 8} more)` : ''}. ` +
      'Pick an installed model in Settings → Image generation.',
  );
}

export async function resolveImageBytes(imageUrl, user, signal) {
  const raw = String(imageUrl || '').trim();
  if (!raw) throw new Error('Missing source image URL');

  if (raw.startsWith('data:')) {
    const match = /^data:([^;,]+)?;base64,(.+)$/s.exec(raw);
    if (!match) throw new Error('Invalid data URL for source image');
    return {
      buffer: Buffer.from(match[2], 'base64'),
      mimeType: match[1] || 'image/png',
    };
  }

  const extToMime = (filePath) => {
    const ext = filePath.split('.').pop()?.toLowerCase() || 'png';
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
    if (ext === 'webp') return 'image/webp';
    if (ext === 'gif') return 'image/gif';
    if (ext === 'mp4' || ext === 'webm' || ext === 'mov') return `video/${ext}`;
    return 'image/png';
  };

  if (raw.startsWith('/api/session-data')) {
    const parsed = new URL(raw, 'http://localhost');
    const relPath = sanitizeRelPath(parsed.searchParams.get('path') || '');
    const filePath = join(getUserSessionsDir(user), relPath);
    if (!existsSync(filePath)) throw new Error(`Session image not found: ${relPath}`);
    return { buffer: readFileSync(filePath), mimeType: extToMime(filePath) };
  }

  if (raw.startsWith('/')) {
    const clean = raw.split('?')[0].replace(/^\/+/, '').replace(/\.\./g, '');
    const filePath = join(PUBLIC_DIR, clean);
    if (existsSync(filePath)) {
      return { buffer: readFileSync(filePath), mimeType: extToMime(filePath) };
    }
  }

  if (/^https?:\/\//i.test(raw)) {
    const res = await fetch(raw, { signal });
    if (!res.ok) throw new Error(`Could not load source image (${res.status})`);
    const mimeType = res.headers.get('content-type')?.split(';')[0] || 'image/png';
    const buffer = Buffer.from(await res.arrayBuffer());
    return { buffer, mimeType };
  }

  throw new Error(`Unsupported source image URL: ${raw.slice(0, 80)}`);
}

/**
 * List images/videos stored in the current character session's Album and Image Studio galleries.
 */
export function listAlbumImagesServer({ user, sessionPath, limit = 30 }) {
  const baseSessionsDir = getUserSessionsDir(user);
  const safeSession = sessionPath ? sanitizeRelPath(sessionPath) : '';
  const sessionRoot = safeSession ? join(baseSessionsDir, safeSession) : baseSessionsDir;

  const byId = new Map();
  const jsonDirs = [
    join(sessionRoot, 'apps', 'imagestudio', 'data', 'images'),
    join(sessionRoot, 'apps', 'album', 'data', 'images'),
    join(sessionRoot, 'apps', 'imagestudio', 'images'),
    join(sessionRoot, 'apps', 'album', 'images'),
  ];

  for (const dir of jsonDirs) {
    if (!existsSync(dir)) continue;
    let files = [];
    try {
      files = readdirSync(dir).filter((f) => f.endsWith('.json'));
    } catch {
      continue;
    }
    for (const file of files) {
      try {
        const parsed = JSON.parse(readFileSync(join(dir, file), 'utf8'));
        if (!parsed || typeof parsed !== 'object' || !parsed.src) continue;
        const id = String(parsed.id || file.replace(/\.json$/i, ''));
        const existing = byId.get(id);
        byId.set(id, {
          id,
          src: parsed.src,
          prompt: parsed.prompt || existing?.prompt || '',
          createdAt: Number(parsed.createdAt || existing?.createdAt || 0),
          ...(parsed.isVideo || existing?.isVideo ? { isVideo: true } : {}),
        });
      } catch {
        // skip unreadable entry
      }
    }
  }

  // Also include any raw image files in generated-images/ or imagestudio/data/images/ not already indexed
  const mediaDirs = [
    { dir: join(sessionRoot, 'apps', 'generated-images'), relPrefix: 'apps/generated-images' },
    {
      dir: join(sessionRoot, 'apps', 'imagestudio', 'data', 'images'),
      relPrefix: 'apps/imagestudio/data/images',
    },
  ];
  for (const { dir, relPrefix } of mediaDirs) {
    if (!existsSync(dir)) continue;
    let files = [];
    try {
      files = readdirSync(dir).filter((f) => /\.(png|jpe?g|webp|gif)$/i.test(f));
    } catch {
      continue;
    }
    for (const file of files) {
      const id = file.replace(/\.[^.]+$/, '');
      if (byId.has(id)) continue;
      const relPath = safeSession ? `${safeSession}/${relPrefix}/${file}` : `${relPrefix}/${file}`;
      const src = `/api/session-data?path=${encodeURIComponent(relPath)}`;
      byId.set(id, {
        id,
        src,
        prompt: '',
        createdAt: 0,
      });
    }
  }

  const maxItems = Math.max(1, Math.min(100, Number(limit) || 30));
  return Array.from(byId.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, maxItems);
}

async function uploadImageToComfy(baseUrl, imageUrl, user, signal) {
  const { buffer, mimeType } = await resolveImageBytes(imageUrl, user, signal);
  const blob = new Blob([buffer], { type: mimeType });
  const ext = mimeToExt(mimeType);
  const form = new FormData();
  form.append('image', blob, `openroom-source.${ext}`);
  form.append('overwrite', 'true');
  const res = await comfyFetch(baseUrl, '/upload/image', {
    method: 'POST',
    body: form,
    signal,
  });
  const data = await res.json();
  if (!data?.name) throw new Error('ComfyUI upload returned no filename');
  return data.name;
}

async function generateImageComfyUI(prompt, config, signal, onStatus) {
  const baseUrl = String(config.baseUrl || process.env.COMFY_URL || 'http://127.0.0.1:8188').replace(
    /\/+$/,
    '',
  );
  const unet = config.model?.trim() || KREA2_DEFAULTS.unet;
  await assertComfyModel(baseUrl, 'UNETLoader', 'unet_name', unet, signal);
  const workflow = buildKrea2Workflow(prompt, { unet });
  const clientId = `openroom-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  onStatus?.('Submitting to ComfyUI…');
  const submitRes = await comfyFetch(baseUrl, '/prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: workflow, client_id: clientId }),
    signal,
  });
  const submit = await submitRes.json();
  if (!submit?.prompt_id) {
    throw new Error(`ComfyUI rejected prompt: ${JSON.stringify(submit?.node_errors ?? submit)}`);
  }
  const promptId = submit.prompt_id;

  onStatus?.('Generating image…');
  const deadline = Date.now() + 180_000;
  let entry;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new DOMException('Image generation cancelled', 'AbortError');
    const histRes = await comfyFetch(baseUrl, `/history/${encodeURIComponent(promptId)}`, {
      signal,
    });
    const hist = await histRes.json();
    if (hist?.[promptId]) {
      entry = hist[promptId];
      break;
    }
    await sleep(1200, signal);
  }
  if (!entry) throw new Error(`ComfyUI timed out waiting for prompt ${promptId}`);
  if (entry.status?.status_str === 'error') {
    throw new Error(`ComfyUI execution error: ${JSON.stringify(entry.status.messages ?? {})}`);
  }

  let image;
  for (const node of Object.values(entry.outputs ?? {})) {
    if (node?.images?.length) {
      image = node.images[0];
      break;
    }
  }
  if (!image) throw new Error('ComfyUI produced no image');

  const query = new URLSearchParams({
    filename: image.filename,
    subfolder: image.subfolder ?? '',
    type: image.type ?? 'output',
  });
  const viewRes = await comfyFetch(baseUrl, `/view?${query.toString()}`, { signal });
  const buffer = Buffer.from(await viewRes.arrayBuffer());
  const mimeType = viewRes.headers.get('content-type')?.split(';')[0] || 'image/png';
  return { buffer, base64: buffer.toString('base64'), mimeType };
}

async function generateImageOpenAI(prompt, config, signal) {
  const baseUrl = String(config.baseUrl || 'https://api.openai.com').replace(/\/+$/, '');
  const targetUrl = `${baseUrl}/v1/images/generations`;
  const res = await fetch(targetUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
      ...parseCustomHeaders(config.customHeaders),
    },
    body: JSON.stringify({
      model: config.model,
      prompt,
      n: 1,
      response_format: 'b64_json',
    }),
    signal,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Image API error ${res.status}: ${text.slice(0, 300)}`);
  }
  const data = await res.json();
  const b64 = data?.data?.[0]?.b64_json;
  if (!b64) throw new Error('No image data in response');
  const buffer = Buffer.from(b64, 'base64');
  return { buffer, base64: b64, mimeType: 'image/png' };
}

async function generateImageGemini(prompt, config, signal) {
  const baseUrl = String(config.baseUrl || 'https://generativelanguage.googleapis.com').replace(
    /\/+$/,
    '',
  );
  const targetUrl = `${baseUrl}/v1beta/models/${config.model}:generateContent`;
  const res = await fetch(targetUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': config.apiKey,
      ...parseCustomHeaders(config.customHeaders),
    },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseModalities: ['IMAGE'] },
    }),
    signal,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Gemini Image API error ${res.status}: ${text.slice(0, 300)}`);
  }
  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const imgPart = parts.find((p) => p?.inlineData?.data);
  if (!imgPart?.inlineData?.data) throw new Error('No image data in Gemini response');
  const b64 = imgPart.inlineData.data;
  const mimeType = imgPart.inlineData.mimeType || 'image/png';
  return { buffer: Buffer.from(b64, 'base64'), base64: b64, mimeType };
}

export async function generateImageServer(prompt, config, signal, onStatus) {
  if (!config || (config.provider !== 'comfyui' && !config.apiKey)) {
    throw new Error('Image generation not configured, please set up in Settings');
  }
  if (config.provider === 'comfyui') {
    return generateImageComfyUI(prompt, config, signal, onStatus);
  }
  if (config.provider === 'gemini') {
    onStatus?.('Generating image with Gemini…');
    return generateImageGemini(prompt, config, signal);
  }
  onStatus?.('Generating image with OpenAI…');
  return generateImageOpenAI(prompt, config, signal);
}

export async function editImageH3Server({ config, imageUrl, prompt, user, signal, onStatus }) {
  if (!config || config.provider !== 'comfyui') {
    throw new Error('Image editing requires the local ComfyUI provider');
  }
  const baseUrl = String(config.baseUrl || process.env.COMFY_URL || 'http://127.0.0.1:8188').replace(
    /\/+$/,
    '',
  );
  onStatus?.('Uploading reference image…');
  const imageName = await uploadImageToComfy(baseUrl, imageUrl, user, signal);
  const workflow = JSON.parse(JSON.stringify(H3_EDIT_WORKFLOW));
  workflow['43'].inputs.value = prompt;
  workflow['45'].inputs.image = imageName;
  workflow['61'].inputs.value = false;
  workflow['38'].inputs.seed = Math.floor(Math.random() * 1_000_000_000);

  onStatus?.('Editing image with MiniMax H3…');
  const submitRes = await comfyFetch(baseUrl, '/prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: workflow, client_id: `openroom-edit-${Date.now()}` }),
    signal,
  });
  const submit = await submitRes.json();
  if (!submit?.prompt_id) {
    throw new Error(
      `ComfyUI rejected H3 edit graph: ${JSON.stringify(submit?.node_errors ?? submit)}`,
    );
  }

  const deadline = Date.now() + 300_000;
  let entry;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new DOMException('Image edit cancelled', 'AbortError');
    const histRes = await comfyFetch(baseUrl, `/history/${encodeURIComponent(submit.prompt_id)}`, {
      signal,
    });
    const hist = await histRes.json();
    if (hist?.[submit.prompt_id]) {
      entry = hist[submit.prompt_id];
      break;
    }
    await sleep(1500, signal);
  }
  if (!entry) throw new Error('ComfyUI H3 edit timed out');
  if (entry.status?.status_str === 'error') {
    throw new Error(`ComfyUI H3 edit error: ${JSON.stringify(entry.status.messages ?? {})}`);
  }

  let image;
  for (const node of Object.values(entry.outputs ?? {})) {
    if (node?.images?.length) {
      image = node.images[0];
      break;
    }
  }
  if (!image) throw new Error('ComfyUI H3 edit produced no image');

  const query = new URLSearchParams({
    filename: image.filename,
    subfolder: image.subfolder ?? '',
    type: image.type ?? 'output',
  });
  const viewRes = await comfyFetch(baseUrl, `/view?${query.toString()}`, { signal });
  const buffer = Buffer.from(await viewRes.arrayBuffer());
  const mimeType = viewRes.headers.get('content-type')?.split(';')[0] || 'image/png';
  return { buffer, base64: buffer.toString('base64'), mimeType };
}

export async function generateVideoH3Server({
  config,
  imageUrl,
  prompt,
  seconds = 4,
  aspectRatio = '16:9 (Widescreen)',
  user,
  signal,
  onStatus,
}) {
  if (!config || config.provider !== 'comfyui') {
    throw new Error('H3 video runs on the local ComfyUI provider');
  }
  const baseUrl = String(config.baseUrl || process.env.COMFY_URL || 'http://127.0.0.1:8188').replace(
    /\/+$/,
    '',
  );

  onStatus?.('Uploading source image…');
  const imageName = await uploadImageToComfy(baseUrl, imageUrl, user, signal);

  const workflow = JSON.parse(JSON.stringify(H3_I2V_WORKFLOW));
  workflow['114'].inputs.image = imageName;
  workflow['105:104'].inputs.prompt = prompt;
  workflow['105:104'].inputs.last_frame = ['114', 0];
  workflow['105:104'].inputs.first_frame = ['114', 0];
  workflow['115'].inputs.aspect_ratio = aspectRatio;
  workflow['105:111'].inputs.value = seconds;
  workflow['105:126'].inputs.value = true;
  workflow['105:15'].inputs.noise_seed = Math.floor(Math.random() * 1_000_000_000);

  onStatus?.('Rendering with MiniMax H3 (a few minutes)…');
  const submitRes = await comfyFetch(baseUrl, '/prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: workflow, client_id: `openroom-h3-${Date.now()}` }),
    signal,
  });
  const submit = await submitRes.json();
  if (!submit?.prompt_id) {
    throw new Error(`ComfyUI rejected H3 graph: ${JSON.stringify(submit?.node_errors ?? submit)}`);
  }

  const deadline = Date.now() + 600_000;
  let entry;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new DOMException('Video generation cancelled', 'AbortError');
    const histRes = await comfyFetch(baseUrl, `/history/${encodeURIComponent(submit.prompt_id)}`, {
      signal,
    });
    const hist = await histRes.json();
    if (hist?.[submit.prompt_id]) {
      entry = hist[submit.prompt_id];
      break;
    }
    await sleep(2000, signal);
  }
  if (!entry) throw new Error('ComfyUI H3 timed out');
  if (entry.status?.status_str === 'error') {
    throw new Error(`ComfyUI H3 error: ${JSON.stringify(entry.status.messages ?? {})}`);
  }

  const files = Object.values(entry.outputs ?? {}).flatMap((o) => [
    ...(o?.images ?? []),
    ...(o?.videos ?? []),
    ...(o?.gifs ?? []),
  ]);
  const file = files.find((f) => f?.filename);
  if (!file) throw new Error('ComfyUI H3 produced no video');

  onStatus?.('Downloading rendered video…');
  const query = new URLSearchParams({
    filename: file.filename,
    subfolder: file.subfolder ?? '',
    type: file.type ?? 'output',
  });
  const viewRes = await comfyFetch(baseUrl, `/view?${query.toString()}`, { signal });
  const mimeType = viewRes.headers.get('content-type')?.split(';')[0] || 'video/mp4';
  const buffer = Buffer.from(await viewRes.arrayBuffer());
  return { buffer, mimeType, filename: file.filename };
}

export function saveGeneratedImageToSession({
  user,
  sessionPath,
  buffer,
  mimeType,
  prompt,
  imageId,
  subdir = 'generated-images',
}) {
  const quota = checkUserStorageQuota(user, buffer.length);
  if (!quota.allowed) throw new Error(quota.error || 'Storage quota exceeded');
  const safeSession = sanitizeRelPath(sessionPath || '');
  const sessionsDir = getUserSessionsDir(user);
  const id = imageId || `img-${Date.now()}`;
  const ext = mimeToExt(mimeType);
  const fileName = `${id}.${ext}`;
  const relImgPath = safeSession
    ? `${safeSession}/apps/${subdir}/${fileName}`
    : `apps/${subdir}/${fileName}`;
  const fullImgPath = join(sessionsDir, relImgPath);
  mkdirSync(dirname(fullImgPath), { recursive: true });
  writeFileSync(fullImgPath, buffer);

  const src = `/api/session-data?path=${encodeURIComponent(relImgPath)}`;
  const entry = { id, prompt, src, createdAt: Date.now() };
  const entryJson = JSON.stringify(entry);

  for (const gallery of ['album/data/images', 'imagestudio/data/images']) {
    const relMeta = safeSession
      ? `${safeSession}/apps/${gallery}/${id}.json`
      : `apps/${gallery}/${id}.json`;
    const fullMeta = join(sessionsDir, relMeta);
    mkdirSync(dirname(fullMeta), { recursive: true });
    writeFileSync(fullMeta, entryJson, 'utf8');
  }

  return entry;
}

export function saveGeneratedVideoToSession({
  user,
  sessionPath,
  characterId,
  buffer,
  mimeType,
  filename,
}) {
  const quota = checkUserStorageQuota(user, buffer.length);
  if (!quota.allowed) throw new Error(quota.error || 'Storage quota exceeded');
  const sessionsDir = getUserSessionsDir(user);
  const ext = mimeToExt(mimeType) === 'webm' ? 'webm' : 'mp4';
  const name = `h3-${Date.now()}.${ext}`;
  const safeChar = characterId ? sanitizeRelPath(characterId) : '';
  const safeSession = sanitizeRelPath(sessionPath || '');
  const relPath = safeChar
    ? `_characters/${safeChar}/apps/videos/${name}`
    : safeSession
      ? `${safeSession}/apps/videos/${name}`
      : `apps/videos/${name}`;
  const fullPath = join(sessionsDir, relPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, buffer);
  return {
    src: `/api/session-data?path=${encodeURIComponent(relPath)}`,
    storagePath: relPath,
    filename: filename || name,
    mimeType: mimeType || 'video/mp4',
  };
}
