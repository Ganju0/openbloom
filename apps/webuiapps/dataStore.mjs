/* eslint-env node */
/**
 * Shared data-directory & multi-user path resolver for OpenBloom.
 *
 * - Respects OPENROOM_DATA_DIR (default: ~/.openroom) so multiple processes or
 *   containers can each auto-create their own isolated data directory.
 * - In single-user mode (or for the primary admin account), data lives directly
 *   in OPENROOM_DATA_DIR so existing ~/.openroom setups stay 100% compatible.
 * - Additional accounts in multi-user mode automatically get isolated folders
 *   at OPENROOM_DATA_DIR/users/<username>/.
 */

import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_REPO_FILES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'files');

export const SAFE_USERNAME_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

export function getRootDataDir() {
  const raw = process.env.OPENROOM_DATA_DIR;
  if (typeof raw === 'string' && raw.trim()) {
    return resolve(raw.trim());
  }
  return join(homedir(), '.openroom');
}

export function normalizeUsername(value) {
  return String(value || '')
    .trim()
    .toLowerCase();
}

export function isValidUsername(value) {
  return SAFE_USERNAME_RE.test(normalizeUsername(value));
}

/**
 * Resolve the data directory for a given authenticated user object:
 *   user: { username: string, role: 'admin' | 'user', primary?: boolean } | null
 */
export function getUserDataDir(user) {
  const root = getRootDataDir();
  if (!user || user.primary || !user.username) {
    return root;
  }
  const clean = normalizeUsername(user.username);
  if (!SAFE_USERNAME_RE.test(clean)) {
    throw new Error('Invalid username');
  }
  return join(root, 'users', clean);
}

export function getUserKey(user) {
  if (!user || user.primary || !user.username) return 'primary';
  return `user:${normalizeUsername(user.username)}`;
}

export function getUserFilesDir(user, defaultRepoFilesDir = DEFAULT_REPO_FILES_DIR) {
  if (!user || user.primary || user.role === 'admin') {
    const envDir = process.env.OPENROOM_FILES_DIR;
    if (typeof envDir === 'string' && envDir.trim()) return resolve(envDir.trim());
    return defaultRepoFilesDir || DEFAULT_REPO_FILES_DIR;
  }
  return join(getUserDataDir(user), 'files');
}

export function getUserSessionsDir(user) {
  return join(getUserDataDir(user), 'sessions');
}

export function getUserJobsDir(user) {
  if (!user || user.primary || !user.username) {
    const envJobs = process.env.OPENROOM_JOBS_DIR;
    if (typeof envJobs === 'string' && envJobs.trim()) return resolve(envJobs.trim());
  }
  return join(getUserDataDir(user), 'jobs');
}

export function sanitizeRelPath(relPath) {
  return String(relPath || '')
    .replace(/[^a-zA-Z0-9_\-./]/g, '_')
    .replace(/\.\./g, '')
    .replace(/^\/+/, '');
}

export function readJsonFile(filePath, fallback = null) {
  try {
    if (!existsSync(filePath)) return fallback;
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJsonFileAtomic(filePath, data, mode) {
  const dir = resolve(filePath, '..');
  mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), mode ? { encoding: 'utf8', mode } : 'utf8');
  renameSync(tmp, filePath);
}

export function getSharedConfigPath() {
  return join(getRootDataDir(), 'shared-config.json');
}

export function readSharedConfig() {
  const raw = readJsonFile(getSharedConfigPath(), {});
  if (!raw || typeof raw !== 'object') {
    return { shareEndpoint: false, shareImageGen: false };
  }
  return {
    shareEndpoint: Boolean(raw.shareEndpoint),
    shareImageGen: Boolean(raw.shareImageGen),
    llm: raw.llm && typeof raw.llm === 'object' ? raw.llm : undefined,
    imageGen: raw.imageGen && typeof raw.imageGen === 'object' ? raw.imageGen : undefined,
  };
}

export function writeSharedConfig(next) {
  writeJsonFileAtomic(getSharedConfigPath(), next, 0o600);
}

