import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PaperPlaneRight, Trash } from '@phosphor-icons/react';
import { Avatar, Button, IconButton } from '../components/ui';
import { useLocked } from '../lib/hooks';
import { langOf } from '../lib/titles';
import { useRoomStore } from '../state/useRoomStore';
import { EmojiPicker } from './EmojiPicker';

const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
/** Messages this close together from one person read as one. */
const GROUP_MS = 4 * 60_000;
const MAX_LENGTH = 600;

export function ChatPanel() {
  const messages = useRoomStore((s) => s.messages);
  const typing = useRoomStore((s) => s.typingNames);
  const myId = useRoomStore((s) => s.you?.memberId);
  const sendChat = useRoomStore((s) => s.sendChat);
  const sendTyping = useRoomStore((s) => s.sendTyping);
  const clearChat = useRoomStore((s) => s.clearChat);
  const locked = useLocked();
  const [draft, setDraft] = useState('');
  const [confirming, setConfirming] = useState(false);
  const list = useRef<HTMLDivElement | null>(null);
  const field = useRef<HTMLInputElement | null>(null);
  /** Where the cursor belongs after an emoji goes in. Changing the text would send it to the end. */
  const caret = useRef<number | null>(null);
  const stop = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [messages.length]);

  useEffect(
    () => () => {
      if (stop.current) clearTimeout(stop.current);
    },
    [],
  );

  const write = (text: string) => {
    setDraft(text);
    sendTyping(text.trim().length > 0);
    if (stop.current) clearTimeout(stop.current);
    stop.current = setTimeout(() => sendTyping(false), 2200);
  };

  /** Put an emoji where the cursor is, and leave the cursor after it. */
  const addEmoji = (emoji: string) => {
    const el = field.current;
    const from = el?.selectionStart ?? draft.length;
    const next = draft.slice(0, from) + emoji + draft.slice(el?.selectionEnd ?? from);
    if (next.length > MAX_LENGTH) return;
    caret.current = from + emoji.length;
    write(next);
  };

  useLayoutEffect(() => {
    if (caret.current === null) return;
    field.current?.focus();
    field.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [draft]);

  const names = Object.values(typing);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={list} className="scroll-area min-h-0 flex-1 px-4" role="log" aria-label="Chat">
        {messages.length === 0 ? (
          <p className="font-serif flex h-full items-center justify-center px-8 text-center text-xl text-balance text-ink-2">
            Nobody has said anything yet. Start with the song.
          </p>
        ) : (
          <>
            {!locked && (
              <div className="flex justify-center gap-2 py-3">
                {confirming ? (
                  <>
                    <Button
                      size="sm"
                      kind="danger"
                      onClick={() => {
                        clearChat();
                        setConfirming(false);
                      }}
                    >
                      Clear it for everyone
                    </Button>
                    <Button size="sm" kind="quiet" onClick={() => setConfirming(false)}>
                      Keep it
                    </Button>
                  </>
                ) : (
                  <IconButton label="Clear the chat" size={36} onClick={() => setConfirming(true)}>
                    <Trash size={18} />
                  </IconButton>
                )}
              </div>
            )}
            {messages.map((m, i) => {
              const prev = messages[i - 1];
              const grouped = prev?.memberId === m.memberId && m.createdAtMs - prev.createdAtMs < GROUP_MS;
              const mine = m.memberId === myId;
              return (
                <div key={m.id} className={`flex gap-2.5 ${mine ? 'justify-end' : ''} ${grouped ? 'mt-1' : 'mt-5'}`}>
                  {!mine && (
                    <span className="w-8 shrink-0">{!grouped && <Avatar name={m.displayName} color={m.avatarColor} size={32} />}</span>
                  )}
                  <div className={`max-w-[80%] ${mine ? 'text-right' : ''}`}>
                    {!grouped && (
                      <p className="mb-1 text-sm text-ink-3">
                        {mine ? '' : `${m.displayName}, `}
                        {time(m.createdAtMs)}
                      </p>
                    )}
                    <p
                      lang={langOf(m.text)}
                      className={`inline-block rounded-plate px-3.5 py-2 text-left text-base break-words [overflow-wrap:anywhere] ${
                        mine ? 'bg-ink text-sheet' : 'bg-raised'
                      }`}
                    >
                      {m.text}
                    </p>
                  </div>
                </div>
              );
            })}
          </>
        )}
      </div>

      <p className="h-7 truncate px-5 pt-1.5 text-sm text-ink-3" aria-live="polite">
        {names.length === 1 ? `${names[0]} is typing` : names.length > 1 ? `${names.length} people are typing` : ''}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!draft.trim()) return;
          sendChat(draft.trim());
          sendTyping(false);
          setDraft('');
        }}
        className="relative mx-4 mb-4 flex h-12 items-center border-b-[1.5px] border-ink pl-1.5 focus-within:border-mark focus-within:shadow-[0_1.5px_0_var(--mark)]"
      >
        <input
          type="text"
          value={draft}
          ref={field}
          maxLength={MAX_LENGTH}
          onChange={(e) => write(e.target.value)}
          aria-label="Message"
          placeholder="Say something"
          className="h-full min-w-0 flex-1 bg-transparent text-base placeholder:text-ink-3"
        />
        <EmojiPicker onPick={addEmoji} />
        <IconButton type="submit" label="Send" active={draft.trim().length > 0}>
          <PaperPlaneRight size={20} weight="fill" />
        </IconButton>
      </form>
    </div>
  );
}
