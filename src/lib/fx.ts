/**
 * Item 9 — Efeitos da sala: chaves liga/desliga + sons sintetizados via WebAudio.
 *
 * Os sons são 100% sintetizados (osciladores + ruído), sem nenhum arquivo:
 * cada presente tem o SEU som, que toca junto com a animação grande na sala,
 * em volume baixo. Nada de download, nada de hotlink.
 */
import { KEYS, store } from './store';

export interface RoomFxPrefs {
  /** Animação de entrada quando alguém sobe ao palco. */
  entryEffect: boolean;
  /** Som junto com a animação do presente. */
  giftSound: boolean;
}

const DEFAULTS: RoomFxPrefs = { entryEffect: true, giftSound: true };

export function loadRoomFx(): RoomFxPrefs {
  const raw = store.getJson<Partial<RoomFxPrefs>>(KEYS.roomFx, {});
  return { ...DEFAULTS, ...raw };
}

/** Salva localmente e tenta sincronizar no Supabase (best-effort, nunca quebra). */
export function saveRoomFx(prefs: RoomFxPrefs): void {
  store.setJson(KEYS.roomFx, prefs);
  try {
    const uid = store.getString(KEYS.session);
    if (!uid) return;
    void import('./db')
      .then((db) => db.syncRoomFx(uid, prefs))
      .catch(() => undefined);
  } catch {
    // ignora
  }
}

/* ---------------- WebAudio (sons sintetizados) ---------------- */

let ctx: AudioContext | null = null;
let master: GainNode | null = null;

/** Cria/retoma o AudioContext — chamar dentro de um gesto do usuário. */
export function unlockFxAudio(): void {
  try {
    ac();
  } catch {
    // sem áudio neste aparelho — o app segue mudo
  }
}

function ac(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!ctx) {
    const AC =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.22; // volume baixo
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

interface ToneOpts {
  type?: OscillatorType;
  freq: number;
  freqEnd?: number;
  /** segundos a partir de agora */
  at?: number;
  dur: number;
  vol?: number;
}

function tone(o: ToneOpts): void {
  if (!ctx || !master) return;
  const t0 = ctx.currentTime + (o.at ?? 0);
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.freq, t0);
  if (o.freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.freqEnd), t0 + o.dur);
  const vol = o.vol ?? 0.5;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
  osc.connect(g);
  g.connect(master);
  osc.start(t0);
  osc.stop(t0 + o.dur + 0.05);
}

interface NoiseOpts {
  at?: number;
  dur: number;
  vol?: number;
  /** filtro: passa-baixa, passa-alta ou passa-banda */
  type?: BiquadFilterType;
  freq?: number;
  freqEnd?: number;
  q?: number;
}

