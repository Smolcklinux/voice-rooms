// Sala privada com PIN 4–6 + "estou em festa" (Gabriel, 2026-12-22;
// ponte 093). Comportamento das regras puras + amarras cliente/SQL/API.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const {
  sanitizeRoomPin, isValidRoomPin, isWeakRoomPin, needsRoomPassword,
  partyPillLabel, partyRoomStub, decideRoomEntry, entryInfoRoom,
  gateRoomForDisplay, requestRoomJoin, shouldPollParty,
} = await import('../src/lib/roomPassword.ts');

// PIN 4–6 dígitos, fraco recusado, sanitização corta em 6.
assert.equal(sanitizeRoomPin('73a9281'), '739281');
assert.equal(sanitizeRoomPin('7392819'), '739281');
for (const pin of ['7392', '73928', '739281']) {
  assert.equal(isValidRoomPin(pin), true, pin);
  assert.equal(isWeakRoomPin(pin), false, pin);
}
for (const pin of ['739', '7392819', '73a2', '']) {
  assert.equal(isValidRoomPin(pin), false, pin);
}
for (const pin of ['1234', '1111', '123456', '121212', '654321', '2580']) {
  assert.equal(isWeakRoomPin(pin), true, `fraco ${pin}`);
}

// Quem digita: visitante e moderador; dono e UID 1 direto.
const sala = { hasPassword: true, hostUid: '100000' };
assert.equal(needsRoomPassword(sala, '100001'), true);
assert.equal(needsRoomPassword(sala, '100002'), true, 'moderador digita');
assert.equal(needsRoomPassword(sala, '100000'), false, 'dono direto');
assert.equal(needsRoomPassword(sala, '1'), false, 'UID 1 sempre');
assert.equal(needsRoomPassword({ hasPassword: false, hostUid: '100000' }, '100001'), false);

// Festa: rótulo e stub sem vazar nome/dono de sala trancada.
const festa = {
  inParty: true, roomCode: '100100', roomName: null, hostUid: null,
  hasPassword: true, isPrivate: true, canEnter: true,
};
// Gabriel, 2026-12-22: presença discreta, só "Em festa" — nunca
// anunciar no perfil que a sala tem PIN/senha.
assert.equal(partyPillLabel(festa, false), 'Em festa');
assert.equal(partyPillLabel(festa, true), 'Em festa');
assert.equal(partyPillLabel({ ...festa, hasPassword: false }, false), 'Em festa');
const stub = partyRoomStub(festa);
assert.equal(stub.code, '100100');
assert.equal(stub.name, 'Sala protegida');
assert.equal(stub.hostUid, '');
assert.equal(stub.hasPassword, true);
assert.equal(partyRoomStub({ ...festa, inParty: false }), null);

const profile = read('../src/components/UserProfile.tsx');
const gate = read('../src/components/RoomPasswordGate.tsx');
const edit = read('../src/components/RoomEdit.tsx');
const app = read('../src/App.tsx');
const db = read('../src/lib/db.ts');
const sql = read('../supabase/migrations/093_ponte_sala_privada_pin.sql');
const token = read('../api/livekit-token.ts');

// Perfil: pill embaixo do nome, toque pelo portão do App.
assert.match(profile, /data-testid="userprofile-party-pill"/);
assert.match(profile, /aria-label="Em festa\. Tocar para entrar na sala\."/);
assert.doesNotMatch(profile, /Está em festa em sala com PIN/);
assert.doesNotMatch(profile, /aria-label="com PIN"/);
assert.doesNotMatch(profile, /Está em festa · com PIN|Estou em festa · com PIN/);
assert.doesNotMatch(profile, /Sala com PIN|Entrar com PIN|aria-label="com senha"/,
  'cartão da sala no perfil também não anuncia PIN');
assert.match(profile, /rounded-full bg-paper\/5 px-2\.5 py-1 text-xs leading-none text-faint/,
  'pill discreta do DEPOIS marcado: escura, pequena, texto apagado');
