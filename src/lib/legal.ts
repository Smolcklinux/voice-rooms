/**
 * Textos legais do Fallou Chat Voice (Termos de Uso e Política de
 * Privacidade), exibidos na tela de acesso.
 *
 * Escritos para o app como ele é hoje: salas de voz ao vivo (sem
 * câmera de usuário) e Modo Cinema só com vídeo do YouTube, Supabase
 * (banco), Cloudinary (imagens/áudios), LiveKit (voz), login com
 * Google, DMs, fotos no Momento, presença online para amigos, notificações
 * push, moderação com suspensão/banimento e itens virtuais com recarga
 * simulada (sem pagamento real nesta versão).
 *
 * Não inventar número de WhatsApp/e-mail de suporte aqui: os textos falam
 * em "canal de suporte indicado no app" até os dados reais serem definidos.
 */

export interface LegalSection {
  heading: string;
  paragraphs: string[];
}

export interface LegalDoc {
  title: string;
  updatedAt: string;
  intro: string;
  sections: LegalSection[];
}

export const LEGAL_UPDATED_AT = '22 de dezembro de 2026';

// LEGAL_VERSION mora em legalVersion.ts (auth.ts importa só a versão,
// sem arrastar estes textos para o bundle inicial).
export { LEGAL_VERSION } from './legalVersion';

