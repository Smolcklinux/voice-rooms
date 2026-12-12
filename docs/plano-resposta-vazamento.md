# Plano de resposta a vazamento de dados — Fallou Chat Voice

Documento interno. Base: LGPD art. 48 + Resolução CD/ANPD nº 15/2024
(Regulamento de Comunicação de Incidente de Segurança).

## Quando comunicar (obrigatório)

Comunicar à ANPD **e** aos usuários afetados quando o incidente puder
causar **risco ou dano relevante** (art. 48 da LGPD; art. 5º da
Resolução 15/2024): afeta significativamente os titulares e envolve,
por exemplo, dado sensível, de criança/adolescente/idoso, financeiro,
de autenticação (senhas, tokens), protegido por sigilo ou em larga
escala. Na dúvida, comunicar — a comunicação preliminar pode ser
complementada depois.

## Prazos (não esperar resolver para avisar)

- **3 dias úteis** contados de quando o controlador souber que o
  incidente afetou dados pessoais (art. 6º ANPD; art. 9º titulares).
  Agente de pequeno porte: prazos em dobro (6 dias úteis) — confirmar
  o enquadramento com advogado antes de contar com o dobro.
- Comunicação preliminar incompleta pode ser complementada em até
  **20 dias úteis**.
- Manter registro do incidente por no mínimo **5 anos**.

## Passo a passo

1. **Conter (horas):** revogar chaves vazadas (Supabase, LiveKit,
   Cloudinary, VAPID), fechar a brecha (RLS, endpoint, preset),
   forçar logout se sessão/token vazou. Guardar evidências (logs,
   prints, horários) antes de apagar qualquer coisa.
2. **Avaliar (mesmo dia):** quais dados, de quantas pessoas, desde
   quando, quem pode ter acessado. Anotar o momento em que se soube
   (é dele que o prazo conta).
3. **Comunicar a ANPD** pelo formulário/peticionamento eletrônico no
   site oficial da ANPD (gov.br/anpd, área de incidente de segurança),
   com: descrição do incidente, dados afetados, titulares envolvidos,
   medidas de contenção, riscos e contato do encarregado.
4. **Comunicar os usuários afetados** em linguagem simples, pelo canal
   oficial do app e e-mail quando houver: o que aconteceu, quais dados,
   o que já foi feito, o que a pessoa deve fazer (trocar senha, atenção
   a golpes) e o contato do encarregado.
5. **Corrigir e registrar:** causa raiz, correção aplicada, lições;
   guardar o registro por 5 anos. Se houver crime (invasão, extorsão),
   registrar boletim de ocorrência.

## Responsáveis

- Encarregado de dados (DPO): [PREENCHER nome/e-mail — constantes em
  src/lib/admin.ts]
- Decisão de comunicar: [PREENCHER — dono do app]
- Advogado de apoio: [PREENCHER]

## Modelo curto de aviso ao usuário

"Detectamos um acesso não autorizado aos nossos sistemas em
[data]. Os dados afetados foram [lista]. Já [medidas tomadas].
Recomendamos [trocar a senha / ficar atento a mensagens falsas em
nosso nome]. A equipe do Fallou nunca pede sua senha. Dúvidas:
[contato do encarregado]. Pedimos desculpas pelo transtorno."
