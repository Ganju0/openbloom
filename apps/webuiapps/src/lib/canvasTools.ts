/** Character-only visual canvas: a centered sandboxed HTML "whiteboard". */

const TOOL_NAME = 'show_canvas';
const MAX_HTML = 200_000;

export interface CanvasPayload {
  title: string;
  html: string;
}

export function getCanvasToolDefinitions(): Array<{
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
          'Show the user a visual on a sandboxed HTML canvas — a centered window over the chat, not a desktop app icon. Use it for menus, diagrams, whiteboards, drawings, tables, or anything better shown than described. It can look like anything (chalkboard, handwritten note, menu card) and supports inline CSS/JS. One canvas is shown at a time; call again to replace it.',
        parameters: {
          type: 'object',
          properties: {
            title: {
              type: 'string',
              description: 'Small window title, e.g. "The Black Cow — Menu"',
            },
            html: {
              type: 'string',
              description:
                'A complete self-contained HTML document (inline CSS/JS). It may use CDN assets.',
            },
          },
          required: ['title', 'html'],
        },
      },
    },
  ];
}

export function isCanvasTool(name: string): boolean {
  return name === TOOL_NAME;
}

export function parseCanvasArgs(params: Record<string, string>): CanvasPayload {
  const title = (params.title || '').trim() || 'Canvas';
  const html = params.html || '';
  if (!html.trim()) throw new Error('html is empty');
  if (html.length > MAX_HTML)
    throw new Error(`html too large (${html.length} bytes, max ${MAX_HTML})`);
  if (!/<(html|body|div|canvas|svg|script)/i.test(html)) {
    throw new Error('html does not look like a document');
  }
  return { title, html };
}
