// Lê, no navegador, os PDFs de cartão de ponto escolhidos pelo usuário (pasta ou arquivos soltos).
// Nada é enviado ao servidor: o texto de cada página vai para o parser local. Este módulo e o pdfjs
// só são baixados quando alguém carrega uma pasta (import dinâmico na página Ausências).
import { getDocument, PDFWorker } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { markUnreadFiles, mergeTimecards, parseTimecardPage } from './timecardParser.js';
import { parseBankReport } from './bankReportParser.js';

export const MAX_TIMECARD_FILES = 1500;
export const MAX_TIMECARD_FILE_BYTES = 60 * 1024 * 1024;

const fileLabel = file => file.webkitRelativePath || file.relativePath || file.name || 'arquivo';
const isHidden = file => fileLabel(file).split('/').some(part => part.startsWith('.') || part === '__MACOSX');
export const isPdfFile = file => /\.pdf$/i.test(file?.name || '') || file?.type === 'application/pdf';

/** Separa o que será lido do que foi ignorado (outros formatos, arquivos ocultos, tamanho). */
export function selectTimecardFiles(fileList) {
  const accepted = [];
  const skipped = [];
  for (const file of Array.from(fileList || [])) {
    if (isHidden(file)) continue;
    if (!isPdfFile(file)) skipped.push({ name: fileLabel(file), status: 'skipped', message: 'Não é PDF' });
    else if (file.size > MAX_TIMECARD_FILE_BYTES) skipped.push({ name: fileLabel(file), status: 'error', message: 'Arquivo acima de 60 MB' });
    else if (accepted.length >= MAX_TIMECARD_FILES) skipped.push({ name: fileLabel(file), status: 'skipped', message: `Limite de ${MAX_TIMECARD_FILES} arquivos por carga` });
    else accepted.push(file);
  }
  accepted.sort((a, b) => fileLabel(a).localeCompare(fileLabel(b), 'pt-BR', { numeric: true }));
  return { accepted, skipped };
}

function readErrorMessage(error) {
  if (error?.name === 'PasswordException') return 'PDF protegido por senha';
  if (error?.name === 'InvalidPDFException') return 'PDF inválido ou corrompido';
  return 'Não foi possível ler o PDF';
}

/**
 * @param {FileList|File[]} fileList
 * @param {{ onProgress?: (state: { done: number, total: number, current: string }) => void, signal?: AbortSignal }} options
 */
export async function readTimecardFiles(fileList, { onProgress, signal } = {}) {
  const { accepted, skipped } = selectTimecardFiles(fileList);
  const files = [...skipped];
  const pages = [];
  if (!accepted.length) return { cards: [], duplicates: [], files };
  const port = new Worker(new URL('./timecardPdf.worker.js', import.meta.url), { type: 'module' });
  const worker = new PDFWorker({ port, verbosity: 0 });
  try {
    for (const [index, file] of accepted.entries()) {
      if (signal?.aborted) throw Object.assign(new Error('Leitura cancelada.'), { name: 'AbortError' });
      const name = fileLabel(file);
      onProgress?.({ done: index, total: accepted.length, current: name });
      let task = null;
      try {
        const data = new Uint8Array(await file.arrayBuffer());
        // Só o texto interessa: sem worker de renderização, sem fontes e sem eval.
        task = getDocument({ data, worker, disableWorkerRendering: true, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0, stopAtErrors: false });
        const pdf = await task.promise;
        let found = 0;
        let textItems = 0;
        const others = [];
        for (let number = 1; number <= pdf.numPages; number += 1) {
          const page = await pdf.getPage(number);
          const viewport = page.getViewport({ scale: 1 });
          const content = await page.getTextContent();
          const items = content.items.filter(item => 'str' in item).map(item => ({ str: item.str, x: item.transform[4], y: item.transform[5], w: item.width }));
          textItems += items.length;
          const parsed = parseTimecardPage(items, { pageWidth: viewport.width, pageNumber: number });
          if (parsed) { pages.push({ ...parsed, source: name }); found += 1; } else others.push({ items, pageNumber: number });
          page.cleanup();
        }
        // Páginas que não são cartão de ponto: relatório só de banco de horas, se for um.
        const bank = others.length ? parseBankReport(others).map(entry => ({ ...entry, source: name })) : [];
        pages.push(...bank);
        // Conferência com a linha "Total Geral" do relatório de banco de horas, quando ele traz.
        const check = bank.find(entry => entry.layout?.totalCheck)?.layout.totalCheck;
        files.push(found || bank.length
          ? { name, status: 'ok', pages: pdf.numPages, cards: found + bank.length, ...(bank.length ? { bank: bank.length } : {}), ...(check ? { check } : {}) }
          : { name, status: 'error', pages: pdf.numPages, message: textItems < 5 ? 'PDF sem texto (digitalizado como imagem)' : 'Nenhum cartão de ponto ou banco de horas reconhecido' });
      } catch (error) {
        files.push({ name, status: 'error', message: readErrorMessage(error) });
      } finally {
        // No pdfjs 6 quem libera o documento é a tarefa de carga.
        await task?.destroy().catch(() => {});
      }
    }
    onProgress?.({ done: accepted.length, total: accepted.length, current: '' });
  } finally {
    worker.destroy();
    port.terminate();
  }
  const { cards, duplicates, unread } = mergeTimecards(pages);
  return { cards, duplicates, files: markUnreadFiles(files, unread) };
}
