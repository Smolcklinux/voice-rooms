import type { CSSProperties } from 'react';
import { safeImageUrl } from './wireGuard';

/**
 * Papel de parede da sala (fundo).
 *
 * O fundo da sala é o `rooms.cover_url` da sala: ou uma foto enviada ao
 * Cloudinary (URL) ou um fundo pronto do app, guardado como
 * `preset:<id>`. Os dois salvam por sala no Supabase (db.updateRoom) e
 * no aparelho (saveRoomExtras) — o mesmo fluxo da capa.
 *
 * O estilo sempre põe um gradiente escuro por cima, para o texto
 * continuar legível (igual ao que já era feito com a foto da capa).
 */

export interface WallpaperPreset {
  id: string;
  name: string;
  /** Gradiente do fundo (por baixo do véu escuro de legibilidade). */
  css: string;
}

export const WALLPAPER_PRESETS: WallpaperPreset[] = [
  { id: 'violeta', name: 'Violeta', css: 'linear-gradient(160deg, #2e1065 0%, #7c3aed 55%, #0b0f16 100%)' },
  { id: 'oceano', name: 'Oceano', css: 'linear-gradient(160deg, #0c2d4d 0%, #0e7490 55%, #0b0f16 100%)' },
  { id: 'por-do-sol', name: 'Pôr do sol', css: 'linear-gradient(160deg, #3b0764 0%, #9d174d 55%, #0b0f16 100%)' },
  { id: 'floresta', name: 'Floresta', css: 'linear-gradient(160deg, #052e16 0%, #15803d 55%, #0b0f16 100%)' },
  { id: 'rosa', name: 'Rosa', css: 'linear-gradient(160deg, #500724 0%, #be185d 55%, #0b0f16 100%)' },
  { id: 'noite', name: 'Noite', css: 'linear-gradient(160deg, #0f172a 0%, #1e293b 60%, #0b0f16 100%)' },
];

const PRESET_PREFIX = 'preset:';

/** `preset:<id>` guardado no cover_url, ou null quando é foto/ausente. */
export function wallpaperPresetId(coverUrl?: string): string | null {
  if (!coverUrl || !coverUrl.startsWith(PRESET_PREFIX)) return null;
  return coverUrl.slice(PRESET_PREFIX.length);
}

export function wallpaperPresetValue(id: string): string {
  return `${PRESET_PREFIX}${id}`;
}

export function findWallpaperPreset(id: string | null): WallpaperPreset | null {
  if (!id) return null;
  return WALLPAPER_PRESETS.find((p) => p.id === id) ?? null;
}

/** Estilo do fundo da sala a partir do cover_url (foto, preset ou nada). */
export function wallpaperStyle(coverUrl?: string): CSSProperties | undefined {
  if (!coverUrl) return undefined;
  const preset = findWallpaperPreset(wallpaperPresetId(coverUrl));
  if (preset) {
    return {
      backgroundImage: `linear-gradient(to bottom, rgba(11,15,22,0.35), rgba(11,15,22,0.78)), ${preset.css}`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
    };
  }
  const safe = safeImageUrl(coverUrl);
  if (!safe) return undefined;
  return {
    backgroundImage: `linear-gradient(to bottom, rgba(11,15,22,0.55), rgba(11,15,22,0.82)), url("${safe}")`,
    backgroundSize: 'cover',
    backgroundPosition: 'center',
  };
}
