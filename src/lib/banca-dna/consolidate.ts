import { createHash } from 'node:crypto'
import { z } from 'zod'

const text = z.string().trim().min(1).max(10000)
const label = z.string().trim().min(1).max(300).transform((value) => value.normalize('NFC').replace(/\s+/gu, ' '))
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const answer = z.enum(['A', 'B', 'C', 'D', 'E'])

const questionSchema = z.object({
  questao_id: z.string().uuid(),
  prova_id: z.string().uuid(),
  numero_questao: z.number().int().positive(),
  banca: label,
  disciplina: label,
  area_profissional: label,
  orgao: label,
  ano: z.number().int().min(1900).max(2200),
  prova_sha256: digest,
  gabarito_sha256: digest,
  pagina: z.number().int().positive(),
  enunciado: text,
  alternativas: z.object({ A: text, B: text, C: text, D: text, E: text }).strict(),
  gabarito: answer,
  revisada: z.literal(true),
}).strict()

const inputSchema = z.object({
  versao_schema: z.literal(1),
  questoes: z.array(questionSchema).min(1).max(10000),
}).strict()

type Question = z.infer<typeof questionSchema>
type Group = { nome: string; quantidade: number }

const key = (value: string) => value.toLocaleLowerCase('pt-BR')
const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')

function distribution(questions: Question[], select: (question: Question) => string): Group[] {
  const groups = new Map<string, Group>()
  for (const question of questions) {
    const name = select(question)
    const identity = key(name)
    const current = groups.get(identity)
    if (current) {
      current.quantidade += 1
      if (name < current.nome) current.nome = name
    } else {
      groups.set(identity, { nome: name, quantidade: 1 })
    }
  }
  return [...groups.values()].sort((a, b) => key(a.nome) < key(b.nome) ? -1 : key(a.nome) > key(b.nome) ? 1 : 0)
}

function metrics(questions: Question[]) {
  const wordCounts = questions.map((question) => question.enunciado.match(/[\p{L}\p{N}]+/gu)?.length ?? 0)
  const totalWords = wordCounts.reduce((sum, count) => sum + count, 0)
  return {
    quantidade_questoes: questions.length,
    palavras_enunciado: {
      total: totalWords,
      minimo: Math.min(...wordCounts),
      maximo: Math.max(...wordCounts),
      media: totalWords / questions.length,
    },
    enunciados_com_interrogacao: questions.filter((question) => question.enunciado.includes('?')).length,
    distribuicao_gabaritos: ['A', 'B', 'C', 'D', 'E'].map((value) => ({
      alternativa: value,
      quantidade: questions.filter((question) => question.gabarito === value).length,
    })),
  }
}

function segmentedMetrics(questions: Question[], select: (question: Question) => string) {
  const grouped = new Map<string, { nome: string; questions: Question[] }>()
  for (const question of questions) {
    const name = select(question)
    const identity = key(name)
    const group = grouped.get(identity)
    if (group) {
      group.questions.push(question)
      if (name < group.nome) group.nome = name
    } else {
      grouped.set(identity, { nome: name, questions: [question] })
    }
  }
  return [...grouped.entries()]
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([, group]) => ({ nome: group.nome, ...metrics(group.questions) }))
}

function disciplineAreaMetrics(questions: Question[]) {
  const groups = new Map<string, { disciplina: string; area_profissional: string; questions: Question[] }>()
  for (const question of questions) {
    const identity = JSON.stringify([key(question.disciplina), key(question.area_profissional)])
    const group = groups.get(identity)
    if (group) {
      group.questions.push(question)
      if (question.disciplina < group.disciplina) group.disciplina = question.disciplina
      if (question.area_profissional < group.area_profissional) group.area_profissional = question.area_profissional
    } else {
      groups.set(identity, { disciplina: question.disciplina, area_profissional: question.area_profissional, questions: [question] })
    }
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([, group]) => ({
      disciplina: group.disciplina,
      area_profissional: group.area_profissional,
      ...metrics(group.questions),
    }))
}

/**
 * Produces a pending candidate, never an approved profile. Review flags and
 * document hashes are assertions from the caller, not independently verified.
 */
export function consolidateBoardProfile(raw: unknown) {
  const input = inputSchema.parse(raw)
  const questions = [...input.questoes].sort((a, b) => {
    const left = a.questao_id.toLowerCase()
    const right = b.questao_id.toLowerCase()
    return left < right ? -1 : left > right ? 1 : 0
  })
  const questionIds = new Set<string>()
  const numbers = new Set<string>()
  const exams = new Map<string, string>()
  const board = key(questions[0].banca)

  for (const question of questions) {
    if (key(question.banca) !== board) throw new Error('BANCA_DNA_MULTIPLE_BOARDS')
    const questionId = question.questao_id.toLowerCase()
    const examId = question.prova_id.toLowerCase()
    if (questionIds.has(questionId)) throw new Error('BANCA_DNA_DUPLICATE_QUESTION')
    questionIds.add(questionId)
    const number = `${examId}:${question.numero_questao}`
    if (numbers.has(number)) throw new Error('BANCA_DNA_DUPLICATE_EXAM_NUMBER')
    numbers.add(number)
    const examIdentity = JSON.stringify([
      key(question.banca), key(question.orgao), question.ano, question.prova_sha256, question.gabarito_sha256,
    ])
    if (exams.has(examId) && exams.get(examId) !== examIdentity) throw new Error('BANCA_DNA_INCONSISTENT_EXAM')
    exams.set(examId, examIdentity)
  }

  // Explicit field ordering makes the digest independent of input JSON key order.
  const snapshots = questions.map((question) => ({
    questao_id: question.questao_id.toLowerCase(),
    prova_id: question.prova_id.toLowerCase(),
    numero_questao: question.numero_questao,
    banca: question.banca,
    disciplina: question.disciplina,
    area_profissional: question.area_profissional,
    orgao: question.orgao,
    ano: question.ano,
    prova_sha256: question.prova_sha256,
    gabarito_sha256: question.gabarito_sha256,
    pagina: question.pagina,
    enunciado: question.enunciado,
    alternativas: ['A', 'B', 'C', 'D', 'E'].map((letter) => question.alternativas[letter as keyof Question['alternativas']]),
    gabarito: question.gabarito,
    revisada: question.revisada,
  }))
  const provenance = snapshots.map((snapshot) => ({
    questao_id: snapshot.questao_id,
    prova_id: snapshot.prova_id,
    numero_questao: snapshot.numero_questao,
    pagina: snapshot.pagina,
    prova_sha256: snapshot.prova_sha256,
    gabarito_sha256: snapshot.gabarito_sha256,
    registro_sha256: sha256(JSON.stringify(snapshot)),
  }))

  return {
    versao_algoritmo: 'banca-dna-estatistico-v1',
    status: 'pending_review' as const,
    banca: distribution(questions, (question) => question.banca)[0].nome,
    periodo_inicio: Math.min(...questions.map((question) => question.ano)),
    periodo_fim: Math.max(...questions.map((question) => question.ano)),
    quantidade_provas: exams.size,
    ...metrics(questions),
    por_disciplina: segmentedMetrics(questions, (question) => question.disciplina),
    por_area_profissional: segmentedMetrics(questions, (question) => question.area_profissional),
    por_disciplina_e_area: disciplineAreaMetrics(questions),
    por_orgao: segmentedMetrics(questions, (question) => question.orgao),
    proveniencia: {
      entrada_sha256: sha256(JSON.stringify(snapshots)),
      registros: provenance,
    },
  }
}
