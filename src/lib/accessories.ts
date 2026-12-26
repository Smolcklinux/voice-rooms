// Molduras Fallou 2026 embutidas: os webp públicos não vão no
// snapshot-push (só texto), então a arte precisa viajar no código.
import { MOLDURA_LUXO_DOURADA, MOLDURA_PET_CARISMATICO, MOLDURA_CASAMENTO } from '../assets/fallou2026';
import type { CSSProperties } from 'react';
import {
  PET_HEADSET_DOURADO,
  PET_COROA_REAL,
  PET_OCULOS_CYBER,
  PET_ASAS_ANJO,
  PET_CAPUZ_MISTERIOSO,
  PET_FONE_NEON,
  PET_CAPA_ESTELAR,
  PET_CACHECOL_VIP,
} from '../assets/petItems2026';

/**
 * Catálogo de acessórios (Parte 3) — arte original em CSS/SVG, nada copiado
 * do SoulChill. Cada acessório é desenhado com gradientes e texto próprios.
 *
 * Categorias: Luz traseira, Molduras, Ondas sonoras, Efeitos de Entrada,
 * Assento de Mic, Cartões de Sala e Janela de bate-papo. Um acessório por
 * categoria por vez; tocar veste, tocar de novo remove.
 *
 * Como se consegue: coletando na aba de Nível (itens de nível), completando
 * o ciclo de tarefas (60 corações em 3 dias) ou na loja (simulada, com
 * CRISTAIS — sem pagamento real). Os gratuitos já vêm com a conta.
 *
 * Molduras, entradas e bolhas de chat: nenhuma é permanente, exceto a
 * Moldura Fallou Oficial (só o UID 1), a Constelação do pet do baú, o
 * que o painel entregar como permanente e a bolha padrão (grátis, é o
 * visual normal do chat). Na loja, quem compra escolhe 1, 3, 7 ou 31
 * dias; item de nível coletado vale 7 dias. Quando expira, sai do
 * vestido na hora mas FICA na mochila com o botão de renovar (ouros,
 * metade do preço) — nunca some sem explicação.
 *
 * Bolha com prazo (Gabriel, 2026-12-16, Opção B): bolha de loja era
 * permanente; quem já tinha comprado não perde de repente — a posse
 * antiga vira 31 dias sem custo a partir da migração 071 (servidor) /
 * da primeira abertura da versão nova (posse só local), com a data
 * escrita na mochila, e pode renovar antes de vencer somando dias.
 * Preço-base PROPOSTO (aguardando aprovação de Gabriel antes de
 * publicar): o preço antigo permanente vira o preço de 7 dias
 * (price7) — 1 dia = 1/4, 3 dias = 1/2, 31 dias = 2,5x dele.
 *
 * Molduras SVG (campo `svg`): arquivos enviados por Gabriel em 2026-12-09
 * (zip com 10 molduras + css/molduras-animadas.css). Renderizadas INLINE
 * no AvatarBadge com as animações do CSS — nunca em <img>.
 *
 * Efeitos de entrada: os 10 efeitos VIP enviados por Gabriel em
 * 2026-12-12 (zip fallou_efeitos_entrada_completos) substituíram os
 * antigos (brilho/estrelas/confete/onda). Como molduras e bolhas,
 * todo efeito de entrada comprado tem prazo (1/3/7/31 dias).
 */

export type Unlock =
  | { type: 'free' }
  | { type: 'level'; level: number }
  | { type: 'cycle' }
  | { type: 'shop'; price: number }
  | { type: 'exclusive'; uid: string }
  /** Só pelo painel /pn (Gabriel, 2026-12-12): nunca aparece na loja,
   * nunca é coletável — só entra na mochila como entrega do painel. */
  | { type: 'panel' }
  /** Baú de boas-vindas (Gabriel, 2026-12-15): moldura do pet do teste,
   * permanente, entregue ao resgatar o baú ao entrar. Nunca na loja. */
  | { type: 'welcome' };

/** Lugares do pet no Estúdio: dá para combinar um item de cada lugar. */
export type PetSlot = 'asas' | 'capa' | 'capuz' | 'fone' | 'coroa' | 'oculos' | 'cachecol';

/** Ordem de desenho das camadas do pet (atrás -> frente). */
export const PET_LAYER_ORDER: PetSlot[] = ['asas', 'capa', 'capuz', 'fone', 'coroa', 'oculos', 'cachecol'];

export interface AccessoryItem {
  id: string;
  name: string;
  desc: string;
  unlock: Unlock;
  /** Texto do selo/moldura na prévia. */
  badge: string;
  /** Fundo CSS da prévia. */
  bg: string;
  fg?: string;
  /** Classe CSS de animação (balões e molduras novos, loja) — aplicada na
   * prévia da mochila/loja e no uso real (chat e avatar). */
  animClass?: string;
  /** Moldura-imagem transparente (Constelação) desenhada por cima da foto
   * no AvatarBadge. A imagem (base64, ~54 KB) NÃO fica no catálogo: é
   * carregada sob demanda por loadFrameImage(), fora do bundle inicial —
   * só quem vê a moldura vestida paga o download. */
  lazyImage?: boolean;
  /** Moldura temática animada (Gemini, 2026-12-14): arte no módulo lazy
   * themedFrames2026, carregada por loadFrameImage() sob demanda. */
  themedImage?: boolean;
  /** Moldura do baú de boas-vindas: arte pintada no módulo lazy welcomeArt. */
  welcomeArt?: boolean;
  /** Imagem transparente otimizada em public/ (molduras e pet). */
  image?: string;
  /** Preço-base de 7 dias (molduras novas): 1/3/31d derivam dele. */
  price7?: number;
  /** Estúdio do Pet: lugar do corpo onde o item veste (camadas). */
  petSlot?: PetSlot;
  /** Moldura-imagem: tamanho da arte em % do avatar (Gabriel,
   * 2026-12-14: aro abraçando a foto, nem para dentro demais nem
   * exageradamente para fora; cada arte tem margem própria, medida
   * no furo interno da imagem). Sem ele, 128%. */
  frameScale?: number;
  /** Centro real do furo interno da arte, em % da imagem [x, y]
   * (medido no alfa de cada moldura, Gabriel 2026-12-14): nas
   * temáticas o furo fica abaixo do centro da arte (coroa/ornamento
   * no topo), então centralizar pela imagem deslocava a foto. O
   * AvatarBadge posiciona a arte por este centro. Sem ele, [50, 50]. */
  frameCenter?: [number, number];
  /** Loja dinâmica (painel /pn > Loja, migração 093): prazos ofertados
   * (subconjunto de 1/3/7/31). Sem ele, valem os quatro. */
  durations?: number[];
  /** Arquivada pelo painel (excluir = arquivar): sai da vitrine para
   * quem não tem; quem já comprou continua vendo, usando e RENOVANDO
   * pelo preço do servidor (Gabriel, 2026-12-23). Nunca confiscar. */
  shopHidden?: boolean;
  /** Arte congelada da época da MINHA compra (regra 2026-12-23: arte
   * nova do slot não muda quem já comprou). Id sintético no registro
   * dinâmico; mochila/loja renderizam o dono por ele. Ausente quando
   * minha arte é a mesma da vitrine. */
  ownedArtFrameId?: string;
  /** Entrada só da minha arte congelada: existe para o AvatarBadge
   * resolver pelo id, fora do catálogo/vitrine/mochila como item. */
  ownedArtOnly?: boolean;
  /** Arte enviada pelo celular no painel (URL Cloudinary transparente). */
  dynamicImage?: string;
  /** Moldura do painel que substituiu a arte deste slot da loja. */
  sourceFrameId?: string;
  /** Arte ORIGINAL do catálogo base deste slot (snapshot 'base' de
   * quem comprou antes da troca, ou slot sem arte nova): a imagem
   * pintada resolve pelo item base, nunca pelo override atual —
   * senão terceiro veria a arte nova no lugar da congelada. */
  baseFrameId?: string;
}

