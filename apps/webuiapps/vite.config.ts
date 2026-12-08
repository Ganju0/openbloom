import { UserConfigExport, ConfigEnv, loadEnv } from 'vite';
import type { PluginOption, Plugin } from 'vite';
import legacy from '@vitejs/plugin-legacy';
import react from '@vitejs/plugin-react-swc';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'path';
import { visualizer } from 'rollup-plugin-visualizer';
import autoprefixer from 'autoprefixer';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import * as fs from 'fs';
import { generateLogFileName, createLogMiddleware } from './src/lib/logPlugin';
import { appGeneratorPlugin } from './src/lib/appGeneratorPlugin';
import { injectWallpaperGuard } from './src/lib/wallpaperGuard';
import { handleServerRequest } from '../server/src/server.mjs';
import { attachTerminalServer, getTerminalStatus } from './terminalServer.mjs';
import { authMiddleware, isAdminRequest } from './authServer.mjs';
import {
  checkUserStorageQuota,
  getRootDataDir,
  getUserDataDir,
  getUserFilesDir,
  getUserSessionsDir,
  isAllowedProxyTarget,
  readSharedConfig,
  resolveEffectiveConfig,
  writeUserConfig,
} from './dataStore.mjs';
import { serverJobsMiddleware } from './serverJobs.mjs';
import {
  deleteLibraryVideo,
  fetchVideoClip,
  getCachedMediaFile,
  getLibraryDownloads,
  getLibraryMediaFile,
  getYtDlpStatus,
  listLibraryVideos,
  resolveVideoStream,
  saveVideoToLibrary,
  searchVideos,
  streamResolvedVideo,
} from './ytdlpManager.mjs';

type AuthedReq = import('http').IncomingMessage & {
  openroomUser?: { username: string; role: 'admin' | 'user'; primary?: boolean } | null;
};

/** LLM config persistence plugin — per-user config.json with optional shared endpoint */
function llmConfigPlugin(): Plugin {
  return {
    name: 'llm-config',
    configureServer(server) {
      server.middlewares.use('/api/llm-config', (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        const user = (req as AuthedReq).openroomUser ?? null;

        if (req.method === 'GET') {
          try {
            const effective = resolveEffectiveConfig(user, { redactSharedSecrets: true });
            res.writeHead(200);
            res.end(JSON.stringify(effective || {}));
          } catch (err) {
            res.writeHead(500);
            res.end(JSON.stringify({ error: String(err) }));
          }
          return;
        }

        if (req.method === 'POST') {
          const chunks: Buffer[] = [];
          req.on('data', (chunk: Buffer) => chunks.push(chunk));
          req.on('end', () => {
            try {
              const body = Buffer.concat(chunks).toString();
              const parsed = JSON.parse(body);
              writeUserConfig(user, parsed);
              res.writeHead(200);
              res.end(JSON.stringify({ ok: true }));
            } catch (err) {
              res.writeHead(500);
              res.end(JSON.stringify({ error: String(err) }));
            }
          });
          return;
        }

        res.writeHead(405);
        res.end(JSON.stringify({ error: 'Method not allowed' }));
      });
    },
  };
}

/**
 * Session data plugin — reads/writes files under ~/.openroom/sessions/
 * API: /api/session-data?path={charId}/{modId}/chat/history.json
 * Supports GET, POST, DELETE.
 */
function sessionDataPlugin(): Plugin {
  return {
    name: 'session-data',
    configureServer(server) {
      server.middlewares.use('/api/session-data', (req, res) => {
        res.setHeader('Content-Type', 'application/json');

        const url = new URL(req.url || '', 'http://localhost');
        const relPath = url.searchParams.get('path') || '';
        const action = url.searchParams.get('action') || '';

        if (!relPath) {
          res.writeHead(400);
          res.end(JSON.stringify({ error: 'Missing path parameter' }));
          return;
        }

        // Sanitize: only allow alphanumeric, underscore, hyphen, dot, forward slash
        const safePath = relPath.replace(/[^a-zA-Z0-9_\-./]/g, '_').replace(/\.\./g, '');
        const sessionsDir = getUserSessionsDir((req as AuthedReq).openroomUser ?? null);
        const filePath = join(sessionsDir, safePath);

        // Directory listing: ?action=list&path=...
        if (action === 'list' && req.method === 'GET') {
          try {
            if (!fs.existsSync(filePath) || !fs.statSync(filePath).isDirectory()) {
              res.writeHead(200);
              res.end(JSON.stringify({ files: [], not_exists: !fs.existsSync(filePath) }));
              return;
            }
            const entries = fs.readdirSync(filePath, { withFileTypes: true });
            const files = entries.map((e) => ({
              path: safePath === '' || safePath === '/' ? e.name : `${safePath}/${e.name}`,
              type: e.isDirectory() ? 1 : 0,
              size: e.isDirectory() ? 0 : fs.statSync(join(filePath, e.name)).size,
            }));
            res.writeHead(200);
            res.end(JSON.stringify({ files, not_exists: false }));
          } catch (err) {
            res.writeHead(500);
            res.end(JSON.stringify({ error: String(err) }));
          }
          return;
        }

        if (req.method === 'GET') {
          try {
            if (fs.existsSync(filePath)) {
              const ext = filePath.split('.').pop()?.toLowerCase() || '';
              if (ext === 'html' || ext === 'htm') {
                const html = fs.readFileSync(filePath, 'utf-8');
                const body = /(^|\/)wallpapers\//.test(safePath)
                  ? injectWallpaperGuard(html)
                  : html;
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                res.writeHead(200);
                res.end(body);
                return;
              }
              const binaryMimes: Record<string, string> = {
                png: 'image/png',
                jpg: 'image/jpeg',
                jpeg: 'image/jpeg',
                gif: 'image/gif',
                webp: 'image/webp',
                svg: 'image/svg+xml',
                mp4: 'video/mp4',
                webm: 'video/webm',
                mov: 'video/quicktime',
                ogg: 'video/ogg',
                m4v: 'video/mp4',
              };
              const mime = binaryMimes[ext];
              if (mime) {
                res.setHeader('Content-Type', mime);
                res.writeHead(200);
                res.end(fs.readFileSync(filePath));
              } else {
                res.writeHead(200);
                res.end(fs.readFileSync(filePath, 'utf-8'));
              }
            } else {
              res.writeHead(200);
              res.end('{}');
            }
          } catch (err) {
            res.writeHead(500);
            res.end(JSON.stringify({ error: String(err) }));
          }
          return;
        }

        if (req.method === 'POST') {
          const chunks: Buffer[] = [];
          req.on('data', (chunk: Buffer) => chunks.push(chunk));
          req.on('end', () => {
            try {
              const buf = Buffer.concat(chunks);
              const quota = checkUserStorageQuota(
                (req as AuthedReq).openroomUser ?? null,
                buf.length,
              );
              if (!quota.allowed) {
                res.writeHead(413);
                res.end(JSON.stringify({ error: quota.error }));
                return;
              }
              const dir = filePath.substring(0, filePath.lastIndexOf('/'));
              fs.mkdirSync(dir, { recursive: true });
              const ct = (req.headers['content-type'] || '').toLowerCase();
              if (
                ct.startsWith('image/') ||
                ct.startsWith('video/') ||
                ct === 'application/octet-stream'
              ) {
                fs.writeFileSync(filePath, buf);
              } else {
                fs.writeFileSync(filePath, buf.toString(), 'utf-8');
              }
              res.writeHead(200);
              res.end(JSON.stringify({ ok: true }));
            } catch (err) {
              res.writeHead(500);
              res.end(JSON.stringify({ error: String(err) }));
            }
          });
          return;
        }

        if (req.method === 'DELETE') {
          try {
            if (fs.existsSync(filePath)) {
              fs.unlinkSync(filePath);
            }
            res.writeHead(200);
            res.end(JSON.stringify({ ok: true }));
          } catch (err) {
            res.writeHead(500);
            res.end(JSON.stringify({ error: String(err) }));
          }
          return;
        }

        res.writeHead(405);
        res.end(JSON.stringify({ error: 'Method not allowed' }));
      });

      // Session reset: DELETE /api/session-data?action=reset&path={charId}/{modId}
      // Recursively removes the entire session directory
      server.middlewares.use('/api/session-reset', (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'DELETE') {
          res.writeHead(405);
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }

        const url = new URL(req.url || '', 'http://localhost');
        const relPath = url.searchParams.get('path') || '';
        if (!relPath) {
          res.writeHead(400);
          res.end(JSON.stringify({ error: 'Missing path parameter' }));
          return;
        }

        const safePath = relPath.replace(/[^a-zA-Z0-9_\-./]/g, '_').replace(/\.\./g, '');
        const sessionsDir = getUserSessionsDir((req as AuthedReq).openroomUser ?? null);
        const targetDir = join(sessionsDir, safePath);

        try {
          if (fs.existsSync(targetDir)) {
            fs.rmSync(targetDir, { recursive: true, force: true });
          }
          res.writeHead(200);
          res.end(JSON.stringify({ ok: true }));
        } catch (err) {
          res.writeHead(500);
          res.end(JSON.stringify({ error: String(err) }));
        }
      });
    },
  };
}

