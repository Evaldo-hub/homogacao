-- Versiona o novo prompt sem alterar lotes previamente registrados como v1.
alter table public.banca_dna_lotes_extracao
  drop constraint banca_dna_lotes_extracao_versao_prompt_check;
alter table public.banca_dna_lotes_extracao
  add constraint banca_dna_lotes_extracao_versao_prompt_check
  check (versao_prompt in ('banca-extracao-v1', 'banca-extracao-v2'));

create function public.banca_dna_gravar_lote_prova_v2(
  p_tarefa uuid, p_execucao uuid, p_documento uuid, p_sha256 text,
  p_inicio integer, p_fim integer, p_total integer, p_modelo text, p_resultado jsonb
) returns void language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_versao text;
begin
  -- A mesma trava protege a verificacao e a gravacao contra workers concorrentes.
  perform 1 from public.banca_dna_tarefas where id = p_tarefa for update;
  select versao_prompt into v_versao from public.banca_dna_lotes_extracao
    where tarefa_id = p_tarefa and execucao_id = p_execucao and pagina_inicial = p_inicio;
  if found and v_versao <> 'banca-extracao-v2' then
    raise exception 'Lote existente usa outra versao do prompt' using errcode = '23505';
  end if;
  perform public.banca_dna_gravar_lote_prova(
    p_tarefa, p_execucao, p_documento, p_sha256, p_inicio, p_fim, p_total, trim(p_modelo), p_resultado);
  if v_versao is null then
    update public.banca_dna_lotes_extracao set versao_prompt = 'banca-extracao-v2'
      where tarefa_id = p_tarefa and execucao_id = p_execucao and pagina_inicial = p_inicio;
  end if;
end;
$$;
revoke all on function public.banca_dna_gravar_lote_prova_v2(uuid,uuid,uuid,text,integer,integer,integer,text,jsonb) from public, anon, authenticated;
grant execute on function public.banca_dna_gravar_lote_prova_v2(uuid,uuid,uuid,text,integer,integer,integer,text,jsonb) to service_role;
notify pgrst, 'reload schema';
