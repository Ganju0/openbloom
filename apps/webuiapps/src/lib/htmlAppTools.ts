/**
 * create_html_app tool: the character writes one self-contained HTML/CSS/JS app.
 * It appears as a desktop icon and opens in a sandboxed iframe immediately.
 */

import { createSandboxApp } from './sandboxApps';
import { openWindow } from './windowManager';

const TOOL_NAME = 'create_html_app';
const MAX_HTML = 300_000;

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
        name: TOOL_NAME,
        description:
          'Create and open a self-contained HTML/CSS/JS app on the desktop. Use for games, toys, dashboards, or interactive scenes. The app runs in a sandboxed iframe and can talk to the host with window.openroom.emit(event, payload) and window.openroom.setState(state). Provide one complete HTML document.',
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
  ];
}

export function isHtmlAppTool(name: string): boolean {
  return name === TOOL_NAME;
}

export async function executeHtmlAppTool(
  params: Record<string, string>,
  characterId?: string,
): Promise<string> {
  const title = (params.title || '').trim() || 'HTML App';
  const html = params.html || '';
  if (!html.trim()) return 'error: html is empty';
  if (html.length > MAX_HTML)
    return `error: html is too large (${html.length} bytes, max ${MAX_HTML})`;
  if (!/<(html|body|div|canvas|script)/i.test(html)) {
    return 'error: html does not look like a document';
  }
  const app = createSandboxApp(title, html, characterId);
  openWindow(app.appId);
  return `success: created "${app.title}" and opened it (appId ${app.appId})`;
}
