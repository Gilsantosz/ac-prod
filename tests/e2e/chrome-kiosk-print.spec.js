import { expect, test } from 'playwright/test';
import { readBarcodes, rotate, SYNTHETIC_PIECE } from './labelBarcodes.js';

const MM_TO_PT = 72 / 25.4;
const CODES = ['09907876', 'SOR03.000019541'];

/** Tamanho de cada página do PDF gerado pelo próprio Chrome, em mm. */
function pdfPages(buffer) {
  const text = buffer.toString('latin1');
  return [...text.matchAll(/\/Type\s*\/Page[^s][\s\S]*?\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/g)]
    .map(([, x0, y0, x1, y1]) => [(x1 - x0) / MM_TO_PT, (y1 - y0) / MM_TO_PT]);
}
// O Chrome arredonda o papel em passos de 1/300 pol. (105 mm vira 105,16 mm): aceita até 0,3 mm.
const sameSizes = (actual, expected) => actual.length === expected.length
  && actual.every(([width, height], index) => Math.abs(width - expected[index][0]) < 0.3 && Math.abs(height - expected[index][1]) < 0.3);

/** Imagem de cada etiqueta como o Chrome a desenha (1 = preto). */
async function labelImages(browser, html) {
  const page = await browser.newPage({ deviceScaleFactor: 3 });
  try {
    await page.setContent(html);
    await page.evaluate(() => document.fonts.ready);
    const images = [];
    for (const section of await page.locator('.label-page').all()) {
      const png = (await section.screenshot()).toString('base64');
      images.push(await page.evaluate(async source => {
        const image = new Image();
        image.src = `data:image/png;base64,${source}`;
        await image.decode();
        const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        const { data } = context.getImageData(0, 0, image.width, image.height);
        let bits = '';
        for (let i = 0; i < data.length; i += 4) bits += (data[i] * .299 + data[i + 1] * .587 + data[i + 2] * .114) < 128 ? '1' : '0';
        return { width: image.width, height: image.height, bits };
      }, png));
    }
    return images.map(({ width, height, bits }) => ({ width, height, bits: Uint8Array.from(bits, c => c === '1' ? 1 : 0) }));
  } finally { await page.close(); }
}

test('impressão automática do Chrome: página no tamanho exato do rolo, sem margem, com os códigos legíveis', async ({ page, browser }) => {
  const problems = [];
  page.on('console', message => { if (message.type() === 'error' && /Content Security Policy|Refused/i.test(message.text())) problems.push(message.text()); });
  page.on('pageerror', error => problems.push(error.message));
  await page.goto('login', { waitUntil: 'domcontentloaded' });

  const captured = await page.evaluate(async ({ piece }) => {
    const base = new URL('src/lib/', document.baseURI).href;
    const [labelsModule, model, consultation, chromePrint] = await Promise.all([
      import(`${base}exportPieceLabels.js`), import(`${base}pieceLabelModel.js`), import(`${base}orderConsultationModel.mjs`),
      import(`${base}labelPrinting/chromePrint.js`),
    ]);
    const sector = { id: '00000000-0000-4000-8000-000000000900', name: 'LSM', generation: 1, active: true, cells: [] };
    const labels = model.buildPieceLabelData(model.selectPieceLabels({ sector, generatedAt: '2026-10-16T12:00:00Z', filters: {},
      snapshot: { found: true, sector_id: sector.id, target: { kind: 'order', code: piece.order_number }, as_of: '2026-10-16T11:59:00Z', rows: consultation.decorateConsultationPieces([piece]) } }));
    const out = {};
    // Em vez de mandar à impressora, guarda o documento exatamente como o Chrome o imprimiria.
    const capture = key => win => {
      const frames = [...document.querySelectorAll(`iframe[${chromePrint.CHROME_PRINT_FRAME_ATTRIBUTE}]`)];
      out[key] = {
        html: `<!doctype html>${win.document.documentElement.outerHTML}`,
        fontLoaded: win.document.fonts.check('900 12px "LeoFlow Arial Black"'),
        frames: frames.length,
        offscreen: frames.every(frame => frame.getBoundingClientRect().right <= 0),
      };
    };
    const station = { method: 'chrome', name: 'Zebra padrão do Windows', offsetXmm: 0, offsetYmm: 0 };
    const wide = await labelsModule.createPieceLabelPrintPages([...labels, ...labels], document);
    await chromePrint.printLabelsSilently(wide, { ...station, feedOrientation: 'wide' }, { print: capture('wide') });
    const tall = await labelsModule.createPieceLabelPrintPages(labels, document);
    await chromePrint.printLabelsSilently(tall, { ...station, feedOrientation: 'tall' }, { print: capture('tall') });
    const testLabel = await labelsModule.createPrinterTestPage({ printerName: station.name });
    await chromePrint.printLabelsSilently([testLabel], { ...station, feedOrientation: 'wide' }, { print: capture('test') });
    return out;
  }, { piece: SYNTHETIC_PIECE });

  expect(problems).toEqual([]);
  for (const key of ['wide', 'tall', 'test']) {
    expect(captured[key].fontLoaded, `fonte carregada antes de imprimir (${key})`).toBe(true);
    // Uma moldura por vez: a da impressão anterior sai antes da próxima.
    expect(captured[key].frames).toBe(1);
    expect(captured[key].offscreen).toBe(true);
  }

  const pdfs = {};
  for (const key of ['wide', 'tall', 'test']) {
    const printPage = await browser.newPage();
    await printPage.setContent(captured[key].html);
    await printPage.evaluate(() => document.fonts.ready);
    pdfs[key] = pdfPages(await printPage.pdf({ preferCSSPageSize: true }));
    await printPage.close();
  }
  // Uma página por etiqueta, sem página em branco entre elas (etiqueta perdida no rolo).
  expect(sameSizes(pdfs.wide, [[105, 90], [105, 90]]), JSON.stringify(pdfs.wide)).toBe(true);
  expect(sameSizes(pdfs.tall, [[90, 105]]), JSON.stringify(pdfs.tall)).toBe(true);
  expect(sameSizes(pdfs.test, [[105, 90]]), JSON.stringify(pdfs.test)).toBe(true);

  const [first, second] = await labelImages(browser, captured.wide.html);
  expect(readBarcodes(first, 120)).toEqual(CODES);
  expect(readBarcodes(second, 120)).toEqual(CODES);
  const [standing] = await labelImages(browser, captured.tall.html);
  expect(standing.width).toBeLessThan(standing.height);
  expect(readBarcodes(rotate(standing), 120)).toEqual(CODES);
  const [testImage] = await labelImages(browser, captured.test.html);
  // O título grande em negrito pode enganar o leitor de software; basta achar o código real.
  expect(readBarcodes(testImage, 120)).toContain('LEOFLOW-TESTE-105X90');
});
