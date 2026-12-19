import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const momento = readFileSync('src/components/Momento.tsx', 'utf8');
const social = readFileSync('src/lib/social.ts', 'utf8');
const db = readFileSync('src/lib/db.ts', 'utf8');
const mig = readFileSync('supabase/migrations/078_stories_so_foto.sql', 'utf8');

// Gabriel (2026-12-17): story é só foto, sem vídeo/texto/áudio.
assert.match(momento, /Story é só foto/);
assert.match(momento, /accept=\{destino === 'hoje' \? 'image\/\*'/);
assert.match(momento, /destino === 'diario' && <textarea/, 'texto só no diário');
assert.match(momento, /destino === 'diario' && <span[^>]*Gravar voz/, 'voz só no diário');
assert.doesNotMatch(momento, /storyVideoRef|storyMuted|item\.mediaType === 'video'|item\.mediaType === 'text'/);
assert.match(social, /p\.mediaType === 'image'\s*&& Boolean\(safeStoryPhotoUrl\(p\.imageUrl\)\)/, 'story vivo só com foto de verdade (sem mp4/mp3/svg disfarçado)');
assert.match(social, /const safeUrl = safeStoryPhotoUrl\(mediaUrl\);/, 'createStory barra não-foto antes de persistir');
assert.match(social, /mediaType !== 'image' \|\| !safeUrl/);
assert.match(social, /throw new Error\('Story é só foto\.'\)/);
assert.match(db, /\.eq\('media_type', 'image'\)/);
assert.match(db, /body: '', image_url: storyImageUrl/);
assert.match(db, /storyImageUrl/);
assert.match(mig, /Story é só foto/);
assert.match(mig, /NEW\.media_type is distinct from 'image'/);
assert.match(mig, /NEW\.body := ''/);

// Sem notificação/card de nenhum story: só Seu story + stories reais.
assert.doesNotMatch(momento, /Nenhum story|stories-vazio|Publique foto, vídeo ou texto/);
assert.match(momento, /Seu story/);

// Populares/seguidores/online reais, com rotação diária entre eles.
assert.match(momento, /getFollowerCountsOnCloud\(storyUids\)/);
assert.match(momento, /getPresenceOnCloud\(storyUids\.map\(Number\)/);
assert.match(momento, /PLANET_ONLINE_WINDOW_MS/);
assert.match(momento, /signals\.onlineUids\.has\(g\.uid\) \? 1000 : 0/);
assert.match(momento, /Math\.log10\(followers \+ 1\)/);
assert.match(momento, /storyRotation\(g\.uid\)/);
assert.match(db, /from\('follows'\)\s*\.select\('following_uid'\)\s*\.in\('following_uid', numeric\)/);

console.log('stories-so-foto: ok');
