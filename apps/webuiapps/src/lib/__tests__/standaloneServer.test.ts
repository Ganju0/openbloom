// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error ESM server entry point without d.ts
import { startServer } from '../../../server.mjs';
// @ts-expect-error ESM auth module without d.ts
import { _resetAuthRateLimitForTests } from '../../../authServer.mjs';

describe('Standalone OpenBloom Node server (server.mjs)', () => {
  let tempDataDir: string;
  let tempDistDir: string;
  const origDataDir = process.env.OPENROOM_DATA_DIR;
  let running: { url: string; close: () => Promise<void> } | null = null;
  let cookie = '';

  beforeEach(async () => {
    tempDataDir = mkdtempSync(join(tmpdir(), 'openbloom-standalone-data-'));
    tempDistDir = mkdtempSync(join(tmpdir(), 'openbloom-standalone-dist-'));
    process.env.OPENROOM_DATA_DIR = tempDataDir;
    _resetAuthRateLimitForTests();

    mkdirSync(join(tempDistDir, 'assets'), { recursive: true });
    writeFileSync(join(tempDistDir, 'index.html'), '<!doctype html><html><body>OK</body></html>');
    writeFileSync(join(tempDistDir, 'assets', 'app-12345678.js'), 'console.log("hi");');

    running = await startServer({
      host: '127.0.0.1',
      port: 0,
      distDir: tempDistDir,
      quiet: true,
    });

    // Complete initial loopback password setup and capture session cookie
    const setupRes = await fetch(`${running.url}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'test-standalone-password' }),
    });
    expect(setupRes.status).toBe(200);
    const setCookie = setupRes.headers.get('set-cookie') || '';
    cookie = setCookie.split(';')[0] || '';
    expect(cookie).toContain('openroom_session=');
  });

  afterEach(async () => {
    if (running) {
      await running.close();
      running = null;
    }
    if (origDataDir === undefined) {
      delete process.env.OPENROOM_DATA_DIR;
    } else {
      process.env.OPENROOM_DATA_DIR = origDataDir;
    }
    rmSync(tempDataDir, { recursive: true, force: true });
    rmSync(tempDistDir, { recursive: true, force: true });
  });

  it('enforces auth on /api, serves static dist assets & SPA fallback, and returns 404 JSON for unknown /api routes', async () => {
    const base = running?.url ?? '';

    // Unauthenticated API request is rejected with 401
    const unauth = await fetch(`${base}/api/characters`);
    expect(unauth.status).toBe(401);

    // Authenticated requests serve dist assets and SPA fallback
    const rootRes = await fetch(`${base}/`, { headers: { Cookie: cookie } });
    expect(rootRes.status).toBe(200);
    expect(await rootRes.text()).toContain('<body>OK</body>');

    const spaRes = await fetch(`${base}/desktop/some-route`, { headers: { Cookie: cookie } });
    expect(spaRes.status).toBe(200);
    expect(await spaRes.text()).toContain('<body>OK</body>');

    const jsRes = await fetch(`${base}/assets/app-12345678.js`);
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get('content-type')).toContain('javascript');
    expect(jsRes.headers.get('cache-control')).toContain('immutable');

    const missingApi = await fetch(`${base}/api/definitely-does-not-exist`, {
      headers: { Cookie: cookie },
    });
    expect(missingApi.status).toBe(404);
    expect(missingApi.headers.get('content-type')).toContain('application/json');
  });

  it('persists JSON stores, session data (with wallpaper guard), HTML vault, and cross-character media library', async () => {
    const base = running?.url ?? '';
    const authHeaders = { Cookie: cookie };

    // 1. Characters JSON store round-trip
    const postChar = await fetch(`${base}/api/characters`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ activeId: 'audrey', items: { audrey: { id: 'audrey' } } }),
    });
    expect(postChar.status).toBe(200);

    const getChar = await fetch(`${base}/api/characters`, { headers: authHeaders });
    expect(getChar.status).toBe(200);
    expect((await getChar.json()).activeId).toBe('audrey');

    // 2. HTML wallpaper via /api/session-data gets runtime guard injected & appears in /api/html-vault
    const wpRel = 'sakura/default/wallpapers/test-scene.html';
    const postWp = await fetch(`${base}/api/session-data?path=${encodeURIComponent(wpRel)}`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'text/html' },
      body: '<!doctype html><html><head></head><body><canvas></canvas></body></html>',
    });
    expect(postWp.status).toBe(200);

    const getWp = await fetch(`${base}/api/session-data?path=${encodeURIComponent(wpRel)}`, {
      headers: authHeaders,
    });
    expect(getWp.status).toBe(200);
    const wpHtml = await getWp.text();
    expect(wpHtml).toContain('data-openroom-wallpaper-guard');

    const vaultRes = await fetch(`${base}/api/html-vault`, { headers: authHeaders });
    expect(vaultRes.status).toBe(200);
    const vault = (await vaultRes.json()) as { items: Array<{ relPath: string }> };
    expect(vault.items.some((it) => it.relPath === wpRel)).toBe(true);

    // Delete from HTML vault cleanly
    const delWp = await fetch(`${base}/api/html-vault?path=${encodeURIComponent(wpRel)}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    expect(delWp.status).toBe(200);

    // 3. Cross-character media library discovers images saved in any character's ImageStudio
    const imgRel = 'deepseek-whale/space_adventure/apps/imagestudio/data/images/sample.png';
    const postImg = await fetch(`${base}/api/session-data?path=${encodeURIComponent(imgRel)}`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'image/png' },
      body: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    });
    expect(postImg.status).toBe(200);

    const libRes = await fetch(`${base}/api/media-library`, { headers: authHeaders });
    expect(libRes.status).toBe(200);
    const lib = (await libRes.json()) as {
      items: Array<{ characterId: string; src: string }>;
    };
    expect(lib.items.length).toBe(1);
    expect(lib.items[0].characterId).toBe('deepseek-whale');
    expect(lib.items[0].src).toContain('sample.png');

    // 4. Terminal status responds cleanly
    const termRes = await fetch(`${base}/api/terminal-status`, { headers: authHeaders });
    expect(termRes.status).toBe(200);
    const termJson = (await termRes.json()) as { enabled: boolean };
    expect(typeof termJson.enabled).toBe('boolean');

    // 5. Live2D drop-in runtime stub works cleanly
    const l2dBefore = await fetch(`${base}/api/live2d/runtime/status`, { headers: authHeaders });
    expect(l2dBefore.status).toBe(200);
    expect((await l2dBefore.json()).installed).toBe(false);

    const l2dBad = await fetch(`${base}/api/live2d/runtime/upload`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/javascript' },
      body: 'console.log("not cubism");',
    });
    expect(l2dBad.status).toBe(400);

    const l2dGood = await fetch(`${base}/api/live2d/runtime/upload`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/javascript' },
      body: 'window.Live2DCubismCore = {};',
    });
    expect(l2dGood.status).toBe(200);

    const l2dAfter = await fetch(`${base}/api/live2d/runtime/status`, { headers: authHeaders });
    expect((await l2dAfter.json()).installed).toBe(true);

    const l2dScript = await fetch(`${base}/api/live2d/runtime/live2dcubismcore.min.js`, {
      headers: authHeaders,
    });
    expect(l2dScript.status).toBe(200);
    expect(await l2dScript.text()).toContain('Live2DCubismCore');
  });
});
