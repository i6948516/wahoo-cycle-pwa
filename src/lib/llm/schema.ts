import { z } from 'zod';
import type { TrainingAnalysis } from '../types';
import { LLMError } from './contract';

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
    throw new LLMError('LLM вернул невалидный JSON.');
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
