-- Somente banco descartavel com as migracoes 20261219010001 a 20261219010005.
begin;
insert into auth.users (id) values ('11111111-1111-4111-8111-111111111111');
insert into public.administradores (usuario_id) values ('11111111-1111-4111-8111-111111111111');
insert into public.banca_provas_historicas (id,banca,prova_arquivo_path)
 values ('22222222-2222-4222-8222-222222222222','Banca teste','origem.pdf');
do $test$
declare
  admin_id constant uuid := '11111111-1111-4111-8111-111111111111';
  exam_id constant uuid := '22222222-2222-4222-8222-222222222222';
  answer_id uuid;
  exam_job public.banca_dna_tarefas%rowtype;
  renewed timestamptz;
begin
  if has_function_privilege('authenticated','public.banca_dna_renovar_lease(uuid,uuid)','execute')
      or has_function_privilege('anon','public.banca_dna_reservar_tarefa(text)','execute') then
    raise exception 'Permissao indevida';
  end if;
  answer_id := public.banca_dna_enfileirar(admin_id,exam_id,'extrair_gabarito');
  perform public.banca_dna_enfileirar(admin_id,exam_id,'extrair_prova');
  exam_job := public.banca_dna_reservar_tarefa('extrair_prova');
  if exam_job.operacao <> 'extrair_prova' or
      (select status from public.banca_dna_tarefas where id=answer_id) <> 'pending' then
    raise exception 'Reserva sem filtro';
  end if;
  update public.banca_dna_tarefas set lease_ate = clock_timestamp() + interval '1 minute' where id=exam_job.id;
  renewed := public.banca_dna_renovar_lease(exam_job.id,exam_job.execucao_id);
  if renewed < clock_timestamp() + interval '9 minutes' then raise exception 'Lease nao renovado'; end if;
  begin
    perform public.banca_dna_renovar_lease(exam_job.id,gen_random_uuid());
    raise exception 'Token incorreto aceito';
  exception when object_not_in_prerequisite_state then null; end;
  update public.banca_dna_tarefas set lease_ate = clock_timestamp() - interval '1 second' where id=exam_job.id;
  begin
    perform public.banca_dna_renovar_lease(exam_job.id,exam_job.execucao_id);
    raise exception 'Lease expirado renovado';
  exception when object_not_in_prerequisite_state then null; end;
  perform public.banca_dna_recuperar_tarefas();
  exam_job := public.banca_dna_reservar_tarefa('extrair_prova');
  if exam_job.tentativas <> 2 then raise exception 'Tentativa nao contabilizada'; end if;
end;
$test$;
rollback;
