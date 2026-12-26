-- 101 (RENUMERÁVEL) — Salas oficiais do Fallou (fusão A+B corrigida)
-- VARIANTE 2026-12-23 SEM HORÁRIOS SEED ATIVOS: Gabriel NÃO confirmou
-- horários/plantão, então esta variante NÃO semeia slots nem escala
-- (official_room_schedule_slots e official_room_staff_assignments
-- nascem VAZIAS). Tabelas/RPCs de agenda ficam de pé p/ cadastro
-- futuro confirmado no painel; até lá service_open=false e slots=[]
-- em toda sala, e isso NÃO bloqueia abrir/fechar manual. Abertura é
-- SÓ por comando manual no chat oficial (ver abaixo), nunca por
-- horário. Salas nascem FECHADAS e NÃO fixadas.
-- Gabriel, 2026-12-22: Bem-vindo ao Fallou (101), Sala de Jogos (102),
-- Suporte Fallou (103), administradores e gestão pelo
-- computador no painel /pn. Renumerar = renomear o arquivo; nenhum
-- objeto depende do número. NÃO APLICAR sem: fingerprint fresco de
-- produção, backup cifrado fora do repo com restauração testada,
-- aprovação do Gabriel vendo antes/depois e smoke com 2 aparelhos.
-- Entra DEPOIS da fila 090–100 (093 é sala privada/PIN, não esta).
-- RECONCILIAÇÃO SCHEMA REAL (fingerprint 2026-12-24, CSVs da sessão
-- de leitura): rooms real tem 17 colunas SEM seat_count/announcement/
-- live_activity, unique rooms_owner_uid_key + rooms_code_key +
-- legacy_code parcial, room_members(id,room_id,uid,display_name,
-- is_speaker,joined_at,seat), SEM room_mutes/blacklist/admins/
-- seat_locks e SEM nenhuma RPC room_* (0/8). Por isso esta variante
-- CRIA seat_count/announcement, cria as RPCs mínimas de sala que o
-- cliente já chama (list/get/join/seat_take/seat_leave/leave) e
-- policies RESTRITIVAS p/ fechada invisível — sem afrouxar sala
-- comum (ver decisões abaixo). Pré-condição divergente = aborta.
--
-- Decisões desta fusão (fiscal 2026-12-22):
-- * Tela do A (Festa) + servidor/painel do B. Um schema só.
-- * IDs/códigos 101/102/103 reservados: a migração ABORTA se algum
--   código (ou legacy_code) já for de sala de usuário — não rouba sala
--   de ninguém. Cliente/API abrem exceção de formato só p/ 101–103.
-- * Sala NÃO fixada e nasce FECHADA (Gabriel, 2026-12-22): só abre
--   por comando no chat oficial (/bem-vindos, /jogos, /suporte;
--   UID 1–3) e fecha com /fbemvindos, /fjogos 
--   /fsuporte. /help (UID 1–50) lista todos. Fechada não aparece
--   nem é entrável; aberta aparece na lista normal. Pública, sem
--   senha/PIN, 15 cadeiras forçado. Horário (quando Gabriel
--   confirmar e cadastrar) é só do atendimento: nunca abre/fecha
--   a sala sozinho; sem slot cadastrado, service_open=false.
-- * Dono no banco = plataforma (rooms.owner_uid = 0 + official_kind),
--   mas UID 1, 2 e 3 AGEM como donos: cadeira 0, moderação,
--   abrir/fechar e configurar. UID 1 intocável; UID 2/3 não agem
--   um no outro. Cliente trata host "Fallou Oficial", sem hostUid.
-- * SEM seed de horários/plantão (2026-12-23, horários não
--   confirmados): nenhum slot/escala nasce nesta migração — nem
--   ativo, nem inativo disfarçado. Cadastro futuro só via painel/
--   RPC após confirmação do Gabriel. Regra p/ esse cadastro:
--   UID 2/3 não edita/desativa/apaga horário com outro dono
--   escalado, nem escala/desescala outro dono.
-- * Anti-imitação no banco (sala + nome de exibição), inclusive
--   staff (só UID 1 usa nome oficial) e pré-existente: se já existir
--   imitação, a migração ABORTA para revisão manual, sem apagar nada.
-- * Ticket privado com target_uid: acusado não lista, não lê, não
--   responde, não resolve e não recebe atribuição do próprio caso.
--   Nota interna nunca vai ao autor. Painel lê/responde/atribui.
--   Denúncia contra dono UID 2/3: SÓ UID 1 lista/lê/responde/
--   resolve/atribui (outro dono e staff cegos; acusado cego).
--   Contra UID 1: staff UID 2–50 atende, UID 1 acusado não vê.
--   Staff atribui a si/outra staff, nunca a dono UID 1–3.
-- * Descrição oficial (até 500) é a fonte; rooms.announcement é
--   sincronizado com ela (seed + RPC, com conferência de leitura:
--   divergência/truncamento aborta, nunca silencioso). Auditoria
--   guarda versão/hash/tamanho, nunca o texto. SCHEMA REAL: a coluna
--   NÃO existe em produção, então a 101 a CRIA (text, oficial <=500,
--   comum <=100 — mesmos tetos que o cliente já aplica: db.ts corta
--   comum em 100 e oficial em 500). welcome_message (200, boas-vindas
--   do dono) NÃO é reusada: misturar descrição oficial nela mudaria
--   a semântica da sala comum e truncaria a oficial. seat_count
--   também é criado: integer NOT NULL DEFAULT 8 (padrão do Gabriel;
--   as 5 salas existentes nascem com 8) CHECK em (4,8,12,15) —
--   oficial forçada 15 pela forma; cliente já só aceita esse conjunto
--   p/ comum e força 15 na oficial. Rollback derruba as duas colunas
--   (exportar valores antes se já houver uso).
-- * Fechada invisível/entrável só donos SEM depender de RPC 063
--   inexistente: (1) policies AS RESTRICTIVE em rooms/room_members/
--   messages (AND sobre as permissivas 093/103, nunca afrouxam):
--   oficial fechada só p/ dono verificado UID 1–3; (2) RPCs mínimas
--   room_list_public/room_get_by_code/room_join/room_seat_take/
--   room_seat_leave/room_leave que o cliente já tenta primeiro —
--   recusa de regra não cai p/ escrita direta; sessão não vinculada
--   recebe 'sessão verificada necessária' e o cliente cai no caminho
--   direto de hoje SÓ p/ sala comum/oficial aberta (fechada e
--   cadeira 0 continuam barradas por policy+trigger nesse fallback).
--   room_mute/blacklist/stage_remove/admin_set/settings/seat_lock/
--   heartbeat NÃO são criadas (moderação oficial é owner_action +
--   estado próprio); se alguma existir no banco, a 101 ABORTA p/
--   reconciliar a definição vigente em vez de conviver com ela.
-- * Moderação persistida (063): trigger em room_mutes/
--   room_blacklist/room_admins/room_seat_locks quando existirem
--   (fingerprint real: não existem; bloco vira notice) —
--   alvo dono só por UID 1 (UID 1 nunca), admin nomeado comum sem
--   poder oficial, cadeira 0 com um ocupante só. Papel host da
--   escala só UID 1–3.
-- * Ticket NÃO exige e-mail confirmado (testador com verificação
--   desligada não trava): exige sessão vinculada (auth_id) + cadastro
--   completo + sem ban, com anti-flood. Staff (horário/escala/ticket
--   do lado da equipe) continua ator verificado por e-mail confirmado,
--   sem ban e sem painel revogado (falou_verified_actor_uid).
-- * Auditoria append-only; RLS: agenda pública, ticket/auditoria só RPC.
-- Rodada 2 (re-fiscal 64, decisões coerentes API x SQL):
-- * Admin nomeado COMUM (room_admins) não existe na oficial (trigger
--   bloqueia inteiro; API ignora room_admins). Nomeação oficial é
--   --   só comum (alvo >50), sem configurar.
-- * Hierarquia staff única: UID 4–10 só alvo UID >=11; UID 11–50 só
--   alvo >50; donos UID 2/3 moderam staff/comum; UID 1 intocável;
--   UID 2/3 não agem um no outro.
-- * Revogado perde poder operacional: dono UID 2/3 revogado não
--   entra em fechada, não usa cadeira 0, não publica como dono, não
--   configura/descreve/abre/fecha (UID 1 é exceção sempre). Staff
--   revogado não modera (trigger confere profiles.panel_revoked_at
--   dinamicamente; coluna ausente = fail-closed nomeado).
-- * Dono oficial imune a mute/blacklist INCLUSIVE contra UID 1: só
--   descer/expulsar/remover, e só pelo UID 1 (unmute/unblacklist de
--   limpeza pelo UID 1 continua permitido). Descrição/config dos donos.
-- * Config no servidor: official_rooms.stage_invite_only/seat_theme
--   + RPC official_room_settings_set (só dono não revogado), com
--   sincronização conferida em rooms.stage_invite_only se a coluna
--   existir. official_rooms só muda via RPC/GUC interno (trigger).
-- * Descrição com conflito: p_expected_version opcional; versão
--   velha = erro claro, sem sobrescrever.
-- * Auditoria: support_ticket_create contra dono UID 1–3 só o UID 1
--   vê em official_audit_list (ator incluído); demais nem a linha.
-- * Cadeira 0 stale: sem inventar coluna temporal em room_members;
--   se profiles.last_seen_at existir e o ocupante UID 2/3 estiver
--   >10 min sem sinal, a trigger limpa a cadeira p/ o dono que
--   chega. Sem a coluna, last_seen nulo ou ocupante UID 1: mantém.
-- Fail-closed: pré-condição ausente = exceção, transação aborta inteira.

begin;
set local check_function_bodies = off;

-- ---------- Pré-condições (fail-closed) ----------
do $$
declare
  missing text;
  v_len int;
begin
  select string_agg(x, ', ') into missing
    from unnest(array['profiles','rooms','reports','room_members',
                      'messages']) as x
   where to_regclass('public.' || x) is null;
  if missing is not null then
    raise exception 'salas oficiais 101: tabelas ausentes (%); abortando sem gravar nada', missing;
  end if;
  if to_regclass('public.official_rooms') is not null
     or to_regclass('public.support_tickets') is not null then
    raise exception 'salas oficiais 101: tabelas oficiais já existem (aplicada ou parcial); revisar antes, abortando';
  end if;
  -- Colunas do schema REAL (fingerprint 2026-12-24): rooms 17,
  -- room_members 7, messages mínimo do chat 093, profiles/reports
  -- usados pelas RPCs. seat_count/announcement NÃO entram aqui:
  -- quem cria é esta migração (ausência conferida abaixo).
  select string_agg(t || '.' || c, ', ') into missing
    from (values ('rooms','id'),('rooms','owner_uid'),('rooms','code'),('rooms','title'),
                 ('rooms','theme'),('rooms','language'),('rooms','vibe'),
                 ('rooms','is_public'),('rooms','created_at'),('rooms','updated_at'),
                 ('rooms','cover_url'),('rooms','welcome_message'),
                 ('rooms','has_password'),('rooms','legacy_code'),
                 ('rooms','banned_until'),('rooms','ban_reason'),('rooms','banned_by'),
                 ('room_members','id'),('room_members','room_id'),('room_members','uid'),
                 ('room_members','display_name'),('room_members','is_speaker'),
                 ('room_members','joined_at'),('room_members','seat'),
                 ('messages','id'),('messages','room_id'),('messages','uid'),
                 ('profiles','uid'),('profiles','email'),('profiles','display_name'),
                 ('profiles','auth_id'),('profiles','banned_at'),('profiles','banned_until'),
                 ('profiles','panel_revoked_at'),('profiles','last_seen_at'),
                 ('reports','id'),('reports','reporter_uid'),('reports','target_uid')) as v(t,c)
   where not exists (select 1 from information_schema.columns
                      where table_schema='public' and table_name=v.t and column_name=v.c);
  if missing is not null then
    raise exception 'salas oficiais 101: colunas ausentes (%); conferir fingerprint/fila antes', missing;
  end if;
  if to_regprocedure('public.falou_verified_actor_uid(bigint)') is null
     or to_regprocedure('public.falou_session_uid()') is null
     or to_regprocedure('public.falou_is_complete(bigint)') is null then
    raise exception 'salas oficiais 101: função de ator ausente (042/087); abortando';
  end if;
  if not exists (select 1 from pg_roles where rolname='anon')
     or not exists (select 1 from pg_roles where rolname='authenticated') then
    raise exception 'salas oficiais 101: roles anon/authenticated ausentes; abortando';
  end if;
  if not exists (select 1 from public.profiles where uid = 1) then
    raise exception 'salas oficiais 101: perfil UID 1 não existe; seed nasce com created_by=1 e UID 1 é dono, abortando';
  end if;
  if exists (select 1 from public.rooms where owner_uid = 0) then
    raise exception 'salas oficiais 101: já existe sala com owner_uid=0; revisar antes (fail-closed)';
  end if;
  if exists (select 1 from public.rooms where code in ('101','102','103')) then
    raise exception 'salas oficiais 101: código 101/102/103 já é de sala existente; não roubo sala de ninguém, abortando';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema='public' and table_name='rooms' and column_name='legacy_code')
     and exists (select 1 from public.rooms where legacy_code in ('101','102','103')) then
    raise exception 'salas oficiais 101: legacy_code 101/102/103 já existe; abortando';
  end if;
  -- SCHEMA REAL: seat_count/announcement/is_official NÃO existem;
  -- esta migração cria. Se já existirem (076/outra frente aplicada
  -- sem reconciliar), aborta nomeando — não adota coluna alheia nem
  -- deixa o rollback derrubar coluna que não criou.
  select string_agg(c, ', ') into missing
    from unnest(array['seat_count','announcement','is_official',
                      'official_is_open','official_kind']) as c
   where exists (select 1 from information_schema.columns
                  where table_schema='public' and table_name='rooms'
                    and column_name=c);
  if missing is not null then
    raise exception 'salas oficiais 101: rooms já tem coluna(s) % fora do fingerprint real; reconciliar antes, abortando', missing;
  end if;
  -- Unicidade real conferida pelo nome+forma: rooms_owner_uid_key
  -- UNIQUE(owner_uid) é a que vira parcial (where not is_official);
  -- rooms_code_key e legacy parcial ficam intactas. Formato
  -- diferente = aborta, não adivinha.
  if not exists (select 1 from pg_constraint con
                  join pg_class rel on rel.oid = con.conrelid
                  join pg_namespace nsp on nsp.oid = rel.relnamespace
                 where nsp.nspname='public' and rel.relname='rooms'
                   and con.conname='rooms_owner_uid_key' and con.contype='u'
                   and pg_get_constraintdef(con.oid) = 'UNIQUE (owner_uid)')
     or not exists (select 1 from pg_constraint con
                  join pg_class rel on rel.oid = con.conrelid
                  join pg_namespace nsp on nsp.oid = rel.relnamespace
                 where nsp.nspname='public' and rel.relname='rooms'
                   and con.conname='rooms_code_key' and con.contype='u'
                   and pg_get_constraintdef(con.oid) = 'UNIQUE (code)')
     or not exists (select 1 from pg_indexes
                     where schemaname='public' and tablename='rooms'
                       and indexname='rooms_legacy_code_key'
                       and indexdef like '%UNIQUE%legacy_code%WHERE%legacy_code IS NOT NULL%') then
    raise exception 'salas oficiais 101: unicidade real de rooms divergente (esperado rooms_owner_uid_key/rooms_code_key/rooms_legacy_code_key parcial); fingerprint fresco, abortando';
  end if;
  -- room_members: upsert do cliente e room_join exigem unique
  -- (room_id,uid). O fingerprint antigo não trouxe; o novo confere.
  -- Sem ela, aborta nomeando em vez de quebrar presença na estreia.
  if not exists (select 1 from pg_index idx
                  join pg_class rel on rel.oid = idx.indrelid
                  join pg_namespace nsp on nsp.oid = rel.relnamespace
                 where nsp.nspname='public' and rel.relname='room_members'
                   and idx.indisunique
                   and (select array_agg(att.attname::text order by k.ord)
                          from unnest(idx.indkey) with ordinality as k(attnum, ord)
                          join pg_attribute att
                            on att.attrelid = rel.oid and att.attnum = k.attnum)
                       = array['room_id','uid']) then
    raise exception 'salas oficiais 101: room_members sem unique (room_id,uid); fingerprint fresco e decisão antes, abortando';
  end if;
  -- RLS + policies permissivas vigentes (093/103): policy restritiva
  -- só morde com RLS ligado e NÃO substitui a permissiva. Sem RLS
  -- ou sem permissiva de leitura, aborta — criar permissiva aqui
  -- afrouxaria sala comum sem conhecer a regra vigente.
  select string_agg(u.tablename, ', ') into missing
    from unnest(array['rooms','room_members','messages']) as u(tablename)
   where not exists (select 1 from pg_class c
                      join pg_namespace n on n.oid = c.relnamespace
                     where n.nspname='public' and c.relname=u.tablename
                       and c.relrowsecurity)
      or not exists (select 1 from pg_policies pol
                      where pol.schemaname='public' and pol.tablename=u.tablename
                        and pol.permissive='PERMISSIVE'
                        and pol.cmd in ('SELECT','ALL'));
  if missing is not null then
    raise exception 'salas oficiais 101: RLS/policy permissiva de leitura ausente em (%); fingerprint de policies e reconciliar 093/103 antes, abortando sem afrouxar comum', missing;
  end if;
  if to_regprocedure('public.falou_pin_can_access_room(uuid)') is null
     or to_regprocedure('public.falou_pin_can_see_room(uuid)') is null then
    raise exception 'salas oficiais 101: ajudantes 093 falou_pin_can_access/see_room ausentes; abortando (RPC de sala reusa a autorização vigente)';
  end if;
  -- Fingerprint do seed: coluna NOT NULL sem default que o seed
  -- não preenche aborta NOMEADA (nada de default inventado de
  -- produção). Seed preenche owner_uid/code/title/is_public/
  -- has_password/theme/language/vibe; seat_count/announcement/
  -- is_official/official_* nascem nesta migração com default/seed.
  select string_agg(column_name || ' ' || data_type, ', ' order by column_name)
    into missing
    from information_schema.columns
   where table_schema='public' and table_name='rooms'
     and is_nullable='NO' and column_default is null
     and coalesce(is_identity,'NO')='NO'
     and coalesce(is_generated,'NEVER')='NEVER'
     and column_name not in ('owner_uid','code','title','is_public',
                             'has_password','seat_count','announcement',
                             'theme','language','vibe');
  if missing is not null then
    raise exception 'salas oficiais 101: rooms tem coluna NOT NULL sem default fora do seed (%); fingerprint fresco e decisão antes de aplicar', missing;
  end if;
  -- RPCs de sala: fingerprint real = 0/8. Esta migração CRIA as 6
  -- mínimas que o cliente chama (list/get/join/seat_take/seat_leave/
  -- leave). Se QUALQUER RPC room_* conhecida já existir, a definição
  -- vigente é desconhecida aqui: aborta p/ reconciliar, nunca
  -- sobrescreve nem convive (mute/blacklist/stage_remove/admin_set/
  -- settings/seat_lock/heartbeat idem — não são criadas).
  select string_agg(x, ', ') into missing
    from unnest(array['room_list_public','room_get_by_code','room_join',
                      'room_seat_take','room_seat_leave','room_leave',
                      'room_mute_set','room_blacklist_set',
                      'room_stage_remove','room_admin_set',
                      'room_settings_set','room_seat_lock_set',
                      'room_heartbeat']) as x
   where exists (select 1 from pg_proc pr
                  join pg_namespace ns on ns.oid=pr.pronamespace
                 where ns.nspname='public' and pr.proname=x);
  if missing is not null then
    raise exception 'salas oficiais 101: RPC(s) de sala já existente(s) (%); reconciliar definição vigente antes, abortando', missing;
  end if;
  -- Nenhum objeto oficial prévio (função/policy restritiva): nome
  -- ocupado = parcial/alheio, aborta nomeando a classe.
  if exists (select 1 from pg_proc pr
              join pg_namespace ns on ns.oid=pr.pronamespace
             where ns.nspname='public'
               and (pr.proname like 'falou_official%'
                    or pr.proname like 'official_room%'
                    or pr.proname like 'official_rooms%'
                    or pr.proname like 'support_ticket%'))
     or exists (select 1 from pg_policies
                 where schemaname='public'
                   and policyname like 'official closed % 101') then
    raise exception 'salas oficiais 101: função/policy oficial prévia existe; revisar parcial antes, abortando';
  end if;
