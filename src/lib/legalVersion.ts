/**
 * Versão vigente dos Termos/Política (data da última atualização, ISO).
 * O aceite do usuário é registrado com data, hora e esta versão
 * (conta local + profiles.terms_* na nuvem, migração 022). Ao mudar os
 * textos de forma relevante, atualize esta constante: quem aceitou uma
 * versão anterior verá a folha de novo aceite na próxima abertura.
 *
 * Mora fora de legal.ts de propósito: auth.ts só precisa da versão, e
 * importar de legal.ts arrastava os textos inteiros (~21 KB) para o
 * JavaScript inicial de quem já está logado.
 */
export const LEGAL_VERSION = '2026-12-22';
