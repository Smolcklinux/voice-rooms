// Ludo B fusão fiscal 85 integrada (adaptado de fallou-ludo-b-restauracao/final/tests).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  LUDO_COLORS,
  LUDO_NO_CAPTURE_TEXT,
  LUDO_SEAT_PETS,
  LUDO_TUTORIAL_STEPS,
  ludoFanLayout,
} from '../src/lib/ludoVisual.ts';
import {
  DICE_ROTATION,
  diceLabel,
  diceRotation,
  diceSourceLabel,
  resolveDiceRoll,
  rollLocalDie,
} from '../src/lib/ludoDice.ts';
import {
  LUDO_COUNTDOWN_MS,
  LUDO_INVITE_TTL_MS,
  createLudoLobby,
  lobbyAccept,
  lobbyHostLeft,
  lobbyInvite,
  lobbyInviteLeft,
  lobbyIsInvited,
  lobbyPruneExpired,
  lobbySit,
  lobbyStartCountdown,
  lobbyCountdownLeft,
  lobbyStatusOf,
  lobbyWant,
  sanitizeLudoLobby,
} from '../src/lib/ludoLobby.ts';
import {
  planLobbyHostSuccession,
  planLobbyPruneTick,
} from '../src/lib/ludoRoomIntegration.ts';
import { applyMove, applyRoll, createLudoGame } from '../src/lib/ludoEngine.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');
const tsx = read('src/components/RoomLudo.tsx');
const css = read('src/components/ludo.css');
const semComentarios = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '');

function arquivos(dir) {
  return readdirSync(join(root, dir)).flatMap((nome) => {
    const rel = join(dir, nome);
    return statSync(join(root, rel)).isDirectory() ? arquivos(rel) : [rel];
  });
}

