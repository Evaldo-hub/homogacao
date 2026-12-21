import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { GeminiGenerationError } from '@/lib/ai/gemini'
import { GroqGenerationError } from '@/lib/ai/groq'
import { runHistoricalWorkerOnce, type HistoricalWorkerDependencies } from './historical-worker'

const id = '11111111-1111-4111-8111-111111111111'
const data = new TextEncoder().encode('%PDF-example')
const sha256 = createHash('sha256').update(data).digest('hex')
const docs = ['prova', 'gabarito'].map((tipo) => ({ id, tipo, caminho_privado: tipo, sha256, tamanho_bytes: data.length }))

function harness(overrides: Partial<HistoricalWorkerDependencies> = {}) {
  const calls: string[] = []
  const deps: HistoricalWorkerDependencies = {
    async recover() { calls.push('recover') },
    async reserve() { calls.push('reserve'); return { id, execucao_id: id, prova_id: id, operacao: 'extrair_prova' } },
    async renew() { calls.push('renew') },
    async documents() { return docs },
    async download(path) { calls.push(`download:${path}`); return data },
    async readPages() { return { pages: [{ pagina: 1, texto: 'Questão 1: Enunciado.' }], totalPages: 1, nextPage: null } },
    model: { async generate() { return { text: JSON.stringify({ questoes: [{ numero: 1, enunciado: 'Enunciado.', alternativas: { A: null, B: null, C: null, D: null, E: null }, disciplina: null, assunto: null, origem: { pagina: 1, trecho: 'Enunciado.' }, incertezas: [] }], gabaritos: [] }), model: 'teste' } } },
    async saveBatch() { calls.push('save') },
    async finish() { calls.push('finish'); return 1 },
    async fail(_task, _execution, code) { calls.push(`fail:${code}`) },
    ...overrides,
  }
  return { deps, calls }
}

test('verifica ambos PDFs, renova lease e persiste antes da conclusão', async () => {
  const { deps, calls } = harness()
  assert.deepEqual(await runHistoricalWorkerOnce(deps), { status: 'completed', taskId: id, inserted: 1 })
  assert.deepEqual(calls, ['recover', 'reserve', 'renew', 'download:prova', 'download:gabarito', 'renew', 'renew', 'save', 'finish'])
})

test('tamanho opcional de lote controla leitura e preserva cobertura de páginas', async () => {
  const saved: Array<{ inicio: number; fim: number; total: number }> = []
  const base = harness()
  let generation = 0
  const { deps } = harness({
    batchPages: 1,
    async readPages(_bytes, start, count) {
      assert.equal(count, 1)
      return { pages: [{ pagina: start, texto: 'Questão 1: Enunciado.' }], totalPages: 2, nextPage: start === 1 ? 2 : null }
    },
    model: { async generate(prompt) {
      if (++generation === 1) return base.deps.model.generate(prompt)
      return { text: '{"questoes":[],"gabaritos":[]}', model: 'teste' }
    } },
    async saveBatch(value) { saved.push(value as { inicio: number; fim: number; total: number }) },
  })
  assert.equal((await runHistoricalWorkerOnce(deps)).status, 'completed')
  assert.deepEqual(saved.map(({ inicio, fim, total }) => ({ inicio, fim, total })),
    [{ inicio: 1, fim: 1, total: 2 }, { inicio: 2, fim: 2, total: 2 }])
})

test('tamanho invalido nao reserva tarefa e leitura acima do limite nao chama modelo', async () => {
  for (const batchPages of [0, 6, 1.5]) {
    const invalid = harness({ batchPages })
    await assert.rejects(runHistoricalWorkerOnce(invalid.deps))
    assert.deepEqual(invalid.calls, [])
  }
  const tooLarge = harness({ batchPages: 1, async readPages() {
    return { pages: [{ pagina: 1, texto: 'primeira' }, { pagina: 2, texto: 'segunda' }], totalPages: 2, nextPage: null }
  } })
  await assert.rejects(runHistoricalWorkerOnce(tooLarge.deps), /PDF_EXTRACTION/)
  assert.ok(!tooLarge.calls.includes('save') && !tooLarge.calls.includes('finish'))
})

test('hash divergente ou storage indisponível não chamam Gemini nem conclusão', async () => {
  for (const overrides of [
    { async download() { return new TextEncoder().encode('%PDF-corrupt') } },
    { async download() { throw new Error('storage') } },
  ]) {
    const { deps, calls } = harness(overrides)
    await assert.rejects(runHistoricalWorkerOnce(deps), /WORKER_FAILED/)
    assert.equal(calls.includes('finish'), false)
    assert.equal(calls.includes('save'), false)
    assert.equal(calls.some((call) => call.startsWith('fail:')), true)
  }
})

