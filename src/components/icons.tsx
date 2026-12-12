import { lazy, Suspense, useEffect, useState } from 'react';
import type { CSSProperties, ReactElement } from 'react';
import { frameClassFor, frameColorFor, frameImageFor, frameLottieFor, frameSvgFor } from '../lib/accessories';
import { cleanText, safeColor, safeImageUrl } from '../lib/wireGuard';
// O overlay Lottie (lottie-web) só carrega quando um avatar veste uma
// moldura Lottie legada — sem ela, o app inicial não paga esse peso
// (otimização do bundle, fatia B). As molduras da loja hoje são SVG/CSS.
const FrameLottieOverlay = lazy(() =>
  import('./FrameLottie').then((m) => ({ default: m.FrameLottieOverlay })),
);

/** Ícones SVG em linha (traço, currentColor) — nenhum emoji na interface. */
export type IconName =
  | 'mic'
  | 'micOff'
  | 'video'
  | 'videoOff'
  | 'switchCamera'
  | 'gift'
  | 'chat'
  | 'trophy'
  | 'users'
  | 'search'
  | 'plus'
  | 'volume'
  | 'volumeOff'
  | 'soundTest'
  | 'close'
  | 'check'
  | 'lock'
  | 'crown'
  | 'leave'
  | 'coins'
  | 'send'
  | 'copy'
  | 'chevronLeft'
  | 'live'
  | 'globe'
  | 'music'
  | 'camera'
  | 'user'
  | 'dice'
  | 'gamepad'
  | 'heart'
  | 'calendar'
  | 'settings'
  | 'edit'
  | 'share'
  | 'unlock'
  | 'star'
  | 'zap'
  | 'wallet'
  | 'medal'
  | 'gem'
  | 'store'
  | 'sparkles'
  | 'image'
  | 'eye'
  | 'shield'
  | 'filter'
  | 'pin'
  | 'play'
  | 'pause'
  | 'trash'
  | 'phone'
  | 'flag'
  | 'bell'
  | 'home'
  | 'armchair'
  | 'flame'
  | 'smile'
  | 'menu'
  | 'dots'
  | 'chatText';

