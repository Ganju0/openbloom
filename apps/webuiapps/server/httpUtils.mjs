/**
 * Shared HTTP utilities, Connect-style router, static file server,
 * wallpaper runtime guard, and debug log middleware for the standalone
 * OpenBloom Node server (zero Vite dependency).
 */
import * as fs from 'node:fs';
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';

export const WALLPAPER_GUARD_MARKER = 'data-openroom-wallpaper-guard';

const WALLPAPER_GUARD_SCRIPT = `<script ${WALLPAPER_GUARD_MARKER}>
(function () {
  'use strict';
  try {
    Object.defineProperty(window, 'devicePixelRatio', {
      configurable: true,
      get: function () { return 1; }
    });
  } catch (e) {}
  var raf = window.requestAnimationFrame;
  if (!raf) return;
  raf = raf.bind(window);
  var MIN_MS = 1000 / 32;
  var last = -Infinity;
  window.requestAnimationFrame = function (cb) {
    var id = 0;
    function step(now) {
      if (document.hidden) {
        id = raf(step);
        return;
      }
      if (now - last >= MIN_MS) {
        last = now;
        cb.call(window, now);
      } else {
        id = raf(step);
      }
    }
    id = raf(step);
    return id;
  };
})();
</script>`;

export function injectWallpaperGuard(html) {
  if (!html || html.includes(WALLPAPER_GUARD_MARKER)) return html;

  const head = html.match(/<head\b[^>]*>/i);
  if (head && head.index !== undefined) {
    const afterHead = head.index + head[0].length;
    const headRest = html.slice(afterHead);
    const headEnd = headRest.search(/<\/head>/i);
    const headBody = headRest.slice(0, headEnd >= 0 ? headEnd : headRest.length);
    const charset = headBody.match(/<meta\b[^>]*charset[^>]*>/i);
    const firstScript = headBody.search(/<script\b/i);
    const afterCharset =
      charset?.index !== undefined && (firstScript < 0 || charset.index < firstScript);
    const at = afterHead + (afterCharset ? charset.index + charset[0].length : 0);
    return `${html.slice(0, at)}${WALLPAPER_GUARD_SCRIPT}${html.slice(at)}`;
  }

  const doctype = html.match(/^\s*<!doctype[^>]*>/i);
  if (doctype && doctype.index === 0) {
    const at = doctype[0].length;
    return `${html.slice(0, at)}${WALLPAPER_GUARD_SCRIPT}${html.slice(at)}`;
  }

  return `${WALLPAPER_GUARD_SCRIPT}${html}`;
}

export function sendJson(res, status, data) {
  if (res.headersSent) return;
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

/** Read a request body with a hard size limit. */
export function readRequestBuffer(req, limit = 10 * 1024 * 1024) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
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

/** Sanitize a relative path under a root directory (rejects `..` or absolute paths). */
export function sanitizeRelPath(relRaw) {
  const cleaned = String(relRaw || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();
  if (!cleaned) return '';
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.some((p) => p === '.' || p === '..' || p.includes('\0'))) {
    throw new Error('Invalid path');
  }
  return parts.join('/');
}

/** Serve a local media file with HTTP Range support. */
export function serveRangeVideo(fullPath, fileName, req, res) {
  const stat = fs.statSync(fullPath);
  const total = stat.size;
  const lower = fileName.toLowerCase();
  const mime = lower.endsWith('.webm')
    ? 'video/webm'
    : lower.endsWith('.mkv')
      ? 'video/x-matroska'
      : lower.endsWith('.mov')
        ? 'video/quicktime'
        : lower.endsWith('.ogg')
          ? 'video/ogg'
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

const pad2 = (n) => String(n).padStart(2, '0');
const pad3 = (n) => String(n).padStart(3, '0');

export function generateLogFileName(now = new Date()) {
  const date = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  const time = `${pad2(now.getHours())}-${pad2(now.getMinutes())}-${pad2(now.getSeconds())}`;
  return `debug-${date}_${time}.log`;
}

let activeLogFile = null;

export function setActiveLogFile(file) {
  activeLogFile = file || null;
}

/** Append a server-side line to the active debug log (no-op before the log exists). */
export function appendDebugLine(level, tag, message) {
  if (!activeLogFile) return;
  try {
    const d = new Date();
    const time =
      `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ` +
      `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}.${pad3(d.getMilliseconds())}`;
    fs.mkdirSync(dirname(activeLogFile), { recursive: true });
    fs.appendFileSync(
      activeLogFile,
      `${time} [${String(level).toUpperCase()}] [${tag}] ${message}\n`,
      'utf8',
    );
  } catch {
    // logging must never break a job
  }
}

export function createLogMiddleware(logFile) {
  const logDir = dirname(logFile);
  activeLogFile = logFile;
  return (req, res) => {
    if (req.method === 'GET') {
      const url = new URL(req.url || '/', 'http://localhost');
      const requested = Number(url.searchParams.get('lines'));
      const lines = Math.min(2000, Math.max(1, Number.isFinite(requested) ? requested : 200));
      let text = '';
      try {
        if (fs.existsSync(logFile)) text = fs.readFileSync(logFile, 'utf8');
      } catch {
        // unreadable log is reported as empty
      }
      const tail = text.trimEnd() ? text.trimEnd().split('\n').slice(-lines) : [];
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ file: logFile, lines: tail }));
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405);
      res.end();
      return;
    }
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString());
        const d = new Date(body.ts || Date.now());
        const time =
          `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ` +
          `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}.${pad3(d.getMilliseconds())}`;
        const argsStr = (Array.isArray(body.args) ? body.args : [])
          .map((a) => (a !== null && typeof a === 'object' ? JSON.stringify(a) : String(a)))
          .join(' ');
        const line = `${time} [${String(body.level || 'info').toUpperCase()}] [${body.tag || 'app'}] ${argsStr}`;
        if (!fs.existsSync(logDir)) {
          fs.mkdirSync(logDir, { recursive: true });
        }
        fs.appendFileSync(logFile, line + '\n', 'utf8');
        res.writeHead(204);
        res.end();
      } catch {
        res.writeHead(400);
        res.end();
      }
    });
  };
}

