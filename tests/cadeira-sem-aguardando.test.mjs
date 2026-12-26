// Gabriel 2026-12-17: subir cadeira (normal e Cinema, mesmo caminho)
// não mostra conectando/aguardando servidor nem erro por demora.
// Demora nunca vira mensagem; erro só real e final; reconexão silenciosa.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => readFileSync(p, 'utf8');
const room = read('src/components/RoomView.tsx');
const sdk = read('src/lib/voice-sdk/index.ts');
const seats = read('src/lib/voice-sdk/seats.ts');
const lk = read('src/lib/voice-sdk/engine-livekit.ts');

// Tela: sem texto de conectando/aguardando, sem teto falso na subida.
assert.doesNotMatch(room, /Entrando na sala|Conectando com os participantes|Aguardando o host aprovar/);
assert.doesNotMatch(room, /withTimeout\(engineRef\.current\?\.takeSeat/);
assert.match(room, /45000/, 'teto final generoso da entrada');
assert.match(room, /if \(joiningRef\.current\) \{ joiningRef\.current = false; setError\(''\); \}/, 'snapshot limpa só erro de entrada');

// Cadeira vale na hora; espelho no banco em segundo plano com retry.
assert.match(seats, /void this\.mirrorMySeat\(seat, 0, \+\+this\.mirrorGeneration\)/, 'espelho em segundo plano');
assert.match(seats, /delays = \[700, 1800, 4000\]/, 'retentativa silenciosa do espelho');
const setMySeat = seats.slice(seats.indexOf('async setMySeat'), seats.indexOf('private async mirrorMySeat'));
assert.doesNotMatch(setMySeat, /await sb/, 'subida não espera o servidor');

// Entrada paralela + subida espera só a carga das cadeiras, em silêncio.
assert.match(sdk, /this\.seatsReady = this\.seats\.start\(\)/, 'cadeiras e voz em paralelo');
assert.equal((sdk.match(/await this\.waitSeatsReady\(\);/g) ?? []).length, 2, 'requestSeat e takeSeat aguardam a carga com teto');
assert.match(sdk, /setTimeout\(r, 2500\)/, 'banco pendurado não trava a subida');
assert.match(seats, /Subiu durante a carga/, 'carga antiga não apaga subida nova');
assert.match(seats, /last_seen_at: new Date\(\)\.toISOString\(\)/, 'espelho renova o frescor');
const api = read('api/livekit-token.ts');
assert.match(api, /lastSeen === undefined/, 'banco sem a coluna não barra sentado');

// Reconexão/troca de motor silenciosa; erro só final.
assert.doesNotMatch(sdk, /Tentando voltar ao modo|Voltei ao modo|ainda não respondeu — continuo|conexão principal de voz caiu|ainda está conectando/);
assert.doesNotMatch(sdk, /Continuo no modo compatível|modo de voz principal não está configurado/, 'sem notificação de modo (Gabriel 2026-12-17)');
// PeerJS aposentado: queda reconecta no LiveKit com backoff e teto.
assert.match(sdk, /scheduleLiveKitRetry\(gen\)/, 'queda reconecta no LiveKit');
assert.match(sdk, /fallbackRetryDelay\(this\.reconnectAttempt\)/, 'backoff com teto, sem loop');

// LiveKit: liberação de publicação silenciosa com intervalos curtos.
assert.match(lk, /delays = \[0, 250, 500, 900, 1400, 2200\]/);
assert.match(lk, /Segunda tentativa silenciosa|segunda tentativa silenciosa/);

// Regras preservadas: dono/admin/convite/inviteOnly/UID 1/senha.
assert.match(sdk, /inviteOnly && !this\.canBypassStageGate/); // porte 101
assert.match(sdk, /seat === 0 && !\(this\.opts\.isHost && !this\.opts\.official\) && !isAppOwner/); // porte 101: cadeira 0 oficial só UID 1–3
assert.ok(!sdk.includes('PeerJSEngine'), 'sem caminho sem token: voz só LiveKit, senha/oficial valem sempre');
assert.match(seats, /canInvite\?\.\(\)/);

console.log('cadeira-sem-aguardando: OK');
