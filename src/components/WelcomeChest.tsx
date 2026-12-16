/**
 * Baú de boas-vindas (Gabriel, 2026-12-15): ao entrar depois do
 * cadastro e do teste do pet, um baú abre em animação e mostra a
 * recompensa — 1.000 cristais e a moldura pintada do pet, permanente —
 * com botão para resgatar. Estrutura quieta, momento alto: o baú é a
 * cena, o resto é texto calmo. Movimento reduzido: baú já aberto,
 * sem chuva.
 */
import { useEffect, useState } from 'react';
import { PETS, type PetId } from '../lib/personality';
import { WELCOME_CRYSTALS, welcomeFrameId } from '../lib/welcome';
import { findAccessory } from '../lib/accessories';
import Celebration, { celebration, type CelebrationData } from './Celebration';
import '../welcome-chest.css';
import { WELCOME_ART } from '../assets/welcomeArt';
import { CRYSTAL_ART } from '../assets/currencyArt';

export default function WelcomeChest({
  petId,
  onClaim,
  onClose,
}: {
  petId: PetId;
  onClaim: () => boolean | Promise<boolean>;
  onClose: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [claimed, setClaimed] = useState(false);
  const [claimError, setClaimError] = useState('');
  const [party, setParty] = useState<CelebrationData | null>(null);
  const pet = PETS.find((p) => p.id === petId) ?? PETS[1];
  const frame = findAccessory('frame', welcomeFrameId(petId));

  // Baú personalizado pintado (Gabriel, 2026-12-15): fechado esperando
  // o toque; ao tocar, abre com animação e a moldura sobe de dentro.
  const [chestImgOk, setChestImgOk] = useState(true);
  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) setOpen(true);
  }, []);

  const [claiming, setClaiming] = useState(false);
  const claim = async () => {
    if (claimed) {
      onClose();
      return;
    }
    if (claiming) return;
    setClaiming(true);
    // Item 64: resgate que falha NÃO fecha mudo — explica, mantém o baú
    // aberto e deixa tentar de novo (ou fechar por escolha da pessoa).
    let ok = false;
    try {
      ok = await onClaim();
    } catch {
      ok = false;
    } finally {
      setClaiming(false);
    }
    if (!ok) {
      setClaimError(
        'Não consegui resgatar agora. Pode ser que a recompensa já tenha sido resgatada ou que o aparelho não tenha conseguido salvar. Toque para tentar de novo.',
      );
      return;
    }
    setClaimError('');
    setClaimed(true);
    setParty(
      celebration(
        'crystal',
        'Recompensa resgatada!',
        `1.000 cristais e a ${frame?.name ?? 'moldura do seu pet'} permanente já são seus.`,
      ),
    );
  };

  return (
    <div className="welcome-chest" role="dialog" aria-modal="true" aria-label="Baú de boas-vindas">
      <div className="welcome-chest-card">
        <p className="welcome-chest-kicker">Bem-vindo ao Fallou</p>
        <h2 className="welcome-chest-title">Seu pet é o {pet.name}</h2>
        <button
          type="button"
          className={`welcome-chest-stage ${open ? 'is-open' : ''}`}
          onClick={() => setOpen(true)}
          aria-label={open ? 'Baú aberto' : 'Toque para abrir o baú'}
        >
          <span className="welcome-chest-glow" style={{ background: pet.color }} />
          <span className="welcome-chest-rays" />
          <span className="welcome-chest-lid" />
          <span className="welcome-chest-body" />
          <span className="welcome-chest-lock" />
          <span className="welcome-chest-sparks" />
          {chestImgOk && (
            <>
              <img
                className="welcome-chest-img welcome-chest-img-closed"
                src={WELCOME_ART['bau-fechado']}
                alt=""
                draggable={false}
                onError={() => setChestImgOk(false)}
              />
              <img
                className="welcome-chest-img welcome-chest-img-open"
                src={WELCOME_ART['bau-aberto']}
                alt=""
                draggable={false}
                onError={() => setChestImgOk(false)}
              />
            </>
          )}
        </button>
        {!open && <p className="welcome-chest-tap">Toque no baú para abrir</p>}
        {open && (
          <div className="welcome-reward-window" role="status">
            <p className="welcome-reward-title">{claimed ? 'Você recebeu' : 'Dentro do baú'}</p>
            <div className="welcome-reward-grid">
              <div className="welcome-reward-slot">
                {WELCOME_ART[welcomeFrameId(petId)] && (
                  <img src={WELCOME_ART[welcomeFrameId(petId)]} alt="" draggable={false} />
                )}
                <strong>{frame?.name ?? 'Moldura do seu pet'}</strong>
                <span>Permanente</span>
              </div>
              <div className="welcome-reward-slot">
                <img className="welcome-reward-crystal" src={CRYSTAL_ART} alt="" draggable={false} />
                <strong>1.000 cristais</strong>
                <span>{claimed ? 'Na sua carteira' : 'Ao resgatar'}</span>
              </div>
            </div>
          </div>
        )}
        {claimError && (
          <p role="alert" className="welcome-chest-note" style={{ color: '#fda4af' }}>
            {claimError}
          </p>
        )}
        <button type="button" className="welcome-chest-button" onClick={claim} disabled={!open}>
          {claimed ? 'Entrar no Fallou' : claimError ? 'Tentar resgatar de novo' : 'Resgatar recompensa'}
        </button>
        {claimError && !claimed && (
          <button type="button" className="welcome-chest-note" onClick={onClose} style={{ textDecoration: 'underline' }}>
            Fechar e resgatar depois
          </button>
        )}
        <p className="welcome-chest-note">
          {WELCOME_CRYSTALS.toLocaleString('pt-BR')} cristais entram na sua carteira e a moldura
          já fica vestida no seu avatar.
        </p>
      </div>
      <Celebration data={party} onDone={() => setParty(null)} />
    </div>
  );
}
