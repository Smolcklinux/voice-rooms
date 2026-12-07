import { useState } from 'react';
import type { Profile, RoomInfo } from './lib/types';
import { loadCoins, loadProfile, saveCoins, saveProfile } from './lib/profile';
import Lobby from './components/Lobby';
import RoomView from './components/RoomView';

type View = { kind: 'lobby' } | { kind: 'room'; room: RoomInfo; isHost: boolean };

export default function App() {
  const [profile, setProfile] = useState<Profile>(() => loadProfile());
  const [coins, setCoins] = useState<number>(() => loadCoins());
  const [view, setView] = useState<View>({ kind: 'lobby' });

  const updateProfile = (p: Profile) => {
    setProfile(p);
    saveProfile(p);
  };

  const updateCoins = (n: number) => {
    setCoins(n);
    saveCoins(n);
  };

  if (view.kind === 'room') {
    return (
      <RoomView
        key={view.room.code + (view.isHost ? '-host' : '')}
        room={view.room}
        profile={profile}
        coins={coins}
        isHost={view.isHost}
        onCoinsChange={updateCoins}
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
    />
  );
}
