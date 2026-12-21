import { Button } from '@/components/ui/button'
import Link from 'next/link'
import { boardProfileService } from '@/lib/banca-dna/profile-server'
import { requireAdmin } from '@/lib/supabase/require-admin'
import { reviewCandidateAction } from './actions'

export const dynamic = 'force-dynamic'

export default async function BoardDnaPage({ searchParams }: PageProps<'/admin/dna-bancas'>) {
  await requireAdmin()
  const params = await searchParams
  const parsePage = (value: string | string[] | undefined) => {
    const parsed = Number(value)
    return Number.isInteger(parsed) && parsed >= 1 && parsed <= 100000 ? parsed : 1
  }
  const pendingPage = parsePage(params.pendentes)
  const profilePage = parsePage(params.perfis)
  const [profiles, pending] = await Promise.all([
    boardProfileService.list(undefined, profilePage),
    boardProfileService.list('pending_review', pendingPage),
  ])
  const link = (pendingNumber: number, profileNumber: number) => `?pendentes=${pendingNumber}&perfis=${profileNumber}`
  const ids = [...new Set([...profiles, ...pending].map((profile) => profile.id))]
  const audit = await boardProfileService.history(ids)

  return <div className="space-y-6">
    <div><h1 className="text-2xl font-bold">DNA das Bancas</h1>
      <p className="text-sm text-muted-foreground">Revisão administrativa. Esta etapa ainda não altera a geração RAG.</p></div>
    <Link href="/admin/dna-bancas/provas" className="inline-block text-sm underline">Provas Históricas</Link>
    {params.erro && <p role="alert" className="rounded border border-destructive p-3 text-destructive">Operação não concluída. Verifique a entrada, o estado do perfil e a instalação das migrações; consulte os logs do servidor.</p>}
    {params.sucesso && <p role="status" className="rounded border p-3">Operação concluída.</p>}
    <section className="space-y-3 rounded border p-4">
      <h2 className="text-lg font-semibold">Criação de candidatos indisponível</h2>
      <p className="text-sm">A criação por JSON declarado pelo operador foi desativada. A consolidação será habilitada após a implementação da revisão e comprovação das fontes no banco.</p>
    </section>
    <section className="space-y-4">
      <h2 className="text-xl font-semibold">Perfis pendentes ({pending.length})</h2>
      <p className="text-sm text-muted-foreground">Página {pendingPage}, até 100 pendentes por página.</p>
      {pending.length === 0 && <p>Nenhum perfil pendente entre os perfis carregados.</p>}
      {pending.map((profile) => <article key={profile.id} className="space-y-3 rounded border p-4">
        <h3 className="font-semibold">{profile.banca} · {profile.disciplina} · {profile.area_cargo}</h3>
        <p className="text-sm">Versão {profile.versao} · {profile.quantidade_questoes} questões · {profile.perfil.quantidade_provas} provas · {profile.periodo_inicio}–{profile.periodo_fim}</p>
        <details><summary className="cursor-pointer">Estatísticas consolidadas</summary>
          <pre className="overflow-auto whitespace-pre-wrap text-xs">{JSON.stringify({
            palavras_enunciado: profile.perfil.palavras_enunciado,
            enunciados_com_interrogacao: profile.perfil.enunciados_com_interrogacao,
            distribuicao_gabaritos: profile.perfil.distribuicao_gabaritos,
            por_orgao: profile.perfil.por_orgao,
          }, null, 2)}</pre></details>
        <details><summary className="cursor-pointer">Fontes declaradas e hashes</summary>
          <pre className="overflow-auto whitespace-pre-wrap text-xs">{JSON.stringify(profile.perfil.proveniencia, null, 2)}</pre></details>
        <form action={reviewCandidateAction} className="space-y-2">
          <input type="hidden" name="id" value={profile.id} />
          <label htmlFor={`reason-${profile.id}`} className="block text-sm">Justificativa (obrigatória para rejeição)</label>
          <textarea id={`reason-${profile.id}`} name="justificativa" maxLength={2000} className="w-full rounded border bg-background p-2" />
          <div className="flex gap-2"><Button name="decisao" value="approved" type="submit">Aprovar</Button>
            <Button name="decisao" value="rejected" type="submit" variant="destructive">Rejeitar</Button></div>
        </form>
      </article>)}
      <div className="flex gap-4 text-sm">
        {pendingPage > 1 && <Link href={link(pendingPage - 1, profilePage)}>Pendentes anteriores</Link>}
        {pending.length === 100 && <Link href={link(pendingPage + 1, profilePage)}>Próximos pendentes</Link>}
      </div>
    </section>
    <section className="space-y-3">
      <h2 className="text-xl font-semibold">Perfis e histórico</h2>
      <p className="text-sm text-muted-foreground">Página {profilePage}, até 100 perfis por página.</p>
      {profiles.map((profile) => <details key={profile.id} className="rounded border p-3">
        <summary className="cursor-pointer">{profile.banca} · {profile.disciplina} · {profile.area_cargo} · v{profile.versao} · {profile.status}</summary>
        <ul className="mt-2 space-y-2 text-sm">{audit.filter((entry) => entry.perfil_id === profile.id).map((entry) =>
          <li key={entry.id}>{entry.created_at} · {entry.status_anterior ?? 'criação'} → {entry.status_novo} · administrador: {entry.administrador_id ?? 'removido'}{entry.justificativa ? ` · ${entry.justificativa}` : ''}</li>)}</ul>
      </details>)}
      <div className="flex gap-4 text-sm">
        {profilePage > 1 && <Link href={link(pendingPage, profilePage - 1)}>Perfis anteriores</Link>}
        {profiles.length === 100 && <Link href={link(pendingPage, profilePage + 1)}>Próximos perfis</Link>}
      </div>
    </section>
  </div>
}
