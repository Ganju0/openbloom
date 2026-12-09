/**
 * Long-lived pi RPC sessions (one child per chat).
 *
 * `pi --mode rpc` speaks JSONL on stdin/stdout: we send `prompt` commands and
 * forward session events to the current HTTP request. Idle sessions are shut
 * down after a timeout; an aborted request sends `abort` instead of killing.
 */
import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';

const IDLE_MS = 15 * 60 * 1000;

export class PiRpcSession {
  constructor({ chatId, cwd, args }) {
    this.chatId = chatId;
    this.cwd = cwd;
    this.args = args;
    this.child = null;
    this.listener = null;
    this.promptSeq = 0;
    this.idleTimer = null;
    this.buffer = '';
    this.decoder = new StringDecoder('utf8');
    this.exited = false;
  }

  start() {
    this.child = spawn('pi', ['--mode', 'rpc', ...this.args], {
      cwd: this.cwd,
      env: process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child.stdout.on('data', (chunk) => this.onData(chunk));
    this.child.stderr.on('data', (chunk) => {
      this.lastStderr = `${this.lastStderr ?? ''}${chunk}`.slice(-4000);
    });
    this.child.on('error', (err) => this.fail(String(err)));
    this.child.on('close', (code) => {
      this.exited = true;
      if (this.listener) {
        this.listener({
          type: 'pi_error',
          message: this.lastStderr?.trim() || `pi exited with code ${code}`,
        });
      }
      this.listener = null;
    });
    return this;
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
      this.listener?.({ type: 'pi_error', message: String(event.error ?? 'prompt failed') });
      return;
    }
    if (event.type === 'agent_settled') {
      this.listener?.(event);
      this.listener = null;
      this.touchIdle();
      return;
    }
    this.listener?.(event);
  }

  fail(message) {
    this.listener?.({ type: 'pi_error', message });
    this.listener = null;
  }

  touchIdle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.close(), IDLE_MS);
    if (this.idleTimer.unref) this.idleTimer.unref();
  }

  get busy() {
    return this.listener !== null;
  }

  prompt(text, onEvent) {
    if (this.exited) throw new Error('pi session has exited');
    if (this.busy) throw new Error('pi is already working on a prompt for this chat');
    this.listener = onEvent;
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

export function getPiSession({ chatId, cwd, args }) {
  const existing = sessions.get(chatId);
  if (existing && !existing.exited) return existing;
  const session = new PiRpcSession({ chatId, cwd, args }).start();
  sessions.set(chatId, session);
  return session;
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