end $$;

-- ---------- Normalização / nomes reservados ----------
-- Sem acento/caixa/espaço/pontuação, com homóglifos cirílicos comuns
-- e leetspeak básico (Sup0rte, F@llou Oficial caem na mesma regra).
create or replace function public.falou_official_normalize_name(p text)
returns text language sql immutable as $$
  select regexp_replace(
           translate(lower(coalesce(p,'')),
             'áàâãäéèêëíìîïóòôõöúùûüçñаеорсхукміѕјһ013457@$',
             'aaaaaeeeeiiiiooooouuuucnaeopcxykmisjhoieastas'),
           '[^a-z0-9]', '', 'g')
$$;
revoke all on function public.falou_official_normalize_name(text) from public, anon, authenticated;

create or replace function public.falou_official_name_reserved(p_title text)
returns boolean language sql immutable as $$
  select public.falou_official_normalize_name(p_title) in (
           'bemvindoaofallou','saladejogos','suportefallou',
           'tiresuasduvidas','tiresuasduvidasdenuncias',
           'fallouoficial','oficialfallou','suporteoficial')
      or public.falou_official_normalize_name(p_title) like '%fallouoficial%'
      or public.falou_official_normalize_name(p_title) like '%suportefallou%'
      or public.falou_official_normalize_name(p_title) like '%bemvindoaofallou%'
      or (public.falou_official_normalize_name(p_title) like '%fallou%'
          and public.falou_official_normalize_name(p_title) like '%suporte%')
$$;
revoke all on function public.falou_official_name_reserved(text) from public, anon, authenticated;

-- Varredura prévia: imitação pré-existente aborta (revisão manual,
-- nada é apagado/renomeado pela migração). Vale p/ staff também.
do $$
declare
  v_room text;
  v_profile text;
begin
  select string_agg(code || ' "' || title || '" (dono ' || owner_uid || ')', '; ')
    into v_room
    from (select code, title, owner_uid from public.rooms
           where public.falou_official_name_reserved(title) limit 10) q;
  if v_room is not null then
    raise exception 'salas oficiais 101: sala comum imitando oficial já existe (%); revisar/renomear antes', v_room;
  end if;
  select string_agg(uid::text || ' "' || display_name || '"', '; ')
    into v_profile
    from (select uid, display_name from public.profiles
           where uid <> 1 and public.falou_official_name_reserved(display_name) limit 10) q;
  if v_profile is not null then
    raise exception 'salas oficiais 101: perfil imitando oficial já existe (%); revisar/renomear antes', v_profile;
  end if;
end $$;

-- ---------- Tabelas ----------
create table public.official_rooms (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique
    check (slug in ('bem-vindo-ao-fallou','sala-de-jogos','suporte-fallou')),
  kind text not null unique check (kind in ('welcome','games','support')),
  code text not null unique check (code in ('101','102','103')),
  title text not null check (length(btrim(title)) between 3 and 80),
  description text not null default '' check (length(description) <= 500),
  description_version bigint not null default 1
    check (description_version >= 1),
  -- Config dos donos no servidor (rodada 2): só-convidados do palco
  -- e tema das cadeiras. Espelho em rooms.stage_invite_only quando
  -- a coluna existir (sincronização conferida na RPC).
  stage_invite_only boolean not null default false,
  seat_theme text not null default 'padrao'
    check (seat_theme in ('padrao','ouro','neon','rosa')),
  timezone text not null default 'America/Sao_Paulo'
    check (timezone = 'America/Sao_Paulo'),
  room_id uuid unique references public.rooms(id) on delete restrict,
  is_active boolean not null default true,
  is_open boolean not null default false,
  opened_at timestamptz,
  opened_by bigint check (opened_by is null or opened_by between 1 and 3),
  closed_at timestamptz,
  closed_by bigint check (closed_by is null or closed_by between 1 and 3),
  created_by bigint not null check (created_by = 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((slug='bem-vindo-ao-fallou' and kind='welcome' and code='101')
      or (slug='sala-de-jogos' and kind='games' and code='102')
      or (slug='suporte-fallou' and kind='support' and code='103'))
);

create table public.official_room_schedule_slots (
  id uuid primary key default gen_random_uuid(),
  official_room_id uuid not null references public.official_rooms(id) on delete restrict,
  weekday smallint not null check (weekday between 0 and 6), -- 0=domingo
  starts_at time not null,
  ends_at time not null,
  label text not null default '' check (length(label) <= 120),
  is_active boolean not null default true,
  created_by bigint not null check (created_by between 1 and 3),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at), -- 10:00–24:00 = até meia-noite
  unique (official_room_id, weekday, starts_at, ends_at)
);
create index official_slots_room_idx
  on public.official_room_schedule_slots (official_room_id, weekday, starts_at);

create table public.official_room_staff_assignments (
  id uuid primary key default gen_random_uuid(),
  slot_id uuid not null references public.official_room_schedule_slots(id) on delete cascade,
  staff_uid bigint not null check (staff_uid between 1 and 50),
  role text not null default 'moderator' check (role in ('host','moderator','support')),
  assigned_by bigint not null check (assigned_by between 1 and 3),
  created_at timestamptz not null default now(),
  -- Host da escala é dono UID 1–3; staff 4–50 é moderator/support.
  check (role <> 'host' or staff_uid between 1 and 3),
  unique (slot_id, staff_uid)
);

create table public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  requester_uid bigint not null check (requester_uid >= 1),
  target_uid bigint check (target_uid is null or target_uid >= 1),
  official_room_id uuid references public.official_rooms(id) on delete restrict,
  category text not null check (category in ('duvida','denuncia','outro')),
  subject text not null check (length(btrim(subject)) between 3 and 120),
  status text not null default 'aberto'
    check (status in ('aberto','em_atendimento','aguardando_usuario','resolvido','fechado')),
  assigned_staff_uid bigint check (assigned_staff_uid between 1 and 50),
  report_id uuid references public.reports(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz,
  check (category <> 'denuncia' or target_uid is not null),
  check (target_uid is null or target_uid <> requester_uid),
  check (assigned_staff_uid is null or target_uid is null
         or assigned_staff_uid <> target_uid),
  -- Denúncia contra dono UID 2/3 só UID 1 atende/atribui.
  check (target_uid is null or target_uid not in (2,3)
         or assigned_staff_uid is null or assigned_staff_uid = 1)
);
create index support_tickets_requester_idx
  on public.support_tickets (requester_uid, created_at desc);
create index support_tickets_status_idx
  on public.support_tickets (status, created_at);
create index support_tickets_target_idx
  on public.support_tickets (target_uid) where target_uid is not null;

create table public.support_ticket_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  author_uid bigint not null check (author_uid >= 1),
  body text not null check (length(btrim(body)) between 1 and 4000),
  is_internal_note boolean not null default false,
  created_at timestamptz not null default now()
);
create index support_ticket_messages_idx
  on public.support_ticket_messages (ticket_id, created_at);

create table public.official_room_audit_log (
  id bigint generated always as identity primary key,
  actor_uid bigint not null,
  action text not null,
  entity text not null,
  entity_id text not null default '',
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Poderes de dono UID 1–3 validados no SERVIDOR (Gabriel,
-- 2026-12-22 20:32): Cinema/jogos/configuração não vivem só no
-- fio do cliente e moderação não depende da definição vigente
-- das RPCs 063/064. official_room_owner_action é a porta única;
-- estas tabelas são o estado que ela grava (RLS sem policy:
-- leitura/escrita só pelas RPCs security definer).
create table public.official_room_live_state (
  official_room_id uuid not null references public.official_rooms(id) on delete restrict,
  kind text not null check (kind in ('cinema','games','config')),
  payload jsonb not null default '{}'::jsonb,
  version bigint not null default 1 check (version >= 1),
  actor_uid bigint not null check (actor_uid between 1 and 3),
  updated_at timestamptz not null default now(),
  primary key (official_room_id, kind)
);

create table public.official_room_moderation_state (
  official_room_id uuid not null references public.official_rooms(id) on delete restrict,
  target_uid bigint not null check (target_uid >= 2),
  muted boolean not null default false,
  blacklisted_until timestamptz,
  kicked_until timestamptz,
  actor_uid bigint not null check (actor_uid >= 1),
  updated_at timestamptz not null default now(),
  primary key (official_room_id, target_uid),
  -- UID 1 nunca entra. Dono UID 2/3 é imune a mute/blacklist
  -- inclusive contra o UID 1 (só descer/expulsar/remover por ele):
  -- estado de dono só pode guardar cooldown de expulsão do UID 1.
  check (target_uid not in (2,3)
         or (actor_uid = 1 and not muted and blacklisted_until is null))
);


-- ---------- rooms: dono plataforma + forma forçada ----------
-- Colunas criadas pela 101 (schema real sem elas): seat_count
-- padrão 8 p/ sala comum existente/nova, conjunto do cliente
-- (4/8/12/15; oficial 15 pela forma abaixo); announcement teto
-- oficial 500 / comum 100 (constraint após is_official existir).
alter table public.rooms
  add column seat_count integer not null default 8,
  add column announcement text;
alter table public.rooms
  add constraint rooms_seat_count_valores
    check (seat_count in (4, 8, 12, 15));
alter table public.rooms
  add column is_official boolean not null default false,
  add column official_is_open boolean not null default false,
  add column official_kind text
    check (official_kind is null or official_kind in ('welcome','games','support'));
alter table public.rooms
  add constraint rooms_announcement_tamanho check (
    announcement is null
    or (is_official and length(announcement) <= 500)
    or (not is_official and length(announcement) <= 100));

-- 1 sala por usuário continua p/ usuário; oficial (owner 0) sai da
-- unicidade p/ as 3 coexistirem. A constraint REAL
-- rooms_owner_uid_key UNIQUE(owner_uid) (conferida na pré-condição)
-- é derrubada e substituída pelo índice parcial
-- rooms_owner_uid_user_key WHERE NOT is_official: comum continua
-- 1 sala (duplicado comum segue recusado), só owner 0 oficial
-- multiplica. Rollback apaga as oficiais e restaura
-- rooms_owner_uid_key com o mesmo nome/forma.
do $$
declare
  c record;
  n int := 0;
begin
  for c in
    select con.conname
      from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
      join pg_namespace nsp on nsp.oid = rel.relnamespace
     where nsp.nspname = 'public' and rel.relname = 'rooms'
       and con.contype = 'u'
       and (select array_agg(att.attname::text order by att.attname::text)
              from unnest(con.conkey) k
              join pg_attribute att on att.attrelid = rel.oid and att.attnum = k)
           = array['owner_uid']
  loop
    execute format('alter table public.rooms drop constraint %I', c.conname);
    n := n + 1;
  end loop;
  for c in
    select idx.indexrelid::regclass::text as name
      from pg_index idx
      join pg_class rel on rel.oid = idx.indrelid
      join pg_namespace nsp on nsp.oid = rel.relnamespace
     where nsp.nspname = 'public' and rel.relname = 'rooms'
       and idx.indisunique and not idx.indisprimary
       and idx.indpred is null
       and (select array_agg(att.attname::text order by att.attname::text)
              from unnest(idx.indkey) k
              join pg_attribute att on att.attrelid = rel.oid and att.attnum = k)
           = array['owner_uid']
  loop
    execute format('drop index if exists %s', c.name);
    n := n + 1;
  end loop;
  if n = 0 then
    raise exception 'salas oficiais 101: unicidade de rooms.owner_uid não localizada; abortando';
  end if;
end $$;

create unique index rooms_owner_uid_user_key
  on public.rooms (owner_uid) where not is_official;
create unique index rooms_official_kind_key
  on public.rooms (official_kind) where official_kind is not null;

-- Forma da oficial travada no banco: pública, sem senha, 15 cadeiras,
-- código/kind casados. Sala comum nunca usa 101–103 nem owner 0.
alter table public.rooms add constraint rooms_official_shape check (
  (is_official and owner_uid = 0 and official_kind is not null
   and is_public and not has_password and seat_count = 15
   and ((official_kind='welcome' and code='101')
     or (official_kind='games' and code='102')
     or (official_kind='support' and code='103')))
  or (not is_official and owner_uid <> 0 and official_kind is null
      and not official_is_open
      and code not in ('101','102','103')));

-- Trigger: oficial só nasce/muda pela RPC oficial (GUC transacional;
-- PostgREST não seta GUC arbitrário). Update direto em oficial só
-- pode mexer em atividade ao vivo/updated_at (presença da Festa);
-- título, cadeiras, senha, privacidade, anúncio, ban, dono, código:
-- barrado p/ qualquer ator, inclusive sem ator. Emergência manual no
-- SQL Editor: set_config('falou.official_rpc','1',true) na transação.
create or replace function public.falou_protect_official_room()
returns trigger language plpgsql as $$
declare
  via_rpc boolean := coalesce(current_setting('falou.official_rpc', true), '') = '1';
  v_old jsonb;
  v_new jsonb;
begin
  if TG_OP = 'DELETE' then
    if OLD.is_official and not via_rpc then
      raise exception 'sala oficial não pode ser apagada nem resetada';
    end if;
    return OLD;
  end if;
  if TG_OP = 'INSERT' then
    if NEW.is_official and not via_rpc then
      raise exception 'sala oficial só nasce pela migração/RPC do UID 1';
    end if;
    if not NEW.is_official and public.falou_official_name_reserved(NEW.title) then
      raise exception 'nome reservado às salas oficiais do Fallou';
    end if;
    return NEW;
  end if;
  if OLD.is_official then
    if not via_rpc then
      v_old := to_jsonb(OLD) - 'live_activity' - 'live_activity_at'
               - 'live_activity_by' - 'updated_at';
      v_new := to_jsonb(NEW) - 'live_activity' - 'live_activity_at'
               - 'live_activity_by' - 'updated_at';
      if v_new is distinct from v_old then
        raise exception 'sala oficial é da plataforma: pública, sem senha/PIN, 15 cadeiras, sem ban/reset; mudança só pela RPC do UID 1';
      end if;
    end if;
  else
    if NEW.is_official and not via_rpc then
      raise exception 'sala comum não vira oficial fora da RPC do UID 1';
    end if;
    if not NEW.is_official and public.falou_official_name_reserved(NEW.title) then
      raise exception 'nome reservado às salas oficiais do Fallou';
    end if;
  end if;
  return NEW;
end $$;
revoke all on function public.falou_protect_official_room() from public, anon, authenticated;
create trigger falou_protect_official_room
  before insert or update or delete on public.rooms
  for each row execute function public.falou_protect_official_room();

-- official_rooms (descrição/config/estado) só nasce/muda pela RPC
-- oficial (GUC transacional falou.official_rpc='1', que PostgREST
-- não seta). Update direto — inclusive service_role/SQL manual sem
-- o GUC — é barrado; emergência manual consciente seta o GUC na
-- transação. Delete continua barrado sempre (trigger abaixo).
create or replace function public.falou_protect_official_rooms_row()
returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('falou.official_rpc', true), '') <> '1' then
    raise exception 'sala oficial só muda pela RPC dos donos (descrição/config/comando); update direto barrado';
  end if;
  return NEW;
