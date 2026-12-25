# 4c. Код: LLMClient, Gemini, OpenAI-compatible

## 4c.1. Контракт адаптера

```ts
// src/lib/llm/contract.ts
export type TrainingAnalysis = {
  metrics: {
    training_type: 'endurance' | 'interval' | 'mixed' | 'recovery' | 'unclear';
    intensity_score: number;
    load_changes_count: number;
    short_intervals_count: number;
    confidence: 'high' | 'medium' | 'low';
  };
  summary: string;
  interval_notes: string;
};

export type LLMSettings = {
  provider: 'gemini' | 'openai';
  baseUrl: string;
  model: string;
  apiKey: string;
};

export interface LLMClient {
  analyze(systemPrompt: string, userPrompt: string): Promise<TrainingAnalysis>;
  testConnection(): Promise<{ latencyMs: number }>;
}

export class LLMError extends Error {
  constructor(
    message: string,
    public readonly info: {
      status?: number;
      retryAfterSec?: number | null;
      code?: string;
    } = {},
  ) {
    super(message);
    this.name = 'LLMError';
  }
}

export function retryAfterSeconds(res: Response): number | null {
  const raw = res.headers.get('Retry-After');
  if (!raw) return null;
  const n = Number(raw);
  if (Number.isFinite(n)) return Math.max(0, n);
  const at = Date.parse(raw);
  return Number.isFinite(at) ? Math.max(0, Math.ceil((at - Date.now()) / 1000)) : null;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Один повтор при 429, если провайдер просит подождать не больше maxWaitSec. */
export async function requestWith429Retry(
  send: () => Promise<Response>,
  maxWaitSec = 60,
): Promise<Response> {
  let res = await send();
  if (res.status !== 429) return res;

  const waitSec = retryAfterSeconds(res) ?? 15;
  if (waitSec > maxWaitSec) return res;

  await sleep(waitSec * 1000);
  res = await send();
  return res;
}

export async function toLLMError(res: Response): Promise<LLMError> {
  let detail = res.statusText || `HTTP ${res.status}`;
  try {
    const body = await res.json();
    detail = body?.error?.message || body?.message || detail;
  } catch {
    // не JSON
  }
  const retry = retryAfterSeconds(res);
  const message =
    res.status === 429
      ? `Лимит запросов LLM${retry != null ? `: повторите через ${retry} с` : ''}`
      : `LLM ${res.status}: ${detail}`;
  return new LLMError(message, { status: res.status, retryAfterSec: retry });
}
```

## 4c.2. Схема и валидация

