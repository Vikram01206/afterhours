import { useEffect, useRef, useState } from 'react';
import { ArrowCounterClockwise, DownloadSimple, LockSimple, LockSimpleOpen, Trash } from '@phosphor-icons/react';
import type { DoodlePoint, DoodleStroke } from '@afterhours/shared';
import { Choice, IconButton } from '../components/ui';
import { useRoomStore } from '../state/useRoomStore';

/** Chalks for a green slate. */
const INKS = [
  { name: 'Ivory', hex: '#f3ead6' },
  { name: 'Brass', hex: '#d8b878' },
  { name: 'Rose', hex: '#d98a80' },
  { name: 'Terracotta', hex: '#c9713f' },
  { name: 'Powder blue', hex: '#9dbad6' },
  { name: 'Sage', hex: '#9fc2a0' },
];
const PAPER = '#173026';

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

export function DrawPanel() {
  const doodles = useRoomStore((s) => s.doodles);
  const floatingDoodles = useRoomStore((s) => s.floatingDoodles);
  const sendDoodleStroke = useRoomStore((s) => s.sendDoodleStroke);
  const sendDoodleDrawing = useRoomStore((s) => s.sendDoodleDrawing);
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
  const [color, setColor] = useState<string>(INKS[1]!.hex);
  const [brushSize, setBrushSize] = useState(0.008);
  const [floatingMode, setFloatingMode] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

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
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(canvas, 0, 0);
    const link = document.createElement('a');
    link.download = `afterhours-${roomCode ?? 'room'}-doodle.png`;
    link.href = out.toDataURL('image/png');
    link.click();
  };

  const canClear = !hostOnlyControl || isHost;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 px-4 pb-4">
      <div className="relative min-h-[240px] flex-1 overflow-hidden rounded-plate shadow-[inset_0_0_0_1px_#cfb07a66,inset_0_2px_24px_rgb(0_0_0/0.45)]" style={{ backgroundColor: PAPER }}>
        <canvas
          ref={canvasRef}
          aria-label="Shared drawing"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          className={`h-full w-full ${doodleLocked ? 'cursor-not-allowed' : 'cursor-crosshair touch-none'}`}
        />
        {doodles.length === 0 && floatingDoodles.length === 0 && (
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center font-serif px-8 text-center text-xl text-[#f3ead6]/65 italic">
            {doodleLocked ? 'The host has locked the drawing.' : 'Draw here. Everyone sees it as you go.'}
          </p>
        )}
      </div>

      <div className="flex items-center justify-between gap-2">
        <div role="radiogroup" aria-label="Ink" className="flex items-center gap-2.5">
          {INKS.map((ink) => (
            <button
              key={ink.hex}
              type="button"
              role="radio"
              aria-checked={color === ink.hex}
              aria-label={ink.name}
              title={ink.name}
              disabled={doodleLocked}
              onClick={() => setColor(ink.hex)}
              className={`h-8 w-8 rounded-full transition active:scale-85 disabled:opacity-40 ${
                color === ink.hex ? 'ring-3 ring-ink ring-offset-2 ring-offset-deep' : ''
              }`}
              style={{ backgroundColor: ink.hex }}
            />
          ))}
        </div>
        <input
          type="range"
          className="slider !w-20"
          aria-label="Line thickness"
          min={0.003}
          max={0.022}
          step={0.001}
          value={brushSize}
          disabled={doodleLocked}
          style={{ '--fill': `${((brushSize - 0.003) / 0.019) * 100}%` } as React.CSSProperties}
          onChange={(e) => setBrushSize(Number(e.target.value))}
        />
      </div>

      <div className="flex items-center justify-between gap-2">
        <div className="w-44">
          <Choice
            label="Ink type"
            value={floatingMode ? 'chalk' : 'ink'}
            onChange={(v) => setFloatingMode(v === 'chalk')}
            options={[
              { value: 'ink', label: 'Stays' },
              { value: 'chalk', label: 'Fades' },
            ]}
          />
        </div>
        <div className="flex items-center">
          <IconButton label="Undo your last line" disabled={doodleLocked} onClick={undoDoodle}>
            <ArrowCounterClockwise size={21} />
          </IconButton>
          <IconButton label="Save as a picture" onClick={handleSaveSnapshot}>
            <DownloadSimple size={21} />
          </IconButton>
          {isHost && (
            <IconButton
              label={doodleLocked ? 'Unlock the drawing' : 'Lock the drawing'}
              active={doodleLocked}
              onClick={() => sendControl({ action: 'setDoodleLock', enabled: !doodleLocked })}
            >
              {doodleLocked ? <LockSimple size={21} weight="fill" /> : <LockSimpleOpen size={21} />}
            </IconButton>
          )}
          {canClear && (
            <IconButton
              label={confirmClear ? 'Really wipe it?' : 'Wipe the drawing'}
              disabled={doodleLocked || doodles.length === 0}
              className={confirmClear ? '!bg-danger !text-deep' : ''}
              onBlur={() => setConfirmClear(false)}
              onClick={() => {
                if (confirmClear) clearDoodle();
                setConfirmClear(!confirmClear);
              }}
            >
              <Trash size={21} weight={confirmClear ? 'fill' : 'regular'} />
            </IconButton>
          )}
        </div>
      </div>
    </div>
  );
}
