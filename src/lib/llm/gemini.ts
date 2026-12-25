import type { TrainingAnalysis } from '../types';
import {
  LLMError,
  fetchWithTimeout,
  requestWith429Retry,
  toLLMError,
  type LLMClient,
  type LlmSettings,
} from './contract';
import { GEMINI_ANALYSIS_SCHEMA, parseAnalysis } from './schema';

export class GeminiAdapter implements LLMClient {
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly apiKey: string;

  constructor(settings: LlmSettings) {
    this.baseUrl = settings.baseUrl.replace(/\/+$/, '');
    this.model = settings.model.replace(/^models\//, '');
    this.apiKey = settings.apiKey;
  }

  private endpoint(): string {
    return `${this.baseUrl}/models/${encodeURIComponent(this.model)}:generateContent`;
  }

  private send(body: unknown): Promise<Response> {
    return fetchWithTimeout(
      this.endpoint(),
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.apiKey,
        },
        body: JSON.stringify(body),
      },
      90_000,
    );
  }

  async analyze(systemPrompt: string, userPrompt: string): Promise<TrainingAnalysis> {
    const body = {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 2048,
        responseMimeType: 'application/json',
        responseSchema: GEMINI_ANALYSIS_SCHEMA,
      },
    };

    const res = await requestWith429Retry(() => this.send(body));
    if (!res.ok) throw await toLLMError(res);

    const data = await res.json();
    if (data.promptFeedback?.blockReason) {
      throw new LLMError(`LLM заблокировал запрос: ${data.promptFeedback.blockReason}`);
    }

    const candidate = data.candidates?.[0];
    if (candidate?.finishReason === 'MAX_TOKENS') {
      throw new LLMError('LLM обрезал ответ по лимиту токенов — увеличьте maxOutputTokens.');
    }

    const text =
      candidate?.content?.parts?.map((p: { text?: string }) => p.text ?? '').join('') ?? '';
    if (!text.trim()) throw new LLMError('LLM вернул пустой ответ.');
    return parseAnalysis(text);
  }

  async testConnection(): Promise<{ latencyMs: number }> {
    const started = performance.now();
    const res = await this.send({
      contents: [{ role: 'user', parts: [{ text: 'Верни JSON с полем ok: true.' }] }],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 16,
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: { ok: { type: 'BOOLEAN' } },
          required: ['ok'],
        },
      },
    });

    if (!res.ok) throw await toLLMError(res);
    const data = await res.json();
    if (!data.candidates?.length) throw new LLMError('LLM ответил без кандидатов.');
    return { latencyMs: Math.round(performance.now() - started) };
  }
}
