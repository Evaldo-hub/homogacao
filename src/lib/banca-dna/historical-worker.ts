import { z } from 'zod'
import { GeminiGenerationError } from '@/lib/ai/gemini'
import { MAX_HISTORICAL_BATCH_PAGES, MAX_HISTORICAL_PDF_BYTES, pageBatchSchema, verifyHistoricalPdfHash, type HistoricalPage } from './historical-documents'
import type { HistoricalModel } from './historical-extraction'
import { extractHistoricalBatch, retryHistoricalBatchOnSourceMismatch } from './historical-extraction'

const taskSchema = z.object({
  id: z.string().uuid(), execucao_id: z.string().uuid(), prova_id: z.string().uuid(),
  operacao: z.literal('extrair_prova'),
}).passthrough()
const documentSchema = z.object({
  id: z.string().uuid(), tipo: z.enum(['prova', 'gabarito']), caminho_privado: z.string().min(1),
  sha256: z.string().regex(/^[a-f0-9]{64}$/), tamanho_bytes: z.number().int().min(8).max(MAX_HISTORICAL_PDF_BYTES),
}).passthrough()

export interface HistoricalWorkerDependencies {
  recover(): Promise<void>
  reserve(): Promise<unknown>
  renew(task: string, execution: string): Promise<void>
  documents(exam: string): Promise<unknown>
  download(path: string): Promise<Uint8Array>
  readPages(bytes: Uint8Array, start: number, count: number): Promise<{ pages: HistoricalPage[]; totalPages: number; nextPage: number | null }>
  model: HistoricalModel
  fallbackModel?: HistoricalModel
  retrySourceMismatch?: boolean
  batchPages?: number
  saveBatch(input: unknown): Promise<void>
  finish(input: unknown): Promise<number>
  fail(task: string, execution: string, code: string): Promise<void>
}

export async function runHistoricalWorkerOnce(deps: HistoricalWorkerDependencies) {
  const batchPages = z.number().int().min(1).max(MAX_HISTORICAL_BATCH_PAGES).parse(deps.batchPages ?? MAX_HISTORICAL_BATCH_PAGES)
  await deps.recover()
  const raw = await deps.reserve()
  if (raw === null) return { status: 'idle' as const }
  const identity = z.object({ id: z.string().uuid(), execucao_id: z.string().uuid() }).passthrough().parse(raw)
  let stage = 'INVALID_TASK'
  try {
    const task = taskSchema.parse(raw)
    await deps.renew(task.id, task.execucao_id)
    stage = 'DOCUMENT_METADATA'
    const documents = z.array(documentSchema).parse(await deps.documents(task.prova_id))
    const exam = documents.filter((document) => document.tipo === 'prova')
    const answers = documents.filter((document) => document.tipo === 'gabarito')
    if (exam.length !== 1 || answers.length !== 1) throw new Error('DOCUMENT_COUNT')
    stage = 'DOCUMENT_DOWNLOAD'
    const examBytes = await deps.download(exam[0].caminho_privado)
    const answerBytes = await deps.download(answers[0].caminho_privado)
    stage = 'DOCUMENT_INTEGRITY'
    for (const [bytes, document] of [[examBytes, exam[0]], [answerBytes, answers[0]]] as const) {
      if (bytes.length !== document.tamanho_bytes
          || new TextDecoder('ascii').decode(bytes.subarray(0, 5)) !== '%PDF-') throw new Error('DOCUMENT_INVALID')
      verifyHistoricalPdfHash(bytes, document.sha256)
    }
    let page = 1
    for (;;) {
      stage = 'LEASE_RENEWAL'
      await deps.renew(task.id, task.execucao_id)
      stage = 'PDF_EXTRACTION'
      const batch = await deps.readPages(examBytes, page, batchPages)
      if (batch.pages.length === 0 || batch.pages.length > batchPages || batch.pages[0].pagina !== page
          || batch.pages.some((value, index) => value.pagina !== page + index)
          || (batch.nextPage !== null && batch.nextPage !== page + batch.pages.length)
          || (batch.nextPage === null && page + batch.pages.length - 1 !== batch.totalPages)) throw new Error('INVALID_PDF_BATCH')
      const pages = pageBatchSchema.parse(batch.pages)
      stage = 'GEMINI_EXTRACTION'
      let result: Awaited<ReturnType<typeof extractHistoricalBatch>>
      let provider = 'gemini'
      async function extract(model: HistoricalModel, extractionStage: string) {
        if (!deps.retrySourceMismatch) return extractHistoricalBatch(pages, 'prova', model)
        return retryHistoricalBatchOnSourceMismatch(pages, 'prova', model, async () => {
          console.warn(JSON.stringify({ event: 'BANCA_DNA_SOURCE_VALIDATION_RETRY', provider }))
          stage = 'LEASE_RENEWAL'
          await deps.renew(task.id, task.execucao_id)
          stage = extractionStage
        })
      }
      try {
        result = await extract(deps.model, 'GEMINI_EXTRACTION')
      } catch (error) {
        if (stage === 'LEASE_RENEWAL') throw error
        const validationFailure = error instanceof z.ZodError
          || (error instanceof Error && ['BANCA_DNA_INVALID_MODEL_JSON', 'BANCA_DNA_UNVERIFIABLE_EVIDENCE',
            'BANCA_DNA_UNVERIFIABLE_TRANSCRIPTION', 'BANCA_DNA_WRONG_DOCUMENT_TYPE'].includes(error.message))
        if (!deps.fallbackModel || (!(error instanceof GeminiGenerationError) && !validationFailure)) throw error
        console.warn(JSON.stringify({ event: 'BANCA_DNA_PROVIDER_FALLBACK', provider: 'gemini',
          classification: validationFailure ? 'INVALID_RESPONSE' : 'GENERATION_FAILED',
          http_status: error instanceof GeminiGenerationError ? error.httpStatus : undefined }))
        stage = 'LEASE_RENEWAL'
        await deps.renew(task.id, task.execucao_id)
        provider = 'groq'
        stage = 'GROQ_EXTRACTION'
        result = await extract(deps.fallbackModel, 'GROQ_EXTRACTION')
      }
      stage = 'LEASE_RENEWAL'
      await deps.renew(task.id, task.execucao_id)
      stage = 'BATCH_PERSISTENCE'
      await deps.saveBatch({
        tarefa: task.id, execucao: task.execucao_id, documento: exam[0].id, sha256: exam[0].sha256,
        inicio: page, fim: page + batch.pages.length - 1, total: batch.totalPages, modelo: `${provider}:${result.model}`,
        versao_prompt: result.versao_prompt,
        resultado: { questoes: result.questoes, gabaritos: result.gabaritos },
      })
      if (batch.nextPage === null) break
      page = batch.nextPage
    }
    stage = 'FINALIZATION'
    const count = await deps.finish({ tarefa: task.id, execucao: task.execucao_id })
    return { status: 'completed' as const, taskId: task.id, inserted: count }
  } catch (error) {
    logHistoricalWorkerFailure(stage, error)
    try { await deps.fail(identity.id, identity.execucao_id, stage) }
    catch (failure) {
      throw new AggregateError([error, failure], `BANCA_DNA_WORKER_FAILURE_REPORT_FAILED:${stage}`)
    }
    throw new Error(`BANCA_DNA_WORKER_FAILED:${stage}`, { cause: error })
  }
}

