-- DNA das Bancas v1: estrutura isolada; nao modifica RAG ou tabelas existentes.
-- Revisar e aplicar primeiro em ambiente Supabase de homologacao.

create table public.banca_provas_historicas (
  id uuid primary key default gen_random_uuid(),
  banca text not null check (length(trim(banca)) > 0),
  orgao text,
  concurso_nome text,
  ano integer check (ano between 1900 and 2200),
  cargo text,
  disciplina text,
  prova_arquivo_path text not null check (length(trim(prova_arquivo_path)) > 0),
  gabarito_arquivo_path text,
  status text not null default 'pending' check (status in ('pending','processing','processed','failed')),
  erro_processamento text,
  criado_por uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.banca_questoes_historicas (
  id uuid primary key default gen_random_uuid(),
  prova_historica_id uuid not null references public.banca_provas_historicas(id) on delete cascade,
  numero_questao integer not null check (numero_questao > 0),
  disciplina text,
  assunto text,
  enunciado text not null check (length(trim(enunciado)) > 0),
  alternativas jsonb,
  gabarito text check (gabarito is null or gabarito in ('A','B','C','D','E')),
  pagina integer check (pagina is null or pagina > 0),
  revisada boolean not null default false,
  created_at timestamptz not null default now(),
  unique (prova_historica_id, numero_questao),
  check (alternativas is null or jsonb_typeof(alternativas) = 'object')
);

create table public.banca_analises_questoes (
  id uuid primary key default gen_random_uuid(),
  questao_historica_id uuid not null references public.banca_questoes_historicas(id) on delete cascade,
  caracteristicas jsonb not null check (jsonb_typeof(caracteristicas) = 'object'),
  modelo_ia text not null,
  versao_prompt text not null,
  revisada boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.banca_perfis (
  id uuid primary key default gen_random_uuid(),
  banca text not null check (length(trim(banca)) > 0),
  disciplina text,
  area_cargo text,
  periodo_inicio integer check (periodo_inicio is null or periodo_inicio between 1900 and 2200),
  periodo_fim integer check (periodo_fim is null or periodo_fim between 1900 and 2200),
  versao integer not null default 1 check (versao > 0),
  perfil jsonb not null check (jsonb_typeof(perfil) = 'object'),
  quantidade_questoes integer not null default 0 check (quantidade_questoes >= 0),
  status text not null default 'pending_review' check (status in ('processing','pending_review','approved','rejected')),
  aprovado_por uuid references auth.users(id) on delete set null,
  aprovado_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (periodo_inicio is null or periodo_fim is null or periodo_inicio <= periodo_fim),
  check ((status = 'approved') = (aprovado_por is not null and aprovado_em is not null))
);

create index idx_banca_provas_lookup on public.banca_provas_historicas (banca, disciplina, ano);
create index idx_banca_questoes_prova on public.banca_questoes_historicas (prova_historica_id);
create index idx_banca_analises_questao on public.banca_analises_questoes (questao_historica_id);
create index idx_banca_perfis_aprovados on public.banca_perfis (banca, disciplina, area_cargo, versao desc) where status = 'approved';

-- Uma unica versao aprovada por escopo. Novas versoes devem ser aprovadas
-- em transacao que despublique a versao anterior.
create unique index uq_banca_perfil_escopo_aprovado on public.banca_perfis
  (lower(trim(banca)), coalesce(lower(trim(disciplina)), ''), coalesce(lower(trim(area_cargo)), ''))
  where status = 'approved';

alter table public.banca_provas_historicas enable row level security;
alter table public.banca_questoes_historicas enable row level security;
alter table public.banca_analises_questoes enable row level security;
alter table public.banca_perfis enable row level security;

-- Dados de provas e perfis nao sao expostos diretamente ao cliente.
-- APIs server-side deverao autenticar e autorizar administradores antes
-- de usar service_role para importacao, revisao e aprovacao.
revoke all on public.banca_provas_historicas from public, anon, authenticated;
revoke all on public.banca_questoes_historicas from public, anon, authenticated;
revoke all on public.banca_analises_questoes from public, anon, authenticated;
revoke all on public.banca_perfis from public, anon, authenticated;
grant select, insert, update, delete on public.banca_provas_historicas to service_role;
grant select, insert, update, delete on public.banca_questoes_historicas to service_role;
grant select, insert, update, delete on public.banca_analises_questoes to service_role;
grant select, insert, update, delete on public.banca_perfis to service_role;

-- Historico de transicoes, inclusive substituicao de versoes.
create table public.banca_perfil_auditoria (
  id bigint generated always as identity primary key,
  perfil_id uuid not null references public.banca_perfis(id) on delete cascade,
  status_anterior text,
  status_novo text not null,
  administrador_id uuid references auth.users(id) on delete set null,
  justificativa text,
  created_at timestamptz not null default now()
);
alter table public.banca_perfil_auditoria enable row level security;
revoke all on public.banca_perfil_auditoria from public, anon, authenticated;
revoke all on sequence public.banca_perfil_auditoria_id_seq from public, anon, authenticated;
grant select, insert on public.banca_perfil_auditoria to service_role;
grant usage, select on sequence public.banca_perfil_auditoria_id_seq to service_role;

notify pgrst, 'reload schema';
