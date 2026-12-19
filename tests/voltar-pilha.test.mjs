// Pilha única do voltar (Gabriel, 2026-12-16: voltar no celular fechava
// o navegador em vez de voltar dentro do app). Matriz do validador:
// LIFO com um dono só do histórico, X consome a entrada, raiz Planeta só
// sai, outra aba volta ao Planeta, sub-aba/filtro não empilha, passo de
// fluxo empilha, modal destrutivo voltar = cancelar. Aqui a pilha roda
// contra um histórico fake com travessias assíncronas (fila), igual ao
// popstate do navegador; o que só aparelho real prova está no relatório.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const { BackStack, BACK_PRIORITY } = await import('../src/lib/backStack.ts');

/** Histórico fake: entradas + índice + fila de travessias (popstate). */
class FakeHistory {
  constructor(entries = ['externa', 'raiz'], index = 1) {
    this.entries = entries;
    this.index = index;
    this.queue = [];
    this.popCb = null;
  }
  pushSentinel() {
    this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push('sentinela');
    this.index += 1;
  }
  goBack() {
    this.queue.push(-1);
  }
  goForward() {
    this.queue.push(1);
  }
  normalizeRoot() {
    const cur = this.entries[this.index];
    if (cur === 'sentinela' || cur === 'pn-morta') this.entries[this.index] = 'raiz';
  }
  onPop(cb) {
    this.popCb = cb;
    return () => {};
  }
  flush() {
    while (this.queue.length) {
      const next = this.index + this.queue.shift();
      if (next < 0 || next >= this.entries.length) continue;
      this.index = next;
      this.popCb?.(this.entries[this.index] === 'sentinela');
    }
  }
  pressBack() {
    this.goBack();
    this.flush();
  }
  get current() {
    return this.entries[this.index];
  }
  get exited() {
    return this.current === 'externa';
  }
}

function setup(entries, index) {
  const history = new FakeHistory(entries, index);
  const stack = new BackStack(history);
  stack.install();
  const closed = [];
  const layer = (label, priority = BACK_PRIORITY.screen, handler) =>
    stack.register(handler ?? (() => closed.push(label)), priority, label);
  return { history, stack, closed, layer };
}

// Raiz Planeta (nenhuma camada): voltar sai num toque.
{
  const { history } = setup();
  history.pressBack();
  assert.equal(history.exited, true, 'raiz Planeta: voltar sai');
}

// Outra aba raiz: voltar cai no Planeta (fecha a camada da aba), depois sai.
{
  const { history, closed, layer } = setup();
  layer('aba', BACK_PRIORITY.tab);
  history.pressBack();
  assert.deepEqual(closed, ['aba']);
  assert.equal(history.exited, false, 'outra aba volta ao Planeta, não sai');
  history.pressBack();
  assert.equal(history.exited, true, 'no Planeta, o próximo voltar sai');
}

// Exemplo do Gabriel: Planeta -> Privados -> conversa -> voltar -> voltar.
{
  const { history, closed, layer } = setup();
  layer('aba', BACK_PRIORITY.tab);
  layer('conversa');
  history.pressBack();
  assert.deepEqual(closed, ['conversa'], 'voltar fecha a conversa, fica nos Privados');
  assert.equal(history.exited, false);
  history.pressBack();
  assert.deepEqual(closed, ['conversa', 'aba'], 'voltar de novo cai no Planeta');
  history.pressBack();
  assert.equal(history.exited, true);
}

// LIFO com prioridades: modal > perfil > conversa > aba, um por toque.
{
  const { history, stack, closed, layer } = setup();
  layer('aba', BACK_PRIORITY.tab);
  layer('conversa');
  layer('perfil');
  layer('confirmar-apagar', BACK_PRIORITY.modal);
  assert.deepEqual(stack.snapshot(), ['aba', 'conversa', 'perfil', 'confirmar-apagar']);
  for (const expected of ['confirmar-apagar', 'perfil', 'conversa', 'aba']) {
    history.pressBack();
    assert.equal(closed.at(-1), expected, `voltar fecha ${expected}`);
    assert.equal(history.exited, false);
  }
  history.pressBack();
  assert.equal(history.exited, true);
}

// Fechar pelo X consome a entrada: nenhum voltar morto sobra.
{
  const { history, closed, layer } = setup();
  const closeX = layer('loja');
  closeX();
  history.pressBack();
  assert.deepEqual(closed, [], 'handler não roda no fechamento pelo X');
  assert.equal(history.exited, true, 'um voltar depois do X já sai da raiz');
}

