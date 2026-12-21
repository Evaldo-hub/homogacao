-- Somente banco descartavel com as migracoes 20261219010001 a 20261219010007.
begin;
insert into auth.users (id) values ('11111111-1111-4111-8111-111111111111');
insert into public.administradores (usuario_id) values ('11111111-1111-4111-8111-111111111111');
insert into public.banca_provas_historicas (id,banca,prova_arquivo_path)
 values ('22222222-2222-4222-8222-222222222222','Banca teste','origem.pdf');
insert into public.banca_dna_documentos (id,prova_id,tipo,nome_original,caminho_privado,sha256,tamanho_bytes,enviado_por)
 values ('33333333-3333-4333-8333-333333333333','22222222-2222-4222-8222-222222222222',
   'prova','origem.pdf','caminho-privado',repeat('a',64),100,'11111111-1111-4111-8111-111111111111');

do $test$
declare
  v_admin constant uuid := '11111111-1111-4111-8111-111111111111';
  v_prova constant uuid := '22222222-2222-4222-8222-222222222222';
  v_doc constant uuid := '33333333-3333-4333-8333-333333333333';
  v_tarefa uuid;
  v_job public.banca_dna_tarefas%rowtype;
  v_result jsonb := '{"questoes":[{"numero":1,"enunciado":"Pergunta?","alternativas":{"A":"A","B":"B","C":null,"D":null,"E":null},"disciplina":null,"assunto":null,"origem":{"pagina":1,"trecho":"Pergunta?"},"incertezas":[]}],"gabaritos":[]}'::jsonb;
  v_empty jsonb := '{"questoes":[],"gabaritos":[]}'::jsonb;
begin
  if has_function_privilege('authenticated','public.banca_dna_concluir_prova(uuid,uuid)','execute')
      or has_table_privilege('anon','public.banca_dna_documentos','select') then
    raise exception 'Permissao indevida';
  end if;
  v_tarefa := public.banca_dna_enfileirar(v_admin,v_prova,'extrair_prova');
  v_job := public.banca_dna_reservar_tarefa();
  begin
    perform public.banca_dna_finalizar_tarefa(v_tarefa,v_job.execucao_id,null);
    raise exception 'Conclusao sem persistencia aceita';
  exception when check_violation then null; end;
  begin
    perform public.banca_dna_gravar_lote_prova(v_tarefa,v_job.execucao_id,v_doc,repeat('b',64),1,1,2,'modelo',v_result);
    raise exception 'Hash divergente aceito';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.banca_dna_gravar_lote_prova(v_tarefa,gen_random_uuid(),v_doc,repeat('a',64),1,1,2,'modelo',v_result);
    raise exception 'Token divergente aceito';
  exception when object_not_in_prerequisite_state then null; end;
  perform public.banca_dna_gravar_lote_prova(v_tarefa,v_job.execucao_id,v_doc,repeat('a',64),1,1,2,'modelo',v_result);
  perform public.banca_dna_gravar_lote_prova(v_tarefa,v_job.execucao_id,v_doc,repeat('a',64),1,1,2,'modelo',v_result);
  if (select count(*) from public.banca_dna_lotes_extracao) <> 1 then raise exception 'Lote nao idempotente'; end if;
  begin
    perform public.banca_dna_concluir_prova(v_tarefa,v_job.execucao_id);
    raise exception 'Conclusao com paginas ausentes';
  exception when invalid_parameter_value then null; end;
  if exists (select 1 from public.banca_questoes_historicas) then raise exception 'Falha nao reverteu questoes'; end if;
  perform public.banca_dna_gravar_lote_prova(v_tarefa,v_job.execucao_id,v_doc,repeat('a',64),2,2,2,'modelo',v_empty);
  if public.banca_dna_concluir_prova(v_tarefa,v_job.execucao_id) <> 1
      or public.banca_dna_concluir_prova(v_tarefa,v_job.execucao_id) <> 1 then raise exception 'Conclusao incorreta'; end if;
  if not exists (select 1 from public.banca_questoes_historicas where enunciado='Pergunta?' and not revisada)
      or not exists (select 1 from public.banca_dna_tarefas where id=v_tarefa and status='completed')
      or not exists (select 1 from public.banca_dna_tarefa_auditoria where tarefa_id=v_tarefa and status_novo='completed') then
    raise exception 'Persistencia ou auditoria incorreta';
  end if;
  update public.banca_questoes_historicas set enunciado='Correcao humana', revisada=true where prova_historica_id=v_prova;
  v_tarefa := public.banca_dna_enfileirar(v_admin,v_prova,'extrair_prova');
  v_job := public.banca_dna_reservar_tarefa();
  perform public.banca_dna_gravar_lote_prova(v_tarefa,v_job.execucao_id,v_doc,repeat('a',64),1,1,1,'modelo',v_result);
  begin
    perform public.banca_dna_concluir_prova(v_tarefa,v_job.execucao_id);
    raise exception 'Reprocessamento sem insercoes aceito';
  exception when check_violation then null; end;
  if not exists (select 1 from public.banca_questoes_historicas where enunciado='Correcao humana' and revisada) then
    raise exception 'Correcao humana perdida';
  end if;
  update public.banca_dna_tarefas set tentativas=3 where id=v_tarefa;
  perform public.banca_dna_finalizar_tarefa(v_tarefa,v_job.execucao_id,'SEM_QUESTOES');
  v_tarefa := public.banca_dna_enfileirar(v_admin,v_prova,'extrair_prova');
  v_job := public.banca_dna_reservar_tarefa();
  perform public.banca_dna_gravar_lote_prova(v_tarefa,v_job.execucao_id,v_doc,repeat('a',64),1,1,2,'modelo',v_result);
  perform public.banca_dna_gravar_lote_prova(v_tarefa,v_job.execucao_id,v_doc,repeat('a',64),2,2,2,'modelo',
    jsonb_set(v_result,'{questoes,0,origem,pagina}','2'));
  begin
    perform public.banca_dna_concluir_prova(v_tarefa,v_job.execucao_id);
    raise exception 'Duplicacao nao rejeitada';
  exception when invalid_parameter_value then null; end;
  if (select status from public.banca_dna_tarefas where id=v_tarefa) <> 'processing'
      or exists (select 1 from public.banca_dna_extracoes_concluidas where tarefa_id=v_tarefa)
      or not exists (select 1 from public.banca_questoes_historicas where enunciado='Correcao humana' and revisada) then
    raise exception 'Falha de duplicacao nao foi atomica';
  end if;
  update public.banca_dna_tarefas set lease_ate=clock_timestamp()-interval '1 second' where id=v_tarefa;
  begin
    perform public.banca_dna_concluir_prova(v_tarefa,v_job.execucao_id);
    raise exception 'Reserva expirada aceita';
  exception when object_not_in_prerequisite_state then null; end;
end;
$test$;
rollback;
