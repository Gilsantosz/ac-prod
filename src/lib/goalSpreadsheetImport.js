import * as XLSX from 'xlsx';
import {
  assertSafeImportFile,
  assertWorksheetBounds,
} from '@/lib/spreadsheetSecurity';

export async function readGoalSpreadsheet(file) {
  const extension = assertSafeImportFile(file, ['xlsx', 'xls', 'csv']);
  const bytes = await file.arrayBuffer();
  let workbook;
  if (extension === 'csv') {
    // Decode text before SheetJS reads it. Array input assumes legacy encoding
    // and auto-coerces ISO dates into numeric Excel serials.
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      text = new TextDecoder('windows-1252').decode(bytes);
    }
    workbook = XLSX.read(text, { type: 'string', raw: true });
  } else {
    workbook = XLSX.read(bytes, { type: 'array' });
  }
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  assertWorksheetBounds(sheet, XLSX.utils);
  return {
    rows: XLSX.utils.sheet_to_json(sheet, { defval: '' }),
    date1904: Boolean(workbook.Workbook?.WBProps?.date1904),
  };
}

export function importedGoalDate(value, fallback, { date1904 = false } = {}) {
  if (value == null || String(value).trim() === '') return fallback;
  let date = String(value).trim();
  if (typeof value === 'number') {
    const parts = XLSX.SSF.parse_date_code(value, { date1904 });
    if (!parts) throw new Error('Data inválida na planilha de metas.');
    date = `${parts.y}-${String(parts.m).padStart(2, '0')}-${String(parts.d).padStart(2, '0')}`;
  } else if (/^\d{2}\/\d{2}\/\d{4}$/.test(date)) {
    date = date.split('/').reverse().join('-');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Informe a data da meta como DD/MM/AAAA ou AAAA-MM-DD.');
  }
  const parsed = new Date(`${date}T12:00:00Z`);
  if (
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== date
  ) {
    throw new Error('Data inválida na planilha de metas.');
  }
  return date;
}
