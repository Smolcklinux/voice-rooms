// Lote 1 (2026-12-16): portão de senha no lobby, balão sem vazar sala
// fechada, Apple fora + vínculo, logout de verdade, EXIF, safeImageUrl
// amarrado à cloud do app, vídeo de story com magic bytes/duração.
// Parte comportamental: empacota os módulos puros com esbuild e executa
// as funções de verdade (não só asserção de texto).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('..', import.meta.url).pathname;
const read = (p) => readFileSync(join(root, p), 'utf8');

/* ---------- comportamento (funções executadas) ---------- */
const tmp = mkdtempSync(join(tmpdir(), 'lote1-'));
let m;
try {
  const entry = join(root, 'lote1-entry.tmp.ts');
  writeFileSync(entry, `
export { needsRoomPassword, canOpenRoomFromBalloon, isRoomAnnounceable } from './src/lib/roomPassword.ts';
export { safeImageUrl, safeAudioUrl, safeVideoUrl } from './src/lib/wireGuard.ts';
export { stripGifMetadata, hasVideoSignatureBytes, MAX_STORY_VIDEO_SECONDS } from './src/lib/cloudinary.ts';
export { sanitizeGiftAnnouncement } from './src/lib/giftAnnounce.ts';
`);
  try {
    execFileSync(join(root, 'node_modules/.bin/esbuild'), [
      entry, '--bundle', '--platform=node', '--format=esm',
      '--define:import.meta.env={}', `--outfile=${join(tmp, 'bundle.mjs')}`,
      '--log-level=error',
    ], { cwd: root });
  } finally {
    rmSync(entry, { force: true });
  }
  m = await import(pathToFileURL(join(tmp, 'bundle.mjs')).href);
} finally {
  // bundle já importado; limpa depois dos asserts via process exit
  process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));
}

// Senha: visitante digita, dono e UID 1 entram direto.
assert.equal(m.needsRoomPassword({ hasPassword: true, hostUid: '10000002' }, '10000003'), true);
assert.equal(m.needsRoomPassword({ hasPassword: true, hostUid: '10000002' }, '10000002'), false);
assert.equal(m.needsRoomPassword({ hasPassword: true, hostUid: '10000002' }, '1'), false);
assert.equal(m.needsRoomPassword({ hasPassword: false, hostUid: '10000002' }, '10000003'), false);

// Balão: sala privada/com senha não anuncia nem abre para visitante.
assert.equal(m.isRoomAnnounceable({ isPrivate: false, hasPassword: false }), true);
assert.equal(m.isRoomAnnounceable({ isPrivate: true, hasPassword: false }), false);
assert.equal(m.isRoomAnnounceable({ isPrivate: false, hasPassword: true }), false);
assert.equal(m.canOpenRoomFromBalloon({ isPrivate: true, hasPassword: true, hostUid: '10000002' }, '10000003'), false);
assert.equal(m.canOpenRoomFromBalloon({ isPrivate: true, hasPassword: true, hostUid: '10000002' }, '10000002'), true);
assert.equal(m.canOpenRoomFromBalloon({ isPrivate: true, hasPassword: true, hostUid: '10000002' }, '1'), true);
assert.equal(m.canOpenRoomFromBalloon({ isPrivate: false, hasPassword: false, hostUid: '10000002' }, '10000003'), true);

// Anúncio sem prova de sala pública é descartado (fail-closed).
const ann = {
  id: 'abc12345', fromUid: '10000002', fromName: 'Ana', toUid: '10000003', toName: 'Beto',
  giftId: 'castle', qty: 1, roomCode: 'ABC123', at: Date.now(),
};
assert.equal(m.sanitizeGiftAnnouncement(ann), null, 'sem roomPublic não anuncia');
assert.equal(m.sanitizeGiftAnnouncement({ ...ann, roomPublic: false }), null);
const okAnn = m.sanitizeGiftAnnouncement({ ...ann, roomPublic: true });
assert.ok(okAnn && okAnn.roomPublic === true, 'sala pública sem senha anuncia');

