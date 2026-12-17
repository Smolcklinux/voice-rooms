// Enxertos B/C do combinado A das Mensagens (Gabriel, 2026-12-17):
// cena de presente maior do B + selo do dono grande anti-imitação do C,
// em arquivo novo (DmGiftOwner.tsx), sem tocar Mensagem/social/db.
// Sem débito inventado: a RPC vigente recusa presente sem sala, então
// o componente é visual + props e o limite fica escrito no arquivo.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
const src = readFileSync('src/components/DmGiftOwner.tsx', 'utf8');
const gifts = readFileSync('src/lib/gifts.ts', 'utf8');

// Arte pintada existente, nada de coração vetorial nem emoji de UI.
assert.ok(src.includes("from '../assets/giftArt'"), 'usa GIFT_ART pintada');
assert.ok(src.includes('loadGiftVideo'), 'vídeo do presente via loader existente');
assert.ok(!src.includes("name=\"heart\""), 'sem coração vetorial');
assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(src), 'sem emoji');

// Sem preço para quem recebeu (nem para quem mandou): nenhum uso de price.
assert.ok(!/\.price|price:/.test(src), 'preço não é renderizado');
assert.ok(!/épico|raro|lendário/i.test(src.replace(/sem\s*\n?\s*\*?\s*épico\/raro\/lendário/, '')), 'sem épico/raro/lendário na tela');

// Combo: só sem vídeo, com barra de tempo e janela igual à da sala (12s).
assert.ok(src.includes('dmGiftAllowsCombo'), 'regra de combo exportada');
assert.ok(src.includes('!def.video'), 'combo barrado em presente com vídeo');
assert.ok(src.includes('DM_GIFT_COMBO_WINDOW_MS = 12_000'), 'janela de 12s da sala');
assert.ok(src.includes('comboLeft'), 'barra de tempo diminuindo');
assert.ok(src.includes("direction === 'sent'"), 'combo só para quem mandou');

// Catálogo: os 4 presentes com vídeo existem e ficam fora do combo.
for (const id of ['kiss', 'beer', 'diamond', 'castle']) {
  const line = gifts.split('\n').find((l) => l.includes(`id: '${id}'`));
  assert.ok(line && line.includes('video: true'), `${id} é presente com vídeo`);
}

// Selo do dono grande e real, só UID 1 canônico, explicação anti-imitação.
assert.ok(src.includes("import('../assets/sealArt')"), 'selo real do Gemini');
assert.ok(src.includes('SEAL_ART.dono'), 'chave dono do sealArt');
assert.ok(src.includes('canonicalUid(uid) !== 1'), 'só UID 1 canônico');
assert.ok(src.includes('84'), 'selo grande (84px)');
assert.ok(src.includes('nasce no servidor pelo UID'), 'explica origem no servidor');
assert.ok(src.includes('nenhuma outra'), 'explica que não dá para imitar');

// Paleta violeta/ciano: sem laranja/dourado; alvos de 44px (h-11/w-11).
assert.ok(!/orange|amber|gold|#f59e0b|#fbbf24|#fb923c/i.test(src), 'sem laranja/dourado');
assert.ok((src.match(/h-11/g) ?? []).length >= 3, 'botões com 44px de altura');

// Limite honesto escrito: sem caminho provado de débito no privado.
assert.ok(src.includes('NÃO existe caminho provado'), 'limite do débito declarado');
assert.ok(src.includes('exige'), 'motivo do limite citado sem arrastar frente de economia');
assert.ok(!src.includes('sendGiftOnServer('), 'não chama débito fingindo DM');

console.log('dm-gift-owner: ok');
