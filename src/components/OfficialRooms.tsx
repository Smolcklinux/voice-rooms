import { useCallback, useEffect, useState } from 'react';
import type { Profile, RoomInfo } from '../lib/types';
import { PET_IMAGES } from '../assets/pets';
import { Icon } from './icons';
import {
  TICKET_STATUS_LABELS,
  officialRoomInfo,
  clearLegacyOfficialLocalData,
  formatShiftGroup,
  groupOfficialSlots,
  officialCatalog,
  officialRoleLabel,
  serviceStatus,
  validateSupportTicket,
  type ServerOfficialRoom,
  type SupportTicketKind,
} from '../lib/officialRooms';
import {
  createSupportTicket,
  listMySupportTickets,
  listOfficialRooms,
  replySupportTicket,
  type SupportTicket,
} from '../lib/officialRoomsApi';
import '../official-rooms.css';

/**
 * Salas oficiais NÃO são fixadas na Festa (Gabriel, 2026-12-22):
 * fechadas somem, abertas por comando no chat oficial aparecem na
 * lista normal. Este componente é só o "Pedir ajuda" de dentro da
 * sala Suporte aberta: folha com horários e ticket privado via RPC
 * real. Sem servidor/101 ou com Suporte fechado, erro honesto.
 */
export default function OfficialRooms({ profile, onJoinRoom }: { profile: Profile; onJoinRoom?: (room: RoomInfo, isHost: boolean) => void }) {
  const [support, setSupport] = useState<ServerOfficialRoom | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [now] = useState(() => new Date());

  const reload = useCallback(async () => {
    const res = await listOfficialRooms();
    if (res.error || !res.data) {
      setSupport(null);
      setError(res.error ?? 'Não consegui carregar o suporte agora.');
      return;
    }
    const found = res.data.find((r) => r.kind === 'support' && r.is_open) ?? null;
    setSupport(found);
    setError(found ? null : 'O Suporte Fallou está fechado agora.');
  }, []);

  useEffect(() => {
    clearLegacyOfficialLocalData();
    void reload();
  }, [reload]);

  return (
    <>
      <button
        type="button"
        data-testid="official-support-ask"
        className="official-btn-ghost mt-3"
        onClick={() => { void reload(); setOpen(true); }}
      >
        <Icon name="chat" size={14} />
        Pedir ajuda (fila privada)
      </button>
      {open && error && (
        <div className="official-ticket mt-3" role="alert">
          <p className="text-[13px] font-semibold text-paper">
            Salas oficiais indisponíveis agora
          </p>
          <p className="mt-1 text-[13px] leading-relaxed text-mist">{error}</p>
          <button className="official-btn-ghost mt-3" onClick={() => void reload()}>
            <Icon name="refresh" size={14} />
            Tentar de novo
          </button>
        </div>
      )}
      {open && support && (
        <OfficialRoomSheet
          server={support}
          profile={profile}
          now={now}
          onClose={() => setOpen(false)}
          onJoin={() => {
            setOpen(false);
            // Entrar de verdade pelo portão normal do App (sala
            // oficial fechada barra comum no servidor).
            onJoinRoom?.(officialRoomInfo(support), false);
          }}
          onOpenGames={() => {
            setOpen(false);
            onJoinRoom?.(officialRoomInfo(support), false);
          }}
          onOpenSupport={() => setOpen(false)}
        />
      )}
    </>
  );
}

