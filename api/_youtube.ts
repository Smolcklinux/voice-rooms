import type { VercelRequest, VercelResponse } from '@vercel/node';
import { bearerToken, clientIp, rateLimited, requireActor } from './_server.js';

/**
 * Catálogo/busca do Cinema dentro do Fallou (pedido Gabriel 2026-12-22):
 * idoso não precisa sair, copiar link e voltar — toca no filme e toca.
 *
 * YouTube Data API v3 OFICIAL, chave SÓ no servidor
 * (YOUTUBE_API_KEY na Vercel, nunca no cliente). Regra atual:
 * search.list tem bucket próprio de 100 chamadas/dia no projeto —
 * por isso cache longo por categoria (6h), busca digitada 1h, teto
 * por usuário/IP e trava diária própria em 80 buscas. Sem chave:
 * erro honesto `youtube_not_configured` e o
 * cliente mantém a opção de colar link — nunca scraping do YouTube.
 *
 * Só vídeo incorporável: videoEmbeddable + videoSyndicated na busca e
 * conferência status.embeddable/privacyStatus no videos.list.
 */

export const CINEMA_CATEGORIES = {
  filmes: { label: 'Filmes antigos', query: 'filme antigo completo dublado', long: true },
  drama: { label: 'Drama', query: 'filme de drama completo dublado', long: true },
  louvores: { label: 'Louvores', query: 'louvores antigos completos', long: false },
  natureza: { label: 'Natureza', query: 'documentário natureza completo dublado', long: true },
  comedia: { label: 'Comédia', query: 'filme de comédia completo dublado', long: true },
  acao: { label: 'Ação', query: 'filme de ação completo dublado', long: true },
  romance: { label: 'Romance', query: 'filme de romance completo dublado', long: true },
  familia: { label: 'Família', query: 'desenho animado filme completo dublado português', long: true },
  musica: { label: 'Música', query: 'show completo música brasileira ao vivo', long: false },
} as const;
export type CinemaCategory = keyof typeof CINEMA_CATEGORIES;

