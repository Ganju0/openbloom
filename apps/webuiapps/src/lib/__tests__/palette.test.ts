import { describe, it, expect } from 'vitest';
import { paletteFromPixels } from '../palette';

function pixels(colors: Array<[number, number, number, number]>): Uint8ClampedArray {
  const out = new Uint8ClampedArray(colors.length * 4);
  colors.forEach(([r, g, b, count], i) => {
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = 255;
    // count is expanded by the caller; keep the alpha opaque
    void count;
  });
  return out;
}

function expand(colors: Array<[number, number, number, number]>): Uint8ClampedArray {
  const flat: Array<[number, number, number, number]> = [];
  for (const [r, g, b, count] of colors) {
    for (let i = 0; i < count; i++) flat.push([r, g, b, 255]);
  }
  return pixels(flat);
}

function channelSum(hex: string): number {
  const v = hex.replace('#', '');
  const n = Number.parseInt(v, 16);
  return ((n >> 16) & 255) + ((n >> 8) & 255) + (n & 255);
}

describe('paletteFromPixels', () => {
  it('builds a dark theme from dark pixels', () => {
    const p = paletteFromPixels(
      expand([
        [22, 30, 58, 220],
        [235, 120, 40, 40],
      ]),
    );
    expect(p.bg).toMatch(/^#[0-9a-f]{6}$/);
    expect(p.accent).toMatch(/^#[0-9a-f]{6}$/);
    expect(channelSum(p.bg)).toBeLessThan(300);
    expect(channelSum(p.text)).toBeGreaterThan(450);
  });

  it('builds a light theme from light pixels', () => {
    const p = paletteFromPixels(
      expand([
        [248, 244, 232, 220],
        [175, 110, 70, 40],
      ]),
    );
    expect(channelSum(p.bg)).toBeGreaterThan(600);
    expect(channelSum(p.text)).toBeLessThan(300);
  });

  it('falls back when there are no opaque samples', () => {
    const p = paletteFromPixels(new Uint8ClampedArray(0));
    expect(p.bg).toBe('#1e1e2e');
    expect(p.accent).toBe('#5b8def');
  });
});
