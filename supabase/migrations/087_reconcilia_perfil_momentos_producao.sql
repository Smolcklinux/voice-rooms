-- Fallou — migração 087 (PONTE de reconciliação perfil + Momentos
-- com a produção real; SUPERSEDE a ponte 085)
-- VERSÃO v8 (NÃO publicada, NÃO aplicada): a v7 abortou LIMPA
-- na pré-condição de Realtime — column pr.prexcept does not
-- exist: pg_publication_rel.prexcept só existe no PG19 e a
-- produção (Supabase) é anterior. Hash da v7 conferiu, nada
-- aplicado. A v8 é a v7 + SOMENTE remover o termo
-- "or pr.prexcept" das duas travas de Realtime (pré e pós),
-- mantendo prqual/prattrs (PG15+): em PG<19 não existe
-- publicação FOR ALL TABLES EXCEPT, logo não há tabela
-- excluída a detectar e a semântica fica idêntica. Auditoria
-- de dependências de versão no arquivo inteiro feita na v8.
-- Aprovação da v7 NÃO cobre a v8: antes/depois v8 + aprovação
-- própria antes de publicar/aplicar.
-- VERSÃO v7 (arquivo novo fora do checkout publicado; NÃO
-- publicada, NÃO aplicada): a v6 abortou LIMPA na pré-condição
-- de inventário de funções — 19 RPCs security definer
-- executáveis de painel/convite/baú/loja cujo corpo referencia
-- profiles estavam fora da allowlist (admin_allocate_uid,
-- admin_clear_ban, admin_create_grant,
-- admin_grant_welcome_reward, admin_profile_has_email,
-- admin_remove_user_photos, admin_repair_account_link,
-- admin_search_users, admin_set_ban, claim_welcome_chest,
-- claimable_admin_uid, invite_lookup, invite_my_progress,
-- invite_open_chest, invite_redeem, profile_public_age,
-- promote_user_to_admin_uid, set_admin_panel_revoked,
-- shop_renew_gold). Nada foi aplicado; a rota pg_net conferiu
-- o hash da v6. A v7 é a v6 + SOMENTE: (1) as 19 assinaturas
-- exatas (identity arguments com nomes de parâmetro do repo —
-- migrações <=058 e 083; defaults não entram nos identity
-- arguments) nos inventários pré E pós; (2) trava de destino
-- de execute das 19, pré E pós, abortando se divergir:
-- authenticated em todas, public em nenhuma, anon SÓ em
-- invite_lookup (042: grant anon+authenticated) e
-- profile_public_age (048: revoke public + grant
-- anon+authenticated — a premissa "anon só invite_lookup"
-- NÃO se confirmou no repo; fechar o anon dela seria outra
-- migração, não esta ponte), security definer e exatamente
-- uma assinatura por nome (ausência/overload aborta); (3)
-- trava de CORPO por md5(pg_get_functiondef(oid)) das 19,
-- pré E pós: valores preenchidos da captura somente leitura
-- de 2026-12-19 13:42 UTC (116 funções, 45 definições,
-- revisada: corpos idênticos ao repo normalizados; dono
-- postgres e secdef nas 19). Divergência de md5 ABORTA.
-- DIVERGÊNCIA da captura: invite_my_progress,
-- invite_open_chest e invite_redeem têm execute anon em
-- produção, contra o repo (042/053: só authenticated); os
-- corpos exigem sessão verificada, então anon é inerte,
-- mas a v7 REVOGA anon das três (seção B) e a trava pós
-- exige anon só em invite_lookup/profile_public_age.
-- A trava pré aceita anon presente ou já revogado nas três
-- (reaplicação). Fora isso a 087 não cria nem altera
-- nenhuma das 19: corpos preservados. Aprovação da v6 NÃO cobre a
-- v7: antes/depois v7 + aprovação própria antes de publicar/
-- aplicar. O dump de 2026-12-19 (bloco 02, 57 funções) não
-- capturou as 19 — a query 6 do dump abaixo passa a incluí-las.
-- NÃO APLICADA. Reconciliada localmente ao dump somente leitura de
-- 2026-12-18 18:04–18:14 (lacunas fechadas depois, também somente
-- leitura). NÃO aplicar a 085 antes nem depois da 087. Não aplicar
-- junto com o rollback. Publicação do cliente e aplicação do SQL
-- são passos separados, na mesma sessão e nesta ordem do roteiro,
-- só depois do backup lógico conferido (gate abaixo). Gabriel
-- aprovou dump + backup + publicar a 087 na versão v6 (antes/
-- depois v6); a aprovação da v5 NÃO cobre a v6, a da v4 NÃO
-- cobre a v5, e a da v3 NÃO cobre a v4: o gate de
-- conferência da v3 ficou VERMELHO
-- contra o snapshot real (a v3 abortaria limpa, sem aplicar nada,
-- em três pontos que a v4 reconcilia de forma estreita):
--   * next_user_uid() vigente é INVOKER (a allowlist RPC da v3
--     exigia security definer); a v4 aceita invoker SÓ com o corpo
--     exato nextval('public.user_uid_seq'), substitui pela forma
--     security definer e revoga cliente + sequência. Corpo
--     divergente (invoker ou definer) aborta.
--   * Inventário falou_* do snapshot capturou legadas reais fora
--     da allowlist v3: falou_account_link_state(p_uid bigint,
--     p_lock boolean)->jsonb secdef, falou_frame_allowed(p_uid
--     bigint, p_frame text, p_pet_id text)->boolean secdef,
--     falou_promotion_panel_guard()->trigger invoker (trigger em
--     uid_promotions), falou_session_owner_uid()->bigint secdef,
--     falou_session_uid()->bigint secdef e delete_my_account
--     (p_uid bigint)->boolean secdef. A v4 PRESERVA corpo/trigger
--     de todas, com allowlist exata pré+pós (assinatura, retorno,
--     secdef/invoker e dono conferidos; qualquer variante,
--     overload ou dono divergente aborta; ausência em estado
--     anterior é aceitável)
--     e destino de execute fechado: account_link_state/
--     session_owner_uid/session_uid/promotion_panel_guard sem
--     execute de public/anon/authenticated; frame_allowed sem
--     anon/public e com o execute de authenticated PRESERVADO
--     como está (trigger de mérito invoker pode depender dele:
--     não concede se ausente, não revoga se presente);
--     delete_my_account sem public/anon, com execute de
--     authenticated (o cliente exige data===true).
--   * O clamp vigente falou_clamp_profile referencia NEW.coins
--     (coluna que a produção não tem) e a checagem coins/is_staff
--     da v3 abortaria sem isenção; a v4 isenta SÓ proname exato
--     falou_clamp_profile em trigger de profiles com dono
--     conhecido — cujo corpo a seção D substitui antes de
--     qualquer escrita — e qualquer outro trigger citando
--     coins/is_staff continua abortando.
-- DUMP FRESCO v6 2026-12-19 12:30–12:38 UTC (16 blocos somente
-- leitura; prevalece sobre resumos/fingerprint v5 — a v5
-- abortaria limpa no frame e no corpo do next_user_uid):
--   * Colunas exatas: profiles 51, moments_posts 14 (id, uid,
--     display_name NOT NULL default 'Convidado', avatar_color,
--     avatar_url, body NOT NULL sem default, image_url,
--     created_at, hidden_at, hidden_by, hidden_reason, kind NOT
--     NULL default 'moment', media_type, expires_at),
--     moment_comments 6 (id, post_id, uid, display_name NOT NULL
--     default 'Convidado', body NOT NULL sem default, created_at),
--     moment_likes 4 (id NOT NULL default gen_random_uuid(),
--     post_id, uid, created_at), story_views 3 (post_id, uid,
--     viewed_at NOT NULL default now()), profiles_public 32.
--     As contagens 15/13/6/6 do fingerprint v5 NÃO se confirmaram.
--   * Policies do escopo 13 (comments insert/select, likes
--     delete/insert/select, moments insert/select/update,
--     profiles insert/select/update, story_views insert/select);
--     a seção I dropa TODAS e repõe as canônicas. Grants: tabela
--     162, coluna 1738 (profiles select de coluna em 43/51, sem
--     select de tabela p/ anon/authenticated; story_views sem
--     update/delete de tabela) — revogados coluna a coluna +
--     tabela na seção I, com pós-condição exaustiva.
--   * Funções 57 no escopo do dump; canônicas já vigentes:
--     admin_set_moment_hidden(p_post_id, p_hidden, p_reason
--     default) boolean secdef, delete_own_moment(p_post_id),
--     delete_own_moment_comment(p_comment_id), link_my_auth_id
--     (p_uid), profile_uid_collision(p_uid, p_email) com execute
--     anon+authenticated (a seção F fecha o anon), my_cloud_
--     profile() TABLE de 22 colunas, delete_my_account(p_uid);
--     register_profile AUSENTE e estado 087 ausente.
--   * falou_frame_allowed vigente é (p_uid bigint, p_frame text,
--     p_pet_id text) E (p_uid bigint, p_frame text, p_pet_id
--     text, p_xp bigint), ambas boolean SECURITY DEFINER,
--     search_path=public, dono postgres, execute de public/anon/
--     authenticated FECHADO nas duas. NÃO é o integer da v5: a
--     v6 aceita SÓ essa forma provada (secdef exato) ALÉM das
--     formas anteriores já aceitas na v5 (text 3 args e integer
--     3+4), e qualquer variante (p_xp integer/text, 5 args,
--     invoker na forma text+bigint, retorno/dono divergente)
--     aborta pré e pós. O trigger de mérito invoker
--     falou_protect_merit_columns chama frame 4 args e
--     falou_clean_tags(text[]), ambas sem execute do cliente:
--     update direto de perfil autenticado quebraria com
--     permission denied. A v6 NÃO reabre o oráculo: cria wrapper
--     falou_frame_allowed_self (secdef, só responde do PRÓPRIO
--     UID da sessão), reescreve SÓ trigger invoker de profiles
--     que chama frame_allowed para o wrapper, concede
--     clean_tags (pura) só a authenticated e revoga frame de
--     public/anon/authenticated em TODAS as assinaturas.
--     Chamador de frame fora disso aborta na pré-condição.
--   * next_user_uid() INVOKER, execute aberto anon/authenticated/
--     public, corpo exato select nextval('user_uid_seq') SEM
--     qualificar public. — a v6 aceita esse corpo exato além do
--     qualificado da v5, substitui pela forma secdef qualificada
--     e revoga cliente + sequência. Corpo divergente aborta.
--   * Triggers 14: moment_comments falou_protect_moment_comment
--     (SEM sufixo _insert, BEFORE INSERT), moments photo_
--     snapshot_guard/protect_moment_insert/protect_moment_post,
--     profiles 8 (clamp citando NEW.coins, owner_no_ban, photo_
--     removal, merit, owner_profile, panel_revocation, identity,
--     staff_columns), uid_promotions 2. Realtime 13 tabelas COM
--     profiles (51 colunas no attnames), moments_posts e
--     moment_comments, SEM moment_likes/story_views — a 087 tira
--     profiles e mantém/devolve moments/comments. Sequência
--     user_uid_seq 100000 is_called, ACL anon/authenticated rwU.
--     Contagens profiles 1 (UID 1), moments/comments/likes/views
--     0, duplicados 0, Auth 4 confirmados.
--   * Grants de leitura/escrita de likes/story_views viram de
--     COLUNA na v6 (select/insert só colunas conhecidas; delete
--     de likes segue de tabela, sem coluna): tabela fora do
--     Realtime, cliente já seleciona explícito. moments/comments
--     mantêm select de tabela (Realtime postgres_changes) com
--     inventário de colunas fail-closed e cliente com select
--     explícito de comentários.
-- FINGERPRINT FRESCO 2026-12-19 08:43–08:56 (v5, histórico; a v4 abortaria
-- limpa na pré-condição legada e no inventário de funções): a
-- produção mudou de novo depois do snapshot v4 —
--   * falou_frame_allowed vigente é (p_uid bigint, p_frame text,
--     p_level integer)->boolean delegando, com overload (p_uid
--     bigint, p_frame text, p_level integer, p_xp integer). A v5
--     aceita EXATAMENTE essas duas assinaturas ALÉM da antiga
--     (bigint,text,text) secdef, retorno boolean e dono
--     postgres/supabase_admin conferidos. O secdef/invoker das
--     duas novas NÃO foi fornecido pelo fingerprint: a v5 aceita
--     secdef OU invoker SÓ nelas, porque o risco do oráculo é o
--     execute (fechado na seção F: anon/public fora, authenticated
--     efetivo preservado como na forma antiga, pois trigger de
--     mérito invoker pode depender dele) e não quem é o dono do
--     corpo — assinatura, retorno e dono continuam exatos, e
--     qualquer outra variante (5 args, tipo errado, retorno
--     errado, dono divergente) aborta pré e pós.
--   * Colunas: moments_posts 15 (antes 14), moment_comments 13
--     (antes 6), moment_likes 6 (antes 4), story_views 6 (antes
--     3) — NOMES/TIPOS das extras NÃO fornecidos, e nenhuma
--     migração local (002/017/020/059/060–079) soma essas
--     contagens. A v5 NÃO aceita cegamente: inventário de
--     colunas das 4 tabelas na seção A aborta listando nome/tipo
--     de qualquer coluna fora do conjunto conhecido (o que a
--     seção B cria/referencia + snapshot v4 + id/reaction de
--     likes e viewed_at de story_views das migrações locais),
--     porque a seção I concede select de TABELA a authenticated
--     em moments/comments/likes/views — coluna desconhecida
--     viraria leitura de cliente sem ninguém ter avaliado o
--     conteúdo. Gate: sem os nomes/tipos (e NOT NULL/default)
--     das extras no dump revisado, a v5 aborta por desenho e
--     NADA é aplicado; com os nomes, reconciliar no papel.
--   * Execute aberto (anon+authenticated) em link_my_auth_id,
--     delete_my_account, falou_account_link_state, frame 3+4
--     args, falou_session_owner_uid, falou_session_uid e
--     next_user_uid; policies do escopo 15 (antes 13); Realtime
--     com moment_comments/moment_likes/moments_posts e sem
--     profiles; sequência com USAGE/SELECT/UPDATE para
--     anon+authenticated. Tudo isso a v4 já fechava (policies
--     dropadas dinamicamente, grants de coluna revogados coluna
--     a coluna, Realtime drop-if-exists + re-add moments/
--     comments, revoke all na sequência, destino de execute na
--     seção F) — a v5 estende o destino ao frame integer e a
--     pós-condição confere também link (só authenticated), next
--     (sem public) e sequência (sem anon/authenticated/public
--     em usage/select/update). Iguais ao snapshot v4: profiles=1
--     (UID 1), posts/comments/likes/views=0, sequência 100000
--     chamada, register_profile ausente, link boolean secdef,
--     clamp NEW.coins em profiles, next_user_uid invoker de
--     corpo exato, promotion guard em uid_promotions, 087
--     ausente.
-- BACKUP: o backup verde anterior à v4 NÃO cobre mais o estado
-- vigente (frame, colunas, policies, Realtime e execute mudaram
-- depois dele): gerar backup lógico novo, cifrado, com manifesto
-- e restore testado, sobre o dump fresco v6, antes da janela
-- (gate abaixo; nenhum dado, hash de conteúdo ou passphrase
-- neste arquivo/repo). Gabriel aprovou dump + backup + publicar
-- a v6; backup verde continua gate bloqueante antes de aplicar.
--
-- ESTADO REAL CONFERIDO (18:04–18:14; se mudar, o dump revisado
-- abaixo tem de mostrar e as pré-condições abortam o desconhecido):
--   * profiles: 51 colunas, presença em last_seen_at (sem last_seen
--     garantido), SEM coins/avatar/is_staff. Só 1 perfil (UID 1),
--     duplicados 0. Policies: insert/select true (brecha), update
--     para auth_id null ou próprio. Grants de coluna amplos (ver
--     abaixo), inclusive escrita; truncate aberto no grant amplo.
--   * moments_posts: 14 colunas no snapshot v4 (15 no fingerprint
--     fresco v5, extra sem nome/tipo — inventário da seção A
--     aborta até o dump nomear), body/image_url + snapshot do
--     autor, kind 'moment'/'story', SEM media/caption no v4.
--     Posts 0. Policies: insert de não vinculado ou dono, select
--     true, update/delete do dono (brecha: autor não provado e
--     leitura/escrita largas).
--   * moment_comments (6 colunas no v4, 13 no fresco),
--     moment_likes (4 no v4, 6 no fresco) e story_views (3 no
--     v4, 6 no fresco) existem com policies antigas — extras sem
--     nome/tipo abortam no inventário de colunas (v5).
--     my_cloud_profile() existe
--     como função 0-arg ampla (não é relação; confirmar no dump
--     revisado — se virar view/tabela, a 087 aborta).
--   * Assinaturas legadas REAIS que a 087 anterior recusava na
--     pré-condição (abortaria limpa, sem aplicar nada):
--     profile_uid_collision(p_uid bigint) returns boolean,
--     admin_set_moment_hidden(p_moment_id uuid, p_hidden boolean,
--     p_reason text) e delete_own_moment(p_moment_id uuid), contra
--     as canônicas (p_uid,p_email), (p_post_id,p_hidden,p_reason)
--     e (p_post_id). delete_own_moment_comment(p_comment_id uuid)
--     é a forma a confirmar. A 087 aceita EXATAMENTE legada
--     conhecida ou canônica (retorno boolean, security definer e
--     dono postgres/supabase_admin conferidos), DROP explícito da
--     legada antes de criar a canônica e pós-condição de função
--     única sem overload/oráculo. Qualquer outra assinatura aborta.
--   * Grants de coluna (snapshot v4): total 858, nenhum para
--     public. comments anon/authenticated nas 6 colunas
--     (insert/references/select/update); likes nas 4; moments
--     nas 14; profiles insert/
--     references/update nas 51 e select em 43; profiles_public
--     existe com 32 colunas e grants insert/references/select/
--     update para anon/authenticated (view gravável = brecha a
--     reconciliar explicitamente: definição/dependentes no dump e
--     no backup, grants revogados e view recriada só leitura
--     authenticated); story_views insert/references/select nas 3,
--     sem update. A 087 revoga privilégio de coluna coluna a
--     coluna nas 5 tabelas + profiles_public antes dos grants
--     canônicos e confere ACL exaustiva no fim.
--   * Realtime (supabase_realtime) no snapshot v4: admin_grants,
--     direct_messages, messages, moment_comments, moments_posts,
--     pet_battles, pet_gifts, pet_trades, profile_visits, profiles,
--     room_members, rooms, story_views, sem moment_likes. No
--     fingerprint fresco v5: moment_comments, moment_likes e
--     moments_posts dentro, profiles fora. Nos dois estados a
--     087 tira profiles, story_views e moment_likes (drop se
--     existir), mantém/devolve
--     moments_posts e moment_comments, não coloca moment_likes e
--     NÃO mexe nas demais tabelas fora do escopo. Pós-condição:
--     conjunto exato no escopo {moments_posts, moment_comments};
--     puballtables, filtro de linha/colunas da publication,
--     outra publication sobre o escopo e replica identity 'full'
--     (ou 'nothing' em moments/comments) abortam.
--   * Sequência: user_uid_seq é a única sequência public,
--     start 100000, incremento 1, last_value=100000, is_called=true
--     — o 100000 do Lago já foi chamado, o próximo é 100001. A 087
--     nunca rebobina nem chama nextval para conferir; Lago (Auth
--     anterior ao applied_at da ponte, UID livre) preserva 100000,
--     conta nova pós-087 aloca da sequência (100001+).
--   * Plano Free sem backup/PITR do provedor: NÃO existe rede de
--     segurança automática. O backup lógico abaixo é gate
--     bloqueante, não recomendação.
--
-- INVENTÁRIO FAIL-CLOSED (pré e pós-condição; v5 soma o de
-- colunas das 4 tabelas de Momentos): helper falou_* que
-- toca o escopo, RPC conhecida, função security definer executável
-- por anon/authenticated/public cujo corpo referencia profiles/
-- moments_posts/moment_comments/moment_likes/story_views/
-- profiles_public, view/materialized view sobre o escopo e trigger
-- sobre o escopo fora da allowlist conhecida ABORTAM a 087 inteira
-- (nada aplicado) para reconciliar no papel a partir do dump
-- revisado — sem inventar estado desconhecido. Dependente de
-- função/view que a 087 dropa também aborta antes do drop.
-- Trigger legado cujo corpo a 087 substitui (clamp de profiles,
-- protect_moment_*, photo_snapshot_guard) tem o trigger DROPADO
-- explicitamente: só o trigger canônico executa, sem duplicar.
--
-- O que a 087 faz (transação única, aditivo, sem apagar dado):
--   1. Colunas aditivas/aliases sincronizados (last_seen ao lado de
--      last_seen_at; media_url/caption/media ao lado de body/
--      image_url/media_type; registration_complete + marcador
--      privado registration_completed_at; estado privado
--      falou_bridge_087_state.applied_at preservado em
--      reaplicação/rollback) e checks que aceitam os dois formatos
--      (gender capitalizado/minúsculo normalizado no clamp com
--      ordem segura: check largo entra antes do backfill; kind
--      momento/moment/story). Valor fora do núcleo conhecido
--      aborta na pré-condição com contagem, antes de qualquer check.
--   2. register_profile(13 parâmetros do cliente + p_requested_uid
--      default null): sessão Auth com e-mail real, Lago preserva
--      100000 nas condições acima, UID 1 só dono confirmado, staff
--      novo/impostor impossível, staff existente próprio confirmado
--      completa idempotente, não confirmado só regra estreita
--      recente comum, nascimento congela ao completar, foto
--      estrita. link_my_auth_id(boolean) sem retorno cego e sem
--      soltar holder de equipe. RPCs de perfil próprio/painel/ban/
--      XP/sala sem select direto em coluna sensível.
--   3. Momentos: guard único insert/update (snapshot do servidor,
--      story só foto com prazo da intenção, media_type coerente
--      com a URL, hidden só autor/staff na hierarquia, UID 1
--      imune), RPCs moment_authors/delete_own_moment/
--      admin_set_moment_hidden/delete_own_moment_comment nas
--      assinaturas canônicas, comments/likes/story_views
--      reconciliados sem apagar linha.
--   4. Policies/grants fecham a brecha (profiles select só coluna
--      segura, anon só mínimo de perfil completo, insert/delete/
--      truncate revogados; moments insert só autor vinculado
--      completo ou staff verificada, sem update/delete direto;
--      profiles_public só select authenticated). Realtime como
--      acima. Pós-condições abortam tudo se brecha, overload,
--      grant, policy true, view gravável ou realtime divergir.
-- CADEIA 061–079 PÓS-087: BLOQUEADA/HISTÓRICA até reescrita
-- reconciliada (a 061 criaria overload de register_profile).
-- ORDEM DAS PONTES: 087 primeiro, 086 depois em janela separada
-- com aprovação própria; a 086 não regride vínculo/grants da 087.
--
-- ============ GATE DE BACKUP LÓGICO (BLOQUEANTE, sem Pro) ======
-- Sem backup lógico conferido, a 087 NÃO roda — nem com aprovação
-- genérica anterior. O operador (Gabriel/mini pudim no terminal do
-- operador, nunca colando segredo em chat/repo) gera UM dos dois:
--   (a) pg_dump / supabase db dump do schema public (+ auth só
--       metadado de contagem, sem senha) com a connection string do
--       painel guardada fora do repo; ou
--   (b) chunks JSON exportados por query somente leitura, com hash
--       por chunk, cobrindo o mesmo conteúdo.
-- Conteúdo mínimo: definições de tabelas/views/funções/triggers/
-- policies/grants (tabela, coluna e ACL)/índices/constraints/
-- sequências (last_value/is_called), publication completa do
-- Realtime + replica identity de cada tabela publicada, contagens
-- e os dados mínimos das 5 tabelas do escopo + profiles_public
-- (definição e dependentes) para restaurar o estado pré-087.
-- Arquivo FORA do repositório, diretório 700 e arquivo 600, cifrado
-- (ex.: age/gpg) com chave fora do repo; manifesto com hash
-- SHA-256, data/hora, contagens e lista de objetos SEM dado
-- sensível (sem e-mail, nascimento, token ou connection string).
-- Restore TESTADO em Postgres/PGlite local descartável antes da
-- janela: subir o dump, conferir contagens/hashes do manifesto e
-- que profiles/moments/policies/grants voltam ao estado capturado.
-- Limites honestos: backup lógico NÃO restaura auth.users/senhas/
-- sessões/OAuth, mídia do Cloudinary, config do projeto, roles/
-- senhas do banco nem PITR; conta Auth criada depois do backup
-- pode precisar recadastro/vínculo manual. Se o restore de teste
-- falhar, parar: sem backup válido não há aplicação.
--
-- ============ DUMP READ-ONLY REVISADO (rodar ANTES, colar o
-- resultado na conferência; nenhuma query abaixo escreve) =======
-- -- 1. Colunas/tipos/defaults do escopo + profiles_public:
-- select table_name, ordinal_position, column_name, data_type,
--        udt_name, is_nullable, column_default
--   from information_schema.columns
--  where table_schema='public'
--    and table_name in ('profiles','moments_posts','moment_comments',
--                       'moment_likes','story_views','profiles_public')
--  order by table_name, ordinal_position;
-- -- 2. Natureza das relações (my_cloud_profile tem de ser função,
-- --    profiles_public tem de ser view 'v'):
-- select c.relname, c.relkind, c.relreplident,
--        pg_get_userbyid(c.relowner) as dono, c.relacl
--   from pg_class c join pg_namespace n on n.oid=c.relnamespace
--  where n.nspname='public'
--    and c.relname in ('profiles','moments_posts','moment_comments',
--      'moment_likes','story_views','profiles_public',
--      'my_cloud_profile','falou_bridge_087_state','user_uid_seq')
--  order by 1;
-- -- 3. Constraints e índices do escopo:
-- select conrelid::regclass as tabela, conname, contype,
--        pg_get_constraintdef(oid) as definicao
--   from pg_constraint
--  where connamespace='public'::regnamespace
--    and conrelid::regclass::text in
--        ('profiles','moments_posts','moment_comments',
--         'moment_likes','story_views')
--  order by 1,3,2;
-- select tablename, indexname, indexdef from pg_indexes
--  where schemaname='public'
--    and tablename in ('profiles','moments_posts','moment_comments',
--                      'moment_likes','story_views')
--  order by 1,2;
-- -- 4. Policies, grants de tabela e de coluna (contagem + detalhe):
-- select tablename, policyname, cmd, roles, qual, with_check
--   from pg_policies where schemaname='public'
--    and tablename in ('profiles','moments_posts','moment_comments',
--                      'moment_likes','story_views')
--  order by 1,3,2;
-- select table_name, grantee, privilege_type, is_grantable
--   from information_schema.role_table_grants
--  where table_schema='public'
--    and table_name in ('profiles','moments_posts','moment_comments',
--                       'moment_likes','story_views','profiles_public')
--  order by 1,2,3;
-- select count(*) as grants_coluna_total from
--   information_schema.column_privileges
--  where table_schema='public'
--    and table_name in ('profiles','moments_posts','moment_comments',
--                       'moment_likes','story_views','profiles_public');
-- select table_name, grantee, privilege_type, count(*) as colunas
--   from information_schema.column_privileges
--  where table_schema='public'
--    and table_name in ('profiles','moments_posts','moment_comments',
--                       'moment_likes','story_views','profiles_public')
--  group by 1,2,3 order by 1,2,3;
-- select table_name, column_name, grantee, privilege_type
--   from information_schema.column_privileges
--  where table_schema='public'
--    and table_name in ('profiles','moments_posts','moment_comments',
--                       'moment_likes','story_views','profiles_public')
--  order by 1,2,3,4;
-- -- 5. Triggers do escopo + função de cada um:
-- select c.relname as tabela, t.tgname, p.proname as funcao,
--        pg_get_triggerdef(t.oid) as trigger_def
--   from pg_trigger t
--   join pg_class c on c.oid=t.tgrelid
--   join pg_proc p on p.oid=t.tgfoid
--  where not t.tgisinternal
--    and c.relname in ('profiles','moments_posts','moment_comments',
--                      'moment_likes','story_views','profile_visits')
--  order by 1,2;
-- -- 6. Inventário de funções: conhecidas, falou_*, security
-- --    definer executáveis que tocam o escopo (nome, assinatura
-- --    exata com nomes de parâmetro, retorno, secdef, dono,
-- --    executável por anon/authenticated):
-- select p.proname,
--        pg_get_function_identity_arguments(p.oid) as args,
--        pg_get_function_result(p.oid) as retorno, p.prosecdef,
--        pg_get_userbyid(p.proowner) as dono,
--        has_function_privilege('anon', p.oid, 'execute') as anon_exec,
--        has_function_privilege('authenticated', p.oid, 'execute')
--          as auth_exec
--   from pg_proc p join pg_namespace n on n.oid=p.pronamespace
--  where n.nspname='public'
--    and (p.proname like 'falou\_%'
--      or p.proname in ('admin_allocate_uid','admin_clear_ban',
--        'admin_create_grant','admin_grant_welcome_reward',
--        'admin_profile_has_email','admin_remove_user_photos',
--        'admin_repair_account_link','admin_search_users',
--        'admin_set_ban','claim_welcome_chest',
--        'claimable_admin_uid','invite_lookup',
--        'invite_my_progress','invite_open_chest',
--        'invite_redeem','profile_public_age',
--        'promote_user_to_admin_uid','set_admin_panel_revoked',
--        'shop_renew_gold','register_profile','link_my_auth_id',
--        'next_user_uid','profile_uid_collision',
--        'profile_by_session_email','my_cloud_profile',
--        'moment_authors','delete_own_moment',
--        'admin_set_moment_hidden','delete_own_moment_comment',
--        'panel_profile_details','my_ban_status','sync_my_xp',
--        'bind_my_room_code','delete_my_account')
--      or (p.prosecdef
--        and (has_function_privilege('anon', p.oid, 'execute')
--          or has_function_privilege('authenticated', p.oid, 'execute'))
--        and coalesce(p.prosrc, '') ~
--          '\m(profiles|moments_posts|moment_comments|moment_likes|story_views|profiles_public)\M'))
--  order by 1,2;
-- -- 7. Views/materialized views do public + definição da
-- --    profiles_public e dependentes dela e das funções dropadas:
-- select viewname, definition from pg_views
--  where schemaname='public' order by 1;
-- select matviewname, definition from pg_matviews
--  where schemaname='public' order by 1;
-- select pg_get_viewdef('public.profiles_public'::regclass, true)
--   as profiles_public_def;
-- select pg_describe_object(d.classid, d.objid, d.objsubid)
--          as dependente,
--        pg_describe_object(d.refclassid, d.refobjid, d.refobjsubid)
--          as depende_de
--   from pg_depend d
--  where d.refobjid in (
--      select oid from pg_class
--       where relnamespace='public'::regnamespace
--         and relname='profiles_public')
--     or d.refobjid in (
--      select p.oid from pg_proc p
--       join pg_namespace n on n.oid=p.pronamespace
--       where n.nspname='public' and p.proname in
--         ('profile_uid_collision','profile_by_session_email',
--          'my_cloud_profile','panel_profile_details','my_ban_status',
--          'sync_my_xp','bind_my_room_code','moment_authors',
--          'admin_set_moment_hidden','delete_own_moment'))
--  order by 2,1;
-- -- 8. Sequência (NUNCA nextval para conferir: queimaria o
-- --    próximo UID e mudaria o estado que se quer medir):
-- select schemaname, sequencename, data_type, start_value,
--        increment_by, last_value
--   from pg_sequences where schemaname='public' order by 2;
-- select last_value, is_called from public.user_uid_seq;
-- -- 9. Contagens, duplicados e valores do núcleo (sem e-mail):
-- select count(*) as perfis,
--        count(*) filter (where uid=1) as uid1,
--        count(*) filter (where uid between 2 and 50) as staff,
--        count(*) filter (where uid between 51 and 99999) as faixa_morta,
--        count(*) filter (where uid>=100000) as comuns,
--        count(*) filter (where auth_id is null) as sem_vinculo
--   from public.profiles;
-- select count(*) as posts,
--        count(*) filter (where kind='story') as stories
--   from public.moments_posts;
-- select gender, count(*) from public.profiles group by 1 order by 1;
-- select kind, count(*) from public.moments_posts group by 1 order by 1;
-- select count(*) as auth_id_duplicado from (
--   select auth_id from public.profiles where auth_id is not null
--    group by auth_id having count(*)>1) d;
-- select count(*) as email_duplicado from (
--   select lower(btrim(email)) from public.profiles
--    where email is not null and btrim(email)<>''
--    group by 1 having count(*)>1) d;
-- select count(*) as uid_duplicado from (
--   select uid from public.profiles group by uid having count(*)>1) d;
-- -- 10. Realtime completo + replica identity:
-- select pubname, puballtables, pubinsert, pubupdate, pubdelete,
--        pubtruncate from pg_publication order by 1;
-- select pubname, schemaname, tablename from pg_publication_tables
--  order by 1,2,3;
-- select c.relname, c.relreplident
--   from pg_class c join pg_namespace n on n.oid=c.relnamespace
--  where n.nspname='public'
--    and c.relname in ('profiles','moments_posts','moment_comments',
--                      'moment_likes','story_views')
--  order by 1;
-- Se o dump revisado divergir do estado acima (assinatura fora das
-- legadas/canônicas, inventário desconhecido, duplicado, tipo ou
-- valor fora do núcleo, my_cloud_profile como relação,
-- profiles_public que não é view, replica identity insegura), a
-- 087 ABORTA inteira: parar, reconciliar no papel e só então rodar.
--
-- ============ SEQUÊNCIA (mesma sessão, nesta ordem) ============
--   1. Dump read-only revisado acima conferido contra o estado
--      real + backup lógico gerado, cifrado, manifesto com hash e
--      restore testado local (gate bloqueante acima; o backup
--      verde anterior à v4 NÃO cobre o dump fresco v6 de
--      2026-12-19 12:30–12:38 UTC — gerar novo sobre o estado
--      vigente provado nos 16 blocos).
--   2. Gabriel aprovou dump + backup + publicar a 087 v6
--      (antes/depois v6: frame text+bigint secdef execute
--      fechado com mérito preservado via wrapper self-only,
--      next_user_uid invoker de corpo não qualificado, colunas
--      14/6/4/3 exatas, policies 13, grants 1738/162, Realtime
--      com profiles e sem likes/views; aprovação da v5 não
--      cobre a v6).
--   3. Cliente compatível publicado antes ou logo depois, na mesma
--      sessão (variantes real primeiro body/image_url/last_seen_at
--      sem quebrar media/caption/last_seen; hide/delete tentam
--      p_post_id e só em PGRST202 caem para p_moment_id da MESMA
--      função; profile_uid_collision só na forma canônica — sem
--      oráculo legado nem select de e-mail; UID alocado validado
--      staff ou >=100000). Cliente novo sem a 087 falha fechado e
--      guarda pendente; 087 sem cliente compatível não entra.
--   4. Aplicar a 087 inteira, uma vez, no SQL Editor. Erro = nada
--      ficou aplicado (transação); corrigir a causa, não pular.
--   5. Lago reabre o app e completa o cadastro: nasce UID 100000
--      (se livre), vinculado, pendentes reenviam 1 cópia só dentro
--      do prazo do story. Conta nova comum nasce 100001+.
--   6. Gabriel (UID 1, Google confirmado) reabre: perfil continua
--      UID 1, painel abre, Momento/story do Lago aparece; conta
--      comum de teste confere o mesmo e NÃO lê e-mail/nascimento
--      de ninguém, não escreve como outro UID, não oculta/apaga
--      Momento alheio e story_views/profiles não chegam por
--      Realtime (moments/comments chegam).
--   7. NÃO aplicar 085 depois. Cadeia 061–079 pós-087 BLOQUEADA.
--      Ponte 086 só depois, em janela separada e aprovação própria.
--
-- Riscos/limites honestos:
--   * Fechar insert/select/update direto quebra cliente velho que
--     dependia da brecha: recusa visível, pendente no aparelho.
--   * Sem backup lógico válido não há volta ao estado anterior; o
--     rollback da 087 é contenção fail-closed (register/link
--     recusam, policies/grants/guards fechados ficam, nada é
--     apagado, brecha NÃO reabre), não restauração do antes.
--   * Staff 2–50 sem e-mail confirmado igual ao do perfil perde
--     ação verificada até vincular; UID 1 não. Conta não confirmada
--     fora da regra estreita não cadastra nem vincula.
--   * Aliases (media_url/caption/media, last_seen) ficam
--     sincronizados; apagar alias é migração futura, não esta.
--
-- Verificação pós-aplicação (somente leitura + fumaça no app):
-- select public.falou_valid_uid(99999) as abaixo,      -- false
--        public.falou_valid_uid(100000) as lago,       -- true
--        public.falou_valid_uid(1) as dono;            -- true
-- select proname, pg_get_function_identity_arguments(oid) as args,
--        pg_get_function_result(oid) as retorno, prosecdef
--   from pg_proc where pronamespace='public'::regnamespace
--    and proname in ('register_profile','link_my_auth_id',
--      'profile_uid_collision','admin_set_moment_hidden',
--      'delete_own_moment','delete_own_moment_comment',
--      'my_cloud_profile','next_user_uid')
--  order by 1,2;
--   -> uma linha por nome, assinaturas canônicas, sem overload.
-- select last_value, is_called from public.user_uid_seq;
-- select schemaname, tablename from pg_publication_tables
--  where pubname='supabase_realtime' order by 1,2;
--   -> profiles/story_views/moment_likes fora; moments_posts e
--      moment_comments dentro; demais tabelas como estavam.

begin;

-- Falha fechado em vez de travar a produção esperando lock.
set local lock_timeout = '15s';
set local statement_timeout = '180s';

