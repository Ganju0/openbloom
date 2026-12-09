/**
 * Pi agent bridge (/api/pi/agent).
 *
 * One-shot CLI mode: each message spawns `pi --mode json` in the active
 * session folder with a stable session id, so pi keeps per-chat context
 * between messages. stdout JSONL is forwarded to the browser as NDJSON.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { getUserSessionsDir, sanitizeRelPath } from '../../dataStore.mjs';
import { readRequestBuffer, sendJson } from '../httpUtils.mjs';

const SYSTEM_PROMPT = `You are the OpenBloom agent, embedded in the OpenBloom desktop app.
The current working directory is the user's active session folder. Its layout:
- apps/<app>/data/ holds app state; apps/album/data/images/*.json are album entries
  with {"id","src","createdAt"} and the image files sit beside them.
- wallpapers/, chat/, apps/imagestudio/ hold wallpapers, chat history and generated images.
Read and edit those files to answer questions and perform tasks. Keep replies short and
concrete; never invent file contents. Do not touch files outside this folder.`;

const ALLOWED_TOOLS = 'read,write,edit,glob,grep';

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

    const args = [
      '--mode',
      'json',
      '--approve',
      '--session-id',
      chatId,
      '--tools',
      ALLOWED_TOOLS,
      '--thinking',
      'off',
      '--append-system-prompt',
      SYSTEM_PROMPT,
      '--',
      prompt,
    ];

    let child;
    try {
      child = spawn('pi', args, { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      sendJson(res, 500, { error: `Could not start pi: ${String(err)}` });
      return;
    }

    let finished = false;
    let stderr = '';
    const write = (record) => {
      if (finished || res.writableEnded) return;
      res.write(`${JSON.stringify(record)}\n`);
    };

    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });

    let buffer = '';
    child.stdout.setEncoding('utf-8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).replace(/\r$/, '');
        buffer = buffer.slice(index + 1);
        if (!line.trim()) continue;
        let event;
        try {
          event = JSON.parse(line);
        } catch {
          continue;
        }
        write(event);
      }
    });

    child.stderr.setEncoding('utf-8');
    child.stderr.on('data', (chunk) => {
      stderr = `${stderr}${chunk}`.slice(-4000);
    });

    const finish = (error) => {
      if (finished) return;
      finished = true;
      if (buffer.trim()) {
        try {
          write(JSON.parse(buffer));
        } catch {
          // ignore trailing partial line
        }
      }
      if (error) write({ type: 'pi_error', message: error });
      res.end();
    };

    child.on('error', (err) => {
      finish(
        err && err.code === 'ENOENT'
          ? 'pi is not installed or not on PATH. Install pi, or turn off agent mode.'
          : `pi failed: ${err.message}`,
      );
    });
    child.on('close', (code) => {
      if (code && code !== 0) {
        finish(stderr.trim().split('\n').slice(-3).join(' | ') || `pi exited with code ${code}`);
      } else {
        finish();
      }
    });

    req.on('close', () => {
      if (!child.killed) child.kill('SIGTERM');
    });
  });
}
