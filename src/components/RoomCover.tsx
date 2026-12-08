import { useState } from 'react';
import type { CSSProperties } from 'react';
import { wallpaperPresetId, wallpaperStyle } from '../lib/wallpapers';

/**
 * Capa da sala sem nunca mostrar imagem quebrada.
 *
 * O `rooms.cover_url` pode ser três coisas: uma URL de foto do Cloudinary,
 * um fundo pronto guardado como `preset:<id>` ou nada. Renderizar o valor
 * direto num `<img>` quebra quando é `preset:<id>` (não é URL) e quando a
 * foto não carrega — era o que acontecia no cartão "Minha sala" da aba Eu.
 *
 * - `preset:<id>` → gradiente do papel de parede;
 * - URL de foto → a foto por cima do gradiente; se falhar, ela some e fica
 *   o gradiente (nunca aparece o ícone de imagem quebrada);
 * - sem capa → gradiente com a inicial da sala.
 */
function isRoomCoverUrl(coverUrl?: string | null): boolean {
  return !!coverUrl && /^https?:\/\//i.test(coverUrl);
}

export function RoomCover({
  coverUrl,
  name,
  color,
  className = '',
  style,
}: {
  coverUrl?: string | null;
  name: string;
  color: string;
  className?: string;
  style?: CSSProperties;
}) {
  // Guarda QUAL url falhou (não só "falhou"): se a capa mudar, a nova tenta de novo.
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  const cover = coverUrl ?? undefined;
  const preset = wallpaperPresetId(cover);
  const isUrl = isRoomCoverUrl(cover) && brokenUrl !== cover;
  const fallbackBg: CSSProperties = preset
    ? (wallpaperStyle(cover) ?? {})
    : { background: `linear-gradient(135deg, ${color}, #141a24)` };
  return (
    <div className={`relative overflow-hidden ${className}`} style={{ ...fallbackBg, ...style }}>
      {isUrl && (
        <img
          src={coverUrl as string}
          alt=""
          onError={() => setBrokenUrl(coverUrl as string)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
      <div className="flex h-full w-full items-center justify-center font-bold text-white">
        {(name.trim().charAt(0) || 'F').toUpperCase()}
      </div>
    </div>
  );
}
