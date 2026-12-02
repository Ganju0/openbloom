/**
 * Unit tests for modelParams.ts
 *
 * Environment: happy-dom (provides fetch global)
 * Mock strategy: globalThis.fetch replaced per test
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { loadModelParams, saveModelParams, mergeModelParams } from '../modelParams';

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
  } as unknown as Response;
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('loadModelParams()', () => {
  it('returns the stored object', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({ temperature: 0.7 }));
    await expect(loadModelParams('m1')).resolves.toEqual({ temperature: 0.7 });
  });

  it('returns {} on a non-ok response', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({}, false, 404));
    await expect(loadModelParams('m1')).resolves.toEqual({});
  });

  it('returns {} when fetch throws', async () => {
    globalThis.fetch = vi.fn().mockRejectedValueOnce(new Error('network'));
    await expect(loadModelParams('m1')).resolves.toEqual({});
  });

  it('returns {} for a non-object body', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse('nope'));
    await expect(loadModelParams('m1')).resolves.toEqual({});
  });

  it('encodes the model id in the query string', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce(jsonResponse({}));
    globalThis.fetch = mockFetch;
    await loadModelParams('a b/c');
    expect(String(mockFetch.mock.calls[0][0])).toBe('/api/model-params?id=a%20b%2Fc');
  });
});

describe('saveModelParams()', () => {
  it('posts id and params', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce(jsonResponse({ ok: true }));
    globalThis.fetch = mockFetch;
    await saveModelParams('m1', { temperature: 0.5 });
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe('/api/model-params');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ id: 'm1', params: { temperature: 0.5 } });
  });

  it('throws on a non-ok response', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({}, false, 500));
    await expect(saveModelParams('m1', {})).rejects.toThrow('save params -> 500');
  });
});

describe('mergeModelParams()', () => {
  it('adds params that the body does not already set', () => {
    const body = { model: 'm1', messages: [] };
    const merged = mergeModelParams(body, { temperature: 0.8, top_p: 0.9 });
    expect(merged).toEqual({ model: 'm1', messages: [], temperature: 0.8, top_p: 0.9 });
  });

  it('never overrides model, messages or stream', () => {
    const body = { model: 'm1', messages: [{ role: 'user' }], stream: true };
    const merged = mergeModelParams(body, { model: 'evil', messages: [], stream: false });
    expect(merged.model).toBe('m1');
    expect(merged.messages).toEqual([{ role: 'user' }]);
    expect(merged.stream).toBe(true);
  });

  it('does not override a key the body already has', () => {
    const merged = mergeModelParams({ temperature: 0.2 }, { temperature: 0.9 });
    expect(merged.temperature).toBe(0.2);
  });

  it('merges chat_template_kwargs with body values winning', () => {
    const body = { chat_template_kwargs: { reasoning_effort: 'low' } };
    const merged = mergeModelParams(body, {
      chat_template_kwargs: { reasoning_effort: 'high', enable_thinking: true },
    });
    expect(merged.chat_template_kwargs).toEqual({
      reasoning_effort: 'low',
      enable_thinking: true,
    });
  });

  it('creates chat_template_kwargs when the body has none', () => {
    const merged = mergeModelParams({}, { chat_template_kwargs: { enable_thinking: true } });
    expect(merged.chat_template_kwargs).toEqual({ enable_thinking: true });
  });
});
