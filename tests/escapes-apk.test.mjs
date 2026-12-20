// Escapes para o navegador dentro do APK (Criador C, 2026-12-20):
// a plataforma inteira fica dentro do aplicativo; só sai o realmente
// externo e intencional, com aviso e caminho de volta. Links
// compartilháveis são https do host oficial e abrem sala/perfil/
// convite dentro do app (?sala=, ?perfil=, ?convite=).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const shell = read('src/lib/nativeShell.ts');
const app = read('src/App.tsx');
const roomView = read('src/components/RoomView.tsx');
const banned = read('src/components/BannedScreen.tsx');
const inviteSheet = read('src/components/RoomInviteSheet.tsx');
const invitePanel = read('src/components/InvitePanel.tsx');
const eu = read('src/components/EuTab.tsx');
const profileMenu = read('src/components/ProfileMenu.tsx');
const userProfile = read('src/components/UserProfile.tsx');
const exportData = read('src/lib/exportData.ts');
const invite = read('src/lib/invite.ts');

/* Fonte única do host e dos links que voltam para o app */
assert.match(shell, /FALLOU_ORIGIN = 'https:\/\/voice-rooms-nine\.vercel\.app'/, 'host oficial único');
assert.match(shell, /FallouAndroid\//, 'detecção da casca pela UA');
assert.match(shell, /\?sala=/, 'link de sala');
assert.match(shell, /\?perfil=/, 'link de perfil');
assert.match(shell, /\?convite=/, 'link de convite');
assert.match(invite, /inviteShareLink\(code\)/, 'convite usa a fonte única');
assert.doesNotMatch(inviteSheet, /window\.location\.origin/, 'convite de sala não usa origin (prévia errada)');
assert.match(inviteSheet, /roomLink\(roomCode\)/, 'sala: link canônico');
assert.match(eu, /roomLink\(myRoom\.code\)/, 'Eu: link da minha sala canônico');
assert.match(profileMenu, /profileLink\(contact\.uid\)/, 'kebab: compartilhar perfil com deep link');
assert.match(userProfile, /profileLink\(person\.uid\)/, 'perfil: compartilhar com deep link');

/* App trata os três deep links dentro do aplicativo */
assert.match(app, /get\('sala'\)/, 'App abre sala do link');
assert.match(app, /get\('convite'\)/, 'App trata convite do link');
assert.match(app, /get\('perfil'\)/, 'App abre perfil do link');
assert.match(app, /DeepLinkProfile/, 'perfil do link renderiza dentro do app');

/* Compartilhar: folha do sistema/casca, reserva copiar, sem duplicar */
for (const [name, src] of [['sala', inviteSheet], ['convite', invitePanel], ['Eu', eu]]) {
  assert.match(src, /shareText\(/, `${name}: compartilha pela folha do sistema`);
}
assert.match(shell, /navigator\.share/, 'share nativo/casca');
assert.match(shell, /copyTextRobust/, 'copiar com reserva');
assert.match(invitePanel, /isFallouAndroid\(\)/, 'convite: texto honesto no APK (folha aberta != enviado)');

/* Cinema: iframe fica; busca sai só com aviso em dois toques no APK */
assert.match(roomView, /ytLeaveWarn/, 'Cinema: aviso antes de sair no APK');
assert.match(roomView, /Ficar no Fallou/, 'Cinema: opção de ficar');
assert.match(roomView, /openExternal\(youtubeSearchUrl/, 'Cinema: saída intencional declarada');
assert.doesNotMatch(roomView, /href=\{`https:\/\/www\.youtube\.com\/results/, 'Cinema: sem âncora crua de busca');

/* Banido: apelação sai intencional, copiar sempre disponível */
assert.match(banned, /abre fora do Fallou/, 'banido: saída declarada');
assert.match(banned, /Copiar texto da apelação/, 'banido: reserva de copiar');
assert.match(banned, /copyTextRobust\(appealBody\)/, 'banido: copiar robusto na casca');

/* Download dos meus dados: link blob no documento (casca salva) */
assert.match(exportData, /a\.download = `meus-dados-fallou-/, 'export: nome do arquivo');
assert.doesNotMatch(exportData, /window\.open/, 'export: nunca window.open do blob');

/* Varredura: nenhum escape novo fora da lista intencional */
const allowedOpen = new Set(['src/lib/nativeShell.ts', 'src/components/AdminFeedbackQueue.tsx']);
const allowedBlank = new Set([
  'src/components/BannedScreen.tsx', // apelação WhatsApp (intencional)
  'src/components/RoomView.tsx', // busca YouTube só no navegador; APK avisa antes
]);
const walk = (dir) =>
  readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true }).flatMap((e) => {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === 'assets' ? [] : walk(p);
    return /\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
for (const file of walk('src')) {
  const src = read(file);
  if (/window\.open\(/.test(src)) {
    assert.ok(allowedOpen.has(file), `window.open fora da lista intencional: ${file}`);
  }
  if (/target="_blank"/.test(src)) {
    assert.ok(allowedBlank.has(file), `target=_blank fora da lista intencional: ${file}`);
  }
  assert.doesNotMatch(src, /location\.(assign|replace)\(\s*['"`]https?:\/\/(?!voice-rooms-nine)/, `redirect externo em ${file}`);
}

console.log('escapes-apk: ok');
