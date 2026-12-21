-- Somente banco descartavel com as migracoes DNA 20261219010001 a 20261219010008.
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
  v_task uuid;
  v_job public.banca_dna_tarefas%rowtype;
  v_doc constant uuid := '33333333-3333-4333-8333-333333333333';
  v_result jsonb := '{"questoes":[],"gabaritos":[]}'::jsonb;
begin
  if has_function_privilege('authenticated','public.banca_dna_gravar_lote_prova_v2(uuid,uuid,uuid,text,integer,integer,integer,text,jsonb)','execute')
      or has_function_privilege('anon','public.banca_dna_gravar_lote_prova_v2(uuid,uuid,uuid,text,integer,integer,integer,text,jsonb)','execute')
      or not has_function_privilege('service_role','public.banca_dna_gravar_lote_prova_v2(uuid,uuid,uuid,text,integer,integer,integer,text,jsonb)','execute') then
    raise exception 'Permissoes incorretas';
  end if;
  v_task := public.banca_dna_enfileirar('11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222','extrair_prova');
  v_job := public.banca_dna_reservar_tarefa();
  perform public.banca_dna_gravar_lote_prova(v_task,v_job.execucao_id,v_doc,repeat('a',64),1,1,2,'modelo',v_result);
  begin
    perform public.banca_dna_gravar_lote_prova_v2(v_task,v_job.execucao_id,v_doc,repeat('a',64),1,1,2,'modelo',v_result);
    raise exception 'Conversao de lote v1 aceita';
  exception when unique_violation then null; end;
  begin
    perform public.banca_dna_gravar_lote_prova_v2(v_task,v_job.execucao_id,v_doc,repeat('b',64),2,2,2,'modelo',v_result);
    raise exception 'Hash divergente aceito';
  exception when invalid_parameter_value then null; end;
  perform public.banca_dna_gravar_lote_prova_v2(v_task,v_job.execucao_id,v_doc,repeat('a',64),2,2,2,' modelo ',v_result);
  perform public.banca_dna_gravar_lote_prova_v2(v_task,v_job.execucao_id,v_doc,repeat('a',64),2,2,2,' modelo ',v_result);
  perform public.banca_dna_gravar_lote_prova_v2(v_task,v_job.execucao_id,v_doc,repeat('a',64),2,2,2,'modelo',v_result);
  if (select count(*) from public.banca_dna_lotes_extracao where tarefa_id=v_task) <> 2
      or (select versao_prompt from public.banca_dna_lotes_extracao where tarefa_id=v_task and pagina_inicial=1) <> 'banca-extracao-v1'
      or (select versao_prompt from public.banca_dna_lotes_extracao where tarefa_id=v_task and pagina_inicial=2) <> 'banca-extracao-v2' then
    raise exception 'Versao ou idempotencia incorreta';
  end if;
  begin
    perform public.banca_dna_gravar_lote_prova_v2(v_task,v_job.execucao_id,v_doc,repeat('a',64),2,2,2,'outro-modelo',v_result);
    raise exception 'Repeticao divergente aceita';
  exception when unique_violation then null; end;
  update public.banca_dna_tarefas set lease_ate=clock_timestamp()-interval '1 second' where id=v_task;
  begin
    perform public.banca_dna_gravar_lote_prova_v2(v_task,v_job.execucao_id,v_doc,repeat('a',64),2,2,2,'modelo',v_result);
    raise exception 'Lease expirada aceita';
  exception when object_not_in_prerequisite_state then null; end;
end;
$test$;
rollback;
