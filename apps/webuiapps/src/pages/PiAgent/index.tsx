import React, { useEffect, useRef, useState } from 'react';
import { Eraser } from 'lucide-react';
import { getSessionPath } from '@/lib/sessionPath';
import { activeChatKey } from '@/lib/chatStore';
import styles from './index.module.scss';

type LineKind = 'tool' | 'text' | 'thinking' | 'event' | 'error';

interface LogLine {
  id: number;
  kind: LineKind;
  text: string;
}

const KIND_LABEL: Record<LineKind, string> = {
  tool: 'tool',
  text: 'pi',
  thinking: 'think',
  event: 'run',
  error: 'err',
};

const PiAgent: React.FC = () => {
  const [lines, setLines] = useState<LogLine[]>([]);
  const [status, setStatus] = useState<'idle' | 'working' | 'offline'>('idle');
  const [chatId, setChatId] = useState('');
  const seqRef = useRef(0);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sessionPath = getSessionPath();
    let id = '';
    try {
      id = localStorage.getItem(activeChatKey(sessionPath)) || '';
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
      `/api/pi/events?chatId=${encodeURIComponent(id)}&sessionPath=${encodeURIComponent(sessionPath)}`,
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
  }, []);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  return (
    <div className={styles.app} data-testid="pi-agent-app">
      <div className={styles.bar}>
        <span className={`${styles.dot} ${styles[status]}`} />
        <span className={styles.status}>{status}</span>
        <span className={styles.chatId}>{chatId || 'no active chat'}</span>
        <button
          type="button"
          className={styles.clearBtn}
          onClick={() => setLines([])}
          data-testid="pi-log-clear"
        >
          <Eraser size={12} /> Clear
        </button>
      </div>
      <div className={styles.log} ref={logRef} data-testid="pi-log">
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
    </div>
  );
};

export default PiAgent;
