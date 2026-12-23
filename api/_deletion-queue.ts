// Fila de retry da exclusão de conta (ponte 098).
// Arquivo prefixado com "_" não vira rota na Vercel.
//
// A RPC delete_my_account_v2 enfileira mídia (Cloudinary) e login
// (Supabase Auth) NA MESMA transação que apaga o banco: se a API
// morrer depois do commit, nada se perde. Quem drena é a própria
// api/delete-account (tentativa imediata) e o worker
// api/delete-account-worker (cron, com segredo). Falha reagenda com
// espera crescente; no teto de tentativas o item vira 'dead' e FICA
// na tabela para a equipe ver — nunca some em silêncio.
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  cloudinaryRef,
  DELETION_QUEUE_MAX_ATTEMPTS,
  deletionRetryDelayMs,
} from '../src/lib/accountDeletion.js';

export interface DeletionQueueItem {
  id: string;
  kind: 'media' | 'auth';
  public_id: string | null;
  resource_type: string | null;
  auth_id: string | null;
  attempts: number;
}

export interface DeletionQueueResult {
  processed: number;
  done: number;
  rescheduled: number;
  dead: number;
  pending: number;
}

async function destroyCloudinaryOne(
  publicId: string,
  resourceType: string,
): Promise<{ ok: boolean; error?: string }> {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) {
    return { ok: false, error: 'cloudinary-not-configured' };
  }
  if (!['image', 'video', 'raw'].includes(resourceType)) {
    return { ok: false, error: 'bad-resource-type' };
  }
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHash('sha1')
    .update(
      `invalidate=true&public_id=${publicId}&timestamp=${timestamp}${apiSecret}`,
    )
    .digest('hex');
  const form = new URLSearchParams({
    public_id: publicId,
    invalidate: 'true',
    timestamp: String(timestamp),
    api_key: apiKey,
    signature,
  });
  try {
    const res = await fetch(
      `https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/destroy`,
      { method: 'POST', body: form },
    );
    const data = (await res.json().catch(() => ({}))) as { result?: string };
    // 'not found' também é sucesso: a mídia não existe mais.
    if (res.ok && (data.result === 'ok' || data.result === 'not found')) {
      return { ok: true };
    }
    return { ok: false, error: `cloudinary-${res.status}` };
  } catch {
    return { ok: false, error: 'cloudinary-network' };
  }
}

async function processOne(
  admin: SupabaseClient,
  item: DeletionQueueItem,
): Promise<{ ok: boolean; error?: string; fatal?: boolean }> {
  if (item.kind === 'media') {
    if (!item.public_id) return { ok: false, error: 'missing-public-id' };
    // URL crua da fila passa pelo parser validado; public_id de
    // upload_signatures ja vem com tipo derivado do formato.
    if (/^https?:\/\//i.test(item.public_id)) {
      const ref = cloudinaryRef(item.public_id, process.env.CLOUDINARY_CLOUD_NAME);
      if (!ref) return { ok: false, error: 'unparseable-media-url', fatal: true };
      return destroyCloudinaryOne(ref.publicId, ref.resourceType);
    }
    return destroyCloudinaryOne(item.public_id, item.resource_type ?? 'image');
  }
  if (!item.auth_id) return { ok: false, error: 'missing-auth-id' };
  const { error } = await admin.auth.admin.deleteUser(item.auth_id);
  if (!error) return { ok: true };
  // Usuário já inexistente = objetivo cumprido.
  const msg = `${error.status ?? ''} ${error.message ?? ''}`.toLowerCase();
  if (msg.includes('404') || msg.includes('not found')) return { ok: true };
  return { ok: false, error: 'auth-delete-failed' };
}

/**
 * Drena itens vencidos da fila (com lease para dois workers não
 * pegarem o mesmo item). Best-effort: erro aqui nunca desfaz uma
 * exclusão já confirmada — o item continua na fila para o cron.
 */
export async function processDeletionQueue(
  admin: SupabaseClient,
  limit = 50,
  onlyIds?: string[],
): Promise<DeletionQueueResult> {
  const result: DeletionQueueResult = {
    processed: 0,
    done: 0,
    rescheduled: 0,
    dead: 0,
    pending: 0,
  };
  const nowIso = new Date().toISOString();
  let dueQuery = admin
    .from('account_deletion_queue')
    .select('id, kind, public_id, resource_type, auth_id, attempts')
    .eq('status', 'pending');
  if (onlyIds) dueQuery = dueQuery.in('id', onlyIds);
  const { data: due, error } = await dueQuery
    .lte('next_attempt_at', nowIso)
    .or(`locked_until.is.null,locked_until.lt.${nowIso}`)
    .order('queued_at', { ascending: true })
    .limit(limit);
  if (error || !due) return result;

  for (const raw of due as DeletionQueueItem[]) {
    // Lease: só processa quem conseguiu travar o item.
    const lockedUntil = new Date(Date.now() + 2 * 60_000).toISOString();
    const { data: claimed } = await admin
      .from('account_deletion_queue')
      .update({ locked_until: lockedUntil })
      .eq('id', raw.id)
      .eq('status', 'pending')
      .or(`locked_until.is.null,locked_until.lt.${nowIso}`)
      .select('id');
    if (!claimed || claimed.length === 0) continue;

    result.processed += 1;
    const outcome = await processOne(admin, raw).catch(() => ({
      ok: false,
      error: 'unexpected',
    }));
    if (outcome.ok) {
      await admin.from('account_deletion_queue').delete().eq('id', raw.id);
      result.done += 1;
      continue;
    }
    // Erro de configuracao nao queima tentativa: reagenda +1h.
    if (outcome.error === 'cloudinary-not-configured') {
      await admin
        .from('account_deletion_queue')
        .update({
          last_error: outcome.error,
          next_attempt_at: new Date(Date.now() + 3_600_000).toISOString(),
          locked_until: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', raw.id);
      result.rescheduled += 1;
      continue;
    }
    const attempts = (raw.attempts ?? 0) + 1;
    if (outcome.fatal || attempts >= DELETION_QUEUE_MAX_ATTEMPTS) {
      await admin
        .from('account_deletion_queue')
        .update({
          status: 'dead',
          attempts,
          last_error: outcome.error ?? 'failed',
          locked_until: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', raw.id);
      result.dead += 1;
    } else {
      await admin
        .from('account_deletion_queue')
        .update({
          attempts,
          last_error: outcome.error ?? 'failed',
          next_attempt_at: new Date(
            Date.now() + deletionRetryDelayMs(attempts),
          ).toISOString(),
          locked_until: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', raw.id);
      result.rescheduled += 1;
    }
  }

  let countQuery = admin
    .from('account_deletion_queue')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'pending');
  if (onlyIds) countQuery = countQuery.in('id', onlyIds);
  const { count } = await countQuery;
  result.pending = count ?? 0;
  return result;
}
