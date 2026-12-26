// Lote 2026-12-26 (criador A): vínculo 082 x requireActor, sala só
// servidor sem fantasma, YouTube erro seguro sem vazar chave.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

const server = read('api/_server.ts');
const roomsApi = read('src/lib/roomsApi.ts');
const festa = read('src/components/Festa.tsx');
const yt = read('api/_youtube.ts');
const catalog = read('src/lib/cinemaCatalog.ts');
const store = read('src/lib/store.ts');

// --- 1) requireActor alinhado à 082/086 ---
// Comum >50 sem confirmação entra; staff 1-50 (painel 1-3, UID1) não.
assert.match(server, /export function emailConfirmationGateOk/);
assert.match(server, /return Number\.isInteger\(uid\) && uid > 50/);
// Não barra mais todo mundo sem confirmação antes de ver o perfil.
assert.doesNotMatch(
  server,
  /if \(userError \|\| !user \|\| !user\.email \|\| !user\.email_confirmed_at\) \{\s*return \{\s*ok: false, status: 401, code: 'session_invalid',\s*error: 'Sessão inválida ou e-mail não confirmado\.',\s*\};\s*\}\s*const \{ data: profile/,
  'requireActor não rejeita comum sem confirmação de cara',
);
// Portão aplicado DEPOIS de vincular auth_id + e-mail igual.
const emailMatchAt = server.indexOf("code: 'email_mismatch'");
const gateAt = server.indexOf('emailConfirmationGateOk(actor.uid');
assert.ok(emailMatchAt > 0 && gateAt > emailMatchAt, 'gate após e-mail igual');
assert.match(server, /code: 'email_unconfirmed_staff'/);
// Simulação da regra pura (mesma fórmula do código).
const gate = (uid, confirmed) => Boolean(confirmed) || (Number.isInteger(uid) && uid > 50);
assert.equal(gate(100000, null), true, 'comum sem confirmação entra');
assert.equal(gate(51, null), true);
assert.equal(gate(50, null), false, 'staff sem confirmação não entra');
assert.equal(gate(3, null), false, 'painel 3 sem confirmação não entra');
assert.equal(gate(1, null), false, 'UID1 sem confirmação não entra');
assert.equal(gate(1, '2026-01-01'), true, 'UID1 confirmado entra');
// Cadastro/ban continuam valendo p/ comum (UID1 isento como antes).
assert.match(server, /actor\.uid !== 1 && !actor\.registration_complete/);
assert.match(server, /actor\.uid !== 1 && isBanned\(actor\)/);

// --- 2) Sala só servidor, sem fantasma, quarentena/reparo ---
assert.match(roomsApi, /if \(supabaseConfigured\) return \[\];/, 'nenhuma só-local lista com servidor');
assert.match(store, /roomQuarantine: 'fallou\.rooms\.quarantine\.v1'/);
assert.match(roomsApi, /export function quarantineLocalRoom/);
assert.match(roomsApi, /if \(room\.officialKind\) return;/, 'oficial nunca quarentena');
// registerRoom: falha no servidor quarentena + lança, sem salvar lista.
const reg = roomsApi.slice(roomsApi.indexOf('export async function registerRoom'));
const regBody = reg.slice(0, reg.indexOf('\n}\n'));
assert.match(regBody, /quarantineLocalRoom\(\{ \.\.\.room, hostUid: profile\.uid \}\)/);
assert.match(regBody, /throw new Error\(/);
assert.match(regBody, /não foi criada no servidor agora, então ela não entrou na lista/);
assert.ok(
  regBody.indexOf('throw new Error') < regBody.indexOf('saveLocalRooms([created.room'),
  'falha lança antes de qualquer cache de lista',
);
assert.doesNotMatch(regBody, /cloudSaved: !db\.isSupabaseConfigured\(\)/, 'sem sucesso fantasma');
// Festa: erro honesto, sem entrar em sala só-local; lista só após confirmar.
assert.doesNotMatch(festa, /Sala criada só neste aparelho/);
assert.match(festa, /Só depois da gravação confirmada: ponteiro, lista e entrada/);
assert.match(festa, /setMyRoomOnline\(created\.room\)/);
// repair: tenta quarentena/local antigo do dono, falha volta quarentena.
assert.match(roomsApi, /\[\.\.\.quarantinedRooms\(\), \.\.\.localRooms\(\)\]/);
assert.match(roomsApi, /r\.hostUid === uid && !r\.officialKind && !r\.dbId/);
const repair = roomsApi.slice(roomsApi.indexOf('export async function repairMyRoom'));
assert.match(repair.slice(0, 2000), /quarantineLocalRoom\(local\)/);
assert.match(repair.slice(0, 2000), /clearQuarantineFor\(uid\)/);
assert.match(read('src/lib/roomListPerf.ts'), /Boolean\(room\.dbId\) \|\| isOfficialRoom\(room\)/, 'cache da lista não ressuscita fantasma');
// fetchMyRoom: sem confirmação do servidor, só cache já confirmado (dbId).
assert.match(roomsApi, /r\.code === cachedCode && r\.hostUid === uid && r\.dbId/);

// --- 3) YouTube erro seguro, sem vazar chave ---
assert.doesNotMatch(yt, /searchParams\.set\('key'/, 'chave fora da URL');
assert.equal((yt.match(/'X-Goog-Api-Key': key/g) || []).length, 2, 'chave só em header (search+videos)');
assert.doesNotMatch(yt, /sData\?\.error\?\.message|error\.message.*json|details.*json/, 'upstream cru não repassa');
assert.match(yt, /QUOTA_REASONS/);
assert.match(yt, /youtubeError\(res, 503, 'youtube_not_configured'/);
assert.match(yt, /Cache-Control', 'no-store'/);
assert.match(yt, /safeThumbnail/);
assert.match(yt, /url\.hostname === 'i\.ytimg\.com'/);
// Fail-closed na conferência incorporável.
assert.match(yt, /if \(!vRes\.ok \|\| !vData \|\| !Array\.isArray\(vData\.items\)\)/);
assert.doesNotMatch(yt, /return !m \|\|/, 'meta vazia não aprova tudo');
// Cliente: nunca exibe error cru do servidor; valida itens/token.
assert.match(catalog, /SAFE_ERRORS/);
assert.match(catalog, /safeCatalogError\(data\?\.code\)/);
assert.doesNotMatch(catalog, /error: data\?\.error/, 'error cru não vai p/ tela');
assert.doesNotMatch(catalog + yt, /console\.(log|error|warn)/, 'sem log que possa vazar chave');
assert.match(catalog, /url\.hostname === 'i\.ytimg\.com'/);

// --- Proteções preservadas (não regredir) ---
const roomView = read('src/components/RoomView.tsx');
assert.doesNotMatch(catalog, /getUserMedia|videoTrack|camera/i, 'sem câmera do usuário no catálogo');
assert.match(read('src/components/CinemaPlayer.tsx'), /youtube-nocookie/, 'Cinema só YouTube');
console.log('vinculo-sala-youtube-2612: OK');
