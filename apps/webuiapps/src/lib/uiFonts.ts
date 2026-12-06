/**
 * UI font selection, dynamic webfont loading, and server-persisted custom font uploads
 * (.otf, .ttf, .woff2, .woff).
 */

export interface UiFontPreset {
  id: string;
  label: string;
  note: string;
  family: string;
  googleSpec?: string;
}

export interface UploadedFont {
  id: string; // "uploaded:<fileName>"
  name: string;
  fileName: string;
  url: string;
  format: string;
}

export const SYSTEM_FONT_STACK =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

export const UI_FONT_PRESETS: UiFontPreset[] = [
  {
    id: 'system',
    label: 'System Default',
    note: 'Native OS UI font',
    family: SYSTEM_FONT_STACK,
  },
  {
    id: 'm-plus-1p',
    label: 'M PLUS 1p',
    note: 'Japanese neo-grotesk (closest free match to New Rodin)',
    family: `'M PLUS 1p', 'Hiragino Kaku Gothic ProN', 'Yu Gothic', ${SYSTEM_FONT_STACK}`,
    googleSpec: 'M+PLUS+1p:wght@400;500;700',
  },
  {
    id: 'zen-kaku-gothic-new',
    label: 'Zen Kaku Gothic New',
    note: 'Crisp modern Japanese gothic sans',
    family: `'Zen Kaku Gothic New', 'Hiragino Kaku Gothic ProN', ${SYSTEM_FONT_STACK}`,
    googleSpec: 'Zen+Kaku+Gothic+New:wght@400;500;700',
  },
  {
    id: 'noto-sans-jp',
    label: 'Noto Sans JP',
    note: 'Clean neutral Japanese & Latin sans',
    family: `'Noto Sans JP', ${SYSTEM_FONT_STACK}`,
    googleSpec: 'Noto+Sans+JP:wght@400;500;600;700',
  },
  {
    id: 'inter',
    label: 'Inter',
    note: 'Crisp modern UI sans',
    family: `'Inter', ${SYSTEM_FONT_STACK}`,
    googleSpec: 'Inter:wght@400;500;600;700',
  },
  {
    id: 'plus-jakarta-sans',
    label: 'Plus Jakarta Sans',
    note: 'Friendly geometric sans',
    family: `'Plus Jakarta Sans', ${SYSTEM_FONT_STACK}`,
    googleSpec: 'Plus+Jakarta+Sans:wght@400;500;600;700',
  },
  {
    id: 'space-grotesk',
    label: 'Space Grotesk',
    note: 'Geometric technical sans',
    family: `'Space Grotesk', ${SYSTEM_FONT_STACK}`,
    googleSpec: 'Space+Grotesk:wght@400;500;600;700',
  },
  {
    id: 'outfit',
    label: 'Outfit',
    note: 'Smooth rounded geometric sans',
    family: `'Outfit', ${SYSTEM_FONT_STACK}`,
    googleSpec: 'Outfit:wght@400;500;600;700',
  },
  {
    id: 'atkinson-hyperlegible',
    label: 'Atkinson Hyperlegible',
    note: 'High-clarity low-fatigue reading sans',
    family: `'Atkinson Hyperlegible Next', 'Atkinson Hyperlegible', ${SYSTEM_FONT_STACK}`,
    googleSpec: 'Atkinson+Hyperlegible+Next:wght@400;500;600;700',
  },
  {
    id: 'lora',
    label: 'Lora',
    note: 'Editorial serif for story & roleplay',
    family: "'Lora', Georgia, 'Times New Roman', serif",
    googleSpec: 'Lora:ital,wght@0,400;0,500;0,600;0,700;1,400',
  },
  {
    id: 'jetbrains-mono',
    label: 'JetBrains Mono',
    note: 'Clean developer monospace',
    family: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
    googleSpec: 'JetBrains+Mono:wght@400;500;600;700',
  },
  {
    id: 'custom',
    label: 'Custom / Installed Font Name',
    note: 'Use a font installed locally on this device',
    family: SYSTEM_FONT_STACK,
  },
];

export interface UiFontSettings {
  presetId: string;
  customFamily: string;
}

const STORAGE_KEY = 'openroom-ui-font';
const LINK_ELEMENT_ID = 'openroom-ui-google-font';
const UPLOADED_STYLE_ID = 'openroom-ui-uploaded-font';
const UPLOADED_FONT_FAMILY = 'OpenBloomUploadedFont';
export const UI_FONT_CHANGED_EVENT = 'openroom-ui-font-changed';

const DEFAULT_SETTINGS: UiFontSettings = {
  presetId: 'system',
  customFamily: '',
};

function isValidPresetId(id: string): boolean {
  return id.startsWith('uploaded:') || UI_FONT_PRESETS.some((p) => p.id === id);
}

function guessFontFormat(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.woff2')) return 'woff2';
  if (lower.endsWith('.woff')) return 'woff';
  if (lower.endsWith('.ttf')) return 'truetype';
  return 'opentype';
}