// safeImageUrl: só a cloud do app, sem fetch, sem svg.
const cloud = 'https://res.cloudinary.com/dz6aer3tp';
assert.ok(m.safeImageUrl(`${cloud}/image/upload/v1/fallou/foto.jpg`));
assert.ok(m.safeImageUrl(`${cloud}/image/upload/w_200,h_200,c_fill/v1/fallou/foto.jpg`));
// Foto estrita (087): video/upload não é foto; vídeo tem gate próprio.
assert.equal(m.safeImageUrl(`${cloud}/video/upload/v1/fallou/story.mp4`), undefined);
assert.equal(m.safeImageUrl(`${cloud}/image/upload/v1/fallou/clip.mp4`), undefined);
assert.ok(m.safeVideoUrl(`${cloud}/video/upload/v1/fallou/story.mp4`));
assert.equal(m.safeVideoUrl(`${cloud}/image/upload/v1/fallou/foto.jpg`), undefined);
assert.equal(m.safeVideoUrl(`${cloud}/video/upload/v1/fallou/voz.mp3`), undefined);
assert.equal(m.safeImageUrl('https://res.cloudinary.com/outracloud/image/upload/v1/foto.jpg'), undefined);
assert.equal(m.safeImageUrl(`${cloud}/image/fetch/https://exemplo.com/foto.jpg`), undefined);
assert.equal(m.safeImageUrl(`${cloud}/image/upload/v1/fallou/foto.svg`), undefined);
assert.equal(m.safeImageUrl('http://res.cloudinary.com/dz6aer3tp/image/upload/foto.jpg'), undefined);
assert.ok(m.safeImageUrl('https://lh3.googleusercontent.com/a/foto=s96-c'));
assert.equal(m.safeImageUrl('https://lh3.googleusercontent.com/a/foto.svg'), undefined);
assert.equal(m.safeImageUrl('https://exemplo.com/foto.jpg'), undefined);
assert.ok(m.safeAudioUrl(`${cloud}/video/upload/v1/fallou/audio.webm`));
assert.equal(m.safeAudioUrl(`${cloud}/video/upload/v1/fallou/clip.mp4`), undefined);
assert.equal(m.safeAudioUrl(`${cloud}/image/upload/v1/fallou/foto.jpg`), undefined);

// GIF: metadado (comentário/XMP) sai, animação (GCE+imagem) fica.
const gif = new Uint8Array([
  ...[...'GIF89a'].map((c) => c.charCodeAt(0)),
  1, 0, 1, 0, 0x00, 0, 0, // LSD sem tabela global
  0x21, 0xfe, 4, ...[...'GPS!'].map((c) => c.charCodeAt(0)), 0, // comentário
  0x21, 0xff, 11, ...[...'XMP DataXMP'].map((c) => c.charCodeAt(0)), 1, 65, 0, // aplicação
  0x21, 0xf9, 4, 0, 10, 0, 0, 0, // controle gráfico (fica)
  0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0, // imagem
  0x3b,
]);
const cleanGif = m.stripGifMetadata(gif);
assert.ok(cleanGif, 'gif válido limpa');
const cleanText = String.fromCharCode(...cleanGif);
assert.ok(!cleanText.includes('GPS!') && !cleanText.includes('XMP'), 'metadado fora');
assert.ok(cleanGif.includes(0xf9) && cleanGif[cleanGif.length - 1] === 0x3b, 'animação preservada');
assert.equal(m.stripGifMetadata(new Uint8Array([1, 2, 3])), null, 'lixo não sobe');

// GIF loop (lote1b): NETSCAPE2.0 fica reconstruído só com a contagem;
// sub-bloco extra com metadado dentro dela sai, duplicada sai.
const gifWithLoop = (name, loop, extra = []) => new Uint8Array([
  ...[...'GIF89a'].map((c) => c.charCodeAt(0)),
  1, 0, 1, 0, 0x00, 0, 0,
  0x21, 0xff, 11, ...[...name].map((c) => c.charCodeAt(0)),
  3, 1, loop & 0xff, (loop >> 8) & 0xff,
  ...extra,
  0,
  0x21, 0xf9, 4, 0, 10, 0, 0, 0,
  0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0,
  0x3b,
]);
const loopBytes = (loop) => [0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1, loop & 0xff, (loop >> 8) & 0xff, 0];
const hasSeq = (hay, seq) => hay.some((_, i) => seq.every((b, j) => hay[i + j] === b));
const infinite = m.stripGifMetadata(gifWithLoop('NETSCAPE2.0', 0, [4, ...[...'GPS!'].map((c) => c.charCodeAt(0))]));
assert.ok(infinite && hasSeq([...infinite], loopBytes(0)), 'loop infinito preservado');
assert.ok(!String.fromCharCode(...infinite).includes('GPS!'), 'sub-bloco extra da NETSCAPE fora');
const five = m.stripGifMetadata(gifWithLoop('NETSCAPE2.0', 5));
assert.ok(five && hasSeq([...five], loopBytes(5)), 'contagem de loop preservada');
const animexts = m.stripGifMetadata(gifWithLoop('ANIMEXTS1.0', 3));
assert.ok(animexts && hasSeq([...animexts], loopBytes(3)), 'ANIMEXTS vira NETSCAPE canônica');
const dup = m.stripGifMetadata(new Uint8Array([
  ...gifWithLoop('NETSCAPE2.0', 2).slice(0, -1),
  0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1, 9, 0, 0,
  0x3b,
]));
assert.equal(String.fromCharCode(...dup).split('NETSCAPE2.0').length - 1, 1, 'loop duplicado sai');
const fakeLoop = m.stripGifMetadata(new Uint8Array([
  ...[...'GIF89a'].map((c) => c.charCodeAt(0)),
  1, 0, 1, 0, 0x00, 0, 0,
  0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 2, 7, 0, 0, // sub-bloco errado
  0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0,
  0x3b,
]));
assert.ok(fakeLoop && !String.fromCharCode(...fakeLoop).includes('NETSCAPE'), 'NETSCAPE malformada não fica');

