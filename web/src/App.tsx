import { Suspense, lazy, useEffect, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import { useRoomStore } from './state/useRoomStore';

const loadRoom = () => import('./room/RoomPage');
const HomePage = lazy(() => import('./home/HomePage').then((m) => ({ default: m.HomePage })));
const RoomPage = lazy(() => loadRoom().then((m) => ({ default: m.RoomPage })));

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
    const onPopState = () => {
      const next = roomCodeFromPath();
      // The browser's Back button leaves the room just like our own button does.
      const { code, leaveRoom } = useRoomStore.getState();
      if (code && code.toUpperCase() !== next) leaveRoom();
      setActiveCode(next);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    // Have the room ready before anyone asks for it, so the needle can drop straight away.
    const t = setTimeout(() => {
      void loadRoom();
      void import('./three/needleScene');
    }, 2500);
    return () => clearTimeout(t);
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
      <Suspense fallback={<div className="min-h-dvh bg-field" aria-busy="true" />}>
        {activeCode ? <RoomPage code={activeCode} onLeave={leaveToLobby} /> : <HomePage onEnterRoom={enterRoom} />}
      </Suspense>
    </MotionConfig>
  );
}
