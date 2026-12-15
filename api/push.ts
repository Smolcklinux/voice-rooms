import type { VercelRequest, VercelResponse } from '@vercel/node';
import webpush from 'web-push';
import { createClient } from '@supabase/supabase-js';

// Push endurecido (teste de invasão 2026-12-12): o chamador não escolhe
// título/texto/URL livres nem as chaves da inscrição. Ele manda o UID do
// destinatário (ou, cliente antigo, o endpoint) e um evento estruturado; o
// servidor busca as inscrições no banco, usa as chaves gravadas, monta o
// texto por modelos fechados, só aceita URL interna e falha fechado sem
// Supabase. Pedidos antigos (title/body) só passam se casarem com os
// textos que o app realmente gerava.
//
// Migração 048: push_subscriptions não é mais legível com a anon key —
// o cliente não lê inscrição de terceiro. A leitura aqui usa
// SUPABASE_SERVICE_ROLE_KEY (só servidor, nunca VITE_*); sem ela, cai
// para a anon key e o push para de entregar depois da 048 (documentado
// no cabeçalho da migração).

let vapidReady = false;
const PUSH_HOSTS = new Set(['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com']);
const ALLOWED_TAGS = new Set(['fallou-follow', 'fallou-gift', 'fallou-invite', 'fallou-message']);
// Todos os 27 presentes do catálogo atual (src/lib/gifts.ts). Nome fora
// da lista continua recusado: push não aceita texto livre do chamador.
// Ao lançar presente novo, adicionar o nome aqui junto.
const GIFT_NAMES = new Set([
  'Rosa', 'Coração', 'Balão de Coração', 'Buquê Apaixonado', 'Pet DJ da Festa',
  'Estrela do Pet', 'Bolo do Pet', 'Diamante', 'Estrela Cadente', 'Foguete',
  'Flor de Cristal', 'Super Foguete', 'Pipoca de Ouro', 'Troféu de Ouro',
  'Alianças do Pet', 'Aviãozinho de Ouro', 'Castelo Fallou', 'Coroa Real',
  'Trevo de Cristal', 'Estrela da Sorte', 'Baú Soberano', 'Iate do Pet',
  'Limousine Neon', 'Helicóptero de Ouro', 'Ilha do Pet', 'Trono do Soberano',
  'Planeta Fallou',
]);
type PushType = 'follow' | 'gift' | 'invite' | 'message';

function isKnownPushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return PUSH_HOSTS.has(host) || host.endsWith('.notify.windows.com');
  } catch {
    return false;
  }
}

const RATE_LIMIT_WINDOW_MS = 60_000;
const rateLimitHits = new Map<string, number[]>();
function rateLimited(key: string, max: number): boolean {
  const now = Date.now();
  if (rateLimitHits.size > 5000) {
    for (const [k, times] of rateLimitHits) {
      if (times.every((t) => now - t >= RATE_LIMIT_WINDOW_MS)) rateLimitHits.delete(k);
    }
    while (rateLimitHits.size > 5000) {
      const oldest = rateLimitHits.keys().next().value as string | undefined;
      if (!oldest) break;
      rateLimitHits.delete(oldest);
    }
  }
  const hits = (rateLimitHits.get(key) ?? []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (hits.length >= max) {
    rateLimitHits.set(key, hits);
    return true;
  }
  hits.push(now);
  rateLimitHits.set(key, hits);
  return false;
}

function clientIp(req: VercelRequest): string {
  const forwarded = req.headers['x-forwarded-for'];
  const first = Array.isArray(forwarded) ? forwarded[0] : (forwarded ?? '').split(',')[0];
  return (first ?? '').trim() || req.socket?.remoteAddress || 'unknown';
}

function setupVapid(): boolean {
  if (vapidReady) return true;
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return false;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT ?? 'mailto:suporte@fallou.chat', pub, priv);
  vapidReady = true;
  return true;
}

function cleanLabel(raw: unknown, max: number, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const clean = raw
    .replace(/[\x00-\x1F\x7F\u202A-\u202E\u2066-\u2069]/g, ' ')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
  return clean || fallback;
}

