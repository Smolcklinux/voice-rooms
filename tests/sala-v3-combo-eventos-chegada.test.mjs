// Sala V3 (modelo designer-2, rodada 3 base antiga — Gabriel,
// 2026-12-16/17): combo no cartão largo atual acima da barra da
// sala, botão violeta sólido e barra de tempo ciano com segundos
// sobre o prazo real de 12 s, some ao zerar e só
// volta abrindo a loja; barra debaixo da sala normal durante o
// combo, sem botão vermelho; Cinema e Ludo na fileira de eventos
// ligando nas funções que já existem; anel de destaque no visitante
// recém-chegado. Mantidos: visitantes embaixo, kebab único, nome da
// sala → informações, Cinema telão + 4 cadeiras, grade de 3,
// cadeira com foto cheia e moldura em volta, mute fora da foto.
// Sem emoji e sem laranja novo.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
const room = readFileSync('src/components/RoomView.tsx', 'utf8');
const comboCard = readFileSync('src/components/GiftComboCard.tsx', 'utf8');

// --- Combo: prazo real único de 12 s, sem literal solto no envio ---
assert.match(room, /const COMBO_WINDOW_MS = 12000;/, 'janela do combo = 12 s reais');
assert.match(room, /endsAt: Date\.now\(\) \+ COMBO_WINDOW_MS,/, 'envio inicial arma o prazo de 12 s');
assert.match(room, /endsAt: Date\.now\(\) \+ COMBO_WINDOW_MS \}/, 'toque no combo renova o prazo de 12 s');
assert.doesNotMatch(room, /endsAt: Date\.now\(\) \+ 12000/, 'nenhum prazo de combo fora da constante');

// --- Combo: relógio alimenta barra/segundos e apaga ao zerar ---
// O botão pequeno no canto do designer-2 virou, na integração
// com a frente da loja refinada (2026-12-17), o GiftComboCard
// largo acima da barra da sala — mesma janela real de 12 s,
// barra e segundos lendo do prazo, botão violeta sólido
// (bg-brand) e barra de tempo ciano (bg-voicecyan), sem rosa.
assert.match(room, /const \[comboNow, setComboNow\] = useState/, 'relógio do combo existe');
assert.match(room, /window\.setInterval\(\(\) => setComboNow\(Date\.now\(\)\), 100\)/, 'barra anda a cada 100 ms');
assert.match(room, /nowMs=\{comboNow\}/, 'RoomView passa o relógio ao cartão');
assert.match(room, /windowMs=\{COMBO_WINDOW_MS\}/, 'RoomView passa a janela de 12 s ao cartão');
assert.match(comboCard, /const remainingMs = Math\.min\(windowMs, Math\.max\(0, endsAt - nowMs\)\)/, 'restante sai do prazo real, preso entre 0 e 12 s');
assert.match(comboCard, /if \(remainingMs <= 0\) return null;/, 'combo some ao zerar');
assert.match(comboCard, /const seconds = Math\.ceil\(remainingMs \/ 1000\)/, 'segundos exibidos do prazo real');
assert.match(comboCard, /const pct = Math\.min\(100, Math\.max\(0, \(remainingMs \/ windowMs\) \* 100\)\)/, 'barra proporcional aos 12 s');
assert.match(comboCard, /style=\{\{ width: `\$\{pct\}%` \}\}/, 'largura da barra vem do restante');
assert.match(comboCard, /\{seconds\}s/, 'segundos visíveis no cartão');
assert.match(comboCard, /role="progressbar"/, 'barra acessível com tempo restante');

