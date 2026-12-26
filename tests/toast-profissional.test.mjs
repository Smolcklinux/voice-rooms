// Toast profissional (2026-12-19): lógica pura executável (fila, dedupe,
// prioridade, duração, pausa, ação que rejeita, pendente/update, segurar
// em vídeo) + guardas de fonte (viewport único, reduced-motion, sem blur,
// renders locais migrados removidos, shim compatível).
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
const { ToastStore, toastDurationMs, toastPriority, toastAnnouncementText, TOAST_QUEUE_MAX } =
  await import('../src/lib/toast.ts');

/** Relógio e timers falsos: o teste manda no tempo. */
function fakeStore() {
  let now = 0;
  let seq = 0;
  const timers = new Map();
  const store = new ToastStore({
    now: () => now,
    setTimer: (fn, ms) => {
      const id = ++seq;
      timers.set(id, { fn, at: now + ms });
      return id;
    },
    clearTimer: (id) => timers.delete(id),
  });
  const advance = (ms) => {
    const target = now + ms;
    for (;;) {
      let next = null;
      for (const [id, t] of timers) {
        if (t.at <= target && (!next || t.at < next.t.at)) next = { id, t };
      }
      if (!next) break;
      timers.delete(next.id);
      now = next.t.at;
      next.t.fn();
    }
    now = target;
  };
  return { store, advance, snap: () => store.getSnapshot() };
}

// --- Duração por tipo/tamanho -------------------------------------------
assert.equal(toastDurationMs('success', 'ok', undefined), 4000);
assert.equal(toastDurationMs('info', 'ok', undefined), 4000);
assert.equal(toastDurationMs('warning', 'ok', undefined), 5200);
assert.equal(toastDurationMs('error', 'ok', undefined), 6400);
assert.equal(toastDurationMs('pending', 'enviando', undefined), null, 'pendente não some sozinho');
assert.equal(toastDurationMs('error', 'x'.repeat(200), undefined), 6400 + 4200, 'erro longo ganha leitura (teto)');
assert.ok(toastDurationMs('success', 'x'.repeat(120), undefined) > 4000, 'texto longo ganha tempo');
assert.ok(
  toastDurationMs('info', 'ok', undefined, { action: { label: 'Tentar', onAction: () => {} } }) >= 9000,
  'toast com ação ganha tempo de decidir',
);
assert.equal(toastDurationMs('info', 'ok', undefined, { persistent: true }), null);
assert.equal(toastDurationMs('info', 'ok', undefined, { durationMs: 2000 }), 2000);

// --- Prioridade e anúncio ------------------------------------------------
assert.ok(toastPriority('error') > toastPriority('warning'));
assert.ok(toastPriority('warning') > toastPriority('success'));
assert.equal(toastAnnouncementText({ kind: 'error', message: 'Falhou' }), 'Erro: Falhou');
assert.equal(
  toastAnnouncementText({ kind: 'success', message: 'Salvo', detail: 'Na nuvem.' }),
  'Sucesso: Salvo Na nuvem.',
);

// --- 1 visível, fila por prioridade, teto da fila ------------------------
{
  const { store, advance, snap } = fakeStore();
  store.show('primeiro', { kind: 'info' });
  store.show('sucesso na fila', { kind: 'success' });
  store.show('aviso na fila', { kind: 'warning' });
  assert.equal(snap().current.message, 'primeiro');
  assert.equal(snap().queued, 2);
  advance(4000);
  assert.equal(snap().current.message, 'aviso na fila', 'aviso passa na frente do sucesso');
  advance(5200);
  assert.equal(snap().current.message, 'sucesso na fila');
  advance(4000);
  assert.equal(snap().current, null);
}
{
  const { store, snap } = fakeStore();
  store.show('visível', { kind: 'pending' });
  for (let i = 0; i < 6; i++) store.show(`info ${i}`, { kind: 'info' });
  assert.equal(snap().queued, TOAST_QUEUE_MAX, 'fila de espera tem teto');
  store.show('erro importante', { kind: 'error' });
  assert.equal(snap().queued, TOAST_QUEUE_MAX, 'erro entra expulsando o de menor prioridade');
}

