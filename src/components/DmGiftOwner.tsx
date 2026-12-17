import { useEffect, useRef, useState } from 'react';
import { GIFT_CATALOG } from '../lib/gifts';
import { GIFT_ART } from '../assets/giftArt';
import { loadGiftVideo } from '../lib/giftVideo';
import { loadRoomFx, playGiftSound } from '../lib/fx';
import { canonicalUid } from '../lib/staff';
import { Icon } from './icons';

/**
 * Enxertos B/C do combinado A das Mensagens (Gabriel, 2026-12-17):
 * 1) cena de presente MAIOR do Criador B no privado — arte pintada que já
 *    existe no app (GIFT_ART / vídeo do Gemini via loadGiftVideo), com
 *    som, sem preço para quem recebeu e sem coração vetorial;
 * 2) selo do dono GRANDE do Criador C com cartão anti-imitação — arte
 *    real do Gemini (assets/sealArt, chave `dono`), explicando que o
 *    selo nasce no servidor pelo UID e não pode ser imitado por nome
 *    ou foto.
 *
 * LIMITE HONESTO (não fingir débito): hoje NÃO existe caminho provado de
 * débito de presente no privado. `sendGiftOnServer`
 * (lib/walletServer.ts) chama a RPC `gift_send_server`, e a definição
 * vigente (migração 073, igual à 065) recusa presente sem sala —
 * "Presente precisa de uma sala" — e exige destinatário dentro da sala.
 * Por isso este arquivo é só visual + props: quem integra liga
 * `onCombo`/`onReplay` ao envio real quando existir uma RPC de presente
 * no privado (débito no servidor, uma vez só, com prova). Nada aqui
 * debita, credita ou promete saldo.
 *
 * Regras da casa aplicadas: presente com vídeo NÃO tem combo; sem vídeo
 * tem combo com barra de tempo diminuindo (janela de 12s, a mesma do
 * combo flutuante da sala) e, ao expirar, o botão some e só volta com
 * um novo envio pela loja. Sem emoji de interface, sem laranja/dourado
 * (paleta violeta/ciano do app), alvos de toque de 44px.
 */

/** Janela do combo no privado: a mesma do combo flutuante da sala. */
export const DM_GIFT_COMBO_WINDOW_MS = 12_000;

/** Combo só para presente SEM vídeo (Gabriel, 2026-12-15). */
export function dmGiftAllowsCombo(giftId: string): boolean {
  const def = GIFT_CATALOG.find((g) => g.id === giftId);
  return Boolean(def && !def.video);
}

export interface DmGiftSceneCardProps {
  /** Id do presente no catálogo (lib/gifts.ts). Id desconhecido: não renderiza. */
  giftId: string;
  /** Nome de quem mandou (já saneado por quem chama). */
  senderName: string;
  /** Nome de quem recebeu; omitir quando é a própria pessoa vendo. */
  recipientName?: string;
  /** 'received' nunca mostra preço; 'sent' também não (só quantidade). */
  direction: 'received' | 'sent';
  /** Quantidade/combo acumulado (xN). Padrão 1. */
  count?: number;
  /**
   * Toque de combo (só aparece sem vídeo, direção 'sent' e com esta
   * prop). Quem integra faz o débito real no servidor; sem a prop,
   * nenhum botão de combo aparece — nunca um botão que finge enviar.
   */
  onCombo?: () => void;
  /** Combo em andamento (envio travado): desabilita o botão. */
  comboBusy?: boolean;
  /** Instante (Date.now) em que a janela do combo fecha. */
  comboEndsAt?: number;
  /** Tocar som/cena ao montar. Padrão true (respeita "Som dos presentes"). */
  autoPlay?: boolean;
  preview?: boolean;
  className?: string;
}

/**
 * Cartão-cena do presente na conversa privada: arte pintada grande
 * (vídeo com som original quando o presente tem vídeo; cena pintada com
 * movimento leve + som do presente quando não tem), nome do presente e
 * de quem mandou/recebeu. Sem preço, sem selo "Vídeo", sem
 * épico/raro/lendário.
 */