/* ---- bloqueador 3: sem âmbar/laranja em NENHUM arquivo da fusão ---- */
test('sem laranja/âmbar no código inteiro (cores do A)', () => {
  assert.deepEqual(LUDO_COLORS, ['#3b6fe0', '#e0483e', '#2fae5f', '#f0b41c']);
  for (const rel of [
    'src/components/RoomLudo.tsx', 'src/components/ludo.css',
    'src/lib/ludoVisual.ts', 'src/lib/ludoDice.ts',
    'src/lib/ludoLobby.ts', 'src/lib/ludoRoomIntegration.ts',
  ]) {
    assert.doesNotMatch(
      semComentarios(read(rel)),
      /#f59e0b|#b45309|#f97316|#ea580c|amber|orange/i,
      `cor laranja/âmbar em ${rel}`,
    );
  }
  // selos nas cores do A: dourado Querendo, verde Jogando
  assert.match(css, /\.ludo-seal-querendo \{[^}]*#f5c451/s);
  assert.match(css, /\.ludo-seal-jogando \{[^}]*#3ddc84/s);
});

/* ---- tela do A preservada ---- */
test('peça sem número, pedestal com anel dourado + gema, medalhão', () => {
  assert.doesNotMatch(tsx, /\{i \+ 1\}/);
  assert.deepEqual(LUDO_SEAT_PETS, ['misterioso', 'ousado', 'astuto', 'energetico']);
  assert.match(tsx, /PET_IMAGES\[LUDO_SEAT_PETS\[seat\]\]/);
  assert.match(css, /\.ludo-pedestal \{[^}]*border: 2px solid var\(--ludo-gold\)/s);
  assert.match(css, /\.ludo-pedestal::after/); // gema central
  assert.match(tsx, /ludo-medal/);
  assert.match(tsx, /conic-gradient\(from 45deg/);
  assert.match(css, /repeat\(15, 1fr\)/);
});

test('tutorial de 3 passos + sem captura; compacto no jogo', () => {
  assert.deepEqual(
    LUDO_TUTORIAL_STEPS.map((s) => s.title),
    ['Role o dado', 'Toque no pet', 'Chegue ao centro'],
  );
  assert.match(LUDO_NO_CAPTURE_TEXT, /Ninguém volta pra base/);
  assert.equal(tsx.match(/<LudoTutorial/g)?.length, 2); // lobby + jogo
  assert.match(tsx, /<LudoTutorial activeStep=\{tutorialStep\} compact=\{compact\} \/>/);
  assert.match(css, /\.ludo-how-compact/);
  assert.match(css, /\.ludo-compact \.ludo-boardwrap \{ max-width: 236px/);
});

test('leque da mesma casa (sem captura): menores, lado a lado', () => {
  assert.deepEqual(ludoFanLayout(1, 0), { dx: 0, dy: 0, scale: 1, rot: 0 });
  for (const count of [2, 3, 4, 6]) {
    const spots = Array.from({ length: count }, (_, i) => ludoFanLayout(count, i));
    assert.ok(spots.every((s) => s.scale < 1));
    assert.equal(new Set(spots.map((s) => `${s.dx},${s.dy}`)).size, count);
  }
});

/* ---- bloqueador 1: dado neutro do B, sem fallback face 1 ---- */
test('dado neutro: 0/inválido nunca é a face 1', () => {
  assert.equal(diceRotation(0).neutral, true);
  assert.notDeepEqual(
    { rx: diceRotation(0).rx, ry: diceRotation(0).ry },
    DICE_ROTATION[1],
  );
  assert.equal(diceRotation(7).neutral, true);
  for (let v = 1; v <= 6; v++) assert.equal(diceRotation(v).neutral, false);
  assert.equal(diceLabel(0), 'Dado ainda não rolado');
  // o fallback do A sumiu da tela fundida
  assert.doesNotMatch(tsx, /DICE_ROTATION\[value\] \?\?/);
  assert.match(tsx, /diceRotation\(value\)/);
  assert.match(tsx, /data-neutral/);
});

test('proveniência honesta: local rotulado, 092 não ativado', () => {
  assert.deepEqual(resolveDiceRoll(4), { value: 4, source: 'servidor' });
  const local = resolveDiceRoll(null);
  assert.equal(local.source, 'local');
  assert.ok(local.value >= 1 && local.value <= 6);
  assert.equal(resolveDiceRoll(9).source, 'local');
  assert.match(diceSourceLabel('local'), /Dado local \(servidor pendente\)/);
  assert.match(tsx, /diceSource = 'local'/); // padrão honesto
  assert.match(tsx, /ludo-dice-source/);
  let draws = [255, 253, 5];
  assert.equal(
    rollLocalDie((b) => { b[0] = draws.shift(); return b; }),
    6,
    'rejeição 252..255 sem viés de módulo',
  );
});

/* ---- bloqueador 2: lobby do B (invited c/ prazo, epoch, prune) ---- */
const HOST = '1';
const now = 1_000_000;

test('convite {uid, expiresAt}: expira, aceite vencido recusa', () => {
  let s = createLudoLobby('mesa-fusao-1', HOST, 'Dono');
  s = lobbySit(s, '10000002', 'Ana', 1, now);
  s = lobbyInvite(s, HOST, '10000003', now);
  assert.deepEqual(s.invited, [{ uid: '10000003', expiresAt: now + LUDO_INVITE_TTL_MS }]);
  assert.equal(lobbyInviteLeft(s, '10000003', now), 30);
  assert.equal(lobbyStatusOf(s, '10000003', now), 'convidado');
  const vencido = lobbyAccept(s, '10000003', 'Beto', undefined, now + LUDO_INVITE_TTL_MS + 1);
  assert.equal(lobbyIsInvited(vencido, '10000003', now + LUDO_INVITE_TTL_MS + 1), false);
  assert.equal(vencido.seats.filter(Boolean).length, 2, 'aceite vencido não desce');
  const vivo = lobbyAccept(s, '10000003', 'Beto', undefined, now + 5_000);
  assert.equal(vivo.seats.filter(Boolean).length, 3, 'aceite vivo desce');
  assert.equal(lobbyStatusOf(vivo, '10000003', now), 'querendo', 'sentado = Querendo');
  // tela usa o formato novo (nada de invited.includes)
  assert.doesNotMatch(tsx, /invited\.includes/);
  assert.match(tsx, /lobbyInviteLeft/);
  assert.ok(tsx.includes('Convidado: ${u.name} · ${inviteLeft}s'));
});

test('querendo expira, contagem de 3s, sanitize legado/clamp/epoch', () => {
  let s = createLudoLobby('mesa-fusao-2', HOST, 'Dono');
  s = lobbyWant(s, '10000005', now);
  assert.equal(lobbyStatusOf(s, '10000005', now), 'querendo');
  assert.equal(lobbyStatusOf(s, '10000005', now + 60_001), null);
  s = lobbySit(s, '10000002', 'Ana', 1, now);
  s = lobbySit(s, '10000003', 'Beto', 2, now);
  s = lobbySit(s, '10000004', 'Cris', 3, now);
  s = lobbyStartCountdown(s, now);
  assert.equal(LUDO_COUNTDOWN_MS, 3000);
  assert.equal(lobbyCountdownLeft(s, now), 3);
  const legado = JSON.parse(JSON.stringify(s));
  legado.invited = ['10000009'];
  legado.seats[3] = null;
  delete legado.wanting; delete legado.hostEpoch;
  const limpo = sanitizeLudoLobby(legado, null, now);
  assert.equal(limpo.invited[0].uid, '10000009', 'legado string[] convertido');
  const forjado = JSON.parse(JSON.stringify(s));
  forjado.seats[3] = null;
  forjado.invited = [{ uid: '10000009', expiresAt: now + 999_999_999 }];
  assert.ok(
    sanitizeLudoLobby(forjado, null, now).invited[0].expiresAt <= now + LUDO_INVITE_TTL_MS,
    'prazo forjado clampado',
  );
});

test('sucessão do dono: epoch sobe, mesa não orfana, plano RoomView', () => {
  let s = createLudoLobby('mesa-fusao-3', HOST, 'Dono');
  s = lobbySit(s, '10000002', 'Ana', 1, now);
  s = lobbySit(s, '10000004', 'Cris', 2, now);
  s = lobbyInvite(s, HOST, '10000003', now);
  const presentes = ['10000002', '10000004', '10000003'];
  // sem confirmação de ausência: nada acontece
  assert.equal(planLobbyHostSuccession(s, '10000002', presentes, [], false, now).action, 'none');
  // dono presente: nada
  assert.equal(planLobbyHostSuccession(s, '10000002', [HOST, ...presentes], [], true, now).action, 'none');
  // quem não é o sucessor espera
  assert.equal(planLobbyHostSuccession(s, '10000004', presentes, [], true, now).action, 'none');
  // sucessor aplica e retransmite, epoch+1, convites do ex-dono caem
  const plano = planLobbyHostSuccession(s, '10000002', presentes, [], true, now);
  assert.equal(plano.action, 'retransmit');
  if (plano.action === 'retransmit') {
    assert.equal(plano.state.hostUid, '10000002');
    assert.equal(plano.state.hostEpoch, 1);
    assert.equal(plano.state.seats[0], null);
    assert.deepEqual(plano.state.invited, []);
    // estado do dono antigo (epoch menor) é recusado no sanitize
    assert.equal(sanitizeLudoLobby(JSON.parse(JSON.stringify(s)), plano.state, now), null);
  }
  // ninguém presente: fecha em vez de orfanar
  assert.equal(planLobbyHostSuccession(s, '10000002', [], [], true, now).action, 'close');
  assert.equal(lobbyHostLeft(s, [], [], now), null);
});

test('prune tick de 1s: só autoridade, sem mudança = sem broadcast', () => {
  let s = createLudoLobby('mesa-fusao-4', HOST, 'Dono');
  s = lobbyInvite(s, HOST, '10000003', now);
  assert.equal(planLobbyPruneTick(s, '10000003', [HOST, '10000003'], now).action, 'none');
  assert.equal(planLobbyPruneTick(s, HOST, [HOST, '10000003'], now).action, 'none');
  const vencido = planLobbyPruneTick(s, HOST, [HOST, '10000003'], now + LUDO_INVITE_TTL_MS + 1);
  assert.equal(vencido.action, 'retransmit');
  if (vencido.action === 'retransmit') assert.deepEqual(vencido.state.invited, []);
  assert.equal(lobbyPruneExpired(s, now), s, 'mesma referência sem vencidos');
});

/* ---- fluxo Gabriel na tela fundida ---- */
test('cadeirinhas máx.4, bolinha, mic/emoji, selos, moldura', () => {
  for (const needle of [
    'Cadeirinhas do Ludo', 'máx. 4', 'LudoBolinha', 'AO VIVO',
    'Mutar', 'Emoji', 'frameId',
    'status="querendo"', 'status="jogando"', 'Quero jogar', 'AvatarBadge',
    'contagem de 3 segundos',
  ]) assert.ok(tsx.includes(needle), `faltou: ${needle}`);
  // integração RoomView: compact, dado local, bolinha, querer, moldura
  const room = read('src/components/RoomView.tsx');
  for (const needle of [
    'compact', 'diceSource="local"', 'LudoBolinha', 'AO VIVO',
    'planLobbyPruneTick', 'planLobbyHostSuccession',
    'ludo-lobby-want', 'frameId: peer.meta.frame', 'sendChat',
  ]) assert.ok(room.includes(needle), `RoomView faltou: ${needle}`);
  assert.doesNotMatch(room, /requestServerDice\(/, '092 não ativado');
});

test('engine: nasce neutro, sem captura, vez nova volta ao neutro', () => {
  const players = [
    { uid: '1', name: 'Dono' }, { uid: '10000002', name: 'Ana' },
    { uid: '10000003', name: 'Beto' }, { uid: '10000004', name: 'Cris' },
  ];
  let g = createLudoGame(players, { authorityUid: HOST, id: 'partida-fusao', now });
  assert.equal(g.dice, 0);
  g = { ...g, tokens: [[10, -1, -1, -1], [49, -1, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1]], turn: 0 };
  g = applyRoll(g, 6, now);
  const rival = JSON.stringify(g.tokens[1]);
  g = applyMove(g, 0, now);
  assert.equal(JSON.stringify(g.tokens[1]), rival, 'sem captura');
  assert.equal(g.dice, 0, 'vez nova = dado neutro');
});

test('API pública preservada + exports novos da fusão', () => {
  for (const name of [
    'LudoLobbyView', 'Dice3D', 'DICE_ROTATION', 'newLudoState',
    'ludoRoll', 'ludoMove', 'ludoQuit', 'ludoSkipTurn',
    'LUDO_COLORS', 'LUDO_SEAT_PETS',
    'LudoBolinha', 'LudoStatusSeal', 'ludoRollWithSource', 'resolveDiceRoll',
  ]) assert.match(tsx, new RegExp(name), `export ${name} sumiu`);
  assert.match(tsx, /export default function RoomLudo/);
});
