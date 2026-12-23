import { useEffect, useRef, useState } from 'react';
import type { RoomInfo } from '../lib/types';
import { isValidRoomPin, sanitizeRoomPin } from '../lib/roomPassword';
import { verifyRoomPassword } from '../lib/db';
import { Icon } from './icons';
import { safeColor, safeImageUrl } from '../lib/wireGuard';

/**
 * Janela do PIN da sala (4 a 6 dígitos, ponte 093): estrutura
 * quieta, momento alto no cadeado e nas casas dos dígitos, sempre
 * mascarados. A conferência é no servidor; aqui nunca existe o
 * PIN certo para comparar, e banido recebe recusa genérica.
 */
export default function RoomPasswordGate({
  room,
  onCancel,
  onUnlocked,
}: {
  room: RoomInfo;
  onCancel: () => void;
  onUnlocked: () => void;
}) {
  const [digits, setDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [shake, setShake] = useState(0);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    const t = window.setTimeout(() => inputs.current[0]?.focus(), 60);
    return () => window.clearTimeout(t);
  }, []);

  const pin = digits.join('');
  // Sala privada nunca exibe nome/dono/capa antes do PIN,
  // independente de quem chamou (Festa, código, convite, perfil,
  // deep-link): a sanitização mora aqui, não só no chamador.
  // Dono e UID 1 nunca veem esta tela. Pública com PIN já é
  // listada com nome e mantém a identidade.
  const shownName = room.isPrivate ? 'Sala protegida' : room.name;
  const shownHost = room.isPrivate ? '' : room.hostName;
  // Capa/cor vêm da sala (dado de outro usuário): só URL da cloud do
  // app e cor hex válida entram na tela (V32).
  const coverUrl = room.isPrivate ? undefined : safeImageUrl(room.coverUrl);
  const coverColor = safeColor(room.isPrivate ? undefined : (room.cover ?? room.color), '#8b5cf6');

  const fail = (message: string) => {
    setError(message);
    setShake((n) => n + 1);
    setDigits(['', '', '', '', '', '']);
    window.setTimeout(() => inputs.current[0]?.focus(), 60);
  };

  const submit = async (value: string) => {
    if (!isValidRoomPin(value) || checking) return;
    setChecking(true);
    setError('');
    const result = await verifyRoomPassword(room.code, value);
    setChecking(false);
    if (result.status === 'ok') {
      onUnlocked();
      return;
    }
    if (result.status === 'locked') {
      const min = Math.max(1, Math.ceil((result.retryAfterSeconds ?? 300) / 60));
      fail(`Muitas tentativas. Aguarde ${min} min para tentar de novo.`);
      return;
    }
    if (result.status === 'denied') {
      fail('Você não pode entrar nesta sala agora.');
      return;
    }
    if (result.status === 'missing') {
      fail('O PIN desta sala ainda não pode ser conferido (servidor em atualização). Tente mais tarde.');
      return;
    }
    if (result.status === 'error') {
      fail('Não consegui conferir o PIN agora. Confira a internet e tente de novo.');
      return;
    }
    fail('PIN incorreto. Confira os dígitos com o dono da sala.');
  };

  const setDigit = (index: number, raw: string) => {
    const clean = sanitizeRoomPin(raw);
    setError('');
    if (!clean) {
      setDigits((cur) => cur.map((d, i) => (i === index ? '' : d)));
      return;
    }
    // Colar/autopreencher de uma vez preenche as casas a partir daqui.
    if (clean.length > 1) {
      const next = digits.map((d, i) =>
        i >= index && i < index + clean.length ? clean[i - index] : d);
      setDigits(next);
      inputs.current[Math.min(5, index + clean.length)]?.focus();
      const joined = next.join('');
      if (joined.length === 6) void submit(joined);
      return;
    }
    const next = digits.map((d, i) => (i === index ? clean : d));
    setDigits(next);
    if (index < 5) inputs.current[index + 1]?.focus();
    // 6 dígitos confere sozinho; 4–5 conferem no botão Entrar
    // (o tamanho do PIN é do dono, a tela não o revela).
    if (next.every(Boolean)) void submit(next.join(''));
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-inkdeep/85 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`PIN da sala ${shownName}`}
      onClick={onCancel}
    >
      <div
        className="w-full max-w-sm animate-pop-in overflow-hidden rounded-3xl bg-panel2 ring-1 ring-paper/15"
        onClick={(e) => e.stopPropagation()}
      >
        {/* topo: capa da sala quieta, cadeado como momento alto */}
        <div
          className="relative flex flex-col items-center px-5 pb-5 pt-7 text-center"
          style={{
            background: `linear-gradient(160deg, ${coverColor}33, transparent 65%)`,
          }}
        >
          {coverUrl ? (
            <img
              src={coverUrl}
              alt=""
              className="h-16 w-16 rounded-2xl object-cover ring-1 ring-paper/20"
            />
          ) : (
            <span
              className="flex h-16 w-16 items-center justify-center rounded-2xl text-3xl font-bold text-white ring-1 ring-paper/20"
              style={{ background: `linear-gradient(135deg, ${coverColor}, #141a24)` }}
            >
              {(shownName.trim().charAt(0) || 'F').toUpperCase()}
            </span>
          )}
          <span className="room-lock-badge absolute left-1/2 top-[74px] flex h-9 w-9 -translate-x-1/2 items-center justify-center rounded-full bg-brand text-white ring-4 ring-panel2">
            <Icon name="lock" size={16} />
          </span>
          <h3 className="mt-7 max-w-full truncate text-lg font-bold text-paper">{shownName}</h3>
          <p className="mt-0.5 text-sm text-faint/70">
            {shownHost ? `Sala de ${shownHost} · protegida por PIN` : 'Sala protegida por PIN'}
          </p>
          <p className="mt-2 text-sm leading-relaxed text-mist">
            Digite o PIN de 4 a 6 dígitos que o dono da sala criou para entrar.
          </p>
        </div>

        <div className="px-5 pb-5">
          <div
            key={shake}
            className={`flex justify-center gap-2 ${shake > 0 ? 'room-pin-shake' : ''}`}
          >
            {digits.map((digit, i) => (
              <input
                key={i}
                ref={(el) => {
                  inputs.current[i] = el;
                }}
                value={digit}
                onChange={(e) => setDigit(i, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Backspace' && !digits[i] && i > 0) {
                    inputs.current[i - 1]?.focus();
                  }
                  if (e.key === 'Enter') void submit(pin);
                  if (e.key === 'Escape') onCancel();
                }}
                type="password"
                inputMode="numeric"
                autoComplete="off"
                pattern="[0-9]*"
                maxLength={6}
                disabled={checking}
                aria-label={`Dígito ${i + 1} do PIN`}
                className={`h-14 w-11 rounded-2xl bg-panel text-center text-3xl font-bold text-paper outline-none ring-2 transition disabled:opacity-60 ${
                  digit ? 'room-pin-pop ring-brand/70' : 'ring-paper/15 focus:ring-brand'
                } ${error ? 'ring-red-400/70' : ''}`}
              />
            ))}
          </div>

          <div className="mt-3 min-h-6 text-center" aria-live="polite">
            {checking ? (
              <p className="text-sm font-medium text-mist">Conferindo o PIN…</p>
            ) : error ? (
              <p className="text-sm font-medium leading-relaxed text-red-300">{error}</p>
            ) : (
              <p className="text-xs text-faint/50">Peça o PIN ao dono da sala se não tiver.</p>
            )}
          </div>

          <div className="mt-2 flex gap-2">
            <button
              onClick={onCancel}
              disabled={checking}
              className="min-h-11 flex-1 rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper active:scale-95 disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              onClick={() => void submit(pin)}
              disabled={checking || !isValidRoomPin(pin)}
              className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-brand py-3 text-sm font-semibold text-white active:scale-95 disabled:opacity-50"
            >
              <Icon name="unlock" size={15} />
              {checking ? 'Conferindo…' : 'Entrar'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