```ts
// src/lib/llm/schema.ts
import { z } from 'zod';
import { LLMError, type TrainingAnalysis } from './contract';

export const GEMINI_ANALYSIS_SCHEMA = {
  type: 'OBJECT',
  properties: {
    metrics: {
      type: 'OBJECT',
      properties: {
        training_type: {
          type: 'STRING',
          enum: ['endurance', 'interval', 'mixed', 'recovery', 'unclear'],
        },
        intensity_score: { type: 'INTEGER' },
        load_changes_count: { type: 'INTEGER' },
        short_intervals_count: { type: 'INTEGER' },
        confidence: { type: 'STRING', enum: ['high', 'medium', 'low'] },
      },
      required: [
        'training_type',
        'intensity_score',
        'load_changes_count',
        'short_intervals_count',
        'confidence',
      ],
    },
    summary: { type: 'STRING' },
    interval_notes: { type: 'STRING' },
  },
  required: ['metrics', 'summary', 'interval_notes'],
} as const;

export const AnalysisSchema = z.object({
  metrics: z.object({
    training_type: z.enum(['endurance', 'interval', 'mixed', 'recovery', 'unclear']),
    intensity_score: z.number().int().min(1).max(10),
    load_changes_count: z.number().int().min(0),
    short_intervals_count: z.number().int().min(0),
    confidence: z.enum(['high', 'medium', 'low']),
  }),
  summary: z.string().min(1),
  interval_notes: z.string().min(1),
});

export function parseAnalysis(text: string): TrainingAnalysis {
  let raw: unknown;
  try {
    const cleaned = text
      .trim()
      .replace(/^`{3}(?:json)?\s*/i, '')
      .replace(/\s*`{3}$/, '');
    raw = JSON.parse(cleaned);
  } catch {
    throw new LLMError('LLM вернул невалидный JSON');
  }

  const result = AnalysisSchema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues
      .slice(0, 3)
      .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
      .join('; ');
    throw new LLMError(`LLM вернул ответ не по схеме: ${issue}`);
  }
  return result.data;
}
```

## 4c.3. GeminiAdapter

```ts
// src/lib/llm/gemini.ts
import {
  LLMError,
  requestWith429Retry,
  toLLMError,
  type LLMClient,
  type LLMSettings,
  type TrainingAnalysis,
} from './contract';
import { GEMINI_ANALYSIS_SCHEMA, parseAnalysis } from './schema';

export class GeminiAdapter implements LLMClient {
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly apiKey: string;

  constructor(settings: LLMSettings) {
    this.baseUrl = settings.baseUrl.replace(/\/+$/, '');
    this.model = settings.model.replace(/^models\//, '');
    this.apiKey = settings.apiKey;
  }

  private endpoint(): string {
    return `${this.baseUrl}/models/${encodeURIComponent(this.model)}:generateContent`;
  }

  private send(body: unknown): Promise<Response> {
    return fetch(this.endpoint(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': this.apiKey,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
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
      throw new LLMError('LLM обрезал ответ по лимиту токенов — увеличьте maxOutputTokens');
    }

    const text =
      candidate?.content?.parts?.map((p: { text?: string }) => p.text ?? '').join('') ?? '';
    if (!text.trim()) throw new LLMError('LLM вернул пустой ответ');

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
    if (!data.candidates?.length) throw new LLMError('LLM ответил без кандидатов');

    return { latencyMs: Math.round(performance.now() - started) };
  }
}
```

## 4c.4. OpenAI-compatible адаптер (DeepSeek)

```ts
// src/lib/llm/openai.ts
import {
  LLMError,
  requestWith429Retry,
  toLLMError,
  type LLMClient,
  type LLMSettings,
  type TrainingAnalysis,
} from './contract';
import { parseAnalysis } from './schema';

const JSON_ONLY =
  '\n\nВерни только JSON-объект по заданной схеме, без Markdown и без текста до/после.';

export class OpenAIAdapter implements LLMClient {
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly apiKey: string;

  constructor(settings: LLMSettings) {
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
    return fetch(this.endpoint(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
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
      throw new LLMError('LLM обрезал ответ по лимиту токенов — увеличьте max_tokens');
    }

    const text = choice?.message?.content ?? '';
    if (!text.trim()) throw new LLMError('LLM вернул пустой ответ');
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
      throw new LLMError('LLM ответил без содержимого');
    }
    return { latencyMs: Math.round(performance.now() - started) };
  }
}
```

Если конкретный OpenAI-совместимый провайдер вернёт 400 из-за неподдерживаемого `response_format`, это нужно обрабатывать осознанно: либо отдельной настройкой «провайдер поддерживает JSON mode», либо одним повтором без `response_format`. Молчаливое игнорирование 400 недопустимо: без JSON-режима модель может вернуть текст, не являющийся JSON.

## 4c.5. Фабрика адаптеров

```ts
// src/lib/llm/factory.ts
import type { LLMClient, LLMSettings } from './contract';
import { GeminiAdapter } from './gemini';
import { OpenAIAdapter } from './openai';

export function createLLMClient(settings: LLMSettings): LLMClient {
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
```

Переключение провайдера выполняется только через настройки: `createLLMClient` получает новый объект `settings.llm`; UI, промпты и запись в Sheets не меняются.

## 4c.6. Что проверять при реальном запуске

- Gemini API key создан в AI Studio/Google Cloud и ограничен HTTP referrer (если используется прямой вызов из браузера).
- Выбранная модель (`gemini-3.5-flash-lite`) доступна в проекте и не требует платного тарифа.
- `baseUrl` Gemini оканчивается на `/v1beta`; модель можно указывать как `gemini-3.5-flash-lite` или `models/gemini-3.5-flash-lite`.
- Для DeepSeek `baseUrl = "https://api.deepseek.com"`, `model = "deepseek-chat"`.
- «Проверить соединение» показывает и успех, и понятную ошибку; задержка измеряется от начала запроса.
- Ключ не попадает в URL, консоль, сообщения об ошибках и лист Google Sheets.
