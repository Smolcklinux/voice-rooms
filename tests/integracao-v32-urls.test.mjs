// Integração V32 (2026-12-16): safeImageUrl (já amarrado à cloud do
// app no lote 1) aplicado nas URLs cruas restantes de UserProfile,
// AdminPanel e db.ts — exibição, leitura e escrita. Foto legítima do
// Google continua; preset de sala vira valor canônico, nunca string
// crua do banco. Comportamental via esbuild + fiação dos 3 arquivos.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('..', import.meta.url).pathname;
const read = (p) => readFileSync(join(root, p), 'utf8');

const tmp = mkdtempSync(join(tmpdir(), 'v32-'));
let m;
try {
  const entry = join(root, 'v32-entry.tmp.ts');
  writeFileSync(entry, `
export { safeImageUrl, safeAudioUrl } from './src/lib/wireGuard.ts';
export { wallpaperStyle } from './src/lib/wallpapers.ts';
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
  process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));
}

// Legítimas continuam: cloud do app e foto do Google.
const cloud = 'https://res.cloudinary.com/dz6aer3tp';
assert.ok(m.safeImageUrl(`${cloud}/image/upload/v1/fallou/foto.jpg`));
assert.ok(m.safeImageUrl('https://lh3.googleusercontent.com/a/foto=s96-c'), 'Google legítimo fica');
// Rastreio/forja cai: terceiro, outra cloud, fetch, svg, http.
assert.equal(m.safeImageUrl('https://rastreador.exemplo/pixel.gif?uid=1'), undefined);
assert.equal(m.safeImageUrl('https://res.cloudinary.com/outracloud/image/upload/v1/foto.jpg'), undefined);
assert.equal(m.safeImageUrl(`${cloud}/image/fetch/https://exemplo.com/foto.jpg`), undefined);
assert.equal(m.safeImageUrl(`${cloud}/image/upload/v1/fallou/foto.svg`), undefined);
assert.equal(m.safeImageUrl('https://lh3.googleusercontent.com/a/foto.svg'), undefined);
assert.equal(m.safeImageUrl('http://lh3.googleusercontent.com/a/foto.jpg'), undefined);

// Preset de sala: conhecido vira gradiente do app; inventado/rastreio, nada.
assert.match(m.wallpaperStyle('preset:violeta').backgroundImage, /linear-gradient/);
assert.equal(m.wallpaperStyle('preset:violeta-https://rastreador.exemplo/x.jpg'), undefined);
assert.equal(m.wallpaperStyle('https://rastreador.exemplo/capa.jpg'), undefined);
assert.match(m.wallpaperStyle(`${cloud}/image/upload/v1/fallou/capa.jpg`).backgroundImage, /url\(/);

/* ---------- fiação: nenhuma URL crua nos 3 arquivos ---------- */
const profile = read('src/components/UserProfile.tsx');
assert.match(profile, /import \{ safeImageUrl \} from '\.\.\/lib\/wireGuard';/);
assert.ok(!/src=\{(cover|c)\}/.test(profile), 'capa do perfil sem src cru');
assert.ok(!/src=\{m\.imageUrl\}/.test(profile), 'momento do perfil sem src cru');
assert.ok(!/imageUrl=\{person\.avatarUrl\}/.test(profile), 'avatar do perfil filtrado');
assert.ok(!/avatarUrl: person\.avatarUrl/.test(profile), 'chamada sem avatar cru');
assert.ok(!/coverUrl=\{room\.coverUrl\}/.test(profile), 'capa da sala filtrada na chamada');
assert.match(profile, /const safeCover = safeImageUrl\(result\.url\);/, 'upload de capa conferido');
assert.match(profile, /const safeAvatar = safeImageUrl\(url\);/, 'foto existente conferida');

const panel = read('src/components/AdminPanel.tsx');
assert.match(panel, /import \{ safeImageUrl \} from '\.\.\/lib\/wireGuard';/);
assert.ok(!/imageUrl=\{(c|u|slot|target\?*)\.avatarUrl\}/.test(panel), 'avatares do painel filtrados');
assert.ok(!/src=\{url\}/.test(panel), 'capas do alvo sem src cru');
assert.ok(!/src=\{post\.imageUrl\}/.test(panel), 'momento do painel sem src cru');
assert.ok(!/avatarUrl: slot\.avatarUrl/.test(panel), 'slot sem avatar cru');

const db = read('src/lib/db.ts');
assert.match(db, /function safeCoverPhotos\(/, 'helper de capas');
assert.match(db, /function safeRoomCoverUrl\(/, 'helper de capa da sala');
assert.match(db, /wallpaperPresetValue\(preset\.id\)/, 'preset canônico, não string crua');
assert.ok(!/avatarUrl: row\.avatar_url \?\?/.test(db), 'leitura de avatar filtrada');
assert.ok(!/coverPhotos: arr\(row\.cover_photos\)/.test(db), 'capas do dono filtradas');
assert.ok(!/visitorAvatarUrl: r\.visitor_avatar_url \?\?/.test(db), 'visitante filtrado');
assert.ok(!/cover_url: room\.coverUrl/.test(db), 'escrita de capa da sala filtrada');
assert.ok(!/fields\.avatar_url = input\.avatarUrl/.test(db), 'ensureProfile sem avatar cru');
assert.ok(!/extraFields\.cover_photos = (input|profile)\.coverPhotos/.test(db), 'capas sem escrita crua');
assert.ok(!/avatar_url: photoWriteBlocked \? null : \(profile\.avatarUrl/.test(db), 'sync sem avatar cru');
assert.ok(!/saved !== \(profile\.avatarUrl/.test(db), 'conferência contra valor seguro');
assert.ok(!/image_url: imageUrl/.test(db), 'momento/story sem mídia crua');
// mediaUrl do payload só existe depois do dispatch único por tipo
// em safeMomentMediaUrl (wireGuard): image=foto estrita,
// video=vídeo, audio=voz, text/default=sem mídia (undefined) —
// sem fallback entre gates. db.ts importa e grava só o retorno
// desse dispatch, nunca o imageUrl cru.
const wireGuard = read('src/lib/wireGuard.ts');
assert.match(wireGuard, /export function safeMomentMediaUrl\(\s*raw: unknown,\s*mediaType: 'image' \| 'video' \| 'audio' \| 'text' \| undefined,\s*\): string \| undefined \{\s*switch \(mediaType\) \{\s*case 'image': return safeStoryPhotoUrl\(raw\);\s*case 'video': return safeVideoUrl\(raw\);\s*case 'audio': return safeAudioUrl\(raw\);\s*default: return undefined;\s*\}\s*\}/,
  'dispatch safeMomentMediaUrl: image=foto, video=vídeo, audio=voz, text/default=sem mídia');
assert.match(db, /import \{[^}]*\bsafeMomentMediaUrl\b[^}]*\} from '\.\/wireGuard';/,
  'db.ts importa safeMomentMediaUrl do wireGuard');
assert.match(db, /const mediaUrl = safeMomentMediaUrl\(imageUrl, mediaType\);[\s\S]{0,1500}?image_url: mediaUrl \?\? null,\s*media_url: mediaUrl \?\? null,/,
  'payload do Momento nasce do dispatch por tipo');
assert.ok(!/\(author\.avatarUrl \?\? null\)/.test(db), 'autor sem avatar cru');
assert.ok(!/\(visitorAvatarUrl \?\? null\)/.test(db), 'visita sem avatar cru');
assert.match(db, /body: '', image_url: storyImageUrl/, 'story só foto com URL segura');

console.log('integracao-v32-urls: ok');
