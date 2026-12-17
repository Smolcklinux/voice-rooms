-- Fallou Chat Voice — migração 061 (cadastro só por RPC, UIDs
-- aposentados, economia amarrada ao perfil) — ADITIVA.
-- Rode DEPOIS da 060, no SQL Editor do Supabase. NÃO aplicar junto
-- com o rollback. Idempotente e transacional.
--
-- Fecha a base de V02/V04/V07/V28 e o bloqueante 3 da caça-bugs
-- (18+ só na tela). É a metade ADITIVA do lote 2 dos hackers do bem:
-- a RPC nova convive com o caminho velho; o INSERT direto em profiles
-- só fecha na 062, DEPOIS de o cliente publicar usando a RPC e de o
-- inventário de contas não vinculadas ser conferido com o Gabriel.
-- Inverter a ordem (062 antes do cliente) quebra cadastro novo.
--
-- O QUE ENTRA
-- 1. register_profile(...): único caminho novo de cadastro.
--    - Exige sessão com e-mail confirmado (auth.users, nunca
--      user_metadata). UID sai da sequência (dono verificado = 1),
--      e-mail = e-mail da sessão, auth_id = auth.uid(),
--      created_at = now(). Nada disso vem de parâmetro.
--    - Obrigatórios para COMPLETAR (regra do Gabriel, 2026-12-16):
--      nome, data de nascimento 18+ (seletores dia/mês/ano na tela;
--      aqui a trava é de verdade), gênero, país, foto, pet e aceite
--      dos termos. Só a bio é opcional.
--    - Quem entra pelo Google sem terminar vira RASCUNHO
--      (registration_complete=false): a linha existe para guardar o
--      UID, mas sem acesso social (as políticas/RPCs das migrações
--      seguintes exigem cadastro completo). Chamar a RPC de novo com
--      os campos que faltam completa o mesmo UID.
--    - Gênero imutável depois de escolhido; nascimento imutável
--      depois de completo (correção só pelo painel/SQL Editor).
--    - País por whitelist completa ISO 3166-1 alfa-2 (todos os
--      códigos, incl. os da lista fechada da tela; grava o nome em
--      português, formato que a bandeirinha já lê).
--      Pet só os 6 oficiais. Foto só URL https do provedor de imagem
--      ou do Google, sem .svg e sem proxy fetch.
-- 2. profiles.registration_complete + função de completude; linhas
--    antigas que já cumprem tudo nascem completas, o resto vira
--    rascunho para completar no próximo login (ninguém é apagado).
-- 3. retired_uids: UID de conta excluída ou trocado em promoção
--    nunca é reentregue (trigger barra INSERT com UID aposentado;
--    a sequência pula aposentados/ocupados).
-- 4. FK uid -> profiles(uid) ON DELETE CASCADE ON UPDATE CASCADE nas
--    tabelas de economia/posse/baú/convite/story_views: excluir a
--    conta leva carteira/posse junto e promover move tudo junto.
--    Se houver linha órfã (UID sem perfil), a migração PARA e diz
--    quantas são por tabela — revisar com o Gabriel antes de apagar
--    qualquer saldo; nada é apagado em silêncio aqui.
-- 5. delete_my_account completa (economia, convite, sala, social,
--    aposenta o UID) e promote_user_to_admin_uid movendo também
--    carteira/posse/baú/ouro/convite, com o verificador uniforme.
-- 6. Trigger de campos do perfil (V28): whitelist/tamanho de gênero,
--    país, pet, idioma, vibe, provedor, interesses/tags/capas,
--    bolha/pet equipado, URLs, JSONs; nome oficial com truque visual
--    (zero-width/combinantes/confusável) recusado fora do UID 1.
--    Campo legado fora da lista que NÃO mudou não trava a gravação.
--
-- CONTRATO DO CLIENTE (publicar depois desta migração, antes da 062):
-- cadastro e completar-cadastro chamam register_profile com os
-- campos da tela; foto sobe antes (URL pronta) e vai no parâmetro
-- — foto de cadastro usa purpose='avatar' na API de upload, que
-- aceita sessão confirmada ainda sem perfil/com cadastro
-- incompleto, com cota/pasta próprias (B1; 066 + api/upload-sign);
-- a resposta traz uid, complete e missing[] para a tela guiar.
-- Rollback: 061_..._rollback.sql (honesto: perfis criados pela RPC
-- ficam; FKs e travas saem; UIDs aposentados voltam a ser reusáveis
-- se a tabela for apagada — o rollback mantém a tabela).

begin;

set local check_function_bodies = off;

-- ============ A. Whitelists e ajudantes de validação ============
-- Whitelist COMPLETA de países (B7 do validador do Lote 6): todos
-- os 249 códigos ISO 3166-1 alfa-2 + 'Outro' ('--'), com o nome em
-- português que o perfil/bandeirinha lê. Aceita o código ('BR',
-- 'AU') ou o nome ('Brasil', 'Austrália'); grava sempre o nome.
-- A lista fechada da tela (src/lib/countries.ts) é subconjunto
-- desta — nenhum país oferecido pelo cliente é recusado aqui, e
-- ampliar a tela não exige migração nova. Fora da lista = null.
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

-- URL de imagem aceita no servidor (V32, metade do banco): https,
-- host do provedor de imagem do app ou foto do Google, caminho de
-- upload, sem .svg e sem segmento fetch (proxy para terceiro).
create or replace function public.falou_safe_image_url(p_url text)
returns boolean
language sql
immutable
as $$
  select p_url is not null
     and length(p_url) between 12 and 500
     and p_url !~ '[[:space:][:cntrl:]]'
     and lower(p_url) !~ '\.svg($|\?)'
     and lower(p_url) !~ '/fetch/'
     and (
       p_url ~ '^https://res\.cloudinary\.com/[a-z0-9_-]+/(image|video)/upload/'
       or p_url ~ '^https://[a-z0-9-]+\.googleusercontent\.com/'
     );
