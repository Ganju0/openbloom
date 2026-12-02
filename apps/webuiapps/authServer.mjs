import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const AUTH_DIR = join(homedir(), '.openroom');
const AUTH_FILE = join(AUTH_DIR, 'auth.json');
const COOKIE = 'openroom_session';
const SESSION_SECONDS = 60 * 60 * 24 * 30;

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
      // ignore malformed env
    }
  }
}

loadLocalEnv();

function readAuthFile() {
  if (!existsSync(AUTH_FILE)) return {};
  try {
    const parsed = JSON.parse(readFileSync(AUTH_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeAuthFile(data) {
  mkdirSync(AUTH_DIR, { recursive: true });
  writeFileSync(AUTH_FILE, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
}

function ensureSecret() {
  const file = readAuthFile();
  if (typeof file.secret === 'string' && file.secret.length >= 32) return file.secret;
  const secret = randomBytes(32).toString('hex');
  writeAuthFile({ ...file, secret });
  return secret;
}

function envPassword() {
  const value = process.env.OPENROOM_AUTH_PASSWORD;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function isConfigured() {
  return !!envPassword() || (typeof readAuthFile().hash === 'string' && !!readAuthFile().salt);
}

function constantEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function verifyPassword(password) {
  const env = envPassword();
  if (env) return constantEqual(password, env);
  const file = readAuthFile();
  if (typeof file.hash !== 'string' || typeof file.salt !== 'string') return false;
  const hash = scryptSync(password, file.salt, 64).toString('hex');
  return constantEqual(hash, file.hash);
}

function clientAddress(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '')
    .split(',')[0]
    .trim();
  const raw = forwarded || req.socket?.remoteAddress || '';
  return raw.replace(/^::ffff:/, '');
}

function isLoopback(req) {
  const address = clientAddress(req);
  return address === '127.0.0.1' || address === '::1';
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    out[part.slice(0, eq).trim()] = decodeURIComponent(part.slice(eq + 1).trim());
  }
  return out;
}

function sign(value, secret) {
  return createHmac('sha256', secret).update(value).digest('hex');
}

function createToken() {
  const secret = ensureSecret();
  const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  return `${expires}.${sign(String(expires), secret)}`;
}

function verifyToken(token) {
  if (typeof token !== 'string') return false;
  const [expiresRaw, signature] = token.split('.');
  const expires = Number(expiresRaw);
  if (!Number.isFinite(expires) || expires < Date.now() / 1000 || !signature) return false;
  const secret = readAuthFile().secret;
  if (typeof secret !== 'string') return false;
  return constantEqual(signature, sign(String(expires), secret));
}

export function isAuthenticatedRequest(req) {
  if (!isConfigured()) return false;
  return verifyToken(parseCookies(req)[COOKIE]);
}

function cookieHeader(req, value, maxAge) {
  const secure =
    String(req.headers['x-forwarded-proto'] || '').includes('https') || !!req.socket?.encrypted;
  return `${COOKIE}=${encodeURIComponent(value)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${
    secure ? '; Secure' : ''
  }`;
}

function sendJson(res, status, body) {
  if (res.headersSent || res.writableEnded) return;
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('error', reject);
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString() || '{}'));
      } catch (err) {
        reject(err);
      }
    });
  });
}

export async function handleAuthRequest(req, res) {
  const pathname = new URL(req.url || '', 'http://localhost').pathname;
  if (!pathname.startsWith('/api/auth/')) return false;

  if (pathname === '/api/auth/status' && req.method === 'GET') {
    sendJson(res, 200, {
      configured: isConfigured(),
      authenticated: isAuthenticatedRequest(req),
      loopback: isLoopback(req),
      address: clientAddress(req),
    });
    return true;
  }

  if (pathname === '/api/auth/setup' && req.method === 'POST') {
    if (isConfigured()) {
      sendJson(res, 409, { error: 'Authentication is already configured' });
      return true;
    }
    if (!isLoopback(req)) {
      sendJson(res, 403, { error: 'Set the first password from the host machine' });
      return true;
    }
    try {
      const body = await readBody(req);
      const password = String(body.password || '');
      if (password.length < 8) {
        sendJson(res, 400, { error: 'Password must be at least 8 characters' });
        return true;
      }
      const salt = randomBytes(16).toString('hex');
      const hash = scryptSync(password, salt, 64).toString('hex');
      const secret = randomBytes(32).toString('hex');
      writeAuthFile({ salt, hash, secret, createdAt: Date.now() });
      res.setHeader('Set-Cookie', cookieHeader(req, createToken(), SESSION_SECONDS));
      sendJson(res, 200, { ok: true });
    } catch (err) {
      sendJson(res, 400, { error: String(err) });
    }
    return true;
  }

  if (pathname === '/api/auth/login' && req.method === 'POST') {
    if (!isConfigured()) {
      sendJson(res, 409, { error: 'Authentication is not configured yet' });
      return true;
    }
    try {
      const body = await readBody(req);
      if (!verifyPassword(String(body.password || ''))) {
        sendJson(res, 401, { error: 'Invalid password' });
        return true;
      }
      res.setHeader('Set-Cookie', cookieHeader(req, createToken(), SESSION_SECONDS));
      sendJson(res, 200, { ok: true });
    } catch (err) {
      sendJson(res, 400, { error: String(err) });
    }
    return true;
  }

  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    res.setHeader('Set-Cookie', cookieHeader(req, '', 0));
    sendJson(res, 200, { ok: true });
    return true;
  }

  return false;
}

function isAsset(pathname) {
  return (
    pathname === '/login' ||
    pathname.startsWith('/@') ||
    pathname.startsWith('/src/') ||
    pathname.startsWith('/node_modules/') ||
    pathname.startsWith('/vendor/') ||
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/audrey/') ||
    pathname === '/favicon.ico' ||
    /\.(?:js|mjs|css|map|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|mp4|webm)$/i.test(pathname)
  );
}

export async function authMiddleware(req, res, next) {
  const pathname = new URL(req.url || '', 'http://localhost').pathname;
  if (await handleAuthRequest(req, res)) return;
  if (isAsset(pathname) || isAuthenticatedRequest(req)) {
    next();
    return;
  }
  if (pathname.startsWith('/api/')) {
    sendJson(res, 401, { error: 'Authentication required' });
    return;
  }
  const acceptsHtml = String(req.headers.accept || '').includes('text/html');
  if (req.method === 'GET' && acceptsHtml) {
    res.writeHead(302, { Location: '/login' });
    res.end();
    return;
  }
  sendJson(res, 401, { error: 'Authentication required' });
}
