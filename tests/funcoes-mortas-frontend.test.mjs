// Funções mortas (Gabriel, 2026-12-22): contrato cliente↔servidor e
// toast de sucesso só com confirmação. Roda contra outra árvore com
// FALLOU_ROOT=<raiz> (prova: falha na base, passa no corrigido).
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.env.FALLOU_ROOT || fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');

// 1) Push: o servidor (api/push.ts) exige accessToken + type + targetUid
//    numérico e prova o fato no banco. O cliente mandava {targetUid, tag,
//    event} sem token e sem type: 400 sempre, engolido em silêncio.
const push = read('src/lib/push.ts');
const pushApi = read('api/push.ts');
assert.match(pushApi, /requireActor\(body\.accessToken\)/, 'servidor exige accessToken');
assert.match(push, /accessToken/, 'cliente manda accessToken');
assert.match(push, /type:\s*serverType/, 'cliente manda type do servidor');
assert.match(push, /'room-entry'/, "variant 'entered' vira room-entry");
assert.match(push, /targetUid:\s*Number\(targetUid\)/, 'targetUid numérico');
assert.doesNotMatch(push, /tag:\s*`fallou-\$\{type\}`,\s*event/, 'sem corpo livre antigo');
assert.match(push, /getSupabase\(\)/, 'token sai da sessão Supabase');

// 2) fetchRooms: com Supabase configurado, fallback NÃO ressuscita sala
//    só-local de outra conta (fantasma). Só a minha sala local aparece.
const roomsApi = read('src/lib/roomsApi.ts');
assert.match(roomsApi, /visibleLocalRooms/, 'helper de salas locais visíveis');
assert.doesNotMatch(
  roomsApi,
  /return \[\.\.\.local\]\.sort/,
  'catch não devolve todas as salas locais',
);
assert.doesNotMatch(
  roomsApi,
  /\[\.\.\.apiRooms, \.\.\.local\.filter\(\(r\) => !seen\.has\(r\.code\)\)\]/,
  'fallback da API não mistura fantasma de outra conta',
);

// 3) Sala: tranca/configuração recusada pelo servidor avisa (não é
//    sucesso silencioso); o resultado persistido é consumido.
const roomView = read('src/components/RoomView.tsx');
const db = read('src/lib/db.ts');
assert.doesNotMatch(roomView, /void db\.roomSeatLockSet/, 'tranca não é fire-and-forget');
assert.doesNotMatch(roomView, /void db\.roomSettingsSet/, 'configuração não é fire-and-forget');
assert.match(roomView, /persistRoomSetting\(db\.roomSeatLockSet/, 'tranca avisa se não persistiu');
assert.match(roomView, /persistRoomSetting\(db\.roomSettingsSet/, 'configuração avisa se não persistiu');
assert.match(
  db,
  /roomSeatLockSet\([\s\S]{0,200}Promise<RoomModerationPersistResult>/,
  'tranca devolve server/legacy/refused',
);
assert.match(
  db,
  /roomSettingsSet\([\s\S]{0,260}Promise<RoomModerationPersistResult>/,
  'configuração devolve server/legacy/refused',
);

// 4) Atividade ao vivo (Festa > Jogos): falha do sinal avisa o dono/admin
//    uma vez, em vez de a sala sumir da aba Jogos em silêncio.
assert.match(roomView, /liveActivityWarnedRef/, 'aviso único do sinal ao vivo');
assert.match(
  roomView,
  /setRoomLiveActivity\(room\.code, liveActivity\)\.then/,
  'resultado do sinal ao vivo é conferido',
);

// 5) Toast de sucesso só com confirmação da nuvem.
const festa = read('src/components/Festa.tsx');
assert.doesNotMatch(festa, /void syncProfile\(next\);/, 'Festa não descarta resultado do perfil');
assert.match(festa, /syncProfile\(next\)\.then\(\(r\)/, 'Festa confere o sync do perfil');

const petStudio = read('src/components/PetStudio.tsx');
assert.doesNotMatch(petStudio, /void syncPetLook\([^)]*\);/, 'PetStudio não descarta resultado');
assert.match(petStudio, /syncPetLook\([\s\S]{0,160}\)\.then\(\(ok\)/, 'PetStudio confere o sync');

const euPanels = read('src/components/EuPanels.tsx');
assert.match(euPanels, /syncLook[\s\S]{0,700}não foi salvo no servidor/, 'loja avisa visual não sincronizado');

// 6) Código morto sem UI: chamada 1 a 1 (proibida) e tela "Em breve"
//    nunca importadas saem da árvore.
for (const dead of [
  'src/lib/call.ts',
  'src/components/CallOverlay.tsx',
  'src/components/ComingSoon.tsx',
]) {
  assert.equal(existsSync(join(root, dead)), false, `${dead} removido`);
}

// 7) Ícone da notificação aponta para arquivo que existe no repo
//    (/favicon-pet.webp não existia: notificação sem ícone).
assert.doesNotMatch(push, /favicon-pet\.webp/, 'push sem ícone morto');
assert.doesNotMatch(read('public/sw.js'), /favicon-pet\.webp/, 'sw sem ícone morto');
assert.equal(existsSync(join(root, 'public/favicon.svg')), true, 'favicon.svg existe');

console.log('funcoes-mortas-frontend: ok');
