import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import test from 'node:test'

const enabled = process.env.BANCA_DNA_QUEUE_LOCAL_TEST === '1'
const psql = process.env.BANCA_DNA_PSQL ?? 'psql'
const args = ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', '55493', '-U', 'postgres', '-d', 'postgres']
const admin = '11111111-1111-4111-8111-111111111111'
const exam = '22222222-2222-4222-8222-222222222222'

function run(sql: string) {
  const result = spawnSync(psql, [...args, '-c', sql], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(result.stderr || String(result.error))
  return result.stdout.trim()
}

test('reservas concorrentes ignoram linha bloqueada e não recebem a mesma tarefa', { skip: !enabled }, async () => {
  run(`insert into auth.users(id) values ('${admin}');
    insert into public.administradores(usuario_id) values ('${admin}');
    insert into public.banca_provas_historicas(id,banca,prova_arquivo_path) values ('${exam}','Banca teste','teste.pdf');
    select public.banca_dna_enfileirar('${admin}','${exam}','extrair_prova');
    select public.banca_dna_enfileirar('${admin}','${exam}','extrair_gabarito');`)
  try {
    const first = spawn(psql, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    let output = ''
    let error = ''
    first.stderr.setEncoding('utf8').on('data', (data: string) => { error += data })
    const ready = new Promise<void>((resolve, reject) => {
      first.stdout.setEncoding('utf8').on('data', (data: string) => {
        output += data
        if (output.includes('LOCKED')) resolve()
      })
      first.on('error', reject)
      first.on('exit', (code) => { if (!output.includes('LOCKED')) reject(new Error(`Worker falhou: ${code} ${error}`)) })
    })
    const done = new Promise<number | null>((resolve, reject) => {
      first.on('error', reject)
      first.on('exit', resolve)
    })
    first.stdin.end(`begin;
      select id from public.banca_dna_reservar_tarefa();
      \\echo LOCKED
      select pg_sleep(2);
      commit;\n`)
    await ready
    const second = run('select id from public.banca_dna_reservar_tarefa()')
    assert.equal(await done, 0, error)
    const firstId = output.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i)?.[0]
    assert.ok(firstId)
    assert.match(second, /^[0-9a-f-]{36}$/)
    assert.notEqual(firstId, second)
    assert.equal(run("select count(*) from public.banca_dna_tarefas where status='processing'"), '2')
    assert.equal(run("select count(*) from public.banca_dna_tarefa_auditoria where status_novo='processing'"), '2')
  } finally {
    run(`delete from public.banca_dna_tarefa_auditoria;
      delete from public.banca_dna_tarefas;
      delete from public.banca_provas_historicas where id='${exam}';
      delete from public.administradores where usuario_id='${admin}';
      delete from auth.users where id='${admin}';`)
  }
})
