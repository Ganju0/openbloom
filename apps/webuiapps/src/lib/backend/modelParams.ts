const BASE = '/api/model-params';

export type ModelParams = Record<string, unknown>;

export async function loadModelParams(model: string): Promise<ModelParams> {
  try {
    const res = await fetch(`${BASE}?id=${encodeURIComponent(model)}`);
    if (!res.ok) return {};
    const data = (await res.json()) as ModelParams;
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

export async function saveModelParams(model: string, params: ModelParams): Promise<void> {
  const res = await fetch(BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: model, params }),
  });
  if (!res.ok) throw new Error(`save params -> ${res.status}`);
}

export function mergeModelParams<T extends Record<string, unknown>>(
  body: T,
  params: ModelParams,
): T {
  const out: Record<string, unknown> = { ...body };
  for (const [key, value] of Object.entries(params)) {
    if (key === 'model' || key === 'messages' || key === 'stream') continue;
    if (key === 'chat_template_kwargs' && typeof value === 'object' && value !== null) {
      const current =
        typeof out[key] === 'object' && out[key] !== null
          ? (out[key] as Record<string, unknown>)
          : {};
      out[key] = { ...(value as Record<string, unknown>), ...current };
      continue;
    }
    if (!(key in out)) out[key] = value;
  }
  return out as T;
}
