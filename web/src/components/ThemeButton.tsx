import { Moon, Sun } from '@phosphor-icons/react';
import { usePrefs } from '../lib/prefs';
import { useNight } from '../lib/theme';
import { IconButton } from './ui';

/** One tap between day and night. Following the device again is in the settings. */
export function ThemeButton() {
  const night = useNight();
  const setTheme = usePrefs((s) => s.setTheme);
  return (
    <IconButton label={night ? 'Switch to light' : 'Switch to dark'} onClick={() => setTheme(night ? 'day' : 'night')}>
      {night ? <Sun size={23} /> : <Moon size={23} />}
    </IconButton>
  );
}
