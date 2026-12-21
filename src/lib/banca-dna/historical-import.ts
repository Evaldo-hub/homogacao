import { z } from 'zod'
import { validateHistoricalPdf, verifyHistoricalPdfHash, type HistoricalFile } from './historical-documents'

export const IMPORT_PDF_LIMIT = 10 * 1024 * 1024
const text = z.string().trim().min(1).max(255)
const inputSchema = z.object({
  id: z.string().uuid().transform((value) => value.toLowerCase()), banca: text, instituicao: text, concurso: text, cargo: text, disciplina: text,
  ano: z.coerce.number().int().min(1900).max(2200),
}).strict()

export interface HistoricalImportRepository {
  prepare(admin: string, id: string, data: object): Promise<void>
  upload(path: string, bytes: Uint8Array): Promise<void>
  download(path: string): Promise<Uint8Array>
  complete(admin: string, id: string): Promise<string>
  enqueue(admin: string, exam: string): Promise<string>
}

export function createHistoricalImportService(deps: {
  authorize(): Promise<{ id: string }>
  repository(): HistoricalImportRepository
}) {
  return {
    async create(raw: unknown, exam: HistoricalFile, answers: HistoricalFile) {
      const admin = await deps.authorize()
      const input = inputSchema.parse(raw)
      for (const file of [exam, answers]) {
        if (!file || file.type.toLowerCase() !== 'application/pdf' || file.size > IMPORT_PDF_LIMIT
            || file.name.length > 255) throw new Error('BANCA_DNA_INVALID_PDF')
      }
      const [examPdf, answerPdf] = await Promise.all([validateHistoricalPdf(exam), validateHistoricalPdf(answers)])
      const repo = deps.repository()
      const metadata = {
        banca: input.banca, instituicao: input.instituicao, concurso: input.concurso,
        ano: input.ano, cargo: input.cargo, disciplina: input.disciplina,
        prova: { nome: exam.name, sha256: examPdf.sha256, tamanho: examPdf.bytes.length },
        gabarito: { nome: answers.name, sha256: answerPdf.sha256, tamanho: answerPdf.bytes.length },
      }
      await repo.prepare(admin.id, input.id, metadata)
      for (const [type, pdf] of [['prova', examPdf], ['gabarito', answerPdf]] as const) {
        const path = `${input.id}/${type}.pdf`
        await repo.upload(path, pdf.bytes)
        const stored = await repo.download(path)
        if (stored.length !== pdf.bytes.length) throw new Error('BANCA_DNA_DOCUMENT_SIZE_MISMATCH')
        verifyHistoricalPdfHash(stored, pdf.sha256)
      }
      return z.string().uuid().parse(await repo.complete(admin.id, input.id))
    },
    async enqueue(raw: unknown) {
      const admin = await deps.authorize()
      const exam = z.string().uuid().parse(raw)
      return z.string().uuid().parse(await deps.repository().enqueue(admin.id, exam))
    },
  }
}
