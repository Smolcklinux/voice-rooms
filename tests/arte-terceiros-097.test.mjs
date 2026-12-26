// Loja 097, lote complementar (veto condicional do fiscal 74/100):
// arte nova do slot NÃO muda quem já comprou — nem na tela dos
// OUTROS. Terceiro resolve o snapshot do dono
// (shop_frame_art_owned(p_uid)) no AvatarBadge via ownerUid;
// compra nova vê a arte nova; sem snapshot (legado/grant) e erro
// de RPC caem para a arte atual sem quebrar o avatar; cache por
// uid impede N+1 em sala cheia.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  canonicalOwnerUid,
  createOwnerArtCache,
  decideOwnerArt,
  isSyntheticFrameId,
  ownerArtFrameId,
  snapshotDiffersFromCurrent,
} from '../src/lib/ownerFrameArtLogic.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

/* ---- cenário da regra 1: slot trocou de arte depois da compra ---- */
// Dono B comprou frame-natal quando a arte era a original (base);
// UID 1 trocou o slot para a arte do painel (source nova). Conta C
// comprou DEPOIS da troca: snapshot dela é a arte nova.
const arteAtual = { imageUrl: null, sourceFrameId: 'frame-jardim-astral', frameScale: 156, frameCenter: [49.1, 54.5] };
const snapshotAntigoB = {
  slotId: 'frame-natal', name: 'Moldura de Natal', artKind: 'base',
  art: { imageUrl: null, sourceFrameId: null, frameScale: 160, frameCenter: [50, 50] },
};
const snapshotNovoC = {
  slotId: 'frame-natal', name: 'Moldura de Natal', artKind: 'source',
  art: { ...arteAtual },
};

// Terceiro vendo B: snapshot (arte antiga), não a vitrine.
assert.equal(decideOwnerArt(snapshotAntigoB, arteAtual).kind, 'snapshot',
  'terceiro vê a arte antiga do dono após a troca do slot');
assert.equal(ownerArtFrameId('100001', 'frame-natal'), 'frame-natal#dono-100001');
// Terceiro vendo C (compra nova): arte nova = vitrine, sem sintético.
assert.equal(decideOwnerArt(snapshotNovoC, arteAtual).kind, 'current',
  'compra nova vê a arte nova');
// Sem snapshot (posse legada/grant de painel): arte atual, honesto.
assert.equal(decideOwnerArt(null, arteAtual).kind, 'current',
  'sem snapshot cai na arte atual');
assert.equal(decideOwnerArt(undefined, arteAtual).kind, 'current');
// Snapshot base × vitrine base: mesma arte original (sentinela
// 160/[50,50] do servidor não é diferença de arte).
assert.equal(snapshotDiffersFromCurrent(snapshotAntigoB.art,
  { imageUrl: null, sourceFrameId: null, frameScale: 128, frameCenter: [50, 50] }), false);
// Mesma fonte, encaixe diferente: difere (comprador veste o encaixe dele).
assert.equal(snapshotDiffersFromCurrent(snapshotNovoC.art,
  { ...arteAtual, frameScale: 170 }), true);
// Imagem subida trocada por outra imagem: difere.
assert.equal(snapshotDiffersFromCurrent(
  { imageUrl: 'https://res.cloudinary.com/dz6aer3tp/image/upload/fallou/1/frame/frame-aaa111.png', sourceFrameId: null, frameScale: 160, frameCenter: [50, 50] },
  { imageUrl: 'https://res.cloudinary.com/dz6aer3tp/image/upload/fallou/1/frame/frame-bbb222.png', sourceFrameId: null, frameScale: 160, frameCenter: [50, 50] }), true);

/* ---- uid canônico / id sintético ---- */
assert.equal(canonicalOwnerUid('100001'), '100001');
assert.equal(canonicalOwnerUid(1), '1');
assert.equal(canonicalOwnerUid('01'), null);
assert.equal(canonicalOwnerUid(''), null);
assert.equal(canonicalOwnerUid(null), null);
assert.equal(canonicalOwnerUid('abc'), null);
assert.ok(isSyntheticFrameId('frame-natal#dono-100001'));
assert.ok(!isSyntheticFrameId('frame-natal'));

