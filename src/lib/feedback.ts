import { getSupabase } from './supabase';

/**
 * Perguntas, feedback e sugestões (Gabriel, 2026-12-17).
 *
 * O usuário envia para uma fila no servidor. Só o painel completo
 * (UID 1–3, sessão verificada) lê a fila. O WhatsApp pessoal do
 * Gabriel NÃO fica no código nem aparece para usuário comum: o número
 * é cadastrado no painel, guardado no banco e devolvido somente pela
 * RPC do painel completo. Quem encaminha é o responsável de marketing,
 * abrindo o WhatsApp pelo botão do painel.
 */

export type FeedbackCategory = 'pergunta' | 'feedback' | 'sugestao';
export type FeedbackStatus = 'novo' | 'encaminhado' | 'resolvido' | 'arquivado';

export const FEEDBACK_CATEGORIES: { id: FeedbackCategory; label: string }[] = [
  { id: 'pergunta', label: 'Pergunta' },
  { id: 'feedback', label: 'Feedback' },
  { id: 'sugestao', label: 'Sugestão' },
];

export const FEEDBACK_STATUS_LABEL: Record<FeedbackStatus, string> = {
  novo: 'Novo',
  encaminhado: 'Encaminhado ao WhatsApp',
  resolvido: 'Resolvido',
  arquivado: 'Arquivado',
};

export interface FeedbackMessage {
  id: string;
  authorUid: string;
  authorName: string;
  category: FeedbackCategory;
  body: string;
  status: FeedbackStatus;
  createdAt: number;
  handledBy?: string;
  handledAt?: number;
}

type DbFeedbackRow = {
  id: number | string;
  author_uid: number | string;
  author_name?: string | null;
  category: string;
  body: string;
  status: string;
  created_at: string;
  handled_by?: number | string | null;
  handled_at?: string | null;
};

const CATEGORIES = new Set<string>(FEEDBACK_CATEGORIES.map((c) => c.id));
const STATUSES = new Set<string>(Object.keys(FEEDBACK_STATUS_LABEL));

export function cleanFeedbackBody(raw: string): string {
  return raw.replace(/\u0000/g, '').trim().slice(0, 1000);
}

export function feedbackBodyError(raw: string): string | null {
  const body = cleanFeedbackBody(raw);
  if (body.length < 3) return 'Escreva sua dúvida ou sugestão com pelo menos 3 caracteres.';
  if (raw.trim().length > 1000) return 'A mensagem pode ter no máximo 1.000 caracteres.';
  return null;
}

/** Só dígitos, com DDI. Sem número válido, nenhum link é montado. */
export function normalizeWhatsappNumber(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return null;
  return digits;
}

