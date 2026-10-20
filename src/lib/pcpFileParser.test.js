import { describe, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { parsePcpFileBuffer } from './pcpFileParser';
import { parsePcpDelimitedText } from './pcpImportIdentity.mjs';
import { MAX_IMPORT_FILE_BYTES } from './spreadsheetSecurity';

const encode = text => new TextEncoder().encode(text).buffer;
const cells = ['PCP', 'AMBIENTE', 'JOÃO & FILHOS', '', '', '560', '169', '18', '', '', 'MDF',
  'Painel; "especial"', '001', '000123.USI', '0000123', 'LADO A', 'LADO B'];
const delimited = rows => rows.map(row => row.map(cell => `"${String(cell).replaceAll('"', '""')}"`).join(';')).join('\r\n');

describe('PCP file decoding shared by the worker and compatibility path', () => {
  it('preserves quoted separators, line breaks, double quotes, BOM and leading zeroes', async () => {
    const source = '\uFEFF' + delimited([cells, [...cells.slice(0, 11), 'Painel\nsegunda linha']]);
    expect(await parsePcpFileBuffer(encode(source), 'csv')).toEqual(parsePcpDelimitedText(source));
  });

  it('detects tab-delimited PCP files without changing column positions', async () => {
    const source = cells.map(cell => cell.replaceAll(';', '')).join('\t');
    expect(await parsePcpFileBuffer(encode(source), 'tsv')).toEqual([cells.map(cell => cell.replaceAll(';', ''))]);
  });

  it('decodes Promob Windows-1252 when UTF-8 is invalid', async () => {
    const source = 'PCP;JOÃO;RÉGUA;0000123';
    const buffer = Uint8Array.from(source, char => char.charCodeAt(0)).buffer;
    expect(await parsePcpFileBuffer(buffer, 'csv')).toEqual([['PCP', 'JOÃO', 'RÉGUA', '0000123']]);
  });

  it.each(['xlsx', 'xls'])('keeps %s values identical to the existing delimited parser', async extension => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([cells]), 'PCP');
    const buffer = XLSX.write(workbook, { type: 'array', bookType: extension === 'xls' ? 'biff8' : 'xlsx' });
    expect(await parsePcpFileBuffer(buffer, extension)).toEqual(await parsePcpFileBuffer(encode(delimited([cells])), 'csv'));
  });

  it('retains legacy XLS rows fragmented across worksheet cells', async () => {
    const source = delimited([cells]);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([[source.slice(0, 35), source.slice(35)]]), 'PCP');
    const buffer = XLSX.write(workbook, { type: 'array', bookType: 'biff8' });
    expect(await parsePcpFileBuffer(buffer, 'xls')).toEqual([cells]);
  });

  it('rejects an unclosed quoted field rather than silently changing row identity', async () => {
    await expect(parsePcpFileBuffer(encode('PCP;"aberto'), 'csv')).rejects.toThrow(/aspas/);
  });

  it.each([
    ['PCP\n'.repeat(50_001), /50.000 linhas/],
    [Array(257).fill('PCP').join(';'), /256 colunas/],
  ])('enforces text worksheet dimensions', async (source, message) => {
    await expect(parsePcpFileBuffer(encode(source), 'csv')).rejects.toThrow(message);
  });

  it.each(['A1:A50001', 'A1:IW1'])('checks worksheet range %s before materializing binary rows', async range => {
    const sheetToJson = vi.fn();
    const loadSpreadsheet = async () => ({
      read: () => ({ SheetNames: ['PCP'], Sheets: { PCP: { '!ref': range } } }),
      utils: { decode_range: XLSX.utils.decode_range, sheet_to_json: sheetToJson },
    });
    await expect(parsePcpFileBuffer(new ArrayBuffer(0), 'xlsx', { loadSpreadsheet })).rejects.toThrow(/limite/);
    expect(sheetToJson).not.toHaveBeenCalled();
  });

  it('enforces actual buffer size even if the File metadata was wrong', async () => {
    await expect(parsePcpFileBuffer(new ArrayBuffer(MAX_IMPORT_FILE_BYTES + 1), 'csv')).rejects.toThrow(/20 MB/);
  });
});