export function loadUiFontSettings(): UiFontSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<UiFontSettings>;
    const presetId =
      typeof parsed.presetId === 'string' && isValidPresetId(parsed.presetId)
        ? parsed.presetId
        : 'system';
    const customFamily = typeof parsed.customFamily === 'string' ? parsed.customFamily : '';
    return { presetId, customFamily };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function resolveUiFontFamily(settings: UiFontSettings): string {
  if (settings.presetId.startsWith('uploaded:')) {
    return `'${UPLOADED_FONT_FAMILY}', ${SYSTEM_FONT_STACK}`;
  }
  if (settings.presetId === 'custom') {
    const cleaned = settings.customFamily.trim().replace(/[;{}<>]/g, '');
    if (cleaned) {
      const quoted = cleaned.includes(',') ? cleaned : `'${cleaned.replace(/'/g, '')}'`;
      return `${quoted}, ${SYSTEM_FONT_STACK}`;
    }
    return SYSTEM_FONT_STACK;
  }
  const preset = UI_FONT_PRESETS.find((p) => p.id === settings.presetId);
  return preset ? preset.family : SYSTEM_FONT_STACK;
}

export function applyUiFont(settings: UiFontSettings = loadUiFontSettings()): void {
  if (typeof document === 'undefined') return;
  const family = resolveUiFontFamily(settings);
  document.documentElement.style.setProperty('--cc-font', family);

  const existingLink = document.getElementById(LINK_ELEMENT_ID) as HTMLLinkElement | null;
  const existingStyle = document.getElementById(UPLOADED_STYLE_ID) as HTMLStyleElement | null;

  if (settings.presetId.startsWith('uploaded:')) {
    if (existingLink) existingLink.remove();
    const fileName = settings.presetId.slice('uploaded:'.length);
    const url = `/api/fonts/file/${encodeURIComponent(fileName)}`;
    const fmt = guessFontFormat(fileName);
    const css = `@font-face { font-family: '${UPLOADED_FONT_FAMILY}'; src: url('${url}') format('${fmt}'); font-display: swap; }`;
    if (existingStyle) {
      if (existingStyle.textContent !== css) existingStyle.textContent = css;
    } else {
      const styleEl = document.createElement('style');
      styleEl.id = UPLOADED_STYLE_ID;
      styleEl.textContent = css;
      document.head.appendChild(styleEl);
    }
    return;
  }

  if (existingStyle) existingStyle.remove();

  const preset = UI_FONT_PRESETS.find((p) => p.id === settings.presetId);
  if (preset?.googleSpec) {
    const href = `https://fonts.googleapis.com/css2?family=${preset.googleSpec}&display=swap`;
    if (existingLink) {
      if (existingLink.href !== href) existingLink.href = href;
    } else {
      const link = document.createElement('link');
      link.id = LINK_ELEMENT_ID;
      link.rel = 'stylesheet';
      link.href = href;
      document.head.appendChild(link);
    }
  } else if (existingLink) {
    existingLink.remove();
  }
}

export function saveUiFontSettings(next: UiFontSettings, syncToServer = true): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  applyUiFont(next);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(UI_FONT_CHANGED_EVENT, { detail: next }));
  }
  if (syncToServer && typeof fetch !== 'undefined') {
    void fetch('/api/fonts/prefs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    }).catch(() => {});
  }
}

export async function syncUiFontFromServer(): Promise<UiFontSettings> {
  try {
    const res = await fetch('/api/fonts/prefs');
    if (res.ok) {
      const data = (await res.json()) as Partial<UiFontSettings>;
      if (typeof data.presetId === 'string' && isValidPresetId(data.presetId)) {
        const next: UiFontSettings = {
          presetId: data.presetId,
          customFamily: typeof data.customFamily === 'string' ? data.customFamily : '',
        };
        saveUiFontSettings(next, false);
        return next;
      }
    }
  } catch {
    // ignore offline/test errors
  }
  const local = loadUiFontSettings();
  applyUiFont(local);
  return local;
}

export async function fetchUploadedFonts(): Promise<UploadedFont[]> {
  try {
    const res = await fetch('/api/fonts');
    if (!res.ok) return [];
    const data = (await res.json()) as { fonts?: UploadedFont[] };
    return Array.isArray(data.fonts) ? data.fonts : [];
  } catch {
    return [];
  }
}

export async function uploadFontFile(file: File): Promise<UploadedFont> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  const dataBase64 = btoa(binary);
  const res = await fetch('/api/fonts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileName: file.name, dataBase64 }),
  });
  const data = (await res.json()) as { ok?: boolean; font?: UploadedFont; error?: string };
  if (!res.ok || !data.font) {
    throw new Error(data.error || `Upload failed (${res.status})`);
  }
  return data.font;
}

export async function deleteUploadedFont(fileName: string): Promise<void> {
  const res = await fetch(`/api/fonts/file/${encodeURIComponent(fileName)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw new Error(`Delete failed (${res.status})`);
  }
}
