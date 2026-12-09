import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  GitBranch,
  MessageSquare,
  Download,
  Trash2,
  ExternalLink,
  RefreshCw,
  Clock,
  Cpu,
  Sliders,
  BarChart3,
  ChevronDown,
  ChevronRight,
  AppWindow,
} from 'lucide-react';
import {
  DEFAULT_COLLECTION,
  getActiveCharacter,
  loadCharacterCollection,
  loadCharacterCollectionSync,
  type CharacterCollection,
} from '@/lib/characterManager';
import {
  buildSessionPath,
  type ChatHistoryData,
  type DisplayMessage,
} from '@/lib/chatHistoryStorage';
import {
  DEFAULT_MOD_COLLECTION,
  loadModCollection,
  loadModCollectionSync,
  type ModCollection,
} from '@/lib/modManager';
import {
  deleteChatSnapshot,
  loadChatIndex,
  loadChatSnapshot,
  type ChatEntry,
} from '@/lib/chatStore';
import { closeWindow } from '@/lib/windowManager';
import { useIsMobile } from '@/lib/useIsMobile';
import styles from './index.module.scss';

interface TreeNode {
  entry: ChatEntry;
  children: TreeNode[];
  depth: number;
}

function buildBranchTree(entries: ChatEntry[]): TreeNode[] {
  const byId = new Map<string, ChatEntry>();
  for (const e of entries) byId.set(e.id, e);
  const childrenMap = new Map<string, ChatEntry[]>();
  const roots: ChatEntry[] = [];

  for (const e of entries) {
    if (e.parentChatId && byId.has(e.parentChatId) && e.parentChatId !== e.id) {
      const list = childrenMap.get(e.parentChatId) || [];
      list.push(e);
      childrenMap.set(e.parentChatId, list);
    } else {
      roots.push(e);
    }
  }

  const makeNode = (entry: ChatEntry, depth: number, visited: Set<string>): TreeNode => {
    visited.add(entry.id);
    const kids = (childrenMap.get(entry.id) || [])
      .filter((k) => !visited.has(k.id))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((k) => makeNode(k, depth + 1, visited));
    return { entry, children: kids, depth };
  };

  const visited = new Set<string>();
  return roots.sort((a, b) => b.updatedAt - a.updatedAt).map((r) => makeNode(r, 0, visited));
}

function flattenTree(nodes: TreeNode[]): TreeNode[] {
  const out: TreeNode[] = [];
  const walk = (node: TreeNode) => {
    out.push(node);
    for (const c of node.children) walk(c);
  };
  for (const n of nodes) walk(n);
  return out;
}

function estimateTokens(text?: string): number {
  if (!text) return 0;
  return Math.max(1, Math.round(text.length / 4));
}

