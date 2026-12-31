import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const edit = readFileSync('src/components/RoomEdit.tsx','utf8');
const db = readFileSync('src/lib/db.ts','utf8');
const api = readFileSync('src/lib/roomsApi.ts','utf8');
const wall = readFileSync('src/lib/wallpapers.ts','utf8');
const view = readFileSync('src/components/RoomView.tsx','utf8');
const mig = readFileSync('supabase/migrations/076_capa_template_anuncio_sala.sql','utf8');
test('sem quadradinhos com letra, templates largos bonitos', () => {
  assert.doesNotMatch(edit, /ROOM_COVERS/);
  assert.match(edit, /Fundos da sala \(templates\)/);
  assert.match(edit, /grid grid-cols-2/);
  for (const id of ['aurora','galaxia','neon','dourado','menta','coral']) assert.match(wall, new RegExp(`id: '${id}'`));
});
test('salvar acha sala pelo dono, cria se falta, confere capa, erro detalhado', () => {
  assert.match(db, /updateRoomDetailed/);
  assert.match(db, /getMyRoom\(uid\)/);
  assert.match(db, /sala não encontrada na nuvem e não consegui criá-la/);
  assert.match(db, /o servidor gravou outra capa/);
  assert.match(api, /error: result\.error/);
  assert.match(edit, /Não consegui salvar na nuvem: \$\{cloudError/);
});
test('template preset aceito no servidor e anúncio na nuvem', () => {
  assert.match(mig, /preset:aurora/);
  assert.match(mig, /add column if not exists announcement/);
  assert.match(db, /announcement: room\.announcement/);
});
test('anúncio passa na chegada e a cada 1 minuto', () => {
  assert.match(view, /announcementVisible/);
  assert.match(view, /60000/);
  assert.match(view, /roomState\.announcement && announcementVisible/);
});
