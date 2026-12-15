/**
 * Presente grande na sala: TELA CHEIA limpa (Gabriel, 2026-12-13) — só a
 * animação/vídeo, sem janela e sem nada na frente. Quem mandou e quem
 * recebeu aparece no balão flutuante global (GiftAnnounceBalloon).
 * O vídeo toca com o SOM ORIGINAL dele (Gabriel, 2026-12-14), sem
 * música inventada. Toque fecha.
 */
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import type { GiftEvent } from '../lib/types';
import { GIFT_CATALOG } from '../lib/gifts';
import { GiftAnimation } from './GiftAnimation';
import { loadGiftVideo } from '../lib/giftVideo';
import { isEntryVideoEffect, loadEntryVideo } from '../lib/entryVideo';
import { loadRoomFx } from '../lib/fx';
import { ENTRY_EFFECT_META, EntryBanner, EntryEffectScene } from './EntryEffect';

export interface BigGift {
  event: GiftEvent;
  combo: number;
  key: number;
}

export default function GiftOverlay({ gift, onClose }: { gift: BigGift; onClose: () => void }) {
  const def = GIFT_CATALOG.find((g) => g.id === gift.event.giftId);
  const [giftVideo, setGiftVideo] = useState('');
  useEffect(() => {
    const load = loadGiftVideo(gift.event.giftId);
    if (!load) return;
    let alive = true;
    void load.then((src) => {
      if (alive) setGiftVideo(src);
    });
    return () => { alive = false; };
  }, [gift.event.giftId]);
  const price = def?.price ?? gift.event.price;
  const isBig = price >= 499;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  // Som original do vídeo: quem enviou tem o gesto do envio e toca com
  // som; quem recebe pode ter o autoplay com som bloqueado pelo
  // navegador — aí toca mudo e o primeiro toque libera o som (sem
  // janela por cima), o próximo fecha. A chave "Som dos presentes"
  // continua valendo.
  const [soundBlocked, setSoundBlocked] = useState(false);
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !giftVideo) return;
    if (!loadRoomFx().giftSound) {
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
  }, [giftVideo]);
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
    if (def?.video && soundBlocked && v) {
      v.muted = false;
      setSoundBlocked(false);
      void v.play().catch(() => undefined);
      return;
    }
    onClose();
  };
  // Gabriel (2026-12-14): o vídeo roda COMPLETO na sala e fecha no
  // onEnded; toque continua fechando antes. Sem vídeo, a animação
  // grande fica o tempo de sempre. O teto de segurança só existe para
  // vídeo que nunca carrega/começa.
  useEffect(() => {
    if (def?.video) {
      const t = window.setTimeout(onClose, 16000);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(onClose, isBig ? 4600 : 3600);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gift.key]);

  // Gabriel (2026-12-13): presente grande é TELA CHEIA limpa — sem janela,
  // sem cartão e NADA na frente da animação (sem nome de quem mandou, sem
  // selo, sem botão). Quem mandou/recebeu aparece no balão flutuante
  // global. Toque em qualquer lugar fecha; o som toca na sala.
  return (
    <div
      className="fixed inset-0 z-[70] bg-black"
      onClick={handleTap}
      role="button"
      aria-label="Fechar animação do presente"
    >
      {def?.video ? (
        <video
          ref={videoRef}
          src={giftVideo || undefined}
          autoPlay
          playsInline
          className="absolute inset-0 h-full w-full object-cover"
          aria-label={`${def?.name ?? 'Presente'} entregue pelo pet`}
          onEnded={onClose}
        />
      ) : (
        <div
          className="absolute inset-0"
          style={{ background: `radial-gradient(90% 62% at 50% 38%, ${def?.color ?? '#7c3aed'}33, transparent 68%), linear-gradient(180deg, #131924, #070a10)` }}
        >
          <GiftAnimation giftId={gift.event.giftId} />
        </div>
      )}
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
  const reduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const isVideo = isEntryVideoEffect(entry.effectId) && !reduced;
  const [videoSrc, setVideoSrc] = useState('');
  const [soundBlocked, setSoundBlocked] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!isVideo) return;
    const load = loadEntryVideo(entry.effectId);
    if (!load) return;
    let alive = true;
    void load.then((src) => {
      if (alive) setVideoSrc(src);
    }).catch(() => undefined);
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
    // Quando o vídeo chega, o teto recomeça: carregamento lento não
    // pode cortar o vídeo no meio.
    const t = window.setTimeout(onClose, isVideo ? 16000 : 3900);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.key, videoSrc]);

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
        />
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
