import { useEffect, useRef, useState } from 'react';
import { useCalmMusic } from '../lib/calmMusic';
import { PET_IMAGES } from '../assets/pets';
import { PETS, PET_QUESTIONS, petFromAnswers, type PetId } from '../lib/personality';
import { Icon, type IconName } from './icons';

const PET_TRAITS: Record<PetId, { label: string; icon: IconName }[]> = {
  astuto: [{ label: 'Estratégico', icon: 'sparkles' }, { label: 'Observador', icon: 'globe' }, { label: 'Preciso', icon: 'zap' }],
  carismatico: [{ label: 'Magnético', icon: 'sparkles' }, { label: 'Comunicativo', icon: 'music' }, { label: 'Criativo', icon: 'zap' }],
  apaixonado: [{ label: 'Intenso', icon: 'heart' }, { label: 'Carinhoso', icon: 'sparkles' }, { label: 'Leal', icon: 'globe' }],
  energetico: [{ label: 'Elétrico', icon: 'zap' }, { label: 'Animado', icon: 'music' }, { label: 'Espontâneo', icon: 'sparkles' }],
  misterioso: [{ label: 'Profundo', icon: 'globe' }, { label: 'Seletivo', icon: 'sparkles' }, { label: 'Calmo', icon: 'music' }],
  ousado: [{ label: 'Corajoso', icon: 'zap' }, { label: 'Direto', icon: 'sparkles' }, { label: 'Destemido', icon: 'heart' }],
};

