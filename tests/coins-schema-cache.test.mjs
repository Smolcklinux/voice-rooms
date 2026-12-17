import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Produção 2026-12-17 (conta de teste Trem): erro de schema cache do
// PostgREST na coluna profiles.coins. A 048 fechou coins ao cliente
// (fora do SELECT público) e o ouro de verdade virou saldo do
// servidor (054/055); o cliente ainda mandava coins: 1000 nos
// inserts de perfil e coins: gold no syncGoldXp, derrubando a
// chamada inteira. Correção: cliente nunca envia coins — o DEFAULT
// 1000 do schema cobre o insert e XP/nível sincronizam sozinhos.
const db = readFileSync('src/lib/db.ts', 'utf8');
const schema = readFileSync('supabase/schema.sql', 'utf8');
const m048 = readFileSync('supabase/migrations/048_dados_pessoais.sql', 'utf8');

assert.doesNotMatch(db, /coins:\s*1000/);
assert.doesNotMatch(db, /coins:\s*gold/);
assert.match(db, /\.update\(\{ xp, level: levelFromXp\(xp\)\.level \}\)/);
// DEFAULT continua existindo: insert sem coins nasce com 1000.
assert.match(schema, /coins integer not null default 1000/);
// A 048 mantém coins fora da leitura pública (não reabrir a coluna).
assert.match(m048, /revoke select on public\.profiles from anon, authenticated;/);
const grant = m048.match(/grant select \(([\s\S]*?)\) on public\.profiles/);
assert.ok(grant && !/\bcoins\b/.test(grant[1]));
console.log('coins-schema-cache ok');
