import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ROOM_PAGE_SIZE,
  decodeRoomCursor,
  encodeRoomCursor,
  mergeRoomPages,
  pageRoomsLocally,
  roomCoverThumbUrl,
} from '../src/lib/roomListPerf.ts';

const now = 1_800_000_000_000;

function syntheticRooms(total) {
  // PRNG com seed fixa: simulação repetível, sem poluir produção.
  let seed = 42;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const topics = ['Bate-papo', 'Música', 'Filmes', 'Karaokê', 'Festa'];
  return Array.from({ length: total }, (_, i) => ({
    code: String(100000 + i),
    dbId: `room-${i}`,
    name: `Sala ${i} ${i % 17 === 0 ? 'Música ao vivo' : ''}`.trim(),
    topic: topics[i % topics.length],
    color: '#8b5cf6',
    isPrivate: i % 101 === 0,
    hasPassword: i % 13 === 0,
    hostName: `Host ${i % 250}`,
    hostUid: String(100000 + (i % 250)),
    createdAt: now - i * 1000,
    participants: Math.floor(rand() * 40),
    liveActivity: i % 7 === 0 ? 'ludo' : null,
    liveActivityAt: i % 7 === 0 ? now - 5000 : undefined,
    coverUrl: 'https://res.cloudinary.com/demo/image/upload/w_800,c_fill/sample.jpg',
  }));
}

function giftTotals(rooms) {
  return new Map(rooms.map((room, i) => [room.dbId, { total: (i * 37) % 5000, count: i % 20 }]));
}

function drainPages(rooms, query, totals) {
  const seen = [];
  let cursor = null;
  let requests = 0;
  do {
    const page = pageRoomsLocally(rooms, { ...query, cursor, limit: ROOM_PAGE_SIZE }, totals, now);
    requests += 1;
    seen.push(...page.rooms.map((room) => room.code));
    cursor = page.nextCursor;
    if (!page.hasMore) break;
    assert.ok(cursor, 'hasMore exige cursor');
    assert.ok(requests < 200, 'paginação não pode loopar');
  } while (cursor);
  return { seen, requests };
}

test('500/2000 salas: primeira página desenha o mesmo tanto', () => {
  for (const total of [500, 2000]) {
    const rooms = syntheticRooms(total);
    const totals = giftTotals(rooms);
    const started = performance.now();
    const page = pageRoomsLocally(
      rooms,
      { mode: 'popularidade', sort: 'calor', viewerUid: '999999' },
      totals,
      now,
    );
    const elapsed = performance.now() - started;
    assert.equal(page.rooms.length, ROOM_PAGE_SIZE);
    assert.equal(page.hasMore, true);
    assert.ok(decodeRoomCursor(page.nextCursor));
    // Tempo local de ordenação/filtro, não número de servidor.
    assert.ok(elapsed < 250, `página local lenta: ${elapsed.toFixed(1)}ms`);
    console.log(
      `simulação ${total} salas: render inicial ${page.rooms.length} cartões, ` +
        `1 requisição de página, filtro/ordenação local ${elapsed.toFixed(2)}ms`,
    );
  }
});

test('cursor percorre 500/2000 sem duplicar nem pular sala pública', () => {
  for (const total of [500, 2000]) {
    const rooms = syntheticRooms(total);
    const totals = giftTotals(rooms);
    const { seen, requests } = drainPages(
      rooms,
      { mode: 'popularidade', sort: 'calor', viewerUid: '999999' },
      totals,
    );
    const expected = rooms.filter((room) => !room.isPrivate).length;
    assert.equal(seen.length, expected);
    assert.equal(new Set(seen).size, seen.length, 'sem duplicados');
    assert.equal(requests, Math.ceil(expected / ROOM_PAGE_SIZE));
    console.log(`simulação ${total}: ${requests} páginas, ${seen.length} salas públicas, 0 duplicadas`);
  }
});

