// Regressão 2026-12-19: entrar na sala Admin como Lago pós-ponte
// 087 dava "sessão expirou" mesmo após relogin. Causa no código:
// api/livekit-token lia rooms.seat_count/stage_invite_only (só
// existem na 063; a cadeia 061–079 não rodou em produção e a 087
// não cria essas colunas) e o fallback mantinha seat_count — as
// duas leituras erravam, o handler respondia room_not_found e o
// cliente mostrava o texto de sessão para qualquer recusa.
// Sem banco de produção: mock do PostgREST (coluna inexistente =
// erro) sobre as listas de colunas reais do arquivo da API.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const api = read('api/livekit-token.ts');
const tokens = read('src/lib/voice-sdk/tokens.ts');
const voiceIdentity = read('src/lib/voiceIdentity.ts'); // mapa código->motivo (PeerJS aposentado)
const sdk = read('src/lib/voice-sdk/index.ts');

// Degraus de leitura da sala extraídos do código real.
const tiersBlock = api.match(/const ROOM_SELECTS = \[([\s\S]*?)\];/);
assert.ok(tiersBlock, 'ROOM_SELECTS existe na API de token');
const tiers = [...tiersBlock[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
assert.ok(tiers.length >= 3, 'escada de colunas com degraus por era');

// Schema produção pós-087 sem 061–079: sem seat_count/
// stage_invite_only (063) e sem banned_until (074); legacy_code
// da 086 e has_password da 057 existem.
const prodCols = new Set([
  'id', 'owner_uid', 'is_public', 'has_password', 'code', 'legacy_code',
]);
const query = (cols) => {
  const missing = cols.split(',').filter((c) => !prodCols.has(c.trim()));
  return missing.length
    ? { data: null, error: { code: '42703' } }
    : { data: { id: 'r1', owner_uid: 1, code: '123456' }, error: null };
};
// Comportamento antigo reproduzido: os dois primeiros degraus do
// código velho (com seat_count) erravam neste schema.
assert.ok(query(tiers[0]).error, 'degrau completo erra pré-063 (esperado)');
// Corrigido: algum degrau lê a sala neste schema, sem inventar
// coluna e mantendo dono/privacidade/senha na leitura.
const fitting = tiers.filter((t) => !query(t).error);
assert.ok(fitting.length >= 1, 'algum degrau lê rooms pós-087/pré-063');
for (const t of fitting) {
  for (const col of ['id', 'owner_uid', 'is_public', 'code']) {
    assert.ok(t.split(',').includes(col), `degrau mantém ${col}`);
  }
}
// Era nova continua lendo tudo (banimento da sala e cadeiras).
assert.match(tiers[0], /seat_count/);
assert.match(tiers[0], /banned_until/);
// Erro de banco não vira mais room_not_found.
assert.match(api, /503, 'lookup_failed'/);
assert.match(api, /404, 'room_not_found'/);
// Legacy usa a mesma escada (não a lista completa fixa).
assert.match(api, /fetchRoom\('legacy_code'\)/);
assert.doesNotMatch(api, /\.eq\('legacy_code', roomCode\)\.maybeSingle\(\)/);

// Cliente mapeia os códigos de vínculo/cadastro/leitura do
// requireActor em vez de deixar tudo cair em 'blocked' — cada
// código com motivo próprio em voiceIdentity, tokens delegando.
for (const code of [
  'profile_not_linked', 'email_mismatch',
  'registration_incomplete', 'lookup_failed',
]) assert.ok(voiceIdentity.includes(`'${code}'`), `voiceIdentity mapeia ${code}`);
assert.match(voiceIdentity, /case 'registration_incomplete':\s*\n\s*return 'registration-incomplete';/);
assert.match(tokens, /voiceReasonForCode/, 'tokens usa o mapa de códigos');
assert.match(tokens, /refreshSession/, 'token tenta refresh de sessão vencida');

// Textos distintos por recusa, pela mensagem do motivo real;
// nenhuma recusa terminal reconecta nem cai para caminho sem token.
assert.match(sdk, /isTerminalVoiceReason\(reason\)/);
assert.match(sdk, /voiceTokenErrorMessage\(reason, lk\.lastTokenDetail/);
assert.match(voiceIdentity, /esta sala não existe no servidor/);
assert.match(voiceIdentity, /complete seu cadastro/);
assert.match(voiceIdentity, /sessão verificada expirou/);
assert.ok(!sdk.includes('PeerJSEngine'), 'sem PeerJS');

console.log('voz-sala-admin-pos087 ok');