function OfficialRoomSheet({
  server,
  profile,
  now,
  onClose,
  onJoin,
  onOpenGames,
  onOpenSupport,
}: {
  server: ServerOfficialRoom;
  profile: Profile;
  now: Date;
  onClose: () => void;
  onJoin: () => void;
  onOpenGames: () => void;
  onOpenSupport: () => void;
}) {
  const catalog = officialCatalog(server.kind);
  const status = serviceStatus(server, now);
  const groups = groupOfficialSlots(server.slots);

  const [ticketKind, setTicketKind] = useState<SupportTicketKind>('duvida');
  const [subject, setSubject] = useState('');
  const [details, setDetails] = useState('');
  const [targetUid, setTargetUid] = useState('');
  const [formError, setFormError] = useState('');
  const [sentProtocol, setSentProtocol] = useState('');
  const [busy, setBusy] = useState(false);
  const [mine, setMine] = useState<SupportTicket[] | null>(null);
  const [mineError, setMineError] = useState('');
  const [replyText, setReplyText] = useState<Record<string, string>>({});

  const loadMine = useCallback(async () => {
    const res = await listMySupportTickets();
    if (res.error || !res.data) {
      setMine(null);
      setMineError(res.error ?? 'Não consegui carregar seus pedidos.');
    } else {
      setMineError('');
      setMine(res.data);
    }
  }, []);

  useEffect(() => {
    if (server.kind === 'support') void loadMine();
  }, [server.kind, loadMine]);

  const submitTicket = async () => {
    const input = { kind: ticketKind, subject, details, targetUid };
    const errors = validateSupportTicket(input, profile.uid);
    if (errors.length > 0) {
      setFormError(errors[0]);
      setSentProtocol('');
      return;
    }
    setBusy(true);
    const res = await createSupportTicket({
      category: ticketKind,
      subject: subject.trim(),
      body: details.trim(),
      targetUid: ticketKind === 'denuncia' ? Number(targetUid) : null,
    });
    setBusy(false);
    if (res.error || !res.data) {
      setFormError(res.error ?? 'Não consegui enviar. Tente de novo.');
      setSentProtocol('');
      return;
    }
    setFormError('');
    setSentProtocol(res.data.protocol);
    setSubject('');
    setDetails('');
    setTargetUid('');
    void loadMine();
  };

  const sendReply = async (ticketId: string) => {
    const body = (replyText[ticketId] ?? '').trim();
    if (!body) return;
    setBusy(true);
    const res = await replySupportTicket(ticketId, body, false);
    setBusy(false);
    if (res.error) {
      setFormError(res.error);
      return;
    }
    setReplyText((cur) => ({ ...cur, [ticketId]: '' }));
    void loadMine();
  };

  return (
    <div
      className="official-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={server.title}
      onClick={onClose}
    >
      <div className="official-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3">
          <span
            className="official-card-pet"
            style={{ background: `linear-gradient(135deg, ${catalog.color}, #141a24)` }}
          >
            <img src={PET_IMAGES[catalog.petId]} alt={`Pet ${catalog.petName}`} />
          </span>
          <div className="min-w-0 flex-1">
            <span className="official-badge">
              <Icon name="shield" size={11} />
              Sala oficial · ID {server.code}
            </span>
            <h3 className="mt-1 text-lg font-bold leading-tight text-paper">{server.title}</h3>
            <p className="text-[13px] leading-relaxed text-mist">{server.description}</p>
          </div>
          <button className="official-btn-ghost" onClick={onClose} aria-label="Fechar">
            <Icon name="close" size={16} />
          </button>
        </div>

        <div className="official-sheet-cols mt-4">
          <div>
            <h4 className="text-sm font-semibold text-paper">Horários e escala</h4>
            <p className="mt-1 text-xs leading-relaxed text-faint/70">
              A sala só fica aberta quando a equipe abre pelo comando no chat
              oficial. O horário abaixo é o do atendimento (horário de Brasília).
            </p>
            <span className={`official-status mt-2 ${status.open ? 'official-status-open' : 'official-status-closed'}`}>
              <span className="official-status-dot" aria-hidden="true" />
              {status.label}
            </span>
            <div className="mt-2">
              {groups.map((group) => (
                <div key={`${group.label}-${group.startsAt}`} className="official-shift-row">
                  <span className="text-mist">
                    <strong className="text-paper">{group.label}</strong>
                    <span className="block text-[11px] text-faint/60">
                      Plantão:{' '}
                      {group.staff.length > 0
                        ? group.staff
                          .map((s) => `UID ${s.uid} (${officialRoleLabel(s.uid) ?? 'staff'})`)
                          .join(', ')
                        : 'a confirmar'}
                    </span>
                  </span>
                  <span className="shrink-0 font-semibold text-paper">
                    {formatShiftGroup(group)}
                  </span>
                </div>
              ))}
              {groups.length === 0 && (
                <p className="text-xs text-faint/60">
                  Sem horário de atendimento cadastrado ainda.
                </p>
              )}
            </div>
          </div>

          <div className="mt-5 sm:mt-0">
            {server.kind === 'welcome' && (
              <>
                <h4 className="text-sm font-semibold text-paper">Como funciona</h4>
                <ul className="mt-2 space-y-2 text-[13px] leading-relaxed text-mist">
                  <li>Fallou é só para maiores de 18 anos. Respeito sempre: sem assédio, spam ou conteúdo impróprio.</li>
                  <li>Na Festa você entra nas salas de voz. No Planeta conhece gente. Em Momentos, só foto.</li>
                  <li>Cada pessoa tem a própria sala. As oficiais são da plataforma e só aparecem quando a equipe abre pelo comando no chat oficial.</li>
                  <li>Problema ou denúncia: use o Suporte Fallou. O pedido é privado.</li>
                </ul>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button className="official-btn-primary" onClick={onJoin}>
                    <Icon name="mic" size={15} />
                    Entrar na recepção
                  </button>
                  <button className="official-btn-ghost" onClick={onOpenSupport}>
                    <Icon name="chat" size={14} />
                    Ir ao suporte
                  </button>
                </div>
              </>
            )}

            {server.kind === 'games' && (
              <>
                <h4 className="text-sm font-semibold text-paper">O que rola aqui</h4>
                <div className="mt-2 space-y-2">
                  <div className="official-ticket flex items-center gap-3">
                    <Icon name="dice" size={20} />
                    <span className="flex-1 text-[13px] text-mist">
                      <strong className="block text-paper">Ludo em duplas</strong>
                      Entre na sala e abra o Ludo com a voz ligada.
                    </span>
                  </div>
                  <div className="official-ticket flex items-center gap-3">
                    <Icon name="film" size={20} />
                    <span className="flex-1 text-[13px] text-mist">
                      <strong className="block text-paper">Cinema</strong>
                      Vídeo do YouTube para a sala toda, nunca câmera.
                    </span>
                  </div>
                  <div className="official-ticket flex items-center gap-3">
                    <Icon name="gamepad" size={20} />
                    <span className="flex-1 text-[13px] text-mist">
                      <strong className="block text-paper">Dominó em duplas</strong>
                      Na mesma sala, em duplas e com voz contínua. Sem aposta.
                    </span>
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button className="official-btn-primary" onClick={onJoin}>
                    <Icon name="mic" size={15} />
                    Entrar e jogar
                  </button>
                  <button className="official-btn-ghost" onClick={onOpenGames}>
                    <Icon name="dice" size={14} />
                    Salas com jogo rolando
                  </button>
                </div>
              </>
            )}

            {server.kind === 'support' && (
              <>
                <h4 className="text-sm font-semibold text-paper">Pedir ajuda (fila privada)</h4>
                <p className="mt-1 text-xs leading-relaxed text-faint/70">
                  Só você e a equipe oficial veem o pedido. Nada aparece no chat da
                  sala, e quem foi denunciado não vê o caso nem sabe quem denunciou.
                  {!status.open && ' Atendimento fechado agora: o pedido entra na fila e é respondido no próximo turno.'}
                </p>
                <div className="mt-3 flex gap-2" role="group" aria-label="Tipo do pedido">
                  {([['duvida', 'Dúvida'], ['denuncia', 'Denúncia']] as const).map(([kind, label]) => (
                    <button
                      key={kind}
                      aria-pressed={ticketKind === kind}
                      className={ticketKind === kind ? 'official-btn-primary' : 'official-btn-ghost'}
                      onClick={() => setTicketKind(kind)}
                    >
                      <Icon name={kind === 'denuncia' ? 'flag' : 'chat'} size={14} />
                      {label}
                    </button>
                  ))}
                </div>
                <input
                  className="official-input mt-3"
                  placeholder="Assunto curto"
                  maxLength={120}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  aria-label="Assunto do pedido"
                />
                {ticketKind === 'denuncia' && (
                  <input
                    className="official-input mt-2"
                    placeholder="UID de quem você está denunciando (só números)"
                    inputMode="numeric"
                    value={targetUid}
                    onChange={(e) => setTargetUid(e.target.value.replace(/[^0-9]/g, ''))}
                    aria-label="UID denunciado"
                  />
                )}
                <textarea
                  className="official-input mt-2"
                  placeholder="Descreva o que aconteceu"
                  rows={4}
                  maxLength={4000}
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  aria-label="Descrição do pedido"
                />
                {formError && (
                  <p className="mt-2 text-[13px] font-medium text-red-300" role="alert">{formError}</p>
                )}
                {sentProtocol && (
                  <p className="mt-2 flex items-center gap-1.5 text-[13px] font-semibold text-emerald-300" role="status">
                    <Icon name="check" size={15} />
                    Pedido registrado no servidor. Protocolo {sentProtocol}.
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    className="official-btn-primary"
                    data-testid="official-support-submit"
                    disabled={busy}
                    onClick={() => void submitTicket()}
                  >
                    <Icon name="send" size={15} />
                    Enviar para a fila
                  </button>
                  <button className="official-btn-ghost" onClick={onJoin}>
                    <Icon name="mic" size={14} />
                    Entrar na sala
                  </button>
                </div>

                <h5 className="mt-5 text-[13px] font-semibold text-paper">Meus pedidos</h5>
                {mineError && (
                  <p className="mt-1 text-xs text-red-300" role="alert">{mineError}</p>
                )}
                {mine !== null && mine.length === 0 && (
                  <p className="mt-1 text-xs text-faint/60">Nenhum pedido por aqui ainda.</p>
                )}
                <div className="mt-2 space-y-2">
                  {(mine ?? []).map((ticket) => (
                    <div key={ticket.id} className="official-ticket">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-faint/70">
                        <span className="font-bold text-paper">{ticket.protocol}</span>
                        <span>{ticket.category === 'denuncia' ? 'Denúncia' : 'Dúvida'}</span>
                        <span>{TICKET_STATUS_LABELS[ticket.status] ?? ticket.status}</span>
                      </div>
                      <p className="mt-1 text-[13px] font-semibold text-paper">{ticket.subject}</p>
                      <div className="mt-1 space-y-1">
                        {ticket.messages.map((m, i) => (
                          <p key={i} className="text-[13px] leading-relaxed text-mist">
                            <strong className="text-paper">
                              {m.author_uid === Number(profile.uid) ? 'Você' : 'Equipe oficial'}:
                            </strong>{' '}
                            {m.body}
                          </p>
                        ))}
                      </div>
                      {ticket.status !== 'resolvido' && ticket.status !== 'fechado' && (
                        <div className="mt-2 flex gap-2">
                          <input
                            className="official-input"
                            placeholder="Responder à equipe"
                            value={replyText[ticket.id] ?? ''}
                            onChange={(e) => setReplyText((cur) => ({
                              ...cur, [ticket.id]: e.target.value,
                            }))}
                            aria-label="Responder à equipe"
                          />
                          <button
                            className="official-btn-ghost shrink-0"
                            disabled={busy}
                            onClick={() => void sendReply(ticket.id)}
                          >
                            <Icon name="send" size={14} />
                            Enviar
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