/** Debug log plugin — writes browser logs to logs/debug-*.log */
function logServerPlugin(): Plugin {
  return {
    name: 'log-server',
    configureServer(server) {
      const logDir = join(__dirname, 'logs');
      const logFile = join(logDir, generateLogFileName());
      const middleware = createLogMiddleware(logFile, fs);

      server.middlewares.use('/api/log', middleware);

      server.httpServer?.once('listening', () => {
        console.log(`\n  [DebugLog] Writing to: ${logFile}\n`);
      });
    },
  };
}

/** llama-swap control routes, served in-process (no sidecar). */
function llamaApiPlugin(): Plugin {
  return {
    name: 'openroom-llama-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const pathname = (req.url || '').split('?')[0];
        const owned =
          pathname === '/api/health' ||
          pathname === '/api/llamaswap' ||
          pathname.startsWith('/api/llamaswap/') ||
          pathname === '/api/model-params';
        if (!owned) {
          next();
          return;
        }
        const admin = isAdminRequest(req);
        if (!admin) {
          if (pathname === '/api/health') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
            return;
          }
          if (pathname === '/api/model-params' && req.method !== 'GET') {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Admin privileges required' }));
            return;
          }
          if (pathname === '/api/llamaswap' || pathname.startsWith('/api/llamaswap/')) {
            const shared = readSharedConfig();
            const allowedReadOnly =
              shared.shareEndpoint &&
              req.method === 'GET' &&
              (pathname === '/api/llamaswap/v1/models' || pathname === '/api/llamaswap/running');
            if (!allowedReadOnly) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Admin privileges required' }));
              return;
            }
          }
        }
        try {
          const handled = await handleServerRequest(req, res);
          if (!handled) next();
        } catch (err) {
          if (!res.headersSent) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: String(err) }));
          }
        }
      });
    },
  };
}

/** Read a request body with a hard size limit. */
function readRequestBuffer(req: import('http').IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error(`body too large (max ${limit} bytes)`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * File manager API, rooted at the repository directory. Every path is
 * resolved and checked so it cannot escape the root through `..` or symlinks.
 */
function fileManagerPlugin(): Plugin {
  const defaultRoot = resolve(__dirname, '../..', 'files');
  const MAX_READ = 1_000_000;
  const MAX_JSON = 2_000_000;
  const MAX_UPLOAD = 50_000_000;

  const sendJson = (res: import('http').ServerResponse, status: number, data: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  const sendError = (res: import('http').ServerResponse, err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    const status = message === 'not found' ? 404 : message.includes('outside root') ? 403 : 400;
    if (!res.headersSent) sendJson(res, status, { error: message });
  };
  const readJson = async (req: import('http').IncomingMessage) => {
    const body = await readRequestBuffer(req, MAX_JSON);
    return JSON.parse(body.toString('utf-8') || '{}') as Record<string, unknown>;
  };
  const safeName = (name: unknown): string => {
    const value = String(name ?? '').trim();
    if (!value || value === '.' || value === '..' || /[\\/\0]/.test(value)) {
      throw new Error('invalid name');
    }
    return value;
  };

  return {
    name: 'file-manager',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url || '/', 'http://localhost');
        if (!url.pathname.startsWith('/api/files')) {
          next();
          return;
        }
        if (!isAdminRequest(req)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Files app is disabled in multi-user mode' }));
          return;
        }
        const root = getUserFilesDir((req as AuthedReq).openroomUser ?? null, defaultRoot);
        fs.mkdirSync(root, { recursive: true });
        const rootReal = fs.realpathSync(root);

        const inside = (target: string, base = rootReal) => {
          const rel = relative(base, target);
          return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
        };
        const lexical = (rel: string): string => {
          const cleaned = (rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
          const target = resolve(root, cleaned);
          if (!inside(target, root)) throw new Error('path outside root');
          return target;
        };
        const existing = (rel: string): string => {
          const target = lexical(rel);
          if (!fs.existsSync(target)) throw new Error('not found');
          const real = fs.realpathSync(target);
          if (!inside(real)) throw new Error('path outside root');
          return real;
        };
        const parentReal = (target: string): string => {
          const parent = dirname(target);
          if (!fs.existsSync(parent)) throw new Error('parent directory not found');
          const real = fs.realpathSync(parent);
          if (!inside(real)) throw new Error('path outside root');
          return real;
        };
        const missing = (rel: string): string => {
          const target = lexical(rel);
          if (target === root) throw new Error('cannot modify the root');
          if (fs.existsSync(target)) throw new Error('already exists');
          parentReal(target);
          return target;
        };
        const writable = (target: string) => {
          if (target === root) throw new Error('cannot modify the root');
          let stat: fs.Stats | null = null;
          try {
            stat = fs.lstatSync(target);
          } catch {
            stat = null;
          }
          if (!stat) {
            parentReal(target);
            return;
          }
          if (stat.isSymbolicLink()) {
            let real: string;
            try {
              real = fs.realpathSync(target);
            } catch {
              throw new Error('cannot write through a dangling symlink');
            }
            if (!inside(real)) throw new Error('path outside root');
            if (fs.statSync(real).isDirectory()) throw new Error('target is a directory');
            return;
          }
          if (stat.isDirectory()) throw new Error('target is a directory');
        };
        const relPath = (target: string) => relative(root, target).split(sep).join('/');

        const route = url.pathname.slice('/api/files'.length) || '/';
        try {
          if (req.method === 'GET' && route === '/list') {
            const dir = existing(url.searchParams.get('path') || '');
            const stat = fs.statSync(dir);
            if (!stat.isDirectory()) throw new Error('not a directory');
            const entries = fs.readdirSync(dir, { withFileTypes: true }).map((entry) => {
              const full = join(dir, entry.name);
              let targetStat: fs.Stats | null = null;
              let linkStat: fs.Stats | null = null;
              try {
                targetStat = fs.statSync(full);
              } catch {
                targetStat = null;
              }
              try {
                linkStat = fs.lstatSync(full);
              } catch {
                linkStat = null;
              }
              return {
                name: entry.name,
                path: relPath(full),
                type: targetStat?.isDirectory() ? 'dir' : 'file',
                size: targetStat?.size ?? 0,
                mtime: targetStat?.mtimeMs ?? 0,
                symlink: !!linkStat?.isSymbolicLink(),
              };
            });
            entries.sort((a, b) =>
              a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1,
            );
            sendJson(res, 200, {
              root: basename(root),
              path: relPath(dir),
              entries,
            });
            return;
          }

          if (req.method === 'GET' && route === '/read') {
            const file = existing(url.searchParams.get('path') || '');
            const stat = fs.statSync(file);
            if (!stat.isFile()) throw new Error('not a file');
            if (stat.size > MAX_READ) throw new Error(`file too large (max ${MAX_READ} bytes)`);
            const buffer = fs.readFileSync(file);
            if (buffer.subarray(0, 8192).includes(0)) {
              sendJson(res, 415, { error: 'binary file' });
              return;
            }
            sendJson(res, 200, {
              path: relPath(file),
              content: buffer.toString('utf-8'),
              size: stat.size,
              mtime: stat.mtimeMs,
            });
            return;
          }

          if (req.method === 'GET' && route === '/download') {
            const file = existing(url.searchParams.get('path') || '');
            const stat = fs.statSync(file);
            if (!stat.isFile()) throw new Error('not a file');
            res.writeHead(200, {
              'Content-Type': 'application/octet-stream',
              'Content-Length': String(stat.size),
              'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(basename(file))}`,
            });
            fs.createReadStream(file).pipe(res);
            return;
          }

          if (req.method === 'POST' && route === '/write') {
            const body = await readJson(req);
            const target = lexical(String(body.path ?? ''));
            writable(target);
            const content = String(body.content ?? '');
            const quota = checkUserStorageQuota(
              (req as AuthedReq).openroomUser ?? null,
              Buffer.byteLength(content, 'utf8'),
            );
            if (!quota.allowed) {
              sendJson(res, 413, { error: quota.error });
              return;
            }
            fs.writeFileSync(target, content, 'utf-8');
            sendJson(res, 200, { ok: true, path: relPath(target) });
            return;
          }

          if (req.method === 'POST' && route === '/mkdir') {
            const body = await readJson(req);
            const target = missing(String(body.path ?? ''));
            fs.mkdirSync(target);
            sendJson(res, 200, { ok: true, path: relPath(target) });
            return;
          }

          if (req.method === 'POST' && route === '/rename') {
            const body = await readJson(req);
            const source = lexical(String(body.path ?? ''));
            if (source === root) throw new Error('cannot modify the root');
            if (!fs.existsSync(source)) throw new Error('not found');
            parentReal(source);
            const name = safeName(body.newName);
            const target = join(dirname(source), name);
            if (!inside(target, root)) throw new Error('path outside root');
            if (fs.existsSync(target)) throw new Error('already exists');
            fs.renameSync(source, target);
            sendJson(res, 200, { ok: true, path: relPath(target) });
            return;
          }

          if (req.method === 'POST' && route === '/delete') {
            const body = await readJson(req);
            const target = lexical(String(body.path ?? ''));
            if (target === root) throw new Error('cannot modify the root');
            if (!fs.existsSync(target)) throw new Error('not found');
            parentReal(target);
            fs.rmSync(target, { recursive: true, force: false });
            sendJson(res, 200, { ok: true });
            return;
          }

          if (req.method === 'POST' && route === '/upload') {
            const dir = existing(url.searchParams.get('path') || '');
            if (!fs.statSync(dir).isDirectory()) throw new Error('not a directory');
            const name = safeName(url.searchParams.get('name'));
            const target = join(dir, name);
            if (!inside(target, root)) throw new Error('path outside root');
            writable(target);
            const body = await readRequestBuffer(req, MAX_UPLOAD);
            const quota = checkUserStorageQuota(
              (req as AuthedReq).openroomUser ?? null,
              body.length,
            );
            if (!quota.allowed) {
              sendJson(res, 413, { error: quota.error });
              return;
            }
            fs.writeFileSync(target, body);
            sendJson(res, 200, { ok: true, path: relPath(target) });
            return;
          }

          sendJson(res, 404, { error: 'unknown files endpoint' });
        } catch (err) {
          sendError(res, err);
        }
      });
    },
  };
}