function logHistoricalWorkerFailure(stage: string, error: unknown) {
  const cause = error instanceof Error && 'cause' in error ? error.cause : error
  const name = cause instanceof Error ? cause.name : 'UnknownError'
  const allowedCodes = new Set([
    'BANCA_DNA_INVALID_MODEL_JSON',
    'BANCA_DNA_UNVERIFIABLE_EVIDENCE',
    'BANCA_DNA_UNVERIFIABLE_TRANSCRIPTION',
    'BANCA_DNA_WRONG_DOCUMENT_TYPE',
  ])
  const code = cause instanceof Error && allowedCodes.has(cause.message)
    ? cause.message
    : cause instanceof Error && cause.message === 'GROQ_API_KEY não configurada.'
      ? 'GROQ_API_KEY_MISSING'
      : undefined
  const details = cause && typeof cause === 'object' && 'details' in cause
    ? (cause as { details?: unknown }).details
    : undefined
  const metadata = details && typeof details === 'object'
    ? details as { model?: unknown; httpStatus?: unknown; retryable?: unknown }
    : undefined
  const model = typeof metadata?.model === 'string' && /^[a-zA-Z0-9._/-]{1,100}$/.test(metadata.model)
    ? metadata.model
    : undefined
  const httpStatus = typeof metadata?.httpStatus === 'number'
    && Number.isInteger(metadata.httpStatus) && metadata.httpStatus >= 100 && metadata.httpStatus <= 599
    ? metadata.httpStatus
    : undefined
  const retryable = typeof metadata?.retryable === 'boolean' ? metadata.retryable : undefined

  console.error(JSON.stringify({
    event: 'BANCA_DNA_WORKER_FAILURE_DIAGNOSTIC',
    stage,
    error_name: name.slice(0, 80),
    ...(code ? { error_code: code } : {}),
    ...(model ? { model } : {}),
    ...(httpStatus ? { http_status: httpStatus } : {}),
    ...(retryable !== undefined ? { retryable } : {}),
  }))
}
