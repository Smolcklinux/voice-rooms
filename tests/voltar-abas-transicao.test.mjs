// Voltar entre abas + transição (Gabriel, 2026-12-19): trocar de aba
// registra a anterior e o voltar refaz o caminho, sem fechar o
// navegador; Planeta é a raiz; transição segue a ordem da barra e o
// voltar entra pela esquerda; aba visitada fica montada escondida
// (keep-alive) sem a camada dela roubar o voltar da aba visível.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { TabHistory, tabDirection, TAB_ORDER } = await import('../src/lib/tabHistory.ts');
const { BackStack, BACK_PRIORITY } = await import('../src/lib/backStack.ts');

// Ordem oficial da barra.
assert.deepEqual([...TAB_ORDER], ['planeta', 'festa', 'momento', 'mensagem', 'eu']);

// Exemplo do Gabriel: Planeta -> Festa -> Mensagens -> Eu, voltar refaz.
{
  const h = new TabHistory();
  assert.equal(h.current, 'planeta');
  assert.equal(h.canGoBack, false, 'raiz não tem anterior');
  assert.equal(h.visit('festa'), 'forward');
  assert.equal(h.visit('mensagem'), 'forward');
  assert.equal(h.visit('eu'), 'forward');
  assert.equal(h.back(), 'mensagem');
  assert.equal(h.back(), 'festa');
  assert.equal(h.back(), 'planeta');
  assert.equal(h.back(), null, 'na raiz o voltar sai (shell decide)');
}

// Mesma aba não duplica; direção segue a ordem da barra.
{
  const h = new TabHistory();
  h.visit('eu');
  assert.equal(h.visit('eu'), 'none');
  assert.equal(h.depth, 2, 'tocar na aba atual não empilha');
  assert.equal(h.visit('festa'), 'back', 'toque para a esquerda desliza de volta');
  assert.equal(h.back(), 'eu', 'anterior literal é preservada');
}

// Tocar no Planeta limpa a cadeia (raiz): próximo voltar sai.
{
  const h = new TabHistory();
  h.visit('festa');
  h.visit('eu');
  assert.equal(h.visit('planeta'), 'back');
  assert.equal(h.canGoBack, false);
  assert.equal(h.back(), null);
}

// Reset de sessão volta à raiz limpa.
{
  const h = new TabHistory();
  h.visit('mensagem');
  h.reset();
  assert.deepEqual(h.snapshot(), ['planeta']);
}

// Teto da pilha: entradas antigas caem, atual fica.
{
  const h = new TabHistory();
  for (let i = 0; i < 40; i++) h.visit(i % 2 ? 'festa' : 'eu');
  assert.ok(h.depth <= 12, `pilha com teto (depth=${h.depth})`);
  assert.equal(h.current, 'festa');
}

// Direções puras.
assert.equal(tabDirection('planeta', 'eu'), 'forward');
assert.equal(tabDirection('eu', 'planeta'), 'back');
assert.equal(tabDirection('festa', 'festa'), 'none');

/* -------- camada de aba escondida não rouba o voltar (keep-alive) -------- */

class FakeHistory {
  constructor() {
    this.entries = ['externa', 'raiz'];
    this.index = 1;
    this.queue = [];
    this.popCb = null;
  }
  pushSentinel() {
    this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push('sentinela');
    this.index += 1;
  }
  goBack() { this.queue.push(-1); }
  normalizeRoot() {}
  onPop(cb) { this.popCb = cb; return () => {}; }
  flush() {
    while (this.queue.length) {
      const next = this.index + this.queue.shift();
      if (next < 0 || next >= this.entries.length) continue;
      this.index = next;
      this.popCb?.(this.entries[this.index] === 'sentinela');
    }
  }
  pressBack() { this.goBack(); this.flush(); }
  get exited() { return this.entries[this.index] === 'externa'; }
}

{
  const history = new FakeHistory();
  const stack = new BackStack(history);
  stack.install();
  const closed = [];
  stack.setActiveScope('eu');
  // Painel aberto no Eu; pessoa troca para Mensagens (keep-alive).
  stack.register(() => closed.push('painel-eu'), BACK_PRIORITY.screen, 'painel-eu');
  stack.register(() => closed.push('aba'), BACK_PRIORITY.tab, 'aba');
  stack.setActiveScope('mensagem');
  history.pressBack();
  assert.deepEqual(closed, ['aba'], 'voltar na aba visível não fecha painel escondido');
  // Voltando ao Eu, o painel volta a responder ao voltar.
  stack.setActiveScope('eu');
  history.pressBack();
  assert.deepEqual(closed, ['aba', 'painel-eu']);
  history.pressBack();
  assert.equal(history.exited, true, 'sem camada visível, voltar sai da raiz');
}

