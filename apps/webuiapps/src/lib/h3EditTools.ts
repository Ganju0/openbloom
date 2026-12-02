/**
 * edit_image tool — MiniMax H3 reference-image edit.
 * The reference defaults to the active character's avatar when omitted.
 */

import * as idb from './diskStorage';
import { getSessionPath } from './sessionPath';
import { editImageWithH3 } from './h3EditClient';
import type { ImageGenConfig } from './imageGenClient';

const TOOL_NAME = 'edit_image';
const IMAGES_DIR = 'generated-images';

function emitImageState(detail: {
  status: 'queued' | 'generating' | 'done' | 'error';
  prompt?: string;
  src?: string;
  id?: string;
  error?: string;
}): void {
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

function mimeToExt(mime: string): string {
  if (mime.includes('jpeg')) return 'jpg';
  if (mime.includes('webp')) return 'webp';
  return 'png';
}

export function getH3EditToolDefinitions(): Array<{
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
          "Edit an existing image with MiniMax H3 using a reference-exact prompt. Use for scene changes, outfits, props, time of day, or transforming the character image while preserving identity. The result is saved to Album and Image Studio (not shown inline). Provide image_url, or omit it to use the active character's image.",
        parameters: {
          type: 'object',
          properties: {
            prompt: {
              type: 'string',
              description:
                'A precise description of the edited result, e.g. "the same woman in a red raincoat on a neon city street at night".',
            },
            image_url: {
              type: 'string',
              description: 'Reference image URL; omit to use the active character image.',
            },
          },
          required: ['prompt'],
        },
      },
    },
  ];
}

export function isH3EditTool(name: string): boolean {
  return name === TOOL_NAME;
}

export async function executeH3EditTool(
  params: Record<string, string>,
  config: ImageGenConfig | null,
  defaultImageUrl: string | undefined,
  signal?: AbortSignal,
): Promise<{ result: string; dataUrl?: string }> {
  if (!config || config.provider !== 'comfyui') {
    return { result: 'error: image editing requires the local ComfyUI provider' };
  }
  const prompt = (params.prompt || '').trim();
  const imageUrl = (params.image_url || defaultImageUrl || '').trim();
  if (!prompt) return { result: 'error: prompt is required' };
  if (!imageUrl) return { result: 'error: no reference image (image_url or character avatar)' };

  const imageId = `edit-${Date.now()}`;
  emitImageState({ status: 'queued', prompt, id: imageId });
  emitImageState({ status: 'generating', prompt, id: imageId });
  let result;
  try {
    result = await editImageWithH3({ config, imageUrl, prompt, signal });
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

  const dataUrl = `data:${result.mimeType};base64,${result.base64}`;
  let src = dataUrl;
  const fileName = `${imageId}.${mimeToExt(result.mimeType)}`;
  try {
    await idb.putBinaryFile(`${IMAGES_DIR}/${fileName}`, result.base64, result.mimeType);
    src = buildFileUrl(`${IMAGES_DIR}/${fileName}`);
  } catch {
    // keep data URL
  }
  const entry = { id: imageId, prompt, src, createdAt: Date.now() };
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
  return { result: `success: image edited, url=${src}`, dataUrl };
}
