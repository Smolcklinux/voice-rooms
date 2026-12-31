import type { CSSProperties } from 'react';
import { safeImageUrl } from './wireGuard';
import { optimizedImageUrl } from './imageDelivery';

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
  { id: 'aurora', name: 'Aurora', css: 'radial-gradient(120% 90% at 15% 0%, rgba(45,212,191,.85) 0%, transparent 55%), radial-gradient(100% 80% at 90% 20%, rgba(168,85,247,.8) 0%, transparent 60%), linear-gradient(160deg, #042f2e 0%, #134e4a 45%, #0b0f16 100%)' },
  { id: 'galaxia', name: 'Galáxia', css: 'radial-gradient(90% 70% at 80% 10%, rgba(236,72,153,.75) 0%, transparent 55%), radial-gradient(80% 70% at 10% 85%, rgba(59,130,246,.8) 0%, transparent 60%), linear-gradient(160deg, #1e1b4b 0%, #312e81 50%, #0b0f16 100%)' },
  { id: 'neon', name: 'Neon', css: 'radial-gradient(100% 80% at 50% 0%, rgba(34,211,238,.8) 0%, transparent 55%), radial-gradient(90% 80% at 90% 90%, rgba(217,70,239,.75) 0%, transparent 60%), linear-gradient(160deg, #082f49 0%, #111827 60%, #0b0f16 100%)' },
  { id: 'dourado', name: 'Dourado', css: 'radial-gradient(110% 85% at 20% 0%, rgba(251,191,36,.9) 0%, transparent 55%), radial-gradient(90% 75% at 95% 80%, rgba(180,83,9,.8) 0%, transparent 60%), linear-gradient(160deg, #451a03 0%, #78350f 50%, #0b0f16 100%)' },
  { id: 'menta', name: 'Menta', css: 'radial-gradient(110% 85% at 85% 0%, rgba(110,231,183,.85) 0%, transparent 55%), radial-gradient(90% 75% at 5% 90%, rgba(20,184,166,.75) 0%, transparent 60%), linear-gradient(160deg, #022c22 0%, #065f46 50%, #0b0f16 100%)' },
  { id: 'coral', name: 'Coral', css: 'radial-gradient(110% 85% at 15% 0%, rgba(251,113,133,.9) 0%, transparent 55%), radial-gradient(90% 75% at 95% 85%, rgba(249,115,22,.8) 0%, transparent 60%), linear-gradient(160deg, #4c0519 0%, #9f1239 50%, #0b0f16 100%)' },
  { id: 'violeta', name: 'Violeta', css: 'radial-gradient(100% 80% at 85% 0%, rgba(192,132,252,.85) 0%, transparent 55%), linear-gradient(160deg, #2e1065 0%, #7c3aed 55%, #0b0f16 100%)' },
  { id: 'oceano', name: 'Oceano', css: 'radial-gradient(100% 80% at 15% 0%, rgba(56,189,248,.85) 0%, transparent 55%), linear-gradient(160deg, #0c2d4d 0%, #0e7490 55%, #0b0f16 100%)' },
  { id: 'por-do-sol', name: 'Pôr do sol', css: 'radial-gradient(110% 85% at 50% 0%, rgba(251,146,60,.9) 0%, transparent 55%), linear-gradient(160deg, #3b0764 0%, #9d174d 55%, #0b0f16 100%)' },
  { id: 'floresta', name: 'Floresta', css: 'radial-gradient(100% 80% at 85% 0%, rgba(74,222,128,.8) 0%, transparent 55%), linear-gradient(160deg, #052e16 0%, #15803d 55%, #0b0f16 100%)' },
  { id: 'rosa', name: 'Rosa', css: 'radial-gradient(100% 80% at 15% 0%, rgba(249,168,212,.9) 0%, transparent 55%), linear-gradient(160deg, #500724 0%, #be185d 55%, #0b0f16 100%)' },
  { id: 'noite', name: 'Noite', css: 'radial-gradient(100% 80% at 80% 0%, rgba(148,163,184,.65) 0%, transparent 55%), linear-gradient(160deg, #0f172a 0%, #1e293b 60%, #0b0f16 100%)' },
  { id: 'ceu', name: 'Céu', css: 'radial-gradient(110% 85% at 50% 0%, rgba(125,211,252,.9) 0%, transparent 55%), linear-gradient(160deg, #082f49 0%, #0369a1 55%, #0b0f16 100%)' },
  { id: 'algodao-doce', name: 'Algodão doce', css: 'radial-gradient(100% 80% at 15% 0%, rgba(249,168,212,.9) 0%, transparent 55%), radial-gradient(90% 75% at 90% 85%, rgba(147,197,253,.85) 0%, transparent 60%), linear-gradient(160deg, #500724 0%, #831843 55%, #0b0f16 100%)' },
  { id: 'esmeralda', name: 'Esmeralda', css: 'radial-gradient(110% 85% at 85% 0%, rgba(52,211,153,.9) 0%, transparent 55%), linear-gradient(160deg, #022c22 0%, #065f46 55%, #0b0f16 100%)' },
  { id: 'lavanda', name: 'Lavanda', css: 'radial-gradient(110% 85% at 15% 0%, rgba(196,181,253,.9) 0%, transparent 55%), linear-gradient(160deg, #2e1065 0%, #6d28d9 55%, #0b0f16 100%)' },
  { id: 'grafite', name: 'Grafite', css: 'radial-gradient(110% 85% at 50% 0%, rgba(148,163,184,.75) 0%, transparent 55%), linear-gradient(160deg, #111827 0%, #374151 55%, #0b0f16 100%)' },
  { id: 'tropical', name: 'Tropical', css: 'radial-gradient(100% 80% at 85% 0%, rgba(45,212,191,.9) 0%, transparent 55%), radial-gradient(90% 75% at 10% 90%, rgba(250,204,21,.8) 0%, transparent 60%), linear-gradient(160deg, #042f2e 0%, #0f766e 55%, #0b0f16 100%)' },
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
  const safe = optimizedImageUrl(safeImageUrl(coverUrl));
  if (!safe) return undefined;
  return {
    backgroundImage: `linear-gradient(to bottom, rgba(11,15,22,0.72), rgba(11,15,22,0.9)), url("${safe}")`,
    backgroundSize: 'cover',
    backgroundPosition: 'center',
  };
}