-- ============ A. Pré-condições: estado conhecido ou aborta ============
-- Colunas nucleares primeiro: sem elas nem a conferência roda.
do $$
begin
  if (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'profiles'
         and column_name in ('uid', 'email', 'auth_id')) <> 3
     or (select count(*) from information_schema.columns
          where table_schema = 'public'
            and table_name = 'moments_posts'
            and column_name in ('id', 'uid')) <> 2 then
    raise exception '087 exige profiles(uid,email,auth_id) e moments_posts(id,uid): schema incompatível.';
  end if;
end;
$$;

do $$
declare
  v_reg_args text;
  v_n integer;
  v_bad text;
begin
  if to_regclass('public.profiles') is null
     or to_regclass('public.moments_posts') is null then
    raise exception '087 exige public.profiles e public.moments_posts.';
  end if;
  if to_regclass('auth.users') is null then
    raise exception '087 exige auth.users (sessão Auth real).';
  end if;

  -- register_profile: ausente (produção relatada) ou já a da 087
  -- (reaplicação idempotente). Qualquer outro formato — inclusive
  -- os 13 parâmetros da cadeia 061 — é divergência: aborta, porque
  -- criar overload deixaria a chamada do cliente ambígua.
  select string_agg(pg_get_function_identity_arguments(p.oid), ' | ')
    into v_reg_args
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'register_profile';
  if v_reg_args is not null
     and v_reg_args <> 'p_display_name text, p_birth_date date, '
       || 'p_gender text, p_country text, p_avatar_url text, '
       || 'p_pet_id text, p_bio text, p_terms_version text, '
       || 'p_interests text[], p_language text, p_vibe text, '
       || 'p_avatar_color text, p_hide_age boolean, '
       || 'p_requested_uid bigint' then
    raise exception
      'register_profile divergente da 087 (%): cadeia/schema incompatível, parar e reconciliar.', v_reg_args;
  end if;

  -- Cadeia 061 começada sem a register da 087: não sobrescrever.
  if v_reg_args is null
     and (to_regprocedure('public.falou_is_complete(bigint)') is not null
          or to_regclass('public.retired_uids') is not null) then
    raise exception
      'Cadeia 061 parece começada (falou_is_complete/retired_uids sem register_profile da 087): seguir a cadeia reconciliada, não a ponte.';
  end if;

  -- link_my_auth_id: só (bigint) e/ou o overload legado de 13
  -- parâmetros (que a 087 apaga), sempre boolean/security definer
  -- de dono conhecido. Outro formato aborta.
  select count(*) into v_n
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'link_my_auth_id'
     and (pg_get_function_result(p.oid) <> 'boolean'
       or not p.prosecdef
       or pg_get_userbyid(p.proowner)
          not in ('postgres', 'supabase_admin')
       or (pg_get_function_identity_arguments(p.oid) <> 'p_uid bigint'
           and p.pronargs <> 13));
  if v_n > 0 then
    raise exception 'link_my_auth_id com assinatura divergente da 087.';
  end if;
  -- register_profile existente (reaplicação): retorno/secdef/dono
  -- canônicos, senão o create or replace mascararia divergência.
  select count(*) into v_n
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'register_profile'
     and (pg_get_function_result(p.oid)
          <> 'TABLE(uid bigint, complete boolean, missing text[])'
       or not p.prosecdef
       or pg_get_userbyid(p.proowner)
          not in ('postgres', 'supabase_admin'));
  if v_n > 0 then
    raise exception 'register_profile divergente da 087 (retorno/secdef/dono).';
  end if;

  -- RPCs que a 087 (re)cria: aceita EXATAMENTE a assinatura
  -- legada conhecida do dump real ou a canônica, conferindo
  -- retorno (boolean nas legadas de Momentos/colisão), security
  -- definer e dono postgres/supabase_admin. Qualquer outra
  -- assinatura/retorno/dono aborta em vez de conviver como
  -- overload ambíguo/oráculo para o PostgREST. As legadas são
  -- DROPadas explicitamente nas seções F/H antes da canônica.
  select string_agg(p.proname || '('
           || pg_get_function_identity_arguments(p.oid) || ') -> '
           || pg_get_function_result(p.oid), ', ')
    into v_bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname in ('moment_authors', 'delete_own_moment',
       'delete_own_moment_comment', 'admin_set_moment_hidden',
       'profile_uid_collision', 'panel_profile_details',
       'sync_my_xp', 'bind_my_room_code', 'profile_by_session_email',
       'my_cloud_profile', 'my_ban_status', 'next_user_uid')
     and not exists (
       select 1 from (values
         ('moment_authors', 'p_post_ids uuid[]', null),
         ('delete_own_moment', 'p_post_id uuid', 'boolean'),
         ('delete_own_moment', 'p_moment_id uuid', 'boolean'),
         ('delete_own_moment_comment', 'p_comment_id uuid', 'boolean'),
         ('admin_set_moment_hidden',
          'p_post_id uuid, p_hidden boolean, p_reason text', 'boolean'),
         ('admin_set_moment_hidden',
          'p_moment_id uuid, p_hidden boolean, p_reason text', 'boolean'),
         ('profile_uid_collision', 'p_uid bigint, p_email text',
          'boolean'),
         ('profile_uid_collision', 'p_uid bigint', 'boolean'),
         ('panel_profile_details', 'p_uids bigint[]', null),
         ('sync_my_xp', 'p_xp integer', null),
         ('bind_my_room_code', 'p_room_code text', 'text'),
         ('profile_by_session_email', '', null),
         ('my_cloud_profile', '', null),
         ('my_ban_status', '', null),
         ('next_user_uid', '', 'bigint')
       ) as ok(nome, args, retorno)
       where ok.nome = p.proname
         and ok.args = pg_get_function_identity_arguments(p.oid)
         and (ok.retorno is null
              or ok.retorno = pg_get_function_result(p.oid))
         and pg_get_userbyid(p.proowner)
             in ('postgres', 'supabase_admin')
         and (p.prosecdef
           -- v4/v6: next_user_uid invoker (v6: corpo não qualificado);
           -- aceito SÓ com corpo exato (a seção F substitui pela
           -- forma security definer e revoga cliente/sequência).
           -- Corpo divergente aborta invoker ou definer.
           or p.proname = 'next_user_uid')
         and (p.proname <> 'next_user_uid'
           or (exists (select 1 from pg_language l
                        where l.oid = p.prolang
                          and l.lanname = 'sql')
               and rtrim(btrim(regexp_replace(
                     lower(coalesce(p.prosrc, '')),
                     '\s+', ' ', 'g')), ';')
                   in ('select nextval(''public.user_uid_seq'')',
                       -- v6 dump fresco: corpo exato SEM qualificar
                       'select nextval(''user_uid_seq'')'))));
  if v_bad is not null then
    raise exception 'RPC divergente da 087: %', v_bad;
  end if;

  -- Legadas do snapshot real (v4) + frame integer do fingerprint
  -- v5 + frame text+bigint do dump fresco v6: PRESERVADAS
  -- (corpo/trigger), aceitas SÓ na forma exata abaixo —
  -- assinatura com nomes, retorno, secdef/invoker e dono
  -- postgres/supabase_admin. Exceção estreita v5: nas duas
  -- assinaturas integer do frame (secdef null na lista) o
  -- fingerprint não forneceu secdef/invoker, então aceita os
  -- dois. A forma v6 (p_pet_id text, p_xp bigint) é secdef
  -- EXATO do dump (invoker nela aborta). Execute fechado na
  -- seção F para public/anon/authenticated em TODAS (mérito
  -- preservado via wrapper self-only). Qualquer outra
  -- variante/overload (frame de 5 args, tipo errado) aborta;
  -- ausência em estado anterior é aceitável. Pós repete a forma.
  select string_agg(p.proname || '('
           || pg_get_function_identity_arguments(p.oid) || ') -> '
           || pg_get_function_result(p.oid)
           || case when p.prosecdef then ' secdef' else ' invoker' end,
           ', ')
    into v_bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname in ('falou_account_link_state',
       'falou_frame_allowed', 'falou_promotion_panel_guard',
       'falou_session_owner_uid', 'falou_session_uid',
       'delete_my_account')
     and not exists (
       select 1 from (values
         ('falou_account_link_state',
          'p_uid bigint, p_lock boolean', 'jsonb', true),
         ('falou_frame_allowed',
          'p_uid bigint, p_frame text, p_pet_id text',
          'boolean', true),
         ('falou_frame_allowed',
          'p_uid bigint, p_frame text, p_pet_id text, '
          || 'p_xp bigint', 'boolean', true),
         ('falou_frame_allowed',
          'p_uid bigint, p_frame text, p_level integer',
          'boolean', null),
         ('falou_frame_allowed',
          'p_uid bigint, p_frame text, p_level integer, '
          || 'p_xp integer', 'boolean', null),
         ('falou_promotion_panel_guard', '', 'trigger', false),
         ('falou_session_owner_uid', '', 'bigint', true),
         ('falou_session_uid', '', 'bigint', true),
         ('delete_my_account', 'p_uid bigint', 'boolean', true)
       ) as ok(nome, args, retorno, secdef)
       where ok.nome = p.proname
         and ok.args = pg_get_function_identity_arguments(p.oid)
         and ok.retorno = pg_get_function_result(p.oid)
         and (ok.secdef is null or ok.secdef = p.prosecdef)
         and pg_get_userbyid(p.proowner)
             in ('postgres', 'supabase_admin'));
  if v_bad is not null then
    raise exception 'Legada do snapshot divergente da 087 v6: %', v_bad;
  end if;
  -- Promotion guard presente tem de ser O trigger de
  -- uid_promotions (e de nenhuma outra tabela): função solta ou
  -- anexada em outro lugar é presença errada, aborta.
  if exists (select 1 from pg_proc p
              join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public'
               and p.proname = 'falou_promotion_panel_guard')
     and (not exists (
            select 1 from pg_trigger t
              join pg_class c on c.oid = t.tgrelid
              join pg_namespace cn on cn.oid = c.relnamespace
              join pg_proc p on p.oid = t.tgfoid
             where not t.tgisinternal and cn.nspname = 'public'
               and c.relname = 'uid_promotions'
               and p.proname = 'falou_promotion_panel_guard')
          or exists (
            select 1 from pg_trigger t
              join pg_class c on c.oid = t.tgrelid
              join pg_proc p on p.oid = t.tgfoid
             where not t.tgisinternal
               and c.relname <> 'uid_promotions'
               and p.proname = 'falou_promotion_panel_guard')) then
    raise exception
      'falou_promotion_panel_guard fora de uid_promotions: parar e reconciliar.';
  end if;

  -- Natureza das relações do escopo: tabela é tabela, view é view
  -- e my_cloud_profile é FUNÇÃO (relação com esse nome aborta —
  -- a 087 não dropa tabela/view fingindo que é a RPC ampla).
  select string_agg(c.relname || ' é ' || c.relkind::text, ', ')
    into v_bad
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and ((c.relname in ('profiles', 'moments_posts',
             'moment_comments', 'moment_likes', 'story_views',
             'falou_bridge_087_state')
           and c.relkind not in ('r', 'p'))
       or (c.relname = 'profiles_public' and c.relkind <> 'v')
       or c.relname = 'my_cloud_profile'
       or (c.relname = 'user_uid_seq' and c.relkind <> 'S'));
  if v_bad is not null then
    raise exception
      'Relação divergente da 087 (my_cloud_profile/profiles_public/escopo): %', v_bad;
  end if;

  -- Inventário fail-closed de COLUNAS das 4 tabelas de Momentos
  -- (v5/v6): o dump fresco v6 prova moments_posts 14,
  -- moment_comments 6, moment_likes 4 e story_views 3 exatas
  -- (display_name default 'Convidado', body NOT NULL sem
  -- default, likes.id gen_random_uuid(), story_views.viewed_at
  -- now()); o fingerprint v5 contava moments_posts 15,
  -- moment_comments 13, moment_likes 6 e story_views 6, sem
  -- nomes/tipos das extras, e nenhuma migração local soma essas
  -- contagens (002/017/020/059 dão 14/6/4/3; 060–079 não somam
  -- coluna nessas tabelas; a 067 cria tabelas novas). Coluna
  -- fora do conjunto conhecido — o que a seção B cria/referencia
  -- + snapshot v4 + moment_likes.id/reaction e
  -- story_views.viewed_at das migrações locais — ABORTA listando
  -- tabela.coluna:tipo, para o dump revisado nomear e a
  -- reconciliação ser no papel. Não é preciosismo: a seção I
  -- concede select de TABELA a authenticated nessas 4 tabelas (e
  -- insert de tabela em likes/views), então coluna desconhecida
  -- aceita cegamente viraria leitura/escrita de cliente sobre
  -- conteúdo que ninguém avaliou, e NOT NULL sem default dela
  -- quebraria o insert do cliente. Tabela ausente (estado
  -- anterior, a seção B cria) não tem linha aqui e passa.
  -- profiles fica fora de propósito: grant dela é por coluna, e
  -- coluna desconhecida lá não ganha leitura nem escrita.
  select string_agg(c.table_name || '.' || c.column_name
           || ':' || c.udt_name, ', '
           order by c.table_name, c.column_name)
    into v_bad
    from information_schema.columns c
   where c.table_schema = 'public'
     and c.table_name in ('moments_posts', 'moment_comments',
                          'moment_likes', 'story_views')
     and not exists (
       select 1 from (values
         ('moments_posts', 'id'), ('moments_posts', 'uid'),
         ('moments_posts', 'display_name'),
         ('moments_posts', 'avatar_color'),
         ('moments_posts', 'avatar_url'),
         ('moments_posts', 'body'), ('moments_posts', 'image_url'),
         ('moments_posts', 'media_url'),
         ('moments_posts', 'caption'), ('moments_posts', 'kind'),
         ('moments_posts', 'media_type'),
         ('moments_posts', 'media'),
         ('moments_posts', 'expires_at'),
         ('moments_posts', 'created_at'),
         ('moments_posts', 'hidden_at'),
         ('moments_posts', 'hidden_by'),
         ('moments_posts', 'hidden_reason'),
         ('moments_posts', 'likes_count'),
         ('moments_posts', 'likes'),
         ('moments_posts', 'comments_count'),
         ('moments_posts', 'music_url'),
         ('moments_posts', 'music_id'), ('moments_posts', 'music'),
         ('moment_comments', 'id'), ('moment_comments', 'post_id'),
         ('moment_comments', 'uid'),
         ('moment_comments', 'display_name'),
         ('moment_comments', 'body'),
         ('moment_comments', 'created_at'),
         ('moment_likes', 'id'), ('moment_likes', 'post_id'),
         ('moment_likes', 'uid'), ('moment_likes', 'created_at'),
         ('moment_likes', 'reaction'),
         ('story_views', 'post_id'), ('story_views', 'uid'),
         ('story_views', 'created_at'),
         ('story_views', 'viewed_at')
       ) as ok(tbl, col)
       where ok.tbl = c.table_name and ok.col = c.column_name);
  if v_bad is not null then
    raise exception
      'Inventário 087 v6: coluna desconhecida nas tabelas de Momentos (%): parar, nomear nome/tipo/NOT NULL/default no dump revisado e reconciliar no papel, nada aplicado.', v_bad;
  end if;

  -- Inventário fail-closed de FUNÇÕES sobre o escopo: helper
  -- falou_* que toca o escopo, security definer executável por
  -- anon/authenticated/public cujo corpo referencia o escopo, ou
  -- função de trigger do escopo fora da allowlist conhecida
  -- aborta para reconciliar a partir do dump revisado. Função
  -- invoker de outra frente limitada por policy/grant fechado não
  -- é oráculo e não entra; secdef executável entra sempre.
  select string_agg(distinct (p.proname || '('
           || pg_get_function_identity_arguments(p.oid) || ')'), ', ')
    into v_bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prokind = 'f'
     and coalesce(p.prosrc, '') ~
         '\m(profiles|moments_posts|moment_comments|moment_likes|story_views|profiles_public)\M'
     and (p.proname like 'falou\_%'
       or (p.prosecdef
         and (has_function_privilege('anon', p.oid, 'execute')
           or has_function_privilege('authenticated', p.oid, 'execute')
           or has_function_privilege('public', p.oid, 'execute'))))
     and not exists (
       select 1 from (values
         ('register_profile',
          'p_display_name text, p_birth_date date, p_gender text, '
          || 'p_country text, p_avatar_url text, p_pet_id text, '
          || 'p_bio text, p_terms_version text, p_interests text[], '
          || 'p_language text, p_vibe text, p_avatar_color text, '
          || 'p_hide_age boolean, p_requested_uid bigint'),
         ('link_my_auth_id', 'p_uid bigint'),
         ('moment_authors', 'p_post_ids uuid[]'),
         ('delete_own_moment', 'p_post_id uuid'),
         ('delete_own_moment', 'p_moment_id uuid'),
         ('delete_own_moment_comment', 'p_comment_id uuid'),
         ('admin_set_moment_hidden',
          'p_post_id uuid, p_hidden boolean, p_reason text'),
         ('admin_set_moment_hidden',
          'p_moment_id uuid, p_hidden boolean, p_reason text'),
         ('profile_uid_collision', 'p_uid bigint, p_email text'),
         ('profile_uid_collision', 'p_uid bigint'),
         ('panel_profile_details', 'p_uids bigint[]'),
         ('sync_my_xp', 'p_xp integer'),
         ('bind_my_room_code', 'p_room_code text'),
         ('profile_by_session_email', ''),
         ('my_cloud_profile', ''),
         ('my_ban_status', ''),
         ('next_user_uid', ''),
         ('falou_valid_uid', 'p_uid bigint'),
         ('falou_confirmed_auth_email', ''),
         ('falou_is_verified_owner', ''),
         ('falou_my_uid', ''),
         ('falou_uid_linked', 'p_uid bigint'),
         ('falou_verified_actor_uid', 'p_max_uid bigint'),
         ('falou_is_verified_staff', 'p_max_uid bigint'),
         ('falou_media_url_ok', 'p_url text'),
         ('falou_story_photo_ok', 'p_url text'),
         ('falou_safe_image_url', 'p_url text'),
         ('falou_photo_url_ok', 'p_url text'),
         ('falou_video_url_ok', 'p_url text'),
         ('falou_audio_url_ok', 'p_url text'),
         ('falou_moment_media_ok', 'p_media_type text, p_url text'),
         ('falou_level_from_xp', 'p_xp integer'),
         ('falou_country_name', 'p_country text'),
         ('falou_name_skeleton', 'p_name text'),
         ('falou_reserved_name', 'p_name text'),
         ('falou_gender_norm', 'p_gender text'),
         ('falou_profile_missing', 'p profiles'),
         ('falou_profile_missing', 'p public.profiles'),
         ('falou_is_complete', 'p_uid bigint'),
         ('falou_clamp_profile', ''),
         ('falou_can_insert_moment', 'p_uid bigint'),
         ('falou_moment_snapshot', 'p_uid bigint'),
         ('falou_moment_guard', ''),
         ('falou_protect_moment_insert', ''),
         ('falou_protect_moment_post', ''),
         ('falou_photo_snapshot_guard', ''),
         ('falou_protect_moment_comment', ''),
         ('falou_account_link_state', 'p_uid bigint, p_lock boolean'),
         ('falou_frame_allowed',
          'p_uid bigint, p_frame text, p_pet_id text'),
         ('falou_frame_allowed',
          'p_uid bigint, p_frame text, p_pet_id text, '
          || 'p_xp bigint'),
         ('falou_frame_allowed',
          'p_uid bigint, p_frame text, p_level integer'),
         ('falou_frame_allowed',
          'p_uid bigint, p_frame text, p_level integer, '
          || 'p_xp integer'),
         ('falou_frame_allowed_self',
          'p_uid bigint, p_frame text, p_pet_id text'),
         ('falou_frame_allowed_self',
          'p_uid bigint, p_frame text, p_pet_id text, '
          || 'p_xp bigint'),
         ('falou_frame_allowed_self',
          'p_uid bigint, p_frame text, p_level integer'),
         ('falou_frame_allowed_self',
          'p_uid bigint, p_frame text, p_level integer, '
          || 'p_xp integer'),
         ('falou_clean_tags', 'p_tags text[]'),
         ('falou_promotion_panel_guard', ''),
         ('falou_session_owner_uid', ''),
         ('falou_session_uid', ''),
         ('delete_my_account', 'p_uid bigint'),
         ('admin_allocate_uid', 'p_old_uid bigint'),
         ('admin_clear_ban', 'p_target_uid bigint'),
         ('admin_create_grant',
          'p_to_uid bigint, p_kind text, p_item_id text, p_amount integer, p_duration_days integer'),
         ('admin_grant_welcome_reward', 'p_to_uid bigint'),
         ('admin_profile_has_email', 'p_uid bigint'),
         ('admin_remove_user_photos', 'p_target_uid bigint'),
         ('admin_repair_account_link', 'p_uid bigint, p_reason text, p_confirm_uid bigint'),
         ('admin_search_users', 'p_query text'),
         ('admin_set_ban',
          'p_target_uid bigint, p_reason text, p_duration_days integer'),
         ('claim_welcome_chest', ''),
         ('claimable_admin_uid', ''),
         ('invite_lookup', 'p_code text'),
         ('invite_my_progress', ''),
         ('invite_open_chest', 'p_chest integer'),
         ('invite_redeem', 'p_code text'),
         ('profile_public_age', 'p_uid bigint'),
         ('promote_user_to_admin_uid', 'p_old_uid bigint, p_new_uid bigint'),
         ('set_admin_panel_revoked',
          'p_target_uid bigint, p_revoked boolean, p_reason text'),
         ('shop_renew_gold',
          'p_kind text, p_item_id text, p_days integer, p_key text')
       ) as ok(nome, args)
       where ok.nome = p.proname
         and ok.args = pg_get_function_identity_arguments(p.oid))
     -- link legado de 13 parâmetros e trigger legado conhecido do
     -- escopo (corpo substituído/dropado nas seções D/G/H) não são
     -- inventário desconhecido; o resto é.
     and not (p.proname = 'link_my_auth_id' and p.pronargs = 13)
     and not exists (
       select 1 from pg_trigger t
         join pg_class c on c.oid = t.tgrelid
        where t.tgfoid = p.oid and not t.tgisinternal
          and c.relname in ('profiles', 'moments_posts',
                            'moment_comments', 'moment_likes',
                            'story_views')
          and pg_get_function_result(p.oid) = 'trigger'
          and pg_get_userbyid(p.proowner)
              in ('postgres', 'supabase_admin')
          and ((c.relname = 'profiles'
                and (p.proname ilike '%clamp%'
                  or p.proname ilike '%owner%'
                  or p.proname ilike '%photo%'
                  or p.proname ilike '%merit%'
                  or p.proname ilike '%panel%'
                  or p.proname ilike '%identity%'
                  or p.proname ilike '%staff%'))
            or (c.relname = 'moments_posts'
                and (p.proname ilike '%protect_moment%'
                  or p.proname ilike '%moment_guard%'
                  or p.proname ilike '%photo_snapshot%'))
            or (c.relname = 'moment_comments'
                and p.proname ilike '%protect_moment_comment%')));
  if v_bad is not null then
    raise exception
      'Inventário 087: função sobre o escopo fora da allowlist (%): parar, capturar no dump revisado e reconciliar.', v_bad;
  end if;

  -- Trava 087 v7 (pré): as 19 RPCs painel/convite/baú/loja
  -- preservadas têm de existir exatamente uma vez, security
  -- definer, com o destino de execute do repo (<=058/083):
  -- authenticated em todas, public em nenhuma, anon só em
  -- invite_lookup (042) e profile_public_age (048) — mais,
  -- SÓ na pré, anon divergente em invite_my_progress/
  -- invite_open_chest/invite_redeem (captura 2026-12-19;
  -- revogado na seção B, trava pós exige fechado) — e corpo
  -- idêntico ao capturado (md5 de pg_get_functiondef).
  -- Ausência,
  -- overload, invoker, execute ou corpo divergente aborta.
  select string_agg(detalhe, ', ' order by detalhe) into v_bad
    from (
      select ok.nome || '(' || ok.args || ') '
             || case when p.oid is null then 'ausente'
                     else 'anon='
                       || has_function_privilege(
                            'anon', p.oid, 'execute')
                       || ' authenticated='
                       || has_function_privilege(
                            'authenticated', p.oid, 'execute')
                       || ' public='
                       || has_function_privilege(
                            'public', p.oid, 'execute')
                       || ' secdef=' || p.prosecdef
                       || ' md5=' || case
                            when ok.md5 !~ '^[0-9a-f]{32}$'
                              then 'PENDENTE_CAPTURA'
                            when md5(pg_get_functiondef(p.oid))
                                 <> ok.md5
                              then 'divergente:'
                                || md5(pg_get_functiondef(p.oid))
                            else 'ok' end end as detalhe
        from (values
         ('admin_allocate_uid', 'p_old_uid bigint', false, '73318cced72a44967053953e0f96cd09'),
         ('admin_clear_ban', 'p_target_uid bigint', false, '328159fe6a0b15932796a2134273a14a'),
         ('admin_create_grant',
          'p_to_uid bigint, p_kind text, p_item_id text, p_amount integer, p_duration_days integer', false, '1311d25c209c73253c608f844a152733'),
         ('admin_grant_welcome_reward', 'p_to_uid bigint', false, 'fe4c61c9de56bf7e0b6e3396ff79391f'),
         ('admin_profile_has_email', 'p_uid bigint', false, 'ef5beccb4f3dba691d5db0e0407cb7d6'),
         ('admin_remove_user_photos', 'p_target_uid bigint', false, '3bb669f046706b6a7efd48b93a048cb6'),
         ('admin_repair_account_link',
          'p_uid bigint, p_reason text, p_confirm_uid bigint', false, '3f1cf0003af2649adf6f07156a8d003a'),
         ('admin_search_users', 'p_query text', false, 'd89ff3a495a9e09309c4333926650b33'),
         ('admin_set_ban',
          'p_target_uid bigint, p_reason text, p_duration_days integer', false, '749572068f41ec5d8f20554f9aab7a23'),
         ('claim_welcome_chest', '', false, '292acb9a27314017361e4ba3def55e85'),
         ('claimable_admin_uid', '', false, '44dd709758585f8336b3038928514bcb'),
         ('invite_lookup', 'p_code text', true, '915df94c3a97842ffe7fba541fddda14'),
         ('invite_my_progress', '', false, 'f80e148198f5d2aea0017e9f605151cd'),
         ('invite_open_chest', 'p_chest integer', false, '7a6c521ccb514982c7b35af7801e078a'),
         ('invite_redeem', 'p_code text', false, 'bc47eeb18284ca1c40ff9aabab076cdc'),
         ('profile_public_age', 'p_uid bigint', true, 'd96cc32bba63f3bafe10e4a706fd37b5'),
         ('promote_user_to_admin_uid', 'p_old_uid bigint, p_new_uid bigint', false, '7d1c0f80ea7b304947a85baee72d5a09'),
         ('set_admin_panel_revoked',
          'p_target_uid bigint, p_revoked boolean, p_reason text', false, '9b8aae79646eec69ba84669fe0f03cdb'),
         ('shop_renew_gold',
          'p_kind text, p_item_id text, p_days integer, p_key text', false, 'c7ed4cac4219f224854b1af069605fea')
        ) as ok(nome, args, anon, md5)
        left join pg_proc p
          on p.pronamespace = 'public'::regnamespace
         and p.proname = ok.nome
         and pg_get_function_identity_arguments(p.oid) = ok.args
       where p.oid is null
          or not p.prosecdef
          or (has_function_privilege('anon', p.oid, 'execute')
             is distinct from ok.anon
             and ok.nome not in ('invite_my_progress',
               'invite_open_chest', 'invite_redeem'))
          or not has_function_privilege(
               'authenticated', p.oid, 'execute')
          or has_function_privilege('public', p.oid, 'execute')
          or ok.md5 !~ '^[0-9a-f]{32}$'
          or md5(pg_get_functiondef(p.oid))
             is distinct from ok.md5
      union all
      select p.proname || '('
             || pg_get_function_identity_arguments(p.oid)
             || ') overload'
        from pg_proc p
       where p.pronamespace = 'public'::regnamespace
         and p.proname in ('admin_allocate_uid', 'admin_clear_ban', 'admin_create_grant', 'admin_grant_welcome_reward', 'admin_profile_has_email', 'admin_remove_user_photos', 'admin_repair_account_link', 'admin_search_users', 'admin_set_ban', 'claim_welcome_chest', 'claimable_admin_uid', 'invite_lookup', 'invite_my_progress', 'invite_open_chest', 'invite_redeem', 'profile_public_age', 'promote_user_to_admin_uid', 'set_admin_panel_revoked', 'shop_renew_gold')
         and not exists (
           select 1 from (values
         ('admin_allocate_uid', 'p_old_uid bigint', false, '73318cced72a44967053953e0f96cd09'),
         ('admin_clear_ban', 'p_target_uid bigint', false, '328159fe6a0b15932796a2134273a14a'),
         ('admin_create_grant',
          'p_to_uid bigint, p_kind text, p_item_id text, p_amount integer, p_duration_days integer', false, '1311d25c209c73253c608f844a152733'),
         ('admin_grant_welcome_reward', 'p_to_uid bigint', false, 'fe4c61c9de56bf7e0b6e3396ff79391f'),
         ('admin_profile_has_email', 'p_uid bigint', false, 'ef5beccb4f3dba691d5db0e0407cb7d6'),
         ('admin_remove_user_photos', 'p_target_uid bigint', false, '3bb669f046706b6a7efd48b93a048cb6'),
         ('admin_repair_account_link',
          'p_uid bigint, p_reason text, p_confirm_uid bigint', false, '3f1cf0003af2649adf6f07156a8d003a'),
         ('admin_search_users', 'p_query text', false, 'd89ff3a495a9e09309c4333926650b33'),
         ('admin_set_ban',
          'p_target_uid bigint, p_reason text, p_duration_days integer', false, '749572068f41ec5d8f20554f9aab7a23'),
         ('claim_welcome_chest', '', false, '292acb9a27314017361e4ba3def55e85'),
         ('claimable_admin_uid', '', false, '44dd709758585f8336b3038928514bcb'),
         ('invite_lookup', 'p_code text', true, '915df94c3a97842ffe7fba541fddda14'),
         ('invite_my_progress', '', false, 'f80e148198f5d2aea0017e9f605151cd'),
         ('invite_open_chest', 'p_chest integer', false, '7a6c521ccb514982c7b35af7801e078a'),
         ('invite_redeem', 'p_code text', false, 'bc47eeb18284ca1c40ff9aabab076cdc'),
         ('profile_public_age', 'p_uid bigint', true, 'd96cc32bba63f3bafe10e4a706fd37b5'),
         ('promote_user_to_admin_uid', 'p_old_uid bigint, p_new_uid bigint', false, '7d1c0f80ea7b304947a85baee72d5a09'),
         ('set_admin_panel_revoked',
          'p_target_uid bigint, p_revoked boolean, p_reason text', false, '9b8aae79646eec69ba84669fe0f03cdb'),
         ('shop_renew_gold',
          'p_kind text, p_item_id text, p_days integer, p_key text', false, 'c7ed4cac4219f224854b1af069605fea')
           ) as ok(nome, args, anon, md5)
           where ok.nome = p.proname
             and ok.args
                 = pg_get_function_identity_arguments(p.oid))
    ) d;
  if v_bad is not null then
    raise exception
      'Trava 087 v7 (pré): RPC painel/convite/baú/loja fora da assinatura/destino execute esperado (%): parar e reconciliar, nada aplicado.', v_bad;
  end if;

  -- Inventário de VIEWS sobre o escopo: só profiles_public (que a
  -- 087 revoga e recria). Outra view/materialized view lendo ou
  -- gravando o escopo como dono aborta, com ou sem grant hoje.
  select string_agg(distinct c.relname, ', ') into v_bad
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('v', 'm')
     and c.relname <> 'profiles_public'
     and (pg_get_viewdef(c.oid) ~
           '\m(profiles|moments_posts|moment_comments|moment_likes|story_views|profiles_public)\M'
       or exists (
         select 1 from pg_rewrite r
           join pg_depend d on d.objid = r.oid
           join pg_class ref on ref.oid = d.refobjid
           join pg_namespace rn on rn.oid = ref.relnamespace
          where r.ev_class = c.oid and rn.nspname = 'public'
            and ref.relname in ('profiles', 'moments_posts',
              'moment_comments', 'moment_likes', 'story_views',
              'profiles_public')));
  if v_bad is not null then
    raise exception
      'Inventário 087: view sobre o escopo fora da allowlist (%): parar e reconciliar.', v_bad;
  end if;

  -- Inventário de TRIGGERS do escopo: semântica desconhecida
  -- aborta. Conhecidos: clamp/owner/photo/merit/panel/identity/
  -- staff em profiles; protect_moment/moment_guard/photo_snapshot
  -- em moments; protect_moment_comment em comments. Likes/views
  -- sem trigger conhecido: qualquer trigger neles aborta.
  select string_agg(c.relname || '.' || t.tgname || '->'
           || p.proname, ', ') into v_bad
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace cn on cn.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
   where not t.tgisinternal and cn.nspname = 'public'
     and c.relname in ('profiles', 'moments_posts',
                       'moment_comments', 'moment_likes',
                       'story_views')
     and not (
       pg_get_function_result(p.oid) = 'trigger'
       and pg_get_userbyid(p.proowner)
           in ('postgres', 'supabase_admin')
       and ((c.relname = 'profiles'
             and (p.proname ilike '%clamp%'
               or p.proname ilike '%owner%'
               or p.proname ilike '%photo%'
               or p.proname ilike '%merit%'
               or p.proname ilike '%panel%'
               or p.proname ilike '%identity%'
               or p.proname ilike '%staff%'))
         or (c.relname = 'moments_posts'
             and (p.proname ilike '%protect_moment%'
               or p.proname ilike '%moment_guard%'
               or p.proname ilike '%photo_snapshot%'))
         or (c.relname = 'moment_comments'
             and p.proname ilike '%protect_moment_comment%')));
  if v_bad is not null then
    raise exception
      'Inventário 087: trigger do escopo com semântica desconhecida (%): parar e reconciliar.', v_bad;
  end if;

  -- Dependentes do que a 087 dropa (funções legadas/canônicas
  -- recriadas e profiles_public): dependente desconhecido aborta
  -- ANTES do drop, em vez de o drop falhar no meio ou derrubar
  -- objeto alheio. Dependência interna/de extensão não conta.
  select string_agg(distinct (
           pg_describe_object(d.classid, d.objid, d.objsubid)
           || ' depende de '
           || pg_describe_object(d.refclassid, d.refobjid,
                                 d.refobjsubid)), ', ')
    into v_bad
    from pg_depend d
   where d.deptype in ('n', 'a')
     and d.objid <> d.refobjid
     and (d.refobjid in (
            select p.oid from pg_proc p
              join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname in
               ('profile_uid_collision', 'profile_by_session_email',
                'my_cloud_profile', 'panel_profile_details',
                'my_ban_status', 'sync_my_xp', 'bind_my_room_code',
                'moment_authors', 'admin_set_moment_hidden',
                'delete_own_moment'))
       or d.refobjid in (
            select oid from pg_class
             where relnamespace = 'public'::regnamespace
               and relname = 'profiles_public'));
  if v_bad is not null then
    raise exception
      'Inventário 087: dependente de objeto que a ponte dropa (%): parar e reconciliar.', v_bad;
  end if;

  -- Realtime/replica identity/sequência no estado conhecido:
  -- publication supabase_realtime existe, não é puballtables, sem
  -- filtro de linha/colunas no escopo, nenhuma outra publication
  -- sobre o escopo, replica identity não é 'full' (nem 'nothing'
  -- em moments/comments) e user_uid_seq, se existe, é a sequência
  -- comum start 100000 incremento 1.
  if not exists (select 1 from pg_publication
                  where pubname = 'supabase_realtime') then
    raise exception
      'Realtime divergente da 087: publication supabase_realtime ausente, parar e reconciliar.';
  end if;
  if exists (select 1 from pg_publication
              where pubname = 'supabase_realtime' and puballtables) then
    raise exception
      'Realtime divergente da 087: supabase_realtime puballtables, parar e reconciliar.';
  end if;
  select string_agg(distinct (pubname || ':' || tablename), ', ')
    into v_bad
    from pg_publication_tables
   where schemaname = 'public'
     and tablename in ('profiles', 'moments_posts',
                       'moment_comments', 'moment_likes',
                       'story_views')
     and pubname <> 'supabase_realtime';
  if v_bad is not null then
    raise exception
      'Realtime divergente da 087: outra publication sobre o escopo (%).', v_bad;
  end if;
  select string_agg(c.relname, ', ') into v_bad
    from pg_publication_rel pr
    join pg_publication pub on pub.oid = pr.prpubid
    join pg_class c on c.oid = pr.prrelid
   where pub.pubname = 'supabase_realtime'
     and c.relname in ('profiles', 'moments_posts',
                       'moment_comments', 'moment_likes',
                       'story_views')
     and (pr.prqual is not null or pr.prattrs is not null);
  if v_bad is not null then
    raise exception
      'Realtime divergente da 087: filtro/colunas no escopo (%).', v_bad;
  end if;
  select string_agg(c.relname || '=' || c.relreplident::text, ', ')
    into v_bad
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and ((c.relname in ('profiles', 'moments_posts',
             'moment_comments', 'moment_likes', 'story_views')
           and c.relreplident = 'f')
       or (c.relname in ('moments_posts', 'moment_comments')
           and c.relreplident = 'n'));
  if v_bad is not null then
    raise exception
      'Replica identity insegura para a 087 (%): parar e reconciliar.', v_bad;
  end if;
  if exists (select 1 from pg_sequences
              where schemaname = 'public'
                and sequencename = 'user_uid_seq'
                and (start_value <> 100000 or increment_by <> 1)) then
    raise exception
      'user_uid_seq divergente da 087 (start/incremento): parar e reconciliar.';
  end if;

  -- Tipos incompatíveis nas colunas que já existem abortam (coluna
  -- ausente é criada aditiva na seção B; tipo errado não se mascara).
  select string_agg(c.table_name || '.' || c.column_name
           || ' é ' || c.udt_name, ', ')
    into v_bad
    from information_schema.columns c
    join (values
      ('profiles','uid', array['int8','int4']),
      ('profiles','email', array['text','varchar']),
      ('profiles','auth_id', array['uuid']),
      ('profiles','display_name', array['text','varchar']),
      ('profiles','birth_date', array['date']),
      ('profiles','gender', array['text','varchar']),
      ('profiles','country', array['text','varchar']),
      ('profiles','avatar_url', array['text','varchar']),
      ('profiles','pet_id', array['text','varchar']),
      ('profiles','bio', array['text','varchar']),
      ('profiles','interests', array['_text']),
      ('profiles','hide_age', array['bool']),
      ('profiles','age', array['int2','int4','int8']),
      ('profiles','xp', array['int2','int4','int8']),
      ('profiles','level', array['int2','int4','int8']),
      ('profiles','is_admin', array['bool']),
      ('profiles','terms_accepted_at', array['timestamptz','timestamp']),
      ('profiles','created_at', array['timestamptz','timestamp']),
      ('profiles','last_seen', array['timestamptz','timestamp']),
      ('profiles','last_seen_at', array['timestamptz','timestamp']),
      ('profiles','registration_complete', array['bool']),
      ('profiles','registration_completed_at',
       array['timestamptz','timestamp']),
      ('profiles','cover_photos', array['_text']),
      ('profiles','tags', array['_text']),
      ('moments_posts','id', array['uuid']),
      ('moments_posts','uid', array['int8','int4']),
      ('moments_posts','kind', array['text','varchar']),
      ('moments_posts','media_type', array['text','varchar']),
      ('moments_posts','media', array['text','varchar']),
      ('moments_posts','media_url', array['text','varchar']),
      ('moments_posts','caption', array['text','varchar']),
      ('moments_posts','body', array['text','varchar']),
      ('moments_posts','image_url', array['text','varchar']),
      ('moments_posts','expires_at', array['timestamptz','timestamp']),
      ('moments_posts','created_at', array['timestamptz','timestamp']),
      ('moment_comments','id', array['uuid']),
      ('moment_comments','post_id', array['uuid']),
      ('moment_comments','uid', array['int8','int4']),
      ('moment_likes','post_id', array['uuid']),
      ('moment_likes','uid', array['int8','int4']),
      ('story_views','post_id', array['uuid']),
      ('story_views','uid', array['int8','int4']),
      ('profiles','provider', array['text','varchar']),
      ('profiles','avatar_color', array['text','varchar']),
      ('profiles','language', array['text','varchar']),
      ('profiles','vibe', array['text','varchar']),
      ('profiles','age_range', array['text','varchar']),
      ('profiles','terms_version', array['text','varchar']),
      ('profiles','equipped_frame', array['text','varchar']),
      ('profiles','equipped_bubble', array['text','varchar']),
      ('profiles','display_tag', array['text','varchar']),
      ('profiles','room_code', array['text','varchar']),
      ('profiles','peer_id', array['text','varchar']),
      ('profiles','room_fx', array['jsonb','json']),
      ('profiles','notif_prefs', array['jsonb','json']),
      ('profiles','pet_equipped', array['_text']),
      ('profiles','pet_aura', array['text','varchar']),
      ('profiles','pet_display', array['text','varchar']),
      ('profiles','fallou_star_until', array['timestamptz','timestamp']),
      ('profiles','photo_removed_at', array['timestamptz','timestamp']),
      ('profiles','photo_removed_by', array['int8','int4']),
      ('profiles','photo_removed_avatar_url', array['text','varchar']),
      ('profiles','photo_removed_cover_photos', array['_text']),
      ('profiles','banned_at', array['timestamptz','timestamp']),
      ('profiles','banned_until', array['timestamptz','timestamp']),
      ('profiles','ban_reason', array['text','varchar']),
      ('profiles','banned_by', array['int8','int4']),
      ('profiles','ban_protocol', array['text','varchar']),
      ('profiles','panel_revoked_at', array['timestamptz','timestamp']),
      ('profiles','panel_revoked_by', array['int8','int4']),
      ('profiles','panel_revoked_reason', array['text','varchar']),
      ('moments_posts','display_name', array['text','varchar']),
      ('moments_posts','avatar_color', array['text','varchar']),
      ('moments_posts','avatar_url', array['text','varchar']),
      ('moments_posts','hidden_at', array['timestamptz','timestamp']),
      ('moments_posts','hidden_by', array['int8','int4']),
      ('moments_posts','hidden_reason', array['text','varchar']),
      ('moments_posts','likes_count', array['int2','int4','int8']),
      ('moments_posts','likes', array['int2','int4','int8']),
      ('moments_posts','comments_count', array['int2','int4','int8']),
      ('moments_posts','music_url', array['text','varchar']),
      ('moments_posts','music_id', array['text','varchar']),
      ('moments_posts','music', array['text','varchar']),
      ('moment_comments','display_name', array['text','varchar']),
      ('moment_comments','body', array['text','varchar']),
      ('moment_comments','created_at', array['timestamptz','timestamp']),
      ('moment_likes','created_at', array['timestamptz','timestamp']),
      ('moment_likes','id', array['uuid']),
      ('moment_likes','reaction', array['text','varchar']),
      ('story_views','created_at', array['timestamptz','timestamp']),
      ('story_views','viewed_at', array['timestamptz','timestamp'])
    ) as e(tbl, col, ok)
      on e.tbl = c.table_name and e.col = c.column_name
   where c.table_schema = 'public' and not (c.udt_name = any (e.ok));
  if v_bad is not null then
    raise exception 'Tipo incompatível com a 087: %', v_bad;
  end if;

  -- Duplicados barrariam os índices únicos: parar e investigar
  -- (contagem no erro, nenhum e-mail exposto).
  if exists (select 1 from public.profiles
              group by uid having count(*) > 1) then
    raise exception 'profiles.uid duplicado: investigar antes da 087.';
  end if;
  if exists (select 1 from public.profiles
              where auth_id is not null
              group by auth_id having count(*) > 1) then
    raise exception 'profiles.auth_id duplicado: investigar antes da 087.';
  end if;
  if exists (select 1 from public.profiles
              where email is not null and btrim(email) <> ''
              group by lower(btrim(email)) having count(*) > 1) then
    raise exception 'profiles.email duplicado (lower): investigar antes da 087.';
  end if;
  if exists (select 1 from public.profiles
              where uid <= 0 or uid between 51 and 99999) then
    raise exception 'Existe perfil com UID fora de 1-50/100000+: investigar antes da 087.';
  end if;

  -- Valores do núcleo fora do conhecido abortam com CONTAGEM
  -- (sem expor valor de ninguém) antes de check/backfill: gender
  -- só capitalizado/minúsculo da whitelist, kind só
  -- momento/moment/story, media/media_type só os quatro tipos.
  -- Coluna ausente nasce na seção B e não entra aqui. A ordem é
  -- segura: check largo (dois formatos) entra na seção B ANTES do
  -- backfill que normaliza gender para minúsculo na seção D.
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'profiles'
                and column_name = 'gender') then
    execute $valor$
      select count(*) from public.profiles
       where gender is not null and btrim(gender) <> ''
         and gender not in ('masculino', 'feminino', 'outro',
           'prefiro-nao-dizer', 'Masculino', 'Feminino', 'Outro',
           'Prefiro não dizer')
    $valor$ into v_n;
    if v_n > 0 then
      raise exception
        'profiles.gender fora do núcleo conhecido (% linha(s)): reconciliar antes da 087.', v_n;
    end if;
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public'
                and table_name = 'moments_posts'
                and column_name = 'kind') then
    execute $valor$
      select count(*) from public.moments_posts
       where kind is not null and btrim(kind) <> ''
         and kind not in ('momento', 'moment', 'story')
    $valor$ into v_n;
    if v_n > 0 then
      raise exception
        'moments_posts.kind fora do núcleo conhecido (% linha(s)): reconciliar antes da 087.', v_n;
    end if;
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public'
                and table_name = 'moments_posts'
                and column_name = 'media_type') then
    execute $valor$
      select count(*) from public.moments_posts
       where media_type is not null and btrim(media_type) <> ''
         and media_type not in ('image', 'video', 'audio', 'text')
    $valor$ into v_n;
    if v_n > 0 then
      raise exception
        'moments_posts.media_type fora do núcleo conhecido (% linha(s)): reconciliar antes da 087.', v_n;
    end if;
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public'
                and table_name = 'moments_posts'
                and column_name = 'media') then
    execute $valor$
      select count(*) from public.moments_posts
       where media is not null and btrim(media) <> ''
         and media not in ('image', 'video', 'audio', 'text')
    $valor$ into v_n;
    if v_n > 0 then
      raise exception
        'moments_posts.media fora do núcleo conhecido (% linha(s)): reconciliar antes da 087.', v_n;
    end if;
  end if;

  -- Coluna NOT NULL sem default que nenhum caminho da 087 preenche
  -- (register/guard/cliente) quebraria o primeiro insert: aborta
  -- com a lista. Coluna que a seção B cria ou destrava (drop not
  -- null dos aliases) não entra; identity/generated se preenche.
  select string_agg(c.relname || '.' || a.attname, ', '
           order by c.relname, a.attname)
    into v_bad
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relname in ('profiles', 'moments_posts', 'moment_comments',
                       'moment_likes', 'story_views')
     and a.attnum > 0 and not a.attisdropped
     and a.attnotnull and a.attidentity = '' and a.attgenerated = ''
     and not exists (select 1 from pg_attrdef d
                      where d.adrelid = a.attrelid
                        and d.adnum = a.attnum)
     and not (
       (c.relname = 'profiles' and a.attname in (
         'uid','email','auth_id','display_name','provider',
         'birth_date','gender','country','avatar_url','pet_id','bio',
         'interests','language','vibe','avatar_color','hide_age',
         'age','xp','level','is_admin','terms_accepted_at',
         'terms_version','created_at','last_seen','last_seen_at',
         'registration_complete','registration_completed_at',
         'fallou_star_until',
         'photo_removed_at','photo_removed_by','banned_at',
         'banned_until','ban_reason','banned_by','ban_protocol',
         'panel_revoked_at','panel_revoked_by',
         'panel_revoked_reason'))
       or (c.relname = 'moments_posts' and a.attname in (
         'id','uid','display_name','avatar_color','avatar_url',
         'body','image_url','caption','media_url','kind',
         'media_type','media','expires_at','created_at','hidden_at',
         'hidden_by','hidden_reason','likes_count','likes',
         'comments_count','music_url','music_id','music'))
       or (c.relname = 'moment_comments' and a.attname in (
         'id','post_id','uid','display_name','body','created_at'))
       or (c.relname in ('moment_likes','story_views')
           and a.attname in ('post_id','uid','created_at')));
  if v_bad is not null then
    raise exception
      'Coluna NOT NULL sem default fora dos inserts da 087 (%): reconciliar antes, nada aplicado.', v_bad;
  end if;

  -- v6: id de likes e viewed_at de story_views são NOT NULL COM
  -- default no dump fresco (gen_random_uuid()/now()) e o insert
  -- de coluna do cliente não os manda: sem esse default (ou com
  -- default constante) o primeiro insert quebra/duplica.
  -- Variante sem default aborta; ausência da coluna (estado
  -- anterior) passa. post_id/uid NOT NULL sem default são do
  -- insert do cliente e já estão na allowlist acima.
  select string_agg(c.relname || '.' || a.attname, ', ')
    into v_bad
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    left join pg_attrdef d
      on d.adrelid = a.attrelid and d.adnum = a.attnum
   where n.nspname = 'public'
     and ((c.relname = 'moment_likes' and a.attname = 'id'
           and a.attnotnull and a.attidentity = ''
           and coalesce(pg_get_expr(d.adbin, d.adrelid), '')
               !~ 'gen_random_uuid')
       or (c.relname = 'story_views' and a.attname = 'viewed_at'
           and a.attnotnull and a.attidentity = ''
           and coalesce(pg_get_expr(d.adbin, d.adrelid), '')
               !~ 'now\(\)'));
  if v_bad is not null then
    raise exception
      'Coluna NOT NULL sem default gerador esperado na 087 v6 (%): reconciliar antes, nada aplicado.', v_bad;
  end if;

  -- v6: chamador de falou_frame_allowed fora do conhecido aborta.
  -- Conhecido: a própria função (delegação 3->4), o wrapper
  -- self-only da 087 e trigger de profiles (mérito; invoker é
  -- reescrito para o wrapper na seção F, secdef roda como dono).
  -- Qualquer outro chamador quebraria ao fechar o execute ou
  -- viraria oráculo se o execute fosse preservado: parar.
  select string_agg(distinct (p.proname || '('
           || pg_get_function_identity_arguments(p.oid) || ')'), ', ')
    into v_bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prokind = 'f'
     and p.proname not in ('falou_frame_allowed',
                           'falou_frame_allowed_self')
     and coalesce(p.prosrc, '') ~ 'falou_frame_allowed\s*\('
     and not exists (
       select 1 from pg_trigger t
         join pg_class c on c.oid = t.tgrelid
         join pg_namespace cn on cn.oid = c.relnamespace
        where t.tgfoid = p.oid and not t.tgisinternal
          and cn.nspname = 'public' and c.relname = 'profiles'
          and pg_get_function_result(p.oid) = 'trigger'
          and pg_get_userbyid(p.proowner)
              in ('postgres', 'supabase_admin'));
  if v_bad is not null then
    raise exception
      'Chamador de falou_frame_allowed fora do conhecido na 087 v6 (%): parar e reconciliar, nada aplicado.', v_bad;
  end if;
  -- clean_tags: forma exata se presente (mérito invoker depende
  -- dela; a seção F concede só authenticated, função pura).
  select string_agg(p.proname || '('
           || pg_get_function_identity_arguments(p.oid) || ') -> '
           || pg_get_function_result(p.oid), ', ')
    into v_bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'falou_clean_tags'
     and (pg_get_function_identity_arguments(p.oid)
            <> 'p_tags text[]'
       or pg_get_function_result(p.oid) <> 'text[]'
       or pg_get_userbyid(p.proowner)
            not in ('postgres', 'supabase_admin'));
  if v_bad is not null then
    raise exception
      'falou_clean_tags divergente da 087 v6 (%): parar e reconciliar.', v_bad;
  end if;
  if exists (
       select 1 from pg_trigger t
         join pg_class c on c.oid = t.tgrelid
         join pg_proc p on p.oid = t.tgfoid
        where not t.tgisinternal and c.relname = 'profiles'
          and coalesce(p.prosrc, '') ~ 'falou_clean_tags\s*\(')
     and to_regprocedure('public.falou_clean_tags(text[])') is null then
    raise exception
      'Trigger de profiles chama falou_clean_tags ausente: parar e reconciliar.';
  end if;

  -- v6: trigger do escopo desabilitado, grant a role fora do
  -- dump (postgres/anon/authenticated/service_role) ou frame
  -- text+bigint sem search_path=public exato são variantes
  -- desconhecidas: aborta em vez de preservar brecha calada.
  select string_agg(c.relname || '.' || t.tgname, ', ')
    into v_bad
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace cn on cn.oid = c.relnamespace
   where not t.tgisinternal and cn.nspname = 'public'
     and c.relname in ('profiles', 'moments_posts',
                       'moment_comments', 'moment_likes',
                       'story_views', 'uid_promotions')
     and t.tgenabled <> 'O';
  if v_bad is not null then
    raise exception
      'Trigger do escopo desabilitado na 087 v6 (%): parar e reconciliar.', v_bad;
  end if;
  select string_agg(distinct role_name, ', ') into v_bad
    from (
      select pg_get_userbyid(x.grantee) as role_name
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        cross join lateral aclexplode(c.relacl) x
       where n.nspname = 'public'
         and c.relname in ('profiles', 'moments_posts',
                           'moment_comments', 'moment_likes',
                           'story_views', 'profiles_public')
         and x.grantee <> 0
      union
      select pg_get_userbyid(x.grantee)
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        join pg_attribute a on a.attrelid = c.oid
        cross join lateral aclexplode(a.attacl) x
       where n.nspname = 'public'
         and c.relname in ('profiles', 'moments_posts',
                           'moment_comments', 'moment_likes',
                           'story_views', 'profiles_public')
         and a.attnum > 0 and not a.attisdropped
         and x.grantee <> 0
    ) roles
   where role_name not in
       ('postgres', 'anon', 'authenticated', 'service_role',
        'supabase_admin');
  if v_bad is not null then
    raise exception
      'Grant a role desconhecida na 087 v6 (%): parar e reconciliar.', v_bad;
  end if;
  if exists (
       select 1 from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public'
          and p.proname = 'falou_frame_allowed'
          and pg_get_function_identity_arguments(p.oid)
              = 'p_uid bigint, p_frame text, p_pet_id text, p_xp bigint'
          and not (coalesce(p.proconfig, '{}'::text[])
                   @> array['search_path=public'])) then
    raise exception
      'falou_frame_allowed text/bigint sem search_path=public na 087 v6: parar e reconciliar.';
  end if;

  -- Trigger vigente citando coluna que a produção não tem (coins/
  -- is_staff) quebraria todo cadastro: schema divergente, aborta.
  -- Isenção ESTREITA v4: só o clamp exato falou_clamp_profile em
  -- trigger de profiles com dono conhecido (snapshot real cita
  -- NEW.coins; a seção D substitui o corpo antes de qualquer
  -- escrita). Qualquer outro trigger citando coins/is_staff —
  -- inclusive outro nome com clamp — aborta.
  select string_agg(distinct p.proname, ', ') into v_bad
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace cn on cn.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    join pg_namespace pn on pn.oid = p.pronamespace
   where not t.tgisinternal
     and cn.nspname = 'public' and pn.nspname = 'public'
     and c.relname in ('profiles', 'moments_posts')
     and coalesce(p.prosrc, '') ~ '\m(coins|is_staff)\M'
     and not (p.proname = 'falou_clamp_profile'
       and c.relname = 'profiles'
       and pg_get_userbyid(p.proowner)
           in ('postgres', 'supabase_admin'));
  if v_bad is not null then
    raise exception
      'Trigger vigente cita coins/is_staff (%): produção divergente do relatado, parar.', v_bad;
  end if;

  -- Mais amplo que coins/is_staff: QUALQUER NEW./OLD.<coluna> de
  -- trigger legado que não existe na tabela (nem nasce na seção B)
  -- aborta com a lista função.coluna@tabela. Função cujo corpo a
  -- 087 substitui antes de qualquer escrita (clamp/guard de
  -- Momentos/snapshot de foto) fica fora: o corpo velho não roda.
  select string_agg(distinct (p.proname || '.' || ref.col
           || '@' || c.relname), ', ')
    into v_bad
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace cn on cn.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    join pg_namespace pn on pn.oid = p.pronamespace
    cross join lateral (
      select distinct lower(m[1]) as col
        from regexp_matches(coalesce(p.prosrc, ''),
               '\m(?:NEW|OLD)\.([a-z_][a-z0-9_]*)', 'gi') as m
    ) ref
   where not t.tgisinternal
     and cn.nspname = 'public' and pn.nspname = 'public'
     and c.relname in ('profiles', 'moments_posts',
                       'moment_comments', 'moment_likes',
                       'story_views')
     and not (p.proname = 'falou_clamp_profile'
       and c.relname = 'profiles'
       and pg_get_userbyid(p.proowner)
           in ('postgres', 'supabase_admin'))
     and p.proname not ilike '%protect_moment%'
     and p.proname not ilike '%moment_guard%'
     and p.proname not ilike '%photo_snapshot%'
     and not exists (
       select 1 from pg_attribute a
        where a.attrelid = c.oid and a.attnum > 0
          and not a.attisdropped and a.attname = ref.col)
     and not (
       (c.relname = 'profiles' and ref.col in (
         'email','auth_id','display_name','provider','birth_date',
         'gender','country','avatar_url','avatar_color','pet_id',
         'bio','interests','language','vibe','hide_age','age',
         'age_range','xp','level','is_admin','terms_accepted_at',
         'terms_version','created_at','registration_complete',
         'registration_completed_at',
         'last_seen','last_seen_at','cover_photos','tags',
         'equipped_frame','equipped_bubble','display_tag',
         'room_code','peer_id','room_fx','notif_prefs',
         'pet_equipped','pet_aura','pet_display',
         'fallou_star_until','photo_removed_at','photo_removed_by',
         'photo_removed_avatar_url','photo_removed_cover_photos',
         'banned_at','banned_until','ban_reason','banned_by',
         'ban_protocol','panel_revoked_at','panel_revoked_by',
         'panel_revoked_reason'))
       or (c.relname = 'moments_posts' and ref.col in (
         'display_name','avatar_color','avatar_url','body',
         'image_url','media_url','caption','kind','media_type',
         'media','expires_at','created_at','hidden_at','hidden_by',
         'hidden_reason','likes_count','likes','comments_count',
         'music_url','music_id','music'))
       or (c.relname = 'moment_comments' and ref.col in (
         'display_name','body','created_at'))
       or (c.relname in ('moment_likes','story_views')
           and ref.col = 'created_at'));
  if v_bad is not null then
    raise exception
      'Trigger legado cita coluna inexistente (%): produção divergente, parar e reconciliar.', v_bad;
  end if;
