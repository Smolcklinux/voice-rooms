import type { VercelRequest, VercelResponse } from '@vercel/node';
import * as webpush from 'web-push';
import { clientIp, rateLimited, requireActor } from './_server.js';
import {
  buildPushPayload,
  inviteRoomUrl,
  isDeliverablePushEndpoint,
  validPetId,
  validRoomCode,
} from '../src/lib/pushBridge.js';

// Push autenticado (Lote 6 — V21; validador lote4 S21 e lote5 #23).
// - accessToken obrigatório; ator/nome saem do perfil da sessão.
//   Sem caminho legado por endpoint, sem título/corpo livres.
// - targetUid obrigatório, diferente do ator, cadastro completo.
// - Bloqueio conferido no servidor: se o destinatário bloqueou o
//   remetente, nada é enviado (resposta silenciosa ok/sent:0).
//   UID 1 é imune: bloqueio nunca barra push do UID 1.
// - Evento só nasce de fato gravado recente: follow existente, DM
//   recente ator→alvo, presente recente em gifts_log, convite de
//   sala pendente/recente, presença recente do alvo na sala do
//   ator (entrada), ou entrega de cristais recente em admin_grants
//   (recompensa — ator SÓ o UID 1, valor lido do banco, nunca do
//   cliente; dedupe por reward:<id da entrega>). Nome da
//   sala/presente derivados do banco; sala privada/com senha não
//   vira anúncio clicável com código.
// - Mesmo fato NÃO repete (B7): o fato é reclamado em
//   push_deliveries (migração 066) antes de enviar; chamada
//   repetida dentro da janela de prova devolve duplicate/sent:0.
// - VAPID_SUBJECT é variável OBRIGATÓRIA (mailto:/https: real do
//   responsável): sem ela, erro honesto de não configurado —
//   nenhum e-mail de suporte inventado no código.
// - Sem chave de servidor: falha fechado (nunca anon).
// - Híbrido: payload {type/tipo, pet, url, tag, actions} de modelo
//   fechado (pushBridge), sem texto de DM; botão Entrar/Responder só
//   para URL interna. Inscrição UnifiedPush (types.channel ou coluna
//   channel, migração 104) recebe pelo mesmo Web Push
//   (VAPID+criptografia) só no endpoint FCM do distribuidor
//   embutido — distribuidor externo/credencial/porta arbitrária
//   são recusados na entrega (anti-SSRF, lote 1 só-FCM).

let vapidReady = false;

type PushType = 'follow' | 'gift' | 'invite' | 'message' | 'room-entry' | 'reward';

function setupVapid(): boolean {
  if (vapidReady) return true;
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT?.trim();
  // Sem VAPID_SUBJECT válido não há push: o contato do responsável
  // é pendência do Gabriel, nunca um e-mail inventado aqui (B7).
  if (!pub || !priv || !subject ||
      !(/^(mailto:|https:\/\/)/.test(subject))) return false;
  webpush.setVapidDetails(subject, pub, priv);
  vapidReady = true;
  return true;
}

