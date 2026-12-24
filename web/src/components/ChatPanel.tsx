import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { PaperPlaneTilt } from '@phosphor-icons/react';
import { useRoomStore } from '../state/useRoomStore';
import type { ReactionSymbol } from '@afterhours/shared';

const LOUNGE_EMOJIS: { emoji: string; label: string; reaction: ReactionSymbol }[] = [
  { emoji: '🥃', label: 'Whiskey toast', reaction: 'toast' },
  { emoji: '🔥', label: 'Heat', reaction: 'spark' },
  { emoji: '🖤', label: 'Love', reaction: 'heart' },
  { emoji: '✨', label: 'Vibe', reaction: 'spark' },
  { emoji: '🎶', label: 'Melodic', reaction: 'note' },
  { emoji: '👏', label: 'Encore', reaction: 'vinyl' },
  { emoji: '🥂', label: 'Cheers', reaction: 'toast' },
  { emoji: '🌙', label: 'After hours', reaction: 'moon' },
];

function formatClock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function ChatPanel() {
  const messages = useRoomStore((s) => s.messages);
  const typingNames = useRoomStore((s) => s.typingNames);
  const myId = useRoomStore((s) => s.you?.memberId);
  const sendChat = useRoomStore((s) => s.sendChat);
  const sendTyping = useRoomStore((s) => s.sendTyping);
  const sendReaction = useRoomStore((s) => s.sendReaction);

  const [draft, setDraft] = useState('');
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const typingTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    endRef.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });
  }, [messages.length]);

  const handleChange = (val: string) => {
    setDraft(val);
    sendTyping(val.trim().length > 0);
    if (typingTimeout.current) clearTimeout(typingTimeout.current);
    typingTimeout.current = setTimeout(() => sendTyping(false), 2200);
  };

  const handleEmojiTap = (emoji: string, reaction: ReactionSymbol) => {
    setDraft((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${emoji} `);
    sendReaction(reaction);
    inputRef.current?.focus();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    sendChat(text);
    sendTyping(false);
    setDraft('');
  };

  const typingList = Object.values(typingNames);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {typingList.length > 0 && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-400/20 bg-emerald-950/25 px-3 py-1.5 text-[11px] text-emerald-200">
          <span className="flex items-center gap-2">
            <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399] animate-pulse" />
            <span>
              {typingList.slice(0, 2).join(', ')} {typingList.length > 1 ? 'are' : 'is'} writing...
            </span>
          </span>
          <span className="font-mono-num text-[9px] font-semibold tracking-[0.14em] text-emerald-400">LIVE</span>
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1 thin-scroll">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center">
            <p className="font-serif-display text-lg text-[var(--ink-primary)]">Quiet lounge</p>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">
              Say hello, drop a memory about the song, or send a live emoji reaction.
            </p>
          </div>
        ) : (
          messages.map((m) => {
            const mine = m.memberId === myId;
            return (
              <div key={m.id} className={`flex gap-2.5 ${mine ? 'flex-row-reverse text-right' : ''}`}>
                <span
                  className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-[#efe7e2]"
                  style={{ backgroundColor: m.avatarColor }}
                >
                  {m.displayName.slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0 max-w-[82%]">
                  <div className={`flex items-baseline gap-2 ${mine ? 'justify-end' : ''}`}>
                    <span className="text-[11px] text-[var(--ink-secondary)]">{mine ? 'You' : m.displayName}</span>
                    <span className="font-mono-num text-[10px] text-[var(--ink-muted)]">{formatClock(m.createdAtMs)}</span>
                  </div>
                  <p
                    className={`mt-1 inline-block rounded-2xl px-3.5 py-2 text-left text-xs leading-relaxed ${
                      mine
                        ? 'border border-[var(--brass-border)] bg-[var(--brass-soft)] text-[var(--ink-primary)]'
                        : 'border border-[var(--hairline)] bg-[rgba(239,231,226,0.04)] text-[var(--ink-primary)]'
                    }`}
                  >
                    {m.text}
                  </p>
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {/* Dedicated Emoji Studio (Live Room Burst + Quick Insert) */}
      <div className="rounded-2xl border border-[var(--aura-border)] bg-[rgba(18,10,11,0.55)] p-2.5">
        <p className="mb-2 text-[9px] font-semibold uppercase tracking-[0.18em] text-[var(--brass)]">
          Emoji Studio · Live Room Burst
        </p>
        <div className="grid grid-cols-8 gap-1.5">
          {LOUNGE_EMOJIS.map(({ emoji, label, reaction }) => (
            <motion.button
              key={emoji}
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.9 }}
              type="button"
              onClick={() => handleEmojiTap(emoji, reaction)}
              title={`${label} (inserts & bursts)`}
              aria-label={`Send ${label} emoji`}
              className="flex h-9 items-center justify-center rounded-xl border border-[var(--hairline)] bg-white/[0.04] text-base transition hover:border-[var(--brass-border)] hover:bg-[var(--brass-soft)]"
            >
              {emoji}
            </motion.button>
          ))}
        </div>
      </div>

      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 rounded-full border border-[var(--hairline)] bg-[rgba(18,12,11,0.72)] px-3.5 py-2 focus-within:border-[var(--brass-border)]"
      >
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => handleChange(e.target.value)}
          maxLength={600}
          placeholder="Message the room or tap an emoji..."
          className="flex-1 bg-transparent text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
        />
        <button
          type="submit"
          aria-label="Send message"
          className="brass-cta flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
        >
          <PaperPlaneTilt size={14} weight="fill" />
        </button>
      </form>
    </div>
  );
}
