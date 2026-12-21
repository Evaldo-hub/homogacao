-- Somente banco descartavel com as migracoes 20261219010001 a 20261219010007.
begin;
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111');
insert into public.administradores(usuario_id) values ('11111111-1111-4111-8111-111111111111');
insert into public.banca_provas_historicas(id,banca,prova_arquivo_path)
 values ('22222222-2222-4222-8222-222222222222','Teste','prova.pdf');
insert into public.banca_dna_documentos(id,prova_id,tipo,nome_original,caminho_privado,sha256,tamanho_bytes)
 values ('33333333-3333-4333-8333-333333333333','22222222-2222-4222-8222-222222222222',
   'prova','prova.pdf','prova.pdf',repeat('a',64),100);
do $test$
declare
  admin_id constant uuid := '11111111-1111-4111-8111-111111111111';
  exam_id constant uuid := '22222222-2222-4222-8222-222222222222';
  doc_id constant uuid := '33333333-3333-4333-8333-333333333333';
  job public.banca_dna_tarefas%rowtype;
  task_id uuid;
  empty_result jsonb := '{"questoes":[],"gabaritos":[]}';
  incomplete jsonb := '{"questoes":[{"numero":1,"enunciado":null,"alternativas":{},"origem":{"pagina":1},"incertezas":[]}],"gabaritos":[]}';
  valid jsonb := '{"questoes":[{"numero":1,"enunciado":"Pergunta?","alternativas":{},"origem":{"pagina":1},"incertezas":[]}],"gabaritos":[]}';
begin
  task_id := public.banca_dna_enfileirar(admin_id,exam_id,'extrair_prova');
  job := public.banca_dna_reservar_tarefa('extrair_prova');
  perform public.banca_dna_gravar_lote_prova(task_id,job.execucao_id,doc_id,repeat('a',64),1,1,1,'modelo',empty_result);
  begin
    perform public.banca_dna_concluir_prova(task_id,job.execucao_id);
    raise exception 'Lote vazio aceito';
  exception when invalid_parameter_value then null; end;
  perform public.banca_dna_finalizar_tarefa(task_id,job.execucao_id,'TEST_ERROR');
  job := public.banca_dna_reservar_tarefa('extrair_prova');
  perform public.banca_dna_gravar_lote_prova(task_id,job.execucao_id,doc_id,repeat('a',64),1,1,1,'modelo',incomplete);
  begin
    perform public.banca_dna_concluir_prova(task_id,job.execucao_id);
    raise exception 'Questao incompleta aceita';
  exception when check_violation then null; end;
  if exists (select 1 from public.banca_dna_extracoes_concluidas where tarefa_id=task_id)
      or exists (select 1 from public.banca_questoes_historicas where prova_historica_id=exam_id)
      or (select status from public.banca_dna_tarefas where id=task_id) <> 'processing' then
    raise exception 'Falha nao reverteu transacao';
  end if;
  perform public.banca_dna_finalizar_tarefa(task_id,job.execucao_id,'TEST_ERROR');
  job := public.banca_dna_reservar_tarefa('extrair_prova');
  perform public.banca_dna_gravar_lote_prova(task_id,job.execucao_id,doc_id,repeat('a',64),1,1,1,'modelo',valid);
  if public.banca_dna_concluir_prova(task_id,job.execucao_id) <> 1 then raise exception 'Insercao falhou'; end if;
  update public.banca_questoes_historicas set enunciado='Correcao humana',revisada=true where prova_historica_id=exam_id;
  task_id := public.banca_dna_enfileirar(admin_id,exam_id,'extrair_prova');
  job := public.banca_dna_reservar_tarefa('extrair_prova');
  perform public.banca_dna_gravar_lote_prova(task_id,job.execucao_id,doc_id,repeat('a',64),1,1,1,'modelo',valid);
  begin
    perform public.banca_dna_concluir_prova(task_id,job.execucao_id);
    raise exception 'Zero insercoes aceito';
  exception when check_violation then null; end;
  if not exists (select 1 from public.banca_questoes_historicas where prova_historica_id=exam_id
      and enunciado='Correcao humana' and revisada)
      or exists (select 1 from public.banca_dna_extracoes_concluidas where tarefa_id=task_id) then
    raise exception 'Correcao humana ou rollback perdido';
  end if;
end;
$test$;
rollback;
