import { useEffect, useState } from 'react';

/**
 * Selo real do Fallou (artes do Gemini aprovadas por Gabriel em
 * 2026-12-16, em `src/assets/sealArt.ts`): dono / equipe / oficial /
 * sala / staff. Componente central — quem decide QUAL selo aparece é
 * quem chama (AdminBadge, pelo UID canônico / canal / cargo na sala);
 * aqui só renderiza a arte pequena ao lado do rótulo textual.
 *
 * A arte (WebP 128px base64, ~42 KB o módulo) entra por import
 * dinâmico, mesmo padrão do giftSceneArt: fora do bundle inicial,
 * carregada uma vez e cacheada no módulo — montagens seguintes já
 * nascem com a arte, sem piscar. Antes de carregar (e no SSR, onde
 * useEffect não roda) fica um espaço reservado do mesmo tamanho com
 * o rótulo visível: sem salto de layout e sem quebrar build/SSR.
 * Se o import falhar, o rótulo textual continua sozinho.
 */

export type SealKind = 'dono' | 'equipe' | 'oficial' | 'sala' | 'staff';

let sealArtCache: Record<string, string> | null = null;
let sealArtPromise: Promise<Record<string, string>> | null = null;

function loadSealArt(): Promise<Record<string, string>> {
  if (sealArtCache) return Promise.resolve(sealArtCache);
  sealArtPromise ??= import('../assets/sealArt')
    .then((m) => {
      sealArtCache = m.SEAL_ART;
      return sealArtCache;
    })
    .catch(() => {
      // Falha de rede/chunk: libera nova tentativa na próxima montagem.
      sealArtPromise = null;
      return {};
    });
  return sealArtPromise;
}

/** Selo legível: 14–30px conforme o uso (listas 19–22, dono 30 na
 * lista/Eu e 24 no cabeçalho da conversa — combinado A). */
export function clampSealSize(size: number | undefined): number {
  if (size === undefined || !Number.isFinite(size)) return 16;
  return Math.min(30, Math.max(14, Math.round(size)));
}

export function SealBadge({
  kind,
  label,
  aria,
  size,
  showLabel = true,
  labelClassName = '',
  className = '',
}: {
  kind: SealKind;
  /** Rótulo textual ao lado do selo (mantido onde já existia). */
  label: string;
  /** Texto acessível/tooltip; padrão: o próprio rótulo. */
  aria?: string;
  /** Tamanho pedido do selo; limitado a 14–30px. */
  size?: number;
  showLabel?: boolean;
  labelClassName?: string;
  className?: string;
}) {
  const px = clampSealSize(size);
  const [src, setSrc] = useState<string>(() => sealArtCache?.[kind] ?? '');

  useEffect(() => {
    if (src) return;
    let alive = true;
    void loadSealArt().then((art) => {
      if (alive && art[kind]) setSrc(art[kind]);
    });
    return () => {
      alive = false;
    };
  }, [kind, src]);

  const accessible = aria ?? label;
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 align-middle ${className}`}
      title={accessible}
    >
      {src ? (
        <img
          src={src}
          alt={accessible}
          width={px}
          height={px}
          loading="lazy"
          decoding="async"
          draggable={false}
          className="shrink-0 select-none object-contain"
          style={{
            width: px,
            height: px,
            // Contorno suave: arte transparente legível em fundo claro e escuro.
            filter: 'drop-shadow(0 1px 1px rgba(0,0,0,0.45))',
          }}
        />
      ) : (
        <span
          aria-hidden="true"
          className="inline-block shrink-0 rounded-full bg-violet-500/20 ring-1 ring-violet-400/40"
          style={{ width: px, height: px }}
        />
      )}
      {showLabel && (
        <span
          aria-hidden="true"
          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold leading-none ring-1 ${labelClassName}`}
        >
          {label}
        </span>
      )}
    </span>
  );
}
