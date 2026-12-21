import { readFile } from 'node:fs/promises'
import { consolidateBoardProfile } from '../src/lib/banca-dna/consolidate'

async function main() {
  const args = process.argv.slice(2)
  if (args.length !== 1) throw new Error('Uso: npx tsx scripts/consolidate-banca-dna.ts <entrada.json>')
  const content = await readFile(args[0], 'utf8')
  const input: unknown = JSON.parse(content)
  const candidate = consolidateBoardProfile(input)
  process.stdout.write(`${JSON.stringify(candidate, null, 2)}\n`)
}

main().catch((error: unknown) => {
  console.error('Falha ao consolidar DNA da banca:', error instanceof Error ? error.message : error)
  process.exitCode = 1
})
