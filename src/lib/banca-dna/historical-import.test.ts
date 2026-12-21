import assert from 'node:assert/strict'
import test from 'node:test'
import { createHistoricalImportService, IMPORT_PDF_LIMIT, type HistoricalImportRepository } from './historical-import'
import type { HistoricalFile } from './historical-documents'
import { runHistoricalWorkerOnce } from './historical-worker'

const id = '11111111-1111-4111-8111-111111111111'
const request = { id, banca: 'Banca', instituicao: 'Órgão', concurso: 'Concurso', ano: 2020, cargo: 'Cargo', disciplina: 'Disciplina' }
function file(text = '%PDF-example', overrides: Partial<HistoricalFile> = {}): HistoricalFile {
  const bytes = new TextEncoder().encode(text)
  return { name: 'documento.pdf', type: 'application/pdf', size: bytes.length, async arrayBuffer() { return bytes.buffer }, ...overrides }
}
function harness() {
  const objects = new Map<string, Uint8Array>()
  const events: string[] = []
  let storedData = ''
  const repository: HistoricalImportRepository = {
    async prepare(_admin, _id, data) {
      events.push('prepare')
      if (storedData && storedData !== JSON.stringify(data)) throw new Error('duplicate mismatch')
      storedData = JSON.stringify(data)
    },
    async upload(path, data) {
      events.push('upload')
      if (!objects.has(path)) objects.set(path, data)
    },
    async download(path) { events.push('download'); const value = objects.get(path); if (!value) throw new Error('missing'); return value },
    async complete() { events.push('complete'); return id },
    async enqueue() { events.push('enqueue'); return id },
  }
  const service = createHistoricalImportService({ async authorize() { events.push('auth'); return { id } }, repository: () => repository })
  return { service, repository, objects, events }
}

test('importa PDFs validados, confere bytes e registra antes de concluir; repetição é idempotente', async () => {
  const h = harness()
  assert.equal(await h.service.create(request, file(), file('%PDF-answers')), id)
  assert.equal(await h.service.create(request, file(), file('%PDF-answers')), id)
  assert.equal(h.objects.size, 2)
  assert.deepEqual(h.events.slice(0, 7), ['auth', 'prepare', 'upload', 'download', 'upload', 'download', 'complete'])
  assert.equal(await h.service.enqueue(id), id)
  await assert.rejects(h.service.create(request, file('%PDF-different'), file('%PDF-answers')), /duplicate mismatch/)
})

test('nega acesso antes de acessar o repositório', async () => {
  const service = createHistoricalImportService({
    async authorize(): Promise<{ id: string }> { throw new Error('unauthorized') },
    repository() { throw new Error('should not access') },
  })
  await assert.rejects(service.create(request, file(), file()), /unauthorized/)
  await assert.rejects(service.enqueue(id), /unauthorized/)
})

test('rejeita extensão, MIME, tamanho, assinatura, tamanho declarado e metadados inválidos', async () => {
  const h = harness()
  for (const invalid of [
    file('%PDF-example', { name: 'documento.txt' }), file('%PDF-example', { type: 'text/plain' }),
    file('%PDF-example', { size: IMPORT_PDF_LIMIT + 1 }), file('invalid data'),
    file('%PDF-example', { size: 9 }),
  ]) await assert.rejects(h.service.create(request, invalid, file()))
  await assert.rejects(h.service.create({ ...request, ano: 'invalid' }, file(), file()))
  assert.ok(!h.events.includes('prepare'))
})

test('falha de armazenamento ou hash divergente impede a conclusão', async () => {
  for (const failure of ['storage', 'hash']) {
    const h = harness()
    if (failure === 'storage') h.repository.upload = async () => { throw new Error('storage indisponível') }
    else h.repository.download = async () => new TextEncoder().encode('%PDF-examplf')
    await assert.rejects(h.service.create(request, file(), file('%PDF-answers')))
    assert.ok(!h.events.includes('complete'))
  }
})

test('retoma envio parcialmente concluído sem substituir objetos existentes', async () => {
  const h = harness()
  const upload = h.repository.upload
  let interrupted = false
  h.repository.upload = async (path, data) => {
    if (path.endsWith('gabarito.pdf') && !interrupted) {
      interrupted = true
      throw new Error('storage indisponível')
    }
    await upload(path, data)
  }
  await assert.rejects(h.service.create(request, file(), file('%PDF-answers')), /storage indisponível/)
  assert.equal(h.objects.size, 1)
  assert.ok(!h.events.includes('complete'))
  await h.service.create(request, file(), file('%PDF-answers'))
  assert.equal(h.objects.size, 2)
  assert.equal(h.events.filter((event) => event === 'complete').length, 1)
})

test('documentos do cadastro podem ser consumidos pelo worker sem modificar a fila', async () => {
  const h = harness()
  let metadata: { prova: { sha256: string; tamanho: number }; gabarito: { sha256: string; tamanho: number } } | undefined
  const prepare = h.repository.prepare
  h.repository.prepare = async (admin, token, data) => {
    await prepare(admin, token, data)
    metadata = data as typeof metadata
  }
  await h.service.create(request, file(), file('%PDF-answers'))
  const imported = metadata
  assert.ok(imported)
  const docs = (['prova', 'gabarito'] as const).map((tipo) => ({
    id, tipo, caminho_privado: `${id}/${tipo}.pdf`, sha256: imported[tipo].sha256, tamanho_bytes: imported[tipo].tamanho,
  }))
  const result = await runHistoricalWorkerOnce({
    async recover() {}, async reserve() { return { id, execucao_id: id, prova_id: id, operacao: 'extrair_prova' } },
    async renew() {}, async documents() { return docs }, download: h.repository.download,
    async readPages() { return { pages: [{ pagina: 1, texto: 'Questão 1: Enunciado.' }], totalPages: 1, nextPage: null } },
    model: { async generate() { return { text: JSON.stringify({ questoes: [{ numero: 1, enunciado: 'Enunciado.',
      alternativas: { A: null, B: null, C: null, D: null, E: null }, disciplina: null, assunto: null,
      origem: { pagina: 1, trecho: 'Enunciado.' }, incertezas: [] }], gabaritos: [] }), model: 'teste' } } },
    async saveBatch() {}, async finish() { return 1 }, async fail() { throw new Error('unexpected failure') },
  })
  assert.equal(result.status, 'completed')
})
