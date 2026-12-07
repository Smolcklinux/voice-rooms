import { Icon } from './icons';
import type { IconName } from './icons';
import Mascot from './Mascot';

/**
 * Estado simples das abas Momento e Mensagem nesta parte: o conteúdo
 * completo delas vem na Parte 3. Nada aqui inventa dados — só informa
 * o que chega e quando.
 */
export default function ComingSoon({
  title,
  icon,
  text,
}: {
  title: string;
  icon: IconName;
  text: string;
}) {
  return (
    <div className="min-h-full bg-ink pb-24">
      <header className="border-b border-paper/10 bg-ink/90">
        <div className="mx-auto max-w-3xl px-4 py-3">
          <h1 className="text-xl font-bold leading-tight text-paper">{title}</h1>
        </div>
      </header>
      <main className="mx-auto flex max-w-3xl flex-col items-center px-4 pt-16 text-center">
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-paper/10 text-mist">
          <Icon name={icon} size={30} />
        </span>
        <p className="mt-4 text-lg font-bold text-paper">Em breve nesta versão</p>
        <p className="mt-2 max-w-sm text-sm leading-relaxed text-faint/70">{text}</p>
        <div className="mt-6">
          <Mascot size={72} />
        </div>
      </main>
    </div>
  );
}
