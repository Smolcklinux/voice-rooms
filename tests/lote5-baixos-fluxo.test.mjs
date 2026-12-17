// Lote 5 (baixos) — testes que EXECUTAM a lógica, não asserção de texto.
// Cada bloco reproduz o fluxo do baixo corrigido com entradas/saídas reais.
import assert from 'node:assert/strict';
import { ageFromBirthDate, birthDateProblem, MAX_AGE, petFromAnswers } from '../src/lib/personality.ts';
import {
  giftIsBig,
  giftTotal,
  isRoomInviteFresh,
  panelGrantExpiresAt,
  recentDuplicateReport,
  REPORT_COOLDOWN_MS,
  ROOM_INVITE_TTL_MS,
} from '../src/lib/baixosLogic.ts';

// B11 + 1b-4: idade consistente entre cadastros, 30/02 recusado, futuro
// com motivo próprio, teto único de 100 (antes 120 x 100).
const now = new Date(2026, 11, 16, 12);
assert.equal(MAX_AGE, 100);
assert.equal(ageFromBirthDate('2000-02-29', now), 26, '29/02 em ano bissexto vale');
assert.equal(ageFromBirthDate('2000-02-30', now), null, '30/02 não rola para março');
assert.equal(birthDateProblem('2000-02-30', now), 'invalida');
assert.equal(birthDateProblem('2027-01-01', now), 'futura');
assert.equal(birthDateProblem('', now), 'vazia');
assert.equal(birthDateProblem('abc', now), 'invalida');
assert.equal(birthDateProblem('1921-12-16', now), 'acima-do-teto', '105 anos barra nos dois cadastros');
assert.equal(ageFromBirthDate('1926-12-16', now), 100, '100 exatos passa');
assert.equal(ageFromBirthDate('2008-12-17', now), 17, 'aniversário amanhã ainda é 17');
assert.equal(ageFromBirthDate('2008-12-16', now), 18, 'aniversário hoje é 18');

// S22: denúncia duplicada dentro de 24h não cria outra; fora da janela, cria.
const t0 = 1_700_000_000_000;
const reports = [
  { reporterUid: '10000001', targetUid: '10000002', targetType: 'user', at: t0 },
  { reporterUid: '10000001', targetUid: 'SALA1', targetType: 'room', at: t0 },
];
assert.equal(
  recentDuplicateReport(reports, { reporterUid: '10000001', targetUid: '10000002', targetType: 'user' }, t0 + 3600e3)?.at,
  t0,
  'mesmo alvo em 1h = duplicada',
);
assert.equal(
  recentDuplicateReport(reports, { reporterUid: '10000001', targetUid: '10000002', targetType: 'user' }, t0 + REPORT_COOLDOWN_MS + 1),
  null,
  'depois de 24h pode denunciar de novo',
);
assert.equal(
  recentDuplicateReport(reports, { reporterUid: '10000009', targetUid: '10000002', targetType: 'user' }, t0 + 3600e3),
  null,
  'outra pessoa denunciando não é duplicada',
);
assert.equal(
  recentDuplicateReport(reports, { reporterUid: '10000001', targetUid: '10000002', targetType: 'room' }, t0 + 3600e3),
  null,
  'tipo diferente não é duplicada',
);

// B15: convite de sala expira em 24h (antes aparecia dias depois).
const iso = (ms) => new Date(ms).toISOString();
assert.equal(isRoomInviteFresh(iso(t0), t0 + 3600e3), true);
assert.equal(isRoomInviteFresh(iso(t0), t0 + ROOM_INVITE_TTL_MS + 1), false, 'convite de ontem+ não é atual');
assert.equal(isRoomInviteFresh('não-é-data', t0), false);
assert.equal(isRoomInviteFresh(iso(t0 + 3600e3), t0), false, 'data muito no futuro não vale');

// A13: validade do painel conta da criação, igual ao servidor.
const created = t0;
assert.equal(panelGrantExpiresAt({ createdAt: created, durationDays: 7 }), created + 7 * 86400e3);
assert.equal(panelGrantExpiresAt({ createdAt: created, durationDays: null }), null, 'sem prazo = permanente');
assert.equal(panelGrantExpiresAt({ createdAt: created }), null);
const resgateDia6 = created + 6 * 86400e3;
assert.equal(
  Math.ceil((panelGrantExpiresAt({ createdAt: created, durationDays: 7 }) - resgateDia6) / 86400e3),
  1,
  'resgatar no dia 6 de 7 deixa 1 dia, não 7',
);

// B15: presente grande pelo total (100x10), não pelo unitário.
assert.equal(giftTotal(10, 100), 1000);
assert.equal(giftIsBig(10, 100), true, '100x10 é grande');
assert.equal(giftIsBig(10, 10), false);
assert.equal(giftIsBig(499, 1), true);
assert.equal(giftIsBig(10, 1, 1000), true, 'total do evento manda');
assert.equal(giftIsBig(10), false);

// Fluxo do teste do pet: 6 respostas iguais definem aquele pet; empate
// resolve pela primeira resposta (determinístico, sem sorteio).
assert.equal(petFromAnswers(Array(6).fill('misterioso')), 'misterioso');
assert.equal(petFromAnswers(['ousado', 'astuto', 'ousado', 'astuto', 'ousado', 'astuto']), 'ousado');

console.log('lote5-baixos-fluxo OK');
