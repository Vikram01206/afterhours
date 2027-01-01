import { useEffect, useState } from 'react';
import { useRoomStore } from '../state/useRoomStore';
import { Button, Choice, Sheet, TextField } from './ui';

export function AuthSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const login = useRoomStore((s) => s.login);
  const register = useRoomStore((s) => s.register);
  const guestName = useRoomStore((s) => s.displayName);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState(guestName);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (guestName) setName(guestName);
  }, [open, guestName]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'register') await register({ email, displayName: name.trim() || 'Listener', password });
      else await login({ email, password });
      setPassword('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={mode === 'register' ? 'Make an account' : 'Sign in'}
      note="You don't need one to listen. It keeps your rooms on every device."
    >
      <form onSubmit={submit} className="space-y-4">
        <Choice
          label="Account"
          value={mode}
          onChange={(m) => {
            setMode(m);
            setError(null);
          }}
          options={[
            { value: 'login', label: 'Sign in' },
            { value: 'register', label: 'New account' },
          ]}
        />
        {mode === 'register' && (
          <TextField label="Your name" required maxLength={32} value={name} onChange={(e) => setName(e.target.value)} />
        )}
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <TextField
          label="Password"
          type="password"
          autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
          required
          minLength={mode === 'register' ? 8 : 1}
          hint={mode === 'register' ? 'At least 8 characters' : undefined}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error && (
          <p role="alert" className="text-base text-danger">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" busy={busy} className="w-full">
          {mode === 'register' ? 'Make the account' : 'Sign in'}
        </Button>
      </form>
    </Sheet>
  );
}