export interface AccessoryCategory {
  id: string;
  label: string;
  hint: string;
  items: AccessoryItem[];
}

export const ACCESSORY_CATEGORIES: AccessoryCategory[] = [
  {
    id: 'backlight',
    label: 'Luz traseira',
    hint: 'Selo que aparece atrás do seu nome na sala.',
    items: [
      { id: 'pk-top2', name: 'Top 2 do PK', desc: 'Para quem chegou ao Top 2 do PK.', unlock: { type: 'level', level: 2 }, badge: 'Top 2', bg: 'linear-gradient(135deg,#3b82f6,#1e3a8a)' },
      { id: 'pk-king-4-10', name: 'Rei do PK 4-10', desc: 'Para quem ficou entre o 4º e o 10º lugar no PK.', unlock: { type: 'level', level: 3 }, badge: 'PK Rei', bg: 'linear-gradient(135deg,#ec4899,#7c3aed)' },
      { id: 'charm-4-10', name: 'Charme 4-10', desc: 'Para os mais queridos da semana.', unlock: { type: 'level', level: 5 }, badge: 'Charme', bg: 'linear-gradient(135deg,#f472b6,#a855f7)' },
      { id: 'pk-top3', name: 'Top 3 do PK', desc: 'Para quem chegou ao Top 3 do PK.', unlock: { type: 'level', level: 8 }, badge: 'Top 3', bg: 'linear-gradient(135deg,#f59e0b,#92400e)' },
      { id: 'pk-king-1', name: 'Rei do PK Top 1', desc: 'Só para o vencedor do PK.', unlock: { type: 'level', level: 10 }, badge: 'PK Rei', bg: 'linear-gradient(135deg,#fbbf24,#b45309)', fg: '#1e1710' },
    ],
  },
  {
    id: 'frame',
    label: 'Molduras',
    hint: 'Moldura ao redor do seu avatar. Molduras da loja têm prazo; a do seu pet, do baú de boas-vindas, e a Oficial do ID 1 são permanentes.',
    items: [
      { id: 'frame-luxo-dourada', frameScale: 187, frameCenter: [50.2, 50.1], name: 'Moldura Luxo Dourada', desc: 'Louros, coroa e diamante com cintilação dourada animada.', unlock: { type: 'shop', price: 38 }, price7: 150, image: MOLDURA_LUXO_DOURADA, badge: 'Você', bg: 'linear-gradient(135deg,#fbbf24,#92400e)', fg: '#1e1710', animClass: 'frame-fx-luxo' },
      { id: 'frame-pet-carismatico', frameScale: 167, frameCenter: [50.0, 50.1], name: 'Moldura Pet Carismático', desc: 'O pet abraça sua foto com partículas roxas animadas.', unlock: { type: 'shop', price: 30 }, price7: 120, image: MOLDURA_PET_CARISMATICO, badge: 'Você', bg: 'linear-gradient(135deg,#c4b5fd,#7c3aed)', animClass: 'frame-fx-pet' },
      { id: 'frame-casamento', frameScale: 127, frameCenter: [50.9, 47.9], name: 'Moldura Casamento & Namoro', desc: 'Rosas e alianças entrelaçadas, corações subindo animados.', unlock: { type: 'shop', price: 25 }, price7: 100, image: MOLDURA_CASAMENTO, badge: 'Você', bg: 'linear-gradient(135deg,#f9a8d4,#be185d)', animClass: 'frame-fx-casamento' },
      { id: 'frame-coroa-real-dourada', frameScale: 167, frameCenter: [50.2, 53.8], name: 'Coroa Real Dourada', desc: 'Coroa e louros de ouro com faíscas douradas piscando. Animada.', unlock: { type: 'shop', price: 30 }, price7: 120, badge: 'Você', bg: 'linear-gradient(135deg,#fbbf24,#92400e)', fg: '#1e1710', animClass: 'frame-fx-coroa-real', themedImage: true },
      { id: 'frame-coracoes-romance', frameScale: 168, frameCenter: [50.3, 53.6], name: 'Corações de Romance', desc: 'Corações pulsando com partículas rosadas subindo. Animada.', unlock: { type: 'shop', price: 23 }, price7: 90, badge: 'Você', bg: 'linear-gradient(135deg,#f9a8d4,#be185d)', animClass: 'frame-fx-romance', themedImage: true },
      { id: 'frame-pulso-neon', frameScale: 176, frameCenter: [50.2, 53.1], name: 'Pulso Festa Neon', desc: 'Equalizador neon e anel orbital roxo e ciano girando. Animada.', unlock: { type: 'shop', price: 25 }, price7: 100, badge: 'Você', bg: 'linear-gradient(135deg,#22d3ee,#a855f7)', animClass: 'frame-fx-pulso-neon', themedImage: true },
      { id: 'frame-constelacao-astuto', frameScale: 175, frameCenter: [50.0, 53.1], name: 'Constelação do Astuto', desc: 'Moldura pintada do seu pet Astuto, permanente, do baú de boas-vindas. Animada.', unlock: { type: 'welcome' }, badge: 'Você', bg: 'linear-gradient(135deg,#10B981,#f59e0b)', welcomeArt: true, animClass: 'frame-fx-constelacao-pet' },
      { id: 'frame-constelacao-carismatico', frameScale: 175, frameCenter: [50.0, 50.0], name: 'Constelação do Carismático', desc: 'Moldura pintada do seu pet Carismático, permanente, do baú de boas-vindas. Animada.', unlock: { type: 'welcome' }, badge: 'Você', bg: 'linear-gradient(135deg,#8B5CF6,#f59e0b)', welcomeArt: true, animClass: 'frame-fx-constelacao-pet' },
      { id: 'frame-constelacao-apaixonado', frameScale: 175, frameCenter: [50.0, 53.1], name: 'Constelação do Apaixonado', desc: 'Moldura pintada do seu pet Apaixonado, permanente, do baú de boas-vindas. Animada.', unlock: { type: 'welcome' }, badge: 'Você', bg: 'linear-gradient(135deg,#EC4899,#f59e0b)', welcomeArt: true, animClass: 'frame-fx-constelacao-pet' },
      { id: 'frame-constelacao-energetico', frameScale: 175, frameCenter: [50.0, 53.1], name: 'Constelação do Energético', desc: 'Moldura pintada do seu pet Energético, permanente, do baú de boas-vindas. Animada.', unlock: { type: 'welcome' }, badge: 'Você', bg: 'linear-gradient(135deg,#F59E0B,#f59e0b)', welcomeArt: true, animClass: 'frame-fx-constelacao-pet' },
      { id: 'frame-constelacao-misterioso', frameScale: 175, frameCenter: [50.0, 53.1], name: 'Constelação do Misterioso', desc: 'Moldura pintada do seu pet Misterioso, permanente, do baú de boas-vindas. Animada.', unlock: { type: 'welcome' }, badge: 'Você', bg: 'linear-gradient(135deg,#2563EB,#f59e0b)', welcomeArt: true, animClass: 'frame-fx-constelacao-pet' },
      { id: 'frame-constelacao-ousado', frameScale: 175, frameCenter: [50.0, 53.1], name: 'Constelação do Ousado', desc: 'Moldura pintada do seu pet Ousado, permanente, do baú de boas-vindas. Animada.', unlock: { type: 'welcome' }, badge: 'Você', bg: 'linear-gradient(135deg,#F43F5E,#f59e0b)', welcomeArt: true, animClass: 'frame-fx-constelacao-pet' },
      { id: 'frame-nevoa-galactica', frameScale: 137, frameCenter: [49.7, 49.8], name: 'Névoa Galáctica', desc: 'Trilha cósmica girando devagar com estrelas cintilando. Animada.', unlock: { type: 'shop', price: 28 }, price7: 110, badge: 'Você', bg: 'linear-gradient(135deg,#312e81,#06b6d4)', animClass: 'frame-fx-nevoa', themedImage: true },
      { id: 'frame-purple', name: 'Moldura roxa', desc: 'Roxo profundo, a cor do app.', unlock: { type: 'level', level: 2 }, badge: 'Você', bg: '#7c3aed' },
      { id: 'frame-gold', name: 'Moldura dourada', desc: 'Dourada, para quem subiu de nível.', unlock: { type: 'level', level: 5 }, badge: 'Você', bg: '#e0a93e', fg: '#1e1710' },
      { id: 'frame-hearts', name: 'Moldura de corações', desc: 'Ganhe completando o ciclo de tarefas.', unlock: { type: 'cycle' }, badge: 'Você', bg: '#ec4899' },
      { id: 'frame-rainbow', name: 'Moldura arco-íris', desc: 'Todas as cores, para os mais dedicados.', unlock: { type: 'level', level: 10 }, badge: 'Você', bg: 'linear-gradient(135deg,#ef4444,#f59e0b,#10b981,#3b82f6,#a855f7)', animClass: 'avatar-frame-rainbow' },
      { id: 'frame-fofo', name: 'Moldura fofa', desc: 'Rosa com corações, pulsa de carinho. Animada.', unlock: { type: 'shop', price: 40 }, badge: 'Você', bg: 'linear-gradient(135deg,#f9a8d4,#ec4899)', animClass: 'avatar-frame-fofo' },
      { id: 'frame-neon-vivo', name: 'Moldura neon viva', desc: 'Neon pulsante em volta da foto. Animada.', unlock: { type: 'shop', price: 80 }, badge: 'Você', bg: '#0ea5e9', animClass: 'avatar-frame-neon' },
      { id: 'frame-natal', name: 'Moldura de Natal', desc: 'Verde e vermelho de Natal com neve caindo. Animada.', unlock: { type: 'shop', price: 90 }, badge: 'Você', bg: 'linear-gradient(135deg,#166534,#dc2626)', animClass: 'avatar-frame-natal' },
      { id: 'frame-oficial', name: 'Moldura Fallou Oficial', desc: 'Anel roxo e dourado oficial com varrido de brilho. Não está à venda — só o UID 1 aparece com ela. Permanente para o dono.', unlock: { type: 'exclusive', uid: '1' }, badge: 'Você', bg: 'linear-gradient(135deg,#a855f7,#f59e0b)', animClass: 'frame-fx-selo' },
      { id: 'frame-constelacao', frameScale: 123, frameCenter: [50.8, 48.0], name: 'Moldura Constelação', desc: 'Anel rosa e roxo de constelação com partículas cintilantes. Só pelo painel — não está à venda na loja.', unlock: { type: 'panel' }, badge: 'Você', bg: 'linear-gradient(135deg,#ec4899,#7c3aed)', lazyImage: true },
      { id: 'frame-cristal-gelo', frameScale: 176, frameCenter: [50.2, 54.1], name: 'Cristal de Gelo', desc: 'Cristais de gelo com flocos descendo e brilhos frios. Só pelo painel — não está à venda na loja.', unlock: { type: 'panel' }, badge: 'Você', bg: 'linear-gradient(135deg,#7dd3fc,#0369a1)', animClass: 'frame-fx-gelo', themedImage: true },
      { id: 'frame-jardim-astral', frameScale: 156, frameCenter: [49.1, 54.5], name: 'Jardim Astral', desc: 'Flores roxas e douradas com pétalas flutuando. Só pelo painel — não está à venda na loja.', unlock: { type: 'panel' }, badge: 'Você', bg: 'linear-gradient(135deg,#a855f7,#b45309)', animClass: 'frame-fx-jardim', themedImage: true },
      { id: 'frame-chamas-soberano', frameScale: 167, frameCenter: [50.2, 56.2], name: 'Chamas do Soberano', desc: 'Anel de fogo com chamas tremulando sem parar. Só pelo painel — não está à venda na loja.', unlock: { type: 'panel' }, badge: 'Você', bg: 'linear-gradient(135deg,#ef4444,#f59e0b)', animClass: 'frame-fx-chamas', themedImage: true },
      { id: 'frame-ondas-som', frameScale: 174, frameCenter: [50.0, 51.9], name: 'Ondas de Som', desc: 'Ondas ciano e douradas expandindo e recolhendo. Só pelo painel — não está à venda na loja.', unlock: { type: 'panel' }, badge: 'Você', bg: 'linear-gradient(135deg,#06b6d4,#b45309)', animClass: 'frame-fx-ondas', themedImage: true },
      { id: 'frame-celebracao-fallou', frameScale: 173, frameCenter: [49.8, 51.6], name: 'Celebração Fallou', desc: 'Estrelas, troféus e confetes saltando em festa. Só pelo painel — não está à venda na loja.', unlock: { type: 'panel' }, badge: 'Você', bg: 'linear-gradient(135deg,#a855f7,#f59e0b)', animClass: 'frame-fx-celebracao', themedImage: true },
      { id: 'frame-selo-oficial', frameScale: 180, frameCenter: [50.3, 50.6], name: 'Selo Oficial Fallou', desc: 'Louros dourados e medalha com varrido de brilho. Só pelo painel — não está à venda na loja.', unlock: { type: 'panel' }, badge: 'Você', bg: 'linear-gradient(135deg,#6d28d9,#f59e0b)', animClass: 'frame-fx-selo', themedImage: true },
    ],
  },
  {
    id: 'wave',
    label: 'Ondas sonoras',
    hint: 'O anel que pulsa ao redor da sua foto quando você fala no palco.',
    items: [
      { id: 'wave-neon', name: 'Onda neon', desc: 'Anel duplo ciano com brilho neon que respira com a sua voz.', unlock: { type: 'shop', price: 40 }, badge: 'Falando...', bg: 'linear-gradient(135deg,#22d3ee,#0ea5e9)', animClass: 'wave-ring-neon' },
      { id: 'wave-ouro', name: 'Onda dourada', desc: 'Anel duplo dourado, quente e imponente, que cresce com a voz.', unlock: { type: 'shop', price: 50 }, badge: 'Falando...', bg: 'linear-gradient(135deg,#fde68a,#d97706)', fg: '#1e1710', animClass: 'wave-ring-ouro' },
      { id: 'wave-arco-iris', name: 'Onda arco-íris', desc: 'Anel em arco-íris girando sem parar, com brilho que segue a voz.', unlock: { type: 'shop', price: 60 }, badge: 'Falando...', bg: 'linear-gradient(135deg,#ef4444,#f59e0b,#10b981,#3b82f6,#a855f7)', animClass: 'wave-ring-arco-iris' },
      { id: 'wave-fogo', name: 'Onda de fogo', desc: 'Chamas laranja e vermelhas pulsando forte a cada palavra.', unlock: { type: 'shop', price: 50 }, badge: 'Falando...', bg: 'linear-gradient(135deg,#ef4444,#f97316)', animClass: 'wave-ring-fogo' },
      { id: 'wave-gelo', name: 'Onda de gelo', desc: 'Anel duplo azul-gelo, frio e preciso, que vibra com a voz.', unlock: { type: 'shop', price: 40 }, badge: 'Falando...', bg: 'linear-gradient(135deg,#7dd3fc,#2563eb)', animClass: 'wave-ring-gelo' },
    ],
  },
  {
    id: 'entry',
    label: 'Efeitos de Entrada',
    hint: 'Animação VIP quando você entra numa sala. Todo efeito tem prazo — na loja, você escolhe 1, 3, 7 ou 31 dias.',
    items: [
      { id: 'entry-meteoro-pet', name: 'Meteoro do Pet', desc: 'O Pet Carismático chega numa chuva de estrelas douradas e pousa com explosão de luz.', unlock: { type: 'shop', price: 120 }, badge: 'Novo', bg: 'linear-gradient(135deg,#3b0764,#f59e0b)' },
      { id: 'entry-tapete-real-pet', name: 'Tapete Real do Pet', desc: 'O Pet Apaixonado desfila no tapete vermelho com coroa dourada, pétalas e holofotes.', unlock: { type: 'shop', price: 110 }, badge: 'Novo', bg: 'linear-gradient(135deg,#881337,#f59e0b)' },
      { id: 'entry-portal-galactico-pet', name: 'Portal Galáctico do Pet', desc: 'O Pet Astuto atravessa um portal roxo e ciano e pousa numa plataforma de luz.', unlock: { type: 'shop', price: 130 }, badge: 'Novo', bg: 'linear-gradient(135deg,#4c1d95,#06b6d4)' },
      { id: 'entry-meteoro', name: 'Meteoro Fallou', desc: 'Meteoro cai em chamas, explode e revela o Pet + FALLOU.', unlock: { type: 'shop', price: 90 }, badge: 'Entrando...', bg: 'linear-gradient(135deg,#7c2d12,#f59e0b)' },
      { id: 'entry-ovo', name: 'Pet Fallou Saindo do Ovo', desc: 'Ovo mágico roxo e dourado racha e o Pet salta animado.', unlock: { type: 'shop', price: 80 }, badge: 'Entrando...', bg: 'linear-gradient(135deg,#581c87,#c084fc)' },
      { id: 'entry-hypercar', name: 'Hypercar Fallou V12', desc: 'Carro esportivo roxo-neon derrapando com faróis e nitro.', unlock: { type: 'shop', price: 100 }, badge: 'Entrando...', bg: 'linear-gradient(135deg,#312e81,#a855f7)' },
      { id: 'entry-moto', name: 'Moto Cyberpunk Neon', desc: 'Superbike em fibra de carbono com LEDs ciano-magenta.', unlock: { type: 'shop', price: 90 }, badge: 'Entrando...', bg: 'linear-gradient(135deg,#164e63,#e879f9)' },
      { id: 'entry-dragao', name: 'Dragão Imperial Dourado', desc: 'Dragão mítico dourado e carmesim sobrevoando a sala.', unlock: { type: 'shop', price: 120 }, badge: 'Entrando...', bg: 'linear-gradient(135deg,#7f1d1d,#fbbf24)', fg: '#1e1710' },
      { id: 'entry-helicoptero', name: 'Helicóptero Executivo VIP', desc: 'Pouso de luxo preto fosco e ouro com holofote no palco.', unlock: { type: 'shop', price: 110 }, badge: 'Entrando...', bg: 'linear-gradient(135deg,#1e293b,#b45309)' },
      { id: 'entry-treno', name: 'Trenó Mágico de Natal', desc: 'Trenó real vermelho e ouro com lanternas e presentes.', unlock: { type: 'shop', price: 80 }, badge: 'Entrando...', bg: 'linear-gradient(135deg,#7f1d1d,#059669)' },
      { id: 'entry-fenix', name: 'Voo da Fênix Dourada', desc: 'Fênix flamejante desce rasgando o céu com brasas.', unlock: { type: 'shop', price: 100 }, badge: 'Entrando...', bg: 'linear-gradient(135deg,#9a3412,#fbbf24)', fg: '#1e1710' },
      { id: 'entry-nave', name: 'Teleporte Nave Cyber', desc: 'Disco holográfico surge em dobra espacial com feixe neon.', unlock: { type: 'shop', price: 90 }, badge: 'Entrando...', bg: 'linear-gradient(135deg,#155e75,#818cf8)' },
      { id: 'entry-tapete', name: 'Tapete Real & Coroa', desc: 'Tapete vermelho estendido com coroa dourada descendo.', unlock: { type: 'shop', price: 70 }, badge: 'Entrando...', bg: 'linear-gradient(135deg,#881337,#f59e0b)' },
    ],
  },
  {
    id: 'seat',
    label: 'Assento de Mic',
    hint: 'Moldura do seu assento no palco.',
    items: [
      { id: 'seat-classic', name: 'Assento clássico', desc: 'O assento padrão do palco.', unlock: { type: 'free' }, badge: 'Nº 1', bg: '#1c2534' },
      { id: 'seat-neon', name: 'Assento neon', desc: 'Neon roxo no palco.', unlock: { type: 'level', level: 5 }, badge: 'Nº 1', bg: '#7c3aed' },
      { id: 'seat-flames', name: 'Assento em chamas', desc: 'Chamas na loja.', unlock: { type: 'shop', price: 80 }, badge: 'Nº 1', bg: 'linear-gradient(135deg,#ef4444,#f59e0b)' },
      { id: 'seat-throne', name: 'Trono dourado', desc: 'Um trono para quem chegou longe.', unlock: { type: 'level', level: 10 }, badge: 'Nº 1', bg: 'linear-gradient(135deg,#fbbf24,#b45309)', fg: '#1e1710' },
    ],
  },
  {
    id: 'card',
    label: 'Cartões de Sala',
    hint: 'Faixa no topo da sua sala.',
    items: [
      { id: 'card-forest', name: 'Floresta', desc: 'Verde calmo para a sua sala.', unlock: { type: 'free' }, badge: 'Minha sala', bg: 'linear-gradient(135deg,#166534,#10b981)' },
      { id: 'card-stars', name: 'Noite estrelada', desc: 'O céu da noite na sua sala.', unlock: { type: 'level', level: 2 }, badge: 'Minha sala', bg: 'linear-gradient(135deg,#0b0f16,#312e81)' },
      { id: 'card-sunset', name: 'Pôr do sol', desc: 'O pôr do sol na sua sala.', unlock: { type: 'level', level: 5 }, badge: 'Minha sala', bg: 'linear-gradient(135deg,#f97316,#ec4899)' },
      { id: 'card-ocean', name: 'Oceano', desc: 'O azul do mar na loja.', unlock: { type: 'shop', price: 40 }, badge: 'Minha sala', bg: 'linear-gradient(135deg,#0369a1,#38bdf8)' },
    ],
  },
  {
    id: 'bubble',
    label: 'Janela de bate-papo',
    hint: 'Bolha das suas mensagens no chat da sala. Bolha da loja e de nível têm prazo (1, 3, 7 ou 31 dias); a padrão é grátis e nunca expira.',
    items: [
      { id: 'bubble-default', name: 'Bolha padrão', desc: 'A bolha normal do chat.', unlock: { type: 'free' }, badge: 'Oi, tudo bem?', bg: '#232f42' },
      { id: 'bubble-green', price7: 20, name: 'Bolha verde', desc: 'Verde suave no chat. Coletada no nível, vale 7 dias.', unlock: { type: 'level', level: 2 }, badge: 'Oi, tudo bem?', bg: '#166534' },
      { id: 'bubble-purple', price7: 30, name: 'Bolha roxa', desc: 'Roxo profundo no chat. Coletada no nível, vale 7 dias.', unlock: { type: 'level', level: 5 }, badge: 'Oi, tudo bem?', bg: '#6d28d9' },
      { id: 'bubble-pink', price7: 20, name: 'Bolha rosa', desc: 'Rosa no chat, com prazo.', unlock: { type: 'shop', price: 5 }, badge: 'Oi, tudo bem?', bg: '#be185d' },
      { id: 'bubble-fofo', price7: 30, name: 'Bolha fofa', desc: 'Rosa com corações flutuando. Animada, com prazo.', unlock: { type: 'shop', price: 8 }, badge: 'Oi, tudo bem?', bg: 'linear-gradient(135deg,#fbcfe8,#f472b6)', fg: '#831843', animClass: 'chat-bubble-fofo' },
      { id: 'bubble-ouro', price7: 60, name: 'Bolha dourada', desc: 'Dourado chamativo com brilho passando. Animada, com prazo.', unlock: { type: 'shop', price: 15 }, badge: 'Oi, tudo bem?', bg: 'linear-gradient(135deg,#fde68a,#d97706)', fg: '#1e1710', animClass: 'chat-bubble-ouro' },
      { id: 'bubble-neon', price7: 80, name: 'Bolha neon', desc: 'Neon pulsante, não passa despercebida. Animada, com prazo.', unlock: { type: 'shop', price: 20 }, badge: 'Oi, tudo bem?', bg: '#0f172a', animClass: 'chat-bubble-neon' },
      { id: 'bubble-natal', price7: 90, name: 'Bolha de Natal', desc: 'Verde e vermelho com neve caindo. Animada, com prazo.', unlock: { type: 'shop', price: 23 }, badge: 'Feliz Natal!', bg: 'linear-gradient(135deg,#166534,#b91c1c)', animClass: 'chat-bubble-natal' },
    ],
  },
  {
    id: 'pet',
    label: 'Acessórios do Pet',
    hint: 'Vista seu pet no Estúdio do Pet (aba Eu > tocar no pet): dá para combinar vários itens ao mesmo tempo. Permanente.',
    items: [
      { id: 'pet-headset-dourado', name: 'Headset Dourado', desc: 'Headset de ouro com brilho animado para o seu pet.', unlock: { type: 'shop', price: 80 }, image: PET_HEADSET_DOURADO, badge: 'Pet', bg: 'linear-gradient(135deg,#fde68a,#d97706)', fg: '#1e1710', animClass: 'pet-fx-brilho', petSlot: 'fone' },
      { id: 'pet-coroa-real', name: 'Coroa Real', desc: 'Coroa roxo-dourada de realeza, cintilando no pet.', unlock: { type: 'shop', price: 120 }, image: PET_COROA_REAL, badge: 'Pet', bg: 'linear-gradient(135deg,#a855f7,#f59e0b)', animClass: 'pet-fx-brilho', petSlot: 'coroa' },
      { id: 'pet-oculos-cyber', name: 'Óculos Cyber', desc: 'Óculos neon roxo e ciano com pulso de luz.', unlock: { type: 'shop', price: 60 }, image: PET_OCULOS_CYBER, badge: 'Pet', bg: 'linear-gradient(135deg,#06b6d4,#7c3aed)', animClass: 'pet-fx-pulso', petSlot: 'oculos' },
      { id: 'pet-asas-anjo', name: 'Asas Celestiais', desc: 'Asas que flutuam atrás do seu pet.', unlock: { type: 'shop', price: 100 }, image: PET_ASAS_ANJO, badge: 'Pet', bg: 'linear-gradient(135deg,#e0f2fe,#a855f7)', animClass: 'pet-fx-flutua', petSlot: 'asas' },
      { id: 'pet-capuz-misterioso', name: 'Capuz Urbano', desc: 'Capuz roxo com runas brilhando para o seu pet.', unlock: { type: 'shop', price: 70 }, image: PET_CAPUZ_MISTERIOSO, badge: 'Pet', bg: 'linear-gradient(135deg,#312e81,#7c3aed)', animClass: 'pet-fx-pulso', petSlot: 'capuz' },
      // Itens do design do Estúdio do Pet (Gemini, 2026-12-14) — preços
      // PROPOSTOS pelo mini pudim, aguardando confirmação do Gabriel.
      { id: 'pet-fone-neon', name: 'Fone Neon', desc: 'Fone roxo e ciano com anéis de luz neon pulsando.', unlock: { type: 'shop', price: 70 }, image: PET_FONE_NEON, badge: 'Pet', bg: 'linear-gradient(135deg,#7c3aed,#06b6d4)', animClass: 'pet-fx-pulso', petSlot: 'fone' },
      { id: 'pet-capa-estelar', name: 'Capa Estelar', desc: 'Capa roxa bordada de estrelas douradas.', unlock: { type: 'shop', price: 110 }, image: PET_CAPA_ESTELAR, badge: 'Pet', bg: 'linear-gradient(135deg,#312e81,#f59e0b)', animClass: 'pet-fx-brilho', petSlot: 'capa' },
      { id: 'pet-cachecol-vip', name: 'Cachecol VIP', desc: 'Cachecol dourado bordado, quentinho e luxuoso.', unlock: { type: 'shop', price: 90 }, image: PET_CACHECOL_VIP, badge: 'Pet', bg: 'linear-gradient(135deg,#fde68a,#b45309)', fg: '#1e1710', animClass: 'pet-fx-brilho', petSlot: 'cachecol' },
    ],
  },
];