test('ordenação, categoria, busca e Jogos paginam no mesmo contrato', () => {
  const rooms = syntheticRooms(500);
  const totals = giftTotals(rooms);

  const riqueza = pageRoomsLocally(
    rooms,
    { mode: 'popularidade', sort: 'riqueza', viewerUid: '999999' },
    totals,
    now,
  );
  const totalsPage = riqueza.rooms.map((room) => totals.get(room.dbId).total);
  assert.deepEqual(totalsPage, [...totalsPage].sort((a, b) => b - a));

  const musica = drainPages(
    rooms,
    { mode: 'popularidade', sort: 'popular', topic: 'Música', viewerUid: '999999' },
    totals,
  );
  assert.ok(musica.seen.length > 0);
  assert.ok(
    musica.seen.every((code) => rooms.find((room) => room.code === code)?.topic === 'Música'),
  );

  const busca = pageRoomsLocally(
    rooms,
    { mode: 'popularidade', sort: 'calor', search: 'musica ao vivo', viewerUid: '999999' },
    totals,
    now,
  );
  assert.ok(busca.rooms.length > 0);
  assert.ok(busca.rooms.every((room) => room.name.includes('Música ao vivo')));

  const jogos = drainPages(
    rooms,
    { mode: 'jogos', sort: 'popular', viewerUid: '999999' },
    totals,
  );
  assert.ok(jogos.seen.length > 0);
  assert.ok(
    jogos.seen.every((code) => {
      const room = rooms.find((item) => item.code === code);
      return room.liveActivity === 'ludo' && room.participants > 0 && !room.isPrivate;
    }),
  );
});

test('privada alheia, suspensa e bloqueada não vazam na página', () => {
  const rooms = [
    ...syntheticRooms(30),
    {
      code: '900001', name: 'Privada alheia', topic: 'Festa', color: '#fff',
      isPrivate: true, hostName: 'Outro', hostUid: '200001', createdAt: now,
      participants: 99,
    },
    {
      code: '900002', name: 'Suspensa', topic: 'Festa', color: '#fff',
      isPrivate: false, hostName: 'Outro', hostUid: '200002', createdAt: now,
      participants: 98, roomBannedUntil: 'infinity',
    },
    {
      code: '900003', name: 'Bloqueada', topic: 'Festa', color: '#fff',
      isPrivate: false, hostName: 'Outro', hostUid: '200003', createdAt: now,
      participants: 97,
    },
  ];
  const page = pageRoomsLocally(
    rooms,
    {
      mode: 'popularidade', sort: 'popular', viewerUid: '100000',
      blockedUids: new Set(['200003']),
    },
    new Map(),
    now,
  );
  assert.ok(!page.rooms.some((room) => ['900001', '900002', '900003'].includes(room.code)));
});

test('merge preserva identidade de sala igual e atualiza só a alterada', () => {
  const rooms = syntheticRooms(50);
  const first = rooms.slice(0, ROOM_PAGE_SIZE);
  const changed = { ...first[3], participants: 39 };
  const merged = mergeRoomPages(first, [first[0], changed, rooms[30]], true);
  assert.equal(merged[0], first[0], 'sala igual reaproveita objeto p/ memo');
  assert.equal(merged.find((room) => room.code === changed.code).participants, 39);
  assert.equal(new Set(merged.map((room) => room.code)).size, merged.length);
});

test('cursor opaco e miniatura de capa no tamanho do cartão', () => {
  const room = syntheticRooms(1)[0];
  const cursor = encodeRoomCursor(room, { mode: 'popularidade', sort: 'calor' }, giftTotals([room]));
  assert.equal(decodeRoomCursor(cursor).code, room.code);
  assert.equal(decodeRoomCursor('cursor-quebrado'), null);
  assert.equal(
    roomCoverThumbUrl(room.coverUrl, 192),
    'https://res.cloudinary.com/demo/image/upload/w_192,h_192,c_fill,f_auto,q_auto/sample.jpg',
  );
  assert.equal(roomCoverThumbUrl('preset:neon'), undefined);
});