const PATHS: Record<IconName, ReactElement> = {
  mic: (
    <>
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 10v2a7 7 0 0 0 14 0v-2" />
      <line x1="12" y1="19" x2="12" y2="22" />
    </>
  ),
  micOff: (
    <>
      <line x1="2" y1="2" x2="22" y2="22" />
      <path d="M18.9 12.7A7 7 0 0 0 18 10v-1.5a3 3 0 0 0-5.1-2.1M15 9.9V5a3 3 0 0 0-5.7-1.3" />
      <path d="M17 16.9A7 7 0 0 1 5 12v-2m5.4 9.9A7 7 0 0 0 19 12" />
      <line x1="12" y1="19" x2="12" y2="22" />
    </>
  ),
  video: (
    <>
      <path d="M23 7l-7 5 7 5V7z" />
      <rect x="1" y="5" width="15" height="14" rx="2" />
    </>
  ),
  videoOff: (
    <>
      <path d="M16 16v1a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2m5.66 0H14a2 2 0 0 1 2 2v3.34l1 1L23 7v10" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </>
  ),
  switchCamera: (
    <>
      <polyline points="23 4 23 10 17 10" />
      <polyline points="1 20 1 14 7 14" />
      <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
    </>
  ),
  gift: (
    <>
      <polyline points="20 12 20 22 4 22 4 12" />
      <rect x="2" y="7" width="20" height="5" />
      <line x1="12" y1="22" x2="12" y2="7" />
      <path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z" />
      <path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z" />
    </>
  ),
  chat: (
    <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
  ),
  trophy: (
    <>
      <path d="M8 21h8" />
      <path d="M12 17v4" />
      <path d="M7 4h10v6a5 5 0 0 1-10 0V4z" />
      <path d="M7 6H4.5a2.5 2.5 0 0 0 0 5H7" />
      <path d="M17 6h2.5a2.5 2.5 0 0 1 0 5H17" />
    </>
  ),
  users: (
    <>
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="8" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </>
  ),
  plus: (
    <>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </>
  ),
  volume: (
    <>
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
      <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
    </>
  ),
  volumeOff: (
    <>
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <line x1="23" y1="9" x2="17" y2="15" />
      <line x1="17" y1="9" x2="23" y2="15" />
    </>
  ),
  soundTest: (
    <>
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
      <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
    </>
  ),
  close: (
    <>
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </>
  ),
  check: <polyline points="20 6 9 17 4 12" />,
  lock: (
    <>
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </>
  ),
  crown: <path d="M3 8l4.5 3L12 5l4.5 6L21 8l-1.6 10H4.6L3 8z" fill="currentColor" stroke="none" />,
  leave: (
    <>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </>
  ),
  coins: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M15 9.5c-.6-1-1.7-1.5-3-1.5-1.8 0-3 .9-3 2.2 0 2.8 6 1.4 6 3.9 0 1.3-1.2 2.2-3 2.2-1.3 0-2.4-.5-3-1.5" />
      <line x1="12" y1="7" x2="12" y2="8" />
      <line x1="12" y1="16" x2="12" y2="17" />
    </>
  ),
  send: (
    <>
      <line x1="22" y1="2" x2="11" y2="13" />
      <polygon points="22 2 15 22 11 13 2 9 22 2" />
    </>
  ),
  copy: (
    <>
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </>
  ),
  chevronLeft: <polyline points="15 18 9 12 15 6" />,
  live: <circle cx="12" cy="12" r="6" fill="currentColor" stroke="none" />,
  globe: (
    <>
      <circle cx="12" cy="12" r="10" />
      <line x1="2" y1="12" x2="22" y2="12" />
      <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
    </>
  ),
  music: (
    <>
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </>
  ),
  camera: (
    <>
      <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
      <circle cx="12" cy="13" r="4" />
    </>
  ),
  user: (
    <>
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </>
  ),
  dice: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <circle cx="8.5" cy="8.5" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="15.5" cy="8.5" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="8.5" cy="15.5" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="15.5" cy="15.5" r="1.3" fill="currentColor" stroke="none" />
    </>
  ),
  gamepad: (
    <>
      <path d="M6 12h4M8 10v4M15 13h.01M18 11h.01" />
      <path d="M17.32 5H6.68a4 4 0 0 0-3.98 3.59L2 15a3 3 0 0 0 5.6 1.6L9 14h6l1.4 2.6A3 3 0 0 0 22 15l-.7-6.41A4 4 0 0 0 17.32 5z" />
    </>
  ),
  heart: (
    <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
  ),
  calendar: (
    <>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </>
  ),
  edit: (
    <>
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </>
  ),
  share: (
    <>
      <circle cx="18" cy="5" r="3" />
      <circle cx="6" cy="12" r="3" />
      <circle cx="18" cy="19" r="3" />
      <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
      <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
    </>
  ),
  unlock: (
    <>
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 9.9-1" />
    </>
  ),
  star: (
    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
  ),
  zap: <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />,
  wallet: (
    <>
      <path d="M20 7H4a2 2 0 0 1 0-4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5" />
      <path d="M16 13h.01" />
      <path d="M2 7h20" />
    </>
  ),
  medal: (
    <>
      <circle cx="12" cy="9" r="6" />
      <path d="M8.5 14L7 22l5-3 5 3-1.5-8" />
      <path d="M12 6.5l.9 1.8 2 .3-1.4 1.4.3 2-1.8-1-1.8 1 .3-2L9.1 8.6l2-.3.9-1.8z" fill="currentColor" stroke="none" />
    </>
  ),
  gem: (
    <>
      <path d="M6 3h12l4 6-10 12L2 9l4-6z" />
      <path d="M2 9h20" />
      <path d="M12 21L8 9l4-6 4 6-4 12" />
    </>
  ),
  store: (
    <>
      <path d="M3 9l1.5-5h15L21 9" />
      <path d="M4 9v11a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V9" />
      <path d="M9 21v-6h6v6" />
      <path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0" />
    </>
  ),
  sparkles: (
    <>
      <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
      <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z" />
    </>
  ),
  image: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="8.5" cy="8.5" r="1.5" />
      <path d="M21 15l-5-5L5 21" />
    </>
  ),
  eye: (
    <>
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  shield: (
    <>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="M9 12l2 2 4-4" />
    </>
  ),
  filter: (
    <>
      <line x1="4" y1="6" x2="20" y2="6" />
      <circle cx="9" cy="6" r="2" />
      <line x1="4" y1="12" x2="20" y2="12" />
      <circle cx="15" cy="12" r="2" />
      <line x1="4" y1="18" x2="20" y2="18" />
      <circle cx="7" cy="18" r="2" />
    </>
  ),
  pin: (
    <>
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z" />
      <circle cx="12" cy="10" r="3" />
    </>
  ),
  flag: (
    <>
      <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
      <line x1="4" y1="22" x2="4" y2="15" />
    </>
  ),
  bell: (
    <>
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </>
  ),
  home: (
    <>
      <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <polyline points="9 22 9 12 15 12 15 22" />
    </>
  ),
  armchair: (
    <>
      <path d="M6 11V7a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v4" />
      <path d="M4 11a2 2 0 0 1 4 0v1h8v-1a2 2 0 0 1 4 0v3a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-3Z" />
      <path d="M7 20v-2" />
      <path d="M17 20v-2" />
    </>
  ),
  flame: (
    <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" />
  ),
  smile: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M8 14s1.5 2 4 2 4-2 4-2" />
      <line x1="9" y1="9" x2="9.01" y2="9" />
      <line x1="15" y1="9" x2="15.01" y2="9" />
    </>
  ),
  // Três risquinhos (menu da barra de baixo da sala).
  menu: (
    <>
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </>
  ),
  // Três pontinhos verticais (Centro de Diversão, no topo da sala).
  dots: (
    <>
      <circle cx="12" cy="5" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="12" cy="19" r="1.6" fill="currentColor" stroke="none" />
    </>
  ),
  // Balão de conversa com linhas (chat privado).
  chatText: (
    <>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      <line x1="9" y1="9" x2="15" y2="9" />
      <line x1="9" y1="13" x2="13" y2="13" />
    </>
  ),
  play: (
    <polygon points="6 3 20 12 6 21 6 3" fill="currentColor" stroke="none" />
  ),
  pause: (
    <>
      <rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none" />
      <rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none" />
    </>
  ),
  trash: (
    <>
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <line x1="10" y1="11" x2="10" y2="17" />
      <line x1="14" y1="11" x2="14" y2="17" />
    </>
  ),
  phone: (
    <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
  ),
};