/** Concede automaticamente os acessórios gratuitos, de ciclo ou de
 * exclusividade (só o UID certo). Itens de NÍVEL não entram aqui: eles
 * precisam ser COLETADOS na aba de Nível (WealthLevel) e só depois vão
 * para a mochila. */
export function refreshUnlockedAccessories(
  cycleDone: boolean,
  state: { owned: Record<string, string[]>; equipped: Record<string, string> },
  uid?: string,
): { owned: Record<string, string[]>; equipped: Record<string, string> } {
  const next: Record<string, string[]> = { ...state.owned };
  let changed = false;
  for (const cat of ACCESSORY_CATEGORIES) {
    for (const item of cat.items) {
      const list = next[cat.id] ?? [];
      if (list.includes(item.id)) continue;
      const ok =
        item.unlock.type === 'free' ||
        (item.unlock.type === 'cycle' && cycleDone) ||
        (item.unlock.type === 'exclusive' && uid !== undefined && item.unlock.uid === uid);
      if (ok) {
        next[cat.id] = [...list, item.id];
        changed = true;
      }
    }
  }
  return changed ? { owned: next, equipped: state.equipped } : state;
}

/** Durações de compra com prazo (dias) e o multiplicador do preço base. */
export const FRAME_DURATIONS: { days: number; mult: number }[] = [
  { days: 1, mult: 1 },
  { days: 3, mult: 2 },
  { days: 7, mult: 4 },
  { days: 31, mult: 10 },
];

