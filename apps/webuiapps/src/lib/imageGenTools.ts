/**
 * Image Generation Tool — LLM tool independent of the App system.
 * Generates images and saves them as real image files to disk storage.
 */

import * as idb from './diskStorage';
import { getSessionPath } from './sessionPath';
import { generateImage, type ImageGenConfig } from './imageGenClient';
import { logger } from './logger';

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

export function getVisionToolDefinitions(): Array<{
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
        name: 'list_album_images',
        description:
          'List images and videos saved in the current character’s Album and Image Studio gallery (newest first), returning id, prompt, src URL, and timestamp. Use this to browse the Album, then call view_image to visually inspect any image.',
        parameters: {
          type: 'object',
          properties: {
            limit: {
              type: 'number',
              description: 'Maximum number of recent items to return (default 20, max 100).',
            },
          },
          required: [],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'view_image',
        description:
          'Load an image into your vision context so you can actually see and describe/evaluate it. Accepts an image URL (e.g. /api/session-data?path=... from Image Studio, generate_image, edit_image, or list_album_images) or an image id from list_album_images.',
        parameters: {
          type: 'object',
          properties: {
            image_url: {
              type: 'string',
              description:
                'Image URL (/api/session-data?path=..., /..., data:...) or Album image id.',
            },
          },
          required: ['image_url'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'capture_ui_screenshot',
        description:
          'Capture a live screenshot of the current OpenBloom desktop/app UI and attach it to your vision context so you can visually inspect layout, open windows, bugs, or themes.',
        parameters: {
          type: 'object',
          properties: {},
          required: [],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'read_debug_log',
        description:
          'Read the tail of the OpenBloom debug log (browser logger entries plus server errors, including image-generation and ComfyUI failures). Use it to diagnose why a generation, an app action, or a backend call failed.',
        parameters: {
          type: 'object',
          properties: {
            lines: {
              type: 'number',
              description: 'Trailing log lines to return (default 200, max 2000).',
            },
          },
          required: [],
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
    logger.error(
      'ImageGen',
      'generate_image failed:',
      err instanceof Error ? err.message : String(err),
    );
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
