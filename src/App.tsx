import { useEffect, useRef, useState } from 'react';
import type { Profile, RoomInfo } from './lib/types';
import {
  clearSession,
  getLegacyGuestName,
  loadGoogleSessionProfile,
  loadSessionProfile,
  signOutFromCloud,
  syncSessionProfileToCloud,
} from './lib/auth';
import { loadCoins, migrateLegacyMyRooms, saveCoins, saveProfile } from './lib/profile';
import { syncCoinsXp } from './lib/db';
import { markAppOpen, setTasksOwner } from './lib/social';
import AuthScreen from './components/AuthScreen';
import Festa from './components/Festa';
import RoomView from './components/RoomView';
import BottomNav from './components/BottomNav';
import type { TabId } from './components/BottomNav';
import Planet from './components/Planet';
import EuTab from './components/EuTab';
import Momento from './components/Momento';
import Mensagem from './components/Mensagem';

type View = { kind: 'lobby' } | { kind: 'room'; room: RoomInfo; isHost: boolean };

export default function App() {
  const [profile, setProfile] = useState<Profile | null>(() => {
    migrateLegacyMyRooms();
    return loadSessionProfile();
  });
  const [coins, setCoins] = useState<number>(() => loadCoins());
  const [view, setView] = useState<View>({ kind: 'lobby' });
  const [tab, setTab] = useState<TabId>('planeta');
  const [festaTab, setFestaTab] = useState<'popularidade' | 'jogos'>('popularidade');
  const [legacyName] = useState<string | null>(() => getLegacyGuestName());
  // Volta do OAuth do Google: sem sessão local, verifica a sessão do Supabase.
  const [checkingGoogle, setCheckingGoogle] = useState(() => profile === null);

  useEffect(() => {
    if (profile) {
      setCheckingGoogle(false);
      return;
    }
    let alive = true;
    void loadGoogleSessionProfile().then((p) => {
      if (!alive) return;
      if (p) setProfile(p);
      setCheckingGoogle(false);
    });
    return () => {
      alive = false;
    };
    // só na abertura do app
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Conta criada antes do Supabase (ou offline): espelha o perfil na nuvem
  // quando as chaves estiverem configuradas (corrige o UID se houve colisão).
  // Roda uma vez por conta logada (vale também para quem entrou com Google).
  const bootedUidRef = useRef<string | null>(null);
  useEffect(() => {
    if (!profile) return;
    if (bootedUidRef.current === profile.uid) return;
    bootedUidRef.current = profile.uid;
    setTasksOwner(profile.uid);
    markAppOpen();
    void syncSessionProfileToCloud(profile).then((next) => {
      if (next) setProfile(next);
    });
  }, [profile]);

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
    void signOutFromCloud();
    setProfile(null);
    setView({ kind: 'lobby' });
    setTab('planeta');
  };

  const joinRoom = (room: RoomInfo, isHost: boolean) => setView({ kind: 'room', room, isHost });

  /** Troca de aba pela navegação inferior (Festa sempre abre em Popularidade). */
  const goTab = (t: TabId) => {
    if (t === 'festa') setFestaTab('popularidade');
    setTab(t);
  };

  // Sem sessão: tela de acesso (login/cadastro).
  if (!profile) {
    if (checkingGoogle) {
      return (
        <div className="flex min-h-full flex-col items-center justify-center bg-ink px-6 text-center">
          <p className="text-lg font-bold text-paper">Fallou Chat Voice</p>
          <p className="mt-2 text-sm text-faint/70">Verificando sua sessão...</p>
        </div>
      );
    }
    return (
      <AuthScreen
        legacyName={legacyName}
        onAuth={(p) => {
          setProfile(p);
          setView({ kind: 'lobby' });
          setTab('planeta');
        }}
      />
    );
  }

  // Dentro da sala: a sala ocupa a tela toda (sem navegação inferior);
  // ao sair, volta para a aba em que estava.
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
    <div className="min-h-full">
      {tab === 'planeta' && (
        <Planet
          profile={profile}
          coins={coins}
          onCoinsChange={updateCoins}
          onJoin={joinRoom}
          onGoFesta={() => {
            setFestaTab('popularidade');
            setTab('festa');
          }}
          onGoGames={() => {
            setFestaTab('jogos');
            setTab('festa');
          }}
        />
      )}
      {tab === 'festa' && (
        <Festa
          key={festaTab}
          initialTab={festaTab}
          profile={profile}
          coins={coins}
          onProfileChange={updateProfile}
          onCoinsChange={updateCoins}
          onJoin={joinRoom}
          onLogout={logout}
        />
      )}
      {tab === 'momento' && <Momento profile={profile} />}
      {tab === 'mensagem' && <Mensagem profile={profile} onJoinRoom={joinRoom} />}
      {tab === 'eu' && (
        <EuTab
          profile={profile}
          coins={coins}
          onProfileChange={updateProfile}
          onCoinsChange={updateCoins}
          onAwardXp={awardXp}
          onJoinRoom={joinRoom}
          onLogout={logout}
        />
      )}
      <BottomNav tab={tab} onTab={goTab} />
    </div>
  );
}
