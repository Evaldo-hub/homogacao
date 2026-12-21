-- Somente banco descartavel com storage.objects e migracoes 20261219010001 a 20261219010006.
begin;
insert into auth.users (id) values ('11111111-1111-4111-8111-111111111111');
insert into public.administradores (usuario_id) values ('11111111-1111-4111-8111-111111111111');
do $test$
declare
  admin_id constant uuid := '11111111-1111-4111-8111-111111111111';
  import_id constant uuid := '22222222-2222-4222-8222-222222222222';
  data jsonb := jsonb_build_object('banca','Banca', 'instituicao','Instituicao', 'concurso','Concurso',
    'ano',2020,'cargo','Cargo','disciplina','Disciplina',
    'prova',jsonb_build_object('nome','prova.pdf','sha256',repeat('a',64),'tamanho',100),
    'gabarito',jsonb_build_object('nome','gabarito.pdf','sha256',repeat('b',64),'tamanho',101));
  exam_id uuid;
  task_id uuid;
  failed_id constant uuid := '33333333-3333-4333-8333-333333333333';
  bad_data jsonb;
begin
  if has_function_privilege('authenticated','public.banca_dna_concluir_importacao(uuid,uuid)','execute')
      or has_table_privilege('anon','public.banca_dna_importacoes','select')
      or not exists (select 1 from pg_catalog.pg_policies where schemaname='storage' and tablename='objects'
        and policyname='banca_dna_historicos_server_only' and permissive='RESTRICTIVE') then
    raise exception 'Controle de acesso ou bucket invalido';
  end if;
  begin
    perform public.banca_dna_preparar_importacao(gen_random_uuid(),import_id,data);
    raise exception 'Nao administrador aceito';
  exception when insufficient_privilege then null; end;
  perform public.banca_dna_preparar_importacao(admin_id,import_id,data);
  perform public.banca_dna_preparar_importacao(admin_id,import_id,data);
  begin
    perform public.banca_dna_preparar_importacao(admin_id,gen_random_uuid(),data);
    raise exception 'Documentos duplicados aceitos';
  exception when unique_violation then null; end;
  begin
    perform public.banca_dna_preparar_importacao(admin_id,import_id,jsonb_set(data,'{cargo}','"outro"'));
    raise exception 'Mudanca na tentativa aceita';
  exception when unique_violation then null; end;
  exam_id := public.banca_dna_concluir_importacao(admin_id,import_id);
  if public.banca_dna_concluir_importacao(admin_id,import_id) <> exam_id then raise exception 'Conclusao nao idempotente'; end if;
  if (select count(*) from public.banca_dna_documentos where prova_id=exam_id) <> 2
      or (select count(*) from public.banca_dna_tarefas where prova_id=exam_id and status='pending') <> 1
      or not exists (select 1 from public.banca_dna_tarefa_auditoria a join public.banca_dna_tarefas t on t.id=a.tarefa_id
        where t.prova_id=exam_id and a.status_novo='pending' and a.administrador_id=admin_id) then
    raise exception 'Documentos ou tarefa nao persistidos';
  end if;
  task_id := public.banca_dna_solicitar_extracao(admin_id,exam_id);
  if task_id <> public.banca_dna_solicitar_extracao(admin_id,exam_id)
      or (select count(*) from public.banca_dna_tarefas where prova_id=exam_id) <> 1 then
    raise exception 'Tarefa ativa duplicada';
  end if;
  bad_data := jsonb_set(jsonb_set(data,'{prova,sha256}',to_jsonb(repeat('c',64))),'{prova,tamanho}','1');
  perform public.banca_dna_preparar_importacao(admin_id,failed_id,bad_data);
  begin
    perform public.banca_dna_concluir_importacao(admin_id,failed_id);
    raise exception 'Documento invalido aceito';
  exception when check_violation then null; end;
  if exists (select 1 from public.banca_dna_importacoes where id=failed_id and prova_id is not null)
      or (select count(*) from public.banca_provas_historicas) <> 1
      or (select count(*) from public.banca_dna_documentos) <> 2
      or (select count(*) from public.banca_dna_tarefas) <> 1 then
    raise exception 'Falha nao reverteu a transacao';
  end if;
end;
$test$;
rollback;
