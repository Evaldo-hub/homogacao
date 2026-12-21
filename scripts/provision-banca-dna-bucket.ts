import { createAdminClient } from '../src/lib/supabase/admin-core'
import { provisionHistoricalBucket } from '../src/lib/banca-dna/historical-bucket'

async function main() {
  const [target, production, ...extra] = process.argv.slice(2)
  if (!target || !production || extra.length || !/^[a-z0-9]{20}$/.test(target)
      || !/^[a-z0-9]{20}$/.test(production) || target === production) {
    throw new Error('Informe referencias distintas e verificadas: homologacao producao')
  }
  const url = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '')
  if (url.protocol !== 'https:' || url.hostname !== `${target}.supabase.co`
      || url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('URL do Supabase nao corresponde ao projeto de homologacao informado')
  }
  await provisionHistoricalBucket(createAdminClient().storage)
  console.log('BANCA_DNA_BUCKET_VERIFIED')
}

void main().catch((error: unknown) => {
  const code = error instanceof Error && /^BANCA_DNA_[A-Z_]+$/.test(error.message) ? error.message : 'CONFIGURATION_OR_EXECUTION_FAILED'
  console.error('BANCA_DNA_BUCKET_FAILED', code)
  process.exitCode = 1
})
