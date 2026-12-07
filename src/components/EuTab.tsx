import { useEffect, useState } from 'react';
import type { Profile, RoomInfo } from '../lib/types';
import { AVATAR_COLORS, avatarInitial } from '../lib/types';
import { levelFromXp } from '../lib/level';
import { fetchMyRoom, syncProfile } from '../lib/roomsApi';
import { AvatarBadge, Icon } from './icons';
import RoomEdit from './RoomEdit';

interface EuTabProps {
  profile: Profile;
  coins: number;
  onProfileChange: (p: Profile) => void;
  onLogout: () => void;
}

const PROVIDER_LABEL: Record<string, string> = {
  email: 'E-mail',
  google: 'Google',
  apple: 'Apple',
};

/**
 * Aba Eu: o perfil atual do usuário (mesmos dados do modal de perfil do
 * lobby, agora como tela própria). O conteúdo completo — seguidores,
 * carteira, momentos do perfil — vem na Parte 3.
 */
export default function EuTab({ profile, coins, onProfileChange, onLogout }: EuTabProps) {
  const [toast, setToast] = useState('');
  const [myRoom, setMyRoom] = useState<RoomInfo | null>(null);
  const [showEditRoom, setShowEditRoom] = useState(false);
  const level = levelFromXp(profile.xp ?? 0);

  useEffect(() => {
    void fetchMyRoom(profile.uid).then((r) => {
      if (r) setMyRoom(r);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2600);
  };

  return (
    <div className="min-h-full bg-ink pb-24">
      <header className="border-b border-paper/10 bg-ink/90">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold leading-tight text-paper">Eu</h1>
            <p className="text-xs text-faint/60">Seu perfil no Fallou Chat Voice</p>
          </div>
          <span className="flex items-center gap-1.5 rounded-full bg-paper/10 px-3 py-1.5 text-sm font-bold text-mist ring-1 ring-paper/20">
            <Icon name="coins" size={16} />
            {coins.toLocaleString('pt-BR')}
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-5">
        <div className="flex items-center gap-4">
          <AvatarBadge name={profile.name} color={profile.color} size={72} fontSize={30} />
          <div className="min-w-0">
            <p className="truncate text-lg font-bold text-paper">{profile.name}</p>
            <p className="mt-0.5 text-sm text-faint/70">
              UID: <span className="font-bold text-paper">{profile.uid}</span>
              {profile.isAdmin && (
                <span className="ml-2 rounded-full bg-paper/10 px-2 py-0.5 text-[11px] font-bold text-mist ring-1 ring-paper/20">
                  Administrador
                </span>
              )}
            </p>
            <p className="mt-0.5 text-sm text-faint/70">
              Conta: {PROVIDER_LABEL[profile.provider] ?? profile.provider}
              {profile.email ? ` • ${profile.email}` : ''}
            </p>
          </div>
        </div>

        {/* nível e progresso */}
        <div className="mt-5 border-y border-paper/10 py-5 text-center">
          <p className="text-5xl font-bold leading-none text-paper">{level.level}</p>
          <p className="mt-1.5 text-xs font-bold text-faint">Nível</p>
          <div className="mt-4 h-2 overflow-hidden rounded-full bg-paper/10">
            <div className="h-full rounded-full bg-paper/70" style={{ width: `${level.pct}%` }} />
          </div>
          <p className="mt-2 text-xs text-mist">
            {level.xpInto} / {level.xpNeeded} XP — faltam {level.xpNeeded - level.xpInto} XP para o nível{' '}
            {level.level + 1}
          </p>
          <p className="mt-1 text-xs text-faint">
            {level.totalXp} XP no total • +20 XP por sala, +10 XP por presente enviado
          </p>
        </div>

        <label className="mt-5 block text-xs font-bold text-faint/70">Nome</label>
        <input
          value={profile.name}
          onChange={(e) => {
            const name = e.target.value.slice(0, 20);
            onProfileChange({ ...profile, name, avatar: avatarInitial(name) });
          }}
          maxLength={20}
          className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
        />
        <label className="mt-4 block text-xs font-bold text-faint/70">Cor do avatar</label>
        <div className="mt-2 flex gap-2">
          {AVATAR_COLORS.map((c) => (
            <button
              key={c}
              onClick={() => onProfileChange({ ...profile, color: c })}
              className={`h-9 w-9 rounded-full ring-2 active:scale-90 ${
                profile.color === c ? 'ring-paper' : 'ring-transparent'
              }`}
              style={{ background: c }}
              aria-label={`Cor ${c}`}
            />
          ))}
        </div>

        <button
          onClick={() => {
            void syncProfile(profile);
            showToast('Perfil salvo');
          }}
          className="mt-6 w-full rounded-xl bg-brand py-3 text-sm font-bold text-paper active:scale-95"
        >
          Salvar perfil
        </button>

        {/* minha sala: editar informações (capa, título, etiquetas, anúncio) */}
        {myRoom && (
          <div className="mt-4 rounded-2xl bg-panel px-4 py-4 ring-1 ring-paper/10">
            <p className="flex items-center gap-2 font-bold text-paper">
              <Icon name="music" size={18} />
              Minha sala
            </p>
            <p className="mt-1 truncate text-sm text-faint/70">
              {myRoom.name} • Código: {myRoom.code}
            </p>
            <button
              onClick={() => setShowEditRoom(true)}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-paper/10 py-3 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95"
            >
              <Icon name="edit" size={16} />
              Editar informações da sala
            </button>
          </div>
        )}

        <button
          onClick={onLogout}
          className="mt-3 w-full rounded-xl bg-paper/10 py-3 text-sm font-bold text-paper active:scale-95"
        >
          Sair da conta
        </button>

        <p className="mt-8 text-center text-xs leading-relaxed text-faint/40">
          Seguidores, carteira e momentos do perfil chegam na Parte 3.
        </p>
      </main>

      {toast && (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-sm font-bold text-ink shadow-xl">
          {toast}
        </div>
      )}

      {showEditRoom && myRoom && (
        <RoomEdit
          room={myRoom}
          profile={profile}
          onClose={() => setShowEditRoom(false)}
          onSaved={(r) => {
            setMyRoom(r);
            showToast('Sala atualizada');
          }}
        />
      )}
    </div>
  );
}
