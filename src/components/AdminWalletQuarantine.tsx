import { useCallback, useEffect, useState } from 'react';
import {
  decideWalletQuarantine,
  listWalletQuarantine,
  type WalletQuarantineEntry,
} from '../lib/db';

/**
 * Fila de quarentena da carteira (ponte 094): saldo local declarado
 * acima do teto plausível, mesmo aparelho em outra conta ou migração
 * fora do prazo. Só o UID 1 decide, sempre com motivo (Registro).
 */
export default function AdminWalletQuarantine({
  meUid,
  showNotice,
}: {
  meUid: string;
  showNotice: (msg: string) => void;
}) {
  const [entries, setEntries] = useState<WalletQuarantineEntry[] | null>(null);
  const [error, setError] = useState('');
  const [reason, setReason] = useState('');
  const [busyUid, setBusyUid] = useState('');

  const load = useCallback(async () => {
    const res = await listWalletQuarantine(meUid);
    if (res.ok) {
      setEntries(res.entries);
      setError('');
    } else {
      setEntries([]);
      setError(res.error);
    }
  }, [meUid]);

  useEffect(() => {
    void load();
  }, [load]);

  if (meUid !== '1') return null;

  const decide = async (entry: WalletQuarantineEntry, decision: 'release' | 'reject') => {
    if (!reason.trim()) {
      showNotice('Digite o motivo da decisão — ele fica gravado no Registro.');
      return;
    }
    setBusyUid(entry.uid);
    try {
      const res = await decideWalletQuarantine(meUid, entry, decision, reason);
      if (!res.ok) {
        showNotice(res.error);
        return;
      }
      showNotice(
        decision === 'release'
          ? `Quarentena do UID ${entry.uid} liberada e creditada. Está no Registro.`
          : `Excesso do UID ${entry.uid} recusado. Está no Registro.`,
      );
      setReason('');
      await load();
    } finally {
      setBusyUid('');
    }
  };

  const fmt = (n: number) => n.toLocaleString('pt-BR');
  const statusLabel = (s: string) =>
    s === 'quarantined_device'
      ? 'mesmo aparelho em outra conta (ou conta suspensa)'
      : s === 'quarantined_deadline'
        ? 'migração fora do prazo'
        : 'acima do teto plausível';

  return (
    <div className="pn-card pn-section" data-testid="pn-wallet-quarantine">
      <h2 className="text-base font-bold text-paper">Quarentena da carteira</h2>
      <p className="pn-hint">
        Saldo declarado na migração que não creditou sozinho. Liberar credita na hora;
        recusar descarta o excesso. Só você (UID 1) decide, com motivo.
      </p>
      {error && <p className="pn-hint">{error}</p>}
      {entries === null && !error && <p className="pn-hint">Carregando…</p>}
      {entries !== null && entries.length === 0 && !error && (
        <p className="pn-hint">Nenhum saldo em quarentena.</p>
      )}
      {entries !== null && entries.length > 0 && (
        <>
          <label className="pn-label mt-3">
            Motivo <span className="text-cyan-300">· vai para o Registro</span>
          </label>
          <input
            className="pn-input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Escreva o motivo da decisão"
            maxLength={200}
          />
          <div className="mt-3 flex flex-col gap-2">
            {entries.map((e) => (
              <div key={e.uid} className="pn-item" data-testid={`pn-quarantine-${e.uid}`}>
                <span className="min-w-0 flex-1">
                  <span className="block font-bold text-paper">UID {e.uid}</span>
                  <span className="block text-xs leading-relaxed text-faint/80">
                    {statusLabel(e.status)} · declarou {fmt(e.declaredCrystals)} cristais e{' '}
                    {fmt(e.declaredGold)} ouros · já creditou {fmt(e.creditedCrystals)}/
                    {fmt(e.creditedGold)} · em quarentena {fmt(e.quarantinedCrystals)} cristais
                    e {fmt(e.quarantinedGold)} ouros
                  </span>
                </span>
                <button
                  className="pn-btn"
                  disabled={busyUid === e.uid}
                  onClick={() => void decide(e, 'release')}
                >
                  Liberar
                </button>
                <button
                  className="pn-btn"
                  disabled={busyUid === e.uid}
                  onClick={() => void decide(e, 'reject')}
                >
                  Recusar excesso
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