/**
 * Connect-compatible sequential middleware chain.
 * Supports `use(fn)` and `use('/prefix', fn)` — stripping the matched prefix
 * from `req.url` while the mounted handler executes (restored on `next()`),
 * matching Vite / Connect semantics identically.
 */
export function createMiddlewareStack() {
  const layers = [];

  function use(prefixOrFn, maybeFn) {
    if (typeof prefixOrFn === 'function') {
      layers.push({ prefix: '', fn: prefixOrFn });
    } else if (typeof prefixOrFn === 'string' && typeof maybeFn === 'function') {
      const normalized = prefixOrFn.endsWith('/') && prefixOrFn.length > 1
        ? prefixOrFn.slice(0, -1)
        : prefixOrFn;
      layers.push({ prefix: normalized, fn: maybeFn });
    }
  }

  function handle(req, res, outNext) {
    let idx = 0;

    const dispatch = () => {
      if (res.writableEnded || res.destroyed) return;
      if (idx >= layers.length) {
        if (typeof outNext === 'function') outNext();
        return;
      }

      const layer = layers[idx++];
      const origUrl = req.url || '/';

      if (layer.prefix) {
        const qIdx = origUrl.indexOf('?');
        const pathname = qIdx >= 0 ? origUrl.slice(0, qIdx) : origUrl;
        const matched =
          pathname === layer.prefix || pathname.startsWith(`${layer.prefix}/`);
        if (!matched) {
          dispatch();
          return;
        }
        const strippedPath = pathname.slice(layer.prefix.length) || '/';
        const query = qIdx >= 0 ? origUrl.slice(qIdx) : '';
        req.url = `${strippedPath}${query}`;

        let nextCalled = false;
        const next = () => {
          if (nextCalled) return;
          nextCalled = true;
          req.url = origUrl;
          dispatch();
        };

        try {
          const maybePromise = layer.fn(req, res, next);
          if (maybePromise && typeof maybePromise.catch === 'function') {
            maybePromise.catch((err) => {
              if (!res.headersSent && !res.writableEnded) {
                sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
              }
            });
          }
        } catch (err) {
          if (!res.headersSent && !res.writableEnded) {
            sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
          }
        }
        return;
      }

      let nextCalled = false;
      const next = () => {
        if (nextCalled) return;
        nextCalled = true;
        dispatch();
      };

      try {
        const maybePromise = layer.fn(req, res, next);
        if (maybePromise && typeof maybePromise.catch === 'function') {
          maybePromise.catch((err) => {
            if (!res.headersSent && !res.writableEnded) {
              sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
            }
          });
        }
      } catch (err) {
        if (!res.headersSent && !res.writableEnded) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
        }
      }
    };

    dispatch();
  }

  return { use, handle };
}

const STATIC_MIMES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.moc3': 'application/octet-stream',
};

/**
 * Production static file server for compiled Vite `dist/` with SPA fallback.
 * Never returns index.html for `/api/*` paths.
 */
export function createStaticHandler(distDir) {
  const absDist = resolve(distDir);
  const indexHtml = join(absDist, 'index.html');

  return (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname;

    if (pathname.startsWith('/api/')) {
      sendJson(res, 404, { error: `Unknown API endpoint: ${pathname}` });
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }

    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      sendJson(res, 400, { error: 'Malformed URL' });
      return;
    }

    const rel = decoded.replace(/^\/+/, '');
    const candidate = resolve(absDist, rel);
    const check = relative(absDist, candidate);
    const inside = check === '' || (!check.startsWith('..') && !isAbsolute(check));

    const serveFile = (filePath) => {
      const ext = extname(filePath).toLowerCase();
      if (ext === '.mp4' || ext === '.webm' || ext === '.mov' || ext === '.mkv') {
        serveRangeVideo(filePath, filePath, req, res);
        return;
      }
      const stat = fs.statSync(filePath);
      const mime = STATIC_MIMES[ext] || 'application/octet-stream';
      const isHashedAsset =
        relative(absDist, filePath).startsWith('assets/') && /-[a-f0-9]{8,}\./i.test(filePath);
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': String(stat.size),
        'Cache-Control': isHashedAsset
          ? 'public, max-age=31536000, immutable'
          : ext === '.html'
            ? 'no-cache'
            : 'public, max-age=3600',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(filePath).pipe(res);
    };

    if (inside && rel && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      serveFile(candidate);
      return;
    }

    if (inside && rel && fs.existsSync(join(candidate, 'index.html'))) {
      serveFile(join(candidate, 'index.html'));
      return;
    }

    // SPA fallback for client-side routes (skip obvious missing asset extensions)
    const hasFileExt = /\.[a-zA-Z0-9]{1,8}$/.test(pathname);
    if (!hasFileExt && fs.existsSync(indexHtml)) {
      serveFile(indexHtml);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  };
}
