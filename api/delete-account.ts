import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import { deletionProofOk, type DeletionProof } from '../src/lib/accountDeletion.js';
import { clientIp, rateLimited, requireActor } from './_server.js';
import { processDeletionQueue } from './_deletion-queue.js';

// Exclusão completa de conta — execução (criador B, bloqueadores
// corrigidos).
//
// Reautenticação provada NO SERVIDOR: o cliente manda a prova
// (senha ou código do e-mail) e ESTA rota confere chamando
// signInWithPassword/verifyOtp ela mesma, exigindo que o usuário
// provado seja o mesmo da sessão (auth id + e-mail). Token fresco
// não prova nada (refresh emite token novo sem senha) e a RPC
// delete_my_account_v2 (ponte 098) só é executável por
// service_role — cliente nenhum pula esta rota chamando a RPC.
//
// Mídia/Auth: a RPC enfileira na mesma transação que apaga o banco;
// aqui tentamos drenar na hora e o worker (cron) faz retry com
// espera crescente até o teto. Nada some em silêncio.
//
// Fail-closed: sem service role, sem sessão, prova errada/ausente
// ou RPC ausente => nada é apagado e a resposta diz isso.

interface DeleteBody {
  accessToken?: unknown;
  expectedUid?: unknown;
  proof?: unknown;
}

function anonAuthClient() {
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const anon = process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anon) return null;
  return createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Confere a prova no servidor; devolve o auth id provado ou null. */
async function verifyProofServerSide(
  email: string,
  proof: DeletionProof,
): Promise<string | null> {
  const sb = anonAuthClient();
  if (!sb) return null;
  if ('password' in proof) {
    const { data, error } = await sb.auth.signInWithPassword({
      email,
      password: proof.password,
    });
    if (error || !data.user) return null;
    return data.user.id;
  }
  const { data, error } = await sb.auth.verifyOtp({
    email,
    token: proof.emailCode.trim(),
    type: 'email',
  });
  if (error || !data.user) return null;
  return data.user.id;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'method-not-allowed' });
    return;
  }
  if (rateLimited(`delete-account-ip:${clientIp(req)}`, 10, 60_000)) {
    res.status(429).json({ ok: false, code: 'rate-limited', error: 'Muitas tentativas. Aguarde um minuto.' });
    return;
  }

  const body = (req.body ?? {}) as DeleteBody;
  const accessToken =
    typeof body.accessToken === 'string' ? body.accessToken : '';
  const expectedUid =
    typeof body.expectedUid === 'number' &&
    Number.isInteger(body.expectedUid) &&
    body.expectedUid > 0
      ? body.expectedUid
      : undefined;
  const proof = deletionProofOk(body.proof) ? body.proof : null;
  if (!accessToken || !proof) {
    res.status(401).json({
      ok: false,
      code: 'reauth_required',
      error:
        'Confirme sua identidade (senha ou código no e-mail) para excluir a conta. Nada foi apagado.',
    });
    return;
  }

  // Excluir é direito: banido/cadastro incompleto também exclui
  // (reauth provado abaixo continua obrigatório).
  const auth = await requireActor(accessToken, {
    expectedUid,
    allowIncomplete: true,
    allowBanned: true,
  });
  if (!auth.ok) {
    res.status(auth.status).json({ ok: false, code: auth.code, error: auth.error });
    return;
  }
  const uid = auth.actor.uid;
  if (uid <= 50) {
    res.status(403).json({
      ok: false,
      code: 'staff_protected',
      error: 'Contas administrativas não podem ser excluídas pelo aplicativo. Nada foi apagado.',
    });
    return;
  }
  // Trava de tentativas de prova por conta (senha/código chutado).
  if (rateLimited(`delete-account-uid:${uid}`, 5, 10 * 60_000)) {
    res.status(429).json({
      ok: false,
      code: 'rate-limited',
      error: 'Muitas tentativas de confirmação. Aguarde alguns minutos. Nada foi apagado.',
    });
    return;
  }

  const { data: userData } = await auth.admin.auth.getUser(accessToken);
  const authUserId = userData?.user?.id ?? null;
  const email = (userData?.user?.email ?? auth.actor.email ?? '')
    .trim()
    .toLowerCase();
  if (!authUserId || !email) {
    res.status(401).json({
      ok: false,
      code: 'reauth_required',
      error: 'Sessão sem identidade conferível. Nada foi apagado.',
    });
    return;
  }

  // A prova tem de ser da MESMA pessoa da sessão.
  const provenAuthId = await verifyProofServerSide(email, proof);
  if (!provenAuthId || provenAuthId !== authUserId) {
    res.status(401).json({
      ok: false,
      code: 'reauth_failed',
      error:
        'Senha ou código incorreto. Sua conta NÃO foi excluída.',
    });
    return;
  }

  // RPC só service_role (098): apaga/anonimiza e enfileira mídia+Auth
  // na mesma transação.
  const { data, error } = await auth.admin.rpc('delete_my_account_v2', {
    p_uid: uid,
    p_auth_id: authUserId,
    p_email: email,
    // Assinatura publicada da 098 exige p_cloud: sem a env, a
    // mídia não canoniza/enfileira (media_skipped) — presença de
    // CLOUDINARY_CLOUD_NAME é gate antes de aplicar/publicar.
    p_cloud: process.env.CLOUDINARY_CLOUD_NAME ?? '',
  });
  if (error) {
    const msg = `${error.code ?? ''} ${error.message ?? ''}`;
    const notReady =
      msg.includes('PGRST202') ||
      msg.includes('42883') ||
      msg.includes('Could not find the function');
    res.status(notReady ? 503 : 400).json({
      ok: false,
      code: notReady ? 'deletion_not_ready' : 'deletion_failed',
      error: notReady
        ? 'A exclusão completa ainda não está ativa no servidor. Sua conta NÃO foi excluída.'
        : 'Não consegui excluir a conta agora. Sua conta NÃO foi excluída.',
    });
    return;
  }
  const result = data as { ok?: unknown; queued?: unknown; queued_ids?: unknown } | null;
  if (!result || result.ok !== true) {
    res.status(502).json({
      ok: false,
      code: 'deletion_unconfirmed',
      error: 'O servidor não confirmou a exclusão. Sua conta NÃO foi excluída.',
    });
    return;
  }

  // Banco apagado e fila gravada. Tentativa imediata de drenar;
  // o que sobrar o worker tenta de novo com espera crescente.
  const ownIds = Array.isArray(result.queued_ids)
    ? result.queued_ids.filter((i): i is string => typeof i === 'string')
    : [];
  const queue = await processDeletionQueue(auth.admin, 50, ownIds).catch(() => null);

  res.status(200).json({
    ok: true,
    queued: typeof result.queued === 'number' ? result.queued : null,
    queueDone: queue?.done ?? 0,
    queuePending: queue?.pending ?? null,
  });
}