$$;

-- Nome limpo de truque visual (V34): tira controle, bidi, zero-width
-- e combinantes em excesso; devolve o esqueleto para comparar com os
-- nomes oficiais.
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

revoke all on function public.falou_country_name(text) from public, anon, authenticated;
revoke all on function public.falou_safe_image_url(text) from public, anon, authenticated;
revoke all on function public.falou_name_skeleton(text) from public, anon, authenticated;
revoke all on function public.falou_reserved_name(text) from public, anon, authenticated;

-- ============ B. Cadastro completo: coluna + completude ============
alter table public.profiles
  add column if not exists registration_complete boolean not null default false;

create or replace function public.falou_profile_missing(p public.profiles)
returns text[]
language plpgsql
stable
as $$
declare
  missing text[] := '{}';
begin
  if length(trim(coalesce(p.display_name, ''))) < 2 then
    missing := missing || 'nome';
  end if;
  if p.birth_date is null
     or p.birth_date > current_date - interval '18 years'
     or p.birth_date < current_date - interval '100 years' then
    missing := missing || 'data de nascimento (18+)';
  end if;
  if coalesce(p.gender, '') not in
     ('masculino', 'feminino', 'outro', 'prefiro-nao-dizer') then
    missing := missing || 'gênero';
  end if;
  if public.falou_country_name(p.country) is null then
    missing := missing || 'país';
  end if;
  if not public.falou_safe_image_url(p.avatar_url) then
    missing := missing || 'foto';
  end if;
  if coalesce(p.pet_id, '') not in
     ('astuto', 'carismatico', 'apaixonado', 'energetico',
      'misterioso', 'ousado') then
    missing := missing || 'pet';
  end if;
  if p.terms_accepted_at is null then
    missing := missing || 'termos';
  end if;
  return missing;
end;
$$;

revoke all on function public.falou_profile_missing(public.profiles)
  from public, anon, authenticated;

-- Linhas antigas: quem já cumpre tudo nasce completo; o resto vira
-- rascunho para completar (sem apagar nada). UID 1 sempre completo.
update public.profiles p
   set registration_complete =
     (p.uid = 1 or cardinality(public.falou_profile_missing(p)) = 0)
 where p.registration_complete is distinct from
     (p.uid = 1 or cardinality(public.falou_profile_missing(p)) = 0);

create or replace function public.falou_is_complete(p_uid bigint)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_uid = 1 or exists (
    select 1 from public.profiles
     where uid = p_uid and registration_complete
  );
$$;

revoke all on function public.falou_is_complete(bigint)
  from public, anon, authenticated;

-- ============ C. UIDs aposentados ============
create table if not exists public.retired_uids (
  uid bigint primary key,
  reason text not null default 'excluido',
  retired_at timestamptz not null default now()
);
alter table public.retired_uids enable row level security;
-- Sem políticas: só função security definer / SQL Editor.

create or replace function public.falou_retire_uid(p_uid bigint, p_reason text)
returns void
language sql
security definer
set search_path = public
as $$
  -- UID 1 nunca aposenta (correção 2026-12-17): o dono verificado
  -- recria a conta como UID 1 depois de qualquer reset; aposentar o
  -- 1 fazia o register_profile entregar UID comum ao dono.
  insert into public.retired_uids (uid, reason)
  select p_uid, left(coalesce(p_reason, 'excluido'), 40)
   where p_uid <> 1
  on conflict (uid) do nothing;
$$;

revoke all on function public.falou_retire_uid(bigint, text)
  from public, anon, authenticated;

create or replace function public.falou_block_retired_uid()
returns trigger
language plpgsql
as $$
begin
  -- Exceção única: o dono verificado recriando o UID 1 (reset manual
  -- pode ter aposentado o 1 antes desta correção). Qualquer outro
  -- UID aposentado, e o UID 1 para qualquer outra sessão, continua
  -- barrado.
  if NEW.uid = 1 and public.falou_is_verified_owner() then
    delete from public.retired_uids where uid = 1;
    return NEW;
  end if;
  if exists (select 1 from public.retired_uids r where r.uid = NEW.uid) then
    raise exception 'Este UID foi aposentado e não pode ser reutilizado.'
      using errcode = '42501';
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_block_retired_uid on public.profiles;
create trigger falou_block_retired_uid
  before insert on public.profiles
  for each row execute function public.falou_block_retired_uid();

-- ============ D. register_profile: cadastro só por RPC ============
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
  p_hide_age boolean default null
)
returns table (uid bigint, complete boolean, missing text[])
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_email text := public.falou_confirmed_auth_email();
  v_auth uuid := auth.uid();
  v_provider text;
  prof public.profiles%rowtype;
  v_uid bigint;
  v_country text;
  v_name text;
  v_missing text[];
