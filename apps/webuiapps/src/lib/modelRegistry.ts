/**
 * Stage 4 — Open WebUI-style Multi-API Model Manager + Custom Models +
 * SillyTavern-style Per-Backend Samplers & Text Completion Templates.
 *
 * Persisted per-user via `/api/models-config` (<userDataDir>/models-config.json)
 * with a synchronous localStorage mirror for instant startup.
 */

import { fetchAvailableModels, loadConfigSync, type ChatMessage } from './llmClient';
import type { LLMConfig, LLMProvider } from './llmModels';

export type ApiBackendKind =
  | 'llama.cpp'
  | 'tabbyapi'
  | 'vllm'
  | 'openai'
  | 'anthropic'
  | 'openrouter'
  | 'deepseek'
  | 'custom';

export interface ApiConnection {
  id: string;
  name: string;
  backend: ApiBackendKind;
  provider: LLMProvider;
  baseUrl: string;
  apiKey: string;
  customHeaders?: string;
  enabled: boolean;
}

export interface InstructTemplate {
  id: string;
  name: string;
  systemPrefix: string;
  systemSuffix: string;
  userPrefix: string;
  userSuffix: string;
  assistantPrefix: string;
  assistantSuffix: string;
  stopStrings: string[];
}

export const INSTRUCT_TEMPLATES: InstructTemplate[] = [
  {
    id: 'chatml',
    name: 'ChatML (Qwen / Hermes / Yi)',
    systemPrefix: '<|im_start|>system\n',
    systemSuffix: '<|im_end|>\n',
    userPrefix: '<|im_start|>user\n',
    userSuffix: '<|im_end|>\n',
    assistantPrefix: '<|im_start|>assistant\n',
    assistantSuffix: '<|im_end|>\n',
    stopStrings: ['<|im_end|>', '<|im_start|>user'],
  },
  {
    id: 'llama3',
    name: 'Llama 3 / 3.1 / 3.3',
    systemPrefix: '<|start_header_id|>system<|end_header_id|>\n\n',
    systemSuffix: '<|eot_id|>',
    userPrefix: '<|start_header_id|>user<|end_header_id|>\n\n',
    userSuffix: '<|eot_id|>',
    assistantPrefix: '<|start_header_id|>assistant<|end_header_id|>\n\n',
    assistantSuffix: '<|eot_id|>',
    stopStrings: ['<|eot_id|>', '<|start_header_id|>user'],
  },
  {
    id: 'gemma',
    name: 'Gemma 2 / 3 / 4',
    systemPrefix: '<start_of_turn>user\n[System Instructions]\n',
    systemSuffix: '\n<end_of_turn>\n',
    userPrefix: '<start_of_turn>user\n',
    userSuffix: '<end_of_turn>\n',
    assistantPrefix: '<start_of_turn>model\n',
    assistantSuffix: '<end_of_turn>\n',
    stopStrings: ['<end_of_turn>', '<start_of_turn>user'],
  },
  {
    id: 'mistral',
    name: 'Mistral / Nemo / Mixtral',
    systemPrefix: '[INST] ',
    systemSuffix: '\n\n',
    userPrefix: '[INST] ',
    userSuffix: ' [/INST]',
    assistantPrefix: '',
    assistantSuffix: '</s>',
    stopStrings: ['</s>', '[INST]'],
  },
  {
    id: 'deepseek',
    name: 'DeepSeek V3 / R1',
    systemPrefix: '',
    systemSuffix: '\n\n',
    userPrefix: '<｜User｜>',
    userSuffix: '',
    assistantPrefix: '<｜Assistant｜>',
    assistantSuffix: '<｜end▁of▁sentence｜>',
    stopStrings: ['<｜end▁of▁sentence｜>', '<｜User｜>'],
  },
  {
    id: 'alpaca',
    name: 'Alpaca / Roleplay Classic',
    systemPrefix: '### Instruction:\n',
    systemSuffix: '\n\n',
    userPrefix: '### Input:\n',
    userSuffix: '\n\n',
    assistantPrefix: '### Response:\n',
    assistantSuffix: '\n\n',
    stopStrings: ['### Input:', '### Instruction:'],
  },
  {
    id: 'raw',
    name: 'Raw Story / Novel (Name: text)',
    systemPrefix: '',
    systemSuffix: '\n\n',
    userPrefix: 'User: ',
    userSuffix: '\n',
    assistantPrefix: 'Assistant: ',
    assistantSuffix: '\n',
    stopStrings: ['\nUser:', '\nuser:'],
  },
];

