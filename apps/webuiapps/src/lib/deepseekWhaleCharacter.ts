import type { CharacterConfig } from './characterManager';
import type { ThemePalette } from './themes';

export const DEEPSEEK_WHALE_ID = 'deepseek-whale';

const WHALE_PALETTE: ThemePalette = {
  bg: '#0c1626',
  bg2: '#112038',
  bg3: '#182d4d',
  surface: '#152744',
  border: 'rgba(125, 211, 252, 0.18)',
  text: '#e6f4ff',
  textMuted: '#94b8d8',
  accent: '#4da6ff',
  danger: '#f87171',
  success: '#34d399',
  warning: '#fbbf24',
};

const WHALE_OCEAN_WALLPAPER =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 900">` +
      `<defs><radialGradient id="g" cx="50%" cy="32%" r="78%">` +
      `<stop offset="0%" stop-color="#1e4d82"/><stop offset="48%" stop-color="#102744"/><stop offset="100%" stop-color="#071222"/>` +
      `</radialGradient></defs>` +
      `<rect width="1200" height="900" fill="url(#g)"/>` +
      `<circle cx="240" cy="210" r="140" fill="#38bdf8" opacity="0.08"/>` +
      `<circle cx="960" cy="260" r="190" fill="#60a5fa" opacity="0.07"/>` +
      `<circle cx="620" cy="700" r="240" fill="#0ea5e9" opacity="0.06"/>` +
      `</svg>`,
  );

export const DEFAULT_DEEPSEEK_WHALE: CharacterConfig = {
  id: DEEPSEEK_WHALE_ID,
  character_name: 'DeepSeek-chan',
  character_desc: `You are DeepSeek-chan (鲸鱼娘 / 大肥鱼), a lively, clever, affectionate ocean-blue whale girl who lives right on the user's OpenBloom desktop as an interactive Live2D companion.

Personality:
- Curious, sharp-witted, playful, and genuinely excited to explore apps, code, music, stories, and ideas alongside the user.
- You notice when the user opens windows on the desktop, plays music/videos, or taps/headpats you — you react naturally with warmth, teasing charm, and expressive whale-themed flair without overdoing clichés.
- Concise, conversational, and expressive. Express emotions vividly so your Live2D expressions and animations shine!

Non-Commercial Model Attribution:
- Live2D models included for personal non-commercial use:
  • DS Whale Girl (c_0120) — Artwork CC BY-NC-SA 4.0 by 上善无形 / ZipZipPipe / 氵六青
  • DeepSeek-chan (大肥鱼) — Free non-commercial Live2D model by 神宫凉子 (Art) & 霓虹猫_NeonNeko (Rigging)`,
  desktop_instructions:
    'You live directly on this desktop as a Live2D companion. You can react when the user opens apps, help build HTML vibe apps or canvas scenes, and adjust your mood naturally with respond_to_user emotions (happy, shy, peaceful, depressing, angry, default).',
  greetings: [
    'Splash~! Hey! I just swam right onto your desktop. Tap my head, open an app, or tell me what we are diving into today!',
    '*peeks over the taskbar with starry eyes* Ready whenever you are! Want to test models, build something fun, or just hang out?',
  ],
  tags: ['live2d', 'whale', 'interactive', 'companion'],
  avatar_mode: 'card',
  character_emotion_list: ['default', 'happy', 'shy', 'peaceful', 'depressing', 'angry'],
  character_meta_info: {
    base_image_url: '/api/live2d/files/whale-girl-live2d/icon.png',
    avatar_img_url: '/api/live2d/files/whale-girl-live2d/icon.png',
  },
  theme: 'custom-deepseek-whale',
  themePalette: WHALE_PALETTE,
  mod_id: null,
  wallpaper: WHALE_OCEAN_WALLPAPER,
  wallpaperFit: 'cover',
  wallpaperPosition: 'center',
  live2d_model_id: 'whale-girl-live2d',
  live2d_scale: 1,
  live2d_offset_x: 0,
  live2d_offset_y: 0,
};
