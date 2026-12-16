import { useEffect, useState } from 'react';
import type { RoomInfo } from '../lib/types';
import type { PeerState } from '../lib/voice';
import { isSupabaseConfigured, listRoomTopSupporters, roomGiftTotals, type RoomSupporter } from '../lib/db';
import {
  DAILY_GIFT_GOAL,
  DAILY_REWARD_GOLD,
  claimDailyReward,
  dailyRewardClaimed,
  favoriteCount,
  isFavorite,
  roomLevelFromTotals,
  toggleFavorite,
} from '../lib/roomExtras';
import { AvatarBadge, Icon } from './icons';
import { claimGoldOnServer } from '../lib/walletServer';
import { loadWallet } from '../lib/social';

interface LeaderboardEntry {
  name: string;
  color: string;
  total: number;
  count: number;
}

interface RoomInfoPanelProps {
  room: RoomInfo;
  uid?: string;
  gold: number;
  peers: PeerState[];
  leaderboard: LeaderboardEntry[];
  isHost: boolean;
  onClose: () => void;
  onEdit: () => void;
  onGoldChange: (n: number) => void;
  onToast: (msg: string) => void;
}

/**
 * Painel de informações da sala (abre do topo da sala).
 * Favoritos, nível da sala, tarefas diárias, supporters e membros —
 * tudo calculado a partir de dados reais (presentes e membros da sala).
 */
