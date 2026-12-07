import { useState } from 'react';
import type { Profile, RoomInfo } from './lib/types';
import { clearSession, getLegacyGuestName, loadSessionProfile } from './lib/auth';
import { loadCoins, migrateLegacyMyRooms, saveCoins, saveProfile } from './lib/profile';
import AuthScreen from './components/AuthScreen';
import Lobby from './components/Lobby';
import RoomView from './components/RoomView';

type View = { kind: 'lobby' } | { kind: 'room'; room: RoomInfo; isHost: boolean };

export default function App() {
  const [profile, setProfile] = useState<Profile | null>(() => {
    migrateLegacyMyRooms();
    return loadSessionProfile();
  });
  const [coins, setCoins] = useState<number>(() => loadCoins());
  const [view, setView] = useState<View>({ kind: 'lobby' });
  const [legacyName] = useState<string | null>(() => getLegacyGuestName());

  const updateProfile = (p: Profile) => {
    setProfile(p);
    saveProfile(p);
  };

  const updateCoins = (n: number) => {
    setCoins(n);
    saveCoins(n);
  };

  /** Soma XP ao perfil logado (nível/progresso, 100% local). */
  const awardXp = (n: number) => {
    setProfile((cur) => {
      if (!cur) return cur;
      const next = { ...cur, xp: (cur.xp ?? 0) + n };
      saveProfile(next);
      return next;
    });
  };

  const logout = () => {
    clearSession();
    setProfile(null);
    setView({ kind: 'lobby' });
  };

  // Sem sessão: tela de acesso (login/cadastro).
  if (!profile) {
    return (
      <AuthScreen
        legacyName={legacyName}
        onAuth={(p) => {
          setProfile(p);
          setView({ kind: 'lobby' });
        }}
      />
    );
  }

  if (view.kind === 'room') {
    return (
      <RoomView
        key={view.room.code + (view.isHost ? '-host' : '')}
        room={view.room}
        profile={profile}
        coins={coins}
        isHost={view.isHost}
        onCoinsChange={updateCoins}
        onAwardXp={awardXp}
        onLeave={() => setView({ kind: 'lobby' })}
      />
    );
  }

  return (
    <Lobby
      profile={profile}
      coins={coins}
      onProfileChange={updateProfile}
      onCoinsChange={updateCoins}
      onJoin={(room, isHost) => setView({ kind: 'room', room, isHost })}
      onLogout={logout}
    />
  );
}
