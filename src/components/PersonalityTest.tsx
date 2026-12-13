import { useEffect, useRef, useState } from 'react';
import { PET_IMAGES } from '../assets/pets';
import { PETS, PET_QUESTIONS, petFromAnswers, type PetId } from '../lib/personality';
import { Icon } from './icons';

/** Música calma gerada na hora (WebAudio, sem arquivo e sem direitos autorais). */
function useCalmMusic() {
  const ctxRef = useRef<AudioContext | null>(null);
  const timerRef = useRef<number | null>(null);
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    const notes = [261.63, 329.63, 392, 493.88, 392, 329.63];
    let i = 0;
    const play = () => {
      try {
        ctxRef.current ??= new AudioContext();
        const ctx = ctxRef.current;
        if (ctx.state === 'suspended') void ctx.resume();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = notes[i % notes.length];
        i += 1;
        gain.gain.setValueAtTime(0, ctx.currentTime);
        gain.gain.linearRampToValueAtTime(0.05, ctx.currentTime + 0.4);
        gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 1.8);
        osc.connect(gain).connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 1.9);
      } catch { /* sem áudio, segue o teste */ }
    };
    play();
    timerRef.current = window.setInterval(play, 2000);
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      void ctxRef.current?.close().catch(() => undefined);
    };
  }, []);

  const toggle = () => {
    setMuted((m) => {
      if (!m) void ctxRef.current?.suspend();
      else void ctxRef.current?.resume();
      return !m;
    });
  };
  return { muted, toggle };
}

export default function PersonalityTest({ onDone }: { onDone: (pet: PetId) => void }) {
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<PetId[]>([]);
  const [result, setResult] = useState<PetId | null>(null);
  const { muted, toggle } = useCalmMusic();
  const total = PET_QUESTIONS.length;
  const pet = result ? PETS.find((p) => p.id === result) : null;

  const answer = (petId: PetId) => {
    const next = [...answers, petId];
    setAnswers(next);
    if (next.length >= total) setResult(petFromAnswers(next));
    else setStep(step + 1);
  };

  return (
    <div className="min-h-full bg-ink">
      <div className="mx-auto max-w-md px-5 py-6">
        <div className="flex items-center justify-between">
          <p className="text-xs font-bold uppercase tracking-wide text-faint/70">Teste de personalidade</p>
          <button onClick={toggle} className="flex items-center gap-1.5 rounded-full bg-panel px-3 py-1.5 text-xs font-bold text-mist ring-1 ring-paper/10 active:scale-95">
            <Icon name={muted ? 'micOff' : 'music'} size={14} />
            {muted ? 'Música desligada' : 'Música calma'}
          </button>
        </div>

        {!pet ? (
          <div key={step} className="animate-pop-in">
            <div className="mt-5 h-2 overflow-hidden rounded-full bg-panel">
              <div className="h-full rounded-full bg-brand transition-all duration-500" style={{ width: `${(step / total) * 100}%` }} />
            </div>
            <p className="mt-2 text-xs font-bold text-faint/60">Pergunta {step + 1} de {total}</p>
            <h1 className="mt-4 text-2xl font-bold leading-snug text-paper">{PET_QUESTIONS[step].q}</h1>
            <p className="mt-1 text-sm text-faint/70">Responda do seu jeito: no fim, seu pet e o seu universo aparecem.</p>
            <div className="mt-6 flex flex-col gap-3">
              {PET_QUESTIONS[step].options.map((o) => (
                <button
                  key={o.label}
                  onClick={() => answer(o.pet)}
                  className="rounded-2xl bg-panel px-4 py-4 text-left text-sm font-bold text-paper ring-1 ring-paper/10 transition active:scale-[0.98] active:ring-brand/60"
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="animate-pop-in text-center">
            <p className="mt-6 text-sm font-bold text-faint/70">Seu universo é o</p>
            <h1 className="mt-1 text-2xl font-black" style={{ color: pet.color }}>{pet.universe}</h1>
            <img src={PET_IMAGES[pet.id]} alt={`Pet ${pet.name}`} className="pet-float mx-auto mt-5 h-44 w-44 rounded-full object-cover ring-4" style={{ ['--tw-ring-color' as string]: pet.color }} />
            <p className="mt-4 text-xl font-black text-paper">Seu pet é o {pet.name}</p>
            <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-faint/80">{pet.desc}</p>
            <p className="mx-auto mt-3 max-w-xs text-xs leading-relaxed text-faint/60">
              Ele vira o mascote do seu app, só para você. Quem tem o mesmo pet tem compatibilidade maior com você.
            </p>
            <button onClick={() => onDone(pet.id)} className="mt-7 w-full rounded-xl bg-brand py-3.5 text-sm font-bold text-paper active:scale-95">
              Entrar no meu universo
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
