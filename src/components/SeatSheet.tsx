import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useState } from 'react';
import type { PeerState } from '../lib/voice';
import { AvatarBadge, Icon, type IconName } from './icons';
import { AdminBadges } from './AdminBadge';
import { isAppOwner, OWNER_IMMUNITY_NOTICE } from '../lib/staff';
import { seatDisplayNumber } from '../lib/roomFinal';

/**
 * Folha de ações da cadeira — abre ao tocar numa cadeira (como o print do
 * SoulChill que o Gabriel mandou). Para o DONO, as ações são exatamente:
 * Subir, Convidar, Silenciar, Trancar o assento (vira Destrancar quando já
 * está trancada) e Silenciar todos — além de Descer do palco quando a
 * cadeira está ocupada por outra pessoa. Para quem não é dono, a folha
 * mostra as ações que fazem sentido para ele (subir, perfil, presentear,
 * silenciar local, denunciar).
 */
interface SeatSheetProps {
  seat: number;
  peer: PeerState | null; // ocupante (null = cadeira vazia)
  isSelf: boolean; // a cadeira é minha
  isHost: boolean;
  /** Meu UID (imunidade: o UID 1 sobe mesmo em cadeira trancada). */
  selfUid?: string;
  /** Ocupante protegido contra mim (UID 1; dono contra admin). */
  peerProtected?: boolean;
  locked: boolean;
  audience: PeerState[];
  /** Convites para cadeira que eu (host) já enviei e aguardam resposta. */
  sentSeatInvites: { uid: string }[];
  onClose: () => void;
  onGoUp: (seat: number) => void;
  onInvite: (peer: PeerState, seat: number) => void;
  onCancelInvite: (uid: string) => void;
  /** Host muta quem está na cadeira (vale para todo mundo na sala). */
  onMute: (peerId: string) => void;
  /** Eu me muto/desmuto. */
  onMuteSelf: () => void;
  onMuteAll: () => void;
  onToggleLock: (seat: number) => void;
  onTakeDown: (peerId: string) => void;
  /** Expulsar da sala (sem banir; volta após cooldown). Só dono/admin. */
  onKick?: (peer: PeerState) => void;
  onOpenProfile: (peer: PeerState) => void;
  onGift: (peer: PeerState) => void;
  onReport: (peer: PeerState) => void;
  /** Silenciar só para mim (volume local). */
  onMuteLocal: (peerId: string) => void;
  /** Item 45: volume deste participante só para mim (0 a 1) + mudo local.
   * Liga de verdade no <audio> da cadeira (LiveKit e PeerJS entregam
   * o stream do participante para esse elemento). */
  /** Cadeira do dono só o dono (ou UID 1) oferece — admin nem vê Convidar nela. */
  canInviteToThisSeat?: boolean;
  /** Posso subir NESTA cadeira? Staff oficial não vê Subir na
   * cadeira 0 nem em cadeira trancada (só dono/config ou convite). */
  canGoUpToThisSeat?: boolean;
  /** Trancar/destrancar: na oficial só dono UID 1–3 (staff modera, não configura). */
  canToggleLock?: boolean;
  /** Ocupante mutado pelo host: o botão vira "Desmutar" (antes sempre
   * "Mutar", e tocar desmutava sem o rótulo indicar). RoomView passa
   * `mutedUids.has(peer.meta.uid)`. */
  peerMuted?: boolean;
  /** Eu estou mutado (pelo host ou por mim): "Me desmutar". */
  selfMuted?: boolean;
  peerVolume?: { volume: number; muted: boolean };
  onPeerVolume?: (peerId: string, volume: number) => void;
}

function ActionButton({
  icon,
  label,
  onClick,
  danger,
  disabled,
}: {
  icon: IconName;
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="flex flex-col items-center gap-2 active:scale-95 disabled:opacity-40"
      aria-label={label}
    >
      <span
        className={`flex h-16 w-16 items-center justify-center rounded-full ring-1 ${
          danger ? 'bg-red-500/20 text-red-300 ring-red-400/30' : 'bg-paper/10 text-paper ring-paper/15'
        }`}
      >
        <Icon name={icon} size={26} />
      </span>
      <span className="text-center text-xs font-medium leading-tight text-paper">{label}</span>
    </button>
  );
}

