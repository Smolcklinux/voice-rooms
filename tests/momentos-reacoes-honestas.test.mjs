import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  applyRealtimeReaction,
  classifyReactionError,
  mergeCloudReactions,
  optimisticReaction,
  reactionFailureMessage,
  revertReaction,
} from '../src/lib/momentReactions.ts';

const momento = readFileSync('src/components/Momento.tsx', 'utf8');
const css = readFileSync('src/momentos-casa.css', 'utf8');

// --- otimista + reversão (RPC 067 ausente não vira sucesso) ---
{
  const prev = { counts: { astuto: 2 }, mine: undefined };
  const { nextMine, state } = optimisticReaction(prev, 'astuto');
  assert.equal(nextMine, 'astuto');
  assert.deepEqual(state, { counts: { astuto: 3 }, mine: 'astuto' });
  // Servidor falhou: volta exatamente ao anterior.
  assert.deepEqual(revertReaction(state, prev.mine, nextMine), { counts: { astuto: 2 }, mine: undefined });
}
{
  // Troca de pet que falha restaura o pet anterior e as contagens.
  const prev = { counts: { astuto: 1, ousado: 4 }, mine: 'astuto' };
  const { nextMine, state } = optimisticReaction(prev, 'ousado');
  assert.deepEqual(state.counts, { ousado: 5 });
  assert.deepEqual(revertReaction(state, prev.mine, nextMine), prev);
}
{
  // Tirar a reação que falha: minha reação continua (não some falso).
  const prev = { counts: { misterioso: 1 }, mine: 'misterioso' };
  const { nextMine, state } = optimisticReaction(prev, 'misterioso');
  assert.equal(nextMine, null);
  assert.deepEqual(state.counts, {});
  assert.deepEqual(revertReaction(state, prev.mine, nextMine), prev);
}
{
  // Outro usuário reagiu enquanto a minha estava pendente: a
  // reversão desfaz só o meu delta, a dele fica.
  const prev = { counts: {}, mine: undefined };
  const { nextMine, state } = optimisticReaction(prev, 'carismatico');
  const withOther = applyRealtimeReaction(state, 'INSERT', undefined, 'energetico', false);
  assert.deepEqual(revertReaction(withOther, prev.mine, nextMine),
    { counts: { energetico: 1 }, mine: undefined });
}

// --- reload/polling: servidor manda, local nunca ressuscita ---
{
  const cur = { a: { counts: { astuto: 9 }, mine: 'astuto' }, b: { counts: { ousado: 1 } } };
  // RPC respondeu sem linhas para a/b: zero e mine limpo (remoção
  // em outro aparelho reflete; contagem velha não fica).
  const merged = mergeCloudReactions(cur, ['a', 'b'], new Map(), new Set());
  assert.deepEqual(merged.a, { counts: {} });
  assert.deepEqual(merged.b, { counts: {} });
  // RPC não respondeu (ausente/rede): mantém confirmado, não inventa.
  assert.equal(mergeCloudReactions(cur, ['a'], null, new Set()), cur);
  // Pendente minha não é sobrescrita pelo polling.
  const pending = mergeCloudReactions(cur, ['a'], new Map(), new Set(['a']));
  assert.deepEqual(pending.a, cur.a);
}

// --- realtime de outro usuário ---
assert.deepEqual(
  applyRealtimeReaction({ counts: {} }, 'INSERT', undefined, 'apaixonado', false),
  { counts: { apaixonado: 1 }, mine: undefined },
);
assert.deepEqual(
  applyRealtimeReaction({ counts: { apaixonado: 2 } }, 'DELETE', 'apaixonado', undefined, false).counts,
  { apaixonado: 1 },
);
assert.deepEqual(
  applyRealtimeReaction({ counts: { astuto: 1 } }, 'UPDATE', 'astuto', 'ousado', false).counts,
  { ousado: 1 },
);
// Eco da minha própria reação não soma de novo.
assert.equal(applyRealtimeReaction({ counts: {} }, 'INSERT', undefined, 'astuto', true), null);
// DELETE sem pet na linha antiga: sem delta inventado, relê no servidor.
assert.equal(applyRealtimeReaction({ counts: { astuto: 1 } }, 'DELETE', undefined, undefined, false), null);
// Pet fora dos 6 oficiais nunca entra.
assert.equal(applyRealtimeReaction({ counts: {} }, 'INSERT', undefined, 'dragao', false), null);

// --- erro honesto por motivo ---
assert.equal(classifyReactionError({ code: 'PGRST202', message: 'Could not find the function public.set_moment_reaction' }), 'unavailable');
assert.equal(classifyReactionError({ code: '42883', message: 'function public.moment_reaction_counts(uuid[]) does not exist' }), 'unavailable');
assert.equal(classifyReactionError({ code: '42501', message: 'Sessão verificada necessária.' }), 'auth');
assert.equal(classifyReactionError(new Error('Failed to fetch')), 'network');
for (const kind of ['unavailable', 'auth', 'rejected', 'local-post', 'offline', 'network']) {
  const msg = reactionFailureMessage(kind, false);
  assert.match(msg, /não foi enviada/);
  assert.doesNotMatch(msg, /guardada (só )?neste aparelho/);
}
assert.match(reactionFailureMessage('unavailable', true), /Não consegui tirar/);

// --- fiação no cliente ---
assert.doesNotMatch(momento, /loadLocalReactions/, 'espelho local nunca é lido para exibir');
assert.match(momento, /fallou\.momentos\.reacoes\.v2/, 'chave v1 do sucesso falso abandonada');
assert.match(momento, /revertReaction\(/, 'otimista reverte sem confirmação');
assert.match(momento, /reactionFailureMessage\(result\.failure/, 'aviso honesto por motivo');
assert.match(momento, /kind: 'error'/, 'falha de reação é toast de erro');
assert.match(momento, /pendingReactionsRef\.current\.has\(post\.id\)/, 'sem corrida de RPC no mesmo momento');
assert.match(momento, /aria-busy=\{reacting\}/, 'botão mostra espera do servidor');
// Voo só depois do ok do servidor (não no otimista).
const reactBody = momento.slice(momento.indexOf('const react = useCallback'));
assert.ok(
  reactBody.indexOf('if (result.ok)') < reactBody.indexOf('launchFly(post.id, nextMine)'),
  'pet voa só com confirmação',
);
// Realtime: delta do outro + releitura leve; remoção não voa/avisa.
assert.match(momento, /applyRealtimeReaction\(/);
assert.match(momento, /eventType !== 'DELETE'/);
assert.match(momento, /refreshReactionsOnly\(\)/);
assert.match(momento, /reactionsAvailableRef\.current\) refreshReactionsOnly/, 'poll leve só com RPC viva');

// --- animação fininha: transform/opacity, reduced-motion parado ---
assert.match(css, /@keyframes mom-fly-up/);
const flyBlock = css.slice(css.indexOf('@keyframes mom-fly-up'), css.indexOf('.mom-reacting'));
assert.doesNotMatch(flyBlock, /filter|box-shadow|width|height|top|left/, 'só transform/opacity');
assert.match(css, /prefers-reduced-motion: reduce\) \{[^}]*\.mom-fly \{ animation: mom-fly-still/);
assert.match(momento, /key=\{flySeq\}/, 'voo reinicia mesmo com o mesmo pet');

console.log('momentos-reacoes-honestas: ok');
