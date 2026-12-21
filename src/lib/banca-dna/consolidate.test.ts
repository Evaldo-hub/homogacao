import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { consolidateBoardProfile } from './consolidate'

const examId = 'c9879462-449e-4e27-b36b-197cb960948a'
const first = {
  questao_id: 'cf98f2fe-1a3b-4a56-88b6-f27056346249',
  prova_id: examId,
  numero_questao: 1,
  banca: 'Banca A',
  disciplina: 'Direito',
  area_profissional: 'Jurídica',
  orgao: 'Órgão A',
  ano: 2020,
  prova_sha256: 'a'.repeat(64),
  gabarito_sha256: 'b'.repeat(64),
  pagina: 2,
  enunciado: 'Qual é a resposta?',
  alternativas: { A: 'Primeira', B: 'Segunda', C: 'Terceira', D: 'Quarta', E: 'Quinta' },
  gabarito: 'A',
  revisada: true,
}
const second = {
  ...first,
  questao_id: 'ff98f2fe-1a3b-4a56-88b6-f27056346249',
  numero_questao: 2,
  disciplina: 'direito',
  area_profissional: 'Tecnologia',
  enunciado: 'Assinale a resposta correta.',
  gabarito: 'B',
}
const input = (questoes: unknown[]) => ({ versao_schema: 1, questoes })

test('consolida métricas, segmentos e proveniência sem reproduzir questões', () => {
  const result = consolidateBoardProfile(input([first, second]))
  assert.equal(result.status, 'pending_review')
  assert.equal(result.quantidade_provas, 1)
  assert.equal(result.quantidade_questoes, 2)
  assert.deepEqual(result.palavras_enunciado, { total: 8, minimo: 4, maximo: 4, media: 4 })
  assert.equal(result.enunciados_com_interrogacao, 1)
  assert.deepEqual(result.distribuicao_gabaritos.map((value) => value.quantidade), [1, 1, 0, 0, 0])
  assert.equal(result.por_disciplina.length, 1)
  assert.equal(result.por_disciplina[0].quantidade_questoes, 2)
  assert.equal(result.por_area_profissional.length, 2)
  assert.equal(result.por_disciplina_e_area.length, 2)
  assert.equal(result.por_orgao[0].quantidade_questoes, 2)
  assert.equal(result.proveniencia.registros.length, 2)
  assert.doesNotMatch(JSON.stringify(result), /Qual é a resposta|Primeira/)
})

test('digest é estável para mudanças na ordem e sensível ao conteúdo', () => {
  const a = consolidateBoardProfile(input([first, second]))
  const b = consolidateBoardProfile(input([second, first]))
  const c = consolidateBoardProfile(input([{ ...first, enunciado: 'Alterado?' }, second]))
  assert.deepEqual(a, b)
  assert.notEqual(a.proveniencia.entrada_sha256, c.proveniencia.entrada_sha256)
  assert.notEqual(a.proveniencia.registros[0].registro_sha256, c.proveniencia.registros[0].registro_sha256)
})

test('rejeita questões não revisadas, dados incompletos e respostas inválidas', () => {
  for (const invalid of [
    { ...first, revisada: false },
    { ...first, pagina: null },
    { ...first, prova_sha256: 'hash-inválido' },
    { ...first, gabarito: 'F' },
    { ...first, alternativas: { ...first.alternativas, E: '' } },
    { ...first, extra: true },
  ]) assert.throws(() => consolidateBoardProfile(input([invalid])))
  assert.throws(() => consolidateBoardProfile(input([])))
})

test('rejeita mistura de bancas, duplicações e metadados conflitantes', () => {
  assert.throws(() => consolidateBoardProfile(input([first, { ...second, banca: 'Outra' }])), /MULTIPLE_BOARDS/)
  assert.throws(() => consolidateBoardProfile(input([first, first])), /DUPLICATE_QUESTION/)
  assert.throws(() => consolidateBoardProfile(input([first, { ...second, numero_questao: 1 }])), /DUPLICATE_EXAM_NUMBER/)
  assert.throws(() => consolidateBoardProfile(input([first, { ...second, ano: 2021 }])), /INCONSISTENT_EXAM/)
  assert.throws(() => consolidateBoardProfile(input([first, { ...second, gabarito_sha256: 'c'.repeat(64) }])), /INCONSISTENT_EXAM/)
})

test('CLI processa entrada local e sinaliza erro para arquivo ausente', () => {
  const directory = mkdtempSync(join(tmpdir(), 'banca-dna-test-'))
  const filename = join(directory, 'input.json')
  try {
    writeFileSync(filename, JSON.stringify(input([first, second])), 'utf8')
    const args = ['--import', 'tsx', join(process.cwd(), 'scripts', 'consolidate-banca-dna.ts')]
    const result = spawnSync(process.execPath, [...args, filename], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(JSON.parse(result.stdout), consolidateBoardProfile(input([first, second])))
    const failure = spawnSync(process.execPath, [...args, join(directory, 'missing.json')], { encoding: 'utf8' })
    assert.equal(failure.status, 1)
    assert.match(failure.stderr, /Falha ao consolidar/)
    assert.equal(failure.stdout, '')
  } finally {
    unlinkSync(filename)
    rmdirSync(directory)
  }
})
