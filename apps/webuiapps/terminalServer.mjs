import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { isAdminRequest, isAuthenticatedRequest } from './authServer.mjs';
import { getRootDataDir } from './dataStore.mjs';

const attached = new WeakSet();

function loadLocalEnv() {
  const candidates = [
    join(dirname(fileURLToPath(import.meta.url)), '../../.env.local'),
    join(process.cwd(), '.env.local'),
  ];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = trimmed.indexOf('=');
        if (eq <= 0) continue;
        const key = trimmed.slice(0, eq).trim();
        const value = trimmed
          .slice(eq + 1)
          .trim()
          .replace(/^['"]|['"]$/g, '');
        if (key && process.env[key] === undefined) process.env[key] = value;
      }
    } catch {
      // ignore malformed local env
    }
  }
}

loadLocalEnv();

function terminalConfigFile() {
  return join(getRootDataDir(), 'terminal.json');
}

function readFileConfig() {
  const file = terminalConfigFile();
  if (!existsSync(file)) return {};
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function clamp(n, min, max, fallback) {
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fallback;
}

function normalizeIp(value) {
  return String(value || '')
    .split(',')[0]
    .trim()
    .replace(/^::ffff:/, '');
}

function isLoopbackAddress(address) {
  return address === '127.0.0.1' || address === '::1';
}

function clientIp(req) {
  return normalizeIp(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '');
}

function ipv4ToInt(ip) {
  const parts = ip.split('.').map((part) => Number(part));
  if (
    parts.length !== 4 ||
    parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return null;
  }
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function ipMatches(ip, rule) {
  const clean = rule.trim();
  if (!clean) return false;
  if (!clean.includes('/')) return ip === clean;
  const [base, bitsRaw] = clean.split('/');
  const bits = Number(bitsRaw);
  const ipInt = ipv4ToInt(ip);
  const baseInt = ipv4ToInt(base);
  if (ipInt === null || baseInt === null || !Number.isInteger(bits) || bits < 0 || bits > 32) {
    return false;
  }
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

export function getTerminalStatus(req) {
  const address = clientIp(req);
  const loopback = isLoopbackAddress(address);
  const fileConfig = readFileConfig();
  const enabled =
    typeof fileConfig.enabled === 'boolean'
      ? fileConfig.enabled
      : process.env.OPENROOM_TERMINAL_ENABLED !== '0';
  const allowRemote =
    typeof fileConfig.allowRemote === 'boolean'
      ? fileConfig.allowRemote
      : process.env.OPENROOM_TERMINAL_ALLOW_REMOTE === '1';
  const allowedIps = (
    Array.isArray(fileConfig.allowedIps)
      ? fileConfig.allowedIps
      : (process.env.OPENROOM_TERMINAL_ALLOWED_IPS || '').split(',')
  )
    .map((part) => String(part).trim())
    .filter(Boolean);
  let allowed = false;
  let reason = '';
  if (!isAdminRequest(req)) {
    reason = 'Terminal is restricted to admin accounts';
  } else if (!enabled) {
    reason = 'Terminal disabled on host (set OPENROOM_TERMINAL_ENABLED=1)';
  } else if (!loopback && !allowRemote) {
    reason = 'Remote terminal disabled on host (set OPENROOM_TERMINAL_ALLOW_REMOTE=1)';
  } else if (!loopback && allowedIps.length === 0) {
    reason = 'Remote terminal requires an IP allowlist entry';
  } else if (!loopback && !allowedIps.some((rule) => ipMatches(address, rule))) {
    reason = `IP ${address || 'unknown'} is not in the terminal allowlist`;
  } else {
    allowed = true;
  }
  return { enabled, allowRemote, allowedIps, address, loopback, allowed, reason };
}

function isLoopback(req) {
  return isLoopbackAddress(clientIp(req));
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
    if (!isAuthenticatedRequest(req)) {
      console.warn('[terminal] rejected: authentication required', 'client:', clientIp(req));
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const status = getTerminalStatus(req);
    if (!status.allowed) {
      console.warn('[terminal] rejected:', status.reason, 'client:', status.address);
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
    const requestedCwd = process.env.OPENROOM_TERMINAL_CWD || process.env.HOME || process.cwd();
    const cwd = existsSync(requestedCwd) ? requestedCwd : process.cwd();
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
