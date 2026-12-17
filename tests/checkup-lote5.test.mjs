// LOTE 5 do check-up 2026-12-16 — itens 53, 54, 55, 56, 57, 58, 64, 76, 78.
// Erro silencioso / sucesso antes da hora / texto interno / toast.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const room = read('src/components/RoomView.tsx');
const recorder = read('src/components/VoiceRecorder.tsx');
const emoji = read('src/components/AnimatedEmoji.tsx');
const entry = read('src/components/EntryEffect.tsx');
const eu = read('src/components/EuTab.tsx');
const euPanels = read('src/components/EuPanels.tsx');
const chest = read('src/components/WelcomeChest.tsx');
const welcome = read('src/lib/welcome.ts');
const followers = read('src/lib/roomFollowers.ts');
const db = read('src/lib/db.ts');
const seats = read('src/lib/voice-sdk/seats.ts');
const sdk = read('src/lib/voice-sdk/index.ts');
const info = read('src/components/RoomInfoPanel.tsx');
const roomLudo = read('src/components/RoomLudo.tsx');
const ludo = read('src/components/Ludo.tsx');

/* 53 — chat não perde mensagem sem aviso; megafone com teto; seguir honesto */
assert.match(room, /Sua mensagem não foi enviada\. O texto voltou para o campo/, 'chat: erro visível e texto restaurado');
assert.match(room, /setChatText\(\(cur\) => \(cur\.trim\(\) \? cur : text\)\)/, 'chat: restaura sem apagar texto novo');
assert.match(room, /withTimeout\(\s*db\.sendMessage/, 'chat: teto de espera');
assert.doesNotMatch(room, /Falhou: manda pelo PeerJS/, 'chat: sem fallback silencioso');
assert.match(room, /withTimeout\(db\.listRecentProfiles\(100\), 12000\)/, 'megafone: lista com teto');
assert.match(room, /Promise\.allSettled/, 'megafone: lotes, não 100 sequenciais');
assert.match(room, /deadline = Date\.now\(\) \+ 30000/, 'megafone: prazo total');
assert.match(room, /Não consegui enviar o megafone agora — nada foi debitado/, 'megafone: catch com aviso');
assert.match(followers, /if \(roomDbId && !\(await db\.followRoomOnCloud/, 'seguir: nuvem confirma antes do espelho local');
assert.match(db, /followRoomOnCloud\(roomId: string, uid: string\): Promise<boolean>/, 'seguir: nuvem responde sucesso/falha');
assert.match(room, /Não consegui seguir esta sala agora/, 'seguir: falha avisa sem mudar a tela');
assert.match(room, /disabled=\{followBusy\}/, 'seguir: toque duplo travado');

/* 54 — cadeira só comemora depois do resultado */
assert.match(room, /const seatAction = async/, 'cadeira: porta única de resultado');
assert.match(room, /seatAction\(engineRef\.current\?\.approveSeat/, 'aprovar espera resultado');
assert.match(room, /seatAction\(\s*engineRef\.current\?\.inviteToSeat/, 'convite espera resultado');
assert.match(room, /seatAction\(\s*engineRef\.current\?\.declineSeatInvite/, 'recusar convite espera resultado');
assert.match(room, /seatAction\(\s*engineRef\.current\?\.cancelSeatInvite/, 'cancelar convite espera resultado');
assert.match(room, /seatAction\(\s*engineRef\.current\?\.leaveSeat\(\)/, 'descer espera resultado');
assert.doesNotMatch(room, /void engineRef\.current\?\.inviteToSeat\(/, 'sem convite solto com toast imediato');
assert.match(seats, /async invite\([\s\S]*?\): Promise<boolean>/, 'motor: convite responde sucesso/falha');
assert.match(sdk, /declineSeatInvite\(id: string\): Promise<boolean>/, 'SDK: recusar responde sucesso/falha');

/* 55 — gravador sem toque duplo nem vazamento */
assert.match(recorder, /startingRef\.current \|\| state !== 'idle'/, 'gravador: toque duplo ignorado');
assert.match(recorder, /if \(!mountedRef\.current\) \{\s*stream\.getTracks\(\)/, 'gravador: stream tardio é fechado');
assert.match(recorder, /rec\.onstop = null;/, 'cleanup: recorder sem onstop');
assert.match(recorder, /if \(rec\.state !== 'inactive'\) \{\s*try \{ rec\.stop\(\)/, 'cleanup: para o recorder');
assert.match(recorder, /previewUrlRef\.current/, 'cleanup: revoga a URL atual pela ref');
assert.doesNotMatch(recorder, /if \(previewUrl\) URL\.revokeObjectURL\(previewUrl\)/, 'sem revogar URL velha do estado');
assert.match(recorder, /sentRef\.current/, 'gravador: enviar não duplica');

/* 56 — emoji animado com timeout e fallback visível */
assert.match(emoji, /fetchWithTimeout\(`\/animated-emoji\/\$\{id\}\.json`, \{\}, 8000\)/, 'emoji: fetch com teto');
assert.match(emoji, /\{!ready && \(/, 'emoji: caractere visível enquanto carrega');
assert.match(emoji, /if \(failed\) \{/, 'emoji: fallback na falha');

/* 57 — entrada: falha visível, sem cachear falha, prévia avisa */
assert.match(entry, /if \(imagesPromise === p\) imagesPromise = null;/, 'entrada: falha sai do cache');
assert.doesNotMatch(entry, /\.catch\(\(\) => \(\{\}\)\)/, 'entrada: falha não vira objeto vazio cacheado');
assert.match(entry, /Não consegui carregar a arte desta entrada/, 'entrada: cena de falha visível');
assert.match(entry, /meta\.images\.every\(\(k\) => !!images\[k\]\)/, 'entrada: pronta só com todas as artes');
assert.match(entry, /Não consegui carregar a prévia\. Toque para tentar de novo\./, 'prévia em vídeo: falha avisa');
assert.match(entry, /setVideoError\(true\)/, 'prévia em vídeo: estado de erro');

/* 58 — feedback honesto; baú da família grava antes de creditar */
// 2026-12-17: a caixa ganhou fila no servidor (077); só diz enviado
// depois que submitFeedback confirma, e falha mantém o texto.
assert.match(eu, /submitFeedback\(/, 'feedback: envia para a fila do servidor');
assert.match(eu, /Enviar para a equipe/, 'feedback: botão de envio real');
assert.doesNotMatch(eu, /a equipe não recebe/, 'feedback: não diz mais que é só local');
const family = euPanels.slice(euPanels.indexOf('const openChest'));
assert.ok(
  family.indexOf('localStorage.setItem(`fallou.family.treasure:') <
    family.indexOf('addGold(cappedGoldReward(30)'),
  'baú da família: grava o resgate antes de creditar',
);
assert.match(family, /nada foi creditado/, 'baú da família: falha ao gravar não credita');

/* 64 — baú de boas-vindas explica a falha sem fechar mudo */
assert.match(chest, /Não consegui resgatar agora/, 'baú: falha explicada');
assert.match(chest, /Tentar resgatar de novo/, 'baú: tentar de novo sem fechar');
assert.doesNotMatch(chest, /if \(!onClaim\(\)\) \{\s*onClose\(\)/, 'baú: não fecha mudo na falha');
assert.match(welcome, /return localStorage\.getItem\(key\(uid\)\) === state;/, 'baú: confere a gravação antes de creditar');

/* 76 — texto interno fora dos arquivos citados */
for (const [name, src] of [['RoomInfoPanel', info], ['RoomLudo', roomLudo], ['Ludo', ludo]]) {
  assert.doesNotMatch(src, /\(Supabase\)|\(sessão local\)|autoridade assumida|neste aparelho/, `${name}: sem bastidor visível`);
}
assert.doesNotMatch(room, /saldo fica salvo neste aparelho|recarga simulada\)|O banco recusou o presente: \$\{err\}/, 'sala: sem bastidor nem erro bruto');
assert.doesNotMatch(room, /String\(e\)/, 'sala: erro de conexão sem texto bruto');

/* 78 — toast não bloqueia, tem largura máxima e timer não apaga o novo */
assert.match(room, /pointer-events-none fixed bottom-24 left-1\/2 z-\[66\] max-w-\[calc\(100vw-2rem\)\]/, 'toast: sem bloquear toque, com largura máxima');
assert.match(room, /const \[toast, showToast\] = useToast\(\);/, 'toast: hook que cancela o timer anterior');
assert.doesNotMatch(room, /window\.setTimeout\(\(\) => setToast\(''\), 2600\)/, 'toast: sem timer solto apagando aviso novo');

console.log('checkup-lote5: ok');
