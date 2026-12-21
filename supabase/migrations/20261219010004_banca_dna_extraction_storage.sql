-- Base de proveniencia e persistencia; nao cria bucket nem inicia workers.
-- Aplicar somente apos revisao e testes em homologacao.
create table public.banca_dna_documentos (
  id uuid primary key default gen_random_uuid(),
  prova_id uuid not null references public.banca_provas_historicas(id) on delete restrict,
  tipo text not null check (tipo in ('prova', 'gabarito')),
  nome_original text not null check (length(trim(nome_original)) between 1 and 255),
  caminho_privado text not null unique check (length(trim(caminho_privado)) between 1 and 1000),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  tamanho_bytes integer not null check (tamanho_bytes between 8 and 20971520),
  enviado_por uuid references auth.users(id) on delete set null,
  enviado_em timestamptz not null default clock_timestamp()
);

create table public.banca_dna_lotes_extracao (
  tarefa_id uuid not null references public.banca_dna_tarefas(id) on delete restrict,
  execucao_id uuid not null,
  documento_id uuid not null references public.banca_dna_documentos(id) on delete restrict,
  pagina_inicial integer not null check (pagina_inicial between 1 and 1000),
  pagina_final integer not null check (pagina_final between pagina_inicial and least(pagina_inicial + 4, 1000)),
  total_paginas integer not null check (total_paginas between pagina_final and 1000),
  modelo text not null check (length(trim(modelo)) between 1 and 1000),
  versao_prompt text not null check (versao_prompt = 'banca-extracao-v1'),
  resultado jsonb not null check (jsonb_typeof(resultado) = 'object'),
  criado_em timestamptz not null default clock_timestamp(),
  primary key (tarefa_id, execucao_id, pagina_inicial)
);

create table public.banca_dna_extracoes_concluidas (
  tarefa_id uuid primary key references public.banca_dna_tarefas(id) on delete restrict,
  execucao_id uuid not null,
  documento_id uuid not null references public.banca_dna_documentos(id) on delete restrict,
  total_paginas integer not null,
  questoes_inseridas integer not null,
  concluido_em timestamptz not null default clock_timestamp()
);

alter table public.banca_dna_documentos enable row level security;
alter table public.banca_dna_lotes_extracao enable row level security;
alter table public.banca_dna_extracoes_concluidas enable row level security;
revoke all on public.banca_dna_documentos, public.banca_dna_lotes_extracao, public.banca_dna_extracoes_concluidas from public, anon, authenticated;
grant select, insert on public.banca_dna_documentos to service_role;
grant select on public.banca_dna_lotes_extracao, public.banca_dna_extracoes_concluidas to service_role;

create function public.banca_dna_exigir_extracao_concluida()
returns trigger language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if new.operacao = 'extrair_prova' and new.status = 'completed' and old.status <> 'completed'
      and not exists (select 1 from public.banca_dna_extracoes_concluidas c
        where c.tarefa_id = old.id and c.execucao_id = old.execucao_id) then
    raise exception 'Extracao deve ser persistida antes da conclusao' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger banca_dna_tarefa_exige_extracao before update on public.banca_dna_tarefas
  for each row execute function public.banca_dna_exigir_extracao_concluida();

create function public.banca_dna_gravar_lote_prova(
  p_tarefa uuid, p_execucao uuid, p_documento uuid, p_sha256 text,
  p_inicio integer, p_fim integer, p_total integer, p_modelo text, p_resultado jsonb
) returns void language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_tarefa public.banca_dna_tarefas%rowtype;
  v_existente public.banca_dna_lotes_extracao%rowtype;
  v_item jsonb;
begin
  select * into v_tarefa from public.banca_dna_tarefas where id = p_tarefa for update;
  if not found or v_tarefa.operacao <> 'extrair_prova' or v_tarefa.status <> 'processing'
      or v_tarefa.execucao_id is distinct from p_execucao or v_tarefa.lease_ate <= clock_timestamp() then
    raise exception 'Reserva invalida ou expirada' using errcode = '55000';
  end if;
  if not exists (select 1 from public.banca_dna_documentos d where d.id = p_documento
      and d.prova_id = v_tarefa.prova_id and d.tipo = 'prova' and d.sha256 = p_sha256) then
    raise exception 'Documento ou hash divergente' using errcode = '22023';
  end if;
  if p_inicio is null or p_fim is null or p_total is null or p_inicio < 1 or p_fim < p_inicio
      or p_fim > least(p_inicio + 4, 1000) or p_total < p_fim or p_total > 1000
      or nullif(trim(p_modelo), '') is null or length(p_modelo) > 1000
      or jsonb_typeof(p_resultado) is distinct from 'object'
      or jsonb_typeof(p_resultado->'questoes') is distinct from 'array'
      or jsonb_typeof(p_resultado->'gabaritos') is distinct from 'array' then
    raise exception 'Lote invalido' using errcode = '22023';
  end if;
  if jsonb_array_length(p_resultado->'questoes') > 100 or jsonb_array_length(p_resultado->'gabaritos') <> 0 then
    raise exception 'Lote invalido' using errcode = '22023';
  end if;
  for v_item in select value from jsonb_array_elements(p_resultado->'questoes') loop
    if jsonb_typeof(v_item) <> 'object' or coalesce(v_item->>'numero', '') !~ '^[1-9][0-9]{0,8}$'
        or coalesce(v_item->'origem'->>'pagina', '') !~ '^[1-9][0-9]{0,3}$'
        or (v_item->'origem'->>'pagina')::integer not between p_inicio and p_fim
        or jsonb_typeof(v_item->'alternativas') is distinct from 'object'
        or jsonb_typeof(v_item->'incertezas') is distinct from 'array' then
      raise exception 'Questao invalida no lote' using errcode = '22023';
    end if;
  end loop;
  select * into v_existente from public.banca_dna_lotes_extracao
    where tarefa_id = p_tarefa and execucao_id = p_execucao and pagina_inicial = p_inicio;
  if found then
    if (v_existente.documento_id, v_existente.pagina_final, v_existente.total_paginas, v_existente.modelo, v_existente.resultado)
        is distinct from (p_documento, p_fim, p_total, p_modelo, p_resultado) then
      raise exception 'Lote ja existe com conteudo diferente' using errcode = '23505';
    end if;
    return;
  end if;
  if exists (select 1 from public.banca_dna_lotes_extracao l where l.tarefa_id = p_tarefa
      and l.execucao_id = p_execucao and (l.documento_id <> p_documento or l.total_paginas <> p_total
      or (l.pagina_inicial <= p_fim and l.pagina_final >= p_inicio))) then
    raise exception 'Lotes inconsistentes ou sobrepostos' using errcode = '22023';
  end if;
  insert into public.banca_dna_lotes_extracao (tarefa_id, execucao_id, documento_id, pagina_inicial, pagina_final, total_paginas, modelo, versao_prompt, resultado)
    values (p_tarefa, p_execucao, p_documento, p_inicio, p_fim, p_total, trim(p_modelo), 'banca-extracao-v1', p_resultado);
