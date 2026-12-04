import { UserConfigExport, ConfigEnv, loadEnv } from 'vite';
import type { PluginOption, Plugin } from 'vite';
import legacy from '@vitejs/plugin-legacy';
import react from '@vitejs/plugin-react-swc';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'path';
import { visualizer } from 'rollup-plugin-visualizer';
import autoprefixer from 'autoprefixer';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import * as fs from 'fs';
import * as os from 'os';
import { generateLogFileName, createLogMiddleware } from './src/lib/logPlugin';
import { appGeneratorPlugin } from './src/lib/appGeneratorPlugin';
import { handleServerRequest } from '../server/src/server.mjs';
import { attachTerminalServer, getTerminalStatus } from './terminalServer.mjs';
import { authMiddleware } from './authServer.mjs';

const LLM_CONFIG_FILE = resolve(os.homedir(), '.openroom', 'config.json');
const SESSIONS_DIR = resolve(os.homedir(), '.openroom', 'sessions');
const CHARACTERS_FILE = resolve(os.homedir(), '.openroom', 'characters.json');
const CHARACTER_HISTORY_FILE = resolve(os.homedir(), '.openroom', 'character-history.json');
const HTML_APPS_FILE = resolve(os.homedir(), '.openroom', 'html-apps.json');
const HTML_APP_HISTORY_FILE = resolve(os.homedir(), '.openroom', 'html-app-history.json');
const MODS_FILE = resolve(os.homedir(), '.openroom', 'mods.json');
const TERMINAL_CONFIG_FILE = resolve(os.homedir(), '.openroom', 'terminal.json');

/** LLM config persistence plugin — reads/writes config to ~/.openroom/config.json */
function llmConfigPlugin(): Plugin {
  return {
    name: 'llm-config',
    configureServer(server) {
      server.middlewares.use('/api/llm-config', (req, res) => {
        res.setHeader('Content-Type', 'application/json');

        if (req.method === 'GET') {
          try {
            if (fs.existsSync(LLM_CONFIG_FILE)) {
              const content = fs.readFileSync(LLM_CONFIG_FILE, 'utf-8');
              res.writeHead(200);
              res.end(content);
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
              // Validate JSON before writing
              JSON.parse(body);
              fs.mkdirSync(resolve(os.homedir(), '.openroom'), { recursive: true });
              fs.writeFileSync(LLM_CONFIG_FILE, body, 'utf-8');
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
        const filePath = join(SESSIONS_DIR, safePath);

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
              const binaryMimes: Record<string, string> = {
                png: 'image/png',
                jpg: 'image/jpeg',
                jpeg: 'image/jpeg',
                gif: 'image/gif',
                webp: 'image/webp',
                svg: 'image/svg+xml',
                mp4: 'video/mp4',
                webm: 'video/webm',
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
        const targetDir = join(SESSIONS_DIR, safePath);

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
          pathname === '/api/config' ||
          pathname.startsWith('/api/config/') ||
          pathname === '/api/model-params';
        if (!owned) {
          next();
          return;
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
  const root = resolve(__dirname, '../..', 'files');
  fs.mkdirSync(root, { recursive: true });
  const rootReal = fs.realpathSync(root);
  const MAX_READ = 1_000_000;
  const MAX_JSON = 2_000_000;
  const MAX_UPLOAD = 50_000_000;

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
            fs.writeFileSync(target, String(body.content ?? ''), 'utf-8');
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
          fs.mkdirSync(resolve(os.homedir(), '.openroom'), { recursive: true });
          fs.writeFileSync(TERMINAL_CONFIG_FILE, JSON.stringify(payload, null, 2), 'utf-8');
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
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', async () => {
          try {
            const body = Buffer.concat(chunks).toString();
            const headers: Record<string, string> = {};
            // Forward all headers except host/connection/internal ones
            const skipKeys = new Set(['host', 'connection', 'content-length', 'x-llm-target-url']);
            for (const [key, val] of Object.entries(req.headers)) {
              if (typeof val !== 'string') continue;
              if (skipKeys.has(key)) continue;
              if (key.startsWith('x-custom-')) {
                headers[key.replace('x-custom-', '')] = val;
              } else {
                headers[key] = val;
              }
            }

            const method = req.method || 'POST';
            const fetchRes = await fetch(targetUrl, {
              method,
              headers,
              body: method === 'GET' || method === 'HEAD' ? undefined : body,
            });

            res.writeHead(fetchRes.status, {
              'Content-Type': fetchRes.headers.get('Content-Type') || 'application/json',
              'Transfer-Encoding': 'chunked',
            });

            if (fetchRes.body) {
              const reader = (fetchRes.body as ReadableStream<Uint8Array>).getReader();
              const pump = async () => {
                let done = false;
                while (!done) {
                  const result = await reader.read();
                  done = result.done;
                  if (!done) res.write(result.value);
                }
                res.end();
              };
              pump().catch(() => res.end());
            } else {
              const text = await fetchRes.text();
              res.end(text);
            }
          } catch (err: unknown) {
            res.writeHead(502, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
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

        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;

        const headers: Record<string, string> = {};
        const skipKeys = new Set([
          'host',
          'connection',
          'content-length',
          'x-comfy-target-url',
          'accept-encoding',
          // ComfyUI rejects cross-origin POSTs by Origin; forward server-to-server.
          'origin',
        ]);
        for (const [key, val] of Object.entries(req.headers)) {
          if (typeof val !== 'string' || skipKeys.has(key)) continue;
          headers[key] = val;
        }

        try {
          const upstream = await fetch(targetUrl, {
            method: req.method || 'GET',
            headers,
            body,
          });
          res.writeHead(upstream.status, {
            'Content-Type': upstream.headers.get('content-type') || 'application/json',
            'Cache-Control': 'no-cache',
          });
          if (!upstream.body) {
            res.end();
            return;
          }
          const reader = upstream.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            res.write(value);
          }
          res.end();
        } catch (err) {
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
        }
      });
    },
  };
}

/** Generic JSON file persistence plugin factory */
function jsonFilePlugin(name: string, apiPath: string, filePath: string): Plugin {
  return {
    name,
    configureServer(server) {
      server.middlewares.use(apiPath, (req, res) => {
        res.setHeader('Content-Type', 'application/json');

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
              fs.mkdirSync(resolve(os.homedir(), '.openroom'), { recursive: true });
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
    llamaApiPlugin(),
    llmConfigPlugin(),
    sessionDataPlugin(),
    logServerPlugin(),
    llmProxyPlugin(),
    comfyProxyPlugin(),
    jsonFilePlugin('characters', '/api/characters', CHARACTERS_FILE),
    jsonFilePlugin('character-history', '/api/character-history', CHARACTER_HISTORY_FILE),
    fileManagerPlugin(),
    jsonFilePlugin('html-apps', '/api/html-apps', HTML_APPS_FILE),
    jsonFilePlugin('html-app-history', '/api/html-app-history', HTML_APP_HISTORY_FILE),
    jsonFilePlugin('mods', '/api/mods', MODS_FILE),
  ];
  const plugins: PluginOption[] = [
    authPlugin(),
    ...apiPlugins,
    previewApiPlugin(apiPlugins),
    terminalPlugin(),
    appGeneratorPlugin({
      llmConfigFile: LLM_CONFIG_FILE,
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
      port: 3000,
      allowedHosts: true,
      proxy: {},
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
