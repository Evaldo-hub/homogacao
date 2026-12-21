import { readFile, stat } from 'node:fs/promises'
import { z } from 'zod'
import { analyzeHistoricalQuestion } from '../src/lib/banca-dna/historical-extraction'
import { historicalGemini } from '../src/lib/banca-dna/historical-gemini'

const envelopeSchema = z.object({
  questao_id: z.string().uuid(),
  documento_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  questao: z.unknown(),
}).strict()

async function main() {
  const [path, ...extra] = process.argv.slice(2)
  if (!path || extra.length) throw new Error('Uso: node --conditions=react-server --import tsx scripts\\analyze-historical-question.ts arquivo.json')
  const info = await stat(path)
  if (!info.isFile() || info.size > 100000) throw new Error('BANCA_DNA_INVALID_ANALYSIS_FILE')
  const input = envelopeSchema.parse(JSON.parse(await readFile(path, 'utf8')) as unknown)
  const result = await analyzeHistoricalQuestion(input.questao, historicalGemini)
  process.stdout.write(`${JSON.stringify({
    questao_id: input.questao_id, documento_sha256: input.documento_sha256,
    analisada_em: new Date().toISOString(), ...result,
  }, null, 2)}\n`)
}

void main().catch((error: unknown) => {
  console.error('Falha ao analisar questão histórica:', error instanceof Error ? error.message : 'Erro desconhecido')
  process.exitCode = 1
})
