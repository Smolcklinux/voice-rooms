/**
 * Cena do presente na sala, pela escada cena x preço (lib/giftScene):
 * - topo (999+): TELA CHEIA limpa — vídeo com o som original completo
 *   ou cena pintada longa, sem janela e sem nada na frente. Quem
 *   mandou e quem recebeu aparece só no balão flutuante do topo
 *   (GiftAnnounceBalloon), nunca sobre o vídeo.
 * - grande (499-998): cena em tela cheia limpa, mais curta.
 * - palco (99-498) e vídeo barato (<999): cartão no centro com a
 *   sala visível atrás; vídeo barato é mini-cena muda, sem tela
 *   cheia e sem som longo (o som curto toca na chegada, RoomView).
 * Toque fecha. Sem combo em vídeo, sem selo e sem palavra de
 * raridade em nenhuma faixa.
 *
 * Movimento reduzido: vídeo NUNCA toca sozinho — mostra a arte
 * parada com quem mandou/recebeu e um botão "Tocar cena" (toque da
 * pessoa libera o vídeo); sem tocar, fecha sozinho em poucos
 * segundos. Cena CSS já nasce parada (GiftAnimation).
 *
 * Nunca tela preta (2026-12-15): enquanto o vídeo carrega, a arte do
 * presente ocupa a cena; se o carregamento falhar (chunk, rede ou
 * decodificação), o erro aparece escrito sobre a arte em vez de um
 * preto silencioso. A causa do preto em produção era a CSP barrando
 * o vídeo em data: — corrigida no loader (src/lib/giftVideo.ts), que
 * entrega URL blob:.
 */
import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import type { GiftEvent } from '../lib/types';
import { GIFT_CATALOG } from '../lib/gifts';
import { GIFT_ART } from '../assets/giftArt';
import { GiftAnimation } from './GiftAnimation';
import { loadGiftVideo } from '../lib/giftVideo';
import { giftScenePlan, type QueuedGiftScene } from '../lib/giftScene';
import { isEntryVideoEffect, loadEntryVideo } from '../lib/entryVideo';
import { loadRoomFx } from '../lib/fx';
import { ENTRY_EFFECT_META, EntryBanner, EntryEffectScene } from './EntryEffect';

/** Cena enfileirada: evento + contador de fusão honesto (giftScene). */
export type BigGift = QueuedGiftScene<GiftEvent>;

// Vídeo que não começa a tocar nesse prazo vira erro visível (a arte
// continua na tela), nunca um preto esperando o teto fechar sozinho.
const VIDEO_START_TIMEOUT_MS = 15000;
// Erro visível fica tempo de ler; toque fecha antes.
const VIDEO_ERROR_CLOSE_MS = 6000;
// Com movimento reduzido e sem toque, a arte parada fica só isto.
const REDUCED_STILL_CLOSE_MS = 5000;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  );
}