end $$;
revoke all on function public.falou_protect_official_rooms_row()
  from public, anon, authenticated;
create trigger falou_protect_official_rooms_row
  before insert or update on public.official_rooms
  for each row execute function public.falou_protect_official_rooms_row();

-- Anti-imitação no nome de exibição: só UID 1 usa nome oficial
-- (staff 2–50 incluída). UID 1 intocado.
create or replace function public.falou_protect_official_display_name()
returns trigger language plpgsql as $$
begin
  if NEW.uid <> 1 and public.falou_official_name_reserved(NEW.display_name) then
    raise exception 'nome reservado à equipe oficial do Fallou';
  end if;
  return NEW;
end $$;
revoke all on function public.falou_protect_official_display_name() from public, anon, authenticated;
create trigger falou_protect_official_display_name
  before insert or update of display_name, uid on public.profiles
  for each row execute function public.falou_protect_official_display_name();

-- Cadeira 0 da oficial: só donos UID 1–3 sentam, UM ocupante só
-- (trava advisory por sala serializa a disputa; índice único
-- global de cadeira não é criado p/ não abortar por duplicado
-- antigo de sala comum fora desta frente). Fechada só donos.
-- Dono UID 2/3 REVOGADO perde a cadeira 0 e a entrada em fechada
-- (UID 1 exceção): confere profiles.panel_revoked_at dinamicamente
-- e, se a coluna sumir, falha fechado NOMEADO em vez de liberar.
-- Ocupante UID 2/3 revogado é limpo quando outro dono pede a
-- cadeira. Stale: room_members não tem coluna temporal conhecida
-- no fingerprint mínimo (não invento); se profiles.last_seen_at
-- existir e o ocupante UID 2/3 estiver >10 min sem sinal, limpa.
-- Sem a coluna, last_seen nulo ou ocupante UID 1: mantém (UID 1
-- nunca é descido por limpeza automática).
-- Se room_members/seat não existir neste fingerprint, não inventa:
-- fica o gate do cliente + patch da 063 na fila (documentado).
do $$
begin
  if to_regclass('public.room_members') is not null
     and exists (select 1 from information_schema.columns
                  where table_schema='public' and table_name='room_members'
                    and column_name in ('room_id','uid','seat')
                  group by table_name having count(*) = 3) then
    execute $fn$
      create or replace function public.falou_official_seat_zero()
      returns trigger language plpgsql as $body$
      declare
        v_official boolean;
        v_open boolean;
        v_revoked boolean;
        v_has_revoked_col boolean := exists (
          select 1 from pg_attribute
           where attrelid = 'public.profiles'::regclass
             and attname = 'panel_revoked_at' and attnum > 0
             and not attisdropped);
        v_has_seen_col boolean := exists (
          select 1 from pg_attribute
           where attrelid = 'public.profiles'::regclass
             and attname = 'last_seen_at' and attnum > 0
             and not attisdropped);
      begin
        select r.is_official, r.official_is_open
          into v_official, v_open
          from public.rooms r where r.id = NEW.room_id;
        if not coalesce(v_official, false) then
          return NEW; -- sala comum: regra dela
        end if;
        if NEW.uid in (2,3)
           and (NEW.seat = 0 or not coalesce(v_open, false)) then
          if not v_has_revoked_col then
            raise exception 'salas oficiais: profiles.panel_revoked_at ausente; cadeira 0/fechada fail-closed p/ dono UID 2/3';
          end if;
          execute 'select panel_revoked_at is not null
                     from public.profiles where uid = $1'
            into v_revoked using NEW.uid;
          if v_revoked is null then
            raise exception 'salas oficiais: dono UID % sem perfil; cadeira 0/fechada fail-closed', NEW.uid;
          end if;
          if v_revoked then
            raise exception 'dono UID 2/3 com painel revogado não usa cadeira 0 nem entra em sala oficial fechada';
          end if;
        end if;
        if NEW.uid not in (1,2,3) and not coalesce(v_open, false) then
          raise exception 'sala oficial fechada: só abre por comando no chat oficial';
        end if;
        if NEW.seat = 0 then
          if NEW.uid not in (1,2,3) then
            raise exception 'cadeira 0 da sala oficial é dos donos UID 1-3';
          end if;
          perform pg_advisory_xact_lock(
            hashtext('official_seat0_' || NEW.room_id::text));
          -- Ocupante revogado perdeu a cadeira; stale >10 min só
          -- com profiles.last_seen_at real. UID 1 nunca é limpo.
          if v_has_revoked_col then
            execute 'delete from public.room_members m
                      using public.profiles p
                      where m.room_id = $1 and m.seat = 0
                        and m.uid in (2,3) and m.uid <> $2
                        and p.uid = m.uid
                        and p.panel_revoked_at is not null'
              using NEW.room_id, NEW.uid;
          end if;
          if v_has_seen_col then
            execute 'delete from public.room_members m
                      using public.profiles p
                      where m.room_id = $1 and m.seat = 0
                        and m.uid in (2,3) and m.uid <> $2
                        and p.uid = m.uid
                        and p.last_seen_at is not null
                        and p.last_seen_at < now() - interval ''10 minutes'''
              using NEW.room_id, NEW.uid;
          end if;
          if exists (select 1 from public.room_members m
                      where m.room_id = NEW.room_id and m.seat = 0
                        and m.uid <> NEW.uid) then
            raise exception 'cadeira 0 da sala oficial já ocupada por outro dono';
          end if;
        end if;
        return NEW;
      end $body$
    $fn$;
    execute 'revoke all on function public.falou_official_seat_zero() from public, anon, authenticated';
    execute 'drop trigger if exists falou_official_seat_zero on public.room_members';
    execute 'create trigger falou_official_seat_zero before insert or update of seat, uid, room_id on public.room_members for each row execute function public.falou_official_seat_zero()';
  else
    raise exception 'salas oficiais 101: room_members/seat ausente; cadeira 0 sem trava no banco, abortando';
  end if;
end $$;

-- Moderação persistida na oficial (defesa em profundidade sobre
-- as RPCs 063, cuja definição vigente é gate de fingerprint):
-- trigger nas tabelas que existirem. Alvo UID 1 nunca; dono UID 2/3
-- imune a mute/blacklist INCLUSIVE contra UID 1 (só descer/
-- expulsar/remover por ele, fora destas tabelas); hierarquia única
-- UID 4–10 só alvo >=11, UID 11–50 só alvo >50, admin nomeado
-- oficial sem admin nomeado em nenhuma camada;
-- comum não existe em oficial (room_admins bloqueado inteiro);
-- ator revogado (UID 2–50 e nomeado) não modera — confere
-- profiles.panel_revoked_at dinamicamente, coluna ausente =
-- fail-closed nomeado; travar cadeira é config só de dono não
-- revogado. muted_by/banned_by/granted_by/locked_by é quem a RPC
-- gravou — trigger não autentica ator, quem autentica é a RPC.
create or replace function public.falou_official_moderation_guard()
returns trigger language plpgsql as $$
declare
  v_room_id uuid := (to_jsonb(NEW) ->> 'room_id')::uuid;
  v_target bigint := nullif(to_jsonb(NEW) ->> 'uid', '')::bigint;
  v_actor bigint := nullif(coalesce(
    to_jsonb(NEW) ->> 'muted_by', to_jsonb(NEW) ->> 'banned_by',
    to_jsonb(NEW) ->> 'granted_by', to_jsonb(NEW) ->> 'locked_by'), '')::bigint;
  v_official_id uuid;
  v_revoked boolean;
begin
  if not exists (select 1 from public.rooms r
                  where r.id = v_room_id and r.is_official
                    and r.owner_uid = 0
                    and ((r.official_kind='welcome' and r.code='101')
                      or (r.official_kind='games' and r.code='102')
                      or (r.official_kind='support' and r.code='103'))) then
    return NEW; -- sala comum: regra dela, sem mudança
  end if;
  if TG_TABLE_NAME = 'room_admins' then
    raise exception 'sala oficial não tem admin nomeado comum (room_admins): donos UID 1-3, staff 4-50 e nomeado oficial moderam pelo UID';
  end if;
  -- Revogado perde poder operacional (UID 1 exceção sempre).
  if v_actor is not null and v_actor <> 1 then
    if not exists (select 1 from pg_attribute
                    where attrelid = 'public.profiles'::regclass
                      and attname = 'panel_revoked_at' and attnum > 0
                      and not attisdropped) then
      raise exception 'salas oficiais: profiles.panel_revoked_at ausente; moderação oficial fail-closed';
    end if;
    execute 'select panel_revoked_at is not null
               from public.profiles where uid = $1'
      into v_revoked using v_actor;
    if v_revoked is null and v_actor >= 2 then
      raise exception 'salas oficiais: ator UID % sem perfil; moderação oficial fail-closed', v_actor;
    end if;
    if coalesce(v_revoked, false) then
      raise exception 'painel revogado: UID % não modera nem configura sala oficial', v_actor;
    end if;
  end if;
  if TG_TABLE_NAME = 'room_seat_locks' then
    -- Trancar cadeira é configuração: só donos UID 1–3 não
    -- revogados (staff/nomeado moderam, não configuram).
    if coalesce(v_actor, 0) not in (1,2,3) then
      raise exception 'trancar cadeira em sala oficial é só dos donos UID 1-3';
    end if;
    return NEW;
  end if;
  -- room_mutes / room_blacklist
  if v_target = 1 then
    raise exception 'UID 1 é intocável: nunca mutado nem blacklistado';
  end if;
  if v_target in (2,3) then
    raise exception 'dono UID 2/3 da sala oficial é imune a mute/blacklist, inclusive contra o UID 1 (só descer/expulsar/remover pelo UID 1)';
  end if;
  if coalesce(v_actor, 0) not between 1 and 50 then
    raise exception 'só donos/staff UID 1-50 moderam sala oficial (sem admin nomeado)';
  end if;
  -- Hierarquia staff única (API espelha): 4–10 só alvo >=11;
  -- 11–50 e nomeado oficial só alvo >50 (comum).
  if v_target between 4 and 10 and v_actor between 4 and 50 then
    raise exception 'hierarquia da equipe: UID 4-50 não modera UID 4-10';
  end if;
  if v_target between 11 and 50
     and (v_actor between 11 and 50 or v_actor > 50) then
    raise exception 'hierarquia da equipe: UID 11-50 e admin nomeado só moderam comum (UID >50)';
  end if;
  if v_target between 4 and 50 and v_actor > 50 then
    raise exception 'hierarquia da equipe: admin nomeado oficial só modera comum (UID >50)';
  end if;
  return NEW;
end $$;
revoke all on function public.falou_official_moderation_guard()
  from public, anon, authenticated;

do $$
declare
  t text;
  need text[];
begin
  foreach t in array array['room_mutes','room_blacklist',
                           'room_admins','room_seat_locks'] loop
    need := case t
      when 'room_mutes' then array['room_id','uid','muted_by']
      when 'room_blacklist' then array['room_id','uid','banned_by']
      when 'room_admins' then array['room_id','uid','granted_by']
      else array['room_id','seat','locked_by'] end;
    if to_regclass('public.' || t) is not null
       and (select count(*) from information_schema.columns
             where table_schema='public' and table_name=t
               and column_name = any(need)) = array_length(need, 1) then
      execute format('drop trigger if exists falou_official_moderation_guard on public.%I', t);
      execute format('create trigger falou_official_moderation_guard before insert or update on public.%I for each row execute function public.falou_official_moderation_guard()', t);
    else
      raise notice 'salas oficiais 101: % ausente (fingerprint real); moderação oficial pelo estado próprio/owner_action, sem tabela 063', t;
    end if;
  end loop;
end $$;

-- official_rooms nunca apagada; auditoria append-only.
create or replace function public.falou_block_official_delete()
returns trigger language plpgsql as $$
begin
  raise exception '% é registro oficial e não pode ser apagado/alterado assim', TG_TABLE_NAME;
end $$;
revoke all on function public.falou_block_official_delete() from public, anon, authenticated;
create trigger falou_block_official_rooms_delete
  before delete on public.official_rooms
  for each row execute function public.falou_block_official_delete();
create trigger falou_block_audit_mutation
  before update or delete on public.official_room_audit_log
  for each row execute function public.falou_block_official_delete();
create trigger falou_block_live_state_delete
  before delete on public.official_room_live_state
  for each row execute function public.falou_block_official_delete();
create trigger falou_block_moderation_state_delete
  before delete on public.official_room_moderation_state
  for each row execute function public.falou_block_official_delete();

-- ---------- RLS: agenda pública, resto só RPC ----------
alter table public.official_rooms enable row level security;
alter table public.official_room_schedule_slots enable row level security;
alter table public.official_room_staff_assignments enable row level security;
alter table public.support_tickets enable row level security;
alter table public.support_ticket_messages enable row level security;
alter table public.official_room_audit_log enable row level security;
alter table public.official_room_live_state enable row level security;
alter table public.official_room_moderation_state enable row level security;

revoke all on public.official_rooms, public.official_room_schedule_slots,
  public.official_room_staff_assignments, public.support_tickets,
  public.support_ticket_messages, public.official_room_audit_log,
  public.official_room_live_state, public.official_room_moderation_state
  from public, anon, authenticated;
grant select on public.official_rooms, public.official_room_schedule_slots,
  public.official_room_staff_assignments to anon, authenticated;

create policy "official rooms public read" on public.official_rooms
  for select using (is_active and is_open);
create policy "official slots public read" on public.official_room_schedule_slots
  for select using (is_active and exists (
    select 1 from public.official_rooms o
     where o.id = official_room_id and o.is_active and o.is_open));
create policy "official staff public read" on public.official_room_staff_assignments
  for select using (exists (
    select 1 from public.official_room_schedule_slots s
    join public.official_rooms o on o.id = s.official_room_id
     where s.id = slot_id and s.is_active and o.is_active and o.is_open));
-- support_tickets/messages/audit: nenhuma policy = nenhum acesso direto.

-- ---------- Atores e auditoria ----------
-- Staff verificada (e-mail confirmado, sem ban, sem painel revogado).
create or replace function public.falou_official_actor(p_max_uid bigint)
returns bigint language plpgsql stable security definer set search_path = public as $$
declare actor bigint := public.falou_verified_actor_uid(p_max_uid);
begin
  if actor is null then
    raise exception 'ator não verificado ou sem permissão (fail-closed)';
  end if;
  return actor;
end $$;
revoke all on function public.falou_official_actor(bigint) from public, anon, authenticated;

-- Usuário do ticket: sessão vinculada + cadastro completo + sem ban.
-- E-mail confirmado NÃO é exigido (verificação desligada p/ testador);
-- quem não tem sessão vinculada nem cadastro completo não abre ticket.
create or replace function public.falou_official_actor_any()
returns bigint language plpgsql stable security definer set search_path = public, auth as $$
declare actor bigint := public.falou_session_uid();
begin
  if actor is null then
    raise exception 'sessão não vinculada à conta (fail-closed): entre de novo no app';
  end if;
  if actor <> 1 and not public.falou_is_complete(actor) then
    raise exception 'complete seu cadastro para falar com o suporte';
  end if;
  if actor <> 1 and exists (
       select 1 from public.profiles p where p.uid = actor
         and p.banned_at is not null
         and (p.banned_until is null or p.banned_until > now())) then
    raise exception 'conta suspensa não abre ticket (fail-closed)';
  end if;
  if not exists (select 1 from public.profiles where uid = actor) then
    raise exception 'perfil do ator não encontrado (fail-closed)';
  end if;
  return actor;
end $$;
revoke all on function public.falou_official_actor_any() from public, anon, authenticated;

create or replace function public.falou_official_audit(
  p_actor bigint, p_action text, p_entity text, p_entity_id text, p_details jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.official_room_audit_log (actor_uid, action, entity, entity_id, details)
  values (p_actor, p_action, p_entity, coalesce(p_entity_id,''), coalesce(p_details,'{}'::jsonb))
$$;
revoke all on function public.falou_official_audit(bigint,text,text,text,jsonb)
  from public, anon, authenticated;

-- Sincroniza rooms.stage_invite_only (coluna da sala comum, quando
-- existir neste fingerprint) com a config oficial, conferindo a
-- leitura: divergência aborta, nunca silencioso. Sem a coluna,
-- official_rooms é a única fonte e retorna false (documentado).
create or replace function public.falou_official_sync_stage_invite(
  p_room_id uuid, p_value boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_synced boolean;
begin
  if p_room_id is null then return false; end if;
  if not exists (select 1 from pg_attribute
                  where attrelid = 'public.rooms'::regclass
                    and attname = 'stage_invite_only' and attnum > 0
                    and not attisdropped) then
    return false;
  end if;
  perform set_config('falou.official_rpc', '1', true);
  execute 'update public.rooms set stage_invite_only = $1 where id = $2'
    using p_value, p_room_id;
  execute 'select stage_invite_only from public.rooms where id = $1'
    into v_synced using p_room_id;
  if v_synced is distinct from p_value then
    raise exception 'stage_invite_only da sala oficial divergiu ao sincronizar (trigger antigo?); nada foi alterado';
  end if;
  return true;
end $$;
revoke all on function public.falou_official_sync_stage_invite(uuid,boolean)
  from public, anon, authenticated;

-- ---------- RPC: agenda pública (atendimento no fuso de SP) ----------
-- Só sala ABERTA pelo comando aparece; service_open é o atendimento.
-- Sem seed de horários (2026-12-23): slots=[] e service_open=false
-- até Gabriel confirmar e cadastrar slot ativo no painel; abrir a
-- sala por comando não depende de horário.
create or replace function public.official_rooms_list()
returns jsonb language sql stable security definer set search_path = public as $$
  with sp as (select (now() at time zone 'America/Sao_Paulo') as local_now)
  select coalesce(jsonb_agg(room_json order by code), '[]'::jsonb)
  from (
    select o.code,
      jsonb_build_object(
        'slug', o.slug, 'kind', o.kind, 'code', o.code, 'title', o.title,
        'description', o.description,
        'description_version', o.description_version,
        'stage_invite_only', o.stage_invite_only,
        'seat_theme', o.seat_theme,
        'timezone', o.timezone,
        'room_id', o.room_id, 'room_code', r.code,
        'seat_count', 15, 'is_public', true, 'has_password', false,
        'is_open', o.is_open,
        'service_open', exists (
          select 1 from public.official_room_schedule_slots s, sp
           where s.official_room_id = o.id and s.is_active
             and s.weekday = extract(dow from sp.local_now)::int
             and sp.local_now::time >= s.starts_at
             and sp.local_now::time < s.ends_at),
        'slots', coalesce((
          select jsonb_agg(jsonb_build_object(
                   'id', s.id, 'weekday', s.weekday,
                   'starts_at', to_char(s.starts_at,'HH24:MI'),
                   'ends_at', to_char(s.ends_at,'HH24:MI'),
                   'label', s.label, 'is_active', s.is_active,
                   'staff', coalesce((
                     select jsonb_agg(jsonb_build_object(
                              'uid', a.staff_uid, 'role', a.role,
                              'display_name', coalesce(p.display_name,''))
                            order by a.staff_uid)
                       from public.official_room_staff_assignments a
                       left join public.profiles p on p.uid = a.staff_uid
                      where a.slot_id = s.id), '[]'::jsonb))
                 order by s.weekday, s.starts_at)
            from public.official_room_schedule_slots s
           where s.official_room_id = o.id and s.is_active), '[]'::jsonb)
      ) as room_json
    from public.official_rooms o
    left join public.rooms r on r.id = o.room_id
    where o.is_active and o.is_open
  ) q
$$;
revoke all on function public.official_rooms_list() from public;
grant execute on function public.official_rooms_list() to anon, authenticated;

-- Painel: todas as oficiais (fechadas incluídas), staff UID 1–50.
create or replace function public.official_rooms_admin_list()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare actor bigint := public.falou_official_actor(50);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'slug', o.slug, 'kind', o.kind, 'code', o.code, 'title', o.title,
             'description', o.description,
             'description_version', o.description_version,
             'stage_invite_only', o.stage_invite_only,
             'seat_theme', o.seat_theme,
             'timezone', o.timezone,
             'room_id', o.room_id, 'room_code', r.code,
             'seat_count', 15, 'is_public', true, 'has_password', false,
             'is_open', o.is_open,
             'service_open', exists (
               select 1 from public.official_room_schedule_slots s
                where s.official_room_id = o.id and s.is_active
                  and s.weekday = extract(dow from (now() at time zone 'America/Sao_Paulo'))::int
                  and (now() at time zone 'America/Sao_Paulo')::time >= s.starts_at
                  and (now() at time zone 'America/Sao_Paulo')::time < s.ends_at),
             'slots', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'id', s.id, 'weekday', s.weekday,
                        'starts_at', to_char(s.starts_at,'HH24:MI'),
                        'ends_at', to_char(s.ends_at,'HH24:MI'),
                        'label', s.label, 'is_active', s.is_active,
                        'staff', coalesce((
                          select jsonb_agg(jsonb_build_object(
                                   'uid', a.staff_uid, 'role', a.role,
                                   'display_name', coalesce(p.display_name,''))
                                 order by a.staff_uid)
                            from public.official_room_staff_assignments a
                            left join public.profiles p on p.uid = a.staff_uid
                           where a.slot_id = s.id), '[]'::jsonb))
                      order by s.weekday, s.starts_at)
                 from public.official_room_schedule_slots s
                -- Painel vê desativado p/ reativar; lista pública não.
                where s.official_room_id = o.id), '[]'::jsonb))
           order by o.code)
      from public.official_rooms o
      left join public.rooms r on r.id = o.room_id
     where o.is_active), '[]'::jsonb);
end $$;
revoke all on function public.official_rooms_admin_list() from public, anon;
grant execute on function public.official_rooms_admin_list() to authenticated;

-- Comando do chat oficial (Gabriel, 2026-12-22). Exato, sem argumento.
-- Abrir/fechar UID 1–3; /help UID 1–50; idempotente; anti-abuso
-- 20 comandos/min por ator; auditoria append-only de toda tentativa
-- válida. Fechar tira todo mundo, menos os donos UID 1–3.
create or replace function public.official_room_command(p_command text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  actor bigint := public.falou_official_actor(50);
  cmd text := lower(btrim(coalesce(p_command, '')));
  v_kind text;
  v_action text;
  v_room public.official_rooms%rowtype;
  v_want_open boolean;
  v_changed boolean := false;
  v_help text := E'Comandos do chat oficial (ADM/dono):\n/bem-vindos — abre Bem-vindo ao Fallou (101)\n/jogos — abre Sala de Jogos (102)\n/suporte — abre Suporte Fallou (103)\n/fbemvindos — fecha Bem-vindo ao Fallou\n/fjogos — fecha Sala de Jogos\n/fsuporte — fecha Suporte Fallou\n/help — mostra esta lista\n/pn — abre o painel de administração\n/clear — limpa o canal oficial (só UID 1)\nDonos: UID 1, 2 e 3. UID 1 intocável; UID 2/3 não agem um no outro. Sala fechada não aparece na Festa nem é entrável para os demais.';
begin
  if length(cmd) > 32 then
    raise exception 'comando oficial inválido';
  end if;
  select kind, action into v_kind, v_action from (values
    ('/bem-vindos','welcome','open'), ('/jogos','games','open'),
    ('/suporte','support','open'), ('/fbemvindos','welcome','close'),
    ('/fjogos','games','close'),
    ('/fsuporte','support','close'), ('/help',null,'help')
  ) as c(command, kind, action) where c.command = cmd;
  if v_action is null then
    raise exception 'comando oficial não reconhecido: digite /help';
  end if;
  if (select count(*) from public.official_room_audit_log a
       where a.actor_uid = actor and a.action like 'official_command%'
         and a.created_at > now() - interval '1 minute') >= 20 then
    raise exception 'muitos comandos seguidos: aguarde um minuto';
  end if;
  if v_action = 'help' then
    perform public.falou_official_audit(actor, 'official_command_help',
      'official_rooms', '', jsonb_build_object('command', cmd));
    return jsonb_build_object('command', cmd, 'action', 'help',
      'kind', null, 'code', null, 'title', null, 'is_open', null,
      'changed', false, 'message', 'Comandos listados.', 'help', v_help);
  end if;
  if actor > 3 then
    raise exception 'só ADM/dono (UID 1-3) abre ou fecha sala oficial por comando';
  end if;
  perform pg_advisory_xact_lock(hashtext('official_room_' || v_kind));
  select * into v_room from public.official_rooms
   where kind = v_kind and is_active for update;
  if not found then
    raise exception 'sala oficial não encontrada';
  end if;
  v_want_open := v_action = 'open';
  v_changed := v_room.is_open is distinct from v_want_open;
  if v_changed then
    perform set_config('falou.official_rpc', '1', true);
    update public.official_rooms set
      is_open = v_want_open,
      opened_at = case when v_want_open then now() else opened_at end,
      opened_by = case when v_want_open then actor else opened_by end,
      closed_at = case when v_want_open then closed_at else now() end,
      closed_by = case when v_want_open then closed_by else actor end,
      updated_at = now()
     where id = v_room.id returning * into v_room;
    update public.rooms set official_is_open = v_want_open
     where id = v_room.room_id;
    if not v_want_open and to_regclass('public.room_members') is not null then
      execute 'delete from public.room_members where room_id = $1 and uid not in (1,2,3)'
        using v_room.room_id;
    end if;
  end if;
  perform public.falou_official_audit(actor,
    'official_command_' || v_action, 'official_rooms', v_room.slug,
    jsonb_build_object('command', cmd, 'kind', v_kind,
      'is_open', v_want_open, 'changed', v_changed));
  return jsonb_build_object('command', cmd, 'action', v_action,
    'kind', v_kind, 'code', v_room.code, 'title', v_room.title,
    'is_open', v_want_open, 'changed', v_changed,
    'message', case
      when v_changed and v_want_open then v_room.title || ' aberta. Já aparece na Festa.'
      when v_changed then v_room.title || ' fechada. Saiu da Festa.'
      when v_want_open then v_room.title || ' já estava aberta.'
      else v_room.title || ' já estava fechada.' end);
end $$;
revoke all on function public.official_room_command(text) from public, anon;
grant execute on function public.official_room_command(text) to authenticated;

-- ---------- RPC: descrição da sala oficial (donos UID 1–3) ----------
-- Identidade (slug/kind/código/título/forma) é fixa; donos não
-- revogados ajustam a descrição (até 500, sem truncar em
-- silêncio). Criar sala oficial nova não é por RPC.
-- official_rooms.description é a fonte; rooms.announcement é
-- sincronizado na mesma transação e conferido na leitura — se
-- algum trigger antigo truncar p/ 100, a RPC aborta em vez de
-- deixar anúncio divergente. Auditoria: versão/hash/tamanho,
-- nunca o texto. Conflito (rodada 2): p_expected_version opcional
-- é a versão que o painel/RoomEdit carregou; se outro dono salvou
-- no meio, erro claro e NADA é sobrescrito (recarregar e rever).
create or replace function public.official_room_admin_upsert(
  p_slug text, p_description text,
  p_expected_version bigint default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  actor bigint := public.falou_official_actor(3);
  v_room public.official_rooms%rowtype;
  v_desc text := btrim(coalesce(p_description, ''));
  v_changed boolean;
  v_announcement text;
begin
  if actor > 3 then raise exception 'só UID 1-3, donos da sala oficial, alteram a descrição'; end if;
  if length(v_desc) > 500 then
    raise exception 'descrição oficial tem no máximo 500 caracteres (recebidos %); nada foi alterado', length(v_desc);
  end if;
  select * into v_room from public.official_rooms
   where slug = p_slug for update;
  if not found then raise exception 'sala oficial não encontrada: %', p_slug; end if;
  if p_expected_version is not null
     and p_expected_version <> v_room.description_version then
    raise exception 'conflito de descrição: outro dono salvou a versão % enquanto você editava (você carregou a %); nada foi sobrescrito — recarregue, reveja o texto atual e salve de novo',
      v_room.description_version, p_expected_version;
  end if;
  v_changed := v_room.description is distinct from v_desc;
  if v_changed then
    perform set_config('falou.official_rpc', '1', true);
    update public.official_rooms
       set description = v_desc,
           description_version = description_version + 1,
           updated_at = now()
     where id = v_room.id returning * into v_room;
  end if;
  if v_room.room_id is not null then
    perform set_config('falou.official_rpc', '1', true);
    update public.rooms
       set announcement = nullif(v_desc, '')
     where id = v_room.room_id;
    select announcement into v_announcement
      from public.rooms where id = v_room.room_id;
    if v_announcement is distinct from nullif(v_desc, '') then
      raise exception 'anúncio da sala oficial divergiu da descrição (truncamento de trigger antigo?); nada foi alterado';
    end if;
  end if;
  perform public.falou_official_audit(actor, 'official_room_description',
    'official_rooms', v_room.slug,
    jsonb_build_object(
      'description_version', v_room.description_version,
      'description_md5', md5(v_desc),
      'description_length', length(v_desc),
      'changed', v_changed));
  return jsonb_build_object(
    'slug', v_room.slug, 'title', v_room.title,
    'description', v_room.description,
    'description_version', v_room.description_version,
    'description_length', length(v_room.description),
    'stage_invite_only', v_room.stage_invite_only,
    'seat_theme', v_room.seat_theme,
    'changed', v_changed);
end $$;
revoke all on function public.official_room_admin_upsert(text,text,bigint) from public, anon;
grant execute on function public.official_room_admin_upsert(text,text,bigint) to authenticated;

-- ---------- RPC: config da sala oficial (donos UID 1–3) ----------
-- Só-convidados do palco + tema das cadeiras no SERVIDOR
-- (official_rooms.stage_invite_only/seat_theme), só dono não
-- revogado (falou_official_actor(3); UID 1 exceção do ator
-- verificado). Parcial: null mantém o valor atual; os dois null
-- é erro claro. Sincroniza rooms.stage_invite_only se a coluna
-- existir, com conferência de leitura (divergência aborta), e
-- espelha em official_room_live_state.config p/ quem lê o estado
-- ao vivo ver o mesmo valor. Auditoria com antes/depois.
create or replace function public.official_room_settings_set(
  p_slug text,
  p_stage_invite_only boolean default null,
  p_seat_theme text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  actor bigint := public.falou_official_actor(3);
  v_room public.official_rooms%rowtype;
  v_stage boolean;
  v_theme text;
  v_changed boolean;
  v_rooms_synced boolean := false;
begin
  if actor > 3 then
    raise exception 'só UID 1-3, donos da sala oficial, alteram a configuração';
  end if;
  if p_stage_invite_only is null and p_seat_theme is null then
    raise exception 'configuração oficial: informe stage_invite_only e/ou seat_theme; nada foi alterado';
  end if;
  if p_seat_theme is not null
     and p_seat_theme not in ('padrao','ouro','neon','rosa') then
    raise exception 'tema de cadeira oficial inválido: % (use padrao, ouro, neon ou rosa); nada foi alterado', p_seat_theme;
  end if;
  select * into v_room from public.official_rooms
   where slug = p_slug for update;
  if not found then raise exception 'sala oficial não encontrada: %', p_slug; end if;
  v_stage := coalesce(p_stage_invite_only, v_room.stage_invite_only);
  v_theme := coalesce(p_seat_theme, v_room.seat_theme);
  v_changed := v_stage is distinct from v_room.stage_invite_only
            or v_theme is distinct from v_room.seat_theme;
  perform set_config('falou.official_rpc', '1', true);
  update public.official_rooms
     set stage_invite_only = v_stage, seat_theme = v_theme,
         updated_at = now()
   where id = v_room.id returning * into v_room;
  -- Espelho rooms.stage_invite_only (se existir) sempre conferido,
  -- mesmo sem mudança: conserta divergência antiga ou aborta.
  v_rooms_synced := public.falou_official_sync_stage_invite(
    v_room.room_id, v_stage);
  insert into public.official_room_live_state as st
    (official_room_id, kind, payload, actor_uid)
  values (v_room.id, 'config',
    jsonb_build_object('inviteOnly', v_stage, 'seatTheme', v_theme), actor)
  on conflict (official_room_id, kind) do update set
    payload = st.payload || jsonb_build_object(
      'inviteOnly', v_stage, 'seatTheme', v_theme),
    version = st.version + 1, actor_uid = actor, updated_at = now();
  perform public.falou_official_audit(actor, 'official_room_settings',
    'official_rooms', v_room.slug,
    jsonb_build_object('stage_invite_only', v_stage,
      'seat_theme', v_theme, 'changed', v_changed,
      'rooms_stage_invite_only_synced', v_rooms_synced));
  return jsonb_build_object(
    'slug', v_room.slug, 'code', v_room.code, 'title', v_room.title,
    'stage_invite_only', v_room.stage_invite_only,
    'seat_theme', v_room.seat_theme,
    'description_version', v_room.description_version,
    'rooms_stage_invite_only_synced', v_rooms_synced,
    'changed', v_changed);
end $$;
revoke all on function public.official_room_settings_set(text,boolean,text)
  from public, anon;
grant execute on function public.official_room_settings_set(text,boolean,text)
  to authenticated;

-- ---------- RPC: poderes de dono UID 1–3 (servidor valida) ----------
-- Gabriel, 2026-12-22 20:32: nas oficiais UID 1, 2 e 3 agem como
-- DONOS — cadeira do dono/palco, moderar (mutar/descer/expulsar/
-- banir comuns), anúncio da sala, Cinema/jogos e configuração.
-- Porta única e auditada; o cliente só executa no fio depois do
-- ok daqui (recusa = ok:false auditado, nada muda). Fechar sala
-- continua sendo comando (/f...), nunca esta RPC.
-- Regras de alvo (rodada 2, hierarquia única API x SQL): UID 1
-- intocável sempre (nem ele mesmo por esta via); dono UID 2/3
-- imune a mute/blacklist inclusive contra UID 1 — só
-- descer/expulsar/remover, e só pelo UID 1 (unmute/unblacklist de
-- limpeza pelo UID 1 ok); UID 2/3 não agem um no outro; UID 4–10
-- só alvo >=11; UID 11–50 e admin nomeado oficial só alvo >50;
-- staff/nomeado sem configurar/Cinema/jogos/anúncio. Ator staff
-- é verificado (e-mail confirmado, sem ban/revogação); nomeado
-- entra pela sessão vinculada + cadastro completo + sem ban, e
-- revogado não recupera poder via nomeação. Config inviteOnly/
-- seatTheme grava nas colunas oficiais + espelho rooms; anúncio
-- aceita expectedVersion opcional contra conflito.
create or replace function public.official_room_owner_action(
  p_code text, p_action text,
  p_target_uid bigint default null, p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_room public.official_rooms%rowtype;
  v_actor bigint;
  v_named_admin boolean := false;
  v_staff boolean := false;
  v_owner boolean;
  v_action text := lower(btrim(coalesce(p_action, '')));
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_reject text;
  v_version bigint;
  v_hours int;
  v_text text;
  v_announcement text;
  v_count int;
  v_stage boolean;
  v_theme text;
begin
  select * into v_room from public.official_rooms
   where code = btrim(coalesce(p_code, '')) and is_active for update;
  if not found then raise exception 'sala oficial não encontrada'; end if;
  if v_action not in ('mute','unmute','stage_remove','kick','blacklist',
      'unblacklist','cinema','games','config','announcement','admin_set') then
    raise exception 'ação oficial não reconhecida';
  end if;
  if jsonb_typeof(v_payload) <> 'object' or length(v_payload::text) > 4000 then
    raise exception 'payload oficial inválido';
  end if;
  -- Ator: staff verificada UID 1–50; senão, admin nomeado desta
  -- sala pela sessão. Comum sem nomeação não passa (fail-closed).
  begin
    v_actor := public.falou_official_actor(50);
    v_staff := true;
  exception when others then
    v_actor := public.falou_official_actor_any();
    -- Sala oficial NÃO tem admin nomeado: quem modera é dono
    -- UID 1–3 ou staff UID 4–50 não revogada. Nomeação antiga
    -- não devolve poder a comum nem a revogado.
    v_named_admin := false;
    -- Revogado perde poder operacional: nomeação não devolve
    -- moderação a dono/staff revogado (UID 1 exceção sempre).
    if v_actor <> 1 and exists (
         select 1 from public.profiles p
          where p.uid = v_actor and p.panel_revoked_at is not null) then
      v_named_admin := false;
    end if;
  end;
  v_owner := v_actor between 1 and 3;
  if not v_staff and not v_named_admin then
    v_reject := 'sem poder de dono/moderador nesta sala oficial';
  elsif (select count(*) from public.official_room_audit_log a
       where a.actor_uid = v_actor
         and a.action like 'official_owner_%'
         and a.created_at > now() - interval '1 minute') >= 60 then
    v_reject := 'muitas ações seguidas: aguarde um minuto';
  elsif v_action in ('cinema','games','config','announcement','admin_set')
        and not v_owner then
    v_reject := 'na sala oficial, Cinema, jogos, configuração, anúncio e admins são só dos donos UID 1-3';
  elsif v_action in ('mute','unmute','stage_remove','kick','blacklist',
                     'unblacklist','admin_set') then
    if p_target_uid is null or p_target_uid < 1 then
      v_reject := 'alvo inválido';
    elsif not exists (select 1 from public.profiles where uid = p_target_uid) then
      v_reject := 'alvo não encontrado';
    elsif p_target_uid = v_actor then
      v_reject := 'ninguém modera a si mesmo por esta via';
    elsif p_target_uid = 1 then
      v_reject := 'UID 1 é intocável: ninguém age sobre ele';
    elsif p_target_uid in (2,3) and v_action in ('mute','blacklist') then
      v_reject := 'dono UID 2/3 da sala oficial é imune a mute/blacklist, inclusive contra o UID 1 (só descer/expulsar/remover pelo UID 1)';
    elsif p_target_uid in (2,3) and v_actor <> 1 then
      v_reject := 'dono UID 2/3 da sala oficial só é descido/expulso/removido pelo UID 1; UID 2/3 não agem um no outro';
    elsif v_action = 'admin_set' then
      v_reject := 'sala oficial não tem admin nomeado: donos UID 1-3 configuram e staff UID 4-50 modera';
    elsif p_target_uid between 4 and 10 and v_actor between 4 and 50 then
      v_reject := 'hierarquia da equipe: UID 4-10 só modera alvo UID 11 ou maior; UID 11-50 só modera comum';
    elsif p_target_uid between 11 and 50
          and (v_actor between 11 and 50 or v_actor > 50) then
      v_reject := 'hierarquia da equipe: UID 11-50 e admin nomeado só moderam comum (UID >50)';
    elsif p_target_uid between 4 and 50 and v_actor > 50 then
      v_reject := 'hierarquia da equipe: admin nomeado oficial só modera comum (UID >50)';
    end if;
  end if;
  -- Validação de payload por ação (formato fechado).
  if v_reject is null then
    if v_action = 'cinema' then
      if v_payload - 'enabled' - 'videoId' - 'playing' <> '{}'::jsonb
         or jsonb_typeof(v_payload -> 'enabled') is distinct from 'boolean'
         or (v_payload ? 'videoId' and v_payload ->> 'videoId' is not null
             and v_payload ->> 'videoId' !~ '^[A-Za-z0-9_-]{6,20}$')
         or (v_payload ? 'playing'
             and jsonb_typeof(v_payload -> 'playing') is distinct from 'boolean') then
        v_reject := 'Cinema oficial: payload inválido';
      end if;
    elsif v_action = 'games' then
      if v_payload - 'game' - 'state' <> '{}'::jsonb
         or coalesce(v_payload ->> 'game', '') <> 'ludo'
         or coalesce(v_payload ->> 'state', '') not in ('open','close','end') then
        v_reject := 'jogos oficiais: payload inválido';
      end if;
    elsif v_action = 'config' then
      if v_payload = '{}'::jsonb
         or v_payload - 'inviteOnly' - 'seatTheme' - 'lockedSeats' - 'removeUid'
            <> '{}'::jsonb
         or (v_payload ? 'inviteOnly'
             and jsonb_typeof(v_payload -> 'inviteOnly') is distinct from 'boolean')
         or (v_payload ? 'seatTheme' and coalesce(v_payload ->> 'seatTheme','')
             not in ('padrao','ouro','neon','rosa'))
         or (v_payload ? 'lockedSeats' and (
             jsonb_typeof(v_payload -> 'lockedSeats') <> 'array'
             or jsonb_array_length(v_payload -> 'lockedSeats') > 14
             or exists (select 1 from jsonb_array_elements_text(
                          v_payload -> 'lockedSeats') s
                         where s !~ '^(1[0-4]|[1-9])$')
             or (select count(distinct s) from jsonb_array_elements_text(
                   v_payload -> 'lockedSeats') s)
                <> jsonb_array_length(v_payload -> 'lockedSeats')))
         or (v_payload ? 'removeUid' and (
             coalesce(v_payload ->> 'removeUid','') !~ '^[1-9][0-9]*$'
             or (v_payload ->> 'removeUid')::bigint = 1
             or ((v_payload ->> 'removeUid')::bigint in (2,3) and v_actor <> 1)
             or (v_payload ->> 'removeUid')::bigint = v_actor)) then
        v_reject := 'configuração oficial: payload inválido ou alvo protegido';
      end if;
    elsif v_action = 'announcement' then
      v_text := btrim(coalesce(v_payload ->> 'text', ''));
      if v_payload - 'text' - 'expectedVersion' <> '{}'::jsonb
         or length(v_text) > 500 then
        v_reject := 'anúncio oficial tem no máximo 500 caracteres';
      elsif v_payload ? 'expectedVersion'
            and (jsonb_typeof(v_payload -> 'expectedVersion') <> 'number'
                 or (v_payload ->> 'expectedVersion') !~ '^[0-9]+$'
                 or (v_payload ->> 'expectedVersion')::bigint
                    <> v_room.description_version) then
        v_reject := 'conflito de descrição: outro dono salvou enquanto você editava; nada foi sobrescrito — recarregue e reveja';
      end if;
    elsif v_action = 'blacklist' then
      v_hours := coalesce(nullif(v_payload ->> 'hours','')::int, 24);
      if v_payload - 'hours' <> '{}'::jsonb or v_hours < 1 or v_hours > 720 then
        v_reject := 'banimento oficial: prazo de 1 a 720 horas';
      end if;
    end if;
  end if;
  if v_reject is not null then
    perform public.falou_official_audit(v_actor,
      'official_owner_' || v_action || '_rejected', 'official_rooms',
      v_room.slug, jsonb_build_object('code', v_room.code,
        'target_uid', p_target_uid, 'reason', v_reject));
    return jsonb_build_object('ok', false, 'action', v_action,
      'code', v_room.code, 'actor_uid', v_actor,
      'target_uid', p_target_uid, 'message', v_reject);
  end if;
  -- Efeitos no servidor (estado próprio da 101 + espelho 063
  -- quando as tabelas/colunas existirem neste fingerprint).
  if v_action in ('mute','unmute','blacklist','unblacklist','kick') then
    insert into public.official_room_moderation_state as m
      (official_room_id, target_uid, muted, blacklisted_until,
       kicked_until, actor_uid)
    values (v_room.id, p_target_uid, v_action = 'mute',
      case when v_action = 'blacklist'
           then now() + make_interval(hours => v_hours) end,
      case when v_action = 'kick' then now() + interval '5 minutes' end,
      v_actor)
    on conflict (official_room_id, target_uid) do update set
      muted = case when v_action in ('mute','unmute')
                   then v_action = 'mute' else m.muted end,
      blacklisted_until = case
        when v_action = 'blacklist' then now() + make_interval(hours => v_hours)
        when v_action = 'unblacklist' then null
        else m.blacklisted_until end,
      kicked_until = case when v_action = 'kick'
                          then now() + interval '5 minutes'
                          else m.kicked_until end,
      actor_uid = v_actor, updated_at = now();
  end if;
  if v_action in ('stage_remove','kick','blacklist')
     and to_regclass('public.room_members') is not null
     and v_room.room_id is not null then
    execute 'delete from public.room_members where room_id = $1 and uid = $2'
      using v_room.room_id, p_target_uid;
  end if;
  if v_action in ('mute','unmute') and v_room.room_id is not null
     and to_regclass('public.room_mutes') is not null
     and (select count(*) from information_schema.columns
           where table_schema='public' and table_name='room_mutes'
             and column_name in ('room_id','uid','muted_by')) = 3 then
    if v_action = 'mute' then
      execute 'insert into public.room_mutes (room_id, uid, muted_by)
               values ($1,$2,$3)
               on conflict (room_id, uid) do update set muted_by = excluded.muted_by'
        using v_room.room_id, p_target_uid, v_actor;
    else
      execute 'delete from public.room_mutes where room_id = $1 and uid = $2'
        using v_room.room_id, p_target_uid;
    end if;
  end if;
  if v_action in ('blacklist','unblacklist') and v_room.room_id is not null
     and to_regclass('public.room_blacklist') is not null
     and (select count(*) from information_schema.columns
           where table_schema='public' and table_name='room_blacklist'
             and column_name in ('room_id','uid','banned_by')) = 3 then
    if v_action = 'blacklist' then
      execute 'insert into public.room_blacklist (room_id, uid, banned_by)
               values ($1,$2,$3)
               on conflict (room_id, uid) do update set banned_by = excluded.banned_by'
        using v_room.room_id, p_target_uid, v_actor;
    else
      execute 'delete from public.room_blacklist where room_id = $1 and uid = $2'
        using v_room.room_id, p_target_uid;
    end if;
  end if;
  if v_action in ('cinema','games','config') then
    insert into public.official_room_live_state as s
      (official_room_id, kind, payload, actor_uid)
    values (v_room.id, v_action,
      case when v_action = 'config' then v_payload - 'removeUid'
           else v_payload end, v_actor)
    on conflict (official_room_id, kind) do update set
      payload = case when v_action = 'config'
                     then s.payload || (v_payload - 'removeUid')
                     else excluded.payload end,
      version = s.version + 1, actor_uid = v_actor, updated_at = now()
    returning version into v_version;
    if v_action = 'config' and v_payload ? 'removeUid'
       and to_regclass('public.room_members') is not null
       and v_room.room_id is not null then
      execute 'delete from public.room_members where room_id = $1 and uid = $2'
        using v_room.room_id, (v_payload ->> 'removeUid')::bigint;
    end if;
    if v_action = 'config'
       and (v_payload ? 'inviteOnly' or v_payload ? 'seatTheme') then
      -- Colunas oficiais são a fonte; live_state é espelho.
      v_stage := case when v_payload ? 'inviteOnly'
                      then (v_payload ->> 'inviteOnly')::boolean
                      else v_room.stage_invite_only end;
      v_theme := case when v_payload ? 'seatTheme'
                      then v_payload ->> 'seatTheme'
                      else v_room.seat_theme end;
      perform set_config('falou.official_rpc', '1', true);
      update public.official_rooms
         set stage_invite_only = v_stage, seat_theme = v_theme,
             updated_at = now()
       where id = v_room.id returning * into v_room;
      perform public.falou_official_sync_stage_invite(
        v_room.room_id, v_stage);
    end if;
  end if;
  if v_action = 'announcement' then
    perform set_config('falou.official_rpc', '1', true);
    update public.official_rooms
       set description = v_text,
           description_version = description_version + 1,
           updated_at = now()
     where id = v_room.id returning * into v_room;
    v_version := v_room.description_version;
    if v_room.room_id is not null then
      perform set_config('falou.official_rpc', '1', true);
      update public.rooms set announcement = nullif(v_text, '')
       where id = v_room.room_id;
      select announcement into v_announcement
        from public.rooms where id = v_room.room_id;
      if v_announcement is distinct from nullif(v_text, '') then
        raise exception 'anúncio da sala oficial divergiu (truncamento?); nada foi alterado';
      end if;
    end if;
  end if;
  perform public.falou_official_audit(v_actor,
    'official_owner_' || v_action, 'official_rooms', v_room.slug,
    jsonb_build_object('code', v_room.code, 'target_uid', p_target_uid,
      'version', v_version,
      'payload', case when v_action = 'announcement'
                      then jsonb_build_object('length', length(v_text),
                                             'md5', md5(v_text))
                      else v_payload end));
  return jsonb_build_object('ok', true, 'action', v_action,
    'code', v_room.code, 'actor_uid', v_actor,
    'target_uid', p_target_uid, 'version', v_version,
    'message', 'Ação de dono registrada no servidor.');
end $$;
revoke all on function public.official_room_owner_action(text,text,bigint,jsonb)
  from public, anon;
grant execute on function public.official_room_owner_action(text,text,bigint,jsonb)
  to authenticated;

-- Estado ao vivo da oficial p/ quem entra sincronizar do servidor
-- (config/Cinema/jogos/admins/mutados/lista negra), sem depender
-- do fio de quem já estava. Fechada: só donos UID 1–3 leem.
create or replace function public.official_room_live_state(p_code text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_actor bigint := public.falou_official_actor_any();
  v_room public.official_rooms%rowtype;
begin
  select * into v_room from public.official_rooms
   where code = btrim(coalesce(p_code, '')) and is_active;
  if not found then raise exception 'sala oficial não encontrada'; end if;
  if not v_room.is_open and v_actor not between 1 and 3 then
    raise exception 'sala oficial fechada: só abre por comando no chat oficial';
  end if;
  if not v_room.is_open and v_actor in (2,3) and exists (
       select 1 from public.profiles p
        where p.uid = v_actor and p.panel_revoked_at is not null) then
    raise exception 'sala oficial fechada: dono com painel revogado não inspeciona (UID 1 exceção)';
  end if;
  return jsonb_build_object(
    'code', v_room.code, 'kind', v_room.kind, 'is_open', v_room.is_open,
    'announcement', v_room.description,
    'description_version', v_room.description_version,
    'stage_invite_only', v_room.stage_invite_only,
    'seat_theme', v_room.seat_theme,
    'cinema', coalesce((select payload from public.official_room_live_state
                         where official_room_id = v_room.id and kind = 'cinema'),
                       '{}'::jsonb),
    'games', coalesce((select payload from public.official_room_live_state
                        where official_room_id = v_room.id and kind = 'games'),
                      '{}'::jsonb),
    -- Colunas oficiais vencem o espelho live_state (fonte única).
    'config', coalesce((select payload from public.official_room_live_state
                         where official_room_id = v_room.id and kind = 'config'),
                       '{}'::jsonb)
              || jsonb_build_object('inviteOnly', v_room.stage_invite_only,
                                    'seatTheme', v_room.seat_theme),
    'admins', '[]'::jsonb,
    'muted', coalesce((select jsonb_agg(target_uid order by target_uid)
                         from public.official_room_moderation_state
                        where official_room_id = v_room.id and muted),
                      '[]'::jsonb),
    'blacklist', coalesce((select jsonb_agg(jsonb_build_object(
                             'uid', target_uid, 'until', blacklisted_until)
                             order by target_uid)
                             from public.official_room_moderation_state
                            where official_room_id = v_room.id
                              and blacklisted_until > now()), '[]'::jsonb));
end $$;
revoke all on function public.official_room_live_state(text) from public, anon;
grant execute on function public.official_room_live_state(text) to authenticated;

-- ---------- RPC: horários (donos UID 1–3; sem tocar outro dono) ----------
create or replace function public.official_slot_upsert(
  p_id uuid, p_slug text, p_weekday int, p_starts_at time, p_ends_at time,
  p_label text, p_is_active boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  actor bigint := public.falou_official_actor(3);
  v_room_id uuid;
  v_slot public.official_room_schedule_slots%rowtype;
  v_old_weekday int;
begin
  select id into v_room_id from public.official_rooms where slug = p_slug;
  if v_room_id is null then raise exception 'sala oficial não encontrada: %', p_slug; end if;
  if p_weekday is null or p_weekday < 0 or p_weekday > 6 then
    raise exception 'dia da semana inválido (0=domingo a 6=sábado)';
  end if;
  -- 24:00 é fim válido (meia-noite) e fica 24:00; início 24:00
  -- nunca passa porque o fim teria de ser depois dele.
  if p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at then
    raise exception 'horário final deve ser depois do inicial (fim 24:00 = meia-noite)';
  end if;
  if length(coalesce(p_label,'')) > 120 then
    raise exception 'rótulo do horário tem no máximo 120 caracteres';
  end if;
  if p_id is not null then
    select weekday into v_old_weekday
      from public.official_room_schedule_slots where id = p_id;
  end if;
  -- Overlap sem corrida: trava advisory por sala/dia (dia antigo e
  -- novo, em ordem) antes de conferir/inserir.
  perform pg_advisory_xact_lock(hashtext(
    'official_slot_' || v_room_id::text || '_' ||
    least(p_weekday, coalesce(v_old_weekday, p_weekday))::text));
  if v_old_weekday is not null and v_old_weekday <> p_weekday then
    perform pg_advisory_xact_lock(hashtext(
      'official_slot_' || v_room_id::text || '_' ||
      greatest(p_weekday, v_old_weekday)::text));
  end if;
  if p_id is not null and actor <> 1 and exists (
       select 1 from public.official_room_staff_assignments
        where slot_id = p_id and staff_uid in (1,2,3) and staff_uid <> actor) then
    raise exception 'UID 2/3 não edita nem desativa horário com outro dono escalado';
  end if;
  if exists (select 1 from public.official_room_schedule_slots s
              where s.official_room_id = v_room_id and s.weekday = p_weekday
                and s.is_active and coalesce(p_is_active,true)
                and (p_id is null or s.id <> p_id)
                and s.starts_at < p_ends_at and p_starts_at < s.ends_at) then
    raise exception 'horário sobrepõe outro horário ativo da mesma sala/dia';
  end if;
  if p_id is null then
    insert into public.official_room_schedule_slots
      (official_room_id, weekday, starts_at, ends_at, label, is_active, created_by)
    values (v_room_id, p_weekday, p_starts_at, p_ends_at, coalesce(p_label,''),
            coalesce(p_is_active,true), actor)
    returning * into v_slot;
  else
    update public.official_room_schedule_slots
       set weekday = p_weekday, starts_at = p_starts_at, ends_at = p_ends_at,
           label = coalesce(p_label,''), is_active = coalesce(p_is_active,is_active),
           updated_at = now()
     where id = p_id and official_room_id = v_room_id
    returning * into v_slot;
    if not found then raise exception 'horário não encontrado nesta sala'; end if;
  end if;
  perform public.falou_official_audit(actor, 'official_slot_upsert',
    'official_room_schedule_slots', v_slot.id::text,
    jsonb_build_object('slug', p_slug, 'weekday', p_weekday,
                       'starts_at', p_starts_at, 'ends_at', p_ends_at,
                       'is_active', v_slot.is_active));
  return jsonb_build_object('id', v_slot.id, 'slug', p_slug);
end $$;
revoke all on function public.official_slot_upsert(uuid,text,int,time,time,text,boolean) from public, anon;
grant execute on function public.official_slot_upsert(uuid,text,int,time,time,text,boolean) to authenticated;

create or replace function public.official_slot_delete(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare actor bigint := public.falou_official_actor(3);
begin
  if actor <> 1 and exists (select 1 from public.official_room_staff_assignments
                             where slot_id = p_id and staff_uid in (1,2,3)
                               and staff_uid <> actor) then
    raise exception 'UID 2/3 não apaga horário com outro dono escalado';
  end if;
  delete from public.official_room_schedule_slots where id = p_id;
  if not found then raise exception 'horário não encontrado'; end if;
  perform public.falou_official_audit(actor, 'official_slot_delete',
    'official_room_schedule_slots', p_id::text, '{}'::jsonb);
  return jsonb_build_object('deleted', p_id);
end $$;
revoke all on function public.official_slot_delete(uuid) from public, anon;
grant execute on function public.official_slot_delete(uuid) to authenticated;

-- ---------- RPC: escala (donos configuram; sem tocar outro dono) ----------
create or replace function public.official_staff_assign(
  p_slot_id uuid, p_staff_uid bigint, p_role text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare actor bigint := public.falou_official_actor(3);
begin
  if p_staff_uid in (1,2,3) and actor <> 1 and p_staff_uid <> actor then
    raise exception 'UID 2/3 não escala outro dono da sala oficial';
  end if;
  if p_staff_uid is null or p_staff_uid < 1 or p_staff_uid > 50 then
    raise exception 'escala oficial é só para UID 1-50';
  end if;
  if coalesce(p_role,'moderator') not in ('host','moderator','support') then
    raise exception 'papel de escala inválido';
  end if;
  if coalesce(p_role,'moderator') = 'host' and p_staff_uid not in (1,2,3) then
    raise exception 'papel host da escala oficial é só dos donos UID 1-3; staff usa moderator/support';
  end if;
  if not exists (select 1 from public.profiles p where p.uid = p_staff_uid
                   and (p_staff_uid = 1
                        or (p.panel_revoked_at is null
                            and (p.banned_at is null
                                 or (p.banned_until is not null
                                     and p.banned_until <= now()))))) then
    raise exception 'UID % sem perfil válido/painel ativo (fail-closed)', p_staff_uid;
  end if;
  if not exists (select 1 from public.official_room_schedule_slots where id = p_slot_id) then
    raise exception 'horário não encontrado';
  end if;
  if actor <> 1 and exists (
       select 1 from public.official_room_staff_assignments
        where slot_id = p_slot_id and staff_uid in (1,2,3)
          and staff_uid <> actor) then
    raise exception 'UID 2/3 não mexe na equipe de horário com outro dono escalado';
  end if;
  insert into public.official_room_staff_assignments (slot_id, staff_uid, role, assigned_by)
  values (p_slot_id, p_staff_uid, coalesce(p_role,'moderator'), actor)
  on conflict (slot_id, staff_uid)
    do update set role = excluded.role, assigned_by = excluded.assigned_by;
  perform public.falou_official_audit(actor, 'official_staff_assign',
    'official_room_staff_assignments', p_slot_id::text,
    jsonb_build_object('staff_uid', p_staff_uid, 'role', coalesce(p_role,'moderator')));
  return jsonb_build_object('slot_id', p_slot_id, 'staff_uid', p_staff_uid);
end $$;
revoke all on function public.official_staff_assign(uuid,bigint,text) from public, anon;
grant execute on function public.official_staff_assign(uuid,bigint,text) to authenticated;

create or replace function public.official_staff_unassign(p_slot_id uuid, p_staff_uid bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare actor bigint := public.falou_official_actor(3);
begin
  if p_staff_uid in (1,2,3) and actor <> 1 and p_staff_uid <> actor then
    raise exception 'UID 2/3 não desescala outro dono da sala oficial';
  end if;
  if actor <> 1 and exists (
       select 1 from public.official_room_staff_assignments
        where slot_id = p_slot_id and staff_uid in (1,2,3)
          and staff_uid <> actor) then
    raise exception 'UID 2/3 não mexe na equipe de horário com outro dono escalado';
  end if;
  delete from public.official_room_staff_assignments
   where slot_id = p_slot_id and staff_uid = p_staff_uid;
  if not found then raise exception 'escala não encontrada'; end if;
  perform public.falou_official_audit(actor, 'official_staff_unassign',
    'official_room_staff_assignments', p_slot_id::text,
    jsonb_build_object('staff_uid', p_staff_uid));
  return jsonb_build_object('slot_id', p_slot_id, 'staff_uid', p_staff_uid);
end $$;
revoke all on function public.official_staff_unassign(uuid,bigint) from public, anon;
grant execute on function public.official_staff_unassign(uuid,bigint) to authenticated;

-- ---------- RPC: tickets privados ----------
create or replace function public.support_ticket_create(
  p_category text, p_subject text, p_body text,
  p_target_uid bigint default null, p_report_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  actor bigint := public.falou_official_actor_any();
  v_support uuid;
  v_ticket public.support_tickets%rowtype;
begin
  if p_category not in ('duvida','denuncia','outro') then
    raise exception 'tipo de pedido inválido';
  end if;
  if length(btrim(coalesce(p_subject,''))) < 3 or length(p_subject) > 120 then
    raise exception 'assunto precisa de 3 a 120 letras';
  end if;
  if length(btrim(coalesce(p_body,''))) < 10 or length(p_body) > 4000 then
    raise exception 'descrição precisa de 10 a 4000 letras';
  end if;
  if p_category = 'denuncia' then
    if p_target_uid is null then
      raise exception 'denúncia precisa do UID de quem você está denunciando';
    end if;
    if p_target_uid = actor then
      raise exception 'você não pode denunciar a si mesmo';
    end if;
    if not exists (select 1 from public.profiles where uid = p_target_uid) then
      raise exception 'UID denunciado não encontrado; confira o número';
    end if;
  elsif p_target_uid is not null then
    raise exception 'UID alvo só entra em denúncia';
  end if;
  if p_report_id is not null and not exists (
       select 1 from public.reports
        where id = p_report_id and reporter_uid = actor
          and (p_target_uid is null or target_uid = p_target_uid)) then
    raise exception 'denúncia linkada precisa ser sua e do mesmo alvo';
  end if;
  -- Anti-flood: teto de abertos + ritmo por hora (testador incluso).
  if (select count(*) from public.support_tickets
       where requester_uid = actor
         and status in ('aberto','em_atendimento','aguardando_usuario')) >= 5 then
    raise exception 'limite de 5 pedidos abertos; aguarde a equipe responder';
  end if;
  if (select count(*) from public.support_tickets
       where requester_uid = actor
         and created_at > now() - interval '1 hour') >= 3 then
    raise exception 'muitos pedidos seguidos; tente de novo em 1 hora';
  end if;
  select id into v_support from public.official_rooms where slug = 'suporte-fallou';
  insert into public.support_tickets
    (requester_uid, target_uid, official_room_id, category, subject, report_id)
  values (actor, p_target_uid, v_support, p_category, btrim(p_subject), p_report_id)
  returning * into v_ticket;
  insert into public.support_ticket_messages (ticket_id, author_uid, body, is_internal_note)
  values (v_ticket.id, actor, btrim(p_body), false);
  perform public.falou_official_audit(actor, 'support_ticket_create',
    'support_tickets', v_ticket.id::text,
    jsonb_build_object('category', p_category, 'target_uid', p_target_uid,
                       'report_id', p_report_id));
  return jsonb_build_object(
    'id', v_ticket.id, 'status', v_ticket.status,
    'protocol', 'SUP-' || upper(substr(v_ticket.id::text, 1, 8)));
end $$;
revoke all on function public.support_ticket_create(text,text,text,bigint,uuid) from public, anon;
grant execute on function public.support_ticket_create(text,text,text,bigint,uuid) to authenticated;

-- Visão do ticket: autor nunca vê nota interna; staff (não acusada)
-- vê tudo. Quem chama já conferiu o direito de ver.
create or replace function public.falou_support_ticket_json(p_ticket_id uuid, p_include_internal boolean)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', t.id,
    'protocol', 'SUP-' || upper(substr(t.id::text, 1, 8)),
    'requester_uid', t.requester_uid, 'target_uid', t.target_uid,
    'category', t.category, 'subject', t.subject, 'status', t.status,
    'assigned_staff_uid', t.assigned_staff_uid, 'report_id', t.report_id,
    'created_at', t.created_at, 'updated_at', t.updated_at,
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object(
               'author_uid', m.author_uid, 'body', m.body,
               'is_internal_note', m.is_internal_note, 'created_at', m.created_at)
             order by m.created_at)
        from public.support_ticket_messages m
       where m.ticket_id = t.id
         and (p_include_internal or not m.is_internal_note)), '[]'::jsonb))
  from public.support_tickets t where t.id = p_ticket_id
$$;
revoke all on function public.falou_support_ticket_json(uuid,boolean) from public, anon, authenticated;

create or replace function public.support_tickets_mine()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare actor bigint := public.falou_official_actor_any();
begin
  return coalesce((
    select jsonb_agg(public.falou_support_ticket_json(t.id, false)
                     order by t.created_at desc)
      from (select id, created_at from public.support_tickets
             where requester_uid = actor
             order by created_at desc limit 50) t), '[]'::jsonb);
end $$;
revoke all on function public.support_tickets_mine() from public, anon;
grant execute on function public.support_tickets_mine() to authenticated;

-- Fila da staff paginada; acusado nunca vê o próprio caso.
-- Denúncia contra dono UID 2/3: só UID 1 vê (outro dono e staff
-- cegos). Contra UID 1: staff UID 2–50 vê, UID 1 acusado não.
create or replace function public.support_tickets_staff_list(
  p_status text default null, p_limit int default 50, p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  actor bigint := public.falou_official_actor(50);
  v_limit int := greatest(1, least(coalesce(p_limit,50), 100));
  v_offset int := greatest(0, coalesce(p_offset,0));
  v_total bigint;
begin
  select count(*) into v_total from public.support_tickets t
   where (p_status is null or t.status = p_status)
     and (t.target_uid is null or t.target_uid <> actor)
     and (t.target_uid is null or t.target_uid not in (2,3) or actor = 1);
  return jsonb_build_object(
    'total', v_total, 'limit', v_limit, 'offset', v_offset,
    'tickets', coalesce((
      select jsonb_agg(public.falou_support_ticket_json(t.id, true)
                       order by t.created_at)
        from (select id, created_at from public.support_tickets
               where (p_status is null or status = p_status)
                 and (target_uid is null or target_uid <> actor)
                 and (target_uid is null or target_uid not in (2,3)
                      or actor = 1)
               order by created_at limit v_limit offset v_offset) t),
      '[]'::jsonb));
end $$;
revoke all on function public.support_tickets_staff_list(text,int,int) from public, anon;
grant execute on function public.support_tickets_staff_list(text,int,int) to authenticated;

create or replace function public.support_ticket_reply(
  p_ticket_id uuid, p_body text, p_internal_note boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  actor bigint := public.falou_official_actor_any();
  v_ticket public.support_tickets%rowtype;
  v_is_staff boolean := actor between 1 and 50
                        and public.falou_verified_actor_uid(50) = actor;
begin
  if length(btrim(coalesce(p_body,''))) < 1 or length(p_body) > 4000 then
    raise exception 'mensagem precisa de 1 a 4000 letras';
  end if;
  select * into v_ticket from public.support_tickets where id = p_ticket_id for update;
  if not found then raise exception 'ticket não encontrado'; end if;
  if v_ticket.target_uid is not null and v_ticket.target_uid = actor
     and v_ticket.requester_uid <> actor then
    raise exception 'ticket não encontrado'; -- acusado nem sabe que existe
  end if;
  if v_ticket.requester_uid <> actor
     and v_ticket.target_uid in (2,3) and actor <> 1 then
    raise exception 'ticket não encontrado'; -- contra dono: só UID 1
  end if;
  if v_ticket.requester_uid <> actor and not v_is_staff then
    raise exception 'ticket privado: só o autor e a equipe acessam';
  end if;
  if coalesce(p_internal_note,false) and not v_is_staff then
    raise exception 'nota interna é só da equipe';
  end if;
  if v_ticket.status in ('resolvido','fechado') and not v_is_staff then
    raise exception 'ticket encerrado; abra um novo se precisar';
  end if;
  if (select count(*) from public.support_ticket_messages
       where ticket_id = p_ticket_id and author_uid = actor
         and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'muitas mensagens seguidas neste ticket; aguarde um pouco';
  end if;
  insert into public.support_ticket_messages (ticket_id, author_uid, body, is_internal_note)
  values (p_ticket_id, actor, btrim(p_body), coalesce(p_internal_note,false));
  update public.support_tickets set updated_at = now(),
    status = case when v_is_staff and not coalesce(p_internal_note,false)
                       and status in ('aberto','aguardando_usuario')
                    then 'em_atendimento'
                  when not v_is_staff and status = 'aguardando_usuario'
                    then 'em_atendimento'
                  else status end
   where id = p_ticket_id;
  perform public.falou_official_audit(actor, 'support_ticket_reply',
    'support_tickets', p_ticket_id::text,
    jsonb_build_object('internal', coalesce(p_internal_note,false)));
  return public.falou_support_ticket_json(p_ticket_id, v_is_staff);
end $$;
revoke all on function public.support_ticket_reply(uuid,text,boolean) from public, anon;
grant execute on function public.support_ticket_reply(uuid,text,boolean) to authenticated;

create or replace function public.support_ticket_set_status(
  p_ticket_id uuid, p_status text, p_assigned_staff_uid bigint default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  actor bigint := public.falou_official_actor(50);
  v_ticket public.support_tickets%rowtype;
begin
  select * into v_ticket from public.support_tickets where id = p_ticket_id for update;
  if not found then raise exception 'ticket não encontrado'; end if;
  if v_ticket.target_uid is not null and v_ticket.target_uid = actor then
    raise exception 'ticket não encontrado'; -- acusado não resolve o próprio caso
  end if;
  if v_ticket.target_uid in (2,3) and actor <> 1 then
    raise exception 'ticket não encontrado'; -- contra dono: só UID 1 resolve
  end if;
  if p_status not in ('aberto','em_atendimento','aguardando_usuario','resolvido','fechado') then
    raise exception 'status de ticket inválido';
  end if;
  if p_assigned_staff_uid is not null then
    -- Staff 4–50 atribui a si/outra staff, nunca a dono; dono
    -- UID 2/3 atribui a si/staff, nunca a outro dono; UID 1 livre
    -- (menos acusado). Denúncia contra dono UID 2/3: só p/ UID 1.
    if p_assigned_staff_uid in (1,2,3) and actor <> 1
       and p_assigned_staff_uid <> actor then
      raise exception 'staff/dono não atribui ticket a outro dono da sala oficial';
    end if;
    if v_ticket.target_uid in (2,3) and p_assigned_staff_uid <> 1 then
      raise exception 'denúncia contra dono UID 2/3 só o UID 1 atende';
    end if;
    if p_assigned_staff_uid < 1 or p_assigned_staff_uid > 50 then
      raise exception 'responsável do ticket é UID 1-50';
    end if;
    if v_ticket.target_uid is not null
       and p_assigned_staff_uid = v_ticket.target_uid then
      raise exception 'acusado não pode ser responsável pelo próprio caso';
    end if;
    if not exists (select 1 from public.profiles p
                    where p.uid = p_assigned_staff_uid
                      and (p_assigned_staff_uid = 1
                           or (p.panel_revoked_at is null
                               and (p.banned_at is null
                                    or (p.banned_until is not null
                                        and p.banned_until <= now()))))) then
      raise exception 'responsável sem perfil válido/painel ativo (fail-closed)';
    end if;
  end if;
  update public.support_tickets
     set status = p_status,
         assigned_staff_uid = coalesce(p_assigned_staff_uid, assigned_staff_uid),
         closed_at = case when p_status in ('resolvido','fechado') then now() else null end,
         updated_at = now()
   where id = p_ticket_id;
  perform public.falou_official_audit(actor, 'support_ticket_set_status',
    'support_tickets', p_ticket_id::text,
    jsonb_build_object('status', p_status, 'assigned', p_assigned_staff_uid));
  return public.falou_support_ticket_json(p_ticket_id, true);
end $$;
revoke all on function public.support_ticket_set_status(uuid,text,bigint) from public, anon;
grant execute on function public.support_ticket_set_status(uuid,text,bigint) to authenticated;

-- Auditoria (donos UID 1–3): evento de criação de ticket contra
-- dono UID 1–3 só o UID 1 vê — nem a linha, nem o ator, nem o
-- protocolo vazam p/ outro dono. Filtro antes do limite p/ a
-- página não encolher nem denunciar a existência do evento.
create or replace function public.official_audit_list(p_limit int default 100)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare actor bigint := public.falou_official_actor(3);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', a.id, 'actor_uid', a.actor_uid, 'action', a.action,
             'entity', a.entity, 'entity_id', a.entity_id,
             'details', a.details, 'created_at', a.created_at)
           order by a.id desc)
      from (select * from public.official_room_audit_log a
             where actor = 1
                or not (a.action = 'support_ticket_create'
                        and coalesce(a.details ->> 'target_uid', '')
                            ~ '^[0-9]+$'
                        and (a.details ->> 'target_uid')::bigint
                            between 1 and 3)
             order by a.id desc
             limit greatest(1, least(coalesce(p_limit,100), 500))) a),
    '[]'::jsonb);
end $$;
revoke all on function public.official_audit_list(int) from public, anon;
grant execute on function public.official_audit_list(int) to authenticated;

-- ---------- Fechada invisível: policies restritivas + RPCs de sala ----------
-- Schema real sem RPC room_*: sem isto, oficial fechada (is_public,
-- sem senha) apareceria na lista direta e seria entrável por upsert
-- em room_members/messages (093 libera pública sem PIN). Restritiva
-- é AND sobre a permissiva vigente: comum e oficial ABERTA não
-- mudam; oficial FECHADA só dono verificado UID 1–3 (mesmo ator do
-- comando /bem-vindos: e-mail confirmado, sem ban, sem revogação).
-- Função de policy roda como quem consulta: execute concedido a
-- anon/authenticated, devolve só o PRÓPRIO UID verificado ou null
-- (mesma exposição de falou_pin_actor_self da 103).
create or replace function public.falou_official_owner_self()
returns bigint language plpgsql stable security definer
set search_path = public as $$
begin
  return public.falou_verified_actor_uid(3);
end $$;
revoke all on function public.falou_official_owner_self() from public;
grant execute on function public.falou_official_owner_self()
  to anon, authenticated;

create or replace function public.falou_official_room_visible(p_room_id uuid)
returns boolean language plpgsql stable security definer
set search_path = public as $$
declare v_official boolean; v_open boolean;
begin
  select r.is_official, r.official_is_open into v_official, v_open
    from public.rooms r where r.id = p_room_id;
  if v_official is null then return false; end if;
  return not v_official or v_open
         or public.falou_official_owner_self() is not null;
end $$;
revoke all on function public.falou_official_room_visible(uuid) from public;
grant execute on function public.falou_official_room_visible(uuid)
  to anon, authenticated;

create policy "official closed select 101" on public.rooms
  as restrictive for select
  using (not is_official or official_is_open
         or public.falou_official_owner_self() is not null);
create policy "official closed insert 101" on public.rooms
  as restrictive for insert
  with check (not is_official
              or public.falou_official_owner_self() is not null);
create policy "official closed update 101" on public.rooms
  as restrictive for update
  using (not is_official or official_is_open
         or public.falou_official_owner_self() is not null)
  with check (not is_official or official_is_open
              or public.falou_official_owner_self() is not null);
create policy "official closed delete 101" on public.rooms
  as restrictive for delete
  using (not is_official or official_is_open
         or public.falou_official_owner_self() is not null);

create policy "official closed select 101" on public.room_members
  as restrictive for select
  using (public.falou_official_room_visible(room_id));
create policy "official closed insert 101" on public.room_members
  as restrictive for insert
  with check (public.falou_official_room_visible(room_id));
create policy "official closed update 101" on public.room_members
  as restrictive for update
  using (public.falou_official_room_visible(room_id))
  with check (public.falou_official_room_visible(room_id));
create policy "official closed delete 101" on public.room_members
  as restrictive for delete
  using (public.falou_official_room_visible(room_id));

create policy "official closed select 101" on public.messages
  as restrictive for select
  using (public.falou_official_room_visible(room_id));
create policy "official closed insert 101" on public.messages
  as restrictive for insert
  with check (public.falou_official_room_visible(room_id));
create policy "official closed update 101" on public.messages
  as restrictive for update
  using (public.falou_official_room_visible(room_id))
  with check (public.falou_official_room_visible(room_id));
create policy "official closed delete 101" on public.messages
  as restrictive for delete
  using (public.falou_official_room_visible(room_id));

-- Linha de sala no formato que o cliente já consome (DbRoomRow):
-- announcement sem truncar (oficial 500/comum 100 já no banco),
-- seat_count, kind/open/slug/tema da oficial, contagem fresca
-- (joined_at ou last_seen_at em 10 min, mesma janela do cliente).
create or replace function public.falou_room_public_json(p_room_id uuid)
returns jsonb language sql stable security definer
set search_path = public as $$
  select jsonb_build_object(
    'id', r.id, 'owner_uid', r.owner_uid, 'code', r.code,
    'title', r.title, 'theme', r.theme, 'language', r.language,
    'vibe', r.vibe, 'is_public', r.is_public,
    'has_password', r.has_password, 'legacy_code', r.legacy_code,
    'banned_until', r.banned_until, 'ban_reason', r.ban_reason,
    'created_at', r.created_at, 'cover_url', r.cover_url,
    'welcome_message', r.welcome_message,
    'announcement', r.announcement, 'seat_count', r.seat_count,
    'is_official', r.is_official, 'official_kind', r.official_kind,
    'official_is_open', r.official_is_open,
    'official_slug', o.slug, 'seat_theme', o.seat_theme,
    'stage_invite_only', o.stage_invite_only,
    'owner_name', case when r.is_official then 'Fallou Oficial'
                       else p.display_name end,
    'member_count', (select count(*) from public.room_members m
                      left join public.profiles mp on mp.uid = m.uid
                      where m.room_id = r.id
                        and (m.joined_at between now() - interval '10 minutes'
                                              and now() + interval '1 minute'
                             or mp.last_seen_at between now() - interval '10 minutes'
                                                     and now() + interval '1 minute')),
    'can_enter', case
      when r.is_official and not r.official_is_open
        then public.falou_official_owner_self() is not null
      when r.is_public and not r.has_password then true
      else public.falou_pin_can_access_room(r.id) end)
  from public.rooms r
  left join public.official_rooms o on o.room_id = r.id
  left join public.profiles p on p.uid = r.owner_uid
  where r.id = p_room_id
$$;
revoke all on function public.falou_room_public_json(uuid)
  from public, anon, authenticated;

-- Lista pública (cliente tenta esta RPC primeiro): pública comum +
-- oficial aberta; fechada só p/ dono verificado. Privada fora, como
-- no select direto de hoje (is_public).
create or replace function public.room_list_public(p_limit int default 100)
returns setof jsonb language sql stable security definer
set search_path = public as $$
  select public.falou_room_public_json(r.id)
    from public.rooms r
   where r.is_public
     and (not r.is_official or r.official_is_open
          or public.falou_official_owner_self() is not null)
   order by r.created_at desc
   limit greatest(1, least(coalesce(p_limit, 100), 100))
$$;
revoke all on function public.room_list_public(int) from public;
grant execute on function public.room_list_public(int)
  to anon, authenticated;

-- Busca por código (atual ou legacy): mesma visibilidade da 093
-- (pública aparece com cadeado; privada só quem pode entrar/painel
-- 1–3) E oficial fechada só dono verificado. Vazio = não existe
-- p/ quem pergunta (cliente não cai p/ fallback).
create or replace function public.room_get_by_code(p_code text)
returns setof jsonb language plpgsql stable security definer
set search_path = public as $$
declare v_id uuid;
begin
  select r.id into v_id from public.rooms r
   where upper(r.code) = upper(btrim(coalesce(p_code, '')))
      or upper(coalesce(r.legacy_code, '')) = upper(btrim(coalesce(p_code, '')))
   order by (upper(r.code) = upper(btrim(coalesce(p_code, '')))) desc
   limit 1;
  if v_id is null
     or not public.falou_pin_can_see_room(v_id)
     or not public.falou_official_room_visible(v_id) then
    return;
  end if;
  return next public.falou_room_public_json(v_id);
end $$;
revoke all on function public.room_get_by_code(text) from public;
grant execute on function public.room_get_by_code(text)
  to anon, authenticated;

-- Entrada/presença e cadeira: ator da sessão vinculada. Sessão não
-- vinculada recebe 'sessão verificada necessária' — o cliente cai
-- no caminho direto de hoje SÓ onde ele já podia (comum/oficial
-- aberta); fechada/cadeira 0 são recusadas ANTES e também barradas
-- por policy+trigger se o fallback tentar. Recusa de regra
-- (ban/PIN/privada/fechada) nunca vira fallback.
create or replace function public.falou_room_actor_or_unverified(
  p_room public.rooms)
returns bigint language plpgsql stable security definer
set search_path = public as $$
declare actor bigint := public.falou_session_uid();
begin
  if p_room.is_official and not p_room.official_is_open then
    actor := public.falou_official_owner_self();
    if actor is null then
      raise exception 'sala oficial fechada: só abre por comando no chat oficial';
    end if;
    return actor;
  end if;
  if actor is null then
    raise exception 'sessão verificada necessária para entrar na sala';
  end if;
  if actor <> 1 and exists (select 1 from public.profiles p
                             where p.uid = actor
                               and p.banned_at is not null
                               and (p.banned_until is null
                                    or p.banned_until > now())) then
    raise exception 'conta suspensa não entra em sala (fail-closed)';
  end if;
  if not public.falou_pin_can_access_room(p_room.id) then
    raise exception 'sem acesso a esta sala (privada, PIN ou restrição vigente)';
  end if;
  return actor;
end $$;
revoke all on function public.falou_room_actor_or_unverified(public.rooms)
  from public, anon, authenticated;

create or replace function public.room_join(p_code text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_room public.rooms%rowtype;
  actor bigint;
  v_name text;
begin
  select * into v_room from public.rooms r
   where upper(r.code) = upper(btrim(coalesce(p_code, '')))
      or upper(coalesce(r.legacy_code, '')) = upper(btrim(coalesce(p_code, '')))
   order by (upper(r.code) = upper(btrim(coalesce(p_code, '')))) desc
   limit 1;
  if not found then raise exception 'sala não encontrada'; end if;
  actor := public.falou_room_actor_or_unverified(v_room);
  select display_name into v_name from public.profiles where uid = actor;
  insert into public.room_members
    (room_id, uid, display_name, is_speaker, seat, joined_at)
  values (v_room.id, actor, coalesce(v_name, 'Convidado'), false, null, now())
  on conflict (room_id, uid) do update
    set display_name = excluded.display_name,
        is_speaker = false, seat = null, joined_at = now();
  return jsonb_build_object('ok', true, 'room_id', v_room.id,
                            'code', v_room.code, 'uid', actor);
end $$;
revoke all on function public.room_join(text) from public, anon;
grant execute on function public.room_join(text) to authenticated;

-- Cadeira: faixa seat_count da sala; oficial cadeira 0 só dono
-- verificado (trigger reforça 1 ocupante). Ocupação duplicada de
-- cadeira comum continua como hoje (cliente/sinal resolve; sem
-- unique nova que abortaria por duplicado antigo). Senta só quem
-- pode estar na sala (mesma autorização da entrada).
create or replace function public.room_seat_take(p_code text, p_seat int)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_room public.rooms%rowtype;
  actor bigint;
  v_name text;
begin
  select * into v_room from public.rooms r
   where upper(r.code) = upper(btrim(coalesce(p_code, '')))
      or upper(coalesce(r.legacy_code, '')) = upper(btrim(coalesce(p_code, '')))
   order by (upper(r.code) = upper(btrim(coalesce(p_code, '')))) desc
   limit 1;
  if not found then raise exception 'sala não encontrada'; end if;
  actor := public.falou_room_actor_or_unverified(v_room);
  if p_seat is null or p_seat < 0 or p_seat >= v_room.seat_count then
    raise exception 'cadeira % fora da sala (% cadeiras)', p_seat, v_room.seat_count;
  end if;
  if v_room.is_official and p_seat = 0
     and public.falou_official_owner_self() is null then
    raise exception 'cadeira 0 da sala oficial é dos donos UID 1-3';
  end if;
  select display_name into v_name from public.profiles where uid = actor;
  insert into public.room_members
    (room_id, uid, display_name, is_speaker, seat, joined_at)
  values (v_room.id, actor, coalesce(v_name, 'Convidado'), true, p_seat, now())
  on conflict (room_id, uid) do update
    set display_name = excluded.display_name,
        is_speaker = true, seat = excluded.seat, joined_at = now();
  return jsonb_build_object('ok', true, 'room_id', v_room.id,
                            'code', v_room.code, 'uid', actor,
                            'seat', p_seat);
end $$;
revoke all on function public.room_seat_take(text,int) from public, anon;
grant execute on function public.room_seat_take(text,int) to authenticated;

create or replace function public.room_seat_leave(p_code text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_room public.rooms%rowtype; actor bigint;
begin
  select * into v_room from public.rooms r
   where upper(r.code) = upper(btrim(coalesce(p_code, '')))
      or upper(coalesce(r.legacy_code, '')) = upper(btrim(coalesce(p_code, '')))
   order by (upper(r.code) = upper(btrim(coalesce(p_code, '')))) desc
   limit 1;
  if not found then raise exception 'sala não encontrada'; end if;
  actor := public.falou_session_uid();
  if actor is null then
    raise exception 'sessão verificada necessária para sair da cadeira';
  end if;
  update public.room_members set seat = null, is_speaker = false
   where room_id = v_room.id and uid = actor;
  return jsonb_build_object('ok', true, 'room_id', v_room.id,
                            'code', v_room.code, 'uid', actor);
end $$;
revoke all on function public.room_seat_leave(text) from public, anon;
grant execute on function public.room_seat_leave(text) to authenticated;

create or replace function public.room_leave(p_code text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_room public.rooms%rowtype; actor bigint;
begin
  select * into v_room from public.rooms r
   where upper(r.code) = upper(btrim(coalesce(p_code, '')))
      or upper(coalesce(r.legacy_code, '')) = upper(btrim(coalesce(p_code, '')))
   order by (upper(r.code) = upper(btrim(coalesce(p_code, '')))) desc
   limit 1;
  if not found then raise exception 'sala não encontrada'; end if;
  actor := public.falou_session_uid();
  if actor is null then
    raise exception 'sessão verificada necessária para sair da sala';
  end if;
  delete from public.room_members
   where room_id = v_room.id and uid = actor;
  return jsonb_build_object('ok', true, 'room_id', v_room.id,
                            'code', v_room.code, 'uid', actor);
end $$;
revoke all on function public.room_leave(text) from public, anon;
grant execute on function public.room_leave(text) to authenticated;

-- ---------- Seed: 3 salas FECHADAS, SEM horários/plantão ----------
-- Horários não confirmados pelo Gabriel (2026-12-23): nenhum insert
-- em official_room_schedule_slots/official_room_staff_assignments.
-- As tabelas nascem vazias; agenda futura é cadastro no painel.
do $$
declare
  seed record;
  v_id uuid;
  v_room_id uuid;
  v_extra_cols text := '';
  v_announcement text;
begin
  perform set_config('falou.official_rpc', '1', true);
  -- Colunas opcionais conhecidas, só se existirem neste
  -- fingerprint, com valores seguros da sala oficial. Coluna
  -- NOT NULL sem default fora daqui já abortou na pré-condição.
  if exists (select 1 from information_schema.columns
              where table_schema='public' and table_name='rooms'
                and column_name='theme') then
    v_extra_cols := v_extra_cols || ', theme';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema='public' and table_name='rooms'
                and column_name='language') then
    v_extra_cols := v_extra_cols || ', language';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema='public' and table_name='rooms'
                and column_name='vibe') then
    v_extra_cols := v_extra_cols || ', vibe';
  end if;
  for seed in
    select * from (values
      ('bem-vindo-ao-fallou','welcome','101','Bem-vindo ao Fallou',
       'Chegou agora? Entre, conheça a equipe, tire a primeira dúvida e descubra como o Fallou funciona.',
       'Bate-papo'),
      ('sala-de-jogos','games','102','Sala de Jogos',
       'Ponto de encontro oficial para Ludo e Cinema, com voz. Dominó e Ludo na mesma sala.',
       'Jogos'),
      ('suporte-fallou','support','103','Suporte Fallou',
       'Tire dúvidas e faça denúncias com a equipe oficial. O pedido vai para uma fila privada, sem exposição na sala.',
       'Bate-papo'))
      as s(slug, kind, code, title, description, theme)
  loop
    insert into public.official_rooms (slug, kind, code, title, description, created_by)
    values (seed.slug, seed.kind, seed.code, seed.title, seed.description, 1)
    returning id into v_id;
    -- Forma forçada explícita + announcement = descrição seed
    -- (sincronizado desde o nascimento) + opcionais conhecidos.
    execute format(
      'insert into public.rooms (owner_uid, code, title, is_public, '
      || 'has_password, seat_count, is_official, official_kind, '
      || 'official_is_open, announcement%s) '
      || 'values (0, $1, $2, true, false, 15, true, $3, false, $4%s) '
      || 'returning id',
      v_extra_cols,
      case when v_extra_cols like '%theme%'
             then ', ' || quote_literal(seed.theme) else '' end
      || case when v_extra_cols like '%language%'
             then ', ' || quote_literal('Português') else '' end
      || case when v_extra_cols like '%vibe%'
             then ', ' || quote_literal('Descontraída') else '' end)
      into v_room_id
      using seed.code, seed.title, seed.kind, seed.description;
    select announcement into v_announcement
      from public.rooms where id = v_room_id;
    if v_announcement is distinct from seed.description then
      raise exception 'salas oficiais 101: announcement seed divergiu da descrição em % (truncamento?); abortando', seed.code;
    end if;
    update public.official_rooms set room_id = v_room_id where id = v_id;
    -- Config oficial nasce padrao/false; espelho rooms conferido.
    perform public.falou_official_sync_stage_invite(v_room_id, false);
  end loop;

  -- Gate coerente da variante: agenda nasce vazia (sem slot ativo
  -- nem inativo, sem plantão). Se algo semeou, aborta inteiro.
  if exists (select 1 from public.official_room_schedule_slots)
     or exists (select 1 from public.official_room_staff_assignments) then
    raise exception 'salas oficiais 101: slot/plantão seed presente sem horários confirmados pelo Gabriel; abortando';
  end if;

  perform public.falou_official_audit(1, 'official_rooms_seed',
    'official_rooms', '101/102/103',
    jsonb_build_object('slots', 0, 'staff', '[]'::jsonb,
                       'schedule_seed', false, 'is_open', false,
                       'pinned', false));
end $$;

-- ---------- Pós-condições (fail-closed, mesma transação) ----------
do $$
begin
  if (select count(*) from public.rooms
       where is_official and owner_uid = 0 and not official_is_open
         and seat_count = 15 and is_public and not has_password) <> 3
     or (select count(*) from public.official_rooms
          where not is_open and room_id is not null) <> 3
     or exists (select 1 from public.official_rooms o
                 join public.rooms r on r.id = o.room_id
                where r.announcement is distinct from o.description
                   or r.code <> o.code or r.official_kind <> o.kind) then
    raise exception 'salas oficiais 101: pós-condição do seed divergente; abortando inteiro';
  end if;
  if exists (select 1 from pg_constraint
              where conname = 'rooms_owner_uid_key')
     or not exists (select 1 from pg_indexes
                     where schemaname='public' and tablename='rooms'
                       and indexname='rooms_owner_uid_user_key'
                       and indexdef like '%UNIQUE%owner_uid%WHERE%NOT is_official%') then
    raise exception 'salas oficiais 101: unicidade parcial de owner_uid divergente; abortando inteiro';
  end if;
  if (select count(*) from pg_policies
       where schemaname='public'
         and policyname like 'official closed % 101'
         and permissive='RESTRICTIVE') <> 12
     or to_regprocedure('public.room_list_public(int)') is null
     or to_regprocedure('public.room_get_by_code(text)') is null
     or to_regprocedure('public.room_join(text)') is null
     or to_regprocedure('public.room_seat_take(text,int)') is null
     or to_regprocedure('public.room_seat_leave(text)') is null
     or to_regprocedure('public.room_leave(text)') is null then
    raise exception 'salas oficiais 101: policies restritivas/RPCs de sala divergentes; abortando inteiro';
  end if;
end $$;

comment on table public.official_rooms is
  'Salas oficiais 101/102/103 (renumerável): dono plataforma no banco (rooms.owner_uid=0), UID 1-3 agem como donos, nascem fechadas e não fixadas, só abrem/fecham por comando manual no chat oficial, SEM horários/plantão seed (agenda vazia até Gabriel confirmar e cadastrar), pública/sem senha/15 cadeiras forçado, UID 1 intocável e UID 2/3 sem agir um no outro.';
comment on table public.support_tickets is
  'Tickets privados do Suporte Fallou com target_uid; acusado não vê/responde/resolve, denúncia contra dono UID 2/3 só UID 1 vê/atende, contra UID 1 staff atende e UID 1 não vê, nota interna nunca vai ao autor, acesso só via RPC.';

commit;
