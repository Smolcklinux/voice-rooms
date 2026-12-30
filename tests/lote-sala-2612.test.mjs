// Lote sala 2026-12-26: mic mutado ao subir (dono direto), Subir na
// plateia, barra palco rotulada, expulsar na folha sem banir,
// roleta morta fora, Minha sala abre, camera honesta, cadeira 0.
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';
const read=(p)=>readFileSync(p,'utf8');
const room=read('src/components/RoomView.tsx'), seat=read('src/components/SeatSheet.tsx');
const sdk=read('src/lib/voice-sdk/index.ts'), lk=read('src/lib/voice-sdk/engine-livekit.ts');
const voice=read('src/lib/voice.ts'), planet=read('src/components/Planet.tsx'); // voice.ts só tipos (PeerJS aposentado)
const photo=read('src/components/PhotoSourceSheet.tsx'), avatar=read('src/components/AvatarPicker.tsx');
assert.match(sdk,/setStartMuted\?\.\(!ownerDirect && !wasSpeaking\)/,'SDK manda nascer mutado (reconexão de quem falava é exceção F2)');
assert.match(sdk,/this\.opts\.isHost/,'dono direto');
assert.match(lk,/this\.forceMuted \|\| this\.startMuted \|\| this\.selfMuted/,'LiveKit nasce mutado');
assert.ok(!voice.includes('class VoiceEngine') && !voice.includes("from 'peerjs'"),'sem motor PeerJS: nasce-mutado vale no LiveKit, único motor');
assert.match(room,/Mutado — toque para falar/,'mic V3 legenda Mutado, aria-label mutado');
assert.match(room,/data-testid="room-go-up"[\s\S]{0,300}aria-label="Subir no palco para falar"/,'Subir só no mic da barra principal V3');
for(const l of ['Conversar','Mutado','Presente','Emoji','Descer']) assert.ok(room.includes(`>${l}<`)||room.includes(`'${l}'`)||room.includes(l),l);
assert.match(seat,/Expulsar da sala/,'expulsar na folha');
assert.match(room,/onKick=\{\(peer\) => \{ void kickFromRoom/,'expulsar ligado sem banir');
assert.doesNotMatch(room,/Roda da Sorte|spinWheel|label: 'Roleta'/,'roleta morta fora');
assert.match(planet,/openMyRoom[\s\S]{0,300}fetchMyRoom/,'Minha sala busca e abre');
assert.match(planet,/onJoin\(mine, true\)/,'Minha sala entra');
assert.match(photo,/onPickCamera/,'camera separada');
assert.match(avatar,/capture: 'environment'/,'camera com capture');
assert.match(avatar,/autoOpen === 'camera'/,'tirar foto abre camera');
assert.match(room,/seatSheet\.seat === 0 && !isRoomOwner && !isAppOwner/,'cadeira 0 sem Subir comum');
assert.ok(existsSync('supabase/migrations/105_expulsar_cooldown_servidor.sql'),'105 preparada');
assert.match(read('supabase/migrations/105_expulsar_cooldown_servidor.sql'),/NAO APLICADA/,'105 nao aplicada');
assert.doesNotMatch(room,/getUserMedia|setCameraEnabled\(true/,'sem ativar video');
console.log('lote-sala-2612: OK');