// --- Erro preempta sucesso já lido; preemptado volta com tempo -----------
{
  const { store, advance, snap } = fakeStore();
  store.show('Perfil salvo', { kind: 'success' });
  advance(1000);
  store.show('Não consegui excluir', { kind: 'error' });
  assert.equal(snap().current.kind, 'error', 'erro preempta sucesso');
  assert.equal(snap().announcement.politeness, 'assertive');
  advance(6400);
  assert.equal(snap().current.message, 'Perfil salvo', 'preemptado volta para a tela');
  advance(3000);
  assert.equal(snap().current, null, 'volta só com o tempo restante');
}
{
  const { store, advance, snap } = fakeStore();
  store.show('Enviando foto', { kind: 'pending' });
  advance(1000);
  store.show('Outra coisa falhou', { kind: 'error' });
  assert.equal(snap().current.kind, 'pending', 'erro nunca preempta pendente');
}

// --- Dedupe com contador --------------------------------------------------
{
  const { store, advance, snap } = fakeStore();
  const a = store.show('Cristais insuficientes', { kind: 'warning' });
  advance(4000);
  const b = store.show('Cristais insuficientes', { kind: 'warning' });
  assert.equal(a, b, 'repetição é o mesmo toast');
  assert.equal(snap().current.count, 2, 'contador ×2');
  assert.equal(snap().queued, 0, 'sem cópia na fila');
  advance(2999);
  assert.ok(snap().current, 'dedupe renova o tempo (com teto)');
  advance(2);
  assert.equal(snap().current, null);
}

// --- Pausa com restante mínimo -------------------------------------------
{
  const { store, advance, snap } = fakeStore();
  store.show('leia com calma', { kind: 'info' });
  advance(3900); // restam 100ms
  store.pause('hover');
  advance(60_000);
  assert.ok(snap().current, 'pausado não some');
  store.resume('hover');
  advance(1399);
  assert.ok(snap().current, 'ao retomar restam pelo menos 1400ms');
  advance(2);
  assert.equal(snap().current, null);
}
{
  const { store, advance, snap } = fakeStore();
  store.show('dois motivos', { kind: 'info' });
  store.pause('hover');
  store.pause('focus');
  store.resume('hover');
  advance(60_000);
  assert.ok(snap().current, 'só retoma quando todos os motivos saem');
  store.resume('focus');
  advance(4000);
  assert.equal(snap().current, null);
}

// --- Ação real: rejeita mantém, sucesso fecha, sem clique duplo ----------
{
  const { store, advance, snap } = fakeStore();
  let calls = 0;
  const id = store.show('Não consegui enviar', {
    kind: 'error',
    action: { label: 'Tentar de novo', onAction: () => { calls++; return false; } },
  });
  assert.equal(await store.runAction(id), false, 'ação que devolve false não fecha');
  assert.ok(snap().current, 'toast fica para tentar de novo');
  assert.equal(calls, 1);
  advance(1000);
  assert.ok(snap().current, 'depois da ação recusada há tempo mínimo');
}
{
  const { store, snap } = fakeStore();
  let calls = 0;
  const id = store.show('Falhou', {
    kind: 'error',
    action: {
      label: 'Tentar de novo',
      onAction: async () => { calls++; throw new Error('rede'); },
    },
  });
  const p1 = store.runAction(id);
  const p2 = store.runAction(id);
  assert.equal(await p2, false, 'clique duplo não roda a ação duas vezes');
  assert.equal(await p1, false, 'ação que rejeita mantém o toast');
  assert.equal(calls, 1);
  assert.ok(snap().current);
}
{
  const { store, snap } = fakeStore();
  const id = store.show('Falhou', {
    kind: 'error',
    action: { label: 'Tentar de novo', onAction: () => true },
  });
  assert.equal(await store.runAction(id), true);
  assert.equal(snap().current, null, 'ação com sucesso fecha');
}

// --- Pendente honesto + update -------------------------------------------
{
  const { store, advance, snap } = fakeStore();
  const id = store.show('Enviando momento', { kind: 'pending' });
  advance(120_000);
  assert.ok(snap().current, 'pendente fica até confirmar (nunca finge que terminou)');
  assert.equal(store.update(id, 'Momento publicado', { kind: 'success' }), true);
  assert.equal(snap().current.kind, 'success');
  assert.match(snap().announcement.text, /^Sucesso: Momento publicado/);
  advance(4000);
  assert.equal(snap().current, null, 'depois do update o relógio do novo tipo vale');
  assert.equal(store.update('nao-existe', 'x'), false);
}

