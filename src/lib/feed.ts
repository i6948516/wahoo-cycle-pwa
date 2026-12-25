import {
  getSpreadsheetMeta,
  normalizeDateCell,
  normalizeTimeCell,
  readSheetTable,
  type SheetCell,
} from './sheets';

export type FeedTraining = {
  rowNumber: number;
  date: string;
  startTime: string;
  sortKey: string;
  summary: string;
  fields: Record<string, SheetCell>;
};

export type FeedResult = {
  rows: FeedTraining[];
  missingSheet: boolean;
  header: string[];
  spreadsheetTitle: string;
};

export async function loadFeed(
  spreadsheetId: string,
  sheetName: string,
  limit = 20,
): Promise<FeedResult> {
  const meta = await getSpreadsheetMeta(spreadsheetId);
  const exists = meta.sheets.some((s) => s.title === sheetName);
  if (!exists) {
    return { rows: [], missingSheet: true, header: [], spreadsheetTitle: meta.title };
  }

  const { header, rows } = await readSheetTable(spreadsheetId, sheetName);
  const dateIdx = header.indexOf('date');
  const timeIdx = header.indexOf('start_time');
  const summaryIdx = header.indexOf('summary');

  const trainings: FeedTraining[] = [];

  rows.forEach((row, index) => {
    if (!row.some((cell) => String(cell ?? '').trim() !== '')) return;

    const fields: Record<string, SheetCell> = {};
    header.forEach((name, colIdx) => {
      if (name) fields[name] = row[colIdx] ?? '';
    });

    const rawDate = dateIdx >= 0 ? (row[dateIdx] ?? '') : '';
    const rawTime = timeIdx >= 0 ? (row[timeIdx] ?? '') : '';
    const normDate = normalizeDateCell(rawDate);
    const normTime = normalizeTimeCell(rawTime);
    const summary = summaryIdx >= 0 ? String(row[summaryIdx] ?? '') : '';

    trainings.push({
      rowNumber: index + 2,
      date: normDate ?? String(rawDate ?? ''),
      startTime: normTime ?? String(rawTime ?? ''),
      sortKey: normDate && normTime ? `${normDate} ${normTime}` : '',
      summary,
      fields,
    });
  });

  trainings.sort((a, b) => {
    if (a.sortKey && b.sortKey) {
      const byKey = b.sortKey.localeCompare(a.sortKey);
      return byKey !== 0 ? byKey : b.rowNumber - a.rowNumber;
    }
    if (a.sortKey) return -1;
    if (b.sortKey) return 1;
    return b.rowNumber - a.rowNumber;
  });

  return {
    rows: trainings.slice(0, limit),
    missingSheet: false,
    header,
    spreadsheetTitle: meta.title,
  };
}
