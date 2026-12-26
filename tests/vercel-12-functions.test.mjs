import assert from 'node:assert/strict'; import fs from 'node:fs';
const f=fs.readdirSync('api').filter(x=>x.endsWith('.ts')&&!x.startsWith('_'));
assert.ok(f.length<=12,`Vercel Hobby max 12 functions, got ${f.length}: ${f}`);
assert.ok(!f.includes('youtube-search.ts'));
assert.match(fs.readFileSync('api/rooms.ts','utf8'),/youtubeSearchHandler/);
assert.match(fs.readFileSync('vercel.json','utf8'),/\/api\/youtube-search/);
console.log('ok vercel-12-functions',f.length);
