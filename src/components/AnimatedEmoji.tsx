import { useEffect, useRef, useState } from 'react';
import lottie from 'lottie-web/build/player/lottie_light';
import { fetchWithTimeout } from '../lib/withTimeout';

/**
 * Emojis animados da sala — Animated Noto Emoji, do Google.
 *
 * Origem: arquivos Lottie JSON oficiais do projeto Animated Noto Emoji
 * (https://googlefonts.github.io/noto-emoji-animation/), baixados do CDN
 * público do Google Fonts e guardados em `public/animated-emoji/`.
 * Licença: Creative Commons Attribution 4.0 (CC BY 4.0) — uso livre,
 * inclusive comercial, com crédito ao autor (o crédito aparece no seletor
 * de emojis da sala).
 *
 * Por que não os emojis animados da Meta (Facebook/Messenger/Instagram):
 * eles não têm licença livre clara — o próprio README do emoji-datasource
 * diz que as imagens do Facebook "não têm licenciamento claro" (© Meta).
 * Por isso usamos o Noto animado, que é o conjunto animado mais próximo
 * com licença livre verificada.
 */
/** Categorias do quadrado de emojis (Gabriel, 2026-12-22): a tira de
 * categorias arrasta para o lado; a grade rola para baixo. */
export type AnimatedEmojiCategory = 'danca' | 'festa' | 'risos' | 'amor' | 'reacoes';
export type EmojiCategory = 'danca' | 'festa' | 'risos' | 'amor' | 'reacoes';

export interface AnimatedEmojiDef {
  /** Código hexadecimal do emoji (nome do arquivo em public/animated-emoji). */
  id: string;
  label: string;
  /** Caractere do emoji — viaja pelo canal de dados e é o fallback. */
  emoji: string;
  category: EmojiCategory;
}

