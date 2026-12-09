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
concrete; never invent file contents. Do not touch files outside this folder.`;

const ALLOWED_TOOLS = 'read,write,edit,glob,grep';

function sessionArgs(chatId) {
  return [
    '--approve',
    '--session-id',
    chatId,
    '--tools',
    ALLOWED_TOOLS,
    '--thinking',
    'off',
    '--append-system-prompt',
    SYSTEM_PROMPT,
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

    try {
      session.prompt(prompt, (event) => {
        write(event);
        if (event.type === 'agent_settled' || event.type === 'pi_error') finish();
      });
    } catch (err) {
      write({
        type: 'pi_error',
        message: err instanceof Error ? err.message : String(err),
      });
      finish();
    }

    req.on('close', () => {
      if (!done) session.abort();
    });
  });
}
