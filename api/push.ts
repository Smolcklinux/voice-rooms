import type { VercelRequest, VercelResponse } from '@vercel/node';
import webpush from 'web-push';
import { createClient } from '@supabase/supabase-js';

// Função serverless do item 10: entrega uma notificação push para uma
// inscrição Web Push (endpoint + chaves p256dh/auth).
//
// Variáveis de ambiente na Vercel (nunca no repo):
// - VAPID_PUBLIC_KEY  (pública — a mesma de VITE_VAPID_PUBLIC_KEY)
// - VAPID_PRIVATE_KEY (privada — só no painel da Vercel e no arquivo
//   .secrets/vapid-private-key.txt, fora do repo)
// - VAPID_SUBJECT     (opcional, ex.: mailto:suporte@fallou.chat)
// - VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY (para confirmar que a
//   inscrição existe na tabela push_subscriptions antes de entregar)
//
// Sem as chaves, responde 200 com ok:false — o app nunca quebra por isso.
// Uma inscrição expirada (404/410 do serviço de push) é só informada;
// quem chama pode apagar a inscrição.
//
// Endurecimento (migração 019): antes este endpoint aceitava QUALQUER
// inscrição passada pelo chamador e enviava qualquer título/texto com a
// chave VAPID do app — um relay aberto de push. Agora só entrega quando:
// - o endpoint é de um serviço de push conhecido (FCM, Mozilla, Apple,
//   Windows) e existe na tabela push_subscriptions (ou seja, é de um
//   usuário real do app, registrado pelo próprio aparelho dele);
// - a tag é uma das que o app usa (fallou-follow/gift/invite/message) e
//   o tipo não está desligado nas preferências daquela inscrição;
// - no máximo 5 envios por minuto por endpoint (memória da instância).
// O conteúdo continua vindo do chamador (o app compõe "X te seguiu"),
// limitado a 80/200 caracteres — o remetente real é sempre outro usuário
// do app, nunca um texto livre de fora.

let vapidReady = false;

/** Serviços de push conhecidos (o endpoint precisa ser um deles). */
const PUSH_HOSTS = new Set([
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
]);

function isKnownPushEndpoint(endpoint: string): boolean {
  let host = '';
  try {
    const u = new URL(endpoint);
    if (u.protocol !== 'https:') return false;
    host = u.hostname.toLowerCase();
  } catch {
    return false;
  }
  if (PUSH_HOSTS.has(host)) return true;
  // Windows Notification Service: <id>.notify.windows.com
  return host.endsWith('.notify.windows.com');
}

/** Tags que o app usa (src/lib/push.ts manda `fallou-<tipo>`). */
const ALLOWED_TAGS = new Set([
  'fallou-follow',
  'fallou-gift',
  'fallou-invite',
  'fallou-message',
]);

/** Limite de uso por endpoint (memória da instância, best-effort). */
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 5;
const rateLimitHits = new Map<string, number[]>();

function rateLimited(key: string): boolean {
  const now = Date.now();
  const hits = (rateLimitHits.get(key) ?? []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (hits.length >= RATE_LIMIT_MAX) {
    rateLimitHits.set(key, hits);
    return true;
  }
  hits.push(now);
  rateLimitHits.set(key, hits);
  return false;
}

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

  // Só entrega para endpoints de serviços de push conhecidos, com tag do app.
  if (!isKnownPushEndpoint(sub.endpoint)) {
    res.status(400).json({ ok: false, error: 'endpoint de push desconhecido' });
    return;
  }
  if (!ALLOWED_TAGS.has(tag)) {
    res.status(400).json({ ok: false, error: 'tag inválida' });
    return;
  }
  if (rateLimited(sub.endpoint)) {
    res.status(429).json({ ok: false, reason: 'muitas tentativas, tente de novo em um minuto' });
    return;
  }

  // A inscrição precisa existir na tabela (usuário real do app) e o tipo
  // precisa estar ligado nas preferências dele. Sem Supabase configurado,
  // segue como antes (o app funciona sem ele, em modo local).
  const sbUrl = process.env.VITE_SUPABASE_URL;
  const sbKey = process.env.VITE_SUPABASE_ANON_KEY;
  if (sbUrl && sbKey) {
    try {
      const sb = createClient(sbUrl, sbKey);
      const { data } = await sb
        .from('push_subscriptions')
        .select('types')
        .eq('endpoint', sub.endpoint)
        .maybeSingle();
      if (!data) {
        res.status(403).json({ ok: false, reason: 'inscrição desconhecida' });
        return;
      }
      const type = tag.replace('fallou-', '');
      const types = (data as { types?: Record<string, boolean> | null }).types ?? {};
      if (types[type] === false) {
        res.status(200).json({ ok: false, reason: 'tipo desligado pelo usuário' });
        return;
      }
    } catch {
      // Supabase fora do ar: segue sem a checagem (o push continua
      // funcionando); o endpoint e a tag já foram validados acima.
    }
  }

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
