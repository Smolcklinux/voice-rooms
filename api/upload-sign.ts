import { createHash } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  clientIp,
  rateLimited,
  requireActor,
  requireConfirmedSession,
  userClient,
} from './_server.js';

// Assinatura de upload amarrada (Lote 6 — V13/V26).
// - Sem fallback unsigned no servidor: sem Cloudinary configurado,
//   responde configured:false e o cliente mostra erro — NÃO cai
//   para preset unsigned (contrato do cliente).
// - Sessão verificada + cadastro completo; reserva/cota no banco
//   (upload_sign_reserve, migração 066) gera public_id e pasta por
//   UID/finalidade e limita 30 arquivos/dia e 5 vídeos/dia.
// - B1 (deadlock do cadastro): purpose='avatar' aceita também
//   sessão confirmada com cadastro incompleto ou ainda sem perfil
//   — só foto de perfil, cota/pasta próprias no banco. Qualquer
//   outra finalidade continua exigindo cadastro completo.
// - Assina allowed_formats, folder, public_id, overwrite=false,
//   unique_filename=false e timestamp: o cliente envia exatamente
//   esses campos.
// - Pendente com o Gabriel no painel: preset signed, restrições de
//   formato/tamanho/pasta/transformação, quota e alertas, e as
//   chaves na Vercel (presença, nunca valores no relatório).

interface UploadBody {
  accessToken?: unknown;
  purpose?: unknown;
  format?: unknown;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method-not-allowed' });
    return;
  }
  if (rateLimited(`upload-ip:${clientIp(req)}`, 30, 60_000)) {
    res.status(429).json({ configured: true, error: 'rate-limited' });
    return;
  }
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) {
    res.status(503).json({
      configured: false,
      code: 'upload_not_configured',
      error: 'Upload não configurado no servidor.',
    });
    return;
  }
  const body = (req.body ?? {}) as UploadBody;
  const purpose = typeof body.purpose === 'string' ? body.purpose : '';
  const format = typeof body.format === 'string'
    ? body.format.toLowerCase().replace(/^\./, '') : '';
  if (!purpose || !format) {
    res.status(400).json({ configured: true, error: 'purpose e format são obrigatórios.' });
    return;
  }
  const isAvatar = purpose === 'avatar';
  const auth = await requireActor(body.accessToken, {
    allowIncomplete: isAvatar,
  });
  if (!auth.ok) {
    // Sem perfil ainda: foto de cadastro segue só com a sessão
    // confirmada (o banco trava finalidade/cota/pasta). Ban,
    // e-mail divergente e sessão inválida NÃO caem para este
    // caminho — só profile_not_linked.
    if (!isAvatar || auth.code !== 'profile_not_linked') {
      res.status(auth.status).json({ configured: true, code: auth.code, error: auth.error });
      return;
    }
    const session = await requireConfirmedSession(body.accessToken);
    if (!session.ok) {
      res.status(session.status).json({ configured: true, code: session.code, error: session.error });
      return;
    }
  }
  const asUser = userClient(body.accessToken as string);
  if (!asUser) {
    res.status(503).json({ configured: true, error: 'Servidor não configurado.' });
    return;
  }
  const { data, error } = await asUser.rpc('upload_sign_reserve', {
    p_purpose: purpose,
    p_format: format,
  });
  const reserve = Array.isArray(data) ? data[0] : null;
  if (error || !reserve) {
    // upload_sign_reserve é da 066 (nunca aplicada): ausência da
    // RPC NÃO é "limite atingido". 503 + configured:false é o
    // sinal honesto que o cliente já entende (segue pelo preset
    // atual); fingir 403 escondia a função morta no diagnóstico.
    const code = (error as { code?: string } | null)?.code ?? '';
    const message = (error as { message?: string } | null)?.message ?? '';
    if (code === 'PGRST202' || code === '42883'
        || /could not find the function|function .* does not exist/i.test(message)) {
      res.status(503).json({
        configured: false,
        code: 'upload_reserve_missing',
        error: 'Reserva de upload ainda não ativa no servidor.',
      });
      return;
    }
    res.status(403).json({
      configured: true,
      code: 'upload_not_allowed',
      error: 'Upload não autorizado ou limite de hoje atingido.',
    });
    return;
  }
  const timestamp = Math.floor(Date.now() / 1000);
  const params: Record<string, string> = {
    allowed_formats: String(reserve.allowed_formats),
    folder: String(reserve.folder),
    overwrite: 'false',
    public_id: String(reserve.public_id),
    timestamp: String(timestamp),
    unique_filename: 'false',
  };
  const toSign = Object.keys(params).sort()
    .map((k) => `${k}=${params[k]}`).join('&');
  const signature = createHash('sha1').update(toSign + apiSecret).digest('hex');
  res.status(200).json({
    configured: true,
    cloudName,
    apiKey,
    timestamp,
    folder: params.folder,
    publicId: params.public_id,
    allowedFormats: params.allowed_formats,
    overwrite: false,
    uniqueFilename: false,
    signature,
  });
}
