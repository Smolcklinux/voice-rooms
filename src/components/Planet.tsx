import { useEffect, useState } from 'react';
import type { Profile, RoomInfo } from '../lib/types';
import { fetchRooms } from '../lib/roomsApi';
import { AvatarBadge, GiftIcon, Icon } from './icons';
import Mascot from './Mascot';
import RechargeModal from './RechargeModal';

/**
 * Tela Planeta (tela inicial). Estrutura inspirada no SoulChill — marca,
 * nome e textos são do Fallou Chat Voice.
 *
 * HONESTIDADE DOS DADOS (regra do app):
 * - As bolhas são salas PÚBLICAS REAIS (do Supabase quando configurado,
 *   senão as salas locais deste aparelho). Nunca inventamos usuários:
 *   sem salas, a tela mostra o estado vazio, não bolhas falsas.
 * - A % de compatibilidade é uma SUGESTÃO CALCULADA NESTE APARELHO a
 *   partir de idioma, interesses, vibe e movimento da sala — não é um
 *   dado do outro usuário nem uma medida real de afinidade. A fórmula
 *   está em `compatFor` e é explicada na tela.
 * - "Online agora" soma os participantes conhecidos das salas listadas
 *   (contagem real do banco quando há Supabase). Sem salas, não há número.
 */

interface PlanetProps {
  profile: Profile;
  coins: number;
  onCoinsChange: (n: number) => void;
  onJoin: (room: RoomInfo, isHost: boolean) => void;
  onGoFesta: () => void;
}

/** Posições fixas das bolhas (determinísticas, sem sorteio a cada render). */
const BUBBLE_SPOTS = [
  { left: '6%', top: '8%', size: 56 },
  { left: '38%', top: '2%', size: 48 },
  { left: '68%', top: '10%', size: 60 },
  { left: '22%', top: '38%', size: 64 },
  { left: '55%', top: '34%', size: 52 },
  { left: '82%', top: '40%', size: 46 },
  { left: '10%', top: '66%', size: 50 },
  { left: '42%', top: '62%', size: 58 },
  { left: '70%', top: '68%', size: 48 },
  { left: '30%', top: '86%', size: 44 },
  { left: '60%', top: '88%', size: 46 },
  { left: '86%', top: '84%', size: 44 },
];

/**
 * Compatibilidade local (80–93%): 4 fatores reais — mesmo idioma,
 * interesse em comum (tema da sala), mesma vibe e sala com mais de
 * 1 participante. Cada fator vale 13/4 pontos; 0 fatores = 80%.
 */
export function compatFor(room: RoomInfo, profile: Profile): number {
  let matches = 0;
  if ((room.language ?? 'pt-BR') === (profile.language ?? 'pt-BR')) matches += 1;
  if ((profile.interests ?? []).includes(room.topic)) matches += 1;
  if ((room.vibe ?? 'Descontraída') === (profile.vibe ?? 'Descontraída')) matches += 1;
  if ((room.participants ?? 1) > 1) matches += 1;
  return 80 + Math.round((13 * matches) / 4);
}

