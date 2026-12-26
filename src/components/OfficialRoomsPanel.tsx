/** Aba "Salas oficiais" do /pn (computador primeiro): agenda
 *  America/Sao_Paulo, escala UID 1–50 e fila de tickets do Suporte.
 *  Servidor (101) decide; aqui só pede e mostra o erro real.
 *  Sala nasce fechada e só abre por comando no chat oficial
 *  (/bem-vindos, /jogos, /suporte; fecha com /f...). Painel vê
 *  todas, inclusive fechadas; selo mostra porta e atendimento.
 *  UID 1, 2 e 3 são donos das salas oficiais (configuram descrição,
 *  horários e escala; abrem/fecham por comando). UID 1 intocável e
 *  UID 2/3 não mexem um no outro (botão some e servidor barra).
 *  Acusado não vê o
 *  próprio caso na fila (servidor filtra). */
import { useCallback, useEffect, useState } from 'react';
import {
  assignOfficialStaff, deleteOfficialSlot, listOfficialRoomsAdmin,
  listSupportTicketsStaff, replySupportTicket, setSupportTicketStatus,
  unassignOfficialStaff, updateOfficialRoomDescription, upsertOfficialSlot,
  type SupportTicket,
} from '../lib/officialRoomsApi';
import {
  TICKET_STATUS_LABELS, WEEKDAY_LABELS, canAssignOfficialStaff,
  canConfigureOfficialRooms, canTouchOfficialSlot, displayHm, officialRoleLabel,
  type OfficialSlot, type ServerOfficialRoom,
} from '../lib/officialRooms';
import '../official-rooms.css';

const PAGE = 50;

