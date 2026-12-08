/**
 * Upstream proxy & llama-swap control routes:
 *  - /api/health, /api/llamaswap/*, /api/model-params
 *  - /api/llm-proxy
 *  - /api/comfy
 */
import { handleServerRequest } from '../../../server/src/server.mjs';
import { isAdminRequest } from '../../authServer.mjs';
import { isAllowedProxyTarget, readSharedConfig } from '../../dataStore.mjs';

export function registerProxyRoutes(stack) {
  // llama-swap control & health routes
  stack.use(async (req, res, next) => {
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

  // /api/llm-proxy
  stack.use('/api/llm-proxy', async (req, res) => {
    const targetUrl = req.headers['x-llm-target-url'];
    if (!targetUrl || typeof targetUrl !== 'string') {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing X-LLM-Target-URL header' }));
      return;
    }
    const user = req.openroomUser ?? null;
    const check = isAllowedProxyTarget(targetUrl, user, 'llm');
    if (!check.allowed) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: check.reason || 'Target URL not allowed' }));
      return;
    }

    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', async () => {
      try {
        const body = Buffer.concat(chunks).toString();
        const headers = {};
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
          const reader = fetchRes.body.getReader();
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
      } catch (err) {
        if (!res.headersSent && !res.writableEnded) {
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
        } else if (!res.writableEnded) {
          res.end();
        }
      }
    });
  });

  // /api/comfy
  stack.use('/api/comfy', async (req, res) => {
    const targetUrl = req.headers['x-comfy-target-url'];
    if (!targetUrl || typeof targetUrl !== 'string') {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing X-Comfy-Target-URL header' }));
      return;
    }
    const user = req.openroomUser ?? null;
    const check = isAllowedProxyTarget(targetUrl, user, 'comfy');
    if (!check.allowed) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: check.reason || 'Target URL not allowed' }));
      return;
    }

    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;

    const headers = {};
    const skipKeys = new Set([
      'host',
      'connection',
      'content-length',
      'cookie',
      'x-comfy-target-url',
      'accept-encoding',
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
}