export const TERMS_DOC: LegalDoc = {
  title: 'Termos de Uso',
  updatedAt: LEGAL_UPDATED_AT,
  intro:
    'Estes Termos regulam o uso do Fallou Chat Voice, um aplicativo de salas de voz ao vivo, conversas e itens virtuais. Leia com atenção: ao criar uma conta ou continuar usando o app, você concorda com estes Termos e com a Política de Privacidade.',
  sections: [
    {
      heading: '1. Aceitação e quem pode usar',
      paragraphs: [
        'Ao criar uma conta, entrar com Google ou e-mail, ou simplesmente continuar usando o Fallou Chat Voice, você aceita estes Termos de Uso e a Política de Privacidade. Se não concordar, não use o aplicativo.',
        'O Fallou Chat Voice é um aplicativo exclusivamente para maiores de 18 anos. Ao criar a conta, você declara que tem 18 anos ou mais. Menores de 18 anos não podem criar conta nem usar o aplicativo, mesmo com autorização dos pais ou responsáveis. Informar idade falsa para burlar esta regra pode levar à suspensão ou ao banimento da conta, e contas identificadas como de menores de idade serão removidas.',
        'Você declara que as informações fornecidas no cadastro (nome, e-mail, gênero e idade) são verdadeiras.',
      ],
    },
    {
      heading: '2. Sua conta',
      paragraphs: [
        'Você é responsável por manter sua senha em sigilo e por tudo o que acontece na sua conta. Não compartilhe sua senha com ninguém — nem mesmo com quem disser ser da equipe do Fallou. A equipe nunca pede sua senha.',
        'É proibido se passar por outra pessoa, por outro usuário ou pela equipe do Fallou Chat Voice, bem como criar contas para burlar uma suspensão ou um banimento.',
        'Cada usuário pode manter no máximo 1 sala própria por vez. O nome de exibição pode ser alterado no perfil; o gênero e a idade informados no cadastro não podem ser alterados depois, para proteger a confiança entre os usuários.',
        'Se suspeitar que sua conta foi invadida ou usada por outra pessoa, avise a equipe pelo canal de suporte indicado no app o quanto antes.',
      ],
    },
    {
      heading: '3. Regras de conduta',
      paragraphs: [
        'O Fallou é um espaço de conversa entre pessoas. Ao usar as salas de voz, o chat, as mensagens privadas e o Momento, você se compromete a não:',
        '• Assediar, ameaçar, perseguir, humilhar ou intimidar qualquer pessoa;',
        '• Praticar discurso de ódio ou discriminação por raça, cor, etnia, religião, nacionalidade, gênero, orientação sexual, deficiência ou qualquer outra característica;',
        '• Publicar, enviar ou solicitar conteúdo sexual envolvendo menores de idade, em qualquer forma. A tolerância é zero: a conta é banida permanentemente e o caso é denunciado às autoridades competentes, conforme a lei brasileira;',
        '• Enviar conteúdo sexual não solicitado, nudez ou pornografia;',
        '• Aplicar golpes, fraudes, esquemas de pirâmide, ou pedir dinheiro, senhas ou dados pessoais de outros usuários;',
        '• Enviar spam, propaganda não autorizada ou mensagens em massa;',
        '• Gravar, fotografar ou divulgar conversas de sala ou mensagens privadas de outras pessoas sem o consentimento delas;',
        '• Tentar invadir, sobrecarregar, automatizar (robôs) ou abusar do serviço, explorar falhas, ou acessar contas e dados de terceiros;',
        '• Violar qualquer lei brasileira ou direito de terceiros, incluindo direitos autorais sobre músicas, imagens e textos que você não tem permissão para usar.',
        'Você é o único responsável pelo que fala nas salas e pelo que escreve ou publica no app.',
      ],
    },
    {
      heading: '4. Conteúdo que você publica',
      paragraphs: [
        'As fotos, mensagens, áudios e publicações que você envia continuam sendo seus. Ao publicar no Fallou, você concede à equipe uma licença gratuita e não exclusiva para armazenar, exibir e transmitir esse conteúdo dentro do aplicativo, apenas na medida necessária para o app funcionar (por exemplo, mostrar sua foto de perfil e suas publicações do Momento para outros usuários).',
        'Você garante que tem o direito de publicar o conteúdo que envia e que ele não viola estes Termos nem direitos de terceiros.',
        'A equipe pode remover, sem aviso prévio, conteúdo ou foto de perfil que viole estes Termos ou a lei, bem como restringir a visibilidade de publicações denunciadas enquanto analisa o caso.',
      ],
    },
    {
      heading: '5. Moderação e sanções',
      paragraphs: [
        'O Fallou Chat Voice conta com moderação. O dono de cada sala pode mutar e expulsar participantes da própria sala. Além disso, a equipe do app pode aplicar, conforme a gravidade e a repetição da conduta:',
        '• Advertência;',
        '• Remoção de conteúdo, foto ou publicação;',
        '• Suspensão temporária da conta, pelo prazo informado na tela de suspensão;',
        '• Banimento permanente da conta.',
        'Quando sua conta for suspensa ou banida, você verá o motivo e a data da sanção na tela do aplicativo. Se acreditar que houve engano, pode solicitar revisão (apelação) pelo canal de suporte indicado no app, informando seu UID e o número do protocolo exibido na tela.',
        'Denúncias podem ser feitas dentro do aplicativo. A equipe analisa as denúncias e pode agir mesmo sem denúncia prévia quando identificar violação destes Termos.',
      ],
    },
    {
      heading: '6. Itens virtuais: cristais, ouros, molduras e efeitos',
      paragraphs: [
        'Cristais, ouros, molduras, balões de chat, ondas sonoras, efeitos de entrada e demais itens do app são itens virtuais, para uso exclusivamente dentro do Fallou Chat Voice. Eles não têm valor monetário fora do aplicativo, não podem ser trocados por dinheiro e não podem ser vendidos ou transferidos entre usuários fora dos mecanismos do próprio app.',
        'Nesta versão, a recarga de cristais é simulada: nenhum pagamento real é feito e nenhuma cobrança acontece. Se uma forma de pagamento real for lançada no futuro, ela será anunciada no app com suas próprias condições antes de qualquer cobrança.',
        'Itens com prazo (como molduras e efeitos comprados por 1, 3, 7 ou 31 dias) expiram ao fim do período escolhido na compra. Moldura expirada fica na mochila, sem poder ser vestida, e pode ser renovada com ouros ou comprada de novo com cristais; efeito de entrada expirado sai da mochila. Itens virtuais já entregues, usados ou expirados não são reembolsados em cristais ou ouros, salvo erro comprovado do aplicativo.',
        'Presentes Lucky têm retorno fixo e garantido em cristais ao completar marcos de envio em combo, nas porcentagens mostradas na carteira, com teto diário de retorno e excedente guardado para o dia seguinte. Não é sorteio nem aposta: o retorno é calculado sobre o que você gastou e nunca supera o gasto. O retorno cai de surpresa, sem contagem regressiva.',
        'No Convide e Ganhe, quem cria conta nova pelo link de convite recebe cristais e quem convidou avança em baús de recompensa, nas regras mostradas na tela do programa. Só conta conta nova de outra pessoa; convite para si mesmo não conta. As recompensas entram na carteira do aparelho em que o baú é aberto.',
        'A equipe pode ajustar catálogo, preços em cristais/ouros, recompensas de tarefas e regras de itens virtuais a qualquer momento, sem que isso gere direito a indenização. Itens obtidos por falha, abuso ou fraude podem ser removidos.',
        'Quando houver pagamento real (assinatura ou compra de cristais), valerão estas regras, anunciadas antes da primeira cobrança: (a) arrependimento em até 7 dias corridos da compra feita fora de estabelecimento comercial, conforme o art. 49 do Código de Defesa do Consumidor, com devolução integral do valor pago pelo mesmo meio de pagamento, descontado apenas o que já tiver sido consumido de forma irreversível quando a lei permitir; (b) assinatura com renovação automática só será cobrada se isso estiver avisado de forma clara antes da contratação, com o valor e a data da próxima cobrança, e o cancelamento poderá ser feito no próprio aplicativo, em poucos toques, sem precisar falar com atendente — cancelar impede as próximas cobranças e mantém o acesso até o fim do período já pago; (c) o preço mostrado é o preço final, sem taxas escondidas; qualquer imposto ou taxa incluída será discriminada antes do pagamento.',
      ],
    },
    {
      heading: '7. Salas de voz e Modo Cinema',
      paragraphs: [
        'As salas são de voz ao vivo, sem câmera de usuário: ninguém transmite imagem própria na sala. O aplicativo não grava o áudio das salas. Mesmo assim, trate a conversa como pública: qualquer participante pode ouvir o que você fala, e a equipe não controla o que terceiros fazem fora do app.',
        'Mensagens do chat da sala são apagadas automaticamente após cerca de 15 minutos, para não sobrecarregar o serviço.',
        'Ao subir no palco, você autoriza o uso do seu microfone para transmitir sua voz aos participantes da sala enquanto estiver nela. Você pode desligar o microfone ou descer do palco a qualquer momento.',
        'No Modo Cinema, o dono ou administrador da sala pode colocar um link de vídeo do YouTube para todos assistirem juntos, sincronizados. O vídeo é exibido pelo próprio YouTube dentro do app, sujeito aos termos do YouTube; o Fallou não hospeda nem baixa esse vídeo. Quem coloca o link é responsável por escolher conteúdo que pode ser exibido e que respeita estes Termos e direitos de terceiros. Vídeos que o YouTube não permite incorporar podem não tocar.',
        'Jogos dentro da sala (como o Ludo) usam ouros, a moeda de jogo, sem dinheiro real envolvido.',
      ],
    },
    {
      heading: '8. Disponibilidade do serviço',
      paragraphs: [
        'O Fallou Chat Voice é oferecido "como está" e "conforme disponível". A equipe trabalha para manter o app funcionando, mas não garante disponibilidade ininterrupta: podem ocorrer manutenções, falhas, limites dos planos dos provedores de infraestrutura e interrupções fora do nosso controle.',
        'Funções podem ser alteradas, suspensas ou encerradas. Quando uma mudança relevante afetar o uso, a equipe buscará avisar dentro do aplicativo.',
      ],
    },
    {
      heading: '9. Responsabilidade',
      paragraphs: [
        'Na máxima medida permitida pela lei brasileira, a equipe do Fallou não se responsabiliza por condutas, falas ou conteúdos de usuários, por encontros ou negócios feitos entre usuários fora do app, nem por danos decorrentes de uso indevido da sua conta por terceiros com a sua senha.',
        'Nada nestes Termos exclui ou limita direitos que a lei brasileira garante a você e que não podem ser afastados por contrato, incluindo os direitos do Código de Defesa do Consumidor quando aplicáveis.',
      ],
    },
    {
      heading: '10. Alterações destes Termos',
      paragraphs: [
        'Estes Termos podem ser atualizados para refletir mudanças no aplicativo ou na lei. A data da última atualização fica no topo desta tela. Mudanças relevantes serão avisadas no aplicativo. Continuar usando o app após a atualização significa aceitar os novos Termos; se não concordar, você pode deixar de usar o serviço e excluir a conta nas configurações do aplicativo (aba Eu → engrenagem → Excluir minha conta), em duas etapas com confirmação de identidade, conforme a Política de Privacidade.',
      ],
    },
    {
      heading: '11. Lei aplicável e foro',
      paragraphs: [
        'Estes Termos são regidos pelas leis da República Federativa do Brasil, incluindo o Marco Civil da Internet (Lei nº 12.965/2014), a Lei Geral de Proteção de Dados (Lei nº 13.709/2018) e, quando aplicável, o Código de Defesa do Consumidor (Lei nº 8.078/1990).',
        'Eventuais disputas serão resolvidas no foro do domicílio do usuário, quando a lei assim determinar; nos demais casos, no foro competente segundo a legislação brasileira.',
      ],
    },
    {
      heading: '12. Quem oferece o serviço e contato',
      paragraphs: [
        'O Fallou Chat Voice é oferecido pela equipe do Fallou. Os dados de identificação do responsável (nome, CNPJ e endereço), quando cadastrados, ficam exibidos em Configurações → Privacidade e seus dados, dentro do aplicativo.',
        'Dúvidas sobre estes Termos, denúncias e apelações de sanções podem ser enviadas pelo canal de suporte indicado no aplicativo. Na tela de suspensão, o botão de apelação abre esse canal com seu UID e protocolo já preenchidos; se o canal ainda não estiver configurado, a tela avisa e mostra seu UID e protocolo para você guardar.',
      ],
    },
  ],
};

