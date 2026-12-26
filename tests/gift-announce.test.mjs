// Regressão balão flutuante global + presente em tela cheia limpa (2026-12-13).
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
const lib = read('src/lib/giftAnnounce.ts');
const balloon = read('src/components/GiftAnnounceBalloon.tsx');
const overlay = read('src/components/GiftOverlay.tsx');
const app = read('src/App.tsx');
const room = read('src/components/RoomView.tsx');
const css = read('src/index.css');

// Critério (escada 2026-12-26): só total 499+ anuncia; vídeo barato
// (Buquê 40/Pet DJ 60) não toma mais o balão global nem a tela cheia
assert.doesNotMatch(lib, /if \(def\.video\) return true/, 'vídeo barato não anuncia');
assert.match(lib, /GIFT_ANNOUNCE_MIN_TOTAL = 499/, 'presente caro anuncia');
assert.match(lib, /isBigGiftAnnouncement\(giftId, qty\)/, 'sanitização revalida o critério');

// Sanitização do payload da nuvem
assert.match(lib, /safeImageUrl\(m\.fromAvatarUrl\)/, 'foto de quem mandou validada');
assert.match(lib, /safeImageUrl\(m\.toAvatarUrl\)/, 'foto de quem recebeu validada');
assert.match(lib, /\^\[A-Z0-9\]\{4,8\}\$/, 'código da sala validado');
assert.match(lib, /now - at > 120_000/, 'evento velho descartado');
assert.match(lib, /cleanText\(m\.fromName, 24\)/, 'nome cortado');

// Transporte: broadcast global, sem tabela nova, sem duplicar no remetente
assert.match(lib, /'fallou-gift-announce'/, 'canal global próprio');
assert.match(lib, /broadcast: \{ self: false \}/, 'remetente não recebe o próprio broadcast');
assert.match(lib, /LOCAL_ANNOUNCE_EVENT/, 'remetente vê o balão local na hora');
assert.doesNotMatch(lib, /\.from\(/, 'sem tabela nova, só broadcast');

// Balão: fila, anti-spam, dedupe, clique entra na sala
assert.match(balloon, /GiftAnnounceGuard/, 'anti-spam por remetente (guard compartilhado, lote 3)');
assert.match(balloon, /guardRef\.current\.accept\(ann\)/, 'evento repetido não mostra duas vezes');
assert.match(balloon, /MAX_QUEUE = 5/, 'fila limitada');
assert.match(balloon, /onOpenRoom\(current\.roomCode\)/, 'clique entra na sala do presente');
assert.match(balloon, /mandou um/, 'texto do balão');
assert.match(css, /@keyframes gift-announce-fly/, 'voo da direita para a esquerda');
assert.match(css, /translateX\(100vw\)/, 'entra pela direita');
assert.match(css, /prefers-reduced-motion: reduce/, 'movimento reduzido respeitado');

// App: balão em todas as abas e dentro da sala; privada não entra
assert.ok((app.match(/<GiftAnnounceBalloon/g) ?? []).length >= 2, 'balão no lobby e na sala');
assert.match(app, /canOpenRoomFromBalloon\(room, profile\?\.uid\)/, 'balão fail-closed: sala privada/com senha de outro não abre nem oferece senha (lote 1)');
assert.match(lib, /roomPublic/, 'anúncio exige prova de sala pública (fail-closed)');
assert.match(app, /fetchRoomByCode\(roomCode, profile\?\.uid\)/, 'clique busca a sala pelo código');

// Sala: anuncia só presente grande, um anúncio por envio
assert.match(room, /isBigGiftAnnouncement\(gift\.id, count\)/, 'só presente grande anuncia');
assert.match(room, /announceBigGift\(/, 'anúncio disparado no envio');

// Overlay: tela cheia limpa, sem janela e sem nada na frente
// z-70: acima da galeria (z-50) — Gabriel (2026-12-14): a galeria
// recolhe ao enviar e o vídeo aparece limpo, SEM combo (combo só em
// presente sem vídeo). Vídeo roda por completo (onEnded, sem loop)
// com o SOM ORIGINAL dele, sem música inventada.
assert.match(overlay, /fixed inset-0 z-\[70\] bg-black/, 'tela cheia de verdade');
assert.match(overlay, /onEnded=\{plan\.fullscreenVideo \? onClose : undefined\}/, 'vídeo do topo roda por completo');
assert.doesNotMatch(overlay, /\bloop\b/, 'sem loop cortando o vídeo');
assert.doesNotMatch(overlay, /playGiftVideoSound/, 'sem música inventada no vídeo');
assert.doesNotMatch(overlay, /^\s+muted$/m, 'vídeo não nasce mudo');
assert.match(overlay, /v\.muted = false;/, 'tenta tocar com o som original');
assert.match(overlay, /setSoundBlocked\(true\)/, 'autoplay bloqueado cai para mudo');
assert.match(overlay, /soundBlocked && v/, 'primeiro toque libera o som');
assert.doesNotMatch(overlay, /rounded-\[32px\]/, 'sem janela/cartão');
assert.doesNotMatch(overlay, /enviou .* para/, 'sem nome feio por cima da animação');
assert.doesNotMatch(overlay, /Combo x/, 'sem selo de combo por cima');
assert.match(overlay, /object-cover/, 'vídeo cobre a tela inteira');
console.log('gift-announce: OK');