end;
$$;

create function public.banca_dna_concluir_prova(p_tarefa uuid, p_execucao uuid)
returns integer language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_tarefa public.banca_dna_tarefas%rowtype;
  v_lote public.banca_dna_lotes_extracao%rowtype;
  v_proxima integer := 1;
  v_count integer := 0;
  v_n integer;
  v_item jsonb;
  v_documento uuid;
  v_total integer;
begin
  select * into v_tarefa from public.banca_dna_tarefas where id = p_tarefa for update;
  if not found then raise exception 'Tarefa nao encontrada' using errcode = 'P0002'; end if;
  if v_tarefa.status = 'completed' then
    select questoes_inseridas into v_count from public.banca_dna_extracoes_concluidas
      where tarefa_id = p_tarefa and execucao_id = p_execucao;
    if found then return v_count; end if;
  end if;
  if v_tarefa.operacao <> 'extrair_prova' or v_tarefa.status <> 'processing'
      or v_tarefa.execucao_id is distinct from p_execucao or v_tarefa.lease_ate <= clock_timestamp() then
    raise exception 'Reserva invalida ou expirada' using errcode = '55000';
  end if;
  for v_lote in select * from public.banca_dna_lotes_extracao
      where tarefa_id = p_tarefa and execucao_id = p_execucao order by pagina_inicial loop
    if v_lote.pagina_inicial <> v_proxima then
      raise exception 'Faltam paginas' using errcode = '22023';
    end if;
    v_proxima := v_lote.pagina_final + 1;
    v_documento := v_lote.documento_id;
    v_total := v_lote.total_paginas;
    for v_item in select value from jsonb_array_elements(v_lote.resultado->'questoes') loop
      if nullif(trim(v_item->>'enunciado'), '') is not null then
        insert into public.banca_questoes_historicas
          (prova_historica_id, numero_questao, disciplina, assunto, enunciado, alternativas, pagina, revisada)
        values (v_tarefa.prova_id, (v_item->>'numero')::integer, nullif(trim(v_item->>'disciplina'), ''),
          nullif(trim(v_item->>'assunto'), ''), trim(v_item->>'enunciado'), v_item->'alternativas',
          (v_item->'origem'->>'pagina')::integer, false)
        on conflict (prova_historica_id, numero_questao) do nothing;
        get diagnostics v_n = row_count;
        v_count := v_count + v_n;
      end if;
    end loop;
  end loop;
  if v_total is null or v_proxima <> v_total + 1 then raise exception 'Faltam paginas' using errcode = '22023'; end if;
  if not exists (
    select 1 from public.banca_dna_lotes_extracao l
    where l.tarefa_id = p_tarefa and l.execucao_id = p_execucao and jsonb_array_length(l.resultado->'questoes') > 0
  ) then raise exception 'Nenhuma questao extraida; revisao necessaria' using errcode = '22023'; end if;
  if exists (
    select 1 from public.banca_dna_lotes_extracao l
    cross join lateral jsonb_array_elements(l.resultado->'questoes') q
    where l.tarefa_id = p_tarefa and l.execucao_id = p_execucao
    group by q->>'numero' having count(*) > 1
  ) then raise exception 'Numero de questao duplicado' using errcode = '22023'; end if;
  insert into public.banca_dna_extracoes_concluidas (tarefa_id, execucao_id, documento_id, total_paginas, questoes_inseridas)
    values (p_tarefa, p_execucao, v_documento, v_total, v_count);
  perform public.banca_dna_finalizar_tarefa(p_tarefa, p_execucao, null);
  return v_count;
end;
$$;

revoke all on function public.banca_dna_gravar_lote_prova(uuid,uuid,uuid,text,integer,integer,integer,text,jsonb) from public, anon, authenticated;
revoke all on function public.banca_dna_concluir_prova(uuid,uuid) from public, anon, authenticated;
revoke all on function public.banca_dna_exigir_extracao_concluida() from public, anon, authenticated;
grant execute on function public.banca_dna_gravar_lote_prova(uuid,uuid,uuid,text,integer,integer,integer,text,jsonb) to service_role;
grant execute on function public.banca_dna_concluir_prova(uuid,uuid) to service_role;
notify pgrst, 'reload schema';
