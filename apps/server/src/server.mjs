import { createServer } from 'node:http';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';

const PORT = Number(process.env.PORT || 3001);
const LLAMA_SWAP_URL = (process.env.LLAMA_SWAP_URL || 'http://127.0.0.1:8888').replace(/\/+$/, '');
const COMFY_URL = (process.env.COMFY_URL || 'http://127.0.0.1:8189').replace(/\/+$/, '');
const LLAMA_SWAP_CONFIG =
  process.env.LLAMA_SWAP_CONFIG || '/mnt/4TBNVME/AI/LLMs/configs/llama-swap-debian/config.yaml';
const DATA_DIR = process.env.OPENROOM_DATA_DIR || join(homedir(), '.openroom');
const PARAMS_DIR = join(DATA_DIR, 'models');
const SAFE_ID = /^[A-Za-z0-9_.-]+$/;

const ENTRY_KEY = /^ {2}("([^"]+)"|'([^']+)'|([A-Za-z0-9_.-]+)):\s*$/;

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

function modelIdFromLine(line) {
  const match = ENTRY_KEY.exec(line);
  if (!match) return undefined;
  return match[2] || match[3] || match[4];
}

function findEntry(lines, id) {
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (modelIdFromLine(lines[i]) === id) {
      start = i;
      break;
    }
  }
  if (start < 0) return undefined;

  let end = start + 1;
  while (end < lines.length) {
    const line = lines[end];
    if (line.trim() === '') {
      end++;
      continue;
    }
    if (!/^ {4}/.test(line)) break;
    end++;
  }
  return { start, end };
}

function validateEntry(id, entryText) {
  let parsed;
  try {
    parsed = parseYaml(`models:\n${entryText}`);
  } catch (err) {
    return `invalid YAML: ${err.message}`;
  }
  if (!parsed?.models || !(id in parsed.models)) {
    return `entry does not define model "${id}"`;
  }
  return undefined;
}

async function proxy(req, res, path) {
  const target = `${LLAMA_SWAP_URL}${path}`;
  const body = await readBody(req);
  const headers = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (['host', 'connection', 'content-length', 'accept-encoding'].includes(key)) continue;
    if (typeof value === 'string') headers[key] = value;
  }

  let upstream;
  try {
    upstream = await fetch(target, {
      method: req.method,
      headers,
      body: body.length > 0 ? body : undefined,
    });
  } catch (err) {
    json(res, 502, { error: String(err) }, req.headers.origin);
    return;
  }

  if (res.destroyed || res.writableEnded) {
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
    endQuietly(res);
    return;
  }
  const reader = upstream.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (res.destroyed || res.writableEnded) break;
      res.write(value);
    }
  } catch {
    // client disconnected mid-stream
  } finally {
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
        'accept-encoding',
        'x-comfy-target-url',
        'origin',
      ].includes(key)
    ) {
      continue;
    }
    if (typeof value === 'string') headers[key] = value;
  }

  let upstream;
  try {
    upstream = await fetch(target, {
      method: req.method,
      headers,
      body: body.length > 0 ? body : undefined,
    });
  } catch (err) {
    json(res, 502, { error: String(err) }, req.headers.origin);
    return;
  }

  if (res.destroyed || res.writableEnded) {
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
    endQuietly(res);
    return;
  }
  const reader = upstream.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (res.destroyed || res.writableEnded) break;
      res.write(value);
    }
  } catch {
    // client disconnected mid-stream
  } finally {
    endQuietly(res);
  }
}

async function readConfig() {
  const text = await readFile(LLAMA_SWAP_CONFIG, 'utf-8');
  return { text, lines: text.split('\n') };
}

async function handleConfig(req, res, url) {
  const origin = req.headers.origin;

  if (req.method === 'GET' && url.pathname === '/api/config/info') {
    const { text, lines } = await readConfig();
    const ids = lines.map(modelIdFromLine).filter(Boolean);
    let errors = [];
    try {
      parseYaml(text);
    } catch (err) {
      errors = [err.message];
    }
    json(
      res,
      200,
      { path: LLAMA_SWAP_CONFIG, modelCount: ids.length, models: ids, errors },
      origin,
    );
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/config/model') {
    const id = url.searchParams.get('id') || '';
    if (!id) {
      json(res, 400, { error: 'missing id' }, origin);
      return;
    }
    const { lines } = await readConfig();
    const range = findEntry(lines, id);
    if (!range) {
      json(res, 404, { error: `model "${id}" not found` }, origin);
      return;
    }
    const entryText = lines.slice(range.start, range.end).join('\n');
    json(
      res,
      200,
      { path: LLAMA_SWAP_CONFIG, id, entryText, startLine: range.start + 1, endLine: range.end },
      origin,
    );
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/config/model') {
    const raw = await readBody(req);
    let payload;
    try {
      payload = JSON.parse(raw.toString());
    } catch {
      json(res, 400, { error: 'invalid JSON' }, origin);
      return;
    }
    const id = payload?.id;
    const entryText = payload?.entryText;
    if (typeof id !== 'string' || typeof entryText !== 'string') {
      json(res, 400, { error: 'id and entryText are required' }, origin);
      return;
    }

    const { text, lines } = await readConfig();
    const range = findEntry(lines, id);
    if (!range) {
      json(res, 404, { error: `model "${id}" not found` }, origin);
      return;
    }

    const entryError = validateEntry(id, entryText);
    if (entryError) {
      json(res, 400, { error: entryError }, origin);
      return;
    }

    const next = [
      ...lines.slice(0, range.start),
      ...entryText.split('\n'),
      ...lines.slice(range.end),
    ];
    const nextText = next.join('\n');
    try {
      parseYaml(nextText);
    } catch (err) {
      json(res, 400, { error: `invalid YAML after splice: ${err.message}` }, origin);
      return;
    }

    const tmp = `${LLAMA_SWAP_CONFIG}.tmp`;
    await writeFile(tmp, nextText, 'utf-8');
    await rename(tmp, LLAMA_SWAP_CONFIG);
    json(res, 200, { ok: true, path: LLAMA_SWAP_CONFIG, id }, origin);
    return;
  }

  json(res, 405, { error: 'method not allowed' }, origin);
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
          configPath: LLAMA_SWAP_CONFIG,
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
    if (url.pathname.startsWith('/api/config')) {
      await handleConfig(req, res, url);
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
