/**
 * Session, user config, per-user JSON stores, HTML app storage, and debug log routes.
 */
import * as fs from 'node:fs';
import { join } from 'node:path';
import {
  checkUserStorageQuota,
  getRootDataDir,
  getUserDataDir,
  getUserSessionsDir,
  resolveEffectiveConfig,
  writeUserConfig,
} from '../../dataStore.mjs';
import { getTerminalStatus } from '../../terminalServer.mjs';
import { isAdminRequest } from '../../authServer.mjs';
import {
  createLogMiddleware,
  generateLogFileName,
  injectWallpaperGuard,
  readRequestBuffer,
} from '../httpUtils.mjs';

export function createJsonFileHandler(fileName) {
  return (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    const userDir = getUserDataDir(req.openroomUser ?? null);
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
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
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
  };
}

export function registerSessionRoutes(stack, { webuiRoot }) {
  // /api/llm-config
  stack.use('/api/llm-config', (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    const user = req.openroomUser ?? null;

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
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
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

  // /api/session-data
  stack.use('/api/session-data', (req, res) => {
    res.setHeader('Content-Type', 'application/json');

    const url = new URL(req.url || '', 'http://localhost');
    const relPath = url.searchParams.get('path') || '';
    const action = url.searchParams.get('action') || '';

    if (!relPath) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'Missing path parameter' }));
      return;
    }

    const safePath = relPath.replace(/[^a-zA-Z0-9_\-./]/g, '_').replace(/\.\./g, '');
    const sessionsDir = getUserSessionsDir(req.openroomUser ?? null);
    const filePath = join(sessionsDir, safePath);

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
            const body = /(^|\/)wallpapers\//.test(safePath) ? injectWallpaperGuard(html) : html;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.writeHead(200);
            res.end(body);
            return;
          }
          const binaryMimes = {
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
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        try {
          const buf = Buffer.concat(chunks);
          const quota = checkUserStorageQuota(req.openroomUser ?? null, buf.length);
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

  // /api/session-reset
  stack.use('/api/session-reset', (req, res) => {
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
    const sessionsDir = getUserSessionsDir(req.openroomUser ?? null);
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

  // /api/log
  const logFile = join(webuiRoot, 'logs', generateLogFileName());
  stack.use('/api/log', createLogMiddleware(logFile));

  // Per-user JSON files
  const jsonStores = [
    ['/api/characters', 'characters.json'],
    ['/api/character-history', 'character-history.json'],
    ['/api/html-apps', 'html-apps.json'],
    ['/api/html-app-history', 'html-app-history.json'],
    ['/api/mods', 'mods.json'],
    ['/api/models-config', 'models-config.json'],
    ['/api/personas', 'personas.json'],
    ['/api/lorebooks', 'lorebooks.json'],
  ];
  for (const [apiPath, fileName] of jsonStores) {
    stack.use(apiPath, createJsonFileHandler(fileName));
  }

  // /api/html-app-storage
  const MAX_STORAGE_BYTES = 2 * 1024 * 1024;
  stack.use('/api/html-app-storage', async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    const url = new URL(req.url || '/', 'http://localhost');
    const rawId = url.searchParams.get('appId') || '';
    const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safeId) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'Missing appId' }));
      return;
    }
    const userDir = getUserDataDir(req.openroomUser ?? null);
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
        const quota = checkUserStorageQuota(req.openroomUser ?? null, buf.length);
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

  // /api/terminal-status & /api/terminal-settings
  stack.use('/api/terminal-status', (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(getTerminalStatus(req)));
  });

  stack.use('/api/terminal-settings', (req, res) => {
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
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString());
        const allowedIps = Array.isArray(body.allowedIps)
          ? body.allowedIps.map((value) => String(value).trim()).filter(Boolean)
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
        fs.writeFileSync(join(rootDir, 'terminal.json'), JSON.stringify(payload, null, 2), 'utf-8');
        res.end(JSON.stringify({ ok: true, ...payload }));
      } catch (err) {
        res.writeHead(500);
        res.end(JSON.stringify({ error: String(err) }));
      }
    });
  });

  return { logFile };
}