export interface SamplerFieldDef {
  key: string;
  label: string;
  step: string;
  min?: number;
  max?: number;
  hint?: string;
}

const COMMON_CORE_SAMPLERS: SamplerFieldDef[] = [
  { key: 'temperature', label: 'Temperature', step: '0.05', min: 0, max: 3 },
  { key: 'top_p', label: 'Top P', step: '0.01', min: 0, max: 1 },
  { key: 'max_tokens', label: 'Max Tokens', step: '64', min: 16, max: 32768 },
];

export function getSamplersForBackend(backend: ApiBackendKind): SamplerFieldDef[] {
  if (backend === 'llama.cpp') {
    return [
      ...COMMON_CORE_SAMPLERS,
      { key: 'min_p', label: 'Min P', step: '0.01', min: 0, max: 1 },
      { key: 'top_k', label: 'Top K', step: '1', min: 0, max: 200 },
      { key: 'repeat_penalty', label: 'Repeat Penalty', step: '0.01', min: 1, max: 2 },
      {
        key: 'adaptive_target',
        label: 'Adaptive Target',
        step: '0.05',
        min: 0,
        max: 1,
        hint: 'llama.cpp adaptive-p target (replaces broken adaptive_p)',
      },
      {
        key: 'adaptive_decay',
        label: 'Adaptive Decay',
        step: '0.05',
        min: 0,
        max: 1,
        hint: 'llama.cpp adaptive-p decay rate',
      },
      { key: 'dry_multiplier', label: 'DRY Multiplier', step: '0.05', min: 0, max: 5 },
      { key: 'dry_base', label: 'DRY Base', step: '0.05', min: 1, max: 4 },
      { key: 'dry_allowed_length', label: 'DRY Allowed Len', step: '1', min: 0, max: 20 },
      { key: 'dry_penalty_last_n', label: 'DRY Last N', step: '64', min: -1, max: 8192 },
      { key: 'xtc_probability', label: 'XTC Probability', step: '0.05', min: 0, max: 1 },
      { key: 'xtc_threshold', label: 'XTC Threshold', step: '0.05', min: 0, max: 0.5 },
      { key: 'reasoning_budget', label: 'Reasoning Budget', step: '128', min: -1, max: 16384 },
    ];
  }
  if (backend === 'tabbyapi') {
    return [
      ...COMMON_CORE_SAMPLERS,
      { key: 'min_p', label: 'Min P', step: '0.01', min: 0, max: 1 },
      { key: 'top_k', label: 'Top K', step: '1', min: 0, max: 200 },
      { key: 'repetition_penalty', label: 'Repetition Penalty', step: '0.01', min: 1, max: 2 },
      { key: 'smoothing_factor', label: 'Quadratic Smoothing', step: '0.05', min: 0, max: 2 },
      { key: 'dry_multiplier', label: 'DRY Multiplier', step: '0.05', min: 0, max: 5 },
      { key: 'dry_base', label: 'DRY Base', step: '0.05', min: 1, max: 4 },
      { key: 'dry_allowed_length', label: 'DRY Allowed Len', step: '1', min: 0, max: 20 },
      { key: 'xtc_probability', label: 'XTC Probability', step: '0.05', min: 0, max: 1 },
      { key: 'xtc_threshold', label: 'XTC Threshold', step: '0.05', min: 0, max: 0.5 },
    ];
  }
  if (backend === 'vllm') {
    return [
      ...COMMON_CORE_SAMPLERS,
      { key: 'min_p', label: 'Min P', step: '0.01', min: 0, max: 1 },
      { key: 'top_k', label: 'Top K', step: '1', min: -1, max: 200 },
      { key: 'repetition_penalty', label: 'Repetition Penalty', step: '0.01', min: 1, max: 2 },
      { key: 'presence_penalty', label: 'Presence Penalty', step: '0.05', min: -2, max: 2 },
      { key: 'frequency_penalty', label: 'Frequency Penalty', step: '0.05', min: -2, max: 2 },
    ];
  }
  if (backend === 'anthropic') {
    return [...COMMON_CORE_SAMPLERS, { key: 'top_k', label: 'Top K', step: '1', min: 0, max: 200 }];
  }
  return [
    ...COMMON_CORE_SAMPLERS,
    { key: 'presence_penalty', label: 'Presence Penalty', step: '0.05', min: -2, max: 2 },
    { key: 'frequency_penalty', label: 'Frequency Penalty', step: '0.05', min: -2, max: 2 },
  ];
}