end;
$$;

-- Estado privado da ponte já existente (reaplicação/rollback
-- anterior) tem de ter a forma canônica; forma divergente aborta
-- em vez de o applied_at virar outra coisa. Ausente é o caso da
-- primeira aplicação (a seção B cria e grava uma vez só).
do $$
declare
  v_bad boolean;
begin
  if to_regclass('public.falou_bridge_087_state') is not null
     and (select count(*) from information_schema.columns
           where table_schema = 'public'
             and table_name = 'falou_bridge_087_state'
             and ((column_name = 'singleton' and udt_name = 'bool')
               or (column_name = 'applied_at'
                   and udt_name in ('timestamptz', 'timestamp')))) <> 2 then
    raise exception
      'falou_bridge_087_state divergente (singleton/applied_at): parar e reconciliar.';
  end if;
  -- Dinâmico: na primeira aplicação a tabela ainda não existe e o
  -- PL/pgSQL resolveria a relação no parse, antes do curto-circuito.
  if to_regclass('public.falou_bridge_087_state') is not null then
    execute $estado$
      select exists (select 1 from public.falou_bridge_087_state
                      where applied_at is null or applied_at > now())
    $estado$ into v_bad;
    if v_bad then
      raise exception
        'falou_bridge_087_state.applied_at nulo/futuro: parar e reconciliar.';
    end if;
  end if;
end;
$$;

-- v7: fechar anon divergente das 3 RPCs de convite (captura
-- 2026-12-19; repo 042/053 concede só authenticated e os
-- corpos exigem sessão verificada). Idempotente.
revoke execute on function public.invite_my_progress()
  from anon;
revoke execute on function public.invite_open_chest(integer)
  from anon;
revoke execute on function public.invite_redeem(text)
  from anon;

-- ============ B. Colunas aditivas (nada é apagado/renomeado) ============
-- Realtime sai CEDO, antes de qualquer escrita/backfill: profiles
-- e story_views na publication vazariam linha sensível/quem viu
-- story, e moment_likes não entra. moments/comments saem agora e
-- voltam no fim (seção I); profiles/story_views/likes não voltam.
-- Demais tabelas publicadas (admin_grants, rooms, messages etc.)
-- não são tocadas. Tudo na mesma transação: fora, a troca só
-- aparece no commit.
do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication
              where pubname = 'supabase_realtime') then
    foreach t in array array[
      'profiles', 'story_views', 'moment_likes',
      'moments_posts', 'moment_comments']
    loop
      if exists (
        select 1 from pg_publication_tables
         where pubname = 'supabase_realtime'
           and schemaname = 'public' and tablename = t
      ) then
        execute format(
          'alter publication supabase_realtime drop table public.%I',
          t);
      end if;
    end loop;
  end if;
end;
$$;
-- profiles_public gravável (32 colunas, insert/update para anon/
-- authenticated no dump real) perde TODO grant já aqui, tabela e
-- coluna a coluna; a seção I dropa e recria a view só leitura
-- authenticated. Dependente desconhecido já abortou na seção A.
do $$
declare
  r record;
begin
  if to_regclass('public.profiles_public') is not null then
    for r in
      select a.attname as col
        from pg_attribute a
       where a.attrelid = 'public.profiles_public'::regclass
         and a.attnum > 0 and not a.attisdropped
    loop
      execute format(
        'revoke select (%I), insert (%I), update (%I), '
        || 'references (%I) on public.profiles_public '
        || 'from public, anon, authenticated',
        r.col, r.col, r.col, r.col);
    end loop;
    execute 'revoke all on public.profiles_public '
            || 'from public, anon, authenticated';
  end if;
end;
$$;

-- profiles: só o que o cliente atual lê/escreve e a 087 referencia.
-- Sem coins/avatar/is_staff de propósito (produção não tem; mérito
-- é xp/level/fallou_star_until, staff é a faixa 1–50 + is_admin).
alter table public.profiles
  add column if not exists email text,
  add column if not exists auth_id uuid,
  add column if not exists display_name text,
  add column if not exists provider text,
  add column if not exists birth_date date,
  add column if not exists gender text,
  add column if not exists country text,
  add column if not exists avatar_url text,
  add column if not exists avatar_color text,
  add column if not exists pet_id text,
  add column if not exists bio text,
  add column if not exists interests text[],
  add column if not exists language text,
  add column if not exists vibe text,
  add column if not exists hide_age boolean,
  add column if not exists age integer,
  add column if not exists age_range text,
  add column if not exists xp integer,
  add column if not exists level integer,
  add column if not exists is_admin boolean,
  add column if not exists terms_accepted_at timestamptz,
  add column if not exists terms_version text,
  add column if not exists created_at timestamptz,
  add column if not exists registration_complete boolean
    not null default false,
  add column if not exists registration_completed_at timestamptz,
  add column if not exists last_seen timestamptz,
  add column if not exists last_seen_at timestamptz,
  add column if not exists cover_photos text[],
  add column if not exists tags text[],
  add column if not exists equipped_frame text,
  add column if not exists equipped_bubble text,
  add column if not exists display_tag text,
  add column if not exists room_code text,
  add column if not exists peer_id text,
  add column if not exists room_fx jsonb,
  add column if not exists notif_prefs jsonb,
  add column if not exists pet_equipped text[],
  add column if not exists pet_aura text,
  add column if not exists pet_display text,
  add column if not exists fallou_star_until timestamptz,
  add column if not exists photo_removed_at timestamptz,
  add column if not exists photo_removed_by bigint,
  add column if not exists photo_removed_avatar_url text,
  add column if not exists photo_removed_cover_photos text[],
  add column if not exists banned_at timestamptz,
  add column if not exists banned_until timestamptz,
  add column if not exists ban_reason text,
  add column if not exists banned_by bigint,
  add column if not exists ban_protocol text,
  add column if not exists panel_revoked_at timestamptz,
  add column if not exists panel_revoked_by bigint,
  add column if not exists panel_revoked_reason text;

-- Estado privado da ponte: applied_at é o instante da PRIMEIRA
-- aplicação da 087 e nunca muda (on conflict do nothing;
-- reaplicação e rollback preservam a linha). É o corte anti-squat
-- do register_profile: só conta Auth criada até applied_at (as
-- que já existiam na aplicação, ex.: Lago) pode preservar
-- p_requested_uid comum livre já chamado da sequência. Sem grant
-- para public/anon/authenticated e com RLS sem policy: cliente
-- não lê, não escreve e não usa como oráculo (quem lê é só o
-- register SECURITY DEFINER, e a resposta a pedido negado é o UID
-- alocado da sequência, igual a pedido ocupado/futuro).
create table if not exists public.falou_bridge_087_state (
  singleton boolean primary key default true check (singleton),
  applied_at timestamptz not null default now()
);
alter table public.falou_bridge_087_state
  enable row level security;
revoke all on public.falou_bridge_087_state
  from public, anon, authenticated;
insert into public.falou_bridge_087_state (singleton, applied_at)
values (true, now())
on conflict (singleton) do nothing;

-- moments_posts: snapshot/body/image_url do cliente + aliases da
-- produção (media_url/caption/media) mantidos e sincronizados.
alter table public.moments_posts
  add column if not exists display_name text,
  add column if not exists avatar_color text,
  add column if not exists avatar_url text,
  add column if not exists body text,
  add column if not exists image_url text,
  add column if not exists media_url text,
  add column if not exists caption text,
  add column if not exists kind text,
  add column if not exists media_type text,
  add column if not exists media text,
  add column if not exists expires_at timestamptz,
  add column if not exists created_at timestamptz,
  add column if not exists hidden_at timestamptz,
  add column if not exists hidden_by bigint,
  add column if not exists hidden_reason text,
  add column if not exists likes_count integer not null default 0,
  add column if not exists likes integer not null default 0,
  add column if not exists comments_count integer not null default 0,
  add column if not exists music_url text,
  add column if not exists music_id text,
  add column if not exists music text;

-- Alias/snapshot não pode travar insert do cliente por NOT NULL
-- legado: quem preenche os dois lados é o guard (seção G).
alter table public.moments_posts
  alter column display_name drop not null,
  alter column body drop not null,
  alter column image_url drop not null,
  alter column media_url drop not null,
  alter column caption drop not null,
  alter column kind drop not null,
  alter column media_type drop not null,
  alter column media drop not null;

-- comments/likes/story_views: criar se ausentes, reconciliar
-- colunas se presentes. Nenhuma linha é apagada aqui.
create table if not exists public.moment_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null,
  uid bigint not null,
  display_name text,
  body text,
  created_at timestamptz not null default now()
);
alter table public.moment_comments
  add column if not exists display_name text,
  add column if not exists body text,
  add column if not exists created_at timestamptz;
alter table public.moment_comments
  alter column display_name drop not null,
  alter column body drop not null;
alter table public.moment_comments
  alter column created_at set default now();

create table if not exists public.moment_likes (
  post_id uuid not null,
  uid bigint not null,
  created_at timestamptz not null default now(),
  primary key (post_id, uid)
);
alter table public.moment_likes
  add column if not exists created_at timestamptz;
alter table public.moment_likes
  alter column created_at set default now();

create table if not exists public.story_views (
  post_id uuid not null,
  uid bigint not null,
  created_at timestamptz not null default now(),
  primary key (post_id, uid)
);
alter table public.story_views
  add column if not exists created_at timestamptz;
alter table public.story_views
  alter column created_at set default now();

-- Duplicado em likes/views barraria o único: aborta sem apagar.
do $$
begin
  if exists (select 1 from public.moment_likes
              group by post_id, uid having count(*) > 1) then
    raise exception 'moment_likes duplicado (post_id,uid): investigar antes da 087.';
  end if;
  if exists (select 1 from public.story_views
              group by post_id, uid having count(*) > 1) then
    raise exception 'story_views duplicado (post_id,uid): investigar antes da 087.';
  end if;
  if exists (select 1 from public.moment_comments
              group by id having count(*) > 1) then
    raise exception 'moment_comments.id duplicado: investigar antes da 087.';
  end if;
end;
$$;

-- Checks alargados: sai SÓ o check legado de whitelist da coluna
-- exata (gender sozinho; kind sozinho; media/media_type sozinhos
-- ou o par media+media_type) com definição IN/ANY — check de
-- outra coluna, combo (ex.: kind+media), comprimento, LIKE ou
-- qualquer regra alheia NÃO é derrubado: fica e, se conflitar com
-- o cliente, falha visível para reconciliar no papel. Entra o
-- check que aceita os dois formatos (gender) / os valores do
-- cliente e da produção (kind/media). Combo story-só-foto e
-- coerência media_type x URL são do guard.
do $$
declare
  c record;
begin
  for c in
    select con.conname, con.conrelid
      from pg_constraint con
     where con.contype = 'c'
       and con.connamespace = 'public'::regnamespace
       and con.conname not like '%\_087\_check'
       and (pg_get_constraintdef(con.oid) ~* '\min\s*\('
            or pg_get_constraintdef(con.oid) ~* '=\s*any\s*\(')
       and ((con.conrelid = 'public.profiles'::regclass
             and (select array_agg(a.attname::text order by a.attname::text)
                    from pg_attribute a
                   where a.attrelid = con.conrelid
                     and a.attnum = any (con.conkey))
                 = array['gender'])
         or (con.conrelid = 'public.moments_posts'::regclass
             and (select array_agg(a.attname::text order by a.attname::text)
                    from pg_attribute a
                   where a.attrelid = con.conrelid
                     and a.attnum = any (con.conkey))
                 in (array['kind'], array['media'],
                     array['media_type'],
                     array['media', 'media_type'])))
  loop
    -- conrelid direto (regclass já qualifica quando precisa):
    -- nunca public."public.profiles".
    execute format('alter table %s drop constraint %I',
                   c.conrelid::regclass, c.conname);
  end loop;
end;
$$;

alter table public.profiles
  drop constraint if exists profiles_gender_087_check;
alter table public.profiles
  add constraint profiles_gender_087_check check (
    gender is null or gender in (
      'masculino', 'feminino', 'outro', 'prefiro-nao-dizer',
      'Masculino', 'Feminino', 'Outro', 'Prefiro não dizer'));
alter table public.moments_posts
  drop constraint if exists moments_kind_087_check,
  drop constraint if exists moments_media_087_check;
alter table public.moments_posts
  add constraint moments_kind_087_check check (
    kind is null or kind in ('momento', 'moment', 'story')),
  add constraint moments_media_087_check check (
    (media_type is null
      or media_type in ('image', 'video', 'audio', 'text'))
    and (media is null
      or media in ('image', 'video', 'audio', 'text')));

-- Índices únicos de identidade (pré-condição já barrou duplicado).
create unique index if not exists profiles_uid_087_key
  on public.profiles (uid);
create unique index if not exists profiles_auth_id_087_key
  on public.profiles (auth_id) where auth_id is not null;
create unique index if not exists profiles_email_lower_087_key
  on public.profiles (lower(btrim(email)))
  where email is not null and btrim(email) <> '';
create unique index if not exists moment_likes_post_uid_087_key
  on public.moment_likes (post_id, uid);
create unique index if not exists story_views_post_uid_087_key
  on public.story_views (post_id, uid);
create unique index if not exists moment_comments_id_087_key
  on public.moment_comments (id);

-- Sequência comum: cria se ausente; se existe, nunca volta atrás
-- (o 100000 do Lago já foi chamado dela).
create sequence if not exists public.user_uid_seq
  start with 100000 increment by 1;

-- ============ C. Helpers de identidade/completude ============
-- Piso da 085/068: equipe 1–50, comum a partir de 100000.
create or replace function public.falou_valid_uid(p_uid bigint)
returns boolean
language sql
immutable
as $$
  select p_uid is not null
     and ((p_uid between 1 and 50) or p_uid >= 100000);
$$;

-- E-mail confirmado DE VERDADE: auth.users + e-mail do JWT batendo.
-- user_metadata nunca é prova (editável pelo próprio usuário).
create or replace function public.falou_confirmed_auth_email()
returns text
language sql
stable
security definer
set search_path = public, auth
as $$
  select lower(btrim(u.email))
    from auth.users u
   where u.id = auth.uid()
     and u.email_confirmed_at is not null
     and coalesce(btrim(u.email), '') <> ''
     and lower(btrim(u.email))
         = lower(btrim(coalesce(auth.jwt() ->> 'email', '')))
   limit 1;
$$;

-- Dono é SÓ o e-mail confirmado reservado. (A 038 também aceitava
-- "e-mail confirmado igual ao gravado na linha UID 1": se outra
-- pessoa estivesse gravada lá, ela viraria dona — aqui não.)
create or replace function public.falou_is_verified_owner()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select coalesce(
    public.falou_confirmed_auth_email() = 'gabrieln0661@gmail.com',
    false);
$$;

create or replace function public.falou_my_uid()
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select uid from public.profiles
   where auth.uid() is not null and auth_id = auth.uid()
   limit 1;
$$;

create or replace function public.falou_uid_linked(p_uid bigint)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
     where uid = p_uid and auth_id is not null);
$$;

-- Staff verificada: ator 1 SÓ pelo e-mail reservado confirmado
-- (prova do dono; perfil comum do dono não rebaixa nem promove
-- sem essa prova, e perfil legado UID 1 gravado com outro e-mail
-- não vira ator 1). Demais (ramo de perfil 2..p_max) só com
-- sessão vinculada (auth_id) E e-mail confirmado igual ao do
-- perfil, sem banimento vigente e sem painel revogado.
create or replace function public.falou_verified_actor_uid(p_max_uid bigint)
returns bigint
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_email text := public.falou_confirmed_auth_email();
  v_uid bigint;
begin
  if v_email is null or v_email = '' or auth.uid() is null
     or p_max_uid is null or p_max_uid < 1 then
    return null;
  end if;
  if v_email = 'gabrieln0661@gmail.com' then
    return 1;
  end if;
  select p.uid into v_uid
    from public.profiles p
   where p.auth_id = auth.uid()
     and lower(btrim(coalesce(p.email, ''))) = v_email
     and p.uid between 2 and p_max_uid
     and (p.banned_at is null
          or (p.banned_until is not null and p.banned_until <= now()))
     and p.panel_revoked_at is null
   order by p.uid
   limit 1;
  return v_uid;
end;
$$;

create or replace function public.falou_is_verified_staff(p_max_uid bigint)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select public.falou_verified_actor_uid(p_max_uid) is not null;
$$;

revoke all on function public.falou_valid_uid(bigint)
  from public, anon, authenticated;