export default function GiftOverlay({
  gift,
  onClose,
  queuedCount = 0,
}: {
  gift: BigGift;
  onClose: () => void;
  /** Cenas pagas esperando atrás desta (contador honesto). */
  queuedCount?: number;
}) {
  useBackClose(true, onClose, BACK_PRIORITY.overlay, 'presente-grande');
  const def = GIFT_CATALOG.find((g) => g.id === gift.event.giftId);
  const price = def?.price ?? gift.event.price;
  const plan = giftScenePlan({
    price,
    qty: gift.event.qty,
    total: gift.event.total,
    video: def?.video,
  });
  const reduced = prefersReducedMotion();
  const [userPlay, setUserPlay] = useState(false);
  const [giftVideo, setGiftVideo] = useState('');
  const [videoError, setVideoError] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(false);
  // Vídeo só toca sozinho sem movimento reduzido; no topo, o toque
  // em "Tocar cena" libera. Mini-cena reduzida fica na arte parada.
  const showVideo =
    def?.video === true && (!reduced || (plan.fullscreenVideo && userPlay));
  useEffect(() => {
    // Presente novo (fila): zera o anterior — sem isto o vídeo velho
    // continuava na tela até o chunk do novo chegar.
    setGiftVideo('');
    setVideoError(false);
    setVideoPlaying(false);
    setUserPlay(false);
    if (!def?.video) return;
    const load = loadGiftVideo(gift.event.giftId);
    if (!load) {
      setVideoError(true);
      return;
    }
    let alive = true;
    void load
      .then((src) => {
        if (alive) setGiftVideo(src);
      })
      .catch(() => {
        if (alive) setVideoError(true);
      });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gift.key, gift.event.giftId]);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  // Som original só no vídeo do topo: quem enviou tem o gesto do
  // envio e toca com som; quem recebe pode ter o autoplay com som
  // bloqueado — aí toca mudo e o primeiro toque libera o som (sem
  // janela por cima), o próximo fecha. Mini-cena é sempre muda.
  // A chave "Som dos presentes" continua valendo.
  const [soundBlocked, setSoundBlocked] = useState(false);
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !giftVideo || !showVideo) return;
    if (!plan.fullscreenVideo || !loadRoomFx().giftSound) {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [giftVideo, showVideo, plan.fullscreenVideo]);
  // Ao fechar, solta o vídeo na hora (pausa + libera o decodificador e
  // o foco de áudio): o microfone de quem está na cadeira volta sem
  // brigar com o presente, e nenhum toque vaza para a sala atrás.
  useEffect(() => {
    return () => {
      const v = videoRef.current;
      if (v) {
        v.pause();
        v.removeAttribute('src');
        v.load();
      }
    };
  }, []);
  const handleTap = (e: MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const v = videoRef.current;
    if (plan.fullscreenVideo && showVideo && !videoError && soundBlocked && v) {
      v.muted = false;
      setSoundBlocked(false);
      void v.play().catch(() => undefined);
      return;
    }
    onClose();
  };
  // Duração pela escada: cena CSS/mini fecha no tempo da faixa
  // (cresce com o preço); vídeo do topo roda COMPLETO e fecha no
  // onEnded, com teto só a partir de quando começa a tocar
  // (carregamento lento não corta no meio nem fecha preto calado).
  useEffect(() => {
    if (videoError && def?.video) {
      const t = window.setTimeout(onClose, VIDEO_ERROR_CLOSE_MS);
      return () => window.clearTimeout(t);
    }
    if (plan.fullscreenVideo && showVideo) {
      if (!videoPlaying) {
        const t = window.setTimeout(() => setVideoError(true), VIDEO_START_TIMEOUT_MS);
        return () => window.clearTimeout(t);
      }
      const v = videoRef.current;
      const remaining =
        v && Number.isFinite(v.duration) && v.duration > 0
          ? Math.max(0, (v.duration - v.currentTime) * 1000)
          : 16000;
      const t = window.setTimeout(onClose, remaining + 4000);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(
      onClose,
      reduced && !userPlay
        ? Math.min(plan.durationMs, REDUCED_STILL_CLOSE_MS)
        : plan.durationMs,
    );
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gift.key, videoError, videoPlaying, showVideo, userPlay]);

  // Contador honesto: cenas fundidas nesta entrada e cenas pagas
  // esperando atrás — nada some em silêncio. É só número, sem nome
  // nem selo sobre a cena limpa do topo.
  const counter =
    gift.mergedScenes > 1 || queuedCount > 0 ? (
      <span
        className="absolute left-3 top-3 z-10 block rounded-full bg-black/65 px-3 py-1.5 text-xs font-bold text-white ring-1 ring-white/25"
        role="status"
      >
        {gift.mergedScenes > 1
          ? `${gift.mergedScenes} presentes juntos · ${gift.mergedTotal.toLocaleString('pt-BR')} cristais`
          : ''}
        {gift.mergedScenes > 1 && queuedCount > 0 ? ' · ' : ''}
        {queuedCount > 0
          ? `${queuedCount} ${queuedCount === 1 ? 'cena esperando' : 'cenas esperando'}`
          : ''}
      </span>
    ) : null;

  const artBackdrop = (
    <div
      className="absolute inset-0"
      style={{ background: `radial-gradient(90% 62% at 50% 38%, ${def?.color ?? '#7c3aed'}40, transparent 68%), linear-gradient(180deg, #131924, #070a10)` }}
      aria-hidden="true"
    >
      {GIFT_ART[gift.event.giftId] && (
        <img
          src={GIFT_ART[gift.event.giftId]}
          alt=""
          className="absolute inset-0 h-full w-full object-cover opacity-90"
        />
      )}
    </div>
  );

  const videoEl = showVideo ? (
    <video
      key={gift.key}
      ref={videoRef}
      src={giftVideo || undefined}
      poster={GIFT_ART[gift.event.giftId]}
      autoPlay
      muted={!plan.fullscreenVideo}
      playsInline
      preload="auto"
      className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${videoPlaying && !videoError ? 'opacity-100' : 'opacity-0'}`}
      aria-label={`${def?.name ?? 'Presente'} entregue pelo pet`}
      onPlaying={() => setVideoPlaying(true)}
      onError={() => setVideoError(true)}
      onEnded={plan.fullscreenVideo ? onClose : undefined}
    />
  ) : null;

  const errorNote = videoError && def?.video ? (
    <span className="absolute inset-x-0 bottom-0 z-10 flex justify-center px-6 pb-10" role="alert">
      <span className="block rounded-2xl bg-black/75 px-5 py-3 text-center text-sm font-semibold leading-relaxed text-white ring-1 ring-white/25">
        Não consegui carregar o vídeo de {def?.name ?? 'presente'}.
        <span className="block text-xs font-semibold text-white/75">Toque para fechar.</span>
      </span>
    </span>
  ) : null;

  if (!plan.fullscreen) {
    // Palco/mini: cartão no centro, sala visível e tocável atrás.
    // Quem mandou/recebeu vai escrito no cartão (aqui não é a cena
    // limpa do topo, onde isso mora no balão).
    return (
      <div className="pointer-events-none fixed inset-0 z-[70] flex items-center justify-center px-5">
        <button
          type="button"
          onClick={handleTap}
          aria-label={`Fechar cena de ${def?.name ?? 'presente'}`}
          className="pointer-events-auto relative aspect-[4/3] w-full max-w-[340px] overflow-hidden rounded-[24px] bg-black text-left shadow-[0_18px_50px_rgba(0,0,0,0.55)] ring-1 ring-white/20"
        >
          {def?.video ? (
            <>
              {artBackdrop}
              {videoEl}
            </>
          ) : (
            <span
              className="absolute inset-0"
              style={{ background: `radial-gradient(90% 62% at 50% 38%, ${def?.color ?? '#7c3aed'}33, transparent 68%), linear-gradient(180deg, #131924, #070a10)` }}
            >
              <GiftAnimation giftId={gift.event.giftId} preview />
            </span>
          )}
          {counter}
          <span className="absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/85 to-transparent px-4 pb-3 pt-8">
            <span className="block truncate text-sm font-bold text-white">
              {gift.event.fromName} mandou {def?.name ?? gift.event.giftName}
              {(gift.event.qty ?? 1) > 1 ? ` x${gift.event.qty}` : ''} para {gift.event.toName}
            </span>
          </span>
          {errorNote}
        </button>
      </div>
    );
  }

  // Grande/topo: TELA CHEIA limpa — sem janela, sem cartão e NADA na
  // frente da animação (sem nome de quem mandou, sem selo, sem
  // botão), fora o contador honesto quando há fusão/fila e, com
  // movimento reduzido, a arte parada com o botão de tocar.
  // Quem mandou/recebeu aparece no balão flutuante global.
  // A arte atrás do vídeo é só o fundo enquanto carrega: tocando, o
  // vídeo opaco cobre tudo e a tela volta a ser só o vídeo.
  return (
    <div
      className="fixed inset-0 z-[70] bg-black"
      // Sinal para o toast global segurar/pausar durante o vídeo em tela
      // cheia limpa (nada na frente) — ver ToastViewport.
      data-fallou-fullscreen-gift={plan.fullscreenVideo ? 'true' : undefined}
      onClick={handleTap}
      role="button"
      aria-label="Fechar animação do presente"
    >
      {def?.video ? (
        <>
          {artBackdrop}
          {videoEl}
          {reduced && !userPlay && (
            <div className="absolute inset-x-0 bottom-0 z-10 flex flex-col items-center gap-3 px-6 pb-10">
              <p className="rounded-2xl bg-black/75 px-5 py-3 text-center text-sm font-semibold leading-relaxed text-white ring-1 ring-white/25">
                {gift.event.fromName} mandou {def?.name ?? gift.event.giftName} para {gift.event.toName}.
                <span className="block text-xs font-semibold text-white/75">
                  Movimento reduzido ligado: a cena não toca sozinha.
                </span>
              </p>
              <button
                type="button"
                className="min-h-11 rounded-full bg-brand px-6 py-2.5 text-sm font-bold text-white active:scale-95"
                onClick={(e) => {
                  e.stopPropagation();
                  setUserPlay(true);
                }}
              >
                Tocar cena
              </button>
            </div>
          )}
          {errorNote}
        </>
      ) : (
        <div
          className="absolute inset-0"
          style={{ background: `radial-gradient(90% 62% at 50% 38%, ${def?.color ?? '#7c3aed'}33, transparent 68%), linear-gradient(180deg, #131924, #070a10)` }}
        >
          <GiftAnimation giftId={gift.event.giftId} />
        </div>
      )}
      {counter}
    </div>
  );
}

