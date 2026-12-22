import { useEffect, useRef, useState } from 'react';
import {
  ArrowCounterClockwise,
  DownloadSimple,
  LockSimple,
  LockSimpleOpen,
  Sparkle,
  Trash,
} from '@phosphor-icons/react';
import { DOODLE_PALETTE, type DoodlePoint, type DoodleStroke } from '@afterhours/shared';
import { useRoomStore } from '../state/useRoomStore';

function drawStroke(ctx: CanvasRenderingContext2D, stroke: DoodleStroke, w: number, h: number, alpha = 1): void {
  if (!stroke.points.length) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineWidth = Math.max(1.5, stroke.width * Math.min(w, h));
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (stroke.points.length === 1) {
    const p = stroke.points[0]!;
    ctx.beginPath();
    ctx.arc(p.x * w, p.y * h, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(stroke.points[0]!.x * w, stroke.points[0]!.y * h);
  for (let i = 1; i < stroke.points.length; i++) {
    const prev = stroke.points[i - 1]!;
    const curr = stroke.points[i]!;
    const mx = ((prev.x + curr.x) / 2) * w;
    const my = ((prev.y + curr.y) / 2) * h;
    ctx.quadraticCurveTo(prev.x * w, prev.y * h, mx, my);
  }
  const last = stroke.points[stroke.points.length - 1]!;
  ctx.lineTo(last.x * w, last.y * h);
  ctx.stroke();
  ctx.restore();
}

export function DoodleCanvas() {
  const doodles = useRoomStore((s) => s.doodles);
  const floatingDoodles = useRoomStore((s) => s.floatingDoodles);
  const sendDoodleStroke = useRoomStore((s) => s.sendDoodleStroke);
  const sendDoodleDrawing = useRoomStore((s) => s.sendDoodleDrawing);
  const doodleDrawingNames = useRoomStore((s) => s.doodleDrawingNames);
  const undoDoodle = useRoomStore((s) => s.undoDoodle);
  const clearDoodle = useRoomStore((s) => s.clearDoodle);
  const sendControl = useRoomStore((s) => s.sendControl);
  const hostOnlyControl = useRoomStore((s) => s.hostOnlyControl);
  const doodleLocked = useRoomStore((s) => s.doodleLocked);
  const isHost = useRoomStore((s) => s.you?.isHost ?? false);
  const roomCode = useRoomStore((s) => s.code);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef<DoodlePoint[] | null>(null);
  const lastDrawSignalRef = useRef(0);
  const [color, setColor] = useState<string>(DOODLE_PALETTE[1]);
  const [brushSize, setBrushSize] = useState(0.008);
  const [floatingMode, setFloatingMode] = useState(false);

  // Redraw canvas whenever strokes change or resize occurs
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const render = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.max(1, Math.round(rect.width * dpr));
      const targetH = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.clearRect(0, 0, targetW, targetH);

      for (const stroke of doodles) {
        drawStroke(ctx, stroke, targetW, targetH, 0.94);
      }
      const now = Date.now();
      for (const stroke of floatingDoodles) {
        const age = Math.max(0, now - stroke.createdAtMs);
        const alpha = Math.max(0, 1 - age / 7000);
        if (alpha > 0.02) drawStroke(ctx, stroke, targetW, targetH, alpha * 0.85);
      }
      if (drawingRef.current?.length) {
        drawStroke(
          ctx,
          {
            id: 'preview',
            memberId: 'me',
            displayName: 'You',
            color,
            width: brushSize,
            points: drawingRef.current,
            floating: floatingMode,
            createdAtMs: now,
          },
          targetW,
          targetH,
          floatingMode ? 0.8 : 0.98,
        );
      }
    };

    render();
    let timer: ReturnType<typeof setInterval> | null = null;
    if (floatingDoodles.length > 0) {
      timer = setInterval(render, 120);
    }
    const obs = new ResizeObserver(render);
    obs.observe(canvas);
    return () => {
      obs.disconnect();
      if (timer) clearInterval(timer);
    };
  }, [doodles, floatingDoodles, color, brushSize, floatingMode]);

  const toNormalized = (e: React.PointerEvent<HTMLCanvasElement>): DoodlePoint => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width))),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / Math.max(1, rect.height))),
    };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (doodleLocked) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = [toNormalized(e)];
    lastDrawSignalRef.current = Date.now();
    sendDoodleDrawing(true);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (doodleLocked || !drawingRef.current) return;
    const now = Date.now();
    if (now - lastDrawSignalRef.current > 900) {
      lastDrawSignalRef.current = now;
      sendDoodleDrawing(true);
    }
    const pt = toNormalized(e);
    const last = drawingRef.current[drawingRef.current.length - 1]!;
    if (Math.hypot(pt.x - last.x, pt.y - last.y) < 0.005) return;
    drawingRef.current.push(pt);
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      drawStroke(
        ctx,
        {
          id: 'live',
          memberId: 'me',
          displayName: 'You',
          color,
          width: brushSize,
          points: drawingRef.current.slice(-3),
          floating: floatingMode,
          createdAtMs: Date.now(),
        },
        canvas.width,
        canvas.height,
        0.94,
      );
    }
  };

  const finishStroke = () => {
    const pts = drawingRef.current;
    drawingRef.current = null;
    sendDoodleDrawing(false);
    if (!pts || !pts.length) return;
    const id = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `s-${Date.now()}-${Math.random()}`;
    sendDoodleStroke({
      id,
      color,
      width: brushSize,
      points: pts.slice(0, 380),
      floating: floatingMode,
    });
  };

  const handleSaveSnapshot = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const out = document.createElement('canvas');
    out.width = canvas.width;
    out.height = canvas.height;
    const ctx = out.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#181411';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(canvas, 0, 0);
    const link = document.createElement('a');
    link.download = `afterhours-${roomCode ?? 'room'}-doodle.png`;
    link.href = out.toDataURL('image/png');
    link.click();
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <p className="text-[11px] uppercase tracking-[0.16em] text-[var(--ink-muted)]">Shared Doodle Space</p>
            {Object.values(doodleDrawingNames).length > 0 && !doodleLocked && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_#34d399] animate-pulse" />
                {Object.values(doodleDrawingNames)[0]} drawing
              </span>
            )}
          </div>
          <p className="truncate text-xs text-[var(--ink-secondary)]">
            {doodleLocked
              ? 'Locked — canvas protected from erasing'
              : floatingMode
                ? 'Chalk strokes fade gently after 7s'
                : 'Sketch live — persisted for the room'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {isHost ? (
            <button
              type="button"
              onClick={() => sendControl({ action: 'setDoodleLock', enabled: !doodleLocked })}
              title={doodleLocked ? 'Unlock doodle canvas' : 'Lock doodle canvas so nothing can be erased'}
              className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition ${
                doodleLocked
                  ? 'border-[var(--brass-border)] bg-[var(--brass-soft)] text-[var(--brass)]'
                  : 'border-[var(--hairline)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {doodleLocked ? <LockSimple size={12} weight="fill" /> : <LockSimpleOpen size={12} weight="light" />}
              <span>{doodleLocked ? 'Locked' : 'Lock'}</span>
            </button>
          ) : doodleLocked ? (
            <span className="flex items-center gap-1 rounded-full border border-[var(--brass-border)] bg-[var(--brass-soft)] px-2.5 py-1 text-[11px] text-[var(--brass)]">
              <LockSimple size={12} weight="fill" />
              Locked
            </span>
          ) : null}

          <button
            type="button"
            disabled={doodleLocked}
            onClick={() => setFloatingMode((v) => !v)}
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition disabled:opacity-40 ${
              floatingMode
                ? 'border-[var(--brass-border)] bg-[var(--brass-soft)] text-[var(--brass)]'
                : 'border-[var(--hairline)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <Sparkle size={12} weight="light" />
            <span>{floatingMode ? 'Chalk On' : 'Chalk'}</span>
          </button>
        </div>
      </div>

      {/* Tactile obsidian sketchbook surface */}
      <div className="relative min-h-[240px] flex-1 overflow-hidden rounded-2xl border border-[var(--hairline)] bg-[rgba(18,15,13,0.72)] shadow-[inset_0_2px_18px_rgba(0,0,0,0.45)]">
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.06]"
          style={{
            backgroundImage: 'radial-gradient(circle, #efe7e2 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
        />
        <canvas
          ref={canvasRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          className={`relative z-10 h-full w-full ${doodleLocked ? 'cursor-not-allowed touch-auto' : 'cursor-crosshair touch-none'}`}
        />
        {doodleLocked && (
          <div className="pointer-events-none absolute right-2.5 top-2.5 z-20 flex items-center gap-1 rounded-full border border-[var(--brass-border)] bg-[rgba(20,16,13,0.85)] px-2.5 py-1 text-[10px] text-[var(--brass)] backdrop-blur-md">
            <LockSimple size={10} weight="fill" />
            <span>Canvas locked</span>
          </div>
        )}
        {doodles.length === 0 && floatingDoodles.length === 0 && (
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center font-serif-display text-lg text-[var(--ink-muted)]/60">
            {doodleLocked ? 'Canvas is locked' : 'Draw something together...'}
          </p>
        )}
      </div>

      {/* Minimal palette & actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex items-center gap-1.5">
          {DOODLE_PALETTE.map((hex) => (
            <button
              key={hex}
              type="button"
              onClick={() => setColor(hex)}
              aria-label={`Ink ${hex}`}
              className={`h-5 w-5 rounded-full transition active:scale-90 ${
                color === hex ? 'ring-2 ring-[var(--brass)] ring-offset-2 ring-offset-[#181411]' : 'opacity-75 hover:opacity-100'
              }`}
              style={{ backgroundColor: hex }}
            />
          ))}
        </div>

        <input
          type="range"
          min={0.003}
          max={0.022}
          step={0.001}
          value={brushSize}
          onChange={(e) => setBrushSize(Number(e.target.value))}
          className="brass-range w-20"
          aria-label="Brush thickness"
        />

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={doodleLocked}
            onClick={undoDoodle}
            title={doodleLocked ? 'Unlock canvas before undoing' : 'Undo your last stroke'}
            className="rounded-full border border-[var(--hairline)] p-1.5 text-[var(--ink-secondary)] transition hover:border-[var(--brass-border)] hover:text-[var(--ink-primary)] disabled:cursor-not-allowed disabled:opacity-35"
          >
            <ArrowCounterClockwise size={14} weight="light" />
          </button>
          <button
            type="button"
            onClick={handleSaveSnapshot}
            title="Save PNG snapshot"
            className="rounded-full border border-[var(--hairline)] p-1.5 text-[var(--ink-secondary)] transition hover:border-[var(--brass-border)] hover:text-[var(--ink-primary)]"
          >
            <DownloadSimple size={14} weight="light" />
          </button>
          {(!hostOnlyControl || isHost) && (
            <button
              type="button"
              disabled={doodleLocked}
              onClick={clearDoodle}
              title={doodleLocked ? 'Unlock canvas before erasing' : 'Clear canvas'}
              className="rounded-full border border-[var(--hairline)] p-1.5 text-[var(--ink-secondary)] transition hover:border-red-400/40 hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Trash size={14} weight="light" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