// --- Segurar durante vídeo em tela cheia ---------------------------------
{
  const { store, advance, snap } = fakeStore();
  store.show('antes do vídeo', { kind: 'info' });
  advance(1000);
  store.setHeld(true);
  assert.equal(snap().held, true);
  store.show('durante o vídeo', { kind: 'success' });
  advance(60_000);
  assert.equal(snap().current.message, 'antes do vídeo', 'segurado: relógio parado');
  assert.match(snap().announcement.text, /antes do vídeo/, 'nada novo é anunciado durante o vídeo');
  store.setHeld(false);
  advance(3000);
  assert.equal(snap().current.message, 'durante o vídeo', 'ao soltar, a fila anda');
  assert.match(snap().announcement.text, /^Sucesso: durante o vídeo/);
}

// --- Legado: sem kind é info, vazio é no-op -------------------------------
{
  const { store, snap } = fakeStore();
  assert.equal(store.show('   '), '');
  assert.equal(snap().current, null);
  store.show('mensagem antiga sem tipo');
  assert.equal(snap().current.kind, 'info', 'legado sem kind = info (nunca inferido do texto)');
  store.dismiss();
  assert.equal(snap().current, null);
}

// --- Vazamento de pausa: motivo preso nunca trava o próximo toast --------
{
  // Fechar com hover/foco/toque ativos: mouseleave/blur/pointerup podem
  // nunca disparar no elemento que saiu — o próximo tem que expirar.
  const { store, advance, snap } = fakeStore();
  const a = store.show('primeiro', { kind: 'info' });
  store.show('segundo', { kind: 'info' });
  store.pause('hover', a);
  store.pause('focus', a);
  store.pause('touch', a);
  advance(60_000);
  assert.equal(snap().current.message, 'primeiro', 'pausado não some');
  store.dismiss(a);
  assert.equal(snap().current.message, 'segundo', 'fila promove ao dispensar');
  advance(4000);
  assert.equal(snap().current, null, 'motivos do anterior não prendem o promovido');
}
{
  // Preempção com hover ativo: o erro expira e o preemptado volta e expira.
  const { store, advance, snap } = fakeStore();
  const a = store.show('Perfil salvo', { kind: 'success' });
  advance(1000);
  store.pause('hover', a);
  store.show('Não consegui excluir', { kind: 'error' });
  assert.equal(snap().current.kind, 'error');
  advance(6400);
  assert.equal(snap().current.message, 'Perfil salvo', 'preemptado volta');
  advance(3000);
  assert.equal(snap().current, null, 'hover antigo não prende nem o erro nem a volta');
}
{
  // Pausa de interação sem toast visível ou com dono errado é ignorada;
  // saída tardia de elemento trocado não solta a pausa do toast novo.
  const { store, advance, snap } = fakeStore();
  store.pause('hover');
  store.show('visível', { kind: 'info' });
  advance(4000);
  assert.equal(snap().current, null, 'hover sem dono não prende o próximo toast');
  const a = store.show('outro', { kind: 'info' });
  store.pause('hover', 'toast-que-nao-e-este');
  advance(4000);
  assert.equal(snap().current, null, 'pausa com id errado é ignorada');
  const b = store.show('terceiro', { kind: 'info' });
  store.pause('hover', b);
  store.resume('hover', a);
  advance(60_000);
  assert.ok(snap().current, 'resume de dono antigo não solta a pausa atual');
  store.resume('hover', b);
  advance(4000);
  assert.equal(snap().current, null);
}
{
  // Unmount/blur da janela: clearInteractionPauses devolve o relógio.
  const { store, advance, snap } = fakeStore();
  const a = store.show('segurado', { kind: 'info' });
  store.pause('focus', a);
  store.pause('touch', a);
  advance(60_000);
  assert.ok(snap().current);
  store.clearInteractionPauses();
  advance(4000);
  assert.equal(snap().current, null, 'sem viewport/foco, o toast expira');
}
{
  // Aba oculta é global: sobrevive à dispensa e segura o próximo até voltar.
  const { store, advance, snap } = fakeStore();
  const a = store.show('antes de ocultar', { kind: 'info' });
  store.pause('hidden');
  store.dismiss(a);
  store.show('na aba oculta', { kind: 'info' });
  advance(60_000);
  assert.ok(snap().current, 'motivo global não é limpo na dispensa');
  store.resume('hidden');
  advance(4000);
  assert.equal(snap().current, null);
}
{
  // Dispensar durante a ação: o próximo expira e a resposta tardia da
  // ação antiga não estende nem pausa o toast novo.
  const { store, advance, snap } = fakeStore();
  let release;
  const a = store.show('Falhou', {
    kind: 'error',
    action: { label: 'Tentar de novo', onAction: () => new Promise((r) => { release = r; }) },
  });
  const running = store.runAction(a);
  store.dismiss(a);
  store.show('seguinte', { kind: 'info' });
  release(false);
  assert.equal(await running, false);
  advance(4000);
  assert.equal(snap().current, null, 'ação antiga não prende nem estende o seguinte');
}