// --- Combo: violeta sólido + barra ciano, sem rosa/dourado/laranja ---
assert.match(comboCard, /bg-brand/, 'botão Combo violeta (Refinado A)');
assert.match(comboCard, /bg-voicecyan/, 'barra de tempo ciano (Refinado A)');
assert.doesNotMatch(comboCard, /solargold|orange|amber/, 'combo sem dourado nem laranja novo');
// Combo só em presente sem vídeo continua (loja fecha, vídeo limpo).
assert.match(room, /if \(!comboTap && !gift\.video\) \{/, 'combo só sem vídeo');
assert.match(room, /\} else if \(!comboTap && gift\.video\) \{\s*setFloatCombo\(null\);/, 'presente com vídeo sem combo');

// --- Barra debaixo normal durante o combo, sem botão vermelho ---
// A barra não lê floatCombo: nada muda de lugar nem some no combo.
const bottomStart = room.indexOf('barra de baixo — dois estados');
assert.ok(bottomStart > 0, 'barra debaixo localizada');
const bottom = room.slice(bottomStart, room.indexOf('modal recarga', bottomStart));
assert.doesNotMatch(bottom, /floatCombo|comboNow/, 'barra debaixo não muda durante o combo');
assert.doesNotMatch(bottom, /bg-red-/, 'sem botão vermelho na barra debaixo');

// --- Fileira de eventos: Baú, Roda, PK, Cinema e Ludo ---
const rowStart = room.indexOf('barra de eventos (sala V3)');
assert.ok(rowStart > 0, 'fileira de eventos localizada');
const row = room.slice(rowStart, room.indexOf('plateia estilo SoulChill', rowStart));
for (const label of ['Baú', 'Roda da Sorte', 'Desafio de presentes', 'Cinema', 'Ludo']) {
  assert.ok(row.includes(label), `fileira tem ${label}`);
}
assert.match(row, /onClick=\{toggleCinema\}/, 'Cinema da fileira liga na função existente');
assert.match(row, /aria-pressed=\{cinemaMode\}/, 'Cinema mostra ligado/desligado');
assert.match(row, /setShowGamesCard\(true\)/, 'Ludo da fileira abre o card de jogos existente');
assert.match(row, /setShowGames\(true\)/, 'Ludo rolando abre a partida direto');

// --- toggleCinema: mesma regra de sempre, uma função só ---
assert.match(room, /const toggleCinema = async \(\) => \{/, 'toggleCinema existe (porte 101: gate oficial async)');
assert.match(room, /if \(!canRoomConfig\) \{ showToast\(isOfficialRoomView \? 'Na sala oficial, o Cinema é só dos donos UID 1, 2 ou 3\.' : 'Só o dono ou admin da sala liga o Modo Cinema'/, 'só dono/admin liga o Cinema (porte 101: oficial só donos)');
assert.match(room, /setShowYoutube\(true\);/, 'ligar abre a folha do link do YouTube');
const toggleUses = room.match(/toggleCinema/g) ?? [];
assert.ok(toggleUses.length >= 3, 'fileira e kebab usam a mesma função');

// --- Anel de chegada no visitante recém-chegado ---
assert.match(room, /const ARRIVAL_RING_MS = 6000;/, 'anel de chegada dura 6 s');
assert.match(room, /const justArrived = !seen\.has\(p\.meta\.uid\);/, 'chegada detectada no snapshot, fora do primeiro');
assert.match(room, /setRecentArrivals\(\(cur\) => \(\{ \.\.\.cur, \[arrivedUid\]: now \+ ARRIVAL_RING_MS \}\)\)/, 'chegada marca o anel');
assert.match(room, /const justArrived = \(recentArrivals\[p\.meta\.uid\] \?\? 0\) > Date\.now\(\);/, 'plateia lê o anel');
assert.match(room, /animate-pulse rounded-full ring-2 ring-neonemerald/, 'anel verde pulsante em volta do visitante');
assert.match(room, /acabou de chegar — ver perfil/, 'aria-label anuncia quem chegou');

// --- Base antiga mantida (não regredir) ---
assert.match(room, /Plateia • \{audienceShown\.length\} ouvintes/, 'barrinha de visitantes embaixo mantida');
assert.match(room, /cinema-seat-photo/, 'Cinema com cadeiras próprias mantido');
assert.doesNotMatch(room.slice(rowStart, rowStart + 4000), /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u, 'fileira sem emoji');

console.log('sala-v3-combo-eventos-chegada: ok');
