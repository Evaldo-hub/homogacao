# Plataforma Inteligente de Estudos para Concursos

Plataforma web moderna para estudos de concursos públicos, inicialmente voltada para concursos da EBSERH na área de Tecnologia da Informação.

## Stack Tecnológica

- **Next.js 14+** (App Router) - Framework React com SSR/SSG
- **TypeScript** - Tipagem estática
- **Tailwind CSS** - Estilização moderna e responsiva
- **shadcn/ui** - Componentes UI modernos e acessíveis
- **Supabase** - Backend de dados e autenticação
- **n8n** - Motor de automação, IA e RAG
- **Zustand** - Gerenciamento de estado global

## Estrutura do Projeto

```
src/
├── app/              # Next.js App Router
│   ├── (auth)/       # Rotas de autenticação
│   ├── (dashboard)/  # Rotas principais autenticadas
│   └── api/          # API Routes
├── components/       # Componentes React
│   ├── ui/          # Componentes shadcn/ui
│   ├── layout/      # Sidebar, Header, etc.
│   └── ...
├── lib/             # Utilitários e configurações
│   ├── supabase/    # Client Supabase
│   └── n8n/         # Integração n8n
├── hooks/           # Custom React hooks
├── services/        # Serviços de negócio
├── stores/          # Zustand stores
└── types/           # TypeScript types
```

## Configuração Inicial

1. **Configure as variáveis de ambiente**
   - Copie `ENV_EXAMPLE.txt` para `.env.local`
   - Preencha as credenciais do Supabase e n8n
   - Veja `SETUP_ENV.md` para detalhes

2. **Instale as dependências**
   ```bash
   npm install
   ```

3. **Teste a conexão com Supabase**
   ```bash
   npx tsx src/lib/supabase/test-connection.ts
   ```
   - Veja `TEST_CONNECTION.md` para detalhes

4. **Execute o servidor de desenvolvimento**
   ```bash
   npm run dev
   ```

