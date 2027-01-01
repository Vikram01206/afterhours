import { Champagne, Heart, MoonStars, MusicNotes, Sparkle, VinylRecord } from '@phosphor-icons/react';

const ICONS = {
  heart: { Icon: Heart, name: 'Love it' },
  vinyl: { Icon: VinylRecord, name: 'Good record' },
  spark: { Icon: Sparkle, name: 'Goosebumps' },
  toast: { Icon: Champagne, name: 'Cheers' },
  note: { Icon: MusicNotes, name: 'Sing it' },
  moon: { Icon: MoonStars, name: 'Late one' },
} as const;

const find = (symbol: string) => ICONS[symbol as keyof typeof ICONS] ?? ICONS.note;

export const reactionName = (symbol: string): string => find(symbol).name;

export function ReactionIcon({ symbol, size = 24 }: { symbol: string; size?: number }) {
  const { Icon } = find(symbol);
  return <Icon size={size} weight="fill" />;
}