export function sanitizeSamplersForBackend(
  samplers: Record<string, number | string> | undefined,
  backend: ApiBackendKind,
): Record<string, number | string> {
  if (!samplers) return {};
  const allowed = new Set(getSamplersForBackend(backend).map((f) => f.key));
  const out: Record<string, number | string> = {};
  for (const [k, v] of Object.entries(samplers)) {
    // Auto-migrate legacy broken `adaptive_p` -> `adaptive_target` on llama.cpp
    if (k === 'adaptive_p' && backend === 'llama.cpp') {
      if (out.adaptive_target === undefined) out.adaptive_target = v;
      continue;
    }
    if (allowed.has(k)) {
      out[k] = v;
    }
  }
  return out;
}

export interface CustomModelPreset {
  id: string;
  name: string;
  description?: string;
  connectionId: string;
  baseModelId: string;
  systemPrompt?: string;
  completionMode: 'chat' | 'text';
  instructTemplateId?: string;
  stopStrings?: string[];
  samplers: Record<string, number | string>;
  createdAt: number;
  updatedAt: number;
}

export type ActiveModelSelection =
  | { kind: 'custom'; customModelId: string }
  | { kind: 'raw'; connectionId: string; modelId: string };

export interface ModelsRegistryData {
  version: 1;
  connections: ApiConnection[];
  customModels: CustomModelPreset[];
  activeSelection: ActiveModelSelection | null;
}

export interface DiscoveredModelEntry {
  connectionId: string;
  connectionName: string;
  backend: ApiBackendKind;
  provider: LLMProvider;
  modelId: string;
}

export interface ConnectionDiscoveryResult {
  connectionId: string;
  models: DiscoveredModelEntry[];
  error?: string;
}

const STORAGE_KEY = 'openroom-models-registry-v1';
const API_URL = '/api/models-config';
export const MODELS_REGISTRY_CHANGED_EVENT = 'openroom-models-registry-changed';

export function backendToProvider(backend: ApiBackendKind): LLMProvider {
  if (backend === 'anthropic') return 'anthropic';
  if (backend === 'deepseek') return 'deepseek';
  if (backend === 'openrouter') return 'openrouter';
  if (backend === 'llama.cpp') return 'llama.cpp';
  return 'openai';
}

export function providerToBackend(provider: LLMProvider, baseUrl = ''): ApiBackendKind {
  if (provider === 'anthropic') return 'anthropic';
  if (provider === 'deepseek') return 'deepseek';
  if (provider === 'openrouter') return 'openrouter';
  if (provider === 'llama.cpp') return 'llama.cpp';
  if (/5000|tabby/i.test(baseUrl)) return 'tabbyapi';
  if (/8000|vllm/i.test(baseUrl)) return 'vllm';
  if (/localhost|127\.0\.0\.1|8888|8080/i.test(baseUrl)) return 'llama.cpp';
  return 'openai';
}

