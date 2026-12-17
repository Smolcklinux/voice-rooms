import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useEffect, useMemo, useRef } from 'react';
import CurrencyIcon from './CurrencyIcon';
import { Icon } from './icons';
import '../celebracao.css';

/**
 * Celebração reutilizável do Fallou (endorfina): chuva de cristais,
 * ouros, corações ou estrelas caindo sobre um cartão que sobe com o
 * prêmio, só com transform/opacity (liso no celular fraco).
 *
 * Usos: check-in, tarefa resgatada, baú (convite/família), compra e
 * vestir na loja, coletar item de nível, retorno Lucky. O coração
 * explodindo (`kind="heart"`) fica pronto para o Momento usar ao
 * curtir, sem este componente conhecer o Momento.
 *
 * Acessibilidade: `prefers-reduced-motion` desliga a chuva e o cartão
 * só aparece (ver celebracao.css); o leitor de tela recebe o texto
 * pelo `role="status"`. Não bloqueia toque (pointer-events none).
 */
export type CelebrationKind = 'crystal' | 'gold' | 'heart' | 'star';

export interface CelebrationData {
  kind: CelebrationKind;
  title: string;
  subtitle?: string;
  /** Muda a cada celebração para a animação recomeçar. */
  key: number;
}

const PARTICLES = 18;

export default function Celebration({
  data,
  onDone,
  durationMs = 2600,
}: {
  data: CelebrationData | null;
  onDone: () => void;
  durationMs?: number;
}) {
  useBackClose(!!data, onDone, BACK_PRIORITY.overlay, 'celebracao');
  const particles = useMemo(
    () =>
      Array.from({ length: PARTICLES }, (_, i) => ({
        left: (i * 37 + 11) % 100,
        delay: ((i * 53) % 700) / 1000,
        duration: 1.5 + ((i * 29) % 90) / 100,
        size: 14 + ((i * 17) % 18),
        drift: ((i * 41) % 81) - 40,
        spin: ((i * 67) % 241) - 120,
      })),
    [data?.key],
  );

  // onDone inline muda a cada render do pai: guardar numa ref para o
  // relógio da celebração não reiniciar a cada renderização.
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);
  useEffect(() => {
    if (!data) return;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = window.setTimeout(() => onDoneRef.current(), reduced ? 1600 : durationMs);
    return () => window.clearTimeout(timer);
  }, [data, durationMs]);

  if (!data) return null;

  const particle = (size: number) =>
    data.kind === 'crystal' || data.kind === 'gold' ? (
      <CurrencyIcon kind={data.kind} size={size} />
    ) : (
      <Icon
        name={data.kind === 'heart' ? 'heart' : 'star'}
        size={size}
        className={data.kind === 'heart' ? 'text-rose-400' : 'text-amber-300'}
      />
    );

  return (
    <div className="celebration" role="status" aria-live="polite" key={data.key}>
      <div className="celebration-rain" aria-hidden="true">
        {particles.map((p, i) => (
          <span
            key={i}
            className="celebration-particle"
            style={
              {
                left: `${p.left}%`,
                animationDelay: `${p.delay}s`,
                animationDuration: `${p.duration}s`,
                '--drift': `${p.drift}px`,
                '--spin': `${p.spin}deg`,
              } as React.CSSProperties
            }
          >
            {particle(p.size)}
          </span>
        ))}
      </div>
      <div className="celebration-card">
        <span className="celebration-badge">{particle(54)}</span>
        <p className="celebration-title">{data.title}</p>
        {data.subtitle && <p className="celebration-subtitle">{data.subtitle}</p>}
      </div>
    </div>
  );
}

/** Atalho para montar o dado da celebração com chave nova. */
export function celebration(
  kind: CelebrationKind,
  title: string,
  subtitle?: string,
): CelebrationData {
  return { kind, title, subtitle, key: Date.now() + Math.random() };
}
