// Gabriel 2026-12-17: Fallou não tem chamadas; tirar chamada/visitantes
// do Eu e qualquer botão/fluxo 1:1, sem quebrar a sala de voz.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import assert from 'node:assert';
const read=(p)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const app=read('src/App.tsx'), eu=read('src/components/EuTab.tsx'), dm=read('src/components/Mensagem.tsx');
const room=read('src/components/RoomView.tsx'), social=read('src/lib/social.ts'), db=read('src/lib/db.ts');
assert.equal(existsSync(new URL('../src/lib/call.ts',import.meta.url)),false,'motor chamada removido');
assert.equal(existsSync(new URL('../src/components/CallOverlay.tsx',import.meta.url)),false,'tela chamada removida');
assert.doesNotMatch(app+eu+dm+room,/CallOverlay|DmCallButton|requestCall|createCallPeer|fallou-call|Chamadas e visitantes|Histórico de chamadas|Meus Visitantes|eu-calls-row|eu-visitors-row|dm-call-btn/,'sem botão/fluxo chamada ou visitantes');
assert.doesNotMatch(social,/listCallHistory|recordCallNote/,'sem histórico/nota de chamada');
const allSrc=readdirSync(new URL('../src',import.meta.url),{recursive:true}).filter(f=>String(f).endsWith('.ts')||String(f).endsWith('.tsx')).map(f=>read('src/'+f)).join('\n');
assert.doesNotMatch(allSrc,/recordVisit|listVisitors|getVisitCount|profile_visits|ProfileVisitor/,'sem coleta/leitura de visitantes em src inteiro');
assert.doesNotMatch(db,/setMyPeerId|getPeerIdOnCloud/,'sem peer de chamada na nuvem');
// Sala de voz preservada: palco, mic, Cinema e barrinha de ouvintes.
assert.match(room,/handleMicButton/,'mic da sala preservado');
assert.match(room,/CinemaPlayer/,'Cinema preservado');
assert.match(room,/room-audience-strip/,'ouvintes da sala preservados (faixa só fotinhas, final 96)');
console.log('sem-chamadas-visitantes: ok');