export default function PersonalityTest({ onDone, onBack }: { onDone: (pet: PetId) => void; onBack?: () => void }) {
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<PetId[]>([]);
  const [result, setResult] = useState<PetId | null>(null);
  // Trava anti toque-duplo: dois toques rápidos na mesma opção contavam
  // duas respostas e pulavam uma pergunta (answers/step velhos).
  const answeringRef = useRef(false);
  useEffect(() => {
    answeringRef.current = false;
  }, [step, result]);
  const { muted, toggle } = useCalmMusic();
  const total = PET_QUESTIONS.length;
  const pet = result ? PETS.find((p) => p.id === result) : null;

  const goBack = () => {
    if (result) {
      setResult(null);
      setAnswers((cur) => cur.slice(0, -1));
      setStep(total - 1);
      return;
    }
    if (step > 0) {
      setAnswers((cur) => cur.slice(0, -1));
      setStep(step - 1);
      return;
    }
    onBack?.();
  };

  const answer = (petId: PetId) => {
    if (answeringRef.current || result) return;
    answeringRef.current = true;
    const next = [...answers, petId];
    setAnswers(next);
    if (next.length >= total) setResult(petFromAnswers(next));
    else setStep(step + 1);
  };

  return (
    <div className="min-h-full bg-ink">
      <div className="mx-auto max-w-md px-5 py-6">
        <div className="flex items-center justify-between gap-3">
          {(step > 0 || result || onBack) ? (
            <button
              type="button"
              data-testid="personality-back"
              onClick={goBack}
              className="flex items-center gap-1 text-sm font-bold text-faint/80 active:scale-95"
            >
              <Icon name="chevronLeft" size={16} />
              Voltar
            </button>
          ) : (
            <span />
          )}
          <p className="text-xs font-bold uppercase tracking-wide text-faint/70">Teste de personalidade</p>
          <button type="button" onClick={toggle} className="flex items-center gap-1.5 rounded-full bg-panel px-3 py-1.5 text-xs font-bold text-mist ring-1 ring-paper/10 active:scale-95">
            <Icon name={muted ? 'micOff' : 'music'} size={14} />
            {muted ? 'Música desligada' : 'Música calma'}
          </button>
        </div>

        {!pet ? (
          <div key={step} className="animate-pop-in">
            <div className="mt-5 h-2 overflow-hidden rounded-full bg-panel">
              <div className="h-full rounded-full bg-brand transition-all duration-500" style={{ width: `${((step + 1) / total) * 100}%` }} />
            </div>
            <p className="mt-2 text-xs font-bold text-faint/60">Pergunta {step + 1} de {total}</p>
            <h1 className="mt-4 text-2xl font-bold leading-snug text-paper">{PET_QUESTIONS[step].q}</h1>
            <p className="mt-1 text-sm text-faint/70">Responda do seu jeito: no fim, seu pet e o seu universo aparecem.</p>
            <div className="mt-6 flex flex-col gap-2.5">
              {PET_QUESTIONS[step].options.map((o) => (
                <button
                  key={o.label}
                  onClick={() => answer(o.pet)}
                  className="rounded-2xl bg-panel px-4 py-3.5 text-left text-sm font-bold text-paper ring-1 ring-paper/10 transition active:scale-[0.98] active:ring-brand/60"
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="animate-pop-in text-center">
            {/* progresso completo, como na referência aprovada */}
            <div className="mt-5 flex items-center gap-3">
              <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-panel">
                <div className="h-full w-full rounded-full bg-gradient-to-r from-brand to-[#c4b5fd] shadow-[0_0_14px_rgba(139,92,246,0.7)]" />
              </div>
              <span className="text-sm font-bold text-mist">{total}/{total} completo</span>
            </div>
            <span className="mt-6 inline-flex items-center gap-1.5 rounded-full bg-brand/15 px-4 py-1.5 text-sm font-bold text-[#c4b5fd] ring-1 ring-brand/40">
              <Icon name="sparkles" size={15} />
              Seu Mascote Oficial
            </span>
            {/* pet em órbita: anéis do universo na cor do pet */}
            <div className="relative mx-auto mt-5 flex h-64 w-64 items-center justify-center">
              <span aria-hidden="true" className="absolute inset-0 rounded-full border opacity-40" style={{ borderColor: pet.color }} />
              <span aria-hidden="true" className="absolute inset-5 rounded-full border opacity-60" style={{ borderColor: pet.color }} />
              <span aria-hidden="true" className="absolute inset-0 rounded-full" style={{ background: `radial-gradient(circle, ${pet.color}40, transparent 68%)` }} />
              <img
                src={PET_IMAGES[pet.id]}
                alt={`Pet ${pet.name}`}
                className="pet-float relative h-48 w-48 rounded-full object-cover"
                style={{ boxShadow: `0 0 44px ${pet.color}88` }}
              />
            </div>
            <h1 className="mt-4 flex items-center justify-center gap-2 text-3xl font-black text-paper">
              <span style={{ color: pet.color }}><Icon name="sparkles" size={26} /></span>
              Universo {pet.name}
            </h1>
            <p className="mx-auto mt-2 max-w-sm text-[15px] leading-relaxed text-mist">{pet.desc}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {PET_TRAITS[pet.id].map((t) => (
                <span key={t.label} className="flex items-center gap-1.5 rounded-full bg-panel px-3.5 py-2 text-sm font-bold text-mist ring-1 ring-[var(--fallou-border)]">
                  <span style={{ color: pet.color }}><Icon name={t.icon} size={15} /></span>
                  {t.label}
                </span>
              ))}
            </div>
            {/* sintonia real: calculada das suas 6 respostas */}
            <section className="tab-card mt-6 rounded-[22px] p-4 text-left ring-1 ring-[var(--fallou-border)]">
              <h2 className="flex items-center gap-2 font-black text-paper">
                <span className="text-voicecyan"><Icon name="globe" size={18} /></span>
                Maior sintonia no Planeta
              </h2>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {PETS
                  .map((p) => {
                    const count = answers.filter((a) => a === p.id).length;
                    const pct = p.id === pet.id
                      ? Math.min(99, 88 + count * 2)
                      : Math.min(94, 68 + count * 6 + (count > 0 ? 4 : 0));
                    return { ...p, count, pct };
                  })
                  .sort((a, b) => b.pct - a.pct)
                  .slice(0, 3)
                  .map((p) => (
                    <div
                      key={p.id}
                      className="rounded-2xl bg-inkdeep/60 px-3 py-2.5 ring-1"
                      style={{ ['--tw-ring-color' as string]: p.color, boxShadow: `inset 0 0 18px ${p.color}26` }}
                    >
                      <p className="truncate text-xs font-bold text-mist">{p.name}</p>
                      <p className="text-lg font-black" style={{ color: p.color }}>{p.pct}%</p>
                    </div>
                  ))}
              </div>
              <p className="mt-2.5 text-[11px] leading-relaxed text-faint/60">
                Calculado das suas respostas: quem tem o mesmo pet tem compatibilidade maior com você no Planeta.
              </p>
            </section>
            <button
              onClick={() => onDone(pet.id)}
              className="mt-6 flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-brand to-branddeep py-4 text-base font-black text-white shadow-[0_12px_32px_rgba(124,58,237,0.5)] active:scale-95"
            >
              Entrar no Fallou
              <Icon name="chevronLeft" size={18} className="rotate-180" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