function noise(o: NoiseOpts): void {
  if (!ctx || !master) return;
  const t0 = ctx.currentTime + (o.at ?? 0);
  const len = Math.max(1, Math.floor(ctx.sampleRate * o.dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const filter = ctx.createBiquadFilter();
  filter.type = o.type ?? 'bandpass';
  filter.frequency.setValueAtTime(o.freq ?? 1200, t0);
  if (o.freqEnd) filter.frequency.exponentialRampToValueAtTime(Math.max(40, o.freqEnd), t0 + o.dur);
  filter.Q.value = o.q ?? 1;
  const g = ctx.createGain();
  const vol = o.vol ?? 0.4;
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
  src.connect(filter);
  filter.connect(g);
  g.connect(master);
  src.start(t0);
  src.stop(t0 + o.dur + 0.05);
}

/** Um som por presente — sintetizado, sem arquivos. */
const SOUNDS: Record<string, () => void> = {
  // Rosa: arpejo suave e doce.
  rose: () => {
    [659.25, 783.99, 987.77, 1318.5].forEach((f, i) =>
      tone({ type: 'sine', freq: f, at: i * 0.09, dur: 0.55, vol: 0.4 }),
    );
  },
  // Coração: batimento lub-dub, grave.
  heart: () => {
    tone({ type: 'sine', freq: 120, freqEnd: 45, at: 0, dur: 0.16, vol: 0.9 });
    tone({ type: 'sine', freq: 100, freqEnd: 40, at: 0.28, dur: 0.2, vol: 0.7 });
  },
  // Beijo: estalo (smack) + biquinho agudo.
  kiss: () => {
    noise({ at: 0, dur: 0.09, vol: 0.7, type: 'bandpass', freq: 1400, q: 2 });
    tone({ type: 'sine', freq: 950, freqEnd: 480, at: 0.05, dur: 0.18, vol: 0.35 });
  },
  // Cerveja: dois copos batendo (tilintar metálico agudo).
  beer: () => {
    [2489, 3177].forEach((f) => tone({ type: 'sine', freq: f, at: 0, dur: 0.5, vol: 0.28 }));
    [2489, 3177].forEach((f) => tone({ type: 'sine', freq: f, at: 0.22, dur: 0.4, vol: 0.2 }));
  },
  // Bolo: estourou o confete + arpejo alegre.
  cake: () => {
    noise({ at: 0, dur: 0.16, vol: 0.55, type: 'highpass', freq: 2500 });
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
      tone({ type: 'triangle', freq: f, at: 0.12 + i * 0.08, dur: 0.4, vol: 0.4 }),
    );
  },
  // Coroa: fanfarra curta de trompete.
  crown: () => {
    [261.63, 329.63, 392.0, 523.25].forEach((f, i) =>
      tone({ type: 'sawtooth', freq: f, at: i * 0.11, dur: 0.32, vol: 0.16 }),
    );
    tone({ type: 'sawtooth', freq: 1046.5, at: 0.44, dur: 0.5, vol: 0.14 });
  },
  // Carro: buzina de dois tons + ronco do motor subindo.
  car: () => {
    tone({ type: 'square', freq: 370, at: 0, dur: 0.45, vol: 0.12 });
    tone({ type: 'square', freq: 466, at: 0, dur: 0.45, vol: 0.12 });
    tone({ type: 'sawtooth', freq: 65, freqEnd: 130, at: 0, dur: 0.9, vol: 0.22 });
  },
  // Foguete: vento subindo + ronco grave.
  rocket: () => {
    noise({ at: 0, dur: 1.1, vol: 0.5, type: 'bandpass', freq: 400, freqEnd: 4200, q: 1.5 });
    tone({ type: 'sine', freq: 55, freqEnd: 90, at: 0, dur: 1.0, vol: 0.5 });
  },
  // Diamante: brilhos agudos em sequência.
  diamond: () => {
    [2093, 2637, 3136, 3520, 4186].forEach((f, i) =>
      tone({ type: 'sine', freq: f, at: i * 0.07, dur: 0.35, vol: 0.3 }),
    );
  },
  // Castelo: harpa mágica subindo.
  castle: () => {
    [261.63, 329.63, 392.0, 493.88, 587.33, 783.99].forEach((f, i) =>
      tone({ type: 'triangle', freq: f, at: i * 0.1, dur: 0.7, vol: 0.35 }),
    );
    tone({ type: 'sine', freq: 1568, at: 0.6, dur: 0.6, vol: 0.2 });
  },
};

/** Toca o som do presente (só se a chave "Som dos presentes" estiver ligada). */
export function playGiftSound(giftId: string): void {
  if (!loadRoomFx().giftSound) return;
  const c = ac();
  if (!c) return;
  try {
    (SOUNDS[giftId] ?? SOUNDS.rose)();
  } catch {
    // sem áudio — a animação continua
  }
}

/** Sininho suave da entrada no palco. */
export function playEntrySound(): void {
  if (!loadRoomFx().entryEffect) return;
  const c = ac();
  if (!c) return;
  try {
    tone({ type: 'sine', freq: 1046.5, at: 0, dur: 0.4, vol: 0.3 });
    tone({ type: 'sine', freq: 1568, at: 0.1, dur: 0.5, vol: 0.25 });
  } catch {
    // ignora
  }
}
