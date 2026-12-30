// P1 cliente (2026-12-26) sobre o lote sala: navegação real das
// Tarefas, fim da promessa morta Match de Voz (sem apagar saldo),
// Entrar oficial de verdade, perfil com mensagem sem seguir,
// Cinema com confirmação e rótulo honesto, Painel no Eu só UID 1-3,
// Sair com texto, clear-pin no painel e rascunho DM local.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => readFileSync(p, 'utf8');
const app = read('src/App.tsx');
const eu = read('src/components/EuTab.tsx');
const tasks = read('src/components/TasksPanel.tsx');
const social = read('src/lib/social.ts');
const wallet = read('src/components/WalletPanel.tsx');
const official = read('src/components/OfficialRooms.tsx');
const profile = read('src/components/UserProfile.tsx');
const room = read('src/components/RoomView.tsx');
const panel = read('src/components/AdminPanel.tsx');
const dm = read('src/components/Mensagem.tsx');

// 1) Eu/Tarefas navega de verdade, fechando o painel antes.
assert.match(eu, /onGoTask\?: \(taskId: string\) => void/);
assert.match(eu, /setPanel\('none'\);\s*onGoTask\(taskId\)/);
assert.match(app, /onGoTask=\{\(taskId\) => navigateTab\(taskId === 'friends' \? 'mensagem' : 'festa'\)\}/);

// 2) Match de Voz morto: sem promessa/chip/vale novo, saldo guardado.
assert.doesNotMatch(tasks, /Match de Voz/);
assert.doesNotMatch(wallet, /Match de Voz/);
const addHearts = social.slice(social.indexOf('export function addHearts'), social.indexOf('const TASK_GOALS'));
assert.doesNotMatch(addHearts, /voiceMatchVouchers \+=|addCrystals\(50/);
assert.match(social, /voiceMatchVouchers: number/, 'campo do saldo antigo continua');
assert.match(tasks, /creditProvenSource\(profile\.uid, 'task_cycle'/, 'ciclo paga 50 pela fonte provada');

// 3) Salas oficiais: Entrar entra pelo portão normal; Dominó real.
assert.match(official, /onJoinRoom\?\.\(officialRoomInfo\(support\), false\)/);
assert.match(room, /<OfficialRooms profile=\{profile\} onJoinRoom=\{onJoinRoom\} \/>/);
assert.doesNotMatch(official, /Dominó em duplas<\/strong>\s*Em breve/);
assert.match(official, /Na mesma sala, em duplas e com voz contínua/);

// 4) Perfil alheio: mensagem sempre (bloqueado já tem tela própria),
// Denunciar secundário full-width fora do dono.
assert.doesNotMatch(profile, /\{following \? \(\s*<button\s*onClick=\{\(\) => requestDm/);
assert.match(profile, /data-testid="userprofile-message-btn"/);
assert.match(profile, /\{tier !== 'dono' && \([\s\S]*?data-testid="userprofile-report-btn"[\s\S]*?w-full/);

// 5) Cinema: desligar confirma em todos os caminhos; comum vê
// rótulo honesto desabilitado, nunca "Abrir" que nega.
assert.match(room, /if \(cinemaMode\) \{ setCinemaCloseConfirm\(true\); return; \}/);
assert.match(room, /data-testid="cinema-close-confirm"/);
assert.match(room, /Continuar assistindo/);
assert.match(room, /onClick=\{\(\) => void closeCinema\(\)\} data-testid="cinema-close-off"/);
// Final 96/100: Cinema na fileira inferior; quem não pode ligar
// toca e recebe o motivo (toast), em vez de botão morto desativado.
assert.match(room, /data-testid="room-cinema-bar-btn"[\s\S]*?aria-pressed=\{cinemaMode\}/);
assert.match(room, /Só o dono ou admin da sala liga o Modo Cinema/);
assert.match(room, /cinemaMode \? 'Ligado' : canRoomConfig \? 'Abrir' : isOfficialRoomView \? 'Só donos' : 'Só dono\/admin'/);

// 6) Painel do Fallou no Eu só UID 1-3 (full), /pn continua.
assert.match(eu, /panelAccess\.access === 'full' && \([\s\S]*?data-testid="eu-admin-panel-btn"[\s\S]*?Painel do Fallou/);
assert.match(eu, /panel === 'admin-panel' && panelAccess\.access === 'full'/);
assert.match(dm, /body\.toLowerCase\(\) === '\/pn'/, '/pn continua no canal oficial');

// 7) Final 96/100: sem Sair no topo; sair fica no kebab (item
// vermelho separado) e no voltar do celular, mesmo onLeave.
assert.doesNotMatch(room, /data-testid="room-leave-btn"/);
assert.match(room, /id: 'sair'.*label: 'Sair da sala'/);

// 8) clear-pin pela RPC pronta, só painel completo, com motivo.
assert.match(panel, /adminClearRoomPin\(targetRoom\.code, reasonText, me\.uid\)/);
assert.match(panel, /data-testid="pn-clear-room-pin"/);
assert.match(panel, /targetRoom\.hasPassword/);

// 9) Rascunho DM local por conversa, rotulado, limpa ao enviar.
assert.match(dm, /fallou\.dmDraft:\$\{profile\.uid\}:\$\{thread\.contact\.uid\}/);
assert.match(dm, /Rascunho salvo neste aparelho/);
assert.match(dm, /localStorage\.removeItem\(draftKey\)/);

// Regras: sem botão de câmera/vídeo novo neste lote.
for (const src of [eu, tasks, official, profile]) {
  assert.doesNotMatch(src, /ativar câmera|ligar câmera|videochamada/i);
}
console.log('p1-cliente-2612 ok');
