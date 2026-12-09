/**
 * Live2D Runtime Loader & Model Discovery
 *
 * Lazy-loads vendored Cubism 4 Core + PixiJS 6 + pixi-live2d-display from /vendor/live2d/
 * only when a character uses Live2D (zero startup overhead for non-Live2D characters).
 */

export interface Live2DModelInfo {
  id: string;
  name: string;
  modelFile: string;
  modelUrl: string;
  iconUrl?: string;
  expressions: Array<{ name: string; file: string }>;
  motions: Array<{ name: string; file: string }>;
}

let runtimePromise: Promise<void> | null = null;

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[data-live2d-src="${src}"]`);
    if (existing) {
      if ((existing as HTMLScriptElement).dataset.loaded === '1') {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error(`Failed to load ${src}`)), {
        once: true,
      });
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = false;
    script.dataset.live2dSrc = src;
    script.onload = () => {
      script.dataset.loaded = '1';
      resolve();
    };
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(script);
  });
}

export const LIVE2D_SDK_URL = 'https://www.live2d.com/en/sdk/download/web/';

export class Live2DRuntimeMissingError extends Error {
  constructor() {
    super(
      'Live2D Cubism Core is not installed yet. Download the free Live2D Cubism SDK for Web and import live2dcubismcore.min.js.',
    );
    this.name = 'Live2DRuntimeMissingError';
  }
}

export async function checkLive2DRuntimeInstalled(): Promise<boolean> {
  try {
    const res = await fetch('/api/live2d/runtime/status', { cache: 'no-store' });
    if (!res.ok) return false;
    const data = (await res.json()) as { installed?: boolean };
    return Boolean(data.installed);
  } catch {
    return false;
  }
}

export async function uploadLive2DCoreFile(file: File): Promise<void> {
  const buf = await file.arrayBuffer();
  const res = await fetch('/api/live2d/runtime/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/javascript' },
    body: buf,
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Upload failed (${res.status})`);
  }
  runtimePromise = null;
}

export function ensureLive2DRuntime(): Promise<void> {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      const installed = await checkLive2DRuntimeInstalled();
      if (!installed) {
        throw new Live2DRuntimeMissingError();
      }
      await loadScript('/api/live2d/runtime/live2dcubismcore.min.js');
      await loadScript('/vendor/live2d/pixi.min.js');
      await loadScript('/vendor/live2d/cubism4.min.js');
    })().catch((err) => {
      runtimePromise = null;
      throw err;
    });
  }
  return runtimePromise;
}

export async function fetchLive2DModels(): Promise<Live2DModelInfo[]> {
  try {
    const res = await fetch('/api/live2d', { cache: 'no-store' });
    if (!res.ok) return [];
    const data = (await res.json()) as { models?: Live2DModelInfo[] };
    return Array.isArray(data.models) ? data.models : [];
  } catch {
    return [];
  }
}

/** Pick the best matching expression name available on this Live2D model for an emotion or UI event. */
export function pickExpressionForMood(
  mood: string,
  available: Array<{ name: string }>,
): string | null {
  if (available.length === 0) return null;
  const names = available.map((e) => e.name);
  const candidatesByMood: Record<string, string[]> = {
    happy: ['开心兴奋', '星星眼', '双手比耶', 'love', '爱心眼', '兔牙'],
    shy: ['脸红', 'love', '爱心眼', '＞＜', '吐舌'],
    angry: ['生气', '黑脸', '屑屑眼', '感叹号'],
    depressing: ['悲伤', '哭', '流泪', '阴暗', '晕晕'],
    peaceful: ['情绪花花', '鲸鱼', '圆眼镜'],
    thinking: ['加载', '问号', '圆眼镜', '方眼镜', '黑框眼镜', '单片眼镜'],
    surprised: ['感叹号', '星星眼', '圈圈眼', '流汗', '流冷汗'],
    pet: ['脸红', 'love', '开心兴奋', '爱心眼', '＞＜'],
  };
  const candidates = candidatesByMood[mood.toLowerCase()] || [];
  for (const c of candidates) {
    const hit = names.find((n) => n.toLowerCase() === c.toLowerCase() || n.includes(c));
    if (hit) return hit;
  }
  return null;
}

/** Pick an interactive motion group for tap/pet/UI reactions. */
export function pickReactionMotion(
  kind: 'head' | 'body' | 'window',
  available: Array<{ name: string }>,
): string | null {
  if (available.length === 0) return null;
  const names = available.map((m) => m.name).filter((n) => !/^idle$/i.test(n));
  if (names.length === 0) return null;
  const preferred: Record<typeof kind, string[]> = {
    head: ['splash', '喷水', 'bubble', 'chuipaopao', '默认手切举手', '狗尾草切换出来'],
    body: ['selfie', '自拍', 'selfieQuick', 'aidale', '竖手指切出来动画', 'ketchup'],
    window: ['openLid', '开盖', 'selfieQuick', '竖手指切出来动画', 'splash'],
  };
  const list = preferred[kind];
  for (const key of list) {
    const found = names.find((n) => n.toLowerCase().includes(key.toLowerCase()));
    if (found) return found;
  }
  return names[Math.floor(Math.random() * names.length)];
}
