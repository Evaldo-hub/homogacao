-- O bucket deve ser criado separadamente pela API oficial do Storage.
-- Mesmo politicas permissivas preexistentes nao devem abrir este bucket ao cliente.
create policy banca_dna_historicos_server_only on storage.objects as restrictive
  for all to anon, authenticated
  using (bucket_id <> 'banca-dna-historicos')
  with check (bucket_id <> 'banca-dna-historicos');

create table public.banca_dna_importacoes (
  id uuid primary key,
  administrador_id uuid not null references auth.users(id) on delete restrict,
  dados jsonb not null,
  prova_id uuid unique references public.banca_provas_historicas(id) on delete restrict,
  tarefa_id uuid unique references public.banca_dna_tarefas(id) on delete restrict,
  criado_em timestamptz not null default clock_timestamp(),
  concluido_em timestamptz,
  check ((prova_id is null and tarefa_id is null and concluido_em is null)
      or (prova_id is not null and tarefa_id is not null and concluido_em is not null))
);
create unique index banca_dna_importacao_documentos_unicos on public.banca_dna_importacoes
  ((dados->'prova'->>'sha256'), (dados->'gabarito'->>'sha256'));
alter table public.banca_dna_importacoes enable row level security;
revoke all on public.banca_dna_importacoes from public, anon, authenticated;
grant select on public.banca_dna_importacoes to service_role;

create function public.banca_dna_preparar_importacao(p_admin uuid, p_id uuid, p_dados jsonb)
returns void language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare v_existing public.banca_dna_importacoes%rowtype;
begin
  if not exists (select 1 from public.administradores where usuario_id = p_admin) then
    raise exception 'Acesso administrativo necessario' using errcode = '42501';
  end if;
  if p_id is null or jsonb_typeof(p_dados) is distinct from 'object'
      or coalesce(p_dados->'prova'->>'sha256','') !~ '^[0-9a-f]{64}$'
      or coalesce(p_dados->'gabarito'->>'sha256','') !~ '^[0-9a-f]{64}$' then
    raise exception 'Dados invalidos' using errcode = '22023';
  end if;
  insert into public.banca_dna_importacoes(id, administrador_id, dados)
    values (p_id, p_admin, p_dados) on conflict (id) do nothing;
  select * into v_existing from public.banca_dna_importacoes where id = p_id;
  if v_existing.administrador_id is distinct from p_admin or v_existing.dados is distinct from p_dados then
    raise exception 'Identificador ja usado com dados diferentes' using errcode = '23505';
  end if;
end;
$$;

create function public.banca_dna_concluir_importacao(p_admin uuid, p_id uuid)
returns uuid language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_import public.banca_dna_importacoes%rowtype;
  v_prova uuid;
  v_tarefa uuid;
  v_tipo text;
  v_doc jsonb;
  v_caminho text;
begin
  if not exists (select 1 from public.administradores where usuario_id = p_admin) then
    raise exception 'Acesso administrativo necessario' using errcode = '42501';
  end if;
  select * into v_import from public.banca_dna_importacoes where id = p_id for update;
  if not found or v_import.administrador_id <> p_admin then
    raise exception 'Importacao nao encontrada' using errcode = 'P0002';
  end if;
  if v_import.prova_id is not null then return v_import.prova_id; end if;
  insert into public.banca_provas_historicas
    (banca, orgao, concurso_nome, ano, cargo, disciplina, prova_arquivo_path, gabarito_arquivo_path, criado_por)
    values (v_import.dados->>'banca', v_import.dados->>'instituicao', v_import.dados->>'concurso',
      (v_import.dados->>'ano')::integer, v_import.dados->>'cargo', v_import.dados->>'disciplina',
      p_id::text || '/prova.pdf', p_id::text || '/gabarito.pdf', p_admin)
    returning id into v_prova;
  foreach v_tipo in array array['prova','gabarito'] loop
    v_doc := v_import.dados->v_tipo;
    v_caminho := p_id::text || '/' || v_tipo || '.pdf';
    insert into public.banca_dna_documentos(prova_id,tipo,nome_original,caminho_privado,sha256,tamanho_bytes,enviado_por)
      values (v_prova,v_tipo,v_doc->>'nome',v_caminho,v_doc->>'sha256',(v_doc->>'tamanho')::integer,p_admin);
  end loop;
  v_tarefa := public.banca_dna_enfileirar(p_admin, v_prova, 'extrair_prova');
  update public.banca_dna_importacoes set prova_id=v_prova, tarefa_id=v_tarefa, concluido_em=clock_timestamp()
    where id=p_id;
  return v_prova;
end;
$$;

create function public.banca_dna_solicitar_extracao(p_admin uuid, p_prova uuid)
returns uuid language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if not exists (select 1 from public.administradores where usuario_id = p_admin) then
    raise exception 'Acesso administrativo necessario' using errcode = '42501';
  end if;
  if (select count(*) from public.banca_dna_documentos where prova_id = p_prova and tipo = 'prova') <> 1
      or (select count(*) from public.banca_dna_documentos where prova_id = p_prova and tipo = 'gabarito') <> 1 then
    raise exception 'Documentos obrigatorios ausentes' using errcode = '22023';
  end if;
  return public.banca_dna_enfileirar(p_admin, p_prova, 'extrair_prova');
end;
$$;

revoke all on function public.banca_dna_preparar_importacao(uuid,uuid,jsonb) from public, anon, authenticated;
revoke all on function public.banca_dna_concluir_importacao(uuid,uuid) from public, anon, authenticated;
revoke all on function public.banca_dna_solicitar_extracao(uuid,uuid) from public, anon, authenticated;
grant execute on function public.banca_dna_preparar_importacao(uuid,uuid,jsonb) to service_role;
grant execute on function public.banca_dna_concluir_importacao(uuid,uuid) to service_role;
grant execute on function public.banca_dna_solicitar_extracao(uuid,uuid) to service_role;
notify pgrst, 'reload schema';
