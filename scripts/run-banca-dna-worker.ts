import { z } from 'zod'
import { createAdminClient } from '../src/lib/supabase/admin-core'
import { createExtractionPersistence } from '../src/lib/banca-dna/extraction-persistence'
import { historicalGemini } from '../src/lib/banca-dna/historical-gemini'
import { historicalGroq } from '../src/lib/banca-dna/historical-provider'
import { readHistoricalPdfBatch } from '../src/lib/banca-dna/historical-pdf'
import { runHistoricalWorkerOnce } from '../src/lib/banca-dna/historical-worker'
import { MAX_HISTORICAL_PDF_BYTES } from '../src/lib/banca-dna/historical-documents'
import { assertHistoricalBucket, HISTORICAL_BUCKET } from '../src/lib/banca-dna/historical-bucket'

async function main() {
  if (process.argv.length !== 2) throw new Error('Uso: node --conditions=react-server --import tsx scripts\\run-banca-dna-worker.ts')
  const fallbackSetting = process.env.BANCA_DNA_GROQ_FALLBACK_ENABLED
  if (fallbackSetting !== undefined && fallbackSetting !== 'true' && fallbackSetting !== 'false') {
    throw new Error('BANCA_DNA_GROQ_FALLBACK_INVALID')
  }
  if (fallbackSetting === 'true' && !process.env.GROQ_API_KEY?.trim()) {
    throw new Error('BANCA_DNA_GROQ_KEY_MISSING')
  }
  const retrySetting = process.env.BANCA_DNA_SOURCE_RETRY_ENABLED
  if (retrySetting !== undefined && retrySetting !== 'true' && retrySetting !== 'false') {
    throw new Error('BANCA_DNA_SOURCE_RETRY_INVALID')
  }
  const batchPagesSetting = process.env.BANCA_DNA_BATCH_PAGES
  if (batchPagesSetting !== undefined && !/^[1-5]$/.test(batchPagesSetting)) {
    throw new Error('BANCA_DNA_BATCH_PAGES_INVALID')
  }
  const db = createAdminClient()
  const persistence = createExtractionPersistence(db)
  let bucketVerified = false
  async function rpc(name: string, args: Record<string, unknown> = {}) {
    const { data, error } = await db.rpc(name, args)
    if (error) throw new Error(`BANCA_DNA_RPC_FAILED:${name}`)
    return data
  }
  const result = await runHistoricalWorkerOnce({
    async recover() { await rpc('banca_dna_recuperar_tarefas') },
    async reserve() { return rpc('banca_dna_reservar_tarefa', { p_operacao: 'extrair_prova' }) },
    async renew(task, execution) { await rpc('banca_dna_renovar_lease', { p_id: task, p_execucao: execution }) },
    async documents(exam) {
      const { data, error } = await db.from('banca_dna_documentos')
        .select('id,tipo,caminho_privado,sha256,tamanho_bytes').eq('prova_id', exam).limit(3)
      if (error) throw new Error('BANCA_DNA_DOCUMENT_QUERY_FAILED')
      return data
    },
    async download(path) {
      if (!bucketVerified) {
        const { data: bucket, error } = await db.storage.getBucket(HISTORICAL_BUCKET)
        if (error || !bucket) throw new Error('BANCA_DNA_PRIVATE_BUCKET_UNAVAILABLE')
        assertHistoricalBucket(bucket)
        bucketVerified = true
      }
      const { data, error } = await db.storage.from(HISTORICAL_BUCKET).download(path)
      if (error || !data || data.size > MAX_HISTORICAL_PDF_BYTES) throw new Error('BANCA_DNA_STORAGE_DOWNLOAD_FAILED')
      return new Uint8Array(await data.arrayBuffer())
    },
    readPages: readHistoricalPdfBatch,
    model: historicalGemini,
    fallbackModel: fallbackSetting === 'true' ? historicalGroq : undefined,
    retrySourceMismatch: retrySetting === 'true',
    batchPages: batchPagesSetting === undefined ? undefined : Number(batchPagesSetting),
    saveBatch: persistence.saveBatch,
    finish: persistence.finish,
    async fail(task, execution, code) {
      z.string().regex(/^[A-Z0-9_]{1,100}$/).parse(code)
      await rpc('banca_dna_finalizar_tarefa', { p_id: task, p_execucao: execution, p_erro: code })
    },
  })
  console.log(JSON.stringify({ event: 'BANCA_DNA_WORKER_RESULT', ...result }))
}

void main().catch((error: unknown) => {
  console.error(JSON.stringify({ event: 'BANCA_DNA_WORKER_ERROR', error: error instanceof Error ? error.message : 'UNKNOWN' }))
  process.exitCode = 1
})
