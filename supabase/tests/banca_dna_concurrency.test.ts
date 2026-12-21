import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import test from 'node:test'

const enabled = process.env.BANCA_DNA_LOCAL_TEST === '1'
const psql = process.env.BANCA_DNA_PSQL ?? 'psql'
const args = ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', '55491', '-U', 'postgres', '-d', 'banca_dna_test']
const admin = '11111111-1111-4111-8111-111111111111'
const candidate = `{"status":"pending_review","versao_algoritmo":"banca-dna-estatistico-v1","banca":"Banca concorrencia teste","por_disciplina":[{"nome":"Direito"}],"por_area_profissional":[{"nome":"Juridica"}],"periodo_inicio":2020,"periodo_fim":2020,"quantidade_questoes":1,"proveniencia":{"registros":[{}]}}`

function run(sql: string) {
  const result = spawnSync(psql, [...args, '-c', sql], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(result.stderr || String(result.error))
  return result.stdout.trim()
}

test('aprovações concorrentes serializam o escopo e versão antiga não substitui nova', { skip: !enabled }, async () => {
  run(`insert into auth.users(id) values ('${admin}') on conflict do nothing;
    insert into public.administradores(usuario_id) values ('${admin}') on conflict do nothing;`)
  const create = `select public.banca_dna_salvar_candidato('${admin}', '${candidate}'::jsonb)`
  const older = run(create)
  const newer = run(create)
  try {
    const first = spawn(psql, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    let firstOut = ''
    let firstErr = ''
    first.stderr.setEncoding('utf8').on('data', (data: string) => { firstErr += data })
    const locked = new Promise<void>((resolve, reject) => {
      first.stdout.setEncoding('utf8').on('data', (data: string) => {
        firstOut += data
        if (firstOut.includes('LOCKED')) resolve()
      })
      first.on('error', reject)
      first.on('exit', (code) => { if (!firstOut.includes('LOCKED')) reject(new Error(`lock failed: ${code} ${firstErr}`)) })
    })
    const finished = new Promise<number | null>((resolve, reject) => {
      first.on('error', reject)
      first.on('exit', resolve)
    })
    first.stdin.end(`begin;
      select pg_advisory_xact_lock(hashtextextended(jsonb_build_array('banca concorrencia teste','direito','juridica')::text,0));
      \\echo LOCKED
      select pg_sleep(1);
      select public.banca_dna_revisar('${admin}', '${newer}', 'approved', '');
      commit;\n`)
    await locked
    const started = Date.now()
    const second = spawn(psql, [...args, '-c', `select public.banca_dna_revisar('${admin}', '${older}', 'approved', '')`])
    let secondErr = ''
    second.stderr.setEncoding('utf8').on('data', (data: string) => { secondErr += data })
    const secondExit = await new Promise<number | null>((resolve, reject) => {
      second.on('error', reject)
      second.on('exit', resolve)
    })
    assert.equal(await finished, 0, firstErr)
    assert.notEqual(secondExit, 0)
    assert.match(secondErr, /Versao mais recente ja aprovada/)
    assert.ok(Date.now() - started >= 500, 'a segunda transação deveria aguardar o lock')
    assert.equal(run(`select versao from public.banca_perfis where banca = 'Banca concorrencia teste' and status = 'approved'`), '2')
    assert.equal(run(`select count(*) from public.banca_perfil_auditoria where perfil_id in ('${older}','${newer}')`), '3')
  } finally {
    run(`delete from public.banca_perfis where id in ('${older}','${newer}')`)
    run(`delete from public.administradores where usuario_id='${admin}'; delete from auth.users where id='${admin}'`)
  }
})
