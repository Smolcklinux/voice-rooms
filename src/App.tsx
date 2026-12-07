import { useEffect, useState } from 'react';
import type { Profile, RoomInfo } from './lib/types';
import { clearSession, getLegacyGuestName, loadSessionProfile, syncSessionProfileToCloud } from './lib/auth';
import { loadCoins, migrateLegacyMyRooms, saveCoins, saveProfile } from './lib/profile';
import { syncCoinsXp } from './lib/db';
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

  // Conta criada antes do Supabase (ou offline): espelha o perfil na nuvem
  // quando as chaves estiverem configuradas (corrige o UID se houve colisão).
  useEffect(() => {
    if (!profile) return;
    void syncSessionProfileToCloud(profile).then((next) => {
      if (next) setProfile(next);
    });
    // só na abertura do app
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateProfile = (p: Profile) => {
    setProfile(p);
    saveProfile(p);
  };

  const updateCoins = (n: number) => {
    setCoins(n);
    saveCoins(n);
    if (profile) void syncCoinsXp(profile.uid, n, profile.xp ?? 0);
  };

  /** Soma XP ao perfil logado (nível/progresso, 100% local). */
  const awardXp = (n: number) => {
    if (!profile) return;
    const next = { ...profile, xp: (profile.xp ?? 0) + n };
    setProfile(next);
    saveProfile(next);
    void syncCoinsXp(next.uid, coins, next.xp ?? 0);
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