function defaultRegistryFromLegacy(): ModelsRegistryData {
  const legacy = loadConfigSync();
  if (legacy && legacy.baseUrl?.trim()) {
    const connId = 'conn-default';
    const backend = providerToBackend(legacy.provider, legacy.baseUrl);
    return {
      version: 1,
      connections: [
        {
          id: connId,
          name:
            backend === 'llama.cpp'
              ? 'Local Router / llama.cpp'
              : `${legacy.provider.toUpperCase()} API`,
          backend,
          provider: legacy.provider,
          baseUrl: legacy.baseUrl,
          apiKey: legacy.apiKey || '',
          customHeaders: legacy.customHeaders,
          enabled: true,
        },
      ],
      customModels: [],
      activeSelection: legacy.model
        ? { kind: 'raw', connectionId: connId, modelId: legacy.model }
        : null,
    };
  }
  return {
    version: 1,
    connections: [],
    customModels: [],
    activeSelection: null,
  };
}

export function loadModelsRegistrySync(): ModelsRegistryData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ModelsRegistryData>;
      if (parsed && Array.isArray(parsed.connections) && Array.isArray(parsed.customModels)) {
        return {
          version: 1,
          connections: parsed.connections,
          customModels: parsed.customModels,
          activeSelection: parsed.activeSelection ?? null,
        };
      }
    }
  } catch {
    // ignore
  }
  return defaultRegistryFromLegacy();
}

export async function loadModelsRegistry(): Promise<ModelsRegistryData> {
  try {
    const res = await fetch(API_URL);
    if (res.ok) {
      const parsed = (await res.json()) as Partial<ModelsRegistryData>;
      if (parsed && Array.isArray(parsed.connections) && Array.isArray(parsed.customModels)) {
        const normalized: ModelsRegistryData = {
          version: 1,
          connections: parsed.connections,
          customModels: parsed.customModels,
          activeSelection: parsed.activeSelection ?? null,
        };
        if (normalized.connections.length === 0) {
          const fallback = defaultRegistryFromLegacy();
          if (fallback.connections.length > 0) return fallback;
        }
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
        } catch {
          // ignore
        }
        return normalized;
      }
    }
  } catch {
    // offline/test
  }
  return loadModelsRegistrySync();
}

export async function saveModelsRegistry(data: ModelsRegistryData): Promise<void> {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // ignore
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(MODELS_REGISTRY_CHANGED_EVENT, { detail: data }));
  }
  try {
    await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
  } catch {
    // ignore
  }
}

