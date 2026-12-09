import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Sparkles, X, RefreshCw, Eye, EyeOff, Move } from 'lucide-react';
import {
  ensureLive2DRuntime,
  fetchLive2DModels,
  LIVE2D_SDK_URL,
  Live2DRuntimeMissingError,
  pickExpressionForMood,
  pickReactionMotion,
  uploadLive2DCoreFile,
  type Live2DModelInfo,
} from '@/lib/live2dManager';
import styles from './index.module.scss';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    PIXI?: any;
  }
}

interface Live2DStageProps {
  modelId: string;
  scale?: number;
  offsetX?: number;
  offsetY?: number;
  emotion?: string;
  isMobile?: boolean;
  immersion?: boolean;
  chatOpen?: boolean;
  openWindowCount?: number;
  onSelectModel?: (modelId: string) => void;
}

const Live2DStage: React.FC<Live2DStageProps> = ({
  modelId,
  scale = 1,
  offsetX = 0,
  offsetY = 0,
  emotion = 'default',
  isMobile = false,
  immersion = false,
  chatOpen = true,
  openWindowCount = 0,
  onSelectModel,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const appRef = useRef<any>(null);
  const modelRef = useRef<any>(null);
  const modelInfoRef = useRef<Live2DModelInfo | null>(null);
  const talkingRef = useRef(false);
  const thinkingRef = useRef(false);
  const gazeTargetRef = useRef<{ x: number; y: number } | null>(null);
  const lastWinCountRef = useRef(openWindowCount);
  const expressionResetTimerRef = useRef<number | null>(null);
  const emotionRef = useRef(emotion);
  emotionRef.current = emotion;

  const [models, setModels] = useState<Live2DModelInfo[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsRuntimeCore, setNeedsRuntimeCore] = useState(false);
  const [uploadingCore, setUploadingCore] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const coreInputRef = useRef<HTMLInputElement>(null);
  const [showControls, setShowControls] = useState(false);
  const [characterHidden, setCharacterHidden] = useState<boolean>(() => {
    try {
      return localStorage.getItem('openroom-live2d-hidden') === '1';
    } catch {
      return false;
    }
  });
  const offsetStorageKey = `openroom-live2d-offset:${modelId || 'default'}`;
  const [userOffset, setUserOffset] = useState<{ x: number; y: number }>(() => {
    try {
      const raw = localStorage.getItem(`openroom-live2d-offset:${modelId || 'default'}`);
      if (raw) {
        const parsed = JSON.parse(raw) as { x?: number; y?: number };
        return {
          x: Number.isFinite(parsed.x) ? Math.max(-45, Math.min(45, Number(parsed.x))) : 0,
          y: Number.isFinite(parsed.y) ? Math.max(-45, Math.min(45, Number(parsed.y))) : 0,
        };
      }
    } catch {
      // ignore
    }
    return { x: 0, y: 0 };
  });
  const userOffsetRef = useRef(userOffset);
  userOffsetRef.current = userOffset;
  const [moveMode, setMoveMode] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(offsetStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { x?: number; y?: number };
        setUserOffset({
          x: Number.isFinite(parsed.x) ? Math.max(-45, Math.min(45, Number(parsed.x))) : 0,
          y: Number.isFinite(parsed.y) ? Math.max(-45, Math.min(45, Number(parsed.y))) : 0,
        });
      } else {
        setUserOffset({ x: 0, y: 0 });
      }
    } catch {
      setUserOffset({ x: 0, y: 0 });
    }
  }, [offsetStorageKey]);

  const updateUserOffset = useCallback(
    (next: { x: number; y: number }) => {
      const clamped = {
        x: Math.round(Math.max(-45, Math.min(45, next.x)) * 10) / 10,
        y: Math.round(Math.max(-45, Math.min(45, next.y)) * 10) / 10,
      };
      setUserOffset(clamped);
      try {
        localStorage.setItem(offsetStorageKey, JSON.stringify(clamped));
      } catch {
        // ignore
      }
    },
    [offsetStorageKey],
  );
  const toggleCharacterHidden = useCallback(() => {
    setCharacterHidden((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('openroom-live2d-hidden', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }, []);
  const [reactionToast, setReactionToast] = useState<{
    id: number;
    text: string;
    x: number;
    y: number;
  } | null>(null);

  const activeInfo = models.find((m) => m.id === modelId) || null;
  modelInfoRef.current = activeInfo;

  useEffect(() => {
    let active = true;
    void fetchLive2DModels().then((list) => {
      if (active) setModels(list);
    });
    return () => {
      active = false;
    };
  }, [modelId]);

  const layoutModel = useCallback(() => {
    const app = appRef.current;
    const model = modelRef.current;
    if (!app || !model) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    app.renderer.resize(w, h);

    const naturalW = model.internalModel?.originalWidth || model.width || 1000;
    const naturalH = model.internalModel?.originalHeight || model.height || 1000;
    const targetH = isMobile ? h * (immersion ? 0.82 : 0.62) : h * 0.9;
    const fitScale = Math.min((w * (isMobile ? 0.95 : 0.56)) / naturalW, targetH / naturalH);
    const finalScale = Math.max(0.05, fitScale * Math.max(0.4, Math.min(2.2, scale)));
    model.scale.set(finalScale);
    model.anchor?.set?.(0.5, 0.5);

    // Position thoughtfully relative to the UI:
    // - Desktop with chat open: center-left/center stage (clear of right chat panel & left 1/3 app column)
    // - Mobile non-immersion: upper half above the bottom app pane!
    // - Mobile immersion: centered hero stage!
    const baseX = isMobile ? w * 0.5 : chatOpen ? w * 0.5 : w * 0.52;
    const baseY = isMobile ? (immersion ? h * 0.44 : h * 0.32) : h * 0.54;
    model.x = baseX + ((offsetX + userOffset.x) / 100) * w;
    model.y = baseY + ((offsetY + userOffset.y) / 100) * h;
  }, [scale, offsetX, offsetY, userOffset.x, userOffset.y, isMobile, immersion, chatOpen]);

  const clearExpressions = useCallback(() => {
    const model = modelRef.current;
    if (!model) return;
    try {
      const em = model.internalModel?.motionManager?.expressionManager;
      if (em && typeof em.resetExpression === 'function') {
        em.resetExpression();
      }
    } catch {
      // ignore
    }
  }, []);

  const triggerExpression = useCallback(
    (name: string | null, autoClearMs?: number) => {
      const model = modelRef.current;
      if (!model) return;
      if (expressionResetTimerRef.current) {
        window.clearTimeout(expressionResetTimerRef.current);
        expressionResetTimerRef.current = null;
      }
      clearExpressions();
      if (!name) return;
      try {
        void model.expression(name);
      } catch {
        // ignore unsupported expression
      }
      if (autoClearMs && autoClearMs > 0) {
        expressionResetTimerRef.current = window.setTimeout(() => {
          expressionResetTimerRef.current = null;
          clearExpressions();
        }, autoClearMs);
      }
    },
    [clearExpressions],
  );

  const triggerMotion = useCallback((group: string | null) => {
    const model = modelRef.current;
    if (!model || !group) return;
    try {
      void model.motion(group);
    } catch {
      // ignore unsupported motion
    }
  }, []);

  const showReaction = useCallback((text: string, x: number, y: number) => {
    const id = Date.now();
    setReactionToast({ id, text, x, y });
    window.setTimeout(() => {
      setReactionToast((cur) => (cur?.id === id ? null : cur));
    }, 1500);
  }, []);

  // Load PixiJS + Cubism4 + Live2D model
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !activeInfo) return undefined;

    let disposed = false;
    setStatus('loading');
    setErrorMsg(null);

    let rafId = 0;
    let app: any = null;
    let model: any = null;

    const boot = async () => {
      try {
        await ensureLive2DRuntime();
        if (disposed || !canvasRef.current) return;
        const PIXI = window.PIXI;
        if (!PIXI || !PIXI.live2d?.Live2DModel) {
          throw new Error('Live2D runtime unavailable');
        }

        app = new PIXI.Application({
          view: canvasRef.current,
          autoStart: true,
          backgroundAlpha: 0,
          antialias: !isMobile,
          resolution: isMobile ? 1 : Math.min(window.devicePixelRatio || 1, 2),
          autoDensity: true,
          width: window.innerWidth,
          height: window.innerHeight,
        });
        appRef.current = app;

        model = await PIXI.live2d.Live2DModel.from(activeInfo.modelUrl, {
          autoInteract: false,
          autoUpdate: true,
        });
        if (disposed) {
          model.destroy();
          return;
        }
        modelRef.current = model;
        app.stage.addChild(model);
        layoutModel();
        setStatus('ready');

        // Start ambient idle motion if available
        const idle = activeInfo.motions.find((m) => /^idle$/i.test(m.name));
        if (idle) {
          try {
            void model.motion('Idle');
          } catch {
            // ignore
          }
        }

        // Smooth frame loop for organic lip-sync when streaming & interface gaze
        let wasTalking = false;
        const tick = (now: number) => {
          if (disposed) return;
          const core = model?.internalModel?.coreModel;
          if (core && typeof core.setParameterValueById === 'function') {
            if (talkingRef.current) {
              wasTalking = true;
              const mouth =
                0.28 +
                0.34 * Math.abs(Math.sin(now * 0.015)) +
                0.22 * Math.abs(Math.sin(now * 0.027));
              core.setParameterValueById('ParamMouthOpenY', Math.min(1, mouth));
            } else if (wasTalking) {
              wasTalking = false;
              core.setParameterValueById('ParamMouthOpenY', 0);
            }
            if (gazeTargetRef.current && typeof model.focus === 'function') {
              model.focus(gazeTargetRef.current.x, gazeTargetRef.current.y);
            }
          }
          rafId = window.requestAnimationFrame(tick);
        };
        rafId = window.requestAnimationFrame(tick);
      } catch (err) {
        if (!disposed) {
          setStatus('error');
          if (err instanceof Live2DRuntimeMissingError) {
            setNeedsRuntimeCore(true);
            setShowControls(true);
          }
          setErrorMsg(err instanceof Error ? err.message : String(err));
        }
      }
    };

    void boot();

    return () => {
      disposed = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      modelRef.current = null;
      appRef.current = null;
      try {
        model?.destroy?.();
      } catch {
        // ignore
      }
      try {
        app?.destroy?.(false, { children: true, texture: true, baseTexture: true });
      } catch {
        // ignore
      }
    };
  }, [activeInfo?.modelUrl, reloadNonce]);

  // Reflow position/scale cleanly whenever viewport or layout changes
  useEffect(() => {
    layoutModel();
    const onResize = () => layoutModel();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [layoutModel]);

  // Global cursor / touch gaze tracking + direct tap/pet OR drag-to-move on the Live2D model
  useEffect(() => {
    let dragState: {
      startX: number;
      startY: number;
      originOffsetX: number;
      originOffsetY: number;
      moved: boolean;
      relY: number;
    } | null = null;

    const onPointerMove = (e: PointerEvent) => {
      gazeTargetRef.current = { x: e.clientX, y: e.clientY };
      if (!dragState || !moveMode) return;
      const dx = e.clientX - dragState.startX;
      const dy = e.clientY - dragState.startY;
      if (!dragState.moved && Math.hypot(dx, dy) >= 4) {
        dragState.moved = true;
      }
      if (dragState.moved) {
        const w = Math.max(1, window.innerWidth);
        const h = Math.max(1, window.innerHeight);
        updateUserOffset({
          x: dragState.originOffsetX + (dx / w) * 100,
          y: dragState.originOffsetY + (dy / h) * 100,
        });
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const target = e.target as HTMLElement | null;
      // Ignore clicks on buttons, inputs, app windows, chat panel, or modals
      if (
        target &&
        target.closest(
          'button, input, textarea, select, a, [data-testid="chat-panel"], [data-chat-modal="true"], [data-testid="mobile-nav"], [data-testid="live2d-controls-popover"]',
        )
      ) {
        gazeTargetRef.current = { x: e.clientX, y: e.clientY };
        return;
      }
      const model = modelRef.current;
      const info = modelInfoRef.current;
      if (!model || !info || characterHidden) return;
      const bounds = model.getBounds?.();
      if (!bounds) return;
      const hitX = e.clientX >= bounds.x && e.clientX <= bounds.x + bounds.width;
      const hitY = e.clientY >= bounds.y && e.clientY <= bounds.y + bounds.height;
      if (!moveMode && (!hitX || !hitY)) return;

      const relY = (e.clientY - bounds.y) / Math.max(1, bounds.height);
      dragState = {
        startX: e.clientX,
        startY: e.clientY,
        originOffsetX: userOffsetRef.current.x,
        originOffsetY: userOffsetRef.current.y,
        moved: false,
        relY,
      };
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!dragState) return;
      const finished = dragState;
      dragState = null;
      if (finished.moved || moveMode) return;

      const info = modelInfoRef.current;
      if (!info) return;
      if (finished.relY < 0.42) {
        // Headpat!
        const exp = pickExpressionForMood('pet', info.expressions);
        const mot = pickReactionMotion('head', info.motions);
        triggerExpression(exp, 3500);
        triggerMotion(mot);
        showReaction('♡', e.clientX, e.clientY - 18);
      } else {
        // Playful body poke!
        const exp = pickExpressionForMood('happy', info.expressions);
        const mot = pickReactionMotion('body', info.motions);
        triggerExpression(exp, 3500);
        triggerMotion(mot);
        showReaction('✦', e.clientX, e.clientY - 18);
      }
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [triggerExpression, triggerMotion, showReaction, updateUserOffset, characterHidden, moveMode]);

  // React to character emotion updates from chat
  useEffect(() => {
    const info = modelInfoRef.current;
    if (!info) return;
    if (!emotion || emotion === 'default') {
      clearExpressions();
      return;
    }
    const exp = pickExpressionForMood(emotion, info.expressions);
    if (exp) triggerExpression(exp, 7000);
  }, [emotion, triggerExpression, clearExpressions]);

  // React to chat generation / streaming lip-sync (and clear thinking pose when done!)
  useEffect(() => {
    const onGen = (e: Event) => {
      const generating = !!(e as CustomEvent<{ generating?: boolean }>).detail?.generating;
      thinkingRef.current = generating;
      talkingRef.current = generating;
      const info = modelInfoRef.current;
      if (!info) return;
      if (generating) {
        // Glance softly toward chat panel when replying
        gazeTargetRef.current = {
          x: isMobile ? window.innerWidth * 0.5 : window.innerWidth * 0.85,
          y: isMobile ? window.innerHeight * 0.78 : window.innerHeight * 0.5,
        };
        const exp = pickExpressionForMood('thinking', info.expressions);
        if (exp) triggerExpression(exp);
      } else {
        // Clear thinking expression so reply emotion or idle pose shines through!
        const currentMood = emotionRef.current;
        if (currentMood && currentMood !== 'default') {
          const exp = pickExpressionForMood(currentMood, info.expressions);
          triggerExpression(exp, 7000);
        } else {
          clearExpressions();
        }
      }
    };
    window.addEventListener('openroom-generation-state', onGen);
    return () => window.removeEventListener('openroom-generation-state', onGen);
  }, [isMobile, triggerExpression, clearExpressions]);

  // React playfully when the user opens an app window
  useEffect(() => {
    if (openWindowCount > lastWinCountRef.current && modelInfoRef.current) {
      gazeTargetRef.current = {
        x: window.innerWidth * 0.35,
        y: window.innerHeight * 0.38,
      };
      const exp = pickExpressionForMood('surprised', modelInfoRef.current.expressions);
      const mot = pickReactionMotion('window', modelInfoRef.current.motions);
      if (exp) triggerExpression(exp, 3000);
      if (mot) triggerMotion(mot);
    }
    lastWinCountRef.current = openWindowCount;
  }, [openWindowCount, triggerExpression, triggerMotion]);

  if (!modelId) return null;

  return (
    <>
      <div
        className={styles.stageWrap}
        style={characterHidden ? { display: 'none' } : undefined}
        data-testid="live2d-stage"
        data-status={status}
      >
        <canvas ref={canvasRef} className={styles.canvas} data-testid="live2d-canvas" />
        {reactionToast && (
          <div
            key={reactionToast.id}
            className={styles.reactionSpark}
            style={{ left: reactionToast.x, top: reactionToast.y }}
          >
            {reactionToast.text}
          </div>
        )}
      </div>

      {/* Discreet Live2D quick expression/model pill */}
      <div className={styles.controlsAnchor}>
        <button
          type="button"
          className={styles.pillBtn}
          onClick={() => setShowControls((v) => !v)}
          title="Live2D expressions, motions & model switcher"
          data-testid="live2d-controls-toggle"
        >
          <Sparkles size={13} />
          <span>
            {status === 'loading'
              ? 'Live2D…'
              : status === 'error'
                ? 'Live2D !'
                : characterHidden
                  ? 'Live2D (Hidden)'
                  : 'Live2D'}
          </span>
        </button>

        {showControls && (
          <div className={styles.controlsPopover} data-testid="live2d-controls-popover">
            <div className={styles.controlsHeader}>
              <span>{activeInfo?.name || 'Live2D Stage'}</span>
              <button
                type="button"
                className={styles.closeBtn}
                onClick={() => setShowControls(false)}
              >
                <X size={13} />
              </button>
            </div>
            {errorMsg && <div className={styles.errorText}>{errorMsg}</div>}
            {needsRuntimeCore && (
              <div className={styles.section}>
                <div className={styles.sectionLabel}>Install Live2D Core</div>
                <div className={styles.posActions}>
                  <a
                    href={LIVE2D_SDK_URL}
                    target="_blank"
                    rel="noreferrer"
                    className={styles.chip}
                    style={{ textDecoration: 'none' }}
                  >
                    1. Get Cubism SDK for Web
                  </a>
                  <button
                    type="button"
                    className={styles.chip}
                    disabled={uploadingCore}
                    onClick={() => coreInputRef.current?.click()}
                  >
                    {uploadingCore ? 'Importing…' : '2. Import live2dcubismcore.min.js'}
                  </button>
                  <input
                    ref={coreInputRef}
                    type="file"
                    accept=".js"
                    hidden
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (!f) return;
                      setUploadingCore(true);
                      try {
                        await uploadLive2DCoreFile(f);
                        setNeedsRuntimeCore(false);
                        setErrorMsg(null);
                        setReloadNonce((n) => n + 1);
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : String(err));
                      } finally {
                        setUploadingCore(false);
                      }
                    }}
                  />
                </div>
              </div>
            )}
            {models.length > 1 && onSelectModel && (
              <div className={styles.section}>
                <div className={styles.sectionLabel}>Model</div>
                <div className={styles.chipGrid}>
                  {models.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className={`${styles.chip} ${m.id === modelId ? styles.chipActive : ''}`}
                      onClick={() => onSelectModel(m.id)}
                      data-testid={`live2d-switch-${m.id}`}
                    >
                      {m.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {activeInfo && activeInfo.motions.length > 0 && (
              <div className={styles.section}>
                <div className={styles.sectionLabel}>Motions</div>
                <div className={styles.chipGrid}>
                  {activeInfo.motions.slice(0, 8).map((mot) => (
                    <button
                      key={mot.name}
                      type="button"
                      className={styles.chip}
                      onClick={() => triggerMotion(/^idle$/i.test(mot.name) ? 'Idle' : mot.name)}
                    >
                      {mot.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {activeInfo && activeInfo.expressions.length > 0 && (
              <div className={styles.section}>
                <div className={styles.sectionLabel}>Expressions</div>
                <div className={styles.chipGrid}>
                  {activeInfo.expressions.slice(0, 14).map((exp) => (
                    <button
                      key={exp.name}
                      type="button"
                      className={styles.chip}
                      onClick={() => triggerExpression(exp.name)}
                    >
                      {exp.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className={styles.section}>
              <div className={styles.sectionLabel}>Position</div>
              <div className={styles.posSliders}>
                <label className={styles.posRow}>
                  <span>X {Math.round(userOffset.x)}%</span>
                  <input
                    type="range"
                    min={-45}
                    max={45}
                    step={1}
                    value={userOffset.x}
                    onChange={(e) =>
                      updateUserOffset({ x: Number(e.target.value), y: userOffset.y })
                    }
                    data-testid="live2d-offset-x"
                  />
                </label>
                <label className={styles.posRow}>
                  <span>Y {Math.round(userOffset.y)}%</span>
                  <input
                    type="range"
                    min={-45}
                    max={45}
                    step={1}
                    value={userOffset.y}
                    onChange={(e) =>
                      updateUserOffset({ x: userOffset.x, y: Number(e.target.value) })
                    }
                    data-testid="live2d-offset-y"
                  />
                </label>
              </div>
              <div className={styles.posActions}>
                <button
                  type="button"
                  className={`${styles.chip} ${moveMode ? styles.chipActive : ''}`}
                  onClick={() => setMoveMode((v) => !v)}
                  data-testid="live2d-move-mode"
                >
                  <Move size={11} /> {moveMode ? 'Drag Character: On' : 'Drag Character: Off'}
                </button>
                {(userOffset.x !== 0 || userOffset.y !== 0) && (
                  <button
                    type="button"
                    className={styles.chip}
                    onClick={() => updateUserOffset({ x: 0, y: 0 })}
                    data-testid="live2d-reset-pos"
                  >
                    Center
                  </button>
                )}
              </div>
            </div>
            <button
              type="button"
              className={styles.resetBtn}
              onClick={toggleCharacterHidden}
              data-testid="live2d-toggle-visibility"
            >
              {characterHidden ? <Eye size={12} /> : <EyeOff size={12} />}{' '}
              {characterHidden ? 'Show Character' : 'Hide Character'}
            </button>
            <button
              type="button"
              className={styles.resetBtn}
              onClick={() => {
                triggerExpression(null);
                layoutModel();
              }}
            >
              <RefreshCw size={12} /> Reset Pose
            </button>
          </div>
        )}
      </div>
    </>
  );
};

export default Live2DStage;
