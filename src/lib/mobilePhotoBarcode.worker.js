import { decodeMobileBarcodePixels } from './mobileBarcodePixels.mjs';
self.onmessage = event => {
  const barcodes = decodeMobileBarcodePixels(event.data, { onBarcode: code => self.postMessage({ barcodes: [code], done: false }) });
  self.postMessage({ barcodes, done: true });
};
