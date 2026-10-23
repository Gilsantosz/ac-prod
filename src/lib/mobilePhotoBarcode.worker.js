import { decodeMobileBarcodePixels } from './mobileBarcodePixels.mjs';
self.onmessage = event => { self.postMessage({ barcodes: decodeMobileBarcodePixels(event.data) }); };
