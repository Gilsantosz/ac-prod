/** Texto de um CSV: UTF-8 (Google Planilhas, LibreOffice) ou Windows-1252 (Excel em português), sem estragar os acentos. */
export function decodeCsv(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('windows-1252').decode(bytes); }
}
