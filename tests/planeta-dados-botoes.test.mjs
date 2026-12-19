import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Gabriel 2026-12-17: Popular/Descobrir/Novatos vazios com conta
// novata existente; Meu pet me leva/Combinou clicou e não foi a
// lugar nenhum. Causa: termos espelhados antes do INSERT (0 linhas),
// linha nascia sem aceite e o filtro de completude escondia o comum.
const planet = readFileSync('src/components/Planet.tsx', 'utf8');
const db = readFileSync('src/lib/db.ts', 'utf8');
const auth = readFileSync('src/lib/auth.ts', 'utf8');

// Termos na mesma gravação que cria a linha + espelho depois da RPC.
assert.match(db, /termsAcceptedAt\?: number/);
assert.match(db, /fields\.terms_accepted_at = termsAt/);
assert.match(db, /function validTermsAcceptedAt/);
assert.match(db, /mainViaRpc && rpcTermsAt/);
assert.match(auth, /termsAcceptedAt: account\.termsAcceptedAt/);
// Idade derivada da data de nascimento no salvar explícito.
assert.match(db, /profile\.age \?\? ageFromBirthDate\(profile\.birthDate\)/);
// Popular = online + recentes (online primeiro, sem fingir online).
assert.match(planet, /Popular também mostra gente real recente/);
assert.doesNotMatch(planet, /if \(tab === 'popular'\) return online;/);
// Conhecidos reais entram mesmo se a nuvem devolver lista vazia.
assert.match(planet, /export function mergePlanetRecent/);
assert.match(planet, /mergePlanetRecent\(mine, known, profile\.uid, loadBlockedUids\(\), cloudConfirmedUids\)/);
assert.match(planet, /!blocked\.has\(c\.uid\)/);
// Próprio perfil sincroniza ao abrir o Planeta, erro visível + retry.
assert.match(planet, /syncSessionProfileToCloud\(profile, \{ force \}\)/);
assert.match(planet, /Tentar sincronizar de novo/);
assert.match(planet, /Complete seu cadastro para aparecer no Planeta/);
assert.match(auth, /sessionSyncInFlight/, 'boot e Planeta não duplicam sync');
// Botões sem sala com gente têm destino real e rótulo honesto.
assert.match(planet, /Ver salas na Festa/);
assert.match(planet, /Destino real, não clique morto/);
assert.match(planet, /noticeRef\.current\?\.scrollIntoView/);

console.log('planeta dados + botoes ok');

// Validador 78: título honesto e merge sem ressuscitar banido/foto removida.
assert.match(planet, /Quem está por aqui/);
assert.doesNotMatch(planet, /Quem está online agora/);
assert.match(planet, /!c\.banned/);
assert.match(planet, /avatarUrl: c\.photoRemovedAt \? undefined : c\.avatarUrl/);
assert.match(planet, /Boolean\(c\.termsAcceptedAt\)/);
console.log('planeta validador ok');
