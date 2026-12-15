// Regressão 2026-12-14 (noite): integração final do "corrija tudo".
// 1 push p/ todos, 2 sem Damas/Quiz mortos, 3 level-up celebrando,
// 4 apagar Momento na nuvem (migração 049 preparada, não aplicada),
// 5 heartbeat na sala em segundo plano, 6 texto do Não perturbe.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const room = read('src/components/RoomView.tsx');
const festa = read('src/components/Festa.tsx');
const app = read('src/App.tsx');
const tasks = read('src/components/TasksPanel.tsx');
const eu = read('src/components/EuTab.tsx');
const profile = read('src/components/UserProfile.tsx');
const presence = read('src/lib/presence.ts');
const db = read('src/lib/db.ts');
const mig = read('supabase/migrations/049_apagar_momento_convide.sql');
const rb = read('supabase/migrations/049_apagar_momento_convide_rollback.sql');

// 1) Presente avisa TODOS os destinatários, não só o primeiro.
assert.match(room, /notifyUsers\(recipients\.map\(\(r\) => r\.meta\.uid\)/, 'push p/ todos');
assert.doesNotMatch(room, /notifyUser\(recipients\[0\]/, 'sem push só p/ primeiro');

// 2) Sem jogo morto "Em breve" na sala nem na Festa; Ludo fica.
assert.doesNotMatch(room, /Damas|Quiz|Em breve/, 'sala sem jogo morto');
assert.doesNotMatch(festa, /Damas|quiz|Mais jogos a caminho/, 'Festa sem jogo morto');
assert.match(room, />Ludo</, 'Ludo continua na sala');

// 3) Level-up celebra com estrela no awardXp, uma vez por cruzamento,
// e a tarefa não empilha outra celebração quando subiu de nível.
assert.match(app, /makeCelebration\(\s*'star', `Nível \$\{after\}!`/, 'estrela no level-up');
assert.match(app, /if \(after <= before\) return null;/, 'sem cruzar, sem celebrar');
assert.match(app, /profileRef\.current = next;/, 'base fresca, sem celebrar em dobro');
assert.match(tasks, /if \(leveledUpTo\) return;/, 'tarefa não duplica celebração');
assert.equal((app.match(/<Celebration data=\{levelParty\}/g) ?? []).length, 2,
  'celebração na sala e no lobby');

// 4) Migração 049: RPCs com sessão verificada/dono, staff 1-3, UID 1
// imune, idempotente, sem grant p/ anon; Convide na exclusão de conta.
assert.match(mig, /create or replace function public\.delete_own_moment\(p_post_id uuid\)/);
assert.match(mig, /create or replace function public\.delete_own_moment_comment\(p_comment_id uuid\)/);
assert.match(mig, /falou_session_owner_uid\(\)/, 'prova de dono pela sessão');
assert.match(mig, /falou_verified_actor_uid\(3\)/, 'staff só UID 1-3 apaga de terceiro');
assert.match(mig, /v_author = 1 and coalesce\(v_actor, 0\) <> 1/, 'UID 1 imune');
assert.match(mig, /if not found then\n    return true;/, 'idempotente');
assert.doesNotMatch(mig, /grant execute on function public\.delete_own_moment\(uuid\) to anon/);
assert.match(mig, /delete from public\.invite_chests/);
assert.match(mig, /delete from public\.invites/);
assert.match(mig, /delete from public\.invite_codes/);
assert.match(mig, /Sessão verificada necessária: entre com o Google para excluir a conta/,
  'trava da 027 mantida na exclusão');
assert.match(rb, /drop function if exists public\.delete_own_moment\(uuid\);/);
assert.match(rb, /drop function if exists public\.delete_own_moment_comment\(uuid\);/);
assert.doesNotMatch(rb, /invite_chests/, 'rollback volta à 027 sem Convide');
// Cliente: só RPC, sem DELETE direto amarrado a UID declarado.
assert.match(db, /sb\.rpc\('delete_own_moment', \{ p_post_id: postId \}\)/);
assert.match(db, /sb\.rpc\('delete_own_moment_comment', \{ p_comment_id: commentId \}\)/);
assert.doesNotMatch(db, /from\('moments_posts'\)\n      \.delete\(\)/, 'sem DELETE direto de post');
// Botão apagar na lista de momentos do perfil, igual ao feed.
assert.match(profile, /perfil-momento-delete-/, 'lixeira no perfil');
assert.match(profile, /Apagar este momento\?/, 'confirmação no perfil');
assert.match(profile, /deleteOwnMoment\(m, me\.uid\)/, 'apaga pelo mesmo caminho do feed');

// 5) Heartbeat continua em segundo plano só dentro da sala.
assert.match(presence, /keepAliveWhenHidden/, 'opção de manter presença');
assert.match(presence, /!document\.hidden \|\| opts\.keepAliveWhenHidden/);
assert.match(app, /keepAliveWhenHidden: view\.kind === 'room'/, 'só na sala, não no lobby');

// 6) Não perturbe avisa que também bloqueia chamada.
assert.match(eu, /sem tocar chamada \(fica registrada como perdida\)/, 'DND menciona chamada');

console.log('integracao-final-corrija-tudo: OK');