export function Icon({
  name,
  size = 20,
  className = '',
  style,
}: {
  name: IconName;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={style}
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}

/** Avatar com a inicial do nome dentro de um círculo colorido (ou a foto enviada).
 * `frameId` (opcional): moldura de avatar vestida (id do catálogo) — anel
 * animado em volta da foto (loja, migração 015). Sem ele, o avatar é o de sempre. */
export function AvatarBadge({
  name,
  color,
  size = 40,
  fontSize,
  imageUrl,
  frameId,
  fill,
}: {
  name: string;
  color: string;
  size?: number;
  fontSize?: number;
  imageUrl?: string;
  frameId?: string;
  /** Preenche o pai (ex.: a cadeira do palco) em vez de ter tamanho fixo. */
  fill?: boolean;
}) {
  const safeName = cleanText(name, 20, 'Usuário');
  const initial = (safeName.charAt(0) || 'F').toUpperCase();
  // Cor sempre válida (hex): cor forjada via wire/banco não vira CSS livre.
  const bg = safeColor(color);
  // Foto só de host esperado; blob: é prévia local do próprio aparelho.
  const safeImage = imageUrl?.startsWith('blob:') ? imageUrl : safeImageUrl(imageUrl);
  // Se a foto não carregar (URL expirada, sem rede), a foto some e fica o
  // círculo colorido com a inicial — nunca um círculo invisível. Antes, o
  // ramo com foto não tinha a inicial por baixo: foto quebrada + cor vazia
  // = avatar invisível ocupando espaço (o caso do Eu/perfil do Gabriel).
  const [imgFailed, setImgFailed] = useState(false);
  // URL trocou (trocou a foto): tenta carregar de novo em vez de ficar
  // preso no fallback da URL antiga.
  useEffect(() => {
    setImgFailed(false);
  }, [safeImage]);
  const showPhoto = !!safeImage && !imgFailed;
  // Moldura: envolve o círculo num anel (animado nas molduras novas).
  // Moldura SVG (enviada por Gabriel): o SVG vai INLINE no DOM — nunca
  // em <img>, porque o navegador bloqueia as animações CSS dentro de
  // <img>. Sem ela, vale a Lottie; sem ela, o anel CSS de sempre (ou o
  // anel estático das antigas).
  const wrapWithFrame = (badge: ReactElement) => {
    // Moldura-imagem (Constelação, só pelo painel): PNG/WebP transparente
    // por cima da foto, mesma geometria das SVG/Lottie, com brilho
    // pulsante no CSS (partículas cintilando).
    const frameImage = frameImageFor(frameId);
    if (frameImage) {
      return (
        <span className={`avatar-frame avatar-frame-image ${fill ? 'h-full w-full' : ''}`}>
          {badge}
          <img src={frameImage} alt="" aria-hidden="true" className="avatar-frame-img" draggable={false} />
        </span>
      );
    }
    const svgMarkup = frameSvgFor(frameId);
    if (svgMarkup) {
      return (
        <span className={`avatar-frame avatar-frame-svg ${fill ? 'h-full w-full' : ''}`}>
          {badge}
          {/* SVG confiável (arquivo do próprio app); as animações vêm do
              molduras-animadas.css importado no main.tsx. */}
          <span
            className="avatar-frame-svg-anim"
            aria-hidden="true"
            dangerouslySetInnerHTML={{ __html: svgMarkup }}
          />
        </span>
      );
    }
    const lottieFile = frameLottieFor(frameId);
    if (lottieFile) {
      return (
        <span className={`avatar-frame avatar-frame-lottie ${fill ? 'h-full w-full' : ''}`}>
          {badge}
          <Suspense fallback={null}>
            <FrameLottieOverlay file={lottieFile} />
          </Suspense>
        </span>
      );
    }
    const frameCls = frameClassFor(frameId);
    if (!frameCls) return badge;
    const frameColor = frameColorFor(frameId);
    return (
      <span
        className={`avatar-frame ${frameCls} ${fill ? 'h-full w-full' : ''}`}
        style={
          frameColor
            ? ({ '--frame-color': frameColor } as CSSProperties)
            : undefined
        }
      >
        {badge}
      </span>
    );
  };
  return wrapWithFrame(
    <span
      className="relative flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full font-bold text-paper"
      style={
        fill
          ? { background: bg, width: '100%', height: '100%', fontSize: fontSize ?? '2rem' }
          : { background: bg, width: size, height: size, fontSize: fontSize ?? size * 0.45 }
      }
    >
      <span aria-hidden="true">{initial}</span>
      {showPhoto && (
        <>
          {/* A foto de trás é SÓ fundo: desfocada e escurecida, atrás da foto
              da frente. A foto da frente aparece inteira (object-contain) sem
              cortar o rosto — fotos em retrato (como a do Google) perdiam a
              testa e o queixo com object-cover. */}
          <img src={safeImage} alt="" aria-hidden="true" loading="lazy" decoding="async" referrerPolicy="no-referrer" className="absolute inset-0 h-full w-full scale-125 object-cover blur-md" />
          <span aria-hidden="true" className="absolute inset-0 bg-ink/45" />
          <img
            src={safeImage}
            alt={safeName}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="absolute inset-0 h-full w-full object-contain"
          />
        </>
      )}
    </span>
  );
}

/** Desenhos SVG simples dos presentes (preenchidos com a cor do presente). */
export function GiftIcon({ icon, color, size = 32 }: { icon: string; color: string; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    'aria-hidden': true as const,
  };
  switch (icon) {
    case 'rose':
      return (
        <svg {...common}>
          <g fill={color}>
            <circle cx="12" cy="6.5" r="3.6" />
            <circle cx="7.5" cy="10.5" r="3.6" />
            <circle cx="16.5" cy="10.5" r="3.6" />
            <circle cx="9" cy="15.5" r="3.6" />
            <circle cx="15" cy="15.5" r="3.6" />
          </g>
          <circle cx="12" cy="11" r="3" fill="#eef1f6" opacity="0.9" />
          <path d="M12 18.5V22" stroke="#22c55e" strokeWidth="2" strokeLinecap="round" />
        </svg>
      );
    case 'heart':
      return (
        <svg {...common}>
          <path
            d="M12 21C7 16.5 3 13 3 8.9 3 6 5.2 4 7.8 4c1.7 0 3.2.9 4.2 2.3C13 4.9 14.5 4 16.2 4 18.8 4 21 6 21 8.9c0 4.1-4 7.6-9 12.1z"
            fill={color}
          />
        </svg>
      );
    case 'kiss':
      return (
        <svg {...common}>
          <path
            d="M2 10.5c2.5-2.6 6-2.6 10 0 4-2.6 7.5-2.6 10 0-1 4.8-4.5 8-10 8s-9-3.2-10-8z"
            fill={color}
          />
          <path d="M8 13.5h8" stroke="#eef1f6" strokeWidth="1.4" strokeLinecap="round" opacity="0.8" />
        </svg>
      );
    case 'beer':
      return (
        <svg {...common}>
          <path d="M6 5h10v12a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5z" fill={color} />
          <path d="M16 7h1.5a2.5 2.5 0 0 1 0 5H16" fill="none" stroke={color} strokeWidth="2" />
          <circle cx="9" cy="4" r="1.4" fill={color} />
          <circle cx="12.5" cy="3" r="1.4" fill={color} />
          <path d="M8.5 11h5" stroke="#eef1f6" strokeWidth="1.6" strokeLinecap="round" opacity="0.85" />
        </svg>
      );
    case 'cake':
      return (
        <svg {...common}>
          <path d="M4 13h16v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-5z" fill={color} />
          <rect x="4" y="9.5" width="16" height="3.5" fill={color} opacity="0.75" />
          <path d="M8 5.5V9.5M12 4.5V9.5M16 5.5V9.5" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="8" cy="4" r="1.1" fill="#fbbf24" />
          <circle cx="12" cy="3" r="1.1" fill="#fbbf24" />
          <circle cx="16" cy="4" r="1.1" fill="#fbbf24" />
        </svg>
      );
    case 'crown':
      return (
        <svg {...common}>
          <path d="M3 8l4.5 3L12 5l4.5 6L21 8l-1.6 10H4.6L3 8z" fill={color} />
        </svg>
      );
    case 'car':
      return (
        <svg {...common}>
          <path
            d="M3 14l1.8-4.6A2 2 0 0 1 6.7 8h10.6a2 2 0 0 1 1.9 1.4L21 14v4h-2.5M3 14v4h2.5M3 14h18"
            fill="none"
            stroke={color}
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <circle cx="7.5" cy="18" r="2" fill={color} />
          <circle cx="16.5" cy="18" r="2" fill={color} />
        </svg>
      );
    case 'rocket':
      return (
        <svg {...common}>
          <path
            d="M12 2c3 2.2 4.5 5.8 4.5 9.2L19 14l-3.4.6c-.8 2.4-2 3.9-3.6 4.9-1.6-1-2.8-2.5-3.6-4.9L5 14l2.5-2.8C7.5 7.8 9 4.2 12 2z"
            fill={color}
          />
          <circle cx="12" cy="9.5" r="2" fill="#eef1f6" opacity="0.85" />
        </svg>
      );
    case 'diamond':
      return (
        <svg {...common}>
          <path d="M7 3h10l4 6-9 12L3 9l4-6z" fill={color} />
          <path d="M3 9h18M12 21L8.5 9 12 3l3.5 6L12 21" stroke="#eef1f6" strokeWidth="1" fill="none" opacity="0.7" />
        </svg>
      );
    case 'castle':
      return (
        <svg {...common}>
          <path
            d="M6 21V10l-2-1V5h2v2.5h2V5h2.5v2.5h2V5H15v2.5h2V5h2v4l-2 1v11H6z"
            fill={color}
          />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" fill={color} />
          <text x="12" y="16" textAnchor="middle" fontSize="11" fontWeight="bold" fill="#eef1f6">
            {icon.charAt(0).toUpperCase()}
          </text>
        </svg>
      );
  }
}
