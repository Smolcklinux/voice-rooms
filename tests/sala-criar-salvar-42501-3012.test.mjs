// 30/12 noite — criar sala (UID 3) + salvar na engrenagem (Gabriel)
// morriam com 42501 para todas as contas:
// 1) trigger invoker da 101 chamava função revogada
//    (falou_official_name_reserved) -> migração 108 concede EXECUTE
//    das funções puras a anon/authenticated, regra intacta.
// 2) preflight só vinculava em mismatch; unknown (sem vínculo)
//    nunca tentava link_my_auth_id -> agora tenta sempre que não
//    vinculado, repete insert 1x após vínculo e nunca manda
//    sair/entrar.
// 3) engrenagem = configuração geral (capa/fundo, tema/assuntos,
//    anúncio, PIN) com Sair da sala visível; nome da sala no topo
//    clicável abre informações p/ dono e usuário.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const mig = read('supabase/migrations/108_nome_reservado_trigger_execute.sql');
assert.match(mig, /grant execute on function public\.falou_official_name_reserved\(text\)\s+to anon, authenticated;/);
assert.match(mig, /grant execute on function public\.falou_official_normalize_name\(text\)\s+to anon, authenticated;/);
assert.match(mig, /falou_protect_official_room/, 'aborta sem trigger da 101');
assert.match(mig, /has_function_privilege\('authenticated'/, 'pós-check de grant');
assert.doesNotMatch(mig, /^drop trigger|^drop function/im, 'correção mínima, sem derrubar regra');

const { shouldAttemptRoomCreateLink, roomCreateRefusalMessage } =
  await import('../src/lib/roomCreateDecision.ts');
assert.equal(shouldAttemptRoomCreateLink('unknown'), true, 'unknown tenta vincular (UID 3)');
assert.equal(shouldAttemptRoomCreateLink('mismatch'), true);
assert.equal(shouldAttemptRoomCreateLink('linked'), false);
for (const msg of [
  'E-mail da sessão não confirmado.',
  'E-mail da sessão não confere com o perfil.',
  'Sessão vinculada a perfil de equipe: vínculo precisa de diagnóstico do painel.',
  null,
]) {
  const shown = roomCreateRefusalMessage(msg);
  assert.doesNotMatch(shown, /saia e entre de novo com o mesmo e-mail/i, shown);
  assert.match(shown, /sala/i, shown);
}

const db = read('src/lib/db.ts');
// Toda mensagem de recusa precisa atravessar o catch de createRoom
// (fiscal 30/12: a de e-mail divergente era engolida e virava
// "confira a internet").
const catchFilter = /criar a sala|não foi criada|diagnóstico do painel|sessão verificada da sua conta/;
assert.match(db, catchFilter, 'filtro do catch presente');
for (const msg of [
  'E-mail da sessão não confirmado.',
  'E-mail da sessão não confere com o perfil.',
  'Sessão vinculada a perfil de equipe: vínculo precisa de diagnóstico do painel.',
  'Sessão verificada necessária.',
  null,
]) {
  assert.match(roomCreateRefusalMessage(msg), catchFilter, `mensagem atravessa catch: ${msg}`);
}
const info = read('src/components/RoomInfoPanel.tsx');
assert.match(info, /data-testid="room-info-cover"/, 'capa/fundo nas informações');
assert.match(info, /data-testid="room-info-edit-name"[\s\S]{0,200}Icon name="edit"/, 'lápis do dono');
const types = read('src/lib/types.ts');
assert.ok((types.match(/\{ topic:/g) ?? []).length >= 16, 'mais assuntos/temas');
const walls = read('src/lib/wallpapers.ts');
assert.ok((walls.match(/\{ id:/g) ?? []).length >= 18, 'mais fundos');
const createRoom = db.slice(
  db.indexOf('export async function createRoom'),
  db.indexOf('/** Exclui a sala do dono'),
);
assert.match(createRoom, /shouldAttemptRoomCreateLink\(await checkRoomCreateSession/, 'preflight vincula unknown');
assert.match(createRoom, /ins\.error\?\.code === '42501' && attempt === 0 && await tryLinkSession\(\)/, 'retry 1x após vínculo');
assert.doesNotMatch(createRoom, /Saia e entre de novo/, 'nunca manda sair/entrar');

const edit = read('src/components/RoomEdit.tsx');
for (const label of ['Capa e fundo', 'Tema e assuntos', 'Fundos da sala (templates)', 'Tema da sala (assunto principal)', 'Assuntos da sala (etiquetas, até 3)', 'Sair da sala']) {
  assert.match(edit, new RegExp(label.replace(/[()]/g, '\\$&')), label);
}
assert.match(edit, /data-testid="room-edit-leave"/);
assert.match(edit, /onLeave\?: \(\) => void/, 'sair só dentro da sala, sem botão morto na aba Eu');

const view = read('src/components/RoomView.tsx');
assert.match(view, /data-testid="room-name-info-btn"[\s\S]{0,200}min-h-11/, 'nome clicável com alvo de toque');
assert.match(view, /aria-label="Configurações da sala"/, 'engrenagem geral p/ todos');
assert.match(view, /data-testid="room-fx-leave"[\s\S]{0,300}Sair da sala/, 'sair visível p/ não-dono');
assert.equal((view.match(/onLeave=\{onLeave\}/g) ?? []).length, 2, 'sair nos dois RoomEdit da sala');

console.log('sala-criar-salvar-42501-3012 ok');
