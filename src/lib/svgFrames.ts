/**
 * Molduras SVG animadas — enviadas por Gabriel (zip 2026-12-09).
 *
 * O SVG vai INLINE no AvatarBadge (nunca em <img>, porque o navegador
 * bloqueia animações CSS dentro de <img>). Por isso os arquivos vivem em
 * src/assets (não em public/) e são importados com `?raw`: o texto do SVG
 * entra no pacote JavaScript e é injetado no DOM, com as animações do
 * src/molduras-animadas.css. Os gradientes já têm sufixo único por arquivo
 * (ex.: _fallou, _celestial), então dois usuários com a mesma moldura na
 * tela não conflitam (as definições são idênticas).
 */
import oficialSvg from '../assets/svg-frames/oficial.svg?raw';
import celestialSvg from '../assets/svg-frames/celestial.svg?raw';
import cyberSvg from '../assets/svg-frames/cyber.svg?raw';
import phoenixSvg from '../assets/svg-frames/phoenix.svg?raw';
import reaperSvg from '../assets/svg-frames/reaper.svg?raw';
import abyssSvg from '../assets/svg-frames/abyss.svg?raw';
import bloodmoonSvg from '../assets/svg-frames/bloodmoon.svg?raw';
import natalWreathSvg from '../assets/svg-frames/natal-wreath.svg?raw';
import natalSantaSvg from '../assets/svg-frames/natal-santa.svg?raw';
import natalFrostSvg from '../assets/svg-frames/natal-frost.svg?raw';

/** Chave (campo `svg` do catálogo) -> texto do SVG. */
export const SVG_FRAMES: Record<string, string> = {
  oficial: oficialSvg,
  celestial: celestialSvg,
  cyber: cyberSvg,
  phoenix: phoenixSvg,
  reaper: reaperSvg,
  abyss: abyssSvg,
  bloodmoon: bloodmoonSvg,
  'natal-wreath': natalWreathSvg,
  'natal-santa': natalSantaSvg,
  'natal-frost': natalFrostSvg,
};

/** Texto do SVG da moldura (chave do catálogo) — undefined quando não é SVG. */
export function svgFrameFor(key?: string | null): string | undefined {
  if (!key) return undefined;
  return SVG_FRAMES[key];
}
