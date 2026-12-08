import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Sparkles, X, Move, Eye, EyeOff } from 'lucide-react';
import styles from './index.module.scss';

export interface ChromaKeySettings {
  color: string; // hex e.g. '#00ff00'
  similarity: number; // 0.05..0.75
  smoothness: number; // 0.01..0.35
  spill: number; // 0..1
}

export const DEFAULT_CHROMA_KEY: ChromaKeySettings = {
  color: '#00ff00',
  similarity: 0.34,
  smoothness: 0.1,
  spill: 0.45,
};

function hexToRgbNorm(hex: string): [number, number, number] {
  const clean = (hex || '#00ff00').replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [0, 1, 0];
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

const VERT_SRC = `
attribute vec2 a_pos;
attribute vec2 a_uv;
varying vec2 v_uv;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
  v_uv = a_uv;
}
`;

const FRAG_SRC = `
precision mediump float;
uniform sampler2D u_tex;
uniform vec3 u_keyColor;
uniform float u_similarity;
uniform float u_smoothness;
uniform float u_spill;
varying vec2 v_uv;

vec2 rgbToCbCr(vec3 c) {
  float cb = -0.168736 * c.r - 0.331264 * c.g + 0.5 * c.b;
  float cr =  0.5 * c.r - 0.418688 * c.g - 0.081312 * c.b;
  return vec2(cb, cr);
}

void main() {
  vec4 tex = texture2D(u_tex, v_uv);
  vec2 chroma = rgbToCbCr(tex.rgb);
  vec2 keyChroma = rgbToCbCr(u_keyColor);
  float dist = distance(chroma, keyChroma);
  float alpha = smoothstep(u_similarity, u_similarity + max(0.001, u_smoothness), dist);

  // Spill suppression near key color edges
  float spillFactor = smoothstep(u_similarity, u_similarity + max(0.001, u_smoothness) * 2.5, dist);
  float luma = dot(tex.rgb, vec3(0.299, 0.587, 0.114));
  vec3 desat = mix(vec3(luma), tex.rgb, mix(1.0 - u_spill, 1.0, spillFactor));

  gl_FragColor = vec4(desat, tex.a * alpha);
}
`;

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

export interface ChromaKeyCanvasProps {
  src: string;
  chromaKey: ChromaKeySettings;
  className?: string;
  style?: React.CSSProperties;
  muted?: boolean;
  enabled?: boolean;
}

/**
 * Reusable real-time WebGL chroma-key renderer for MP4/WebM videos (or static images).
 * Falls back cleanly to a plain <video>/<img> if chroma keying is disabled or WebGL is unavailable.
 */
export const ChromaKeyCanvas: React.FC<ChromaKeyCanvasProps> = ({
  src,
  chromaKey,
  className,
  style,
  muted = true,
  enabled = true,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const chromaRef = useRef(chromaKey);
  chromaRef.current = chromaKey;

  const isVideo = /\.(mp4|webm|mov|ogg|m4v)(\?|#|$)/i.test(src) || src.startsWith('data:video/');

  useEffect(() => {
    if (!enabled || !src) return undefined;
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const gl = canvas.getContext('webgl', { premultipliedAlpha: false, alpha: true });
    if (!gl) return undefined;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return undefined;

    const prog = gl.createProgram();
    if (!prog) return undefined;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return undefined;
    gl.useProgram(prog);

    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    const posLoc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const uvBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 0]),
      gl.STATIC_DRAW,
    );
    const uvLoc = gl.getAttribLocation(prog, 'a_uv');
    gl.enableVertexAttribArray(uvLoc);
    gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 0, 0);

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const uKeyColor = gl.getUniformLocation(prog, 'u_keyColor');
    const uSimilarity = gl.getUniformLocation(prog, 'u_similarity');
    const uSmoothness = gl.getUniformLocation(prog, 'u_smoothness');
    const uSpill = gl.getUniformLocation(prog, 'u_spill');

    let staticImg: HTMLImageElement | null = null;
    if (!isVideo) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = src;
      staticImg = img;
    }

    let rafId = 0;
    const render = () => {
      const source = isVideo ? videoRef.current : staticImg;
      const ready = isVideo
        ? !!(source && (source as HTMLVideoElement).readyState >= 2)
        : !!(
            source &&
            (source as HTMLImageElement).complete &&
            (source as HTMLImageElement).naturalWidth > 0
          );

      if (ready && source) {
        const w = isVideo
          ? (source as HTMLVideoElement).videoWidth
          : (source as HTMLImageElement).naturalWidth;
        const h = isVideo
          ? (source as HTMLVideoElement).videoHeight
          : (source as HTMLImageElement).naturalHeight;
        if (w > 0 && h > 0 && (canvas.width !== w || canvas.height !== h)) {
          canvas.width = w;
          canvas.height = h;
          gl.viewport(0, 0, w, h);
        }
        const ck = chromaRef.current;
        const [r, g, b] = hexToRgbNorm(ck.color);
        gl.uniform3f(uKeyColor, r, g, b);
        gl.uniform1f(uSimilarity, ck.similarity);
        gl.uniform1f(uSmoothness, ck.smoothness);
        gl.uniform1f(uSpill, ck.spill);

        gl.bindTexture(gl.TEXTURE_2D, tex);
        try {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
          gl.drawArrays(gl.TRIANGLES, 0, 6);
        } catch {
          // ignore transient upload errors
        }
      }
      rafId = window.requestAnimationFrame(render);
    };
    rafId = window.requestAnimationFrame(render);

    return () => {
      window.cancelAnimationFrame(rafId);
      gl.deleteTexture(tex);
      gl.deleteBuffer(posBuf);
      gl.deleteBuffer(uvBuf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, [src, isVideo, enabled]);

  if (!enabled) {
    return isVideo ? (
      <video
        src={src}
        className={className}
        style={style}
        autoPlay
        loop
        muted={muted}
        playsInline
      />
    ) : (
      <img src={src} alt="Character" className={className} style={style} />
    );
  }

  return (
    <>
      {isVideo && (
        <video
          ref={videoRef}
          src={src}
          crossOrigin="anonymous"
          autoPlay
          loop
          muted={muted}
          playsInline
          style={{ display: 'none' }}
        />
      )}
      <canvas ref={canvasRef} className={className} style={style} />
    </>
  );
};

export interface KeyedVideoStageProps {
  characterId: string;
  src: string;
  scale?: number;
  offsetX?: number;
  offsetY?: number;
  chromaKey?: Partial<ChromaKeySettings>;
  isMobile?: boolean;
  onUpdateChromaKey?: (next: ChromaKeySettings) => void;
}

const KeyedVideoStage: React.FC<KeyedVideoStageProps> = ({
  characterId,
  src,
  scale = 1,
  offsetX = 0,
  offsetY = 0,
  chromaKey,
  isMobile = false,
  onUpdateChromaKey,
}) => {
  const storageKey = `openroom-keyed-stage:${characterId}`;
  const [userTransform, setUserTransform] = useState<{ x: number; y: number; scale: number }>(
    () => {
      try {
        const raw = localStorage.getItem(storageKey);
        if (raw) {
          const parsed = JSON.parse(raw) as { x?: number; y?: number; scale?: number };
          return {
            x: Number.isFinite(parsed.x) ? Number(parsed.x) : 0,
            y: Number.isFinite(parsed.y) ? Number(parsed.y) : 0,
            scale: Number.isFinite(parsed.scale) ? Number(parsed.scale) : 1,
          };
        }
      } catch {
        // ignore
      }
      return { x: 0, y: 0, scale: 1 };
    },
  );
  const transformRef = useRef(userTransform);
  transformRef.current = userTransform;

  const [ck, setCk] = useState<ChromaKeySettings>(() => ({
    ...DEFAULT_CHROMA_KEY,
    ...chromaKey,
  }));
  useEffect(() => {
    setCk({ ...DEFAULT_CHROMA_KEY, ...chromaKey });
  }, [chromaKey?.color, chromaKey?.similarity, chromaKey?.smoothness, chromaKey?.spill]);

  const [showControls, setShowControls] = useState(false);
  const [moveMode, setMoveMode] = useState(false);
  const [hidden, setHidden] = useState(false);

  const updateTransform = useCallback(
    (next: { x: number; y: number; scale: number }) => {
      const clamped = {
        x: Math.round(Math.max(-45, Math.min(45, next.x)) * 10) / 10,
        y: Math.round(Math.max(-45, Math.min(45, next.y)) * 10) / 10,
        scale: Math.round(Math.max(0.4, Math.min(2.2, next.scale)) * 20) / 20,
      };
      setUserTransform(clamped);
      try {
        localStorage.setItem(storageKey, JSON.stringify(clamped));
      } catch {
        // ignore
      }
    },
    [storageKey],
  );

  const updateCk = useCallback(
    (patch: Partial<ChromaKeySettings>) => {
      setCk((prev) => {
        const next = { ...prev, ...patch };
        onUpdateChromaKey?.(next);
        return next;
      });
    },
    [onUpdateChromaKey],
  );

  useEffect(() => {
    if (!moveMode || hidden) return undefined;
    let drag: { startX: number; startY: number; ox: number; oy: number } | null = null;
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const t = e.target as HTMLElement | null;
      if (
        t?.closest(
          'button, input, textarea, select, a, [data-testid="chat-panel"], [data-chat-modal="true"], [data-testid="keyed-controls-popover"]',
        )
      ) {
        return;
      }
      drag = {
        startX: e.clientX,
        startY: e.clientY,
        ox: transformRef.current.x,
        oy: transformRef.current.y,
      };
    };
    const onMove = (e: PointerEvent) => {
      if (!drag) return;
      const dx = ((e.clientX - drag.startX) / Math.max(1, window.innerWidth)) * 100;
      const dy = ((e.clientY - drag.startY) / Math.max(1, window.innerHeight)) * 100;
      updateTransform({
        x: drag.ox + dx,
        y: drag.oy + dy,
        scale: transformRef.current.scale,
      });
    };
    const onUp = () => {
      drag = null;
    };
    window.addEventListener('pointerdown', onDown, { passive: true });
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [moveMode, hidden, updateTransform]);

  if (!src) return null;

  const totalX = offsetX + userTransform.x;
  const totalY = offsetY + userTransform.y;
  const totalScale = Math.max(0.4, Math.min(2.4, scale * userTransform.scale));

  return (
    <>
      <div
        className={styles.stageWrap}
        style={hidden ? { display: 'none' } : undefined}
        data-testid="keyed-video-stage"
      >
        <ChromaKeyCanvas
          src={src}
          chromaKey={ck}
          className={styles.stageCanvas}
          style={{
            maxHeight: isMobile ? '62dvh' : '86vh',
            transform: `translate(${totalX}vw, ${totalY}vh) scale(${totalScale})`,
          }}
        />
      </div>

      <div className={styles.controlsAnchor}>
        <button
          type="button"
          className={styles.pillBtn}
          onClick={() => setShowControls((v) => !v)}
          data-testid="keyed-controls-toggle"
        >
          <Sparkles size={13} />
          <span>{hidden ? 'Avatar (Hidden)' : 'Avatar Stage'}</span>
        </button>

        {showControls && (
          <div className={styles.controlsPopover} data-testid="keyed-controls-popover">
            <div className={styles.controlsHeader}>
              <span>Keyed Avatar Stage</span>
              <button
                type="button"
                className={styles.closeBtn}
                onClick={() => setShowControls(false)}
              >
                <X size={13} />
              </button>
            </div>

            <div className={styles.section}>
              <div className={styles.sectionLabel}>Position &amp; Scale</div>
              <label className={styles.row}>
                <span>X {Math.round(userTransform.x)}%</span>
                <input
                  type="range"
                  min={-45}
                  max={45}
                  step={1}
                  value={userTransform.x}
                  onChange={(e) => updateTransform({ ...userTransform, x: Number(e.target.value) })}
                />
              </label>
              <label className={styles.row}>
                <span>Y {Math.round(userTransform.y)}%</span>
                <input
                  type="range"
                  min={-45}
                  max={45}
                  step={1}
                  value={userTransform.y}
                  onChange={(e) => updateTransform({ ...userTransform, y: Number(e.target.value) })}
                />
              </label>
              <label className={styles.row}>
                <span>Size {userTransform.scale.toFixed(2)}x</span>
                <input
                  type="range"
                  min={0.5}
                  max={2}
                  step={0.05}
                  value={userTransform.scale}
                  onChange={(e) =>
                    updateTransform({ ...userTransform, scale: Number(e.target.value) })
                  }
                />
              </label>
              <div className={styles.actionsRow}>
                <button
                  type="button"
                  className={`${styles.chip} ${moveMode ? styles.chipActive : ''}`}
                  onClick={() => setMoveMode((v) => !v)}
                >
                  <Move size={11} /> {moveMode ? 'Drag Character: On' : 'Drag Character: Off'}
                </button>
                <button
                  type="button"
                  className={styles.chip}
                  onClick={() => updateTransform({ x: 0, y: 0, scale: 1 })}
                >
                  Center
                </button>
              </div>
            </div>

            <div className={styles.section}>
              <div className={styles.sectionLabel}>Chroma Key</div>
              <label className={styles.row}>
                <span>Key Color</span>
                <input
                  type="color"
                  value={ck.color}
                  onChange={(e) => updateCk({ color: e.target.value })}
                />
              </label>
              <label className={styles.row}>
                <span>Sim {ck.similarity.toFixed(2)}</span>
                <input
                  type="range"
                  min={0.05}
                  max={0.75}
                  step={0.01}
                  value={ck.similarity}
                  onChange={(e) => updateCk({ similarity: Number(e.target.value) })}
                />
              </label>
              <label className={styles.row}>
                <span>Edge {ck.smoothness.toFixed(2)}</span>
                <input
                  type="range"
                  min={0.01}
                  max={0.35}
                  step={0.01}
                  value={ck.smoothness}
                  onChange={(e) => updateCk({ smoothness: Number(e.target.value) })}
                />
              </label>
              <label className={styles.row}>
                <span>Spill {Math.round(ck.spill * 100)}%</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={ck.spill}
                  onChange={(e) => updateCk({ spill: Number(e.target.value) })}
                />
              </label>
            </div>

            <button type="button" className={styles.resetBtn} onClick={() => setHidden((v) => !v)}>
              {hidden ? <Eye size={12} /> : <EyeOff size={12} />}{' '}
              {hidden ? 'Show Character' : 'Hide Character'}
            </button>
          </div>
        )}
      </div>
    </>
  );
};

export default KeyedVideoStage;
