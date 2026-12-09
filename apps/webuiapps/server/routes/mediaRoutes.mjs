/**
 * Media, files, fonts, Live2D, yt-dlp, HTML Vault, and cross-character Media Library routes.
 */
import * as fs from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isAdminRequest } from '../../authServer.mjs';
import {
  checkUserStorageQuota,
  getRootDataDir,
  getUserDataDir,
  getUserFilesDir,
  getUserSessionsDir,
} from '../../dataStore.mjs';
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
} from '../../ytdlpManager.mjs';
import { readRequestBuffer, sanitizeRelPath, sendJson, serveRangeVideo } from '../httpUtils.mjs';

export function registerMediaRoutes(stack, { webuiRoot }) {
  // 1. File Manager (/api/files/*)
  const defaultFilesRoot = resolve(webuiRoot, '../..', 'files');
  const MAX_READ = 1_000_000;
  const MAX_JSON = 2_000_000;
  const MAX_UPLOAD = 50_000_000;

  const sendError = (res, err) => {
    const message = err instanceof Error ? err.message : String(err);
    const status = message === 'not found' ? 404 : message.includes('outside root') ? 403 : 400;
    if (!res.headersSent) sendJson(res, status, { error: message });
  };
  const readJson = async (req) => {
    const body = await readRequestBuffer(req, MAX_JSON);
    return JSON.parse(body.toString('utf-8') || '{}');
  };
  const safeName = (name) => {
    const value = String(name ?? '').trim();
    if (!value || value === '.' || value === '..' || /[\\/\0]/.test(value)) {
      throw new Error('invalid name');
    }
    return value;
  };

  stack.use(async (req, res, next) => {
    const url = new URL(req.url || '/', 'http://localhost');
    if (!url.pathname.startsWith('/api/files')) {
      next();
      return;
    }
    if (!isAdminRequest(req)) {
      sendJson(res, 403, { error: 'Files app is disabled in multi-user mode' });
      return;
    }
    const root = getUserFilesDir(req.openroomUser ?? null, defaultFilesRoot);
    fs.mkdirSync(root, { recursive: true });
    const rootReal = fs.realpathSync(root);

    const inside = (target, base = rootReal) => {
      const rel = relative(base, target);
      return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
    };
    const lexical = (rel) => {
      const cleaned = (rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
      const target = resolve(root, cleaned);
      if (!inside(target, root)) throw new Error('path outside root');
      return target;
    };
    const existing = (rel) => {
      const target = lexical(rel);
      if (!fs.existsSync(target)) throw new Error('not found');
      const real = fs.realpathSync(target);
      if (!inside(real)) throw new Error('path outside root');
      return real;
    };
    const parentReal = (target) => {
      const parent = dirname(target);
      if (!fs.existsSync(parent)) throw new Error('parent directory not found');
      const real = fs.realpathSync(parent);
      if (!inside(real)) throw new Error('path outside root');
      return real;
    };
    const missing = (rel) => {
      const target = lexical(rel);
      if (target === root) throw new Error('cannot modify the root');
      if (fs.existsSync(target)) throw new Error('already exists');
      parentReal(target);
      return target;
    };
    const writable = (target) => {
      if (target === root) throw new Error('cannot modify the root');
      let stat = null;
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
        let real;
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
    const relPath = (target) => relative(root, target).split(sep).join('/');

    const route = url.pathname.slice('/api/files'.length) || '/';
    try {
      if (req.method === 'GET' && route === '/list') {
        const dir = existing(url.searchParams.get('path') || '');
        const stat = fs.statSync(dir);
        if (!stat.isDirectory()) throw new Error('not a directory');
        const entries = fs.readdirSync(dir, { withFileTypes: true }).map((entry) => {
          const full = join(dir, entry.name);
          let targetStat = null;
          let linkStat = null;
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
          req.openroomUser ?? null,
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
        const quota = checkUserStorageQuota(req.openroomUser ?? null, body.length);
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

  // 2. Live2D (/api/live2d/*)
  const WORKSPACE_MODELS = [
    {
      id: 'whale-girl-live2d',
      name: 'DS Whale Girl (c_0120)',
      dir: resolve(webuiRoot, '../../../whale-girl-live2d'),
    },
    {
      id: 'deepseek-chan-live2d',
      name: 'DeepSeek-chan (大肥鱼)',
      dir: resolve(webuiRoot, '../../../deepseek-chan-live2d'),
    },
  ];
  const LIVE2D_MIMES = {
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

  function scanModelDir(id, fallbackName, dir) {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return null;
    const topFiles = fs.readdirSync(dir);
    const modelFile = topFiles.find((f) => f.endsWith('.model3.json'));
    if (!modelFile) return null;

    let displayName = fallbackName;
    const manifestPath = join(dir, 'manifest.json');
    if (fs.existsSync(manifestPath)) {
      try {
        const mf = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
        if (mf.displayName) displayName = mf.displayName;
      } catch {
        // ignore
      }
    }

    const expressions = [];
    for (const sub of ['expressions', 'Exp3', 'exp3']) {
      const subDir = join(dir, sub);
      if (fs.existsSync(subDir) && fs.statSync(subDir).isDirectory()) {
        for (const f of fs.readdirSync(subDir)) {
          if (f.endsWith('.exp3.json')) {
            expressions.push({ name: f.replace(/\.exp3\.json$/i, ''), file: `${sub}/${f}` });
          }
        }
      }
    }

    const motions = [];
    for (const sub of ['motions', 'Animation', 'Motions']) {
      const subDir = join(dir, sub);
      if (fs.existsSync(subDir) && fs.statSync(subDir).isDirectory()) {
        for (const f of fs.readdirSync(subDir)) {
          if (f.endsWith('.motion3.json')) {
            motions.push({ name: f.replace(/\.motion3\.json$/i, ''), file: `${sub}/${f}` });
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

  function listAllModels(userDir) {
    const map = new Map();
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

  stack.use('/api/live2d', async (req, res) => {
    const userDir = getUserDataDir(req.openroomUser ?? null);
    const runtimeDir = join(getRootDataDir(), 'live2d', 'runtime');
    const coreFile = join(runtimeDir, 'live2dcubismcore.min.js');
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    if (pathname === '/runtime/status' && req.method === 'GET') {
      sendJson(res, 200, {
        installed: fs.existsSync(coreFile),
        sdkUrl: 'https://www.live2d.com/en/sdk/download/web/',
      });
      return;
    }

    if (pathname === '/runtime/live2dcubismcore.min.js' && req.method === 'GET') {
      if (!fs.existsSync(coreFile)) {
        sendJson(res, 404, {
          error: 'Live2D Cubism Core is not installed. Import live2dcubismcore.min.js from Live2D SDK for Web.',
          sdkUrl: 'https://www.live2d.com/en/sdk/download/web/',
        });
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'private, max-age=86400',
      });
      fs.createReadStream(coreFile).pipe(res);
      return;
    }

    if (pathname === '/runtime/upload' && req.method === 'POST') {
      if (!isAdminRequest(req)) {
        sendJson(res, 403, { error: 'Admin privileges required' });
        return;
      }
      try {
        const buf = await readRequestBuffer(req, 5 * 1024 * 1024);
        const text = buf.toString('utf-8');
        if (!text.includes('Live2DCubismCore')) {
          sendJson(res, 400, {
            error: 'File does not look like live2dcubismcore.min.js (missing Live2DCubismCore symbol).',
          });
          return;
        }
        fs.mkdirSync(runtimeDir, { recursive: true });
        fs.writeFileSync(coreFile, buf);
        sendJson(res, 200, { ok: true, installed: true });
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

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
        sendJson(res, 400, { error: 'Invalid Live2D path' });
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
        sendJson(res, 404, { error: 'Live2D model not found' });
        return;
      }
      const absRoot = resolve(found.dir);
      const absFile = resolve(absRoot, relPath);
      if (!absFile.startsWith(absRoot + sep) && absFile !== absRoot) {
        sendJson(res, 403, { error: 'Forbidden' });
        return;
      }
      if (!fs.existsSync(absFile) || !fs.statSync(absFile).isFile()) {
        sendJson(res, 404, { error: 'Asset not found' });
        return;
      }

      if (absFile.endsWith('.model3.json')) {
        try {
          const json = JSON.parse(fs.readFileSync(absFile, 'utf-8'));
          json.FileReferences = json.FileReferences || {};
          if (
            (!json.FileReferences.Expressions || json.FileReferences.Expressions.length === 0) &&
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
            const groups = {};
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
        'Content-Type': LIVE2D_MIMES[ext] || 'application/octet-stream',
        'Cache-Control': isStaticBinary
          ? 'public, max-age=604800, immutable'
          : 'private, max-age=3600',
      });
      fs.createReadStream(absFile).pipe(res);
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });

  // 3. UI Fonts (/api/fonts/*)
  const FONT_MIMES = {
    '.otf': { mime: 'font/otf', format: 'opentype' },
    '.ttf': { mime: 'font/ttf', format: 'truetype' },
    '.woff2': { mime: 'font/woff2', format: 'woff2' },
    '.woff': { mime: 'font/woff', format: 'woff' },
  };
  const MAX_FONT_BYTES = 20 * 1024 * 1024;

  function sanitizeFontName(raw) {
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

  function listFonts(dir) {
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

  stack.use('/api/fonts', (req, res) => {
    const userDir = getUserDataDir(req.openroomUser ?? null);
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
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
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
        sendJson(res, 400, { error: 'Invalid font filename' });
        return;
      }
      const fullPath = join(fontsDir, safe);
      if (req.method === 'GET') {
        if (!fs.existsSync(fullPath)) {
          sendJson(res, 404, { error: 'Font not found' });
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
        sendJson(res, 200, { ok: true });
        return;
      }
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }

    if (pathname === '/' && req.method === 'GET') {
      sendJson(res, 200, { fonts: listFonts(fontsDir) });
      return;
    }

    if (pathname === '/' && req.method === 'POST') {
      const chunks = [];
      let totalBytes = 0;
      let tooLarge = false;
      req.on('data', (c) => {
        totalBytes += c.length;
        if (totalBytes > MAX_FONT_BYTES * 1.4) {
          tooLarge = true;
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => {
        if (tooLarge) {
          sendJson(res, 413, { error: 'Font file exceeds 20 MB limit' });
          return;
        }
        try {
          const payload = JSON.parse(Buffer.concat(chunks).toString('utf-8'));
          const safe = sanitizeFontName(String(payload.fileName || ''));
          if (!safe) {
            sendJson(res, 400, { error: 'Supported font formats: .otf, .ttf, .woff2, .woff' });
            return;
          }
          const buf = Buffer.from(String(payload.dataBase64 || ''), 'base64');
          if (buf.length === 0 || buf.length > MAX_FONT_BYTES) {
            sendJson(res, 400, { error: 'Font file is empty or exceeds 20 MB limit' });
            return;
          }
          fs.mkdirSync(fontsDir, { recursive: true });
          fs.writeFileSync(join(fontsDir, safe), buf);
          const ext = safe.slice(safe.lastIndexOf('.')).toLowerCase();
          const info = FONT_MIMES[ext] || { mime: 'application/octet-stream', format: 'opentype' };
          sendJson(res, 200, {
            ok: true,
            font: {
              id: `uploaded:${safe}`,
              name: safe.replace(/\.(otf|ttf|woff2|woff)$/i, ''),
              fileName: safe,
              url: `/api/fonts/file/${encodeURIComponent(safe)}`,
              format: info.format,
            },
          });
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
      });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });

  // 4. yt-dlp & Video Library (/api/yt/*)
  stack.use('/api/yt', async (req, res) => {
    const userDir = getUserDataDir(req.openroomUser ?? null);
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    if (pathname === '/status' && req.method === 'GET') {
      sendJson(res, 200, getYtDlpStatus());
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
        sendJson(res, 404, { error: 'Not found' });
        return;
      }
      serveRangeVideo(fullPath, fileName, req, res);
      return;
    }

    if (pathname === '/library' && req.method === 'GET') {
      sendJson(res, 200, {
        items: listLibraryVideos(userDir),
        downloads: getLibraryDownloads(),
      });
      return;
    }

    if (pathname === '/library/progress' && req.method === 'GET') {
      sendJson(res, 200, { downloads: getLibraryDownloads() });
      return;
    }

    if (pathname.startsWith('/library/media/')) {
      const fileName = decodeURIComponent(pathname.slice('/library/media/'.length));
      if (req.method === 'GET') {
        const fullPath = getLibraryMediaFile(fileName, userDir);
        if (!fullPath) {
          sendJson(res, 404, { error: 'Not found' });
          return;
        }
        serveRangeVideo(fullPath, fileName, req, res);
        return;
      }
      if (req.method === 'DELETE') {
        const ok = deleteLibraryVideo(fileName, userDir);
        sendJson(res, ok ? 200 : 404, { ok });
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
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', async () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}');
          if (pathname === '/search') {
            const items = await searchVideos(body.query || '', body.limit ?? 5);
            sendJson(res, 200, { items });
          } else if (pathname === '/library') {
            const saved = await saveVideoToLibrary(body.url || '', userDir);
            sendJson(res, 200, saved);
          } else if (pathname === '/resolve') {
            const stream = await resolveVideoStream(body.url || '', userDir);
            sendJson(res, 200, stream);
          } else {
            const clip = await fetchVideoClip(body.url || '', userDir);
            sendJson(res, 200, clip);
          }
        } catch (err) {
          sendJson(res, 502, { error: err instanceof Error ? err.message : String(err) });
        }
      });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });

  // 5. HTML Vault (/api/html-vault)
  stack.use('/api/html-vault', (req, res) => {
    const sessionsDir = getUserSessionsDir(req.openroomUser ?? null);

    if (req.method === 'DELETE') {
      const url = new URL(req.url || '/', 'http://localhost');
      const relRaw = url.searchParams.get('path') || '';
      try {
        const safeRel = sanitizeRelPath(relRaw);
        if (!safeRel || !safeRel.toLowerCase().endsWith('.html')) {
          sendJson(res, 400, { error: 'Invalid HTML wallpaper path' });
          return;
        }
        const full = join(sessionsDir, safeRel);
        if (fs.existsSync(full)) fs.unlinkSync(full);
        sendJson(res, 200, { ok: true });
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }

    const items = [];
    const walkWallpapers = (dir, relPrefix) => {
      if (!fs.existsSync(dir)) return;
      let entries;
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
            let htmlFiles = [];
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

  // 6. Cross-character Media Library (/api/media-library)
  const MEDIA_EXT_RE = /\.(png|jpe?g|webp|gif|mp4|webm|mov|m4v|ogg)$/i;
  const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|ogg)(\?|#|$)/i;

  stack.use('/api/media-library', (req, res, next) => {
    if (req.method !== 'GET') return next();
    const sessionsDir = getUserSessionsDir(req.openroomUser ?? null);
    const bySrc = new Map();

    const upsert = (entry) => {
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

    const scanImagesDir = (dir, relDir, charId, sessPath) => {
      if (!fs.existsSync(dir)) return;
      let files;
      try {
        files = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const f of files) {
        if (!f.isFile() || !f.name.endsWith('.json')) continue;
        try {
          const full = join(dir, f.name);
          const parsed = JSON.parse(fs.readFileSync(full, 'utf-8'));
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
      let charDirs = [];
      try {
        charDirs = fs.readdirSync(sessionsDir, { withFileTypes: true });
      } catch {
        charDirs = [];
      }
      for (const charEntry of charDirs) {
        if (!charEntry.isDirectory()) continue;
        const charId = charEntry.name;
        const charPath = join(sessionsDir, charId);
        let modDirs = [];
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
}