begin
  if v_auth is null or v_email is null or v_email = '' then
    raise exception 'Sessão verificada necessária: confirme seu e-mail para se cadastrar.'
      using errcode = '42501';
  end if;

  select coalesce(u.raw_app_meta_data ->> 'provider', 'email')
    into v_provider
    from auth.users u where u.id = v_auth;
  if v_provider not in ('email', 'google') then
    v_provider := 'email';
  end if;

  -- Uma conta por sessão/e-mail, sem corrida entre aparelhos.
  perform pg_advisory_xact_lock(hashtext('fallou-register-' || v_email));

  select * into prof
    from public.profiles p
   where p.auth_id = v_auth
      or lower(coalesce(p.email, '')) = v_email
   order by (p.auth_id = v_auth) desc, p.uid
   limit 1
   for update;

  if found and prof.auth_id is not null and prof.auth_id <> v_auth then
    raise exception 'Este e-mail já está vinculado a outra sessão.'
      using errcode = '42501';
  end if;

  -- Valida o que veio (campo ausente = mantém o que já tinha).
  v_name := nullif(trim(coalesce(p_display_name, '')), '');
  if v_name is not null then
    v_name := left(regexp_replace(v_name,
      '[\x00-\x1F\x7F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]',
      '', 'g'), 20);
    if length(v_name) < 2 then
      raise exception 'Nome precisa de pelo menos 2 letras.';
    end if;
  end if;
  if p_birth_date is not null
     and (p_birth_date > current_date - interval '18 years'
          or p_birth_date < current_date - interval '100 years') then
    raise exception 'O Fallou é só para maiores de 18 anos.'
      using errcode = '42501';
  end if;
  if p_gender is not null and p_gender not in
     ('masculino', 'feminino', 'outro', 'prefiro-nao-dizer') then
    raise exception 'Gênero inválido.' using errcode = '42501';
  end if;
  if p_country is not null then
    v_country := public.falou_country_name(p_country);
    if v_country is null then
      raise exception 'País inválido: escolha um país da lista.'
        using errcode = '42501';
    end if;
  end if;
  if p_avatar_url is not null
     and not public.falou_safe_image_url(p_avatar_url) then
    raise exception 'Foto inválida: envie a foto pelo aplicativo.'
      using errcode = '42501';
  end if;
  if p_pet_id is not null and p_pet_id not in
     ('astuto', 'carismatico', 'apaixonado', 'energetico',
      'misterioso', 'ousado') then
    raise exception 'Pet inválido.' using errcode = '42501';
  end if;
  if p_terms_version is not null
     and (p_terms_version !~ '^\d{4}-\d{2}-\d{2}$'
          or p_terms_version::date < date '2026-12-14'
          or p_terms_version::date > current_date + 1) then
    raise exception 'Versão dos termos inválida: aceite os termos atuais.'
      using errcode = '42501';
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
                      where length(i) > 30)) then
    raise exception 'Interesses demais ou longos demais.';
  end if;

  if not found then
    -- UID novo: dono verificado é o 1; comum sai da sequência,
    -- pulando aposentado/ocupado. created_at/e-mail/auth são do
    -- servidor, nunca do parâmetro (V02).
    if public.falou_is_verified_owner()
       and not exists (select 1 from public.profiles where uid = 1) then
      -- Dono verificado reclama o UID 1 mesmo se um reset manual o
      -- aposentou (2026-12-17): sem isto ele nascia usuário comum.
      -- A limpeza é só do UID 1 e só nesta sessão verificada do dono.
      delete from public.retired_uids where uid = 1;
      v_uid := 1;
    else
      loop
        v_uid := nextval('public.user_uid_seq');
        -- Piso 100000 já no fonte (ponte pré-061 baixou o
        -- falou_valid_uid; sem isto um cadastro entre 061 e 068
        -- queimaria ~9,9M de IDs até 10000000).
        exit when v_uid >= 100000
          and not exists (select 1 from public.profiles where uid = v_uid)
          and not exists (select 1 from public.retired_uids where uid = v_uid);
      end loop;
    end if;
    if v_uid <> 1 and v_name is not null
       and public.falou_reserved_name(v_name) then
      raise exception 'Esse nome é reservado ao Fallou Oficial.'
        using errcode = '42501';
    end if;
    insert into public.profiles (
      uid, email, auth_id, display_name, provider, birth_date, gender,
      country, avatar_url, pet_id, bio, interests, language, vibe,
      avatar_color, hide_age, age, coins, xp, level, is_admin,
      terms_accepted_at, terms_version, created_at,
      registration_complete
    ) values (
      v_uid, v_email, v_auth,
      coalesce(v_name, 'Convidado'), v_provider, p_birth_date, p_gender,
      v_country, p_avatar_url, p_pet_id,
      nullif(left(trim(coalesce(p_bio, '')), 140), ''),
      coalesce(p_interests, '{}'),
      case p_language when 'en' then 'English' when 'es' then 'Español'
                      else 'Português' end,
      coalesce(p_vibe, 'Descontraída'),
      case when p_avatar_color ~ '^#[0-9A-Fa-f]{6}$'
           then p_avatar_color else '#7C5CFF' end,
      coalesce(p_hide_age, false),
      case when p_birth_date is null then null
           else extract(year from age(current_date, p_birth_date))::int end,
      1000, 0, 1, v_uid between 1 and 50,
      case when p_terms_version is null then null else now() end,
      p_terms_version, now(), false
    )
    returning * into prof;
  else
    v_uid := prof.uid;
    if v_uid <> 1 and v_name is not null
       and public.falou_reserved_name(v_name) then
      raise exception 'Esse nome é reservado ao Fallou Oficial.'
        using errcode = '42501';
    end if;
    -- Gênero escolhido não muda; nascimento de cadastro completo
    -- também não (correção só pelo painel/SQL Editor).
    if prof.gender is not null and p_gender is not null
       and p_gender <> prof.gender then
      raise exception 'O gênero é escolhido no cadastro e não pode ser alterado.'
        using errcode = '42501';
    end if;
    if prof.registration_complete and p_birth_date is not null
       and p_birth_date is distinct from prof.birth_date then
      raise exception 'A data de nascimento não pode ser alterada depois do cadastro.'
        using errcode = '42501';
    end if;
    update public.profiles p set
      auth_id = v_auth,
      email = v_email,
      display_name = coalesce(v_name, p.display_name),
      birth_date = coalesce(p_birth_date, p.birth_date),
      age = case
        when coalesce(p_birth_date, p.birth_date) is null then p.age
        else extract(year from age(current_date,
             coalesce(p_birth_date, p.birth_date)))::int end,
      gender = coalesce(p.gender, p_gender),
      country = coalesce(v_country, p.country),
      avatar_url = coalesce(p_avatar_url, p.avatar_url),
      pet_id = coalesce(p_pet_id, p.pet_id),
      bio = case when p_bio is null then p.bio
                 else nullif(left(trim(p_bio), 140), '') end,
      interests = coalesce(p_interests, p.interests),
      language = case p_language
        when 'en' then 'English' when 'es' then 'Español'
        when 'English' then 'English' when 'Español' then 'Español'
        when 'Português' then 'Português' when 'pt-BR' then 'Português'
        else p.language end,
      vibe = coalesce(p_vibe, p.vibe),
      avatar_color = case when p_avatar_color ~ '^#[0-9A-Fa-f]{6}$'
                          then p_avatar_color else p.avatar_color end,
      hide_age = coalesce(p_hide_age, p.hide_age),
      terms_accepted_at = case when p_terms_version is null
                               then p.terms_accepted_at else now() end,
      terms_version = coalesce(p_terms_version, p.terms_version)
    where p.uid = v_uid
    returning * into prof;
  end if;

  v_missing := public.falou_profile_missing(prof);
  update public.profiles
     set registration_complete =
       (v_uid = 1 or cardinality(v_missing) = 0)
   where uid = v_uid;

  return query select v_uid,
    (v_uid = 1 or cardinality(v_missing) = 0), v_missing;