revoke all on function public.falou_confirmed_auth_email()
  from public, anon, authenticated;
revoke all on function public.falou_is_verified_owner()
  from public, anon, authenticated;
revoke all on function public.falou_verified_actor_uid(bigint)
  from public, anon, authenticated;
-- Usadas em policy RLS: a expressão roda como quem consulta.
revoke all on function public.falou_my_uid() from public, anon;
grant execute on function public.falou_my_uid() to authenticated;
revoke all on function public.falou_uid_linked(bigint)
  from public, anon, authenticated;
revoke all on function public.falou_is_verified_staff(bigint)
  from public, anon;
grant execute on function public.falou_is_verified_staff(bigint)
  to authenticated;

-- URL segura = allowlist do cliente (wireGuard): cloud do app
-- (res.cloudinary.com/dz6aer3tp, image|video, /upload/) ou foto do
-- Google, https, sem credencial/porta estranha, até 500, sem SVG/
-- fetch em nenhum segmento, sem encoding que esconda extensão ou
-- transformação (mesmo gate da ponte 085, aqui como helper).
create or replace function public.falou_media_url_ok(p_url text)
returns boolean
language plpgsql
immutable
as $$
declare
  v_gate text;
  v_pass integer;
begin
  if p_url is null or btrim(p_url) = '' or length(p_url) > 500
     or position(chr(92) in p_url) > 0
     or p_url ~ '[[:space:][:cntrl:]]'
     or p_url !~* ('^(https://res\.cloudinary\.com/dz6aer3tp/'
                    || '(image|video)/upload/[^[:space:]]+'
                    || '|https://([a-z0-9-]+\.)*googleusercontent\.com/'
                    || '[^[:space:]]+)$') then
    return false;
  end if;
  v_gate := lower(p_url);
  for v_pass in 1..3 loop
    v_gate := replace(v_gate, '%25', '%');
    v_gate := replace(v_gate, '%2e', '.');
    v_gate := replace(v_gate, '%2f', '/');
    v_gate := replace(v_gate, '%3a', ':');
    v_gate := replace(v_gate, '%5f', '_');
    v_gate := replace(v_gate, '%2c', ',');
    v_gate := replace(v_gate, '%3b', ';');
    v_gate := replace(v_gate, '%3f', '?');
    v_gate := replace(v_gate, '%23', '#');
    v_gate := replace(v_gate, '%26', '&');
  end loop;
  return v_gate !~* '/fetch([/:?#;]|$)'
     and v_gate !~* ('(^|[/,;])(f_svg([,/;?#&%]|$)|l_fetch:|fetch:)'
                     || '|(^|/)fetch([/?#;%]|$)')
     and v_gate !~* '(\.|%2e)svgz?([/?#;&%]|$)'
     and v_gate !~ '%(25|2c|2f|3a|5f|3b|3[0-9]|4[1-9a-f]|5[0-9a]|6[1-9a-f]|7[0-9a])';
end;
$$;

-- Foto estrita (avatar/capa/snapshot/story/Momento image): URL
-- segura E sem segmento /video/, sem extensão de vídeo/áudio/
-- gif/svg e sem conversão f_<não-foto>. video/upload/.../foto.mp4
-- NÃO é foto, mesmo vindo do Cloudinary do app.
create or replace function public.falou_story_photo_ok(p_url text)
returns boolean
language plpgsql
immutable
as $$
declare
  v_gate text;
  v_pass integer;
begin
  if not public.falou_media_url_ok(p_url) then
    return false;
  end if;
  v_gate := lower(p_url);
  for v_pass in 1..3 loop
    v_gate := replace(v_gate, '%25', '%');
    v_gate := replace(v_gate, '%2e', '.');
    v_gate := replace(v_gate, '%2f', '/');
    v_gate := replace(v_gate, '%3a', ':');
    v_gate := replace(v_gate, '%5f', '_');
    v_gate := replace(v_gate, '%2c', ',');
    v_gate := replace(v_gate, '%3b', ';');
    v_gate := replace(v_gate, '%3f', '?');
    v_gate := replace(v_gate, '%23', '#');
    v_gate := replace(v_gate, '%26', '&');
  end loop;
  return v_gate !~* '(/|%2f)video([/?#;]|$)'
     and v_gate !~* ('(\.|%2e)(mp4|webm|mov|m4v|avi|mkv|mpeg|mpg|3gp'
                     || '|3g2|flv|wmv|ogv|mp3|wav|ogg|oga|m4a|aac|flac'
                     || '|opus|weba|gif|svgz?)([/?#;&%]|$)')
     and v_gate !~* ('(^|[/,;])f_(mp4|webm|mov|m4v|avi|mkv|mpeg|mpg'
                     || '|3gp|3g2|flv|wmv|ogv|mp3|wav|ogg|oga|m4a|aac'
                     || '|flac|opus|weba|gif|svgz?)([,/;?#&%]|$)');
end;
$$;

-- Nome histórico do gate de foto: agora é foto ESTRITA, não mídia
-- genérica. Quem chama (register/clamp/completude/snapshot) não
-- aceita mais video/mp4 como avatar/capa.
create or replace function public.falou_safe_image_url(p_url text)
returns boolean
language sql
immutable
as $$
  select public.falou_media_url_ok(p_url)
     and public.falou_story_photo_ok(p_url);
$$;

create or replace function public.falou_photo_url_ok(p_url text)
returns boolean
language sql
immutable
as $$
  select public.falou_safe_image_url(p_url);
$$;

-- Vídeo de Momento: Cloudinary video/upload com extensão de vídeo
-- ou conversão f_<vídeo>. Foto (.jpg/image/upload), áudio
-- (.mp3/f_mp3) e URL sem formato de vídeo não passam como video.
-- webm é contêiner ambíguo (voz e vídeo): aceito nos dois gates,
-- limite registrado — o tipo gravado é o que o cliente declarou.
create or replace function public.falou_video_url_ok(p_url text)
returns boolean
language plpgsql
immutable
as $$
declare
  v_gate text;
  v_pass integer;
  v_video_ext boolean;
  v_video_f boolean;
begin
  if not public.falou_media_url_ok(p_url) then
    return false;
  end if;
  v_gate := lower(p_url);
  for v_pass in 1..3 loop
    v_gate := replace(v_gate, '%25', '%');
    v_gate := replace(v_gate, '%2e', '.');
    v_gate := replace(v_gate, '%2f', '/');
    v_gate := replace(v_gate, '%3a', ':');
    v_gate := replace(v_gate, '%5f', '_');
    v_gate := replace(v_gate, '%2c', ',');
    v_gate := replace(v_gate, '%3b', ';');
    v_gate := replace(v_gate, '%3f', '?');
    v_gate := replace(v_gate, '%23', '#');
    v_gate := replace(v_gate, '%26', '&');
  end loop;
  v_video_ext := v_gate ~* ('(\.|%2e)(mp4|webm|mov|m4v|avi|mkv|mpeg'
                     || '|mpg|3gp|3g2|flv|wmv|ogv)([/?#;&%]|$)');
  v_video_f := v_gate ~* ('(^|[/,;])f_(mp4|webm|mov|m4v|avi|mkv|mpeg'
                     || '|mpg|3gp|3g2|flv|wmv|ogv)([,/;?#&%]|$)');
  return v_gate ~* 'res\.cloudinary\.com/dz6aer3tp/video/upload/'
     and (v_video_ext or v_video_f)
     and v_gate !~* ('(^|[/,;])f_(mp3|wav|ogg|oga|m4a|aac|flac|opus'
                     || '|weba|jpg|jpeg|png|webp|avif|heic|heif|bmp'
                     || '|tiff?|gif|svgz?)([,/;?#&%]|$)')
     and (v_video_f
          or v_gate !~* ('(\.|%2e)(mp3|wav|ogg|oga|m4a|aac|flac|opus'
                     || '|weba|jpg|jpeg|png|webp|avif|heic|heif|bmp'
                     || '|tiff?|gif|svgz?)([/?#;&%]|$)'));
end;
$$;

-- Áudio de voz: o Cloudinary trata áudio como recurso de vídeo,
-- então a URL legítima é .../video/upload/... com extensão de
-- áudio (voz.webm/mp3/m4a/ogg/opus/wav/aac/flac/oga/weba) ou
-- conversão f_<áudio>. Vídeo de verdade (.mp4/.mov/f_mp4)
-- disfarçado de media_type='audio' não passa; foto também não.
create or replace function public.falou_audio_url_ok(p_url text)
returns boolean
language plpgsql
immutable
as $$
declare
  v_gate text;
  v_pass integer;
  v_audio_ext boolean;
  v_audio_f boolean;
begin
  if not public.falou_media_url_ok(p_url) then
    return false;
  end if;
  v_gate := lower(p_url);
  for v_pass in 1..3 loop
    v_gate := replace(v_gate, '%25', '%');
    v_gate := replace(v_gate, '%2e', '.');
    v_gate := replace(v_gate, '%2f', '/');
    v_gate := replace(v_gate, '%3a', ':');
    v_gate := replace(v_gate, '%5f', '_');
    v_gate := replace(v_gate, '%2c', ',');
    v_gate := replace(v_gate, '%3b', ';');
    v_gate := replace(v_gate, '%3f', '?');
    v_gate := replace(v_gate, '%23', '#');
    v_gate := replace(v_gate, '%26', '&');
  end loop;
  v_audio_ext := v_gate ~* ('(\.|%2e)(mp3|wav|ogg|oga|m4a|aac|flac'
                     || '|opus|weba|webm)([/?#;&%]|$)');
  v_audio_f := v_gate ~* ('(^|[/,;])f_(mp3|wav|ogg|oga|m4a|aac|flac'
                     || '|opus|weba|webm)([,/;?#&%]|$)');
  return v_gate ~* 'res\.cloudinary\.com/dz6aer3tp/video/upload/'
     and (v_audio_ext or v_audio_f)
     and v_gate !~* ('(^|[/,;])f_(mp4|mov|m4v|avi|mkv|mpeg|mpg|3gp'
                     || '|3g2|flv|wmv|ogv|jpg|jpeg|png|webp|avif|heic'
                     || '|heif|bmp|tiff?|gif|svgz?)([,/;?#&%]|$)')
     and (v_audio_f
          or v_gate !~* ('(\.|%2e)(mp4|mov|m4v|avi|mkv|mpeg|mpg|3gp'
                     || '|3g2|flv|wmv|ogv|jpg|jpeg|png|webp|avif|heic'
                     || '|heif|bmp|tiff?|gif|svgz?)([/?#;&%]|$)'));
end;
$$;

-- Coerência media_type x URL do Momento (text sem mídia).
create or replace function public.falou_moment_media_ok(
  p_media_type text, p_url text)
returns boolean
language sql
immutable
as $$
  select case lower(btrim(coalesce(p_media_type, '')))
    when 'text' then p_url is null
    when 'image' then public.falou_photo_url_ok(p_url)
    when 'video' then public.falou_video_url_ok(p_url)
    when 'audio' then public.falou_audio_url_ok(p_url)
    else false
  end;
$$;

-- Nível coerente com o cliente (src/lib/level.ts): subir de N para
-- N+1 custa 100*N XP, ou seja nível L começa em 50*L*(L-1) XP.
-- Inversão fechada com epsilon contra erro de raiz em limiar
-- exato; clamp 1–1000 igual ao clamp do perfil.
create or replace function public.falou_level_from_xp(p_xp integer)
returns integer
language sql
immutable
as $$
  select least(1000, greatest(1,
    floor((50 + sqrt(2500
             + 200 * greatest(coalesce(p_xp, 0), 0)::numeric))
          / 100 + 0.000000001)::integer));
$$;

revoke all on function public.falou_media_url_ok(text)
  from public, anon, authenticated;
revoke all on function public.falou_safe_image_url(text)
  from public, anon, authenticated;
revoke all on function public.falou_story_photo_ok(text)
  from public, anon, authenticated;
revoke all on function public.falou_audio_url_ok(text)
  from public, anon, authenticated;
revoke all on function public.falou_photo_url_ok(text)
  from public, anon, authenticated;
revoke all on function public.falou_video_url_ok(text)
  from public, anon, authenticated;
revoke all on function public.falou_moment_media_ok(text, text)
  from public, anon, authenticated;
revoke all on function public.falou_level_from_xp(integer)
  from public, anon, authenticated;
create or replace function public.falou_country_name(p_country text)
returns text
language sql
immutable
as $$
  select v.name
    from (values
    ('AD', 'Andorra'), ('AE', 'Emirados Árabes Unidos'), ('AF', 'Afeganistão'),
    ('AG', 'Antígua e Barbuda'), ('AI', 'Anguila'), ('AL', 'Albânia'),
    ('AM', 'Armênia'), ('AO', 'Angola'), ('AQ', 'Antártida'),
    ('AR', 'Argentina'), ('AS', 'Samoa Americana'), ('AT', 'Áustria'),
    ('AU', 'Austrália'), ('AW', 'Aruba'), ('AX', 'Ilhas Aland'),
    ('AZ', 'Azerbaijão'), ('BA', 'Bósnia e Herzegovina'), ('BB', 'Barbados'),
    ('BD', 'Bangladesh'), ('BE', 'Bélgica'), ('BF', 'Burquina Faso'),
    ('BG', 'Bulgária'), ('BH', 'Barein'), ('BI', 'Burundi'),
    ('BJ', 'Benin'), ('BL', 'São Bartolomeu'), ('BM', 'Bermudas'),
    ('BN', 'Brunei'), ('BO', 'Bolívia'), ('BQ', 'Países Baixos Caribenhos'),
    ('BR', 'Brasil'), ('BS', 'Bahamas'), ('BT', 'Butão'),
    ('BV', 'Ilha Bouvet'), ('BW', 'Botsuana'), ('BY', 'Bielorrússia'),
    ('BZ', 'Belize'), ('CA', 'Canadá'), ('CC', 'Ilhas Cocos (Keeling)'),
    ('CD', 'Congo - Kinshasa'), ('CF', 'República Centro-Africana'), ('CG', 'República do Congo'),
    ('CH', 'Suíça'), ('CI', 'Costa do Marfim'), ('CK', 'Ilhas Cook'),
    ('CL', 'Chile'), ('CM', 'Camarões'), ('CN', 'China'),
    ('CO', 'Colômbia'), ('CR', 'Costa Rica'), ('CU', 'Cuba'),
    ('CV', 'Cabo Verde'), ('CW', 'Curaçao'), ('CX', 'Ilha Christmas'),
    ('CY', 'Chipre'), ('CZ', 'Tchéquia'), ('DE', 'Alemanha'),
    ('DJ', 'Djibuti'), ('DK', 'Dinamarca'), ('DM', 'Dominica'),
    ('DO', 'República Dominicana'), ('DZ', 'Argélia'), ('EC', 'Equador'),
    ('EE', 'Estônia'), ('EG', 'Egito'), ('EH', 'Saara Ocidental'),
    ('ER', 'Eritreia'), ('ES', 'Espanha'), ('ET', 'Etiópia'),
    ('FI', 'Finlândia'), ('FJ', 'Fiji'), ('FK', 'Ilhas Malvinas'),
    ('FM', 'Micronésia'), ('FO', 'Ilhas Faroé'), ('FR', 'França'),
    ('GA', 'Gabão'), ('GB', 'Reino Unido'), ('GD', 'Granada'),
    ('GE', 'Geórgia'), ('GF', 'Guiana Francesa'), ('GG', 'Guernsey'),
    ('GH', 'Gana'), ('GI', 'Gibraltar'), ('GL', 'Groenlândia'),
    ('GM', 'Gâmbia'), ('GN', 'Guiné'), ('GP', 'Guadalupe'),
    ('GQ', 'Guiné Equatorial'), ('GR', 'Grécia'), ('GS', 'Ilhas Geórgia do Sul e Sandwich do Sul'),
    ('GT', 'Guatemala'), ('GU', 'Guam'), ('GW', 'Guiné-Bissau'),
    ('GY', 'Guiana'), ('HK', 'Hong Kong, RAE da China'), ('HM', 'Ilhas Heard e McDonald'),
    ('HN', 'Honduras'), ('HR', 'Croácia'), ('HT', 'Haiti'),
    ('HU', 'Hungria'), ('ID', 'Indonésia'), ('IE', 'Irlanda'),
    ('IL', 'Israel'), ('IM', 'Ilha de Man'), ('IN', 'Índia'),
    ('IO', 'Território Britânico do Oceano Índico'), ('IQ', 'Iraque'), ('IR', 'Irã'),
    ('IS', 'Islândia'), ('IT', 'Itália'), ('JE', 'Jersey'),
    ('JM', 'Jamaica'), ('JO', 'Jordânia'), ('JP', 'Japão'),
    ('KE', 'Quênia'), ('KG', 'Quirguistão'), ('KH', 'Camboja'),
    ('KI', 'Quiribati'), ('KM', 'Comores'), ('KN', 'São Cristóvão e Névis'),
    ('KP', 'Coreia do Norte'), ('KR', 'Coreia do Sul'), ('KW', 'Kuwait'),
    ('KY', 'Ilhas Cayman'), ('KZ', 'Cazaquistão'), ('LA', 'Laos'),
    ('LB', 'Líbano'), ('LC', 'Santa Lúcia'), ('LI', 'Liechtenstein'),
    ('LK', 'Sri Lanka'), ('LR', 'Libéria'), ('LS', 'Lesoto'),
    ('LT', 'Lituânia'), ('LU', 'Luxemburgo'), ('LV', 'Letônia'),
    ('LY', 'Líbia'), ('MA', 'Marrocos'), ('MC', 'Mônaco'),
    ('MD', 'Moldávia'), ('ME', 'Montenegro'), ('MF', 'São Martinho'),
    ('MG', 'Madagascar'), ('MH', 'Ilhas Marshall'), ('MK', 'Macedônia do Norte'),
    ('ML', 'Mali'), ('MM', 'Mianmar (Birmânia)'), ('MN', 'Mongólia'),
    ('MO', 'Macau, RAE da China'), ('MP', 'Ilhas Marianas do Norte'), ('MQ', 'Martinica'),
    ('MR', 'Mauritânia'), ('MS', 'Montserrat'), ('MT', 'Malta'),
    ('MU', 'Maurício'), ('MV', 'Maldivas'), ('MW', 'Malaui'),
    ('MX', 'México'), ('MY', 'Malásia'), ('MZ', 'Moçambique'),
    ('NA', 'Namíbia'), ('NC', 'Nova Caledônia'), ('NE', 'Níger'),
    ('NF', 'Ilha Norfolk'), ('NG', 'Nigéria'), ('NI', 'Nicarágua'),
    ('NL', 'Países Baixos'), ('NO', 'Noruega'), ('NP', 'Nepal'),
    ('NR', 'Nauru'), ('NU', 'Niue'), ('NZ', 'Nova Zelândia'),
    ('OM', 'Omã'), ('PA', 'Panamá'), ('PE', 'Peru'),
    ('PF', 'Polinésia Francesa'), ('PG', 'Papua-Nova Guiné'), ('PH', 'Filipinas'),
    ('PK', 'Paquistão'), ('PL', 'Polônia'), ('PM', 'São Pedro e Miquelão'),
    ('PN', 'Ilhas Pitcairn'), ('PR', 'Porto Rico'), ('PS', 'Territórios palestinos'),
    ('PT', 'Portugal'), ('PW', 'Palau'), ('PY', 'Paraguai'),
    ('QA', 'Catar'), ('RE', 'Reunião'), ('RO', 'Romênia'),
    ('RS', 'Sérvia'), ('RU', 'Rússia'), ('RW', 'Ruanda'),
    ('SA', 'Arábia Saudita'), ('SB', 'Ilhas Salomão'), ('SC', 'Seicheles'),
    ('SD', 'Sudão'), ('SE', 'Suécia'), ('SG', 'Singapura'),
    ('SH', 'Santa Helena'), ('SI', 'Eslovênia'), ('SJ', 'Svalbard e Jan Mayen'),
    ('SK', 'Eslováquia'), ('SL', 'Serra Leoa'), ('SM', 'San Marino'),
    ('SN', 'Senegal'), ('SO', 'Somália'), ('SR', 'Suriname'),
    ('SS', 'Sudão do Sul'), ('ST', 'São Tomé e Príncipe'), ('SV', 'El Salvador'),
    ('SX', 'Sint Maarten'), ('SY', 'Síria'), ('SZ', 'Essuatíni'),
    ('TC', 'Ilhas Turcas e Caicos'), ('TD', 'Chade'), ('TF', 'Territórios Franceses do Sul'),
    ('TG', 'Togo'), ('TH', 'Tailândia'), ('TJ', 'Tadjiquistão'),
    ('TK', 'Tokelau'), ('TL', 'Timor-Leste'), ('TM', 'Turcomenistão'),
    ('TN', 'Tunísia'), ('TO', 'Tonga'), ('TR', 'Turquia'),
    ('TT', 'Trinidad e Tobago'), ('TV', 'Tuvalu'), ('TW', 'Taiwan'),
    ('TZ', 'Tanzânia'), ('UA', 'Ucrânia'), ('UG', 'Uganda'),
    ('UM', 'Ilhas Menores Distantes dos EUA'), ('US', 'Estados Unidos'), ('UY', 'Uruguai'),
    ('UZ', 'Uzbequistão'), ('VA', 'Cidade do Vaticano'), ('VC', 'São Vicente e Granadinas'),
    ('VE', 'Venezuela'), ('VG', 'Ilhas Virgens Britânicas'), ('VI', 'Ilhas Virgens Americanas'),
    ('VN', 'Vietnã'), ('VU', 'Vanuatu'), ('WF', 'Wallis e Futuna'),
    ('WS', 'Samoa'), ('YE', 'Iêmen'), ('YT', 'Mayotte'),
    ('ZA', 'África do Sul'), ('ZM', 'Zâmbia'), ('ZW', 'Zimbábue'),
    ('--', 'Outro')
  ) as v (code, name)
   where upper(trim(coalesce(p_country, ''))) = v.code
      or upper(trim(coalesce(p_country, ''))) = upper(v.name)
   limit 1;
$$;


create or replace function public.falou_name_skeleton(p_name text)
returns text
language sql
immutable
as $$
  select regexp_replace(
    lower(translate(
      regexp_replace(coalesce(p_name, ''),
        '[\x00-\x1F\x7F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u0300-\u036F]',
        '', 'g'),
      'áàâãäéèêëíìîïóòôõöúùûüçñ',
      'aaaaaeeeeiiiiooooouuuucn')),
    '[^a-z0-9]+', '', 'g');
$$;

create or replace function public.falou_reserved_name(p_name text)
returns boolean
language sql
immutable
as $$
  select public.falou_name_skeleton(p_name) ~
    '^(fallou|fallouoficial|oficialfallou|fallouchat|fallouchatvoice|admin|administrador|administradora|staff|moderador|moderadora|suporte|oficial)[0-9]*$';
$$;

-- Gender nos dois formatos -> formato do cliente (minúsculo).
create or replace function public.falou_gender_norm(p_gender text)
returns text
language sql
immutable
as $$
  select case lower(btrim(coalesce(p_gender, '')))
    when 'masculino' then 'masculino'
    when 'feminino' then 'feminino'
    when 'outro' then 'outro'
    when 'prefiro-nao-dizer' then 'prefiro-nao-dizer'
    when 'prefiro não dizer' then 'prefiro-nao-dizer'
    else null
  end;
$$;

revoke all on function public.falou_country_name(text)
  from public, anon, authenticated;
revoke all on function public.falou_name_skeleton(text)
  from public, anon, authenticated;
revoke all on function public.falou_reserved_name(text)
  from public, anon, authenticated;
revoke all on function public.falou_gender_norm(text)
  from public, anon, authenticated;

-- O que falta para completar (regra do cadastro: só a bio é
-- opcional; nome, nascimento 18+, gênero, país, foto, pet, termos).
create or replace function public.falou_profile_missing(p public.profiles)
returns text[]
language plpgsql
stable
as $$
declare
  v_missing text[] := '{}';
begin
  if length(btrim(coalesce(p.display_name, ''))) < 2 then
    v_missing := array_append(v_missing, 'nome');
  end if;
  if p.birth_date is null
     or p.birth_date > current_date - interval '18 years'
     or p.birth_date < current_date - interval '100 years' then
    v_missing := array_append(v_missing, 'data de nascimento (18+)');
  end if;
  if public.falou_gender_norm(p.gender) is null then
    v_missing := array_append(v_missing, 'gênero');
  end if;
  if public.falou_country_name(p.country) is null then
    v_missing := array_append(v_missing, 'país');
  end if;
  if not public.falou_safe_image_url(p.avatar_url) then
    v_missing := array_append(v_missing, 'foto');
  end if;
  if coalesce(p.pet_id, '') not in
     ('astuto', 'carismatico', 'apaixonado', 'energetico',
      'misterioso', 'ousado') then
    v_missing := array_append(v_missing, 'pet');
  end if;
  if p.terms_accepted_at is null then
    v_missing := array_append(v_missing, 'termos');
  end if;
  return v_missing;
end;
$$;

create or replace function public.falou_is_complete(p_uid bigint)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_uid = 1 or exists (
    select 1 from public.profiles
     where uid = p_uid and registration_complete);
$$;

revoke all on function public.falou_profile_missing(public.profiles)
  from public, anon, authenticated;
revoke all on function public.falou_is_complete(bigint)
  from public, anon;
grant execute on function public.falou_is_complete(bigint)
  to authenticated;

-- ============ D. Clamp do perfil (sem coins) ============
-- Vale também para escrita da RPC (security definer): normaliza,
-- nunca inventa mérito/ban/panel. Gender escolhido e nascimento de
-- cadastro completo não mudam por escrita direta/RPC comum.
create or replace function public.falou_clamp_profile()
returns trigger
language plpgsql
as $$
declare
  v_gender text;
begin
  NEW.display_name := left(
    coalesce(nullif(btrim(regexp_replace(
      coalesce(NEW.display_name, ''),
      '[\x00-\x1F\x7F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]',
      '', 'g')), ''), 'Convidado'), 20);
  -- Nome reservado (Fallou Oficial/admin/staff...) só o UID 1:
  -- update/insert direto de outro UID volta ao nome anterior
  -- válido ou nasce 'Convidado'. Register já recusa com erro
  -- claro; aqui é a segunda camada, sem quebrar backfill do UID 1.
  if NEW.uid <> 1 and public.falou_reserved_name(NEW.display_name) then
    NEW.display_name := case
      when TG_OP = 'UPDATE'
           and length(btrim(coalesce(OLD.display_name, ''))) >= 2
           and not public.falou_reserved_name(OLD.display_name)
        then left(btrim(OLD.display_name), 20)
      else 'Convidado' end;
  end if;
  -- Foto/capa direta só URL segura e fora da lápide de remoção:
  -- avatar inválido/removido volta ao anterior válido ou null;
  -- capa é filtrada item a item (máx. 12). Foto NOVA diferente no
  -- register limpa a lápide no mesmo update, então passa; a mesma
  -- URL removida nunca ressuscita por update direto nem sync.
  if NEW.avatar_url is not null
     and (not public.falou_safe_image_url(NEW.avatar_url)
          or coalesce(NEW.avatar_url = NEW.photo_removed_avatar_url,
                      false)
          or NEW.avatar_url = any (coalesce(
               NEW.photo_removed_cover_photos, '{}'))) then
    NEW.avatar_url := case
      when TG_OP = 'UPDATE' and OLD.avatar_url is not null
           and public.falou_safe_image_url(OLD.avatar_url)
           and not coalesce(
                 OLD.avatar_url = NEW.photo_removed_avatar_url, false)
           and not (OLD.avatar_url = any (coalesce(
                      NEW.photo_removed_cover_photos, '{}')))
        then OLD.avatar_url
      else null end;
  end if;
  if NEW.cover_photos is not null then
    NEW.cover_photos := (
      select coalesce(array_agg(u order by ord), '{}')
        from unnest(NEW.cover_photos) with ordinality as c(u, ord)
       where ord <= 12
         and public.falou_safe_image_url(u)
         and not coalesce(u = NEW.photo_removed_avatar_url, false)
         and not (u = any (coalesce(
                    NEW.photo_removed_cover_photos, '{}'))));
  end if;
  NEW.bio := nullif(left(btrim(coalesce(NEW.bio, '')), 140), '');
  NEW.xp := least(greatest(coalesce(NEW.xp, 0), 0), 100000000);
  NEW.level := least(greatest(coalesce(NEW.level, 1), 1), 1000);
  if NEW.avatar_color is null
     or NEW.avatar_color !~ '^#[0-9A-Fa-f]{6}$' then
    NEW.avatar_color := '#7C5CFF';
  end if;
  NEW.is_admin := NEW.uid between 1 and 50;
  -- display_tag/gênero: como já eram, sem mexer neste refinamento
  -- (display_tag só UID 1; gênero whitelist + imutável abaixo).
  if NEW.uid <> 1 then
    if NEW.equipped_frame = 'frame-oficial' then
      NEW.equipped_frame := null;
    end if;
    NEW.display_tag := null;
  end if;

  v_gender := public.falou_gender_norm(NEW.gender);
  if TG_OP = 'UPDATE'
     and public.falou_gender_norm(OLD.gender) is not null then
    NEW.gender := public.falou_gender_norm(OLD.gender);
  else
    NEW.gender := v_gender;
  end if;

  -- Nascimento imutável em dois passos: congela se o cadastro já
  -- estava completo OU se o marcador registration_completed_at já
  -- existe. Remover avatar/país (incompleta de novo), trocar o
  -- nascimento e restaurar NÃO destrava: o marcador fica.
  if TG_OP = 'UPDATE'
     and (OLD.registration_complete
          or OLD.registration_completed_at is not null)
     and NEW.birth_date is distinct from OLD.birth_date then
    NEW.birth_date := OLD.birth_date;
  end if;
  if NEW.birth_date is not null
     and NEW.birth_date <= current_date - interval '18 years'
     and NEW.birth_date >= current_date - interval '100 years' then
    NEW.age := extract(year from age(current_date, NEW.birth_date))::int;
  elsif NEW.birth_date is not null then
    -- Nascimento fora de 18–100 não vira idade nem completa.
    NEW.age := null;
  elsif NEW.age is not null and (NEW.age < 18 or NEW.age > 100) then
    NEW.age := null;
  end if;

  if NEW.country is not null then
    NEW.country := coalesce(public.falou_country_name(NEW.country),
                            case when TG_OP = 'UPDATE'
                                 then OLD.country else null end);
  end if;
  if NEW.pet_id is not null and NEW.pet_id not in
     ('astuto', 'carismatico', 'apaixonado', 'energetico',
      'misterioso', 'ousado') then
    NEW.pet_id := case when TG_OP = 'UPDATE' then OLD.pet_id else null end;
  end if;
  if NEW.interests is not null then
    NEW.interests := (select coalesce(array_agg(left(i, 30)
                        order by ord), '{}')
                        from unnest(NEW.interests)
                          with ordinality as u(i, ord)
                       where ord <= 12);
  end if;
  if NEW.tags is not null then
    NEW.tags := (select coalesce(array_agg(left(t, 30)
                    order by ord), '{}')
                    from unnest(NEW.tags)
                      with ordinality as u(t, ord)
                   where ord <= 10);
  end if;

  -- Bubble/language/vibe em whitelist do cliente; age_range com
  -- teto. Valor fora da lista volta ao anterior válido ou null
  -- (register já recusa language/vibe inválidos com erro claro;
  -- aqui é a segunda camada para update direto/sync legado).
  -- Bubble nova no catálogo exige entrar nesta lista.
  if NEW.equipped_bubble is not null
     and NEW.equipped_bubble not in (
       'bubble-default', 'bubble-green', 'bubble-purple',
       'bubble-pink', 'bubble-fofo', 'bubble-ouro', 'bubble-neon',
       'bubble-natal') then
    NEW.equipped_bubble := case
      when TG_OP = 'UPDATE' and OLD.equipped_bubble in (
        'bubble-default', 'bubble-green', 'bubble-purple',
        'bubble-pink', 'bubble-fofo', 'bubble-ouro', 'bubble-neon',
        'bubble-natal')
        then OLD.equipped_bubble
      else null end;
  end if;
  NEW.language := case NEW.language
    when 'pt-BR' then 'Português'
    when 'en' then 'English'
    when 'es' then 'Español'
    else NEW.language end;
  if NEW.language is not null
     and NEW.language not in ('Português', 'English', 'Español') then
    NEW.language := case
      when TG_OP = 'UPDATE'
           and OLD.language in ('Português', 'English', 'Español')
        then OLD.language
      else null end;
  end if;
  if NEW.vibe is not null
     and NEW.vibe not in
       ('Descontraída', 'Romântica', 'Festa', 'Calma') then
    NEW.vibe := case
      when TG_OP = 'UPDATE'
           and OLD.vibe in
             ('Descontraída', 'Romântica', 'Festa', 'Calma')
        then OLD.vibe
      else null end;
  end if;
  NEW.age_range :=
    nullif(left(btrim(coalesce(NEW.age_range, '')), 20), '');

  -- Termos: versão inválida (formato/data impossível/fora da
  -- janela) não grava por update direto; mesma versão ou mais
  -- antiga não renova terms_accepted_at nem rebaixa a versão;
  -- versão mais nova aceita agora; aceite futuro é capado.
  if NEW.terms_version is null then
    if TG_OP = 'UPDATE' and OLD.terms_version is not null then
      NEW.terms_version := OLD.terms_version;
      NEW.terms_accepted_at := OLD.terms_accepted_at;
    end if;
  elsif NEW.terms_version !~ '^\d{4}-\d{2}-\d{2}$' then
    NEW.terms_version := case
      when TG_OP = 'UPDATE'
           and OLD.terms_version ~ '^\d{4}-\d{2}-\d{2}$'
           and OLD.terms_version is distinct from NEW.terms_version
        then OLD.terms_version else null end;
    NEW.terms_accepted_at := case
      when NEW.terms_version is not null then OLD.terms_accepted_at
      else null end;
  else
    declare
      v_terms_date date;
    begin
      begin
        v_terms_date := NEW.terms_version::date;
      exception when others then
        v_terms_date := null;
      end;
      if v_terms_date is null
         or v_terms_date < date '2026-12-14'
         or v_terms_date > current_date + 1 then
        NEW.terms_version := case
          when TG_OP = 'UPDATE'
               and OLD.terms_version ~ '^\d{4}-\d{2}-\d{2}$'
               and OLD.terms_version is distinct from NEW.terms_version
            then OLD.terms_version else null end;
        NEW.terms_accepted_at := case
          when NEW.terms_version is not null
            then OLD.terms_accepted_at
          else null end;
      elsif TG_OP = 'UPDATE'
            and OLD.terms_version ~ '^\d{4}-\d{2}-\d{2}$'
            and NEW.terms_version <= OLD.terms_version then
        NEW.terms_version := OLD.terms_version;
        NEW.terms_accepted_at := OLD.terms_accepted_at;
      elsif TG_OP = 'UPDATE'
            and OLD.terms_version ~ '^\d{4}-\d{2}-\d{2}$'
            and NEW.terms_version > OLD.terms_version then
        NEW.terms_accepted_at := now();
      end if;
    end;
  end if;
  if NEW.terms_accepted_at is not null
     and NEW.terms_accepted_at > now() then
    NEW.terms_accepted_at := now();
  end if;

  -- last_seen <-> last_seen_at: quem mudou manda; os dois mudaram,
  -- fica o mais recente; insert nasce com os dois iguais.
  if TG_OP = 'INSERT' then
    NEW.last_seen_at := greatest(NEW.last_seen_at, NEW.last_seen);
    NEW.last_seen := NEW.last_seen_at;
  elsif NEW.last_seen_at is distinct from OLD.last_seen_at
        and NEW.last_seen is not distinct from OLD.last_seen then
    NEW.last_seen := NEW.last_seen_at;
  elsif NEW.last_seen is distinct from OLD.last_seen
        and NEW.last_seen_at is not distinct from OLD.last_seen_at then
    NEW.last_seen_at := NEW.last_seen;
  else
    NEW.last_seen_at := greatest(NEW.last_seen_at, NEW.last_seen);
    NEW.last_seen := NEW.last_seen_at;
  end if;
  -- Presença futura não existe: capa em now() nos dois aliases.
  if NEW.last_seen_at is not null and NEW.last_seen_at > now() then
    NEW.last_seen_at := now();
    NEW.last_seen := now();
  end if;

  NEW.registration_complete :=
    NEW.uid = 1
    or cardinality(public.falou_profile_missing(NEW)) = 0;
  -- Marcador "já completou um dia": nasce ao completar (insert ou
  -- update, inclusive backfill da ponte), nunca é limpo nem
  -- adiantado/atrasado por escrita posterior, e não nasce em
  -- cadastro incompleto (nem forjado no insert). OLD completo sem
  -- marcador (linha legada) ganha o marcador mesmo se este update
  -- a deixar incompleta — é o que fecha o desvio em dois passos.
  if TG_OP = 'UPDATE'
     and OLD.registration_completed_at is not null then
    NEW.registration_completed_at := OLD.registration_completed_at;
  elsif NEW.registration_complete
        or (TG_OP = 'UPDATE' and OLD.registration_complete) then
    NEW.registration_completed_at :=
      least(coalesce(NEW.registration_completed_at, now()), now());
  else
    NEW.registration_completed_at := null;
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_clamp_profile on public.profiles;
create trigger falou_clamp_profile
  before insert or update on public.profiles
  for each row execute function public.falou_clamp_profile();

-- Trigger de clamp legado com outro nome: a função ganha ESTE
-- corpo (se algo a reanexar, não diverge) e o TRIGGER legado é
-- dropado explicitamente abaixo — só o canônico executa, sem
-- clamp duplicado no backfill nem em escrita futura.
do $$
declare
  r record;
  v_def text := pg_get_functiondef(
    'public.falou_clamp_profile()'::regprocedure);
