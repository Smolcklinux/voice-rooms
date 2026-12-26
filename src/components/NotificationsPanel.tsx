import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useState } from 'react';
import type { Profile } from '../lib/types';
import {
  NOTIF_TYPES,
  disablePushBridge,
  enablePushBridge,
  hasNativePush,
  loadNotifPrefs,
  pushChannel,
  pushStatus,
  saveNotifPrefs,
  sendTestNotification,
  syncSubscriptionTypes,
  vapidPublicKey,
  type NotifPrefs,
  type PushType,
} from '../lib/push';
import { Icon } from './icons';

/**
 * Eu > Notificações (item 10).
 *
 * Chave mestra + uma chave por tipo (seguir, presente, convite de sala,
 * mensagem). Ligar pede a permissão do navegador e cria a inscrição push;
 * desligar cancela a inscrição neste aparelho. Sem a chave VAPID do
 * servidor, a preferência fica salva localmente e a inscrição é criada
 * sozinha quando a chave existir — o painel diz isso com clareza, sem
 * prometer entrega antes da hora.
 */
export default function NotificationsPanel({ me, onClose }: { me: Profile; onClose: () => void }) {
  useBackClose(true, onClose, BACK_PRIORITY.screen, 'notificacoes');
  const [prefs, setPrefs] = useState<NotifPrefs>(() => loadNotifPrefs());
  const [status, setStatus] = useState(() => pushStatus());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const refresh = () => {
    setPrefs(loadNotifPrefs());
    setStatus(pushStatus());
  };

  const showNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(''), 4000);
  };

  const toggleMaster = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (prefs.enabled) {
        const result = await disablePushBridge(me.uid);
        refresh();
        // Honesto (fiscal item 2): se o servidor não confirmou a
        // exclusão, não anuncia "desligadas" como fato consumado.
        showNotice(
          result.ok
            ? 'Notificações desligadas neste aparelho.'
            : 'Chave desligada aqui, mas o servidor não confirmou a exclusão — pode chegar aviso até confirmar. Tente ligar e desligar de novo com conexão.',
        );
      } else {
        // Ponte híbrida: APK com distribuidor UnifiedPush registra
        // pelo nativo; navegador cai para o Web Push.
        const result = await enablePushBridge(me.uid);
        refresh();
        if (result.ok && result.reason === 'registration-pending') {
          showNotice('Ativando pelo distribuidor de notificações do aparelho…');
        } else if (result.ok) {
          showNotice('Notificações ativadas — você recebe mesmo com o app fechado.');
        } else if (result.reason === 'denied') {
          showNotice('Permissão negada no navegador — libere nas configurações do aparelho e tente de novo.');
        } else if (result.reason === 'no-key') {
          showNotice('Preferência salva. A chave do servidor ainda não está configurada — a inscrição será criada sozinha quando ela estiver.');
        } else if (result.reason === 'unsupported') {
          showNotice('Este aparelho ou navegador não suporta notificações push.');
        } else if (result.reason === 'unifiedpush-rejected' || result.reason === 'save-failed') {
          showNotice('Não foi possível salvar a inscrição agora — tente de novo em instantes.');
        } else {
          showNotice('Não foi possível ativar agora — tente de novo.');
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const toggleType = (type: PushType) => {
    if (!prefs.enabled) {
      showNotice('Ligue as notificações primeiro.');
      return;
    }
    const next = { ...prefs, [type]: !prefs[type] };
    setPrefs(next);
    saveNotifPrefs(next);
    void syncSubscriptionTypes(me.uid);
  };

  const sendTest = async () => {
    if (busy) return;
    if (!prefs.enabled) { showNotice('Ligue as notificações primeiro — o teste não ativa nada sozinho.'); return; }
    setBusy(true);
    try {
      const result = await sendTestNotification();
      if (result.ok) {
        showNotice('Notificação de teste enviada — olhe a barra do aparelho.');
      } else if (result.reason === 'denied') {
        showNotice('Permissão negada no navegador — libere nas configurações do aparelho.');
      } else {
        showNotice('Este aparelho ou navegador não suporta notificações push.');
      }
    } finally {
      setBusy(false);
    }
  };

  const statusText: Record<string, string> = {
    unsupported: 'Este aparelho ou navegador não suporta notificações push.',
    'no-key':
      'A chave do servidor ainda não está configurada. Suas escolhas já ficam salvas e a inscrição será criada sozinha quando ela estiver.',
    denied:
      'A permissão está negada no navegador. Libere nas configurações do aparelho para ativar.',
    off: 'Desligadas — ligue a chave abaixo para receber avisos.',
    activating:
      'Ativando pelo distribuidor de notificações do aparelho — se a permissão for negada ou nada responder, a chave volta sozinha para desligada.',
    on:
      pushChannel() === 'unifiedpush'
        ? 'Ativadas neste aparelho pelo distribuidor de notificações — você recebe mesmo com o app fechado.'
        : 'Ativadas neste aparelho — você recebe mesmo com o app fechado.',
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-ink pb-24">
      <header className="sticky top-0 z-10 border-b border-paper/10 bg-ink/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Voltar"
            data-testid="notifications-back"
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <h1 className="min-w-0 flex-1 truncate text-lg font-semibold text-paper">Notificações</h1>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-4">
        <p className="text-sm leading-relaxed text-faint/70">{statusText[status]}</p>
        {!vapidPublicKey() && !hasNativePush() && status !== 'unsupported' && (
          <p className="mt-2 rounded-xl bg-panel px-3 py-2 text-xs leading-relaxed text-faint/70 ring-1 ring-paper/10">
            Falta só a chave pública do servidor (o administrador já gerou — ela entra nas
            variáveis da Vercel). Enquanto isso, nada é enviado.
          </p>
        )}

        {/* chave mestra */}
        <div className="mt-4 flex items-center gap-3 rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper/10 text-mist">
            <Icon name="bell" size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-medium text-paper">Notificações push</span>
            <span className="block text-sm text-faint/70">Receba avisos mesmo com o app fechado.</span>
          </span>
          <button
            role="switch"
            aria-checked={prefs.enabled}
            aria-label="Notificações push"
            data-testid="notif-master"
            disabled={busy || status === 'unsupported'}
            onClick={() => void toggleMaster()}
            className={`relative h-7 w-12 shrink-0 rounded-full transition active:scale-95 disabled:opacity-40 ${
              prefs.enabled ? 'bg-brand' : 'bg-paper/20'
            }`}
          >
            <span
              className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-[background-color,border-color,color,opacity,transform] ${
                prefs.enabled ? 'left-[20px]' : 'left-0.5'
              }`}
            />
          </button>
        </div>

        {/* tipos */}
        <p className="mt-5 text-xs font-medium text-faint/70">AVISAR QUANDO</p>
        <div className="mt-2 space-y-2">
          {NOTIF_TYPES.map((t) => (
            <div
              key={t.id}
              className="flex items-center gap-3 rounded-2xl bg-panel p-4 ring-1 ring-paper/10"
            >
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-paper">{t.label}</span>
                <span className="block text-sm text-faint/70">{t.desc}</span>
              </span>
              <button
                role="switch"
                aria-checked={prefs[t.id]}
                aria-label={t.label}
                data-testid={`notif-type-${t.id}`}
                disabled={busy} aria-disabled={!prefs.enabled}
                onClick={() => toggleType(t.id)}
                className={`relative h-7 w-12 shrink-0 rounded-full transition active:scale-95 disabled:opacity-40 ${
                  prefs[t.id] ? 'bg-brand' : 'bg-paper/20'
                }`}
              >
                <span
                  className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-[background-color,border-color,color,opacity,transform] ${
                    prefs[t.id] ? 'left-[20px]' : 'left-0.5'
                  }`}
                />
              </button>
            </div>
          ))}
        </div>

        <button
          onClick={() => void sendTest()}
          disabled={busy}
          data-testid="notif-test"
          className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95 disabled:opacity-40"
        >
          <Icon name="bell" size={16} />
          Enviar notificação de teste
        </button>

        <p className="mt-4 text-center text-xs leading-relaxed text-faint/50">
          As notificações valem para este aparelho. Desligar a chave mestra cancela a inscrição
          aqui — suas escolhas por tipo continuam salvas.
        </p>
      </main>

      {notice && (
        <div className="fixed bottom-24 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-2xl bg-paper px-4 py-3 text-center text-sm font-medium text-ink shadow-xl">
          {notice}
        </div>
      )}
    </div>
  );
}