end;
$$;

revoke all on function public.register_profile(
  text, date, text, text, text, text, text, text, text[], text, text,
  text, boolean) from public, anon;
grant execute on function public.register_profile(
  text, date, text, text, text, text, text, text, text[], text, text,
  text, boolean) to authenticated;

-- Estado do meu cadastro (rascunho guiado pela tela de completar).
create or replace function public.my_registration_status()
returns table (uid bigint, complete boolean, missing text[])
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  prof public.profiles%rowtype;
begin
  select * into prof from public.profiles p
   where p.auth_id = auth.uid()
      or (public.falou_confirmed_auth_email() is not null
          and lower(coalesce(p.email, ''))
              = public.falou_confirmed_auth_email())
   order by (p.auth_id = auth.uid()) desc, p.uid
   limit 1;
  if not found then
    return query select null::bigint, false,
      array['cadastro']::text[];
    return;
  end if;
  return query select prof.uid, prof.registration_complete,
    public.falou_profile_missing(prof);
end;
$$;

revoke all on function public.my_registration_status() from public, anon;
grant execute on function public.my_registration_status() to authenticated;

-- ============ E. Campos do perfil: whitelist/tamanho (V28/V34) ============
-- Vale para escrita direta do cliente; função security definer e SQL
-- Editor (postgres/service_role) passam, mas register_profile valida
-- igual. Campo legado fora da lista que não mudou não trava.
create or replace function public.falou_validate_profile_fields()
returns trigger
language plpgsql
as $$
declare
  changed boolean;
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;

  -- Nome: limpa truque visual; oficial/reservado só no UID 1.
  NEW.display_name := left(regexp_replace(
    coalesce(NEW.display_name, 'Convidado'),
    '[\x00-\x1F\x7F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]',
    '', 'g'), 20);
  if NEW.uid <> 1 and public.falou_reserved_name(NEW.display_name)
     and (TG_OP = 'INSERT'
          or NEW.display_name is distinct from OLD.display_name) then
    raise exception 'Esse nome é reservado ao Fallou Oficial.'
      using errcode = '42501';
  end if;

  -- Nascimento 18+ e idade derivada (bloqueante 3 da caça-bugs).
  changed := TG_OP = 'INSERT'
    or NEW.birth_date is distinct from OLD.birth_date;
  if NEW.birth_date is not null and changed
     and (NEW.birth_date > current_date - interval '18 years'
          or NEW.birth_date < current_date - interval '100 years') then
    raise exception 'O Fallou é só para maiores de 18 anos.'
      using errcode = '42501';
  end if;
  if NEW.birth_date is not null then
    NEW.age := extract(year from age(current_date, NEW.birth_date))::int;
  elsif NEW.age is not null and (NEW.age < 18 or NEW.age > 100) then
    NEW.age := null;
  end if;
  if TG_OP = 'UPDATE' and OLD.registration_complete
     and NEW.birth_date is distinct from OLD.birth_date then
    NEW.birth_date := OLD.birth_date;
    NEW.age := OLD.age;
  end if;

  -- Gênero: whitelist e imutável depois de escolhido.
  if TG_OP = 'UPDATE' and OLD.gender is not null then
    NEW.gender := OLD.gender;
  elsif NEW.gender is not null and NEW.gender not in
     ('masculino', 'feminino', 'outro', 'prefiro-nao-dizer') then
    raise exception 'Gênero inválido.' using errcode = '42501';
  end if;

  -- País: whitelist, grava o nome canônico.
  changed := TG_OP = 'INSERT'
    or NEW.country is distinct from OLD.country;
  if NEW.country is not null and changed then
    if public.falou_country_name(NEW.country) is null then
      raise exception 'País inválido: escolha um país da lista.'
        using errcode = '42501';
    end if;
    NEW.country := public.falou_country_name(NEW.country);
  end if;

  -- Pet só os 6 oficiais; aura/exibição idem (calmo é legado da aura).
  if NEW.pet_id is not null
     and (TG_OP = 'INSERT' or NEW.pet_id is distinct from OLD.pet_id)
     and NEW.pet_id not in ('astuto', 'carismatico', 'apaixonado',
       'energetico', 'misterioso', 'ousado') then
    raise exception 'Pet inválido.' using errcode = '42501';
  end if;
  if NEW.pet_display is not null and NEW.pet_display not in
     ('astuto', 'carismatico', 'apaixonado', 'energetico',
      'misterioso', 'ousado') then
    NEW.pet_display := null;
  end if;
  if NEW.pet_aura is not null and NEW.pet_aura not in
     ('astuto', 'carismatico', 'apaixonado', 'energetico',
      'misterioso', 'ousado', 'calmo') then
    NEW.pet_aura := null;
  end if;

  if NEW.language is not null
     and (TG_OP = 'INSERT' or NEW.language is distinct from OLD.language)
     and NEW.language not in ('Português', 'English', 'Español') then
    raise exception 'Idioma inválido.' using errcode = '42501';
  end if;
  if NEW.vibe is not null
     and (TG_OP = 'INSERT' or NEW.vibe is distinct from OLD.vibe)
     and NEW.vibe not in ('Descontraída', 'Romântica', 'Festa', 'Calma') then
    raise exception 'Vibe inválida.' using errcode = '42501';
  end if;
  if NEW.provider is not null
     and (TG_OP = 'INSERT' or NEW.provider is distinct from OLD.provider)
     and NEW.provider not in ('email', 'google') then
    -- Apple local não cria mais conta de servidor (V06).
    raise exception 'Provedor de login inválido.' using errcode = '42501';
  end if;
  if NEW.age_range is not null then
    NEW.age_range := left(NEW.age_range, 20);
  end if;

  -- URLs de foto/capa: só provedor esperado, sem svg/fetch.
  if NEW.avatar_url is not null
     and (TG_OP = 'INSERT' or NEW.avatar_url is distinct from OLD.avatar_url)
     and not public.falou_safe_image_url(NEW.avatar_url) then
    raise exception 'Foto inválida: envie a foto pelo aplicativo.'
      using errcode = '42501';
  end if;
  if NEW.cover_photos is not null then
    if cardinality(NEW.cover_photos) > 3
       or exists (select 1 from unnest(NEW.cover_photos) u
                   where not public.falou_safe_image_url(u)) then
      raise exception 'Foto de capa inválida.' using errcode = '42501';
    end if;
  end if;

  -- Arrays e JSONs com teto (banda de quem lista perfis).
  if NEW.interests is not null
     and (cardinality(NEW.interests) > 12
          or exists (select 1 from unnest(NEW.interests) i
                      where length(i) > 30)) then
    raise exception 'Interesses demais ou longos demais.';
  end if;
  if NEW.tags is not null
     and (cardinality(NEW.tags) > 10
          or exists (select 1 from unnest(NEW.tags) t
                      where length(t) > 30)) then
    raise exception 'Tags demais ou longas demais.';
  end if;
  if NEW.pet_equipped is not null
     and (cardinality(NEW.pet_equipped) > 12
          or exists (select 1 from unnest(NEW.pet_equipped) e
                      where e !~ '^pet-[a-z0-9-]{1,40}$')) then
    raise exception 'Item do pet inválido.' using errcode = '42501';
  end if;
  if NEW.equipped_bubble is not null
     and NEW.equipped_bubble !~ '^bubble-[a-z0-9-]{1,40}$' then
    NEW.equipped_bubble := null;
  end if;
  if NEW.notif_prefs is not null
     and length(NEW.notif_prefs::text) > 2000 then
    raise exception 'Preferências grandes demais.';
  end if;
  if NEW.room_fx is not null and length(NEW.room_fx::text) > 4000 then
    raise exception 'Efeitos da sala grandes demais.';
  end if;
  if NEW.peer_id is not null then
    NEW.peer_id := left(NEW.peer_id, 80);
  end if;

  -- Completude acompanha os campos (rascunho não se declara completo).
  NEW.registration_complete :=
    NEW.uid = 1
    or cardinality(public.falou_profile_missing(NEW)) = 0;
  return NEW;
