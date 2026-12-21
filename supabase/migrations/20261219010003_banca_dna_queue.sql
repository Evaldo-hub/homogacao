-- Infraestrutura da fila; nenhum worker e iniciado por esta migracao.
create table public.banca_dna_tarefas (
  id uuid primary key default gen_random_uuid(),
  prova_id uuid not null references public.banca_provas_historicas(id) on delete restrict,
  operacao text not null check (operacao in ('extrair_prova', 'extrair_gabarito', 'analisar')),
  status text not null default 'pending' check (status in ('pending', 'processing', 'completed', 'failed')),
  tentativas integer not null default 0 check (tentativas between 0 and 3),
  solicitado_por uuid references auth.users(id) on delete set null,
  execucao_id uuid,
  lease_ate timestamptz,
  ultimo_erro text check (ultimo_erro is null or ultimo_erro ~ '^[A-Z0-9_]{1,100}$'),
  criado_em timestamptz not null default clock_timestamp(),
  iniciado_em timestamptz,
  concluido_em timestamptz,
  check ((status = 'processing') = (execucao_id is not null and lease_ate is not null)),
  check ((status in ('completed', 'failed')) = (concluido_em is not null))
);

create unique index banca_dna_tarefa_ativa on public.banca_dna_tarefas (prova_id, operacao)
  where status in ('pending', 'processing');
create index banca_dna_tarefas_pendentes on public.banca_dna_tarefas (criado_em, id) where status = 'pending';
create index banca_dna_tarefas_expiradas on public.banca_dna_tarefas (lease_ate) where status = 'processing';

create table public.banca_dna_tarefa_auditoria (
  id bigint generated always as identity primary key,
  tarefa_id uuid not null references public.banca_dna_tarefas(id) on delete restrict,
  status_anterior text,
  status_novo text not null,
  tentativa integer not null,
  execucao_id uuid,
  administrador_id uuid references auth.users(id) on delete set null,
  erro text,
  criado_em timestamptz not null default clock_timestamp()
);
alter table public.banca_dna_tarefas enable row level security;
alter table public.banca_dna_tarefa_auditoria enable row level security;
revoke all on public.banca_dna_tarefas, public.banca_dna_tarefa_auditoria from public, anon, authenticated;
revoke all on sequence public.banca_dna_tarefa_auditoria_id_seq from public, anon, authenticated;
grant select on public.banca_dna_tarefas, public.banca_dna_tarefa_auditoria to service_role;

create or replace function public.banca_dna_enfileirar(p_admin uuid, p_prova uuid, p_operacao text)
returns uuid language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_id uuid;
begin
  if not exists (select 1 from public.administradores where usuario_id = p_admin) then
    raise exception 'Acesso administrativo necessario' using errcode = '42501';
  end if;
  if p_operacao is null or p_operacao not in ('extrair_prova', 'extrair_gabarito', 'analisar') then
    raise exception 'Operacao invalida' using errcode = '22023';
  end if;
  if not exists (select 1 from public.banca_provas_historicas where id = p_prova) then
    raise exception 'Prova nao encontrada' using errcode = 'P0002';
  end if;
  -- O indice parcial garante que concorrentes convergem para uma unica tarefa ativa.
  insert into public.banca_dna_tarefas (prova_id, operacao, solicitado_por)
    values (p_prova, p_operacao, p_admin)
    on conflict (prova_id, operacao) where status in ('pending', 'processing') do nothing
    returning id into v_id;
  if v_id is null then
    select id into v_id from public.banca_dna_tarefas
      where prova_id = p_prova and operacao = p_operacao and status in ('pending', 'processing');
    if v_id is null then
      raise exception 'Tarefa mudou durante reserva; tente novamente' using errcode = '40001';
    end if;
  else
    insert into public.banca_dna_tarefa_auditoria (tarefa_id, status_novo, tentativa, administrador_id)
      values (v_id, 'pending', 0, p_admin);
  end if;
  return v_id;
end;
$$;

