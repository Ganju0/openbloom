/**
 * Pi agent bridge (/api/pi/agent).
 *
 * One long-lived `pi --mode rpc` child per chat (see piRpcSession.mjs), with a
 * stable session id and cwd in the active session folder. Each HTTP request
 * sends one prompt and streams the session's JSONL events back as NDJSON until
 * pi settles. A disconnected request aborts the run instead of killing pi.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getUserSessionsDir, sanitizeRelPath } from '../../dataStore.mjs';
import { readRequestBuffer, sendJson } from '../httpUtils.mjs';
import { getPiSession, getExistingPiSession } from '../piRpcSession.mjs';

const SYSTEM_PROMPT = `You are the OpenBloom agent, embedded in the OpenBloom desktop app.
The current working directory is the user's active session folder. Its layout:
- apps/<app>/data/ holds app state; apps/album/data/images/*.json are album entries
  with {"id","src","createdAt"} and the image files sit beside them.
- wallpapers/, chat/, apps/imagestudio/ hold wallpapers, chat history and generated images.
Read and edit those files to answer questions and perform tasks. Keep replies short and
concrete; never invent file contents. Do not touch files outside this folder.

Presentation: when a result is easier to read as HTML (tables, comparisons, reports,
dashboards), write a self-contained file to pi/artifacts/<name>.html with inline CSS/JS and
no external assets. The Pi app lists those files and renders them in a viewer.`;

const ALLOWED_TOOLS = 'read,write,edit,glob,grep';
const SHELL_ENABLED = process.env.PI_AGENT_ALLOW_BASH === '1';

const TOOL_SCRIPT = `#!/bin/sh
cmd=$1
shift
case "$cmd" in
  canvas)
    title=$1
    file=$2
    if [ -z "$title" ] || [ ! -f "$file" ]; then
      echo "usage: openbloom canvas <title> <html-file>" >&2
      exit 2
    fi
    jq -n --arg t "$title" --arg c "$OPENROOM_CHAT_ID" --rawfile h "$file" \
      '{chatId:$c,name:"show_canvas",args:{title:$t,html:$h}}' \
      | curl -sf -X POST "$OPENROOM_PI_TOOL_URL" \
          -H "x-pi-token: $OPENROOM_PI_TOOL_TOKEN" \
          -H "content-type: application/json" \
          --data-binary @-
    ;;
  *)
    echo "usage: openbloom canvas <title> <html-file>" >&2
    exit 2
    ;;
esac
`;

function ensureToolScript(cwd) {
  mkdirSync(join(cwd, 'pi', 'bin'), { recursive: true });
  writeFileSync(join(cwd, 'pi', 'bin', 'openbloom'), TOOL_SCRIPT, { mode: 0o755 });
}

const HOST_TOOLS = new Set(['show_canvas']);

function sessionArgs(chatId) {
  const tools = SHELL_ENABLED ? `${ALLOWED_TOOLS},bash` : ALLOWED_TOOLS;
  let prompt = SYSTEM_PROMPT;
  if (SHELL_ENABLED) {
    prompt = prompt
      .replace(
        'Do not touch files outside this folder.',
        'Shell access is enabled: run anything the user could run in a terminal, but prefer ' +
          'the session folder and ask before destructive or system-wide changes.',
      )
      .concat(
        '\n\nVisuals: to open a canvas in the user\'s chat window, write a self-contained HTML\n' +
          'file and run: pi/bin/openbloom canvas "Title" <file>. It appears immediately; prefer\n' +
          'it for diagrams, tables, comparisons and reports over long text.',
      );
  }
  return [
    '--approve',
    '--session-id',
    chatId,
    '--tools',
    tools,
    '--thinking',
    'off',
    '--append-system-prompt',
    prompt,
  ];
}

export function registerPiRoutes(stack) {
  stack.use('/api/pi/agent', async (req, res) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }

    let body;
    try {
      const buf = await readRequestBuffer(req, 64 * 1024);
      body = JSON.parse(buf.toString('utf-8') || '{}');
    } catch {
      sendJson(res, 400, { error: 'Invalid JSON body' });
      return;
    }

    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    const chatId = typeof body.chatId === 'string' ? body.chatId : '';
    const sessionPath = typeof body.sessionPath === 'string' ? body.sessionPath : '';
    if (!prompt) {
      sendJson(res, 400, { error: 'prompt is required' });
      return;
    }
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(chatId)) {
      sendJson(res, 400, { error: 'chatId is required' });
      return;
    }

    const user = req.openroomUser ?? null;
    const cwd = join(getUserSessionsDir(user), sanitizeRelPath(sessionPath));
    try {
      mkdirSync(cwd, { recursive: true });
      mkdirSync(join(cwd, 'pi', 'artifacts'), { recursive: true });
      ensureToolScript(cwd);
    } catch (err) {
      sendJson(res, 500, { error: `Could not create session folder: ${String(err)}` });
      return;
    }

    const session = getPiSession({
      chatId,
      cwd,
      args: sessionArgs(chatId),
      env: { OPENROOM_PI_TOOL_URL: `http://${req.headers.host}/api/pi/tool` },
    });
    if (session.exited) {
      sendJson(res, 503, {
        error: 'pi is not installed or not on PATH. Install pi, or turn off agent mode.',
      });
      return;
    }
    if (session.busy) {
      sendJson(res, 409, { error: 'pi is already working on a prompt for this chat' });
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });

    const write = (record) => {
      if (res.writableEnded) return;
      res.write(`${JSON.stringify(record)}\n`);
    };

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      res.end();
    };

    const unsubscribe = session.subscribe((event) => {
      write(event);
      if (event.type === 'agent_settled' || event.type === 'pi_error') {
        unsubscribe();
        finish();
      }
    });

    try {
      session.prompt(prompt);
    } catch (err) {
      unsubscribe();
      write({
        type: 'pi_error',
        message: err instanceof Error ? err.message : String(err),
      });
      finish();
    }

    req.on('close', () => {
      unsubscribe();
      if (!done) session.abort();
    });
  });

  // Host-tool bridge: pi runs `pi/bin/openbloom` to show a canvas in the chat window.
  stack.use('/api/pi/tool', async (req, res) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    let body;
    try {
      const buf = await readRequestBuffer(req, 512 * 1024);
      body = JSON.parse(buf.toString('utf-8') || '{}');
    } catch {
      sendJson(res, 400, { error: 'Invalid JSON body' });
      return;
    }
    const chatId = typeof body.chatId === 'string' ? body.chatId : '';
    const name = typeof body.name === 'string' ? body.name : '';
    const args = body.args && typeof body.args === 'object' ? body.args : {};
    if (!HOST_TOOLS.has(name)) {
      sendJson(res, 400, { error: `unknown tool: ${name}` });
      return;
    }

    const session = getExistingPiSession(chatId);
    const token = req.headers['x-pi-token'];
    if (!session || session.exited || !token || token !== session.toolToken) {
      sendJson(res, 403, { error: 'invalid tool token' });
      return;
    }

    session.emit({ type: 'host_tool_call', name, args });
    sendJson(res, 200, { ok: true });
  });

  // Live session feed for the Pi app: every event, including runs started from chat.
  stack.use('/api/pi/events', (req, res) => {
    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    const url = new URL(req.url || '/', 'http://localhost');
    const chatId = url.searchParams.get('chatId') || '';
    const sessionPath = url.searchParams.get('sessionPath') || '';
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(chatId)) {
      sendJson(res, 400, { error: 'chatId is required' });
      return;
    }

    const user = req.openroomUser ?? null;
    const cwd = join(getUserSessionsDir(user), sanitizeRelPath(sessionPath));
    try {
      mkdirSync(cwd, { recursive: true });
      mkdirSync(join(cwd, 'pi', 'artifacts'), { recursive: true });
      ensureToolScript(cwd);
    } catch (err) {
      sendJson(res, 500, { error: `Could not create session folder: ${String(err)}` });
      return;
    }

    const session = getPiSession({
      chatId,
      cwd,
      args: sessionArgs(chatId),
      env: { OPENROOM_PI_TOOL_URL: `http://${req.headers.host}/api/pi/tool` },
    });
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });

    const send = (event) => {
      if (!res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    send({ type: 'hello', chatId, busy: session.busy, exited: session.exited });
    for (const event of session.recent.slice(-120)) send(event);

    const unsubscribe = session.subscribe(send);
    const heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(': ping\n\n');
    }, 15000);
    if (heartbeat.unref) heartbeat.unref();

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });
}
