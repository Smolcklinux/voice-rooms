/**
 * Ludo da sala — direção B restaurada do visual aprovado
 * (protótipo 89/100, Gabriel aprovou), só apresentação. Regras na
 * engine pura (src/lib/ludoEngine.ts, arquitetura adaptada de
 * Petit Renne, Copyright (c) 2026 Vinh Nguyen, MIT — texto integral
 * na engine e em docs/creditos.md) e lobby puro em
 * src/lib/ludoLobby.ts. Constantes visuais em src/lib/ludoVisual.ts.
 *
 * Restauração sobre o integrado (regressões corrigidas):
 * - peça SEM número: mini-pet oficial pintado sobre pedestal
 *   esmaltado na cor da cadeirinha, anel dourado e gema central;
 * - tabuleiro marfim 15x15 com bases/painel/soquetes, estrelas nas
 *   casas seguras e de saída, centro em 4 triângulos com medalhão
 *   dourado de patinha (medalhão pet), moldura lacada índigo com
 *   filete dourado;
 * - tutorial de 3 passos (role o dado → toque no pet → chegue ao
 *   centro) acendendo conforme o estado, no lobby e no jogo;
 * - sem captura por extenso: mesma casa = leque de peças menores
 *   lado a lado, ninguém volta pra base;
 * - cores Fallou do aprovado (azul/vermelho/verde/amarelo-dourado),
 *   sem laranja nem âmbar.
 *
 * Fluxo B: sala abre direto, banner e acessos em cima, gente da
 * sala em cima, cadeirinhas do Ludo embaixo (máx. 4). Dono pode
 * convidar; completou 4, contagem de 3s e o jogo começa na mesma
 * tela (banner vira o tabuleiro), jogadores nas cadeirinhas
 * abaixo falando/mute/emoji e o chat da sala continua embaixo.
 * Quem não joga fica na sala normal com a bolinha para assistir.
 *
 * FUSÃO (fiscal 2026-12-22, bloqueadores 1-4): tela do Criador A +
 * lógica do Criador B. Dado NEUTRO antes de rolar (valor 0 = pose
 * isométrica do lib/ludoDice.ts, NUNCA face 1 de fallback); lobby
 * do B (invited {uid, expiresAt} com TTL, wanting, hostEpoch,
 * sucessão/prune em lib/ludoLobby.ts + lib/ludoRoomIntegration.ts);
 * selos Querendo/Jogando nas cores do A (dourado/verde, sem
 * âmbar/laranja); modo compacto p/ tabuleiro + cadeirinhas +
 * mic/emoji + chat caberem em 390x844 sem rolar.
 * Dado do servidor (092) NÃO ativado: inseguro como está (ver
 * README); enquanto isso, dado criptográfico local da autoridade,
 * ROTULADO na tela como local.
 */
import { useEffect, useRef, useState } from 'react';
import { AvatarBadge, Icon } from './icons';
import { PET_IMAGES } from '../assets/pets';
import {
  LUDO_BASE_CELLS,
  LUDO_FINISH,
  LUDO_HOME,
  LUDO_OFFSET,
  LUDO_PATH,
  applyMove,
  applyRoll,
  createLudoGame,
  legalMoves,
  ludoCellOf,
  quitLudo,
  skipTurn,
  type LudoPlayer,
  type LudoState,
} from '../lib/ludoEngine';
import {
  lobbyCountdownLeft,
  lobbyInviteLeft,
  lobbyIsInvited,
  lobbyIsWanting,
  lobbySeatOf,
  lobbySeatedCount,
  lobbyStatusOf,
  type LudoLobbyState,
} from '../lib/ludoLobby';
import {
  DICE_SOUND_KEY,
  diceLabel,
  diceRotation,
  diceSoundOn,
  diceSourceLabel,
  resolveDiceRoll,
  type DiceSource,
} from '../lib/ludoDice';
import {
  LUDO_COLORS,
  LUDO_COLOR_PAIRS,
  LUDO_NO_CAPTURE_TEXT,
  LUDO_SAFE_CELLS,
  LUDO_SEAT_PETS,
  LUDO_TUTORIAL_STEPS,
  ludoFanLayout,
} from '../lib/ludoVisual';
import './ludo.css';

export type { LudoPlayer, LudoState };
export type { DiceSource };
export { LUDO_COLORS, LUDO_SEAT_PETS };
export { DICE_NEUTRAL_ROTATION, DICE_ROTATION, diceRotation, diceSourceLabel, resolveDiceRoll } from '../lib/ludoDice';
export type { LudoLobbyInvite, LudoLobbyState } from '../lib/ludoLobby';
export {
  LUDO_ABSENT_SKIP_SECONDS,
  LUDO_BOTS,
  LUDO_MIN_MOVES_FOR_TASK,
  LUDO_TURN_SECONDS,
  assumeLudo,
  botToken,
  bumpLudo,
  finishLudoGame as finishLudo,
  ludoProgress,
  ludoSuccessor,
  sanitizeLudoState,
  validateTransition,
} from '../lib/ludoEngine';

export function newLudoState(players: LudoPlayer[], authorityUid?: string, id?: string): LudoState {
  return createLudoGame(players, { authorityUid, id, now: Date.now() });
}

/** Autoridade aplica o valor recebido. Servidor (092) NÃO está
 * ativado — inseguro como está; sem valor válido do servidor, o
 * fallback é o dado criptográfico LOCAL da autoridade e a tela
 * rotula a proveniência (diceSource). Nunca chamar local de
 * servidor. A engine valida 1..6. */
export function ludoRoll(s: LudoState, value?: number, now: number = Date.now()): LudoState {
  return applyRoll(s, resolveDiceRoll(value).value, now);
}

/** Igual ao ludoRoll, devolvendo também a proveniência p/ a tela
 * rotular e o RoomView guardar junto do estado da partida. */
