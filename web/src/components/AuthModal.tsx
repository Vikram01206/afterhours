import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { SpinnerGap, X } from '@phosphor-icons/react';
import { useRoomStore } from '../state/useRoomStore';

export function AuthModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const login = useRoomStore((s) => s.login);
  const register = useRoomStore((s) => s.register);
  const defaultName = useRoomStore((s) => s.displayName);

  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [name, setName] = useState(defaultName);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open && defaultName) setName(defaultName);
    if (open) setError(null);
  }, [open, defaultName]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'register') {
        await register({ email, displayName: name.trim() || 'Listener', password });
      } else {
        await login({ email, password });
      }
      setPassword('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0c0a08]/78 p-4 backdrop-blur-md"
          onClick={(e) => e.target === e.currentTarget && onClose()}
          onKeyDown={(e) => e.key === 'Escape' && onClose()}
        >
          <motion.form
            initial={{ opacity: 0, scale: 0.94, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 8 }}
            transition={{ type: 'spring', stiffness: 340, damping: 28 }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="auth-modal-title"
            onSubmit={handleSubmit}
            className="glass-pill relative w-full max-w-md rounded-[2rem] p-7"
          >
            <button
              type="button"
              onClick={onClose}
              aria-label="Close account modal"
              className="absolute right-5 top-5 rounded-full p-1.5 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
            >
              <X size={16} weight="light" />
            </button>

            <span className="brand-wordmark text-xs text-[var(--brass)]">AFTERHOURS</span>
            <h3 id="auth-modal-title" className="font-serif-display mt-2 text-3xl text-[var(--ink-primary)]">
              {mode === 'register' ? 'Save your rooms' : 'Welcome back'}
            </h3>
            <p className="mt-1 text-xs text-[var(--ink-secondary)]">
              Accounts let you keep saved rooms, full song history, edit & delete anytime.
            </p>

            {/* Sliding toggle */}
            <div className="relative mt-5 grid grid-cols-2 rounded-full border border-[var(--hairline)] bg-[rgba(18,15,13,0.72)] p-1">
              {(['register', 'login'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setMode(m);
                    setError(null);
                  }}
                  className={`relative rounded-full py-1.5 text-xs transition-colors ${
                    mode === m ? 'text-[var(--brass)]' : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {mode === m && (
                    <motion.span
                      layoutId="auth-mode-pill"
                      transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                      className="absolute inset-0 rounded-full bg-[var(--brass-soft)] ring-1 ring-[var(--brass-border)]"
                    />
                  )}
                  <span className="relative z-10">{m === 'register' ? 'Create Account' : 'Sign In'}</span>
                </button>
              ))}
            </div>

            <div className="mt-5 space-y-3.5">
              {mode === 'register' && (
                <label className="block space-y-1">
                  <span className="text-[10px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">Display Name</span>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    maxLength={32}
                    placeholder="Devika"
                    className="w-full rounded-xl border border-[var(--hairline)] bg-[rgba(18,15,13,0.82)] px-3.5 py-2.5 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brass-border)] focus:outline-none"
                  />
                </label>
              )}

              <label className="block space-y-1">
                <span className="text-[10px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">Email</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  placeholder="you@example.com"
                  className="w-full rounded-xl border border-[var(--hairline)] bg-[rgba(18,15,13,0.82)] px-3.5 py-2.5 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brass-border)] focus:outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[10px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">Password</span>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={8}
                  placeholder="8+ characters"
                  className="w-full rounded-xl border border-[var(--hairline)] bg-[rgba(18,15,13,0.82)] px-3.5 py-2.5 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brass-border)] focus:outline-none"
                />
              </label>
            </div>

            {error && <p className="mt-3 text-xs text-red-300">{error}</p>}

            <motion.button
              whileTap={{ scale: 0.98 }}
              type="submit"
              disabled={busy}
              className="mt-6 flex w-full items-center justify-center gap-2 rounded-full bg-[var(--brass)] py-2.5 text-xs font-semibold text-[#181411] transition hover:bg-[var(--brass-hover)] disabled:opacity-50"
            >
              {busy && <SpinnerGap size={14} className="animate-spin" />}
              <span>{mode === 'register' ? 'Create Account' : 'Sign In'}</span>
            </motion.button>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