// --- Vídeo segurado: nada anuncia antes de mostrar ------------------------
{
  const { store, advance, snap } = fakeStore();
  const a = store.show('antes do vídeo', { kind: 'info' });
  store.pause('hover', a);
  store.setHeld(true);
  const seqHeld = snap().announcement.seq;
  store.update(a, 'atualizado durante o vídeo', { kind: 'success' });
  assert.equal(snap().announcement.seq, seqHeld, 'update segurado não anuncia antes de mostrar');
  store.show('erro durante o vídeo', { kind: 'error' });
  assert.equal(snap().current.message, 'atualizado durante o vídeo', 'erro não preempta durante o vídeo');
  assert.equal(snap().announcement.seq, seqHeld, 'erro segurado também não anuncia');
  advance(60_000);
  assert.ok(snap().current, 'segurado não expira');
  store.setHeld(false);
  assert.match(snap().announcement.text, /^Sucesso: atualizado durante o vídeo/, 'anuncia ao voltar à tela');
  advance(4000);
  assert.equal(snap().current.kind, 'error', 'fila anda depois, com o erro');
  advance(6400);
  assert.equal(snap().current, null, 'hover anterior ao vídeo não prende ninguém');
}

// --- Dedupe: automático não reanuncia, ação direta sim ---------------------
{
  const { store, snap } = fakeStore();
  store.show('Cristais insuficientes', { kind: 'warning' });
  const seq = snap().announcement.seq;
  store.show('Cristais insuficientes', { kind: 'warning' });
  assert.equal(snap().announcement.seq, seq, 'repetição automática não vira spam de anúncio');
  assert.equal(snap().current.count, 2);
  store.show('Cristais insuficientes', { kind: 'warning', reannounceOnDedupe: true });
  assert.equal(snap().announcement.seq, seq + 1, 'ação direta reanuncia');
  assert.match(snap().announcement.text, /Repetido 3 vezes/);
}
{
  const { store, snap } = fakeStore();
  store.show('Falhou de novo', { kind: 'error' });
  store.setHeld(true);
  const seq = snap().announcement.seq;
  store.show('Falhou de novo', { kind: 'error', reannounceOnDedupe: true });
  assert.equal(snap().announcement.seq, seq, 'dedupe direto segurado não anuncia durante o vídeo');
  store.setHeld(false);
  assert.equal(snap().announcement.seq, seq + 1, 'anuncia quando o toast volta à tela');
  assert.match(snap().announcement.text, /Repetido 2 vezes/);
}

// --- Guardas de fonte ------------------------------------------------------
const main = read('src/main.tsx');
const viewport = read('src/components/ToastViewport.tsx');
const css = read('src/components/toast.css');
const shim = read('src/lib/useToast.ts');
const icons = read('src/components/icons.tsx');
const overlay = read('src/components/GiftOverlay.tsx');

