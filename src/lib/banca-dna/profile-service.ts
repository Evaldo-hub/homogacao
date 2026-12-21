import { z } from 'zod'
import { consolidateBoardProfile } from './consolidate'

const label = z.string().trim().min(1).max(300)
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const count = z.number().int().nonnegative()
const metricSchema = z.object({
  quantidade_questoes: count.positive(),
  palavras_enunciado: z.object({ total: count, minimo: count, maximo: count, media: z.number().nonnegative() }).strict(),
  enunciados_com_interrogacao: count,
  distribuicao_gabaritos: z.array(z.object({ alternativa: z.enum(['A', 'B', 'C', 'D', 'E']), quantidade: count }).strict()).length(5),
}).strict()
const groupSchema = metricSchema.extend({ nome: label })
const candidateSchema = metricSchema.extend({
  versao_algoritmo: z.literal('banca-dna-estatistico-v1'),
  status: z.literal('pending_review'),
  banca: label,
  periodo_inicio: z.number().int().min(1900).max(2200),
  periodo_fim: z.number().int().min(1900).max(2200),
  quantidade_provas: count.positive(),
  por_disciplina: z.array(groupSchema).length(1),
  por_area_profissional: z.array(groupSchema).length(1),
  por_disciplina_e_area: z.array(metricSchema.extend({ disciplina: label, area_profissional: label })).length(1),
  por_orgao: z.array(groupSchema).min(1),
  proveniencia: z.object({
    entrada_sha256: hash,
    registros: z.array(z.object({
      questao_id: z.string().uuid(), prova_id: z.string().uuid(), numero_questao: count.positive(),
      pagina: count.positive(), prova_sha256: hash, gabarito_sha256: hash, registro_sha256: hash,
    }).strict()).min(1).max(10000),
  }).strict(),
}).strict().superRefine((candidate, context) => {
  const total = candidate.quantidade_questoes
  const groups = [...candidate.por_disciplina, ...candidate.por_area_profissional, ...candidate.por_disciplina_e_area]
  const identity = (value: string) => value.toLocaleLowerCase('pt-BR')
  const examHashes = new Map<string, string>()
  let conflictingExam = false
  for (const record of candidate.proveniencia.registros) {
    const exam = record.prova_id.toLowerCase()
    const hashes = `${record.prova_sha256}:${record.gabarito_sha256}`
    if (examHashes.has(exam) && examHashes.get(exam) !== hashes) conflictingExam = true
    examHashes.set(exam, hashes)
  }
  const metricValues = (value: z.infer<typeof metricSchema>) => ({
    quantidade_questoes: value.quantidade_questoes,
    palavras_enunciado: value.palavras_enunciado,
    enunciados_com_interrogacao: value.enunciados_com_interrogacao,
    distribuicao_gabaritos: value.distribuicao_gabaritos,
  })
  if (candidate.periodo_inicio > candidate.periodo_fim || candidate.proveniencia.registros.length !== total
      || new Set(candidate.proveniencia.registros.map((record) => record.questao_id.toLowerCase())).size !== total
      || new Set(candidate.proveniencia.registros.map((record) => `${record.prova_id.toLowerCase()}:${record.numero_questao}`)).size !== total
      || new Set(candidate.proveniencia.registros.map((record) => record.prova_id.toLowerCase())).size !== candidate.quantidade_provas
      || groups.some((group) => group.quantidade_questoes !== total)
      || identity(candidate.por_disciplina[0]?.nome ?? '') !== identity(candidate.por_disciplina_e_area[0]?.disciplina ?? '')
      || identity(candidate.por_area_profissional[0]?.nome ?? '') !== identity(candidate.por_disciplina_e_area[0]?.area_profissional ?? '')
      || groups.some((group) => JSON.stringify(metricValues(group)) !== JSON.stringify(metricValues(candidate)))
      || conflictingExam
      || candidate.por_orgao.reduce((sum, group) => sum + group.quantidade_questoes, 0) !== total
      || candidate.por_orgao.reduce((sum, group) => sum + group.palavras_enunciado.total, 0) !== candidate.palavras_enunciado.total
      || candidate.por_orgao.reduce((sum, group) => sum + group.enunciados_com_interrogacao, 0) !== candidate.enunciados_com_interrogacao
      || candidate.distribuicao_gabaritos.some((answer, index) =>
        candidate.por_orgao.reduce((sum, group) => sum + (group.distribuicao_gabaritos[index]?.quantidade ?? 0), 0) !== answer.quantidade)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Contagens ou proveniência inconsistentes.' })
  }
  for (const metrics of [candidate, ...groups, ...candidate.por_orgao]) {
    if (metrics.enunciados_com_interrogacao > metrics.quantidade_questoes
        || metrics.distribuicao_gabaritos.map((item) => item.alternativa).join('') !== 'ABCDE'
        || metrics.distribuicao_gabaritos.reduce((sum, item) => sum + item.quantidade, 0) !== metrics.quantidade_questoes
        || metrics.palavras_enunciado.minimo > metrics.palavras_enunciado.maximo
        || metrics.palavras_enunciado.media !== metrics.palavras_enunciado.total / metrics.quantidade_questoes
        || metrics.palavras_enunciado.media < metrics.palavras_enunciado.minimo
        || metrics.palavras_enunciado.media > metrics.palavras_enunciado.maximo) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Estatísticas inconsistentes.' })
    }
  }
})