/**
 * Re-register the dev API middlewares on `vite preview` so the production
 * build is also a single process (dist + all /api routes).
 */
function previewApiPlugin(apiPlugins: Plugin[]): Plugin {
  return {
    name: 'preview-api',
    configurePreviewServer(server) {
      for (const plugin of apiPlugins) {
        const hook = plugin.configureServer;
        if (!hook) continue;
        const fn = typeof hook === 'function' ? hook : hook.handler;
        try {
          fn.call(plugin, server as never);
        } catch (err) {
          console.error('[preview-api] failed to register', plugin.name, err);
        }
      }
    },
  };
}

/** Single-user password auth; protects APIs and terminal WebSockets. */
function authPlugin(): Plugin {
  const attach = (server: { middlewares?: { use: (handler: any) => void } }) => {
    server.middlewares?.use((req: any, res: any, next: () => void) => {
      void authMiddleware(req, res, next);
    });
  };
  return {
    name: 'openroom-auth',
    configureServer: attach,
    configurePreviewServer: attach,
  } as Plugin;
}

/** Local PTY terminal over WebSocket (loopback-only by default). */ /** Local PTY terminal over WebSocket (loopback-only by default). */
function terminalPlugin(): Plugin {
  const attach = (server: {
    httpServer?: { on: unknown } | null;
    middlewares?: { use: (path: string, handler: (req: any, res: any) => void) => void };
  }) => {
    if (server.httpServer) attachTerminalServer(server.httpServer as never);
    server.middlewares?.use('/api/terminal-status', (req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(getTerminalStatus(req)));
    });
    server.middlewares?.use('/api/terminal-settings', (req, res) => {
      res.setHeader('Content-Type', 'application/json');
      const status = getTerminalStatus(req);
      if (req.method === 'GET') {
        res.end(
          JSON.stringify({
            enabled: status.enabled,
            allowRemote: status.allowRemote,
            allowedIps: status.allowedIps,
            address: status.address,
            loopback: status.loopback,
            allowed: status.allowed,
            reason: status.reason,
          }),
        );
        return;
      }
      if (req.method !== 'POST') {
        res.writeHead(405);
        res.end(JSON.stringify({ error: 'Method not allowed' }));
        return;
      }
      if (!isAdminRequest(req)) {
        res.writeHead(403);
        res.end(JSON.stringify({ error: 'Terminal settings are restricted to admin accounts' }));
        return;
      }
      if (!status.loopback) {
        res.writeHead(403);
        res.end(JSON.stringify({ error: 'Terminal security settings are host-local only' }));
        return;
      }
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString());
          const allowedIps = Array.isArray(body.allowedIps)
            ? body.allowedIps.map((value: unknown) => String(value).trim()).filter(Boolean)
            : String(body.allowedIps || '')
                .split(/[\n,]+/)
                .map((value) => value.trim())
                .filter(Boolean);
          const payload = {
            enabled: !!body.enabled,
            allowRemote: !!body.allowRemote,
            allowedIps,
          };
          const rootDir = getRootDataDir();
          fs.mkdirSync(rootDir, { recursive: true });
          fs.writeFileSync(
            join(rootDir, 'terminal.json'),
            JSON.stringify(payload, null, 2),
            'utf-8',
          );
          res.end(JSON.stringify({ ok: true, ...payload }));
        } catch (err) {
          res.writeHead(500);
          res.end(JSON.stringify({ error: String(err) }));
        }
      });
    });
  };
  return {
    name: 'openroom-terminal',
    configureServer: attach,
    configurePreviewServer: attach,
  } as Plugin;
}

