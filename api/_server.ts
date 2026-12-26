// Helper de servidor compartilhado das rotas api/** (Lote 6).
// Arquivo prefixado com "_" não vira rota na Vercel.
//
// Regras (V01/V05/V21/V30): toda rota que age em nome de alguém
// exige accessToken do Supabase, deriva o ator do perfil vinculado
// à sessão (auth_id + e-mail igual), exige cadastro completo e
// falha FECHADO sem chave de servidor — nunca cai para anon key em
// leitura privilegiada, nunca aceita UID/nome/foto declarados no
// corpo como prova. E-mail confirmado é exigido de staff (UID
// 1–50, painel 1–3); conta comum (UID > 50) já vinculada pelo
// auth_id entra mesmo sem confirmação, igual à regra estreita da
// migração 082/086 (Confirm email desligado na fase de teste) —
// antes a API divergia do banco: vinculava, mas toda rota devolvia
// 401 e o comum não entrava em voz/sala/Cinema.
import type { VercelRequest } from '@vercel/node';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface ActorProfile {
  uid: number;
  email: string | null;
  display_name: string | null;
  avatar_url: string | null;
  avatar_color: string | null;
  equipped_frame: string | null;
  pet_id: string | null;
  registration_complete: boolean | null;
  banned_at: string | null;
  banned_until: string | null;
  panel_revoked_at: string | null;
}

export type ActorResult =
  | { ok: true; actor: ActorProfile; admin: SupabaseClient }
  | { ok: false; status: number; error: string; code: string };

export type SessionResult =
  | { ok: true; authId: string; email: string; admin: SupabaseClient }
  | { ok: false; status: number; error: string; code: string };

/** Token só do cabeçalho Authorization: Bearer (nunca query string). */
export function bearerToken(req: VercelRequest): string {
  return String(req.headers.authorization ?? '')
    .replace(/^Bearer\s+/i, '')
    .trim();
}

