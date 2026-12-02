import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { WebSocketServer } from 'ws';

const attached = new WeakSet();

function clamp(n, min, max, fallback) {
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fallback;
}

function isLoopback(req) {
  const address = req.socket?.remoteAddress || '';
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

export function attachTerminalServer(httpServer) {
  if (!httpServer || attached.has(httpServer)) return;
  attached.add(httpServer);
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try {
      pathname = new URL(req.url || '', 'http://localhost').pathname;
    } catch {
      return;
    }
    if (pathname !== '/api/terminal') return;
    if (process.env.OPENROOM_TERMINAL_ENABLED !== '1') {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (!isLoopback(req) && process.env.OPENROOM_TERMINAL_ALLOW_REMOTE !== '1') {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '', 'http://localhost');
    const cols = clamp(Number(url.searchParams.get('cols')), 20, 300, 80);
    const rows = clamp(Number(url.searchParams.get('rows')), 8, 120, 24);
    const shell = process.env.SHELL || '/bin/bash';
    const cwd = process.env.OPENROOM_TERMINAL_CWD || process.env.HOME || process.cwd();
    const scriptBin = ['/usr/bin/script', '/bin/script'].find((p) => existsSync(p));
    const env = {
      ...process.env,
      TERM: 'xterm-256color',
      COLUMNS: String(cols),
      LINES: String(rows),
    };

    const child = scriptBin
      ? spawn(
          scriptBin,
          ['-qfec', `stty rows ${rows} cols ${cols} 2>/dev/null; exec ${shell}`, '/dev/null'],
          { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] },
        )
      : spawn(shell, [], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });

    const send = (message) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
    };

    child.stdout.on('data', (buf) => send({ type: 'data', data: buf.toString('base64') }));
    child.stderr.on('data', (buf) => send({ type: 'data', data: buf.toString('base64') }));
    child.on('error', (err) => {
      send({ type: 'error', message: String(err.message || err) });
      try {
        ws.close();
      } catch {
        // ignore
      }
    });
    child.on('exit', (code) => {
      send({ type: 'exit', code });
      try {
        ws.close();
      } catch {
        // ignore
      }
    });

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg?.type === 'input' && typeof msg.data === 'string') {
        try {
          child.stdin.write(Buffer.from(msg.data, 'base64'));
        } catch {
          // child already closed
        }
      }
    });

    ws.on('close', () => {
      try {
        child.kill('SIGHUP');
      } catch {
        // ignore
      }
    });
  });
}
