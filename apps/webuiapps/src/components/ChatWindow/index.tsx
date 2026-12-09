import React, { useCallback, useRef, useState } from 'react';
import ChatPanel from '@/components/ChatPanel';
import styles from './index.module.scss';

export interface ChatWindowGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ChatWindowProps extends ChatWindowGeometry {
  chatId: string;
  title?: string;
  zIndex: number;
  onClose: () => void;
  onFocus: () => void;
  onGeometryChange: (geometry: ChatWindowGeometry) => void;
}

const MIN_WIDTH = 340;
const MIN_HEIGHT = 280;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const ChatWindow: React.FC<ChatWindowProps> = ({
  chatId,
  title,
  zIndex,
  x,
  y,
  width,
  height,
  onClose,
  onFocus,
  onGeometryChange,
}) => {
  const [geometry, setGeometry] = useState<ChatWindowGeometry>({ x, y, width, height });
  const dragRef = useRef<{
    mode: 'move' | 'resize';
    startX: number;
    startY: number;
    base: ChatWindowGeometry;
  } | null>(null);

  const beginDrag = useCallback(
    (mode: 'move' | 'resize') => (event: React.PointerEvent) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      onFocus();
      dragRef.current = {
        mode,
        startX: event.clientX,
        startY: event.clientY,
        base: geometry,
      };
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    },
    [geometry, onFocus],
  );

  const handlePointerMove = useCallback((event: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (drag.mode === 'move') {
      setGeometry({
        ...drag.base,
        x: clamp(drag.base.x + dx, 8 - drag.base.width + 120, window.innerWidth - 120),
        y: clamp(drag.base.y + dy, 0, window.innerHeight - 40),
      });
    } else {
      setGeometry({
        ...drag.base,
        width: clamp(drag.base.width + dx, MIN_WIDTH, window.innerWidth - drag.base.x - 8),
        height: clamp(drag.base.height + dy, MIN_HEIGHT, window.innerHeight - drag.base.y - 8),
      });
    }
  }, []);

  const endDrag = useCallback(
    (event: React.PointerEvent) => {
      if (!dragRef.current) return;
      dragRef.current = null;
      try {
        (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
      } catch {
        // ignore
      }
      onGeometryChange(geometry);
    },
    [geometry, onGeometryChange],
  );

  return (
    <div
      className={styles.window}
      style={{
        left: geometry.x,
        top: geometry.y,
        width: geometry.width,
        height: geometry.height,
        zIndex,
      }}
      onPointerDown={onFocus}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      data-testid="chat-window"
      data-chat-id={chatId}
    >
      <div className={styles.titleBar} onPointerDown={beginDrag('move')}>
        <span className={styles.title}>{title || 'Chat'}</span>
        <button
          type="button"
          className={styles.closeBtn}
          onClick={onClose}
          aria-label="Close chat window"
          data-testid="chat-window-close"
        >
          ×
        </button>
      </div>
      <div className={styles.body}>
        <ChatPanel pinnedChatId={chatId} windowed zIndex={zIndex + 1} />
      </div>
      <div className={styles.resizeHandle} onPointerDown={beginDrag('resize')} aria-hidden="true" />
    </div>
  );
};

export default ChatWindow;