/* -------- fiação real: BackStack + TabHistory, voltar repetido -------- */

{
  const history = new FakeHistory();
  const stack = new BackStack(history);
  stack.install();
  const tabs = new TabHistory();
  tabs.visit('festa');
  tabs.visit('mensagem');
  tabs.visit('eu');
  stack.setActiveScope('eu');
  // Igual ao App: handler desce um degrau e retorna true (persistente);
  // ao chegar no Planeta, o efeito desregistra a camada.
  const unregister = stack.register(() => {
    const prev = tabs.back() ?? 'planeta';
    stack.setActiveScope(prev);
    if (prev === 'planeta') unregister();
    return prev === 'planeta' ? undefined : true;
  }, BACK_PRIORITY.tab, 'aba');
  history.pressBack();
  assert.equal(tabs.current, 'mensagem', '1º voltar: Eu -> Mensagens');
  assert.equal(history.exited, false);
  history.pressBack();
  assert.equal(tabs.current, 'festa', '2º voltar: Mensagens -> Festa (não sai)');
  assert.equal(history.exited, false);
  history.pressBack();
  assert.equal(tabs.current, 'planeta', '3º voltar: Festa -> Planeta');
  assert.equal(history.exited, false);
  history.pressBack();
  assert.equal(history.exited, true, 'na raiz, o próximo voltar sai num toque');
}

/* -------- cadeia sobrevive a reload/atualização na mesma sessão -------- */
// Smoke 2026-12-19: Eu voltar caiu direto no Planeta pulando
// Mensagens/Festa. Com a cadeia só em memória, qualquer reload no
// meio do caminho (inclusive o de versão nova) colapsava para
// [planeta, eu]. Persistida na sessão, o voltar desce degrau a degrau.
{
  const store = new Map();
  const storage = {
    read: () => store.get('k') ?? null,
    write: (v) => store.set('k', v),
    clear: () => store.delete('k'),
  };
  const before = new TabHistory('planeta', storage);
  before.visit('festa');
  before.visit('mensagem');
  before.visit('eu');
  // Reload: instância nova, mesmo storage da sessão.
  const after = new TabHistory('planeta', storage);
  assert.deepEqual(after.snapshot(), ['planeta', 'festa', 'mensagem', 'eu'], 'cadeia restaurada após reload');
  assert.equal(after.current, 'eu', 'aba atual restaurada');
  assert.equal(after.back(), 'mensagem', 'voltar pós-reload: Eu -> Mensagens (não Planeta)');
  assert.equal(after.back(), 'festa', 'voltar pós-reload: Mensagens -> Festa');
  assert.equal(after.back(), 'planeta', 'voltar pós-reload: Festa -> Planeta');
  // Login/logout limpa a cadeia gravada.
  after.visit('eu');
  after.reset();
  const fresh = new TabHistory('planeta', storage);
  assert.deepEqual(fresh.snapshot(), ['planeta'], 'reset limpa a cadeia da sessão');
  // Storage corrompido/estranho não derruba nem inventa aba.
  store.set('k', '["planeta","aba-inventada"]');
  assert.deepEqual(new TabHistory('planeta', storage).snapshot(), ['planeta'], 'cadeia inválida cai na raiz');
  store.set('k', 'não-json');
  assert.deepEqual(new TabHistory('planeta', storage).snapshot(), ['planeta'], 'lixo no storage cai na raiz');
  store.set('k', '["eu","eu","mensagem"]');
  assert.deepEqual(new TabHistory('planeta', storage).snapshot(), ['planeta', 'eu', 'mensagem'], 'vizinha repetida colapsa e raiz entra embaixo');
  store.set('k', '["eu","planeta"]');
  assert.deepEqual(new TabHistory('planeta', storage).snapshot(), ['planeta'], 'cadeia na raiz não ressuscita passado');
}

/* ---------------- fiação estática ---------------- */

const read = (path) => readFileSync(path, 'utf8');
const app = read('src/App.tsx');
const nav = read('src/components/BottomNav.tsx');
const css = read('src/components/tab-transition.css');

