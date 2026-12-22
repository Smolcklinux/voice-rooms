import { useCallback, useEffect, useRef, useState } from 'react';
import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import type { Profile } from '../lib/types';
import {
  fetchRanking,
  type RankingCategory,
  type RankingData,
  type RankingEntry,
  type RankingPeriod,
} from '../lib/ranking';
import { AvatarBadge, Icon } from './icons';
import { AdminBadges } from './AdminBadge';
import Pet from './Pet';

/**
 * Página de Ranking (Gabriel, 2026-12-22): abre pelo atalho no Eu.
 * Riqueza = presentes enviados, Carisma = recebidos, Popularidade =
 * seguidores. Semana/Mês/Total com dado real do servidor; pódio top 3,
 * lista e minha posição fixa. Sem usuário nem pontuação inventados:
 * vazio é vazio, erro tem tentar de novo.
 *
 * z-30: acima do conteúdo da aba, abaixo da barra padrão (z-40) —
 * Planeta/Festa/Momentos/Mensagens/Eu continuam visíveis e clicáveis.
 */

const CATEGORIES: { key: RankingCategory; label: string; hint: string; unit: string }[] = [
  { key: 'riqueza', label: 'Riqueza', hint: 'Cristais em presentes enviados em salas públicas', unit: 'cristais enviados' },
  { key: 'carisma', label: 'Carisma', hint: 'Cristais em presentes recebidos em salas públicas', unit: 'cristais recebidos' },
  { key: 'popularidade', label: 'Popularidade', hint: 'Seguidores que a pessoa ganhou', unit: 'seguidores' },
];

const PERIODS: { key: RankingPeriod; label: string; hint: string }[] = [
  { key: 'semana', label: 'Semana', hint: 'últimos 7 dias' },
  { key: 'mes', label: 'Mês', hint: 'últimos 30 dias' },
  { key: 'total', label: 'Total', hint: 'desde o começo' },
];

const LIST_LIMIT = 50;

function Score({ entry, category }: { entry: RankingEntry; category: RankingCategory }) {
  return (
    <span className="flex shrink-0 items-center gap-1 text-sm font-bold text-paper">
      <Icon name={category === 'popularidade' ? 'users' : 'gem'} size={14} className="text-voicecyan" />
      {entry.score.toLocaleString('pt-BR')}
    </span>
  );
}

