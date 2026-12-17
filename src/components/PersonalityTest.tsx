/**
 * Teste do pet — refinado 2 (91/100) aprovado pelo Gabriel em
 * 2026-12-16 22:49 -03, do jeito que está, para o lote central
 * publicar para todos. Abertura com os 6 pets oficiais flutuando →
 * 6 perguntas de sala de voz (6 opções curtas tocáveis, uma por pet,
 * pet oculto) → revelação → baú de boas-vindas em tela própria
 * (nascimento) → Entrar no Fallou.
 *
 * Lógica matematicamente igual: P1–P5 +2 principal e +1 secundário
 * girando na roda dos traços vizinhos; frase (P6) +3. Empate: mais
 * respostas principais (P1–P5) → pet da frase ("a frase que você
 * escolheu confirmou") → quem apareceu primeiro como principal.
 * Nunca sorteio, sem ordem fixa: enumeração das 46.656 combinações
 * dá exatamente 7.776 caminhos para cada pet
 * (tests/teste-pet-refinado.test.mjs).
 *
 * Musiquinha ambiente sintética (WebAudio, sem arquivo/direitos),
 * volume baixo, só o ícone no topo: clica para, clica volta; a
 * escolha fica guardada; para ao sair desta parte. Respostas
 * guardadas no aparelho a cada toque e relidas ao abrir: fechar ou
 * cair retoma de onde parou. Movimento reduzido respeitado.
 */
import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useEffect, useRef, useState } from 'react';
import { PET_FULL_IMAGES } from '../assets/petFull';
import { PETS, type PetId } from '../lib/personality';
import { loadFrameImage } from '../lib/accessories';
import { Icon } from './icons';
import '../teste-pet.css';

const ORDER: PetId[] = ['astuto', 'carismatico', 'apaixonado', 'energetico', 'misterioso', 'ousado'];
const CYCLE: PetId[] = ['astuto', 'misterioso', 'apaixonado', 'carismatico', 'energetico', 'ousado'];

const PET_META: Record<PetId, { color: string; phrase: string; traits: string[] }> = {
  astuto: { color: '#4ade80', phrase: 'Você lê a sala antes de todo mundo — e acerta onde os outros nem viram.', traits: ['Observador', 'Esperto', 'Preciso'] },
  carismatico: { color: '#c48dff', phrase: 'Com você na sala, ninguém fica de fora.', traits: ['Acolhedor', 'Animado', 'Todo mundo junto'] },
  apaixonado: { color: '#f472b6', phrase: 'Você não faz nada pela metade: quando gosta, gosta de verdade.', traits: ['Intenso', 'Carinhoso', 'De verdade'] },
  energetico: { color: '#fbbf24', phrase: 'Você é o motor da sala: onde você entra, a energia sobe.', traits: ['Ritmo alto', 'Divertido', 'Não para'] },
  misterioso: { color: '#60a5fa', phrase: 'Você observa antes de falar — e quando fala, a sala inteira escuta.', traits: ['Observador', 'Calmo', 'Presença forte'] },
  ousado: { color: '#f87171', phrase: 'Você entra de cabeça, sem medo do palco.', traits: ['Corajoso', 'Palco', 'Sem medo'] },
};