export const ANIMATED_EMOJIS: AnimatedEmojiDef[] = [
  // Dança e música
  { id: '1f483', label: 'Dançando', emoji: '💃', category: 'danca' },
  { id: '1faa9', label: 'Globo de espelhos', emoji: '🪩', category: 'danca' },
  { id: '1f3b6', label: 'Notas musicais', emoji: '🎶', category: 'danca' },
  { id: '2728', label: 'Brilhos', emoji: '✨', category: 'danca' },
  { id: '1f3b8', label: 'Guitarra', emoji: '🎸', category: 'danca' },
  { id: '1f941', label: 'Tambor', emoji: '🥁', category: 'danca' },
  { id: '1f3ba', label: 'Trompete', emoji: '🎺', category: 'danca' },
  { id: '1f3b7', label: 'Saxofone', emoji: '🎷', category: 'danca' },
  // Festa
  { id: '1f389', label: 'Festa', emoji: '🎉', category: 'festa' },
  { id: '1f973', label: 'Comemorando', emoji: '🥳', category: 'festa' },
  { id: '1f38a', label: 'Confete', emoji: '🎊', category: 'festa' },
  { id: '1f388', label: 'Balão', emoji: '🎈', category: 'festa' },
  { id: '1f942', label: 'Brinde', emoji: '🥂', category: 'festa' },
  { id: '1f382', label: 'Bolo de aniversário', emoji: '🎂', category: 'festa' },
  // Risos
  { id: '1f602', label: 'Risada', emoji: '😂', category: 'risos' },
  { id: '1f923', label: 'Rolando de rir', emoji: '🤣', category: 'risos' },
  { id: '1f604', label: 'Sorriso aberto', emoji: '😄', category: 'risos' },
  { id: '1f606', label: 'Rindo de olhos fechados', emoji: '😆', category: 'risos' },
  { id: '1f609', label: 'Piscadinha', emoji: '😉', category: 'risos' },
  { id: '1f61c', label: 'Língua de fora', emoji: '😜', category: 'risos' },
  { id: '1f92a', label: 'Cara maluca', emoji: '🤪', category: 'risos' },
  { id: '1f643', label: 'De cabeça para baixo', emoji: '🙃', category: 'risos' },
  // Amor
  { id: '2764', label: 'Coração', emoji: '❤️', category: 'amor' },
  { id: '1f60d', label: 'Apaixonado', emoji: '😍', category: 'amor' },
  { id: '1f618', label: 'Beijo', emoji: '😘', category: 'amor' },
  { id: '1f917', label: 'Abraço', emoji: '🤗', category: 'amor' },
  { id: '1f496', label: 'Coração brilhante', emoji: '💖', category: 'amor' },
  { id: '1f498', label: 'Coração flechado', emoji: '💘', category: 'amor' },
  { id: '1f970', label: 'Apaixonado com corações', emoji: '🥰', category: 'amor' },
  { id: '1f48b', label: 'Marca de beijo', emoji: '💋', category: 'amor' },
  // Reações
  { id: '1f44d', label: 'Joinha', emoji: '👍', category: 'reacoes' },
  { id: '1f44f', label: 'Palmas', emoji: '👏', category: 'reacoes' },
  { id: '1f525', label: 'Fogo', emoji: '🔥', category: 'reacoes' },
  { id: '1f62d', label: 'Choro', emoji: '😭', category: 'reacoes' },
  { id: '1f621', label: 'Bravo', emoji: '😡', category: 'reacoes' },
  { id: '1f62e', label: 'Surpreso', emoji: '😮', category: 'reacoes' },
  { id: '1f929', label: 'Estrela', emoji: '🤩', category: 'reacoes' },
  { id: '1f60e', label: 'Óculos', emoji: '😎', category: 'reacoes' },
  { id: '1f631', label: 'Gritando', emoji: '😱', category: 'reacoes' },
  { id: '1f634', label: 'Dormindo', emoji: '😴', category: 'reacoes' },
  { id: '1f44e', label: 'Não curti', emoji: '👎', category: 'reacoes' },
  { id: '1f64c', label: 'Mãos para cima', emoji: '🙌', category: 'reacoes' },
  { id: '1f4aa', label: 'Força', emoji: '💪', category: 'reacoes' },
  { id: '1f914', label: 'Pensando', emoji: '🤔', category: 'reacoes' },
  { id: '1f4af', label: 'Cem por cento', emoji: '💯', category: 'reacoes' },
  // Enxerto do catálogo maior (Criador A): mais dança/festa/risos/amor/reações.
  { id: '1fa70', label: 'Balé', emoji: '🩰', category: 'danca' },
  { id: '1f381', label: 'Presente', emoji: '🎁', category: 'festa' },
  { id: '1f386', label: 'Fogos', emoji: '🎆', category: 'festa' },
  { id: '1f31f', label: 'Estrela brilhante', emoji: '🌟', category: 'festa' },
  { id: '1f308', label: 'Arco-íris', emoji: '🌈', category: 'festa' },
  { id: '1f680', label: 'Foguete', emoji: '🚀', category: 'festa' },
  { id: '1f37b', label: 'Brinde', emoji: '🍻', category: 'festa' },
  { id: '1f600', label: 'Sorrisão', emoji: '😀', category: 'risos' },
  { id: '1f601', label: 'Rindo feliz', emoji: '😁', category: 'risos' },
  { id: '1f60b', label: 'Delícia', emoji: '😋', category: 'risos' },
  { id: '1f644', label: 'Revirando os olhos', emoji: '🙄', category: 'risos' },
  { id: '1f62c', label: 'Careta', emoji: '😬', category: 'risos' },
  { id: '1f92d', label: 'Segurando o riso', emoji: '🤭', category: 'risos' },
  { id: '1f60a', label: 'Feliz', emoji: '😊', category: 'amor' },
  { id: '1f495', label: 'Dois corações', emoji: '💕', category: 'amor' },
  { id: '1f493', label: 'Coração batendo', emoji: '💓', category: 'amor' },
  { id: '1f49e', label: 'Corações girando', emoji: '💞', category: 'amor' },
  { id: '1f44c', label: 'Perfeito', emoji: '👌', category: 'reacoes' },
  { id: '1f64f', label: 'Por favor', emoji: '🙏', category: 'reacoes' },
  { id: '1f44b', label: 'Tchauzinho', emoji: '👋', category: 'reacoes' },
  { id: '270c', label: 'Paz e amor', emoji: '✌️', category: 'reacoes' },
  { id: '1f91f', label: 'Te amo', emoji: '🤟', category: 'reacoes' },
  { id: '1f918', label: 'Rock', emoji: '🤘', category: 'reacoes' },
  { id: '1f91d', label: 'Aperto de mão', emoji: '🤝', category: 'reacoes' },
  { id: '2b50', label: 'Estrela', emoji: '⭐', category: 'reacoes' },
];

export function findAnimatedEmoji(id: string | undefined): AnimatedEmojiDef | undefined {
  if (!id) return undefined;
  return ANIMATED_EMOJIS.find((d) => d.id === id);
}

