// Sala final 96/100 (Gabriel, 30/12): coração no meio do topo ->
// "+ Membro" no mesmo lugar -> some (membro); engrenagem no cantinho
// extremo com pontinhos por dentro; plateia só fotinhas +N sem texto;
// online/membros à direita clicáveis; poltroninhas sem +; cadeiras
// 1-8 mesmo tamanho com selinho; sem Sair/Cinema/foguinho no topo;
// fileira Jogos·Cinema·DM·PK·Descer e cartão Conversar/Falando/
// Emoji/Presente. Taxa de membro não definida: sem cobrança falsa.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ROOM_MEMBER_FEE,
  audienceStrip,
  memberFeeGate,
  roomHeartState,
  seatDisplayNumber,
} from '../src/lib/roomFinal.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const room = read('src/components/RoomView.tsx');
const seatSheet = read('src/components/SeatSheet.tsx');

/* lógica pura: 3 estados do coração */
assert.equal(roomHeartState({ isOwner: false, liked: false }), 'antes');
assert.equal(roomHeartState({ isOwner: false, liked: true }), 'curtiu');
assert.equal(roomHeartState({ isOwner: true, liked: false }), 'membro');
assert.equal(roomHeartState({ isOwner: true, liked: true }), 'membro');
assert.equal(roomHeartState({ isOwner: false, liked: true, paidMember: true }), 'membro');

/* taxa não inventada: não cobra, não concede membresia */
assert.equal(ROOM_MEMBER_FEE, null);
assert.deepEqual(memberFeeGate(), { feeDefined: false, canCharge: false, grantsMembership: false });

/* faixa de quem assiste: 5 fotinhas + resto */
assert.deepEqual(audienceStrip([1, 2, 3]), { visible: [1, 2, 3], overflow: 0 });
assert.deepEqual(audienceStrip([1, 2, 3, 4, 5, 6, 7, 8]), { visible: [1, 2, 3, 4, 5], overflow: 3 });
assert.deepEqual(audienceStrip([]), { visible: [], overflow: 0 });

/* numeração exibida: dono = 1 ... oitava = 8 */
assert.equal(seatDisplayNumber(0), 1);
assert.equal(seatDisplayNumber(7), 8);

/* topo: sem Sair/Cinema/foguinho; coração no meio; pontinhos dentro,
   engrenagem no cantinho extremo (ordem no código = ordem na tela) */
const header = room.slice(room.indexOf('<header'), room.indexOf('</header>'));
assert.doesNotMatch(header, /room-leave-btn|>Sair</, 'sem botão Sair no topo');
assert.doesNotMatch(header, /flame|Calor da sala/, 'sem foguinho no topo');
assert.doesNotMatch(header, /toggleCinema|>Cinema</, 'sem Cinema no topo');
assert.match(header, /room-heart-slot/, 'coração no meio do topo');
assert.match(header, /room-heart-btn[\s\S]*?Curtir/, 'estado antes: coração + Curtir');
assert.match(header, /room-member-btn[\s\S]*?\+ Membro/, 'estado curtiu: + Membro no lugar');
assert.ok(header.indexOf('room-kebab-btn') < header.indexOf('room-gear-btn'),
  'pontinhos por dentro, engrenagem no cantinho extremo');
assert.match(header, /ID da sala: \{roomState\.code\}/, 'ID certinho');
assert.match(header, /room-copy-id-btn/, 'toque no ID copia');
assert.match(header, /roomHeartState\(\{ isOwner: isRoomOwner, liked: following \}\)/,
  'estado vem da lógica pura (dono = meio vazio)');

/* folha do + Membro: honesta, sem cobrança falsa, descurtir preservado */
assert.match(room, /ainda não foi definida/, 'taxa não definida dita na folha');
assert.match(room, /nada será cobrado agora/, 'sem cobrança falsa');
assert.match(room, /ainda não virou membro pago/, 'não concede membresia');
assert.match(room, /Deixar de curtir/, 'descurtir continua acessível');
assert.doesNotMatch(room, /Você agora é membro desta sala/, 'curtir não finge membresia paga');
assert.match(room, /Você curtiu esta sala/, 'toast honesto ao curtir');

