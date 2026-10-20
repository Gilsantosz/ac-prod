import { parsePcpDelimitedText } from './pcpImportIdentity.mjs';
import {
  assertSafeImportFile, assertWorksheetBounds, MAX_IMPORT_FILE_BYTES,
  MAX_WORKSHEET_ROWS, MAX_WORKSHEET_COLUMNS,
} from './spreadsheetSecurity';

export const PCP_IMPORT_EXTENSIONS = ['xlsx', 'xls', 'csv', 'tsv', 'txt', 'html', 'htm', 'xml'];

function assertRowsBounded(rows) {
  if (rows.length > MAX_WORKSHEET_ROWS) {
    throw new Error(`A planilha excede o limite de ${MAX_WORKSHEET_ROWS.toLocaleString('pt-BR')} linhas.`);
  }
  if (rows.some(row => row.length > MAX_WORKSHEET_COLUMNS)) {
    throw new Error(`A planilha excede o limite de ${MAX_WORKSHEET_COLUMNS} colunas.`);
  }
  return rows;
}

/** The worker and compatibility path deliberately share decoding and limits. */
export async function parsePcpFileBuffer(buffer, extension, { loadSpreadsheet = () => import('xlsx') } = {}) {
  assertSafeImportFile({ name: `pcp.${extension}`, size: buffer.byteLength }, PCP_IMPORT_EXTENSIONS);
  if (buffer.byteLength > MAX_IMPORT_FILE_BYTES) throw new Error('O arquivo excede o limite de segurança de 20 MB.');
  if (extension === 'xlsx' || extension === 'xls') {
    const XLSX = await loadSpreadsheet();
    const workbook = XLSX.read(buffer, { type: 'array' });
    const worksheet = workbook.Sheets[workbook.SheetNames[0]];
    assertWorksheetBounds(worksheet, XLSX.utils);
    const sheetData = XLSX.utils.sheet_to_json(worksheet, { header: 1, raw: false, defval: '' });
    const rawRows = [];
    for (const row of sheetData) {
      if (!row?.length) continue;
      const cells = row.map(cell => String(cell ?? ''));
      if (!cells.some(value => value.trim())) continue;
      // Some legacy XLS exports fragment one delimited line across cells.
      if (cells[0].includes(';')) rawRows.push(...parsePcpDelimitedText(cells.join('')));
      else rawRows.push(cells);
    }
    return assertRowsBounded(rawRows);
  }

  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    if (text.includes('\uFFFD')) throw new Error('Caracteres corrompidos.');
  } catch {
    // The browser's ISO-8859-1 label also handles Promob Windows-1252 exports.
    text = new TextDecoder('iso-8859-1').decode(buffer);
  }
  return assertRowsBounded(parsePcpDelimitedText(text));
}
