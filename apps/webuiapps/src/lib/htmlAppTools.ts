/**
 * HTML sandbox app tools: create, list, read, and update single-file apps.
 * Apps appear as desktop icons and open in a sandboxed iframe.
 */

import { createSandboxApp, getSandboxApp, getSandboxApps, updateSandboxApp } from './sandboxApps';
import { openWindow, renameWindow } from './windowManager';
import { dispatchAgentAction } from './vibeContainerMock';
import { getSessionPath } from './sessionPath';

const CREATE_TOOL = 'create_html_app';
const LIST_TOOL = 'list_html_apps';
const READ_TOOL = 'read_html_app';
const UPDATE_TOOL = 'update_html_app';
const WALLPAPER_TOOL = 'generate_html_wallpaper';
const HTML_TOOL_NAMES = new Set([CREATE_TOOL, LIST_TOOL, READ_TOOL, UPDATE_TOOL, WALLPAPER_TOOL]);
const MAX_HTML = 300_000;

function slugifyTitle(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'scene'
  );
}

export function validateHtml(html: string): string | null {
  if (!html.trim()) return 'error: html is empty';
  if (html.length > MAX_HTML) {
    return `error: html is too large (${html.length} bytes, max ${MAX_HTML})`;
  }
  if (!/<(html|body|div|canvas|script)/i.test(html)) {
    return 'error: html does not look like a document';
  }
  return null;
}

export function getHtmlAppToolDefinitions(): Array<{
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
        name: CREATE_TOOL,
        description:
          'Create and open a self-contained HTML/CSS/JS app on the desktop. Use for games, toys, dashboards, notes, or interactive scenes. Always persist user data (notes, tasks, settings, progress, high scores) in localStorage — it is automatically saved to the host across window closes, reloads, and devices. Safety checklist for games/canvas apps: guard canvas dimensions (> 0) before drawing/resizing, wrap requestAnimationFrame/game loops in try/catch, and never draw with NaN/Infinity coordinates. You can also talk to the host with window.openroom.emit(event, payload), window.openroom.setState(state), and window.openroom.storage.get/set/remove/clear. Provide one complete HTML document.',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Desktop icon and window title' },
            html: {
              type: 'string',
              description:
                'A complete HTML document (styles and scripts inline). It may use CDN scripts.',
            },
          },
          required: ['title', 'html'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: LIST_TOOL,
        description:
          'List the user’s HTML apps with appId, title, size, and owner. Use this before renaming or editing an app.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    },
    {
      type: 'function',
      function: {
        name: READ_TOOL,
        description:
          'Read the complete HTML source of an existing HTML app by appId. Use list_html_apps first.',
        parameters: {
          type: 'object',
          properties: {
            app_id: { type: 'number', description: 'The HTML app appId from list_html_apps' },
          },
          required: ['app_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: UPDATE_TOOL,
        description:
          'Rename or replace the HTML of an existing HTML app. Use list_html_apps first. Omit html for a rename-only change. Preserve and persist user state (notes, settings, scores) in localStorage so existing saved data is not lost. The desktop icon and any open window update immediately.',
        parameters: {
          type: 'object',
          properties: {
            app_id: { type: 'number', description: 'The HTML app appId from list_html_apps' },
            title: { type: 'string', description: 'New desktop icon and window title' },
            html: {
              type: 'string',
              description: 'Replacement complete HTML document. Omit to keep the current source.',
            },
          },
          required: ['app_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: WALLPAPER_TOOL,
        description:
          'Generate and immediately apply a full-screen animated or procedural single-file HTML/CSS/JS live wallpaper behind the desktop and chat (for example: drifting cherry blossoms, rainy neon window, aurora sky, starry space, cozy fireplace, cyberpunk city, or WebGL/Canvas ambient art). Provide one complete self-contained HTML document (inline CSS/JS, CDN scripts allowed, max 300 KB). Ensure html/body use margin:0; width:100vw; height:100vh; overflow:hidden; guard canvas dimensions (> 0) and animation loops with try/catch. It runs continuously behind the app, so keep it cheap: it renders at 1x pixel ratio and 30fps, so pre-render static layers and sprites once and avoid per-frame shadowBlur, filters, blur, and full-screen mix-blend-mode over animated content. Pointer events are disabled on wallpapers so keep it purely visual/ambient.',
        parameters: {
          type: 'object',
          properties: {
            title: {
              type: 'string',
              description: 'Short descriptive name for the wallpaper scene',
            },
            html: {
              type: 'string',
              description:
                'Complete self-contained HTML document for the live background wallpaper.',
            },
          },
          required: ['title', 'html'],
        },
      },
    },
  ];
}

export function isHtmlAppTool(name: string): boolean {
  return HTML_TOOL_NAMES.has(name);
}

export async function executeHtmlAppTool(
  toolName: string,
  params: Record<string, string>,
  characterId?: string,
): Promise<string> {
  if (toolName === WALLPAPER_TOOL) {
    const title = (params.title || '').trim() || 'HTML Wallpaper';
    const html = params.html || '';
    const invalid = validateHtml(html);
    if (invalid) return invalid;
    const fileName = `${slugifyTitle(title)}-${Date.now()}.html`;
    const sp = getSessionPath() || `${characterId || 'sakura'}/default`;
    const relPath = `${sp}/wallpapers/${fileName}`;
    const url = `/api/session-data?path=${encodeURIComponent(relPath)}`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
        body: html,
      });
      if (!res.ok) {
        return `error: failed to save HTML wallpaper (${res.status})`;
      }
      await dispatchAgentAction({
        app_id: 1,
        action_type: 'SET_WALLPAPER',
        params: { wallpaper_url: url, loop: 'true', title },
      });
      return `success: generated and applied HTML wallpaper "${title}" (${url})`;
    } catch (err) {
      return `error: failed to save HTML wallpaper: ${String(err)}`;
    }
  }

  if (toolName === CREATE_TOOL) {
    const title = (params.title || '').trim() || 'HTML App';
    const html = params.html || '';
    const invalid = validateHtml(html);
    if (invalid) return invalid;
    const app = createSandboxApp(title, html, characterId);
    openWindow(app.appId);
    return `success: created "${app.title}" and opened it (appId ${app.appId})`;
  }

  if (toolName === LIST_TOOL) {
    const apps = getSandboxApps();
    if (apps.length === 0) return 'No HTML apps.';
    return apps
      .map(
        (app) =>
          `appId ${app.appId} | ${app.title} | ${app.html.length} bytes | owner ${
            app.characterId || 'unknown'
          }`,
      )
      .join('\n');
  }

  const appId = Number(params.app_id);
  if (!Number.isFinite(appId)) return 'error: app_id must be a number';
  const app = getSandboxApp(appId);
  if (!app) return `error: no HTML app with appId ${appId}`;

  if (toolName === READ_TOOL) {
    return app.html;
  }

  if (toolName === UPDATE_TOOL) {
    const title = (params.title || '').trim();
    const html = params.html;
    if (!title && html === undefined) {
      return 'error: provide title and/or html';
    }
    if (html !== undefined) {
      const invalid = validateHtml(html);
      if (invalid) return invalid;
    }
    const updated = updateSandboxApp(
      appId,
      {
        ...(title ? { title } : {}),
        ...(html !== undefined ? { html } : {}),
      },
      'ai',
    );
    if (!updated) return 'error: could not update app';
    if (title) renameWindow(appId, updated.title);
    return `success: updated "${updated.title}" (appId ${appId})`;
  }

  return `error: unknown HTML app tool ${toolName}`;
}
