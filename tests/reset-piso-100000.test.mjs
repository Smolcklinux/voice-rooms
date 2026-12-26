// Reset completo (Gabriel, 2026-12-16) — preparo passos 1–2:
// piso do UID comum 10000000 -> 100000 em todo o cliente, bump de
// sessão (SESSION_VERSION 5) derrubando sessão/conta antiga, e a
// migração local 068 compatível com o reset.sql. Comportamento
// executado de verdade via esbuild + fiação estática dos arquivos.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('..', import.meta.url).pathname;
const read = (p) => readFileSync(join(root, p), 'utf8');

/* ---------- localStorage enumerável (enforceSessionVersion varre) ---------- */
const ls = {};
Object.defineProperties(ls, {
  getItem: { value: (k) => (k in ls ? ls[k] : null) },
  setItem: { value: (k, v) => { ls[k] = String(v); } },
  removeItem: { value: (k) => { delete ls[k]; } },
});
globalThis.localStorage = ls;
globalThis.window = { location: { href: 'https://fallou.example/' } };
const wipeLs = () => { for (const k of Object.keys(ls)) delete ls[k]; };

/* ---------- comportamento (funções executadas) ---------- */
const tmp = mkdtempSync(join(tmpdir(), 'reset-piso-'));
let m;
try {
  const entry = join(root, 'reset-piso-entry.tmp.ts');
  writeFileSync(entry, `
export { FIRST_USER_UID, SESSION_VERSION, allocateUid, enforceSessionVersion, getSessionUid, listAccounts } from './src/lib/auth.ts';
export { isValidUid } from './src/lib/wireGuard.ts';
export { KEYS, store } from './src/lib/store.ts';
`);
  try {
    execFileSync(join(root, 'node_modules/.bin/esbuild'), [
      entry, '--bundle', '--platform=node', '--format=esm',
      '--define:import.meta.env={}', `--outfile=${join(tmp, 'bundle.mjs')}`,
      '--log-level=error',
    ], { cwd: root });
  } finally {
    rmSync(entry, { force: true });
  }
  m = await import(pathToFileURL(join(tmp, 'bundle.mjs')).href);
} finally {
  process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));
}

// Piso e bump declarados.
assert.equal(m.FIRST_USER_UID, 100000, 'primeiro UID comum é 100000');
assert.equal(m.SESSION_VERSION, 5, 'bump de sessão do reset é a versão 5');

// Alocador local: comum nasce em 100000 e sobe de 1 em 1; admin é 1–50.
wipeLs();
assert.equal(m.allocateUid(false), '100000', 'primeiro comum local = 100000');
assert.equal(m.allocateUid(false), '100001', 'segundo comum local = 100001');
assert.equal(m.allocateUid(true), '1', 'admin local continua no 1 (Gabriel)');
wipeLs();
ls[m.KEYS.nextUid] = '99999';
assert.equal(m.allocateUid(false), '100000', 'contador abaixo do piso volta para 100000, nunca entrega 99999');
wipeLs();
ls[m.KEYS.nextUid] = 'lixo';
assert.equal(m.allocateUid(false), '100000', 'contador inválido volta para 100000');

// Validação de UID (wire/nuvem): 1–50 equipe, >=100000 comum.
for (const ok of ['1', '2', '50', '100000', '100001', '999999', '10000000']) {
  assert.equal(m.isValidUid(ok), true, `UID ${ok} válido`);
}
for (const bad of ['0', '51', '99', '999', '9999', '99999', '0100000', ' 100000', '100000 ', '', 'abc', '100000.0']) {
  assert.equal(m.isValidUid(bad), false, `UID ${JSON.stringify(bad)} recusado (abaixo do piso ou malformado)`);
}
assert.equal(m.isValidUid(100000), false, 'UID numérico (não-string) recusado no wire');
assert.equal(m.isValidUid(null), false);

// Bump de sessão: aparelho da era antiga (versão 4) perde sessão,
// contas locais, contador de UID e token do Supabase de uma vez.
wipeLs();
ls['fallou.sessionVersion'] = '4';
ls[m.KEYS.session] = '10000010';
ls[m.KEYS.accounts] = JSON.stringify([{ uid: '10000010' }]);
ls[m.KEYS.nextUid] = '10000011';
ls['sb-projeto-auth-token'] = 'token-velho';
ls['outro-app'] = 'fica';
m.enforceSessionVersion();
assert.equal(m.getSessionUid(), null, 'sessão antiga derrubada pelo bump');
assert.deepEqual(m.listAccounts(), [], 'contas locais antigas limpas');
assert.equal(ls[m.KEYS.nextUid], undefined, 'contador antigo some: próximo comum local é 100000');
assert.equal(ls['sb-projeto-auth-token'], undefined, 'token do Supabase antigo apagado (não reloga sozinho)');
assert.equal(ls['outro-app'], 'fica', 'chave de outro app não é tocada');
assert.equal(ls['fallou.sessionVersion'], '5', 'versão nova gravada');
assert.match(ls['fallou.reloginNotice'] ?? '', /resetada/, 'aviso de conta resetada para quem tinha sessão');
assert.equal(m.allocateUid(false), '100000', 'depois do bump, primeiro comum local = 100000');

// Sem loop: quem já registrou na versão 5 não é deslogado de novo.
ls[m.KEYS.session] = '100000';
ls[m.KEYS.accounts] = JSON.stringify([{ uid: '100000' }]);
m.enforceSessionVersion();
assert.equal(m.getSessionUid(), '100000', 'sessão da versão 5 fica');
assert.equal(m.listAccounts().length, 1, 'conta da versão 5 fica');

