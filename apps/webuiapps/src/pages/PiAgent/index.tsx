import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Eraser, FileCode, RefreshCw, ScrollText } from 'lucide-react';
import { getSessionPath } from '@/lib/sessionPath';
import { activeChatKey } from '@/lib/chatStore';
import styles from './index.module.scss';

type LineKind = 'tool' | 'text' | 'thinking' | 'event' | 'error';

interface LogLine {
  id: number;
  kind: LineKind;
  text: string;
}

interface Artifact {
  name: string;
  path: string;
}

const KIND_LABEL: Record<LineKind, string> = {
  tool: 'tool',
  text: 'pi',
  thinking: 'think',
  event: 'run',
  error: 'err',
};

const ARTIFACT_DIR = 'pi/artifacts';

const PiAgent: React.FC = () => {
  const [lines, setLines] = useState<LogLine[]>([]);
  const [status, setStatus] = useState<'idle' | 'working' | 'offline'>('idle');
  const [chatId, setChatId] = useState('');
  const [sessionPath, setSessionPath] = useState('');
  const [view, setView] = useState<'log' | 'artifacts'>('log');
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const seqRef = useRef(0);
  const logRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);

  const loadArtifacts = useCallback(async (session: string) => {
    if (!session) return;
    try {
      const res = await fetch(
        `/api/session-data?path=${encodeURIComponent(`${session}/${ARTIFACT_DIR}`)}&action=list`,
      );
      if (!res.ok) return;
      const data = (await res.json()) as {
        files?: Array<{ path?: string; type?: number }>;
      };
      const files = (data.files ?? [])
        .filter((f) => (f.path ?? '').toLowerCase().endsWith('.html'))
        .map((f) => {
          const name = (f.path ?? '').split('/').pop() || '';
          return { name, path: `${session}/${ARTIFACT_DIR}/${name}` };
        });
      setArtifacts(files);
    } catch {
      // listing is best effort
    }
  }, []);

  useEffect(() => {
    const session = getSessionPath();
    setSessionPath(session);
    void loadArtifacts(session);

    let id = '';
    try {
      id = localStorage.getItem(activeChatKey(session)) || '';
    } catch {
      // storage unavailable
    }
    if (!id) {
      setStatus('offline');
      return;
    }
    setChatId(id);

    const push = (kind: LineKind, text: string) => {
      if (!text) return;
      setLines((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.kind === kind && (kind === 'text' || kind === 'thinking')) {
          return [...prev.slice(0, -1), { ...last, text: last.text + text }];
        }
        seqRef.current += 1;
        return [...prev.slice(-400), { id: seqRef.current, kind, text }];
      });
    };

    const source = new EventSource(
      `/api/pi/events?chatId=${encodeURIComponent(id)}&sessionPath=${encodeURIComponent(session)}`,
    );

    source.onmessage = (message) => {
      let event: Record<string, unknown>;
      try {
        event = JSON.parse(message.data) as Record<string, unknown>;
      } catch {
        return;
      }
      const type = event.type;
      if (type === 'hello') {
        setStatus(event.busy ? 'working' : event.exited ? 'offline' : 'idle');
        return;
      }
      if (type === 'agent_start') {
        setStatus('working');
        push('event', '— run started —');
        return;
      }
      if (type === 'agent_settled') {
        setStatus('idle');
        push('event', '— run settled —');
        void loadArtifacts(session);
        return;
      }
      if (type === 'tool_execution_start') {
        const args = JSON.stringify(event.args ?? {}).slice(0, 160);
        push('tool', `${String(event.toolName ?? 'tool')} ${args}`);
        return;
      }
      if (type === 'message_update') {
        const update = event.assistantMessageEvent as Record<string, unknown> | undefined;
        if (update?.type === 'text_delta' && typeof update.delta === 'string') {
          push('text', update.delta);
        } else if (update?.type === 'thinking_delta' && typeof update.delta === 'string') {
          push('thinking', update.delta);
        }
        return;
      }
      if (type === 'pi_error') {
        push('error', String(event.message ?? 'pi error'));
        setStatus('offline');
      }
    };
    source.onerror = () => setStatus('offline');

    return () => source.close();
  }, [loadArtifacts]);

  useEffect(() => {
    const el = logRef.current;
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [lines]);

  const handleLogScroll = useCallback(() => {
    const el = logRef.current;
    if (!el) return;
    pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  }, []);

  const artifactUrl = selected ? `/api/session-data?path=${encodeURIComponent(selected)}` : '';

  return (
    <div className={styles.app} data-testid="pi-agent-app">
      <div className={styles.bar}>
        <span className={`${styles.dot} ${styles[status]}`} />
        <span className={styles.status}>{status}</span>
        <span className={styles.chatId}>{chatId || 'no active chat'}</span>
        <button
          type="button"
          className={`${styles.tabBtn} ${view === 'log' ? styles.tabActive : ''}`}
          onClick={() => setView('log')}
          data-testid="pi-view-log"
        >
          <ScrollText size={12} /> Log
        </button>
        <button
          type="button"
          className={`${styles.tabBtn} ${view === 'artifacts' ? styles.tabActive : ''}`}
          onClick={() => setView('artifacts')}
          data-testid="pi-view-artifacts"
        >
          <FileCode size={12} /> Artifacts {artifacts.length ? `(${artifacts.length})` : ''}
        </button>
        {view === 'log' ? (
          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => setLines([])}
            aria-label="Clear log"
            data-testid="pi-log-clear"
          >
            <Eraser size={12} />
          </button>
        ) : (
          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => void loadArtifacts(sessionPath)}
            aria-label="Refresh artifacts"
            data-testid="pi-artifacts-refresh"
          >
            <RefreshCw size={12} />
          </button>
        )}
      </div>

      {view === 'log' ? (
        <div className={styles.log} ref={logRef} onScroll={handleLogScroll} data-testid="pi-log">
          {lines.length === 0 && (
            <div className={styles.empty}>
              Waiting for pi. Send a message in chat with agent mode on.
            </div>
          )}
          {lines.map((line) => (
            <div key={line.id} className={`${styles.line} ${styles[line.kind]}`}>
              <span className={styles.kind}>{KIND_LABEL[line.kind]}</span>
              <span className={styles.text}>{line.text}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className={styles.artifacts}>
          <div className={styles.artifactList} data-testid="pi-artifact-list">
            {artifacts.length === 0 && (
              <div className={styles.empty}>
                No HTML artifacts yet. Ask pi to write a report to {ARTIFACT_DIR}/.
              </div>
            )}
            {artifacts.map((artifact) => (
              <button
                key={artifact.path}
                type="button"
                className={`${styles.artifactItem} ${
                  selected === artifact.path ? styles.artifactActive : ''
                }`}
                onClick={() => setSelected(artifact.path)}
              >
                {artifact.name}
              </button>
            ))}
          </div>
          <div className={styles.artifactView}>
            {selected ? (
              <iframe
                key={selected}
                className={styles.artifactFrame}
                src={artifactUrl}
                sandbox="allow-scripts"
                title="Pi artifact"
              />
            ) : (
              <div className={styles.empty}>Select an artifact to render it.</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default PiAgent;
