-- Rollback 106 EXECUTAVEL (Dominó: bot nunca joga sozinho).
-- Substitui o rollback-instrucao anterior (168 bytes, so mandava
-- extrair da 090): aqui o corpo ja vem extraido e conferido.
-- Corpo = public.domino_advance(jsonb) EXATO da
-- 090_domino_duplas.sql (linhas 872-945), sem a trava da 106.
-- Conferencia local 2026-12-26: diff corpo-090 x corpo-106 mostra
-- SO o bloco da trava (16 linhas) a mais na 106; nada mais muda.
-- Grants voltam ao estado 090/106: revoke de public/anon/
-- authenticated (ninguem chama domino_advance direto).
-- Rodar SO se o smoke da 106 falhar, na mesma janela, e depois
-- repetir 106_fingerprint_somente_leitura.sql: esperado
-- trava_106_presente = false e def_md5 igual ao do fingerprint
-- tirado ANTES da 106. Nao apaga partida nem dado nenhum: so troca
-- o corpo da funcao. Com o rollback, bot volta a poder andar sem
-- humano presente (comportamento pre-106, conhecido).

begin;

create or replace function public.domino_advance(p_state jsonb)
returns jsonb language plpgsql volatile as $$
declare
  v_now bigint := public.domino_now_ms();
  v_guard int := 0; v_turn int; v_seat jsonb; v_pick jsonb; v_ends int[];
  v_invites jsonb; v_queue jsonb;
begin
  select coalesce(jsonb_agg(i), '[]'::jsonb) into v_invites
  from jsonb_array_elements(coalesce(p_state->'invites','[]'::jsonb)) i
  where (i->>'expiresAt')::bigint > v_now;
  p_state := jsonb_set(p_state, '{invites}', v_invites);
  select coalesce(jsonb_agg(q), '[]'::jsonb) into v_queue
  from jsonb_array_elements(coalesce(p_state->'queue','[]'::jsonb)) q
  where coalesce((q->>'lastSeen')::bigint, 0) > v_now - 600000;
  p_state := jsonb_set(p_state, '{queue}', v_queue);

  while (p_state->>'status') = 'playing' and v_guard < 40 loop
    v_guard := v_guard + 1;
    v_turn := (p_state->>'turnSeat')::int;
    v_seat := p_state->'seats'->v_turn;
    v_ends := public.domino_ends(p_state);
    if coalesce((v_seat->>'bot')::boolean, false)
       or coalesce((v_seat->>'botControlled')::boolean, false) then
      exit when v_now < coalesce((p_state->>'nextBotAt')::bigint, 0);
      if jsonb_array_length(coalesce(p_state->'chain','[]'::jsonb)) = 0
         and (p_state->'forcedTile') is not null
         and (p_state->'forcedTile') <> 'null'::jsonb then
        v_pick := jsonb_build_object(
          'tile', p_state->'forcedTile', 'side', 'left');
      else
        v_pick := public.domino_bot_pick(p_state->'hands'->v_turn, v_ends);
      end if;
      if v_pick is null then
        p_state := public.domino_apply_move(
          p_state, v_turn, null, null, '', 'bot');
      else
        p_state := public.domino_apply_move(
          p_state, v_turn, v_pick->'tile', v_pick->>'side', '', 'bot');
      end if;
    elsif v_now > coalesce((p_state->>'turnEndsAt')::bigint, 0) then
      -- Timeout de 30 s: o servidor joga/passa pela pessoa; se ela
      -- sumiu (sem sinal há +35 s), o bot assume a cadeira até ela
      -- voltar (janela de reconexão de 3 min antes de a fila herdar).
      if coalesce((v_seat->>'lastSeen')::bigint, 0) < v_now - 35000 then
        p_state := jsonb_set(p_state, array['seats', v_turn::text, 'botControlled'], 'true');
        if (v_seat->'leftAt') is null or (v_seat->'leftAt') = 'null'::jsonb then
          p_state := jsonb_set(p_state, array['seats', v_turn::text, 'leftAt'],
            to_jsonb(v_now));
        end if;
      end if;
      if jsonb_array_length(coalesce(p_state->'chain','[]'::jsonb)) = 0
         and (p_state->'forcedTile') is not null
         and (p_state->'forcedTile') <> 'null'::jsonb then
        v_pick := jsonb_build_object(
          'tile', p_state->'forcedTile', 'side', 'left');
      else
        v_pick := public.domino_bot_pick(p_state->'hands'->v_turn, v_ends);
      end if;
      if v_pick is null then
        p_state := public.domino_apply_move(
          p_state, v_turn, null, null, ' por tempo esgotado', 'timeout');
      else
        p_state := public.domino_apply_move(
          p_state, v_turn, v_pick->'tile', v_pick->>'side',
          ' por tempo esgotado', 'timeout');
      end if;
    else
      exit;
    end if;
    v_now := public.domino_now_ms();
  end loop;
  return p_state;
end;
$$;

revoke all on function public.domino_advance(jsonb) from public, anon, authenticated;

commit;
