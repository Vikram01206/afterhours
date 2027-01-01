import { useRef } from 'react';
import { ROOM_CODE_LENGTH, cleanRoomCode } from '@afterhours/shared';

/**
 * Six boxes, like a one-time code. It is really one text field underneath, so
 * paste, autofill, backspace and phone number pads all behave normally.
 */
export function CodeInput({
  value,
  onChange,
  onComplete,
  busy,
}: {
  value: string;
  onChange: (code: string) => void;
  /** Called with a finished code, or with an older code or room link that was pasted in. */
  onComplete: (code: string) => void;
  busy?: boolean;
}) {
  const input = useRef<HTMLInputElement | null>(null);
  return (
    <div className="group relative inline-flex gap-2" onClick={() => input.current?.focus()}>
      <input
        ref={input}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        aria-label={`Room code, ${ROOM_CODE_LENGTH} digits`}
        maxLength={80}
        disabled={busy}
        value={value}
        onChange={(e) => {
          const raw = e.target.value;
          const older = /[A-Z]{3}-[A-Z0-9]{6}/i.exec(raw);
          const link = /\/room\/([^/?#\s]+)/i.exec(raw);
          if (older || link) {
            onComplete(cleanRoomCode(link ? decodeURIComponent(link[1]!) : older![0]));
            return;
          }
          const digits = raw.replace(/\D/g, '').slice(0, ROOM_CODE_LENGTH);
          onChange(digits);
          if (digits.length === ROOM_CODE_LENGTH && digits !== value) onComplete(digits);
        }}
        className="absolute inset-0 z-10 h-full w-full cursor-text bg-transparent text-transparent caret-transparent opacity-0"
      />
      {Array.from({ length: ROOM_CODE_LENGTH }, (_, i) => {
        const next = i === Math.min(value.length, ROOM_CODE_LENGTH - 1);
        return (
          <span
            key={i}
            aria-hidden="true"
            className={`font-serif flex h-14 w-10 items-center justify-center rounded-plate bg-deep/60 text-[1.75rem] ring-1 ring-accent/45 transition ring-inset sm:w-11 ${
              i === 3 ? 'ml-2.5' : ''
            } ${next ? 'group-focus-within:ring-2 group-focus-within:ring-accent' : ''} ${busy ? 'animate-pulse' : ''}`}
          >
            {value[i] ?? ''}
          </span>
        );
      })}
    </div>
  );
}
