import { createHash } from 'node:crypto'
import { z } from 'zod'

export const MAX_HISTORICAL_PDF_BYTES = 20 * 1024 * 1024
export const MAX_HISTORICAL_PDF_PAGES = 1000
export const MAX_HISTORICAL_BATCH_PAGES = 5

export interface HistoricalFile {
  name: string
  type: string
  size: number
  arrayBuffer(): Promise<ArrayBuffer>
}

export async function validateHistoricalPdf(file: HistoricalFile) {
  if (!file.name || file.name !== file.name.trim() || /[/\\\0]/u.test(file.name)
      || !file.name.toLowerCase().endsWith('.pdf')
      || (file.type !== '' && file.type.toLowerCase() !== 'application/pdf')
      || !Number.isSafeInteger(file.size) || file.size < 8 || file.size > MAX_HISTORICAL_PDF_BYTES) {
    throw new Error('BANCA_DNA_INVALID_PDF')
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes.length !== file.size || new TextDecoder('ascii').decode(bytes.subarray(0, 5)) !== '%PDF-') {
    throw new Error('BANCA_DNA_INVALID_PDF')
  }
  return { bytes, sha256: createHash('sha256').update(bytes).digest('hex') }
}

export function verifyHistoricalPdfHash(bytes: Uint8Array, expectedSha256: string) {
  const expected = z.string().regex(/^[a-f0-9]{64}$/).parse(expectedSha256)
  const actual = createHash('sha256').update(bytes).digest('hex')
  if (actual !== expected) throw new Error('BANCA_DNA_DOCUMENT_HASH_MISMATCH')
  return actual
}

export const documentPageSchema = z.object({
  pagina: z.number().int().positive().max(MAX_HISTORICAL_PDF_PAGES),
  texto: z.string().trim().min(1).max(30000),
}).strict()

export const pageBatchSchema = z.array(documentPageSchema).min(1).max(MAX_HISTORICAL_BATCH_PAGES)
  .superRefine((pages, ctx) => {
    if (new Set(pages.map((page) => page.pagina)).size !== pages.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Páginas duplicadas.' })
    }
  })

export type HistoricalPage = z.infer<typeof documentPageSchema>