export function DmGiftSceneCard({
  giftId,
  senderName,
  recipientName,
  direction,
  count = 1,
  onCombo,
  comboBusy = false,
  comboEndsAt,
  autoPlay = true,
  preview = false,
  className = '',
}: DmGiftSceneCardProps) {
  const def = GIFT_CATALOG.find((g) => g.id === giftId);
  const [videoSrc, setVideoSrc] = useState('');
  const [videoError, setVideoError] = useState(false);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [muted, setMuted] = useState(false);
  const [replayKey, setReplayKey] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const reducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const hasVideo = Boolean(def?.video);
  const showCombo =
    direction === 'sent' && Boolean(onCombo) && dmGiftAllowsCombo(giftId);

  // Vídeo do presente (arte do Gemini já no app), carregado sob demanda.
  useEffect(() => {
    setVideoSrc('');
    setVideoError(false);
    setSoundBlocked(false);
    if (!hasVideo) return;
    const load = loadGiftVideo(giftId);
    if (!load) {
      setVideoError(true);
      return;
    }
    let alive = true;
    void load
      .then((src) => {
        if (alive) setVideoSrc(src);
      })
      .catch(() => {
        if (alive) setVideoError(true);
      });
    return () => {
      alive = false;
    };
  }, [giftId, hasVideo, replayKey]);

  // Som original do vídeo; autoplay com som bloqueado toca mudo e o
  // botão de som (44px) libera — mesmo comportamento da sala.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !videoSrc || !autoPlay) return;
    if (!loadRoomFx().giftSound || muted) {
      v.muted = true;
      void v.play().catch(() => undefined);
      return;
    }
    v.muted = false;
    v.play().catch(() => {
      v.muted = true;
      setSoundBlocked(true);
      void v.play().catch(() => undefined);
    });
  }, [videoSrc, autoPlay, muted]);

  // Presente sem vídeo: som do presente ao montar/repetir (a chave
  // "Som dos presentes" é conferida dentro de playGiftSound).
  useEffect(() => {
    if (!def || hasVideo || !autoPlay || muted) return;
    playGiftSound(giftId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [giftId, replayKey]);

  // Barra de tempo do combo diminuindo; ao expirar, o botão some.
  const [comboLeft, setComboLeft] = useState(1);
  useEffect(() => {
    if (!showCombo || !comboEndsAt) {
      setComboLeft(1);
      return;
    }
    const tick = () =>
      setComboLeft(
        Math.max(0, Math.min(1, (comboEndsAt - Date.now()) / DM_GIFT_COMBO_WINDOW_MS)),
      );
    tick();
    const t = window.setInterval(tick, 100);
    return () => window.clearInterval(t);
  }, [showCombo, comboEndsAt]);
  const comboAlive = showCombo && (!comboEndsAt || comboLeft > 0);

  if (!def) return null;
  const art = GIFT_ART[giftId] ?? '';
  const who = preview
    ? 'Prévia — ainda não enviado'
    : direction === 'received'
      ? `${senderName} mandou para você`
      : recipientName
        ? `Você mandou para ${recipientName}`
        : 'Você mandou';

  const replay = () => {
    setMuted(false);
    setReplayKey((k) => k + 1);
    if (!hasVideo) playGiftSound(giftId);
  };

  const toggleSound = () => {
    const v = videoRef.current;
    if (hasVideo && soundBlocked && v) {
      v.muted = false;
      setSoundBlocked(false);
      setMuted(false);
      void v.play().catch(() => undefined);
      return;
    }
    setMuted((m) => !m);
  };

  return (
    <section
      aria-label={`Presente ${def.name}. ${who}.`}
      className={`w-full max-w-[320px] overflow-hidden rounded-3xl bg-[#14101f] ring-1 ring-violet-400/30 ${className}`}
    >
      <style>{`
        @keyframes dm-gift-rise { 0% { transform: translateY(10px) scale(.96); opacity: 0; }
          100% { transform: translateY(0) scale(1); opacity: 1; } }
        @keyframes dm-gift-float { 0%,100% { transform: translateY(0); }
          50% { transform: translateY(-8px); } }
        @keyframes dm-gift-spark { 0% { transform: translateY(0) scale(1); opacity: 0; }
          25% { opacity: 1; } 100% { transform: translateY(-64px) scale(.4); opacity: 0; } }
        @keyframes dm-gift-eq { 0%,100% { transform: scaleY(.35); } 50% { transform: scaleY(1); } }
        .dm-gift-rise { animation: dm-gift-rise .45s ease-out both; }
        .dm-gift-float { animation: dm-gift-float 3.2s ease-in-out infinite; }
        .dm-gift-spark { animation: dm-gift-spark 2.6s ease-out infinite; }
        .dm-gift-eq { transform-origin: bottom; animation: dm-gift-eq .9s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) {
          .dm-gift-rise, .dm-gift-float, .dm-gift-spark, .dm-gift-eq { animation: none; }
        }
      `}</style>

      {/* Cena maior: vídeo limpo com som original, ou arte pintada grande
          sobre palco violeta/ciano com faíscas (só transform/opacity). */}
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-[radial-gradient(120%_100%_at_50%_0%,#2a1b4d_0%,#14101f_70%)]">
        {hasVideo && videoSrc && !videoError ? (
          <video
            key={replayKey}
            ref={videoRef}
            src={videoSrc}
            className="h-full w-full object-cover"
            playsInline
            preload="auto"
            aria-label={`Cena do presente ${def.name}`}
          />
        ) : (
          <>
            {art ? (
              <img
                src={art}
                alt={`Arte do presente ${def.name}`}
                draggable={false}
                className={`absolute inset-0 m-auto h-[78%] w-[78%] select-none object-contain drop-shadow-[0_10px_24px_rgba(0,0,0,0.55)] ${
                  reducedMotion ? '' : 'dm-gift-float'
                }`}
              />
            ) : (
              <div className="absolute inset-0 grid place-items-center text-violet-300">
                <Icon name="gift" size={72} />
              </div>
            )}
            {!reducedMotion &&
              [18, 38, 58, 78].map((left, i) => (
                <span
                  key={left}
                  aria-hidden="true"
                  className="dm-gift-spark absolute bottom-[18%] h-1.5 w-1.5 rounded-full bg-cyan-300"
                  style={{ left: `${left}%`, animationDelay: `${i * 0.55}s` }}
                />
              ))}
            {videoError && (
              <p className="absolute inset-x-3 bottom-3 rounded-xl bg-black/70 px-3 py-2 text-center text-[12px] font-medium text-violet-100">
                A cena não carregou agora. Toque em repetir para tentar de novo.
              </p>
            )}
          </>
        )}

        {count > 1 && (
          <span className="absolute right-3 top-3 rounded-full bg-violet-600 px-2.5 py-1 text-[13px] font-bold leading-none text-white ring-1 ring-violet-300/60">
            x{count}
          </span>
        )}

        {/* Equalizador: a cena está tocando com som (sem selo escrito). */}
        {!muted && !reducedMotion && (
          <span aria-hidden="true" className="absolute bottom-3 left-3 flex h-4 items-end gap-[3px]">
            {[0, 1, 2, 3].map((i) => (
              <span
                key={i}
                className="dm-gift-eq w-[3px] rounded-full bg-cyan-300"
                style={{ height: 16, animationDelay: `${i * 0.14}s` }}
              />
            ))}
          </span>
        )}
      </div>

      <div className="dm-gift-rise px-4 pb-4 pt-3">
        <p className="text-[16px] font-bold leading-tight text-white">{def.name}</p>
        <p className="mt-0.5 text-[13px] leading-snug text-violet-200/80">{who}</p>

        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            onClick={replay}
            aria-label={`Repetir a cena de ${def.name}`}
            className="flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full bg-violet-600/25 px-3 text-[13px] font-semibold text-violet-100 ring-1 ring-violet-400/40 active:bg-violet-600/40"
          >
            <Icon name="refresh" size={18} />
            Repetir
          </button>
          <button
            type="button"
            onClick={toggleSound}
            aria-label={muted || soundBlocked ? 'Ligar o som da cena' : 'Silenciar a cena'}
            aria-pressed={!muted && !soundBlocked}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-violet-600/25 text-violet-100 ring-1 ring-violet-400/40 active:bg-violet-600/40"
          >
            <Icon name={muted || soundBlocked ? 'volumeOff' : 'volume'} size={20} />
          </button>

          {comboAlive && (
            <button
              type="button"
              onClick={onCombo}
              disabled={comboBusy}
              aria-label={`Mandar ${def.name} de novo em combo`}
              className="relative ml-auto h-11 min-w-[104px] overflow-hidden rounded-full bg-violet-600 px-4 text-[14px] font-bold text-white ring-1 ring-violet-300/60 disabled:opacity-50"
            >
              <span
                aria-hidden="true"
                className="absolute inset-y-0 left-0 bg-cyan-400/35"
                style={{ width: `${comboLeft * 100}%` }}
              />
              <span className="relative">Combo{count > 1 ? ` x${count}` : ''}</span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

export interface DmOwnerAntiImitationCardProps {
  /** UID da conta da conversa. O cartão só existe para o UID 1 canônico. */
  uid: string;
  /** Nome exibido do dono (já saneado por quem chama). */
  ownerName: string;
  /** Fechar o cartão (botão de 44px). Sem a prop, sem botão de fechar. */
  onDismiss?: () => void;
  className?: string;
}

let ownerSealCache = '';
let ownerSealPromise: Promise<string> | null = null;

function loadOwnerSeal(): Promise<string> {
  if (ownerSealCache) return Promise.resolve(ownerSealCache);
  ownerSealPromise ??= import('../assets/sealArt')
    .then((m) => {
      ownerSealCache = m.SEAL_ART.dono ?? '';
      return ownerSealCache;
    })
    .catch(() => {
      ownerSealPromise = null;
      return '';
    });
  return ownerSealPromise;
}

/**
 * Cartão anti-imitação do dono (enxerto do Criador C): selo do dono
 * GRANDE e real ao lado da explicação de que ele nasce no servidor pelo
 * UID — nome, foto e bio qualquer conta copia; este selo, não. Só
 * renderiza para o UID 1 canônico ("01", "1e1" e afins não passam,
 * mesmo critério do AdminBadges). Paleta violeta/ciano, sem dourado.
 */
export function DmOwnerAntiImitationCard({
  uid,
  ownerName,
  onDismiss,
  className = '',
}: DmOwnerAntiImitationCardProps) {
  const [seal, setSeal] = useState(ownerSealCache);
  useEffect(() => {
    if (seal) return;
    let alive = true;
    void loadOwnerSeal().then((src) => {
      if (alive && src) setSeal(src);
    });
    return () => {
      alive = false;
    };
  }, [seal]);

  if (canonicalUid(uid) !== 1) return null;

  return (
    <section
      aria-label={`${ownerName} é o dono do Fallou, verificado pelo selo do servidor.`}
      className={`relative w-full overflow-hidden rounded-3xl bg-[#171126] p-4 ring-1 ring-violet-400/35 ${className}`}
    >
      <div className="flex items-start gap-3.5">
        {seal ? (
          <img
            src={seal}
            alt="Selo do dono do Fallou"
            width={84}
            height={84}
            draggable={false}
            className="h-[84px] w-[84px] shrink-0 select-none object-contain drop-shadow-[0_6px_16px_rgba(0,0,0,0.5)]"
          />
        ) : (
          <span
            aria-hidden="true"
            className="grid h-[84px] w-[84px] shrink-0 place-items-center rounded-full bg-violet-500/20 text-violet-200 ring-1 ring-violet-400/40"
          >
            <Icon name="shield" size={40} />
          </span>
        )}

        <div className="min-w-0 flex-1 pt-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[16px] font-bold leading-tight text-white">{ownerName}</span>
            <span className="rounded-full bg-violet-600/30 px-2 py-0.5 text-[11px] font-bold leading-none text-violet-100 ring-1 ring-violet-300/50">
              Dono do Fallou
            </span>
          </p>
          <p className="mt-1.5 text-[13px] leading-snug text-violet-100/85">
            Este selo só existe nesta conta. Ele nasce no servidor pelo UID do
            dono — não vem do nome, da foto nem da bio, então nenhuma outra
            conta consegue imitar. Se alguém com o mesmo nome ou a mesma foto
            não tiver este selo grande, não é o dono.
          </p>
        </div>

        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Fechar o cartão do dono"
            className="-mr-1 -mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-violet-200/80 active:bg-violet-600/25"
          >
            <Icon name="close" size={20} />
          </button>
        )}
      </div>
    </section>
  );
}
