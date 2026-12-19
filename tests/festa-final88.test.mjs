import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const festa = readFileSync('src/components/Festa.tsx', 'utf8');
const css = readFileSync('src/festa.css', 'utf8');

test('topo: botões antigos rotulados, sem label grudado', () => {
  assert.match(festa, /Criar minha sala/);
  assert.match(festa, /data-testid="btn-refresh-rooms"[\s\S]{0,400}Atualizar lista/);
  assert.match(festa, /festa88-top-actions/);
  assert.match(css, /\.festa88-top-actions \{[^}]*gap:/);
  assert.match(css, /white-space: nowrap/);
});

test('sem botão fantasma: cadeira vazia é span e código vazio avisa', () => {
  assert.match(festa, /festa88-seat-empty" aria-hidden="true">\+<\/span>/);
  assert.doesNotMatch(festa, /<button[^>]*festa88-seat/);
  assert.match(festa, /Digite o código numérico da sala/);
  assert.match(festa, /knownInside\.length > 0/, 'trilho só com conhecido real');
});

test('sala com senha não revela ocupantes', () => {
  assert.match(festa, /Ocupantes ocultos até entrar com a senha/);
  assert.match(festa, /festa88-seat-hidden/);
  assert.match(festa, /!x\.room\.hasPassword \|\| x\.room\.hostUid === profile\.uid/,
    'conhecido em sala com senha alheia fora do trilho');
  assert.match(festa, /hideOccupants \? \([\s\S]*Ocupantes ocultos[\s\S]*\) : known \?/);
});

test('busca, código numérico e filtros/Jogos funcionam', () => {
  assert.match(festa, /placeholder="Buscar sala, tema, host ou ID\.\.\."/);
  assert.match(readFileSync('src/lib/roomListPerf.ts', 'utf8'), /foldRoomSearch\(room\.hostName\)/);
  assert.match(festa, /inputMode="numeric"/);
  assert.match(festa, /Ir para a sala/);
  assert.match(festa, /e\.key === 'Enter'/);
  for (const id of ['festa-sort-', 'festa-tab-jogos', 'festa-cat-']) {
    assert.ok(festa.includes(id), id);
  }
  assert.match(festa, /filterGameCinemaRooms\(visibleRooms\)/);
});
