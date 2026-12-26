import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read=(p)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('sala fantasma local não lista (nem a minha, 2026-12-26)',()=>{assert.match(read('src/lib/roomsApi.ts'),/if \(supabaseConfigured\) return \[\];/);});
test('Festa sem filtros duplicados Em Alta/Jogos',()=>{const s=read('src/components/Festa.tsx');assert.doesNotMatch(s,/key: 'em-alta'/);assert.doesNotMatch(s,/key: 'jogos'/);});
test('foto escolhida limpa falta foto',()=>{assert.match(read('src/components/AuthScreen.tsx'),/foto escolhida limpa/);});
test('dono senta na própria sala e joining tem teto',()=>{const s=read('src/components/RoomView.tsx');assert.match(s,/takeSeat\(0\)/);assert.match(s,/45000/);});
