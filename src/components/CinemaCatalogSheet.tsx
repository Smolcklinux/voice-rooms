import { useCallback, useEffect, useRef, useState } from 'react';
import type { CinemaState } from '../lib/types';
import { parseYoutubeId, formatClock } from '../lib/pkCinema';
import {
  CINEMA_CATEGORIES,
  fetchCinemaCatalog,
  type CinemaCatalogItem,
  type CinemaCategoryId,
} from '../lib/cinemaCatalog';
import { Icon } from './icons';
import Pet from './Pet';

/**
 * Escolher o filme SEM sair do Fallou (Gabriel 2026-12-22): catálogo
 * do YouTube dentro do app, tocar no filme e assistir — idoso não
 * precisa copiar link. Colar link continua, como opção secundária.
 * Alvos grandes (56px), fonte grande, um filme por linha.
 */
export default function CinemaCatalogSheet({
  cinema,
  onPlay,
  onQueue,
  onRemoveQueue,
  onClose,
}: {
  cinema: CinemaState | null;
  onPlay: (video: { videoId: string; title: string }) => void;
  onQueue: (video: { videoId: string; title: string }) => void;
  onRemoveQueue: (index: number) => void;
  onClose: () => void;
}) {
  const [category, setCategory] = useState<CinemaCategoryId>('filmes');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<CinemaCatalogItem[]>([]);
  const [nextPage, setNextPage] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searched, setSearched] = useState('');
  const [confirmSwap, setConfirmSwap] = useState<CinemaCatalogItem | null>(null);
  const [showLink, setShowLink] = useState(false);
  const [link, setLink] = useState('');
  const [linkError, setLinkError] = useState('');
  const reqRef = useRef(0);

  const load = useCallback(async (opts: { query?: string; category: CinemaCategoryId; pageToken?: string; append?: boolean }) => {
    const req = ++reqRef.current;
    setLoading(true);
    setError('');
    const result = await fetchCinemaCatalog(opts);
    if (req !== reqRef.current) return;
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      if (!opts.append) setItems([]);
      if (['youtube_not_configured', 'youtube_quota'].includes(result.code) || /sessão|vinculada/i.test(result.error)) setShowLink(true);
      return;
    }
    setItems((cur) => (opts.append ? [...cur, ...result.items] : result.items));
    setNextPage(result.nextPageToken);
    setSearched(opts.query?.trim() ?? '');
  }, []);

  useEffect(() => { void load({ category: 'filmes' }); }, [load]);

  const pickCategory = (id: CinemaCategoryId) => {
    setCategory(id);
    setQuery('');
    void load({ category: id });
  };
  const search = () => {
    const q = query.trim();
    if (!q) { void load({ category }); return; }
    // Colou um link na busca? Toca direto, sem brigar com o idoso.
    const id = parseYoutubeId(q);
    if (id) { play({ videoId: id, title: 'Vídeo da sala', channel: '', thumbnail: '', durationSec: 0 }); return; }
    void load({ query: q, category });
  };
  const play = (item: CinemaCatalogItem) => {
    if (cinema && cinema.videoId !== item.videoId) { setConfirmSwap(item); return; }
    onPlay({ videoId: item.videoId, title: item.title });
  };
  const playLink = (queue: boolean) => {
    const id = parseYoutubeId(link);
    if (!id) { setLinkError('Esse link não deu certo. Confira se copiou o link inteiro do vídeo.'); return; }
    setLinkError('');
    if (queue) { onQueue({ videoId: id, title: 'Vídeo da sala' }); setLink(''); return; }
    play({ videoId: id, title: 'Vídeo da sala', channel: '', thumbnail: '', durationSec: 0 });
  };
  const queuedIds = new Set((cinema?.queue ?? []).map((v) => v.videoId));

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-3 sm:items-center">
      <div className="flex max-h-[94vh] w-full max-w-md animate-pop-in flex-col overflow-hidden rounded-[24px] bg-panel2 ring-1 ring-paper/15" role="dialog" aria-label="Escolher o filme do Cinema">
        <div className="shrink-0 px-5 pb-3 pt-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <Pet size={44} />
              <div>
                <h3 className="text-xl font-bold text-paper">Escolher o filme</h3>
                <p className="text-sm text-faint">Filmes do YouTube: toque num filme e todo mundo assiste junto.</p>
              </div>
            </div>
            <button onClick={onClose} aria-label="Fechar" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90">
              <Icon name="close" size={20} />
            </button>
          </div>
          <div className="mt-4 flex gap-2">
            <label className="flex min-h-14 flex-1 items-center gap-2 rounded-2xl bg-panel px-4 ring-1 ring-paper/15 focus-within:ring-2 focus-within:ring-brand">
              <Icon name="search" size={20} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') search(); }}
                inputMode="search"
                placeholder="Nome do filme ou música"
                aria-label="Nome do filme ou música"
                className="min-w-0 flex-1 bg-transparent text-base text-paper outline-none placeholder:text-faint/60"
              />
              {query && (
                <button onClick={() => { setQuery(''); void load({ category }); }} aria-label="Limpar busca" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper">
                  <Icon name="close" size={16} />
                </button>
              )}
            </label>
            <button onClick={search} className="min-h-14 shrink-0 rounded-2xl bg-brand px-5 text-base font-bold text-white active:scale-95">Buscar</button>
          </div>
          <div className="mt-3 flex gap-2 overflow-x-auto pb-1" aria-label="Categorias de filmes">
            {CINEMA_CATEGORIES.map((c) => (
              <button
                key={c.id}
                onClick={() => pickCategory(c.id)}
                aria-pressed={category === c.id && !searched}
                className={`min-h-[52px] shrink-0 rounded-full px-4 text-base font-semibold active:scale-95 ${category === c.id && !searched ? 'bg-brand text-white' : 'bg-panel text-paper ring-1 ring-paper/20'}`}
              >
                {c.label}
              </button>
            ))}
          </div>
          {cinema && (
            <div className="mt-3 rounded-2xl bg-panel px-4 py-3 ring-1 ring-paper/10">
              <p className="truncate text-sm font-semibold text-paper">Tocando agora: {cinema.title}</p>
              {cinema.queue.map((v, i) => (
                <div key={`${v.videoId}-${i}`} className="mt-1 flex items-center gap-2">
                  <p className="min-w-0 flex-1 truncate text-sm text-faint">Depois: {i + 1}. {v.title}</p>
                  <button onClick={() => onRemoveQueue(i)} aria-label={`Tirar ${v.title} da lista`} className="min-h-12 shrink-0 px-2 text-sm font-semibold text-mist underline">Tirar</button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
          <p className="sr-only" aria-live="polite">{loading ? 'Procurando filmes' : `${items.length} filmes encontrados`}</p>
          {loading && items.length === 0 && (
            <div aria-hidden="true">
              <p className="mb-3 text-base font-medium text-faint">Procurando filmes para você...</p>
              {[0, 1, 2].map((i) => (
                <div key={i} className="mb-4 animate-pulse rounded-3xl bg-panel p-3">
                  <div className="aspect-video rounded-2xl bg-paper/10" />
                  <div className="mt-3 h-5 w-3/4 rounded bg-paper/10" />
                  <div className="mt-2 h-14 rounded-2xl bg-paper/10" />
                </div>
              ))}
            </div>
          )}
          {error && (
            <div role="alert" className="rounded-3xl bg-panel px-5 py-6 text-center ring-1 ring-paper/10">
              <Pet size={56} />
              <p className="mt-2 text-base font-semibold text-paper">{error}</p>
              <button onClick={() => void load({ query: searched || undefined, category })} className="mt-4 min-h-14 w-full rounded-2xl bg-brand px-5 text-base font-bold text-white active:scale-95">Tentar de novo</button>
            </div>
          )}
          {!loading && !error && items.length === 0 && (
            <div className="rounded-3xl bg-panel px-5 py-6 text-center ring-1 ring-paper/10">
              <Pet size={56} />
              <p className="mt-2 text-base font-semibold text-paper">Não achei filme com esse nome.</p>
              <p className="mt-1 text-sm text-faint">Confira a escrita ou toque numa categoria aqui em cima.</p>
              <button onClick={() => pickCategory('filmes')} className="mt-4 min-h-14 w-full rounded-2xl bg-brand px-5 text-base font-bold text-white active:scale-95">Ver filmes antigos</button>
            </div>
          )}
          {items.map((item) => {
            const isPlaying = cinema?.videoId === item.videoId;
            const isQueued = queuedIds.has(item.videoId);
            return (
              <article key={item.videoId} className="mb-4 overflow-hidden rounded-3xl bg-panel ring-1 ring-paper/10">
                <div className="relative">
                  {item.thumbnail ? (
                    <img src={item.thumbnail} alt="" loading="lazy" className="aspect-video w-full object-cover" />
                  ) : (
                    <div className="flex aspect-video w-full items-center justify-center bg-inkdeep"><Icon name="film" size={44} /></div>
                  )}
                  {item.durationSec > 0 && (
                    <span className="absolute bottom-2 right-2 rounded-lg bg-inkdeep/90 px-2 py-1 text-sm font-bold text-paper">{formatClock(item.durationSec)}</span>
                  )}
                  {isPlaying && <span className="absolute left-2 top-2 rounded-full bg-brand px-3 py-1 text-sm font-bold text-white">Tocando agora</span>}
                </div>
                <div className="p-4">
                  <h4 className="line-clamp-2 text-lg font-bold leading-snug text-paper">{item.title}</h4>
                  {item.channel && <p className="mt-1 truncate text-sm text-faint">{item.channel}</p>}
                  <div className="mt-3 flex gap-2">
                    <button
                      onClick={() => play(item)}
                      disabled={isPlaying}
                      aria-label={`Assistir agora: ${item.title}`}
                      className="flex min-h-14 flex-1 items-center justify-center gap-2 rounded-2xl bg-brand px-3 text-base font-bold text-white active:scale-95 disabled:opacity-40"
                    >
                      <Icon name="play" size={19} /> Assistir agora
                    </button>
                    <button
                      onClick={() => onQueue({ videoId: item.videoId, title: item.title })}
                      disabled={isQueued || isPlaying}
                      aria-label={`Assistir depois: ${item.title}`}
                      className="flex min-h-14 flex-1 items-center justify-center gap-2 rounded-2xl px-3 text-base font-bold text-solargoldsoft ring-2 ring-solargold/50 active:scale-95 disabled:opacity-40"
                    >
                      <Icon name={isQueued ? 'check' : 'plus'} size={19} /> {isQueued ? 'Já está na lista' : 'Assistir depois'}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
          {nextPage && !loading && (
            <button onClick={() => void load({ query: searched || undefined, category, pageToken: nextPage, append: true })} className="min-h-14 w-full rounded-2xl bg-paper/10 text-base font-bold text-paper ring-1 ring-paper/20 active:scale-95">
              Ver mais filmes
            </button>
          )}

          <div className="mt-5 border-t border-paper/10 pt-4">
            <button onClick={() => setShowLink((v) => !v)} aria-expanded={showLink} className="flex min-h-14 w-full items-center justify-between rounded-2xl bg-panel px-4 text-base font-semibold text-paper ring-1 ring-paper/15 active:scale-[0.99]">
              Já tenho o link do vídeo <span aria-hidden="true">{showLink ? '▴' : '▾'}</span>
            </button>
            {showLink && (
              <div className="mt-3">
                <input
                  value={link}
                  onChange={(e) => { setLink(e.target.value); setLinkError(''); }}
                  placeholder="Cole o link aqui"
                  aria-label="Cole o link do vídeo aqui"
                  className="min-h-14 w-full rounded-2xl bg-panel px-4 text-base text-paper outline-none ring-1 ring-paper/15 placeholder:text-faint/60 focus:ring-2 focus:ring-brand"
                />
                {linkError && <p role="alert" className="mt-2 rounded-xl bg-hotrose/15 px-3 py-2 text-sm font-medium text-hotrose ring-1 ring-hotrose/30">{linkError}</p>}
                <div className="mt-3 flex gap-2">
                  <button onClick={() => playLink(false)} className="flex min-h-14 flex-1 items-center justify-center gap-2 rounded-2xl bg-brand px-3 text-base font-bold text-white active:scale-95"><Icon name="play" size={19} /> Assistir agora</button>
                  <button onClick={() => playLink(true)} className="flex min-h-14 flex-1 items-center justify-center gap-2 rounded-2xl px-3 text-base font-bold text-solargoldsoft ring-2 ring-solargold/50 active:scale-95"><Icon name="plus" size={19} /> Assistir depois</button>
                </div>
                <p className="mt-2 text-sm text-faint">O link é aquele endereço do vídeo no YouTube. Se não souber, escolha um filme da lista acima — é mais fácil.</p>
              </div>
            )}
          </div>
        </div>

        {confirmSwap && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-inkdeep/85 p-5">
            <div className="w-full max-w-sm rounded-3xl bg-panel2 p-5 ring-1 ring-paper/20" role="alertdialog" aria-label="Trocar o filme">
              <p className="text-lg font-bold text-paper">Trocar o filme que está passando?</p>
              <p className="mt-2 text-base text-faint">Todo mundo da sala vai passar a assistir “{confirmSwap.title}”.</p>
              <button
                onClick={() => { onPlay({ videoId: confirmSwap.videoId, title: confirmSwap.title }); setConfirmSwap(null); }}
                className="mt-4 min-h-14 w-full rounded-2xl bg-brand text-base font-bold text-white active:scale-95"
              >
                Sim, trocar
              </button>
              <button onClick={() => setConfirmSwap(null)} className="mt-2 min-h-14 w-full rounded-2xl bg-paper/10 text-base font-bold text-paper ring-1 ring-paper/20 active:scale-95">
                Não, manter o atual
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
