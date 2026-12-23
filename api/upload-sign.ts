import { createHash } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  bearerToken,
  clientIp,
  rateLimited,
  requireActor,
  requireConfirmedSession,
  userClient,
} from './_server.js';

// Assinatura de upload amarrada (lote upload-final).
// - Fail-closed: sem Cloudinary configurado responde 503
//   configured:false; o cliente NÃO cai para preset unsigned.
// - Token só no cabeçalho Authorization: Bearer (nunca no corpo).
// - Sessão verificada + cadastro completo; reserva/cota no banco
//   (upload_sign_reserve) gera public_id e pasta por UID/finalidade
//   e limita arquivos/vídeos por dia.
// - Cadastro: purpose='avatar' aceita sessão confirmada com cadastro
//   incompleto ou ainda sem perfil — só foto de perfil, cota/pasta
//   próprias. Sem conta Auth ainda NÃO há assinatura: o cliente adia
//   a foto até a conta existir (ver registration/AuthScreen).
// - Assina allowed_formats, folder, public_id, overwrite=false,
//   unique_filename=false, upload_preset (preset SIGNED com teto de
//   tamanho/formato no Cloudinary — tamanho não é parâmetro
//   assinável) e timestamp. Assinatura vale 1h no Cloudinary e não é
//   de uso único, mas public_id fixo + overwrite=false fazem a
//   segunda tentativa no mesmo destino falhar.
// - Presets por tipo (nomes em env, nunca segredo):
//   CLOUDINARY_PRESET_IMAGE / _AUDIO / _VIDEO. Sem preset
//   configurado, 503 — nunca assina sem teto de tamanho.

interface UploadBody {
  purpose?: unknown;
  format?: unknown;
}

/** Matriz finalidade × formato (espelho da RPC; defesa em profundidade). */
const PURPOSE_FORMATS: Record<string, readonly string[]> = {
  avatar: ['jpg', 'jpeg', 'png', 'webp'],
  cover: ['jpg', 'jpeg', 'png', 'webp', 'gif'],
  room: ['jpg', 'jpeg', 'png', 'webp', 'gif'],
  story: ['jpg', 'jpeg', 'png', 'webp', 'gif'],
  moment: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'mp4', 'webm', 'mov', 'mp3', 'm4a', 'ogg', 'wav'],
  dm: ['mp3', 'm4a', 'ogg', 'wav', 'webm'],
  chat: ['mp3', 'm4a', 'ogg', 'wav', 'webm'],
  // Arte da loja (097): RPC só reserva p/ UID 1 verificado.
  frame: ['png', 'webp', 'gif'],
};

function presetFor(purpose: string, format: string): string | undefined {
  if (format === 'webm') {
    return purpose === 'dm' || purpose === 'chat'
      ? (process.env.CLOUDINARY_PRESET_AUDIO || process.env.CLOUDINARY_AUDIO_UPLOAD_PRESET)
      : (process.env.CLOUDINARY_PRESET_VIDEO || process.env.CLOUDINARY_VIDEO_UPLOAD_PRESET);
  }
  if (['mp4', 'mov'].includes(format)) return (process.env.CLOUDINARY_PRESET_VIDEO || process.env.CLOUDINARY_VIDEO_UPLOAD_PRESET);
  if (['mp3', 'm4a', 'ogg', 'wav'].includes(format)) return (process.env.CLOUDINARY_PRESET_AUDIO || process.env.CLOUDINARY_AUDIO_UPLOAD_PRESET);
  return (process.env.CLOUDINARY_PRESET_IMAGE || process.env.CLOUDINARY_IMAGE_UPLOAD_PRESET);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method-not-allowed' });
    return;
  }
  // Camada extra em memória (por instância): a cota que vale é a do
  // banco, por UID/auth_id. IP compartilhado (NAT) não pode travar
  // cadastro legítimo em massa, por isso o teto aqui é folgado.
  if (rateLimited(`upload-ip:${clientIp(req)}`, 60, 60_000)) {
    res.status(429).json({ configured: true, code: 'rate-limited', error: 'Muitas tentativas. Tente de novo daqui a pouco.' });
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
  const accessToken = bearerToken(req);
  const body = (req.body ?? {}) as UploadBody;
  const purpose = typeof body.purpose === 'string' ? body.purpose : '';
  const format = typeof body.format === 'string'
    ? body.format.toLowerCase().replace(/^\./, '') : '';
  const allowed = PURPOSE_FORMATS[purpose];
  if (!allowed || !allowed.includes(format)) {
    res.status(400).json({ configured: true, code: 'invalid_purpose_format', error: 'Finalidade ou formato de upload inválido.' });
    return;
  }
  const uploadPreset = presetFor(purpose, format);
  if (!uploadPreset) {
    res.status(503).json({
      configured: false,
      code: 'upload_preset_not_configured',
      error: 'Upload não configurado no servidor.',
    });
    return;
  }
  const isAvatar = purpose === 'avatar';
  const auth = await requireActor(accessToken, { allowIncomplete: isAvatar });
  if (!auth.ok) {
    // Sem perfil ainda: foto de cadastro segue só com a sessão
    // confirmada (o banco trava finalidade/cota/pasta). Ban, e-mail
    // divergente e sessão inválida NÃO caem para este caminho.
    if (!isAvatar || auth.code !== 'profile_not_linked') {
      res.status(auth.status).json({ configured: true, code: auth.code, error: auth.error });
      return;
    }
    const session = await requireConfirmedSession(accessToken);
    if (!session.ok) {
      res.status(session.status).json({ configured: true, code: session.code, error: session.error });
      return;
    }
  }
  const asUser = userClient(accessToken);
  if (!asUser) {
    res.status(503).json({ configured: false, code: 'server_not_configured', error: 'Servidor não configurado.' });
    return;
  }
  const { data, error } = await asUser.rpc('upload_sign_reserve', {
    p_purpose: purpose,
    p_format: format,
  });
  const reserve = Array.isArray(data) ? data[0] : null;
  if (error || !reserve) {
    // upload_sign_reserve é da 096: ausência da RPC NÃO é "limite
    // atingido". 503 + configured:false é o sinal honesto; o
    // cliente novo é fail-closed (erro na tela, sem unsigned).
    // Fingir 403 escondia a função morta no diagnóstico.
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
  // A reserva do banco manda em pasta/public_id/formatos; conferir o
  // formato declarado dentro do allowed_formats reservado antes de
  // assinar (RPC antiga/divergente não afrouxa a matriz daqui).
  const allowedFormats = String(reserve.allowed_formats ?? '');
  if (!allowedFormats.split(',').map((f) => f.trim()).includes(format)) {
    res.status(403).json({ configured: true, code: 'upload_not_allowed', error: 'Upload não autorizado.' });
    return;
  }
  const timestamp = Math.floor(Date.now() / 1000);
  const params: Record<string, string> = {
    allowed_formats: allowedFormats,
    folder: String(reserve.folder),
    overwrite: 'false',
    public_id: String(reserve.public_id),
    timestamp: String(timestamp),
    unique_filename: 'false',
    upload_preset: uploadPreset,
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
    uploadPreset,
    signature,
  });
}