create or replace function public.banca_dna_recuperar_tarefas()
returns integer language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_tarefa public.banca_dna_tarefas%rowtype;
  v_status text;
  v_count integer := 0;
begin
  for v_tarefa in
    select * from public.banca_dna_tarefas where status = 'processing' and lease_ate <= clock_timestamp()
    order by lease_ate for update skip locked
  loop
    v_status := case when v_tarefa.tentativas >= 3 then 'failed' else 'pending' end;
    update public.banca_dna_tarefas set status = v_status, execucao_id = null, lease_ate = null,
      ultimo_erro = 'LEASE_EXPIRADA', concluido_em = case when v_status = 'failed' then clock_timestamp() else null end
      where id = v_tarefa.id;
    insert into public.banca_dna_tarefa_auditoria (tarefa_id, status_anterior, status_novo, tentativa, execucao_id, erro)
      values (v_tarefa.id, 'processing', v_status, v_tarefa.tentativas, v_tarefa.execucao_id, 'LEASE_EXPIRADA');
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

create or replace function public.banca_dna_reservar_tarefa()
returns public.banca_dna_tarefas language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_tarefa public.banca_dna_tarefas%rowtype;
begin
  select * into v_tarefa from public.banca_dna_tarefas
    where status = 'pending' and tentativas < 3 order by criado_em, id for update skip locked limit 1;
  if not found then return null; end if;
  update public.banca_dna_tarefas set status = 'processing', tentativas = tentativas + 1,
    execucao_id = gen_random_uuid(), lease_ate = clock_timestamp() + interval '10 minutes',
    iniciado_em = clock_timestamp(), concluido_em = null
    where id = v_tarefa.id returning * into v_tarefa;
  insert into public.banca_dna_tarefa_auditoria (tarefa_id, status_anterior, status_novo, tentativa, execucao_id)
    values (v_tarefa.id, 'pending', 'processing', v_tarefa.tentativas, v_tarefa.execucao_id);
  return v_tarefa;
end;
$$;

create or replace function public.banca_dna_finalizar_tarefa(p_id uuid, p_execucao uuid, p_erro text)
returns text language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_tarefa public.banca_dna_tarefas%rowtype;
  v_status text;
begin
  if p_id is null or p_execucao is null or (p_erro is not null and p_erro !~ '^[A-Z0-9_]{1,100}$') then
    raise exception 'Parametros invalidos' using errcode = '22023';
  end if;
  select * into v_tarefa from public.banca_dna_tarefas where id = p_id for update;
  if not found or v_tarefa.status <> 'processing' or v_tarefa.execucao_id <> p_execucao
      or v_tarefa.lease_ate <= clock_timestamp() then
    raise exception 'Reserva invalida ou expirada' using errcode = '55000';
  end if;
  v_status := case when p_erro is null then 'completed' when v_tarefa.tentativas >= 3 then 'failed' else 'pending' end;
  update public.banca_dna_tarefas set status = v_status, execucao_id = null, lease_ate = null,
    ultimo_erro = p_erro, concluido_em = case when v_status in ('completed', 'failed') then clock_timestamp() else null end
    where id = p_id;
  insert into public.banca_dna_tarefa_auditoria (tarefa_id, status_anterior, status_novo, tentativa, execucao_id, erro)
    values (p_id, 'processing', v_status, v_tarefa.tentativas, p_execucao, p_erro);
  return v_status;
end;
$$;

revoke all on function public.banca_dna_enfileirar(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.banca_dna_recuperar_tarefas() from public, anon, authenticated;
revoke all on function public.banca_dna_reservar_tarefa() from public, anon, authenticated;
revoke all on function public.banca_dna_finalizar_tarefa(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.banca_dna_enfileirar(uuid, uuid, text) to service_role;
grant execute on function public.banca_dna_recuperar_tarefas() to service_role;
grant execute on function public.banca_dna_reservar_tarefa() to service_role;
grant execute on function public.banca_dna_finalizar_tarefa(uuid, uuid, text) to service_role;
notify pgrst, 'reload schema';
