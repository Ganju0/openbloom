/**
 * MiniMax H3 image-to-video through ComfyUI.
 * Uses the installed H3 turbo graph (8-step LoRA) with first = last frame for
 * seamless idle loops.
 */

import type { ImageGenConfig } from './imageGenClient';
import { H3_I2V_WORKFLOW_TEMPLATE } from './h3Workflow';

export interface H3VideoOptions {
  config: ImageGenConfig;
  imageUrl: string;
  prompt: string;
  seconds?: number;
  aspectRatio?: string;
  signal?: AbortSignal;
}

export interface H3VideoResult {
  base64: string;
  mimeType: string;
  filename: string;
}

const COMFY_PROXY_PATH = '/api/comfy';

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function uploadImage(
  baseUrl: string,
  imageUrl: string,
  signal?: AbortSignal,
): Promise<string> {
  const imgRes = await fetch(imageUrl, { signal });
  if (!imgRes.ok) throw new Error(`Could not load source image (${imgRes.status})`);
  const blob = await imgRes.blob();
  const form = new FormData();
  form.append('image', blob, `openroom-source.${blob.type.includes('jpeg') ? 'jpg' : 'png'}`);
  form.append('overwrite', 'true');
  const res = await comfyFetch(baseUrl, '/upload/image', { method: 'POST', body: form, signal });
  const data = (await res.json()) as { name?: string };
  if (!data.name) throw new Error('ComfyUI upload returned no filename');
  return data.name;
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

export async function generateH3Video(options: H3VideoOptions): Promise<H3VideoResult> {
  const {
    config,
    imageUrl,
    prompt,
    seconds = 4,
    aspectRatio = '16:9 (Widescreen)',
    signal,
  } = options;
  const baseUrl = config.baseUrl;
  if (signal?.aborted) throw new DOMException('Video generation cancelled', 'AbortError');

  const imageName = await uploadImage(baseUrl, imageUrl, signal);
  if (signal?.aborted) throw new DOMException('Video generation cancelled', 'AbortError');

  const workflow = JSON.parse(JSON.stringify(H3_I2V_WORKFLOW_TEMPLATE)) as Record<
    string,
    { class_type: string; inputs: Record<string, unknown> }
  >;
  workflow['114'].inputs.image = imageName;
  workflow['105:104'].inputs.prompt = prompt;
  workflow['105:104'].inputs.last_frame = ['114', 0];
  workflow['105:104'].inputs.first_frame = ['114', 0];
  workflow['115'].inputs.aspect_ratio = aspectRatio;
  workflow['105:111'].inputs.value = seconds;
  workflow['105:126'].inputs.value = true;
  workflow['105:15'].inputs.noise_seed = Math.floor(Math.random() * 1_000_000_000);

  const submitRes = await comfyFetch(baseUrl, '/prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: workflow,
      client_id: `openroom-h3-${Date.now()}`,
    }),
    signal,
  });
  const submit = (await submitRes.json()) as { prompt_id?: string; node_errors?: unknown };
  if (!submit.prompt_id) {
    throw new Error(`ComfyUI rejected H3 graph: ${JSON.stringify(submit.node_errors ?? submit)}`);
  }

  const deadline = Date.now() + 600_000;
  let entry:
    | {
        outputs?: Record<
          string,
          { images?: VideoFile[]; videos?: VideoFile[]; gifs?: VideoFile[] }
        >;
        status?: { status_str?: string; messages?: unknown };
      }
    | undefined;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new DOMException('Video generation cancelled', 'AbortError');
    const histRes = await comfyFetch(baseUrl, `/history/${encodeURIComponent(submit.prompt_id)}`, {
      signal,
    });
    const hist = (await histRes.json()) as Record<string, typeof entry>;
    if (hist[submit.prompt_id]) {
      entry = hist[submit.prompt_id];
      break;
    }
    await sleep(2000);
  }
  if (!entry) throw new Error('ComfyUI H3 timed out');
  if (entry.status?.status_str === 'error') {
    throw new Error(`ComfyUI H3 error: ${JSON.stringify(entry.status.messages ?? {})}`);
  }

  const files =
    Object.values(entry.outputs ?? {}).flatMap((o) => [
      ...(o.images ?? []),
      ...(o.videos ?? []),
      ...(o.gifs ?? []),
    ]) ?? [];
  const file = files.find((f) => f.filename);
  if (!file) throw new Error('ComfyUI H3 produced no video');

  const query = new URLSearchParams({
    filename: file.filename,
    subfolder: file.subfolder ?? '',
    type: file.type ?? 'output',
  });
  const viewRes = await comfyFetch(baseUrl, `/view?${query.toString()}`, { signal });
  const mimeType = viewRes.headers.get('content-type')?.split(';')[0] || 'video/mp4';
  const buffer = await viewRes.arrayBuffer();
  return {
    base64: arrayBufferToBase64(buffer),
    mimeType,
    filename: file.filename,
  };
}

interface VideoFile {
  filename: string;
  subfolder?: string;
  type?: string;
}