/** Duração ISO 8601 do YouTube (PT1H2M3S) -> segundos. */
export function parseYoutubeDuration(iso: unknown): number {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(String(iso ?? ''));
  if (!m) return 0;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

export interface CinemaCatalogItem {
  videoId: string;
  title: string;
  channel: string;
  thumbnail: string;
  durationSec: number;
}

interface CacheEntry { at: number; items: CinemaCatalogItem[]; nextPageToken: string }
const cache = new Map<string, CacheEntry>();
const CACHE_MAX_ENTRIES = 200; // teto: busca digitada não estoura memória da função
const CACHE_CATEGORY_MS = 6 * 3600_000;
const CACHE_QUERY_MS = 3600_000;
const DAILY_SEARCH_BUDGET = 80;
let searchDay = '';
let searchesToday = 0;

function cleanText(v: unknown, max: number): string {
  return String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

export async function youtubeSearchHandler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'Método não permitido' }); return; }
  if (rateLimited(`yt-cinema-ip:${clientIp(req)}`, 40, 60_000)) {
    res.status(429).json({ ok: false, code: 'rate_limited', error: 'Muitas buscas seguidas. Espere um minutinho.' });
    return;
  }
  const body = (req.body ?? {}) as { accessToken?: unknown; query?: unknown; category?: unknown; pageToken?: unknown };
  const auth = await requireActor(body.accessToken ?? bearerToken(req));
  if (!auth.ok) { res.status(auth.status).json({ ok: false, code: auth.code, error: auth.error }); return; }
  if (rateLimited(`yt-cinema-uid:${auth.actor.uid}`, 15, 3600_000)) {
    res.status(429).json({ ok: false, code: 'rate_limited', error: 'Muitas buscas seguidas. Espere um minutinho.' });
    return;
  }

  const category = (typeof body.category === 'string' && body.category in CINEMA_CATEGORIES
    ? body.category : 'filmes') as CinemaCategory;
  const typed = cleanText(body.query, 80);
  const query = typed || CINEMA_CATEGORIES[category].query;
  const pageToken = typeof body.pageToken === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(body.pageToken)
    ? body.pageToken : '';
  const cacheKey = `${typed ? 'q' : category}:${query.toLowerCase()}:${pageToken}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < (typed ? CACHE_QUERY_MS : CACHE_CATEGORY_MS)) {
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.status(200).json({ ok: true, cached: true, items: hit.items, nextPageToken: hit.nextPageToken });
    return;
  }

  const today = new Date().toISOString().slice(0, 10);
  if (searchDay !== today) { searchDay = today; searchesToday = 0; }
  if (searchesToday >= DAILY_SEARCH_BUDGET) {
    res.status(429).json({ ok: false, code: 'youtube_quota', error: 'O catálogo atingiu o limite de buscas de hoje. Cole o link do vídeo por enquanto.' });
    return;
  }
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) {
    res.status(503).json({
      ok: false, code: 'youtube_not_configured',
      error: 'O catálogo ainda não foi ligado no servidor. Por enquanto, cole o link do vídeo.',
    });
    return;
  }

  try {
    const search = new URL('https://www.googleapis.com/youtube/v3/search');
    search.searchParams.set('part', 'snippet');
    search.searchParams.set('type', 'video');
    search.searchParams.set('q', query);
    search.searchParams.set('maxResults', '12');
    search.searchParams.set('regionCode', 'BR');
    search.searchParams.set('relevanceLanguage', 'pt');
    search.searchParams.set('safeSearch', 'moderate');
    search.searchParams.set('videoEmbeddable', 'true');
    search.searchParams.set('videoSyndicated', 'true');
    if (!typed && CINEMA_CATEGORIES[category].long) search.searchParams.set('videoDuration', 'long');
    if (pageToken) search.searchParams.set('pageToken', pageToken);
    search.searchParams.set('key', key);
    searchesToday += 1;
    const sRes = await fetch(search, { signal: AbortSignal.timeout(8000) });
    const sData = (await sRes.json().catch(() => null)) as {
      items?: { id?: { videoId?: string }; snippet?: { title?: string; channelTitle?: string; thumbnails?: { medium?: { url?: string }; default?: { url?: string } } } }[];
      nextPageToken?: string;
      error?: { errors?: { reason?: string }[] };
    } | null;
    if (!sRes.ok || !sData) {
      const reason = sData?.error?.errors?.[0]?.reason ?? '';
      const quota = reason === 'quotaExceeded' || reason === 'dailyLimitExceeded';
      res.status(quota ? 429 : 502).json({
        ok: false, code: quota ? 'youtube_quota' : 'youtube_failed',
        error: quota
          ? 'O catálogo atingiu o limite de buscas de hoje. Cole o link do vídeo por enquanto.'
          : 'Não consegui buscar no YouTube agora. Tente de novo ou cole o link.',
      });
      return;
    }
    const found = (sData.items ?? [])
      .map((it) => ({
        videoId: String(it.id?.videoId ?? ''),
        title: cleanText(it.snippet?.title, 120),
        channel: cleanText(it.snippet?.channelTitle, 60),
        thumbnail: String(it.snippet?.thumbnails?.medium?.url ?? it.snippet?.thumbnails?.default?.url ?? ''),
      }))
      .filter((it) => /^[A-Za-z0-9_-]{6,20}$/.test(it.videoId) && it.title);
    if (found.length === 0) {
      res.status(200).json({ ok: true, items: [], nextPageToken: '' });
      return;
    }
    // Duração + incorporável de verdade (search já filtra, isto confirma).
    const videos = new URL('https://www.googleapis.com/youtube/v3/videos');
    videos.searchParams.set('part', 'contentDetails,status');
    videos.searchParams.set('id', found.map((f) => f.videoId).join(','));
    videos.searchParams.set('key', key);
    const vRes = await fetch(videos, { signal: AbortSignal.timeout(8000) });
    const vData = (await vRes.json().catch(() => null)) as {
      items?: { id?: string; contentDetails?: { duration?: string }; status?: { embeddable?: boolean; privacyStatus?: string } }[];
    } | null;
    const meta = new Map((vData?.items ?? []).map((v) => [String(v.id ?? ''), v]));
    const items: CinemaCatalogItem[] = found
      .filter((f) => {
        const m = meta.get(f.videoId);
        return !m || (m.status?.embeddable !== false && m.status?.privacyStatus !== 'private');
      })
      .map((f) => ({ ...f, durationSec: parseYoutubeDuration(meta.get(f.videoId)?.contentDetails?.duration) }));
    const nextPageToken = cleanText(sData.nextPageToken, 64);
    if (cache.size > 200) cache.clear();
    if (cache.size >= CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
    cache.set(cacheKey, { at: Date.now(), items, nextPageToken });
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.status(200).json({ ok: true, items, nextPageToken });
  } catch {
    res.status(502).json({ ok: false, code: 'youtube_failed', error: 'Não consegui buscar no YouTube agora. Tente de novo ou cole o link.' });
  }
}
