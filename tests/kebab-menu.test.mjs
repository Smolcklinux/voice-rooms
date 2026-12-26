// Menu kebab do Fallou (Gabriel, 2026-12-19): 3 pontinhos na sala
// (engrenagem + Centro de Diversão fundidos num menu só) e no perfil
// (alheio reagrupado, próprio novo). Nenhuma função dos menus antigos
// some, destrutivo vai por último separado, UID 1 é intocável e
// carteira nunca aparece no perfil alheio.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  activeKebabId,
  claimKebab,
  closeActiveKebab,
  kebabItemHint,
  profileKebabVisibility,
  roomKebabVisibility,
  visibleKebabGroups,
} from '../src/lib/kebabMenu.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const kebab = read('src/components/KebabMenu.tsx');
const kebabCss = read('src/components/kebab-menu.css');
const room = read('src/components/RoomView.tsx');
const profile = read('src/components/UserProfile.tsx');
const profileMenu = read('src/components/ProfileMenu.tsx');
const eu = read('src/components/EuTab.tsx');
const blockedList = read('src/components/BlockedList.tsx');

/* ---------------- lógica pura ---------------- */

// Grupo vazio/escondido some; item escondido nem entra (sem fantasma).
assert.deepEqual(
  visibleKebabGroups([
    { id: 'vazio', items: [] },
    { id: 'escondido', hidden: true, items: [{ id: 'x' }] },
    { id: 'ok', items: [{ id: 'a' }, { id: 'b', hidden: true }] },
    { id: 'grade', hasCustom: true, items: [] },
  ]).map((g) => g.id),
  ['ok', 'grade'],
);
// Destrutivo por último: grupo danger depois dos comuns e item
// danger depois dos comuns dentro do grupo (ordem estável).
const ordered = visibleKebabGroups([
  { id: 'seguranca', danger: true, items: [{ id: 'denunciar' }, { id: 'bloquear', danger: true }] },
  { id: 'relacao', items: [{ id: 'sair', danger: true }, { id: 'seguir' }] },
  { id: 'compartilhar', items: [{ id: 'copiar' }] },
]);
assert.deepEqual(ordered.map((g) => g.id), ['relacao', 'compartilhar', 'seguranca']);
assert.deepEqual(ordered[0].items.map((i) => i.id), ['seguir', 'sair']);
assert.deepEqual(ordered[2].items.map((i) => i.id), ['denunciar', 'bloquear']);
// Desativado mostra o motivo, nunca some em silêncio.
assert.equal(
  kebabItemHint({ id: 'cinema', disabled: true, disabledReason: 'Só dono/admin', hint: 'YouTube' }),
  'Só dono/admin',
);
assert.equal(kebabItemHint({ id: 'cinema', hint: 'YouTube' }), 'YouTube');
// Permissões da sala: configurar só dono; moderação dono/admin/UID 1
// (isRoomAdmin já é dono || admin || UID 1 no RoomView).
assert.deepEqual(roomKebabVisibility({ isHost: true, isRoomAdmin: true }), { configure: true, moderation: true });
assert.deepEqual(roomKebabVisibility({ isHost: false, isRoomAdmin: true }), { configure: false, moderation: true });
assert.deepEqual(roomKebabVisibility({ isHost: false, isRoomAdmin: false }), { configure: false, moderation: false });
// Porte 101: na oficial isRoomAdmin = staff UID 1–50 sem revogação;
 // na comum continua dono/admin nomeado/UID 1 (isRoomOwner=isHost).
assert.match(room, /const isRoomAdmin = isOfficialRoomView/);
assert.match(room, /: isRoomOwner \|\| roomAdmins\.includes\(profile\.uid\) \|\| isAppOwner\(profile\.uid\)/);
assert.match(room, /roomKebabVisibility\(\{ isHost: isRoomOwner, isRoomAdmin \}\)/); // porte 101: dono oficial configura
// UID 1: sem denunciar, sem bloquear.
assert.deepEqual(profileKebabVisibility({ isOwner: true }), { report: false, block: false });
assert.deepEqual(profileKebabVisibility({ isOwner: false }), { report: true, block: true });
// Um kebab aberto por vez: abrir o segundo fecha o primeiro.
let closed = [];
const releaseA = claimKebab('sala', () => closed.push('sala'));
assert.equal(activeKebabId(), 'sala');
const releaseB = claimKebab('perfil-outro', () => closed.push('perfil-outro'));
assert.deepEqual(closed, ['sala'], 'abrir outro kebab fecha o anterior');
assert.equal(activeKebabId(), 'perfil-outro');
closeActiveKebab('perfil-outro');
assert.equal(activeKebabId(), 'perfil-outro', 'closeActiveKebab poupa o id dado');
releaseB();
assert.equal(activeKebabId(), null);
releaseA();

