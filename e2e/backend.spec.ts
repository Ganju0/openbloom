import { test, expect } from '@playwright/test';

const MODELS = [
  { id: 'm1', status: { value: 'unloaded' } },
  { id: 'm2', status: { value: 'unloaded' } },
];

const RUNNING = [
  {
    model: 'm1',
    state: 'ready',
    cmd: 'llama-server --port 10001',
    proxy: 'http://localhost:10001',
    ttl: 0,
    name: '',
    description: '',
  },
];

const ACTIVITY = {
  data: [
    {
      id: 1,
      timestamp: '2026-01-01T00:00:00Z',
      model: 'm1',
      req_path: '/v1/chat/completions',
      resp_status_code: 200,
      duration_ms: 1200,
      tokens: { tokens_per_second: 30.5 },
    },
  ],
  page: 1,
  limit: 50,
  total: 1,
  total_pages: 1,
};

const CONFIG_ENTRY = {
  path: '/tmp/config.yaml',
  id: 'm1',
  entryText: '  m1:\n    cmd: llama-server\n',
  startLine: 1,
  endLine: 2,
};

function json(body: unknown) {
  return { status: 200, contentType: 'application/json', body: JSON.stringify(body) };
}

test('Backend app lists models and opens detail tabs', async ({ page }) => {
  await page.route('**/api/llamaswap/health', (route) =>
    route.fulfill({ status: 200, contentType: 'text/plain', body: 'OK' }),
  );
  await page.route('**/api/llamaswap/v1/models', (route) => route.fulfill(json({ data: MODELS })));
  await page.route('**/api/llamaswap/running', (route) =>
    route.fulfill(json({ running: RUNNING })),
  );
  await page.route('**/api/llamaswap/api/metrics/activity**', (route) =>
    route.fulfill(json(ACTIVITY)),
  );
  await page.route('**/api/llamaswap/logs/stream/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/plain', body: 'boot line\nready\n' }),
  );
  await page.route('**/api/llamaswap/api/events', (route) =>
    route.fulfill({ status: 500, contentType: 'text/plain', body: '' }),
  );
  await page.route('**/api/config/model**', (route) => route.fulfill(json(CONFIG_ENTRY)));
  await page.route('**/api/model-params**', (route) => route.fulfill(json({})));

  await page.goto('/');
  await page.waitForSelector('[data-testid="shell"]');
  await page.locator('[data-testid="app-icon-15"]').dblclick();

  const app = page.locator('[data-testid="backend-app"]');
  await expect(app).toBeVisible();
  await expect(app.locator('header')).toContainText('router up');
  await expect(app.locator('header')).toContainText('loaded 1 / total 2');

  const rows = app.locator('div[class*="row"]');
  await expect(rows).toHaveCount(2);

  await app.locator('div[class*="row"]', { hasText: 'm1' }).click();
  await expect(app.locator('pre')).toContainText('boot line');

  await app.getByRole('button', { name: 'Config' }).click();
  await expect(app.locator('textarea')).toHaveValue(/m1:/);

  await app.getByRole('button', { name: 'Params' }).click();
  await expect(app.locator('textarea')).toHaveValue('{}');
});