export default function Planet({ profile, coins, onCoinsChange, onJoin, onGoFesta }: PlanetProps) {
  const [rooms, setRooms] = useState<RoomInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [showRecharge, setShowRecharge] = useState(false);
  const [notice, setNotice] = useState('');
  const [toast, setToast] = useState('');

  useEffect(() => {
    let alive = true;
    void fetchRooms().then((all) => {
      if (!alive) return;
      setRooms(all);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2600);
  };

  const recharge = (amount: number) => {
    onCoinsChange(coins + amount);
    setShowRecharge(false);
    showToast(`+${amount} moedas adicionadas (recarga simulada)`);
  };

  /** Salas públicas abertas (matchmaking nunca entra em sala privada). */
  const publicRooms = rooms.filter((r) => !r.isPrivate);
  const ranked = [...publicRooms].sort((a, b) => compatFor(b, profile) - compatFor(a, profile));

  /** Total de participantes conhecidos nas salas listadas (dado real). */
  const onlineCount = rooms.reduce((sum, r) => sum + (r.participants ?? 1), 0);

  const joinRoom = (room: RoomInfo) => {
    onJoin(room, room.hostUid === profile.uid);
  };

  /** Matchmaking simples e local: entra numa sala pública real. */
  const matchmake = (mode: 'voice' | 'soulmate') => {
    const pick = mode === 'soulmate' ? ranked[0] : publicRooms[0];
    if (!pick) {
      setNotice(
        'Não há nenhuma sala pública aberta agora. Crie a sua sala na aba Festa ou volte mais tarde.',
      );
      return;
    }
    setNotice('');
    joinRoom(pick);
  };

  return (
    <div className="min-h-full bg-ink pb-24">
      {/* topo */}
      <header className="sticky top-0 z-30 border-b border-paper/10 bg-ink/90 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <Mascot size={40} />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-bold leading-tight text-paper">Fallou Chat Voice</h1>
            <p className="text-xs text-faint/60">Encontre sua turma ao vivo</p>
          </div>
          <button
            data-testid="btn-coins"
            onClick={() => setShowRecharge(true)}
            className="flex items-center gap-1.5 rounded-full bg-paper/10 px-3 py-1.5 text-sm font-bold text-mist ring-1 ring-paper/20 active:scale-95"
          >
            <Icon name="coins" size={16} />
            {coins.toLocaleString('pt-BR')}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-4">
        {/* bolhas: salas públicas reais; sem salas, estado vazio honesto */}
        <div className="relative h-[340px] overflow-hidden rounded-3xl bg-panel ring-1 ring-paper/10">
          {loading ? (
            <p className="flex h-full items-center justify-center text-sm text-faint/60">
              Procurando salas abertas...
            </p>
          ) : rooms.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center px-6 text-center">
              <Mascot size={72} />
              <p className="mt-3 font-bold text-paper">Ninguém por aqui ainda</p>
              <p className="mt-1 text-sm text-faint/60">
                Quando houver salas públicas abertas, elas aparecem aqui como bolhas. Crie a primeira.
              </p>
              <button
                onClick={onGoFesta}
                className="mt-4 rounded-full bg-brand px-5 py-2.5 text-sm font-bold text-paper active:scale-95"
              >
                Criar minha sala
              </button>
            </div>
          ) : (
            <>
              {ranked.slice(0, 12).map((room, i) => {
                const spot = BUBBLE_SPOTS[i % BUBBLE_SPOTS.length];
                const compat = compatFor(room, profile);
                return (
                  <button
                    key={room.code}
                    onClick={() => joinRoom(room)}
                    className="absolute flex flex-col items-center gap-1 active:scale-95"
                    style={{ left: spot.left, top: spot.top }}
                    aria-label={`Entrar na sala ${room.name}, compatibilidade ${compat}%`}
                  >
                    <AvatarBadge name={room.hostName} color={room.color ?? '#a855f7'} size={spot.size} />
                    <span className="max-w-[76px] truncate text-[11px] font-bold text-paper">
                      {room.hostName}
                    </span>
                    <span className="rounded-full bg-brand px-2 py-0.5 text-[11px] font-bold text-paper">
                      {compat}%
                    </span>
                  </button>
                );
              })}
              <p className="pointer-events-none absolute bottom-2 left-0 right-0 text-center text-[11px] text-faint/50">
                Toque numa bolha para entrar na sala
              </p>
            </>
          )}
        </div>

        {/* online agora: só com dado real */}
        <p className="mt-3 text-center text-sm text-mist/80">
          {rooms.length === 0 ? (
            'Nenhuma sala online no momento'
          ) : (
            <>
              Online agora{' '}
              <span className="text-base font-bold text-paper">{onlineCount}</span>
            </>
          )}
        </p>
        <p className="mt-1 text-center text-[11px] leading-relaxed text-faint/50">
          A % em cada bolha é uma sugestão calculada neste aparelho a partir de idioma, interesses, vibe e
          movimento da sala — não é um dado do outro usuário.
        </p>

        {/* brinde de 1ª recarga */}
        <button
          onClick={() => setShowRecharge(true)}
          className="mt-4 flex w-full items-center gap-3 rounded-2xl bg-brand px-5 py-4 text-left ring-1 ring-paper/20 active:scale-[0.99]"
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-paper/15 text-paper">
            <Icon name="gift" size={24} />
          </span>
          <span className="flex-1">
            <span className="block text-base font-bold text-paper">Brinde de 1ª recarga</span>
            <span className="block text-xs text-paper/80">Recarregue e ganhe moedas para presentear</span>
          </span>
        </button>

        {/* cartões de matchmaking */}
        <div className="mt-4 grid grid-cols-2 gap-3">
          <button
            onClick={() => matchmake('voice')}
            className="rounded-2xl bg-panel2 p-4 text-left ring-1 ring-paper/15 active:scale-[0.99]"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-mist">
              <Icon name="globe" size={22} />
            </span>
            <span className="mt-3 block text-base font-bold text-paper">Chamada de Voz</span>
            <span className="mt-0.5 block text-xs leading-relaxed text-faint/70">
              Entrar numa sala pública aberta
            </span>
            <span className="mt-3 inline-block rounded-full bg-brand px-4 py-1.5 text-xs font-bold text-paper">
              Iniciar
            </span>
          </button>
          <button
            onClick={() => matchmake('soulmate')}
            className="rounded-2xl bg-panel2 p-4 text-left ring-1 ring-paper/15 active:scale-[0.99]"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-mist">
              <GiftIcon icon="heart" color="#ec4899" size={24} />
            </span>
            <span className="mt-3 block text-base font-bold text-paper">Alma gêmea</span>
            <span className="mt-0.5 block text-xs leading-relaxed text-faint/70">
              Fale com a sala mais compatível com você
            </span>
            <span className="mt-3 inline-block rounded-full bg-brand px-4 py-1.5 text-xs font-bold text-paper">
              Iniciar
            </span>
          </button>
        </div>
        <button
          onClick={onGoFesta}
          className="mt-3 flex w-full items-center gap-3 rounded-2xl bg-panel2 p-4 text-left ring-1 ring-paper/15 active:scale-[0.99]"
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper/10 text-mist">
            <Icon name="users" size={22} />
          </span>
          <span className="flex-1">
            <span className="block text-base font-bold text-paper">Sala de Voz</span>
            <span className="block text-xs text-faint/70">Ver todas as salas e criar a sua</span>
          </span>
        </button>

        {notice && (
          <div className="mt-4 rounded-2xl bg-panel2 p-4 ring-1 ring-paper/15">
            <p className="text-sm leading-relaxed text-paper">{notice}</p>
            <button
              onClick={onGoFesta}
              className="mt-3 rounded-full bg-brand px-5 py-2.5 text-sm font-bold text-paper active:scale-95"
            >
              Ir para a Festa
            </button>
          </div>
        )}

        <p className="mt-8 text-center text-xs leading-relaxed text-faint/40">
          Fallou Chat Voice • As salas usam conexão direta entre os participantes (WebRTC). Presentes e moedas
          são simulados no seu aparelho.
        </p>
      </main>

      {showRecharge && (
        <RechargeModal coins={coins} onRecharge={recharge} onClose={() => setShowRecharge(false)} />
      )}

      {toast && (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-sm font-bold text-ink shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
