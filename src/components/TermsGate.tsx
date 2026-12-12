import { useState } from 'react';
import { PRIVACY_DOC, TERMS_DOC, type LegalDoc } from '../lib/legal';

/**
 * Folha de aceite dos Termos/Política para quem já tinha conta antes do
 * registro de aceite existir (ou quando a versão dos textos muda).
 * Sem aceitar, não entra no app — a alternativa é sair da conta.
 * O aceite é registrado com data, hora e versão (recordTermsAcceptance).
 */
export default function TermsGate({
  onAccept,
  onLogout,
}: {
  onAccept: () => void;
  onLogout: () => void;
}) {
  const [checked, setChecked] = useState(false);
  const [doc, setDoc] = useState<LegalDoc | null>(null);

  if (doc) {
    return (
      <div className="min-h-full bg-ink px-5 py-6">
        <button onClick={() => setDoc(null)} className="text-sm font-bold text-faint">
          ← Voltar
        </button>
        <h1 className="mt-3 text-xl font-extrabold text-paper">{doc.title}</h1>
        <p className="text-xs text-faint/70">Última atualização: {doc.updatedAt}</p>
        <p className="mt-4 text-sm leading-relaxed text-paper/90">{doc.intro}</p>
        {doc.sections.map((s) => (
          <section key={s.heading} className="mt-5">
            <h2 className="text-base font-bold text-paper">{s.heading}</h2>
            {s.paragraphs.map((p, i) => (
              <p key={i} className="mt-2 text-sm leading-relaxed text-paper/90">
                {p}
              </p>
            ))}
          </section>
        ))}
        <button
          onClick={() => setDoc(null)}
          className="mt-8 w-full rounded-xl bg-paper/10 py-3 text-sm font-bold text-paper active:scale-95"
        >
          Voltar
        </button>
      </div>
    );
  }

  return (
    <div className="flex min-h-full flex-col items-center justify-center bg-ink px-6 py-10">
      <div className="w-full max-w-md">
        <h1 className="text-center text-xl font-extrabold text-paper">Termos e Privacidade</h1>
        <p className="mt-3 text-center text-sm leading-relaxed text-faint">
          Para continuar usando o Fallou Chat Voice, confirme que você leu e concorda com os
          nossos Termos de Uso e a Política de Privacidade. O aplicativo é somente para maiores
          de 18 anos.
        </p>
        <div className="mt-5 flex justify-center gap-3">
          <button
            onClick={() => setDoc(TERMS_DOC)}
            className="rounded-xl bg-paper/10 px-4 py-2.5 text-sm font-bold text-paper active:scale-95"
          >
            Ler os Termos de Uso
          </button>
          <button
            onClick={() => setDoc(PRIVACY_DOC)}
            className="rounded-xl bg-paper/10 px-4 py-2.5 text-sm font-bold text-paper active:scale-95"
          >
            Ler a Política de Privacidade
          </button>
        </div>
        <label className="mt-6 flex cursor-pointer items-start gap-3 rounded-2xl bg-panel p-4">
          <input
            type="checkbox"
            data-testid="checkbox-accept-terms-gate"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 accent-violet-500"
          />
          <span className="text-sm leading-relaxed text-paper">
            Li e concordo com os Termos de Uso e a Política de Privacidade. Declaro que tenho 18
            anos ou mais.
          </span>
        </label>
        <button
          onClick={onAccept}
          disabled={!checked}
          className="mt-4 w-full rounded-xl bg-violet-600 py-3.5 text-base font-bold text-white active:scale-95 disabled:opacity-40"
        >
          Aceitar e continuar
        </button>
        <button
          onClick={onLogout}
          className="mt-3 w-full rounded-xl py-3 text-sm font-bold text-faint active:scale-95"
        >
          Não concordo — sair da conta
        </button>
      </div>
    </div>
  );
}