end;
$$;

drop trigger if exists falou_validate_profile_fields on public.profiles;
create trigger falou_validate_profile_fields
  before insert or update on public.profiles
  for each row execute function public.falou_validate_profile_fields();

-- Clamp antigo aceitava idade 13–17: agora 18–100 (a derivação de
-- verdade é do trigger acima; este continua cortando nome/bio/moeda).
create or replace function public.falou_clamp_profile()
returns trigger
language plpgsql
as $$
begin
  NEW.display_name := left(coalesce(nullif(trim(NEW.display_name), ''), 'Convidado'), 20);
  NEW.bio := nullif(left(coalesce(NEW.bio, ''), 140), ''); -- limite único 140 (cliente e servidor)
  NEW.coins := least(greatest(coalesce(NEW.coins, 0), 0), 10000000);
  NEW.xp := least(greatest(coalesce(NEW.xp, 0), 0), 100000000);
  NEW.level := least(greatest(coalesce(NEW.level, 1), 1), 1000);
  if NEW.age is not null and (NEW.age < 18 or NEW.age > 100) then
    NEW.age := null;
  end if;
  if NEW.avatar_color is not null
     and NEW.avatar_color !~ '^#[0-9A-Fa-f]{6}$' then
    NEW.avatar_color := '#7C5CFF';
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_clamp_profile on public.profiles;
create trigger falou_clamp_profile
  before insert or update on public.profiles
  for each row execute function public.falou_clamp_profile();

-- ============ F. Economia amarrada ao perfil (FK) ============
-- Órfão (UID sem perfil) = saldo/posse de conta que sumiu: herança
-- esperando um UID reusado (V04). A migração para e conta; quem
-- aplicar revisa com o Gabriel e só apaga o que ele aprovar.
do $$
declare
  orphans text := '';
  n bigint;
  t text;
