/**
 * Long-lived pi RPC sessions (one child per chat).
 *
 * `pi --mode rpc` speaks JSONL on stdin/stdout. Events fan out to every
 * subscriber: the chat request that sent the prompt and any viewer (the Pi
 * app) watching the same chat. Idle sessions shut down after a timeout; an
 * aborted request sends `abort` instead of killing pi.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';

const IDLE_MS = 15 * 60 * 1000;
const RECENT_LIMIT = 400;

export class PiRpcSession {
  constructor({ chatId, cwd, args, env }) {
    this.chatId = chatId;
    this.cwd = cwd;
    this.args = args;
    this.env = env;
    this.toolToken = randomBytes(16).toString('hex');
    this.child = null;
    this.listeners = new Set();
    this.recent = [];
    this.activePrompt = false;
    this.promptSeq = 0;
    this.idleTimer = null;
    this.buffer = '';
    this.decoder = new StringDecoder('utf8');
    this.exited = false;
  }

  start() {
    this.child = spawn('pi', ['--mode', 'rpc', ...this.args], {
      cwd: this.cwd,
      env: {
        ...process.env,
        ...this.env,
        OPENROOM_PI_TOOL_TOKEN: this.toolToken,
        OPENROOM_CHAT_ID: this.chatId,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child.stdout.on('data', (chunk) => this.onData(chunk));
    this.child.stderr.on('data', (chunk) => {
      this.lastStderr = `${this.lastStderr ?? ''}${chunk}`.slice(-4000);
    });
    this.child.on('error', (err) => this.fail(String(err)));
    this.child.on('close', (code) => {
      this.exited = true;
      if (this.activePrompt) {
        this.emit({
          type: 'pi_error',
          message: this.lastStderr?.trim() || `pi exited with code ${code}`,
        });
      }
      this.activePrompt = false;
      this.listeners.clear();
    });
    return this;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(event) {
    this.recent.push(event);
    if (this.recent.length > RECENT_LIMIT) this.recent.splice(0, this.recent.length - RECENT_LIMIT);
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // a broken viewer must not break the run
      }
    }
  }

  onData(chunk) {
    this.buffer += this.decoder.write(chunk);
    let index;
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, index).replace(/\r$/, '');
      this.buffer = this.buffer.slice(index + 1);
      if (!line.trim()) continue;
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        continue;
      }
      this.dispatch(event);
    }
  }

  dispatch(event) {
    if (event.type === 'response' && event.command === 'prompt' && event.success === false) {
      this.emit({ type: 'pi_error', message: String(event.error ?? 'prompt failed') });
      this.activePrompt = false;
      return;
    }
    if (event.type === 'agent_settled') {
      this.activePrompt = false;
      this.emit(event);
      this.touchIdle();
      return;
    }
    this.emit(event);
  }

  fail(message) {
    this.emit({ type: 'pi_error', message });
    this.activePrompt = false;
  }

  touchIdle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.close(), IDLE_MS);
    if (this.idleTimer.unref) this.idleTimer.unref();
  }

  get busy() {
    return this.activePrompt;
  }

  prompt(text) {
    if (this.exited) throw new Error('pi session has exited');
    if (this.activePrompt) throw new Error('pi is already working on a prompt for this chat');
    this.activePrompt = true;
    this.promptSeq += 1;
    const id = `prompt-${this.promptSeq}`;
    this.child.stdin.write(`${JSON.stringify({ id, type: 'prompt', message: text })}\n`);
    clearTimeout(this.idleTimer);
    return id;
  }

  abort() {
    if (!this.child || this.exited) return;
    this.child.stdin.write(`${JSON.stringify({ type: 'abort' })}\n`);
  }

  close() {
    clearTimeout(this.idleTimer);
    if (!this.child || this.exited) return;
    try {
      this.child.stdin.end();
    } catch {
      // ignore
    }
    setTimeout(() => {
      if (!this.exited) this.child.kill('SIGTERM');
    }, 3000).unref?.();
  }
}

const sessions = new Map();

export function getPiSession({ chatId, cwd, args, env }) {
  const existing = sessions.get(chatId);
  if (existing && !existing.exited) return existing;
  const session = new PiRpcSession({ chatId, cwd, args, env }).start();
  sessions.set(chatId, session);
  return session;
}

export function getExistingPiSession(chatId) {
  const session = sessions.get(chatId);
  return session && !session.exited ? session : null;
}

export function dropPiSession(chatId) {
  const session = sessions.get(chatId);
  if (session) {
    session.close();
    sessions.delete(chatId);
  }
}

export function shutdownPiSessions() {
  for (const [chatId, session] of sessions) {
    session.close();
    sessions.delete(chatId);
  }
}
