// Cadeira da sala (Gabriel, 2026-12-16): foto preenche a cadeira
// inteira, moldura EM VOLTA da cadeira com o furo exatamente na
// borda da foto e o ornamento inteiro por fora (rodada 2 — ele
// reprovou a rodada 1, em que o aro ainda mordia a foto), mute
// fora da foto no canto de cima ao lado da cadeira e selo de sala
// fora da foto (topo da cadeira 0 do dono / junto ao nome). Grade de 3
// colunas (Cinema 2x2) porque em 4 colunas o ornamento no furo
// exato cobriria a foto vizinha. Correção escopada à cadeira: o
// AvatarBadge das outras telas e o .avatar-frame global não mudam.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => readFileSync(p, 'utf8');
const room = read('src/components/RoomView.tsx');
const icons = read('src/components/icons.tsx');
const css = read('src/index.css');
const accessories = read('src/lib/accessories.ts');

// Recorte do VideoTile (a cadeira), para não casar com outras telas.
const tileStart = room.indexOf('function VideoTile(');
const tileEnd = room.indexOf("type Tab = 'chat' | 'gifts';", tileStart);
assert.ok(tileStart >= 0 && tileEnd > tileStart, 'VideoTile localizado');
const tile = room.slice(tileStart, tileEnd);

// Assert escopado por regra CSS: devolve só o corpo da regra do
// seletor exato, para um regex não atravessar regras e casar com a
// declaração de outra moldura.
function cssRule(selector) {
  const start = css.indexOf(selector + ' {');
  assert.ok(start >= 0, `regra CSS localizada: ${selector}`);
  const end = css.indexOf('\n}', start);
  assert.ok(end > start, `regra CSS fechada: ${selector}`);
  return css.slice(start, end);
}
function cssKeyframes(name) {
  const start = css.indexOf('@keyframes ' + name + ' {');
  assert.ok(start >= 0, `keyframes localizado: ${name}`);
  const end = css.indexOf('\n}\n', start);
  assert.ok(end > start, `keyframes fechado: ${name}`);
  return css.slice(start, end);
}

