'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { historicalImportService } from '@/lib/banca-dna/historical-import-server'
import { requireAdmin } from '@/lib/supabase/require-admin'

const page = '/admin/dna-bancas/provas'

export async function importHistoricalExam(form: FormData) {
  await requireAdmin()
  const parsedId = z.string().uuid().safeParse(form.get('id'))
  if (!parsedId.success) redirect(`${page}?erro=entrada`)
  try {
    const exam = form.get('prova')
    const answers = form.get('gabarito')
    if (!(exam instanceof File) || !(answers instanceof File)) throw new Error('BANCA_DNA_INVALID_PDF')
    await historicalImportService.create({
      id: parsedId.data, banca: form.get('banca'), instituicao: form.get('instituicao'),
      concurso: form.get('concurso'), ano: form.get('ano'), cargo: form.get('cargo'), disciplina: form.get('disciplina'),
    }, exam, answers)
  } catch (error) {
    console.error('BANCA_DNA_IMPORT_FAILED', { errorName: error instanceof Error ? error.name : 'UnknownError',
      code: error instanceof Error && /^BANCA_DNA_[A-Z_]+$/.test(error.message) ? error.message : 'IMPORT_FAILED' })
    redirect(`${page}?erro=importacao&tentativa=${parsedId.data}`)
  }
  revalidatePath(page)
  redirect(`${page}?sucesso=importacao`)
}

export async function requestExtraction(form: FormData) {
  await requireAdmin()
  try {
    await historicalImportService.enqueue(form.get('prova_id'))
  } catch (error) {
    console.error('BANCA_DNA_ENQUEUE_FAILED', { errorName: error instanceof Error ? error.name : 'UnknownError' })
    redirect(`${page}?erro=fila`)
  }
  revalidatePath(page)
  redirect(`${page}?sucesso=fila`)
}
