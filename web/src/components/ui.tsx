import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CircleNotch, MusicNote, X } from '@phosphor-icons/react';
import { formatTime, type UnifiedTrack } from '@afterhours/shared';
import { resolveArtworkUrl } from '../config';
import { holdScroll } from '../lib/smooth';
import { langOf, splitTitle } from '../lib/titles';

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

type ButtonKind = 'primary' | 'quiet' | 'outline' | 'danger';

const KINDS: Record<ButtonKind, string> = {
  primary: 'bg-accent text-on-accent hover:brightness-110',
  quiet: 'bg-raised text-ink hover:brightness-105',
  outline: 'text-ink ring-[1.5px] ring-inset ring-ink hover:bg-ink hover:text-field',
  danger: 'text-danger ring-[1.5px] ring-inset ring-danger hover:bg-danger hover:text-field',
};

export function Button({
  kind = 'primary',
  size = 'md',
  busy,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: ButtonKind; size?: 'sm' | 'md' | 'lg'; busy?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      disabled={rest.disabled || busy}
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-2 rounded-plate font-semibold whitespace-nowrap transition duration-200 active:scale-[0.98] disabled:opacity-50',
        size === 'sm' ? 'h-9 px-3.5 text-sm' : size === 'lg' ? 'h-13 px-7 text-base' : 'h-11 px-5 text-[0.9375rem]',
        KINDS[kind],
        className,
      )}
    >
      {busy && <CircleNotch size={18} weight="bold" className="animate-spin" />}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  active,
  size = 44,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean; size?: number }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      {...rest}
      style={{ width: size, height: size }}
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-full transition duration-200 active:scale-90 disabled:opacity-35',
        active ? 'bg-ink text-field' : 'text-ink-2 hover:bg-raised hover:text-ink',
        className,
      )}
    >
      {children}
    </button>
  );
}

export function TextField({
  label,
  hint,
  className,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="block text-sm font-medium text-ink-2">{label}</span>
      <input
        type="text"
        {...rest}
        className="h-11 w-full border-b-[1.5px] border-ink bg-transparent text-lg text-ink transition placeholder:text-ink-3/85 focus:border-mark focus:shadow-[0_1.5px_0_var(--mark)]"
      />
      {hint && <span className="mt-1.5 block text-sm text-ink-3">{hint}</span>}
    </label>
  );
}

export function Toggle({
  label,
  note,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  note?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className={cx('flex items-center justify-between gap-4 py-2.5', disabled && 'opacity-50')}>
      <span>
        <span className="block text-base font-medium">{label}</span>
        {note && <span className="block text-sm text-ink-3">{note}</span>}
      </span>
      <span className="relative inline-flex shrink-0">
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          className="peer absolute inset-0 z-10 cursor-pointer opacity-0"
        />
        <span className="h-7 w-12 rounded-full ring-[1.5px] ring-ink transition ring-inset peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink" />
        <span className="absolute top-1 left-1 h-5 w-5 rounded-full bg-ink transition duration-300 peer-checked:translate-x-5" />
      </span>
    </label>
  );
}

/** Pick one of a few. Used for small sets where every option should be visible. */
export function Choice<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-plate p-1 ring-[1.5px] ring-ink ring-inset">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          className={cx(
            'relative h-9 flex-1 rounded-[2px] px-2.5 text-sm font-semibold whitespace-nowrap transition-colors',
            o.value === value ? 'text-field' : 'text-ink-2 hover:text-ink',
          )}
        >
          {o.value === value && (
            <motion.span
              layoutId={id}
              transition={{ type: 'spring', stiffness: 420, damping: 36 }}
              className="absolute inset-0 rounded-[1px] bg-ink"
            />
          )}
          <span className="relative">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

/** A dialog that rises from the bottom on phones and sits in the middle on bigger screens. */
export function Sheet({
  open,
  onClose,
  title,
  note,
  wide,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  note?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const release = holdScroll();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab' || !panel.current) return;
      const items = [...panel.current.querySelectorAll<HTMLElement>('button, input, a[href], [tabindex="0"]')].filter(
        (el) => !el.hasAttribute('disabled'),
      );
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    const t = window.setTimeout(() => {
      if (panel.current && !panel.current.contains(document.activeElement)) panel.current.focus();
    }, 30);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('keydown', onKey, true);
      release();
      before?.focus?.();
    };
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 sm:items-center sm:p-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onPointerDown={(e) => e.target === e.currentTarget && onClose()}
        >
          <motion.div
            ref={panel}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            data-lenis-prevent
            initial={{ y: 60, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 40, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 380, damping: 36 }}
            className={cx(
              'paper scroll-area max-h-[92dvh] w-full p-7 pb-[max(1.75rem,env(safe-area-inset-bottom))] outline-[1.5px] -outline-offset-8 outline-ink sm:p-10',
              wide ? 'sm:max-w-2xl' : 'sm:max-w-md',
            )}
          >
            <div className="mb-6 flex items-start justify-between gap-4">
              <div>
                <h2 id={titleId} className="display text-[2rem] sm:text-4xl">
                  {title}
                </h2>
                {note && <p className="mt-2 text-base text-ink-2">{note}</p>}
              </div>
              <IconButton label="Close" onClick={onClose} className="-mt-1 -mr-2">
                <X size={22} />
              </IconButton>
            </div>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Flat ink pairs for people, so a row of faces looks printed too. */
const FACES = [
  ['var(--red)', 'var(--black)'],
  ['var(--black)', 'var(--sheet)'],
  ['#e5ab3b', 'var(--black)'],
  ['#3f6f73', 'var(--sheet)'],
  ['#eaa08c', 'var(--black)'],
  ['var(--sheet)', 'var(--black)'],
] as const;

export function Avatar({ name, color, size = 36 }: { name: string; color: string; size?: number }) {
  // The server gives everyone a colour. Here it only decides which pair they get.
  const pick = [...color].reduce((n, ch) => n * 31 + ch.charCodeAt(0), 7) >>> 0;
  const [ground, ink] = FACES[pick % FACES.length]!;
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center rounded-full font-serif leading-none ring-[1.5px] ring-black"
      style={{ width: size, height: size, backgroundColor: ground, color: ink, fontSize: size * 0.48 }}
    >
      {(name.trim()[0] ?? '?').toUpperCase()}
    </span>
  );
}

