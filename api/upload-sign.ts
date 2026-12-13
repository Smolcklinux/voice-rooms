import { createHash } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';

/**
 * Assinatura de upload do Cloudinary (contenção P1a, auditoria
 * 2026-12-12, item 12).
 *
 * Causa raiz: o preset unsigned é público — quem conhece cloud+preset
 * envia arquivo direto ao Cloudinary, fora do app, sem passar pela
 * validação de assinatura/tamanho do cliente.
 *
 * Correção em duas metades:
 * 1. Esta função assina o upload no servidor (o API secret vive só na
 *    variável de ambiente da Vercel, nunca no app).
 * 2. Depois de configurar CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY e
 *    CLOUDINARY_API_SECRET na Vercel e trocar o preset para "signed"
 *    no painel do Cloudinary, upload fora do app é recusado.
 *
 * Enquanto as variáveis não existirem, responde { configured: false }
 * e o cliente cai no upload unsigned atual — comportamento preservado,
 * nada quebra. A assinatura vale só para a pasta fixa do app e expira
 * com o timestamp (janela curta do próprio Cloudinary).
 */
const FOLDER = 'fallou';
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 30;
const rateLimitHits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  if (rateLimitHits.size > 5000) rateLimitHits.clear();
  const hits = (rateLimitHits.get(ip) ?? []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  hits.push(now);
  rateLimitHits.set(ip, hits);
  return hits.length > RATE_LIMIT_MAX;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method-not-allowed' });
    return;
  }
  const ip = String(req.headers['x-forwarded-for'] ?? 'unknown').split(',')[0].trim();
  if (rateLimited(ip)) {
    res.status(429).json({ error: 'rate-limited' });
    return;
  }

  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) {
    // Ainda não configurado: o cliente usa o caminho atual.
    res.status(200).json({ configured: false });
    return;
  }

  // Assinatura é uma chave de upload: sem sessão verificada, qualquer um
  // pedia assinatura e enviava arquivo fora do app (o preset "signed"
  // sozinho não fechava nada). Exige accessToken do Supabase Auth
  // (Google ou e-mail confirmado) válido.
  const sbUrl = process.env.VITE_SUPABASE_URL;
  const sbKey = process.env.VITE_SUPABASE_ANON_KEY;
  const accessToken =
    typeof (req.body as { accessToken?: unknown } | null)?.accessToken === 'string'
      ? ((req.body as { accessToken: string }).accessToken)
      : '';
  if (!sbUrl || !sbKey || !accessToken) {
    res.status(401).json({ configured: true, error: 'sessão verificada necessária' });
    return;
  }
  try {
    const sb = createClient(sbUrl, sbKey);
    const { data, error } = await sb.auth.getUser(accessToken);
    if (error || !data?.user?.email || !data.user.email_confirmed_at) {
      res.status(401).json({ configured: true, error: 'sessão verificada necessária' });
      return;
    }
  } catch {
    res.status(401).json({ configured: true, error: 'sessão verificada necessária' });
    return;
  }

  const timestamp = Math.floor(Date.now() / 1000);
  // Parâmetros assinados em ordem alfabética, como o Cloudinary exige.
  const toSign = `folder=${FOLDER}&timestamp=${timestamp}`;
  const signature = createHash('sha1').update(toSign + apiSecret).digest('hex');

  res.status(200).json({
    configured: true,
    cloudName,
    apiKey,
    timestamp,
    folder: FOLDER,
    signature,
  });
}
