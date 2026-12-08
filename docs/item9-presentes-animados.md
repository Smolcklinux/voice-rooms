# Item 9 — Presentes animados e efeitos de entrada (instrução do Gabriel, 2026-12-07)

> "Os presentes animados podem vir de sites gratuitos, com animação E barulhos engraçados."

## Entrega v1 (2026-12-07) — fallback aprovado, SEM esperar download

O Gabriel pediu para entregar imediatamente: cada presente com a SUA animação
CSS/SVG própria em tela cheia + o SEU som sintetizado via WebAudio
(`src/lib/fx.ts`, `src/components/GiftAnimation.tsx`, `src/components/GiftOverlay.tsx`).
Sobreposição grande com remetente em destaque, destinatário e combo (x2, x3...);
prévia da animação na loja; chaves "Efeito de entrada" e "Som dos presentes" na
sala + botão de mudo rápido; efeito de entrada de quem sobe ao palco com
acessório equipado; respeita "reduzir movimento".

## Troca futura (arquivos já baixados e guardados)

Lottie JSONs e MP3s já baixados e validados estão em
`~/workspace/item9-downloads/` (lista completa com fontes e licenças no
`README.md` de lá). Para trocar: JSONs vão para `public/lottie/`; MP3s precisam
ser embutidos como base64 em `.ts` ou subir pela interface web do GitHub
(o snapshot-push não aceita binários).

Aplicar quando chegar no item 9 (depois do bloqueio, denúncia, mensagens de voz e chamada 1 a 1).

## Animações — LottieFiles (gratuitas, JSON)
- Baixar arquivos JSON de animações Lottie gratuitas para `public/lottie/`.
- Renderizar com `lottie-web` (dependência leve).
- Escolher animações engraçadas e adequadas a presentes (ex.: bichinho dançando, coroa, explosão de confete, personagem rindo).

## Sons — Freesound ou Pixabay (licença CC0 ou gratuita)
- Baixar MP3s pequenos para `public/sounds/` (cada som < 200 KB).
- Ex.: risada, "boing", aplauso, som de moeda.

## Regras (não negociáveis)
- Usar SÓ arquivos com licença gratuita clara (CC0 ou gratuita para uso comercial).
- BAIXAR os arquivos para o repo — nunca fazer hotlink de URL externa (links morrem e mudam).
- Manter tudo leve: cada animação < 200 KB, total pequeno (plano gratuito da Vercel).
- Dar crédito ao autor/fonte no README e, se a licença exigir, nos créditos do app.
- Respeitar "reduzir movimento" (sem animação quando o sistema pedir) e ter botão de mudo.
- O som toca só ao receber o presente, em volume baixo.
- Se um site bloquear o download ou a licença não estiver clara, descartar aquele arquivo e usar animação CSS/SVG própria como fallback.
- Não copiar nada com marca, personagem famoso ou copyright duvidoso.

## Resto do item 9 (inalterado)
- Animação grande sobre a sala ao receber presente (nomes de quem enviou/recebeu, combo em sequência).
- Efeito de entrada de quem sobe ao palco com acessório de "Efeito de Entrada" equipado.
