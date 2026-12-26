// Cinema catálogo + cortininha + sincronia imediata (Gabriel 2026-12-22).
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
const room = read('src/components/RoomView.tsx');
const player = read('src/components/CinemaPlayer.tsx');
const sheet = read('src/components/CinemaCatalogSheet.tsx');
const catalog = read('src/lib/cinemaCatalog.ts');
const api = read('api/youtube-search.ts');
const logic = read('src/lib/pkCinema.ts');
const css = read('src/index.css');
const vercel = read('vercel.json');

// Catálogo dentro do app: tocar no filme, sem copiar link
assert.match(sheet, /Escolher o filme/, 'título simples');
assert.match(sheet, /Assistir agora/, 'botão assistir agora');
assert.match(sheet, /Assistir depois/, 'botão assistir depois (fila)');
assert.match(sheet, /Filmes antigos|CINEMA_CATEGORIES/, 'categorias prontas');
assert.match(sheet, /min-h-14/, 'alvos grandes idosos');
assert.match(sheet, /Já tenho o link do vídeo/, 'link continua opção secundária');
assert.match(sheet, /Trocar o filme que está passando/, 'confirma troca');
assert.doesNotMatch(sheet, /youtube\.com\/results/, 'não manda sair para buscar');
assert.match(room, /CinemaCatalogSheet/, 'folha ligada na sala');
assert.match(room, /queueCinemaVideo/, 'fila com nome real');
assert.match(room, /playCinemaVideo/, 'tocar para todos');

// API oficial, chave só servidor, incorporável, cache/quota
assert.match(api, /youtube\/v3\/search/, 'Data API oficial');
assert.match(api, /videoEmbeddable/, 'só incorporável');
assert.match(api, /videoSyndicated/, 'toca fora do youtube.com');
assert.match(api, /YOUTUBE_API_KEY/, 'chave servidor');
assert.match(api, /youtube_not_configured/, 'sem chave erro honesto');
assert.match(api, /CACHE_CATEGORY_MS = 6/, 'cache protege quota');
assert.match(api, /requireActor/, 'sessão exigida');
assert.doesNotMatch(catalog + sheet, /YOUTUBE_API_KEY|googleapis\.com/, 'chave nunca no cliente');
assert.match(vercel, /i\.ytimg\.com/, 'CSP permite miniatura');

// Cortininha abre e some sem segurar o filme
assert.match(player, /cinema-curtain/, 'cortininha no player');
assert.match(player, /pointer-events-none absolute inset-0 z-\[5\]/, 'não bloqueia toque/filme');
assert.match(css, /cinema-curtain-open-left/, 'abre para os lados');
assert.match(css, /prefers-reduced-motion: reduce\)\{\s*\n\s*\.cinema-curtain\{display:none\}/, 'movimento reduzido sem cortina');

// Sincronia: dono mexe, todos refletem na hora; entra tarde no tempo certo
assert.match(player, /appliedRef/, 'estado novo aplicado já');
assert.match(player, /Math\.abs\(info\.currentTime - expected\) > 1\.2/, 'seek imediato do dono');
assert.match(player, /expectedCinemaPosition\(s, Date\.now\(\)\)/, 'start no tempo esperado');
assert.match(logic, /cinemaSeekTarget/, 'avançar/voltar preso ao fim');
assert.match(logic, /durationSec - 2/, 'não pula o fim');
assert.match(room, /cinemaSeekTarget\(cinemaRef\.current \?\? cinema, -10/, 'voltar 10s para todos');
assert.match(room, /cinemaSeekTarget\(cinemaRef\.current \?\? cinema, 10/, 'avançar 10s para todos');
assert.match(room, /Voltar 10 segundos para todos/, 'rótulo claro voltar');
assert.match(room, /Avançar 10 segundos para todos/, 'rótulo claro avançar');
console.log('cinema-catalogo: OK');
