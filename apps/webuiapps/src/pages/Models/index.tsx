import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Cpu,
  Plus,
  RefreshCw,
  Trash2,
  Pencil,
  Copy,
  Check,
  Sparkles,
  Plug,
  ArrowLeft,
  Sliders,
} from 'lucide-react';
import {
  MODELS_REGISTRY_CHANGED_EVENT,
  backendToProvider,
  discoverAllModels,
  discoverModelsForConnection,
  fetchLoadedModelIds,
  getSamplersForBackend,
  loadModelsRegistry,
  loadModelsRegistrySync,
  resolveActiveModel,
  saveModelsRegistry,
  type ApiBackendKind,
  type ApiConnection,
  type CustomModelPreset,
  type DiscoveredModelEntry,
  type ModelsRegistryData,
} from '@/lib/modelRegistry';
import { LLM_CONFIG_CHANGED_EVENT, loadConfigSync, saveConfig } from '@/lib/llmClient';
import { loadImageGenConfigSync } from '@/lib/imageGenClient';
import styles from './index.module.scss';

const BACKEND_DEFAULTS: Record<ApiBackendKind, { label: string; baseUrl: string }> = {
  'llama.cpp': { label: 'llama.cpp / llama-swap', baseUrl: 'http://127.0.0.1:8888/v1' },
  tabbyapi: { label: 'TabbyAPI (ExLlamaV2)', baseUrl: 'http://127.0.0.1:5000/v1' },
  vllm: { label: 'vLLM', baseUrl: 'http://127.0.0.1:8000/v1' },
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
  anthropic: { label: 'Anthropic', baseUrl: 'https://api.anthropic.com/v1' },
  openrouter: { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
  deepseek: { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1' },
  custom: { label: 'Custom OpenAI-Compatible', baseUrl: 'http://127.0.0.1:8080/v1' },
};

function uid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

const ModelsApp: React.FC = () => {
  const [registry, setRegistry] = useState<ModelsRegistryData>(() => loadModelsRegistrySync());
  const [tab, setTab] = useState<'models' | 'connections'>('models');
  const [search, setSearch] = useState('');
  const [discovered, setDiscovered] = useState<DiscoveredModelEntry[]>([]);
  const [loadedModels, setLoadedModels] = useState<Set<string>>(() => new Set());
  const [discoveryErrors, setDiscoveryErrors] = useState<Record<string, string>>({});
  const [loadingDiscovery, setLoadingDiscovery] = useState(false);

  // Connection editor state
  const [editingConn, setEditingConn] = useState<ApiConnection | null>(null);
  const [connTestStatus, setConnTestStatus] = useState<string | null>(null);

  // Custom model editor state
  const [editingCustom, setEditingCustom] = useState<CustomModelPreset | null>(null);
  const [samplerDraft, setSamplerDraft] = useState<Record<string, string>>({});

  const persist = useCallback((next: ModelsRegistryData) => {
    setRegistry(next);
    void saveModelsRegistry(next);
    const resolved = resolveActiveModel(next, loadConfigSync());
    if (resolved) {
      void saveConfig(resolved.config, loadImageGenConfigSync());
      window.dispatchEvent(new CustomEvent(LLM_CONFIG_CHANGED_EVENT, { detail: resolved.config }));
    }
  }, []);

  const refreshModels = useCallback(async (conns: ApiConnection[]) => {
    if (conns.filter((c) => c.enabled).length === 0) {
      setDiscovered([]);
      setDiscoveryErrors({});
      return;
    }
    setLoadingDiscovery(true);
    try {
      const [{ models, errors }, loaded] = await Promise.all([
        discoverAllModels(conns),
        fetchLoadedModelIds(),
      ]);
      setDiscovered(models);
      setDiscoveryErrors(errors);
      setLoadedModels(loaded);
    } finally {
      setLoadingDiscovery(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void loadModelsRegistry().then((data) => {
      if (!active) return;
      setRegistry(data);
      void refreshModels(data.connections);
    });
    const handler = (e: Event) => {
      const next = (e as CustomEvent<ModelsRegistryData>).detail;
      if (next) setRegistry(next);
    };
    window.addEventListener(MODELS_REGISTRY_CHANGED_EVENT, handler);
    return () => {
      active = false;
      window.removeEventListener(MODELS_REGISTRY_CHANGED_EVENT, handler);
    };
  }, [refreshModels]);

  const handleUseCustom = (custom: CustomModelPreset) => {
    persist({
      ...registry,
      activeSelection: { kind: 'custom', customModelId: custom.id },
    });
  };

  const handleUseRaw = (entry: DiscoveredModelEntry) => {
    persist({
      ...registry,
      activeSelection: {
        kind: 'raw',
        connectionId: entry.connectionId,
        modelId: entry.modelId,
      },
    });
  };

  const openNewCustomEditor = (seed?: { connectionId: string; baseModelId: string }) => {
    const firstConnId = seed?.connectionId || registry.connections[0]?.id || '';
    const baseModelId =
      seed?.baseModelId || discovered.find((d) => d.connectionId === firstConnId)?.modelId || '';
    const preset: CustomModelPreset = {
      id: uid('custom'),
      name: baseModelId ? `${baseModelId} Custom` : 'New Custom Model',
      description: '',
      connectionId: firstConnId,
      baseModelId,
      systemPrompt: '',
      completionMode: 'chat',
      instructTemplateId: 'chatml',
      stopStrings: [],
      samplers: { temperature: 0.8 },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    setEditingCustom(preset);
    setSamplerDraft({ temperature: '0.8' });
  };

  const openEditCustom = (preset: CustomModelPreset) => {
    setEditingCustom({ ...preset, completionMode: 'chat', samplers: { ...preset.samplers } });
    const draft: Record<string, string> = {};
    for (const [k, v] of Object.entries(preset.samplers || {})) {
      draft[k] = String(v);
    }
    setSamplerDraft(draft);
  };

  const handleCloneCustom = (preset: CustomModelPreset) => {
    const cloned: CustomModelPreset = {
      ...preset,
      id: uid('custom'),
      name: `${preset.name} (Copy)`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    persist({
      ...registry,
      customModels: [cloned, ...registry.customModels],
    });
  };

  const handleDeleteCustom = (id: string) => {
    const nextCustoms = registry.customModels.filter((m) => m.id !== id);
    const nextSelection =
      registry.activeSelection?.kind === 'custom' && registry.activeSelection.customModelId === id
        ? null
        : registry.activeSelection;
    persist({
      ...registry,
      customModels: nextCustoms,
      activeSelection: nextSelection,
    });
  };

  const handleSaveCustom = () => {
    if (!editingCustom || !editingCustom.name.trim() || !editingCustom.baseModelId.trim()) return;
    const samplers: Record<string, number | string> = {};
    for (const [k, raw] of Object.entries(samplerDraft)) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const num = Number(trimmed);
      samplers[k] = Number.isFinite(num) ? num : trimmed;
    }
    const saved: CustomModelPreset = {
      ...editingCustom,
      name: editingCustom.name.trim(),
      baseModelId: editingCustom.baseModelId.trim(),
      completionMode: 'chat',
      samplers,
      stopStrings: [],
      updatedAt: Date.now(),
    };
    const exists = registry.customModels.some((m) => m.id === saved.id);
    const nextCustoms = exists
      ? registry.customModels.map((m) => (m.id === saved.id ? saved : m))
      : [saved, ...registry.customModels];
    persist({
      ...registry,
      customModels: nextCustoms,
      activeSelection: { kind: 'custom', customModelId: saved.id },
    });
    setEditingCustom(null);
  };

  const openNewConnection = () => {
    setConnTestStatus(null);
    setEditingConn({
      id: uid('conn'),
      name: 'New API Connection',
      backend: 'llama.cpp',
      provider: 'llama.cpp',
      baseUrl: BACKEND_DEFAULTS['llama.cpp'].baseUrl,
      apiKey: '',
      customHeaders: '',
      enabled: true,
    });
  };

  const handleSaveConnection = () => {
    if (!editingConn || !editingConn.name.trim() || !editingConn.baseUrl.trim()) return;
    const saved: ApiConnection = {
      ...editingConn,
      name: editingConn.name.trim(),
      baseUrl: editingConn.baseUrl.trim(),
      provider: backendToProvider(editingConn.backend),
    };
    const exists = registry.connections.some((c) => c.id === saved.id);
    const nextConns = exists
      ? registry.connections.map((c) => (c.id === saved.id ? saved : c))
      : [...registry.connections, saved];
    persist({ ...registry, connections: nextConns });
    setEditingConn(null);
    void refreshModels(nextConns);
  };

  const handleDeleteConnection = (id: string) => {
    const nextConns = registry.connections.filter((c) => c.id !== id);
    persist({ ...registry, connections: nextConns });
    void refreshModels(nextConns);
  };

  const handleToggleConnection = (id: string) => {
    const nextConns = registry.connections.map((c) =>
      c.id === id ? { ...c, enabled: !c.enabled } : c,
    );
    persist({ ...registry, connections: nextConns });
    void refreshModels(nextConns);
  };

  const handleTestConnection = async (conn: ApiConnection) => {
    setConnTestStatus('Testing…');
    const res = await discoverModelsForConnection(conn);
    if (res.error) setConnTestStatus(`Error: ${res.error}`);
    else setConnTestStatus(`Connected — ${res.models.length} models found`);
  };

  const q = search.trim().toLowerCase();
  const filteredCustoms = useMemo(
    () =>
      registry.customModels.filter(
        (m) =>
          !q ||
          m.name.toLowerCase().includes(q) ||
          m.baseModelId.toLowerCase().includes(q) ||
          (m.description || '').toLowerCase().includes(q),
      ),
    [registry.customModels, q],
  );
  const filteredRaw = useMemo(
    () =>
      discovered.filter(
        (m) =>
          !q ||
          m.modelId.toLowerCase().includes(q) ||
          m.connectionName.toLowerCase().includes(q) ||
          m.backend.toLowerCase().includes(q),
      ),
    [discovered, q],
  );

  // --- Custom Model Editor view ---
  if (editingCustom) {
    const conn = registry.connections.find((c) => c.id === editingCustom.connectionId);
    const backend: ApiBackendKind = conn?.backend ?? 'llama.cpp';
    const samplerFields = getSamplersForBackend(backend);
    const selectedPairKey = `${editingCustom.connectionId}::${editingCustom.baseModelId}`;

    return (
      <div className={styles.app} data-testid="custom-model-editor">
        <div className={styles.topBar}>
          <button type="button" className={styles.ghostBtn} onClick={() => setEditingCustom(null)}>
            <ArrowLeft size={14} /> Back
          </button>
          <span className={styles.title}>Configure Custom Model</span>
          <button
            type="button"
            className={styles.primaryBtn}
            onClick={handleSaveCustom}
            disabled={!editingCustom.name.trim() || !editingCustom.baseModelId.trim()}
            data-testid="custom-model-save"
          >
            <Check size={14} /> Save &amp; Use
          </button>
        </div>

        <div className={styles.scrollBody}>
          <div className={styles.formGrid}>
            <label className={styles.field}>
              <span>Custom Model Name</span>
              <input
                className={styles.input}
                value={editingCustom.name}
                onChange={(e) => setEditingCustom({ ...editingCustom, name: e.target.value })}
                placeholder="e.g. Gemma Warm RP"
                data-testid="custom-model-name"
              />
            </label>
            <label className={styles.field}>
              <span>Description (optional)</span>
              <input
                className={styles.input}
                value={editingCustom.description || ''}
                onChange={(e) =>
                  setEditingCustom({ ...editingCustom, description: e.target.value })
                }
                placeholder="High temp creative preset"
              />
            </label>
            <label className={styles.field} style={{ gridColumn: '1 / -1' }}>
              <span>Base Model (API bound automatically)</span>
              {discovered.length > 0 ? (
                <select
                  className={styles.input}
                  value={selectedPairKey}
                  onChange={(e) => {
                    const [connId, ...rest] = e.target.value.split('::');
                    const modelId = rest.join('::');
                    setEditingCustom({
                      ...editingCustom,
                      connectionId: connId,
                      baseModelId: modelId,
                    });
                  }}
                  data-testid="custom-model-base"
                >
                  {!discovered.some(
                    (m) =>
                      m.connectionId === editingCustom.connectionId &&
                      m.modelId === editingCustom.baseModelId,
                  ) &&
                    editingCustom.baseModelId && (
                      <option value={selectedPairKey}>
                        {editingCustom.baseModelId} — {conn?.name || 'Saved API'} ({backend})
                      </option>
                    )}
                  {discovered.map((m) => (
                    <option
                      key={`${m.connectionId}::${m.modelId}`}
                      value={`${m.connectionId}::${m.modelId}`}
                    >
                      {m.modelId} — {m.connectionName} ({m.backend})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className={styles.input}
                  value={editingCustom.baseModelId}
                  onChange={(e) =>
                    setEditingCustom({ ...editingCustom, baseModelId: e.target.value })
                  }
                  placeholder="e.g. gemma-3-27b-it"
                  data-testid="custom-model-base"
                />
              )}
              {conn && (
                <small style={{ opacity: 0.65, marginTop: 2 }}>
                  Routed via <strong>{conn.name}</strong> ({conn.backend})
                </small>
              )}
            </label>
          </div>

          <div className={styles.sectionCard}>
            <div className={styles.sectionHeader}>
              <span>Custom Model System Prompt (optional)</span>
            </div>
            <textarea
              className={styles.textarea}
              rows={3}
              value={editingCustom.systemPrompt || ''}
              onChange={(e) => setEditingCustom({ ...editingCustom, systemPrompt: e.target.value })}
              placeholder="Extra system instructions automatically applied whenever this custom model is active…"
              data-testid="custom-model-system-prompt"
            />
          </div>

          <div className={styles.sectionCard}>
            <div className={styles.sectionHeader}>
              <span>
                <Sliders size={13} style={{ marginRight: 6, verticalAlign: '-2px' }} />
                Samplers for {BACKEND_DEFAULTS[backend].label}
              </span>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => {
                  const neutralValues: Record<string, string> = {
                    temperature: '1',
                    top_p: '1',
                    min_p: '0',
                    top_k: '0',
                    dry_multiplier: '0',
                    repeat_penalty: '1',
                    frequency_penalty: '0',
                    presence_penalty: '0',
                  };
                  const nextDraft: Record<string, string> = {};
                  for (const field of samplerFields) {
                    if (neutralValues[field.key] !== undefined) {
                      nextDraft[field.key] = neutralValues[field.key];
                    }
                  }
                  setSamplerDraft(nextDraft);
                }}
                title="Set all samplers to neutral passthrough values"
                data-testid="models-neutralize-samplers"
              >
                Neutralize
              </button>
            </div>
            <div className={styles.samplerGrid}>
              {samplerFields.map((field) => (
                <label key={field.key} className={styles.field} title={field.hint}>
                  <span>{field.label}</span>
                  <input
                    className={styles.input}
                    type="number"
                    step={field.step}
                    min={field.min}
                    max={field.max}
                    value={samplerDraft[field.key] ?? ''}
                    onChange={(e) =>
                      setSamplerDraft((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                    placeholder="default"
                    data-testid={`custom-sampler-${field.key}`}
                  />
                </label>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.app} data-testid="models-app">
      <div className={styles.topBar}>
        <div className={styles.titleGroup}>
          <Cpu size={16} />
          <span className={styles.title}>Model Manager</span>
        </div>
        <div className={styles.tabs}>
          <button
            type="button"
            className={`${styles.tabBtn} ${tab === 'models' ? styles.tabActive : ''}`}
            onClick={() => setTab('models')}
            data-testid="models-tab-models"
          >
            Models ({registry.customModels.length + discovered.length})
          </button>
          <button
            type="button"
            className={`${styles.tabBtn} ${tab === 'connections' ? styles.tabActive : ''}`}
            onClick={() => setTab('connections')}
            data-testid="models-tab-connections"
          >
            <Plug size={13} /> APIs ({registry.connections.length})
          </button>
        </div>
      </div>

      {tab === 'models' && (
        <div className={styles.scrollBody}>
          <div className={styles.toolbar}>
            <input
              className={styles.searchInput}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search custom & connected API models…"
              data-testid="models-search"
            />
            <button
              type="button"
              className={styles.ghostBtn}
              onClick={() => void refreshModels(registry.connections)}
              disabled={loadingDiscovery}
              title="Refresh models from all enabled APIs"
              data-testid="models-refresh"
            >
              <RefreshCw size={14} className={loadingDiscovery ? styles.spin : ''} />
              {loadingDiscovery ? 'Syncing…' : 'Refresh'}
            </button>
            <button
              type="button"
              className={styles.primaryBtn}
              onClick={() => openNewCustomEditor()}
              disabled={registry.connections.length === 0}
              data-testid="new-custom-model-btn"
            >
              <Plus size={14} /> Custom Model
            </button>
          </div>

          {registry.connections.length === 0 && (
            <div className={styles.emptyCard}>
              <p>No API connections configured yet.</p>
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={() => {
                  setTab('connections');
                  openNewConnection();
                }}
              >
                <Plus size={14} /> Add your first API connection
              </button>
            </div>
          )}

          {filteredCustoms.length > 0 && (
            <div className={styles.group}>
              <div className={styles.groupLabel}>
                <Sparkles size={12} /> Custom Models ({filteredCustoms.length})
              </div>
              <div className={styles.modelList}>
                {filteredCustoms.map((preset) => {
                  const isActive =
                    registry.activeSelection?.kind === 'custom' &&
                    registry.activeSelection.customModelId === preset.id;
                  const conn = registry.connections.find((c) => c.id === preset.connectionId);
                  return (
                    <div
                      key={preset.id}
                      className={`${styles.modelRow} ${isActive ? styles.modelRowActive : ''}`}
                      data-testid={`custom-model-row-${preset.id}`}
                    >
                      <div className={styles.modelInfo}>
                        <div className={styles.modelName}>
                          <span
                            style={{
                              width: 8,
                              height: 8,
                              borderRadius: '50%',
                              display: 'inline-block',
                              flexShrink: 0,
                              background: loadedModels.has(preset.baseModelId)
                                ? '#22c55e'
                                : 'rgba(148, 163, 184, 0.35)',
                              boxShadow: loadedModels.has(preset.baseModelId)
                                ? '0 0 6px rgba(34, 197, 94, 0.7)'
                                : 'none',
                            }}
                            title={
                              loadedModels.has(preset.baseModelId)
                                ? 'Model currently loaded in VRAM'
                                : 'Model not currently loaded'
                            }
                            data-testid={`model-status-dot-${preset.baseModelId}`}
                          />
                          {preset.name}
                          {conn && <span className={styles.badgeMuted}>{conn.name}</span>}
                        </div>
                        <div className={styles.modelSub}>
                          Base: {preset.baseModelId}
                          {preset.description ? ` · ${preset.description}` : ''}
                        </div>
                      </div>
                      <div className={styles.rowActions}>
                        <button
                          type="button"
                          className={isActive ? styles.activePill : styles.useBtn}
                          onClick={() => handleUseCustom(preset)}
                        >
                          {isActive ? 'Active' : 'Use'}
                        </button>
                        <button
                          type="button"
                          className={styles.iconBtn}
                          onClick={() => openEditCustom(preset)}
                          title="Edit"
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className={styles.iconBtn}
                          onClick={() => handleCloneCustom(preset)}
                          title="Clone"
                        >
                          <Copy size={13} />
                        </button>
                        <button
                          type="button"
                          className={styles.iconBtn}
                          onClick={() => handleDeleteCustom(preset.id)}
                          title="Delete"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className={styles.group}>
            <div className={styles.groupLabel}>All Connected API Models ({filteredRaw.length})</div>
            {Object.entries(discoveryErrors).map(([cid, err]) => {
              const name = registry.connections.find((c) => c.id === cid)?.name || cid;
              return (
                <div key={cid} className={styles.errorBanner}>
                  {name}: {err}
                </div>
              );
            })}
            <div className={styles.modelList}>
              {filteredRaw.map((entry) => {
                const isActive =
                  registry.activeSelection?.kind === 'raw' &&
                  registry.activeSelection.connectionId === entry.connectionId &&
                  registry.activeSelection.modelId === entry.modelId;
                return (
                  <div
                    key={`${entry.connectionId}::${entry.modelId}`}
                    className={`${styles.modelRow} ${isActive ? styles.modelRowActive : ''}`}
                    data-testid={`raw-model-row-${entry.modelId}`}
                  >
                    <div className={styles.modelInfo}>
                      <div className={styles.modelName}>
                        <span
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: '50%',
                            display: 'inline-block',
                            flexShrink: 0,
                            background: loadedModels.has(entry.modelId)
                              ? '#22c55e'
                              : 'rgba(148, 163, 184, 0.35)',
                            boxShadow: loadedModels.has(entry.modelId)
                              ? '0 0 6px rgba(34, 197, 94, 0.7)'
                              : 'none',
                          }}
                          title={
                            loadedModels.has(entry.modelId)
                              ? 'Model currently loaded in VRAM'
                              : 'Model not currently loaded'
                          }
                          data-testid={`model-status-dot-${entry.modelId}`}
                        />
                        <span>{entry.modelId}</span>
                        <span className={styles.badgeMuted}>{entry.connectionName}</span>
                        <span className={styles.badgeMuted}>{entry.backend}</span>
                      </div>
                    </div>
                    <div className={styles.rowActions}>
                      <button
                        type="button"
                        className={isActive ? styles.activePill : styles.useBtn}
                        onClick={() => handleUseRaw(entry)}
                      >
                        {isActive ? 'Active' : 'Use'}
                      </button>
                      <button
                        type="button"
                        className={styles.ghostBtn}
                        onClick={() =>
                          openNewCustomEditor({
                            connectionId: entry.connectionId,
                            baseModelId: entry.modelId,
                          })
                        }
                        title="Create Custom Model preset from this model"
                      >
                        <Sparkles size={12} /> Customize
                      </button>
                    </div>
                  </div>
                );
              })}
              {filteredRaw.length === 0 && !loadingDiscovery && registry.connections.length > 0 && (
                <div className={styles.emptyNote}>
                  No models matched. Click Refresh or check your API connections.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'connections' && (
        <div className={styles.scrollBody}>
          <div className={styles.toolbar}>
            <span className={styles.groupLabel} style={{ margin: 0 }}>
              Configured API Backends
            </span>
            <button
              type="button"
              className={styles.primaryBtn}
              onClick={openNewConnection}
              data-testid="add-api-connection-btn"
            >
              <Plus size={14} /> Add API Connection
            </button>
          </div>

          {editingConn && (
            <div className={styles.sectionCard} data-testid="api-connection-form">
              <div className={styles.sectionHeader}>
                <span>
                  {registry.connections.some((c) => c.id === editingConn.id)
                    ? 'Edit API'
                    : 'New API Connection'}
                </span>
              </div>
              <div className={styles.formGrid}>
                <label className={styles.field}>
                  <span>Connection Name</span>
                  <input
                    className={styles.input}
                    value={editingConn.name}
                    onChange={(e) => setEditingConn({ ...editingConn, name: e.target.value })}
                    placeholder="e.g. Local llama-swap"
                    data-testid="conn-name-input"
                  />
                </label>
                <label className={styles.field}>
                  <span>Backend Type</span>
                  <select
                    className={styles.input}
                    value={editingConn.backend}
                    onChange={(e) => {
                      const nextBackend = e.target.value as ApiBackendKind;
                      setEditingConn({
                        ...editingConn,
                        backend: nextBackend,
                        provider: backendToProvider(nextBackend),
                        baseUrl: BACKEND_DEFAULTS[nextBackend].baseUrl,
                      });
                    }}
                    data-testid="conn-backend-select"
                  >
                    {(Object.keys(BACKEND_DEFAULTS) as ApiBackendKind[]).map((b) => (
                      <option key={b} value={b}>
                        {BACKEND_DEFAULTS[b].label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={styles.field}>
                  <span>Base URL</span>
                  <input
                    className={styles.input}
                    value={editingConn.baseUrl}
                    onChange={(e) => setEditingConn({ ...editingConn, baseUrl: e.target.value })}
                    placeholder="http://127.0.0.1:8888/v1"
                    data-testid="conn-url-input"
                  />
                </label>
                <label className={styles.field}>
                  <span>API Key (optional for local)</span>
                  <input
                    className={styles.input}
                    type="password"
                    value={editingConn.apiKey}
                    onChange={(e) => setEditingConn({ ...editingConn, apiKey: e.target.value })}
                    placeholder="sk-..."
                    data-testid="conn-key-input"
                  />
                </label>
              </div>
              <div className={styles.formActions}>
                <button
                  type="button"
                  className={styles.ghostBtn}
                  onClick={() => void handleTestConnection(editingConn)}
                >
                  Test Connection
                </button>
                {connTestStatus && <span className={styles.statusNote}>{connTestStatus}</span>}
                <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className={styles.ghostBtn}
                    onClick={() => setEditingConn(null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    onClick={handleSaveConnection}
                    data-testid="conn-save-btn"
                  >
                    Save Connection
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className={styles.modelList}>
            {registry.connections.map((conn) => {
              const count = discovered.filter((d) => d.connectionId === conn.id).length;
              return (
                <div key={conn.id} className={styles.modelRow} data-testid={`conn-row-${conn.id}`}>
                  <div className={styles.modelInfo}>
                    <div className={styles.modelName}>
                      <span>{conn.name}</span>
                      <span className={styles.badgeMuted}>{conn.backend}</span>
                      <span className={styles.badgeAccent}>{count} models</span>
                    </div>
                    <div className={styles.modelSub}>{conn.baseUrl}</div>
                  </div>
                  <div className={styles.rowActions}>
                    <label className={styles.toggleLabel}>
                      <input
                        type="checkbox"
                        checked={conn.enabled}
                        onChange={() => handleToggleConnection(conn.id)}
                      />
                      On
                    </label>
                    <button
                      type="button"
                      className={styles.iconBtn}
                      onClick={() => {
                        setConnTestStatus(null);
                        setEditingConn({ ...conn });
                      }}
                      title="Edit"
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      className={styles.iconBtn}
                      onClick={() => handleDeleteConnection(conn.id)}
                      title="Delete"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export default ModelsApp;
