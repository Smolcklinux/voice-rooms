import { useEffect, useRef, useState } from 'react';
import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import type { Gender } from '../lib/types';
import { GENDER_OPTIONS } from '../lib/types';
import { ageFromBirthDate, birthDateProblem } from '../lib/personality';
import { COUNTRY_OPTIONS, countryByName, isValidCountry, searchCountries } from '../lib/countries';
import {
  avatarImageUrl,
  isCloudinaryConfigured,
  uploadFailureMessage,
  uploadImageDetailed,
} from '../lib/cloudinary';
import type { LegalDoc } from '../lib/legal';
import { PET_IMAGES } from '../assets/pets';
import { Icon } from './icons';
import { CountryFlag } from './CountryFlag';

export { CountryFlag };

export const RAINBOW = 'linear-gradient(90deg,#ef4444,#f97316,#eab308,#22c55e,#3b82f6,#8b5cf6)';

export function genderStyle(g: Gender, selected: boolean): React.CSSProperties {
  if (!selected) return {};
  if (g === 'masculino') return { background: '#2563eb', color: '#fff' };
  if (g === 'feminino') return { background: '#db2777', color: '#fff' };
  if (g === 'outro') return { background: RAINBOW, color: '#fff', textShadow: '0 1px 3px rgba(0,0,0,.55)', boxShadow: '0 8px 24px rgba(139,92,246,.45)' };
  return { background: 'rgba(255,255,255,.16)', color: '#fff' };
}

export function GenderPicker({ value, onChange, testPrefix, disabled = false }: { value: Gender | ''; onChange: (g: Gender) => void; testPrefix: string; disabled?: boolean }) {
  // Ordem do modelo aprovado: Mulher, Homem, Não binário, Prefiro não dizer.
  const ordered = [...GENDER_OPTIONS].sort(
    (a, b) =>
      ['feminino', 'masculino', 'outro', 'prefiro-nao-dizer'].indexOf(a.value) -
      ['feminino', 'masculino', 'outro', 'prefiro-nao-dizer'].indexOf(b.value),
  );
  return (
    <div className="mt-2 grid grid-cols-2 gap-2">
      {ordered.map((g) => (
        <button
          key={g.value}
          type="button"
          data-testid={`${testPrefix}-${g.value}`}
          disabled={disabled}
          aria-disabled={disabled}
          aria-pressed={value === g.value}
          onClick={() => { if (!disabled) onChange(g.value); }}
          style={genderStyle(g.value, value === g.value)}
          className={`min-h-[44px] rounded-2xl px-3 py-3 text-sm font-semibold ring-1 transition ${disabled ? 'cursor-not-allowed opacity-70' : 'active:scale-95'} ${value === g.value ? 'ring-white/50' : 'bg-ink text-mist ring-paper/10'}`}
        >
          {g.label}
        </button>
      ))}
    </div>
  );
}

/* ================= chuva dos 6 pets oficiais ================= */

/**
 * Chuva dos 6 pets oficiais atrás do formulário (modelo aprovado por
 * Gabriel em 2026-12-16, no lugar da fila parada): TETO de 14
 * elementos, só transform/opacity (CSS .pet-rain), arte oficial já
 * embutida e reutilizada — nenhum download extra. Camada atrás de
 * tudo, pointer-events:none e aria-hidden: não cobre alvo tocável
 * nem compete com a leitura (a folha do formulário é translúcida e
 * os campos são opacos). Pausa com teclado aberto, tela oculta e
 * folha modal longa; movimento reduzido do sistema para a chuva.
 */
const RAIN: { pet: string; left: number; size: number; dur: number; delay: number; opacity: number; sway: number; top: number }[] = [
  { pet: 'astuto', left: 4, size: 30, dur: 13, delay: -2, opacity: 0.5, sway: 10, top: 6 },
  { pet: 'carismatico', left: 16, size: 44, dur: 11, delay: -7, opacity: 0.58, sway: 14, top: 18 },
  { pet: 'apaixonado', left: 82, size: 34, dur: 14, delay: -4, opacity: 0.52, sway: 10, top: 10 },
  { pet: 'energetico', left: 64, size: 26, dur: 10, delay: -1, opacity: 0.44, sway: 8, top: 30 },
  { pet: 'misterioso', left: 90, size: 48, dur: 15, delay: -9, opacity: 0.56, sway: 12, top: 42 },
  { pet: 'ousado', left: 38, size: 28, dur: 12, delay: -6, opacity: 0.46, sway: 9, top: 4 },
  { pet: 'astuto', left: 55, size: 52, dur: 16, delay: -12, opacity: 0.38, sway: 16, top: 55 },
  { pet: 'carismatico', left: 26, size: 24, dur: 9.5, delay: -3, opacity: 0.44, sway: 8, top: 66 },
  { pet: 'apaixonado', left: 72, size: 40, dur: 12.5, delay: -10, opacity: 0.5, sway: 12, top: 74 },
  { pet: 'energetico', left: 8, size: 38, dur: 14.5, delay: -8, opacity: 0.44, sway: 11, top: 82 },
  { pet: 'misterioso', left: 46, size: 24, dur: 10.5, delay: -5, opacity: 0.42, sway: 8, top: 88 },
  { pet: 'ousado', left: 94, size: 28, dur: 11.5, delay: -2.5, opacity: 0.46, sway: 9, top: 64 },
  { pet: 'carismatico', left: 60, size: 30, dur: 13.5, delay: -11, opacity: 0.44, sway: 10, top: 92 },
  { pet: 'apaixonado', left: 30, size: 46, dur: 15.5, delay: -13, opacity: 0.36, sway: 14, top: 48 },
];

/** Teclado aberto (visualViewport encolhe) ou campo focado = pausa. */
function useRainPaused(extraPaused: boolean): boolean {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    let focused = false;
    let keyboard = false;
    let hidden = document.hidden;
    const apply = () => setPaused(focused || keyboard || hidden);
    const onFocusIn = (e: FocusEvent) => {
      focused = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      apply();
    };
    const onFocusOut = () => { focused = false; apply(); };
    const onVisibility = () => { hidden = document.hidden; apply(); };
    const vv = window.visualViewport;
    let maxHeight = vv?.height ?? window.innerHeight;
    const onResize = () => {
      if (!vv) return;
      maxHeight = Math.max(maxHeight, vv.height);
      keyboard = maxHeight - vv.height > 150;
      apply();
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('visibilitychange', onVisibility);
    vv?.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('visibilitychange', onVisibility);
      vv?.removeEventListener('resize', onResize);
    };
  }, []);
  return paused || extraPaused;
}

