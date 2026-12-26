import { getSupabase } from '../supabase';
import { fetchWithTimeout, withTimeout } from '../withTimeout';
import type { Profile } from '../types';
import { loadAccessories } from '../social';
import { KEYS, store } from '../store';
import {
  VOICE_REPAIRABLE_CODES,
  identityPreflight,
  voiceReasonForCode,
  type VoiceTokenReason,
} from '../voiceIdentity';

/**
 * Token do LiveKit — o app nunca gera token no navegador.
 *
 * POST /api/livekit-token (função serverless, Fase 0) valida a sessão e a
 * sala e assina o JWT com o segredo que só existe no painel da Vercel.
 * A resposta traz o token E a URL do servidor — o app não precisa da
 * variável VITE_LIVEKIT_URL. Sem token válido, não há voz: o SDK
 * mostra a causa ou reconecta — não existe caminho sem token.
 */

export interface LiveKitToken {
  token: string;
  url: string;
  room: string;
  expiresIn: number;
  /** Token já nasceu podendo publicar (dono/admin/cadeira/sala local). */
  canPublish?: boolean;
}

export type TokenFailureReason = VoiceTokenReason;

export interface TokenResult {
  ok: boolean;
  token?: LiveKitToken;
  reason?: TokenFailureReason;
  /** Código estável do servidor (room_not_found, uid_mismatch…). */
  code?: string;
  /** Motivo já escrito pelo servidor, quando houver. */
  detail?: string;
}

interface TokenCacheEntry {
  token: LiveKitToken;
  fetchedAt: number;
}

const cache = new Map<string, TokenCacheEntry>();

function endpoint(): string {
  // Mesmo origem em produção; em dev, o Vite faz proxy de /api? Não —
  // o endpoint só existe na Vercel. Em dev local sem Vercel, o fetch
  // falha e a voz mostra erro/reconecta (sem caminho alternativo).
  return '/api/livekit-token';
}

interface SessionInfo {
  accessToken?: string;
  email?: string;
}

/**
 * Sessão Supabase atual, com UMA tentativa de refresh quando ela
 * falta ou já venceu: token vencido no aparelho era um caminho
 * para "sessão expirou" sem a sessão ter morrido de verdade.
 */
async function currentSession(refreshOnce: boolean): Promise<SessionInfo> {
  const sb = getSupabase();
  if (!sb) return {};
  try {
    let { data } = await sb.auth.getSession();
    const expiresAt = data.session?.expires_at ?? 0;
    if (
      refreshOnce &&
      (!data.session || expiresAt * 1000 <= Date.now() + 30_000)
    ) {
      const refreshed = await sb.auth.refreshSession().catch(() => null);
      if (refreshed?.data.session) data = refreshed.data;
    }
    return {
      accessToken: data.session?.access_token ?? undefined,
      email: data.session?.user?.email?.trim().toLowerCase() || undefined,
    };
  } catch {
    return {};
  }
}

/**
 * Preflight de identidade ao entrar na sala: sessão de outro
 * e-mail para SEM vincular (nunca mistura contas); mesmo e-mail
 * chama link_my_auth_id AGUARDADO antes do token. Falha do link
 * não bloqueia sozinha: o servidor também repara com prova
 * forte no requireActor — quem decide é o código do token.
 */
