import { memo, useEffect, useRef, useState } from 'react';
import { Gift3DIcon } from './Gift3D';
import type { CSSProperties, ReactElement } from 'react';
import { findAccessory, frameClassFor, frameColorFor, loadFrameImage, seatFrameCenter, seatFrameScaleFactor } from '../lib/accessories';
import { onShopFramesCatalogChange, resolveOwnerFrameId } from '../lib/ownerFrameArt';
import { cleanText, safeColor, safeImageUrl } from '../lib/wireGuard';
import { optimizedImageUrl } from '../lib/imageDelivery';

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
  | 'volumeLow'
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
  | 'eyeOff'
  | 'mail'
  | 'shield'
  | 'filter'
  | 'pin'
  | 'play'
  | 'pause'
  | 'trash'
  | 'flag'
  | 'bell'
  | 'home'
  | 'armchair'
  | 'popcorn'
  | 'flame'
  | 'smile'
  | 'menu'
  | 'dots'
  | 'chatText'
  | 'paw'
  | 'arrowRight'
  | 'film'
  | 'refresh'
  | 'alert'
  | 'info'
  | 'phone';

const PATHS: Record<IconName, ReactElement> = {
  phone: (<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.08 4.18 2 2 0 0 1 4.06 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />),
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
  // Item 80: volume baixo é alto-falante com um arco só — nunca o X
  // de mudo, que significa som desligado.
  volumeLow: (
    <>
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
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
  alert: (
    <>
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="16" x2="12" y2="12" />
      <line x1="12" y1="8" x2="12.01" y2="8" />
    </>
  ),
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
  eyeOff: (
    <>
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </>
  ),
  mail: (
    <>
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="m22 7-10 6L2 7" />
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
  popcorn: (
    <>
      <path d="M6 10h12l-1.2 10a2 2 0 0 1-2 1.8H9.2a2 2 0 0 1-2-1.8L6 10Z" />
      <path d="M6 10a3 3 0 0 1 1-5.8A3.5 3.5 0 0 1 12 3a3.5 3.5 0 0 1 5 1.2A3 3 0 0 1 18 10" />
      <path d="M10 10l.8 11" />
      <path d="M14 10l-.8 11" />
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
  // Patinha do pet — marca do Fallou (filtro "Mesmo Pet" do Planeta).
  paw: (
    <>
      <circle cx="5" cy="10" r="1.7" />
      <circle cx="9" cy="5.5" r="1.8" />
      <circle cx="15" cy="5.5" r="1.8" />
      <circle cx="19" cy="10" r="1.7" />
      <path d="M12 11c3.2 0 6 2.5 6 5.2 0 1.9-1.5 3.3-3.4 3.3-1 0-1.7-.4-2.6-.4s-1.6.4-2.6.4C7.5 19.5 6 18.1 6 16.2 6 13.5 8.8 11 12 11z" />
    </>
  ),
  arrowRight: (
    <>
      <line x1="4" y1="12" x2="20" y2="12" />
      <polyline points="14 6 20 12 14 18" />
    </>
  ),
  film: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <line x1="7" y1="4" x2="7" y2="20" />
      <line x1="17" y1="4" x2="17" y2="20" />
      <line x1="3" y1="9" x2="7" y2="9" />
      <line x1="3" y1="15" x2="7" y2="15" />
      <line x1="17" y1="9" x2="21" y2="9" />
      <line x1="17" y1="15" x2="21" y2="15" />
    </>
  ),
  refresh: (
    <>
      <polyline points="23 4 23 10 17 10" />
      <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
    </>
  ),
};

export const Icon = memo(function Icon({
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
});

/* Moldura fora da tela não anima (item 23 do check-up 2026-12-16):
   um IntersectionObserver compartilhado por todos os avatares marca quem
   saiu da tela com .frame-offscreen (CSS pausa os loops) e quem voltou
   retoma. Com 15 cadeiras + plateia no Redmi 15C, loop girando fora da
   tela é pintura jogada fora. Aba escondida pausa todas de uma vez. */
let frameObserver: IntersectionObserver | null = null;
const frameCallbacks = new WeakMap<Element, (visible: boolean) => void>();

function observeFrame(el: Element, cb: (visible: boolean) => void): () => void {
  if (typeof IntersectionObserver === 'undefined') return () => undefined;
  if (!frameObserver) {
    frameObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          frameCallbacks.get(entry.target)?.(entry.isIntersecting);
        }
      },
      // Retoma um pouco antes de entrar na tela: sem piscar parado.
      { rootMargin: '96px' },
    );
    document.addEventListener('visibilitychange', () => {
      document.documentElement.classList.toggle('fallou-tab-hidden', document.hidden);
    });
  }
  frameCallbacks.set(el, cb);
  frameObserver.observe(el);
  return () => {
    frameCallbacks.delete(el);
    frameObserver?.unobserve(el);
  };
}