export function PetRain({ paused = false }: { paused?: boolean }) {
  const isPaused = useRainPaused(paused);
  return (
    <div aria-hidden="true" data-testid="pet-rain" className={`pet-rain ${isPaused ? 'pet-rain-paused' : ''}`}>
      {RAIN.map((r, i) => (
        <img
          key={i}
          src={PET_IMAGES[r.pet]}
          alt=""
          draggable={false}
          style={{
            left: `${r.left}%`,
            width: r.size,
            height: r.size,
            animationDuration: `${r.dur}s`,
            animationDelay: `${r.delay}s`,
            ['--rain-opacity' as string]: r.opacity,
            ['--rain-sway' as string]: `${r.sway}px`,
            ['--rain-top' as string]: `${r.top}%`,
          }}
        />
      ))}
    </div>
  );
}

/**
 * Casca das telas de cadastro: chuva atrás, folha translúcida com
 * campos opacos por cima. Nada da chuva recebe toque.
 */
export function RegistrationShell({
  children,
  rainPaused = false,
  onKeyDown,
}: {
  children: React.ReactNode;
  rainPaused?: boolean;
  onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
}) {
  return (
    <div className="relative min-h-full overflow-hidden bg-ink" onKeyDown={onKeyDown}>
      <PetRain paused={rainPaused} />
      <div className="relative z-10 mx-auto max-w-md px-4 py-5">
        <div className="rounded-[28px] bg-panel/85 px-5 py-6 shadow-2xl ring-1 ring-paper/10">
          {children}
        </div>
      </div>
    </div>
  );
}

/* ================= folha modal do cadastro ================= */