/** Categorias vendidas com prazo (escolhe 1/3/7/31 dias na compra;
 * vencido sai do vestido, fica na mochila e renova com ouros pela
 * metade ou estende com cristais na loja): molduras, efeitos de
 * entrada e bolhas de chat (Gabriel, 2026-12-16). O resto da loja
 * (onda, assento, cartão, pet) continua permanente, e a bolha
 * padrão grátis nunca expira. */
export const TIMED_CATEGORIES: ReadonlySet<string> = new Set(['frame', 'entry', 'bubble']);

/** Dias sem custo de quem já tinha bolha permanente antes da regra
 * nova (transição justa, migração 071): o maior prazo vendido. */
export const BUBBLE_TRANSITION_DAYS = 31;

/** Validade da transição de uma bolha permanente antiga. */
export function bubbleTransitionExpiry(now = Date.now()): number {
  return now + BUBBLE_TRANSITION_DAYS * 86_400_000;
}

/** Bolha que nunca expira: só a padrão grátis. */
export function isNeverExpiringBubble(item: AccessoryItem): boolean {
  return item.id === 'bubble-default' && item.unlock.type === 'free';
}

export function isTimedCategory(category: string): boolean {
  return TIMED_CATEGORIES.has(category);
}

/** Dias de validade de item de nível coletado (moldura e bolha). */
export const LEVEL_FRAME_DAYS = 7;
export const LEVEL_TIMED_DAYS = LEVEL_FRAME_DAYS;

