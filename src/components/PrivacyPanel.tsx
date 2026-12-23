import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useState } from 'react';
import type { Profile } from '../lib/types';
import {
  COMPANY_ADDRESS,
  COMPANY_CNPJ,
  COMPANY_LEGAL_NAME,
  DPO_EMAIL,
  DPO_NAME,
  SUPPORT_EMAIL,
  SUPPORT_WHATSAPP,
} from '../lib/admin';
import { downloadMyData } from '../lib/exportData';
import { isFallouAndroid } from '../lib/nativeShell';
import { KEYS, store } from '../lib/store';
import {
  isErrorMonitoringOptedOut,
  setErrorMonitoringOptOut,
} from '../lib/errorMonitoring/monitor';

/**
 * "Privacidade e seus dados" (Configurações): baixar os próprios dados,
 * empresas que recebem dados (subprocessadores), contato do encarregado
 * (DPO), identificação da empresa, consentimento separado de marketing
 * e canal de denúncia de direitos autorais. Dados da empresa ainda não
 * cadastrados pelo Gabriel simplesmente não aparecem — nada é inventado
 * nem mostrado como campo vazio para o usuário.
 */

const SUBPROCESSORS: { name: string; role: string; data: string }[] = [
  {
    name: 'Supabase',
    role: 'Banco de dados (servidores na região de São Paulo)',
    data: 'Perfil, salas, mensagens, DMs, presença, denúncias e registros do app',
  },
  {
    name: 'Cloudinary',
    role: 'Armazenamento de imagens e áudios',
    data: 'Fotos de perfil/capa/Momento e áudios de mensagens de voz que você envia',
  },
  {
    name: 'LiveKit',
    role: 'Transmissão da voz ao vivo nas salas',
    data: 'Áudio ao vivo da sala (não gravado) e identificação da conta na sala',
  },
  {
    name: 'Google',
    role: 'Login com conta Google (opcional)',
    data: 'Nome, e-mail e foto da conta Google, só para identificar você no Fallou',
  },
  {
    name: 'Vercel',
    role: 'Hospedagem do aplicativo e das funções de servidor',
    data: 'Registros técnicos de acesso (IP, navegador) gerados pela hospedagem',
  },
  {
    name: 'YouTube (Google)',
    role: 'Vídeo do Modo Cinema (quando a sala coloca um vídeo)',
    data: 'Dados técnicos da exibição (IP, navegador), conforme a política do YouTube',
  },
  {
    name: 'PeerJS (rede de sinalização pública)',
    role: 'Conexão de reserva da voz das salas',
    data: 'Identificação técnica da conexão; a voz vai direto entre os aparelhos',
  },
];

interface MarketingConsent {
  granted: boolean;
  at: number;
}

function loadMarketingConsent(): MarketingConsent {
  return store.getJson<MarketingConsent>(KEYS.marketingConsent, { granted: false, at: 0 });
}

const rows = (entries: [string, string][]): [string, string][] =>
  entries.filter(([, v]) => v.trim().length > 0);

