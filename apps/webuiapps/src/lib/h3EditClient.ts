/**
 * MiniMax H3 reference-image editing through ComfyUI.
 * Direct prompt (no LLM expansion), first image = reference, 1.5 MP.
 */

import type { ImageGenConfig, ImageGenResult } from './imageGenClient';
import { H3_EDIT_WORKFLOW_TEMPLATE } from './h3EditWorkflow';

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

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function uploadImage(
  baseUrl: string,
  imageUrl: string,
  signal?: AbortSignal,
): Promise<string> {
  const res = await fetch(imageUrl, { signal });
  if (!res.ok) throw new Error(`Could not load reference image (${res.status})`);
  const blob = await res.blob();
  const form = new FormData();
  form.append('image', blob, `openroom-edit.${blob.type.includes('jpeg') ? 'jpg' : 'png'}`);
  form.append('overwrite', 'true');
  const up = await comfyFetch(baseUrl, '/upload/image', { method: 'POST', body: form, signal });
  const data = (await up.json()) as { name?: string };
  if (!data.name) throw new Error('ComfyUI upload returned no filename');
  return data.name;
}

export async function editImageWithH3(options: {
  config: ImageGenConfig;
  imageUrl: string;
  prompt: string;
  signal?: AbortSignal;
}): Promise<ImageGenResult> {
  const { config, imageUrl, prompt, signal } = options;
  if (signal?.aborted) throw new DOMException('Image edit cancelled', 'AbortError');

  const imageName = await uploadImage(config.baseUrl, imageUrl, signal);
  const workflow = JSON.parse(JSON.stringify(H3_EDIT_WORKFLOW_TEMPLATE)) as Record<
    string,
    { class_type: string; inputs: Record<string, unknown> }
  >;
  workflow['43'].inputs.value = prompt;
  workflow['45'].inputs.image = imageName;
  workflow['61'].inputs.value = false;
  workflow['38'].inputs.seed = Math.floor(Math.random() * 1_000_000_000);

  const submitRes = await comfyFetch(config.baseUrl, '/prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: workflow,
      client_id: `openroom-edit-${Date.now()}`,
    }),
    signal,
  });
  const submit = (await submitRes.json()) as { prompt_id?: string; node_errors?: unknown };
  if (!submit.prompt_id) {
    throw new Error(
      `ComfyUI rejected H3 edit graph: ${JSON.stringify(submit.node_errors ?? submit)}`,
    );
  }

  const deadline = Date.now() + 300_000;
  let entry:
    | {
        outputs?: Record<
          string,
          { images?: Array<{ filename: string; subfolder?: string; type?: string }> }
        >;
        status?: { status_str?: string; messages?: unknown };
      }
    | undefined;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new DOMException('Image edit cancelled', 'AbortError');
    const histRes = await comfyFetch(
      config.baseUrl,
      `/history/${encodeURIComponent(submit.prompt_id)}`,
      { signal },
    );
    const hist = (await histRes.json()) as Record<string, typeof entry>;
    if (hist[submit.prompt_id]) {
      entry = hist[submit.prompt_id];
      break;
    }
    await sleep(1500);
  }
  if (!entry) throw new Error('ComfyUI H3 edit timed out');
  if (entry.status?.status_str === 'error') {
    throw new Error(`ComfyUI H3 edit error: ${JSON.stringify(entry.status.messages ?? {})}`);
  }
  const image = Object.values(entry.outputs ?? {})
    .flatMap((o) => o.images ?? [])
    .find((f) => f.filename);
  if (!image) throw new Error('ComfyUI H3 edit produced no image');
  const query = new URLSearchParams({
    filename: image.filename,
    subfolder: image.subfolder ?? '',
    type: image.type ?? 'output',
  });
  const viewRes = await comfyFetch(config.baseUrl, `/view?${query.toString()}`, { signal });
  const mimeType = viewRes.headers.get('content-type')?.split(';')[0] || 'image/png';
  const buffer = await viewRes.arrayBuffer();
  return { base64: arrayBufferToBase64(buffer), mimeType };
}
