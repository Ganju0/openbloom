/**
 * Pi agent bridge (/api/pi/agent).
 *
 * One long-lived `pi --mode rpc` child per chat (see piRpcSession.mjs), with a
 * stable session id and cwd in the active session folder. Each HTTP request
 * sends one prompt and streams the session's JSONL events back as NDJSON until
 * pi settles. A disconnected request aborts the run instead of killing pi.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { getUserSessionsDir, sanitizeRelPath } from '../../dataStore.mjs';
import { readRequestBuffer, sendJson } from '../httpUtils.mjs';
import { getPiSession } from '../piRpcSession.mjs';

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

function sessionArgs(chatId) {
  const tools = SHELL_ENABLED ? `${ALLOWED_TOOLS},bash` : ALLOWED_TOOLS;
  const prompt = SHELL_ENABLED
    ? SYSTEM_PROMPT.replace(
        'Do not touch files outside this folder.',
        'Shell access is enabled: run anything the user could run in a terminal, but prefer ' +
          'the session folder and ask before destructive or system-wide changes.',
      )
    : SYSTEM_PROMPT;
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
    } catch (err) {
      sendJson(res, 500, { error: `Could not create session folder: ${String(err)}` });
      return;
    }

    const session = getPiSession({ chatId, cwd, args: sessionArgs(chatId) });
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
    } catch (err) {
      sendJson(res, 500, { error: `Could not create session folder: ${String(err)}` });
      return;
    }

    const session = getPiSession({ chatId, cwd, args: sessionArgs(chatId) });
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