begin
  for r in
    select distinct p.proname
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_proc p on p.oid = t.tgfoid
      join pg_namespace n on n.oid = p.pronamespace
     where not t.tgisinternal and c.relname = 'profiles'
       and n.nspname = 'public'
       and p.proname ilike '%clamp%'
       and p.proname <> 'falou_clamp_profile'
       and p.pronargs = 0
  loop
    execute regexp_replace(v_def,
      '^CREATE OR REPLACE FUNCTION public\.falou_clamp_profile\(\)',
      'CREATE OR REPLACE FUNCTION public.' || quote_ident(r.proname)
        || '()');
  end loop;
end;
$$;

do $$
declare
  r record;
begin
  for r in
    select t.tgname
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_proc p on p.oid = t.tgfoid
      join pg_namespace n on n.oid = p.pronamespace
     where not t.tgisinternal and c.relname = 'profiles'
       and n.nspname = 'public'
       and p.proname ilike '%clamp%'
       and t.tgname <> 'falou_clamp_profile'
  loop
    execute format('drop trigger %I on public.profiles', r.tgname);
  end loop;
end;
$$;

-- Backfill sem apagar: gender minúsculo, last_seen sincronizado e
-- capado, foto/capa legada não-foto limpa pelo clamp, bubble/
-- language/vibe/age_range/terms fora do limite saneados pelo
-- clamp, completude recalculada (UID 1 sempre completo; quem já
-- cumpre tudo nasce completo, o resto completa no próximo login).
update public.profiles p
   set gender = public.falou_gender_norm(p.gender),
       last_seen_at = least(
         greatest(p.last_seen_at, p.last_seen), now()),
       last_seen = least(
         greatest(p.last_seen_at, p.last_seen), now()),
       avatar_url = p.avatar_url,
       cover_photos = p.cover_photos,
       equipped_bubble = p.equipped_bubble,
       language = p.language,
       vibe = p.vibe,
       age_range = p.age_range,
       terms_version = p.terms_version
 where p.gender is distinct from public.falou_gender_norm(p.gender)
    or p.last_seen_at is distinct from least(
         greatest(p.last_seen_at, p.last_seen), now())
    or p.last_seen is distinct from least(
         greatest(p.last_seen_at, p.last_seen), now())
    or (p.avatar_url is not null
        and not public.falou_safe_image_url(p.avatar_url))
    or exists (select 1 from unnest(coalesce(p.cover_photos, '{}')) u
                where not public.falou_safe_image_url(u))
    or (p.equipped_bubble is not null
        and p.equipped_bubble not in (
          'bubble-default', 'bubble-green', 'bubble-purple',
          'bubble-pink', 'bubble-fofo', 'bubble-ouro',
          'bubble-neon', 'bubble-natal'))
    or (p.language is not null
        and p.language not in ('Português', 'English', 'Español'))
    or (p.vibe is not null
        and p.vibe not in
          ('Descontraída', 'Romântica', 'Festa', 'Calma'))
    or length(coalesce(p.age_range, '')) > 20
    or (p.terms_version is not null
        and p.terms_version !~ '^\d{4}-\d{2}-\d{2}$')
    or p.terms_accepted_at > now();
update public.profiles p
   set registration_complete =
     (p.uid = 1 or cardinality(public.falou_profile_missing(p)) = 0)
 where p.registration_complete is distinct from
     (p.uid = 1 or cardinality(public.falou_profile_missing(p)) = 0);
-- Backfill do marcador: todo perfil completo na aplicação da 087
-- nasce com registration_completed_at (o clamp preserva quem já
-- tinha). Incompleto sem marcador continua sem: completar depois
-- grava pelo clamp/register, e aí o nascimento congela.
update public.profiles p
   set registration_completed_at = now()
 where p.registration_complete
   and p.registration_completed_at is null;

-- ============ E. register_profile: cadastro só por RPC ============
-- 13 parâmetros do cliente atual + p_requested_uid (default null):
-- chamada antiga com 13 nomes resolve aqui sem ambiguidade.
-- UID/e-mail/auth_id/created_at são do servidor, nunca do parâmetro
-- (p_requested_uid só preserva UID comum livre já chamado da
-- sequência — caso Lago 100000 — ou é ignorado alocando da sequência).
create or replace function public.register_profile(
  p_display_name text default null,
  p_birth_date date default null,
  p_gender text default null,
  p_country text default null,
  p_avatar_url text default null,
  p_pet_id text default null,
  p_bio text default null,
  p_terms_version text default null,
  p_interests text[] default null,
  p_language text default null,
  p_vibe text default null,
  p_avatar_color text default null,
  p_hide_age boolean default null,
  p_requested_uid bigint default null
)
returns table (uid bigint, complete boolean, missing text[])
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_auth uuid := auth.uid();
  v_session_email text;
  v_confirmed_email text;
  v_auth_created_at timestamptz;
  v_provider text;
  v_is_owner boolean;
  v_name text;
  v_gender text;
  v_country text;
  v_avatar text;
  prof public.profiles%rowtype;
  v_found boolean := false;
  v_uid bigint;
  v_seq_last bigint;
  v_seq_called boolean;
  v_seq_floor bigint;
  v_bridge_applied_at timestamptz;
  v_terms_date date;
  v_missing text[];
  v_attempt integer;
begin
  if v_auth is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para se cadastrar.'
      using errcode = '42501';
  end if;
  select lower(btrim(coalesce(u.email, ''))), u.created_at,
         coalesce(u.raw_app_meta_data ->> 'provider', 'email')
    into v_session_email, v_auth_created_at, v_provider
    from auth.users u
   where u.id = v_auth;
  if v_session_email is null or v_session_email = '' then
    raise exception 'Sessão sem e-mail real: cadastro recusado.'
      using errcode = '42501';
  end if;
  if v_provider not in ('email', 'google') then
    v_provider := 'email';
  end if;
  v_confirmed_email := public.falou_confirmed_auth_email();
  v_is_owner := v_confirmed_email = 'gabrieln0661@gmail.com';

  -- Uma conta por sessão/e-mail, sem corrida entre aparelhos.
  perform pg_advisory_xact_lock(
    hashtext('fallou-register-087-' || v_session_email));
  -- Mesmo UID pedido em dois aparelhos/sessões: serializa também
  -- pelo pedido (o retry abaixo cobre quem não pediu igual).
  if p_requested_uid is not null and p_requested_uid >= 100000 then
    perform pg_advisory_xact_lock(
      hashtext('fallou-register-uid-' || p_requested_uid::text));
  end if;

  -- Existente por auth_id OU e-mail da sessão. Os dois apontando
  -- para linhas diferentes = conflito: falha fechado, sem merge
  -- silencioso de conta (diagnóstico do painel resolve).
  if (select count(distinct p.uid) from public.profiles p
       where p.auth_id = v_auth
          or lower(btrim(coalesce(p.email, ''))) = v_session_email) > 1 then
    raise exception 'Sessão e e-mail apontam para perfis diferentes: vínculo precisa de diagnóstico do painel.'
      using errcode = '42501';
  end if;
  select * into prof
    from public.profiles p
   where p.auth_id = v_auth
      or lower(btrim(coalesce(p.email, ''))) = v_session_email
   order by (p.auth_id = v_auth) desc, p.uid
   limit 1
   for update;
  v_found := found;

  if v_found then
    -- Relink seguro: e-mail confirmado igual pode trocar o auth_id;
    -- auth_id já igual é idempotente. Sem confirmação, só a regra
    -- estreita abaixo (comum, recente, mesmo e-mail).
    if prof.auth_id is not null and prof.auth_id <> v_auth
       and v_confirmed_email is null then
      raise exception 'Este e-mail já está vinculado a outra sessão.'
        using errcode = '42501';
    end if;
    if lower(btrim(coalesce(prof.email, ''))) <> ''
       and lower(btrim(prof.email)) <> v_session_email then
      raise exception 'E-mail da sessão não confere com o perfil.'
        using errcode = '42501';
    end if;
    if prof.uid = 1 and not v_is_owner then
      raise exception 'O UID 1 só é do dono confirmado.'
        using errcode = '42501';
    end if;
    if v_is_owner and prof.uid <> 1 then
      raise exception 'A conta do dono só grava como UID 1: perfil comum do dono precisa de diagnóstico do painel, nada foi criado.'
        using errcode = '42501';
    end if;
  end if;

  -- Não confirmado: só estreito, recente e comum. Nunca UID 1/staff,
  -- nunca perfil antigo, nunca e-mail divergente.
  if v_confirmed_email is null then
    if v_session_email = 'gabrieln0661@gmail.com'
       or p_requested_uid between 1 and 50
       or v_auth_created_at is null
       or v_auth_created_at < now() - interval '7 days'
       or (v_found and (prof.uid <= 50
                        or prof.created_at is null
                        or prof.created_at < now() - interval '7 days'
                        or (prof.auth_id is not null
                            and prof.auth_id <> v_auth))) then
      raise exception 'E-mail da sessão não confirmado.'
        using errcode = '42501';
    end if;
  end if;
  if p_requested_uid = 1 and not v_is_owner then
    raise exception 'O UID 1 só é do dono confirmado.'
      using errcode = '42501';
  end if;
  -- Staff EXISTENTE próprio confirmado pedindo o próprio UID
  -- completa idempotente (não confirmado já caiu na regra estreita
  -- acima, que recusa faixa 2–50). Novo/impostor: perfil não
  -- achado por auth/e-mail, ou achado com outro UID, recusa —
  -- staff novo é impossível por aqui.
  if p_requested_uid between 2 and 50
     and (not v_found or prof.uid is distinct from p_requested_uid) then
    raise exception 'UID de equipe não nasce pelo cadastro: staff novo é impossível por aqui.'
      using errcode = '42501';
  end if;

  -- Valida o que veio (ausente = mantém o que já tinha).
  v_name := nullif(btrim(regexp_replace(
    coalesce(p_display_name, ''),
    '[\x00-\x1F\x7F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]',
    '', 'g')), '');
  if v_name is not null then
    v_name := left(v_name, 20);
    if length(v_name) < 2 then
      raise exception 'Nome precisa de pelo menos 2 letras.';
    end if;
    if coalesce(prof.uid, p_requested_uid, 0) <> 1
       and not v_is_owner
       and public.falou_reserved_name(v_name) then
      raise exception 'Esse nome é reservado ao Fallou Oficial.'
        using errcode = '42501';
    end if;
  end if;
  if p_birth_date is not null
     and (p_birth_date > current_date - interval '18 years'
          or p_birth_date < current_date - interval '100 years') then
    raise exception 'O Fallou é só para maiores de 18 anos.'
      using errcode = '42501';
  end if;
  if p_gender is not null then
    v_gender := public.falou_gender_norm(p_gender);
    if v_gender is null then
      raise exception 'Gênero inválido.' using errcode = '42501';
    end if;
  end if;
  if p_country is not null then
    v_country := public.falou_country_name(p_country);
    if v_country is null then
      raise exception 'País inválido: escolha um país da lista.'
        using errcode = '42501';
    end if;
  end if;
  if p_avatar_url is not null then
    -- Foto estrita: video/upload ou .mp4 não é foto de perfil.
    if not public.falou_safe_image_url(p_avatar_url) then
      raise exception 'Foto inválida: envie a foto pelo aplicativo.'
        using errcode = '42501';
    end if;
    v_avatar := p_avatar_url;
    -- Foto removida pela staff não ressuscita pelo sync/cadastro:
    -- mesma URL removida é ignorada; foto nova diferente entra e
    -- limpa a lápide no update abaixo.
    if v_found and prof.photo_removed_at is not null
       and (v_avatar = prof.photo_removed_avatar_url
            or v_avatar = any (coalesce(
                 prof.photo_removed_cover_photos, '{}'))) then
      v_avatar := null;
    end if;
  end if;
  if p_pet_id is not null and p_pet_id not in
     ('astuto', 'carismatico', 'apaixonado', 'energetico',
      'misterioso', 'ousado') then
    raise exception 'Pet inválido.' using errcode = '42501';
  end if;
  if p_terms_version is not null then
    -- Data impossível (2026-02-30) vira a mesma recusa classificada,
    -- nunca o erro cru de cast para o cliente.
    v_terms_date := null;
    if p_terms_version ~ '^\d{4}-\d{2}-\d{2}$' then
      begin
        v_terms_date := p_terms_version::date;
      exception when others then
        v_terms_date := null;
      end;
    end if;
    if v_terms_date is null
       or v_terms_date < date '2026-12-14'
       or v_terms_date > current_date + 1 then
      raise exception 'Versão dos termos inválida: aceite os termos atuais.'
        using errcode = '42501';
    end if;
  end if;
  if p_language is not null and p_language not in
     ('Português', 'English', 'Español', 'pt-BR', 'en', 'es') then
    raise exception 'Idioma inválido.' using errcode = '42501';
  end if;
  if p_vibe is not null and p_vibe not in
     ('Descontraída', 'Romântica', 'Festa', 'Calma') then
    raise exception 'Vibe inválida.' using errcode = '42501';
  end if;
  if p_interests is not null
     and (cardinality(p_interests) > 12
          or exists (select 1 from unnest(p_interests) i
                      where i is null or length(i) > 30)) then
    raise exception 'Interesses demais ou longos demais.';
  end if;
  if v_found then
    if public.falou_gender_norm(prof.gender) is not null
       and v_gender is not null
       and v_gender <> public.falou_gender_norm(prof.gender) then
      raise exception 'O gênero é escolhido no cadastro e não pode ser alterado.'
        using errcode = '42501';
    end if;
    if (prof.registration_complete
        or prof.registration_completed_at is not null)
       and p_birth_date is not null
       and p_birth_date is distinct from prof.birth_date then
      raise exception 'A data de nascimento não pode ser alterada depois do cadastro.'
        using errcode = '42501';
    end if;
  end if;

  if not v_found then
    if v_is_owner then
      -- Dono confirmado é o UID 1 se livre; ocupado por outro
      -- e-mail/auth é erro honesto, nunca UID comum silencioso.
      if exists (select 1 from public.profiles p where p.uid = 1) then
        raise exception 'O UID 1 já existe ligado a outro e-mail: nada foi criado como usuário comum; diagnóstico do painel.'
          using errcode = '42501';
      end if;
      v_uid := 1;
    elsif p_requested_uid >= 100000
          and not exists (select 1 from public.profiles p
                           where p.uid = p_requested_uid) then
      -- Preserva pedido livre JÁ chamado da sequência (Lago:
      -- last_value=100000) SÓ para conta Auth que já existia na
      -- aplicação da 087 (created_at <= applied_at do estado
      -- privado da ponte). Conta nova pós-087 pedindo UID livre
      -- já chamado não faz squat: cai na alocação normal abaixo,
      -- com a mesma resposta de pedido ocupado/futuro (sem
      -- oráculo de quais UIDs estão livres/chamados). Existente
      -- por auth/e-mail nem chega aqui (caminho idempotente).
      select last_value, is_called into v_seq_last, v_seq_called
        from public.user_uid_seq;
      select applied_at into v_bridge_applied_at
        from public.falou_bridge_087_state
       where singleton;
      if v_seq_last is not null and v_seq_called
         and p_requested_uid <= v_seq_last
         and v_bridge_applied_at is not null
         and v_auth_created_at is not null
         and v_auth_created_at <= v_bridge_applied_at then
        v_uid := p_requested_uid;
      end if;
    end if;
    if v_uid is null then
      -- Sequência baixa (legado abaixo do piso, ou atrás do maior
      -- UID comum já gravado): avança com setval SÓ para frente,
      -- sob lock de alocação, nunca rebobina — o próximo nextval
      -- já nasce >= 100000 e acima de todo comum existente, sem
      -- churn de nextval pulando a faixa morta/ocupados.
      perform pg_advisory_xact_lock(
        hashtext('fallou-user-uid-seq-087'));
      select last_value, is_called into v_seq_last, v_seq_called
        from public.user_uid_seq;
      v_seq_floor := greatest(99999, coalesce(
        (select max(p.uid) from public.profiles p
          where p.uid >= 100000), 99999));
      if (case when v_seq_called then v_seq_last + 1
               else v_seq_last end) <= v_seq_floor then
        perform setval('public.user_uid_seq', v_seq_floor, true);
      end if;
      loop
        v_uid := nextval('public.user_uid_seq');
        exit when v_uid >= 100000
          and not exists (select 1 from public.profiles p
                           where p.uid = v_uid);
      end loop;
    end if;
    -- Mérito/ban/panel/lápide nascem zerados; is_admin só da faixa.
    -- Concorrência: unique_violation (mesmo requested_uid tomado
    -- entre a conferência e o insert, ou sequência colidindo) não
    -- vaza erro cru — realoca da sequência e tenta 1 vez mais.
    -- Se quem nasceu foi o próprio auth/e-mail, a recusa é clara e
    -- o retry do cliente cai no caminho existente idempotente.
    v_attempt := 0;
    loop
      v_attempt := v_attempt + 1;
      begin
    insert into public.profiles (
      uid, email, auth_id, display_name, provider, birth_date,
      gender, country, avatar_url, pet_id, bio, interests,
      language, vibe, avatar_color, hide_age, age, xp, level,
      is_admin, terms_accepted_at, terms_version, created_at,
      last_seen, last_seen_at, registration_complete,
      registration_completed_at,
      fallou_star_until, photo_removed_at, photo_removed_by,
      banned_at, banned_until, ban_reason, banned_by, ban_protocol,
      panel_revoked_at, panel_revoked_by, panel_revoked_reason
    ) values (
      v_uid, v_session_email, v_auth,
      coalesce(v_name, 'Convidado'), v_provider, p_birth_date,
      v_gender, v_country, v_avatar, p_pet_id,
      nullif(left(btrim(coalesce(p_bio, '')), 140), ''),
      coalesce(p_interests, '{}'),
      case p_language when 'en' then 'English'
                      when 'es' then 'Español'
                      when 'English' then 'English'
                      when 'Español' then 'Español'
                      else 'Português' end,
      coalesce(p_vibe, 'Descontraída'),
      case when p_avatar_color ~ '^#[0-9A-Fa-f]{6}$'
           then p_avatar_color else '#7C5CFF' end,
      coalesce(p_hide_age, false),
      case when p_birth_date is null then null
           else extract(year from age(current_date, p_birth_date))::int
      end,
      0, 1, v_uid between 1 and 50,
      case when p_terms_version is null then null else now() end,
      p_terms_version, now(), now(), now(), false, null,
      null, null, null, null, null, null, null, null,
      null, null, null
    )
    returning * into prof;
        exit;
      exception when unique_violation then
        if v_attempt >= 2 then
          raise exception 'Cadastro concorrente: tente de novo, nenhum dado foi apagado.'
            using errcode = '42501';
        end if;
        if exists (select 1 from public.profiles p
                    where p.auth_id = v_auth
                       or lower(btrim(coalesce(p.email, '')))
                          = v_session_email) then
          raise exception 'Conta já cadastrada nesta sessão: reabra o aplicativo para entrar.'
            using errcode = '42501';
        end if;
        -- UID tomado na corrida: realoca da sequência (nunca o
        -- mesmo pedido de novo, nunca UID de equipe/dono).
        loop
          v_uid := nextval('public.user_uid_seq');
          exit when v_uid >= 100000
            and not exists (select 1 from public.profiles p
                             where p.uid = v_uid);
        end loop;
      end;
    end loop;
  else
    v_uid := prof.uid;
    -- Existente: mérito/ban/panel/created_at preservados (não estão
    -- no SET); auth/e-mail relincam com a prova acima.
    update public.profiles p set
      auth_id = v_auth,
      email = v_session_email,
      display_name = coalesce(v_name, p.display_name),
      birth_date = coalesce(p_birth_date, p.birth_date),
      gender = coalesce(public.falou_gender_norm(p.gender), v_gender),
      country = coalesce(v_country, p.country),
      avatar_url = coalesce(v_avatar, p.avatar_url),
      -- Foto nova limpa SÓ a lápide do avatar. Capa removida segue
      -- removida (photo_removed_cover_photos intacto); at/by só
      -- limpam se não restar lápide de capa.
      photo_removed_at = case
        when v_avatar is not null
             and v_avatar is distinct from p.avatar_url
             and coalesce(
                   cardinality(p.photo_removed_cover_photos), 0) = 0
        then null else p.photo_removed_at end,
      photo_removed_by = case
        when v_avatar is not null
             and v_avatar is distinct from p.avatar_url
             and coalesce(
                   cardinality(p.photo_removed_cover_photos), 0) = 0
        then null else p.photo_removed_by end,
      photo_removed_avatar_url = case
        when v_avatar is not null
             and v_avatar is distinct from p.avatar_url
        then null else p.photo_removed_avatar_url end,
      photo_removed_cover_photos = p.photo_removed_cover_photos,
      pet_id = coalesce(p_pet_id, p.pet_id),
      bio = case when p_bio is null then p.bio
                 else nullif(left(btrim(p_bio), 140), '') end,
      interests = coalesce(p_interests, p.interests),
      language = case p_language
        when 'en' then 'English' when 'es' then 'Español'
        when 'English' then 'English' when 'Español' then 'Español'
        when 'Português' then 'Português'
        when 'pt-BR' then 'Português'
        else p.language end,
      vibe = coalesce(p_vibe, p.vibe),
      avatar_color = case when p_avatar_color ~ '^#[0-9A-Fa-f]{6}$'
                          then p_avatar_color else p.avatar_color end,
      hide_age = coalesce(p_hide_age, p.hide_age),
      -- Mesma versão já aceita (ou versão mais antiga) não renova
      -- o aceite nem rebaixa; versão mais nova aceita agora.
      terms_accepted_at = case
        when p_terms_version is null then p.terms_accepted_at
        when p.terms_version is not null
             and p_terms_version <= p.terms_version
             and p.terms_accepted_at is not null
          then p.terms_accepted_at
        else now() end,
      terms_version = case
        when p_terms_version is null then p.terms_version
        when p.terms_version is not null
             and p_terms_version <= p.terms_version
          then p.terms_version
        else p_terms_version end,
      last_seen = now(),
      last_seen_at = now(),
      -- Marcador nunca limpa pelo register (o clamp também
      -- preserva e grava ao completar).
      registration_completed_at = p.registration_completed_at
     where p.uid = v_uid
    returning * into prof;
  end if;

  v_missing := public.falou_profile_missing(prof);
  update public.profiles p
     set registration_complete =
       (v_uid = 1 or cardinality(v_missing) = 0),
         registration_completed_at = case
           when v_uid = 1 or cardinality(v_missing) = 0
             then coalesce(p.registration_completed_at, now())
           else p.registration_completed_at end
   where p.uid = v_uid;
  return query select v_uid,
    (v_uid = 1 or cardinality(v_missing) = 0), v_missing;
end;
$$;

revoke all on function public.register_profile(
  text, date, text, text, text, text, text, text, text[], text,
  text, text, boolean, bigint) from public, anon;
grant execute on function public.register_profile(
  text, date, text, text, text, text, text, text, text[], text,
  text, text, boolean, bigint) to authenticated;
comment on function public.register_profile(
  text, date, text, text, text, text, text, text, text[], text,
  text, text, boolean, bigint) is
  'Migração 087: cadastro/vínculo pela sessão Auth (13 parâmetros do cliente + p_requested_uid); Lago (Auth anterior ao applied_at da ponte) preserva UID comum livre já chamado da sequência e conta nova pós-087 aloca da sequência, UID 1 só dono confirmado, staff novo/impostor impossível e staff existente próprio confirmado completa idempotente, nascimento congela ao completar (registration_completed_at), foto estrita, não confirmado só estreito recente comum.';

-- ============ F. link_my_auth_id (semântica 086) + RPCs perfil ====
-- Overload legado de 13 parâmetros sai (ambiguidade no PostgREST).
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure::text as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'link_my_auth_id'
       and p.pronargs = 13
  loop
    execute 'drop function ' || r.sig;
  end loop;
end;
$$;

create or replace function public.link_my_auth_id(p_uid bigint)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_auth uuid := auth.uid();
  v_session_email text;
  v_confirmed_email text;
  v_auth_created_at timestamptz;
  v_profile_email text;
  v_profile_auth_id uuid;
  v_profile_created_at timestamptz;
  v_holder_uid bigint;
  v_holder_email text;
  v_owner_email constant text := 'gabrieln0661@gmail.com';
begin
  if v_auth is null then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  select lower(btrim(coalesce(u.email, ''))), u.created_at
    into v_session_email, v_auth_created_at
    from auth.users u
   where u.id = v_auth;
  if v_session_email is null or v_session_email = '' then
    raise exception 'Sessão sem e-mail.' using errcode = '42501';
  end if;
  v_confirmed_email := public.falou_confirmed_auth_email();

  select lower(btrim(coalesce(email, ''))), auth_id, created_at
    into v_profile_email, v_profile_auth_id, v_profile_created_at
    from public.profiles
   where uid = p_uid
   for update;
  if not found then
    raise exception 'Perfil não encontrado.';
  end if;

  -- Já é esta sessão: sucesso SÓ com o e-mail conferido (sem o
  -- retorno cego que deixava "vinculado" com e-mail divergente).
  if v_profile_auth_id is not distinct from v_auth then
    if p_uid = 1 and v_confirmed_email = v_owner_email then
      if v_profile_email is distinct from v_owner_email then
        update public.profiles set email = v_owner_email
         where uid = p_uid;
      end if;
      return true;
    end if;
    if v_confirmed_email is not null and v_confirmed_email <> '' then
      if v_profile_email = v_confirmed_email then
        return true;
      end if;
      if v_profile_email = '' and p_uid <> 1 then
        update public.profiles set email = v_confirmed_email
         where uid = p_uid;
        return true;
      end if;
      raise exception 'E-mail da sessão não confere com o perfil.'
        using errcode = '42501';
    end if;
    if p_uid > 50
       and v_profile_email = v_session_email
       and v_profile_created_at is not null
       and v_profile_created_at >= now() - interval '7 days'
       and v_auth_created_at is not null
       and v_auth_created_at >= now() - interval '7 days' then
      return true;
    end if;
    raise exception 'E-mail da sessão não confirmado.'
      using errcode = '42501';
  end if;

  if v_confirmed_email is not null and v_confirmed_email <> '' then
    if p_uid = 1 and v_confirmed_email = v_owner_email then
      v_profile_email := v_owner_email;
    elsif v_profile_email = ''
       or v_profile_email <> v_confirmed_email then
      raise exception 'E-mail da sessão não confere com o perfil.'
        using errcode = '42501';
    end if;
  else
    if p_uid <= 50
       or v_profile_auth_id is not null
       or v_profile_email = ''
       or v_profile_email <> v_session_email
       or v_profile_created_at is null
       or v_profile_created_at < now() - interval '7 days'
       or v_auth_created_at is null
       or v_auth_created_at < now() - interval '7 days' then
      raise exception 'E-mail da sessão não confirmado.'
        using errcode = '42501';
    end if;
  end if;

  -- Sessão gravada em outro perfil duplicado do mesmo e-mail (ou
  -- sem e-mail): solta de lá antes de gravar aqui.
  select uid, lower(btrim(coalesce(email, '')))
    into v_holder_uid, v_holder_email
    from public.profiles
   where auth_id = v_auth and uid <> p_uid
   for update;
  if found then
    -- Holder de equipe NUNCA é solto por link de outro perfil —
    -- com e-mail vazio então, nem pensar: seria desvincular staff
    -- sem prova nenhuma. Diagnóstico do painel resolve.
    if v_holder_uid between 1 and 50 then
      raise exception 'Sessão vinculada a perfil de equipe: vínculo precisa de diagnóstico do painel.'
        using errcode = '42501';
    end if;
    if v_holder_email = '' or v_holder_email = v_session_email then
      update public.profiles set auth_id = null where uid = v_holder_uid;
    else
      raise exception 'Sessão já vinculada a outro perfil.'
        using errcode = '42501';
    end if;
  end if;

  update public.profiles
     set auth_id = v_auth,
         email = coalesce(nullif(v_confirmed_email, ''), v_session_email)
   where uid = p_uid;
  select auth_id into v_profile_auth_id
    from public.profiles where uid = p_uid;
  if v_profile_auth_id is distinct from v_auth then
    raise exception 'Vínculo de sessão não gravou no perfil.'
      using errcode = '42501';
  end if;
  return true;
end;
$$;

revoke all on function public.link_my_auth_id(bigint)
  from public, anon;
grant execute on function public.link_my_auth_id(bigint)
  to authenticated;
comment on function public.link_my_auth_id(bigint) is
  'Migração 087 (semântica 086): relinca pelo e-mail confirmado igual (UID 1 do dono força), solta duplicado do mesmo e-mail, não confirmado só estreito recente comum, auth_id já igual só com e-mail conferido.';

