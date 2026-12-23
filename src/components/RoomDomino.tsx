import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  chainEnds,
  handHasMove,
  legalSides,
  teamOfSeat,
  tileKey,
  type DominoMeta,
  type DominoSeatView,
  type DominoSide,
  type DominoStateView,
  type DominoTeam,
  type DominoTile,
} from '../lib/dominoEngine';
import {
  createDominoTable,
  dominoAct,
  fetchDominoState,
  type DominoAction,
  type DominoApiResult,
} from '../lib/dominoApi';
import { PETS } from '../lib/personality';
import { declineBotOffer, nextBotOffer, type BotOfferTracker } from '../lib/gameBots';
import {
  DOMINO_PRESENCE_LABEL,
  dominoCanFireStart,
  dominoCountdownWanted,
  dominoInvitable,
  dominoLobbyFlow,
  dominoLobbyHeadline,
  dominoPresence,
} from '../lib/dominoFlow';
import { AvatarBadge, Icon } from './icons';
import './domino.css';

/**
 * Mesa de Dominó dentro da sala real (proposta 93): a sala continua
 * atrás — foto/moldura/mic vêm da presença viva da sala, a barra da
 * sala e a barra original não são substituídas por esta folha.
 * Autoridade é o servidor (090): aqui só se desenha o estado
 * redigido e se pede ação; mão alheia nunca chega a este aparelho.
 * Visual da mesa 93 (enxerto do Criador B, sem a autoridade local
 * dele): cadeia serpente legível até 21 pedras, PRÓXIMO tracejado,
 * plateia em contagem e alvos de toque >= 52px. Sem a 090 no
 * servidor, a folha diz isso claramente (sem mesa fingida) e
 * Ludo/Cinema/voz seguem normais.
 */

export interface DominoPeerInfo {
  uid: string;
  name: string;
  avatarUrl?: string;
  color: string;
  frame?: string;
  micOn: boolean;
  onStage: boolean;
}

interface RoomDominoProps {
  roomCode: string;
  myUid: string;
  /** Dica local de dono da sala (só p/ UI; o servidor confere). */
  isRoomOwnerHint?: boolean;
  peers: DominoPeerInfo[];
  /** Sobe quando outro aparelho avisa pelo fio da sala (ping sem dado). */
  pingSignal: number;
  onClose: () => void;
  /** Avisa a sala pelo fio (só o fato, nenhum dado da mesa). */
  onPing: (kind: 'start' | 'hand_end' | 'action') => void;
  /** Voz contínua: mutar/desmutar sem sair do jogo (sala viva). */
  myMicOn?: boolean;
  onToggleMic?: () => void;
  /** Emoji de reação da sala, normalmente, durante o jogo. */
  onReaction?: (emoji: string) => void;
  /** Chat da sala durante o jogo (últimas mensagens, sem sair da mesa). */
  roomChat?: { id: string; from: string; text: string }[];
  onSendRoomChat?: (text: string) => void;
  /** Avisa a sala p/ a bolinha do Dominó embaixo (jogo acontecendo). */
  onLiveChange?: (live: boolean) => void;
}

type Phase =
  | { kind: 'loading' }
  | { kind: 'unavailable' }
  | { kind: 'unverified' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; state: DominoStateView | null };

const BONUS_LABEL: Record<string, string> = {
  carroca: 'carroça', 'la-e-lo': 'lá-e-lô', cruzada: 'cruzada',
};

function Pips({ n }: { n: number }) {
  return (
    <span className="domino-pips" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => <i key={i} />)}
    </span>
  );
}

/** Pedra da cadeia serpente: compacta, aro na abertura, ponta marcada. */
function ChainTile({ a, b, opening, endMark }: {
  a: number; b: number; opening: boolean; endMark: 'cima' | 'baixo' | null;
}) {
  return (
    <span
      className={`domino-tile domino-chain-tile${opening ? ' domino-tile-opening' : ''}${endMark ? ` domino-tile-end-${endMark}` : ''}`}
      role="img"
      aria-label={`pedra ${a} por ${b}${opening ? ', saída da mão' : ''}${endMark ? `, ponta ${endMark}` : ''}`}
    >
      <span className="domino-chain-half">{a}</span>
      <span className="domino-chain-divider" aria-hidden="true" />
      <span className="domino-chain-half">{b}</span>
    </span>
  );
}

function TileFace({ a, b, big = false }: { a: number; b: number; big?: boolean }) {
  const dbl = a === b;
  return (
    <span
      className={`domino-tile${dbl ? ' domino-tile-double' : ''}`}
      role="img"
      aria-label={`pedra ${a} por ${b}${dbl ? ', carroça' : ''}`}
      style={{ fontSize: big ? 20 : 16 }}
    >
      <span className="domino-tile-half">{a}<Pips n={a} /></span>
      <span className="domino-tile-half">{b}<Pips n={b} /></span>
    </span>
  );
}