export function whatsappFeedbackUrl(
  number: string | null | undefined,
  item: Pick<FeedbackMessage, 'authorUid' | 'authorName' | 'category' | 'body'>,
): string | null {
  const digits = number ? normalizeWhatsappNumber(number) : null;
  if (!digits) return null;
  const category = FEEDBACK_CATEGORIES.find((c) => c.id === item.category)?.label ?? 'Feedback';
  const text = [
    `Fallou — ${category}`,
    `De: ${item.authorName || 'Usuário'} (UID ${item.authorUid})`,
    '',
    item.body,
  ].join('\n');
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

function toFeedback(row: DbFeedbackRow): FeedbackMessage {
  return {
    id: String(row.id),
    authorUid: String(row.author_uid),
    authorName: String(row.author_name ?? '').trim(),
    category: (CATEGORIES.has(row.category) ? row.category : 'feedback') as FeedbackCategory,
    body: String(row.body ?? ''),
    status: (STATUSES.has(row.status) ? row.status : 'novo') as FeedbackStatus,
    createdAt: Date.parse(row.created_at) || Date.now(),
    handledBy: row.handled_by == null ? undefined : String(row.handled_by),
    handledAt: row.handled_at ? Date.parse(row.handled_at) || undefined : undefined,
  };
}

function missingRpc(error: { code?: string; message?: string } | null | undefined): boolean {
  const msg = error?.message ?? '';
  return error?.code === '42883' || error?.code === 'PGRST202' ||
    /function .* does not exist|could not find the function/i.test(msg);
}

export type SubmitFeedbackResult =
  | { ok: true; id: string; already?: boolean }
  | { ok: false; error: string; missing?: boolean };

export async function submitFeedback(input: {
  category: FeedbackCategory;
  body: string;
  idempotencyKey: string;
}): Promise<SubmitFeedbackResult> {
  const error = feedbackBodyError(input.body);
  if (error) return { ok: false, error };
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem agora. Nada foi enviado; tente de novo.' };
  try {
    const rpc = await sb.rpc('submit_feedback', {
      p_category: input.category,
      p_body: cleanFeedbackBody(input.body),
      p_idempotency_key: input.idempotencyKey,
    });
    if (rpc.error) {
      if (missingRpc(rpc.error)) {
        return { ok: false, missing: true, error: 'A caixa de feedback aguardando a ponte 091. Nada foi enviado.' };
      }
      return {
        ok: false,
        error: rpc.error.message || 'Não consegui enviar agora. Nada foi enviado; tente de novo.',
      };
    }
    const row = rpc.data as { id?: number | string; already?: boolean } | null;
    if (!row?.id) return { ok: false, error: 'O servidor não confirmou o envio. Confira antes de repetir.' };
    return { ok: true, id: String(row.id), already: row.already === true };
  } catch {
    return { ok: false, error: 'Não consegui enviar agora (sem rede?). Nada foi enviado; tente de novo.' };
  }
}

export type AdminFeedbackResult =
  | {
      ok: true;
      items: FeedbackMessage[];
      whatsappConfigured: boolean;
      whatsappNumber: string | null;
      canConfigureWhatsapp: boolean;
    }
  | { ok: false; error: string; needsGoogle?: boolean; missing?: boolean };

export async function listAdminFeedback(limit = 100): Promise<AdminFeedbackResult> {
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho.' };
  try {
    const rpc = await sb.rpc('admin_list_feedback', { p_limit: Math.min(Math.max(limit, 1), 200) });
    if (rpc.error) {
      if (missingRpc(rpc.error)) return { ok: false, missing: true, error: 'A fila de feedback aguardando a ponte 091. Nada foi carregado.' };
      const msg = rpc.error.message ?? '';
      return {
        ok: false,
        needsGoogle: /sessão verificada|permission denied/i.test(msg),
        error: msg || 'Não consegui carregar a fila de feedback.',
      };
    }
    const data = rpc.data as {
      items?: DbFeedbackRow[];
      whatsapp_configured?: boolean;
      whatsapp_number?: string | null;
      can_configure_whatsapp?: boolean;
    } | null;
    return {
      ok: true,
      items: (Array.isArray(data?.items) ? data.items : []).map(toFeedback),
      whatsappConfigured: data?.whatsapp_configured === true,
      whatsappNumber: data?.whatsapp_number ? normalizeWhatsappNumber(data.whatsapp_number) : null,
      canConfigureWhatsapp: data?.can_configure_whatsapp === true,
    };
  } catch {
    return { ok: false, error: 'Não consegui carregar a fila de feedback (sem rede?).' };
  }
}

export async function setAdminFeedbackStatus(
  id: string,
  status: FeedbackStatus,
): Promise<{ ok: true } | { ok: false; error: string; missing?: boolean }> {
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho.' };
  try {
    const rpc = await sb.rpc('admin_set_feedback_status', {
      p_feedback_id: Number(id),
      p_status: status,
    });
    if (rpc.error) {
      if (missingRpc(rpc.error)) return { ok: false, missing: true, error: 'A fila de feedback aguardando a ponte 091. Nada foi alterado.' };
      return { ok: false, error: rpc.error.message || 'Não consegui atualizar este feedback.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Não consegui atualizar este feedback (sem rede?).' };
  }
}

/** Só o UID 1 cadastra/apaga o próprio WhatsApp; vazio apaga. */
export async function setAdminFeedbackWhatsapp(
  rawNumber: string,
): Promise<{ ok: true; configured: boolean } | { ok: false; error: string; missing?: boolean }> {
  const digits = rawNumber.trim() ? normalizeWhatsappNumber(rawNumber) : null;
  if (rawNumber.trim() && !digits) {
    return { ok: false, error: 'Número inválido. Use DDI + DDD + número, só para o painel.' };
  }
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho.' };
  try {
    const rpc = await sb.rpc('admin_set_feedback_whatsapp', { p_number: digits });
    if (rpc.error) {
      if (missingRpc(rpc.error)) return { ok: false, missing: true, error: 'A fila de feedback aguardando a ponte 091. Nada foi salvo.' };
      return { ok: false, error: rpc.error.message || 'Não consegui salvar o WhatsApp do painel.' };
    }
    return { ok: true, configured: Boolean(digits) };
  } catch {
    return { ok: false, error: 'Não consegui salvar o WhatsApp do painel (sem rede?).' };
  }
}
