import type { LLMClient, LlmSettings } from './contract';
import { GeminiAdapter } from './gemini';
import { OpenAIAdapter } from './openai';

export function createLLMClient(settings: LlmSettings): LLMClient {
  switch (settings.provider) {
    case 'gemini':
      return new GeminiAdapter(settings);
    case 'openai':
      return new OpenAIAdapter(settings);
    default: {
      const never: never = settings.provider;
      throw new Error(`Неизвестный провайдер LLM: ${String(never)}`);
    }
  }
}

export async function testLlmConnection(
  settings: LlmSettings,
): Promise<{ latencyMs: number }> {
  if (!settings.apiKey.trim()) throw new Error('Введите API-ключ.');
  if (!settings.baseUrl.trim()) throw new Error('Введите Base URL.');
  if (!settings.model.trim()) throw new Error('Введите модель.');
  return createLLMClient(settings).testConnection();
}
