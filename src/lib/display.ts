import type { WriteMode } from './types';

export const FIELD_LABELS: Record<string, string> = {
  date: 'Дата',
  start_time: 'Старт',
  duration_min: 'Длительность',
  active_duration_min: 'Активное время',
  pause_count: 'Паузы, шт.',
  pause_total_min: 'Паузы, всего',
  distance_km: 'Дистанция',
  avg_hr: 'Средний пульс',
  avg_hr_active: 'Пульс активный',
  max_hr: 'Максимальный пульс',
  avg_cadence_active: 'Средний каденс',
  max_cadence: 'Максимальный каденс',
  cadence_std: 'Каденс, σ',
  cadence_stability: 'Стабильность каденса',
  avg_speed_kmh: 'Средняя скорость',
  max_speed_kmh: 'Максимальная скорость',
  time_in_z1_min: 'Время в Z1',
  time_in_z2_min: 'Время в Z2',
  time_in_z3_min: 'Время в Z3',
  time_above_z3_min: 'Выше Z3',
  time_below_z1_min: 'Ниже Z1',
  time_in_z2_pct: 'Доля Z2, %',
  time_in_z3_pct: 'Доля Z3, %',
  hr_drift_bpm: 'Дрейф пульса',
  summary: 'AI-резюме',
};

export const TRAINING_TYPE_LABELS: Record<string, string> = {
  endurance: 'Выносливость',
  interval: 'Интервалы',
  mixed: 'Смешанная',
  recovery: 'Восстановительная',
  unclear: 'Неясно',
};

export const CONFIDENCE_LABELS: Record<string, string> = {
  high: 'Высокая уверенность',
  medium: 'Средняя уверенность',
  low: 'Низкая уверенность',
};

export const WRITE_MODE_LABELS: Record<WriteMode, string> = {
  separate_sheet: 'Отдельный лист AI-анализа',
  append: 'Добавить строку в существующий лист',
  update: 'Обновить строку по дате и времени',
};

export function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const s = value.trim().replace(',', '.').replace(/\s+/g, '');
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function formatNumber(value: unknown, digits = 1): string {
  const n = asNumber(value);
  if (n == null) return '—';
  return n.toLocaleString('ru-RU', {
    maximumFractionDigits: digits,
    minimumFractionDigits: 0,
  });
}

export function formatMinutes(minutes: number): string {
  if (!Number.isFinite(minutes)) return '—';
  const totalSec = Math.max(0, Math.round(minutes * 60));
  if (totalSec === 0) return '0 мин';
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) {
    return s === 0
      ? `${h} ч ${String(m).padStart(2, '0')} мин`
      : `${h} ч ${String(m).padStart(2, '0')} мин ${s} с`;
  }
  if (m > 0) return s === 0 ? `${m} мин` : `${m} мин ${s} с`;
  return `${s} с`;
}

/** Значение из таблицы: минуты хранятся как доли суток. */
export function formatDurationCell(value: unknown): string {
  const n = asNumber(value);
  if (n == null) return value == null || value === '' ? '—' : String(value);
  return formatMinutes(n * 1440);
}

export function formatDateHuman(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso || 'Дата не указана';
  const months = [
    'января',
    'февраля',
    'марта',
    'апреля',
    'мая',
    'июня',
    'июля',
    'августа',
    'сентября',
    'октября',
    'ноября',
    'декабря',
  ];
  const monthIdx = Number(m[2]) - 1;
  if (monthIdx < 0 || monthIdx > 11) return iso;
  return `${Number(m[3])} ${months[monthIdx]} ${m[1]}`;
}

export function formatTimeShort(time: string): string {
  return time.replace(/^(\d{2}:\d{2}):\d{2}$/, '$1');
}

export function formatTrainingDate(date: string, time: string): string {
  const dateText = date ? formatDateHuman(date) : 'Дата не указана';
  return time ? `${dateText} · ${formatTimeShort(time)}` : dateText;
}

export function formatDriveDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function truncate(text: string, max = 160): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  if (oneLine.length <= max) return oneLine;
  return `${oneLine.slice(0, max - 1).trimEnd()}…`;
}

export function pluralRu(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}