test('Festa/Planeta: skeleton fiel, cache, erro honesto e realtime econômico', () => {
  const festa = readFileSync('src/components/Festa.tsx', 'utf8');
  const planet = readFileSync('src/components/Planet.tsx', 'utf8');
  const api = readFileSync('src/lib/roomListApi.ts', 'utf8');
  const skeleton = readFileSync('src/components/RoomCardSkeleton.tsx', 'utf8');
  const css = readFileSync('src/components/room-skeleton.css', 'utf8');

  assert.match(skeleton, /festa-room-skeleton-card/);
  assert.match(css, /min-height: 8\.75rem/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /content-visibility: auto/);
  assert.match(festa, /loading && rooms\.length === 0 \? \(\s*<RoomCardSkeleton/);
  assert.match(festa, /loadError && rooms\.length === 0/);
  assert.match(festa, /Não consegui carregar as salas agora/);
  assert.match(festa, /ROOM_SEARCH_DEBOUNCE_MS/);
  assert.match(festa, /AbortController/);
  assert.match(festa, /IntersectionObserver/);
  assert.match(festa, /data-testid="festa-load-more-rooms"/);
  assert.match(festa, /const RoomCard = memo/);
  assert.doesNotMatch(festa, /SkeletonGrid/);
  assert.match(planet, /fetchRoomPage/);
  assert.match(planet, /<RoomCardSkeleton cards=\{3\} variant="compact" \/>/);
  assert.match(api, /room_list_public_v2/);
  assert.match(api, /ROOM_REALTIME_COALESCE_MS/);
  assert.match(api, /document\.hidden/);
  // Baseline final 88 preservada.
  assert.match(festa, /Criar minha sala/);
  assert.match(festa, /Atualizar lista/);
  assert.match(festa, /data-testid="festa-tab-jogos"/);
  assert.match(festa, /filterGameCinemaRooms\(visibleRooms\)/);
});

test('realtime reconcilia sem crescer e sala apagada some', () => {
  const mk = (i) => ({ code: String(100000 + i), name: `Sala ${i}`, topic: 'Música', color: '#8b5cf6', isPrivate: false, hostName: 'Host', hostUid: '100001', createdAt: i, participants: 1 });
  const current = Array.from({ length: 24 }, (_, i) => mk(i));
  const fresh = Array.from({ length: 24 }, (_, i) => mk(100 + i));
  assert.equal(mergeRoomPages(current, fresh, true).length, 24);
  const scrolled = Array.from({ length: 48 }, (_, i) => mk(i));
  assert.equal(mergeRoomPages(scrolled, fresh, true).length, 48);
});

test('miniatura só ancora host Cloudinary e preserva pasta', () => {
  assert.equal(roomCoverThumbUrl('https://res.cloudinary.com.evil.com/demo/image/upload/v1/a.jpg'), 'https://res.cloudinary.com.evil.com/demo/image/upload/v1/a.jpg');
  assert.match(roomCoverThumbUrl('https://res.cloudinary.com/demo/image/upload/img_2024/a.jpg'), /upload\/w_192[^/]*\/img_2024\/a\.jpg/);
});

test('lista que encolhe sem hasMore não deixa sala fantasma', () => {
  const mk = (i) => ({ code: String(200000 + i), name: `Sala ${i}`, topic: 'Música', color: '#8b5cf6', isPrivate: false, hostName: 'Host', hostUid: '100001', createdAt: i, participants: 1 });
  const current = Array.from({ length: 24 }, (_, i) => mk(i));
  assert.equal(mergeRoomPages(current, current.slice(0, 20), true, false).length, 20);
  assert.equal(mergeRoomPages(current, [], true, false).length, 0);
});

test('sala com senha não revela ocupantes nem presentes na página legada', () => {
  const room = {
    code: '900010', dbId: 'room-locked', name: 'Com senha', topic: 'Festa', color: '#fff',
    isPrivate: false, hasPassword: true, hostName: 'Outro', hostUid: '200010',
    createdAt: now, participants: 37,
  };
  const totals = new Map([['room-locked', { total: 9999, count: 9 }]]);
  const page = pageRoomsLocally(
    [room],
    { mode: 'popularidade', sort: 'popular', viewerUid: '100000' },
    totals,
    now,
  );
  assert.equal(page.rooms[0].participants, 0);
  assert.equal(page.giftTotals.has('room-locked'), false);
  const own = pageRoomsLocally(
    [room],
    { mode: 'popularidade', sort: 'popular', viewerUid: '200010' },
    totals,
    now,
  );
  assert.equal(own.rooms[0].participants, 37);
});

test('capa RPC passa pelo gate e miniatura só quando pedida', () => {
  const api = readFileSync('src/lib/roomListApi.ts', 'utf8');
  const cover = readFileSync('src/components/RoomCover.tsx', 'utf8');
  const planet = readFileSync('src/components/Planet.tsx', 'utf8');
  assert.match(api, /safeImageUrl\(rawCover\)/);
  assert.match(api, /rawCover\.startsWith\('preset:'\)/);
  assert.doesNotMatch(cover, /thumbWidth = 192/);
  assert.match(planet, /thumbWidth=\{192\}/);
});