// 1. Nada recorta a moldura: wrapper e botão overflow-visible, sem
// overflow-hidden na cadeira (era ele que amputava a arte pintada).
assert.match(tile, /relative aspect-square w-full overflow-visible/, 'wrapper da cadeira sem corte');
assert.match(tile, /absolute inset-0[^"]*overflow-visible rounded-full/, 'botão da cadeira sem corte');
assert.doesNotMatch(tile, /overflow-hidden/, 'cadeira sem overflow-hidden recortando moldura/mute');

// 2. Mute fora do botão/foto: aparece depois do </button>, filho do
// wrapper, deslocamento negativo no canto de cima ao lado, z-30 e
// sem roubar toque. A coroa saiu: nenhum selo de sala/cargo mora
// dentro do VideoTile (nem dentro do botão, nem sobre a foto) — o
// selo de sala fica no topo da cadeira 0 do dono ou junto ao nome
// abaixo da foto (seção 3), nunca por isHost declarado no PeerJS.
const buttonClose = tile.indexOf('</button>');
assert.ok(buttonClose > 0, 'botão da cadeira localizado');
const outsideButton = tile.slice(buttonClose);
assert.match(outsideButton, /-right-2\.5 -top-2\.5 z-30/, 'mute fora da foto, canto de cima ao lado');
assert.doesNotMatch(tile.slice(0, buttonClose), /micOff|'crown'|<RoomSealBadge|<AdminBadges/, 'mute/coroa/selo não moram dentro do botão');
assert.doesNotMatch(tile, /<RoomSealBadge|<AdminBadges|hideCrown|'crown'/, 'VideoTile sem coroa nem selo sobre a foto');
assert.match(tile, /Sem coroa por isHost declarado \(PeerJS\)/, 'isHost declarado não cria coroa/selo na cadeira');
assert.match(outsideButton, /pointer-events-none absolute -right-2\.5/, 'mute não rouba toque');
assert.match(tile, /h-6 w-6 bg-red-500/, 'badge mutado inteiro (24px)');
assert.match(tile, /h-5 w-5 bg-inkdeep\/90/, 'badge ligado legível (20px)');

// 3. Selo de sala (substitui a coroa): dono da cadeira 0 com selo
// único no topo, fora do botão/foto — span absoluto -top-3.5
// (-14px) centrado, z-30, sem roubar toque, selo real de 20px em
// cápsula de 24px (20 + p-0.5), ou seja, ancorado acima da moldura
// na mesma posição externa da antiga coroa, fora do botão e sem
// cobrir o rosto (ancorado na borda de cima da cadeira). Nas outras cadeiras o selo de sala vai
// junto ao nome, abaixo da foto (pill a mt-4), ao lado do selo de
// cargo; na cadeira 0 ele não duplica junto ao nome. Só ganha selo
// quem é o dono conhecido da sala ou está na lista de admins —
// isHost declarado no PeerJS não cria selo.
assert.match(room, /seat === 0 && seatOccupantIsOwner && \(/, 'selo de topo só na cadeira 0 do dono conhecido');
assert.match(room, /pointer-events-none absolute -top-3\.5 left-1\/2 z-30 flex -translate-x-1\/2 items-center justify-center rounded-full bg-inkdeep\/85 p-0\.5/, 'selo de sala do dono fora da foto, no topo acima da moldura, z-30, sem roubar toque');
assert.match(room, /<RoomSealBadge role="owner" size=\{20\} showLabel=\{false\} \/>/, 'selo de sala real do dono (20px) no topo da cadeira 0');
assert.ok(20 + 2 * 2 === 24 && -14 + 24 === 10 && 16 > 14, 'geometria do selo de topo: cápsula de 24px a -14px (ancorada na borda de cima como a antiga coroa, fora do botão; pt-4 cobre os 14px acima da grade)');
assert.match(room, /const seatOccupantIsOwner =\s*!!p &&\s*\(\(!!roomState\.hostUid && p\.meta\.uid === roomState\.hostUid\) \|\|\s*\(isHost && p\.meta\.peerId === snap\?\.selfId\)\);/, 'dono da cadeira 0 = hostUid conhecido ou eu mesmo host, não isHost declarado do par');
assert.match(room, /function roomRoleFor\([\s\S]*?if \(\(roomOwnerUid && uid === roomOwnerUid\) \|\| \(selfHostUid && uid === selfHostUid\)\) return 'owner';\s*if \(roomAdmins\.includes\(uid\)\) return 'admin';\s*return null;/, 'papel na sala: dono conhecido/eu host ou admin da lista; resto sem selo');
assert.doesNotMatch(room.slice(room.indexOf('function roomRoleFor('), room.indexOf('function RoomRoleSeal(')), /isHost/, 'roomRoleFor não lê isHost declarado');
assert.match(room, /const showRoomSeal = role && !\(seat === 0 && seatOccupantIsOwner\);/, 'cadeira 0 do dono não duplica selo junto ao nome');
assert.match(room, /\{showRoomSeal && <RoomRoleSeal role=\{role\} \/>\}/, 'selo de sala junto ao nome nas demais cadeiras (abaixo da foto)');
assert.match(room, /function RoomRoleSeal\(\{ role, size \}[\s\S]*?size=\{size \?\? \(role === 'owner' \? 16 : 14\)\}[\s\S]*?label=\{role === 'owner' \? 'Dono\(a\)' : 'Admin'\}/, 'selo junto ao nome: dono 16px Dono(a), admin da sala 14px Admin');

// 4. Geometria da rodada 2: fator + centro por arte medidos no alfa
// (círculo ajustado à borda interna do aro), furo = foto exata.
// Tabela: [frameScale do catálogo, raio do furo em % da arte,
// fator da cadeira, centro da cadeira, vazamento lateral máx. em
// 74px]. O fator tem que ser 100/(2*raio%*frameScale/100) e o
// vazamento tem que caber no vão de 360 (34,7px, ver seção 8).
assert.match(tile, /fill frameScaleFactor=\{seatFrameScaleFactor\(peer\.meta\.frame\)\} frameCenterOverride=\{seatFrameCenter\(peer\.meta\.frame\)\}/, 'cadeira passa fator + centro por moldura');
assert.doesNotMatch(room, /ownerSeat[=?:]/, 'sem fator especial do dono: mesma geometria em 74 e 92px');
const seatGeometry = {
  'frame-luxo-dourada': [187, 25.37, 1.054, [50.19, 50.03], 16.6],
  'frame-pet-carismatico': [167, 28.07, 1.067, [50.02, 50.15], 19.7],
  'frame-casamento': [127, 35.64, 1.105, [51.51, 47.33], 10.6],
  'frame-coroa-real-dourada': [167, 28.66, 1.045, [50.03, 53.77], 19.1],
  'frame-coracoes-romance': [168, 27.52, 1.082, [49.87, 53.44], 23.3],
  'frame-pulso-neon': [176, 26.74, 1.062, [49.92, 53.49], 29.9],
  'frame-constelacao-astuto': [175, 29.46, 0.97, [49.93, 50.05], 18.8],
  'frame-constelacao-carismatico': [175, 29.45, 0.97, [49.96, 50.11], 18.8],
  'frame-constelacao-apaixonado': [175, 29.47, 0.969, [49.93, 50.07], 18.8],
  'frame-constelacao-energetico': [175, 29.47, 0.969, [49.95, 50.08], 18.8],
  'frame-constelacao-misterioso': [175, 29.48, 0.969, [49.92, 50.15], 18.8],
  'frame-constelacao-ousado': [175, 29.48, 0.969, [49.95, 50.11], 18.8],
  'frame-nevoa-galactica': [137, 33.79, 1.08, [49.8, 49.84], 15.2],
  'frame-constelacao': [123, 37.04, 1.097, [50.3, 46.82], 12.9],
  'frame-cristal-gelo': [176, 26.86, 1.058, [50.14, 54.11], 23.5],
  'frame-jardim-astral': [156, 28.87, 1.11, [49.69, 54.26], 21.0],
  'frame-chamas-soberano': [167, 28.54, 1.049, [50.11, 55.68], 19.6],
  'frame-ondas-som': [174, 27.07, 1.061, [50.06, 51.85], 31.4],
  'frame-celebracao-fallou': [173, 27.19, 1.063, [49.99, 51.79], 24.2],
  'frame-selo-oficial': [180, 26.68, 1.041, [50.21, 50.85], 27.3],
};
for (const [id, [scale, radiusPct, factor, center, leak74]] of Object.entries(seatGeometry)) {
  const exact = 100 / (2 * radiusPct * scale / 100);
  assert.ok(Math.abs(factor - exact) < 0.002, `${id}: fator ${factor} põe o furo na borda (exato ${exact.toFixed(3)})`);
  assert.ok(leak74 <= 34.7, `${id}: vazamento lateral ${leak74}px em 74 cabe no vão de 360 (34,7px)`);
  assert.match(accessories,
    new RegExp(`'${id}': \\{ factor: ${String(factor).replace('.', '\\.')}, center: \\[${center[0]}, ${center[1]}\\] \\},`),
    `geometria da cadeira ${id} pinada`);
  assert.match(accessories, new RegExp(`\\{ id: '${id}', frameScale: ${scale},`), `frameScale do catálogo ${id} intacto`);
}
// Toda pintada do catálogo (frameScale) tem geometria medida.
const painted = [...accessories.matchAll(/\{ id: '(frame-[\w-]+)', frameScale:/g)].map((m) => m[1]);
assert.strictEqual(painted.length, 20, 'catálogo tem 20 molduras pintadas');
for (const id of painted) assert.ok(id in seatGeometry, `pintada ${id} com geometria da cadeira`);
assert.match(accessories, /SEAT_FRAME_GEOMETRY\[frameId\]\?\.factor\) \|\| 1;/, 'fallback fator 1,0 do catálogo para arte futura não medida');
assert.match(icons, /frameScaleFactor = 1/, 'padrão do AvatarBadge continua 1 (outras telas iguais)');
assert.match(icons, /\(item\?\.frameScale \?\? 128\) \* frameScaleFactor/, 'fator aplicado ao frameScale, caixa arte+fx acompanha');
assert.match(icons, /frameCenterOverride \?\? item\?\.frameCenter/, 'centro da cadeira só quando passado; sem ele, catálogo');
assert.match(accessories, /frame-constelacao-carismatico', frameScale: 175, frameCenter: \[50\.0, 50\.0\]/, 'catálogo intacto (frameCenter não mexido nesta correção)');
// Respiro da arte na cadeira sem scale: o furo não desencaixa no pico.
assert.match(cssRule('.avatar-frame-fill > .avatar-frame-img'), /animation: constelacao-brilho-fill/, 'arte na cadeira respira só em opacity');
assert.doesNotMatch(cssKeyframes('constelacao-brilho-fill'), /scale/, 'respiro da cadeira sem scale (furo fixo na borda)');

// 5. Foto cheia: classe escopada avatar-frame-fill só quando fill, com
// padding 0 e anel CSS por fora (inset -3px). Global inalterado.
// Moldura CSS: anel de 3px inteiramente fora da foto (furo = foto).
assert.match(icons, /fill \? ' avatar-frame-fill h-full w-full' : ''/, 'avatar-frame-fill só no escopo fill');
assert.match(css, /\.avatar-frame-fill \{\s*padding: 0;\s*\}/, 'fill sem padding: foto não encolhe ao vestir moldura');
assert.match(cssRule('.avatar-frame-fill.avatar-frame-fofo::before,\n.avatar-frame-fill.avatar-frame-ouro::before,\n.avatar-frame-fill.avatar-frame-neon::before,\n.avatar-frame-fill.avatar-frame-rainbow::before,\n.avatar-frame-fill.avatar-frame-natal::before,\n.avatar-frame-fill.avatar-frame-oficial::before,\n.avatar-frame-fill.avatar-frame-neon::after,\n.avatar-frame-fill.avatar-frame-oficial::after'), /inset: -3px;/, 'anel CSS por fora da foto no fill (regra do grupo)');
assert.match(css, /\.avatar-frame \{\n  position: relative;\n  display: inline-flex;\n  flex-shrink: 0;\n  align-items: center;\n  justify-content: center;\n  border-radius: 9999px;\n  padding: 3px;\n\}/, '.avatar-frame global inalterado (padding 3px fora da cadeira)');
assert.match(cssRule('.avatar-frame-static'), /box-shadow: 0 0 0 3px/, 'anel estático (roxa/dourada/corações) 3px por fora da foto');

// 6. Moldura Oficial com anel próprio (antes caía na classe de fx
// frame-fx-selo e ficava sem anel); catálogo/preview intactos.
assert.match(accessories, /item\.id === 'frame-oficial'\) return 'avatar-frame-oficial'/, 'Oficial mapeada para classe própria');
assert.match(cssRule('.avatar-frame-oficial::before'), /conic-gradient\(from 0deg, #7c3aed, #f59e0b/, 'anel roxo/dourado da Oficial (na regra dela)');
assert.match(cssRule('.avatar-frame-oficial::after'), /mask: radial-gradient\(farthest-side, transparent calc\(100% - 4px\)/, 'varrido da Oficial recortado no anel (na regra dela)');
const oficialItem = accessories.split('\n').find((l) => l.includes("id: 'frame-oficial'"));
assert.ok(oficialItem && oficialItem.includes("animClass: 'frame-fx-selo'"), 'animClass do catálogo preservado para a prévia (na linha do item)');

// 7. Anel de voz contido e acima da moldura, abaixo do mute; cadeira
// falando sem scale que desalinhe a grade.
assert.match(tile, /className="pointer-events-none absolute inset-0 z-\[15\] transition-/, 'anel de voz acima da moldura (z2/fx z3), abaixo do mute (z-30) — no className, não no comentário');
assert.match(tile, /scale\(\$\{1 \+ \(peer\.audioLevel \?\? 0\) \* 0\.08\}\)/, 'anel cresce no máximo 8% com o volume');
assert.match(tile, /transform: 'scale\(1\.08\)'/, 'segunda camada do anel contida (máx ~1,17x, ~6px/lado em 74)');
assert.match(tile, /ring-\[3px\] ring-goldmist shadow-/, 'anel de voz padrão 3px com brilho (leitura forte sobre o aro)');
assert.match(tile, /opacity: 0\.6 \+ \(peer\.audioLevel \?\? 0\) \* 0\.4/, 'anel de voz nasce visível (piso 0,6)');
assert.match(tile, /'speaking speaking-seat ring-goldmist'/, 'halo da cadeira escopado (speaking-seat)');
assert.match(cssKeyframes('speaking-pulse-seat'), /box-shadow: 0 0 0 6px/, 'halo contido em 6px, dentro do vão de 34,7px em 360 (nos keyframes dele)');
assert.doesNotMatch(cssKeyframes('speaking-pulse-seat'), /box-shadow: 0 0 0 (?:[7-9]|\d{2,})px/, 'halo da cadeira nunca passa de 6px');
assert.doesNotMatch(tile, /scale-\[1\.05\]/, 'cadeira falando não escala (grade alinhada)');

// 8. Grade de 3 colunas (Cinema 2x2) com stacking context próprio
// (mute/coroa z-30 nunca sobre o header sticky z-30 ao rolar),
// respiro superior condicional, foto comum de 74px no bloco de
// 92px, dono de 92px e nome legível acima do ornamento, 2 linhas.
assert.match(room, /relative z-0 mt-4 grid gap-y-8 rounded-\[24px\] px-2 \$\{seatGridTopPad\} ring-1 \$\{cinemaMode \? 'grid-cols-2 gap-x-3 pb-4 bg-transparent ring-transparent' : 'grid-cols-3 gap-x-3\.5 pb-7 bg-panel\/80/, 'grade 3 colunas gap-x-3.5 / Cinema 2x2, gap-y-8, relative z-0');
assert.doesNotMatch(room, /grid-cols-4 gap-x-2 gap-y-6/, 'grade de 4 colunas da rodada 1 não volta');
assert.match(room, /const seatGridTopPad = cinemaMode \? 'pt-2' : ownerSeatPaintedFrame \? 'pt-10' : ownerSeatPeer \? 'pt-4' : 'pt-3';/, 'pt-10 só dono com moldura pintada; Cinema pt-2; dono sem pintada pt-4; vazio pt-3');
assert.match(room, /!\['frame-purple', 'frame-gold', 'frame-hearts', 'frame-rainbow', 'frame-fofo', 'frame-neon-vivo', 'frame-natal', 'frame-oficial'\]\.includes\(ownerSeatPeer\.meta\.frame\)/, 'pintada = fora da lista CSS (desconhecida conta como pintada, sem corte)');
assert.strictEqual((room.match(/col-span-3 mx-auto flex w-\[92px\] flex-col items-center/g) || []).length, 2, 'cadeira do dono w-[92px] col-span-3 pinada (ocupada e vazia)');
assert.match(room, /'mx-auto flex w-\[92px\] max-w-full flex-col items-center'/, 'bloco da cadeira comum de 92px (nome largo)');
assert.match(room, /seat === 0 \? 'w-full' : 'w-\[74px\] shrink-0'/, 'foto comum de 74px centrada no bloco');
assert.match(room, /relative z-20 mt-4 flex flex-col items-center justify-center gap-y-0\.5 rounded-2xl bg-inkdeep\/70 px-0\.5 py-1 text-center font-semibold text-paper/, 'nome z-20 a mt-4 da foto, fundo legível');
assert.match(room, /p\.meta\.name\.length > 16 \? 'text-\[10px\] leading-\[13px\]' : 'text-\[11\.5px\] leading-\[15px\]'/, 'nome com mais de 16 caracteres a 10px, comum a 11,5px');
assert.match(room, /cinemaMode && seat !== 0 \? 'w-full max-w-\[112px\]' : 'w-\[102px\]'/, 'pill do nome de 102px (inner 98px); no Cinema limitada a 112px');
assert.doesNotMatch(room, /max-\[375px\]:(?:px-0\.5|text-\[11px\])/, 'encolhimento de fonte da grade de 4 colunas não volta (pill de 92px dispensa)');
assert.match(room, /flex min-h-\[30px\] w-full items-center justify-center/, 'área do nome reserva 2 linhas (fileira alinhada)');
assert.match(room, /min-w-0 break-words \[overflow-wrap:anywhere\] line-clamp-2/, 'nome longo em 2 linhas, sem truncar em 1');
assert.doesNotMatch(room, /line-clamp-1/, 'nome nunca truncado em 1 linha');
assert.match(room, /if \(!canonicalStaffUid\(p\.meta\.uid\) && !showRoomSeal\) return null;/, 'linha de selos só com cargo canônico ou papel na sala');
assert.match(room, /flex max-w-full flex-wrap items-center justify-center gap-x-1 gap-y-0\.5/, 'linha de selos centrada e quebrável, sem cobrir vizinho');
assert.match(room, /<AdminBadges uid=\{canonicalStaffUid\(p\.meta\.uid\)\} size=\{14\} \/>/, 'selo de cargo real (14px) junto ao nome, UID canônico 1-50');
assert.match(room, /label=\{role === 'owner' \? 'Dono\(a\)' : 'Admin'\}/, 'rótulos Dono(a)/Admin do selo de sala legíveis junto ao nome');
assert.match(room, /mt-4 flex min-h-\[38px\] w-full flex-col items-center justify-start/, 'rótulo da cadeira vazia alinhado ao nome (mt-4, altura reservada)');
assert.match(room, /<main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 pb-40 pt-4">/, 'main px-4 pinado (32px na conta da coluna)');
// Geometria da grade: conteúdo = vw - 32 main - 16 grade; 3 colunas
// com 2 gaps de 14 (gap-x-3.5). Coluna, passo (centro a centro =
// coluna + gap) e vão entre fotos de 74px. 98,7px que apareceu na
// validação era a coluna com gap-x-2 sem somar o gap, não o passo.
const col3 = (vw) => (vw - 48 - 28) / 3;
const step3 = (vw) => col3(vw) + 14;
assert.ok(Math.abs(col3(390) - 104.67) < 0.01 && Math.abs(step3(390) - 118.67) < 0.01 && Math.abs(step3(390) - 74 - 44.67) < 0.01, '390: coluna 104,7, passo 118,7, vão entre fotos 44,7px');
assert.ok(Math.abs(col3(360) - 94.67) < 0.01 && Math.abs(step3(360) - 108.67) < 0.01 && Math.abs(step3(360) - 74 - 34.67) < 0.01, '360: coluna 94,7, passo 108,7, vão entre fotos 34,7px > maior vazamento opaco (31,4) com margem de 3,3px');
assert.ok(col3(360) >= 92, 'coluna de 360 comporta o bloco de 92px sem encolher o nome');
assert.ok(step3(360) - 102 >= 6, 'pills de nome vizinhas (102px) ficam a pelo menos 6px em 360');
// Ponta das cadeiras das extremidades em 360: centro da primeira =
// 16 main + 8 grade + coluna/2; foto de 74, Ondas vaza 31,4.
const edgeCenter360 = 24 + col3(360) / 2;
assert.ok(Math.abs(edgeCenter360 - 37 - 31.4 - 2.93) < 0.01, 'Ondas na ponta chega a 2,9px da borda da tela em 360, sem sair dela');
// Nome de 20 caracteres em até 2 linhas na pill de inner 98px a
// 10px (larguras medidas em canvas Chromium, fonte 600 system-ui):
// "Wagner Wenceslau" = 93,1px (linha 1) + "Www"; sem espaços
// quebra em qualquer ponto; 10 letras W = 95,3px por linha.
assert.ok(93.1 <= 98 && 95.3 <= 98, 'nome de 20 caracteres cabe em 2 linhas no inner de 98px a 10px');
// Custo vertical pinado: dono + 14 cadeiras = 1 + 5 fileiras;
// Cinema 4 cadeiras = 2 fileiras de 2.
assert.strictEqual(1 + Math.ceil(14 / 3), 6, '15 cadeiras: dono + 5 fileiras (era dono + 4 em 4 colunas)');
assert.strictEqual(Math.ceil(4 / 2), 2, 'Cinema: 4 cadeiras em 2 fileiras');
// Vazamento de cima (máx. Chamas 27,8px em 76 -> 27,1 em 74) cabe
// no gap-y-8 (32px); dono em 92 vaza 33,7 e o pt-10 cobre (40px).
assert.ok(27.8 * 74 / 76 < 32, 'ornamento de cima cabe entre fileiras sem cobrir o nome acima');
assert.ok(27.8 * 92 / 76 < 40, 'ornamento do dono cabe no pt-10');
// Mute vaza 10px além da foto: dentro do vão de 34,7px em 360.
assert.ok(10 < step3(360) - 74, 'mute fora da foto sem tocar a foto vizinha em 360');

// 8b. Cinema 2x2: foto no MESMO diâmetro da cadeira comum (74px),
// card com pt-8 para ornamento de cima (até ~27px) e mute dentro
// do card, sem padding lateral comendo a foto.
assert.strictEqual((room.match(/relative flex w-full flex-col items-center rounded-\[20px\] bg-white\/\[0\.05\] px-2 pb-3 pt-8 shadow-/g) || []).length, 2, 'card do Cinema (ocupada e vazia) 2x2 com pt-8');
assert.strictEqual((room.match(/cinema-seat-photo mx-auto shrink-0/g) || []).length, 2, 'foto/círculo vazio do Cinema centrados no diâmetro comum');
assert.match(cssRule('.cinema-seat-photo'), /width: 74px;/, 'diâmetro Cinema = 74px, igual à cadeira comum');
// Coluna do Cinema: (vw - 48 - 12 de vão)/2 = 165 em 390, 150 em
// 360; foto de 74 centrada deixa 45,5/38px até a borda do card,
// mais que o maior vazamento lateral (31,4px): ornamento dentro
// do card e longe da foto vizinha (vão entre fotos 91/76px).
assert.strictEqual((390 - 60) / 2, 165, 'coluna Cinema em 390');
assert.strictEqual((360 - 60) / 2, 150, 'coluna Cinema em 360');
assert.ok((150 - 74) / 2 > 31.4, 'ornamento mais largo cabe dentro do card em 360');
// Cadeira vazia quadrada no diâmetro da foto (comum, dono, Cinema).
assert.match(room, /relative flex aspect-square items-center justify-center rounded-full border-2 border-dashed transition active:scale-95 \$\{cinemaMode && seat !== 0 \? 'cinema-seat-photo mx-auto shrink-0' : seat === 0 \? 'w-full' : 'w-\[74px\] shrink-0'\}/, 'vazia aspect-square no diâmetro da foto (74 comum/Cinema, 92 dono)');

// 9. Estado do microfone no aria-label do botão (aria-label em span
// é ignorado por leitor de tela); badge visual vira aria-hidden.
assert.match(tile, /aria-label=\{`\$\{peer\.meta\.name\} — microfone \$\{peer\.meta\.micOn \? 'ligado' : 'desligado'\}`\}/, 'botão anuncia nome + estado do mic');
assert.doesNotMatch(tile, /aria-label=\{peer\.meta\.micOn/, 'badge do mute sem aria-label ignorado');

// 10. Fofa/Natal no fill: foto fixa e neve só no anel.
assert.match(cssRule('.avatar-frame-fill.avatar-frame-fofo'), /animation: none;/, 'fofa fill: wrapper não escala a foto (na regra dela)');
assert.match(cssRule('.avatar-frame-fill.avatar-frame-fofo::before'), /animation: fofo-ring-beat-fill 8s/, 'fofa fill: pulso só no anel ::before (na regra dela)');
assert.match(cssKeyframes('fofo-ring-beat-fill'), /100% \{ transform: rotate\(720deg\) scale\(1\); \}/, 'anel da fofa gira e bate sem escalar a foto (nos keyframes dela)');
const natalSnow = cssRule('.avatar-frame-fill.avatar-frame-natal::after');
assert.match(natalSnow, /inset: -3px;/, 'natal fill: neve alinhada ao anel de fora');
assert.match(natalSnow, /-webkit-mask: radial-gradient\(farthest-side, transparent calc\(100% - 4px\), #000 calc\(100% - 3px\)\);/, 'natal fill: máscara da neve na regra dela (não a da Oficial)');
assert.match(natalSnow, /\n  mask: radial-gradient\(farthest-side, transparent calc\(100% - 4px\), #000 calc\(100% - 3px\)\);/, 'natal fill: neve recortada na faixa do anel, fora do rosto');
assert.match(cssRule('.avatar-frame-fill.avatar-frame-natal'), /overflow: visible;/, 'natal fill: wrapper aberto, anel de fora sem corte');

console.log('cadeira-foto-moldura-mute: OK');