export function ludoRollWithSource(
  s: LudoState, serverValue?: number, now: number = Date.now(),
): { state: LudoState; source: DiceSource } {
  const roll = resolveDiceRoll(serverValue);
  return { state: applyRoll(s, roll.value, now), source: roll.source };
}

export function ludoMove(s: LudoState, token: number, now: number = Date.now()): LudoState {
  return applyMove(s, token, now);
}

export function ludoQuit(s: LudoState, uid: string, now: number = Date.now()): LudoState {
  return quitLudo(s, uid, now);
}

export function ludoSkipTurn(s: LudoState, reason: string, now: number = Date.now()): LudoState {
  return skipTurn(s, reason, now);
}

/* ---------------- dado 3D NEUTRO (lógica do Criador B) ---------------- */

const PIPS: Record<number, number[]> = {
  1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9],
};

function playDiceSound() {
  try {
    const Ctx = window.AudioContext
      || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [0, 140, 300, 520].forEach((delay, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = 420 - i * 60;
      gain.gain.setValueAtTime(0.12, ctx.currentTime + delay / 1000);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + delay / 1000 + 0.09);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + delay / 1000);
      osc.stop(ctx.currentTime + delay / 1000 + 0.1);
    });
    window.setTimeout(() => void ctx.close().catch(() => undefined), 900);
  } catch { /* som é opcional */ }
}

/** Valor 0/inválido = NEUTRO: pose isométrica (três faces, nenhuma
 * de frente), nunca a face 1 fingindo resultado. Rolou, anima e
 * pousa exatamente no valor recebido. */
export function Dice3D({ value, rollKey, source }: {
  value: number; rollKey: string; source?: DiceSource;
}) {
  const [rolling, setRolling] = useState(false);
  const firstRef = useRef(true);
  useEffect(() => {
    if (firstRef.current) { firstRef.current = false; return; }
    if (!value) return;
    setRolling(true);
    if (diceSoundOn()) playDiceSound();
    const t = window.setTimeout(() => setRolling(false), 780);
    return () => window.clearTimeout(t);
  }, [rollKey, value]);
  const rot = diceRotation(value);
  return (
    <span
      className="ludo-dice-scene"
      role="img"
      aria-label={diceLabel(value, source)}
      data-neutral={rot.neutral ? '1' : undefined}
    >
      <span
        className={`ludo-dice-cube block ${rolling ? 'ludo-dice-rolling' : ''}`}
        style={{ ['--dice-rx' as string]: `${rot.rx}deg`, ['--dice-ry' as string]: `${rot.ry}deg` }}
      >
        {[1, 2, 3, 4, 5, 6].map((face) => (
          <span key={face} className={`ludo-dice-face f${face}`} aria-hidden="true">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
              <span key={n} className={`pip ${PIPS[face].includes(n) ? 'on' : ''}`} />
            ))}
          </span>
        ))}
      </span>
    </span>
  );
}

/* ---------------- peça-pet no pedestal (sem número) ---------------- */

function LudoPieceVisual({ seat, scale = 1, rot = 0, inBase = false, movable = false }: {
  seat: number; scale?: number; rot?: number; inBase?: boolean; movable?: boolean;
}) {
  const [c1, c2] = LUDO_COLOR_PAIRS[seat];
  return (
    <span
      className={`ludo-piece ${inBase ? 'inbase' : ''}`}
      style={{
        ['--c1' as string]: c1,
        ['--c2' as string]: c2,
        ['--scale' as string]: scale,
        ['--rot' as string]: `${rot}deg`,
      }}
      aria-hidden="true"
    >
      {movable && <span className="ludo-halo" />}
      <span className="ludo-shadow" />
      <span className="ludo-pedestal" />
      <span className="ludo-head" style={{ backgroundImage: `url(${PET_IMAGES[LUDO_SEAT_PETS[seat]]})` }} />
    </span>
  );
}

/* ---------------- tutorial de 3 passos ---------------- */

const STEP_ICONS = [
  <svg key="dado" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="4" y="4" width="16" height="16" rx="4" /><circle cx="9" cy="9" r="1.6" fill="currentColor" stroke="none" /><circle cx="15" cy="15" r="1.6" fill="currentColor" stroke="none" /><circle cx="15" cy="9" r="1.6" fill="currentColor" stroke="none" /><circle cx="9" cy="15" r="1.6" fill="currentColor" stroke="none" /></svg>,
  <svg key="pet" viewBox="0 0 24 24" fill="currentColor"><ellipse cx="12" cy="15.5" rx="4.6" ry="3.8" /><circle cx="5.6" cy="10.5" r="2" /><circle cx="9.4" cy="7.6" r="2.1" /><circle cx="14.6" cy="7.6" r="2.1" /><circle cx="18.4" cy="10.5" r="2" /></svg>,
  <svg key="centro" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round"><path d="M5 21V4" /><path d="M5 4h12l-2.6 3.6L17 11H5" fill="currentColor" stroke="none" /></svg>,
];

export function LudoTutorial({ activeStep = 0, compact = false }: { activeStep?: number; compact?: boolean }) {
  return (
    <section className={`ludo-how ${compact ? 'ludo-how-compact' : ''}`} aria-label="Como jogar">
      <div className="ludo-howhead">
        <b>Como jogar</b>
        <span className="ludo-nocap">
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5l8-3zm-1.2 13.6l5-5-1.4-1.4-3.6 3.6-1.6-1.6-1.4 1.4 3 3z" /></svg>
          Sem captura
        </span>
      </div>
      <div className="ludo-steps">
        {LUDO_TUTORIAL_STEPS.map((step, i) => (
          <div key={step.title} className={`ludo-step ${i === activeStep ? 'on' : ''}`}>
            <span className="ludo-ic" aria-hidden="true">{STEP_ICONS[i]}</span>
            <p><b>{step.title}</b>{compact
              ? <span className="sr-only">{step.text}</span>
              : step.text}</p>
          </div>
        ))}
      </div>
      {!compact && (
        <p className="ludo-fine">
          <b>Caiu na mesma casa? Sem captura:</b> vocês só dividem a casa, lado a lado. Ninguém volta pra base.
        </p>
      )}
      <span className="sr-only">{LUDO_NO_CAPTURE_TEXT}</span>
    </section>
  );
}

