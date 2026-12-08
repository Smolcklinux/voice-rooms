/**
 * Moldura animada de avatar (LottieFiles).
 *
 * As molduras novas da loja ("Moldura alada dourada", "Moldura de
 * estrelas douradas" e "Moldura real dourada") são animações gratuitas
 * do LottieFiles, baixadas e guardadas em `public/animated-frames/` —
 * nunca hotlink. Autores, páginas e licença em
 * `public/animated-frames/ATRIBUICAO.txt`; a licença de todas é a
 * Lottie Simple License. O player é o `lottie-web` light, o mesmo dos
 * presentes e dos emojis animados. Os JSONs são autocontidos (as
 * imagens PNG da animação estão embutidas como data URI), por isso
 * não precisam de nenhum outro arquivo.
 *
 * A animação fica por cima da foto, em loop, um pouco maior que o
 * avatar — o anel abraça a foto e as asas/estrelas passam por fora
 * dela. Se o JSON falhar ou não carregar, não aparece nada (o avatar
 * continua intacto, sem moldura). Com "reduzir movimento" ativado,
 * mostra só o primeiro quadro parado.
 */
import { useEffect, useRef, useState } from 'react';
import lottie from 'lottie-web/build/player/lottie_light';

function reducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** Cache dos JSONs já buscados (um por moldura). */
const frameLottieCache = new Map<string, Promise<unknown>>();

function loadFrameLottie(file: string): Promise<unknown> {
  const cached = frameLottieCache.get(file);
  if (cached) return cached;
  const p = fetch(`/animated-frames/${file}`).then((r) => {
    if (!r.ok) throw new Error(`moldura animada ${file} não encontrada`);
    return r.json() as Promise<unknown>;
  });
  // Falha não fica cacheada: sem isso, um download que falhou uma vez
  // (rede fora do ar) deixava a moldura sem aparecer para sempre, até
  // recarregar o app.
  p.catch(() => {
    if (frameLottieCache.get(file) === p) frameLottieCache.delete(file);
  });
  frameLottieCache.set(file, p);
  return p;
}

/** Animação Lottie por cima da foto do avatar. Some se falhar. */
export function FrameLottieOverlay({ file }: { file: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  // Se a mesma instância passar a mostrar outra moldura, recomeça a
  // tentativa em vez de herdar o estado da moldura anterior.
  useEffect(() => {
    setFailed(false);
  }, [file]);
  useEffect(() => {
    if (!hostRef.current || failed) return;
    let alive = true;
    let anim: ReturnType<typeof lottie.loadAnimation> | null = null;
    loadFrameLottie(file)
      .then((data) => {
        if (!alive || !hostRef.current) return;
        anim = lottie.loadAnimation({
          container: hostRef.current,
          renderer: 'svg',
          loop: true,
          autoplay: !reducedMotion(),
          animationData: data as object,
        });
        // Movimento reduzido: mostra o primeiro quadro parado — a
        // moldura aparece, sem animar.
        if (reducedMotion()) anim.goToAndStop(0, true);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
      anim?.destroy();
    };
  }, [file, failed]);
  if (failed) return null;
  return <div ref={hostRef} className="avatar-frame-lottie-anim" aria-hidden />;
}
