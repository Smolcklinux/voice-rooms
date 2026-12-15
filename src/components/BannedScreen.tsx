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
  const [copied, setCopied] = useState(false);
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

  // Lágrimas caindo (canvas adaptado do HTML do zip). Respeita
  // prefers-reduced-motion: sem movimento, sem lágrimas animadas.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let tears: { x: number; y: number; vy: number; size: number; alpha: number }[] = [];
    const resize = () => {
      const rect = canvas.parentElement?.getBoundingClientRect();
      if (!rect) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = rect.width * dpr;
      canvas.height = rect.height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);
    const tick = () => {
      const rect = canvas.parentElement?.getBoundingClientRect();
      if (rect) {
        ctx.clearRect(0, 0, rect.width, rect.height);
        if (tears.length < 14 && Math.random() < 0.14) {
          const leftEye = Math.random() > 0.5;
          tears.push({
            x: rect.width / 2 + (leftEye ? -34 : 30) + (Math.random() - 0.5) * 8,
            y: rect.height / 2 + 12 + Math.random() * 6,
            vy: 1.4 + Math.random() * 1.3,
            size: 2.8 + Math.random() * 2,
            alpha: 0.95,
          });
        }
        tears = tears.filter((t) => t.alpha > 0 && t.y <= rect.height);
        for (const t of tears) {
          t.y += t.vy;
          t.vy += 0.04;
          t.alpha -= 0.015;
          ctx.save();
          ctx.globalAlpha = Math.max(0, t.alpha);
          ctx.fillStyle = '#bae6fd';
          ctx.shadowBlur = 8;
          ctx.shadowColor = '#7dd3fc';
          ctx.beginPath();
          ctx.ellipse(t.x, t.y, t.size * 0.62, t.size, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
      raf = window.requestAnimationFrame(tick);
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
    'flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 py-3 text-sm font-bold text-white shadow-lg shadow-purple-600/25 transition-all active:scale-95';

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
                ? 'rounded-full border border-rose-400/40 bg-rose-500/25 px-2.5 py-0.5 text-[10px] font-bold text-rose-300'
                : 'rounded-full border border-amber-400/35 bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-bold text-amber-300'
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
                className="banned-sniffle h-auto w-[165px] drop-shadow-[0_12px_24px_rgba(0,0,0,0.75)]"
              />
            ) : (
              <Pet size={140} />
            )}
          </div>
        </div>

        <main className="space-y-4 px-6 pb-8 pt-2 text-center">
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-white">
              {permanent ? 'Conta banida permanentemente' : 'Sua conta foi suspensa'}
            </h1>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              Detectamos uma violação às regras da comunidade nas salas de voz do{' '}
              <strong className="text-purple-300">Fallou</strong>.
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
                      className="flex items-center justify-center gap-2 rounded-xl bg-emerald-500 py-2.5 text-xs font-bold text-white active:scale-95"
                    >
                      <Icon name="chat" size={14} />
                      WhatsApp
                    </a>
                    <a
                      href={emailHref}
                      className="flex items-center justify-center gap-2 rounded-xl bg-white/10 py-2.5 text-xs font-bold text-slate-100 ring-1 ring-white/15 active:scale-95"
                    >
                      <Icon name="send" size={14} />
                      Gmail
                    </a>
                  </div>
                )}
              </>
            ) : hasWhatsapp ? (
              <a href={whatsappHref} target="_blank" rel="noreferrer" className={appealButtonClass}>
                Solicitar Revisão (Apelar)
              </a>
            ) : hasEmail ? (
              <a href={emailHref} className={appealButtonClass}>
                Solicitar Revisão (Apelar)
              </a>
            ) : (
              <>
                <p className="rounded-xl bg-amber-500/10 px-3 py-2.5 text-left text-xs leading-relaxed text-amber-200 ring-1 ring-amber-400/30">
                  O canal de apelação ainda não foi cadastrado no app, então não há para
                  onde enviar a revisão agora. Copie o texto abaixo com seu UID e
                  protocolo e guarde: ele é a sua apelação pronta para enviar ao suporte
                  assim que o canal for publicado.
                </p>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(appealBody);
                      setCopied(true);
                    } catch {
                      setCopied(false);
                    }
                  }}
                  className={appealButtonClass}
                >
                  {copied ? 'Texto da apelação copiado' : 'Copiar texto da apelação'}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onLogout}
              className="w-full rounded-xl border border-white/10 bg-white/5 py-2.5 text-xs font-semibold text-slate-300 transition-colors hover:bg-white/10 active:scale-95"
            >
              Sair da Conta
            </button>
          </div>
        </main>
      </div>
    </div>
  );
}
