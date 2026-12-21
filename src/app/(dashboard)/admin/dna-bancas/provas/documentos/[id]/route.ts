import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireAdmin } from '@/lib/supabase/require-admin'
import { HISTORICAL_BUCKET } from '@/lib/banca-dna/historical-import-server'
import { assertHistoricalBucket } from '@/lib/banca-dna/historical-bucket'
import { MAX_HISTORICAL_PDF_BYTES, verifyHistoricalPdfHash } from '@/lib/banca-dna/historical-documents'

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  await requireAdmin()
  const id = z.string().uuid().safeParse((await context.params).id)
  if (!id.success) return new Response('Documento não encontrado', { status: 404 })
  const db = createAdminClient()
  const { data: doc, error } = await db.from('banca_dna_documentos')
    .select('caminho_privado,sha256,tamanho_bytes').eq('id', id.data).maybeSingle()
  if (error) throw new Error('BANCA_DNA_DOCUMENT_QUERY_FAILED')
  if (!doc) return new Response('Documento não encontrado', { status: 404 })
  const { data: bucket, error: bucketError } = await db.storage.getBucket(HISTORICAL_BUCKET)
  if (bucketError || !bucket) throw new Error('BANCA_DNA_PRIVATE_BUCKET_UNAVAILABLE')
  assertHistoricalBucket(bucket)
  const { data, error: downloadError } = await db.storage.from(HISTORICAL_BUCKET).download(doc.caminho_privado)
  if (downloadError || !data || data.size !== doc.tamanho_bytes || data.size > MAX_HISTORICAL_PDF_BYTES) {
    throw new Error('BANCA_DNA_STORAGE_DOWNLOAD_FAILED')
  }
  const bytes = new Uint8Array(await data.arrayBuffer())
  verifyHistoricalPdfHash(bytes, doc.sha256)
  return new Response(bytes, { headers: {
    'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="documento.pdf"',
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
  } })
}
