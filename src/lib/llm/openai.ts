import type { TrainingAnalysis } from '../types';
import {
  LLMError,
  fetchWithTimeout,
  requestWith429Retry,
  toLLMError,
  type LLMClient,
  type LlmSettings,
} from './contract';
import { parseAnalysis } from './schema';

const JSON_ONLY =
  '\n\nВерни только JSON-объект по заданной схеме, без Markdown и без текста до/после.';

export class OpenAIAdapter implements LLMClient {
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly apiKey: string;

  constructor(settings: LlmSettings) {
    this.baseUrl = settings.baseUrl.replace(/\/+$/, '');
    this.model = settings.model;
    this.apiKey = settings.apiKey;
  }

  private endpoint(): string {
    return /\/chat\/completions\/?$/.test(this.baseUrl)
      ? this.baseUrl
      : `${this.baseUrl}/chat/completions`;
  }

  private send(body: unknown): Promise<Response> {
    return fetchWithTimeout(
      this.endpoint(),
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(body),
      },
      90_000,
    );
  }

  async analyze(systemPrompt: string, userPrompt: string): Promise<TrainingAnalysis> {
    const res = await requestWith429Retry(() =>
      this.send({
        model: this.model,
        messages: [
          { role: 'system', content: `${systemPrompt}${JSON_ONLY}` },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.2,
        max_tokens: 2048,
        response_format: { type: 'json_object' },
      }),
    );

    if (!res.ok) throw await toLLMError(res);

    const data = await res.json();
    const choice = data.choices?.[0];
    if (choice?.finish_reason === 'length') {
      throw new LLMError('LLM обрезал ответ по лимиту токенов — увеличьте max_tokens.');
    }
    const text = choice?.message?.content ?? '';
    if (!text.trim()) throw new LLMError('LLM вернул пустой ответ.');
    return parseAnalysis(text);
  }

  async testConnection(): Promise<{ latencyMs: number }> {
    const started = performance.now();
    const res = await this.send({
      model: this.model,
      messages: [
        {
          role: 'user',
          content: 'Верни JSON-объект с полем ok: true. Никакого другого текста.',
        },
      ],
      temperature: 0,
      max_tokens: 16,
      response_format: { type: 'json_object' },
    });

    if (!res.ok) throw await toLLMError(res);
    const data = await res.json();
    if (!data.choices?.[0]?.message?.content) {
      throw new LLMError('LLM ответил без содержимого.');
    }
    return { latencyMs: Math.round(performance.now() - started) };
  }
}
