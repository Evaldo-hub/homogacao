-- Revisar e testar em homologacao antes de aplicar. Nao altera as politicas RLS.
create unique index uq_banca_perfil_escopo_versao on public.banca_perfis
  (lower(trim(banca)), coalesce(lower(trim(disciplina)), ''), coalesce(lower(trim(area_cargo)), ''), versao);

create or replace function public.banca_dna_immutable_profile()
returns trigger language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if (new.banca, new.disciplina, new.area_cargo, new.periodo_inicio, new.periodo_fim,
      new.versao, new.perfil, new.quantidade_questoes, new.created_at)
     is distinct from
     (old.banca, old.disciplina, old.area_cargo, old.periodo_inicio, old.periodo_fim,
      old.versao, old.perfil, old.quantidade_questoes, old.created_at) then
    raise exception 'O conteudo de um perfil existente e imutavel' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger banca_dna_immutable before update on public.banca_perfis
  for each row execute function public.banca_dna_immutable_profile();

create or replace function public.banca_dna_salvar_candidato(p_administrador uuid, p_perfil jsonb)
returns uuid language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_banca text := trim(p_perfil->>'banca');
  v_disciplina text := trim(p_perfil->'por_disciplina'->0->>'nome');
  v_area text := trim(p_perfil->'por_area_profissional'->0->>'nome');
  v_version integer;
  v_id uuid;
begin
  if not exists (select 1 from public.administradores where usuario_id = p_administrador) then
    raise exception 'Acesso administrativo necessario' using errcode = '42501';
  end if;
  if p_perfil->>'status' is distinct from 'pending_review'
     or p_perfil->>'versao_algoritmo' is distinct from 'banca-dna-estatistico-v1'
     or nullif(v_banca, '') is null or nullif(v_disciplina, '') is null or nullif(v_area, '') is null
     or jsonb_typeof(p_perfil->'por_disciplina') is distinct from 'array'
     or jsonb_typeof(p_perfil->'por_area_profissional') is distinct from 'array'
     or jsonb_array_length(p_perfil->'por_disciplina') <> 1
     or jsonb_array_length(p_perfil->'por_area_profissional') <> 1
     or jsonb_typeof(p_perfil->'proveniencia'->'registros') is distinct from 'array'
     or coalesce((p_perfil->>'quantidade_questoes')::integer, 0) < 1
     or jsonb_array_length(p_perfil->'proveniencia'->'registros') <> coalesce((p_perfil->>'quantidade_questoes')::integer, 0)
     or p_perfil->>'periodo_inicio' is null or p_perfil->>'periodo_fim' is null then
    raise exception 'Candidato invalido' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(jsonb_build_array(lower(v_banca), lower(v_disciplina), lower(v_area))::text, 0));
  select coalesce(max(versao), 0) + 1 into v_version from public.banca_perfis
    where lower(trim(banca)) = lower(v_banca)
      and coalesce(lower(trim(disciplina)), '') = lower(v_disciplina)
      and coalesce(lower(trim(area_cargo)), '') = lower(v_area);
  insert into public.banca_perfis (banca, disciplina, area_cargo, periodo_inicio, periodo_fim, versao, perfil, quantidade_questoes, status)
  values (v_banca, v_disciplina, v_area, (p_perfil->>'periodo_inicio')::integer, (p_perfil->>'periodo_fim')::integer,
    v_version, p_perfil, (p_perfil->>'quantidade_questoes')::integer, 'pending_review')
  returning id into v_id;
  insert into public.banca_perfil_auditoria (perfil_id, status_anterior, status_novo, administrador_id)
    values (v_id, null, 'pending_review', p_administrador);
  return v_id;
end;
$$;

create or replace function public.banca_dna_revisar(p_administrador uuid, p_id uuid, p_decisao text, p_justificativa text)
returns void language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_perfil public.banca_perfis%rowtype;
  v_anterior public.banca_perfis%rowtype;
begin
  if not exists (select 1 from public.administradores where usuario_id = p_administrador) then
    raise exception 'Acesso administrativo necessario' using errcode = '42501';
  end if;
  if p_decisao not in ('approved', 'rejected') or p_decisao is null
     or length(coalesce(trim(p_justificativa), '')) > 2000
     or (p_decisao = 'rejected' and nullif(trim(p_justificativa), '') is null) then
    raise exception 'Decisao ou justificativa invalida' using errcode = '22023';
  end if;
  select * into v_perfil from public.banca_perfis where id = p_id;
  if not found then raise exception 'Perfil nao encontrado' using errcode = 'P0002'; end if;
  perform pg_advisory_xact_lock(hashtextextended(jsonb_build_array(lower(trim(v_perfil.banca)), coalesce(lower(trim(v_perfil.disciplina)), ''), coalesce(lower(trim(v_perfil.area_cargo)), ''))::text, 0));
  select * into v_perfil from public.banca_perfis where id = p_id for update;
  if v_perfil.status <> 'pending_review' then
    raise exception 'Perfil nao esta pendente' using errcode = '23514';
  end if;
  if p_decisao = 'approved' then
    if v_perfil.perfil->>'versao_algoritmo' is distinct from 'banca-dna-estatistico-v1'
       or v_perfil.perfil->>'status' is distinct from 'pending_review'
       or v_perfil.quantidade_questoes < 1
       or jsonb_typeof(v_perfil.perfil->'proveniencia'->'registros') is distinct from 'array'
       or jsonb_array_length(v_perfil.perfil->'proveniencia'->'registros') <> v_perfil.quantidade_questoes then
      raise exception 'Perfil invalido' using errcode = '23514';
    end if;
    select * into v_anterior from public.banca_perfis
      where lower(trim(banca)) = lower(trim(v_perfil.banca))
        and coalesce(lower(trim(disciplina)), '') = coalesce(lower(trim(v_perfil.disciplina)), '')
        and coalesce(lower(trim(area_cargo)), '') = coalesce(lower(trim(v_perfil.area_cargo)), '')
        and status = 'approved' for update;
    if found then
      if v_anterior.versao >= v_perfil.versao then
        raise exception 'Versao mais recente ja aprovada' using errcode = '23514';
      end if;
      update public.banca_perfis set status = 'rejected', aprovado_por = null, aprovado_em = null, updated_at = now()
        where id = v_anterior.id;
      insert into public.banca_perfil_auditoria (perfil_id, status_anterior, status_novo, administrador_id, justificativa)
        values (v_anterior.id, 'approved', 'rejected', p_administrador, 'Substituido pela versao ' || v_perfil.versao);
    end if;
  end if;
  update public.banca_perfis set status = p_decisao,
    aprovado_por = case when p_decisao = 'approved' then p_administrador else null end,
    aprovado_em = case when p_decisao = 'approved' then now() else null end, updated_at = now()
    where id = p_id;
  insert into public.banca_perfil_auditoria (perfil_id, status_anterior, status_novo, administrador_id, justificativa)
    values (p_id, 'pending_review', p_decisao, p_administrador, nullif(trim(p_justificativa), ''));
end;
$$;

revoke all on function public.banca_dna_immutable_profile() from public, anon, authenticated;
revoke all on function public.banca_dna_salvar_candidato(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.banca_dna_revisar(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.banca_dna_salvar_candidato(uuid, jsonb) to service_role;
grant execute on function public.banca_dna_revisar(uuid, uuid, text, text) to service_role;
notify pgrst, 'reload schema';
