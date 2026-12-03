/**
 * Image Generation Tool — LLM tool independent of the App system.
 * Generates images and saves them as real image files to disk storage.
 */

import * as idb from './diskStorage';
import { getSessionPath } from './sessionPath';
import { generateImage, type ImageGenConfig } from './imageGenClient';

const TOOL_NAME = 'generate_image';
const IMAGES_DIR = 'generated-images';

function mimeToExt(mime: string): string {
  const map: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
  };
  return map[mime] || 'png';
}

/** Build an accessible URL for a file stored via session-data API */
export interface ImageStateEvent {
  status: 'queued' | 'generating' | 'done' | 'error';
  prompt?: string;
  src?: string;
  id?: string;
  error?: string;
}

function emitImageState(detail: ImageStateEvent): void {
  try {
    window.dispatchEvent(new CustomEvent('openroom-image-state', { detail }));
  } catch {
    // non-browser context
  }
}

function buildFileUrl(filePath: string): string {
  const session = getSessionPath();
  const cleaned = filePath.startsWith('/') ? filePath.slice(1) : filePath;
  const fullPath = session ? `${session}/apps/${cleaned}` : `apps/${cleaned}`;
  return `/api/session-data?path=${encodeURIComponent(fullPath)}`;
}

export function getImageGenToolDefinitions(): Array<{
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, unknown>;
      required: string[];
    };
  };
}> {
  return [
    {
      type: 'function',
      function: {
        name: TOOL_NAME,
        description:
          'Generate an image from a text prompt. The image is saved to the Album and Image Studio galleries (not shown inline in chat). Returns a url. Show it to the user on the canvas or in an HTML app when useful. Do not change the wallpaper unless the user explicitly asks.',
        parameters: {
          type: 'object',
          properties: {
            prompt: {
              type: 'string',
              description: 'Detailed description of the image to generate',
            },
          },
          required: ['prompt'],
        },
      },
    },
  ];
}

export function isImageGenTool(toolName: string): boolean {
  return toolName === TOOL_NAME;
}

export async function executeImageGenTool(
  params: Record<string, string>,
  config: ImageGenConfig | null,
  signal?: AbortSignal,
): Promise<{ result: string; dataUrl?: string }> {
  if (!config || (config.provider !== 'comfyui' && !config.apiKey)) {
    return { result: 'error: image generation not configured, please set up in Settings' };
  }

  const prompt = params.prompt || '';
  const imageId = `img-${Date.now()}`;
  emitImageState({ status: 'queued', prompt, id: imageId });
  emitImageState({ status: 'generating', prompt, id: imageId });
  let imageResult;
  try {
    imageResult = await generateImage(prompt, config, signal);
  } catch (err) {
    emitImageState({
      status: 'error',
      prompt,
      id: imageId,
      error:
        (err as { name?: string })?.name === 'AbortError'
          ? 'cancelled'
          : err instanceof Error
            ? err.message
            : String(err),
    });
    throw err;
  }
  const ext = mimeToExt(imageResult.mimeType);
  const fileName = `${imageId}.${ext}`;
  const filePath = `${IMAGES_DIR}/${fileName}`;
  const dataUrl = `data:${imageResult.mimeType};base64,${imageResult.base64}`;

  let src = dataUrl;
  try {
    await idb.putBinaryFile(filePath, imageResult.base64, imageResult.mimeType);
    src = buildFileUrl(filePath);
  } catch {
    // keep dataUrl fallback
  }

  // Surface every generated image in both the Album and the Image Studio galleries.
  // (Upstream only saved it under generated-images; the Album is read-only and expects
  // the agent to write image metadata, which it rarely did.)
  const entry = {
    id: imageId,
    prompt,
    src,
    createdAt: Date.now(),
  };
  try {
    await idb.putTextFilesByJSON({
      files: [
        { path: 'apps/album/data/images', name: `${imageId}.json`, content: JSON.stringify(entry) },
        {
          path: 'apps/imagestudio/data/images',
          name: `${imageId}.json`,
          content: JSON.stringify(entry),
        },
      ],
    });
  } catch {
    // gallery copy is best-effort
  }
  try {
    window.dispatchEvent(new CustomEvent('openroom-gallery-updated'));
  } catch {
    // non-browser context
  }

  emitImageState({ status: 'done', prompt, id: imageId, src });
  return { result: `success: image generated, url=${src}`, dataUrl };
}
