# Créditos e licenças de código aberto

Ainda não existe tela de créditos/licenças no aplicativo; este
arquivo é o registro até a tela existir. Ao criar a tela, copiar
estas entradas para ela.

## Ludo — arquitetura da engine

A engine pura do Ludo (`src/lib/ludoEngine.ts`) e os componentes
que a consomem (`src/components/RoomLudo.tsx`,
`src/components/Ludo.tsx`) adaptam a arquitetura de
[Petit Renne](https://github.com/ninjaprox/petit-reindeer)
(commit `d4afcf9112bacdc7fc1918cde79a3ffac532362b`): estado
imutável, dado como parâmetro, movimentos legais calculados à
parte. Geometria (anel de 52, centro 56), regra sem captura,
arte, marca e transporte são do Fallou; nenhum asset, cena 3D ou
código de rede do projeto original foi copiado.

MIT License

Copyright (c) 2026 Vinh Nguyen

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