/** LLM API proxy plugin — resolves browser CORS restrictions */ /** LLM API proxy plugin — resolves browser CORS restrictions */
function llmProxyPlugin(): Plugin {
  return {
    name: 'llm-proxy',
    configureServer(server) {
      server.middlewares.use('/api/llm-proxy', async (req, res) => {
        const targetUrl = req.headers['x-llm-target-url'] as string;
        if (!targetUrl) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Missing X-LLM-Target-URL header' }));
          return;
        }
        const user = (req as AuthedReq).openroomUser ?? null;
        const check = isAllowedProxyTarget(targetUrl, user, 'llm');
        if (!check.allowed) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: check.reason || 'Target URL not allowed' }));
          return;
        }
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', async () => {
          try {
            const body = Buffer.concat(chunks).toString();
            const headers: Record<string, string> = {};
            // Forward all headers except host/connection/cookie/internal ones
            const skipKeys = new Set([
              'host',
              'connection',
              'content-length',
              'cookie',
              'accept-encoding',
              'origin',
              'referer',
              'x-llm-target-url',
            ]);
            for (const [key, val] of Object.entries(req.headers)) {
              if (typeof val !== 'string') continue;
              if (skipKeys.has(key)) continue;
              if (key.startsWith('x-custom-')) {
                headers[key.replace('x-custom-', '')] = val;
              } else {
                headers[key] = val;
              }
            }
            // Inject admin's shared API key server-side when guest targets the shared endpoint
            if (check.sharedTarget?.apiKey && !headers.authorization && !headers['x-api-key']) {
              if (
                check.sharedTarget.provider === 'anthropic' ||
                check.sharedTarget.provider === 'minimax'
              ) {
                headers['x-api-key'] = check.sharedTarget.apiKey;
              } else {
                headers.authorization = `Bearer ${check.sharedTarget.apiKey}`;
              }
            }

            const method = req.method || 'POST';
            const controller = new AbortController();
            const abortUpstream = () => {
              if (!res.writableEnded) controller.abort();
            };
            res.on('close', abortUpstream);

            const fetchRes = await fetch(targetUrl, {
              method,
              headers,
              body: method === 'GET' || method === 'HEAD' ? undefined : body,
              signal: controller.signal,
            });

            if (res.destroyed || res.writableEnded || controller.signal.aborted) {
              res.off('close', abortUpstream);
              controller.abort();
              await fetchRes.body?.cancel().catch(() => {});
              return;
            }

            res.writeHead(fetchRes.status, {
              'Content-Type': fetchRes.headers.get('Content-Type') || 'application/json',
              'Transfer-Encoding': 'chunked',
            });

            if (fetchRes.body) {
              const reader = (fetchRes.body as ReadableStream<Uint8Array>).getReader();
              try {
                for (;;) {
                  const result = await reader.read();
                  if (result.done || res.destroyed || res.writableEnded) break;
                  res.write(result.value);
                }
              } catch {
                // client disconnected mid-stream
              } finally {
                res.off('close', abortUpstream);
                await reader.cancel().catch(() => {});
                if (!res.writableEnded) controller.abort();
                if (!res.writableEnded) res.end();
              }
            } else {
              res.off('close', abortUpstream);
              const text = await fetchRes.text();
              if (!res.writableEnded) res.end(text);
            }
          } catch (err: unknown) {
            if (!res.headersSent && !res.writableEnded) {
              res.writeHead(502, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
            } else if (!res.writableEnded) {
              res.end();
            }
          }
        });
      });
    },
  };
}

/** ComfyUI proxy plugin — forwards /api/comfy to the URL in X-Comfy-Target-URL */
function comfyProxyPlugin(): Plugin {
  return {
    name: 'comfy-proxy',
    configureServer(server) {
      server.middlewares.use('/api/comfy', async (req, res) => {
        const targetUrl = req.headers['x-comfy-target-url'] as string | undefined;
        if (!targetUrl) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Missing X-Comfy-Target-URL header' }));
          return;
        }
        const user = (req as AuthedReq).openroomUser ?? null;
        const check = isAllowedProxyTarget(targetUrl, user, 'comfy');
        if (!check.allowed) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: check.reason || 'Target URL not allowed' }));
          return;
        }

        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;

        const headers: Record<string, string> = {};
        const skipKeys = new Set([
          'host',
          'connection',
          'content-length',
          'cookie',
          'x-comfy-target-url',
          'accept-encoding',
          // ComfyUI rejects cross-origin POSTs by Origin; forward server-to-server.
          'origin',
        ]);
        for (const [key, val] of Object.entries(req.headers)) {
          if (typeof val !== 'string' || skipKeys.has(key)) continue;
          headers[key] = val;
        }

        const controller = new AbortController();
        const abortUpstream = () => {
          if (!res.writableEnded) controller.abort();
        };
        res.on('close', abortUpstream);

        try {
          const upstream = await fetch(targetUrl, {
            method: req.method || 'GET',
            headers,
            body,
            signal: controller.signal,
          });
          if (res.destroyed || res.writableEnded || controller.signal.aborted) {
            controller.abort();
            await upstream.body?.cancel().catch(() => {});
            return;
          }
          res.writeHead(upstream.status, {
            'Content-Type': upstream.headers.get('content-type') || 'application/json',
            'Cache-Control': 'no-cache',
          });
          if (!upstream.body) {
            res.end();
            return;
          }
          const reader = upstream.body.getReader();
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done || res.destroyed || res.writableEnded) break;
              res.write(value);
            }
          } finally {
            await reader.cancel().catch(() => {});
            if (!res.writableEnded) res.end();
          }
        } catch (err) {
          if (!res.headersSent && !res.writableEnded) {
            res.writeHead(502, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
          } else if (!res.writableEnded) {
            res.end();
          }
        } finally {
          res.off('close', abortUpstream);
        }
      });
    },
  };
}

/** Generic per-user JSON file persistence plugin factory */
function jsonFilePlugin(name: string, apiPath: string, fileName: string): Plugin {
  return {
    name,
    configureServer(server) {
      server.middlewares.use(apiPath, (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        const userDir = getUserDataDir((req as AuthedReq).openroomUser ?? null);
        const filePath = join(userDir, fileName);

        if (req.method === 'GET') {
          try {
            if (fs.existsSync(filePath)) {
              res.writeHead(200);
              res.end(fs.readFileSync(filePath, 'utf-8'));
            } else {
              res.writeHead(200);
              res.end('{}');
            }
          } catch (err) {
            res.writeHead(500);
            res.end(JSON.stringify({ error: String(err) }));
          }
          return;
        }

        if (req.method === 'POST') {
          const chunks: Buffer[] = [];
          req.on('data', (chunk: Buffer) => chunks.push(chunk));
          req.on('end', () => {
            try {
              const body = Buffer.concat(chunks).toString();
              JSON.parse(body);
              fs.mkdirSync(userDir, { recursive: true });
              fs.writeFileSync(filePath, body, 'utf-8');
              res.writeHead(200);
              res.end(JSON.stringify({ ok: true }));
            } catch (err) {
              res.writeHead(500);
              res.end(JSON.stringify({ error: String(err) }));
            }
          });
          return;
        }

        res.writeHead(405);
        res.end(JSON.stringify({ error: 'Method not allowed' }));
      });
    },
  };
}

/** Per-app key-value storage for HTML sandbox apps (stored per user on host). */
function htmlAppStoragePlugin(): Plugin {
  const MAX_STORAGE_BYTES = 2 * 1024 * 1024;
  return {
    name: 'html-app-storage',
    configureServer(server) {
      server.middlewares.use('/api/html-app-storage', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        const url = new URL(req.url || '/', 'http://localhost');
        const rawId = url.searchParams.get('appId') || '';
        const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
        if (!safeId) {
          res.writeHead(400);
          res.end(JSON.stringify({ error: 'Missing appId' }));
          return;
        }
        const userDir = getUserDataDir((req as AuthedReq).openroomUser ?? null);
        const storageDir = join(userDir, 'html-app-storage');
        const filePath = join(storageDir, `${safeId}.json`);

        if (req.method === 'GET') {
          try {
            if (fs.existsSync(filePath)) {
              res.writeHead(200);
              res.end(fs.readFileSync(filePath, 'utf-8'));
            } else {
              res.writeHead(200);
              res.end('{}');
            }
          } catch (err) {
            res.writeHead(500);
            res.end(JSON.stringify({ error: String(err) }));
          }
          return;
        }

        if (req.method === 'POST') {
          try {
            const buf = await readRequestBuffer(req, MAX_STORAGE_BYTES);
            const quota = checkUserStorageQuota(
              (req as AuthedReq).openroomUser ?? null,
              buf.length,
            );
            if (!quota.allowed) {
              res.writeHead(413);
              res.end(JSON.stringify({ error: quota.error }));
              return;
            }
            const parsed = JSON.parse(buf.toString('utf-8') || '{}');
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
              res.writeHead(400);
              res.end(JSON.stringify({ error: 'Storage payload must be a JSON object' }));
              return;
            }
            fs.mkdirSync(storageDir, { recursive: true });
            fs.writeFileSync(filePath, JSON.stringify(parsed), 'utf-8');
            res.writeHead(200);
            res.end(JSON.stringify({ ok: true }));
          } catch (err) {
            res.writeHead(400);
            res.end(JSON.stringify({ error: String(err) }));
          }
          return;
        }

        if (req.method === 'DELETE') {
          try {
            if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
            res.writeHead(200);
            res.end(JSON.stringify({ ok: true }));
          } catch (err) {
            res.writeHead(500);
            res.end(JSON.stringify({ error: String(err) }));
          }
          return;
        }

        res.writeHead(405);
        res.end(JSON.stringify({ error: 'Method not allowed' }));
      });
    },
  };
}