export default function SeatSheet(props: SeatSheetProps) {
  useBackClose(true, props.onClose, BACK_PRIORITY.sheet, 'folha-cadeira');
  const { seat, peer, isSelf, isHost, locked, audience } = props;
  const peerIsOwner = !!peer && !isSelf && isAppOwner(peer.meta.uid);
  const peerProtected = peerIsOwner || (!!peer && !isSelf && props.peerProtected === true);
  const lockedForMe = locked && !isAppOwner(props.selfUid);
  // "Convidar": o host escolhe quem da plateia convidar PARA ESTA cadeira.
  const [pickingInvite, setPickingInvite] = useState(false);

  const title = peer ? peer.meta.name : seat === 0 ? 'Cadeira do dono' : `Assento Nº${seatDisplayNumber(seat)}`;
  const subtitle = peer
    ? peer.meta.onStage
      ? 'No palco'
      : 'Na plateia'
    : lockedForMe
      ? 'Cadeira trancada pelo host'
      : 'Cadeira livre';

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
      <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
        <div className="flex items-center gap-3">
          {peer ? (
            <AvatarBadge name={peer.meta.name} color={peer.meta.color} size={48} fontSize={20} imageUrl={peer.meta.avatarUrl} />
          ) : (
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-panel text-mist ring-1 ring-paper/15">
              <Icon name={locked ? 'lock' : 'armchair'} size={24} />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-base font-semibold text-paper">{title}</p>
            <p className="text-xs text-faint/70">
              {subtitle} • Cadeira Nº{seatDisplayNumber(seat)}
            </p>
          </div>
          <button
            onClick={props.onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Fechar"
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        {pickingInvite ? (
          <div className="mt-5">
            <p className="text-sm font-medium text-paper">
              Convidar alguém da plateia para a cadeira Nº{seatDisplayNumber(seat)}
            </p>
            {audience.length === 0 ? (
              <p className="mt-3 text-sm leading-relaxed text-mist">
                Ninguém na plateia agora — espere alguém entrar para convidar.
              </p>
            ) : (
              <div className="mt-3 max-h-64 space-y-2 overflow-y-auto">
                {audience.map((p) => {
                  const invited = props.sentSeatInvites.some((v) => v.uid === p.meta.uid);
                  return (
                    <div
                      key={p.meta.peerId}
                      className="flex items-center gap-3 rounded-xl bg-panel px-3 py-2.5 ring-1 ring-paper/10"
                    >
                      <AvatarBadge name={p.meta.name} color={p.meta.color} size={36} fontSize={15} imageUrl={p.meta.avatarUrl} />
                      <span className="flex min-w-0 flex-1 items-center gap-1 truncate font-medium text-paper">
                        <span className="min-w-0 truncate">{p.meta.name}</span>
                        <AdminBadges uid={p.meta.uid} size={13} />
                      </span>
                      {invited ? (
                        <button
                          onClick={() => props.onCancelInvite(p.meta.uid)}
                          className="shrink-0 rounded-full bg-paper/10 px-4 py-2 text-xs font-medium text-paper ring-1 ring-paper/20 active:scale-95"
                        >
                          Cancelar convite
                        </button>
                      ) : (
                        <button
                          onClick={() => {
                            void props.onInvite(p, seat);
                            props.onClose();
                          }}
                          className="shrink-0 rounded-full bg-brand px-4 py-2 text-xs font-semibold text-paper active:scale-95"
                        >
                          Convidar
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            <button
              onClick={() => setPickingInvite(false)}
              className="mt-4 w-full rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95"
            >
              Voltar
            </button>
          </div>
        ) : (
          <>
          {peerProtected && (
            <p className="mt-4 rounded-xl bg-paper/10 px-3 py-2.5 text-xs font-medium leading-relaxed text-mist ring-1 ring-paper/20">
              {peerIsOwner
                ? OWNER_IMMUNITY_NOTICE
                : 'O dono da sala só pode ser mutado ou descido pelo dono do app.'}
            </p>
          )}
          <div className="mt-5 grid grid-cols-4 gap-3">
            {isHost && (
              <>
                {!peer && props.canGoUpToThisSeat !== false && (
                  <ActionButton
                    icon="mic"
                    label="Subir"
                    onClick={() => {
                      props.onGoUp(seat);
                      props.onClose();
                    }}
                  />
                )}
                {!peer && props.canInviteToThisSeat !== false && (
                  <ActionButton
                    icon="share"
                    label="Convidar"
                    onClick={() => setPickingInvite(true)}
                  />
                )}
                {peer && !isSelf && (
                  <ActionButton
                    icon={props.peerMuted ? 'mic' : 'micOff'}
                    label={props.peerMuted ? 'Desmutar' : 'Mutar'}
                    disabled={peerProtected}
                    onClick={() => {
                      props.onMute(peer.meta.peerId);
                      props.onClose();
                    }}
                  />
                )}
                {peer && isSelf && (
                  <>
                    <ActionButton
                      icon={props.selfMuted ? 'mic' : 'micOff'}
                      label={props.selfMuted ? 'Me desmutar' : 'Me mutar'}
                      onClick={() => {
                        props.onMuteSelf();
                        props.onClose();
                      }}
                    />
                    <ActionButton
                      icon="leave"
                      label="Descer do palco"
                      onClick={() => {
                        props.onTakeDown(peer.meta.peerId);
                        props.onClose();
                      }}
                    />
                  </>
                )}
                {props.canToggleLock !== false && (
                  <ActionButton
                    icon={locked ? 'unlock' : 'lock'}
                    label={locked ? 'Destrancar o assento' : 'Trancar o assento'}
                    onClick={() => {
                      props.onToggleLock(seat);
                      props.onClose();
                    }}
                  />
                )}
                <ActionButton
                  icon="volumeOff"
                  label="Mutar todos"
                  onClick={() => {
                    props.onMuteAll();
                    props.onClose();
                  }}
                />
                {peer && !isSelf && (
                  <ActionButton
                    icon="leave"
                    label="Descer do palco"
                    danger
                    disabled={peerProtected}
                    onClick={() => {
                      props.onTakeDown(peer.meta.peerId);
                      props.onClose();
                    }}
                  />
                )}
                {peer && !isSelf && props.onKick && (
                  <ActionButton
                    icon="shield"
                    label="Expulsar da sala"
                    danger
                    disabled={peerProtected}
                    onClick={() => {
                      props.onKick?.(peer);
                      props.onClose();
                    }}
                  />
                )}
              </>
            )}
            {!isHost && (
              <>
                {!peer && props.canGoUpToThisSeat !== false && (
                  <ActionButton
                    icon="mic"
                    label={lockedForMe ? 'Trancada' : 'Subir'}
                    disabled={lockedForMe}
                    onClick={() => {
                      props.onGoUp(seat);
                      props.onClose();
                    }}
                  />
                )}
                {peer && !isSelf && (
                  <>
                    <ActionButton
                      icon="user"
                      label="Perfil"
                      onClick={() => {
                        props.onOpenProfile(peer);
                        props.onClose();
                      }}
                    />
                    <ActionButton
                      icon="gift"
                      label="Presentear"
                      onClick={() => {
                        props.onGift(peer);
                        props.onClose();
                      }}
                    />
                    <ActionButton
                      icon="flag"
                      label="Denunciar"
                      onClick={() => {
                        props.onReport(peer);
                        props.onClose();
                      }}
                    />
                  </>
                )}
                {peer && isSelf && (
                  <>
                    <ActionButton
                      icon="leave"
                      label="Descer do palco"
                      onClick={() => {
                        props.onTakeDown(peer.meta.peerId);
                        props.onClose();
                      }}
                    />
                    <ActionButton
                      icon={props.selfMuted ? 'mic' : 'micOff'}
                      label={props.selfMuted ? 'Me desmutar' : 'Me mutar'}
                      onClick={() => {
                        props.onMuteSelf();
                        props.onClose();
                      }}
                    />
                  </>
                )}
              </>
            )}
          </div>
          {peer && !isSelf && props.peerVolume && props.onPeerVolume && (
            <div className="mt-5 border-t border-paper/10 pt-4">
              <p className="text-xs font-medium text-faint/80">
                Volume de {peer.meta.name} para você
              </p>
              <div className="mt-2 flex items-center gap-3">
                <button
                  onClick={() => props.onMuteLocal(peer.meta.peerId)}
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ring-1 active:scale-90 ${
                    props.peerVolume.muted
                      ? 'bg-paper/20 text-paper ring-paper/30'
                      : 'bg-paper/10 text-paper ring-paper/20'
                  }`}
                  aria-label={props.peerVolume.muted ? `Ativar som de ${peer.meta.name} para você` : `Silenciar ${peer.meta.name} só para você`}
                >
                  <Icon name={props.peerVolume.muted ? 'volumeOff' : props.peerVolume.volume <= 0.35 ? 'volumeLow' : 'volume'} size={18} />
                </button>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(props.peerVolume.volume * 100)}
                  disabled={props.peerVolume.muted}
                  onChange={(e) => props.onPeerVolume?.(peer.meta.peerId, Number(e.target.value) / 100)}
                  className="min-h-11 flex-1 accent-paper disabled:opacity-40"
                  aria-label={`Volume de ${peer.meta.name} para você`}
                />
                <span className="w-10 shrink-0 text-right text-xs font-medium text-faint/80">
                  {props.peerVolume.muted ? 'Mudo' : `${Math.round(props.peerVolume.volume * 100)}%`}
                </span>
              </div>
              <p className="mt-1 text-xs text-faint/60">Só você ouve assim; não muda para o resto da sala.</p>
            </div>
          )}
          </>
        )}
        {lockedForMe && !peer && (
          <p className="mt-4 text-center text-xs text-faint/60">
            Esta cadeira está trancada — só o host destranca.
          </p>
        )}
      </div>
    </div>
  );
}
