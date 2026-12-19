import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

// Bug 2026-12-19: smoke como Lago (UID100000) viu PUDIM UID100001 no
// Planeta, mas o banco só tinha PUDIM UID 1 e Lago UID100000 (a
// sequência nem tinha emitido 100001). Era contato fantasma gravado
// neste aparelho entrando pelo merge de conhecidos locais, sem
// conferência contra a nuvem e sem dedupe contra a pessoa real.

const planet = readFileSync('src/components/Planet.tsx', 'utf8');
const social = readFileSync('src/lib/social.ts', 'utf8');

// Extrai a função pura do Planet.tsx e executa de verdade.
const start = planet.indexOf('export function mergePlanetRecent');
assert.ok(start >= 0, 'mergePlanetRecent existe');
const end = planet.indexOf('\n}\n', start);
assert.ok(end > start, 'fim de mergePlanetRecent');
const fnSource = planet.slice(start, end + 3);
const { code } = transformSync(fnSource, { loader: 'ts', format: 'esm' });
const mod = await import(
  `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
);
const { mergePlanetRecent } = mod;

const now = Date.now();
const completo = {
  color: '#8b5cf6',
  petId: 'misterioso',
  gender: 'masculino',
  age: 24,
  termsAcceptedAt: now - 86400000,
  createdAt: now - 86400000,
};
const pudimReal = { uid: '1', name: 'PUDIM', ...completo };
const pudimFantasma = { uid: '100001', name: 'PUDIM', ...completo };
const conhecidoReal = { uid: '100002', name: 'Maria', ...completo, petId: 'astuto' };

// Com a nuvem confirmando só quem existe (UID 1 e 100002), o
// fantasma 100001 fica fora e o dono aparece uma vez, com UID 1.
const confirmado = mergePlanetRecent(
  [pudimReal],
  [pudimFantasma, conhecidoReal],
  '100000',
  new Set(),
  new Set(['1', '100002']),
);
assert.deepEqual(
  confirmado.map((c) => c.uid),
  ['1', '100002'],
  'fantasma local sem linha na nuvem não entra; dono só UID 1',
);

// Staff 1–50 isenta da conferência: a RLS pós-087 esconde staff
// incompleta do usuário comum; ausência visível não é fantasma.
const staffLocal = { uid: '2', name: 'Admin', ...completo };
const comStaff = mergePlanetRecent(
  [pudimReal],
  [staffLocal, pudimFantasma],
  '100000',
  new Set(),
  new Set(['1']),
);
assert.deepEqual(
  comStaff.map((c) => c.uid),
  ['1', '2'],
  'staff local fica; fantasma comum sai',
);

// Sem resposta da nuvem (offline), conhecido local continua
// aparecendo como antes — a trava não apaga gente real sem rede.
const offline = mergePlanetRecent(
  [],
  [conhecidoReal],
  '100000',
  new Set(),
  null,
);
assert.deepEqual(offline.map((c) => c.uid), ['100002'], 'offline mantém conhecido');

// Conferência ligada no carregamento do Planeta e no perfil aberto.
const profile = readFileSync('src/components/UserProfile.tsx', 'utf8');
assert.match(planet, /getProfilesOnCloud\(candidateUids\)/);
assert.match(planet, /cloudConfirmedUids/);
assert.match(social, /getProfilesOnCloud\(\[uid\]\)/);
assert.match(social, /verified && !verified\.has\(uid\)/);
assert.match(social, /ghost: true/);
assert.match(profile, /getUserProfileChecked/);
assert.match(profile, /userprofile-ghost/);
assert.match(profile, /Perfil não encontrado/);
assert.match(social, /export function purgeGhostContacts/);
assert.match(planet, /purgeGhostContacts\(candidateUids/);

console.log('planeta uid fantasma ok');