// Navegação central registra histórico; nenhum setTab solto fora dela.
assert.match(app, /navigateTab\('mensagem'\)/, 'DM/toast registra aba anterior');
assert.match(app, /navigateTab\('festa'\)/, 'Planeta/Eu para Festa registra');
assert.match(app, /resetTabs\(\)/, 'login/logout/relogin limpa a cadeia');
assert.doesNotMatch(app, /setTab\('(planeta|festa|momento|mensagem|eu)'\)(?!;?\s*$)/m, 'sem setTab direto de aba');
assert.match(app, /tabHistory\.back\(\)/, 'voltar consome a aba anterior');
assert.match(app, /fallou\.tabHistory\.v1/, 'cadeia persistida na sessão (reload não colapsa)');
assert.match(app, /useState<TabId>\(\(\) => tabHistory\.current\)/, 'aba restaurada da cadeia após reload');
assert.match(app, /setTabAnimDir\('back'\)/, 'voltar anima entrando pela esquerda');
assert.match(app, /return prev === 'planeta' \? undefined : true;/, 'camada da aba persiste entre degraus e fecha na raiz');

// Keep-alive: aba visitada montada escondida, rolagem restaurada.
for (const t of TAB_ORDER) {
  assert.match(app, new RegExp(`visitedTabs\\.includes\\('${t}'\\)`), `${t} em keep-alive`);
  assert.match(app, new RegExp(`hidden=\\{tab !== '${t}'\\}`), `${t} escondida sem desmontar`);
}
assert.match(app, /tabScrollRef/, 'rolagem por aba salva/restaurada');
assert.match(app, /setActiveScope/, 'camada de aba escondida suspensa');

// Sala desmonta o lobby: entrar salva a rolagem da aba de origem e
// sair (voltar ou botão) restaura; trocar de sala por dentro não
// sobrescreve com a rolagem da sala.
assert.match(app, /const enterRoomView/, 'entrada na sala passa pelo salvamento');
assert.match(app, /view\.kind === 'lobby'\) \{\s*\n\s*tabScrollRef\.current\[tabRef\.current\] = window\.scrollY;/, 'só salva vindo do lobby');
assert.equal((app.match(/enterRoomView\(room, isHost\)/g) ?? []).length, 2, 'os dois caminhos de entrada salvam');
assert.doesNotMatch(app, /setView\(\{ kind: 'room', room, isHost \}\);\s*\n\s*(return;|\}\)\.catch)/, 'nenhuma entrada direta sem salvar rolagem');
assert.match(app, /const leaveRoomView/, 'saída da sala restaura a rolagem');
assert.match(app, /onLeave=\{leaveRoomView\}/, 'botão sair restaura');
assert.match(app, /leaveRoomView,\s*\n\s*BACK_PRIORITY\.room,/, 'voltar da sala restaura');
assert.match(app, /tabRef\.current === originTab && viewRef\.current\.kind === 'lobby'/, 'não restaura se a aba/tela mudou no meio');
assert.match(app, /viewRef\.current\.kind === 'lobby'\) \{\s*\n\s*tabScrollRef\.current\[tabRef\.current\] = window\.scrollY;/, 'navigateTab dentro da sala não apaga a rolagem do lobby');
assert.match(app, /window\.scrollY < y - 4/, 'segunda tentativa se a lista remontada ainda estava curta');

// Barra: indicador desliza, ordem e testIds intactos.
assert.match(nav, /bottom-nav-indicator/, 'indicador deslizante na barra');
assert.match(nav, /translateX\(\$\{activeIndex \* 100\}%\)/, 'indicador segue a aba ativa');
for (const id of ['nav-planeta', 'nav-festa', 'nav-momento', 'nav-mensagem', 'nav-eu']) {
  assert.ok(nav.includes(`testId: '${id}'`), `barra mantém ${id}`);
}

// Transição curta, só transform/opacity, reduced-motion respeitado.
assert.match(css, /tab-in-forward/);
assert.match(css, /tab-in-back/);
assert.match(css, /220ms/, 'transição curta não atrasa o toque');
assert.match(css, /prefers-reduced-motion: reduce/, 'reduced-motion desliga a transição');
assert.doesNotMatch(css, /will-change:/, 'sem will-change: fixed dentro da aba não quebra');
assert.doesNotMatch(css, /animation:[^;]*\bboth\b/, 'sem fill both: transform não fica retido no painel');
for (const kf of css.matchAll(/@keyframes [^{]+\{([\s\S]*?)\n\}/g)) {
  assert.doesNotMatch(kf[1], /width|height|top:|left:|margin|padding/, 'keyframe só transform/opacity');
}

console.log('voltar-abas-transicao.test.mjs OK');