export default function RoomDomino({
  roomCode, myUid, isRoomOwnerHint = false, peers, pingSignal, onClose, onPing,
  myMicOn = false, onToggleMic, onReaction, roomChat = [], onSendRoomChat, onLiveChange,
}: RoomDominoProps) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [meta, setMeta] = useState<DominoMeta>(100);
  const [rematchMeta, setRematchMeta] = useState<DominoMeta | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(Date.now());
  // Fluxo Gabriel: contagem de 3 s ao completar 4 ou ao optar por
  // bots (2-3 humanos). Bots só entram no start, depois da contagem.
  const [botsOptedIn, setBotsOptedIn] = useState(false);
  // Gabriel 2026-12-23: bot só é OFERECIDO após 10s esperando ninguém
  // entrar (mesma regra do Ludo); recusar não repete p/ esta mesa.
  const [botOfferTracker, setBotOfferTracker] = useState<BotOfferTracker | null>(null);
  const [countdownStartedAt, setCountdownStartedAt] = useState<number | null>(null);
  const firedStartRef = useRef<string | null>(null);
  const [chatDraft, setChatDraft] = useState('');
  const stateRef = useRef<DominoStateView | null>(null);
  const offsetRef = useRef(0);
  const lastStatusRef = useRef<string | null>(null);

  const apply = useCallback((res: DominoApiResult, fromAction: boolean) => {
    if (res.status === 'unavailable') { setPhase({ kind: 'unavailable' }); return; }
    if (res.status === 'unverified') { setPhase({ kind: 'unverified' }); return; }
    if (res.status === 'refused') {
      setNotice(res.message);
      if (!fromAction && !stateRef.current) setPhase({ kind: 'error', message: res.message });
      return;
    }
    const prev = stateRef.current;
    stateRef.current = res.state;
    if (res.state) offsetRef.current = res.state.serverNow - Date.now();
    setPhase({ kind: 'ready', state: res.state });
    if (fromAction && res.state) {
      if (res.state.status === 'playing' && prev?.status !== 'playing') onPing('start');
      else if (res.state.status === 'hand_end' && prev?.status === 'playing') onPing('hand_end');
      else onPing('action');
    }
    lastStatusRef.current = res.state?.status ?? null;
  }, [onPing]);

  const refresh = useCallback(async () => {
    apply(await fetchDominoState(roomCode, myUid), false);
  }, [apply, roomCode, myUid]);

  useEffect(() => { void refresh(); }, [refresh, pingSignal]);

  // Polling do estado redigido (2 s; pausa com a tela escondida).
  // Realtime da tabela é fechado de propósito: mão não viaja por canal.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 2000);
    const onVisible = () => { if (!document.hidden) void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);

  const act = useCallback(async (action: DominoAction) => {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      const res = await dominoAct(
        roomCode, action, stateRef.current?.version ?? null, myUid);
      apply(res, true);
      if (res.status === 'refused') void refresh();
      if (action.kind === 'play' || action.kind === 'pass') setSelected(null);
    } finally {
      setBusy(false);
    }
  }, [apply, busy, myUid, refresh, roomCode]);

  // Contagem de 3 s (fluxo Gabriel): começa sozinha quando a mesa
  // completa 4 humanos, ou quando o dono opta por bots com 2-3
  // humanos. Se alguém levanta / a opção é cancelada, a contagem
  // para e nenhum bot entra. Ao zerar, quem pode (dono, ou sentado
  // sem o dono na mesa) pede o start ao servidor — é só aí que os
  // bots identificados sentam. Os demais veem a mesma contagem e a
  // tela do jogo abre para todos quando o estado virar playing.
  const lobbyState = phase.kind === 'ready' ? phase.state : null;
  useEffect(() => {
    onLiveChange?.(lobbyState?.status === 'playing' || lobbyState?.status === 'hand_end');
  }, [lobbyState?.status, onLiveChange]);
  const lobbyHumans = lobbyState?.status === 'lobby'
    ? lobbyState.seats.filter((x) => x.uid).length : 0;
  const lobbyHumanUids = lobbyState?.status === 'lobby'
    ? lobbyState.seats.flatMap((x) => (x.uid ? [x.uid] : [])) : [];
  const lobbyHumanKey = lobbyHumanUids.slice().sort().join(',');
  useEffect(() => {
    if (!lobbyState || lobbyState.status !== 'lobby') { setBotOfferTracker(null); return; }
    setBotOfferTracker((prev) => nextBotOffer(prev, {
      humanUids: lobbyHumanKey ? lobbyHumanKey.split(',') : [],
      emptyCount: Math.max(0, 4 - lobbyHumans),
      now: Date.now(),
    }).tracker);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lobbyState?.status, lobbyHumanKey, lobbyHumans]);
  useEffect(() => {
    if (!lobbyState || lobbyState.status !== 'lobby') {
      setCountdownStartedAt(null);
      setBotsOptedIn(false);
      firedStartRef.current = null;
      return;
    }
    if (dominoCountdownWanted(lobbyHumans, botsOptedIn)) {
      setCountdownStartedAt((cur) => cur ?? Date.now());
    } else {
      setCountdownStartedAt(null);
      firedStartRef.current = null;
      if (lobbyHumans < 2) setBotsOptedIn(false);
    }
  }, [lobbyState, lobbyHumans, botsOptedIn]);

  useEffect(() => {
    if (!lobbyState || lobbyState.status !== 'lobby' || countdownStartedAt === null) return;
    const flow = dominoLobbyFlow({
      humans: lobbyHumans, botsOptedIn, countdownStartedAt, now,
    });
    if (flow.phase !== 'ready-to-start') return;
    const canFire = dominoCanFireStart({
      myUid, creatorUid: lobbyState.creatorUid, mySeat: lobbyState.mySeat,
      creatorSeated: lobbyState.seats.some((x) => x.uid === lobbyState.creatorUid),
    });
    const key = `${lobbyState.matchId}:${lobbyState.matchEpoch}:${lobbyHumans}:${botsOptedIn ? 'bots' : 'full'}`;
    if (canFire && firedStartRef.current !== key && !busy) {
      firedStartRef.current = key;
      void act({ kind: 'start' });
    }
  }, [act, botsOptedIn, busy, countdownStartedAt, lobbyHumans, lobbyState, myUid, now]);

  const create = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      apply(await createDominoTable(roomCode, meta, myUid), true);
    } finally {
      setBusy(false);
    }
  }, [apply, busy, meta, myUid, roomCode]);

  const state = phase.kind === 'ready' ? phase.state : null;
  const peerByUid = useMemo(
    () => new Map(peers.map((p) => [p.uid, p])), [peers]);
  const serverNow = now + offsetRef.current;
  const turnLeft = state?.turnEndsAt
    ? Math.max(0, Math.ceil((state.turnEndsAt - serverNow) / 1000)) : null;
  const myInvite = state?.invites.find((i) => i.uid === myUid) ?? null;
  const inviteLeft = myInvite
    ? Math.max(0, Math.ceil((myInvite.expiresAt - serverNow) / 1000)) : null;

  // Banner/layout da sala em cima, acessos em cima (mic, emoji,
  // fechar). Jogadores NUNCA ficam numa barra em cima: ficam nas
  // cadeirinhas embaixo, falando/mutando e reagindo normalmente.
  const header = (
    <div className="domino-banner">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-base font-extrabold leading-tight">
            Dominó em duplas
            {state && (
              <span className="ml-2 text-xs font-semibold opacity-85">
                meta {state.meta} · mão {Math.max(1, state.handNumber)}
              </span>
            )}
          </h3>
          <p className="mt-0.5 flex items-center gap-1.5 text-[11px] font-bold opacity-90">
            <span className="domino-voice-dot" aria-hidden="true" />
            Voz da sala contínua — sentados falam durante o jogo
          </p>
        </div>
        <button
          type="button" onClick={onClose} aria-label="Fechar o Dominó (a partida continua)"
          className="domino-access-btn"
        >
          <Icon name="close" size={18} />
        </button>
      </div>
      <div className="mt-2 flex items-center gap-1.5" aria-label="Acessos da sala">
        {onToggleMic && (
          <button
            type="button" onClick={onToggleMic}
            aria-label={myMicOn ? 'Mutar meu microfone' : 'Desmutar meu microfone'}
            aria-pressed={myMicOn}
            className={`domino-access-btn domino-access-wide${myMicOn ? '' : ' domino-access-muted'}`}
          >
            <Icon name={myMicOn ? 'mic' : 'micOff'} size={17} />
            <span>{myMicOn ? 'Falando' : 'Mutado'}</span>
          </button>
        )}
        {onReaction && ['❤️', '🔥', '👏', '😂'].map((emoji) => (
          <button
            key={emoji} type="button" onClick={() => onReaction(emoji)}
            aria-label={`Reagir com ${emoji} na sala`}
            className="domino-access-btn domino-access-emoji"
          >
            {emoji}
          </button>
        ))}
        <span className="ml-auto text-[11px] font-bold opacity-85">
          máx. 4 · 2 duplas
        </span>
      </div>
    </div>
  );

  // Esqueleto imediato do lobby: banner + 4 cadeirinhas vagas em
  // duplas. Sem mensagem de "carregando" por segundos — a tela já
  // nasce no layout da sala enquanto o servidor responde.
  const vacantChairsSkeleton = (
    <div className="domino-pairs" aria-hidden="true">
      {(['A', 'B'] as DominoTeam[]).map((team) => (
        <div key={team} className={`domino-pair domino-team-${team.toLowerCase()}`}>
          <p className="domino-pair-title">
            <span className="domino-shape"><span>{team}</span></span> Dupla {team}
          </p>
          {[0, 1].map((i) => (
            <div key={i} className="domino-chair domino-chair-vacant domino-chair-skeleton">
              <span className="domino-chair-head domino-chair-head-empty" />
              <span className="domino-chair-name">Cadeira vaga</span>
              <span className="domino-chair-state">Descer para jogar</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );

  // Chat da sala durante o jogo: últimas mensagens + campo, sem
  // sair da mesa nem ocupar cadeira de quem só assiste.
  const roomChatStrip = onSendRoomChat ? (
    <div className="domino-room-chat" aria-label="Chat da sala">
      {roomChat.slice(-3).map((m) => (
        <p key={m.id} className="domino-room-chat-line">
          <b>{m.from}:</b> {m.text}
        </p>
      ))}
      <div className="mt-1.5 flex gap-1.5">
        <input
          value={chatDraft}
          onChange={(e) => setChatDraft(e.target.value.slice(0, 200))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && chatDraft.trim()) {
              onSendRoomChat(chatDraft.trim()); setChatDraft('');
            }
          }}
          placeholder="Chat da sala…"
          aria-label="Mensagem no chat da sala"
          className="domino-room-chat-input"
        />
        <button
          type="button" disabled={!chatDraft.trim()}
          className="domino-btn domino-btn-main domino-room-chat-send"
          onClick={() => { onSendRoomChat(chatDraft.trim()); setChatDraft(''); }}
        >
          Enviar
        </button>
      </div>
    </div>
  ) : null;

  if (phase.kind === 'loading') {
    return (
      <section className="domino-sheet" aria-label="Dominó em duplas">
        {header}
        <div className="px-4 pb-4">{vacantChairsSkeleton}</div>
      </section>
    );
  }
  if (phase.kind === 'unavailable') {
    return (
      <section className="domino-sheet" aria-label="Dominó em duplas">
        {header}
        <div className="px-4 pb-5 pt-2 text-sm leading-relaxed">
          <p className="font-semibold">O Dominó ainda não foi liberado neste servidor.</p>
          <p className="mt-1 opacity-85">
            A mesa em duplas precisa da atualização do servidor (migração 090),
            que ainda não foi aplicada. Nada foi fingido aqui: Ludo, Cinema e a
            voz da sala seguem normais.
          </p>
          <button type="button" className="domino-btn domino-btn-ghost mt-3" onClick={() => void refresh()}>
            Conferir de novo
          </button>
        </div>
      </section>
    );
  }
  if (phase.kind === 'unverified' || phase.kind === 'error') {
    return (
      <section className="domino-sheet" aria-label="Dominó em duplas">
        {header}
        <div className="px-4 pb-5 pt-2 text-sm leading-relaxed" role="alert">
          <p className="font-semibold">
            {phase.kind === 'unverified'
              ? 'Sua sessão ainda não está vinculada à conta.'
              : phase.message}
          </p>
          <p className="mt-1 opacity-85">
            O Dominó confere quem você é no servidor antes de sentar na mesa.
            Saia e entre de novo na conta; se continuar, avise o dono da sala.
          </p>
          <button type="button" className="domino-btn domino-btn-ghost mt-3" onClick={() => void refresh()}>
            Tentar de novo
          </button>
        </div>
      </section>
    );
  }

  if (!state || state.status === 'cancelled') {
    return (
      <section className="domino-sheet" aria-label="Dominó em duplas">
        {header}
        <div className="px-4 pb-4">
          {isRoomOwnerHint ? (
            <>
              <p className="text-sm font-semibold">
                Você é o dono da sala: escolha a meta e abra a mesa.
                Depois, desce quem quiser — ninguém é obrigado.
              </p>
              <div className="mt-2.5 flex gap-2" role="group" aria-label="Meta da partida">
                {([100, 50] as DominoMeta[]).map((m) => (
                  <button
                    key={m} type="button" aria-pressed={meta === m}
                    onClick={() => setMeta(m)}
                    className={`domino-btn flex-1 ${meta === m ? 'domino-btn-main' : 'domino-btn-ghost'}`}
                  >
                    Meta {m}{m === 50 ? ' · rápida' : ''}
                  </button>
                ))}
              </div>
              <button
                type="button" disabled={busy} onClick={() => void create()}
                className="domino-btn domino-btn-main mt-2.5 w-full"
              >
                Abrir mesa de Dominó
              </button>
            </>
          ) : (
            <p className="text-sm font-semibold" role="status">
              Só o dono da sala abre a mesa e escolhe a meta. Quando abrir, desça numa
              cadeira vaga se quiser jogar — ou fique assistindo da sala.
            </p>
          )}
          <div className="mt-3">{vacantChairsSkeleton}</div>
          <p className="mt-2.5 text-xs opacity-85">
            Duplas na mesma sala, duplo-6, 6 pedras cada e 4 dormem — sem
            compra, sem aposta. Completou 4, contagem de 3 s e o jogo abre.
            Faltando gente, bots identificados só entram se o dono optar,
            depois da contagem. Voz e chat da sala continuam durante o jogo.
          </p>
          {notice && <p className="mt-2 text-sm" role="alert">{notice}</p>}
          {roomChatStrip}
        </div>
      </section>
    );
  }

  const ends = chainEnds(state.chain);
  const forcedTile = state.chain.length === 0 ? state.forcedTile : null;
  const nextSeat = state.status === 'playing' && state.turnSeat !== null
    ? (state.turnSeat + 1) % 4 : null;
  // Cadeia serpente (B): fileiras alternando o sentido, legível
  // até 21 pedras sem rolar de lado no celular.
  const chainPerRow = state.chain.length > 15 ? 6 : 5;
  const chainRows: typeof state.chain[] = [];
  for (let i = 0; i < state.chain.length; i += chainPerRow) {
    chainRows.push(state.chain.slice(i, i + chainPerRow));
  }
  const myTeam: DominoTeam | null = state.mySeat !== null ? teamOfSeat(state.mySeat) : null;
  const myTurn = state.status === 'playing' && state.turnSeat === state.mySeat
    && state.mySeat !== null;
  const canPass = myTurn && !handHasMove(state.myHand, ends, forcedTile);
  const selectedTile: DominoTile | null = state.myHand.find(
    (t) => tileKey(t) === selected) ?? null;
  const selectedSides: DominoSide[] = selectedTile && myTurn
    ? legalSides(selectedTile, ends, forcedTile) : [];
  const humans = state.seats.filter((s) => s.uid).length;
  const seatedUids = new Set(state.seats.map((x) => x.uid).filter((u): u is string => Boolean(u)));
  // Convite opcional, só do dono, para quem está em cima na sala.
  const invitedUids = new Set(state.invites.map((i) => i.uid));
  const invitable = dominoInvitable(peers, { myUid, seatedUids, invitedUids });
  const isCreator = state.creatorUid === myUid;

  // Gira a mesa: eu embaixo, parceiro em cima (espectador vê 0 embaixo).
  const baseSeat = state.mySeat ?? 0;
  const seatAt = (rel: number): DominoSeatView => state.seats[(baseSeat + rel) % 4];

  const renderSeat = (seat: DominoSeatView) => {
    const peer = seat.uid ? peerByUid.get(seat.uid) : undefined;
    const petName = PETS.find((p) => p.id === seat.petId)?.name;
    const isTurn = state.status === 'playing' && state.turnSeat === seat.seat;
    const isNext = nextSeat === seat.seat && !isTurn;
    const teamWord = myTeam
      ? (seat.team === myTeam ? 'NÓS' : 'ELES')
      : (seat.team === 'A' ? 'Dupla A' : 'Dupla B');
    return (
      <div
        key={seat.seat}
        className={`domino-seat domino-team-${seat.team.toLowerCase()}${isTurn ? ' domino-seat-turn' : ''}${isNext ? ' domino-seat-next' : ''}`}
        aria-label={`Cadeira ${seat.seat + 1}, dupla ${seat.team} ${teamWord}, ${seat.name}${seat.bot ? ', bot' : ''}${seat.botControlled ? ', bot segurando a cadeira' : ''}, ${seat.handCount} pedras${isTurn ? ', vez de jogar' : ''}${isNext ? ', próximo a jogar' : ''}`}
      >
        <div className="flex items-center gap-2">
          <span className="domino-seat-photo">
            <AvatarBadge
              name={seat.name}
              color={peer?.color ?? seat.color}
              size={44} fontSize={16}
              imageUrl={peer?.avatarUrl ?? seat.avatarUrl ?? undefined}
              frameId={peer?.frame ?? seat.frameId ?? undefined}
            />
            {!seat.bot && (
              <span
                className={`domino-mic${peer && peer.micOn ? '' : ' domino-mic-off'}`}
                role="img"
                aria-label={peer?.micOn ? 'microfone ligado' : 'microfone mutado'}
              >
                <Icon name={peer?.micOn ? 'mic' : 'micOff'} size={12} />
              </span>
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span className="domino-shape" aria-hidden="true"><span>{seat.team}</span></span>
              <span className="truncate text-sm font-bold">{seat.name}</span>
              {seat.uid === '1' && <span aria-label="dono do Fallou">♛</span>}
            </span>
            <span className="block truncate text-[11px] opacity-85">
              {teamWord}{petName ? ` · pet ${petName}` : ''}
              {state.status !== 'lobby' ? ` · ${seat.handCount} pedras` : ''}
              {!seat.connected && seat.uid ? ' · reconectando' : ''}
            </span>
            {(seat.bot || seat.botControlled) && (
              <span className="domino-bot-seal mt-0.5">
                BOT{seat.botControlled ? ' segurando a cadeira' : ' · sem microfone'}
              </span>
            )}
            {isTurn && (
              <span className="block text-[11px] font-bold">
                Vez de jogar{turnLeft !== null ? ` · ${turnLeft}s` : ''}
              </span>
            )}
            {isNext && <span className="domino-next-badge">PRÓXIMO</span>}
          </span>
        </div>
        {seat.revealed && seat.revealed.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1" aria-label={`Pedras reveladas do adversário ${seat.name}`}>
            {seat.revealed.map((t) => (
              <TileFace key={tileKey(t)} a={t[0]} b={t[1]} />
            ))}
          </div>
        )}
      </div>
    );
  };

  const scoreBlock = (team: DominoTeam) => {
    const word = myTeam ? (team === myTeam ? 'NÓS' : 'ELES') : `Dupla ${team}`;
    const missing = Math.max(0, state.meta - state.score[team]);
    return (
      <div className={`domino-team-${team.toLowerCase()} min-w-0 flex-1`}>
        <div className="flex items-center gap-1.5 text-xs font-bold">
          <span className="domino-shape" aria-hidden="true"><span>{team}</span></span>
          <span>{word}</span>
          <span className="text-base">{state.score[team]}</span>
          <span className="font-semibold opacity-80">
            {missing > 0 ? `faltam ${missing}` : 'meta batida'}
          </span>
        </div>
        <div
          className="domino-score-bar mt-1" role="progressbar"
          aria-label={`Dupla ${team} ${word}: ${state.score[team]} de ${state.meta}`}
          aria-valuenow={state.score[team]} aria-valuemin={0} aria-valuemax={state.meta}
        >
          <div
            className="domino-score-fill"
            style={{ width: `${Math.min(100, (state.score[team] / state.meta) * 100)}%` }}
          />
        </div>
      </div>
    );
  };


  // ---- Lobby (fluxo Gabriel): banner/acessos em cima, cadeirinhas
  // em duplas embaixo. Descer numa cadeira vaga é voluntário;
  // completou 4 -> contagem 3 s -> tela do jogo. Faltando gente,
  // bots identificados só após a opção do dono + a contagem.
  if (state.status === 'lobby') {
    const flow = dominoLobbyFlow({
      humans, botsOptedIn, countdownStartedAt, now,
    });
    const canFire = dominoCanFireStart({
      myUid, creatorUid: state.creatorUid, mySeat: state.mySeat,
      creatorSeated: state.seats.some((x) => x.uid === state.creatorUid),
    });
    const botOffer = nextBotOffer(botOfferTracker, {
      humanUids: state.seats.flatMap((x) => (x.uid ? [x.uid] : [])),
      emptyCount: Math.max(0, 4 - humans),
      now,
    });
    const queueUids = new Set(state.queue.map((q) => q.uid));
    const presenceOf = (uid: string) => dominoPresence({
      uid, seatedUids, queueUids, invitedUids,
    });
    const wanting = [
      ...state.invites.map((i) => ({ uid: i.uid, name: i.name })),
      ...state.queue.filter((q) => !invitedUids.has(q.uid))
        .map((q) => ({ uid: q.uid, name: q.name })),
    ];
    const watching = peers.filter((peer) => presenceOf(peer.uid) === 'assistindo');
    const reservedBySeat = new Map(state.invites.map((i) => [i.seat, i]));

    const renderChair = (seat: DominoSeatView) => {
      const peer = seat.uid ? peerByUid.get(seat.uid) : undefined;
      const reserved = reservedBySeat.get(seat.seat);
      if (seat.uid || seat.bot) {
        return (
          <div
            key={seat.seat}
            className={`domino-chair domino-team-${seat.team.toLowerCase()}`}
            aria-label={`Cadeira ${seat.seat + 1}, dupla ${seat.team}, ${seat.name}, ${seat.bot ? 'bot identificado' : 'jogando'}`}
          >
            <span className="domino-chair-head">
              <AvatarBadge
                name={seat.name} color={peer?.color ?? seat.color}
                size={52} fontSize={19}
                imageUrl={peer?.avatarUrl ?? seat.avatarUrl ?? undefined}
                frameId={peer?.frame ?? seat.frameId ?? undefined}
              />
              {!seat.bot && (
                <span className={`domino-mic${peer?.micOn ? '' : ' domino-mic-off'}`}
                  role="img" aria-label={peer?.micOn ? 'falando, microfone ligado' : 'mutado'}>
                  <Icon name={peer?.micOn ? 'mic' : 'micOff'} size={12} />
                </span>
              )}
            </span>
            <span className="domino-chair-name">
              {seat.name}{seat.uid === myUid ? ' (você)' : ''}{seat.uid === '1' ? ' ♛' : ''}
            </span>
            {seat.bot
              ? <span className="domino-bot-seal">BOT · sem microfone</span>
              : (
                <span className="domino-chair-state domino-presence-jogando">
                  {DOMINO_PRESENCE_LABEL.jogando} · {peer?.micOn ? 'falando' : 'mutado'}
                </span>
              )}
          </div>
        );
      }
      if (reserved) {
        return (
          <div key={seat.seat}
            className={`domino-chair domino-chair-reserved domino-team-${seat.team.toLowerCase()}`}
            aria-label={`Cadeira ${seat.seat + 1}, dupla ${seat.team}, reservada para ${reserved.name}, querendo jogar`}>
            <span className="domino-chair-head domino-chair-head-empty" aria-hidden="true" />
            <span className="domino-chair-name">{reserved.name}</span>
            <span className="domino-chair-state domino-presence-querendo">
              {DOMINO_PRESENCE_LABEL.querendo} · convite do dono
            </span>
          </div>
        );
      }
      const canDescend = state.mySeat === null && !myInvite;
      const inner = (
        <>
          <span className="domino-chair-head domino-chair-head-empty" aria-hidden="true" />
          <span className="domino-chair-name">Cadeira vaga</span>
          <span className="domino-chair-state">
            {canDescend ? 'Descer para jogar' : 'Desce quem quiser'}
          </span>
        </>
      );
      return canDescend ? (
        <button key={seat.seat} type="button" disabled={busy}
          className={`domino-chair domino-chair-vacant domino-team-${seat.team.toLowerCase()}`}
          aria-label={`Descer na cadeira ${seat.seat + 1} da dupla ${seat.team} para jogar`}
          onClick={() => void act({ kind: 'join', seat: seat.seat })}>
          {inner}
        </button>
      ) : (
        <div key={seat.seat}
          className={`domino-chair domino-chair-vacant domino-team-${seat.team.toLowerCase()}`}
          aria-label={`Cadeira ${seat.seat + 1}, dupla ${seat.team}, vaga`}>
          {inner}
        </div>
      );
    };

    return (
      <section className="domino-sheet" aria-label="Dominó em duplas">
        {header}
        <div className="px-4 pb-4">
          <p className="text-sm font-extrabold" aria-live="polite">
            {dominoLobbyHeadline(flow, humans)}
            <span className="ml-2 text-xs font-semibold opacity-85">
              {humans}/4 jogando · meta {state.meta}
            </span>
          </p>

          {myInvite && state.mySeat === null && (
            <div className="mt-2.5 rounded-2xl bg-[#e8d5a3] p-3 text-sm font-semibold text-[#0b2e2a]" role="alert">
              O dono da sala te convidou para a dupla {state.seats[myInvite.seat]?.team}.
              Vale por {inviteLeft ?? 0}s — aceita se quiser, sem obrigação.
              <div className="mt-2 flex gap-2">
                <button type="button" disabled={busy} className="domino-btn flex-1 bg-[#0b2e2a] text-[#f4f1e8]"
                  onClick={() => void act({ kind: 'accept_invite' })}>
                  Aceitar e descer na cadeira
                </button>
                <button type="button" disabled={busy} className="domino-btn domino-btn-ghost flex-1 !text-[#0b2e2a]"
                  onClick={() => void act({ kind: 'decline_invite' })}>
                  Não, só assistir
                </button>
              </div>
            </div>
          )}

          <div className="domino-pairs mt-3">
            {(['A', 'B'] as DominoTeam[]).map((team) => (
              <div key={team} className={`domino-pair domino-team-${team.toLowerCase()}`}>
                <p className="domino-pair-title">
                  <span className="domino-shape" aria-hidden="true"><span>{team}</span></span>
                  Dupla {team}
                  {myTeam === team ? ' · sua dupla' : ''}
                </p>
                {state.seats.filter((x) => x.team === team).map(renderChair)}
              </div>
            ))}
          </div>

          {(flow.phase === 'countdown-full' || flow.phase === 'countdown-bots'
            || flow.phase === 'ready-to-start') && (
            <div className="domino-countdown" role="status" aria-live="assertive">
              <span className="domino-countdown-number">
                {flow.phase === 'ready-to-start' ? 'Vai!' : flow.countdownLeft}
              </span>
              <span className="text-sm font-bold">
                {flow.phase === 'countdown-bots'
                  ? `${flow.botsToEnter === 1 ? 'Um bot identificado entra' : `${flow.botsToEnter} bots identificados entram`} quando a contagem zerar`
                  : 'Mesa completa — abrindo a tela do jogo'}
              </span>
              {flow.phase === 'countdown-bots' && canFire && (
                <button type="button" className="domino-btn domino-btn-ghost"
                  onClick={() => setBotsOptedIn(false)}>
                  Cancelar bots e esperar gente
                </button>
              )}
              {flow.phase === 'ready-to-start' && canFire && (
                <button type="button" disabled={busy} className="domino-btn domino-btn-main"
                  onClick={() => { firedStartRef.current = null; void act({ kind: 'start' }); }}>
                  Abrir a mesa agora
                </button>
              )}
            </div>
          )}

          <div className="domino-presence" aria-label="Quem quer, quem joga e quem assiste">
            <p>
              <span className="domino-presence-querendo font-extrabold">Querendo jogar:</span>{' '}
              {wanting.length ? wanting.map((w) => w.name).join(', ') : 'ninguém por enquanto'}
            </p>
            <p>
              <span className="font-extrabold opacity-90">Assistindo:</span>{' '}
              {watching.length
                ? watching.map((w) => (w.uid === myUid ? `${w.name} (você)` : w.name)).join(', ')
                : 'ninguém'}
              {' '}· assistir não ocupa cadeira e não vê mão alheia
            </p>
          </div>

          {notice && <p className="mt-2 text-sm font-semibold" role="alert">{notice}</p>}

          <div className="mt-3 flex flex-col gap-2">
            {flow.canOfferBots && !botsOptedIn && canFire && botOffer.phase === 'waiting' && (
              <p className="text-xs font-semibold opacity-90" role="status">
                Esperando gente entrar… se ninguém entrar, ofereço bots em {botOffer.secondsLeft}s.
              </p>
            )}
            {flow.canOfferBots && !botsOptedIn && canFire && botOffer.phase === 'offer' && (
              <div className="flex flex-col gap-2">
                <p className="text-sm font-bold">Quer jogar com bots?</p>
                <button type="button" disabled={busy} className="domino-btn domino-btn-main w-full"
                  onClick={() => setBotsOptedIn(true)}>
                  Jogar com bots ({flow.botsToEnter === 1 ? '1 bot identificado' : `${flow.botsToEnter} bots identificados`}, após contagem de 3 s)
                </button>
                <button type="button" disabled={busy} className="domino-btn domino-btn-ghost w-full"
                  onClick={() => setBotOfferTracker((prev) => (prev ? declineBotOffer(prev) : prev))}>
                  Esperar gente
                </button>
              </div>
            )}
            {humans < 2 && (
              <p className="text-xs font-semibold opacity-90">
                Mínimo 2 humanos para jogar — bot não substitui gente.
                Quem quiser, desce numa cadeira vaga.
              </p>
            )}
            {isCreator && invitable.length > 0 && humans < 4 && (
              <div>
                <p className="text-xs font-bold">
                  Convidar quem está em cima na sala (opcional — ninguém é obrigado)
                </p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {invitable.slice(0, 8).map((peer) => (
                    <button key={peer.uid} type="button" disabled={busy}
                      className="domino-btn domino-btn-ghost"
                      onClick={() => void act({ kind: 'invite', uid: peer.uid })}>
                      Convidar {peer.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {state.mySeat !== null && (
                <button type="button" disabled={busy} className="domino-btn domino-btn-ghost flex-1"
                  onClick={() => void act({ kind: 'leave' })}>
                  Levantar da cadeira
                </button>
              )}
              {state.mySeat === null && !state.myQueuePosition && humans >= 4 && (
                <button type="button" disabled={busy} className="domino-btn domino-btn-ghost flex-1"
                  onClick={() => void act({ kind: 'queue' })}>
                  Querendo jogar: entrar na fila
                </button>
              )}
              {state.myQueuePosition !== null && (
                <button type="button" disabled={busy} className="domino-btn domino-btn-ghost flex-1"
                  onClick={() => void act({ kind: 'unqueue' })}>
                  Sair da fila
                </button>
              )}
              <button type="button" className="domino-btn domino-btn-ghost flex-1" onClick={onClose}>
                Ver sala
              </button>
              {isCreator && (
                <button type="button" disabled={busy} className="domino-btn domino-btn-ghost flex-1"
                  onClick={() => void act({ kind: 'cancel' })}>
                  Fechar mesa
                </button>
              )}
            </div>
          </div>
          {roomChatStrip}
        </div>
      </section>
    );
  }

  return (
    <section className="domino-sheet" aria-label="Dominó em duplas">
      {header}
      {state.mySeat === null && (
        <div className="domino-spectator" role="status">
          <span>
            <b>Assistindo</b> — sem ocupar cadeira e sem ver mão alheia.
            Quem não joga fica na sala normal; o ícone do jogo mostra que está acontecendo.
          </span>
          <button type="button" className="domino-btn domino-btn-ghost" onClick={onClose}>
            Ver sala
          </button>
        </div>
      )}
      <div className="flex gap-3 px-4 pb-2 pt-1">
        {scoreBlock('A')}
        {scoreBlock('B')}
      </div>
      <p className="px-4 pb-1 text-xs opacity-85" aria-live="polite">{state.log}</p>
      <div className="flex flex-wrap items-center gap-2 px-4 pb-2">
        <span className="domino-audience-pill">
          Plateia: {state.audienceCount} na sala
        </span>
        <span className="text-[11px] font-semibold opacity-85">
          conta: mesa {state.chain.length} + mãos{' '}
          {state.seats.map((x) => x.handCount).join('+')} + dorme{' '}
          {state.sleepCount} = 28
        </span>
        {state.mySeat !== null && (state.status === 'playing' || state.status === 'hand_end') && (
          <span className="text-[11px] font-semibold opacity-85">
            suas jogadas manuais: {state.myManualMoves}
            {state.myManualMoves < state.goldMinManual
              ? ` (ouro pede ${state.goldMinManual}+ e maioria manual)` : ''}
          </span>
        )}
      </div>

      {myInvite && state.mySeat === null && (
        <div className="mx-4 mb-2 rounded-2xl bg-[#e8d5a3] p-3 text-sm font-semibold text-[#0b2e2a]" role="alert">
          Você foi convidado para a mesa. Vale por {inviteLeft ?? 0}s.
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={busy} className="domino-btn flex-1 bg-[#0b2e2a] text-[#f4f1e8]"
              onClick={() => void act({ kind: 'accept_invite' })}>
              Aceitar e sentar
            </button>
            <button type="button" disabled={busy} className="domino-btn domino-btn-ghost flex-1 !text-[#0b2e2a]"
              onClick={() => void act({ kind: 'decline_invite' })}>
              Recusar
            </button>
          </div>
        </div>
      )}

      <div className="domino-felt px-3 py-2">
        <div className="mx-auto max-w-[240px]">{renderSeat(seatAt(2))}</div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {renderSeat(seatAt(1))}
          {renderSeat(seatAt(3))}
        </div>

        <div className="mt-2 flex items-center justify-between gap-2">
          <span className={`domino-end-pill${selectedSides.includes('left') ? ' domino-end-open' : ''}`}>
            PONTA {ends.left ?? '—'} · CIMA
          </span>
          <span className="text-[11px] font-semibold opacity-80">
            {state.chain.length} na mesa
          </span>
          <span className={`domino-end-pill${selectedSides.includes('right') ? ' domino-end-open' : ''}`}>
            PONTA {ends.right ?? '—'} · BAIXO
          </span>
        </div>
        {state.chain.length > 0 ? (
          <div
            className="domino-chain-serpent"
            aria-label={`Cadeia da mesa em serpente, pontas ${ends.left} em cima e ${ends.right} embaixo`}
          >
            {chainRows.map((row, rowIdx) => (
              <div
                key={rowIdx}
                className={`domino-chain-row${rowIdx % 2 === 1 ? ' domino-chain-row-reverse' : ''}`}
              >
                {row.map((tile) => {
                  const idx = state.chain.indexOf(tile);
                  return (
                    <ChainTile
                      key={`${tile.a}|${tile.b}-${idx}`}
                      a={tile.a} b={tile.b}
                      opening={state.openingTile !== null
                        && Math.min(tile.a, tile.b) === state.openingTile[0]
                        && Math.max(tile.a, tile.b) === state.openingTile[1]}
                      endMark={idx === 0 ? 'cima'
                        : idx === state.chain.length - 1 ? 'baixo' : null}
                    />
                  );
                })}
                {row.length < chainPerRow
                  && Array.from({ length: chainPerRow - row.length }).map((_, i) => (
                    <span key={i} className="domino-chain-filler" aria-hidden="true" />
                  ))}
              </div>
            ))}
          </div>
        ) : (
          <p className="py-3 text-center text-sm opacity-85">
            {forcedTile
                ? `Saída forçada: ${forcedTile[0]}|${forcedTile[1]} de ${state.turnSeat !== null ? state.seats[state.turnSeat].name : 'quem abre'}.`
                : 'Mesa vazia: a primeira pedra abre a mão.'}
          </p>
        )}

        <div className="mx-auto max-w-[240px]">{renderSeat(seatAt(0))}</div>
      </div>

      {state.lastResult && (state.status === 'hand_end' || state.status === 'finished') && (
        <div className="px-4 py-2 text-sm" role="status">
          <p className="font-bold">
            {state.lastResult.kind === 'batida' && `Batida da dupla ${state.lastResult.winnerTeam}`}
            {state.lastResult.kind === 'travada' && `Mão travada: dupla ${state.lastResult.winnerTeam} tinha menos`}
            {state.lastResult.kind === 'anulada' && 'Mão travada e empatada: anulada'}
          </p>
          <p className="opacity-90">
            {state.lastResult.kind === 'batida' && (
              <>Conta aberta: {state.lastResult.opponentsPips} das pedras dos adversários
              {state.lastResult.bonus.points > 0
                ? ` + ${state.lastResult.bonus.points} de ${BONUS_LABEL[state.lastResult.bonus.kind ?? ''] ?? 'bônus'}`
                : ' sem bônus'} = {state.lastResult.points} pontos. Só os adversários revelam as pedras para conferir (parceiro não conta).</>
            )}
            {state.lastResult.kind !== 'batida' && (
              <>Somas nas mãos: dupla A {state.lastResult.teamPips.A} × dupla B {state.lastResult.teamPips.B}
              {state.lastResult.kind === 'travada'
                ? ` — diferença de ${state.lastResult.points} para a dupla ${state.lastResult.winnerTeam}, sem bônus.`
                : ' — ninguém marca.'}</>
            )}
          </p>
        </div>
      )}

      {state.mySeat !== null && (
        <div className="px-4 pb-1 pt-2">
          <p className="text-xs font-bold" id="domino-my-hand-label">
            Sua mão ({state.myHand.length}){myTurn ? ` — sua vez, ${turnLeft ?? 30}s` : ''}
            {myTurn && forcedTile ? ` · saída forçada ${forcedTile[0]}|${forcedTile[1]}` : ''}
          </p>
          <div className="mt-1.5 flex gap-1.5" role="group" aria-labelledby="domino-my-hand-label">
            {state.myHand.map((t) => {
              const plays = legalSides(t, ends, forcedTile).length > 0;
              return (
                <button
                  key={tileKey(t)} type="button"
                  className="domino-hand-tile"
                  aria-pressed={selected === tileKey(t)}
                  aria-label={`pedra ${t[0]} por ${t[1]}, ${plays ? 'joga' : 'não joga'}${myTurn ? '' : ', esperando sua vez'}`}
                  disabled={!myTurn || !plays || busy}
                  onClick={() => setSelected(selected === tileKey(t) ? null : tileKey(t))}
                >
                  <span className="text-xl font-extrabold">{t[0]}|{t[1]}</span>
                  <span className={plays ? 'domino-plays' : 'domino-noplays'}>
                    {plays ? 'JOGA' : 'NÃO JOGA'}
                  </span>
                </button>
              );
            })}
            {state.myHand.length === 0 && (
              <p className="py-2 text-sm font-semibold">Mão vazia: você bateu.</p>
            )}
          </div>
          {myTurn && selectedTile && (
            <div className="mt-2 flex gap-2">
              {selectedSides.includes('left') && (
                <button type="button" disabled={busy} className="domino-btn domino-btn-main flex-1"
                  onClick={() => void act({ kind: 'play', tile: selectedTile, side: 'left' })}>
                  Jogar na ponta {ends.left ?? ''} · CIMA
                </button>
              )}
              {selectedSides.includes('right') && (
                <button type="button" disabled={busy} className="domino-btn domino-btn-main flex-1"
                  onClick={() => void act({ kind: 'play', tile: selectedTile, side: 'right' })}>
                  Jogar na ponta {ends.right ?? ''} · BAIXO
                </button>
              )}
            </div>
          )}
          {canPass && (
            <button type="button" disabled={busy} className="domino-btn domino-btn-main mt-2 w-full"
              onClick={() => void act({ kind: 'pass' })}>
              Passar (sem encaixe nas pontas {ends.left} e {ends.right})
            </button>
          )}
        </div>
      )}

      <div className="px-4 pb-4 pt-2">
        {notice && <p className="mb-2 text-sm font-semibold" role="alert">{notice}</p>}

        {state.status === 'hand_end' && state.mySeat !== null && (
          <button type="button" disabled={busy} className="domino-btn domino-btn-main w-full"
            onClick={() => void act({ kind: 'next_hand' })}>
            Nova mão (placar mantido)
          </button>
        )}

        {state.status === 'finished' && (
          <div className="domino-finished" role="status">
            <p className="text-base font-extrabold">
              Dupla {state.winnerTeam} venceu · {state.score.A} a {state.score.B}
              {' '}(meta {state.meta})
            </p>
            <p className="mt-1 text-sm opacity-90">
              {state.myGold
                ? state.myGold.credited > 0
                  ? `Ouro da partida: +${state.myGold.credited} registrado para a sua carteira (${state.myGold.manualMoves} jogadas manuais) — entra quando a carteira do servidor ligar.`
                  : state.myGold.eligible
                    ? 'Ouro da partida: teto do dia já batido, nada foi registrado desta vez.'
                    : `Sem ouro desta vez: a trava anti-AFK pede ${state.goldMinManual}+ jogadas manuais e maioria manual (você fez ${state.myGold.manualMoves}). Timeout e polling não contam.`
                : 'Ouro leve só no fim por meta, para quem jogou manualmente.'}
            </p>
            {state.mySeat !== null ? (
              <>
                {state.isRoomOwner && (
                  <div className="mt-3 flex gap-2" role="group" aria-label="Meta da revanche">
                    {([100, 50] as DominoMeta[]).map((m) => (
                      <button
                        key={m} type="button" aria-pressed={(rematchMeta ?? state.meta) === m}
                        onClick={() => setRematchMeta(m)}
                        className={`domino-btn flex-1 ${(rematchMeta ?? state.meta) === m ? 'domino-btn-main' : 'domino-btn-ghost'}`}
                      >
                        Meta {m}{m === 50 ? ' · rápida' : ''}
                      </button>
                    ))}
                  </div>
                )}
                <button
                  type="button" disabled={busy}
                  className="domino-btn domino-btn-main mt-3 w-full"
                  onClick={() => void act({ kind: 'rematch', meta: rematchMeta ?? state.meta })}
                >
                  REVANCHE · mesmas duplas, placar zerado
                  {state.isRoomOwner ? `, meta ${rematchMeta ?? state.meta}` : `, meta ${state.meta} mantida (só o dono muda)`}
                </button>
              </>
            ) : (
              <p className="mt-2 text-sm font-semibold">
                Revanche só quem está sentado pede. Entre na fila para a próxima mesa.
              </p>
            )}
          </div>
        )}

        {state.queue.length > 0 && (
          <p className="mt-2 text-xs opacity-90">
            Fila da próxima mão: {state.queue.map((q, i) => `${i + 1}. ${q.name}`).join(' · ')}
            {state.myQueuePosition ? ` — você é o ${state.myQueuePosition}º` : ''}
          </p>
        )}

        <div className="mt-3 flex flex-wrap gap-2">
          {state.mySeat === null && !state.myQueuePosition && (
            <button type="button" disabled={busy} className="domino-btn domino-btn-ghost flex-1"
              onClick={() => void act({ kind: 'queue' })}>
              Entrar na fila
            </button>
          )}
          {state.myQueuePosition !== null && (
            <button type="button" disabled={busy} className="domino-btn domino-btn-ghost flex-1"
              onClick={() => void act({ kind: 'unqueue' })}>
              Sair da fila
            </button>
          )}
          {state.mySeat !== null && (
            <button type="button" disabled={busy} className="domino-btn domino-btn-ghost flex-1"
              onClick={() => void act({ kind: 'leave' })}>
              {'Sair (bot segura 3 min)'}
            </button>
          )}
          {isCreator && state.status !== 'playing' && (
            <button type="button" disabled={busy} className="domino-btn domino-btn-ghost flex-1"
              onClick={() => void act({ kind: 'cancel' })}>
              Fechar mesa
            </button>
          )}
        </div>

        {state.mySeat === null && (
          <div className="mt-3">
            <p className="text-xs font-bold">
              Torcida grátis, sem prêmio e sem ver mãos
              {state.status === 'playing' ? ' (troca só entre mãos)' : ''}
            </p>
            <div className="mt-1.5 flex gap-2">
              {(['A', 'B'] as DominoTeam[]).map((team) => (
                <button
                  key={team} type="button" disabled={busy || state.status === 'playing'}
                  aria-pressed={state.myCheer === team}
                  className={`domino-btn flex-1 domino-team-${team.toLowerCase()} ${state.myCheer === team ? 'domino-btn-main' : 'domino-btn-ghost'}`}
                  onClick={() => void act({ kind: 'cheer', team })}
                >
                  <span className="domino-shape" aria-hidden="true"><span>{team}</span></span>
                  Torcer {team} · {state.cheer[team]}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="px-4 pb-4">{roomChatStrip}</div>
    </section>
  );
}
