# Reconciliação das migrações DNA

Data da análise local: 21 de dezembro de 2026.

## Evidências e limites

- Branch verificada: `feature/dna-bancas`.
- Segundo o usuário, o histórico remoto consultado terminava em `20261218153110`, não continha as migrações DNA 035–040, e essas migrações nunca foram aplicadas em outros ambientes, inclusive manualmente. Esta sessão não consultou o histórico remoto.
- A antiga 035 era rastreada no Git; as 036–040 estavam no workspace sem rastreamento. O histórico Git não comprova o estado dos bancos.
- Os sete prefixos abaixo têm 14 dígitos, são distintos no diretório local e posteriores à última versão remota informada. A CLI Supabase não estava disponível no ambiente, portanto a comparação efetiva da CLI com o histórico remoto não foi executada.

## Mapeamento e ordem

| Nome anterior | Nome atual |
| --- | --- |
| `20261218_035_banca_dna.sql` | [20261219010001_banca_dna.sql](migrations/20261219010001_banca_dna.sql) |
| `20261218_036_banca_dna_review.sql` | [20261219010002_banca_dna_review.sql](migrations/20261219010002_banca_dna_review.sql) |
| `20261218_037_banca_dna_queue.sql` | [20261219010003_banca_dna_queue.sql](migrations/20261219010003_banca_dna_queue.sql) |
| `20261218_038_banca_dna_extraction_storage.sql` | [20261219010004_banca_dna_extraction_storage.sql](migrations/20261219010004_banca_dna_extraction_storage.sql) |
| `20261218_039_banca_dna_lease.sql` | [20261219010005_banca_dna_lease.sql](migrations/20261219010005_banca_dna_lease.sql) |
| `20261218_040_banca_dna_upload.sql` | [20261219010006_banca_dna_upload.sql](migrations/20261219010006_banca_dna_upload.sql) |
| Já tinha versão de 14 dígitos | [20261219010007_banca_dna_extracao_nao_vazia.sql](migrations/20261219010007_banca_dna_extracao_nao_vazia.sql) |

O SHA-256 dos bytes de cada arquivo renomeado foi comparado imediatamente antes e depois da alteração de nome, sem divergências. A correção `20261219010007` depende da tabela criada em `20261219010004`; a sequência completa de 01 a 07 foi executada nessa ordem em PostgreSQL descartável, com schemas Auth e Storage simulados.

## Conflitos restantes

As migrações anteriores fora do DNA ainda compartilham prefixos locais: `20260916`, `20260917`, `20260925`, `20260929`, `20260930`, `20261002` e `20261218` (033 e 034). Não foram modificadas. A resolução dos nomes DNA não reconcilia a cadeia inteira com o histórico remoto e não torna seguro executar `supabase db push`.

## Validação local

- Sete migrações aplicadas sequencialmente em PostgreSQL descartável, com objetos mínimos simulando Supabase; sete arquivos de testes SQL passaram nas etapas apropriadas.
- Testes de concorrência da fila e da aprovação de perfis passaram em bancos descartáveis locais.
- DNA: 33 testes aprovados. RAG: 314 aprovados e um ignorado.
- ESLint e typecheck passaram. O build inicialmente falhou por falta da configuração pública Supabase e passou ao usar URL localhost e chave fictícia apenas no processo de build.
- O Storage real, a CLI Supabase e o histórico remoto não foram exercitados nesta validação.

## Procedimento antes de qualquer aplicação futura

1. Identificar o projeto de homologação e confirmar novamente seu histórico completo imediatamente antes de qualquer operação, incluindo os sete novos identificadores e quaisquer aplicações manuais. Investigar tabelas DNA preexistentes e parar em caso de divergência.
2. Verificar os pré-requisitos existentes: `auth.users`, `public.administradores`, papéis Supabase e `storage.objects`; comparar o estado do esquema e das políticas com o ambiente de destino.
3. Reconciliar separadamente as colisões legadas e o histórico com a versão da CLI em ambiente isolado; não renomear migrações comprovadamente aplicadas nem usar `migration repair` como atalho. Definir e revisar um procedimento explícito de aplicação que não execute migrações antigas indevidamente.
4. Preparar e testar backup e recuperação, incluindo objetos Storage separadamente do backup PostgreSQL. Revisar a ordem e testar no ambiente de homologação autorizado.
5. Provisionar o bucket privado pela API oficial, com a identidade do projeto verificada conforme o [README](../README.md); validar Storage, permissões e integração reais antes de qualquer uso operacional.

Nenhuma migração foi aplicada remotamente nesta etapa. Não houve `db push`, `migration repair`, push Git ou deploy.