/** Cache dos JSONs Lottie já buscados (um por emoji). */
const lottieCache = new Map<string, Promise<unknown>>();

function loadLottieData(id: string): Promise<unknown> {
  const cached = lottieCache.get(id);
  if (cached) return cached;
  // Item 56: teto de espera — JSON pendurado não deixa o emoji em branco.
  const p = fetchWithTimeout(`/animated-emoji/${id}.json`, {}, 8000).then((r) => {
    if (!r.ok) throw new Error(`emoji animado ${id} não encontrado`);
    return r.json() as Promise<unknown>;
  });
  // Falha não fica cacheada: sem isso, um download que falhou uma vez
  // (rede fora do ar) deixava o emoji em fallback para sempre, até
  // recarregar o app.
  p.catch(() => {
    if (lottieCache.get(id) === p) lottieCache.delete(id);
  });
  lottieCache.set(id, p);
  return p;
}

/**
 * Mostra um emoji animado (Lottie). Sem o JSON ou com "reduzir movimento",
 * mostra o caractere do emoji.
 */
export function AnimatedEmojiView({
  animId,
  size = 48,
  loop = true,
}: {
  animId: string;
  size?: number;
  loop?: boolean;
}) {
  const hostRef = useRef<HTMLSpanElement>(null);
  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [failed, setFailed] = useState(reduced);
  const [ready, setReady] = useState(false);
  const def = findAnimatedEmoji(animId);

  // Trocar de emoji recomeça: falha de um não condena o próximo.
  useEffect(() => {
    setFailed(reduced());
    setReady(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animId]);

  useEffect(() => {
    if (!def || !hostRef.current || failed) return;
    let alive = true;
    let anim: ReturnType<typeof lottie.loadAnimation> | null = null;
    loadLottieData(def.id)
      .then((data) => {
        if (!alive || !hostRef.current) return;
        anim = lottie.loadAnimation({
          container: hostRef.current,
          renderer: 'svg',
          loop,
          autoplay: true,
          animationData: data as object,
        });
        setReady(true);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
      anim?.destroy();
    };
  }, [def, loop, failed]);

  if (!def) return null;
  if (failed) {
    return (
      <span style={{ fontSize: size, lineHeight: 1 }} role="img" aria-label={def.label}>
        {def.emoji}
      </span>
    );
  }
  // Enquanto o Lottie não monta, o caractere do emoji fica visível —
  // nunca um vão em branco esperando a rede.
  return (
    <span
      role="img"
      aria-label={def.label}
      style={{ display: 'inline-block', position: 'relative', width: size, height: size, lineHeight: 1 }}
    >
      {!ready && (
        <span aria-hidden="true" style={{ fontSize: size, lineHeight: 1 }}>
          {def.emoji}
        </span>
      )}
      <span
        ref={hostRef}
        aria-hidden="true"
        style={{ position: 'absolute', inset: 0, display: 'block', width: size, height: size }}
      />
    </span>
  );
}

/** Botão de um emoji animado no seletor.
 * Item 24 do check-up 2026-12-16: na grade vai o pôster parado (o
 * caractere do emoji); o Lottie monta só no item sob hover/foco — não
 * todos em loop ao mesmo tempo no celular fraco. No toque, envia
 * direto e a animação acontece na sala, que é o momento. */
export function AnimatedEmojiButton({
  def,
  size = 48,
  disabled,
  onTap,
}: {
  def: AnimatedEmojiDef;
  size?: number;
  disabled?: boolean;
  onTap: (def: AnimatedEmojiDef) => void;
}) {
  const [active, setActive] = useState(false);
  return (
    <button
      onClick={() => onTap(def)}
      disabled={disabled}
      onMouseEnter={() => setActive(true)}
      onMouseLeave={() => setActive(false)}
      onFocus={() => setActive(true)}
      onBlur={() => setActive(false)}
      data-animated={active || undefined}
      className="flex aspect-square w-full items-center justify-center rounded-2xl bg-ink ring-1 ring-paper/10 transition active:scale-90 disabled:opacity-40"
      aria-label={def.label}
    >
      {active ? (
        <AnimatedEmojiView animId={def.id} size={size} />
      ) : (
        <span aria-hidden="true" style={{ fontSize: size, lineHeight: 1 }}>
          {def.emoji}
        </span>
      )}
    </button>
  );
}
