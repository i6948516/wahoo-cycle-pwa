import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LlmSettings } from './contract';
import { GeminiAdapter } from './gemini';
import { OpenAIAdapter } from './openai';
import { parseAnalysis } from './schema';

const validAnalysis = {
  metrics: {
    training_type: 'interval',
    intensity_score: 6,
    load_changes_count: 2,
    short_intervals_count: 1,
    confidence: 'medium',
  },
  summary: 'Тренировка с вероятными изменениями нагрузки.',
  interval_notes: 'Один интервал около 20 минут.',
};

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function geminiSuccess(text = JSON.stringify(validAnalysis)): Response {
  return jsonResponse({
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }],
  });
}

const geminiSettings: LlmSettings = {
  provider: 'gemini',
  baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  model: 'gemini-3.5-flash-lite',
  apiKey: 'gemini-test-key',
};

const openaiSettings: LlmSettings = {
  provider: 'openai',
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  apiKey: 'deepseek-test-key',
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GeminiAdapter', () => {
  it('sends responseMimeType + responseSchema and parses valid JSON', async () => {
    const fetchMock = vi.fn().mockResolvedValue(geminiSuccess());
    vi.stubGlobal('fetch', fetchMock);

    const result = await new GeminiAdapter(geminiSettings).analyze('system', 'user');
    expect(result).toEqual(validAnalysis);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
    );
    expect(init.headers).toMatchObject({ 'x-goog-api-key': 'gemini-test-key' });

    const body = JSON.parse(String(init.body));
    expect(body.systemInstruction.parts[0].text).toBe('system');
    expect(body.contents[0].parts[0].text).toBe('user');
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.generationConfig.responseSchema.type).toBe('OBJECT');
    expect(Object.keys(body.generationConfig.responseSchema.properties)).toHaveLength(3);
    expect(body.generationConfig.responseSchema.required).toEqual([
      'metrics',
      'summary',
      'interval_notes',
    ]);
  });

  it('returns a clear error for 429 without hammering the API', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ error: { message: 'quota exceeded' } }, 429, { 'Retry-After': '120' }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(new GeminiAdapter(geminiSettings).analyze('s', 'u')).rejects.toThrow(
      /Лимит запросов LLM/,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries once when Retry-After is short', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ error: { message: 'temporary' } }, 429, { 'Retry-After': '0' }),
      )
      .mockResolvedValueOnce(geminiSuccess());
    vi.stubGlobal('fetch', fetchMock);

    const result = await new GeminiAdapter(geminiSettings).analyze('s', 'u');
    expect(result.summary).toBe(validAnalysis.summary);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('rejects MAX_TOKENS and blocked prompts', async () => {
    const fetchTooLong = vi.fn().mockResolvedValue(
      jsonResponse({
        candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"metrics"' }] } }],
      }),
    );
    vi.stubGlobal('fetch', fetchTooLong);
    await expect(new GeminiAdapter(geminiSettings).analyze('s', 'u')).rejects.toThrow(/лимиту токенов/);

    const fetchBlocked = vi.fn().mockResolvedValue(
      jsonResponse({ promptFeedback: { blockReason: 'SAFETY' } }),
    );
    vi.stubGlobal('fetch', fetchBlocked);
    await expect(new GeminiAdapter(geminiSettings).analyze('s', 'u')).rejects.toThrow(/заблокировал/);
  });

  it('testConnection returns latency', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const result = await new GeminiAdapter(geminiSettings).testConnection();
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    const body = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.generationConfig.responseSchema.type).toBe('OBJECT');
  });
});

describe('OpenAIAdapter', () => {
  it('calls /chat/completions with Bearer token and json_object mode', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(validAnalysis) } }],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await new OpenAIAdapter(openaiSettings).analyze('system', 'user');
    expect(result).toEqual(validAnalysis);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.deepseek.com/chat/completions');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer deepseek-test-key' });

    const body = JSON.parse(String(init.body));
    expect(body.model).toBe('deepseek-chat');
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages[0].role).toBe('system');
    expect(body.messages[0].content).toContain('Верни только JSON-объект');
    expect(body.messages[1]).toEqual({ role: 'user', content: 'user' });
  });

  it('rejects truncated OpenAI responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse({ choices: [{ finish_reason: 'length', message: { content: '{"metrics"' } }] }),
      ),
    );
    await expect(new OpenAIAdapter(openaiSettings).analyze('s', 'u')).rejects.toThrow(/лимиту токенов/);
  });
});

describe('parseAnalysis', () => {
  it('rejects JSON that does not match the schema', () => {
    expect(() =>
      parseAnalysis(
        JSON.stringify({
          ...validAnalysis,
          metrics: { ...validAnalysis.metrics, training_type: 'sprint' },
        }),
      ),
    ).toThrow(/не по схеме/);
  });

  it('rejects plain text and accepts a fenced JSON block', () => {
    expect(() => parseAnalysis('not json')).toThrow(/невалидный JSON/);
    expect(parseAnalysis('```json\n' + JSON.stringify(validAnalysis) + '\n```').summary).toBe(
      validAnalysis.summary,
    );
  });
});