export const PET_TEST_QUESTIONS: { q: string; options: { label: string; pet: PetId }[] }[] = [
  { q: 'Você entra numa sala cheia de gente. Primeiro você…', options: [
    { label: 'Cumprimento todo mundo', pet: 'carismatico' },
    { label: 'Ouço antes de falar', pet: 'misterioso' },
    { label: 'Subo direto no palco', pet: 'ousado' },
    { label: 'Leio o clima da sala', pet: 'astuto' },
    { label: 'Já entro animando', pet: 'energetico' },
    { label: 'Puxo um papo a dois', pet: 'apaixonado' },
  ]},
  { q: 'A sala esfriou. Silêncio total. E você?', options: [
    { label: 'Chamo quem está quietinho', pet: 'carismatico' },
    { label: 'Invento um jogo na hora', pet: 'energetico' },
    { label: 'Solto uma história intrigante', pet: 'misterioso' },
    { label: 'Percebo o assunto que falta', pet: 'astuto' },
    { label: 'Pergunto como estão de verdade', pet: 'apaixonado' },
    { label: 'Abro o mic e provoco a galera', pet: 'ousado' },
  ]},
  { q: 'Alguém da sala está mal hoje. Você…', options: [
    { label: 'Fico com ela até melhorar', pet: 'apaixonado' },
    { label: 'Percebo antes e mando um recado', pet: 'astuto' },
    { label: 'Arrasto pra rir e jogar', pet: 'energetico' },
    { label: 'Escuto sem pressa, no canto', pet: 'misterioso' },
    { label: 'Defendo ela na frente de todos', pet: 'ousado' },
    { label: 'Faço a sala abraçar a pessoa', pet: 'carismatico' },
  ]},
  { q: 'Numa conversa animada, seu papel é…', options: [
    { label: 'Digo o que ninguém ousa', pet: 'ousado' },
    { label: 'Incluo todo mundo no papo', pet: 'carismatico' },
    { label: 'Leio o que ninguém disse', pet: 'astuto' },
    { label: 'Mantenho o ritmo lá em cima', pet: 'energetico' },
    { label: 'Crio conexão de verdade', pet: 'apaixonado' },
    { label: 'Falo pouco e acerto', pet: 'misterioso' },
  ]},
  { q: 'O que te faz ficar na sala até tarde?', options: [
    { label: 'A turma toda reunida', pet: 'carismatico' },
    { label: 'Papo profundo de madrugada', pet: 'misterioso' },
    { label: 'Jogo, disputa e risada', pet: 'energetico' },
    { label: 'Alguém especial online', pet: 'apaixonado' },
    { label: 'Palco, desafio e frio na barriga', pet: 'ousado' },
    { label: 'Uma conversa que faz pensar', pet: 'astuto' },
  ]},
  { q: 'Qual frase parece você?', options: [
    { label: '“Eu observo primeiro. Depois, acerto.”', pet: 'astuto' },
    { label: '“Comigo, ninguém fica de fora.”', pet: 'carismatico' },
    { label: '“Quando eu gosto, eu gosto de verdade.”', pet: 'apaixonado' },
    { label: '“Parado eu não fico.”', pet: 'energetico' },
    { label: '“Nem tudo precisa ser dito.”', pet: 'misterioso' },
    { label: '“Se for para entrar, entro de cabeça.”', pet: 'ousado' },
  ]},
];

/** answers = pet principal escolhido em cada pergunta (6 no total). */
export function petFromTestAnswers(answers: PetId[]): { pet: PetId; phraseConfirmed: boolean } {
  const score = new Map<PetId, number>(ORDER.map((p) => [p, 0]));
  const mains = new Map<PetId, number>(ORDER.map((p) => [p, 0]));
  answers.slice(0, 5).forEach((pet, q) => {
    score.set(pet, (score.get(pet) ?? 0) + 2);
    mains.set(pet, (mains.get(pet) ?? 0) + 1);
    const side = CYCLE[(CYCLE.indexOf(pet) + q + 1) % 6];
    score.set(side, (score.get(side) ?? 0) + 1);
  });
  if (answers[5]) score.set(answers[5], (score.get(answers[5]) ?? 0) + 3);
  const best = Math.max(...ORDER.map((p) => score.get(p) ?? 0));
  let tied = ORDER.filter((p) => (score.get(p) ?? 0) === best);
  if (tied.length > 1) {
    const bestMains = Math.max(...tied.map((p) => mains.get(p) ?? 0));
    tied = tied.filter((p) => (mains.get(p) ?? 0) === bestMains);
  }
  if (tied.length > 1 && answers[5] && tied.includes(answers[5])) {
    return { pet: answers[5], phraseConfirmed: true };
  }
  if (tied.length > 1) {
    const first = (p: PetId) => {
      const i = answers.slice(0, 5).indexOf(p);
      return i < 0 ? 9 : i;
    };
    const bestFirst = Math.min(...tied.map(first));
    tied = tied.filter((p) => first(p) === bestFirst);
  }
  return { pet: tied[0] ?? 'carismatico', phraseConfirmed: false };
}

const STORAGE_KEY = 'fallou.testePet.v1';
const MUSIC_KEY = 'fallou.testePet.musica';