/* ---- cache por uid: dedupe, teto de concorrência, TTL, erro ---- */
{
  let calls = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  const cache = createOwnerArtCache(async (uid) => {
    calls += 1;
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 5));
    inFlight -= 1;
    return { status: 'server', frames: [{ ...snapshotAntigoB, slotId: 'frame-natal' }] };
  });
  // Sala cheia: 15 cadeiras, 15 donos, cada um desenhado 3x
  // (cadeira + lista + chat) ao mesmo tempo.
  const uids = Array.from({ length: 15 }, (_, i) => String(100001 + i));
  const results = await Promise.all(uids.flatMap((u) => [cache.get(u), cache.get(u), cache.get(u)]));
  assert.equal(calls, 15, '1 RPC por dono, dedupe entre cadeiras/listas (sem N+1)');
  assert.ok(maxInFlight <= 4, `teto de concorrência respeitado (máx ${maxInFlight})`);
  assert.ok(results.every((m) => m?.get('frame-natal')?.artKind === 'base'));
  // Segunda rodada dentro do TTL: nenhuma RPC nova.
  await Promise.all(uids.map((u) => cache.get(u)));
  assert.equal(calls, 15, 'cache por uid reaproveita dentro do TTL');
}
{
  // Erro de RPC: resolve null (fallback arte atual), nunca rejeita,
  // e não martela a RPC a cada render (TTL de erro).
  let calls = 0;
  let now = 1_000_000;
  const cache = createOwnerArtCache(async () => {
    calls += 1;
    throw new Error('rpc caiu');
  }, { now: () => now });
  assert.equal(await cache.get('100001'), null, 'erro de RPC não quebra a tela');
  assert.equal(await cache.get('100001'), null);
  assert.equal(calls, 1, 'falha fica em cache curto, sem martelar');
  now += 31_000;
  assert.equal(await cache.get('100001'), null);
  assert.equal(calls, 2, 'depois do TTL de erro tenta de novo');
  // RPC ausente (migração não aplicada) idem: fallback, sem rejeitar.
  const missing = createOwnerArtCache(async () => ({ status: 'missing' }));
  assert.equal(await missing.get('100001'), null);
  // Uid inválido nem chama a RPC.
  let invalidCalls = 0;
  const invalid = createOwnerArtCache(async () => { invalidCalls += 1; return { status: 'server', frames: [] }; });
  assert.equal(await invalid.get('01'), null);
  assert.equal(invalidCalls, 0);
}

/* ---- integração no cliente: fonte certa, cobertura, fallback ---- */
const ownerLib = read('src/lib/ownerFrameArt.ts');
assert.match(ownerLib, /loadOwnedFrameArt/, 'snapshot vem de shop_frame_art_owned via loadOwnedFrameArt');
assert.match(ownerLib, /currentShopFrameArt/, 'só slot de loja resolve snapshot (resto nem chama RPC)');
assert.match(ownerLib, /registerOwnerFrameArtItem/, 'sintético registrado fora do catálogo');
assert.doesNotMatch(ownerLib, /upload_preset|VITE_CLOUDINARY_UPLOAD_PRESET|unsigned/i,
  'sem cloudinary unsigned no lote');

const icons = read('src/components/icons.tsx');
assert.match(icons, /ownerUid\?: string \| number/, 'AvatarBadge aceita o dono da moldura');
assert.match(icons, /resolveOwnerFrameId\(ownerUid, frameId\)/, 'AvatarBadge resolve o snapshot do dono');
assert.match(icons, /onShopFramesCatalogChange/, 're-decide quando a vitrine carrega');
assert.match(icons, /effectiveFrameId/, 'desenha pela arte resolvida, com fallback no slot');

const accessories = read('src/lib/accessories.ts');
assert.match(accessories, /registerOwnerFrameArtItem/, 'registro de terceiros separado da vitrine');
assert.match(accessories, /baseFrameId/, 'arte base resolve pelo catálogo, não pelo override');
assert.match(accessories, /frameId\.includes\('#'\)/, 'id sintético recusado em banco/wire');

const shopLib = read('src/lib/shopFrames.ts');
assert.match(shopLib, /export function snapshotArtItem/, 'item sintético compartilhado dono/terceiros');
assert.match(shopLib, /export function currentShopFrameArt/, 'arte atual da vitrine para comparar');
assert.match(shopLib, /shop_frame_art_owned/, 'contrato RPC existente, sem migração nova');

// Cobertura: sala/cadeira, perfil alheio e listas passam o dono.
for (const [file, needle, label] of [
  ['src/components/RoomView.tsx', 'ownerUid={peer.meta.uid}', 'cadeira da sala'],
  ['src/components/RoomView.tsx', 'ownerUid={p.meta.uid}', 'plateia/listas da sala'],
  ['src/components/RoomView.tsx', 'ownerUid={sender?.meta.uid}', 'chat da sala'],
  ['src/components/RoomLudo.tsx', 'ownerUid={info.uid}', 'cadeirinha do Ludo'],
  ['src/components/UserProfile.tsx', 'ownerUid={person.uid}', 'perfil alheio'],
  ['src/components/Planet.tsx', 'ownerUid={u.uid}', 'listas do Planeta'],
  ['src/components/Festa.tsx', 'ownerUid={contact.uid}', 'contatos da Festa'],
  ['src/components/FollowList.tsx', 'ownerUid={c.uid}', 'seguir/seguidores'],
  ['src/components/Mensagem.tsx', 'ownerUid={c.uid}', 'lista de mensagens'],
  ['src/components/Momento.tsx', 'ownerUid={uid}', 'autor nos Momentos'],
  ['src/components/Momento.tsx', 'ownerUid={p.uid}', 'comentário nos Momentos'],
  ['src/components/AdminPanel.tsx', 'ownerUid={target.uid}', 'painel /pn'],
  ['src/components/EuTab.tsx', 'ownerUid={profile.uid}', 'Eu (próprio dono)'],
]) {
  assert.ok(read(file).includes(needle), `${label}: ${file} passa ${needle}`);
}

console.log('arte-terceiros-097 OK');
