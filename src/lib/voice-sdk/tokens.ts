import { getSupabase } from '../supabase';
import { fetchWithTimeout } from '../withTimeout';
import type { Profile } from '../types';
import { loadAccessories } from '../social';

/**
 * Token do LiveKit — o app nunca gera token no navegador.
 *
 * POST /api/livekit-token (função serverless, Fase 0) valida a sessão e a
 * sala e assina o JWT com o segredo que só existe no painel da Vercel.
 * A resposta traz o token E a URL do servidor — o app não precisa da
 * variável VITE_LIVEKIT_URL. Sem token válido, o SDK cai para o PeerJS.
 */

export interface LiveKitToken {
  token: string;
  url: string;
  room: string;
  expiresIn: number;
  /** Token já nasceu podendo publicar (dono/admin/cadeira/sala local). */
  canPublish?: boolean;
}

export type TokenFailureReason = 'not-configured' | 'invalid' | 'unauthorized' | 'blocked' | 'network' | 'error';

export interface TokenResult {
  ok: boolean;
  token?: LiveKitToken;
  reason?: TokenFailureReason;
}

interface TokenCacheEntry {
  token: LiveKitToken;
  fetchedAt: number;
}

const cache = new Map<string, TokenCacheEntry>();

function endpoint(): string {
  // Mesmo origem em produção; em dev, o Vite faz proxy de /api? Não —
  // o endpoint só existe na Vercel. Em dev local sem Vercel, o fetch
  // falha e o SDK cai para o PeerJS (comportamento esperado).
  return '/api/livekit-token';
}

async function supabaseAccessToken(): Promise<string | undefined> {
  try {
    const sb = getSupabase();
    if (!sb) return undefined;
    const { data } = await sb.auth.getSession();
    return data.session?.access_token ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * Busca um token (com cache: reutiliza enquanto faltar mais de 5 min
 * para vencer). Devolve ok:false com o motivo quando não conseguiu —
 * nunca lança exceção.
 */
export async function fetchLiveKitToken(roomCode: string, profile: Profile): Promise<TokenResult> {
  const cacheKey = `${roomCode}:${profile.uid}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < (cached.token.expiresIn - 300) * 1000) {
    return { ok: true, token: cached.token };
  }
  let res: Response;
  try {
    res = await fetchWithTimeout(endpoint(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomCode,
        uid: profile.uid,
        name: profile.name,
        avatarUrl: profile.avatarUrl ?? undefined,
        color: profile.color,
        // Moldura de avatar vestida (loja, migração 015) — vai nos
        // metadados do token para os outros participantes verem na sala.
        frame: loadAccessories().equipped['frame'] ?? undefined,
        accessToken: await supabaseAccessToken(),
      }),
    }, 10000);
  } catch {
    return { ok: false, reason: 'network' };
  }
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    return { ok: false, reason: 'error' };
  }
  const d = data as { ok?: boolean; token?: string; url?: string; room?: string; expiresIn?: number; canPublish?: boolean; reason?: string };
  if (!d.ok || !d.token || !d.url) {
    const reason = d.reason ?? 'error';
    if (reason === 'livekit não configurado no servidor') return { ok: false, reason: 'not-configured' };
    if (reason === 'código da sala ou UID inválido') return { ok: false, reason: 'invalid' };
    if (
      reason === 'sessão inválida' ||
      reason === 'sessão não corresponde a este usuário' ||
      reason === 'UID de administrador exige sessão do Google' ||
      reason === 'não consegui verificar a sessão'
    ) {
      return { ok: false, reason: 'unauthorized' };
    }
    if (reason === 'usuário bloqueado nesta sala' || reason === 'conta suspensa') {
      return { ok: false, reason: 'blocked' };
    }
    return { ok: false, reason: 'error' };
  }
  const token: LiveKitToken = {
    token: d.token,
    url: d.url,
    room: d.room ?? `fallou-${roomCode}`,
    expiresIn: d.expiresIn ?? 3600,
    canPublish: d.canPublish === true,
  };
  cache.set(cacheKey, { token, fetchedAt: Date.now() });
  return { ok: true, token };
}

/**
 * Palco no LiveKit: o token de quem entra como ouvinte nasce sem
 * canPublish (sala conhecida no banco). Ao sentar na cadeira, o cliente
 * pede ao servidor para liberar a publicação — ele confere a cadeira em
 * room_members antes (api/livekit-token, action stage-grant). Ao descer,
 * stage-revoke tira a publicação de quem não é dono/admin.
 * Devolve true só quando o servidor confirmou; false = tentar publicar
 * mesmo assim (servidor antigo/token que já libera) ou tentar de novo
 * (cadeira ainda não visível no banco). Nunca lança exceção.
 */
export async function requestStagePermission(
  roomCode: string,
  profile: Profile,
  grant: boolean,
): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(endpoint(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomCode,
        uid: profile.uid,
        action: grant ? 'stage-grant' : 'stage-revoke',
        accessToken: await supabaseAccessToken(),
      }),
    }, 10000);
    const d = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    return d?.ok === true;
  } catch {
    return false;
  }
}

/** Esquece o token em cache (ao sair da sala). */
export function clearLiveKitToken(roomCode: string): void {
  cache.delete(roomCode);
}
