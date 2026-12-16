// Regressão Convide e Ganhe (2026-12-14): escada de baús, anti-fraude,
// selo Fallou Star 90 dias e crédito só com confirmação do servidor.
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
const lib = read('src/lib/invite.ts');
const panel = read('src/components/InvitePanel.tsx');
const app = read('src/App.tsx');
const eu = read('src/components/EuTab.tsx');
const sql = read('supabase/migrations/042_convide_e_ganhe.sql');
const social = read('src/lib/social.ts');
const db = read('src/lib/db.ts');
const userProfile = read('src/components/UserProfile.tsx');
const planet = read('src/components/Planet.tsx');

// Escada 5/10/20/35/50/75/100 e recompensas reais do catálogo
for (const goal of [5, 10, 20, 35, 50, 75, 100]) {
  assert.match(lib, new RegExp(`goal: ${goal}`), `baú com meta ${goal}`);
  assert.match(sql, new RegExp(`then ${goal}`), `servidor confere meta ${goal}`);
}
assert.match(lib, /INVITE_CRYSTALS = 1000/, 'convidado ganha 1.000 cristais');
assert.match(lib, /frame-pulso-neon/, 'baú 2 moldura temática real');
assert.match(lib, /entry-meteoro/, 'baú 4 efeito de entrada real');
assert.match(lib, /frame-nevoa-galactica/, 'baú 5 moldura temática real');
assert.match(lib, /star: true/, 'último baú dá o selo Fallou Star');
assert.match(sql, /interval '90 days'/, 'selo vale 90 dias no servidor');

// Anti-fraude no servidor
assert.match(sql, /invitee_uid bigint not null unique/, 'um convite por conta');
assert.match(sql, /inviter_uid <> invitee_uid/, 'sem autoconvite no banco');
assert.match(sql, /Convite para si mesmo não conta/, 'autoconvite recusado');
assert.match(sql, /interval '7 days'/, 'só conta nova');
assert.match(sql, /primary key \(uid, chest\)/, 'baú abre uma vez');
assert.match(sql, /Este baú já foi aberto/, 'baú não abre duas vezes');
assert.match(lib, /code === fallbackInviteCode\(myUid\)/, 'cliente também barra autoconvite');

// Crédito só depois da confirmação do servidor
assert.match(lib, /sb\.rpc\('invite_redeem'/, 'resgate via RPC');
assert.match(lib, /creditProvenSource\(myUid, 'invite'\)/, 'cristais só com confirmação, creditados no servidor');
assert.match(lib, /sb\.rpc\('invite_open_chest'/, 'baú via RPC');
assert.match(lib, /ownAccessory\(chest\.item\.category/, 'item entra na mochila');
// Baú soma dias em cima da validade atual e nunca encurta item já possuído
assert.match(lib, /Math\.max\(Date\.now\(\), current\)/, 'dias do baú somam na validade atual');
assert.match(social, /Math\.max\(expires\[key\] \?\? 0, expiresAt\)/, 'entrega nunca encurta validade');
assert.match(social, /Já era permanente/, 'item permanente não vira item que vence');

// Link personalizado, tela do convite e botão na aba Eu
assert.match(lib, /\?convite=/, 'link personalizado com código');
assert.match(app, /InviteLanding/, 'tela do link no App');
assert.match(panel, /está te convidando para participar do Fallou/, 'banner com nome de quem convidou');
assert.match(panel, /navigator\.share/, 'compartilhar nativo');
assert.match(eu, /eu-invite-earn-card/, 'botão Convide e Ganhe na aba Eu');
assert.match(eu, /FallouStarBadge/, 'selo junto ao nome no Eu');
assert.doesNotMatch(panel + lib, /épico|raro|lendário/i, 'sem raridade na UI');

// Selo visível para os outros (perfil + Planeta), vindo da nuvem
assert.match(db, /fallou_star_until/, 'validade do selo vem da nuvem');
assert.match(userProfile, /FallouStarBadge until=\{person\.starUntil/, 'selo no perfil de qualquer pessoa');
assert.match(planet, /FallouStarIcon until=\{u\.starUntil\}/, 'medalhinha no Planeta');
// Erro definitivo de convite não repete em toda abertura; sessão pendente é silenciosa
assert.match(lib, /conta nova\|só vale/, 'conta antiga limpa o código pendente');
assert.match(lib, /retry: true/, 'sessão pendente tenta de novo sem assustar');
assert.match(app, /!result\.ok && !result\.retry/, 'sem toast no retry silencioso');
// Compartilhar sem link duplicado; cancelar não copia
assert.doesNotMatch(panel, /cristais: \$\{link\}/, 'link não duplica no compartilhar');
assert.match(panel, /AbortError/, 'cancelar compartilhar não copia');

console.log('invite: ok');
