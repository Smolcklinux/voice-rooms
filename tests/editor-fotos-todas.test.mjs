// Editorzinho de foto em TODAS as fotos do app (Gabriel, 2026-12-22):
// bolinha do perfil (cadastro e editar), capa do perfil, banner ao
// criar sala, capa ao editar sala, story e Momento. Antes só o
// cadastro enquadrava; o resto subia inteiro e o corte automático
// cortava onde queria.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const editor = read('src/components/PhotoEditorSheet.tsx');
const avatar = read('src/components/AvatarPicker.tsx');
const profile = read('src/components/UserProfile.tsx');
const festa = read('src/components/Festa.tsx');
const roomEdit = read('src/components/RoomEdit.tsx');
const momento = read('src/components/Momento.tsx');
const registration = read('src/components/registration.tsx');

// Editor: arrastar, pinça, zoom, EXIF, saída no formato do destino.
assert.match(editor, /onPointerDown/, 'arrastar com o dedo');
assert.match(editor, /pointersRef/, 'pinça com dois dedos');
assert.match(editor, /type="range"/, 'controle de zoom');
assert.match(editor, /imageOrientation: 'from-image'/, 'EXIF respeitado');
assert.match(editor, /photoCropRect/, 'matemática pura do corte');
assert.match(editor, /clampPhotoOffset/, 'foto nunca sai do quadro');
assert.match(editor, /rounded-full/, 'quadro redondo da bolinha');

// Bolinha ao EDITAR perfil: editor antes do upload, 512x512.
assert.match(avatar, /PhotoEditorSheet/, 'editar perfil usa o editor');
assert.match(avatar, /circle/, 'quadro é a bolinha');
assert.match(avatar, /setEditingFile\(f\)/, 'escolher abre o editor, não sobe direto');
assert.doesNotMatch(avatar, /void pickPhoto\(f\)/, 'upload direto da foto inteira acabou');

// Cadastro já tinha enquadramento na bolinha — continua.
assert.match(registration, /Enquadre sua foto/, 'cadastro enquadra');
assert.match(registration, /rounded-full/, 'cadastro na bolinha');

// Capa do perfil 16:9 antes de subir.
assert.match(profile, /PhotoEditorSheet/, 'capa do perfil usa o editor');
assert.match(profile, /ratio=\{16 \/ 9\}/, 'capa 16:9');
assert.match(profile, /setEditingCoverFile\(f\)/, 'capa abre o editor');

// Sala: banner ao criar e capa ao editar, 16:9.
assert.match(festa, /PhotoEditorSheet/, 'criar sala usa o editor');
assert.match(festa, /setEditingCover\(f\)/, 'banner abre o editor');
assert.match(roomEdit, /PhotoEditorSheet/, 'editar sala usa o editor');
assert.match(roomEdit, /setEditingCover\(f\)/, 'capa da sala abre o editor');

// Story 9:16 e Momento 4:5; vídeo/voz não passam pelo editor.
assert.match(momento, /PhotoEditorSheet/, 'story/Momento usam o editor');
assert.match(momento, /9 \/ 16/, 'story em tela cheia 9:16');
assert.match(momento, /4 \/ 5/, 'Momento 4:5');
assert.match(momento, /pickMedia/, 'foto roteada pelo editor');
assert.match(momento, /image\/gif/, 'GIF não vira foto cortada');
assert.match(momento, /Story é só foto/, 'story continua só foto');

console.log('editor-fotos-todas ok');