interface PushEvent {
  actorName?: unknown;
  roomName?: unknown;
  roomCode?: unknown;
  giftName?: unknown;
  count?: unknown;
  variant?: unknown;
}

interface PushBody {
  subscription?: { endpoint?: string };
  endpoint?: string;
  /** Destinatário (cliente novo): servidor busca as inscrições dele. */
  targetUid?: unknown;
  event?: PushEvent;
  title?: string;
  body?: string;
  tag?: string;
  url?: string;
}

function buildNotification(type: PushType, event: PushEvent): { title: string; body: string; url: string } | null {
  const actor = cleanLabel(event.actorName, 20, 'Alguém');
  const room = cleanLabel(event.roomName, 40, 'uma sala');
  switch (type) {
    case 'follow':
      return { title: 'Novo seguidor', body: `${actor} começou a seguir você.`, url: '/' };
    case 'message':
      return { title: `Mensagem de ${actor}`, body: 'Você recebeu uma nova mensagem.', url: '/' };
    case 'gift': {
      const giftName = typeof event.giftName === 'string' ? event.giftName : '';
      if (!GIFT_NAMES.has(giftName)) return null;
      const countRaw = Number(event.count ?? 1);
      const count = Number.isInteger(countRaw) && countRaw >= 1 && countRaw <= 1000 ? countRaw : 1;
      return {
        title: 'Presente recebido',
        body: `${actor} te enviou ${count > 1 ? `${count}× ${giftName}` : giftName} na sala ${room}.`,
        url: '/',
      };
    }
    case 'invite': {
      if (event.variant === 'entered') {
        return { title: 'Alguém entrou na sua sala', body: `${actor} entrou na sala ${room}.`, url: '/' };
      }
      const code = typeof event.roomCode === 'string' ? event.roomCode.trim().toUpperCase() : '';
      return {
        title: 'Convite para sala',
        body: `${actor} te convidou para a sala ${room}.`,
        url: /^[A-Z0-9]{6}$/.test(code) ? `/?sala=${code}` : '/',
      };
    }
  }
}

