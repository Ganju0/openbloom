/**
 * Open-source color themes for the chat panel and desktop chrome.
 * Palettes are plain data so a character can override or generate one.
 */

export interface ThemePalette {
  bg: string;
  bg2: string;
  surface: string;
  border: string;
  text: string;
  textMuted: string;
  accent: string;
  danger: string;
  success: string;
  warning: string;
}

export interface ThemeDef {
  id: string;
  name: string;
  palette: ThemePalette;
}

export const THEMES: Record<string, ThemeDef> = {
  'catppuccin-mocha': {
    id: 'catppuccin-mocha',
    name: 'Catppuccin Mocha (Blue)',
    palette: {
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
    },
  },
  'catppuccin-macchiato': {
    id: 'catppuccin-macchiato',
    name: 'Catppuccin Macchiato',
    palette: {
      bg: '#24273a',
      bg2: '#1e2030',
      surface: '#363a4f',
      border: '#494d64',
      text: '#cad3f5',
      textMuted: '#a5adcb',
      accent: '#6a8fe0',
      danger: '#ed8796',
      success: '#a6da95',
      warning: '#eed49f',
    },
  },
  'catppuccin-frappe': {
    id: 'catppuccin-frappe',
    name: 'Catppuccin Frappé',
    palette: {
      bg: '#303446',
      bg2: '#292c3c',
      surface: '#414559',
      border: '#51576d',
      text: '#c6d0f5',
      textMuted: '#a5adce',
      accent: '#6a8fe0',
      danger: '#e78284',
      success: '#a6d189',
      warning: '#e5c890',
    },
  },
  'catppuccin-latte': {
    id: 'catppuccin-latte',
    name: 'Catppuccin Latte',
    palette: {
      bg: '#eff1f5',
      bg2: '#e6e9ef',
      surface: '#ccd0da',
      border: '#bcc0cc',
      text: '#4c4f69',
      textMuted: '#6c6f85',
      accent: '#3b6ea5',
      danger: '#d20f39',
      success: '#40a02b',
      warning: '#df8e1d',
    },
  },
  'gruvbox-dark': {
    id: 'gruvbox-dark',
    name: 'Gruvbox Dark',
    palette: {
      bg: '#282828',
      bg2: '#1d2021',
      surface: '#3c3836',
      border: '#504945',
      text: '#ebdbb2',
      textMuted: '#bdae93',
      accent: '#d79921',
      danger: '#fb4934',
      success: '#b8bb26',
      warning: '#fabd2f',
    },
  },
  nord: {
    id: 'nord',
    name: 'Nord',
    palette: {
      bg: '#2e3440',
      bg2: '#272c36',
      surface: '#3b4252',
      border: '#434c5e',
      text: '#eceff4',
      textMuted: '#a3abbd',
      accent: '#5e81ac',
      danger: '#bf616a',
      success: '#a3be8c',
      warning: '#ebcb8b',
    },
  },
  dracula: {
    id: 'dracula',
    name: 'Dracula',
    palette: {
      bg: '#282a36',
      bg2: '#21222c',
      surface: '#44475a',
      border: '#6272a4',
      text: '#f8f8f2',
      textMuted: '#b8b9c8',
      accent: '#bd93f9',
      danger: '#ff5555',
      success: '#50fa7b',
      warning: '#f1fa8c',
    },
  },
  'tokyo-night': {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    palette: {
      bg: '#1a1b26',
      bg2: '#16161e',
      surface: '#292e42',
      border: '#3b4261',
      text: '#c0caf5',
      textMuted: '#9aa5ce',
      accent: '#7aa2f7',
      danger: '#f7768e',
      success: '#9ece6a',
      warning: '#e0af68',
    },
  },
  'one-dark': {
    id: 'one-dark',
    name: 'One Dark',
    palette: {
      bg: '#282c34',
      bg2: '#21252b',
      surface: '#3a3f4b',
      border: '#4b5263',
      text: '#abb2bf',
      textMuted: '#7f848e',
      accent: '#61afef',
      danger: '#e06c75',
      success: '#98c379',
      warning: '#e5c07b',
    },
  },
  'solarized-dark': {
    id: 'solarized-dark',
    name: 'Solarized Dark',
    palette: {
      bg: '#002b36',
      bg2: '#001f27',
      surface: '#073642',
      border: '#586e75',
      text: '#93a1a1',
      textMuted: '#839496',
      accent: '#268bd2',
      danger: '#dc322f',
      success: '#859900',
      warning: '#b58900',
    },
  },
  'solarized-light': {
    id: 'solarized-light',
    name: 'Solarized Light',
    palette: {
      bg: '#fdf6e3',
      bg2: '#eee8d5',
      surface: '#e7dfc8',
      border: '#d5cdb6',
      text: '#657b83',
      textMuted: '#839496',
      accent: '#268bd2',
      danger: '#dc322f',
      success: '#859900',
      warning: '#b58900',
    },
  },
};

export const DEFAULT_THEME_ID = 'catppuccin-mocha';

export function getTheme(id?: string | null): ThemeDef {
  if (id && THEMES[id]) return THEMES[id];
  return THEMES[DEFAULT_THEME_ID];
}

export function getThemeList(): ThemeDef[] {
  return Object.values(THEMES);
}

export function hexToRgb(hex: string): string {
  const value = hex.replace('#', '').trim();
  const full =
    value.length === 3
      ? value
          .split('')
          .map((c) => c + c)
          .join('')
      : value;
  const num = Number.parseInt(full, 16);
  if (!Number.isFinite(num)) return '255, 255, 255';
  return `${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}`;
}

/** CSS custom properties consumed by the chat/shell styles. */
export function themeToCssVars(theme: ThemeDef): Record<string, string> {
  const p = theme.palette;
  return {
    '--cc-bg': p.bg,
    '--cc-bg-2': p.bg2,
    '--cc-surface': p.surface,
    '--cc-border': p.border,
    '--cc-text': p.text,
    '--cc-text-muted': p.textMuted,
    '--cc-accent': p.accent,
    '--cc-bg-rgb': hexToRgb(p.bg),
    '--cc-text-rgb': hexToRgb(p.text),
    '--cc-accent-rgb': hexToRgb(p.accent),
    '--cc-danger': p.danger,
    '--cc-danger-rgb': hexToRgb(p.danger),
    '--cc-success-rgb': hexToRgb(p.success),
    '--cc-warning-rgb': hexToRgb(p.warning),
    '--cc-success': p.success,
    '--cc-warning': p.warning,
    '--bg-1': p.bg,
    '--bg-2': p.bg2,
    '--bg-3': p.surface,
    '--surface': p.surface,
    '--border': p.border,
    '--fg': p.text,
    '--muted': p.textMuted,
    '--accent': p.accent,
    '--danger': p.danger,
    '--success': p.success,
    '--warning': p.warning,
    '--bg-rgb': hexToRgb(p.bg),
    '--text-rgb': hexToRgb(p.text),
    '--accent-rgb': hexToRgb(p.accent),
  };
}

/** Map a loose palette (e.g. generated from a card image) onto a full theme. */
export function themeFromPalette(
  id: string,
  name: string,
  palette: Partial<ThemePalette>,
): ThemeDef {
  const base = THEMES[DEFAULT_THEME_ID].palette;
  return {
    id,
    name,
    palette: { ...base, ...palette },
  };
}
