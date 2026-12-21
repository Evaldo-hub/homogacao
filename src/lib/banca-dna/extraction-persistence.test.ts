import assert from 'node:assert/strict'
import test from 'node:test'
import { createExtractionPersistence, type ExtractionPersistenceDatabase } from './extraction-persistence'

const id = '11111111-1111-4111-8111-111111111111'
const request = {
  tarefa: id, execucao: id, documento: id, sha256: 'a'.repeat(64), inicio: 1, fim: 2, total: 3, modelo: 'modelo',
  versao_prompt: 'banca-extracao-v2',
  resultado: { questoes: [{
    numero: 1, enunciado: 'Enunciado', alternativas: { A: 'A', B: null, C: null, D: null, E: null },
    disciplina: null, assunto: null, origem: { pagina: 2, trecho: 'Enunciado' }, incertezas: [],
  }], gabaritos: [] },
}

test('grava lote validado e conclui pela RPC transacional', async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = []
  const db: ExtractionPersistenceDatabase = {
    async rpc(name, args) { calls.push({ name, args }); return { data: name === 'banca_dna_concluir_prova' ? 1 : null, error: null } },
  }
  const persistence = createExtractionPersistence(db)
  await persistence.saveBatch(request)
  assert.equal(await persistence.finish({ tarefa: id, execucao: id }), 1)
  assert.equal(calls[0].name, 'banca_dna_gravar_lote_prova_v2')
  assert.equal(calls[0].args.p_sha256, 'a'.repeat(64))
  assert.equal(calls[1].name, 'banca_dna_concluir_prova')
})

test('rejeita lote ou identificadores inválidos antes da persistência', async () => {
  let calls = 0
  const persistence = createExtractionPersistence({ async rpc() { calls += 1; return { data: null, error: null } } })
  for (const invalid of [
    { ...request, sha256: 'invalido' }, { ...request, fim: 7 }, { ...request, total: 1 },
    { ...request, versao_prompt: 'banca-extracao-v1' },
    { ...request, resultado: { ...request.resultado, questoes: [{ ...request.resultado.questoes[0], origem: { pagina: 3, trecho: 'Enunciado' } }] } },
  ]) await assert.rejects(persistence.saveBatch(invalid))
  await assert.rejects(persistence.finish({ tarefa: id, execucao: 'invalido' }))
  assert.equal(calls, 0)
})

test('propaga erros de persistência e não transforma falha em sucesso', async () => {
  const persistence = createExtractionPersistence({ async rpc() { return { data: null, error: { message: 'lease expirada' } } } })
  await assert.rejects(persistence.saveBatch(request), /BATCH_PERSISTENCE_FAILED/)
  await assert.rejects(persistence.finish({ tarefa: id, execucao: id }), /FINALIZATION_FAILED/)
})