assert.equal((main.match(/<ToastViewport \/>/g) ?? []).length, 1, 'viewport montado uma vez, no main.tsx');
assert.doesNotMatch(read('src/App.tsx'), /ToastViewport/, 'App não monta toast (frente divergente)');
assert.match(shim, /return \['', showToast\]/, 'shim mantém [string, showToast] e string vazia mata render local antigo');
assert.match(shim, /\(msg: string, opts\?: ToastOptions\)/, 'showToast aceita opts sem quebrar as chamadas antigas');
assert.match(viewport, /aria-live="polite"/, 'live region polite persistente');
assert.match(viewport, /aria-live="assertive"/, 'live region assertive persistente');
assert.match(viewport, /visualViewport/, 'sobe com o teclado');
assert.match(viewport, /data-fallou-fullscreen-gift/, 'segura durante vídeo em tela cheia');
assert.match(viewport, /gift-combo-card/, 'sobe acima do combo em vez de cobrir');
assert.match(viewport, /Escape/, 'Esc fecha com foco dentro');
assert.match(viewport, /setPointerCapture/, 'swipe com pointer capture: soltar fora ainda termina');
assert.match(viewport, /onLostPointerCapture/, 'perda de capture solta a pausa de toque');
assert.match(viewport, /window\.addEventListener\('pointerup'/, 'soltar fora (botão) solta o toque pela janela');
assert.match(viewport, /clearInteractionPauses/, 'blur da janela/unmount/aba oculta limpam a interação');
assert.match(viewport, /pause\('hover', display\.id\)/, 'pausa registrada com o toast dono');
// Escada 2026-12-26: sinal (toast segura) só no vídeo em tela cheia do topo;\n// mini-cena de vídeo barato não segura o toast.
assert.match(overlay, /data-fallou-fullscreen-gift=\{plan\.fullscreenVideo/, 'sinal só no vídeo em tela cheia');
assert.match(css, /z-index: 84/, 'z único documentado (abaixo aviso global 85/balão 90/update 96)');
assert.match(css, /min\(448px, calc\(100vw - 24px\)\)/, 'largura do design vencedor');
assert.match(css, /96px \+ env\(safe-area-inset-bottom/, 'acima da barra inferior + safe-area');
assert.match(css, /#131924/, 'superfície noturna');
assert.match(css, /#34d399/, 'sucesso');
assert.match(css, /#fb7185/, 'erro');
assert.match(css, /#fbbf24/, 'aviso dourado (sem laranja)');
assert.match(css, /#22d3ee/, 'info ciano');
assert.match(css, /prefers-reduced-motion: reduce/, 'reduced-motion vira fade');
assert.doesNotMatch(css, /backdrop-filter|blur\(/, 'sem blur caro');
assert.match(icons, /\| 'alert'/, 'ícone alert no padrão icons.tsx');
assert.match(icons, /\| 'info'/, 'ícone info no padrão icons.tsx');

// Renders locais removidos nos arquivos migrados (sem duplicar com o global)
for (const f of [
  'WalletPanel', 'TasksPanel', 'Mensagem', 'EuTab', 'EuPanels',
  'AccessoriesPanel', 'ModerationPanel', 'AvatarPicker', 'InvitePanel',
  'PetStudio', 'WealthLevel',
]) {
  const src = read(`src/components/${f}.tsx`);
  assert.doesNotMatch(src, /\{(toast|deleteToast) && \(/, `${f}: sem render local de toast`);
  assert.doesNotMatch(src, /animate-pop-in rounded-(full|2xl) bg-paper px-4 py-2/, `${f}: sem pílula branca antiga`);
}

// Classificações principais presentes (erro nunca sucesso)
assert.match(read('src/components/Mensagem.tsx'), /nada foi apagado\.', \{ kind: 'error' \}/, 'DM exclusão = erro');
assert.match(read('src/components/WalletPanel.tsx'), /Trocou \$\{EXCHANGE_CRYSTALS\}.*kind: 'success'/, 'troca = sucesso');
assert.match(read('src/components/TasksPanel.tsx'), /Tarefa resgatada.*kind: 'success'/s, 'resgate = sucesso');

// Lote seguinte à 087: classificação completa fora de Momento.tsx.
// Momento é arquivo da 087 e só entra depois dela aplicada/verificada;
// por isso ele não é exigido aqui e nenhum arquivo 087 é tocado.
for (const f of ['RoomView', 'RoomInfoPanel', 'Festa', 'Planet', 'UserProfile']) {
  const src = read(`src/components/${f}.tsx`);
  assert.doesNotMatch(src, /\{toast && \(/, `${f}: sem render local duplicado`);
  assert.doesNotMatch(src, /const \[toast, setToast\]|toastTimer/, `${f}: sem estado/timer local de toast`);
}
assert.match(read('src/components/Festa.tsx'), /action: \{\s*label: 'Tentar de novo'/, 'Festa: retry real de salas no toast');
assert.match(read('src/components/UserProfile.tsx'), /action: \{ label: 'Tentar de novo', onAction: \(\) => retryMoment\(m\) \}/, 'perfil: retry real do Momento no toast');
assert.match(read('src/lib/checkinAction.ts'), /toastKind: 'success' \| 'error' \| 'warning' \| 'info'/, 'check-in classifica o resultado na origem');
assert.match(read('src/components/EuTab.tsx'), /showToast\(result\.toast, \{ kind: result\.toastKind \}\)/, 'Eu usa o kind do check-in');
assert.match(read('src/components/WalletPanel.tsx'), /showToast\(result\.toast, \{ kind: result\.toastKind \}\)/, 'carteira usa o kind do check-in');
assert.match(read('src/components/InvitePanel.tsx'), /const say = \(msg: string, kind: ToastKind = 'info'\)/, 'convite classifica cada feedback');

console.log('toast-profissional: OK');
