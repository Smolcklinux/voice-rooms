// Fusão vencedora (fiscal 2026-12-23): base A (oferta bots 10s +
// notices) + casca B (janela topo sem cobrir mic/chat).
// Auto-preenchimento do B DESCARTADO — estes testes travam isso.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { collapseSeatNotices, gameWindowNext, showGameBolinha } from '../src/lib/gamePopup.ts';
import { BOT_OFFER_WAIT_MS, nextBotOffer } from '../src/lib/gameBots.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');
function allSrc(dir = join(root, 'src')) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? allSrc(p) : [readFileSync(p, 'utf8')];
  }).join('\n');
}

test('sem auto-preenchimento B: nenhum lobbyFillBots definido/importado/chamado', () => {
  const src = allSrc();
  assert.doesNotMatch(src, /function lobbyFillBots|import[^;]*lobbyFillBots|lobbyFillBots\(/);
  assert.doesNotMatch(src, /bots completam as vagas/); // banner do B fora
});

test('oferta A intacta: 10s esperando -> oferta (nunca preenche sozinho)', () => {
  assert.equal(BOT_OFFER_WAIT_MS, 10_000);
  const t0 = 1_700_000_000_000;
  const waiting = nextBotOffer(null, { humanUids: ['u1'], emptyCount: 3, now: t0 });
  assert.equal(waiting.phase, 'waiting');
  const offer = nextBotOffer(waiting.tracker, { humanUids: ['u1'], emptyCount: 3, now: t0 + 10_000 });
  assert.equal(offer.phase, 'offer');
});

test('casca B: janela no topo para antes da barra de baixo (mic/chat livres)', () => {
  const popup = read('src/components/GamePopup.tsx');
  assert.match(popup, /fixed inset-x-0 top-0 z-\[55\]/);
  assert.match(popup, /max-h-\[calc\(100dvh-132px\)\]/);
  assert.doesNotMatch(popup, /fixed inset-0/);
  assert.match(popup, /export function GameBolinha/);
  assert.match(popup, /export default function GamePopup/); // API do A mantida
});

test('janela: minimizar/fechar com jogo vivo vira bolinha; sem jogo fecha', () => {
  assert.equal(gameWindowNext('open', 'minimize', true), 'minimized');
  assert.equal(gameWindowNext('open', 'close', true), 'minimized');
  assert.equal(gameWindowNext('open', 'close', false), 'closed');
  assert.equal(gameWindowNext('minimized', 'open', true), 'open');
  assert.equal(gameWindowNext('open', 'game-ended', true), 'closed');
  assert.equal(showGameBolinha('minimized', true), true);
  assert.equal(showGameBolinha('open', true), false);
});

test('collapseSeatNotices (2ª camada B): colapsa repetida, não toca usuário', () => {
  const msgs = [
    { id: '1', uid: 'a', text: 'Ana desceu para a cadeira 2', at: 0, system: true },
    { id: '2', uid: 'a', text: 'Ana desceu para a cadeira 2', at: 5_000, system: true },
    { id: '3', uid: 'a', text: 'desceu para a cadeira kkkk', at: 6_000, system: false },
    { id: '4', uid: 'a', text: 'Ana desceu para a cadeira 2', at: 90_000, system: true },
  ];
  assert.deepEqual(collapseSeatNotices(msgs).map((m) => m.id), ['1', '3', '4']);
});

test('RoomView fusão: oferta A + collapse B ligados, popup com subtitle', () => {
  const room = read('src/components/RoomView.tsx');
  assert.match(room, /nextBotOffer\(botOfferTrackerRef\.current/);
  assert.match(room, /onAcceptBots=\{acceptLudoBots\}/);
  assert.match(room, /collapseSeatNotices\(filterGameSeatNotices\(/);
  assert.match(room, /subtitle="Janela na frente da sala/);
});