/** Preço em cristais de um item com prazo para a duração escolhida. */
/**
 * Renovação de moldura expirada em OUROS (Gabriel, 2026-12-14):
 * metade do preço em cristais da mesma duração, arredondado.
 * Moldura sem preço de loja (painel/nível) renova pela base de 7 dias
 * de 100 cristais -> 50 ouros por 7 dias.
 */
export function frameRenewalGoldFor(item: AccessoryItem, days: number): number {
  const mult = FRAME_DURATIONS.find((f) => f.days === days)?.mult ?? 4;
  // Com price7 (moldura nova, bolha de loja e bolha de nível), a base
  // é ele; sem price7, loja usa o preço-base e fora da loja vale a
  // base de 100 cristais/7 dias (moldura de nível/painel).
  const base = item.price7
    ? Math.round((item.price7 * mult) / 4)
    : item.unlock.type === 'shop'
      ? framePriceFor(item, days)
      : Math.round((100 * mult) / 4);
  return Math.max(1, Math.round(base / 2));
}

/** Renovação em ouros de qualquer item com prazo (metade do preço). */
export const renewalGoldFor = frameRenewalGoldFor;

export function framePriceFor(item: AccessoryItem, days: number): number {
  if (item.unlock.type !== 'shop') return 0;
  const d = FRAME_DURATIONS.find((f) => f.days === days) ?? FRAME_DURATIONS[0];
  if (item.price7) return Math.round((item.price7 * d.mult) / 4);
  return item.unlock.price * d.mult;
}