function RegistrationSheet({
  title,
  onClose,
  children,
  testId,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  testId: string;
}) {
  useBackClose(true, onClose, BACK_PRIORITY.sheet, 'folha-cadastro');
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={title} data-testid={testId}>
      <button type="button" aria-label="Fechar" className="absolute inset-0 cursor-default" onClick={onClose} />
      <div className="relative max-h-[88vh] w-full max-w-md animate-pop-in overflow-y-auto rounded-t-[28px] bg-panel2 p-5 ring-1 ring-paper/15 sm:rounded-[28px]">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-lg font-semibold text-paper">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ================= país: campo + lista buscável ================= */

/**
 * País obrigatório (Gabriel, 2026-12-16): campo com bandeira
 * desenhada em chip 4:3 (Rota A) e folha com busca, sugeridos e
 * cartões (bandeira 48×36, nome, código + DDI). Lista fechada —
 * o valor gravado é o nome, como a nuvem já espera.
 */
export function CountrySelect({ value, onChange, testId }: { value: string; onChange: (c: string) => void; testId: string }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const selected = countryByName(value);
  const results = searchCountries(query);
  const suggested = results.filter((c) => c.suggested);
  const rest = results.filter((c) => !c.suggested);

  const card = (c: (typeof COUNTRY_OPTIONS)[number]) => {
    const isSel = value === c.name;
    return (
      <button
        key={c.name}
        type="button"
        data-testid={`country-option-${c.code}`}
        aria-pressed={isSel}
        onClick={() => {
          onChange(c.name);
          setOpen(false);
          setQuery('');
        }}
        className={`flex min-h-[60px] w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left ring-1 active:scale-[0.99] ${
          isSel ? 'bg-brand/20 ring-brand/60' : 'bg-ink ring-paper/10'
        }`}
      >
        <CountryFlag country={c.name} size={48} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base font-semibold text-paper">{c.name}</span>
          <span className="block text-xs text-faint/80">
            {c.code === '--' ? 'Outro país' : `${c.code} · código do país +${c.ddi}`}
          </span>
        </span>
        <span
          aria-hidden="true"
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ring-2 ${
            isSel ? 'bg-brand text-paper ring-brand' : 'text-transparent ring-paper/25'
          }`}
        >
          <Icon name="check" size={14} />
        </span>
      </button>
    );
  };

  return (
    <>
      <button
        type="button"
        data-testid={testId}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="mt-1 flex min-h-[54px] w-full items-center gap-3 rounded-2xl bg-ink px-3 py-2 text-left ring-1 ring-paper/10 active:scale-[0.99]"
      >
        {selected ? (
          <CountryFlag country={selected.name} size={40} />
        ) : (
          <span className="flex h-[30px] w-10 shrink-0 items-center justify-center rounded-[4px] bg-gradient-to-br from-brand to-voicecyan text-paper ring-1 ring-white/25">
            <Icon name="globe" size={18} />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] font-semibold uppercase tracking-wide text-faint/80">
            País · obrigatório
          </span>
          <span className="block truncate text-base font-semibold text-paper">
            {selected ? `${selected.name}${selected.code !== '--' ? ` · ${selected.code}` : ''}` : 'Escolha seu país'}
          </span>
        </span>
        <span className="hidden shrink-0 text-xs text-faint/70 min-[380px]:block">bandeirinha no perfil</span>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-paper/10 text-faint">
          <Icon name="chevronLeft" size={16} className="-rotate-90" />
        </span>
      </button>
      {open && (
        <RegistrationSheet title="Seu país" testId="country-sheet" onClose={() => setOpen(false)}>
          <p className="mt-1 text-sm text-faint/80">
            Aparece com a bandeirinha no seu perfil e na cadeira da sala.
          </p>
          <div className="mt-4 flex items-center gap-2 rounded-2xl bg-ink px-3 ring-1 ring-paper/10 focus-within:ring-paper/40">
            <Icon name="search" size={18} className="shrink-0 text-faint" />
            <input
              data-testid="country-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar país, código ou +DDI"
              aria-label="Buscar país"
              className="min-h-[48px] min-w-0 flex-1 bg-transparent text-base text-paper outline-none placeholder:text-faint/60"
            />
            {query && (
              <button
                type="button"
                aria-label="Limpar busca"
                onClick={() => setQuery('')}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
              >
                <Icon name="close" size={16} />
              </button>
            )}
          </div>
          {results.length === 0 ? (
            <div className="py-8 text-center" data-testid="country-empty">
              <p className="font-medium text-paper">Nenhum país encontrado para “{query}”.</p>
              <p className="mt-1 text-sm text-faint/70">Confira a escrita ou escolha “Outro” na lista.</p>
            </div>
          ) : (
            <>
              <p className="mt-3 text-xs font-medium text-faint/70">
                {query ? `${results.length} ${results.length === 1 ? 'país' : 'países'}` : 'Role para ver todos os países'}
              </p>
              {!query && suggested.length > 0 && (
                <>
                  <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-faint/80">Sugeridos para você</p>
                  <div className="mt-2 flex flex-col gap-2">{suggested.map(card)}</div>
                  <p className="mt-5 text-xs font-semibold uppercase tracking-wide text-faint/80">Todos os países</p>
                </>
              )}
              <div className="mt-2 flex flex-col gap-2">{(query ? results : rest).map(card)}</div>
            </>
          )}
          {selected && (
            <div className="mt-5 rounded-2xl bg-ink px-4 py-3 ring-1 ring-paper/10" data-testid="country-preview">
              <p className="text-xs font-medium text-faint/80">É assim que aparece no seu perfil</p>
              <p className="mt-2 flex items-center gap-2 text-sm font-semibold text-paper">
                <CountryFlag country={selected.name} size={24} />
                {selected.name}
              </p>
            </div>
          )}
        </RegistrationSheet>
      )}
    </>
  );
}

/* ================= data de nascimento: seletores tocáveis ================= */

const MONTHS = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

type DateTab = 'day' | 'month' | 'year';

/**
 * Data de nascimento SÓ em seletores dia/mês/ano tocáveis (Gabriel,
 * 2026-12-16 — nada de campo livre, que aceita qualquer coisa e até
 * tentativa de injeção). Valida 18+ pela data inteira: quem faz 18
 * amanhã ainda não entra. Só a idade aparece no perfil, com opção
 * de ocultar.
 */
export function BirthDatePicker({
  value,
  onChange,
  testPrefix,
  hideAge,
  onHideAgeChange,
}: {
  value: string;
  onChange: (iso: string) => void;
  testPrefix: string;
  hideAge?: boolean;
  onHideAgeChange?: (v: boolean) => void;
}) {
  const parse = (iso: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    return m ? { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) } : { year: 0, month: 0, day: 0 };
  };
  const [parts, setParts] = useState(() => parse(value));
  const [tab, setTab] = useState<DateTab | null>(null);
  const emittedRef = useRef(value);

  // Pai limpou/trocou o valor (trocar de conta): acompanha sem apagar
  // a escolha parcial que ainda não virou data completa.
  useEffect(() => {
    if (value !== emittedRef.current) {
      emittedRef.current = value;
      setParts(parse(value));
    }
  }, [value]);

  const choose = (next: { year: number; month: number; day: number }) => {
    setParts(next);
    if (next.year && next.month && next.day) {
      const iso = `${next.year}-${String(next.month).padStart(2, '0')}-${String(next.day).padStart(2, '0')}`;
      emittedRef.current = iso;
      onChange(iso);
    } else if (emittedRef.current) {
      emittedRef.current = '';
      onChange('');
    }
  };

  const complete = Boolean(parts.year && parts.month && parts.day);
  const problem = complete ? birthDateProblem(value) : null;
  const age = complete && !problem ? ageFromBirthDate(value) : null;
  const currentYear = new Date().getFullYear();

  const selector = (t: DateTab, label: string, display: string) => (
    <button
      type="button"
      data-testid={`${testPrefix}-${t}`}
      aria-haspopup="dialog"
      aria-label={`${label} de nascimento${display ? `: ${display}` : ''}`}
      onClick={() => setTab(t)}
      className="min-h-[52px] rounded-2xl bg-ink px-3 py-2 text-left ring-1 ring-paper/10 active:scale-[0.98]"
    >
      <span className="block text-[11px] font-semibold uppercase tracking-wide text-faint/80">{label}</span>
      <span className={`block truncate text-base font-semibold ${display ? 'text-paper' : 'text-faint/60'}`}>
        {display || 'Escolher'}
      </span>
    </button>
  );

  const optionBtn = (selected: boolean) =>
    `flex min-h-[44px] items-center justify-center rounded-xl px-2 text-base font-semibold ring-1 active:scale-95 ${
      selected ? 'bg-brand text-paper ring-brand' : 'bg-ink text-mist ring-paper/10'
    }`;

  return (
    <div className="mt-1">
      <div className="grid grid-cols-3 gap-2">
        {selector('day', 'Dia', parts.day ? String(parts.day).padStart(2, '0') : '')}
        {selector('month', 'Mês', parts.month ? MONTHS[parts.month - 1] : '')}
        {selector('year', 'Ano', parts.year ? String(parts.year) : '')}
      </div>
      {complete && problem === 'invalida' && (
        <p className="mt-2 text-sm font-medium text-rose-300" data-testid={`${testPrefix}-error`}>
          Essa data não existe no calendário. Confira dia, mês e ano.
        </p>
      )}
      {complete && problem === 'futura' && (
        <p className="mt-2 text-sm font-medium text-rose-300" data-testid={`${testPrefix}-error`}>
          Essa data ainda não chegou. Confira sua data de nascimento.
        </p>
      )}
      {complete && problem === 'acima-do-teto' && (
        <p className="mt-2 text-sm font-medium text-rose-300" data-testid={`${testPrefix}-error`}>
          Confira o ano de nascimento.
        </p>
      )}
      {age != null && age < 18 && (
        <p className="mt-2 text-sm font-medium text-rose-300" data-testid={`${testPrefix}-error`}>
          O Fallou é só para maiores de 18 anos.
        </p>
      )}
      {age != null && age >= 18 && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p className="rounded-full bg-voicecyan/15 px-3 py-1.5 text-sm font-semibold text-voicecyan ring-1 ring-voicecyan/40">
            {age} anos · 18+ ok
          </p>
          {onHideAgeChange && (
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(hideAge)}
              data-testid={`${testPrefix}-hide-age`}
              onClick={() => onHideAgeChange(!hideAge)}
              className="flex min-h-[44px] items-center gap-2 text-sm font-medium text-mist active:scale-95"
            >
              Ocultar idade
              <span
                aria-hidden="true"
                className={`relative h-7 w-12 shrink-0 rounded-full ring-1 transition ${
                  hideAge ? 'bg-brand ring-brand' : 'bg-ink ring-paper/25'
                }`}
              >
                <span
                  className={`absolute top-0.5 h-6 w-6 rounded-full bg-paper transition-all ${
                    hideAge ? 'left-[22px]' : 'left-0.5'
                  }`}
                />
              </span>
            </button>
          )}
        </div>
      )}
      {tab && (
        <RegistrationSheet
          title="Data de nascimento"
          testId={`${testPrefix}-sheet`}
          onClose={() => setTab(null)}
        >
          <div className="mt-3 grid grid-cols-3 gap-2" role="tablist" aria-label="Parte da data">
            {([
              ['day', 'Dia'],
              ['month', 'Mês'],
              ['year', 'Ano'],
            ] as [DateTab, string][]).map(([t, label]) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                data-testid={`${testPrefix}-tab-${t}`}
                onClick={() => setTab(t)}
                className={`min-h-[44px] rounded-full text-sm font-semibold ring-1 active:scale-95 ${
                  tab === t ? 'bg-brand text-paper ring-brand' : 'bg-ink text-mist ring-paper/10'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {tab === 'day' && (
            <>
              <div className="mt-4 grid grid-cols-7 gap-1.5">
                {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                  <button
                    key={d}
                    type="button"
                    data-testid={`${testPrefix}-day-${d}`}
                    aria-pressed={parts.day === d}
                    onClick={() => {
                      choose({ ...parts, day: d });
                      setTab('month');
                    }}
                    className={optionBtn(parts.day === d)}
                  >
                    {d}
                  </button>
                ))}
              </div>
              <p className="mt-3 text-xs leading-relaxed text-faint/70">
                Se o mês não tiver esse dia (ex.: 31 de fevereiro), avisamos antes de concluir.
              </p>
            </>
          )}
          {tab === 'month' && (
            <>
              <div className="mt-4 grid grid-cols-3 gap-2">
                {MONTHS.map((name, i) => (
                  <button
                    key={name}
                    type="button"
                    data-testid={`${testPrefix}-month-${i + 1}`}
                    aria-pressed={parts.month === i + 1}
                    onClick={() => {
                      choose({ ...parts, month: i + 1 });
                      setTab('year');
                    }}
                    className={`${optionBtn(parts.month === i + 1)} min-h-[48px] text-sm`}
                  >
                    {name}
                  </button>
                ))}
              </div>
              <p className="mt-3 text-xs leading-relaxed text-faint/70">
                A data completa valida os 18 anos. Só a idade aparece no perfil, e dá para ocultar.
              </p>
            </>
          )}
          {tab === 'year' && (
            <div className="mt-4 grid max-h-[46vh] grid-cols-4 gap-2 overflow-y-auto pr-1">
              {Array.from({ length: 101 }, (_, i) => currentYear - i).map((y) => (
                <button
                  key={y}
                  type="button"
                  data-testid={`${testPrefix}-year-${y}`}
                  aria-pressed={parts.year === y}
                  onClick={() => {
                    choose({ ...parts, year: y });
                    setTab(null);
                  }}
                  className={optionBtn(parts.year === y)}
                >
                  {y}
                </button>
              ))}
            </div>
          )}
        </RegistrationSheet>
      )}
    </div>
  );
}