test('falha Gemini e lease perdido impedem escrita e propagam falha', async () => {
  const first = harness({ model: { async generate() { throw new Error('Gemini') } } })
  await assert.rejects(runHistoricalWorkerOnce(first.deps), /GEMINI_EXTRACTION/)
  assert.ok(first.calls.includes('fail:GEMINI_EXTRACTION'))
  assert.ok(!first.calls.includes('save'))
  const second = harness({ async renew() { throw new Error('lease') } })
  await assert.rejects(runHistoricalWorkerOnce(second.deps), /INVALID_TASK/)
  assert.ok(!second.calls.includes('save'))
})

test('sem tarefa retorna idle e erro de auditoria é explicitamente propagado', async () => {
  assert.deepEqual(await runHistoricalWorkerOnce(harness({ async reserve() { return null } }).deps), { status: 'idle' })
  const { deps } = harness({ async documents() { throw new Error('db') }, async fail() { throw new Error('audit') } })
  await assert.rejects(runHistoricalWorkerOnce(deps), /FAILURE_REPORT_FAILED/)
})

test('fallback opcional valida e persiste o modelo do provedor efetivo', async () => {
  const saved: unknown[] = []
  const base = harness()
  const { deps, calls } = harness({
    model: { async generate() { throw new GeminiGenerationError('indisponivel', {
      requestedModel: 'test', effectiveModel: 'test', attempts: 1, httpStatus: 503,
    }) } },
    fallbackModel: base.deps.model,
    async saveBatch(value) { saved.push(value); calls.push('save') },
  })
  assert.equal((await runHistoricalWorkerOnce(deps)).status, 'completed')
  assert.equal((saved[0] as { modelo: string }).modelo, 'groq:teste')
  assert.equal((saved[0] as { versao_prompt: string }).versao_prompt, 'banca-extracao-v2')
  assert.equal(calls.filter((call) => call === 'renew').length, 4)
})

test('resposta invalida do Gemini usa fallback; resposta invalida do fallback nao persiste', async () => {
  const base = harness()
  const good = harness({
    model: { async generate() { return { text: 'invalido', model: 'gemini' } } },
    fallbackModel: base.deps.model,
  })

  assert.equal((await runHistoricalWorkerOnce(good.deps)).status, 'completed')
  const bad = harness({
    model: { async generate() { return { text: 'invalido', model: 'gemini' } } },
    fallbackModel: { async generate() { return { text: '{"questoes":[]}', model: 'groq' } } },
  })
  await assert.rejects(runHistoricalWorkerOnce(bad.deps), /GROQ_EXTRACTION/)
  assert.ok(bad.calls.includes('fail:GROQ_EXTRACTION'))
  assert.ok(!bad.calls.includes('save') && !bad.calls.includes('finish'))
})

test('transcricao sem correspondencia na fonte aciona fallback e nao persiste resposta invalida', async () => {
  const base = harness()
  const invalid = { async generate() {
    return { text: JSON.stringify({ questoes: [{ numero: 1, enunciado: 'Texto inventado',
      alternativas: { A: null, B: null, C: null, D: null, E: null }, disciplina: null, assunto: null,
      origem: { pagina: 1, trecho: 'Enunciado.' }, incertezas: [] }], gabaritos: [] }), model: 'teste' }
  } }
  const recovered = harness({ model: invalid, fallbackModel: base.deps.model })
  assert.equal((await runHistoricalWorkerOnce(recovered.deps)).status, 'completed')
  const rejected = harness({ model: invalid, fallbackModel: invalid })
  await assert.rejects(runHistoricalWorkerOnce(rejected.deps), /GROQ_EXTRACTION/)
  assert.ok(!rejected.calls.includes('save') && !rejected.calls.includes('finish'))
})

