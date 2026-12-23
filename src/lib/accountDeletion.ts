/**
 * Regras puras da exclusão de conta em duas etapas (criador B,
 * bloqueadores corrigidos).
 * Sem rede nem storage: testável direto (tests/exclusao-conta-b).
 *
 * Etapa 1 — solicitar: folha explica o que some e oferece baixar os
 *   dados (JSON) antes.
 * Etapa 2 — confirmar identidade: a prova (senha ou código no
 *   e-mail) é conferida NO SERVIDOR (api/delete-account chama
 *   signInWithPassword/verifyOtp ele mesmo e exige que o usuário
 *   provado seja o mesmo da sessão). Token "fresco" NÃO é prova:
 *   refresh de sessão emite token novo sem senha — por isso o iat
 *   saiu do caminho. E a RPC delete_my_account_v2 só é executável
 *   por service_role: cliente nenhum chama direto e pula a API.
 * Mídia/Auth que falham vão para fila com retry (ponte 098 +
 *   api/delete-account-worker), nunca somem em silêncio.
 */

/** Motivo do bloqueio da exclusão, ou null se a conta pode se excluir. */
export function accountDeletionBlockReason(uid: string): string | null {
  const n = Number(uid);
  if (n === 1) {
    return 'A conta do dono (UID 1) não pode ser excluída por aqui, para você não se apagar sem querer. Se um dia precisar mesmo, fale com o suporte.';
  }
  if (Number.isInteger(n) && n >= 2 && n <= 50) {
    return 'Contas administrativas (UID 1 a 50) não podem ser excluídas pelo aplicativo. Peça ao dono do app ou ao suporte.';
  }
  if (!Number.isInteger(n) || n <= 0) {
    return 'Conta inválida para exclusão. Fale com o suporte.';
  }
  return null;
}

export type ReauthMethod = 'password' | 'email-code';

/** Senha para conta de e-mail/senha; código no e-mail para Google. */
export function reauthMethodFor(provider: string | null | undefined): ReauthMethod {
  return provider === 'google' ? 'email-code' : 'password';
}

/** Prova de identidade enviada ao servidor conferir (nunca guardada). */
export type DeletionProof =
  | { password: string }
  | { emailCode: string };

export function deletionProofOk(proof: unknown): proof is DeletionProof {
  if (!proof || typeof proof !== 'object') return false;
  const p = proof as Record<string, unknown>;
  const hasPassword = typeof p.password === 'string' && p.password.length > 0;
  const hasCode =
    typeof p.emailCode === 'string' && /^[0-9]{6,10}$/.test(p.emailCode.trim());
  // Exatamente uma prova: nem zero, nem as duas.
  return hasPassword !== hasCode;
}

/** Fila de retry (mídia/Auth): teto de tentativas e espera crescente. */
export const DELETION_QUEUE_MAX_ATTEMPTS = 12;

export function deletionRetryDelayMs(attempts: number): number {
  const n = Number.isInteger(attempts) && attempts > 0 ? attempts : 1;
  // 1, 2, 4, 8... minutos, teto de 6 horas entre tentativas.
  return Math.min(2 ** (n - 1), 360) * 60_000;
}

export interface CloudinaryRef {
  publicId: string;
  resourceType: 'image' | 'video' | 'raw';
}

/**
 * Extrai public_id + tipo de uma URL do Cloudinary ou do marcador
 * `public_id:<id>` que a RPC devolve (upload_signatures). Qualquer
 * outra coisa retorna null — o servidor nunca destrói mídia de
 * outro host nem aceita caminho arbitrário.
 */
export function cloudinaryRef(raw: string, expectedCloud?: string): CloudinaryRef | null {
  if (typeof raw !== 'string' || !raw) return null;
  if (raw.startsWith('public_id:')) {
    const id = raw.slice('public_id:'.length).trim();
    return id && !id.includes('..') ? { publicId: id, resourceType: 'image' } : null;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.hostname !== 'res.cloudinary.com') return null;
  if (expectedCloud && url.pathname.split('/').filter(Boolean)[0] !== expectedCloud) {
    return null;
  }
  // /<cloud>/<image|video|raw>/upload/[transformações/][v123/]<public_id>.<ext>
  let parts: string[];
  try {
    parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  const uploadAt = parts.indexOf('upload');
  if (uploadAt < 2) return null;
  const type = parts[uploadAt - 1];
  if (type !== 'image' && type !== 'video' && type !== 'raw') return null;
  let rest = parts.slice(uploadAt + 1);
  // Descarta transformações (contêm vírgula ou prefixo conhecido) e versão.
  rest = rest.filter(
    (p) => !/^v\d+$/.test(p) && !p.includes(',') && !/^(w|h|c|f|q|g|e|r|ar|dpr)_/.test(p),
  );
  if (rest.length === 0) return null;
  const joined = rest.join('/').replace(/\.[a-z0-9]{2,5}$/i, '');
  if (!joined || joined.includes('..')) return null;
  return { publicId: joined, resourceType: type };
}