/* ================= o que falta (erro nomeando) ================= */

/**
 * Só a bio é opcional (Gabriel, 2026-12-16): nome, data 18+, gênero,
 * país, foto e termos são obrigatórios. Devolve os nomes do que
 * falta para o CTA e o erro dizerem exatamente o que falta, em vez
 * de um genérico "preencha tudo".
 */
export function registrationMissing(input: {
  name: string;
  birthDate: string;
  gender: Gender | '';
  country: string;
  hasPhoto: boolean;
  termsAccepted?: boolean;
  requireTerms?: boolean;
  /** Conta antiga já criada com idade menor guardada não é travada de novo. */
  grandfatheredAge?: number;
}): string[] {
  const missing: string[] = [];
  if (input.name.trim().length < 2) missing.push('nome');
  const age = ageFromBirthDate(input.birthDate);
  const dateOk =
    age != null &&
    (age >= 18 || (input.grandfatheredAge != null && age === input.grandfatheredAge));
  if (!dateOk) missing.push('data de nascimento (18+)');
  if (!input.gender) missing.push('gênero');
  if (!isValidCountry(input.country)) missing.push('país');
  if (!input.hasPhoto) missing.push('foto');
  if (input.requireTerms && !input.termsAccepted) missing.push('aceite dos termos');
  return missing;
}

export function missingMessage(missing: string[]): string {
  if (missing.length === 0) return '';
  const list =
    missing.length === 1
      ? missing[0]
      : `${missing.slice(0, -1).join(', ')} e ${missing[missing.length - 1]}`;
  return `Falta: ${list}. Só a bio é opcional.`;
}


/**
 * Etapas do cadastro do modelo aprovado: 1 Sua conta, 2 Seu perfil,
 * 3 Seu pet (teste de 6 perguntas). Só indicador — não navega.
 */
