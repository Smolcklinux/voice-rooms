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
export interface AnimatedEmojiDef {
  /** Código hexadecimal do emoji (nome do arquivo em public/animated-emoji). */
  id: string;
  label: string;
  /** Caractere do emoji — viaja pelo canal de dados e é o fallback. */
  emoji: string;
}

export const ANIMATED_EMOJIS: AnimatedEmojiDef[] = [
  { id: '2764', label: 'Coração', emoji: '❤️' },
  { id: '1f44d', label: 'Joinha', emoji: '👍' },
  { id: '1f602', label: 'Risada', emoji: '😂' },
  { id: '1f62d', label: 'Choro', emoji: '😭' },
  { id: '1f621', label: 'Bravo', emoji: '😡' },
  { id: '1f60d', label: 'Apaixonado', emoji: '😍' },
  { id: '1f62e', label: 'Surpreso', emoji: '😮' },
  { id: '1f389', label: 'Festa', emoji: '🎉' },
  { id: '1f525', label: 'Fogo', emoji: '🔥' },
  { id: '1f44f', label: 'Palmas', emoji: '👏' },
  { id: '1f618', label: 'Beijo', emoji: '😘' },
  { id: '1f917', label: 'Abraço', emoji: '🤗' },
  { id: '1f923', label: 'Rolando de rir', emoji: '🤣' },
  { id: '1f973', label: 'Comemorando', emoji: '🥳' },
  { id: '1f929', label: 'Estrela', emoji: '🤩' },
  { id: '1f60e', label: 'Óculos', emoji: '😎' },
  { id: '1f631', label: 'Gritando', emoji: '😱' },
  { id: '1f634', label: 'Dormindo', emoji: '😴' },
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
 * os 10 em loop ao mesmo tempo no celular fraco. No toque, envia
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
      className="flex h-14 w-14 items-center justify-center rounded-xl bg-ink ring-1 ring-paper/10 active:scale-90 disabled:opacity-40"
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
