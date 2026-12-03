import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { initVibeApp, AppLifecycle } from '@gui/vibe-container';
import { reportAction, reportLifecycle, useAgentActionListener, fetchVibeInfo } from '@/lib';
import {
  fetchHealth,
  fetchModels,
  fetchRunning,
  fetchActivity,
  fetchLogsSnapshot,
  fetchConfigModel,
  saveConfigModel,
  loadModel,
  unloadModel,
  unloadAll,
  restartModel,
  cancelInflight,
  streamEvents,
  type RouterModel,
  type RunningModel,
  type ActivityRow,
  type InflightRequest,
} from '@/lib/backend/llamaswapClient';
import { loadModelParams, saveModelParams } from '@/lib/backend/modelParams';
import { updateSelectedModel } from '@/lib/llmClient';
import { APP_ID, ActionTypes } from './actions/constants';
import './i18n';
import {
  Server,
  List,
  RefreshCw,
  Play,
  Square,
  RotateCw,
  X,
  ScrollText,
  Activity,
  Network,
  FileText,
  SlidersHorizontal,
} from 'lucide-react';
import styles from './index.module.scss';

type Tab = 'logs' | 'activity' | 'inflight' | 'config' | 'params';

const TABS: Array<{ id: Tab; icon: React.ReactNode }> = [
  { id: 'logs', icon: <ScrollText size={12} /> },
  { id: 'activity', icon: <Activity size={12} /> },
  { id: 'inflight', icon: <Network size={12} /> },
  { id: 'config', icon: <FileText size={12} /> },
  { id: 'params', icon: <SlidersHorizontal size={12} /> },
];

function stateOf(model: RouterModel, running: RunningModel[]): string {
  const run = running.find((r) => r.model === model.id);
  if (run) return run.state;
  const value = model.status?.value;
  return !value || value === 'unloaded' ? 'stopped' : value;
}

function isLoaded(state: string): boolean {
  return state === 'ready' || state === 'starting' || state === 'stopping';
}

