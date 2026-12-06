// @vitest-environment node
import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isDesktopAppVisible } from '../appRegistry';
// @ts-expect-error ESM server modules without d.ts
import { serverJobsMiddleware, _resetServerJobsForTests } from '../../../serverJobs.mjs';
// @ts-expect-error ESM server modules without d.ts
import { handleAuthRequest, _resetAuthRateLimitForTests } from '../../../authServer.mjs';
// @ts-expect-error ESM server modules without d.ts
import { getTerminalStatus } from '../../../terminalServer.mjs';
import {
  checkUserStorageQuota,
  getGuestQuotaBytes,
  getUserDataDir,
  isAllowedProxyTarget,
  resolveEffectiveConfig,
  writeSharedConfig,
  writeUserConfig,
  // @ts-expect-error ESM server module without d.ts
} from '../../../dataStore.mjs';

function startHttpServer(handler: (req: any, res: any) => void): Promise<{
  server: Server;
  url: string;
}> {
  return new Promise((resolve) => {
    const server = createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

describe('Default app visibility', () => {
  it('hides Backend (15) and Terminal (20) by default for new/existing characters', () => {
    expect(isDesktopAppVisible(15, {})).toBe(false);
    expect(isDesktopAppVisible(20, {})).toBe(false);
    expect(isDesktopAppVisible(22, {})).toBe(true); // Files
  });

  it('allows admin to explicitly enable Backend/Terminal via enabled_apps', () => {
    expect(isDesktopAppVisible(15, { enabled_apps: ['15'] }, true)).toBe(true);
    expect(isDesktopAppVisible(20, { enabled_apps: ['20'] }, true)).toBe(true);
  });

  it('always hides Backend/Terminal for non-admin guest accounts', () => {
    expect(isDesktopAppVisible(15, { enabled_apps: ['15'] }, false)).toBe(false);
    expect(isDesktopAppVisible(20, { enabled_apps: ['20'] }, false)).toBe(false);
  });
});

describe('Durable server jobs, background tools, and multi-user isolation', () => {
  let tempDir: string;
  const origDataDir = process.env.OPENROOM_DATA_DIR;
  let servers: Server[] = [];

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'openbloom-test-'));
    process.env.OPENROOM_DATA_DIR = tempDir;
    _resetServerJobsForTests();
    _resetAuthRateLimitForTests();
    servers = [];
  });

  afterEach(async () => {
    _resetServerJobsForTests();
    for (const s of servers) await closeServer(s);
    if (origDataDir === undefined) delete process.env.OPENROOM_DATA_DIR;
    else process.env.OPENROOM_DATA_DIR = origDataDir;
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('streams respond_to_user with CRLF frames, commits to chat file, and replays SSE events', async () => {
    const upstream = await startHttpServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const args1 = '{"character_expression":{"content":"Hello ';
      const args2 = 'from server!","emotion":"happy"}}';
      res.write(
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                reasoning_content: 'thinking...',
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_1',
                    function: { name: 'respond_to_user', arguments: args1 },
                  },
                ],
              },
            },
          ],
        })}\r\n\r\n`,
      );
      setTimeout(() => {
        res.write(
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [{ index: 0, function: { arguments: args2 } }],
                },
              },
            ],
          })}\r\n\r\n`,
        );
        res.write('data: [DONE]\r\n\r\n');
        res.end();
      }, 30);
    });
    servers.push(upstream.server);

    const api = await startHttpServer((req, res) => {
      serverJobsMiddleware(req, res, () => {
        res.writeHead(404);
        res.end();
      });
    });
    servers.push(api.server);

    const startRes = await fetch(`${api.url}/api/jobs/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionPath: 'sakura/default',
        chatId: 'chat-1',
        characterId: 'sakura',
        fullMessages: [{ role: 'user', content: 'Hi!' }],
        tools: [
          {
            type: 'function',
            function: {
              name: 'respond_to_user',
              description: '',
              parameters: { type: 'object', properties: {}, required: [] },
            },
          },
        ],
        config: { provider: 'llama.cpp', baseUrl: upstream.url, apiKey: '', model: 'test-model' },
        userMessage: { id: 'u1', role: 'user', content: 'Hi!' },
      }),
    });
    expect(startRes.status).toBe(202);
    const { jobId } = (await startRes.json()) as { jobId: string };

    // Wait for completion WITHOUT holding an SSE connection open (simulates closed phone tab!)
    let job: any;
    for (let i = 0; i < 40; i++) {
      const r = await fetch(`${api.url}/api/jobs/${jobId}`);
      job = await r.json();
      if (job.status !== 'running') break;
      await new Promise((r) => setTimeout(r, 25));
    }

    expect(job.status).toBe('done');
    expect(job.committed).toBe(true);
    expect(job.assistantMessage?.content).toBe('Hello from server!');
    expect(job.assistantMessage?.emotion).toBe('happy');
    expect(job.assistantMessage?.reasoning).toBe('thinking...');

    // Verify chat snapshot was written directly to disk
    const chatFile = join(tempDir, 'sessions', 'sakura', 'default', 'chat', 'chat-1.json');
    expect(existsSync(chatFile)).toBe(true);
    const saved = JSON.parse(readFileSync(chatFile, 'utf8'));
    expect(saved.messages).toHaveLength(2);
    expect(saved.messages[0].content).toBe('Hi!');
    expect(saved.messages[1].content).toBe('Hello from server!');

    // Verify SSE replay works after completion
    const evRes = await fetch(`${api.url}/api/jobs/${jobId}/events?after=-1`);
    const evText = await evRes.text();
    expect(evText).toContain('event: delta');
    expect(evText).toContain('Hello ');
    expect(evText).toContain('from server!');
    expect(evText).toContain('event: done');
  });

  it('executes create_html_app on the server while browser is disconnected and finishes reply', async () => {
    let callCount = 0;
    const upstream = await startHttpServer((_req, res) => {
      callCount++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (callCount === 1) {
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: '',
                  tool_calls: [
                    {
                      id: 'tc_html',
                      type: 'function',
                      function: {
                        name: 'create_html_app',
                        arguments: JSON.stringify({
                          title: 'Mini Snake',
                          html: '<html><body><canvas id="c"></canvas></body></html>',
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          }),
        );
      } else {
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: '',
                  tool_calls: [
                    {
                      id: 'tc_reply',
                      type: 'function',
                      function: {
                        name: 'respond_to_user',
                        arguments: JSON.stringify({
                          character_expression: { content: 'Built Mini Snake for you!' },
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          }),
        );
      }
    });
    servers.push(upstream.server);

    const api = await startHttpServer((req, res) => {
      serverJobsMiddleware(req, res, () => {
        res.writeHead(404);
        res.end();
      });
    });
    servers.push(api.server);

    const startRes = await fetch(`${api.url}/api/jobs/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionPath: 'sakura/default',
        chatId: 'chat-html',
        characterId: 'sakura',
        fullMessages: [{ role: 'user', content: 'Make snake' }],
        tools: [],
        config: { provider: 'llama.cpp', baseUrl: upstream.url, apiKey: '', model: 'test-model' },
        userMessage: { id: 'u-html', role: 'user', content: 'Make snake' },
      }),
    });
    const { jobId } = (await startRes.json()) as { jobId: string };

    let job: any;
    for (let i = 0; i < 40; i++) {
      const r = await fetch(`${api.url}/api/jobs/${jobId}`);
      job = await r.json();
      if (job.status !== 'running') break;
      await new Promise((r) => setTimeout(r, 25));
    }

    expect(job.status).toBe('done');
    expect(job.assistantMessage?.content).toBe('Built Mini Snake for you!');
    expect(callCount).toBe(2);

    // HTML app persisted on host disk
    const apps = JSON.parse(readFileSync(join(tempDir, 'html-apps.json'), 'utf8'));
    expect(apps).toHaveLength(1);
    expect(apps[0].title).toBe('Mini Snake');
    expect(apps[0].characterId).toBe('sakura');
  });

  it('supports opt-in multi-user accounts, isolated folders, shared endpoint redaction, and blocks guest terminal', async () => {
    const authApi = await startHttpServer(async (req, res) => {
      const handled = await handleAuthRequest(req, res);
      if (!handled) {
        res.writeHead(404);
        res.end();
      }
    });
    servers.push(authApi.server);

    // 1. First-run host setup (single-user seamless mode)
    const setupRes = await fetch(`${authApi.url}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'adminpassword123' }),
    });
    expect(setupRes.status).toBe(200);
    const adminCookie = setupRes.headers.get('set-cookie')?.split(';')[0] || '';
    expect(adminCookie).toContain('openroom_session=');

    const status1 = (await (
      await fetch(`${authApi.url}/api/auth/status`, { headers: { Cookie: adminCookie } })
    ).json()) as any;
    expect(status1.multiUser).toBe(false);
    expect(status1.user.role).toBe('admin');

    // 2. Admin adds a guest user "alice"
    const addRes = await fetch(`${authApi.url}/api/auth/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ username: 'alice', password: 'alicepassword123', role: 'user' }),
    });
    expect(addRes.status).toBe(201);
    expect(existsSync(getUserDataDir({ username: 'alice', role: 'user', primary: false }))).toBe(
      true,
    );

    // 3. Guest signs in and cannot access admin routes or terminal
    const loginRes = await fetch(`${authApi.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'alicepassword123' }),
    });
    expect(loginRes.status).toBe(200);
    const aliceCookie = loginRes.headers.get('set-cookie')?.split(';')[0] || '';

    const usersForbidden = await fetch(`${authApi.url}/api/auth/users`, {
      headers: { Cookie: aliceCookie },
    });
    expect(usersForbidden.status).toBe(403);

    const termStatus = getTerminalStatus({
      headers: { cookie: aliceCookie },
      socket: { remoteAddress: '127.0.0.1' },
    });
    expect(termStatus.allowed).toBe(false);
    expect(termStatus.reason).toContain('admin');

    // 4. Shared endpoint config exposes URL/model to alice while redacting admin's API key
    writeUserConfig(null, {
      llm: {
        provider: 'openai',
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-secret',
        model: 'gpt-test',
      },
    });
    writeSharedConfig({ shareEndpoint: true, shareImageGen: false });
    const aliceRedacted = resolveEffectiveConfig(
      { username: 'alice', role: 'user', primary: false },
      { redactSharedSecrets: true },
    );
    expect(aliceRedacted.llm?.baseUrl).toBe('https://api.example.com/v1');
    expect(aliceRedacted.llm?.apiKey).toBe('');

    const aliceInternal = resolveEffectiveConfig(
      { username: 'alice', role: 'user', primary: false },
      { redactSharedSecrets: false },
    );
    expect(aliceInternal.llm?.apiKey).toBe('sk-secret');
  });

  it('blocks guest SSRF to private/loopback URLs while allowing public HTTPS and explicitly shared host endpoints', () => {
    const guest = { username: 'alice', role: 'user', primary: false };
    const admin = { username: 'admin', role: 'admin', primary: true };

    writeUserConfig(null, {
      llm: { provider: 'llama.cpp', baseUrl: 'http://127.0.0.1:8888', apiKey: '', model: 'qwen' },
    });
    writeSharedConfig({ shareEndpoint: true, shareImageGen: false });

    // Guest can hit the admin-shared local llama-swap endpoint
    expect(isAllowedProxyTarget('http://127.0.0.1:8888/v1/models', guest, 'llm').allowed).toBe(
      true,
    );
    // Guest can hit public HTTPS cloud APIs
    expect(isAllowedProxyTarget('https://api.openai.com/v1/models', guest, 'llm').allowed).toBe(
      true,
    );
    // Guest CANNOT probe other loopback/LAN/metadata services
    expect(isAllowedProxyTarget('http://127.0.0.1:9999/secret', guest, 'llm').allowed).toBe(false);
    expect(isAllowedProxyTarget('http://192.168.1.1/admin', guest, 'llm').allowed).toBe(false);
    expect(isAllowedProxyTarget('http://169.254.169.254/latest', guest, 'llm').allowed).toBe(false);
    expect(isAllowedProxyTarget('http://api.openai.com/v1/models', guest, 'llm').allowed).toBe(
      false,
    );
    // Admin can still hit local services
    expect(isAllowedProxyTarget('http://127.0.0.1:9999/v1/models', admin, 'llm').allowed).toBe(
      true,
    );
  });

  it('locks dev mode to single-user admin and rate-limits repeated failed logins', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const authApi = await startHttpServer(async (req, res) => {
      const handled = await handleAuthRequest(req, res);
      if (!handled) {
        res.writeHead(404);
        res.end();
      }
    });
    servers.push(authApi.server);

    try {
      const setupRes = await fetch(`${authApi.url}/api/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'adminpassword123' }),
      });
      const adminCookie = setupRes.headers.get('set-cookie')?.split(';')[0] || '';
      await fetch(`${authApi.url}/api/auth/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ username: 'bob', password: 'bobpassword123', role: 'user' }),
      });

      // Dev mode blocks guest login
      process.env.NODE_ENV = 'development';
      const devGuestLogin = await fetch(`${authApi.url}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'bob', password: 'bobpassword123' }),
      });
      expect(devGuestLogin.status).toBe(403);

      // Rate limit triggers 429 after 10 bad passwords
      process.env.NODE_ENV = 'production';
      for (let i = 0; i < 10; i++) {
        const bad = await fetch(`${authApi.url}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'bob', password: 'wrongpassword' }),
        });
        expect(bad.status).toBe(401);
      }
      const blocked = await fetch(`${authApi.url}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'bob', password: 'bobpassword123' }),
      });
      expect(blocked.status).toBe(429);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it('enforces 500 MB default guest storage quota while keeping admin unlimited', () => {
    const prevQuota = process.env.OPENROOM_GUEST_QUOTA_MB;
    try {
      delete process.env.OPENROOM_GUEST_QUOTA_MB;
      expect(getGuestQuotaBytes()).toBe(500 * 1024 * 1024);

      process.env.OPENROOM_GUEST_QUOTA_MB = '1'; // 1 MB test quota
      const guest = { username: 'quotauser', role: 'user', primary: false };
      const admin = { username: 'admin', role: 'admin', primary: true };
      const dir = getUserDataDir(guest);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'blob.bin'), Buffer.alloc(900 * 1024));

      expect(checkUserStorageQuota(guest, 50 * 1024).allowed).toBe(true);
      const over = checkUserStorageQuota(guest, 300 * 1024);
      expect(over.allowed).toBe(false);
      expect(over.error).toContain('Storage quota exceeded');
      expect(checkUserStorageQuota(admin, 10 * 1024 * 1024).allowed).toBe(true);
    } finally {
      if (prevQuota === undefined) delete process.env.OPENROOM_GUEST_QUOTA_MB;
      else process.env.OPENROOM_GUEST_QUOTA_MB = prevQuota;
    }
  });
});