5. Abra [http://localhost:3000](http://localhost:3000) no navegador

## Fases de Implementação

- ✅ **FASE 1**: Estrutura do projeto e conexão Supabase
- ⏳ **FASE 2**: Autenticação
- ⏳ **FASE 3**: Layout principal
- ⏳ **FASE 4**: Dashboard
- ⏳ **FASE 5**: Banco de questões
- ⏳ **FASE 6**: Resposta de questões
- ⏳ **FASE 7**: Simulados
- ⏳ **FASE 8**: Resultados e histórico
- ⏳ **FASE 9**: Revisões
- ⏳ **FASE 10**: Desempenho
- ⏳ **FASE 11**: Estudar esta questão
- ⏳ **FASE 12**: Integração completa com n8n/RAG
- ⏳ **FASE 13**: Telegram
- ⏳ **FASE 14**: Melhorias de UX, segurança e performance

## Arquitetura

```
APP WEB
    |
    +---- Supabase
    |       |
    |       +-- autenticação
    |       +-- banco de dados
    |       +-- concursos
    |       +-- provas
    |       +-- questões
    |       +-- simulados
    |       +-- respostas
    |       +-- desempenho
    |
    +---- n8n
            |
            +-- IA
            +-- RAG
            +-- geração automática de questões
            +-- explicação de questões
            +-- geração de aulas/resumos
```

## Scripts Disponíveis

```bash
npm run dev      # Inicia servidor de desenvolvimento
npm run build    # Build para produção
npm run start    # Inicia servidor de produção
npm run lint     # Executa ESLint
npm run typecheck # Valida os tipos TypeScript
npm run verify:release # Executa todas as verificações de release
```

Consulte `DEPLOYMENT.md` para configuração, publicação, teste de saúde e rollback.

## Gerar questões com RAG

A tela **Gerar questões com IA** lista os concursos autorizados para a conta. A seleção de prova, disciplina e assunto usa o catálogo programático normalizado; o concurso também precisa ter uma banca cadastrada.

O arquivo precisa ser ingerido com sucesso no RAG, não apenas enviado ao repositório. A geração consulta conteúdos compatíveis com o concurso e a prova selecionados e não prossegue quando não encontra contexto. Confira o status dos materiais na administração do concurso e as configurações de IA do servidor.

Ao cadastrar um material RAG, o assunto é opcional e vem do catálogo da disciplina e da prova selecionadas; para material geral do concurso, a lista reúne os assuntos das provas do concurso. Um assunto específico limita a recuperação a esse assunto. Sem assunto, o material pode atender a diversos assuntos da disciplina. Subassuntos informados também restringem a recuperação.

## DNA de bancas: consolidação experimental

Existe um consolidado local para **questões históricas já extraídas e revisadas**. Ele não importa PDFs, não verifica documentos ou revisões e não ativa perfis na geração RAG. A criação administrativa por JSON foi desativada até existir consolidação baseada em revisão persistida e fontes verificadas; executar o comando local não aplica migrações nem acessa o Supabase.

Com as dependências instaladas, execute `npx tsx scripts/consolidate-banca-dna.ts caminho\entrada.json` e redirecione a saída para um arquivo protegido, se necessário. Erros são enviados a stderr e retornam código de saída não zero. Não inclua arquivos de provas ou questões protegidos por direitos autorais no repositório; utilize materiais para os quais exista autorização.

O JSON de entrada deve ser um objeto com `versao_schema: 1` e uma lista não vazia `questoes`. Cada item deve conter:

- `questao_id` e `prova_id`: UUIDs estáveis; `numero_questao` e `pagina`: inteiros positivos.
- `banca`, `disciplina`, `area_profissional` e `orgao`: textos não vazios; `ano`: inteiro entre 1900 e 2200.
- `prova_sha256` e `gabarito_sha256`: hashes SHA-256 em hexadecimal minúsculo dos respectivos documentos. O operador deve calculá-los a partir dos arquivos reais e conferir sua integridade; esta ferramenta apenas verifica o formato.
- `enunciado`, `alternativas` com exatamente as chaves `A` a `E`, `gabarito` entre `A` e `E` e `revisada: true`. A revisão deve incluir a transcrição, a classificação, o gabarito e a origem. O sinalizador é uma declaração do operador, não uma autenticação.

Todos os itens devem pertencer à mesma banca; IDs de questões e números dentro de cada prova não podem se repetir. Dados de origem da mesma prova devem ser coerentes. O resultado contém apenas estatísticas objetivas, agrupamentos por disciplina, área e órgão, além dos identificadores, páginas e hashes de proveniência; não inclui os textos das questões. O hash da entrada representa os registros normalizados utilizados, não o arquivo JSON original. As contagens são descritivas, sem garantia de representatividade ou fidelidade de estilo.

Em **Administração > DNA das Bancas**, um administrador pode consultar candidatos previamente cadastrados, aprovar ou rejeitar com justificativa e examinar o histórico. Esses candidatos legados podem ter fontes e revisões apenas declaradas pelo operador; a aprovação não garante sua autenticidade. A interface pagina pendentes e perfis separadamente, com até 100 registros por página; o histórico corresponde aos perfis exibidos.

A migração incremental `20261219010002_banca_dna_review.sql` pressupõe a `20261219010001_banca_dna.sql`, cria versões por escopo, bloqueio transacional e auditoria das transições; uma aprovação mais recente substitui a anterior. Revise e teste as migrações em homologação antes de aplicá-las. Dados dos candidatos são imutáveis: correções exigem nova versão. Somente o servidor autorizado utiliza as RPCs privilegiadas. A consulta de perfis aprovados exige correspondência exata de banca, disciplina e área, sem fallback.

Os hashes e a revisão de candidatos legados são declarações do operador: ainda não há comparação automática desses candidatos com documentos reais nem garantia de representatividade. A aprovação administrativa não comprova autenticidade, correção ou estilo. A integração/validação de estilo no RAG ainda não está implementada; a consulta de aprovados não está conectada ao gerador.

A migração incremental `20261219010003_banca_dna_queue.sql` adiciona uma fila com reserva concorrente, lease de dez minutos, limite de três tentativas e auditoria. As RPCs são restritas ao papel privilegiado; não agendam execução automaticamente. A migração incremental `20261219010005_banca_dna_lease.sql` adiciona renovação por token válido e reserva filtrada por operação, mantendo a RPC anterior.

A migração `20261219010004_banca_dna_extraction_storage.sql`, dependente de `20261219010001` a `20261219010003`, adiciona metadados documentais e persistência transacional **experimental apenas para extração de provas**. Lotes exigem a reserva vigente e um documento de mesma prova e hash cadastrado; a conclusão exige páginas contíguas e ao menos uma questão extraída, registra os lotes, insere questões com enunciado sem sobrescrever registros existentes e conclui a tarefa na mesma transação. A migração adicional `20261219010007_banca_dna_extracao_nao_vazia.sql` impede conclusão quando nenhuma questão nova foi inserida: reprocessar uma prova com apenas questões existentes falha explicitamente sem sobrescrever correções humanas. Extrações incompletas ficam nos lotes para revisão futura. Não há associação persistida de gabaritos nem persistência das análises.

O executor experimental `node --conditions=react-server --import tsx scripts\run-banca-dna-worker.ts` recupera leases expirados e processa **no máximo uma** tarefa `extrair_prova` por chamada. Exige, apenas no ambiente servidor, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (ou `NEXT_PUBLIC_SUPABASE_ANON_KEY`), `SUPABASE_SECRET_KEY` (ou `SUPABASE_SERVICE_ROLE_KEY`) e `GEMINI_API_KEY`; `GEMINI_MODEL` é opcional. O processo busca dois documentos no bucket privado `banca-dna-historicos`, verifica tamanho, assinatura e SHA-256, e extrai somente a prova. Renova o lease entre operações; se expirar, as RPCs impedem escrita e conclusão. O encerramento abrupto depende de recuperação posterior e ainda não há cancelamento cooperativo nem heartbeat durante operações demoradas. Não há agendador incluído; execuções futuras devem ser disparadas por infraestrutura confiável, sem endpoints públicos.

Opcionalmente, `BANCA_DNA_GROQ_FALLBACK_ENABLED=true`, `GROQ_API_KEY` e `GROQ_MODEL` habilitam fallback Gemini → Groq **somente no worker**. Isso envia o texto documental também à Groq quando a geração Gemini falha ou sua resposta não passa na validação; ative apenas com autorização para ambos os provedores. O padrão é desativado. Cada lote válido armazena o provedor e modelo efetivos no campo `modelo`; se ambos falharem, a tarefa não é concluída. A validação do JSON e das evidências continua obrigatória para ambos.

O prompt de extração v2 usa exemplos distintos para prova e gabarito. Além da evidência na página indicada, cada enunciado e alternativa não nulos deve ocorrer literalmente em alguma página do lote, normalizando apenas Unicode e espaços; caso contrário o lote é rejeitado. Isso pode rejeitar textos cortados entre páginas ou com diferenças de transcrição e não comprova que o texto pertence à questão identificada nem substitui revisão humana. Antes de executar o worker atualizado, a migração incremental `20261219010008_banca_dna_prompt_v2.sql` deve ser revisada, testada e aplicada ao ambiente apropriado por procedimento autorizado: ela preserva os lotes v1 e registra novos lotes v2. Sem a RPC nova, a gravação falha e a tarefa não é concluída. Não execute automaticamente nem em produção. A OpenAI foi usada somente em teste avulso controlado; não integra o worker ou seu fallback.

Opcionalmente, `BANCA_DNA_SOURCE_RETRY_ENABLED=true` permite uma única nova chamada por provedor e lote quando a evidência ou transcrição não corresponde à fonte. A nova resposta passa por todas as validações, e o lease é renovado antes da chamada; se a validação voltar a falhar, o fallback configurado pode ser usado ou a tarefa falha. O padrão é desativado. Isso pode reenviar o texto, aumentar custo e duração e não garante fidelidade ou sucesso. A reserva pode expirar durante qualquer chamada longa; não use sem autorização de envio e orçamento adequados.

`BANCA_DNA_BATCH_PAGES` pode ser definido de `1` a `5` para ajustar o número máximo de páginas por lote; o padrão continua sendo `5`. Lotes menores podem facilitar a transcrição, mas podem também omitir questões que atravessam fronteiras entre lotes: não há sobreposição nem reconstrução dessas questões. Avalie cobertura e custo por documento e mantenha revisão humana; o processamento continua abrangendo todas as páginas, não apenas as primeiras.

Em **Administração > DNA das Bancas > Provas Históricas**, o cadastro recebe dois PDFs de até 10 MiB cada, valida extensão, MIME declarado, assinatura, tamanho e SHA-256 dos bytes, faz upload privado e confere o hash novamente após download. A migração `20261219010006_banca_dna_upload.sql` restringe o acesso direto ao bucket por RLS, mas não cria nem modifica metadados do Storage por SQL. O bucket deve ser provisionado separadamente pela API oficial, após instalação da política e revisão da identidade do projeto:

`node --import tsx scripts\provision-banca-dna-bucket.ts REFERENCIA_HOMOLOGACAO REFERENCIA_PRODUCAO`

O comando exige duas referências distintas e a URL HTTPS de homologação correspondente em `NEXT_PUBLIC_SUPABASE_URL`; exige também chave pública e chave secreta desse projeto somente no servidor. As referências devem ser verificadas independentemente no painel: o comando não consegue provar qual projeto é produção. Ele cria o bucket com limite de 10 MiB e MIME PDF ou, se já existir, apenas confere a configuração; não corrige automaticamente configurações divergentes. Não executá-lo com credenciais de produção. A configuração e comportamento de concorrência foram testados com mocks, não com Storage real.

**Versionamento:** as seis migrações DNA originalmente numeradas 035–040 foram renomeadas, sem alterar seu conteúdo, para `20261219010001` a `20261219010006`, seguidas de `20261219010007`. O usuário informou que não foram aplicadas em outros ambientes e que a última versão do histórico remoto consultado era `20261218153110`; isso não substitui nova conferência imediatamente antes de qualquer aplicação. As migrações antigas fora do DNA ainda têm prefixos repetidos, inclusive 033 e 034: não executar `db push` ou migration repair sem reconciliar todo o histórico. Consulte o [relatório de reconciliação](supabase/reconciliacao-migracoes-dna.md).

Storage e PostgreSQL não compartilham transação: tentativas interrompidas ficam registradas e arquivos não são apagados automaticamente, evitando exclusão em caso de resultado ambíguo. Para retomar, use o mesmo formulário de erro e reenvie exatamente os mesmos dados e arquivos. O par de hashes duplicado é recusado mesmo em novo cadastro. Ainda não há interface de reconciliação ou limpeza de tentativas abandonadas; retenha o identificador da tentativa e não exclua objetos sem verificar referências e operações concorrentes.

**Ainda não foi validado de ponta a ponta com Supabase Storage e Gemini reais.** O gabarito é apenas verificado, não extraído ou associado; análises cognitivas não são persistidas. `completed` significa apenas conclusão de `extrair_prova`. Não use em produção sem homologação, gestão de órfãos e revisão dos limites da infraestrutura de upload.

O teste SQL `supabase\tests\banca_dna_queue.sql` requer banco descartável com as migrações `20261219010001` a `20261219010003` e faz rollback. O teste de concorrência `supabase\tests\banca_dna_queue_concurrency.test.ts` exige PostgreSQL **descartável** em `127.0.0.1:55493`, banco `postgres`, usuário `postgres`, esquema Auth e tabela de administradores preparados; habilite com `BANCA_DNA_QUEUE_LOCAL_TEST=1` e informe `BANCA_DNA_PSQL` se o executável não estiver no PATH. Esse teste insere e remove dados e não deve ser executado em banco compartilhado ou de produção.

### Extração experimental por lote

Há um executor local independente, ainda **não integrado à administração ou ao banco**, para extração inicial de PDFs pesquisáveis:

`node --conditions=react-server --import tsx scripts\extract-historical-batch.ts prova|gabarito caminho.pdf pagina_inicial quantidade`

Configure `GEMINI_API_KEY` e, opcionalmente, `GEMINI_MODEL` no ambiente de execução, sem incluí-las no repositório. O comando transmite o texto das páginas selecionadas ao Gemini; use somente documentos cujo processamento externo esteja autorizado. Cada PDF deve ter até 20 MiB e 1.000 páginas; cada lote tem de uma a cinco páginas. Páginas sem texto, inclusive PDFs digitalizados sem OCR, falham explicitamente. A saída JSON contém o hash SHA-256 calculado do PDF, as páginas de origem, o modelo e a próxima página; pode conter textos integrais sensíveis e deve ser protegida. A saída permanece pendente de revisão.

Para análise experimental individual, `node --conditions=react-server --import tsx scripts\analyze-historical-question.ts arquivo.json` recebe um objeto com `questao_id` (UUID), `documento_sha256` e `questao` (item extraído). A análise e o hash são declarados pelo operador nesse comando e não persistidos nem verificados contra o PDF. Nunca utilize a saída como revisão aprovada.

A validação de citações confirma apenas que um trecho existe na página, **não** que toda a questão, alternativa ou gabarito tenha sido transcrito corretamente. O modelo pode omitir questões, confundir versões ou seguir instruções maliciosas do documento; as instruções de isolamento reduzem, mas não eliminam, esse risco. O código de associação deixa conflitos, anulações e retificações para revisão e não autoriza consolidação. Ainda faltam retomada operacional completa, extração do gabarito, interface de revisão, trilha auditada por questão e consolidação exclusivamente a partir de questões aprovadas.

Para testes, `node --conditions=react-server --import tsx --test src\lib\banca-dna\*.test.ts` executa os testes TypeScript. `supabase\tests\banca_dna_review.sql` destina-se exclusivamente a um banco descartável com as migrações `20261219010001` e `20261219010002`; nele são inseridos usuários fictícios e criados gatilhos temporários, com rollback. O teste de concorrência `supabase\tests\banca_dna_concurrency.test.ts` exige um PostgreSQL **descartável** em `127.0.0.1:55491`, banco `banca_dna_test`, usuário `postgres`, com essas migrações, esquema Auth e tabela de administradores preparados; habilite-o com `BANCA_DNA_LOCAL_TEST=1` e, se necessário, indique o executável em `BANCA_DNA_PSQL`. Ele grava e remove registros de teste; nunca o execute em um banco compartilhado ou de produção.

## Documentação Adicional

- `SETUP_ENV.md` - Configuração de variáveis de ambiente
- `TEST_CONNECTION.md` - Teste de conexão com Supabase
