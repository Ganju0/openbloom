/**
 * Unit tests for llamaswapClient.ts
 *
 * Environment: happy-dom (provides fetch global)
 * Mock strategy: globalThis.fetch replaced per test with a URL dispatcher
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  fetchHealth,
  fetchModels,
  fetchRunning,
  fetchActivity,
  cancelInflight,
  unloadModel,
  unloadAll,
  loadModel,
  restartModel,
  fetchConfigInfo,
  fetchConfigModel,
  saveConfigModel,
  fetchLogsSnapshot,
  streamEvents,
  type LlamaSwapEvent,
} from '../llamaswapClient';

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
  } as unknown as Response;
}

function textResponse(text: string, ok = true, status = 200): Response {
  return {
    ok,
    status,
    text: () => Promise.resolve(text),
    json: () => Promise.resolve(JSON.parse(text)),
  } as unknown as Response;
}

function streamBody(chunks: string[]): ReadableStream<Uint8Array> {
  let index = 0;
  return {
    getReader: () => ({
      read: async () =>
        index < chunks.length
          ? { done: false, value: new TextEncoder().encode(chunks[index++]) }
          : { done: true, value: undefined },
    }),
  } as unknown as ReadableStream<Uint8Array>;
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('fetchHealth()', () => {
  it('returns the trimmed body when ok', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(textResponse('OK\n'));
    await expect(fetchHealth()).resolves.toBe('OK');
  });

  it('returns an error string when not ok', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({}, false, 502));
    await expect(fetchHealth()).resolves.toBe('error 502');
  });
});

describe('fetchModels()', () => {
  it('returns the data array', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ data: [{ id: 'm1' }, { id: 'm2' }] }));
    await expect(fetchModels()).resolves.toEqual([{ id: 'm1' }, { id: 'm2' }]);
  });

  it('returns [] when data is missing', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({}));
    await expect(fetchModels()).resolves.toEqual([]);
  });

  it('throws with status and body on error', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(textResponse('boom', false, 500));
    await expect(fetchModels()).rejects.toThrow('/api/llamaswap/v1/models -> 500 boom');
  });
});

describe('fetchRunning()', () => {
  it('returns the running array', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ running: [{ model: 'm1', state: 'ready' }] }));
    await expect(fetchRunning()).resolves.toEqual([{ model: 'm1', state: 'ready' }]);
  });

  it('returns [] when running is missing', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({}));
    await expect(fetchRunning()).resolves.toEqual([]);
  });
});

describe('fetchActivity()', () => {
  it('builds model, page and limit query params', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce(jsonResponse({ data: [], total: 0 }));
    globalThis.fetch = mockFetch;
    await fetchActivity({ model: 'm1' });
    expect(String(mockFetch.mock.calls[0][0])).toBe(
      '/api/llamaswap/api/metrics/activity?model=m1&page=1&limit=50',
    );
  });

  it('uses explicit page and limit', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce(jsonResponse({ data: [] }));
    globalThis.fetch = mockFetch;
    await fetchActivity({ page: 3, limit: 10 });
    expect(String(mockFetch.mock.calls[0][0])).toBe(
      '/api/llamaswap/api/metrics/activity?page=3&limit=10',
    );
  });
});

describe('cancelInflight()', () => {
  it('returns finished on 404', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({}, false, 404));
    await expect(cancelInflight('r1')).resolves.toBe('finished');
  });

  it('returns cancelled on success', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({}, true, 200));
    await expect(cancelInflight('r1')).resolves.toBe('cancelled');
  });

  it('throws on other errors', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({}, false, 500));
    await expect(cancelInflight('r1')).rejects.toThrow('cancel -> 500');
  });
});

describe('unloadModel() / unloadAll()', () => {
  it('posts to the encoded model unload route', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce(jsonResponse({}));
    globalThis.fetch = mockFetch;
    await unloadModel('a b');
    expect(String(mockFetch.mock.calls[0][0])).toBe('/api/llamaswap/api/models/unload/a%20b');
    expect(mockFetch.mock.calls[0][1]?.method).toBe('POST');
  });

  it('posts to the unload-all route', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce(jsonResponse({}));
    globalThis.fetch = mockFetch;
    await unloadAll();
    expect(String(mockFetch.mock.calls[0][0])).toBe('/api/llamaswap/api/models/unload');
  });
});

describe('loadModel()', () => {
  it('triggers the upstream and returns once the model is ready', async () => {
    const mockFetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes('/upstream/')) return jsonResponse({ data: [] });
      if (u.includes('/running')) {
        return jsonResponse({ running: [{ model: 'm1', state: 'ready' }] });
      }
      throw new Error(`unexpected ${u}`);
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    await loadModel('m1');

    const urls = mockFetch.mock.calls.map((call) => String(call[0]));
    expect(urls[0]).toBe('/api/llamaswap/upstream/m1/v1/models');
    expect(urls[1]).toBe('/api/llamaswap/running');
  });

  it('polls until the model reports ready', async () => {
    let polls = 0;
    const mockFetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes('/upstream/')) return jsonResponse({ data: [] });
      if (u.includes('/running')) {
        polls += 1;
        return jsonResponse({
          running: polls < 2 ? [] : [{ model: 'm1', state: 'ready' }],
        });
      }
      throw new Error(`unexpected ${u}`);
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    await loadModel('m1');
    expect(polls).toBe(2);
  });
});

describe('restartModel()', () => {
  it('unloads first and then loads', async () => {
    const mockFetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes('/api/models/unload/')) return jsonResponse({});
      if (u.includes('/upstream/')) return jsonResponse({ data: [] });
      if (u.includes('/running')) {
        return jsonResponse({ running: [{ model: 'm1', state: 'ready' }] });
      }
      throw new Error(`unexpected ${u}`);
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    await restartModel('m1');

    const urls = mockFetch.mock.calls.map((call) => String(call[0]));
    expect(urls[0]).toBe('/api/llamaswap/api/models/unload/m1');
    expect(urls[1]).toBe('/api/llamaswap/upstream/m1/v1/models');
  });

  it('still loads when the unload fails', async () => {
    const mockFetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes('/api/models/unload/')) return jsonResponse({}, false, 500);
      if (u.includes('/upstream/')) return jsonResponse({ data: [] });
      if (u.includes('/running')) {
        return jsonResponse({ running: [{ model: 'm1', state: 'ready' }] });
      }
      throw new Error(`unexpected ${u}`);
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    await expect(restartModel('m1')).resolves.toBeUndefined();
  });
});

describe('config routes', () => {
  it('fetches config info', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ path: '/c.yaml', modelCount: 2, models: ['a', 'b'] }));
    await expect(fetchConfigInfo()).resolves.toEqual({
      path: '/c.yaml',
      modelCount: 2,
      models: ['a', 'b'],
    });
  });

  it('fetches one model entry with an encoded id', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce(jsonResponse({ entryText: '  a:' }));
    globalThis.fetch = mockFetch;
    await fetchConfigModel('a b');
    expect(String(mockFetch.mock.calls[0][0])).toBe('/api/config/model?id=a%20b');
  });

  it('saves one model entry', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce(jsonResponse({}));
    globalThis.fetch = mockFetch;
    await saveConfigModel('m1', '  m1:\n    cmd: x');
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe('/api/config/model');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ id: 'm1', entryText: '  m1:\n    cmd: x' });
  });
});

describe('fetchLogsSnapshot()', () => {
  it('concatenates streamed chunks', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: streamBody(['line1\n', 'line2\n']),
    } as unknown as Response);
    await expect(fetchLogsSnapshot('m1')).resolves.toBe('line1\nline2\n');
  });

  it('returns empty string when the response is not ok', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({}, false, 404));
    await expect(fetchLogsSnapshot('m1')).resolves.toBe('');
  });

  it('returns empty string when fetch throws', async () => {
    globalThis.fetch = vi.fn().mockRejectedValueOnce(new Error('network'));
    await expect(fetchLogsSnapshot('m1')).resolves.toBe('');
  });
});

describe('streamEvents()', () => {
  it('decodes known and unknown SSE frames', async () => {
    const chunks = [
      'event: modelStatus\ndata: {"models":[{"id":"a","state":"ready"}]}\n\n',
      'event: inflightSnapshot\ndata: {"requests":[{"id":"r1"}]}\n\n',
      'event: inflightUpsert\ndata: {"request":{"id":"r2"}}\n\n',
      'event: inflightRemove\ndata: {"id":"r2"}\n\n',
      'event: logData\ndata: {"text":"hello"}\n\n',
      'event: activity\ndata: {}\n\n',
      'event: weird\ndata: not-json\n\n',
      'event: modelStatus\n\n',
      'data: {"x":1}\n\n',
    ];
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      body: streamBody(chunks),
    } as unknown as Response);

    const states: string[] = [];
    const events: LlamaSwapEvent[] = [];
    const stop = streamEvents({
      onEvent: (event) => events.push(event),
      onState: (state) => states.push(state),
    });

    await vi.waitFor(() => expect(events.length).toBeGreaterThanOrEqual(8), { timeout: 2000 });
    stop();

    expect(states).toContain('connected');
    expect(events[0]).toEqual({ type: 'modelStatus', models: [{ id: 'a', state: 'ready' }] });
    expect(events[1]).toEqual({ type: 'inflightSnapshot', requests: [{ id: 'r1' }] });
    expect(events[2]).toEqual({ type: 'inflightUpsert', request: { id: 'r2' } });
    expect(events[3]).toEqual({ type: 'inflightRemove', id: 'r2' });
    expect(events[4]).toEqual({ type: 'logData', text: 'hello' });
    expect(events[5]).toEqual({ type: 'activity' });
    expect(events[6]).toEqual({ type: 'unknown', name: 'weird', data: 'not-json' });
    expect(events[7]).toEqual({ type: 'unknown', name: 'message', data: '{"x":1}' });
  });

  it('reports disconnected when the stream fails', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({}, false, 500));
    const states: string[] = [];
    const stop = streamEvents({
      onEvent: () => undefined,
      onState: (state) => states.push(state),
    });
    await vi.waitFor(() => expect(states).toContain('disconnected'), { timeout: 2000 });
    stop();
  });
});