// Vídeo: magic bytes decidem, não o MIME declarado.
const mp4 = new Uint8Array([0, 0, 0, 24, ...[...'ftypisom'].map((c) => c.charCodeAt(0))]);
assert.equal(m.hasVideoSignatureBytes(mp4), true);
assert.equal(m.hasVideoSignatureBytes(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0])), true, 'webm');
assert.equal(m.hasVideoSignatureBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0])), false, 'jpeg disfarçado');
assert.equal(m.hasVideoSignatureBytes(new Uint8Array(12)), false);
assert.equal(m.MAX_STORY_VIDEO_SECONDS, 60);

/* ---------- fiação das telas (estrutura) ---------- */
const app = read('src/App.tsx');
const lobby = app.slice(app.lastIndexOf('return (\n    <div className="min-h-full">'));
assert.match(lobby, /<RoomPasswordGate/, 'portão de senha renderiza no lobby');
assert.equal((app.match(/<RoomPasswordGate/g) ?? []).length, 2, 'um portão no lobby, um na sala');
assert.match(app, /fetchRoomByCode\(room\.code, profile\.uid\)/, 'entrada confere sala fresca (cadeado atual)');
assert.match(app, /canOpenRoomFromBalloon/, 'balão não abre sala fechada');
assert.match(app, /logoutEverywhere\(\)/, 'logout de verdade no App');
assert.match(app, /hasIntentionalLogout\(\)/, 'boot não reloga após logout');

const authScreen = read('src/components/AuthScreen.tsx');
assert.ok(!authScreen.includes('btn-apple'), 'botão Apple fora');
assert.ok(!authScreen.includes('Continuar com Apple'), 'texto Apple fora');
assert.match(authScreen, /linkLegacyAppleAccount/, 'vínculo da conta antiga');
assert.match(authScreen, /btn-link-legacy/, 'caminho de vínculo visível');

const auth = read('src/lib/auth.ts');
assert.match(auth, /export function logoutEverywhere/, 'logout síncrono existe');
assert.match(auth, /clearSupabaseTokenKeys\(\);\n  const sb = getSupabase\(\);/, 'sb-* apagado antes do signOut');
assert.match(auth, /provider === 'apple'/, 'criar conta Apple recusado');

const tokens = read('src/lib/voice-sdk/tokens.ts');
const voiceIdentity = read('src/lib/voiceIdentity.ts');
assert.match(voiceIdentity, /password-required/, '403 de senha mapeado');
assert.match(tokens, /voiceReasonForCode/, 'token usa o mapa de códigos');
assert.match(tokens, /key\.startsWith\(prefix\)/, 'cache limpa a chave sala:uid');
assert.ok(!tokens.includes('cache.delete(roomCode);'), 'chave errada do cache removida');

const sdk = read('src/lib/voice-sdk/index.ts');
assert.match(sdk, /isTerminalVoiceReason\(reason\)/, 'recusa de senha terminal no SDK');
assert.ok(!sdk.includes('PeerJSEngine'), 'sem caminho sem token: senha vale sempre (PeerJS aposentado)');

const cloudinary = read('src/lib/cloudinary.ts');
assert.ok(!cloudinary.includes('file.size <= 1500'), 'sem exceção de EXIF por tamanho');
assert.match(cloudinary, /prepareImageForUpload/, 'recodifica sempre');
assert.match(cloudinary, /hasVideoSignatureBytes\(await readHead\(file\)\)/, 'vídeo confere bytes');
assert.match(cloudinary, /meta\.duration > MAX_STORY_VIDEO_SECONDS/, 'teto de duração do story');

const gate = read('src/components/RoomPasswordGate.tsx');
assert.match(gate, /safeImageUrl\(room\.coverUrl\)/, 'capa do portão filtrada');
assert.ok(!gate.includes('Código da sala:'), 'portão não mostra código da sala');

console.log('lote1-senha-apple-cliente: OK');