/** Avatar com a inicial do nome dentro de um círculo colorido (ou a foto enviada).
 * `frameId` (opcional): moldura de avatar vestida (id do catálogo) — anel
 * animado em volta da foto (loja, migração 015). Sem ele, o avatar é o de sempre. */
export const AvatarBadge = memo(function AvatarBadge({
  name,
  color,
  size = 40,
  fontSize,
  imageUrl,
  frameId,
  ownerUid,
  petId: _petId,
  fill,
  frameScaleFactor = 1,
  frameCenterOverride,
}: {
  name: string;
  color: string;
  size?: number;
  fontSize?: number;
  imageUrl?: string;
  frameId?: string;
  /** Dono da moldura vestida (uid de quem está com ela). Com ele, a
   * arte desenhada é a CONGELADA da compra do dono
   * (shop_frame_art_owned), não a arte atual do slot: arte nova da
   * loja não muda quem já comprou, nem na tela dos outros (sala,
   * perfil alheio, listas). Sem ele, ou sem snapshot/erro, vale a
   * arte atual do slot — o avatar nunca quebra por isso. */
  ownerUid?: string | number;
  /** Pet oficial de quem veste (cor da Constelação do Pet). */
  petId?: string;
  /** Preenche o pai (ex.: a cadeira do palco) em vez de ter tamanho fixo. */
  fill?: boolean;
  /**
   * Fator aplicado ao frameScale da moldura pintada (padrão 1 = catálogo).
   * Só a cadeira da sala passa fator, por moldura
   * (seatFrameScaleFactor em accessories, rodada 2: 0,969–1,11),
   * para o furo da arte encaixar exatamente na borda da foto e o
   * ornamento ficar inteiro por fora dela. Nenhuma outra tela
   * passa o fator.
   */
  frameScaleFactor?: number;
  /**
   * Centro real do furo da arte em % da imagem, quando difere do
   * frameCenter do catálogo. Só a cadeira da sala passa
   * (seatFrameCenter em accessories); sem ele vale o catálogo e
   * as outras telas não mudam.
   */
  frameCenterOverride?: [number, number];
}) {
  // Props da cadeira guardadas: dentro do desenho, arte congelada
  // do dono usa a geometria da arte dela (ver wrapWithFrame).
  const frameScaleFactorProp = frameScaleFactor;
  const frameCenterOverrideProp = frameCenterOverride;
  const safeName = cleanText(name, 20, 'Usuário');
  const initial = (safeName.charAt(0) || 'F').toUpperCase();
  // Cor sempre válida (hex): cor forjada via wire/banco não vira CSS livre.
  const bg = safeColor(color);
  // Foto só de host esperado; blob: é prévia local do próprio aparelho.
  const safeImage = imageUrl?.startsWith('blob:') ? imageUrl : optimizedImageUrl(safeImageUrl(imageUrl));
  // Se a foto não carregar (URL expirada, sem rede), a foto some e fica o
  // círculo colorido com a inicial — nunca um círculo invisível. Antes, o
  // ramo com foto não tinha a inicial por baixo: foto quebrada + cor vazia
  // = avatar invisível ocupando espaço (o caso do Eu/perfil do Gabriel).
  // Falha guardada por URL: foto nova nunca herda a falha (nem a foto
  // antiga) da anterior, nem por um quadro.
  const [failedImage, setFailedImage] = useState<string | undefined>(undefined);
  const imgFailed = !!safeImage && failedImage === safeImage;
  // Moldura-imagem (Constelação): imagem sob demanda, fora do bundle
  // inicial; até chegar, o avatar aparece sem a moldura (sem anel CSS).
  // Moldura guardada junto do id dela: ao trocar de moldura/avatar, a
  // antiga some na hora — nunca fica sobre a foto nova enquanto a
  // nova carrega ou se ela falhar (item 79).
  // Arte congelada do dono (terceiros): resolve o snapshot do dono
  // para este slot; enquanto resolve/falha, desenha o slot (arte
  // atual). Guardado junto da chave dono+slot: trocar de pessoa ou
  // de moldura nunca mostra a arte congelada da anterior. Re-decide
  // quando a vitrine dinâmica (re)carrega (montagem antes do
  // refreshShopFrames não fica presa na arte pré-vitrine).
  const ownerKey = ownerUid !== undefined && frameId ? `${ownerUid}:${frameId}` : null;
  const [resolvedOwnerFrame, setResolvedOwnerFrame] = useState<{ key: string; id: string } | undefined>(undefined);
  useEffect(() => {
    if (!ownerKey || !frameId) return;
    let alive = true;
    const run = () => {
      void resolveOwnerFrameId(ownerUid, frameId).then((id) => {
        if (alive && id) setResolvedOwnerFrame({ key: ownerKey, id });
      }).catch(() => { /* fallback: arte atual do slot */ });
    };
    run();
    const off = onShopFramesCatalogChange(run);
    return () => {
      alive = false;
      off();
    };
  }, [ownerKey, ownerUid, frameId]);
  const effectiveFrameId = resolvedOwnerFrame && resolvedOwnerFrame.key === ownerKey
    ? resolvedOwnerFrame.id
    : frameId;
  const [loadedFrame, setLoadedFrame] = useState<{ id: string; img: string } | undefined>(undefined);
  const [failedFrameId, setFailedFrameId] = useState<string | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    if (!effectiveFrameId) return;
    void loadFrameImage(effectiveFrameId)
      .then((img) => {
        if (alive && img) setLoadedFrame({ id: effectiveFrameId, img });
      })
      .catch(() => {
        if (alive) setFailedFrameId(effectiveFrameId);
      });
    return () => {
      alive = false;
    };
  }, [effectiveFrameId]);
  const frameImage =
    loadedFrame && loadedFrame.id === effectiveFrameId && failedFrameId !== effectiveFrameId
      ? loadedFrame.img
      : undefined;
  const showPhoto = !!safeImage && !imgFailed;
  // Só quem veste moldura paga o observador; avatar sem moldura, nada.
  const frameCls = frameClassFor(effectiveFrameId);
  const hasFrame = !!frameImage || !!frameCls;
  const frameRef = useRef<HTMLSpanElement>(null);
  const [frameVisible, setFrameVisible] = useState(true);
  useEffect(() => {
    if (!hasFrame || !frameRef.current) return;
    return observeFrame(frameRef.current, setFrameVisible);
  }, [hasFrame]);
  const framePausedCls = frameVisible ? '' : ' frame-offscreen';
  // Moldura: envolve o círculo num anel (animado nas molduras novas).
  // Moldura SVG (enviada por Gabriel): o SVG vai INLINE no DOM — nunca
  // em <img>, porque o navegador bloqueia as animações CSS dentro de
  // <img>. Sem ela, vale a Lottie; sem ela, o anel CSS de sempre (ou o
  // anel estático das antigas).
  // Escopo fill (cadeira da sala, único uso de fill): a classe
  // avatar-frame-fill tira o padding de 3px que encolhia a foto dentro
  // da cadeira e põe o anel CSS por fora dela (index.css). Fora da
  // cadeira nada muda: sem fill, sem a classe.
  const fillCls = fill ? ' avatar-frame-fill h-full w-full' : '';
  const wrapWithFrame = (badge: ReactElement) => {
    // Moldura-imagem (Constelação, só pelo painel): PNG/WebP transparente
    // por cima da foto, mesma geometria das SVG/Lottie, com brilho
    // pulsante no CSS (partículas cintilando).
    if (frameImage) {
      // Escala + centro do furo por moldura (frameScale/frameCenter):
      // o aro abraça a foto e o furo interno fica exatamente sobre o
      // centro da foto. Nas temáticas o furo fica abaixo do centro da
      // arte (ornamento no topo); centralizar pela imagem deslocava a
      // foto (Gabriel, 2026-12-14). left/top colocam o centro do furo
      // em 50%/50% do avatar, em qualquer tamanho.
      const item = findAccessory('frame', effectiveFrameId ?? '');
      // frameScaleFactor só encolhe a caixa da arte na cadeira; o
      // frameScale/frameCenter do catálogo ficam intactos e o centro
      // do furo continua em 50%/50% da foto (left/top recalculados).
      // Arte congelada do dono na cadeira (fill): a geometria da
      // cadeira é a da ARTE do snapshot (fonte/base), não a do slot
      // atual que quem chamou conhecia.
      const snapshotArtId = effectiveFrameId !== frameId
        ? (item?.sourceFrameId ?? item?.baseFrameId)
        : undefined;
      const frameScaleFactor = fill && effectiveFrameId !== frameId
        ? seatFrameScaleFactor(snapshotArtId)
        : frameScaleFactorProp;
      const frameCenterOverride = fill && effectiveFrameId !== frameId
        ? seatFrameCenter(snapshotArtId)
        : frameCenterOverrideProp;
      const scale = (item?.frameScale ?? 128) * frameScaleFactor;
      const [cx, cy] = frameCenterOverride ?? item?.frameCenter ?? [50, 50];
      const left = 50 - (cx * scale) / 100;
      const top = 50 - (cy * scale) / 100;
      const box = { left: `${left}%`, top: `${top}%`, width: `${scale}%`, height: `${scale}%` };
      return (
        <span ref={frameRef} className={`avatar-frame avatar-frame-image${framePausedCls}${fillCls}`}>
          {badge}
          <img src={frameImage} alt="" aria-hidden="true" loading="lazy" decoding="async" className="avatar-frame-img" draggable={false} style={box} onError={() => setFailedFrameId(effectiveFrameId)} />
          {item?.animClass && (
            <span aria-hidden="true" className={`frame-fx ${item.animClass}`} style={box} />
          )}
        </span>
      );
    }
    if (!frameCls) return badge;
    const frameColor = frameColorFor(effectiveFrameId);
    return (
      <span
        ref={frameRef}
        className={`avatar-frame ${frameCls}${framePausedCls}${fillCls}`}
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
      className="relative flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full font-medium text-paper"
      style={
        fill
          ? { background: bg, width: '100%', height: '100%', fontSize: fontSize ?? '2rem' }
          : { background: bg, width: size, height: size, fontSize: fontSize ?? size * 0.45 }
      }
    >
      <span aria-hidden="true">{initial}</span>
      {showPhoto && (
        // Foto centrada de verdade (Gabriel, 2026-12-14): object-cover
        // com object-position center preenche o círculo sem distorcer e
        // com o centro da foto no centro do avatar — é esse centro que
        // o furo da moldura abraça. Sem fundo desfocado/contain, que
        // deixava a foto menor e deslocada dentro do aro.
        <img
          src={safeImage}
          alt={safeName}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailedImage(safeImage)}
          className="absolute inset-0 h-full w-full object-cover object-center"
        />
      )}
    </span>
  );
});

/** Presente com acabamento 3D (arte própria em Gift3D.tsx). */
export const GiftIcon = memo(function GiftIcon({ icon, color, size = 32 }: { icon: string; color: string; size?: number }) {
  return <Gift3DIcon icon={icon} color={color} size={size} />;
});