export function RegistrationSteps({ current }: { current: 1 | 2 | 3 }) {
  const steps = ['Sua conta', 'Seu perfil', 'Seu pet'];
  return (
    <ol className="mt-4 flex items-center gap-2" aria-label={`Etapa ${current} de 3: ${steps[current - 1]}`}>
      {steps.map((label, i) => {
        const n = i + 1;
        const done = n < current;
        const active = n === current;
        return (
          <li key={label} className="flex-1">
            <span
              className={`block border-t-2 pt-1.5 text-xs font-semibold ${
                active ? 'border-brand text-paper' : done ? 'border-voicecyan text-voicecyan' : 'border-paper/15 text-faint/60'
              }`}
            >
              {n} · {label}
              {done ? ' · ok' : ''}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function MusicToggle({ muted, toggle }: { muted: boolean; toggle: () => void }) {
  return (
    <button type="button" onClick={toggle} className="flex min-h-[44px] items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-xs font-medium text-mist ring-1 ring-paper/10 active:scale-95">
      <Icon name={muted ? 'micOff' : 'music'} size={14} />
      {muted ? 'Música desligada' : 'Música calma'}
    </button>
  );
}

/* ================= foto obrigatória com enquadramento ================= */

/**
 * Foto de perfil do cadastro SEM travar o avanço e SEM pular: o
 * upload roda em segundo plano (a pessoa avança para o teste do
 * pet), mas a conta/perfil só conclui com o upload confirmado —
 * quem conclui chama `pendingPhoto()`/`waitPhoto()` e, se falhar,
 * fica na tela com erro visível e dados preservados. Trocar a foto
 * é rascunho: a atual (ex.: a do Google) continua valendo até a
 * nova confirmar; se o envio da nova falhar, a atual não se perde.
 */
export function usePhotoUpload(initialUrl?: string) {
  const [photoUrl, setPhotoUrl] = useState<string | undefined>(initialUrl);
  const [photoPreview, setPhotoPreview] = useState('');
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const tokenRef = useRef(0);
  // Foto escolhida antes de a conta Auth existir (cadastro por
  // e-mail): o blob fica guardado e sobe assinado depois que a
  // conta é criada — nunca por preset unsigned.
  const deferredRef = useRef<File | Blob | null>(null);
  const pendingRef = useRef<Promise<string | undefined> | null>(null);
  const photoUrlRef = useRef(initialUrl);
  const cloudConfigured = isCloudinaryConfigured();

  const pickPhoto = (f: File | Blob | null) => {
    if (!f) return;
    const token = ++tokenRef.current;
    const previousUrl = photoUrlRef.current;
    setPhotoError('');
    setPhotoPreview((old) => {
      if (old) URL.revokeObjectURL(old);
      return URL.createObjectURL(f);
    });
    setPhotoUploading(true);
    const pending = (async (): Promise<string | undefined> => {
      let result;
      try {
        result = await uploadImageDetailed(f);
      } catch {
        result = { ok: false as const, reason: 'network' as const, detail: undefined };
      } finally {
        if (token === tokenRef.current) setPhotoUploading(false);
      }
      if (token !== tokenRef.current) return undefined; // trocada no meio
      if (!result.ok && result.reason === 'session-required' && !previousUrl) {
        // Sem conta ainda: adia sem erro e sem perder a foto. Quem
        // conclui o cadastro cria a conta Auth e chama
        // uploadDeferred() antes de criar o perfil.
        deferredRef.current = f;
        return undefined;
      }
      if (!result.ok) {
        setPhotoError(
          previousUrl
            ? `${uploadFailureMessage(result.reason)} Sua foto atual continua valendo.`
            : uploadFailureMessage(result.reason),
        );
        setPhotoPreview((old) => {
          if (old) URL.revokeObjectURL(old);
          return '';
        });
        return undefined;
      }
      deferredRef.current = null;
      const url = avatarImageUrl(result.url);
      photoUrlRef.current = url;
      setPhotoUrl(url);
      return url;
    })();
    pendingRef.current = pending;
    void pending.finally(() => {
      if (pendingRef.current === pending) pendingRef.current = null;
    });
  };

  const removePhoto = () => {
    deferredRef.current = null;
    tokenRef.current += 1;
    pendingRef.current = null;
    photoUrlRef.current = undefined;
    setPhotoUrl(undefined);
    setPhotoPreview((old) => {
      if (old) URL.revokeObjectURL(old);
      return '';
    });
    setPhotoUploading(false);
    setPhotoError('');
  };

  /** URL final da foto: espera o upload em andamento (se houver). */
  const waitPhoto = async (): Promise<string | undefined> => {
    if (pendingRef.current) return pendingRef.current;
    return photoUrlRef.current;
  };

  /** Sobe a foto adiada (depois que a conta Auth existe). */
  const uploadDeferred = async (): Promise<string | undefined> => {
    if (photoUrlRef.current) return photoUrlRef.current;
    const blob = deferredRef.current;
    if (!blob) return undefined;
    setPhotoUploading(true);
    try {
      const result = await uploadImageDetailed(blob);
      if (!result.ok) {
        setPhotoError(uploadFailureMessage(result.reason, result.detail));
        return undefined;
      }
      deferredRef.current = null;
      const url = avatarImageUrl(result.url);
      photoUrlRef.current = url;
      setPhotoUrl(url);
      return url;
    } finally {
      setPhotoUploading(false);
    }
  };

  /** Promise do upload em andamento, ou null se não há. */
  const pendingPhoto = (): Promise<string | undefined> | null => pendingRef.current;

  return {
    photoUrl,
    photoPreview,
    photoUploading,
    photoError,
    cloudConfigured,
    /** Já existe foto (confirmada ou enviando) — foto é obrigatória. */
    hasPhoto: Boolean(photoUrl || photoPreview),
    pickPhoto,
    removePhoto,
    waitPhoto,
    pendingPhoto,
    uploadDeferred,
    hasDeferredPhoto: () => deferredRef.current !== null,
  };
}

export type PhotoUpload = ReturnType<typeof usePhotoUpload>;

interface CropDraft {
  url: string;
  width: number;
  height: number;
  bitmap: ImageBitmap | null;
}

/**
 * Campo de foto do cadastro (modelo aprovado): avatar profissional
 * com selo de câmera; foto do Google já preenchida com "Trocar";
 * folha galeria/câmera; enquadramento com arrastar, zoom, confirmar
 * e refazer. Sem "pular foto" e sem remover para ficar sem foto.
 */
export function PhotoField({
  photo,
  name,
  googlePhoto = false,
  testPrefix,
  disabled = false,
}: {
  photo: PhotoUpload;
  name: string;
  /** Foto atual veio da conta Google (selo G + "Foto do Google"). */
  googlePhoto?: boolean;
  testPrefix: string;
  disabled?: boolean;
}) {
  const [sourceOpen, setSourceOpen] = useState(false);
  const [draft, setDraft] = useState<CropDraft | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [cropError, setCropError] = useState('');
  const galleryRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<{ id: number; startX: number; startY: number; baseX: number; baseY: number } | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const [framePx, setFramePx] = useState(320);

  const current = photo.photoPreview || photo.photoUrl;
  const fromGoogle = googlePhoto && Boolean(photo.photoUrl) && !photo.photoPreview;

  const openDraft = async (file: File | null) => {
    if (!file) return;
    setCropError('');
    setSourceOpen(false);
    const url = URL.createObjectURL(file);
    try {
      let bitmap: ImageBitmap | null = null;
      let width = 0;
      let height = 0;
      if ('createImageBitmap' in window) {
        try {
          bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
          width = bitmap.width;
          height = bitmap.height;
        } catch {
          bitmap = null;
        }
      }
      if (!bitmap) {
        const img = new Image();
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('imagem'));
          img.src = url;
        });
        width = img.naturalWidth;
        height = img.naturalHeight;
      }
      if (!width || !height) throw new Error('imagem');
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      setDraft({ url, width, height, bitmap });
    } catch {
      URL.revokeObjectURL(url);
      setCropError('Não consegui abrir essa imagem. Escolha outra foto da galeria ou tire uma com a câmera.');
      setSourceOpen(true);
    }
  };

  const closeDraft = () => {
    if (draft) {
      URL.revokeObjectURL(draft.url);
      draft.bitmap?.close();
    }
    setDraft(null);
  };

  const frameSize = () => frameRef.current?.clientWidth || 288;

  const clampOffset = (x: number, y: number, z: number, d: CropDraft) => {
    const s = frameSize();
    const scale = (s / Math.min(d.width, d.height)) * z;
    const maxX = Math.max(0, (d.width * scale - s) / 2);
    const maxY = Math.max(0, (d.height * scale - s) / 2);
    return {
      x: Math.min(maxX, Math.max(-maxX, x)),
      y: Math.min(maxY, Math.max(-maxY, y)),
    };
  };

  const confirmCrop = async () => {
    if (!draft) return;
    try {
      const s = frameSize();
      const scale = (s / Math.min(draft.width, draft.height)) * zoom;
      const srcSize = s / scale;
      const cx = draft.width / 2 - offset.x / scale;
      const cy = draft.height / 2 - offset.y / scale;
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 512;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('canvas');
      const source: CanvasImageSource = draft.bitmap ?? (await loadImage(draft.url));
      ctx.drawImage(source, cx - srcSize / 2, cy - srcSize / 2, srcSize, srcSize, 0, 0, 512, 512);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
      if (!blob) throw new Error('canvas');
      closeDraft();
      photo.pickPhoto(blob);
    } catch {
      setCropError('Não consegui preparar essa foto. Tente de novo ou escolha outra.');
    }
  };

  const sourceButton = (
    label: string,
    hint: string,
    icon: 'image' | 'camera',
    onClick: () => void,
    testId: string,
  ) => (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      className="flex min-h-[64px] w-full items-center gap-3 rounded-2xl bg-ink px-4 py-3 text-left ring-1 ring-paper/10 active:scale-[0.99]"
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand to-voicecyan text-paper">
        <Icon name={icon} size={22} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-base font-semibold text-paper">{label}</span>
        <span className="block text-xs text-faint/80">{hint}</span>
      </span>
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-paper/10 text-faint">
        <Icon name="chevronLeft" size={16} className="rotate-180" />
      </span>
    </button>
  );

  return (
    <div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          data-testid={`${testPrefix}-photo`}
          disabled={disabled || !photo.cloudConfigured}
          aria-label={current ? 'Trocar foto de perfil' : 'Adicionar foto de perfil (obrigatória)'}
          onClick={() => setSourceOpen(true)}
          className="relative shrink-0 active:scale-95 disabled:opacity-60"
        >
          {current ? (
            <img
              src={current}
              alt={name ? `Foto de ${name}` : 'Sua foto de perfil'}
              className="h-16 w-16 rounded-full object-cover ring-2 ring-neonemerald"
            />
          ) : (
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-brand to-branddeep text-paper ring-2 ring-brand/70">
              <Icon name="user" size={30} />
            </span>
          )}
          <span className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-panel2 text-paper ring-2 ring-ink">
            <Icon name="camera" size={13} />
          </span>
          {fromGoogle && (
            <span
              aria-hidden="true"
              className="absolute -left-1 -top-1 flex h-6 w-6 items-center justify-center rounded-full bg-white text-[13px] font-bold text-[#4285f4] ring-2 ring-ink"
            >
              G
            </span>
          )}
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold text-paper">
            {photo.photoUploading
              ? 'Enviando foto...'
              : fromGoogle
                ? 'Foto do Google'
                : current
                  ? 'Foto pronta'
                  : 'Adicione sua foto'}
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-faint/80">
            {fromGoogle
              ? 'Veio da sua conta Google. Você pode trocar.'
              : current
                ? 'Toque na foto para trocar. Sem foto não dá para concluir.'
                : 'Foto obrigatória: galeria ou câmera, com enquadramento.'}
          </p>
        </div>
        {current && !photo.photoUploading && (
          <button
            type="button"
            data-testid={`${testPrefix}-photo-change`}
            disabled={disabled || !photo.cloudConfigured}
            onClick={() => setSourceOpen(true)}
            className="min-h-[44px] shrink-0 rounded-full bg-ink px-4 text-sm font-semibold text-paper ring-1 ring-paper/15 active:scale-95 disabled:opacity-60"
          >
            Trocar
          </button>
        )}
        {current && !photo.photoUploading && (
          <span className="hidden shrink-0 items-center gap-1 text-sm font-semibold text-neonemerald min-[420px]:flex" aria-hidden="true">
            <Icon name="check" size={16} /> pronta
          </span>
        )}
      </div>
      {photo.photoUploading && (
        <p className="mt-2 text-xs text-faint/80">
          A foto sobe com segurança quando a conta for criada. Você já pode continuar — o cadastro só conclui depois que ela enviar.
        </p>
      )}
      {photo.photoError && (
        <p data-testid={`${testPrefix}-photo-error`} className="mt-2 text-sm leading-relaxed text-rose-300">
          {photo.photoError}
          {!photo.photoUrl && ' Escolha outra foto para continuar.'}
        </p>
      )}
      {!photo.cloudConfigured && (
        <p className="mt-2 text-sm text-faint/80">
          O envio de foto não está disponível agora. Tente de novo em instantes para concluir o cadastro.
        </p>
      )}

      <input
        ref={galleryRef}
        type="file"
        accept="image/*"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => {
          const f = e.target.files?.[0] ?? null;
          e.target.value = '';
          void openDraft(f);
        }}
      />
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => {
          const f = e.target.files?.[0] ?? null;
          e.target.value = '';
          void openDraft(f);
        }}
      />

      {sourceOpen && (
        <RegistrationSheet
          title={current ? 'Trocar foto' : 'Sua foto de perfil'}
          testId={`${testPrefix}-photo-sheet`}
          onClose={() => setSourceOpen(false)}
        >
          <p className="mt-1 text-sm leading-relaxed text-faint/80">
            {current
              ? 'A foto nova passa pelo enquadramento. A atual continua valendo até você confirmar, e nada do cadastro se perde.'
              : 'Escolha da galeria ou tire agora. Depois você enquadra e confirma.'}
          </p>
          {cropError && <p className="mt-3 text-sm font-medium text-rose-300">{cropError}</p>}
          <div className="mt-4 flex flex-col gap-2">
            {current && (
              <button
                type="button"
                data-testid={`${testPrefix}-photo-keep`}
                onClick={() => setSourceOpen(false)}
                className="flex min-h-[64px] w-full items-center gap-3 rounded-2xl bg-brand/20 px-4 py-3 text-left ring-1 ring-brand/50 active:scale-[0.99]"
              >
                <img src={current} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover ring-2 ring-neonemerald" />
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-semibold text-paper">
                    {fromGoogle ? 'Manter foto do Google' : 'Manter esta'}
                  </span>
                  <span className="block text-xs text-faint/80">Continuar com a foto atual</span>
                </span>
                <Icon name="check" size={20} className="shrink-0 text-neonemerald" />
              </button>
            )}
            {sourceButton('Galeria', 'Escolher uma foto do aparelho', 'image', () => galleryRef.current?.click(), `${testPrefix}-photo-gallery`)}
            {sourceButton('Câmera', 'Tirar uma foto agora', 'camera', () => cameraRef.current?.click(), `${testPrefix}-photo-camera`)}
          </div>
          <p className="mt-4 text-xs leading-relaxed text-faint/70">
            Se o aparelho negar o acesso às fotos, permita em Configurações do aparelho · Permissões do
            Fallou · Fotos e mídia · Permitir, e toque de novo — seu cadastro fica preservado.
          </p>
        </RegistrationSheet>
      )}

      {draft && (
        <RegistrationSheet title="Enquadre sua foto" testId={`${testPrefix}-photo-crop`} onClose={closeDraft}>
          <p className="mt-1 text-center text-sm text-faint/80">
            Arraste para posicionar e use o zoom. É assim que ela aparece no perfil e na cadeira.
          </p>
          <div
            ref={(el) => {
              frameRef.current = el;
              if (el && el.clientWidth && el.clientWidth !== framePx) setFramePx(el.clientWidth);
            }}
            data-testid={`${testPrefix}-crop-frame`}
            className="relative mx-auto mt-4 aspect-square w-full max-w-[320px] touch-none overflow-hidden rounded-full bg-ink ring-2 ring-brand/60"
            onPointerDown={(e) => {
              (e.target as HTMLElement).setPointerCapture(e.pointerId);
              dragRef.current = { id: e.pointerId, startX: e.clientX, startY: e.clientY, baseX: offset.x, baseY: offset.y };
            }}
            onPointerMove={(e) => {
              const drag = dragRef.current;
              if (!drag || drag.id !== e.pointerId) return;
              setOffset(clampOffset(drag.baseX + e.clientX - drag.startX, drag.baseY + e.clientY - drag.startY, zoom, draft));
            }}
            onPointerUp={() => { dragRef.current = null; }}
            onPointerCancel={() => { dragRef.current = null; }}
          >
            {(() => {
              const s = framePx;
              const scale = (s / Math.min(draft.width, draft.height)) * zoom;
              return (
                <img
                  src={draft.url}
                  alt=""
                  draggable={false}
                  className="pointer-events-none absolute max-w-none select-none"
                  style={{
                    width: draft.width * scale,
                    height: draft.height * scale,
                    left: `calc(50% - ${(draft.width * scale) / 2}px + ${offset.x}px)`,
                    top: `calc(50% - ${(draft.height * scale) / 2}px + ${offset.y}px)`,
                  }}
                />
              );
            })()}
          </div>
          <div className="mt-4 flex items-center gap-2">
            <button
              type="button"
              aria-label="Diminuir zoom"
              data-testid={`${testPrefix}-zoom-out`}
              onClick={() => {
                const z = Math.max(1, Math.round((zoom - 0.2) * 10) / 10);
                setZoom(z);
                setOffset((o) => clampOffset(o.x, o.y, z, draft));
              }}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ink text-lg font-bold text-paper ring-1 ring-paper/15 active:scale-90"
            >
              −
            </button>
            <input
              type="range"
              min={1}
              max={3}
              step={0.05}
              value={zoom}
              aria-label="Zoom da foto"
              data-testid={`${testPrefix}-zoom`}
              onChange={(e) => {
                const z = Number(e.target.value);
                setZoom(z);
                setOffset((o) => clampOffset(o.x, o.y, z, draft));
              }}
              className="min-w-0 flex-1 accent-brand"
            />
            <button
              type="button"
              aria-label="Aumentar zoom"
              data-testid={`${testPrefix}-zoom-in`}
              onClick={() => {
                const z = Math.min(3, Math.round((zoom + 0.2) * 10) / 10);
                setZoom(z);
                setOffset((o) => clampOffset(o.x, o.y, z, draft));
              }}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ink text-lg font-bold text-paper ring-1 ring-paper/15 active:scale-90"
            >
              +
            </button>
            <span className="w-12 shrink-0 text-right text-sm font-semibold text-paper">{Math.round(zoom * 100)}%</span>
          </div>
          {cropError && <p className="mt-3 text-sm font-medium text-rose-300">{cropError}</p>}
          <button
            type="button"
            data-testid={`${testPrefix}-crop-confirm`}
            onClick={() => void confirmCrop()}
            className="mt-5 min-h-[48px] w-full rounded-xl bg-brand py-3 text-sm font-semibold text-paper active:scale-[0.98]"
          >
            Confirmar foto
          </button>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button
              type="button"
              data-testid={`${testPrefix}-crop-redo`}
              onClick={() => {
                closeDraft();
                setSourceOpen(true);
              }}
              className="min-h-[44px] rounded-xl bg-ink py-2.5 text-sm font-medium text-paper ring-1 ring-paper/15 active:scale-95"
            >
              Refazer
            </button>
            <button
              type="button"
              data-testid={`${testPrefix}-crop-cancel`}
              onClick={closeDraft}
              className="min-h-[44px] rounded-xl bg-ink py-2.5 text-sm font-medium text-faint ring-1 ring-paper/15 active:scale-95"
            >
              {current ? (fromGoogle ? 'Manter foto do Google' : 'Manter foto atual') : 'Voltar'}
            </button>
          </div>
        </RegistrationSheet>
      )}
    </div>
  );
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('imagem'));
    img.src = url;
  });
}

