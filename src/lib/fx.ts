/**
 * Item 9 — Efeitos da sala: chaves liga/desliga + sons sintetizados via WebAudio.
 *
 * Os sons são 100% sintetizados (osciladores + ruído), sem nenhum arquivo:
 * cada presente tem o SEU som, que toca junto com a animação grande na sala,
 * em volume baixo. Nada de download, nada de hotlink.
 */
import { KEYS, store } from './store';

export interface RoomFxPrefs {
  /** Animação de entrada quando alguém entra na sala com efeito equipado. */
  entryEffect: boolean;
  /** Som do efeito de entrada (sincronizado com a animação). Desligado,
   * nenhum som de efeito de entrada toca — nem o seu, nem o dos outros. */
  entrySound: boolean;
  /** Som junto com a animação do presente. */
  giftSound: boolean;
}

const DEFAULTS: RoomFxPrefs = { entryEffect: true, entrySound: true, giftSound: true };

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
    master.gain.value = 0.42; // audível sem estourar (0.22 ficava mudo na prática)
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
  // Pipoca de Ouro: estouros curtinhos subindo.
  popcorn: () => {
    [0, 0.09, 0.17, 0.28, 0.38].forEach((at, i) =>
      noise({ at, dur: 0.05, vol: 0.4, type: 'bandpass', freq: 900 + i * 350, q: 3 }),
    );
    tone({ type: 'triangle', freq: 1046.5, at: 0.42, dur: 0.4, vol: 0.3 });
  },
  // Coroa Real: fanfarra curta de realeza.
  'royal-crown': () => {
    [392, 523.25, 659.25, 783.99].forEach((f, i) =>
      tone({ type: 'triangle', freq: f, at: i * 0.13, dur: 0.65, vol: 0.38 }),
    );
    [2093, 2637].forEach((f, i) =>
      tone({ type: 'sine', freq: f, at: 0.52 + i * 0.09, dur: 0.4, vol: 0.22 }),
    );
  },
  // Balão de Coração: batimento doce subindo.
  'heart-balloon': () => {
    tone({ type: 'sine', freq: 140, freqEnd: 60, at: 0, dur: 0.16, vol: 0.8 });
    [783.99, 987.77, 1318.5].forEach((f, i) =>
      tone({ type: 'sine', freq: f, at: 0.18 + i * 0.1, dur: 0.45, vol: 0.32 }),
    );
  },
  // Bolo do Pet: confete + parabéns curtinho.
  'pet-cake': () => {
    noise({ at: 0, dur: 0.16, vol: 0.5, type: 'highpass', freq: 2500 });
    [659.25, 659.25, 783.99, 659.25, 1046.5].forEach((f, i) =>
      tone({ type: 'triangle', freq: f, at: 0.12 + i * 0.11, dur: 0.38, vol: 0.38 }),
    );
  },
  // Estrela Cadente: assobio descendo com brilho no fim.
  'shooting-star': () => {
    tone({ type: 'sine', freq: 2400, freqEnd: 700, at: 0, dur: 0.7, vol: 0.3 });
    [2093, 2637, 3136].forEach((f, i) =>
      tone({ type: 'sine', freq: f, at: 0.62 + i * 0.08, dur: 0.4, vol: 0.28 }),
    );
  },
  // Flor de Cristal: sininhos de cristal.
  'crystal-flower': () => {
    [1567.98, 2093, 2637, 2093].forEach((f, i) =>
      tone({ type: 'sine', freq: f, at: i * 0.12, dur: 0.55, vol: 0.3 }),
    );
  },
  // Troféu de Ouro: fanfarra de campeão.
  'gold-trophy': () => {
    [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5].forEach((f, i) =>
      tone({ type: 'sawtooth', freq: f, at: i * 0.12, dur: 0.34, vol: 0.15 }),
    );
  },
  // Aviãozinho de Ouro: motorzinho subindo + brilho.
  'gold-plane': () => {
    noise({ at: 0, dur: 1.0, vol: 0.4, type: 'bandpass', freq: 300, freqEnd: 2400, q: 1.2 });
    tone({ type: 'sawtooth', freq: 90, freqEnd: 220, at: 0, dur: 1.0, vol: 0.16 });
    [1567.98, 2093].forEach((f, i) =>
      tone({ type: 'sine', freq: f, at: 0.9 + i * 0.1, dur: 0.45, vol: 0.26 }),
    );
  },
  // Trevo de Cristal: sininhos de cristal subindo.
  'lucky-clover': () => {
    [1318.5, 1567.98, 2093].forEach((f, i) =>
      tone({ type: 'sine', freq: f, at: i * 0.09, dur: 0.42, vol: 0.3 }),
    );
  },
  // Estrela da Sorte: arpejo dourado com brilho.
  'lucky-star': () => {
    [1046.5, 1318.5, 1567.98, 2093].forEach((f, i) =>
      tone({ type: 'triangle', freq: f, at: i * 0.1, dur: 0.5, vol: 0.34 }),
    );
    noise({ at: 0.35, dur: 0.3, vol: 0.22, type: 'highpass', freq: 5000 });
  },
  // Baú Soberano: tampa abrindo + moedas caindo.
  'lucky-chest': () => {
    tone({ type: 'triangle', freq: 392, freqEnd: 587.33, at: 0, dur: 0.35, vol: 0.36 });
    noise({ at: 0.25, dur: 0.55, vol: 0.42, type: 'highpass', freq: 4200 });
    [1567.98, 2093, 2637].forEach((f, i) =>
      tone({ type: 'sine', freq: f, at: 0.3 + i * 0.12, dur: 0.45, vol: 0.28 }),
    );
  },
  // Iate do Pet: buzina de navio + ondas + brilho.
  'pet-yacht': () => {
    tone({ type: 'sawtooth', freq: 174.61, at: 0, dur: 0.55, vol: 0.22 });
    tone({ type: 'sawtooth', freq: 261.63, at: 0.05, dur: 0.5, vol: 0.16 });
    noise({ at: 0.2, dur: 0.7, vol: 0.3, type: 'lowpass', freq: 900 });
    [1567.98, 2093].forEach((f, i) =>
      tone({ type: 'sine', freq: f, at: 0.55 + i * 0.12, dur: 0.45, vol: 0.26 }),
    );
  },
  // Limousine Neon: motor grave subindo + buzina curta + neon.
  'neon-limo': () => {
    tone({ type: 'sawtooth', freq: 65.41, freqEnd: 196, at: 0, dur: 0.9, vol: 0.2 });
    tone({ type: 'square', freq: 440, at: 0.75, dur: 0.16, vol: 0.14 });
    tone({ type: 'square', freq: 554.37, at: 0.75, dur: 0.16, vol: 0.1 });
    [1318.5, 1760].forEach((f, i) =>
      tone({ type: 'sine', freq: f, at: 0.95 + i * 0.1, dur: 0.4, vol: 0.24 }),
    );
  },
  // Helicóptero de Ouro: hélice ritmada subindo + fanfarra curta.
  'gold-helicopter': () => {
    for (let i = 0; i < 10; i++) {
      noise({ at: i * 0.09, dur: 0.05, vol: 0.32, type: 'bandpass', freq: 500 + i * 160, q: 1.4 });
    }
    [783.99, 1046.5, 1318.5].forEach((f, i) =>
      tone({ type: 'triangle', freq: f, at: 0.85 + i * 0.12, dur: 0.5, vol: 0.34 }),
    );
  },
  // Ilha do Pet: mar calmo + ukulele alegre + passarinhos de cristal.
  'pet-island': () => {
    noise({ at: 0, dur: 1.1, vol: 0.26, type: 'lowpass', freq: 700 });
    [523.25, 659.25, 783.99, 659.25, 1046.5].forEach((f, i) =>
      tone({ type: 'triangle', freq: f, at: 0.15 + i * 0.16, dur: 0.42, vol: 0.32 }),
    );
    [2093, 2637, 2093].forEach((f, i) =>
      tone({ type: 'sine', freq: f, at: 0.9 + i * 0.13, dur: 0.3, vol: 0.22 }),
    );
  },
  // Trono do Soberano: fanfarra real grave + sinos.
  'sovereign-throne': () => {
    [261.63, 392, 523.25, 392, 659.25].forEach((f, i) =>
      tone({ type: 'sawtooth', freq: f, at: i * 0.18, dur: 0.5, vol: 0.18 }),
    );
    [1046.5, 1318.5, 1567.98].forEach((f, i) =>
      tone({ type: 'sine', freq: f, at: 0.9 + i * 0.14, dur: 0.6, vol: 0.3 }),
    );
  },
  // Planeta Fallou: órbita espacial + coro de cristal subindo.
  'fallou-planet': () => {
    tone({ type: 'sine', freq: 196, freqEnd: 784, at: 0, dur: 1.2, vol: 0.3 });
    noise({ at: 0.1, dur: 1.0, vol: 0.2, type: 'bandpass', freq: 400, freqEnd: 3200, q: 2 });
    [1046.5, 1318.5, 1567.98, 2093, 2637].forEach((f, i) =>
      tone({ type: 'triangle', freq: f, at: 0.55 + i * 0.14, dur: 0.65, vol: 0.32 }),
    );
  },
};

