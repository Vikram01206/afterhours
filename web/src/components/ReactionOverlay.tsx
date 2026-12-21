import {
  Heart,
  MoonStars,
  MusicNote,
  Sparkle,
  VinylRecord,
  Wine,
} from '@phosphor-icons/react';
import type { LiveReaction } from '../state/useRoomStore';

export function ReactionGlyph({ symbol, size = 18 }: { symbol: string; size?: number }) {
  switch (symbol) {
    case 'heart':
      return <Heart size={size} weight="light" />;
    case 'vinyl':
      return <VinylRecord size={size} weight="light" />;
    case 'spark':
      return <Sparkle size={size} weight="light" />;
    case 'toast':
      return <Wine size={size} weight="light" />;
    case 'moon':
      return <MoonStars size={size} weight="light" />;
    default:
      return <MusicNote size={size} weight="light" />;
  }
}

export function ReactionOverlay({ reactions }: { reactions: LiveReaction[] }) {
  return (
    <div className="pointer-events-none fixed inset-0 overflow-hidden" style={{ zIndex: 35 }}>
      {reactions.map((r) => (
        <div
          key={r.id}
          className="reaction-float absolute bottom-28 flex flex-col items-center gap-1"
          style={{ left: `${r.xPercent}%`, color: 'var(--brass)' }}
        >
          <div className="flex h-10 w-10 items-center justify-center rounded-full border border-[rgba(212,180,117,0.3)] bg-[rgba(24,20,17,0.78)] backdrop-blur-md">
            <ReactionGlyph symbol={r.symbol} size={18} />
          </div>
          <span className="text-[10px] tracking-[0.06em] text-[var(--ink-secondary)]">{r.by}</span>
        </div>
      ))}
    </div>
  );
}