/**
 * Aceite explícito dos Termos/Privacidade com leitura dos textos sem
 * sair do cadastro. Os documentos (chunk pesado de texto legal) só
 * carregam ao tocar em ler — fora do caminho de quem só marca a caixa.
 * Usado no cadastro por e-mail e no "Complete seu cadastro" (Google),
 * para não sobrar uma tela de aceite separada depois.
 */
export function LegalAcceptance({
  checked,
  onChange,
  testId,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  testId: string;
}) {
  const [doc, setDoc] = useState<LegalDoc | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [docError, setDocError] = useState('');

  const openDoc = async (kind: 'terms' | 'privacy') => {
    setLoadingDoc(true);
    setDocError('');
    try {
      const legal = await import('../lib/legal');
      setDoc(kind === 'terms' ? legal.TERMS_DOC : legal.PRIVACY_DOC);
    } catch {
      setDoc(null);
      setDocError('Não consegui abrir o texto agora. Toque de novo para tentar.');
    } finally {
      setLoadingDoc(false);
    }
  };

  if (doc) {
    return (
      <div className="mt-6 rounded-2xl bg-ink px-4 py-4 ring-1 ring-paper/10">
        <button
          type="button"
          onClick={() => setDoc(null)}
          className="flex min-h-[44px] items-center gap-1 text-sm font-medium text-faint/80 active:scale-95"
        >
          <Icon name="chevronLeft" size={16} />
          Voltar ao cadastro
        </button>
        <h2 className="mt-3 text-base font-semibold text-paper">{doc.title}</h2>
        <p className="mt-1 text-xs text-faint/60">Última atualização: {doc.updatedAt}</p>
        <p className="mt-3 text-sm leading-relaxed text-mist/90">{doc.intro}</p>
        {doc.sections.map((section) => (
          <section key={section.heading} className="mt-4">
            <h3 className="text-sm font-semibold text-paper">{section.heading}</h3>
            {section.paragraphs.map((paragraph, i) => (
              <p key={i} className="mt-1.5 text-sm leading-relaxed text-mist/80">
                {paragraph}
              </p>
            ))}
          </section>
        ))}
        <button
          type="button"
          onClick={() => setDoc(null)}
          className="mt-6 min-h-[48px] w-full rounded-xl bg-panel py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95"
        >
          Voltar ao cadastro
        </button>
      </div>
    );
  }

  return (
    <label className="mt-6 flex min-h-[46px] cursor-pointer items-start gap-3 rounded-xl bg-ink px-4 py-3 ring-1 ring-paper/10">
      <input
        type="checkbox"
        data-testid={testId}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-5 w-5 shrink-0 accent-brand"
      />
      <span className="text-xs leading-relaxed text-mist/80">
        Li e concordo com os{' '}
        <button
          type="button"
          data-testid="link-terms-onboarding"
          onClick={(e) => {
            e.preventDefault();
            void openDoc('terms');
          }}
          className="font-medium text-paper underline underline-offset-4"
        >
          Termos de Uso
        </button>{' '}
        e a{' '}
        <button
          type="button"
          data-testid="link-privacy-onboarding"
          onClick={(e) => {
            e.preventDefault();
            void openDoc('privacy');
          }}
          className="font-medium text-paper underline underline-offset-4"
        >
          Política de Privacidade
        </button>
        . Declaro que tenho 18 anos ou mais. O Fallou Chat Voice é um aplicativo somente para
        maiores de idade.
        {loadingDoc && <span className="mt-1 block font-medium text-paper">Abrindo o texto...</span>}
        {docError && <span className="mt-1 block font-medium text-rose-300">{docError}</span>}
      </span>
    </label>
  );
}

/**
 * Bloco opcional recolhido do cadastro: só a bio é opcional
 * (Gabriel, 2026-12-16) — o essencial obrigatório fica visível e a
 * pessoa entra sem rolar a tela toda.
 */
export function OptionalSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-6 rounded-2xl bg-ink/70 px-4 py-3 ring-1 ring-paper/10">
      <button
        type="button"
        data-testid="btn-optional-section"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[46px] w-full items-center justify-between gap-3 text-left text-sm font-medium text-paper active:scale-[0.99]"
      >
        {title}
        <span className="text-xs font-medium text-faint/70">{open ? 'Fechar' : 'Abrir'}</span>
      </button>
      {open && <div className="pb-2">{children}</div>}
    </div>
  );
}