const rowSchema = z.object({
  id: z.string().uuid(), banca: label, disciplina: label, area_cargo: label,
  periodo_inicio: z.number().int(), periodo_fim: z.number().int(), versao: count.positive(),
  perfil: candidateSchema, quantidade_questoes: count.positive(),
  status: z.enum(['pending_review', 'approved', 'rejected']),
  aprovado_por: z.string().uuid().nullable(), aprovado_em: z.string().nullable(),
  created_at: z.string(), updated_at: z.string(),
}).passthrough().superRefine((row, context) => {
  const same = (a: string, b: string) => a.toLocaleLowerCase('pt-BR') === b.toLocaleLowerCase('pt-BR')
  if (!same(row.banca, row.perfil.banca) || !same(row.disciplina, row.perfil.por_disciplina[0]?.nome ?? '')
      || !same(row.area_cargo, row.perfil.por_area_profissional[0]?.nome ?? '')
      || row.periodo_inicio !== row.perfil.periodo_inicio || row.periodo_fim !== row.perfil.periodo_fim
      || row.quantidade_questoes !== row.perfil.quantidade_questoes
      || (row.status === 'approved' ? !row.aprovado_por || !row.aprovado_em : !!row.aprovado_por || !!row.aprovado_em)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Metadados do perfil inconsistentes.' })
  }
})
const auditSchema = z.object({
  id: z.number(), perfil_id: z.string().uuid(), status_anterior: z.string().nullable(),
  status_novo: z.string(), administrador_id: z.string().uuid().nullable(),
  justificativa: z.string().nullable(), created_at: z.string(),
}).passthrough()
const decisionSchema = z.object({
  id: z.string().uuid(), decisao: z.enum(['approved', 'rejected']),
  justificativa: z.string().trim().max(2000),
}).strict().refine((value) => value.decisao !== 'rejected' || value.justificativa.length > 0, {
  message: 'A rejeição exige justificativa.',
})
const scopeSchema = z.object({ banca: label, disciplina: label, area_cargo: label }).strict()

export type BoardCandidate = z.infer<typeof candidateSchema>
export type BoardProfile = z.infer<typeof rowSchema>
export type BoardAudit = z.infer<typeof auditSchema>
type Scope = z.infer<typeof scopeSchema>

export interface BoardProfileRepository {
  save(adminId: string, candidate: BoardCandidate): Promise<unknown>
  list(status: 'pending_review' | 'approved' | 'rejected' | undefined, page: number): Promise<unknown>
  get(id: string): Promise<unknown>
  findApproved(scope: Scope): Promise<unknown>
  audit(ids: string[]): Promise<unknown>
  review(adminId: string, id: string, decision: 'approved' | 'rejected', reason: string): Promise<void>
}

export function createBoardProfileService(deps: { authorize: () => Promise<{ id: string }>; repository: () => BoardProfileRepository }) {
  return {
    async save(raw: unknown) {
      const admin = await deps.authorize()
      const candidate = candidateSchema.parse(consolidateBoardProfile(raw))
      return z.string().uuid().parse(await deps.repository().save(admin.id, candidate))
    },
    async list(status?: 'pending_review' | 'approved' | 'rejected', page = 1) {
      await deps.authorize()
      if (status !== undefined) z.enum(['pending_review', 'approved', 'rejected']).parse(status)
      const validPage = z.number().int().min(1).max(100000).parse(page)
      return z.array(rowSchema).parse(await deps.repository().list(status, validPage))
    },
    async history(ids: string[]) {
      await deps.authorize()
      const validIds = z.array(z.string().uuid()).max(200).parse(ids)
      if (validIds.length === 0) return []
      return z.array(auditSchema).parse(await deps.repository().audit(validIds))
    },
    async findApproved(rawScope: unknown) {
      await deps.authorize()
      const scope = scopeSchema.parse(rawScope)
      const row = await deps.repository().findApproved(scope)
      if (row === null) return null
      const parsed = rowSchema.parse(row)
      if (parsed.status !== 'approved') throw new Error('BANCA_DNA_PROFILE_NOT_APPROVED')
      if (parsed.banca !== scope.banca || parsed.disciplina !== scope.disciplina || parsed.area_cargo !== scope.area_cargo) {
        throw new Error('BANCA_DNA_SCOPE_MISMATCH')
      }
      return parsed
    },
    async review(raw: unknown) {
      const admin = await deps.authorize()
      const decision = decisionSchema.parse(raw)
      const repository = deps.repository()
      const profile = rowSchema.parse(await repository.get(decision.id))
      if (profile.status !== 'pending_review') throw new Error('BANCA_DNA_PROFILE_NOT_PENDING')
      await repository.review(admin.id, decision.id, decision.decisao, decision.justificativa)
    },
  }
}
