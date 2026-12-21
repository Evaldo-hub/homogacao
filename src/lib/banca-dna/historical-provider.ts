import 'server-only'

import { generateWithGroq, getConfiguredGroqModel } from '@/lib/ai/groq'
import type { HistoricalModel } from './historical-extraction'

export const historicalGroq: HistoricalModel = {
  async generate(prompt) {
    const model = getConfiguredGroqModel()
    const text = await generateWithGroq({ prompt, temperature: 0, responseFormat: 'json' })
    return { text, model }
  },
}
