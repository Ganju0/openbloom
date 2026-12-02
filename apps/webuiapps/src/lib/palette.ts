/**
 * Derive a chat theme from a character card image.
 * Pure pixel math so it can be unit-tested; extraction is best-effort and the
 * caller should fall back to a preset when the image is CORS-blocked.
 */

import type { ThemePalette } from './themes';

interface Bucket {
  r: number;
  g: number;
  b: number;
  count: number;
}

function clamp(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function toHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => clamp(v).toString(16).padStart(2, '0')).join('')}`;
}

function parseHex(hex: string): [number, number, number] {
  const v = hex.replace('#', '');
  const full = v.length === 3 ? v.replace(/./g, '$&$&') : v;
  const n = Number.parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(a: string, b: string, t: number): string {
  const [ar, ag, ab] = parseHex(a);
  const [br, bg, bb] = parseHex(b);
  return toHex(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t);
}

function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function saturation(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return max === 0 ? 0 : (max - min) / max;
}

export function paletteFromPixels(data: ArrayLike<number>): ThemePalette {
  const buckets = new Map<string, Bucket>();
  let samples = 0;
  let lumSum = 0;

  for (let i = 0; i + 3 < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 128) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const max = Math.max(r, g, b);
    if (max > 246 && Math.min(r, g, b) > 246) continue; // ignore flat white
    const key = `${r >> 4},${g >> 4},${b >> 4}`;
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.r += r;
      bucket.g += g;
      bucket.b += b;
      bucket.count++;
    } else {
      buckets.set(key, { r, g, b, count: 1 });
    }
    samples++;
    lumSum += (max + Math.min(r, g, b)) / 510;
  }

  if (!samples || !buckets.size) {
    return {
      bg: '#1e1e2e',
      bg2: '#181825',
      surface: '#313244',
      border: '#45475a',
      text: '#cdd6f4',
      textMuted: '#a6adc8',
      accent: '#5b8def',
      danger: '#f38ba8',
      success: '#a6e3a1',
      warning: '#f9e2af',
    };
  }

  const colors = [...buckets.values()]
    .map((b) => ({ r: b.r / b.count, g: b.g / b.count, b: b.b / b.count, count: b.count }))
    .sort((x, y) => y.count - x.count)
    .slice(0, 24);

  const dominant = colors[0];
  const domHex = toHex(dominant.r, dominant.g, dominant.b);
  const isLight = lumSum / samples > 0.62;

  const accentColor =
    colors
      .map((c) => ({
        hex: toHex(c.r, c.g, c.b),
        sat: saturation(c.r, c.g, c.b) * Math.log2(c.count + 1),
      }))
      .sort((x, y) => y.sat - x.sat)[0]?.hex || (isLight ? '#3b6ea5' : '#5b8def');

  let accent = accentColor;
  if (luminance(accent) < 0.18) accent = mix(accent, '#ffffff', 0.35);
  if (luminance(accent) > 0.82) accent = mix(accent, '#000000', 0.25);

  if (isLight) {
    const bg = mix(domHex, '#ffffff', 0.82);
    return {
      bg,
      bg2: mix(bg, '#000000', 0.06),
      surface: mix(bg, '#000000', 0.1),
      border: mix(bg, '#000000', 0.18),
      text: mix(mix(domHex, '#000000', 0.75), '#111111', 0.8),
      textMuted: mix(mix(domHex, '#000000', 0.45), '#111111', 0.6),
      accent,
      danger: mix(accent, '#d20f39', 0.8),
      success: mix(accent, '#40a02b', 0.8),
      warning: mix(accent, '#df8e1d', 0.8),
    };
  }

  const bg = mix(domHex, '#000000', 0.72);
  return {
    bg,
    bg2: mix(domHex, '#000000', 0.84),
    surface: mix(domHex, '#000000', 0.5),
    border: mix(domHex, '#000000', 0.32),
    text: mix('#ffffff', accent, 0.08),
    textMuted: mix('#ffffff', accent, 0.3),
    accent,
    danger: '#f38ba8',
    success: '#a6e3a1',
    warning: '#f9e2af',
  };
}

/** Extract a palette from an image URL. Rejects if the canvas is CORS-blocked. */
export function extractPaletteFromImage(url: string): Promise<ThemePalette> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const size = 64;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable');
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);
        resolve(paletteFromPixels(data));
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    };
    img.onerror = () => reject(new Error('Could not load image'));
    img.src = url;
  });
}