/* cadeiras 1-8: grade 4 colunas, mesmo tamanho, poltroninha sem +,
   selinho de número, rótulo único Sentar */
assert.match(room, /grid-cols-4 gap-x-1 gap-y-7/, 'grade 4 colunas (1-8 em 2 fileiras)');
assert.doesNotMatch(room, /col-span-8 mx-auto flex w-\[88px\]/, 'dono sem cadeira gigante');
assert.match(room, /name="armchair" size=\{34\}/, 'poltroninha na cadeira livre');
assert.doesNotMatch(room, /name=\{locked \? 'lock' : 'plus'\}/, 'sem + no meio da cadeira livre');
assert.ok((room.match(/seatDisplayNumber\(seat\)/g) || []).length >= 4, 'selinho/aria 1..N');
assert.match(room, /seat === 0 \? 'Dono' : locked \? 'Trancada' : 'Sentar'/, 'rótulo único Sentar');
assert.match(seatSheet, /Cadeira Nº\{seatDisplayNumber\(seat\)\}/, 'folha da cadeira numera igual');

/* plateia: só fotinhas +N, sem texto; online/membros à direita */
assert.doesNotMatch(room, /Plateia •|ouvintes|Plateia vazia/, 'faixa sem texto de plateia');
assert.match(room, /room-audience-strip/, 'faixa presente');
assert.match(room, /audienceStrip\(audienceShown, 5\)/, '5 fotinhas + resto');
assert.match(room, /room-audience-overflow[\s\S]*?\+\{strip\.overflow\}/, 'chip +N clicável');
assert.match(room, /setAudienceTab\('online'\); setShowAudience\(true\)/, 'online clicável');
assert.match(room, /setAudienceTab\('membros'\); setShowAudience\(true\)/, 'membros clicável');
assert.match(room, /ring-amber-400\/70/, 'membros dourado');

/* Versão 3 lapidada: botão Atividades ícone+rótulo visível dentro
   da barra principal (um toque abre Jogos/Cinema/PK na gaveta,
   sem Subir na linha de atividades), micro-pílula ao vivo, barra
   flutuante Conversar · mic ciano com legenda dinâmica
   Subir/Mutado/Falando · Emoji · Presente dourado, p-3=12px.
   Correção 30/12 (ref. 98142): Conversar/Atividades/Emoji/
   Presente h-12 na mesma linha de centro, mic 60px elevado
   com legenda em pílula absoluta (não empurra o botão),
   Atividades ícone+rótulo centrados, presente roxo Gemini 80%. */