// X numa camada do meio e reabrir: a pilha continua íntegra.
{
  const { history, closed, layer } = setup();
  layer('conversa');
  const closePerfil = layer('perfil');
  closePerfil();
  layer('loja-presentes', BACK_PRIORITY.sheet);
  history.pressBack();
  assert.deepEqual(closed, ['loja-presentes']);
  history.pressBack();
  assert.deepEqual(closed, ['loja-presentes', 'conversa']);
  history.pressBack();
  assert.equal(history.exited, true);
}

// Desregistrar fora de ordem (salto perfil -> DM desmonta a origem).
{
  const { history, closed, layer } = setup();
  layer('aba', BACK_PRIORITY.tab);
  const closePerfil = layer('perfil');
  layer('conversa');
  closePerfil();
  history.pressBack();
  assert.deepEqual(closed, ['conversa']);
  history.pressBack();
  assert.deepEqual(closed, ['conversa', 'aba']);
}

// Veto: envio do /pn pela metade não fecha.
{
  const { history, stack, closed, layer } = setup();
  let veto = true;
  layer('overlay', BACK_PRIORITY.overlay, () => (veto ? false : closed.push('overlay')));
  history.pressBack();
  assert.deepEqual(closed, [], 'veto mantém a camada');
  assert.equal(stack.depth, 1);
  assert.equal(history.exited, false);
  veto = false;
  history.pressBack();
  assert.deepEqual(closed, ['overlay'], 'sem veto, o próximo voltar fecha');
  history.pressBack();
  assert.equal(history.exited, true);
}

// Handler quebrado não prende a pessoa na tela.
{
  const { history, closed, layer } = setup();
  layer('conversa');
  layer('quebrada', BACK_PRIORITY.sheet, () => {
    throw new Error('boom');
  });
  history.pressBack();
  history.pressBack();
  assert.deepEqual(closed, ['conversa'], 'camada quebrada conta como fechada');
}

// Voltar duplo rápido: duas travessias na fila fecham duas camadas,
// sem vazar para fora do app.
{
  const { history, closed, layer } = setup();
  layer('conversa');
  layer('perfil');
  history.goBack();
  history.goBack();
  history.flush();
  assert.deepEqual(closed, ['perfil', 'conversa']);
  assert.equal(history.exited, false, 'duplo voltar não sai do app');
  history.pressBack();
  assert.equal(history.exited, true);
}

// Avançar nunca reabre tela fechada.
{
  const { history, closed, layer } = setup();
  layer('conversa');
  history.pressBack();
  assert.deepEqual(closed, ['conversa']);
  history.goForward();
  history.flush();
  assert.equal(history.current, 'raiz', 'avançar para a sentinela volta à raiz');
  assert.deepEqual(closed, ['conversa'], 'nada reabriu');
  history.pressBack();
  assert.equal(history.exited, true);
}

// Recarregar em cima da sentinela: um voltar sai, sem toque morto.
{
  const { history } = setup(['externa', 'raiz', 'sentinela'], 2);
  history.pressBack();
  assert.equal(history.exited, true, 'recarregar na sentinela não deixa voltar morto');
}

// Entrada morta do /pn de versão antiga: consumida num toque.
{
  const { history } = setup(['externa', 'raiz', 'pn-morta'], 2);
  history.pressBack();
  assert.equal(history.exited, true, 'entrada morta do /pn é consumida');
}

// Porta do APK (botão físico/gesto): mesma pilha, sem histórico.
{
  const { stack, closed, layer } = setup();
  assert.equal(stack.consumeBackPress(), false, 'raiz: shell pode sair');
  layer('sala', BACK_PRIORITY.room);
  layer('loja-presentes', BACK_PRIORITY.sheet);
  assert.equal(stack.consumeBackPress(), true);
  assert.deepEqual(closed, ['loja-presentes']);
  assert.equal(stack.consumeBackPress(), true);
  assert.deepEqual(closed, ['loja-presentes', 'sala']);
  assert.equal(stack.consumeBackPress(), false);
}

/* ---------------- fiação nas telas (estático) ---------------- */