/**
 * A cover picture, or nothing at all: never the browser's broken-picture mark. Whatever
 * is behind it shows until it has loaded.
 */
export function CoverImage({ url, px, lazy }: { url: string | null | undefined; px: number; lazy?: boolean }) {
  const wanted = resolveArtworkUrl(url, px);
  const plain = resolveArtworkUrl(url);
  // Try the size we want, then the ordinary one. Remembered per address, so one bad cover
  // never hides the next song's.
  const [failed, setFailed] = useState<string[]>([]);
  const [loaded, setLoaded] = useState<string | null>(null);
  const src = [wanted, plain, url?.startsWith('http') ? url : null].find((u) => u && !failed.includes(u)) ?? null;
  if (!src) return null;
  return (
    <img
      key={src}
      src={src}
      alt=""
      draggable={false}
      loading={lazy ? 'lazy' : 'eager'}
      // Google counts cover requests per website and turns busy ones away. Not saying which
      // website is asking avoids that.
      referrerPolicy="no-referrer"
      onLoad={() => setLoaded(src)}
      onError={() => setFailed((f) => [...f, src])}
      className={cx('absolute inset-0 h-full w-full object-cover', loaded !== src && 'opacity-0')}
    />
  );
}

export function Cover({ url, size, className }: { url: string | null | undefined; size?: number; className?: string }) {
  return (
    <span
      className={cx('relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[2px] bg-raised text-ink-3', className)}
      style={size ? { width: size, height: size } : undefined}
    >
      <MusicNote size={size ? size * 0.42 : 40} />
      <CoverImage url={url} px={size ? 226 : 900} lazy={Boolean(size)} />
    </span>
  );
}

const SOURCE_NAME: Record<UnifiedTrack['source'], string> = {
  youtube: 'YouTube',
  audius: 'Audius',
  archive: 'Archive',
  addon: 'Add-on',
  upload: 'Upload',
  itunes: 'Preview',
};

/** Where a track plays from and how good it really is. */
export function trackQuality(track: UnifiedTrack, wantBest: boolean): { text: string; lossless: boolean } {
  if (track.losslessLabel && (wantBest || track.source === 'upload')) return { text: track.losslessLabel, lossless: true };
  return { text: SOURCE_NAME[track.source], lossless: false };
}

export function TrackRow({
  track,
  detail,
  onPress,
  pressLabel,
  badge,
  number,
  children,
}: {
  track: UnifiedTrack;
  /** Place in the running order. */
  number?: number;
  detail?: ReactNode;
  onPress?: () => void;
  pressLabel?: string;
  badge?: ReactNode;
  children?: ReactNode;
}) {
  const { title, note } = splitTitle(track.title);
  const body = (
    <>
      {number !== undefined && <span className="font-serif nums w-5 text-right text-base text-ink-3">{number}</span>}
      <Cover url={track.artworkUrl} size={48} />
      <span className="min-w-0 flex-1 text-left">
        <span className="font-serif block truncate text-[1.0625rem] leading-snug text-ink" lang={langOf(title)}>
          {title}
        </span>
        <span className="flex items-center gap-2 text-sm text-ink-3">
          {badge}
          <span className="truncate">
            {detail ?? (
              <>
                {note && <span className="aside">{note}, </span>}
                {track.artist}
                {track.durationSec ? <span className="nums">, {formatTime(track.durationSec)}</span> : null}
              </>
            )}
          </span>
        </span>
      </span>
    </>
  );
  return (
    <div className="group flex items-center gap-0.5 border-b border-line/50 pr-1 transition-colors hover:bg-raised/80">
      {onPress ? (
        <button
          type="button"
          onClick={onPress}
          aria-label={pressLabel}
          className="flex min-w-0 flex-1 items-center gap-3 px-2 py-2.5"
        >
          {body}
        </button>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-3 px-2 py-2.5">{body}</div>
      )}
      {children}
    </div>
  );
}

export function LosslessBadge({ text }: { text: string }) {
  return (
    <span className="nums shrink-0 rounded-[2px] px-1.5 text-xs leading-5 font-semibold text-mark ring-[1.5px] ring-mark ring-inset">{text}</span>
  );
}