/** Live2D Cubism 4 model discovery & asset serving (user <dataDir>/live2d + local workspace models) */
function live2dPlugin(): Plugin {
  const WORKSPACE_MODELS: Array<{ id: string; name: string; dir: string }> = [
    {
      id: 'whale-girl-live2d',
      name: 'DS Whale Girl (c_0120)',
      dir: resolve(__dirname, '../../../whale-girl-live2d'),
    },
    {
      id: 'deepseek-chan-live2d',
      name: 'DeepSeek-chan (大肥鱼)',
      dir: resolve(__dirname, '../../../deepseek-chan-live2d'),
    },
  ];

  const MIME_BY_EXT: Record<string, string> = {
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.moc3': 'application/octet-stream',
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg',
    '.ogg': 'audio/ogg',
  };

  function scanModelDir(id: string, fallbackName: string, dir: string) {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return null;
    const topFiles = fs.readdirSync(dir);
    const modelFile = topFiles.find((f) => f.endsWith('.model3.json'));
    if (!modelFile) return null;

    let displayName = fallbackName;
    const manifestPath = join(dir, 'manifest.json');
    if (fs.existsSync(manifestPath)) {
      try {
        const mf = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as { displayName?: string };
        if (mf.displayName) displayName = mf.displayName;
      } catch {
        // ignore
      }
    }

    const expressions: Array<{ name: string; file: string }> = [];
    for (const sub of ['expressions', 'Exp3', 'exp3']) {
      const subDir = join(dir, sub);
      if (fs.existsSync(subDir) && fs.statSync(subDir).isDirectory()) {
        for (const f of fs.readdirSync(subDir)) {
          if (f.endsWith('.exp3.json')) {
            expressions.push({
              name: f.replace(/\.exp3\.json$/i, ''),
              file: `${sub}/${f}`,
            });
          }
        }
      }
    }

    const motions: Array<{ name: string; file: string }> = [];
    for (const sub of ['motions', 'Animation', 'Motions']) {
      const subDir = join(dir, sub);
      if (fs.existsSync(subDir) && fs.statSync(subDir).isDirectory()) {
        for (const f of fs.readdirSync(subDir)) {
          if (f.endsWith('.motion3.json')) {
            motions.push({
              name: f.replace(/\.motion3\.json$/i, ''),
              file: `${sub}/${f}`,
            });
          }
        }
      }
    }

    const iconFile =
      topFiles.find((f) => /^icon\.(png|jpg|webp)$/i.test(f)) ||
      topFiles.find((f) => /\.(png|jpg|webp)$/i.test(f));

    return {
      id,
      name: displayName,
      dir,
      modelFile,
      modelUrl: `/api/live2d/files/${encodeURIComponent(id)}/${encodeURIComponent(modelFile)}`,
      iconUrl: iconFile
        ? `/api/live2d/files/${encodeURIComponent(id)}/${encodeURIComponent(iconFile)}`
        : undefined,
      expressions,
      motions,
    };
  }

  function listAllModels(userDir: string) {
    const map = new Map<string, NonNullable<ReturnType<typeof scanModelDir>>>();
    for (const wm of WORKSPACE_MODELS) {
      const scanned = scanModelDir(wm.id, wm.name, wm.dir);
      if (scanned) map.set(scanned.id, scanned);
    }
    const extraRoots = [join(userDir, 'live2d')];
    if (process.env.OPENROOM_LIVE2D_DIR) extraRoots.push(process.env.OPENROOM_LIVE2D_DIR);
    for (const root of extraRoots) {
      if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) continue;
      for (const entry of fs.readdirSync(root)) {
        const sub = join(root, entry);
        const scanned = scanModelDir(entry, entry, sub);
        if (scanned) map.set(scanned.id, scanned);
      }
    }
    return Array.from(map.values());
  }

  return {
    name: 'openroom-live2d',
    configureServer(server) {
      server.middlewares.use('/api/live2d', (req, res) => {
        const userDir = getUserDataDir((req as AuthedReq).openroomUser ?? null);
        const url = new URL(req.url || '/', 'http://localhost');
        const pathname = url.pathname.replace(/\/+$/, '') || '/';

        if (pathname === '/' && req.method === 'GET') {
          const models = listAllModels(userDir).map(({ dir: _dir, ...pub }) => pub);
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ models }));
          return;
        }

        if (pathname.startsWith('/files/') && req.method === 'GET') {
          const rest = pathname.slice('/files/'.length);
          const slashIdx = rest.indexOf('/');
          if (slashIdx <= 0) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Invalid Live2D path' }));
            return;
          }
          const id = decodeURIComponent(rest.slice(0, slashIdx));
          const relPath = rest
            .slice(slashIdx + 1)
            .split('/')
            .map((seg) => decodeURIComponent(seg))
            .join('/');
          const found = listAllModels(userDir).find((m) => m.id === id);
          if (!found) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Live2D model not found' }));
            return;
          }
          const absRoot = resolve(found.dir);
          const absFile = resolve(absRoot, relPath);
          if (!absFile.startsWith(absRoot + '/') && absFile !== absRoot) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Forbidden' }));
            return;
          }
          if (!fs.existsSync(absFile) || !fs.statSync(absFile).isFile()) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Asset not found' }));
            return;
          }

          // Dynamically augment .model3.json with discovered Expressions & Motions if absent
          if (absFile.endsWith('.model3.json')) {
            try {
              const json = JSON.parse(fs.readFileSync(absFile, 'utf-8')) as {
                FileReferences?: {
                  Expressions?: Array<{ Name: string; File: string }>;
                  Motions?: Record<
                    string,
                    Array<{ File: string; FadeInTime?: number; FadeOutTime?: number }>
                  >;
                };
              };
              json.FileReferences = json.FileReferences || {};
              if (
                (!json.FileReferences.Expressions ||
                  json.FileReferences.Expressions.length === 0) &&
                found.expressions.length > 0
              ) {
                json.FileReferences.Expressions = found.expressions.map((e) => ({
                  Name: e.name,
                  File: e.file,
                }));
              }
              if (
                (!json.FileReferences.Motions ||
                  Object.keys(json.FileReferences.Motions).length === 0) &&
                found.motions.length > 0
              ) {
                const groups: Record<
                  string,
                  Array<{ File: string; FadeInTime?: number; FadeOutTime?: number }>
                > = {};
                for (const m of found.motions) {
                  const key = /^idle$/i.test(m.name) ? 'Idle' : m.name;
                  groups[key] = [{ File: m.file, FadeInTime: 0.4, FadeOutTime: 0.5 }];
                }
                json.FileReferences.Motions = groups;
              }
              res.writeHead(200, {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-cache',
              });
              res.end(JSON.stringify(json));
              return;
            } catch {
              // fall through to raw file
            }
          }

          const dot = absFile.lastIndexOf('.');
          const ext = dot >= 0 ? absFile.slice(dot).toLowerCase() : '';
          const isStaticBinary = ['.png', '.jpg', '.jpeg', '.webp', '.moc3'].includes(ext);
          res.writeHead(200, {
            'Content-Type': MIME_BY_EXT[ext] || 'application/octet-stream',
            'Cache-Control': isStaticBinary
              ? 'public, max-age=604800, immutable'
              : 'private, max-age=3600',
          });
          fs.createReadStream(absFile).pipe(res);
          return;
        }

        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Not found' }));
      });
    },
  };
}

