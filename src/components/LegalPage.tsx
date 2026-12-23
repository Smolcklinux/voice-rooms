import { PRIVACY_DOC, TERMS_DOC, type LegalDoc } from '../lib/legal';

/**
 * Páginas públicas, sem login: /termos, /privacidade e /excluir-conta.
 * Acessíveis por link direto (lojas de app e quem ainda não tem conta
 * precisam ler antes de cadastrar). HTML semântico, foco visível e
 * contraste do tema; nada aqui exige conta nem coleta dado.
 */

function DocBody({ doc }: { doc: LegalDoc }) {
  return (
    <>
      <h1 className="mt-3 text-2xl font-bold text-paper">{doc.title}</h1>
      <p className="mt-1 text-sm text-faint">Última atualização: {doc.updatedAt}</p>
      <p className="mt-4 text-base leading-relaxed text-paper/90">{doc.intro}</p>
      {doc.sections.map((s) => (
        <section key={s.heading} className="mt-6" aria-label={s.heading}>
          <h2 className="text-lg font-semibold text-paper">{s.heading}</h2>
          {s.paragraphs.map((p, i) => (
            <p key={i} className="mt-2 text-base leading-relaxed text-paper/90">
              {p}
            </p>
          ))}
        </section>
      ))}
    </>
  );
}

export default function LegalPage({ kind }: { kind: 'terms' | 'privacy' | 'delete' }) {
  return (
    <div className="min-h-full overflow-y-auto bg-ink">
      <main className="mx-auto w-full max-w-2xl px-5 py-8">
        <a
          href="/"
          className="text-sm font-medium text-faint underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-brand"
        >
          ← Fallou Chat Voice
        </a>
        {kind === 'terms' && <DocBody doc={TERMS_DOC} />}
        {kind === 'privacy' && <DocBody doc={PRIVACY_DOC} />}
        {kind === 'delete' && (
          <>
            <h1 className="mt-3 text-2xl font-bold text-paper">Excluir minha conta</h1>
            <p className="mt-4 text-base leading-relaxed text-paper/90">
              Você pode excluir sua conta do Fallou Chat Voice a qualquer momento, de
              graça, dentro do aplicativo. O aplicativo é somente para maiores de 18
              anos.
            </p>
            <h2 className="mt-6 text-lg font-semibold text-paper">Como excluir</h2>
            <ol className="mt-2 list-decimal space-y-2 pl-6 text-base leading-relaxed text-paper/90">
              <li>Entre na sua conta no aplicativo.</li>
              <li>
                Abra a aba <strong>Eu</strong>, toque na engrenagem de configurações e
                depois em <strong>Excluir minha conta</strong>.
              </li>
              <li>
                Na primeira etapa, confira o que será apagado e, se quiser, baixe antes
                uma cópia dos seus dados em arquivo JSON.
              </li>
              <li>
                Na segunda etapa, confirme que é você: com a senha da conta ou com o
                código enviado ao e-mail da conta (contas Google).
              </li>
              <li>Confirme a exclusão. Ela é definitiva e não tem volta.</li>
            </ol>
            <h2 className="mt-6 text-lg font-semibold text-paper">O que é apagado</h2>
            <p className="mt-2 text-base leading-relaxed text-paper/90">
              Seu perfil, foto e capas, sua sala, mensagens privadas e de sala,
              publicações, curtidas, comentários e reações do Momento, seguidores e
              pessoas que você segue, família, presentes, saldo de cristais e ouros,
              itens da mochila, tarefas, bloqueios, denúncias feitas por você,
              inscrições de notificação, fotos e áudios enviados e o seu login. Suas
              sessões em outros aparelhos são encerradas e o seu número de conta (UID)
              é aposentado: nunca será reutilizado por outra pessoa.
            </p>
            <h2 className="mt-6 text-lg font-semibold text-paper">
              O que pode restar, sem identificar você
            </h2>
            <p className="mt-2 text-base leading-relaxed text-paper/90">
              Registros de economia e de moderação podem ser mantidos de forma
              anonimizada (sem seu nome, e-mail ou UID), pelo tempo necessário para a
              segurança do serviço e para cumprir a lei. Conteúdos que outras pessoas
              já viram, copiaram ou guardaram fora do aplicativo não podem ser
              recolhidos. Cópias de segurança dos provedores são eliminadas no ciclo
              normal deles.
            </p>
            <p className="mt-6 text-base leading-relaxed text-paper/90">
              Se você não consegue entrar na conta, fale com o suporte pelo canal
              indicado no aplicativo. Veja também os{' '}
              <a className="underline underline-offset-4" href="/termos">
                Termos de Uso
              </a>{' '}
              e a{' '}
              <a className="underline underline-offset-4" href="/privacidade">
                Política de Privacidade
              </a>
              .
            </p>
          </>
        )}
        <nav aria-label="Documentos" className="mt-10 flex flex-wrap gap-3 border-t border-paper/10 pt-5">
          <a className="text-sm font-medium text-faint underline-offset-4 hover:underline" href="/termos">
            Termos de Uso
          </a>
          <a className="text-sm font-medium text-faint underline-offset-4 hover:underline" href="/privacidade">
            Política de Privacidade
          </a>
          <a className="text-sm font-medium text-faint underline-offset-4 hover:underline" href="/excluir-conta">
            Excluir minha conta
          </a>
        </nav>
      </main>
    </div>
  );
}
