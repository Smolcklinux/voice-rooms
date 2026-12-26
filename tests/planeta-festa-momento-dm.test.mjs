// Regressão 2026-12-14 (noite): Planeta/Festa/Momento/DM/Chamada honestos.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const db = read('src/lib/db.ts');
const social = read('src/lib/social.ts');
const roomsApi = read('src/lib/roomsApi.ts');
const festa = read('src/components/Festa.tsx');
const planet = read('src/components/Planet.tsx');
const momento = read('src/components/Momento.tsx');
const mensagem = read('src/components/Mensagem.tsx');
const app = read('src/App.tsx');

// --- Online/Festa honestos ---
assert.doesNotMatch(db, /counts\.get\((r|row)\.id\) \?\? 1/, 'dono não conta online para sempre');
assert.match(db, /isFreshRoomPresence/, 'presença recente manda na contagem');
assert.match(db, /ROOM_PRESENCE_FRESH_MS = 10 \* 60 \* 1000/);
assert.match(db, /joined_at: new Date\(\)\.toISOString\(\)/, 'entrar renova joined_at');
assert.match(db, /table: 'room_members' \}, \(\) => onChange\(\)\)/, 'contagem assina room_members');
assert.doesNotMatch(festa, /participants \?\? 1/, 'sala vazia não mostra 1 ouvindo');
assert.match(festa, /Ninguém agora/, 'sala sem gente não aparece ao vivo');
assert.match(festa, /\(filtered\[0\]\.participants \?\? 0\) > 0/, 'destaque só com gente');
assert.match(festa, /subscribeRoomListChanges/, 'Festa confere contagem com tela aberta');
assert.match(festa, /60000/, 'Festa tem conferência rara de presença');
// reset mantém ID e privacidade, texto certo
assert.doesNotMatch(db, /welcome_message: null, is_public: true/, 'reset não torna sala pública');
assert.match(roomsApi, /export async function resetRoom/);
assert.match(festa, /Configurações resetadas\. O ID/, 'toast do reset explica ID mantido');
assert.doesNotMatch(festa, /Sala excluída/, 'reset não finge exclusão');
// busca host/código sem acento + categoria Jogos
assert.match(readFileSync('src/lib/roomListPerf.ts', 'utf8'), /foldRoomSearch\(room\.hostName\)/);
assert.match(readFileSync('src/lib/roomListPerf.ts', 'utf8'), /foldRoomSearch\(room\.code\)/);
assert.match(festa, /normalize\('NFD'\)/, 'busca sem sensibilidade a acento');
assert.doesNotMatch(festa, /key: 'jogos'/, 'Jogos é aba, sem categoria duplicada');

