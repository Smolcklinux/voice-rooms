import { getSupabase } from './supabase';

/** Catálogo do Cinema: busca no servidor (api/_youtube via api/rooms), nunca
 *  chave do YouTube no aparelho e nunca sair do app para copiar link. */
export interface CinemaCatalogItem {
  videoId: string;
  title: string;
  channel: string;
  thumbnail: string;
  durationSec: number;
}

export const CINEMA_CATEGORIES = [
  { id: 'filmes', label: 'Filmes antigos' },
  { id: 'drama', label: 'Drama' },
  { id: 'louvores', label: 'Louvores' },
  { id: 'natureza', label: 'Natureza' },
  { id: 'comedia', label: 'Comédia' },
  { id: 'acao', label: 'Ação' },
  { id: 'romance', label: 'Romance' },
  { id: 'familia', label: 'Família' },
  { id: 'musica', label: 'Música' },
] as const;
export type CinemaCategoryId = (typeof CINEMA_CATEGORIES)[number]['id'];

export type CinemaCatalogResult =
  | { ok: true; items: CinemaCatalogItem[]; nextPageToken: string }
  | { ok: false; code: string; error: string };

export async function fetchCinemaCatalog(opts: {
  query?: string;
  category?: CinemaCategoryId;
  pageToken?: string;
}): Promise<CinemaCatalogResult> {
  try {
    const sb = getSupabase();
    const session = sb ? await sb.auth.getSession() : null;
    const accessToken = session?.data.session?.access_token;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 12_000);
    try {
      const res = await fetch('/api/rooms?action=youtube-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken, query: opts.query ?? '', category: opts.category ?? 'filmes', pageToken: opts.pageToken ?? '' }),
        signal: ctrl.signal,
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean; code?: string; error?: string;
        items?: CinemaCatalogItem[]; nextPageToken?: string;
      } | null;
      if (!res.ok || !data?.ok) {
        return { ok: false, code: data?.code ?? 'youtube_failed', error: data?.error ?? 'Não consegui abrir o catálogo agora.' };
      }
      return { ok: true, items: Array.isArray(data.items) ? data.items : [], nextPageToken: data.nextPageToken ?? '' };
    } finally {
      window.clearTimeout(timer);
    }
  } catch {
    return { ok: false, code: 'network', error: 'Sem conexão com o catálogo agora. Tente de novo ou cole o link.' };
  }
}