/** Custom uploaded UI fonts (.otf, .ttf, .woff2, .woff) persisted per-user */
function uiFontsPlugin(): Plugin {
  const FONT_MIMES: Record<string, { mime: string; format: string }> = {
    '.otf': { mime: 'font/otf', format: 'opentype' },
    '.ttf': { mime: 'font/ttf', format: 'truetype' },
    '.woff2': { mime: 'font/woff2', format: 'woff2' },
    '.woff': { mime: 'font/woff', format: 'woff' },
  };
  const MAX_FONT_BYTES = 20 * 1024 * 1024;

  function sanitizeFontName(raw: string): string | null {
    const base = raw.split(/[\\/]/).pop() || '';
    const m = /^(.+?)(\.(otf|ttf|woff2|woff))$/i.exec(base.trim());
    if (!m) return null;
    const stem = m[1]
      .replace(/[^a-zA-Z0-9._ -]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
    const ext = m[2].toLowerCase();
    if (!stem) return null;
    return `${stem}${ext}`;
  }

  function listFonts(dir: string) {
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((f) => /\.(otf|ttf|woff2|woff)$/i.test(f))
      .sort((a, b) => a.localeCompare(b))
      .map((fileName) => {
        const ext = fileName.slice(fileName.lastIndexOf('.')).toLowerCase();
        const info = FONT_MIMES[ext] || { mime: 'application/octet-stream', format: 'opentype' };
        return {
          id: `uploaded:${fileName}`,
          name: fileName.replace(/\.(otf|ttf|woff2|woff)$/i, ''),
          fileName,
          url: `/api/fonts/file/${encodeURIComponent(fileName)}`,
          format: info.format,
        };
      });
  }

  return {
    name: 'openroom-ui-fonts',
    configureServer(server) {
      server.middlewares.use('/api/fonts', (req, res) => {
        const userDir = getUserDataDir((req as AuthedReq).openroomUser ?? null);
        const fontsDir = join(userDir, 'fonts');
        const prefsPath = join(userDir, 'ui-font.json');
        const url = new URL(req.url || '/', 'http://localhost');
        const pathname = url.pathname.replace(/\/+$/, '') || '/';

        if (pathname === '/prefs') {
          res.setHeader('Content-Type', 'application/json');
          if (req.method === 'GET') {
            try {
              res.writeHead(200);
              res.end(fs.existsSync(prefsPath) ? fs.readFileSync(prefsPath, 'utf-8') : '{}');
            } catch (err) {
              res.writeHead(500);
              res.end(JSON.stringify({ error: String(err) }));
            }
            return;
          }
          if (req.method === 'POST') {
            const chunks: Buffer[] = [];
            req.on('data', (c: Buffer) => chunks.push(c));
            req.on('end', () => {
              try {
                const body = Buffer.concat(chunks).toString('utf-8');
                JSON.parse(body);
                fs.mkdirSync(userDir, { recursive: true });
                fs.writeFileSync(prefsPath, body, 'utf-8');
                res.writeHead(200);
                res.end(JSON.stringify({ ok: true }));
              } catch (err) {
                res.writeHead(400);
                res.end(JSON.stringify({ error: String(err) }));
              }
            });
            return;
          }
          res.writeHead(405);
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }

        if (pathname.startsWith('/file/')) {
          const decoded = decodeURIComponent(pathname.slice('/file/'.length));
          const safe = sanitizeFontName(decoded);
          if (!safe || safe !== decoded) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Invalid font filename' }));
            return;
          }
          const fullPath = join(fontsDir, safe);
          if (req.method === 'GET') {
            if (!fs.existsSync(fullPath)) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Font not found' }));
              return;
            }
            const ext = safe.slice(safe.lastIndexOf('.')).toLowerCase();
            const mime = FONT_MIMES[ext]?.mime || 'application/octet-stream';
            res.writeHead(200, {
              'Content-Type': mime,
              'Cache-Control': 'private, max-age=86400',
            });
            fs.createReadStream(fullPath).pipe(res);
            return;
          }
          if (req.method === 'DELETE') {
            if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
            return;
          }
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }

        if (pathname === '/' && req.method === 'GET') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ fonts: listFonts(fontsDir) }));
          return;
        }

        if (pathname === '/' && req.method === 'POST') {
          const chunks: Buffer[] = [];
          let totalBytes = 0;
          let tooLarge = false;
          req.on('data', (c: Buffer) => {
            totalBytes += c.length;
            if (totalBytes > MAX_FONT_BYTES * 1.4) {
              tooLarge = true;
              return;
            }
            chunks.push(c);
          });
          req.on('end', () => {
            if (tooLarge) {
              res.writeHead(413, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Font file exceeds 20 MB limit' }));
              return;
            }
            try {
              const payload = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as {
                fileName?: string;
                dataBase64?: string;
              };
              const safe = sanitizeFontName(String(payload.fileName || ''));
              if (!safe) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(
                  JSON.stringify({ error: 'Supported font formats: .otf, .ttf, .woff2, .woff' }),
                );
                return;
              }
              const buf = Buffer.from(String(payload.dataBase64 || ''), 'base64');
              if (buf.length === 0 || buf.length > MAX_FONT_BYTES) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Font file is empty or exceeds 20 MB limit' }));
                return;
              }
              fs.mkdirSync(fontsDir, { recursive: true });
              fs.writeFileSync(join(fontsDir, safe), buf);
              const ext = safe.slice(safe.lastIndexOf('.')).toLowerCase();
              const info = FONT_MIMES[ext] || {
                mime: 'application/octet-stream',
                format: 'opentype',
              };
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  ok: true,
                  font: {
                    id: `uploaded:${safe}`,
                    name: safe.replace(/\.(otf|ttf|woff2|woff)$/i, ''),
                    fileName: safe,
                    url: `/api/fonts/file/${encodeURIComponent(safe)}`,
                    format: info.format,
                  },
                }),
              );
            } catch (err) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
            }
          });
          return;
        }

        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Not found' }));
      });
    },
  };
}

/** Serve a local media file with HTTP Range support */
function serveRangeVideo(
  fullPath: string,
  fileName: string,
  req: import('http').IncomingMessage,
  res: import('http').ServerResponse,
) {
  const stat = fs.statSync(fullPath);
  const total = stat.size;
  const mime = fileName.endsWith('.webm')
    ? 'video/webm'
    : fileName.endsWith('.mkv')
      ? 'video/x-matroska'
      : 'video/mp4';
  const range = req.headers.range;
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    const start = m && m[1] ? Number(m[1]) : 0;
    const end = m && m[2] ? Math.min(total - 1, Number(m[2])) : total - 1;
    if (!Number.isFinite(start) || start >= total || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(end - start + 1),
      'Content-Type': mime,
      'Cache-Control': 'private, max-age=3600',
    });
    fs.createReadStream(fullPath, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': String(total),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=3600',
  });
  fs.createReadStream(fullPath).pipe(res);
}

