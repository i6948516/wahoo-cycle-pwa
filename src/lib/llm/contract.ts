import type { LlmProvider, TrainingAnalysis } from '../types';

export type LlmSettings = {
  provider: LlmProvider;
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
    // Тело может быть не JSON.
  }
  const retry = retryAfterSeconds(res);
  const message =
    res.status === 429
      ? `Лимит запросов LLM${retry != null ? `: повторите через ${retry} с` : ''}`
      : `LLM ${res.status}: ${detail}`;
  return new LLMError(message, { status: res.status, retryAfterSec: retry });
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (e) {
    if (controller.signal.aborted) {
      throw new LLMError('LLM не ответил вовремя — превышен таймаут.');
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
