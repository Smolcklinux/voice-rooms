// Cadastro UID 1 / conta existente resetada (Gabriel, 2026-12-17):
// dono verificado recria/completa como UID 1 (sem isenção de
// completude), conta existente incompleta completa no mesmo UID sem
// barrar, comum nunca vira UID 1, erro específico visível.
// Comportamento executado via esbuild com mock local (sem Supabase,
// sem conta real): decisão pura + isProfileIncomplete +
// createEmailAccount local + sessão velha divergente.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('..', import.meta.url).pathname;
const read = (p) => readFileSync(join(root, p), 'utf8');

const ls = {};
Object.defineProperties(ls, {
  getItem: { value: (k) => (k in ls ? ls[k] : null) },
  setItem: { value: (k, v) => { ls[k] = String(v); } },
  removeItem: { value: (k) => { delete ls[k]; } },
});
globalThis.localStorage = ls;
globalThis.window = { location: { href: 'https://fallou.example/' } };
const wipeLs = () => { for (const k of Object.keys(ls)) delete ls[k]; };

const tmp = mkdtempSync(join(tmpdir(), 'cadastro-uid1-'));
let m;
try {
  const entry = join(root, 'cadastro-uid1-entry.tmp.ts');
  writeFileSync(entry, `
export {
  OWNER_EMAIL, decideRegistrationUid, decideServerUidChange,
  registrationMissingFields, classifyRegistrationSyncError,
} from './src/lib/registrationDecision.ts';
export {
  createEmailAccount, hashPassword, listAccounts, loadSessionProfile,
  getSessionUid, setSession, SESSION_VERSION,
} from './src/lib/auth.ts';
export { isProfileIncomplete } from './src/lib/profile.ts';
export { ageFromBirthDate } from './src/lib/personality.ts';
export { isValidCountry } from './src/lib/countries.ts';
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

const OWNER = m.OWNER_EMAIL;
const helpers = { ageFromBirthDate: m.ageFromBirthDate, isValidCountry: m.isValidCountry };
const completeProfile = {
  uid: '1', name: 'PUDIM', avatar: 'P', color: '#7C5CFF', provider: 'google',
  email: OWNER, gender: 'masculino', birthDate: '2000-01-01', age: 26,
  country: 'Brasil', avatarUrl: 'https://res.cloudinary.com/x/image/upload/foto.jpg',
  petId: 'misterioso',
};

/* ---------- decisão de UID: dono sempre 1, comum nunca 1 ---------- */
assert.deepEqual(
  m.decideRegistrationUid({ verifiedEmail: OWNER }),
  { ok: true, uid: '1', isOwner: true, staleUid: undefined },
  'dono resetado (sem nuvem/local) recria como UID 1',
);
const ownerStale = m.decideRegistrationUid({
  verifiedEmail: OWNER, cloudUid: '10000007', localUid: '10000007',
});
assert.equal(ownerStale.uid, '1', 'nuvem comum não rebaixa o dono');
assert.equal(ownerStale.staleUid, '10000007', 'UID divergente marcado p/ remapear dados');
assert.equal(
  m.decideRegistrationUid({ verifiedEmail: OWNER, cloudUid: '1' }).uid, '1',
  'dono com linha UID 1 continua UID 1',
);
const commonUid1 = m.decideRegistrationUid({
  verifiedEmail: 'comum@example.com', cloudUid: '1',
});
assert.equal(commonUid1.ok, false, 'comum com nuvem UID 1 é barrado');
assert.equal(commonUid1.code, 'uid1-not-owner');
assert.match(commonUid1.message, /nenhum dado foi apagado/);
assert.equal(
  m.decideRegistrationUid({ verifiedEmail: 'a@b.com', allocatedUid: '100000' }).uid,
  '100000', 'comum novo nasce no piso 100000',
);
assert.equal(
  m.decideRegistrationUid({ verifiedEmail: 'a@b.com', localUid: '10000042' }).uid,
  '10000042', 'conta existente incompleta mantém o mesmo UID',
);
assert.equal(
  m.decideRegistrationUid({ verifiedEmail: 'a@b.com' }).code, 'uid-unavailable',
  'sem UID do servidor: erro específico, sem inventar UID local',
);
assert.equal(
  m.decideRegistrationUid({ verifiedEmail: 'a@b.com', cloudUid: '77' }).code,
  'uid-invalid', 'UID fora das faixas não é adotado em silêncio',
);

/* ---------- servidor devolvendo outro UID: fronteira do 1 ---------- */
assert.equal(m.decideServerUidChange(
  { email: OWNER, requestedUid: '1', serverUid: '10000009' }).adopt, false,
  'dono rebaixado pelo servidor (UID 1 aposentado) não é adotado');
assert.equal(m.decideServerUidChange(
  { email: 'a@b.com', requestedUid: '100000', serverUid: '1' }).adopt, false,
  'comum promovido a UID 1 pelo servidor não é adotado');
assert.equal(m.decideServerUidChange(
  { email: 'a@b.com', requestedUid: '1', serverUid: '1' }).adopt, false,
  'comum pedindo UID 1 é recusado mesmo se o servidor entregar');
assert.equal(m.decideServerUidChange(
  { email: OWNER, requestedUid: '1', serverUid: '1' }).adopt, true);
assert.equal(m.decideServerUidChange(
  { email: 'a@b.com', requestedUid: '100001', serverUid: '10000042' }).adopt, true,
  'conta antiga do mesmo e-mail: UID da nuvem é adotado');

/* ---------- completude igual p/ UID 1 e comum ---------- */
assert.deepEqual(m.registrationMissingFields(completeProfile, helpers), [],
  'dono com cadastro completo não vê a tela de completar');
assert.deepEqual(
  m.registrationMissingFields({ ...completeProfile, name: '', gender: undefined }, helpers),
  ['nome', 'gênero'], 'dono resetado completa o que falta');
assert.equal(m.isProfileIncomplete({ ...completeProfile, name: '' }), true,
  'UID 1 sem nome é incompleto (sem isenção)');
assert.equal(m.isProfileIncomplete(completeProfile), false);
assert.equal(m.isProfileIncomplete({ ...completeProfile, uid: '100000' }), false);
assert.equal(
  m.isProfileIncomplete({ ...completeProfile, uid: '100000', country: undefined }), true,
  'comum sem país completa cadastro',
);

/* ---------- erro específico, não genérico ---------- */
assert.match(m.classifyRegistrationSyncError('Este UID foi aposentado e não pode ser reutilizado.'),
  /aposentado.*suporte|suporte.*ID 1/s);
assert.match(m.classifyRegistrationSyncError('UID reservado para administradores'),
  /botão Google/);
assert.match(m.classifyRegistrationSyncError('Este e-mail já está vinculado a outra sessão.'),
  /completar o cadastro dela/);
assert.match(m.classifyRegistrationSyncError('Sessão verificada necessária: confirme seu e-mail para se cadastrar.'),
  /sessão ainda não está verificada/i);
assert.equal(m.classifyRegistrationSyncError('Failed to fetch'), null,
  'rede continua genérica de conexão');

/* ---------- conta existente incompleta completa no mesmo UID ---------- */
wipeLs();
ls['fallou.sessionVersion'] = String(m.SESSION_VERSION);
const salt = 'aabbccddeeff001122334455';
const existing = {
  uid: '10000042', email: 'comum@example.com',
  passwordHash: await m.hashPassword('senha-certa', salt), salt,
  provider: 'email', createdAt: Date.now(),
  profile: {
    uid: '10000042', name: '', avatar: 'U', color: '#7C5CFF',
    provider: 'email', email: 'comum@example.com', gender: 'feminino',
  },
};
m.store.setJson(m.KEYS.accounts, [existing]);
const form = {
  name: 'Maria', avatar: 'M', color: '#7C5CFF',
  avatarUrl: 'https://res.cloudinary.com/x/image/upload/foto.jpg',
  age: 26, birthDate: '2000-01-01', country: 'Brasil',
  petId: 'astuto', interests: [], language: 'pt-BR', vibe: 'Descontraída',
  gender: 'masculino', // tentativa de trocar: gênero já escolhido fica
};
await assert.rejects(
  m.createEmailAccount('comum@example.com', 'senha-errada', form),
  (e) => e.code === 'wrong-password',
  'senha errada não completa a conta existente',
);
const completed = await m.createEmailAccount('comum@example.com', 'senha-certa', form);
assert.equal(completed.uid, '10000042', 'completa no mesmo UID, sem duplicar');
assert.equal(completed.profile.name, 'Maria');
assert.equal(completed.profile.gender, 'feminino', 'gênero já escolhido não troca');
assert.equal(m.listAccounts().length, 1, 'nenhuma conta duplicada nasceu');
assert.equal(m.isProfileIncomplete(completed.profile), false, 'cadastro completado');

await assert.rejects(
  m.createEmailAccount(OWNER, 'qualquer-senha', form),
  (e) => e.code === 'reserved-admin-email' && /Continuar com o Google/.test(e.message),
  'e-mail do dono por senha: erro específico mandando p/ Google, nunca UID 1',
);

/* ---------- sessão velha divergente: só a sessão cai ---------- */
wipeLs();
ls['fallou.sessionVersion'] = String(m.SESSION_VERSION);
m.store.setJson(m.KEYS.accounts, [{
  ...existing, uid: '1', email: 'comum@example.com',
  profile: { ...existing.profile, uid: '1', name: 'Impostor' },
}]);
m.setSession('1');
assert.equal(m.loadSessionProfile(), null, 'UID 1 de outro e-mail não entra');
assert.equal(m.getSessionUid(), null, 'sessão encerrada');
assert.equal(m.listAccounts().length, 1, 'conta/dados locais não foram apagados');
assert.match(ls['fallou.reloginNotice'] ?? '', /ID 1 \(dono do app\)/);

wipeLs();
ls['fallou.sessionVersion'] = String(m.SESSION_VERSION);
m.store.setJson(m.KEYS.accounts, [{
  ...existing, uid: '10000007', email: OWNER,
  profile: { ...existing.profile, uid: '10000007', name: 'PUDIM', email: OWNER },
}]);
m.setSession('10000007');
assert.equal(m.loadSessionProfile(), null, 'dono como comum não entra na sessão velha');
assert.match(ls['fallou.reloginNotice'] ?? '', /completar o cadastro como UID 1/);
assert.equal(m.listAccounts().length, 1, 'conta do dono preservada p/ remapear');

/* ---------- fiação: cliente sem depender da RPC inexistente ---------- */
const auth = read('src/lib/auth.ts');
const db = read('src/lib/db.ts');
const app = read('src/App.tsx');
const complete = read('src/components/CompleteProfile.tsx');
const m061 = read('supabase/migrations/061_cadastro_rpc_uids_aposentados.sql');
assert.match(auth, /decideRegistrationUid\(/, 'login Google decide UID pela regra única');
assert.doesNotMatch(auth, /uid !== '1' &&\s*\(account\.profile\.name/,
  'sem isenção de incompleto p/ UID 1 no login Google');
assert.match(db, /rpcMissing\(rpc\.error\)/, 'register_profile ausente cai no caminho atual (pré-061)');
assert.match(db, /decideServerUidChange\(/, 'ensureProfile/alocação guardam a fronteira do UID 1');
assert.match(app, /const synced = await syncProfile\(next\);\s*if \(!synced\.ok\) return synced\.error;/,
  'completar cadastro só entra com a nuvem confirmando');
assert.match(complete, /if \(failure\) setError\(failure\)/,
  'recusa fica na tela de completar com erro visível');
assert.match(m061, /delete from public\.retired_uids where uid = 1;/,
  '061 pendente: dono verificado reclama o UID 1 aposentado');
assert.match(m061, /where p_uid <> 1/, '061 pendente: UID 1 nunca aposenta');

console.log('cadastro-uid1-conta-existente: ok');