/** Dados extras que quem exibe pode ter da pessoa (check-up 2026-12-16, C1). */
export interface SanitizeFrameOptions {
  /** Pet do teste da pessoa: a Constelação do baú só aparece se for a dele. */
  petId?: string | null;
  /** Validade da moldura vestida (epoch ms): vencida não aparece. */
  expiresAt?: number | null;
  /** Relógio para a conferência de validade (testes); padrão: agora. */
  now?: number;
}

/** UID canônico: só dígitos, sem zero à esquerda ("01"/"1e1" não são o UID 1). */
function canonicalUidNumber(uid: string | number | undefined | null): number | null {
  if (uid === undefined || uid === null) return null;
  const s = String(uid);
  if (!/^[1-9]\d*$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * Valida a moldura vestida contra o catálogo e o dono (id inventado via
 * wire, banco ou localStorage é ignorado) — check-up 2026-12-16, C1:
 * - Moldura Oficial (`exclusive`): SÓ o UID dono dela (UID 1) aparece
 *   com ela, em toda exibição que passa por aqui. Outro UID gravando
 *   `equipped_frame='frame-oficial'` na nuvem não ganha a moldura na
 *   tela de ninguém. (Entrega antiga do painel para outro UID deixa de
 *   aparecer — a regra da casa é Oficial só do UID 1.)
 * - Constelação do baú (`welcome`): só a do pet da pessoa. Quem chama
 *   e conhece o pet passa `petId`; pet diferente recusa a moldura.
 *   Chamador que ainda não passa o pet (db.ts/social.ts/wireGuard.ts,
 *   fora desta frente) não tem como conferir — nesses caminhos ela
 *   ainda passa, até esses chamadores passarem o pet conhecido.
 * - Moldura vencida: quem tem a validade passa `expiresAt`; vencida
 *   (ou validade inválida) não aparece. Sem o dado, não há como saber
 *   que venceu — a limpeza continua sendo a do dono ao abrir o app.
 * Limite honesto: posse de moldura de loja/painel continua sem prova
 * do servidor; fechar isso é a Fase 2 (posse no servidor).
 */
export function sanitizeFrameForUid(
  uid: string | number | undefined | null,
  frameId?: string | null,
  options?: SanitizeFrameOptions,
): string | undefined {
  // Id sintético de arte congelada (#minha-arte/#dono-<uid>) é só
  // desenho local: nunca é equipado nem aceito vindo de banco/wire.
  if (!frameId || frameId.includes('#')) return undefined;
  const item = findAccessory('frame', frameId);
  if (!item) return undefined;
  if (options?.expiresAt !== undefined && options.expiresAt !== null) {
    const now = options.now ?? Date.now();
    if (!Number.isFinite(options.expiresAt) || options.expiresAt <= now) return undefined;
  }
  switch (item.unlock.type) {
    case 'exclusive':
      return canonicalUidNumber(uid) === Number(item.unlock.uid) ? frameId : undefined;
    case 'welcome':
      // Própria (baú) ou enviada pelo painel (Gabriel, 2026-12-16):
      // quem grava equipped_frame é conferido pelo servidor (posse/
      // entrega válida, 055c); aqui só exibimos o que veio do banco.
      return frameId;
    default:
      return frameId;
  }
}

/**
 * Moldura declarada por OUTRO participante no wire da sala (LiveKit/
 * PeerJS, check-up 2026-12-16 item 37): sem prova de posse vinda do
 * servidor, só moldura comum (loja/nível/ciclo/grátis) aparece na tela
 * dos outros. Moldura Oficial só no UID 1; moldura de painel e do baú
 * de boas-vindas são recusadas na exibição remota — quem recebeu pelo
 * painel/baú continua vendo a própria moldura na própria tela e no
 * perfil (sanitizeFrameForUid), mas o wire não prova a entrega.
 * LIMITE: fechar de vez exige o servidor assinar a posse/equipada
 * (ex.: equipped_frame conferido no banco e entregue assinado); até
 * lá, preferimos recusar a restrita a deixar qualquer cliente
 * modificado vestir Oficial/painel/boas-vindas aos olhos da sala.
 */
export function sanitizeRemoteFrameForUid(
  uid: string | number | undefined | null,
  frameId?: string | null,
): string | undefined {
  if (!frameId || frameId.includes('#')) return undefined;
  const item = findAccessory('frame', frameId);
  if (!item) return undefined;
  switch (item.unlock.type) {
    case 'free':
    case 'level':
    case 'cycle':
    case 'shop':
      return frameId;
    case 'exclusive':
      return canonicalUidNumber(uid) === Number(item.unlock.uid) ? frameId : undefined;
    case 'panel':
    case 'welcome':
      return undefined;
  }
  return undefined;
}

/** Imagem transparente da moldura (Constelação/temáticas) — undefined nas outras. */
let frameImageCache: string | undefined;
let frameImagePromise: Promise<string> | null = null;
let themedImages: Record<string, string> | null = null;
let themedPromise: Promise<Record<string, string>> | null = null;
let welcomeImages: Record<string, string> | null = null;
let welcomePromise: Promise<Record<string, string>> | null = null;

/** Item do catálogo fixo (sem override dinâmico): a arte original. */
export function baseFrameItem(frameId?: string | null): AccessoryItem | null {
  if (!frameId) return null;
  const frames = ACCESSORY_CATEGORIES.find((c) => c.id === 'frame')?.items ?? [];
  return frames.find((i) => i.id === frameId) ?? null;
}

/** O item desenha arte pintada (imagem), não só anel CSS? Inclui a
 * arte base quando o slot/snapshot aponta para ela. */
function hasPaintedFrameArt(item: AccessoryItem): boolean {
  if (item.lazyImage || item.themedImage || item.welcomeArt || item.image
    || item.dynamicImage || item.sourceFrameId) return true;
  const base = baseFrameItem(item.baseFrameId ?? item.id);
  return Boolean(base && base !== item
    && (base.lazyImage || base.themedImage || base.welcomeArt || base.image));
}

/** Arte pintada dos módulos lazy (temáticas/baú/Constelação), pela
 * identidade do item que a carrega — item base, não o slot trocado. */
function loadPaintedFrameImage(item: AccessoryItem): Promise<string | undefined> {
  if (item.themedImage) {
    if (themedImages) return Promise.resolve(themedImages[item.id]);
    themedPromise ??= import('../assets/themedFrames2026').then((m) => {
      themedImages = m.THEMED_FRAME_IMAGES;
      return themedImages;
    });
    return themedPromise.then((imgs) => imgs[item.id]);
  }
  if (item.welcomeArt) {
    if (welcomeImages) return Promise.resolve(welcomeImages[item.id]);
    welcomePromise ??= import('../assets/welcomeArt').then((m) => {
      welcomeImages = m.WELCOME_ART;
      return welcomeImages;
    });
    return welcomePromise.then((imgs) => imgs[item.id]);
  }
  if (!item.lazyImage) return Promise.resolve(undefined);
  if (frameImageCache) return Promise.resolve(frameImageCache);
  frameImagePromise ??= import('../assets/constelacaoFrame').then((m) => {
    frameImageCache = m.CONSTELACAO_FRAME_IMAGE;
    return frameImageCache;
  });
  return frameImagePromise;
}

/** Carrega (uma vez, sob demanda) a imagem da moldura-imagem. */
export function loadFrameImage(frameId?: string | null): Promise<string | undefined> {
  const item = frameId ? findAccessory('frame', frameId) : null;
  // Arte subida do celular pelo painel (URL transparente validada).
  if (item?.dynamicImage) return Promise.resolve(item.dynamicImage);
  // Slot da loja trocado por moldura do painel: a arte é a da fonte.
  if (item?.sourceFrameId && item.sourceFrameId !== frameId) {
    return loadFrameImage(item.sourceFrameId);
  }
  // Arte original do catálogo (snapshot 'base' do dono, ou override
  // sem imagem/fonte): resolve pelo item BASE, nunca pelo override
  // atual do slot — é o que mantém a arte congelada para terceiros.
  if (item && !item.image && !item.themedImage && !item.welcomeArt && !item.lazyImage) {
    const base = baseFrameItem(item.baseFrameId ?? item.id);
    if (base && base !== item) {
      if (base.image) return Promise.resolve(base.image);
      if (base.themedImage || base.welcomeArt || base.lazyImage) {
        return loadPaintedFrameImage(base);
      }
    }
  }
  if (item?.image) return Promise.resolve(item.image);
  if (!frameId || !item) return Promise.resolve(undefined);
  return loadPaintedFrameImage(item);
}

/* ---------- loja dinâmica de molduras (painel /pn > Loja, 097) ----------
 * O catálogo fixo acima é a base. O painel pode trocar a arte de um
 * slot da loja (mesmo id — quem já comprou mantém posse, validade E
 * a arte antiga; arte nova só para compra nova, Gabriel 2026-12-23),
 * subir moldura pronta do celular (slot novo `frame-loja-*`), mudar
 * preço/prazos e arquivar (some para quem não tem; dono renova).
 * Essas linhas vivem no servidor (shop_frame_overrides + snapshot da
 * compra) e chegam aqui já validadas por lib/shopFrames.ts; sem a
 * migração aplicada, o registro fica vazio e o app é o de hoje. */
let dynamicShopFrames: AccessoryItem[] = [];
const shopFramesListeners = new Set<() => void>();

/* Arte congelada de OUTROS donos (terceiros, lote complementar 097):
 * registro separado do dinâmico da vitrine — reaplicar a vitrine
 * (refreshShopFrames/prévia do painel) NÃO pode apagar o snapshot
 * já resolvido de quem está na sala/perfil. Fora do catálogo/loja:
 * só o AvatarBadge resolve `<slot>#dono-<uid>` por aqui. */
const ownerFrameArtItems = new Map<string, AccessoryItem>();

export function registerOwnerFrameArtItem(item: AccessoryItem): void {
  ownerFrameArtItems.set(item.id, item);
  // Teto simples: sala cheia + listas não acumulam sem limite.
  while (ownerFrameArtItems.size > 512) {
    const oldest = ownerFrameArtItems.keys().next().value as string;
    ownerFrameArtItems.delete(oldest);
  }
}

export function setDynamicShopFrames(items: AccessoryItem[]): void {
  dynamicShopFrames = items;
  for (const fn of shopFramesListeners) fn();
}

export function dynamicShopFrameItems(): AccessoryItem[] {
  return dynamicShopFrames;
}

/** Avisa telas abertas (loja/mochila) quando o catálogo dinâmico muda. */
export function onDynamicShopFramesChange(fn: () => void): () => void {
  shopFramesListeners.add(fn);
  return () => shopFramesListeners.delete(fn);
}

/** Molduras do catálogo já mescladas: override substitui o slot de
 * mesmo id, moldura nova do painel entra no fim. Excluídas continuam
 * aqui com `shopHidden` (mochila de quem já tem), fora da vitrine. */
export function frameCatalogItems(): AccessoryItem[] {
  const base = ACCESSORY_CATEGORIES.find((c) => c.id === 'frame')?.items ?? [];
  if (dynamicShopFrames.length === 0) return base;
  const catalog = dynamicShopFrames.filter((i) => !i.ownedArtOnly);
  const byId = new Map(catalog.map((i) => [i.id, i]));
  const merged = base.map((i) => byId.get(i.id) ?? i);
  for (const item of catalog) {
    if (!base.some((i) => i.id === item.id)) merged.push(item);
  }
  return merged;
}

/** Prazos ofertados de um item com prazo (loja dinâmica pode ofertar
 * só parte de 1/3/7/31; nunca prazo fora da tabela de preços). */
export function durationsFor(item: AccessoryItem): { days: number; mult: number }[] {
  if (!item.durations?.length) return FRAME_DURATIONS;
  const allowed = FRAME_DURATIONS.filter((d) => item.durations?.includes(d.days));
  return allowed.length ? allowed : FRAME_DURATIONS;
}

/** Prazo padrão de compra: 7 dias se ofertado, senão o menor ofertado. */
export function defaultDaysFor(item: AccessoryItem): number {
  const allowed = durationsFor(item);
  return allowed.some((d) => d.days === 7) ? 7 : allowed[0].days;
}

/** Acha um item do catálogo pela categoria e id. Moldura dinâmica do
 * painel (override do slot ou slot novo) manda sobre a base. */
export function findAccessory(category: string, id: string): AccessoryItem | null {
  if (category === 'frame') {
    const dynamic = dynamicShopFrames.find((i) => i.id === id);
    if (dynamic) return dynamic;
    const ownerArt = ownerFrameArtItems.get(id);
    if (ownerArt) return ownerArt;
  }
  return ACCESSORY_CATEGORIES.find((c) => c.id === category)?.items.find((i) => i.id === id) ?? null;
}

/**
 * Classe CSS do balão de chat vestido (id do catálogo). Balões novos
 * (fofo/ouro/neon/natal) são animados; balões antigos de cor sólida usam
 * só o fundo (bubbleStyleFor). Sem balão = '' (visual padrão do chat).
 */
export function bubbleClassFor(bubbleId?: string | null): string {
  if (!bubbleId) return '';
  return findAccessory('bubble', bubbleId)?.animClass ?? '';
}

/** Fundo inline do balão (para os antigos de cor sólida, sem animação). */
export function bubbleStyleFor(bubbleId?: string | null): CSSProperties | undefined {
  if (!bubbleId) return undefined;
  const item = findAccessory('bubble', bubbleId);
  if (!item || item.animClass) return undefined;
  return { background: item.bg, color: item.fg ?? '#eef1f6' };
}

/**
 * Classe CSS da moldura de avatar vestida (id do catálogo). Molduras
 * novas (fofa/dourada/neon-viva/natal) são animadas; molduras antigas
 * ganham um anel estático na cor do item. Molduras SVG não usam anel CSS
 * (o desenho do SVG já é o anel). Sem moldura = ''.
 */
export function frameClassFor(frameId?: string | null): string {
  if (!frameId) return '';
  const item = findAccessory('frame', frameId);
  if (!item || hasPaintedFrameArt(item)) return '';
  // Oficial: o animClass do catálogo (frame-fx-selo) é camada de fx
  // para arte pintada, não anel — sem esta classe própria ela aparecia
  // sem o anel roxo/dourado (só o varrido). A classe própria desenha
  // anel + varrido no CSS; o animClass do catálogo fica para a prévia.
  if (item.id === 'frame-oficial') return 'avatar-frame-oficial';
  return item.animClass ?? 'avatar-frame-static';
}

/** Cor do anel estático (molduras antigas sem animação). */
export function frameColorFor(frameId?: string | null): string | undefined {
  if (!frameId) return undefined;
  const item = findAccessory('frame', frameId);
  if (!item) return undefined;
  return item.bg;
}

/**
 * Geometria da moldura pintada SÓ na cadeira da sala (rodada 2,
 * 2026-12-16). Gabriel reprovou a rodada 1: os fatores por arte
 * (0,74–1,05) protegiam o vizinho na grade de 4 colunas encolhendo
 * a arte, e o aro continuava DENTRO da foto (mordia 1,6–11,4px de
 * cada lado na cadeira de 76px). Exigência dele: na cadeira a
 * moldura fica EM VOLTA, furo exatamente na borda da foto e
 * ornamento inteiro por fora, como no perfil — para TODAS as
 * molduras. Isso não cabe em 4 colunas (vão entre fotos de 11,5px
 * em 390 e 8px em 360, contra vazamento lateral de 9–32px no furo
 * exato): a grade da sala virou 3 colunas (Cinema 2x2) e a foto da
 * cadeira comum é 74px, o que dá vão de 44,7px em 390 e 34,7px em
 * 360 (passo centro a centro de 118,7/108,7px: coluna de
 * 104,7/94,7px + gap-x-3.5 de 14px) — maior que o maior
 * vazamento lateral opaco (Ondas de Som, 31,4px em 74px; margem
 * de 3,3px em 360). Ornamentos de vizinhos ainda se cruzam no vão
 * quando os dois são largos, mas a ponta opaca não alcança o
 * disco da foto do vizinho.
 *
 * Cada valor abaixo foi medido no alfa da arte real: círculo
 * ajustado robusto à borda interna do aro (360 raios, resíduos
 * >2,5% da arte descartados — pet/estrela/medalhão que cruzam a
 * borda por desenho da arte, igual no perfil, não entram no
 * ajuste). `factor` põe o diâmetro do furo = diâmetro da foto;
 * `center` é o centro real do furo em % da arte. O centro do
 * catálogo destoa em algumas artes (Constelação do Pet: catálogo
 * [50, 53,1] em cinco pets, círculo ajustado [50, 50,1] nos seis;
 * Constelação antiga e Casamento ~1% fora) — a correção é só da
 * cadeira: frameScale/frameCenter do catálogo e as outras telas
 * (perfil, loja, listas) NÃO mudam nesta rodada. Moldura pintada
 * fora do mapa (arte futura) cai no fator 1,0 do catálogo até ser
 * medida. Cadeira do dono (92px) usa a mesma geometria: o furo
 * encaixa na borda em qualquer diâmetro.
 */
const SEAT_FRAME_GEOMETRY: Record<string, { factor: number; center: [number, number] }> = {
  'frame-luxo-dourada': { factor: 1.054, center: [50.19, 50.03] },
  'frame-pet-carismatico': { factor: 1.067, center: [50.02, 50.15] },
  'frame-casamento': { factor: 1.105, center: [51.51, 47.33] },
  'frame-coroa-real-dourada': { factor: 1.045, center: [50.03, 53.77] },
  'frame-coracoes-romance': { factor: 1.082, center: [49.87, 53.44] },
  'frame-pulso-neon': { factor: 1.062, center: [49.92, 53.49] },
  'frame-constelacao-astuto': { factor: 0.97, center: [49.93, 50.05] },
  'frame-constelacao-carismatico': { factor: 0.97, center: [49.96, 50.11] },
  'frame-constelacao-apaixonado': { factor: 0.969, center: [49.93, 50.07] },
  'frame-constelacao-energetico': { factor: 0.969, center: [49.95, 50.08] },
  'frame-constelacao-misterioso': { factor: 0.969, center: [49.92, 50.15] },
  'frame-constelacao-ousado': { factor: 0.969, center: [49.95, 50.11] },
  'frame-nevoa-galactica': { factor: 1.08, center: [49.8, 49.84] },
  'frame-constelacao': { factor: 1.097, center: [50.3, 46.82] },
  'frame-cristal-gelo': { factor: 1.058, center: [50.14, 54.11] },
  'frame-jardim-astral': { factor: 1.11, center: [49.69, 54.26] },
  'frame-chamas-soberano': { factor: 1.049, center: [50.11, 55.68] },
  'frame-ondas-som': { factor: 1.061, center: [50.06, 51.85] },
  'frame-celebracao-fallou': { factor: 1.063, center: [49.99, 51.79] },
  'frame-selo-oficial': { factor: 1.041, center: [50.21, 50.85] },
};

/** Fator da moldura pintada na cadeira: furo exatamente na borda da foto. */
export function seatFrameScaleFactor(frameId?: string | null): number {
  return (frameId && SEAT_FRAME_GEOMETRY[frameId]?.factor) || 1;
}

/** Centro real do furo da moldura pintada na cadeira (undefined = catálogo). */
export function seatFrameCenter(frameId?: string | null): [number, number] | undefined {
  return frameId ? SEAT_FRAME_GEOMETRY[frameId]?.center : undefined;
}

/** Classe CSS do anel da onda sonora vestida (id do catálogo). */
export function waveClassFor(waveId?: string | null): string {
  if (!waveId) return '';
  return findAccessory('wave', waveId)?.animClass ?? '';
}

/** Texto curto do tempo restante de um item com prazo. */
/** Validade escrita com data: "Vence em 2 dias · 19/12/2026",
 * "Vence hoje · 17/12/2026" ou "Vencido em 10/12/2026". */
export function validityLabel(expiresAt: number, now = Date.now()): string {
  const date = new Date(expiresAt).toLocaleDateString('pt-BR');
  if (expiresAt <= now) return `Vencido em ${date}`;
  const days = Math.ceil((expiresAt - now) / 86_400_000);
  if (days <= 1) return `Vence em menos de 1 dia · ${date}`;
  return `Vence em ${days} dias · ${date}`;
}

/** Vencendo em até 2 dias (aviso amarelo na mochila e no Eu). */
export function isExpiringSoon(expiresAt: number, now = Date.now()): boolean {
  return expiresAt > now && expiresAt - now <= 2 * 86_400_000;
}

export function remainingLabel(expiresAt: number, now = Date.now()): string {
  const ms = expiresAt - now;
  if (ms <= 0) return 'expirado';
  const days = Math.floor(ms / 86_400_000);
  if (days >= 1) return days === 1 ? 'expira em 1 dia' : `expira em ${days} dias`;
  const hours = Math.floor(ms / 3_600_000);
  if (hours >= 1) return hours === 1 ? 'expira em 1 hora' : `expira em ${hours} horas`;
  return 'expira em menos de 1 hora';
}


/** Itens do pet vestidos, já na ordem das camadas (atrás -> frente).
 * Id inventado é ignorado; um item por lugar do corpo. */
export function petItemsByIds(ids: readonly string[] | undefined | null): AccessoryItem[] {
  if (!ids?.length) return [];
  const bySlot = new Map<PetSlot, AccessoryItem>();
  for (const id of ids) {
    const item = findAccessory('pet', id);
    if (item?.petSlot && !bySlot.has(item.petSlot)) bySlot.set(item.petSlot, item);
  }
  return PET_LAYER_ORDER.flatMap((slot) => {
    const item = bySlot.get(slot);
    return item ? [item] : [];
  });
}
