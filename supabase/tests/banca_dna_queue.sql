-- Somente banco descartavel com as migracoes 20261219010001 a 20261219010003.
begin;
insert into auth.users (id) values ('11111111-1111-4111-8111-111111111111');
insert into public.administradores (usuario_id) values ('11111111-1111-4111-8111-111111111111');
insert into public.banca_provas_historicas (id, banca, prova_arquivo_path)
  values ('22222222-2222-4222-8222-222222222222', 'Banca teste', 'teste.pdf');

do $test$
declare
  v_admin constant uuid := '11111111-1111-4111-8111-111111111111';
  v_prova constant uuid := '22222222-2222-4222-8222-222222222222';
  v_id uuid;
  v_token uuid;
  v_job public.banca_dna_tarefas%rowtype;
begin
  if has_function_privilege('authenticated', 'public.banca_dna_enfileirar(uuid,uuid,text)', 'execute')
     or has_function_privilege('anon', 'public.banca_dna_reservar_tarefa()', 'execute') then
    raise exception 'Acesso a RPC indevido';
  end if;
  begin
    perform public.banca_dna_enfileirar(v_prova, v_prova, 'extrair_prova');
    raise exception 'Nao administrador foi autorizado';
  exception when insufficient_privilege then null; end;
  begin
    perform public.banca_dna_enfileirar(v_admin, v_prova, 'invalida');
    raise exception 'Operacao invalida aceita';
  exception when invalid_parameter_value then null; end;
  v_id := public.banca_dna_enfileirar(v_admin, v_prova, 'extrair_prova');
  if v_id <> public.banca_dna_enfileirar(v_admin, v_prova, 'extrair_prova') then
    raise exception 'Enfileiramento nao idempotente';
  end if;
  v_job := public.banca_dna_reservar_tarefa();
  if v_job.id <> v_id or v_job.tentativas <> 1 or v_job.execucao_id is null then
    raise exception 'Reserva invalida';
  end if;
  v_token := v_job.execucao_id;
  begin
    perform public.banca_dna_finalizar_tarefa(v_id, gen_random_uuid(), null);
    raise exception 'Token incorreto aceito';
  exception when object_not_in_prerequisite_state then null; end;
  begin
    perform public.banca_dna_finalizar_tarefa(v_id, v_token, 'segredo possivel');
    raise exception 'Erro nao sanitizado aceito';
  exception when invalid_parameter_value then null; end;
  if public.banca_dna_finalizar_tarefa(v_id, v_token, 'TEMPORARIO') <> 'pending' then
    raise exception 'Falha nao reagendada';
  end if;
  v_job := public.banca_dna_reservar_tarefa();
  if v_job.tentativas <> 2 or v_job.execucao_id = v_token then
    raise exception 'Token ou contagem incorretos';
  end if;
  v_token := v_job.execucao_id;
  update public.banca_dna_tarefas set lease_ate = clock_timestamp() - interval '1 second' where id = v_id;
  begin
    perform public.banca_dna_finalizar_tarefa(v_id, v_token, null);
    raise exception 'Reserva expirada aceita';
  exception when object_not_in_prerequisite_state then null; end;
  if public.banca_dna_recuperar_tarefas() <> 1 then raise exception 'Recuperacao falhou'; end if;
  v_job := public.banca_dna_reservar_tarefa();
  if v_job.tentativas <> 3 then raise exception 'Terceira tentativa incorreta'; end if;
  if public.banca_dna_finalizar_tarefa(v_id, v_job.execucao_id, 'FALHA_FINAL') <> 'failed' then
    raise exception 'Limite de tentativas nao aplicado';
  end if;
  if (select count(*) from public.banca_dna_tarefa_auditoria where tarefa_id = v_id) <> 7 then
    raise exception 'Historico incompleto';
  end if;
  if v_id = public.banca_dna_enfileirar(v_admin, v_prova, 'extrair_prova') then
    raise exception 'Reprocessamento nao preserva tarefa anterior';
  end if;
  v_job := public.banca_dna_reservar_tarefa();
  if public.banca_dna_finalizar_tarefa(v_job.id, v_job.execucao_id, null) <> 'completed' then
    raise exception 'Conclusao falhou';
  end if;
  v_id := public.banca_dna_enfileirar(v_admin, v_prova, 'analisar');
  for i in 1..3 loop
    v_job := public.banca_dna_reservar_tarefa();
    update public.banca_dna_tarefas set lease_ate = clock_timestamp() - interval '1 second' where id = v_id;
    if public.banca_dna_recuperar_tarefas() <> 1 then raise exception 'Recuperacao nao contabilizada'; end if;
  end loop;
  if (select status from public.banca_dna_tarefas where id = v_id) <> 'failed'
     or (select concluido_em from public.banca_dna_tarefas where id = v_id) is null then
    raise exception 'Recuperacao final nao encerrou a tarefa';
  end if;
  if (public.banca_dna_reservar_tarefa()).id is not null then
    raise exception 'Tarefa esgotada foi reservada';
  end if;
end;
$test$;
rollback;
