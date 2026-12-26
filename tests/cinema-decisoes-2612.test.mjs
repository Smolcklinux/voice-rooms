// Cinema reaplicado + decisões Gabriel 2026-12-25/26.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => readFileSync(p, 'utf8');
const room = read('src/components/RoomView.tsx');
const css = read('src/index.css');
const api = read('api/youtube-search.ts');
const momento = read('src/components/Momento.tsx');
const social = read('src/lib/social.ts');
const emoji = read('src/components/RoomEmojiSheet.tsx');
const ludo = read('src/lib/ludoEngine.ts');
const roomLudo = read('src/components/RoomLudo.tsx');
const mig = read('supabase/migrations/106_domino_bot_nao_joga_sozinho.sql');
const migFinger = read('supabase/migrations/106_fingerprint_somente_leitura.sql');

// Salas oficiais preservadas no Cinema
assert.match(room, /officialGate\('cinema', null, \{ enabled: true, videoId: video\.videoId, playing: true \}\)/);
assert.match(room, /officialGate\('cinema', null, \{ enabled: false \}\)/);
assert.match(room, /CinemaCatalogSheet/);
// Sem chave: 503 honesto + link continua na folha
assert.match(api, /res\.status\(503\)[\s\S]*youtube_not_configured/);
assert.doesNotMatch(read('src/components/CinemaCatalogSheet.tsx') + read('src/lib/cinemaCatalog.ts'), /YOUTUBE_API_KEY/);
// Cortina sem dourado/laranja: violeta/ciano
const curtain = css.slice(css.indexOf('.cinema-curtain-left,.cinema-curtain-right'));
assert.doesNotMatch(curtain, /#f59e0b/);
assert.match(curtain, /#22d3ee/); assert.match(curtain, /#8b5cf6/);
// Momentos diário só foto
assert.match(momento, /Momentos é só foto/);
assert.doesNotMatch(momento, /accept="image\/jpeg,image\/png,image\/webp"[^>]*video/);
assert.doesNotMatch(momento, /Gravar voz para publicar/);
assert.match(momento, /inferMediaType\(p\) === 'image'/);
assert.match(social, /momento-so-foto/);
// Dominó bot sozinho espera no servidor (106; 105 = expulsar/cooldown)
assert.match(mig, /bot NUNCA joga sozinho/);
assert.match(mig, /106 — Dominó/);
assert.match(mig, /botControlled/);
assert.match(migFinger, /SOMENTE LEITURA/);
assert.doesNotMatch(migFinger, /^\s*(insert|update|delete|alter|drop|create)\b/im, 'fingerprint 106 nao escreve');
assert.match(mig, /turnEndsAt.*v_now \+ 30000/);
// Ludo emoji acima popup (z55) + vitória dupla
assert.match(emoji, /z-\[70\]/);
assert.match(ludo, /Dupla vencedora do Ludo/);
assert.match(roomLudo, /Dupla venceu/);
console.log('cinema-decisoes-2612: OK');
