// Painel /pn (2026-12-16): busca encontra usuário comum, molduras
// únicas enviáveis e recompensa de primeiro usuário idempotente.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const panel = read('src/components/AdminPanel.tsx');
const db = read('src/lib/db.ts');
const sql = read('supabase/migrations/058_painel_busca_molduras_bau.sql');

/* busca */
assert.match(db, /export async function searchUsersForPanel/, 'busca própria do painel');
assert.match(db, /rpc\('admin_search_users'/, 'RPC staff de busca');
assert.match(db, /includeBanned: true/, 'fallback inclui banido');
assert.match(db, /\.order\('created_at', \{ ascending: false \}\)\.limit\(50\)/, 'recentes primeiro, 50');
assert.match(panel, /Usuário \(UID, nome ou e-mail\)/, 'rótulo diz os três caminhos');
assert.match(panel, /Usuários mais recentes/, 'lista ao abrir, sem precisar digitar');
assert.match(panel, /searchState === 'error'/, 'erro visível e persistente');
assert.match(panel, /Nenhum usuário encontrado para essa busca/, 'vazio honesto');
assert.match(sql, /falou_verified_actor_uid\(50\)/, 'busca só staff verificada 1-50');
assert.match(sql, /p\.uid::text like/, 'UID parcial encontra');
assert.match(sql, /lower\(coalesce\(p\.email, ''\)\) like/, 'e-mail encontra sem sair no resultado');
assert.doesNotMatch(sql, /select p\.uid, p\.email/, 'e-mail não é devolvido');

/* molduras únicas */
for (const pet of ['astuto','carismatico','apaixonado','energetico','misterioso','ousado']) {
  assert.match(sql, new RegExp(`frame-constelacao-${pet}`), `whitelist inclui ${pet}`);
}
assert.match(sql, /frame-oficial' and actor_uid <> 1/, 'Oficial continua só UID 1');
assert.match(sql, /falou_verified_actor_uid\(3\)/, 'entrega só painel completo 1-3');

/* recompensa de primeiro usuário */
assert.match(panel, /Dar recompensa de primeiro usuário/, 'botão claro no painel');
assert.match(panel, /me\.uid === '1' && \(/, 'função restrita ao UID 1 na tela');
assert.match(panel, /Confirmar e conceder/, 'confirmação antes de enviar');
assert.match(panel, /1\.000 cristais/, 'confirmação mostra os cristais');
assert.match(db, /createdBy !== '1'/, 'cliente trava UID 1');
assert.match(sql, /admin_grant_welcome_reward/, 'RPC da recompensa');
assert.match(sql, /falou_verified_actor_uid\(1\)/, 'servidor só UID 1');
assert.match(sql, /already/, 'já resgatou avisa sem creditar');
assert.match(sql, /delete from public\.welcome_dismissals/, 'dispensa/bug concede uma vez');
assert.match(sql, /'welcome:' \|\| p_to_uid::text/, 'mesma chave idempotente do baú');
assert.match(sql, /equipped_frame = my_frame/, 'moldura do pet vestida');
console.log('painel-busca-molduras-bau OK');
