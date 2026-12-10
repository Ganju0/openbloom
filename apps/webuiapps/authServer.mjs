/* eslint-env node */
/**
 * Authentication & seamless single-user / opt-in multi-user account system.
 *
 * - Single-user mode (default): one password set from the host machine. You are
 *   automatically the primary admin with zero extra UI clutter.
 * - Multi-user mode (opt-in): creating one or more additional accounts enables
 *   username + password sign-in and automatically isolates each user's data in
 *   OPENROOM_DATA_DIR/users/<username>/.
 */

import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getRootDataDir,
  getUserDataDir,
  isValidUsername,
  normalizeUsername,
  readSharedConfig,
  writeSharedConfig,
} from './dataStore.mjs';

const COOKIE = 'openroom_session';
const SESSION_SECONDS = 60 * 60 * 24 * 30;
const PRIMARY_USERNAME = 'admin';
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;

/** @type {Map<string, number[]>} ip -> failure timestamps */
const loginFailures = new Map();

export function isStrictMultiUserHosting() {
  return process.env.OPENROOM_MULTIUSER === '1';
}

export function isDevSingleUserMode() {
  return (
    process.env.NODE_ENV === 'development' &&
    process.env.OPENROOM_ALLOW_DEV_MULTIUSER !== '1' &&
    !isStrictMultiUserHosting()
  );
}

function checkLoginRateLimit(ip) {
  const now = Date.now();
  const recent = (loginFailures.get(ip) || []).filter((ts) => now - ts < LOGIN_WINDOW_MS);
  if (recent.length > 0) loginFailures.set(ip, recent);
  else loginFailures.delete(ip);
  if (recent.length >= LOGIN_MAX_FAILURES) {
    const oldest = recent[0];
    const retryAfterSec = Math.max(1, Math.ceil((LOGIN_WINDOW_MS - (now - oldest)) / 1000));
    return { limited: true, retryAfterSec };
  }
  return { limited: false, retryAfterSec: 0 };
}

function recordLoginFailure(ip) {
  const now = Date.now();
  const recent = (loginFailures.get(ip) || []).filter((ts) => now - ts < LOGIN_WINDOW_MS);
  recent.push(now);
  loginFailures.set(ip, recent);
}

function clearLoginFailures(ip) {
  loginFailures.delete(ip);
}

export function _resetAuthRateLimitForTests() {
  loginFailures.clear();
}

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

function authDir() {
  return getRootDataDir();
}

function authFile() {
  return join(authDir(), 'auth.json');
}

