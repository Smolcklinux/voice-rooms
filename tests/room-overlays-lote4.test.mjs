// Lote 4 do check-up 2026-12-16 — itens 42, 43, 44, 46, 47.
// Sobreposição na sala: voo do presente, loja/toast x entrada/presente
// grande, topo no celular, Ludo para a plateia, balão de anúncio.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(p, 'utf8');
const room = read('src/components/RoomView.tsx');
const shop = read('src/components/GiftShopSheet.tsx');
const balloon = read('src/components/GiftAnnounceBalloon.tsx');
const ludo = read('src/components/RoomLudo.tsx');
const overlay = read('src/components/GiftOverlay.tsx');
const fly = read('src/components/GiftFly.tsx');
const css = read('src/index.css');

// 42 — cena grande espera o voo de 1,15s terminar (não abre aos 900ms
// cobrindo o voo, e o voo não sobe acima da cena limpa).
assert.match(css, /fx-gift-fly-flight 1\.15s/, 'voo dura 1,15s');
assert.match(room, /reduce\)'\)\.matches \? 150 : 1200/, 'cena abre depois do voo');
assert.doesNotMatch(room, /\}, 900\);/, 'cena não abre mais aos 900ms');
assert.match(fly, /fixed z-\[60\]/, 'voo continua abaixo da cena grande z-70');

// 43 — loja e toast acima da entrada em vídeo (z-65) e abaixo do
// presente grande limpo (z-70); só o balão (z-90) fica sobre ele.
assert.match(overlay, /fixed inset-0 z-\[65\]/, 'entrada em vídeo z-65');
assert.match(overlay, /fixed inset-0 z-\[70\] bg-black/, 'presente grande z-70');
assert.match(shop, /fixed inset-0 z-\[66\]/, 'loja z-66: acima da entrada, abaixo do presente grande');
assert.doesNotMatch(room, /\{toast && \(/, 'sala sem toast local duplicado');
assert.match(read('src/components/toast.css'), /z-index: 84/, 'toast global z-84, segurado durante vídeo limpo');
assert.match(balloon, /z-\[90\]/, 'balão continua o único sobre o presente grande');
// combo continua só sem vídeo e fora da cena grande
assert.match(room, /floatCombo && !bigGift/, 'combo flutuante some na cena grande');
assert.match(room, /comboBanner && !bigGift/, 'selo de combo some na cena grande');

// 44 — topo final 96/100 (Gabriel, 30/12): nome/ID truncam à
// esquerda, coração no meio, pontinhos + engrenagem no canto;
// sem Sair/foguinho/Cinema/nível/top1 no topo (rank no menu).
assert.match(room, /relative mx-auto flex min-h-\[64px\] max-w-3xl items-center/, 'topo final sem estourar');
assert.match(room, /min-w-0 max-w-\[42%\] shrink/, 'nome da sala encolhe e trunca');
assert.match(room, /room-heart-slot/, 'coração no meio do topo');
assert.doesNotMatch(room.slice(room.indexOf('<header'), room.indexOf('</header>')), /flame|room-leave-btn/, 'sem foguinho nem Sair no topo');
// Kebab único funde menu+diversão: voltar e kebab com 44px no topo,
// gatilho do kebab também 44px e folha em z-68 (abaixo do presente
// grande z-70, do combo e do toast z-84).
assert.ok((room.match(/h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper\/10/g) ?? []).length >= 1, 'voltar com 44px (kebab conferido no componente abaixo)');
assert.match(read('src/components/KebabMenu.tsx'), /h-11 w-11/, 'gatilho kebab com 44px');
assert.match(read('src/components/kebab-menu.css'), /z-index: 68/, 'folha kebab z-68');

// 46 — Ludo B não abre sozinho para a plateia: só os 4 jogadores
// (e o dono) mudam para o tabuleiro inline; quem não joga fica na
// sala normal com a bolinha AO VIVO. Sem contagem de bots/parceiro.
assert.doesNotMatch(room, /if \(isNewGame\) setShowGames\(true\);/, 'plateia não recebe o Ludo aberto');
assert.match(room, /const iPlay = clean\.players\.some/, 'quem joga abre o tabuleiro');
assert.match(room, /else setShowGames\(false\);/, 'plateia continua na sala normal');
assert.match(room, /LudoBolinha/, 'bolinha para assistir sem ocupar cadeira');
assert.match(room, /'AO VIVO'/, 'bolinha AO VIVO durante a partida');
assert.doesNotMatch(room, /LUDO_BOTS|cancelLudoWaiting|setLudoNotice/, 'sem parceiro/contagem/aviso do Ludo antigo');
assert.match(ludo, /h-11 w-11/, 'minimizar/fechar do Ludo com 44px');
assert.match(ludo, /Minimizar o Ludo \(a partida continua\)/, 'minimizar não encerra a partida');

// 47 — balão trunca nomes longos, largura máxima, toque só no balão.
assert.match(balloon, /pointer-events-none fixed inset-x-0 top-3 z-\[90\]/, 'faixa do balão não bloqueia o topo');
assert.match(balloon, /pointer-events-auto flex min-h-\[72px\] max-w-\[calc\(100vw-1\.5rem\)\]/, 'balão com largura máxima e altura para a moldura pintada');
assert.ok((balloon.match(/max-w-\[7\.5rem\] truncate/g) ?? []).length >= 2, 'nomes de quem mandou/recebeu truncam');
assert.match(balloon, /max-w-\[9rem\] truncate/, 'nome do presente trunca');

console.log('room-overlays-lote4: ok');
