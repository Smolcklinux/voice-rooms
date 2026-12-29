// Materializa os binários da página /baixar (APK + imagens dos pets) a partir
// dos .b64 versionados, para o push pelo conector GitHub (só texto) funcionar.
// Roda no prebuild; em produção a Vercel gera os arquivos antes do vite build.
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

const root = new URL('../assets-baixar/', import.meta.url).pathname
const pub = new URL('../public/', import.meta.url).pathname
let count = 0
for (const entry of readdirSync(root, { recursive: true })) {
  const rel = String(entry)
  if (!rel.endsWith('.b64')) continue
  const src = join(root, rel)
  const dest = join(pub, rel.slice(0, -4))
  mkdirSync(dirname(dest), { recursive: true })
  writeFileSync(dest, Buffer.from(readFileSync(src, 'utf8'), 'base64'))
  count++
}
console.log(`materialize-baixar: ${count} arquivos`)
