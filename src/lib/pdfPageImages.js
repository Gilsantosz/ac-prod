// Transforma as páginas de um PDF gerado no aparelho em imagens, para navegadores que recusam enviar PDF.
// Nada vai ao servidor. O pdfjs só é baixado quando o envio do PDF foi recusado.
import { getDocument, PDFWorker } from 'pdfjs-dist/legacy/build/pdf.mjs';
import regular from 'pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf?url';
import bold from 'pdfjs-dist/standard_fonts/LiberationSans-Bold.ttf?url';

/** Limite de arquivos por envio no Chrome e nos navegadores feitos a partir dele. */
export const MAX_PAGE_IMAGES = 10;
const SCALE = 2.5; // A4 com cerca de 1490 x 2105 pontos: legível com zoom e perto de 400 KB por página.

// Os PDFs usam a Helvetica padrão, que não vai dentro do arquivo; esta é a equivalente, com as mesmas medidas.
const FONTS = { 'LiberationSans-Regular.ttf': regular, 'LiberationSans-Bold.ttf': bold };
class LocalFonts {
  async fetch({ filename }) {
    const response = FONTS[filename] && await fetch(FONTS[filename]);
    if (!response?.ok) throw new Error(`Fonte indisponível: ${filename}`);
    return new Uint8Array(await response.arrayBuffer());
  }
}

const toJpeg = canvas => new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Não foi possível gerar a imagem da página.')), 'image/jpeg', 0.9));

/** Devolve `{ pages, images }`; acima do limite, `images` vem vazio, para nunca enviar um relatório pela metade. */
export async function pdfPageImages(file, { limit = MAX_PAGE_IMAGES, signal } = {}) {
  const port = new Worker(new URL('./timecard/timecardPdf.worker.js', import.meta.url), { type: 'module' });
  const worker = new PDFWorker({ port, verbosity: 0 });
  let task = null;
  try {
    task = getDocument({ data: new Uint8Array(await file.arrayBuffer()), worker, BinaryDataFactory: LocalFonts, useWorkerFetch: false, useSystemFonts: false, verbosity: 0 });
    const pdf = await task.promise, pages = pdf.numPages, images = [];
    if (pages > limit) return { pages, images };
    const base = file.name.replace(/\.pdf$/i, '');
    for (let number = 1; number <= pages; number += 1) {
      signal?.throwIfAborted();
      const page = await pdf.getPage(number), viewport = page.getViewport({ scale: SCALE });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport, background: '#ffffff' }).promise;
      images.push(new File([await toJpeg(canvas)], pages > 1 ? `${base}-pagina-${number}.jpg` : `${base}.jpg`, { type: 'image/jpeg' }));
      canvas.width = canvas.height = 0; page.cleanup();
    }
    return { pages, images };
  } finally {
    await task?.destroy().catch(() => {});
    worker.destroy(); port.terminate();
  }
}
