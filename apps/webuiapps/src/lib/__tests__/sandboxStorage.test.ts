import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildSandboxBridge } from '../sandboxBridge';
import {
  applySandboxStorageOp,
  deleteSandboxStorage,
  flushSandboxStorage,
  loadSandboxStorageSync,
  syncSandboxStorageFromHost,
} from '../sandboxStorage';

describe('HTML sandbox app persistence', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('escapes closing script tags when hydrating initial storage', () => {
    const html = buildSandboxBridge({ note: 'hello </script><script>alert(1)</script>' });
    expect(html).not.toContain('</script><script>');
    expect(html).toContain('\\u003c/script>');
  });

  it('persists set, remove, and clear ops locally and posts to host storage', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    vi.stubGlobal('fetch', fetchMock);

    applySandboxStorageOp(1042, { op: 'set', key: 'notes', value: '["buy milk"]' });
    expect(loadSandboxStorageSync(1042)).toEqual({ notes: '["buy milk"]' });

    flushSandboxStorage(1042);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/html-app-storage?appId=1042',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ notes: '["buy milk"]' }),
      }),
    );

    applySandboxStorageOp(1042, { op: 'remove', key: 'notes' });
    expect(loadSandboxStorageSync(1042)).toEqual({});

    await deleteSandboxStorage(1042);
    expect(fetchMock).toHaveBeenCalledWith('/api/html-app-storage?appId=1042', {
      method: 'DELETE',
    });
  });

  it('syncs cross-device updates from host storage', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ notes: '["from desktop"]' }),
      }),
    );

    const { data, changed } = await syncSandboxStorageFromHost(1099);
    expect(changed).toBe(true);
    expect(data).toEqual({ notes: '["from desktop"]' });
    expect(loadSandboxStorageSync(1099)).toEqual({ notes: '["from desktop"]' });
  });
});
