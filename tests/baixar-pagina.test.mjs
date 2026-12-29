import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'

const html = readFileSync(new URL('../public/baixar.html', import.meta.url), 'utf8')
const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'))

for (const text of ['Fallou Chat Voice', 'Salas de voz ao vivo', 'Baixar Fallou.apk', '/downloads/Fallou.apk', '0.1.3', 'Android 7', '18+', 'Astuto', 'Carismático', 'Apaixonado', 'Energético', 'Misterioso', 'Ousado', 'prefers-reduced-motion']) {
  assert.ok(html.includes(text), `baixar.html sem: ${text}`)
}
assert.ok(!/play store/i.test(html), 'nao imitar Play Store')
const rain = html.match(/<div class="pet-rain" aria-hidden="true">([\s\S]*?)<\/div>/)?.[1] ?? ''
assert.ok(rain, 'chuva de pets presente e aria-hidden')
const rainImgs = rain.match(/<img /g)?.length ?? 0
assert.ok(rainImgs >= 6 && rainImgs <= 14, `chuva leve: ${rainImgs} elementos`)
let rainBytes = 0
for (const pet of ['astuto', 'carismatico', 'apaixonado', 'energetico', 'misterioso', 'ousado']) {
  assert.ok(rain.includes(`/pets/${pet}.webp`), `chuva sem pet ${pet}`)
  rainBytes += statSync(new URL(`../public/pets/${pet}.webp`, import.meta.url)).size
}
assert.ok(rainBytes < 50_000, `chuva leve: ${rainBytes} bytes`)
assert.ok(!rain.includes('constelacao-'), 'chuva nao usa moldura pesada')
for (const m of rain.matchAll(/--rain-opacity:([\d.]+)/g)) assert.ok(Number(m[1]) <= 0.5, 'chuva discreta')
assert.ok(!/\.jxl|image\/jxl/i.test(html), 'sem JXL forcado sem fallback')
assert.ok(html.includes('.pet-rain{position:absolute') && html.includes('pointer-events:none'), 'chuva atras e sem capturar toque')
assert.ok(html.includes('@keyframes pet-rain-fall') && html.includes('translate3d'), 'chuva so transform/opacity')
assert.ok(html.includes('.pet-rain img{top:var(--rain-top'), 'reduced-motion para a chuva')
assert.ok(html.includes('/pet-oficial-transparente.webp'), 'hero usa pet transparente WebP')
assert.ok(!html.includes('class="logo"'), 'sem logo quadrado no topo')
const pet = new URL('../public/pet-oficial-transparente.webp', import.meta.url)
assert.ok(existsSync(pet) && statSync(pet).size < 30_000, 'pet transparente leve')
const petBytes = readFileSync(pet)
assert.equal(petBytes.toString('ascii', 0, 4), 'RIFF', 'pet WebP')
assert.ok(petBytes.includes(Buffer.from('ALPH')) || petBytes.includes(Buffer.from('VP8L')), 'pet WebP com alpha')
for (const text of ['Assim é uma sala de voz', 'Prévia ilustrada', 'Dono da sala', 'Cadeira livre', 'Mutado', 'sem usuários reais', 'speaking-ring', 'mic-badge']) {
  assert.ok(html.includes(text), `sala previa sem: ${text}`)
}
assert.ok(!/online agora|pessoas online/i.test(html), 'nao fingir gente ao vivo')
const apk = new URL('../public/downloads/Fallou.apk', import.meta.url)
assert.ok(existsSync(apk) && statSync(apk).size > 500_000, 'APK presente')
assert.ok(vercel.rewrites.some((r) => r.source === '/baixar' && r.destination === '/baixar.html'), 'rewrite /baixar')
const spa = vercel.rewrites.find((r) => r.destination === '/index.html')
assert.ok(spa.source.includes('apk'), 'SPA nao captura .apk')
console.log('baixar-pagina ok')