function legacyEvent(type: PushType, title: string, body: string): PushEvent | null {
  const t = title.slice(0, 80);
  const b = body.slice(0, 200);
  if (type === 'follow' && t === 'Novo seguidor') {
    const m = b.match(/^(.{1,20}) começou a seguir você\.$/);
    return m ? { actorName: m[1] } : null;
  }
  if (type === 'message') {
    const m = t.match(/^Mensagem de (.{1,20})$/);
    return m ? { actorName: m[1] } : null;
  }
  if (type === 'gift' && t === 'Presente recebido') {
    const m = b.match(/^(.{1,20}) te enviou (?:(\d{1,4})× )?(.+) na sala (.{1,40})\.$/);
    return m ? { actorName: m[1], count: m[2] ? Number(m[2]) : 1, giftName: m[3], roomName: m[4] } : null;
  }
  if (type === 'invite' && t === 'Convite para sala') {
    const m = b.match(/^(.{1,20}) te convidou para a sala (.{1,40})\.$/);
    return m ? { actorName: m[1], roomName: m[2], variant: 'invited' } : null;
  }
  if (type === 'invite' && t === 'Alguém entrou na sua sala') {
    const m = b.match(/^(.{1,20}) entrou na sala (.{1,40})\.$/);
    return m ? { actorName: m[1], roomName: m[2], variant: 'entered' } : null;
  }
  return null;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Sem CORS aberto: o app chama same-origin (auditoria 2026-12-13).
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
  const endpoint =
    typeof payload.endpoint === 'string'
      ? payload.endpoint
      : typeof payload.subscription?.endpoint === 'string'
        ? payload.subscription.endpoint
        : '';
  const targetUidRaw =
    typeof payload.targetUid === 'string' || typeof payload.targetUid === 'number'
      ? String(payload.targetUid).trim()
      : '';
  const targetUid = /^(?:[1-9]|[1-4]\d|50|[1-9]\d{7})$/.test(targetUidRaw)
    ? Number(targetUidRaw)
    : null;
  const tag = String(payload.tag ?? '').slice(0, 40);
  if (targetUid === null && (!endpoint || endpoint.length > 1000 || !isKnownPushEndpoint(endpoint))) {
    res.status(400).json({ ok: false, error: 'endpoint de push desconhecido' });
    return;
  }
  if (!ALLOWED_TAGS.has(tag)) {
    res.status(400).json({ ok: false, error: 'tag inválida' });
    return;
  }
  const type = tag.replace('fallou-', '') as PushType;

  let event: PushEvent | null = payload.event && typeof payload.event === 'object' ? payload.event : null;
  if (!event) {
    event = legacyEvent(type, String(payload.title ?? ''), String(payload.body ?? ''));
    if (event && type === 'invite' && typeof payload.url === 'string') {
      const m = payload.url.match(/^\/?\?sala=([A-Za-z0-9]{6})$/);
      if (m) event.roomCode = m[1];
    }
  }
  const notification = event ? buildNotification(type, event) : null;
  if (!notification) {
    res.status(400).json({ ok: false, error: 'evento de push inválido' });
    return;
  }
  if (!setupVapid()) {
    res.status(200).json({ ok: false, reason: 'push não configurado no servidor' });
    return;
  }
  if (
    rateLimited(`ip:${clientIp(req)}`, 30) ||
    (endpoint && rateLimited(`endpoint:${endpoint}`, 5)) ||
    (targetUid !== null && rateLimited(`target:${targetUid}`, 10))
  ) {
    res.status(429).json({ ok: false, reason: 'muitas tentativas, tente de novo em um minuto' });
    return;
  }

  const sbUrl = process.env.VITE_SUPABASE_URL;
  const sbKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY;
  if (!sbUrl || !sbKey) {
    res.status(200).json({ ok: false, reason: 'push não configurado no servidor' });
    return;
  }

  interface StoredSub {
    endpoint?: unknown;
    p256dh?: unknown;
    auth?: unknown;
    types?: Record<string, boolean> | null;
  }
  let stored: StoredSub[];
  try {
    const sb = createClient(sbUrl, sbKey, { auth: { persistSession: false } });
    const query = sb.from('push_subscriptions').select('endpoint,p256dh,auth,types');
    const { data, error } =
      targetUid !== null
        ? await query.eq('uid', targetUid).limit(10)
        : await query.eq('endpoint', endpoint).limit(1);
    if (error) throw error;
    stored = (data ?? []) as StoredSub[];
  } catch {
    res.status(200).json({ ok: false, reason: 'não consegui confirmar a inscrição' });
    return;
  }
  const usable = stored.filter(
    (sub) =>
      typeof sub.endpoint === 'string' &&
      sub.endpoint.length <= 1000 &&
      isKnownPushEndpoint(sub.endpoint) &&
      typeof sub.p256dh === 'string' &&
      typeof sub.auth === 'string' &&
      !(sub.types && sub.types[type] === false),
  );
  if (usable.length === 0) {
    // Sem inscrição, inscrição desconhecida ou tipo desligado: para o
    // chamador é o mesmo silêncio (não vira oráculo de quem tem push).
    res.status(200).json({ ok: false, reason: 'sem inscrição ativa' });
    return;
  }

  let sent = 0;
  let expired = 0;
  await Promise.all(
    usable.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint as string,
            keys: { p256dh: sub.p256dh as string, auth: sub.auth as string },
          },
          JSON.stringify({ ...notification, tag }),
        );
        sent += 1;
      } catch (err) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) expired += 1;
      }
    }),
  );
  if (sent > 0) {
    res.status(200).json({ ok: true, sent });
  } else if (expired === usable.length) {
    res.status(200).json({ ok: false, reason: 'inscrição expirada' });
  } else {
    res.status(200).json({ ok: false, reason: 'falha ao enviar' });
  }
}