const read = (path) => readFileSync(path, 'utf8');
const app = read('src/App.tsx');
const mensagem = read('src/components/Mensagem.tsx');
const admin = read('src/components/AdminPanel.tsx');
const euTab = read('src/components/EuTab.tsx');
const room = read('src/components/RoomView.tsx');

// Um dono só do histórico: pushState/popstate só no backStack.
const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`],
  );
for (const file of walk('src')) {
  if (!/\.(ts|tsx)$/.test(file) || file === 'src/lib/backStack.ts') continue;
  const src = read(file);
  assert.doesNotMatch(src, /pushState|addEventListener\('popstate'/, `${file} não mexe no histórico por conta própria`);
}
assert.doesNotMatch(admin, /fallouAdminPanel/, '/pn sem entrada própria (pilha comum)');
assert.match(admin, /useBackClose\(\s*true,/, '/pn é camada da pilha comum');
assert.match(admin, /onClick=\{requestClose\}[\s\S]{0,120}data-testid="pn-exit"/, 'X do /pn passa pelo requestClose');
assert.match(admin, /pn-enviar-passo/, 'passo do Enviar empilha');
assert.match(admin, /pn-sair-sem-enviar/, 'folha de saída do /pn: voltar cancela');

// App: aba raiz, sala, senha, convite, baú (sem chamada).
assert.match(app, /canTabBack \|\| tab !== 'planeta'/, 'voltar refaz a cadeia de abas até o Planeta');
assert.match(app, /BACK_PRIORITY\.room/, 'sala é camada acima da aba');
assert.match(app, /'senha-da-sala'/);
assert.match(app, /'convite-de-sala'/);
assert.doesNotMatch(app, /'chamada'/, 'sem camada de chamada');
assert.match(app, /replaceState\(window\.history\.state/, 'replaceState preserva o marcador da pilha');

// Conversa DM e confirmações destrutivas (voltar = cancelar).
assert.match(mensagem, /'conversa'/, 'conversa fecha no voltar');
assert.match(mensagem, /confirmar-excluir-conversa/);
assert.match(euTab, /openPanelFrom\('settings'/, 'subpainel volta para Configurações (E5/E6)');
assert.match(euTab, /openPanelFrom\('pet-studio', 'shop-pet'\)/, 'loja volta para o Estúdio do Pet');
assert.match(euTab, /'excluir-conta'/, 'excluir conta: voltar cancela');

// Sala: folhas inline registradas; cinema (modo sincronizado) não empilha.
for (const label of ['emojis-sala', 'gerenciar-sala', 'plateia', 'ludo', 'convite-cadeira']) {
  assert.match(room, new RegExp(`'${label}'`), `sala: ${label} na pilha`);
}
assert.doesNotMatch(room, /useBackClose\(cinemaMode/, 'cinema é modo da sala, não camada');
// Kebab da sala: a folha se registra sozinha com o id menu-sala
// (useBackClose existente, sem pilha nova).
assert.match(room, /id="menu-sala"/, 'sala: menu-sala na pilha');
assert.match(read('src/components/KebabMenu.tsx'), /useBackClose\(true, onClose, BACK_PRIORITY\.sheet, id\)/, 'folha kebab fecha no voltar');

// Folhas/painéis que se registram sozinhos (lojas, mochila, perfil...).
for (const file of [
  'GiftShopSheet', 'AccessoriesPanel', 'WalletPanel', 'UserProfile', 'DmSheet',
  'SeatSheet', 'RankSheet', 'RechargeModal', 'ReportSheet', 'PetStudio',
  'FollowList', 'BlockedList', 'NotificationsPanel', 'PrivacyPanel',
  'ModerationPanel', 'TasksPanel', 'InvitePanel', 'AvatarPicker',
  'PhotoSourceSheet', 'ProfileMenu', 'RoomEdit', 'RoomInfoPanel',
  'RoomInviteSheet', 'WealthLevel', 'GiftOverlay', 'Celebration',
]) {
  assert.match(read(`src/components/${file}.tsx`), /useBackClose\(/, `${file} na pilha do voltar`);
}
assert.match(read('src/components/EuPanels.tsx'), /useBackClose\(true, onClose/, 'painéis do Eu via PanelShell');
assert.match(read('src/components/registration.tsx'), /useBackClose\(true, onClose/, 'folhas do cadastro na pilha');
assert.match(read('src/main.tsx'), /installBackStack\(\)/, 'pilha ligada na abertura');

console.log('voltar-pilha.test.mjs OK');
