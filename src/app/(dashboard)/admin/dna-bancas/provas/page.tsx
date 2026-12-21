import { randomUUID } from 'node:crypto'
import Link from 'next/link'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireAdmin } from '@/lib/supabase/require-admin'
import { importHistoricalExam, requestExtraction } from './actions'

export const dynamic = 'force-dynamic'

export default async function HistoricalExamsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  await requireAdmin()
  const params = await searchParams
  const token = z.string().uuid().safeParse(params.tentativa)
  const db = createAdminClient()
  const examsResult = await db.from('banca_provas_historicas')
    .select('id,banca,orgao,concurso_nome,ano,cargo,disciplina,created_at')
    .order('created_at', { ascending: false }).limit(50)
  if (examsResult.error) throw new Error('BANCA_DNA_EXAM_LIST_FAILED')
  const exams = examsResult.data
  const ids = exams.map((exam) => exam.id)
  const [documents, tasks, questions] = ids.length ? await Promise.all([
    db.from('banca_dna_documentos').select('id,prova_id,tipo,nome_original,sha256,tamanho_bytes,enviado_em')
      .in('prova_id', ids).order('enviado_em', { ascending: false }).limit(200),
    db.from('banca_dna_tarefas').select('id,prova_id,status,operacao,tentativas,ultimo_erro,criado_em')
      .in('prova_id', ids).order('criado_em', { ascending: false }).limit(500),
    db.from('banca_questoes_historicas').select('id,prova_historica_id,numero_questao,enunciado,alternativas,pagina,revisada')
      .in('prova_historica_id', ids).order('numero_questao').limit(1000),
  ]) : [{ data: [], error: null }, { data: [], error: null }, { data: [], error: null }]
  if (documents.error || tasks.error || questions.error) throw new Error('BANCA_DNA_EXAM_DETAILS_FAILED')

  return <div className="space-y-6">
    <div><Link href="/admin/dna-bancas" className="text-sm underline">DNA das Bancas</Link>
      <h1 className="text-2xl font-bold">Provas Históricas</h1>
      <p className="text-sm text-muted-foreground">Documentos privados. Questões extraídas exigem revisão humana.</p></div>
    {params.erro && <p role="alert" className="rounded border border-destructive p-3 text-destructive">
      Operação não concluída. Confira os dados, PDFs e a configuração do servidor. Para retomar um envio interrompido,
      reenvie exatamente os mesmos dados e arquivos neste formulário; consulte os logs administrativos.
    </p>}
    {params.sucesso && <p role="status" className="rounded border p-3">Operação concluída.</p>}
    <form action={importHistoricalExam} className="space-y-3 rounded border p-4">
      <h2 className="text-lg font-semibold">Cadastrar prova e iniciar fila</h2>
      <input type="hidden" name="id" value={token.success ? token.data : randomUUID()} />
      <div className="grid gap-3 md:grid-cols-2">
        {([['banca', 'Banca'], ['instituicao', 'Instituição'], ['concurso', 'Concurso'],
          ['ano', 'Ano'], ['cargo', 'Cargo'], ['disciplina', 'Disciplina']] as const).map(([name, label]) =>
          <label key={name} className="space-y-1 text-sm">{label}
            <Input name={name} required maxLength={name === 'ano' ? 4 : 255}
              type={name === 'ano' ? 'number' : 'text'} min={name === 'ano' ? 1900 : undefined}
              max={name === 'ano' ? 2200 : undefined} /></label>)}
        <label className="space-y-1 text-sm">PDF da prova<Input name="prova" type="file" accept=".pdf,application/pdf" required /></label>
        <label className="space-y-1 text-sm">PDF do gabarito<Input name="gabarito" type="file" accept=".pdf,application/pdf" required /></label>
      </div>
      <p className="text-sm text-muted-foreground">Até 10 MiB por PDF. O texto da prova será enviado ao Gemini pelo worker.</p>
      <Button type="submit">Cadastrar e solicitar extração</Button>
    </form>
    <section className="space-y-3"><h2 className="text-xl font-semibold">Provas cadastradas</h2>
      <p className="text-sm text-muted-foreground">Até 50 provas recentes; até 500 tarefas e 1.000 questões no total.</p>
      {exams.length === 0 && <p>Nenhuma prova cadastrada.</p>}
      {exams.map((exam) => <article key={exam.id} className="space-y-3 rounded border p-4">
        <h3 className="font-semibold">{exam.banca} · {exam.concurso_nome} · {exam.ano}</h3>
        <p className="text-sm">{exam.orgao} · {exam.cargo} · {exam.disciplina}</p>
        <h4 className="font-medium">Documentos</h4>
        <ul className="space-y-1 text-sm">{documents.data?.filter((item) => item.prova_id === exam.id).map((doc) =>
          <li key={doc.id}><a className="underline" href={`/admin/dna-bancas/provas/documentos/${doc.id}`}>{doc.tipo}: {doc.nome_original}</a>
            {' '}· {doc.tamanho_bytes} bytes · SHA-256: {doc.sha256} · {doc.enviado_em}</li>)}</ul>
        <h4 className="font-medium">Tarefas</h4>
        <ul className="text-sm">{tasks.data?.filter((task) => task.prova_id === exam.id).map((task) =>
          <li key={task.id}>{task.operacao} · {task.status} · tentativa {task.tentativas} · {task.criado_em}
            {task.ultimo_erro && ` · erro: ${task.ultimo_erro}`}</li>)}</ul>
        <form action={requestExtraction}><input type="hidden" name="prova_id" value={exam.id} />
          <Button type="submit" variant="outline" size="sm">Solicitar processamento</Button></form>
        <details><summary className="cursor-pointer">Questões extraídas</summary>
          <ul className="space-y-3 text-sm">{questions.data?.filter((q) => q.prova_historica_id === exam.id).map((q) =>
            <li key={q.id}><strong>Questão {q.numero_questao} · página {q.pagina ?? 'não informada'} · {q.revisada ? 'revisada' : 'pendente'}</strong>
              <p className="whitespace-pre-wrap">{q.enunciado}</p>
              <pre className="whitespace-pre-wrap">{JSON.stringify(q.alternativas, null, 2)}</pre></li>)}</ul>
        </details>
      </article>)}
    </section>
  </div>
}
