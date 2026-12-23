// Anúncio oficial 095 — cliente consome a `signature` do servidor.
// UID 1 assina "Fallou Oficial" puro; UID 2/3 assinam Equipe Fallou
// com o UID; autor fora de 1–3 ou assinatura divergente descarta o
// aviso (fail-closed). Servidor pré-095 (sem a coluna) deriva do
// autor, sem regressão. (Balão de presente com prova é o patch 02,
// gated à parte — fora deste lote.)
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');

const {
  expectedAnnouncementSignature,
  resolveAnnouncementSignature,
  isOfficialAnnouncementSignature,
} = await import('../src/lib/announcementSignature.ts');

// --- Assinatura esperada por autor ---
assert.equal(expectedAnnouncementSignature('1'), 'Fallou Oficial', 'UID 1 oficial puro');
assert.equal(expectedAnnouncementSignature('2'), 'Equipe Fallou · UID 2', 'UID 2 equipe');
assert.equal(expectedAnnouncementSignature('3'), 'Equipe Fallou · UID 3', 'UID 3 equipe');
assert.equal(expectedAnnouncementSignature('4'), null, 'UID 4 não assina aviso global');
assert.equal(expectedAnnouncementSignature('100000'), null, 'comum não assina');
assert.equal(expectedAnnouncementSignature(''), null, 'autor vazio não assina');

// --- Signature do servidor (095) conferida contra o autor ---
assert.equal(resolveAnnouncementSignature('1', 'Fallou Oficial'), 'Fallou Oficial');
assert.equal(resolveAnnouncementSignature('2', 'Equipe Fallou · UID 2'), 'Equipe Fallou · UID 2');
assert.equal(resolveAnnouncementSignature('3', 'Equipe Fallou · UID 3'), 'Equipe Fallou · UID 3');
// Forja/divergência: nunca exibe oficial sem UID 1, nem equipe com UID trocado.
assert.equal(resolveAnnouncementSignature('2', 'Fallou Oficial'), null, 'UID 2 não vira oficial puro');
assert.equal(resolveAnnouncementSignature('3', 'Fallou Oficial'), null, 'UID 3 não vira oficial puro');
assert.equal(resolveAnnouncementSignature('1', 'Equipe Fallou · UID 1'), null, 'divergência descarta');
assert.equal(resolveAnnouncementSignature('2', 'Equipe Fallou · UID 3'), null, 'UID trocado descarta');
assert.equal(resolveAnnouncementSignature('100000', 'Fallou Oficial'), null, 'comum forjando oficial descarta');
assert.equal(resolveAnnouncementSignature('1', 'fallou oficial'), null, 'caixa diferente não é a assinatura do servidor');
assert.equal(resolveAnnouncementSignature('1', ''), null, 'assinatura vazia presente descarta');
assert.equal(resolveAnnouncementSignature('1', 1), null, 'assinatura não-texto descarta');

// --- Servidor pré-095: sem a coluna, deriva do autor (sem regressão) ---
assert.equal(resolveAnnouncementSignature('1', undefined), 'Fallou Oficial');
assert.equal(resolveAnnouncementSignature('2', null), 'Equipe Fallou · UID 2');
assert.equal(resolveAnnouncementSignature('100000', undefined), null, 'autor fora de 1–3 descarta mesmo sem coluna');

// --- Selo oficial só da assinatura oficial resolvida ---
assert.equal(isOfficialAnnouncementSignature('Fallou Oficial'), true);
assert.equal(isOfficialAnnouncementSignature('Equipe Fallou · UID 2'), false);

// --- Contrato no código: db consome e confere; bolha sela pela assinatura ---
const db = read('src/lib/db.ts');
const lib = read('src/lib/announcements.ts');
const bubble = read('src/components/GlobalAnnouncementBubble.tsx');
const panel = read('src/components/AdminPanel.tsx');

assert.match(db, /signature\?: string \| null/, 'linha da RPC declara a signature do servidor');
assert.match(db, /resolveAnnouncementSignature\(createdBy, r\.signature\)/, 'leitura confere assinatura contra o autor');
assert.match(db, /if \(!signature\) return null;/, 'autor/assinatura inválidos descartam o aviso');
assert.match(lib, /return a\.signature;/, 'bolha exibe a signature resolvida, não deriva do createdBy');
assert.doesNotMatch(lib, /createdBy === '1' \? 'Fallou Oficial'/, 'sem derivação antiga no cliente');
assert.match(bubble, /isOfficialAnnouncementSignature\(current\.signature\)/, 'selo oficial pela assinatura resolvida');
assert.doesNotMatch(bubble, /current\.createdBy === '1'/, 'selo não sai do createdBy cru');
assert.match(panel, /expectedAnnouncementSignature\(me\.uid\)/, 'prévia do painel usa a mesma regra de assinatura');
assert.match(lib, /o texto nunca vem do broadcast/, 'ping forjado continua sem injetar texto');

console.log('anuncio-oficial-095: ok');