assert.match(profile, /bg-emerald-400/, 'ponto verde da presença');
assert.doesNotMatch(profile, /text-\[#67e8f9\] underline/,
  'sem texto ciano sublinhado chamando atenção');
assert.match(profile, /getPartyStatus\(contact\.uid\)/);
assert.match(profile, /partyRoomStub\(party, \{/);
assert.ok(
  profile.indexOf('{displayName}') < profile.indexOf('userprofile-party-pill'),
  'pill fica embaixo do nome');
{
  const depoisDoNome = profile.slice(profile.indexOf('{displayName}'));
  assert.ok(
    depoisDoNome.indexOf('userprofile-party-pill') <
      depoisDoNome.indexOf('UID:'),
    'pill antes do UID, logo abaixo do nome');
}

// Tela do PIN: 6 casas mascaradas, 4–6 aceitos, recusa genérica.
assert.match(gate, /type="password"/);
assert.match(gate, /4 a 6 dígitos/);
assert.match(gate, /Você não pode entrar nesta sala agora/);
assert.doesNotMatch(gate, /Ex\.: 1234/);
assert.match(edit, /PIN da sala \(4 a 6 dígitos\)/);
assert.match(edit, /isWeakRoomPin/);
assert.doesNotMatch(edit, /Ex\.: 1234/);

// App: sala trancada escondida abre só a tela do PIN.
assert.match(app, /setPasswordRoom\(\{ room: decision\.room, isHost: false \}\)/);

// Cliente nunca recebe PIN/hash; estados denied/locked tratados.
assert.doesNotMatch(db, /pin_hash/);
assert.match(db, /status === 'denied'/);
assert.match(db, /profile_party_status/);
assert.match(db, /room_entry_info/);

// SQL: bcrypt custo 10, trava por usuário/IP/sala, passe 45min por
// versão, banido antes do PIN, painel só remove, UID 1 protegido.
assert.match(sql, /gen_salt\('bf', 10\)/);
assert.match(sql, /'u:' \|\| me/);
assert.match(sql, /'ip:' \|\| v_ip/);
assert.match(sql, /'room:' \|\| v_room\.code/);
assert.match(sql, /interval '45 minutes'/);
assert.match(sql, /pin_version/);
assert.match(sql, /falou_pin_denied/);
assert.match(sql, /admin_room_pin_clear/);
assert.match(sql, /UID 2\/3 não removem PIN de sala de UID 1–3/);
assert.match(sql, /profile_party_status/);
// Policies sala privada/chat fechadas + presença não autoriza.
assert.match(sql, /falou_pin_can_access_room/);
assert.match(sql, /create policy "rooms select 093"/);
assert.match(sql, /create policy "messages select 093"/);
assert.match(sql, /create policy "room_members select 093"/);
assert.match(sql, /Presença NÃO autoriza/);
assert.match(token, /grantGrace/, 'renovação de passe só com graça curta');
assert.doesNotMatch(token, /!room\.is_public && !memberFresh/,
  'token: presença não autoriza sala privada');
assert.doesNotMatch(sql, /pin_hash\s+text[^,]*,\s*\n\s*pin\s/);
assert.ok(!/select[^;]*pin_hash[^;]*return/i.test(sql), 'hash não é devolvido');

// API de voz: passe por versão, renovação só com presença viva,
// PIN satisfaz sala privada.
assert.match(token, /pin_version/);
assert.match(token, /memberFresh/);
assert.match(token, /pinGrantOk/);
assert.match(token, /password_required', 'Sala protegida por PIN\.'/);

// ---- Correções do validador (cliente 63 -> caminhos 1-5) ----
const entryBase = {
  code: '100100', name: null, hostUid: null, hostName: null,
  isPrivate: true, hasPassword: true, authorized: false, canEnter: true,
  roomId: null,
};
const stubPrivada = { ...stub, name: 'Nome Vazado', hostName: 'Dona', hostUid: '100000', coverUrl: 'https://x/capa.jpg' };

// 2) privada sem PIN: seguidor autorizado entra; sem autorização,
//    decisão própria (não erro falso de PIN).
assert.equal(decideRoomEntry(stub, { ...entryBase, hasPassword: false, authorized: true, name: 'Festa', hostUid: '100000' }, '100001').action,
  'enter-authorized', 'seguidor em privada sem PIN entra');
assert.equal(decideRoomEntry(stub, { ...entryBase, hasPassword: false }, '100004').action,
  'private-no-pin', 'estranho em privada sem PIN não cai em erro de PIN');
// 4) passe válido: autorizado entra sem gate; PIN recém-conferido
//    sem entry_info confere fresca, não reabre gate em loop.
assert.equal(decideRoomEntry(stub, { ...entryBase, authorized: true, name: 'Festa', hostUid: '100000' }, '100001').action,
  'enter-authorized', 'passe de 45min respeitado, sem PIN de novo');
assert.equal(decideRoomEntry(stub, null, '100001', true).action, 'check-fresh',
  'desbloqueou: reconfere sala fresca, nunca objeto velho');
// 5) código/convite/deep-link privada+PIN: gate sanitizado.
{
  const d = decideRoomEntry(stubPrivada, entryBase, '100001');
  assert.equal(d.action, 'gate');
  assert.equal(d.room.name, 'Sala protegida');
  assert.equal(d.room.hostUid, '');
  assert.equal(d.room.coverUrl, undefined);
}
// 6) gate não exibe nome/dono/capa de privada, venha de onde vier;
//    pública com PIN mantém nome; dono/UID 1 veem a própria.
assert.equal(gateRoomForDisplay(stubPrivada, '100001').name, 'Sala protegida');
assert.equal(gateRoomForDisplay(stubPrivada, '100001').hostName, '');
assert.equal(gateRoomForDisplay(stubPrivada, '100001').coverUrl, undefined);
assert.equal(gateRoomForDisplay({ ...stubPrivada, isPrivate: false }, '100001').name, 'Nome Vazado');
assert.equal(gateRoomForDisplay(stubPrivada, '100000').name, 'Nome Vazado', 'dono vê a própria');
assert.equal(gateRoomForDisplay(stubPrivada, '1').name, 'Nome Vazado', 'UID 1 vê');
// entryInfoRoom autorizado usa nome/dono/id frescos, sem capa
// privada: dbId do servidor liga membros/heartbeat/chat/cadeiras
// (privada autorizada não entra mais em stub sem dbId).
{
  const r = entryInfoRoom({ ...entryBase, authorized: true, name: 'Festa da Dona', hostUid: '100000', hostName: 'Dona', roomId: 'uuid-fresco' }, { ...stubPrivada, dbId: 'uuid-velho' });
  assert.equal(r.name, 'Festa da Dona');
  assert.equal(r.hostUid, '100000');
  assert.equal(r.dbId, 'uuid-fresco', 'dbId fresco do entry_info autorizado');
  assert.equal(r.coverUrl, undefined, 'capa de privada não viaja no stub');
  // Seguidor/convite em privada SEM PIN autorizado: completa.
  const semPin = entryInfoRoom(
    { ...entryBase, hasPassword: false, authorized: true, name: 'Festa da Dona', hostUid: '100000', hostName: 'Dona', roomId: 'uuid-fresco' });
  assert.equal(semPin.dbId, 'uuid-fresco');
  assert.equal(semPin.hasPassword, false);
  // Não autorizado: nem nome/dono, nem id — mesmo se viesse id
  // ou o objeto base tivesse um.
  const porta = entryInfoRoom({ ...entryBase, roomId: 'uuid-vazado' }, { ...stubPrivada, dbId: 'uuid-velho' });
  assert.equal(porta.name, 'Sala protegida');
  assert.equal(porta.hostUid, '');
  assert.equal(porta.dbId, undefined, 'não autorizado sem id sensível');
  assert.equal(gateRoomForDisplay({ ...stubPrivada, dbId: 'uuid-velho' }, '100001').dbId,
    undefined, 'gate de privada tira o id');
}
// Convite NÃO fura PIN: entry_info de convidado com PIN vem não
// autorizado -> gate; sem PIN vem autorizado -> entra.
assert.equal(decideRoomEntry(stub, entryBase, '100006').action, 'gate',
  'convidado em sala com PIN digita o PIN');
assert.equal(decideRoomEntry(stub,
  { ...entryBase, hasPassword: false, authorized: true, name: 'Festa', hostUid: '100000', roomId: 'uuid-fresco' },
  '100006').action, 'enter-authorized', 'convidado sem PIN entra');
// banido/lista negra: canEnter=false recusa antes de tudo.
assert.equal(decideRoomEntry(stub, { ...entryBase, canEnter: false, authorized: true }, '100003').action,
  'denied', 'banido não entra nem com passe/seguidor');
// 3) dono pela pill: stub preserva host; festa em sala alheia não.
assert.equal(partyRoomStub(festa, { meUid: '100000', targetUid: '100000', myRoomCode: '100100' }).hostUid,
  '100000', 'dono pela pill continua dono, sem PIN');
assert.equal(partyRoomStub(festa, { meUid: '100000', targetUid: '100000', myRoomCode: '999999' }).hostUid,
  '', 'minha festa em sala alheia não me faz dono');
assert.equal(partyRoomStub(festa, { meUid: '100001', targetUid: '100000', myRoomCode: '100100' }).hostUid,
  '', 'seguidor não vira dono');
// 1) pill nunca fantasma: handler, evento com ack, fallback visível.
{
  const seen = [];
  assert.equal(await requestRoomJoin(stub, {
    onJoinRoom: (r) => seen.push(r.code),
    dispatch: () => seen.push('dispatch'),
    waitAck: async () => true, copyCode: async () => true, notify: () => seen.push('notify'),
  }), 'handler');
  assert.deepEqual(seen, ['100100']);
  assert.equal(await requestRoomJoin(stub, {
    dispatch: () => seen.push('dispatch'),
    waitAck: async () => true, copyCode: async () => true, notify: () => seen.push('notify'),
  }), 'event');
  let aviso = '';
  assert.equal(await requestRoomJoin(stub, {
    dispatch: () => {},
    waitAck: async () => false, copyCode: async () => true, notify: (m) => { aviso = m; },
  }), 'fallback');
  assert.match(aviso, /100100/, 'fallback diz o código e o caminho');
  // Corrida do ack: o App responde SÍNCRONO dentro do dispatch.
  // Listener registrado depois do dispatch perdia o ack (entrava
  // na sala e ainda caía no fallback). waitAck registra antes.
  const ordem = [];
  const ouvintes = new Set();
  const resultado = await requestRoomJoin(stub, {
    waitAck: () => new Promise((resolve) => {
      ordem.push('listener');
      ouvintes.add(() => resolve(true));
    }),
    dispatch: () => {
      ordem.push('dispatch');
      for (const ouvinte of [...ouvintes]) ouvinte(); // ack síncrono
    },
    copyCode: async () => true,
    notify: () => ordem.push('fallback'),
  });
  assert.equal(resultado, 'event', 'ack síncrono não se perde');
  assert.deepEqual(ordem, ['listener', 'dispatch'],
    'listener do ack registrado antes do dispatch, sem fallback');
}
// 7) poll pausa em aba oculta.
assert.equal(shouldPollParty(true), false);
assert.equal(shouldPollParty(false), true);

// Superfícies ligadas + App escuta o evento com ack.
const mensagem = read('../src/components/Mensagem.tsx');
const momento = read('../src/components/Momento.tsx');
const followList = read('../src/components/FollowList.tsx');
const roomView = read('../src/components/RoomView.tsx');
assert.match(mensagem, /onJoinRoom=\{\(room\) => onJoinRoom\(room, room\.hostUid === profile\.uid\)\}/, 'Mensagens liga a pill');
assert.match(momento, /onJoinRoom=\{onJoinRoom\}/, 'Momentos liga a pill');
assert.match(followList, /onJoinRoom=\{onJoinRoom\}/, 'FollowList liga a pill');
assert.match(roomView, /setProfilePeer\(null\);[\s\S]{0,120}onJoinRoom\(r, r\.hostUid === profile\.uid\)/, 'RoomView liga a pill');
assert.match(app, /addEventListener\('fallou:join-room'/, 'App escuta fallou:join-room');
assert.match(app, /fallou:join-room-ack/, 'App confirma com ack');
assert.match(app, /decideRoomEntry\(room, entry, profile\.uid, passwordOk\)/, 'App decide pelo entry_info fresco');
assert.match(app, /fetchRoomOrEntryStub\(code\)/, 'deep-link privada+PIN abre a porta');
assert.match(app, /fetchRoomOrEntryStub\(inv\.roomCode\)/, 'convite privada+PIN abre a porta');
const festaSrc = read('../src/components/Festa.tsx');
assert.match(festaSrc, /fetchRoomOrEntryStub\(c\)/, 'código privada+PIN abre a tela do PIN');
assert.match(profile, /shouldPollParty\(document\.hidden\)/, 'poll da festa pausa oculta');
assert.match(profile, /requestRoomJoin\(target/, 'perfil usa pedido com fallback');
assert.match(gate, /room\.isPrivate \? 'Sala protegida'/, 'gate sanitiza privada sozinho');
// SQL anti-rajada/decaimento/seguidor/legado.
assert.match(sql, /pg_advisory_xact_lock/, 'advisory lock por balde');
assert.match(sql, /interval '24 hours'/, 'lock_count decai');
assert.match(sql, /delete from public\.room_password_grants where pin_version is null/, 'passe legado derrubado');
assert.match(sql, /admin-salas \(09X, seção E/, 'variante 09X rejeitada nomeando');
const tokenSrc = token;
assert.match(tokenSrc, /from\('follows'\)/, 'token de voz: seguidor em privada sem PIN');
assert.match(tokenSrc, /legacyNoVersionColumn/, 'token: passe sem versão pós-093 não emite');

// ---- Correções do corretor 2 (resíduos 1-5) ----
// 1) entry_info autorizado devolve id; cliente usa sala completa.
assert.match(sql, /room_id uuid/, 'entry_info devolve room_id');
assert.match(sql, /case when v_authorized then v_room\.id else null end/,
  'id só para autorizado');
assert.match(db, /room_id/, 'cliente lê room_id do entry_info');
assert.match(db, /roomId: row\.authorized === true/,
  'cliente só guarda id autorizado');
assert.match(app, /dbId: entry\.roomId \?\? fresh\.dbId/,
  'App entra com dbId fresco do entry_info');
assert.match(app, /target\.isPrivate && !target\.dbId/,
  'privada autorizada sem dbId não entra em stub quebrado');
{
  const roomsApi = read('../src/lib/roomsApi.ts');
  assert.match(roomsApi, /dbId: entry\.roomId \?\? room\.dbId/,
    'sala fresca de entrada carrega o dbId autorizado');
}
// 2) convite não fura PIN nas três pontas.
assert.match(sql, /not v_authorized and not v_room\.has_password[\s\S]{0,200}room_invites/,
  'entry_info: convite só sem PIN');
assert.match(tokenSrc, /convite NÃO fura PIN/, 'token de voz coerente');
{
  const rooms = read('../api/rooms.ts');
  assert.match(rooms, /grantOk \|\| \(!row\.has_password &&/,
    'api/rooms: convite/seguidor só sem PIN, com PIN só passe');
  assert.doesNotMatch(rooms, /from\('room_members'\)/,
    'api/rooms: presença não autoriza sala privada');
  assert.match(rooms, /dbId: r\.id/, 'api/rooms devolve id da sala visível');
}
// 3) painel: botão remover PIN UID 2/3, motivo+confirmação,
// nunca sala UID 1-3 para 2/3, toast do resultado.
{
  const { roomPanelDecision } = await import('../src/lib/roomPanelRules.ts');
  const ctx = (meUid, targetUid, has = true) => ({
    meUid, targetUid, numericIdReady: true, roomBanReady: true,
    targetRoomBanned: false, targetRoomExists: true,
    targetRoomHasPassword: has,
  });
  assert.equal(roomPanelDecision('clear-pin', ctx('2', '100000')).allowed, true, 'UID2 remove de comum');
  assert.equal(roomPanelDecision('clear-pin', ctx('3', '100000')).allowed, true, 'UID3 remove de comum');
  assert.equal(roomPanelDecision('clear-pin', ctx('2', '1')).allowed, false, 'UID2 nunca sala do UID1');
  assert.equal(roomPanelDecision('clear-pin', ctx('2', '2')).allowed, false, 'UID2 nunca sala UID1-3');
  assert.equal(roomPanelDecision('clear-pin', ctx('3', '2')).allowed, false, 'UID3 nunca sala UID1-3');
  assert.equal(roomPanelDecision('clear-pin', ctx('1', '2')).allowed, true, 'UID1 remove de qualquer uma');
  assert.equal(roomPanelDecision('clear-pin', ctx('1', '1')).allowed, true, 'UID1 na própria sala');
  assert.equal(roomPanelDecision('clear-pin', ctx('4', '100000')).allowed, false, 'staff nada');
  assert.equal(roomPanelDecision('clear-pin', ctx('2', '100000', false)).allowed, false, 'sem PIN, sem botão fantasma');
  assert.equal(roomPanelDecision('clear-pin', ctx('2', '100000', null)).allowed, false, 'PIN desconhecido desabilita');
  assert.match(roomPanelDecision('clear-pin', ctx('2', '1')).reason, /UID 1–3/,
    'desabilitado honesto diz o motivo');
  const panel = read('../src/components/AdminPanel.tsx');
  assert.match(panel, /data-testid="admin-room-pin-clear"/, 'botão remover PIN no painel');
  assert.match(panel, /data-testid="admin-room-pin-clear-reason"/, 'motivo obrigatório na tela');
  assert.match(panel, /data-testid="admin-room-pin-clear-confirm"/, 'confirmação antes de remover');
  assert.match(panel, /adminClearRoomPin\(targetRoom\.code, pinClearReason, me\.uid\)/,
    'painel chama a RPC com código+motivo');
  assert.match(panel, /toast\.success\(`PIN da sala de/, 'toast de sucesso');
  assert.match(panel, /toast\.error\(r\.error/, 'toast de erro honesto');
  assert.match(db, /sb\.rpc\('admin_room_pin_clear'/, 'db chama admin_room_pin_clear');
  assert.match(db, /Motivo obrigatório para remover o PIN pelo painel/,
    'db recusa sem motivo');
}
// 5) menores SQL: variante globally_banned + revalidação pós-crypt.
assert.match(sql, /'public\.falou_pin_globally_banned\(bigint\)'/,
  'pré-condição confere falou_pin_globally_banned');
{
  const finger = read('../supabase/migrations/093_fingerprint_producao_somente_leitura.sql');
  assert.match(finger, /'falou_pin_globally_banned'/,
    'fingerprint lista falou_pin_globally_banned');
  const cryptAt = sql.indexOf('crypt(p_pin, v_hash)');
  const deniedAfter = sql.indexOf('falou_pin_denied', cryptAt);
  const versionAfter = sql.indexOf('v_version_now <> v_version', cryptAt);
  const grantAt = sql.indexOf('insert into public.room_password_grants', cryptAt);
  assert.ok(cryptAt > 0 && deniedAfter > cryptAt && versionAfter > cryptAt
    && grantAt > deniedAfter && grantAt > versionAfter,
    'verify revalida barra/versão após crypt, antes do passe');
  assert.match(sql, /fallou093:room:' \|\| v_room\.code, 93\)\);\n  v_locked/,
    'troca de PIN espera a trava de sala da conferência');
}

console.log('sala-privada-pin-093: ok');
