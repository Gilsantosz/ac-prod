import { createRequire } from 'node:module';
import { expect, test } from 'playwright/test';
import { decodeGfa } from '../../src/lib/labelPrinting/zpl.js';

const require = createRequire(import.meta.url);
const { BarcodeFormat, BinaryBitmap, DecodeHintType, HybridBinarizer, MultiFormatReader, RGBLuminanceSource } = require('@zxing/library');

// Peça fictícia (mesmos dados sintéticos dos testes de etiqueta).
const PIECE = { id: 'piece', is_active: true, traceability_code: '09907876', machining_code: 'SOR03.000019541', piece_name: 'Frente Sorrento',
  length: 560, width: 169, thickness: 18, material: 'MDF GIANDUIA TRAMA 2F 2750X1840X18MM', color: 'COR CAVA GIANDUIA TRAMA',
  quantity: 1, customer_name: 'Cliente Árvore', general_lot_code: '15587', order_number: '143364', route_steps: ['cut', 'edge', 'cnc'], completed_steps: [] };
const ZEBRA = { name: 'ZD230', uid: 'usb-zd230', connection: 'usb', deviceType: 'printer', version: 2, provider: 'com.zebra.ds.webdriver.desktop.provider.DefaultDeviceProvider', manufacturer: 'Zebra Technologies' };
const READY = ['030,0,0,0720,000,0,0,0,000,0,0,0', '001,0,0,0,0,2,6,0,00000000,1,000', '1234,0'].map(part => `\u0002${part}\u0003`).join('\r\n');

/** Gira a imagem do rolo em pé de volta para a horizontal. */
function rotate({ width, height, bits }) {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[x * height + (height - 1 - y)] = bits[y * width + x];
  return { width: height, height: width, bits: out };
}
function readBarcodes({ width, height, bits }) {
  const found = new Set();
  const hints = new Map([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128]], [DecodeHintType.TRY_HARDER, true]]);
  for (let top = 0; top + 60 <= height; top += 20) {
    for (const [x0, x1] of [[0, width], [0, width >> 1], [width >> 1, width]]) {
      const w = x1 - x0, h = 60, lum = new Uint8ClampedArray(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) lum[y * w + x] = bits[(top + y) * width + x0 + x] ? 0 : 255;
      try {
        const reader = new MultiFormatReader(); reader.setHints(hints);
        found.add(reader.decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(lum, w, h)))).getText());
      } catch { /* faixa sem código */ }
    }
  }
  return [...found].sort();
}

test('impressão direta: a etiqueta chega à Zebra como ZPL legível, pelo Browser Print local', async ({ page }) => {
  const sent = [];
  await page.route('http://127.0.0.1:9100/**', async route => {
    const url = route.request().url();
    const headers = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'text/plain' };
    if (url.endsWith('/available')) return route.fulfill({ headers, body: JSON.stringify({ printer: [ZEBRA] }) });
    if (url.includes('/default')) return route.fulfill({ headers, body: JSON.stringify(ZEBRA) });
    const body = JSON.parse(route.request().postData() || '{}');
    if (url.endsWith('/write')) { sent.push(body); return route.fulfill({ headers, body: '' }); }
    if (url.endsWith('/read')) return route.fulfill({ headers, body: READY });
    return route.fulfill({ status: 404, headers, body: 'not found' });
  });
  await page.goto('login', { waitUntil: 'domcontentloaded' });

  const result = await page.evaluate(async ({ piece }) => {
    const base = new URL('src/lib/', document.baseURI).href;
    const [labelsModule, model, consultation, station, browserPrint] = await Promise.all([
      import(`${base}exportPieceLabels.js`), import(`${base}pieceLabelModel.js`), import(`${base}orderConsultationModel.mjs`),
      import(`${base}labelPrinting/stationPrinter.js`), import(`${base}labelPrinting/browserPrintClient.js`),
    ]);
    const sector = { id: '00000000-0000-4000-8000-000000000900', name: 'LSM', generation: 1, active: true, cells: [] };
    const labels = model.buildPieceLabelData(model.selectPieceLabels({ sector, generatedAt: '2026-10-16T12:00:00Z', filters: {},
      snapshot: { found: true, sector_id: sector.id, target: { kind: 'order', code: piece.order_number }, as_of: '2026-10-16T11:59:00Z', rows: consultation.decorateConsultationPieces([piece]) } }));
    const client = browserPrint.createBrowserPrintClient();
    const [device] = await client.listPrinters();
    const out = {};
    for (const feedOrientation of ['wide', 'tall']) {
      const choice = { device, feedOrientation, offsetXmm: 0, offsetYmm: 0 };
      const bitmaps = await labelsModule.createPieceLabelBitmaps(labels, { feedOrientation });
      const zpl = station.labelsToZpl(bitmaps, choice);
      const registered = [];
      await station.printDirect({ client, choice, zpl, register: async name => registered.push(name) });
      out[feedOrientation] = { registered, size: [bitmaps[0].width, bitmaps[0].height] };
    }
    const test = await labelsModule.createPrinterTestBitmap({ printerName: device.name });
    out.test = station.labelsToZpl([test], { device });
    return out;
  }, { piece: PIECE });

  expect(result.wide.registered).toEqual(['ZD230 · USB · impressão direta']);
  expect(result.wide.size).toEqual([840, 720]);
  expect(result.tall.size).toEqual([720, 840]);
  const writes = sent.filter(body => body.data !== '~HS');
  expect(writes).toHaveLength(2);
  expect(sent.filter(body => body.data === '~HS')).toHaveLength(2);
  expect(writes.every(body => body.device.uid === ZEBRA.uid)).toBe(true);
  const [wide, tall] = writes.map(body => body.data);
  expect(wide).toMatch(/^\^XA\^PW832\^LL720\^LH0,0/);
  expect(tall).toMatch(/^\^XA\^PW720\^LL840\^LH0,0/);
  expect(wide.length).toBeLessThan(60_000);

  expect(readBarcodes(decodeGfa(wide))).toEqual(['09907876', 'SOR03.000019541']);
  expect(readBarcodes(rotate(decodeGfa(tall)))).toEqual(['09907876', 'SOR03.000019541']);
  // O título grande em negrito pode enganar o leitor de software (lê as letras como barras); basta achar o código real.
  expect(readBarcodes(decodeGfa(result.test))).toContain('LEOFLOW-TESTE-105X90');
});
