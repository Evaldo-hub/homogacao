-- Impede conclusao sem insercao, inclusive no reprocessamento; nunca sobrescreve questoes existentes.
create function public.banca_dna_exigir_questoes_inseridas()
returns trigger language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if new.questoes_inseridas < 1 then
    raise exception 'Nenhuma questao foi inserida; revisao necessaria' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger banca_dna_extracao_nao_vazia
  before insert on public.banca_dna_extracoes_concluidas
  for each row execute function public.banca_dna_exigir_questoes_inseridas();
revoke all on function public.banca_dna_exigir_questoes_inseridas() from public, anon, authenticated;
notify pgrst, 'reload schema';
