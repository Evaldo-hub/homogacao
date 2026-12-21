-- A mesma fila pode ser consumida por workers com capacidades diferentes.
create function public.banca_dna_reservar_tarefa(p_operacao text)
returns public.banca_dna_tarefas language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_tarefa public.banca_dna_tarefas%rowtype;
begin
  if p_operacao is not null and p_operacao not in ('extrair_prova', 'extrair_gabarito', 'analisar') then
    raise exception 'Operacao invalida' using errcode = '22023';
  end if;
  select * into v_tarefa from public.banca_dna_tarefas
    where status = 'pending' and tentativas < 3 and (p_operacao is null or operacao = p_operacao)
    order by criado_em, id for update skip locked limit 1;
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

create or replace function public.banca_dna_reservar_tarefa()
returns public.banca_dna_tarefas language sql security definer set search_path = pg_catalog, pg_temp as $$
  select public.banca_dna_reservar_tarefa(null::text);
$$;

revoke all on function public.banca_dna_reservar_tarefa(text) from public, anon, authenticated;
grant execute on function public.banca_dna_reservar_tarefa(text) to service_role;

-- Somente a execucao que ainda detem a reserva pode renovar o lease.
create function public.banca_dna_renovar_lease(p_id uuid, p_execucao uuid)
returns timestamptz language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_lease timestamptz;
begin
  update public.banca_dna_tarefas
    set lease_ate = clock_timestamp() + interval '10 minutes'
    where id = p_id and status = 'processing' and execucao_id = p_execucao
      and lease_ate > clock_timestamp()
    returning lease_ate into v_lease;
  if not found then
    raise exception 'Reserva invalida ou expirada' using errcode = '55000';
  end if;
  return v_lease;
end;
$$;
revoke all on function public.banca_dna_renovar_lease(uuid,uuid) from public, anon, authenticated;
grant execute on function public.banca_dna_renovar_lease(uuid,uuid) to service_role;
notify pgrst, 'reload schema';
