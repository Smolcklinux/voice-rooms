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

/**
 * Mensagem por código, texto FIXO nosso: o `error` que vem do
 * servidor NUNCA é exibido cru — se um dia o upstream/servidor
 * ecoar detalhe interno ou a chave, ela não chega à tela/log.
 */
const SAFE_ERRORS: Record<string, string> = {
  youtube_not_configured:
    'O catálogo ainda não foi ligado no servidor. Por enquanto, cole o link do vídeo.',
  youtube_quota:
    'O catálogo atingiu o limite de buscas de hoje. Cole o link do vídeo por enquanto.',
  youtube_failed:
    'Não consegui buscar no YouTube agora. Tente de novo ou cole o link.',
  rate_limited: 'Muitas buscas seguidas. Espere um minutinho.',
  session_required: 'Sua sessão expirou. Entre na sua conta de novo.',
  session_invalid: 'Sua sessão expirou. Entre na sua conta de novo.',
  profile_not_linked:
    'Sua conta ainda não está vinculada a um perfil do Fallou. Cole o link do vídeo por enquanto.',
  email_mismatch:
    'O e-mail da sessão não bate com o do perfil. Cole o link do vídeo por enquanto.',
  registration_incomplete: 'Complete seu cadastro para usar o Cinema.',
  banned: 'Conta suspensa.',
  network: 'Sem conexão com o catálogo agora. Tente de novo ou cole o link.',
};

export function safeCatalogError(code: unknown): { code: string; error: string } {
  const safeCode =
    typeof code === 'string' && code in SAFE_ERRORS ? code : 'youtube_failed';
  return { code: safeCode, error: SAFE_ERRORS[safeCode] };
}

function safeItem(raw: unknown): CinemaCatalogItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const it = raw as Record<string, unknown>;
  const videoId = typeof it.videoId === 'string' ? it.videoId : '';
  const title =
    typeof it.title === 'string'
      ? it.title.replace(/\s+/g, ' ').trim().slice(0, 120)
      : '';
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(videoId) || !title) return null;
  let thumbnail = '';
  if (typeof it.thumbnail === 'string' && it.thumbnail.length <= 500) {
    try {
      const url = new URL(it.thumbnail);
      if (url.protocol === 'https:' && url.hostname === 'i.ytimg.com') {
        thumbnail = it.thumbnail;
      }
    } catch {
      thumbnail = '';
    }
  }
  const duration = Number(it.durationSec);
  return {
    videoId,
    title,
    channel:
      typeof it.channel === 'string'
        ? it.channel.replace(/\s+/g, ' ').trim().slice(0, 60)
        : '',
    thumbnail,
    durationSec:
      Number.isFinite(duration) && duration > 0
        ? Math.min(Math.floor(duration), 24 * 3600)
        : 0,
  };
}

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
        items?: unknown; nextPageToken?: string;
      } | null;
      if (!res.ok || !data?.ok) {
        return { ok: false, ...safeCatalogError(data?.code) };
      }
      const items = (Array.isArray(data.items) ? data.items : [])
        .map(safeItem)
        .filter((it): it is CinemaCatalogItem => it !== null);
      const nextPageToken =
        typeof data.nextPageToken === 'string' &&
        /^[A-Za-z0-9_-]{1,64}$/.test(data.nextPageToken)
          ? data.nextPageToken
          : '';
      return { ok: true, items, nextPageToken };
    } finally {
      window.clearTimeout(timer);
    }
  } catch {
    return { ok: false, ...safeCatalogError('network') };
  }
}