test('nova tentativa opcional renova lease, revalida e nunca persiste falhas', async () => {
  const base = harness()
  let attempts = 0
  const invalid = JSON.stringify({ questoes: [{ numero: 1, enunciado: 'Inventado',
    alternativas: { A: null, B: null, C: null, D: null, E: null }, disciplina: null, assunto: null,
    origem: { pagina: 1, trecho: 'Enunciado.' }, incertezas: [] }], gabaritos: [] })
  const recovered = harness({
    retrySourceMismatch: true,
    model: { async generate(prompt) { if (++attempts === 1) return { text: invalid, model: 'teste' }; return base.deps.model.generate(prompt) } },
  })
  assert.equal((await runHistoricalWorkerOnce(recovered.deps)).status, 'completed')
  assert.equal(attempts, 2)
  assert.equal(recovered.calls.filter((call) => call === 'renew').length, 4)
  attempts = 0
  const rejected = harness({ retrySourceMismatch: true, model: { async generate() { attempts++; return { text: invalid, model: 'teste' } } } })
  await assert.rejects(runHistoricalWorkerOnce(rejected.deps), /GEMINI_EXTRACTION/)
  assert.equal(attempts, 2)
  assert.ok(!rejected.calls.includes('save') && !rejected.calls.includes('finish'))
  attempts = 0
  const disabled = harness({ model: { async generate() { attempts++; return { text: invalid, model: 'teste' } } } })
  await assert.rejects(runHistoricalWorkerOnce(disabled.deps), /GEMINI_EXTRACTION/)
  assert.equal(attempts, 1)
  let secondary = 0
  const fallback = harness({
    retrySourceMismatch: true,
    model: { async generate() { throw new GeminiGenerationError('indisponivel', {
      requestedModel: 'test', effectiveModel: 'test', attempts: 1, httpStatus: 503,
    }) } },
    fallbackModel: { async generate(prompt) {
      if (++secondary === 1) return { text: invalid, model: 'teste' }
      return base.deps.model.generate(prompt)
    } },
  })
  assert.equal((await runHistoricalWorkerOnce(fallback.deps)).status, 'completed')
  assert.equal(secondary, 2)
  let renewals = 0
  let fallbackCalls = 0
  attempts = 0
  const lostLease = harness({
    retrySourceMismatch: true,
    async renew() { if (++renewals === 3) throw new GeminiGenerationError('lease', {
      requestedModel: 'test', effectiveModel: 'test', attempts: 1, httpStatus: 503,
    }) },
    model: { async generate() { attempts++; return { text: invalid, model: 'teste' } } },
    fallbackModel: { async generate() { fallbackCalls++; throw new Error('invalido') } },
  })
  await assert.rejects(runHistoricalWorkerOnce(lostLease.deps), /LEASE_RENEWAL/)
  assert.equal(attempts, 1)
  assert.equal(fallbackCalls, 0)
  assert.ok(!lostLease.calls.includes('save'))
})

test('sem fallback erros nao sao mascarados e falha de lease impede chamada ao segundo provedor', async () => {
  const error = new GeminiGenerationError('falha', { requestedModel: 'x', effectiveModel: 'x', attempts: 1, httpStatus: 503 })
  const disabled = harness({ model: { async generate() { throw error } } })
  await assert.rejects(runHistoricalWorkerOnce(disabled.deps), /GEMINI_EXTRACTION/)
  let renewals = 0
  let fallbackCalls = 0
  const lostLease = harness({
    async renew() { if (++renewals === 3) throw new Error('lease') },
    model: { async generate() { throw error } },
    fallbackModel: { async generate() { fallbackCalls++; throw new Error('unexpected') } },
  })
  await assert.rejects(runHistoricalWorkerOnce(lostLease.deps), /LEASE_RENEWAL/)
  assert.equal(fallbackCalls, 0)
  assert.ok(!lostLease.calls.includes('save'))
})

test('diagnostico da falha Groq registra metadados sanitizados sem mensagem ou prompt', async () => {
  const fallback = harness({
    model: { async generate() {
      throw new GeminiGenerationError('indisponivel', {
        requestedModel: 'test', effectiveModel: 'test', attempts: 1, httpStatus: 503,
      })
    } },
    fallbackModel: { async generate() {
      throw new GroqGenerationError('falha contendo texto sensivel que nao deve ser registrado', {
        model: 'openai/gpt-oss-120b', httpStatus: 429, retryable: true,
      })
    } },
  })
  const original = console.error
  const entries: string[] = []
  console.error = (...args: unknown[]) => { entries.push(String(args[0])) }
  try {
    await assert.rejects(runHistoricalWorkerOnce(fallback.deps), /GROQ_EXTRACTION/)
  } finally {
    console.error = original
  }
  const diagnostic = entries.map((entry) => JSON.parse(entry)).find((entry) =>
    entry.event === 'BANCA_DNA_WORKER_FAILURE_DIAGNOSTIC')
  assert.ok(diagnostic)
  assert.equal(diagnostic.stage, 'GROQ_EXTRACTION')
  assert.equal(diagnostic.error_name, 'GroqGenerationError')
  assert.equal(diagnostic.model, 'openai/gpt-oss-120b')
  assert.equal(diagnostic.http_status, 429)
  assert.equal(diagnostic.retryable, true)
  assert.equal(JSON.stringify(diagnostic).includes('texto sensivel'), false)
  assert.ok(!fallback.calls.includes('save') && !fallback.calls.includes('finish'))
})
