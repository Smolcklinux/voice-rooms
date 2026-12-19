import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const festa = readFileSync('src/components/Festa.tsx','utf8');
const edit = readFileSync('src/components/RoomEdit.tsx','utf8');
const cloud = readFileSync('src/lib/cloudinary.ts','utf8');
test('criar sala tem banner com upload room e erro visível', () => {
  assert.match(festa, /Banner da sala/);
  assert.match(festa, /uploadImageDetailed\(f, 'room'\)/);
  assert.match(festa, /coverError/);
  assert.match(festa, /coverUrl: roomCoverUrl/);
  assert.match(festa, /uploadingCover \? 'Enviando banner/);
});
test('cartão da Festa mostra capa e filtros numa fileira', () => {
  assert.match(festa, /roomCoverThumbUrl\(room\.coverUrl, 192\)/, 'capa do cartão é miniatura segura');
  assert.match(festa, /filtros numa fileira só/);
  assert.doesNotMatch(festa, /categorias Fallou 2026/);
});
test('editar sala usa purpose room e repete mesma foto', () => {
  assert.match(edit, /uploadImageDetailed\(f, 'room'\)/);
  assert.match(edit, /e\.target\.value = ''/);
});
test('upload assinado manda purpose e format', () => {
  assert.match(cloud, /purpose, format/);
  assert.match(cloud, /signedUploadParams\(purpose, format\)/);
});

test('createRoom persiste cover_url no insert', () => {
  const db = readFileSync('src/lib/db.ts','utf8');
  const start = db.indexOf('export async function createRoom');
  const insert = db.slice(start, start + 4000);
  assert.match(insert, /cover_url: safeRoomCoverUrl\(room\.coverUrl\)/);
});
