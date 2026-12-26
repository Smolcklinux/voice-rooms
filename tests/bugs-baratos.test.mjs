// Bugs baratos (criador A): mic que mente, voltar no baú, presente
// forjado no LiveKit, tela branca sem ErrorBoundary e rotas mortas
// sem token em roomsApi. Cada assert falha na base anterior à correção.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const roomView = read('../src/components/RoomView.tsx');
const livekit = read('../src/lib/voice-sdk/engine-livekit.ts');
const sdkTypes = read('../src/lib/voice-sdk/types.ts');
const sdkIndex = read('../src/lib/voice-sdk/index.ts');
const app = read('../src/App.tsx');
const main = read('../src/main.tsx');
const roomsApi = read('../src/lib/roomsApi.ts');
const welcomeChest = read('../src/components/WelcomeChest.tsx');

/* (1) Mic: setMic devolve o resultado real; rejeição do LiveKit emite
 * o estado real e a tela reverte o ícone otimista + toast. */
assert.match(sdkTypes, /setMic\(on: boolean\): Promise<boolean>/, 'contrato setMic promete resultado real');
assert.match(livekit, /async setMic\(on: boolean\): Promise<boolean>/, 'LiveKit setMic aguarda setMicrophoneEnabled');
assert.match(
  livekit,
  /catch \(e\) \{[\s\S]{0,600}this\.emit\(\);[\s\S]{0,200}return false;/,
  'rejeição do mic reemite estado real e devolve false',
);
assert.match(sdkIndex, /async setMic\(on: boolean\): Promise<boolean>/, 'SDK repassa resultado do motor');
assert.match(
  roomView,
  /const ok = await engineRef\.current\?\.setMic\(next\)[\s\S]{0,500}setMicOn\(prev\)[\s\S]{0,300}showToast\(/,
  'toggle reverte ícone e avisa quando o motor recusa',
);

/* (2) Baú: voltar do celular só esconde (sem closeWelcomeChest =
 * dispensa permanente); dispensa continua em dois passos na tela. */
const backChest = app.match(/'bau-boas-vindas'/) && app.slice(app.indexOf('welcomeChestOpen && !!profile?.petId'), app.indexOf("'bau-boas-vindas'"));
assert.ok(backChest, 'handler de voltar do baú existe');
assert.doesNotMatch(backChest, /closeWelcomeChest/, 'voltar NÃO dispensa o baú para sempre');
assert.match(backChest, /setWelcomeChestOpen\(false\)/, 'voltar só esconde o baú');
assert.match(app, /reaparece/, 'pessoa é avisada de que o baú reaparece');
assert.match(welcomeChest, /confirmClose/, 'dispensa segue em dois passos');
assert.match(welcomeChest, /Fechar mesmo assim/, 'segundo passo da dispensa existe');
assert.match(app, /onClose=\{\(\) => \{ closeWelcomeChest\(profile\.uid\)/, 'dispensa confirmada/resgate ainda resolve');

/* (3) Presente forjado no LiveKit: mesmo verifyGiftEventOnServer do
 * PeerJS antes de applyGift/onGift (cena/PK/total). */
assert.match(livekit, /import \{ verifyGiftEventOnServer \} from '\.\.\/serverRpc';/, 'LiveKit importa a verificação do servidor');
const giftCase = livekit.slice(livekit.indexOf("case 'gift':"), livekit.indexOf("case 'reaction':"));
assert.match(giftCase, /verifyGiftEventOnServer\(clean\.serverEventId/, 'presente LiveKit é verificado');
assert.match(giftCase, /verdict === 'unproven'[^)]*\) return;/, 'sem prova não toca cena/PK/total');
assert.ok(
  giftCase.indexOf('verifyGiftEventOnServer') < giftCase.indexOf('this.applyGift'),
  'verificação vem antes de contabilizar',
);
assert.match(giftCase, /roomCode: this\.roomCode/, 'prova de outra sala não vale no LiveKit');

/* (4) ErrorBoundary global + por aba/sala, recarregar furando cache. */
assert.ok(existsSync(new URL('../src/components/ErrorBoundary.tsx', import.meta.url)), 'ErrorBoundary existe');
const boundary = read('../src/components/ErrorBoundary.tsx');
assert.match(boundary, /getDerivedStateFromError/, 'boundary captura erro de render/chunk');
assert.match(boundary, /fallouReload/, 'recarregar fura o cache com parâmetro novo');
assert.match(boundary, /Recarregar o Fallou/, 'botão de recarregar visível, sem tela branca');
assert.doesNotMatch(boundary, /orange|#f97316|#fb923c/i, 'sem laranja na tela de erro');
assert.match(main, /<ErrorBoundary[^>]*>[\s\S]{0,200}<App \/>/, 'boundary global envolve o App');
for (const label of ['Planeta', 'Festa', 'Momentos', 'Mensagens', 'Eu', 'sala']) {
  assert.match(app, new RegExp(`ErrorBoundary[^>]*label="[^"]*${label}`), `boundary na aba/sala: ${label}`);
}
for (const label of ['Planeta', 'Festa', 'Momentos', 'Mensagens', 'Eu']) {
  assert.match(read('../src/components/BottomNav.tsx'), new RegExp(`label: '${label}'`), `barra inferior preserva ${label}`);
}

/* (5) Rotas mortas: /api/rooms só com token da sessão + timeout;
 * reportGift fantasma removido (POST /api/leaderboard não gravava nada). */
assert.match(roomsApi, /Authorization: `Bearer \$\{token\}`/, 'token da sessão vai no Authorization');
assert.match(roomsApi, /fetchWithTimeout\(/, 'chamadas /api têm timeout');
assert.doesNotMatch(roomsApi, /await fetch\('\/api\//, 'nenhum fetch /api cru sem token/timeout');
assert.doesNotMatch(roomsApi, /export async function reportGift/, 'reportGift fantasma removido de roomsApi');
assert.doesNotMatch(roomView, /reportGift/, 'RoomView não chama mais o fantasma');
assert.doesNotMatch(roomsApi, /fetch[^\n]*\/api\/leaderboard/, 'sem chamada morta ao leaderboard');
assert.match(roomsApi, /if \(!token\) return null;/, 'sem sessão não dispara chamada condenada a 401');

/* UID 1 intocável: nenhuma das correções mexe em proteção do dono. */
assert.match(livekit, /!isAppOwner\(this\.profile\.uid\)/, 'proteção do UID 1 segue no LiveKit');

console.log('bugs-baratos-criador-a: OK');

// Enxertos B validados pelo fiscal
assert(!roomView.includes('setMicOn(!mutedRef'), 'sem chute mic cadeira');
// PeerJS aposentado: voice.ts é só tipos; mic honesto é o setMic
// LiveKit conferindo a publicação real (pub não mutada) ao resolver.
assert(!read('../src/lib/voice.ts').includes('class VoiceEngine'), 'sem motor PeerJS');
assert(livekit.includes('const realOn = !!pub && !pub.isMuted;'), 'mic confere track/publicação real');
assert(livekit.includes('metaFromParticipant(target).uid'), 'target participante real');
