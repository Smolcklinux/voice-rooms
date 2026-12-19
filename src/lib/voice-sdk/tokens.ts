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

export type TokenFailureReason =
  | 'not-configured'
  | 'invalid'
  | 'unauthorized'
  | 'blocked'
  | 'incomplete'
  | 'password-required'
  | 'network'
  | 'error';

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
    let { data } = await sb.auth.getSession();
    // Sessão vencida/ausente ganha UMA tentativa de refresh antes
    // de mandar token morto (mesmo padrão do vínculo em auth.ts):
    // sem isso o servidor recusava session_invalid e a tela
    // mandava relogar sem necessidade.
    if (!data.session || (data.session.expires_at ?? 0) * 1000 <= Date.now() + 30_000) {
      const refreshed = await sb.auth.refreshSession().catch(() => null);
      if (refreshed?.data.session) data = refreshed.data;
    }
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
  // Cache curto (máx. 10 min, V09): reentrar/reconectar depois disso
  // pede token novo e o servidor reconfere senha, bloqueio e ban —
  // token velho não atravessa troca de senha/expulsão por ~55 min.
  const cacheTtlMs = Math.min(Math.max(0, cached?.token.expiresIn ?? 0) - 300, 600) * 1000;
  if (cached && cacheTtlMs > 0 && Date.now() - cached.fetchedAt < cacheTtlMs) {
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
  const d = data as { ok?: boolean; token?: string; url?: string; room?: string; expiresIn?: number; canPublish?: boolean; reason?: string; code?: string; terminal?: boolean };
  if (!d.ok || !d.token || !d.url) {
    const reason = d.reason ?? 'error';
    // Servidor novo responde código estável (api/livekit-token):
    // mapear pelo código, não pelo texto — texto mudou e a recusa
    // terminal virava falha transitória com aviso na tela.
    const code = d.code ?? '';
    if (code === 'livekit_not_configured' || reason === 'livekit não configurado no servidor') return { ok: false, reason: 'not-configured' };
    // Servidor sem chave de serviço: autorização nem aconteceu —
    // terminal, nunca PeerJS pulando senha/ban (validador 2026-12-17).
    if (code === 'server_not_configured') { cache.delete(cacheKey); return { ok: false, reason: 'blocked' }; }
    if (code === 'password_required') { cache.delete(cacheKey); return { ok: false, reason: 'password-required' }; }
    if (['room_blacklisted','blocked_by_owner','room_banned','private_room','banned'].includes(code)) { cache.delete(cacheKey); return { ok: false, reason: 'blocked' }; }
    if (code.startsWith('session_') || code === 'uid_mismatch') return { ok: false, reason: 'unauthorized' };
    // Vínculo auth_id/e-mail (api/_server requireActor): relogin é
    // o caminho, então cai no texto de sessão — antes caía em
    // 'blocked' pelo terminal:true e o texto culpava a sessão do
    // mesmo jeito, sem distinguir nada.
    if (code === 'profile_not_linked' || code === 'email_mismatch') return { ok: false, reason: 'unauthorized' };
    if (code === 'registration_incomplete') { cache.delete(cacheKey); return { ok: false, reason: 'incomplete' }; }
    // Erro de leitura no servidor: terminal (nunca PeerJS pulando
    // senha/ban), mas NÃO é sessão expirada nem sala inexistente.
    if (code === 'lookup_failed') { cache.delete(cacheKey); return { ok: false, reason: 'blocked' }; }
    if (code === 'room_invalid' || code === 'room_not_found') return { ok: false, reason: 'invalid' };
    if (res.status === 401) return { ok: false, reason: 'unauthorized' };
    if (res.status === 404) return { ok: false, reason: 'invalid' };
    if (d.terminal === true) { cache.delete(cacheKey); return { ok: false, reason: 'blocked' }; }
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
      cache.delete(cacheKey);
      return { ok: false, reason: 'blocked' };
    }
    // Recusa de senha é TERMINAL (V27): nunca vira erro transitório
    // nem fallback PeerJS — sala com senha sem passe não abre voz.
    if (reason === 'sala protegida por senha' || (res.status === 403 && /senha/.test(reason))) {
      cache.delete(cacheKey);
      return { ok: false, reason: 'password-required' };
    }
    // Qualquer outro 403 também é recusa do servidor, não falha
    // transitória: cair para PeerJS furaria a decisão dele.
    if (res.status === 403) {
      cache.delete(cacheKey);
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
    }, 4000);
    const d = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    return d?.ok === true;
  } catch {
    return false;
  }
}

/** Esquece o token em cache (ao sair da sala). A chave do cache é
 * `sala:uid` — apagar só `sala` nunca limpava nada (V09): apaga
 * todas as entradas da sala, de qualquer UID neste aparelho. */
export function clearLiveKitToken(roomCode: string): void {
  const prefix = `${roomCode}:`;
  for (const key of [...cache.keys()]) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
}