function loadSavedAnswers(): PetId[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { answers?: unknown };
    if (!Array.isArray(parsed.answers)) return [];
    const valid: PetId[] = [];
    for (let i = 0; i < Math.min(parsed.answers.length, PET_TEST_QUESTIONS.length); i++) {
      const v = parsed.answers[i];
      if (typeof v !== 'string' || !ORDER.includes(v as PetId)) break;
      if (!PET_TEST_QUESTIONS[i].options.some((o) => o.pet === v)) break;
      valid.push(v as PetId);
    }
    return valid;
  } catch {
    return [];
  }
}

/**
 * Musiquinha ambiente do teste: acordes macios em camadas + notas
 * esparsas, sintetizados na hora (WebAudio, sem arquivo/direitos),
 * volume baixo. Começa no primeiro toque; só o ícone no topo para e
 * volta, e a escolha fica guardada. Ao sair desta parte, tudo para.
 */
function usePetTestMusic() {
  const ctxRef = useRef<AudioContext | null>(null);
  const timersRef = useRef<number[]>([]);
  const [playing, setPlaying] = useState(false);
  const stoppedByUserRef = useRef(
    typeof localStorage !== 'undefined' && localStorage.getItem(MUSIC_KEY) === 'off',
  );

  useEffect(() => {
    const CHORDS = [
      [220, 261.63, 329.63, 392],
      [174.61, 220, 261.63, 329.63],
      [261.63, 329.63, 392, 493.88],
      [196, 246.94, 293.66, 329.63],
    ];
    const PLUCKS = [523.25, 659.25, 587.33, 783.99, 659.25, 880, 783.99, 587.33];
    let chordIdx = 0;
    let pluckIdx = 0;
    const ensureCtx = () => {
      if (!ctxRef.current) {
        const ctx = new AudioContext();
        const master = ctx.createGain();
        master.gain.value = 0;
        master.gain.linearRampToValueAtTime(0.9, ctx.currentTime + 1);
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 1400;
        master.connect(filter).connect(ctx.destination);
        (ctx as AudioContext & { _master?: GainNode })._master = master;
        ctxRef.current = ctx;
      }
      return ctxRef.current;
    };
    const masterOf = (ctx: AudioContext) =>
      (ctx as AudioContext & { _master?: GainNode })._master ?? ctx.destination;
    const playChord = () => {
      const ctx = ctxRef.current;
      if (!ctx || ctx.state !== 'running') return;
      const notes = CHORDS[chordIdx % CHORDS.length];
      chordIdx += 1;
      const t = ctx.currentTime;
      for (const freq of notes) {
        for (const detune of [-4, 4]) {
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.value = freq;
          osc.detune.value = detune;
          const gain = ctx.createGain();
          gain.gain.setValueAtTime(0, t);
          gain.gain.linearRampToValueAtTime(0.011, t + 2.6);
          gain.gain.linearRampToValueAtTime(0, t + 7.2);
          osc.connect(gain).connect(masterOf(ctx));
          osc.start(t);
          osc.stop(t + 7.3);
        }
      }
    };
    const playPluck = () => {
      const ctx = ctxRef.current;
      if (!ctx || ctx.state !== 'running') return;
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = PLUCKS[pluckIdx % PLUCKS.length];
      pluckIdx += 1;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.02, t + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.8);
      osc.connect(gain).connect(masterOf(ctx));
      osc.start(t);
      osc.stop(t + 1.9);
    };
    const start = (event?: Event) => {
      // O ícone de música como PRIMEIRO toque: o pointerdown dele não
      // pode ligar a música aqui para o click logo depois desligar no
      // toggle (precisava de 2 cliques para começar). Quem liga nesse
      // gesto é só o toggle, num clique. O dispatch sintético do
      // toggle tem alvo window (sem closest) e passa.
      const target = event?.target as { closest?: (s: string) => unknown } | null;
      if (target?.closest?.('[data-pet-music]')) return;
      if (stoppedByUserRef.current) return;
      try {
        const ctx = ensureCtx();
        void ctx.resume().then(() => {
          setPlaying(ctx.state === 'running' && !stoppedByUserRef.current);
          if (ctx.state === 'running' && timersRef.current.length === 0) {
            playChord();
            timersRef.current.push(window.setInterval(playChord, 6000));
            timersRef.current.push(window.setInterval(playPluck, 3400));
          }
        });
      } catch { /* sem áudio, o teste segue */ }
    };
    window.addEventListener('pointerdown', start);
    return () => {
      window.removeEventListener('pointerdown', start);
      timersRef.current.forEach((id) => window.clearInterval(id));
      timersRef.current = [];
      void ctxRef.current?.close().catch(() => undefined);
      ctxRef.current = null;
    };
  }, []);

  const toggle = () => {
    const ctx = ctxRef.current;
    if (!ctx || ctx.state !== 'running') {
      stoppedByUserRef.current = false;
      try { localStorage.setItem(MUSIC_KEY, 'on'); } catch { /* segue */ }
      window.dispatchEvent(new PointerEvent('pointerdown'));
      return;
    }
    if (playing) {
      stoppedByUserRef.current = true;
      try { localStorage.setItem(MUSIC_KEY, 'off'); } catch { /* segue */ }
      void ctx.suspend().then(() => setPlaying(false));
    } else {
      stoppedByUserRef.current = false;
      try { localStorage.setItem(MUSIC_KEY, 'on'); } catch { /* segue */ }
      void ctx.resume().then(() => setPlaying(ctx.state === 'running'));
    }
  };
  return { playing, toggle };
}

