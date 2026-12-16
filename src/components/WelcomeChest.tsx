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

export default function WelcomeChest({
  petId,
  onClaim,
  onClose,
}: {
  petId: PetId;
  onClaim: () => boolean;
  onClose: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [claimed, setClaimed] = useState(false);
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

  const claim = () => {
    if (claimed) {
      onClose();
      return;
    }
    if (!onClaim()) {
      onClose();
      return;
    }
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
          {WELCOME_ART[welcomeFrameId(petId)] && (
            <img className="welcome-chest-frame" src={WELCOME_ART[welcomeFrameId(petId)]} alt="" draggable={false} />
          )}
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
        <p className="welcome-chest-text">
          Você ganhou <strong>1.000 cristais</strong> e a{' '}
          <strong>{frame?.name ?? 'moldura do seu pet'}</strong>, permanente, feita para o seu pet.
        </p>
        <button type="button" className="welcome-chest-button" onClick={claim} disabled={!open}>
          {claimed ? 'Entrar no Fallou' : 'Resgatar recompensa'}
        </button>
        <p className="welcome-chest-note">
          {WELCOME_CRYSTALS.toLocaleString('pt-BR')} cristais entram na sua carteira e a moldura
          já fica vestida no seu avatar.
        </p>
      </div>
      <Celebration data={party} onDone={() => setParty(null)} />
    </div>
  );
}
