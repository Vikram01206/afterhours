import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import { App } from './App';
import { pressInks } from './lib/ink';
import { startTheme } from './lib/theme';
import { startVersionWatch } from './lib/version';

startTheme();
pressInks();
if (import.meta.env.PROD) startVersionWatch();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Lets sync be measured from the console while developing. Left out of real builds.
if (import.meta.env.DEV) {
  void Promise.all([import('./state/useRoomStore'), import('./audio/engine')]).then(([{ useRoomStore }, { audioEngine }]) => {
    Object.assign(window, { afterhours: { room: useRoomStore, audio: audioEngine } });
  });
}