export interface EntryFx {
  name: string;
  effectId: string;
  key: number;
}

/**
 * Efeito de entrada VIP: a animação do efeito (~3,8 s) sobre a sala com
 * a faixa do nome de quem entrou. Não bloqueia o toque. Com movimento
 * reduzido, mostra só a faixa (sem a cena animada).
 *
 * Efeito em vídeo (Gemini): o vídeo toca COMPLETO em tela cheia com o
 * som original (respeitando a chave "Som do efeito de entrada"), a
 * faixa do nome fica embaixo, fora do vídeo, e o toque fecha — se o
 * navegador bloquear o som, o primeiro toque libera o som e o próximo
 * fecha, igual ao presente em vídeo.
 */
export function EntryOverlay({ entry, onClose }: { entry: EntryFx; onClose: () => void }) {
  useBackClose(true, onClose, BACK_PRIORITY.overlay, 'efeito-entrada');
  const reduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const isVideo = isEntryVideoEffect(entry.effectId) && !reduced;
  const [videoSrc, setVideoSrc] = useState('');
  const [videoError, setVideoError] = useState(false);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!isVideo) return;
    const load = loadEntryVideo(entry.effectId);
    if (!load) {
      setVideoError(true);
      return;
    }
    let alive = true;
    void load.then((src) => {
      if (alive) setVideoSrc(src);
    }).catch(() => {
      // Antes engolia o erro e ficava ~16s em poster parado, sem aviso.
      if (alive) setVideoError(true);
    });
    return () => { alive = false; };
  }, [entry.effectId, isVideo]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !videoSrc) return;
    if (!loadRoomFx().entrySound) {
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
  }, [videoSrc]);

  // Ao fechar, solta o vídeo na hora (decodificador e foco de áudio).
  useEffect(() => {
    return () => {
      const v = videoRef.current;
      if (v) {
        v.pause();
        v.removeAttribute('src');
        v.load();
      }
    };
  }, []);

  useEffect(() => {
    // Vídeo fecha no onEnded; o teto só cobre vídeo que nunca carrega.
    // Quando o vídeo chega, o teto recomeça pela duração real dele:
    // carregamento lento não corta no meio e vídeo longo não é cortado
    // pelo teto fixo antigo. Erro visível fecha em 6s (toque fecha antes).
    if (videoError) {
      const t = window.setTimeout(onClose, VIDEO_ERROR_CLOSE_MS);
      return () => window.clearTimeout(t);
    }
    const v = videoRef.current;
    const cap = !isVideo
      ? 3900
      : videoSrc && v && Number.isFinite(v.duration) && v.duration > 0
        ? Math.max(0, (v.duration - v.currentTime) * 1000) + 4000
        : 16000;
    const t = window.setTimeout(onClose, cap);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.key, videoSrc, videoError]);

  if (isVideo) {
    const handleTap = (e: MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      const v = videoRef.current;
      if (soundBlocked && v) {
        v.muted = false;
        setSoundBlocked(false);
        void v.play().catch(() => undefined);
        return;
      }
      onClose();
    };
    return (
      <div
        className="fixed inset-0 z-[65] flex flex-col bg-black"
        onClick={handleTap}
        role="button"
        aria-label="Fechar efeito de entrada"
      >
        <video
          ref={videoRef}
          src={videoSrc || undefined}
          poster={ENTRY_EFFECT_META[entry.effectId]?.poster}
          autoPlay
          playsInline
          className="min-h-0 w-full flex-1 object-contain"
          aria-label="Efeito de entrada do pet"
          onEnded={onClose}
          onError={() => setVideoError(true)}
        />
        {videoError && (
          <p role="status" className="mx-4 mb-2 rounded-2xl bg-inkdeep/85 px-4 py-3 text-center text-sm font-medium text-paper ring-1 ring-paper/20">
            Não consegui carregar o vídeo desta entrada. Toque para fechar.
          </p>
        )}
        <div className="flex justify-center px-4 pb-6 pt-3">
          <EntryBanner name={entry.name} effectId={entry.effectId} />
        </div>
      </div>
    );
  }

  return (
    <div className="fxe-overlay" aria-hidden>
      {!reduced && <EntryEffectScene effectId={entry.effectId} particles />}
      <div className="mt-2 flex justify-center px-4">
        <EntryBanner name={entry.name} effectId={entry.effectId} />
      </div>
    </div>
  );
}