export async function discoverModelsForConnection(
  conn: ApiConnection,
): Promise<ConnectionDiscoveryResult> {
  if (!conn.enabled || !conn.baseUrl.trim()) {
    return { connectionId: conn.id, models: [] };
  }
  try {
    const ids = await fetchAvailableModels({
      provider: conn.provider,
      baseUrl: conn.baseUrl,
      apiKey: conn.apiKey,
      model: '',
      customHeaders: conn.customHeaders,
    });
    return {
      connectionId: conn.id,
      models: ids.map((modelId) => ({
        connectionId: conn.id,
        connectionName: conn.name,
        backend: conn.backend,
        provider: conn.provider,
        modelId,
      })),
    };
  } catch (err) {
    return {
      connectionId: conn.id,
      models: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function discoverAllModels(
  connections: ApiConnection[],
): Promise<{ models: DiscoveredModelEntry[]; errors: Record<string, string> }> {
  const results = await Promise.all(
    connections.filter((c) => c.enabled).map((c) => discoverModelsForConnection(c)),
  );
  const models: DiscoveredModelEntry[] = [];
  const errors: Record<string, string> = {};
  for (const r of results) {
    models.push(...r.models);
    if (r.error) errors[r.connectionId] = r.error;
  }
  return { models, errors };
}

/**
 * Lightweight, read-only query to llama-swap's /running endpoint to see which models
 * are currently loaded in VRAM. Never triggers a model load and fails silently when
 * llama-swap is not in use.
 */
export async function fetchLoadedModelIds(): Promise<Set<string>> {
  const loaded = new Set<string>();
  try {
    const res = await fetch('/api/llamaswap/running', { cache: 'no-store' });
    if (!res.ok) return loaded;
    const data = (await res.json()) as {
      running?: Array<{ model?: string; state?: string }>;
    };
    if (Array.isArray(data?.running)) {
      for (const item of data.running) {
        if (item?.model && (!item.state || item.state === 'ready' || item.state === 'running')) {
          loaded.add(item.model);
        }
      }
    }
  } catch {
    // llama-swap not running or unreachable — safe no-op
  }
  return loaded;
}

export interface ResolvedActiveModel {
  displayName: string;
  config: LLMConfig;
  backend: ApiBackendKind;
  customModel?: CustomModelPreset;
  samplers: Record<string, number | string>;
  systemPrompt?: string;
  completionMode: 'chat' | 'text';
  instructTemplate?: InstructTemplate;
  stopStrings?: string[];
}

export function resolveActiveModel(
  registry: ModelsRegistryData,
  fallbackConfig: LLMConfig | null,
): ResolvedActiveModel | null {
  const sel = registry.activeSelection;
  if (sel?.kind === 'custom') {
    const custom = registry.customModels.find((m) => m.id === sel.customModelId);
    const conn = custom ? registry.connections.find((c) => c.id === custom.connectionId) : null;
    if (custom && conn) {
      const tpl =
        INSTRUCT_TEMPLATES.find((t) => t.id === (custom.instructTemplateId || 'chatml')) ??
        INSTRUCT_TEMPLATES[0];
      return {
        displayName: custom.name,
        config: {
          provider: conn.provider,
          apiKey: conn.apiKey,
          baseUrl: conn.baseUrl,
          model: custom.baseModelId,
          ...(conn.customHeaders?.trim() ? { customHeaders: conn.customHeaders } : {}),
        },
        backend: conn.backend,
        customModel: custom,
        samplers: sanitizeSamplersForBackend(custom.samplers, conn.backend),
        systemPrompt: custom.systemPrompt?.trim() || undefined,
        completionMode: custom.completionMode || 'chat',
        instructTemplate: custom.completionMode === 'text' ? tpl : undefined,
        stopStrings:
          custom.stopStrings && custom.stopStrings.length > 0
            ? custom.stopStrings
            : custom.completionMode === 'text'
              ? tpl.stopStrings
              : undefined,
      };
    }
  }
  if (sel?.kind === 'raw') {
    const conn = registry.connections.find((c) => c.id === sel.connectionId);
    if (conn) {
      return {
        displayName: sel.modelId,
        config: {
          provider: conn.provider,
          apiKey: conn.apiKey,
          baseUrl: conn.baseUrl,
          model: sel.modelId,
          ...(conn.customHeaders?.trim() ? { customHeaders: conn.customHeaders } : {}),
        },
        backend: conn.backend,
        samplers: {},
        completionMode: 'chat',
      };
    }
  }
  if (fallbackConfig) {
    return {
      displayName: fallbackConfig.model || 'No model',
      config: fallbackConfig,
      backend: providerToBackend(fallbackConfig.provider, fallbackConfig.baseUrl),
      samplers: {},
      completionMode: 'chat',
    };
  }
  return null;
}

export function formatTextCompletionPrompt(
  messages: ChatMessage[],
  template: InstructTemplate,
): string {
  const parts: string[] = [];
  for (const m of messages) {
    if (!m.content) continue;
    if (m.role === 'system') {
      parts.push(`${template.systemPrefix}${m.content}${template.systemSuffix}`);
    } else if (m.role === 'user') {
      parts.push(`${template.userPrefix}${m.content}${template.userSuffix}`);
    } else if (m.role === 'assistant') {
      parts.push(`${template.assistantPrefix}${m.content}${template.assistantSuffix}`);
    }
  }
  parts.push(template.assistantPrefix);
  return parts.join('');
}