const Backend: React.FC = () => {
  const { t } = useTranslation('backend');

  const [models, setModels] = useState<RouterModel[]>([]);
  const [running, setRunning] = useState<RunningModel[]>([]);
  const [health, setHealth] = useState('unknown');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>('logs');
  const [logs, setLogs] = useState('');
  const [activity, setActivity] = useState<ActivityRow[]>([]);
  const [inflight, setInflight] = useState<InflightRequest[]>([]);
  const [configEntry, setConfigEntry] = useState('');
  const [configPath, setConfigPath] = useState('');
  const [paramsText, setParamsText] = useState('{}');
  const [filter, setFilter] = useState('');
  const [listOpen, setListOpen] = useState(() =>
    typeof window === 'undefined' ? true : window.innerWidth > 700,
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [h, m, r] = await Promise.all([fetchHealth(), fetchModels(), fetchRunning()]);
      setHealth(h);
      setModels(m);
      setRunning(r);
    } catch (err) {
      setError(String(err));
    }
  }, []);

  const select = useCallback((id: string) => {
    setSelectedId(id);
    setActiveTab('logs');
    reportAction(APP_ID, ActionTypes.SELECT_MODEL, { modelId: id });
  }, []);

  const toggle = useCallback(
    async (id: string, state: string) => {
      setBusy(id);
      setError(null);
      try {
        if (isLoaded(state)) {
          reportAction(APP_ID, ActionTypes.UNLOAD_MODEL, { modelId: id });
          await unloadModel(id);
        } else {
          reportAction(APP_ID, ActionTypes.LOAD_MODEL, { modelId: id });
          await loadModel(id);
          await updateSelectedModel(id);
        }
        await refresh();
      } catch (err) {
        setError(`${t('loadFailed')}: ${String(err)}`);
      } finally {
        setBusy(null);
      }
    },
    [refresh, t],
  );

  const handleRestart = useCallback(
    async (id: string) => {
      setBusy(id);
      setError(null);
      try {
        reportAction(APP_ID, ActionTypes.RESTART_MODEL, { modelId: id });
        await restartModel(id);
        await updateSelectedModel(id);
        await refresh();
      } catch (err) {
        setError(`${t('loadFailed')}: ${String(err)}`);
      } finally {
        setBusy(null);
      }
    },
    [refresh, t],
  );

  const handleUnloadAll = useCallback(async () => {
    setError(null);
    try {
      reportAction(APP_ID, ActionTypes.UNLOAD_ALL, {});
      await unloadAll();
      await refresh();
    } catch (err) {
      setError(String(err));
    }
  }, [refresh]);

  const handleCancel = useCallback(async (id: string) => {
    reportAction(APP_ID, ActionTypes.CANCEL_INFLIGHT, { requestId: id });
    try {
      await cancelInflight(id);
      setInflight((prev) => prev.filter((r) => r.id !== id));
    } catch (err) {
      setError(String(err));
    }
  }, []);

  const handleSaveConfig = useCallback(async () => {
    if (!selectedId) return;
    setBusy(selectedId);
    setError(null);
    try {
      reportAction(APP_ID, ActionTypes.WRITE_CONFIG_ENTRY, {
        modelId: selectedId,
        entryText: configEntry,
      });
      await saveConfigModel(selectedId, configEntry);
    } catch (err) {
      setError(`${t('saveFailed')}: ${String(err)}`);
    } finally {
      setBusy(null);
    }
  }, [configEntry, selectedId, t]);

  const handleSaveParams = useCallback(async () => {
    if (!selectedId) return;
    setBusy(selectedId);
    setError(null);
    try {
      const parsed = JSON.parse(paramsText) as Record<string, unknown>;
      reportAction(APP_ID, ActionTypes.SET_MODEL_PARAMS, {
        modelId: selectedId,
        params: paramsText,
      });
      await saveModelParams(selectedId, parsed);
    } catch (err) {
      setError(`${t('saveFailed')}: ${String(err)}`);
    } finally {
      setBusy(null);
    }
  }, [paramsText, selectedId, t]);

  useEffect(() => {
    const init = async () => {
      try {
        reportLifecycle(AppLifecycle.LOADING);
        const manager = await initVibeApp({
          id: APP_ID,
          url: window.location.href,
          type: 'page',
          name: 'Backend',
          windowStyle: { width: 1100, height: 720 },
        });
        manager.handshake({
          id: APP_ID,
          url: window.location.href,
          type: 'page',
          name: 'Backend',
          windowStyle: { width: 1100, height: 720 },
        });
        reportLifecycle(AppLifecycle.DOM_READY);
        await fetchVibeInfo();
        const i18nModule = await import('./i18n');
        i18nModule.default.changeLanguage('en');
        await refresh();
        reportLifecycle(AppLifecycle.LOADED);
        manager.ready();
      } catch (err) {
        reportLifecycle(AppLifecycle.ERROR, String(err));
      }
    };

    init();

    return () => {
      reportLifecycle(AppLifecycle.UNLOADING);
      reportLifecycle(AppLifecycle.DESTROYED);
    };
  }, [refresh]);

  useEffect(() => {
    const timer = setInterval(refresh, 3000);
    return () => clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    const stop = streamEvents({
      onEvent: (event) => {
        if (event.type === 'inflightSnapshot') {
          setInflight(event.requests);
        } else if (event.type === 'inflightUpsert') {
          setInflight((prev) => [...prev.filter((r) => r.id !== event.request.id), event.request]);
        } else if (event.type === 'inflightRemove') {
          setInflight((prev) => prev.filter((r) => r.id !== event.id));
        } else if (event.type === 'modelStatus') {
          void refresh();
        }
      },
    });
    return stop;
  }, [refresh]);

  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    const load = async () => {
      setError(null);
      try {
        if (activeTab === 'logs') {
          const text = await fetchLogsSnapshot(selectedId);
          if (!cancelled) setLogs(text);
        } else if (activeTab === 'activity') {
          const page = await fetchActivity({ model: selectedId, limit: 50 });
          if (!cancelled) setActivity(page.data);
        } else if (activeTab === 'config') {
          const info = await fetchConfigModel(selectedId);
          if (!cancelled) {
            setConfigEntry(info.entryText);
            setConfigPath(info.path);
          }
        } else if (activeTab === 'params') {
          const params = await loadModelParams(selectedId);
          if (!cancelled) setParamsText(JSON.stringify(params, null, 2));
        }
      } catch (err) {
        if (!cancelled) setError(String(err));
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [selectedId, activeTab]);

  useAgentActionListener(APP_ID, async (action) => {
    const params = action.params ?? {};
    switch (action.action_type) {
      case ActionTypes.LOAD_MODEL: {
        if (!params.modelId) return 'error: missing modelId';
        await loadModel(params.modelId);
        await updateSelectedModel(params.modelId);
        await refresh();
        return `loaded ${params.modelId}`;
      }
      case ActionTypes.UNLOAD_MODEL: {
        if (!params.modelId) return 'error: missing modelId';
        await unloadModel(params.modelId);
        await refresh();
        return `unloaded ${params.modelId}`;
      }
      case ActionTypes.UNLOAD_ALL: {
        await unloadAll();
        await refresh();
        return 'unloaded all';
      }
      case ActionTypes.RESTART_MODEL: {
        if (!params.modelId) return 'error: missing modelId';
        await restartModel(params.modelId);
        await updateSelectedModel(params.modelId);
        await refresh();
        return `restarted ${params.modelId}`;
      }
      case ActionTypes.REFRESH_MODELS: {
        await refresh();
        const fresh = await fetchModels();
        return `models ${fresh.length}`;
      }
      case ActionTypes.SELECT_MODEL: {
        if (!params.modelId) return 'error: missing modelId';
        setSelectedId(params.modelId);
        setActiveTab('logs');
        return `selected ${params.modelId}`;
      }
      case ActionTypes.CANCEL_INFLIGHT: {
        if (!params.requestId) return 'error: missing requestId';
        const result = await cancelInflight(params.requestId);
        setInflight((prev) => prev.filter((r) => r.id !== params.requestId));
        return result;
      }
      case ActionTypes.GET_MODEL_PARAMS: {
        if (!params.modelId) return 'error: missing modelId';
        const stored = await loadModelParams(params.modelId);
        return JSON.stringify(stored);
      }
      case ActionTypes.SET_MODEL_PARAMS: {
        if (!params.modelId) return 'error: missing modelId';
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(params.params ?? '{}') as Record<string, unknown>;
        } catch {
          return 'error: invalid params JSON';
        }
        await saveModelParams(params.modelId, parsed);
        return `saved params ${params.modelId}`;
      }
      case ActionTypes.READ_CONFIG_ENTRY: {
        if (!params.modelId) return 'error: missing modelId';
        const info = await fetchConfigModel(params.modelId);
        return info.entryText;
      }
      case ActionTypes.WRITE_CONFIG_ENTRY: {
        if (!params.modelId) return 'error: missing modelId';
        await saveConfigModel(params.modelId, params.entryText ?? '');
        return `saved config ${params.modelId}`;
      }
      default:
        return `error: unknown action ${action.action_type}`;
    }
  });

  const filtered = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return needle ? models.filter((m) => m.id.toLowerCase().includes(needle)) : models;
  }, [filter, models]);

  const loadedCount = running.length;
  const modelInflight = inflight.filter((r) => r.model === selectedId);

  return (
    <div className={styles.backend} data-testid="backend-app">
      <header className={styles.header}>
        <div className={styles.title}>
          <Server size={16} />
          {t('title')}
        </div>
        <div className={`${styles.status} ${health === 'OK' ? styles.up : styles.down}`}>
          <span className={styles.dot} />
          {health === 'OK' ? t('routerUp') : t('routerDown')}
        </div>
        <div className={styles.counts}>
          {t('loaded')} {loadedCount} / {t('total')} {models.length}
        </div>
        <button
          type="button"
          className={styles.iconBtn}
          onClick={() => setListOpen((v) => !v)}
          title={listOpen ? 'Hide model list' : 'Show model list'}
          data-testid="backend-models-toggle"
        >
          <List size={14} />
        </button>
        <button
          type="button"
          className={styles.iconBtn}
          onClick={() => {
            reportAction(APP_ID, ActionTypes.REFRESH_MODELS, {});
            void refresh();
          }}
          title={t('refresh')}
        >
          <RefreshCw size={14} />
        </button>
        <button type="button" className={styles.btn} onClick={() => void handleUnloadAll()}>
          {t('unloadAll')}
        </button>
      </header>

      {error && <div className={styles.error}>{error}</div>}

      <div className={`${styles.body} ${listOpen ? styles.listOpen : ''}`}>
        <aside className={styles.listPane} style={{ display: listOpen ? undefined : 'none' }}>
          <input
            className={styles.filter}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t('filter')}
          />
          <div className={styles.list}>
            {filtered.map((model) => {
              const state = stateOf(model, running);
              const loaded = isLoaded(state);
              return (
                <div
                  key={model.id}
                  className={`${styles.row} ${selectedId === model.id ? styles.selected : ''}`}
                  onClick={() => select(model.id)}
                >
                  <span className={`${styles.stateDot} ${styles[state]}`} />
                  <span className={styles.modelId}>{model.id}</span>
                  <span className={styles.stateText}>{t(state)}</span>
                  <button
                    type="button"
                    className={styles.smallBtn}
                    disabled={busy === model.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      void toggle(model.id, state);
                    }}
                  >
                    {loaded ? <Square size={11} /> : <Play size={11} />}
                  </button>
                </div>
              );
            })}
          </div>
        </aside>

        <section className={styles.detailPane}>
          {!selectedId ? (
            <div className={styles.empty}>{t('noModel')}</div>
          ) : (
            <>
              <div className={styles.detailHeader}>
                <div className={styles.detailTitle}>{selectedId}</div>
                <button
                  type="button"
                  className={styles.btn}
                  disabled={busy === selectedId}
                  onClick={() => void handleRestart(selectedId)}
                >
                  <RotateCw size={12} />
                  {t('restart')}
                </button>
              </div>

              <nav className={styles.tabs}>
                {TABS.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    className={`${styles.tab} ${activeTab === tab.id ? styles.active : ''}`}
                    onClick={() => setActiveTab(tab.id)}
                  >
                    {tab.icon}
                    {t(tab.id)}
                  </button>
                ))}
              </nav>

              <div className={styles.tabBody}>
                {activeTab === 'logs' && <pre className={styles.logs}>{logs || t('empty')}</pre>}

                {activeTab === 'activity' &&
                  (activity.length ? (
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th>id</th>
                          <th>time</th>
                          <th>path</th>
                          <th>status</th>
                          <th>ms</th>
                          <th>tok/s</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activity.map((row) => (
                          <tr key={row.id}>
                            <td>{row.id}</td>
                            <td>{row.timestamp}</td>
                            <td>{row.req_path}</td>
                            <td>{row.resp_status_code}</td>
                            <td>{row.duration_ms}</td>
                            <td>{row.tokens?.tokens_per_second?.toFixed(1) ?? '-'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <div className={styles.empty}>{t('empty')}</div>
                  ))}

                {activeTab === 'inflight' &&
                  (modelInflight.length ? (
                    <div>
                      {modelInflight.map((req) => (
                        <div key={req.id} className={styles.inflightRow}>
                          <span className={styles.inflightPath}>
                            {req.method} {req.req_path}
                          </span>
                          <span>{req.elapsed_ms}ms</span>
                          <button
                            type="button"
                            className={styles.smallBtn}
                            onClick={() => void handleCancel(req.id)}
                          >
                            <X size={11} />
                            {t('cancel')}
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className={styles.empty}>{t('empty')}</div>
                  ))}

                {activeTab === 'config' && (
                  <>
                    <div className={styles.path}>{configPath}</div>
                    <textarea
                      className={styles.textarea}
                      value={configEntry}
                      onChange={(e) => setConfigEntry(e.target.value)}
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className={styles.btn}
                      disabled={busy === selectedId}
                      onClick={() => void handleSaveConfig()}
                    >
                      {t('save')}
                    </button>
                  </>
                )}

                {activeTab === 'params' && (
                  <>
                    <textarea
                      className={styles.textarea}
                      value={paramsText}
                      onChange={(e) => setParamsText(e.target.value)}
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className={styles.btn}
                      disabled={busy === selectedId}
                      onClick={() => void handleSaveParams()}
                    >
                      {t('save')}
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
};

export default Backend;
