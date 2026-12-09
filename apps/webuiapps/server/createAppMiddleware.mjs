/**
 * Composes all OpenBloom backend API routes + auth + terminal WebSocket
 * into a single Connect-compatible middleware stack usable by BOTH:
 *  - the standalone production Node server (`apps/webuiapps/server.mjs`)
 *  - the Vite dev server (`apps/webuiapps/vite.config.ts`)
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { authMiddleware } from '../authServer.mjs';
import { serverJobsMiddleware } from '../serverJobs.mjs';
import { attachTerminalServer } from '../terminalServer.mjs';
import { createMiddlewareStack } from './httpUtils.mjs';
import { registerSessionRoutes } from './routes/sessionRoutes.mjs';
import { registerProxyRoutes } from './routes/proxyRoutes.mjs';
import { registerMediaRoutes } from './routes/mediaRoutes.mjs';
import { registerPiRoutes } from './routes/piRoutes.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const WEBUI_ROOT = resolve(HERE, '..');

/**
 * Create the complete OpenBloom API middleware chain.
 * Order matches the original Vite plugin order:
 *   1. authMiddleware
 *   2. serverJobsMiddleware (/api/jobs/*)
 *   3. proxy routes (/api/health, /api/llamaswap/*, /api/model-params, /api/llm-proxy, /api/comfy)
 *   4. session & config routes (/api/llm-config, /api/session-data, /api/session-reset, /api/log,
 *      per-user JSON stores, /api/html-app-storage, /api/terminal-status, /api/terminal-settings)
 *   5. media & file routes (/api/files/*, /api/live2d/*, /api/fonts/*, /api/yt/*, /api/html-vault,
 *      /api/media-library)
 */
export function createOpenBloomMiddleware(options = {}) {
  const webuiRoot = options.webuiRoot || WEBUI_ROOT;
  const stack = createMiddlewareStack();

  stack.use((req, res, next) => {
    void authMiddleware(req, res, next);
  });

  stack.use((req, res, next) => {
    void serverJobsMiddleware(req, res, next);
  });

  registerProxyRoutes(stack);
  const { logFile } = registerSessionRoutes(stack, { webuiRoot });
  registerMediaRoutes(stack, { webuiRoot });
  registerPiRoutes(stack);

  return {
    middleware: stack.handle,
    logFile,
  };
}

/** Attach WebSocket terminal upgrade handler to an HTTP server. */
export function attachOpenBloomServer(httpServer) {
  if (httpServer) {
    attachTerminalServer(httpServer);
  }
}