type Stage = 'abertura' | 'pergunta' | 'revelacao' | 'bau' | 'bau-aberto';

export default function PersonalityTest({
  onDone,
  onBack,
  welcomeChest = false,
}: {
  onDone: (pet: PetId) => void;
  onBack?: () => void;
  /**
   * true só no nascimento (cadastro novo): revelação leva à tela do
   * baú fechado. Conta antiga fazendo o teste entra direto, sem
   * promessa de baú. O resgate de verdade (uma vez só por conta,
   * também depois do reset) continua no servidor pelo fluxo do baú
   * ao entrar — ver nota de integração para o lote central.
   */
  welcomeChest?: boolean;
}) {
  const [saved] = useState<PetId[]>(loadSavedAnswers);
  const [stage, setStage] = useState<Stage>(
    saved.length >= PET_TEST_QUESTIONS.length ? 'revelacao' : 'abertura',
  );
  const [answers, setAnswers] = useState<PetId[]>(saved);
  const [selected, setSelected] = useState<number | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [error, setError] = useState('');
  const [storageOk, setStorageOk] = useState(true);
  const [frameImg, setFrameImg] = useState<string | undefined>(undefined);
  const [chestClosedImg, setChestClosedImg] = useState<string | undefined>(undefined);
  const [chestOpenImg, setChestOpenImg] = useState<string | undefined>(undefined);
  const lockRef = useRef(false);
  const advanceTimerRef = useRef<number | null>(null);
  const { playing, toggle } = usePetTestMusic();
  const total = PET_TEST_QUESTIONS.length;
  const step = Math.min(answers.length, total - 1);
  const result = answers.length >= total ? petFromTestAnswers(answers) : null;
  const pet = result ? PETS.find((p) => p.id === result.pet) ?? PETS[1] : null;
  const reducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  useEffect(() => () => {
    if (advanceTimerRef.current) window.clearTimeout(advanceTimerRef.current);
  }, []);

  useEffect(() => {
    if (!pet || (stage !== 'revelacao' && stage !== 'bau' && stage !== 'bau-aberto')) return;
    let alive = true;
    void loadFrameImage(`frame-constelacao-${pet.id}`)
      .then((img) => { if (alive) setFrameImg(img); })
      .catch(() => undefined);
    if (welcomeChest) {
      void import('../assets/welcomeArt')
        .then((m) => {
          if (!alive) return;
          setChestClosedImg(m.WELCOME_ART['bau-fechado']);
          setChestOpenImg(m.WELCOME_ART['bau-aberto']);
        })
        .catch(() => undefined);
    }
    return () => { alive = false; };
  }, [stage, pet, welcomeChest]);

  const persist = (next: PetId[]) => {
    try {
      if (next.length === 0) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, JSON.stringify({ answers: next }));
      setStorageOk(true);
    } catch {
      setStorageOk(false);
    }
  };

  const answer = (optIdx: number) => {
    if (lockRef.current || stage !== 'pergunta') return;
    lockRef.current = true;
    setSelected(optIdx);
    const next = [...answers.slice(0, step), PET_TEST_QUESTIONS[step].options[optIdx].pet];
    setAnswers(next);
    persist(next);
    advanceTimerRef.current = window.setTimeout(() => {
      setSelected(null);
      lockRef.current = false;
      if (next.length >= total) setStage('revelacao');
    }, reducedMotion ? 60 : 520);
  };

  const goBack = () => {
    if (finishing || lockRef.current) return;
    setError('');
    if (stage === 'bau' || stage === 'bau-aberto') { setStage('revelacao'); return; }
    if (stage === 'revelacao') {
      const next = answers.slice(0, -1);
      setAnswers(next);
      persist(next);
      setStage('pergunta');
      return;
    }
    if (stage === 'pergunta') {
      if (answers.length === 0) { setStage('abertura'); return; }
      const next = answers.slice(0, -1);
      setAnswers(next);
      persist(next);
      return;
    }
    onBack?.();
  };
  useBackClose(true, () => (finishing || lockRef.current ? false : goBack()), BACK_PRIORITY.step, 'teste-pet');

  const restart = () => {
    setAnswers([]);
    persist([]);
    setError('');
    setStage('pergunta');
  };

  const finish = () => {
    if (finishing || !pet) return;
    setFinishing(true);
    setError('');
    try {
      onDone(pet.id);
      persist([]);
    } catch {
      setFinishing(false);
      setError('Não consegui concluir agora. Confira sua conexão e toque em Entrar no Fallou de novo — seu pet continua guardado aqui.');
    }
  };

  const constellation = (lit: number) => {
    const pts: [number, number][] = [[28, 26], [80, 10], [132, 22], [184, 8], [236, 20], [288, 12]];
    return (
      <svg viewBox="0 0 316 36" className="mx-auto w-full max-w-[316px]" aria-hidden="true">
        {pts.slice(0, -1).map((p, i) => (
          <line key={i} x1={p[0]} y1={p[1]} x2={pts[i + 1][0]} y2={pts[i + 1][1]}
            stroke={i < lit - 1 ? '#22d3ee' : '#333f5c'} strokeWidth="1.6" />
        ))}
        {pts.map((p, i) => {
          const isLit = i < lit;
          const color = PET_META[ORDER[i]].color;
          return (
            <g key={i} className={isLit ? 'tp-star-lit' : undefined}>
              {isLit && <circle cx={p[0]} cy={p[1]} r="11" fill={color} opacity="0.25" />}
              <circle cx={p[0]} cy={p[1]} r={isLit ? 5.5 : 3.5} fill={isLit ? color : '#465066'} />
            </g>
          );
        })}
      </svg>
    );
  };

  const musicButton = (
    <button type="button" onClick={toggle} aria-pressed={playing} data-pet-music=""
      aria-label={playing ? 'Parar a música' : 'Tocar a música'}
      className="tp-music relative -mr-1">
      <Icon name="music" size={20} />
      <span className="tp-music-slash" aria-hidden="true" />
    </button>
  );
  const header = (showBack: boolean) => (
    <div className="flex items-center justify-between">
      {showBack ? (
        <button type="button" data-testid="personality-back" disabled={finishing}
          onClick={goBack} aria-label="Voltar" className="tp-back -ml-2">
          <Icon name="chevronLeft" size={22} />
        </button>
      ) : <span className="w-[44px]" />}
      {musicButton}
    </div>
  );
  const framePreview = (size: number) => (
    <span className="relative block flex-none" style={{ width: size, height: size }} aria-hidden="true">
      <span className="absolute rounded-full bg-[#3b2d63]"
        style={{ width: '59%', height: '59%', left: '20.5%', top: '20.75%' }} />
      {frameImg
        ? <img src={frameImg} alt="" className="absolute inset-0 h-full w-full object-contain" />
        : <span className="absolute inset-0 grid place-items-center text-voicecyan"><Icon name="sparkles" size={26} /></span>}
    </span>
  );

  return (
    <div className="tp-root">
      <div className="mx-auto max-w-md px-6 pb-10 pt-4">
        {stage === 'abertura' && (
          <div>
            <div className="flex items-start justify-between">
              <div className="pt-1">
                <p className="text-[13px] font-black tracking-[0.18em] text-paper">FALLOU</p>
                <p className="text-xs text-faint">Chat de voz</p>
              </div>
              {musicButton}
            </div>
            <h1 className="mt-4 text-center text-[30px] font-black leading-tight text-paper">
              Qual pet combina<br />com você?
            </h1>
            <p className="mt-2.5 text-center text-sm leading-relaxed text-mist">
              Seis perguntas rápidas de sala de voz.<br />Leva uns 30 segundos.
            </p>
            <div className="mt-5 grid grid-cols-3 gap-x-3 gap-y-4">
              {ORDER.map((id, i) => {
                const p = PETS.find((x) => x.id === id)!;
                const meta = PET_META[id];
                return (
                  <div key={id} className="text-center">
                    <span className="tp-disc" style={{
                      borderColor: `${meta.color}88`,
                      background: `radial-gradient(circle, ${meta.color}26, #141926 72%)`,
                      animationDelay: `${i * 0.35}s`,
                    }}>
                      <img src={PET_FULL_IMAGES[id]} alt={`Pet ${p.name}`} />
                    </span>
                    <span className="mt-1.5 block text-[13px] font-bold" style={{ color: meta.color }}>
                      {p.name}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {['6 perguntas', 'Sem resposta certa', 'Dá para voltar'].map((c) => (
                <span key={c} className="rounded-full bg-panel px-3.5 py-1.5 text-[13px] font-medium text-mist ring-1 ring-[#2a3248]">
                  {c}
                </span>
              ))}
            </div>
            <div className="tp-card mt-4 flex items-center gap-3.5">
              <span className="grid h-11 w-11 flex-none place-items-center rounded-full bg-[#12303a] text-voicecyan">
                <Icon name="music" size={20} />
              </span>
              <div>
                <p className="text-sm font-bold text-paper">Musiquinha suave ao começar</p>
                <p className="mt-0.5 text-[13px] text-mist">Bem baixinho. Ícone no topo para parar.</p>
              </div>
            </div>
            {answers.length > 0 ? (
              <>
                <button type="button" className="tp-cta mt-5" onClick={() => setStage('pergunta')}>
                  Continuar de onde parei
                </button>
                <p className="mt-3 text-center text-xs text-faint">
                  {answers.length} de 6 respondidas · seu pet segue escondido
                </p>
                <button type="button" className="tp-ghost mt-3" onClick={restart}>
                  Recomeçar o teste
                </button>
              </>
            ) : (
              <>
                <button type="button" className="tp-cta mt-5" onClick={() => setStage('pergunta')}>
                  Começar o teste
                </button>
                <p className="mt-4 text-center text-xs text-faint">
                  Seu pet fica escondido até a última resposta.
                </p>
              </>
            )}
            {onBack && (
              <button type="button" onClick={onBack}
                className="mx-auto mt-3 flex min-h-[44px] items-center px-4 text-sm font-medium text-faint">
                Voltar
              </button>
            )}
          </div>
        )}

        {stage === 'pergunta' && (
          <div key={step}>
            {header(true)}
            <div className="mt-1">{constellation(answers.length)}</div>
            <p className="mt-1 text-center text-[11px] font-bold tracking-[0.14em] text-faint">
              PERGUNTA {step + 1} DE {total}
            </p>
            <h1 className="mt-4 text-[26px] font-black leading-snug text-paper">
              {PET_TEST_QUESTIONS[step].q}
            </h1>
            <p className="mt-1.5 text-[13px] text-faint">
              {step === total - 1
                ? 'A pergunta do coração. Toque na sua.'
                : 'Toque na opção que mais parece você.'}
            </p>
            {step < total - 1 ? (
              <div className="mt-5 grid grid-cols-2 gap-3">
                {PET_TEST_QUESTIONS[step].options.map((o, i) => (
                  <button key={o.label} type="button" onClick={() => answer(i)}
                    aria-pressed={selected === i}
                    className={`tp-option tp-option-grid ${selected === i ? 'tp-selected' : ''} ${selected !== null && selected !== i ? 'tp-dim' : ''}`}>
                    <span className="tp-wave" aria-hidden="true">
                      {[7, 13, 19, 13, 7].map((h, j) => <i key={j} style={{ height: h }} />)}
                    </span>
                    <span>{o.label}</span>
                    {selected === i && (
                      <span className="tp-check"><Icon name="check" size={15} /></span>
                    )}
                  </button>
                ))}
              </div>
            ) : (
              <div className="mt-5 flex flex-col gap-2.5">
                {PET_TEST_QUESTIONS[step].options.map((o, i) => (
                  <button key={o.label} type="button" onClick={() => answer(i)}
                    aria-pressed={selected === i}
                    className={`tp-option tp-option-phrase ${selected === i ? 'tp-selected' : ''} ${selected !== null && selected !== i ? 'tp-dim' : ''}`}>
                    <span>{o.label}</span>
                    {selected === i && (
                      <span className="tp-check"><Icon name="check" size={15} /></span>
                    )}
                  </button>
                ))}
              </div>
            )}
            <p className="mt-6 text-center text-xs text-faint">
              Cada resposta acende uma estrela da sua constelação.
            </p>
            <p className={`mt-2 text-center text-[13px] ${selected !== null ? 'font-bold text-voicecyan' : 'text-faint'}`}>
              {selected !== null
                ? (step === total - 1 ? 'Sua constelação se completou.' : `Boa! Estrela ${step + 1} acesa.`)
                : 'Sem pressa: dá para voltar e trocar.'}
            </p>
            {!storageOk && (
              <p className="mt-4 rounded-2xl bg-brand/15 px-4 py-3 text-center text-[13px] text-mist ring-1 ring-brand/40">
                Não consegui guardar suas respostas neste aparelho — se fechar agora, o teste recomeça.
              </p>
            )}
          </div>
        )}

        {stage === 'revelacao' && pet && result && (
          <div>
            {header(true)}
            <div className="mt-1">{constellation(total)}</div>
            <p className="mt-1 text-center text-[11px] font-bold tracking-[0.14em] text-voicecyan">
              SUA CONSTELAÇÃO SE COMPLETOU
            </p>
            <div className="relative mx-auto mt-2 h-[196px] w-[196px]">
              <span className="tp-rays" aria-hidden="true" />
              {[
                { left: '2%', top: '16%', background: '#22d3ee', animationDelay: '0.2s' },
                { left: '92%', top: '10%', background: PET_META[pet.id].color, animationDelay: '0.55s' },
                { left: '96%', top: '64%', background: '#fbbf24', animationDelay: '0.9s' },
                { left: '0%', top: '72%', background: '#f472b6', animationDelay: '1.2s' },
              ].map((s, i) => <span key={i} className="tp-sparkle" style={s} aria-hidden="true" />)}
              <img src={PET_FULL_IMAGES[pet.id]} alt={`Pet ${pet.name}`}
                className="tp-rise relative mx-auto h-[196px] w-[196px] object-contain"
                style={{ filter: `drop-shadow(0 0 34px ${PET_META[pet.id].color}55)` }} />
            </div>
            <p className="tp-rise tp-rise-1 mt-1 text-center text-[13px] text-faint">Seu pet é o</p>
            <h1 className="tp-rise tp-rise-1 text-center text-[38px] font-black leading-tight"
              style={{ color: PET_META[pet.id].color }}>
              {pet.name}
            </h1>
            <p className="tp-rise tp-rise-2 mx-auto mt-1.5 max-w-[312px] text-center text-sm leading-relaxed text-mist">
              {PET_META[pet.id].phrase} Esse é o seu pet.
            </p>
            {result.phraseConfirmed && (
              <p className="tp-rise tp-rise-2 mt-2 text-center text-[13px] font-semibold text-voicecyan">
                A frase que você escolheu confirmou.
              </p>
            )}
            <div className="tp-rise tp-rise-2 mt-3.5 flex flex-wrap justify-center gap-2">
              {PET_META[pet.id].traits.map((t) => (
                <span key={t} className="rounded-full bg-panel px-3.5 py-1.5 text-[13px] font-medium text-mist ring-1 ring-[#2a3248]">
                  {t}
                </span>
              ))}
            </div>
            <div className="tp-card tp-rise tp-rise-3 mt-4 flex items-center gap-4">
              {framePreview(84)}
              <div>
                <p className="text-[15px] font-bold text-paper">Moldura Constelação do {pet.name}</p>
                <p className="mt-0.5 text-[13px] leading-relaxed text-mist">
                  Sua foto no centro, a moldura em volta, sem cobrir nada.
                </p>
              </div>
            </div>
            {error && (
              <p role="alert" className="mt-4 rounded-2xl bg-[#3a1620] px-4 py-3 text-center text-[13px] leading-relaxed text-[#fda4af] ring-1 ring-[#f43f5e]/40">
                {error}
              </p>
            )}
            {welcomeChest ? (
              <>
                <button type="button" className="tp-cta mt-5" onClick={() => setStage('bau')}>
                  Ver meu baú de boas-vindas
                </button>
                <p className="mt-3.5 text-center text-xs text-faint">
                  Ele está fechado, esperando o seu toque.
                </p>
              </>
            ) : (
              <button type="button" onClick={finish} disabled={finishing} className="tp-cta mt-5">
                {finishing ? 'Entrando...' : 'Entrar no Fallou'}
              </button>
            )}
          </div>
        )}

        {stage === 'bau' && pet && (
          <div>
            {header(true)}
            <div className="mt-1">{constellation(total)}</div>
            <p className="mt-1 text-center text-[11px] font-bold tracking-[0.14em] text-voicecyan">
              SEU PET TE TROUXE UM PRESENTE
            </p>
            <h1 className="mt-3 text-center text-[29px] font-black text-paper">Baú de boas-vindas</h1>
            <p className="mt-1 text-center text-sm text-mist">Fechado, só esperando você.</p>
            <button type="button" onClick={() => setStage('bau-aberto')}
              aria-label="Abrir o baú" className="tp-chest relative mx-auto mt-4 block">
              {chestClosedImg
                ? <img src={chestClosedImg} alt="Baú fechado" className="mx-auto w-[240px] object-contain" />
                : <span className="grid h-[200px] w-[240px] place-items-center text-voicecyan"><Icon name="gift" size={72} /></span>}
              <img src={PET_FULL_IMAGES[pet.id]} alt="" aria-hidden="true"
                className="absolute -bottom-2 -left-4 w-[76px] object-contain" />
            </button>
            <p className="mx-auto mt-4 w-fit rounded-full bg-[#12303a] px-4 py-1.5 text-[13px] font-bold text-voicecyan ring-1 ring-[#1e5a69]">
              Toque no baú para abrir
            </p>
            <div className="tp-card mt-4 text-center">
              <p className="text-sm font-bold leading-relaxed text-paper">
                Dentro dele: a moldura Constelação do {pet.name} e 1.000 cristais para começar.
              </p>
              <p className="mt-1 text-[13px] text-mist">Uma vez só, de boas-vindas.</p>
            </div>
            <button type="button" className="tp-cta mt-5" onClick={() => setStage('bau-aberto')}>
              Abrir o baú
            </button>
            <p className="mt-3.5 text-center text-xs text-faint">
              Depois é só entrar e conhecer sua primeira sala.
            </p>
          </div>
        )}

        {stage === 'bau-aberto' && pet && (
          <div>
            {header(true)}
            <div className="mt-1">{constellation(total)}</div>
            <p className="mt-1 text-center text-[11px] font-bold tracking-[0.14em] text-voicecyan">
              VOCÊ RECEBEU
            </p>
            <div className="tp-rise mx-auto mt-3 w-fit">
              {chestOpenImg
                ? <img src={chestOpenImg} alt="Baú aberto" className="mx-auto w-[220px] object-contain" />
                : <span className="grid h-[180px] w-[220px] place-items-center text-voicecyan"><Icon name="gift" size={72} /></span>}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="tp-card text-center">
                <div className="flex justify-center">{framePreview(84)}</div>
                <p className="mt-2 text-sm font-bold text-paper">Moldura Constelação</p>
                <p className="mt-0.5 text-xs text-mist">do {pet.name}, já na sua foto</p>
              </div>
              <div className="tp-card text-center">
                <p className="grid h-[84px] place-items-center text-[30px] font-black text-voicecyan">1.000</p>
                <p className="mt-2 text-sm font-bold text-paper">Cristais</p>
                <p className="mt-0.5 text-xs text-mist">para presentes e molduras</p>
              </div>
            </div>
            {error && (
              <p role="alert" className="mt-4 rounded-2xl bg-[#3a1620] px-4 py-3 text-center text-[13px] leading-relaxed text-[#fda4af] ring-1 ring-[#f43f5e]/40">
                {error}
              </p>
            )}
            <button type="button" onClick={finish} disabled={finishing} className="tp-cta mt-5">
              {finishing ? 'Entrando...' : 'Entrar no Fallou'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
