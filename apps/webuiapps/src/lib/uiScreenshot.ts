/**
 * Lightweight client-side UI screenshot capture (no external dependencies, no browser screen-share prompt).
 * Renders the live DOM + wallpaper + Live2D canvas into a compact JPEG data URL for vision-capable LLMs.
 */

export interface UiScreenshotResult {
  dataUrl: string;
  width: number;
  height: number;
  kb: number;
}

function collectSameOriginCss(): string {
  const chunks: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const rules = sheet.cssRules;
      if (!rules) continue;
      for (const rule of Array.from(rules)) {
        chunks.push(rule.cssText);
      }
    } catch {
      // skip cross-origin stylesheets
    }
  }
  return chunks.join('\n');
}

function cloneDomForSvg(): HTMLElement {
  const root = document.getElementById('root') || document.body;
  const clone = root.cloneNode(true) as HTMLElement;

  // Strip scripts, iframes (not renderable inside SVG foreignObject), and cross-origin media
  clone.querySelectorAll('script, iframe, video').forEach((el) => {
    if (el.tagName === 'IFRAME') {
      const placeholder = document.createElement('div');
      placeholder.style.cssText =
        'width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:rgba(20,24,34,0.85);color:#cbd5e1;font-size:13px;font-family:sans-serif;';
      placeholder.textContent = `[Embedded Frame: ${(el as HTMLIFrameElement).title || 'App'}]`;
      el.replaceWith(placeholder);
    } else {
      el.remove();
    }
  });

  // Neutralize cross-origin <img> tags so the SVG image doesn't taint the canvas
  const origin = window.location.origin;
  clone.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src') || '';
    if (src && !src.startsWith('data:') && !src.startsWith('/') && !src.startsWith(origin)) {
      img.removeAttribute('src');
    }
  });

  // Sync live input/textarea values into attributes so they appear in the clone
  const origInputs = root.querySelectorAll('input, textarea');
  const cloneInputs = clone.querySelectorAll('input, textarea');
  origInputs.forEach((orig, idx) => {
    const target = cloneInputs[idx];
    if (!target) return;
    if (orig instanceof HTMLTextAreaElement) {
      target.textContent = orig.value;
    } else if (orig instanceof HTMLInputElement) {
      target.setAttribute('value', orig.value);
    }
  });

  return clone;
}

export async function captureUiScreenshot(maxWidth = 1280): Promise<UiScreenshotResult> {
  const vw = Math.max(1, window.innerWidth);
  const vh = Math.max(1, window.innerHeight);
  const scale = Math.min(1, maxWidth / vw);
  const outW = Math.max(1, Math.round(vw * scale));
  const outH = Math.max(1, Math.round(vh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  // 1. Base background fill
  ctx.fillStyle = '#0f1117';
  ctx.fillRect(0, 0, outW, outH);

  // 2. Draw Live2D canvas underneath if visible
  const live2dCanvas = document.querySelector(
    '[data-testid="live2d-canvas"]',
  ) as HTMLCanvasElement | null;
  if (live2dCanvas && live2dCanvas.width > 0 && live2dCanvas.height > 0) {
    try {
      ctx.drawImage(live2dCanvas, 0, 0, outW, outH);
    } catch {
      // ignore if WebGL buffer isn't preserved
    }
  }

  // 3. Render DOM via SVG foreignObject
  try {
    const css = collectSameOriginCss();
    const cloned = cloneDomForSvg();
    const xhtml = new XMLSerializer().serializeToString(cloned);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${vw}" height="${vh}">
      <foreignObject width="100%" height="100%">
        <div xmlns="http://www.w3.org/1999/xhtml" style="width:${vw}px;height:${vh}px;overflow:hidden;position:relative;">
          <style>${css}</style>
          ${xhtml}
        </div>
      </foreignObject>
    </svg>`;
    const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('SVG snapshot render failed'));
        el.src = url;
      });
      ctx.drawImage(img, 0, 0, outW, outH);
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    // Fallback: draw visible window & panel outlines so the LLM still gets spatial layout
    ctx.strokeStyle = 'rgba(255,255,255,0.4)';
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = '14px sans-serif';
    document.querySelectorAll('[data-testid]').forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 24) return;
      ctx.strokeRect(rect.x * scale, rect.y * scale, rect.width * scale, rect.height * scale);
    });
  }

  const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
  const kb = Math.max(1, Math.round((dataUrl.length * 3) / 4 / 1024));
  return { dataUrl, width: outW, height: outH, kb };
}
