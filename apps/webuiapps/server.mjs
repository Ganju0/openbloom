#!/usr/bin/env node
/**
 * Standalone OpenBloom server (pure Node.js — zero Vite dependency at runtime).
 *
 * Serves:
 *  - All /api/* endpoints (auth, durable jobs, LLM/ComfyUI proxies, sessions,
 *    characters, files, Live2D, fonts, yt-dlp, HTML Vault, Media Library)
 *  - Local PTY WebSocket terminal (/ws/terminal)
 *  - Compiled frontend static files from dist/ with SPA fallback
 *
 * Designed to power:
 *  - ./start.sh & Docker (`node apps/webuiapps/server.mjs`)
 *  - AppImage & future Electron desktop wrapper (`import { startServer } from './server.mjs'`)
 */
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  attachOpenBloomServer,
  createOpenBloomMiddleware,
  WEBUI_ROOT,
} from './server/createAppMiddleware.mjs';
import { createStaticHandler } from './server/httpUtils.mjs';
import { shutdownPiSessions } from './server/piRpcSession.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * Start the standalone OpenBloom HTTP + WebSocket server programmatically.
 * Pass `port: 0` to bind an ephemeral port (ideal for tests and Electron).
 */
export function startServer(options = {}) {
  const host = options.host ?? process.env.HOST ?? '0.0.0.0';
  const port =
    options.port !== undefined ? Number(options.port) : Number(process.env.PORT || 3000);
  const webuiRoot = options.webuiRoot ?? WEBUI_ROOT;
  const distDir = options.distDir ?? join(webuiRoot, 'dist');
  const quiet = Boolean(options.quiet);

  const { middleware, logFile } = createOpenBloomMiddleware({ webuiRoot });
  const staticHandler = createStaticHandler(distDir);

  const server = createServer((req, res) => {
    middleware(req, res, () => {
      staticHandler(req, res);
    });
  });

  attachOpenBloomServer(server);

  return new Promise((resolveStart, rejectStart) => {
    server.once('error', rejectStart);
    server.listen(port, host, () => {
      server.off('error', rejectStart);
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : port;
      const displayHost = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
      const url = `http://${displayHost}:${actualPort}`;
      if (!quiet) {
        console.log(`\n  [OpenBloom] Standalone server running at ${url}`);
        console.log(`  [OpenBloom] Listening on ${host}:${actualPort}`);
        if (!existsSync(join(distDir, 'index.html'))) {
          console.warn(
            `  [OpenBloom] Warning: ${distDir}/index.html not found — run "pnpm build" first.`,
          );
        }
        console.log(`  [DebugLog] Writing to: ${logFile}\n`);
      }
      resolveStart({
        server,
        host,
        port: actualPort,
        url,
        logFile,
        close: () =>
          new Promise((resClose, rejClose) =>
            server.close((err) => (err ? rejClose(err) : resClose())),
          ),
      });
    });
  });
}

function parseCliArgs(argv) {
  let host;
  let port;
  let distDir;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--host' && argv[i + 1]) {
      host = argv[++i];
    } else if (arg.startsWith('--host=')) {
      host = arg.slice('--host='.length);
    } else if ((arg === '--port' || arg === '-p') && argv[i + 1]) {
      port = Number(argv[++i]);
    } else if (arg.startsWith('--port=')) {
      port = Number(arg.slice('--port='.length));
    } else if (arg === '--dist' && argv[i + 1]) {
      distDir = resolve(argv[++i]);
    }
  }
  return { host, port, distDir };
}

const isDirectEntry =
  process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isDirectEntry) {
  const cli = parseCliArgs(process.argv.slice(2));
  startServer({
    host: cli.host ?? process.env.HOST ?? '0.0.0.0',
    port: cli.port !== undefined && Number.isFinite(cli.port) ? cli.port : Number(process.env.PORT || 3000),
    distDir: cli.distDir ?? join(HERE, 'dist'),
  })
    .then(({ close }) => {
      const shutdown = () => {
        shutdownPiSessions();
        close()
          .catch(() => {})
          .finally(() => process.exit(0));
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('[OpenBloom] Failed to start server:', err);
      process.exit(1);
    });
}