export default function PrivacyPanel({
  profile,
  onClose,
}: {
  profile: Profile;
  onClose: () => void;
}) {
  useBackClose(true, onClose, BACK_PRIORITY.sheet, 'privacidade');
  const [marketing, setMarketing] = useState<MarketingConsent>(loadMarketingConsent);
  const [exporting, setExporting] = useState(false);
  const [exported, setExported] = useState(false);
  const [exportError, setExportError] = useState('');
  const [errorDiagnostics, setErrorDiagnostics] = useState(
    () => !isErrorMonitoringOptedOut(),
  );

  const toggleErrorDiagnostics = () => {
    const next = !errorDiagnostics;
    setErrorDiagnostics(next);
    // Desligar apaga a fila offline na hora e para qualquer envio.
    setErrorMonitoringOptOut(!next);
  };

  const toggleMarketing = () => {
    const next: MarketingConsent = { granted: !marketing.granted, at: Date.now() };
    store.setJson(KEYS.marketingConsent, next);
    setMarketing(next);
  };

  const exportData = async () => {
    if (exporting) return;
    setExporting(true);
    setExported(false);
    setExportError('');
    try {
      await downloadMyData(profile.uid);
      setExported(true);
    } catch {
      // Falha visível: antes a promessa rejeitada sumia e o botão só
      // voltava ao normal, parecendo que o arquivo tinha baixado.
      setExportError('Não consegui gerar o arquivo agora. Confira sua conexão e tente de novo.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60" onClick={onClose}>
      <div
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-panel p-5 pb-8"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="text-base font-semibold text-paper">Privacidade e seus dados</p>
        <p className="mt-1 text-sm text-faint/80">
          Seus direitos pela LGPD: acessar, baixar, corrigir e apagar seus dados.
        </p>

        <button
          onClick={exportData}
          disabled={exporting}
          data-testid="privacy-export-btn"
          className="mt-4 w-full rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper active:scale-95 disabled:opacity-50"
        >
          {exporting ? 'Preparando arquivo…' : 'Baixar meus dados (JSON)'}
        </button>
        {exported && (
          <p role="status" className="mt-2 text-center text-xs text-faint/70">
            {isFallouAndroid()
              ? 'Arquivo salvo na pasta Downloads do aparelho. Ele contém seus dados pessoais — guarde com cuidado.'
              : 'Arquivo gerado neste aparelho. Ele contém seus dados pessoais — guarde com cuidado.'}
          </p>
        )}
        {exportError && (
          <p role="alert" className="mt-2 rounded-xl bg-red-500/15 px-3 py-2.5 text-center text-xs font-medium leading-relaxed text-red-200 ring-1 ring-red-400/40">
            {exportError}
          </p>
        )}
        <p className="mt-2 text-xs leading-relaxed text-faint/70">
          Para apagar sua conta e seus dados, use "Excluir minha conta" nas Configurações. Para
          corrigir dados do perfil, edite na aba Eu.
        </p>

        <h3 className="mt-6 text-sm font-semibold text-paper">Empresas que recebem dados</h3>
        <p className="mt-1 text-xs text-faint/70">
          Provedores que processam dados só para o app funcionar. Não vendemos dados pessoais.
        </p>
        <ul className="mt-2 space-y-2">
          {SUBPROCESSORS.map((s) => (
            <li key={s.name} className="rounded-2xl bg-paper/5 p-3">
              <p className="text-sm font-bold text-paper">{s.name}</p>
              <p className="text-xs text-faint/80">{s.role}</p>
              <p className="mt-0.5 text-xs text-faint/70">Recebe: {s.data}</p>
            </li>
          ))}
        </ul>

        <h3 className="mt-6 text-sm font-semibold text-paper">Diagnóstico de erros</h3>
        <label className="mt-2 flex cursor-pointer items-start gap-3 rounded-2xl bg-paper/5 p-3">
          <input
            type="checkbox"
            data-testid="privacy-error-diagnostics"
            checked={errorDiagnostics}
            onChange={toggleErrorDiagnostics}
            className="mt-0.5 h-5 w-5 shrink-0 accent-[#8b5cf6]"
          />
          <span className="text-sm leading-relaxed text-paper">
            Ajudar a corrigir erros do aplicativo.
            <span className="block text-xs text-faint/70">
              Com o diagnóstico ativo, quando algo falha o Fallou registra só o tipo do erro, a causa
              classificada, onde ele aconteceu no código (arquivo e linha), a
              rota-modelo da tela, a classe do aparelho/navegador, a faixa de
              tela e a contagem de repetições — sem a mensagem do erro, sem
              seu nome, e-mail, UID, conversas, fotos ou localização. Contra
              abuso, o servidor guarda por até 2 dias um código calculado
              (hash) do endereço IP, sem guardar o IP nem ligar à sua conta.
              O registro agregado fica guardado por até 14 dias e só o dono do
              Fallou pode vê-lo. Desligar aqui para qualquer envio neste aparelho
              e apaga o que estava esperando para enviar; o aplicativo funciona
              igual com isso desligado.
            </span>
          </span>
        </label>

        <h3 className="mt-6 text-sm font-semibold text-paper">Mensagens de divulgação (marketing)</h3>
        <label className="mt-2 flex cursor-pointer items-start gap-3 rounded-2xl bg-paper/5 p-3">
          <input
            type="checkbox"
            data-testid="privacy-marketing-consent"
            checked={marketing.granted}
            onChange={toggleMarketing}
            className="mt-0.5 h-5 w-5 shrink-0 accent-[#8b5cf6]"
          />
          <span className="text-sm leading-relaxed text-paper">
            Quero receber novidades e divulgações do Fallou.
            <span className="block text-xs text-faint/70">
              Consentimento separado e opcional — não afeta avisos importantes da sua conta nem
              as notificações que você ativou. Você pode desligar aqui a qualquer momento.
              {marketing.at > 0 &&
                ` Última escolha registrada em ${new Date(marketing.at).toLocaleString('pt-BR')}.`}
            </span>
          </span>
        </label>

        <h3 className="mt-6 text-sm font-semibold text-paper">Denúncia de direitos autorais</h3>
        <p className="mt-1 text-xs leading-relaxed text-faint/80">
          Se alguém publicou sua foto, música, texto ou outra obra sem permissão, denuncie pelo
          perfil ou pela publicação (opção "Denunciar" → "Direitos autorais") ou fale com o
          suporte informando o link/UID do conteúdo e a prova de que a obra é sua. Analisamos e
          removemos o conteúdo que violar direitos de terceiros.
        </p>

        <h3 className="mt-6 text-sm font-semibold text-paper">Responsável e contato de privacidade</h3>
        <div className="mt-2 space-y-1 rounded-2xl bg-paper/5 p-3 text-sm text-paper/90">
          {rows([
            ['Empresa', COMPANY_LEGAL_NAME],
            ['CNPJ', COMPANY_CNPJ],
            ['Endereço', COMPANY_ADDRESS],
            ['Encarregado de dados (DPO)', DPO_NAME],
            ['E-mail de privacidade', DPO_EMAIL],
            [
              'Suporte',
              [SUPPORT_WHATSAPP && `WhatsApp ${SUPPORT_WHATSAPP}`, SUPPORT_EMAIL]
                .filter(Boolean)
                .join(' • '),
            ],
          ]).map(([label, value]) => (
            <p key={label}>
              {label}: {value}
            </p>
          ))}
          {!COMPANY_LEGAL_NAME && !DPO_EMAIL && !SUPPORT_WHATSAPP && !SUPPORT_EMAIL && (
            <p className="text-faint/80">
              Os dados de identificação do responsável e o canal de suporte ainda estão
              sendo cadastrados e vão aparecer aqui. Enquanto isso, seus direitos podem
              ser exercidos pelos botões desta tela (baixar e excluir seus dados) e
              reclamações podem ser feitas à ANPD.
            </p>
          )}
        </div>

        <button
          onClick={onClose}
          className="mt-5 w-full rounded-xl py-3 text-sm font-medium text-faint active:scale-95"
        >
          Fechar
        </button>
      </div>
    </div>
  );
}