export default function RoomInfoPanel({
  room,
  uid,
  gold,
  peers,
  leaderboard,
  isHost,
  onClose,
  onEdit,
  onGoldChange,
  onToast,
}: RoomInfoPanelProps) {
  const [fav, setFav] = useState(() => isFavorite(room.code));
  const [dbTotal, setDbTotal] = useState<number | null>(null);
  const [supporters, setSupporters] = useState<RoomSupporter[] | null>(null);
  const [claimed, setClaimed] = useState(() => dailyRewardClaimed(room.code));

  // Totais persistentes do Supabase (quando a sala está no banco).
  useEffect(() => {
    if (!room.dbId || !isSupabaseConfigured()) return;
    void roomGiftTotals().then((map) => {
      if (map) setDbTotal(map.get(room.dbId!)?.total ?? 0);
    });
    void listRoomTopSupporters(room.dbId).then((list) => {
      if (list) setSupporters(list);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sessionTotal = leaderboard.reduce((sum, e) => sum + e.total, 0);
  const totalGifts = dbTotal ?? sessionTotal;
  const level = roomLevelFromTotals(totalGifts);
  const dailyProgress = Math.min(totalGifts, DAILY_GIFT_GOAL);
  const dailyDone = totalGifts >= DAILY_GIFT_GOAL;
  // Supporters: a nuvem quando tem dados; sem ela (lista vazia), os da
  // sessão local — antes, a nuvem vazia escondia os presentes desta
  // sessão, que são os únicos que existem quando o log ainda não chegou.
  const topLocal: RoomSupporter[] =
    supporters && supporters.length > 0
      ? supporters
      : leaderboard.slice(0, 2).map((e) => ({ uid: '', name: e.name, total: e.total, count: e.count }));
  const members = [...peers].sort((a, b) => Number(b.meta.isHost) - Number(a.meta.isHost));

  const claimReward = async () => {
    if (!dailyDone || claimed) return;
    // Meta diária no servidor (055): +100 uma vez por sala/dia,
    // dentro do teto anti-farm de 300 ouros/dia.
    if (uid) {
      const server = await claimGoldOnServer(uid, 'room_daily', room.code, 'Meta diária da sala');
      if (server.status === 'failed') {
        onToast(server.message);
        return;
      }
      if (server.status === 'server') {
        const { proof } = server;
        if (proof.status === 'capped') {
          onToast('Teto de 300 ouros de hoje já atingido — a recompensa fica para amanhã.');
          return;
        }
        claimDailyReward(room.code);
        setClaimed(true);
        onGoldChange(loadWallet().gold);
        onToast(
          proof.status === 'already'
            ? 'Recompensa diária desta sala já resgatada hoje.'
            : proof.credited < DAILY_REWARD_GOLD
              ? `+${proof.credited} ouros pela tarefa diária da sala (teto diário cortou ${DAILY_REWARD_GOLD - proof.credited}).`
              : `+${DAILY_REWARD_GOLD} ouros pela tarefa diária da sala!`,
        );
        return;
      }
    }
    claimDailyReward(room.code);
    setClaimed(true);
    onGoldChange(gold + DAILY_REWARD_GOLD);
    onToast(`+${DAILY_REWARD_GOLD} ouros pela tarefa diária da sala!`);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
      <div className="max-h-[85vh] w-full max-w-md animate-pop-in overflow-y-auto rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
        <div className="flex items-start gap-3">
          <AvatarBadge name={room.name} color={room.cover ?? room.color ?? '#8b5cf6'} size={56} fontSize={24} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-lg font-bold text-paper">{room.name}</p>
            <p className="mt-0.5 text-sm text-faint/70">
              ID da sala: <span className="font-bold text-paper">{room.code}</span> • {room.topic}
            </p>
            {room.announcement && <p className="mt-1 text-sm text-mist/80">{room.announcement}</p>}
          </div>
          {isHost && (
            <button
              onClick={onEdit}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
              aria-label="Editar informações da sala"
            >
              <Icon name="settings" size={18} />
            </button>
          )}
          <button
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Fechar"
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        {/* favoritos + nível da sala */}
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            onClick={() => {
              const next = toggleFavorite(room.code);
              setFav(next);
              onToast(next ? 'Sala adicionada aos favoritos' : 'Sala removida dos favoritos');
            }}
            className="rounded-2xl bg-panel px-4 py-3 text-left ring-1 ring-paper/10 active:scale-[0.98]"
          >
            <span className="flex items-center gap-2 text-sm font-medium text-paper">
              <Icon name="heart" size={18} className={fav ? 'text-paper' : ''} />
              Favoritos
            </span>
            <span className="mt-1 block text-xl font-bold text-paper">
              {favoriteCount(room.code)}
            </span>
            <span className="text-xs text-faint/60">{fav ? 'Você favoritou' : 'Toque para favoritar'}</span>
          </button>
          <div className="rounded-2xl bg-panel px-4 py-3 ring-1 ring-paper/10">
            <span className="flex items-center gap-2 text-sm font-medium text-paper">
              <Icon name="trophy" size={18} />
              Nível da sala
            </span>
            <span className="mt-1 block text-xl font-bold text-paper">Lv.{level.level}</span>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-paper/10">
              <div className="h-full rounded-full bg-paper/70" style={{ width: `${level.pct}%` }} />
            </div>
            <span className="mt-1 block text-xs text-faint/60">
              {level.into} / {level.needed} cristais em presentes
            </span>
          </div>
        </div>

        {/* tarefas diárias */}
        <div className="mt-3 rounded-2xl bg-panel px-4 py-3 ring-1 ring-paper/10">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 font-medium text-paper">
              <Icon name="calendar" size={18} />
              Tarefas diárias
            </span>
            <span className="text-xs font-medium text-mist">
              {dailyDone ? 'Concluída' : 'Em progresso'}
            </span>
          </div>
          <p className="mt-2 text-sm text-mist/80">
            Receba {DAILY_GIFT_GOAL} cristais em presentes na sala hoje
          </p>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-paper/10">
            <div
              className="h-full rounded-full bg-paper/70"
              style={{ width: `${Math.round((dailyProgress / DAILY_GIFT_GOAL) * 100)}%` }}
            />
          </div>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-xs text-faint/60">
              {dailyProgress} / {DAILY_GIFT_GOAL} ouros • Recompensa: +{DAILY_REWARD_GOLD} ouros
            </span>
            <button
              onClick={() => void claimReward()}
              disabled={!dailyDone || claimed}
              className="rounded-full bg-brand px-3 py-1.5 text-xs font-semibold text-paper disabled:opacity-40 active:scale-95"
            >
              {claimed ? 'Resgatada' : 'Resgatar'}
            </button>
          </div>
        </div>

        {/* supporters */}
        <div className="mt-3 rounded-2xl bg-panel px-4 py-3 ring-1 ring-paper/10">
          <span className="flex items-center gap-2 font-medium text-paper">
            <Icon name="star" size={18} />
            Supporters
          </span>
          {topLocal.length === 0 ? (
            <p className="mt-2 text-sm text-faint/60">
              Ninguém enviou presentes nesta sala ainda. Os maiores supporters aparecem aqui.
            </p>
          ) : (
            <div className="mt-2 space-y-2">
              {topLocal.map((s, i) => (
                <div key={s.uid || s.name} className="flex items-center gap-3">
                  <span
                    className={`w-12 shrink-0 rounded-full px-2 py-0.5 text-center text-[11px] font-medium ${
                      i === 0 ? 'bg-paper/20 text-paper' : 'bg-paper/10 text-mist'
                    }`}
                  >
                    TOP{i + 1}
                  </span>
                  <AvatarBadge name={s.name} color="#8b5cf6" size={32} fontSize={14} />
                  <span className="min-w-0 flex-1 truncate font-bold text-paper">{s.name}</span>
                  <span className="flex items-center gap-1 text-sm font-bold text-mist">
                    <Icon name="coins" size={14} />
                    {s.total.toLocaleString('pt-BR')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* membros */}
        <div className="mt-4">
          <p className="text-sm font-semibold text-faint/80">
            Membros {peers.length}
            {peers.length > 0 && <span className="font-normal text-faint/50"> — quem está na sala agora</span>}
          </p>
          {members.length === 0 ? (
            <p className="mt-2 text-sm text-faint/60">Só você por aqui no momento.</p>
          ) : (
            <div className="mt-2 space-y-2">
              {members.map((p) => (
                <div key={p.meta.peerId} className="flex items-center gap-3">
                  <AvatarBadge name={p.meta.name} color={p.meta.color} size={36} fontSize={15} />
                  <span className="min-w-0 flex-1 truncate font-bold text-paper">{p.meta.name}</span>
                  {p.meta.isHost && (
                    <span className="rounded-full bg-paper/15 px-2 py-0.5 text-[11px] font-medium text-paper">
                      Dono(a)
                    </span>
                  )}
                  <span className="text-xs text-faint/60">
                    {p.meta.seat < 8 ? 'No palco' : 'Na plateia'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <p className="mt-4 text-center text-[11px] text-faint/40">
          Nível e tarefas usam os presentes reais da sala.
        </p>
      </div>
    </div>
  );
}
