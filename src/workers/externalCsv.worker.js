import { prepareExternalCsv, externalCsvValidation } from '../lib/externalCsvProcessing.mjs';

self.onmessage = ({ data }) => {
  try {
    const result = data.kind === 'parse' ? prepareExternalCsv(data.buffer)
      : externalCsvValidation(data.parsed, data.mapping);
    self.postMessage({ id: data.id, result }, data.kind === 'parse' ? [result.buffer] : []);
  } catch (error) { self.postMessage({ id: data.id, error: error.message || 'Não foi possível conferir o CSV.' }); }
};
