import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const planet = readFileSync('src/components/Planet.tsx', 'utf8');
const momento = readFileSync('src/components/Momento.tsx', 'utf8');
const mensagem = readFileSync('src/components/Mensagem.tsx', 'utf8');
const social = readFileSync('src/lib/social.ts', 'utf8');
const db = readFileSync('src/lib/db.ts', 'utf8');
const mig = readFileSync('supabase/migrations/059_stories_24h.sql', 'utf8');

// Planeta: uma base só, contadores = resultado do chip, vazio explicado.
assert.match(planet, /export function planetBase/);
assert.match(planet, /export function applyPlanetFilters/);
assert.match(planet, /quickCounts\[key\]/, 'contador do chip vem do mesmo filtro');
assert.doesNotMatch(planet, /samePetCount/, 'contador antigo que não batia saiu');
assert.match(planet, /Limpar filtros e ver todos/);
assert.match(planet, /pessoas passam nesse filtro/);
assert.match(planet, /\['masculino', 'Homem'/);
assert.match(planet, /Nenhum novato está com o app aberto agora/);

// Stories: fileira, visualizador, publicar, 24h, quem viu.
assert.match(momento, /StoriesRow/);
assert.match(momento, /Só hoje/, 'linguagem do Diário do Pet (Casa dos Momentos)');
assert.match(momento, /conic-gradient/, 'anel do universo do pet');
assert.match(momento, /StoryViewer/);
assert.match(momento, /Story anterior/);
assert.match(momento, /Próximo story/);
assert.match(momento, /setPaused\(true\)/, 'segurar pausa');
assert.match(momento, /capture="environment"/, 'câmera');
assert.match(momento, /uploadVideoDetailed/);
assert.match(momento, /uploadAudioDetailed/);
assert.match(social, /STORY_TTL_MS = 24 \* 60 \* 60 \* 1000/);
assert.match(social, /p\.kind !== 'story'/, 'story fora do feed de Momentos');
assert.match(db, /listStoriesOnCloud/);
assert.match(db, /markStoryViewOnCloud/);
assert.match(mig, /kind in \('moment', 'story'\)/);
assert.match(mig, /create table if not exists public\.story_views/);
assert.match(momento, /authorPetId/, 'pet do autor no card');
assert.match(momento, /authorFrameId/, 'moldura do autor no card');

// DM: separador de dia, ticks honestos, não lidas em destaque.
assert.match(mensagem, /function dayLabel/);
assert.match(mensagem, /aria-label="Lido"/);
assert.match(mensagem, /aria-label="Enviado"/);
assert.match(db, /read_at/, 'lido vem do read_at real');
assert.match(social, /readAt\?: number/);
assert.match(mensagem, /bg-neonemerald/, 'não lidas em destaque');

console.log('planeta filtros + stories + dm ok');