function normalizePersistedConfig(raw) {
  if (!raw || typeof raw !== 'object') return {};
  // Legacy flat LLMConfig support
  if ('provider' in raw && !('llm' in raw)) {
    return { llm: raw };
  }
  return {
    ...(raw.llm && typeof raw.llm === 'object' ? { llm: raw.llm } : {}),
    ...(raw.imageGen && typeof raw.imageGen === 'object' ? { imageGen: raw.imageGen } : {}),
  };
}

export function readRawUserConfig(user) {
  const filePath = join(getUserDataDir(user), 'config.json');
  return normalizePersistedConfig(readJsonFile(filePath, {}));
}

export function writeUserConfig(user, payload) {
  const filePath = join(getUserDataDir(user), 'config.json');
  writeJsonFileAtomic(filePath, payload);
}

function hasConfiguredLlm(llm) {
  return !!(
    llm &&
    typeof llm === 'object' &&
    typeof llm.provider === 'string' &&
    llm.provider.trim() &&
    ((typeof llm.baseUrl === 'string' && llm.baseUrl.trim()) ||
      (typeof llm.apiKey === 'string' && llm.apiKey.trim()))
  );
}

function hasConfiguredImageGen(ig) {
  return !!(
    ig &&
    typeof ig === 'object' &&
    typeof ig.provider === 'string' &&
    ig.provider.trim() &&
    ((typeof ig.baseUrl === 'string' && ig.baseUrl.trim()) ||
      (typeof ig.apiKey === 'string' && ig.apiKey.trim()))
  );
}

/**
 * Resolve the effective LLM + ImageGen config for a user.
 * When `redactSharedSecrets` is true (for client GET /api/llm-config), any
 * admin-shared API keys are blanked out so guests can use the shared endpoint
 * without reading the admin's secret key.
 */
export function resolveEffectiveConfig(user, { redactSharedSecrets = false } = {}) {
  const own = readRawUserConfig(user);
  if (!user || user.primary || user.role === 'admin') {
    return own;
  }

  const shared = readSharedConfig();
  const primary = readRawUserConfig(null);
  const out = { ...own };

  if (!hasConfiguredLlm(own.llm) && shared.shareEndpoint) {
    const sharedLlm = hasConfiguredLlm(shared.llm)
      ? shared.llm
      : hasConfiguredLlm(primary.llm)
        ? primary.llm
        : null;
    if (sharedLlm) {
      out.llm = redactSharedSecrets
        ? { ...sharedLlm, apiKey: '', shared: true }
        : { ...sharedLlm };
      out._usingSharedLlm = true;
    }
  }

  if (!hasConfiguredImageGen(own.imageGen) && (shared.shareImageGen || shared.shareEndpoint)) {
    const sharedIg = hasConfiguredImageGen(shared.imageGen)
      ? shared.imageGen
      : hasConfiguredImageGen(primary.imageGen)
        ? primary.imageGen
        : null;
    if (sharedIg) {
      out.imageGen = redactSharedSecrets
        ? { ...sharedIg, apiKey: '', shared: true }
        : { ...sharedIg };
      out._usingSharedImageGen = true;
    }
  }

  return out;
}

function normalizeOrigin(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const host = u.hostname === 'localhost' ? '127.0.0.1' : u.hostname.toLowerCase();
    const port = u.port || (u.protocol === 'https:' ? '443' : '80');
    return `${u.protocol}//${host}:${port}`;
  } catch {
    return null;
  }
}