export default function RankingPanel({
  profile,
  onClose,
}: {
  profile: Profile;
  onClose: () => void;
}) {
  useBackClose(true, onClose, BACK_PRIORITY.screen, 'ranking-eu');
  const [category, setCategory] = useState<RankingCategory>('riqueza');
  const [period, setPeriod] = useState<RankingPeriod>('semana');
  const [cache, setCache] = useState<Partial<Record<RankingPeriod, RankingData>>>({});
  const [failedPeriod, setFailedPeriod] = useState<RankingPeriod | null>(null);
  const generation = useRef(0);

  const load = useCallback(async (p: RankingPeriod) => {
    const gen = ++generation.current;
    const data = await fetchRanking(p);
    if (generation.current !== gen) return;
    if (!data) {
      setFailedPeriod(p);
      return;
    }
    setCache((cur) => ({ ...cur, [p]: data }));
  }, []);

  useEffect(() => {
    if (!cache[period]) void load(period);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period]);

  const data = cache[period];
  const failed = failedPeriod === period;
  const loading = !data && !failed;
  const entries = data?.byCategory[category] ?? [];
  const podium = entries.slice(0, 3);
  const rest = entries.slice(3, LIST_LIMIT);
  const mine = data?.mine[category] ?? null;
  const cat = CATEGORIES.find((c) => c.key === category)!;
  const per = PERIODS.find((p) => p.key === period)!;
  // Ordem visual do pódio: 2º, 1º, 3º.
  const podiumOrder = [podium[1], podium[0], podium[2]].filter(Boolean) as RankingEntry[];

  return (
    <div className="fixed inset-0 z-30 overflow-y-auto overscroll-contain bg-ink pb-44" data-testid="ranking-page">
      {/* Fundo pintado do Gemini (Gabriel, 2026-12-22): arte em
          public/ranking-bg.svg (WebP embutido); véu escuro mantém leitura no Redmi.
          Sem o arquivo, fica só o fundo escuro do app. */}
      <div aria-hidden className="pointer-events-none fixed inset-0">
        <img src="/ranking-bg.svg" alt="" className="h-full w-full object-cover opacity-40" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
        <div className="absolute inset-0 bg-gradient-to-b from-ink/70 via-ink/85 to-ink" />
      </div>
      <header className="sticky top-0 z-10 border-b border-paper/10 bg-ink/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-2 px-4 py-3">
          <button
            onClick={onClose}
            data-testid="ranking-back"
            aria-label="Voltar"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="flex items-center gap-2 text-xl font-bold leading-tight text-paper">
              <Icon name="trophy" size={20} className="text-solargold" />
              Ranking
            </h1>
            <p className="truncate text-xs text-faint/90">
              {cat.hint} · {per.hint}
            </p>
          </div>
          <span className="shrink-0" aria-hidden="true">
            <Pet size={44} petId={profile.petId} />
          </span>
        </div>
        <div className="mx-auto max-w-3xl px-4 pb-3">
          <div className="grid grid-cols-3 gap-1 rounded-2xl bg-panel p-1 ring-1 ring-paper/10" role="tablist" aria-label="Tipo de ranking">
            {CATEGORIES.map((c) => (
              <button
                key={c.key}
                role="tab"
                aria-selected={category === c.key}
                data-testid={`ranking-cat-${c.key}`}
                onClick={() => setCategory(c.key)}
                className={`min-h-11 rounded-xl px-2 text-sm font-semibold active:scale-[0.98] ${
                  category === c.key ? 'bg-brand text-paper' : 'text-faint'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
          <div className="mt-2 flex gap-2" role="tablist" aria-label="Período do ranking">
            {PERIODS.map((p) => (
              <button
                key={p.key}
                role="tab"
                aria-selected={period === p.key}
                data-testid={`ranking-period-${p.key}`}
                onClick={() => setPeriod(p.key)}
                className={`min-h-11 flex-1 rounded-full px-3 text-sm font-semibold ring-1 active:scale-[0.98] ${
                  period === p.key
                    ? 'bg-voicecyan/20 text-paper ring-voicecyan/50'
                    : 'bg-panel text-faint ring-paper/10'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="relative mx-auto max-w-3xl px-4 pt-4">
        {loading && !data ? (
          <div role="status" aria-live="polite" aria-label="Carregando ranking">
            <div className="flex items-end justify-center gap-3 pt-4">
              {[64, 84, 64].map((s, i) => (
                <div key={i} className="flex flex-col items-center gap-2">
                  <div className="animate-pulse rounded-full bg-paper/10" style={{ width: s, height: s }} />
                  <div className="h-3 w-16 animate-pulse rounded bg-paper/10" />
                </div>
              ))}
            </div>
            <div className="mt-6 space-y-2">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-16 animate-pulse rounded-2xl bg-panel ring-1 ring-paper/10" />
              ))}
            </div>
          </div>
        ) : failed && !data ? (
          <section className="em-card flex flex-col items-center gap-3 p-6 text-center">
            <Pet size={72} petId={profile.petId} />
            <p className="font-semibold text-paper">Não consegui carregar o ranking</p>
            <p className="text-sm text-faint/90">Confira a internet e tente de novo. Nada aqui é inventado.</p>
            <button
              onClick={() => { setFailedPeriod(null); void load(period); }}
              data-testid="ranking-retry"
              className="min-h-11 rounded-full bg-brand px-5 text-sm font-semibold text-paper active:scale-95"
            >
              Tentar de novo
            </button>
          </section>
        ) : entries.length === 0 ? (
          <section className="em-card flex flex-col items-center gap-3 p-6 text-center" data-testid="ranking-empty">
            <Pet size={88} petId={profile.petId} />
            <p className="font-semibold text-paper">Ninguém pontuou ainda</p>
            <p className="text-sm leading-relaxed text-faint/90">
              {category === 'riqueza' && 'Envie um presente numa sala e seja a primeira pessoa do ranking de Riqueza.'}
              {category === 'carisma' && 'Quando alguém te enviar um presente, você aparece no ranking de Carisma.'}
              {category === 'popularidade' && 'Quando alguém te seguir, você aparece no ranking de Popularidade.'}
            </p>
          </section>
        ) : (
          <>
            {/* Pódio top 3: momento alto, resto quieto. */}
            <section aria-label="Pódio" className="flex items-end justify-center gap-2 pt-2 sm:gap-4">
              {podiumOrder.map((e) => {
                const first = e.position === 1;
                return (
                  <div key={e.uid} className="flex w-28 flex-col items-center text-center sm:w-32">
                    {first && <Icon name="crown" size={22} className="mb-1 text-solargold" />}
                    <AvatarBadge
                      name={e.name}
                      color={e.color}
                      size={first ? 84 : 64}
                      fontSize={first ? 32 : 24}
                      imageUrl={e.avatarUrl}
                      frameId={e.frameId}
                      petId={e.petId}
                    />
                    <p className="mt-2 flex max-w-full items-center justify-center gap-1 font-semibold text-paper">
                      <span className="truncate">{e.name}</span>
                      <AdminBadges uid={e.uid} size={13} />
                    </p>
                    <Score entry={e} category={category} />
                    <div
                      className={`mt-2 flex w-full items-start justify-center rounded-t-2xl pt-2 ring-1 ${
                        first
                          ? 'h-20 bg-solargold/15 ring-solargold/40'
                          : 'h-14 bg-panel ring-paper/10'
                      }`}
                    >
                      <span className={`text-lg font-black ${first ? 'text-solargold' : 'text-faint'}`}>
                        {e.position}º
                      </span>
                    </div>
                  </div>
                );
              })}
            </section>

            {rest.length > 0 && (
              <ol className="mt-4 divide-y divide-paper/10 rounded-3xl bg-panel px-4 ring-1 ring-paper/10" aria-label="Classificação">
                {rest.map((e) => (
                  <li
                    key={e.uid}
                    className={`flex min-h-11 items-center gap-3 py-3 ${e.uid === String(profile.uid) ? 'rounded-xl bg-brand/10 px-2' : ''}`}
                  >
                    <span className="w-8 shrink-0 text-center text-sm font-bold text-faint">{e.position}º</span>
                    <AvatarBadge name={e.name} color={e.color} size={40} fontSize={16} imageUrl={e.avatarUrl} frameId={e.frameId} petId={e.petId} />
                    <span className="flex min-w-0 flex-1 items-center gap-1 font-medium text-paper">
                      <span className="truncate">{e.name}</span>
                      <AdminBadges uid={e.uid} size={13} />
                      {e.uid === String(profile.uid) && (
                        <span className="shrink-0 rounded-full bg-brand px-2 py-0.5 text-[10px] font-bold text-paper">você</span>
                      )}
                    </span>
                    <span className="text-right">
                      <Score entry={e} category={category} />
                      {category !== 'popularidade' && (
                        <span className="block text-[11px] text-faint/80">
                          {e.count} {e.count === 1 ? 'presente' : 'presentes'}
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ol>
            )}
            {(data?.totals[category] ?? 0) > LIST_LIMIT && (
              <p className="mt-3 text-center text-xs text-faint/80">
                Mostrando as {LIST_LIMIT} primeiras pessoas de {(data?.totals[category] ?? 0).toLocaleString('pt-BR')}.
              </p>
            )}
            {data?.truncated && (
              <p className="mt-3 rounded-2xl bg-amber-400/10 px-3 py-2 text-center text-xs text-amber-100 ring-1 ring-amber-300/20">
                Muita gente pontuou: a lista pode estar parcial neste período.
              </p>
            )}
          </>
        )}
      </main>

      {/* Minha posição fixa acima da barra padrão. */}
      <div className="fixed inset-x-0 bottom-24 z-10 px-4" data-testid="ranking-my-position">
        <div className="mx-auto flex max-w-3xl items-center gap-3 rounded-3xl bg-panel2 p-3 ring-1 ring-brand/40">
          <span className="w-10 shrink-0 text-center text-base font-black text-paper">
            {mine ? `${mine.position}º` : '—'}
          </span>
          <AvatarBadge name={profile.name} color={profile.color} size={44} fontSize={18} imageUrl={profile.avatarUrl} petId={profile.petId} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold text-paper">Sua posição · {profile.name}</span>
            <span className="block text-xs text-faint/90">
              {loading && !data
                ? 'carregando…'
                : mine
                  ? `${mine.score.toLocaleString('pt-BR')} ${cat.unit} · ${per.hint}`
                  : `sem pontos em ${cat.label} · ${per.hint}`}
            </span>
          </span>
          <Pet size={40} petId={profile.petId} />
        </div>
      </div>
    </div>
  );
}
