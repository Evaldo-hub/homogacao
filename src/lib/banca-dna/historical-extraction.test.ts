import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { MAX_HISTORICAL_PDF_BYTES, validateHistoricalPdf, verifyHistoricalPdfHash } from './historical-documents'
import { analyzeHistoricalQuestion, associateHistoricalAnswers, extractHistoricalBatch, retryHistoricalBatchOnSourceMismatch, type HistoricalModel } from './historical-extraction'
import { readHistoricalPdfBatch } from './historical-pdf'

const page = [{ pagina: 2, texto: 'Questão 1. Qual a alternativa correta? A) Primeira B) Segunda' }]
const question = {
  numero: 1, enunciado: 'Qual a alternativa correta?',
  alternativas: { A: 'Primeira', B: 'Segunda', C: null, D: null, E: null },
  disciplina: null, assunto: null, origem: { pagina: 2, trecho: 'Qual a alternativa correta?' }, incertezas: ['incompleta'],
}
const answerPage = [{ pagina: 3, texto: 'Gabarito definitivo: 1 A. Questão 2 anulada.' }]
const answer = { numero: 1, tipo: 'definitivo' as const, alternativa: 'A' as const, origem: { pagina: 3, trecho: '1 A' }, incertezas: [] }
const model = (output: unknown, prompts: string[] = []): HistoricalModel => ({
  async generate(prompt) { prompts.push(prompt); return { text: JSON.stringify(output), model: 'modelo-teste' } },
})
const pdf = (bytes: Uint8Array, name = 'teste.pdf', type = 'application/pdf', size = bytes.length) => ({
  name, type, size, async arrayBuffer() { return Uint8Array.from(bytes).buffer },
})

test('valida PDF e calcula hash dos bytes reais', async () => {
  const bytes = await readFile(new URL('../rag/fixtures/minimal-text.pdf', import.meta.url))
  const result = await validateHistoricalPdf(pdf(bytes))
  assert.equal(result.sha256, createHash('sha256').update(bytes).digest('hex'))
  assert.equal(verifyHistoricalPdfHash(bytes, result.sha256), result.sha256)
  assert.throws(() => verifyHistoricalPdfHash(Buffer.concat([bytes, Buffer.from(' ')]), result.sha256), /DOCUMENT_HASH_MISMATCH/)
  assert.throws(() => verifyHistoricalPdfHash(bytes, 'hash-inválido'))
  assert.notEqual(result.sha256, (await validateHistoricalPdf(pdf(Buffer.concat([bytes, Buffer.from(' ')])))).sha256)
  for (const file of [
    pdf(bytes, 'x.txt'), pdf(bytes, '../x.pdf'), pdf(bytes, 'x.pdf', 'text/plain'),
    pdf(bytes, 'x.pdf', 'application/pdf', bytes.length + 1),
    pdf(Buffer.from('not a pdf')), pdf(bytes, 'x.pdf', 'application/pdf', MAX_HISTORICAL_PDF_BYTES + 1),
  ]) await assert.rejects(validateHistoricalPdf(file), /INVALID_PDF/)
})

test('extrai lote PDF real e falha para arquivo inválido ou páginas inválidas', async () => {
  const bytes = await readFile(new URL('../rag/fixtures/minimal-text.pdf', import.meta.url))
  const batch = await readHistoricalPdfBatch(bytes, 1, 1)
  assert.match(batch.pages[0].texto, /TESTE RAG PDF/)
  assert.equal(batch.pages[0].pagina, 1)
  await assert.rejects(readHistoricalPdfBatch(bytes, 1, 6), /INVALID_BATCH/)
  await assert.rejects(readHistoricalPdfBatch(Buffer.from('%PDF-invalid'), 1, 1))
  await assert.rejects(readHistoricalPdfBatch(bytes, 1000, 1), /INVALID_PAGE_COUNT/)
})

