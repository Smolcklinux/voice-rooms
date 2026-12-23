// Regressão capa de fundo (Gabriel, 2026-12-22): "não está
// funcionando para colocar capa de fundo".
// Causa: cover_photos ia num update opcional sem select/conferência;
// recusa da nuvem virava sucesso e só o aparelho via a capa.
// Correção: update próprio obrigatório + leitura de volta exata +
// enquadramento (arrastar/zoom) antes do upload em perfil e sala.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const db = read('src/lib/db.ts');
const profile = read('src/components/UserProfile.tsx');
const roomEdit = read('src/components/RoomEdit.tsx');
const festa = read('src/components/Festa.tsx');
// Editor de foto (fiscal 79) substituiu o CoverCropSheet nas capas.
const crop = read('src/components/PhotoEditorSheet.tsx');

// Capa obrigatória e conferida na nuvem.
assert.match(db, /\.update\(\{ cover_photos: safeCovers \}\)[\s\S]{0,160}\.select\('cover_photos'\)/,
  'capa grava em update próprio com select');
assert.match(db, /coverData\.length === 0/, '0 linhas (RLS) é falha, não sucesso');
assert.match(db, /JSON\.stringify\(savedCovers\) !== JSON\.stringify\(safeCovers\)/,
  'leitura de volta compara a lista exata');
assert.match(db, /a nuvem não confirmou a capa nova/, 'falha da capa é erro visível');
assert.doesNotMatch(db, /optional\('capa\/assinatura\/tags'/, 'capa saiu do update opcional');
assert.match(db, /if \(safeCovers !== undefined && !photoWriteBlocked\)/,
  'sem coverPhotos no perfil, capa da nuvem não é tocada');

// Enquadramento antes do upload nos três caminhos.
for (const [name, src] of [['perfil', profile], ['sala', roomEdit], ['criar sala', festa]]) {
  assert.match(src, /PhotoEditorSheet/, `${name} abre o enquadramento`);
  assert.match(src, /setEditingCover/, `${name} guarda a foto escolhida para enquadrar`);
}
assert.match(profile, /onConfirm=\{\(cropped\) => \{ setEditingCoverFile\(null\); void onCoverFile\(cropped\); \}\}/,
  'perfil sobe a foto já enquadrada');
assert.match(roomEdit, /void pickCover\(cropped\)/, 'sala sobe a foto já enquadrada');
assert.match(festa, /void pickRoomCover\(cropped\)/, 'criar sala sobe o banner já enquadrado');

// Editor: proporção do destino (capa 16:9), arrastar, zoom, saída do destino (capa 1200x675).
assert.match(crop, /aspectRatio: String\(ratio\)/, 'quadro na proporção do destino');
assert.match(profile, /ratio=\{16 \/ 9\}[\s\S]{0,80}outputWidth=\{1200\}/, 'capa 16:9 saída 1200');
assert.match(crop, /onPointerMove/, 'arrastar posiciona');
assert.match(crop, /type="range"[\s\S]{0,120}max=\{4\}/, 'zoom até 400%');
assert.match(crop, /canvas\.width = outputWidth;/, 'saída no tamanho do destino');
assert.match(crop, /imageOrientation: 'from-image'/, 'orientação da câmera respeitada');

// Matemática do recorte (espelho da função pura).
function coverCropRect(width, height, zoom, offsetX, offsetY, frameW) {
  const frameH = frameW * 9 / 16;
  const scale = Math.max(frameW / width, frameH / height) * Math.max(1, zoom);
  const srcW = frameW / scale; const srcH = frameH / scale;
  const cx = width / 2 - offsetX / scale; const cy = height / 2 - offsetY / scale;
  return { x: Math.min(Math.max(0, cx - srcW / 2), Math.max(0, width - srcW)),
           y: Math.min(Math.max(0, cy - srcH / 2), Math.max(0, height - srcH)), width: srcW, height: srcH };
}
const r = coverCropRect(4000, 3000, 1, 0, 0, 320);
assert.ok(Math.abs(r.width / r.height - 16 / 9) < 0.001, 'recorte é 16:9');
assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.width <= 4000.001 && r.y + r.height <= 3000.001, 'recorte dentro da foto');
const z = coverCropRect(4000, 3000, 2, 99999, 99999, 320);
assert.ok(z.x >= 0 && z.y >= 0 && z.x + z.width <= 4000.001 && z.y + z.height <= 3000.001, 'zoom+arrasto extremo não sai da foto');

console.log('capa-fundo-persiste: ok');