/* ---------- fiação estática: piso consistente no cliente ---------- */
const srcFiles = [];
const walk = (dir) => {
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(e.name)) srcFiles.push(p);
  }
};
walk('src');
let uidRegexCount = 0;
const uidRegexFiles = [];
for (const f of srcFiles) {
  const s = read(f);
  assert.doesNotMatch(s, /\[1-9\]\\d\{7\}/, `${f}: regex de UID ainda no piso antigo (8 dígitos)`);
  assert.doesNotMatch(s, />=\s*10000000/, `${f}: validação ainda no piso antigo 10000000`);
  // Padrão completo do UID (equipe 1–50 OU comum >= 100000), não só o
  // fragmento do piso: fragmento solto aceitaria 51–99999 ou barraria
  // a equipe sem este teste perceber.
  const hits = (s.match(/\[1-9\]\|\[1-4\]\\d\|50\|\[1-9\]\\d\{5,\}/g) ?? []).length;
  uidRegexCount += hits;
  if (hits > 0) uidRegexFiles.push(f);
}
// As demais frentes reusam isValidUid (wireGuard) em vez de redefinir a
// regex — restam estas 7 definições locais (voice.ts saiu com o PeerJS;
// ludoLobby entrou no lote de jogos, com o mesmo piso). Lista explícita (não contagem
// solta): se uma sumir ou nascer outra, o teste obriga a conferir o piso
// naquele ponto em vez de passar com número menor.
assert.deepEqual(
  uidRegexFiles.sort(),
  [
    'src/lib/economy.ts',
    'src/lib/ludoEngine.ts',
    'src/lib/ludoLobby.ts',
    'src/lib/social.ts',
    'src/lib/store.ts',
    'src/lib/walletServer.ts',
    'src/lib/wireGuard.ts',
  ],
  'definições locais da regex de UID no piso novo (1–50 ou >=100000)',
);
assert.equal(uidRegexCount, 7, `uma regex de UID por arquivo listado (${uidRegexCount} ocorrências)`);
// ID da sala é outro domínio: exatamente 6 dígitos, separado do UID —
// não entra na contagem acima e não pode virar teto do UID (o
// comportamento já prova UID 10000000 válido).
assert.match(
  read('src/lib/types.ts'),
  /export function isNumericRoomId\(code: string\): boolean \{[\s\S]{0,200}return \/\^\[0-9\]\{6\}\$\/\.test\(code\.trim\(\)\) \|\| \['101', '102', '103'\]\.includes\(code\.trim\(\)\);/,
  'ID da sala de usuário continua 6 dígitos (+ oficiais 101/102/103 do lote 101), separado do piso do UID',
);
assert.match(read('src/components/RoomView.tsx'), /n >= 100000\)/, 'RoomView valida presente a partir de 100000');
assert.match(read('src/lib/registrationDecision.ts'), /export const FIRST_USER_UID = 100000;/, 'piso novo declarado na decisão única (auth reexporta)');
assert.match(read('src/lib/auth.ts'), /export const SESSION_VERSION = 5;/, 'auth declara o bump de sessão');
// Teto de carteira (10_000_000) NÃO é piso de UID: continua intacto.
assert.match(read('src/lib/economy.ts'), /MAX_WALLET_BALANCE = 10_000_000/, 'teto de carteira não foi confundido com piso de UID');

/* ---------- migração local 068 + rollback ---------- */
const mig = read('supabase/migrations/068_piso_uid_100000.sql');
assert.match(mig, /p_uid >= 100000\)/, '068: falou_valid_uid no piso 100000');
assert.match(mig, /replace\(def, 'v_uid >= 10000000', 'v_uid >= 100000'\)/, '068: laço da register_profile no piso novo');
assert.match(mig, /alter sequence public\.user_uid_seq start with 100000;/, '068: START da sequência em 100000');
assert.doesNotMatch(mig, /^\s*(select|perform)\s+setval\(/m, '068 não reposiciona o contador (quem faz é o reset.sql)');
assert.doesNotMatch(mig, /alter sequence[^;]*minvalue/i, '068 não sobe MINVALUE (quebraria o setval 99999 do reset)');
assert.match(mig, /register_profile não existe/, '068 aborta se a cadeia 060-067 não foi aplicada');
assert.match(mig, /falou_valid_uid\(99999\) is not false/, '068 confere rejeição abaixo do piso dentro da transação');

const rb = read('supabase/migrations/068_piso_uid_100000_rollback.sql');
assert.match(rb, /uid between 51 and 9999999/, 'rollback recusa se já existe UID comum abaixo de 10000000');
assert.match(rb, /p_uid >= 10000000/, 'rollback restaura falou_valid_uid antigo');
assert.match(rb, /start with 10000000/, 'rollback restaura o START antigo');

// Compatibilidade com o reset.sql aprovado (quando presente no workspace).
const resetPath = join(root, '..', 'fallou-motion/reset-completo/reset.sql');
if (existsSync(resetPath)) {
  const reset = readFileSync(resetPath, 'utf8');
  assert.match(reset, /setval\('public\.user_uid_seq', 99999, true\)/, 'reset.sql reposiciona o contador: próximo comum = 100000');
}

console.log('reset-piso-100000: ok');
