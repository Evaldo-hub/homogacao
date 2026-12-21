import 'server-only'

import { generateWithGemini, getConfiguredGeminiModel } from '@/lib/ai/gemini'
import type { HistoricalModel } from './historical-extraction'

export const historicalGemini: HistoricalModel = {
  async generate(prompt) {
    let model = getConfiguredGeminiModel()
    const text = await generateWithGemini({
      prompt, temperature: 0, responseFormat: 'json', fallbackPolicy: 'forbid',
      onMetadata: (metadata) => { model = metadata.model },
    })
    return { text, model }
  },
}
