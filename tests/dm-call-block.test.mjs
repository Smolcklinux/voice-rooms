// Combinado A (2026-12-17), dev 2: chamada 1 a 1 + bloquear/denunciar
// da DM — as frentes que as 7 telas combinadas não desenharam.
// Arquivos novos (DmCallBlock.tsx + lib/dmCallBlock.ts), sem tocar em
// Mensagem.tsx/social.ts/db.ts: reuso de call.ts, social.ts, reports.ts.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const lib = read('src/lib/dmCallBlock.ts');
const ui = read('src/components/DmCallBlock.tsx');

// ---- imunidade do UID 1: bloquear nunca, denunciar sem punição automática ----
assert.match(lib, /export function dmBlockEligibility[\s\S]*?isAppOwner\(peerUid\)\) return \{ allowed: false, refusal: 'owner' \}/, 'bloquear UID 1 recusado na regra');
assert.match(lib, /export function dmReportEligibility[\s\S]*?ownerTarget: isAppOwner\(peerUid\)/, 'denúncia contra UID 1 permitida e marcada');
assert.match(lib, /if \(!dmBlockEligibility\(myUid, peer\.uid\)\.allowed\) return false;/, 'blockDmPeer não chama o social contra UID 1');
assert.match(ui, /Bloquear indisponível/, 'menu explica o bloqueio indisponível do dono');
assert.match(ui, /nenhuma punição automática/, 'denúncia contra o dono avisa que não há punição automática');

// ---- reuso da infraestrutura existente, sem reinvenção ----
assert.match(lib, /from '\.\/social'/, 'bloqueio reusa social.ts');
assert.match(lib, /await blockUser\(contact, myUid\)/, 'bloquear é o blockUser existente');
assert.match(lib, /await submitReport\(\{/, 'denúncia é o submitReport existente');
assert.match(lib, /call\.requestCall\(\{/, 'chamada é o requestCall existente');
assert.doesNotMatch(lib + ui, /from '\.\/db'|from '\.\.\/lib\/db'/, 'nada de db.ts direto nos arquivos novos');

// ---- lote cherry-pick 059: SEM camada de servidor do palco ----
// A revogação de canPublish no servidor é frente separada (api nova)
// e não entra neste lote; vale o mic fechado no cliente, como em
// produção. Nada aqui pode fingir fechamento no servidor.
assert.doesNotMatch(lib, /stage-revoke|stage-grant|livekit-token/, 'sem api nova de palco neste lote');
assert.doesNotMatch(lib, /server: 'closed'/, 'nunca anuncia palco fechado no servidor');
assert.match(lib, /closeStageMicForCall/, 'mic do palco fechado no cliente');
assert.match(lib, /export async function endDmCallStageGuard/, 'fim da chamada não reabre mic sozinho');
assert.match(lib, /isBlocked\(peer\.uid\)/, 'não liga para pessoa bloqueada');

// ---- tela: alvos 44px+, sem emoji, sem barra duplicada, teclado ----
assert.doesNotMatch(ui, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u, 'sem emoji na interface nova');
assert.doesNotMatch(ui, /BottomNav|Planeta.*Festa.*Momentos/, 'nenhuma barra inferior duplicada');
assert.match(ui, /h-11 w-11/, 'botões do cabeçalho com 44px');
assert.match(ui, /min-h-\[52px\]/, 'linhas da folha com 52px');
assert.match(ui, /min-h-\[48px\]/, 'ações principais com 48px');
assert.doesNotMatch(ui, /\bh-(8|9|10)\b|\bw-(8|9|10)\b/, 'nenhum alvo abaixo de 44px');
assert.match(ui, /e\.key === 'Escape'/, 'Esc fecha a folha');
assert.doesNotMatch(ui, /useBackClose/, 'sem voltar-pilha neste lote (frente separada)');
assert.match(ui, /role="radiogroup"/, 'motivos da denúncia como radiogroup');
assert.match(ui, /Também bloquear/, 'denunciar oferece bloquear junto');
assert.match(ui, /export function DmBlockedBanner/, 'conversa bloqueada tem faixa própria no lugar do composer');
assert.match(ui, /data-testid="dm-call-btn"/, 'botão de ligar mantém o testid atual da DM');

console.log('dm-call-block: ok');