async function repairLinkBeforeToken(
  profile: Profile,
): Promise<{ blocked?: TokenResult; session: SessionInfo }> {
  // F4: reparo com teto curto — Supabase pendurado não pendura a voz
  // sem erro nem reconexão. Estourou, segue para o token (o servidor
  // também repara/confere e responde a causa honesta).
  const session = await withTimeout(currentSession(true), 3000).catch(
    () => null,
  );
  // R1 (fiscal 24/12): timeout da PRIMEIRA sessão (vencida + refresh
  // lento em rede ruim) é falha transitória, não "sem sessão":
  // seguir sem accessToken fazia o servidor responder 401
  // session_required terminal e a voz morria pedindo Google em vez
  // de reconectar. 'network' entra no backoff e tenta de novo.
  // (O timeout do RPC abaixo seguir para o token está certo: a
  // sessão vai junto e o servidor repara/confere.)
  if (session === null) {
    return {
      session: {},
      blocked: { ok: false, reason: 'network', code: 'session_timeout' },
    };
  }
  if (!getSupabase()) return { session };
  // E-mail da conta local (perfil pode vir sem e-mail em conta
  // antiga): é ele que confere com a sessão antes de vincular.
  const accountEmail =
    profile.email ||
    store
      .getJson<{ uid: string; email?: string }[]>(KEYS.accounts, [])
      .find((a) => a.uid === profile.uid)?.email;
  const preflight = identityPreflight({
    uid: profile.uid,
    accountEmail,
    sessionEmail: session.email,
  });
  if (preflight.kind === 'no-session') {
    return {
      session,
      blocked: { ok: false, reason: 'session-required', code: 'session_required' },
    };
  }
  if (preflight.kind === 'email-mismatch') {
    return {
      session,
      blocked: { ok: false, reason: 'email-mismatch', code: 'email_mismatch' },
    };
  }
  try {
    const sb = getSupabase();
    if (sb) {
      await withTimeout(
        Promise.resolve(sb.rpc('link_my_auth_id', { p_uid: Number(profile.uid) })),
        3000,
      );
    }
  } catch { /* timeout/falha: servidor repara/confere no token */ }
  return {
    session: await withTimeout(currentSession(false), 3000).catch(
      () => session,
    ),
  };
}

async function requestToken(
  roomCode: string,
  profile: Profile,
  accessToken: string | undefined,
): Promise<TokenResult> {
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
        accessToken,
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
  const d = data as {
    ok?: boolean; token?: string; url?: string; room?: string;
    expiresIn?: number; canPublish?: boolean; reason?: string;
    code?: string; terminal?: boolean;
  };
  if (!d.ok || !d.token || !d.url) {
    // Código estável do servidor manda no motivo — sala
    // inexistente, sessão, vínculo e bloqueio NÃO colapsam mais
    // na mesma frase (relato Gabriel, 2026-12-18).
    const code = d.code ?? '';
    const reason = voiceReasonForCode(code, res.status, d.terminal === true);
    return { ok: false, reason, code: code || undefined, detail: d.reason };
  }
  return {
    ok: true,
    token: {
      token: d.token,
      url: d.url,
      room: d.room ?? `fallou-${roomCode}`,
      expiresIn: d.expiresIn ?? 3600,
      canPublish: d.canPublish === true,
    },
  };
}

/**
 * Busca um token (com cache: reutiliza enquanto faltar mais de 5 min
 * para vencer). Devolve ok:false com o motivo quando não conseguiu —
 * nunca lança exceção. Recusa reparável de vínculo ganha UMA
 * tentativa de reparo (refresh + link aguardado) e UM retry;
 * recusa terminal (senha/ban/bloqueio/sala inexistente) nunca
 * vira caminho alternativo sem identidade.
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
  const preflight = await repairLinkBeforeToken(profile);
  if (preflight.blocked) {
    cache.delete(cacheKey);
    return preflight.blocked;
  }
  let result = await requestToken(
    roomCode, profile, preflight.session.accessToken,
  );
  if (
    !result.ok &&
    result.code &&
    VOICE_REPAIRABLE_CODES.has(result.code)
  ) {
    const repaired = await repairLinkBeforeToken(profile);
    if (!repaired.blocked) {
      result = await requestToken(
        roomCode, profile, repaired.session.accessToken,
      );
    } else if (repaired.blocked.reason !== 'session-required') {
      result = repaired.blocked;
    }
  }
  if (!result.ok || !result.token) {
    if (result.reason !== 'network' && result.reason !== 'error') {
      cache.delete(cacheKey);
    }
    return result;
  }
  cache.set(cacheKey, { token: result.token, fetchedAt: Date.now() });
  return result;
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
        accessToken: (await currentSession(false)).accessToken,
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
