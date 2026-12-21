-- Somente banco descartavel com as migracoes 20261219010001 e 20261219010002.
begin;
insert into auth.users (id) values ('11111111-1111-4111-8111-111111111111');
insert into public.administradores (usuario_id) values ('11111111-1111-4111-8111-111111111111');

create function pg_temp.fail_audit() returns trigger language plpgsql as $$
begin
  if new.justificativa = 'FORCE_AUDIT_FAILURE' then
    raise exception 'Falha de auditoria simulada' using errcode = 'P1234';
  end if;
  return new;
end;
$$;

do $test$
declare
  admin constant uuid := '11111111-1111-4111-8111-111111111111';
  candidato jsonb := '{"status":"pending_review","versao_algoritmo":"banca-dna-estatistico-v1","banca":"Banca teste","por_disciplina":[{"nome":"Direito"}],"por_area_profissional":[{"nome":"Juridica"}],"periodo_inicio":2020,"periodo_fim":2020,"quantidade_questoes":1,"proveniencia":{"registros":[{}]}}'::jsonb;
  primeiro uuid;
  segundo uuid;
  terceiro uuid;
begin
  if has_function_privilege('authenticated', 'public.banca_dna_revisar(uuid,uuid,text,text)', 'execute')
     or has_function_privilege('anon', 'public.banca_dna_salvar_candidato(uuid,jsonb)', 'execute') then
    raise exception 'Acesso a RPC indevido';
  end if;
  begin
    perform public.banca_dna_salvar_candidato('22222222-2222-4222-8222-222222222222', candidato);
    raise exception 'Administrador nao verificado';
  exception when insufficient_privilege then null; end;
  begin
    perform public.banca_dna_salvar_candidato(admin, jsonb_set(candidato, '{status}', '"approved"'));
    raise exception 'Candidato invalido aceito';
  exception when invalid_parameter_value then null; end;
  primeiro := public.banca_dna_salvar_candidato(admin, candidato);
  segundo := public.banca_dna_salvar_candidato(admin, candidato);
  begin
    perform public.banca_dna_revisar('22222222-2222-4222-8222-222222222222', primeiro, 'approved', '');
    raise exception 'Revisao por nao administrador aceita';
  exception when insufficient_privilege then null; end;
  if (select versao from public.banca_perfis where id = primeiro) <> 1
     or (select versao from public.banca_perfis where id = segundo) <> 2 then
    raise exception 'Versionamento incorreto';
  end if;
  begin
    perform public.banca_dna_revisar(admin, primeiro, 'rejected', ' ');
    raise exception 'Rejeicao sem justificativa aceita';
  exception when invalid_parameter_value then null; end;
  perform public.banca_dna_revisar(admin, primeiro, 'approved', '');
  perform public.banca_dna_revisar(admin, segundo, 'approved', 'aprovado');
  if (select status from public.banca_perfis where id = primeiro) <> 'rejected'
     or (select status from public.banca_perfis where id = segundo) <> 'approved'
     or (select count(*) from public.banca_perfil_auditoria where perfil_id in (primeiro, segundo)) <> 5 then
    raise exception 'Transicao ou auditoria incorreta';
  end if;
  begin
    perform public.banca_dna_revisar(admin, primeiro, 'approved', '');
    raise exception 'Perfil nao pendente aprovado';
  exception when check_violation then null; end;
  begin
    update public.banca_perfis set perfil = '{}'::jsonb where id = segundo;
    raise exception 'Perfil mutavel';
  exception when check_violation then null; end;
  terceiro := public.banca_dna_salvar_candidato(admin, candidato);
  create trigger test_audit_failure before insert on public.banca_perfil_auditoria
    for each row execute function pg_temp.fail_audit();
  begin
    perform public.banca_dna_revisar(admin, terceiro, 'approved', 'FORCE_AUDIT_FAILURE');
    raise exception 'Falha de auditoria nao abortou transacao';
  exception when sqlstate 'P1234' then null; end;
  drop trigger test_audit_failure on public.banca_perfil_auditoria;
  if (select status from public.banca_perfis where id = segundo) <> 'approved'
     or (select status from public.banca_perfis where id = terceiro) <> 'pending_review'
     or (select count(*) from public.banca_perfil_auditoria where perfil_id in (segundo, terceiro)) <> 3 then
    raise exception 'Falha de auditoria nao reverteu transicao';
  end if;
  perform public.banca_dna_revisar(admin, terceiro, 'rejected', 'fontes insuficientes');
  if not exists (select 1 from public.banca_perfil_auditoria where perfil_id = terceiro
      and status_novo = 'rejected' and administrador_id = admin and justificativa = 'fontes insuficientes') then
    raise exception 'Auditoria de rejeicao ausente';
  end if;
end;
$test$;
rollback;