/* ---------------- cadeirinhas ---------------- */

export interface LudoPlayerInfo {
  /** Nome real (peer.meta.name) p/ o AvatarBadge/moldura. */
  name?: string;
  avatarUrl?: string;
  color?: string;
  speaking?: boolean;
  micOn?: boolean;
  /** Mutado pelo dono/admin da sala. */
  muted?: boolean;
  /** Moldura equipada (peer.meta.frame): desenhada com o
   * AvatarBadge real por fora da foto (bloqueador 6 fechado). */
  frameId?: string;
  /** Dono da moldura: arte congelada da compra dele (snapshot). */
  uid?: string;
}

/** Selo de estado nas cores do A: Querendo/Convidado dourado
 * (#f5c451), Jogando verde. Nada de âmbar/laranja. */
export function LudoStatusSeal({ status }: {
  status: 'querendo' | 'convidado' | 'jogando';
}) {
  const label = status === 'querendo' ? 'Querendo' : status === 'convidado' ? 'Convidado' : 'Jogando';
  return <span className={`ludo-seal ludo-seal-${status}`}>{label}</span>;
}

/** Bolinha de quem não joga / minimizou: volta p/ assistir sem
 * ocupar cadeira. Lobby mostra n/4; jogo mostra AO VIVO. */
export function LudoBolinha({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="ludo-bolinha" onClick={onClick}
      aria-label={`Abrir o Ludo para assistir (${label})`}>
      <span className="ludo-bolinha-pets" aria-hidden="true">
        {LUDO_SEAT_PETS.slice(0, 2).map((pet) => (
          <img key={pet} src={PET_IMAGES[pet]} alt="" draggable={false} />
        ))}
      </span>
      <span className="ludo-bolinha-label">{label}</span>
      <span className="ludo-bolinha-sub">assistir</span>
    </button>
  );
}

/** Encosto colorido da cadeirinha com a foto da pessoa ou, sem foto,
 * o mini-pet oficial da cadeirinha (nunca inicial solta). */
function ChairBack({ seat, info, vaga = false }: {
  seat: number; info?: LudoPlayerInfo; vaga?: boolean;
}) {
  const [c1, c2] = LUDO_COLOR_PAIRS[seat];
  return (
    <span
      className={`ludo-chair-back ${vaga ? 'vaga' : ''}`}
      style={{ ['--c1' as string]: c1, ['--c2' as string]: c2 }}
      aria-hidden="true"
    >
      {vaga
        ? <Icon name="plus" size={24} />
        : info?.frameId
          ? (
            <span className="ludo-chair-avatar">
              <AvatarBadge
                name={info.name ?? 'Usuário'}
                color={info.color ?? LUDO_COLORS[seat]}
                size={32}
                fontSize={13}
                imageUrl={info.avatarUrl}
                frameId={info.frameId}
                ownerUid={info.uid}
              />
            </span>
          )
          : info?.avatarUrl
            ? <img className="ludo-chair-photo" src={info.avatarUrl} alt="" loading="lazy" />
            : <span className="ludo-chair-pet" style={{ backgroundImage: `url(${PET_IMAGES[LUDO_SEAT_PETS[seat]]})` }} />}
    </span>
  );
}

/** Bot identificado na tela (Gabriel, 2026-12-23): selo BOT,
 * sem microfone — bot completa vaga, não finge ser gente. */
export function BotSeal() {
  return (
    <span className="inline-flex items-center rounded-md bg-[#241b5e] px-1.5 py-0.5 text-[10px] font-extrabold tracking-wide text-[#ffdf8e] ring-1 ring-[#f5c451]/60">
      BOT
    </span>
  );
}

function MicBadge({ info, bot }: { info?: LudoPlayerInfo; bot?: boolean }) {
  if (bot) return null;
  const off = info?.muted || !info?.micOn;
  return (
    <span className={`absolute -right-1 -top-1 z-10 flex h-6 w-6 items-center justify-center rounded-full ring-1 ring-white/40 ${off ? 'bg-red-500 text-white' : 'bg-[#241b5e] text-white'}`}>
      <Icon name={off ? 'micOff' : 'mic'} size={12} />
    </span>
  );
}

function NoCaptureBadge() {
  return (
    <span className="shrink-0 rounded-full bg-gradient-to-b from-[#8ff0bb] to-[#3ddc84] px-2 py-1 text-[10px] font-extrabold text-[#0d3b22] shadow-[inset_0_1px_0_rgba(255,255,255,.7)]">
      Sem captura
    </span>
  );
}

/* ---------------- lobby (cadeirinhas embaixo) ---------------- */