const drawer = room.slice(room.indexOf('room-activity-drawer'), room.indexOf('room-bottom-bar'));
for (const label of ['Jogos', 'Cinema', 'DM', 'PK']) {
  assert.ok(drawer.includes(label), `gaveta ${label}`);
}
assert.match(room, /room-go-down[\s\S]{0,200}>Descer</, 'Descer visível no palco');
assert.ok(!drawer.includes('>Subir<') && !drawer.includes('room-go-up'), 'sem Subir na linha de atividades');
assert.match(room, /room-activity-live-pill[\s\S]{0,700}Cinema • Ao vivo/, 'micro-pílula Cinema ao vivo');
const bottom = room.slice(room.indexOf('room-bottom-bar') - 220, room.indexOf('modal recarga'));
assert.match(bottom, /placeholder="Conversar…"/, 'Conversar… separado');
assert.match(bottom, /backdrop-blur-xl/, 'blur flutuante');
assert.match(bottom, /p-3/, 'padding interno 12px');
assert.match(bottom, /shadow-\[0_0_26px_rgba\(6,182,212,0\.45\)\][\s\S]{0,200}icons-barra\/microfone\.webp/, 'mic Gemini elevado com sombra ciano suave');
assert.match(bottom, /room-activity-drawer-btn[\s\S]{0,500}Atividades/, 'Atividades rotulado na barra principal');
assert.ok(bottom.indexOf('placeholder="Conversar…"') < bottom.indexOf('room-activity-drawer-btn'), 'ordem da referencia: Conversar, Atividades, mic, emoji, presente');
assert.match(bottom, /room-mic-legend[\s\S]{0,300}onStage \? \(micOn \? 'Falando' : 'Mutado'\) : 'Subir'/, 'legenda dinâmica Subir/Mutado/Falando');
assert.ok(!bottom.includes('>Emoji<') && !bottom.includes('>Presente<'), 'emoji/presente só ícone');
assert.match(bottom, /icons-barra\/presente\.webp[\s\S]{0,80}opacity-80/, 'presente roxo Gemini 80%');
assert.match(bottom, /icons-barra\/microfone\.webp[\s\S]{0,80}opacity-80/, 'mic Gemini 80%');
assert.doesNotMatch(bottom.slice(bottom.indexOf('placeholder="Conversar…"')-200,bottom.indexOf('placeholder="Conversar…"')), /Icon name="chat"/, 'campo Conversar sem icone');
assert.match(bottom, /icons-barra\/emoji\.webp[\s\S]{0,80}opacity-80/, 'emoji Gemini 80%');
assert.match(bottom, /icons-barra\/atividades\.webp[\s\S]{0,80}opacity-80/, 'atividades Gemini 80%');
assert.match(bottom, /flex h-12 min-w-0 flex-1 items-center/, 'Conversar h-12');
assert.match(bottom, /relative flex h-12 w-14 shrink-0 flex-col items-center justify-center/, 'Atividades h-12 centrada');
assert.match(bottom, /translate-y-\[1px\] flex-col items-center gap-\[1px\]/, 'Atividades ícone+rótulo centrados opticamente');
assert.match(bottom, /relative h-12 w-\[60px\] shrink-0/, 'slot do mic h-12 (não empurra a barra)');
assert.match(bottom, /absolute left-0 top-0 flex h-\[60px\] w-\[60px\] -translate-y-\[14px\]/, 'mic 60px elevado limpo');
assert.match(bottom, /room-mic-legend[\s\S]{0,120}absolute left-1\/2 top-\[40px\]/, 'legenda pílula absoluta sobreposta');
assert.match(bottom, /flex h-12 w-12 shrink-0 items-center justify-center rounded-full active:scale-95/, 'Emoji/presente h-12 na mesma linha');

/* nada some: sair no menu, baú no menu, calor/nível no rank do menu */
assert.match(room, /room-kebab-leave/, 'sair continua no menu de pontinhos');
assert.match(room, /room-kebab-bau/, 'baú continua acessível no menu');
assert.match(room, /Nível da sala Lv\./, 'nível preservado na dica do rank');

/* referencia visual Gabriel 30/12 (98142): gradiente roxo/ciano,
   Curtir pilula rosa, cadeiras card, contadores horizontais,
   chat card, pilula Cinema centrada acima da barra */
assert.match(room, /linear-gradient\(115deg, #4a3566[\s\S]{0,160}#14665f/, 'fundo gradiente roxo para ciano');
assert.match(room, /bg-hotrose\/25[\s\S]{0,600}>Curtir</, 'Curtir pilula rosa no topo');
assert.match(room, /bg-black\/45 shadow-\[0_18px_44px[\s\S]{0,120}backdrop-blur-md ring-white\/10/, 'card das cadeiras dark translucido');
assert.match(room, /border-white\/35 bg-transparent/, 'cadeira livre tracejado claro');
assert.match(room, /\{peers\.length\} online/, 'contador online horizontal');
assert.match(room, /\} membros/, 'contador membros horizontal');
assert.match(room, /rounded-\[24px\] bg-black\/45 px-4[\s\S]{0,200}Chat da sala/, 'chat em card dark');
assert.match(room, /justify-center gap-2[\s\S]{0,900}Cinema • Ao vivo/, 'pilula Cinema centrada acima da barra');

console.log('sala-final-96-3012: ok');
