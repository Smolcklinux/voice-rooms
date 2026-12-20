import { useEffect, useRef, useState } from 'react';
import type { BanInfo } from '../lib/db';
import {
  SUPPORT_EMAIL,
  SUPPORT_WHATSAPP,
  banBadgeLabel,
  banDurationLabel,
  formatBanDateTime,
} from '../lib/admin';
import Pet from './Pet';
import { copyTextRobust } from '../lib/nativeShell';
import { Icon } from './icons';
import '../banimento.css';

/**
 * Tela de suspensão/banimento (migração 020) no modelo enviado pelo
 * Gabriel em 2026-12-12 (pet triste chorando, "Fallou Segurança", cartão
 * com motivo/duração/protocolo), mas com os dados reais: motivo digitado
 * pela staff, duração escolhida no painel (suspensão vence sozinha),
 * UID e protocolo gravados no ban. Substitui o app inteiro — ao tentar
 * entrar e também como kick de quem já estava dentro.
 *
 * Apelação: botão principal abre o suporte (WhatsApp/Gmail das constantes
 * em lib/admin.ts, ainda aguardando o Gabriel preencher) com texto
 * pré-preenchido incluindo UID e protocolo. Sem contato configurado, a
 * tela é honesta: avisa que o canal ainda não foi cadastrado e oferece
 * copiar o texto da apelação com UID/protocolo para enviar quando o
 * canal existir — nenhum número inventado, nenhuma promessa falsa.
 */