/**
 * Agenda um som só DEPOIS que o AudioContext estiver rodando de verdade.
 * Antes, com o contexto suspenso (autoplay), os tons eram agendados num
 * relógio parado e o presente em vídeo ficava mudo (Gabriel, 2026-12-14).
 */
function playWhenRunning(schedule: () => void): void {
  const c = ac();
  if (!c) return;
  const run = () => {
    try {
      schedule();
    } catch {
      // sem áudio — a animação continua
    }
  };
  if (c.state === 'running') run();
  else void c.resume().then(run).catch(() => undefined);
}

/** Toca o som do presente (só se a chave "Som dos presentes" estiver ligada). */
export function playGiftSound(giftId: string): void {
  if (!loadRoomFx().giftSound) return;
  playWhenRunning(() => (SOUNDS[giftId] ?? SOUNDS.rose)());
}

/** Som de vitória do retorno Lucky surpresa: fanfarra + chuva de moedas. */
export function playLuckyReturnSound(): void {
  if (!loadRoomFx().giftSound) return;
  playWhenRunning(() => {
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) =>
      tone({ type: 'triangle', freq: f, at: i * 0.11, dur: 0.55, vol: 0.42 }),
    );
    noise({ at: 0.35, dur: 0.8, vol: 0.4, type: 'highpass', freq: 4600 });
    [1567.98, 2093, 2637, 3135.96].forEach((f, i) =>
      tone({ type: 'sine', freq: f, at: 0.45 + i * 0.13, dur: 0.5, vol: 0.3 }),
    );
  });
}

