import { useEffect, useRef, useState } from 'react';
import { Smiley } from '@phosphor-icons/react';
import { IconButton } from '../components/ui';

const list = (s: string) => s.split(' ');
const GROUPS = [
  { name: 'Faces', emoji: list('😂 🤣 😊 😍 🥰 😘 😎 🤩 🥳 😜 🤪 😏 😅 😇 🙂 😉 😋 🤗 🤭 🤔 🫠 🙄 😴 🥱 😭 😢 🥺 😤 😡 🤯 😱 🫣 😬 🤐 🤫 🤡 👻 💀 🙈 😺') },
  { name: 'Love', emoji: list('❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❤️‍🔥 💖 💗 💓 💞 💕 💘 💝 💌 💋 🌹 💐 🫶 😻') },
  { name: 'Hands', emoji: list('👍 👎 👏 🙌 🙏 🤝 ✌️ 🤞 🤟 🤘 👌 🤌 👊 ✊ 💪 👋 🫡 👉 👈 👆 👇 🫰 ✍️ 🤷') },
  { name: 'Music and party', emoji: list('🎵 🎶 🎧 🎤 🎸 🥁 🎹 🎷 🎺 🎻 📻 🔊 💿 🕺 💃 🪩 🎉 🎊 🥂 🍻 🔥 ✨ 💯 ⭐ 🌟 💥 🎬 🏆') },
  { name: 'Everything else', emoji: list('☕ 🍵 🍕 🍔 🍿 🍫 🍦 🥭 🌶️ 🍛 🌧️ ☔ ⛈️ 🌈 ☀️ 🌙 🌊 🌴 🌸 🦋 🐶 🐱 🐘 🦚 🚗 🛺 ✈️ 🏠 ⏰ 📱 🎮 🏏 ⚽ 🎁 💤 👀 ✅ ❌ ❓ ❗') },
];
const RECENT_KEY = 'afterhours:emoji';
const COLUMNS = 8;

function readRecent(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown;
    return Array.isArray(saved) ? saved.filter((e): e is string => typeof e === 'string').slice(0, COLUMNS * 2) : [];
  } catch {
    return [];
  }
}

/** Emoji for people on a computer. Phones already have them on the keyboard, so the button stays away there. */
export function EmojiPicker({ onPick }: { onPick: (emoji: string) => void }) {
  const [open, setOpen] = useState(false);
  const [recent, setRecent] = useState(readRecent);
  const root = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const pick = (emoji: string) => {
    onPick(emoji);
    const next = [emoji, ...readRecent().filter((e) => e !== emoji)].slice(0, COLUMNS * 2);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      // Private mode: they are just not remembered
    }
  };

  const arrows = (e: React.KeyboardEvent) => {
    const by = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLUMNS, ArrowUp: -COLUMNS }[e.key];
    if (!by) return;
    const all = [...(root.current?.querySelectorAll<HTMLElement>('[data-emoji]') ?? [])];
    const to = all[all.indexOf(document.activeElement as HTMLElement) + by];
    if (to) {
      e.preventDefault();
      to.focus();
    }
  };

  const groups = recent.length ? [{ name: 'Lately', emoji: recent }, ...GROUPS] : GROUPS;
  return (
    <div ref={root} className="hidden [@media(pointer:fine)]:block">
      <IconButton
        label="Emoji"
        active={open}
        aria-expanded={open}
        onClick={() => {
          setRecent(readRecent());
          setOpen(!open);
        }}
      >
        <Smiley size={24} />
      </IconButton>
      {open && (
        <div
          role="group"
          aria-label="Emoji"
          onKeyDown={arrows}
          className="paper scroll-area absolute inset-x-0 bottom-[calc(100%+10px)] z-20 max-h-72 border-[1.5px] border-ink p-3"
        >
          {groups.map((g) => (
            <section key={g.name} className="mb-3 last:mb-0">
              <h4 className="font-serif mb-1 text-base">{g.name}</h4>
              <div className="grid grid-cols-8">
                {g.emoji.map((e) => (
                  <button
                    key={e}
                    type="button"
                    data-emoji
                    aria-label={e}
                    onClick={() => pick(e)}
                    className="flex aspect-square items-center justify-center rounded-plate text-2xl leading-none transition hover:scale-115 hover:bg-raised"
                  >
                    {e}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