/* ---------------- componente ---------------- */

assert.match(kebab, /h-11 w-11/, 'gatilho kebab tem alvo de 44x44');
assert.match(kebab, /aria-haspopup="dialog"/, 'gatilho anuncia a folha');
assert.match(kebab, /aria-expanded=\{expanded\}/, 'gatilho anuncia aberto/fechado');
assert.match(kebab, /role="dialog"/, 'folha é diálogo');
assert.match(kebab, /aria-modal="true"/, 'folha é modal');
assert.match(kebab, /min-h-\[52px\]/, 'linha do menu tem pelo menos 52px');
assert.match(kebab, /e\.key === 'Escape'/, 'Escape fecha');
assert.match(kebab, /onClick=\{onClose\}/, 'tocar fora (scrim) fecha');
assert.match(kebab, /useBackClose\(true, onClose, BACK_PRIORITY\.sheet/, 'voltar do celular fecha a folha');
assert.match(kebab, /claimKebab\(id/, 'registro global: um kebab por vez');
assert.match(kebab, /role=\{isSwitch \? 'switch' : undefined\}/, 'switch inline acessível');
assert.match(kebabCss, /z-index: 68/, 'z-68 abaixo de vídeo/combo/toast/balão');
assert.match(kebabCss, /safe-area-inset-bottom/, 'folha respeita safe-area');
assert.match(kebabCss, /prefers-reduced-motion/, 'reduced-motion sem movimento');
assert.doesNotMatch(kebab + kebabCss, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u, 'sem emoji no kebab');

/* ---------------- sala: kebab único, inventário completo ---------------- */

assert.match(room, /testId="room-kebab-btn"/, 'sala tem o botão kebab');
assert.match(room, /testId="room-kebab-sheet"/, 'sala tem a folha do kebab');
assert.doesNotMatch(room, /showGearMenu|showFunCenter/, 'engrenagem e Centro de Diversão fundidos');
assert.doesNotMatch(room, /aria-label="Centro de Diversão"|aria-label="Menu da sala"\s*>\s*<Icon name="settings"/, 'sem segundo menu no topo');
// Nome da sala continua abrindo informações (ação visível preservada).
assert.match(room, /onClick=\{\(\) => setShowInfo\(true\)\}/, 'nome da sala continua clicável');
// Grupos na ordem pedida.
const groupOrder = ['sala', 'diversao', 'preferencias', 'configurar', 'moderacao', 'sair']
  .map((id) => room.indexOf(`id: '${id}',`));
assert.ok(groupOrder.every((i) => i > 0), 'todos os grupos da sala existem');
assert.deepEqual([...groupOrder].sort((a, b) => a - b), groupOrder, 'grupos na ordem Sala/Diversão/Preferências/Configurar/Moderação/Sair');
for (const label of ['Sala', 'Diversão', 'Minhas preferências', 'Configurar sala', 'Moderação']) {
  assert.ok(room.includes(`label: '${label}'`), `grupo ${label}`);
}
// Inventário função a função: nada dos dois menus antigos some
// (roleta morta removida no lote sala 2026-12-26, decisão Gabriel).
for (const id of [
  'info', 'convidar', 'quem-esta', 'rank', 'copiar-id',
  'cinema', 'games', 'pk', 'loja', 'mochila', 'tarefas', 'saco',
  'megafone', 'comentario', 'efeitos', 'editar',
  'so-convidados', 'cadeiras', 'gerenciar', 'mutar-todos',
  'participantes', 'sair',
]) {
  assert.match(room, new RegExp(`id: '${id}'`), `item ${id} existe no kebab da sala`);
}
// Handlers reais reaproveitados (nenhum item fantasma).
for (const handler of [
  'setShowInfo(true)', 'setShowInviteFriends(true)', 'setShowAudience(true)',
  'setShowRank(true)', 'toggleCinema', 'setShowGamesCard(true)',
  'setShowPk(true)', "setFunPanel('shop')", "setFunPanel('accessories')",
  "setFunPanel('tasks')", 'setShowLucky(true)',
  'setShowTrumpet(true)', 'setShowBullet(true)', 'setShowFxSettings(true)',
  'setShowRoomSettings(true)', 'toggleInviteOnly', 'setShowRoomManage(true)',
  'onLeave',
]) {
  assert.ok(room.includes(handler), `handler ${handler} ligado`);
}
// Cinema: comum vê o tile desativado com motivo; admin liga/desliga.
assert.match(room, /disabled: !canRoomConfig/, 'Cinema desativado para comum (porte 101: oficial só donos)');
assert.match(room, /'Só dono\/admin'/, 'motivo do Cinema visível para comum');
// Configurar só dono, moderação dono/admin/UID 1.
assert.match(room, /hidden: !kebabVisibility\.configure/, 'configurar só para o dono');
assert.match(room, /hidden: !kebabVisibility\.moderation/, 'moderação só dono/admin/UID 1');
// Sair vermelho e separado, por último.
assert.match(room, /id: 'sair',\s*\n\s*danger: true/, 'grupo Sair é destrutivo separado');
// Confirmação nomeando o efeito: mutar todos e banir 24h.
assert.match(room, /Mutar todos no palco\?/, 'confirmar mutar todos nomeando o efeito');
assert.match(room, /Banir \{confirmBan\.name\} por 24h\?/, 'confirmar banir 24h nomeando quem');
assert.doesNotMatch(room, /onClick=\{\(\) => banFromRoom\(/, 'banir não acontece mais num toque só');
assert.doesNotMatch(room, /<button onClick=\{muteAllOnStage\}/, 'mutar todos não acontece num toque só');
// Denunciar sala: fluxo real, nunca a própria nem a do UID 1.
assert.match(room, /targetType="room"/, 'denúncia de sala usa targetType room');
assert.match(room, /hidden: isRoomOwner \|\| isOfficialRoomView \|\|/, 'denúncia de sala some para o dono (porte 101: oficial usa ticket)');
// Alvos tocados na folha Gerenciar sobem para 44px.
const manageSheet = room.slice(room.indexOf('gerenciar sala: admins'), room.indexOf('saco da sorte: escolher valor'));
assert.ok(manageSheet.length > 0, 'folha Gerenciar localizada');
assert.doesNotMatch(manageSheet, /(?<!min-h-11 shrink-0 )rounded-full bg-(paper\/10|red-500\/20) px-3 py-1\.5/, 'sem alvo pequeno nos botões de moderação');
assert.match(manageSheet, /min-h-11 shrink-0 rounded-full bg-red-500\/20/, 'banir com alvo de 44px');

/* ---------------- perfil alheio ---------------- */

assert.match(profile, /testId="userprofile-menu-btn"/, 'perfil alheio tem kebab no topo');
assert.doesNotMatch(profile, /<Icon name="settings" size=\{20\} \/>\s*\n\s*<\/button>\s*\n\s*\)\}/, 'engrenagem do perfil alheio virou kebab');
for (const label of ['Relação', 'Personalizar', 'Compartilhar', 'Segurança']) {
  assert.ok(profileMenu.includes(`label: '${label}'`), `grupo ${label} no perfil alheio`);
}
for (const id of [
  'profilemenu-unfollow-btn', 'profilemenu-nickname-btn',
  'profilemenu-share-btn', 'profilemenu-copyuid-btn',
  'profilemenu-report-btn', 'profilemenu-block-btn',
  'profilemenu-unblock-btn', 'profilemenu-block-confirm',
  'profilemenu-nickname-input', 'profilemenu-nickname-save',
]) {
  assert.ok(profileMenu.includes(id), `${id} preservado no menu do perfil`);
}
assert.match(profileMenu, /profileKebabVisibility\(\{ isOwner \}\)/, 'UID 1 sem denunciar/bloquear');
assert.match(profileMenu, /hidden: !security\.report/, 'denunciar some contra o UID 1');
assert.match(profileMenu, /hidden: !security\.block/, 'bloquear some contra o UID 1');
assert.match(profileMenu, /navigator\.share/, 'compartilhar usa navigator.share com reserva de copiar');
assert.match(profileMenu, /<ReportSheet/, 'denúncia continua no ReportSheet');
assert.doesNotMatch(profileMenu, /carteira|wallet/i, 'carteira nunca no menu do perfil alheio');
assert.doesNotMatch(profile, /data-testid="userprofile-wallet-btn"|WalletPanel/, 'carteira fora do perfil');

/* ---------------- perfil próprio + Eu ---------------- */

assert.match(profile, /testId="userprofile-own-menu-btn"/, 'perfil próprio tem kebab novo no topo');
assert.match(profile, /testId="userprofile-own-sheet"/, 'folha do kebab próprio');
for (const id of ['editar-perfil', 'compartilhar-perfil', 'copiar-meu-uid']) {
  assert.match(profile, new RegExp(`id: '${id}'`), `item ${id} no kebab próprio`);
}
// Compartilhar do topo saiu (duplicado); botão nomeado continua.
assert.equal((profile.match(/data-testid="userprofile-share-btn"/g) ?? []).length, 0, 'share do topo não duplica');
assert.match(profile, /testId: 'userprofile-share-btn'/, 'compartilhar vive no kebab próprio');
assert.match(profile, />\s*Compartilhar\s*<\/button>/, 'botão nomeado Compartilhar continua na tela');
// Config/sair/excluir não entram sem callback real chegando ao perfil.
const ownSheet = profile.slice(profile.indexOf('userprofile-own-sheet'), profile.indexOf('showMenu && !isMe'));
assert.doesNotMatch(ownSheet, /Configurações|Sair da conta|Excluir conta/, 'sem config/sair/excluir fantasma no kebab próprio');
// Eu mantém a engrenagem de configurações, agora com 44px.
assert.match(eu, /data-testid="eu-settings-btn"/, 'engrenagem do Eu preservada');
assert.match(eu, /eu-settings-btn"[^>]*h-11 w-11|h-11 w-11[^>]*eu-settings-btn/s, 'engrenagem do Eu com alvo de 44px');
assert.doesNotMatch(eu, /eu-kebab/, 'Eu não ganha segundo kebab');
// BlockedList aponta para os três pontinhos, não mais a engrenagem.
assert.match(blockedList, /três pontinhos/, 'BlockedList atualizado para o kebab');
assert.doesNotMatch(blockedList, /toque na engrenagem/, 'sem instrução velha da engrenagem');

// Copiar ID da sala nunca quebra sem clipboard: reserva textarea e,
// se as duas vias falharem, o aviso mostra o ID (sem botão morto).
assert.doesNotMatch(room, /navigator\.clipboard\?\.writeText\(roomState\.code\)\.then/, 'sem .then em clipboard possivelmente undefined');
assert.match(room, /copyRoomIdText\(roomState\.code\)/, 'copiar ID usa o helper com reserva');
assert.match(room, /document\.execCommand\('copy'\)/, 'reserva textarea/execCommand presente');
assert.match(room, /Não consegui copiar\. ID da sala: \$\{roomState\.code\}/, 'falha mostra o ID no aviso');
// Gatilho anuncia a folha aberta; confirmações respeitam safe-area;
// kebab do dono (UID 1) lista tudo que abre, sem denunciar/bloquear.
assert.match(kebab, /aria-controls=\{expanded \? controlsId : undefined\}/, 'aria-controls no gatilho');
assert.match(room, /controlsId="menu-sala"/, 'gatilho da sala aponta para a folha');
assert.equal((room.match(/pb-\[calc\(16px\+env\(safe-area-inset-bottom,0px\)\)\]/g) ?? []).length >= 2, true, 'safe-area nas confirmações mutar/banir');
assert.match(profile, /Opções do perfil do dono: apelido, compartilhar ou copiar UID/, 'aria-label completo do kebab do UID 1');
assert.doesNotMatch(profile, /Opções do perfil: deixar de seguir'/, 'sem aria-label incompleto antigo');

console.log('kebab-menu: ok');
