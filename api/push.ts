import type { VercelRequest, VercelResponse } from '@vercel/node';
import webpush from 'web-push';

// Função serverless do item 10: entrega uma notificação push para uma
// inscrição Web Push (endpoint + chaves p256dh/auth).
//
// Variáveis de ambiente na Vercel (nunca no repo):
// - VAPID_PUBLIC_KEY  (pública — a mesma de VITE_VAPID_PUBLIC_KEY)
// - VAPID_PRIVATE_KEY (privada — só no painel da Vercel e no arquivo
//   .secrets/vapid-private-key.txt, fora do repo)
// - VAPID_SUBJECT     (opcional, ex.: mailto:suporte@fallou.chat)
//
// Sem as chaves, responde 200 com ok:false — o app nunca quebra por isso.
// Uma inscrição expirada (404/410 do serviço de push) é só informada;
// quem chama pode apagar a inscrição.

let vapidReady = false;

function setupVapid(): boolean {
  if (vapidReady) return true;
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return false;
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT ?? 'mailto:suporte@fallou.chat',
    pub,
    priv,
  );
  vapidReady = true;
  return true;
}

interface PushBody {
  subscription?: {
    endpoint?: string;
    keys?: { p256dh?: string; auth?: string };
  };
  title?: string;
  body?: string;
  tag?: string;
  url?: string;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Método não permitido' });
    return;
  }

  const payload = (req.body ?? {}) as PushBody;
  const sub = payload.subscription;
  if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
    res.status(400).json({ ok: false, error: 'subscription incompleta' });
    return;
  }
  if (!setupVapid()) {
    res.status(200).json({ ok: false, reason: 'push não configurado no servidor' });
    return;
  }

  const title = String(payload.title ?? 'Fallou Chat Voice').slice(0, 80);
  const body = String(payload.body ?? '').slice(0, 200);
  const tag = String(payload.tag ?? 'fallou').slice(0, 40);
  const url = String(payload.url ?? '/').slice(0, 200);

  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } },
      JSON.stringify({ title, body, tag, url }),
    );
    res.status(200).json({ ok: true });
  } catch (err) {
    const statusCode = (err as { statusCode?: number })?.statusCode;
    if (statusCode === 404 || statusCode === 410) {
      res.status(200).json({ ok: false, reason: 'inscrição expirada' });
      return;
    }
    res.status(200).json({ ok: false, reason: 'falha ao enviar' });
  }
}