-- Colisão de UID: só sim/não, e só com sessão (oráculo fechado:
-- sem sessão responde genérico, p_email não enumera conta alheia).
-- A legada real profile_uid_collision(p_uid bigint) é DROPada
-- explicitamente antes da canônica: overload/oráculo não sobrevive.
drop function if exists public.profile_uid_collision(bigint);
drop function if exists public.profile_uid_collision(bigint, text);
create function public.profile_uid_collision(p_uid bigint, p_email text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_email text;
  v_stored text;
begin
  if auth.uid() is null then
    return true;
  end if;
  select lower(btrim(coalesce(u.email, ''))) into v_email
    from auth.users u where u.id = auth.uid();
  if v_email is null or v_email = '' then
    return true;
  end if;
  -- p_email divergente da sessão não vira oráculo de terceiro.
  if lower(btrim(coalesce(p_email, ''))) <> ''
     and lower(btrim(p_email)) <> v_email then
    return true;
  end if;
  select lower(btrim(coalesce(email, ''))) into v_stored
    from public.profiles where uid = p_uid;
  if not found then
    return false;
  end if;
  return v_stored <> '' and v_stored <> v_email;
end;
$$;
revoke all on function public.profile_uid_collision(bigint, text)
  from public, anon;
grant execute on function public.profile_uid_collision(bigint, text)
  to authenticated;

-- Perfil do e-mail confirmado da sessão (login reutiliza o UID).
drop function if exists public.profile_by_session_email();
create function public.profile_by_session_email()
returns table (uid bigint, display_name text, avatar_url text)
language sql
stable
security definer
set search_path = public, auth
as $$
  select p.uid, p.display_name,
         case when public.falou_safe_image_url(p.avatar_url)
              then p.avatar_url else null end
    from public.profiles p
   where public.falou_confirmed_auth_email() is not null
     and lower(btrim(coalesce(p.email, '')))
         = public.falou_confirmed_auth_email()
     and (p.auth_id is null or p.auth_id = auth.uid())
   limit 1;
$$;
revoke all on function public.profile_by_session_email()
  from public, anon;
grant execute on function public.profile_by_session_email()
  to authenticated;

-- A my_cloud_profile() ampla legada (0-arg, função conferida na
-- seção A, dependentes abortam lá) é dropada e recriada estreita.
-- Meu perfil completo (só o dono da sessão: auth_id ou e-mail
-- confirmado igual sem vínculo divergente). Inclui os motivos/by
-- do PRÓPRIO perfil (photo_removed_by, ban_*, panel_revoked_*)
-- para o cliente não precisar de select direto em coluna sensível;
-- room_code/auth_linked/age seguem como já eram.
drop function if exists public.my_cloud_profile();
create function public.my_cloud_profile()
returns table (
  uid bigint, display_name text, avatar_color text, avatar_url text,
  provider text, gender text, age integer, birth_date date,
  country text, hide_age boolean, bio text, pet_id text,
  interests text[], language text, vibe text, cover_photos text[],
  tags text[], equipped_frame text, equipped_bubble text,
  xp integer, terms_accepted_at timestamptz, terms_version text,
  room_code text, auth_linked boolean,
  registration_complete boolean, missing text[],
  photo_removed_by bigint, ban_reason text, banned_by bigint,
  ban_protocol text, panel_revoked_by bigint,
  panel_revoked_reason text
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  prof public.profiles%rowtype;
begin
  if auth.uid() is null then
    return;
  end if;
  select * into prof from public.profiles p
   where p.auth_id = auth.uid()
      or (public.falou_confirmed_auth_email() is not null
          and lower(btrim(coalesce(p.email, '')))
              = public.falou_confirmed_auth_email()
          and (p.auth_id is null or p.auth_id = auth.uid()))
   order by (p.auth_id = auth.uid()) desc, p.uid
   limit 1;
  if not found then
    return;
  end if;
  return query select
    prof.uid, prof.display_name, prof.avatar_color,
    case when public.falou_safe_image_url(prof.avatar_url)
         then prof.avatar_url else null end,
    prof.provider, public.falou_gender_norm(prof.gender),
    prof.age, prof.birth_date, prof.country, prof.hide_age,
    prof.bio, prof.pet_id, prof.interests, prof.language, prof.vibe,
    (select coalesce(array_agg(u order by ord), '{}')
       from unnest(coalesce(prof.cover_photos, '{}'))
         with ordinality as c(u, ord)
      where public.falou_safe_image_url(u)),
    prof.tags, prof.equipped_frame,
    prof.equipped_bubble,
    least(greatest(coalesce(prof.xp, 0), 0), 100000000)::integer,
    prof.terms_accepted_at, prof.terms_version, prof.room_code,
    prof.auth_id is not null, prof.registration_complete,
    public.falou_profile_missing(prof),
    prof.photo_removed_by, prof.ban_reason, prof.banned_by,
    prof.ban_protocol, prof.panel_revoked_by,
    prof.panel_revoked_reason;
end;
$$;
revoke all on function public.my_cloud_profile() from public, anon;
grant execute on function public.my_cloud_profile() to authenticated;

-- Detalhes sensíveis para o painel, sem select direto: só staff
-- verificada (sessão vinculada + e-mail confirmado igual, sem ban
-- vigente/painel revogado). Ator 1–3 vê motivos/by completos;
-- staff 4–50 vê SÓ photo_removed_by (demais colunas null), o
-- bastante para a fila de foto sem expor ban/painel alheio.
drop function if exists public.panel_profile_details(bigint[]);
create function public.panel_profile_details(p_uids bigint[])
returns table (
  uid bigint, panel_revoked_by bigint, panel_revoked_reason text,
  ban_reason text, banned_by bigint, ban_protocol text,
  photo_removed_by bigint
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_actor bigint := public.falou_verified_actor_uid(50);
begin
  if v_actor is null then
    raise exception 'Sessão de equipe verificada necessária.'
      using errcode = '42501';
  end if;
  return query
    select p.uid,
      case when v_actor <= 3 then p.panel_revoked_by end,
      case when v_actor <= 3 then p.panel_revoked_reason end,
      case when v_actor <= 3 then p.ban_reason end,
      case when v_actor <= 3 then p.banned_by end,
      case when v_actor <= 3 then p.ban_protocol end,
      p.photo_removed_by
      from public.profiles p
     where p.uid = any (coalesce(p_uids[1:200], '{}'::bigint[]))
     order by p.uid;
end;
$$;
revoke all on function public.panel_profile_details(bigint[])
  from public, anon;
grant execute on function public.panel_profile_details(bigint[])
  to authenticated;

-- Ban do próprio perfil vinculado (compatível com o cliente, que
-- lê ban_reason/ban_protocol; banned_by vai junto só para si).
-- Sem perfil vinculado: nenhuma linha. Ban vencido: linha com
-- nulls (não mostra motivo velho). UID 1: sempre nulls.
drop function if exists public.my_ban_status();
create function public.my_ban_status()
returns table (ban_reason text, ban_protocol text, banned_by bigint)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  prof public.profiles%rowtype;
begin
  if auth.uid() is null then
    return;
  end if;
  select * into prof from public.profiles p
   where p.auth_id = auth.uid()
   limit 1;
  if not found then
    return;
  end if;
  if prof.uid = 1 or prof.banned_at is null
     or (prof.banned_until is not null
         and prof.banned_until <= now()) then
    return query select null::text, null::text, null::bigint;
  else
    return query select prof.ban_reason, prof.ban_protocol,
                        prof.banned_by;
  end if;
end;
$$;
revoke all on function public.my_ban_status() from public, anon;
grant execute on function public.my_ban_status() to authenticated;

-- XP do próprio perfil vinculado, monotônico: nunca diminui,
-- teto absoluto 100.000.000 (o mesmo do cliente/clamp) e salto
-- máximo de 10.000 por chamada. Justificativa do salto: ganho
-- legítimo é +20 por entrar em sala, +10 por presente e tarefas
-- de até 50, sincronizado a cada ganho; 10.000 cobre 500 entradas
-- acumuladas offline sem travar ninguém e barra a forja de um
-- salto único para o teto. Devolve o XP/nível que FICOU gravado
-- (nível pela fórmula do cliente, clamp 1–1000): cliente adota o
-- retorno e, se ainda tiver XP local acima, sincroniza de novo.
drop function if exists public.sync_my_xp(integer);
create function public.sync_my_xp(p_xp integer)
returns table (uid bigint, xp integer, level integer)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  prof public.profiles%rowtype;
  v_old integer;
  v_new integer;
begin
  if auth.uid() is null then
    raise exception 'Sessão verificada necessária.'
      using errcode = '42501';
  end if;
  select * into prof from public.profiles p
   where p.auth_id = auth.uid()
   limit 1
   for update;
  if not found then
    raise exception 'Perfil vinculado não encontrado para sincronizar XP.'
      using errcode = '42501';
  end if;
  v_old := least(greatest(coalesce(prof.xp, 0), 0), 100000000);
  v_new := greatest(v_old,
    least(least(greatest(coalesce(p_xp, 0), 0), 100000000),
          v_old + 10000));
  update public.profiles p
     set xp = v_new,
         level = public.falou_level_from_xp(v_new)
   where p.uid = prof.uid;
  return query select prof.uid, v_new,
                      public.falou_level_from_xp(v_new);
end;
$$;
revoke all on function public.sync_my_xp(integer) from public, anon;
grant execute on function public.sync_my_xp(integer)
  to authenticated;

-- Vincula o ID numérico da sala ao PRÓPRIO perfil vinculado
-- (my_cloud_profile já lê room_code; select/update direto da
-- coluna fica fechado). Valida 6 dígitos e não rouba código já
-- vinculado a outro perfil nem código/legacy de sala de outro
-- dono (se a tabela rooms existir com essas colunas). Trocar o
-- próprio código (colisão na criação) segue permitido.
drop function if exists public.bind_my_room_code(text);
create function public.bind_my_room_code(p_room_code text)
returns text
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_code text := btrim(coalesce(p_room_code, ''));
  v_me bigint;
  v_taken boolean;
begin
  if auth.uid() is null then
    raise exception 'Sessão verificada necessária.'
      using errcode = '42501';
  end if;
  if v_code !~ '^[0-9]{6}$' or v_code = '000000' then
    raise exception 'ID da sala inválido: são 6 dígitos.'
      using errcode = '42501';
  end if;
  select uid into v_me from public.profiles
   where auth_id = auth.uid()
   limit 1
   for update;
  if v_me is null then
    raise exception 'Perfil vinculado não encontrado para vincular a sala.'
      using errcode = '42501';
  end if;
  -- Serializa o mesmo código em sessões diferentes.
  perform pg_advisory_xact_lock(
    hashtext('fallou-room-code-' || v_code));
  if exists (select 1 from public.profiles p
              where p.room_code = v_code and p.uid <> v_me) then
    raise exception 'ID de sala já vinculado a outro perfil.'
      using errcode = '42501';
  end if;
  if to_regclass('public.rooms') is not null
     and exists (select 1 from information_schema.columns
                  where table_schema = 'public'
                    and table_name = 'rooms'
                    and column_name = 'code')
     and exists (select 1 from information_schema.columns
                  where table_schema = 'public'
                    and table_name = 'rooms'
                    and column_name = 'owner_uid') then
    if exists (select 1 from information_schema.columns
                where table_schema = 'public'
                  and table_name = 'rooms'
                  and column_name = 'legacy_code') then
      execute 'select exists (select 1 from public.rooms '
              || 'where (code = $1 or legacy_code = $1) '
              || 'and owner_uid <> $2)'
        into v_taken using v_code, v_me;
    else
      execute 'select exists (select 1 from public.rooms '
              || 'where code = $1 and owner_uid <> $2)'
        into v_taken using v_code, v_me;
    end if;
    if coalesce(v_taken, false) then
      raise exception 'ID de sala já pertence à sala de outra pessoa.'
        using errcode = '42501';
    end if;
  end if;
  update public.profiles set room_code = v_code where uid = v_me;
  return v_code;
end;
$$;
revoke all on function public.bind_my_room_code(text)
  from public, anon;
grant execute on function public.bind_my_room_code(text)
  to authenticated;

-- Sequência não é mais oráculo/alocação direta do cliente.
create or replace function public.next_user_uid()
returns bigint
language sql
security definer
set search_path = public
as $$
  select nextval('public.user_uid_seq');
$$;
revoke all on function public.next_user_uid()
  from public, anon, authenticated;
revoke all on sequence public.user_uid_seq
  from public, anon, authenticated;

-- Legadas do snapshot (v4) + frame integer (v5) + frame
-- text+bigint do dump fresco (v6): corpo/trigger PRESERVADOS,
-- execute fechado para public/anon/authenticated em TODAS as
-- assinaturas do frame (sem oráculo de posse/painel de outro
-- UID). Mérito preservado sem reabrir execute: wrapper
-- falou_frame_allowed_self (security definer) só responde do
-- PRÓPRIO UID da sessão (falou_my_uid) e trigger INVOKER de
-- profiles que chamava frame_allowed passa a chamar o wrapper
-- (única reescrita de corpo, só o nome da chamada; chamador
-- fora disso já abortou na seção A). clean_tags pura ganha
-- execute só de authenticated (mérito invoker depende dela;
-- no dump fresco ela estava fechada e o update direto de
-- perfil quebrava com permission denied).
-- Ausente = nada a fazer (estado anterior).
do $$
declare
  v_sig text;
  r record;
  v_def text;
begin
  if to_regprocedure(
       'public.falou_account_link_state(bigint,boolean)') is not null then
    execute 'revoke all on function '
      || 'public.falou_account_link_state(bigint,boolean) '
      || 'from public, anon, authenticated';
  end if;
  if to_regprocedure('public.falou_session_owner_uid()') is not null then
    execute 'revoke all on function public.falou_session_owner_uid() '
      || 'from public, anon, authenticated';
  end if;
  if to_regprocedure('public.falou_session_uid()') is not null then
    execute 'revoke all on function public.falou_session_uid() '
      || 'from public, anon, authenticated';
  end if;
  if to_regprocedure(
       'public.falou_promotion_panel_guard()') is not null then
    execute 'revoke all on function '
      || 'public.falou_promotion_panel_guard() '
      || 'from public, anon, authenticated';
  end if;
  -- Wrapper self-only por assinatura presente do frame.
  if to_regprocedure(
       'public.falou_frame_allowed(bigint,text,text)') is not null then
    execute $wrap$
      create or replace function public.falou_frame_allowed_self(
        p_uid bigint, p_frame text, p_pet_id text)
      returns boolean language sql stable security definer
      set search_path = public as $body$
        select p_uid is not null
           and p_uid = public.falou_my_uid()
           and public.falou_frame_allowed(p_uid, p_frame, p_pet_id)
      $body$;
      revoke all on function
        public.falou_frame_allowed_self(bigint, text, text)
        from public, anon;
      grant execute on function
        public.falou_frame_allowed_self(bigint, text, text)
        to authenticated;
    $wrap$;
  end if;
  if to_regprocedure(
       'public.falou_frame_allowed(bigint,text,text,bigint)')
       is not null then
    execute $wrap$
      create or replace function public.falou_frame_allowed_self(
        p_uid bigint, p_frame text, p_pet_id text, p_xp bigint)
      returns boolean language sql stable security definer
      set search_path = public as $body$
        select p_uid is not null
           and p_uid = public.falou_my_uid()
           and public.falou_frame_allowed(
                 p_uid, p_frame, p_pet_id, p_xp)
      $body$;
      revoke all on function
        public.falou_frame_allowed_self(bigint, text, text, bigint)
        from public, anon;
      grant execute on function
        public.falou_frame_allowed_self(bigint, text, text, bigint)
        to authenticated;
    $wrap$;
  end if;
  if to_regprocedure(
       'public.falou_frame_allowed(bigint,text,integer)')
       is not null then
    execute $wrap$
      create or replace function public.falou_frame_allowed_self(
        p_uid bigint, p_frame text, p_level integer)
      returns boolean language sql stable security definer
      set search_path = public as $body$
        select p_uid is not null
           and p_uid = public.falou_my_uid()
           and public.falou_frame_allowed(p_uid, p_frame, p_level)
      $body$;
      revoke all on function
        public.falou_frame_allowed_self(bigint, text, integer)
        from public, anon;
      grant execute on function
        public.falou_frame_allowed_self(bigint, text, integer)
        to authenticated;
    $wrap$;
  end if;
  if to_regprocedure(
       'public.falou_frame_allowed(bigint,text,integer,integer)')
       is not null then
    execute $wrap$
      create or replace function public.falou_frame_allowed_self(
        p_uid bigint, p_frame text, p_level integer, p_xp integer)
      returns boolean language sql stable security definer
      set search_path = public as $body$
        select p_uid is not null
           and p_uid = public.falou_my_uid()
           and public.falou_frame_allowed(
                 p_uid, p_frame, p_level, p_xp)
      $body$;
      revoke all on function
        public.falou_frame_allowed_self(
          bigint, text, integer, integer)
        from public, anon;
      grant execute on function
        public.falou_frame_allowed_self(
          bigint, text, integer, integer)
        to authenticated;
    $wrap$;
  end if;
  -- Reescreve SÓ a chamada em trigger invoker de profiles
  -- (mérito). Trigger secdef roda como dono e não precisa.
  for r in
    select distinct p.oid, p.proname
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_namespace cn on cn.oid = c.relnamespace
      join pg_proc p on p.oid = t.tgfoid
      join pg_namespace pn on pn.oid = p.pronamespace
     where not t.tgisinternal and cn.nspname = 'public'
       and pn.nspname = 'public' and c.relname = 'profiles'
       and not p.prosecdef
       and pg_get_function_result(p.oid) = 'trigger'
       and coalesce(p.prosrc, '') ~ 'falou_frame_allowed\s*\('
       and coalesce(p.prosrc, '') !~ 'falou_frame_allowed_self\s*\('
  loop
    v_def := pg_get_functiondef(r.oid);
    v_def := regexp_replace(v_def,
      '(public\.)?falou_frame_allowed(\s*\()',
      'public.falou_frame_allowed_self\2', 'g');
    execute v_def;
  end loop;
  -- Frame fechado em todas as assinaturas aceitas.
  foreach v_sig in array array[
    'public.falou_frame_allowed(bigint,text,text)',
    'public.falou_frame_allowed(bigint,text,text,bigint)',
    'public.falou_frame_allowed(bigint,text,integer)',
    'public.falou_frame_allowed(bigint,text,integer,integer)']
  loop
    if to_regprocedure(v_sig) is not null then
      execute 'revoke all on function ' || v_sig
        || ' from public, anon, authenticated';
    end if;
  end loop;
  if to_regprocedure('public.falou_clean_tags(text[])') is not null then
    execute 'revoke all on function '
      || 'public.falou_clean_tags(text[]) from public, anon';
    execute 'grant execute on function '
      || 'public.falou_clean_tags(text[]) to authenticated';
  end if;
  if to_regprocedure('public.delete_my_account(bigint)') is not null then
    execute 'revoke all on function public.delete_my_account(bigint) '
      || 'from public, anon';
    execute 'grant execute on function '
      || 'public.delete_my_account(bigint) to authenticated';
  end if;
end;
$$;

-- ============ G. Momentos: guard insert/update ============
-- Quem pode inserir: autor vinculado completo, ou staff verificada
-- postando como si mesma. Banido vigente não posta.
create or replace function public.falou_can_insert_moment(p_uid bigint)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select p_uid is not null
     and public.falou_my_uid() = p_uid
     and exists (
       select 1 from public.profiles p
        where p.uid = p_uid
          and (p.registration_complete or p_uid = 1
               or public.falou_verified_actor_uid(50) = p_uid)
          and (p.banned_at is null
               or (p.banned_until is not null
                   and p.banned_until <= now())));
$$;
revoke all on function public.falou_can_insert_moment(bigint)
  from public, anon;
grant execute on function public.falou_can_insert_moment(bigint)
  to authenticated;

-- Snapshot do autor vem de profiles; lápide de foto manda.
create or replace function public.falou_moment_snapshot(p_uid bigint)
returns table (display_name text, avatar_color text, avatar_url text)
language sql
stable
security definer
set search_path = public
as $$
  select left(coalesce(nullif(btrim(p.display_name), ''), 'Convidado'), 20),
         case when p.avatar_color ~ '^#[0-9A-Fa-f]{6}$'
              then p.avatar_color else '#7C5CFF' end,
         case
           when p.photo_removed_at is not null
                and p.avatar_url is null
                and coalesce(cardinality(p.cover_photos), 0) = 0
             then null
           when p.avatar_url = p.photo_removed_avatar_url
             then null
           when p.avatar_url = any (coalesce(
                  p.photo_removed_cover_photos, '{}'))
             then null
           when public.falou_safe_image_url(p.avatar_url)
             then p.avatar_url
           else null
         end
    from public.profiles p
   where p.uid = p_uid;
$$;
revoke all on function public.falou_moment_snapshot(bigint)
  from public, anon, authenticated;

create or replace function public.falou_moment_guard()
returns trigger
language plpgsql
as $$
declare
  v_privileged boolean :=
    current_user in ('postgres', 'service_role', 'supabase_admin')
    and auth.uid() is null;
  v_snap record;
  v_actor bigint;
begin
  if TG_OP = 'INSERT' then
    -- Aliases sincronizados nos dois sentidos (cliente novo manda
    -- body/image_url/media_type; produção antiga lia caption/
    -- media_url/media — os dois lados ficam iguais).
    NEW.body := left(coalesce(nullif(NEW.body, ''), NEW.caption, ''), 500);
    NEW.caption := NEW.body;
    NEW.image_url := nullif(btrim(coalesce(
      nullif(btrim(coalesce(NEW.image_url, '')), ''),
      NEW.media_url, '')), '');
    NEW.media_url := NEW.image_url;
    NEW.kind := case lower(btrim(coalesce(NEW.kind, 'moment')))
      when 'story' then 'story'
      when 'momento' then 'moment'
      when 'moment' then 'moment'
      when '' then 'moment'
      else null end;
    if NEW.kind is null then
      raise exception 'kind inválido.' using errcode = '42501';
    end if;
    NEW.media_type := lower(btrim(coalesce(
      nullif(btrim(coalesce(NEW.media_type, '')), ''), NEW.media, '')));
    if NEW.media_type = '' then
      NEW.media_type := case when NEW.image_url is null
                             then 'text' else 'image' end;
    end if;
    if NEW.media_type not in ('image', 'video', 'audio', 'text') then
      raise exception 'media_type inválido.' using errcode = '42501';
    end if;
    NEW.media := NEW.media_type;
    NEW.id := coalesce(NEW.id, gen_random_uuid());
    NEW.hidden_at := null;
    NEW.hidden_by := null;
    NEW.hidden_reason := null;
    NEW.likes_count := 0;
    NEW.likes := 0;
    NEW.comments_count := 0;
    NEW.music_url := null;
    NEW.music_id := null;
    NEW.music := null;

    -- Coerência media_type x URL em TODO insert, inclusive
    -- privilegiado (SQL Editor/service_role não semeia story de
    -- vídeo nem Momento incoerente): image=foto estrita,
    -- video=URL de vídeo, audio=URL de áudio, text sem mídia
    -- (mídia enviada com text é descartada, nunca gravada).
    if NEW.image_url is not null
       and NEW.media_type <> 'text'
       and not public.falou_media_url_ok(NEW.image_url) then
      raise exception 'URL de mídia não permitida.' using errcode = '42501';
    end if;
    if NEW.kind = 'story' then
      if NEW.media_type is distinct from 'image'
         or NEW.image_url is null
         or not public.falou_story_photo_ok(NEW.image_url) then
        raise exception 'Story é só foto.' using errcode = '42501';
      end if;
      NEW.body := '';
      NEW.caption := '';
      NEW.media := 'image';
    else
      if NEW.media_type = 'text' then
        NEW.image_url := null;
        NEW.media_url := null;
      elsif NEW.image_url is null then
        raise exception 'Momento com mídia exige a mídia.'
          using errcode = '42501';
      elsif NEW.media_type = 'image'
            and not public.falou_story_photo_ok(NEW.image_url) then
        raise exception 'Foto do Momento inválida: vídeo/voz usa o tipo próprio.'
          using errcode = '42501';
      elsif NEW.media_type = 'video'
            and not public.falou_video_url_ok(NEW.image_url) then
        raise exception 'Vídeo do Momento inválido: URL de mídia de vídeo é Cloudinary video/upload com extensão de vídeo.'
          using errcode = '42501';
      elsif NEW.media_type = 'audio'
            and not public.falou_audio_url_ok(NEW.image_url) then
        raise exception 'Áudio do Momento inválido: voz é Cloudinary video/upload com extensão de áudio.'
          using errcode = '42501';
      end if;
      NEW.media := NEW.media_type;
    end if;

    if v_privileged then
      -- SQL Editor/service_role sem sessão: sincroniza e completa
      -- snapshot que faltar, sem forjar autor de ninguém.
      select * into v_snap from public.falou_moment_snapshot(NEW.uid);
      if found then
        NEW.display_name := coalesce(
          nullif(btrim(coalesce(NEW.display_name, '')), ''),
          v_snap.display_name);
        NEW.avatar_color := coalesce(NEW.avatar_color, v_snap.avatar_color);
        -- Snapshot só foto estrita: avatar de vídeo/ilegível cai
        -- para o snapshot do perfil (ou null); lápide é do
        -- photo_snapshot_guard logo abaixo na cadeia de triggers.
        if NEW.avatar_url is not null
           and not public.falou_safe_image_url(NEW.avatar_url) then
          NEW.avatar_url := v_snap.avatar_url;
        else
          NEW.avatar_url := coalesce(NEW.avatar_url, v_snap.avatar_url);
        end if;
      elsif NEW.avatar_url is not null
            and not public.falou_safe_image_url(NEW.avatar_url) then
        NEW.avatar_url := null;
      end if;
      NEW.display_name := left(
        coalesce(nullif(btrim(NEW.display_name), ''), 'Convidado'), 20);
      NEW.created_at := coalesce(NEW.created_at, now());
      if NEW.kind = 'story' then
        NEW.expires_at := coalesce(NEW.expires_at,
                                   now() + interval '24 hours');
      else
        NEW.expires_at := null;
      end if;
      return NEW;
    end if;

    if not public.falou_valid_uid(NEW.uid) then
      raise exception 'UID inválido.' using errcode = '42501';
    end if;
    if NEW.uid = 1 and not public.falou_is_verified_owner() then
      raise exception 'Post do dono exige a sessão verificada do dono.'
        using errcode = '42501';
    end if;
    if not public.falou_can_insert_moment(NEW.uid) then
      raise exception 'Só o autor vinculado com cadastro completo (ou staff verificada) publica Momento.'
        using errcode = '42501';
    end if;

    -- Snapshot é do servidor: nome/cor/foto do cliente são ignorados.
    select * into v_snap from public.falou_moment_snapshot(NEW.uid);
    if not found then
      raise exception 'Perfil do autor não encontrado.'
        using errcode = '42501';
    end if;
    NEW.display_name := v_snap.display_name;
    NEW.avatar_color := v_snap.avatar_color;
    NEW.avatar_url := v_snap.avatar_url;
    NEW.created_at := now();

    -- Mídia já validada acima (coerência comum); aqui só o prazo.
    if NEW.kind = 'story' then
      -- Prazo da intenção preservado: retry não estende as 24h.
      if NEW.expires_at is null then
        NEW.expires_at := now() + interval '24 hours';
      elsif NEW.expires_at <= now() then
        raise exception 'Story expirado: o prazo da intenção já passou.'
          using errcode = '42501';
      elsif NEW.expires_at > now() + interval '24 hours' then
        NEW.expires_at := now() + interval '24 hours';
      end if;
    else
      NEW.expires_at := null;
    end if;
    return NEW;
  end if;

  -- UPDATE: conteúdo congelado; só hidden_* pode mudar, e só por
  -- autor/staff na hierarquia (UID 1 imune a terceiros).
  if v_privileged then
    -- Operador pode reparar linha legada incoerente (insert novo
    -- já nasce coerente); snapshot, porém, nunca vira vídeo.
    NEW.body := coalesce(nullif(NEW.body, ''), NEW.caption, OLD.body);
    NEW.caption := NEW.body;
    NEW.image_url := coalesce(NEW.image_url, NEW.media_url,
                              OLD.image_url);
    NEW.media_url := NEW.image_url;
    NEW.media_type := lower(btrim(coalesce(
      nullif(btrim(coalesce(NEW.media_type, '')), ''),
      NEW.media, OLD.media_type, 'text')));
    NEW.media := NEW.media_type;
    if NEW.avatar_url is not null
       and not public.falou_safe_image_url(NEW.avatar_url) then
      NEW.avatar_url := case
        when public.falou_safe_image_url(OLD.avatar_url)
          then OLD.avatar_url
        else null end;
    end if;
    return NEW;
  end if;
  NEW.id := OLD.id;
  NEW.uid := OLD.uid;
  NEW.display_name := OLD.display_name;
  NEW.avatar_color := OLD.avatar_color;
  NEW.avatar_url := OLD.avatar_url;
  NEW.body := OLD.body;
  NEW.caption := OLD.caption;
  NEW.image_url := OLD.image_url;
  NEW.media_url := OLD.media_url;
  NEW.kind := OLD.kind;
  NEW.media_type := OLD.media_type;
  NEW.media := OLD.media;
  NEW.created_at := OLD.created_at;
  NEW.expires_at := OLD.expires_at;
  NEW.likes_count := OLD.likes_count;
  NEW.likes := OLD.likes;
  NEW.comments_count := OLD.comments_count;
  NEW.music_url := OLD.music_url;
  NEW.music_id := OLD.music_id;
  NEW.music := OLD.music;
  -- Lápide de foto apaga snapshot mesmo no update congelado.
  select * into v_snap from public.falou_moment_snapshot(OLD.uid);
  if found and v_snap.avatar_url is null then
    NEW.avatar_url := null;
  end if;

  if NEW.hidden_at is distinct from OLD.hidden_at
     or NEW.hidden_by is distinct from OLD.hidden_by
     or NEW.hidden_reason is distinct from OLD.hidden_reason then
    v_actor := public.falou_my_uid();
    if OLD.uid = 1 then
      if not public.falou_is_verified_owner() then
        raise exception 'Momento do dono (UID 1) só ele mesmo oculta/restaura.'
          using errcode = '42501';
      end if;
    elsif NEW.hidden_at is null and OLD.hidden_at is not null then
      -- Restaurar: autor só se quem ocultou foi ele mesmo ou
      -- ninguém (hidden_by null). Moderação de staff (ou de
      -- terceiro) só staff na hierarquia desoculta — e ocultação
      -- de ator 1–3 só ator 1–3 desfaz.
      if v_actor is not null and v_actor = OLD.uid
         and (OLD.hidden_by is null or OLD.hidden_by = OLD.uid) then
        null;
      else
        v_actor := public.falou_verified_actor_uid(50);
        if v_actor is null
           or (v_actor > 3 and OLD.uid <= 50)
           or (v_actor > 3 and OLD.hidden_by between 1 and 3) then
          raise exception 'Restaurar Momento ocultado pela equipe só a equipe na hierarquia.'
            using errcode = '42501';
        end if;
      end if;
    elsif v_actor is not null and v_actor = OLD.uid then
      null; -- autor oculta o próprio / idempotente no próprio post
    else
      v_actor := public.falou_verified_actor_uid(50);
      if v_actor is null
         or (v_actor > 3 and OLD.uid <= 50) then
        raise exception 'Ocultar/restaurar Momento só autor ou staff na hierarquia.'
          using errcode = '42501';
      end if;
    end if;
    if NEW.hidden_at is not null then
      if OLD.hidden_at is not null then
        -- Já oculto: idempotente, preserva quem ocultou e o motivo
        -- (autor "ocultando" por cima não apaga a moderação).
        NEW.hidden_at := OLD.hidden_at;
        NEW.hidden_by := OLD.hidden_by;
        NEW.hidden_reason := OLD.hidden_reason;
      else
        NEW.hidden_at := now();
        -- Ator verificado manda: dono ocultando post alheio grava
        -- hidden_by=1 mesmo se a sessão também tiver perfil comum
        -- vinculado (falou_my_uid comum não rebaixa a moderação).
        NEW.hidden_by := coalesce(
          public.falou_verified_actor_uid(50),
          public.falou_my_uid(),
          case when OLD.uid = 1 then 1 end);
        NEW.hidden_reason := nullif(
          left(btrim(coalesce(NEW.hidden_reason, '')), 300), '');
      end if;
    else
      NEW.hidden_by := null;
      NEW.hidden_reason := null;
    end if;
  end if;
  return NEW;
end;
$$;

-- Funções alias/legadas ganham o MESMO corpo do guard (se algo as
-- reanexar, não divergem), mas nenhum trigger alias/legado fica:
-- só falou_moment_guard_insert/update executam, sem guard
-- duplicado. Os triggers legados são dropados explicitamente
-- abaixo, antes do backfill.
do $$
declare
  r record;
  v_name text;
  v_def text := pg_get_functiondef(
    'public.falou_moment_guard()'::regprocedure);
begin
  foreach v_name in array array[
    'falou_protect_moment_insert', 'falou_protect_moment_post']
  loop
    execute regexp_replace(v_def,
      '^CREATE OR REPLACE FUNCTION public\.falou_moment_guard\(\)',
      'CREATE OR REPLACE FUNCTION public.' || quote_ident(v_name)
        || '()');
  end loop;
  -- Função legada de trigger de Momentos com outro nome (produção:
  -- protect_moment_insert/protect_moment_post/photo_snapshot_guard
  -- sem prefixo) passa a executar o corpo reconciliado, em vez de
  -- conviver exigindo media_url/caption/kind=momento.
  for r in
    select distinct p.proname as name
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_proc p on p.oid = t.tgfoid
      join pg_namespace n on n.oid = p.pronamespace
     where not t.tgisinternal and c.relname = 'moments_posts'
       and n.nspname = 'public' and p.pronargs = 0
       and (p.proname ilike '%protect_moment%'
            or p.proname ilike '%moment_guard%')
       and p.proname not in ('falou_moment_guard',
                             'falou_protect_moment_insert',
                             'falou_protect_moment_post')
  loop
    execute regexp_replace(v_def,
      '^CREATE OR REPLACE FUNCTION public\.falou_moment_guard\(\)',
      'CREATE OR REPLACE FUNCTION public.' || quote_ident(r.name)
        || '()');
  end loop;
end;
$$;

drop trigger if exists falou_moment_guard_insert on public.moments_posts;
create trigger falou_moment_guard_insert
  before insert on public.moments_posts
  for each row execute function public.falou_moment_guard();
drop trigger if exists falou_moment_guard_update on public.moments_posts;
create trigger falou_moment_guard_update
  before update on public.moments_posts
  for each row execute function public.falou_moment_guard();
do $$
declare
  r record;
begin
  for r in
    select t.tgname
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_proc p on p.oid = t.tgfoid
      join pg_namespace n on n.oid = p.pronamespace
     where not t.tgisinternal and c.relname = 'moments_posts'
       and n.nspname = 'public'
       and (p.proname ilike '%protect_moment%'
            or p.proname ilike '%moment_guard%')
       and t.tgname not in ('falou_moment_guard_insert',
                            'falou_moment_guard_update')
  loop
    execute format('drop trigger %I on public.moments_posts',
                   r.tgname);
  end loop;
end;
$$;

-- Photo snapshot guard reparado: insert E update, Momentos e
-- profile_visits (se existir). Foto removida não volta no retrato.
create or replace function public.falou_photo_snapshot_guard()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_owner bigint;
  v_snapshot text;
  v_tombstone boolean;
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin')
     and auth.uid() is null then
    return NEW;
  end if;
  if TG_TABLE_NAME = 'moments_posts' then
    v_owner := NEW.uid;
    v_snapshot := NEW.avatar_url;
  else
    v_owner := NEW.visitor_uid;
    v_snapshot := NEW.visitor_avatar_url;
  end if;
  if v_snapshot is null then
    return NEW;
  end if;
  -- Snapshot é foto: vídeo/URL ilegível não entra no retrato.
  if not public.falou_safe_image_url(v_snapshot) then
    if TG_TABLE_NAME = 'moments_posts' then
      NEW.avatar_url := null;
    else
      NEW.visitor_avatar_url := null;
    end if;
    return NEW;
  end if;
  select (p.photo_removed_at is not null
          and p.avatar_url is null
          and coalesce(cardinality(p.cover_photos), 0) = 0)
         or v_snapshot = p.photo_removed_avatar_url
         or v_snapshot = any (coalesce(
              p.photo_removed_cover_photos, '{}'))
    into v_tombstone
    from public.profiles p
   where p.uid = v_owner;
  if coalesce(v_tombstone, false) then
    if TG_TABLE_NAME = 'moments_posts' then
      NEW.avatar_url := null;
    else
      NEW.visitor_avatar_url := null;
    end if;
  end if;
  return NEW;
end;
$$;

-- Legado photo_snapshot_guard (sem prefixo) ganha o mesmo corpo
-- e o trigger legado é dropado abaixo: só o canônico executa.
do $$
declare
  r record;
  v_def text := pg_get_functiondef(
    'public.falou_photo_snapshot_guard()'::regprocedure);
begin
  for r in
    select distinct p.proname as name
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_proc p on p.oid = t.tgfoid
      join pg_namespace n on n.oid = p.pronamespace
     where not t.tgisinternal
       and c.relname in ('moments_posts', 'profile_visits')
       and n.nspname = 'public' and p.pronargs = 0
       and p.proname ilike '%photo_snapshot%'
       and p.proname <> 'falou_photo_snapshot_guard'
  loop
    execute regexp_replace(v_def,
      '^CREATE OR REPLACE FUNCTION public\.falou_photo_snapshot_guard\(\)',
      'CREATE OR REPLACE FUNCTION public.' || quote_ident(r.name)
        || '()');
  end loop;
end;
$$;

drop trigger if exists falou_photo_snapshot_guard on public.moments_posts;
create trigger falou_photo_snapshot_guard
  before insert or update on public.moments_posts
  for each row execute function public.falou_photo_snapshot_guard();
do $$
begin
  if to_regclass('public.profile_visits') is not null
     and exists (select 1 from information_schema.columns
                  where table_schema = 'public'
                    and table_name = 'profile_visits'
                    and column_name = 'visitor_avatar_url')
     and exists (select 1 from information_schema.columns
                  where table_schema = 'public'
                    and table_name = 'profile_visits'
                    and column_name = 'visitor_uid') then
    execute 'drop trigger if exists falou_photo_snapshot_guard '
            || 'on public.profile_visits';
    execute 'create trigger falou_photo_snapshot_guard '
            || 'before insert or update on public.profile_visits '
            || 'for each row execute function '
            || 'public.falou_photo_snapshot_guard()';
  end if;
end;
$$;

do $$
declare
  r record;
begin
  for r in
    select c.relname as tbl, t.tgname
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_proc p on p.oid = t.tgfoid
      join pg_namespace n on n.oid = p.pronamespace
     where not t.tgisinternal
       and c.relname in ('moments_posts', 'profile_visits')
       and n.nspname = 'public'
       and p.proname ilike '%photo_snapshot%'
       and t.tgname <> 'falou_photo_snapshot_guard'
  loop
    execute format('drop trigger %I on public.%I', r.tgname, r.tbl);
  end loop;
end;
$$;

-- Backfill dos posts existentes sem apagar: aliases iguais, kind
-- momento preservado (cliente lê como Momento), snapshot que falta
-- vem de profiles respeitando a lápide.
update public.moments_posts m
   set body = coalesce(nullif(m.body, ''), m.caption, ''),
       caption = coalesce(nullif(m.body, ''), m.caption, ''),
       image_url = coalesce(m.image_url, m.media_url),
       media_url = coalesce(m.image_url, m.media_url),
       media_type = coalesce(
         nullif(btrim(coalesce(m.media_type, '')), ''), m.media,
         case when coalesce(m.image_url, m.media_url) is null
              then 'text' else 'image' end),
       media = coalesce(
         nullif(btrim(coalesce(m.media_type, '')), ''), m.media,
         case when coalesce(m.image_url, m.media_url) is null
              then 'text' else 'image' end),
       kind = coalesce(nullif(btrim(coalesce(m.kind, '')), ''), 'moment'),
       created_at = coalesce(m.created_at, now())
 where m.body is distinct from coalesce(nullif(m.body, ''), m.caption, '')
    or m.caption is distinct from coalesce(nullif(m.body, ''), m.caption, '')
    or m.image_url is distinct from coalesce(m.image_url, m.media_url)
    or m.media_url is distinct from coalesce(m.image_url, m.media_url)
    or m.media_type is null or m.media is null
    or m.kind is null or btrim(coalesce(m.kind, '')) = ''
    or m.created_at is null;
update public.moments_posts m
   set display_name = s.display_name,
       avatar_color = coalesce(m.avatar_color, s.avatar_color),
       avatar_url = case
         when s.avatar_url is null then null
         when m.avatar_url is not null
              and not public.falou_safe_image_url(m.avatar_url)
           then s.avatar_url
         else coalesce(m.avatar_url, s.avatar_url) end
  from public.profiles p
  cross join lateral public.falou_moment_snapshot(p.uid) s
 where p.uid = m.uid
   and (m.display_name is null
        or btrim(coalesce(m.display_name, '')) = ''
        or m.avatar_color is null
        or (s.avatar_url is null and m.avatar_url is not null)
        or (m.avatar_url is not null
            and not public.falou_safe_image_url(m.avatar_url))
        or m.avatar_url is null);
-- Post legado sem perfil e snapshot de vídeo: snapshot limpa.
update public.moments_posts m
   set avatar_url = null
 where m.avatar_url is not null
   and not public.falou_safe_image_url(m.avatar_url)
   and not exists (select 1 from public.profiles p
                    where p.uid = m.uid);

-- ============ H. RPCs de Momentos + guard de comentários ============
-- Autores de posts visíveis (snapshot reparado de profiles, sem
-- e-mail/nascimento). Exige sessão vinculada ou staff verificada.
drop function if exists public.moment_authors(uuid[]);
create function public.moment_authors(p_post_ids uuid[])
returns table (
  post_id uuid, uid bigint, display_name text,
  avatar_color text, avatar_url text
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_me bigint := public.falou_my_uid();
begin
  if v_me is null
     and public.falou_verified_actor_uid(50) is null then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  return query
    select m.id, m.uid,
           coalesce(s.display_name, m.display_name, 'Convidado'),
           coalesce(s.avatar_color, m.avatar_color, '#7C5CFF'),
           case when s.display_name is not null then s.avatar_url
                when public.falou_safe_image_url(m.avatar_url)
                  then m.avatar_url
                else null end
      from public.moments_posts m
      left join lateral public.falou_moment_snapshot(m.uid) s
        on true
     where m.id = any (coalesce(p_post_ids[1:200], '{}'::uuid[]))
       and (public.falou_is_verified_staff(50)
            or m.uid = v_me
            or (m.hidden_at is null
                and (coalesce(m.kind, 'moment') <> 'story'
                     or m.expires_at > now())));
end;
$$;
revoke all on function public.moment_authors(uuid[]) from public, anon;
grant execute on function public.moment_authors(uuid[])
  to authenticated;

-- Ocultar/restaurar: autor oculta o próprio e só restaura o que
-- ele mesmo ocultou (hidden_by = autor ou null); moderação de
-- staff só staff na hierarquia desoculta. UID 1 só ele mesmo.
-- Idempotente no estado já desejado, preservando a moderação.
-- A legada real admin_set_moment_hidden(p_moment_id, p_hidden,
-- p_reason) é DROPada explicitamente antes da canônica
-- (p_post_id, ...): trocar só o nome do parâmetro via create or
-- replace deixaria o chamador antigo quebrando sem aviso e o
-- overload sobreviveria como superfície dupla.
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure::text as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname = 'admin_set_moment_hidden'
       and pg_get_function_identity_arguments(p.oid) in (
         'p_moment_id uuid, p_hidden boolean, p_reason text',
         'p_post_id uuid, p_hidden boolean, p_reason text')
  loop
    execute 'drop function ' || r.sig;
  end loop;
end;
$$;

create function public.admin_set_moment_hidden(
  p_post_id uuid,
  p_hidden boolean,
  p_reason text default null
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_author bigint;
  v_hidden_at timestamptz;
  v_hidden_by bigint;
  v_me bigint := public.falou_my_uid();
  v_staff bigint;
  v_actor bigint;
  v_changed integer;
begin
  select uid, hidden_at, hidden_by
    into v_author, v_hidden_at, v_hidden_by
    from public.moments_posts where id = p_post_id
   for update;
  if v_author is null then
    return false;
  end if;
  if v_author = 1 then
    if not public.falou_is_verified_owner() then
      raise exception 'Momento do dono (UID 1) só ele mesmo oculta/restaura.'
        using errcode = '42501';
    end if;
  elsif not p_hidden and v_hidden_at is not null
        and v_hidden_by is not null and v_hidden_by <> v_author then
    -- Restaurar moderação alheia: autor NÃO desoculta; só staff
    -- na hierarquia (ocultação de 1–3 só ator 1–3 desfaz).
    v_staff := public.falou_verified_actor_uid(50);
    if v_staff is null
       or (v_staff > 3 and v_author <= 50)
       or (v_staff > 3 and v_hidden_by between 1 and 3) then
      raise exception 'Restaurar Momento ocultado pela equipe só a equipe na hierarquia.'
        using errcode = '42501';
    end if;
  elsif v_me is not null and v_me = v_author then
    null; -- autor oculta o próprio e restaura o que ele ocultou
  else
    v_staff := public.falou_verified_actor_uid(50);
    if v_staff is null or (v_staff > 3 and v_author <= 50) then
      raise exception 'Ocultar/restaurar Momento só autor ou staff na hierarquia.'
        using errcode = '42501';
    end if;
  end if;
  -- Idempotente no estado já desejado, sem reescrever quem
  -- ocultou nem o motivo da moderação.
  if p_hidden and v_hidden_at is not null then
    return true;
  end if;
  if not p_hidden and v_hidden_at is null then
    return true;
  end if;
  -- Ator verificado manda no hidden_by (dono = 1 mesmo com perfil
  -- comum vinculado na sessão); autor comum cai no próprio UID.
  v_actor := coalesce(public.falou_verified_actor_uid(50), v_me);
  if p_hidden then
    update public.moments_posts
       set hidden_at = now(),
           hidden_by = coalesce(v_actor, 1),
           hidden_reason = nullif(
             left(btrim(coalesce(p_reason, '')), 300), '')
     where id = p_post_id and hidden_at is null;
  else
    update public.moments_posts
       set hidden_at = null, hidden_by = null, hidden_reason = null
     where id = p_post_id and hidden_at is not null;
  end if;
  get diagnostics v_changed = row_count;
  return v_changed > 0;
end;
$$;
revoke all on function public.admin_set_moment_hidden(uuid, boolean, text)
  from public, anon;
grant execute on function public.admin_set_moment_hidden(uuid, boolean, text)
  to authenticated;

-- Autor apaga o próprio post (staff 1–3 também, nunca o do UID 1
-- por outra pessoa). Comentários/curtidas/views saem junto na
-- mesma transação, sem depender de FK/cascade existir. A legada
-- real delete_own_moment(p_moment_id uuid) é DROPada
-- explicitamente antes da canônica (p_post_id): sem overload.
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure::text as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname = 'delete_own_moment'
       and pg_get_function_identity_arguments(p.oid) in (
         'p_moment_id uuid', 'p_post_id uuid')
  loop
    execute 'drop function ' || r.sig;
  end loop;
end;
$$;

create function public.delete_own_moment(p_post_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_author bigint;
  v_me bigint := public.falou_my_uid();
  v_staff bigint := public.falou_verified_actor_uid(3);
begin
  if p_post_id is null then
    return true;
  end if;
  select uid into v_author
    from public.moments_posts where id = p_post_id;
  if not found then
    return true;
  end if;
  if v_author = 1 and not public.falou_is_verified_owner() then
    raise exception 'Momento do dono (UID 1) só ele mesmo apaga.'
      using errcode = '42501';
  end if;
  if coalesce(v_me, 0) <> v_author and v_staff is null then
    raise exception 'Sessão verificada necessária: só o autor (ou staff UID 1–3) apaga o Momento.'
      using errcode = '42501';
  end if;
  delete from public.moment_comments where post_id = p_post_id;
  delete from public.moment_likes where post_id = p_post_id;
  delete from public.story_views where post_id = p_post_id;
  delete from public.moments_posts
   where id = p_post_id and uid = v_author;
  return true;
end;
$$;
revoke all on function public.delete_own_moment(uuid) from public, anon;
grant execute on function public.delete_own_moment(uuid)
  to authenticated;

create or replace function public.delete_own_moment_comment(
  p_comment_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_author bigint;
  v_me bigint := public.falou_my_uid();
  v_staff bigint := public.falou_verified_actor_uid(3);
begin
  if p_comment_id is null then
    return true;
  end if;
  select uid into v_author
    from public.moment_comments where id = p_comment_id;
  if not found then
    return true;
  end if;
  if v_author = 1 and not public.falou_is_verified_owner() then
    raise exception 'Comentário do dono (UID 1) só ele mesmo apaga.'
      using errcode = '42501';
  end if;
  if coalesce(v_me, 0) <> v_author and v_staff is null then
    raise exception 'Sessão verificada necessária: só o autor (ou staff UID 1–3) apaga o comentário.'
      using errcode = '42501';
  end if;
  delete from public.moment_comments
   where id = p_comment_id and uid = v_author;
  return true;
end;
$$;
revoke all on function public.delete_own_moment_comment(uuid)
  from public, anon;
grant execute on function public.delete_own_moment_comment(uuid)
  to authenticated;

-- Comentário: snapshot do servidor, texto cortado, post visível.
create or replace function public.falou_protect_moment_comment()
returns trigger
language plpgsql
as $$
declare
  v_snap record;
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin')
     and auth.uid() is null then
    NEW.id := coalesce(NEW.id, gen_random_uuid());
    NEW.body := left(coalesce(NEW.body, ''), 500);
    NEW.created_at := coalesce(NEW.created_at, now());
    return NEW;
  end if;
  if TG_OP = 'UPDATE' then
    NEW.id := OLD.id;
    NEW.post_id := OLD.post_id;
    NEW.uid := OLD.uid;
    NEW.display_name := OLD.display_name;
    NEW.body := OLD.body;
    NEW.created_at := OLD.created_at;
    return NEW;
  end if;
  if NEW.uid = 1 and not public.falou_is_verified_owner() then
    raise exception 'Comentário do dono exige a sessão verificada do dono.'
      using errcode = '42501';
  end if;
  if not public.falou_can_insert_moment(NEW.uid) then
    raise exception 'Só autor vinculado com cadastro completo (ou staff verificada) comenta.'
      using errcode = '42501';
  end if;
  -- Story expirado é fechado para comentar e curtir (coerente
  -- com a policy de likes); ler o próprio histórico continua.
  if not exists (
    select 1 from public.moments_posts m
     where m.id = NEW.post_id
       and m.hidden_at is null
       and (coalesce(m.kind, 'moment') <> 'story'
            or m.expires_at > now())
  ) then
    raise exception 'Post não está visível para comentar.'
      using errcode = '42501';
  end if;
  select * into v_snap from public.falou_moment_snapshot(NEW.uid);
  NEW.display_name := coalesce(v_snap.display_name, 'Convidado');
  NEW.body := left(btrim(coalesce(NEW.body, '')), 500);
  if NEW.body = '' then
    raise exception 'Comentário vazio.' using errcode = '42501';
  end if;
  NEW.id := coalesce(NEW.id, gen_random_uuid());
  NEW.created_at := now();
  return NEW;
end;
$$;

drop trigger if exists falou_protect_moment_comment
  on public.moment_comments;
create trigger falou_protect_moment_comment
  before insert or update on public.moment_comments
  for each row execute function public.falou_protect_moment_comment();
-- Trigger legado de comentário com outro nome sai explicitamente:
-- só o canônico executa, sem guard duplicado.
do $$
declare
  r record;
begin
  for r in
    select t.tgname
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_proc p on p.oid = t.tgfoid
      join pg_namespace n on n.oid = p.pronamespace
     where not t.tgisinternal and c.relname = 'moment_comments'
       and n.nspname = 'public'
       and p.proname ilike '%protect_moment_comment%'
       and t.tgname <> 'falou_protect_moment_comment'
  loop
    execute format('drop trigger %I on public.moment_comments',
                   r.tgname);
  end loop;
end;
$$;

-- ============ I. Policies/grants: fechar a brecha ============
-- Policy permissiva antiga (profiles insert/select true etc.) é
-- OR com a nova: sai TODA policy dessas tabelas e entra só a
-- canônica. Grant de tabela também sai; volta só coluna segura.
do $$
declare
  r record;
begin
  for r in
    select schemaname, tablename, policyname
      from pg_policies
     where schemaname = 'public'
       and tablename in ('profiles', 'moments_posts',
                         'moment_comments', 'moment_likes',
                         'story_views')
  loop
    execute format('drop policy %I on public.%I',
                   r.policyname, r.tablename);
  end loop;
end;
$$;

alter table public.profiles enable row level security;
alter table public.moments_posts enable row level security;
alter table public.moment_comments enable row level security;
alter table public.moment_likes enable row level security;
alter table public.story_views enable row level security;

-- Privilégio de COLUNA pré-existente sai coluna a coluna, nas 5
-- tabelas + profiles_public (858 grants no dump real, view
-- gravável inclusive), ANTES dos grants canônicos: grant legado
-- em coluna
-- sensível (email/birth_date/auth_id/motivos...) não sobrevive
-- escondido atrás do revoke de tabela, em nenhuma versão do
-- Postgres nem com grant option. Só depois volta o canônico.
do $$
declare
  r record;
begin
  for r in
    select c.relname as tbl, a.attname as col
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid
     where n.nspname = 'public'
       and c.relname in ('profiles', 'moments_posts',
                         'moment_comments', 'moment_likes',
                         'story_views', 'profiles_public')
       and a.attnum > 0 and not a.attisdropped
     order by c.relname, a.attnum
  loop
    execute format(
      'revoke select (%I), insert (%I), update (%I), '
      || 'references (%I) on public.%I '
      || 'from public, anon, authenticated',
      r.col, r.col, r.col, r.col, r.tbl);
  end loop;
end;
$$;

revoke all on public.profiles from public, anon, authenticated;
revoke all on public.moments_posts from public, anon, authenticated;
revoke all on public.moment_comments from public, anon, authenticated;
revoke all on public.moment_likes from public, anon, authenticated;
revoke all on public.story_views from public, anon, authenticated;
do $$
begin
  if to_regclass('public.profiles_public') is not null then
    execute 'revoke all on public.profiles_public '
            || 'from public, anon, authenticated';
  end if;
end;
$$;

-- profiles: select só colunas seguras. Fora: email, birth_date,
-- auth_id, age crua, peer_id, room_code, motivos/by de ban/painel/
-- foto, terms_version, room_fx, notif_prefs.
grant select (
  uid, display_name, avatar_color, avatar_url, age_range, interests,
  language, vibe, xp, level, is_admin, provider, created_at, gender,
  cover_photos, bio, tags, equipped_frame, equipped_bubble,
  display_tag, last_seen, last_seen_at, banned_at, banned_until,
  photo_removed_at, panel_revoked_at, pet_id, country, hide_age,
  pet_equipped, pet_aura, pet_display, fallou_star_until,
  terms_accepted_at, registration_complete
) on public.profiles to authenticated;
-- Anon mínimo justificado: preview público/oficial de perfil
-- completo (uid/nome/avatar/pet/is_admin), nada além disso.
grant select (uid, display_name, avatar_color, avatar_url, pet_id,
              is_admin, registration_complete)
  on public.profiles to anon;
-- Update só do próprio, só colunas seguras (clamp/guardas legados
-- de mérito/ban/panel continuam por cima). Sem insert/delete/
-- truncate para anon/authenticated. xp/level só por sync_my_xp e
-- room_code só por bind_my_room_code (update direto roubaria ID
-- de sala e forjaria mérito); peer_id não é do cliente.
-- birth_date FICA no update direto de propósito (avaliado): o
-- cliente atual grava pet/birth_date/country/hide_age no MESMO
-- update secundário — tirar a coluna derrubaria o lote inteiro
-- (inclusive hide_age, que é fail-closed na tela) sem ganho,
-- porque quem congela é o clamp pelo marcador
-- registration_completed_at: depois de completar, update direto
-- de birth_date é revertido em silêncio e o register recusa com
-- erro claro; antes de completar, corrigir o nascimento é o
-- cadastro incompleto funcionando. registration_completed_at
-- NÃO entra em select/update de cliente nenhum.
grant update (
  display_name, avatar_color, avatar_url, age_range, interests,
  language, vibe, gender, birth_date, country, pet_id, bio, tags,
  cover_photos, equipped_frame, equipped_bubble, pet_equipped,
  pet_aura, pet_display, hide_age, age, last_seen, last_seen_at,
  terms_accepted_at, terms_version, room_fx, notif_prefs
) on public.profiles to authenticated;

create policy "profiles select" on public.profiles
  for select to authenticated
  using (
    registration_complete
    or auth_id = auth.uid()
    or public.falou_is_verified_staff(50));
create policy "profiles select anon" on public.profiles
  for select to anon
  using (registration_complete);
create policy "profiles insert" on public.profiles
  for insert to anon, authenticated
  with check (false);
create policy "profiles update" on public.profiles
  for update to authenticated
  using (auth_id is not null and auth_id = auth.uid())
  with check (auth_id is not null and auth_id = auth.uid());
create policy "profiles delete" on public.profiles
  for delete to anon, authenticated
  using (false);

-- moments: select hidden/story, insert autor provado, sem
-- update/delete direto (ocultar/apagar só pelas RPCs da seção H).
grant select on public.moments_posts to authenticated;
grant insert (
  id, uid, display_name, avatar_color, avatar_url, body, image_url,
  caption, media_url, kind, media_type, media, expires_at
) on public.moments_posts to authenticated;

create policy "moments_posts select" on public.moments_posts
  for select to authenticated
  using (
    public.falou_is_verified_staff(50)
    or uid = public.falou_my_uid()
    or (hidden_at is null
        and (coalesce(kind, 'moment') <> 'story'
             or expires_at > now())));
create policy "moments_posts insert" on public.moments_posts
  for insert to authenticated
  with check (public.falou_can_insert_moment(uid));
create policy "moments_posts update" on public.moments_posts
  for update to anon, authenticated
  using (false) with check (false);
create policy "moments_posts delete" on public.moments_posts
  for delete to anon, authenticated
  using (false);

-- comments: lê quem vê o post; escreve autor provado; apagar
-- só RPC. Select de TABELA fica (Realtime postgres_changes;
-- inventário de colunas fail-closed na seção A) e o cliente
-- seleciona explícito (id,post_id,uid,display_name,body,
-- created_at) — coluna futura não vaza para o cliente.
grant select on public.moment_comments to authenticated;
grant insert (id, post_id, uid, display_name, body)
  on public.moment_comments to authenticated;
create policy "moment_comments select" on public.moment_comments
  for select to authenticated
  using (
    public.falou_is_verified_staff(50)
    or uid = public.falou_my_uid()
    or exists (
      select 1 from public.moments_posts m
       where m.id = post_id
         and m.hidden_at is null
         and (coalesce(m.kind, 'moment') <> 'story'
              or m.expires_at > now()
              or m.uid = public.falou_my_uid())));
create policy "moment_comments insert" on public.moment_comments
  for insert to authenticated
  with check (public.falou_can_insert_moment(uid));
create policy "moment_comments update" on public.moment_comments
  for update to anon, authenticated
  using (false) with check (false);
create policy "moment_comments delete" on public.moment_comments
  for delete to anon, authenticated
  using (false);

-- likes: contagem de post visível, curtir/descurtir só o
-- próprio. v6: select/insert de COLUNA (só conhecidas; id/
-- reaction quando existem), delete de tabela (sem coluna).
-- Fora do Realtime e cliente seleciona explícito: seguro.
grant select (post_id, uid, created_at)
  on public.moment_likes to authenticated;
grant insert (post_id, uid)
  on public.moment_likes to authenticated;
grant delete on public.moment_likes to authenticated;
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public'
                and table_name = 'moment_likes'
                and column_name = 'id') then
    execute 'grant select (id) on public.moment_likes '
            || 'to authenticated';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public'
                and table_name = 'moment_likes'
                and column_name = 'reaction') then
    execute 'grant select (reaction) on public.moment_likes '
            || 'to authenticated';
  end if;
end;
$$;
create policy "moment_likes select" on public.moment_likes
  for select to authenticated
  using (
    uid = public.falou_my_uid()
    or public.falou_is_verified_staff(50)
    or exists (
      select 1 from public.moments_posts m
       where m.id = post_id
         and m.hidden_at is null
         and (coalesce(m.kind, 'moment') <> 'story'
              or m.expires_at > now()
              or m.uid = public.falou_my_uid())));
create policy "moment_likes insert" on public.moment_likes
  for insert to authenticated
  with check (
    public.falou_can_insert_moment(uid)
    and exists (
      select 1 from public.moments_posts m
       where m.id = post_id
         and m.hidden_at is null
         and (coalesce(m.kind, 'moment') <> 'story'
              or m.expires_at > now())));
create policy "moment_likes update" on public.moment_likes
  for update to anon, authenticated
  using (false) with check (false);
create policy "moment_likes delete" on public.moment_likes
  for delete to authenticated
  using (uid = public.falou_my_uid());

-- story_views: quem viu só o autor do story (e a própria
-- view). v6: select/insert de COLUNA (viewed_at quando existe).
grant select (post_id, uid, created_at)
  on public.story_views to authenticated;
grant insert (post_id, uid)
  on public.story_views to authenticated;
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public'
                and table_name = 'story_views'
                and column_name = 'viewed_at') then
    execute 'grant select (viewed_at) on public.story_views '
            || 'to authenticated';
  end if;
end;
$$;
create policy "story_views select" on public.story_views
  for select to authenticated
  using (
    uid = public.falou_my_uid()
    or public.falou_is_verified_staff(50)
    or exists (
      select 1 from public.moments_posts m
       where m.id = post_id and m.uid = public.falou_my_uid()));
create policy "story_views insert" on public.story_views
  for insert to authenticated
  with check (
    public.falou_can_insert_moment(uid)
    and exists (
      select 1 from public.moments_posts m
       where m.id = post_id
         and coalesce(m.kind, 'moment') = 'story'
         and m.hidden_at is null
         and m.expires_at > now()));
create policy "story_views update" on public.story_views
  for update to anon, authenticated
  using (false) with check (false);
create policy "story_views delete" on public.story_views
  for delete to anon, authenticated
  using (false);

-- profiles_public segura: só perfil completo, colunas públicas,
-- idade calculada (nunca nascimento/e-mail/auth), SÓ authenticated.
-- Anon fica apenas no mínimo de profiles (preview oficial); a
-- view com idade/xp/capa/bio não é superfície pública.
drop view if exists public.profiles_public;
create view public.profiles_public as
select
  p.uid, p.display_name, p.avatar_color,
  case when public.falou_safe_image_url(p.avatar_url)
       then p.avatar_url else null end as avatar_url,
  p.age_range,
  p.interests, p.language, p.vibe, p.xp, p.level, p.is_admin,
  p.provider, p.created_at,
  case lower(btrim(coalesce(p.gender, '')))
    when 'masculino' then 'masculino'
    when 'feminino' then 'feminino'
    when 'outro' then 'outro'
    when 'prefiro-nao-dizer' then 'prefiro-nao-dizer'
    when 'prefiro não dizer' then 'prefiro-nao-dizer'
    else null end as gender,
  (select coalesce(array_agg(u order by ord), '{}')
     from unnest(coalesce(p.cover_photos, '{}'))
       with ordinality as c(u, ord)
    where public.falou_safe_image_url(u)) as cover_photos,
  p.bio, p.tags, p.equipped_frame, p.equipped_bubble,
  p.display_tag, p.last_seen_at, p.banned_at, p.banned_until,
  p.photo_removed_at, p.pet_id, p.country, p.hide_age,
  p.pet_equipped, p.pet_aura, p.pet_display, p.fallou_star_until,
  p.registration_complete,
  case
    when p.birth_date is null or coalesce(p.hide_age, false) then null
    when extract(year from age(current_date, p.birth_date))::int
         between 18 and 100
      then extract(year from age(current_date, p.birth_date))::int
    else null
  end as age_years
from public.profiles p
where p.registration_complete;
revoke all on public.profiles_public
  from public, anon, authenticated;
grant select on public.profiles_public to authenticated;

-- Índices de leitura (feed/perfil/story/comentários).
create index if not exists moments_posts_feed_087_idx
  on public.moments_posts (created_at desc)
  where hidden_at is null;
create index if not exists moments_posts_uid_created_087_idx
  on public.moments_posts (uid, created_at desc);
create index if not exists moments_posts_story_087_idx
  on public.moments_posts (expires_at)
  where kind = 'story' and hidden_at is null;
create index if not exists moment_comments_post_087_idx
  on public.moment_comments (post_id, created_at);
create index if not exists profiles_last_seen_087_idx
  on public.profiles (last_seen_at desc);

-- Realtime final no escopo: profiles/story_views/moment_likes
-- FORA da publication, moments_posts/moment_comments DENTRO.
-- postgres_changes de profiles entregaria motivos/by/room_code e
-- o de story_views quem viu cada story, furando grants de coluna;
-- ban/foto/painel chegam pelo polling de 15 s do cliente e pelas
-- RPCs da seção F. Demais tabelas publicadas não são tocadas.
do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'story_views', 'moment_likes']
  loop
    if exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public' and tablename = t
    ) then
      execute format(
        'alter publication supabase_realtime drop table public.%I',
        t);
    end if;
  end loop;
  foreach t in array array['moments_posts', 'moment_comments']
  loop
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public' and tablename = t
    ) then
      execute format(
        'alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end;
$$;

-- Função de trigger do escopo não é RPC: execute de cliente sai
-- (trigger continua executando; PostgREST não ganha superfície).
do $$
declare
  r record;
begin
  for r in
    select distinct p.oid::regprocedure::text as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and pg_get_function_result(p.oid) = 'trigger'
       and (exists (
              select 1 from pg_trigger t
                join pg_class c on c.oid = t.tgrelid
               where t.tgfoid = p.oid and not t.tgisinternal
                 and c.relname in ('profiles', 'moments_posts',
                                   'moment_comments', 'moment_likes',
                                   'story_views'))
         -- legada conhecida já desanexada pela 087 também perde
         -- execute: sobrevive inerte, nunca como RPC
         or p.proname ilike '%clamp%' or p.proname ilike '%owner%'
         or p.proname ilike '%photo%' or p.proname ilike '%merit%'
         or p.proname ilike '%panel%' or p.proname ilike '%identity%'
         or p.proname ilike '%staff%'
         or p.proname ilike '%protect_moment%'
         or p.proname ilike '%moment_guard%'
         or p.proname ilike '%photo_snapshot%'
         or p.proname ilike '%protect_moment_comment%')
  loop
    execute 'revoke all on function ' || r.sig
            || ' from public, anon, authenticated';
  end loop;
end;
$$;

-- Helpers chamados por trigger/policy executam como quem chama:
-- execute para authenticated (só devolvem dado da própria sessão,
-- validação pura ou snapshot público nome/cor/foto sem lápide).
grant execute on function public.falou_valid_uid(bigint)
  to authenticated;
grant execute on function public.falou_confirmed_auth_email()
  to authenticated;
grant execute on function public.falou_is_verified_owner()
  to authenticated;
grant execute on function public.falou_verified_actor_uid(bigint)
  to authenticated;
grant execute on function public.falou_uid_linked(bigint)
  to authenticated;
grant execute on function public.falou_media_url_ok(text)
  to authenticated;
grant execute on function public.falou_safe_image_url(text)
  to authenticated;
grant execute on function public.falou_story_photo_ok(text)
  to authenticated;
grant execute on function public.falou_audio_url_ok(text)
  to authenticated;
grant execute on function public.falou_photo_url_ok(text)
  to authenticated;
grant execute on function public.falou_video_url_ok(text)
  to authenticated;
grant execute on function public.falou_moment_media_ok(text, text)
  to authenticated;
grant execute on function public.falou_level_from_xp(integer)
  to authenticated;
grant execute on function public.falou_country_name(text)
  to authenticated;
grant execute on function public.falou_name_skeleton(text)
  to authenticated;
grant execute on function public.falou_reserved_name(text)
  to authenticated;
grant execute on function public.falou_gender_norm(text)
  to authenticated;
grant execute on function public.falou_profile_missing(public.profiles)
  to authenticated;
grant execute on function public.falou_moment_snapshot(bigint)
  to authenticated;

-- ============ J. Pós-condições (aborta tudo se divergir) ============
do $$
declare
  v_bad text;
begin
  if public.falou_valid_uid(50) is not true
     or public.falou_valid_uid(51) is not false
     or public.falou_valid_uid(99999) is not false
     or public.falou_valid_uid(100000) is not true
     or public.falou_valid_uid(1) is not true
     or public.falou_valid_uid(0) is not false
     or public.falou_valid_uid(null) is not false then
    raise exception 'falou_valid_uid fora do piso 100000 após a 087.';
  end if;
  if to_regprocedure(
       'public.register_profile(text,date,text,text,text,text,text,'
       || 'text,text[],text,text,text,boolean,bigint)') is null then
    raise exception 'register_profile da 087 não nasceu.';
  end if;
  if (select count(*) from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and p.proname = 'link_my_auth_id') <> 1
     or to_regprocedure('public.link_my_auth_id(bigint)') is null then
    raise exception 'link_my_auth_id não ficou único (bigint) após a 087.';
  end if;
  if has_function_privilege('anon', 'public.next_user_uid()', 'execute')
     or has_function_privilege(
          'authenticated', 'public.next_user_uid()', 'execute')
     or has_function_privilege(
          'public', 'public.next_user_uid()', 'execute') then
    raise exception 'next_user_uid continua executável pelo cliente.';
  end if;
  -- link_my_auth_id: SÓ authenticated (execute aberto do
  -- fingerprint fresco fechado na seção F e conferido aqui).
  if has_function_privilege(
       'anon', 'public.link_my_auth_id(bigint)', 'execute')
     or has_function_privilege(
          'public', 'public.link_my_auth_id(bigint)', 'execute')
     or not has_function_privilege(
          'authenticated', 'public.link_my_auth_id(bigint)',
          'execute') then
    raise exception
      'link_my_auth_id fora do destino fechado após a 087 v6 (só authenticated).';
  end if;
  if exists (select 1 from pg_proc p
              join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public'
               and p.proname = 'next_user_uid'
               and (not p.prosecdef
                 or pg_get_function_result(p.oid) <> 'bigint'
                 or pg_get_function_identity_arguments(p.oid) <> ''
                 or rtrim(btrim(regexp_replace(
                      lower(coalesce(p.prosrc, '')),
                      '\s+', ' ', 'g')), ';')
                    <> 'select nextval(''public.user_uid_seq'')')) then
    raise exception
      'next_user_uid não ficou security definer de corpo exato após a 087.';
  end if;

  -- Legadas (v4) + frame integer (v5) + frame text+bigint
  -- (v6) pós-condição: mesma forma exata da pré-condição (sem
  -- overload/variante; secdef livre SÓ nas integer, secdef
  -- exato na text+bigint) e execute fechado. frame_allowed em
  -- TODAS as assinaturas: public/anon/authenticated SEM
  -- execute (mérito via wrapper self-only, conferido abaixo).
  -- delete_my_account: authenticated sim, anon/public não.
  -- Ausência continua aceitável.
  select string_agg(p.proname || '('
           || pg_get_function_identity_arguments(p.oid) || ')', ', ')
    into v_bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname in ('falou_account_link_state',
       'falou_frame_allowed', 'falou_promotion_panel_guard',
       'falou_session_owner_uid', 'falou_session_uid',
       'delete_my_account')
     and not exists (
       select 1 from (values
         ('falou_account_link_state',
          'p_uid bigint, p_lock boolean', 'jsonb', true),
         ('falou_frame_allowed',
          'p_uid bigint, p_frame text, p_pet_id text',
          'boolean', true),
         ('falou_frame_allowed',
          'p_uid bigint, p_frame text, p_pet_id text, '
          || 'p_xp bigint', 'boolean', true),
         ('falou_frame_allowed',
          'p_uid bigint, p_frame text, p_level integer',
          'boolean', null),
         ('falou_frame_allowed',
          'p_uid bigint, p_frame text, p_level integer, '
          || 'p_xp integer', 'boolean', null),
         ('falou_promotion_panel_guard', '', 'trigger', false),
         ('falou_session_owner_uid', '', 'bigint', true),
         ('falou_session_uid', '', 'bigint', true),
         ('delete_my_account', 'p_uid bigint', 'boolean', true)
       ) as ok(nome, args, retorno, secdef)
       where ok.nome = p.proname
         and ok.args = pg_get_function_identity_arguments(p.oid)
         and ok.retorno = pg_get_function_result(p.oid)
         and (ok.secdef is null or ok.secdef = p.prosecdef)
         and pg_get_userbyid(p.proowner)
             in ('postgres', 'supabase_admin'));
  if v_bad is not null then
    raise exception 'Legada divergente após a 087 v6: %', v_bad;
  end if;
  if (to_regprocedure(
        'public.falou_account_link_state(bigint,boolean)') is not null
      and (has_function_privilege('anon',
             'public.falou_account_link_state(bigint,boolean)',
             'execute')
        or has_function_privilege('authenticated',
             'public.falou_account_link_state(bigint,boolean)',
             'execute')
        or has_function_privilege('public',
             'public.falou_account_link_state(bigint,boolean)',
             'execute')))
     or (to_regprocedure('public.falou_session_owner_uid()') is not null
      and (has_function_privilege('anon',
             'public.falou_session_owner_uid()', 'execute')
        or has_function_privilege('authenticated',
             'public.falou_session_owner_uid()', 'execute')
        or has_function_privilege('public',
             'public.falou_session_owner_uid()', 'execute')))
     or (to_regprocedure('public.falou_session_uid()') is not null
      and (has_function_privilege('anon',
             'public.falou_session_uid()', 'execute')
        or has_function_privilege('authenticated',
             'public.falou_session_uid()', 'execute')
        or has_function_privilege('public',
             'public.falou_session_uid()', 'execute')))
     or (to_regprocedure(
           'public.falou_promotion_panel_guard()') is not null
      and (has_function_privilege('anon',
             'public.falou_promotion_panel_guard()', 'execute')
        or has_function_privilege('authenticated',
             'public.falou_promotion_panel_guard()', 'execute')
        or has_function_privilege('public',
             'public.falou_promotion_panel_guard()', 'execute')))
     or (to_regprocedure(
           'public.falou_frame_allowed(bigint,text,text)') is not null
      and (has_function_privilege('anon',
             'public.falou_frame_allowed(bigint,text,text)',
             'execute')
        or has_function_privilege('authenticated',
             'public.falou_frame_allowed(bigint,text,text)',
             'execute')
        or has_function_privilege('public',
             'public.falou_frame_allowed(bigint,text,text)',
             'execute')))
     or (to_regprocedure(
           'public.falou_frame_allowed(bigint,text,text,bigint)')
         is not null
      and (has_function_privilege('anon',
             'public.falou_frame_allowed(bigint,text,text,bigint)',
             'execute')
        or has_function_privilege('authenticated',
             'public.falou_frame_allowed(bigint,text,text,bigint)',
             'execute')
        or has_function_privilege('public',
             'public.falou_frame_allowed(bigint,text,text,bigint)',
             'execute')))
     or (to_regprocedure(
           'public.falou_frame_allowed(bigint,text,integer)')
         is not null
      and (has_function_privilege('anon',
             'public.falou_frame_allowed(bigint,text,integer)',
             'execute')
        or has_function_privilege('authenticated',
             'public.falou_frame_allowed(bigint,text,integer)',
             'execute')
        or has_function_privilege('public',
             'public.falou_frame_allowed(bigint,text,integer)',
             'execute')))
     or (to_regprocedure(
           'public.falou_frame_allowed(bigint,text,integer,integer)')
         is not null
      and (has_function_privilege('anon',
             'public.falou_frame_allowed(bigint,text,integer,integer)',
             'execute')
        or has_function_privilege('authenticated',
             'public.falou_frame_allowed(bigint,text,integer,integer)',
             'execute')
        or has_function_privilege('public',
             'public.falou_frame_allowed(bigint,text,integer,integer)',
             'execute')))
     or (to_regprocedure('public.delete_my_account(bigint)') is not null
      and (has_function_privilege('anon',
             'public.delete_my_account(bigint)', 'execute')
        or has_function_privilege('public',
             'public.delete_my_account(bigint)', 'execute')
        or not has_function_privilege('authenticated',
             'public.delete_my_account(bigint)', 'execute'))) then
    raise exception
      'Execute de legada fora do destino fechado após a 087 v6.';
  end if;
  if exists (select 1 from pg_proc p
              join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public'
               and p.proname = 'falou_promotion_panel_guard')
     and not exists (
       select 1 from pg_trigger t
         join pg_class c on c.oid = t.tgrelid
         join pg_proc p on p.oid = t.tgfoid
        where not t.tgisinternal and c.relname = 'uid_promotions'
          and p.proname = 'falou_promotion_panel_guard') then
    raise exception
      'Trigger de uid_promotions não preservado após a 087 v5.';
  end if;
  -- Mérito v6: wrapper self-only presente p/ cada frame
  -- presente (authenticated sim, anon/public não), clean_tags
  -- só authenticated e nenhum trigger invoker de profiles
  -- chamando frame_allowed direto (quebraria fechado).
  if (to_regprocedure(
        'public.falou_frame_allowed(bigint,text,text)') is not null
      and (to_regprocedure(
             'public.falou_frame_allowed_self(bigint,text,text)')
           is null
        or not has_function_privilege('authenticated',
             'public.falou_frame_allowed_self(bigint,text,text)',
             'execute')
        or has_function_privilege('anon',
             'public.falou_frame_allowed_self(bigint,text,text)',
             'execute')
        or has_function_privilege('public',
             'public.falou_frame_allowed_self(bigint,text,text)',
             'execute')))
     or (to_regprocedure(
           'public.falou_frame_allowed(bigint,text,text,bigint)')
         is not null
      and (to_regprocedure(
             'public.falou_frame_allowed_self(bigint,text,text,bigint)')
           is null
        or not has_function_privilege('authenticated',
             'public.falou_frame_allowed_self(bigint,text,text,bigint)',
             'execute')
        or has_function_privilege('anon',
             'public.falou_frame_allowed_self(bigint,text,text,bigint)',
             'execute')
        or has_function_privilege('public',
             'public.falou_frame_allowed_self(bigint,text,text,bigint)',
             'execute')))
     or (to_regprocedure('public.falou_clean_tags(text[])') is not null
      and (not has_function_privilege('authenticated',
             'public.falou_clean_tags(text[])', 'execute')
        or has_function_privilege('anon',
             'public.falou_clean_tags(text[])', 'execute')
        or has_function_privilege('public',
             'public.falou_clean_tags(text[])', 'execute'))) then
    raise exception
      'Wrapper de mérito/clean_tags fora do destino após a 087 v6.';
  end if;
  select string_agg(distinct p.proname, ', ') into v_bad
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_proc p on p.oid = t.tgfoid
   where not t.tgisinternal and c.relname = 'profiles'
     and not p.prosecdef
     and coalesce(p.prosrc, '') ~ 'falou_frame_allowed\s*\('
     and coalesce(p.prosrc, '') !~ 'falou_frame_allowed_self\s*\(';
  if v_bad is not null then
    raise exception
      'Trigger invoker de profiles chamando frame direto após a 087 v6 (%).', v_bad;
  end if;
  if has_table_privilege('authenticated', 'public.profiles', 'insert')
     or has_table_privilege('authenticated', 'public.profiles', 'delete')
     or has_table_privilege('authenticated', 'public.profiles', 'truncate')
     or has_table_privilege('anon', 'public.profiles', 'insert')
     or has_column_privilege(
          'authenticated', 'public.profiles', 'email', 'select')
     or has_column_privilege(
          'authenticated', 'public.profiles', 'birth_date', 'select')
     or has_column_privilege(
          'authenticated', 'public.profiles', 'auth_id', 'select') then
    raise exception 'profiles continua aberta além das colunas seguras.';
  end if;
  if has_table_privilege('authenticated', 'public.moments_posts', 'update')
     or has_table_privilege('authenticated', 'public.moments_posts', 'delete')
     or has_table_privilege(
          'authenticated', 'public.moments_posts', 'truncate')
     or has_table_privilege('anon', 'public.moments_posts', 'select') then
    raise exception 'moments_posts continua aberta além do insert/select.';
  end if;
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'moments_posts'
       and policyname = 'moments_posts insert'
       and with_check like '%falou_can_insert_moment%') then
    raise exception 'Policy moments_posts insert sem autor provado.';
  end if;
  if exists (
    select 1 from pg_policies
     where schemaname = 'public'
       and tablename in ('profiles', 'moments_posts')
       and (qual = 'true' or with_check = 'true')) then
    raise exception 'Policy true sobreviveu à 087 (brecha aberta).';
  end if;

  -- Colunas sensíveis fora do select direto (authenticated e anon)
  -- e xp/level/room_code fora do update direto: só pelas RPCs.
  if exists (
    select 1 from (values
      ('email'), ('birth_date'), ('auth_id'), ('peer_id'),
      ('room_code'), ('ban_reason'), ('banned_by'),
      ('ban_protocol'), ('panel_revoked_by'),
      ('panel_revoked_reason'), ('photo_removed_by'),
      ('photo_removed_avatar_url'),
      ('photo_removed_cover_photos'), ('terms_version'),
      ('room_fx'), ('notif_prefs'),
      ('registration_completed_at')) as c(col)
     where has_column_privilege(
             'authenticated', 'public.profiles', c.col, 'select')
        or has_column_privilege(
             'anon', 'public.profiles', c.col, 'select')) then
    raise exception 'Coluna sensível de profiles legível por select direto após a 087.';
  end if;
  if has_column_privilege(
       'authenticated', 'public.profiles',
       'registration_completed_at', 'update')
     or has_column_privilege(
       'anon', 'public.profiles',
       'registration_completed_at', 'update') then
    raise exception 'registration_completed_at gravável pelo cliente após a 087.';
  end if;
  if has_column_privilege(
       'authenticated', 'public.profiles', 'xp', 'update')
     or has_column_privilege(
       'authenticated', 'public.profiles', 'level', 'update')
     or has_column_privilege(
       'authenticated', 'public.profiles', 'room_code', 'update')
     or has_column_privilege(
       'authenticated', 'public.profiles', 'peer_id', 'update') then
    raise exception 'xp/level/room_code/peer_id graváveis por update direto após a 087.';
  end if;

  -- Anon mínimo e truncate/update/delete diretos fechados nas
  -- cinco tabelas (likes delete do próprio é a única exceção).
  if has_table_privilege('anon', 'public.moments_posts', 'select')
     or has_table_privilege('anon', 'public.moment_comments', 'select')
     or has_table_privilege('anon', 'public.moment_likes', 'select')
     or has_table_privilege('anon', 'public.story_views', 'select')
     or has_table_privilege('anon', 'public.profiles', 'update')
     or has_table_privilege('anon', 'public.profiles', 'delete')
     or has_table_privilege('anon', 'public.profiles', 'truncate')
     or has_table_privilege(
          'authenticated', 'public.moment_comments', 'update')
     or has_table_privilege(
          'authenticated', 'public.moment_comments', 'delete')
     or has_table_privilege(
          'authenticated', 'public.moment_comments', 'truncate')
     or has_table_privilege(
          'authenticated', 'public.moment_likes', 'update')
     or has_table_privilege(
          'authenticated', 'public.moment_likes', 'truncate')
     or has_table_privilege(
          'authenticated', 'public.story_views', 'update')
     or has_table_privilege(
          'authenticated', 'public.story_views', 'delete')
     or has_table_privilege(
          'authenticated', 'public.story_views', 'truncate')
     or has_table_privilege(
          'anon', 'public.moment_comments', 'truncate')
     or has_table_privilege('anon', 'public.moment_likes', 'truncate')
     or has_table_privilege('anon', 'public.story_views', 'truncate')
     or has_table_privilege(
          'anon', 'public.moments_posts', 'truncate') then
    raise exception 'Anon/truncate/update/delete direto aberto após a 087.';
  end if;
  if exists (
    select 1 from pg_policies
     where schemaname = 'public'
       and tablename in ('moment_comments', 'moment_likes',
                         'story_views')
       and (qual = 'true' or with_check = 'true')) then
    raise exception 'Policy true em comments/likes/views sobreviveu à 087.';
  end if;
  if (select count(distinct tablename) from pg_policies
       where schemaname = 'public'
         and tablename in ('moment_comments', 'moment_likes',
                           'story_views')) <> 3 then
    raise exception 'comments/likes/views sem policy canônica após a 087.';
  end if;

  -- profiles_public só colunas públicas, legível SÓ por
  -- authenticated (anon/public sem select; anon fica no mínimo
  -- de profiles para preview oficial).
  if to_regclass('public.profiles_public') is null
     or has_table_privilege(
          'anon', 'public.profiles_public', 'select')
     or has_table_privilege(
          'public', 'public.profiles_public', 'select')
     or not has_table_privilege(
          'authenticated', 'public.profiles_public', 'select')
     or exists (
       select 1 from information_schema.columns
        where table_schema = 'public'
          and table_name = 'profiles_public'
          and column_name in ('email', 'birth_date', 'auth_id',
            'peer_id', 'room_code', 'ban_reason', 'banned_by',
            'ban_protocol', 'panel_revoked_by',
            'panel_revoked_reason', 'photo_removed_by')) then
    raise exception 'profiles_public divergente após a 087.';
  end if;

  -- Estado privado da ponte: uma linha, applied_at no passado,
  -- nenhum privilégio de cliente (nem select: sem oráculo), e
  -- marcador backfillado em todo perfil completo.
  if to_regclass('public.falou_bridge_087_state') is null
     or (select count(*) from public.falou_bridge_087_state) <> 1
     or exists (select 1 from public.falou_bridge_087_state
                 where applied_at is null or applied_at > now())
     or has_table_privilege(
          'anon', 'public.falou_bridge_087_state', 'select')
     or has_table_privilege(
          'authenticated', 'public.falou_bridge_087_state', 'select')
     or has_table_privilege(
          'public', 'public.falou_bridge_087_state', 'select')
     or has_table_privilege(
          'authenticated', 'public.falou_bridge_087_state', 'insert')
     or has_table_privilege(
          'authenticated', 'public.falou_bridge_087_state', 'update')
     or has_table_privilege(
          'authenticated', 'public.falou_bridge_087_state', 'delete')
     or has_table_privilege(
          'authenticated', 'public.falou_bridge_087_state',
          'truncate') then
    raise exception 'falou_bridge_087_state fora do contrato privado após a 087.';
  end if;
  if exists (select 1 from public.profiles
              where registration_complete
                and registration_completed_at is null) then
    raise exception 'Perfil completo sem registration_completed_at após a 087.';
  end if;

  -- Sequência fechada ao cliente e RPCs novas no contrato exato:
  -- authenticated executa, anon não.
  if to_regclass('public.user_uid_seq') is null
     or has_sequence_privilege(
          'anon', 'public.user_uid_seq', 'usage')
     or has_sequence_privilege(
          'anon', 'public.user_uid_seq', 'select')
     or has_sequence_privilege(
          'anon', 'public.user_uid_seq', 'update')
     or has_sequence_privilege(
          'authenticated', 'public.user_uid_seq', 'usage')
     or has_sequence_privilege(
          'authenticated', 'public.user_uid_seq', 'select')
     or has_sequence_privilege(
          'authenticated', 'public.user_uid_seq', 'update')
     or has_sequence_privilege(
          'public', 'public.user_uid_seq', 'usage')
     or has_sequence_privilege(
          'public', 'public.user_uid_seq', 'select')
     or has_sequence_privilege(
          'public', 'public.user_uid_seq', 'update') then
    raise exception 'user_uid_seq acessível ao cliente após a 087.';
  end if;
  if to_regprocedure('public.moment_authors(uuid[])') is null
     or to_regprocedure('public.my_cloud_profile()') is null
     or to_regprocedure('public.my_ban_status()') is null
     or to_regprocedure('public.sync_my_xp(integer)') is null
     or to_regprocedure('public.panel_profile_details(bigint[])')
        is null
     or to_regprocedure('public.bind_my_room_code(text)') is null
     or not has_function_privilege(
          'authenticated', 'public.moment_authors(uuid[])', 'execute')
     or not has_function_privilege(
          'authenticated', 'public.my_ban_status()', 'execute')
     or not has_function_privilege(
          'authenticated', 'public.sync_my_xp(integer)', 'execute')
     or not has_function_privilege(
          'authenticated',
          'public.panel_profile_details(bigint[])', 'execute')
     or not has_function_privilege(
          'authenticated', 'public.bind_my_room_code(text)',
          'execute')
     or has_function_privilege(
          'anon', 'public.moment_authors(uuid[])', 'execute')
     or has_function_privilege(
          'anon', 'public.my_ban_status()', 'execute')
     or has_function_privilege(
          'anon', 'public.sync_my_xp(integer)', 'execute')
     or has_function_privilege(
          'anon', 'public.panel_profile_details(bigint[])',
          'execute')
     or has_function_privilege(
          'anon', 'public.bind_my_room_code(text)', 'execute') then
    raise exception 'RPC de compatibilidade ausente ou com grant errado após a 087.';
  end if;

  -- Função única sem overload/oráculo: cada nome conhecido tem
  -- exatamente UMA assinatura, a canônica; legada p_moment_id/
  -- profile_uid_collision(bigint) não sobrevive.
  select string_agg(p.proname || '('
           || pg_get_function_identity_arguments(p.oid) || ')', ', ')
    into v_bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname in ('register_profile', 'link_my_auth_id',
       'profile_uid_collision', 'admin_set_moment_hidden',
       'delete_own_moment', 'delete_own_moment_comment',
       'my_cloud_profile', 'profile_by_session_email',
       'moment_authors', 'panel_profile_details', 'my_ban_status',
       'sync_my_xp', 'bind_my_room_code', 'next_user_uid')
     and not exists (
       select 1 from (values
         ('profile_uid_collision', 'p_uid bigint, p_email text'),
         ('admin_set_moment_hidden',
          'p_post_id uuid, p_hidden boolean, p_reason text'),
         ('delete_own_moment', 'p_post_id uuid'),
         ('delete_own_moment_comment', 'p_comment_id uuid'),
         ('link_my_auth_id', 'p_uid bigint'),
         ('my_cloud_profile', ''),
         ('profile_by_session_email', ''),
         ('moment_authors', 'p_post_ids uuid[]'),
         ('panel_profile_details', 'p_uids bigint[]'),
         ('my_ban_status', ''),
         ('sync_my_xp', 'p_xp integer'),
         ('bind_my_room_code', 'p_room_code text'),
         ('next_user_uid', '')
       ) as ok(nome, args)
       where ok.nome = p.proname
         and ok.args = pg_get_function_identity_arguments(p.oid))
     and p.proname <> 'register_profile';
  if v_bad is not null then
    raise exception
      'Overload/legada sobreviveu à 087 (função não ficou única): %', v_bad;
  end if;
  if exists (
    select 1 from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('profile_uid_collision',
         'admin_set_moment_hidden', 'delete_own_moment',
         'delete_own_moment_comment', 'my_cloud_profile',
         'link_my_auth_id')
     group by p.proname having count(*) <> 1) then
    raise exception
      'Função conhecida não ficou única após a 087 (overload sobreviveu).';
  end if;

  -- profiles_public não é mais gravável por cliente nenhum.
  if has_table_privilege('anon', 'public.profiles_public', 'insert')
     or has_table_privilege(
          'authenticated', 'public.profiles_public', 'insert')
     or has_table_privilege(
          'authenticated', 'public.profiles_public', 'update')
     or has_table_privilege(
          'authenticated', 'public.profiles_public', 'delete')
     or has_table_privilege(
          'authenticated', 'public.profiles_public', 'truncate')
     or has_table_privilege(
          'public', 'public.profiles_public', 'insert') then
    raise exception 'profiles_public continua gravável após a 087.';
  end if;

  -- Triggers canônicos únicos, sem duplicar corpo substituído:
  -- 1 clamp em profiles, 1 guard insert + 1 guard update + 1
  -- photo em moments, 1 guard em comments; nenhum trigger legado
  -- de clamp/protect/photo/comment executando junto.
  if (select count(*) from pg_trigger t
        join pg_class c on c.oid = t.tgrelid
       where not t.tgisinternal and c.relname = 'profiles'
         and t.tgname = 'falou_clamp_profile') <> 1
     or (select count(*) from pg_trigger t
           join pg_class c on c.oid = t.tgrelid
          where not t.tgisinternal and c.relname = 'moments_posts'
            and t.tgname in ('falou_moment_guard_insert',
                             'falou_moment_guard_update',
                             'falou_photo_snapshot_guard')) <> 3
     or (select count(*) from pg_trigger t
           join pg_class c on c.oid = t.tgrelid
          where not t.tgisinternal
            and c.relname = 'moment_comments'
            and t.tgname = 'falou_protect_moment_comment') <> 1 then
    raise exception 'Trigger canônico ausente/duplicado após a 087.';
  end if;
  select string_agg(c.relname || '.' || t.tgname || '->'
           || p.proname, ', ') into v_bad
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_proc p on p.oid = t.tgfoid
   where not t.tgisinternal
     and ((c.relname = 'profiles' and p.proname ilike '%clamp%'
           and t.tgname <> 'falou_clamp_profile')
       or (c.relname = 'moments_posts'
           and (p.proname ilike '%protect_moment%'
                or p.proname ilike '%moment_guard%'
                or p.proname ilike '%photo_snapshot%')
           and t.tgname not in ('falou_moment_guard_insert',
                                'falou_moment_guard_update',
                                'falou_photo_snapshot_guard'))
       or (c.relname = 'moment_comments'
           and p.proname ilike '%protect_moment_comment%'
           and t.tgname <> 'falou_protect_moment_comment'));
  if v_bad is not null then
    raise exception
      'Trigger legado duplicado sobreviveu à 087: %', v_bad;
  end if;
  -- Execute de função de trigger do escopo fechado ao cliente.
  select string_agg(distinct p.proname, ', ') into v_bad
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_proc p on p.oid = t.tgfoid
   where not t.tgisinternal
     and c.relname in ('profiles', 'moments_posts',
                       'moment_comments', 'moment_likes',
                       'story_views')
     and (has_function_privilege('anon', p.oid, 'execute')
       or has_function_privilege('authenticated', p.oid, 'execute')
       or has_function_privilege('public', p.oid, 'execute'));
  if v_bad is not null then
    raise exception
      'Função de trigger executável pelo cliente após a 087: %', v_bad;
  end if;

  -- Inventário pós-condição: nenhuma função/view sobre o escopo
  -- fora da allowlist canônica sobreviveu (mesma regra da seção A,
  -- sem as legadas já dropadas).
  select string_agg(distinct (p.proname || '('
           || pg_get_function_identity_arguments(p.oid) || ')'), ', ')
    into v_bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prokind = 'f'
     and coalesce(p.prosrc, '') ~
         '\m(profiles|moments_posts|moment_comments|moment_likes|story_views|profiles_public)\M'
     and (p.proname like 'falou\_%'
       or (p.prosecdef
         and (has_function_privilege('anon', p.oid, 'execute')
           or has_function_privilege('authenticated', p.oid, 'execute')
           or has_function_privilege('public', p.oid, 'execute'))))
     and p.proname not in ('register_profile', 'link_my_auth_id',
       'moment_authors', 'delete_own_moment',
       'delete_own_moment_comment', 'admin_set_moment_hidden',
       'profile_uid_collision', 'panel_profile_details',
       'sync_my_xp', 'bind_my_room_code', 'profile_by_session_email',
       'my_cloud_profile', 'my_ban_status', 'next_user_uid',
       'falou_valid_uid', 'falou_confirmed_auth_email',
       'falou_is_verified_owner', 'falou_my_uid', 'falou_uid_linked',
       'falou_verified_actor_uid', 'falou_is_verified_staff',
       'falou_media_url_ok', 'falou_story_photo_ok',
       'falou_safe_image_url', 'falou_photo_url_ok',
       'falou_video_url_ok', 'falou_audio_url_ok',
       'falou_moment_media_ok', 'falou_level_from_xp',
       'falou_country_name', 'falou_name_skeleton',
       'falou_reserved_name', 'falou_gender_norm',
       'falou_profile_missing', 'falou_is_complete',
       'falou_clamp_profile', 'falou_can_insert_moment',
       'falou_moment_snapshot', 'falou_moment_guard',
       'falou_protect_moment_insert', 'falou_protect_moment_post',
       'falou_photo_snapshot_guard', 'falou_protect_moment_comment',
       'falou_account_link_state', 'falou_frame_allowed',
       'falou_frame_allowed_self', 'falou_clean_tags',
       'falou_promotion_panel_guard', 'falou_session_owner_uid',
       'falou_session_uid', 'delete_my_account',
       'admin_allocate_uid', 'admin_clear_ban',
       'admin_create_grant', 'admin_grant_welcome_reward',
       'admin_profile_has_email', 'admin_remove_user_photos',
       'admin_repair_account_link', 'admin_search_users',
       'admin_set_ban', 'claim_welcome_chest',
       'claimable_admin_uid', 'invite_lookup',
       'invite_my_progress', 'invite_open_chest',
       'invite_redeem', 'profile_public_age',
       'promote_user_to_admin_uid', 'set_admin_panel_revoked',
       'shop_renew_gold')
     and not exists (
       select 1 from pg_trigger t
         join pg_class c on c.oid = t.tgrelid
        where t.tgfoid = p.oid and not t.tgisinternal
          and c.relname in ('profiles', 'moments_posts',
                            'moment_comments', 'moment_likes',
                            'story_views'))
     -- Função de trigger legada conhecida cujo trigger a 087
     -- dropou e cujo corpo foi substituído: pode sobreviver só
     -- inerte (retorno trigger, dono conhecido, execute revogado
     -- de anon/authenticated/public conferido acima).
     and not (pg_get_function_result(p.oid) = 'trigger'
       and pg_get_userbyid(p.proowner)
           in ('postgres', 'supabase_admin')
       and not has_function_privilege('anon', p.oid, 'execute')
       and not has_function_privilege('authenticated', p.oid,
                                      'execute')
       and not has_function_privilege('public', p.oid, 'execute')
       and (p.proname ilike '%clamp%' or p.proname ilike '%owner%'
         or p.proname ilike '%photo%' or p.proname ilike '%merit%'
         or p.proname ilike '%panel%' or p.proname ilike '%identity%'
         or p.proname ilike '%staff%'
         or p.proname ilike '%protect_moment%'
         or p.proname ilike '%moment_guard%'
         or p.proname ilike '%photo_snapshot%'
         or p.proname ilike '%protect_moment_comment%'));
  if v_bad is not null then
    raise exception
      'Inventário pós-087: função sobre o escopo fora da allowlist sobreviveu (%).', v_bad;
  end if;
  select string_agg(distinct c.relname, ', ') into v_bad
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('v', 'm')
     and c.relname <> 'profiles_public'
     and pg_get_viewdef(c.oid) ~
         '\m(profiles|moments_posts|moment_comments|moment_likes|story_views|profiles_public)\M';
  if v_bad is not null then
    raise exception
      'Inventário pós-087: view sobre o escopo fora da allowlist sobreviveu (%).', v_bad;
  end if;

  -- Trava 087 v7 (pós): as 19 RPCs painel/convite/baú/loja
  -- preservadas têm de existir exatamente uma vez, security
  -- definer, com o destino de execute do repo (<=058/083):
  -- authenticated em todas, public em nenhuma, anon só em
  -- invite_lookup (042) e profile_public_age (048), e corpo
  -- idêntico ao capturado em 2026-12-19 (md5 de
  -- pg_get_functiondef). Ausência,
  -- overload, invoker, execute ou corpo divergente aborta.
  select string_agg(detalhe, ', ' order by detalhe) into v_bad
    from (
      select ok.nome || '(' || ok.args || ') '
             || case when p.oid is null then 'ausente'
                     else 'anon='
                       || has_function_privilege(
                            'anon', p.oid, 'execute')
                       || ' authenticated='
                       || has_function_privilege(
                            'authenticated', p.oid, 'execute')
                       || ' public='
                       || has_function_privilege(
                            'public', p.oid, 'execute')
                       || ' secdef=' || p.prosecdef
                       || ' md5=' || case
                            when ok.md5 !~ '^[0-9a-f]{32}$'
                              then 'PENDENTE_CAPTURA'
                            when md5(pg_get_functiondef(p.oid))
                                 <> ok.md5
                              then 'divergente:'
                                || md5(pg_get_functiondef(p.oid))
                            else 'ok' end end as detalhe
        from (values
         ('admin_allocate_uid', 'p_old_uid bigint', false, '73318cced72a44967053953e0f96cd09'),
         ('admin_clear_ban', 'p_target_uid bigint', false, '328159fe6a0b15932796a2134273a14a'),
         ('admin_create_grant',
          'p_to_uid bigint, p_kind text, p_item_id text, p_amount integer, p_duration_days integer', false, '1311d25c209c73253c608f844a152733'),
         ('admin_grant_welcome_reward', 'p_to_uid bigint', false, 'fe4c61c9de56bf7e0b6e3396ff79391f'),
         ('admin_profile_has_email', 'p_uid bigint', false, 'ef5beccb4f3dba691d5db0e0407cb7d6'),
         ('admin_remove_user_photos', 'p_target_uid bigint', false, '3bb669f046706b6a7efd48b93a048cb6'),
         ('admin_repair_account_link',
          'p_uid bigint, p_reason text, p_confirm_uid bigint', false, '3f1cf0003af2649adf6f07156a8d003a'),
         ('admin_search_users', 'p_query text', false, 'd89ff3a495a9e09309c4333926650b33'),
         ('admin_set_ban',
          'p_target_uid bigint, p_reason text, p_duration_days integer', false, '749572068f41ec5d8f20554f9aab7a23'),
         ('claim_welcome_chest', '', false, '292acb9a27314017361e4ba3def55e85'),
         ('claimable_admin_uid', '', false, '44dd709758585f8336b3038928514bcb'),
         ('invite_lookup', 'p_code text', true, '915df94c3a97842ffe7fba541fddda14'),
         ('invite_my_progress', '', false, 'f80e148198f5d2aea0017e9f605151cd'),
         ('invite_open_chest', 'p_chest integer', false, '7a6c521ccb514982c7b35af7801e078a'),
         ('invite_redeem', 'p_code text', false, 'bc47eeb18284ca1c40ff9aabab076cdc'),
         ('profile_public_age', 'p_uid bigint', true, 'd96cc32bba63f3bafe10e4a706fd37b5'),
         ('promote_user_to_admin_uid', 'p_old_uid bigint, p_new_uid bigint', false, '7d1c0f80ea7b304947a85baee72d5a09'),
         ('set_admin_panel_revoked',
          'p_target_uid bigint, p_revoked boolean, p_reason text', false, '9b8aae79646eec69ba84669fe0f03cdb'),
         ('shop_renew_gold',
          'p_kind text, p_item_id text, p_days integer, p_key text', false, 'c7ed4cac4219f224854b1af069605fea')
        ) as ok(nome, args, anon, md5)
        left join pg_proc p
          on p.pronamespace = 'public'::regnamespace
         and p.proname = ok.nome
         and pg_get_function_identity_arguments(p.oid) = ok.args
       where p.oid is null
          or not p.prosecdef
          or has_function_privilege('anon', p.oid, 'execute')
             is distinct from ok.anon
          or not has_function_privilege(
               'authenticated', p.oid, 'execute')
          or has_function_privilege('public', p.oid, 'execute')
          or ok.md5 !~ '^[0-9a-f]{32}$'
          or md5(pg_get_functiondef(p.oid))
             is distinct from ok.md5
      union all
      select p.proname || '('
             || pg_get_function_identity_arguments(p.oid)
             || ') overload'
        from pg_proc p
       where p.pronamespace = 'public'::regnamespace
         and p.proname in ('admin_allocate_uid', 'admin_clear_ban', 'admin_create_grant', 'admin_grant_welcome_reward', 'admin_profile_has_email', 'admin_remove_user_photos', 'admin_repair_account_link', 'admin_search_users', 'admin_set_ban', 'claim_welcome_chest', 'claimable_admin_uid', 'invite_lookup', 'invite_my_progress', 'invite_open_chest', 'invite_redeem', 'profile_public_age', 'promote_user_to_admin_uid', 'set_admin_panel_revoked', 'shop_renew_gold')
         and not exists (
           select 1 from (values
         ('admin_allocate_uid', 'p_old_uid bigint', false, '73318cced72a44967053953e0f96cd09'),
         ('admin_clear_ban', 'p_target_uid bigint', false, '328159fe6a0b15932796a2134273a14a'),
         ('admin_create_grant',
          'p_to_uid bigint, p_kind text, p_item_id text, p_amount integer, p_duration_days integer', false, '1311d25c209c73253c608f844a152733'),
         ('admin_grant_welcome_reward', 'p_to_uid bigint', false, 'fe4c61c9de56bf7e0b6e3396ff79391f'),
         ('admin_profile_has_email', 'p_uid bigint', false, 'ef5beccb4f3dba691d5db0e0407cb7d6'),
         ('admin_remove_user_photos', 'p_target_uid bigint', false, '3bb669f046706b6a7efd48b93a048cb6'),
         ('admin_repair_account_link',
          'p_uid bigint, p_reason text, p_confirm_uid bigint', false, '3f1cf0003af2649adf6f07156a8d003a'),
         ('admin_search_users', 'p_query text', false, 'd89ff3a495a9e09309c4333926650b33'),
         ('admin_set_ban',
          'p_target_uid bigint, p_reason text, p_duration_days integer', false, '749572068f41ec5d8f20554f9aab7a23'),
         ('claim_welcome_chest', '', false, '292acb9a27314017361e4ba3def55e85'),
         ('claimable_admin_uid', '', false, '44dd709758585f8336b3038928514bcb'),
         ('invite_lookup', 'p_code text', true, '915df94c3a97842ffe7fba541fddda14'),
         ('invite_my_progress', '', false, 'f80e148198f5d2aea0017e9f605151cd'),
         ('invite_open_chest', 'p_chest integer', false, '7a6c521ccb514982c7b35af7801e078a'),
         ('invite_redeem', 'p_code text', false, 'bc47eeb18284ca1c40ff9aabab076cdc'),
         ('profile_public_age', 'p_uid bigint', true, 'd96cc32bba63f3bafe10e4a706fd37b5'),
         ('promote_user_to_admin_uid', 'p_old_uid bigint, p_new_uid bigint', false, '7d1c0f80ea7b304947a85baee72d5a09'),
         ('set_admin_panel_revoked',
          'p_target_uid bigint, p_revoked boolean, p_reason text', false, '9b8aae79646eec69ba84669fe0f03cdb'),
         ('shop_renew_gold',
          'p_kind text, p_item_id text, p_days integer, p_key text', false, 'c7ed4cac4219f224854b1af069605fea')
           ) as ok(nome, args, anon, md5)
           where ok.nome = p.proname
             and ok.args
                 = pg_get_function_identity_arguments(p.oid))
    ) d;
  if v_bad is not null then
    raise exception
      'Trava 087 v7 (pós): RPC painel/convite/baú/loja fora da assinatura/destino execute esperado (%): parar e reconciliar, nada aplicado.', v_bad;
  end if;

  -- Realtime exato no escopo: profiles/story_views/moment_likes
  -- fora, moments_posts/moment_comments dentro, sem puballtables/
  -- filtro/colunas e replica identity segura. Demais tabelas
  -- publicadas fora do escopo não são conferidas nem tocadas.
  if exists (select 1 from pg_publication
              where pubname = 'supabase_realtime'
                and puballtables) then
    raise exception 'supabase_realtime puballtables após a 087.';
  end if;
  if exists (select 1 from pg_publication_tables
              where pubname = 'supabase_realtime'
                and schemaname = 'public'
                and tablename = 'profiles') then
    raise exception 'profiles continua no Realtime após a 087 (linha sensível vazaria).';
  end if;
  if exists (select 1 from pg_publication_tables
              where pubname = 'supabase_realtime'
                and schemaname = 'public'
                and tablename in ('story_views', 'moment_likes')) then
    raise exception 'story_views/moment_likes no Realtime após a 087.';
  end if;
  if (select count(*) from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename in ('moments_posts', 'moment_comments'))
     <> 2 then
    raise exception 'moments_posts/moment_comments fora do Realtime após a 087.';
  end if;
  if (select count(*) from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename in ('profiles', 'moments_posts',
                           'moment_comments', 'moment_likes',
                           'story_views')) <> 2 then
    raise exception
      'Realtime fora do conjunto exato do escopo após a 087.';
  end if;
  select string_agg(c.relname, ', ') into v_bad
    from pg_publication_rel pr
    join pg_publication pub on pub.oid = pr.prpubid
    join pg_class c on c.oid = pr.prrelid
   where pub.pubname = 'supabase_realtime'
     and c.relname in ('profiles', 'moments_posts',
                       'moment_comments', 'moment_likes',
                       'story_views')
     and (pr.prqual is not null or pr.prattrs is not null);
  if v_bad is not null then
    raise exception
      'Realtime com filtro/colunas no escopo após a 087: %', v_bad;
  end if;
  select string_agg(c.relname || '=' || c.relreplident::text, ', ')
    into v_bad
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and ((c.relname in ('profiles', 'moments_posts',
             'moment_comments', 'moment_likes', 'story_views')
           and c.relreplident = 'f')
       or (c.relname in ('moments_posts', 'moment_comments')
           and c.relreplident = 'n'));
  if v_bad is not null then
    raise exception
      'Replica identity insegura após a 087: %', v_bad;
  end if;
end;
$$;

-- Pós-condição EXAUSTIVA de privilégios: toda coluna das 5
-- tabelas + profiles_public, para anon/authenticated/public, em
-- select/insert/update/references por coluna e select/insert/
-- update/delete/truncate/references/trigger por tabela, tem de
-- bater exatamente com o canônico; ACL de tabela e de coluna
-- (inclui maintain e grant option, quando existirem) também.
-- Grant legado de coluna que sobrevivesse aborta a 087 inteira.
do $$
declare
  v_bad text;
begin
  with cols as (
    select c.relname as tbl, a.attname as col
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid
     where n.nspname = 'public'
       and c.relname in ('profiles', 'moments_posts',
                         'moment_comments', 'moment_likes',
                         'story_views', 'profiles_public')
       and a.attnum > 0 and not a.attisdropped
  ), x as (
    select cols.tbl, cols.col, r.role_name, pr.priv,
      case
        when cols.tbl = 'profiles' and r.role_name = 'authenticated'
             and pr.priv = 'select' then cols.col = any (array[
          'uid','display_name','avatar_color','avatar_url',
          'age_range','interests','language','vibe','xp','level',
          'is_admin','provider','created_at','gender','cover_photos',
          'bio','tags','equipped_frame','equipped_bubble',
          'display_tag','last_seen','last_seen_at','banned_at',
          'banned_until','photo_removed_at','panel_revoked_at',
          'pet_id','country','hide_age','pet_equipped','pet_aura',
          'pet_display','fallou_star_until','terms_accepted_at',
          'registration_complete'])
        when cols.tbl = 'profiles' and r.role_name = 'authenticated'
             and pr.priv = 'update' then cols.col = any (array[
          'display_name','avatar_color','avatar_url','age_range',
          'interests','language','vibe','gender','birth_date',
          'country','pet_id','bio','tags','cover_photos',
          'equipped_frame','equipped_bubble','pet_equipped',
          'pet_aura','pet_display','hide_age','age','last_seen',
          'last_seen_at','terms_accepted_at','terms_version',
          'room_fx','notif_prefs'])
        when cols.tbl = 'profiles' and r.role_name = 'anon'
             and pr.priv = 'select' then cols.col = any (array[
          'uid','display_name','avatar_color','avatar_url','pet_id',
          'is_admin','registration_complete'])
        when cols.tbl = 'moments_posts'
             and r.role_name = 'authenticated'
             and pr.priv = 'select' then true
        when cols.tbl = 'moments_posts'
             and r.role_name = 'authenticated'
             and pr.priv = 'insert' then cols.col = any (array[
          'id','uid','display_name','avatar_color','avatar_url',
          'body','image_url','caption','media_url','kind',
          'media_type','media','expires_at'])
        when cols.tbl = 'moment_comments'
             and r.role_name = 'authenticated'
             and pr.priv = 'select' then true
        when cols.tbl = 'moment_comments'
             and r.role_name = 'authenticated'
             and pr.priv = 'insert' then cols.col = any (array[
          'id','post_id','uid','display_name','body'])
        when cols.tbl = 'moment_likes'
             and r.role_name = 'authenticated'
             and pr.priv = 'select' then cols.col = any (array[
          'id','post_id','uid','created_at','reaction'])
        when cols.tbl = 'moment_likes'
             and r.role_name = 'authenticated'
             and pr.priv = 'insert' then cols.col = any (array[
          'post_id','uid'])
        when cols.tbl = 'story_views'
             and r.role_name = 'authenticated'
             and pr.priv = 'select' then cols.col = any (array[
          'post_id','uid','created_at','viewed_at'])
        when cols.tbl = 'story_views'
             and r.role_name = 'authenticated'
             and pr.priv = 'insert' then cols.col = any (array[
          'post_id','uid'])
        when cols.tbl = 'profiles_public'
             and r.role_name = 'authenticated'
             and pr.priv = 'select' then true
        else false
      end as expected
      from cols
      cross join (values ('anon'), ('authenticated'), ('public'))
        as r(role_name)
      cross join (values ('select'), ('insert'), ('update'),
                         ('references')) as pr(priv)
  )
  select string_agg(
           tbl || '.' || col || ' ' || role_name || ' ' || priv
           || ' esperado=' || expected, ', '
           order by tbl, col, role_name, priv)
    into v_bad
    from x
   where has_column_privilege(
           role_name, 'public.' || tbl, col, priv)
         is distinct from expected;
  if v_bad is not null then
    raise exception
      'Privilégio de coluna fora do canônico após a 087: %', v_bad;
  end if;

  with x as (
    select t.tbl, r.role_name, pr.priv,
      case
        when t.tbl in ('moments_posts', 'moment_comments',
                       'profiles_public')
             and r.role_name = 'authenticated'
             and pr.priv = 'select' then true
        when t.tbl = 'moment_likes'
             and r.role_name = 'authenticated'
             and pr.priv = 'delete' then true
        else false
      end as expected
      from (values ('profiles'), ('moments_posts'),
                   ('moment_comments'), ('moment_likes'),
                   ('story_views'), ('profiles_public')) as t(tbl)
      cross join (values ('anon'), ('authenticated'), ('public'))
        as r(role_name)
      cross join (values ('select'), ('insert'), ('update'),
                         ('delete'), ('truncate'), ('references'),
                         ('trigger')) as pr(priv)
  )
  select string_agg(
           tbl || ' ' || role_name || ' ' || priv
           || ' esperado=' || expected, ', '
           order by tbl, role_name, priv)
    into v_bad
    from x
   where has_table_privilege(role_name, 'public.' || tbl, priv)
         is distinct from expected;
  if v_bad is not null then
    raise exception
      'Privilégio de tabela fora do canônico após a 087: %', v_bad;
  end if;

  -- ACL exata (pega maintain/grant option e qualquer privilégio
  -- que has_*_privilege não enumere nesta versão do Postgres).
  with expected(tbl, role_name, priv) as (
    values
      ('moments_posts', 'authenticated', 'SELECT'),
      ('moment_comments', 'authenticated', 'SELECT'),
      ('moment_likes', 'authenticated', 'DELETE'),
      ('profiles_public', 'authenticated', 'SELECT')
  ), actual as (
    select c.relname as tbl,
           case when x.grantee = 0 then 'public'
                else pg_get_userbyid(x.grantee) end as role_name,
           x.privilege_type as priv, x.is_grantable
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      cross join lateral aclexplode(c.relacl) x
     where n.nspname = 'public'
       and c.relname in ('profiles', 'moments_posts',
                         'moment_comments', 'moment_likes',
                         'story_views', 'profiles_public')
       and (x.grantee = 0
            or pg_get_userbyid(x.grantee)
               in ('anon', 'authenticated'))
  )
  select string_agg(
           coalesce(e.tbl, a.tbl) || ' '
           || coalesce(e.role_name, a.role_name) || ' '
           || coalesce(e.priv, a.priv), ', ')
    into v_bad
    from expected e
    full join actual a
      on a.tbl = e.tbl and a.role_name = e.role_name
     and a.priv = e.priv
   where e.tbl is null or a.tbl is null or a.is_grantable;
  if v_bad is not null then
    raise exception
      'ACL de tabela fora do canônico após a 087: %', v_bad;
  end if;

  with expected(tbl, col, role_name, priv) as (
    select 'profiles', unnest(array[
      'uid','display_name','avatar_color','avatar_url','age_range',
      'interests','language','vibe','xp','level','is_admin',
      'provider','created_at','gender','cover_photos','bio','tags',
      'equipped_frame','equipped_bubble','display_tag','last_seen',
      'last_seen_at','banned_at','banned_until','photo_removed_at',
      'panel_revoked_at','pet_id','country','hide_age',
      'pet_equipped','pet_aura','pet_display','fallou_star_until',
      'terms_accepted_at','registration_complete']),
      'authenticated', 'SELECT'
    union all
    select 'profiles', unnest(array[
      'display_name','avatar_color','avatar_url','age_range',
      'interests','language','vibe','gender','birth_date','country',
      'pet_id','bio','tags','cover_photos','equipped_frame',
      'equipped_bubble','pet_equipped','pet_aura','pet_display',
      'hide_age','age','last_seen','last_seen_at',
      'terms_accepted_at','terms_version','room_fx','notif_prefs']),
      'authenticated', 'UPDATE'
    union all
    select 'profiles', unnest(array[
      'uid','display_name','avatar_color','avatar_url','pet_id',
      'is_admin','registration_complete']), 'anon', 'SELECT'
    union all
    select 'moments_posts', unnest(array[
      'id','uid','display_name','avatar_color','avatar_url','body',
      'image_url','caption','media_url','kind','media_type','media',
      'expires_at']), 'authenticated', 'INSERT'
    union all
    select 'moment_comments', unnest(array[
      'id','post_id','uid','display_name','body']),
      'authenticated', 'INSERT'
    union all
    select 'moment_likes', unnest(array[
      'post_id','uid','created_at']), 'authenticated', 'SELECT'
    union all
    select 'moment_likes', unnest(array[
      'post_id','uid']), 'authenticated', 'INSERT'
    union all
    select 'story_views', unnest(array[
      'post_id','uid','created_at']), 'authenticated', 'SELECT'
    union all
    select 'story_views', unnest(array[
      'post_id','uid']), 'authenticated', 'INSERT'
    union all
    select c.table_name, c.column_name, 'authenticated', 'SELECT'
      from information_schema.columns c
     where c.table_schema = 'public'
       and ((c.table_name = 'moment_likes'
             and c.column_name in ('id', 'reaction'))
         or (c.table_name = 'story_views'
             and c.column_name = 'viewed_at'))
  ), actual as (
    select c.relname as tbl, a.attname as col,
           case when x.grantee = 0 then 'public'
                else pg_get_userbyid(x.grantee) end as role_name,
           x.privilege_type as priv, x.is_grantable
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid
      cross join lateral aclexplode(a.attacl) x
     where n.nspname = 'public'
       and c.relname in ('profiles', 'moments_posts',
                         'moment_comments', 'moment_likes',
                         'story_views', 'profiles_public')
       and a.attnum > 0 and not a.attisdropped
       and (x.grantee = 0
            or pg_get_userbyid(x.grantee)
               in ('anon', 'authenticated'))
  )
  select string_agg(
           coalesce(e.tbl, a.tbl) || '.'
           || coalesce(e.col, a.col) || ' '
           || coalesce(e.role_name, a.role_name) || ' '
           || coalesce(e.priv, a.priv), ', ')
    into v_bad
    from expected e
    full join actual a
      on a.tbl = e.tbl and a.col = e.col
     and a.role_name = e.role_name and a.priv = e.priv
   where e.tbl is null or a.tbl is null or a.is_grantable;
  if v_bad is not null then
    raise exception
      'ACL de coluna fora do canônico após a 087: %', v_bad;
  end if;

  -- Gates de foto/vídeo/áudio/texto no contrato exato.
  if public.falou_safe_image_url(
       'https://res.cloudinary.com/dz6aer3tp/video/upload/v1/foto.mp4')
     or not public.falou_safe_image_url(
       'https://res.cloudinary.com/dz6aer3tp/image/upload/v1/foto.jpg')
     or not public.falou_video_url_ok(
       'https://res.cloudinary.com/dz6aer3tp/video/upload/v1/clipe.mp4')
     or public.falou_video_url_ok(
       'https://res.cloudinary.com/dz6aer3tp/image/upload/v1/foto.jpg')
     or public.falou_video_url_ok(
       'https://res.cloudinary.com/dz6aer3tp/video/upload/v1/voz.mp3')
     or not public.falou_audio_url_ok(
       'https://res.cloudinary.com/dz6aer3tp/video/upload/v1/voz.mp3')
     or public.falou_audio_url_ok(
       'https://res.cloudinary.com/dz6aer3tp/video/upload/v1/clipe.mp4')
     or public.falou_moment_media_ok('text',
       'https://res.cloudinary.com/dz6aer3tp/image/upload/v1/foto.jpg')
     or not public.falou_moment_media_ok('text', null)
     or not public.falou_moment_media_ok('image',
       'https://res.cloudinary.com/dz6aer3tp/image/upload/v1/foto.jpg')
     or public.falou_moment_media_ok('image',
       'https://res.cloudinary.com/dz6aer3tp/video/upload/v1/clipe.mp4')
  then
    raise exception 'Gate foto/vídeo/áudio/texto fora do contrato após a 087.';
  end if;
end;
$$;

commit;
