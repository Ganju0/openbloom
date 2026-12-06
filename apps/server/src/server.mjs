import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const PORT = Number(process.env.PORT || 3001);
const LLAMA_SWAP_URL = (process.env.LLAMA_SWAP_URL || 'http://127.0.0.1:8888').replace(/\/+$/, '');
const COMFY_URL = (process.env.COMFY_URL || 'http://127.0.0.1:8188').replace(/\/+$/, '');
const DATA_DIR = process.env.OPENROOM_DATA_DIR || join(homedir(), '.openroom');
const PARAMS_DIR = join(DATA_DIR, 'models');
const SAFE_ID = /^[A-Za-z0-9_.-]+$/;

// The sidecar is a long-lived proxy; never let one client's disconnect kill it.
process.on('unhandledRejection', (err) => {
  console.error('[server] unhandledRejection:', err);
});
process.on('uncaughtException', (err) => {
  console.error('[server] uncaughtException:', err);
});

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

function json(res, status, body, origin) {
  if (res.headersSent || res.writableEnded) {
    endQuietly(res);
    return;
  }
  res.writeHead(status, { 'Content-Type': 'application/json', ...corsHeaders(origin) });
  res.end(JSON.stringify(body));
}

function endQuietly(res) {
  try {
    if (!res.writableEnded) res.end();
  } catch {
    // client already gone
  }
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function proxy(req, res, path) {
  const target = `${LLAMA_SWAP_URL}${path}`;
  const body = await readBody(req);
  const headers = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (['host', 'connection', 'content-length', 'accept-encoding', 'cookie'].includes(key)) {
      continue;
    }
    if (typeof value === 'string') headers[key] = value;
  }

  const controller = new AbortController();
  const abortUpstream = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', abortUpstream);

  let upstream;
  try {
    upstream = await fetch(target, {
      method: req.method,
      headers,
      body: body.length > 0 ? body : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    res.off('close', abortUpstream);
    if (!controller.signal.aborted) {
      json(res, 502, { error: String(err) }, req.headers.origin);
    }
    return;
  }

  if (res.destroyed || res.writableEnded || controller.signal.aborted) {
    res.off('close', abortUpstream);
    controller.abort();
    try {
      await upstream.body?.cancel();
    } catch {
      // ignore
    }
    return;
  }

  res.writeHead(upstream.status, {
    'Content-Type': upstream.headers.get('content-type') || 'application/json',
    'Cache-Control': 'no-cache',
    'X-Accel-Buffering': 'no',
    ...corsHeaders(req.headers.origin),
  });

  if (!upstream.body) {
    res.off('close', abortUpstream);
    endQuietly(res);
    return;
  }
  const reader = upstream.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (res.destroyed || res.writableEnded || controller.signal.aborted) break;
      res.write(value);
    }
  } catch {
    // client disconnected mid-stream
  } finally {
    res.off('close', abortUpstream);
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
    if (!res.writableEnded) controller.abort();
    endQuietly(res);
  }
}

async function proxyAbsolute(req, res, target) {
  const body = await readBody(req);
  const headers = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (
      [
        'host',
        'connection',
        'content-length',
        'cookie',
        'accept-encoding',
        'x-comfy-target-url',
        'origin',
      ].includes(key)
    ) {
      continue;
    }
    if (typeof value === 'string') headers[key] = value;
  }

  const controller = new AbortController();
  const abortUpstream = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', abortUpstream);

  let upstream;
  try {
    upstream = await fetch(target, {
      method: req.method,
      headers,
      body: body.length > 0 ? body : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    res.off('close', abortUpstream);
    if (!controller.signal.aborted) {
      json(res, 502, { error: String(err) }, req.headers.origin);
    }
    return;
  }

  if (res.destroyed || res.writableEnded || controller.signal.aborted) {
    res.off('close', abortUpstream);
    controller.abort();
    try {
      await upstream.body?.cancel();
    } catch {
      // ignore
    }
    return;
  }

  res.writeHead(upstream.status, {
    'Content-Type': upstream.headers.get('content-type') || 'application/json',
    'Cache-Control': 'no-cache',
    ...corsHeaders(req.headers.origin),
  });

  if (!upstream.body) {
    res.off('close', abortUpstream);
    endQuietly(res);
    return;
  }
  const reader = upstream.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (res.destroyed || res.writableEnded || controller.signal.aborted) break;
      res.write(value);
    }
  } catch {
    // client disconnected mid-stream
  } finally {
    res.off('close', abortUpstream);
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
    if (!res.writableEnded) controller.abort();
    endQuietly(res);
  }
}

async function handleModelParams(req, res, url) {
  const origin = req.headers.origin;

  if (req.method === 'GET') {
    const id = url.searchParams.get('id') || '';
    if (!SAFE_ID.test(id)) {
      json(res, 400, { error: 'invalid id' }, origin);
      return;
    }
    try {
      const text = await readFile(join(PARAMS_DIR, `${id}.json`), 'utf-8');
      json(res, 200, JSON.parse(text), origin);
    } catch {
      json(res, 200, {}, origin);
    }
    return;
  }

  if (req.method === 'POST') {
    const raw = await readBody(req);
    let payload;
    try {
      payload = JSON.parse(raw.toString());
    } catch {
      json(res, 400, { error: 'invalid JSON' }, origin);
      return;
    }
    const id = payload?.id;
    const params = payload?.params;
    if (typeof id !== 'string' || !SAFE_ID.test(id)) {
      json(res, 400, { error: 'invalid id' }, origin);
      return;
    }
    if (typeof params !== 'object' || params === null || Array.isArray(params)) {
      json(res, 400, { error: 'params must be an object' }, origin);
      return;
    }
    await mkdir(PARAMS_DIR, { recursive: true });
    await writeFile(join(PARAMS_DIR, `${id}.json`), JSON.stringify(params, null, 2), 'utf-8');
    json(res, 200, { ok: true, id }, origin);
    return;
  }

  json(res, 405, { error: 'method not allowed' }, origin);
}

/**
 * Handle one API request. Returns true when the route belongs to this module.
 * Used both by the standalone process and by the Vite dev middleware.
 */
export async function handleServerRequest(req, res) {
  const origin = req.headers.origin;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders(origin));
    res.end();
    return true;
  }

  const url = new URL(req.url || '/', 'http://127.0.0.1');

  try {
    if (url.pathname === '/api/health') {
      json(
        res,
        200,
        {
          ok: true,
          llamaSwapUrl: LLAMA_SWAP_URL,
          dataDir: DATA_DIR,
        },
        origin,
      );
      return true;
    }
    if (url.pathname.startsWith('/api/comfy')) {
      const header = req.headers['x-comfy-target-url'];
      const target =
        typeof header === 'string' && header
          ? header
          : `${COMFY_URL}${url.pathname.slice('/api/comfy'.length)}${url.search}`;
      await proxyAbsolute(req, res, target);
      return true;
    }
    if (url.pathname.startsWith('/api/llamaswap')) {
      await proxy(req, res, url.pathname.slice('/api/llamaswap'.length) + url.search);
      return true;
    }
    if (url.pathname === '/api/model-params') {
      await handleModelParams(req, res, url);
      return true;
    }
    return false;
  } catch (err) {
    if (!res.headersSent) {
      json(res, 500, { error: String(err) }, origin);
    } else {
      endQuietly(res);
    }
    return true;
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const server = createServer(async (req, res) => {
    const handled = await handleServerRequest(req, res);
    if (!handled) json(res, 404, { error: 'not found' }, req.headers.origin);
  });
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[server] listening on :${PORT} -> ${LLAMA_SWAP_URL}`);
  });
}