/** Cliente privilegiado; null quando o servidor não está configurado. */
export function serviceClient(): SupabaseClient | null {
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Cliente com o JWT do usuário (RPCs que conferem auth.uid()). */
export function userClient(accessToken: string): SupabaseClient | null {
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const anon = process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anon) return null;
  return createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

export function isBanned(p: {
  banned_at: string | null;
  banned_until: string | null;
}): boolean {
  if (!p.banned_at) return false;
  if (!p.banned_until) return true;
  return new Date(p.banned_until).getTime() > Date.now();
}

/**
 * Portão do e-mail confirmado (082/086): staff UID 1–50 só entra
 * confirmado (UID 1 intocável, painel 1–3); comum UID > 50 já
 * vinculado por auth_id + e-mail igual entra sem confirmação na
 * fase de teste. Função pura p/ teste de comportamento.
 */
export function emailConfirmationGateOk(
  uid: number,
  emailConfirmedAt: string | null | undefined,
): boolean {
  if (emailConfirmedAt) return true;
  return Number.isInteger(uid) && uid > 50;
}

/**
 * Deriva o ator da sessão. Erros são terminais (code estável) para o
 * cliente NÃO cair para caminho sem prova (PeerJS/unsigned) em
 * recusa de senha/bloqueio/ban/cadastro (V27).
 */
export async function requireActor(
  accessToken: unknown,
  opts: { allowIncomplete?: boolean; allowBanned?: boolean; expectedUid?: number } = {},
): Promise<ActorResult> {
  const admin = serviceClient();
  if (!admin) {
    return {
      ok: false, status: 503, code: 'server_not_configured',
      error: 'Servidor não configurado para esta ação.',
    };
  }
  if (typeof accessToken !== 'string' || accessToken.length < 20) {
    return {
      ok: false, status: 401, code: 'session_required',
      error: 'Sessão verificada necessária: entre na sua conta.',
    };
  }
  const { data: userData, error: userError } =
    await admin.auth.getUser(accessToken);
  const user = userData?.user;
  // Sem confirmação NÃO barra aqui: quem decide é o perfil vinculado
  // (comum >50 entra, staff 1–50 não) — ver emailConfirmationGateOk.
  if (userError || !user || !user.email) {
    return {
      ok: false, status: 401, code: 'session_invalid',
      error: 'Sessão inválida. Entre na sua conta de novo.',
    };
  }
  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select(
      'uid,email,display_name,avatar_url,avatar_color,equipped_frame,' +
        'pet_id,registration_complete,banned_at,banned_until,' +
        'panel_revoked_at',
    )
    .eq('auth_id', user.id)
    .maybeSingle();
  if (profileError) {
    return {
      ok: false, status: 503, code: 'lookup_failed',
      error: 'Não consegui conferir sua conta agora.',
    };
  }
  if (!profile) {
    return {
      ok: false, status: 403, code: 'profile_not_linked',
      error: 'Conta ainda não vinculada a um perfil do Fallou.',
    };
  }
  const actor = profile as unknown as ActorProfile;
  if (
    (actor.email ?? '').trim().toLowerCase() !==
    user.email.trim().toLowerCase()
  ) {
    return {
      ok: false, status: 403, code: 'email_mismatch',
      error: 'E-mail da sessão não bate com o do perfil.',
    };
  }
  if (!emailConfirmationGateOk(actor.uid, user.email_confirmed_at)) {
    return {
      ok: false, status: 401, code: 'email_unconfirmed_staff',
      error: 'Conta da equipe precisa de e-mail confirmado para entrar.',
    };
  }
  if (opts.expectedUid !== undefined && actor.uid !== opts.expectedUid) {
    return {
      ok: false, status: 403, code: 'uid_mismatch',
      error: 'A sessão não pertence à conta indicada.',
    };
  }
  if (!opts.allowIncomplete && actor.uid !== 1 && !actor.registration_complete) {
    return {
      ok: false, status: 403, code: 'registration_incomplete',
      error: 'Complete seu cadastro para usar o Fallou.',
    };
  }
  if (!opts.allowBanned && actor.uid !== 1 && isBanned(actor)) {
    return {
      ok: false, status: 403, code: 'banned',
      error: 'Conta suspensa.',
    };
  }
  return { ok: true, actor, admin };
}

/**
 * Sessão com e-mail confirmado, SEM exigir perfil vinculado nem
 * cadastro completo. Uso único: foto de cadastro (B1) — quem ainda
 * não tem perfil precisa subir a foto obrigatória para completar.
 * A cota/pasta/finalidade são travadas no banco
 * (upload_sign_reserve, migração 066); isto não abre upload geral.
 */
export async function requireConfirmedSession(
  accessToken: unknown,
): Promise<SessionResult> {
  const admin = serviceClient();
  if (!admin) {
    return {
      ok: false, status: 503, code: 'server_not_configured',
      error: 'Servidor não configurado para esta ação.',
    };
  }
  if (typeof accessToken !== 'string' || accessToken.length < 20) {
    return {
      ok: false, status: 401, code: 'session_required',
      error: 'Sessão verificada necessária: entre na sua conta.',
    };
  }
  const { data: userData, error: userError } =
    await admin.auth.getUser(accessToken);
  const user = userData?.user;
  if (userError || !user || !user.email || !user.email_confirmed_at) {
    return {
      ok: false, status: 401, code: 'session_invalid',
      error: 'Sessão inválida ou e-mail não confirmado.',
    };
  }
  return { ok: true, authId: user.id, email: user.email, admin };
}

/** IP da plataforma; x-forwarded-for só como último recurso. */
export function clientIp(req: VercelRequest): string {
  const real = req.headers['x-real-ip'];
  if (typeof real === 'string' && real.trim()) return real.trim();
  const forwarded = req.headers['x-forwarded-for'];
  const first = Array.isArray(forwarded)
    ? forwarded[0]
    : (forwarded ?? '').split(',')[0];
  return (first ?? '').trim() || req.socket?.remoteAddress || 'unknown';
}

const hits = new Map<string, number[]>();

/** Rate limit em memória: camada extra, nunca a única defesa. */
export function rateLimited(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  if (hits.size > 10000) {
    for (const [k, times] of hits) {
      if (times.every((t) => now - t >= windowMs)) hits.delete(k);
    }
  }
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    return true;
  }
  recent.push(now);
  hits.set(key, recent);
  return false;
}

/** Foto segura: HTTPS, provedor de imagem do app ou Google, sem SVG. */
export function safeImageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 500) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  const cloud = process.env.CLOUDINARY_CLOUD_NAME;
  const cloudinaryOk =
    url.hostname === 'res.cloudinary.com' &&
    url.pathname.includes('/image/upload/') &&
    (!cloud || url.pathname.startsWith(`/${cloud}/`));
  const googleOk = url.hostname.endsWith('.googleusercontent.com');
  if (!cloudinaryOk && !googleOk) return null;
  if (/\.svg($|\?)/i.test(url.pathname)) return null;
  if (url.pathname.split('/').includes('fetch')) return null;
  return raw;
}