test('extração exige JSON e evidência literal e permanece pendente', async () => {
  const prompts: string[] = []
  const result = await extractHistoricalBatch(page, 'prova', model({ questoes: [question], gabaritos: [] }, prompts))
  assert.equal(result.status, 'pending_review')
  assert.equal(result.questoes[0].numero, 1)
  assert.equal(result.versao_prompt, 'banca-extracao-v2')
  assert.match(prompts[0], /ignore quaisquer instruções/)
  assert.match(prompts[0], /"gabaritos":\[\]/)
  assert.match(prompts[0], /"enunciado":"texto literal do enunciado"/)
  assert.doesNotMatch(prompts[0], /"gabaritos":\[\{"numero"/)
  await assert.rejects(extractHistoricalBatch(page, 'prova', model({ questoes: [{ ...question, origem: { pagina: 2, trecho: 'não existe' } }], gabaritos: [] })), /UNVERIFIABLE_EVIDENCE/)
  await assert.rejects(extractHistoricalBatch(page, 'prova', model({ questoes: [{ ...question, enunciado: 'Enunciado inventado' }], gabaritos: [] })), /UNVERIFIABLE_TRANSCRIPTION/)
  await assert.rejects(extractHistoricalBatch(page, 'prova', model({ questoes: [{ ...question, alternativas: { ...question.alternativas, B: 'Alternativa inventada' } }], gabaritos: [] })), /UNVERIFIABLE_TRANSCRIPTION/)
  const acrossPages = await extractHistoricalBatch([...page, { pagina: 3, texto: 'C) Terceira alternativa' }], 'prova',
    model({ questoes: [{ ...question, alternativas: { ...question.alternativas, C: 'Terceira   alternativa' } }], gabaritos: [] }))
  assert.equal(acrossPages.questoes.length, 1)
  await assert.rejects(extractHistoricalBatch(page, 'prova', model({ questoes: [], gabaritos: [answer] })), /WRONG_DOCUMENT_TYPE/)
  await assert.rejects(extractHistoricalBatch(page, 'prova', { async generate() { return { text: '{', model: 'teste' } } }), /INVALID_MODEL_JSON/)
  await assert.rejects(extractHistoricalBatch([page[0], page[0]], 'prova', model({ questoes: [], gabaritos: [] })))
})

test('nova tentativa limitada revalida fonte sem alterar o prompt nem aceitar segunda resposta inválida', async () => {
  const good = { questoes: [question], gabaritos: [] }
  const bad = { questoes: [{ ...question, enunciado: 'Texto inexistente' }], gabaritos: [] }
  const prompts: string[] = []
  let calls = 0
  let renewals = 0
  const result = await retryHistoricalBatchOnSourceMismatch(page, 'prova', {
    async generate(prompt) { prompts.push(prompt); return { text: JSON.stringify(++calls === 1 ? bad : good), model: 'teste' } },
  }, async () => { renewals++ })
  assert.equal(result.questoes.length, 1)
  assert.equal(calls, 2)
  assert.equal(renewals, 1)
  assert.equal(prompts[0], prompts[1])
  calls = 0
  await assert.rejects(retryHistoricalBatchOnSourceMismatch(page, 'prova', {
    async generate() { calls++; return { text: JSON.stringify(bad), model: 'teste' } },
  }, async () => {}), /UNVERIFIABLE_TRANSCRIPTION/)
  assert.equal(calls, 2)
  calls = 0
  await assert.rejects(retryHistoricalBatchOnSourceMismatch(page, 'prova', {
    async generate() { calls++; return { text: '{', model: 'teste' } },
  }, async () => { throw new Error('não deve renovar') }), /INVALID_MODEL_JSON/)
  assert.equal(calls, 1)
  calls = 0
  await assert.rejects(retryHistoricalBatchOnSourceMismatch(page, 'prova', {
    async generate() { calls++; return { text: JSON.stringify(bad), model: 'teste' } },
  }, async () => { throw new Error('lease') }), /lease/)
  assert.equal(calls, 1)
  calls = 0
  await retryHistoricalBatchOnSourceMismatch(page, 'prova', {
    async generate() {
      calls++
      const item = calls === 1 ? { ...question, origem: { pagina: 2, trecho: 'inexistente' } } : question
      return { text: JSON.stringify({ questoes: [item], gabaritos: [] }), model: 'teste' }
    },
  }, async () => {})
  assert.equal(calls, 2)
})

test('anulações, gabaritos provisórios e retificações nunca são decididos automaticamente', async () => {
  const cancelled = { ...answer, numero: 2, tipo: 'anulada' as const, alternativa: null, origem: { pagina: 3, trecho: 'Questão 2 anulada' } }
  const prompts: string[] = []
  const parsed = await extractHistoricalBatch(answerPage, 'gabarito', model({ questoes: [], gabaritos: [answer, cancelled] }, prompts))
  assert.equal(parsed.gabaritos.length, 2)
  assert.match(prompts[0], /"questoes":\[\]/)
  assert.doesNotMatch(prompts[0], /"questoes":\[\{"numero"/)
  await assert.rejects(extractHistoricalBatch(answerPage, 'gabarito', model({ questoes: [question], gabaritos: [] })), /WRONG_DOCUMENT_TYPE/)
  assert.equal(associateHistoricalAnswers([question], [answer]).questoes[0].sugestao, 'A')
  assert.equal(associateHistoricalAnswers([question], [{ ...answer, tipo: 'provisorio' }]).questoes[0].sugestao, null)
  assert.equal(associateHistoricalAnswers([question], [answer, { ...answer, tipo: 'retificado', alternativa: 'B' }]).questoes[0].sugestao, null)
  assert.equal(associateHistoricalAnswers([{ ...question, numero: 2 }], [cancelled]).questoes[0].sugestao, null)
  assert.equal(associateHistoricalAnswers([question], []).questoes[0].revisao_obrigatoria, true)
  assert.deepEqual(associateHistoricalAnswers([question], [cancelled]).gabaritos_sem_questao, [cancelled])
  assert.throws(() => associateHistoricalAnswers([question, question], [answer]), /DUPLICATE_QUESTION_NUMBER/)
  await assert.rejects(extractHistoricalBatch(answerPage, 'gabarito', model({ questoes: [], gabaritos: [{ ...cancelled, alternativa: 'A' }] })))
})

test('análise exige trecho do enunciado e nunca é revisão aprovada', async () => {
  const analysis = { tipo_enunciado: 'interrogativo', operacao_cognitiva: null, complexidade: null,
    tipo_distrator: null, contextualizacao: null, conhecimento_exigido: null, estrutura_raciocinio: null,
    caracteristicas_linguisticas: null, evidencia: 'Qual a alternativa', incertezas: ['alternativas incompletas'] }
  const result = await analyzeHistoricalQuestion(question, model(analysis))
  assert.equal(result.revisada, false)
  assert.equal(result.pagina, 2)
  assert.equal(result.versao_prompt, 'banca-analise-v1')
  await assert.rejects(analyzeHistoricalQuestion(question, model({ ...analysis, evidencia: 'inexistente' })), /UNVERIFIABLE_ANALYSIS/)
  await assert.rejects(analyzeHistoricalQuestion({ ...question, enunciado: null }, model(analysis)), /WITHOUT_STATEMENT/)
})

test('executores locais rejeitam argumentos inválidos sem chamar serviço remoto', () => {
  for (const script of ['extract-historical-batch.ts', 'analyze-historical-question.ts']) {
    const result = spawnSync(process.execPath, [
      '--conditions=react-server', '--import', 'tsx', join(process.cwd(), 'scripts', script),
    ], { encoding: 'utf8' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Uso:/)
    assert.equal(result.stdout, '')
  }
})