export function LudoLobbyView({
  lobby, myUid, isHost, roomName, roomCode, coverUrl, peopleAbove, playerInfo,
  onSit, onLeaveSeat, onInvite, onAccept, onDecline, onCancel, onMinimize,
  onWant, onUnwant, compact = false, botOffer, onAcceptBots, onDeclineBots,
}: {
  lobby: LudoLobbyState;
  myUid: string;
  isHost: boolean;
  roomName: string;
  roomCode: string;
  coverUrl?: string;
  /** Gente da sala em cima (fora das cadeirinhas), para convidar. */
  peopleAbove: { uid: string; name: string }[];
  playerInfo: Record<string, LudoPlayerInfo>;
  onSit: (seat: number) => void;
  onLeaveSeat: () => void;
  onInvite: (uid: string) => void;
  onAccept: () => void;
  onDecline: () => void;
  onCancel: () => void;
  onMinimize: () => void;
  /** "Quero jogar" em cima (selo Querendo, expira em 60s). */
  onWant?: () => void;
  onUnwant?: () => void;
  /** Com chat visível: banner/cadeirinhas/tutorial compactos. */
  compact?: boolean;
  /** Oferta de bots (10s esperando, ninguém entrou): 'waiting'
   * mostra a contagem; 'offer' pergunta antes de preencher —
   * bot nunca entra de surpresa. Só o dono da mesa aceita. */
  botOffer?: { phase: 'waiting' | 'offer'; secondsLeft: number; emptyCount: number } | null;
  onAcceptBots?: () => void;
  onDeclineBots?: () => void;
}) {
  // Tick de 1s: contagem de 3s + segundos do convite/querendo.
  // (O prune que retransmite é do RoomView — ver README/integração.)
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const left = lobbyCountdownLeft(lobby, now);
  const mySeat = lobbySeatOf(lobby, myUid);
  const invitedMe = lobbyIsInvited(lobby, myUid, now);
  const myInviteLeft = lobbyInviteLeft(lobby, myUid, now);
  const iAmWanting = lobbyIsWanting(lobby, myUid, now);
  const seated = lobbySeatedCount(lobby);
  return (
    <section className={`overflow-hidden rounded-3xl bg-panel2 ring-1 ring-paper/15 ${compact ? 'ludo-compact' : ''}`} aria-label="Ludo da sala">
      {/* banner da sala (acessos continuam no topo da sala) */}
      <div className="relative overflow-hidden bg-gradient-to-br from-[#3a2a7d] via-[#241657] to-[#170f42] px-4 pb-3 pt-3 ring-1 ring-inset ring-[#f5c451]/45">
        {coverUrl && <img src={coverUrl} alt="" className="absolute inset-0 h-full w-full object-cover opacity-40" loading="lazy" />}
        <div className="relative flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-lg font-extrabold text-white">
              Ludo <span className="text-[#f5c451]">em duplas</span>
            </p>
            <p className="truncate text-[11.5px] font-medium text-[#b9b3e6]">
              {roomName} · ID da sala: {roomCode}
            </p>
            {!compact && (
              <p className="mt-1 text-[11.5px] leading-snug text-[#b9b3e6]">
                Desça se quiser jogar — ninguém é obrigado a convidar nem a descer. Quem ficar em cima assiste.
              </p>
            )}
          </div>
          <button onClick={onMinimize} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-black/45 text-white active:scale-90" aria-label="Minimizar o Ludo (a mesa continua)">
            <Icon name="close" size={18} />
          </button>
        </div>
        <div className="relative mt-2 flex items-end justify-between gap-2">
          <span className="flex" aria-hidden="true">
            {LUDO_SEAT_PETS.map((pet) => (
              <img key={pet} src={PET_IMAGES[pet]} alt="" className="h-9 w-9 rounded-full object-cover drop-shadow-[0_3px_3px_rgba(0,0,0,.5)]" loading="lazy" draggable={false} />
            ))}
          </span>
          <span className="flex flex-wrap justify-end gap-1.5">
            <NoCaptureBadge />
            <span className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-extrabold text-[#e8e4ff] ring-1 ring-white/15">2 contra 2</span>
            <span className="rounded-full bg-[#f5c451]/20 px-2.5 py-1 text-[11px] font-extrabold text-[#ffdf8e] ring-1 ring-[#f5c451]/55" aria-label={`${seated} de 4 jogadores`}>
              {seated}/4 · máx. 4
            </span>
          </span>
        </div>
      </div>

      <div className="p-3">
        <h3 className="flex items-center gap-2 text-[15px] font-semibold text-paper">
          <Icon name="dice" size={20} /> Cadeirinhas do Ludo
        </h3>
        <p className="mt-1 text-xs leading-relaxed text-faint/80">
          {compact
            ? 'Toque numa vaga para descer. Duplas: azul + verde × vermelho + amarelo. Completou 4, contagem de 3 segundos.'
            : 'Toque numa vaga para descer. Duplas: azul + verde contra vermelho + amarelo. Completou as 4, contagem de 3 segundos e o jogo começa. Quem ficar em cima assiste pela bolinha.'}
        </p>

        {invitedMe && mySeat === -1 && (
          <div className="mt-3 flex items-center gap-2 rounded-2xl bg-[#f5c451]/15 px-3 py-2 ring-1 ring-[#f5c451]/50" role="status">
            <p className="min-w-0 flex-1 text-sm font-medium text-paper">
              O dono te convidou para o Ludo{myInviteLeft !== null ? ` · expira em ${myInviteLeft}s` : ''}.
            </p>
            <button onClick={onAccept} className="min-h-11 shrink-0 rounded-full bg-gradient-to-b from-[#ffdf8e] to-[#f5c451] px-4 text-sm font-extrabold text-[#4a3200] active:scale-95">Descer</button>
            <button onClick={onDecline} className="min-h-11 shrink-0 rounded-full bg-paper/10 px-3 text-sm font-medium text-paper active:scale-95">Agora não</button>
          </div>
        )}

        {/* cadeirinhas embaixo, máx. 4 */}
        <div className="mt-3 grid grid-cols-4 gap-2">
          {lobby.seats.map((occupant, seat) => {
            const color = LUDO_COLORS[seat];
            const info = occupant ? playerInfo[occupant.uid] : undefined;
            const mine = occupant?.uid === myUid;
            return (
              <button
                key={seat}
                onClick={() => (mine ? onLeaveSeat() : !occupant || occupant.bot ? onSit(seat) : undefined)}
                disabled={Boolean(occupant) && !mine && !occupant?.bot}
                className={`flex ${compact ? 'min-h-[92px]' : 'min-h-[104px]'} flex-col items-center justify-start rounded-2xl px-1 py-2 ring-1 transition active:scale-95 disabled:active:scale-100`}
                style={{
                  background: `linear-gradient(180deg, ${color}2e, ${color}12)`,
                  ['--tw-ring-color' as string]: mine ? '#f5c451' : `${color}55`,
                }}
                aria-label={occupant
                  ? mine ? `Sua cadeirinha (${occupant.name}) — tocar para levantar`
                    : occupant.bot ? `${occupant.name} (BOT) na cadeirinha ${seat + 1} — tocar para entrar no lugar do bot`
                    : `${occupant.name} na cadeirinha ${seat + 1}`
                  : `Cadeirinha ${seat + 1} vaga — tocar para descer`}
              >
                <span className="relative block pb-1.5">
                  <ChairBack seat={seat} info={occupant?.bot ? undefined : info} vaga={!occupant} />
                  {occupant && !occupant.bot && <MicBadge info={info} />}
                </span>
                <span className="mt-1.5 w-full truncate text-center text-xs font-bold text-paper">
                  {occupant ? occupant.name : 'Vaga'}
                </span>
                <span className="text-[11px] font-semibold" style={{ color: mine ? '#f5c451' : color }}>
                  {mine ? (compact ? 'Você' : 'Você · levantar') : occupant?.bot ? 'Parceiro BOT' : occupant ? (info?.speaking ? 'Falando' : 'Sentado') : 'Descer'}
                </span>
                {occupant?.bot ? <BotSeal /> : occupant && <LudoStatusSeal status="querendo" />}
                {info?.speaking && <span className="ludo-eq mt-0.5" aria-hidden="true"><span /><span /><span /></span>}
              </button>
            );
          })}
        </div>

        {left !== null && left > 0 && (
          <div className="mt-3 text-center" role="status" aria-live="polite">
            <span
              key={left}
              className="ludo-countdown-pop mx-auto grid h-14 w-14 place-items-center rounded-full border-[3px] border-[#fff7dd] bg-[radial-gradient(circle_at_35%_28%,#fff3cf,#f5c451_55%,#c98f16)] text-3xl font-black text-[#4a3200] shadow-[0_14px_30px_rgba(0,0,0,.5)]"
            >
              {left}
            </span>
            <span className="mt-1.5 block text-xs font-medium text-faint/80">As 4 cadeirinhas completaram — o jogo vai começar</span>
          </div>
        )}

        {botOffer?.phase === 'waiting' && left === null && (
          <p className="mt-3 rounded-2xl bg-paper/5 px-3 py-2 text-center text-xs font-medium text-faint/80 ring-1 ring-paper/10" role="status">
            Esperando gente entrar… se ninguém entrar em {botOffer.secondsLeft}s, ofereço completar com bots.
          </p>
        )}
        {botOffer?.phase === 'offer' && left === null && (
          <div className="mt-3 rounded-2xl bg-[#f5c451]/15 px-3 py-3 ring-1 ring-[#f5c451]/50" role="status">
            <p className="text-sm font-semibold text-paper">
              Quer jogar com bots? Faltam {botOffer.emptyCount} {botOffer.emptyCount === 1 ? 'jogador' : 'jogadores'}.
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-faint/80">
              Os bots entram identificados como BOT, sem microfone, só para completar a mesa nesta fase de teste. Se uma pessoa entrar, ela toma o lugar do bot.
            </p>
            {isHost ? (
              <div className="mt-2 flex gap-2">
                <button onClick={onAcceptBots} className="min-h-11 flex-1 rounded-full bg-gradient-to-b from-[#ffdf8e] to-[#f5c451] px-4 text-sm font-extrabold text-[#4a3200] active:scale-95">
                  Jogar com bots
                </button>
                <button onClick={onDeclineBots} className="min-h-11 flex-1 rounded-full bg-paper/10 px-4 text-sm font-medium text-paper active:scale-95">
                  Esperar gente
                </button>
              </div>
            ) : (
              <p className="mt-1 text-xs font-medium text-faint/70">Quem decide é o dono da mesa.</p>
            )}
          </div>
        )}

        <div className="mt-3">
          <LudoTutorial activeStep={0} compact={compact || left !== null} />
        </div>

        {mySeat === -1 && !invitedMe && (onWant || onUnwant) && (
          <button
            onClick={iAmWanting ? onUnwant : onWant}
            className={`mt-3 flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-bold active:scale-95 ${iAmWanting ? 'bg-gradient-to-b from-[#ffdf8e] to-[#f5c451] text-[#4a3200]' : 'bg-paper/10 text-paper ring-1 ring-[#f5c451]/50'}`}
            aria-pressed={iAmWanting}
          >
            {iAmWanting ? 'Querendo jogar · tocar p/ desistir' : 'Quero jogar'}
          </button>
        )}

        {isHost && peopleAbove.length > 0 && seated < 4 && (
          <div className="mt-3">
            <p className="text-xs font-medium text-faint/70">Convidar quem está em cima (opcional):</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {peopleAbove.map((u) => {
                const inviteLeft = lobbyInviteLeft(lobby, u.uid, now);
                const status = lobbyStatusOf(lobby, u.uid, now);
                return (
                  <span key={u.uid} className="inline-flex items-center gap-1.5">
                    <button
                      onClick={() => onInvite(u.uid)}
                      disabled={inviteLeft !== null}
                      className={`min-h-11 rounded-full px-4 text-xs font-medium active:scale-95 disabled:opacity-90 ${inviteLeft !== null ? 'bg-gradient-to-b from-[#ffdf8e] to-[#f5c451] font-extrabold text-[#4a3200]' : 'bg-paper/10 text-mist'}`}
                    >
                      {inviteLeft !== null ? `Convidado: ${u.name} · ${inviteLeft}s` : `Convidar ${u.name}`}
                    </button>
                    {status === 'querendo' && <LudoStatusSeal status="querendo" />}
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {isHost && (
          <button onClick={onCancel} className="mt-3 min-h-11 rounded-full bg-paper/10 px-5 text-sm font-medium text-paper active:scale-95">
            Cancelar mesa
          </button>
        )}
      </div>
    </section>
  );
}

/* ---------------- tabuleiro restaurado ---------------- */

const HOME_CELL_SEAT = new Map<string, number>();
LUDO_HOME.forEach((cells, p) => cells.forEach(([r, c]) => HOME_CELL_SEAT.set(`${r},${c}`, p)));
const START_CELL_SEAT = new Map<string, number>();
LUDO_OFFSET.forEach((offset, p) => {
  const [r, c] = LUDO_PATH[offset];
  START_CELL_SEAT.set(`${r},${c}`, p);
});
const SAFE_CELLS = new Set(LUDO_SAFE_CELLS.map(([r, c]) => `${r},${c}`));

function LudoBoard({ state, myTurn, movableTokens, onMove }: {
  state: LudoState;
  myTurn: boolean;
  movableTokens: number[];
  onMove: (token: number) => void;
}) {
  // Peças na mesma casa dividem em leque, menores (sem captura).
  const fan = new Map<string, ReturnType<typeof ludoFanLayout> & { count: number }>();
  {
    const byCell = new Map<string, string[]>();
    state.tokens.forEach((t, p) => t.forEach((pos, i) => {
      const [r, c] = ludoCellOf(p, pos, i);
      const key = `${r},${c}`;
      byCell.set(key, [...(byCell.get(key) ?? []), `${p}-${i}`]);
    }));
    for (const keys of byCell.values()) {
      keys.forEach((key, idx) => {
        fan.set(key, { ...ludoFanLayout(keys.length, idx), count: keys.length });
      });
    }
  }

  const cells = [];
  for (let r = 0; r < 15; r++) {
    for (let c = 0; c < 15; c++) {
      const key = `${r},${c}`;
      const inCorner = (r < 6 || r > 8) && (c < 6 || c > 8);
      const inCenter = r >= 6 && r <= 8 && c >= 6 && c <= 8;
      const homeSeat = HOME_CELL_SEAT.get(key);
      const startSeat = START_CELL_SEAT.get(key);
      const colored = homeSeat ?? startSeat;
      cells.push(
        <span
          key={key}
          className={`ludo-cell ${inCorner || inCenter ? 'blank' : ''} ${startSeat !== undefined ? 'start' : ''}`}
          style={colored !== undefined && !inCorner && !inCenter
            ? { background: `linear-gradient(180deg, ${LUDO_COLOR_PAIRS[colored][0]}, ${LUDO_COLORS[colored]})` }
            : undefined}
        >
          {(startSeat !== undefined || SAFE_CELLS.has(key)) && !inCorner && !inCenter
            ? <span className="ludo-star" aria-hidden="true">★</span>
            : null}
        </span>,
      );
    }
  }

  return (
    <div className="ludo-boardwrap mx-auto mt-3 w-full max-w-[336px]">
      <div className="ludo-board" role="group" aria-label="Tabuleiro de Ludo com peças-pet das quatro cadeirinhas">
        <div className="ludo-cells" aria-hidden="true">{cells}</div>

        {/* bases dos cantos com painel marfim e soquetes */}
        {LUDO_BASE_CELLS.map((baseCells, p) => {
          const [r0, c0] = baseCells[0];
          const left = c0 < 6 ? 0 : 60;
          const top = r0 < 6 ? 0 : 60;
          const [c1, c2] = LUDO_COLOR_PAIRS[p];
          return (
            <span
              key={p}
              className="ludo-base"
              aria-hidden="true"
              style={{
                left: `${left}%`,
                top: `${top}%`,
                background: `radial-gradient(circle at ${left === 0 ? 42 : 58}% ${top === 0 ? 42 : 58}%, ${c1}, ${c2} 78%)`,
              }}
            >
              <span className="ludo-panel block" />
              {baseCells.map(([r, c]) => (
                <span
                  key={`${r},${c}`}
                  className="ludo-socket block"
                  style={{
                    left: `${(((c + 0.5) / 15) * 100 - left) / 40 * 100}%`,
                    top: `${(((r + 0.5) / 15) * 100 - top) / 40 * 100}%`,
                    ['--c' as string]: c2,
                  }}
                />
              ))}
            </span>
          );
        })}

        {/* centro em 4 triângulos com medalhão pet dourado */}
        <span
          className="ludo-center block"
          aria-hidden="true"
          style={{
            background: `conic-gradient(from 45deg, ${LUDO_COLORS[2]} 0 25%, ${LUDO_COLORS[3]} 0 50%, ${LUDO_COLORS[0]} 0 75%, ${LUDO_COLORS[1]} 0)`,
          }}
        >
          <span className="ludo-medal">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <ellipse cx="12" cy="15.5" rx="4.6" ry="3.8" />
              <circle cx="5.6" cy="10.5" r="2" />
              <circle cx="9.4" cy="7.6" r="2.1" />
              <circle cx="14.6" cy="7.6" r="2.1" />
              <circle cx="18.4" cy="10.5" r="2" />
            </svg>
          </span>
        </span>

        {/* peças-pet no pedestal, sem número */}
        {state.tokens.flatMap((t, p) => t.map((pos, i) => {
          const [r, c] = ludoCellOf(p, pos, i);
          const mine = myTurn && p === state.turn && movableTokens.includes(i);
          const spot = fan.get(`${p}-${i}`) ?? { dx: 0, dy: 0, scale: 1, rot: 0, count: 1 };
          const where = pos === -1 ? 'na base' : pos >= 51 ? 'na reta final' : 'na pista';
          return (
            <button
              key={`${p}-${i}`}
              type="button"
              disabled={!mine}
              onClick={() => onMove(i)}
              className={`ludo-piece-btn ${mine ? 'movable' : ''}`}
              style={{
                left: `${((c + 0.5) / 15) * 100 + spot.dx}%`,
                top: `${((r + 0.5) / 15) * 100 + spot.dy}%`,
                zIndex: 10 + r + (mine ? 30 : 0),
              }}
              aria-label={mine
                ? `Mover peça de ${state.players[p].name} que está ${where}`
                : `Peça de ${state.players[p].name} ${where}`}
            >
              <LudoPieceVisual
                seat={p}
                scale={spot.scale}
                rot={spot.rot}
                inBase={pos === -1}
                movable={mine}
              />
            </button>
          );
        }))}
      </div>
    </div>
  );
}

/* ---------------- jogo ---------------- */

export default function RoomLudo({
  state, myUid, isHost, canManage, turnLeft, spectator, playerInfo, micOn,
  onStart, onRoll, onMove, onClose, onEnd, onQuit, onToggleMic, onEmoji,
  compact = false, diceSource = 'local', inPopup = false,
}: {
  state: LudoState;
  myUid: string;
  isHost: boolean;
  canManage?: boolean;
  turnLeft?: number | null;
  /** Assistindo pela bolinha, sem ocupar cadeira. */
  spectator?: boolean;
  playerInfo: Record<string, LudoPlayerInfo>;
  micOn: boolean;
  /** Jogar de novo: reabre as cadeirinhas (só o dono). */
  onStart: () => void;
  onRoll: () => void;
  onMove: (token: number) => void;
  /** Minimizar para a bolinha; a partida continua. */
  onClose: () => void;
  /** Dono/autoridade encerra com resultado. */
  onEnd?: () => void;
  onQuit: () => void;
  onToggleMic: () => void;
  onEmoji: () => void;
  /** Com o chat da sala visível: tabuleiro/cadeirinhas/tutorial
   * compactos p/ caber em 390x844 sem rolar (fiscal nº 4). */
  compact?: boolean;
  /** Proveniência do dado. 'servidor' SÓ com SQL corrigido e
   * aprovado; padrão honesto é 'local' rotulado (092 inativo). */
  diceSource?: DiceSource;
  /** Dentro da janela pop-up: minimizar/fechar são da janela. */
  inPopup?: boolean;
}) {
  const [soundOn, setSoundOn] = useState(diceSoundOn);
  const myTurn = state.players[state.turn]?.uid === myUid;
  const myIndex = state.players.findIndex((p) => p.uid === myUid);
  const iAmPlayer = state.players.some((p) => p.uid === myUid && !p.quit);
  const movableTokens = myTurn ? legalMoves(state).map((m) => m.token) : [];
  const over = state.finished || state.winner !== null;
  const turnPlayer = state.players[state.turn];
  const tutorialStep = over ? 2 : movableTokens.length > 0 ? 1 : 0;

  return (
    <section className={`rounded-3xl bg-panel2 ring-1 ring-paper/15 ${compact ? 'ludo-compact p-2.5' : 'p-3'}`} aria-label="Ludo da sala">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex min-w-0 items-center gap-2 text-[15px] font-semibold text-paper">
          <Icon name="dice" size={20} /> <span className="truncate">Ludo em duplas</span>
          <NoCaptureBadge />
          {spectator && <span className="rounded-md bg-panel px-2 py-0.5 text-[11px] font-medium text-mist ring-1 ring-[var(--fallou-border)]">Assistindo</span>}
        </h3>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            onClick={() => {
              const next = !soundOn;
              setSoundOn(next);
              try { localStorage.setItem(DICE_SOUND_KEY, next ? '1' : '0'); } catch { /* opcional */ }
            }}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label={soundOn ? 'Desligar o som do dado' : 'Ligar o som do dado'}
            aria-pressed={soundOn}
          >
            <Icon name={soundOn ? 'volume' : 'volumeOff'} size={18} />
          </button>
          {!inPopup && (
            <button onClick={onClose} className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90" aria-label={spectator ? 'Voltar para a sala' : 'Minimizar o Ludo (a partida continua)'}>
              <Icon name="close" size={18} />
            </button>
          )}
        </div>
      </div>

      <LudoBoard state={state} myTurn={myTurn} movableTokens={movableTokens} onMove={onMove} />

      {/* vez + dado, como no aprovado */}
      <div className={`${compact ? 'mt-2' : 'mt-3'} flex items-center gap-3 rounded-[18px] bg-white/[0.07] px-3 py-2 ring-1 ring-white/[0.13]`}>
        <span className="ludo-hero" aria-hidden="true">
          <LudoPieceVisual seat={state.turn} />
        </span>
        <div className="min-w-0 flex-1">
          <b className="block truncate text-[15px] text-white">
            {over
              ? 'Partida encerrada'
              : myTurn
                ? `Sua vez, ${turnPlayer?.name}`
                : `Vez de ${turnPlayer?.name}`}
          </b>
          <span className="block text-xs leading-snug text-[#b9b3e6]" aria-live="polite">
            {over
              ? state.log
              : movableTokens.length > 0
                ? 'Toque no seu pet que estiver brilhando.'
                : myTurn
                  ? 'Toque em Rolar; depois no pet brilhando.'
                  : state.log}
          </span>
          <span className={`ludo-dice-source ludo-dice-source-${diceSource}`}>
            {diceSourceLabel(diceSource)}
          </span>
          {turnLeft !== null && turnLeft !== undefined && !over && (
            <span className={`mt-0.5 block text-[11px] font-semibold ${turnLeft <= 10 ? 'text-[#f5c451]' : 'text-[#b9b3e6]'}`}>
              Tempo da vez: {Math.max(0, turnLeft)}s
            </span>
          )}
        </div>
        {spectator ? (
          <span className="shrink-0 text-right text-xs font-bold text-[#ffdf8e]">
            Sem ocupar
            <span className="block">cadeira</span>
          </span>
        ) : (
          <button
            type="button"
            className="ludo-rollbtn shrink-0"
            disabled={over || !iAmPlayer || !myTurn || state.rolled}
            onClick={onRoll}
            aria-label={myTurn && !state.rolled ? 'Rolar o dado' : `Dado: ${state.dice || 'ainda não rolado'}`}
          >
            <Dice3D value={state.dice} source={diceSource} rollKey={`${state.id ?? ''}:${state.seq ?? 0}:${state.dice}`} />
            {over ? 'Fim' : myTurn ? (state.rolled ? 'Mover' : 'Rolar') : 'Aguarde'}
          </button>
        )}
      </div>

      {/* jogadores nas cadeirinhas abaixo do tabuleiro */}
      <div className={`${compact ? 'mt-2' : 'mt-3'} grid grid-cols-4 gap-2`}>
        {state.players.map((p, i) => {
          const active = state.turn === i && !over;
          const info = playerInfo[p.uid];
          const team = myIndex >= 0
            ? (i % 2 === myIndex % 2 ? 'Sua dupla' : 'Dupla rival')
            : (i % 2 === 0 ? 'Dupla azul/verde' : 'Dupla vermelha/amarela');
          return (
            <div
              key={p.uid}
              className={`rounded-2xl px-1 text-center ring-1 transition ${compact ? 'py-1.5' : 'py-2.5'} ${active ? 'scale-[1.03]' : 'opacity-90'}`}
              style={{
                background: `linear-gradient(180deg, ${LUDO_COLORS[i]}2e, ${LUDO_COLORS[i]}12)`,
                ['--tw-ring-color' as string]: active ? '#f5c451' : `${LUDO_COLORS[i]}55`,
                boxShadow: active ? `0 0 22px ${LUDO_COLORS[i]}66` : undefined,
              }}
            >
              <span className="relative mx-auto block w-fit pb-1.5">
                <ChairBack seat={i} info={p.bot ? undefined : info} />
                {!p.bot && !p.quit && <MicBadge info={info} />}
                <span className="absolute -left-2 -top-1 z-10 rounded-full bg-[#241b5e] px-1.5 text-[11px] font-bold text-white ring-1 ring-white/30">
                  {state.tokens[i].filter((t) => t === LUDO_FINISH).length}/4
                </span>
              </span>
              <span className="mt-1.5 flex items-center justify-center gap-1 truncate text-[11px] font-bold text-paper">
                <span className="truncate">{p.name}{p.uid === myUid ? ' · você' : ''}</span>
                {p.bot && <BotSeal />}
              </span>
              {!compact && (
                <span className="block text-[9px] font-bold uppercase tracking-wide text-[#b9b3e6]">{team}</span>
              )}
              <span className="flex items-center justify-center gap-1 text-[11px] font-bold" style={{ color: active ? LUDO_COLORS[i] : '#93a1b5' }}>
                {p.quit ? 'Saiu' : state.winner !== null && i % 2 === state.winner % 2 ? 'Dupla venceu' : active ? (p.uid === myUid ? 'Sua vez' : p.bot ? 'BOT jogando' : 'Jogando') : p.bot ? 'BOT' : info?.speaking ? 'Falando' : 'Aguardando'}
                {!p.bot && info?.speaking && <span className="ludo-eq" aria-hidden="true"><span /><span /><span /></span>}
              </span>
              {active && <LudoStatusSeal status="jogando" />}
            </div>
          );
        })}
      </div>

      <div className={compact ? 'mt-2' : 'mt-3'}>
        <LudoTutorial activeStep={tutorialStep} compact={compact} />
      </div>

      {/* meu mic + emoji, como na sala (chat continua embaixo) */}
      <div className={`${compact ? 'ludo-actions-compact mt-2 flex-nowrap' : 'mt-3 flex-wrap'} flex items-center justify-center gap-2`}>
        {iAmPlayer && (
          <>
            <button
              onClick={onToggleMic}
              className={`flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm font-semibold active:scale-95 ${micOn ? 'bg-paper/10 text-paper ring-1 ring-paper/20' : 'bg-red-500 text-white'}`}
              aria-label={micOn ? 'Mutar meu microfone' : 'Desmutar meu microfone'}
              aria-pressed={!micOn}
            >
              <Icon name={micOn ? 'mic' : 'micOff'} size={16} />
              {micOn ? 'Mutar' : 'Desmutar'}
            </button>
            <button onClick={onEmoji} className="flex min-h-11 items-center gap-1.5 rounded-full bg-paper/10 px-4 text-sm font-semibold text-paper ring-1 ring-paper/20 active:scale-95" aria-label="Mandar emoji na sala">
              <Icon name="smile" size={16} /> Emoji
            </button>
          </>
        )}
        {over && (canManage ?? isHost) && (
          isHost ? (
            <button onClick={onStart} className="min-h-11 rounded-full bg-gradient-to-b from-[#ffdf8e] to-[#f5c451] px-6 text-sm font-extrabold text-[#4a3200] active:scale-95">
              Jogar de novo
            </button>
          ) : (
            <span className="text-xs font-medium text-faint/70">Só o dono da sala pode começar outra partida.</span>
          )
        )}
        {!over && iAmPlayer && (
          <button onClick={onQuit} className="min-h-11 rounded-full bg-paper/10 px-5 text-sm font-medium text-paper active:scale-95">
            {compact ? 'Sair' : 'Sair da partida'}
          </button>
        )}
        {!over && (canManage ?? isHost) && onEnd && (
          <button onClick={onEnd} className="min-h-11 rounded-full bg-paper/10 px-5 text-sm font-medium text-paper active:scale-95">
            {compact ? 'Encerrar' : 'Encerrar partida'}
          </button>
        )}
        {spectator && (
          <button onClick={onClose} className="min-h-11 rounded-full bg-paper/10 px-5 text-sm font-medium text-paper active:scale-95">
            Voltar para a sala
          </button>
        )}
      </div>
    </section>
  );
}
