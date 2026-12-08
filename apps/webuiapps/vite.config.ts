import { UserConfigExport, ConfigEnv, loadEnv } from 'vite';
import type { PluginOption, Plugin } from 'vite';
import legacy from '@vitejs/plugin-legacy';
import react from '@vitejs/plugin-react-swc';
import { join, resolve } from 'path';
import { visualizer } from 'rollup-plugin-visualizer';
import autoprefixer from 'autoprefixer';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import { appGeneratorPlugin } from './src/lib/appGeneratorPlugin';
import { getRootDataDir } from './dataStore.mjs';
import { attachOpenBloomServer, createOpenBloomMiddleware } from './server/createAppMiddleware.mjs';

/**
 * Mounts the shared standalone OpenBloom backend middleware + terminal WebSocket
 * onto Vite's dev and preview servers so dev mode and `node server.mjs` share
 * 100% identical API routes.
 */
function openBloomBackendPlugin(): Plugin {
  const attach = (server: {
    httpServer?: unknown;
    middlewares: { use: (fn: (req: any, res: any, next: () => void) => void) => void };
  }) => {
    const { middleware, logFile } = createOpenBloomMiddleware({ webuiRoot: __dirname });
    server.middlewares.use(middleware);
    attachOpenBloomServer(server.httpServer as never);
    const http = server.httpServer as { once?: (evt: string, fn: () => void) => void } | null;
    http?.once?.('listening', () => {
      console.log(`\n  [DebugLog] Writing to: ${logFile}\n`);
    });
  };
  return {
    name: 'openbloom-backend',
    configureServer: attach,
    configurePreviewServer: attach,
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

  const plugins: PluginOption[] = [
    openBloomBackendPlugin(),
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
              return 'assets/styles/[name]-[hash][extname]';
            }
            if (/\.(png|jpe?g|gif|svg)$/.test(assetInfo.name || '')) {
              return 'assets/images/[name]-[hash][extname]';
            }
            if (/\.(ttf)$/.test(assetInfo.name || '')) {
              return 'assets/fonts/[name]-[hash][extname]';
            }
            return '[name]-[hash][extname]';
          },
        },
      },
      minify: true,
      chunkSizeWarningLimit: 1500,
      cssTarget: 'chrome61',
      sourcemap: isProd,
      manifest: true,
    },
  };
};

export default config;