export default function BannedScreen({
  ban,
  onLogout,
}: {
  ban: BanInfo;
  onLogout: () => void;
}) {
  const permanent = ban.bannedUntil == null;
  const [petSrc, setPetSrc] = useState('');
  const [showAppealOptions, setShowAppealOptions] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Pet triste do zip do Gabriel, em módulo lazy (base64): só baixa
  // quando a tela de banido abre, nunca no carregamento inicial.
  useEffect(() => {
    let alive = true;
    void import('../assets/sadPetImage')
      .then((m) => {
        if (alive) setPetSrc(m.SAD_PET_IMAGE);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  // Lágrimas caindo, leves para celular fraco: DPR 1, no máximo 8
  // lágrimas, sem sombra desenhada por quadro e no máximo ~30 quadros
  // por segundo; aba escondida não desenha. Respeita
  // prefers-reduced-motion: sem movimento, sem lágrimas animadas.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let lastFrame = 0;
    let width = 0;
    let height = 0;
    let tears: { x: number; y: number; vy: number; size: number; alpha: number }[] = [];
    const resize = () => {
      const rect = canvas.parentElement?.getBoundingClientRect();
      if (!rect) return;
      width = Math.round(rect.width);
      height = Math.round(rect.height);
      canvas.width = width;
      canvas.height = height;
    };
    resize();
    window.addEventListener('resize', resize);
    const tick = (now: number) => {
      raf = window.requestAnimationFrame(tick);
      if (document.hidden || now - lastFrame < 33 || width === 0) return;
      lastFrame = now;
      ctx.clearRect(0, 0, width, height);
      if (tears.length < 8 && Math.random() < 0.1) {
        const leftEye = Math.random() > 0.5;
        tears.push({
          x: width / 2 + (leftEye ? -34 : 30) + (Math.random() - 0.5) * 8,
          y: height / 2 + 12 + Math.random() * 6,
          vy: 1.6 + Math.random() * 1.4,
          size: 2.8 + Math.random() * 2,
          alpha: 0.95,
        });
      }
      tears = tears.filter((t) => t.alpha > 0 && t.y <= height);
      ctx.fillStyle = '#bae6fd';
      for (const t of tears) {
        t.y += t.vy;
        t.vy += 0.05;
        t.alpha -= 0.02;
        ctx.globalAlpha = Math.max(0, t.alpha);
        ctx.beginPath();
        ctx.ellipse(t.x, t.y, t.size * 0.62, t.size, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };
    raf = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, []);

  const whatsappDigits = SUPPORT_WHATSAPP.replace(/\D/g, '');
  const hasWhatsapp = whatsappDigits.length >= 10;
  const hasEmail = SUPPORT_EMAIL.includes('@');
  const protocolLabel = ban.protocol ? `#${ban.protocol}` : 'sem protocolo';
  const appealBody =
    `Olá, suporte do Fallou. Quero solicitar revisão da minha conta.\n` +
    `UID: ${ban.uid}\n` +
    `Protocolo: ${protocolLabel}\n` +
    `Motivo mostrado: "${ban.reason || 'Motivo não informado pela administração.'}"\n` +
    `Duração: ${banDurationLabel(ban)}\n` +
    `Data: ${formatBanDateTime(ban.bannedAt)}`;
  const appealText = encodeURIComponent(appealBody);
  const whatsappHref = `https://wa.me/${whatsappDigits}?text=${appealText}`;
  const emailHref = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
    `Solicitar revisão — UID ${ban.uid} • ${protocolLabel}`,
  )}&body=${appealText}`;

  const appealButtonClass =
    'flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand py-3 text-sm font-semibold text-white transition-[background-color,border-color,color,opacity,transform] active:scale-95';

  return (
    <div className="banned-screen fixed inset-0 z-[90] overflow-y-auto text-paper">
      <div className="mx-auto flex min-h-full w-full max-w-[430px] flex-col">
        {/* Cabeçalho do modelo: Fallou Segurança + selo da duração */}
        <header className="flex items-center justify-between border-b border-white/5 px-6 pb-2 pt-4">
          <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
            <Icon name="shield" size={13} />
            Fallou Segurança
          </span>
          <span
            className={
              permanent
                ? 'rounded-full border border-rose-400/40 bg-rose-500/25 px-2.5 py-0.5 text-[11px] font-medium text-rose-300'
                : 'rounded-full border border-amber-400/35 bg-amber-500/20 px-2.5 py-0.5 text-[11px] font-medium text-amber-300'
            }
          >
            {banBadgeLabel(ban)}
          </span>
        </header>

        {/* Palco do pet triste com lágrimas */}
        <div className="banned-stage relative flex h-[220px] shrink-0 items-center justify-center overflow-hidden">
          <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 z-20 h-full w-full" />
          <div className="banned-sad-aura absolute z-0 h-40 w-40 rounded-full bg-rose-500/20 blur-2xl" />
          <div className="banned-sad-pet relative z-10 flex items-center justify-center">
            {petSrc ? (
              <img
                src={petSrc}
                alt="Pet Fallou triste"
                className="banned-sniffle h-auto w-[164px] drop-shadow-[0_12px_24px_rgba(0,0,0,0.75)]"
              />
            ) : (
              <Pet size={140} />
            )}
          </div>
        </div>

        <main className="space-y-4 px-6 pb-8 pt-2 text-center">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white">
              {permanent ? 'Conta banida permanentemente' : 'Sua conta foi suspensa'}
            </h1>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              Detectamos uma violação às regras da comunidade nas salas de voz do{' '}
              <strong className="text-[#c4b5fd]">Fallou</strong>.
            </p>
          </div>

          {/* Cartão com os dados reais do banimento */}
          <div className="banned-card space-y-2.5 rounded-2xl p-4 text-left">
            <div className="flex items-start justify-between gap-2">
              <span className="shrink-0 text-[11px] text-slate-400">Motivo:</span>
              <span className="text-right text-xs font-semibold text-rose-300">
                {ban.reason || 'Motivo não informado pela administração.'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-white/5 pt-2">
              <span className="text-[11px] text-slate-400">Duração:</span>
              <span
                className={
                  permanent
                    ? 'text-xs font-semibold text-rose-400'
                    : 'text-xs font-semibold text-amber-300'
                }
              >
                {banDurationLabel(ban)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-white/5 pt-2">
              <span className="text-[11px] text-slate-400">Conta / Protocolo:</span>
              <span className="font-mono text-[11px] text-slate-300">
                UID {ban.uid} • {protocolLabel}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-white/5 pt-2">
              <span className="text-[11px] text-slate-400">Data:</span>
              <span className="text-[11px] text-slate-300">{formatBanDateTime(ban.bannedAt)}</span>
            </div>
          </div>

          <div className="space-y-2.5 pt-1">
            {hasWhatsapp && hasEmail ? (
              <>
                <button
                  type="button"
                  onClick={() => setShowAppealOptions((v) => !v)}
                  className={appealButtonClass}
                >
                  Solicitar Revisão (Apelar)
                </button>
                {showAppealOptions && (
                  <div className="grid grid-cols-2 gap-2">
                    <a
                      href={whatsappHref}
                      target="_blank"
                      rel="noreferrer"
                      className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-emerald-500 py-2.5 text-xs font-semibold text-white active:scale-95"
                    >
                      <Icon name="chat" size={14} />
                      WhatsApp
                    </a>
                    <a
                      href={emailHref}
                      className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white/10 py-2.5 text-xs font-medium text-slate-100 ring-1 ring-white/15 active:scale-95"
                    >
                      <Icon name="send" size={14} />
                      Gmail
                    </a>
                  </div>
                )}
              </>
            ) : hasWhatsapp ? (
              <a href={whatsappHref} target="_blank" rel="noreferrer" className={appealButtonClass}>
                Solicitar Revisão no WhatsApp
              </a>
            ) : hasEmail ? (
              <a href={emailHref} className={appealButtonClass}>
                Solicitar Revisão por e-mail
              </a>
            ) : (
              <>
                <p className="rounded-xl bg-amber-500/10 px-3 py-2.5 text-left text-xs leading-relaxed text-amber-200 ring-1 ring-amber-400/30">
                  Ainda não temos um canal de apelação aberto, então não há para onde
                  enviar a revisão agora. Copie o texto abaixo com seu UID e protocolo
                  e guarde: ele é a sua apelação pronta para enviar ao suporte assim
                  que o canal abrir.
                </p>
                <button
                  type="button"
                  onClick={async () => {
                    setCopyState((await copyTextRobust(appealBody)) ? 'copied' : 'failed');
                  }}
                  className={appealButtonClass}
                >
                  {copyState === 'copied' ? 'Texto da apelação copiado' : 'Copiar texto da apelação'}
                </button>
                {copyState === 'copied' && (
                  <p role="status" className="text-xs font-medium text-emerald-300">
                    Copiado. Guarde esse texto para enviar ao suporte.
                  </p>
                )}
                {copyState === 'failed' && (
                  <div className="text-left">
                    <p role="status" className="text-xs leading-relaxed text-amber-200">
                      Não consegui copiar sozinho neste aparelho. Toque no texto abaixo,
                      selecione tudo e copie manualmente:
                    </p>
                    <textarea
                      readOnly
                      value={appealBody}
                      rows={6}
                      aria-label="Texto da apelação para copiar manualmente"
                      onFocus={(e) => e.currentTarget.select()}
                      className="mt-2 w-full rounded-xl bg-white/5 px-3 py-2.5 text-xs leading-relaxed text-slate-200 ring-1 ring-white/15"
                    />
                  </div>
                )}
              </>
            )}
            {(hasWhatsapp || hasEmail) && (
              <>
                {/* Saída intencional e declarada: o WhatsApp/Gmail abre
                    fora do Fallou (é onde o suporte responde). O texto
                    da apelação também fica copiável aqui, para quem não
                    tem o aplicativo instalado ou prefere enviar depois;
                    a conta continua nesta tela ao voltar. */}
                <p className="px-1 text-xs leading-relaxed text-slate-400">
                  O canal de apelação abre fora do Fallou
                  {hasWhatsapp && hasEmail ? ' (WhatsApp ou Gmail)' : hasWhatsapp ? ' (WhatsApp)' : ' (Gmail)'},
                  já com seu UID e protocolo escritos. Envie por lá e volte
                  para cá: esta tela continua esperando você.
                </p>
                <button
                  type="button"
                  onClick={async () => {
                    setCopyState((await copyTextRobust(appealBody)) ? 'copied' : 'failed');
                  }}
                  className="min-h-11 w-full rounded-xl border border-white/10 bg-white/5 py-2.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/10 active:scale-95"
                >
                  {copyState === 'copied' ? 'Texto da apelação copiado' : 'Copiar texto da apelação'}
                </button>
                {copyState === 'failed' && (
                  <textarea
                    readOnly
                    value={appealBody}
                    rows={6}
                    aria-label="Texto da apelação para copiar manualmente"
                    onFocus={(e) => e.currentTarget.select()}
                    className="w-full rounded-xl bg-white/5 px-3 py-2.5 text-left text-xs leading-relaxed text-slate-200 ring-1 ring-white/15"
                  />
                )}
              </>
            )}
            <button
              type="button"
              onClick={onLogout}
              className="min-h-11 w-full rounded-xl border border-white/10 bg-white/5 py-2.5 text-xs font-semibold text-slate-300 transition-colors hover:bg-white/10 active:scale-95"
            >
              Sair da Conta
            </button>
          </div>
        </main>
      </div>
    </div>
  );
}
