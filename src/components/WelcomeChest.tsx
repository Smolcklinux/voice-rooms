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
import {
  WELCOME_CRYSTALS,
  consumeLastWelcomeClaimOutcome,
  welcomeFrameId,
  type WelcomeClaimOutcome,
} from '../lib/welcome';
import { welcomeClaimPresentation } from '../lib/welcomeClaim';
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
  onClaim: () => boolean | WelcomeClaimOutcome | Promise<boolean | WelcomeClaimOutcome>;
  onClose: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [claimed, setClaimed] = useState(false);
  const [alreadyClaimed, setAlreadyClaimed] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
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
    if (claimed || alreadyClaimed) {
      onClose();
      return;
    }
    if (claiming) return;
    setClaiming(true);
    // Item 64: resgate que falha NÃO fecha mudo — explica, mantém o baú
    // aberto e deixa tentar de novo (ou fechar por escolha da pessoa).
    let outcome: WelcomeClaimOutcome = 'failed';
    try {
      const result = await onClaim();
      // Quem monta a tela pode repassar só sucesso/fracasso: o
      // resultado real ('already' x 'claimed') vem do resgate.
      outcome =
        typeof result === 'string'
          ? result
          : result
            ? (consumeLastWelcomeClaimOutcome() ?? 'claimed')
            : 'failed';
    } catch {
      outcome = 'failed';
    } finally {
      setClaiming(false);
    }
    if (outcome === 'failed') {
      setClaimError(
        'Não consegui resgatar agora. Confira a conexão e toque para tentar de novo — nada foi creditado nesta tentativa.',
      );
      return;
    }
    setClaimError('');
    if (outcome === 'already') {
      // Já resgatado/dispensado: nada creditou agora, sem festa (B9).
      setAlreadyClaimed(true);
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
            <p className="welcome-reward-title">
              {welcomeClaimPresentation(claimed ? 'claimed' : alreadyClaimed ? 'already' : 'failed').title}
            </p>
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
                <span>
                  {welcomeClaimPresentation(claimed ? 'claimed' : alreadyClaimed ? 'already' : 'failed').crystalsNote}
                </span>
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
          {claimed || alreadyClaimed ? 'Entrar no Fallou' : claimError ? 'Tentar resgatar de novo' : 'Resgatar recompensa'}
        </button>
        {!claimed && !alreadyClaimed && !confirmClose && (
          <button
            type="button"
            className="welcome-chest-note"
            onClick={() => setConfirmClose(true)}
            style={{ textDecoration: 'underline' }}
          >
            Fechar sem resgatar
          </button>
        )}
        {confirmClose && !claimed && !alreadyClaimed && (
          <div role="alert">
            <p className="welcome-chest-note">
              Fechar agora dispensa o baú para sempre: os 1.000 cristais e a moldura não voltam depois.
            </p>
            <button type="button" className="welcome-chest-note" onClick={() => setConfirmClose(false)} style={{ textDecoration: 'underline' }}>
              Voltar e resgatar
            </button>
            <button type="button" className="welcome-chest-note" onClick={onClose} style={{ textDecoration: 'underline' }}>
              Fechar mesmo assim
            </button>
          </div>
        )}
        {alreadyClaimed && (
          <p className="welcome-chest-note" role="status">
            Este baú já tinha sido resgatado ou dispensado antes — nenhum cristal novo entrou agora.
          </p>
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