interface PushBody {
  accessToken?: unknown;
  targetUid?: unknown;
  type?: unknown;
  roomCode?: unknown;
  giftLogId?: unknown;
  grantId?: unknown;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Método não permitido' });
    return;
  }
  if (!setupVapid()) {
    res.status(503).json({ ok: false, code: 'push_not_configured', error: 'Push não configurado no servidor (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY e VAPID_SUBJECT são obrigatórias).' });
    return;
  }
  const body = (req.body ?? {}) as PushBody;
  const type = typeof body.type === 'string' ? (body.type as PushType) : null;
  const targetUid = Number(body.targetUid);
  if (!type || !['follow', 'gift', 'invite', 'message', 'room-entry', 'reward'].includes(type) ||
      !Number.isInteger(targetUid) || targetUid <= 0) {
    res.status(400).json({ ok: false, code: 'push_invalid', error: 'Pedido de push inválido.' });
    return;
  }
  if (rateLimited(`push-ip:${clientIp(req)}`, 60, 60_000)) {
    res.status(429).json({ ok: false, code: 'rate_limited', error: 'Muitos pushes em pouco tempo.' });
    return;
  }
  const auth = await requireActor(body.accessToken);
  if (!auth.ok) {
    res.status(auth.status).json({ ok: false, code: auth.code, error: auth.error });
    return;
  }
  const { actor, admin } = auth;
  if (targetUid === actor.uid) {
    res.status(200).json({ ok: true, sent: 0 });
    return;
  }
  if (rateLimited(`push-actor:${actor.uid}`, 30, 60_000) ||
      rateLimited(`push-pair:${actor.uid}:${targetUid}`, 10, 60_000)) {
    res.status(429).json({ ok: false, code: 'rate_limited', error: 'Muitos pushes em pouco tempo.' });
    return;
  }
  const { data: target } = await admin.from('profiles')
    .select('uid,display_name,pet_id,registration_complete,banned_at,banned_until')
    .eq('uid', targetUid).maybeSingle();
  if (!target || !(target as { registration_complete?: boolean }).registration_complete) {
    res.status(200).json({ ok: true, sent: 0 });
    return;
  }
  // Bloqueio no servidor (S21/#23): quem bloqueou o remetente não
  // recebe push dele. UID 1 imune.
  if (actor.uid !== 1) {
    const { data: block } = await admin.from('blocked_users')
      .select('blocker_uid').eq('blocker_uid', targetUid)
      .eq('blocked_uid', actor.uid).limit(1);
    if (Array.isArray(block) && block.length > 0) {
      res.status(200).json({ ok: true, sent: 0 });
      return;
    }
  }

  const actorName = (actor.display_name ?? 'Alguém').slice(0, 20);
  const since = new Date(Date.now() - 10 * 60_000).toISOString();
  let title = 'Fallou';
  let text = '';
  let url = '/';
  let proven = false;
  let factKey: string | null = null;
  let enteredUid: number | null = null;
  let enteredPet: unknown = null;

  if (type === 'follow') {
    const { data } = await admin.from('follows').select('id')
      .eq('follower_uid', actor.uid).eq('following_uid', targetUid)
      .gt('created_at', since)
      .order('created_at', { ascending: false }).limit(1);
    proven = Array.isArray(data) && data.length > 0;
    if (proven) factKey = `follow:${(data as { id: string }[])[0].id}`;
    title = 'Novo seguidor';
    text = `${actorName} começou a te seguir.`;
    url = `/?perfil=${actor.uid}`;
  } else if (type === 'message') {
    const { data } = await admin.from('direct_messages').select('id')
      .eq('from_uid', actor.uid).eq('to_uid', targetUid)
      .gt('created_at', since)
      .order('created_at', { ascending: false }).limit(1);
    proven = Array.isArray(data) && data.length > 0;
    if (proven) factKey = `message:${(data as { id: string }[])[0].id}`;
    title = actorName;
    // Sem prévia/texto da DM: só o aviso genérico. O toque e o botão
    // Responder abrem a conversa (?conversa=UID, tratado no App).
    text = 'Te mandou uma mensagem.';
    url = `/?conversa=${actor.uid}`;
  } else if (type === 'gift') {
    let query = admin.from('gifts_log')
      .select('id,gift_id,room_id,created_at')
      .eq('from_uid', actor.uid).eq('to_uid', targetUid)
      .gt('created_at', since).order('created_at', { ascending: false })
      .limit(1);
    if (typeof body.giftLogId === 'string') {
      query = query.eq('id', body.giftLogId);
    }
    const { data } = await query;
    proven = Array.isArray(data) && data.length > 0;
    if (proven) factKey = `gift:${(data as { id: string }[])[0].id}`;
    title = 'Presente recebido';
    text = `${actorName} te mandou um presente.`;
    url = '/';
  } else if (type === 'invite') {
    const { data } = await admin.from('room_invites')
      .select('id,room_code,room_name')
      .eq('from_uid', actor.uid).eq('to_uid', targetUid)
      .eq('status', 'pending').gt('created_at', since)
      .order('created_at', { ascending: false }).limit(1);
    proven = Array.isArray(data) && data.length > 0;
    if (proven) factKey = `invite:${(data as { id: string }[])[0].id}`;
    const roomName = proven
      ? String((data as { room_name?: unknown }[])[0].room_name ?? 'uma sala').slice(0, 40)
      : 'uma sala';
    title = 'Convite para sala';
    text = `${actorName} te convidou para ${roomName}.`;
    // Botão Entrar abre a sala do convite provado (código do banco,
    // nunca o declarado pelo cliente) SÓ se a sala for pública e
    // sem senha (fiscal item 5): privada/com senha não entrega o
    // código no payload — url='/'. Sala não encontrada idem.
    const inviteCode = proven
      ? validRoomCode((data as { room_code?: unknown }[])[0].room_code)
      : null;
    if (inviteCode) {
      const { data: inviteRoom } = await admin.from('rooms')
        .select('is_public,has_password')
        .eq('code', inviteCode).maybeSingle();
      url = inviteRoomUrl(
        inviteRoom as { is_public?: unknown; has_password?: unknown } | null,
        inviteCode,
      );
    } else {
      url = '/';
    }
  } else if (type === 'reward') {
    // Recompensa do painel: distribuir diamantes é só do UID 1, e o
    // push segue a mesma trava. Fato = entrega recente de cristais
    // em admin_grants para o alvo, criada pelo UID 1; valor e texto
    // nascem do banco (cliente só aponta a entrega, se apontar).
    if (actor.uid === 1) {
      let query = admin.from('admin_grants')
        .select('id,amount,created_at')
        .eq('to_uid', targetUid).eq('kind', 'crystals')
        .eq('created_by', 1)
        .gt('created_at', since)
        .order('created_at', { ascending: false }).limit(1);
      if (typeof body.grantId === 'string' &&
          /^[0-9a-fA-F-]{36}$/.test(body.grantId)) {
        query = query.eq('id', body.grantId);
      }
      const { data } = await query;
      const grant = Array.isArray(data) && data.length > 0
        ? (data as { id: string; amount?: unknown }[])[0]
        : null;
      const amount = grant ? Number(grant.amount) : NaN;
      if (grant && Number.isInteger(amount) && amount >= 1 && amount <= 10_000_000) {
        proven = true;
        factKey = `reward:${grant.id}`;
        title = 'Recompensa recebida';
        text = `+${amount.toLocaleString('pt-BR')} cristais de recompensa do Fallou Oficial.`;
        url = '/?carteira=1';
      }
    }
  } else if (type === 'room-entry') {
    // Quem chama de verdade é quem ENTROU, avisando o dono
    // (App.tsx): ator = visitante recente, alvo = dono da sala.
    // A direção antiga (alvo entrou na minha sala) fica como
    // segunda prova. Presença provada por joined_at recente —
    // room_members.last_seen_at é da 063 (não aplicada) e a
    // consulta antiga errava sempre em produção.
    const wantedCode = typeof body.roomCode === 'string'
      ? body.roomCode.trim().toUpperCase() : '';
    let roomQuery = admin.from('rooms')
      .select('id,code,title,is_public,has_password,owner_uid')
      .eq('owner_uid', targetUid);
    if (/^[A-Z0-9]{6}$/.test(wantedCode)) {
      roomQuery = roomQuery.eq('code', wantedCode);
    }
    const { data: targetRoom } = await roomQuery.maybeSingle();
    if (targetRoom) {
      const { data } = await admin.from('room_members')
        .select('id,uid,joined_at')
        .eq('room_id', (targetRoom as { id: string }).id)
        .eq('uid', actor.uid)
        .gt('joined_at', since).limit(1);
      proven = Array.isArray(data) && data.length > 0;
      if (proven) {
        const m = (data as { id: string; joined_at?: string }[])[0];
        factKey = `room-entry:${m.id}:${m.joined_at ?? ''}`;
      }
      title = 'Alguém entrou na sua sala';
      text = `${actorName} entrou na sua sala.`;
      enteredUid = actor.uid;
      enteredPet = actor.pet_id;
      const roomCode = validRoomCode((targetRoom as { code?: unknown }).code);
      url = roomCode ? `/?sala=${roomCode}` : '/';
    }
    if (!proven) {
      const { data: myRoom } = await admin.from('rooms')
        .select('id,code,title,is_public,has_password')
        .eq('owner_uid', actor.uid).maybeSingle();
      if (myRoom) {
        const { data } = await admin.from('room_members')
          .select('id,uid,joined_at')
          .eq('room_id', (myRoom as { id: string }).id)
          .eq('uid', targetUid)
          .gt('joined_at', since).limit(1);
        proven = Array.isArray(data) && data.length > 0;
        if (proven) {
          const m = (data as { id: string; joined_at?: string }[])[0];
          factKey = `room-entry:${m.id}:${m.joined_at ?? ''}`;
        }
        title = 'Alguém entrou na sua sala';
        text = `${(target as { display_name?: string }).display_name ?? 'Alguém'} entrou na sua sala.`;
        enteredUid = targetUid;
        enteredPet = (target as { pet_id?: unknown }).pet_id;
        const myCode = validRoomCode((myRoom as { code?: unknown }).code);
        url = myCode ? `/?sala=${myCode}` : '/';
      }
    }
  }
  if (!proven || !factKey) {
    res.status(403).json({ ok: false, code: 'event_unproven', error: 'Evento de push sem prova no servidor.' });
    return;
  }

  // Dedupe por fato (B7): reclama antes de enviar. Conflito de
  // chave = este fato já virou push; não repete.
  const { error: claimError } = await admin.from('push_deliveries')
    .insert({
      fact_key: factKey,
      actor_uid: actor.uid,
      target_uid: targetUid,
      push_type: type,
    });
  // push_deliveries é da 066/102: sem a tabela, o dedupe não existe
  // — mas o fato já foi provado no banco, há rate-limit por ator/par
  // e throttle no cliente. Enviar sem dedupe é melhor que push morto;
  // a ponte 102 cria a tabela e o dedupe volta sozinho (head 3cd197e).
  let dedupeClaimed = !claimError;
  if (claimError) {
    const claimCode = (claimError as { code?: string }).code ?? '';
    const claimMsg = (claimError as { message?: string }).message ?? '';
    if (claimCode === '23505') {
      res.status(200).json({ ok: true, sent: 0, duplicate: true });
      return;
    }
    const tableMissing = claimCode === '42P01' || claimCode === 'PGRST205'
      || /push_deliveries/.test(claimMsg);
    if (!tableMissing) {
      res.status(503).json({ ok: false, code: 'push_dedupe_failed', error: 'Não consegui conferir o envio agora.' });
      return;
    }
    dedupeClaimed = false;
  }

  // Coluna channel só existe após a migração 104; antes
  // dela o canal viaja em types.channel. Tenta com a coluna e, se o
  // schema não a tiver, relê sem ela (nunca quebra a entrega web).
  // Tipo explícito com channel opcional: a resposta do fallback
  // (sem a coluna) é atribuível sem erro de tipo (fiscal item 6;
  // conferido por `npm run typecheck:api`).
  interface PushSubRow {
    endpoint: string;
    p256dh: string;
    auth: string;
    types?: Record<string, boolean | string> | null;
    channel?: string | null;
  }
  type SubsQuery = {
    data: PushSubRow[] | null;
    error: { code?: string; message?: string } | null;
  };
  let subsQuery = (await admin
    .from('push_subscriptions')
    .select('endpoint,p256dh,auth,types,channel')
    .eq('uid', targetUid)) as unknown as SubsQuery;
  const channelColumnMissing =
    subsQuery.error &&
    ((subsQuery.error as { code?: string }).code === '42703' ||
      (subsQuery.error as { code?: string }).code === 'PGRST204' ||
      /channel/.test(subsQuery.error.message ?? ''));
  if (channelColumnMissing) {
    subsQuery = (await admin
      .from('push_subscriptions')
      .select('endpoint,p256dh,auth,types')
      .eq('uid', targetUid)) as unknown as SubsQuery;
  }
  const { data: subs, error: subsError } = subsQuery;
  if (subsError || !Array.isArray(subs) || subs.length === 0) {
    // Nada entregue: libera a reclamação para tentativa futura
    // legítima (ex.: alvo assina o push depois).
    if (dedupeClaimed) {
      await admin.from('push_deliveries').delete()
        .eq('fact_key', factKey);
    }
    res.status(200).json({ ok: true, sent: 0 });
    return;
  }
  // Pet de quem gerou o evento (room-entry: quem entrou). Tag por
  // pessoa: DMs de remetentes diferentes não se apagam na barra.
  const pet = validPetId(
    type === 'room-entry' ? enteredPet : actor.pet_id,
  );
  const payload = JSON.stringify(buildPushPayload({
    type,
    pet,
    title,
    body: text,
    url,
    tag: type === 'reward' && factKey
      ? `fallou-${factKey}`
      : `fallou-${type}-${type === 'room-entry' ? (enteredUid ?? targetUid) : actor.uid}`,
  }));
  let sent = 0;
  for (const sub of subs) {
    const channel = sub.channel ?? sub.types?.channel;
    if (!isDeliverablePushEndpoint(sub.endpoint, channel)) continue;
    const prefKey = type === 'room-entry' ? 'invite' : type;
    if (sub.types && sub.types[prefKey] === false) continue;
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        payload,
      );
      sent += 1;
    } catch {
      // Inscrição morta/expirada: segue para as outras.
    }
  }
  if (sent === 0 && dedupeClaimed) {
    await admin.from('push_deliveries').delete()
      .eq('fact_key', factKey);
  }
  res.status(200).json({ ok: true, sent });
}
