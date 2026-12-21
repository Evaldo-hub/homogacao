-- Somente banco descartavel com as migracoes 20261219010001 a 20261219010007.
do $test$
declare item record;
begin
  for item in
    select p.oid, p.proname, p.prosecdef, p.proconfig
    from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname like 'banca_dna_%'
  loop
    if has_function_privilege('anon',item.oid,'execute')
        or has_function_privilege('authenticated',item.oid,'execute') then
      raise exception 'Funcao exposta: %',item.proname;
    end if;
    if not ('search_path=pg_catalog, pg_temp' = any(item.proconfig)) then
      raise exception 'Search path inseguro: %',item.proname;
    end if;
    if item.proname not in ('banca_dna_immutable_profile','banca_dna_exigir_extracao_concluida','banca_dna_exigir_questoes_inseridas')
        and (not item.prosecdef or not has_function_privilege('service_role',item.oid,'execute')) then
      raise exception 'RPC privilegiada invalida: %',item.proname;
    end if;
  end loop;
  if exists (
    select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind='r' and c.relname like 'banca%'
      and (not c.relrowsecurity or has_table_privilege('anon',c.oid,'select')
        or has_table_privilege('authenticated',c.oid,'select'))
  ) then raise exception 'RLS ou privilegios de tabelas invalidos'; end if;
end;
$test$;