// Integração B5 (lote 4) + patches do lote 5 nos arquivos do lote 1.
assert.match(auth, /isPhotoRemovedLocally/, 'B5: auth consulta a lápide local');
assert.match(auth, /photoRemovedLocally\(profile\.uid\)/, 'B5: refresh não readota foto removida');
assert.match(authScreen, /submitOnEnter/, 'B12: Enter envia os passos');
assert.match(authScreen, /setForgotSent\(false\); setEmailError\(''\); \}\}/, 'B13: trocar e-mail limpa aviso');
assert.match(authScreen, /onLatePhotoError/, 'prop de foto tardia segue aceita (compatibilidade)');
const festa = read('src/components/Festa.tsx');
assert.ok(!festa.includes('moedas são simulados'), 'S23: rodapé sem moeda simulada');
assert.match(festa, /Nenhuma sala nesta categoria agora/, 'S23: vazio por categoria');
assert.match(festa, /A senha não foi ativada agora/, 'PIN ignorado avisa na criação');

/* ---------- lote1b: parciais da validação ---------- */
// 1) Lista velha "pública" + falha ao conferir sala fresca NÃO abre a
// tela da sala: joinRoom só segue com a sala fresca confirmada.
const joinRoomSrc = app.slice(app.indexOf('const joinRoom ='), app.indexOf('const joinRoomGate ='));
// Só o trecho da conferência fresca (dono/UID 1/senha já conferida
// seguem diretos fora dele, como antes).
const freshCheckSrc = joinRoomSrc.slice(joinRoomSrc.indexOf('// check-fresh'));
assert.ok(freshCheckSrc, 'trecho da conferência fresca encontrado');
assert.ok(!freshCheckSrc.includes('joinRoomGate(room,'), 'sem confirmação não entra com objeto velho');
assert.match(freshCheckSrc, /joinRoomGate\(fresh,/, 'só entra com sala fresca');
assert.match(joinRoomSrc, /decideRoomEntry/, 'visitante decide pelo entry_info fresco (093)');
assert.ok((joinRoomSrc.match(/Não consegui conferir esta sala agora/g) ?? []).length >= 2, 'erro honesto nos caminhos de falha (visitante e dono/UID 1)');
assert.match(joinRoomSrc, /fetchRoomFreshForEntry/, 'dono/UID 1 também conferem sala fresca');

// 3) País obrigatório visível e escolhido pela pessoa: sem
// pré-preenchimento e fora da seção recolhida (foto idem).
assert.match(authScreen, /const \[country, setCountry\] = useState\(''\);/, 'país nasce vazio');
assert.ok(!authScreen.includes("useState('Brasil')"), 'Brasil não nasce pré-preenchido');
const optionalAt = authScreen.indexOf('<OptionalSection');
assert.ok(authScreen.indexOf('Foto de perfil') < optionalAt, 'foto obrigatória visível, fora da seção recolhida');
assert.ok(authScreen.indexOf('select-country') < optionalAt, 'país obrigatório visível, fora da seção recolhida');
assert.match(authScreen, /<OptionalSection title="Bio \(único opcional\)">/, 'seção recolhida só com a bio, único opcional');

// 4) Foto obrigatória com upload falho não cria conta sem foto.
const createSrc = authScreen.slice(authScreen.indexOf('const createAccount ='), authScreen.indexOf('const goBack ='));
assert.ok(!createSrc.includes('Promise.race'), 'sem corrida que cria conta antes do upload');
assert.ok(!createSrc.includes('onLatePhoto'), 'sem foto tardia depois de criar');
const photoGateAt = createSrc.indexOf('if (!photoUrl) {');
assert.ok(photoGateAt !== -1 && photoGateAt < createSrc.indexOf('createEmailAccount'), 'portão da foto antes de criar a conta');
assert.match(createSrc.slice(photoGateAt), /setStep\('onboarding'\)/, 'falha volta ao cadastro para tentar de novo');
assert.match(createSrc, /Não consegui enviar sua foto/, 'erro visível da foto');

// 5) Login novo em <3 s não perde sb-* no finally do signOut: a
// limpeza tardia só apaga o que continua igual ao retrato de antes.
assert.match(auth, /snapshotSupabaseTokenKeys\(\)/, 'retrato das chaves antes de sair');
assert.match(auth, /\.finally\(\(\) => clearSupabaseTokenKeysIfUnchanged\(before\)\)/, 'finally do logout respeita login novo');
assert.match(auth, /clearSupabaseTokenKeysIfUnchanged\(before\);\n  \}\n\}/, 'finally do signOutFromCloud idem');
assert.ok(!auth.includes('.finally(() => clearSupabaseTokenKeys())'), 'finally não apaga sb-* às cegas');

// Sem chamada 1 a 1 (Gabriel 2026-12-17): nada de ringing no App.
assert.doesNotMatch(app, /handleIncomingCall|CallOverlay|fallou-call/, 'sem chamada recebida');

console.log('lote1b-parciais: OK');