const ChatsManagerApp: React.FC = () => {
  const [collection, setCollection] = useState<CharacterCollection>(
    () => loadCharacterCollectionSync() ?? DEFAULT_COLLECTION,
  );
  const character = getActiveCharacter(collection);
  const [modCollection, setModCollection] = useState<ModCollection | null>(() =>
    loadModCollectionSync(),
  );
  const modId = character.mod_id ?? (modCollection ?? DEFAULT_MOD_COLLECTION).activeId;
  const sessionPath = buildSessionPath(character.id, modId);

  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<ChatHistoryData | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [expandedMsgIds, setExpandedMsgIds] = useState<Record<string, boolean>>({});
  const isMobile = useIsMobile();

  useEffect(() => {
    void loadCharacterCollection()
      .then((col) => col && setCollection(col))
      .catch(() => {});
    void loadModCollection()
      .then((col) => col && setModCollection(col))
      .catch(() => {});
    const handler = (e: Event) => {
      const next = (e as CustomEvent<CharacterCollection>).detail;
      if (next) setCollection(next);
    };
    window.addEventListener('openroom-character-changed', handler);
    return () => window.removeEventListener('openroom-character-changed', handler);
  }, []);

  const refreshIndex = useCallback(async () => {
    setLoading(true);
    try {
      const list = await loadChatIndex(sessionPath);
      setEntries(list);
      setSelectedId((prev) =>
        prev && list.some((e) => e.id === prev) ? prev : (list[0]?.id ?? null),
      );
    } finally {
      setLoading(false);
    }
  }, [sessionPath]);

  useEffect(() => {
    void refreshIndex();
  }, [refreshIndex]);

  useEffect(() => {
    if (!selectedId) {
      setSnapshot(null);
      return;
    }
    let active = true;
    void loadChatSnapshot(sessionPath, selectedId).then((data) => {
      if (active) setSnapshot(data);
    });
    return () => {
      active = false;
    };
  }, [sessionPath, selectedId]);

  const flatNodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = q ? entries.filter((e) => e.title.toLowerCase().includes(q)) : entries;
    return flattenTree(buildBranchTree(filtered));
  }, [entries, search]);

  const messages = useMemo(() => snapshot?.messages ?? [], [snapshot]);

  const summary = useMemo(() => {
    let totalPrompt = 0;
    let totalCompletion = 0;
    let totalDurationMs = 0;
    let timedCount = 0;
    const models = new Set<string>();
    const turnTokens: Array<{ id: string; role: string; tokens: number; model?: string }> = [];

    for (const m of messages) {
      if (m.role === 'tool') continue;
      const comp =
        m.stats?.completionTokens ?? estimateTokens(m.content) + estimateTokens(m.reasoning);
      const prompt = m.stats?.promptTokens ?? 0;
      totalPrompt += prompt;
      totalCompletion += comp;
      if (m.stats?.durationMs) {
        totalDurationMs += m.stats.durationMs;
        timedCount += 1;
      }
      const modelName = m.stats?.modelLabel || m.stats?.modelId || m.modelId;
      if (modelName) models.add(modelName);
      turnTokens.push({
        id: m.id,
        role: m.role,
        tokens: m.stats?.totalTokens ?? prompt + comp,
        model: modelName,
      });
    }

    return {
      messageCount: messages.filter((m) => m.role !== 'tool').length,
      totalPrompt,
      totalCompletion,
      totalTokens: totalPrompt + totalCompletion,
      avgDurationMs: timedCount > 0 ? Math.round(totalDurationMs / timedCount) : 0,
      models: Array.from(models),
      turnTokens,
    };
  }, [messages]);

  const maxTurnTok = useMemo(
    () => Math.max(1, ...summary.turnTokens.map((t) => t.tokens)),
    [summary.turnTokens],
  );

  const handleOpenInChat = (chatId: string) => {
    window.dispatchEvent(new CustomEvent('openroom-select-chat', { detail: { chatId } }));
    closeWindow(25);
  };

  const handleOpenInWindow = (chatId: string) => {
    const title = entries.find((e) => e.id === chatId)?.title;
    window.dispatchEvent(
      new CustomEvent('openroom-open-chat-window', { detail: { chatId, title } }),
    );
  };

  const handleDelete = async (chatId: string) => {
    await deleteChatSnapshot(sessionPath, chatId);
    void refreshIndex();
  };

  const handleExport = () => {
    if (!snapshot || !selectedId) return;
    const entry = entries.find((e) => e.id === selectedId);
    const blob = new Blob([JSON.stringify({ entry, snapshot }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(entry?.title || 'chat').replace(/[^a-z0-9-_]+/gi, '_')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleMsg = (id: string) => setExpandedMsgIds((prev) => ({ ...prev, [id]: !prev[id] }));

  return (
    <div className={styles.app} data-testid="chats-manager-app" data-session-path={sessionPath}>
      <div className={styles.topBar}>
        <div className={styles.titleRow}>
          <GitBranch size={17} />
          <span className={styles.title}>Chat Manager — {character.character_name}</span>
        </div>
        <button
          type="button"
          className={styles.ghostBtn}
          onClick={() => void refreshIndex()}
          disabled={loading}
        >
          <RefreshCw size={13} /> Refresh
        </button>
      </div>

      <div className={styles.split}>
        {/* Left: Branch Tree */}
        <aside className={styles.treePane}>
          <input
            type="text"
            className={styles.searchInput}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search chats & branches…"
            data-testid="chats-tree-search"
          />
          <div className={styles.treeList} data-testid="chats-branch-tree">
            {flatNodes.length === 0 && (
              <div className={styles.empty}>No saved chats for {character.character_name} yet.</div>
            )}
            {flatNodes.map(({ entry, depth }) => (
              <div
                key={entry.id}
                className={`${styles.treeItem} ${
                  selectedId === entry.id ? styles.treeItemActive : ''
                }`}
                style={{ paddingLeft: `${10 + depth * 18}px` }}
                onClick={() => setSelectedId(entry.id)}
                data-testid={`tree-node-${entry.id}`}
              >
                {depth > 0 && <span className={styles.branchConnector}>└</span>}
                <div className={styles.treeItemMain}>
                  <div className={styles.treeItemTitle}>
                    {entry.parentChatId ? <GitBranch size={12} /> : <MessageSquare size={12} />}
                    <span>{entry.title}</span>
                  </div>
                  <div className={styles.treeItemMeta}>
                    {new Date(entry.updatedAt).toLocaleString()}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </aside>

        {/* Right: Telemetry & Message Inspector */}
        <main className={styles.detailPane}>
          {!selectedId || !snapshot ? (
            <div className={styles.empty}>
              Select a chat or branch on the left to inspect its tree and message stats.
            </div>
          ) : (
            <>
              <div className={styles.detailHeader}>
                <div>
                  <div className={styles.detailTitle}>
                    {entries.find((e) => e.id === selectedId)?.title || 'Chat'}
                  </div>
                  {snapshot.parentChatId && (
                    <div className={styles.detailSub}>
                      Branched from{' '}
                      {entries.find((e) => e.id === snapshot.parentChatId)?.title ||
                        snapshot.parentChatId}
                    </div>
                  )}
                </div>
                <div className={styles.detailActions}>
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    onClick={() => handleOpenInChat(selectedId)}
                    data-testid="chats-open-branch-btn"
                  >
                    <ExternalLink size={13} /> Open in Chat
                  </button>
                  {!isMobile && (
                    <button
                      type="button"
                      className={styles.ghostBtn}
                      onClick={() => handleOpenInWindow(selectedId)}
                      data-testid="chats-open-window-btn"
                    >
                      <AppWindow size={13} /> Open in window
                    </button>
                  )}
                  <button type="button" className={styles.ghostBtn} onClick={handleExport}>
                    <Download size={13} /> Export
                  </button>
                  <button
                    type="button"
                    className={styles.dangerBtn}
                    onClick={() => void handleDelete(selectedId)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              {/* KPI Strip */}
              <div className={styles.kpiRow} data-testid="chats-telemetry-kpis">
                <div className={styles.kpiCard}>
                  <span className={styles.kpiLabel}>Messages</span>
                  <span className={styles.kpiValue}>{summary.messageCount}</span>
                </div>
                <div className={styles.kpiCard}>
                  <span className={styles.kpiLabel}>Total Tokens</span>
                  <span className={styles.kpiValue}>~{summary.totalTokens.toLocaleString()}</span>
                </div>
                <div className={styles.kpiCard}>
                  <span className={styles.kpiLabel}>Avg Speed</span>
                  <span className={styles.kpiValue}>
                    {summary.avgDurationMs ? `${(summary.avgDurationMs / 1000).toFixed(1)}s` : '—'}
                  </span>
                </div>
                <div className={styles.kpiCard}>
                  <span className={styles.kpiLabel}>Models</span>
                  <span className={styles.kpiValue}>{summary.models.length || '—'}</span>
                </div>
              </div>

              {/* Token History Bar Chart */}
              {summary.turnTokens.length > 0 && (
                <div className={styles.chartCard}>
                  <div className={styles.sectionTitle}>
                    <BarChart3 size={13} /> Token History ({summary.turnTokens.length} turns)
                  </div>
                  <div className={styles.tokenBars}>
                    {summary.turnTokens.map((t, i) => (
                      <div
                        key={t.id}
                        className={`${styles.tokenBar} ${
                          t.role === 'assistant' ? styles.tokenBarAssistant : styles.tokenBarUser
                        }`}
                        style={{
                          height: `${Math.max(10, Math.round((t.tokens / maxTurnTok) * 100))}%`,
                        }}
                        title={`Turn ${i + 1} (${t.role}): ~${t.tokens} tok${t.model ? ` · ${t.model}` : ''}`}
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* Per-Message Telemetry List */}
              <div className={styles.msgList}>
                {messages
                  .filter((m) => m.role !== 'tool')
                  .map((m: DisplayMessage, idx) => {
                    const expanded = !!expandedMsgIds[m.id];
                    const modelLabel = m.stats?.modelLabel || m.stats?.modelId || m.modelId;
                    const compTok =
                      m.stats?.completionTokens ??
                      estimateTokens(m.content) + estimateTokens(m.reasoning);
                    const samplers = m.stats?.samplers;
                    const samplerEntries = samplers ? Object.entries(samplers) : [];

                    return (
                      <div
                        key={m.id}
                        className={styles.msgCard}
                        data-testid={`inspector-msg-${idx}`}
                      >
                        <button
                          type="button"
                          className={styles.msgCardHeader}
                          onClick={() => toggleMsg(m.id)}
                        >
                          <div className={styles.msgCardLeft}>
                            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                            <span
                              className={`${styles.rolePill} ${
                                m.role === 'assistant' ? styles.roleAssistant : styles.roleUser
                              }`}
                            >
                              {m.role === 'assistant'
                                ? character.character_name
                                : m.authorName || 'You'}
                            </span>
                            <span className={styles.msgPreview}>
                              {m.content.replace(/\s+/g, ' ').slice(0, 96)}
                            </span>
                          </div>
                          <div className={styles.msgMetaRow}>
                            {modelLabel && (
                              <span className={styles.metaChip}>
                                <Cpu size={11} /> {modelLabel}
                              </span>
                            )}
                            <span className={styles.metaChip}>~{compTok} tok</span>
                            {m.stats?.durationMs && (
                              <span className={styles.metaChip}>
                                <Clock size={11} /> {(m.stats.durationMs / 1000).toFixed(1)}s
                              </span>
                            )}
                          </div>
                        </button>

                        {expanded && (
                          <div className={styles.msgCardBody}>
                            <div className={styles.fullContent}>{m.content}</div>
                            {m.reasoning && (
                              <details className={styles.reasoningBox}>
                                <summary>Reasoning ({estimateTokens(m.reasoning)} tok)</summary>
                                <pre>{m.reasoning}</pre>
                              </details>
                            )}
                            {m.stats && (
                              <div className={styles.statsGrid}>
                                <div>
                                  <strong>Model:</strong> {m.stats.modelLabel || m.stats.modelId}
                                </div>
                                {m.stats.backend && (
                                  <div>
                                    <strong>Backend:</strong> {m.stats.backend} (
                                    {m.stats.completionMode || 'chat'})
                                  </div>
                                )}
                                <div>
                                  <strong>Tokens:</strong> prompt ~{m.stats.promptTokens ?? 0} ·
                                  reply ~{m.stats.completionTokens ?? compTok} · total ~
                                  {m.stats.totalTokens ?? compTok}
                                </div>
                                {m.stats.durationMs && (
                                  <div>
                                    <strong>Latency:</strong>{' '}
                                    {(m.stats.durationMs / 1000).toFixed(2)}s
                                  </div>
                                )}
                              </div>
                            )}
                            {samplerEntries.length > 0 && (
                              <div className={styles.samplerList}>
                                <span className={styles.samplerTitle}>
                                  <Sliders size={11} /> Samplers:
                                </span>
                                {samplerEntries.map(([k, v]) => (
                                  <span key={k} className={styles.samplerChip}>
                                    {k}={String(v)}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
};

export default ChatsManagerApp;