function readAuthFile() {
  const file = authFile();
  if (!existsSync(file)) return {};
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeAuthFile(data) {
  mkdirSync(authDir(), { recursive: true });
  writeFileSync(authFile(), JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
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
  const file = readAuthFile();
  return !!envPassword() || (typeof file.hash === 'string' && !!file.salt);
}

function listExtraUsers(file = readAuthFile()) {
  return Array.isArray(file.users) ? file.users : [];
}

export function isMultiUserMode() {
  return isStrictMultiUserHosting() || listExtraUsers().length > 0;
}

function constantEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function hashPassword(password, salt) {
  return scryptSync(password, salt, 64).toString('hex');
}

function verifyPrimaryPassword(password, file = readAuthFile()) {
  const env = envPassword();
  if (env) return constantEqual(password, env);
  if (typeof file.hash !== 'string' || typeof file.salt !== 'string') return false;
  return constantEqual(hashPassword(password, file.salt), file.hash);
}

function authenticateCredentials(usernameRaw, password) {
  const file = readAuthFile();
  const cleanUser = normalizeUsername(usernameRaw);

  if (!cleanUser || cleanUser === PRIMARY_USERNAME) {
    if (!verifyPrimaryPassword(password, file)) return null;
    return { username: PRIMARY_USERNAME, role: 'admin', primary: true };
  }

  const found = listExtraUsers(file).find((u) => u && normalizeUsername(u.username) === cleanUser);
  if (!found || typeof found.hash !== 'string' || typeof found.salt !== 'string') return null;
  if (!constantEqual(hashPassword(password, found.salt), found.hash)) return null;
  return {
    username: normalizeUsername(found.username),
    role: found.role === 'admin' ? 'admin' : 'user',
    primary: false,
  };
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

function createToken(username = PRIMARY_USERNAME) {
  const secret = ensureSecret();
  const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const clean = normalizeUsername(username) || PRIMARY_USERNAME;
  const payload = `v2.${clean}.${expires}`;
  return `${payload}.${sign(payload, secret)}`;
}

function resolveUserFromToken(token) {
  if (typeof token !== 'string' || !token) return null;
  const file = readAuthFile();
  const secret = file.secret;
  if (typeof secret !== 'string') return null;

  // v2 token: v2.<username>.<expires>.<sig>
  if (token.startsWith('v2.')) {
    const parts = token.split('.');
    if (parts.length !== 4) return null;
    const [, username, expiresRaw, signature] = parts;
    const expires = Number(expiresRaw);
    if (!Number.isFinite(expires) || expires < Date.now() / 1000 || !signature) return null;
    const payload = `v2.${username}.${expiresRaw}`;
    if (!constantEqual(signature, sign(payload, secret))) return null;
    if (username === PRIMARY_USERNAME) {
      return { username: PRIMARY_USERNAME, role: 'admin', primary: true };
    }
    const found = listExtraUsers(file).find(
      (u) => u && normalizeUsername(u.username) === username,
    );
    if (!found) return null;
    return {
      username,
      role: found.role === 'admin' ? 'admin' : 'user',
      primary: false,
    };
  }

  // Legacy v1 token: <expires>.<sig> -> primary admin
  const [expiresRaw, signature] = token.split('.');
  const expires = Number(expiresRaw);
  if (!Number.isFinite(expires) || expires < Date.now() / 1000 || !signature) return null;
  if (!constantEqual(signature, sign(String(expires), secret))) return null;
  return { username: PRIMARY_USERNAME, role: 'admin', primary: true };
}

export function getAuthenticatedUser(req) {
  if (!isConfigured()) return null;
  return resolveUserFromToken(parseCookies(req)[COOKIE]);
}

export function isAuthenticatedRequest(req) {
  return !!getAuthenticatedUser(req);
}

export function isAdminRequest(req) {
  if (isStrictMultiUserHosting()) return false;
  const user = req.openroomUser || getAuthenticatedUser(req);
  if (!user) return false;
  return user.primary === true || user.role === 'admin';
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

function publicUsersList(file = readAuthFile()) {
  const list = [
    {
      username: PRIMARY_USERNAME,
      role: 'admin',
      primary: true,
      createdAt: file.createdAt || null,
    },
    ...listExtraUsers(file).map((u) => ({
      username: normalizeUsername(u.username),
      role: u.role === 'admin' ? 'admin' : 'user',
      primary: false,
      createdAt: u.createdAt || null,
    })),
  ];
  return list;
}

export async function handleAuthRequest(req, res) {
  const pathname = new URL(req.url || '', 'http://localhost').pathname;
  if (!pathname.startsWith('/api/auth/')) return false;

  if (pathname === '/api/auth/status' && req.method === 'GET') {
    const user = getAuthenticatedUser(req);
    const devLocked = isDevSingleUserMode();
    const strictMulti = isStrictMultiUserHosting();
    sendJson(res, 200, {
      configured: isConfigured(),
      authenticated: !!user && (!devLocked || user.primary || user.role === 'admin'),
      loopback: isLoopback(req),
      address: clientAddress(req),
      multiUser: !devLocked && isMultiUserMode(),
      devSingleUser: devLocked,
      user: user
        ? {
            username: user.username,
            role: strictMulti ? 'user' : user.role,
            primary: strictMulti ? false : !!user.primary,
          }
        : null,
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
      const hash = hashPassword(password, salt);
      const secret = randomBytes(32).toString('hex');
      writeAuthFile({ salt, hash, secret, users: [], createdAt: Date.now() });
      res.setHeader('Set-Cookie', cookieHeader(req, createToken(PRIMARY_USERNAME), SESSION_SECONDS));
      sendJson(res, 200, { ok: true, user: { username: PRIMARY_USERNAME, role: 'admin', primary: true } });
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
    const ip = clientAddress(req) || 'unknown';
    const rate = checkLoginRateLimit(ip);
    if (rate.limited) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      sendJson(res, 429, {
        error: `Too many failed sign-in attempts. Try again in ${rate.retryAfterSec}s.`,
      });
      return true;
    }
    try {
      const body = await readBody(req);
      const user = authenticateCredentials(body.username, String(body.password || ''));
      if (!user) {
        recordLoginFailure(ip);
        sendJson(res, 401, { error: 'Invalid credentials' });
        return true;
      }
      if (isDevSingleUserMode() && !user.primary && user.role !== 'admin') {
        sendJson(res, 403, {
          error: 'Guest sign-in is disabled in dev mode. Run ./start.sh for multi-user mode.',
        });
        return true;
      }
      clearLoginFailures(ip);
      // Ensure isolated user directory exists on login
      mkdirSync(getUserDataDir(user), { recursive: true });
      res.setHeader('Set-Cookie', cookieHeader(req, createToken(user.username), SESSION_SECONDS));
      sendJson(res, 200, { ok: true, user });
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

  // ---- Admin-only account & shared-endpoint management ----
  const currentUser = getAuthenticatedUser(req);
  if (!currentUser) {
    sendJson(res, 401, { error: 'Authentication required' });
    return true;
  }
  if (!currentUser.primary && currentUser.role !== 'admin') {
    sendJson(res, 403, { error: 'Admin privileges required' });
    return true;
  }

  if (pathname === '/api/auth/users' && req.method === 'GET') {
    sendJson(res, 200, {
      multiUser: isMultiUserMode(),
      users: publicUsersList(),
      sharedConfig: readSharedConfig(),
    });
    return true;
  }

  if (pathname === '/api/auth/users' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const username = normalizeUsername(body.username);
      const password = String(body.password || '');
      const role = body.role === 'admin' ? 'admin' : 'user';
      if (!isValidUsername(username) || username === PRIMARY_USERNAME) {
        sendJson(res, 400, {
          error: 'Username must be 1-32 lowercase letters, numbers, hyphens, or underscores (and not "admin")',
        });
        return true;
      }
      if (password.length < 8) {
        sendJson(res, 400, { error: 'Password must be at least 8 characters' });
        return true;
      }
      const file = readAuthFile();
      const existing = listExtraUsers(file);
      if (existing.some((u) => normalizeUsername(u.username) === username)) {
        sendJson(res, 409, { error: `User "${username}" already exists` });
        return true;
      }
      const salt = randomBytes(16).toString('hex');
      const hash = hashPassword(password, salt);
      const nextUsers = [...existing, { username, salt, hash, role, createdAt: Date.now() }];
      writeAuthFile({ ...file, users: nextUsers });
      // Auto-create isolated user data folder immediately
      mkdirSync(getUserDataDir({ username, role, primary: false }), { recursive: true });
      sendJson(res, 201, {
        ok: true,
        multiUser: true,
        users: publicUsersList({ ...file, users: nextUsers }),
      });
    } catch (err) {
      sendJson(res, 400, { error: String(err) });
    }
    return true;
  }

  if (pathname.startsWith('/api/auth/users/') && req.method === 'DELETE') {
    const username = normalizeUsername(decodeURIComponent(pathname.slice('/api/auth/users/'.length)));
    if (!username || username === PRIMARY_USERNAME) {
      sendJson(res, 400, { error: 'Cannot delete the primary admin account' });
      return true;
    }
    const file = readAuthFile();
    const existing = listExtraUsers(file);
    const nextUsers = existing.filter((u) => normalizeUsername(u.username) !== username);
    if (nextUsers.length === existing.length) {
      sendJson(res, 404, { error: `User "${username}" not found` });
      return true;
    }
    writeAuthFile({ ...file, users: nextUsers });
    sendJson(res, 200, {
      ok: true,
      multiUser: nextUsers.length > 0,
      users: publicUsersList({ ...file, users: nextUsers }),
    });
    return true;
  }

  if (pathname === '/api/auth/shared-config' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const prev = readSharedConfig();
      const next = {
        ...prev,
        shareEndpoint:
          typeof body.shareEndpoint === 'boolean' ? body.shareEndpoint : prev.shareEndpoint,
        shareImageGen:
          typeof body.shareImageGen === 'boolean' ? body.shareImageGen : prev.shareImageGen,
      };
      writeSharedConfig(next);
      sendJson(res, 200, { ok: true, sharedConfig: next });
    } catch (err) {
      sendJson(res, 400, { error: String(err) });
    }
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
  const user = getAuthenticatedUser(req);
  if (user) {
    if (isDevSingleUserMode() && !user.primary && user.role !== 'admin') {
      if (pathname.startsWith('/api/')) {
        sendJson(res, 403, {
          error: 'Dev mode is locked to single-user admin. Use ./start.sh for multi-user mode.',
        });
        return;
      }
      if (!isAsset(pathname)) {
        res.writeHead(302, { Location: '/login' });
        res.end();
        return;
      }
    }
    req.openroomUser = user;
    next();
    return;
  }
  if (pathname === '/api/pi/tool' && req.headers['x-pi-token']) {
    next();
    return;
  }
  if (isAsset(pathname)) {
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
