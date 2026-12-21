import assert from 'node:assert/strict'
import test from 'node:test'
import { consolidateBoardProfile } from './consolidate'
import { createBoardProfileService, type BoardProfileRepository } from './profile-service'

const adminId = 'c9879462-449e-4e27-b36b-197cb960948a'
const profileId = 'cf98f2fe-1a3b-4a56-88b6-f27056346249'
const input = { versao_schema: 1, questoes: [{
  questao_id: profileId, prova_id: adminId, numero_questao: 1, banca: 'Banca A',
  disciplina: 'Direito', area_profissional: 'Jurídica', orgao: 'Órgão A', ano: 2020,
  prova_sha256: 'a'.repeat(64), gabarito_sha256: 'b'.repeat(64), pagina: 2,
  enunciado: 'Qual é a resposta?', alternativas: { A: 'A', B: 'B', C: 'C', D: 'D', E: 'E' },
  gabarito: 'A', revisada: true,
}] }
const candidate = consolidateBoardProfile(input)
const row = {
  id: profileId, banca: 'Banca A', disciplina: 'Direito', area_cargo: 'Jurídica',
  periodo_inicio: 2020, periodo_fim: 2020, versao: 1, perfil: candidate, quantidade_questoes: 1,
  status: 'pending_review', aprovado_por: null, aprovado_em: null, created_at: '2020', updated_at: '2020',
}
const scope = { banca: 'Banca A', disciplina: 'Direito', area_cargo: 'Jurídica' }

function setup(overrides: Partial<BoardProfileRepository> = {}, authorize = async () => ({ id: adminId })) {
  const calls: unknown[] = []
  const repo: BoardProfileRepository = {
    async save(id, profile) { calls.push(['save', id, profile]); return profileId },
    async list(status, page) { calls.push(['list', status, page]); return [row] },
    async get(id) { calls.push(['get', id]); return row },
    async findApproved(value) { calls.push(['find', value]); return null },
    async audit(ids) { calls.push(['audit', ids]); return [] },
    async review(...args) { calls.push(['review', ...args]) },
    ...overrides,
  }
  return { service: createBoardProfileService({ authorize, repository: () => repo }), calls }
}

test('salva somente candidato calculado no servidor com identidade autorizada', async () => {
  const { service, calls } = setup()
  assert.equal(await service.save(input), profileId)
  assert.deepEqual(calls, [['save', adminId, candidate]])
  await assert.rejects(service.save({ ...input, status: 'approved' }))
  await assert.rejects(service.save({ ...input, questoes: [{ ...input.questoes[0], revisada: false }] }))
  await assert.rejects(service.save({ ...input, questoes: [input.questoes[0], { ...input.questoes[0], questao_id: adminId, numero_questao: 2, area_profissional: 'Outra' }] }))
  assert.equal(calls.length, 1)
})

test('autorização precede acesso ao repositório em todas as operações', async () => {
  let accessed = false
  const service = createBoardProfileService({
    authorize: async () => { throw new Error('FORBIDDEN') },
    repository: () => { accessed = true; throw new Error('unexpected') },
  })
  for (const operation of [
    () => service.save(input), () => service.list(), () => service.history([profileId]),
    () => service.findApproved(scope), () => service.review({ id: profileId, decisao: 'approved', justificativa: '' }),
  ]) await assert.rejects(operation(), /FORBIDDEN/)
  assert.equal(accessed, false)
})

test('consulta perfis, histórico e ausência de perfil aprovado', async () => {
  const { service, calls } = setup()
  assert.equal((await service.list('pending_review')).length, 1)
  assert.deepEqual(await service.history([profileId]), [])
  assert.equal(await service.findApproved(scope), null)
  assert.deepEqual(calls, [['list', 'pending_review', 1], ['audit', [profileId]], ['find', scope]])
})

test('consulta aprovada rejeita perfis não aprovados ou inválidos', async () => {
  const approved = { ...row, status: 'approved', aprovado_por: adminId, aprovado_em: '2020' }
  const good = setup({ async findApproved() { return approved } })
  assert.equal((await good.service.findApproved(scope))?.id, profileId)
  await assert.rejects(setup({ async findApproved() { return row } }).service.findApproved(scope), /NOT_APPROVED/)
  await assert.rejects(setup({ async findApproved() { return { ...approved, perfil: {} } } }).service.findApproved(scope))
  await assert.rejects(setup({ async findApproved() { return approved } }).service.findApproved({ ...scope, banca: 'Outra' }), /SCOPE_MISMATCH/)
})

test('aprovação e rejeição validam estado, estrutura e justificativa antes da RPC', async () => {
  const { service, calls } = setup()
  await service.review({ id: profileId, decisao: 'approved', justificativa: '' })
  await service.review({ id: profileId, decisao: 'rejected', justificativa: '  Inconsistente  ' })
  assert.deepEqual(calls.filter((call) => Array.isArray(call) && call[0] === 'review'), [
    ['review', adminId, profileId, 'approved', ''], ['review', adminId, profileId, 'rejected', 'Inconsistente'],
  ])
  await assert.rejects(service.review({ id: profileId, decisao: 'rejected', justificativa: '  ' }))
  await assert.rejects(setup({ async get() { return { ...row, perfil: {} } } }).service.review({ id: profileId, decisao: 'approved', justificativa: '' }))
  const invalidStats = { ...candidate, palavras_enunciado: { ...candidate.palavras_enunciado, media: 900 } }
  await assert.rejects(setup({ async get() { return { ...row, perfil: invalidStats } } }).service.review({ id: profileId, decisao: 'approved', justificativa: '' }))
  await assert.rejects(setup({ async get() { return { ...row, status: 'rejected' } } }).service.review({ id: profileId, decisao: 'approved', justificativa: '' }), /NOT_PENDING/)
  await assert.rejects(service.review({ id: profileId, decisao: 'approved', justificativa: '', administrador_id: adminId }))
})

test('falhas de persistência e concorrência da RPC são propagadas', async () => {
  const { service } = setup({
    async save() { throw new Error('WRITE_FAILED') },
    async review() { throw new Error('CONCURRENT_UPDATE') },
  })
  await assert.rejects(service.save(input), /WRITE_FAILED/)
  await assert.rejects(service.review({ id: profileId, decisao: 'approved', justificativa: '' }), /CONCURRENT_UPDATE/)
})
