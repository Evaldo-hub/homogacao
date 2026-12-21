import 'server-only'

import type { TextItem } from 'pdfjs-dist/types/src/display/api'
import { reconstructPdfPageText } from '@/lib/rag/pdf-extractor'
import { MAX_HISTORICAL_BATCH_PAGES, MAX_HISTORICAL_PDF_PAGES, type HistoricalPage } from './historical-documents'

function isTextItem(item: unknown): item is TextItem {
  return typeof item === 'object' && item !== null && 'str' in item
}

export async function readHistoricalPdfBatch(bytes: Uint8Array, startPage: number, count: number) {
  if (!Number.isSafeInteger(startPage) || startPage < 1 || !Number.isSafeInteger(count)
      || count < 1 || count > MAX_HISTORICAL_BATCH_PAGES) throw new Error('BANCA_DNA_INVALID_BATCH')
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = getDocument({ data: Uint8Array.from(bytes), isEvalSupported: false, useSystemFonts: false })
  try {
    const pdf = await task.promise
    if (pdf.numPages > MAX_HISTORICAL_PDF_PAGES || startPage > pdf.numPages) {
      throw new Error('BANCA_DNA_INVALID_PAGE_COUNT')
    }
    const pages: HistoricalPage[] = []
    for (let number = startPage; number <= Math.min(pdf.numPages, startPage + count - 1); number += 1) {
      const page = await pdf.getPage(number)
      try {
        const content = await page.getTextContent()
        const text = reconstructPdfPageText(content.items.filter(isTextItem))
        if (!text.trim()) throw new Error(`BANCA_DNA_PAGE_WITHOUT_TEXT:${number}`)
        if (text.length > 30000) throw new Error(`BANCA_DNA_PAGE_TOO_LARGE:${number}`)
        pages.push({ pagina: number, texto: text })
      } finally {
        page.cleanup()
      }
    }
    return { pages, totalPages: pdf.numPages, nextPage: startPage + pages.length <= pdf.numPages ? startPage + pages.length : null }
  } finally {
    await task.destroy()
  }
}