/** Fim de horário aceita 24:00 (meia-noite) sem converter p/ 23:59. */
function hmToMinutes(value: string): number | null {
  if (value === '24:00') return 24 * 60;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function validSlotRange(startsAt: string, endsAt: string): string | null {
  const start = hmToMinutes(startsAt);
  const end = hmToMinutes(endsAt);
  if (start === null || start >= 24 * 60) return 'Horário inicial inválido (HH:MM).';
  if (end === null) return 'Horário final inválido: use HH:MM ou 24:00 (meia-noite).';
  if (end <= start) return 'Horário final deve ser depois do inicial.';
  return null;
}

/**
 * Atribuir ticket: staff UID 4–50 atribui a si ou a outra staff,
 * nunca a dono UID 1–3; dono UID 2/3 atribui a si/staff, nunca a
 * outro dono; UID 1 atribui a qualquer um menos o acusado.
 * Denúncia contra dono UID 2/3 só UID 1 vê/atende/atribui (a si);
 * contra UID 1, staff atende e UID 1 (acusado) não vê.
 */
function canAssignTicket(
  actorUid: number | null, targetUid: number,
  ticket: Pick<SupportTicket, 'target_uid'>,
): boolean {
  if (!actorUid || actorUid < 1 || actorUid > 50) return false;
  if (!Number.isInteger(targetUid) || targetUid < 1 || targetUid > 50) return false;
  if (ticket.target_uid != null && targetUid === ticket.target_uid) return false;
  if (ticket.target_uid != null && ticket.target_uid >= 2 &&
      ticket.target_uid <= 3) {
    return actorUid === 1 && targetUid === 1;
  }
  if (actorUid === 1) return true;
  if (targetUid >= 1 && targetUid <= 3) return targetUid === actorUid;
  return true;
}

/** Papel host da escala é só dos donos UID 1–3 (servidor barra). */
function staffRoleFor(roomKind: string, uid: number): string {
  if (roomKind === 'support') return 'support';
  return uid >= 1 && uid <= 3 ? 'host' : 'moderator';
}

export default function OfficialRoomsPanel({ meUid }: { meUid: string }) {
  const actorUid = Number(meUid) || null;
  const canManage = canConfigureOfficialRooms(actorUid);
  const [rooms, setRooms] = useState<ServerOfficialRoom[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [ticketTotal, setTicketTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    slug: 'bem-vindo-ao-fallou', weekday: 1, startsAt: '19:00', endsAt: '21:00', label: '',
  });
  const [staffUid, setStaffUid] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<Record<string, {
    weekday: number; startsAt: string; endsAt: string; label: string;
  }>>({});
  const [openTicket, setOpenTicket] = useState<string | null>(null);
  const [reply, setReply] = useState<Record<string, string>>({});
  const [assignUid, setAssignUid] = useState<Record<string, string>>({});
  const [descriptions, setDescriptions] = useState<Record<string, string>>({});

  const reload = useCallback(async (keepDescriptionDrafts = false) => {
    const [roomsRes, ticketsRes] = await Promise.all([
      listOfficialRoomsAdmin(), listSupportTicketsStaff(null, PAGE, 0),
    ]);
    if (roomsRes.error) setError(roomsRes.error);
    else {
      setRooms(roomsRes.data ?? []);
      // Rascunho de descrição não sobrevive ao reload comum: o
      // texto que vale é o do servidor. No conflito de versão o
      // rascunho FICA (keepDescriptionDrafts) p/ o dono rever o
      // texto novo acima e decidir, sem perder o que escreveu.
      if (!keepDescriptionDrafts) setDescriptions({});
    }
    if (ticketsRes.error) setError((cur) => cur ?? ticketsRes.error);
    else {
      setTickets(ticketsRes.data?.tickets ?? []);
      setTicketTotal(ticketsRes.data?.total ?? 0);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  const act = async (run: () => Promise<{ error: string | null }>) => {
    setBusy(true);
    const res = await run();
    setBusy(false);
    if (res.error) setError(res.error);
    else { setError(null); await reload(); }
  };

  const loadMoreTickets = async () => {
    const res = await listSupportTicketsStaff(null, PAGE, tickets.length);
    if (res.error) setError(res.error);
    else if (res.data) {
      setTickets((cur) => [...cur, ...(res.data?.tickets ?? [])]);
      setTicketTotal(res.data.total);
    }
  };

  const startEdit = (slot: OfficialSlot) => setEditing((cur) => ({
    ...cur,
    [slot.id]: {
      weekday: slot.weekday,
      startsAt: slot.starts_at,
      endsAt: slot.ends_at, // 24:00 fica 24:00 (meia-noite)
      label: slot.label,
    },
  }));

  return (
    <div className="ofr-wrap">
      {error && <div className="ofr-error" role="alert">{error}</div>}
      {!canManage && (
        <p className="ofr-desc">
          Descrição, horários e escala: só os donos UID 1–3 gerenciam
          (UID 1 intocável; UID 2/3 sem tocar um no outro).
          Você atende a fila de tickets abaixo; caso contra você não aparece aqui.
        </p>
      )}

      <div className="ofr-grid">
        {rooms.map((room) => (
          <section key={room.slug} className="ofr-card" aria-label={room.title}>
            <h3>{room.title}</h3>
            <p className="ofr-desc">{room.description}</p>
            {canManage && (
              <span className="ofr-actions">
                <textarea
                  className="ofr-input" rows={3} maxLength={500}
                  aria-label={`Descrição de ${room.title}`}
                  value={descriptions[room.slug] ?? room.description}
                  onChange={(e) => setDescriptions((cur) => ({
                    ...cur, [room.slug]: e.target.value,
                  }))}
                />
                <button
                  type="button" disabled={busy}
                  onClick={() => void (async () => {
                    setBusy(true);
                    // Versão carregada da lista: outro dono salvou
                    // no meio = conflito no servidor, sem
                    // sobrescrever; recarrega mantendo o rascunho.
                    const loadedVersion = (room as ServerOfficialRoom & {
                      description_version?: number;
                    }).description_version;
                    const res = await updateOfficialRoomDescription(
                      room.slug,
                      descriptions[room.slug] ?? room.description,
                      loadedVersion,
                    );
                    setBusy(false);
                    if (res.error) {
                      setError(res.error);
                      if (/conflito/i.test(res.error)) {
                        await reload(true);
                      }
                      return;
                    }
                    setError(null);
                    setDescriptions((cur) => {
                      const next = { ...cur };
                      delete next[room.slug];
                      return next;
                    });
                    await reload();
                  })()}
                >
                  Salvar descrição
                </button>
              </span>
            )}
            <span className={`ofr-badge ${room.is_open ? 'ofr-open' : 'ofr-closed'}`}>
              {room.is_open ? 'Sala aberta' : 'Sala fechada (não aparece na Festa)'}
              {` · ${room.service_open ? 'atendimento aberto' : 'atendimento fechado'} · ID ${room.code}`}
            </span>
            <p className="ofr-desc">
              Abrir/fechar só pelo comando no chat oficial (UID 1–3); /help lista todos.
              {typeof room.stage_invite_only === 'boolean' && (
                <> Palco só-convidados: {room.stage_invite_only ? 'ligado' : 'desligado'}
                {room.seat_theme ? ` · tema das cadeiras: ${room.seat_theme}` : ''}.</>
              )}
            </p>
            <div className="ofr-table-wrap">
              <table className="ofr-table">
                <thead><tr><th>Dia</th><th>Horário (Brasília)</th><th>Equipe</th><th /></tr></thead>
                <tbody>
                  {room.slots.map((slot) => {
                    const touchable = canTouchOfficialSlot(actorUid, slot);
                    const draft = editing[slot.id];
                    return (
                      <tr key={slot.id}>
                        <td>{WEEKDAY_LABELS[slot.weekday]}{slot.label ? ` — ${slot.label}` : ''}</td>
                        <td>
                          {displayHm(slot.starts_at)}–{slot.ends_at}
                          {slot.ends_at === '24:00' ? ' (meia-noite)' : ''}
                          {!slot.is_active && (
                            <span className="ofr-badge ofr-closed"> desativado</span>
                          )}
                          {draft && (
                            <span className="ofr-actions" style={{ marginTop: 8 }}>
                              <select
                                className="ofr-input" style={{ width: 'auto' }}
                                value={draft.weekday} aria-label="Dia do horário"
                                onChange={(e) => setEditing((cur) => ({
                                  ...cur, [slot.id]: { ...draft, weekday: Number(e.target.value) },
                                }))}
                              >
                                {WEEKDAY_LABELS.map((d, i) => (
                                  <option key={d} value={i}>{d}</option>
                                ))}
                              </select>
                              <input
                                type="time" className="ofr-input" style={{ width: 110 }}
                                value={draft.startsAt} aria-label="Início"
                                onChange={(e) => setEditing((cur) => ({
                                  ...cur, [slot.id]: { ...draft, startsAt: e.target.value },
                                }))}
                              />
                              <input
                                type="text" inputMode="numeric"
                                pattern="(?:[01][0-9]|2[0-3]):[0-5][0-9]|24:00"
                                title="HH:MM ou 24:00 (meia-noite)"
                                className="ofr-input" style={{ width: 110 }}
                                value={draft.endsAt} aria-label="Fim (HH:MM ou 24:00)"
                                onChange={(e) => setEditing((cur) => ({
                                  ...cur, [slot.id]: { ...draft, endsAt: e.target.value },
                                }))}
                              />
                              <input
                                className="ofr-input" style={{ width: 140 }}
                                value={draft.label} maxLength={120} aria-label="Rótulo"
                                onChange={(e) => setEditing((cur) => ({
                                  ...cur, [slot.id]: { ...draft, label: e.target.value },
                                }))}
                              />
                              <button
                                type="button" disabled={busy}
                                onClick={() => void act(async () => {
                                  const rangeError = validSlotRange(draft.startsAt, draft.endsAt);
                                  if (rangeError) return { error: rangeError };
                                  const res = await upsertOfficialSlot({
                                    id: slot.id, slug: room.slug, weekday: draft.weekday,
                                    startsAt: draft.startsAt, endsAt: draft.endsAt,
                                    label: draft.label, isActive: slot.is_active,
                                  });
                                  if (!res.error) {
                                    setEditing((cur) => {
                                      const next = { ...cur };
                                      delete next[slot.id];
                                      return next;
                                    });
                                  }
                                  return res;
                                })}
                              >
                                Salvar horário
                              </button>
                            </span>
                          )}
                        </td>
                        <td>
                          {slot.staff.map((s) => (
                            <span key={s.uid} className="ofr-chip">
                              UID {s.uid} {s.display_name} ({officialRoleLabel(s.uid) ?? s.role})
                              {canManage && canAssignOfficialStaff(actorUid, s.uid) && (
                                <button
                                  type="button" disabled={busy}
                                  aria-label={`Tirar UID ${s.uid} da escala`}
                                  onClick={() => void act(
                                    () => unassignOfficialStaff(slot.id, s.uid),
                                  )}
                                >
                                  ×
                                </button>
                              )}
                            </span>
                          ))}
                          {canManage && touchable && (
                            <span className="ofr-chip">
                              <input
                                inputMode="numeric" placeholder="UID 1–50" size={8}
                                value={staffUid[slot.id] ?? ''}
                                aria-label="UID para escalar"
                                onChange={(e) => setStaffUid({
                                  ...staffUid, [slot.id]: e.target.value,
                                })}
                              />
                              <button
                                type="button"
                                disabled={busy || !canAssignOfficialStaff(actorUid, Number(staffUid[slot.id]))}
                                title={canAssignOfficialStaff(actorUid, Number(staffUid[slot.id])) ? undefined : 'UID 2/3 não escala outro dono; use UID 1–50 permitido'}
                                onClick={() => void act(() => assignOfficialStaff(
                                  slot.id, Number(staffUid[slot.id]),
                                  staffRoleFor(room.kind, Number(staffUid[slot.id])),
                                ))}
                              >
                                Escalar
                              </button>
                            </span>
                          )}
                        </td>
                        <td>
                          {canManage && touchable && (
                            <span className="ofr-actions">
                              <button type="button" disabled={busy} onClick={() => startEdit(slot)}>
                                Editar
                              </button>
                              <button
                                type="button" disabled={busy}
                                onClick={() => void act(() => upsertOfficialSlot({
                                  id: slot.id, slug: room.slug, weekday: slot.weekday,
                                  startsAt: slot.starts_at,
                                  endsAt: slot.ends_at,
                                  label: slot.label, isActive: !slot.is_active,
                                }))}
                              >
                                {slot.is_active ? 'Desativar' : 'Reativar'}
                              </button>
                              <button
                                type="button" disabled={busy}
                                onClick={() => void act(() => deleteOfficialSlot(slot.id))}
                              >
                                Apagar
                              </button>
                            </span>
                          )}
                          {canManage && !touchable && (
                            <span className="ofr-desc">Horário de outro dono</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {room.slots.length === 0 && (
                    <tr><td colSpan={4}>Sem horários (ativos ou desativados) — cadastre abaixo.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        ))}
      </div>

      {canManage && (
        <form
          className="ofr-form"
          onSubmit={(e) => {
            e.preventDefault();
            const rangeError = validSlotRange(form.startsAt, form.endsAt);
            if (rangeError) { setError(rangeError); return; }
            void act(() => upsertOfficialSlot({
              id: null, slug: form.slug, weekday: form.weekday,
              startsAt: form.startsAt, endsAt: form.endsAt,
              label: form.label, isActive: true,
            }));
          }}
        >
          <label>Sala
            <select
              className="ofr-input" value={form.slug}
              onChange={(e) => setForm({ ...form, slug: e.target.value })}
            >
              {rooms.map((r) => <option key={r.slug} value={r.slug}>{r.title}</option>)}
            </select>
          </label>
          <label>Dia
            <select
              className="ofr-input" value={form.weekday}
              onChange={(e) => setForm({ ...form, weekday: Number(e.target.value) })}
            >
              {WEEKDAY_LABELS.map((d, i) => <option key={d} value={i}>{d}</option>)}
            </select>
          </label>
          <label>Início (Brasília)
            <input
              type="time" required className="ofr-input" value={form.startsAt}
              onChange={(e) => setForm({ ...form, startsAt: e.target.value })}
            />
          </label>
          <label>Fim (Brasília, 24:00 = meia-noite)
            <input
              type="text" required inputMode="numeric"
              pattern="(?:[01][0-9]|2[0-3]):[0-5][0-9]|24:00"
              title="HH:MM ou 24:00 (meia-noite)"
              className="ofr-input" value={form.endsAt}
              onChange={(e) => setForm({ ...form, endsAt: e.target.value })}
            />
          </label>
          <label>Rótulo
            <input
              className="ofr-input" value={form.label} maxLength={120}
              placeholder="Ex.: Recepção de novatos"
              onChange={(e) => setForm({ ...form, label: e.target.value })}
            />
          </label>
          <button type="submit" disabled={busy}>Adicionar horário</button>
        </form>
      )}

      <section className="ofr-card" aria-label="Tickets do Suporte Fallou">
        <h3>Suporte Fallou — tickets privados ({ticketTotal})</h3>
        <p className="ofr-desc">
          Nota interna nunca aparece para o autor. Denúncia contra você não
          aparece nesta fila.
        </p>
        {tickets.map((t) => (
          <article key={t.id} className="ofr-msg">
            <div className="ofr-actions">
              <strong>{t.protocol}</strong>
              <span>{t.category === 'denuncia' ? 'Denúncia' : 'Dúvida'}</span>
              <span>autor UID {t.requester_uid}</span>
              {t.target_uid != null && <span>alvo UID {t.target_uid}</span>}
              <span>{TICKET_STATUS_LABELS[t.status] ?? t.status}</span>
              {t.assigned_staff_uid != null && (
                <span>responsável UID {t.assigned_staff_uid}</span>
              )}
              <button
                type="button"
                onClick={() => setOpenTicket(openTicket === t.id ? null : t.id)}
              >
                {openTicket === t.id ? 'Fechar' : 'Ler e responder'}
              </button>
            </div>
            <p className="ofr-desc" style={{ marginTop: 4 }}>{t.subject}</p>
            {openTicket === t.id && (
              <div>
                {t.messages.map((m, i) => (
                  <p key={i} className={`ofr-msg ${m.is_internal_note ? 'ofr-note' : ''}`}>
                    <strong>
                      {m.is_internal_note
                        ? `Nota interna (UID ${m.author_uid})`
                        : m.author_uid === t.requester_uid
                          ? `Autor UID ${m.author_uid}`
                          : `Equipe UID ${m.author_uid}`}
                      :
                    </strong>{' '}
                    {m.body}
                  </p>
                ))}
                <textarea
                  className="ofr-input" rows={3} maxLength={4000}
                  placeholder="Resposta ao autor ou nota interna"
                  value={reply[t.id] ?? ''}
                  aria-label="Resposta do ticket"
                  onChange={(e) => setReply({ ...reply, [t.id]: e.target.value })}
                />
                <div className="ofr-actions" style={{ marginTop: 8 }}>
                  <button
                    type="button" disabled={busy || !(reply[t.id] ?? '').trim()}
                    onClick={() => void act(async () => {
                      const res = await replySupportTicket(t.id, reply[t.id].trim(), false);
                      if (!res.error) setReply((cur) => ({ ...cur, [t.id]: '' }));
                      return res;
                    })}
                  >
                    Responder ao autor
                  </button>
                  <button
                    type="button" disabled={busy || !(reply[t.id] ?? '').trim()}
                    onClick={() => void act(async () => {
                      const res = await replySupportTicket(t.id, reply[t.id].trim(), true);
                      if (!res.error) setReply((cur) => ({ ...cur, [t.id]: '' }));
                      return res;
                    })}
                  >
                    Salvar nota interna
                  </button>
                  <input
                    inputMode="numeric" placeholder="Responsável UID 1–50" size={16}
                    value={assignUid[t.id] ?? ''}
                    aria-label="Responsável pelo ticket"
                    onChange={(e) => setAssignUid({ ...assignUid, [t.id]: e.target.value })}
                  />
                  <button
                    type="button"
                    disabled={busy || (Boolean(assignUid[t.id]) && !canAssignTicket(actorUid, Number(assignUid[t.id]), t))}
                    title={canAssignTicket(actorUid, Number(assignUid[t.id]), t) ? undefined : 'Staff atribui a si/outra staff, nunca a dono; denúncia contra dono UID 2/3 só UID 1 atende'}
                    onClick={() => void act(() => setSupportTicketStatus(
                      t.id, 'em_atendimento', Number(assignUid[t.id]) || null,
                    ))}
                  >
                    Atribuir e atender
                  </button>
                  {actorUid != null && actorUid >= 4 && actorUid <= 50 && (
                    <button
                      type="button" disabled={busy}
                      onClick={() => void act(() => setSupportTicketStatus(
                        t.id, 'em_atendimento', actorUid,
                      ))}
                    >
                      Atribuir a mim
                    </button>
                  )}
                  <button
                    type="button" disabled={busy}
                    onClick={() => void act(
                      () => setSupportTicketStatus(t.id, 'aguardando_usuario'),
                    )}
                  >
                    Aguardando usuário
                  </button>
                  <button
                    type="button" disabled={busy || t.status === 'resolvido'}
                    onClick={() => void act(
                      () => setSupportTicketStatus(t.id, 'resolvido'),
                    )}
                  >
                    Resolver
                  </button>
                </div>
              </div>
            )}
          </article>
        ))}
        {tickets.length === 0 && (
          <p className="ofr-desc">Nenhum ticket na fila (ou a 101 ainda não foi aplicada).</p>
        )}
        {tickets.length < ticketTotal && (
          <button type="button" disabled={busy} onClick={() => void loadMoreTickets()}>
            Carregar mais tickets
          </button>
        )}
      </section>
    </div>
  );
}
