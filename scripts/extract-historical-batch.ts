import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { validateHistoricalPdf, MAX_HISTORICAL_PDF_BYTES } from '../src/lib/banca-dna/historical-documents'
import { extractHistoricalBatch } from '../src/lib/banca-dna/historical-extraction'
import { historicalGemini } from '../src/lib/banca-dna/historical-gemini'
import { readHistoricalPdfBatch } from '../src/lib/banca-dna/historical-pdf'

async function main() {
  const [type, path, start, count, ...extra] = process.argv.slice(2)
  if ((type !== 'prova' && type !== 'gabarito') || !path || !start || !count || extra.length
      || !/^[1-9]\d*$/.test(start) || !/^[1-9]\d*$/.test(count)) {
    throw new Error('Uso: node --conditions=react-server --import tsx scripts\\extract-historical-batch.ts prova|gabarito arquivo.pdf pagina_inicial quantidade')
  }
  const metadata = await stat(path)
  if (!metadata.isFile() || metadata.size > MAX_HISTORICAL_PDF_BYTES) throw new Error('BANCA_DNA_INVALID_PDF')
  const buffer = await readFile(path)
  const file = await validateHistoricalPdf({
    name: basename(path), type: 'application/pdf', size: metadata.size,
    async arrayBuffer() { return Uint8Array.from(buffer).buffer },
  })
  const batch = await readHistoricalPdfBatch(file.bytes, Number(start), Number(count))
  const result = await extractHistoricalBatch(batch.pages, type, historicalGemini)
  process.stdout.write(`${JSON.stringify({
    tipo_documento: type, documento_sha256: file.sha256, paginas_totais: batch.totalPages,
    proxima_pagina: batch.nextPage, resultado: result,
  }, null, 2)}\n`)
}

void main().catch((error: unknown) => {
  console.error('Falha ao extrair lote histórico:', error instanceof Error ? error.message : 'Erro desconhecido')
  process.exitCode = 1
})