/** Hélice de helicóptero: ruído grave cortado em pulsos (LFO no volume). */
function rotor(at: number, dur: number, vol: number): void {
  if (!ctx || !master) return;
  const t0 = ctx.currentTime + at;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 420;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.35);
  g.gain.setValueAtTime(vol, t0 + Math.max(0.35, dur - 0.5));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  // LFO de ~11 Hz cortando o volume = batida das pás.
  const lfo = ctx.createOscillator();
  lfo.type = 'square';
  lfo.frequency.value = 11;
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = vol * 0.55;
  lfo.connect(lfoGain);
  lfoGain.connect(g.gain);
  src.connect(filter);
  filter.connect(g);
  g.connect(master);
  src.start(t0);
  src.stop(t0 + dur + 0.05);
  lfo.start(t0);
  lfo.stop(t0 + dur + 0.05);
}

/**
 * Um som por efeito de entrada VIP, sincronizado com as fases da
 * animação de ~3,8 s (chegada, momento principal e saída). Tudo
 * sintetizado — nenhuma música de terceiros.
 */
const ENTRY_SOUNDS: Record<string, () => void> = {
  // Meteoro: queda em chamas (0–1,3 s), impacto + onda de choque (1,3 s)
  // e o Pet revelado com arpejo fofo (1,5–2,4 s).
  'entry-meteoro': () => {
    noise({ at: 0, dur: 1.35, vol: 0.55, type: 'bandpass', freq: 3200, freqEnd: 280, q: 1.2 });
    tone({ type: 'sawtooth', freq: 220, freqEnd: 55, at: 0, dur: 1.3, vol: 0.1 });
    tone({ type: 'sine', freq: 95, freqEnd: 32, at: 1.3, dur: 0.7, vol: 1 });
    noise({ at: 1.3, dur: 0.55, vol: 0.7, type: 'lowpass', freq: 900, freqEnd: 120 });
    [659.25, 783.99, 987.77, 1318.5].forEach((f, i) =>
      tone({ type: 'sine', freq: f, at: 1.55 + i * 0.11, dur: 0.55, vol: 0.38 }),
    );
    tone({ type: 'sine', freq: 2093, at: 2.15, dur: 0.6, vol: 0.22 });
  },
  // Ovo: balanço com rangidinhos (0–1,4 s), rachadura (1,4 s), pop do
  // Pet saindo (1,7 s) e arpejo fofo.
  'entry-ovo': () => {
    [0.15, 0.5, 0.85, 1.15].forEach((at, i) =>
      tone({ type: 'sine', freq: 320 + i * 40, freqEnd: 260 + i * 40, at, dur: 0.16, vol: 0.22 }),
    );
    noise({ at: 1.38, dur: 0.14, vol: 0.65, type: 'highpass', freq: 1800 });
    noise({ at: 1.5, dur: 0.1, vol: 0.45, type: 'bandpass', freq: 2400, q: 2 });
    tone({ type: 'sine', freq: 380, freqEnd: 920, at: 1.68, dur: 0.22, vol: 0.45 });
    [783.99, 987.77, 1174.66, 1567.98].forEach((f, i) =>
      tone({ type: 'triangle', freq: f, at: 1.95 + i * 0.1, dur: 0.5, vol: 0.36 }),
    );
  },
  // Hypercar: ronco do motor chegando, derrapada ao parar (2,1 s),
  // marcha lenta e saída acelerando (3,3 s).
  'entry-hypercar': () => {
    tone({ type: 'sawtooth', freq: 52, freqEnd: 118, at: 0, dur: 1.5, vol: 0.3 });
    tone({ type: 'square', freq: 104, freqEnd: 236, at: 0, dur: 1.5, vol: 0.1 });
    tone({ type: 'sawtooth', freq: 118, freqEnd: 82, at: 1.5, dur: 0.6, vol: 0.26 });
    noise({ at: 2.0, dur: 0.45, vol: 0.32, type: 'bandpass', freq: 2600, freqEnd: 3400, q: 6 });
    tone({ type: 'sawtooth', freq: 58, at: 2.45, dur: 0.8, vol: 0.16 });
    tone({ type: 'sawtooth', freq: 70, freqEnd: 170, at: 3.25, dur: 0.55, vol: 0.26 });
    noise({ at: 3.25, dur: 0.55, vol: 0.3, type: 'bandpass', freq: 500, freqEnd: 2400, q: 1.2 });
  },
  // Moto cyberpunk: aceleração aguda com varredura neon e passagem.
  'entry-moto': () => {
    tone({ type: 'sawtooth', freq: 88, freqEnd: 240, at: 0, dur: 1.4, vol: 0.22 });
    tone({ type: 'sine', freq: 660, freqEnd: 1760, at: 0.1, dur: 1.2, vol: 0.14 });
    tone({ type: 'sawtooth', freq: 240, freqEnd: 150, at: 1.4, dur: 0.7, vol: 0.18 });
    noise({ at: 1.9, dur: 0.4, vol: 0.26, type: 'bandpass', freq: 3000, freqEnd: 3800, q: 6 });
    tone({ type: 'sawtooth', freq: 96, at: 2.45, dur: 0.8, vol: 0.12 });
    tone({ type: 'sawtooth', freq: 120, freqEnd: 320, at: 3.25, dur: 0.55, vol: 0.2 });
    tone({ type: 'sine', freq: 1760, freqEnd: 440, at: 3.25, dur: 0.5, vol: 0.12 });
  },
  // Dragão: rugido grave com sopro de fogo e batidas de asa.
  'entry-dragao': () => {
    tone({ type: 'sawtooth', freq: 64, freqEnd: 42, at: 0.1, dur: 1.6, vol: 0.34 });
    tone({ type: 'square', freq: 96, freqEnd: 58, at: 0.1, dur: 1.6, vol: 0.14 });
    noise({ at: 0.1, dur: 1.7, vol: 0.5, type: 'lowpass', freq: 700, freqEnd: 240 });
    [0.5, 1.0, 1.5, 2.0, 2.5].forEach((at) =>
      noise({ at, dur: 0.32, vol: 0.34, type: 'lowpass', freq: 380, freqEnd: 140 }),
    );
    noise({ at: 1.9, dur: 0.9, vol: 0.42, type: 'bandpass', freq: 900, freqEnd: 2600, q: 0.8 });
    tone({ type: 'sawtooth', freq: 52, freqEnd: 36, at: 2.6, dur: 0.9, vol: 0.26 });
  },
  // Helicóptero: hélice o tempo todo, pouso suave (2,3 s) e decolagem.
  'entry-helicoptero': () => {
    rotor(0, 3.8, 0.5);
    tone({ type: 'sine', freq: 880, freqEnd: 620, at: 0.2, dur: 1.6, vol: 0.06 });
    tone({ type: 'sine', freq: 70, freqEnd: 40, at: 2.3, dur: 0.35, vol: 0.55 });
    tone({ type: 'sine', freq: 620, freqEnd: 940, at: 3.1, dur: 0.7, vol: 0.06 });
  },
  // Trenó: sininhos ritmados, vento suave e arpejo natalino.
  'entry-treno': () => {
    noise({ at: 0, dur: 2.2, vol: 0.16, type: 'bandpass', freq: 600, freqEnd: 1400, q: 0.8 });
    const bells = [2093, 2637, 2093, 3136, 2637, 2093, 2637, 3520];
    bells.forEach((f, i) => tone({ type: 'sine', freq: f, at: 0.25 + i * 0.32, dur: 0.4, vol: 0.2 }));
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
      tone({ type: 'triangle', freq: f, at: 1.9 + i * 0.12, dur: 0.6, vol: 0.3 }),
    );
  },
  // Fênix: brilho ascendente, sopro de fogo e batidas de asa.
  'entry-fenix': () => {
    [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98].forEach((f, i) =>
      tone({ type: 'sine', freq: f, at: i * 0.14, dur: 0.7, vol: 0.3 }),
    );
    noise({ at: 0.2, dur: 1.8, vol: 0.34, type: 'bandpass', freq: 1200, freqEnd: 3400, q: 0.9 });
    [0.4, 0.9, 1.4, 1.9, 2.4].forEach((at) =>
      noise({ at, dur: 0.3, vol: 0.26, type: 'lowpass', freq: 600, freqEnd: 220 }),
    );
    tone({ type: 'sine', freq: 2093, at: 2.1, dur: 0.8, vol: 0.2 });
    tone({ type: 'sine', freq: 2637, at: 2.35, dur: 0.7, vol: 0.16 });
  },
  // Nave cyber: varredura eletrônica descendo, zumbido do feixe e
  // teleporte de saída subindo.
  'entry-nave': () => {
    tone({ type: 'sine', freq: 1900, freqEnd: 240, at: 0, dur: 0.95, vol: 0.3 });
    tone({ type: 'triangle', freq: 950, freqEnd: 120, at: 0, dur: 0.95, vol: 0.18 });
    noise({ at: 0.85, dur: 0.25, vol: 0.4, type: 'bandpass', freq: 2800, freqEnd: 900, q: 2 });
    tone({ type: 'sine', freq: 118, at: 1.05, dur: 1.9, vol: 0.22 });
    tone({ type: 'sine', freq: 236, at: 1.05, dur: 1.9, vol: 0.1 });
    [1567.98, 2093, 2637].forEach((f, i) =>
      tone({ type: 'sine', freq: f, at: 1.3 + i * 0.4, dur: 0.35, vol: 0.14 }),
    );
    tone({ type: 'sine', freq: 240, freqEnd: 2100, at: 3.0, dur: 0.75, vol: 0.28 });
  },
  // Tapete real: fanfarra de trompetes, tambor e brilho da coroa.
  'entry-tapete': () => {
    [0, 0.12, 0.24, 0.36].forEach((at) =>
      noise({ at, dur: 0.09, vol: 0.3, type: 'bandpass', freq: 900, q: 1 }),
    );
    const chord = (freqs: number[], at: number, dur: number) =>
      freqs.forEach((f) => tone({ type: 'sawtooth', freq: f, at, dur, vol: 0.11 }));
    chord([261.63, 329.63, 392.0], 0.5, 0.55);
    chord([293.66, 369.99, 440.0], 1.1, 0.55);
    chord([261.63, 329.63, 392.0, 523.25], 1.7, 1.0);
    tone({ type: 'sine', freq: 80, freqEnd: 45, at: 1.7, dur: 0.5, vol: 0.6 });
    [2093, 2637, 3136].forEach((f, i) =>
      tone({ type: 'sine', freq: f, at: 2.2 + i * 0.13, dur: 0.5, vol: 0.18 }),
    );
  },
};

/**
 * Toca o som do efeito de entrada (só se a chave "Som do efeito de
 * entrada" estiver ligada — desligada, nenhum som de efeito toca).
 * `force` é só para a prévia da loja/mochila: o usuário tocou de
 * propósito para ouvir como é o efeito.
 */
export function playEntryEffectSound(effectId: string, opts?: { force?: boolean }): void {
  if (!opts?.force && !loadRoomFx().entrySound) return;
  const c = ac();
  if (!c) return;
  try {
    ENTRY_SOUNDS[effectId]?.();
  } catch {
    // sem áudio — a animação continua
  }
}