export function isPrivateOrLocalHostname(hostname) {
  const h = String(hostname || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h === '::' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  // IPv6 private/link-local/mapped ranges
  if (h.includes(':')) {
    if (h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('::ffff:')) {
      return true;
    }
    return false;
  }
  // IPv4 private, loopback, link-local, carrier-grade NAT
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

function getSharedTarget(kind) {
  const shared = readSharedConfig();
  const primary = readRawUserConfig(null);
  if (kind === 'llm') {
    if (!shared.shareEndpoint) return null;
    return hasConfiguredLlm(shared.llm)
      ? shared.llm
      : hasConfiguredLlm(primary.llm)
        ? primary.llm
        : null;
  }
  if (kind === 'comfy') {
    if (!shared.shareImageGen && !shared.shareEndpoint) return null;
    return hasConfiguredImageGen(shared.imageGen)
      ? shared.imageGen
      : hasConfiguredImageGen(primary.imageGen)
        ? primary.imageGen
        : null;
  }
  return null;
}

/**
 * Validate whether a proxy request targetUrl is allowed for the given user.
 * - Admins may proxy any valid http(s) URL without embedded credentials.
 * - Non-admin guests may ONLY proxy:
 *     (a) the exact host endpoint explicitly shared by the admin, OR
 *     (b) public HTTPS endpoints (blocking loopback/LAN/metadata SSRF).
 */
export function isAllowedProxyTarget(targetUrl, user, kind = 'llm') {
  let parsed;
  try {
    parsed = new URL(String(targetUrl || ''));
  } catch {
    return { allowed: false, reason: 'Invalid target URL' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { allowed: false, reason: 'Only http(s) URLs are allowed' };
  }
  if (parsed.username || parsed.password) {
    return { allowed: false, reason: 'Credentials in URL are not allowed' };
  }

  const isAdmin = !user || user.primary || user.role === 'admin';
  if (isAdmin) return { allowed: true, sharedTarget: null };

  const targetOrigin = normalizeOrigin(parsed.toString());
  const sharedTarget = getSharedTarget(kind);
  const sharedOrigin = sharedTarget?.baseUrl ? normalizeOrigin(sharedTarget.baseUrl) : null;

  if (sharedOrigin && targetOrigin === sharedOrigin) {
    return { allowed: true, sharedTarget };
  }

  if (parsed.protocol !== 'https:') {
    return {
      allowed: false,
      reason: 'Guest custom endpoints must use HTTPS (or use the admin-shared endpoint)',
    };
  }
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    return {
      allowed: false,
      reason: 'Guest accounts cannot proxy to private or loopback network addresses',
    };
  }
  return { allowed: true, sharedTarget: null };
}

const DEFAULT_GUEST_QUOTA_MB = 500;

export function getGuestQuotaBytes() {
  const raw = process.env.OPENROOM_GUEST_QUOTA_MB;
  if (raw === undefined || raw === '') return DEFAULT_GUEST_QUOTA_MB * 1024 * 1024;
  const mb = Number(raw);
  if (!Number.isFinite(mb) || mb <= 0) return 0; // 0 = unlimited
  return Math.floor(mb * 1024 * 1024);
}

export function getDirectorySizeBytes(dirPath) {
  if (!existsSync(dirPath)) return 0;
  let total = 0;
  const stack = [dirPath];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries = [];
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = join(current, entry.name);
      try {
        const st = lstatSync(full);
        if (st.isSymbolicLink()) continue;
        if (st.isDirectory()) stack.push(full);
        else total += st.size;
      } catch {
        // ignore racing deletions
      }
    }
  }
  return total;
}

/**
 * Enforce the per-guest total disk quota (default 500 MB; unlimited for admin).
 */
export function checkUserStorageQuota(user, incomingBytes = 0) {
  if (!user || user.primary || user.role === 'admin') {
    return { allowed: true, usedBytes: 0, limitBytes: 0 };
  }
  const limitBytes = getGuestQuotaBytes();
  if (limitBytes <= 0) {
    return { allowed: true, usedBytes: 0, limitBytes: 0 };
  }
  const usedBytes = getDirectorySizeBytes(getUserDataDir(user));
  const add = Math.max(0, Number(incomingBytes) || 0);
  if (usedBytes + add > limitBytes) {
    const limitMb = Math.round(limitBytes / (1024 * 1024));
    return {
      allowed: false,
      usedBytes,
      limitBytes,
      error: `Storage quota exceeded (${limitMb} MB limit). Delete old files or media to free space.`,
    };
  }
  return { allowed: true, usedBytes, limitBytes };
}