begin
  foreach t in array array[
    'wallets', 'wallet_ledger', 'owned_items', 'welcome_claims',
    'welcome_dismissals', 'gold_claims', 'checkin_state',
    'lucky_progress', 'lucky_state', 'megaphone_sends',
    'invite_codes', 'invite_chests', 'story_views'
  ] loop
    execute format(
      'select count(*) from public.%I x
        where not exists (select 1 from public.profiles p
                           where p.uid = x.uid)', t)
      into n;
    if n > 0 then
      orphans := orphans || format(' %s=%s;', t, n);
    end if;
  end loop;
  select count(*) into n from public.lucky_bags b
   where not exists (select 1 from public.profiles p
                      where p.uid = b.from_uid);
  if n > 0 then orphans := orphans || format(' lucky_bags=%s;', n); end if;
  select count(*) into n from public.lucky_bag_claims c
   where not exists (select 1 from public.profiles p
                      where p.uid = c.uid);
  if n > 0 then orphans := orphans || format(' lucky_bag_claims=%s;', n); end if;
  select count(*) into n from public.invites i
   where not exists (select 1 from public.profiles p
                      where p.uid = i.inviter_uid)
      or not exists (select 1 from public.profiles p
                      where p.uid = i.invitee_uid);
  if n > 0 then orphans := orphans || format(' invites=%s;', n); end if;
  select count(*) into n from public.admin_grants g
   where not exists (select 1 from public.profiles p
                      where p.uid = g.to_uid);
  if n > 0 then orphans := orphans || format(' admin_grants=%s;', n); end if;

  if orphans <> '' then
    raise exception
      'Migração 061 parada: linhas de economia sem perfil (revisar com o Gabriel, nada foi apagado):%',
      orphans;
  end if;
end;
$$;

do $$
declare
  spec record;
begin
  for spec in
    select * from (values
      ('wallets', 'uid'), ('wallet_ledger', 'uid'),
      ('owned_items', 'uid'), ('welcome_claims', 'uid'),
      ('welcome_dismissals', 'uid'), ('gold_claims', 'uid'),
      ('checkin_state', 'uid'), ('lucky_progress', 'uid'),
      ('lucky_state', 'uid'), ('megaphone_sends', 'uid'),
      ('invite_codes', 'uid'), ('invite_chests', 'uid'),
      ('story_views', 'uid'), ('lucky_bags', 'from_uid'),
      ('lucky_bag_claims', 'uid'), ('invites', 'inviter_uid'),
      ('invites', 'invitee_uid'), ('admin_grants', 'to_uid')
    ) as v(tbl, col)
  loop
    if not exists (
      select 1 from pg_constraint
       where conname = spec.tbl || '_' || spec.col || '_profile_fk'
    ) then
      execute format(
        'alter table public.%I
           add constraint %I foreign key (%I)
           references public.profiles (uid)
           on delete cascade on update cascade',
        spec.tbl, spec.tbl || '_' || spec.col || '_profile_fk', spec.col);
    end if;
  end loop;
end;
$$;

-- ============ G. Exclusão de conta completa + aposenta o UID ============
create or replace function public.delete_my_account(p_uid bigint)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_auth_id uuid;
  v_email text;
  v_actor_email text;
  v_room_code text;
begin
  if p_uid is null or p_uid <= 50 then
    raise exception 'Contas administrativas não podem ser excluídas pelo aplicativo.';
  end if;
  select auth_id, lower(coalesce(email, ''))
    into v_auth_id, v_email
    from public.profiles where uid = p_uid;
  if not found then
    raise exception 'Conta não encontrada.';
  end if;
  v_actor_email := public.falou_confirmed_auth_email();
  if not (
    (v_auth_id is not null and auth.uid() is not distinct from v_auth_id)
    or (v_actor_email is not null and v_email <> ''
        and v_actor_email = v_email)
  ) then
    raise exception 'Sessão verificada necessária: entre com sua conta para excluir.'
      using errcode = '42501';
  end if;

  -- Senha/passes da sala própria (chave é o código, sem FK).
  select code into v_room_code from public.rooms where owner_uid = p_uid;
  if v_room_code is not null then
    delete from public.room_passwords where room_code = v_room_code;
    delete from public.room_password_grants where room_code = v_room_code;
    delete from public.room_password_attempts where room_code = v_room_code;
  end if;
  delete from public.room_password_grants where uid = p_uid;
  delete from public.room_password_attempts where uid = p_uid;

  delete from public.moment_comments where uid = p_uid;
  delete from public.moment_likes where uid = p_uid;
  delete from public.moments_posts where uid = p_uid;
  delete from public.direct_messages
   where from_uid = p_uid or to_uid = p_uid;
  delete from public.messages where uid = p_uid;
  delete from public.gifts_log
   where from_uid = p_uid or to_uid = p_uid;
  delete from public.seat_requests where uid = p_uid;
  delete from public.seat_invites
   where uid = p_uid or invited_by_uid = p_uid;
  delete from public.room_invites
   where from_uid = p_uid or to_uid = p_uid;
  delete from public.room_followers where uid = p_uid;
  delete from public.room_members where uid = p_uid;
  delete from public.rooms where owner_uid = p_uid;
  delete from public.follows
   where follower_uid = p_uid or following_uid = p_uid;
  delete from public.blocked_users
   where blocker_uid = p_uid or blocked_uid = p_uid;
  delete from public.user_remarks
   where owner_uid = p_uid or target_uid = p_uid;
  delete from public.profile_visits
   where visited_uid = p_uid or visitor_uid = p_uid;
  delete from public.daily_tasks where uid = p_uid;
  delete from public.accessories_owned where uid = p_uid;
  delete from public.push_subscriptions where uid = p_uid;
  delete from public.reports where reporter_uid = p_uid;
  -- Economia/posse/baú/convite/story_views/admin_grants caem pela FK
  -- ao apagar o perfil; o UID aposentado nunca volta (V04).
  perform public.falou_retire_uid(p_uid, 'conta excluida');
  delete from public.profiles where uid = p_uid;
  return true;
end;
$$;

revoke all on function public.delete_my_account(bigint) from public, anon;
grant execute on function public.delete_my_account(bigint) to authenticated;

-- ============ H. Promoção movendo carteira/posse/baú/ouro ============
create or replace function public.promote_user_to_admin_uid(
  p_old_uid bigint,
  p_new_uid bigint
)
returns table (old_uid bigint, new_uid bigint)
language plpgsql
security definer
set search_path = public, auth
as $$
#variable_conflict use_column
declare
  actor_uid bigint := public.falou_verified_actor_uid(3);
  target public.profiles%rowtype;
  orphan boolean;
begin
  if actor_uid is null then
    raise exception 'Só o UID 1, 2 ou 3 com sessão verificada e painel ativo pode trocar IDs.'
      using errcode = '42501';
  end if;
  if p_new_uid < 2 or p_new_uid > 50 then
    raise exception 'O novo ID precisa ser administrativo livre entre 2 e 50.';
  end if;
  if p_old_uid is null or p_old_uid <= 1 then
    raise exception 'Não dá para trocar o ID do UID 1.';
  end if;
  if p_old_uid = p_new_uid then
    raise exception 'O usuário já está nesse ID.';
  end if;
  if actor_uid = p_old_uid then
    raise exception 'Você não pode trocar o seu próprio ID por aqui. Peça para outro dono.';
  end if;
  if actor_uid <> 1 and (p_old_uid <= 3 or p_new_uid <= 3) then
    raise exception 'Só o UID 1 mexe nos IDs 1, 2 e 3.';
  end if;

  perform pg_advisory_xact_lock(hashtext('fallou-admin-uid-' || p_new_uid::text));

  select * into target from public.profiles where uid = p_old_uid for update;
  if not found then
    raise exception 'Usuário UID % não encontrado.', p_old_uid;
  end if;
  if target.banned_at is not null
     and (target.banned_until is null or target.banned_until > now()) then
    raise exception 'Usuário banido/suspenso não pode ser promovido. Desbane primeiro.';
  end if;
  if exists (select 1 from public.profiles where uid = p_new_uid) then
    raise exception 'O UID % já está ocupado. Escolha outro ID livre.', p_new_uid;
  end if;
  if exists (select 1 from public.retired_uids where uid = p_new_uid) then
    raise exception 'O UID % foi aposentado e não pode ser reutilizado.', p_new_uid;
  end if;
  if exists (
    select 1 from public.uid_promotions
     where new_uid = p_new_uid and adopted_at is null
  ) then
    raise exception 'O UID % ainda aguarda a adoção de uma promoção anterior. Escolha outro ID.', p_new_uid;
  end if;

  -- Slot livre de verdade, incluindo economia (V04): promovido não
  -- herda saldo/posse/baú de ocupante antigo do slot.
  select exists (
    select 1 from public.profiles where banned_by = p_new_uid or photo_removed_by = p_new_uid
    union all select 1 from public.rooms where owner_uid = p_new_uid
    union all select 1 from public.room_members where uid = p_new_uid
    union all select 1 from public.messages where uid = p_new_uid
    union all select 1 from public.gifts_log where from_uid = p_new_uid or to_uid = p_new_uid
    union all select 1 from public.follows where follower_uid = p_new_uid or following_uid = p_new_uid
    union all select 1 from public.moments_posts where uid = p_new_uid or hidden_by = p_new_uid
    union all select 1 from public.moment_likes where uid = p_new_uid
    union all select 1 from public.moment_comments where uid = p_new_uid
    union all select 1 from public.daily_tasks where uid = p_new_uid
    union all select 1 from public.accessories_owned where uid = p_new_uid
    union all select 1 from public.blocked_users where blocker_uid = p_new_uid or blocked_uid = p_new_uid
    union all select 1 from public.reports where reporter_uid = p_new_uid or target_uid = p_new_uid
    union all select 1 from public.user_remarks where owner_uid = p_new_uid or target_uid = p_new_uid
    union all select 1 from public.push_subscriptions where uid = p_new_uid
    union all select 1 from public.seat_requests where uid = p_new_uid
    union all select 1 from public.profile_visits where visited_uid = p_new_uid or visitor_uid = p_new_uid
    union all select 1 from public.seat_invites where uid = p_new_uid or invited_by_uid = p_new_uid
    union all select 1 from public.room_invites where from_uid = p_new_uid or to_uid = p_new_uid
    union all select 1 from public.room_followers where uid = p_new_uid
    union all select 1 from public.direct_messages where from_uid = p_new_uid or to_uid = p_new_uid
    union all select 1 from public.admin_grants where to_uid = p_new_uid or created_by = p_new_uid
    union all select 1 from public.uid_promotions where promoted_by = p_new_uid
    union all select 1 from public.wallets where uid = p_new_uid
    union all select 1 from public.wallet_ledger where uid = p_new_uid
    union all select 1 from public.owned_items where uid = p_new_uid
    union all select 1 from public.welcome_claims where uid = p_new_uid
    union all select 1 from public.welcome_dismissals where uid = p_new_uid
    union all select 1 from public.gold_claims where uid = p_new_uid
    union all select 1 from public.checkin_state where uid = p_new_uid
    union all select 1 from public.lucky_progress where uid = p_new_uid
    union all select 1 from public.lucky_state where uid = p_new_uid
    union all select 1 from public.lucky_bags where from_uid = p_new_uid
    union all select 1 from public.lucky_bag_claims where uid = p_new_uid
    union all select 1 from public.megaphone_sends where uid = p_new_uid
    union all select 1 from public.invite_codes where uid = p_new_uid
    union all select 1 from public.invites where inviter_uid = p_new_uid or invitee_uid = p_new_uid
    union all select 1 from public.invite_chests where uid = p_new_uid
    union all select 1 from public.story_views where uid = p_new_uid
    union all select 1 from public.room_password_grants where uid = p_new_uid
    union all select 1 from public.room_password_attempts where uid = p_new_uid
  ) into orphan;
  if orphan then
    raise exception 'O UID % tem histórico de um ocupante antigo e não pode ser reutilizado. Escolha outro ID livre.', p_new_uid;
  end if;

  -- Perfil primeiro: FK ON UPDATE CASCADE move carteira, extrato,
  -- posse, baú, ouro, convite, story_views e entregas junto.
  update public.profiles
     set uid = p_new_uid, is_admin = true,
         peer_id = null, display_tag = null
   where uid = p_old_uid;

  -- Referências sem FK (social/sala/histórico).
  update public.profiles set banned_by = p_new_uid where banned_by = p_old_uid;
  update public.profiles set photo_removed_by = p_new_uid where photo_removed_by = p_old_uid;
  update public.rooms set owner_uid = p_new_uid where owner_uid = p_old_uid;
  update public.room_members set uid = p_new_uid where uid = p_old_uid;
  update public.messages set uid = p_new_uid where uid = p_old_uid;
  update public.gifts_log set from_uid = p_new_uid where from_uid = p_old_uid;
  update public.gifts_log set to_uid = p_new_uid where to_uid = p_old_uid;
  update public.follows set follower_uid = p_new_uid where follower_uid = p_old_uid;
  update public.follows set following_uid = p_new_uid where following_uid = p_old_uid;
  update public.moments_posts set uid = p_new_uid where uid = p_old_uid;
  update public.moments_posts set hidden_by = p_new_uid where hidden_by = p_old_uid;
  update public.moment_likes set uid = p_new_uid where uid = p_old_uid;
  update public.moment_comments set uid = p_new_uid where uid = p_old_uid;
  update public.daily_tasks set uid = p_new_uid where uid = p_old_uid;
  update public.accessories_owned set uid = p_new_uid where uid = p_old_uid;
  update public.blocked_users set blocker_uid = p_new_uid where blocker_uid = p_old_uid;
  update public.blocked_users set blocked_uid = p_new_uid where blocked_uid = p_old_uid;
  update public.reports set reporter_uid = p_new_uid where reporter_uid = p_old_uid;
  update public.reports set target_uid = p_new_uid where target_uid = p_old_uid;
  update public.user_remarks set owner_uid = p_new_uid where owner_uid = p_old_uid;
  update public.user_remarks set target_uid = p_new_uid where target_uid = p_old_uid;
  update public.push_subscriptions set uid = p_new_uid where uid = p_old_uid;
  update public.seat_requests set uid = p_new_uid where uid = p_old_uid;
  update public.profile_visits set visited_uid = p_new_uid where visited_uid = p_old_uid;
  update public.profile_visits set visitor_uid = p_new_uid where visitor_uid = p_old_uid;
  update public.seat_invites set uid = p_new_uid where uid = p_old_uid;
  update public.seat_invites set invited_by_uid = p_new_uid where invited_by_uid = p_old_uid;
  update public.room_invites set from_uid = p_new_uid where from_uid = p_old_uid;
  update public.room_invites set to_uid = p_new_uid where to_uid = p_old_uid;
  update public.room_followers set uid = p_new_uid where uid = p_old_uid;
  update public.direct_messages set from_uid = p_new_uid where from_uid = p_old_uid;
  update public.direct_messages set to_uid = p_new_uid where to_uid = p_old_uid;
  update public.admin_grants set created_by = p_new_uid where created_by = p_old_uid;
  update public.uid_promotions set promoted_by = p_new_uid where promoted_by = p_old_uid;
  update public.room_password_grants set uid = p_new_uid where uid = p_old_uid;
  update public.room_password_attempts set uid = p_new_uid where uid = p_old_uid;

  perform public.falou_retire_uid(p_old_uid, 'promocao');
  insert into public.uid_promotions (old_uid, new_uid, promoted_by, promoted_email)
  values (p_old_uid, p_new_uid, actor_uid, target.email);

  return query select p_old_uid, p_new_uid;
end;
$$;

revoke all on function public.promote_user_to_admin_uid(bigint, bigint)
  from public, anon;
grant execute on function public.promote_user_to_admin_uid(bigint, bigint)
  to authenticated;

-- admin_allocate_uid também pula slot aposentado.
create or replace function public.admin_allocate_uid(p_old_uid bigint)
returns table (old_uid bigint, new_uid bigint)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  slot bigint;
begin
  if p_old_uid is null or p_old_uid <= 1 then
    raise exception 'Não dá para trocar o ID do UID 1.';
  end if;
  perform pg_advisory_xact_lock(hashtext('fallou-admin-allocate'));
  select s into slot
    from generate_series(2, 50) as s
   where not exists (select 1 from public.profiles p where p.uid = s)
     and not exists (select 1 from public.retired_uids r where r.uid = s)
     and not exists (
       select 1 from public.uid_promotions u
        where u.new_uid = s and u.adopted_at is null
     )
   order by s
   limit 1;
  if slot is null then
    raise exception 'Nenhum ID administrativo livre entre 2 e 50.';
  end if;
  return query select * from public.promote_user_to_admin_uid(p_old_uid, slot);
end;
$$;

revoke all on function public.admin_allocate_uid(bigint) from public, anon;
grant execute on function public.admin_allocate_uid(bigint) to authenticated;

commit;