// --- Planeta ---
assert.match(planet, /window\.setInterval\(\(\) => \{\n      if \(!document\.hidden\) void load\(true\);\n    \}, 30000\)/, 'Planeta atualiza aberto');
assert.doesNotMatch(planet, /nearby|Ao redor|requestLocation/, 'sem pedir localização para retornar vazio');
assert.match(db, /sala privada nunca é revelada/, 'sala privada fora do globo');
assert.match(db, /gte\('last_seen_at', since\)/, 'online pelo heartbeat no app');
assert.doesNotMatch(db, /for \(const r of rooms\) uids\.add\(r\.owner_uid\)/, 'dono fora do online automático');
assert.match(planet, /liveRooms = publicRooms\.filter\(\(r\) => \(r\.participants \?\? 0\) > 0\)/, 'matchmaking só sala com gente');
assert.match(planet, /fresh\.isPrivate \|\| \(isOfficialRoom\(fresh\) && !isOfficialRoomOpen\(fresh\)\) \|\| \(fresh\.participants \?\? 0\) === 0/, 'matchmaking confere na hora (porte 101: oficial fechada fora)');
assert.match(planet, /return Math\.min\(82, 30 \+ matches \* 15 \+ petBonus\)/, 'compatibilidade sem inflar (teto 82 do final 88)');
assert.doesNotMatch(planet, /Math\.min\(92,/, 'teto antigo de 92 não volta');
// Contador do chip = resultado ao tocar: mesma base e chip limpa o pet.
assert.match(planet, /quickCounts = useMemo/, 'contador sobre a mesma base do filtro');
assert.match(planet, /onClick=\{\(\) => \{ setQuickFilter\(key\); setPetFilter\(null\); \}\}/, 'chip limpa o pet: contador bate com a lista');
assert.doesNotMatch(planet, /80 \+ Math\.round/, 'compatibilidade não começa em 80');
// busca sem banido e sem oficial falso
assert.match(db, /map\(toCloudContact\)\.filter\(\(c\) => !c\.banned\)/, 'busca sem banido');
assert.match(db, /name: safeDisplayName\(row\.display_name, String\(row\.uid\), 20\)/, 'oficial falso vira Usuário');

// --- Momento ---
assert.match(momento, /postgres_changes/, 'Momento atualiza aberto em tempo real (Casa dos Momentos)');
assert.match(db, /likedByMeIds/, 'curtida vem da nuvem');
assert.match(social, /likeSynced: false/, 'curtida recusada desfaz otimismo');
assert.match(db, /onConflict: 'post_id,uid', ignoreDuplicates: true/, 'curtir de novo não duplica');
assert.match(social, /deleteOwnMoment\(/, 'autor apaga próprio post');
assert.match(social, /deleteOwnMomentComment\(/, 'autor apaga próprio comentário');
assert.match(db, /delete_own_moment/, 'cliente pronto para RPC de exclusão');
assert.match(momento, /Apagar meu momento/);
assert.match(momento, /momentCloudFailureMessage\(post\.cloudErrorKind/, 'falha de nuvem avisa a causa, não diz publicado');
assert.doesNotMatch(momento, /publique de novo/, 'toast nunca manda republicar duplicando');
assert.doesNotMatch(momento, /bumpMomentViews/, 'sem views fictícias no feed');
assert.match(momento, /item\.views/, 'views reais só no próprio story');
assert.match(momento, /visibleCount/, 'paginação de exibição');
assert.match(momento, /Ver mais momentos/);
assert.match(momento, /<Pet size=\{84\} petId=\{profile\.petId\} \/>/, 'vazio do Momento com o pet do usuário');

// --- DM ---
assert.match(social, /status\?: 'sending' \| 'sent' \| 'failed'/);
assert.match(social, /export function retryDm/, 'reenvio de DM falha');
assert.match(mensagem, /aria-label="Enviando"/);
assert.match(mensagem, /Não enviado/);
assert.match(mensagem, /Reenviar/);
assert.match(social, /export function dmPreviewText/, 'sticker sem código cru');
assert.match(mensagem, /dmPreviewText\(m\.text\)/, 'lista usa prévia legível');
assert.match(app, /text: dmPreviewText\(msg\.text\)/, 'toast usa prévia legível');
assert.match(mensagem, /formatThreadTime/, 'horário na lista e na bolha');
assert.match(social, /if \(isDmThreadOpen\(key\)\) return;/, 'não-lidas não ressuscitam com conversa aberta');
assert.match(mensagem, /setOpenDmThread\(thread\.key\)/);
assert.match(app, /isDmThreadOpen\(`dm:\$\{msg\.fromUid\}`\)/, 'toast não avisa conversa aberta');
assert.match(db, /\.order\('created_at', \{ ascending: false \}\)\n      \.limit\(limit\);/, 'DM pega as recentes, não as antigas');
assert.match(mensagem, /<Pet size=\{88\} \/>/, 'vazio de Mensagem com pet');

// --- Sem chamada 1:1 (Gabriel 2026-12-17) ---
assert.doesNotMatch(app + mensagem, /CallOverlay|DmCallButton|Chamada perdida/, 'sem chamada na DM/App');

console.log('planeta-festa-momento-dm: OK');