/** Durable server-side chat/image/video job runner plugin */
function ytdlpPlugin(): Plugin {
  return {
    name: 'openroom-ytdlp',
    configureServer(server) {
      server.middlewares.use('/api/yt', async (req, res) => {
        const userDir = getUserDataDir((req as AuthedReq).openroomUser ?? null);
        const url = new URL(req.url || '/', 'http://localhost');
        const pathname = url.pathname.replace(/\/+$/, '') || '/';

        if (pathname === '/status' && req.method === 'GET') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(getYtDlpStatus()));
          return;
        }

        if (pathname.startsWith('/stream/') && req.method === 'GET') {
          const tokenFile = decodeURIComponent(pathname.slice('/stream/'.length));
          await streamResolvedVideo(tokenFile, req, res);
          return;
        }

        if (pathname.startsWith('/media/') && req.method === 'GET') {
          const fileName = pathname.slice('/media/'.length);
          const fullPath = getCachedMediaFile(fileName);
          if (!fullPath) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Not found' }));
            return;
          }
          serveRangeVideo(fullPath, fileName, req, res);
          return;
        }

        if (pathname === '/library' && req.method === 'GET') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              items: listLibraryVideos(userDir),
              downloads: getLibraryDownloads(),
            }),
          );
          return;
        }

        if (pathname === '/library/progress' && req.method === 'GET') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ downloads: getLibraryDownloads() }));
          return;
        }

        if (pathname.startsWith('/library/media/')) {
          const fileName = decodeURIComponent(pathname.slice('/library/media/'.length));
          if (req.method === 'GET') {
            const fullPath = getLibraryMediaFile(fileName, userDir);
            if (!fullPath) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Not found' }));
              return;
            }
            serveRangeVideo(fullPath, fileName, req, res);
            return;
          }
          if (req.method === 'DELETE') {
            const ok = deleteLibraryVideo(fileName, userDir);
            res.writeHead(ok ? 200 : 404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok }));
            return;
          }
        }

        if (
          (pathname === '/search' ||
            pathname === '/fetch' ||
            pathname === '/resolve' ||
            pathname === '/library') &&
          req.method === 'POST'
        ) {
          const chunks: Buffer[] = [];
          req.on('data', (c: Buffer) => chunks.push(c));
          req.on('end', async () => {
            try {
              const body = JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}') as {
                query?: string;
                limit?: number;
                url?: string;
              };
              if (pathname === '/search') {
                const items = await searchVideos(body.query || '', body.limit ?? 5);
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ items }));
              } else if (pathname === '/library') {
                const saved = await saveVideoToLibrary(body.url || '', userDir);
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify(saved));
              } else if (pathname === '/resolve') {
                const stream = await resolveVideoStream(body.url || '', userDir);
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify(stream));
              } else {
                const clip = await fetchVideoClip(body.url || '', userDir);
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify(clip));
              }
            } catch (err) {
              res.writeHead(502, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
            }
          });
          return;
        }

        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Not found' }));
      });
    },
  };
}

function htmlVaultPlugin(): Plugin {
  return {
    name: 'openroom-html-vault',
    configureServer(server) {
      server.middlewares.use('/api/html-vault', (req, res) => {
        const user = (req as AuthedReq).openroomUser ?? null;
        const sessionsDir = getUserSessionsDir(user);

        if (req.method === 'DELETE') {
          const url = new URL(req.url || '/', 'http://localhost');
          const relRaw = url.searchParams.get('path') || '';
          try {
            const safeRel = sanitizeRelPath(relRaw);
            if (!safeRel || !safeRel.toLowerCase().endsWith('.html')) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Invalid HTML wallpaper path' }));
              return;
            }
            const full = join(sessionsDir, safeRel);
            if (fs.existsSync(full)) fs.unlinkSync(full);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
          }
          return;
        }

        if (req.method !== 'GET') {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }

        const items: Array<{
          id: string;
          kind: 'wallpaper';
          title: string;
          characterId: string;
          relPath: string;
          url: string;
          updatedAt: number;
          size: number;
        }> = [];

        const walkWallpapers = (dir: string, relPrefix: string) => {
          if (!fs.existsSync(dir)) return;
          let entries: fs.Dirent[];
          try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
          } catch {
            return;
          }
          for (const entry of entries) {
            const nextRel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
            const full = join(dir, entry.name);
            if (entry.isDirectory()) {
              if (entry.name === 'wallpapers') {
                let htmlFiles: fs.Dirent[] = [];
                try {
                  htmlFiles = fs.readdirSync(full, { withFileTypes: true });
                } catch {
                  continue;
                }
                for (const hf of htmlFiles) {
                  if (!hf.isFile() || !/\.html?$/i.test(hf.name)) continue;
                  const fRel = `${nextRel}/${hf.name}`;
                  const fFull = join(full, hf.name);
                  try {
                    const st = fs.statSync(fFull);
                    const charSeg = relPrefix.split('/')[0] || 'shared';
                    const title = hf.name
                      .replace(/\.html?$/i, '')
                      .replace(/-\d{10,}$/, '')
                      .replace(/[-_]+/g, ' ')
                      .trim();
                    items.push({
                      id: `wp:${fRel}`,
                      kind: 'wallpaper',
                      title: title || hf.name,
                      characterId: charSeg,
                      relPath: fRel,
                      url: `/api/session-data?path=${encodeURIComponent(fRel)}`,
                      updatedAt: Math.round(st.mtimeMs),
                      size: st.size,
                    });
                  } catch {
                    // skip unreadable file
                  }
                }
              } else if (relPrefix.split('/').length < 3) {
                walkWallpapers(full, nextRel);
              }
            }
          }
        };

        walkWallpapers(sessionsDir, '');
        items.sort((a, b) => b.updatedAt - a.updatedAt);

        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ items }));
      });
    },
  };
}

/**
 * Cross-character Media Library endpoint:
 * GET /api/media-library
 * Scans every character session under the current user's sessions/ directory for
 * ImageStudio, Album, and Reaction Studio images/videos so the Media Picker can
 * access generations created while chatting with any character.
 */
function mediaLibraryPlugin(): Plugin {
  const MEDIA_EXT_RE = /\.(png|jpe?g|webp|gif|mp4|webm|mov|m4v|ogg)$/i;
  const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|ogg)(\?|#|$)/i;

  return {
    name: 'openroom-media-library',
    configureServer(server) {
      server.middlewares.use('/api/media-library', (req, res, next) => {
        if (req.method !== 'GET') return next();
        const sessionsDir = getUserSessionsDir((req as AuthedReq).openroomUser ?? null);
        const bySrc = new Map<
          string,
          {
            id: string;
            src: string;
            prompt: string;
            createdAt: number;
            isVideo: boolean;
            characterId: string;
            sessionPath: string;
          }
        >();

        const upsert = (entry: {
          id: string;
          src: string;
          prompt?: string;
          createdAt?: number;
          isVideo?: boolean;
          characterId: string;
          sessionPath: string;
        }) => {
          if (!entry.src) return;
          const prev = bySrc.get(entry.src);
          const createdAt = Math.max(Number(entry.createdAt || 0), prev?.createdAt || 0);
          bySrc.set(entry.src, {
            id: entry.id || prev?.id || entry.src,
            src: entry.src,
            prompt: entry.prompt || prev?.prompt || '',
            createdAt,
            isVideo: Boolean(
              entry.isVideo ||
              prev?.isVideo ||
              VIDEO_EXT_RE.test(entry.src) ||
              entry.src.startsWith('data:video/'),
            ),
            characterId: prev?.characterId || entry.characterId,
            sessionPath: prev?.sessionPath || entry.sessionPath,
          });
        };

        const scanImagesDir = (dir: string, relDir: string, charId: string, sessPath: string) => {
          if (!fs.existsSync(dir)) return;
          let files: fs.Dirent[];
          try {
            files = fs.readdirSync(dir, { withFileTypes: true });
          } catch {
            return;
          }
          // Pass 1: JSON metadata records
          for (const f of files) {
            if (!f.isFile() || !f.name.endsWith('.json')) continue;
            try {
              const full = join(dir, f.name);
              const parsed = JSON.parse(fs.readFileSync(full, 'utf-8')) as {
                id?: string;
                src?: string;
                prompt?: string;
                createdAt?: number;
                isVideo?: boolean;
              } | null;
              if (!parsed?.src) continue;
              const st = fs.statSync(full);
              upsert({
                id: parsed.id || f.name.replace(/\.json$/i, ''),
                src: parsed.src,
                prompt: parsed.prompt || '',
                createdAt: Number(parsed.createdAt || Math.round(st.mtimeMs)),
                isVideo: parsed.isVideo,
                characterId: charId,
                sessionPath: sessPath,
              });
            } catch {
              // skip unreadable metadata
            }
          }
          // Pass 2: Any raw image/video files not already referenced by a JSON record
          for (const f of files) {
            if (!f.isFile() || !MEDIA_EXT_RE.test(f.name)) continue;
            const relFile = `${relDir}/${f.name}`;
            const src = `/api/session-data?path=${encodeURIComponent(relFile)}`;
            if (bySrc.has(src)) continue;
            try {
              const st = fs.statSync(join(dir, f.name));
              upsert({
                id: f.name,
                src,
                prompt: '',
                createdAt: Math.round(st.mtimeMs),
                isVideo: VIDEO_EXT_RE.test(f.name),
                characterId: charId,
                sessionPath: sessPath,
              });
            } catch {
              // skip unreadable file
            }
          }
        };

        if (fs.existsSync(sessionsDir)) {
          let charDirs: fs.Dirent[] = [];
          try {
            charDirs = fs.readdirSync(sessionsDir, { withFileTypes: true });
          } catch {
            charDirs = [];
          }
          for (const charEntry of charDirs) {
            if (!charEntry.isDirectory()) continue;
            const charId = charEntry.name;
            const charPath = join(sessionsDir, charId);
            let modDirs: fs.Dirent[] = [];
            try {
              modDirs = fs.readdirSync(charPath, { withFileTypes: true });
            } catch {
              continue;
            }
            for (const modEntry of modDirs) {
              if (!modEntry.isDirectory()) continue;
              const sessPath = `${charId}/${modEntry.name}`;
              for (const appName of ['imagestudio', 'album', 'animationstudio']) {
                const relDataImages = `${sessPath}/apps/${appName}/data/images`;
                scanImagesDir(join(sessionsDir, relDataImages), relDataImages, charId, sessPath);
                const relImages = `${sessPath}/apps/${appName}/images`;
                scanImagesDir(join(sessionsDir, relImages), relImages, charId, sessPath);
              }
            }
          }
        }

        const items = Array.from(bySrc.values()).sort((a, b) => b.createdAt - a.createdAt);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ items }));
      });
    },
  };
}