export const PRIVACY_DOC: LegalDoc = {
  title: 'Política de Privacidade',
  updatedAt: LEGAL_UPDATED_AT,
  intro:
    'Esta Política explica, em linguagem simples, quais dados pessoais o Fallou Chat Voice coleta, para que usa, com quem compartilha para funcionar e quais são os seus direitos, conforme a Lei Geral de Proteção de Dados (LGPD — Lei nº 13.709/2018).',
  sections: [
    {
      heading: '1. Quais dados coletamos',
      paragraphs: [
        'Dados de cadastro: nome de exibição, e-mail, gênero, data de nascimento (usada para confirmar que você tem 18 anos ou mais; no perfil aparece só a idade, nunca a data, e você pode ocultar a idade nas configurações), país, interesses, idioma, vibe, respostas do teste de personalidade e o pet resultante, e o número de identificação da conta (UID).',
        'Foto de perfil, fotos de capa e fotos publicadas no Momento, quando você decide enviá-las.',
        'Conteúdo das conversas: mensagens do chat das salas, mensagens privadas (DMs), mensagens de voz que você grava e envia, publicações e comentários do Momento, presentes enviados e recebidos.',
        'Presença: o horário do seu último acesso, para mostrar aos seus amigos (quem você segue e que segue você) se você está online ou quando esteve online pela última vez. Quem não é seu amigo não vê essa informação.',
        'Dados de uso: salas criadas e frequentadas, seguidores e amigos, tarefas diárias, saldo de cristais/ouros, itens da mochila, convites enviados e aceitos (código de convite e contagem de convidados) e configurações do aplicativo.',
        'Notificações: se você ativar as notificações, guardamos a inscrição do seu aparelho/navegador para poder enviá-las.',
        'Diagnóstico de erros (quando ativo): quando algo falha no aplicativo, registramos apenas o tipo e a classe do erro, a causa classificada (por exemplo, rede, sessão ou regra do servidor), um código técnico do servidor, o ponto do código onde a falha aconteceu (código fechado do ponto de falha e arquivo do código com número de linha e coluna, sem nome de função nem de componente), a rota-modelo da tela (só o modelo, por exemplo a tela inicial ou o painel, sem endereço completo nem código de sala ou de pessoa), a versão do aplicativo, a classe geral do navegador, do sistema e do tipo de aparelho (por exemplo, Chrome/Android/celular, sem o identificador completo do navegador), a faixa de tamanho da tela (pequena, média ou grande), se o aparelho estava online e a contagem de repetições do mesmo erro. Para evitar abuso desse registro, o servidor também guarda por até 2 dias um código calculado (hash com sal que muda todo dia) a partir do endereço IP da conexão, sem guardar o IP em si e sem ligar esse código à sua conta nem ao registro de erro; ele é apagado automaticamente. Não registramos a mensagem do erro, nem seu nome, e-mail, UID, conversas, fotos, áudio ou localização nesse diagnóstico, e ele não identifica você.',
        'Região aproximada (opcional): se você usar o filtro "Ao redor" no Planeta e autorizar a localização do aparelho, guardamos apenas a região arredondada (cerca de 11 km), somente neste aparelho, para mostrar pessoas próximas. Nunca guardamos seu endereço exato, e você pode apagar a região a qualquer momento no próprio filtro.',
        'Login com Google: se você entrar com Google, recebemos do Google o seu nome, e-mail e foto de perfil da conta Google, apenas para criar e identificar a sua conta no Fallou.',
        'Senha: a senha da conta de e-mail é verificada pelo serviço de autenticação (Supabase Auth), que a guarda apenas como código de verificação (hash) — nem nós nem a equipe temos acesso à sua senha em texto. Neste aparelho também fica um código de verificação local para o acesso rápido. A equipe nunca pede a sua senha.',
      ],
    },
    {
      heading: '2. Para que usamos os dados',
      paragraphs: [
        'Usamos os dados para: criar e manter a sua conta; mostrar seu perfil, foto e presença para outros usuários conforme as regras do app; fazer as salas de voz, o chat, as mensagens privadas e o Momento funcionarem entre aparelhos; entregar presentes e itens virtuais; enviar as notificações que você ativou; e manter a segurança do serviço, incluindo moderação, análise de denúncias e aplicação de suspensões e banimentos.',
        'Em termos da LGPD, tratamos os dados principalmente para executar o serviço que você contratou ao aceitar os Termos de Uso, com o seu consentimento quando ele é pedido (como nas notificações e no envio de fotos) e para cumprir obrigações legais e proteger direitos, quando necessário.',
        'O diagnóstico de erros descrito acima é tratado com base no legítimo interesse de manter o aplicativo seguro e funcionando e de corrigir falhas antes que elas afetem você, sempre com o mínimo de dados possível e sem identificar a pessoa. Ele serve só para detectar e corrigir falhas: nunca para publicidade, ranking, moderação ou punição. Você pode desligar o diagnóstico a qualquer momento em Configurações → Privacidade e seus dados → "Diagnóstico de erros"; desligar para qualquer envio neste aparelho, apaga o que estava esperando para enviar e não muda nada no uso do aplicativo.',
        'Não vendemos seus dados pessoais. Nesta versão, o aplicativo não exibe publicidade direcionada nem usa seus dados para montar perfil de propaganda.',
        'Seus dados, mensagens, fotos e áudios não são usados para treinar inteligência artificial, nem por nós nem pelos provedores que operam o app para nós.',
        'Mensagens de divulgação (marketing) só são enviadas se você autorizar separadamente, na opção própria em Configurações → Privacidade e seus dados. Essa autorização é opcional, não faz parte do aceite destes Termos e pode ser desligada a qualquer momento no mesmo lugar. Avisos importantes da conta (segurança, sanções, mudanças nos Termos) não são marketing e podem ser enviados mesmo sem essa autorização.',
      ],
    },
    {
      heading: '3. Com quem compartilhamos para o app funcionar',
      paragraphs: [
        'Para operar, o Fallou usa provedores de infraestrutura que processam dados em nosso nome, apenas para as finalidades desta Política:',
        '• Supabase — banco de dados do aplicativo (perfis, salas, mensagens, presença e demais registros), com servidores na região de São Paulo;',
        '• Cloudinary — armazenamento e entrega das imagens (fotos de perfil, capas e Momento) e dos áudios das mensagens de voz;',
        '• LiveKit — transmissão da voz ao vivo nas salas;',
        '• Google — autenticação, quando você escolhe entrar com a conta Google;',
        '• Vercel — hospedagem do aplicativo e das suas funções de servidor;',
        '• PeerJS — rede de sinalização pública usada como reserva na conexão de voz das salas; a voz trafega direto entre os aparelhos;',
        '• YouTube (Google) — exibição do vídeo no Modo Cinema, quando o dono ou administrador da sala coloca um vídeo; o YouTube pode receber dados técnicos da exibição (como endereço IP e navegador) conforme a política dele.',
        'A lista atualizada das empresas que recebem dados, e o que cada uma recebe, fica em Configurações → Privacidade e seus dados, dentro do aplicativo.',
        'Além disso, outros usuários veem o que você torna público no app: nome, foto, UID, publicações do Momento, mensagens nas salas e o que você fala no palco. Mensagens privadas só são visíveis para você e para a pessoa com quem você conversa, ressalvado o acesso da equipe em caso de denúncia ou obrigação legal.',
        'Podemos compartilhar dados quando exigido por lei, ordem judicial ou autoridade competente, e para proteger direitos e a segurança de usuários e terceiros.',
      ],
    },
    {
      heading: '4. Áudio, mensagens e prazos de guarda',
      paragraphs: [
        'O áudio das salas é transmitido ao vivo e não é gravado pelo aplicativo. Não há câmera de usuário nas salas; o único vídeo é o do YouTube no Modo Cinema, exibido pelo próprio YouTube.',
        'Mensagens do chat da sala são apagadas automaticamente após cerca de 15 minutos.',
        'Os registros agregados de diagnóstico de erros são apagados automaticamente após 14 dias, e o código anti-abuso calculado do endereço IP (hash, sem o IP) é apagado automaticamente em até 2 dias. Só o dono do Fallou tem acesso a esses registros, e eles não contêm mensagem de erro nem dado que identifique você.',
        'Mensagens privadas e publicações do Momento ficam guardadas enquanto sua conta existir, até você apagá-las (no app, em Mensagem, é possível excluir suas conversas) ou excluir a conta nas configurações.',
        'Dados de cadastro e de uso ficam guardados enquanto a conta estiver ativa. Ao excluir a conta, o perfil e os dados associados são apagados dos nossos servidores, conforme a seção 6. Registros de moderação (denúncias, suspensões e banimentos) podem ser mantidos pelo tempo necessário para a segurança do serviço e para cumprir obrigações legais, mesmo após o encerramento da conta, de forma limitada a essa finalidade.',
      ],
    },
    {
      heading: '5. Seus direitos (LGPD)',
      paragraphs: [
        'Você tem direito a: confirmar se tratamos seus dados; acessar os dados que temos sobre você; corrigir dados incompletos ou desatualizados; pedir a anonimização, o bloqueio ou a eliminação de dados desnecessários ou tratados em desconformidade com a lei; pedir a portabilidade dos dados, quando aplicável; saber com quem compartilhamos seus dados; e revogar consentimentos, como o das notificações, que podem ser desligadas nas configurações do app.',
        'Você pode baixar uma cópia dos seus dados a qualquer momento em Configurações → Privacidade e seus dados → "Baixar meus dados". Para exercer os demais direitos, fale com a equipe pelo canal de suporte indicado no aplicativo. Podemos pedir informações para confirmar sua identidade antes de atender, para proteger a sua conta. Você também pode apresentar reclamação à Autoridade Nacional de Proteção de Dados (ANPD).',
      ],
    },
    {
      heading: '6. Exclusão de conta e de dados',
      paragraphs: [
        'Você pode excluir sua conta a qualquer momento, de graça, dentro do aplicativo: aba Eu → engrenagem de configurações → "Excluir minha conta". A exclusão acontece em duas etapas: primeiro você confere o que será apagado e pode baixar uma cópia dos seus dados em arquivo JSON; depois confirma que é você, com a senha da conta ou com um código enviado ao e-mail da conta (contas Google). Sem essa confirmação, nada é apagado. As instruções também ficam na página pública /excluir-conta, acessível sem login.',
        'A exclusão é definitiva e não tem volta: são apagados dos nossos servidores o seu perfil (nome, foto, capas, e-mail, nascimento e presença), a sua sala, mensagens de sala e privadas, publicações, curtidas, comentários e reações do Momento, seguidores e pessoas que você segue, família, presentes, saldo de cristais/ouros, itens da mochila, tarefas, bloqueios, denúncias feitas por você, convites, inscrições de notificação, fotos e áudios que você enviou e o seu login. Suas sessões em outros aparelhos são encerradas e os dados guardados neste aparelho também são apagados. O seu número de conta (UID) é aposentado e nunca será reutilizado por outra pessoa.',
        'O que pode restar, sem identificar você: registros de economia (extrato de cristais/ouros e presentes) e de moderação (denúncias feitas contra a conta, suspensões e banimentos) podem ser mantidos de forma anonimizada — sem nome, e-mail ou UID — pelo tempo necessário para a segurança do serviço e para cumprir obrigações legais. Mensagens e conteúdos que outras pessoas já viram, copiaram ou guardaram fora do aplicativo não podem ser recolhidos, e cópias de segurança dos provedores de infraestrutura são eliminadas no ciclo normal de retenção deles.',
        'Excluir a conta apaga o seu perfil, os dados e o login no Fallou, mas não apaga a sua conta Google. Se entrar de novo com o mesmo Google ou e-mail depois da exclusão, uma conta nova será criada, do zero, sem os dados, itens e saldos da conta excluída.',
        'Você também pode, a qualquer momento, excluir suas conversas privadas no próprio app. Se tiver dificuldade para excluir a conta pelo botão, fale com o suporte pelo canal indicado no aplicativo.',
      ],
    },
    {
      heading: '7. Segurança',
      paragraphs: [
        'Adotamos medidas técnicas e administrativas para proteger os dados, como conexões criptografadas entre o app e os servidores, regras de acesso no banco de dados e limitação do acesso interno ao necessário para operar e moderar o serviço.',
        'Nenhum sistema é totalmente inviolável. Use uma senha forte e exclusiva, não compartilhe seu acesso e desconfie de quem pedir sua senha ou códigos em nome do Fallou — a equipe nunca pede isso.',
      ],
    },
    {
      heading: '8. Menores de idade',
      paragraphs: [
        'O Fallou Chat Voice é destinado exclusivamente a maiores de 18 anos. Menores de 18 anos não podem criar conta nem usar o aplicativo, mesmo com autorização dos pais ou responsáveis. Se identificarmos conta de menor de idade, ela será removida. Pais e responsáveis podem falar com o suporte para pedir informações ou a exclusão de dados de um menor sob sua responsabilidade.',
      ],
    },
    {
      heading: '9. Alterações desta Política',
      paragraphs: [
        'Esta Política pode ser atualizada para refletir mudanças no aplicativo ou na lei. A data da última atualização fica no topo desta tela e mudanças relevantes serão avisadas no aplicativo.',
      ],
    },
    {
      heading: '10. Responsável, encarregado e contato',
      paragraphs: [
        'O controlador dos dados é o responsável pelo Fallou Chat Voice. Os dados de identificação do controlador e o contato do encarregado pelo tratamento de dados pessoais (DPO), quando cadastrados, ficam exibidos em Configurações → Privacidade e seus dados, dentro do aplicativo.',
        'Para exercer os direitos descritos nesta Política, fale com a equipe pelo canal de suporte indicado no aplicativo, informando seu UID. Você também pode apresentar reclamação à Autoridade Nacional de Proteção de Dados (ANPD).',
      ],
    },
  ],
};
