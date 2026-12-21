import { useEffect, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import { LobbyPage } from './pages/LobbyPage';
import { RoomPage } from './pages/RoomPage';
import { useRoomStore } from './state/useRoomStore';

function roomCodeFromPath(): string | null {
  const match = /^\/room\/([^/]+)/i.exec(window.location.pathname);
  return match ? decodeURIComponent(match[1]!).toUpperCase() : null;
}

export function App() {
  const [activeCode, setActiveCode] = useState<string | null>(() => roomCodeFromPath());
  const initAuth = useRoomStore((s) => s.initAuth);

  useEffect(() => {
    void initAuth();
  }, [initAuth]);

  useEffect(() => {
    const onPopState = () => setActiveCode(roomCodeFromPath());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const enterRoom = (code: string) => {
    const upper = code.toUpperCase();
    window.history.pushState({}, '', `/room/${encodeURIComponent(upper)}`);
    setActiveCode(upper);
  };

  const leaveToLobby = () => {
    window.history.pushState({}, '', '/');
    setActiveCode(null);
  };

  return (
    <MotionConfig reducedMotion="user" transition={{ type: 'spring', stiffness: 320, damping: 28 }}>
      {activeCode ? <RoomPage code={activeCode} onLeave={leaveToLobby} /> : <LobbyPage onEnterRoom={enterRoom} />}
    </MotionConfig>
  );
}
