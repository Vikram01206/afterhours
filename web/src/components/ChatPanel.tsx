import { useEffect, useRef, useState } from 'react';
import { PaperPlaneTilt, Trash } from '@phosphor-icons/react';
import { useRoomStore } from '../state/useRoomStore';

function formatClock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function ChatPanel() {
  const messages = useRoomStore((s) => s.messages);
  const typingNames = useRoomStore((s) => s.typingNames);
  const myId = useRoomStore((s) => s.you?.memberId);
  const isHost = useRoomStore((s) => s.you?.isHost ?? false);
  const hostOnlyControl = useRoomStore((s) => s.hostOnlyControl);
  const sendChat = useRoomStore((s) => s.sendChat);
  const sendTyping = useRoomStore((s) => s.sendTyping);
  const clearChat = useRoomStore((s) => s.clearChat);

  const [draft, setDraft] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);
  const typingTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    endRef.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });
  }, [messages.length]);

  useEffect(() => {
    if (messages.length === 0) setConfirmClear(false);
  }, [messages.length]);

  const handleChange = (val: string) => {
    setDraft(val);
    sendTyping(val.trim().length > 0);
    if (typingTimeout.current) clearTimeout(typingTimeout.current);
    typingTimeout.current = setTimeout(() => sendTyping(false), 2200);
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
  const canClear = messages.length > 0 && (!hostOnlyControl || isHost);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] uppercase tracking-[0.16em] text-[var(--ink-muted)]">
          Lounge Chat ({messages.length})
        </p>
        {canClear && (
          !confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="flex items-center gap-1 rounded-full border border-[var(--hairline)] px-2.5 py-1 text-[11px] text-[var(--ink-muted)] transition hover:border-red-400/40 hover:text-red-300"
            >
              <Trash size={11} weight="light" />
              <span>Clear</span>
            </button>
          ) : (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  clearChat();
                  setConfirmClear(false);
                }}
                className="rounded-full border border-red-400/40 bg-red-950/45 px-2.5 py-1 text-[11px] font-medium text-red-200 transition hover:bg-red-900/55"
              >
                Confirm Clear
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="rounded-full px-2 py-1 text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              >
                Cancel
              </button>
            </div>
          )
        )}
      </div>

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
              Say hello, drop a memory about the song, or ask what should spin next.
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

      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 rounded-full border border-[var(--hairline)] bg-[rgba(18,12,11,0.72)] px-3.5 py-2 focus-within:border-[var(--brass-border)]"
      >
        <input
          value={draft}
          onChange={(e) => handleChange(e.target.value)}
          maxLength={600}
          placeholder="Message the room..."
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