function serverJobsPlugin(): Plugin {
  return {
    name: 'openroom-server-jobs',
    configureServer(server) {
      server.middlewares.use(serverJobsMiddleware);
    },
  };
}

const config = ({ mode }: ConfigEnv): UserConfigExport => {
  const env = loadEnv(mode, process.cwd(), '');
  const isProd = env.NODE_ENV === 'production';
  const isTest = env.NODE_ENV === 'test';
  const isAnalyze = env.ANALYZE === 'analyze';
  const sentryAuthToken = env.SENTRY_AUTH_TOKEN;
  const bizProjectName = env.BIZ_PROJECT_NAME || '';

  // Calculate asset base path
  // - Production: CDN address
  // - Test: sub-path /webuiapps/
  // - Development: /
  const getBase = () => {
    if (isProd && env.CDN_PREFIX) {
      return env.CDN_PREFIX + '/' + bizProjectName;
    }
    if ((isTest || isProd) && bizProjectName) {
      return '/' + bizProjectName + '/';
    }
    return '/';
  };
  const skipLegacy = env.VITE_SKIP_LEGACY === 'true';
  const apiPlugins: Plugin[] = [
    serverJobsPlugin(),
    llamaApiPlugin(),
    llmConfigPlugin(),
    sessionDataPlugin(),
    logServerPlugin(),
    llmProxyPlugin(),
    comfyProxyPlugin(),
    jsonFilePlugin('characters', '/api/characters', 'characters.json'),
    jsonFilePlugin('character-history', '/api/character-history', 'character-history.json'),
    fileManagerPlugin(),
    jsonFilePlugin('html-apps', '/api/html-apps', 'html-apps.json'),
    jsonFilePlugin('html-app-history', '/api/html-app-history', 'html-app-history.json'),
    htmlAppStoragePlugin(),
    uiFontsPlugin(),
    ytdlpPlugin(),
    jsonFilePlugin('mods', '/api/mods', 'mods.json'),
    jsonFilePlugin('models-config', '/api/models-config', 'models-config.json'),
    jsonFilePlugin('personas', '/api/personas', 'personas.json'),
    jsonFilePlugin('lorebooks', '/api/lorebooks', 'lorebooks.json'),
    live2dPlugin(),
    htmlVaultPlugin(),
    mediaLibraryPlugin(),
  ];
  const plugins: PluginOption[] = [
    authPlugin(),
    ...apiPlugins,
    previewApiPlugin(apiPlugins),
    terminalPlugin(),
    appGeneratorPlugin({
      llmConfigFile: join(getRootDataDir(), 'config.json'),
      projectRoot: resolve(__dirname, '../..'),
      srcDir: resolve(__dirname, 'src'),
    }),
    react(),
    ...(skipLegacy
      ? []
      : [
          legacy({
            targets: ['defaults', 'not ie <= 11', 'chrome 80'],
            additionalLegacyPolyfills: ['regenerator-runtime/runtime'],
            renderLegacyChunks: true,
            modernPolyfills: true,
          }),
        ]),
  ];

  /** Only import when running in analyze mode */
  if (isAnalyze) {
    plugins.push(
      visualizer({
        gzipSize: true,
        open: true,
        filename: `${env.APP_NAME}-chunk.html`,
      }),
    );
  }

  if (isProd && sentryAuthToken) {
    plugins.push(
      sentryVitePlugin({
        authToken: sentryAuthToken,
        org: env.SENTRY_ORG || '',
        project: env.SENTRY_PROJECT || '',
        url: env.SENTRY_URL || undefined,
        sourcemaps: {
          filesToDeleteAfterUpload: ['dist/**/*.js.map'],
        },
      }),
    );
  }

  return {
    plugins,
    css: {
      postcss: {
        plugins: [autoprefixer({})],
      },
    },
    resolve: {
      alias: {
        '@': resolve(__dirname, './src'),
        '@gui/vibe-container': resolve(__dirname, './src/lib/vibeContainerMock.ts'),
      },
    },
    base: getBase(),
    // Keep production builds from poisoning the dev optimize-deps cache.
    cacheDir: resolve(__dirname, isProd ? 'node_modules/.vite-build' : 'node_modules/.vite'),
    server: {
      host: true,
      port: Number(process.env.PORT || 3000),
      allowedHosts: true,
      proxy: {},
    },
    preview: {
      host: true,
      port: Number(process.env.PORT || 3000),
      allowedHosts: true,
    },
    define: {
      __APP__: JSON.stringify(env.APP_ENVIRONMENT),
      __ROUTER_BASE__: JSON.stringify(bizProjectName ? '/' + bizProjectName : ''),
      __ENV__: JSON.stringify(env.NODE_ENV),
    },
    build: {
      outDir: 'dist',
      rollupOptions: {
        output: {
          assetFileNames: (assetInfo) => {
            if (assetInfo.name?.endsWith('.css')) {
              return 'assets/styles/[name]-[hash][extname]'; // Output to /dist/assets/styles directory
            }
            if (/\.(png|jpe?g|gif|svg)$/.test(assetInfo.name || '')) {
              return 'assets/images/[name]-[hash][extname]'; // Output to /dist/assets/images directory
            }

            if (/\.(ttf)$/.test(assetInfo.name || '')) {
              return 'assets/fonts/[name]-[hash][extname]'; // Output to /dist/assets/fonts directory
            }

            return '[name]-[hash][extname]'; // Default output for other assets
          },
        },
      },
      minify: true,
      chunkSizeWarningLimit: 1500,
      cssTarget: 'chrome61',
      sourcemap: isProd, // Source map generation must be turned on
      manifest: true,
    },
  };
};

export default config;
